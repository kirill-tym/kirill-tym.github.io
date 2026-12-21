"use strict";

const TextSheet = (() => {
  const fonts = {
    sans: ["550", "Manrope, sans-serif", 1.36],
    classic: ["550", "Literata, serif", 1.45],
    hand: ["530", "Caveat, cursive", 1.24],
    marck: ["400", '"Marck Script", cursive', 1.34],
    bad: ["400", '"Bad Script", cursive', 1.64]
  };
  const blank = () => ({ text: "", font: "sans", size: 0, align: "center", valign: "middle",
    orientation: "portrait", paper: "white" });
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("ru") : null;

  // Measure in real print pixels. Preserve paragraphs and prefer whole words.
  // Very long words (including links) can break between grapheme clusters.
  function layout(ctx, sheet, paragraphs, pt, width, height, compact) {
    const [weight, family, spacing] = fonts[sheet.font];
    const px = pt * Album.dpi / 72;
    const advance = px * spacing;
    ctx.font = weight + " " + px + "px " + family;
    const fits = text => {
      const m = ctx.measureText(text);
      return Math.max(m.width, m.actualBoundingBoxRight) + Math.max(0, m.actualBoundingBoxLeft) <= width;
    };
    const lines = [];
    let bottom = 0, tightBottom = 0;
    function append(text) {
      const metrics = ctx.measureText(text || "Ау");
      const left = Math.max(0, metrics.actualBoundingBoxLeft);
      const right = Math.max(metrics.width, metrics.actualBoundingBoxRight);
      const ascent = Math.max(0, metrics.actualBoundingBoxAscent);
      const descent = Math.max(0, metrics.actualBoundingBoxDescent);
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
      for (const token of paragraph) {
        if (token[0] === " ") { gap = token; continue; }
        const test = line + gap + token;
        gap = "";
        if (fits(test)) { line = test; continue; }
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

  function paint(canvas, sheet) {
    const page = Album.getPageSize([], sheet);
    if (canvas.width !== page.width) canvas.width = page.width;
    if (canvas.height !== page.height) canvas.height = page.height;
    const ctx = canvas.getContext("2d", { alpha: false });
    const background = Album.paperColor(sheet.paper);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, page.width, page.height);
    ctx.fillStyle = Album.captionColors(background).color;
    if (!sheet.text.replace(/[\s\p{Cf}]/gu, "")) return { page, empty: true };
    if (sheet.text.length > 10000) return { page, overflow: true, limit: true };
    const paragraphs = sheet.text.trimEnd().replace(/\t/g, "    ").split(/\r\n?|\n|\u2028|\u2029/).map(line => line.match(/ +|[^ ]+/gu) || []);
    function fit(pt, compact) {
      const margin = Album.toPixels(compact ? 4 : 7);
      const width = page.width - 2 * margin, height = page.height - 2 * margin;
      const result = layout(ctx, sheet, paragraphs, pt, width, height, compact);
      return result && { ...result, margin, height };
    }
    // Existing short sheets keep their original typography and margins.
    let best = sheet.size ? fit(sheet.size, false) || fit(sheet.size, true) : null;
    const manualOverflow = !!sheet.size && !best;
    if (!best) {
      let low = Album.textSizes[0];
      let high = Math.min(sheet.size ? sheet.size - 1 : Infinity, sheet.font === "hand" ? 36 : 28);
      while (low <= high) {
        const pt = (low + high) >> 1;
        const attempt = fit(pt, false) || (pt <= 8 && fit(pt, true));
        if (attempt) { best = attempt; low = pt + 1; }
        else high = pt - 1;
      }
    }
    if (!best) return { page, overflow: true };
    const { margin, height } = best;
    const dy = sheet.valign === "top" ? 0 : sheet.valign === "bottom" ? height - best.bottom : (height - best.bottom) / 2;
    ctx.font = best.font;
    for (const line of best.lines) ctx.fillText(line.text, margin + line.x, margin + dy + line.baseline);
    // An alternative shown for an oversized manual choice requires confirmation.
    return manualOverflow ? { page, overflow: true, suggestion: best.pt } : { page, pt: best.pt };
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
    const font = get("font"), size = get("size"), hint = get("hint"), status = get("status");
    const buttons = ["print", "save", "jpg", "pdf", "expand"].map(get);
    const position = dialog.querySelectorAll("[data-align],[data-valign]");
    let sheet, editing, insert, draft, cleared, frame, result;
    let loading = true, working = false, tutorial = false;
    const syncPaper = CollageEditor.bindPalette(get("palette"), paper => { sheet.paper = paper; update(); });
    for (const pt of Album.textSizes) size.add(new Option(pt + " пт", pt));

    // On touch keyboards the layout viewport can remain full height. Keep the
    // paper and the field in the portion that is actually visible.
    const viewport = window.visualViewport;
    function resize() {
      if (!viewport || !dialog.open) return;
      const keyboard = viewport.scale === 1 && window.innerHeight - viewport.height > 120;
      dialog.classList.toggle("typing", keyboard);
      if (keyboard) {
        dialog.style.setProperty("--visible-height", viewport.height + "px");
        dialog.style.setProperty("--visible-top", viewport.offsetTop + "px");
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
      result = paint(canvas, sheet);
      const { page, pt, empty, overflow, suggestion } = result;
      dialog.classList.toggle("is-landscape", page.landscape);
      get("rotate").querySelector("span").textContent = page.widthMM + " × " + page.heightMM + " мм";
      get("rotate").title = page.landscape ? "Повернуть вертикально" : "Повернуть горизонтально";
      get("rotate").setAttribute("aria-label", get("rotate").title + ". Сейчас " + get("rotate").querySelector("span").textContent);
      size.options[0].text = !sheet.size && pt ? "Авто · " + pt + " пт" : "Авто";
      hint.hidden = !empty && (!overflow || !!suggestion);
      hint.textContent = empty ? "Твой текст" : "Не помещается";
      hint.style.color = Album.captionColors(Album.paperColor(sheet.paper)).color;
      get("clear").hidden = !sheet.text && !cleared;
      get("clear").textContent = cleared ? "Вернуть текст" : "Очистить";
      status.hidden = !overflow;
      get("fit").hidden = !suggestion;
      status.querySelector("span").textContent = !overflow ? "" : suggestion
        ? "Весь текст поместится при " + suggestion + " пт."
        : result.limit ? "На одном листе поддерживается до 10 000 знаков."
        : "Даже при 6 пт не хватает места. Убери пустые строки или сократи текст.";
      body.setAttribute("aria-invalid", String(!!overflow));
      for (const b of buttons) b.disabled = loading || !pt;
      scalePreview();
    }

    function update() {
      syncPaper(sheet.paper);
      for (const b of position) {
        b.setAttribute("aria-pressed", String(b.dataset.align === sheet.align || b.dataset.valign === sheet.valign));
      }
      if (!frame) frame = requestAnimationFrame(render);
    }

    function open(card = null, onInsert = null, landscape = false, example = null) {
      if (dialog.open || working) return;
      editing = card;
      insert = onInsert;
      tutorial = !!example;
      sheet = tutorial ? { ...example } : { ...(card?.textSheet || draft || blank()) };
      if (landscape && !draft && !card) sheet.orientation = "landscape";
      cleared = null;
      body.readOnly = tutorial;
      body.value = sheet.text;
      font.value = sheet.font;
      size.value = String(sheet.size);
      get("title").querySelector("span").textContent = editing ? "Изменить текст" : "Пустой лист";
      get("save").querySelector("span").textContent = editing ? "Сохранить" : insert ? "В коллаж" : "В альбом";
      dialog.showModal();
      viewport?.addEventListener("resize", resize);
      viewport?.addEventListener("scroll", resize);
      resize();
      update();
      render();
      dialog.scrollTop = dialog.querySelector(".text-fields").scrollTop = 0;
      if (!tutorial) {
        body.focus({ preventScroll: true });
        body.setSelectionRange(body.value.length, body.value.length);
      }
    }

    function close(saved = false) {
      if (!editing && !tutorial) draft = !saved && sheet.text.trim() ? { ...sheet } : null;
      tutorial = body.readOnly = false;
      dialog.close();
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      cancelAnimationFrame(frame);
      sheet = editing = insert = cleared = result = frame = null;
      body.value = "";
      canvas.width = canvas.height = display.width = display.height = 1;
      buffer.width = buffer.height = 1;
    }

    async function run(button) {
      if (working || loading || tutorial) return;
      render();
      if (!result?.pt) return;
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
            close(true);
            if (place) place(card);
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

    body.oninput = () => { cleared = null; sheet.text = body.value; update(); };
    font.onchange = () => { sheet.font = font.value; update(); };
    size.onchange = () => { sheet.size = Number(size.value); update(); };
    get("fit").onclick = () => { size.value = "0"; size.onchange(); };
    get("done").onclick = () => { body.blur(); get("close").focus({ preventScroll: true }); };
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
      const restore = cleared;
      cleared = restore ? null : sheet.text;
      body.value = sheet.text = restore || "";
      body.focus();
      update();
    };
    for (const b of buttons) b.onclick = () => run(b);
    get("expand").onclick = () => { render(); if (result?.pt) showLarge(canvas); };
    display.onclick = () => { if (!result?.pt) body.focus(); else get("expand").click(); };
    get("close").onclick = () => { if (!working) close(); };
    dialog.oncancel = event => { event.preventDefault(); if (!working) close(); };
    dialog.addEventListener("keydown", event => {
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyP") {
        event.preventDefault();
        if (!event.repeat) run(get("print"));
      }
    });
    ready.then(() => { loading = false; if (dialog.open) render(); });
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
    return { open, practice };
  }
  return { mount };
})();
