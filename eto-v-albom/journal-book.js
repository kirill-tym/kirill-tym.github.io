"use strict";

// A book stores a sequence of entry ids and print settings. Reopening a book
// uses the latest saved versions of its stories, not archived duplicate text.
const JournalBook = (() => {
  const data = JournalData;
  const { button, panel, field, input, select, row, note, confirmAction } = Studio;
  const el = (tag, cls, content = "") => textElement(tag,content,cls);
  const id = (name, node) => { node.id = "book-" + name; return node; };
  const compact = "button compact secondary";
  const named = (text, handler, cls, icon, label) => {
    const b = button("",handler,cls,icon,label);
    b.append(el("span","",text));
    return b;
  };
  const records = n => Album.countLabel(n, ["запись","записи","записей"]);
  const dims = format => format === "fold" ? "Книжка A5 · на листах A4" : format === "a5" ? "A5 · 148 × 210 мм" : "100 × 148 мм";
  const spread = matchMedia("(min-width:985px) and (min-height:550px)");
  let pending = Promise.resolve(), practiceSnapshot;
  const ready = () => pending;
  const practiceState = () => state.practice && practiceSnapshot?.();
  function toggle(label, value, update, hint = "") {
    const field = el("label","jr-toggle");
    const name = el("span","",label);
    if (hint) name.append(el("small","",hint));
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "switch";
    box.setAttribute("role","switch");
    box.checked = value;
    box.onchange = () => update(box.checked);
    field.append(name,box);
    return field;
  }
  function pickEntries(entries, ids, photos, done) {
    const d = panel("book-pick","Записи в книге","Выбери записи и расставь их по порядку.","jr-pick");
    const ordered = new Map(entries.map(e => [e.id,e]));
    let selected = ids.filter(key => ordered.has(key));
    const list = el("div","jr-sort");
    const apply = id("apply",button("Готово",() => { d.close(); done(selected); },"button primary","check"));
    const all = button("Все",() => {
      const keys = new Set(selected);
      selected.push(...entries.filter(e => !keys.has(e.id)).map(e => e.id));
      draw();
    },"text-button");
    const none = button("Снять выбор",() => { selected = []; draw(); },"text-button");
    const sort = button("По датам",() => {
      selected.sort((a,b) => {
        const x = ordered.get(a), y = ordered.get(b);
        return x.date.localeCompare(y.date) || x.added-y.added;
      });
      draw();
    },"text-button","calendar");
    const controls = row(all,none,sort);
    const count = el("strong","");
    const footer = row(count,apply);
    footer.classList.add("jr-pick-footer");
    d.append(controls,list,footer);
    function draw(focus) {
      const chosen = new Set(selected);
      count.textContent = records(selected.length);
      apply.disabled = none.disabled = !selected.length;
      sort.disabled = selected.length < 2;
      all.disabled = selected.length === entries.length;
      const rows = [...selected.map(key => ordered.get(key)),...entries.filter(e => !chosen.has(e.id))];
      list.replaceChildren();
      for (const [i,story] of rows.entries()) {
        const included = chosen.has(story.id);
        const line = el("div","jr-order");
        const b = button("",() => {
          if (included) selected.splice(i,1);
          else selected.push(story.id);
          draw({ id:story.id, control:"choose" });
        },"jr-choice");
        b.setAttribute("aria-pressed",String(included));
        b.dataset.id = story.id;
        b.append(el("span","jr-order-num",included ? i+1 : "+"));
        const cover = photos.get(story.photos[0]);
        if (cover) b.append(thumbElement(cover));
        const title = el("span","jr-order-title",data.titleOf(story));
        title.append(el("small","",Album.formatDate(story.date) || "Без даты"));
        b.append(title);
        line.append(b);
        const move = delta => {
          const dest = i + delta;
          [selected[dest], selected[i]] = [selected[i], selected[dest]];
          draw({ id:story.id, control:delta });
        };
        let target = b;
        if (included) {
          const up = button("",() => move(-1),"icon-button jr-up","down","Поднять «" + data.titleOf(story) + "»");
          const down = button("",() => move(1),"icon-button","down","Опустить «" + data.titleOf(story) + "»");
          up.disabled = i === 0;
          down.disabled = i === selected.length-1;
          if (focus?.control === -1 && !up.disabled) target = up;
          if (focus?.control === 1 && !down.disabled) target = down;
          line.append(up,down);
        }
        list.append(line);
        if (focus?.id === story.id) {
          target.focus({ preventScroll:true });
          target.scrollIntoView({ block:"nearest" });
        }
      }
    }
    draw();
  }

  function open({ entries, photos, settings = {}, sample = false, quick = false, draft = null, onSaved = null, onClose = null, initialPage = 0 }) {
    if (document.querySelector("#book-dialog[open]")) return;
    if (!entries.length) return notice("Добавь запись в дневник.");
    const example = sample || !!state.practice;
    const known = new Map(entries.map(e => [e.id,e]));
    let config = data.book({ title:"Мой дневник", ids:entries.map(e => e.id), ...settings });
    const writer = !example && !quick ? data.draftWriter("books",draft) : null;
    let baseline = JSON.stringify(config), dirty = false, blocked = false;
    let plan = null, position = initialPage, rev = 0, painting, deferred, gesture;
    const snapshot = () => ({ settings:config, initialPage:position });
    if (state.practice) practiceSnapshot = snapshot;
    const d = panel("book-dialog","Книга","","jr-window jr-book");
    const head = d.querySelector(".dialog-head");
    head.querySelector("h2").prepend(useIcon("journal"));
    const close = head.querySelector("button");
    const save = id("save",named(quick ? "В дневник" : "Сохранить", () => store(), "text-button", quick ? "pen" : "bookmark"));
    const status = el("span","jr-local");
    status.setAttribute("role","status");
    save.hidden = !example ? false : true;
    if (example) status.textContent = "Пример";
    else if (quick) status.textContent = "Из текста";
    else if (draft) status.textContent = "Черновик";
    head.insertBefore(status,close);
    head.insertBefore(save,close);
    const stage = el("div","jr-stage");
    const viewer = id("viewer",el("div","jr-viewer"));
    const surfaces = el("div","jr-pages");
    const prev = id("prev",button("",() => move(-1),"icon-button jr-flip","back","Предыдущая страница"));
    const next = id("next",button("",() => move(1),"icon-button jr-flip","arrow","Следующая страница"));
    const number = id("number",button("",showPages,"jr-number"));
    number.setAttribute("aria-haspopup","dialog");
    number.setAttribute("aria-live","polite");
    const sizeLabel = el("span","jr-format");
    const pager = el("div","jr-pager");
    pager.append(prev,number,next);
    const zoom = id("zoom",button("",() => inspect(position),"icon-button jr-zoom","full","Рассмотреть страницу"));
    const ribbon = el("div","jr-ribbon");
    ribbon.append(sizeLabel,zoom);
    const error = id("error",el("div","jr-error"));
    error.setAttribute("role","status");
    error.hidden = true;
    viewer.append(surfaces);
    stage.append(ribbon,viewer,pager);
    const tools = id("tools",el("div","jr-tools"));
    const outputs = el("div","jr-exports");
    const pdf = id("pdf",named("Скачать PDF",() => output("pdf",pdf),"button primary","download"));
    const print = id("print",named("Печать",() => output("print",print),"button secondary","print"));
    const jpg = id("jpg",named("JPG",() => output("jpg",jpg),"button secondary","photo","Текущая страница в JPG"));
    outputs.append(pdf,print,jpg);
    const bar = el("div","jr-footer");
    bar.append(error,outputs);
    const controls = el("div","jr-control-col");
    controls.append(tools,bar);
    const body = el("div","jr-main");
    body.append(stage,controls);
    d.append(body);

    const selected = () => config.ids.map(key => known.get(key)).filter(Boolean);
    const pictures = () => [...new Set(selected().flatMap(e => e.photos))].filter(key => photos.has(key));
    let pageNotes = "", formError = "", rangeError = "";
    function report(message, source = "form") {
      if (source === "form") formError = message;
      if (source === "pages") pageNotes = message;
      if (source === "range") rangeError = message;
      error.textContent = formError || rangeError || pageNotes;
      error.hidden = !error.textContent;
    }
    async function store(forceCopy = false) {
      if (example || blocked || state.busy) return;
      report("");
      if (!config.title) { title.focus(); return report("Придумай название книги."); }
      if (selected().length !== config.ids.length) {
        return report("Часть записей в корзине. Верни их или обнови состав книги.");
      }
      await withBusy(save, async () => {
        blocked = true;
        tools.inert = close.disabled = true;
        try {
          const item = forceCopy ? data.copy(config) : config;
          const saved = quick ? await data.saveStoryBook(entries[0],item) : await data.save("books",item);
          baseline = JSON.stringify(saved);
          dirty = false;
          writer?.clear();
          config = saved;
          d.close();
          onSaved?.(saved);
          notice(!state.db ? "Книга останется до закрытия вкладки. Сохрани копию альбома." :
            quick ? "Запись и книга сохранены в дневнике." : forceCopy ? "Сохранена отдельная копия книги." : "Книга в дневнике. Открой её в разделе «Книги».");
        } catch (e) {
          if (e.name === "JournalConflict") {
            const prompt = panel("book-conflict","Сохранить копию?",e.message,"narrow");
            prompt.append(row(button("Отмена",() => prompt.close()),button("Сохранить копию",() => {
              prompt.close();
              store(true);
            },"button primary")));
          } else report(e.message || "Не удалось сохранить книгу. Скачай PDF.");
        } finally {
          blocked = false;
          tools.inert = close.disabled = false;
        }
      });
    }

    function updateDraft() {
      if (!writer) return;
      dirty = JSON.stringify(config) !== baseline;
      if (dirty || draft) {
        status.textContent = writer.write(config) ? "Черновик" : "Не сохранено";
        status.classList.toggle("danger",status.textContent === "Не сохранено");
      } else {
        writer.clear();
        status.textContent = "";
        status.classList.remove("danger");
      }
    }
    function change(patch, reset = false, delay = false) {
      if (blocked) return;
      report("");
      if (patch.format) report("","range");
      config = data.book({ ...config, ...patch });
      if (reset) position = 0;
      updateDraft();
      syncSettings();
      schedule(true,delay);
    }
    const themes = id("themes",el("div","jr-themes"));
    themes.setAttribute("role","group");
    themes.setAttribute("aria-label","Оформление книги");
    for (const [key, style] of Object.entries(JournalLayout.styles)) {
      const b = button("",() => change({theme:key}),"jr-theme");
      b.dataset.themeId = key;
      const swatch = el("span","jr-swatch","Аа");
      swatch.setAttribute("aria-hidden","true");
      b.append(swatch, el("span","",style.name));
      themes.append(b);
    }
    tools.append(themes);
    const order = id("order",named("",() => pickEntries(entries,config.ids,photos,ids => {
      const allowed = ids.some(key => known.get(key)?.photos.includes(config.coverId));
      change({ids,coverId:config.coverId === "-" || allowed ? config.coverId : ""},true);
    }),"jr-more","layout"));
    order.append(useIcon("arrow"));
    if (!quick) tools.append(order);
    const format = id("format",select([["photo","Фото · 100 × 148 мм"],["a5","A5 · 148 × 210 мм"],["fold","Книжка на A4"]],config.format));
    format.onchange = () => change({ format:format.value });
    const size = id("size",select(Array.from({length:19},(_,i) => {
      const n = 7 + i/2;
      return [String(n),n.toLocaleString("ru-RU") + " пт"];
    }),String(config.size)));
    size.onchange = () => change({size:Number(size.value)});
    const basic = el("div","jr-basic");
    basic.append(field("Бумага",format),field("Шрифт",size));
    const folding = id("fold",button("",explainFold,"jr-fold","info"));
    folding.append(el("span",""));
    folding.hidden = true;
    tools.append(basic,folding);
    const title = id("title",input(config.title,"text",120));
    const subtitle = id("subtitle",input(config.subtitle,"text",160));
    title.placeholder = "Мой дневник";
    subtitle.placeholder = "Например, «Лето в горах»";
    title.oninput = () => change({title:title.value},false,true);
    subtitle.oninput = () => change({subtitle:subtitle.value},true,true);
    const coverToggle = toggle("Обложка",config.cover,cover => change({cover},true));
    const cover = id("cover",el("div","jr-cover-controls"));
    const picks = id("covers",el("div","jr-covers"));
    const coverPhotos = el("div","jr-photos");
    coverPhotos.append(el("span","jr-caption","Снимок на обложке"),picks);
    cover.append(field("Подзаголовок",subtitle),coverPhotos);
    tools.append(field("Название книги",title),coverToggle,cover);
    const details = el("details","jr-more-settings");
    const summary = el("summary","","Страницы и поля");
    summary.prepend(useIcon("tune"));
    summary.append(useIcon("down"));
    const spacing = id("spacing",select([["1.35","Плотно"],["1.5","Обычно"],["1.7","Свободно"]],String(config.spacing)));
    spacing.onchange = () => change({spacing:Number(spacing.value)});
    details.append(summary,field("Между строками",spacing));
    const flags = {};
    for (const [key,label,hint] of [
      ["contents","Содержание","Список записей с номерами страниц"],
      ["numbers","Номера страниц"],["dates","Даты записей"],["binding","Поля для переплёта","Чуть больше места у корешка"],
      ["plates","Фото отдельно","Сначала снимок, затем текст"],["crop","Заполнить рамки","Часть фото может выйти за края"],
      ["white","Белая бумага","Экономнее расход чернил"]
    ]) {
      flags[key] = toggle(label,config[key],v => change({ [key]:v },key === "contents"),hint);
      flags[key].querySelector("input").id = "book-" + key;
      details.append(flags[key]);
    }
    tools.append(details);
    const range = el("details","jr-more-settings jr-range");
    const what = el("summary","","Какие страницы сохранить");
    what.prepend(useIcon("paper"));
    what.append(useIcon("down"));
    const rangeMode = id("range",select([["all","Вся книга"],["page","Текущая страница"],["custom","Выбрать диапазон"]],"all"));
    const from = id("from",input("1","number")), to = id("to",input("1","number"));
    for (const control of [from,to]) {
      control.min = "1"; control.step = "1"; control.inputMode = "numeric";
      control.oninput = () => report("","range");
    }
    const limits = el("div","jr-limits");
    limits.append(field("С",from),field("По",to));
    limits.hidden = true;
    rangeMode.onchange = () => {
      limits.hidden = rangeMode.value !== "custom";
      syncExport();
      report("","range");
      if (!limits.hidden) limits.scrollIntoView({block:"nearest"});
    };
    range.append(what,field("Для PDF и печати",rangeMode),limits,note("JPG сохранит одну выбранную страницу."));
    tools.append(range);
    tools.append(note(example ? "Это пример. Можно полистать книгу и скачать её." : quick ?
      "Текст останется в редакторе. «В дневник» сохранит запись и книгу вместе." :
      "Сохранённая книга учитывает будущие правки записей."));
    function syncSettings() {
      for (const b of themes.children) b.setAttribute("aria-pressed",String(b.dataset.themeId === config.theme));
      sizeLabel.textContent = dims(config.format);
      order.querySelector("span").textContent = records(selected().length) + " · состав и порядок";
      const ids = pictures();
      cover.hidden = !config.cover;
      coverPhotos.hidden = flags.plates.hidden = flags.crop.hidden = !ids.length;
      if (!ids.length || !config.cover) return;
      if (picks.dataset.ids !== ids.join("/")) {
        picks.dataset.ids = ids.join("/");
        picks.replaceChildren();
        for (const [index,key] of ["-",...ids].entries()) {
          const choose = button("",() => change({coverId:key},true),"jr-cover-pick","","Фото " + index);
          choose.dataset.cover = key;
          if (key === "-") {
            choose.append(useIcon("type"));
            choose.title = "Без фото";
            choose.setAttribute("aria-label","Без фото");
          } else choose.append(thumbElement(photos.get(key)));
          picks.append(choose);
        }
      }
      const active = config.coverId === "-" || ids.includes(config.coverId) ? config.coverId : ids[0];
      for (const b of picks.children) b.setAttribute("aria-pressed",String(b.dataset.cover === active));
    }

    function visibleIndices() {
      if (!plan) return [];
      if (!spread.matches || !position) return [position];
      const first = position % 2 ? position : position-1;
      return [first,first+1].filter(i => i < plan.pages.length);
    }
    function syncExport() {
      const length = plan?.pages.length || 0;
      const fold = config.format === "fold";
      const only = rangeMode.value === "page";
      const partial = rangeMode.value === "custom";
      const none = !length || surfaces.dataset.waiting === "true";
      pdf.querySelector("span").textContent = only ? "PDF · стр. " + (position+1) : partial ? "PDF · часть" : "Скачать PDF";
      pdf.disabled = print.disabled = jpg.disabled = zoom.disabled = none;
      const multiple = length > 1;
      range.hidden = fold || !multiple && !partial;
      if (!multiple && !partial) {
        rangeMode.value = "all";
        limits.hidden = true;
        pdf.querySelector("span").textContent = "Скачать PDF";
      }
      folding.hidden = !fold || !length;
      if (fold) {
        pdf.querySelector("span").textContent = "PDF на A4";
        folding.querySelector("span").textContent = foldCount(length) + ". Как печатать и сложить";
      }
      print.querySelector("span").textContent = fold ? "Инструкция" : "Печать";
      print.classList.toggle("jr-guide",fold);
      if (!partial) { to.value = length; from.value = 1; }
      to.max = from.max = String(length);
    }
    function syncNavigation() {
      const views = visibleIndices();
      const count = plan?.pages.length || 0;
      prev.disabled = !views[0];
      next.disabled = !count || views.at(-1) === count-1;
      number.textContent = count ? (views.length > 1 ? (views[0]+1)+"–"+(views[1]+1) : position+1) + " из " + count : "…";
      number.title = "Перейти к странице";
      number.disabled = count < 2;
      for (const wrap of surfaces.children) wrap.classList.toggle("is-current",Number(wrap.dataset.page) === position);
      syncExport();
    }
    function showPages() {
      if (!plan) return;
      const dialog = panel("book-index","Перейти к странице","","jr-index");
      const page = input(String(position+1),"number");
      page.min = "1";
      page.max = String(plan.pages.length);
      page.required = true;
      page.inputMode = "numeric";
      page.id = "book-jump";
      const jump = n => { dialog.close(); position = n; schedule(false); };
      const go = button("Перейти",() => { if (page.reportValidity()) jump(Number(page.value)-1); },"button compact primary","arrow");
      page.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); go.click(); } };
      dialog.append(row(field("Номер от 1 до " + plan.pages.length,page),go));
      const list = el("div","jr-index-list");
      function link(title, i) {
        const b = button("",() => jump(i),"jr-index-link");
        b.append(el("span","",title),el("strong","",String(i+1)));
        if (visibleIndices().includes(i)) b.setAttribute("aria-current","page");
        list.append(b);
      }
      if (config.cover) link("Обложка",0);
      if (config.contents) link("Содержание",config.cover ? 1 : 0);
      for (const [ref,i] of plan.starts) link(data.titleOf(known.get(ref)),i);
      dialog.append(list);
    }
    function move(delta) {
      if (!plan || !d.open || blocked || (delta < 0 ? prev : next).disabled) return;
      const views = visibleIndices();
      if (!views.length) return;
      const target = delta > 0 ? views.at(-1)+1 : views[0]-1;
      if (target < 0 || target >= plan.pages.length) return;
      position = target;
      schedule(false);
    }
    const originals = new WeakMap();
    // WebKit can downsample a tall canvas in one nearest-neighbour pass.
    // Reduce in steps on the screen only. Zoom still sees the 300 dpi source.
    function fitPreview(wrap) {
      const source = originals.get(wrap);
      if (!source) return;
      const width = Math.round(wrap.getBoundingClientRect().width * window.devicePixelRatio);
      if (width < 1) return;
      if (width >= source.width*.78) {
        if (wrap.firstChild !== source) wrap.replaceChildren(source);
        return;
      }
      let prev = source;
      do {
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(width, Math.round(prev.width/2));
        canvas.height = Math.round(canvas.width * source.height/source.width);
        const ctx = canvas.getContext("2d");
        if (!ctx) { wrap.replaceChildren(source); break; }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(prev,0,0,canvas.width,canvas.height);
        if (prev !== source) prev.width = prev.height = 1;
        prev = canvas;
        if (canvas.width === width) wrap.replaceChildren(canvas);
      } while (prev.width > width);
    }
    function inspect(index) {
      if (!plan || !d.open || zoom.disabled || blocked) return;
      const surface = originals.get(surfaces.querySelector('[data-page="' + index + '"]'));
      if (!surface) return;
      position = index;
      syncNavigation();
      SheetDetail.open(surface);
    }
    function releasePages(nodes) {
      for (const node of nodes) {
        const source = originals.get(node);
        if (source) source.width = source.height = 1;
        for (const canvas of node.querySelectorAll("canvas")) canvas.width = canvas.height = 1;
      }
    }
    let needsLayout = true;
    function schedule(reflow = true, delay = false) {
      const generation = ++rev;
      needsLayout ||= reflow;
      painting?.abort();
      const controller = painting = new AbortController();
      clearTimeout(deferred?.timer);
      deferred?.resolve();
      surfaces.dataset.waiting = "true";
      syncExport();
      pending = (async () => {
        if (delay) await new Promise(resolve => { deferred = { timer:setTimeout(resolve,160), resolve }; });
        await printFonts;
        if (generation !== rev || !d.open) return;
        const nextViews = [];
        try {
          const stories = selected();
          if (needsLayout) plan = JournalLayout.make(stories,photos,config);
          needsLayout = false;
          position = Number.isInteger(position) ? Album.clamp(position,0,plan.pages.length-1) : 0;
          const views = visibleIndices();
          const warnings = new Set();
          if (stories.length !== config.ids.length) warnings.add("Часть записей в корзине. Их не будет в книге.");
          if (plan.missing.size) warnings.add("Не все фото доступны. Верни их из корзины или измени запись.");
          for (const index of views) {
            const page = plan.pages[index];
            const canvas = document.createElement("canvas");
            const wrap = button("",() => inspect(index),"jr-page","","Увеличить страницу " + (index+1));
            wrap.dataset.page = index;
            wrap.dataset.type = page.type;
            originals.set(wrap,canvas);
            wrap.append(canvas);
            nextViews.push(wrap);
            const messages = await JournalLayout.draw(plan,index,canvas,{signal:controller.signal});
            if (generation !== rev || !d.open) return;
            for (const message of messages) warnings.add(message);
          }
          report([...warnings].join(" "),"pages");
          const old = [...surfaces.children];
          surfaces.classList.toggle("is-spread",views.length > 1);
          surfaces.style.setProperty("--page-ratio",String(plan.width / plan.height));
          surfaces.replaceChildren(...nextViews);
          nextViews.forEach(fitPreview);
          nextViews.length = 0;
          releasePages(old);
        } catch (e) {
          if (generation !== rev || !d.open || e.name === "AbortError") return;
          plan = null;
          needsLayout = true;
          releasePages([...surfaces.children]);
          surfaces.replaceChildren();
          report(e.message || "Не удалось подготовить страницу.","pages");
        } finally {
          releasePages(nextViews);
          if (generation === rev && d.open) {
            surfaces.dataset.waiting = "false";
            syncNavigation();
          }
        }
      })();
    }
    function foldCount(count) {
      const n = Math.ceil(count/4);
      const empty = n*4-count;
      return sheetLabel(n) + " A4" + (empty ? " · в конце " + Album.countLabel(empty,["чистая страница","чистые страницы","чистых страниц"]) : "");
    }
    function explainFold() {
      if (!plan || blocked) return;
      const info = panel("book-fold-info","Книжка на A4",foldCount(plan.pages.length),"jr-booklet");
      const first = el("div","jr-fold-map");
      const order = Album.bookletOrder(plan.pages.length);
      for (const [i,pair] of order.slice(0,2).entries()) {
        const side = el("div","jr-side");
        for (const n of pair) side.append(el("span","",n === null ? "—" : String(n+1)));
        side.append(el("small","",i ? "Оборот" : "Лицевая сторона"));
        first.append(side);
      }
      const steps = el("ol","jr-directions");
      for (const text of [
        "Скачай PDF. Страницы всей книги уже расставлены по две на сторону. На схеме — первый лист.",
        "Выбери A4, альбомную ориентацию и масштаб 100 %. Оставь одну страницу PDF на сторону.",
        "Печатай с двух сторон с переворотом по короткому краю. Отключи режим брошюры в принтере.",
        "Вложи листы друг в друга по порядку. Согни стопку пополам, оставив первую страницу снаружи."
      ]) steps.append(el("li","",text));
      info.append(first,steps,button("Скачать PDF на A4",() => {
        info.close();
        output("pdf",pdf);
      },"button primary","download"));
    }
    function getIndices(kind) {
      if (kind === "jpg") return [position];
      if (config.format === "fold") return plan.pages.map((_,i) => i);
      if (rangeMode.value === "page") return [position];
      if (rangeMode.value === "all") return plan.pages.map((_,i) => i);
      const start = Number(from.value), end = Number(to.value);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > plan.pages.length) {
        report("Укажи диапазон страниц от 1 до " + plan.pages.length + ".","range");
        return [];
      }
      return Array.from({length:end-start+1},(_,i) => start-1+i);
    }
    function output(kind, control) {
      if (!plan || blocked || state.practice || state.busy) return;
      if (kind === "print" && config.format === "fold") return explainFold();
      const indices = getIndices(kind);
      if (!indices.length) return;
      const run = () => withBusy(control,async () => {
        const source = plan;
        const { width, height, widthMM, heightMM, config } = source;
        const booklet = config.format === "fold" && kind === "pdf";
        const suffix = indices.length === source.pages.length ? "" :
          "-" + (indices[0]+1) + (indices.length > 1 ? "-" + (indices.at(-1)+1) : "");
        const base = (config.title.replace(/[^\p{L}\p{N} -]/gu,"").trim().replace(/\s+/g,"-").slice(0,58) || "Книга") +
          (booklet ? "-A4-booklet" : config.format === "photo" ? "-100x148" : "-A5") + suffix;
        const canvas = document.createElement("canvas"), sheets = [];
        blocked = true;
        body.inert = close.disabled = save.disabled = true;
        try {
          if (!example && !quick) await data.verify(selected(),source.photos);
          await prepareBatch(indices,"Готовим страницы",async i => {
            const warnings = await JournalLayout.draw(source,i,canvas);
            const blob = await Album.withPrintDensity(await Album.encodeJPEG(canvas,.96));
            sheets.push({width,height,widthMM,heightMM,landscape:false,blob,warnings});
          });
          canvas.width = canvas.height = 1;
          if (kind === "print") await preparePrint(sheets,base);
          else if (kind === "jpg") download(sheets[0].blob,base+".jpg");
          else {
            const chapters = source.chapters.filter(c => c.page >= indices[0] && c.page <= indices.at(-1))
              .map(c => ({ title:c.title, page:c.page-indices[0] }));
            download(await Album.pdfFromPages(sheets,{ booklet,chapters }),base+".pdf");
          }
        } catch (e) {
          if (e.name !== "AbortError") report(e.message || "Не удалось сохранить книгу. Попробуй меньший диапазон.");
        } finally {
          blocked = false;
          body.inert = close.disabled = save.disabled = false;
          canvas.width = canvas.height = 1;
        }
      });
      if (plan.missing.size || selected().length !== config.ids.length) {
        const prompt = panel("book-omit","Часть материалов недоступна",
          "Верни их из корзины или продолжи с теми записями и фото, которые видны в макете.","narrow");
        prompt.append(row(button("Назад",() => prompt.close()),button("Продолжить",() => {
          prompt.close();
          run();
        },"button primary")));
      } else run();
    }
    function resized() { if (d.open && !blocked) schedule(false); }
    spread.addEventListener("change",resized);
    const observer = new ResizeObserver(() => {
      for (const node of surfaces.children) fitPreview(node);
    });
    observer.observe(viewer);
    viewer.addEventListener("touchstart",event => {
      gesture = event.touches.length === 1 ? { x:event.touches[0].clientX,y:event.touches[0].clientY } : null;
    }, { passive:true });
    viewer.addEventListener("touchcancel",() => { gesture = null; });
    viewer.addEventListener("touchend",event => {
      if (gesture && event.changedTouches.length) {
        const dx = event.changedTouches[0].clientX - gesture.x;
        const dy = event.changedTouches[0].clientY - gesture.y;
        if (Math.abs(dx)>36 && Math.abs(dx)>1.6*Math.abs(dy)) {
          if (event.cancelable) event.preventDefault();
          move(dx < 0 ? 1 : -1);
        }
      }
      gesture = null;
    });
    d.addEventListener("keydown",event => {
      if (event.target.matches("input,textarea,select") || event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return;
      if (["ArrowRight","ArrowLeft"].includes(event.key)) {
        event.preventDefault();
        move(event.key === "ArrowRight" ? 1 : -1);
      }
    });
    function leave() {
      if (blocked) return;
      if (writer && dirty && status.classList.contains("danger")) {
        confirmAction("Закрыть без сохранения?","Браузер не сохранил черновик книги. Изменения пропадут.","Закрыть",() => d.close(),true);
      } else d.close();
    }
    close.onclick = leave;
    d.oncancel = e => { e.preventDefault(); leave(); };
    d.addEventListener("close",() => {
      if (practiceSnapshot === snapshot) practiceSnapshot = null;
      rev++;
      painting?.abort();
      clearTimeout(deferred?.timer);
      deferred?.resolve();
      spread.removeEventListener("change",resized);
      observer.disconnect();
      releasePages([...surfaces.children]);
      onClose?.();
    },{ once:true });
    syncSettings();
    schedule();
    return d;
  }
  return { open, ready, practiceState };
})();
