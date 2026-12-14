// 夜梟 記住這裡／回到記住的位置
// - 記住這裡（行車畫面圖釘按鈕、開始畫面、設定頁）：不管車速，按了就覆蓋目前位置；
//   被蓋掉的那筆留成「上一次」，按完 8 秒內可以復原，之後也能在設定頁換回來
// - 每筆可以加備註、一張照片（縮小後存在手機）
// - 回到這裡：先用全黑大字顯示目的地（有名字顯示名字，沒有就顯示記住的時間），按「確認」才開導引
//   導引可以和行車畫面各佔一半，或全螢幕（走路時自動）：一條線從「目前位置」連到目的地，跟著行進方向轉，越近線越短
//   是直線方向＋距離＋高度差，不是沿著馬路／步道的路線；不受行車安全鎖限制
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
    if (old && old.timerEnd) pushCancel(); // 計時跟著舊位置走：記了新位置就取消（復原時重排）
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
    if (u.cur && u.cur.timerEnd > Date.now()) pushSchedule(u.cur.timerEnd, timerName(u.cur)).then((why) => update("cur", { pushOk: !why, pushWhy: why }));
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
  // 相對角度 → 白話：說「目的地在哪一邊」，不說「向右轉」
  // （「向右轉」旁邊又寫著 2.4 公里，會被看成「2.4 公里後右轉」；這是直線方向，不是路口指示）
  function turnText(rel) {
    const a = ((rel + 540) % 360) - 180; // -180..180，正 = 右
    const abs = Math.abs(a);
    const side = a > 0 ? "右" : "左";
    const off = `偏${side} ${Math.round(abs)}°`;
    if (abs <= 20) return { big: "目的地在正前方", small: "" };
    if (abs <= 60) return { big: `目的地在${side}前方`, small: off };
    if (abs <= 120) return { big: `目的地在${side}手邊`, small: off };
    if (abs <= 160) return { big: `目的地在${side}後方`, small: off };
    return { big: "目的地在後方", small: "要往回走" };
  }
  function setText(node, s) { if (node && node.textContent !== s) node.textContent = s; }

  // 圖示（不用 emoji／特殊字元：各家手機字型畫出來不一樣）
  const PIN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M12 1.5a7.5 7.5 0 0 0-7.5 7.5c0 5.6 7.5 13.5 7.5 13.5s7.5-7.9 7.5-13.5A7.5 7.5 0 0 0 12 1.5Zm0 10.3a2.8 2.8 0 1 1 0-5.6 2.8 2.8 0 0 1 0 5.6Z"/></svg>';
  $$(".pin-ico").forEach((n) => (n.innerHTML = PIN_SVG));
  $(".park-pin").innerHTML = PIN_SVG;

  // 目的地名稱：有取名字（備註）就用名字，沒有就用記住的時間
  function destName(s) {
    if (s.note) return s.note;
    const d = new Date(s.time);
    const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const today = new Date().toDateString() === d.toDateString();
    return `${today ? "今天" : `${d.getMonth() + 1}/${d.getDate()}`} ${hm} 記住的位置`;
  }

  // ---------------- 確認頁：大字目的地；備註、照片、分享收在下面 ----------------
  let viewing = "cur";

  function openSpot(which = "cur", edit = false) {
    if (!get(which)) return App.toast("還沒有記住任何位置");
    viewing = which;
    hideBar();
    spotSheet.hidden = false;
    $(".spot-more").open = edit;
    fillSpot();
  }

  function fillSpot() {
    const s = get(viewing);
    if (!s) return;
    setText($(".spot-title"), viewing === "prev" ? "上一次記住的位置" : "回到記住的位置");
    setText($(".spot-name"), destName(s));
    const me = App.lastPosition();
    const far = [];
    if (me && Date.now() - (me.at || 0) < 120000) far.push(`距離 ${fmtDist(distM(me, s))}`);
    if (s.note) far.push(`${ago(s.time)}記住`);
    setText($(".spot-far"), far.join("・"));
    const meta = [`${when(s.time)}記住`];
    if (s.acc) meta.push(`GPS 誤差約 ${Math.round(s.acc)} 公尺`);
    if (Number.isFinite(s.alt)) meta.push(`海拔約 ${Math.round(s.alt)} 公尺`);
    setText($(".spot-meta"), meta.join("・"));
    setText($(".spot-coord"), fmtLL(s));
    const warn = $(".spot-warn");
    warn.hidden = !(s.acc > 50);
    if (s.acc > 50) setText(warn, `記住時 GPS 誤差較大（約 ${Math.round(s.acc)} 公尺），到附近要自己找一下。`);
    const note = $(".spot-note");
    if (document.activeElement !== note) note.value = s.note || "";
    const img = $(".spot-photo");
    img.hidden = !s.photo;
    if (s.photo && img.getAttribute("src") !== s.photo) img.src = s.photo;
    if (!s.photo) img.removeAttribute("src");
    setText($(".spot-shoot"), s.photo ? "重拍" : "拍照");
    $(".spot-unphoto").hidden = !s.photo;
    $(".spot-make-cur").hidden = viewing !== "prev";
    fillTimer();
    // 交給 Google／Apple 地圖導航（沿路路線、可用它們的離線地圖）；交通方式讓該 App 自己選
    const ll = `${s.lat.toFixed(6)},${s.lng.toFixed(6)}`;
    $(".spot-gmap").href = `https://www.google.com/maps/dir/?api=1&destination=${ll}`;
    $(".spot-amap").href = `https://maps.apple.com/?daddr=${ll}`;
  }
  // Apple 地圖只在 iPhone／iPad／Mac 顯示（其他裝置沒有 Apple 地圖 App）
  $(".spot-amap").hidden = !(/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent));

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
    setText($(".spot-name"), v || destName({ ...get(which), note: "" }));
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
  // GPS 給的行進方向（或兩次定位算出來的）
  // mode：drive 開車中（含停紅燈、停車還沒下車走路）／walk 走路／null 還不知道
  //   開車時手機的指南針會被車子的金屬、喇叭磁鐵干擾，手機立在支架上方向也不對 → 開車模式只用 GPS 方向；
  //   停下來時保留最後的行車方向，下車實際走了 20 公尺才換成走路模式（才開始用手機指南針）
  //   （原本停 1 分鐘就改用手機指南針，車上停著時方位亂飄、完全不對；2026-12-13 使用者回報）
  // 停著時 GPS 會飄幾公尺，不能拿來算方向：要真的有在動（速度 ≥ 0.5 m/s，或移動超過誤差的 2 倍）才更新
  let walk = { heading: null, anchor: null, mode: null, stopAt: null, fastAt: 0 };
  const DRIVE_MS = 2.5; // 公尺／秒（約 9 km/h）以上當作在開車
  function startGps() {
    if (!("geolocation" in navigator) || watchId != null) return;
    const last = App.lastPosition();
    if (last && !me) me = { ...last, acc: null };
    watchId = navigator.geolocation.watchPosition((pos) => {
      const c = pos.coords;
      me = { lat: c.latitude, lng: c.longitude, acc: c.accuracy, alt: c.altitude };
      setText($(".park-status"), "");
      const v = Number.isFinite(c.speed) && c.speed >= 0 ? c.speed : null; // iPhone 不知道速度時給 -1
      // 開車：速度連續 4 秒以上 ≥ 9 km/h、而且 GPS 夠準；只跳一下不算
      // （2026-12-14 實測：走出大樓時 GPS 跳一下算出高速 → 誤判開車 → 箭頭用舊的移動方向，約 60 秒才變對）
      const fast = v != null && v >= DRIVE_MS && c.accuracy < 30;
      if (!fast) walk.fastAt = 0;
      else if (!walk.fastAt) walk.fastAt = pos.timestamp || Date.now();
      if (fast && (pos.timestamp || Date.now()) - walk.fastAt >= 4000) { walk.mode = "drive"; walk.stopAt = null; }
      else if (fast) { /* 還沒滿 4 秒：先維持原本的模式 */ }
      else if (walk.mode === "drive") {
        // 開車後停下來：從停下的位置走了 20 公尺以上（而且不是 GPS 飄）才算下車走路
        if (!walk.stopAt) walk.stopAt = me;
        else if (distM(walk.stopAt, me) >= Math.max(20, 2 * (c.accuracy || 0)) && c.accuracy < 30 && (v == null || v >= 0.5)) walk.mode = "walk";
      } else if (!walk.mode && v != null && v >= 0.5) walk.mode = "walk";
      const moving = v == null ? null : v >= 0.5;
      if (Number.isFinite(c.heading) && c.heading >= 0 && v != null && v > 1 && c.accuracy < 30) { walk.heading = c.heading; walk.anchor = me; }
      else if (!walk.anchor) walk.anchor = me;
      else if (moving !== false && c.accuracy < 30 && distM(walk.anchor, me) >= Math.max(10, 2 * c.accuracy)) {
        walk.heading = bearing(walk.anchor, me);
        walk.anchor = me;
      } else if (moving === false) walk.anchor = me; // 停著：起點跟著飄，不累積成假的移動
      draw();
    }, (err) => {
      setText($(".park-status"), err.code === 1 ? "沒有定位權限，請到手機設定允許夜梟使用位置" : "暫時抓不到 GPS，請到空曠處");
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }
  function stopGps() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    me = null;
    walk = { heading: null, anchor: null, mode: null, stopAt: null, fastAt: 0 };
  }

  // ---------------- 導引畫面（分半／全螢幕） ----------------
  // 線從「目前位置」連到目的地，跟著你的方向轉；線朝正上方＝直走
  // 一開始線撐滿導引區（依角度算最長能畫多長，斜的時候用對角），越走越近線就越短
  let target = "cur";
  let rayWant = null, rayShown = null, rayRaf = 0; // 線的角度（螢幕上，0＝正上方），慢慢轉過去不要跳
  let fracWant = 1, fracShown = 1; // 線的長度（撐滿＝1），也慢慢變
  let arrivedSaid = false;
  const PAD_X = 34, PAD_Y = 46, MIN_LEN = 56; // 兩端留給藍點、圖釘的空間；最短的線

  function placeRay() {
    rayRaf = 0;
    if (guide.hidden || rayWant == null) return;
    if (rayShown == null) rayShown = rayWant;
    const diff = ((rayWant - rayShown + 540) % 360) - 180;
    rayShown = Math.abs(diff) < 0.5 ? rayWant : rayShown + diff * 0.25;
    const df = fracWant - fracShown;
    fracShown = Math.abs(df) < 0.003 ? fracWant : fracShown + df * 0.2;
    const stage = $(".park-stage");
    const w = stage.clientWidth, h = stage.clientHeight;
    const a = rad(rayShown);
    const sx = Math.sin(a), sy = -Math.cos(a);
    const fit = Math.max(20, Math.min(
      Math.abs(sx) > 1e-3 ? (w - 2 * PAD_X) / Math.abs(sx) : Infinity,
      Math.abs(sy) > 1e-3 ? (h - 2 * PAD_Y) / Math.abs(sy) : Infinity,
    ));
    const r = Math.max(Math.min(MIN_LEN, fit), fit * fracShown);
    // 線的中點在畫面中間：越近兩端一起往中間收
    const px = w / 2 - (sx * r) / 2, py = h / 2 - (sy * r) / 2; // 目前位置
    const ex = px + sx * r, ey = py + sy * r; // 目的地
    const ray = $(".park-ray");
    ray.style.height = `${r}px`;
    ray.style.left = `${px}px`;
    ray.style.top = `${py}px`;
    ray.style.transform = `translate(-50%, -100%) rotate(${rayShown}deg)`;
    $(".park-me").style.transform = `translate(${px}px, ${py}px)`;
    // 圖釘的尖端在線的尾端（箭頭尖）
    $(".park-pin").style.transform = `translate(${ex - 20}px, ${ey - 37}px)`;
    // 距離放在兩點中間；線短時移到線旁邊，不要蓋住藍點和圖釘
    const dist = $(".park-dist");
    const dw = dist.offsetWidth, dh = dist.offsetHeight;
    let mx = (px + ex) / 2, my = (py + ey) / 2;
    if (r < dw * Math.abs(sx) + dh * Math.abs(sy) + 80) {
      const off = (Math.abs(sy) * dw + Math.abs(sx) * dh) / 2 + 18;
      mx += sy * off; my -= sx * off; // 垂直於線、和目的地名字相反的那一側
    }
    mx = Math.max(dw / 2 + 2, Math.min(w - dw / 2 - 2, mx));
    my = Math.max(dh / 2 + 2, Math.min(h - dh / 2 - 2, my));
    dist.style.transform = `translate(${mx - dw / 2}px, ${my - dh / 2}px)`;
    // 名字放在圖釘旁邊、離開線的那一側；超出邊界就往內收
    const name = $(".park-dest-name");
    const nw = name.offsetWidth, nh = name.offsetHeight;
    // 旁邊放不下時改放圖釘上方或下方（線從下面來就放上面，反之放下面）
    let x = sx >= -0.05 ? ex + 22 : ex - 22 - nw;
    let y = ey - 20 - nh / 2;
    if (x < 4 || x + nw > w - 4) {
      x = ex - nw / 2;
      y = sy < 0 ? ey - 40 - nh : ey + 6;
    }
    x = Math.max(4, Math.min(w - nw - 4, x));
    y = Math.max(2, Math.min(h - nh - 2, y));
    name.style.transform = `translate(${x}px, ${y}px)`;
    if (rayShown !== rayWant || fracShown !== fracWant) rayRaf = requestAnimationFrame(placeRay);
  }
  function setRay(deg, frac = 1) {
    rayWant = deg == null ? null : (deg + 360) % 360;
    fracWant = Math.max(0, Math.min(1, frac));
    guide.classList.toggle("is-idle", rayWant == null);
    if (rayWant != null && !rayRaf) rayRaf = requestAnimationFrame(placeRay);
  }
  function snapRay() {
    if (guide.hidden || rayWant == null) return;
    cancelAnimationFrame(rayRaf);
    rayShown = rayWant;
    fracShown = fracWant;
    placeRay();
  }
  window.addEventListener("resize", snapRay);

  function facingNow() {
    const fresh = compass != null && Date.now() - compassAt < 3000;
    if (sim) return { deg: compass, src: "模擬：依手機朝向" };
    if (walk.heading != null && walk.mode === "drive") return { deg: walk.heading, src: "依行車方向" };
    if (fresh) return { deg: compass, src: "依手機朝向" };
    if (walk.heading != null) return { deg: walk.heading, src: "依走路方向" };
    return null;
  }

  // 羅盤（和測速畫面不同）：刻度盤跟著車頭／面向的方向轉（上方＝車頭），指針永遠指著目的地
  // 方向來源和箭頭一樣；不知道方向時刻度盤北方朝上，指針指目的地的方位
  const guideCompass = App.makeCompass($(".park-cmp-dial"));
  function drawCompass(spot) {
    const f = facingNow();
    const b = me ? bearing(me, spot) : null;
    guideCompass.turn(f ? f.deg : null, b);
    setText($(".park-cmp-label"), f ? App.headingText(f.deg) : "北方朝上");
  }

  function draw() {
    if (guide.hidden) return;
    const spot = sim ? sim.spot : get(target);
    if (!spot) return;
    drawCompass(spot);
    setText($(".park-dest-name"), destName(spot));
    if (!me) {
      setText($(".park-dist"), "--");
      setText($(".park-turn"), "等待 GPS 定位…");
      setText($(".park-hint"), "");
      setRay(null);
      return;
    }
    const d = distM(me, spot);
    const b = bearing(me, spot);
    // 箭頭固定長度（撐滿導引區），只有距離數字變；最後 100 公尺才縮短，表示快到了
    // （原本按「這次看過最遠的距離」比例縮短，從 30 公里外導引時剩 2 公里就只剩不到 1 公分；2026-12-13 使用者意見）
    const frac = Math.min(1, d / 100);
    setText($(".park-dist"), fmtDist(d));
    const f = facingNow();
    guide.classList.toggle("is-north", !f);
    // 高度差（登山用）：GPS 高度誤差約 10～20 公尺，差太少就不講
    const dh = Number.isFinite(spot.alt) && Number.isFinite(me.alt) ? spot.alt - me.alt : null;
    const alt = dh == null || Math.abs(dh) < 20 ? "" : `目的地${dh > 0 ? "高" : "低"}約 ${Math.round(Math.abs(dh))} 公尺`;
    const hint = (...parts) => setText($(".park-hint"), parts.filter(Boolean).join("・"));
    if (d < Math.max(30, (me.acc || 0) * 0.8)) {
      setText($(".park-turn"), "已到附近");
      hint("GPS 有 10～30 公尺誤差，請看看四周");
      setRay(null);
      guide.classList.add("is-here");
      if (!arrivedSaid && !sim) {
        arrivedSaid = true;
        const timing = target === "cur" && get("cur")?.timerEnd;
        App.speak?.(timing ? "已到達附近，計時提醒已結束" : "已到達附近");
        if (timing) endTimer();
      }
      return;
    }
    guide.classList.remove("is-here");
    if (d > 60) arrivedSaid = false;
    if (!f) {
      setRay(b, frac); // 沒有方向：北方朝上畫
      setText($(".park-turn"), `目的地在你的${compassName(b)}方`);
      hint(orientOn ? "北方朝上，開始移動後線會跟著你轉" : "北方朝上，按「指南針」或開始移動，線會跟著你轉", alt);
    } else {
      const rel = (b - f.deg + 360) % 360;
      setRay(rel, frac);
      const t = turnText(rel);
      setText($(".park-turn"), t.big);
      hint(t.small, f.src, alt);
    }
  }

  // ---------------- 分半（測速＋導引）／全螢幕導引 ----------------
  // 手動：按導引畫面右上的按鈕切換，沒開自動時會記住
  // 自動（設定「導引時走路自動全螢幕」）：走路（10 秒都低於 10 km/h）→ 全螢幕；開車（連續 1.5 秒 12 km/h 以上）→ 分半
  //   只在「走路↔開車」改變的那一刻切換，所以手動切過之後不會馬上被切回去；停紅燈超過 10 秒會切成全螢幕，起步 1.5 秒切回分半
  const S = App.settings;
  const WALK_KMH = 10, DRIVE_KMH = 12, TO_WALK_MS = 10000, TO_DRIVE_MS = 1500; // 開車：12 km/h 以上 1.5 秒就切分半（原本 15 km/h、3 秒，使用者覺得遲鈍）
  const ICON_FULL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
  const ICON_SPLIT = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16"/></svg>';
  let view = "split";
  let moveState = "walk", fastAt = 0, driveFrom = 0, viewTimer = 0;

  function setView(v) {
    view = v;
    document.body.classList.toggle("nav-split", v === "split");
    document.body.classList.toggle("nav-full", v === "full");
    const btn = $(".park-view");
    btn.innerHTML = v === "full" ? ICON_SPLIT : ICON_FULL;
    btn.setAttribute("aria-label", v === "full" ? "分成測速＋導引兩半" : "導引全螢幕");
    snapRay();
    mini();
  }
  function autoView() {
    if (guide.hidden || sim) return;
    let v = App.state.speed;
    if (v == null) return; // 沒有 GPS（隧道、地下室）就維持原狀
    const now = Date.now();
    // iPhone 停住不動時 GPS 常常不再回報，車速會卡在最後一筆（例如減速中的 12 km/h）：
    // 超過 5 秒沒有新定位、最後的車速又不快，就當作停住了（隧道裡車速快，不受影響）
    const last = App.lastPosition();
    if (v < DRIVE_KMH && last && now - (last.at || 0) > 5000) v = 0;
    if (v >= WALK_KMH) fastAt = now;
    if (v >= DRIVE_KMH) driveFrom = driveFrom || now;
    else driveFrom = 0;
    let next = moveState;
    if (driveFrom && now - driveFrom >= TO_DRIVE_MS) next = "drive";
    else if (now - fastAt >= TO_WALK_MS) next = "walk";
    if (next === moveState) return;
    moveState = next;
    if (S.navAuto) setView(next === "drive" ? "split" : "full");
  }
  $(".park-view").addEventListener("click", () => {
    setView(view === "full" ? "split" : "full");
    if (!S.navAuto) { S.navView = view; App.saveSettings(); }
  });

  // 角落小車速；全螢幕時接近測速點在上方跳出警示（語音、叫聲照常）
  const KIND = { camera: "測速照相", section: "區間測速", tech: "科技執法", mobile: "移動式測速", mine: "自建測速點" };
  function mini() {
    if (guide.hidden) return;
    const st = App.state;
    setText($(".park-speed b"), st.speed == null ? "--" : String(Math.round(st.speed)));
    const cam = $(".park-cam");
    const show = view === "full" && st.distance != null && st.distance <= 500;
    if (cam.hidden === show) { cam.hidden = !show; snapRay(); }
    if (!show) return;
    const m = Math.max(0, Math.round(st.distance / 10) * 10);
    setText(cam, `前方 ${m} 公尺・${KIND[st.kind] || "測速點"}${st.limit != null ? `・速限 ${st.limit}` : ""}`);
    cam.classList.toggle("is-near", st.distance <= 100 || (st.limit != null && st.speed != null && st.speed > st.limit));
  }

  function openGuide(which = "cur", simulate = false) {
    const spot = simulate ? sim.spot : get(which);
    if (!spot) return App.toast("還沒有記住任何位置");
    target = which;
    // 關掉蓋在上面的全畫面頁（設定等），露出行車畫面；還沒開始行車就順便開始
    $$(".sheet:not([hidden])").forEach((n) => (n.hidden = true));
    App.startDrive?.(simulate ? "demo" : "gps");
    guide.hidden = false;
    rayShown = null;
    fracShown = fracWant = 1;
    arrivedSaid = false;
    // 一開始用哪種畫面：模擬導引是走路 → 全螢幕；自動 → 看現在的車速；沒開自動 → 上次選的
    const v = App.state.speed;
    moveState = v != null && v >= WALK_KMH ? "drive" : "walk";
    fastAt = moveState === "drive" ? Date.now() : 0;
    driveFrom = 0;
    setView(simulate ? "full" : S.navAuto ? (moveState === "drive" ? "split" : "full") : S.navView === "full" ? "full" : "split");
    clearInterval(viewTimer);
    viewTimer = setInterval(autoView, 1000);
    const img = $(".park-photo");
    img.hidden = !spot.photo;
    if (spot.photo) img.src = spot.photo;
    else img.removeAttribute("src");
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
  }
  function closeGuide() {
    guide.hidden = true;
    document.body.classList.remove("nav-split", "nav-full");
    clearInterval(viewTimer);
    cancelAnimationFrame(rayRaf);
    rayRaf = 0;
    rayWant = rayShown = null;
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
    const spot = { ...SIM_TO, acc: 8, alt: null, time: new Date().toISOString(), note: "林酒店", photo: null };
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
        App.toast("模擬結束：按「結束導引」離開，到設定再按「模擬導引」可以重看");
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
    mini();
    watchLeave();
    const cur = get("cur");
    setText($(".hud-park-sub"), cur ? (cur.timerEnd ? timerSummary(cur) : `已記住：${ago(cur.time)}`) : "");
  }
  function refresh() {
    const cur = get("cur"), prev = get("prev");
    setText($(".spot-sum-cur"), cur ? summary(cur) : "還沒有記住任何位置");
    setText($(".spot-sum-prev"), prev ? summary(prev) : "");
    $(".spot-row-prev").hidden = !prev;
    $$(".spot-open[data-which='cur']").forEach((b) => (b.hidden = !cur));
    setText($(".start-back-sum"), cur ? [summary(cur), timerSummary(cur)].filter(Boolean).join("・") : "");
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
  $(".spotbar-edit").addEventListener("click", () => openSpot("cur", true));
  $(".park-close").addEventListener("click", closeGuide);
  $$(".spot-sim").forEach((b) => b.addEventListener("click", () => { stopSim(); startSim(); }));
  $(".park-compass").addEventListener("click", async () => {
    if (!(await startCompass(true))) App.toast("這支手機的瀏覽器不提供指南針，請拿著手機走幾步");
  });

  // ---------------- 計時提醒（停車、飯店退房、登山回程…「記住這裡」不限停車） ----------------
  // 記住的那筆加上 timerEnd（到期時間，毫秒）
  // 推播（2026-12-14）：交給 nightowl-push（Cloudflare Workers，push/）在到期前 10 分鐘、到期各送一則通知，
  //   鎖螢幕、夜梟關掉也收得到；只送提醒時間、名稱、推播代碼，不送位置；送完伺服器就刪
  //   iPhone 要 iOS 16.4 以上、從主畫面打開夜梟才有推播；不能推播時改建議「加到手機行事曆」
  // 自動結束：導引走到 30 公尺內「已到附近」、從這個位置 50 公尺內開車離開（≥ 15 km/h）、按「記住這裡」記了新位置
  // 夜梟開著時另外自己語音提醒（推播沒到也有）
  const PUSH_URL = "https://nightowl-push.nightowl-tw.workers.dev";
  const VAPID_PUBLIC = "BOq-BbAh067Q2f8WR9HOxolovkXCSLBmnYYxXUa0QMPEp4lJzrxVDM1a_3z9wvPGC2TsHd6zXuUAoU_jptp9WoQ";
  const pad2 = (n) => String(n).padStart(2, "0");
  const clock = (ms) => { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  function leftText(ms) {
    const m = Math.ceil(Math.abs(ms) / 60000);
    const t = m >= 60 ? `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ""}` : `${m} 分鐘`;
    return ms >= 0 ? `還剩 ${t}` : `已超過 ${t}`;
  }
  function timerSummary(s) {
    if (!s || !s.timerEnd) return "";
    return `計時到 ${clock(s.timerEnd)}（${leftText(s.timerEnd - Date.now())}）`;
  }
  const timerName = (s) => (s && s.note) || "記住的位置";

  // ---- IndexedDB（和 Service Worker 共用：通知上的「延長 1 小時」要拿 id、token） ----
  function kv(mode, fn) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("nightowl", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const t = req.result.transaction("kv", mode);
        const r = fn(t.objectStore("kv"));
        t.oncomplete = () => resolve(r && r.result);
        t.onerror = () => reject(t.error);
      };
    });
  }
  const kvGet = (k) => kv("readonly", (st) => st.get(k)).catch(() => null);
  const kvSet = (k, v) => kv("readwrite", (st) => (v == null ? st.delete(k) : st.put(v, k))).catch(() => null);

  const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64u = (str) => Uint8Array.from(atob(str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4)), (c) => c.charCodeAt(0));
  const randomId = () => b64u(crypto.getRandomValues(new Uint8Array(18)));
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

  // 為什麼不能推播（null = 可以）
  function pushBlocker() {
    if (!("serviceWorker" in navigator) || !("Notification" in window)) return "unsupported";
    if (isIOS && !standalone()) return "ios-browser";
    if (!("PushManager" in window)) return isIOS ? "ios-old" : "unsupported";
    if (Notification.permission === "denied") return "denied";
    return null;
  }
  const BLOCK_TEXT = {
    "unsupported": "這個瀏覽器不支援通知",
    "ios-browser": "iPhone 要從主畫面的夜梟圖示打開才收得到通知",
    "ios-old": "iPhone 要更新到 iOS 16.4 以上才收得到通知",
    "denied": "通知被關掉了，請到手機設定允許夜梟傳送通知",
    "network": "目前連不上通知伺服器",
  };

  // 排定（或改時間）：回傳 null 成功，否則原因代碼。要在使用者按下的當下呼叫（iPhone 只在那時能問通知權限）
  async function pushSchedule(end, label) {
    const block = pushBlocker();
    if (block) return block;
    // 問權限：第一個 await 之前就呼叫，才算在使用者按下的當下
    const perm = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (perm !== "granted") return "denied";
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      const key = sub && sub.options && sub.options.applicationServerKey;
      if (sub && key && b64u(new Uint8Array(key)) !== VAPID_PUBLIC) { await sub.unsubscribe(); sub = null; }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(VAPID_PUBLIC) });
      const t = (await kvGet("timer")) || { id: randomId(), token: randomId() };
      const res = await fetch(`${PUSH_URL}/timer/${t.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: t.token, sub: sub.toJSON(), end, label }),
      });
      if (!res.ok) throw new Error("push " + res.status);
      await kvSet("timer", { ...t, end, label });
      return null;
    } catch (e) {
      console.warn("推播排程失敗", e);
      return "network";
    }
  }
  async function pushCancel() {
    const t = await kvGet("timer");
    await kvSet("timer", null);
    if (!t) return;
    fetch(`${PUSH_URL}/timer/${t.id}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: t.token }), keepalive: true }).catch(() => {});
  }

  function fillTimer() {
    const s = get("cur");
    const on = viewing === "cur" && s && s.timerEnd;
    $(".spot-timer").hidden = viewing !== "cur";
    const left = $(".spot-timer-left");
    setText(left, on ? timerSummary(s) : "");
    left.classList.toggle("is-over", !!(on && s.timerEnd < Date.now()));
    $$(".spot-timer-btns [data-min]").forEach((b) => (b.hidden = !!on));
    $$(".spot-timer-btns [data-add]").forEach((b) => (b.hidden = !on));
    $(".spot-timer-off").hidden = !on;
    const st = $(".spot-timer-status");
    setText(st, !on ? "選好時間後，到期前 10 分鐘和到期時通知你（鎖螢幕也會響）" : s.pushOk ? "已排好通知：到期前 10 分鐘、到期各一則，鎖螢幕也會響" : `${BLOCK_TEXT[s.pushWhy] || "收不到通知"}；夜梟開著時仍會語音提醒，建議加到手機行事曆`);
    st.classList.toggle("is-warn", !!(on && !s.pushOk));
    $(".spot-timer-extra").hidden = !(on && !s.pushOk);
  }
  async function setTimerEnd(end, msg) {
    const s = get("cur");
    if (!s) return;
    update("cur", { timerEnd: end, timerWarned: end - Date.now() <= 10 * 60000, timerDone: false, pushOk: false, pushWhy: null });
    fillTimer();
    refresh();
    App.toast(msg || `計時到 ${clock(end)}`);
    const why = await pushSchedule(end, timerName(s));
    if (get("cur")?.timerEnd !== end) return; // 這段時間又改了
    update("cur", { pushOk: !why, pushWhy: why });
    fillTimer();
    if (why) App.toast(`${BLOCK_TEXT[why]}，建議加到手機行事曆`, 6000);
  }
  // 結束計時（取消、到了、開走、記了新位置）
  function endTimer(msg) {
    const s = get("cur");
    if (!s || !s.timerEnd) return;
    update("cur", { timerEnd: null, timerWarned: false, timerDone: false, pushOk: false, pushWhy: null });
    pushCancel();
    fillTimer();
    refresh();
    if (msg) { App.toast(msg, 5000); App.speak?.(msg); }
  }
  function notify(text) {
    // 推播排好了：系統通知由伺服器送（避免同一件事跳兩則），這裡只講話
    const s = get("cur");
    if (!document.hidden) App.speak?.(text);
    if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]);
    App.toast(text, 10000);
    if (s && !s.pushOk && "Notification" in window && Notification.permission === "granted" && navigator.serviceWorker) {
      navigator.serviceWorker.ready.then((reg) => reg.showNotification(`夜梟・${timerName(s)}`, { body: text, tag: "nightowl-timer", icon: "icons/icon-192.png" })).catch(() => {});
    }
  }
  function checkTimer() {
    const s = get("cur");
    if (!s || !s.timerEnd) return;
    const left = s.timerEnd - Date.now();
    if (left <= 0 && !s.timerDone) {
      update("cur", { timerDone: true, timerWarned: true });
      notify(left > -5 * 60000 ? `${timerName(s)}：時間到了` : `${timerName(s)}：已經超過 ${Math.round(-left / 60000)} 分鐘`);
    } else if (left > 0 && left <= 10 * 60000 && !s.timerWarned) {
      update("cur", { timerWarned: true });
      notify(`${timerName(s)}：時間剩 ${Math.ceil(left / 60000)} 分鐘`);
    }
  }
  // 通知上按了「延長 1 小時」（Service Worker 改了伺服器的時間）：打開夜梟時同步回來
  async function syncTimer() {
    const s = get("cur");
    const t = await kvGet("timer");
    if (s && s.timerEnd && t && t.end && t.end !== s.timerEnd) {
      update("cur", { timerEnd: t.end, timerWarned: t.end - Date.now() <= 10 * 60000, timerDone: false });
      fillTimer();
      refresh();
    }
  }
  // 從這個位置開車離開：先在 50 公尺內看到自己，3 分鐘內車速到 15 km/h → 已經取車
  let nearSpotAt = 0;
  function watchLeave() {
    const s = get("cur");
    if (!s || !s.timerEnd || App.state.mode !== "gps") return;
    const me = App.lastPosition();
    if (!me || Date.now() - (me.at || 0) > 10000) return;
    if (distM(me, s) <= 50) nearSpotAt = Date.now();
    if (nearSpotAt && Date.now() - nearSpotAt < 180000 && (App.state.speed || 0) >= 15) {
      nearSpotAt = 0;
      endTimer("已經從這裡開走，計時提醒已結束");
    }
  }
  function calendarFile() {
    const s = get("cur");
    if (!s || !s.timerEnd) return null;
    const z = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    const where = `${s.lat.toFixed(6)},${s.lng.toFixed(6)}`;
    const name = timerName(s);
    const ics = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//NightOwl//TW", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
      `UID:${s.timerEnd}-${where}@nightowl`, `DTSTAMP:${z(Date.now())}`, `DTSTART:${z(s.timerEnd)}`, `DTEND:${z(s.timerEnd + 15 * 60000)}`,
      `SUMMARY:${name}：時間到`, `DESCRIPTION:夜梟 計時提醒\\nhttps://www.google.com/maps/search/?api=1&query=${where}`,
      `GEO:${s.lat.toFixed(6)};${s.lng.toFixed(6)}`,
      "BEGIN:VALARM", "TRIGGER:-PT10M", "ACTION:DISPLAY", `DESCRIPTION:${name}：時間剩 10 分鐘`, "END:VALARM",
      "BEGIN:VALARM", "TRIGGER:PT0M", "ACTION:DISPLAY", `DESCRIPTION:${name}：時間到了`, "END:VALARM",
      "END:VEVENT", "END:VCALENDAR",
    ].join("\r\n");
    return new File([ics], "nightowl-timer.ics", { type: "text/calendar" });
  }
  async function addToCalendar() {
    const f = calendarFile();
    if (!f) return;
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f], title: "計時提醒" }); return; }
      catch (e) { if (e && e.name === "AbortError") return; }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  $$(".spot-timer-btns [data-min]").forEach((b) => b.addEventListener("click", () => {
    const end = Date.now() + Number(b.dataset.min) * 60000;
    setTimerEnd(end, `已設定計時提醒：${clock(end)} 到期`);
  }));
  $$(".spot-timer-btns [data-add]").forEach((b) => b.addEventListener("click", () => {
    const s = get("cur");
    if (!s || !s.timerEnd) return;
    const end = Math.max(s.timerEnd, Date.now()) + Number(b.dataset.add) * 60000;
    setTimerEnd(end, `已延長到 ${clock(end)}`);
  }));
  $(".spot-timer-off").addEventListener("click", () => endTimer("已取消計時提醒"));
  $(".spot-timer-cal").addEventListener("click", addToCalendar);
  $(".spotbar-timer").addEventListener("click", () => {
    openSpot("cur");
    setTimeout(() => $(".spot-timer").scrollIntoView({ block: "center", behavior: "smooth" }), 50);
  });
  // 點通知打開夜梟：直接開確認頁
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("message", (e) => {
      if (e.data && e.data.type === "open-timer") { syncTimer(); if (get("cur")) openSpot("cur"); }
    });
  }
  if (/[?&]timer=1/.test(location.search) && get("cur")) setTimeout(() => openSpot("cur"), 0);

  refresh();
  syncTimer().then(checkTimer);
  setInterval(() => { refresh(); draw(); }, 30000);
  setInterval(() => { checkTimer(); if (!spotSheet.hidden) fillTimer(); }, 15000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) syncTimer().then(checkTimer); });

  return { hud, get: () => get("cur"), close: () => { if (!guide.hidden) closeGuide(); } };
})();
