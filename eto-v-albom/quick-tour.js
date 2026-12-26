"use strict";

// A lesson always uses the real controls and renderer. Only our example
// editor is allowed to receive edits, never the album that was open on entry.
const QuickTour = (() => {
  const get = id => document.getElementById(id);
  const find = selector => document.querySelector(selector);
  const all = selector => Array.from(document.querySelectorAll(selector));
  const key = (document.documentElement.dataset.edition === "public" ? "eto-v-albom-public" : "eto-v-albom") + ":quick-tour-v2";
  const guide = get("quick-tour"), note = get("tour-note"), spot = get("tour-spot");
  const tap = get("tour-tap"), next = get("tour-next"), back = get("tour-back");
  const targets = get("tour-targets"), choices = get("tour-choices"), topics = get("tour-topics");
  const help = get("open-tour");
  const compact = matchMedia("(max-width:780px), (max-width:980px) and (max-height:525px)");
  const sideways = matchMedia("(min-width:560px) and (max-width:980px) and (max-height:525px)");
  const version = find('meta[name="album-version"]').content;
  const limit = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const visible = el => el && el.getClientRects().length && !el.disabled;
  const press = el => el.click();
  const input = (el, value, event = "input") => {
    el.value = value;
    el.dispatchEvent(new Event(event, { bubbles:true }));
  };
  const picked = () => all('#picker-photos [aria-pressed="true"]').sort((a,b) => a.dataset.order - b.dataset.order);
  const slot = () => find('#collage-slots [aria-pressed="true"]')?.dataset.slot;
  const selection = () => picked().length;
  const sheetButton = () => app.classList.contains("empty") ? get("empty-text") :
    get(compact.matches && !sideways.matches ? "mobile-text" : "text-open");
  const sheetTool = () => sideways.matches && !app.classList.contains("empty") ? "layout" : undefined;
  const sheetPrompt = () => app.classList.contains("empty") ? "Нажми «Напечатать текст»" : "Нажми «Текст»";
  const journal = [
    "Одно лето на даче",
    "На первой фотографии мы стоим на крыльце. У меня в руках связка ключей, у тебя — огромный букет ромашек. Мы только приехали и ещё не знаем, что ключ от дома всё лето будет лежать под синим цветочным горшком.",
    "На кухне пахло мятой. Пока закипал чайник, мы распахнули окна и услышали, как сосед за забором настраивает старое пианино. К вечеру мы уже знали первые четыре такта его вальса.",
    "Мы собирались разобрать чемоданы, но заметили, что в саду поспела смородина. Взяли две чашки и пошли за ягодами. Домой вернулись только к ужину. В каждой чашке было ровно по три смородины, а пальцы у обеих стали фиолетовыми.",
    "Утром ты нашла на чердаке коробку с фотографиями. На обороте каждой бабушка когда-то написала дату. На одной мы узнали свою веранду. Даже занавеска в горошек висела та же самая.",
    "После обеда пошёл дождь. Мы сели на ступеньки, поставили между нами миску с черешней и стали придумывать подписи к снимкам. Иногда хватало одного слова. А иногда хотелось записать всё до самой последней мелочи.",
    "Больше всего нам понравился снимок с самодельным воздушным змеем. Мы нашли в сарае две тонкие рейки и старую карту. К вечеру над яблонями летели реки, города и целое море. Правда, совсем недолго. За картой пришлось лезть на крышу.",
    "Через неделю мы поехали на речку. Дорога вилась через поле, а на узком деревянном мостике пришлось слезть с велосипедов. Я помню, как долго мы стояли там и смотрели на своё отражение в воде.",
    "На обратном пути у моего велосипеда слетела цепь. Мы испачкали руки, а потом и белые майки. Ты поставила отпечаток ладони у меня на спине. Та майка до сих пор лежит в нижнем ящике комода, вместе с полосатой панамой.",
    "В августе в саду начали падать яблоки. По утрам я просыпалась от того, как они стучали по жестяной крыше. Мы собирали их в плетёную корзину и пекли пирог. Рецепт я тоже сохраню здесь, на обороте одной из фотографий.",
    "В последний вечер мы поставили фотоаппарат на стопку книг, завели таймер и побежали к крыльцу. На снимке мы обе смеёмся, а посередине сидит соседский кот. Как он успел попасть в кадр, до сих пор не знаю.",
    "Эту фотографию я положу в начало альбома. И обязательно подпишу на обороте, где искать ключ."
  ].join("\n\n");
  // Give every new interactive topic a stable icon and its first release.
  // Older installations receive only topics they have not been offered yet.
  const topicsList = [
    { name:"Фото", title:"Фото и кадрирование", icon:"photo", steps:[
      { id:"add", target:"#add-photos", title:"Добавь фото через «+»", copy:"Потренируемся на примерах. Твой альбом не изменится." },
      { id:"album", target:"#open-album", title:"Открой «Мой альбом»", copy:"Здесь собраны все твои снимки." },
      { id:"photo", screen:"album", target:"#album-photos", group:"[data-id]", title:"Выбери любое фото", action:press },
      { id:"zoom", target:"#zoom-in", title:"Приблизь снимок", action:press },
      { id:"move", target:"#preview", type:"drag", title:"Подвинь фото в рамке", copy:"Потяни пальцем или мышью." }
    ]},
    { name:"Подпись", title:"Подпись, шрифт и дата", icon:"type", steps:[
      { id:"text-tab", mobile:true, target:'button[data-tool="caption"]', title:"Открой «Подпись»" },
      { id:"text", tool:"caption", target:"#caption", title:"Нажми на поле подписи", copy:"Вставим «Наше лето» для примера.",
        action:el => input(el, "Наше лето") },
      { id:"date", tool:"caption", target:"#date-row .checkbox", title:"Спрячь дату", copy:"Слева можно выбрать другой день.",
        action:() => get("date-visible").click() },
      { id:"font", tool:"caption", target:".font-select", title:"Открой список шрифтов" },
      { id:"styles", tool:"caption", target:".font-select", type:"fonts", title:"Выбери шрифт",
        copy:"«Свой почерк» — для подписи пальцем." },
      { id:"label", target:"#preview", type:"info", title:() => "Шрифт «" + get("font-name").textContent + "»",
        copy:"В коллаже сохранится этот же шрифт." }
    ]},
    { name:"Текст", title:"Текст без фото", icon:"sheet", since:"3.1.1", steps:[
      { id:"sheet-open", tool:sheetTool, target:sheetButton, title:sheetPrompt,
        copy:"Теперь можно печатать без фото. Попробуем на примере." },
      { id:"sheet-write", screen:"sheet", target:"#text-body", title:"Нажми на поле",
        copy:"Вставим фразу для примера.", action:el => input(el, "Счастье в мелочах") },
      { id:"sheet-font", screen:"sheet", target:"#text-font", type:"fonts",
        title:"Выбери шрифт", copy:"«Авто» подбирает размер под лист." },
      { id:"sheet-rotate", screen:"sheet", target:"#text-rotate", title:"Поверни лист", action:press },
      { id:"sheet-output", screen:"sheet", target:".text-actions", type:"info", title:"Лист готов",
        copy:"«Печатать» откроет просмотр. «В альбом» сохранит лист для правок.",
        next:"К коллажу", action:() => { session.sheet = textEditor.practice.card(); } },
      { id:"sheet-add", screen:"collage", target:"#collage-load-text",
        title:"Нажми «Текст» в секции", copy:"Впиши фразу и выбери «В коллаж». Для примера возьмём нашу." },
      { id:"sheet-result", screen:"collage", target:'#collage-hitboxes [data-slot="0"]', type:"info",
        title:"Фраза на месте", copy:"Лист виден целиком. Для правки нажми «Изменить текст»." }
    ]},
    { name:"Запись", title:"Длинный текст", icon:"prose", since:"3.1.2", steps:[
      { id:"long-open", tool:sheetTool, target:sheetButton, title:sheetPrompt,
        copy:"Покажем на примере, как уместить длинную запись на одном листе." },
      { id:"long-fit", screen:"sheet", target:"#text-fit", title:"Нажми «Уместить»",
        copy:"При 8 пт текст не вошёл. На листе уже виден предложенный размер.", action:press },
      { id:"long-size", screen:"sheet", target:"#text-size-control", type:"info", title:"Вся запись на листе",
        copy:"«Авто» уменьшает шрифт до 6 пт. Если нужно мельче, «Уместить» предложит размер." }
    ]},
    { name:"Поля", title:"Размер шрифта и поля", icon:"insets", since:"3.2.0", steps:[
      { id:"insets-open", tool:sheetTool, target:sheetButton, title:sheetPrompt,
        copy:"Попробуем мелкий шрифт и ручные поля на примере." },
      { id:"insets-size", screen:"sheet", target:"#text-points", title:"Нажми на размер",
        copy:"Сюда можно вписать своё число. Попробуем 5,5 пт.", action:el => input(el, "5,5") },
      { id:"insets-toggle", screen:"sheet", target:"#text-margin-toggle", title:"Включи «Поля вручную»",
        copy:"У каждого края свой отступ в миллиметрах.", action:() => get("text-manual-margins").click() },
      { id:"insets-slider", screen:"sheet", target:"#text-margin-left-control", type:"range", range:"text-margin-left",
        title:"Подвигай ползунок", copy:"Пунктир не печатается. Выключи ручные поля, чтобы вернуть «Авто»." }
    ]},
    { name:"Режимы", title:"Четыре режима и оформление", icon:"modes", since:"3.3.0", steps:[
      { id:"modes-open", target:"#open-modes", title:"Открой выбор режима",
        copy:"Здесь можно сменить редактор. Сайт запомнит твой выбор." },
      { id:"modes-photo", screen:"modes", target:"#choose-photo-easy", type:"info",
        title:"Хочется просто напечатать фото?", copy:"Выбери лёгкое фото. В сложном остались коллажи и QR." },
      { id:"modes-text", screen:"modes", target:"#choose-text-pro", title:"Попробуй «Сложный текст»",
        copy:"В лёгком есть шрифт и размер. Здесь можно оформлять отдельные слова." },
      { id:"modes-bold", screen:"sheet", target:"#tf-bold", title:"Нажми «Ж»",
        copy:"Мы уже выделили первую строку. Без выделения стиль меняется у всего текста.", action:press },
      { id:"modes-writing", screen:"sheet", target:"#tw-open", type:"info",
        title:"Первая строка стала жирной", copy:"Здесь можно развернуть поле на весь экран. Под лупой — поиск и замена." },
      { id:"modes-styles", screen:"sheet", target:"#text-styles", type:"info",
        title:"Примерь целый стиль", copy:"«Книга», «Письмо», «Открытка» или «Заметка». Текст останется твоим." },
      { id:"modes-spacing", screen:"sheet", target:"#tf-paragraphs summary", type:"info",
        title:"Настрой абзацы", copy:"Здесь меняются отступ первой строки и расстояние между строками." }
    ]},
    { name:"Дневник", title:"От записи до книги", icon:"journal", since:"3.3.0", steps:[
      { id:"journal-open", target:"#open-journal", title:"Открой дневник", copy:"Попробуем собрать книгу на примере." },
      { id:"journal-new", screen:"journal", target:"#jr-new", title:"Добавь запись",
        copy:"Подойдёт и короткая подпись, и целая глава." },
      { id:"journal-entry", screen:"entry", target:"#jr-entry-save", title:"Сохрани историю",
        copy:"Фото, место и имя автора можно добавить позже." },
      { id:"journal-share", screen:"journal", target:"#jr-more", type:"info", title:"Соберите книгу вместе",
        copy:"В меню записи есть «Поделиться». Здесь можно принять файл близкого." },
      { id:"journal-book", screen:"journal", target:"#jr-book", title:"Нажми «В книгу»",
        copy:"Поиск и избранное помогут выбрать записи." },
      { id:"book-next", screen:"book", target:"#book-next", title:"Перелистни страницу",
        copy:"Длинные записи продолжаются на следующих листах.", action:press },
      { id:"book-theme", screen:"book", target:"#book-themes", group:"[data-theme-id]",
        title:"Выбери оформление", copy:"Оно будет и на бумаге.", action:press },
      { id:"book-format", screen:"book", target:"#book-format", type:"info", title:"Выбери бумагу",
        copy:"Для фотопринтера — 100 × 148 мм. «Книжка на A4» расставит страницы для сгиба." },
      { id:"book-output", screen:"book", target:"#book-pdf", type:"info", title:"Книга готова",
        copy:"Скачай PDF для печати. Чтобы вернуться к макету, нажми «Сохранить»." }
    ]},
    { name:"Черновики", title:"Черновики и перенос текста", icon:"novel", since:"3.3.0", steps:[
      { id:"drafts-open", tool:sheetTool, target:sheetButton, title:sheetPrompt, copy:"У «Пустого листа» тоже есть обновления." },
      { id:"drafts-list", screen:"sheet", target:"#text-drafts", type:"info", title:"Здесь твои черновики",
        copy:"Начатый текст останется в этом браузере." },
      { id:"drafts-book", screen:"sheet", target:"#text-to-book", type:"info", title:"Тесно на одном листе?",
        copy:"Эта кнопка разложит текст по страницам книги." }
    ]},
    { name:"Ещё", title:"QR и Студия", icon:"spark", steps:[
      { id:"message", target:() => compact.matches ? get("mobile-memory") : get("open-memory"), title:"Открой QR-код" },
      { id:"voice", screen:"message", target:"#recording-tools .audio-actions", type:"info",
        title:"Голос за кадром", copy:"Запиши голос или добавь текст. Их откроют по QR на снимке." },
      { id:"studio", target:"#open-studio", title:"Нажми на звёздочки" },
      { id:"formats", screen:"studio", target:"#studio-home[open] .print-launch", type:"info",
        title:"Здесь ещё 7 форматов", copy:"Например, календарь, открытка и фотополоски." }
    ]},
    { name:"Коллаж", title:"Как собрать коллаж", icon:"layout", steps:[
      { id:"layout-tab", mobile:true, target:'button[data-tool="layout"]', title:"Открой «Макет»" },
      { id:"collage", tool:"layout", target:'#layout-options [data-layout="custom"]', title:"Выбери «Коллаж»" },
      { id:"pick", screen:"collage", target:"#collage-pick", title:"Открой «Выбрать фото»", copy:"На один лист поместится до 9 снимков." },
      { id:"third", screen:"picker", target:"#picker-photos", group:"[data-pick]",
        title:() => ["Выбери три фото","Ещё два фото","Добавь третий кадр"][selection()],
        copy:"Цифры — порядок фото. Ещё одно нажатие снимет выбор.", action:press },
      { id:"build", screen:"picker", target:"#picker-apply", title:"Собери коллаж", copy:"Сайт сам подберёт раскладку.", action:press },
      { id:"template", screen:"collage", target:"#collage-templates", group:"[data-template]",
        title:"Попробуй другую схему", copy:"«Подобрать макет» расставит фото за тебя.", action:press },
      { id:"paper", screen:"collage", target:"#collage-palette", group:"[data-paper]",
        title:"Выбери цвет бумаги", copy:"Фон будет виден и на отпечатке.", action:press },
      { id:"section", screen:"collage", target:"#collage-hitboxes", group:"[data-slot]",
        title:"Нажми на любой кадр", copy:"У каждой секции свои настройки.", action:press },
      { id:"swap", screen:"collage", target:"#collage-swap", title:"Нажми «Поменять местами»", action:press },
      { id:"exchange", screen:"collage", target:"#collage-hitboxes", group:"[data-slot]",
        title:"Выбери другой кадр", copy:"Он поменяется местами с выбранным.", action:press },
      { id:"scale", screen:"collage", target:"#collage-zoom-control", type:"range",
        title:"Подвигай ползунок", copy:"Приблизится только выбранный кадр." },
      { id:"section-text", screen:"collage", target:"#collage-caption",
        title:"Подпиши этот кадр", copy:"Текст изменится только в коллаже.", action:el => input(el, "Любимый момент") },
      { id:"section-date", screen:"collage", target:".collage-timestamp .collage-caption-switch",
        title:() => get("collage-date-enabled").checked ? "Спрячь дату кадра" : "Покажи дату кадра",
        copy:"Для каждой секции можно указать и время.", action:() => get("collage-date-enabled").click() },
      { id:"project", screen:"collage", target:"#store-collage", type:"info",
        title:"Закладка сохранит проект", copy:"Ищи его в разделе «Студия» → «Проекты»." },
      { id:"apply", screen:"collage", target:"#collage-apply", title:"Примени коллаж",
        copy:"Чтобы снова открыть редактор, коснись любого кадра.", action:press }
    ]},
    { name:"Печать", title:"Печать и сохранение", icon:"print", steps:[
      { id:"expand", target:"#expand", title:"Нажми на четыре уголка", copy:"Проверим лист перед печатью." },
      { id:"proof", screen:"proof", target:"#large-preview", type:"info", title:"Так выйдет на бумаге",
        copy:"Подписи и фон напечатаются. Декор останется на экране." },
      { id:"save", target:"#save-as", title:"Открой «Сохранить»", copy:"«Печатать» рядом. Пока посмотрим форматы." },
      { id:"files", screen:"save", target:"#save-dialog .menu-actions", type:"info", title:"JPG — фото, PDF — лист",
        copy:"Повторить любую тему можно по кнопке «?»." }
    ]}
  ];
  const screens = {
    modes:   { id:"mode-picker", show:() => WorkModes.choose(true) },
    journal: { id:"journal-dialog", show:() => Journal.open() },
    entry:   { id:"journal-entry", show:() => Journal.practiceEntry() },
    book:    { id:"book-dialog", show:() => Journal.practiceBook() },
    album:   { id:"album-dialog", show:() => get("open-album").click() },
    sheet:   { id:"text-dialog", show:() => textEditor.practice.open(), close:() => textEditor.practice.close() },
    message: { id:"memory-dialog", show:() => openMemory({ tutorial:true }) },
    studio:  { id:"studio-home", show:() => get("open-studio").click() },
    collage: { id:"collage-dialog", show:() => find('#layout-options [data-layout="custom"]').click() },
    picker:  { id:"collage-picker", show:() => get("collage-pick").click() },
    proof:   { id:"large-dialog", show:() => SheetDetail.open(preview) },
    save:    { id:"save-dialog", show:() => showSaveOptions() }
  };
  let session = null, step = null, chapter = null, only = false;
  let route = topicsList, news = false;
  let frame = 0, observer = null, started = false, moving = false;
  let undo = [], controls = [], pan = null, entry = null;
  const recap = { id:"result", screen:"proof", target:"#large-preview", type:"info",
    title:"Твой коллаж готов", copy:"В альбоме нажми на кадр, чтобы снова его изменить." };
  const steps = () => {
    const sequence = chapter.steps.filter(item => (!item.mobile || compact.matches) &&
      (!["long-open","insets-open"].includes(item.id) || chapter === route[0]));
    if (only && chapter.icon === "layout") sequence.push(recap);
    return sequence;
  };
  const label = value => typeof value === "function" ? value() : value || "";
  const activeTool = () => compact.matches ? label(step.tool) || undefined : undefined;
  const target = () => typeof step.target === "function" ? step.target() :
    step.screen ? screenDialog(step.screen)?.querySelector(step.target) : find(step.target);
  const hasNext = () => step !== steps().at(-1) || chapter !== route.at(-1);
  const screenDialog = name => find("#" + screens[name].id + "[open]");

  function closeScreens(except = []) {
    for (const name of Object.keys(screens).reverse()) {
      if (except.includes(name)) continue;
      if (screens[name].close) screens[name].close();
      else screenDialog(name)?.close();
    }
  }

  function finish() {
    if (!session) return;
    const saved = session;
    session = null;
    observer?.disconnect();
    window.removeEventListener("resize", schedule);
    window.removeEventListener("scroll", schedule, true);
    window.visualViewport?.removeEventListener("resize", schedule);
    cancelAnimationFrame(frame);
    frame = 0;
    closeScreens();
    if (guide.open) guide.close();
    saved.restore?.();
    document.body.classList.remove("touring");
    WorkModes.finishLesson();
    setTool(saved.tool);
    if (saved.manual) help.focus({ preventScroll:true });
    window.scrollTo({ top:saved.y, left:saved.x, behavior:"instant" });
    controls = [];
    undo = [];
    pan = step = chapter = entry = null;
    moving = false;
  }

  // Back uses a snapshot of just the four examples, never the original album.
  // The picker is deliberately separate from the last applied composition.
  function checkpoint() {
    if (!state.practice) return { step, chapter };
    const { cards, selected, settings } = state;
    const editing = chapter.icon === "sheet" ? null : screenDialog("collage");
    const draft = editing && collageEditor.snapshot();
    return { step, chapter, data:JSON.stringify({ cards, selected, settings }), sheet:textEditor.practice.snapshot(),
      book:screenDialog("book") && JournalBook.practiceState(),
      draft, section:editing?.classList.contains("editing-slot") ? Number(slot()) : null,
      picks:screenDialog("picker") && picked().map(el => el.dataset.pick) };
  }

  async function show(saved) {
    const currentSession = session;
    const keep = step.screen === "picker" ? ["collage","picker"] : step.screen ? [step.screen] : [];
    closeScreens(saved ? [] : keep);
    if (step.id === "add" || (step.target === sheetButton && (saved ? !saved.data : !session.restore))) {
      session.restore?.();
      session.restore = null;
    } else if (!session.restore) {
      session.restore = beginPractice();
      refresh();
    }
    if (saved?.data) {
      Object.assign(state, JSON.parse(saved.data));
      if (saved.draft) {
        state.settings.collage = Album.normalizeCollage(saved.draft);
        state.settings.paper = saved.draft.paper;
      }
      refresh();
    }
    if (step.screen === "proof" || step.screen === "save") {
      await previewReady;
      if (session !== currentSession) return;
    }
    let raised = false;
    for (const name of keep) {
      if (screenDialog(name)) continue;
      if (name === "book" && saved?.book) Journal.practiceBook(saved.book);
      else if (name === "sheet" && saved) textEditor.practice.open(saved.sheet);
      else if (name === "sheet" && chapter.icon === "modes") {
        textEditor.practice.open({ text:"Утро у озера\n\nМы встали раньше всех. Пока закипал чайник, на другом берегу уже спускали на воду лодку.", font:"classic", size:13, align:"left" });
      }
      else if (name === "sheet" && ["prose","novel"].includes(chapter.icon)) {
        textEditor.practice.open({ text:journal, font:"classic", size:8, align:"left" });
      }
      else if (name === "sheet" && chapter.icon === "insets") {
        textEditor.practice.open({ text:journal.split("\n\n").slice(0, 5).join("\n\n"), font:"bad", size:8, align:"left" });
      }
      else if (name === "collage" && chapter.icon === "sheet") collageEditor.open(0, { tutorial:true });
      else if (name === "collage" && saved) collageEditor.open(saved.section, { tutorial:true });
      else screens[name].show();
      if (!screenDialog(name)) throw new Error("Tour screen unavailable: " + name);
      raised = true;
    }
    if (saved?.picks) {
      get("picker-clear").click();
      for (const id of saved.picks) find('#picker-photos [data-pick="' + id + '"]').click();
    }
    if (step.id === "exchange" && saved) get("collage-swap").click();
    // A second native dialog must be under, not above, the coach. Reorder in
    // the same task so the lower controls never receive an unintended click.
    if (raised && guide.open) guide.close();
    if (!guide.open) guide.showModal();
    if (step.id === "sheet-result") collageEditor.showPracticeSheet(session.sheet);
    if (screenDialog("sheet")) {
      await printFonts;
      if (session !== currentSession) return;
      if (chapter.icon === "modes") {
        textEditor.setMode("text-pro");
        get("text-title").querySelector("span").textContent = "Сложный текст";
        get("text-body").setSelectionRange(0,12);
        get("text-body").dispatchEvent(new Event("select"));
      }
      textEditor.practice.refresh();
    }
    if (screenDialog("book")) await JournalBook.ready();
    else if (screenDialog("collage")) await collageEditor.ready();
    else if (state.practice) await previewReady;
    if (session !== currentSession) return;
    draw();
  }

  async function transition(work) {
    if (moving || !session) return;
    const owner = session;
    moving = true;
    observer?.disconnect();
    pan = null;
    try {
      await work();
    } catch (error) {
      if (session !== owner) return;
      finish();
      console.error(error);
      notice("Не удалось показать подсказку. Попробуй ещё раз через «?».");
    } finally {
      if (session === owner) { moving = false; watch(); schedule(); }
    }
  }

  function startTopic(topic, updates = null) {
    return transition(() => {
      closeScreens();
      session.restore?.();
      session.restore = null;
      session.sheet = null;
      undo = [];
      only = Boolean(topic);
      news = !!updates;
      route = updates || (topic ? [topic] : topicsList);
      chapter = route[0];
      step = steps()[0];
      return show();
    });
  }

  function advance(el) {
    transition(async () => {
      if (step.id === "exchange" && el.dataset.slot === slot()) {
        get("tour-title").textContent = "Нажми на соседнее фото";
        return;
      }
      if (step.id === "template" && el.getAttribute("aria-pressed") === "true") {
        get("tour-title").textContent = "Выбери соседнюю схему";
        return;
      }
      step.action?.(el);
      if (step.id === "third" && selection() !== 3) {
        entry = checkpoint();
        get("tour-title").textContent = label(step.title);
        syncLabels();
        return;
      }
      if (!hasNext()) { finish(); return; }
      undo.push(entry);
      const sequence = steps();
      step = sequence[sequence.indexOf(step) + 1];
      if (!step) {
        chapter = route[route.indexOf(chapter) + 1];
        step = steps()[0];
      }
      await show();
    });
  }

  function rewind(to) {
    transition(() => {
      let saved;
      do { saved = undo.pop(); }
      while (saved && ((!compact.matches && saved.step.mobile) || (to && saved.step.id !== to)));
      if (!saved) { menu(); return; }
      ({ step, chapter } = saved);
      return show(saved);
    });
  }

  function button(text, handler) {
    const node = textElement("button", text);
    node.type = "button";
    node.onclick = handler;
    return node;
  }

  function menu() {
    if (!session) return;
    observer?.disconnect();
    guide.dataset.step = "topics";
    guide.dataset.phase = "menu";
    spot.hidden = topics.hidden = get("tour-dots").hidden = get("tour-actions").hidden = true;
    back.hidden = !step;
    get("tour-count").textContent = "Обучение";
    get("tour-skip").textContent = "Закрыть";
    get("tour-skip").hidden = false;
    get("tour-title").textContent = "Что показать?";
    get("tour-copy").textContent = "Попробуй на примерах. Твои фото не изменятся.";
    choices.hidden = false;
    const start = button("Пройти весь тур", () => startTopic(null));
    start.className = "button dark compact";
    start.append(useIcon("arrow"));
    choices.replaceChildren(...topicsList.map(topic => {
      const option = button(topic.title, () => startTopic(topic));
      option.dataset.topic = topic.icon;
      option.prepend(useIcon(topic.icon));
      if (topic.since === version) option.append(textElement("span", "Новое", "tour-new"));
      option.append(useIcon("arrow"));
      return option;
    }), start);
    if (!guide.open) guide.showModal();
    choices.firstElementChild.focus({preventScroll:true});
    note.scrollTop = 0;
  }

  function syncLabels() {
    for (const { el, proxy } of controls) {
      if (step.type === "range") continue;
      const name = el.getAttribute("aria-label") || el.textContent.trim();
      proxy.setAttribute("aria-label", name);
      if (el.hasAttribute("aria-pressed")) proxy.setAttribute("aria-pressed", el.getAttribute("aria-pressed"));
    }
  }

  function buildControls(el) {
    controls = [];
    choices.replaceChildren();
    targets.replaceChildren();
    choices.hidden = step.type !== "fonts";
    targets.hidden = !step.group && step.type !== "range";
    tap.hidden = !!step.group || !!step.type && step.type !== "drag";
    tap.onclick = step.type === "drag" ? null : () => advance(el);
    if (step.type === "fonts") {
      const select = el.matches("select") ? el : el.querySelector("select");
      for (const style of select.options) {
        if (style.value === "ink" || style.value === "legacy") continue;
        const option = button(style.text, () => {
          if (moving) return;
          input(select, style.value, "change");
          advance();
        });
        option.dataset.font = style.value;
        option.setAttribute("aria-pressed", style.selected);
        choices.append(option);
      }
    } else if (step.type === "range") {
      const source = get(step.range || "collage-zoom");
      const proxy = source.cloneNode();
      proxy.id = "tour-range";
      proxy.value = source.value;
      if (!step.range) proxy.setAttribute("aria-label","Масштаб выбранного кадра");
      proxy.oninput = () => {
        input(source, proxy.value);
        proxy.setAttribute("aria-valuetext", step.range ? source.getAttribute("aria-valuetext") : get("collage-zoom-value").value);
      };
      controls.push({ el:source, proxy });
    } else if (step.group) {
      for (const item of el.querySelectorAll(step.group)) {
        const proxy = button("", () => advance(item));
        controls.push({ el:item, proxy });
      }
      syncLabels();
    }
    for (const {proxy} of controls) {
      proxy.setAttribute("aria-describedby", "tour-title tour-copy");
      targets.append(proxy);
    }
  }

  function updateCount(sequence) {
    const pos = sequence.indexOf(step) + 1;
    const short = route.length === 1 || sideways.matches || window.innerWidth < 381;
    const heading = news ? short ? "Новое" : "Новое · " + chapter.name : chapter.name;
    const count = heading + " · " + pos + "/" + sequence.length;
    if (get("tour-count").textContent === count) return;
    get("tour-count").textContent = count;
    topics.setAttribute("aria-label", count + ". Все темы");
  }

  function draw() {
    // A resize can happen while choosing a topic or decoding an example.
    // Desktop exposes the settings directly, without a mobile tab to open.
    if (step.mobile && !compact.matches) step = steps()[0];
    setTool(activeTool());
    entry = checkpoint();
    guide.dataset.step = step.id;
    guide.dataset.phase = step.type === "info" ? "answer" : "prompt";
    spot.hidden = topics.hidden = get("tour-dots").hidden = false;
    back.hidden = !undo.length && !only;
    const sequence = steps();
    updateCount(sequence);
    const progress = news ? route : topicsList;
    get("tour-dots").replaceChildren(...progress.map((item, i) => {
      const dot = document.createElement("i");
      if (only ? item === chapter : i <= progress.indexOf(chapter)) dot.className = "filled";
      return dot;
    }));
    get("tour-dots").hidden = news && route.length === 1;
    get("tour-title").textContent = label(step.title);
    get("tour-copy").textContent = step.id === "label" && only ? "Шрифт можно менять для каждого снимка." : label(step.copy);
    get("tour-skip").textContent = "Пропустить";
    const hasActions = ["info","range","drag"].includes(step.type);
    get("tour-actions").hidden = !hasActions;
    get("tour-again").hidden = step.id !== "label";
    get("tour-skip").hidden = hasActions && !hasNext();
    const upcoming = route[route.indexOf(chapter) + 1];
    next.querySelector("span").textContent = !hasNext() ? "Готово" : step.next || (step !== sequence.at(-1) ? "Дальше" :
      upcoming.icon === "spark" ? upcoming.title : upcoming.name);
    next.querySelector("use").setAttribute("href", hasNext() ? "#i-arrow" : "#i-check");
    const el = target();
    if (!visible(el)) throw new Error("Tour control unavailable: " + step.id);
    buildControls(el);
    place();
    const first = guide.querySelector('#tour-choices [aria-pressed="false"], #tour-targets [aria-pressed="false"]') ||
      choices.firstElementChild || targets.firstElementChild || (tap.hidden ? next : tap);
    first.focus({preventScroll:true});
  }

  function watch() {
    if (!session || !step || guide.dataset.phase === "menu") return;
    observer?.observe(note);
    observer?.observe(target());
    observer?.observe(guide);
  }

  function schedule() {
    if (!guide.open || frame || guide.dataset.phase === "menu") return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!session || moving || !step || guide.dataset.phase === "menu") return;
      if (step.mobile && !compact.matches) { advance(); return; }
      const tool = activeTool();
      if (app.dataset.tool !== tool) setTool(tool);
      updateCount(steps());
      if (visible(target())) place();
    });
  }

  // Include safe areas, inner scroll panes and the actual pixels on the sheet.
  function reveal(el) {
    for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      if (parent.scrollHeight <= parent.clientHeight || !/auto|scroll/.test(getComputedStyle(parent).overflowY)) continue;
      const box = el.getBoundingClientRect(), bounds = parent.getBoundingClientRect();
      if (box.height > bounds.height - 10) {
        parent.scrollTop += box.top - bounds.top - 9;
      } else if (box.top < bounds.top + 5 || box.bottom > bounds.bottom - 5) {
        parent.scrollTop += (box.top + box.bottom - bounds.top - bounds.bottom) / 2;
      }
    }
    const box = el.getBoundingClientRect();
    if (!el.closest("dialog") && (box.top < 0 || box.bottom > guide.clientHeight)) {
      el.scrollIntoView({ block:"center", behavior:"instant" });
    }
  }

  function place() {
    const el = target();
    const css = getComputedStyle(guide);
    const left = parseFloat(css.paddingLeft), top = parseFloat(css.paddingTop);
    const right = guide.clientWidth - parseFloat(css.paddingRight);
    const bottom = guide.clientHeight - parseFloat(css.paddingBottom);
    note.style.maxWidth = Math.max(1, right - left) + "px";
    const gap = 21;
    let w = note.offsetWidth, h = note.offsetHeight;
    if (step.screen === "proof") get("large-dialog").style.setProperty("--tour-reserve", h + "px");
    reveal(el);
    const box = el.getBoundingClientRect();
    let x = box.left, y = box.top, r = box.right, b = box.bottom;
    if (el.classList.contains("album-photos") || step.id === "paper") {
      const boxes = controls.map(item => item.el.getBoundingClientRect());
      x = Math.min(...boxes.map(rect => rect.left));
      y = Math.min(...boxes.map(rect => rect.top));
      r = Math.max(...boxes.map(rect => rect.right));
      b = Math.max(...boxes.map(rect => rect.bottom));
    }
    if (el === preview && previewGeometry?.primary) {
      const area = previewGeometry.primary.frame;
      const photoBottom = box.top + (area.y + area.height) * box.height / preview.height;
      if (step.type === "drag") {
        x += area.x * box.width / preview.width;
        r = x + area.width * box.width / preview.width;
        y += area.y * box.height / preview.height;
        b = photoBottom;
      } else y = photoBottom;
    }
    if (step.id === "formats" && b + h + gap + 4 > bottom) {
      const row = el.firstElementChild.getBoundingClientRect();
      b = row.bottom;
      for (const item of el.children) {
        const edge = item.getBoundingClientRect().bottom;
        if (edge + h + gap + 4 <= bottom) b = Math.max(b, edge);
      }
      if (b + h + gap + 4 > bottom && row.right + w + gap + 4 <= right) r = row.right;
    }
    const pad = step.group || step.type ? 4 : 3;
    x = Math.max(4, x - pad); y = Math.max(4, y - pad);
    r = Math.min(guide.clientWidth - 4, r + pad);
    b = Math.min(guide.clientHeight - 4, b + pad);
    const cx = (x + r) / 2, cy = (y + b) / 2;
    const ceil = y - top, floor = bottom - b, before = x - left, after = right - r;
    if (Math.max(ceil, floor) < h + gap && Math.max(before, after) - gap >= 192 &&
        Math.max(before, after) < w + gap) {
      note.style.maxWidth = Math.floor(Math.max(before, after) - gap) + "px";
      w = note.offsetWidth;
      h = note.offsetHeight;
    }
    const side = floor >= h + gap ? "below" : ceil >= h + gap ? "above" :
      after >= w + gap ? "right" : before >= w + gap ? "left" : floor >= ceil ? "below" : "above";
    const vertical = side === "below" || side === "above";
    const nx = limit(vertical ? cx - w / 2 : side === "right" ? r + gap : x - gap - w, left, right - w);
    const ny = limit(!vertical ? cy - h / 2 : side === "below" ? b + gap : y - gap - h, top, bottom - h);
    const tip = limit(vertical ? cx - nx : cy - ny, 21, (vertical ? w : h) - 21);
    spot.style.left = x + "px";
    spot.style.top = y + "px";
    spot.style.width = Math.max(0, r - x) + "px";
    spot.style.height = Math.max(0, b - y) + "px";
    spot.style.setProperty("--radius", el.tagName === "CANVAS" || step.target === "#collage-hitboxes" ? "5px" :
      step.group || box.width > 90 ? "15px" : "24px");
    for (const { el:item, proxy } of controls) {
      const rect = item.getBoundingClientRect();
      const inset = step.id === "paper" ? 4 : 0;
      proxy.style.left = (rect.left - x - inset) + "px";
      proxy.style.top = (rect.top - y - inset) + "px";
      proxy.style.width = (rect.width + inset * 2) + "px";
      proxy.style.height = (rect.height + inset * 2) + "px";
    }
    note.style.left = nx + "px";
    note.style.top = ny + "px";
    note.dataset.side = side;
    note.style.setProperty("--tip", tip + "px");
  }

  async function begin(manual, updates = null) {
    if (session || (!manual && started) || document.hidden || state.busy || state.recording ||
        state.recordingPending || drag || document.querySelector("dialog[open]:not(.sheet-mode)")) return false;
    started = true;
    session = { manual, x:window.scrollX, y:window.scrollY, tool:app.dataset.tool };
    WorkModes.beginLesson();
    setTool(null);
    document.body.classList.add("touring");
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    window.visualViewport?.addEventListener("resize", schedule);
    if (manual) menu();
    else await startTopic(null, updates);
    return guide.open;
  }

  // Keep the 3.0.2 completion marker. A new lesson has its own marker, so
  // skipped releases, patches and rollbacks do not replay familiar chapters.
  const lessonKey = topic => key + ":" + topic.since + ":" + topic.icon;
  const lessons = topicsList.filter(topic => topic.since);
  const previousKey = key.replace(/v2$/, "v1");
  async function firstVisit() {
    if (started || document.hidden) return;
    const db = state.db;
    const names = [key, previousKey, ...lessons.map(lessonKey)];
    const seen = new Set();
    for (const name of ["localStorage","sessionStorage"]) {
      try {
        const storage = window[name];
        for (const id of names) if (storage.getItem(id)) seen.add(id);
      } catch { /* Restricted browser. */ }
    }
    // A second tab may briefly see a stale localStorage snapshot. IndexedDB
    // also works when localStorage is read-only or blocked by the browser.
    if (db && (!seen.has(key) || lessons.some(topic => !seen.has(lessonKey(topic))))) {
      try {
        const saved = await Album.readStore(db, "settings", key);
        if (Array.isArray(saved)) for (const id of names) if (saved.includes(id)) seen.add(id);
      } catch { /* The in-memory edition still has a tour. */ }
    }
    const returning = seen.has(key) || seen.has(previousKey);
    const pending = lessons.filter(topic => !seen.has(lessonKey(topic)));
    if (returning && !pending.length) return;
    if (!await begin(false, returning ? pending : null)) return;
    // Count the first successful display, including a deliberate skip. The
    // help button can always replay a lesson without resetting these marks.
    const offered = [key, ...pending.map(lessonKey)];
    for (const name of ["localStorage","sessionStorage"]) {
      try {
        for (const id of offered) window[name].setItem(id, "1");
        break;
      } catch { /* Quota or read-only storage. */ }
    }
    // Commit this device-only flag before handing the lock to the next tab.
    // It must not change the album revision or be treated as an album edit.
    if (db) {
      for (const id of offered) seen.add(id);
      try {
        await Album.writeStores(db, ["settings"], tx => tx.objectStore("settings").put([...seen], key), { probe:true });
      } catch { /* No persistent storage is available. */ }
    }
  }

  function mount(onReady) {
    if ("ResizeObserver" in window) observer = new ResizeObserver(schedule);
    next.onclick = () => advance();
    back.onclick = () => {
      if (guide.dataset.phase === "menu") transition(() => show());
      else rewind();
    };
    get("tour-again").onclick = () => rewind("styles");
    get("tour-skip").onclick = finish;
    topics.onclick = () => { if (!moving) menu(); };
    guide.addEventListener("cancel", event => { event.preventDefault(); finish(); });
    // Native closures (for example platform Back) must also restore the album.
    // Reordering two open dialogs above finishes in the same event turn.
    guide.addEventListener("close", () => { if (!guide.open) finish(); });
    guide.addEventListener("keydown", event => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (["Enter"," "].includes(event.key) && (event.target.id === "tour-range" ||
          (step?.type === "drag" && event.target === tap))) {
        event.preventDefault();
        next.click();
        return;
      }
      if (event.target.matches("input")) return;
      if (step?.type === "drag" && event.target === tap && event.key.startsWith("Arrow")) {
        event.preventDefault();
        const [dx,dy] = {ArrowLeft:[1,0], ArrowRight:[-1,0], ArrowUp:[0,1], ArrowDown:[0,-1]}[event.key];
        const card = current();
        changeCard({cropX:limit(card.cropX + dx*.2,-1,1), cropY:limit(card.cropY + dy*.2,-1,1)},true);
      } else if (event.key === "ArrowLeft" && !back.hidden) {
        event.preventDefault();
        back.click();
      }
    });
    tap.addEventListener("pointerdown", event => {
      if (step?.type !== "drag" || !previewGeometry?.primary || moving || event.button !== 0 || pan) return;
      const box = preview.getBoundingClientRect(), { cropX, cropY } = current();
      const { overflowX, overflowY } = previewGeometry.primary;
      tap.setPointerCapture(event.pointerId);
      pan = { id:event.pointerId, x:event.clientX, y:event.clientY, cropX, cropY, overflowX, overflowY,
        scaleX:preview.width/box.width, scaleY:preview.height/box.height };
    });
    tap.addEventListener("pointermove", event => {
      if (pan?.id === event.pointerId) changeCard(Album.cropAfterDrag(pan,event.clientX,event.clientY),true);
    });
    for (const type of ["pointerup","pointercancel","lostpointercapture"]) {
      tap.addEventListener(type, event => { if (event.pointerId === pan?.id) pan = null; });
    }
    help.disabled = false;
    help.onclick = () => begin(true);
    const auto = async () => {
      if (!document.hidden) {
        if (navigator.locks) await navigator.locks.request(key, firstVisit).catch(firstVisit);
        else await firstVisit();
      }
      // The tab may have gone into the background while awaiting the lock.
      if (!started && document.hidden) document.addEventListener("visibilitychange", auto, { once:true });
      else onReady?.();
    };
    auto();
  }
  return { mount };
})();
