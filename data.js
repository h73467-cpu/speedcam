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
  // 每筆：{ id, lat, lng, limit, dir, flags, addr, note, slug, road }
  // flags：1 區間測速、2 兼闖紅燈、4 科技執法（不測速）、8 縣市資料、16 學區（離學校 150 公尺內）
  // 全台切成約 2 公里的格子，每次只比對附近幾格
  const CELL = 0.02;

  // 道路類型：freeway 高速公路 / expressway 快速道路 / road 平面道路
  // 橋上橋下、平行道路分不出是哪條路，語音就說出測速點在哪種路上，讓駕駛自己判斷
  const EXPRESS_RE = /快速(道路|公路)|高架|台6[1-8](?!\d)|台7[2468](?!\d)|台8[2468](?!\d)/;
  // 路口、匝道口、高架下、便道、平面車道：其實在地面上
  const GROUND_RE = /與|路口|街口|巷口|與.*口|、.*口|匝道口|下匝道|入口|下方|高架下|道下|橋下|橋墩|便道|平面|機慢車|快速路([一二三四五六七八九十\d]+段|口)/;
  function roadType(slug, addr, flags) {
    if (slug === "freeway") return "freeway";
    const a = String(addr || "").replace(/臺/g, "台");
    if (flags & 4 || GROUND_RE.test(a)) return "road";
    if (/國道|高速公路/.test(a)) return "freeway";
    return EXPRESS_RE.test(a) ? "expressway" : "road";
  }
  // 區間測速全長（公尺）：從地址的里程「26.2K至32.2K」「137K+295m至141K+458m」「8.5-13.7K」或說明的「偵測長度1,601公尺」算
  // 一筆寫了好幾段、長度差很多（例：「16.2至16.9公里及23.1至25.1公里」）、或只有隧道名稱 → null（不顯示區間平均速度）
  const KM = String.raw`(\d+(?:\.\d+)?)\s*([Kk]|公里)?(?:\s*\+\s*(\d+)\s*m)?`;
  const RANGE_RE = new RegExp(KM + String.raw`\s*(?:至|-|－|~|～)\s*(?:[^\d\s；;/及]{0,8}?\d+[甲乙丙丁]?線)?\s*` + KM, "g");
  function sectionLen(addr, note) {
    const m = /偵測長度\s*([\d,]+(?:\.\d+)?)\s*公尺/.exec(note || "");
    if (m) return Math.round(Number(m[1].replace(/,/g, "")));
    const lens = [];
    for (const r of String(addr || "").matchAll(RANGE_RE)) {
      if (!r[2] && !r[5]) continue; // 兩邊都沒有 K／公里：不是里程
      const a = Number(r[1]) + (r[3] ? Number(r[3]) / 1000 : 0);
      const b = Number(r[4]) + (r[6] ? Number(r[6]) / 1000 : 0);
      const len = Math.abs(b - a) * 1000;
      if (len >= 200 && len <= 25000) lens.push(len);
    }
    if (!lens.length) return null;
    const max = Math.max(...lens);
    if (lens.some((l) => l < max * 0.95)) return null; // 各段長度差超過 5%：不知道是哪一段
    return Math.round(lens.reduce((s, l) => s + l, 0) / lens.length);
  }

  let meta = null; // 目前手機上的 index.json
  let cams = [];
  let grid = new Map();
  const cellKey = (i, j) => i * 100000 + j;

  function rebuild(files) {
    cams = [];
    grid = new Map();
    for (const [slug, rows] of Object.entries(files)) {
      rows.forEach(([lat, lng, limit, dir, flags, addr, note], n) => {
        const c = { id: `${slug}:${lat},${lng}:${dir}`, lat, lng, limit, dir, flags, addr, note, slug, n, road: roadType(slug, addr, flags) };
        if (flags & 1) c.len = sectionLen(addr, note);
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

  // ---------------- 事故熱點 ----------------
  // 每筆：[緯度, 經度, 一年件數, 死亡數, 主要型態]（scripts/hotspots.py）
  let hots = [];
  let hotGrid = new Map();
  function rebuildHots(rows) {
    hots = (rows || []).map(([lat, lng, n, dead, type]) => ({ id: `hot:${lat},${lng}`, lat, lng, n, dead, type }));
    hotGrid = new Map();
    for (const h of hots) {
      const k = cellKey(Math.floor(h.lat / CELL), Math.floor(h.lng / CELL));
      if (!hotGrid.has(k)) hotGrid.set(k, []);
      hotGrid.get(k).push(h);
    }
  }
  function nearHot(lat, lng, r) {
    const dLat = r / 111000;
    const dLng = r / (111000 * Math.cos((lat * Math.PI) / 180));
    const out = [];
    for (let i = Math.floor((lat - dLat) / CELL); i <= Math.floor((lat + dLat) / CELL); i++) {
      for (let j = Math.floor((lng - dLng) / CELL); j <= Math.floor((lng + dLng) / CELL); j++) {
        const list = hotGrid.get(cellKey(i, j));
        if (list) out.push(...list);
      }
    }
    return out;
  }

  // ---------------- 進路（scripts/approaches.py） ----------------
  // { "lat,lng": [[dlat, dlng, …], …] }，1e-5 度；每條進路第一點靠近測速點
  // 有進路的點：App 只有在你開在其中一條進路上、朝著它開時才提醒（app.js onApproach）
  let approaches = new Map();
  function rebuildApproaches(obj) {
    approaches = new Map();
    for (const [key, list] of Object.entries(obj || {})) {
      const [lat, lng] = key.split(",").map(Number);
      approaches.set(key, list.map((flat) => {
        const pts = [];
        for (let i = 0; i < flat.length; i += 2) pts.push([lat + flat[i] / 1e5, lng + flat[i + 1] / 1e5]);
        return pts;
      }));
    }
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
      rebuildHots(await get("hotspots"));
      rebuildApproaches(await get("approaches"));
    } catch (e) {
      console.warn("讀取本機測速資料失敗", e);
    }
  }
  const ready = loadLocal();

  let syncing = null;
  // 回傳 { updated, added, removed, modified, changed: [縣市名], counties: [{ name, added, removed, modified }] }；沒網路時丟出錯誤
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
    const result = { updated: false, added: 0, removed: 0, modified: 0, changed: [], counties: [] };
    // 同一個點：緯度、經度、方向、種類相同；速限、地址改了算「修改」（和 build_data.py 一樣）
    // 學區標記（flags 16）是夜梟自己算的，不算官方資料變動
    const plain = (r) => JSON.stringify([r[0], r[1], r[2], r[3], r[4] & ~16, ...r.slice(5)]);
    const keyOf = (r) => `${r[0]},${r[1]},${r[3]},${r[4] & ~16}`;

    const files = {};
    for (const [slug, f] of Object.entries(next.files)) {
      let rows = old[slug] && old[slug].hash === f.hash ? await get("file:" + slug) : null;
      if (!rows) {
        const r = await fetch(`data/${slug}.json?v=${f.hash}`);
        if (!r.ok) throw new Error(slug + " " + r.status);
        rows = await r.json();
        if (meta) {
          const oldRows = (await get("file:" + slug)) || [];
          const before = new Map(oldRows.map((r) => [keyOf(r), plain(r)]));
          const after = new Map(rows.map((r) => [keyOf(r), plain(r)]));
          let added = 0, removed = 0, modified = 0;
          for (const [k, v] of after) {
            if (!before.has(k)) added++;
            else if (before.get(k) !== v) modified++;
          }
          for (const k of before.keys()) if (!after.has(k)) removed++;
          result.added += added;
          result.removed += removed;
          result.modified += modified;
          if (added || removed || modified) result.counties.push({ name: f.name, added, removed, modified });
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
    // 事故熱點：hash 變了才下載（一年更新一次）；下載失敗不影響測速資料
    if (next.hotspots && (!meta || !meta.hotspots || meta.hotspots.hash !== next.hotspots.hash || !hots.length)) {
      try {
        const r = await fetch(`data/hotspots.json?v=${next.hotspots.hash}`);
        if (r.ok) {
          const rows = await r.json();
          await set("hotspots", rows);
          rebuildHots(rows);
        } else next.hotspots = meta && meta.hotspots;
      } catch (e) {
        next.hotspots = meta && meta.hotspots;
        console.warn("事故熱點下載失敗", e);
      }
    }
    // 進路：hash 變了才下載（每週更新）；下載失敗就照舊用方向判斷
    if (next.approaches && (!meta || !meta.approaches || meta.approaches.hash !== next.approaches.hash || !approaches.size)) {
      try {
        const r = await fetch(`data/approaches.json?v=${next.approaches.hash}`);
        if (r.ok) {
          const obj = await r.json();
          await set("approaches", obj);
          rebuildApproaches(obj);
        } else next.approaches = meta && meta.approaches;
      } catch (e) {
        next.approaches = meta && meta.approaches;
        console.warn("進路下載失敗", e);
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
    sectionLen,
    nearHot,
    hotCount: () => hots.length,
    approach: (c) => approaches.get(`${c.lat},${c.lng}`),
    approachCount: () => approaches.size,
    hots: () => hots,
    meta: () => meta,
    count: () => cams.length,
  };
})();
