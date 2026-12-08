// 夜梟 Service Worker
// ⚠ 每次發布新版都要改 VERSION，手機才會跳出「有新版本」
const VERSION = "2026-12-08.4";
const CACHE = "nightowl-" + VERSION;
const SHELL = [
  "./",
  "index.html",
  "app.css",
  "splash.css",
  "splash.js",
  "data.js",
  "app.js",
  "marks.js",
  "manifest.json",
  "assets/splash-owl.jpg",
  "assets/nightowl-title.woff2",
  "assets/owl-call.mp3",
  "assets/owl-note1.mp3",
  "assets/owl-note2.mp3",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/favicon-32.png",
  "share.js",
  "parking.js",
  "vendor/qrcode/qrcode.js",
  "vendor/leaflet/leaflet.js",
  "vendor/leaflet/leaflet.css",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))));
  // 不自動 skipWaiting：等使用者在 App 裡按「立即更新」
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("nightowl-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "skip-waiting") self.skipWaiting();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // 地圖圖磚等外部資源直接走網路
  if (url.pathname.includes("/data/")) return; // 測速資料由 App 自己存在 IndexedDB

  // 頁面：先用快取（離線也能開），沒有才走網路
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request))
  );
});
