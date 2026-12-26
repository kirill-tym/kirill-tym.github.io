"use strict";

// Plan at print resolution once. A preview, a single JPEG, a PDF and a print
// job all draw the very same placed lines and image frames from that plan.
const JournalLayout = (() => {
  const styles = {
    literary:{ name:"Роман", page:"#fffcf5", cloth:"#f7efde", ink:"#352d24", soft:"#725f50", accent:"#9a422a",
      trim:"#c89e79", display:"620 @px Literata", body:"430 @px Literata" },
    film:{ name:"Плёнка", page:"#ffffff", cloth:"#192729", ink:"#182729", soft:"#506264", accent:"#a13921",
      trim:"#b7c0bf", display:"800 @px Manrope", body:"510 @px Manrope" },
    letters:{ name:"Письма", page:"#fcfcf6", cloth:"#e4eadf", ink:"#253f38", soft:"#586858", accent:"#315e4d",
      trim:"#96b09f", display:'400 @px "Marck Script"', body:"430 @px Literata" }
  };
  const font = (recipe, size) => recipe.replace("@", size.toFixed(2));
  const sans = "680 @px Manrope";
  const point = Album.dpi / 72;
  const split = globalThis.Intl?.Segmenter && new Intl.Segmenter("ru", { granularity:"grapheme" });
  function* graphemes(word) {
    if (split) for (const part of split.segment(word)) yield part.segment;
    else yield* word;
  }
  // Keep common short Russian prepositions attached to the next word, while
  // leaving hard paragraph breaks and the user's punctuation intact.
  const bind = line => line.trim().replace(/(^|\s)(в|и|а|с|у|к|о|за|на|не|со|из|по|от|до|об|во|но|для|—|–) (?=\S)/giu, "$1$2\u00a0");
  function wrap(ctx, value, width) {
    if (!JournalData.visible(value)) return [];
    const lines = [];
    const fits = text => {
      const m = ctx.measureText(text);
      return Math.max(m.width, (m.actualBoundingBoxRight || 0) + Math.max(0, m.actualBoundingBoxLeft || 0)) <= width;
    };
    let current = "";
    for (const word of bind(value).split(/[ \t]+/)) {
      if (!word) continue;
      const joined = current ? current + " " + word : word;
      if (fits(joined)) { current = joined; continue; }
      if (current) lines.push(current);
      if (fits(word)) { current = word; continue; }
      current = "";
      for (const letter of graphemes(word)) {
        if (current && !fits(current + letter)) {
          lines.push(current);
          current = "";
        }
        current += letter;
      }
    }
    if (current) lines.push(current);
    // A final isolated word makes a short caption look lopsided. Move only
    // whole groups from the penultimate line. Never change the page count.
    if (lines.length > 1) {
      let before = lines.at(-2), last = lines.at(-1);
      const measure = value => ctx.measureText(value).width;
      const target = width*.35;
      while (measure(last) < target) {
        const at = before.lastIndexOf(" ");
        if (at < 1) break;
        const left = before.slice(0,at);
        const right = before.slice(at+1) + " " + last;
        if (!fits(right) || Math.min(measure(left),measure(right)) <= measure(last)) break;
        before = left;
        last = right;
      }
      lines[lines.length-2] = before;
      lines[lines.length-1] = last;
    }
    return lines;
  }
  function aspect(card) {
    const ratio = (card.width || 1) / (card.height || 1);
    return card.rotate % 2 ? 1 / ratio : ratio;
  }
  function inside(box, ratio) {
    const width = Math.min(box.width, box.height * ratio);
    const height = width / ratio;
    return { x:box.x + (box.width-width)/2, y:box.y + (box.height-height)/2, width, height };
  }
  function paperSize(format) {
    const [widthMM, heightMM] = format === "photo" ? [100,148] : [148,210];
    return { widthMM, heightMM, width:Album.toPixels(widthMM), height:Album.toPixels(heightMM), landscape:false };
  }

  function make(stories, photos, input) {
    const config = JournalData.book(input);
    if (!stories.length) throw new Error("Выбери хотя бы одну запись.");
    const size = paperSize(config.format);
    const { width:W, height:H } = size;
    const design = styles[config.theme];
    const film = config.theme === "film", letters = config.theme === "letters";
    const paper = config.white ? "#ffffff" : design.page;
    const pages = [], missing = new Set();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Закрой лишние окна, чтобы освободить память для книги.");
    const m = W / 100;
    const unit = m * (config.format === "photo" ? 1 : .88);
    const pad = (film ? 7.8 : 8.6) * m, inner = config.binding ? 2.7*m : 0;
    const wide = W-2*pad-inner;
    const top = (film ? .07 : .079) * H;
    const bottom = H * (config.numbers ? .896 : .927);
    const stream = config.size * point, step = stream * config.spacing;
    const bodyFont = font(design.body, stream);
    const metaSize = 2.45 * unit;
    const titleSize = (letters ? 8.6 : film ? 7.55 : 6.9) * unit;
    const available = new Map();
    for (const story of stories) for (const id of story.photos) {
      const photo = photos.get(id);
      if (!photo || photo.textSheet) missing.add(id);
      else available.set(id, photo);
    }
    const photoIds = [...available.keys()];
    stories = stories.filter(e => JournalData.visible(e.title) || JournalData.visible(e.text) || e.photos.some(id => available.has(id)));
    if (!stories.length) throw new Error("Фотографии недоступны. Верни их из корзины или добавь текст.");
    const years = [...new Set(stories.filter(s => s.date && config.dates).map(s => s.date.slice(0,4)))].sort();
    const period = years.length <= 1 ? years.join("") : years[0] + " — " + years.at(-1);
    const title = config.title || "Мой дневник";
    const page = (type, entry = null) => {
      const index = pages.length;
      const left = pad + (index % 2 ? 0 : inner);
      const box = { type, index, entryId:entry?.id, x:left, w:wide, mid:left+wide/2,
        paper:type === "cover" && !config.white ? design.cloth : paper, ops:[] };
      pages.push(box);
      return box;
    };
    function text(p, value, fontName, color, x, y, width, align = "left", role = "note", tracking = 0) {
      if (value) p.ops.push({ kind:"text", value, font:fontName, color, x, y, width, align, role, tracking });
    }
    function rule(p, x, y, length, color = design.trim, weight = .16*m) {
      p.ops.push({ kind:"rect", x, y, width:length, height:weight, color });
    }
    function mark(p, x, y, scale, color) {
      p.ops.push({ kind:"mark", theme:config.theme, color, x, y, scale });
    }
    function photo(p, id, frame) {
      const ratio = aspect(available.get(id));
      p.ops.push({ kind:"photo", id, frame:config.crop ? frame : inside(frame, ratio) });
    }
    function block(value, recipe, initial, width, limit) {
      if (!value) return { height:0, lines:[] };
      let scale = initial;
      for (;;) {
        ctx.font = font(recipe, scale);
        const lines = wrap(ctx, value, width - .04*scale);
        const leading = scale * 1.26;
        const height = leading * lines.length;
        if (height <= limit || scale <= point * 3.2) return { lines, height, scale, leading, font:ctx.font };
        scale *= .944;
      }
    }
    function place(p, block, x, y, width, color, centered = false, role = "title") {
      block.lines.forEach((line, i) => text(p, line, block.font, color, x, y + block.scale * .96 + block.leading*i,
        width, centered ? "center" : "left", role));
      return y + block.height;
    }
    function small(p, label, x, y, width, align = "left", color = design.soft) {
      text(p, label.toLocaleUpperCase("ru-RU"), font(sans, metaSize*.94), color, x, y, width, align, "label", metaSize*.125);
    }
    // Title page. Only the chosen title, subtitle, optional dates and image
    // belong on paper. No buttons, sticky tape or screen textures are printed.
    function cover() {
      const p = page("cover");
      const inverse = film && !config.white;
      const ink = inverse ? "#fffdf6" : design.ink;
      const trim = inverse ? "#dbb58e" : design.accent;
      const subtle = inverse ? "#c2d0cb" : design.soft;
      const id = config.coverId === "-" ? "" : available.has(config.coverId) ? config.coverId : photoIds[0];
      const centered = !film;
      const w = W - 2*pad;
      const x = centered ? W/2 : pad;
      const heading = block(title, design.display, (letters ? 11.4 : film ? 10.4 : 9.1)*unit, w, .237*H);
      const caption = block(config.subtitle, "580 @px Manrope", 3.05*unit, w, .123*H);
      const gap = caption.height ? 2.55*m : 0;
      const textHeight = heading.height + gap + caption.height;
      let y = id ? H*.074 : (H-textHeight)*.45;
      if (!id) {
        mark(p, W/2, y - .088*H, 13*m, trim);
        rule(p, pad, .086*H, w, trim);
      }
      y = place(p, heading, x, y, w, ink, centered);
      y = place(p, caption, x, y+gap, w, subtle, centered, "subtitle");
      if (id) {
        const area = { x:pad, y:y+4.8*m, width:w, height:H*.861-y-4.8*m };
        const frame = config.crop ? area : inside(area, aspect(available.get(id)));
        if (!film && !letters) {
          const edge = 1.22*m;
          p.ops.push({ kind:"outline", x:frame.x-edge, y:frame.y-edge, width:frame.width+2*edge,
            height:frame.height+2*edge, color:design.trim, weight:.12*m });
        }
        photo(p, id, frame);
      }
      const footerY = H*.93;
      if (film) {
        rule(p, pad, footerY-4.75*m, w, trim);
        small(p, period, pad, footerY, w*.78, "left", ink);
        mark(p, W-pad-4*m, footerY-1*m, 7*m, trim);
      } else {
        if (id) mark(p, W/2, footerY-(period ? 2.3*m : .8*m), 8.8*m, trim);
        if (period) small(p, period, W/2, footerY+3.45*m, w, "center", trim);
        if (!id) rule(p, pad, H*.903, w, trim);
      }
    }
    if (config.cover) cover();

    // Reserve the contents pages first, so binding margins and page references
    // can be assigned without a second text layout pass.
    const contents = [];
    const chapterName = story => JournalData.titleOf(config.dates ? story : { ...story,date:"" });
    if (config.contents) {
      const rowHeight = 9.3*unit;
      const start = top + 20*unit;
      const capacity = Math.max(1, Math.floor((bottom-start)/rowHeight));
      for (let i=0; i<stories.length; i+=capacity) {
        const p = page("contents");
        text(p, "Содержание", font(design.display, 7.3*unit), design.ink, p.x, top + 6*m, wide);
        rule(p, p.x, top + 11.8*m, wide);
        for (const [j,story] of stories.slice(i, i+capacity).entries()) {
          const y = start + rowHeight*j;
          const label = chapterName(story);
          const name = font(design.body, 3.46*unit);
          ctx.font = name;
          const limit = wide-12*m;
          let value = label;
          // A very small width adjustment keeps a complete last letter or emoji.
          if (ctx.measureText(value).width > limit*1.06) {
            value = "";
            let length = 0;
            for (const part of graphemes(label)) {
              if (ctx.measureText(value + part + "…").width > limit) break;
              value += part;
              length++;
            }
            value = JournalData.shorten(label,length);
          }
          text(p, value, name, design.ink, p.x, y, limit);
          rule(p, p.x, y + rowHeight*.38, wide, design.trim, .083*m);
          contents.push({ p, y, story });
        }
      }
    }

    function albumArt(p, ids, box) {
      if (ids.length === 1) { photo(p, ids[0], box); return; }
      const gap = 1.8*m;
      // Choose the row breaks which occupy the largest print area while
      // keeping the complete photograph and a common baseline within a row.
      const ratios = ids.map(id => aspect(available.get(id)));
      let best;
      const divisions = ids.length === 4 ? [[2,2],[1,2,1],[1,3],[3,1],[4],[1,1,1,1]] :
        ids.length === 3 ? [[1,2],[2,1],[3],[1,1,1]] : [[2],[1,1]];
      for (const counts of divisions) {
        const heights = [], widths = [];
        let i = 0;
        for (const n of counts) {
          const row = ratios.slice(i,i+n);
          const h = (box.width - (n-1)*gap)/row.reduce((a,b)=>a+b,0);
          widths.push(row.map(r => r*h));
          heights.push(h);
          i += n;
        }
        const scale = Math.min(1, (box.height - (counts.length-1)*gap)/heights.reduce((a,b)=>a+b,0));
        const area = heights.reduce((sum,h,j) => sum + h * (box.width - (counts[j]-1)*gap),0) * scale * scale;
        const score = area * (1 - .06*(counts.length-1));
        if (!best || score > best.score) best = { counts, widths, heights, scale, score };
      }
      const { counts, widths, heights, scale } = best;
      const total = heights.reduce((a,b)=>a+b,0)*scale + (counts.length-1)*gap;
      let y = box.y + (config.crop ? 0 : (box.height-total)/2), i = 0;
      counts.forEach((n, row) => {
        const h = config.crop ? (box.height-(counts.length-1)*gap)/counts.length : heights[row]*scale;
        const occupied = (box.width-(n-1)*gap)*scale + (n-1)*gap;
        let x = box.x + (config.crop ? 0 : (box.width-occupied)/2);
        for (let j=0; j<n; j++) {
          const w = config.crop ? (box.width-(n-1)*gap)/n : widths[row][j]*scale;
          photo(p, ids[i++], { x,y,width:w,height:h });
          x += w+gap;
        }
        y += h+gap;
      });
    }

    const starts = new Map();
    for (const entry of stories) {
      const ids = entry.photos.filter(id => available.has(id));
      const when = config.dates ? Album.formatDate(entry.date) : "";
      const datePlace = [entry.author, when, entry.place].filter(Boolean).join("   ·   ");
      const meta = block(datePlace.toLocaleUpperCase("ru-RU"), sans, metaSize, wide, .1*H);
      const heading = block(entry.title, design.display, titleSize, wide, .25*H);
      const between = meta.height && heading.height ? 1.95*m : 0;
      const headHeight = meta.height + between + heading.height;
      const gap = headHeight ? 3.45*m : 0;
      const align = letters ? "center" : "left";
      const head = (p, y) => {
        const x = align === "center" ? p.mid : p.x;
        if (film && meta.height) {
          rule(p, p.x, y - m*1.25, p.w, design.accent, m*.27);
        }
        y = place(p, meta, x, y, wide, design.accent, letters, "date");
        return place(p, heading, x, y+between, wide, design.ink, letters);
      };
      ctx.font = bodyFont;
      const paragraphs = entry.text.trim().split(/[\n\u2028\u2029]/).map(t => wrap(ctx, t, wide - stream*.09));
      // Blank lines become paragraph spacing. Consecutive blank lines never
      // consume a page, and a new page never starts with empty space.
      const chunks = [];
      let extra = 0;
      for (const lines of paragraphs) {
        if (!lines.length) { extra = Math.min(1.5, extra + .62); continue; }
        chunks.push({ lines, before:chunks.length ? extra*step : 0 });
        extra = 0;
      }
      const bodyHeight = chunks.reduce((sum, c) => sum+c.before+c.lines.length*step, 0);
      const headAndBody = headHeight + (bodyHeight ? gap : 0) + bodyHeight;
      const room = bottom-top;
      const artGap = 5.4*m;
      const remaining = room - headAndBody - artGap;
      const artMin = ids.length > 2 ? .48*room : ids.length === 1 && aspect(available.get(ids[0])) < .95 ? .42*room : .29*room;
      const plate = ids.length && bodyHeight && (config.plates || remaining < artMin);
      starts.set(entry.id, pages.length);
      if (plate) {
        const p = page("plate",entry);
        albumArt(p, ids, { x:p.x, y:top, width:wide, height:room });
      }
      let p = page("story",entry);
      let y = top;
      if (ids.length && !plate) {
        const h = Math.max(0, headAndBody ? remaining : room);
        const artFirst = !film || !headHeight;
        const a = { x:p.x, y:artFirst ? top : top+headHeight+artGap, width:wide, height:h };
        // With a short title and a landscape frame, centre the whole group
        // rather than leaving a large empty band between image and type.
        if (!config.crop && ids.length === 1) {
          const natural = inside(a, aspect(available.get(ids[0])));
          y += (h-natural.height)/2;
          a.height = natural.height;
          a.y = y + (artFirst ? 0 : headHeight+artGap);
        }
        albumArt(p, ids, a);
        if (artFirst) {
          if (headHeight) head(p, a.y+a.height+artGap);
          y = a.y+a.height+artGap+headHeight+gap;
        } else {
          head(p,y);
          y = a.y+a.height+gap;
        }
      } else {
        if (headAndBody < room*.68) y += (room-headAndBody)*.36;
        if (headHeight) y = head(p,y) + gap;
      }
      const next = () => {
        p = page("story",entry);
        y = top;
      };
      for (const {lines,before} of chunks) {
        if (y > top) y += before;
        let i=0;
        while (i < lines.length) {
          let count = Math.floor((bottom-y+.04)/step);
          const left = lines.length-i;
          if (count <= 0 || count === 1 && left > 1) { next(); continue; }
          if (left-count === 1 && count > 2) count--;
          count = Math.min(count, left);
          for (const value of lines.slice(i, i+count)) {
            text(p, value, bodyFont, design.ink, p.x, y+stream*.85+(step-stream)*.42, wide, "left", "body");
            y += step;
          }
          i += count;
          if (i < lines.length) next();
        }
      }
      if (bodyHeight && bottom-y > 11*m && !film) mark(p, p.mid, Math.min(bottom-4*m,y+7.3*m), 7.2*m, design.accent);
    }
    if (!starts.size) throw new Error("Фотографии недоступны. Верни их из корзины или добавь текст.");
    for (const { p, y, story } of contents) {
      if (!starts.has(story.id)) continue;
      const index = starts.get(story.id);
      text(p, String(index+1), font(sans, 3.05*unit), design.accent, p.x+wide, y, 10*m, "right");
    }

    if (config.numbers) for (const p of pages) {
      if (p.type === "cover") continue;
      const left = p.index % 2 === 1;
      const y = H*.943;
      const pos = p.x + (left ? 0 : wide);
      if (film) rule(p, p.x, y - m*4.9, wide, design.trim, .14*m);
      text(p, String(p.index+1).padStart(2,"0"), font(sans, 2.72*unit), design.accent,
        pos,y,12*m,left ? "left" : "right","folio");
      ctx.font = font(sans, metaSize*.94);
      const span = wide-22*m;
      const main = title.toLocaleUpperCase("ru-RU");
      const width = ctx.measureText(main).width + main.length * metaSize*.13;
      const running = width < span ? main : period;
      if (running) small(p, running, p.x + (left ? wide : 0), y, span, left ? "right" : "left");
      if (!film) rule(p, left ? pos + 8.3*m : pos - 15.5*m, y - .84*m, 7.2*m, design.trim);
    }
    const chapters = stories.map(story => ({ title:chapterName(story), page:starts.get(story.id) }));
    return { ...size, pages, photos:available, missing, config, starts, chapters };
  }

  // Small printer's ornaments, drawn directly as vectors on the page.
  function ornament(ctx, op) {
    ctx.save();
    ctx.translate(op.x, op.y);
    ctx.scale(op.scale/100, op.scale/100);
    ctx.lineCap = "round";
    ctx.strokeStyle = ctx.fillStyle = op.color;
    ctx.lineWidth = 2.45;
    const line = path => ctx.stroke(new Path2D(path));
    if (op.theme === "letters") {
      line("M-45 15 Q0 13 37 -18 M-27 13Q-25 -8 -8 -7 Q-13 10 -27 13 M-6 6 Q10 21 24 8 Q9 0 -6 6 M8 0 Q6 -21 23 -23 Q22 -9 8 0 M26 -10 Q45 -11 48 -23 Q35 -24 26 -10");
    } else if (op.theme === "film") {
      for (const x of [-42,-10,22]) ctx.fillRect(x,-8,19,16);
    } else {
      ctx.beginPath();
      ctx.arc(5,-5,12,0,Math.PI*2);
      ctx.fill();
      line("M-49 8 -23 -12 8 9 M-4 2 21 -10 49 8 M-48 9H48 M-23 16H27 M-9 23H8");
    }
    ctx.restore();
  }
  function drawLine(ctx, op) {
    ctx.font = op.font;
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = op.color;
    ctx.textAlign = op.align;
    if ("letterSpacing" in ctx) ctx.letterSpacing = op.tracking + "px";
    ctx.fillText(op.value, op.x, op.y, op.width);
  }
  async function draw(plan, index, canvas, { source = sourceImage, signal } = {}) {
    const p = plan.pages[index];
    if (!p) throw new Error("Этой страницы нет в книге.");
    if (canvas.width !== plan.width) canvas.width = plan.width;
    if (canvas.height !== plan.height) canvas.height = plan.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Не хватает памяти для страницы. Закрой лишние окна и попробуй снова.");
    ctx.fillStyle = p.paper;
    ctx.fillRect(0,0,plan.width,plan.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const warnings = [];
    for (const op of p.ops) {
      switch (op.kind) {
        case "photo": {
          const card = plan.photos.get(op.id);
          const image = await source(card);
          if (signal?.aborted) throw new DOMException("Отменено", "AbortError");
          const placement = Album.drawPhoto(ctx, image, { ...card, fit:plan.config.crop ? "cover" : "contain", zoom:1 }, op.frame, p.paper);
          if (Math.min(op.frame.width,op.frame.height)<Album.toPixels(5)) {
            warnings.push("Фото получится очень узким. Проверь рамку или помести его в отдельную запись.");
          }
          if (placement.ppi < 180) warnings.push("Фото может получиться нечётким. Проверь его в увеличении.");
          break;
        }
        case "text": drawLine(ctx, op); break;
        case "mark": ornament(ctx,op); break;
        case "outline":
          ctx.lineWidth = op.weight;
          ctx.strokeStyle = op.color;
          ctx.strokeRect(op.x,op.y,op.width,op.height);
          break;
        case "rect":
          ctx.fillStyle = op.color;
          ctx.fillRect(op.x,op.y,op.width,op.height);
          break;
      }
    }
    return [...new Set(warnings)];
  }
  return { make, draw, paperSize, styles };
})();
