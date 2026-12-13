"use strict";

// One short, hands-on introduction per edition and browser. Keep this key
// stable across future releases. It is a UI preference, never an album edit.
const QuickTour = (() => {
  const get = id => document.getElementById(id);
  const key = (document.documentElement.dataset.edition === "public" ? "eto-v-albom-public" : "eto-v-albom") + ":quick-tour-v1";
  const guide = get("quick-tour");
  const note = get("tour-note");
  const spot = get("tour-spot");
  const tap = get("tour-tap");
  const next = get("tour-next");
  const help = get("open-tour");
  const visible = el => el && el.getClientRects().length && !el.disabled;
  const limit = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  let steps = [], index = 0, panel = null, previous = null;
  let frame = 0, observer = null, started = false;
  const studio = {
    id:"studio", target:() => get("open-studio"), prompt:"Нажми на звёздочки",
    open:() => get("open-studio").click(), panel:"studio-home", area:".print-launch",
    title:"Студия", copy:"Здесь 7 форматов печати. Для коллажа открой «Макет»."
  };
  const album = {
    id:"album", target:() => get("open-album"), prompt:"Открой «Мой альбом»",
    open:() => get("open-album").click(), panel:"album-dialog", area:".dialog-actions",
    title:"Твои фотографии", copy:"Добавляй фото через «+». Рядом — печать подборки."
  };
  const message = {
    id:"message", target:() => visible(get("mobile-memory")) ? get("mobile-memory") : get("open-memory"),
    prompt:"Нажми на QR-код", open:() => openMemory({ tutorial:true }),
    panel:"memory-dialog", area:"#recording-tools .audio-actions",
    title:"Послание на фото", copy:"Текст и голос откроются по QR на снимке."
  };
  const collage = {
    id:"collage", target:() => get("edit-collage"), prompt:"Нажми «Изменить коллаж»",
    open:() => collageEditor.open(null, { tutorial:true }), panel:"collage-dialog", area:".collage-quick",
    title:"Коллаж", copy:"Выбери до 9 фото. «Подобрать макет» расставит их на листе."
  };
  const settings = {
    id:"settings", target:() => get("open-files"), prompt:"Нажми на шестерёнку",
    open:() => get("open-files").click(), panel:"files-dialog", area:".decor-setting",
    title:"Декор альбома", copy:"Здесь можно убрать украшения. На бумагу они не попадут."
  };
  const proof = {
    id:"proof", target:() => get("expand"), prompt:"Нажми на четыре уголка",
    open:() => SheetDetail.open(preview), panel:"large-dialog", area:"#large-preview",
    title:"Так выглядит отпечаток", copy:"Декор не печатается. Нажми «?», чтобы повторить тур."
  };

  // Measure in viewport coordinates, including safe areas and rotated phones.
  // On short screens, highlight as many complete rows as fit above the note.
  function place() {
    if (!guide.open) return;
    const step = steps[index];
    const target = panel ? panel.querySelector(step.area) : step.target();
    if (!visible(target)) { finish(); return; }
    const css = getComputedStyle(guide);
    const left = parseFloat(css.paddingLeft), top = parseFloat(css.paddingTop);
    const right = guide.clientWidth - parseFloat(css.paddingRight);
    const bottom = guide.clientHeight - parseFloat(css.paddingBottom);
    note.style.maxWidth = Math.max(1, right - left) + "px";
    const w = note.offsetWidth, h = note.offsetHeight;
    if (panel === get("large-dialog")) panel.style.setProperty("--tour-reserve", h + "px");
    const gap = 23;
    let box = target.getBoundingClientRect();
    if (panel) {
      const bounds = panel.getBoundingClientRect();
      if (box.bottom > bounds.bottom || box.top < bounds.top) {
        panel.scrollTop += box.top - bounds.top - 14;
      }
    } else if (box.top < 0 || box.bottom > guide.clientHeight) {
      target.scrollIntoView({ block:"center", behavior:"instant" });
    }
    box = target.getBoundingClientRect();
    let x = box.left, y = box.top, r = box.right, b = box.bottom;
    if (step === studio && panel && b + h + gap + 4 > bottom) {
      const row = target.firstElementChild.getBoundingClientRect();
      b = row.bottom;
      for (const item of target.children) {
        const edge = item.getBoundingClientRect().bottom;
        if (edge + h + gap + 4 <= bottom) b = Math.max(b, edge);
      }
      if (b + h + gap + 4 > bottom && row.right + w + gap + 4 <= right) r = row.right;
    }
    const pad = panel ? 4 : 2;
    x = Math.max(4, x - pad); y = Math.max(4, y - pad);
    r = Math.min(guide.clientWidth - 4, r + pad);
    b = Math.min(guide.clientHeight - 4, b + pad);
    const cx = (x + r) / 2, cy = (y + b) / 2;
    const ceil = y - top, floor = bottom - b;
    const side = floor >= h + gap ? "below" : ceil >= h + gap ? "above" :
      right - r >= w + gap ? "right" : x - left >= w + gap ? "left" :
      floor >= ceil ? "below" : "above";
    const vertical = side === "below" || side === "above";
    const nx = limit(vertical ? cx - w / 2 : side === "right" ? r + gap : x - gap - w, left, right - w);
    const ny = limit(!vertical ? cy - h / 2 : side === "below" ? b + gap : y - gap - h, top, bottom - h);
    const tip = limit(vertical ? cx - nx : cy - ny, 23, (vertical ? w : h) - 23);
    spot.style.left = x + "px";
    spot.style.top = y + "px";
    spot.style.width = Math.max(0, r - x) + "px";
    spot.style.height = Math.max(0, b - y) + "px";
    spot.style.setProperty("--radius", panel === get("large-dialog") ? "5px" : panel ? "16px" : "24px");
    note.style.left = nx + "px";
    note.style.top = ny + "px";
    note.dataset.side = side;
    note.style.setProperty("--tip", tip + "px");
  }

  function schedule() {
    if (guide.open && !frame) frame = requestAnimationFrame(() => { frame = 0; place(); });
  }
  function closeView() {
    if (guide.open) guide.close();
    if (panel?.open) panel.close();
    panel = null;
    observer?.disconnect();
  }
  function finish() {
    if (!previous) return;
    closeView();
    document.body.classList.remove("touring");
    setTool(previous.tool);
    if (previous.manual) help.focus({ preventScroll:true });
    window.scrollTo({ top:previous.y, left:previous.x, behavior:"instant" });
    previous = null;
    steps = [];
    window.removeEventListener("resize", schedule);
    window.removeEventListener("scroll", schedule, true);
    window.visualViewport?.removeEventListener("resize", schedule);
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function draw(answer) {
    const step = steps[index];
    const last = index === steps.length - 1;
    closeView();
    if (answer) {
      step.open();
      panel = get(step.panel);
      if (!panel?.open) { finish(); return; }
      panel.scrollTop = 0;
    }
    guide.dataset.step = step.id;
    guide.dataset.phase = answer ? "answer" : "prompt";
    tap.hidden = answer;
    get("tour-actions").hidden = !answer;
    get("tour-skip").hidden = answer && last;
    get("tour-count").textContent = (index + 1) + " из " + steps.length;
    get("tour-dots").replaceChildren(...steps.map((_, i) => {
      const dot = document.createElement("i");
      if (i <= index) dot.className = "filled";
      return dot;
    }));
    get("tour-title").textContent = answer ? step.title : step.prompt;
    get("tour-copy").textContent = answer ? step.copy : index === 0 ? "Короткий тур. Твои фото не изменятся." : "";
    next.querySelector("span").textContent = last ? "Готово" : "Дальше";
    next.querySelector("use").setAttribute("href", last ? "#i-check" : "#i-arrow");
    guide.showModal();
    (answer ? next : tap).focus({preventScroll:true});
    place();
    if (!guide.open) return;
    observer?.observe(note);
    observer?.observe(panel || document.querySelector(".top-inner"));
    observer?.observe(panel ? panel.querySelector(step.area) : step.target());
    schedule();
  }

  function begin(manual) {
    if (previous || document.hidden || state.busy || drag || document.querySelector("dialog[open]")) return false;
    started = true;
    previous = {manual, x:window.scrollX, y:window.scrollY, tool:app.dataset.tool};
    setTool(null);
    const third = visible(collage.target()) ? collage : visible(message.target()) ? message : settings;
    steps = [studio, album, third];
    if (visible(proof.target())) steps.push(proof);
    index = 0;
    document.body.classList.add("touring");
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    window.visualViewport?.addEventListener("resize", schedule);
    draw(false);
    for (const name of ["localStorage","sessionStorage"]) {
      try { window[name].setItem(key, "1"); break; } catch { /* Storage may be restricted. */ }
    }
    return true;
  }

  // Record on first display, including a skip or reload mid-tour. Serialize
  // competing tabs and keep the flag separate from backups and cloud sync.
  function firstVisit() {
    if (started || document.hidden) return;
    for (const name of ["localStorage","sessionStorage"]) {
      try { if (window[name].getItem(key)) return; } catch { /* Private browsing. */ }
    }
    begin(false);
  }

  function mount() {
    if ("ResizeObserver" in window) observer = new ResizeObserver(schedule);
    tap.onclick = () => draw(true);
    next.onclick = () => {
      if (index === steps.length - 1) finish();
      else { index++; draw(false); }
    };
    get("tour-back").onclick = () => draw(false);
    get("tour-skip").onclick = finish;
    guide.addEventListener("cancel", event => { event.preventDefault(); finish(); });
    guide.addEventListener("keydown", event => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "ArrowLeft" && (panel || index > 0)) {
        event.preventDefault();
        if (!panel) index--;
        draw(false);
      }
    });
    help.disabled = false;
    help.onclick = () => begin(true);
    const auto = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", auto);
      if (navigator.locks) navigator.locks.request(key, firstVisit).catch(firstVisit);
      else firstVisit();
    };
    if (document.hidden) document.addEventListener("visibilitychange", auto);
    else auto();
  }
  return { mount };
})();
