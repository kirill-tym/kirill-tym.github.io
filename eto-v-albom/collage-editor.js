"use strict";

const CollageEditor = (() => {
  const byId = id => document.getElementById(id);
  const sectionLabel = count => Album.countLabel(count, ["секция", "секции", "секций"]);
  const DRAG_THRESHOLD = 5;

  function cardsFor(config, cards) {
    const available = new Map(cards.map(card => [card.id, card]));
    return Album.collageTemplate(config?.template).cells.map((_, index) =>
      available.get(config?.slots?.[index]?.cardId) || null);
  }

  function bindPalette(container, change) {
    const surface = container.closest(".workspace, .collage-dialog, .text-dialog");
    const presets = [...container.querySelectorAll("[data-paper]")];
    const picker = container.querySelector('input[type="color"]');
    container.addEventListener("click", event => {
      const swatch = event.target.closest("[data-paper]");
      if (swatch) change(swatch.dataset.paper);
    });
    picker.addEventListener("input", () => change(picker.value));

    return paper => {
      // A change of section must not invalidate the paper theme of the whole dialog.
      if (surface && surface.dataset.stock !== paper) surface.dataset.stock = paper;
      for (const button of presets) {
        const pressed = String(button.dataset.paper === paper);
        if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
      }
      const custom = paper.startsWith("#");
      picker.classList.toggle("is-custom", custom);
      if (custom && picker.value !== paper) picker.value = paper;
    };
  }

  function makeButton(text, label = text) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.setAttribute("aria-label", label);
    return button;
  }

  function positionCell(node, { x, y, width, height }) {
    node.style.left = x * 100 + "%";
    node.style.top = y * 100 + "%";
    node.style.width = width * 100 + "%";
    node.style.height = height * 100 + "%";
  }

  function mount({ getCards, getSelection, getSettings, titleFor, thumbElement, photoTile, searchCards, loadImage,
    getDraft, saveDraft, notice, onApply, onAddPhotos, onAddText }) {
    const dialog = byId("collage-dialog");
    const counts = byId("collage-counts");
    const templates = byId("collage-templates");
    const slots = byId("collage-slots");
    const paper = byId("collage-paper");
    const canvas = byId("collage-canvas");
    const hitboxes = byId("collage-hitboxes");
    const caption = byId("collage-caption");
    const captionEnabled = byId("collage-caption-enabled");
    const date = byId("collage-date");
    const time = byId("collage-time");
    const dateEnabled = byId("collage-date-enabled");
    const photo = byId("collage-photo");
    const fileInput = byId("collage-photo-file");
    const orientation = byId("collage-orientation");
    const framing = byId("collage-framing");
    const fit = byId("collage-fit");
    const zoom = byId("collage-zoom");
    const zoomValue = byId("collage-zoom-value");
    const status = byId("collage-status");
    const apply = byId("collage-apply");
    const expand = byId("collage-expand");
    const undo = byId("collage-undo");
    const redo = byId("collage-redo");
    const match = byId("collage-auto");
    const swap = byId("collage-swap");
    const fitAll = byId("collage-fit-all");
    const picker = byId("collage-picker");
    const query = byId("picker-query");
    const choices = byId("picker-photos");
    const picked = new Set();
    let previousPicks = [];
    const history = [];
    const points = new Map();
    let initial;
    let cursor = 0;
    let merged = "";
    let importing = false;
    let applied = false;
    let tutorial = false;
    const photoButtons = new Map();
    const album = new Map();
    let markedPhotos = new Set();
    let draft = null;
    let activeSlot = 0;
    let revision = 0;
    let previewPending = false;
    let previewReady = Promise.resolve();
    let renderedPage = null;
    let previewImages = new Map();
    let renderedImages = [];
    let movingPhoto;
    let drag = null;
    let suppressClick = false;
    let swapping = false;

    if (typeof ResizeObserver === "function") {
      const mat = paper.parentElement;
      const keepsakes = mat.querySelector(".collage-keepsakes");
      const paperSizer = new ResizeObserver(entries => {
        if (!dialog.open) return;
        const bounds = entries.find(entry => entry.target === mat)?.contentRect;
        if (bounds?.height) paper.style.setProperty("--mat-height", bounds.height + "px");
        // Decor uses the larger free space beside or above the actual sheet.
        // Only the absolutely positioned keepsakes depend on these properties.
        const side = (mat.clientWidth - paper.offsetWidth) / 2;
        const top = (mat.clientHeight - paper.offsetHeight) / 2;
        keepsakes.classList.toggle("above", top > side);
        keepsakes.classList.toggle("small", Math.max(side, top) < 71);
        keepsakes.style.setProperty("--space", Math.floor(Math.max(side, top)) + "px");
      });
      paperSizer.observe(mat);
      paperSizer.observe(paper);
    }

    const template = () => Album.collageTemplate(draft.template);
    const slot = () => draft.slots[activeSlot];
    const count = () => template().cells.length;
    const activeSlots = () => draft.slots.slice(0, count());
    const photoSlots = () => activeSlots().filter(item => !album.get(item.cardId)?.textSheet);
    const draftCards = () => activeSlots().map(item => album.get(item.cardId) || null);
    function inspectorMode(editing) {
      dialog.classList.toggle("editing-slot", editing);
      byId("show-layout").setAttribute("aria-pressed", String(!editing));
      byId("show-inspector").setAttribute("aria-pressed", String(editing));
      if (editing) byId("collage-inspector").scrollTop = 0;
    }
    byId("show-layout").onclick = () => { setSwapping(false); inspectorMode(false); };
    byId("show-inspector").onclick = () => {
      inspectorMode(true);
      renderPhotos(album.get(slot().cardId));
    };

    const syncPaper = bindPalette(byId("collage-palette"), paper => {
      draft.paper = Album.paperChoice(paper);
      syncPaper(draft.paper);
      queuePreview("paper");
    });

    function freshSlot(card, showCaption) {
      return {
        cardId: card?.id || "", showCaption, caption: null, showDate: card?.showDate === true, date: null, time: null,
        fit: card?.textSheet ? "contain" : "cover", zoom: null, cropX: null, cropY: null
      };
    }

    function fillSlots() {
      const cards = getCards();
      // Older drafts and saved projects may have applied a bulk crop to text.
      for (const item of draft.slots) {
        if (album.get(item.cardId)?.textSheet) Object.assign(item, { fit: "contain", zoom: null, cropX: null, cropY: null });
      }
      const selected = cards.find(card => card.id === getSelection());
      const candidates = selected ? [selected, ...cards.filter(card => card !== selected)] : cards;
      const assigned = new Set(draft.slots.map(item => item.cardId));
      const showCaption = draft.slots.length === 0 || draft.slots.some(item => item.showCaption);
      while (draft.slots.length < count()) {
        const next = candidates.find(card => !assigned.has(card.id));
        draft.slots.push(freshSlot(next, showCaption));
        assigned.add(next?.id);
      }
    }

    function updateActions() {
      undo.disabled = importing || cursor === 0;
      redo.disabled = importing || cursor >= history.length - 1;
    }

    // Settings and IDs only. Never duplicate the original photo or audio in history.
    const snapshot = () => JSON.stringify({ ...Album.normalizeCollage(draft), paper: draft.paper });
    function record(group) {
      const value = snapshot();
      if (history[cursor]?.value === value) return;
      const key = group && group + activeSlot;
      const now = performance.now();
      if (!key || !cursor || key !== merged || now - history[cursor].time > 1000) {
        history.splice(++cursor);
        if (cursor > 48) { history.shift(); cursor--; }
      }
      history[cursor] = { value, slot: activeSlot, time: now };
      merged = key;
      updateActions();
      if (!drag) persist();
    }

    function persist() {
      const value = history[cursor]?.value;
      if (!value || applied || tutorial) return;
      saveDraft(value === initial ? null : JSON.parse(value));
    }

    function resetHistory() {
      initial = snapshot();
      history.length = 0;
      history.push({ value: initial, slot: activeSlot });
      cursor = 0;
      merged = "";
      applied = false;
    }

    function redraw() {
      setSwapping(false);
      renderedPage = null;
      orientation.value = draft.orientation;
      framing.value = draft.framed ? "frame" : "edge";
      syncPaper(draft.paper);
      renderTemplates();
      renderSlotButtons();
      renderInspector();
      updateActions();
      queuePreview();
    }

    function restore(step) {
      if (!draft || importing || !history[cursor + step]) return;
      stopDrag();
      cursor += step;
      merged = "";
      draft = JSON.parse(history[cursor].value);
      activeSlot = Math.min(count() - 1, history[cursor].slot);
      persist();
      redraw();
    }

    undo.onclick = () => restore(-1);
    redo.onclick = () => restore(1);
    dialog.addEventListener("keydown", event => {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) ||
          event.target.matches("textarea,input:not([type=range])")) return;
      if (event.code === "KeyZ" || event.code === "KeyY") {
        event.preventDefault();
        restore(event.shiftKey || event.code === "KeyY" ? 1 : -1);
      }
    });

    function renderTemplates() {
      const options = Album.collageTemplates.filter(item => item.cells.length === count());
      const buttons = options.map(item => {
        const button = makeButton("", item.title);
        button.className = "collage-template";
        button.dataset.template = item.id;
        button.setAttribute("aria-pressed", item.id === draft.template);
        const diagram = document.createElement("span");
        diagram.className = "collage-diagram";
        diagram.setAttribute("aria-hidden", "true");
        for (const cell of item.cells) {
          const block = document.createElement("span");
          positionCell(block, cell);
          diagram.append(block);
        }
        button.append(diagram, document.createTextNode(item.title));
        return button;
      });
      templates.replaceChildren(...buttons);
      for (const button of counts.children) {
        button.setAttribute("aria-pressed", Number(button.dataset.count) === count());
      }
    }

    function movablePhoto(index) {
      const geometry = renderedPage?.sections[index]?.photo;
      if (!geometry || (geometry.overflowX <= 1 && geometry.overflowY <= 1)) return null;
      return getSettings().collageDragAny !== false || index === activeSlot ? geometry : null;
    }

    function syncSelection() {
      for (const container of [slots, hitboxes]) {
        for (const button of container.children) {
          const index = Number(button.dataset.slot);
          const pressed = String(index === activeSlot);
          if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
          if (container === hitboxes) button.classList.toggle("pannable", !!movablePhoto(index));
        }
      }
    }

    function showZoom() {
      reflect(zoomValue, "value", Math.round(Number(zoom.value) * 100) + "%");
      zoom.style.setProperty("--value", (zoom.value - 1) / 1.5 * 100 + "%");
    }

    // While the editor is modal its library only changes on import.
    function indexPhotos(cards = getCards()) {
      album.clear();
      photoButtons.clear();
      markedPhotos.clear();
      photo.replaceChildren(...cards.map(item => {
        album.set(item.id, item);
        const button = makeButton("", titleFor(item));
        button.dataset.photo = item.id;
        button.title = titleFor(item);
        button.setAttribute("aria-pressed", "false");
        button.append(thumbElement(item));
        photoButtons.set(item.id, button);
        return button;
      }));
    }

    function renderPhotos(card) {
      const used = activeSlots().map(item => item.cardId);
      const marked = new Set(used.filter(Boolean));
      for (const id of new Set([...markedPhotos, ...marked])) {
        const button = photoButtons.get(id);
        if (!button) continue;
        const pressed = String(id === card?.id);
        if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
        const index = used.indexOf(id);
        const number = index < 0 ? undefined : String(index + 1);
        if (button.dataset.used !== number) {
          if (number) button.dataset.used = number;
          else delete button.dataset.used;
          button.setAttribute("aria-label", button.title + (number ? ", в секции " + number : ""));
        }
      }
      markedPhotos = marked;
      const chosen = photoButtons.get(card?.id);
      if (chosen) requestAnimationFrame(() => {
        if (!chosen.isConnected || chosen.getAttribute("aria-pressed") !== "true" || !photo.clientWidth) return;
        if (chosen.offsetLeft < photo.scrollLeft || chosen.offsetLeft + chosen.offsetWidth > photo.scrollLeft + photo.clientWidth) {
          photo.scrollLeft = chosen.offsetLeft - (photo.clientWidth - chosen.offsetWidth) / 2;
        }
      });
    }

    function reflect(control, property, value) {
      if (control[property] !== value) control[property] = value;
    }

    function renderInspector() {
      const selected = slot();
      const card = album.get(selected.cardId);
      const photos = photoSlots();
      const hasText = photos.length < count();
      const title = "Секция " + (activeSlot + 1);
      reflect(byId("collage-slot-title"), "textContent", title);
      reflect(byId("collage-tab-title"), "textContent", title);
      renderPhotos(card);
      reflect(swap, "hidden", count() < 2);
      reflect(fitAll, "hidden", count() < 2 || (hasText && !photos.some(item => album.has(item.cardId))));
      reflect(match, "disabled", !activeSlots().some(item => item.cardId));
      reflect(fitAll, "textContent", (photos.every(item => item.fit === "contain") ? "Заполнить " : "Вписать ") + (hasText ? "фото" : "все"));
      reflect(byId("collage-empty"), "hidden", !card);
      reflect(byId("collage-photo-options"), "hidden", !card);
      reflect(byId("collage-smart"), "hidden", !!card?.textSheet);
      reflect(byId("collage-edit-text"), "hidden", !card?.textSheet);
      reflect(fit, "disabled", !!card?.textSheet);
      reflect(fit.querySelector('[value="contain"]'), "textContent", card?.textSheet ? "Текст всегда целиком" : "Вписать фото целиком");
      reflect(fit, "value", selected.fit);
      reflect(byId("collage-zoom-control"), "hidden", !card || selected.fit !== "cover");
      reflect(zoom, "value", String(selected.zoom ?? card?.zoom ?? 1));
      showZoom();
      reflect(captionEnabled, "checked", selected.showCaption);
      reflect(caption, "value", selected.caption ?? card?.caption ?? "");
      reflect(caption, "hidden", !selected.showCaption);
      reflect(dateEnabled, "checked", selected.showDate);
      reflect(byId("collage-timestamp-fields"), "hidden", !selected.showDate);
      reflect(date, "value", selected.date ?? card?.date ?? "");
      reflect(time, "value", selected.time ?? card?.time ?? "");
      syncSelection();
      showCaptionNote();
    }

    function showCaptionNote() {
      const message = renderedPage?.sections[activeSlot]?.clipped ? "Подпись не помещается. Сократи текст или выбери другой макет." : "";
      const note = byId("collage-caption-note");
      if (note.textContent !== message) note.textContent = message;
    }

    function renderSlotButtons() {
      const nav = [];
      const overlay = [];
      for (let index = 0; index < count(); index++) {
        const number = String(index + 1);
        const button = makeButton(number, "Секция " + number);
        button.dataset.slot = index;
        button.setAttribute("aria-controls", "collage-inspector");
        nav.push(button);
        const frame = makeButton("", "Редактировать секцию " + number);
        frame.dataset.slot = index;
        frame.hidden = true;
        frame.setAttribute("aria-controls", "collage-inspector");
        const tag = document.createElement("span");
        tag.textContent = number;
        frame.append(tag);
        overlay.push(frame);
      }
      slots.replaceChildren(...nav);
      slots.style.setProperty("--slot-count", count());
      hitboxes.replaceChildren(...overlay);
      syncSelection();
    }

    function queuePreview(group = "", photoIndex = null) {
      setSwapping(false);
      // A layout change or a second edited section always wins over a partial paint.
      movingPhoto = movingPhoto === undefined || movingPhoto === photoIndex ? photoIndex : null;
      record(group);
      ++revision;
      expand.disabled = apply.disabled = true;
      if (previewPending) return;
      previewPending = true;
      const schedule = document.hidden ? queueMicrotask : requestAnimationFrame;
      previewReady = new Promise(resolve => schedule(() => {
        previewPending = false;
        resolve(paintPreview());
      }));
    }

    async function paintPreview() {
      if (!draft) return;
      const stamp = revision;
      try {
        const index = movingPhoto;
        const frame = renderedPage?.sections[index]?.photo?.frame;
        if (frame && renderedImages[index]) {
          const section = draft.slots[index];
          renderedPage.sections[index].photo = Album.drawCollagePhoto(canvas.getContext("2d"),
            renderedImages[index], album.get(section.cardId), section, frame, Album.paperColor(draft.paper));
          movingPhoto = undefined;
          hitboxes.children[index].classList.toggle("pannable", !!movablePhoto(index));
          expand.disabled = apply.disabled = importing;
          return;
        }
        const cards = draftCards();
        const settings = { layout: "custom", collage: draft, paper: draft.paper };
        const sources = new Map();
        for (const card of new Set(cards.filter(Boolean))) sources.set(card, previewImages.get(card) || loadImage(card));
        previewImages = sources;
        const images = await Promise.all(cards.map(card => sources.get(card) || null));
        if (stamp !== revision || !draft) return;
        const size = Album.drawPage(canvas, cards, images, settings);
        movingPhoto = undefined;
        renderedImages = images;
        renderedPage = size;
        paper.classList.toggle("landscape", size.landscape);
        paper.classList.toggle("edge", !draft.framed);
        showCaptionNote();
        byId("collage-paper-size").textContent = size.widthMM + " × " + size.heightMM + " мм";
        for (const icon of templates.querySelectorAll(".collage-diagram")) {
          icon.classList.toggle("landscape", size.landscape);
        }
        size.sections.forEach((frame, index) => {
          const button = hitboxes.children[index];
          positionCell(button, {
            x: frame.x / size.width, y: frame.y / size.height,
            width: frame.width / size.width, height: frame.height / size.height
          });
          button.classList.toggle("empty-slot", !cards[index]);
          button.hidden = false;
        });
        syncSelection();
        const assigned = cards.filter(Boolean).length;
        const summary = byId("collage-sheet-summary");
        const label = sectionLabel(count()) + " · фото " + assigned + " из " + count();
        if (summary.textContent !== label) summary.textContent = label;
        expand.disabled = apply.disabled = importing || assigned === 0;
        if (status.dataset.kind === "preview") status.textContent = "";
      } catch (error) {
        if (stamp !== revision) return;
        movingPhoto = null;
        renderedImages = [];
        previewImages.clear();
        status.dataset.kind = "preview";
        status.textContent = error?.message || "Не удалось открыть коллаж.";
      }
    }

    function chooseTemplate(id) {
      stopDrag();
      setSwapping(false);
      renderedPage = null;
      draft.template = id;
      activeSlot = Math.min(activeSlot, count() - 1);
      fillSlots();
      renderTemplates();
      renderSlotButtons();
      renderInspector();
      queuePreview();
    }

    function arrange() {
      const cards = draftCards();
      const suggestion = Album.suggestCollage(draft, cards);
      const visible = activeSlots();
      const selection = slot();
      draft.slots.splice(0, visible.length, ...suggestion.order.map(index => visible[index]));
      activeSlot = draft.slots.indexOf(selection);
      draft.template = suggestion.template;
      const size = Album.getPageSize(draftCards(), { layout: "custom", collage: draft });
      if (size.landscape !== (suggestion.orientation === "landscape")) draft.orientation = suggestion.orientation;
    }

    match.onclick = () => {
      if (!draft || importing || match.disabled) return;
      stopDrag();
      const before = snapshot();
      history[cursor].slot = activeSlot;
      arrange();
      if (before === snapshot()) {
        notice("Этот макет уже подходит к пропорциям фото.");
        return;
      }
      redraw();
      notice("Макет подобран. Стрелка «Отменить» вернёт прежний.");
    };

    function setSwapping(value) {
      if (swapping === value) return;
      swapping = value;
      dialog.classList.toggle("swapping", value);
      swap.setAttribute("aria-pressed", value);
      swap.querySelector("span").textContent = value ? "Отмена" : "Поменять местами";
      byId("collage-swap-hint").textContent = value
        ? "Выбери, с какой секцией поменять секцию " + (activeSlot + 1) + ". Можно нажать на фото или номер." : "";
      for (const group of [slots, hitboxes]) {
        for (const button of group.children) {
          const index = Number(button.dataset.slot);
          const label = group === slots ? "Секция " : "Редактировать секцию ";
          button.setAttribute("aria-label", value
            ? index === activeSlot ? "Отменить обмен" : "Поменять с секцией " + (index + 1)
            : label + (index + 1));
        }
      }
    }

    swap.onclick = () => {
      stopDrag();
      suppressClick = false;
      setSwapping(!swapping);
    };
    dialog.addEventListener("click", event => {
      if (swapping && !event.target.closest("#collage-swap, [data-slot]")) setSwapping(false);
    }, true);

    function selectSlot(event) {
      const target = event.target.closest("[data-slot]");
      if (!target || !draft || drag) return;
      if (event.currentTarget === hitboxes && suppressClick && (event.detail > 0 || event.pointerType)) {
        suppressClick = false;
        return;
      }
      const next = Number(target.dataset.slot);
      if (swapping) {
        setSwapping(false);
        if (next === activeSlot) return;
        history[cursor].slot = activeSlot;
        const items = draft.slots;
        [items[activeSlot], items[next]] = [items[next], items[activeSlot]];
        activeSlot = next;
        renderInspector();
        queuePreview();
        return;
      }
      activeSlot = next;
      renderInspector();
      if (event.currentTarget === hitboxes) inspectorMode(true);
    }

    function startDrag(event) {
      const button = event.target.closest("[data-slot]");
      if (!draft || !button || importing || swapping || event.button !== 0) return;
      const index = Number(button.dataset.slot);
      const section = draft.slots[index];
      const geometry = renderedPage?.sections[index]?.photo;
      if (drag) {
        if (!drag.section || drag.button !== button || !geometry || points.size !== 1) return;
        points.set(event.pointerId, { x: event.clientX, y: event.clientY });
        button.setPointerCapture(event.pointerId);
        drag.pinch = Album.beginPinch(geometry, points, canvas);
        drag.moved = suppressClick = true;
        return;
      }
      suppressClick = false;
      points.set(event.pointerId, { x: event.clientX, y: event.clientY });
      drag = { button, index, pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
      if (geometry && !apply.disabled && section.fit === "cover" &&
          (getSettings().collageDragAny !== false || index === activeSlot)) {
        const bounds = canvas.getBoundingClientRect();
        const card = album.get(section.cardId);
        if (card && !card.textSheet && bounds.width && bounds.height) {
          Object.assign(drag, {
            section, cropX: section.cropX ?? card.cropX, cropY: section.cropY ?? card.cropY,
            overflowX: geometry.overflowX, overflowY: geometry.overflowY,
            scaleX: canvas.width / bounds.width, scaleY: canvas.height / bounds.height
          });
        }
      }
      button.setPointerCapture(event.pointerId);
    }

    function movePhoto(event) {
      if (!drag || !points.has(event.pointerId)) return;
      points.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_THRESHOLD) return;
        drag.moved = suppressClick = true;
        drag.button.classList.toggle("is-panning", !!drag.section);
      }
      if (!drag.section) return;
      const { section, pinch } = drag;
      const next = pinch ? Album.cropAfterPinch(pinch, points) : Album.cropAfterDrag(drag, event.clientX, event.clientY);
      if (!pinch && next.cropX === (section.cropX ?? drag.cropX) && next.cropY === (section.cropY ?? drag.cropY)) return;
      Object.assign(section, next);
      if (pinch && drag.index === activeSlot) {
        zoom.value = section.zoom;
        showZoom();
      }
      queuePreview("drag" + drag.index, drag.index);
    }

    function stopDrag() {
      if (drag?.moved && drag.section) {
        merged = "";
        persist();
      }
      drag?.button.classList.remove("is-panning");
      points.clear();
      drag = null;
    }

    function setSlotPhoto(section, cardId) {
      if (section.cardId === cardId) return;
      const card = album.get(cardId);
      if (card?.textSheet) section.fit = "contain";
      Object.assign(section, { cardId, caption: null, zoom: null, cropX: null, cropY: null,
        date: null, time: null, showDate: Boolean(card?.showDate) });
    }

    byId("collage-smart").onclick = async event => {
      const control = event.currentTarget;
      const target = slot();
      const card = album.get(target?.cardId);
      const frame = renderedPage?.sections[activeSlot]?.photo?.frame;
      if (!card || card.textSheet || !frame || importing) return;
      control.disabled = true;
      const stamp = revision;
      try {
        const result = await PhotoLab.smart(card,frame);
        if (!draft || target !== slot() || stamp !== revision || target.cardId !== card.id) return;
        if (result.values) {
          Object.assign(target,result.values);
          renderInspector();
          queuePreview();
        }
        notice(result.message);
      } catch {
        if (draft) notice("Поиск лиц недоступен. Можно вписать снимок целиком.");
      } finally { control.disabled = false; }
    };

    function setAllCaptions(visible) {
      activeSlots().forEach(item => { item.showCaption = visible; });
      renderInspector();
      queuePreview();
    }

    fitAll.onclick = () => {
      const photos = photoSlots();
      const mode = photos.every(item => item.fit === "contain") ? "cover" : "contain";
      photos.forEach(item => { item.fit = mode; });
      renderInspector();
      queuePreview();
    };

    // The picker is a temporary selection. Opening, filtering or cancelling it
    // never touches the draft and never mixes a personal photo with a sample.
    const pickButtons = new Map();
    function syncPicked() {
      const order = [...picked];
      byId("picker-count").textContent = "Выбрано " + order.length + " из 9";
      byId("picker-apply").disabled = byId("picker-clear").disabled = !picked.size;
      for (const [id, button] of pickButtons) {
        const number = order.indexOf(id) + 1;
        if (button.dataset.order === String(number)) continue;
        button.dataset.order = number;
        button.setAttribute("aria-pressed", !!number);

      }
    }

    function filterPicker() {
      const filtered = searchCards([...album.values()], query.value);
      const visible = new Set(filtered.map(item => item.id));
      for (const [id, button] of pickButtons) button.hidden = !visible.has(id);
      byId("picker-empty").hidden = !!filtered.length;
      choices.scrollTop = 0;
    }

    function renderPicker() {
      pickButtons.clear();
      for (const [id, card] of album) {
        const button = photoTile(card);
        button.dataset.pick = id;
        pickButtons.set(id, button);
      }
      const empty = document.createElement("p");
      empty.id = "picker-empty";
      empty.className = "empty-list";
      empty.textContent = "Таких снимков нет. Попробуй другую дату или подпись.";
      empty.hidden = true;
      choices.replaceChildren(...pickButtons.values(), empty);
      query.value = "";
      query.hidden = album.size < 9;
      syncPicked();
      picker.scrollTop = choices.scrollTop = 0;
    }

    byId("collage-pick").onclick = () => {
      if (!draft || importing || picker.open) return;
      stopDrag();
      picked.clear();
      for (const item of activeSlots()) if (album.has(item.cardId)) picked.add(item.cardId);
      previousPicks = [...picked];
      renderPicker();
      picker.showModal();
    };
    picker.addEventListener("cancel", event => { if (importing) event.preventDefault(); });
    picker.addEventListener("close", () => {
      if (picker.open) return;
      choices.replaceChildren();
      pickButtons.clear();
      picked.clear();
      previousPicks = [];
    });
    query.oninput = filterPicker;
    choices.onclick = event => {
      const id = event.target.closest("[data-pick]")?.dataset.pick;
      if (!id || !album.has(id)) return;
      if (picked.has(id)) picked.delete(id);
      else if (picked.size < 9) picked.add(id);
      else { notice("На одном листе помещается до девяти фото. Сними выделение с одного из них."); return; }
      syncPicked();
    };
    byId("picker-clear").onclick = () => { picked.clear(); syncPicked(); };
    byId("picker-apply").onclick = () => {
      if (!picked.size || !draft || importing) return;
      // The picker lists each card once. A matching selection can represent a
      // hand-built layout with repeated photos, empty cells and individual crops.
      const ids = [...picked];
      if (ids.length === previousPicks.length && ids.every((id, i) => id === previousPicks[i])) {
        picker.close();
        return;
      }
      history[cursor].slot = activeSlot;
      const showCaption = activeSlots().some(item => item.showCaption);
      const selected = slot();
      draft.slots = ids.map(id => selected.cardId === id ? selected :
        draft.slots.find(item => item.cardId === id) || freshSlot(album.get(id), showCaption));
      if (picked.size !== count()) draft.template = Album.collageTemplates.find(item => item.cells.length === picked.size).id;
      activeSlot = Math.max(0, draft.slots.indexOf(selected));
      arrange();
      picker.close();
      redraw();
      byId("collage-controls").scrollTop = 0;
    };

    const numbers = [...new Set(Album.collageTemplates.map(item => item.cells.length))];
    counts.replaceChildren(...numbers.map(number => {
      const button = makeButton(String(number), sectionLabel(number));
      button.dataset.count = number;
      return button;
    }));

    counts.addEventListener("click", event => {
      const target = event.target.closest("[data-count]");
      if (!target || Number(target.dataset.count) === count()) return;
      const next = Album.collageTemplates.find(item => item.cells.length === Number(target.dataset.count));
      if (next) chooseTemplate(next.id);
    });
    templates.addEventListener("click", event => {
      const target = event.target.closest("[data-template]");
      if (target) chooseTemplate(target.dataset.template);
    });
    slots.addEventListener("click", selectSlot);
    hitboxes.addEventListener("click", selectSlot);
    hitboxes.addEventListener("pointerdown", startDrag);
    hitboxes.addEventListener("pointermove", movePhoto);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      hitboxes.addEventListener(type, event => {
        if (!drag || !points.has(event.pointerId)) return;
        if (type === "pointerup") movePhoto(event);
        stopDrag();
      });
    }
    photo.addEventListener("click", event => {
      const button = event.target.closest("[data-photo]");
      if (!button) return;
      setSlotPhoto(slot(), button.dataset.photo);
      renderInspector();
      queuePreview();
    });
    byId("collage-empty").addEventListener("click", () => {
      setSlotPhoto(slot(), "");
      renderInspector();
      queuePreview();
    });
    fit.addEventListener("change", () => {
      if (album.get(slot().cardId)?.textSheet) return renderInspector();
      slot().fit = fit.value;
      renderInspector();
      queuePreview();
    });
    zoom.addEventListener("input", () => {
      if (album.get(slot().cardId)?.textSheet) return renderInspector();
      slot().zoom = Number(zoom.value);
      showZoom();
      queuePreview("zoom", activeSlot);
    });
    captionEnabled.addEventListener("change", () => {
      slot().showCaption = captionEnabled.checked;
      caption.hidden = !captionEnabled.checked;
      queuePreview();
    });
    caption.addEventListener("input", () => {
      slot().caption = caption.value;
      queuePreview("text");
    });
    dateEnabled.addEventListener("change", () => {
      slot().showDate = dateEnabled.checked;
      byId("collage-timestamp-fields").hidden = !dateEnabled.checked;
      queuePreview();
    });
    for (const [field, key] of [[date, "date"], [time, "time"]]) {
      field.addEventListener("change", () => {
        slot()[key] = field.value;
        queuePreview();
      });
    }
    orientation.addEventListener("change", () => {
      draft.orientation = orientation.value;
      queuePreview();
    });
    framing.addEventListener("change", () => {
      draft.framed = framing.value === "frame";
      queuePreview();
    });
    byId("collage-all-captions").addEventListener("click", () => setAllCaptions(true));
    byId("collage-no-captions").addEventListener("click", () => setAllCaptions(false));

    function placeCards(cards, wasDemo, fromPicker) {
      indexPhotos();
      let restoringPhotos = false;
      if (wasDemo) {
        // Never mix a personal print with sample photos, text or share links.
        const saved = getDraft();
        if (saved) {
          restoringPhotos = true;
          draft = { ...Album.normalizeCollage(saved), paper: Album.paperChoice(saved.paper) };
          fillSlots();
          activeSlot = draft.slots.findIndex(item => !item.cardId);
          if (activeSlot < 0 || activeSlot >= count()) activeSlot = 0;
        } else {
          draft.slots = [];
          fillSlots();
          if (!fromPicker) for (const section of draft.slots) setSlotPhoto(section, "");
          else activeSlot = 0;
        }
        resetHistory();
        // Nothing in the new library was printed or applied yet.
        initial = "";
      }
      if (fromPicker) {
        if (wasDemo) picked.clear();
        const room = 9 - picked.size;
        for (const card of cards.slice(0, room)) picked.add(card.id);
        if (cards.length > room) notice("В коллаже до девяти снимков. Все новые фото добавлены в альбом.");
        renderPicker();
        redraw();
        return;
      }
      const order = restoringPhotos && slot().cardId ? [] : [activeSlot];
      for (let i = 1; i < count(); i++) {
        const index = (activeSlot + i) % count();
        if (!draft.slots[index].cardId) order.push(index);
      }
      cards.slice(0, order.length).forEach((card, i) => setSlotPhoto(draft.slots[order[i]], card.id));
      if (!order.length) status.textContent = "В черновике все места заняты. Новые фото добавлены в альбом.";
      else if (cards.length > order.length) status.textContent = "Остальные фото добавлены в альбом.";
      redraw();
    }

    byId("collage-load-text").onclick = () => {
      if (!draft || importing || tutorial) return;
      const wasDemo = getCards().some(card => card.demo);
      stopDrag();
      const area = renderedPage?.sections[activeSlot];
      onAddText(card => {
        if (!draft) return;
        status.textContent = "";
        placeCards([card], wasDemo, false);
        notice("Лист добавлен в альбом.");
      }, null, area && area.width > area.height);
    };
    byId("collage-edit-text").onclick = () => {
      if (!draft || importing || tutorial) return;
      const target = slot();
      const card = album.get(target.cardId);
      if (!card?.textSheet) return;
      stopDrag();
      onAddText(saved => {
        if (!draft || !saved) return;
        indexPhotos();
        const copy = saved.id !== card.id;
        // A conflict copy belongs only in the edited cell. Keep its local caption and date.
        if (copy) target.cardId = saved.id;
        redraw();
        notice(copy ? "Копия сохранена в альбоме и вставлена в эту секцию." : "Текст обновлён в коллаже и альбоме.");
      }, card);
    };
    byId("collage-load-photo").addEventListener("click", () => fileInput.click());
    const pickerInput = byId("picker-files");
    byId("picker-add").onclick = () => pickerInput.click();
    fileInput.onchange = pickerInput.onchange = async event => {
      const input = event.currentTarget;
      const fromPicker = input === pickerInput;
      const files = [...input.files];
      input.value = "";
      if (!files.length || !draft || importing) return;
      const wasDemo = getCards().some(card => card.demo);
      stopDrag();
      importing = true;
      expand.disabled = apply.disabled = true;
      dialog.inert = true;
      if (fromPicker) picker.inert = true;
      status.textContent = "Открываем фото…";
      status.dataset.kind = "file";
      try {
        const cards = await onAddPhotos(files);
        status.textContent = "";
        if (!draft || !cards?.length) return;
        placeCards(cards, wasDemo, fromPicker);
      } catch (error) {
        if (error?.name === "AbortError") status.textContent = "";
        else {
          status.textContent = error?.message || "Не удалось открыть фото.";
          if (fromPicker) notice(status.textContent);
        }
      } finally {
        importing = false;
        if (fromPicker) picker.inert = false;
        dialog.inert = false;
        updateActions();
        if (draft) queuePreview();
      }
    };

    expand.onclick = () => {
      if (draft && !expand.disabled && !importing) SheetDetail.open(canvas);
    };
    apply.addEventListener("click", () => {
      if (!draft || apply.disabled || importing) return;
      onApply(Album.normalizeCollage(draft), draft.paper, tutorial);
      applied = true;
      if (!tutorial) saveDraft(null);
      dialog.close();
    });
    window.addEventListener("pagehide", () => { if (draft && drag) stopDrag(); });
    dialog.addEventListener("cancel", event => {
      if (importing || swapping) event.preventDefault();
      setSwapping(false);
    });
    dialog.addEventListener("close", () => {
      if (dialog.open) return;
      stopDrag();
      setSwapping(false);
      if (!tutorial && !applied && getDraft()) notice("Черновик останется в редакторе коллажа.");
      renderedPage = null;
      renderedImages = [];
      movingPhoto = undefined;
      canvas.width = canvas.height = 1;
      previewImages.clear();
      album.clear();
      photoButtons.clear();
      markedPhotos.clear();
      photo.replaceChildren();
      draft = null;
      history.length = 0;
      ++revision;
    });

    function open(sectionIndex = null, options = {}) {
      if (dialog.open) return;
      tutorial = !!options.tutorial;
      indexPhotos();
      const settings = getSettings();
      draft = { ...Album.normalizeCollage(settings.collage), paper: Album.paperChoice(settings.paper) };
      if (!cardsFor(draft, getCards()).some(Boolean)) {
        draft.slots = [];
        draft.lettering = true;
      }
      activeSlot = 0;
      suppressClick = false;
      status.textContent = "";
      inspectorMode(false);
      byId("collage-controls").scrollTop = 0;
      byId("collage-stage-note").textContent = settings.collageDragAny !== false
        ? "Выбери секцию касанием. Перетащи фото или разведи два пальца для увеличения."
        : "Выбери секцию, затем перетащи фото или увеличь его двумя пальцами.";
      fillSlots();
      resetHistory();
      const saved = options.exactProject || tutorial ? null : getDraft();
      if (saved) {
        draft = { ...Album.normalizeCollage(saved), paper: Album.paperChoice(saved.paper) };
        fillSlots();
      }
      if (sectionIndex !== null) {
        const id = settings.collage?.slots?.[sectionIndex]?.cardId;
        const samePhoto = id && activeSlots().findIndex(item => item.cardId === id);
        activeSlot = id && samePhoto >= 0 && draft.slots[sectionIndex]?.cardId !== id
          ? samePhoto : Math.min(sectionIndex, count() - 1);
        inspectorMode(true);
      }
      dialog.showModal();
      redraw();
      if (saved) notice("Открыт черновик. Стрелка «Отменить» вернёт исходный макет.");
    }

    return {
      open, ready: () => previewReady,
      showPracticeSheet(card) {
        if (!tutorial || !draft || !card?.demo || !card.textSheet) return;
        indexPhotos([card, ...getCards()]);
        // Keep this sample local to the dialog, even when a lesson is replayed.
        previewImages.set(card, Album.imageFrom(card.src));
        setSlotPhoto(slot(), card.id);
        redraw();
      },
      snapshot: () => draft && { ...Album.normalizeCollage(draft), paper: draft.paper }
    };
  }

  return { cardsFor, bindPalette, sectionLabel, mount };
})();
