"use strict";

const PrintStudio = (() => {
  const { types, config, palettes, capacity, arrange, draw } = PrintLayouts;
  const { button, input, field, select, note, row, panel } = Studio;
  const styles = [["marck","Перо"],["bad","Дневник"],["hand","Рукописный"],["classic","Классический"],["sans","Печатный"]];
  const tones = {milk:"Слоновая кость",white:"Белая",blush:"Пудровая",mint:"Шалфей",navy:"Чернильная"};
  function launcher(body) {
    const grid = textElement("div","","print-launch");
    const head = Studio.section("Макеты для печати");
    head.classList.add("visually-hidden");
    body.append(head,grid);
    for (const [type,[name,hint]] of Object.entries(types)) {
      if (type === "cover") continue;
      const b = button("", () => open(type), "print-kind");
      b.dataset.print = type;
      const art = document.createElement("canvas");
      art.setAttribute("aria-hidden","true");
      art.width=146; art.height=216;
      const wrap=textElement("span","","print-mini");
      wrap.append(art);
      const label = textElement("span",name);
      label.append(textElement("small",hint));
      b.append(wrap,label);
      grid.append(b);
    }
    // Generic examples avoid quietly mixing personal photos with a newly opened template.
    illustrate(grid).catch(() => { grid.classList.add("no-sample"); });
  }
  let samples;
  async function illustrate(grid) {
    const items=seed();
    if (!samples) samples=Promise.all(items.map(c=>Album.imageFrom(c.thumbSrc))).catch(error=>{samples=null;throw error});
    const imgs=await samples;
    await printFonts;
    if (!grid.isConnected) return;
    const paper=document.createElement("canvas");
    const demoSets={ booth:[0,3,2,2,0,3], instant:[0], compare:[0,3], calendar:[3], mini:[1,2,3,0], postcard:[2],series:[3,0,2,1] };
    const byID=new Map(items.map((c,i)=>[c.id,imgs[i]]));
    for(const b of grid.children) {
      const type=b.dataset.print;
      const o=config(type);
      if (type==="instant") o.label="На память";
      if (type==="postcard") { o.heading="С любовью";o.variant="love";o.tone="blush"; }
      if (type==="mini") o.guides=true;
      if (type==="booth") { o.tone="white";o.guides=true; }
      if (type==="series") o.captions=false;
      const page=arrange(demoSets[type].map(i=>items[i]),o)[0];
      draw(paper,page,page.list.map(c=>byID.get(c.id)),o);
      const canvas=b.querySelector("canvas");
      canvas.width=Math.round(216*paper.width/paper.height);
      const ctx=canvas.getContext("2d");
      ctx.imageSmoothingQuality="high";
      ctx.drawImage(paper,0,0,canvas.width,canvas.height);
    }
    paper.width=paper.height=1;
    grid.classList.add("ready");
  }

  function startSelection(type,o) {
    const start=current();
    let pool=catalog();
    if (type==="series") return pool.filter(c=>!c.printed).length ? pool.filter(c=>!c.printed) : pool;
    if (start) pool=[start,...pool.filter(c=>c.id!==start.id)];
    return pool.slice(0,type==="mini"?1:capacity(o));
  }
  function check(title, value, onChange, id="") {
    const b=textElement("label","","format-check");
    const control=document.createElement("input");
    control.type="checkbox"; control.className="switch"; control.checked=value;
    if (id) control.id=id;
    control.onchange=()=>onChange(control.checked);
    b.append(textElement("span",title),control);
    return b;
  }
  // Large sheets should not hold e.g. sixteen full camera originals. Keep
  // one decode in flight and retain a raster with at least a 35% sampling
  // margin over the maximum print crop. Measurement stays in source pixels.
  async function loadSheet(page,o,cancelled=()=>false) {
    const frames=PrintLayouts.frameBounds(page,o);
    if(!frames)return imagesForPage(page.list);
    const unique=new Map();
    let volume=0;
    for(const [i,c] of page.list.entries()) {
      if(!c)continue;
      const frame=frames[i];
      const need=c.rotate%2 ? {width:frame.height,height:frame.width} : frame;
      const prior=unique.get(c.id);
      if(!prior)volume+=c.width*c.height*4;
      unique.set(c.id,{card:c,width:Math.max(prior?.width||0,need.width),height:Math.max(prior?.height||0,need.height)});
    }
    if(unique.size<3||volume<=48*1024*1024)return imagesForPage(page.list);
    const ready=new Map();
    for (const [id,{card,width,height}] of unique) {
      if(cancelled())throw new DOMException("Отменено","AbortError");
      const raw=await PhotoLab.source(card);
      const w=raw.naturalWidth,h=raw.naturalHeight;
      const scale=1.35*Math.max(width/w,height/h)*Math.max(card.zoom||1,1);
      if(scale>=.9) {ready.set(id,raw);continue;}
      const compact=PhotoLab.raster(raw,0,Math.ceil(Math.max(w,h)*scale));
      compact.naturalWidth=w;compact.naturalHeight=h;
      ready.set(id,compact);
      if(raw instanceof HTMLCanvasElement) raw.width=raw.height=1;
    }
    return page.list.map(c=>c?ready.get(c.id):null);
  }
  function open(type,initial=null,extra={}) {
    const o=Object.assign(config(type),extra);
    const [title,,variants]=types[type];
    let chosen=initial?.slice() || startSelection(type,o);
    let pages=[], position=0, generation=0, ready=null, drag=null, surface=null, yearPhotos=[];
    const d=panel("format-studio",title,"","format-dialog");
    d.dataset.format=type;
    const head=d.firstChild;
    const count=textElement("span","","studio-page-count");
    count.setAttribute("aria-live","polite");
    head.insertBefore(count,head.lastChild);
    const info=textElement("div","","format-stage");
    const sheet=textElement("div","","format-sheet");
    const paper=document.createElement("canvas");
    paper.id="format-preview";
    paper.setAttribute("role","img");
    paper.setAttribute("aria-label","Предпросмотр листа «"+title+"»");
    const zoom=button("",()=>{ if (ready) SheetDetail.open(paper); },"icon-button format-zoom","full","Увеличить лист");
    const prev=button("",()=>{if(position) { position--; paint(); }},"icon-button format-prev","back","Предыдущий лист");
    const next=button("",()=>{if(position+1<pages.length) { position++; paint(); }},"icon-button format-next","arrow","Следующий лист");
    const empty=button("Выбрать фото",pick,"button primary","plus");
    const pageText=textElement("span","","format-index");
    sheet.append(paper);
    info.append(sheet,prev,next,zoom,empty,pageText);
    const controls=textElement("div","","format-controls");
    const stack=textElement("div","","format-stack");
    stack.append(info,controls);
    const warnings=textElement("div","","sheet-notes");
    warnings.id="studio-warnings";
    warnings.setAttribute("role","status");
    warnings.hidden=true;
    const actions=textElement("div","","format-footer");
    const print=button("Печатать",()=>output("print",print),"button primary","print");
    print.id="format-print";
    const jpg=button("JPG",()=>output("jpg",jpg),"button secondary","download");
    jpg.id="format-jpg";
    const pdf=button("PDF",()=>output("pdf",pdf),"button secondary","download");
    pdf.id="format-pdf";
    const text=textElement("span","JPG для одного листа · PDF для всех","format-legend");
    actions.append(text,print,jpg,pdf);
    d.append(stack,actions);
    const pickButton=button("Выбрать фото",pick,"button compact secondary","album");
    pickButton.id="format-choose";
    const gallery=textElement("div","","format-photos");
    if (type!=="cover") controls.append(pickButton,gallery);
    const variant=select(variants,o.variant);
    variant.id="format-variant";
    if (variants.length>1) controls.append(field(type==="postcard"?"Повод":"Вариант",variant));
    variant.onchange=()=>{
      const previous=o.variant;
      o.variant=variant.value;
      if (type==="postcard") {
        o.heading=variant.selectedOptions[0].text;
        d.querySelector("#format-heading").value=o.heading;
        if (o.variant==="winter") setTone("navy");
        else if (o.variant==="love") setTone("blush");
        else if (o.variant==="thanks") setTone("mint");
        else setTone("milk");
      }
      if(type==="calendar" && previous!==o.variant) {
        if(o.variant==="1") {
          yearPhotos=chosen.slice();
          chosen=chosen.slice(0,1);
        } else if(chosen.length===1) {
          const source=yearPhotos.length && yearPhotos[0].id===chosen[0].id ? yearPhotos : catalog();
          chosen=chosen.concat(source.filter(c=>c.id!==chosen[0].id)).slice(0,12);
        }
        position=0;
        thumbnails();
      }
      rebuild(true);
    };
    function bind(key,title,placeholder="",length=45,kind="text") {
      const item=kind==="textarea"?document.createElement("textarea"):input(o[key],kind,length);
      item.id="format-"+key;
      item.value=o[key];
      item.placeholder=placeholder;
      item.maxLength=length;
      if(kind==="textarea") item.rows=3;
      const label=field(title,item);
      controls.append(label);
      item.oninput=()=>{
        if(kind==="month" && !/^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(item.value)) { ready=null; enabled(false); return; }
        if(kind==="number" && !item.validity.valid) { ready=null; enabled(false); return; }
        o[key]=item.value;
        paint();
      };
      return item;
    }
    function toggle(key,label,update) {
      const el=check(label,o[key],value=>{o[key]=value;update?update(value):rebuild();},"format-"+key);
      controls.append(el);
      return el;
    }
    let instantLabel, guides, fill, fit, repeat, qr, month, day;
    if(type==="calendar") {
      month=bind("month","Начало календаря","ГГГГ-ММ",7,"month");
      month.min="1900-01"; month.max="2199-12";month.required=true;
      day=bind("day","Обвести число","Без отметки",2,"number");
      day.min="1"; day.max="31"; day.step="1";day.inputMode="numeric";
    }
    if(type==="compare") {
      bind("then","Первый кадр","Например, 2015",32);bind("now","Второй кадр","Например, 2026",32);
      const reverse=button("Поменять местами",()=>{
        const start=position*2;
        if (chosen[start+1]) { [chosen[start],chosen[start+1]]=[chosen[start+1],chosen[start]]; thumbnails();rebuild(true); }
      },"text-button","swap");
      controls.append(reverse);
    }
    if(type==="booth") {
      bind("strip","Подпись на полосках","Например, Вдвоём",28);
      repeat=toggle("repeat","Две одинаковые полоски",()=>rebuild(true));
    }
    if(type==="instant") instantLabel=bind("label","Общая подпись","Использовать подписи снимков",60);
    if(type==="postcard" || type==="cover") bind("heading",type==="cover"?"Название":"Заголовок","Поздравление",64);
    if(type==="postcard") bind("message","Пожелание","Напиши несколько тёплых слов",180,"textarea");
    if(["series","instant"].includes(type)) {
      toggle("captions","Печатать подписи",value=>{
        if(instantLabel) instantLabel.parentElement.hidden=!value;
        rebuild();
      });
      toggle("dates","Печатать даты");
    }
    if(["instant","mini","booth"].includes(type)) {
      fill=toggle("fill","Повторять до полного листа",()=>rebuild(true));
      guides=toggle("guides","Печатать линии разреза");
    }
    if (type!=="mini" && type!=="series") {
      const fonts=select(styles,o.font);
      fonts.id="format-font";
      fonts.onchange=()=>{o.font=fonts.value; paint();};
      controls.append(field("Шрифт",fonts));
    }
    fit=select([["cover","Заполнить рамку"],["contain","Показать фото целиком"]],o.fit);
    fit.id="format-fit";
    fit.onchange=()=>{o.fit=fit.value;rebuild(true);};
    controls.append(field("Кадрирование",fit));
    const cropNote=note("Можно двигать снимки в рамках прямо на листе.");
    const smart=button("Сохранить лица на листе",async()=>{
      if (!ready || state.busy) return;
      const original=ready;
      smart.disabled=true;
      let changed=0;
      try {
        for (const [i,place] of original.geometry.placements.entries()) {
          if (!place?.photo || original.geometry.cards[i]?.textSheet) continue;
          const result=await PhotoLab.smart(original.geometry.cards[i],place.photo.frame);
          if (original!==ready || !d.open) return;
          if (result.values) {o.edits.set(position+"."+i,result.values);changed++;}
        }
        paint();
        notice(changed?"Проверь кадрирование. Обработано "+cardLabel(changed)+".":"На этом листе лиц не нашлось.");
      } catch {notice("Не удалось обработать лист. Можно вписать фото целиком.");}
      finally {smart.disabled=false;}
    },"text-button","spark");
    smart.id="format-smart";
    controls.append(cropNote,smart);
    const colors=textElement("div","","format-palette");
    for(const [tone,[color]] of Object.entries(palettes)) {
      const swatch=button("",()=>{setTone(tone);paint();},"format-tone","",tones[tone]);
      swatch.dataset.tone=tone;
      swatch.style.backgroundColor=color;
      colors.append(swatch);
    }
    function setTone(key) {
      o.tone=key;
      for(const b of colors.children) b.setAttribute("aria-pressed",String(b.dataset.tone===key));
    }
    setTone(o.tone);
    controls.append(field("Бумага",colors));
    if(!["mini","cover","instant","booth"].includes(type)) qr=toggle("qr","Печатать QR снимков");
    const usage=note("");
    controls.append(usage,warnings);
    if (type==="cover") {
      controls.append(note("Этот QR открывает цифровой альбом. Перед печатью проверь ссылку на телефоне."));
    }
    function pick() {
      const existing=chosen.map(c=>c.id);
      const source=chosen[0]?.demo && !hasPhotos()?catalog():personal();
      Studio.choose({title:type==="compare"?"Снимки для сравнения":"Выбрать фото",cards:source,
        initial:existing,upload:true,limit:type==="calendar"?Number(o.variant):Infinity,
        min:type==="compare" && source.length>1?2:1,accept:cards=>{
          chosen=cards;position=0;thumbnails();rebuild(true);
        }});
    }
    function thumbnails() {
      pickButton.lastChild.textContent="Выбрать фото · "+chosen.length;
      gallery.replaceChildren();
      for (const [index,c] of chosen.slice(0,7).entries()) {
        const tile=button("",()=>{position=Math.max(0,pages.findIndex(p=>p.list.some(x=>x?.id===c.id)));paint();},"format-thumb","",titleFor(c));
        tile.append(thumbElement(c));
        tile.dataset.id=c.id;
        tile.dataset.index=index;
        gallery.append(tile);
      }
      if(chosen.length>7) gallery.append(button("+"+(chosen.length-7),pick,"format-thumb"));
      gallery.hidden=chosen.length===0;
    }
    function rebuild(resetEdits=false) {
      if (resetEdits) o.edits.clear();
      pages=arrange(chosen,o);
      position=Album.clamp(position,0,Math.max(0,pages.length-1));
      if (guides) guides.hidden=type==="instant" && o.variant==="1";
      if (fill) fill.hidden=type==="instant" && o.variant==="1";
      if (qr) qr.hidden=!chosen.some(linked);
      const onlyText=chosen.length>0 && chosen.every(c=>c.textSheet);
      fit.disabled=onlyText;
      fit.value=onlyText?"contain":o.fit;
      fit.querySelector('[value="contain"]').textContent=onlyText?"Текст всегда целиком":"Показать фото целиком";
      const repetition=chosen.length && (type==="calendar"&&o.variant==="12"&&chosen.length<12 ||
        o.fill&&["mini","booth","instant"].includes(type)&&chosen.length%capacity(o)!==0);
      const notes=[];
      if (!onlyText && chosen.some(c=>c.textSheet)) notes.push("Кадрирование меняет только фото. Текст остаётся целиком.");
      if (repetition) notes.push("Часть кадров повторяется. Чтобы заменить их, выбери больше фото.");
      if (type==="compare" && chosen.length%2) notes.push("Для последнего сравнения нужен второй кадр.");
      if (type==="series") notes.push("Порядок и поворот листа подобраны под пропорции снимков.");
      if (!o.qr && type!=="cover" && chosen.some(linked)) notes.push("QR снимков не печатаются.");
      if (o.guides && guides && !guides.hidden) notes.push("Пунктир будет на отпечатке.");
      usage.textContent=notes.join(" ");
      paint();
    }
    function enabled(value) {
      print.disabled=pdf.disabled=jpg.disabled=!value;
      zoom.disabled=!value;
    }
    function invalid() {
      return !!(month && (!month.validity.valid || !/^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(month.value)) ||
        day && !day.validity.valid || type==="compare"&&chosen.length%2);
    }
    async function paint() {
      const rev=++generation;
      const page=pages[position];
      ready=null;
      enabled(false);
      prev.hidden=next.hidden=pages.length<2;
      prev.disabled=position===0; next.disabled=position>=pages.length-1;
      sheet.hidden=zoom.hidden=!page;
      empty.hidden=!!page;
      count.textContent=page?sheetLabel(pages.length):"";
      pageText.textContent=page?[page.size.widthMM+" × "+page.size.heightMM+" мм",pages.length>1?position+1+" / "+pages.length:""].filter(Boolean).join("   ·   "):"";
      cropNote.hidden=o.fit!=="cover" || !page?.list.some(c=>c&&!c.textSheet);
      smart.hidden=cropNote.hidden;
      if (!page) {surface=null;return;}
      for (const b of gallery.children) b.classList.toggle("active",page.list.some(c=>c&&c.id===b.dataset.id));
      try {
        const key=JSON.stringify([o.variant,page.layout?.template,page.size.width,
          page.list.map(c=>c&&[c.id,c.rotate,c.zoom,c.adjust])]);
        if(surface?.key!==key) {
          const entry={key};
          surface=entry;
          entry.promise=loadSheet(page,o,()=>!d.open||surface!==entry).catch(error=>{
            if(surface===entry)surface=null;
            throw error;
          });
        }
        const [images]=await Promise.all([surface.promise,printFonts]);
        if (rev!==generation || !d.open) return;
        const geometry=draw(paper,page,images,o);
        sheet.style.setProperty("--aspect",String(paper.width/paper.height));
        sheet.classList.toggle("landscape",page.size.landscape);
        const messages=PrintReview.warnings(geometry,geometry.cards);
        const loss=Math.max(0,...geometry.placements.map(item=>PhotoLab.hiddenPart(item?.photo)));
        cropNote.textContent=(loss>=8?"Вне рамки до "+loss+"% кадра. ":"")+"Перетащи фото в рамке, чтобы выбрать видимую часть.";
        if(geometry.month && Number(o.day)>geometry.month.days) messages.push("В этом месяце нет выбранного числа.");
        PrintReview.notes(warnings,messages);
        paper.classList.toggle("draggable",!cropNote.hidden);
        ready={page,images,geometry};
        enabled(!invalid());
      } catch(error) { if (rev===generation) failure(error); }
    }
    function output(kind,owner) {
      if (!ready || invalid() || state.busy) return;
      const all=kind==="jpg"?[pages[position]]:pages.slice();
      const displayed=ready;
      const settings={...o,edits:new Map(o.edits)};
      const name="Album-"+type+"-"+Album.localDate();
      withBusy(owner,async()=>{
        const canvas=document.createElement("canvas");
        const pagesOut=[];
        controls.inert=true;
        info.inert=true;
        try {
          await prepareBatch(all,"Готовим "+sheetLabel(all.length),async page=>{
            const images=page===displayed.page?displayed.images:await loadSheet(page,settings);
            const geometry=draw(canvas,page,images,settings);
            const blob=await Album.withPrintDensity(await Album.encodeJPEG(canvas));
            const {cards,...size}=geometry;
            pagesOut.push({...size,blob,warnings:PrintReview.warnings(geometry,cards)});
          });
          if (kind==="print") await preparePrint(pagesOut,name);
          else if (kind==="jpg") download(pagesOut[0].blob,name+"-"+(position+1)+".jpg");
          else download(await Album.pdfFromPages(pagesOut),name+".pdf");
        } finally {
          controls.inert=false;
          info.inert=false;
          canvas.width=canvas.height=1;
        }
      });
    }
    paper.addEventListener("pointerdown",e=>{
      if(!ready||drag||e.button!==0||o.fit!=="cover")return;
      const bounds=paper.getBoundingClientRect();
      const scaleX=paper.width/bounds.width,scaleY=paper.height/bounds.height;
      const x=(e.clientX-bounds.left)*scaleX,y=(e.clientY-bounds.top)*scaleY;
      const i=ready.geometry.placements.findIndex(p=>{
        const b=p?.photo?.frame;
        return b&&x>=b.x&&x<b.x+b.width&&y>=b.y&&y<b.y+b.height;
      });
      if(i<0||ready.geometry.cards[i]?.textSheet)return;
      paper.setPointerCapture(e.pointerId);
      const photo=ready.geometry.placements[i].photo,c=ready.geometry.cards[i];
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,cropX:c.cropX,cropY:c.cropY,
        scaleX,scaleY,overflowX:photo.overflowX,overflowY:photo.overflowY,key:position+"."+i};
    });
    paper.addEventListener("pointermove",e=>{
      if(!drag||drag.id!==e.pointerId||!ready)return;
      o.edits.set(drag.key,Album.cropAfterDrag(drag,e.clientX,e.clientY));
      if (drag.frame) return;
      drag.frame=requestAnimationFrame(()=>{
        if(!ready||!drag)return;
        ready.geometry=draw(paper,ready.page,ready.images,o);
        drag.frame=0;
      });
    });
    paper.addEventListener("lostpointercapture",()=>{drag=null;if(d.open)paint();});
    d.addEventListener("close",()=>{ generation++; ready=null;surface=null;drag=null;paper.width=paper.height=1; });
    thumbnails();
    rebuild();
    return d;
  }
  return { launcher, open, check, loadSheet };
})();
