"use strict";

const Album = (() => {
  const DPI = 300;
  const MM_PER_INCH = 25.4;
  const PAPER_MM = [100, 148];
  const PAPER_COLORS = { white: "#ffffff", cream: "#fff4e3", rose: "#f6e2de" };
  const captionStyle = value => ["hand", "marck", "bad", "classic", "sans", "ink"].includes(value) ? value : "legacy";
  const HEX_COLOR = /^#[0-9a-f]{6}$/i;
  const AUDIO_LIMIT = 15 * 1024 * 1024;
  const ARCHIVE_LIMIT = 160 * 1024 * 1024;
  const driveGiftHash = /^#v2\.([A-Za-z0-9_-]{10,100})\.([A-Za-z0-9_-]{43})(?:\.([A-Za-z0-9_-]{5,100}))?$/;
  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
  const toPixels = mm => Math.round(mm * DPI / MM_PER_INCH);
  const toPt = mm => (mm * 72 / MM_PER_INCH).toFixed(5);
  const dateFormats = [false, true].map(year => new Intl.DateTimeFormat("ru-RU", {
    day: "numeric", month: "long", ...(year ? { year: "numeric" } : {})
  }));
  const formatDate = (value, year = true) => validDate(value)
    ? dateFormats[year ? 1 : 0].format(new Date(value + "T12:00:00")).replace(/\s*г\.$/, "")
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

  function cleanGiftLink(value) {
    const link = cleanLink(value);
    if (!link) return "";
    const url = new URL(link);
    const valid = /^#v1\.(?:[ap]_)?[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/.test(url.hash) || driveGiftHash.test(url.hash);
    return url.pathname.endsWith("/gift.html") && valid ? link : "";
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

  function cleanAdjust(value) {
    const recipe = {};
    for (const key of ["brightness","contrast","saturation","warmth"]) {
      recipe[key] = Number.isFinite(value?.[key]) ? clamp(Math.round(value[key]),-100,100) : 0;
    }
    return Object.values(recipe).some(Boolean) ? recipe : null;
  }
  // Compact, device-independent paths, in a 1200 × 300 writing space.
  function cleanSignature(value) {
    if (!Array.isArray(value) || value.length>180) return null;
    const ink = [];
    let total = 0;
    for (const stroke of value) {
      if (!Array.isArray(stroke) || !stroke.length || stroke.length%2 || !stroke.every(Number.isFinite)) return null;
      total += stroke.length;
      if (total > 32000) return null;
      ink.push(stroke.map((v,i) => clamp(Math.round(v),0,i%2 ? 300 : 1200)));
    }
    return ink.length ? ink : null;
  }
  function drawInk(ctx, ink, area, color, fit = true) {
    if (!ink?.length || area.width < 1 || area.height < 1) return;
    let left = fit ? 1200 : 0, top = fit ? 300 : 0, right = fit ? 0 : 1200, bottom = fit ? 0 : 300;
    if (fit) for (const stroke of ink) for (let j=0;j<stroke.length;j+=2) {
      left = Math.min(left,stroke[j]); top = Math.min(top,stroke[j+1]);
      right = Math.max(right,stroke[j]); bottom = Math.max(bottom,stroke[j+1]);
    }
    const scale = Math.min(area.width / (right-left+(fit?26:0)),area.height/(bottom-top+(fit?26:0)),
      fit ? area.height/140 : Infinity);
    ctx.save();
    ctx.translate(area.x+area.width/2,area.y+area.height/2);
    ctx.scale(scale,scale);
    ctx.translate(-(left+right)/2,-(top+bottom)/2);
    ctx.strokeStyle=color;ctx.lineWidth=7;ctx.lineCap=ctx.lineJoin="round";
    for (const stroke of ink) {
      ctx.beginPath();ctx.moveTo(stroke[0],stroke[1]);
      for (let i=2;i+3<stroke.length;i+=2) {
        ctx.quadraticCurveTo(stroke[i],stroke[i+1],(stroke[i]+stroke[i+2])/2,(stroke[i+1]+stroke[i+3])/2);
      }
      ctx.lineTo(stroke.at(-2)+.01,stroke.at(-1));ctx.stroke();
    }
    ctx.restore();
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
    return { template, orientation, framed: value?.framed !== false, slots,
      ...(value?.lettering === true ? { lettering: true } : {}) };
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

  // A text sheet always has its JPEG as a fallback for older versions.
  const textSizes = [3, 4, 4.5, 5, 5.5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 40, 48, 56, 64, 72];
  const textLimits = { min: 1, max: 144, autoMin: 6, marginMax: 40 };
  const marginSides = ["left", "right", "top", "bottom"];
  function validTextSize(pt) {
    return Number.isFinite(pt) && pt >= textLimits.min && pt <= textLimits.max && Number.isInteger(pt * 10);
  }
  function cleanMargins(margins) {
    if (!marginSides.every(side => {
      const mm = margins?.[side];
      return Number.isFinite(mm) && mm >= 0 && mm <= textLimits.marginMax && Number.isInteger(mm * 2);
    })) return null;
    return Object.fromEntries(marginSides.map(side => [side, margins[side]]));
  }
  // Selections in a textarea use UTF-16 offsets. Keep a whole grapheme in one
  // style, even when an imported range starts inside an emoji or an accent.
  const runSegments = globalThis.Intl?.Segmenter && new Intl.Segmenter("ru", { granularity: "grapheme" });
  // Keep flags, accents, skin tones and joined emoji together in labels as
  // well as in the printed text, including browsers without Intl.Segmenter.
  const fallbackClusters = /\r\n|\p{Regional_Indicator}{2}|.[\p{Mark}\p{Emoji_Modifier}]*(?:\u200d.[\p{Mark}\p{Emoji_Modifier}]*)*/gsu;
  const runFlags = ["bold", "italic", "underline", "heading"];
  const runKeys = [...runFlags, "color", "highlight"];
  function graphemeCuts(text) {
    const offsets = [0];
    // WebKit's containing() can report the preceding letter as part of an
    // emoji at a surrogate boundary. The segment iterator is consistent.
    if (runSegments) {
      for (const part of runSegments.segment(text)) offsets.push(part.index + part.segment.length);
    } else {
      // Preserve common accents, flags, skin tones and joined emoji on older devices.
      for (const match of text.matchAll(fallbackClusters)) offsets.push(match.index + match[0].length);
    }
    return offsets;
  }
  function shorten(value, max) {
    if (value.length <= max) return value;
    const clusters = runSegments ? runSegments.segment(value) : value.matchAll(fallbackClusters);
    for (const unit of clusters) {
      if (max-- > 0) continue;
      const chunk = value.slice(0,unit.index);
      const fullWords = chunk.replace(/\s+\S*$/u,"");
      const end = /\s/u.test(value[unit.index]) || fullWords.length < chunk.length*.55 ? chunk : fullWords;
      return end.trimEnd().replace(/[.,:!?…–—-]+$/u,"") + "…";
    }
    return value;
  }
  function cleanRuns(runs, text) {
    if (!Array.isArray(runs) || !runs.length || typeof text !== "string" || !text) return [];
    // A plain Russian/Latin letter has no internal boundaries to repair.
    const cuts = /[^\t\n\u0020-\u024f\u0400-\u0482\u048a-\u052f\u2000-\u200a\u2010-\u2029]/.test(text) ? graphemeCuts(text) : null;
    const snap = (index, right) => {
      if (index <= 0) return 0;
      if (index >= text.length) return text.length;
      if (!cuts) return index;
      let lo = 0, hi = cuts.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (cuts[mid] <= index) lo = mid;
        else hi = mid;
      }
      return cuts[lo] === index || !right ? cuts[lo] : cuts[hi];
    };
    const edges = [];
    for (const run of runs.slice(0, 1000)) {
      if (!Number.isInteger(run?.start) || !Number.isInteger(run.end) || run.start >= run.end) continue;
      const start = snap(run.start, false), end = snap(run.end, true);
      if (start >= end) continue;
      const style = {};
      for (const key of runFlags) if (run[key] === true) style[key] = true;
      for (const key of ["color", "highlight"]) {
        if (typeof run[key] === "string" && HEX_COLOR.test(run[key])) style[key] = run[key].toLowerCase();
      }
      if (Object.keys(style).length) edges.push({ at:start, style, add:true }, { at:end, style });
    }
    // Combine overlapping marks, then coalesce adjacent identical spans.
    edges.sort((a,b) => a.at - b.at);
    const active = new Set(), result = [];
    let start = 0;
    for (const { at:end, style, add } of edges) {
      if (end > start && active.size) {
        const marks = active.size === 1 ? active.values().next().value : {};
        if (active.size > 1) for (const item of active) Object.assign(marks, item);
        const prev = result.at(-1);
        if (prev?.end === start && runKeys.every(k => prev[k] === marks[k])) prev.end = end;
        else if (result.length < 1000) {
          const span = { start, end };
          // Keep property order stable for comparisons after a draft reload.
          for (const key of runKeys) if (marks[key] !== undefined) span[key] = marks[key];
          result.push(span);
        }
        else break;
      }
      if (add) active.add(style);
      else active.delete(style);
      start = end;
    }
    return result;
  }
  function sheetStep(value, min, max, scale) {
    if (!Number.isFinite(value)) return 0;
    const n = Math.round(value * scale) / scale;
    return n >= min && n <= max && Math.abs(n - value) < 1e-8 ? n : 0;
  }
  function cleanTextSheet(value) {
    if (typeof value?.text !== "string" || value.text.length > 10000 || !value.text.trim()) return null;
    const margins = cleanMargins(value.margins);
    const text = value.text.replace(/\r\n?/g, "\n");
    const runs = cleanRuns(value.runs, value.text);
    if (runs.length && text.length !== value.text.length) {
      // Removing CR from CRLF also moves every following selection offset.
      const offsets = new Uint16Array(value.text.length + 1);
      for (let i = 0; i < value.text.length; i++) {
        offsets[i+1] = offsets[i] + (value.text[i] === "\n" && value.text[i-1] === "\r" ? 0 : 1);
      }
      for (const run of runs) { run.start = offsets[run.start]; run.end = offsets[run.end]; }
    }
    const leading = sheetStep(value.leading, 1, 2.5, 20);
    const indent = sheetStep(value.indent, 0, 15, 2);
    const paragraph = sheetStep(value.paragraph, 0, 12, 2);
    return {
      text,
      font: ["hand", "marck", "bad", "classic"].includes(value.font) ? value.font : "sans",
      size: validTextSize(value.size) ? value.size : 0,
      ...(margins ? { margins } : {}),
      ...(runs.length ? { runs } : {}),
      ...(leading ? { leading } : {}),
      ...(indent ? { indent } : {}),
      ...(paragraph ? { paragraph } : {}),
      align: ["left", "right", "justify"].includes(value.align) ? value.align : "center",
      valign: ["top", "bottom"].includes(value.valign) ? value.valign : "middle",
      orientation: value.orientation === "landscape" ? "landscape" : "portrait",
      ...(value.framed === true ? { framed: true } : {}),
      paper: paperChoice(value.paper ?? "white")
    };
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

  // Read only the TIFF date tags. A photo editor often writes its own date
  // before the camera's DateTimeOriginal. Keep the camera's local wall time.
  function cameraTimestamp(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    const length = bytes.length;
    const starts = (at, signature) => at >= 0 && at + signature.length <= length &&
      signature.every((byte, index) => bytes[at + index] === byte);

    function readTIFF(start, end) {
      if (start + 8 > end) return null;
      const little = starts(start, [73, 73, 42, 0]);
      if (!little && !starts(start, [77, 77, 0, 42])) return null;
      const short = index => view.getUint16(index, little);
      const long = index => view.getUint32(index, little);
      const field = (offset, tag) => {
        if (offset < 8 || start + offset + 2 > end) return 0;
        const count = short(start + offset);
        if (count > 1024 || start + offset + 2 + count * 12 > end) return 0;
        for (let i = 0; i < count; i++) {
          const entry = start + offset + 2 + i * 12;
          if (short(entry) === tag) return entry;
        }
        return 0;
      };
      const dateAt = entry => {
        if (!entry || short(entry + 2) !== 2 || long(entry + 4) < 19) return null;
        const index = start + long(entry + 8);
        if (index + 19 > end) return null;
        const stamp = String.fromCharCode(...bytes.subarray(index, index + 19));
        const parts = stamp.match(/^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d):\d\d$/);
        const date = parts?.slice(1, 4).join("-");
        return validDate(date) ? { date, time: cleanTime(parts[4]) } : null;
      };
      const first = long(start + 4);
      const pointer = field(first, 0x8769);
      const exif = pointer && short(pointer + 2) === 4 ? long(pointer + 8) : 0;
      return dateAt(field(exif, 0x9003)) || dateAt(field(first, 0x9003)) ||
        dateAt(field(exif, 0x9004)) || dateAt(field(first, 0x0132));
    }

    const signature = [69, 120, 105, 102, 0, 0];
    if (starts(0, [255, 216])) {
      for (let offset = 2; offset + 4 <= length;) {
        const marker = view.getUint16(offset);
        if (marker === 0xffda || marker === 0xffd9 || marker >>> 8 !== 0xff) break;
        const size = view.getUint16(offset + 2);
        const end = offset + 2 + size;
        if (size < 2 || end > length) break;
        if (marker === 0xffe1 && starts(offset + 4, signature)) {
          const stamp = readTIFF(offset + 10, end);
          if (stamp) return stamp;
        }
        offset = end;
      }
    } else if (starts(4, [102, 116, 121, 112])) {
      // Some iPhone HEIF files expose an Exif header in the leading metadata.
      for (let i = 0; i < length - 14; i++) {
        if (bytes[i] !== 69 || !starts(i, signature)) continue;
        const stamp = readTIFF(i + 6, length);
        if (stamp) return stamp;
      }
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
    const thumbnail = await resized(280, 0.86);
    canvas.width = canvas.height = 1;
    const exif = await file.slice(0, 192 * 1024).arrayBuffer();
    const { date = localDate(new Date(file.lastModified || Date.now())), time = "" } = cameraTimestamp(exif);
    return makeCard({
      image: normalized, thumbnail, width, height, date, time,
      name: file.name.replace(/\.[^.]+$/, "").slice(0, 100) || "Фото", captionStyle: "hand"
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
      const request = key === undefined || key instanceof IDBKeyRange ? store.getAll(key) : store.get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function writeStores(db, names, callback, options = {}) {
    return new Promise((resolve, reject) => {
      // Advance a small marker in the same transaction as each edit. During
      // cloud sync, test the marker under the database write lock before
      // installing a revision prepared while another tab may have edited it.
      const stores = options.probe || names.includes("settings") ? names : [...names, "settings"];
      const transaction = db.transaction(stores, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onerror = event => reject(event.target.error || transaction.error || new Error("Не удалось записать данные альбома."));
      transaction.onabort = () => reject(transaction.error || new Error("Сохранение отменено."));
      const rows = options.readRows;
      let changed = false;
      const readRow = index => {
        const store = transaction.objectStore(rows.store);
        const request = rows.keysOnly ? store.getKey(rows.keys[index]) : store.get(rows.keys[index]);
        request.onsuccess = () => apply(request.result, index);
      };
      const apply = (current, index = 0) => {
        try {
          if (callback(transaction, current, index) !== false) changed = true;
          // Keep a batch atomic without holding a second copy of every
          // photo in JS. Advance only after the previous row was written.
          if (rows && index + 1 < rows.keys.length) return readRow(index + 1);
          if (!options.probe && (!options.skipUnchanged || changed)) transaction.objectStore("settings").put(newId(), "revision");
          transaction.commit?.();
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      };
      // Reading inside the same write transaction keeps a competing tab
      // from changing or deleting the card between the read and the put.
      const prepare = () => {
        if (rows?.keys.length) return readRow(0);
        if ("readSetting" in options) {
          const request = transaction.objectStore("settings").get(options.readSetting);
          request.onsuccess = () => apply(request.result);
          return;
        }
        if (!("readCard" in options)) return apply();
        const request = transaction.objectStore("cards").get(options.readCard);
        request.onsuccess = () => apply(request.result);
      };
      if ("expected" in options) {
        const read = transaction.objectStore("settings").get("revision");
        read.onsuccess = () => {
          if (read.result === options.expected) return prepare();
          transaction.abort();
          reject(new Error("В другой вкладке изменился альбом. Перезагрузи страницу и сравни копии заново."));
        };
      } else {
        prepare();
      }
    });
  }

  // WebKit sometimes accepts ordinary IndexedDB values but rejects Blob storage
  // in temporary browsing sessions. Probe once, without retaining a test record.
  async function supportsBlobs(db) {
    try {
      await writeStores(db, ["settings"], tx => {
        const store = tx.objectStore("settings");
        store.put(new Blob(["1"]), "media-probe");
        store.delete("media-probe");
      }, {probe:true});
      return true;
    } catch {
      return false;
    }
  }

  const mediaKeys = ["image", "thumbnail", "audio"];
  const cachedBytes = new WeakMap();
  const packedMedia = new WeakMap();

  function packedIfReady(card) {
    const record = { ...card };
    for (const key of mediaKeys) {
      const blob = card[key];
      if (!(blob instanceof Blob)) continue;
      if (!packedMedia.has(blob)) return null;
      record[key] = packedMedia.get(blob);
    }
    return record;
  }

  async function packMedia(card) {
    const packed = { ...card };
    for (const key of mediaKeys) {
      const blob = card[key];
      if (!(blob instanceof Blob)) continue;
      if (packedMedia.has(blob)) {
        packed[key] = packedMedia.get(blob);
        continue;
      }
      if (!cachedBytes.has(blob)) cachedBytes.set(blob, blob.arrayBuffer());
      packed[key] = { bytes: await cachedBytes.get(blob), type: blob.type };
      packedMedia.set(blob, packed[key]);
      cachedBytes.delete(blob);
    }
    return packed;
  }

  function unpackMedia(card) {
    for (const key of mediaKeys) {
      const media = card[key];
      if (media?.bytes instanceof ArrayBuffer) {
        card[key] = new Blob([media.bytes], { type: media.type });
        packedMedia.set(card[key], media);
      }
    }
    return card;
  }

  function fitImage(card, image, frame) {
    const [width, height] = card.rotate % 2 ? [image.naturalHeight, image.naturalWidth]
      : [image.naturalWidth, image.naturalHeight];
    // Old collages can still specify a crop for an entire sheet of type.
    const fill = !card.textSheet && card.fit === "cover";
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

  // Use the same anchor for the main print and for any section of a collage.
  function gestureCenter(points, canvas, bounds) {
    const [a, b] = points.values();
    return {
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      x: ((a.x + b.x) / 2 - bounds.left) * canvas.width / bounds.width,
      y: ((a.y + b.y) / 2 - bounds.top) * canvas.height / bounds.height
    };
  }

  function beginPinch(photo, points, canvas) {
    const bounds = canvas.getBoundingClientRect();
    const center = gestureCenter(points, canvas, bounds);
    return { bounds, canvas, photo, distance: center.distance,
      anchorX: (center.x - photo.x) / photo.width, anchorY: (center.y - photo.y) / photo.height };
  }

  function cropAfterPinch({ bounds, canvas, photo, distance, anchorX, anchorY }, points) {
    const center = gestureCenter(points, canvas, bounds);
    const zoom = clamp(Math.round(100 * photo.zoom * center.distance / distance) / 100, 1, 2.5);
    const width = photo.width * zoom / photo.zoom;
    const height = photo.height * zoom / photo.zoom;
    const frame = photo.frame;
    return {
      zoom,
      cropX: width - frame.width > 1 ? clamp(2 * (frame.x - center.x + anchorX * width) / (width - frame.width) - 1, -1, 1) : 0,
      cropY: height - frame.height > 1 ? clamp(2 * (frame.y - center.y + anchorY * height) / (height - frame.height) - 1, -1, 1) : 0
    };
  }

  function drawPhoto(context, image, card, frame, background = "#fffdf8", overlayQR = false) {
    let draw = fitImage(card, image, frame);
    const qr = card.textSheet && overlayQR && giftQRBox(card, frame);
    if (qr && draw.x + draw.width > qr.x && draw.y + draw.height > qr.y) {
      // Leave the QR and its quiet zone intact. Prefer the larger readable sheet.
      const above = fitImage(card, image, { ...frame, height: Math.max(1, qr.y - frame.y - 1) });
      const left = fitImage(card, image, { ...frame, width: Math.max(1, qr.x - frame.x - 1) });
      draw = above.width >= left.width ? above : left;
    }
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
    // Measured at the actual crop, independent of the printer's output resolution.
    const sourceWidth = card.rotate % 2 ? image.naturalHeight : image.naturalWidth;
    return { frame, ...draw, zoom: !card.textSheet && card.fit === "cover" ? card.zoom : 1, ppi: Math.round(DPI * sourceWidth / draw.width) };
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

  // Reuse the module grid during zooming and dragging. The cache fits a full collage.
  const qrGrids = new Map();
  function qrGrid(link) {
    if (qrGrids.has(link)) return qrGrids.get(link);
    const qr = qrcode(0, "M");
    qr.addData(link, "Byte");
    qr.make();
    const count = qr.getModuleCount();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = count + 8;
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#141310";
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        if (qr.isDark(row, column)) context.fillRect(column + 4, row + 4, 1, 1);
      }
    }
    if (qrGrids.size >= 12) qrGrids.delete(qrGrids.keys().next().value);
    qrGrids.set(link, canvas);
    return canvas;
  }

  function drawQR(context, link, box) {
    const grid = qrGrid(link);
    const width = grid.width * Math.floor(box.size / grid.width);
    const x = Math.round(box.x + (box.size - width) / 2);
    const y = Math.round(box.y + (box.size - width) / 2);
    context.save();
    context.imageSmoothingEnabled = false;
    context.drawImage(grid, x, y, width, width);
    context.restore();
  }

  function giftQRBox(card, frame) {
    const link = cleanGiftLink(card?.giftLink) || cleanLink(card?.audioLink);
    if (!link) return;
    const margin = Math.min(toPixels(3.5), Math.round(Math.min(frame.width, frame.height) * .065));
    const size = Math.min(228, frame.width - 2 * margin, frame.height - 2 * margin);
    return {
      x: frame.x + frame.width - margin - size,
      y: frame.y + frame.height - margin - size,
      size, link
    };
  }

  function drawGiftQR(context, card, frame) {
    const box = giftQRBox(card, frame);
    if (box) drawQR(context, box.link, box);
  }

  const dateFontSize = font => Math.min(31, Math.round(font * .69));

  function drawCaption(context, card, box, {
    font, qrSize, maxLines, color = "#3f2d24", dateColor = "#6b5a4c",
    dateText = card.showDate ? formatDate(card.date) : ""
  }) {
    const cardLink = cleanGiftLink(card.giftLink) || cleanLink(card.audioLink);
    const qrWidth = cardLink ? qrSize + 24 : 0;
    context.textBaseline = "top";
    context.fillStyle = color;
    const width = box.width - qrWidth;
    let lines = [];
    let clipped = false;
    const caption = card.caption.trim();
    if (caption) {
      do {
        context.font = font + "px Georgia, serif";
        lines = wrappedText(context, caption, width);
        if (lines.length <= maxLines) break;
        font -= 2;
      } while (font >= 22);
      if (lines.length > maxLines) {
        clipped = true;
        lines = lines.slice(0, maxLines);
        const last = Array.from(lines[maxLines - 1]);
        while (last.length && context.measureText(last.join("") + "…").width > width) last.pop();
        lines[maxLines - 1] = last.join("") + "…";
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
    return clipped;
  }

  function collageSections(config, size) {
    const { width, height } = size;
    const margin = config?.framed === false ? 0 : toPixels(4.5);
    const gutter = margin ? toPixels(2) / 2 : 0;
    const areaWidth = width - 2 * margin;
    const areaHeight = height - 2 * margin;

    return collageTemplate(config?.template).cells.map(cell => {
      const x = Math.round(margin + cell.x * areaWidth + (cell.x > .001 ? gutter : 0));
      const y = Math.round(margin + cell.y * areaHeight + (cell.y > .001 ? gutter : 0));
      const right = Math.round(margin + (cell.x + cell.width) * areaWidth - (cell.x + cell.width < .999 ? gutter : 0));
      const bottom = Math.round(margin + (cell.y + cell.height) * areaHeight - (cell.y + cell.height < .999 ? gutter : 0));
      return { x, y, width: right - x, height: bottom - y };
    });
  }

  function sectionText(slot, card) {
    const signature = slot?.showCaption !== false && slot?.caption == null && card?.captionStyle === "ink" && card.signature?.length ? card.signature : null;
    const caption = signature ? " " : slot?.showCaption === false ? "" : (slot?.caption ?? card?.caption ?? "").trim();
    const dateText = slot?.showDate ? [formatDate(slot.date ?? card?.date), cleanTime(slot.time ?? card?.time)]
      .filter(Boolean).join(" · ") : "";
    return { caption, dateText, signature };
  }

  // The layout picker and the print renderer measure exactly the same photo area.
  function sectionMetrics(section, { caption, dateText }, lettering) {
    const font = Math.round(clamp(Math.min(section.width / 15, section.height / 8), 23, 43));
    const maxLines = section.height >= 365 ? 2 : 1;
    const inset = Math.round(clamp(section.width * .037, 14, 32));
    const textPadding = Math.round(font * .42);
    const captionHeight = caption ? font * 1.15 * maxLines : 0;
    const dateHeight = dateText ? dateFontSize(font) * 1.2 + (caption ? 11 : 1) : 0;
    const textHeight = !caption && !dateText ? 0 : lettering
      ? Math.round(Math.min(section.height * .32, (caption ? font * 1.81 : 0) + (dateText ? font * .91 : 0) + font * .54))
      : Math.ceil(captionHeight + dateHeight + textPadding * 2);
    const imageHeight = section.height - textHeight;
    const frame = { ...section, height: imageHeight };
    return { font, maxLines, inset, textPadding, textHeight, imageHeight, frame };
  }

  // Find the best assignment without trying all 9! orders. Each mask remembers
  // which photos occupy the first cells. There are at most 512 masks.
  function matchSections(scores) {
    const total = 1 << scores.length;
    const best = new Int32Array(total).fill(-1);
    const last = new Uint8Array(total);
    const length = new Uint8Array(total);
    best[0] = 0;
    for (let mask = 1; mask < total; mask++) {
      const index = length[mask & (mask - 1)];
      length[mask] = index + 1;
      for (let bits = mask; bits; bits &= bits - 1) {
        const bit = bits & -bits;
        const source = 31 - Math.clz32(bit);
        // A tie keeps existing positions, including intentionally blank cells.
        const score = best[mask ^ bit] + scores[index][source] * 10 + Number(index === source);
        if (score > best[mask]) {
          best[mask] = score;
          last[mask] = source;
        }
      }
    }
    const order = [];
    for (let mask = total - 1; mask; mask ^= 1 << last[mask]) order.unshift(last[mask]);
    return { order, score: best[total - 1] };
  }

  function suggestCollage(config, cards) {
    const current = getPageSize(cards, { layout: "custom", collage: config });
    const texts = cards.map((card, i) => sectionText(config.slots[i], card));
    let best;
    for (const orientation of ["portrait", "landscape"]) {
      const size = getPageSize(cards, { orientation });
      for (const item of collageTemplates) {
        if (item.cells.length !== cards.length) continue;
        const sections = collageSections({ ...config, template: item.id }, size);
        const scores = sections.map(section => cards.map((card, i) => {
          if (!card?.width || !card.height) return 0;
          const slot = config.slots[i];
          const { frame } = sectionMetrics(section, texts[i], config.lettering);
          const aspect = card.rotate % 2 ? card.height / card.width : card.width / card.height;
          const ratio = aspect * frame.height / frame.width;
          // Visible fraction for a crop, or filled fraction for a contained photo.
          const zoom = slot.fit === "contain" ? 1 : slot.zoom ?? card.zoom ?? 1;
          return Math.round(1000 * Math.min(ratio, 1 / ratio) / (zoom * zoom));
        }));
        const { order, score } = matchSections(scores);
        const rank = score * 4 + 2 * Number(current.landscape === size.landscape) + Number(config.template === item.id);
        if (!best || rank > best.rank) best = { template: item.id, orientation, order, rank };
      }
    }
    return best;
  }

  function drawCollagePhoto(ctx, image, card, slot, frame, background) {
    if (!card || !image) return null;
    const photo = drawPhoto(ctx, image, {
      ...card,
      fit: slot?.fit ?? card.fit,
      zoom: slot?.zoom ?? card.zoom,
      cropX: slot?.cropX ?? card.cropX,
      cropY: slot?.cropY ?? card.cropY
    }, frame, card.textSheet ? paperColor(card.textSheet.paper) : background, true);
    drawGiftQR(ctx, card, frame);
    return photo;
  }

  function drawCollage(ctx, cards, images, config, size, background) {
    const colors = captionColors(background);
    const lettering = config?.lettering === true;
    return collageSections(config, size).map((section, index) => {
      const { x, y } = section;
      const card = cards[index];
      const slot = config?.slots?.[index];
      const text = sectionText(slot, card);
      const { caption, dateText } = text;
      const { font, maxLines, inset, textPadding, textHeight, imageHeight, frame } = sectionMetrics(section, text, lettering);
      const photo = drawCollagePhoto(ctx, images[index], card, slot, frame, background);
      let clipped = false;
      if (textHeight && (lettering || text.signature)) {
        clipped = drawInscription(ctx, { caption, captionStyle: card?.captionStyle || "hand", signature:text.signature }, {
          x: x + inset, y: y + imageHeight, width: section.width - 2 * inset, height: textHeight
        }, background, { dateText, font });
      } else if (caption || dateText) {
        clipped = drawCaption(ctx, { caption }, {
          x: x + inset, y: y + imageHeight + textPadding, width: section.width - 2 * inset
        }, { font, qrSize: 0, maxLines, dateText, ...colors });
      }
      return { ...section, photo, clipped };
    });
  }

  // Old sheets keep their layout until a type style is chosen explicitly.
  // All sizes are in print pixels. The browser only scales the finished canvas.
  function drawInscription(ctx, card, area, background, section = null) {
    const style = captionStyle(card.captionStyle);
    const link = cleanGiftLink(card.giftLink) || cleanLink(card.audioLink);
    const qrSize = link ? Math.min(232, area.height - 12) : 0;
    const room = area.width - (link ? qrSize + 32 : 0);
    const date = section ? section.dateText : card.showDate && formatDate(card.date);
    const dateSize = section ? Math.round(clamp(section.font * .64, 17, area.height * .3)) : 34;
    const dateSpace = date ? Math.round(dateSize * 1.41) : 0;
    const maxHeight = area.height - dateSpace - (section ? 8 : 19);
    const signature = style === "ink" && card.signature?.length ? card.signature : null;
    const caption = signature ? "" : card.caption.trim();
    const hand = style === "hand";
    const family = hand ? 'Caveat, cursive' : style === "classic" ? 'Literata, Georgia, serif' :
      style === "marck" ? '"Marck Script", cursive' : style === "bad" ? '"Bad Script", cursive' : 'Manrope, sans-serif';
    const ink = captionColors(background).color === "#ffffff" ? "#fff" :
      Object.values(PAPER_COLORS).includes(background) ? "#302a25" : "#000";
    let size = section ? Math.round(section.font * (hand ? 1.52 : 1.02)) : hand ? 92 : 61;
    const minSize = section ? 22 : 28;
    let lines = [];
    let step = 0;
    let clipped = false;
    ctx.save();
    if (caption) {
      for (; size >= minSize; size -= 3) {
        ctx.font = (hand ? "530 " : ["marck","bad"].includes(style) ? "400 " : "550 ") + size + "px " + family;
        step = Math.ceil(size * (hand ? 1.09 : style === "bad" ? 1.66 : 1.31));
        lines = wrappedText(ctx, caption, room - 15);
        if (step * lines.length <= maxHeight) break;
      }
      const maxLines = Math.max(1, Math.floor(maxHeight / step));
      if (lines.length > maxLines) {
        clipped = true;
        lines = lines.slice(0, maxLines);
        const last = Array.from(lines.pop());
        while (last.length && ctx.measureText(last.join("") + "…").width > room - 15) last.pop();
        lines.push(last.join("") + "…");
      }
    }
    const center = area.x + room / 2;
    let y = area.y + (area.height - (lines.length * step + dateSpace)) / 2;
    if (signature) {
      drawInk(ctx,signature,{x:area.x+6,y:area.y+7,width:room-12,height:maxHeight-7},ink);
      y = area.y + area.height - dateSpace - 4;
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = ink;
    for (const line of lines) {
      ctx.fillText(line, center, y + step / 2, room);
      y += step;
    }
    if (date) {
      ctx.globalAlpha = .76;
      ctx.font = "540 " + dateSize + "px Manrope, sans-serif";
      ctx.fillText(date, center, y + (lines.length ? Math.round(dateSize * .97) : dateSpace / 2), room);
    }
    ctx.restore();
    if (link) drawQR(ctx, link, {
      size: qrSize, x: area.x + area.width - qrSize, y: area.y + (area.height - qrSize) / 2
    });
    return clipped;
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
      const sections = drawCollage(ctx, cards, images, settings.collage, size, background);
      return { ...size, sections, placements: sections };
    }
    let primary;
    let clipped = false;
    const placements = [];
    const styled = settings.layout === "caption" && captionStyle(cards[0].captionStyle) !== "legacy";
    const pad = toPixels(styled ? 4.6 : 5.7);
    const photoWidth = width - 2 * pad;
    const colors = HEX_COLOR.test(settings.paper) ? captionColors(background) : {};
    if (settings.layout === "full") {
      const frame = { x: 0, y: 0, width, height };
      primary = drawPhoto(ctx, images[0], cards[0], frame, "#fffdf8", true);
      drawGiftQR(ctx, cards[0], frame);
    } else if (settings.layout === "pair") {
      const mid = Math.round(height / 2);
      const photoHeight = mid - pad * 2 - 145;
      cards.forEach((card, index) => {
        const top = pad + index * mid;
        const result = drawPhoto(ctx, images[index], card, { x: pad, y: top, width: photoWidth, height: photoHeight });
        if (index === 0) primary = result;
        const cut = drawCaption(ctx, card, { x: pad, y: top + photoHeight + 21, width: photoWidth }, { font: 36, qrSize: 173, maxLines: 2, ...colors });
        placements.push({ photo: result, clipped: cut });
        clipped ||= cut;
      });
      if (cards.length === 2 && settings.cutLines !== false) {
        ctx.strokeStyle = "#a28b79";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([10, 10]);
        ctx.beginPath();
        ctx.moveTo(pad, mid);
        ctx.lineTo(width - pad, mid);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    } else if (styled) {
      const photoBottom = height - (landscape ? 298 : 322);
      primary = drawPhoto(ctx, images[0], cards[0], {
        x: pad, y: pad, width: photoWidth, height: photoBottom - pad
      }, background);
      clipped = drawInscription(ctx, cards[0], {
        x: pad, y: photoBottom, width: photoWidth, height: height - photoBottom - 16
      }, background);
    } else {
      const photoHeight = Math.round(height * (landscape ? .715 : .79)) - pad;
      primary = drawPhoto(ctx, images[0], cards[0], { x: pad, y: pad, width: photoWidth, height: photoHeight });
      clipped = drawCaption(ctx, cards[0], { x: pad, y: pad + photoHeight + 37, width: photoWidth },
        { font: 51, qrSize: 208, maxLines: landscape ? 2 : 3, ...colors });
    }
    if (!placements.length) placements.push({ photo: primary, clipped });
    return { ...size, primary, clipped, placements };
  }

  // A4 landscape, nested sheets. After the stack is folded, a reader sees
  // consecutive A5 pages. Padding belongs strictly after the last story.
  function bookletOrder(count) {
    const capacity = 4*Math.ceil(count/4);
    const sides = [];
    const slot = i => i < count ? i : null;
    for (let left=0, right=capacity-1; left<right; left+=2,right-=2) {
      sides.push([slot(right),slot(left)], [slot(left+1),slot(right-1)]);
    }
    return sides;
  }
  function pdfText(value) {
    // PDF text strings use UTF-16 BE for Cyrillic and supplementary characters.
    let result = "<FEFF";
    for (let i=0; i<value.length; i++) result += value.charCodeAt(i).toString(16).padStart(4,"0");
    return result+">";
  }
  async function pdfFromPages(pages, { booklet = false, chapters = [] } = {}) {
    if (!pages.length) throw new Error("Выбери хотя бы один снимок.");
    if (booklet && pages.some(p => p.widthMM !== 148 || p.heightMM !== 210)) throw new Error("Для брошюры нужны страницы A5.");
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
    const order = booklet ? bookletOrder(pages.length) : pages.map((_,i) => [i]);
    let sequence = 3;
    const sides = order.map(indices => {
      const id = sequence;
      sequence += 2;
      const images = [];
      indices.forEach((i,j) => {
        if (i !== null) images.push({ id:sequence++, page:pages[i], x:booklet ? (j ? 148.5 : .5) : 0, name:j ? "Right" : "Photo" });
      });
      return { id, images };
    });
    const links = booklet ? [] : chapters.filter(item => item.title && sides[item.page]);
    const outline = links.length ? " /Outlines " + sequence + " 0 R" : "";
    const duplex = booklet ? " /ViewerPreferences << /PrintScaling /None /Duplex /DuplexFlipShortEdge >>" : "";
    add(booklet ? "%PDF-1.7\n" : "%PDF-1.4\n");
    add(new Uint8Array([37, 226, 227, 207, 211, 10]));
    object(1, () => add("<< /Type /Catalog /Pages 2 0 R" + outline + duplex + " >>"));
    const children = sides.map(side => side.id + " 0 R").join(" ");
    object(2, () => add("<< /Type /Pages /Kids [" + children + "] /Count " + sides.length + " >>"));
    sides.forEach(({id,images}) => {
      const width = toPt(booklet ? 297 : images[0].page.widthMM);
      const height = toPt(booklet ? 210 : images[0].page.heightMM);
      const resources = images.map(i => "/" + i.name + " " + i.id + " 0 R").join(" ");
      object(id, () => add("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + width + " " + height
        + "] /Resources << /XObject << " + resources + " >> >> /Contents " + (id + 1) + " 0 R >>"));
      const content = images.map(i => "q\n" + toPt(i.page.widthMM) + " 0 0 " + height + " " +
        (i.x ? toPt(i.x) : "0") + " 0 cm\n/" + i.name + " Do\nQ\n").join("");
      object(id + 1, () => stream("<< ", encoder.encode(content)));
      for (const {id:ref,page} of images) {
        object(ref, () => stream("<< /Type /XObject /Subtype /Image /Width " + page.width + " /Height " + page.height
          + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ", page.blob));
      }
    });
    if (links.length) {
      object(sequence,() => add("<< /Type /Outlines /First " + (sequence+1) + " 0 R /Last " +
        (sequence+links.length) + " 0 R /Count " + links.length + " >>"));
      links.forEach(({title,page},i) => {
        const id = sequence+1+i;
        const prev = i ? " /Prev " + (id-1) + " 0 R" : "";
        const next = i+1 < links.length ? " /Next " + (id+1) + " 0 R" : "";
        object(id,() => add("<< /Title " + pdfText(title) + " /Parent " + sequence + " 0 R" +
          prev + next + " /Dest [" + sides[page].id + " 0 R /Fit] >>"));
      });
    }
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
    const match = /^data:([^;,]+)(?:;\s*codecs=[^;,]+)?;base64,([A-Za-z0-9+/=]+)$/.exec(data);
    if (!match || !typePattern.test(match[1])) throw new Error("Неподдерживаемый формат внутри альбома.");
    const decoded = atob(match[2]);
    if (decoded.length > sizeLimit) throw new Error("Медиафайл в альбоме слишком большой.");
    const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
    return new Blob([bytes], { type: match[1] });
  }

  async function encodeArchive(cards, gift = false, editor = null) {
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
      const { src, demo, pendingGiftLink, giftLink, textSheet, ...entry } = card;
      entries.push({
        ...entry,
        ...(!gift && textSheet ? { textSheet: cleanTextSheet(textSheet) } : {}),
        ...(!gift && cleanGiftLink(giftLink) ? { giftLink } : {}),
        image: await blobToData(image),
        thumbnail: card.thumbnail ? await blobToData(card.thumbnail) : null,
        audio: card.audio ? await blobToData(card.audio) : null,
        ...(gift ? { id: newId(), myMemory: "", revealed: false, printed: false, favorite:false,
          signature:card.captionStyle === "ink" ? card.signature : null,
          caption:card.captionStyle === "ink" ? "" : card.caption } : {})
      });
    }
    const data = { format: "eto-v-albom", version: 1, gift, cards: entries };
    if (!gift && editor) data.editor = editor;
    const file = new Blob([JSON.stringify(data)], { type: "application/json" });
    if (file.size > ARCHIVE_LIMIT) throw new Error("Копия получается больше 160 МБ.");
    return file;
  }

  async function decodeArchive(file, allowEmpty = false) {
    if (file.size > ARCHIVE_LIMIT) throw new Error("Файл альбома больше 160 МБ.");
    const data = JSON.parse(await file.text());
    if (data?.format !== "eto-v-albom" || data.version !== 1 || !Array.isArray(data.cards) || (!allowEmpty && !data.cards.length)) {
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
      const textSheet = !data.gift && cleanTextSheet(item.textSheet);
      if (ids.has(id)) throw new Error("В файле повторяется одна и та же карточка.");
      ids.add(id);
      cards.push(makeCard({
        id, image, width: decoded.naturalWidth, height: decoded.naturalHeight,
        ...(textSheet ? { textSheet } : {}),
        added: safeNumber(item.added, 0, 8640000000000000, Date.now()),
        thumbnail: item.thumbnail ? dataToBlob(item.thumbnail, jpeg, 1024 * 1024) : null,
        name: str(item.name, 100) || "Фото", date: validDate(item.date) ? item.date : "", time: cleanTime(item.time),
        caption: str(item.caption, 120), captionStyle: captionStyle(item.captionStyle),
        adjust: cleanAdjust(item.adjust), signature: cleanSignature(item.signature),
        favorite: !data.gift && item.favorite === true,
        myMemory: str(item.myMemory, 1800), otherMemory: str(item.otherMemory, 1800),
        audio: item.audio ? dataToBlob(item.audio, /^(audio\/[\w.+-]+|video\/(?:mp4|webm)|application\/ogg)$/, AUDIO_LIMIT) : null,
        audioName: str(item.audioName, 100), audioLink: cleanLink(item.audioLink), giftLink: cleanGiftLink(item.giftLink),
        song: cleanLink(item.song), openAt: !data.gift && Number.isSafeInteger(item.openAt) && item.openAt > 0 && item.openAt < 4102444800000 ? item.openAt : 0,
        surprise: data.gift === true || item.surprise === true, giftChanged: item.giftChanged === true,
        revealed: item.revealed === true && !!str(item.myMemory, 1800).trim(), printed: item.printed === true, showDate: item.showDate !== false,
        rotate: Math.round(safeNumber(item.rotate, 0, 3, 0)), zoom: safeNumber(item.zoom, 1, 2.5, 1),
        cropX: safeNumber(item.cropX, -1, 1, 0), cropY: safeNumber(item.cropY, -1, 1, 0),
        fit: item.fit === "contain" ? "contain" : "cover"
      }));
    }
    const gift = data.gift === true;
    const editor = !gift && data.editor && typeof data.editor === "object" && !Array.isArray(data.editor)
      ? data.editor : null;
    return { cards, gift, editor };
  }

  return { AUDIO_LIMIT, clamp, localDate, validDate, formatDate, countLabel, newId, cleanLink, cleanGiftLink, makeCard, preparePhoto, isAppleMobile,
    collageTemplates, collageTemplate, collageSections, normalizeCollage, drawCollagePhoto, suggestCollage, paperChoice, paperColor, captionStyle, cleanSignature, drawInk, cleanAdjust,
    getPageSize, makePages, imageFrom, encodeJPEG, withPrintDensity, openDB, readStore, writeStores, drawPage, drawPhoto, drawInscription, drawGiftQR, wrappedText, fitImage, toPixels, cropAfterDrag, beginPinch, cropAfterPinch,
    captionColors, cleanTextSheet, cleanRuns, graphemeCuts, shorten, textSizes, textLimits, validTextSize, marginSides, dpi: DPI,
    supportsBlobs, packMedia, packedIfReady, unpackMedia, driveGiftHash, drawQR, pdfFromPages, bookletOrder, encodeArchive, decodeArchive };
})();
