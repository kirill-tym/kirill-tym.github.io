"use strict";

// Preflight the same placements that drawPage just used for rendering.
const PrintReview = (() => {
  const byId = id => document.getElementById(id);
  const dialog = byId("print-dialog");
  const image = byId("proof-image");
  const attention = byId("proof-attention");
  let pages = [];
  let flagged = [];
  let currentPage = 0;

  function warnings(page, cards) {
    const messages = [];
    const sections = page.placements;
    const where = indexes => {
      if (sections.length === 1) return "";
      return " (" + (indexes.length === 1 ? "секция " : "секции ") + indexes.join(", ") + ")";
    };
    const matches = test => sections.flatMap((section, index) => test(section, cards[index]) ? [index + 1] : []);
    const empty = matches(section => !section.photo);
    const clipped = matches(section => section.clipped);
    const stale = matches((_, card) => card?.giftLink && card.giftChanged);
    // An advisory threshold. Never block an export of an intentionally soft photo.
    const soft = matches(section => section.photo?.ppi < 180);
    const smallText = matches((section, card) => {
      const ppi = section.photo?.ppi;
      if (!card?.textSheet || !ppi || ppi <= Album.dpi) return false;
      const scale = Album.dpi / ppi;
      // Auto sheets store the mode, not the chosen point size. Flag only substantial reductions.
      return card.textSheet.size ? card.textSheet.size * scale < Album.textLimits.autoMin : scale < .5;
    });
    const cropped = matches(section => {
      const photo = section.photo;
      if (!photo?.frame || photo.zoom > 1) return false;
      return photo.frame.width * photo.frame.height < .58 * photo.width * photo.height;
    });
    if (stale.length) messages.push("По QR откроется предыдущая версия" + where(stale) + ". Обнови послание, чтобы были видны правки.");
    if (clipped.length) messages.push("Подпись не поместилась целиком" + where(clipped) + ". Сократи текст или выбери другой макет.");
    if (empty.length) messages.push("В коллаже есть пустые места" + where(empty) + ".");
    if (smallText.length) messages.push("Текст может получиться мелким" + where(smallText) + ". Проверь размер или напечатай лист отдельно.");
    if (cropped.length) messages.push("Часть снимка за рамкой" + where(cropped) + ". Проверь края или впиши снимок целиком.");
    if (soft.length) {
      const zoomed = soft.some(i => (sections[i - 1].photo?.zoom || 1) > 1);
      messages.push("Фото может получиться нечётким" + where(soft) + ". " + (zoomed
        ? "Попробуй уменьшить масштаб." : "Лучше взять снимок с большим разрешением."));
    }
    return messages;
  }

  function notes(node, messages) {
    node.hidden = !messages.length;
    node.replaceChildren();
    for (const message of messages) {
      const entry = document.createElement("p");
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const use = document.createElementNS(icon.namespaceURI, "use");
      use.setAttribute("href", "#i-attention");
      icon.setAttribute("aria-hidden", "true");
      icon.append(use);
      entry.append(icon, document.createTextNode(message));
      node.append(entry);
    }
  }

  function clear() {
    image.removeAttribute("src");
    pages.forEach(page => URL.revokeObjectURL(page.url));
    pages = [];
    flagged = [];
    currentPage = 0;
  }

  function show(index) {
    const page = pages[index];
    if (!page) return;
    currentPage = index;
    image.alt = "Лист " + (index + 1) + " из " + pages.length;
    image.src = page.url;
    const multiple = pages.length > 1;
    byId("proof-view").classList.toggle("single", !multiple);
    byId("proof-prev").hidden = byId("proof-next").hidden = !multiple;
    byId("proof-prev").disabled = index === 0;
    byId("proof-next").disabled = index === pages.length - 1;
    byId("proof-zoom").setAttribute("aria-label", image.alt + ". Рассмотреть крупнее");
    byId("proof-page").textContent = (multiple ? image.alt + "  ·  " : "") + page.widthMM + " × " + page.heightMM + " мм";
    attention.hidden = !flagged.some(i => i !== index);
    const next = flagged.find(i => i > index) ?? flagged[0];
    attention.textContent = attention.hidden ? "" : "Проверить лист " + (next + 1);
    notes(byId("proof-warnings"), page.warnings);
  }

  function load(sheets) {
    clear();
    pages = sheets.map(sheet => ({ ...sheet, url: URL.createObjectURL(sheet.blob) }));
    flagged = pages.flatMap((sheet, i) => sheet.warnings.length ? [i] : []);
    show(0);
    return pages;
  }

  byId("proof-prev").onclick = () => show(currentPage - 1);
  byId("proof-next").onclick = () => show(currentPage + 1);
  attention.onclick = () => show(flagged.find(i => i > currentPage) ?? flagged[0]);
  dialog.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    show(currentPage + (event.key === "ArrowRight" ? 1 : -1));
  });
  const view = byId("proof-view");
  let pointer;
  view.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) { pointer = null; return; }
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  });
  view.addEventListener("pointercancel", () => { pointer = null; });
  view.addEventListener("pointerup", event => {
    if (event.pointerId !== pointer?.id) return;
    const dx = event.clientX - pointer.x;
    if (Math.abs(dx) > Math.max(34, Math.abs(event.clientY - pointer.y) * 1.4)) {
      pointer.moved = true;
      show(currentPage + (dx < 0 ? 1 : -1));
    }
  });
  view.addEventListener("click", event => {
    if (pointer?.moved && event.detail) {
      event.preventDefault();
      event.stopPropagation();
    }
    pointer = null;
  }, true);

  return { warnings, notes, load, clear };
})();

// Magnification is view-only. The source is the exact already-rendered print.
const SheetDetail = (() => {
  const byId = id => document.getElementById(id);
  const dialog = byId("large-dialog");
  const canvas = byId("large-preview");
  const stage = byId("detail-stage");
  const points = new Map();
  let scale = 1;
  let x = 0;
  let y = 0;
  let pendingTap = null;

  function draw() {
    // Allow every edge to be pulled clear of the floating buttons.
    const limitX = scale > 1 ? Math.max(0, (canvas.clientWidth * scale - stage.clientWidth) / 2 + 84) : 0;
    const limitY = scale > 1 ? Math.max(0, (canvas.clientHeight * scale - stage.clientHeight) / 2 + 100) : 0;
    x = Album.clamp(x, -limitX, limitX);
    y = Album.clamp(y, -limitY, limitY);
    canvas.style.transform = "translate(" + x + "px," + y + "px) scale(" + scale + ")";
    stage.classList.toggle("magnified", scale > 1);
    byId("detail-out").disabled = scale <= 1;
    byId("detail-in").disabled = scale >= 5;
    byId("detail-reset").textContent = Math.round(scale * 100) + "%";
  }

  function zoomTo(value, from = { x: 0, y: 0 }, to = from) {
    const next = Album.clamp(value, 1, 5);
    x = to.x + (x - from.x) * next / scale;
    y = to.y + (y - from.y) * next / scale;
    scale = next;
    draw();
  }

  function locationOf(event) {
    const rect = stage.getBoundingClientRect();
    return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
  }

  function center() {
    const [a, b = a] = points.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  stage.addEventListener("pointerdown", event => {
    if (event.button !== 0 || points.size > 1) return;
    const point = locationOf(event);
    points.set(event.pointerId, { ...point, start: point });
    stage.setPointerCapture(event.pointerId);
    if (points.size === 2) {
      for (const finger of points.values()) finger.start = null;
      pendingTap = null;
    }
  });
  stage.addEventListener("pointermove", event => {
    const finger = points.get(event.pointerId);
    if (!finger) return;
    const from = center();
    Object.assign(finger, locationOf(event));
    const to = center();
    if (finger.start && Math.hypot(finger.x - finger.start.x, finger.y - finger.start.y) > 6) finger.start = null;
    zoomTo(scale * to.distance / from.distance, from, to);
  });
  for (const eventName of ["pointerup", "pointercancel", "lostpointercapture"]) {
    stage.addEventListener(eventName, event => {
      const finger = points.get(event.pointerId);
      points.delete(event.pointerId);
      if (!finger?.start || eventName !== "pointerup") return;
      const now = performance.now();
      if (pendingTap && now - pendingTap.time < 330 && Math.hypot(finger.x - pendingTap.x, finger.y - pendingTap.y) < 30) {
        pendingTap = null;
        zoomTo(scale > 1 ? 1 : 2.5, finger);
      } else pendingTap = { ...finger, time: now };
    });
  }
  stage.addEventListener("wheel", event => {
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    zoomTo(scale * Math.exp(-event.deltaY * .0025), locationOf(event));
  }, { passive: false });
  byId("detail-reset").onclick = () => zoomTo(1);
  byId("detail-out").onclick = () => zoomTo(scale - .5);
  byId("detail-in").onclick = () => zoomTo(scale + .5);
  dialog.addEventListener("keydown", event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "+" || event.key === "=") zoomTo(scale + .5);
    else if (event.key === "-") zoomTo(scale - .5);
    else if (event.key === "0") zoomTo(1);
    else if (event.key === "ArrowUp") y += 50;
    else if (event.key === "ArrowDown") y -= 50;
    else if (event.key === "ArrowLeft") x += 50;
    else if (event.key === "ArrowRight") x -= 50;
    else return;
    event.preventDefault();
    draw();
  });
  window.addEventListener("resize", () => { if (dialog.open) draw(); });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    points.clear();
    pendingTap = null;
    canvas.width = canvas.height = 1;
  });
  function open(source) {
    canvas.width = source.naturalWidth || source.width;
    canvas.height = source.naturalHeight || source.height;
    canvas.getContext("2d").drawImage(source, 0, 0);
    dialog.showModal();
    zoomTo(1);
  }
  return { open };
})();
