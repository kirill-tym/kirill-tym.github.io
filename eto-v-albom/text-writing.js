
"use strict";

// A larger view of the same textarea. Typing, replacements and undo all go
// through TextFormat so that the visible document and the printed sheet agree.
const TextWriting = (() => {
  const get = id => document.getElementById("tw-" + id);
  const digits = new Intl.NumberFormat("ru");
  const plural = new Intl.PluralRules("ru");
  const number = (n,one,few,many) => digits.format(n) + " " +
    ({ one,few,many }[plural.select(n)] || many);

  function mount({ dialog,body,formatting,drafts,render }) {
    const open = get("open"), close = get("close"), search = get("search");
    const panel = get("find"), query = get("query"), replace = get("replace");
    const back = get("prev"), next = get("next"), match = get("match");
    const change = get("change"), all = get("all"), context = get("context");
    const fields = dialog.querySelector(".text-fields");
    let matches = [], current = 0, frame, lastText, scroll = 0;
    const active = () => dialog.classList.contains("writing");
    const pro = () => dialog.open && !body.readOnly && dialog.dataset.mode === "text-pro";

    function count() {
      const text = body.value;
      if (text === lastText) return;
      lastText = text;
      const words = text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[-’'][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu)?.length || 0;
      const length = text.length - (text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length || 0);
      get("count").textContent = number(words,"слово","слова","слов") + " · " +
        number(length,"знак","знака","знаков") + (text.length > 10000 ? " · Для книги" : "");
      if (!panel.hidden) find(body.selectionStart);
    }
    function schedule() {
      if (!active() || frame) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        if (active()) count();
      });
    }

    // A native textarea doesn't scroll a new selection into view while the
    // search field has focus. Measure a temporary, noninteractive text mirror.
    function reveal(at) {
      if (body.scrollHeight <= body.clientHeight) return;
      const mirror = document.createElement("div"), mark = document.createElement("span");
      mirror.setAttribute("aria-hidden","true");
      const css = getComputedStyle(body);
      mirror.style.cssText = "visibility:hidden;position:fixed;inset:0 auto auto -200vw;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:anywhere";
      for (const key of ["font","fontSize","fontWeight","fontFamily","lineHeight","letterSpacing","padding","tabSize","wordSpacing"]) {
        mirror.style[key] = css[key];
      }
      mirror.style.width = body.clientWidth + "px";
      mark.textContent = body.value.slice(at,at+1) || " ";
      mirror.append(body.value.slice(0,at),mark);
      dialog.append(mirror);
      body.scrollTop = Math.max(0,mark.offsetTop - body.clientHeight * .4);
      mirror.remove();
    }
    function highlight(move = true) {
      const hit = matches[current];
      next.disabled = back.disabled = matches.length < 2;
      change.disabled = all.disabled = !hit;
      match.textContent = !query.value ? "" : hit ? (current+1) + " / " + matches.length : "Нет";
      context.replaceChildren();
      if (!hit) return;
      const { start,end } = hit, text = body.value;
      const mark = document.createElement("mark");
      mark.textContent = text.slice(start,end);
      context.append(start > 18 ? "…" : "", text.slice(Math.max(0,start-18),start),mark,
        text.slice(end,end+18), end+18 < text.length ? "…" : "");
      if (move) {
        body.setSelectionRange(start,end);
        reveal(start);
      }
    }
    function find(from = 0, move = false) {
      matches = [];
      if (query.value) {
        const escaped = query.value.replace(/[.*+?^$(){}|[\]\\]/g,"\\$&");
        const pattern = new RegExp(escaped, "giu");
        let m;
        const text = body.value;
        while ((m = pattern.exec(text))) matches.push({start:m.index,end:pattern.lastIndex});
      }
      current = Math.max(0,matches.findIndex(hit => hit.start >= from));
      highlight(move);
    }
    function step(n) {
      if (!matches.length) return;
      current = (current + n + matches.length) % matches.length;
      highlight();
    }
    function substitute(every) {
      // Re-check if the native control has advanced ahead of the scheduled count.
      if (lastText !== body.value) count();
      if (!matches.length) return;
      const edits = every ? matches : [matches[current]];
      const text = replace.value;
      const length = edits.reduce((n,e) => n + text.length - (e.end - e.start),body.value.length);
      if (length > Math.max(200000,body.value.length)) {
        context.textContent = "После замены будет больше 200 000 знаков.";
        return;
      }
      const original = body.value;
      const changes = edits.filter(e => original.slice(e.start,e.end) !== text);
      if (!changes.length) { context.textContent = "Текст уже совпадает."; return; }
      if (!formatting.replace(changes.map(e => ({ ...e,text })))) return;
      const pos = edits[0].start + text.length;
      body.setSelectionRange(pos,pos);
      count();
      find(every ? 0 : pos,true);
      if (!matches.length || every) {
        context.textContent = "Готово · " + number(changes.length,"замена","замены","замен") + ". Можно отменить.";
      }
    }
    function searching(show,focus = true) {
      search.setAttribute("aria-expanded",String(show));
      panel.hidden = !show;
      if (show) {
        const { selectionStart:a, selectionEnd:b } = body;
        if (b>a && b-a<=query.maxLength && !body.value.slice(a,b).includes("\n")) {
          query.value = body.value.slice(a,b);
        }
        query.focus({preventScroll:true});
        query.select();
        find(a,true);
      } else {
        matches = [];
        context.replaceChildren();
        if (focus) body.focus({preventScroll:true});
      }
    }
    function enter(withSearch = false) {
      if (!pro()) return;
      if (!active()) {
        drafts.hide();
        scroll = fields.scrollTop;
        dialog.classList.add("writing");
        fields.scrollTop = 0;
        count();
      }
      if (withSearch) searching(true);
      else body.focus({preventScroll:true});
    }
    function exit(restore = true) {
      if (!active()) return;
      cancelAnimationFrame(frame);
      frame = lastText = null;
      searching(false,false);
      query.value = replace.value = "";
      match.textContent = "";
      dialog.classList.remove("writing");
      fields.scrollTop = scroll;
      if (restore) {
        render();
        open.focus({preventScroll:true});
      }
    }
    open.onclick = () => enter();
    close.onclick = () => exit();
    search.onclick = () => searching(panel.hidden);
    back.onclick = () => step(-1);
    next.onclick = () => step(1);
    query.oninput = () => find(0,true);
    change.onclick = () => substitute(false);
    all.onclick = () => substitute(true);
    dialog.addEventListener("keydown",event => {
      if (!pro() || event.defaultPrevented || event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && event.code === "KeyF") {
        event.preventDefault();
        enter(true);
      } else if (active() && event.key === "Escape") {
        event.preventDefault();
        if (!panel.hidden) searching(false);
        else exit();
      } else if (active() && !panel.hidden && event.key === "Enter") {
        if (event.target === query) {
          event.preventDefault();
          step(event.shiftKey ? -1 : 1);
        } else if (event.target === replace) {
          event.preventDefault();
          substitute(false);
        }
      }
    });
    return { active, exit, schedule };
  }
  return { mount };
})();
