"use strict";

// A fitting room for a single 100 × 148 mm print. Album photos are referenced by
// ID. Device photos stay in this tab until the user explicitly saves a new card.
const EasyPhoto = (() => {
  let host, canvas, picker, active = false, busy = false;
  let queue = [], selected = null;
  let version = 0, ready = Promise.resolve(), repaint = 0, image, page;
  let gesture;
  const pointers = new Map();
  const localThumbs = new Map();
  const el = key => host.querySelector("#ep-" + key);
  const label = (key, text) => {
    const node = el(key);
    if (node.textContent !== text) node.textContent = text;
  };
  const personal = card => !card.demo && !card.textSheet && !!card.image;
  const source = item => item.upload || state.cards.find(card => card.id === item.id && personal(card));
  const changed = item => Object.keys(item.edits).some(key => item.edits[key] !== item.initial[key]);
  const hasWork = () => busy || queue.some(item => item.upload || changed(item));
  const available = () => active && !state.practice && !host.hidden;
  const currentPhoto = () => selected && source(selected);

  function makeItem(card, uploaded) {
    const initial = { fit: "contain", cropX: 0, cropY: 0, zoom: 1, rotate: card.rotate || 0, caption: "" };
    return { id: card.id, upload: uploaded ? card : null, initial, edits: { ...initial } };
  }

  // Only the photograph, its colour correction and the explicit fitting may
  // reach this print. In particular, never copy an album's private QR payload.
  function printCard() {
    const { id, image, thumbnail, width, height, name, date, time, adjust } = currentPhoto();
    return { id, image, thumbnail, width, height, name, date, time, adjust,
      ...selected.edits, captionStyle: "hand", showDate: false };
  }
  const layout = card => ({ layout: card.caption.trim() ? "caption" : "full", paper: "white", orientation: "auto" });

  function syncSave() {
    const copy = !selected.upload;
    const save = el("save");
    save.hidden = !state.db || (copy && !changed(selected));
    label("save-label", copy ? "Сохранить копию" : "В альбом");
    save.title = copy ? "Оригинал останется без изменений" : "Сохранить этот снимок с настройками печати";
  }

  function draw() {
    repaint = 0;
    if (!available() || !image || !currentPhoto()) return;
    const card = printCard();
    page = Album.drawPage(canvas, [card], [image], layout(card));
    const cover = card.fit === "cover";
    const { widthMM, heightMM } = page;
    label("size", widthMM + " × " + heightMM + " мм");
    canvas.setAttribute("aria-label", "Лист " + widthMM + " на " + heightMM + " мм. " + titleFor(card));
    canvas.tabIndex = cover ? 0 : -1;
    canvas.classList.toggle("ep-crop", cover);
    canvas.hidden = false;
    el("cover").setAttribute("aria-pressed", cover);
    el("cover").setAttribute("aria-expanded", cover);
    el("contain").setAttribute("aria-pressed", !cover);
    el("zoom-row").hidden = !cover;
    el("zoom").value = card.zoom;
    const scale = Math.round(card.zoom * 100) + "%";
    el("zoom").setAttribute("aria-valuetext", scale);
    el("zoom").style.setProperty("--ep-percent", (card.zoom - 1) / 1.5 * 100 + "%");
    label("scale", scale);
    label("hint", page.clipped ? "Сократи подпись, чтобы она поместилась." : cover
      ? "Сдвинь снимок, чтобы выбрать фрагмент." :
      page.primary.width < page.primary.frame.width - 1 || page.primary.height < page.primary.frame.height - 1
        ? "Виден весь снимок. По краям останутся поля." : "Виден весь снимок.");
    el("hint").classList.toggle("ep-warning", page.clipped);
    el("print").disabled = el("save").disabled = page.clipped;
    el("expand").disabled = false;
    syncSave();
  }

  function edit(values) {
    if (!available() || busy || !selected) return;
    Object.assign(selected.edits, values);
    if (!repaint) repaint = requestAnimationFrame(draw);
  }

  function resetGesture() {
    pointers.clear();
    gesture = null;
  }
  function stop() {
    ++version;
    resetGesture();
    cancelAnimationFrame(repaint);
    repaint = 0;
    image = page = null;
    canvas.hidden = true;
    canvas.width = canvas.height = 1;
  }

  function select(item) {
    stop();
    selected = item;
    if (!available()) return;
    host.dataset.epState = item ? "photo" : "start";
    el("intro").hidden = el("stack").hidden = !!item;
    el("stage").hidden = el("form").hidden = !item;
    el("album").hidden = !state.cards.some(personal);
    if (!item) return;
    const index = queue.indexOf(item);
    el("pager").hidden = queue.length < 2;
    el("position").textContent = (index + 1) + " / " + queue.length;
    el("position").setAttribute("aria-label", "Снимок " + (index + 1) + " из " + queue.length);
    el("caption").value = item.edits.caption;
    el("size").textContent = "100 × 148 мм";
    el("print").disabled = el("expand").disabled = el("save").disabled = true;
    el("tools").disabled = true;
    el("loading").hidden = false;
    el("retry").hidden = true;
    el("hint").textContent = "";
    el("zoom-row").hidden = true;
    syncSave();
    const request = version;
    ready = Promise.all([sourceImage(currentPhoto()), printFonts]).then(([photo]) => {
      if (request !== version || !available()) return;
      image = photo;
      draw();
      el("tools").disabled = false;
    }).catch(() => {
      if (request !== version) return;
      el("retry").hidden = false;
      label("hint", "Не получилось открыть снимок. Попробуй другое фото.");
    }).finally(() => {
      if (request === version) el("loading").hidden = true;
    });
  }

  function sync() {
    if (!host || state.practice) return;
    const ids = new Set(state.cards.filter(personal).map(card => card.id));
    // Deletions, the bin and album restores must also be reflected here.
    queue = queue.filter(item => item.upload || ids.has(item.id));
    if (!queue.includes(selected)) selected = queue[0] || null;
    if (available()) select(selected);
  }

  function stepBy(delta) {
    if (busy || queue.length < 2) return;
    select(queue[(queue.indexOf(selected) + delta + queue.length) % queue.length]);
  }

  async function run(button, task) {
    if (!available() || busy || state.busy) return;
    busy = true;
    el("shell").inert = true;
    try { await withBusy(button, task); }
    finally { busy = false; el("shell").inert = false; }
  }

  function upload(files) {
    if (!files.length) return;
    if (picker.open) picker.close();
    return run(el("upload"), async () => {
      const added = [];
      await prepareBatch(files, "Открываем фото", async file => {
        try { added.push(makeItem(await Album.preparePhoto(file), true)); }
        catch { /* Keep all other decodable files in the selection. */ }
      });
      if (added.length) {
        queue.push(...added);
        select(added[0]);
      }
      const skipped = files.length - added.length;
      if (skipped) notice("Не удалось открыть " + skipped + " фото. Попробуй JPEG или PNG.");
    });
  }

  function print() {
    if (!page || !currentPhoto()) return;
    if (repaint) { cancelAnimationFrame(repaint); draw(); }
    if (page.clipped) return;
    const card = printCard();
    const proof = page;
    return run(el("print"), async () => {
      // The preview is already a 300 dpi print. Encode it directly, without
      // allocating a second full-sized canvas on mobile.
      const blob = await Album.withPrintDensity(await Album.encodeJPEG(canvas));
      if (!available()) return;
      const warnings = PrintReview.warnings(proof, [card]);
      await preparePrint([{ ...proof, blob, warnings }], printableName(card));
      byId("print-dialog").addEventListener("close", () => {
        if (available()) el("print").focus({ preventScroll: true });
      }, { once: true });
    });
  }

  function save() {
    if (!currentPhoto() || !state.db || (!selected.upload && !changed(selected))) return;
    const item = selected;
    const snapshot = printCard();
    const card = Album.makeCard({ ...snapshot, id: Album.newId() });
    return run(el("save"), async () => {
      await writeCards([card], "add");
      // Do not use displayAddedCards here. It would replace the photo, layout
      // or collage being edited in the full interface.
      if (current()?.demo && !hasPhotos()) state.examples = true;
      state.cards.push(card);
      sortCards();
      if (item.upload && imageCache.has(item.id)) {
        imageCache.set(card.id, imageCache.get(item.id));
        imageCache.delete(item.id);
      }
      item.id = card.id;
      item.upload = null;
      item.initial = { ...item.edits };
      renderGallery();
      syncSave();
      notice(state.binaryStorage ? "Фото в альбоме. Сохрани резервную копию перед выходом." : "Фото сохранено в альбоме.");
    });
  }

  function clearQueue() {
    picker.close();
    for (const item of queue) if (item.upload) imageCache.delete(item.id);
    queue = [];
    select(null);
    el("upload").focus({ preventScroll: true });
  }

  function freeThumbs() {
    for (const url of localThumbs.values()) URL.revokeObjectURL(url);
    localThumbs.clear();
    el("list").replaceChildren();
  }

  function renderPicker() {
    const list = el("list");
    const query = el("query").value;
    const chosen = new Map(queue.map(item => [item.id, item]));
    const sources = queue.map(item => {
      const card = source(item);
      // A new caption belongs to this fitting until the photo is saved.
      return card && item.edits.caption.trim() ? { ...card, caption: item.edits.caption } : card;
    }).filter(Boolean);
    const album = state.cards.filter(card => personal(card) && !chosen.has(card.id));
    el("query").hidden = sources.length + album.length < 9 && !query;
    list.replaceChildren();
    for (const [heading, group] of [["Для печати", sources], ["В альбоме", album]]) {
      const matches = searchCards(group, query);
      if (!matches.length) continue;
      const grid = textElement("div", "", "ep-grid");
      if (sources.length && album.length) list.append(textElement("h3", heading));
      for (const card of matches) {
        const existing = chosen.get(card.id);
        const button = textElement("button", "");
        button.type = "button";
        const title = titleFor(card);
        button.setAttribute("aria-label", title + ". " + Album.formatDate(card.date));
        button.setAttribute("aria-current", String(selected?.id === card.id));
        let preview;
        if (existing?.upload) {
          if (!localThumbs.has(card.id)) localThumbs.set(card.id, URL.createObjectURL(card.thumbnail || card.image));
          preview = document.createElement("img");
          preview.alt = "";
          preview.loading = "lazy";
          preview.src = localThumbs.get(card.id);
        } else preview = thumbElement(card);
        button.append(preview, textElement("span", title));
        button.onclick = () => {
          const item = existing || makeItem(card, false);
          if (!existing) queue.push(item);
          picker.close();
          select(item);
        };
        grid.append(button);
      }
      list.append(grid);
    }
    if (!list.childElementCount) list.append(textElement("p", "Фото не нашлось. Попробуй другую дату или подпись."));
    list.scrollTop = 0;
  }

  function openPicker() {
    if (!available() || busy || picker.open) return;
    el("picker-title").textContent = "Выбери фото";
    el("query").value = "";
    el("end").hidden = !queue.length;
    el("confirm").hidden = true;
    el("choose").hidden = false;
    renderPicker();
    picker.showModal();
  }

  function bindGestures() {
    const point = event => ({ x: event.clientX, y: event.clientY });
    canvas.addEventListener("pointerdown", event => {
      if (!page || selected.edits.fit !== "cover" || event.button !== 0 || pointers.size >= 2) return;
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width, scaleY = canvas.height / rect.height;
      const photo = page.primary;
      const { frame, overflowX, overflowY } = photo;
      const x = (event.clientX - rect.left) * scaleX, y = (event.clientY - rect.top) * scaleY;
      if (x < frame.x || x > frame.x + frame.width || y < frame.y || y > frame.y + frame.height) return;
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, point(event));
      gesture = pointers.size === 1 ? { ...point(event), scaleX, scaleY, overflowX, overflowY,
        cropX: selected.edits.cropX, cropY: selected.edits.cropY }
        : { pinch: Album.beginPinch(photo, pointers, canvas) };
    });
    canvas.addEventListener("pointermove", event => {
      if (!gesture || !pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, point(event));
      edit(gesture.pinch ? Album.cropAfterPinch(gesture.pinch, pointers) :
        Album.cropAfterDrag(gesture, event.clientX, event.clientY));
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      canvas.addEventListener(type, event => { if (pointers.has(event.pointerId)) resetGesture(); });
    }
    canvas.addEventListener("keydown", event => {
      if (!selected || selected.edits.fit !== "cover" || !event.key.startsWith("Arrow")) return;
      const { cropX, cropY } = selected.edits;
      const distance = event.shiftKey ? .35 : .1;
      const dx = event.key === "ArrowLeft" ? distance : event.key === "ArrowRight" ? -distance : 0;
      const dy = event.key === "ArrowUp" ? distance : event.key === "ArrowDown" ? -distance : 0;
      event.preventDefault();
      edit({
        cropX: page.primary.overflowX > 1 ? Album.clamp(cropX + dx, -1, 1) : cropX,
        cropY: page.primary.overflowY > 1 ? Album.clamp(cropY + dy, -1, 1) : cropY
      });
    });
    host.addEventListener("keydown", event => {
      if (event.defaultPrevented || event.target.matches("input") || picker.open) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        stepBy(event.key === "ArrowLeft" ? -1 : 1);
      }
    });
    host.addEventListener("dragover", event => {
      if (!event.dataTransfer.types.includes("Files") || !available()) return;
      event.preventDefault();
      event.stopPropagation();
      host.classList.add("ep-dragging");
    });
    host.addEventListener("dragleave", event => {
      if (!host.contains(event.relatedTarget)) host.classList.remove("ep-dragging");
    });
    host.addEventListener("drop", event => {
      if (!available()) return;
      event.preventDefault();
      event.stopPropagation();
      host.classList.remove("ep-dragging");
      document.body.classList.remove("is-dragging");
      upload([...event.dataTransfer.files]);
    });
  }

  function mount(node) {
    if (host) return;
    host = node;
    const icon = name => '<svg aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
    host.innerHTML = `
      <input id="ep-files" type="file" accept="image/*,.heic,.heif" multiple hidden>
      <div class="ep-shell" id="ep-shell">
        <div id="ep-desk">
          <div class="ep-decor" aria-hidden="true"><i></i><i></i><i></i></div>
          <label id="ep-stack" for="ep-files" aria-hidden="true">
            <span class="ep-prints"><i></i><i></i><i><span>Наше лето ${icon("heart")}</span></i></span>
            <span class="ep-empty-icon">${icon("photo")}</span>
            <span class="ep-drop">Перетащи фото сюда</span>
          </label>
          <div id="ep-stage" hidden>
            <div class="ep-bar">
              <span class="ep-measure">${icon("paper")}<span id="ep-size"></span></span>
              <div id="ep-pager" hidden>
                <button type="button" id="ep-prev" aria-label="Предыдущее фото">${icon("back")}</button>
                <span id="ep-position" aria-live="polite" aria-atomic="true"></span>
                <button type="button" id="ep-next" aria-label="Следующее фото">${icon("arrow")}</button>
              </div>
              <button type="button" id="ep-expand" aria-label="Рассмотреть крупнее" title="Рассмотреть крупнее" aria-haspopup="dialog" aria-controls="large-dialog">${icon("full")}</button>
            </div>
            <div class="ep-mat">
              <canvas id="ep-preview" width="1" height="1" role="img" aria-describedby="ep-hint" aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown" hidden></canvas>
              <span id="ep-loading" role="status">Открываем фото…</span>
              <button type="button" id="ep-retry" class="button secondary" hidden>Открыть ещё раз</button>
            </div>
          </div>
        </div>
        <div id="ep-actions">
          <div id="ep-intro">
            <p class="ep-format">${icon("paper")}100 × 148 мм</p>
            <h2>Фото на <span>память</span></h2>
            <p class="ep-sub">Выбери один или несколько снимков. Печатай по одному.</p>
            <button type="button" class="button primary" id="ep-upload">${icon("photo")}Выбрать фото</button>
            <button type="button" class="button secondary" id="ep-album" aria-haspopup="dialog" aria-controls="ep-picker" hidden>${icon("album")}Из альбома</button>
            <p class="ep-private">${icon("lock")}Фото остаются на устройстве</p>
          </div>
          <div id="ep-form" hidden>
            <div class="ep-heading">
              <h2>Твой кадр</h2>
              <button type="button" id="ep-change" aria-haspopup="dialog" aria-controls="ep-picker">${icon("swap")}Сменить фото</button>
            </div>
            <fieldset id="ep-tools">
              <legend class="visually-hidden">Настройки печати</legend>
              <div class="ep-frame">
                <div id="ep-fit" role="group" aria-label="Размещение снимка">
                  <button type="button" id="ep-contain" aria-pressed="true">${icon("fit")}Целиком</button>
                  <button type="button" id="ep-cover" aria-pressed="false" aria-controls="ep-zoom-row" aria-expanded="false">${icon("trim")}Заполнить</button>
                </div>
                <button type="button" id="ep-rotate" aria-label="Повернуть на 90 градусов" title="Повернуть на 90 градусов">${icon("rotate")}</button>
              </div>
              <div id="ep-zoom-row" hidden>
                <input type="range" min="1" max="2.5" step=".01" id="ep-zoom" aria-label="Масштаб">
                <output for="ep-zoom" id="ep-scale"></output>
                <button type="button" id="ep-reset" aria-label="Вернуть исходный масштаб и центрировать" title="Вернуть исходный масштаб и центрировать">${icon("reset")}</button>
              </div>
              <p id="ep-hint" aria-live="polite"></p>
              <label class="ep-line">${icon("pen")}<input id="ep-caption" type="text" enterkeyhint="done" placeholder="Подпись по желанию" maxlength="90" aria-label="Подпись к фотографии"></label>
            </fieldset>
            <button type="button" class="text-button" id="ep-done">Готово</button>
            <div class="ep-submit">
              <button type="button" id="ep-print" class="button primary" aria-haspopup="dialog" aria-controls="print-dialog">${icon("print")}Печатать</button>
              <button type="button" id="ep-save" class="button secondary">${icon("album")}<span id="ep-save-label">В альбом</span></button>
            </div>
          </div>
        </div>
      </div>
      <dialog class="dialog" id="ep-picker" aria-labelledby="ep-picker-title">
        <div class="ep-heading">
          <h2 id="ep-picker-title">Выбери фото</h2>
          <button type="button" id="ep-close" class="icon-button" aria-label="Закрыть" autofocus>${icon("close")}</button>
        </div>
        <div id="ep-choose">
          <button type="button" id="ep-device" class="button primary">${icon("plus")}С устройства</button>
          <input type="search" id="ep-query" placeholder="Подпись, имя или дата" aria-label="Поиск фото" hidden>
          <div id="ep-list"></div>
          <button type="button" id="ep-end" hidden>Закончить примерку</button>
        </div>
        <div id="ep-confirm" hidden>
          <p>Несохранённые подписи и настройки пропадут. Исходные снимки останутся на месте.</p>
          <div class="dialog-actions">
            <button type="button" id="ep-cancel" class="button secondary">Вернуться</button>
            <button type="button" id="ep-clear" class="button primary">Закончить</button>
          </div>
        </div>
      </dialog>`;
    canvas = el("preview");
    picker = el("picker");
    el("upload").onclick = el("device").onclick = () => {
      if (available() && !state.busy) el("files").click();
    };
    el("files").onchange = event => {
      const files = [...event.target.files];
      event.target.value = "";
      upload(files);
    };
    el("album").onclick = el("change").onclick = openPicker;
    el("close").onclick = () => picker.close();
    picker.addEventListener("close", () => { if (!picker.open) freeThumbs(); });
    el("query").oninput = renderPicker;
    el("end").onclick = () => {
      if (!hasWork()) return clearQueue();
      el("choose").hidden = true;
      el("confirm").hidden = false;
      el("picker-title").textContent = "Закончить примерку?";
      el("cancel").focus();
    };
    el("cancel").onclick = () => {
      el("choose").hidden = false;
      el("confirm").hidden = true;
      el("picker-title").textContent = "Выбери фото";
      el("end").focus();
    };
    el("clear").onclick = clearQueue;
    el("prev").onclick = () => stepBy(-1);
    el("next").onclick = () => stepBy(1);
    el("retry").onclick = () => select(selected);
    el("expand").onclick = () => { if (page) SheetDetail.open(canvas); };
    const center = { zoom: 1, cropX: 0, cropY: 0 };
    el("contain").onclick = () => edit({ fit: "contain", ...center });
    el("cover").onclick = () => edit({ fit: "cover" });
    el("rotate").onclick = () => edit({ rotate: (selected.edits.rotate + 1) % 4, ...center });
    el("reset").onclick = () => edit(center);
    el("zoom").oninput = event => edit({ zoom: Number(event.target.value) });
    el("caption").oninput = event => edit({ caption: event.target.value });
    el("done").onclick = () => el("caption").blur();
    el("caption").onkeydown = event => { if (event.key === "Enter" && !event.isComposing) event.target.blur(); };
    el("print").onclick = print;
    el("save").onclick = save;
    bindGestures();
  }

  function show() {
    active = true;
    host.hidden = false;
    sync();
  }
  // Only this explicit action bridges the two photo workspaces. Switching
  // modes normally preserves both the queue and the previous studio project.
  function stage(card) {
    if (!card || !personal(card)) return;
    const existing = queue.find(item => item.id === card.id);
    selected = existing || makeItem(card,false);
    if (!existing) {
      for (const key of ["fit","zoom","cropX","cropY"]) {
        selected.initial[key] = selected.edits[key] = card[key];
      }
      queue.push(selected);
    }
  }
  function transferLabel() {
    if (!available() || !page || !currentPhoto()) return "";
    if (selected.upload || changed(selected)) {
      return state.db ? "Сохранить копию и открыть в «Сложном фото»" : "";
    }
    return "Открыть этот снимок в «Сложном фото»";
  }
  async function transfer() {
    if (!transferLabel() || state.busy) return null;
    const item = selected;
    const saved = !!item.upload || changed(item);
    if (saved) await save();
    if (item !== selected || item.upload || changed(item) || !currentPhoto()) return null;
    return { card:currentPhoto(), layout:saved ? layout(printCard()) : null };
  }
  function hide() {
    if (!host) return;
    active = false;
    stop();
    if (picker.open) picker.close();
    host.classList.remove("ep-dragging");
    host.hidden = true;
  }
  return { mount, show, hide, stage, transfer, transferLabel, refresh: sync, hasWork, ready: () => ready };
})();
