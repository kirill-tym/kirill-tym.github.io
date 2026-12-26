"use strict";

// The diary is private to this edition of the app. Photos remain in the album.
// Records contain references only. No QR payload, audio or hidden message is read.
const JournalData = (() => {
  const key = "journal";
  const types = ["entries", "books"];
  const array = value => Array.isArray(value) ? value : [];
  const validId = value => typeof value === "string" && /^[\w-]{4,80}$/.test(value);
  const unique = values => [...new Set(array(values).filter(validId))];
  const str = value => typeof value === "string" ? value : "";
  const visible = value => /[^\s\p{Cf}]/u.test(str(value));
  const line = value => visible(value) ? value.replace(/\s+/g, " ").trim() : "";
  const time = value => Number.isSafeInteger(value) && value > 0 && value < 8640000000000000 ? value : 0;
  const pick = (value, options) => options.includes(value) ? value : options[0];
  const plain = item => ({
    id: validId(item.id) ? item.id : Album.newId(),
    rev: validId(item.rev) ? item.rev : "",
    added: time(item.added), updated: time(item.updated), removed: time(item.removed)
  });
  function entry(item = {}) {
    return { ...plain(item), title:line(item.title), author:line(item.author), date: Album.validDate(item.date) ? item.date : "",
      place: line(item.place), text: str(item.text).replace(/\r\n?/g, "\n"), photos: unique(item.photos),
      favorite: item.favorite === true };
  }
  function book(item = {}) {
    const ids = unique(item.ids);
    return { ...plain(item), ids, title: line(item.title), subtitle: line(item.subtitle),
      format: pick(item.format, ["photo", "a5", "fold"]), theme: pick(item.theme, ["literary", "film", "letters"]),
      coverId: validId(item.coverId) ? item.coverId : item.coverId === "-" ? "-" : "",
      size: Number.isFinite(item.size) ? Album.clamp(item.size, 7, 16) : 10.5,
      spacing: pick(item.spacing, [1.5, 1.35, 1.7]), cover: item.cover !== false, numbers: item.numbers !== false,
      contents: item.contents === true, dates: item.dates !== false, binding: item.binding !== false,
      plates: item.plates === true, crop: item.crop === true, white: item.white === true };
  }
  const hasEntry = e => visible(e.title) || visible(e.text) || !!e.photos.length;
  const canonical = { entries:entry, books:book };
  function normalize(raw) {
    const doc = { version:1, entries:[], books:[] };
    if (!raw) return doc;
    if (raw.version !== 1 || types.some(type => !Array.isArray(raw[type]))) {
      throw new Error("Эту версию дневника не удалось прочитать. Обнови приложение.");
    }
    for (const type of types) {
      const known = new Set();
      for (const item of raw[type]) {
        if (!validId(item?.id) || known.has(item.id)) throw new Error("В дневнике повреждены или повторяются записи.");
        const record = canonical[type](item);
        if (type === "entries" && (record.photos.length > 4 || record.text.length > 200000 || record.title.length > 200 || record.place.length > 120 || record.author.length > 80) ||
            type === "books" && (record.title.length > 120 || record.subtitle.length > 160)) {
          throw new Error("В дневнике слишком длинная запись. Исходник сохранён без изменений.");
        }
        known.add(item.id);
        doc[type].push(record);
      }
    }
    return doc;
  }
  let library = normalize();
  // A lesson can start while a previous read is still in flight. Hide both
  // the cached document and any late result without replacing the real diary.
  const visibleLibrary = () => state.practice ? normalize() : library;
  let queue = Promise.resolve();
  function serial(work) {
    const next = queue.then(work);
    queue = next.catch(() => {});
    return next;
  }
  function load() {
    if (state.practice) return Promise.resolve(normalize());
    return serial(async () => {
      if (state.db && !state.practice) library = normalize(await Album.readStore(state.db, "settings", key));
      return visibleLibrary();
    });
  }
  // Read the selected records under one lock and retain only what is needed.
  // In WebKit the payloads can be large ArrayBuffers, even for a metadata read.
  const read = (request, select = value => value) => new Promise((resolve,reject) => {
    request.onsuccess = () => {
      try { resolve(select(request.result)); } catch (error) { reject(error); }
    };
    request.onerror = () => reject(request.error);
  });
  const dimensions = c => [c.width,c.height,c.image?.size ?? c.image?.bytes?.byteLength,c.added];
  const unchanged = (a,b) => JSON.stringify(dimensions(a)) === JSON.stringify(dimensions(b));
  function freshCard(row, cached) {
    if (!row || row.demo) return null;
    if (!cached || row.textSheet || cached.textSheet || !unchanged(row,cached)) return Album.unpackMedia(row);
    // Photo originals are immutable for a given card. Reuse the decoded source,
    // but always take the current edits, crop and orientation from storage.
    return { ...row, image:cached.image, thumbnail:cached.thumbnail, audio:null };
  }
  // Unlinked album pictures only need a presence check. Refresh all pictures
  // already in the diary, including those the other tab rotated or adjusted.
  async function album(initial = []) {
    if (state.practice) return new Map();
    flushEdits();
    await cardWrites;
    const known = new Map(Studio.personal().map(c => [c.id,c]));
    const db = state.db;
    if (!db) return known;
    const store = db.transaction("cards").objectStore("cards");
    const used = new Set([...library.entries.flatMap(e => e.photos), ...initial.map(c => c.id)]);
    const examples = new Set(state.cards.filter(c => c.demo).map(c => c.id));
    const rows = await read(store.getAllKeys(),ids => {
      const keys = new Set(ids);
      for (const id of known.keys()) if (!keys.has(id)) known.delete(id);
      const wanted = ids.filter(id => !examples.has(id) && (!known.has(id) || used.has(id) || known.get(id).textSheet));
      return Promise.all(wanted.map(id => read(store.get(id),row => freshCard(row,known.get(id)))));
    });
    for (const card of rows) if (card) known.set(card.id,card);
    return known;
  }
  // An editor can stay open for hours. Check the saved revisions and the
  // presence of the selected pictures under a single lock before exporting.
  async function verify(entries, photos = new Map()) {
    if (state.practice) throw new Error("Заверши обучение перед сохранением.");
    const persisted = entries.filter(e => e.rev);
    if (!state.db || !persisted.length) return photos;
    const tx = state.db.transaction(["settings","cards"]);
    const store = tx.objectStore("cards");
    const [raw, matches] = await Promise.all([
      read(tx.objectStore("settings").get(key)),
      Promise.all(Array.from(photos,([id,c]) => read(store.get(id),row =>
        !!row && !row.demo && !row.textSheet && unchanged(row,c) && row.rotate === c.rotate &&
        JSON.stringify([row.adjust,row.cropX,row.cropY]) === JSON.stringify([c.adjust,c.cropX,c.cropY]))))
    ]);
    const current = new Map(normalize(raw).entries.filter(e => !e.removed).map(e => [e.id,e.rev]));
    if (persisted.some(e => current.get(e.id) !== e.rev) || matches.includes(false)) {
      throw new Error("В другой вкладке изменились записи или фото. Закрой и заново открой дневник.");
    }
    return photos;
  }
  async function forSharing(entry) {
    flushEdits();
    await cardWrites;
    const selected = new Set(entry.photos);
    const available = new Map(Studio.personal().filter(c => selected.has(c.id)).map(c => [c.id,c]));
    if (state.db) {
      const store = state.db.transaction("cards").objectStore("cards");
      const current = await Promise.all(entry.photos.map(id => read(store.get(id),row => freshCard(row,available.get(id)))));
      available.clear();
      for (const photo of current) if (photo) available.set(photo.id,photo);
    }
    await verify([entry]);
    return available;
  }
  // Compare record revisions within the same read/write transaction. A save in
  // a second tab can update another story without replacing the rest of the diary.
  function change(update, images = []) {
    if (state.practice) return Promise.reject(new Error("В примере нельзя менять дневник."));
    const db = state.db;
    state.saving++;
    return serial(async () => {
      let next, result;
      const apply = (tx, raw) => {
        next = normalize(raw);
        result = update(next);
        if (result === 0) return false;
        next = normalize(next);
        if (tx) {
          tx.objectStore("settings").put(next, key);
          for (const image of images) tx.objectStore("cards").add(image);
        }
      };
      if (db) await Album.writeStores(db, images.length ? ["settings","cards"] : ["settings"], apply, { readSetting:key, skipUnchanged:true });
      else apply(null, library);
      library = next;
      return result;
    }).finally(() => { state.saving--; });
  }
  function conflict(type) {
    const error = new Error((type === "books" ? "Книгу" : "Запись") + " уже изменили в другом окне. Можно сохранить отдельную копию.");
    error.name = "JournalConflict";
    return error;
  }
  function put(doc, type, item) {
    const list = doc[type];
    const record = canonical[type](item);
    const index = list.findIndex(r => r.id === record.id);
    const current = list[index];
    if (current ? !record.rev || record.rev !== current.rev : record.rev) throw conflict(type);
    if (type === "entries" && !hasEntry(record)) throw new Error("Впиши текст или добавь фото.");
    if (type === "books" && !record.removed) {
      const included = new Set(doc.entries.filter(e => !e.removed).map(e => e.id));
      if (!record.ids.length || record.ids.some(id => !included.has(id))) {
        throw new Error("Состав дневника изменился. Обнови список записей.");
      }
    }
    record.added ||= Date.now();
    record.updated = Date.now();
    record.rev = Album.newId();
    if (index < 0) list.push(record);
    else list[index] = record;
    return record;
  }
  const save = (type, item) => change(doc => put(doc, type, item));
  const add = items => change(doc => items.map(item => put(doc, "entries", item)));
  // Incoming media and text must commit together, including in WebKit binary mode.
  async function acceptStory(story, photos) {
    const images = state.binaryStorage ? await Promise.all(photos.map(Album.packMedia)) : photos;
    return change(doc => {
      const existing = doc.entries.find(e => e.id === story.id);
      if (existing) throw new Error(existing.removed ? "Эта запись в корзине дневника." : "Эта запись уже есть в дневнике.");
      return put(doc, "entries", story);
    },images);
  }
  function saveStoryBook(story, config) {
    return change(doc => {
      const saved = put(doc, "entries", story);
      return put(doc, "books", { ...config, ids:[saved.id] });
    });
  }
  const copy = item => ({ ...item, id:Album.newId(), rev:"", added:0, updated:0, removed:0 });
  function remove(type, item) {
    return change(doc => {
      const current = doc[type].find(r => r.id === item.id);
      if (!current?.removed || current.rev !== item.rev) throw conflict(type);
      doc[type] = doc[type].filter(r => r.id !== item.id);
      if (type === "entries") {
        doc.books = doc.books.filter(b => {
          if (!b.ids.includes(item.id)) return true;
          b.ids = b.ids.filter(id => id !== item.id);
          if (!b.ids.length) return false;
          b.rev = Album.newId();
          return true;
        });
      }
    });
  }
  // Strip references to unavailable photos and deleted entries. Backups are
  // recoverable even when there are no photos, including text-only diaries.
  function snapshot(cards, doc = library) {
    if (state.practice) return normalize();
    const photos = new Set(cards.filter(c => !c.demo && !c.textSheet).map(c => c.id));
    const entries = doc.entries.filter(e => !e.removed).map(e => entry({
      ...e, photos:e.photos.filter(id => photos.has(id))
    })).filter(hasEntry);
    const active = new Set(entries.map(e => e.id));
    const books = doc.books.filter(b => !b.removed).map(b => book({
      ...b, ids:b.ids.filter(id => active.has(id)), coverId:b.coverId === "-" || photos.has(b.coverId) ? b.coverId : ""
    })).filter(b => b.ids.length);
    return { version:1, entries, books };
  }
  function prepareImport(raw, cards) {
    return snapshot(cards, normalize(raw));
  }
  // Never silently overwrite a locally edited or deleted record on import.
  // Reimporting a previously recovered variant should be idempotent as well.
  function merge(incoming) {
    if (!incoming.entries.length) return Promise.resolve(0);
    return change(doc => {
      const mapping = new Map();
      let count = 0;
      for (const type of types) {
        const byId = new Map(doc[type].map(r => [r.id, r]));
        const content = r => {
          const { id, rev, removed, updated, added, ...rest } = r;
          return JSON.stringify(rest);
        };
        // Reserve direct matches first. Two separate stories can have identical
        // content and timestamps. A recovered copy may satisfy only one of them.
        const reserved = new Set(incoming[type].map(r => r.id));
        const variants = new Map();
        for (const r of doc[type]) {
          if (r.removed || reserved.has(r.id)) continue;
          const key = content(r);
          if (!variants.has(key)) variants.set(key, []);
          variants.get(key).push(r);
        }
        for (const record of incoming[type]) {
          const item = type === "books" ? { ...record, ids:record.ids.map(id => mapping.get(id)).filter(Boolean) } : record;
          if (type === "books" && !item.ids.length) continue;
          const other = byId.get(record.id);
          let id;
          if (other) {
            const key = content(item);
            // put() supplies a new timestamp for archives missing a creation date.
            const sameDate = r => !item.added || item.added === r.added;
            if (!other.removed && sameDate(other) && content(other) === key) id = other.id;
            else {
              const copies = variants.get(key);
              const index = copies?.findIndex(sameDate) ?? -1;
              if (index >= 0) id = copies.splice(index, 1)[0].id;
            }
          }
          if (!id) {
            const next = { ...item, id:other ? Album.newId() : item.id, rev:"" };
            id = put(doc, type, next).id;
            count++;
          }
          if (type === "entries") mapping.set(record.id, id);
        }
      }
      return count;
    });
  }
  const shorten = Album.shorten;
  function firstLine(text) {
    const value = str(text).trim().split(/[\n\u2028\u2029]/).find(visible)?.trim() || "";
    return shorten(value,56);
  }
  const titleOf = item => item.title || firstLine(item.text) ||
    item.place || Album.formatDate(item.date) || "Без названия";
  const sort = (a,b) => b.date.localeCompare(a.date) || b.added - a.added;
  const byDate = () => visibleLibrary().entries.filter(e => !e.removed).sort(sort);
  const books = () => visibleLibrary().books.filter(b => !b.removed).sort((a, b) => b.updated - a.updated);

  // A new editing session owns its draft. Never reuse the same storage key
  // for two open tabs. Drafts are not part of a backup, cloud sync or tutorial.
  const prefix = () => (publicEdition ? "eto-v-albom-public" : "eto-v-albom") + ":journal-draft:";
  function drafts() {
    if (state.practice) return [];
    const all = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const name = localStorage.key(i);
        if (!name?.startsWith(prefix())) continue;
        try {
          const item = JSON.parse(localStorage.getItem(name));
          if (!item || !types.includes(item.type) || !validId(item.data?.id)) continue;
          const data = canonical[item.type](item.data);
          all.push({ name, type:item.type, time:time(item.time), data });
        } catch { /* A single damaged draft must not block the others. */ }
      }
    } catch { /* Storage can be disabled independently of IndexedDB. */ }
    return all.sort((a,b) => b.time - a.time);
  }
  function discard(draft) {
    if (state.practice || !draft?.name?.startsWith(prefix())) return false;
    try {
      const raw = localStorage.getItem(draft.name);
      if (raw && JSON.parse(raw).time !== draft.time) return false;
      localStorage.removeItem(draft.name);
      return true;
    } catch { return false; }
  }
  function draftWriter(type, original) {
    const name = prefix() + Album.newId();
    let last = null;
    const clear = () => {
      if (last) discard(last);
      if (original) discard(original);
      last = original = null;
    };
    function write(data) {
      if (state.practice) return false;
      try {
        const record = { time:Date.now(), type, data };
        localStorage.setItem(name, JSON.stringify(record));
        last = { name, time:record.time };
        if (original) discard(original);
        original = null;
        return true;
      } catch { return false; }
    }
    return { write, clear };
  }

  return { load, album, verify, forSharing, normalize, save, add, saveStoryBook, acceptStory, copy, remove, snapshot, prepareImport, merge, entry, book, visible, hasEntry, titleOf, shorten,
    byDate, books, drafts, discard, draftWriter, get library() { return visibleLibrary(); } };
})();
