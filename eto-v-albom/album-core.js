"use strict";

const Album = (() => {
  const DPI = 300;
  const MM_PER_INCH = 25.4;
  const PAPER_MM = [100, 148];
  const PAPER_COLORS = { white: "#ffffff", cream: "#fff4e3", rose: "#f6e2de" };
  const HEX_COLOR = /^#[0-9a-f]{6}$/i;
  const AUDIO_LIMIT = 15 * 1024 * 1024;
  const ARCHIVE_LIMIT = 160 * 1024 * 1024;
  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
  const toPixels = mm => Math.round(mm * DPI / MM_PER_INCH);
  const toPt = mm => (mm * 72 / MM_PER_INCH).toFixed(5);
  const formatDate = (value, year = true) => validDate(value)
    ? new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}) })
      .format(new Date(value + "T12:00:00")).replace(/\s*г\.$/, "")
    : "";
  const countLabel = (n, forms) => {
    const count = Math.abs(n);
    const lastTwo = count % 100;
    const last = count % 10;
    const index = lastTwo >= 11 && lastTwo <= 14 ? 2 : last === 1 ? 0 : last >= 2 && last <= 4 ? 1 : 2;
    return n + " " + forms[index];
  };

  function localDate(date = new Date()) {
    if (!Number.isFinite(+date)) return "";
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
      .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, "0")).join("-");
  }

  function validDate(value) {
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && localDate(new Date(value + "T12:00:00")) === value;
  }

  function cleanTime(value) {
    return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : "";
  }

  function newId() {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, "0")).join("");
  }

  function cleanLink(value) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password && url.href.length <= 360) return url.href;
    } catch {}
    return "";
  }

  function makeCard(values = {}) {
    return {
      id: newId(), added: Date.now(), name: "Фото", date: localDate(), time: "", caption: "",
      image: null, thumbnail: null, width: 0, height: 0, demo: false, printed: false,
      rotate: 0, zoom: 1, cropX: 0, cropY: 0, fit: "cover", showDate: true,
      myMemory: "", otherMemory: "", audio: null, audioName: "", audioLink: "", revealed: false,
      ...values
    };
  }

  function isAppleMobile() {
    return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }

  function collageRows(columns, weights = columns.map(() => 1)) {
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let top = 0;
    return columns.flatMap((count, row) => {
      const height = weights[row] / total;
      const cells = Array.from({ length: count }, (_, column) => ({
        x: column / count, y: top, width: 1 / count, height
      }));
      top += height;
      return cells;
    });
  }

  const transposeCells = cells => cells.map(({ x, y, width, height }) => ({
    x: y, y: x, width: height, height: width
  }));

  const collageTemplates = [
    { id: "single", title: "Один кадр", cells: collageRows([1]) },
    { id: "two-rows", title: "Два фото", cells: collageRows([1, 1]) },
    { id: "two-columns", title: "Рядом", cells: collageRows([2]) },
    { id: "two-feature-top", title: "Главный сверху", cells: collageRows([1, 1], [2, 1]) },
    { id: "two-feature-left", title: "Главный слева", cells: transposeCells(collageRows([1, 1], [2, 1])) },
    { id: "three-rows", title: "Три ряда", cells: collageRows([1, 1, 1]) },
    { id: "three-columns", title: "Три колонки", cells: collageRows([3]) },
    { id: "three-feature-top", title: "Главный сверху", cells: collageRows([1, 2], [3, 2]) },
    { id: "three-feature-bottom", title: "Главный снизу", cells: collageRows([2, 1], [2, 3]) },
    { id: "three-feature-left", title: "Главный слева", cells: transposeCells(collageRows([1, 2], [3, 2])) },
    { id: "three-feature-right", title: "Главный справа", cells: transposeCells(collageRows([2, 1], [2, 3])) },
    { id: "four-grid", title: "Сетка 2 × 2", cells: collageRows([2, 2]) },
    { id: "four-rows", title: "Четыре ряда", cells: collageRows([1, 1, 1, 1]) },
    { id: "four-columns", title: "Четыре колонки", cells: collageRows([4]) },
    { id: "four-feature-top", title: "Большой и три", cells: collageRows([1, 3], [3, 2]) },
    { id: "four-feature-left", title: "Три справа", cells: transposeCells(collageRows([1, 3], [3, 2])) },
    { id: "five-two-three", title: "Два сверху", cells: collageRows([2, 3]) },
    { id: "five-three-two", title: "Три сверху", cells: collageRows([3, 2]) },
    { id: "five-feature", title: "Большой и четыре", cells: collageRows([1, 2, 2], [2, 1, 1]) },
    { id: "five-feature-left", title: "Главный слева", cells: transposeCells(collageRows([1, 2, 2], [2, 1, 1])) },
    { id: "six-two", title: "Сетка 2 × 3", cells: collageRows([2, 2, 2]) },
    { id: "six-three", title: "Сетка 3 × 2", cells: collageRows([3, 3]) },
    { id: "six-step", title: "Ступени", cells: collageRows([1, 2, 3]) },
    { id: "seven-two", title: "Три снизу", cells: collageRows([2, 2, 3]) },
    { id: "seven-three", title: "Три сверху", cells: collageRows([3, 2, 2]) },
    { id: "seven-feature", title: "Главный и шесть", cells: collageRows([1, 3, 3], [2, 1, 1]) },
    { id: "eight-two", title: "Сетка 2 × 4", cells: collageRows([2, 2, 2, 2]) },
    { id: "eight-four", title: "Сетка 4 × 2", cells: collageRows([4, 4]) },
    { id: "eight-mixed", title: "Два сверху", cells: collageRows([2, 3, 3]) },
    { id: "nine-grid", title: "Сетка 3 × 3", cells: collageRows([3, 3, 3]) },
    { id: "nine-step", title: "Ступени", cells: collageRows([2, 3, 4]) }
  ];

  function collageTemplate(id) {
    return collageTemplates.find(template => template.id === id) || collageTemplates[1];
  }

  function normalizeCollage(value) {
    const template = collageTemplate(value?.template).id;
    const orientation = ["auto", "portrait", "landscape"].includes(value?.orientation) ? value.orientation : "portrait";
    const slots = Array.isArray(value?.slots) ? Array.from(value.slots.slice(0, 9), slot => ({
      cardId: typeof slot?.cardId === "string" ? slot.cardId : "",
      fit: slot?.fit === "contain" ? "contain" : "cover",
      zoom: Number.isFinite(slot?.zoom) ? clamp(slot.zoom, 1, 2.5) : null,
      cropX: Number.isFinite(slot?.cropX) ? clamp(slot.cropX, -1, 1) : null,
      cropY: Number.isFinite(slot?.cropY) ? clamp(slot.cropY, -1, 1) : null,
      showCaption: slot?.showCaption !== false,
      caption: typeof slot?.caption === "string" ? slot.caption.slice(0, 120) : null,
      showDate: slot?.showDate === true,
      date: typeof slot?.date === "string" ? (validDate(slot.date) ? slot.date : "") : null,
      time: typeof slot?.time === "string" ? cleanTime(slot.time) : null
    })) : [];
    return { template, orientation, framed: value?.framed !== false, slots };
  }

  function paperChoice(value) {
    if (typeof value !== "string") return "cream";
    if (Object.hasOwn(PAPER_COLORS, value)) return value;
    return HEX_COLOR.test(value) ? value.toLowerCase() : "cream";
  }

  function paperColor(value) {
    const choice = paperChoice(value);
    return PAPER_COLORS[choice] || choice;
  }

  function captionColors(background) {
    const channels = [1, 3, 5].map(offset => parseInt(background.slice(offset, offset + 2), 16) / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    const light = .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
    const ink = light < .179 ? "#ffffff" : "#000000";
    return { color: ink, dateColor: ink };
  }

  function getPageSize(cards, settings) {
    const card = cards.find(Boolean);
    const orientation = settings.layout === "custom" ? settings.collage?.orientation : settings.orientation;
    const landscape = settings.layout !== "pair" && (orientation === "landscape" ||
      (orientation === "auto" && card && (card.rotate % 2 ? card.height > card.width : card.width > card.height)));
    const [widthMM, heightMM] = landscape ? [...PAPER_MM].reverse() : PAPER_MM;
    return { widthMM, heightMM, width: toPixels(widthMM), height: toPixels(heightMM), landscape: !!landscape };
  }

  function makePages(cards, layout) {
    const perPage = layout === "pair" ? 2 : 1;
    const pages = [];
    for (let i = 0; i < cards.length; i += perPage) pages.push(cards.slice(i, i + perPage));
    return pages;
  }

  function imageFrom(source) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const temporary = source instanceof Blob;
      const url = temporary ? URL.createObjectURL(source) : source;
      img.onload = () => {
        if (temporary) URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        if (temporary) URL.revokeObjectURL(url);
        reject(new Error("Браузер не открыл это фото. Попробуй сохранить его как JPEG или PNG."));
      };
      img.src = url;
    });
  }

  function jpegExifTimestamp(buffer) {
    const view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0) !== 0xffd8) return {};
    for (let offset = 2; offset + 12 < view.byteLength;) {
      const marker = view.getUint16(offset);
      if (marker === 0xffda || marker === 0xffd9 || marker >>> 8 !== 0xff) break;
      const length = view.getUint16(offset + 2);
      const end = offset + 2 + length;
      if (length < 2 || end > view.byteLength) break;
      if (marker === 0xffe1 && view.getUint32(offset + 4) === 0x45786966) {
        const bytes = new Uint8Array(buffer, offset + 4, length - 2);
        const text = new TextDecoder("latin1").decode(bytes);
        const match = text.match(/\b(\d{4}):(\d{2}):(\d{2}) (\d{2}:\d{2}):\d{2}\b/);
        const date = match?.slice(1, 4).join("-");
        if (validDate(date)) return { date, time: cleanTime(match[4]) };
      }
      offset = end;
    }
    return {};
  }

  function encodeJPEG(canvas, quality = 0.95) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob && blob.type === "image/jpeg") resolve(blob);
        else reject(new Error("Не удалось сохранить JPEG."));
      }, "image/jpeg", quality);
    });
  }

  async function withPrintDensity(jpeg) {
    const bytes = new Uint8Array(await jpeg.arrayBuffer());
    if (bytes[0] !== 255 || bytes[1] !== 216) throw new Error("Ожидался JPEG.");
    const isJFIF = bytes.length >= 20 && bytes[2] === 255 && bytes[3] === 224
      && String.fromCharCode(...bytes.subarray(6, 11)) === "JFIF\0";
    if (isJFIF) {
      bytes.set([1, DPI >>> 8, DPI & 255, DPI >>> 8, DPI & 255], 13);
      return new Blob([bytes], { type: "image/jpeg" });
    }
    const jfif = new Uint8Array([255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 1, DPI >>> 8, DPI & 255, DPI >>> 8, DPI & 255, 0, 0]);
    return new Blob([bytes.subarray(0, 2), jfif, bytes.subarray(2)], { type: "image/jpeg" });
  }

  async function preparePhoto(file) {
    const image = await imageFrom(file);
    const [originalWidth, originalHeight] = [image.naturalWidth, image.naturalHeight];
    if (!originalWidth || !originalHeight) throw new Error("У фото нет размера.");
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    const resized = async (maxSize, quality) => {
      const scale = Math.min(1, maxSize / Math.max(originalWidth, originalHeight));
      canvas.width = Math.max(1, Math.round(originalWidth * scale));
      canvas.height = Math.max(1, Math.round(originalHeight * scale));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return encodeJPEG(canvas, quality);
    };
    const normalized = await resized(3300, 0.94);
    const { width, height } = canvas;
    const thumbnail = await resized(180, 0.82);
    const exif = await file.slice(0, 192 * 1024).arrayBuffer();
    const { date = localDate(new Date(file.lastModified || Date.now())), time = "" } = jpegExifTimestamp(exif);
    return makeCard({
      image: normalized, thumbnail, width, height, date, time,
      name: file.name.replace(/\.[^.]+$/, "").slice(0, 100) || "Фото"
    });
  }

  function openDB(name = "eto-v-albom") {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("cards", { keyPath: "id" });
        db.createObjectStore("settings");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Альбом открыт в другой вкладке."));
    });
  }

  function readStore(db, storeName, key) {
    return new Promise((resolve, reject) => {
      const store = db.transaction(storeName).objectStore(storeName);
      const request = key === undefined ? store.getAll() : store.get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function writeStores(db, names, callback) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(names, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error("Сохранение отменено."));
      callback(transaction);
    });
  }

  function fitImage(card, image, frame) {
    const [width, height] = card.rotate % 2 ? [image.naturalHeight, image.naturalWidth]
      : [image.naturalWidth, image.naturalHeight];
    const fill = card.fit === "cover";
    const ratios = [frame.width / width, frame.height / height];
    const scale = fill ? Math.max(...ratios) * card.zoom : Math.min(...ratios);
    const drawnWidth = width * scale;
    const drawnHeight = height * scale;
    return {
      x: frame.x + (frame.width - drawnWidth) * (fill ? (1 + card.cropX) / 2 : 0.5),
      y: frame.y + (frame.height - drawnHeight) * (fill ? (1 + card.cropY) / 2 : 0.5),
      width: drawnWidth, height: drawnHeight,
      overflowX: Math.max(0, drawnWidth - frame.width), overflowY: Math.max(0, drawnHeight - frame.height)
    };
  }

  function cropAfterDrag(drag, clientX, clientY) {
    const { x, y, cropX, cropY, scaleX, scaleY, overflowX, overflowY } = drag;
    return {
      cropX: overflowX > 1 ? clamp(cropX - 2 * (clientX - x) * scaleX / overflowX, -1, 1) : cropX,
      cropY: overflowY > 1 ? clamp(cropY - 2 * (clientY - y) * scaleY / overflowY, -1, 1) : cropY
    };
  }

  function drawPhoto(context, image, card, frame, background = "#fffdf8") {
    const draw = fitImage(card, image, frame);
    context.save();
    context.beginPath();
    context.rect(frame.x, frame.y, frame.width, frame.height);
    context.clip();
    context.fillStyle = background;
    context.fillRect(frame.x, frame.y, frame.width, frame.height);
    context.translate(draw.x + draw.width / 2, draw.y + draw.height / 2);
    context.rotate(card.rotate * Math.PI / 2);
    const [width, height] = card.rotate % 2 ? [draw.height, draw.width] : [draw.width, draw.height];
    context.drawImage(image, -width / 2, -height / 2, width, height);
    context.restore();
    return { frame, ...draw };
  }

  function wrappedText(context, text, maxWidth) {
    const lines = [];
    for (const paragraph of text.split("\n")) {
      let line = "";
      for (const word of paragraph.trim().split(/\s+/)) {
        const joined = line ? line + " " + word : word;
        if (context.measureText(joined).width <= maxWidth) {
          line = joined;
          continue;
        }
        if (line) lines.push(line);
        line = "";
        for (const char of word) {
          if (line && context.measureText(line + char).width > maxWidth) {
            lines.push(line);
            line = "";
          }
          line += char;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  function drawQR(context, link, box) {
    const qr = qrcode(0, "M");
    qr.addData(link, "Byte");
    qr.make();
    const count = qr.getModuleCount();
    const scale = Math.floor(box.size / (count + 8));
    const width = (count + 8) * scale;
    const x = Math.round(box.x + (box.size - width) / 2);
    const y = Math.round(box.y + (box.size - width) / 2);
    context.fillStyle = "#fff";
    context.fillRect(x, y, width, width);
    context.fillStyle = "#141310";
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        if (qr.isDark(row, column)) context.fillRect(x + (column + 4) * scale, y + (row + 4) * scale, scale, scale);
      }
    }
  }

  const dateFontSize = font => Math.min(31, Math.round(font * .69));

  function drawCaption(context, card, box, {
    font, qrSize, maxLines, color = "#3f2d24", dateColor = "#6b5a4c",
    dateText = card.showDate ? formatDate(card.date) : ""
  }) {
    const cardLink = cleanLink(card.audioLink);
    const qrWidth = cardLink ? qrSize + 24 : 0;
    context.textBaseline = "top";
    context.fillStyle = color;
    const width = box.width - qrWidth;
    let lines = [];
    const caption = card.caption.trim();
    if (caption) {
      do {
        context.font = font + "px Georgia, serif";
        lines = wrappedText(context, caption, width);
        if (lines.length <= maxLines) break;
        font -= 2;
      } while (font >= 22);
      if (lines.length > maxLines) {
        lines = lines.slice(0, maxLines);
        let last = lines[maxLines - 1];
        while (last && context.measureText(last + "…").width > width) last = last.slice(0, -1);
        lines[maxLines - 1] = last + "…";
      }
    }
    const lineHeight = font * 1.15;
    lines.forEach((line, index) => context.fillText(line, box.x, box.y + index * lineHeight));
    if (dateText) {
      context.fillStyle = dateColor;
      context.font = dateFontSize(font) + "px sans-serif";
      context.fillText(dateText, box.x, box.y + lines.length * lineHeight + (lines.length ? 11 : 1), width);
    }
    if (cardLink) drawQR(context, cardLink, { x: box.x + box.width - qrSize, y: box.y - 12, size: qrSize });
  }

  function drawCollage(ctx, cards, images, config, size, background) {
    const { width, height } = size;
    const margin = config?.framed === false ? 0 : toPixels(4.5);
    const gutter = margin ? toPixels(2) / 2 : 0;
    const areaWidth = width - 2 * margin;
    const areaHeight = height - 2 * margin;
    const colors = captionColors(background);

    return collageTemplate(config?.template).cells.map((cell, index) => {
      const x = Math.round(margin + cell.x * areaWidth + (cell.x > .001 ? gutter : 0));
      const y = Math.round(margin + cell.y * areaHeight + (cell.y > .001 ? gutter : 0));
      const right = Math.round(margin + (cell.x + cell.width) * areaWidth - (cell.x + cell.width < .999 ? gutter : 0));
      const bottom = Math.round(margin + (cell.y + cell.height) * areaHeight - (cell.y + cell.height < .999 ? gutter : 0));
      const section = { x, y, width: right - x, height: bottom - y };
      const card = cards[index];
      const slot = config?.slots?.[index];
      const caption = slot?.showCaption === false ? "" : (slot?.caption ?? card?.caption ?? "").trim();
      const dateText = slot?.showDate ? [formatDate(slot.date ?? card?.date), cleanTime(slot.time ?? card?.time)]
        .filter(Boolean).join(" · ") : "";
      const font = Math.round(clamp(Math.min(section.width / 15, section.height / 8), 23, 43));
      const maxLines = section.height >= 365 ? 2 : 1;
      const inset = Math.round(clamp(section.width * .037, 14, 32));
      const textPadding = Math.round(font * .42);
      const captionHeight = caption ? font * 1.15 * maxLines : 0;
      const dateHeight = dateText ? dateFontSize(font) * 1.2 + (caption ? 11 : 1) : 0;
      const textHeight = caption || dateText ? Math.ceil(captionHeight + dateHeight + textPadding * 2) : 0;
      const imageHeight = section.height - textHeight;
      const photo = card && images[index] ? drawPhoto(ctx, images[index], {
        ...card,
        fit: slot?.fit ?? card.fit,
        zoom: slot?.zoom ?? card.zoom,
        cropX: slot?.cropX ?? card.cropX,
        cropY: slot?.cropY ?? card.cropY
      }, { ...section, height: imageHeight }, background) : null;
      if (caption || dateText) {
        drawCaption(ctx, { caption }, {
          x: x + inset, y: y + imageHeight + textPadding, width: section.width - 2 * inset
        }, { font, qrSize: 0, maxLines, dateText, ...colors });
      }
      return { ...section, photo };
    });
  }

  function drawPage(canvas, cards, images, settings) {
    const size = getPageSize(cards, settings);
    const { width, height, landscape } = size;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d", { alpha: false });
    const background = settings.layout === "full" ? "#fff" : paperColor(settings.paper);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = "high";

    if (settings.layout === "custom") {
      return { ...size, sections: drawCollage(ctx, cards, images, settings.collage, size, background) };
    }
    let primary;
    const pad = toPixels(5.7);
    const photoWidth = width - 2 * pad;
    const colors = HEX_COLOR.test(settings.paper) ? captionColors(background) : {};
    if (settings.layout === "full") {
      primary = drawPhoto(ctx, images[0], cards[0], { x: 0, y: 0, width, height });
    } else if (settings.layout === "pair") {
      const mid = Math.round(height / 2);
      const photoHeight = mid - pad * 2 - 145;
      cards.forEach((card, index) => {
        const top = pad + index * mid;
        const result = drawPhoto(ctx, images[index], card, { x: pad, y: top, width: photoWidth, height: photoHeight });
        if (index === 0) primary = result;
        drawCaption(ctx, card, { x: pad, y: top + photoHeight + 21, width: photoWidth }, { font: 36, qrSize: 173, maxLines: 2, ...colors });
      });
      if (cards.length === 2) {
        ctx.strokeStyle = "#a28b79";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([10, 10]);
        ctx.beginPath();
        ctx.moveTo(pad, mid);
        ctx.lineTo(width - pad, mid);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    } else {
      const photoHeight = Math.round(height * (landscape ? .715 : .79)) - pad;
      primary = drawPhoto(ctx, images[0], cards[0], { x: pad, y: pad, width: photoWidth, height: photoHeight });
      drawCaption(ctx, cards[0], { x: pad, y: pad + photoHeight + 37, width: photoWidth },
        { font: 51, qrSize: 208, maxLines: landscape ? 2 : 3, ...colors });
    }
    return { ...size, primary };
  }

  async function pdfFromPages(pages) {
    if (!pages.length) throw new Error("Выбери хотя бы один снимок.");
    const chunks = [];
    const offsets = [0];
    let offset = 0;
    const encoder = new TextEncoder();
    const add = value => {
      const data = typeof value === "string" ? encoder.encode(value) : value;
      chunks.push(data);
      offset += data.size ?? data.byteLength;
    };
    const object = (id, body) => {
      offsets[id] = offset;
      add(id + " 0 obj\n");
      body();
      add("\nendobj\n");
    };
    const stream = (header, payload) => {
      add(header + "/Length " + (payload.size ?? payload.byteLength) + " >>\nstream\n");
      add(payload);
      add("\nendstream");
    };
    add("%PDF-1.4\n");
    add(new Uint8Array([37, 226, 227, 207, 211, 10]));
    object(1, () => add("<< /Type /Catalog /Pages 2 0 R >>"));
    const children = pages.map((_, i) => (3 + i * 3) + " 0 R").join(" ");
    object(2, () => add("<< /Type /Pages /Kids [" + children + "] /Count " + pages.length + " >>"));
    pages.forEach((page, index) => {
      const id = 3 + index * 3;
      const width = toPt(page.widthMM);
      const height = toPt(page.heightMM);
      object(id, () => add("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + width + " " + height
        + "] /Resources << /XObject << /Photo " + (id + 2) + " 0 R >> >> /Contents " + (id + 1) + " 0 R >>"));
      object(id + 1, () => stream("<< ", encoder.encode("q\n" + width + " 0 0 " + height + " 0 0 cm\n/Photo Do\nQ\n")));
      object(id + 2, () => stream("<< /Type /XObject /Subtype /Image /Width " + page.width + " /Height " + page.height
        + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ", page.blob));
    });
    const startXref = offset;
    add("xref\n0 " + offsets.length + "\n0000000000 65535 f \n");
    offsets.slice(1).forEach(value => add(String(value).padStart(10, "0") + " 00000 n \n"));
    add("trailer\n<< /Size " + offsets.length + " /Root 1 0 R >>\nstartxref\n" + startXref + "\n%%EOF\n");
    return new Blob(chunks, { type: "application/pdf" });
  }

  function blobToData(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  function dataToBlob(data, typePattern, sizeLimit) {
    if (typeof data !== "string" || data.length > Math.ceil(sizeLimit * 4 / 3) + 120) {
      throw new Error("Медиафайл в альбоме слишком большой или повреждён.");
    }
    const match = /^data:([^;,]+)(?:;codecs=[^;,]+)?;base64,([A-Za-z0-9+/=]+)$/.exec(data);
    if (!match || !typePattern.test(match[1])) throw new Error("Неподдерживаемый формат внутри альбома.");
    const decoded = atob(match[2]);
    if (decoded.length > sizeLimit) throw new Error("Медиафайл в альбоме слишком большой.");
    const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
    return new Blob([bytes], { type: match[1] });
  }

  async function encodeArchive(cards, gift = false) {
    let totalSize = 0;
    const entries = [];
    for (const card of cards) {
      const image = card.image || await fetch(card.src).then(res => {
        if (!res.ok) throw new Error("Не удалось открыть кадр.");
        return res.blob();
      });
      totalSize += image.size + (card.thumbnail?.size ?? 0) + (card.audio?.size ?? 0);
      if (totalSize * 4 / 3 > ARCHIVE_LIMIT - 1024 * 1024) {
        throw new Error("Копия получается больше 160 МБ.");
      }
      const { src, demo, ...entry } = card;
      entries.push({
        ...entry,
        image: await blobToData(image),
        thumbnail: card.thumbnail ? await blobToData(card.thumbnail) : null,
        audio: card.audio ? await blobToData(card.audio) : null,
        ...(gift ? { id: newId(), myMemory: "", revealed: false, printed: false } : {})
      });
    }
    return new Blob([JSON.stringify({ format: "eto-v-albom", version: 1, gift, cards: entries })], { type: "application/json" });
  }

  async function decodeArchive(file) {
    if (file.size > ARCHIVE_LIMIT) throw new Error("Файл альбома больше 160 МБ.");
    const data = JSON.parse(await file.text());
    if (data?.format !== "eto-v-albom" || data.version !== 1 || !Array.isArray(data.cards) || !data.cards.length) {
      throw new Error("Это не карточка и не копия «Это в альбом».");
    }
    const cards = [];
    const ids = new Set();
    const str = (value, limit) => typeof value === "string" ? value.slice(0, limit) : "";
    const safeNumber = (value, lo, hi, fallback) => Number.isFinite(value) ? clamp(value, lo, hi) : fallback;
    const jpeg = /^image\/jpeg$/;
    for (const item of data.cards) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("В альбоме есть повреждённая карточка.");
      const image = dataToBlob(item.image, jpeg, 28 * 1024 * 1024);
      const decoded = await imageFrom(image);
      const id = typeof item.id === "string" && /^[\w-]{4,80}$/.test(item.id) ? item.id : newId();
      if (ids.has(id)) throw new Error("В файле повторяется одна и та же карточка.");
      ids.add(id);
      cards.push(makeCard({
        id, image, width: decoded.naturalWidth, height: decoded.naturalHeight,
        added: safeNumber(item.added, 0, 8640000000000000, Date.now()),
        thumbnail: item.thumbnail ? dataToBlob(item.thumbnail, jpeg, 1024 * 1024) : null,
        name: str(item.name, 100) || "Фото", date: validDate(item.date) ? item.date : "", time: cleanTime(item.time),
        caption: str(item.caption, 120), myMemory: str(item.myMemory, 1800), otherMemory: str(item.otherMemory, 1800),
        audio: item.audio ? dataToBlob(item.audio, /^(audio\/[\w.+-]+|video\/webm|application\/ogg)$/, AUDIO_LIMIT) : null,
        audioName: str(item.audioName, 100), audioLink: cleanLink(item.audioLink),
        revealed: item.revealed === true && !!str(item.myMemory, 1800).trim(), printed: item.printed === true, showDate: item.showDate !== false,
        rotate: Math.round(safeNumber(item.rotate, 0, 3, 0)), zoom: safeNumber(item.zoom, 1, 2.5, 1),
        cropX: safeNumber(item.cropX, -1, 1, 0), cropY: safeNumber(item.cropY, -1, 1, 0),
        fit: item.fit === "contain" ? "contain" : "cover"
      }));
    }
    return { cards, gift: data.gift === true };
  }

  return { AUDIO_LIMIT, clamp, localDate, validDate, formatDate, countLabel, newId, cleanLink, makeCard, preparePhoto, isAppleMobile,
    collageTemplates, collageTemplate, normalizeCollage, paperChoice, paperColor,
    getPageSize, makePages, imageFrom, encodeJPEG, withPrintDensity, openDB, readStore, writeStores, drawPage, cropAfterDrag,
    pdfFromPages, encodeArchive, decodeArchive };
})();
