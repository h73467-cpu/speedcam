// 夜梟 停車位置／找車
// - 記下停車位置：按按鈕記目前 GPS 位置；行車中停車 5 分鐘自動暫停時也會自動記下
// - 找車：地圖畫出「我 → 車」的直線＋箭頭＋距離；上方大箭頭依手機朝向（指南針）指出車在哪一邊
//   注意：是直線方向，不是沿著馬路的導航
// 對外：window.NightOwlPark = { save(pos, how), open(), get() }
window.NightOwlPark = (() => {
  const App = window.NightOwl;
  const KEY = "nightowl.parking.v1";
  const $ = (sel, root = document) => root.querySelector(sel);
  const sheet = $("#park");

  const get = () => {
    try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; }
  };
  // 記下之後又開過車（drove）→ 這筆已經過期：不再顯示「找車」，下次停車按 P 就是記新的
  const current = () => {
    const car = get();
    return car && !car.drove ? car : null;
  };
  const DRIVE_KMH = 15; // GPS 偶爾會飄，用 15 km/h 才算開車
  function checkDrove() {
    const car = get();
    const speed = App.state.speed;
    if (!car || car.drove || App.state.mode !== "gps" || speed == null || speed < DRIVE_KMH) return;
    car.drove = true;
    try { localStorage.setItem(KEY, JSON.stringify(car)); } catch { /* */ }
    refreshEntry();
  }
  function save(pos, how = "manual") {
    const p = { lat: pos.lat, lng: pos.lng, acc: pos.acc ?? null, time: new Date().toISOString(), how };
    try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* 存不下就算了 */ }
    refreshEntry();
    hud();
    return p;
  }
  function clear() {
    try { localStorage.removeItem(KEY); } catch { /* */ }
    refreshEntry();
    hud();
  }

  // ---------------- 數學 ----------------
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
  // 相對角度 → 白話：直走／右前方／向右轉／後方
  function turnText(rel) {
    const a = ((rel + 540) % 360) - 180; // -180..180，正 = 右
    const abs = Math.abs(a);
    const side = a > 0 ? "右" : "左";
    if (abs <= 20) return { big: "直走", small: "車在你正前方" };
    if (abs <= 60) return { big: `往${side}前方`, small: `稍微向${side}偏 ${Math.round(abs)}°` };
    if (abs <= 120) return { big: `向${side}轉`, small: `車在你的${side}手邊` };
    if (abs <= 160) return { big: `向${side}後轉`, small: `車在你的${side}後方` };
    return { big: "往回走", small: "車在你後面" };
  }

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
    window.addEventListener("deviceorientationabsolute", onOrient);
    window.addEventListener("deviceorientation", onOrient);
    orientOn = true;
    return true;
  }
  function stopCompass() {
    window.removeEventListener("deviceorientationabsolute", onOrient);
    window.removeEventListener("deviceorientation", onOrient);
    orientOn = false;
    compass = null;
  }

  // ---------------- 我的位置（找車時自己開 GPS） ----------------
  let watchId = null;
  let me = null; // { lat, lng, acc }
  let walk = { heading: null, anchor: null }; // 沒有指南針時：用走路方向
  function startGps() {
    if (!("geolocation" in navigator) || watchId != null) return;
    const last = App.lastPosition();
    if (last && !me) me = { ...last, acc: null };
    watchId = navigator.geolocation.watchPosition((pos) => {
      const c = pos.coords;
      me = { lat: c.latitude, lng: c.longitude, acc: c.accuracy };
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
    walk = { heading: null, anchor: null };
  }

  // ---------------- 畫面 ----------------
  let map = null;
  let carMk = null, meMk = null, line = null, arrowMk = null, distMk = null;
  let fitted = false;

  // 朝上的箭頭（不用「▲」字元：有些手機字型畫出來不是朝上）
  const ARROW_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 20 21 12 16.5 4 21Z"/></svg>';

  function setText(node, s) { if (node && node.textContent !== s) node.textContent = s; }

  function buildMap() {
    const L = window.L;
    map = L.map($(".park-canvas"), { zoomControl: false, attributionControl: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    map.on("dragstart zoomstart", () => (fitted = true)); // 使用者自己移動地圖後就不再自動縮放
  }

  function draw() {
    if (sheet.hidden) return;
    const car = current();
    if (!car) return;
    const L = window.L;
    // 上方指示
    const arrow = $(".park-arrow");
    if (!me) {
      setText($(".park-dist"), "--");
      setText($(".park-turn"), "等待 GPS 定位…");
      setText($(".park-hint"), "");
      arrow.classList.add("is-idle");
    } else {
      const d = distM(me, car);
      const b = bearing(me, car);
      setText($(".park-dist"), fmtDist(d));
      const fresh = compass != null && Date.now() - compassAt < 3000;
      const facing = fresh ? compass : walk.heading;
      if (d < Math.max(15, (me.acc || 0) * 0.8)) {
        setText($(".park-turn"), "車就在附近");
        setText($(".park-hint"), "GPS 有誤差，請看看四周");
        arrow.classList.add("is-idle");
      } else if (facing == null) {
        arrow.style.transform = `rotate(${b}deg)`; // 沒有朝向：箭頭以「北方朝上」畫
        arrow.classList.remove("is-idle");
        setText($(".park-turn"), `車在你的${compassName(b)}方`);
        setText($(".park-hint"), orientOn ? "拿著手機走幾步，就會知道要往左還是往右" : "按「指南針」，或拿著手機走幾步，就會知道要往左還是往右");
      } else {
        const rel = (b - facing + 360) % 360;
        arrow.style.transform = `rotate(${rel}deg)`;
        arrow.classList.remove("is-idle");
        const t = turnText(rel);
        setText($(".park-turn"), t.big);
        setText($(".park-hint"), `${t.small}・${fresh ? "依手機朝向" : "依走路方向"}`);
      }
    }
    setText($(".park-when"), `${car.how === "auto" ? "停車時自動記下" : "記下"}於 ${ago(car.time)}`);
    // 地圖
    if (!map || !L) return;
    const carLL = [car.lat, car.lng];
    if (!carMk) carMk = L.marker(carLL, { icon: L.divIcon({ className: "", html: '<span class="park-car">P</span>', iconSize: [36, 36], iconAnchor: [18, 18] }), zIndexOffset: 500 }).addTo(map);
    else carMk.setLatLng(carLL);
    if (!me) {
      if (!fitted) { map.setView(carLL, 17); }
      return;
    }
    const meLL = [me.lat, me.lng];
    if (!meMk) meMk = L.circleMarker(meLL, { radius: 9, color: "#fff", weight: 3, fillColor: "#3aa0ff", fillOpacity: 1 }).addTo(map);
    else meMk.setLatLng(meLL);
    if (!line) line = L.polyline([meLL, carLL], { color: "#ffb020", weight: 4, dashArray: "8 8" }).addTo(map);
    else line.setLatLngs([meLL, carLL]);
    // 箭頭放在線段 3/4 處、距離標在中間；方位角換成螢幕上的角度（地圖北方朝上）
    const b = bearing(me, car);
    const at = (t) => [me.lat + (car.lat - me.lat) * t, me.lng + (car.lng - me.lng) * t];
    const arrowHtml = `<span class="park-line-arrow" style="transform:rotate(${b}deg)">${ARROW_SVG}</span>`;
    if (!arrowMk) arrowMk = L.marker(at(0.75), { icon: L.divIcon({ className: "", html: arrowHtml, iconSize: [24, 24], iconAnchor: [12, 12] }), interactive: false }).addTo(map);
    else { arrowMk.setLatLng(at(0.75)); arrowMk.getElement()?.firstChild && (arrowMk.getElement().firstChild.style.transform = `rotate(${b}deg)`); }
    const label = `<span class="park-line-dist">${fmtDist(distM(me, car))}</span>`;
    if (!distMk) distMk = L.marker(at(0.5), { icon: L.divIcon({ className: "", html: label, iconSize: [90, 26], iconAnchor: [45, 30] }), interactive: false }).addTo(map);
    else { distMk.setLatLng(at(0.5)); distMk.setIcon(L.divIcon({ className: "", html: label, iconSize: [90, 26], iconAnchor: [45, 30] })); }
    if (!fitted) {
      map.invalidateSize();
      map.fitBounds(L.latLngBounds([meLL, carLL]), { padding: [60, 60], maxZoom: 18 });
      fitted = true;
    }
  }

  document.querySelector(".park-arrow").innerHTML = ARROW_SVG;

  async function open() {
    if (!current()) return App.toast("還沒有記下停車位置");
    sheet.hidden = false;
    fitted = false;
    setText($(".park-status"), "");
    startGps();
    startCompass(false);
    $(".park-compass").hidden = orientOn || !window.DeviceOrientationEvent;
    draw();
    try {
      await window.NightOwlMarks.loadLeaflet();
      if (!map) buildMap();
      map.invalidateSize();
      draw();
    } catch {
      setText($(".park-status"), "地圖載入失敗（沒有網路），上方箭頭仍可使用");
    }
  }
  function close() {
    sheet.hidden = true;
    stopGps();
    stopCompass();
  }

  // 記下目前位置（按鈕）
  function saveHere() {
    const done = (p) => {
      save(p, "manual");
      App.toast(`已記下停車位置${p.acc ? `（誤差約 ${Math.round(p.acc)} 公尺）` : ""}`);
      hud();
    };
    if (!("geolocation" in navigator)) return App.toast("這支手機不能定位");
    App.toast("定位中…", 8000);
    navigator.geolocation.getCurrentPosition(
      (pos) => done({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy }),
      () => {
        const last = App.lastPosition();
        if (last) done(last);
        else App.toast("抓不到 GPS，請到空曠處再試");
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 },
    );
  }

  // ---------------- 行車畫面的「P」按鈕 ----------------
  // 沒記過 → 記下停車位置；剛記下（還在車旁）→ 已記下；離開車子 40 公尺以上而且沒在開車 → 找車
  const NEAR_M = 40;
  function hudMode() {
    checkDrove();
    const car = current();
    if (!car) return { mode: "save", text: "記下停車位置" };
    const pos = App.lastPosition();
    const speed = App.state.speed;
    if (pos && speed != null && speed >= 10) return { mode: "save", text: "記下停車位置" }; // 開車中：下次停車再記
    const d = pos ? distM(pos, car) : null;
    if (d == null || d < NEAR_M) return { mode: "saved", text: `已記下 ✓ ${ago(car.time)}・再按更新` };
    return { mode: "find", text: `找車・${fmtDist(d)}` };
  }
  function hud() {
    const btn = $(".hud-park");
    if (!btn) return;
    const m = hudMode();
    btn.dataset.mode = m.mode;
    setText($(".hud-park-text"), m.text);
  }
  $(".hud-park").addEventListener("click", () => {
    const m = hudMode();
    if (m.mode === "find") return open();
    const pos = App.lastPosition();
    // GPS 剛更新過（30 秒內）就直接用，下車時不用等定位
    if (pos && Date.now() - (pos.at || 0) < 30000) {
      save(pos, "manual");
      App.toast("已記下停車位置，回來時按「P 找車」");
      App.speak?.("已記下停車位置");
      hud();
    } else saveHere();
  });

  // 開始畫面、設定頁的入口
  function refreshEntry() {
    const car = current();
    document.querySelectorAll(".park-find").forEach((b) => (b.hidden = !car));
    const old = get();
    setText($(".set-park-sum"), car ? `${car.how === "auto" ? "停車時自動記下" : "記下"}於 ${ago(car.time)}`
      : old ? "上次記的位置之後開過車，已過期" : "還沒有記下");
    const s = $(".start-park small");
    if (s && car) setText(s, `${ago(car.time)}記下的停車位置`);
  }

  $(".park-close").addEventListener("click", close);
  $(".park-compass").addEventListener("click", async () => {
    if (await startCompass(true)) {
      $(".park-compass").hidden = true;
      draw();
    } else App.toast("這支手機的瀏覽器不提供指南針，請拿著手機走幾步");
  });
  $(".park-clear").addEventListener("click", () => {
    if (!confirm("找到車了？要清除停車位置嗎？")) return;
    clear();
    close();
    App.toast("已清除停車位置");
  });
  document.querySelectorAll(".park-find").forEach((b) => b.addEventListener("click", open));
  document.querySelectorAll(".park-save").forEach((b) => b.addEventListener("click", saveHere));
  refreshEntry();
  hud();
  setInterval(() => { if (!sheet.hidden) draw(); else refreshEntry(); }, 30000);

  return { save, open, get: current, hud };
})();
