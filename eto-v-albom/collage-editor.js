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
    const presets = [...container.querySelectorAll("[data-paper]")];
    const picker = container.querySelector('input[type="color"]');
    container.addEventListener("click", event => {
      const swatch = event.target.closest("[data-paper]");
      if (swatch) change(swatch.dataset.paper);
    });
    picker.addEventListener("input", () => change(picker.value));

    return paper => {
      for (const button of presets) button.setAttribute("aria-pressed", button.dataset.paper === paper);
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

  function mount({ getCards, getSelection, getSettings, titleFor, thumbElement, loadImage,
    getDraft, saveDraft, notice, onApply, onAddPhotos }) {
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
    const undo = byId("collage-undo");
    const redo = byId("collage-redo");
    const history = [];
    const points = new Map();
    let initial;
    let cursor = 0;
    let merged = "";
    let importing = false;
    let applied = false;
    let thumbnailCards = [];
    let draft = null;
    let activeSlot = 0;
    let revision = 0;
    let previewPending = false;
    let renderedPage = null;
    let previewImages = new Map();
    let drag = null;
    let suppressClick = false;

    if (typeof ResizeObserver === "function") {
      const paperSizer = new ResizeObserver(([{ contentRect }]) => {
        if (contentRect.height > 0) paper.style.setProperty("--mat-height", contentRect.height + "px");
      });
      paperSizer.observe(paper.parentElement);
    }

    const template = () => Album.collageTemplate(draft.template);
    const slot = () => draft.slots[activeSlot];
    const count = () => template().cells.length;
    const activeSlots = () => draft.slots.slice(0, count());
    function inspectorMode(editing) {
      dialog.classList.toggle("editing-slot", editing);
      byId("show-layout").setAttribute("aria-pressed", String(!editing));
      byId("show-inspector").setAttribute("aria-pressed", String(editing));
      if (editing) byId("collage-inspector").scrollTop = 0;
    }
    byId("show-layout").onclick = () => inspectorMode(false);
    byId("show-inspector").onclick = () => inspectorMode(true);

    const syncPaper = bindPalette(byId("collage-palette"), paper => {
      draft.paper = Album.paperChoice(paper);
      syncPaper(draft.paper);
      queuePreview("paper");
    });

    function fillSlots() {
      const cards = getCards();
      const selected = cards.find(card => card.id === getSelection());
      const candidates = selected ? [selected, ...cards.filter(card => card !== selected)] : cards;
      const assigned = new Set(draft.slots.map(item => item.cardId));
      const showCaption = draft.slots.length === 0 || draft.slots.some(item => item.showCaption);
      while (draft.slots.length < count()) {
        const next = candidates.find(card => !assigned.has(card.id));
        const cardId = next?.id || "";
        draft.slots.push({
          cardId, showCaption, caption: null, showDate: next?.showDate === true, date: null, time: null,
          fit: "cover", zoom: null, cropX: null, cropY: null
        });
        assigned.add(cardId);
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
      if (!value || applied) return;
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
          button.setAttribute("aria-pressed", index === activeSlot);
          if (container === hitboxes) button.classList.toggle("pannable", !!movablePhoto(index));
        }
      }
    }

    function showZoom() {
      zoomValue.value = Math.round(Number(zoom.value) * 100) + "%";
    }

    function renderPhotos(all, card) {
      if (thumbnailCards.length !== all.length || all.some((item, index) => item !== thumbnailCards[index])) {
        thumbnailCards = all;
        photo.replaceChildren(...all.map(item => {
          const button = makeButton("", titleFor(item));
          button.dataset.photo = item.id;
          button.title = titleFor(item);
          button.append(thumbElement(item));
          return button;
        }));
      }
      const used = activeSlots().map(item => item.cardId);
      for (const button of photo.children) {
        const selected = button.dataset.photo === card?.id;
        const index = used.indexOf(button.dataset.photo);
        button.setAttribute("aria-pressed", selected);
        if (index < 0) delete button.dataset.used;
        else button.dataset.used = String(index + 1);
        button.setAttribute("aria-label", button.title + (index < 0 ? "" : ", в секции " + (index + 1)));
      }
      const chosen = photo.querySelector('[aria-pressed="true"]');
      if (chosen) requestAnimationFrame(() => {
        if (!chosen.isConnected || !photo.clientWidth) return;
        if (chosen.offsetLeft < photo.scrollLeft || chosen.offsetLeft + chosen.offsetWidth > photo.scrollLeft + photo.clientWidth) {
          photo.scrollLeft = chosen.offsetLeft - (photo.clientWidth - chosen.offsetWidth) / 2;
        }
      });
    }

    function renderInspector() {
      const selected = slot();
      const all = getCards();
      const card = all.find(item => item.id === selected.cardId);
      byId("collage-slot-title").textContent = "Секция " + (activeSlot + 1);
      byId("show-inspector").textContent = byId("collage-slot-title").textContent;
      renderPhotos(all, card);
      byId("collage-empty").hidden = !card;
      byId("collage-photo-options").hidden = !card;
      fit.value = selected.fit;
      byId("collage-zoom-control").hidden = !card || selected.fit !== "cover";
      zoom.value = selected.zoom ?? card?.zoom ?? 1;
      showZoom();
      captionEnabled.checked = selected.showCaption;
      caption.value = selected.caption ?? card?.caption ?? "";
      caption.hidden = !selected.showCaption;
      dateEnabled.checked = selected.showDate;
      byId("collage-timestamp-fields").hidden = !selected.showDate;
      date.value = selected.date ?? card?.date ?? "";
      time.value = selected.time ?? card?.time ?? "";
      syncSelection();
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

    function queuePreview(group = "") {
      record(group);
      ++revision;
      apply.disabled = true;
      if (previewPending) return;
      previewPending = true;
      const schedule = document.hidden ? queueMicrotask : requestAnimationFrame;
      schedule(() => {
        previewPending = false;
        paintPreview();
      });
    }

    async function paintPreview() {
      if (!draft) return;
      const stamp = revision;
      const cards = cardsFor(draft, getCards());
      const settings = { layout: "custom", collage: draft, paper: draft.paper };
      try {
        const sources = new Map();
        for (const card of new Set(cards.filter(Boolean))) sources.set(card, previewImages.get(card) || loadImage(card));
        previewImages = sources;
        const images = await Promise.all(cards.map(card => sources.get(card) || null));
        if (stamp !== revision || !draft) return;
        const size = Album.drawPage(canvas, cards, images, settings);
        renderedPage = size;
        paper.classList.toggle("landscape", size.landscape);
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
        byId("collage-sheet-summary").textContent = sectionLabel(count()) + " · фото " + assigned + " из " + count();
        apply.disabled = importing || assigned === 0;
        if (status.dataset.kind === "preview") status.textContent = "";
      } catch (error) {
        if (stamp !== revision) return;
        previewImages.clear();
        status.dataset.kind = "preview";
        status.textContent = error?.message || "Не удалось открыть коллаж.";
      }
    }

    function chooseTemplate(id) {
      stopDrag();
      renderedPage = null;
      draft.template = id;
      activeSlot = Math.min(activeSlot, count() - 1);
      fillSlots();
      renderTemplates();
      renderSlotButtons();
      renderInspector();
      queuePreview();
    }

    function selectSlot(event) {
      const target = event.target.closest("[data-slot]");
      if (!target || !draft || drag) return;
      if (event.currentTarget === hitboxes && suppressClick && (event.detail > 0 || event.pointerType)) {
        suppressClick = false;
        return;
      }
      activeSlot = Number(target.dataset.slot);
      renderInspector();
      if (event.currentTarget === hitboxes) inspectorMode(true);
    }

    function startDrag(event) {
      const button = event.target.closest("[data-slot]");
      if (!draft || !button || importing || event.button !== 0) return;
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
        const card = getCards().find(item => item.id === section.cardId);
        if (card && bounds.width && bounds.height) {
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
      queuePreview("drag" + drag.index);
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
      const card = getCards().find(item => item.id === cardId);
      Object.assign(section, { cardId, caption: null, zoom: null, cropX: null, cropY: null,
        date: null, time: null, showDate: Boolean(card?.showDate) });
    }

    function setAllCaptions(visible) {
      activeSlots().forEach(item => { item.showCaption = visible; });
      renderInspector();
      queuePreview();
    }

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
      slot().fit = fit.value;
      renderInspector();
      queuePreview();
    });
    zoom.addEventListener("input", () => {
      slot().zoom = Number(zoom.value);
      showZoom();
      queuePreview("zoom");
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

    byId("collage-load-photo").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const files = [...fileInput.files];
      fileInput.value = "";
      if (!files.length || !draft || importing) return;
      const wasDemo = getCards().some(card => card.demo);
      stopDrag();
      importing = true;
      apply.disabled = true;
      dialog.inert = true;
      status.textContent = "Открываем фото…";
      status.dataset.kind = "file";
      try {
        const cards = await onAddPhotos(files);
        status.textContent = "";
        if (!draft || !cards?.length) return;
        let restoringPhotos = false;
        if (wasDemo) {
          // Never mix a personal print with sample photos, text or share links.
          const saved = getDraft();
          if (saved) {
            restoringPhotos = true;
            draft = { ...Album.normalizeCollage(saved), paper: Album.paperChoice(saved.paper) };
            activeSlot = draft.slots.findIndex(item => !item.cardId);
            if (activeSlot < 0 || activeSlot >= count()) activeSlot = 0;
          } else {
            draft.slots = [];
            fillSlots();
            for (const section of draft.slots) setSlotPhoto(section, "");
          }
          resetHistory();
          // Nothing in the new library was printed or applied yet.
          initial = "";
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
      } catch (error) {
        if (error?.name === "AbortError") status.textContent = "";
        else status.textContent = error?.message || "Не удалось открыть фото.";
      } finally {
        importing = false;
        dialog.inert = false;
        updateActions();
        if (draft) queuePreview();
      }
    });

    apply.addEventListener("click", () => {
      if (!draft || apply.disabled || importing) return;
      onApply(Album.normalizeCollage(draft), draft.paper);
      applied = true;
      saveDraft(null);
      dialog.close();
    });
    window.addEventListener("pagehide", () => { if (draft && drag) stopDrag(); });
    dialog.addEventListener("cancel", event => { if (importing) event.preventDefault(); });
    dialog.addEventListener("close", () => {
      if (dialog.open) return;
      stopDrag();
      if (!applied && getDraft()) notice("Черновик останется в редакторе коллажа.");
      renderedPage = null;
      previewImages.clear();
      thumbnailCards = [];
      photo.replaceChildren();
      draft = null;
      history.length = 0;
      ++revision;
    });

    function open(sectionIndex = null) {
      if (dialog.open) return;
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
      const saved = getDraft();
      if (saved) {
        draft = { ...Album.normalizeCollage(saved), paper: Album.paperChoice(saved.paper) };
        fillSlots();
      }
      if (sectionIndex !== null) {
        const id = settings.collage?.slots?.[sectionIndex]?.cardId;
        const match = id && activeSlots().findIndex(item => item.cardId === id);
        activeSlot = id && match >= 0 && draft.slots[sectionIndex]?.cardId !== id
          ? match : Math.min(sectionIndex, count() - 1);
        inspectorMode(true);
      }
      dialog.showModal();
      redraw();
      if (saved) notice("Открыт черновик. Стрелка «Отменить» вернёт исходный макет.");
    }

    return { open };
  }

  return { cardsFor, bindPalette, sectionLabel, mount };
})();
