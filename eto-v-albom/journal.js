"use strict";

const Journal = (() => {
  const data = JournalData;
  const { button, row, panel, input, field, select, menu, note, confirmAction } = Studio;
  const el = (tag, cls, content = "") => textElement(tag, content, cls);
  const count = n => Album.countLabel(n, ["запись", "записи", "записей"]);
  const numBooks = n => Album.countLabel(n, ["книга", "книги", "книг"]);
  const normal = text => text.toLocaleLowerCase("ru-RU").replaceAll("ё","е");
  const identify = (id, node) => { node.id = id; return node; };
  const photoOnly = card => !card.textSheet && !card.demo;
  const exampleTitle = "Дни у озера";
  const sample = [
    ["Наше место", "Северный берег", "Когда мы приехали, на берегу ещё никого не было. Ты сняла сандалии и первой зашла в воду. Я пообещала зайти следом, но так и простояла на мостках с полотенцем.\n\nК вечеру мы нашли эту поляну. Отсюда видны и дом с зелёной крышей, и тропинка, по которой мы шли утром. А если сидеть тихо, слышно, как на другом берегу кто-то спускает в воду лодку.\n\nМы договорились вернуться через год. На всякий случай я записала дорогу на обороте билета."],
    ["Один кусочек на двоих", "Кафе у пристани", "Окно было открыто. От сквозняка салфетки разлетелись по всему кафе. Пока мы их ловили, кофе остыл, а последняя вишня с торта досталась тебе."],
    ["После дождя", "Верхняя тропа", "Ты остановилась завязать шнурок, а я вдруг увидела, сколько вокруг ромашек. До самого поворота мы шли по мокрой траве."],
    ["Ещё пять минут", "Над озером", "Мы уже собрались уходить, когда последние лучи солнца коснулись верхушек гор. «Ещё пять минут», — сказала ты. Мы просидели на холме до темноты."]
  ];
  function example() {
    const cards = seed().map(c => ({ ...c, id:"journal-" + c.id }));
    const entries = cards.map((card,i) => data.entry({
      id:"example-" + i, title:sample[i][0], place:sample[i][1], text:sample[i][2],
      date:card.date, photos:[card.id], favorite:i === 0 || i === 3
    }));
    return { entries, photos:new Map(cards.map(c => [c.id,c])), title:exampleTitle, subtitle:"Август в горах" };
  }

  function practiceBook(saved) {
    const ex = example();
    return JournalBook.open({ ...ex, sample:true, settings:saved?.settings ||
      { title:ex.title, subtitle:ex.subtitle, coverId:ex.entries.at(-1).photos[0] }, initialPage:saved?.initialPage });
  }
  function practiceEntry() {
    const ex = example();
    return edit({ original:ex.entries[0], photos:ex.photos, practice:true });
  }

  function edit({ original, draft, photos, practice = false, onSaved, onClose } = {}) {
    const model = data.entry(draft?.data || original || { date:Album.localDate() });
    const persisted = Boolean(model.rev);
    const writer = practice ? null : data.draftWriter("entries",draft);
    const d = panel("journal-entry",persisted && !practice ? "Изменить запись" : "Новая запись","","jr-window jr-entry");
    const head = d.querySelector(".dialog-head");
    head.querySelector("h2").prepend(useIcon("pen"));
    const close = head.querySelector("button");
    const save = identify("jr-entry-save",button("Сохранить",() => store(),"button compact primary","check"));
    head.insertBefore(save,close);
    const form = el("div","jr-compose");
    const date = identify("jr-date",input(model.date,"date"));
    date.max = "9999-12-31";
    const place = identify("jr-place",input(model.place,"text",120));
    place.placeholder = "Где это было?";
    const meta = el("div","jr-metadata");
    meta.append(field("Дата",date),field("Место",place));
    const title = identify("jr-title",input(model.title,"text",200));
    title.placeholder = "Заголовок";
    title.setAttribute("aria-label","Заголовок записи");
    const author = identify("jr-author",input(model.author,"text",80));
    author.placeholder = "Имя автора · по желанию";
    author.setAttribute("aria-label","Имя автора");
    const body = identify("jr-body",el("textarea","",model.text));
    body.setAttribute("aria-label","Текст записи");
    body.placeholder = "Что хочется запомнить об этом дне?";
    const chars = el("span","");
    const local = el("span","jr-state");
    local.setAttribute("role","status");
    const status = el("div","jr-entry-status");
    status.append(chars,local);
    const photoRow = el("div","jr-linked");
    const tools = el("div","jr-entry-actions");
    const upload = identify("jr-camera",button("Добавить фото",() => files.click(),"text-button","photo"));
    const files = input("","file");
    files.accept = "image/*";
    files.multiple = true;
    files.hidden = true;
    files.id = "jr-files";
    const album = identify("jr-album",button("Из альбома",choose,"text-button","album"));
    const favorite = identify("jr-favorite",button("",() => {
      model.favorite = !model.favorite;
      update();
    },"icon-button","heart","В избранное"));
    tools.append(upload,files,album,favorite);
    const hint = el("p","jr-entry-hint","До четырёх снимков. Новые фото сохранятся и в альбоме.");
    form.append(meta,title,author,body,status,photoRow,tools,hint);
    d.append(form);
    let blocked = false, saved = false, dirty = false, unsaved = false, timer;
    const initial = JSON.stringify(model);
    const snapshot = () => data.entry({ ...model, text:body.value, author:author.value, date:date.value, title:title.value, place:place.value });
    function syncDraft() {
      clearTimeout(timer);
      if (practice || saved) return;
      const entry = snapshot();
      dirty = initial !== JSON.stringify(entry);
      if (!draft && (!dirty || !persisted && !data.hasEntry(entry) && !entry.place && !entry.author && entry.date === model.date)) {
        writer.clear(); local.textContent = ""; unsaved = false;
      }
      else {
        unsaved = !writer.write(entry);
        local.textContent = unsaved ? "Черновик не сохранён" : "В черновиках";
      }
      local.classList.toggle("danger",unsaved);
    }
    function update(track = true) {
      const n = body.value.length;
      chars.textContent = n ? n.toLocaleString("ru-RU") + " зн." : "";
      save.disabled = !data.hasEntry(snapshot()) || n > 200000;
      if (n > 200000) chars.textContent = "Больше 200 000 знаков. Раздели текст.";
      chars.classList.toggle("danger",n>200000);
      favorite.setAttribute("aria-pressed",String(model.favorite));
      favorite.setAttribute("aria-label",model.favorite ? "Убрать из избранного" : "В избранное");
      if (!practice && track) {
        clearTimeout(timer);
        timer = setTimeout(syncDraft,200);
      }
    }
    function pictures() {
      photoRow.replaceChildren();
      photoRow.hidden = !model.photos.length;
      upload.disabled = model.photos.length >= 4;
      album.hidden = !Array.from(photos.values()).some(c => !c.textSheet);
      for (const [index,key] of model.photos.entries()) {
        const card = photos.get(key);
        const tile = el("div","jr-linked-item");
        const move = button("",() => {
          if (!index) return;
          model.photos.splice(index,1);
          model.photos.unshift(key);
          pictures();
          update();
        },"jr-first","","Сделать снимок первым");
        move.disabled = !index;
        if (card) move.append(thumbElement(card));
        else move.append(el("span","","Вне альбома"));
        const remove = button("",() => {
          model.photos.splice(index,1);
          pictures();
          update();
        },"jr-unlink","close","Убрать снимок " + (index+1) + " из записи");
        tile.append(move,remove);
        photoRow.append(tile);
      }
      hint.textContent = model.photos.length > 1
        ? "Коснись снимка, чтобы поставить его первым. Крестик уберёт фото только из записи."
        : "До четырёх снимков. Новые фото сохранятся и в альбоме.";
    }
    function choose() {
      if (practice) return;
      Studio.choose({ title:"Снимки для записи", cards:[...photos.values()].filter(photoOnly), initial:model.photos,
        min:0, limit:4, accept:picked => { model.photos = picked.map(c => c.id); pictures(); update(); } });
    }
    files.onchange = () => {
      const picks = Array.from(files.files);
      files.value = "";
      if (practice || !picks.length || blocked) return;
      if (picks.length > 4-model.photos.length) return notice("В одной записи может быть до четырёх снимков.");
      withBusy(upload,async () => {
        blocked = true;
        close.disabled = form.inert = save.disabled = true;
        try {
          const newPhotos = await importImages(picks);
          if (!d.open) return;
          for (const photo of newPhotos) photos.set(photo.id,photo);
          model.photos.push(...newPhotos.map(c => c.id));
          pictures();
        } finally {
          blocked = form.inert = close.disabled = false;
          update();
        }
      });
    };
    function store(fork = false) {
      if (practice || blocked || save.disabled) return;
      if (!date.validity.valid || date.value && !Album.validDate(date.value)) {
        date.focus();
        notice("Проверь дату или очисти поле.");
        return;
      }
      withBusy(save,async () => {
        blocked = close.disabled = form.inert = true;
        syncDraft();
        const current = snapshot();
        try {
          const record = await data.save("entries",fork ? data.copy(current) : current);
          saved = true;
          writer.clear();
          d.close();
          onSaved?.(record);
          notice(state.db ? fork ? "Копия в дневнике." : "Запись в дневнике." :
            "Запись останется до закрытия вкладки. Скачай копию через настройки.");
        } catch (e) {
          if (e.name === "JournalConflict") {
            const prompt = panel("jr-conflict","Изменения в другой вкладке",e.message,"narrow");
            prompt.append(row(button("Остаться",() => prompt.close()),button("Сохранить копию",() => {
              prompt.close(); store(true);
            },"button primary")));
          } else notice(e.message || "Не удалось сохранить запись. Изменения остались в редакторе.");
        } finally {
          blocked = form.inert = close.disabled = false;
        }
      });
    }
    function leave() {
      if (blocked) return;
      syncDraft();
      if (dirty && unsaved) {
        confirmAction("Закрыть без сохранения?","Не удалось сохранить черновик. При закрытии изменения пропадут.","Закрыть",() => d.close(),true);
      } else d.close();
    }
    const hide = () => { if (document.hidden && d.open) syncDraft(); };
    close.onclick = leave;
    d.oncancel = e => { e.preventDefault(); leave(); };
    form.addEventListener("input",() => update());
    d.addEventListener("keydown",e => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); store(); }
    });
    window.addEventListener("pagehide",syncDraft);
    document.addEventListener("visibilitychange",hide);
    d.addEventListener("close",() => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange",hide);
      window.removeEventListener("pagehide",syncDraft);
      onClose?.(saved);
    },{once:true});
    pictures();
    update(false);
    if (draft) local.textContent = "В черновиках";
    return d;
  }

  function fromCard(c) {
    return data.entry({
      date:c.showDate ? c.date : "", title:c.textSheet ? "" : c.caption,
      text:c.textSheet?.text || "", favorite:c.favorite, photos:c.textSheet ? [] : [c.id]
    });
  }
  function group(cards, accept, saved, preferredBookTitle) {
    if (!cards.length) return;
    const entries = cards.map(fromCard);
    if (entries.length === 1 && !preferredBookTitle) return accept(entries[0]);
    const d = panel("jr-bundle","Из альбома",count(entries.length) + " по выбранным кадрам. В дневник попадут только фото, подписи, видимые даты и текст листов.","jr-import");
    const examples = el("div","jr-import-photos");
    for (const c of cards.slice(0,6)) examples.append(thumbElement(c));
    if (cards.length > 6) examples.append(el("span","","+"+(cards.length-6)));
    d.append(examples);
    const first = entries.find(e => e.date);
    const photoIds = entries.flatMap(e => e.photos);
    if (entries.length > 1 && photoIds.length <= 4) {
      menu(d,"Объединить в одну запись","Отредактировать текст и порядок снимков","pen",() => {
        d.close();
        accept(data.entry({ photos:photoIds, date:first?.date || "", title:preferredBookTitle,
          text:entries.map(e => e.text || e.title).filter(Boolean).join("\n\n"), favorite:entries.some(e => e.favorite) }));
      },"jr-group");
    }
    const add = menu(d,"Добавить по отдельности","Каждый лист или снимок станет записью","plus",() => withBusy(add,async () => {
      const now = Date.now();
      const results = await data.add(entries.map((entry,i) => ({ ...entry, added:now-i })));
      d.close();
      saved(results,false);
    }),"jr-separate");
    const arrange = menu(d,"В дневник и в книгу","Добавить записи и сразу открыть макет","journal",() => withBusy(arrange, async () => {
      const now = Date.now();
      const results = await data.add(entries.map((entry,i) => ({ ...entry, added:now-i })));
      d.close();
      saved(results,true);
    }),"jr-arrange");
    d.append(note("Фотографии останутся в альбоме. Сами файлы не дублируются."));
  }

  function photoStrip(entry, photos, viewer) {
    const ids = entry.photos.filter(key => photos.has(key));
    const gallery = el("div","jr-gallery");
    if (!ids.length) return gallery;
    let index = 0;
    const cover = button("",() => viewer(ids,index),"jr-frame","","Рассмотреть фото");
    const dots = el("div","jr-dots");
    function show(i) {
      index = i;
      const c = photos.get(ids[i]);
      const thumb = thumbElement(c);
      thumb.alt = c.caption || "Фотография " + (i+1);
      cover.replaceChildren(thumb);
      cover.dataset.source = c.id;
      if (c.demo) thumb.src = c.src;
      for (const dot of dots.children) dot.setAttribute("aria-pressed",String(Number(dot.dataset.index) === index));
      if (!c.demo && cover.closest("dialog")?.open) viewer.preview(cover);
    }
    gallery.append(cover);
    if (ids.length > 1) {
      ids.forEach((key,i) => {
        const dot = button("",() => show(i),"jr-photo-dot","","Фото " + (i+1));
        dot.dataset.index = i;
        dot.append(thumbElement(photos.get(key)));
        dots.append(dot);
      });
      gallery.append(dots);
    }
    show(0);
    return gallery;
  }
  function displayImage(card, container) {
    return sourceImage(card).then(image => {
      if (!container.isConnected || container.dataset.source !== card.id) return;
      const flip = card.rotate % 2;
      const width = flip ? image.naturalHeight : image.naturalWidth;
      const height = flip ? image.naturalWidth : image.naturalHeight;
      const bound = Math.min(1,1280/Math.max(width,height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1,Math.round(width*bound));
      canvas.height = Math.max(1,Math.round(height*bound));
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      Album.drawPhoto(ctx,image,{...card,fit:"contain"},{ x:0,y:0,width:canvas.width,height:canvas.height });
      canvas.setAttribute("role","img");
      canvas.setAttribute("aria-label",card.caption || "Фотография");
      container.replaceChildren(canvas);
    });
  }
  function lightbox(ids,index,photos) {
    const d = panel("jr-photo","Фотография","","jr-lightbox");
    const box = el("div","jr-full");
    const prev = button("",() => show(index-1),"icon-button","back","Предыдущее фото");
    const next = button("",() => show(index+1),"icon-button","arrow","Следующее фото");
    const num = el("span","");
    const controls = row(prev,num,next);
    controls.hidden = ids.length < 2;
    function show(i) {
      index = (i+ids.length) % ids.length;
      const card = photos.get(ids[index]);
      num.textContent = (index+1)+" из "+ids.length;
      box.dataset.source = card.id;
      box.replaceChildren(thumbElement(card));
      displayImage(card,box).catch(() => notice("Снимок недоступен в полном размере."));
    }
    d.append(box,controls);
    d.onkeydown = event => {
      if (event.key === "ArrowRight") show(index+1);
      if (event.key === "ArrowLeft") show(index-1);
    };
    show(index);
  }

  const months = new Intl.DateTimeFormat("ru-RU",{month:"long",year:"numeric"});
  const monthOf = date => date ? date.slice(0,7) : "none";
  function monthTitle(key) {
    if (!key || key === "none") return "Без даты";
    const name = months.format(new Date(key+"-01T12:00:00")).replace(/\s*г\.$/,"");
    return name.charAt(0).toLocaleUpperCase("ru-RU")+name.slice(1);
  }
  function open(options = {}) {
    if (state.practice) return feed();
    if (state.busy || document.querySelector("#journal-dialog[open]")) return;
    return withBusy(byId("open-journal"),async () => {
      await data.load();
      const photos = await data.album(options.cards);
      const cards = options.cards?.map(c => photos.get(c.id)).filter(Boolean);
      if (cards && cards.length !== options.cards.length) return notice("Состав альбома изменился. Открой дневник и выбери фото заново.");
      feed({ ...options,cards,photos });
    });
  }
  function feed({ cards = null, bookTitle = "", photos = new Map() } = {}) {
    const practice = !!state.practice;
    const ex = example();
    let section = "posts", exampleMode = practice || !data.byDate().length;
    let sources, shown, expanded = new Set(), drawTimer;
    const d = panel("journal-dialog","Дневник","","jr-window jr-home");
    const head = d.querySelector(".dialog-head");
    head.querySelector("h2").prepend(useIcon("journal"));
    const close = head.querySelector("button");
    const makeBook = identify("jr-book",button("В книгу",() => {
      if (section === "books") return book();
      if (!shown.length) return notice("Выбери записи для книги.");
      const ids = shown.map(e => e.id).reverse();
      if (exampleMode) return sampleBook(ids);
      book({ ids, title:subject(ids) });
    },"button compact secondary","novel"));
    const add = identify("jr-new",button("Запись",() => compose(),"button compact primary","plus"));
    add.setAttribute("aria-label","Добавить запись");
    head.insertBefore(makeBook,close);
    head.insertBefore(add,close);

    const root = el("div","jr-stories");
    const side = el("div","jr-sidebar");
    const navigation = el("nav","jr-nav");
    navigation.setAttribute("aria-label","Мой дневник");
    const buttons = {};
    for (const [key,label,icon] of [["posts","Лента","prose"],["books","Книги","novel"],["drafts","Черновики","pen"],["bin","Корзина","trash"]]) {
      const b = identify("jr-"+key,button(label,() => visit(key),"jr-tab",icon));
      b.dataset.name = label;
      buttons[key] = b;
      navigation.append(b);
    }
    const filterButton = identify("jr-find",button("",() => {
      filters.classList.toggle("jr-unfold");
      const visible = filters.classList.contains("jr-unfold");
      filterButton.setAttribute("aria-expanded",String(visible));
      if (visible) search.focus();
    },"icon-button","search","Поиск и фильтры"));
    filterButton.setAttribute("aria-controls","jr-filters");
    filterButton.setAttribute("aria-expanded","false");
    const more = identify("jr-more",button("",extras,"icon-button","dots","Ещё в дневнике"));
    navigation.append(filterButton,more);
    const filters = identify("jr-filters",el("div","jr-filters"));
    const search = identify("jr-search",input("","search",200));
    search.placeholder = "Найти в дневнике";
    search.setAttribute("aria-label","Поиск по тексту, автору, месту и дате");
    const month = identify("jr-month",select([],""));
    month.setAttribute("aria-label","Месяц записи");
    const heart = identify("jr-loved",button("",() => {
      heart.setAttribute("aria-pressed",String(!liked()));
      render();
    },"icon-button","heart","Только избранные"));
    heart.setAttribute("aria-pressed","false");
    const liked = () => heart.getAttribute("aria-pressed") === "true";
    const category = el("div","jr-category");
    category.append(month,heart);
    const reset = identify("jr-reset",button("Сбросить фильтры",() => { clearFilter(); render(); },"text-button","reset"));
    filters.append(search,category,reset);
    search.oninput = () => {
      clearTimeout(drawTimer);
      drawTimer = setTimeout(() => render(),100);
    };
    month.onchange = () => render();
    const pick = identify("jr-import",button("Из альбома",choose,"text-button","album"));
    pick.title = "Добавить фото и текстовые листы";
    const privacy = el("div","jr-discretion");
    const info = identify("jr-info",button("Как хранится дневник",help,"text-button","lock"));
    privacy.append(info);
    side.append(navigation,filters,pick,privacy);
    const stream = identify("jr-feed",el("div","jr-feed"));
    stream.tabIndex = 0;
    stream.setAttribute("role","region");
    stream.setAttribute("aria-label","Лента дневника");
    const inner = el("div","jr-inner");
    stream.append(inner);
    root.append(side,stream);
    d.append(root);

    function showExtras() {
      const drafts = data.drafts();
      const removed = [...data.library.entries,...data.library.books].filter(e => e.removed);
      buttons.drafts.hidden = !drafts.length && section !== "drafts";
      buttons.bin.hidden = !removed.length && section !== "bin";
      buttons.drafts.dataset.count = drafts.length;
      buttons.bin.dataset.count = removed.length;
      more.classList.toggle("has-drafts",!!drafts.length);
      more.setAttribute("aria-label",drafts.length ? "Ещё в дневнике. Есть черновики" : "Ещё в дневнике");
    }
    function extras() {
      const menuPanel = panel("jr-options","Дневник","","narrow");
      const route = callback => () => { menuPanel.close(); callback(); };
      menu(menuPanel,"Из альбома","Собрать записи из снимков и листов","album",route(choose));
      menu(menuPanel,"Получить запись","Добавить историю близкого из файла","envelope",route(() => JournalShare.pick(added => {
        for (const card of added) photos.set(card.id,card);
        exampleMode = false;
        visit("posts");
      })),"jr-receive");
      menu(menuPanel,"Черновики",data.drafts().length ? "Можно продолжить с места остановки" : "Начатые записи и книги","pen",route(() => visit("drafts")),"jr-to-drafts");
      menu(menuPanel,"Корзина","Вернуть или удалить навсегда","trash",route(() => visit("bin")),"jr-to-bin");
      if (!exampleMode && data.byDate().length) {
        menu(menuPanel,"Скачать текст","Все записи в одном файле TXT","download",route(saveText),"jr-export-text");
      }
      menu(menuPanel,"Пример книги","Полистать «Дни у озера»","novel",route(practiceBook),"jr-demo-book");
      menu(menuPanel,"Как хранится дневник","Копия и перенос на другой телефон","lock",route(help));
    }
    function help() {
      const dialog = panel("jr-help","Личный дневник","Записи и книги остаются в этом браузере.","narrow");
      dialog.append(note("Для переноса на другой телефон закрой дневник и выбери «Настройки» → «Сохранить копию альбома». На новом телефоне открой «Импортировать альбом или карточку»."),
        note("В файле без пароля будут записи, книги и весь личный альбом. Корзина и черновики останутся здесь. Записи дневника не входят в QR и синхронизацию с Google Диском."),
        note("Если убрать фото из альбома, оно пропадёт и из книги. Верни его из корзины альбома, чтобы снова увидеть на страницах."));
      if (data.byDate().length) menu(dialog,"Скачать текст записей","Обычный файл TXT без снимков","download",saveText);
    }
    async function saveText() {
      if (practice) return;
      try { await data.load(); } catch { notice("Не удалось прочитать записи. Попробуй ещё раз."); return; }
      if (state.practice || !data.byDate().length) return notice("В дневнике нет записей для скачивания.");
      const articles = data.byDate().reverse().map(e => [
        e.title, [e.author, Album.formatDate(e.date), e.place].filter(Boolean).join(" · "), e.text
      ].filter(Boolean).join("\n\n"));
      download(new Blob(["\ufeff",articles.join("\n\n— — —\n\n")],{type:"text/plain;charset=utf-8"}),"Дневник-"+Album.localDate()+".txt");
    }
    function clearFilter() {
      search.value = "";
      month.value = "";
      heart.setAttribute("aria-pressed","false");
    }
    function visit(key,reset = true) {
      section = key;
      if (reset) clearFilter();
      filters.classList.remove("jr-unfold");
      filterButton.setAttribute("aria-expanded","false");
      render();
    }
    function compose(original, draft) {
      if (practice) return;
      edit({ original, draft, photos, onSaved:() => {
        exampleMode = false;
        visit("posts");
      }, onClose:saved => {
        if (!saved && section === "drafts") render(true);
        else showExtras();
      } });
    }
    function choose() {
      if (practice || state.busy) return;
      Studio.choose({ title:"Фото и текст в дневник", cards:[...photos.values()], upload:true, onUpload:extra => {
        for (const card of extra) photos.set(card.id,card);
        return [...photos.values()];
      }, accept:items => {
        group(items,compose,added);
      }});
    }
    function added(entries, arrange) {
      if (!entries.length) return;
      exampleMode = false;
      visit("posts");
      if (arrange) book({ ids:entries.map(e => e.id), title:bookTitle || "Мой дневник" });
      else notice("В дневнике теперь " + count(data.byDate().length) + ".");
    }
    function subject(ids) {
      if (ids.length === 1) {
        const e = data.byDate().find(e => e.id === ids[0]);
        if (e?.title && e.title.length <= 120) return e.title;
      }
      return month.value && month.value !== "none" ? monthTitle(month.value) : "Мой дневник";
    }
    function sampleBook(ids) {
      JournalBook.open({ ...ex, sample:true, settings:{ ids, title:ex.title, subtitle:ex.subtitle, coverId:ex.entries.at(-1).photos[0] } });
    }
    function book(settings,draft) {
      const entries = data.byDate().reverse();
      if (!entries.length) {
        if (data.library.entries.some(e => e.removed)) {
          return notice("Верни записи из корзины или добавь новую.");
        }
        return practiceBook();
      }
      JournalBook.open({ entries, photos, settings, draft, onSaved:() => visit("books"),
        onClose:() => { if (section === "drafts") render(true); else showExtras(); } });
    }
    const sourceOf = key => sources.get(key);
    const view = (ids,index) => lightbox(ids,index,sources);
    view.preview = node => {
      const c = sourceOf(node.dataset.source);
      if (!c || c.demo || node.querySelector("canvas")) return;
      displayImage(c,node).catch(() => { /* A thumbnail is still available. */ });
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const node = entry.target;
        if (!d.open || !node.isConnected) continue;
        if (entry.isIntersecting) view.preview(node);
        else if (node.querySelector("canvas")) {
          const card = sourceOf(node.dataset.source);
          if (card) node.replaceChildren(thumbElement(card));
        }
      }
    },{ root:stream, rootMargin:"240px 0px" });
    function filtered(entries) {
      const words = normal(search.value).trim().split(/\s+/).filter(Boolean);
      return entries.filter(e => {
        if (liked() && !e.favorite || month.value && month.value !== monthOf(e.date)) return false;
        if (!words.length) return true;
        const content = normal([e.title,e.author,e.place,e.text,Album.formatDate(e.date),e.date,e.date.split("-").reverse().join(".")].join(" "));
        return words.every(word => content.includes(word));
      });
    }
    function trash(type,item) {
      const entry = type === "entries";
      const prompt = entry ? "Вернуть запись можно в корзине дневника. Фото останутся в альбоме." :
        "Все записи останутся в дневнике. Вернуть книгу можно в корзине.";
      confirmAction(entry ? "Убрать запись?" : "Убрать книгу?",prompt,"В корзину",async () => {
        await data.save(type,{...item,removed:Date.now()});
        exampleMode = false;
        render(true);
      },true);
    }
    function actions(type,item) {
      const story = type === "entries";
      const popup = panel("jr-actions",data.titleOf(item),"","narrow");
      const action = callback => () => { popup.close(); callback(); };
      if (story) {
        menu(popup,"Изменить запись","","pen",action(() => compose(item)));
        menu(popup,"Только эту запись в книгу","","journal",action(() => book({ids:[item.id],title:subject([item.id])})));
        menu(popup,"Поделиться записью","Одна история и её фотографии","share",action(() => JournalShare.send(item)),"jr-share");
      } else {
        menu(popup,"Открыть книгу","","journal",action(() => book(item)));
        menu(popup,"Сделать копию","Сохранить другое оформление","bookmark",action(() => book(data.copy(item))));
      }
      menu(popup,"Убрать в корзину","","trash",action(() => trash(type,item)),"jr-trash");
    }
    function post(e) {
      const article = el("article","jr-post");
      article.dataset.entry = e.id;
      const top = el("div","jr-post-top");
      const date = el("time","",Album.formatDate(e.date) || "Без даты");
      if (e.date) date.dateTime = e.date;
      top.append(date);
      if (e.place) {
        const place = el("span","jr-location",e.place);
        place.prepend(useIcon("pin"));
        top.append(place);
      }
      const side = el("div","jr-post-menu");
      const love = button("",() => {
        if (exampleMode) {
          e.favorite = !e.favorite;
          if (liked()) render(true);
          else love.setAttribute("aria-pressed",String(e.favorite));
          return;
        }
        withBusy(love,async () => {
          const saved = await data.save("entries",{...e,favorite:!e.favorite});
          Object.assign(e,saved);
          if (liked()) render(true);
          else love.setAttribute("aria-pressed",String(e.favorite));
        });
      },"icon-button jr-love","heart","Избранное");
      love.setAttribute("aria-pressed",String(e.favorite));
      side.append(love);
      if (!exampleMode) side.append(button("",() => actions("entries",e),"icon-button","dots","Действия с записью"));
      top.append(side);
      article.append(top);
      const body = el("div","jr-post-content");
      if (e.photos.some(key => sources.has(key))) body.append(photoStrip(e,sources,view));
      const caption = el("div","jr-prose");
      if (e.author) caption.append(el("div","jr-byline",e.author));
      if (e.title) caption.append(el("h3","",e.title));
      if (data.visible(e.text)) {
        const paragraph = el("p","jr-words");
        const toggle = button("",() => {
          if (expanded.has(e.id)) expanded.delete(e.id);
          else expanded.add(e.id);
          update();
        },"text-button jr-read");
        function update() {
          const long = e.text.length > 310 || e.text.split("\n").length > 7;
          const full = expanded.has(e.id) || !long;
          toggle.hidden = !long;
          toggle.setAttribute("aria-expanded",String(full));
          toggle.textContent = full ? "Свернуть" : "Читать дальше";
          if (full) paragraph.textContent = e.text;
          else {
            const short = data.shorten(e.text.trimStart().split("\n",6).join("\n"),280);
            paragraph.textContent = short.endsWith("…") ? short : short.trimEnd()+"…";
          }
        }
        update();
        caption.append(paragraph,toggle);
      }
      const missing = e.photos.filter(key => !sources.has(key)).length;
      if (missing) caption.append(note("Фото вне альбома — " + missing + ". Проверь корзину снимков."));
      if (caption.children.length) body.append(caption);
      article.append(body);
      return article;
    }

    function emptyMessage(title,copy,icon,action) {
      const block = el("div","jr-empty");
      block.append(useIcon(icon),el("h3","",title),el("p","",copy));
      if (action) block.append(action);
      inner.append(block);
    }
    function shelfCard(type,item,options = {}) {
      const { draft, removed } = options;
      const entry = type === "entries";
      const box = el("div","jr-book-row");
      const open = button("",() => {
        if (removed) return;
        if (entry) compose(null,draft);
        else book(item,draft);
      },"jr-shelf-item");
      if (removed) open.disabled = true;
      const cover = el("div","jr-mini-book");
      const records = entry ? [item] : item.ids.map(id => byKey.get(id)).filter(Boolean);
      const available = records.flatMap(e => e.photos).filter(id => sources.has(id));
      const thumb = !entry && item.coverId === "-" ? null : sources.get(available.includes(item.coverId) ? item.coverId : available[0]);
      cover.dataset.style = entry ? "entry" : item.theme;
      if (thumb) cover.append(thumbElement(thumb));
      else cover.append(useIcon(entry ? "prose" : "journal"));
      const words = el("div","jr-shelf-title");
      words.append(el("h3","",data.titleOf(item)));
      const size = item.format === "fold" ? "Книжка на A4" : item.format === "a5" ? "A5" : "100 × 148 мм";
      const info = entry ? Album.formatDate(item.date) || "Без даты" :
        count(records.length) + " · " + JournalLayout.styles[item.theme].name + " · " + size;
      words.append(el("p","",info));
      if (draft || removed) words.append(el("small","",(removed ? "Удалено " : "Черновик · ") +
        new Date(draft?.time || item.removed).toLocaleDateString("ru-RU")));
      open.append(cover,words);
      box.append(open);
      if (draft) {
        box.append(button("",() => confirmAction("Удалить черновик?","Сохранённые записи и книги не изменятся.","Удалить",() => {
          if (!data.discard(draft)) notice("Черновик изменился в другой вкладке.");
          render(true);
        },true),"icon-button danger","trash","Удалить черновик"));
      } else if (removed) {
        const restore = button("",() => withBusy(restore,async () => {
          await data.save(type,{...item,removed:0});
          exampleMode = false;
          render(true);
          notice(entry ? "Запись восстановлена." : "Книга восстановлена.");
        }),"icon-button","undo","Вернуть из корзины");
        const destroy = button("",() => confirmAction("Удалить навсегда?",entry ?
          "Запись исчезнет из всех книг. Пустые книги удалятся вместе с ней. Снимки останутся в альбоме." :
          "Макет книги исчезнет. Записи останутся в ленте.","Удалить",async () => {
            await data.remove(type,item);
            render(true);
          },true),"icon-button danger","trash","Удалить навсегда");
        box.append(restore,destroy);
      } else {
        box.append(button("",() => actions(type,item),"icon-button","dots","Действия с книгой"));
      }
      inner.append(box);
    }
    let byKey = new Map();
    function render(keep = false) {
      if (!d.open) return;
      clearTimeout(drawTimer);
      observer.disconnect();
      const scroll = keep ? stream.scrollTop : 0;
      const entries = practice ? [] : data.byDate();
      byKey = new Map(entries.map(e => [e.id,e]));
      if (entries.length) exampleMode = false;
      const demo = section === "posts" && exampleMode;
      sources = demo ? ex.photos : photos;
      const active = demo ? ex.entries.slice().reverse() : entries;
      showExtras();
      const posts = section === "posts";
      filters.hidden = filterButton.hidden = !posts || !active.length;
      makeBook.hidden = !posts && (section !== "books" || !entries.length);
      pick.hidden = !posts;
      if (posts) {
        const selected = month.value;
        month.replaceChildren(new Option("Все месяцы",""));
        for (const key of new Set(active.map(e => monthOf(e.date)))) month.add(new Option(monthTitle(key),key));
        month.value = selected;
        if (month.selectedIndex < 0) month.selectedIndex = 0;
        shown = filtered(active);
      } else shown = [];
      const hasFilters = posts && !!(search.value || liked() || month.value);
      filterButton.classList.toggle("selected",hasFilters);
      reset.hidden = !hasFilters;
      makeBook.disabled = posts && !shown.length;
      for (const [key,b] of Object.entries(buttons)) b.setAttribute("aria-pressed",String(key === section));
      const heading = buttons[section].dataset.name;
      stream.setAttribute("aria-label",heading);
      inner.replaceChildren();
      if (posts) {
        if (demo) {
          const block = el("div","jr-example");
          const text = el("div","");
          text.append(el("strong","","Пример дневника"),el("p","","Создай запись или возьми фото и текст из альбома."));
          const files = button("Из альбома",choose,"text-button","album");
          block.append(text,files);
          if (!practice) {
            block.append(button("",() => {
              try { localStorage.setItem(exampleKey(),"hide"); } catch {}
              exampleMode = false; clearFilter(); render();
            },"icon-button","close","Скрыть пример"));
          }
          inner.append(block);
        }
        if (hasFilters && shown.length) {
          const tally = el("div","jr-tally","В книгу попадёт " + count(shown.length));
          tally.append(button("Сбросить",() => { clearFilter(); render(); },"text-button","reset"));
          inner.append(tally);
        }
        if (!shown.length) {
          if (hasFilters) emptyMessage("Ничего не нашлось","Попробуй другое слово или месяц.","search",
            button("Показать всё",() => { clearFilter(); render(); },"button compact secondary"));
          else emptyMessage("Первая история","Напиши, что хочется запомнить. Снимки можно добавить позже.","pen",
            button("Создать запись",() => compose(),"button primary","plus"));
        }
        let period = "";
        for (const story of shown) {
          const key = monthOf(story.date);
          if (key !== period && (period || !demo && !hasFilters)) inner.append(el("h3","jr-month-title",monthTitle(key)));
          period = key;
          const article = post(story);
          inner.append(article);
          const target = article.querySelector(".jr-frame");
          if (target && !demo) observer.observe(target);
        }
      } else if (section === "books") {
        const books = data.books();
        if (books.length) {
          inner.append(el("h3","jr-month-title",numBooks(books.length)));
          for (const item of books) shelfCard("books",item);
        } else {
          const action = entries.length ? button("Собрать книгу",() => book(),"button primary","novel") :
            button("Полистать пример",practiceBook,"button primary","novel");
          emptyMessage("Книги из твоих записей","Выбери записи, обложку и оформление. Готовый макет можно сохранить здесь и распечатать позже.","journal",action);
        }
      } else if (section === "drafts") {
        const drafts = data.drafts();
        if (!drafts.length) emptyMessage("Черновиков пока нет","Здесь будут начатые записи и макеты книг из этого браузера.","pen");
        else {
          inner.append(el("h3","jr-month-title","Черновики"));
          for (const draft of drafts) shelfCard(draft.type,draft.data,{draft});
        }
      } else {
        const bin = ["entries","books"].flatMap(type => data.library[type].filter(r => r.removed).map(r => ({type,item:r})));
        bin.sort((a,b) => b.item.removed-a.item.removed);
        if (!bin.length) emptyMessage("Корзина пуста","Удалённые записи и книги можно будет вернуть отсюда.","trash");
        else {
          inner.append(el("h3","jr-month-title","Корзина"));
          for (const {type,item} of bin) shelfCard(type,item,{removed:true});
        }
      }
      stream.scrollTop = scroll;
    }
    function exampleKey() {
      return (publicEdition ? "eto-v-albom-public" : "eto-v-albom") + ":journal-example";
    }
    if (!practice) {
      try { if (localStorage.getItem(exampleKey()) === "hide") exampleMode = false; } catch {}
      if (data.library.entries.length) exampleMode = false;
    }
    d.addEventListener("close",() => { clearTimeout(drawTimer); observer.disconnect(); },{once:true});
    render();
    if (cards?.length && !practice) group(cards,compose,added,bookTitle);
    return d;
  }
  function quick() {
    if (state.practice || state.busy) return;
    const sheet = textEditor.snapshot();
    if (!sheet || !data.visible(sheet.text)) {
      notice("Сначала впиши текст истории.");
      byId("text-body").focus();
      return;
    }
    const entry = data.entry({text:sheet.text});
    if (entry.text.length > 200000) {
      notice("В одной записи до 200 000 знаков. Раздели текст на главы в дневнике.");
      return;
    }
    JournalBook.open({ entries:[entry], photos:new Map(), quick:true,
      settings:{title:"Моя история",cover:false,dates:false,size:10.5} });
  }
  function mount() {
    byId("open-journal").onclick = () => open();
    byId("open-journal").disabled = false;
    byId("text-to-book").onclick = quick;
    byId("text-book-shortcut").onclick = quick;
    // Safari leaves the layout viewport at full height above the keyboard.
    // Keep the current field and Save visible without scrolling a modal behind it.
    const viewport = window.visualViewport;
    if (!viewport) return;
    let frame = 0, typing;
    function adjust() {
      frame = 0;
      const field = document.activeElement;
      const dialog = field?.closest(".jr-window[open],.jr-index[open]");
      const keyboard = viewport.scale === 1 && window.innerHeight - viewport.height > 120;
      if (typing && (typing !== dialog || !keyboard)) {
        typing.classList.remove("typing");
        typing = null;
      }
      if (!dialog || !keyboard) return;
      typing = dialog;
      dialog.classList.add("typing");
      dialog.style.setProperty("--visible-height",viewport.height + "px");
      dialog.style.setProperty("--visible-top",viewport.offsetTop + "px");
      if (!field.matches("input,textarea")) return;
      const pane = field.closest(".jr-compose,.jr-tools,.jr-index,.jr-sidebar");
      if (!pane) return;
      const bounds = pane.getBoundingClientRect(), rect = field.getBoundingClientRect();
      if (rect.top < bounds.top) pane.scrollTop += rect.top - bounds.top - 8;
      else if (rect.bottom > bounds.bottom) pane.scrollTop += rect.bottom - bounds.bottom + 8;
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(adjust);
    }
    viewport.addEventListener("resize",schedule);
    viewport.addEventListener("scroll",schedule);
    document.addEventListener("focusin",schedule);
  }
  return { mount, open, example, practiceBook, practiceEntry };
})();
