"use strict";

const AlbumTheme=(()=>{
  const root=document.documentElement;
  const prefix=root.dataset.edition==="public" ? "eto-v-albom-public" : "eto-v-albom";
  const key=prefix+":appearance";
  const scheme=matchMedia("(prefers-color-scheme: dark)");
  const motion=matchMedia("(prefers-reduced-motion: reduce)");
  const seasons={original:"На память",winter:"Новый год",spring:"Весна",summer:"Лето",autumn:"Осень",vintage:"Винтаж"};
  const modes={day:"Светлая",night:"Вечерняя",system:"Как на устройстве"};
  const color=document.querySelector('meta[name="theme-color"]');
  let current,temporary=false;
  const init=()=>{
    let values={};
    try { values=JSON.parse(localStorage.getItem(key)) || {}; } catch {}
    current={ season:Object.hasOwn(seasons,values.season)?values.season:"original",
      mode:Object.hasOwn(modes,values.mode)?values.mode:"day",animate:values.animate!==false };
    apply();
  };
  function apply(){
    const night=current.mode==="night" || (current.mode==="system" && scheme.matches);
    root.dataset.night=night?"yes":"no";
    root.dataset.season=current.season;
    root.dataset.animate=current.animate?"on":"off";
    color.content=night?"#211e1c":root.dataset.decor==="on"?"#fcf9f1":"#fcfbf8";
    const now=document.getElementById("appearance-now");
    if(now)now.textContent=modes[current.mode]+" · "+(root.dataset.decor==="on"?seasons[current.season]:"без декора");
    const d=document.getElementById("appearance-panel");
    if(d) {
      for(const b of d.querySelectorAll("[data-look]"))b.setAttribute("aria-pressed",String(b.dataset.look===current.season));
      const select=d.querySelector("#light-mode");
      if(select)select.value=current.mode;
      const animate=d.querySelector("#animate-photos");
      if(animate)animate.checked=current.animate;
      const status=d.querySelector(".theme-status");
      if(status)status.textContent=temporary?"Настройки действуют до перезагрузки страницы.":root.dataset.decor==="off"?
        "Декор выключен. Чтобы увидеть выбранный сезон, включи «Декор альбома» в настройках.":motion.matches?
        "На устройстве включено уменьшение движения. Анимация приостановлена.":"Тема и анимация видны только на экране.";
    }
  }
  function update(values){
    current={...current,...values};
    try{localStorage.setItem(key,JSON.stringify(current));temporary=false;}catch{temporary=true;}
    apply();
  }
  init();
  scheme.addEventListener?.("change",apply);
  motion.addEventListener?.("change",apply);
  window.addEventListener("storage",e=>{
    if(e.key===key||e.key===null)init();
    else if(e.key===prefix+":decor")apply();
  });
  window.addEventListener("pageshow",e=>{if(e.persisted&&!temporary)init();});
  document.addEventListener("DOMContentLoaded",()=>{
    const panel=document.getElementById("appearance");
    if(!panel)return;
    document.getElementById("show-decor").addEventListener("change",apply);
    panel.onclick=()=>{
      const {button,panel,field,select,note}=Studio;
      const d=panel("appearance-panel","Темы и анимация","","narrow");
      const list=textElement("div","","theme-choices");
      for(const [id,name] of Object.entries(seasons)){
        const b=button(name,()=>update({season:id}),"season-choice");
        b.dataset.look=id;
        b.prepend(textElement("span","","season-sample"));
        list.append(b);
      }
      const mode=select(Object.entries(modes),current.mode);
      mode.id="light-mode";
      mode.onchange=()=>update({mode:mode.value});
      const animate=PrintStudio.check("Проявление и перелистывание",current.animate,value=>update({animate:value}),"animate-photos");
      const status=note("");
      status.classList.add("theme-status");
      status.setAttribute("role","status");
      const done=button("Готово",()=>d.close(),"button primary","check");
      done.id="theme-done";
      d.append(list,field("Тема интерфейса",mode),animate,status,done);
      apply();
    };
    apply();
  });
  function turn(node,fresh,direction=1) {
    if(!current.animate||motion.matches||root.dataset.decor!=="on")return;
    if(fresh) return node.animate?.([
      {opacity:.4,filter:"saturate(.04) brightness(1.5)",transform:"translateY(-5px) rotate(-1.3deg)"},
      {opacity:1,filter:"saturate(.66) brightness(1.12)",transform:"translateY(1px)",offset:.58},
      {opacity:1,filter:"none",transform:"none"}
    ],{duration:540,easing:"ease-out"});
    return node.animate?.([
      {opacity:.54,transform:"perspective(1300px) translateX("+direction*12+"px) rotateY("+direction*19+"deg) rotate("+direction*.95+"deg)"},
      {opacity:1,transform:"perspective(1300px) translateX(0) rotateY(0deg) rotate(0deg)"}
    ],{duration:245,easing:"cubic-bezier(.19,.68,.26,1)"});
  }
  return {turn};
})();
