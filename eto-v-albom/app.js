"use strict";

const byId = id => document.getElementById(id);
const useIcon = name => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", "#i-" + name);
  svg.setAttribute("aria-hidden", "true");
  svg.append(use);
  return svg;
};

const DEFAULT_COLLAGE_DRAG_ANY = true;
const publicEdition = document.documentElement.dataset.edition === "public";
const emptyEditor = () => ({
  db: null, cards: [], selected: null, filter: "pending", partner: null,
  settings: { layout: "caption", paper: "white", orientation: "auto", collage: null, collageDragAny: DEFAULT_COLLAGE_DRAG_ANY }, busy: false,
  examples: false, surprise: false, drafts: {}, memory: null
});
const state = {
  ...emptyEditor(), trash: [],
  batchIds: new Set(), liveAudio: null, recording: null, recordingPending: false,
  saving: 0, storageFailed: false
};
const imageCache = new Map();
const thumbURLs = new Map();
const preview = byId("preview");
const app = byId("app");
const toast = byId("toast");
let toastTimer;
let previewPending = false;
let previewTick = 0;
let previewGeometry = null;
let previewReady = Promise.resolve();
let displayedPhoto = null;
let sheetAnimation;
let newlyAdded = null;
let sheetDirection = 1;
let drag = null;
let preparedPrintFile = null;

const cardLabel = n => Album.countLabel(n, ["кадр", "кадра", "кадров"]);
const sheetLabel = n => Album.countLabel(n, ["лист", "листа", "листов"]);
const current = () => state.cards.find(card => card.id === state.selected);
const hasPhotos = () => state.cards.some(card => !card.demo);
const catalog = () => state.examples || !hasPhotos() ? state.cards.filter(card => card.demo) : state.cards.filter(card => !card.demo);
let albumView = null;
const browsing = () => byId("album-dialog").open && albumView ? albumView : state;
const libraryCards = () => {
  const examples = browsing().examples || !hasPhotos();
  return state.cards.filter(card => !!card.demo === examples);
};
const waiting = () => libraryCards().filter(card => !card.printed);
const inView = () => catalog().filter(card => card.printed === (state.filter === "printed"));
const memoryCard = () => state.cards.find(card => card.id === state.memory);
const hasMemory = card => Boolean(card?.otherMemory.trim() || card?.audio || card?.audioLink || card?.song);
const linked = card => Boolean(card?.giftLink || card?.audioLink);
const titleFor = card => card.caption.trim().replace(/\s+/g, " ") || card.name;
const sortCards = () => state.cards.sort((a, b) => b.added - a.added);
const sampleText = [
  ["sisters", "Вечер у озера", "2026-08-16", 0, ""],
  ["coffee", "Кофе и торт у окна", "2026-08-19", 0.14, ""],
  ["flowers", "После летнего дождя", "2026-08-22", 0.10, ""],
  ["lake", "Последний день в горах", "2026-08-25", -0.09, "Мы уже собирались уходить, а свет вдруг лёг на самые верхушки гор. Решили ещё немного постоять и в итоге встретили закат."]
];

// Canvas text must use identical fonts when previewing, printing and exporting offline.
const printFonts = document.fonts ? Promise.all(["530 92px Caveat", "550 61px Literata", "550 61px Manrope", '400 61px "Marck Script"', '400 61px "Bad Script"']
  .map(font => document.fonts.load(font, "Вечер у озера Aa 2026"))).catch(() => {}) : Promise.resolve();

function notice(message) {
  clearTimeout(toastTimer);
  (Array.from(document.querySelectorAll("dialog[open]:not(.sheet-mode)")).at(-1) || document.body).append(toast);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, message.length > 58 ? 5400 : 2600);
}

for (const event of ["pointerdown", "keydown"]) {
  document.addEventListener(event, () => { toast.hidden = true; }, { passive: true });
}

function failure(error) {
  console.error(error);
  notice(error?.message || "Не получилось завершить действие.");
}

function storageProblem() {
  state.storageFailed = true;
  byId("local-status").textContent = "Локальное сохранение недоступно";
  byId("local-status").classList.add("unavailable");
  notice("Браузер не сохранил изменения. Скачай копию через «Настройки».");
}

function saveStore(name, callback) {
  if (!state.db) return;
  state.saving++;
  Album.writeStores(state.db, [name], tx => callback(tx.objectStore(name)))
    .catch(storageProblem).finally(() => { state.saving--; });
}

let cardWrites = Promise.resolve();
let packing = 0;
const pendingEdits = new Map();
const writingCaptions = new WeakMap();
const appleMedia = Album.isAppleMobile() || navigator.vendor === "Apple Computer, Inc.";

class CardConflict extends Error {}
function cardWriteProblem(error) {
  if (error instanceof CardConflict) notice(error.message);
  else storageProblem();
}

function flushEdits() {
  if (!pendingEdits.size) return;
  const edits = [...pendingEdits.values()];
  pendingEdits.clear();
  const cards = [];
  for (const edit of edits) {
    if (edit.changes) saveCardDetails(edit).catch(cardWriteProblem);
    else cards.push(edit.card);
  }
  if (cards.length) writeCards(cards).catch(cardWriteProblem);
}

// Read the current rows under the same lock as the writes. A tab can be
// showing a card that was edited, trashed or permanently erased elsewhere.
async function writeCardRows(db, ids, apply, { bin = false, pack = false, keysOnly = false } = {}) {
  if (!ids.length) return;
  const store = bin ? "settings" : "cards";
  const keys = bin ? ids.map(id => "bin:" + id) : ids;
  const legacy = Symbol("native media");
  try {
    return await Album.writeStores(db, ["cards", "settings"], (tx, current, index) => {
      const ready = pack && current ? Album.packedIfReady(current) : current;
      if (current && !ready) throw legacy;
      apply(tx, ready, index);
    }, { readRows: { store, keys, keysOnly } });
  } catch (error) {
    if (error !== legacy) throw error;
  }
  // WebKit can lose Blob files after multiple IndexedDB rewrites. Only
  // legacy native files need conversion outside the write transaction.
  // Check the revision under the lock so a newer edit cannot be replaced.
  for (let attempt = 0; ; attempt++) {
    const expected = await Album.readStore(db, "settings", "revision");
    const records = [];
    for (const key of keys) {
      const current = await Album.readStore(db, store, key);
      records.push(current && await Album.packMedia(current));
    }
    let entered = false;
    try {
      return await Album.writeStores(db, ["cards", "settings"], tx => {
        entered = true;
        records.forEach((record, index) => apply(tx, record, index));
      }, { expected });
    } catch (error) {
      if (entered || attempt >= 2 || await Album.readStore(db, "settings", "revision") === expected) throw error;
    }
  }
}

function writeCards(cards, method = "put", mergeCard = null) {
  // A queued WebKit media write must finish on its original connection,
  // even if the user starts practising before the encoding completes.
  const db = state.db;
  if (!db || !cards.length) return Promise.resolve();
  flushEdits();
  const snapshots = cards.map(card => ({ ...card }));
  const binary = state.binaryStorage;
  const packUpdates = appleMedia && (method === "put" || snapshots.some(card => card.textSheet));
  const needsPacking = card => method !== "delete" && (binary || method === "put" || !!card.textSheet);
  state.saving++;
  // Queue ordinary writes in the current event so the database can finish
  // committing even if the tab is reloaded immediately after a keystroke.
  const commit = records => {
    if (method === "delete") return Album.writeStores(db, ["cards"], tx => {
      for (const record of records) tx.objectStore("cards").delete(record.id);
    });
    const ids = records.map(record => record.id);
    if (method === "add") return writeCardRows(db, ids, (tx, binned, index) => {
      if (binned) throw new CardConflict("Кадр уже в корзине. Обнови страницу и восстанови его оттуда.");
      tx.objectStore("cards").add(records[index]);
    }, { bin: true, keysOnly: true });
    return writeCardRows(db, ids, (tx, current, index) => {
      if (!mergeCard && !current) throw new CardConflict("Кадр удалён в другой вкладке. Изменения не сохранены.");
      const record = records[index];
      tx.objectStore("cards").put(mergeCard ? mergeCard(current, record) : record);
    }, { keysOnly: !mergeCard, pack: !!mergeCard && (packUpdates || binary) });
  };
  const finish = () => { state.saving--; };
  if (!binary && !packUpdates) return commit(snapshots).finally(finish);
  let ready;
  if (!packing) {
    ready = snapshots.map(card => needsPacking(card) ? Album.packedIfReady(card) : card);
    if (!ready.every(Boolean)) ready = null;
    else {
      // A converted sheet can queue its transaction immediately, even when
      // another keystroke is still committing. Only legacy media need a wait.
      const source = packUpdates && mergeCard && state.cards.find(card => card.id === ready[0].id);
      if (!source || Album.packedIfReady(source)) return commit(ready).finally(finish);
    }
  }

  // On WebKit instances without Blob storage, media must be packed in order.
  // Otherwise delayed audio encoding can resurrect a deleted photo.
  packing++;
  const work = ready ? commit(ready) : cardWrites.then(async () => {
    const records = await Promise.all(snapshots.map(card => needsPacking(card) ? Album.packMedia(card) : card));
    return commit(records);
  });
  const pending = work.finally(() => { packing--; finish(); });
  cardWrites = pending.catch(() => {});
  return pending;
}

function saveCard(card, changes = null, publicChange = false) {
  if (!state.db) return;
  // While the transaction is still reading this card it can accept the
  // latest text. Avoid queuing a separate read for every keystroke.
  const writing = writingCaptions.get(card);
  if (writing) {
    if (changes && Object.keys(changes).every(key => key in writing.changes &&
        ["caption", "myMemory", "otherMemory", "revealed"].includes(key))) {
      Object.assign(writing.changes, changes);
      writing.publicChange ||= publicChange;
      return;
    }
    writingCaptions.delete(card);
  }
  // A single input event or composition can produce several versions. Persist
  // the final snapshot before the next event, without cloning its media N times.
  if (!pendingEdits.size) queueMicrotask(flushEdits);
  const pending = pendingEdits.get(card.id);
  if (changes && (!pending || pending.changes)) {
    pendingEdits.set(card.id, { card, changes: { ...pending?.changes, ...changes },
      publicChange: publicChange || pending?.publicChange });
  } else {
    pendingEdits.set(card.id, { card: { ...card } });
  }
}

// A caption or frame change must not replace a newer photo, audio or sheet.
async function saveCardDetails(edit) {
  const { card, changes } = edit;
  const before = { ...card };
  if ("caption" in changes || "myMemory" in changes || "otherMemory" in changes) writingCaptions.set(card, edit);
  const stopCollecting = () => {
    if (writingCaptions.get(card) === edit) writingCaptions.delete(card);
  };
  let updated;
  try {
    await writeCards([{ id: card.id, ...changes }], "put", (stored, snapshot) => {
      stopCollecting();
      if (!stored || !!stored.textSheet !== !!before.textSheet) {
        throw new CardConflict((before.textSheet ? "Лист" : "Кадр") + " удалён или заменён в другой вкладке. Правки не сохранены.");
      }
      const { textSheet, ...fields } = snapshot;
      for (const key of ["caption", "myMemory", "otherMemory", "revealed"]) {
        if (key in changes) fields[key] = before[key] = changes[key];
      }
      Object.assign(stored, fields);
      if (textSheet) stored.textSheet.framed = !!textSheet.framed;
      if (edit.publicChange && (stored.giftLink || stored.pendingGiftLink)) stored.giftChanged = true;
      if ((stored.textSheet && sheetContent(stored.textSheet) !== sheetContent(before.textSheet)) ||
          (stored.image?.bytes instanceof ArrayBuffer && !Album.packedIfReady(before))) updated = stored;
      return stored;
    });
  } finally {
    stopCollecting();
  }
  // A newer keystroke has its own transaction. Never replace the baseline of
  // an already open editor, which needs it to detect a conflict on save.
  if (!updated || !state.cards.includes(card) || byId("text-dialog").open ||
      Object.keys(before).length !== Object.keys(card).length ||
      Object.keys(before).some(key => before[key] !== card[key])) return;
  invalidateTextImage(card.id);
  for (const key of Object.keys(card)) if (!(key in updated)) delete card[key];
  Object.assign(card, Album.unpackMedia(updated));
  refresh();
}

window.addEventListener("pagehide", flushEdits);

function editorState() {
  return { ...state.settings, selected: state.selected, partner: state.partner, filter: state.filter };
}

// A deleted photo or an example omitted from a backup must not leave private text behind.
function collageForCards(value, cards) {
  if (!value) return null;
  const collage = Album.normalizeCollage(value);
  const ids = new Set(cards.map(card => card.id));
  collage.slots = collage.slots.map(slot => !slot.cardId || ids.has(slot.cardId) ? slot : { cardId: "" });
  return collage.slots.some(slot => slot.cardId) ? collage : null;
}

function restoreEditor(last, cards) {
  const available = id => cards.some(card => card.id === id);
  if (["caption", "full", "pair", "custom"].includes(last.layout)) state.settings.layout = last.layout;
  state.settings.paper = Album.paperChoice(last.paper);
  state.settings.collage = collageForCards(last.collage, cards);
  if (typeof last.collageDragAny === "boolean") state.settings.collageDragAny = last.collageDragAny;
  if (["auto", "portrait", "landscape"].includes(last.orientation)) state.settings.orientation = last.orientation;
  state.partner = last.partner === "" || available(last.partner) ? last.partner : null;
  if (last.filter === "printed" || last.filter === "pending") state.filter = last.filter;
  if (available(last.selected)) state.selected = last.selected;
  if (state.settings.layout === "custom" && !CollageEditor.cardsFor(state.settings.collage, cards).some(Boolean)) {
    state.settings.layout = "caption";
  }
}

function saveSettings() {
  saveStore("settings", store => store.put(editorState(), "editor"));
}

const draftKey = () => state.examples || !hasPhotos() ? "samples" : "photos";

function saveDraft(value, key = draftKey()) {
  if (value) state.drafts[key] = value;
  else delete state.drafts[key];
  saveStore("settings", store => store.put(state.drafts, "collageDrafts"));
}

function pruneDrafts() {
  for (const [key, draft] of Object.entries(state.drafts)) {
    const cards = state.cards.filter(card => Boolean(card.demo) === (key === "samples"));
    const clean = collageForCards(draft, cards);
    if (clean) state.drafts[key] = { ...clean, paper: draft.paper };
    else delete state.drafts[key];
  }
}

async function addCards(cards, editor = null) {
  await writeCards(cards, "add");
  displayAddedCards(cards, editor);
}

function displayAddedCards(cards, editor = null) {
  newlyAdded = cards[0]?.id;
  state.cards.push(...cards);
  sortCards();
  if (cards[0]) {
    state.examples = false;
    if (state.settings.layout === "custom") state.settings.layout = "caption";
    setTool(null);
    state.selected = cards[0].id;
    state.filter = cards[0].printed ? "printed" : "pending";
    state.partner = null;
    if (editor) {
      restoreEditor(editor, cards);
      const personalDraft = collageForCards(editor.draft, cards);
      if (personalDraft) saveDraft({ ...personalDraft, paper: Album.paperChoice(editor.draft.paper) }, "photos");
      if (!inView().some(card => card.id === state.selected)) state.selected = inView()[0]?.id || null;
    }
    saveSettings();
  }
  refresh();
}

function thumb(card) {
  if (!card.image) return card.thumbSrc || card.src;
  if (!thumbURLs.has(card.id)) thumbURLs.set(card.id, URL.createObjectURL(card.thumbnail || card.image));
  return thumbURLs.get(card.id);
}

function sourceImage(card) {
  const key = card.id;
  let source = imageCache.get(key);
  const recipe = JSON.stringify(card.adjust || null);
  if (source?.recipe !== recipe) { imageCache.delete(key); source = null; }
  if (source) imageCache.delete(key);
  else {
    source = PhotoLab.source(card).catch(error => {
      if (imageCache.get(key) === source) imageCache.delete(key);
      throw error;
    });
    source.recipe = recipe;
    source.bytes = card.width * card.height * 4;
  }
  imageCache.set(key, source);
  let total = 0;
  const budget = (Album.isAppleMobile() ? 70 : 140) * 1024 * 1024;
  for (const [id, item] of Array.from(imageCache).reverse()) {
    total += item.bytes || 0;
    if (id !== key && total > budget) imageCache.delete(id);
  }
  while (imageCache.size > 9) imageCache.delete(imageCache.keys().next().value);
  return source;
}

function thumbElement(card) {
  const image = document.createElement("img");
  image.loading = "lazy";
  image.src = thumb(card);
  image.alt = "";
  image.draggable = false;
  return image;
}

function textElement(tag, text, className = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

// Preserve the image elements, keyboard focus and scroll position when browsing.
// Store only metadata for the current strip. Cards and thumbnails stay in the album.
let strip = [];
const libraryTiles = new Map();
const searchText = new WeakMap();

function searchCards(cards, query) {
  const words = query.toLowerCase().replaceAll("ё", "е").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return cards;
  return cards.filter(card => {
    let entry = searchText.get(card);
    const text = card.textSheet?.text || "";
    if (!entry || entry.caption !== card.caption || entry.name !== card.name || entry.date !== card.date || entry.text !== text) {
      const description = [card.caption, card.name, text, card.date, Album.formatDate(card.date),
        card.date.split("-").reverse().join(".")].join(" ").toLowerCase().replaceAll("ё", "е");
      entry = { caption: card.caption, name: card.name, date: card.date, text, description };
      searchText.set(card, entry);
    }
    return words.every(word => entry.description.includes(word));
  });
}

function photoTile(card, detailed = true) {
  const item = textElement("button", "", detailed ? "album-item" : "photo-item");
  item.type = "button";
  const title = titleFor(card);
  const date = Album.formatDate(card.date);
  item.title = title;
  item.setAttribute("aria-label", [title, date].filter(Boolean).join(", "));
  item.append(thumbElement(card));
  if (card.favorite) {
    const heart = textElement("span", "", "liked-mark");
    heart.append(useIcon("heart"));
    item.append(heart);
    item.setAttribute("aria-label", item.getAttribute("aria-label") + ", в избранном");
  }
  if (linked(card) || (detailed && (hasMemory(card) || card.myMemory.trim()))) {
    const changed = card.giftLink && card.giftChanged;
    const label = changed ? "QR с предыдущей версией" : linked(card) ? "Есть QR" : "Есть послание";
    const tag = textElement("span", "", "photo-tag" + (changed ? " changed" : ""));
    tag.append(useIcon(changed ? "attention" : linked(card) ? "qr" : "envelope"));
    item.append(tag);
    item.title += " · " + label;
    item.setAttribute("aria-label", item.getAttribute("aria-label") + ", " + label);
  }
  if (detailed) {
    const info = textElement("span", "", "photo-info");
    info.append(textElement("strong", title), textElement("small", date || "Без даты"));
    item.append(info);
  }
  return item;
}

function renderGallery(libraryOnly = false) {
  const collection = libraryCards();
  const pending = collection.filter(card => !card.printed).length;
  const printed = collection.length - pending;
  const filter = browsing().filter;
  const list = byId("photo-list");
  const film = byId("film");
  const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  const visible = inView();
  const custom = state.settings.layout === "custom";
  byId("pending-count").textContent = pending;
  byId("printed-count").textContent = printed;
  byId("tab-pending").setAttribute("aria-pressed", filter === "pending");
  byId("tab-printed").setAttribute("aria-pressed", filter === "printed");
  byId("collection-count").textContent = cardLabel(printed + pending) + " · " + pending + " к печати";
  byId("open-batch").disabled = !pending;
  const demos = state.cards.some(card => card.demo);
  const showingExamples = demos && (browsing().examples || !hasPhotos());
  byId("show-demo").hidden = !demos || !hasPhotos();
  byId("show-demo").textContent = showingExamples ? "Мои фото" : "Показать примеры";
  byId("gallery-note").textContent = showingExamples ? "Это фото для примера." : "";
  byId("clear-demo").hidden = !showingExamples;
  byId("prev").hidden = byId("next").hidden = visible.length < 2 || custom;
  const selected = new Set(custom ? activePage().filter(Boolean).map(item => item.id) : [state.selected]);

  const makeItem = (card, detailed) => {
    const item = photoTile(card, detailed);
    item.dataset.id = card.id;
    item.setAttribute("aria-current", String(selected.has(card.id)));
    item.addEventListener("click", () => {
      if (detailed) {
        state.examples = Boolean(card.demo && hasPhotos());
        state.filter = card.printed ? "printed" : "pending";
        byId("album-dialog").close();
      }
      useCard(card.id);
    });
    return item;
  };
  if (libraryOnly !== true) {
    const sameOrder = visible.length === strip.length && visible.every((card, i) => strip[i].card === card);
    const previous = sameOrder ? null : new Map(strip.map(entry => [entry.card, entry]));
    let first = null;
    function syncItem(card, i) {
      let entry = sameOrder ? strip[i] : previous.get(card);
      const active = selected.has(card.id);
      const link = linked(card);
      const stale = Boolean(card.giftLink && card.giftChanged);
      if (!entry || entry.favorite !== card.favorite || entry.caption !== card.caption || entry.date !== card.date ||
          entry.name !== card.name || entry.link !== link || entry.stale !== stale) {
        const button = makeItem(card, false);
        if (sameOrder) {
          entry.button.replaceWith(button);
          if (focusedId === card.id) button.focus({ preventScroll: true });
        }
        entry = { card, button, active, favorite: card.favorite, caption: card.caption, name: card.name, date: card.date, link, stale };
      } else if (entry.active !== active) {
        entry.active = active;
        entry.button.setAttribute("aria-current", active);
      }
      if (active && !first) first = entry.button;
      return entry;
    }
    strip = visible.map(syncItem);
    if (!sameOrder) {
      const oldPosition = film.scrollLeft;
      list.replaceChildren(...strip.map(entry => entry.button));
      film.scrollLeft = oldPosition;
      if (focusedId) strip.find(entry => entry.card.id === focusedId)?.button.focus({ preventScroll: true });
    }
    if (first) {
      const rect = first.getBoundingClientRect();
      const frame = film.getBoundingClientRect();
      if (rect.left < frame.left + 4 || rect.right > frame.right - 4) {
        film.scrollLeft += rect.left + rect.width / 2 - frame.left - frame.width / 2;
      }
    }
  }
  const library = byId("album-photos");
  if (byId("album-dialog").open) {
    const search = byId("album-query");
    if (libraryOnly !== true) libraryTiles.clear();
    search.hidden = collection.length < 9;
    const subset = collection.filter(card => card.printed === (filter === "printed"));
    const items = searchCards(subset, search.hidden ? "" : search.value).map(card => {
      if (!libraryTiles.has(card)) libraryTiles.set(card, makeItem(card, true));
      return libraryTiles.get(card);
    });
    if (!items.length) items.push(textElement("p", subset.length ?
      "Здесь таких фото нет. Попробуй другое слово или дату." : filter === "printed" ?
      "Здесь появятся напечатанные снимки." : "Нет снимков в очереди на печать.", "empty-list"));
    library.replaceChildren(...items);
    library.scrollTop = 0;
  }
}

function stepPhoto(step) {
  const cards = inView();
  const index = cards.findIndex(card => card.id === state.selected);
  if (cards.length > 1 && index >= 0 && state.settings.layout !== "custom") {
    sheetDirection = step;
    useCard(cards[(index + step + cards.length) % cards.length].id);
  }
}

function setTool(name) {
  const tools = document.querySelectorAll(".mobile-tools [data-tool]");
  if (name) app.dataset.tool = name;
  else delete app.dataset.tool;
  for (const button of tools) {
    const active = button.dataset.tool === name;
    button.setAttribute("aria-expanded", String(active));
    if (active) byId("tool-title").textContent = button.textContent;
  }
}

function syncZoom(card) {
  const contained = card.fit === "contain";
  const zoom = byId("zoom");
  const value = contained ? 1 : card.zoom;
  zoom.value = value;
  zoom.disabled = contained;
  zoom.style.setProperty("--value", (value - 1) * 100 / 1.5 + "%");
  byId("zoom-out").disabled = contained || value <= 1;
  byId("zoom-in").disabled = value >= 2.5;
  byId("zoom-value").value = Math.round(value * 100) + "%";
  byId("fit").setAttribute("aria-pressed", String(contained));
  byId("fit").title = contained ? "Заполнить рамку" : "Вписать целиком";
  byId("fit").setAttribute("aria-label", byId("fit").title);
  byId("reset-crop").hidden = false;
  byId("reset-crop").disabled = !(card.zoom !== 1 || card.rotate || card.fit === "contain" || card.cropX || card.cropY);
}

function syncMemoryStatus(card) {
  const status = byId("memory-status");
  status.textContent = card.giftLink ? (card.giftChanged ? "Есть изменения · обновить QR" : "QR-код добавлен на фото") :
    card.audioLink ? "Ссылка добавлена на фото" : card.surprise && !card.revealed ? "Тебе оставили послание" :
    card.audio || card.myMemory.trim() || card.otherMemory.trim() || card.song || card.openAt ? "Черновик на устройстве" : "Добавить голос или текст";
  byId("mobile-memory").classList.toggle("linked", linked(card));
  byId("mobile-memory").classList.toggle("changed", !!(card.giftLink && card.giftChanged));
  byId("mobile-memory").setAttribute("aria-label", "QR-код. " + status.textContent);
}

function choosePartner(card) {
  const available = catalog().filter(other => other.id !== card.id);
  if (state.partner === "") return null;
  return available.find(other => other.id === state.partner) || available.find(other => other.printed === card.printed)
    || available[0] || null;
}

function activePage() {
  if (state.settings.layout === "custom") return CollageEditor.cardsFor(state.settings.collage, state.cards);
  const card = current();
  if (!card) return [];
  const partner = state.settings.layout === "pair" ? choosePartner(card) : null;
  return partner ? [card, partner] : [card];
}

function imagesForPage(cards) {
  const page = new Map();
  return Promise.all(cards.map(card => {
    if (!card) return null;
    if (!page.has(card.id)) page.set(card.id, sourceImage(card));
    return page.get(card.id);
  }));
}

// A sheet already has its own format. Selecting it must not change the
// framing or orientation of the photos before and after it in the album.
function pageSettings(card, settings) {
  if (!card?.textSheet || ["custom", "pair"].includes(settings.layout)) return settings;
  return { ...settings, layout: card.textSheet.framed ? "caption" : "full", orientation: "auto" };
}

function renderEditor() {
  const card = current();
  const { layout, orientation, paper, collage } = pageSettings(card, state.settings);
  const custom = layout === "custom";
  const pair = layout === "pair";
  edits.setTarget(custom ? null : card);
  const pageCards = activePage().filter(Boolean);
  const hasPage = pageCards.length > 0;
  const isEmpty = !hasPage;
  app.classList.toggle("empty", isEmpty);
  byId("mat").dataset.layout = layout;
  byId("editor").disabled = isEmpty;
  byId("studio-footer").hidden = isEmpty;
  byId("paper").hidden = isEmpty;
  byId("preview-empty").hidden = hasPage;
  byId("empty-title").textContent = state.filter === "printed" ? "Здесь будут отпечатки" :
    catalog().length ? "Всё напечатано" : "Что напечатаем?";
  byId("empty-switch").hidden = !catalog().length;
  byId("empty-switch").textContent = state.filter === "printed" ? "К печати" : "Открыть напечатанные";
  byId("crop-tools").hidden = custom || !card || !!card.textSheet;
  byId("edit-text").hidden = custom || !card?.textSheet;
  byId("edit-collage").hidden = !custom;
  byId("remove-photo").hidden = !card || custom;
  for (const button of byId("layout-options").querySelectorAll("[data-layout]")) {
    const option = button.dataset.layout;
    button.setAttribute("aria-pressed", option === layout || (pair && option === "custom"));
    button.disabled = !card && option !== "custom";
  }
  byId("pair-options").hidden = !pair || !card;
  byId("photo-controls").hidden = custom || layout === "full" || !card;
  byId("applied-collage").hidden = !custom;
  if (custom) {
    const template = Album.collageTemplate(collage?.template);
    byId("applied-collage").textContent = template.title + " · " + CollageEditor.sectionLabel(template.cells.length);
  }
  byId("orientation").disabled = pair || custom || !!card?.textSheet;
  byId("orientation").value = custom ? collage.orientation : orientation;
  byId("palette").hidden = layout === "full" || !hasPage;
  mainPaper(paper);
  byId("open-memory").hidden = custom || !card;
  byId("photo-lab").hidden = custom || !card || !!card.textSheet;
  byId("mobile-memory").hidden = byId("action-qr").hidden = custom || !card;
  document.querySelector('button[data-tool="caption"]').hidden = custom;
  document.querySelector('button[data-tool="color"]').hidden = layout === "full";
  for (const id of ["export-jpg", "export-pdf", "print-one", "toggle-printed", "save-as", "expand", "mobile-more", "more-photo"]) {
    byId(id).disabled = !hasPage;
  }
  const printed = custom ? hasPage && pageCards.every(item => item.printed) : card?.printed;
  byId("toggle-printed").querySelector("span").textContent = printed ? "Вернуть к печати" :
    custom ? "Отметить коллаж напечатанным" : "Отметить напечатанным";
  if (!card) { setTool(null); return; }
  if (pair) {
    const select = byId("partner");
    select.replaceChildren(new Option("Оставить пустым", ""), ...catalog().filter(other => other.id !== card.id)
      .map(other => new Option(titleFor(other), other.id)));
    select.value = choosePartner(card)?.id || "";
  }
  if (byId("caption").value !== card.caption) byId("caption").value = card.caption;
  const font = byId("font");
  const style = Album.captionStyle(card.captionStyle);
  byId("caption").hidden = style === "ink" && !!card.signature?.length;
  byId("edit-ink").hidden = !byId("caption").hidden;
  if (style === "legacy" && !font.querySelector('[value="legacy"]')) font.add(new Option("Как раньше", "legacy"));
  if (style !== "legacy") font.querySelector('[value="legacy"]')?.remove();
  font.value = style;
  byId("font-name").textContent = font.selectedOptions[0].text;
  byId("photo-date").value = card.date;
  byId("date-text").textContent = Album.formatDate(card.date) || "Выбрать дату";
  byId("date-visible").checked = card.showDate;
  syncZoom(card);
  syncMemoryStatus(card);
}

async function paintPreview() {
  const revision = ++previewTick;
  const cards = activePage();
  const pageCards = cards.filter(Boolean);
  if (!pageCards.length) {
    previewGeometry = null;
    displayedPhoto = null;
    return;
  }
  const settings = { ...pageSettings(cards[0], state.settings) };
  try {
    const [images] = await Promise.all([imagesForPage(cards), printFonts]);
    if (revision !== previewTick) return;
    previewGeometry = Album.drawPage(preview, cards, images, settings);
    const primaryId = pageCards[0].id;
    if ((displayedPhoto || newlyAdded) && displayedPhoto !== primaryId && !drag) {
      sheetAnimation?.cancel();
      sheetAnimation = AlbumTheme.turn(byId("paper"), newlyAdded === primaryId, sheetDirection);
    }
    newlyAdded = null;
    sheetDirection = 1;
    displayedPhoto = primaryId;
    const { landscape, widthMM, heightMM, primary } = previewGeometry;
    PhotoLab.indicate(primary);
    byId("paper").classList.toggle("landscape", landscape);
    byId("paper-label").textContent = widthMM + " × " + heightMM + " мм";
    byId("jpeg-size").textContent = preview.width + " × " + preview.height + " пикселей · 300 dpi";
    byId("pdf-size").textContent = "Лист " + byId("paper-label").textContent;
    byId("caption-note").hidden = !previewGeometry.clipped;
    byId("caption-note").textContent = previewGeometry.clipped ? "На листе поместилась только часть подписи. Сократи текст." : "";
    const canPan = !!primary && cards[0].fit === "cover" && (primary.overflowX > 1 || primary.overflowY > 1);
    preview.classList.toggle("pannable", canPan);
    preview.classList.toggle("zoomable", !!primary && cards[0].fit === "cover");
    byId("preview-note").textContent = settings.layout === "custom" ? "Нажми на секцию коллажа, чтобы её изменить." :
      canPan ? "Перетащи снимок внутри рамки." :
        cards[0].fit === "contain" ? "Виден весь снимок." : "Увеличь масштаб, чтобы сместить кадр.";
    preview.setAttribute("aria-label", "Лист для печати " + widthMM + " на " + heightMM + " мм. " + pageCards.map(titleFor).join(". "));
  } catch (error) {
    if (revision === previewTick) {
      previewGeometry = null;
      displayedPhoto = null;
      preview.getContext("2d").clearRect(0, 0, preview.width, preview.height);
      failure(error);
    }
  }
}

function queuePreview() {
  ++previewTick;
  if (previewPending) return;
  previewPending = true;
  const schedule = document.hidden ? queueMicrotask : requestAnimationFrame;
  previewReady = new Promise(resolve => schedule(() => {
    previewPending = false;
    resolve(paintPreview());
  }));
}

async function sheetReady(parent = null) {
  const rendering = previewReady;
  await rendering;
  const dialogs = document.querySelectorAll("dialog[open]");
  const sameView = parent ? dialogs.length === 1 && dialogs[0] === parent : dialogs.length === 0;
  return previewGeometry && rendering === previewReady && sameView;
}

function refresh() {
  renderGallery();
  renderEditor();
  queuePreview();
  if (WorkModes.mode === "photo-easy") EasyPhoto.refresh();
}

function useCard(id) {
  if (id === state.selected && state.settings.layout !== "custom") return;
  if (state.settings.layout === "custom") state.settings.layout = "caption";
  state.selected = id;
  state.partner = null;
  refresh();
  saveSettings();
}

function changeFilter(filter) {
  if (state.settings.layout === "custom") state.settings.layout = "caption";
  state.filter = filter;
  state.selected = inView()[0]?.id || null;
  state.partner = null;
  refresh();
  saveSettings();
}

// Store only the fields edited in the studio. Undo must never restore a
// revoked URL, a voice recording, or another photo's settings.
function editHistory() {
  const past = [];
  const future = [];
  let target;
  let group;
  let lastEdit = 0;
  const fields = ["rotate", "zoom", "fit", "cropX", "cropY", "caption", "captionStyle", "date", "showDate", "adjust", "signature"];
  const capture = () => ({
    photo: { ...Object.fromEntries(fields.map(key => [key, target[key]])),
      ...(target.textSheet ? { textSheet: target.textSheet } : {}) },
    paper: state.settings.paper, orientation: state.settings.orientation, layout: state.settings.layout,
    partner: state.partner
  });

  function update() {
    byId("photo-history").hidden = !past.length && !future.length;
    byId("photo-undo").disabled = !past.length;
    byId("photo-redo").disabled = !future.length;
  }
  function setTarget(card) {
    if (card === target) return;
    target = card;
    group = null;
    past.length = future.length = 0;
    update();
  }
  function before(kind) {
    if (!target || target !== current()) return;
    const now = performance.now();
    if (!kind || kind !== group || now - lastEdit > 1050) {
      past.push(capture());
      if (past.length > 40) past.shift();
    }
    lastEdit = now;
    group = kind;
    future.length = 0;
    update();
  }
  function restore(forward) {
    const queue = forward ? future : past;
    if (!target || target !== current() || !queue.length || drag) return;
    (forward ? past : future).push(capture());
    group = null;
    const { photo, partner, ...settings } = queue.pop();
    Object.assign(state.settings, settings);
    state.partner = partner;
    setTool(null);
    saveSettings();
    changeCard(photo, false, true);
    update();
  }
  return { setTarget, before, restore, update };
}
let edits = editHistory();
byId("photo-undo").onclick = () => edits.restore(false);
byId("photo-redo").onclick = () => edits.restore(true);

function changeCard(values, previewOnly = false, restoring = false) {
  const card = current();
  if (!card) return;
  if (restoring) {
    // Undo snapshots also contain the old sheet. Only restore its frame.
    values = Object.fromEntries(Object.entries(values).filter(([key, value]) => key === "textSheet"
      ? !!value.framed !== !!card.textSheet.framed : value !== card[key]));
    if (values.textSheet) values.textSheet = { ...card.textSheet, framed: !!values.textSheet.framed };
    if (!Object.keys(values).length) { refresh(); return; }
  }
  if (!restoring && Object.keys(values).some(key => values[key] !== card[key])) {
    edits.before("caption" in values ? "caption" : null);
  }
  const publicChange = ["caption","captionStyle","date","showDate","rotate","adjust","signature"].some(key =>
    key in values && card[key] !== values[key] && (key !== "date" || card.showDate));
  Object.assign(card, values);
  if (card.giftLink && publicChange) {
    card.giftChanged = true;
    syncMemoryStatus(card);
  }
  saveCard(card, values, publicChange);
  if (previewOnly) queuePreview();
  else refresh();
}

function changeSettings(values) {
  const card = current();
  if (card?.textSheet && ["caption", "full"].includes(values.layout)) {
    if (["pair", "custom"].includes(state.settings.layout)) {
      state.settings.layout = "caption";
      saveSettings();
    }
    changeCard({ textSheet: { ...card.textSheet, framed: values.layout === "caption" } });
    return;
  }
  if (Object.keys(values).some(key => values[key] !== state.settings[key])) {
    edits.before(values.paper?.startsWith("#") ? "color" : null);
  }
  Object.assign(state.settings, values);
  if (values.layout) renderGallery();
  renderEditor();
  queuePreview();
  saveSettings();
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function printableName(card) {
  return (titleFor(card).replace(/[^\p{L}\p{N} -]/gu, "").trim().replace(/\s+/g, "-").slice(0, 60) || "foto") + "-10x15";
}

async function withBusy(button, work) {
  if (state.busy) return;
  state.busy = true;
  if (button) button.setAttribute("aria-busy", "true");
  try {
    await work();
  } catch (error) {
    if (error?.name !== "AbortError") failure(error);
  } finally {
    state.busy = false;
    if (button) button.removeAttribute("aria-busy");
  }
}

// The batch stays in memory until the last item has been prepared. Cancelling
// before then must neither change the album nor download a partial document.
async function prepareBatch(items, title, prepare) {
  const dialog = byId("progress-dialog");
  const meter = byId("progress-meter");
  const cancel = byId("cancel-progress");
  const label = byId("progress-label");
  let aborted = false;
  const stop = event => {
    event.preventDefault();
    aborted = true;
    cancel.disabled = true;
    label.textContent = "Отменяем…";
  };
  byId("progress-title").textContent = title;
  meter.max = items.length;
  meter.value = 0;
  cancel.disabled = false;
  cancel.onclick = dialog.oncancel = stop;
  const timer = setTimeout(() => dialog.showModal(), 330);
  try {
    for (const [index, item] of items.entries()) {
      label.textContent = (index + 1) + " из " + items.length;
      await prepare(item);
      if (aborted) throw new DOMException("Отменено", "AbortError");
      meter.value = index + 1;
    }
  } finally {
    clearTimeout(timer);
    cancel.onclick = dialog.oncancel = null;
    if (dialog.open) dialog.close();
  }
}

async function renderSheets(pages, settings, batch = false) {
  await printFonts;
  const canvas = document.createElement("canvas");
  const results = [];
  await prepareBatch(pages, pages.length === 1 ? "Готовим лист" : "Готовим листы", async cards => {
    const options = pageSettings(cards[0], settings);
    if (batch && settings.layout === "full" && cards[0]?.textSheet) options.layout = "full";
    const card = cards[0];
    if (card?.textSheet && options.layout === "full" && card.fit === "contain" &&
        !card.rotate && !card.adjust && !linked(card)) {
      const size = Album.getPageSize(cards, options);
      if (card.width === size.width && card.height === size.height) {
        results.push({ ...size, blob: card.image, warnings: [] });
        return;
      }
    }
    const images = await imagesForPage(cards);
    const page = Album.drawPage(canvas, cards, images, options);
    const blob = await Album.withPrintDensity(await Album.encodeJPEG(canvas));
    results.push({ ...page, blob, warnings: PrintReview.warnings(page, cards) });
  });
  canvas.width = canvas.height = 1;
  return results;
}

function clearPrint() {
  preparedPrintFile = null;
  PrintReview.clear();
  byId("print-root").replaceChildren();
  byId("print-size").textContent = "";
}

async function prepareDesktopPrint(sheets) {
  const fallback = sheets[0];
  byId("print-size").textContent = "@page { size: " + fallback.widthMM + "mm " + fallback.heightMM + "mm; margin: 0; }"
    + " @page albumPortrait { size: 100mm 148mm; margin: 0; } @page albumLandscape { size: 148mm 100mm; margin: 0; }"
    + " @page albumA5 { size: 148mm 210mm; margin: 0; }";
  const nodes = sheets.map(sheet => {
    const page = textElement("div", "", "print-sheet");
    page.style.width = sheet.widthMM + "mm";
    page.style.height = sheet.heightMM + "mm";
    page.style.page = sheet.heightMM === 210 ? "albumA5" : sheet.landscape ? "albumLandscape" : "albumPortrait";
    const img = document.createElement("img");
    img.src = sheet.url;
    img.alt = "";
    page.append(img);
    return page;
  });
  byId("print-root").replaceChildren(...nodes);
  await Promise.all(nodes.map(page => page.firstChild.decode()));
}

async function preparePrint(sheets, name) {
  clearPrint();
  const pages = PrintReview.load(sheets);
  const mobile = Album.isAppleMobile();
  const tip = byId("print-note");
  const shareButton = byId("share-print");
  const saveButton = byId("save-print");
  byId("system-print").hidden = mobile;
  shareButton.hidden = true;
  saveButton.hidden = false;
  tip.hidden = !mobile;
  const a5 = sheets[0].heightMM === 210;
  const single = sheets.length === 1 && !a5;
  const file = single ? sheets[0].blob : await Album.pdfFromPages(sheets);
  preparedPrintFile = new File([file], name + (single ? ".jpg" : ".pdf"), { type: file.type });
  saveButton.querySelector("span").textContent = single ? "Сохранить JPG" : "Сохранить PDF";
  if (mobile) {
    shareButton.hidden = !(navigator.share && navigator.canShare?.({ files: [preparedPrintFile] }));
    tip.textContent = shareButton.hidden
      ? "Открой файл и выбери «Поделиться» → «Печать»."
      : "В меню «Поделиться» выбери «Печать».";
  } else {
    await prepareDesktopPrint(pages);
  }
  byId("print-description").textContent = a5 ? "A5 · 148 × 210 мм · 300 dpi" :
    publicEdition ? "Фотобумага 100 × 148 мм · 300 dpi" : "Xiaomi 1S · фотобумага 4 × 6″";
  if (a5) byId("paper-count").hidden = true;
  else Studio.proof(sheets.length);
  byId("print-dialog").showModal();
  byId("print-dialog").scrollTop = 0;
}

function runOne(kind, button) {
  const cards = activePage().map(card => card ? { ...card } : null);
  const first = cards.find(Boolean);
  if (!first) return;
  const settings = { ...state.settings };
  withBusy(button, async () => {
    const sheets = await renderSheets([cards], settings);
    const name = settings.layout === "custom" ? "Kollazh-" + Album.localDate() : printableName(first);
    if (kind === "jpg") {
      byId("save-dialog").close();
      download(sheets[0].blob, name + ".jpg");
      notice("JPG готов. Его можно открыть и отправить на печать.");
    } else if (kind === "pdf") {
      byId("save-dialog").close();
      download(await Album.pdfFromPages(sheets), name + ".pdf");
      notice("PDF готов к печати.");
    } else {
      await preparePrint(sheets, name);
    }
  });
}

async function markCards(cards, printed) {
  const updates = cards.map(card => ({ id: card.id, printed }));
  await writeCards(updates, "put", (stored, values) => {
    if (!stored) throw new CardConflict("Один из кадров удалён. Обнови страницу и повтори выбор.");
    return { ...stored, ...values };
  });
  for (const card of cards) card.printed = printed;
  if (state.settings.layout === "custom") state.settings.layout = "caption";
  if (!inView().some(card => card.id === state.selected)) state.selected = inView()[0]?.id || null;
  state.partner = null;
  saveSettings();
  refresh();
}

function cardsInPeriod() {
  const filter = byId("batch-period").value;
  return waiting().filter(card => filter === "all" || card.date.slice(0, 7) === filter);
}

function fillBatchPeriods() {
  const months = Array.from(new Set(waiting().flatMap(card => Album.validDate(card.date) ? [card.date.slice(0, 7)] : []))).sort().reverse();
  byId("batch-period").replaceChildren(new Option("Все даты", "all"), ...months.map(month => {
    const label = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" })
      .format(new Date(month + "-15T12:00:00")).replace(/\s*г\.$/, "");
    return new Option(label[0].toUpperCase() + label.slice(1), month);
  }));
}

function selectedBatch() {
  return cardsInPeriod().filter(card => state.batchIds.has(card.id));
}

function batchSummary() {
  const cards = selectedBatch();
  byId("batch-lines").hidden = byId("batch-layout").value !== "pair";
  byId("batch-series").disabled = !cards.length;
  byId("batch-select").textContent = cards.length === cardsInPeriod().length ? "Снять выделение" : "Выбрать все";
  const pages = Album.makePages(cards, byId("batch-layout").value);
  byId("batch-summary").textContent = cardLabel(cards.length) + " · " + sheetLabel(pages.length);
  for (const id of ["batch-pdf", "batch-print", "batch-mark"]) byId(id).disabled = !cards.length;
}

function renderBatch() {
  const list = byId("batch-list");
  const rows = cardsInPeriod().map(card => {
    const row = textElement("label", "", "batch-row");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = state.batchIds.has(card.id);
    input.addEventListener("change", () => {
      if (input.checked) state.batchIds.add(card.id);
      else state.batchIds.delete(card.id);
      batchSummary();
    });
    const info = textElement("span", "", "photo-info");
    info.append(textElement("strong", titleFor(card)), textElement("small", Album.formatDate(card.date) || "Без даты"));
    row.append(input, thumbElement(card), info);
    return row;
  });
  list.replaceChildren(...rows);
  batchSummary();
}

function openBatch() {
  fillBatchPeriods();
  state.batchIds = new Set(waiting().map(card => card.id));
  byId("batch-layout").value = state.settings.layout === "custom" ? "caption" : state.settings.layout;
  renderBatch();
  byId("batch-dialog").showModal();
}

function runBatch(kind, button) {
  const cards = selectedBatch();
  if (!cards.length) return;
  withBusy(button, async () => {
    if (kind === "mark") {
      await markCards(cards, true);
      byId("batch-dialog").close();
      notice("Отмечено как напечатанное: " + cardLabel(cards.length) + ".");
      return;
    }
    const settings = { ...state.settings, layout: byId("batch-layout").value, cutLines: byId("pair-guides").checked };
    const pages = Album.makePages(cards.map(card => ({ ...card })), settings.layout);
    const sheets = await renderSheets(pages, settings, true);
    if (kind === "print") await preparePrint(sheets, "Podborka-" + Album.localDate());
    else {
      download(await Album.pdfFromPages(sheets), "Podborka-" + Album.localDate() + ".pdf");
      notice("Подборка сохранена: " + sheetLabel(sheets.length) + ".");
    }
  });
}

function setLiveAudio(blob) {
  const player = byId("revealed-audio");
  player.pause();
  if (state.liveAudio) URL.revokeObjectURL(state.liveAudio);
  state.liveAudio = blob ? URL.createObjectURL(blob) : null;
  if (state.liveAudio) player.src = state.liveAudio;
  else player.removeAttribute("src");
  player.hidden = !blob;
}

function renderMemory(card) {
  const exists = hasMemory(card);
  const recipient = state.surprise && exists;
  const revealed = recipient && card.revealed && !!card.myMemory.trim();
  byId("message-label").textContent = recipient ? "Как ты помнишь этот день?" : "Твоё послание";
  byId("memory-title").textContent = recipient ? "Две версии одного дня" : "Послание по QR-коду";
  byId("reveal-memory").hidden = !recipient || revealed;
  byId("reveal-memory").disabled = !exists || !card.myMemory.trim();
  byId("revealed").hidden = !revealed;
  byId("revealed-copy").textContent = revealed ? card.otherMemory : "";
  const link = revealed && Album.cleanLink(card.audioLink);
  const linkNode = byId("revealed-link");
  linkNode.hidden = !link;
  if (link) linkNode.href = link;
  else linkNode.removeAttribute("href");
  const song = revealed && Album.cleanLink(card.song);
  byId("revealed-song").hidden = !song;
  if (song) byId("revealed-song").href = song;
  else byId("revealed-song").removeAttribute("href");
  for (const id of ["gift-sharing", "memory-details", "memory-manual-link", "story-extras"]) byId(id).hidden = recipient;
  byId("author-tools").hidden = !recipient || !revealed;
  byId("recording-tools").hidden = recipient && !revealed;
  byId("record-audio").parentElement.hidden = recipient;
  const desiredAudio = !recipient || revealed ? card.audio : null;
  if (desiredAudio !== renderMemory.currentAudio) {
    setLiveAudio(desiredAudio);
    renderMemory.currentAudio = desiredAudio;
  }
  byId("audio-manage").hidden = !card.audio;
  byId("remove-audio").hidden = recipient || !card.audio;
  byId("download-audio").hidden = !card.audio;
  byId("audio-name").textContent = card.audio ? card.audioName || "Аудиозапись прикреплена" : "";
  byId("export-gift").disabled = !exists || card.openAt > Date.now();
  byId("export-gift").title = card.openAt > Date.now() ? "Капсула времени доступна только по QR" : "";
}

function showMemoryLinkStatus(text, error = false) {
  const note = byId("url-note");
  note.textContent = text;
  note.dataset.error = String(error);
  byId("memory-url").setAttribute("aria-invalid", String(error));
}

function renderMemoryLink(card, message) {
  const link = Album.cleanLink(card.audioLink);
  byId("memory-url").value = link;
  byId("memory-add-qr").textContent = link ? "Обновить ссылку" : "Сохранить ссылку";
  byId("memory-remove-qr").hidden = !link;
  showMemoryLinkStatus(message ?? (link ? "Ссылка сохранена." : ""));
}

function showGiftStatus(text, error = false) {
  const note = byId("gift-status");
  note.textContent = text;
  note.dataset.error = String(error);
  note.classList.toggle("pending", !!(memoryCard()?.giftChanged && !error));
}

function forgetSharedLink() {
  byId("gift-copy").hidden = true;
  byId("gift-copy").value = "";
  byId("gift-open").removeAttribute("href");
  const canvas = byId("gift-qr");
  canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
}

byId("gift-send").onclick = async () => {
  const card = memoryCard();
  const link = Album.cleanGiftLink(card?.giftLink);
  if (!link) return;
  try {
    if (navigator.share) await navigator.share({ url: link, title: "Это в альбом" });
    else {
      await navigator.clipboard.writeText(link);
      notice("Ссылка скопирована. Её откроет любой, кто её получит.");
    }
  } catch (error) {
    if (error.name === "AbortError" || memoryCard()?.giftLink !== link) return;
    const input = byId("gift-copy");
    input.value = link;
    input.hidden = false;
    input.focus();
    input.select();
    notice("Скопируй ссылку целиком. Она даёт доступ к карточке.");
  }
};

function renderGiftShare(card) {
  forgetSharedLink();
  const date = card.showDate && [Album.formatDate(card.date), card.time].filter(Boolean).join(" · ");
  byId("gift-contents").textContent = "Весь снимок без обрезки, текст и звук сохранятся на твоём Google Диске в зашифрованном виде." +
    (date ? " Дата на карточке — " + date + "." : "");
  const link = Album.cleanGiftLink(card.giftLink);
  const drive = AlbumGifts.isDriveLink(link);
  byId("gift-result").hidden = !link;
  byId("revoke-confirm").hidden = true;
  byId("gift-revoke").hidden = !drive;
  byId("share-gift").textContent = drive ? "Обновить карточку по QR" : link ? "Создать QR через Google Drive" : "Добавить QR на фото";
  if (!link) return;
  byId("gift-send").querySelector("span").textContent = navigator.share ? "Поделиться ссылкой" : "Скопировать ссылку";
  byId("gift-open").href = link;
  const canvas = byId("gift-qr");
  const context = canvas.getContext("2d");
  Album.drawQR(context, link, { x: 0, y: 0, size: canvas.width });
}

function openMemory({ tutorial = false } = {}) {
  // The tour uses a disposable example. No personal text, Drive login or audio.
  const card = tutorial && !state.practice ? seed()[0] : current();
  if (!card) return;
  state.memory = tutorial ? null : card.id;
  state.surprise = !!card.surprise;
  byId("memory-card-name").textContent = tutorial ? "Пример" : titleFor(card);
  byId("memory-preview").src = thumb(card);
  byId("my-memory").value = card.myMemory;
  byId("other-memory").value = card.otherMemory;
  byId("memory-details").open = !!card.otherMemory && !state.surprise;
  byId("memory-manual-link").open = false;
  SharedBook.populate(card);
  renderMemoryLink(card);
  showGiftStatus(card.giftChanged ? "В послании есть изменения. Обнови карточку, чтобы их увидели по QR-коду." : "");
  renderGiftShare(card);
  byId("record-audio").hidden = !(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined");
  renderMemory(card);
  byId("memory-dialog").showModal();
  byId("memory-dialog").scrollTop = 0;
  if (!tutorial && !state.surprise) prepareDrive();
}

function prepareDrive() {
  const card = memoryCard();
  if (navigator.onLine === false) {
    showGiftStatus("Сейчас нет сети. Послание можно отредактировать, а QR обновить после подключения.", true);
    return;
  }
  AlbumGifts.prepare().catch(() => {
    if (card === memoryCard()) showGiftStatus("Не удалось загрузить вход в Google. Записи останутся на устройстве.", true);
  });
}
window.addEventListener("online", () => { if (memoryCard() && !state.surprise && !state.busy) {
  showGiftStatus(memoryCard().giftChanged ? "По QR ещё видна предыдущая версия." : "");
  prepareDrive();
} });

byId("author-tools").onclick = () => {
  state.surprise = false;
  renderMemory(memoryCard());
  prepareDrive();
};

function dirtyGift(card) {
  if (!card.giftLink) return;
  card.giftChanged = true;
  if (card === memoryCard()) showGiftStatus("Изменения пока видны только тебе. Обнови карточку по QR-коду.");
}

function updateMemory(values, render = true) {
  const card = memoryCard();
  if (!card) return;
  Object.assign(card, values);
  dirtyGift(card);
  saveCard(card, values, true);
  if (render) renderMemory(card);
  syncMemoryStatus(card);
  if ("audioLink" in values) queuePreview();
}

function showRecording(started) {
  const button = byId("record-audio");
  button.classList.toggle("recording", Boolean(started));
  byId("attach-audio").disabled = !!started;
  byId("remove-audio").disabled = !!started;
  const seconds = Math.round((Date.now() - started) / 1000);
  button.querySelector("span").textContent = started
    ? "Стоп · " + Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0")
    : "Записать голос";
}

async function recordAudio() {
  const button = byId("record-audio");
  if (state.recording) {
    if (state.recording.recorder.state !== "inactive") state.recording.recorder.stop();
    return;
  }
  if (state.recordingPending || !memoryCard()) return;
  const cardId = state.memory;
  state.recordingPending = true;
  button.disabled = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (state.memory !== cardId || !byId("memory-dialog").open) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    const mp4 = "audio/mp4;codecs=mp4a.40.2";
    const recorder = new MediaRecorder(stream, MediaRecorder.isTypeSupported?.(mp4) ? { mimeType: mp4 } : undefined);
    const chunks = [];
    let size = 0;
    const finish = () => {
      if (recorder.state !== "inactive") recorder.stop();
    };
    const started = Date.now();
    const timer = setTimeout(finish, 120000);
    const clock = setInterval(() => showRecording(started), 500);
    state.recording = { recorder, stream, timer, clock };
    recorder.addEventListener("dataavailable", event => {
      chunks.push(event.data);
      size += event.data.size;
      if (size > Album.AUDIO_LIMIT) finish();
    });
    recorder.addEventListener("stop", () => {
      clearTimeout(timer);
      clearInterval(clock);
      stream.getTracks().forEach(track => track.stop());
      if (state.recording?.recorder === recorder) state.recording = null;
      showRecording(null);
      const card = state.cards.find(other => other.id === cardId);
      if (!card || !size) return;
      if (size > Album.AUDIO_LIMIT) {
        notice("Запись больше 15 МБ. Попробуй записать короче.");
        return;
      }
      card.audio = new Blob(chunks, { type: recorder.mimeType || chunks[0].type || "audio/webm" });
      card.audioName = "Голосовая заметка";
      dirtyGift(card);
      saveCard(card, { audio: card.audio, audioName: card.audioName }, true);
      if (state.memory === cardId) renderMemory(card);
      renderEditor();
    });
    recorder.addEventListener("error", () => {
      clearTimeout(timer);
      clearInterval(clock);
      stream.getTracks().forEach(track => track.stop());
      if (state.recording?.recorder === recorder) state.recording = null;
      showRecording(null);
      notice("Не получилось записать звук.");
    });
    recorder.start(500);
    showRecording(started);
  } catch {
    if (stream) stream.getTracks().forEach(track => track.stop());
    if (state.recording && state.recording.stream === stream) {
      clearTimeout(state.recording.timer);
      clearInterval(state.recording.clock);
      state.recording = null;
      showRecording(null);
    }
    notice("Микрофон недоступен. Можно добавить готовый аудиофайл.");
  } finally {
    state.recordingPending = false;
    button.disabled = false;
  }
}

async function importImages(files) {
  const cards = [];
  const errors = [];
  await prepareBatch(files, "Добавляем фото", async file => {
    try {
      const card = await Album.preparePhoto(file);
      cards.push(card);
    } catch {
      errors.push(file.name);
    }
  });
  const now = Date.now();
  cards.forEach((card, index) => { card.added = now - index; });
  if (cards.length) await addCards(cards);
  if (errors.length) {
    notice((cards.length ? "Добавлено: " + cardLabel(cards.length) + ". " : "") +
      "Не открылись " + errors.length + " фото. Попробуй JPEG или PNG.");
  } else if (cards.length) {
    if (state.binaryStorage) notice("Хранилище может быть временным. Сохрани копию альбома перед выходом.");
    else if (cards.length > 1) notice("Добавлено " + cardLabel(cards.length) + ".");
  }
  return cards;
}

async function deleteCards(cards) {
  if (!cards.length) return;
  if (cards.some(card => !card.demo)) await Studio.toTrash(cards);
  else await writeCards(cards, "delete");
  const ids = new Set(cards.map(card => card.id));
  const affected = activePage().some(card => ids.has(card?.id));
  state.cards = state.cards.filter(card => !ids.has(card.id));
  state.settings.collage = collageForCards(state.settings.collage, state.cards);
  pruneDrafts();
  saveStore("settings", store => store.put(state.drafts, "collageDrafts"));
  if (!state.cards.some(card => card.demo)) state.examples = false;
  if (affected && state.settings.layout === "custom") state.settings.layout = "caption";
  for (const id of ids) {
    const url = thumbURLs.get(id);
    if (url) URL.revokeObjectURL(url);
    thumbURLs.delete(id);
    imageCache.delete(id);
  }
  if (!inView().some(card => card.id === state.selected)) state.selected = inView()[0]?.id || null;
  if (affected) state.partner = null;
  saveSettings();
  refresh();
}

document.querySelectorAll("[data-close]").forEach(button => {
  button.addEventListener("click", () => button.closest("dialog").close());
});
byId("open-help").onclick = byId("help-settings").onclick = () => byId("help-dialog").showModal();
const dragMode = byId("collage-drag-any");
const settingsStatus = byId("settings-status");
byId("open-settings").onclick = () => {
  const panel = byId("drag-panel");
  panel.hidden = !panel.hidden;
  byId("open-settings").setAttribute("aria-expanded", String(!panel.hidden));
};
dragMode.onchange = () => {
  state.settings.collageDragAny = dragMode.checked;
  settingsStatus.textContent = "";
  saveSettings();
};
byId("reset-settings").onclick = () => {
  state.settings.collageDragAny = DEFAULT_COLLAGE_DRAG_ANY;
  dragMode.checked = DEFAULT_COLLAGE_DRAG_ANY;
  settingsStatus.textContent = "Перетаскивание в любой секции включено.";
  saveSettings();
};
byId("open-files").onclick = () => {
  dragMode.checked = state.settings.collageDragAny;
  settingsStatus.textContent = "";
  byId("files-dialog").showModal();
  byId("files-dialog").scrollTop = 0;
};
byId("more-photo").onclick = byId("mobile-more").onclick = () => {
  const custom = state.settings.layout === "custom";
  const card = current();
  byId("actions-title").textContent = custom ? "Коллаж" : "Снимок";
  byId("action-name").textContent = custom ? byId("applied-collage").textContent : titleFor(card);
  byId("delete-confirm").hidden = true;
  Studio.actions(card, custom);
  byId("delete-note").textContent = card?.demo ? "Пример будет удалён с устройства." :
    "Кадр и все записи к нему можно вернуть из корзины." + (card?.giftLink ? " QR останется активным. Чтобы закрыть доступ, отключи ссылку в послании." : "");
  byId("actions-dialog").showModal();
};
byId("album-query").oninput = () => renderGallery(true);
byId("album-dialog").addEventListener("close", event => {
  if (event.target.open) return;
  libraryTiles.clear();
  byId("album-photos").replaceChildren();
  albumView = null;
});
byId("open-album").onclick = () => {
  albumView = { filter: state.filter, examples: state.examples };
  byId("album-query").value = "";
  byId("demo-confirm").hidden = true;
  byId("album-dialog").showModal();
  renderGallery();
};
function showSaveOptions() {
  PrintReview.notes(byId("save-warnings"), PrintReview.warnings(previewGeometry, activePage()));
  byId("save-dialog").showModal();
}
byId("save-as").onclick = async () => {
  if (await sheetReady()) showSaveOptions();
};
byId("expand").onclick = async () => { if (await sheetReady()) SheetDetail.open(preview); };
byId("proof-zoom").onclick = () => {
  const image = byId("proof-image");
  if (image.complete && image.naturalWidth) SheetDetail.open(image);
};
byId("prev").onclick = () => stepPhoto(-1);
byId("next").onclick = () => stepPhoto(1);
document.addEventListener("keydown", event => {
  if (WorkModes.mode !== "photo-pro" || event.defaultPrevented || event.target.matches("select,input,textarea") || document.querySelector("dialog[open]")) return;
  if ((event.ctrlKey || event.metaKey) && ["KeyZ", "KeyY"].includes(event.code)) {
    event.preventDefault();
    edits.restore(event.shiftKey || event.code === "KeyY");
    return;
  }
  if (event.key === "ArrowLeft") stepPhoto(-1);
  if (event.key === "ArrowRight") stepPhoto(1);
  if (event.key === "Escape") setTool(null);
});
for (const button of document.querySelectorAll(".mobile-tools [data-tool]")) {
  button.addEventListener("click", () => {
    const name = button.dataset.tool;
    if (name === "caption" && pageSettings(current(), state.settings).layout === "full") changeSettings({ layout: "caption" });
    setTool(name);
  });
}
byId("tool-close").onclick = () => { setTool(null); renderGallery(); };
matchMedia("(max-width: 780px)").addEventListener("change", () => setTool(null));
if (!CSS.supports("width: 1cqh") && typeof ResizeObserver === "function") {
  new ResizeObserver(([entry]) => {
    byId("paper").style.setProperty("--area-h", entry.contentRect.height + "px");
  }).observe(document.querySelector(".print-area"));
}

const photoInput = byId("photo-input");
for (const id of ["add-photos", "gallery-add", "album-add", "empty-add"]) {
  byId(id).onclick = () => { if (!state.busy) photoInput.click(); };
}
photoInput.onchange = () => {
  const files = [...photoInput.files];
  photoInput.value = "";
  if (!files.length) return;
  byId("album-dialog").close();
  withBusy(byId("add-photos"), () => importImages(files));
};
document.body.ondragover = event => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  if (WorkModes.mode !== "photo-pro") return;
  if (!document.querySelector("dialog[open]")) document.body.classList.add("is-dragging");
};
document.body.ondragleave = event => {
  if (!document.body.contains(event.relatedTarget)) document.body.classList.remove("is-dragging");
};
document.body.ondrop = event => {
  event.preventDefault();
  document.body.classList.remove("is-dragging");
  if (WorkModes.mode !== "photo-pro") return;
  if (!document.querySelector("dialog[open]") && !byId("add-photos").disabled && event.dataTransfer.files.length) {
    withBusy(byId("add-photos"), () => importImages([...event.dataTransfer.files]));
  }
};
for (const filter of ["pending", "printed"]) {
  byId("tab-" + filter).onclick = () => {
    albumView.filter = filter;
    byId("demo-confirm").hidden = true;
    renderGallery();
  };
}
byId("empty-switch").onclick = () => changeFilter(state.filter === "printed" ? "pending" : "printed");
byId("show-demo").onclick = () => {
  albumView.examples = !albumView.examples;
  albumView.filter = waiting().length ? "pending" : "printed";
  byId("album-query").value = "";
  byId("demo-confirm").hidden = true;
  renderGallery();
};
byId("clear-demo").onclick = () => {
  byId("demo-links").hidden = !state.cards.some(card => card.demo && card.giftLink);
  byId("demo-confirm").hidden = false;
};
byId("cancel-examples").onclick = () => { byId("demo-confirm").hidden = true; };
byId("remove-examples").onclick = event => withBusy(event.currentTarget, async () => {
  await deleteCards(state.cards.filter(card => card.demo));
  byId("album-dialog").close();
  notice("Примеры убраны.");
});
byId("layout-options").onclick = event => {
  const option = event.target.closest("[data-layout]");
  if (!option || option.disabled) return;
  if (option.dataset.layout === "custom") collageEditor.open(null, { tutorial: state.practice });
  else changeSettings({ layout: option.dataset.layout });
};
byId("edit-collage").onclick = () => collageEditor.open();
for (const id of ["text-open", "mobile-text", "empty-text"]) {
  byId(id).onclick = () => { if (!state.busy && !state.practice) textEditor.open(); };
}
byId("edit-text").onclick = () => {
  if (!state.busy && current()?.textSheet) textEditor.open(current());
};
preview.addEventListener("click", event => {
  const page = previewGeometry;
  if (state.settings.layout !== "custom" || !page?.sections || previewPending) return;
  const rect = preview.getBoundingClientRect();
  const x = (event.clientX - rect.left) * page.width / rect.width;
  const y = (event.clientY - rect.top) * page.height / rect.height;
  const index = page.sections.findIndex(area => x >= area.x && x <= area.x + area.width &&
    y >= area.y && y <= area.y + area.height);
  if (index >= 0) collageEditor.open(index);
});
byId("font").onchange = event => {
  if (event.target.value === "ink") { renderEditor(); PhotoLab.sign(); }
  else changeCard({ captionStyle: event.target.value });
};
byId("edit-ink").onclick = () => PhotoLab.sign();
byId("photo-lab").onclick = () => PhotoLab.open();
byId("orientation").onchange = event => changeSettings({ orientation: event.target.value });
byId("partner").onchange = event => {
  edits.before();
  state.partner = event.target.value;
  saveSettings();
  queuePreview();
};
byId("fit").onclick = () => {
  const card = current();
  if (card) changeCard({ fit: card.fit === "cover" ? "contain" : "cover" });
};
byId("rotate-photo").onclick = () => {
  const card = current();
  if (card) changeCard({ rotate: (card.rotate + 1) % 4, cropX: 0, cropY: 0 });
};
byId("reset-crop").onclick = () => changeCard({ rotate: 0, cropX: 0, cropY: 0, zoom: 1, fit: "cover" });
function setZoom(value, persist) {
  const card = current();
  if (!card) return;
  edits.before(persist ? null : "slider");
  card.fit = "cover";
  card.zoom = Album.clamp(Math.round(value * 100) / 100, 1, 2.5);
  syncZoom(card);
  queuePreview();
  if (persist) saveCard(card, { fit: card.fit, zoom: card.zoom });
}
byId("zoom-out").onclick = () => setZoom(current().zoom - .1, true);
byId("zoom-in").onclick = () => setZoom(current().fit === "contain" ? 1 : current().zoom + .1, true);
byId("zoom").oninput = event => setZoom(Number(event.target.value), false);
byId("zoom").onchange = () => {
  const card = current();
  if (card) saveCard(card, { fit: card.fit, zoom: card.zoom });
};
byId("caption").oninput = event => changeCard({ caption: event.target.value }, true);
byId("caption").onchange = renderGallery;
byId("photo-date").onchange = event => changeCard({ date: event.target.value });
byId("date-visible").onchange = event => changeCard({ showDate: event.target.checked });

// A pinch keeps the original point of the picture under the gesture midpoint.
// CSS pixels are mapped into the same print geometry used by the exporter.
const pointers = new Map();

preview.addEventListener("pointerdown", event => {
  const card = current();
  if (!card || card.textSheet || displayedPhoto !== card.id || !previewGeometry?.primary || card.fit !== "cover" || event.button !== 0 ||
      state.settings.layout === "custom" || pointers.size >= 2) return;
  sheetAnimation?.cancel();
  const bounds = preview.getBoundingClientRect();
  const photo = previewGeometry.primary;
  const { frame, overflowX, overflowY } = photo;
  const scaleX = preview.width / bounds.width;
  const scaleY = preview.height / bounds.height;
  const x = (event.clientX - bounds.left) * scaleX;
  const y = (event.clientY - bounds.top) * scaleY;
  if (x < frame.x || x > frame.x + frame.width || y < frame.y || y > frame.y + frame.height) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  preview.setPointerCapture(event.pointerId);
  if (pointers.size === 1) {
    drag = { id: card.id, pointer: event.pointerId, x: event.clientX, y: event.clientY, scaleX, scaleY,
      cropX: card.cropX, cropY: card.cropY, overflowX, overflowY };
  } else {
    drag = { id: card.id, pinch: Album.beginPinch(photo, pointers, preview), captured: drag?.captured };
  }
});
preview.addEventListener("pointermove", event => {
  const card = current();
  if (!drag || !pointers.has(event.pointerId) || card?.id !== drag.id) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const next = drag.pinch ? Album.cropAfterPinch(drag.pinch, pointers) : Album.cropAfterDrag(drag, event.clientX, event.clientY);
  if (Object.keys(next).every(key => card[key] === next[key])) return;
  if (!drag.captured) edits.before();
  drag.captured = true;
  Object.assign(card, next);
  syncZoom(card);
  queuePreview();
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  preview.addEventListener(type, event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.clear();
    const card = state.cards.find(item => item.id === drag?.id);
    if (card && drag.captured) saveCard(card, { cropX: card.cropX, cropY: card.cropY, ...(drag.pinch && { zoom: card.zoom }) });
    drag = null;
  });
}

for (const [id, kind] of [["export-jpg", "jpg"], ["export-pdf", "pdf"], ["print-one", "print"]]) {
  byId(id).onclick = event => runOne(kind, event.currentTarget);
}
byId("toggle-printed").onclick = event => {
  byId("actions-dialog").close();
  if (state.settings.layout === "custom") {
    const cards = [...new Set(activePage().filter(Boolean))];
    const printed = cards.some(card => !card.printed);
    withBusy(event.currentTarget, async () => {
      await markCards(cards.filter(card => card.printed !== printed), printed);
      notice(printed ? "Коллаж отмечен как напечатанный." : "Кадры снова в очереди на печать.");
    });
    return;
  }
  const card = current();
  if (card) withBusy(event.currentTarget, async () => {
    const printed = !card.printed;
    const cards = printed ? activePage().filter(item => !item.printed) : [card];
    await markCards(cards, printed);
    notice(printed ? "Отмечено как напечатанное: " + cardLabel(cards.length) + "." : "Кадр снова в очереди на печать.");
  });
};
byId("open-batch").onclick = openBatch;
byId("batch-series").onclick = () => PrintStudio.open("series", selectedBatch());
byId("batch-select").onclick = () => {
  const cards = cardsInPeriod();
  const allSelected = cards.every(card => state.batchIds.has(card.id));
  for (const card of cards) {
    if (allSelected) state.batchIds.delete(card.id);
    else state.batchIds.add(card.id);
  }
  renderBatch();
};
byId("batch-period").onchange = renderBatch;
byId("batch-layout").onchange = batchSummary;
for (const [id, kind] of [["batch-pdf", "pdf"], ["batch-print", "print"], ["batch-mark", "mark"]]) {
  byId(id).onclick = event => runBatch(kind, event.currentTarget);
}
byId("system-print").onclick = () => window.print();
byId("share-print").onclick = async event => {
  if (!preparedPrintFile) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await navigator.share({ files: [preparedPrintFile] });
  } catch (error) {
    if (error.name !== "AbortError") {
      byId("print-note").textContent = "Сохрани файл и открой его через «Файлы» → «Поделиться» → «Печать».";
    }
  } finally {
    button.disabled = false;
  }
};
byId("save-print").onclick = () => {
  if (preparedPrintFile) download(preparedPrintFile, preparedPrintFile.name);
};
byId("print-dialog").addEventListener("close", clearPrint);

byId("action-qr").onclick = () => { byId("actions-dialog").close(); openMemory(); };
byId("open-memory").onclick = byId("mobile-memory").onclick = () => openMemory();
byId("my-memory").oninput = event => updateMemory({ myMemory: event.target.value });
byId("other-memory").oninput = event => updateMemory({ otherMemory: event.target.value, revealed: false });
byId("memory-url").oninput = () => showMemoryLinkStatus("");
byId("memory-qr-form").onsubmit = event => {
  event.preventDefault();
  const card = memoryCard();
  if (!card) return;
  const input = byId("memory-url");
  const link = Album.cleanLink(input.value.trim());
  if (!link) {
    input.focus();
    showMemoryLinkStatus("Вставь HTTPS-ссылку длиной до 360 знаков.", true);
    return;
  }
  if (card.audioLink !== link) updateMemory({ audioLink: link });
  renderMemoryLink(card, card.giftLink ? "Обнови карточку по QR, чтобы сохранить ссылку в ней." : "QR со ссылкой добавлен на фото.");
};
byId("memory-remove-qr").onclick = () => {
  const card = memoryCard();
  if (!card) return;
  updateMemory({ audioLink: "" });
  renderMemoryLink(card, "Ссылка удалена.");
  byId("memory-add-qr").focus();
};
byId("reveal-memory").onclick = () => {
  if (memoryCard()?.myMemory.trim() && hasMemory(memoryCard())) updateMemory({ revealed: true });
};
byId("attach-audio").onclick = () => byId("audio-input").click();
byId("audio-input").onchange = event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  if (file.size > Album.AUDIO_LIMIT) {
    notice("Аудиофайл должен быть до 15 МБ.");
  } else {
    const mime = /^(audio\/|video\/webm|application\/ogg)/.test(file.type) ? file.type : {
      m4a: "audio/mp4", mp3: "audio/mpeg", webm: "audio/webm", ogg: "audio/ogg", wav: "audio/wav"
    }[file.name.split(".").at(-1).toLowerCase()];
    if (!mime) notice("Выбери M4A, MP3, WAV, OGG или WebM.");
    else updateMemory({ audio: new Blob([file], { type: mime }), audioName: file.name.slice(0, 100), revealed: false });
  }
};
byId("record-audio").onclick = recordAudio;
byId("download-audio").onclick = () => {
  const card = memoryCard();
  if (!card?.audio) return;
  const mediaType = card.audio.type.split(";", 1)[0];
  const extension = {
    "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/mpeg": "mp3", "audio/x-wav": "wav",
    "video/mp4": "mp4", "video/webm": "webm", "application/ogg": "ogg"
  }[mediaType] ?? mediaType.match(/^audio\/(?:x-)?([a-z0-9]+)$/)?.[1] ?? "audio";
  const name = (card.audioName || "Голосовая заметка").replace(/[\\/:*?"<>|]/g, "-");
  download(card.audio, /\.[a-z0-9]{2,5}$/i.test(name) ? name : name + "." + extension);
};
byId("remove-audio").onclick = () => updateMemory({ audio: null, audioName: "" });

async function finishRecordingForGift(card) {
  if (!state.recording) return;
  const { recorder } = state.recording;
  const previousAudio = card.audio;
  await new Promise((resolve, reject) => {
    recorder.addEventListener("stop", resolve, { once: true });
    recorder.addEventListener("error", reject, { once: true });
    if (recorder.state !== "inactive") recorder.stop();
  });
  if (card.audio === previousAudio) throw new Error("Не удалось сохранить новую запись.");
}

// A QR operation spans a network request. Keep the lock local to this card
// and verify both stored links again at each commit, even without Web Locks.
function withGiftLock(card, action) {
  if (!navigator.locks?.request) return action();
  return navigator.locks.request("album:qr:" + state.db?.name + ":" + card.id, { ifAvailable: true }, lock => {
    if (!lock) throw new CardConflict("QR уже меняется в другой вкладке. Дождись завершения и обнови страницу.");
    return action();
  });
}
function checkGiftLinks(stored, expected) {
  if (!stored || stored.giftLink !== expected.giftLink || stored.pendingGiftLink !== expected.pendingGiftLink) {
    throw new CardConflict("Карточка или QR изменились в другой вкладке. Обнови страницу и проверь ссылку.");
  }
}
function giftFields(card) {
  return JSON.stringify([card.myMemory, card.otherMemory, card.audioLink, card.caption, card.captionStyle,
    card.date, card.time, card.showDate, card.rotate, card.adjust, card.signature, card.song, card.openAt,
    card.textSheet, card.src, card.audioName, card.audio?.size ?? card.audio?.bytes?.byteLength,
    card.image?.size ?? card.image?.bytes?.byteLength]);
}

async function saveGift(card) {
  const expected = { ...card };
  const previous = AlbumGifts.isDriveLink(expected.pendingGiftLink) ? expected.pendingGiftLink : expected.giftLink;
  const link = await AlbumGifts.makeLink(previous);
  const snapshot = { ...card, pendingGiftLink: link };
  const fields = giftFields(snapshot);
  await writeCards([{ id: card.id }], "put", stored => {
    checkGiftLinks(stored, expected);
    if (giftFields(stored) !== fields) throw new CardConflict("Карточка изменилась. Обнови страницу перед отправкой.");
    return { ...stored, pendingGiftLink: link };
  });
  card.pendingGiftLink = link;
  if (card === memoryCard()) showGiftStatus("Сохраняем зашифрованную копию в Google Drive…");
  const savedLink = await AlbumGifts.save(link, snapshot);
  let changed;
  await writeCards([{ id: card.id }], "put", stored => {
    checkGiftLinks(stored, snapshot);
    changed = giftFields(stored) !== fields || giftFields(card) !== fields || card.audio !== snapshot.audio ||
      (!!stored.giftChanged && !snapshot.giftChanged);
    const updated = { ...stored, giftLink: savedLink, giftChanged: changed };
    delete updated.pendingGiftLink;
    return updated;
  });
  card.giftLink = savedLink;
  card.giftChanged = changed;
  delete card.pendingGiftLink;
  return changed;
}

byId("share-gift").onclick = event => {
  const card = memoryCard();
  if (!card || state.busy) return;
  if (!SharedBook.valid()) return;
  if (state.recordingPending) {
    showGiftStatus("Подтверди доступ к микрофону, чтобы сохранить запись.");
    return;
  }
  withBusy(event.currentTarget, async () => {
    try {
      if (!state.db) throw new Error("Сначала разреши браузеру сохранить карточку на устройстве.");
      if (!navigator.onLine) throw new Error("Для создания QR-кода нужен интернет. Послание сохранено на устройстве.");
      if (!AlbumGifts.canSave()) showGiftStatus("Подключаем Google Drive…");
      const authorization = AlbumGifts.connect();
      await Promise.all([authorization, finishRecordingForGift(card)]);
      const changed = await withGiftLock(card, () => saveGift(card));
      if (card === memoryCard()) {
        renderGiftShare(card);
        SharedBook.explain();
        showGiftStatus(changed ? "Фото с QR готово. Обнови послание ещё раз, чтобы добавить последние правки." : "Карточка в Google Drive. QR-код добавлен на фото.");
      }
      if (current() === card) syncMemoryStatus(card);
      renderGallery();
      queuePreview();
    } catch (error) {
      if (card === memoryCard()) showGiftStatus(error.message || "Не удалось сохранить карточку.", true);
      else notice("Не удалось сохранить послание к фото «" + titleFor(card).slice(0, 35) + "».");
    }
  });
};
byId("gift-revoke").onclick = () => { byId("revoke-confirm").hidden = false; };
byId("cancel-revoke").onclick = () => { byId("revoke-confirm").hidden = true; };
byId("revoke-now").onclick = event => {
  const card = memoryCard();
  if (!AlbumGifts.isDriveLink(card?.giftLink)) return;
  withBusy(event.currentTarget, async () => {
    try {
      await AlbumGifts.connect();
      const expected = { ...card };
      await withGiftLock(card, async () => {
        checkGiftLinks(await Album.readStore(state.db, "cards", card.id), expected);
        await AlbumGifts.revoke(expected.giftLink);
        await writeCards([{ id: card.id }], "put", stored => {
          checkGiftLinks(stored, expected);
          delete stored.giftLink;
          delete stored.giftChanged;
          delete stored.pendingGiftLink;
          return stored;
        });
      });
      delete card.giftLink;
      delete card.giftChanged;
      delete card.pendingGiftLink;
      if (card === memoryCard()) {
        renderGiftShare(card);
        showGiftStatus(card.audioLink ? "Послание отключено. На фото осталась твоя собственная ссылка." : "Ссылка отключена.");
      }
      if (current() === card) syncMemoryStatus(card);
      renderGallery();
      queuePreview();
    } catch (error) {
      if (card === memoryCard()) showGiftStatus(error.message || "Не удалось отключить ссылку.", true);
      else notice("Не удалось отключить QR для фото «" + titleFor(card).slice(0, 35) + "».");
    }
  });
};
byId("export-gift").onclick = event => {
  const card = memoryCard();
  if (hasMemory(card) && !(card.openAt > Date.now())) withBusy(event.currentTarget, async () => {
    download(await Album.encodeArchive([{ ...card }], true), "Odin-kadr-dve-versii.albom.json");
    notice("Карточка готова. Её можно открыть через «Импортировать альбом или карточку».");
  });
};
byId("memory-dialog").addEventListener("close", () => {
  if (byId("memory-dialog").open) return;
  forgetSharedLink();
  const recorder = state.recording?.recorder;
  if (recorder && recorder.state !== "inactive") recorder.stop();
  setLiveAudio(null);
  renderMemory.currentAudio = null;
  state.memory = null;
  renderGallery();
});

function backupEditor(snapshot) {
  const editor = editorState();
  editor.collage = collageForCards(editor.collage, snapshot);
  const draft = collageForCards(state.drafts.photos, snapshot);
  if (draft) editor.draft = { ...draft, paper: Album.paperChoice(state.drafts.photos.paper) };
  if (!snapshot.some(card => card.id === editor.selected)) {
    editor.selected = snapshot[0]?.id || null;
    editor.filter = snapshot[0]?.printed ? "printed" : "pending";
  }
  editor.library = Studio.snapshot(snapshot);
  return editor;
}
async function localBackup() {
  flushEdits();
  await cardWrites;
  if (state.practice) throw new Error("Заверши обучение перед сохранением копии.");
  if (!state.db || state.storageFailed) {
    if (state.db) await JournalData.load();
    const cards = Studio.personal().map(card => ({ ...card }));
    return { cards, editor:{ ...backupEditor(cards), journal:JournalData.snapshot(cards) } };
  }
  // A second tab may have added or binned a photo while this tab was idle.
  // Read the pictures, book references and library under one read-only lock.
  const tx = state.db.transaction(["cards","settings"]);
  const read = request => new Promise((resolve,reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const settings = tx.objectStore("settings");
  const [raw, journal, library] = await Promise.all([
    read(tx.objectStore("cards").getAll()), read(settings.get("journal")), read(settings.get("library"))
  ]);
  const snapshot = raw.filter(card => !card.demo).map(Album.unpackMedia);
  const editor = backupEditor(snapshot);
  if (library) editor.library = Studio.snapshot(snapshot,library);
  // Only an explicit local download contains the journal. The editor snapshot
  // used by QR gifts and the Google Drive album stays independent of it.
  editor.journal = JournalData.prepareImport(journal,snapshot);
  return { cards:snapshot, editor };
}
byId("export-backup").onclick = event => withBusy(event.currentTarget, async () => {
  const { cards:snapshot, editor } = await localBackup();
  if (!snapshot.length && !editor.journal.entries.length) { notice("Добавь фото или запись в дневник, чтобы сохранить копию."); return; }
  download(await Album.encodeArchive(snapshot, false, editor), "Fotoalbom-" + Album.localDate() + ".albom.json");
  notice("Копия альбома готова.");
});
byId("import-backup").onclick = () => byId("backup-input").click();
let fileSession = 0;
byId("files-dialog").addEventListener("close",() => { fileSession++; });
byId("backup-input").onchange = event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const session = fileSession;
  withBusy(byId("import-backup"), async () => {
    const { cards, gift, editor } = await Album.decodeArchive(file, true);
    if (editor?.sharedStory === 1 && !gift) {
      return JournalShare.receive(cards, editor, () => {
        byId("files-dialog").close();
        Journal.open();
      }, () => session === fileSession && byId("files-dialog").open);
    }
    const journal = JournalData.prepareImport(editor?.journal, cards);
    if (!cards.length && !journal.entries.length) throw new Error("В файле нет фотографий или записей дневника.");
    const ids = new Set([...state.cards, ...state.trash].map(card => card.id));
    const added = cards.filter(card => !ids.has(card.id));
    const incoming = new Set(cards.map(card => card.id));
    const restored = gift ? [] : state.trash.filter(card => incoming.has(card.id));
    // When merging albums, keep the current device's layout and settings.
    const empty = !hasPhotos();
    // A newer local version may have a revoked QR or an edited caption.
    if (restored.length) await Studio.moveBack(restored);
    if (added.length) await addCards(added, empty ? editor : null);
    Studio.merge(editor?.library, empty && !!added.length);
    const changes = await JournalData.merge(journal);
    if (!added.length && !restored.length && !changes) {
      notice(journal.entries.length ? "Дневник уже содержит эти записи." : "Эти кадры уже есть в альбоме.");
      return;
    }
    byId("files-dialog").close();
    const photos = added.length + restored.length;
    notice((photos ? "Добавлено " + cardLabel(photos) + (restored.length ? ", в том числе из корзины. " : ". ") : "") +
      (changes ? "Дневник восстановлен. Изменений — " + changes + "." : ""));
    if (gift) openMemory();
  });
};
byId("remove-photo").onclick = () => { byId("delete-confirm").hidden = false; };
byId("cancel-delete").onclick = () => { byId("delete-confirm").hidden = true; };
byId("delete-now").onclick = event => {
  const card = current();
  if (card) withBusy(event.currentTarget, async () => {
    await deleteCards([card]);
    byId("actions-dialog").close();
    notice(card.demo ? "Кадр убран из альбома." : "Кадр в корзине. Его можно вернуть через «Мой альбом».");
  });
};

function demoFile(name) {
  return globalThis.albumDemoAssets?.[name] || "./demo/" + name;
}

function seed() {
  const now = Date.now();
  return sampleText.map(([key, caption, date, cropY, otherMemory], index) => Album.makeCard({
    id: "demo-" + key, name: caption, caption, date, cropY, otherMemory,
    src: demoFile(key + (key === "sisters" ? "" : "-v2") + ".jpg"),
    thumbSrc: demoFile(key + (key === "sisters" ? "" : "-v2") + "-thumb.jpg"),
    width: 1122, height: 1402,
    added: now - index, demo: true, captionStyle: "hand"
  }));
}

// Only the editor switches to examples. Retain the actual objects (including
// Blobs and undo history) and never give the practice editor a DB connection.
function beginPractice() {
  flushEdits();
  const blank = emptyEditor();
  const saved = Object.fromEntries(Object.keys(blank).map(name => [name, state[name]]));
  const history = edits, film = byId("film"), offset = film.scrollLeft;
  const cards = seed().map(card => ({ ...card, id:"practice-" + card.id }));
  function reset() {
    sheetAnimation?.cancel();
    displayedPhoto = newlyAdded = null;
    setTool(null);
  }
  reset();
  Object.assign(state, blank, { cards, selected:cards[0].id, practice:true });
  edits = editHistory();
  return () => {
    reset();
    for (const card of cards) imageCache.delete(card.id);
    Object.assign(state, saved);
    delete state.practice;
    edits = history;
    refresh();
    edits.update();
    film.scrollLeft = offset;
  };
}

// Keep the exact source for edited samples and for every saved composition.
function refreshSamples(last) {
  const used = new Set([last?.partner, ...(last?.layout === "pair" ? [last.selected] : []),
    ...[last?.collage, state.drafts.samples].flatMap(item => (item?.slots || []).map(slot => slot.cardId))]);
  const samples = seed();
  const changed = [];
  for (const card of state.cards) {
    if (!card.demo || used.has(card.id) || card.width !== 512 || card.height !== 1024 || card.giftLink ||
      card.giftChanged || card.giftFileId || card.src !== demoFile(card.id.slice(5) + ".jpg")) continue;
    const sample = samples.find(item => item.id === card.id);
    if (!sample || !Object.keys(sample).every(key =>
      ["added", "width", "height", "src", "thumbSrc"].includes(key) || sample[key] === card[key])) continue;
    const { src, thumbSrc, width, height } = sample;
    Object.assign(card, { src, thumbSrc, width, height });
    changed.push(card);
  }
  return changed;
}

async function start() {
  try {
    state.db = await Album.openDB(publicEdition ? "eto-v-albom-public" : "eto-v-albom");
    const [cards, hasSeed, last, drafts] = await Promise.all([
      Album.readStore(state.db, "cards"), Album.readStore(state.db, "settings", "seed"),
      Album.readStore(state.db, "settings", "editor"), Album.readStore(state.db, "settings", "collageDrafts")
    ]);
    state.cards = cards.map(Album.unpackMedia);
    state.binaryStorage = !(await Album.supportsBlobs(state.db));
    if (state.binaryStorage) {
      byId("local-status").textContent = "В этом режиме браузер может удалить альбом после закрытия окна. Сохрани копию перед выходом.";
    }
    if (!hasSeed && !cards.length) {
      state.cards = seed();
      await Album.writeStores(state.db, ["cards", "settings"], tx => {
        const store = tx.objectStore("cards");
        state.cards.forEach(card => store.put(card));
        tx.objectStore("settings").put(true, "seed");
      });
    }
    state.drafts = drafts || {};
    pruneDrafts();
    if (last) restoreEditor(last, state.cards);
    const replacements = refreshSamples(last);
    if (replacements.length) await writeCards(replacements).catch(storageProblem);
  } catch (error) {
    console.error(error);
    state.db = null;
    if (!state.cards.length) state.cards = seed();
    storageProblem();
  }
  sortCards();
  state.examples = Boolean(current()?.demo) && hasPhotos();
  if (!inView().some(card => card.id === state.selected)) state.selected = inView()[0]?.id || null;
  await Studio.mount().catch(storageProblem);
  Journal.mount();
  const restoreMode = WorkModes.mount();
  refresh();
  byId("add-photos").disabled = false;
  byId("gallery-add").disabled = false;
  byId("open-settings").disabled = false;
  AlbumRelease.mount({
    blocked:() => WorkModes.blockedUpdate(),
    notice,
    canReload: () => state.db && !state.storageFailed && !pendingEdits.size && !state.saving && !state.busy &&
      !state.recording && !state.recordingPending && !drag && WorkModes.canUpdate() &&
      !document.querySelector("dialog[open]:not(.sheet-mode)")
  });
  QuickTour.mount(restoreMode);
}

function confirmTextCopy(deleted) {
  // The editor is already busy. Wait for the choice outside the write lock.
  const dialog = Studio.panel("text-conflict", deleted ? "Лист уже удалён" : "Лист уже изменён",
    deleted ? "Сохранить твой текст отдельным листом? Удалённый лист не вернётся в альбом."
      : "В другой вкладке сохранили новую версию. Сохранить твой текст отдельным листом?", "narrow");
  const cancel = Studio.button("Отмена", () => dialog.close());
  const copy = Studio.button("Сохранить копию", () => dialog.close("copy"), "button primary");
  dialog.append(Studio.row(cancel, copy));
  cancel.focus({ preventScroll: true });
  return new Promise(resolve => dialog.addEventListener("close", () => {
    const confirmed = dialog.returnValue === "copy";
    // The editor becomes interactive again after its save handler settles.
    if (!confirmed) requestAnimationFrame(() => {
      if (byId("text-dialog").open && document.activeElement === document.body) {
        byId("text-save").focus({ preventScroll: true });
      }
    });
    resolve(confirmed);
  }, { once: true }));
}

function sheetContent(sheet) {
  return JSON.stringify(Album.cleanTextSheet({ ...sheet, framed: false }));
}

function invalidateTextImage(id) {
  imageCache.delete(id);
  if (thumbURLs.has(id)) URL.revokeObjectURL(thumbURLs.get(id));
  thumbURLs.delete(id);
}

function replaceLocalTextCard(original, record) {
  const index = state.cards.indexOf(original);
  if (index < 0) return;
  invalidateTextImage(original.id);
  if (record) state.cards[index] = Album.unpackMedia(record);
  else state.cards.splice(index, 1);
}

async function saveTextSheet(values, original) {
  if (state.practice) throw new Error("Сначала заверши обучение.");
  if (!state.db) throw new Error("Браузер не может сохранить лист в альбоме. Скачай JPG или PDF.");
  const add = async () => {
    const card = Album.makeCard({ ...values, captionStyle: "sans", showDate: false, fit: "contain" });
    await addCards([card]);
    return card;
  };
  if (!original) return add();
  if (!state.cards.includes(original) || !original.textSheet) throw new Error("Этот лист уже закрыт. Открой его снова.");

  // Framing belongs to the photo editor, not the sheet. Keep that setting,
  // the caption, audio and QR from the latest record in this transaction.
  const previous = sheetContent(original.textSheet);
  const conflict = new Error("Лист изменён");
  let saved, deleted;
  try {
    await writeCards([{ ...values, id: original.id }], "put", (current, edit) => {
      deleted = !current;
      if (!current?.textSheet || sheetContent(current.textSheet) !== previous) throw conflict;
      const textSheet = { ...edit.textSheet };
      if (current.textSheet.framed) textSheet.framed = true;
      else delete textSheet.framed;
      saved = { ...current, ...edit, textSheet };
      if (saved.giftLink || saved.pendingGiftLink) saved.giftChanged = true;
      return saved;
    });
  } catch (error) {
    if (error !== conflict) throw error;
    if (!await confirmTextCopy(deleted)) throw new DOMException("Отменено", "AbortError");
    const [latest, trashed] = await Promise.all([
      Album.readStore(state.db, "cards", original.id),
      Album.readStore(state.db, "settings", "bin:" + original.id)
    ]);
    const copy = await add();
    replaceLocalTextCard(original, latest);
    if (!latest && trashed && !state.trash.some(card => card.id === original.id)) {
      state.trash.unshift(Album.unpackMedia(trashed));
    }
    refresh();
    return copy;
  }
  replaceLocalTextCard(original, saved);
  refresh();
  return saved;
}

const textEditor = TextSheet.mount({
  ready: printFonts, onSave: saveTextSheet, onPrint: preparePrint, onDownload: download,
  busy: withBusy, showLarge: canvas => SheetDetail.open(canvas), notice
});
const mainPaper = CollageEditor.bindPalette(byId("palette"), paper => changeSettings({ paper }));
const collageEditor = CollageEditor.mount({
  getCards: catalog,
  getSelection: () => state.selected,
  getSettings: () => state.settings,
  titleFor, thumbElement, photoTile, searchCards, notice,
  getDraft: () => state.drafts[draftKey()],
  saveDraft,
  loadImage: sourceImage,
  onApply: (collage, paper, tutorial) => {
    if (tutorial && !state.practice) return;
    setTool(null);
    changeSettings({ layout: "custom", collage, paper });
  },
  onAddPhotos: importImages,
  onAddText: (place, card, landscape) => textEditor.open(card, place, landscape)
});

start();
