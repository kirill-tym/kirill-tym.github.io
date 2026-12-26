"use strict";

// Both text workspaces share one sheet, one undo history and one print canvas.
// The full photo editor always keeps its own album selection and collage state.
const WorkModes = (() => {
  const get = id => document.getElementById(id);
  const root = document.body;
  const modeButton = get("open-modes"), picker = get("mode-picker");
  const bridge = get("mode-photo-switch");
  const buttons = Array.from(picker.querySelectorAll("[data-mode-choice]"));
  const labels = new Map(buttons.map(b => [b.dataset.modeChoice,b.querySelector("strong").textContent]));
  const prefix = (document.documentElement.dataset.edition === "public" ? "eto-v-albom-public" : "eto-v-albom") + ":workspace";
  const isText = id => id.startsWith("text-");
  const standard = "photo-pro";
  let selected = standard, preference = standard, paused = null, studying = false, loaded = false;
  const read = name => { try { return localStorage.getItem(prefix + name); } catch { return null; } };
  const write = (name,value) => {
    try {
      if (value) localStorage.setItem(prefix + name,value);
      else localStorage.removeItem(prefix + name);
      return true;
    } catch { return false; }
  };

  function label(mode) {
    const name = labels.get(mode);
    root.dataset.mode = mode;
    modeButton.querySelector("span").textContent = name;
    modeButton.setAttribute("aria-label","Сменить режим. Сейчас " + name);
    for (const b of buttons) b.setAttribute("aria-pressed",String(b.dataset.modeChoice === mode));
    const full = mode === standard;
    get("text-docs").hidden = !isText(mode);
    for (const id of ["add-photos","open-studio","open-album"]) get(id).hidden = !full;
    document.querySelector(".top-actions .divider").hidden = !full;
    get("app").hidden = !full;
  }

  function saved(card) {
    write(":sheet",card?.id);
    if (card) get("text-docs").title = "Мои тексты · " + card.name;
    else get("text-docs").title = "Тексты и файлы";
  }

  function savedInPhoto(card, revision) {
    // Saving a draft through the photo editor consumes that revision. When
    // returning to text, follow the saved document instead of its old draft.
    if (revision && paused?.revision === revision) {
      paused = { card };
      saved(card);
    }
  }

  function activate(mode, persist = false) {
    if (!labels.has(mode)) return;
    if (isText(selected) && !isText(mode)) paused = textEditor.pause();
    if (selected === "photo-easy" && mode !== selected) EasyPhoto.hide();
    const was = selected;
    selected = mode;
    label(mode);
    if (isText(mode)) {
      if (isText(was) && get("text-dialog").open) {
        textEditor.setMode(mode);
      } else {
        const id = read(":sheet");
        const card = id && state.cards.find(c => c.id === id && c.textSheet && !c.demo);
        // A saved document may have been edited or removed from the album
        // while the other editor was active. Never overwrite its newer copy.
        if (paused?.revision && !textEditor.drafts.has(paused.revision)) {
          paused = { card:paused.card };
        }
        if (paused?.card && !state.cards.includes(paused.card)) {
          const latest = state.cards.find(c => c.id === paused.card.id && c.textSheet && !c.demo);
          if (latest && sheetContent(latest.textSheet) === sheetContent(paused.card.textSheet)) {
            paused.card = latest;
          } else if (!paused.revision) {
            paused = { card:latest };
            saved(latest);
          } else {
            paused = { ...paused, card:null, revision:null };
            saved(null);
            notice("Исходный лист изменился. Черновик открыт как новый лист.");
          }
        }
        textEditor.workspace(mode, paused || {card});
        paused = null;
      }
    } else if (mode === "photo-easy") {
      EasyPhoto.show();
    } else if (was !== mode) {
      refresh();
    }
    if (persist) {
      preference = mode;
      if (!write("",mode)) notice("Выбор режима сохранится только в этой вкладке.");
      window.scrollTo({top:0,left:0,behavior:"instant"});
    }
  }

  function choose(lesson = false) {
    if (!lesson && (state.busy || state.practice || studying)) return;
    if (picker.open) return;
    const card = current();
    const photo = !lesson && selected === standard && card && !card.demo && !card.textSheet && card.image &&
      !["custom","pair"].includes(state.settings.layout);
    const label = lesson ? "" : selected === "photo-easy" ? EasyPhoto.transferLabel() :
      photo ? "Открыть снимок без подписей и QR в «Лёгком фото»" : "";
    bridge.hidden = !label;
    bridge.querySelector("span").textContent = label;
    picker.querySelector(".mode-note").hidden = !!label;
    picker.showModal();
    picker.scrollTop = 0;
    picker.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
  }

  function library(cards,drafts,open) {
    const panel = Studio.panel("mode-library","Открыть текст","","narrow");
    const query = document.createElement("input");
    query.type = "search";
    query.placeholder = "Найти по словам из текста";
    query.setAttribute("aria-label",query.placeholder);
    query.id = "mode-search";
    const results = textElement("div","","mode-results");
    const empty = Studio.note("Таких текстов нет.");
    empty.hidden = true;
    empty.setAttribute("role","status");
    panel.append(query,results,empty);
    const normalize = value => value.toLocaleLowerCase("ru").replaceAll("ё","е").replace(/\s+/g," ").trim();
    const items = [];
    function add(card, draft) {
      const text = draft?.text ?? card.textSheet.text;
      const label = Album.shorten(text.trim().replace(/\s+/g," "),130);
      const time = draft ? new Date(draft.at).toLocaleString("ru",{ day:"numeric",month:"short",hour:"2-digit",minute:"2-digit" }) : "";
      const info = draft ? "Черновик · " + time : "В альбоме · " + Album.countLabel(text.length,["знак","знака","знаков"]);
      const item = Studio.menu(results,label,info,draft ? "pen" : "sheet",() => {
        if (draft && !textEditor.drafts.has(draft.key)) {
          notice("Черновик изменился в другой вкладке. Открой список заново.");
          return;
        }
        panel.close();
        open(card || null,draft?.key);
      });
      item.dataset.kind = draft ? "draft" : "saved";
      if (draft ? draft.key === textEditor.drafts.current() : card === textEditor.editing() && !textEditor.drafts.current()) {
        item.setAttribute("aria-current","true");
        item.querySelector("small").textContent = "Открыт · " + info;
      }
      const span = item.querySelector("span");
      const title = textElement("span",label,"mode-excerpt");
      span.firstChild.replaceWith(title);
      items.push({item, text:normalize(text)});
    }
    const byId = new Map(cards.map(card => [card.id,card]));
    for (const draft of drafts) {
      const card = byId.get(draft.cardId);
      if (!draft.cardId || card) add(card,draft);
    }
    for (const card of cards) add(card);
    query.oninput = () => {
      const term = normalize(query.value);
      for (const entry of items) entry.item.hidden = !entry.text.includes(term);
      empty.hidden = items.some(entry => !entry.item.hidden);
    };
    query.oninput();
  }

  function documentMenu() {
    if (state.busy || !isText(selected) || studying) return;
    const { panel,menu } = Studio;
    const d = panel("mode-documents","Мои тексты","","narrow");
    const next = fn => () => { d.close(); fn(); };
    const open = (card = null, revision = card ? undefined : null) => {
      if (state.busy) return;
      if ((card || revision) && card === textEditor.editing() && (revision || null) === textEditor.drafts.current()) return;
      textEditor.pause();
      saved(card);
      textEditor.workspace(selected,{card,revision});
    };
    const cards = Studio.personal().filter(c => c.textSheet);
    const drafts = textEditor.drafts.documents();
    menu(d,"Новый лист","Начатый текст останется в черновиках","plus",next(() => open()),"mode-blank");
    if (cards.length || drafts.length) {
      const total = [cards.length && sheetLabel(cards.length) + " в альбоме",
        drafts.length && Album.countLabel(drafts.length,["черновик","черновика","черновиков"])].filter(Boolean);
      menu(d,"Открыть текст",total.join(" · "),"album",next(() => library(cards,drafts,open)),"mode-saved");
    }
    const doWith = (name,title,detail,icon) => {
      const control = get("text-"+name);
      const button = menu(d,title,detail,icon,next(() => control.click()),"mode-"+name);
      button.disabled = control.disabled;
    };
    if (selected === "text-easy") doWith("save",textEditor.editing() ? "Сохранить изменения" : "Сохранить в альбом","","saved");
    doWith("jpg","Скачать JPG","Снимок для фотопечати","photo");
    doWith("pdf","Скачать PDF","Один лист 100 × 148 мм","download");
    if (textEditor.snapshot()?.text.trim()) doWith("to-book","Оформить как книгу","Текст по страницам в стиле книги","novel");
  }

  // On iOS the layout viewport often stays at its full height while typing.
  // Use the visible area for a caption or a filtered list, even after the
  // list has shrunk to one result. Leave pinch-to-zoom alone.
  function bindKeyboard() {
    const view = window.visualViewport;
    if (!view) return;
    let previous, frame;
    function adjust() {
      frame = 0;
      const field = document.activeElement;
      const keyboard = view.scale === 1 && innerHeight - view.height > 120;
      const panel = keyboard && field.matches("#ep-caption,#ep-query,#mode-search")
        ? field.closest("#ep-picker[open],#mode-library[open],#easy-photo") : null;
      if (previous && panel !== previous) previous.classList.remove("mode-typing");
      previous = panel;
      if (!panel) return;
      panel.classList.add("mode-typing");
      panel.style.setProperty("--mode-height",view.height + "px");
      panel.style.setProperty("--mode-top",view.offsetTop + "px");
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(adjust); };
    view.addEventListener("resize",schedule);
    view.addEventListener("scroll",schedule);
    document.addEventListener("focusin",schedule);
    document.addEventListener("focusout",schedule);
  }

  function mount() {
    EasyPhoto.mount(get("easy-photo"));
    bindKeyboard();
    const last = read("");
    if (labels.has(last)) preference = last;
    label(standard);
    modeButton.disabled = false;
    modeButton.onclick = () => choose();
    get("text-docs").onclick = documentMenu;
    bridge.onclick = async () => {
      if (!picker.open || bridge.hidden || state.busy || studying || state.practice) return;
      if (selected === standard) {
        EasyPhoto.stage(current());
        picker.close();
        activate("photo-easy",true);
      } else if (selected === "photo-easy") {
        const handoff = await EasyPhoto.transfer();
        if (!handoff || !picker.open || selected !== "photo-easy") return;
        picker.close();
        Studio.showCard(handoff.card);
        if (handoff.layout) changeSettings(handoff.layout);
      }
      modeButton.focus({preventScroll:true});
    };
    for (const b of buttons) {
      const mark = useIcon("check");
      mark.setAttribute("class","mode-check");
      mark.setAttribute("aria-hidden","true");
      b.append(mark);
      b.onclick = () => {
        if (state.busy || studying || state.practice) return;
        picker.close();
        activate(b.dataset.modeChoice,true);
        modeButton.focus({preventScroll:true});
      };
    }
    picker.addEventListener("keydown",event => {
      if (!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(event.key)) return;
      const n = buttons.indexOf(document.activeElement);
      if (n < 0) return;
      event.preventDefault();
      const next = {ArrowLeft:n-1, ArrowRight:n+1, ArrowUp:n-2, ArrowDown:n+2, Home:0, End:buttons.length-1};
      buttons[(next[event.key] + buttons.length) % buttons.length].focus();
    });
    picker.addEventListener("click",event => {
      if (event.target !== picker) return;
      const r = picker.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) picker.close();
    });
    document.addEventListener("keydown",event => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.key !== "Escape") return;
      if (!isText(selected) || document.querySelector("dialog[open]:not(.sheet-mode)")) return;
      if (!get("text-draft-list").hidden) get("text-drafts").click();
      else if (document.activeElement.matches("textarea,input")) document.activeElement.blur();
    });
    // The lesson uses dedicated, disposable examples. Restore the mode only
    // once boot has decided whether to show the lesson on this device.
    function ready() {
      if (loaded || studying || document.hidden) return;
      loaded = true;
      if (preference !== selected) activate(preference);
    }
    return ready;
  }

  function beginLesson() {
    studying = true;
    if (selected !== standard) activate(standard);
  }
  function finishLesson() {
    studying = false;
    loaded = true;
    if (selected !== preference) activate(preference);
  }
  function canUpdate() {
    if (EasyPhoto.hasWork()) return false;
    if (!isText(selected)) return true;
    return !get("text-body").value.trim() && !get("text-dialog").matches(":focus-within");
  }
  function blockedUpdate() {
    if (EasyPhoto.hasWork()) return "В «Лёгком фото» сохрани снимки или выбери «Сменить фото» → «Закончить примерку».";
    if (!canUpdate()) return "Текст ещё открыт. Сохрани лист или черновик и перейди в «Сложное фото», чтобы обновить сайт.";
    return "";
  }
  function photoEditor() {
    if (selected !== standard && !studying && !state.practice) activate(standard,true);
  }
  return { mount, saved, savedInPhoto, choose, photoEditor, beginLesson, finishLesson, canUpdate, blockedUpdate,
    get mode() { return selected; } };
})();
