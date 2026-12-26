"use strict";

// A contribution is one user-selected story. Rebuild its images and a strict
// allow-list of fields rather than sharing references into the sender's album.
const JournalShare = (() => {
  const { button, panel, row, note } = Studio;
  const data = JournalData;
  const title = entry => [entry.title, entry.author, Album.formatDate(entry.date), entry.place].filter(Boolean).join(" · ");
  const noStory = "Выбери файл одной записи. Копию всего альбома можно открыть в настройках.";
  function safeEntry(source, ids, id) {
    const { date, author, place, title, text } = source;
    return data.entry({ id, date, author, place, title, text, photos:ids });
  }
  async function picture(image, rotate, date) {
    const canvas = document.createElement("canvas");
    const width = rotate % 2 ? image.naturalHeight : image.naturalWidth;
    const height = rotate % 2 ? image.naturalWidth : image.naturalHeight;
    async function resized(max,quality) {
      const ratio = Math.min(1,max/Math.max(width,height));
      canvas.width = Math.max(1,Math.round(width*ratio));
      canvas.height = Math.max(1,Math.round(height*ratio));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Не хватает памяти для фото. Закрой лишние окна и попробуй снова.");
      Album.drawPhoto(ctx,image,{ rotate,fit:"contain" },{ x:0,y:0,width:canvas.width,height:canvas.height });
      return Album.encodeJPEG(canvas,quality);
    }
    try {
      const blob = await resized(2400,.95);
      const dims = { width:canvas.width, height:canvas.height };
      const thumbnail = await resized(280,.88);
      return Album.makeCard({ ...dims, name:"Из дневника", image:blob, thumbnail, date, showDate:!!date,
        captionStyle:"classic", fit:"contain" });
    } finally {
      canvas.width = canvas.height = 1;
    }
  }
  async function prepare(entry, dialog) {
    const cards = [];
    const available = await data.forSharing(entry);
    for (const key of entry.photos) {
      if (!dialog.open) return null;
      const card = available.get(key);
      if (!card || card.textSheet) throw new Error("В записи не хватает фото. Верни снимок из корзины или убери его из записи.");
      cards.push(await picture(await sourceImage(card),card.rotate,entry.date));
    }
    // A newly downloaded copy of the same contribution must not add four
    // duplicate images. Keep the local story and album ids out of the file.
    let transferId;
    if (globalThis.crypto?.subtle) {
      const content = [entry.id,entry.date,entry.author,entry.title,entry.place,entry.text,
        entry.photos.map(id => [id,available.get(id).rotate,available.get(id).adjust])];
      const bytes = new TextEncoder().encode("journal-share-1/" + JSON.stringify(content));
      const key = new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
      transferId = Array.from(key,b => b.toString(16).padStart(2,"0")).join("");
    }
    const outgoing = safeEntry(entry,cards.map(c => c.id),transferId);
    const journal = { version:1,entries:[outgoing],books:[] };
    const archive = await Album.encodeArchive(cards,false,{ sharedStory:1,journal });
    await data.verify([entry],available);
    const file = new File([archive],"История-" + (entry.date || Album.localDate()) + ".albom.json",{type:archive.type});
    return { file,cards };
  }
  function preview(dialog, entry, photos) {
    const box = textElement("div","","jr-contribution");
    if (title(entry)) box.append(textElement("strong",title(entry)));
    if (entry.text) box.append(textElement("p",entry.text));
    const images = textElement("div","","jr-import-photos");
    const urls = [];
    for (const card of photos) {
      const image = document.createElement("img");
      image.alt = "";
      image.src = URL.createObjectURL(card.thumbnail || card.image);
      urls.push(image.src);
      images.append(image);
    }
    if (urls.length) box.append(images);
    dialog.append(box);
    dialog.addEventListener("close",() => urls.forEach(url => URL.revokeObjectURL(url)),{once:true});
  }
  function send(entry) {
    if (state.practice || state.busy) return;
    const d = panel("jr-outgoing","Поделиться записью","Получатель сможет добавить эту историю в свой дневник.");
    const hint = note("Готовим файл на устройстве…");
    hint.setAttribute("role","status");
    d.append(hint);
    // Preparing does not send anything. The second, explicit tap hands a file to
    // the system share sheet while the mobile browser still has user activation.
    prepare(entry,d).then(parcel => {
      if (!d.open || !parcel) return;
      const { file,cards } = parcel;
      preview(d,entry,cards);
      hint.textContent = "В файле без пароля только эта запись и её снимки целиком. Голос, QR и другие записи останутся в альбоме.";
      const save = button("Скачать файл",() => download(file,file.name),"button primary","download");
      save.id = "jr-download-story";
      const actions = row(save);
      const payload = { files:[file] };
      let shareable = false;
      try { shareable = !!navigator.share && navigator.canShare?.(payload); } catch {}
      if (shareable) {
        const native = button("Поделиться",async () => {
          try { await navigator.share(payload); }
          catch (e) { if (e.name !== "AbortError") notice("Скачай файл и отправь его как документ."); }
        },"button secondary","share");
        actions.append(native);
      }
      d.append(actions,note("Чтобы открыть, выбери «Дневник» → «Ещё» → «Получить запись»."));
    }).catch(e => {
      hint.dataset.error = "true";
      hint.textContent = e.message || "Не удалось подготовить запись.";
    });
  }
  async function receive(cards,editor,onAdded,active = () => true) {
    if (state.practice || !active()) return;
    if (editor?.sharedStory !== 1 || cards.length > 4 || cards.some(c => c.textSheet)) throw new Error(noStory);
    const doc = data.normalize(editor.journal);
    const [source] = doc.entries;
    if (!source || doc.entries.length !== 1 || doc.books.length || source.removed ||
        !data.hasEntry(source) || source.photos.length !== cards.length ||
        source.photos.some((key,i) => key !== cards[i].id)) throw new Error(noStory);
    await data.load();
    if (state.practice || !active()) return;
    const exists = data.library.entries.find(e => e.id === source.id);
    if (exists) return notice(exists.removed ? "Эта запись в корзине дневника." : "Эта запись уже в дневнике.");
    const photos = [];
    for (const c of cards) {
      // Recreate thumbnails from the actual photo. Incoming ids, locations,
      // private messages, external links, and other card metadata are discarded.
      photos.push(await picture(await Album.imageFrom(c.image),0,source.date));
      if (state.practice || !active()) return;
    }
    const entry = safeEntry(source,photos.map(c => c.id),source.id);
    const d = panel("jr-incoming","Добавить в дневник?",photos.length ?
      "Новые фотографии также появятся в альбоме." : "В файле одна текстовая запись.");
    preview(d,entry,photos);
    const cancel = button("Отмена",() => d.close(),"button secondary");
    const add = button("В дневник",async () => {
      if (state.busy) return;
      const close = d.querySelector("[data-close]");
      let saved = false;
      await withBusy(add,async () => {
        close.disabled = cancel.disabled = true;
        d.oncancel = e => e.preventDefault();
        try {
          await data.acceptStory(entry,photos);
          if (photos.length) displayAddedCards(photos);
          saved = true;
          d.close();
        } catch (e) {
          notice(e.message || "Браузер не сохранил историю.");
        } finally {
          close.disabled = cancel.disabled = false;
          d.oncancel = null;
        }
      });
      if (saved) {
        await onAdded?.(photos);
        notice(state.db ? "История добавлена в дневник." : "Сохрани копию до закрытия вкладки.");
      }
    },"button primary","journal");
    add.id = "jr-accept";
    d.append(row(cancel,add));
  }
  function pick(onAdded) {
    if (state.practice || state.busy) return;
    const input = document.createElement("input");
    input.type = "file";
    input.id = "jr-attachment";
    input.accept = ".json,application/json";
    input.hidden = true;
    const parent = document.querySelector("#journal-dialog[open]");
    if (!parent) return;
    parent.querySelector("#jr-attachment")?.remove();
    parent.append(input);
    input.oncancel = () => input.remove();
    input.onchange = () => {
      const file = input.files[0];
      input.remove();
      if (!file || !parent.open) return;
      withBusy(null,async () => {
        try {
          if (file.size > 60*1024*1024) throw new Error("Файл записи больше 60 МБ.");
          const {cards,editor} = await Album.decodeArchive(file,true);
          await receive(cards,editor,onAdded,() => parent.open);
        } catch (e) { if (parent.open) notice(e instanceof SyntaxError ? noStory : e.message || noStory); }
      });
    };
    input.click();
  }
  return { send,receive,pick };
})();
