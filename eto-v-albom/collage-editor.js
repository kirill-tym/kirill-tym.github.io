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

  function mount({ getCards, getSelection, getSettings, titleFor, loadImage, onApply, onAddPhoto }) {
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
      queuePreview();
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

    function renderInspector() {
      const selected = slot();
      const all = getCards();
      const card = all.find(item => item.id === selected.cardId);
      byId("collage-slot-title").textContent = "Секция " + (activeSlot + 1);
      byId("show-inspector").textContent = byId("collage-slot-title").textContent;
      photo.replaceChildren(new Option("Пустая секция", ""),
        ...all.map(item => new Option(titleFor(item), item.id)));
      photo.value = card?.id || "";
      fit.value = selected.fit;
      byId("collage-zoom-control").hidden = !card || selected.fit !== "cover";
      zoom.value = selected.zoom ?? card?.zoom ?? 1;
      showZoom();
      captionEnabled.checked = selected.showCaption;
      caption.value = selected.caption ?? card?.caption ?? "";
      caption.disabled = !selected.showCaption;
      dateEnabled.checked = selected.showDate;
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
      hitboxes.replaceChildren(...overlay);
      syncSelection();
    }

    function queuePreview() {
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
        apply.disabled = assigned === 0;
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
      if (!draft || !button || drag || event.button !== 0 || event.isPrimary === false) return;
      suppressClick = false;
      const index = Number(button.dataset.slot);
      const section = draft.slots[index];
      const geometry = apply.disabled ? null : movablePhoto(index);
      drag = { button, pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
      if (geometry) {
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
      if (!drag || event.pointerId !== drag.pointer) return;
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_THRESHOLD) return;
        drag.moved = true;
        suppressClick = true;
        drag.button.classList.toggle("is-panning", !!drag.section);
      }
      if (!drag.section) return;
      const next = Album.cropAfterDrag(drag, event.clientX, event.clientY);
      const { section } = drag;
      if (next.cropX === (section.cropX ?? drag.cropX) && next.cropY === (section.cropY ?? drag.cropY)) return;
      Object.assign(section, next);
      queuePreview();
    }

    function stopDrag() {
      drag?.button.classList.remove("is-panning");
      drag = null;
    }

    function setSlotPhoto(section, cardId) {
      if (section.cardId !== cardId) Object.assign(section, { cardId, zoom: null, cropX: null, cropY: null, date: null, time: null });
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
        if (!drag || event.pointerId !== drag.pointer) return;
        if (type === "pointerup") movePhoto(event);
        stopDrag();
      });
    }
    photo.addEventListener("change", () => {
      setSlotPhoto(slot(), photo.value);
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
      queuePreview();
    });
    captionEnabled.addEventListener("change", () => {
      slot().showCaption = captionEnabled.checked;
      caption.disabled = !captionEnabled.checked;
      queuePreview();
    });
    caption.addEventListener("input", () => {
      slot().caption = caption.value;
      queuePreview();
    });
    dateEnabled.addEventListener("change", () => {
      slot().showDate = dateEnabled.checked;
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
      const file = fileInput.files[0];
      fileInput.value = "";
      if (!file || !draft) return;
      const savedDraft = draft;
      const assigned = slot();
      const button = byId("collage-load-photo");
      button.disabled = true;
      status.textContent = "Открываем фото…";
      status.dataset.kind = "file";
      try {
        const card = await onAddPhoto(file);
        if (draft !== savedDraft) return;
        setSlotPhoto(assigned, card.id);
        status.textContent = "";
        renderInspector();
        queuePreview();
      } catch (error) {
        if (draft === savedDraft) status.textContent = error?.message || "Не удалось открыть фото.";
      } finally {
        button.disabled = false;
      }
    });

    apply.addEventListener("click", () => {
      if (!draft || apply.disabled) return;
      onApply(Album.normalizeCollage(draft), draft.paper);
      dialog.close();
    });
    dialog.addEventListener("close", () => {
      if (dialog.open) return;
      stopDrag();
      renderedPage = null;
      previewImages.clear();
      draft = null;
      ++revision;
    });

    function open() {
      if (dialog.open) return;
      const settings = getSettings();
      draft = { ...Album.normalizeCollage(settings.collage), paper: Album.paperChoice(settings.paper) };
      if (!cardsFor(draft, getCards()).some(Boolean)) draft.slots = [];
      activeSlot = 0;
      suppressClick = false;
      status.textContent = "";
      inspectorMode(false);
      byId("collage-controls").scrollTop = 0;
      byId("collage-stage-note").textContent = settings.collageDragAny !== false
        ? "Нажми на секцию для выбора. Перетащи фото, чтобы сместить кадр."
        : "Выбери секцию, затем перетащи фото в ней.";
      orientation.value = draft.orientation;
      framing.value = draft.framed ? "frame" : "edge";
      syncPaper(draft.paper);
      fillSlots();
      renderTemplates();
      renderSlotButtons();
      renderInspector();
      dialog.showModal();
      queuePreview();
    }

    return { open };
  }

  return { cardsFor, bindPalette, sectionLabel, mount };
})();
