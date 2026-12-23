// 夜梟 自建標記：停車後整理清單、編輯、地圖（Leaflet + OpenStreetMap）、匯出／匯入
// 對外：window.NightOwlMarks = { openList, openEditor, openMap, merge, refresh }
window.NightOwlMarks = (() => {
  "use strict";

  const App = window.NightOwl;
  const Data = window.NightOwlData;
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const LIMITS = [30, 40, 50, 60, 70, 80, 90, 100, 110];
  const DIRS = [null, 0, 45, 90, 135, 180, 225, 270, 315];
  const DIR_ARROWS = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];
  const TYPE_NAME = { fixed: "固定式", mobile: "移動式", tech: "科技執法" };
  const DEFAULT_NAME = { fixed: "自建測速點", mobile: "移動式測速", tech: "自建科技執法" };
  const nameOf = (m) => esc(m.note) || DEFAULT_NAME[m.type] || "自建測速點";

  const sheet = { list: $("#marks"), editor: $("#editor"), map: $("#map") };
  let listMode = "pending"; // pending 待確認 / all 全部

  function fmtTime(iso) {
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  function changed() {
    App.onMarksChanged();
    if (!sheet.list.hidden) renderList();
    if (map && !sheet.map.hidden) renderMarks();
  }

  // ---------------- 清單 ----------------
  function openList({ onlyPending = false } = {}) {
    const hasPending = App.loadMarks().some((m) => !m.confirmed);
    listMode = onlyPending || hasPending ? "pending" : "all";
    renderList();
    sheet.list.hidden = false;
  }

  function renderList() {
    sheet.list.querySelectorAll(".marks-tabs button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.value === listMode)));
    const now = Date.now();
    const all = App.loadMarks();
    const list = all.filter((m) => listMode === "all" || !m.confirmed)
      .sort((a, b) => (b.lastSeen || b.time).localeCompare(a.lastSeen || a.time));
    const pending = all.filter((m) => !m.confirmed).length;
    $(".marks-tabs [data-value=pending]").textContent = `待確認 ${pending}`;
    $(".marks-tabs [data-value=all]").textContent = `全部 ${all.length}`;

    $(".marks-list").innerHTML = list.length ? list.map((m) => {
      const active = App.markActive(m, now);
      const bits = [
        fmtTime(m.time),
        m.limit ? `限 ${m.limit}` : "速限未填",
        App.dirName(m.dir),
        m.count > 1 ? `看到 ${m.count} 次` : "",
      ].filter(Boolean).join("・");
      return `<button type="button" class="mk-row${active ? "" : " is-expired"}" data-id="${esc(m.id)}">
        <span class="mk-type mk-type--${m.type}">${TYPE_NAME[m.type] || "固定式"}</span>
        <span class="mk-main"><b>${nameOf(m)}</b><small>${bits}</small></span>
        <span class="mk-state">${!active ? "已過期" : m.confirmed ? "" : "待確認"}</span>
      </button>`;
    }).join("") : `<p class="set-note">${listMode === "pending" ? "沒有待確認的標記。" : "還沒有標記。開車時按畫面下方的「＋ 標記」就會記下位置。"}</p>`;
  }

  sheet.list.addEventListener("click", (e) => {
    const row = e.target.closest(".mk-row");
    if (row) return openEditor(row.dataset.id);
    const tab = e.target.closest(".marks-tabs button");
    if (tab) { listMode = tab.dataset.value; renderList(); }
  });
  $(".marks-close").addEventListener("click", () => (sheet.list.hidden = true));
  $(".marks-map").addEventListener("click", () => openMap());

  // ---------------- 編輯 ----------------
  let editing = null; // 編輯中的草稿

  function openEditor(id) {
    const m = App.loadMarks().find((x) => x.id === id);
    if (!m) return;
    editing = { ...m };
    // 沒填速限：用標記時車速附近的常見速限預填
    editing.limitGuess = m.limit == null && m.speed ? LIMITS.reduce((a, b) => (Math.abs(b - m.speed) < Math.abs(a - m.speed) ? b : a)) : null;
    if (editing.limitGuess) editing.limit = editing.limitGuess;
    renderEditor();
    sheet.editor.hidden = false;
  }

  function renderEditor() {
    const m = editing;
    const seg = (name, items, cur) => items.map(([v, label]) =>
      `<button type="button" role="radio" data-field="${name}" data-value="${v}" aria-checked="${String(v) === String(cur)}">${label}</button>`).join("");
    const dirNow = m.dir == null ? null : (Math.round(m.dir / 45) % 8) * 45;

    $(".ed-body").innerHTML = `
      <p class="ed-meta">標記於 ${fmtTime(m.time)}${m.speed != null ? `・當時車速 ${m.speed} km/h` : ""}${m.count > 1 ? `・看到 ${m.count} 次（最後 ${fmtTime(m.lastSeen)}）` : ""}</p>
      <h3>類型</h3>
      <div class="seg">${seg("type", [["fixed", "固定式"], ["mobile", "移動式（警察）"], ["tech", "科技執法"]], m.type)}</div>
      <p class="set-note">移動式在最後一次看到後 ${App.MOBILE_DAYS} 天內才會提醒。科技執法是路口抓闖紅燈、違規轉彎等，只標速限、不做超速提醒。</p>
      <h3>速限</h3>
      <div class="seg seg--grid">${seg("limit", LIMITS.map((v) => [v, v]).concat([["", "不確定"]]), m.limit ?? "")}</div>
      ${m.limitGuess && m.limit === m.limitGuess ? `<p class="set-note">依標記時車速預填 ${m.limitGuess}，不對請改。</p>` : ""}
      <h3>拍攝方向</h3>
      <p class="set-note">被拍的車子往哪個方向開？</p>
      <div class="seg seg--grid">${seg("dir", DIRS.map((d) => [d ?? "", d == null ? "雙向" : DIR_ARROWS[d / 45] + App.dirName(d).slice(1)]), dirNow ?? "")}</div>
      <p class="set-note">${m.heading != null ? `標記時你的行進方向是${App.dirName(m.heading)}。` : ""}選「雙向」兩個方向都會提醒。</p>
      <h3>註記</h3>
      <textarea class="ed-note" rows="2" maxlength="80" placeholder="例：橋下、學校前">${esc(m.note)}</textarea>
      <div class="ed-actions">
        <button type="button" class="set-btn ed-locate">在地圖上修正位置</button>
        <button type="button" class="set-btn ed-share">分享這個點</button>
        <button type="button" class="set-btn ed-delete">刪除</button>
      </div>`;
  }

  sheet.editor.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-field]");
    if (!b || !editing) return;
    const f = b.dataset.field;
    const v = b.dataset.value;
    if (f === "type") editing.type = v;
    if (f === "limit") editing.limit = v === "" ? null : Number(v);
    if (f === "dir") {
      const nv = v === "" ? null : Number(v);
      // 按的是目前方向那一格就保留原本精確的角度
      const cur = editing.dir == null ? null : (Math.round(editing.dir / 45) % 8) * 45;
      if (nv !== cur) editing.dir = nv;
    }
    editing.note = $(".ed-note").value;
    renderEditor();
  });
  sheet.editor.addEventListener("click", (e) => {
    if (e.target.closest(".ed-locate")) {
      saveEditing(false);
      const id = editing.id;
      closeEditor();
      openMap({ focus: id });
    } else if (e.target.closest(".ed-share")) {
      saveEditing(false);
      window.NightOwlShare?.open([editing.id]);
    } else if (e.target.closest(".ed-delete")) {
      if (!confirm("刪除這個標記？")) return;
      App.saveMarks(App.loadMarks().filter((m) => m.id !== editing.id));
      closeEditor();
      App.toast("已刪除");
      changed();
    }
  });

  function saveEditing(confirmIt) {
    const list = App.loadMarks().slice();
    const i = list.findIndex((m) => m.id === editing.id);
    if (i < 0) return;
    const { limitGuess, ...m } = editing;
    m.note = $(".ed-note")?.value.trim() ?? m.note;
    if (confirmIt) m.confirmed = true;
    else m.limit = list[i].limit === null && limitGuess === m.limit ? null : m.limit; // 預填的速限沒確認就不存
    list[i] = m;
    App.saveMarks(list);
    changed();
  }
  function closeEditor() {
    sheet.editor.hidden = true;
    editing = null;
  }
  $(".ed-save").addEventListener("click", () => {
    saveEditing(true);
    closeEditor();
    App.toast("已確認");
  });
  $(".ed-cancel").addEventListener("click", closeEditor);

  // ---------------- 匯出／匯入 ----------------
  async function exportMarks() {
    const list = App.loadMarks();
    if (!list.length) return App.toast("還沒有標記可以匯出");
    const d = new Date();
    const name = `nightowl-marks-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.json`;
    const body = JSON.stringify({ app: "nightowl", version: 1, exported: d.toISOString(), marks: list }, null, 1);
    const file = new File([body], name, { type: "application/json" });
    // 手機上優先用分享（可以存到檔案、傳給家人）
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "夜梟標記備份" }); return; } catch (e) { if (e.name === "AbortError") return; }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // 把收到的標記（匯入檔案、分享連結）合併進本機
  // 同一個編號：留下最後看到時間較新的；編號不同但 50 公尺內同方向：當成同一點，只更新時間與次數
  const seenAt = (m) => m.lastSeen || m.time || "";
  function merge(incoming) {
    const list = App.loadMarks().slice();
    const byId = new Map(list.map((m, i) => [m.id, i]));
    let added = 0, updated = 0, same = 0;
    for (const m of incoming) {
      if (!m || !m.id || !Number.isFinite(m.lat) || !Number.isFinite(m.lng)) continue;
      if (byId.has(m.id)) {
        const i = byId.get(m.id);
        if (seenAt(m) > seenAt(list[i])) { list[i] = m; updated++; } else same++;
        continue;
      }
      const near = list.find((x) => App.distM(x.lat, x.lng, m.lat, m.lng) <= 50 &&
        (x.dir == null || m.dir == null || App.angDiff(x.dir, m.dir) <= 45));
      if (near) {
        if (seenAt(m) > seenAt(near)) {
          near.lastSeen = seenAt(m);
          if (m.type === "mobile") near.type = "mobile";
          updated++;
        } else same++;
        if (near.limit == null && m.limit != null) near.limit = m.limit;
        if (!near.note && m.note) near.note = m.note;
        continue;
      }
      list.push(m);
      byId.set(m.id, list.length - 1);
      added++;
    }
    App.saveMarks(list);
    App.reloadMarks(); // 重新從儲存讀一次，讓舊格式欄位補齊
    changed();
    return { added, updated, same };
  }

  async function importMarks(file) {
    try {
      const json = JSON.parse(await file.text());
      const incoming = Array.isArray(json) ? json : json.marks;
      if (!Array.isArray(incoming)) throw new Error("格式不對");
      const { added, updated } = merge(incoming);
      App.toast(`匯入完成：新增 ${added} 個${updated ? `、更新 ${updated} 個` : ""}`);
    } catch (e) {
      App.toast("檔案無法讀取，請確認是夜梟匯出的備份");
    }
  }
  const fileInput = $(".import-file");
  document.querySelectorAll(".do-export").forEach((b) => b.addEventListener("click", exportMarks));
  document.querySelectorAll(".do-import").forEach((b) => b.addEventListener("click", () => fileInput.click()));
  fileInput.addEventListener("change", () => {
    if (fileInput.files[0]) importMarks(fileInput.files[0]);
    fileInput.value = "";
  });

  // ---------------- 安全鎖：解鎖成乘客模式 ----------------
  document.querySelectorAll(".lock-passenger").forEach((b) => b.addEventListener("click", () => {
    App.settings.passenger = true;
    App.syncSwitch("passenger");
    document.body.classList.remove("is-locked");
    App.toast("乘客模式已打開");
  }));

  // ---------------- 地圖 ----------------
  let map = null;
  let markLayer = null;
  let meMarker = null;
  let leafletP = null;

  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    if (!leafletP) {
      leafletP = new Promise((resolve, reject) => {
        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = "vendor/leaflet/leaflet.css";
        document.head.appendChild(css);
        const js = document.createElement("script");
        js.src = "vendor/leaflet/leaflet.js";
        js.onload = resolve;
        js.onerror = () => { leafletP = null; reject(new Error("leaflet")); };
        document.head.appendChild(js);
      });
    }
    return leafletP;
  }

  function camPopup(c) {
    const tags = [c.flags & 1 ? "區間測速" : "", c.flags & 4 ? "科技執法" : "", c.flags & 2 ? "兼闖紅燈" : "", c.flags & 16 ? "學區" : ""].filter(Boolean).join("・");
    const limit = c.limit ? `速限 ${c.limit}・` : "";
    return `<div class="pop"><b>${esc(c.addr)}</b><span>${limit}${App.dirName(c.dir)}${tags ? `・${tags}` : ""}</span>${c.note ? `<span>取締：${esc(c.note)}</span>` : ""}<small>${c.flags & 8 ? "縣市警察局資料" : "警政署資料"}</small></div>`;
  }

  function buildMap() {
    const L = window.L;
    const pos = App.lastPosition();
    map = L.map($(".map-canvas"), { zoomControl: false, preferCanvas: true, attributionControl: true })
      .setView(pos ? [pos.lat, pos.lng] : [23.7, 120.95], pos ? 15 : 8);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      crossOrigin: true, // 用 CORS 抓，Service Worker 才能把看過的圖磚存起來（離線也看得到）
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    L.control.zoom({ position: "bottomright" }).addTo(map);

    // 官方測速點：琥珀色小點（canvas 畫，全台幾千個也不卡）
    const renderer = L.canvas({ padding: 0.3 });
    // 事故熱點：淡紅色圓圈（約 80 公尺），畫在測速點下面
    const hot = L.layerGroup().addTo(map);
    for (const h of Data.hots ? Data.hots() : []) {
      L.circle([h.lat, h.lng], { renderer, radius: 80, weight: 1, color: "#ff4b3a", fillColor: "#ff4b3a", fillOpacity: 0.18 })
        .bindPopup(() => `<div class="pop"><b>事故熱點</b><span>一年 ${h.n} 件${h.dead ? `（死亡 ${h.dead} 人）` : ""}${h.type ? `・多為${esc(h.type)}` : ""}</span><small>內政部警政署 傷亡道路交通事故資料</small></div>`)
        .addTo(hot);
    }
    const gov = L.layerGroup().addTo(map);
    for (const c of Data.all()) {
      const tech = c.flags & 4;
      L.circleMarker([c.lat, c.lng], {
        renderer, radius: tech ? 5 : 6, weight: 2,
        color: tech ? "#4fc3d9" : c.flags & 1 ? "#ffe08a" : "#ffb43a",
        fillColor: tech ? "#4fc3d9" : c.flags & 1 ? "#5a3c0e" : "#ffb43a",
        fillOpacity: 0.9,
      }).bindPopup(() => camPopup(c)).addTo(gov);
    }
    markLayer = L.layerGroup().addTo(map);

    // 點地圖空白處：在這裡新增
    map.on("click", (e) => {
      const html = `<div class="pop"><button type="button" class="set-btn pop-add">在這裡新增測速點</button></div>`;
      const p = L.popup().setLatLng(e.latlng).setContent(html).openOn(map);
      setTimeout(() => {
        p.getElement()?.querySelector(".pop-add")?.addEventListener("click", () => {
          map.closePopup();
          addAt(e.latlng.lat, e.latlng.lng);
        });
      });
    });
  }

  function markIcon(m) {
    const cls = `mk-pin mk-pin--${m.type}${m.confirmed ? "" : " is-pending"}${App.markActive(m) ? "" : " is-expired"}`;
    return window.L.divIcon({ className: "", html: `<span class="${cls}"></span>`, iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -14] });
  }

  function renderMarks() {
    const L = window.L;
    markLayer.clearLayers();
    for (const m of App.loadMarks()) {
      const mk = L.marker([m.lat, m.lng], { icon: markIcon(m), draggable: true, autoPan: true }).addTo(markLayer);
      mk.mkId = m.id;
      mk.bindPopup(() => `<div class="pop"><b>${nameOf(m)}</b>
        <span>${m.limit ? `速限 ${m.limit}・` : ""}${App.dirName(m.dir)}${m.confirmed ? "" : "・待確認"}</span>
        <small>按住拖曳可以修正位置</small>
        <button type="button" class="set-btn pop-edit" data-id="${esc(m.id)}">編輯</button></div>`);
      mk.on("popupopen", (e) => {
        e.popup.getElement()?.querySelector(".pop-edit")?.addEventListener("click", () => openEditor(m.id));
      });
      mk.on("dragend", () => {
        const { lat, lng } = mk.getLatLng();
        const list = App.loadMarks().slice();
        const i = list.findIndex((x) => x.id === m.id);
        if (i < 0) return;
        list[i] = { ...list[i], lat, lng };
        App.saveMarks(list);
        App.toast("位置已更新");
        changed();
      });
    }
  }

  function updateMe() {
    const pos = App.lastPosition();
    if (!pos) return;
    if (!meMarker) {
      meMarker = window.L.circleMarker([pos.lat, pos.lng], { radius: 8, color: "#fff", weight: 3, fillColor: "#3aa0ff", fillOpacity: 1 }).addTo(map);
    } else meMarker.setLatLng([pos.lat, pos.lng]);
  }

  function addAt(lat, lng) {
    const now = new Date().toISOString();
    const m = {
      id: Date.now().toString(36), type: "fixed", time: now, lastSeen: now, count: 1,
      speed: null, lat, lng, heading: null, dir: null, limit: null, note: "", confirmed: false, source: "map",
    };
    App.saveMarks(App.loadMarks().concat([m]));
    changed();
    openEditor(m.id);
  }

  async function openMap({ focus } = {}) {
    sheet.map.hidden = false;
    try {
      await loadLeaflet();
    } catch {
      sheet.map.hidden = true;
      return App.toast("地圖載入失敗，請確認網路");
    }
    if (!map) buildMap();
    map.invalidateSize();
    renderMarks();
    updateMe();
    if (focus) {
      const m = App.loadMarks().find((x) => x.id === focus);
      if (m) {
        map.setView([m.lat, m.lng], 18);
        markLayer.eachLayer((l) => { if (l.mkId === focus) l.openPopup(); });
      }
    }
  }
  $(".map-close").addEventListener("click", () => (sheet.map.hidden = true));
  $(".map-me").addEventListener("click", () => {
    const pos = App.lastPosition();
    if (!pos) return App.toast("還沒有 GPS 位置（要先「使用 GPS」開始行車）");
    updateMe();
    map?.setView([pos.lat, pos.lng], 16);
  });
  $(".map-add-here").addEventListener("click", () => {
    const pos = App.lastPosition();
    if (!pos) return App.toast("還沒有 GPS 位置，可以直接點地圖新增");
    addAt(pos.lat, pos.lng);
  });

  return { openList, openEditor, openMap, merge, refresh: changed, loadLeaflet };
})();
