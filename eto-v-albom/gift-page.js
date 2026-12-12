"use strict";

const element = id => document.getElementById(id);
const audio = element("gift-audio");
let voiceURL = "", photoURL = "", resize;
let voiceBound = false;
let cards = [], position = 0;

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

function voicePlayer(blob) {
  audio.pause();
  if (voiceURL) URL.revokeObjectURL(voiceURL);
  voiceURL = "";
  audio.hidden = true;
  element("voice").hidden = true;
  audio.removeAttribute("src");
  audio.load();
  if (!blob) return;
  const play = element("play");
  const seek = element("seek");
  const voice = element("voice");
  const shape = element("play-shape");
  const playShape = shape.dataset.paused || shape.getAttribute("d");
  shape.dataset.paused = playShape;
  function showTime() {
    const known = Number.isFinite(audio.duration) && audio.duration > 0;
    seek.disabled = !known;
    seek.max = known ? audio.duration : 1;
    seek.value = known ? audio.currentTime : 0;
    const elapsed = formatTime(audio.currentTime);
    const total = known ? formatTime(audio.duration) : "";
    seek.setAttribute("aria-valuetext", total ? elapsed + " из " + total : elapsed);
    seek.style.setProperty("--played", (known ? 100 * audio.currentTime / audio.duration : 0) + "%");
    element("duration").value = total ? elapsed + " / " + total : elapsed;
  }
  function showAction() {
    play.setAttribute("aria-label", audio.paused ? "Воспроизвести послание" : "Пауза");
    shape.setAttribute("d", audio.paused ? playShape : "M5 4h5v16H5ZM14 4h5v16h-5Z");
    showTime();
  }
  function useNativeControls() {
    voice.hidden = true;
    audio.hidden = false;
  }
  if (!voiceBound) {
    voiceBound = true;
    for (const event of ["loadedmetadata","timeupdate","durationchange","seeking"]) audio.addEventListener(event,showTime);
    for (const event of ["play","pause","ended"]) audio.addEventListener(event,showAction);
    audio.addEventListener("error",() => { if (voiceURL) useNativeControls(); });
    play.addEventListener("click",() => {
      const requested = voiceURL;
      if (audio.paused) audio.play().catch(() => { if (requested && voiceURL === requested) useNativeControls(); });
      else audio.pause();
    });
    seek.addEventListener("input",() => { audio.currentTime = Number(seek.value); });
  }
  voiceURL = URL.createObjectURL(blob);
  audio.src = voiceURL;
  voice.hidden = false;
  showAction();
}

function display(index) {
  if (index < 0 || index >= cards.length) return;
  const card = cards[index];
  const dir = index > position ? 1 : -1;
  position = index;
  element("book-prev").disabled = index === 0;
  element("book-next").disabled = index === cards.length - 1;
  element("book-position").textContent = (index + 1) + " из " + cards.length;
  const title = card.caption.trim() || "Тебе на память";
  element("gift-title").textContent = title;
  element("gift-title").className = Album.captionStyle(card.captionStyle);
  const pen = element("gift-ink");
  pen.hidden = card.captionStyle !== "ink" || !card.signature?.length;
  element("gift-title").hidden = !pen.hidden;
  if (!pen.hidden) {
    const ctx = pen.getContext("2d");
    ctx.clearRect(0,0,pen.width,pen.height);
    Album.drawInk(ctx,card.signature,{x:18,y:8,width:1164,height:244},"#203344");
  }
  const photo = element("gift-photo");
  const rotated = card.rotate % 2;
  const aspect = rotated ? card.height / card.width : card.width / card.height;
  const frame = photo.parentElement;
  resize?.disconnect();
  photo.style.width = photo.style.height = "";
  frame.style.aspectRatio = String(aspect);
  if (rotated) {
    // Use the visible frame even when a tall photograph reaches the viewport height limit.
    const fit = () => {
      photo.style.width = frame.clientHeight + "px";
      photo.style.height = frame.clientWidth + "px";
    };
    resize = new ResizeObserver(fit);
    resize.observe(frame);
  }
  photo.style.transform = "rotate(" + (card.rotate * 90) + "deg)";
  photo.alt = title;
  if (photoURL) URL.revokeObjectURL(photoURL);
  photoURL = URL.createObjectURL(card.image);
  photo.src = photoURL;
  const fields = [
    ["gift-date", card.showDate ? [Album.formatDate(card.date), card.time].filter(Boolean).join(" · ") : ""],
    ["gift-first-memory", card.myMemory],
    ["gift-memory", card.otherMemory]
  ];
  for (const [id, text] of fields) {
    element(id).textContent = text;
    element(id).hidden = !text.trim();
  }
  voicePlayer(card.audio);
  const link = Album.cleanLink(card.audioLink);
  element("gift-external-audio").hidden = true;
  element("gift-external-audio").removeAttribute("href");
  if (link) {
    element("gift-external-audio").href = link;
    element("gift-external-audio").hidden = false;
  }
  const song = Album.cleanLink(card.song);
  const listen = element("gift-song");
  listen.hidden = !song;
  listen.removeAttribute("href");
  if (song) {
    listen.href = song;
    listen.textContent = "♫  Послушать песню · " + new URL(song).hostname;
  }
  element("gift-state").hidden = true;
  const article = element("gift-card");
  article.classList.toggle("simple", !card.audio && !link && !song && !card.myMemory.trim() && !card.otherMemory.trim());
  const turning = !article.hidden;
  article.hidden = false;
  if (turning && document.documentElement.dataset.decor === "on" && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    article.animate?.([{opacity:.42,transform:"translateX("+dir*11+"px) rotate("+dir*.5+"deg)"},{opacity:1,transform:"none"}],
      {duration:200,easing:"ease-out"});
  }
}

function enableSlides() {
  const play=element("book-play");
  let timer=0;
  function pause() {
    clearTimeout(timer);
    timer=0;
    play.setAttribute("aria-pressed","false");
    play.querySelector("span").textContent="Слайд-шоу";
  }
  function schedule() {
    if (position>=cards.length-1 || document.hidden) {pause();return;}
    const c=cards[position];
    const length=(c.caption+c.myMemory+c.otherMemory).trim().length;
    timer=setTimeout(()=>{
      if (!audio.paused || document.hidden) {pause();return;}
      display(position+1);
      schedule();
    }, Math.max(5200,Math.min(24000,2200+length*64)));
  }
  play.onclick=()=>{
    if (timer) {pause();return;}
    if (position===cards.length-1) display(0);
    audio.pause();
    play.setAttribute("aria-pressed","true");
    play.querySelector("span").textContent="Пауза";
    schedule();
  };
  // Leave time to read a story, and never cut off an active voice message.
  audio.addEventListener("play",pause);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
  window.addEventListener("pagehide",pause);
  element("gift-card").addEventListener("pointerdown",pause);
  return index=>{pause();display(index);};
}

async function openGift() {
  const result = await AlbumGifts.read(true);
  if (result.lockedUntil) {
    const at = new Date(result.lockedUntil);
    element("capsule-wait").hidden = false;
    element("capsule-opens").dateTime = at.toISOString();
    element("capsule-opens").textContent = at.toLocaleString("ru-RU", {day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit",timeZoneName:"short"});
    element("gift-loading").textContent = "До этой даты послание запечатано. Сохрани QR и загляни сюда в день открытия.";
    const check = () => {
      if (Date.now()>=result.lockedUntil+3200) location.reload();
      else setTimeout(check,Math.max(1000,Math.min(result.lockedUntil-Date.now()+3400,3600000)));
    };
    check();
    return;
  }
  cards = result.cards;
  if (result.title) {
    element("book-title").textContent = result.title;
    element("book-nav").hidden = false;
    element("book-nav").querySelector("nav").hidden = cards.length <= 1;
    const move=enableSlides();
    element("book-prev").onclick = () => move(position-1);
    element("book-next").onclick = () => move(position+1);
    document.addEventListener("keydown",event => {
      if (event.target.matches("input,audio")) return;
      if (event.key==="ArrowRight")move(position+1);
      if (event.key==="ArrowLeft")move(position-1);
      if (event.key==="Escape" && element("book-play").getAttribute("aria-pressed")==="true") element("book-play").click();
    });
    let from=null;
    const cover=element("gift-photo").parentElement;
    cover.addEventListener("touchstart",e=>{from=e.touches.length===1?e.touches[0]:null;},{passive:true});
    cover.addEventListener("touchend",e=>{
      if (!from || e.touches.length) return;
      const dx=e.changedTouches[0].clientX-from.clientX;
      const dy=e.changedTouches[0].clientY-from.clientY;
      from=null;
      if(Math.abs(dx)>52&&Math.abs(dx)>Math.abs(dy)*1.3) move(position+(dx<0?1:-1));
    },{passive:true});
  }
  display(0);
}

element("retry").onclick = () => location.reload();
window.addEventListener("hashchange", () => location.reload());
window.addEventListener("pagehide", () => audio.pause());
window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
openGift().catch(error => {
  element("gift-loading").textContent = error.message || "Не удалось открыть карточку.";
  element("retry").hidden = !location.hash;
});
