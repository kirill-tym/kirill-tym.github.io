"use strict";

const RELEASE = {
  "id": "b67b834258a9ed51a73f9854",
  "files": {
    "album-core.js": "292ae1ca235b29d0ef8d2865f1f100d4a42886b07228fca4a6070fbd724af6e7",
    "album.webmanifest": "915d2cf2c9f5065106813021e7d4f2398414bc641df43e7db03cdba0cf1d58ac",
    "app.js": "a10eac83f1f964a36551a685f97e8b687c6c80c2a233f61e7d2e3cc2057c6a6f",
    "apple-touch-icon.png": "0dd3fb89869766fa9d7e9c3550fe1087c2080c72c6768bad68adf12df267029f",
    "brand.svg": "23a2432d6bfba7b66e0d2fe0b141812e97f09f03828ae38c784e8339d5895eab",
    "collage-editor.js": "85d5dc3b683dff5d92d274793947326bc4a0f134d7de0a9dffbf2a4d0c21bb07",
    "demo/coffee-thumb.jpg": "8ccef49e5ab80110a3e16c50ba1bf4af284ffc5e2ed4da3e018c1f5d29debacb",
    "demo/coffee.jpg": "e7cab722349a7d0bff2f7f60120a5a1afc3bf50e5a53b63771797f92b59427ef",
    "demo/flowers-thumb.jpg": "446efdca61782e963428c78b5ce0a9e27b6abba9766862e882b86c194468c490",
    "demo/flowers.jpg": "df391e7943b423d99e726864ef463aea1fb2bd3db468bce6e8f86b868ac481bd",
    "demo/lake-thumb.jpg": "1de07688e8d0bfd0fad99f9ac928982edd1014ce3270f6fa4c1f560d392c54b1",
    "demo/lake.jpg": "7353d9ed00bd942a2a3b3107df7eaa0a34c503010a8f7fb2c75c457e82c49d23",
    "demo/sisters-thumb.jpg": "b71395943f86cad2c34bbde4f0767ebf0f2f6484d5232f3efc196a3f6cedd85b",
    "demo/sisters.jpg": "7f20d0b975059164874658a1744545399f0a46e047863d3b33e7a589855772a2",
    "drive-settings.js": "25f3cd53d4c045d7cec75100e780bea7582ad638a853974333d65da545fc28e4",
    "fonts/caveat-cyrillic.woff2": "cb0aa78eef73dfb083068a56ba321a4a5cc9841721d261ea8ab5f549db8c7e18",
    "fonts/caveat-latin.woff2": "7a0049db01fdd8fc7af7ef36675862a72a5c76d0cb45ae63c9f5b6f1b769dac7",
    "fonts/literata-cyrillic.woff2": "c0963cb295d70107e2966cb2ec37741f9c34f363112298f4828a02ea68d315e7",
    "fonts/literata-latin.woff2": "33b49c485e21a38bbfe68de764cc5b329b82c74e6ae4dc0cd9ace5b349da25fe",
    "fonts/manrope-cyrillic.woff2": "93bef303b8220d2f59dbe8db119891c9f38d94f48a26d373c28256fb2b50cba7",
    "fonts/manrope-latin.woff2": "8bd97e6bbbc1f602a8f791530eed1064c9a357d5731bbc76e3fc587fb068728f",
    "fonts.css": "403795f74f6a6e7a374b6aeb77cc90b7ea4e5aeefa2b497f45a000f84c59be84",
    "gift-page.css": "9380013e1339cf521c0d288c54cd992db2777f4f455752dfbf381d992c397527",
    "gift-page.js": "37bacb2b0e74bc75bee3a2dd499956d396d7b606bed20a537f1bcd611554e91f",
    "gift-share.js": "f071038c30210c9b42e05194daf9f5ace721d9394a1f737b518feaa89e5adaec",
    "gift.html": "98e8d754a6313ec26548d77cf6399a258d9591560f9da8be90a0ca1b317b1e03",
    "grain.svg": "dd6d580d0728283b4bee8804becf4acc18dcd2bace3487f55790674ec909bd10",
    "icon-large.png": "8c83f6d1cd33ee3eb8e5b1b898feddf54252f9c2e841666a5467e5bfcb466e59",
    "icon.png": "7e1ecdfdbce8867add0c1ea282d741c913f8f686f8345d80787fd6d93dfebb30",
    "index.html": "fd840801bb5a2fd3a6aa928fd962519842780989c9da3eae38a673519963cd61",
    "privacy.html": "92ba797c4eabc9e5bbdfd285aa8e39a0b4999cea151ba5f7dd7b3cc4c765da2e",
    "qrcode.js": "79ec86f82856005b1c887905cfccfcfbec3821ca61c7fd5a952faa5f778f791c",
    "styles.css": "3f0978cf3c968fe4dc0a60c59915c3c145844cf9ef6b0b4a1d028845b797b0c1",
    "updates.js": "2b234c2b3169e08d8bc10db1f0674cd15484c94f7064ebf68003c5fd8e04e36a"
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
