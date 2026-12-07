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
const state = {
  db: null, cards: [], selected: null, filter: "pending", partner: null,
  settings: { layout: "caption", paper: "cream", orientation: "auto", collage: null, collageDragAny: DEFAULT_COLLAGE_DRAG_ANY }, busy: false,
  batchIds: new Set(), memory: null, liveAudio: null, recording: null, recordingPending: false,
  saving: 0, storageFailed: false
};
const imageCache = new Map();
const thumbURLs = new Map();
const printURLs = [];
const preview = byId("preview");
const gallery = byId("gallery");
const toast = byId("toast");
let toastTimer;
let previewPending = false;
let previewTick = 0;
let previewGeometry = null;
let drag = null;
let preparedPrintFile = null;

const cardLabel = n => Album.countLabel(n, ["кадр", "кадра", "кадров"]);
const sheetLabel = n => Album.countLabel(n, ["лист", "листа", "листов"]);
const current = () => state.cards.find(card => card.id === state.selected);
const waiting = () => state.cards.filter(card => !card.printed);
const inView = () => state.cards.filter(card => card.printed === (state.filter === "printed"));
const memoryCard = () => state.cards.find(card => card.id === state.memory);
const hasMemory = card => Boolean(card?.otherMemory.trim() || card?.audio || card?.audioLink);
const titleFor = card => card.caption.trim().replace(/\s+/g, " ") || card.name;
const sortCards = () => state.cards.sort((a, b) => b.added - a.added);
const sampleText = [
  ["lake", "Вечер у озера", "2026-08-16", 0.35, "Мне запомнилось, как мы уже собирались уходить, а свет вдруг лёг на самые верхушки гор. Мы ещё немного постояли и в итоге встретили закат."],
  ["coffee", "Кофе и торт у окна", "2026-08-19", 0.14, ""],
  ["flowers", "После летнего дождя", "2026-08-22", 0.10, ""]
];

function notice(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 5200);
}

function failure(error) {
  console.error(error);
  notice(error?.message || "Не получилось завершить действие.");
}

function storageProblem() {
  state.storageFailed = true;
  byId("local-status").textContent = "Локальное сохранение недоступно";
  byId("local-status").classList.add("unavailable");
  notice("Браузер не сохранил изменения. Скачай копию через меню «Файлы альбома».");
}

function saveStore(name, callback) {
  if (!state.db) return;
  state.saving++;
  Album.writeStores(state.db, [name], tx => callback(tx.objectStore(name)))
    .catch(storageProblem).finally(() => { state.saving--; });
}

function saveCard(card) {
  saveStore("cards", store => store.put(card));
}

function saveSettings() {
  saveStore("settings", store => store.put(
    { ...state.settings, selected: state.selected, filter: state.filter }, "editor"
  ));
}

async function addCards(cards) {
  if (state.db) {
    await Album.writeStores(state.db, ["cards"], tx => {
      const store = tx.objectStore("cards");
      for (const card of cards) store.add(card);
    });
  }
  state.cards.push(...cards);
  sortCards();
  if (cards[0]) {
    state.selected = cards[0].id;
    state.filter = cards[0].printed ? "printed" : "pending";
    state.partner = null;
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
  if (!imageCache.has(key)) {
    imageCache.set(key, Album.imageFrom(card.image || card.src).catch(error => {
      imageCache.delete(key);
      throw error;
    }));
    if (imageCache.size > 7) imageCache.delete(imageCache.keys().next().value);
  }
  return imageCache.get(key);
}

function thumbElement(card) {
  const image = document.createElement("img");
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

function renderGallery() {
  const pending = waiting().length;
  const printed = state.cards.length - pending;
  const list = byId("photo-list");
  const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  const { scrollLeft, scrollTop } = list;
  byId("pending-count").textContent = pending;
  byId("printed-count").textContent = printed;
  byId("tab-pending").setAttribute("aria-pressed", state.filter === "pending");
  byId("tab-printed").setAttribute("aria-pressed", state.filter === "printed");
  byId("collection-count").textContent = cardLabel(state.cards.length) + " · " + pending + " к печати";
  byId("open-batch").disabled = !pending;
  byId("gallery-note").textContent = state.cards.some(card => card.demo) ? "Учебные снимки для примера." : "";
  byId("clear-demo").hidden = !state.cards.some(card => card.demo);
  const buttons = inView().map(card => {
    const item = textElement("button", "", "photo-item");
    item.type = "button";
    item.dataset.id = card.id;
    item.setAttribute("aria-current", card.id === state.selected ? "true" : "false");
    const info = textElement("span", "", "photo-info");
    info.append(textElement("strong", titleFor(card)), textElement("small", Album.formatDate(card.date) || "Без даты"));
    item.append(thumbElement(card), info);
    item.addEventListener("click", () => useCard(card.id));
    return item;
  });
  if (!buttons.length) {
    const message = state.filter === "printed" ? "Здесь появятся напечатанные снимки." : "Добавь фото для альбома.";
    buttons.push(textElement("p", message, "empty-list"));
  }
  list.replaceChildren(...buttons);
  list.scrollLeft = scrollLeft;
  list.scrollTop = scrollTop;
  if (focusedId) buttons.find(item => item.dataset.id === focusedId)?.focus({ preventScroll: true });
}

function choosePartner(card) {
  const available = state.cards.filter(other => other.id !== card.id);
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
  return Promise.all(cards.map(card => card ? sourceImage(card) : null));
}

function renderEditor() {
  const card = current();
  const { layout, orientation, paper, collage } = state.settings;
  const custom = layout === "custom";
  const pair = layout === "pair";
  const pageCards = activePage().filter(Boolean);
  const hasPage = pageCards.length > 0;
  byId("editor").disabled = false;
  byId("studio-footer").hidden = !hasPage;
  byId("paper").hidden = !hasPage;
  byId("preview-empty").hidden = hasPage;
  byId("rotate-photo").hidden = custom || !card;
  byId("export-backup").disabled = !state.cards.length;
  byId("remove-photo").disabled = !card;
  for (const button of document.querySelectorAll("[data-layout]")) {
    const option = button.dataset.layout;
    button.setAttribute("aria-pressed", option === layout || (pair && option === "custom"));
    button.disabled = !card && option !== "custom";
  }
  byId("pair-options").hidden = !pair || !card;
  byId("photo-controls").hidden = custom || !card;
  byId("applied-collage").hidden = !custom;
  if (custom) {
    const template = Album.collageTemplate(collage?.template);
    byId("applied-collage").textContent = template.title + " · " + CollageEditor.sectionLabel(template.cells.length);
  }
  byId("orientation").disabled = pair;
  byId("orientation").value = orientation;
  byId("palette").hidden = layout === "full" || !hasPage;
  mainPaper(paper);
  byId("open-memory").disabled = !card;
  for (const id of ["export-jpg", "export-pdf", "print-one", "toggle-printed"]) byId(id).disabled = !hasPage;
  const printed = custom ? hasPage && pageCards.every(item => item.printed) : card?.printed;
  byId("toggle-printed").querySelector("span").textContent = printed ? "Вернуть к печати" :
    custom ? "Отметить коллаж" : "Отметить печать";
  if (!card) return;

  if (pair) {
    const select = byId("partner");
    select.replaceChildren(new Option("Оставить пустым", ""), ...state.cards.filter(other => other.id !== card.id)
      .map(other => new Option(titleFor(other), other.id)));
    select.value = choosePartner(card)?.id || "";
  }
  byId("caption").value = card.caption;
  byId("photo-date").value = card.date;
  byId("date-visible").checked = card.showDate;
  byId("fit").value = card.fit;
  byId("zoom").value = card.zoom;
  byId("zoom").disabled = card.fit === "contain";
  byId("zoom-value").value = Math.round(card.zoom * 100) + "%";
  byId("date-visible").disabled = layout === "full";
  byId("memory-status").textContent = card.revealed ? "Воспоминание открыто" :
    hasMemory(card) ? "Вторая версия ждёт внутри" : "Добавить воспоминание";
}

async function paintPreview() {
  const revision = ++previewTick;
  const cards = activePage();
  const pageCards = cards.filter(Boolean);
  if (!pageCards.length) {
    previewGeometry = null;
    return;
  }
  const settings = { ...state.settings };
  try {
    const images = await imagesForPage(cards);
    if (revision !== previewTick) return;
    previewGeometry = Album.drawPage(preview, cards, images, settings);
    const { landscape, widthMM, heightMM, primary } = previewGeometry;
    byId("paper").classList.toggle("landscape", landscape);
    byId("paper-label").textContent = widthMM + " × " + heightMM + " мм";
    const canPan = !!primary && cards[0].fit === "cover" && (primary.overflowX > 1 || primary.overflowY > 1);
    preview.classList.toggle("pannable", canPan);
    byId("preview-note").textContent = settings.layout === "custom" ? "Кадры и подписи меняются в «Кастомизации»." :
      canPan ? "Перетащи снимок внутри рамки." :
        cards[0].fit === "contain" ? "Виден весь снимок." : "Увеличь масштаб, чтобы сместить кадр.";
    preview.setAttribute("aria-label", "Лист для печати " + widthMM + " на " + heightMM + " мм. " + pageCards.map(titleFor).join(". "));
  } catch (error) {
    if (revision === previewTick) failure(error);
  }
}

function queuePreview() {
  ++previewTick;
  if (previewPending) return;
  previewPending = true;
  const schedule = document.hidden ? queueMicrotask : requestAnimationFrame;
  schedule(() => {
    previewPending = false;
    paintPreview();
  });
}

function refresh() {
  renderGallery();
  renderEditor();
  queuePreview();
}

function useCard(id) {
  if (id === state.selected) return;
  state.selected = id;
  state.partner = null;
  refresh();
  saveSettings();
}

function changeFilter(filter) {
  if (filter === state.filter) return;
  state.filter = filter;
  state.selected = inView()[0]?.id || null;
  state.partner = null;
  refresh();
  saveSettings();
}

function changeCard(values, previewOnly = false) {
  const card = current();
  if (!card) return;
  Object.assign(card, values);
  saveCard(card);
  if (previewOnly) queuePreview();
  else refresh();
}

function changeSettings(values) {
  Object.assign(state.settings, values);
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
    failure(error);
  } finally {
    state.busy = false;
    if (button) button.removeAttribute("aria-busy");
  }
}

async function renderSheets(pages, settings) {
  const canvas = document.createElement("canvas");
  const results = [];
  for (const cards of pages) {
    const images = await imagesForPage(cards);
    const page = Album.drawPage(canvas, cards, images, settings);
    const blob = await Album.withPrintDensity(await Album.encodeJPEG(canvas));
    results.push({ ...page, blob });
  }
  return results;
}

function clearPrint() {
  preparedPrintFile = null;
  printURLs.splice(0).forEach(url => URL.revokeObjectURL(url));
  byId("print-root").replaceChildren();
  byId("print-size").textContent = "";
}

async function prepareDesktopPrint(sheets) {
  const fallback = sheets[0];
  byId("print-size").textContent = "@page { size: " + fallback.widthMM + "mm " + fallback.heightMM + "mm; margin: 0; }"
    + " @page albumPortrait { size: 100mm 148mm; margin: 0; } @page albumLandscape { size: 148mm 100mm; margin: 0; }";
  const nodes = sheets.map(sheet => {
    const page = textElement("div", "", "print-sheet");
    page.style.width = sheet.widthMM + "mm";
    page.style.height = sheet.heightMM + "mm";
    page.style.page = sheet.landscape ? "albumLandscape" : "albumPortrait";
    const img = document.createElement("img");
    const url = URL.createObjectURL(sheet.blob);
    printURLs.push(url);
    img.src = url;
    img.alt = "";
    page.append(img);
    return page;
  });
  byId("print-root").replaceChildren(...nodes);
  await Promise.all(nodes.map(page => page.firstChild.decode()));
}

async function preparePrint(sheets, name) {
  clearPrint();
  const mobile = Album.isAppleMobile();
  const tip = byId("print-note");
  const shareButton = byId("share-print");
  const saveButton = byId("save-print");
  byId("system-print").hidden = mobile;
  shareButton.hidden = true;
  saveButton.hidden = !mobile;
  tip.hidden = !mobile;
  if (mobile) {
    const single = sheets.length === 1;
    const file = single ? sheets[0].blob : await Album.pdfFromPages(sheets);
    preparedPrintFile = new File([file], name + (single ? ".jpg" : ".pdf"), { type: file.type });
    shareButton.hidden = !(navigator.share && navigator.canShare?.({ files: [preparedPrintFile] }));
    saveButton.querySelector("span").textContent = single ? "Сохранить JPG" : "Сохранить PDF";
    tip.textContent = shareButton.hidden
      ? "Открой сохранённый файл и выбери «Поделиться» → «Печать»."
      : "В системном меню выбери «Печать». Файл также можно сохранить.";
  } else {
    await prepareDesktopPrint(sheets);
  }
  byId("print-description").textContent = sheetLabel(sheets.length) + " · выбери Xiaomi и бумагу 4 × 6″.";
  byId("print-dialog").showModal();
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
      download(sheets[0].blob, name + ".jpg");
      notice("JPG готов. Его можно открыть и отправить на печать.");
    } else if (kind === "pdf") {
      download(await Album.pdfFromPages(sheets), name + ".pdf");
      notice("PDF готов к печати.");
    } else {
      await preparePrint(sheets, name);
    }
  });
}

async function markCards(cards, printed) {
  const updates = cards.map(card => ({ ...card, printed }));
  if (state.db) {
    await Album.writeStores(state.db, ["cards"], tx => {
      const store = tx.objectStore("cards");
      for (const card of updates) store.put(card);
    });
  }
  for (const card of cards) card.printed = printed;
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
    const settings = { ...state.settings, layout: byId("batch-layout").value };
    const pages = Album.makePages(cards.map(card => ({ ...card })), settings.layout);
    const sheets = await renderSheets(pages, settings);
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
  const revealed = card.revealed && exists && !!card.myMemory.trim();
  byId("reveal-memory").hidden = !!revealed;
  byId("reveal-memory").disabled = !exists || !card.myMemory.trim();
  byId("revealed").hidden = !revealed;
  byId("revealed-copy").textContent = revealed ? card.otherMemory : "";
  const link = revealed && Album.cleanLink(card.audioLink);
  const linkNode = byId("revealed-link");
  linkNode.hidden = !link;
  if (link) linkNode.href = link;
  else linkNode.removeAttribute("href");
  const desiredAudio = revealed ? card.audio : null;
  if (desiredAudio !== renderMemory.currentAudio) {
    setLiveAudio(desiredAudio);
    renderMemory.currentAudio = desiredAudio;
  }
  byId("remove-audio").hidden = !card.audio;
  byId("audio-name").textContent = card.audio ? card.audioName || "Аудиозапись прикреплена" : "";
  byId("export-gift").disabled = !exists;
}

function openMemory() {
  const card = current();
  if (!card) return;
  state.memory = card.id;
  byId("memory-card-name").textContent = titleFor(card);
  byId("memory-preview").src = thumb(card);
  byId("my-memory").value = card.myMemory;
  byId("other-memory").value = card.otherMemory;
  byId("memory-url").value = card.audioLink;
  byId("memory-details").open = false;
  byId("url-note").dataset.error = "false";
  byId("url-note").textContent = "QR появится в макетах с подписью. Открой доступ к записи получателю ссылки.";
  byId("record-audio").hidden = !(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined");
  renderMemory(card);
  byId("memory-dialog").showModal();
}

function updateMemory(values, render = true) {
  const card = memoryCard();
  if (!card) return;
  Object.assign(card, values);
  saveCard(card);
  if (render) renderMemory(card);
  renderEditor();
  queuePreview();
}

function updateMemoryLink() {
  const input = byId("memory-url");
  const url = Album.cleanLink(input.value);
  const valid = !!url || !input.value.trim();
  byId("url-note").dataset.error = String(!valid);
  byId("url-note").textContent = valid
    ? "QR появится в макетах с подписью. Открой доступ к записи получателю ссылки."
    : "Вставь действующую ссылку HTTPS не длиннее 360 знаков. На листе сохранена предыдущая ссылка.";
  if (valid && memoryCard()?.audioLink !== url) updateMemory({ audioLink: url });
}

async function recordAudio() {
  const button = byId("record-audio");
  if (state.recording) {
    state.recording.recorder.stop();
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
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    let size = 0;
    const finish = () => {
      if (recorder.state !== "inactive") recorder.stop();
    };
    const timer = setTimeout(finish, 120000);
    state.recording = { recorder, stream, timer };
    recorder.addEventListener("dataavailable", event => {
      chunks.push(event.data);
      size += event.data.size;
      if (size > Album.AUDIO_LIMIT) finish();
    });
    recorder.addEventListener("stop", () => {
      clearTimeout(timer);
      stream.getTracks().forEach(track => track.stop());
      if (state.recording?.recorder === recorder) state.recording = null;
      button.textContent = "Записать голос";
      const card = state.cards.find(other => other.id === cardId);
      if (!card || !size) return;
      if (size > Album.AUDIO_LIMIT) {
        notice("Запись больше 15 МБ. Попробуй записать короче.");
        return;
      }
      card.audio = new Blob(chunks, { type: recorder.mimeType || chunks[0].type || "audio/webm" });
      card.audioName = "Голосовая заметка";
      saveCard(card);
      if (state.memory === cardId) renderMemory(card);
      renderEditor();
    });
    recorder.addEventListener("error", () => {
      clearTimeout(timer);
      stream.getTracks().forEach(track => track.stop());
      if (state.recording?.recorder === recorder) state.recording = null;
      button.textContent = "Записать голос";
      notice("Не получилось записать звук.");
    });
    recorder.start(500);
    button.textContent = "Остановить запись";
  } catch {
    if (stream) stream.getTracks().forEach(track => track.stop());
    if (state.recording?.stream === stream) {
      clearTimeout(state.recording.timer);
      state.recording = null;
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
  for (const file of files) {
    try {
      const card = await Album.preparePhoto(file);
      cards.push(card);
    } catch {
      errors.push(file.name);
    }
  }
  if (cards.length) await addCards(cards);
  if (errors.length) {
    notice((cards.length ? "Добавлено: " + cardLabel(cards.length) + ". " : "") +
      "Не открылись " + errors.length + " фото. Попробуй JPEG или PNG.");
  } else if (cards.length) notice("Добавлено: " + cardLabel(cards.length) + ".");
}

async function deleteCards(cards) {
  if (!cards.length) return;
  if (state.db) {
    await Album.writeStores(state.db, ["cards"], tx => {
      const store = tx.objectStore("cards");
      for (const card of cards) store.delete(card.id);
    });
  }
  const ids = new Set(cards.map(card => card.id));
  state.cards = state.cards.filter(card => !ids.has(card.id));
  for (const id of ids) {
    const url = thumbURLs.get(id);
    if (url) URL.revokeObjectURL(url);
    thumbURLs.delete(id);
    imageCache.delete(id);
  }
  if (!inView().some(card => card.id === state.selected)) state.selected = inView()[0]?.id || null;
  state.partner = null;
  saveSettings();
  refresh();
}

document.querySelectorAll("[data-close]").forEach(button => {
  button.addEventListener("click", () => button.closest("dialog").close());
});
byId("open-help").onclick = () => byId("help-dialog").showModal();
const dragMode = byId("collage-drag-any");
const settingsStatus = byId("settings-status");
byId("open-settings").onclick = () => {
  dragMode.checked = state.settings.collageDragAny;
  settingsStatus.textContent = "";
  byId("settings-dialog").showModal();
};
dragMode.onchange = () => {
  state.settings.collageDragAny = dragMode.checked;
  settingsStatus.textContent = "";
  saveSettings();
};
byId("reset-settings").onclick = () => {
  state.settings.collageDragAny = DEFAULT_COLLAGE_DRAG_ANY;
  dragMode.checked = DEFAULT_COLLAGE_DRAG_ANY;
  settingsStatus.textContent = "Настройки сброшены.";
  saveSettings();
};
byId("open-files").onclick = () => {
  byId("delete-confirm").hidden = true;
  byId("files-dialog").showModal();
};

const photoInput = byId("photo-input");
for (const id of ["add-photos", "gallery-add"]) byId(id).onclick = () => photoInput.click();
photoInput.onchange = () => {
  const files = [...photoInput.files];
  photoInput.value = "";
  if (files.length) withBusy(byId("add-photos"), () => importImages(files));
};
gallery.ondragover = event => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  gallery.classList.add("is-dragging");
};
gallery.ondragleave = event => {
  if (!gallery.contains(event.relatedTarget)) gallery.classList.remove("is-dragging");
};
gallery.ondrop = event => {
  event.preventDefault();
  gallery.classList.remove("is-dragging");
  if (!byId("add-photos").disabled && event.dataTransfer.files.length) {
    withBusy(byId("add-photos"), () => importImages([...event.dataTransfer.files]));
  }
};

byId("tab-pending").onclick = () => changeFilter("pending");
byId("tab-printed").onclick = () => changeFilter("printed");
byId("clear-demo").onclick = () => withBusy(byId("clear-demo"), async () => {
  await deleteCards(state.cards.filter(card => card.demo));
  notice("Примеры убраны.");
});
byId("layout-options").onclick = event => {
  const option = event.target.closest("[data-layout]");
  if (!option) return;
  if (option.dataset.layout === "custom") collageEditor.open();
  else changeSettings({ layout: option.dataset.layout });
};
byId("orientation").onchange = event => changeSettings({ orientation: event.target.value });
byId("partner").onchange = event => {
  state.partner = event.target.value;
  queuePreview();
};
byId("fit").onchange = event => changeCard({ fit: event.target.value });
byId("rotate-photo").onclick = () => {
  const card = current();
  if (card) changeCard({ rotate: (card.rotate + 1) % 4, cropX: 0, cropY: 0 });
};
byId("zoom").oninput = event => {
  const card = current();
  if (!card) return;
  card.zoom = Number(event.target.value);
  byId("zoom-value").value = Math.round(card.zoom * 100) + "%";
  queuePreview();
};
byId("zoom").onchange = () => { if (current()) saveCard(current()); };
byId("caption").oninput = event => changeCard({ caption: event.target.value }, true);
byId("caption").onchange = renderGallery;
byId("photo-date").onchange = event => changeCard({ date: event.target.value });
byId("date-visible").onchange = event => changeCard({ showDate: event.target.checked });

preview.addEventListener("pointerdown", event => {
  const card = current();
  if (!card || state.settings.layout === "custom" || !previewGeometry?.primary ||
      !preview.classList.contains("pannable") || event.button !== 0) return;
  const bounds = preview.getBoundingClientRect();
  const { frame, overflowX, overflowY } = previewGeometry.primary;
  const scaleX = preview.width / bounds.width;
  const scaleY = preview.height / bounds.height;
  const x = (event.clientX - bounds.left) * scaleX;
  const y = (event.clientY - bounds.top) * scaleY;
  if (x < frame.x || x > frame.x + frame.width || y < frame.y || y > frame.y + frame.height) return;
  drag = { id: card.id, pointer: event.pointerId, x: event.clientX, y: event.clientY, scaleX, scaleY,
    cropX: card.cropX, cropY: card.cropY, overflowX, overflowY };
  preview.setPointerCapture(event.pointerId);
});
preview.addEventListener("pointermove", event => {
  const card = current();
  if (!drag || event.pointerId !== drag.pointer || card?.id !== drag.id) return;
  Object.assign(card, Album.cropAfterDrag(drag, event.clientX, event.clientY));
  queuePreview();
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  preview.addEventListener(type, event => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const card = state.cards.find(item => item.id === drag.id);
    if (card) saveCard(card);
    drag = null;
  });
}

for (const [id, kind] of [["export-jpg", "jpg"], ["export-pdf", "pdf"], ["print-one", "print"]]) {
  byId(id).onclick = event => runOne(kind, event.currentTarget);
}
byId("toggle-printed").onclick = event => {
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

byId("open-memory").onclick = openMemory;
byId("my-memory").oninput = event => updateMemory({ myMemory: event.target.value });
byId("other-memory").oninput = event => updateMemory({ otherMemory: event.target.value, revealed: false });
byId("memory-url").onchange = updateMemoryLink;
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
byId("remove-audio").onclick = () => updateMemory({ audio: null, audioName: "" });
byId("export-gift").onclick = event => {
  updateMemoryLink();
  const card = memoryCard();
  if (hasMemory(card)) withBusy(event.currentTarget, async () => {
    download(await Album.encodeArchive([{ ...card }], true), "Odin-kadr-dve-versii.albom.json");
    notice("Карточка готова. Её можно открыть через «Импортировать альбом или карточку».");
  });
};
byId("memory-dialog").addEventListener("close", () => {
  const recorder = state.recording?.recorder;
  if (recorder && recorder.state !== "inactive") recorder.stop();
  setLiveAudio(null);
  renderMemory.currentAudio = null;
  state.memory = null;
});

byId("export-backup").onclick = event => withBusy(event.currentTarget, async () => {
  const snapshot = state.cards.filter(card => !card.demo).map(card => ({ ...card }));
  if (!snapshot.length) { notice("Добавь свои фото, чтобы сохранить копию."); return; }
  download(await Album.encodeArchive(snapshot), "Fotoalbom-" + Album.localDate() + ".albom.json");
  notice("Копия альбома готова.");
});
byId("import-backup").onclick = () => byId("backup-input").click();
byId("backup-input").onchange = event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  withBusy(byId("import-backup"), async () => {
    const { cards, gift } = await Album.decodeArchive(file);
    const ids = new Set(state.cards.map(card => card.id));
    const added = cards.filter(card => !ids.has(card.id));
    if (!added.length) { notice("Эти кадры уже есть в альбоме."); return; }
    await addCards(added);
    byId("files-dialog").close();
    notice("Импортировано: " + cardLabel(added.length) + ".");
    if (gift) openMemory();
  });
};
byId("remove-photo").onclick = () => { byId("delete-confirm").hidden = false; };
byId("cancel-delete").onclick = () => { byId("delete-confirm").hidden = true; };
byId("delete-now").onclick = event => {
  const card = current();
  if (card) withBusy(event.currentTarget, async () => {
    await deleteCards([card]);
    byId("files-dialog").close();
    notice("Кадр убран из альбома.");
  });
};

function demoFile(name) {
  return globalThis.albumDemoAssets?.[name] || "./demo/" + name;
}

function seed() {
  const now = Date.now();
  return sampleText.map(([key, caption, date, cropY, otherMemory], index) => Album.makeCard({
    id: "demo-" + key, name: caption, caption, date, cropY, otherMemory,
    src: demoFile(key + ".jpg"), thumbSrc: demoFile(key + "-thumb.jpg"),
    width: 512, height: 1024, added: now - index, demo: true
  }));
}

async function start() {
  try {
    state.db = await Album.openDB();
    const [cards, hasSeed, last] = await Promise.all([
      Album.readStore(state.db, "cards"), Album.readStore(state.db, "settings", "seed"),
      Album.readStore(state.db, "settings", "editor")
    ]);
    state.cards = cards;
    if (!hasSeed && !cards.length) {
      state.cards = seed();
      await Album.writeStores(state.db, ["cards", "settings"], tx => {
        const store = tx.objectStore("cards");
        state.cards.forEach(card => store.put(card));
        tx.objectStore("settings").put(true, "seed");
      });
    }
    if (last) {
      if (["caption", "full", "pair", "custom"].includes(last.layout)) state.settings.layout = last.layout;
      state.settings.paper = Album.paperChoice(last.paper);
      state.settings.collage = last.collage ? Album.normalizeCollage(last.collage) : null;
      if (typeof last.collageDragAny === "boolean") state.settings.collageDragAny = last.collageDragAny;
      if (["auto", "portrait", "landscape"].includes(last.orientation)) state.settings.orientation = last.orientation;
      if (last.filter === "printed") state.filter = last.filter;
      state.selected = last.selected;
    }
  } catch (error) {
    console.error(error);
    state.db = null;
    if (!state.cards.length) state.cards = seed();
    storageProblem();
  }
  sortCards();
  if (!inView().some(card => card.id === state.selected)) state.selected = inView()[0]?.id || null;
  refresh();
  byId("add-photos").disabled = false;
  byId("gallery-add").disabled = false;
  byId("open-settings").disabled = false;
  AlbumRelease.mount({
    canReload: () => state.db && !state.storageFailed && !state.saving && !state.busy &&
      !state.recording && !state.recordingPending && !drag && !document.querySelector("dialog[open]")
  });
}

const mainPaper = CollageEditor.bindPalette(byId("palette"), paper => changeSettings({ paper }));
const collageEditor = CollageEditor.mount({
  getCards: () => state.cards,
  getSelection: () => state.selected,
  getSettings: () => state.settings,
  titleFor,
  loadImage: sourceImage,
  onApply: (collage, paper) => changeSettings({ layout: "custom", collage, paper }),
  onAddPhoto: async file => {
    const card = await Album.preparePhoto(file);
    await addCards([card]);
    return card;
  }
});

start();
