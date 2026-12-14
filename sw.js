// 夜梟 Service Worker
// ⚠ 每次發布新版都要改 VERSION，手機才會跳出「有新版本」；app.js 的 APP_VERSION、WHATS_NEW（更新內容）也一起改
const VERSION = "2026-12-14.2";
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
  "tour.js",
  "trip.js",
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

// ---------------- 地圖圖磚：存下看過的，沒網路時還看得到 ----------------
// 只存使用者真的看過的圖磚（OpenStreetMap 禁止大量預先下載）；最多 TILE_MAX 張，超過刪最舊的
// 4 小時內存過的直接用（跟 OSM 的 max-age 差不多）；超過就上網抓新的，抓不到（沒網路、太慢）才用舊的
// 快取名稱不以 nightowl- 開頭：發布新版時不會被清掉
const TILE_CACHE = "owl-tiles-v1";
const TILE_HOST = "tile.openstreetmap.org";
const TILE_MAX = 1000;
const TILE_FRESH_MS = 4 * 60 * 60 * 1000;
const TILE_TIMEOUT_MS = 6000;
let tilePuts = 0;

async function tileFetch(req) {
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(req.url);
  const at = hit ? Number(hit.headers.get("x-owl-cached-at")) || 0 : 0;
  if (hit && Date.now() - at < TILE_FRESH_MS) return hit;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TILE_TIMEOUT_MS);
    const res = await fetch(req, { signal: ctrl.signal });
    clearTimeout(timer);
    // 只存 CORS 正常回應；opaque（no-cors）回應在 Chrome 會佔很大的空間配額，不存
    if (res.ok && res.type === "cors") {
      const body = await res.clone().blob();
      const headers = new Headers({ "content-type": res.headers.get("content-type") || "image/png", "x-owl-cached-at": String(Date.now()) });
      await cache.delete(req.url); // 先刪再放：讓它排到最新，清理時先刪的是最久沒看的
      await cache.put(req.url, new Response(body, { headers }));
      if (++tilePuts % 50 === 0) trimTiles(cache);
    }
    return res;
  } catch (err) {
    if (hit) return hit;
    throw err;
  }
}
async function trimTiles(cache) {
  const keys = await cache.keys();
  const extra = keys.length - TILE_MAX;
  for (let i = 0; i < extra; i++) await cache.delete(keys[i]);
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === "GET" && url.hostname === TILE_HOST) {
    e.respondWith(tileFetch(e.request));
    return;
  }
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // 其他外部資源直接走網路
  if (url.pathname.includes("/data/")) return; // 測速資料由 App 自己存在 IndexedDB

  // 頁面：先用快取（離線也能開），沒有才走網路
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request))
  );
});
