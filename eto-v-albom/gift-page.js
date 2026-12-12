"use strict";

const element = id => document.getElementById(id);
const audio = element("gift-audio");

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

function voicePlayer(blob) {
  const play = element("play");
  const seek = element("seek");
  const voice = element("voice");
  const shape = element("play-shape");
  const playShape = shape.getAttribute("d");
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
  for (const event of ["loadedmetadata", "timeupdate", "durationchange", "seeking"]) audio.addEventListener(event, showTime);
  for (const event of ["play", "pause", "ended"]) audio.addEventListener(event, showAction);
  audio.addEventListener("error", useNativeControls);
  play.addEventListener("click", () => {
    if (audio.paused) audio.play().catch(useNativeControls);
    else audio.pause();
  });
  seek.addEventListener("input", () => { audio.currentTime = Number(seek.value); });
  audio.src = URL.createObjectURL(blob);
  voice.hidden = false;
  showAction();
}

async function openGift() {
  const card = await AlbumGifts.read();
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
  frame.style.aspectRatio = String(aspect);
  if (rotated) {
    // Use the visible frame even when a tall photograph reaches the viewport height limit.
    const fit = () => {
      photo.style.width = frame.clientHeight + "px";
      photo.style.height = frame.clientWidth + "px";
    };
    new ResizeObserver(fit).observe(frame);
  }
  photo.style.transform = "rotate(" + (card.rotate * 90) + "deg)";
  photo.alt = title;
  photo.src = URL.createObjectURL(card.image);
  const fields = [
    ["gift-date", card.showDate ? [Album.formatDate(card.date), card.time].filter(Boolean).join(" · ") : ""],
    ["gift-first-memory", card.myMemory],
    ["gift-memory", card.otherMemory]
  ];
  for (const [id, text] of fields) {
    element(id).textContent = text;
    element(id).hidden = !text.trim();
  }
  if (card.audio) voicePlayer(card.audio);
  const link = Album.cleanLink(card.audioLink);
  if (link) {
    element("gift-external-audio").href = link;
    element("gift-external-audio").hidden = false;
  }
  element("gift-state").hidden = true;
  const article = element("gift-card");
  article.classList.toggle("simple", !card.audio && !link && !card.myMemory.trim() && !card.otherMemory.trim());
  article.hidden = false;
}

element("retry").onclick = () => location.reload();
window.addEventListener("hashchange", () => location.reload());
window.addEventListener("pagehide", () => audio.pause());
window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
openGift().catch(error => {
  element("gift-loading").textContent = error.message || "Не удалось открыть карточку.";
  element("retry").hidden = !location.hash;
});
