"use strict";

// Printable artwork is drawn only here, in the sheet's 300 dpi coordinate system.
// A page is a lightweight plan. Only the visible/exported page decodes images.
const PrintLayouts = (() => {
  const types = {
    booth: ["Фотобудка", "Две фотополоски", [["3","По 3 кадра"],["4","По 4 кадра"]]],
    instant: ["Polaroid", "Моментальные фото", [["1","Классика · 1 фото"],["2","Два кадра"],["4","Четыре мини"]]],
    compare: ["Тогда и сейчас", "Два момента", [["stack","Один над другим"],["side","Рядом"]]],
    calendar: ["Календарь", "Месяц или целый год", [["1","Один месяц"],["12","12 месяцев подряд"]]],
    mini: ["Мини-фото", "В кошелёк и дневник", [["4","4 шт. · 45 × 65 мм"],["6","6 шт. · 43 × 43 мм"],["9","9 шт. · 30 × 44 мм"],["16","16 шт. · 22 × 32 мм"]]],
    postcard: ["Открытка", "Личное пожелание", [["birthday","С днём рождения!"],["love","С любовью"],["winter","С Новым годом!"],["thanks","Спасибо тебе"]]],
    series: ["Серия коллажей", "Автоматически по листам", [["4","До 4 на листе"],["2","По два"],["3","До 3 на листе"],["5","До 5 на листе"],["6","До 6 на листе"],["9","До 9 на листе"]]],
    cover: ["Обложка альбома", "Фото и QR", [["book","Книга"]]]
  };
  const palettes = {
    milk:["#fffdf7","#233949","#b63c2b","#c39661"],
    white:["#ffffff","#222b2e","#aa332b","#837963"],
    blush:["#f8e5e0","#582e38","#a52f47","#ad7049"],
    mint:["#e4eee7","#234e47","#8c4824","#6b8a6c"],
    navy:["#203849","#fff3d7","#ffc999","#dba963"]
  };
  const families = { hand:"Caveat", marck:'"Marck Script"', bad:'"Bad Script"', classic:"Literata", sans:"Manrope" };
  const monthNames = ["Январь","Февраль","Март","Апрель","Май","Июнь","Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"];
  const rect = (x,y,width,height) => ({x,y,width,height});
  const mm = Album.toPixels;
  const miniCells = {4:[2,2,45,65],6:[2,3,43,43],9:[3,3,30,44],16:[4,4,22,32]};

  // These bounds include every possible crop of the chosen sheet. Extra
  // space for captions may reduce the final photo, never enlarge it.
  function frameBounds(page,o) {
    if (page.layout) return Album.collageSections(page.layout,page.size);
    const {width:w,height:h}=page.size;
    let bounds;
    if (o.type==="mini") {
      const [,,width,height]=miniCells[o.variant];
      bounds={width:mm(width),height:mm(height)};
    } else if (o.type==="booth") bounds={width:w/2,height:h/Number(o.variant)};
    else if (o.type==="instant" && o.variant==="4") bounds={width:w/2,height:w/2};
    return bounds ? page.list.map(()=>bounds) : null;
  }

  function config(type) {
    return { type, variant:types[type][2][0][0], tone:"milk", font:"marck", fit:"cover",
      guides:false, fill:true, captions:true, dates:false, qr:type === "series", repeat:false,
      month:Album.localDate().slice(0,7), day:"", heading:"С днём рождения!", message:"",
      then:"Тогда", now:"Сейчас", strip:"", label:"", edits:new Map() };
  }
  function capacity(o) {
    switch (o.type) {
      case "booth": return +o.variant * (o.repeat ? 1 : 2);
      case "mini": case "instant": case "series": return +o.variant;
      case "compare": return 2;
      default: return 1;
    }
  }
  function arrange(cards,o) {
    if (!cards.length) return [];
    let groups = [];
    const cap = capacity(o);
    const series = o.type === "series";
    if (o.type === "calendar") {
      groups = Array.from({length:o.variant==="12"?12:1},(_,i) => [cards[i%cards.length]]);
    } else if (series) {
      // Balance the tail: nine pictures with a limit of four make 3+3+3, never 4+4+1.
      const count = Math.ceil(cards.length / cap);
      for (let offset=0, left=count; left; left--) {
        const n = Math.ceil((cards.length-offset)/left);
        groups.push(cards.slice(offset,offset+n));
        offset += n;
      }
    } else {
      for (let i=0;i<cards.length;i+=cap) {
        let set = cards.slice(i,i+cap);
        if ((o.fill && ["mini","booth","instant"].includes(o.type)) || o.type === "compare") {
          const src = set.slice();
          while (set.length < cap) set.push(o.type === "compare" ? null : src[set.length % src.length]);
        }
        if (o.type === "booth" && o.repeat) {
          while (set.length < cap) set.push(null);
          set = set.concat(set);
        }
        groups.push(set);
      }
    }
    return groups.map((list,index) => {
      let layout;
      if (series) {
        const slots = list.map(c => ({ cardId:c.id, fit:c.textSheet ? "contain" : o.fit, showCaption:o.captions, showDate:o.dates }));
        const draft = {slots,framed:true,lettering:true,orientation:"portrait"};
        const plan = Album.suggestCollage(draft,list);
        layout = { ...draft,template:plan.template,orientation:plan.orientation,slots:plan.order.map(i => slots[i]) };
        list = plan.order.map(i => list[i]);
      }
      const size = Album.getPageSize(list,{orientation:layout?.orientation ||
        (o.type === "compare" && o.variant === "side" || o.type === "instant" && o.variant === "2" ? "landscape" : "portrait")});
      return {list,index,layout,size};
    });
  }
  function applyEdits(page,o) {
    return page.list.map((c,i) => c && ({
      ...c, fit:o.fit, ...o.edits.get(page.index+"."+i),
      ...(c.textSheet ? {fit:"contain",zoom:1,cropX:0,cropY:0} : {}),
      ...(!o.qr ? {giftLink:"",audioLink:"",giftChanged:false} : {})
    }));
  }

  function rule(ctx, color, x,y,x2,y2, width=2) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x,y); ctx.lineTo(x2,y2);
    ctx.lineWidth=width; ctx.strokeStyle=color; ctx.stroke(); ctx.restore();
  }
  function star(ctx,x,y,r,color) {
    ctx.save();
    ctx.translate(x,y);
    ctx.beginPath();
    for (let i=0;i<8;i++) {
      const t=i*Math.PI/4;
      const size=i%2?r*.26:r;
      ctx.lineTo(Math.cos(t)*size,Math.sin(t)*size);
    }
    ctx.closePath(); ctx.fillStyle=color; ctx.fill(); ctx.restore();
  }
  function petal(ctx,x,y,r,col,center) {
    ctx.save(); ctx.translate(x,y); ctx.fillStyle=col;
    for (let j=0;j<7;j++) {
      ctx.rotate(2*Math.PI/7);
      ctx.beginPath(); ctx.ellipse(0,-r*.57,r*.245,r*.495,0,0,2*Math.PI); ctx.fill();
    }
    ctx.fillStyle=center; ctx.beginPath(); ctx.arc(0,0,r*.3,0,2*Math.PI); ctx.fill();
    ctx.restore();
  }
  function ornament(ctx,variant,x,y,r,c) {
    const [paper,ink,accent,gold] = c;
    ctx.save(); ctx.translate(x,y);
    if (variant === "love") {
      ctx.beginPath(); ctx.moveTo(0,r*.76);
      ctx.bezierCurveTo(-r*1.7,-r*.29,-r*.47,-r*1.26,0,-r*.49);
      ctx.bezierCurveTo(r*.5,-r*1.26,r*1.64,-r*.3,0,r*.76);
      ctx.fillStyle=accent; ctx.fill();
      star(ctx,r*1.55,-r*.17,r*.28,gold); star(ctx,-r*1.6,r*.05,r*.28,gold);
    } else if (variant === "winter") {
      ctx.strokeStyle=gold; ctx.lineWidth=r*.09; ctx.lineCap="round";
      for(let i=0;i<6;i++) {
        ctx.rotate(Math.PI/3);
        ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(0,-r);
        ctx.moveTo(-r*.24,-r*.78); ctx.lineTo(0,-r*.52); ctx.lineTo(r*.24,-r*.78); ctx.stroke();
      }
      star(ctx,r*1.6,0,r*.28,accent); star(ctx,-r*1.6,0,r*.28,accent);
    } else if (variant === "thanks") {
      petal(ctx,0,0,r,accent,paper);
      petal(ctx,-r*1.75,0,r*.5,gold,ink); petal(ctx,r*1.75,0,r*.5,gold,ink);
    } else {
      star(ctx,0,0,r,accent); star(ctx,r*1.48,r*.12,r*.55,gold); star(ctx,-r*1.48,r*.12,r*.55,gold);
      star(ctx,r*.83,-r*.63,r*.24,ink); star(ctx,-r*.83,-r*.63,r*.24,ink);
    }
    ctx.restore();
  }
  function label(ctx,text,x,y,maxWidth,size,col,font="sans",weight=560) {
    if (!text) return;
    ctx.save();
    ctx.font=(["marck","bad"].includes(font)?400:weight)+" "+size+"px "+families[font];
    ctx.textAlign="center"; ctx.textBaseline="middle"; ctx.fillStyle=col;
    ctx.fillText(text,x,y,maxWidth); ctx.restore();
  }
  function message(ctx, text, box, font, ink, maxSize=67) {
    if (!text.trim()) return false;
    let lines,step;
    ctx.save();
    for (let size=maxSize; size>=26; size-=2) {
      ctx.font=(["marck","bad"].includes(font)?400:530)+" "+size+"px "+families[font];
      step=size*(font==="bad"?1.78:1.31);
      lines=Album.wrappedText(ctx,text.trim(),box.width);
      if (lines.length*step<=box.height) break;
    }
    const n=Math.max(1,Math.floor(box.height/step));
    const visible=lines.slice(0,n);
    if (visible.length<lines.length) visible[n-1]+="…";
    ctx.textAlign="center"; ctx.textBaseline="middle"; ctx.fillStyle=ink;
    const top=box.y+(box.height-visible.length*step)/2;
    visible.forEach((s,i)=>ctx.fillText(s,box.x+box.width/2,top+(i+.5)*step,box.width));
    ctx.restore();
    return visible.length<lines.length;
  }
  function cut(ctx,o,x,y,endX,endY) {
    if (!o.guides) return;
    ctx.save();
    ctx.setLineDash([10,9]);
    rule(ctx,o.tone==="navy"?"#b8c3c9":"#978d81",x,y,endX,endY,1.6);
    ctx.restore();
  }
  function calendar(ctx,o,index,w,h,colors) {
    const [,ink,accent,gold]=colors;
    const today=Album.localDate();
    const key=/^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(o.month) ? o.month : today.slice(0,7);
    const [year,month]=key.split("-").map(Number);
    const first=new Date(year,month-1+index,1,12);
    const days=new Date(year,month+index,0,12).getDate();
    const offset=(first.getDay()+6)%7;
    const cols=["ПН","ВТ","СР","ЧТ","ПТ","СБ","ВС"];
    label(ctx,monthNames[first.getMonth()],w/2,963,w-380,85,ink,o.font);
    label(ctx,String(first.getFullYear()),w/2,1044,w-250,35,accent,"sans",760);
    rule(ctx,gold,83,1042,w/2-107,1042);rule(ctx,gold,w/2+107,1042,w-83,1042);
    const cell=(w-152)/7;
    const rows=Math.ceil((offset+days)/7);
    const rowSize=(h-1189)/rows;
    cols.forEach((d,i)=>label(ctx,d,76+(i+.5)*cell,1133,cell-12,31,i>=5?accent:ink,"sans",750));
    for (let day=1;day<=days;day++) {
      const k=day+offset-1, col=k%7;
      const x=76+(col+.5)*cell, y=1168+(Math.floor(k/7)+.5)*rowSize;
      const mark=Number(o.day)===day;
      if (mark) {
        ctx.beginPath(); ctx.fillStyle=accent; ctx.arc(x,y,Math.min(41,rowSize*.45),0,2*Math.PI); ctx.fill();
      }
      label(ctx,String(day),x,y,cell-10,43,mark?colors[0]:col>=5?accent:ink,"sans",620);
    }
    return {year:first.getFullYear(),month:first.getMonth()+1,offset,days};
  }

  function draw(canvas,page,images,o) {
    const cards=applyEdits(page,o);
    const colors=palettes[o.tone];
    const [paper,ink,accent,gold]=colors;
    if (page.layout) {
      const collage={...page.layout,slots:page.layout.slots.map((slot,i)=>({...slot,fit:cards[i].fit}))};
      const doc=Album.drawPage(canvas,cards,images,{layout:"custom",collage,paper});
      return {...doc,cards};
    }
    const {width:w,height:h}=page.size;
    if (canvas.width!==w) canvas.width=w;
    if (canvas.height!==h) canvas.height=h;
    const ctx=canvas.getContext("2d",{alpha:false});
    ctx.fillStyle=paper;ctx.fillRect(0,0,w,h);
    ctx.imageSmoothingQuality="high";
    const placements=[];
    function photo(i,box) {
      const c=cards[i];
      const result={...box,photo:null,clipped:false};
      if (c && images[i]) {
        result.photo=Album.drawPhoto(ctx,images[i],c,box,paper,o.qr);
        if (o.qr) Album.drawGiftQR(ctx,c,box);
      }
      placements[i]=result;
      return result;
    }
    const result={...page.size,placements,cards};
    if (o.type==="booth") {
      const n=Number(o.variant);
      const m=mm(2.5),g=mm(1.8),sw=w/2;
      const bottom=o.strip.trim()?129:m;
      const ph=(h-m-bottom-(n-1)*g)/n;
      for (let i=0;i<2*n;i++) {
        const x=Math.floor(i/n)*sw;
        if (cards[i]) photo(i,rect(x+m,m+(i%n)*(ph+g),sw-2*m,ph));
      }
      for (let j=0;j<2;j++) label(ctx,o.strip,(j+.5)*sw,h-bottom/2,sw-2*m,61,ink,o.font);
      cut(ctx,o,sw,0,sw,h);
    } else if (o.type==="instant") {
      const n=Number(o.variant), cols=n===1?1:2,rows=n===4?2:1;
      const cw=w/cols,ch=h/rows, margin=cw*.063;
      for (let i=0;i<cards.length;i++) {
        const x=(i%cols)*cw,y=Math.floor(i/cols)*ch, s=cw-2*margin;
        const box=rect(x+margin,y+margin,s,s);
        const placed=photo(i,box);
        const c=cards[i];
        const area=rect(x+margin,y+margin+s,cw-2*margin,ch-margin-s-margin*.55);
        if (o.captions && c) {
          const caption=o.label.trim() || c.caption;
          const ink=c.captionStyle==="ink" && !o.label.trim() && c.signature?.length;
          placed.clipped=Album.drawInscription(ctx,{caption,captionStyle:ink?"ink":o.font,signature:c.signature,showDate:false},area,paper,
            {font:cw*.073,dateText:o.dates ? Album.formatDate(c.date) : ""});
        } else if (o.dates && c) label(ctx,Album.formatDate(c.date),x+cw/2,area.y+area.height/2,area.width,Math.round(cw*.043),ink);
      }
      if (cols>1) cut(ctx,o,cw,0,cw,h);
      if (rows>1) cut(ctx,o,0,ch,w,ch);
    } else if (o.type==="mini") {
      const [cols,rows,width,height] = miniCells[o.variant];
      const cw=mm(width),ch=mm(height),left=(w-cols*cw)/2,top=(h-rows*ch)/2;
      for(let i=0;i<cards.length;i++) photo(i,rect(left+i%cols*cw,top+Math.floor(i/cols)*ch,cw,ch));
      for(let x=0;x<=cols;x++) cut(ctx,o,left+x*cw,0,left+x*cw,h);
      for(let y=0;y<=rows;y++) cut(ctx,o,0,top+y*ch,w,top+y*ch);
    } else if (o.type==="compare") {
      const side=o.variant==="side";
      const cw=side?w/2:w,ch=side?h:h/2;
      const m=mm(4.4),g=mm(1.85);
      for (let i=0;i<2;i++) {
        const x=side?(i?cw+g:m):m;
        const y=side?m:i*ch+m;
        const box=rect(x,y,side?cw-m-g:w-2*m,ch-m-(side?218:146));
        photo(i,box);
        const title=i?o.now:o.then;
        label(ctx,title,x+box.width/2,box.y+box.height+(side?96:69),box.width-18,side?82:72,ink,o.font);
      }
      if (side) { rule(ctx,gold,w/2,h-177,w/2,h-128);star(ctx,w/2,h-109,12,accent); }
      else { rule(ctx,gold,88,ch,w/2-38,ch);rule(ctx,gold,w/2+38,ch,w-88,ch);star(ctx,w/2,ch,17,accent); }
    } else if (o.type==="calendar") {
      photo(0,rect(53,53,w-106,800));
      result.month=calendar(ctx,o,page.index,w,h,colors);
    } else if (o.type==="cover") {
      const area=rect(64,63,w-128,1032);
      photo(0,area);
      label(ctx,o.heading,w/2,1222,w-136,85,ink,o.font);
      const s=298;
      rule(ctx,gold,77,1495,w/2-200,1495,2);
      rule(ctx,gold,w/2+200,1495,w-77,1495,2);
      Album.drawQR(ctx,o.link,{x:Math.round((w-s)/2),y:1347,size:s});
    } else if (o.type==="postcard") {
      const m=62;
      ctx.save();
      ctx.strokeStyle=gold; ctx.lineWidth=2.8; ctx.strokeRect(30,30,w-60,h-60);
      ctx.restore();
      const bottom=o.message.trim()?1015:1175;
      photo(0,rect(m,m,w-2*m,bottom-m));
      ornament(ctx,o.variant,w/2,bottom+100,44,colors);
      rule(ctx,gold,m+45,bottom+100,w/2-146,bottom+100);
      rule(ctx,gold,w/2+146,bottom+100,w-m-45,bottom+100);
      placements[0].clipped=message(ctx,o.heading,rect(73,bottom+157,w-146,o.message.trim()?211:291),o.font,ink,105);
      if (o.message.trim()) placements[0].clipped=message(ctx,o.message,rect(111,bottom+389,w-222,h-bottom-494),"classic",ink,49) || placements[0].clipped;
    }
    return result;
  }
  return { types, palettes, families, config, capacity, arrange, applyEdits, frameBounds, draw };
})();
