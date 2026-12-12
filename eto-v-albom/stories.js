"use strict";

const SharedBook=(()=>{
  const {button,row,note,panel}=Studio;
  const when = at => new Date(at).toLocaleString("ru-RU",{day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit",timeZoneName:"short"});
  function nextDay(year=0) {
    const d=new Date();
    if(year)d.setFullYear(d.getFullYear()+year);
    else d.setDate(d.getDate()+1);
    return Album.localDate(d);
  }
  function songStatus(value) {
    const link=Album.cleanLink(value);
    const bad=!!value&&!link;
    byId("story-listen").hidden=!link;
    byId("story-clear").hidden=!value;
    byId("story-song").setAttribute("aria-invalid",String(bad));
    if(link) byId("story-listen").href=link;
    else byId("story-listen").removeAttribute("href");
    const text=byId("song-note");
    text.dataset.error=String(bad);
    text.textContent=bad?"Используй полную ссылку https:// без логина и пароля. Изменение пока не сохранено.":
      link?"Трек откроется на "+new URL(link).hostname+".":"На карточке будет кнопка перехода к музыке.";
    return !bad;
  }
  function dateValid(){
    const input=byId("story-date");
    return !byId("story-lock").checked || (input.value && Album.validDate(input.value) && input.validity.valid);
  }
  function explain(){
    const c=memoryCard();
    if(!c)return;
    const active=byId("story-lock").checked;
    byId("capsule-fields").hidden=!active;
    const info=byId("capsule-note");
    const hint=byId("story-status");
    info.dataset.error=String(!dateValid());
    info.textContent=!dateValid()?"Выбери день, начиная с завтрашнего.":active&&c.openAt?"Открытие "+when(c.openAt)+".":"";
    const labels=[];
    if(c.song)labels.push("Музыка");
    if(active) labels.push("Капсула времени");
    byId("story-summary").textContent=labels.join(" · ")||"Музыка и капсула времени";
    hint.textContent=active&&c.openAt&&dateValid()?"По QR с "+when(c.openAt)+". "+(c.giftLink?
      "Правки вступают в силу после обновления. Ранее скачанные копии останутся у получателей.":"Создай карточку ниже, чтобы поставить замок на послание."):"";
    if(active && !c.giftLink && c.audioLink) hint.textContent+=" До создания карточки на листе остаётся прямая ссылка на аудио.";
  }
  function populate(card) {
    byId("story-song").value=card.song||"";
    byId("story-date").min=nextDay();
    byId("story-date").value=card.openAt>Date.now()?Album.localDate(new Date(card.openAt)):nextDay(1);
    byId("story-lock").checked=card.openAt>Date.now();
    byId("story-more").open=false;
    songStatus(card.song||"");
    explain();
  }
  function changeDate() {
    if(!dateValid()){explain();return;}
    const date=byId("story-date").value;
    const at=byId("story-lock").checked?new Date(date+"T00:00:00").getTime():0;
    updateMemory({openAt:at});
    explain();
  }
  function valid(){
    if (!songStatus(byId("story-song").value.trim()) || !dateValid()) {
      byId("story-more").open=true;
      const bad=byId("story-song").getAttribute("aria-invalid")==="true";
      byId(bad?"story-song":"story-date").focus();
      showGiftStatus(bad?"Проверь ссылку на песню.":"Проверь дату капсулы.",true);
      return false;
    }
    return true;
  }
  document.addEventListener("DOMContentLoaded",()=>{
    byId("story-song").oninput=e=>{
      const value=e.target.value.trim();
      if (songStatus(value)) updateMemory({song:Album.cleanLink(value)});
      explain();
    };
    byId("story-clear").onclick=()=>{
      byId("story-song").value="";
      byId("story-song").oninput({target:byId("story-song")});
    };
    byId("story-lock").onchange=changeDate;
    byId("story-date").oninput=changeDate;
  });
  function controls(parent,album,cards) {
    const b=button("",()=>publish(album,cards),"book-control","qr");
    b.id="book-qr";
    const title=textElement("span",album.link?"Управление QR альбома":"Один QR для всего альбома");
    title.append(textElement("small",album.link?"Обновить, напечатать обложку или отключить ссылку":"Фотографии, голос и истории на одной странице"));
    b.append(title,useIcon("arrow"));
    parent.insertBefore(b,parent.querySelector(".studio-grid")||null);
  }
  function publish(album,cards) {
    const d=panel("book-share","Цифровой альбом",album.name,"narrow");
    const sorted=cards.slice().sort((a,b)=>Number(b.id===album.cover)-Number(a.id===album.cover));
    const info=note(cardLabel(sorted.length)+" · "+sorted.filter(c=>c.audio).length+" с голосом · "+sorted.filter(c=>c.myMemory||c.otherMemory).length+" с историями");
    const copy=textElement("div","","book-permission");
    copy.append(useIcon("lock"),note("На твой Google Диск попадёт зашифрованная копия выбранных фото целиком, обе истории, подписи, видимые даты, аудио и ссылки. По QR их увидит любой без входа. Максимум 64 МБ."));
    const result=textElement("div","","published-book");
    const msg=note("");
    msg.setAttribute("role","status");msg.id="book-status";
    const submit=button("",()=>withBusy(submit,async()=>{
      if(!state.db){msg.textContent="Сначала разреши браузеру сохранять альбом.";return;}
      const future=sorted.find(c=>c.openAt>Date.now());
      if (future) {msg.textContent="В подборке есть закрытая капсула. Убери этот кадр из подборки или дождись открытия.";return;}
      d.firstChild.querySelector("button").disabled=true;
      const cancel=e=>e.preventDefault();
      d.addEventListener("cancel",cancel);
      result.inert=true;
      try {
        msg.textContent="Подключаем Google Диск…";
        await AlbumGifts.connect();
        const link=await AlbumGifts.makeLink(album.pending||album.link);
        album.pending=link;
        Studio.save();
        const saved=await AlbumGifts.save(link,{giftLink:album.link,bookTitle:album.name,
          bookCards:sorted.map(c=>({...c})),onProgress:(i,n)=>{msg.textContent="Готовим фото "+i+" из "+n+"…";}});
        album.link=saved;
        delete album.pending;
        Studio.save();
        render();
        msg.textContent="Альбом доступен по QR. Открой его перед печатью.";
      } catch(error) {
        msg.textContent=error.message||"Не удалось создать QR альбома.";
      } finally {
        result.inert=false;
        d.firstChild.querySelector("button").disabled=false;
        d.removeEventListener("cancel",cancel);
      }
    }),"button primary");
    submit.id="book-publish";
    const guidance=note("");
    d.append(info,copy,result,guidance,msg,submit);
    function render() {
      const link=album.link;
      result.replaceChildren();
      result.hidden=!link;
      submit.textContent=link?"Обновить альбом по QR":"Создать QR через Google Диск";
      submit.disabled=!sorted.length || sorted.some(c=>c.openAt>Date.now());
      guidance.textContent=submit.disabled?(sorted.length?"В подборке есть закрытая капсула. Исключи её из альбома перед публикацией.":"Добавь в альбом фото."):
        link?"Новые снимки и правки будут доступны по той же ссылке только после обновления.":"Первой откроется обложка. Содержимое можно обновить после печати.";
      if (!link) return;
      const qr=document.createElement("canvas");qr.width=qr.height=360;
      qr.id="book-code";qr.setAttribute("role","img");qr.setAttribute("aria-label","QR альбома");
      Album.drawQR(qr.getContext("2d"),link,{x:0,y:0,size:360});
      const url=textElement("a","Открыть альбом","button compact secondary");
      url.target="_blank";url.rel="noopener noreferrer";url.href=link;url.id="book-open";
      const manual=Studio.input(link,"text",400);
      manual.readOnly=manual.hidden=true;manual.setAttribute("aria-label","Ссылка на альбом");
      const copy=button("Скопировать ссылку",async()=>{
        try {
          await navigator.clipboard.writeText(link);
          msg.textContent="Ссылка скопирована.";
        } catch {
          manual.hidden=false;manual.focus();manual.select();
          msg.textContent="Скопируй выделенную ссылку.";
        }
      },"text-button","share");
      const cover=button("Напечатать обложку",()=>PrintStudio.open("cover",[sorted[0]],{heading:album.name,link}),"button compact secondary","print");
      cover.id="book-print";
      cover.disabled=!sorted[0]||sorted[0].openAt>Date.now();
      const revoke=button("Отключить ссылку",()=>Studio.confirmAction("Отключить QR альбома?","Этот код перестанет работать на всех напечатанных обложках. Скачанные копии останутся у получателей.","Отключить",async()=>{
        try {
          await AlbumGifts.connect();
          await AlbumGifts.revoke(link);
          album.link="";
          delete album.pending;
          Studio.save();
          render();
          msg.textContent="Доступ по ссылке закрыт.";
        } catch(error) {msg.textContent=error.message;}
      },true),"text-button danger");
      revoke.id="book-revoke";
      result.append(qr,row(url,cover),row(copy,revoke),manual);
    }
    render();
    AlbumGifts.prepare().catch(error=>{msg.textContent=error.message;});
    d.addEventListener("close",()=>{
      const panel=byId("collection-detail");
      if(panel?.open) {
        const remove=panel.querySelector(".text-button.danger");
        remove.disabled=!!album.link;
        panel.querySelector(".qr-removal")?.remove();
        if (album.link) {
          const hint=note("Перед удалением альбома отключи его QR.");
          hint.classList.add("qr-removal");
          panel.append(hint);
        }
        const b=panel.querySelector("#book-qr");
        if(b) {
          const host=b.parentElement;
          b.remove();
          controls(host,album,cards);
        }
      }
    });
  }
  return {controls,populate,valid,explain};
})();
