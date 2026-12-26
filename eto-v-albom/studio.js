"use strict";

// Independent album metadata. Version 2 databases keep their existing object stores.
// Deleted records live under bin:* in settings so older releases cannot show them.
const Studio = (() => {
  const personal = () => state.cards.filter(c => !c.demo);
  const emptyLibrary = () => ({ albums: [], projects: [], stock: null });
  let library = emptyLibrary();
  const save = () => saveStore("settings", store => store.put(library, "library"));
  const cardMap = cards => new Map(cards.map(card => [card.id, card]));
  const identify = (ids, cards = state.cards) => {
    const map = cardMap(cards);
    return (ids || []).map(id => map.get(id)).filter(Boolean);
  };
  const cleanName = value => typeof value === "string" ? value.trim().slice(0, 64) : "";
  const validId = id => typeof id === "string" && /^[\w-]{4,80}$/.test(id);
  const safeList = value => Array.isArray(value) ? value : [];
  function normalize(input, cards) {
    const out = emptyLibrary();
    const available = new Set(cards.map(c => c.id));
    const used = new Set();
    if (Number.isInteger(input?.stock)) out.stock = Album.clamp(input.stock, 0, 99999);
    for (const item of safeList(input?.albums)) {
      if (!validId(item?.id) || !cleanName(item.name) || used.has(item.id)) continue;
      used.add(item.id);
      const ids = [...new Set(safeList(item.ids).filter(id => available.has(id)))];
      out.albums.push({ id: item.id, name: cleanName(item.name), ids,
        cover: ids.includes(item.cover) ? item.cover : ids[0] || "",
        color: ["blue", "leaf", "rose", "ochre"].includes(item.color) ? item.color : "blue",
        link: AlbumGifts.isDriveLink(item.link) ? item.link : "",
        pending: AlbumGifts.isDriveLink(item.pending) ? item.pending : "" });
    }
    for (const item of safeList(input?.projects)) {
      if (!validId(item?.id) || !cleanName(item.name) || used.has(item.id)) continue;
      const collage = collageForCards(item.collage, cards);
      if (!collage) continue;
      used.add(item.id);
      out.projects.push({ id: item.id, name: cleanName(item.name), collage, paper: Album.paperChoice(item.paper) });
    }
    return out;
  }
  function snapshot(cards, input = library) {
    const out = normalize(input, cards);
    out.albums.forEach(a => { delete a.pending; });
    // Example projects are local even if a photo identifier has been reused.
    out.projects = out.projects.filter(project => project.collage.slots.some(s => s.cardId));
    return out;
  }
  function merge(input, empty = false) {
    if (!input) return;
    const next = normalize(input, personal());
    let changed = false;
    for (const field of ["albums","projects"]) {
      const known = new Set(library[field].map(x => x.id));
      const additions = next[field].filter(x => !known.has(x.id));
      if (additions.length) changed = true;
      library[field].push(...additions);
    }
    if (empty && next.stock !== null && library.stock !== next.stock) {
      library.stock = next.stock;
      changed = true;
    }
    if (!changed) return;
    save();
    showStock();
  }
  function install(input) {
    library=normalize(input,[...state.cards,...state.trash]);
    showStock();
  }

  // The only HTML passed to panel is static. Album and caption text is always a text node.
  function panel(id, title, subtitle = "", classes = "") {
    const d = document.createElement("dialog");
    d.className = "dialog atelier " + classes;
    d.id = id;
    d.setAttribute("aria-labelledby", id + "-title");
    const head = textElement("div", "", "dialog-head");
    const group = textElement("div", "");
    const h = textElement("h2", title);
    h.id = id + "-title";
    group.append(h);
    if (subtitle) group.append(textElement("p", subtitle));
    const close = button("", () => d.close(), "icon-button", "close", "Закрыть");
    close.dataset.close = "";
    head.append(group, close);
    d.append(head);
    document.body.append(d);
    d.addEventListener("close", () => {
      if (d.contains(toast)) document.body.append(toast);
      d.remove();
    }, { once: true });
    d.showModal();
    return d;
  }
  function button(text, handler, style = "button compact secondary", icon = "", label = "") {
    const el = textElement("button", text, style);
    el.type = "button";
    if (icon) el.prepend(useIcon(icon));
    if (label) {
      el.setAttribute("aria-label", label);
      el.title = label;
    }
    el.onclick = handler;
    return el;
  }
  function row(...elements) {
    const r = textElement("div", "", "atelier-row");
    r.append(...elements);
    return r;
  }
  function field(label, el) {
    const wrapper = textElement("label", "", "atelier-field");
    wrapper.append(textElement("span", label), el);
    return wrapper;
  }
  function input(value, type = "text", maxLength = 64) {
    const el = document.createElement("input");
    el.type = type;
    el.value = value;
    el.maxLength = maxLength;
    return el;
  }
  function select(options, value) {
    const el = document.createElement("select");
    for (const [key, label] of options) el.add(new Option(label, key));
    el.value = value;
    return el;
  }
  function menu(parent, title, detail, icon, handler, id) {
    const b = button("", handler, "menu-item", icon);
    const text = textElement("span", title);
    if (detail) text.append(textElement("small", detail));
    b.append(text, useIcon("arrow"));
    if (id) b.id = id;
    parent.append(b);
    return b;
  }
  function confirmAction(title, detail, text, callback, danger = false) {
    const d = panel("studio-confirm", title, detail, "narrow");
    const yes = button(text, () => withBusy(yes, async () => {
      await callback();
      d.close();
    }), danger ? "button secondary danger" : "button primary");
    const buttons = row(button("Отмена", () => d.close()), yes);
    d.append(buttons);
  }
  const note = text => textElement("p", text, "form-note");
  function showCard(card) {
    if (!card) return;
    WorkModes.photoEditor();
    for (const dialog of document.querySelectorAll("dialog[open]:not(.sheet-mode)")) dialog.close();
    setTool(null);
    state.examples = !!card.demo && hasPhotos();
    state.filter = card.printed ? "printed" : "pending";
    state.selected = card.id;
    state.partner = null;
    if (state.settings.layout === "custom") state.settings.layout = "caption";
    refresh();
    saveSettings();
  }
  const section = title => textElement("h3", title, "atelier-section");
  function grid(cards, handler = showCard) {
    const list = textElement("div", "", "album-photos studio-grid");
    for (const c of cards) {
      const tile = photoTile(c);
      tile.dataset.id = c.id;
      tile.onclick = () => handler(c, tile);
      list.append(tile);
    }
    return list;
  }

  // Choose in tap order, across search results and collections. The working
  // selection stays separate from the document until the user accepts it.
  function choose({ title = "Выбрать фото", cards = catalog(), initial = [], limit = Infinity,
    min = 1, accept, compact = false, allowAlbums = true, upload = false, onUpload = personal }) {
    const d = panel("studio-picker", title, "Нажимай в том порядке, в котором нужны кадры.", "studio-wide pick-panel");
    const selected = new Set(identify(initial, cards).map(c => c.id).slice(0, limit));
    const search = input("", "search", 100);
    search.placeholder = "Текст, имя, подпись или дата";
    search.setAttribute("aria-label", "Поиск снимков");
    const groups = [["all", "Все фото"], ["favorite", "Избранное"]];
    if (allowAlbums) for (const a of library.albums) groups.push([a.id, a.name]);
    const filter = select(groups, "all");
    filter.setAttribute("aria-label", "Из альбома");
    const filters = row(search, filter);
    filters.classList.add("picker-filters");
    const list = grid([]);
    const count = textElement("strong", "");
    count.setAttribute("aria-live","polite");
    const all = button("Выбрать все", () => {
      const rest = visible.some(c => !selected.has(c.id));
      for (const c of visible) {
        if (rest && selected.size < limit) selected.add(c.id);
        else if (!rest) selected.delete(c.id);
      }
      update();
    }, "text-button");
    const reset = button("Сбросить", () => { selected.clear(); update(); }, "text-button");
    const apply = button("Готово", () => {
      const picked = identify([...selected], cards);
      if (picked.length < min || picked.length > limit) return;
      d.close();
      accept(picked);
    }, "button primary", "check");
    apply.id = "studio-pick-apply";
    const footer = row(count, apply);
    footer.classList.add("pick-footer");
    d.append(filters, row(all, reset), list, footer);
    if (upload) {
      const files = input("", "file");
      files.accept = "image/*";
      files.multiple = limit !== 1;
      files.hidden = true;
      const add = button("Добавить фото", () => files.click(), "text-button","plus");
      files.onchange = () => {
        const batch = Array.from(files.files);
        files.value = "";
        if (!batch.length) return;
        withBusy(add, async () => {
          const extra = await importImages(batch);
          if (!extra.length || !d.open) return;
          cards = onUpload(extra);
          if (limit===1 || ![...selected].some(id => cards.some(c => c.id === id))) selected.clear();
          for (const c of extra) if (selected.size < limit) selected.add(c.id);
          filter.value = "all";
          search.value = "";
          render();
        });
      };
      all.parentElement.append(add, files);
    }
    let visible = [];
    function update() {
      const order = new Map([...selected].map((id,i) => [id, i + 1]));
      for (const item of list.querySelectorAll("[data-id]")) {
        item.setAttribute("aria-pressed", String(order.has(item.dataset.id)));
        item.dataset.order = order.get(item.dataset.id) || "";
      }
      count.textContent = selected.size + (Number.isFinite(limit) ? " из " + limit : " выбрано");
      apply.disabled = selected.size < min;
      all.hidden = !visible.length || limit === 1;
      all.textContent = visible.every(c => selected.has(c.id)) ? "Снять выбор" : "Выбрать все";
      reset.disabled = !selected.size;
    }
    function render() {
      const group = library.albums.find(a => a.id === filter.value);
      const source = group ? identify(group.ids, cards) : filter.value === "favorite" ? cards.filter(c => c.favorite) : cards;
      visible = searchCards(source, search.value);
      const tiles = grid(visible, c => {
        if (selected.has(c.id)) selected.delete(c.id);
        else {
          if (limit === 1) selected.clear();
          if (selected.size >= limit) { notice("Для этого макета достаточно " + limit + " фото. Сними выбор с одного из них."); return; }
          selected.add(c.id);
        }
        update();
      });
      list.replaceChildren(...Array.from(tiles.children));
      if (!visible.length) list.append(note(cards.length ? "Здесь пока нет подходящих фото." : "Сначала добавь свои снимки."));
      list.scrollTop = 0;
      update();
    }
    search.oninput = filter.onchange = render;
    if (compact) filters.hidden = true;
    render();
    return d;
  }

  function actions(card, custom) {
    const love = byId("photo-love");
    love.hidden = custom || !card;
    love.querySelector("span").textContent = card?.favorite ? "Убрать из избранного" : "В избранное";
    love.setAttribute("aria-pressed", String(!!card?.favorite));
    byId("photo-classify").hidden = custom || !card || card.demo;
    byId("photo-journal").hidden = custom || !card || card.demo;
    byId("photo-journal").onclick = () => {
      byId("actions-dialog").close();
      Journal.open({ cards:[card] });
    };
    byId("save-applied").hidden = !custom;
    love.onclick = () => {
      card.favorite = !card.favorite;
      saveCard(card, { favorite: card.favorite });
      byId("actions-dialog").close();
      renderGallery();
      notice(card.favorite ? "Снимок в избранном." : "Снимок убран из избранного.");
    };
    byId("photo-classify").onclick = () => {
      const d = panel("assign-photo", "В какой альбом?", titleFor(card), "narrow");
      const create = button("Новый альбом", () => { d.close(); editAlbum(null, [card.id]); }, "button compact primary", "plus");
      d.append(create);
      for (const a of library.albums) {
        const included = a.ids.includes(card.id);
        menu(d, a.name, included ? "Убрать из этого альбома" : "Добавить снимок", included ? "check" : "album", () => {
          a.ids = included ? a.ids.filter(id => id !== card.id) : [...a.ids,card.id];
          if (!a.ids.includes(a.cover)) a.cover = a.ids[0] || "";
          save();
          d.close();
          byId("actions-dialog").close();
          notice(included ? "Снимок остался в общей коллекции." : "Добавлено в «" + a.name + "».");
        });
      }
    };
  }

  async function toTrash(cards) {
    if (!cards.length) return;
    const db = state.db;
    const pack = state.binaryStorage || appleMedia;
    flushEdits();
    await cardWrites;
    const stamp = { trashedAt: Date.now(), trashRevision: Album.newId() };
    const moved = db ? [] : cards.map(card => ({ ...card, ...stamp }));
    if (db) await writeCardRows(db, cards.map(card => card.id), (tx, current, index) => {
      if (!current) throw new CardConflict("Кадр уже удалён в другой вкладке. Обнови страницу.");
      // Move the current record, including any newer audio or edits. Never
      // overwrite a different item already in the bin under the same id.
      const record = { ...current, ...stamp };
      tx.objectStore("settings").add(record, "bin:" + record.id);
      tx.objectStore("cards").delete(record.id);
      moved[index] = record;
    }, { pack });
    state.trash.unshift(...moved.map(Album.unpackMedia));
  }
  async function moveBack(cards, erase = false) {
    if (!cards.length) return;
    const restore = ({ trashedAt, trashRevision, ...card }) => card;
    const restored = state.db ? [] : cards.map(restore);
    if (state.db) await writeCardRows(state.db, cards.map(card => card.id), (tx, current, index) => {
      const previous = cards[index];
      // Older bins have only a timestamp. A new revision also distinguishes
      // a card restored and trashed again while this tab was inactive.
      if (!current || current.trashedAt !== previous.trashedAt || current.trashRevision !== previous.trashRevision) {
        throw new CardConflict("Корзина изменилась в другой вкладке. Обнови страницу и проверь выбор.");
      }
      if (!erase) {
        restored[index] = restore(current);
        tx.objectStore("cards").add(restored[index]);
      }
      tx.objectStore("settings").delete("bin:" + current.id);
    }, { bin: true, pack: !erase && (state.binaryStorage || appleMedia) });
    const ids = new Set(cards.map(c => c.id));
    state.trash = state.trash.filter(c => !ids.has(c.id));
    if (!erase) {
      state.cards.push(...restored.map(Album.unpackMedia));
      sortCards();
      state.examples = false;
      state.selected = restored[0].id;
      state.filter = restored[0].printed ? "printed" : "pending";
      if (state.settings.layout === "custom") state.settings.layout = "caption";
      saveSettings();
    } else {
      for (const id of ids) {
        const url = thumbURLs.get(id);
        if (url) URL.revokeObjectURL(url);
        thumbURLs.delete(id);
        imageCache.delete(id);
      }
      library = normalize(library, [...state.cards,...state.trash]);
      if (!textEditor.drafts.removeCards([...ids])) notice("Не удалось удалить локальный черновик текста.");
      save();
    }
    refresh();
  }
  function bin(parent) {
    const info = "Снимки остаются на этом устройстве до очистки. В копии альбома корзины нет.";
    parent.replaceChildren(note(info));
    const cards = state.trash;
    if (!cards.length) { parent.append(note("Корзина пуста.")); return; }
    const update = async (list, erase) => {
      await moveBack(list, erase);
      bin(parent);
    };
    const erase = list => confirmAction("Удалить навсегда?", "Восстановить " + cardLabel(list.length) + " из корзины будет нельзя. Уже созданные QR останутся доступны по ссылке.", "Удалить", () => update(list,true), true);
    parent.append(row(
      button("Вернуть всё", e => withBusy(e.currentTarget, () => update(cards, false)), "button compact primary", "undo"),
      button("Очистить", () => erase(cards), "text-button danger")));
    for (const c of cards) {
      const line = row(thumbElement(c), textElement("strong", titleFor(c)),
        button("Вернуть", e => withBusy(e.currentTarget, () => update([c],false)), "text-button"),
        button("", () => erase([c]), "icon-button danger", "trash", "Удалить навсегда «" + titleFor(c) + "»"));
      line.classList.add("bin-line");
      parent.append(line);
    }
  }

  const swatches = [["blue","Синий"],["leaf","Шалфей"],["rose","Розовый"],["ochre","Охра"]];
  function editAlbum(album, initial = [], done = () => {}) {
    const d = panel("edit-album", album ? "Обложка альбома" : "Новый альбом", "", "narrow");
    const name = input(album?.name || "");
    name.id = "album-name";
    name.placeholder = "Например, Лето у моря";
    const color = select(swatches, album?.color || "blue");
    let ids = album ? [...album.ids] : [...initial];
    let cover = album?.cover || ids[0];
    const no = button("Выбрать снимки", () => choose({ cards: personal(), initial: ids, min: 0, upload: true,
      accept: chosen => {
        const inTrash = new Set(state.trash.map(c => c.id));
        ids = [...chosen.map(c => c.id), ...ids.filter(id => inTrash.has(id))];
        if (!ids.includes(cover)) cover = ids[0];
        update();
      } }), "button compact secondary", "album");
    no.id = "album-select";
    const focus = button("На обложку", () => choose({ cards: identify(ids), limit: 1, initial: [cover], compact: true,
      title: "Фото на обложке", accept: ([c]) => { cover = c.id; update(); } }));
    const coverArt = textElement("div", "", "book-preview");
    const apply = button("Сохранить", () => {
      if (!name.value.trim()) { name.focus(); return; }
      const meta = { name: cleanName(name.value), color: color.value, ids, cover: cover || "" };
      if (album) Object.assign(album, meta);
      else library.albums.unshift({ id: Album.newId(), ...meta });
      save();
      d.close();
      done();
      if (byId("actions-dialog").open) byId("actions-dialog").close();
      notice("Альбом сохранён.");
    }, "button primary","check");
    apply.id = "album-save";
    function update() {
      const chosen = identify(ids);
      coverArt.replaceChildren(book(name.value.trim() || "Мой альбом", color.value, identify([cover])[0] || chosen[0], chosen.length));
      focus.disabled = !chosen.length;
      apply.disabled = !name.value.trim();
    }
    color.onchange = name.oninput = update;
    d.append(coverArt, field("Название", name), field("Цвет переплёта", color), row(no, focus), row(apply));
    update();
  }
  function book(name, color, card, count) {
    const cover = textElement("span", "", "album-book");
    cover.dataset.tone = color;
    const frame = textElement("span", "", "cover-panel");
    frame.append(card ? thumbElement(card) : useIcon("photo"));
    cover.append(frame, textElement("strong",name), textElement("small",cardLabel(count)));
    return cover;
  }
  function openAlbum(album, refreshAlbums) {
    const d = panel("collection-detail", album.name, "", "studio-wide");
    const body = textElement("div", "");
    d.append(body);
    function render() {
      d.querySelector("h2").textContent = album.name;
      const cards = identify(album.ids, personal());
      const tools = row(button("Изменить", () => editAlbum(album, [], () => { render(); refreshAlbums(); }), "button compact secondary", "palette"));
      body.replaceChildren(tools);
      if (cards.length) {
        if (typeof PrintStudio !== "undefined") tools.append(button("На листы", () => PrintStudio.open("series", cards), "button compact secondary","print"));
        tools.append(button("В дневник", () => Journal.open({ cards, bookTitle:album.name }), "button compact secondary","journal"));
        body.append(grid(cards));
      } else body.append(note("Нажми «Изменить», чтобы добавить снимки."));
      if (typeof SharedBook !== "undefined" && (cards.length || album.link)) SharedBook.controls(body, album, cards);
      const remove = button("Удалить альбом", () => confirmAction("Удалить альбом?", "Все фото останутся в общей коллекции.", "Удалить", () => {
        library.albums = library.albums.filter(a => a !== album);
        save();
        d.close();
        refreshAlbums();
      }, true), "text-button danger");
      remove.disabled = !!album.link;
      body.append(remove);
      if (album.link) {
        const hint=note("Перед удалением альбома отключи его QR.");
        hint.classList.add("qr-removal");
        body.append(hint);
      }
    }
    render();
  }
  function albums(parent) {
    parent.replaceChildren();
    const create = button("Новый альбом", () => editAlbum(null, [], () => albums(parent)), "button compact primary", "plus");
    create.id = "new-album";
    parent.append(row(create, textElement("small", "Один снимок может быть в нескольких альбомах.")));
    if (!library.albums.length) {
      parent.append(blank("Собери свою историю", "Выбери снимки, дай альбому имя и поставь любимый кадр на обложку.", "album"));
      return;
    }
    const shelf = textElement("div", "", "book-shelf");
    for (const a of library.albums) {
      const cards = identify(a.ids, personal());
      const b = button("", () => openAlbum(a, () => albums(parent)), "book-button");
      b.append(book(a.name, a.color, cards.find(c => c.id === a.cover) || cards[0], cards.length));
      shelf.append(b);
    }
    parent.append(shelf);
  }
  function saveProject(draft) {
    const slots = draft?.slots || [];
    if (!slots.some(s => s.cardId)) { notice("Для проекта нужен хотя бы один снимок."); return; }
    const d = panel("name-project", "Сохранить проект", "Каждое сохранение создаёт отдельную копию макета. Фото берутся из альбома.", "narrow");
    const name = input("Коллаж " + (library.projects.length + 1));
    name.id = "project-name";
    const apply = button("Сохранить", () => {
      if (!cleanName(name.value)) { name.focus(); return; }
      library.projects.unshift({ id: Album.newId(), name: cleanName(name.value), collage: Album.normalizeCollage(draft), paper: Album.paperChoice(draft.paper) });
      save();
      d.close();
      notice("Проект сохранён. Открыть можно в «Студия → Проекты».");
    }, "button primary", "saved");
    apply.id = "save-project";
    d.append(field("Название проекта", name), row(apply));
    name.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) apply.click(); };
    name.focus();
    name.select();
  }
  function openProject(project, first) {
    const key = first.demo ? "samples" : "photos";
    const draft = state.drafts[key];
    function enter(resume = false) {
      WorkModes.photoEditor();
      for (const d of document.querySelectorAll("dialog[open]:not(.sheet-mode)")) d.close();
      setTool(null);
      if (!resume || draftKey() !== key) {
        state.examples = !!first.demo && hasPhotos();
        state.filter = first.printed ? "printed" : "pending";
        state.selected = first.id;
        if (!resume) state.settings = { ...state.settings, layout: "custom",
          paper: project.paper, collage: Album.normalizeCollage(project.collage) };
        saveSettings();
        refresh();
      }
      collageEditor.open(null, { exactProject: !resume });
    }
    if (!draft?.slots?.some(s => s.cardId)) return enter();
    // A manual save may have already copied this draft under another name.
    const collage = Album.normalizeCollage(draft);
    const paper = Album.paperChoice(draft.paper);
    const content = JSON.stringify(collage);
    const same = (layout, color) => layout && Album.paperChoice(color) === paper &&
      JSON.stringify(Album.normalizeCollage(layout)) === content;
    if (library.projects.some(p => same(p.collage, p.paper))) return enter();

    const d = panel("project-draft-conflict", "Есть черновик коллажа",
      "Продолжи его или сохрани отдельно в «Проектах» и открой «" + project.name + "».", "narrow");
    const resume = button("К черновику", () => enter(true));
    resume.id = "resume-collage-draft";
    const keep = button("Сохранить и открыть", () => withBusy(keep, async () => {
      d.inert = true;
      try {
        if (!state.db) throw new Error();
        const [revision, drafts] = await Promise.all([
          Album.readStore(state.db, "settings", "revision"),
          Album.readStore(state.db, "settings", "collageDrafts")
        ]);
        const base = "Черновик · " + Album.formatDate(Album.localDate());
        const names = new Set(library.projects.map(p => p.name));
        let name = base;
        for (let i = 2; names.has(name); i++) name = base + " (" + i + ")";
        const copy = { id: Album.newId(), name, collage, paper };
        const next = { ...library, projects: [copy, ...library.projects] };
        const remaining = { ...drafts };
        delete remaining[key];
        // Both writes must commit before the editor can replace the draft on
        // its first change or clear it on Apply. Keep the other collection intact.
        await Album.writeStores(state.db, ["settings"], (tx, saved) => {
          const cards = [...state.cards, ...state.trash];
          if (!same(drafts?.[key], drafts?.[key]?.paper) ||
              JSON.stringify(normalize(saved, cards)) !== JSON.stringify(normalize(library, cards))) throw new Error();
          const store = tx.objectStore("settings");
          store.put({ ...saved, projects: [copy, ...safeList(saved?.projects)] }, "library");
          store.put(remaining, "collageDrafts");
        }, { readSetting: "library", expected: revision });
        library = next;
        delete state.drafts[key];
      } catch (error) {
        notice(error?.name === "QuotaExceededError" ? "Не хватило места. Черновик остался в редакторе."
          : "Не удалось сохранить проект. Вернись к черновику и проверь, не открыт ли альбом в другой вкладке.");
        return;
      } finally { d.inert = false; }
      if (d.open) {
        enter();
        notice("Черновик сохранён в «Студия → Проекты».");
      }
    }), "button primary");
    keep.id = "keep-collage-draft";
    d.addEventListener("cancel", event => { if (d.inert) event.preventDefault(); });
    d.append(row(resume, keep));
    resume.focus({ preventScroll:true });
  }
  function projects(parent) {
    parent.replaceChildren();
    if (!library.projects.length) parent.append(blank("Здесь будут твои коллажи", "В редакторе коллажа нажми на значок сохранения рядом с кнопкой увеличения.", "saved"));
    for (const project of library.projects) {
      const { collage, name } = project;
      const ids = collage.slots.map(s => s.cardId).filter(Boolean);
      const cards = identify(ids);
      const first = cards[0];
      const missing = ids.length - cards.length;
      const b = button("", () => {
        if (missing || !first) { notice("Сначала восстанови недостающие снимки из корзины."); return; }
        openProject(project, first);
      }, "project-card");
      const thumbs = textElement("span", "", "project-thumbs");
      for (const c of cards.slice(0, 3)) thumbs.append(thumbElement(c));
      const desc = textElement("span", name);
      desc.append(textElement("small", missing ? "Часть снимков в корзине" : Album.collageTemplate(collage.template).title + " · " + cardLabel(cards.length)));
      b.append(thumbs, desc);
      const remove = button("", () => confirmAction("Удалить проект?", "Снимки останутся в альбоме.", "Удалить", () => {
        library.projects = library.projects.filter(p => p !== project);
        save();
        projects(parent);
      }, true), "icon-button danger", "trash", "Удалить проект «" + name + "»");
      parent.append(row(b,remove));
    }
  }
  function blank(title, message, icon) {
    const empty = textElement("div", "", "studio-empty");
    empty.append(useIcon(icon), textElement("strong", title), note(message));
    return empty;
  }
  function dated(parent, mode) {
    const cards = personal().slice().sort((a,b) => (b.date+b.time).localeCompare(a.date+a.time) || b.added - a.added);
    const today = Album.localDate();
    if (mode === "today") {
      const same = cards.filter(c => c.date && c.date.slice(5) === today.slice(5) && c.date < today);
      parent.append(section(Album.formatDate(today,false)));
      if (!same.length) parent.append(blank("В этот день", "Здесь появятся фотографии, сделанные в этот день в прошлые годы. Проверь дату в подписи снимка.", "calendar"));
      for (const year of new Set(same.map(c => c.date.slice(0,4)))) {
        parent.append(section(Album.countLabel(+today.slice(0,4) - +year, ["год","года","лет"]) + " назад"),
          grid(same.filter(c => c.date.startsWith(year))));
      }
      return;
    }
    if (!cards.length) { parent.append(blank("Добавь свои фотографии", "Снимки распределятся по датам из альбома.", "calendar")); return; }
    if (mode === "events") parent.append(note("Снимки одного дня делятся на события при перерыве от трёх часов. Даты можно исправить в подписи."));
    const groups = [];
    for (const c of cards) {
      const key = mode === "events" ? c.date : c.date.slice(0,7);
      const at = c.time ? +c.time.slice(0,2)*60 + +c.time.slice(3) : null;
      const prev = groups.at(-1);
      if (!prev || key !== prev.key || (mode === "events" && prev.at !== null && at !== null && prev.at - at >= 180)) {
        groups.push({ key, at, cards: [c] });
      } else {
        prev.cards.push(c);
        prev.at = at;
      }
    }
    for (const g of groups) {
      const start = g.cards.at(-1).time;
      const end = g.cards[0].time;
      const label = !g.key ? "Без даты" : mode === "events"
        ? Album.formatDate(g.key) + (start ? " · " + start + (start !== end ? " – " + end : "") : "")
        : new Date(g.key+"-01T12:00:00").toLocaleDateString("ru-RU",{month:"long",year:"numeric"}).replace(/\s*г\.$/,"");
      const details = document.createElement("details");
      details.className = "studio-date";
      const summary = textElement("summary", label.charAt(0).toUpperCase()+label.slice(1));
      summary.append(textElement("small", cardLabel(g.cards.length)));
      details.append(summary);
      function fill() {
        if (!details.open || details.childElementCount > 1) return;
        details.append(grid(g.cards),button("Собрать в альбом", () => editAlbum(null,g.cards.slice().reverse().map(c => c.id)), "text-button", "plus"));
      }
      details.ontoggle = fill;
      details.open = g === groups[0];
      fill();
      parent.append(details);
    }
  }

  const signatures = new WeakMap();
  async function fingerprint(card) {
    if (signatures.has(card.image)) return signatures.get(card.image);
    const bytes = await card.image.arrayBuffer();
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))).join(".");
    const c = document.createElement("canvas");
    c.width = 9; c.height = 8;
    const ctx = c.getContext("2d", {willReadFrequently:true});
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(await Album.imageFrom(card.thumbnail || card.image),0,0,9,8);
    const raw = ctx.getImageData(0,0,9,8).data;
    const luma = Array.from({length:72}, (_,i) => .3*raw[i*4]+.59*raw[i*4+1]+.11*raw[i*4+2]);
    const bits = [0,0];
    for (let i = 0; i < 64; i++) {
      const j = i + (i>>3);
      if (luma[j] > luma[j+1]) bits[i>>5] |= 1 << (i&31);
    }
    const result = { digest, raw, bits };
    signatures.set(card.image,result);
    return result;
  }
  function weight(n) {
    n -= (n >>> 1) & 0x55555555;
    n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
    return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }
  function similar(a,b) {
    if (a.digest === b.digest) return true;
    const dist = weight(a.bits[0]^b.bits[0]) + weight(a.bits[1]^b.bits[1]);
    if (dist > 10) return false;
    let delta = 0;
    for (let i = 0; i < a.raw.length; i++) delta += Math.abs(a.raw[i]-b.raw[i]);
    return delta / 216 <= 23;
  }
  async function duplicates(parent) {
    const progress = note("Подбираем пары на этом устройстве…");
    parent.append(progress);
    const groups = [];
    const cards = personal();
    for (const [i,c] of cards.entries()) {
      if (!progress.isConnected) return;
      if (i%8 === 0) {
        progress.textContent = "Сравниваем снимки · " + (i+1) + " из " + cards.length;
        await new Promise(r => requestAnimationFrame(r));
      }
      const sig = await fingerprint(c);
      const group = groups.find(g => similar(g.sig,sig));
      if (group) {
        group.cards.push(c);
        group.exact &&= group.sig.digest === sig.digest;
      } else groups.push({sig,cards:[c],exact:true});
    }
    if (!progress.isConnected) return;
    const matches = groups.filter(g => g.cards.length > 1);
    if (!matches.length) { progress.replaceWith(blank("Похожих пар не найдено", "Сравнение проходит на устройстве. Сильно обрезанные или повёрнутые копии могут отличаться.", "photo")); return; }
    progress.textContent = "Сравни снимки и подписи. В корзину попадают только выбранные вручную кадры.";
    for (const group of matches) {
      const photos = grid(group.cards, card => {
        const d = panel("inspect-match", titleFor(card), Album.formatDate(card.date), "narrow");
        const photo = thumbElement(card);
        photo.src = URL.createObjectURL(card.image);
        const imageUrl = photo.src;
        d.addEventListener("close", () => URL.revokeObjectURL(imageUrl));
        photo.className = "match-image";
        d.append(photo,note((card.audio || card.myMemory || card.otherMemory ? "Есть послание. " : "") + (card.giftLink ? "QR останется активным." : "")),
          row(button("Открыть", () => showCard(card)),button("В корзину", e => withBusy(e.currentTarget, async () => {
            await deleteCards([card]); d.close(); parent.replaceChildren(); await duplicates(parent);
          }), "button compact secondary danger","trash")));
      });
      parent.append(section(group.exact ? "Одинаковые фото" : "Похожие кадры"),photos);
    }
  }
  function libraryView(start = "albums") {
    const d = panel("library-studio", "Мои коллекции", "", "studio-wide");
    const nav = textElement("nav", "", "studio-tabs");
    nav.setAttribute("aria-label", "Разделы коллекции");
    const body = textElement("div", "", "library-body");
    d.append(nav,body);
    function show(mode) {
      for (const b of nav.children) b.setAttribute("aria-pressed", String(b.dataset.section === mode));
      body.replaceChildren();
      body.scrollTop = 0;
      if (mode === "albums") albums(body);
      else if (mode === "projects") projects(body);
      else if (mode === "bin") bin(body);
      else if (mode === "favorite") {
        const cards = state.cards.filter(c => c.favorite);
        if (cards.length) body.append(grid(cards));
        else body.append(blank("Любимые снимки", "Открой фото, нажми «•••» и выбери «В избранное».", "heart"));
      } else if (mode === "similar") duplicates(body).catch(() => body.replaceChildren(note("Сравнение прервалось. Попробуй ещё раз.")));
      else dated(body,mode);
    }
    for (const [key,title] of [["albums","Альбомы"],["favorite","Избранное"],["projects","Проекты"],["today","В этот день"],["months","Месяцы"],["events","События"],["similar","Похожие"],["bin","Корзина"]]) {
      const b = button(title, () => show(key), "studio-tab");
      b.dataset.section = key;
      nav.append(b);
    }
    show(start);
  }
  function showStock() {
    byId("paper-inventory").querySelector("span").textContent = "Запас фотобумаги" + (library.stock === null ? "" : " · " + sheetLabel(library.stock));
  }
  function stock() {
    const d = panel("inventory", "Запас фотобумаги", "Списание происходит только по твоему подтверждению в окне «Перед печатью».", "narrow");
    const qty = input(library.stock ?? "", "number");
    qty.min = "0"; qty.max = "99999"; qty.step = "1"; qty.inputMode = "numeric";
    qty.id = "stock-amount";
    const commit = n => {
      library.stock = n;
      save();
      showStock();
      d.close();
    };
    const submit = button("Сохранить", () => {
      if (qty.value && qty.reportValidity()) commit(Number(qty.value));
      else qty.focus();
    },"button primary","check");
    submit.id = "stock-save";
    d.append(field("Сколько листов осталось",qty),row(submit,button("Выключить учёт", () => commit(null), "text-button")));
    qty.focus();
  }
  function proof(n) {
    const panel = byId("paper-count");
    panel.hidden = library.stock === null;
    const status = panel.querySelector("span");
    const b = byId("paper-confirm");
    function update() {
      const low = library.stock < n;
      status.textContent = (low ? "Не хватает бумаги · " : "В запасе · ") + sheetLabel(library.stock);
      b.disabled = false;
      b.textContent = low ? "Пополнить" : "Напечатано · " + sheetLabel(n);
      b.onclick = () => {
        if (low) {
          stock();
          byId("inventory").addEventListener("close", () => proof(n));
          return;
        }
        confirmAction("Списать " + sheetLabel(n) + "?", "Подтверждай только после успешной печати. Останется " + sheetLabel(library.stock-n) + ".", "Подтвердить", () => {
          library.stock = Math.max(0, library.stock - n);
          save();
          showStock();
          status.textContent = "Осталось · " + sheetLabel(library.stock);
          b.textContent = "Учтено";
          b.disabled = true;
        });
      };
    }
    if (!panel.hidden) update();
  }

  function tour() {
    const d=panel("studio-tour", "Знакомство со Студией", "Всё начинается со звёздочек вверху экрана.", "narrow");
    const topics=[
      ["journal","Как собрать книгу","Открой «Дневник» вверху. Напиши историю или выбери «Из альбома». Нажми «В книгу», расставь записи, подбери оформление и скачай PDF. Кнопка «Сохранить» оставит макет в «Книгах». В «Тексте» можно сразу разложить длинную запись по страницам."],
      ["type","Как напечатать текст без фото","Нажми на название режима вверху. Для быстрой печати выбери «Лёгкий текст». В «Сложном тексте» можно выделить слова, примерить стили, настроить поля, интервалы и абзацы. Кнопка с четырьмя уголками рядом с черновиками открывает большое поле с поиском и заменой. В «Размер» можно вписать число, например 5,5. Если текст не входит, нажми «Уместить» или «В книгу». Пунктир полей не печатается."],
      ["paper","Что напечатать","Выбери фотополоски, Polaroid, мини-фото, открытку или пару «Тогда и сейчас». В календаре можно сделать один месяц или целый год. Для большой подборки открой «Серия коллажей» и выбери число кадров на листе."],
      ["tune","Как проверить обрезку","Открой отдельное фото и нажми на ползунки над снимком. Затемнённые края останутся за кадром. Внутренний пунктир показывает запас 2 мм. Здесь же можно поправить цвета, сохранить лица в кадре и сравнить результат с исходником."],
      ["pen","Как подписать от руки","В Студии под макетами выбери «Свой почерк» и напиши пару слов пальцем или мышью. Чтобы снова показать текст, убери рукописную подпись с фото."],
      ["album","Где найти свои подборки","В «Альбомах» создай подборку и выбери обложку. Здесь же есть избранное, поиск похожих кадров, события и «В этот день». Чтобы продолжить работу над коллажем позже, сохрани его в «Проекты». Удалённые снимки можно вернуть из корзины."],
      ["qr","Как подарить историю","Открой QR на фото, запиши голос, добавь ссылку на песню или выбери дату открытия. Для целой подборки открой свой альбом и создай общий QR. Отправляй ссылку только близким. Для открытия нужны интернет и сам код."],
      ["palette","Что попадёт на бумагу","Проверь лист в увеличенном просмотре. Выбранные тобой подписи, фон и линии разреза напечатаются. Сезонный декор, скотч и анимация останутся на экране. Темы, вечерний режим и запас бумаги находятся в настройках."],
      ["lock","Как перенести фото","В настройках скачай копию альбома без пароля или открой «Google Диск». Для синхронизации используй один аккаунт и пароль копии на обоих устройствах. Сначала синхронизируй первое, затем второе. Загрузка запускается вручную."]
    ];
    for(const [icon,title,copy] of topics) {
      const block=document.createElement("details");
      const head=textElement("summary",title);
      head.prepend(useIcon(icon));
      head.append(useIcon("down"));
      block.append(head,note(copy));
      block.open=icon==="paper";
      d.append(block);
    }
    d.append(button("Открыть Студию",()=>{
      d.close();
      if(byId("files-dialog").open)byId("files-dialog").close();
      if(!byId("studio-home")?.open) home();
    },"button primary","spark"));
  }
  function home() {
    WorkModes.photoEditor();
    const d = panel("studio-home", "Студия", "", "studio-wide");
    const help=button("Как пользоваться",tour,"text-button","info");
    help.id="studio-guide";
    d.firstChild.lastChild.before(help);
    const body = textElement("div", "", "studio-sections");
    d.append(body);
    if (typeof PrintStudio !== "undefined") PrintStudio.launcher(body);
    const shelf = textElement("div", "", "studio-links");
    shelf.append(section("Мой альбом"));
    menu(shelf, "Альбомы", "Обложки и подборки", "album", () => libraryView("albums"), "studio-albums");
    menu(shelf, "Проекты", "Сохранённые коллажи", "saved", () => libraryView("projects"), "studio-projects");
    menu(shelf, "В этот день", "Воспоминания и события", "calendar", () => libraryView("today"), "studio-today");
    menu(shelf, "Похожие фото", "Сравнить и разобрать", "swap", () => libraryView("similar"), "studio-similar");
    body.append(shelf);
    if (typeof PhotoLab !== "undefined") PhotoLab.launcher(body);
  }
  async function mount() {
    byId("tour-settings").onclick = tour;
    byId("open-studio").disabled = false;
    byId("open-studio").onclick = home;
    byId("open-collections").onclick = () => libraryView("albums");
    byId("open-hearts").onclick = () => libraryView("favorite");
    byId("open-trash").onclick = () => libraryView("bin");
    byId("paper-inventory").onclick = stock;
    byId("store-collage").onclick = () => saveProject(collageEditor.snapshot());
    byId("save-applied").onclick = () => saveProject({ ...state.settings.collage, paper: state.settings.paper });
    if (state.db) {
      const [saved,deleted] = await Promise.all([Album.readStore(state.db,"settings","library"),
        Album.readStore(state.db,"settings",IDBKeyRange.bound("bin:", "bin:\uffff"))]);
      state.trash = deleted.map(Album.unpackMedia).sort((a,b) => b.trashedAt - a.trashedAt);
      library = normalize(saved,[...state.cards,...state.trash]);
    }
    showStock();
  }
  return { mount, personal, actions, proof, toTrash, moveBack, libraryView, choose, panel, button, row, field, input,
    select, menu, note, section, confirmAction, grid, identify, showCard, snapshot, merge, install, normalize, save,
    get library() { return library; } };
})();
