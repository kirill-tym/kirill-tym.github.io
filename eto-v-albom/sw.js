"use strict";

const RELEASE = {
  "id": "244fbcf0878e84373a001e3f",
  "files": {
    "index.html": "331f6381e460a6f3d9d2e04cf57b23041ac53a0716d0100d4499fe56c37249bb",
    "styles.css": "13bb443e6b2a7526341972fb1f0252b993ac6cb73ea1c1a091958905f31b1f70",
    "qrcode.js": "79ec86f82856005b1c887905cfccfcfbec3821ca61c7fd5a952faa5f778f791c",
    "album-core.js": "1dae559dca15920ca6f20fb4667cec4b6a847229642b9966015030e859635e9a",
    "updates.js": "68e65d5a3d47bbae5af4c03fabef486e68e1aba2b78da9ac863b9f58f1e174fd",
    "app.js": "509e70824d41f8d17b67394f98d31edfff98b41e4917a393543a3a39312952ed",
    "album.webmanifest": "a5b8a2eec700695e6db6c89457bb0872cbc3b0ad55c067d6b5912f02a3916ffb",
    "icon.png": "e9d8546feb976c306f6190bbedc0549f5976fc60d74294facbdb984b7a23151f",
    "icon-large.png": "23ce29cd2d0c8f039d5bada54a00175024a7f9bc8a4dcdb2faa55efde5e3d912",
    "demo/lake.jpg": "7353d9ed00bd942a2a3b3107df7eaa0a34c503010a8f7fb2c75c457e82c49d23",
    "demo/lake-thumb.jpg": "1de07688e8d0bfd0fad99f9ac928982edd1014ce3270f6fa4c1f560d392c54b1",
    "demo/coffee.jpg": "e7cab722349a7d0bff2f7f60120a5a1afc3bf50e5a53b63771797f92b59427ef",
    "demo/coffee-thumb.jpg": "8ccef49e5ab80110a3e16c50ba1bf4af284ffc5e2ed4da3e018c1f5d29debacb",
    "demo/flowers.jpg": "df391e7943b423d99e726864ef463aea1fb2bd3db468bce6e8f86b868ac481bd",
    "demo/flowers-thumb.jpg": "446efdca61782e963428c78b5ce0a9e27b6abba9766862e882b86c194468c490"
  }
};

const scope = new URL(self.registration.scope);
const indexURL = new URL("index.html", scope);
const prefix = "eto-v-albom:" + scope.href + ":";
const cacheName = prefix + RELEASE.id;
const assets = new Map(Object.entries(RELEASE.files).map(([file, digest]) => [new URL(file, scope).href, digest]));

async function fetchReleaseAsset(url, digest) {
  const releaseURL = new URL(url === indexURL.href ? scope.href : url);
  releaseURL.searchParams.set("release", RELEASE.id);
  const response = await fetch(releaseURL, { cache: "no-store", credentials: "same-origin", redirect: "error" });
  if (!response.ok) throw new Error("Не загрузился " + releaseURL.pathname);
  if (digest) {
    const hash = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());
    const actual = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
    if (actual !== digest) throw new Error("Другая версия файла " + releaseURL.pathname);
  }
  return [url, response];
}

async function installRelease() {
  const responses = await Promise.all(Array.from(assets, ([url, digest]) => fetchReleaseAsset(url, digest)));
  const cache = await caches.open(cacheName);
  try {
    for (const [url, response] of responses) await cache.put(url, response);
  } catch (error) {
    await caches.delete(cacheName);
    throw error;
  }
}

async function cachedOrNetwork(url, request) {
  const cache = await caches.open(cacheName);
  if (RELEASE.id === "local") {
    try {
      return await fetch(request);
    } catch (error) {
      const cached = await cache.match(url);
      if (cached) return cached;
      throw error;
    }
  }
  return (await cache.match(url)) || fetch(request);
}

self.addEventListener("install", event => {
  event.waitUntil(installRelease());
});
self.addEventListener("message", event => {
  if (event.source?.url?.startsWith(scope.href) && event.data === "ACTIVATE_ALBUM_UPDATE") {
    event.waitUntil(self.skipWaiting());
  }
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
  })());
});
self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin) return;
  if (request.mode === "navigate" && [scope.pathname, indexURL.pathname].includes(url.pathname)) {
    event.respondWith(cachedOrNetwork(indexURL.href, request));
  } else if (assets.has(url.href)) {
    event.respondWith(cachedOrNetwork(url.href, request));
  }
});
