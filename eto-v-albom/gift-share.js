"use strict";

const AlbumGifts = (() => {
  const scope = "https://www.googleapis.com/auth/drive.file";
  const api = "https://www.googleapis.com";
  const viewer = "https://kirill-tym.github.io/eto-v-albom/gift.html";
  const keyProperty = "albumCardKey";
  const maxBytes = 64 * 1024 * 1024;
  const ivSize = 12;
  const encoder = new TextEncoder();
  const idPattern = /^[A-Za-z0-9_-]{10,100}$/;
  const resourcePattern = /^[A-Za-z0-9_-]{5,100}$/;
  let accessToken = "";
  let expiresAt = 0;
  let loading = null;

  function configured() {
    return Boolean(AlbumDriveSettings.clientId && AlbumDriveSettings.readerKey);
  }

  function prepare() {
    if (!configured() || globalThis.google?.accounts?.oauth2) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error("Не удалось загрузить вход в Google."));
      };
      document.head.append(script);
    }).catch(error => {
      loading = null;
      throw error;
    });
    return loading;
  }

  const canSave = () => Boolean(accessToken && Date.now() < expiresAt);

  // Google opens its sign-in window only from the user's button click.
  function connect(accountPicker = false) {
    if (accountPicker) { accessToken = ""; expiresAt = 0; }
    if (canSave()) return Promise.resolve();
    if (!configured()) throw new Error("Google Drive ещё не настроен для альбома.");
    const oauth = globalThis.google?.accounts?.oauth2;
    if (!oauth) {
      prepare().catch(() => {});
      throw new Error("Вход в Google ещё загружается. Попробуй снова через несколько секунд.");
    }
    return new Promise((resolve, reject) => {
      const tokenClient = oauth.initTokenClient({
        client_id: AlbumDriveSettings.clientId,
        scope,
        include_granted_scopes: false,
        callback(result) {
          if (result.error || !result.access_token || !oauth.hasGrantedAllScopes(result, scope)) {
            reject(new Error("Для работы с Диском разреши альбому сохранять свои файлы в Google Drive."));
            return;
          }
          accessToken = result.access_token;
          expiresAt = Date.now() + Math.max(0, Number(result.expires_in) - 15) * 1000;
          resolve();
        },
        error_callback(error) {
          reject(new Error(error.type === "popup_closed"
            ? "Вход в Google закрыт."
            : "Не удалось открыть вход в Google. Проверь, разрешены ли всплывающие окна."));
        }
      });
      tokenClient.requestAccessToken({ prompt: accountPicker ? "select_account" : "" });
    });
  }

  function encode(bytes) {
    return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function parse(hash) {
    const match = Album.driveGiftHash.exec(hash);
    if (!match) throw new Error("Ссылка на карточку неполная.");
    const key = Uint8Array.from(atob(match[2].replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
    return { id: match[1], key, resourceKey: match[3] || "" };
  }

  function isDriveLink(link) {
    try {
      const url = new URL(link);
      return url.origin + url.pathname === viewer && Album.driveGiftHash.test(url.hash);
    } catch {
      return false;
    }
  }

  function makeURL(id, key, resourceKey = "") {
    if (!idPattern.test(id) || (resourceKey && !resourcePattern.test(resourceKey))) {
      throw new Error("Google Drive вернул неполную ссылку на карточку.");
    }
    const url = new URL(viewer);
    url.hash = "v2." + id + "." + encode(key) + (resourceKey ? "." + resourceKey : "");
    return url.href;
  }

  function driveURL(path, params = {}) {
    const url = new URL(path, api);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    return url;
  }

  async function request(url, { method = "GET", headers, body, anonymous = false, allowMissing = false } = {}) {
    const target = new URL(url);
    if (target.origin !== api) throw new Error("Google Drive вернул неподдерживаемый адрес загрузки.");
    const requestHeaders = new Headers(headers);
    if (anonymous) {
      if (!AlbumDriveSettings.readerKey) throw new Error("Просмотр карточек из Google Drive ещё не настроен.");
      target.searchParams.set("key", AlbumDriveSettings.readerKey);
    } else {
      if (!canSave()) throw new Error("Войди в Google повторно, чтобы сохранить карточку.");
      requestHeaders.set("Authorization", "Bearer " + accessToken);
    }
    let response;
    try {
      response = await fetch(target, {
        method, body, headers: requestHeaders, credentials: "omit", cache: "no-store", referrerPolicy: "origin"
      });
    } catch {
      throw new Error("Не удалось связаться с Google Drive. Проверь подключение к интернету.");
    }
    if (response.ok || (allowMissing && response.status === 404)) return response;
    if (response.status === 401 && !anonymous) {
      accessToken = "";
      throw new Error("Сеанс Google закончился. Нажми кнопку карточки ещё раз, чтобы войти.");
    }
    const data = await response.json().catch(() => ({}));
    const reason = data.error?.errors?.[0]?.reason;
    if (reason === "storageQuotaExceeded") throw new Error("В Google Drive не хватает места для карточки.");
    if (response.status === 404 || (anonymous && response.status === 403)) {
      throw new Error("Карточка недоступна. Возможно, автор отключил ссылку.");
    }
    if (response.status === 403) throw new Error("Google Drive не разрешил действие. Проверь подключённый аккаунт и доступ по ссылке.");
    throw new Error("Google Drive не сохранил изменения. Попробуй снова.");
  }

  async function makeLink(existing) {
    if (isDriveLink(existing)) return existing;
    const result = await request(driveURL("/drive/v3/files/generateIds", { count: 1, space: "drive" }));
    const { ids } = await result.json();
    return makeURL(ids?.[0] || "", crypto.getRandomValues(new Uint8Array(32)));
  }

  function resourceHeaders(card) {
    return card.resourceKey ? { "X-Goog-Drive-Resource-Keys": card.id + "/" + card.resourceKey } : {};
  }

  const metadataFields = "id,resourceKey,trashed,appProperties,permissions(id,type,role,allowFileDiscovery)";

  async function fileMetadata(card) {
    const response = await request(driveURL("/drive/v3/files/" + card.id, { fields: metadataFields }), {
      headers: resourceHeaders(card), allowMissing: true
    });
    return response.ok ? response.json() : null;
  }

  async function ownershipTag(key) {
    return encode(await crypto.subtle.digest("SHA-256", key));
  }

  async function sharedEntry(card, book = false) {
    // A recipient can inspect the decrypted file. Include only the fields shown
    // on the card, never local filenames, album identifiers or a hidden date.
    let image = card.image;
    if ((book || card.adjust) && typeof PhotoLab !== "undefined") {
      const source = await PhotoLab.source(card);
      if (book) {
        const preview = PhotoLab.raster(source,0,1600);
        image = await Album.encodeJPEG(preview,.9);
        preview.width = preview.height = 1;
      } else image = await Album.encodeJPEG(source,.94);
    }
    const ink = card.captionStyle === "ink" && card.signature?.length;
    return {
      image, src: card.src, rotate: card.rotate,
      caption: ink ? "" : card.caption, captionStyle: card.captionStyle, showDate: card.showDate,
      ...(ink ? { signature:card.signature } : {}),
      ...(card.showDate ? { date: card.date, time: card.time } : {}),
      myMemory: card.myMemory, otherMemory: card.otherMemory,
      audio: card.audio, audioLink: card.audioLink, song: Album.cleanLink(card.song)
    };
  }

  async function encrypt(bytes, id, key) {
    const iv = crypto.getRandomValues(new Uint8Array(ivSize));
    const secret = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(id) }, secret, bytes);
    return new Blob([iv, data], { type: "application/octet-stream" });
  }

  async function decrypt(bytes, id, key) {
    const secret = await crypto.subtle.importKey("raw",key,"AES-GCM",false,["decrypt"]);
    return crypto.subtle.decrypt({ name:"AES-GCM",iv:bytes.slice(0,ivSize),additionalData:encoder.encode(id) },
      secret,bytes.slice(ivSize));
  }

  let clockLoading;
  function clock() {
    if (globalThis.AlbumClock) return Promise.resolve(globalThis.AlbumClock);
    if (!clockLoading) clockLoading = new Promise((resolve,reject) => {
      const node = document.createElement("script");
      node.src = "vendor/time-lock.js";
      node.onload = () => resolve(globalThis.AlbumClock);
      node.onerror = () => {
        node.remove();
        clockLoading = null;
        reject(new Error("Модуль капсулы не загрузился. Проверь соединение."));
      };
      document.head.append(node);
    });
    return clockLoading;
  }
  // The QR protects the envelope. Inside it, a distinct random key is locked
  // to a future Quicknet round. The recipient's local date is only a UI hint.
  async function lockCapsule(archive, id, at) {
    if (!Number.isSafeInteger(at) || at>=4102444800000) throw new Error("Укажи дату до 2100 года.");
    const secret = crypto.getRandomValues(new Uint8Array(32));
    try {
      const wrapped = await (await clock()).seal(secret,at);
      const header = encoder.encode(JSON.stringify({at,wrapped}));
      const body = await encrypt(await archive.arrayBuffer(),"capsule:"+id+":"+at,secret);
      return new Blob([new Uint8Array([69,84,65,1,header.length>>8,header.length&255]), header, body]);
    } finally { secret.fill(0); }
  }
  async function unlockCapsule(buffer, id) {
    const bytes=new Uint8Array(buffer);
    if (bytes[0]!==69 || bytes[1]!==84 || bytes[2]!==65) return {buffer};
    const size=bytes[4]*256+bytes[5];
    if (bytes[3]!==1 || !size || size>3072 || bytes.length<size+34) throw new Error("Повреждённая капсула времени.");
    const {at,wrapped}=JSON.parse(new TextDecoder().decode(bytes.subarray(6,6+size)));
    if(!Number.isSafeInteger(at)||at<1692803367000||at>=4102444800000)throw new Error("Дата капсулы повреждена.");
    if(at>Date.now())return {lockedUntil:at};
    try {
      const secret=await (await clock()).open(wrapped,at);
      try {
        return {buffer:await decrypt(buffer.slice(size+6),"capsule:"+id+":"+at,secret)};
      } finally { secret.fill(0); }
    } catch {
      throw new Error("Пока не удалось получить подтверждение времени. Проверь интернет и попробуй открыть капсулу ещё раз.");
    }
  }

  async function encryptedCard(card, id, key) {
    const entries=[];
    const book=Array.isArray(card.bookCards);
    if (book) {
      if (!card.bookCards.length) throw new Error("Добавь в альбом снимки.");
      if (card.bookCards.some(c=>c.openAt>Date.now())) throw new Error("Исключи из подборки капсулы, которые ещё не открылись.");
      let size=0;
      for (const [i,source] of card.bookCards.entries()) {
        if (source.demo) throw new Error("Для публикации нужны личные снимки.");
        card.onProgress?.(i+1,card.bookCards.length);
        const entry=await sharedEntry(source,true);
        size+=entry.image.size+(entry.audio?.size||0);
        if (size*4/3>=maxBytes) throw new Error("Для одного QR нужно меньше 64 МБ. Раздели подборку на два альбома.");
        entries.push(entry);
      }
    } else entries.push(await sharedEntry(card));
    let archive = await Album.encodeArchive(entries,false,book ? {bookTitle:String(card.bookTitle||"Альбом").slice(0,64)} : null);
    if (archive.size + 4096 > maxBytes) throw new Error("Для одного QR нужно меньше 64 МБ. Уменьши подборку или аудиофайлы.");
    if (!book && card.openAt>Date.now()) archive=await lockCapsule(archive,id,card.openAt);
    return encrypt(await archive.arrayBuffer(),id,key);
  }

  async function upload(card, payload, metadata, tag, privateFile = null) {
    const path = "/upload/drive/v3/files" + (metadata ? "/" + card.id : "");
    const session = await request(driveURL(path, { uploadType: "resumable", fields: "id,resourceKey" }), {
      method: metadata ? "PATCH" : "POST",
      headers: {
        ...resourceHeaders(card),
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": payload.type,
        "X-Upload-Content-Length": String(payload.size)
      },
      body: JSON.stringify(privateFile || (metadata ? {} : {
        id: card.id,
        name: "Это в альбом — " + card.id.slice(-8) + ".albom.enc",
        mimeType: payload.type,
        appProperties: { [keyProperty]: tag }
      }))
    });
    const location = session.headers.get("Location");
    if (!location || !new URL(location).pathname.startsWith("/upload/drive/v3/files")) {
      throw new Error("Google Drive не открыл загрузку. Попробуй снова.");
    }
    const response = await request(location, { method: "PUT", headers: { "Content-Type": payload.type }, body: payload });
    return response.json();
  }

  function publicPermissions(metadata) {
    return (metadata?.permissions || []).filter(permission => permission.type === "anyone");
  }

  async function share(card, metadata) {
    const existing = publicPermissions(metadata)[0];
    if (existing?.role === "reader" && existing.allowFileDiscovery !== true) return;
    const path = "/drive/v3/files/" + card.id + "/permissions";
    await request(driveURL(path + (existing ? "/" + encodeURIComponent(existing.id) : "")), {
      method: existing ? "PATCH" : "POST",
      headers: { ...resourceHeaders(card), "Content-Type": "application/json" },
      body: JSON.stringify({ ...(existing ? {} : { type: "anyone" }), role: "reader", allowFileDiscovery: false })
    });
  }

  async function save(link, entry) {
    if (!isDriveLink(link)) throw new Error("Создай ссылку Google Drive для этой карточки.");
    const card = parse(new URL(link).hash);
    const tag = await ownershipTag(card.key);
    const metadata = await fileMetadata(card);
    if ((metadata && (metadata.trashed || metadata.appProperties?.[keyProperty] !== tag)) ||
        (!metadata && isDriveLink(entry.giftLink) && parse(new URL(entry.giftLink).hash).id === card.id)) {
      throw new Error("Файл этой карточки недоступен в подключённом Google Drive.");
    }
    const payload = await encryptedCard(entry, card.id, card.key);
    const uploaded = await upload(card, payload, metadata, tag);
    if (uploaded.id !== card.id) throw new Error("Google Drive вернул другую карточку.");
    card.resourceKey = uploaded.resourceKey || card.resourceKey;
    await share(card, metadata);
    const shared = await fileMetadata(card);
    if (!shared || shared.trashed) throw new Error("Google Drive не подтвердил доступ по QR.");
    card.resourceKey = shared.resourceKey || card.resourceKey;
    await request(driveURL("/drive/v3/files/" + card.id, { fields: "id" }), {
      anonymous: true, headers: resourceHeaders(card)
    });
    return makeURL(card.id, card.key, card.resourceKey);
  }

  async function readPayload(response) {
    if (Number(response.headers.get("Content-Length")) > maxBytes || !response.body) {
      throw new Error("Файл карточки слишком большой или повреждён.");
    }
    const stream = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await stream.cancel();
        throw new Error("Файл карточки больше 64 МБ.");
      }
      chunks.push(value);
    }
    if (size < ivSize + 16) throw new Error("Файл карточки повреждён.");
    return new Blob(chunks).arrayBuffer();
  }

  async function read(asBook = false) {
    const card = parse(location.hash);
    const response = await request(driveURL("/drive/v3/files/" + card.id, { alt: "media" }), {
      anonymous: true, headers: resourceHeaders(card)
    });
    const payload = await readPayload(response);
    let archive;
    try {
      archive = await decrypt(payload,card.id,card.key);
    } catch {
      throw new Error("Не удалось открыть карточку. Проверь, что ссылка скопирована целиком.");
    }
    const unlocked = await unlockCapsule(archive,card.id);
    if (unlocked.lockedUntil) return {lockedUntil:unlocked.lockedUntil};
    const { cards,editor } = await Album.decodeArchive(new Blob([unlocked.buffer]));
    const title = typeof editor?.bookTitle === "string" ? editor.bookTitle.slice(0,64) : "";
    if (!title && cards.length !== 1) throw new Error("Файл карточки повреждён.");
    if (asBook) return { cards, title };
    return cards[0];
  }

  async function revoke(link) {
    if (!isDriveLink(link)) throw new Error("Эта ссылка относится к прежнему хранилищу.");
    const card = parse(new URL(link).hash);
    const metadata = await fileMetadata(card);
    const tag = await ownershipTag(card.key);
    if (!metadata || metadata.appProperties?.[keyProperty] !== tag) {
      throw new Error("Файл этой карточки недоступен в подключённом Google Drive.");
    }
    for (const permission of publicPermissions(metadata)) {
      await request(driveURL("/drive/v3/files/" + card.id + "/permissions/" + encodeURIComponent(permission.id)), {
        method: "DELETE", headers: resourceHeaders(card), allowMissing: true
      });
    }
  }

  // A backup has its own namespace and never passes through share(), the
  // anonymous reader, or the QR file-update path. Every revision has a new ID.
  const backupType = document.documentElement.dataset.edition === "public" ? "public-v1" : "family-v1";
  const backupFields = "id,createdTime,size,trashed,ownedByMe,shared,appProperties";
  const isOurs = file => idPattern.test(file?.id) && file?.ownedByMe === true && !file.trashed &&
    file.appProperties?.albumVault === backupType && !file.appProperties?.[keyProperty];
  async function account() {
    const result = await request(driveURL("/drive/v3/about",{fields:"user(displayName,emailAddress,permissionId)"}));
    const {user} = await result.json();
    if (!user?.permissionId) throw new Error("Проверь вход в Google Диск.");
    return {id:String(user.permissionId), name:user.emailAddress || user.displayName || "Google Диск"};
  }
  async function revisions() {
    const entries=[],seen=new Set();
    let pageToken="";
    do {
      const response = await request(driveURL("/drive/v3/files", {
        q:"trashed = false and 'me' in owners and appProperties has { key='albumVault' and value='"+backupType+"' }",
        orderBy:"createdTime desc", pageSize:100, spaces:"drive", fields:"incompleteSearch,nextPageToken,files("+backupFields+")",
        ...(pageToken?{pageToken}:{})
      }));
      const result = await response.json();
      if (result.incompleteSearch || !Array.isArray(result.files) || seen.has(pageToken)) throw new Error("Не удалось прочитать список копий целиком. Повтори позже.");
      seen.add(pageToken);
      entries.push(...result.files.filter(isOurs));
      pageToken=result.nextPageToken;
    } while(pageToken && entries.length<100);
    return entries.slice(0,100);
  }
  async function privateMeta(id) {
    if(!idPattern.test(id)) throw new Error("Неизвестная копия.");
    const result=await request(driveURL("/drive/v3/files/"+id,{fields:backupFields}));
    const file=await result.json();
    if(!isOurs(file)||file.shared!==false||file.id!==id) throw new Error("Копия перемещена или открыта другим людям. Проверь доступ на Диске.");
    return file;
  }
  async function readPrivate(id) {
    const file=await privateMeta(id);
    const max=160*1024*1024+1024;
    if(!Number.isSafeInteger(+file.size)||+file.size>max) throw new Error("Размер копии превышает 160 МБ.");
    const result=await request(driveURL("/drive/v3/files/"+id,{alt:"media"}));
    const blob=await result.blob();
    if(blob.size!==Number(file.size) || blob.size>max) throw new Error("Копия загрузилась не целиком.");
    return blob;
  }
  async function storePrivate(build, expectedId) {
    const ids=await request(driveURL("/drive/v3/files/generateIds",{count:1,space:"drive"}));
    const id=(await ids.json()).ids?.[0];
    if(!idPattern.test(id)) throw new Error("Google Диск не выдал номер для копии.");
    const payload=await build(id);
    if(payload.size>160*1024*1024+1024)throw new Error("Размер копии превышает 160 МБ.");
    const latest=(await revisions())[0]?.id || "";
    if(latest!==expectedId) throw new Error("Уже есть более новая копия. Подключись заново и сравни последние изменения.");
    const name="Это в альбом — "+(backupType==="public-v1"?"Студия":"Семейная копия")+" — "+new Date().toISOString().slice(0,16).replace("T"," ").replace(":","-")+" UTC.albom.enc";
    const uploaded=await upload({id},payload,null,null,{id,name,mimeType:payload.type,appProperties:{albumVault:backupType}});
    if(uploaded.id!==id)throw new Error("Google Диск вернул другой файл.");
    const file=await privateMeta(id);
    if(+file.size!==payload.size)throw new Error("Диск не подтвердил размер копии. Проверь файл перед продолжением.");
    return file;
  }
  const vault=Object.freeze({account,revisions,read:readPrivate,write:storePrivate,type:backupType});
  function disconnect() {accessToken="";expiresAt=0;}
  return { prepare, connect, canSave, disconnect, isDriveLink, makeLink, save, read, revoke, vault };
})();
