// 夜梟 測速資料：存在手機（IndexedDB），開 App 時比對 data/index.json，只下載有變動的縣市檔
// 對外：window.NightOwlData = { ready, sync, near, all, meta, count }
window.NightOwlData = (() => {
  "use strict";

  // ---------------- IndexedDB（簡單的 key-value） ----------------
  const DB_NAME = "nightowl";
  const STORE = "kv";
  let dbp = null;
  function db() {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbp;
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  const get = (k) => tx("readonly", (s) => s.get(k));
  const set = (k, v) => tx("readwrite", (s) => s.put(v, k));
  const del = (k) => tx("readwrite", (s) => s.delete(k));

  // ---------------- 測速點與分格 ----------------
  // 每筆：{ id, lat, lng, limit, dir, flags, addr, note, slug }
  // flags：1 區間測速、2 兼闖紅燈、4 科技執法（不測速）、8 縣市資料
  // 全台切成約 2 公里的格子，每次只比對附近幾格
  const CELL = 0.02;
  let meta = null; // 目前手機上的 index.json
  let cams = [];
  let grid = new Map();
  const cellKey = (i, j) => i * 100000 + j;

  function rebuild(files) {
    cams = [];
    grid = new Map();
    for (const [slug, rows] of Object.entries(files)) {
      rows.forEach(([lat, lng, limit, dir, flags, addr, note], n) => {
        const c = { id: `${slug}:${lat},${lng}:${dir}`, lat, lng, limit, dir, flags, addr, note, slug, n };
        cams.push(c);
        const k = cellKey(Math.floor(lat / CELL), Math.floor(lng / CELL));
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(c);
      });
    }
  }

  // 半徑 r 公尺內可能的測速點（粗篩，精算距離由呼叫端做）
  function near(lat, lng, r) {
    const dLat = r / 111000;
    const dLng = r / (111000 * Math.cos((lat * Math.PI) / 180));
    const out = [];
    for (let i = Math.floor((lat - dLat) / CELL); i <= Math.floor((lat + dLat) / CELL); i++) {
      for (let j = Math.floor((lng - dLng) / CELL); j <= Math.floor((lng + dLng) / CELL); j++) {
        const list = grid.get(cellKey(i, j));
        if (list) out.push(...list);
      }
    }
    return out;
  }

  // ---------------- 載入與同步 ----------------
  async function loadLocal() {
    try {
      meta = (await get("meta")) || null;
      if (!meta) return;
      const files = {};
      for (const slug of Object.keys(meta.files)) {
        const rows = await get("file:" + slug);
        if (rows) files[slug] = rows;
      }
      rebuild(files);
    } catch (e) {
      console.warn("讀取本機測速資料失敗", e);
    }
  }
  const ready = loadLocal();

  let syncing = null;
  // 回傳 { updated, added, removed, changed: [縣市名] }；沒網路時丟出錯誤
  function sync() {
    if (!syncing) syncing = doSync().finally(() => (syncing = null));
    return syncing;
  }
  async function doSync() {
    await ready;
    const res = await fetch(`data/index.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error("index " + res.status);
    const next = await res.json();
    const old = meta ? meta.files : {};
    const result = { updated: false, added: 0, removed: 0, changed: [] };

    const files = {};
    for (const [slug, f] of Object.entries(next.files)) {
      let rows = old[slug] && old[slug].hash === f.hash ? await get("file:" + slug) : null;
      if (!rows) {
        const r = await fetch(`data/${slug}.json?v=${f.hash}`);
        if (!r.ok) throw new Error(slug + " " + r.status);
        rows = await r.json();
        const before = new Set(cams.filter((c) => c.slug === slug).map((c) => c.id));
        const after = new Set(rows.map(([lat, lng, , dir]) => `${slug}:${lat},${lng}:${dir}`));
        if (meta) {
          result.added += [...after].filter((x) => !before.has(x)).length;
          result.removed += [...before].filter((x) => !after.has(x)).length;
        }
        await set("file:" + slug, rows);
        result.changed.push(f.name);
        result.updated = true;
      }
      files[slug] = rows;
    }
    for (const slug of Object.keys(old)) {
      if (!next.files[slug]) {
        result.removed += old[slug].count;
        await del("file:" + slug);
        result.updated = true;
      }
    }
    next.checked = Date.now();
    await set("meta", next);
    meta = next;
    if (result.updated) rebuild(files);
    return result;
  }

  return {
    ready,
    sync,
    near,
    all: () => cams,
    meta: () => meta,
    count: () => cams.length,
  };
})();
