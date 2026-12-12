"use strict";
const PhotoLab=(()=>{
  const {panel,button,row,field,note,menu,section}=Studio;
  const jobs=new Map(),faces=new Map();
  let worker=null,seq=0,restTimer;
  function shutdown() {
    worker?.terminate();
    worker=null;
    for (const task of jobs.values()) task.reject(new Error("Обработка прервалась."));
    jobs.clear();
  }
  function run(job,pixels,width,height,recipe) {
    clearTimeout(restTimer);
    return new Promise((resolve,reject)=>{
      if(!worker) {
        worker=new Worker("photo-worker.js");
        worker.onmessage=({data})=>{
          const item=jobs.get(data.id);
          if(!item)return;
          jobs.delete(data.id);
          if(data.error)item.reject(new Error("Не удалось запустить обработку снимка."));
          else item.resolve(data.result);
          if(!jobs.size)restTimer=setTimeout(shutdown,90000);
        };
        worker.onerror=shutdown;
      }
      const id=++seq;
      const timeout=setTimeout(()=>{ if(jobs.has(id)) shutdown(); },30000);
      jobs.set(id,{ resolve:r=>{clearTimeout(timeout);resolve(r);}, reject:e=>{clearTimeout(timeout);reject(e);} });
      worker.postMessage({id,job,buffer:pixels.buffer,width,height,recipe},[pixels.buffer]);
    });
  }
  function raster(image,rotation=0,maxSize=Infinity) {
    const canvas=document.createElement("canvas");
    const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height;
    const ratio=Math.min(1,maxSize/Math.max(w,h));
    const width=Math.max(1,Math.round(w*ratio)),height=Math.max(1,Math.round(h*ratio));
    canvas.width=rotation%2?height:width;
    canvas.height=rotation%2?width:height;
    const ctx=canvas.getContext("2d",{alpha:false,willReadFrequently:true});
    ctx.save();
    ctx.imageSmoothingQuality="high";
    ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(rotation*Math.PI/2);
    ctx.drawImage(image,-width/2,-height/2,width,height);
    ctx.restore();
    canvas.naturalWidth=canvas.width;canvas.naturalHeight=canvas.height;
    return canvas;
  }
  async function source(card) {
    const recipe=Album.cleanAdjust(card.adjust);
    const img=await Album.imageFrom(card.image||card.src);
    if(!recipe) return img;
    const canvas=raster(img);
    const {width,height}=canvas;
    const ctx=canvas.getContext("2d");
    const pixels=ctx.getImageData(0,0,width,height);
    try {
      const bytes=await run("adjust",pixels.data,width,height,recipe);
      ctx.putImageData(new ImageData(new Uint8ClampedArray(bytes),width,height),0,0);
    } catch {
      // Old WebKit/webviews can prohibit worker transfers. Re-read the canvas after the transfer.
      for(let y=0;y<height;y+=192) {
        const rows=ctx.getImageData(0,y,width,Math.min(192,height-y));
        PhotoPixels.apply(rows.data,recipe);
        ctx.putImageData(rows,0,y);
        if (y%768===0) await new Promise(r=>setTimeout(r,0));
      }
    }
    return canvas;
  }
  async function detect(card) {
    const key=card.id+":"+card.rotate;
    if(faces.has(key)) return faces.get(key);
    const src=await Album.imageFrom(card.image||card.src);
    const canvas=raster(src,card.rotate,576);
    const {width,height}=canvas;
    const bytes=canvas.getContext("2d").getImageData(0,0,width,height).data;
    const gray=new Uint8Array(width*height);
    for(let i=0;i<gray.length;i++) gray[i]=(2*bytes[i*4]+7*bytes[i*4+1]+bytes[i*4+2])/10;
    canvas.width=canvas.height=1;
    const found=await run("faces",gray,width,height);
    if(faces.size>=200)faces.delete(faces.keys().next().value);
    faces.set(key,found);
    return found;
  }
  async function smart(c,frame) {
    const found=await detect(c);
    if (!found.length) return {message:"Лиц не нашлось. Оставили текущее кадрирование.",count:0};
    const {width,height}=Album.fitImage({...c,fit:"cover",zoom:1},{naturalWidth:c.width,naturalHeight:c.height},frame);
    function axis(k,size,span,focus) {
      const low=Math.max(0,Math.min(...found.map(b=>b[k]-b[size]*(k==="y"?.82:.69))));
      const high=Math.min(1,Math.max(...found.map(b=>b[k]+b[size]*.65)));
      if (high-low>span+.00001) return null;
      if(span>.99999)return 0;
      const min=Math.max(0,high-span),max=Math.min(low,1-span);
      const start=Album.clamp((low+high)/2-focus*span,min,max);
      return Album.clamp(2*start/(1-span)-1,-1,1);
    }
    const x=axis("x","w",frame.width/width,.5);
    const y=axis("y","h",frame.height/height,.42);
    const keep=x===null || y===null;
    return {count:found.length, values:{fit:keep?"contain":"cover",zoom:1,cropX:keep?0:x,cropY:keep?0:y},
      message:keep?"Чтобы не обрезать лица, вписали всё фото.":"Кадр подобран по лицам. Проверь, всё ли на месте."};
  }
  function hiddenPart(photo) {
    if(!photo?.frame)return 0;
    return Math.min(99,Math.round(100*(1-Math.min(1,photo.frame.width/photo.width)*Math.min(1,photo.frame.height/photo.height))));
  }
  function indicate(primary) {
    const b=byId("photo-lab");
    const hidden=hiddenPart(primary);
    const label=hidden>=8?"Вне рамки "+hidden+"% снимка. Обработка и границы кадра":"Обработка и границы кадра";
    b.title=label;b.setAttribute("aria-label",label);
    b.classList.toggle("cropped",hidden>=8);
  }
  function launcher(body) {
    if(!current() || state.settings.layout==="custom")return;
    const pane=textElement("div","","studio-links photo-links");
    pane.append(section("Текущий снимок"));
    menu(pane,"Обработка","Цвет, лица и границы","tune",()=>open(body.closest("dialog")),"studio-retouch");
    menu(pane,"Свой почерк","Подпись от руки","pen",sign,"studio-ink");
    body.insertBefore(pane,body.querySelector(".studio-links"));
  }
  function closeTools(d) {
    d.close();
    for(const id of ["studio-home","actions-dialog"]) if(byId(id)?.open)byId(id).close();
  }
  function sign() {
    const c=current();
    if(!c||state.settings.layout==="custom")return;
    const d=panel("ink-dialog","Свой почерк","Напиши что-нибудь пальцем, стилусом или мышью. Для длинной подписи можно повернуть телефон.","ink-dialog");
    const canvas=document.createElement("canvas");
    canvas.id="ink-pad";canvas.width=1200;canvas.height=300;
    canvas.setAttribute("role","img");canvas.setAttribute("aria-label","Поле для подписи от руки");
    const ink=(c.signature||[]).map(a=>a.slice());
    const ctx=canvas.getContext("2d");
    let active=null;
    const undo=button("Отменить штрих",()=>{ink.pop();draw();},"text-button","undo");
    const clear=button("Очистить",()=>{ink.length=0;draw();},"text-button","trash");
    const remove=button("Убрать с фото",()=>{
      if(c!==current())return;
      changeCard({captionStyle:"hand",signature:null});
      closeTools(d);
    },"text-button danger");
    remove.hidden=!c.signature?.length;
    const apply=button("На фотографию",()=>{
      if(c!==current())return;
      const strokes=Album.cleanSignature(ink);
      if(!strokes){ notice("Слишком много штрихов. Убери несколько и попробуй снова.");return; }
      changeCard({signature:strokes,captionStyle:"ink"});
      if (state.settings.layout!=="caption") changeSettings({layout:"caption"});
      setTool(null);
      closeTools(d);
    },"button primary","check");
    apply.id="ink-apply";undo.id="ink-undo";clear.id="ink-clear";
    d.append(canvas,row(undo,clear),note("Подпись заменит печатный текст в нижнем поле. Текст можно вернуть, выбрав шрифт."),row(remove,apply));
    function draw() {
      ctx.clearRect(0,0,1200,300);
      Album.drawInk(ctx,ink,{x:0,y:0,width:1200,height:300},"#22384c",false);
      apply.disabled=clear.disabled=undo.disabled=!ink.length;
    }
    function point(e) {
      if(e.pointerId!==active||!ink.length)return;
      const r=canvas.getBoundingClientRect();
      const stroke=ink.at(-1);
      const x=Album.clamp(Math.round(1200*(e.clientX-r.left)/r.width),0,1200);
      const y=Album.clamp(Math.round(300*(e.clientY-r.top)/r.height),0,300);
      if(stroke.length && Math.hypot(x-stroke.at(-2),y-stroke.at(-1))<2)return;
      if(ink.reduce((n,s)=>n+s.length,0)>=32000) {active=null;notice("Место для штрихов закончилось.");return;}
      stroke.push(x,y);
      draw();
    }
    canvas.onpointerdown=e=>{
      if(active!==null||e.button!==0)return;
      if(ink.length>=180){notice("Хватит места только на 180 штрихов.");return;}
      active=e.pointerId;
      canvas.setPointerCapture(active);
      ink.push([]);
      point(e);
    };
    canvas.onpointermove=e=>{
      if(e.pointerId!==active)return;
      const pts=e.getCoalescedEvents?.();
      if(pts?.length)pts.forEach(point);else point(e);
    };
    canvas.onpointerup=e=>{if(e.pointerId===active){point(e);active=null;}};
    canvas.onlostpointercapture=e=>{if(e.pointerId===active)active=null;};
    draw();
  }

  async function open(parent=null) {
    const card=current();
    if (!card || state.settings.layout==="custom")return;
    if (!await sheetReady(parent) || current()!==card || !previewGeometry?.primary) return;
    const frame=previewGeometry.primary.frame;
    const d=panel("lab-dialog","Обработка фото","","studio-wide lab-dialog");
    const preview=textElement("div","","lab-sample");
    const canvas=document.createElement("canvas");
    canvas.id="lab-canvas";
    canvas.setAttribute("role","img");
    canvas.setAttribute("aria-label","Сравнение оригинала и обработки с границами кадра");
    const status=note("Загружаем фото…");
    status.setAttribute("role","status");
    const sample=textElement("div","","lab-photo");
    sample.append(canvas);
    const compare=button("Показать исходник",()=>{
      before=!before;
      compare.textContent=before?"Показать обработку":"Показать исходник";
      compare.setAttribute("aria-pressed",String(before));draw();
    },"text-button");
    compare.id="lab-before";compare.setAttribute("aria-pressed","false");
    const toggle=PrintStudio.check("Границы",true,enabled=>{bounds=enabled;draw();},"lab-bounds");
    preview.append(sample,row(compare,toggle),status);
    const edits=textElement("div","","lab-sliders");
    const auto=button("Автокоррекция",()=>{recipe=PhotoPixels.auto(original.data);sync();},"button compact secondary","spark");
    const reset=button("Сбросить",()=>{recipe=PhotoPixels.empty();sync();},"text-button");
    auto.id="lab-auto";reset.id="lab-reset";
    const ranges=[];
    const cropStatus=note("");
    cropStatus.setAttribute("role","status");
    const crop=button("Сохранить лица в кадре",async()=>{
      crop.disabled=true;
      cropStatus.textContent="Ищем лица на устройстве…";
      try {
        const result=await smart(card,frame);
        if(result.values) Object.assign(position,result.values);
        cropStatus.textContent=result.message;
        bounds=byId("lab-bounds").checked=true;
        draw();
      } catch {
        cropStatus.textContent="Поиск лиц сейчас недоступен. Попробуй «Вписать целиком».";
      } finally {crop.disabled=false;}
    },"button compact secondary","spark");
    crop.id="lab-smart";
    const fit=button("Вписать целиком",()=>{
      position={fit:position.fit==="contain"?"cover":"contain",cropX:card.cropX,cropY:card.cropY,zoom:card.zoom};
      cropStatus.textContent="";
      draw();
    },"text-button");
    fit.id="lab-fit";
    const apply=button("Применить",()=>{
      if(card!==current())return;
      changeCard({...position,adjust:Album.cleanAdjust(recipe)});
      closeTools(d);
    },"button primary","check");
    apply.id="lab-apply";
    const body=textElement("div","","lab-body");
    body.append(preview,edits);
    const footer=row(note("Оригинал останется в альбоме."),apply);
    footer.classList.add("lab-footer");
    d.append(body,footer);
    let recipe={...PhotoPixels.empty(),...card.adjust},before=false,bounds=true,original,work,raf=0;
    let position={fit:card.fit,cropX:card.cropX,cropY:card.cropY,zoom:card.zoom};
    edits.append(row(auto,reset));
    for(const [key,name] of [["brightness","Яркость"],["contrast","Контраст"],["saturation","Насыщенность"],["warmth","Баланс белого"]]) {
      const input=document.createElement("input");
      input.type="range";input.min="-100";input.max="100";input.id="lab-"+key;
      input.setAttribute("aria-label",name);
      const label=field(name,input);
      const value=textElement("output","");
      value.setAttribute("for",input.id);
      label.firstChild.append(value);
      ranges.push({input,key,value});
      input.oninput=()=>{recipe[key]=Number(input.value);sync();};
      edits.append(label);
    }
    edits.append(crop,fit,cropStatus);
    function sync() {
      for (const {input,key,value} of ranges) {
        input.value=recipe[key];
        value.value=(recipe[key]>0?"+":"")+recipe[key];
      }
      before=false;
      compare.textContent="Показать исходник";
      compare.setAttribute("aria-pressed","false");
      if (raf)cancelAnimationFrame(raf);
      raf=requestAnimationFrame(draw);
    }
    function draw() {
      raf=0;
      if(!d.open||!original)return;
      const ctx=canvas.getContext("2d");
      const w=canvas.width,h=canvas.height;
      work.data.set(original.data);
      if(!before)PhotoPixels.apply(work.data,recipe);
      ctx.putImageData(work,0,0);
      const place=Album.fitImage({...position,rotate:0},{naturalWidth:w,naturalHeight:h},frame);
      const hidden=hiddenPart({...place,frame});
      const full=position.fit==="contain";
      fit.textContent=full?"Заполнить рамку":"Вписать целиком";
      status.textContent=hidden?"За рамкой останется "+hidden+"% снимка." : "Весь снимок в рамке.";
      if(bounds) {
        const x=Math.max(0,w*(frame.x-place.x)/place.width),y=Math.max(0,h*(frame.y-place.y)/place.height);
        const vw=Math.min(w,w*frame.width/place.width),vh=Math.min(h,h*frame.height/place.height);
        ctx.save();
        ctx.fillStyle="#171521ae";
        ctx.beginPath();ctx.rect(0,0,w,h);ctx.rect(x,y,vw,vh);ctx.fill("evenodd");
        if(hidden) {
          ctx.strokeStyle="#fffdf7";ctx.lineWidth=Math.max(2,w*.003);
          ctx.strokeRect(x,y,vw,vh);
        }
        const padding=Album.toPixels(2);
        const mx=Math.max(0,padding-Math.max(0,place.x-frame.x))*w/place.width;
        const my=Math.max(0,padding-Math.max(0,place.y-frame.y))*h/place.height;
        ctx.setLineDash([w*.012,w*.008]);
        ctx.strokeStyle="#ffe1a5";ctx.lineWidth=Math.max(1,w*.003);
        ctx.shadowColor="#261708";ctx.shadowBlur=2;
        ctx.strokeRect(x+mx,y+my,vw-mx*2,vh-my*2);ctx.restore();
        status.textContent+=" Пунктир — запас 2 мм внутри рамки. Он виден только здесь.";
      }
    }
    edits.inert=apply.disabled=compare.disabled=true;
    d.addEventListener("close",()=>{ if(raf)cancelAnimationFrame(raf);original=work=null;canvas.width=canvas.height=1; });
    try {
      const img=await Album.imageFrom(card.image||card.src);
      if(!d.open)return;
      const src=raster(img,card.rotate,960);
      canvas.width=src.width;canvas.height=src.height;
      original=src.getContext("2d").getImageData(0,0,src.width,src.height);
      work=canvas.getContext("2d").createImageData(src.width,src.height);
      src.width=src.height=1;
      edits.inert=apply.disabled=compare.disabled=false;
      sync();
    } catch { status.textContent="Не удалось открыть исходник."; }
  }
  return {open,sign,source,smart,detect,hiddenPart,indicate,launcher,raster};
})();
