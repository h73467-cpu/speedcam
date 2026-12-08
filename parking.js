// 夜梟 記住這裡／回到記住的位置
// - 記住這裡（行車畫面圖釘按鈕、開始畫面、設定頁）：不管車速，按了就覆蓋目前位置；
//   被蓋掉的那筆留成「上一次」，按完 8 秒內可以復原，之後也能在設定頁換回來
// - 每筆可以加備註、一張照片（縮小後存在手機）
// - 回到這裡：先看地圖確認位置，按「開始導引」才開導引畫面
//   導引是直線方向＋距離＋高度差，不是沿著馬路／步道的路線；不受行車安全鎖限制
// 對外：window.NightOwlPark = { hud, get }
window.NightOwlPark = (() => {
  const App = window.NightOwl;
  const KEY = "nightowl.parking.v1"; // 目前的位置（沿用舊的 key，升級後原本記的位置還在）
  const PREV_KEY = "nightowl.parking.prev"; // 上一次（被覆蓋掉的那筆）
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);
  const guide = $("#park");
  const spotSheet = $("#spot");
  const bar = $("#spotbar");

  // ---------------- 儲存 ----------------
  const keyOf = (which) => (which === "prev" ? PREV_KEY : KEY);
  function get(which = "cur") {
    try {
      const v = JSON.parse(localStorage.getItem(keyOf(which)) || "null");
      return v && Number.isFinite(v.lat) && Number.isFinite(v.lng) ? v : null;
    } catch { return null; }
  }
  function store(which, spot) {
    try {
      if (spot) localStorage.setItem(keyOf(which), JSON.stringify(spot));
      else localStorage.removeItem(keyOf(which));
      return true;
    } catch { return false; } // 手機空間不足
  }
  function update(which, patch) {
    const s = get(which);
    if (!s) return false;
    return store(which, { ...s, ...patch });
  }

  let undo = null; // 剛按完「記住這裡」時，覆蓋前的狀態 { cur, prev }

  function remember(pos, warn) {
    const old = get("cur");
    const oldPrev = get("prev");
    const spot = {
      lat: pos.lat, lng: pos.lng,
      acc: Number.isFinite(pos.acc) ? pos.acc : null,
      alt: Number.isFinite(pos.alt) ? pos.alt : null,
      time: new Date().toISOString(),
      note: "", photo: null,
    };
    // 先寫上一次、再寫目前：中途空間不足時，原本的位置至少還在「上一次」
    store("prev", null);
    if (old) store("prev", old);
    if (!store("cur", spot)) {
      store("prev", oldPrev);
      store("cur", old);
      return App.toast("存不下，手機空間不足");
    }
    undo = { cur: old, prev: oldPrev };
    App.hideToast?.();
    if (!warn && spot.acc > 50) warn = `GPS 誤差約 ${Math.round(spot.acc)} 公尺，位置可能不準`;
    showBar(warn ? `已記住這裡・${warn}` : `已記住這裡${spot.acc ? `（誤差約 ${Math.round(spot.acc)} 公尺）` : ""}`);
    App.speak?.("已記住這裡");
    refresh();
  }

  function doUndo() {
    if (!undo) return;
    const u = undo;
    undo = null;
    store("cur", null);
    store("prev", null);
    if (u.cur) store("cur", u.cur);
    if (u.prev) store("prev", u.prev);
    hideBar();
    refresh();
    App.toast(u.cur ? "已換回原本的位置" : "已取消");
  }

  function swap() {
    const c = get("cur"), p = get("prev");
    if (!p) return;
    store("cur", null);
    store("prev", null);
    store("cur", p);
    if (c) store("prev", c);
    refresh();
    App.toast("已換回上一次的位置");
  }

  // ---------------- 記住目前位置 ----------------
  const fromPos = (pos) => ({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, alt: pos.coords.altitude });
  let locating = false;
  function rememberHere() {
    if (locating) return;
    const last = App.lastPosition();
    // 停著時 30 秒內的定位就能用（下車不用等）；移動中只用 3 秒內的，不然記到的是幾百公尺前
    const moving = (App.state.speed ?? 0) >= 3;
    const fresh = moving ? 3000 : 30000;
    if (last && Date.now() - (last.at || 0) < fresh) return remember(last);
    if (!("geolocation" in navigator)) return App.toast("這支手機不能定位");
    locating = true;
    App.toast("定位中…", 16000);
    navigator.geolocation.getCurrentPosition(
      (pos) => { locating = false; remember(fromPos(pos)); },
      (err) => {
        locating = false;
        if (err.code === 1) return App.toast("沒有定位權限，請到手機設定允許夜梟使用位置");
        // 地下室、室內抓不到：用最後一次的位置（通常是入口），並告知
        if (last) remember(last, `抓不到 GPS，用的是 ${ago(new Date(last.at).toISOString())}的位置`);
        else App.toast("抓不到 GPS，請到空曠處再試");
      },
      { enableHighAccuracy: true, maximumAge: moving ? 0 : 10000, timeout: 15000 },
    );
  }

  // ---------------- 按完的復原列 ----------------
  let barTimer;
  function showBar(text) {
    setText($(".spotbar-text"), text);
    bar.hidden = false;
    clearTimeout(barTimer);
    barTimer = setTimeout(hideBar, 8000);
  }
  function hideBar() {
    bar.hidden = true;
    clearTimeout(barTimer);
    undo = null;
  }

  // ---------------- 數學／文字 ----------------
  const rad = (d) => (d * Math.PI) / 180;
  function bearing(a, b) {
    const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
    const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }
  const distM = (a, b) => App.distM(a.lat, a.lng, b.lat, b.lng);
  const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} 公里` : `${Math.round(m)} 公尺`);
  const COMPASS = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];
  const compassName = (deg) => COMPASS[Math.round(deg / 45) % 8];
  function ago(iso) {
    const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (min < 1) return "剛剛";
    if (min < 60) return `${min} 分鐘前`;
    if (min < 60 * 24) return `${Math.floor(min / 60)} 小時前`;
    return `${Math.floor(min / 1440)} 天前`;
  }
  function when(iso) {
    const d = new Date(iso);
    const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    return `${d.getMonth() + 1}/${d.getDate()} ${hm}（${ago(iso)}）`;
  }
  // 經緯度：小數 6 位（約 0.1 公尺）；分享時附 Google 地圖連結，LINE 朋友點了就能看位置、開導航
  const fmtLL = (p) => `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;
  const mapUrl = (p) => `https://www.google.com/maps/search/?api=1&query=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  async function copyText(text, msg) {
    try { await navigator.clipboard.writeText(text); App.toast(msg); }
    catch { prompt("請長按複製：", text); }
  }
  const placeText = (p, label) => `${label}
${fmtLL(p)}
${mapUrl(p)}`;
  // 直接傳到 LINE（LINE 官方的分享網址）
  // - 手機：line.me/R/share 會打開 LINE App 選朋友
  // - 電腦：line.me/R/share 只會轉到 LINE 首頁，要改用網頁分享頁（第一次要在瀏覽器登入 LINE）
  const isPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  function lineShare(p, label) {
    const url = isPhone()
      ? `https://line.me/R/share?text=${encodeURIComponent(placeText(p, label))}`
      : `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(mapUrl(p))}&text=${encodeURIComponent(`${label}
${fmtLL(p)}`)}`;
    window.open(url, "_blank", "noopener");
  }
  async function sharePlace(p, label) {
    const text = placeText(p, label);
    if (navigator.share) {
      try { await navigator.share({ title: label, text }); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    copyText(text, "已複製位置，可以貼到 LINE");
  }
  const summary = (s) => `${s.note ? `${s.note}・` : ""}${ago(s.time)}記住${s.photo ? "・有照片" : ""}`;
  // 相對角度 → 白話：直走／右前方／向右轉／後方
  function turnText(rel) {
    const a = ((rel + 540) % 360) - 180; // -180..180，正 = 右
    const abs = Math.abs(a);
    const side = a > 0 ? "右" : "左";
    if (abs <= 20) return { big: "直走", small: "就在你正前方" };
    if (abs <= 60) return { big: `往${side}前方`, small: `稍微向${side}偏 ${Math.round(abs)}°` };
    if (abs <= 120) return { big: `向${side}轉`, small: `在你的${side}手邊` };
    if (abs <= 160) return { big: `向${side}後轉`, small: `在你的${side}後方` };
    return { big: "往回走", small: "在你後面" };
  }
  function setText(node, s) { if (node && node.textContent !== s) node.textContent = s; }

  // 圖示（不用 emoji／特殊字元：各家手機字型畫出來不一樣）
  const PIN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M12 1.5a7.5 7.5 0 0 0-7.5 7.5c0 5.6 7.5 13.5 7.5 13.5s7.5-7.9 7.5-13.5A7.5 7.5 0 0 0 12 1.5Zm0 10.3a2.8 2.8 0 1 1 0-5.6 2.8 2.8 0 0 1 0 5.6Z"/></svg>';
  const ARROW_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 20 21 12 16.5 4 21Z"/></svg>';
  $$(".pin-ico").forEach((n) => (n.innerHTML = PIN_SVG));
  $(".park-arrow").innerHTML = ARROW_SVG;
  const pinIcon = () => window.L.divIcon({ className: "", html: `<span class="spot-pin">${PIN_SVG}</span>`, iconSize: [40, 40], iconAnchor: [20, 38] });

  // 地圖：看過的圖磚由 Service Worker 存起來（sw.js），沒網路時看過的區域還有街道
  // 圖磚載不到時在 status 顯示提示；地圖程式本身存在手機裡，所以不會走到 loadLeaflet 的失敗
  const TILE_MSG = "沒有網路，地圖底圖載不出來（看過的區域才有）；箭頭和距離照常可用";
  function buildMap(canvas, statusEl) {
    const L = window.L;
    const m = L.map(canvas, { zoomControl: false, attributionControl: true });
    let errs = 0;
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      crossOrigin: true, // 用 CORS 抓，Service Worker 才能存起來
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    })
      .on("loading", () => (errs = 0))
      .on("tileerror", () => { errs++; setText(statusEl, TILE_MSG); })
      .on("load", () => { if (!errs && statusEl.textContent === TILE_MSG) setText(statusEl, ""); })
      .addTo(m);
    L.control.zoom({ position: "bottomright" }).addTo(m);
    return m;
  }

  // ---------------- 確認頁：看地圖、備註、照片 ----------------
  let viewing = "cur";
  let spotMap = null, spotMk = null, spotCircle = null, spotMe = null;

  async function openSpot(which = "cur") {
    if (!get(which)) return App.toast("還沒有記住任何位置");
    viewing = which;
    hideBar();
    spotSheet.hidden = false;
    setText($(".spot-status"), "");
    fillSpot();
    try {
      await window.NightOwlMarks.loadLeaflet();
      if (spotSheet.hidden) return;
      $(".spot-canvas").hidden = false;
      if (!spotMap) spotMap = buildMap($(".spot-canvas"), $(".spot-status"));
      spotMap.invalidateSize();
      drawSpotMap();
    } catch {
      $(".spot-canvas").hidden = true;
      setText($(".spot-status"), "地圖載入失敗（沒有網路）。仍然可以開始導引，GPS 不需要網路。");
    }
  }

  function fillSpot() {
    const s = get(viewing);
    if (!s) return;
    setText($(".spot-title"), viewing === "prev" ? "上一次記住的位置" : "記住的位置");
    const meta = [`${when(s.time)}記住`];
    if (s.acc) meta.push(`GPS 誤差約 ${Math.round(s.acc)} 公尺`);
    if (Number.isFinite(s.alt)) meta.push(`海拔約 ${Math.round(s.alt)} 公尺`);
    setText($(".spot-meta"), meta.join("・"));
    setText($(".spot-coord"), fmtLL(s));
    const warn = $(".spot-warn");
    warn.hidden = !(s.acc > 50);
    if (s.acc > 50) setText(warn, `GPS 誤差較大（約 ${Math.round(s.acc)} 公尺），實際位置可能在地圖圓圈內的任何地方。`);
    const note = $(".spot-note");
    if (document.activeElement !== note) note.value = s.note || "";
    const img = $(".spot-photo");
    img.hidden = !s.photo;
    if (s.photo && img.getAttribute("src") !== s.photo) img.src = s.photo;
    if (!s.photo) img.removeAttribute("src");
    setText($(".spot-shoot"), s.photo ? "重拍" : "拍照");
    $(".spot-unphoto").hidden = !s.photo;
    $(".spot-make-cur").hidden = viewing !== "prev";
  }

  function drawSpotMap() {
    const s = get(viewing);
    const L = window.L;
    if (!s || !spotMap || !L) return;
    const ll = [s.lat, s.lng];
    if (!spotMk) spotMk = L.marker(ll, { icon: pinIcon(), zIndexOffset: 500 }).addTo(spotMap);
    else spotMk.setLatLng(ll);
    if (spotCircle) { spotCircle.remove(); spotCircle = null; }
    if (s.acc) spotCircle = L.circle(ll, { radius: s.acc, color: "#ffb020", weight: 1, fillColor: "#ffb020", fillOpacity: 0.12, interactive: false }).addTo(spotMap);
    const me = App.lastPosition();
    if (spotMe) { spotMe.remove(); spotMe = null; }
    if (me && distM(me, s) < 20000) {
      spotMe = L.circleMarker([me.lat, me.lng], { radius: 8, color: "#fff", weight: 3, fillColor: "#3aa0ff", fillOpacity: 1 }).addTo(spotMap);
      spotMap.fitBounds(L.latLngBounds([ll, [me.lat, me.lng]]), { padding: [50, 50], maxZoom: 17 });
    } else {
      spotMap.setView(ll, 17);
    }
  }

  // 照片：縮到長邊 1000 像素的 JPEG（約 100～200 KB），存得進手機的 localStorage
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = url;
      });
      const k = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.6);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const photoInput = $(".spot-photo-file");
  photoInput.addEventListener("change", async () => {
    const file = photoInput.files && photoInput.files[0];
    photoInput.value = "";
    if (!file) return;
    try {
      const photo = await shrink(file);
      if (!update(viewing, { photo })) return App.toast("照片存不下，手機空間不足");
      fillSpot();
      refresh();
    } catch {
      App.toast("這張照片讀不出來，請再拍一次");
    }
  });

  let noteTimer;
  $(".spot-note").addEventListener("input", (e) => {
    clearTimeout(noteTimer);
    const which = viewing;
    const v = e.target.value.trim().slice(0, 40);
    noteTimer = setTimeout(() => { update(which, { note: v }); refresh(); }, 300);
  });
  $(".spot-shoot").addEventListener("click", () => photoInput.click());
  $(".spot-copy").addEventListener("click", () => { const s = get(viewing); if (s) copyText(fmtLL(s), "已複製經緯度"); });
  const spotLabel = (s) => (s.note ? `我記住的位置：${s.note}` : "我記住的位置");
  $(".spot-share").addEventListener("click", () => { const s = get(viewing); if (s) sharePlace(s, spotLabel(s)); });
  $(".spot-line").addEventListener("click", () => { const s = get(viewing); if (s) lineShare(s, spotLabel(s)); });
  $(".spot-unphoto").addEventListener("click", () => {
    if (!confirm("要刪除這張照片嗎？")) return;
    update(viewing, { photo: null });
    fillSpot();
    refresh();
  });
  $(".spot-make-cur").addEventListener("click", () => {
    swap();
    viewing = "cur";
    fillSpot();
    drawSpotMap();
  });
  $(".spot-close").addEventListener("click", () => {
    $(".spot-note").blur();
    spotSheet.hidden = true;
  });
  $(".spot-go").addEventListener("click", () => {
    // iPhone 的指南針權限要在使用者按下的當下問：這一下剛好用來問
    startCompass(true);
    clearTimeout(noteTimer);
    update(viewing, { note: $(".spot-note").value.trim().slice(0, 40) });
    spotSheet.hidden = true;
    openGuide(viewing);
  });

  // 看大張照片
  const viewer = $("#photoview");
  function showPhoto(src) {
    if (!src) return;
    $("img", viewer).src = src;
    viewer.hidden = false;
  }
  viewer.addEventListener("click", () => (viewer.hidden = true));
  $(".spot-photo").addEventListener("click", (e) => showPhoto(e.target.src));
  $(".park-photo").addEventListener("click", (e) => showPhoto(e.target.src));

  // ---------------- 手機朝向（指南針） ----------------
  let compass = null; // 0..360，手機上緣朝向的方位
  let compassAt = 0;
  let orientOn = false;
  function onOrient(e) {
    let h = null;
    if (Number.isFinite(e.webkitCompassHeading)) h = e.webkitCompassHeading; // iPhone
    else if (e.absolute && Number.isFinite(e.alpha)) h = 360 - e.alpha; // Android
    if (h == null) return;
    const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    compass = (h + so + 360) % 360;
    compassAt = Date.now();
    draw();
  }
  async function startCompass(fromTap) {
    if (orientOn) return true;
    const DOE = window.DeviceOrientationEvent;
    if (!DOE) return false;
    if (typeof DOE.requestPermission === "function") { // iPhone 要使用者按一下才能問
      if (!fromTap) return false;
      try {
        if ((await DOE.requestPermission()) !== "granted") return false;
      } catch { return false; }
    }
    if (orientOn) return true;
    window.addEventListener("deviceorientationabsolute", onOrient);
    window.addEventListener("deviceorientation", onOrient);
    orientOn = true;
    if (!guide.hidden) { $(".park-compass").hidden = true; draw(); }
    return true;
  }
  function stopCompass() {
    window.removeEventListener("deviceorientationabsolute", onOrient);
    window.removeEventListener("deviceorientation", onOrient);
    orientOn = false;
    compass = null;
  }

  // ---------------- 導引：我的位置（自己開 GPS） ----------------
  let watchId = null;
  let me = null; // { lat, lng, acc, alt }
  let walk = { heading: null, anchor: null }; // 沒有指南針時：用走路方向
  function startGps() {
    if (!("geolocation" in navigator) || watchId != null) return;
    const last = App.lastPosition();
    if (last && !me) me = { ...last, acc: null };
    watchId = navigator.geolocation.watchPosition((pos) => {
      const c = pos.coords;
      me = { lat: c.latitude, lng: c.longitude, acc: c.accuracy, alt: c.altitude };
      if ($(".park-status").textContent !== TILE_MSG) setText($(".park-status"), ""); // 只清 GPS 的錯誤訊息
      if (Number.isFinite(c.heading) && c.heading >= 0 && (c.speed ?? 0) > 0.8) walk.heading = c.heading;
      else if (!walk.anchor) walk.anchor = me;
      else if (distM(walk.anchor, me) >= 8 && c.accuracy < 30) {
        walk.heading = bearing(walk.anchor, me);
        walk.anchor = me;
      }
      draw();
    }, (err) => {
      setText($(".park-status"), err.code === 1 ? "沒有定位權限，請到手機設定允許夜梟使用位置" : "暫時抓不到 GPS，請到空曠處");
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }
  function stopGps() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    me = null;
    walk = { heading: null, anchor: null };
  }

  // ---------------- 導引畫面 ----------------
  let target = "cur";
  let map = null;
  let carMk = null, meMk = null, line = null, arrowMk = null, distMk = null;
  let fitted = false;

  function draw() {
    if (guide.hidden) return;
    const spot = sim ? sim.spot : get(target);
    if (!spot) return;
    const L = window.L;
    const arrow = $(".park-arrow");
    if (!me) {
      setText($(".park-dist"), "--");
      setText($(".park-turn"), "等待 GPS 定位…");
      setText($(".park-hint"), "");
      setText($(".park-alt"), "");
      arrow.classList.add("is-idle");
    } else {
      const d = distM(me, spot);
      const b = bearing(me, spot);
      setText($(".park-dist"), fmtDist(d));
      const fresh = compass != null && Date.now() - compassAt < 3000;
      const facing = fresh ? compass : walk.heading;
      if (d < Math.max(15, (me.acc || 0) * 0.8)) {
        setText($(".park-turn"), "就在附近");
        setText($(".park-hint"), "GPS 有誤差，請看看四周");
        arrow.classList.add("is-idle");
      } else if (facing == null) {
        arrow.style.transform = `rotate(${b}deg)`; // 沒有朝向：箭頭以「北方朝上」畫
        arrow.classList.remove("is-idle");
        setText($(".park-turn"), `在你的${compassName(b)}方`);
        setText($(".park-hint"), orientOn ? "拿著手機走幾步，就會知道要往左還是往右" : "按「指南針」，或拿著手機走幾步，就會知道要往左還是往右");
      } else {
        const rel = (b - facing + 360) % 360;
        arrow.style.transform = `rotate(${rel}deg)`;
        arrow.classList.remove("is-idle");
        const t = turnText(rel);
        setText($(".park-turn"), t.big);
        setText($(".park-hint"), `${t.small}・${sim ? "模擬：依手機朝向" : fresh ? "依手機朝向" : "依走路方向"}`);
      }
      // 高度差（登山用）：GPS 高度誤差約 10～20 公尺，差太少就不講
      const dh = Number.isFinite(spot.alt) && Number.isFinite(me.alt) ? spot.alt - me.alt : null;
      setText($(".park-alt"), dh == null || Math.abs(dh) < 20 ? "" : `目的地比你${dh > 0 ? "高" : "低"}約 ${Math.round(Math.abs(dh))} 公尺`);
    }
    setText($(".park-when"), `${ago(spot.time)}記住`);
    if (!map || !L) return;
    const spotLL = [spot.lat, spot.lng];
    if (!carMk) carMk = L.marker(spotLL, { icon: pinIcon(), zIndexOffset: 500 }).addTo(map);
    else carMk.setLatLng(spotLL);
    if (!me) {
      if (!fitted) map.setView(spotLL, 17);
      return;
    }
    const meLL = [me.lat, me.lng];
    if (!meMk) meMk = L.circleMarker(meLL, { radius: 9, color: "#fff", weight: 3, fillColor: "#3aa0ff", fillOpacity: 1 }).addTo(map);
    else meMk.setLatLng(meLL);
    if (!line) line = L.polyline([meLL, spotLL], { color: "#ffb020", weight: 4, dashArray: "8 8" }).addTo(map);
    else line.setLatLngs([meLL, spotLL]);
    // 箭頭放在線段 3/4 處、距離標在中間；方位角換成螢幕上的角度（地圖北方朝上）
    const b = bearing(me, spot);
    const at = (t) => [me.lat + (spot.lat - me.lat) * t, me.lng + (spot.lng - me.lng) * t];
    const arrowHtml = `<span class="park-line-arrow" style="transform:rotate(${b}deg)">${ARROW_SVG}</span>`;
    if (!arrowMk) arrowMk = L.marker(at(0.75), { icon: L.divIcon({ className: "", html: arrowHtml, iconSize: [24, 24], iconAnchor: [12, 12] }), interactive: false }).addTo(map);
    else { arrowMk.setLatLng(at(0.75)); arrowMk.getElement()?.firstChild && (arrowMk.getElement().firstChild.style.transform = `rotate(${b}deg)`); }
    const label = `<span class="park-line-dist">${fmtDist(distM(me, spot))}</span>`;
    if (!distMk) distMk = L.marker(at(0.5), { icon: L.divIcon({ className: "", html: label, iconSize: [90, 26], iconAnchor: [45, 30] }), interactive: false }).addTo(map);
    else { distMk.setLatLng(at(0.5)); distMk.setIcon(L.divIcon({ className: "", html: label, iconSize: [90, 26], iconAnchor: [45, 30] })); }
    if (!fitted) {
      map.invalidateSize();
      map.fitBounds(L.latLngBounds([meLL, spotLL]), { padding: [60, 60], maxZoom: 18 });
      fitted = true;
    }
  }

  async function openGuide(which = "cur", simulate = false) {
    const spot = simulate ? sim.spot : get(which);
    if (!spot) return App.toast("還沒有記住任何位置");
    target = which;
    guide.hidden = false;
    fitted = false;
    setText($(".park-title"), simulate ? "模擬導引" : which === "prev" ? "回到上一次的位置" : "回到記住的位置");
    setText($(".park-note"), spot.note ? `回到：${spot.note}` : "");
    const img = $(".park-photo");
    img.hidden = !spot.photo;
    if (spot.photo) img.src = spot.photo;
    else img.removeAttribute("src");
    $(".park-extra").hidden = !spot.note && !spot.photo;
    setText($(".park-status"), "");
    if (simulate) {
      $(".park-compass").hidden = true;
      runSim();
    } else {
      startGps();
      startCompass(false);
      $(".park-compass").hidden = orientOn || !window.DeviceOrientationEvent;
    }
    draw();
    try {
      await window.NightOwlMarks.loadLeaflet();
      if (guide.hidden) return;
      $(".park-canvas").hidden = false;
      if (!map) {
        map = buildMap($(".park-canvas"), $(".park-status"));
        map.on("dragstart zoomstart", () => (fitted = true)); // 使用者自己移動地圖後就不再自動縮放
      }
      map.invalidateSize();
      draw();
    } catch {
      $(".park-canvas").hidden = true;
      setText($(".park-status"), "地圖載入失敗（沒有網路），上方箭頭和距離仍可使用");
    }
  }
  function closeGuide() {
    guide.hidden = true;
    stopSim();
    stopGps();
    stopCompass();
  }

  // ---------------- 模擬導引：假的目標＋假的人自己走，看箭頭怎麼指 ----------------
  // 劇本：從台中中央公園走回林酒店（約 3.7 公里，直線東南方）
  //   先背對飯店站著 → 原地轉身 → 邊走邊晃 → 走到三成多遇到「路不通」往右繞 5 秒 → 回頭朝飯店走 → 抵達
  // 手機朝向用模擬的指南針；走路大幅加速，約 1 分鐘跑完；不會動到你記住的位置
  // 座標取自 OpenStreetMap：臺中中央公園（園區中心標示點）、林酒店（西屯區朝富路 99 號）
  let sim = null;
  const SIM_FROM = { lat: 24.1960825, lng: 120.650438 }; // 臺中中央公園
  const SIM_TO = { lat: 24.1650388, lng: 120.6373453 }; // 林酒店
  const SIM_SECONDS = 50, SIM_TICK = 250;
  function move(p, deg, m) {
    const dLat = (m * Math.cos(rad(deg))) / 111320;
    const dLng = (m * Math.sin(rad(deg))) / (111320 * Math.cos(rad(p.lat)));
    return { lat: p.lat + dLat, lng: p.lng + dLng };
  }
  function startSim() {
    const start = { ...SIM_FROM };
    const spot = { ...SIM_TO, acc: 8, alt: null, time: new Date().toISOString(), note: "林酒店（從台中中央公園走回去）", photo: null };
    const total = distM(start, spot);
    sim = { spot, pos: start, heading: (bearing(start, spot) + 180) % 360, t: 0, total, speed: total / SIM_SECONDS, detourAt: 0, timer: null, done: 0 };
    openGuide("cur", true);
  }
  function runSim() {
    clearInterval(sim.timer);
    sim.timer = setInterval(stepSim, SIM_TICK);
    stepSim();
  }
  function stepSim() {
    if (!sim) return;
    const dt = SIM_TICK / 1000;
    sim.t += dt;
    const toSpot = bearing(sim.pos, sim.spot);
    const d = distM(sim.pos, sim.spot);
    let want = sim.heading, walking = false;
    if (sim.t < 3) { /* 背對目標站著 */ }
    else if (sim.t < 7) want = toSpot; // 原地轉身
    else if (d > 15) {
      walking = true;
      if (!sim.detourAt && 1 - d / sim.total >= 0.35) sim.detourAt = sim.t;
      const detour = sim.detourAt && sim.t - sim.detourAt < 5; // 路不通，往右繞
      want = toSpot + (detour ? 75 : 25 * Math.sin(sim.t / 1.5));
    }
    // 轉身速度每秒最多 60°
    const diff = ((want - sim.heading + 540) % 360) - 180;
    sim.heading = (sim.heading + Math.max(-60 * dt, Math.min(60 * dt, diff)) + 360) % 360;
    if (walking) {
      sim.pos = move(sim.pos, sim.heading, Math.min(d, sim.speed * dt));
    }
    me = { ...sim.pos, acc: 6, alt: null };
    compass = sim.heading;
    compassAt = Date.now();
    if (!walking && sim.t >= 7 && d <= 15) {
      sim.done += dt;
      if (sim.done >= 3) {
        clearInterval(sim.timer);
        setText($(".park-status"), "");
        App.toast("模擬結束：按「返回」離開，到設定再按「模擬導引」可以重看");
      }
    }
    draw();
  }
  function stopSim() {
    if (sim) clearInterval(sim.timer);
    if (sim) { me = null; compass = null; }
    sim = null;
  }

  // ---------------- 設定頁：目前所在位置的經緯度 ----------------
  let here = null; // { lat, lng, acc, at }
  function showHere(p) {
    here = p;
    setText($(".here-coord"), `${fmtLL(p)}${p.acc ? `（誤差約 ${Math.round(p.acc)} 公尺）` : ""}`);
    $(".here-share").hidden = false;
    $(".here-line").hidden = false;
  }
  $(".here-locate").addEventListener("click", () => {
    if (!("geolocation" in navigator)) return App.toast("這支手機不能定位");
    const btn = $(".here-locate");
    btn.disabled = true;
    setText(btn, "定位中…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        btn.disabled = false;
        setText(btn, "重新定位");
        showHere({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, at: pos.timestamp });
      },
      (err) => {
        btn.disabled = false;
        setText(btn, "定位");
        App.toast(err.code === 1 ? "沒有定位權限，請到手機設定允許夜梟使用位置" : "抓不到 GPS，請到空曠處再試");
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
  });
  $(".here-coord").addEventListener("click", () => { if (here) copyText(fmtLL(here), "已複製經緯度"); });
  $(".here-share").addEventListener("click", () => { if (here) sharePlace(here, "我現在的位置"); });
  $(".here-line").addEventListener("click", () => { if (here) lineShare(here, "我現在的位置"); });

  // ---------------- 行車畫面按鈕、開始畫面、設定頁 ----------------
  function hud() {
    const cur = get("cur");
    setText($(".hud-park-sub"), cur ? `已記住：${ago(cur.time)}` : "");
  }
  function refresh() {
    const cur = get("cur"), prev = get("prev");
    setText($(".spot-sum-cur"), cur ? summary(cur) : "還沒有記住任何位置");
    setText($(".spot-sum-prev"), prev ? summary(prev) : "");
    $(".spot-row-prev").hidden = !prev;
    $$(".spot-open[data-which='cur']").forEach((b) => (b.hidden = !cur));
    setText($(".start-back-sum"), cur ? summary(cur) : "");
    const last = App.lastPosition(); // 行車中有 GPS 就順便顯示
    if (last && (!here || (last.at || 0) > (here.at || 0))) showHere(last);
    if (!spotSheet.hidden) fillSpot();
    hud();
  }

  $(".hud-park").addEventListener("click", rememberHere);
  $$(".spot-save").forEach((b) => b.addEventListener("click", rememberHere));
  $$(".spot-open").forEach((b) => b.addEventListener("click", () => openSpot(b.dataset.which || "cur")));
  $$(".spot-swap").forEach((b) => b.addEventListener("click", swap));
  $(".spotbar-undo").addEventListener("click", doUndo);
  $(".spotbar-edit").addEventListener("click", () => openSpot("cur"));
  $(".park-close").addEventListener("click", closeGuide);
  $$(".spot-sim").forEach((b) => b.addEventListener("click", () => { stopSim(); startSim(); }));
  $(".park-compass").addEventListener("click", async () => {
    if (!(await startCompass(true))) App.toast("這支手機的瀏覽器不提供指南針，請拿著手機走幾步");
  });

  refresh();
  setInterval(() => { refresh(); draw(); }, 30000);

  return { hud, get: () => get("cur") };
})();
