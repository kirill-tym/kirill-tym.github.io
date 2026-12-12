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
  function connect() {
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
            reject(new Error("Для загрузки карточки разреши альбому сохранять свои файлы в Google Drive."));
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
      tokenClient.requestAccessToken({ prompt: "" });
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

  async function sharedEntry(card) {
    // A recipient can inspect the decrypted file. Include only the fields shown
    // on the card, never local filenames, album identifiers or a hidden date.
    const image = card.adjust && typeof PhotoLab !== "undefined"
      ? await Album.encodeJPEG(await PhotoLab.source(card), .94) : card.image;
    const ink = card.captionStyle === "ink" && card.signature?.length;
    return {
      image, src: card.src, rotate: card.rotate,
      caption: ink ? "" : card.caption, captionStyle: card.captionStyle, showDate: card.showDate,
      ...(ink ? { signature:card.signature } : {}),
      ...(card.showDate ? { date: card.date, time: card.time } : {}),
      myMemory: card.myMemory, otherMemory: card.otherMemory,
      audio: card.audio, audioLink: card.audioLink
    };
  }

  async function encryptedCard(card, id, key) {
    const archive = await Album.encodeArchive([await sharedEntry(card)]);
    if (archive.size + ivSize + 16 > maxBytes) throw new Error("Карточка больше 64 МБ.");
    const iv = crypto.getRandomValues(new Uint8Array(ivSize));
    const secret = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(id) }, secret, await archive.arrayBuffer());
    return new Blob([iv, data], { type: "application/octet-stream" });
  }

  async function upload(card, payload, metadata, tag) {
    const path = "/upload/drive/v3/files" + (metadata ? "/" + card.id : "");
    const session = await request(driveURL(path, { uploadType: "resumable", fields: "id,resourceKey" }), {
      method: metadata ? "PATCH" : "POST",
      headers: {
        ...resourceHeaders(card),
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": payload.type,
        "X-Upload-Content-Length": String(payload.size)
      },
      body: JSON.stringify(metadata ? {} : {
        id: card.id,
        name: "Это в альбом — " + card.id.slice(-8) + ".albom.enc",
        mimeType: payload.type,
        appProperties: { [keyProperty]: tag }
      })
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

  async function read() {
    const card = parse(location.hash);
    const response = await request(driveURL("/drive/v3/files/" + card.id, { alt: "media" }), {
      anonymous: true, headers: resourceHeaders(card)
    });
    const payload = await readPayload(response);
    const key = await crypto.subtle.importKey("raw", card.key, "AES-GCM", false, ["decrypt"]);
    let archive;
    try {
      archive = await crypto.subtle.decrypt({
        name: "AES-GCM", iv: payload.slice(0, ivSize), additionalData: encoder.encode(card.id)
      }, key, payload.slice(ivSize));
    } catch {
      throw new Error("Не удалось открыть карточку. Проверь, что ссылка скопирована целиком.");
    }
    const { cards } = await Album.decodeArchive(new Blob([archive]));
    if (cards.length !== 1) throw new Error("Файл карточки повреждён.");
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

  return { prepare, connect, canSave, isDriveLink, makeLink, save, read, revoke };
})();
