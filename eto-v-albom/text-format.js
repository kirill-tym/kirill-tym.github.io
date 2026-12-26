"use strict";

// A textarea owns the text, including IME, clipboard and accessibility. Only
// the intervals move here. The preview and printed page use the same runs.
const TextFormat = (() => {
  const keys = ["bold", "italic", "underline", "heading", "color", "highlight"];
  const limit = 1000;
  const same = (a, b) => keys.every(key => (a[key] || null) === (b[key] || null));
  function append(out, start, end, style) {
    if (start >= end || !style || !keys.some(key => style[key])) return;
    const last = out.at(-1);
    if (last?.end === start && same(last, style)) last.end = end;
    else {
      const run = { start, end };
      for (const key of keys) if (style[key]) run[key] = style[key];
      out.push(run);
    }
  }

  // Visit the selected pieces and the gaps between them. A partially bold
  // selection should become wholly bold on the first press, plain on the next.
  function pieces(runs, from, to, visit) {
    let at = from;
    for (const run of runs) {
      if (run.start >= to) break;
      if (run.end <= at) continue;
      if (run.start > at) visit(at, run.start, {});
      at = Math.min(to, run.end);
      visit(Math.max(from, run.start), at, run);
    }
    if (at < to) visit(at, to, {});
  }
  function coverage(runs, from, to) {
    const marks = {};
    pieces(runs, from, to, (start, end, style) => {
      for (const key of keys) {
        if (start === from) marks[key] = style[key];
        else if (marks[key] !== style[key]) marks[key] = "mixed";
      }
    });
    return marks;
  }
  function restyle(runs, from, to, key, value) {
    const out = [];
    for (const run of runs) append(out, run.start, Math.min(from, run.end), run);
    if (key) pieces(runs, from, to, (a, b, style) => append(out, a, b, { ...style, [key]: value }));
    for (const run of runs) append(out, Math.max(to, run.start), run.end, run);
    return out;
  }

  // Use the pre-input selection to disambiguate repeated characters. If a
  // keyboard replaced more than that (autocorrect, dictation, emoji), derive
  // the changed range from the common prefix and suffix around the new caret.
  function difference(old, text, selection, caret) {
    const delta = text.length - old.length;
    if (selection) {
      const { start, end } = selection;
      if (end + delta >= start && old.slice(0, start) === text.slice(0, start) &&
          old.slice(end) === text.slice(end + delta)) return { start, end, text: text.slice(start, end + delta) };
    }
    let start = 0, end = old.length;
    const max = Math.min(old.length, text.length);
    const boundary = caret >= delta && old.slice(caret - delta) === text.slice(caret)
      ? Math.min(caret, caret - delta) : max;
    while (start < boundary && old[start] === text[start]) start++;
    while (end > start && end + delta > start && old[end - 1] === text[end + delta - 1]) end--;
    return { start, end, text: text.slice(start, end + delta) };
  }

  // One pass for typing, pasting and a list with many noncontiguous prefixes.
  // All edit positions refer to the old text, never to partially edited text.
  function remap(runs, length, edits) {
    if (!runs.length) return [];
    const out = [];
    let cursor = 0, index = 0, shift = 0;
    function retain(stop) {
      while (index < runs.length) {
        const run = runs[index];
        if (run.start >= stop) break;
        append(out, Math.max(cursor, run.start) + shift, Math.min(stop, run.end) + shift, run);
        if (run.end > stop) break;
        index++;
      }
    }
    for (const edit of edits) {
      retain(edit.start);
      const offset = edit.start + shift;
      append(out, offset, offset + edit.text.length, edit.style);
      shift += edit.text.length - (edit.end - edit.start);
      cursor = edit.end;
    }
    retain(length);
    return out;
  }
  function replaceRuns(sheet, runs) {
    const clean = Album.cleanRuns(runs, sheet.text);
    if (clean.length) sheet.runs = clean;
    else delete sheet.runs;
  }
  // A four-digit year followed by a period is a common start to a memoir.
  // Keep it as text when switching list styles.
  const prefix = /^([ \t]*)(?:(•)|([1-9]\d{0,2})\.)[ \t]/;
  function listChanges(text, from, to, numbered) {
    const start = from ? text.lastIndexOf("\n", from - 1) + 1 : 0;
    const next = text.indexOf("\n", Math.max(from, to - 1));
    const end = next === -1 ? text.length : next;
    const lines = [];
    let offset = start;
    for (const line of text.slice(start, end).split("\n")) {
      if (line.trim()) {
        const mark = line.match(prefix);
        const indent = mark?.[1] ?? line.match(/^[ \t]*/)[0];
        lines.push({ start: offset + indent.length, end: offset + (mark?.[0].length ?? indent.length),
          matching: !!mark?.[numbered ? 3 : 2] });
      }
      offset += line.length + 1;
    }
    const remove = lines.every(line => line.matching);
    return lines.map((line, i) => ({ start: line.start, end: line.end,
      text: remove ? "" : numbered ? (i + 1) + ". " : "• " }));
  }

  const inks = [
    ["#24354b", "Графит"], ["#b64129", "Терракота"], ["#a03665", "Ягода"],
    ["#6a4396", "Слива"], ["#215da2", "Синий"], ["#18705b", "Хвоя"]
  ];
  const markers = [
    ["#ffe993", "Лимон"], ["#ffcbac", "Персик"], ["#ffbfd2", "Роза"],
    ["#e1d1fa", "Сирень"], ["#bfe2ff", "Небо"], ["#bcebd7", "Мята"]
  ];
  const spaces = [
    ["leading", "Между строками", 1, 2.5, .05],
    ["indent", "Первая строка", 0, 15, .5],
    ["paragraph", "После абзаца", 0, 12, .5]
  ];
  const number = value => String(value).replace(".", ",");
  function mount({ dialog, body, read, change, restore, reveal, notice }) {
    const pro = () => dialog.dataset.mode === "text-pro";
    const editable = () => dialog.open && !body.readOnly && !dialog.inert && !!read();
    const practiceBold = () => dialog.open && body.readOnly && pro() && body.selectionEnd > body.selectionStart;
    const element = (name, id, label = "") => {
      const el = document.createElement(name);
      if (id) el.id = id;
      if (label) el.textContent = label;
      return el;
    };
    const svg = path => {
      const ns = "http://www.w3.org/2000/svg";
      const el = document.createElementNS(ns, "svg"), shape = document.createElementNS(ns, "path");
      el.setAttribute("viewBox", "0 0 24 24");
      el.setAttribute("aria-hidden", "true");
      shape.setAttribute("d", path);
      el.append(shape);
      return el;
    };
    const button = (id, title, icon, action, shortcut = "") => {
      const el = element("button", id && "tf-" + id);
      el.type = "button";
      el.title = title + (shortcut ? " · " + shortcut : "");
      el.setAttribute("aria-label", title);
      if (shortcut) el.setAttribute("aria-keyshortcuts", shortcut.replace("Ctrl", "Control") + " " + shortcut.replace("Ctrl", "Meta"));
      el.append(icon);
      el.onclick = () => { if ((editable() && pro()) || (id === "bold" && practiceBold())) action(); };
      return el;
    };
    const group = (id, label) => {
      const block = element("div", id);
      block.setAttribute("role", "group");
      block.setAttribute("aria-label", label);
      return block;
    };
    const panel = group("text-format", "Оформление текста");
    const ribbon = element("div", "tf-ribbon"), tools = {};
    for (const [key, label, glyph, shortcut] of [
      ["bold", "Полужирный", "Ж", "Ctrl+B"], ["italic", "Курсив", "К", "Ctrl+I"],
      ["underline", "Подчёркнутый", "Ч", "Ctrl+U"], ["heading", "Заголовок", "H1", "Ctrl+Alt+1"]
    ]) {
      tools[key] = button(key, label, glyph, () => format(key), shortcut);
      ribbon.append(tools[key]);
    }
    const palette = group("tf-palette", "Оттенки");
    palette.hidden = true;
    for (const [key, label, icon] of [
      ["color", "Цвет текста", "А"],
      ["highlight", "Цвет выделения", svg("m5 12 7 7 9-10-6-6zM6 13l-3 4 4 3 4-3M3 21h9")]
    ]) {
      tools[key] = button(key, label, icon, () => choose(key));
      tools[key].setAttribute("aria-controls", palette.id);
      tools[key].setAttribute("aria-expanded", "false");
      ribbon.append(tools[key]);
    }
    const bullets = button("bullets", "Маркированный список",
      svg("M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1"), () => list(false), "Ctrl+Shift+8");
    const numbered = button("numbered", "Нумерованный список",
      svg("M10 6h11M10 12h11M10 18h11M3 4l2-1v6M3 9h4M3 15c0-3 5-3 4 0l-4 5h4"), () => list(true), "Ctrl+Shift+7");
    ribbon.append(bullets, numbered);
    panel.append(ribbon, palette);
    body.before(panel);
    const footer = group("tf-footer", "Выделение и история");
    const target = button("target", "Выделить весь текст", "", () => {
      const { start, end } = selection();
      body.focus({ preventScroll: true });
      if (end > start) body.setSelectionRange(end, end);
      else body.select();
      syncSelection();
    });
    const clear = button("clear", "Снять оформление", svg("m3 14 10-11 8 7-10 11H9zM7 10l8 7M10 21h11"),
      () => format(null), "Ctrl+\\");
    clear.append("Снять стиль");
    const undo = button("undo", "Отменить", useIcon("undo"), () => history(false), "Ctrl+Z");
    const redo = button("redo", "Повторить", useIcon("undo"), () => history(true), "Ctrl+Shift+Z");
    footer.append(target, clear, undo, redo);
    body.after(footer);
    const justify = button("justify", "Выровнять по ширине", svg("M4 5h16M4 10h16M4 15h16M4 20h16"), () => {});
    justify.dataset.align = "justify";
    dialog.querySelector("[data-align=right]").after(justify);

    const paragraphs = element("details", "tf-paragraphs");
    const summary = element("summary"), brief = element("span", "tf-brief");
    summary.append(svg("M4 3v18M1 6l3-3 3 3M1 18l3 3 3-3M10 5h12M10 12h12M10 19h12"), "Абзац и интервалы", brief);
    paragraphs.append(summary);
    const sliders = {};
    for (const [key, label, min, max, step] of spaces) {
      const row = element("label"), input = element("input", "tf-" + key);
      const value = element("span");
      Object.assign(input, { type: "range", min, max, step });
      input.setAttribute("aria-label", label);
      row.append(label, input, value);
      paragraphs.append(row);
      sliders[key] = { input, value };
      input.oninput = () => {
        if (!editable() || !pro()) return;
        if (input.valueAsNumber) read()[key] = input.valueAsNumber;
        else delete read()[key];
        notify(key);
      };
    }
    const standard = button("standard", "Вернуть интервалы по шрифту и убрать отступы", "По умолчанию", () => {
      for (const [key] of spaces) delete read()[key];
      notify();
    });
    paragraphs.append(standard);
    dialog.querySelector(".text-margins").before(paragraphs);
    paragraphs.ontoggle = () => { if (paragraphs.open && dialog.open && pro()) reveal(paragraphs); };
    function syncParagraphs(sheet) {
      const automatic = RichLayout.defaultLeading(sheet.font);
      const customized = spaces.some(([key]) => sheet[key]);
      brief.textContent = customized ? number(sheet.leading || automatic) + " ×" : "Авто";
      standard.disabled = !customized;
      for (const [key] of spaces) {
        const { input, value } = sliders[key];
        input.value = String(sheet[key] || (key === "leading" ? automatic : 0));
        value.textContent = key === "leading"
          ? sheet.leading ? number(sheet.leading) + " ×" : "Авто"
          : number(sheet[key] || 0) + " мм";
        input.setAttribute("aria-valuetext", value.textContent);
      }
    }

    const selection = () => ({ start: body.selectionStart, end: body.selectionEnd, direction: body.selectionDirection });
    const scope = () => {
      const { start, end } = selection();
      if (start === end) return { from: 0, to: body.value.length };
      // Expand even a programmatic selection to whole grapheme boundaries.
      const [range] = Album.cleanRuns([{ start, end, bold: true }], body.value);
      return { from: range?.start ?? start, to: range?.end ?? end };
    };
    function syncSelection() {
      if (!dialog.open || !pro() || !read()) return;
      const selected = body.selectionStart !== body.selectionEnd;
      const { from, to } = scope(), runs = read().runs || [];
      const marks = coverage(runs, from, to);
      const empty = !body.value.length || body.readOnly;
      target.textContent = empty ? "Введи текст" : selected ? "Выделение" : "Весь текст";
      target.title = selected ? "Снять выделение" : "Выделить весь текст";
      target.setAttribute("aria-label", target.title);
      target.dataset.selected = String(selected);
      for (const key of keys) {
        tools[key].disabled = empty && !(key === "bold" && practiceBold());
        const mark = marks[key];
        tools[key].setAttribute("aria-pressed", mark === "mixed" ? "mixed" : String(!!mark));
        if (key === "color" || key === "highlight") {
          tools[key].style.setProperty("--mark", mark && mark !== "mixed" ? mark : key === "color" ? "#c84b2c" : "#f1c54c");
        }
      }
      clear.disabled = empty || !keys.some(key => marks[key]);
      target.disabled = bullets.disabled = numbered.disabled = empty;
      for (const swatch of palette.children) {
        if ("shade" in swatch.dataset) swatch.setAttribute("aria-pressed", String(swatch.dataset.shade === (marks[palette.dataset.key] || "")));
      }
    }

    function hidePalette() {
      tools.color.setAttribute("aria-expanded", "false");
      tools.highlight.setAttribute("aria-expanded", "false");
      palette.hidden = true;
    }
    function choose(key) {
      const already = !palette.hidden && palette.dataset.key === key;
      hidePalette();
      if (already) return;
      const color = key === "color";
      tools[key].setAttribute("aria-expanded", "true");
      palette.dataset.key = key;
      palette.setAttribute("aria-label", tools[key].title);
      const auto = button("no-color", color ? "Автоматический цвет текста" : "Убрать фон", color ? "Авто" : "Убрать", () => format(key, null));
      auto.dataset.shade = "";
      palette.replaceChildren(auto);
      for (const [value, label] of color ? inks : markers) {
        const pick = button("", label, "", () => format(key, value));
        pick.dataset.shade = value;
        pick.style.setProperty("--shade", value);
        palette.append(pick);
      }
      const custom = element("label");
      const picker = element("input", "tf-custom");
      picker.type = "color";
      picker.value = tools[key].style.getPropertyValue("--mark");
      picker.setAttribute("aria-label", color ? "Свой цвет текста" : "Свой цвет выделения");
      picker.onchange = () => { if (editable() && pro()) format(key, picker.value); };
      custom.append(picker, useIcon("plus"));
      palette.append(custom);
      palette.hidden = false;
      syncSelection();
      reveal(palette);
    }

    function tooMany(runs) {
      if (runs.length <= limit) return false;
      notice("Слишком много разных стилей. Сними оформление с части текста.");
      return true;
    }
    function format(key, color) {
      const sheet = read(), runs = sheet.runs || [];
      const { from, to } = scope();
      const active = coverage(runs, from, to)[key];
      if (color !== undefined && color === (active || null)) { hidePalette(); return; }
      const value = color === undefined ? active !== true : color;
      const next = restyle(runs, from, to, key, value);
      if (tooMany(next)) return;
      replaceRuns(sheet, next);
      hidePalette();
      notify();
    }
    function editText(edits, before = selection()) {
      if (!edits.length) return false;
      const sheet = read(), text = sheet.text;
      const runs = remap(sheet.runs || [], text.length, edits);
      if (tooMany(runs)) return false;
      let cursor = 0;
      const chunks = [];
      for (const edit of edits) {
        chunks.push(text.slice(cursor, edit.start), edit.text);
        cursor = edit.end;
      }
      const scroll = body.scrollTop;
      body.value = sheet.text = chunks.join("") + text.slice(cursor);
      replaceRuns(sheet, runs);
      function project(position, right) {
        let delta = 0;
        for (const edit of edits) {
          if (position < edit.start) break;
          if (position <= edit.end) {
            const after = right || (position === edit.end && edit.end > edit.start);
            return edit.start + delta + (after ? edit.text.length : 0);
          }
          delta += edit.text.length - (edit.end - edit.start);
        }
        return position + delta;
      }
      const end = project(before.end, true);
      body.setSelectionRange(before.start === before.end ? end : project(before.start, false), end, before.direction);
      // An Enter handled here bypasses native caret scrolling. Keep a fresh
      // list item visible when the previous one filled the last visible row.
      body.scrollTop = before.start === before.end && end === sheet.text.length ? body.scrollHeight : scroll;
      notify(null, before);
      return true;
    }
    // Replace-all is a single undo step. Keep the style of the first
    // replaced character, and reject a stale or overlapping range as a unit.
    function replace(edits) {
      if (!editable() || !pro() || !Array.isArray(edits) || !edits.length) return false;
      const { text, runs = [] } = read();
      const changes = [];
      let cursor = 0, index = 0;
      for (const edit of edits) {
        const { start, end, text: value } = edit || {};
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < cursor ||
            end < start || end > text.length || typeof value !== "string") return false;
        cursor = end;
        const replacement = value.replace(/\r\n?/g, "\n");
        if (text.slice(start, end) === replacement) continue;
        while (index < runs.length && runs[index].end <= start) index++;
        const style = runs[index]?.start <= start && start < end ? runs[index] : null;
        changes.push({ start, end, text: replacement, style });
      }
      return !changes.length || editText(changes);
    }
    function list(numbered) {
      const { from, to } = scope();
      const edits = listChanges(read().text, from, to, numbered);
      if (numbered && edits.length > 999) { notice("Для нумерации выдели до 999 строк."); return; }
      if (edits.length) editText(edits);
    }
    function continueList() {
      const { start, end } = selection();
      if (start !== end || !start) return false;
      const text = body.value, index = text.lastIndexOf("\n", start - 1) + 1;
      const line = text.slice(index, start), mark = line.match(prefix);
      if (!mark) return false;
      if (!line.slice(mark[0].length).trim() && (!text[start] || text[start] === "\n")) {
        editText([{ start: index, end, text: "" }]);
      } else {
        if (mark[3] === "999") return false;
        const lead = mark[2] ? "• " : (Number(mark[3]) + 1) + ". ";
        editText([{ start, end, text: "\n" + mark[1] + lead }]);
      }
      return true;
    }

    // Bound history by content as well as step count. A long pasted story
    // can still be sent to a book even when it is too long for this sheet.
    const past = [], future = [];
    let previous, action, lastGroup, beforeInput, restoring = false, rich = false, softBreak = false;
    function stash(queue, sheet, range) {
      const cost = sheet.text.length + (sheet.runs?.length || 0) * 64;
      queue.push({ sheet: TextDrafts.copy(sheet), range, cost });
      let total = queue.reduce((sum, step) => sum + step.cost, 0);
      while (queue.length > 1 && (queue.length > 40 || total > 600000)) total -= queue.shift().cost;
    }
    function reset() {
      past.length = future.length = 0;
      previous = lastGroup = beforeInput = action = null;
      rich = softBreak = false;
      paragraphs.open = false;
      hidePalette();
      palette.replaceChildren();
    }
    function sync(changed) {
      const sheet = read();
      if (!changed) reset();
      rich ||= !!sheet.runs || pro();
      if (changed && !restoring && previous && !body.readOnly &&
          (Object.keys(sheet).length !== Object.keys(previous).length ||
           Object.keys(sheet).some(key => sheet[key] !== previous[key]))) {
        const range = action?.range || selection();
        const field = document.activeElement;
        const group = action?.group || (field?.matches("#text-points, #text-margin-sliders input") ? field.id : null);
        const time = performance.now();
        if (!group || group !== lastGroup?.name || time - lastGroup.time > 900 ||
            (group === "type" && (range.start !== range.end || lastGroup.caret !== range.start))) {
          stash(past, previous, range);
        }
        lastGroup = { name: group, time, caret: body.selectionStart };
        future.length = 0;
      }
      // Runs and margins are replaced rather than mutated as the user edits.
      previous = { ...sheet };
      undo.disabled = !past.length;
      redo.disabled = !future.length;
      if (!pro()) return;
      syncSelection();
      syncParagraphs(sheet);
    }
    function notify(group = null, range = selection()) {
      action = { group, range };
      try { change(); }
      finally { action = null; }
    }
    function history(forward) {
      const queue = forward ? future : past;
      if (!queue.length || !editable()) return;
      const step = queue.pop();
      stash(forward ? past : future, read(), selection());
      lastGroup = beforeInput = null;
      hidePalette();
      restoring = true;
      try {
        restore(step.sheet);
        body.setSelectionRange(step.range.start, step.range.end, step.range.direction);
        if (step.range.start === step.sheet.text.length) body.scrollTop = body.scrollHeight;
        syncSelection();
      } finally { restoring = false; }
    }
    function input(event) {
      const sheet = read();
      if (!sheet) return;
      const prior = beforeInput;
      beforeInput = null;
      const next = body.value;
      if (sheet.text === next) return;
      if (sheet.runs?.length) {
        const edit = difference(sheet.text, next, prior, body.selectionStart);
        if (edit.text) {
          if (edit.end > edit.start) {
            const marks = coverage(sheet.runs, edit.start, edit.end);
            edit.style = Object.fromEntries(Object.entries(marks).filter(([, v]) => v && v !== "mixed"));
          } else if (edit.start && sheet.text[edit.start - 1] !== "\n") {
            edit.style = sheet.runs.find(run => run.start < edit.start && run.end >= edit.start);
          }
        }
        let runs = remap(sheet.runs, sheet.text.length, [edit]);
        if (runs.length > limit) {
          // At the limit a newly typed gap can split a run. Continue the
          // preceding style instead of silently losing the last styled word.
          edit.style = sheet.runs.find(run => run.start < edit.start && run.end >= edit.start);
          runs = remap(sheet.runs, sheet.text.length, [edit]);
        }
        sheet.text = next;
        replaceRuns(sheet, runs);
      } else sheet.text = next;
      hidePalette();
      const group = event?.isComposing ? "composition" : event?.inputType === "insertText" ? "type" :
        /^deleteContent/.test(event?.inputType) ? event.inputType : null;
      notify(group, prior || selection());
    }

    const commands = { KeyB: "bold", KeyI: "italic", KeyU: "underline" };
    body.addEventListener("keydown", event => { softBreak = event.key === "Enter" && event.shiftKey; });
    body.addEventListener("keyup", () => { softBreak = false; });
    body.addEventListener("beforeinput", event => {
      beforeInput = null;
      if (!editable() || event.isComposing || !event.cancelable) return;
      if ((rich || pro()) && ["historyUndo", "historyRedo"].includes(event.inputType)) {
        event.preventDefault();
        history(event.inputType === "historyRedo");
        return;
      }
      if (pro()) {
        const key = { formatBold: "bold", formatItalic: "italic", formatUnderline: "underline" }[event.inputType];
        if (key) { event.preventDefault(); format(key); return; }
        if (!softBreak && ["insertLineBreak", "insertParagraph"].includes(event.inputType) && continueList()) {
          event.preventDefault();
          return;
        }
      }
      beforeInput = selection();
    });
    dialog.addEventListener("keydown", event => {
      if (event.defaultPrevented || event.isComposing || !editable()) return;
      if (event.key === "Escape" && !palette.hidden) {
        event.preventDefault();
        hidePalette();
        return;
      }
      if ((!event.metaKey && !event.ctrlKey) || event.target.matches("input,select")) return;
      const key = event.code;
      if ((rich || pro()) && (key === "KeyZ" || key === "KeyY")) {
        event.preventDefault();
        history(key === "KeyY" || event.shiftKey);
        return;
      }
      if (!pro()) return;
      let command;
      if (event.altKey && key === "Digit1") command = tools.heading;
      else if (!event.altKey && event.shiftKey) command = key === "Digit7" ? numbered : key === "Digit8" ? bullets : null;
      else if (!event.altKey) command = key === "Backslash" ? clear : tools[commands[key]];
      if (!command) return;
      event.preventDefault();
      if (!event.repeat) command.click();
    });
    // Keep a selection and the on-screen keyboard when tapping ribbon tools.
    for (const area of [panel, footer]) area.addEventListener("mousedown", event => {
      if (event.target.closest("button") && document.activeElement === body) event.preventDefault();
    });
    dialog.addEventListener("click", event => {
      if (!palette.hidden && !panel.contains(event.target)) hidePalette();
    });
    body.addEventListener("select", syncSelection);
    document.addEventListener("selectionchange", () => { if (document.activeElement === body) syncSelection(); });
    new MutationObserver(() => {
      if (!dialog.open || !read()) return;
      if (pro()) { rich = true; syncSelection(); syncParagraphs(read()); }
      else hidePalette();
    }).observe(dialog, { attributes: true, attributeFilter: ["data-mode"] });
    dialog.addEventListener("close", () => { if (!dialog.open) reset(); });
    return { input, sync, replace };
  }
  return { mount };
})();
