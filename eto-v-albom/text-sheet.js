"use strict";

const TextSheet = (() => {
  const fonts = RichLayout.fonts;
  const blank = () => ({ text: "", font: "sans", size: 0, align: "center", valign: "middle",
    orientation: "portrait", paper: "white" });
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("ru") : null;
  const limits = Album.textLimits;
  const format = number => String(number).replace(".", ",");
  const equalMargins = mm => ({ left: mm, right: mm, top: mm, bottom: mm });
  const sides = { left: "Слева", right: "Справа", top: "Сверху", bottom: "Снизу" };
  const presets = [
    ["Книга", { font:"classic", align:"justify", valign:"top", size:11, leading:1.45, indent:4, paragraph:1.5, paper:"white" }],
    ["Письмо", { font:"marck", align:"left", valign:"middle", size:14, leading:1.35, paragraph:2, paper:"cream" }],
    ["Открытка", { font:"hand", align:"center", valign:"middle", size:24, leading:1.25, paper:"rose" }],
    ["Заметка", { font:"sans", align:"left", valign:"top", size:12, leading:1.35, paragraph:1, paper:"white" }]
  ];

  // Measure in real print pixels. Preserve paragraphs and prefer whole words.
  // Very long words (including links) can break between grapheme clusters.
  function layout(ctx, sheet, paragraphs, pt, width, height, compact, measurements) {
    const [weight, family, spacing] = fonts[sheet.font];
    const px = pt * Album.dpi / 72;
    const advance = px * spacing;
    ctx.font = weight + " " + px + "px " + family;
    // Dragging a margin reuses most of the same lines. Keep only the metrics
    // for this document and font, bounded even for a long unbroken string.
    if (!measurements.has(pt)) measurements.set(pt, new Map());
    const cache = measurements.get(pt);
    function measure(text) {
      const cached = cache.get(text);
      if (cached) return cached;
      const m = ctx.measureText(text);
      const metrics = {
        left: Math.max(0, m.actualBoundingBoxLeft), right: Math.max(m.width, m.actualBoundingBoxRight),
        ascent: Math.max(0, m.actualBoundingBoxAscent), descent: Math.max(0, m.actualBoundingBoxDescent)
      };
      if (text.length <= 256 && cache.size < 3000) cache.set(text, metrics);
      return metrics;
    }
    const fits = text => {
      const m = measure(text);
      return m.left + m.right <= width;
    };
    const lines = [];
    let bottom = 0, tightBottom = 0;
    function append(text) {
      const { left, right, ascent, descent } = measure(text || "Ау");
      const prev = lines.at(-1);
      const gap = px * .12 + ascent;
      const baseline = prev ? Math.max(prev.baseline + advance, bottom + gap) : ascent;
      // Keep actual ink bounds apart, including accents, descenders and emoji.
      // A blank paragraph still leaves a deliberate gap in a crowded letter.
      const tight = !compact ? baseline : !prev ? ascent :
        Math.max(prev.tight + px * (text && prev.text ? 1.10 : .78), tightBottom + gap);
      bottom = baseline + descent;
      tightBottom = tight + descent;
      let x = left;
      if (sheet.align === "right") x = width - right;
      if (sheet.align === "center") x = (width + left - right) / 2;
      lines.push({ text, x, baseline, tight });
      return tightBottom <= height;
    }
    for (const paragraph of paragraphs) {
      let line = "", gap = "";
      for (let i = 0; i < paragraph.length; i++) {
        const token = paragraph[i];
        if (token[0] === " ") { gap = token; continue; }
        const test = line + gap + token;
        gap = "";
        if (fits(test)) {
          line = test;
          // Small type can fit dozens of words per line. Try four at once
          // (space + word pairs), then finish the line one word at a time.
          if (pt <= 8) {
            while (i + 8 < paragraph.length) {
              const group = line + paragraph.slice(i + 1, i + 9).join("");
              if (!fits(group)) break;
              line = group;
              i += 8;
            }
          }
          continue;
        }
        if (line && !append(line)) return null;
        line = token;
        if (fits(token)) continue;
        // Auto and the suggested size must break long words the same way.
        if (pt !== sheet.size && pt > 14) return null;
        line = "";
        const parts = segmenter ? segmenter.segment(token) : token;
        for (const part of parts) {
          const glyph = part.segment ?? part;
          if (!fits(line + glyph)) {
            if (!line || !append(line) || !fits(glyph)) return null;
            line = "";
          }
          line += glyph;
        }
      }
      if (!append(line)) return null;
    }
    if (bottom > height) {
      // Use only as much compression as needed to fit the last line.
      const amount = (bottom - height) / (bottom - tightBottom);
      for (const line of lines) line.baseline += amount * (line.tight - line.baseline);
      bottom = height;
    }
    return { lines, bottom, pt, font: ctx.font };
  }

  function paint(canvas, sheet, measurements) {
    const page = Album.getPageSize([], sheet);
    if (canvas.width !== page.width) canvas.width = page.width;
    if (canvas.height !== page.height) canvas.height = page.height;
    const ctx = canvas.getContext("2d", { alpha: false });
    const background = Album.paperColor(sheet.paper);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, page.width, page.height);
    ctx.fillStyle = Album.captionColors(background).color;
    const standard = sheet.margins || equalMargins(7);
    const compactMargins = sheet.margins || equalMargins(4);
    if (!sheet.text.replace(/[\s\p{Cf}]/gu, "")) return { page, margins: standard, empty: true };
    if (sheet.text.length > 10000) return { page, margins: standard, overflow: true, limit: true };
    // Keep the original shaping and line breaks for every unformatted sheet.
    const rich = sheet.runs?.length || sheet.leading || sheet.indent || sheet.paragraph || sheet.align === "justify";
    const paragraphs = rich ? RichLayout.prepare(sheet) :
      sheet.text.trimEnd().replace(/\t/g, "    ").split(/\r\n?|\n|\u2028|\u2029/).map(line => line.match(/ +|[^ ]+/gu) || []);
    const arrange = rich ? RichLayout.layout : layout;
    function fit(pt, compact) {
      // In manual mode a tighter line spacing never moves the four edges.
      const margins = compact ? compactMargins : standard;
      const x = Album.toPixels(margins.left), y = Album.toPixels(margins.top);
      const width = page.width - x - Album.toPixels(margins.right);
      const height = page.height - y - Album.toPixels(margins.bottom);
      const result = arrange(ctx, sheet, paragraphs, pt, width, height, compact, measurements);
      return result && { ...result, margins, x, y, height };
    }
    function trySize(pt, allowCompact) {
      // Equal bounds only need one pass. Compact layout preserves the usual
      // spacing whenever the full-height lines already fit.
      if (sheet.margins && allowCompact) return fit(pt, true);
      return fit(pt, false) || (allowCompact && fit(pt, true));
    }
    // Existing short sheets keep their original typography and margins.
    let best = sheet.size ? trySize(sheet.size, true) : null;
    let needsConfirmation = !!sheet.size && !best;
    if (!best) {
      let low = limits.autoMin;
      let high = Math.min(sheet.size ? Math.ceil(sheet.size) - 1 : Infinity, sheet.font === "hand" ? 36 : 28);
      while (low <= high) {
        const pt = (low + high) >> 1;
        const attempt = trySize(pt, pt <= 8);
        if (attempt) { best = attempt; low = pt + 1; }
        else high = pt - 1;
      }
    }
    // Keep Auto readable. A smaller printable suggestion is opt-in, in tenths
    // of a point, and goes through the same layout as a typed value.
    if (!best) {
      needsConfirmation = true;
      let low = limits.min * 10, high = Math.min(sheet.size || limits.autoMin, limits.autoMin) * 10 - 1;
      while (low <= high) {
        const n = (low + high) >> 1;
        const attempt = trySize(n / 10, true);
        if (attempt) { best = attempt; low = n + 1; }
        else high = n - 1;
      }
    }
    if (!best) return { page, margins: compactMargins, overflow: true };
    const { margins, x, y, height } = best;
    const dy = sheet.valign === "top" ? 0 : sheet.valign === "bottom" ? height - best.bottom : (height - best.bottom) / 2;
    if (rich) RichLayout.draw(ctx, best, x, y + dy);
    else {
      ctx.font = best.font;
      for (const line of best.lines) ctx.fillText(line.text, x + line.x, y + dy + line.baseline);
    }
    return needsConfirmation ? { page, margins, overflow: true, suggestion: best.pt } : { page, margins, pt: best.pt };
  }

  // The thumbnail is only for the film strip. The full JPEG is also the image
  // used by existing collage, batch, archive and printing code.
  async function photo(canvas, sheet, image) {
    const thumb = document.createElement("canvas");
    const scale = 360 / Math.max(canvas.width, canvas.height);
    thumb.width = Math.round(canvas.width * scale);
    thumb.height = Math.round(canvas.height * scale);
    const ctx = thumb.getContext("2d", { alpha: false });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, thumb.width, thumb.height);
    const thumbnail = await Album.encodeJPEG(thumb, .9);
    thumb.width = thumb.height = 1;
    return {
      image, thumbnail, width: canvas.width, height: canvas.height,
      textSheet: Album.cleanTextSheet(sheet),
      name: Array.from(sheet.text.trim().replace(/\s+/g, " ")).slice(0, 48).join("")
    };
  }

  function mount({ ready, onSave, onPrint, onDownload, busy, showLarge, notice }) {
    const get = name => document.getElementById("text-" + name);
    const dialog = get("dialog"), body = get("body"), canvas = get("preview");
    const display = get("display");
    const buffer = document.createElement("canvas");
    const measurements = new Map();
    const font = get("font"), size = get("size"), hint = get("hint"), status = get("status");
    const points = get("points"), auto = get("auto"), manual = get("manual-margins");
    const fields = dialog.querySelector(".text-fields"), guides = get("guides");
    const buttons = ["print", "save", "jpg", "pdf", "expand"].map(get);
    let sheet, editing, insert, cleared, frame, result;
    let loading = true, working = false, tutorial = false, invalidSize = false, lastMargins;
    const drafts = TextDrafts.mount({ get, load });
    const formatting = TextFormat.mount({
      dialog, body, reveal, notice, read: () => sheet,
      change() { measurements.clear(); cleared = null; update(); },
      restore(value) {
        const scroll = body.scrollTop;
        setSheet(value);
        body.scrollTop = scroll;
        update();
      }
    });
    const writing = TextWriting.mount({dialog,body,formatting,drafts,render});
    const position = dialog.querySelectorAll("[data-align],[data-valign]");
    const syncPaper = CollageEditor.bindPalette(get("palette"), paper => { sheet.paper = paper; update(); });
    for (const pt of Album.textSizes) size.add(new Option(format(pt) + " пт", pt));
    const custom = new Option();
    function setSize(pt, typing = false) {
      invalidSize = pt === null;
      points.setAttribute("aria-invalid", String(invalidSize));
      auto.hidden = !invalidSize && !pt;
      if (invalidSize) {
        size.selectedIndex = -1;
        return;
      }
      sheet.size = pt;
      if (!typing) points.value = pt ? format(pt) : "";
      if (pt && !Album.textSizes.includes(pt)) {
        custom.text = format(pt) + " пт";
        custom.value = String(pt);
        if (!custom.parentNode) size.add(custom, 1);
      } else custom.remove();
      size.value = String(pt);
    }

    const sliders = {};
    for (const side of Album.marginSides) {
      const label = document.createElement("label"), value = document.createElement("span");
      const slider = document.createElement("input");
      label.id = "text-margin-" + side + "-control";
      slider.id = "text-margin-" + side;
      slider.type = "range";
      slider.min = "0";
      slider.max = String(limits.marginMax);
      slider.step = "0.5";
      slider.setAttribute("aria-label", sides[side]);
      label.append(sides[side], value, slider);
      get("margin-sliders").append(label);
      sliders[side] = { slider, value };
      slider.oninput = () => {
        if (!sheet?.margins) return;
        sheet.margins = { ...sheet.margins, [side]: slider.valueAsNumber };
        showMargin(side);
        update();
      };
    }
    function showMargin(side) {
      const { slider, value } = sliders[side];
      const mm = sheet.margins[side];
      slider.value = String(mm);
      value.textContent = format(mm) + " мм";
      slider.setAttribute("aria-valuetext", value.textContent);
    }
    function syncMargins() {
      manual.checked = !!sheet.margins;
      get("margin-fields").hidden = !manual.checked;
      if (manual.checked) Album.marginSides.forEach(showMargin);
    }
    function showGuides(page, margins) {
      guides.hidden = !sheet.margins;
      const summary = get("margin-summary");
      if (guides.hidden) {
        summary.textContent = "Авто · " + margins.left + " мм";
        return;
      }
      for (const side of Album.marginSides) {
        const total = side === "left" || side === "right" ? page.widthMM : page.heightMM;
        guides.style[side] = margins[side] / total * 100 + "%";
      }
      const w = page.widthMM - margins.left - margins.right, h = page.heightMM - margins.top - margins.bottom;
      summary.textContent = format(w) + " × " + format(h) + " мм";
      const nearEdge = Object.values(margins).some(mm => mm < 3);
      get("margin-note").textContent = "Пунктир не печатается." + (nearEdge ? " Принтер может обрезать края." : "");
    }

    // Scroll only the settings pane. The sheet and the footer stay in view.
    function reveal(el) {
      const pane = fields.getBoundingClientRect(), rect = el.getBoundingClientRect();
      if (rect.top < pane.top) fields.scrollTop += rect.top - pane.top - 6;
      else if (rect.bottom > pane.bottom) fields.scrollTop += rect.bottom - pane.bottom + 6;
    }

    // On touch keyboards the layout viewport can remain full height. Keep the
    // paper and the field in the portion that is actually visible.
    const viewport = window.visualViewport;
    function resize() {
      if (!viewport || !dialog.open) return;
      const keyboard = viewport.scale === 1 && window.innerHeight - viewport.height > 120 &&
        !document.activeElement?.closest("dialog[open]:not(#text-dialog)");
      dialog.classList.toggle("typing", keyboard);
      if (keyboard) {
        dialog.style.setProperty("--visible-height", viewport.height + "px");
        dialog.style.setProperty("--visible-top", viewport.offsetTop + "px");
        if (document.activeElement === points) reveal(points);
        if (document.activeElement === body && !writing.active()) {
          const panel = get("format");
          const top = panel.offsetHeight && panel.offsetHeight + body.offsetHeight + 6 <= fields.clientHeight
            ? panel : body;
          reveal(body);
          reveal(top);
        }
      }
    }

    // Downsample explicitly on small screens. CSS scaling a 300 dpi canvas can
    // lose thin strokes of letters when the preview is only 100 pixels wide.
    function scalePreview() {
      if (!dialog.open || !result) return;
      const ratio = Math.min(window.devicePixelRatio || 1, canvas.width / display.clientWidth);
      const w = Math.round(display.clientWidth * ratio), h = Math.round(display.clientHeight * ratio);
      if (!w || !h) return;
      if (display.width !== w || display.height !== h) {
        display.width = w;
        display.height = h;
      }
      let source = canvas;
      if (canvas.width > 3 * w) {
        if (buffer.width !== w * 2 || buffer.height !== h * 2) {
          buffer.width = 2 * w;
          buffer.height = 2 * h;
        }
        const temp = buffer.getContext("2d", { alpha: false });
        temp.imageSmoothingQuality = "high";
        temp.drawImage(canvas, 0, 0, 2 * w, 2 * h);
        source = buffer;
      }
      const ctx = display.getContext("2d", { alpha: false });
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(source, 0, 0, w, h);
    }
    if (typeof ResizeObserver === "function") new ResizeObserver(scalePreview).observe(display);
    else window.addEventListener("resize", scalePreview);

    function render() {
      cancelAnimationFrame(frame);
      frame = null;
      if (!dialog.open) return;
      if (measurements.size > 18) measurements.clear();
      result = paint(canvas, sheet, measurements);
      const { page, pt, empty, overflow, suggestion } = result;
      showGuides(page, result.margins);
      dialog.classList.toggle("is-landscape", page.landscape);
      get("rotate").querySelector("span").textContent = page.widthMM + " × " + page.heightMM + " мм";
      get("rotate").title = page.landscape ? "Повернуть вертикально" : "Повернуть горизонтально";
      get("rotate").setAttribute("aria-label", get("rotate").title + ". Сейчас " + get("rotate").querySelector("span").textContent);
      size.options[0].text = !sheet.size && pt ? "Авто · " + pt + " пт" : "Авто";
      points.placeholder = !sheet.size && pt ? "Авто · " + pt : "Авто";
      hint.hidden = !empty && (!overflow || !!suggestion);
      hint.textContent = empty ? "Твой текст" : "Не помещается";
      hint.style.color = Album.captionColors(Album.paperColor(sheet.paper)).color;
      get("clear").hidden = !sheet.text && !cleared;
      get("clear").textContent = cleared ? "Вернуть текст" : "Очистить";
      const small = pt && pt < limits.autoMin;
      status.classList.toggle("small-print", !!small && !invalidSize);
      status.hidden = !invalidSize && !overflow && !small;
      get("fit").hidden = invalidSize || !suggestion;
      get("book-shortcut").hidden = invalidSize || !!insert || tutorial || (!overflow && !small);
      status.querySelector("span").textContent = invalidSize
        ? "Введи от " + limits.min + " до " + limits.max + " пт. Например, 5,5."
        : small ? "Мелкий шрифт. Нажми на лист, чтобы проверить."
        : !overflow ? "" : suggestion
        ? "Весь текст поместится при " + format(suggestion) + " пт."
        : result.limit ? "На листе до 10 000 знаков. Эмодзи могут занимать несколько знаков."
        : "Не хватает места. Уменьши поля или убери пустые строки.";
      body.setAttribute("aria-invalid", String(!!overflow));
      for (const b of buttons) b.disabled = loading || invalidSize || !pt;
      scalePreview();
    }

    function update(changed = true) {
      formatting.sync(changed);
      if (changed && !tutorial) drafts.track(sheet);
      syncPaper(sheet.paper);
      for (const b of position) {
        b.setAttribute("aria-pressed", String(b.dataset.align === sheet.align || b.dataset.valign === sheet.valign));
      }
      if (writing.active()) writing.schedule();
      else if (!frame) frame = requestAnimationFrame(render);
    }

    function setSheet(value) {
      sheet = value;
      cleared = null;
      measurements.clear();
      body.readOnly = points.readOnly = tutorial;
      body.value = sheet.text;
      font.value = sheet.font;
      lastMargins = null;
      setSize(sheet.size);
      syncMargins();
    }

    function load(value, focus = true) {
      setSheet(value);
      update(false);
      render();
      dialog.scrollTop = fields.scrollTop = 0;
      if (!tutorial && focus) {
        body.focus({ preventScroll: true });
        body.setSelectionRange(body.value.length, body.value.length);
      }
    }

    // Render real 300 dpi proofs one at a time, keeping only a small
    // preview for each choice. A preset never discards the user's own marks,
    // hand-adjusted margins, document orientation or original text.
    get("styles").onclick = async () => {
      if (tutorial || working || dialog.dataset.mode !== "text-pro") return;
      const sample = !sheet.text.trim() || sheet.text.length > 10000;
      const d = Studio.panel("sheet-styles", "Стиль листа", sample
        ? "Пример оформления. Твой текст останется на месте."
        : "Выбери оформление. Выделения и ручные поля сохранятся.");
      const list = textElement("div","","sheet-styles");
      d.append(list);
      const proof = document.createElement("canvas");
      await ready;
      for (const [name,style] of presets) {
        await new Promise(requestAnimationFrame);
        if (!d.open || !dialog.open || !sheet) break;
        const value = { ...sheet, ...style };
        for (const k of ["paragraph","leading","indent"]) if (!style[k]) delete value[k];
        const view = sample ? { ...value, runs:[], text:"Утро у озера\n\nСолнечный луч скользнул по воде. Ты выбежала на крыльцо босиком, с чашкой чая в ладонях.\n\nУ нас впереди был целый август." } : value;
        const result = paint(proof,view,new Map());
        const fits = result.pt || result.suggestion;
        if (result.suggestion >= limits.autoMin) value.size = result.suggestion;
        const option = Studio.button("", () => {
          const start = body.selectionStart, end = body.selectionEnd, scroll = body.scrollTop;
          d.close();
          setSheet(value);
          body.setSelectionRange(start,end);
          body.scrollTop = scroll;
          update();
          get("styles").focus({preventScroll:true});
        },"sheet-style");
        const canvas = document.createElement("canvas");
        canvas.setAttribute("aria-hidden","true");
        const scale = 432 / Math.max(proof.width,proof.height);
        canvas.width = Math.round(proof.width * scale);
        canvas.height = Math.round(proof.height * scale);
        const ctx = canvas.getContext("2d",{alpha:false});
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(proof,0,0,canvas.width,canvas.height);
        const box = textElement("span","","style-preview");
        box.append(canvas);
        const detail = !fits ? "Не помещается" : fits < limits.autoMin ? "Нужен мелкий шрифт" : format(value.size) + " пт";
        option.append(box,textElement("strong",name),textElement("small",detail));
        list.append(option);
      }
      proof.width = proof.height = 1;
    };

    function setMode(mode) {
      writing.exit(false);
      dialog.dataset.mode = mode;
      if (dialog.classList.contains("sheet-mode")) {
        get("title").querySelector("span").textContent = mode === "text-pro" ? "Сложный текст" : "Лёгкий текст";
      }
      get("advanced").setAttribute("aria-pressed",String(mode === "text-pro"));
      fields.scrollTop = 0;
      if (dialog.open) render();
    }
    get("advanced").onclick = () => {
      if (working || tutorial) return;
      setMode(dialog.dataset.mode === "text-pro" ? "sheet" : "text-pro");
    };

    function open(card = null, onInsert = null, landscape = false, example = null, workspace = null) {
      if (dialog.open || working) return;
      editing = card;
      insert = onInsert;
      tutorial = !!example || !!state.practice;
      const initial = card?.textSheet || { ...blank(), orientation: landscape ? "landscape" : "portrait" };
      const source = tutorial ? TextDrafts.copy(example || initial) : drafts.begin(card, insert, initial, workspace?.revision);
      dialog.classList.toggle("sheet-mode", !!workspace);
      get("advanced").hidden = !!workspace || tutorial;
      const hasStyles = source.runs?.length || source.leading || source.indent || source.paragraph || source.align === "justify";
      setMode(workspace?.mode || (hasStyles && !tutorial ? "text-pro" : "sheet"));
      if (get("to-book")) get("to-book").hidden = !!insert;
      if (!workspace) get("title").querySelector("span").textContent = editing ? "Изменить текст" : "Пустой лист";
      get("save").querySelector("span").textContent = editing ? "Сохранить" : insert ? "В коллаж" : "В альбом";
      if (workspace) dialog.show();
      else dialog.showModal();
      viewport?.addEventListener("resize", resize);
      viewport?.addEventListener("scroll", resize);
      resize();
      load(source,!workspace);
      if (workspace) {
        const same = workspace.value && drafts.current() === workspace.revision;
        if (same) {
          load(workspace.value,false);
          body.setSelectionRange(workspace.start,workspace.end);
          body.scrollTop = workspace.scroll;
          fields.scrollTop = workspace.fields;
        }
        if (workspace.focus) body.focus({ preventScroll:true });
      }
    }

    function close(saved = false) {
      writing.exit(false);
      const temporary = !tutorial && drafts.close(saved);
      tutorial = body.readOnly = points.readOnly = false;
      dialog.close();
      dialog.classList.remove("sheet-mode","typing");
      if (temporary) notice("Черновик только в этой вкладке. Скопируй текст перед выходом.");
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      cancelAnimationFrame(frame);
      measurements.clear();
      sheet = editing = insert = cleared = result = frame = null;
      body.value = "";
      canvas.width = canvas.height = display.width = display.height = 1;
      buffer.width = buffer.height = 1;
    }
    function pause() {
      if (!dialog.open || !dialog.classList.contains("sheet-mode") || working) return null;
      drafts.flush();
      const current = {
        card:editing, value:TextDrafts.copy(sheet), revision:drafts.current(),
        start:body.selectionStart, end:body.selectionEnd, scroll:body.scrollTop, fields:fields.scrollTop
      };
      close();
      return current;
    }

    async function run(button) {
      if (working || loading || tutorial) return;
      writing.exit(false);
      render();
      if (invalidSize || !result?.pt) return;
      await busy(button, async () => {
        working = true;
        dialog.inert = true;
        try {
          const blob = await Album.withPrintDensity(await Album.encodeJPEG(canvas, .98));
          const output = { ...result.page, blob, warnings: [] };
          const name = "Tekst-" + Album.localDate() + "-10x15";
          if (button === get("save")) {
            const values = await photo(canvas, sheet, blob);
            const card = await onSave(values, editing);
            const place = insert, changed = !!editing;
            const separate = changed && card.id !== editing.id;
            if (dialog.classList.contains("sheet-mode")) {
              drafts.close(true);
              editing = state.cards.find(c => c.id === card.id) || card;
              drafts.begin(card,null,card.textSheet);
              get("save").querySelector("span").textContent = "Сохранить";
              WorkModes.saved(card);
            } else {
              if (!place) WorkModes.savedInPhoto(state.cards.find(c => c.id === card.id) || card, drafts.current());
              close(true);
            }
            if (place) place(card);
            else if (separate) notice("Текст сохранён отдельным листом.");
            else notice(changed ? "Текст обновлён." : "Лист сохранён в альбом.");
          } else if (button === get("print")) {
            await onPrint([output], name);
          } else {
            const pdf = button === get("pdf");
            onDownload(pdf ? await Album.pdfFromPages([output]) : blob, name + (pdf ? ".pdf" : ".jpg"));
          }
        } finally {
          dialog.inert = false;
          working = false;
        }
      });
    }

    body.oninput = formatting.input;
    font.onchange = () => { measurements.clear(); sheet.font = font.value; update(); };
    size.onchange = () => { setSize(Number(size.value)); update(); };
    auto.onclick = () => { setSize(0); update(); };
    let enteringSize = false;
    function selectSizeOnce() {
      if (enteringSize && document.activeElement === points) points.select();
      enteringSize = false;
    }
    points.onpointerdown = event => {
      enteringSize = false;
      // A second touch can place the caret inside the preselected number.
      if (event.pointerType === "touch" && document.activeElement === points &&
          points.selectionStart === 0 && points.selectionEnd === points.value.length) {
        points.setSelectionRange(points.value.length, points.value.length);
      }
    };
    points.onfocus = () => {
      if (tutorial) return;
      enteringSize = true;
      points.select();
      // WebKit puts the caret back after the tap. Select again on the next
      // frame or before the first keystroke, whichever comes first.
      requestAnimationFrame(() => {
        if (points !== document.activeElement) return;
        selectSizeOnce();
        reveal(points);
      });
    };
    points.onpaste = selectSizeOnce;
    points.oninput = event => {
      // Some virtual keyboards insert the whole number without a keydown.
      if (enteringSize && !event.isComposing && event.inputType === "insertText" && event.data != null) {
        points.value = event.data;
      }
      enteringSize = false;
      const raw = points.value.trim().replace(",", ".");
      const pt = Number(raw);
      setSize(!raw ? 0 : /^\d+(?:\.\d?0*)?$/.test(raw) && Album.validTextSize(pt) ? pt : null, true);
      update();
    };
    points.onblur = () => { if (sheet && !invalidSize) setSize(sheet.size); };
    points.onkeydown = event => {
      selectSizeOnce();
      if (event.key === "Enter") { event.preventDefault(); points.blur(); }
    };
    manual.onchange = () => {
      if (manual.checked) {
        if (frame) render();
        sheet.margins = lastMargins || result.margins;
      } else {
        lastMargins = sheet.margins;
        delete sheet.margins;
      }
      syncMargins();
      update();
      if (manual.checked && !tutorial) requestAnimationFrame(() => reveal(get("margin-fields")));
    };
    get("fit").onclick = () => {
      render();
      if (!result.suggestion || invalidSize) return;
      setSize(result.suggestion < limits.autoMin ? result.suggestion : 0);
      update();
    };
    get("done").onclick = () => {
      document.activeElement?.blur();
      if (!dialog.classList.contains("sheet-mode")) get("close").focus({ preventScroll: true });
    };
    get("rotate").onclick = () => {
      sheet.orientation = sheet.orientation === "portrait" ? "landscape" : "portrait";
      update();
    };
    for (const b of position) b.onclick = () => {
      if (b.dataset.align) sheet.align = b.dataset.align;
      if (b.dataset.valign) sheet.valign = b.dataset.valign;
      update();
    };
    get("clear").onclick = () => {
      if (!tutorial) drafts.flush();
      measurements.clear();
      const restore = cleared;
      cleared = restore ? null : { text: sheet.text, runs: sheet.runs };
      body.value = sheet.text = restore?.text || "";
      if (restore?.runs) sheet.runs = restore.runs;
      else delete sheet.runs;
      body.focus();
      update();
    };
    for (const b of buttons) b.onclick = () => run(b);
    get("expand").onclick = () => { render(); if (!invalidSize && result?.pt) showLarge(canvas); };
    display.onclick = () => { if (!result?.pt) body.focus(); else get("expand").click(); };
    get("close").onclick = () => { if (!working) close(); };
    dialog.oncancel = event => {
      event.preventDefault();
      if (writing.active()) return writing.exit();
      if (!working && !drafts.hide() && !dialog.classList.contains("sheet-mode")) close();
    };
    dialog.addEventListener("keydown", event => {
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyP") {
        event.preventDefault();
        if (!event.repeat) run(get("print"));
      }
    });
    ready.then(() => { measurements.clear(); loading = false; if (dialog.open) render(); });
    // The tour shares the renderer, never the unfinished draft or output actions.
    const practice = {
      open: snapshot => open(null, null, false, { ...blank(), ...snapshot }),
      close: () => { if (tutorial) close(); },
      snapshot: () => tutorial ? { ...sheet } : undefined,
      refresh: () => { if (tutorial) render(); },
      card() {
        if (!tutorial || !result?.pt) return null;
        return Album.makeCard({ id: "practice-sheet", name: "Лист с текстом", demo: true,
          src: canvas.toDataURL("image/jpeg", .95), width: canvas.width, height: canvas.height,
          fit: "contain", textSheet: { ...sheet }, showDate: false });
      }
    };
    return { open, practice, drafts: drafts.api, setMode, pause, editing:() => editing,
      workspace:(mode, saved = {}) => open(saved?.card || null, null, false, null, { ...saved,mode }),
      snapshot: () => dialog.open && !tutorial && sheet ? TextDrafts.copy(sheet) : null };
  }
  return { mount };
})();
