"use strict";

// Mixed-style text is measured, wrapped and painted on the same print canvas.
// A word can contain several styles, but a style boundary is not a word break.
const RichLayout = (() => {
  const fonts = {
    sans: ["550", "Manrope, sans-serif", 1.36],
    classic: ["550", "Literata, serif", 1.45],
    hand: ["530", "Caveat, cursive", 1.24],
    marck: ["400", '"Marck Script", cursive', 1.34],
    bad: ["400", '"Bad Script", cursive', 1.64]
  };
  const defaultLeading = name => (fonts[name] || fonts.sans)[2];
  const plain = {};
  const skew = .18;
  const guard = 2;
  const pictogram = /[\p{Emoji_Presentation}\ufe0f\u20e3]/u;

  function addPart(parts, value, style) {
    // Colour emoji are images. Shearing or stroking them makes WebKit
    // resample them inconsistently on reload. Keep their natural outlines
    // while preserving heading size, underline and highlighting.
    if (!(style.bold || style.italic || style.heading) || !pictogram.test(value)) {
      parts.push({ value, style });
      return;
    }
    const cuts = Album.graphemeCuts(value);
    const image = { ...style, pictogram:true };
    let start = 0;
    for (let i = 1; i < cuts.length; ++i) {
      const glyph = value.slice(cuts[i-1], cuts[i]);
      if (!pictogram.test(glyph)) continue;
      if (start < cuts[i-1]) parts.push({ value:value.slice(start,cuts[i-1]), style });
      parts.push({ value:glyph, style:image });
      start = cuts[i];
    }
    if (start < value.length) parts.push({ value:value.slice(start), style });
  }

  // Keep UTF-16 indices in the original text until after the style lookup.
  // Expanding tabs or converting CRLF first would shift later selections.
  function prepare(sheet) {
    const text = sheet.text.trimEnd();
    const runs = Album.cleanRuns(sheet.runs, sheet.text);
    const paragraphs = [[]];
    let index = 0;
    const pattern = /(\r\n|[\r\n\u2028\u2029])|([ \t]+)|[^ \t\r\n\u2028\u2029]+/gu;
    for (const match of text.matchAll(pattern)) {
      if (match[1]) { paragraphs.push([]); continue; }
      const parts = [], end = match.index + match[0].length;
      let start = match.index;
      while (start < end) {
        while (runs[index]?.end <= start) index++;
        const run = runs[index];
        const style = run?.start <= start ? run : plain;
        const to = Math.min(end, style === plain ? run?.start ?? end : run.end);
        const value = text.slice(start, to).replace(/\t/g, "    ");
        addPart(parts, value, style);
        start = to;
      }
      paragraphs.at(-1).push({ parts, space:!!match[2] });
    }
    return paragraphs;
  }

  function layout(ctx, sheet, paragraphs, pt, width, height, compact, measurements) {
    const [weight, family, standard] = fonts[sheet.font] || fonts.sans;
    const px = pt * Album.dpi / 72;
    const leading = sheet.leading || standard;
    const indent = Album.toPixels(sheet.indent || 0);
    const after = Album.toPixels(sheet.paragraph || 0);
    const singleWeight = sheet.font === "bad" || sheet.font === "marck";
    const faces = new Map();
    const key = "rich:" + sheet.font + ":" + pt;
    if (!measurements.has(key)) measurements.set(key, new Map());
    const cache = measurements.get(key);
    const lines = [];
    let bottom = 0, tightBottom = 0, font;

    function faceFor(style) {
      const bold = !style.pictogram && (style.bold || style.heading);
      const italic = !style.pictogram && style.italic;
      const code = (bold ? 1 : 0) + (style.heading ? 2 : 0) + (italic ? 4 : 0);
      if (!faces.has(code)) {
        const em = px * (style.heading ? 1.35 : 1);
        const w = !bold || singleWeight ? weight : sheet.font === "hand" ? "700" : "780";
        // The bundled script fonts have one weight and no italic outlines.
        // Include the synthetic pen width and slant in the actual ink bounds.
        const stroke = singleWeight && bold ? em * .035 : 0;
        faces.set(code, { code, em, stroke, slant:italic ? skew : 0, font:w + " " + em + "px " + family });
      }
      return faces.get(code);
    }
    function measure(value, style) {
      const face = faceFor(style);
      const id = face.code + value;
      let metrics = cache.get(id);
      if (!metrics) {
        if (font !== face.font) ctx.font = font = face.font;
        // A decomposed accent can pick up a different fallback font while
        // painting in WebKit. Shape the same NFC string in both operations,
        // keeping the actual document and selection offsets unchanged.
        const shape = value.normalize("NFC");
        const m = ctx.measureText(shape);
        const a = Math.max(0,m.actualBoundingBoxAscent);
        const d = Math.max(0,m.actualBoundingBoxDescent);
        const pen = face.stroke / 2;
        // WebKit can underestimate contextual handwriting and stress marks.
        // Reserve room for their ink at line ends without changing advances.
        const accent = /\p{Mark}/u.test(shape);
        const pad = sheet.font === "hand" ? face.em * .065 : 0;
        metrics = {
          shape, width:m.width,
          left:Math.max(0,m.actualBoundingBoxLeft + face.slant * d + pen),
          right:Math.max(m.width,m.actualBoundingBoxRight + face.slant * a + pen) + (accent ? face.em * .16 : pad),
          ascent:a + pen + (accent ? face.em * .08 : pad), descent:d + pen + pad
        };
        if (value.length <= 256 && cache.size < 3000) cache.set(id,metrics);
      }
      return { value, style, face, ...metrics };
    }
    const sample = measure("Ау",plain);
    const empty = first => ({
      indent:first ? indent : 0, parts:[], advance:0, left:0, right:0, ascent:0, descent:0,
      em:px, gaps:0, underline:false, highlight:false
    });
    let line = empty(true);
    // The advance of italic letters can be smaller than the ink they occupy.
    // Account for overhang at both edges, not just on the first and last run.
    function fits(parts) {
      let { advance, left, right } = line;
      for (const part of parts) {
        left = Math.max(left, part.left - advance);
        right = Math.max(right, advance + part.right);
        advance += part.width;
      }
      return left + right + line.indent + 2 * guard <= width;
    }
    function add(parts) {
      for (const part of parts) {
        line.left = Math.max(line.left, part.left - line.advance);
        line.right = Math.max(line.right, line.advance + part.right);
        line.ascent = Math.max(line.ascent,part.ascent);
        line.descent = Math.max(line.descent,part.descent);
        line.em = Math.max(line.em,part.face.em);
        if (part.style.underline) line.underline = true;
        if (part.style.highlight) line.highlight = true;
        line.advance += part.width;
        line.parts.push(part);
      }
    }
    function append(last) {
      const prev = lines.at(-1);
      line.last = last;
      if (!line.ascent && !line.descent) {
        line.ascent = sample.ascent;
        line.descent = sample.descent;
      }
      if (line.underline) {
        line.underlineY = line.descent + Math.max(.65, line.em * .04);
        line.thickness = Math.max(1,line.em * .045);
        line.descent = line.underlineY + line.thickness;
      }
      if (line.highlight) {
        const pad = line.em * .055;
        line.ascent = Math.max(line.ascent,sample.ascent) + pad;
        line.descent = Math.max(line.descent,sample.descent) + pad;
      }
      const left = guard + line.indent + line.left;
      const free = Math.max(0,width - left - line.right - guard);
      line.x = left + (sheet.align === "right" ? free : sheet.align === "center" ? free / 2 : 0);
      line.extra = sheet.align === "justify" && !last && line.gaps ? free / line.gaps : 0;
      // Respect explicit paragraph spacing even in compact mode. An explicit
      // line height may grow to keep ink apart, but is never silently reduced.
      const em = Math.max(line.em,prev?.em || px);
      const gap = line.ascent + em * .12;
      const space = prev?.last ? after : 0;
      line.baseline = prev ? Math.max(prev.baseline + em * leading, bottom + gap) + space : line.ascent + guard;
      line.tight = !compact || sheet.leading || !prev ? line.baseline :
        Math.max(prev.tight + em * (line.parts.length && prev.parts.length ? 1.10 : .78), tightBottom + gap) + space;
      bottom = line.baseline + line.descent;
      tightBottom = line.tight + line.descent;
      lines.push(line);
      line = empty(last);
      return tightBottom + guard <= height;
    }
    // Split an exceptional unbroken word on complete graphemes. Search per
    // fragment, shaping each candidate as one string to preserve kerning.
    function breakWord(token) {
      for (const part of token.parts) {
        const { value, style } = part;
        const whole = measure(value,style);
        if (fits([whole])) { add([whole]); continue; }
        const offsets = part.cuts ||= Album.graphemeCuts(value);
        const end = offsets.length - 1;
        let begin = 0;
        while (begin < end) {
          let low = begin, high = Math.min(end,begin+1), best;
          // Find a close upper bound before bisecting very long strings.
          while (low < high) {
            const candidate = measure(value.slice(offsets[begin],offsets[high]),style);
            if (!fits([candidate])) break;
            best = candidate;
            low = high;
            high = Math.min(end,begin + 2 * (high - begin));
          }
          while (low + 1 < high) {
            const mid = (low + high) >> 1;
            const candidate = measure(value.slice(offsets[begin],offsets[mid]),style);
            if (fits([candidate])) { best = candidate; low = mid; }
            else high = mid;
          }
          if (best) { add([best]); begin = low; }
          else if (!line.parts.length) return false;
          if (begin < end && !append(false)) return false;
        }
      }
      return true;
    }
    for (const paragraph of paragraphs) {
      let gap;
      for (const token of paragraph) {
        const parts = token.parts.map(p => measure(p.value,p.style));
        if (token.space) { gap = parts; continue; }
        if (fits(gap ? gap.concat(parts) : parts)) {
          if (gap) {
            if (line.parts.length) {
              gap.at(-1).expand = true;
              line.gaps++;
            }
            add(gap);
          }
          add(parts);
        } else {
          if (line.parts.length && !append(false)) return null;
          if (fits(parts)) add(parts);
          else if ((pt !== sheet.size && pt > 14) || !breakWord(token)) return null;
        }
        gap = null;
      }
      if (!append(true)) return null;
    }
    if (bottom + guard > height) {
      const amount = (bottom + guard - height) / (bottom - tightBottom);
      for (const row of lines) row.baseline += amount * (row.tight - row.baseline);
      bottom = height - guard;
    }
    return { lines, bottom:bottom + guard, pt };
  }

  function draw(ctx, result, x, y) {
    const ink = ctx.fillStyle;
    let font;
    ctx.save();
    ctx.lineJoin = "round";
    for (const line of result.lines) {
      const base = y + line.baseline;
      let left = x + line.x;
      // Paint highlights first, so the next highlight never covers the
      // preceding letter's italic overhang.
      for (const part of line.parts) {
        const advance = part.width + (part.expand ? line.extra : 0);
        part.x = left;
        part.end = left + advance;
        left = part.end;
        if (!part.style.highlight) continue;
        const start = Math.floor(part.x - part.left);
        const end = Math.ceil(Math.max(left, part.x + part.right));
        ctx.fillStyle = part.style.highlight;
        ctx.fillRect(start, base - line.ascent, end - start, line.ascent + line.descent);
      }
      for (const { shape, face, style, x:start, end } of line.parts) {
        const color = style.color || (style.highlight ? Album.captionColors(style.highlight).color : ink);
        ctx.fillStyle = color;
        if (style.underline) ctx.fillRect(start,base + line.underlineY,end - start,line.thickness);
        if (shape[0] === " ") continue;
        if (font !== face.font) ctx.font = font = face.font;
        if (face.slant) {
          ctx.save();
          ctx.translate(start,base);
          ctx.transform(1,0,-face.slant,1,0,0);
        }
        const dx = face.slant ? 0 : start, dy = face.slant ? 0 : base;
        if (face.stroke) {
          ctx.strokeStyle = color;
          ctx.lineWidth = face.stroke;
          ctx.strokeText(shape,dx,dy);
        }
        ctx.fillText(shape,dx,dy);
        if (face.slant) ctx.restore();
      }
    }
    ctx.restore();
  }
  return { fonts, defaultLeading, prepare, layout, draw };
})();
