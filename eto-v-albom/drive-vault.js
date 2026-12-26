"use strict";
// User-initiated, encrypted, append-only synchronisation. Google stores no
// plaintext album content. The per-account baseline in IndexedDB contains
// fingerprints only. Uploaded copies never acquire public permissions.
const DriveVault=(()=>{
  const drive=AlbumGifts.vault;
  const {button,field,input,select,note,panel,row,section}=Studio;
  const encoder=new TextEncoder();
  const types=["cards","albums","projects"];
  const isId=id=>typeof id==="string" && /^[\w-]{4,80}$/.test(id) && !id.startsWith("demo-");
  const label={cards:"Снимки",albums:"Альбомы",projects:"Проекты"};
  const empty=()=>({cards:[],albums:[],projects:[]});
  const controlled=new WeakMap();
  const signature=encoder.encode("ETAVAULT1");
  const sha=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",value))).map(b=>b.toString(16).padStart(2,"0")).join("");
  const hashObject=value=>sha(encoder.encode(JSON.stringify(value)));
  async function derive(password,salt) {
    const base=await crypto.subtle.importKey("raw",encoder.encode(password.normalize("NFC")),"PBKDF2",false,["deriveKey"]);
    return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:600000,hash:"SHA-256"},base,
      {name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  }
  const aad=id=>encoder.encode("eto-v-albom/vault/"+drive.type+"/"+id);
  async function seal(file,id,password){
    const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
    const key=await derive(password,salt);
    const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad(id)},key,await file.arrayBuffer());
    return new Blob([signature,salt,iv,data],{type:"application/octet-stream"});
  }
  async function unlock(file,id,password){
    const start=signature.length;
    const meta=new Uint8Array(await file.slice(0,start+28).arrayBuffer());
    if(file.size<start+44||!signature.every((x,i)=>meta[i]===x)) throw new Error("Этот файл не похож на копию альбома.");
    const key=await derive(password,meta.slice(start,start+16));
    const iv=meta.slice(start+16);
    try {
      const raw=await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData:aad(id)},key,await file.slice(start+28).arrayBuffer());
      return new Blob([raw],{type:"application/json"});
    } catch {throw new Error("Не получилось открыть копию. Проверь пароль. На устройстве ничего не изменилось.");}
  }
  async function mediaHash(blob){
    if(!blob)return "";
    if(!controlled.has(blob))controlled.set(blob,sha(await blob.arrayBuffer()));
    return controlled.get(blob);
  }
  // Treat omitted defaults from older versions exactly like decoded defaults.
  async function cardHash(c){
    return hashObject([await mediaHash(c.image),await mediaHash(c.audio),c.added,c.name,c.date,c.time||"",
      c.caption||"",Album.captionStyle(c.captionStyle),c.rotate||0,c.fit||"cover",c.cropX||0,c.cropY||0,c.zoom||1,
      c.showDate!==false,!!c.favorite,!!c.printed,!!c.surprise,!!c.revealed,!!c.giftChanged,
      c.giftLink||"",c.myMemory||"",c.otherMemory||"",c.audioName||"",c.audioLink||"",c.song||"",c.openAt||0,
      Album.cleanAdjust(c.adjust),Album.cleanSignature(c.signature),
      ...(c.textSheet ? [Album.cleanTextSheet(c.textSheet)] : [])]);
  }
  async function describe(cards,editor){
    const lib=Studio.normalize(editor?.library,cards);
    const data={cards,albums:lib.albums,projects:lib.projects};
    const hashes=empty(),removed=empty();
    for (const k of types) {
      for(const item of data[k]) {
        if(!isId(item.id))throw new Error("Копия содержит неизвестный идентификатор.");
        hashes[k].push([item.id, k==="cards" ? await cardHash(item) : await hashObject(item)]);
      }
      const deleted=editor?.removed?.[k];
      if(Array.isArray(deleted))removed[k]=[...new Set(deleted.filter(isId))].sort();
    }
    const layout=await hashObject([editor?.layout,editor?.paper,editor?.orientation,editor?.collage,editor?.draft,lib.stock]);
    return {data,editor,hashes,removed,layout};
  }
  async function localSnapshot() {
    const cards=Studio.personal().map(c=>({...c}));
    return describe(cards,backupEditor(cards));
  }
  async function readRevision(file,password) {
    const raw=await unlock(await drive.read(file.id),file.id,password);
    const {cards,editor,gift}=await Album.decodeArchive(raw,true);
    if(gift||!editor||editor.vault!==drive.type)throw new Error("Эта копия относится к другой версии альбома.");
    return describe(cards,editor);
  }
  function compare(local,remote,baseline,history,trash) {
    const choices=empty();
    const conflicts=[];
    for(const type of types) {
      const here=new Map(local.data[type].map(c=>[c.id,c]));
      const there=new Map((remote?.data[type]||[]).map(c=>[c.id,c]));
      const base=new Map(baseline?.hashes?.[type]||[]);
      const left=new Map(local.hashes[type]);
      const right=new Map(remote?.hashes[type]||[]);
      const removedHere=new Set(baseline?.removed?.[type]||[]);
      const removedThere=new Set(remote?.removed[type]||[]);
      const ids=new Set([...here.keys(),...there.keys(),...base.keys(),...removedHere,...removedThere]);
      for(const id of ids) {
        const a=here.get(id), b=there.get(id), start=base.get(id);
        const item={id,type,a,b,local:left.get(id),remote:right.get(id),side:"local"};
        const deletedHere=!a && (!!start||removedHere.has(id)||type==="cards" && trash.has(id));
        const deletedThere=!b && removedThere.has(id);
        if (a && b && left.get(id)!==right.get(id)) {
          if(!history && start===left.get(id))item.side="remote";
          else if(history || start!==right.get(id))item.conflict=true;
        } else if(!a && b) {
          if(!deletedHere) item.side="remote";
          else if(history||start!==right.get(id))item.conflict=true;
        } else if(a && !b && deletedThere && !history) {
          if(start===left.get(id))item.side="remote";
          else item.conflict=true;
        }
        item.different=left.get(id)!==right.get(id);
        if(item.conflict)conflicts.push(item);
        choices[type].push(item);
      }
    }
    const preferRemote=!!remote && (!local.data.cards.length || !history && baseline?.layout===local.layout && remote.layout!==local.layout);
    return {choices,conflicts,preferRemote,history,remote,local};
  }
  function combine(plan) {
    const {local,remote}=plan;
    const data=empty(),removed=empty(),fromCloud=empty(),toCloud=empty();
    let upload=!remote;
    for (const k of types) {
      for(const item of plan.choices[k]){
        const chosen=item.side==="local"?item.a:item.b;
        if (chosen) data[k].push(chosen);
        else removed[k].push(item.id);
        if (item.different) {
          if(item.side==="remote")fromCloud[k].push(item);
          else {toCloud[k].push(item);upload=true;}
        }
      }
      removed[k].sort();
      if(remote && JSON.stringify(removed[k])!==JSON.stringify(remote.removed[k]))upload=true;
    }
    // Restoring a binned photo also recovers its local album membership and
    // project slots. Snapshots themselves never carry binned identifiers.
    const restored=new Set(fromCloud.cards.filter(c=>!c.a&&c.b).map(c=>c.id));
    const revived=state.trash.some(c=>restored.has(c.id));
    if(revived) {
      const visible=Studio.snapshot(data.cards);
      for(const key of ["albums","projects"]) {
        const localIds=new Set(plan.choices[key].filter(x=>x.side==="local").map(x=>x.id));
        const all=new Map(visible[key].map(item=>[item.id,item]));
        data[key]=data[key].map(item=>localIds.has(item.id)&&all.has(item.id)?all.get(item.id):item);
      }
    }
    const source=plan.preferRemote?remote.editor:local.editor;
    const library=Studio.normalize({albums:data.albums,projects:data.projects,stock:source?.library?.stock??null},data.cards);
    library.albums.forEach(a=>{delete a.pending;});
    data.albums=library.albums;
    data.projects=library.projects;
    const editor={
      vault:drive.type,removed,
      library,
      layout:["full","pair","custom"].includes(source?.layout)?source.layout:"caption",
      orientation:["portrait","landscape"].includes(source?.orientation)?source.orientation:"auto",
      paper:Album.paperChoice(source?.paper),
      collageDragAny:source?.collageDragAny!==false,
      selected:source?.selected,filter:source?.filter==="printed"?"printed":"pending",partner:source?.partner,
      collage:collageForCards(source?.collage,data.cards)
    };
    const draft=collageForCards(source?.draft,data.cards);
    if(draft)editor.draft={...draft,paper:Album.paperChoice(source.draft.paper)};
    if(!data.cards.some(c=>c.id===editor.selected)) {
      editor.selected=data.cards[0]?.id||null;
      editor.filter=data.cards[0]?.printed?"printed":"pending";
    }
    if(!data.cards.some(c=>c.id===editor.partner))editor.partner=null;
    if(editor.layout==="custom"&&!editor.collage)editor.layout="caption";
    if(remote && !plan.preferRemote && local.layout!==remote.layout)upload=true;
    return {data,removed,editor,fromCloud,toCloud,upload:upload&&!plan.history};
  }

  // The local album and its new baseline are committed in one transaction.
  // Removed photos are moved into the same recoverable bin used by the editor.
  async function install(plan,result,baseKey,revision) {
    const cards=result.data.cards;
    const changed=result.fromCloud.cards;
    const packed=async c=>state.binaryStorage?Album.packMedia(c):c;
    const records=[];
    for(const {id,a,b} of changed) {
      const deleted=b?null:{...a,trashedAt:Date.now()};
      records.push({id,deleted,record:await packed(b||deleted)});
    }
    const ids=new Set(changed.map(x=>x.id));
    const trash=[...records.filter(x=>x.deleted).map(x=>x.deleted),...state.trash.filter(c=>!ids.has(c.id))];
    const combined=state.cards.filter(c=>c.demo).concat(cards);
    const baseline=await describe(cards,result.editor);
    const localEditor=plan.preferRemote?result.editor:editorState();
    const next={...localEditor};
    delete next.library;delete next.removed;delete next.vault;delete next.draft;
    next.collage=collageForCards(next.collage,combined);
    if(next.layout==="custom"&&!next.collage)next.layout="caption";
    if(!combined.some(c=>c.id===next.selected) || (!plan.local.data.cards.length&&cards.length)){
      next.selected=cards.find(c=>c.id===result.editor.selected)?.id || cards[0]?.id || combined[0]?.id || null;
    }
    const selected=combined.find(c=>c.id===next.selected);
    next.filter=selected?.printed?"printed":"pending";
    const drafts={...state.drafts};
    if(plan.preferRemote){
      if(result.editor.draft)drafts.photos=result.editor.draft;
      else delete drafts.photos;
    }
    if(drafts.photos) {
      const kept=collageForCards(drafts.photos,cards);
      if(kept)drafts.photos={...kept,paper:Album.paperChoice(drafts.photos.paper)};
      else delete drafts.photos;
    }
    const saved=Studio.normalize(result.editor.library,[...combined,...trash]);
    // Local references to binned records stay recoverable. No binned media
    // or metadata is placed in a new cloud file.
    const hidden=new Set(trash.map(c=>c.id));
    for (const item of Studio.library.projects) {
      if (!saved.projects.some(p=>p.id===item.id) && item.collage.slots.some(s=>s.cardId.startsWith("demo-")||hidden.has(s.cardId))) saved.projects.push(item);
    }
    for (const a of saved.albums) {
      const orig=Studio.library.albums.find(item=>item.id===a.id);
      if(orig) {
        if(orig.pending && orig.link===a.link)a.pending=orig.pending;
        for(const id of orig.ids)if(hidden.has(id)&&!a.ids.includes(id))a.ids.push(id);
      }
    }
    await Album.writeStores(state.db,["cards","settings"],tx=>{
      const photos=tx.objectStore("cards"),settings=tx.objectStore("settings");
      for(const {id,deleted,record} of records) {
        if(deleted){photos.delete(id);settings.put(record,"bin:"+id);}
        else {photos.put(record);settings.delete("bin:"+id);}
      }
      settings.put(saved,"library");settings.put(next,"editor");settings.put(drafts,"collageDrafts");
      if(!plan.history)settings.put({id:revision,hashes:baseline.hashes,removed:result.removed,layout:baseline.layout},baseKey);
    },{expected:plan.revision});
    for(const id of ids){
      if(thumbURLs.has(id))URL.revokeObjectURL(thumbURLs.get(id));
      thumbURLs.delete(id);imageCache.delete(id);
    }
    state.cards=combined;state.trash=trash;
    sortCards();
    state.drafts=drafts;
    Studio.install(saved);
    restoreEditor(next,state.cards);
    state.examples=!!current()?.demo&&hasPhotos();
    if(!inView().some(c=>c.id===state.selected))state.selected=inView()[0]?.id||null;
    edits.setTarget(null);
    refresh();
  }
  const dateLabel=file=>new Date(file.createdTime).toLocaleString("ru-RU",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"});
  const dataSize=bytes=>(bytes/1048576).toLocaleString("ru-RU",{maximumFractionDigits:1})+" МБ";
  const asText=(data)=>cardLabel(data.cards.length)+" · "+Album.countLabel(data.albums.length,["альбом","альбома","альбомов"])+" · "+Album.countLabel(data.projects.length,["проект","проекта","проектов"]);
  const baselineKey=async account=>"vault:"+await hashObject([drive.type,account.id]);
  function open() {
    const d=panel("vault-dialog","Google Диск","Личная копия и синхронизация между устройствами.","narrow");
    const body=textElement("div","","vault-content");
    const msg=note("");msg.id="vault-status";msg.setAttribute("role","status");
    let files=[],account=null,secret="",key="",task=false,plan=null;
    const status=(text,error=false)=>{msg.textContent=text;msg.dataset.error=String(error);};
    const doWork=async action=>{
      if(task||state.busy)return;
      task=true;state.busy=true;
      d.firstChild.querySelector("button").disabled=true;
      body.inert=true;
      d.setAttribute("aria-busy","true");
      try {await action();}
      catch(error) {
        status(error.message||"Не удалось открыть Диск.",true);
        if (!AlbumGifts.canSave())intro();
      } finally {
        task=false;state.busy=false;body.inert=false;
        d.firstChild.querySelector("button").disabled=false;
        d.removeAttribute("aria-busy");
      }
    };
    const main=(text,id,fn)=>{
      const b=button(text,()=>doWork(fn),"button primary");
      b.id=id;return b;
    };
    function intro(){
      secret="";plan=null;
      const explanation=textElement("div","","vault-explanation");
      explanation.append(useIcon("lock"),note("Копии шифруются в браузере и сохраняются на твоём Диске без доступа по ссылке. Передача только по кнопке. Дневник, книги, корзина и примеры остаются на устройстве."));
      const connect=main("Выбрать аккаунт Google","vault-connect",async()=>{
        if(!state.db||state.storageFailed)throw new Error("Для синхронизации разреши браузеру сохранять данные сайта.");
        if(!navigator.onLine)throw new Error("Для синхронизации нужен интернет.");
        status("Подключаем Google Диск…");
        await AlbumGifts.connect(true);
        account=await drive.account();
        key=await baselineKey(account);
        await load();
      });
      connect.disabled=true;
      body.replaceChildren(explanation,note("На этом устройстве · "+cardLabel(Studio.personal().length)),connect);
      AlbumGifts.prepare().then(()=>{connect.disabled=false;}).catch(()=>{connect.disabled=false;status("Вход в Google не загрузился. Проверь соединение и открой настройки повторно.",true);});
    }
    function identity(){
      const out=button("Выйти",()=>{AlbumGifts.disconnect();status("Вход сброшен в этой вкладке.");intro();},"text-button");
      out.id="vault-logout";
      const info=row(textElement("strong",account.name),out);
      info.classList.add("vault-user");return info;
    }
    async function load() {
      files=await drive.revisions();
      status("");
      showFiles();
    }
    function showFiles() {
      secret="";plan=null;
      body.replaceChildren(identity());
      const first=!files.length;
      if(first&&!hasPhotos()){
        body.append(note("Здесь ещё нет копий. Добавь свои снимки в альбом или выбери другой аккаунт."));
        return;
      }
      const picker=select(files.map((f,i)=>[f.id,(i===0?"Последняя · ":"")+dateLabel(f)+" · "+dataSize(f.size)]),files[0]?.id);
      picker.id="vault-file";
      if(!first)body.append(field("История копий",picker));
      else body.append(section("Первая копия"));
      const password=input("","password",240);
      password.id="vault-pass";
      password.autocomplete=first?"new-password":"current-password";
      const repeat=input("","password",240);
      repeat.autocomplete="new-password";
      repeat.id="vault-repeat";
      body.append(field(first?"Придумай пароль копии":"Пароль копии",password));
      if(first)body.append(field("Повтори пароль",repeat));
      body.append(note(first?"Используй отдельный пароль длиной от 10 символов. Сохрани его в менеджере паролей. Без него открыть копию будет невозможно.":
        "Пароль копии используется только на устройстве. Выбери раннюю копию, если хочешь вернуть отдельные изменения."));
      const action=main(first?"Подготовить копию":"Сравнить с устройством","vault-compare",async()=>{
        if(password.value.length<10||!password.value.trim())throw new Error("Пароль копии должен содержать хотя бы 10 символов.");
        if(first&&password.value!==repeat.value)throw new Error("Пароли не совпадают.");
        const remoteFile=files.find(f=>f.id===picker.value);
        const history=!!remoteFile&&remoteFile.id!==files[0].id;
        status(first?"Готовим копию…":"Читаем зашифрованную копию…");
        const remote=remoteFile?await readRevision(remoteFile,password.value):null;
        flushEdits();
        await cardWrites;
        const revision=await Album.readStore(state.db,"settings","revision");
        const base=await Album.readStore(state.db,"settings",key);
        status("Сравниваем версии…");
        const local=await localSnapshot();
        secret=password.value;
        password.value=repeat.value="";
        plan=compare(local,remote,base,history,new Set(state.trash.map(c=>c.id)));
        plan.revision=revision;
        previewPlan(remoteFile);
      });
      const update=()=>{
        if(first)return;
        const file=files.find(f=>f.id===picker.value);
        action.disabled=file?.shared!==false;
        status(action.disabled?"К этой копии есть доступ у других людей. Закрой общий доступ в Google Диске или выбери другую версию.":"",action.disabled);
      };
      picker.onchange=update;update();
      body.append(action);
      if(!first && files.length===100)body.append(note("Здесь показаны 100 последних копий. Остальные хранятся на Диске."));
    }

    function previewPlan(remoteFile) {
      status("");
      body.replaceChildren(identity(),section(plan.history?"Восстановление из копии":"Перед синхронизацией"));
      body.append(note("На устройстве · "+asText(plan.local.data)));
      if(plan.remote)body.append(note("На Диске · "+asText(plan.remote.data)));
      if(plan.history)body.append(note("Откроем выбранную копию от "+dateLabel(remoteFile)+". Более новые копии останутся на Диске."));
      if(plan.conflicts.length) {
        const box=textElement("details","","vault-differences");
        const summary=textElement("summary","Разные версии · "+plan.conflicts.length);
        box.open=plan.conflicts.length<=5;
        box.append(summary,note("Выбери, что сохранить. Удалённые кадры можно вернуть из корзины."));
        for (const item of plan.conflicts) {
          const c=item.a||item.b;
          const source=v=>!v?"удалено":item.type==="cards" ? (v.caption||v.name||"снимок").slice(0,44) : v.name;
          const selectSide=select([["local","Устройство · "+source(item.a)],["remote","Диск · "+source(item.b)]],item.side);
          selectSide.dataset.conflict=item.type;
          selectSide.onchange=()=>{item.side=selectSide.value;update();};
          box.append(field(label[item.type]+" · "+(c.name||"Фото"),selectSide));
        }
        body.append(box);
      }
      if(plan.remote&&plan.local.data.cards.length&&plan.local.layout!==plan.remote.layout){
        body.append(PrintStudio.check("Взять макет, черновик и запас бумаги с Диска",plan.preferRemote,
          value=>{plan.preferRemote=value;update();},"vault-layout"));
      }
      const result=textElement("div","","vault-plan");
      result.id="vault-plan";
      const go=main("Синхронизировать","vault-apply",commit);
      const back=button("Назад к копиям",()=>{status("");showFiles();},"text-button");
      const local=button("Скачать копию без пароля",async()=>{
        try {
          const snapshot=plan.local;
          download(await Album.encodeArchive(snapshot.data.cards,false,snapshot.editor),"Do-sinkhronizatsii-"+Album.localDate()+".albom.json");
        } catch(error) {status(error.message,true);}
      },"text-button","download");
      local.hidden=!plan.local.data.cards.length;
      body.append(result,go,row(back,local));
      function update(){
        const merged=combine(plan);
        const dropped=merged.fromCloud.cards.filter(item=>!item.b).length;
        const restored=merged.fromCloud.cards.filter(item=>!item.a).length;
        const changed=merged.fromCloud.cards.length-dropped-restored;
        result.replaceChildren(textElement("strong",asText(merged.data)));
        if(plan.remote)result.append(note("На устройстве добавится "+restored+", обновится "+changed+", в корзину перейдёт "+dropped+"."));
        const definitions=merged.fromCloud.albums.length+merged.fromCloud.projects.length;
        if(definitions)result.append(note("Изменений в альбомах и проектах на устройстве · "+definitions+"."));
        if(merged.upload) result.append(note("На Диске появится отдельная зашифрованная копия до 160 МБ. Старые версии хранятся до удаления в Google Диске."));
        else if(!plan.history)result.append(note("Новая копия на Диске не нужна."));
        go.textContent=plan.history?"Восстановить выбранное":!plan.remote?"Создать закрытую копию":merged.upload?"Синхронизировать":"Применить на устройстве";
      }
      update();
      d.scrollTop=0;
    }
    async function commit() {
      const result=combine(plan);
      const start=files[0]?.id||"";
      let written;
      status("Проверяем версии…");
      if((await drive.account()).id!==account.id)throw new Error("Аккаунт изменился. Открой Диск заново.");
      const last=(await drive.revisions())[0]?.id||"";
      if(last!==start)throw new Error("На Диске уже есть более свежая версия. Открой Диск заново.");
      if(plan.revision!==await Album.readStore(state.db,"settings","revision"))throw new Error("Альбом изменён в другой вкладке. Перезагрузи страницу.");
      const lib=await Album.readStore(state.db,"settings","library");
      if(JSON.stringify(Studio.snapshot(plan.local.data.cards,lib||{}))!==JSON.stringify(plan.local.editor.library)){
        throw new Error("В другой вкладке изменились альбомы или проекты. Перезагрузи страницу.");
      }
      const stored=await Album.readStore(state.db,"cards");
      const recorded=stored.filter(c=>!c.demo).map(Album.unpackMedia);
      const known=new Map(plan.local.hashes.cards);
      if(known.size!==recorded.length)throw new Error("Альбом изменён в другой вкладке. Перезагрузи страницу.");
      for(const c of recorded)if(known.get(c.id)!==await cardHash(c))throw new Error("Кадр изменён в другой вкладке. Перезагрузи страницу.");
      if (result.upload) {
        status("Шифруем и сохраняем закрытую копию…");
        const file=await Album.encodeArchive(result.data.cards,false,result.editor);
        written=await drive.write(id=>seal(file,id,secret),start);
        status("Проверяем, что копия открывается…");
        const proof=await unlock(await drive.read(written.id),written.id,secret);
        if(await mediaHash(proof)!==await mediaHash(file))throw new Error("Не удалось подтвердить копию на Диске. Локальный альбом остался прежним.");
      }
      if(((await drive.revisions())[0]?.id||"")!==(written?.id||start))throw new Error("На Диске появилась другая версия. Сравни копии заново. На устройстве ничего не изменилось.");
      status("Сохраняем на устройстве…");
      await install(plan,result,key,written?.id||start);
      const history=plan.history;
      secret="";plan=null;
      body.replaceChildren(identity(),section(history?"Копия восстановлена":"Альбом синхронизирован"),note(asText(result.data)));
      if(written)body.append(note("Новая копия проверена на Диске · "+dataSize(written.size)+". У неё нет общего доступа."));
      else body.append(note("Облачные копии остались без изменений."));
      const finish=button("Готово",()=>d.close(),"button primary","check");
      finish.id="vault-done";
      body.append(finish,main("История копий","vault-history",load));
      status("");
      d.scrollTop=0;
    }
    d.addEventListener("cancel",e=>{if(task)e.preventDefault();});
    d.addEventListener("close",()=>{secret="";plan=null;body.replaceChildren();});
    d.append(body,msg);
    intro();
  }
  document.addEventListener("DOMContentLoaded",()=>{byId("cloud-library").onclick=open;});
  return {open};
})();
