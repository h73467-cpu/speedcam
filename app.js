// 夜梟 駕駛介面
// GPS：真實車速＋警政署測速資料＋自建標記，依行進方向找出前方的測速點
// 模擬行車：假的測速點，時間加速 4 倍；開始畫面已拿掉，只剩「模擬導引」用來顯示上半的測速畫面
(() => {
  "use strict";

  const Data = window.NightOwlData;

  // ---------------- 設定 ----------------
  const SETTINGS_KEY = "nightowl.settings.v1";
  const MARKS_KEY = "nightowl.marks.v1";

  const SETTING_DEFS = [
    // group, key, 標題, 說明, 預設, 上層開關
    ["display", "showSpeed", "目前車速", "", true],
    ["display", "showLimit", "速限", "接近測速點時顯示", true],
    ["display", "showDistance", "下一個測速點距離", "", true],
    ["display", "showCompass", "行進方向", "車速下面寫車頭朝哪個方位（例：東北 45°）", true],
    ["display", "showSection", "區間平均速度", "進入區間測速後顯示目前平均速度、還剩多遠；平均超速時告訴你接下來開多少就安全（只有查得到區間長度的路段）", true],
    ["display", "showEyes", "貓頭鷹眼睛", "越接近測速點，眼睛睜得越大", true],
    ["display", "showClock", "時鐘", "", false],
    ["display", "showAlt", "海拔高度", "上方狀態列顯示 GPS 海拔（例：海拔 742 m），山區騎車、開車用；GPS 不提供高度時不顯示", true],
    ["display", "showMirror", "抬頭顯示（HUD）按鈕", "夜間把手機平放在儀表板上，畫面左右鏡像、只留大字車速和測速提醒，反射到擋風玻璃上看；行車畫面右上的按鈕切換，點兩下畫面還原", true],
    ["display", "showGps", "GPS 狀態", "", true],
    ["display", "showMark", "標記按鈕", "", true],
    ["display", "markTwo", "分成固定式／移動式兩顆", "", false, "showMark"],
    ["display", "showPark", "記住這裡按鈕", "行車畫面和開始畫面的「記住這裡」：按一下記住目前位置（停車處、飯店、登山口）。關掉後仍可在下面「記住的位置」記住、回到這裡", true],
    ["display", "navAuto", "導引時走路自動全螢幕", "回到記住的位置時：走路（10 秒都低於 10 km/h）導引改成全螢幕，開車（12 km/h 以上）時分成測速＋導引兩半。導引畫面右上的按鈕也可以自己切換", true],
    ["power", "dimIdle", "平時變暗", "500 公尺內沒有測速點時，貓頭鷹眼睛調暗；車速、距離、方向保持清楚", true],
    ["power", "wakeLock", "螢幕常亮", "行車中不自動鎖定螢幕", true],
    ["power", "autoPause", "停車自動暫停", "停住超過 5 分鐘自動停止定位，並語音告知", true],
    ["alert", "voice", "語音播報", "500 公尺講完整一句（例：前方 500 公尺，測速照相，速限 70），300、150 公尺只說距離。100 公尺的倒數嘟聲由下面的「嘟聲、嗶聲」控制", true],
    ["alert", "overVoice", "超速提醒", "接近測速點時超速，播報目前車速", true, "voice"],
    ["alert", "passVoice", "通過後通知", "通過測速點後語音告知，例：已通過測速照相", true, "voice"],
    ["alert", "techAlert", "科技執法提醒", "路口闖紅燈、不停讓行人、違規轉彎等照相，和測速一樣 500／300／150 公尺提醒、100 公尺倒數嘟聲；市區太吵可以關掉", true],
    ["alert", "hotAlert", "事故熱點提醒", "前方 300 公尺是事故特別多的路口或路段（一年 30 件以上，內政部 A1、A2 傷亡事故資料）時語音提醒一次；國道不算", true],
    ["alert", "schoolAlert", "學區提醒", "上下學時段（週一到週五 07:00–08:15、12:00–12:40、15:50–17:30）接近學校附近的測速點時，多提醒一句「學校附近，注意學童」。寒暑假、假日也照常提醒（有輔導課）", true],
    ["alert", "beep", "嘟聲、嗶聲", "最後 100 公尺倒數和其他嗶聲的總開關，所有測速點、科技執法都適用。語音和貓頭鷹叫聲不受這個開關影響。iPhone 開靜音時可能聽不到嘟聲，但語音照講；可以停車時按「試聽」確認", true],
    ["alert", "countdown", "最後 100 公尺倒數嘟聲", "100 公尺起只有嘟、嘟（不講話），越靠近越快，通過就停；關掉時 100 公尺嗶兩聲", true, "beep"],
    ["alert", "vibrate", "震動", "只有 Android 有效", true],
    ["safety", "passenger", "乘客模式", "由乘客操作時打開，行進中也能整理標記；每次開 App 都會自動關閉", false],
  ];
  const VOLATILE = new Set(["passenger"]); // 不存起來，每次開 App 都回到預設

  const settings = loadSettings();

  function loadSettings() {
    const s = {
      textSize: "l", // 文字大小：m 標準 / l 大 / xl 特大
      voiceStyle: "normal", // 語音風格：normal 標準 / en 英文
      alertSound: "owl", // 提醒聲音：owl 台灣錄音 / owl2 印度錄音（仿台灣叫法）：500 公尺先叫一聲再講話；voice 全部語音
    };
    for (const [, key, , , def] of SETTING_DEFS) s[key] = def;
    try {
      Object.assign(s, JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"));
    } catch { /* 壞掉的設定就用預設值 */ }
    for (const k of VOLATILE) s[k] = false;
    if (s.voiceStyle === "cute") s.voiceStyle = "normal"; // 「親愛的」已拿掉
    return s;
  }
  function saveSettings() {
    const out = { ...settings };
    for (const k of VOLATILE) delete out[k];
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(out));
  }

  // ---------------- 元素 ----------------
  const $ = (sel, root = document) => root.querySelector(sel);
  const hud = $("#hud");
  const el = {
    gps: $(".hud-gps"),
    clock: $(".hud-clock"),
    alt: $(".hud-alt"),
    mode: $(".hud-mode"),
    speed: $(".hud-speed-num"),
    dist: $(".hud-dist-num"),
    distLabel: $(".hud-dist-label"),
    heading: $(".hud-heading"),
    limitBox: $(".hud-limit"),
    limit: $(".hud-limit b"),
    start: $("#start"),
    settings: $("#settings"),
    paused: $("#paused"),
    toast: $("#toast"),
  };

  function applySettings() {
    document.querySelectorAll("[data-show]").forEach((node) => {
      node.classList.toggle("is-off", !settings[node.dataset.show]);
    });
    document.body.dataset.text = settings.textSize;
    document.querySelectorAll(".seg[data-setting]").forEach((seg) => {
      seg.querySelectorAll("button").forEach((b) => {
        b.setAttribute("aria-checked", String(b.dataset.value === settings[seg.dataset.setting]));
      });
    });
    const v = pickVoice();
    setText($(".voice-name"), v ? `使用手機語音：${v.name}` : "這台裝置沒有可用的語音");
    document.body.classList.toggle("dim-idle", settings.dimIdle);
    document.body.classList.toggle("mark-two", settings.markTwo);
    syncWakeLock();
  }

  // 只有值變了才寫入畫面，減少重繪
  function setText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }
  function setHTML(node, html) {
    if (node.innerHTML !== html) node.innerHTML = html;
  }

  // ---------------- 行車狀態 ----------------
  const THRESHOLDS = [500, 300, 150, 100]; // 科技執法也一樣；100 公尺只有倒數嘟聲（alertAt）
  const state = {
    mode: null, // "demo" | "gps"
    paused: false,
    speed: null, // km/h
    distance: null, // 公尺，到下一個測速點
    distAt: 0, // distance 是什麼時候算的（倒數嘟聲用來推算兩次定位之間的距離）
    limit: null,
    kind: "camera", // camera 測速照相 / section 區間測速 / tech 科技執法 / mobile 移動式 / mine 自建
    road: null, // 要講出來的道路類型：freeway / expressway / road（平面），null 不講
    school: false, // 目前這個點在學區、而且是上下學時段
    alerted: new Set(), // 這個測速點已經提醒過的距離
    tripStart: Date.now(),
  };
  // 這趟的統計（回顧卡用，trip.js）：只算 GPS 行車
  let trip = null;
  const newTrip = () => ({ start: Date.now(), end: 0, dist: 0, max: null, cams: 0, over: 0, secOver: 0, last: null });
  function trackTrip(pos, kmh) {
    if (!trip) return;
    const c = pos.coords;
    if (c.accuracy > 50) return;
    if (kmh != null && kmh < 250 && (trip.max == null || kmh > trip.max)) trip.max = kmh;
    if (!trip.last) { trip.last = pos; return; }
    const d = haversine(trip.last.coords, c);
    const dt = (pos.timestamp - trip.last.timestamp) / 1000;
    if (d < 10) return; // 停著時 GPS 飄移不算
    if (!(dt > 0 && d / dt > 70)) trip.dist += d; // 跳點不算
    trip.last = pos;
  }

  function levelOf(d) {
    if (d == null) return 0;
    if (d <= 100) return 3;
    if (d <= 300) return 2;
    if (d <= 500) return 1;
    return 0;
  }

  const KIND_LABEL = { camera: "測速照相", section: "區間測速", tech: "路口科技執法", mobile: "移動式測速熱點", mine: "自建測速點" };
  const ROAD_LABEL = { freeway: "高速公路", expressway: "快速道路", road: "平面道路" };
  // 高架上下、平行道路分不出你在哪條路，所以講出測速點在哪種路上：
  // 高速公路、快速道路的點一律講；平面道路的點只有你開得快（≥70，可能在高架或快速道路上）才講
  const FAST_KMH = 70;
  function roadToSay(cam) {
    if (!cam.road || cam.road === "road" && !(state.speed >= FAST_KMH)) return null;
    return cam.road;
  }

  function render() {
    window.NightOwlPark?.hud();
    const level = levelOf(state.distance);
    if (hud.dataset.level !== String(level)) hud.dataset.level = level;

    const over = level > 0 && state.kind !== "tech" && state.speed != null && state.limit != null && state.speed > state.limit;
    hud.classList.toggle("is-over", over);
    checkOverspeed(level);

    if (settings.showSpeed) {
      setText(el.speed, state.speed == null ? "--" : String(Math.round(state.speed)));
      el.speed.classList.toggle("is-3", state.speed >= 99.5); // 三位數字級小一點才放得下，兩位數就放到最大
    }
    if (settings.showLimit) {
      setText(el.limit, state.limit == null ? "--" : String(state.limit));
      el.limitBox.classList.toggle("is-empty", state.limit == null);
    }
    if (settings.showDistance) {
      const d = state.distance;
      if (d == null) setHTML(el.dist, "--");
      else if (d >= 1000) setHTML(el.dist, `${(d / 1000).toFixed(1)}<small>km</small>`);
      else setHTML(el.dist, `${Math.max(0, Math.round(d / 10) * 10)}<small>m</small>`);
      setText(el.distLabel, d == null ? (state.mode === "gps" ? distHint() : "下一個測速點") : (state.school ? "學區・" : "") + (state.road ? ROAD_LABEL[state.road] + "・" : "") + (KIND_LABEL[state.kind] || "測速點"));
    }
    if (settings.showClock) {
      const now = new Date();
      setText(el.clock, `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`);
    }
    if (settings.showCompass) renderCompass();
    if (settings.showAlt) renderAlt();
    renderSection();
    document.body.classList.toggle("is-locked", isLocked());
    syncCountdown();
  }

  // 羅盤（導引用；測速畫面 2026-12-23 起只寫方位字，小羅盤佔位置又看不清楚）：指針固定朝上＝前方，刻度盤跟著轉（朝東時「北」在左邊）
  // 刻度盤慢慢轉過去、走最短的路，不會從 359° 繞一圈到 0°；方位字只移動位置、不跟著轉，永遠是正的
  // turn(null)：不知道方向 → 刻度盤轉回北方朝上
  // 導引用的羅盤另外傳指針方向：turn(車頭方位, 目的地方位) → 指針轉到目的地（相對於畫面上方＝車頭）
  //   沒傳指針方向（測速畫面）：指針固定朝上；不知道方向又沒有目的地時不畫指針
  function makeCompass(svg) {
    const rose = svg.querySelector(".cmp-rose");
    const needle = svg.querySelector(".cmp-needle");
    const letters = [...svg.querySelectorAll("text")];
    let want = 0, shown = 0, nWant = 0, nShown = 0, raf = 0;
    const ease = (w, s) => (Math.abs(w - s) < 0.3 ? w : s + (w - s) * 0.15);
    const nearest = (cur, deg) => cur + ((((deg - cur) % 360) + 540) % 360 - 180);
    function place() {
      raf = 0;
      shown = ease(want, shown);
      nShown = ease(nWant, nShown);
      rose.setAttribute("transform", `rotate(${(-shown).toFixed(1)})`);
      needle.setAttribute("transform", `rotate(${nShown.toFixed(1)})`);
      for (const t of letters) {
        const a = rad(Number(t.dataset.deg) - shown);
        t.setAttribute("x", (31 * Math.sin(a)).toFixed(1));
        t.setAttribute("y", (-31 * Math.cos(a)).toFixed(1));
      }
      if (shown !== want || nShown !== nWant) raf = requestAnimationFrame(place);
    }
    return {
      turn(deg, target) {
        svg.classList.toggle("is-none", deg == null && target == null);
        want = nearest(want, deg ?? 0);
        nWant = nearest(nWant, target == null ? 0 : target - (deg ?? 0));
        if (!raf && (shown !== want || nShown !== nWant)) raf = requestAnimationFrame(place);
      },
    };
  }
  const headingText = (h) => {
    const deg = Math.round((h + 360) % 360) % 360;
    return `${DIR_NAMES[Math.round(deg / 45) % 8]} ${deg}°`;
  };
  function headingNow() {
    if (state.mode === "demo") return simHeading;
    return state.mode ? motion.heading : null;
  }
  function renderCompass() {
    const h = headingNow();
    if (h == null) { setText(el.heading, "--"); return; }
    setText(el.heading, headingText(h));
  }

  // 海拔：GPS 給的高度（iPhone 大多有；Android 看機型）；高度誤差大於 30 公尺就取到 10 公尺，前面加「約」
  function renderAlt() {
    const c = state.mode === "gps" && lastFix ? lastFix.coords : null;
    const ok = c && Number.isFinite(c.altitude) && Date.now() - lastFix.timestamp < 60000;
    el.alt.hidden = !ok;
    if (!ok) return;
    const rough = !(c.altitudeAccuracy <= 30);
    const m = rough ? Math.round(c.altitude / 10) * 10 : Math.round(c.altitude);
    setText(el.alt, `海拔${rough ? "\u00a0約" : ""} ${m}\u00a0m`); // 太窄時只會在數字前換行
  }

  function distHint() {
    if (!Data.count()) return "還沒有測速資料";
    if (!lastFix) return "等待 GPS 定位";
    if (motion.heading == null) return "開始移動後判斷方向";
    return "前方 1 公里內沒有測速點";
  }

  // 經過 500 / 300 / 150 / 100 公尺時各提醒一次
  // 提早量：GPS 約 1 秒才回報一次（時速 100 一秒跑 28 公尺），等下一筆才發現跨過門檻就晚了
  //   → 用車速推算「現在」的距離（最多推 2 秒），再多提早 0.6 秒（語音、聲音從觸發到出聲的時間）
  //   原本只看 GPS 那一筆，100 公尺的提醒常常 70 公尺才響（2026-12-18 使用者實測）
  // GPS 兩筆之間也每 0.25 秒推算一次（下面的 setInterval），不用等下一筆定位
  const ALERT_LEAD_S = 0.6;
  function aheadDist() {
    const d = state.distance;
    if (d == null || state.mode !== "gps" || !(state.speed > 0)) return d;
    const sec = Math.min(2000, Math.max(0, Date.now() - state.distAt)) / 1000 + ALERT_LEAD_S;
    return d - (state.speed / 3.6) * sec;
  }
  function checkAlerts() {
    if (state.distance == null) return;
    const d = aheadDist();
    // 一次跳過好幾個門檻時（路口附近才鎖定、同一路口換到下一個點），只提醒最近的那個
    //   原本從 500 開始找，100 公尺內才鎖定時會 500、300、150、100 連續補報，貓頭鷹連叫好幾聲（2026-12-23）
    const crossed = THRESHOLDS.filter((x) => d <= x);
    const t = Math.min(...crossed);
    if (!crossed.length || state.alerted.has(t)) return;
    crossed.forEach((x) => state.alerted.add(x));
    alertAt(t);
  }
  setInterval(() => {
    if (state.mode === "gps" && !state.paused && state.distance != null && state.distance <= 600) {
      keepAudio(); // 接近測速點就先把被中斷的音訊救回來，不要等到 100 公尺才發現沒聲音
      checkAlerts();
      syncCountdown();
      checkPassedAhead();
    }
  }, 250);
  // 推算已經開過測速點 10 公尺 → 不等下一筆 GPS 就算通過（時速 100 時 GPS 下一筆要開過 20～30 公尺才來）
  function checkPassedAhead() {
    if (!passing || passing.id !== targetId || passing.minD > 60 || !(state.speed >= 10)) return;
    const sec = Math.min(2000, Math.max(0, Date.now() - state.distAt)) / 1000;
    if (state.distance - (state.speed / 3.6) * sec > -10) return;
    alertMemory.get(passing.id)?.set.add("passed");
    retarget();
  }

  // 提醒節奏（貓頭鷹、全部語音都一樣；2026-12-18 使用者意見）：
  //   500 公尺：完整一句「前方 500 公尺，快速道路測速照相，速限 90」（貓頭鷹模式先叫一聲再講）
  //   300、150 公尺：只說距離「300 公尺」「150 公尺」
  //   100 公尺：不講話，只有倒數嘟聲（原本這時講完整一句要 3 秒多，車速快時講完就過了）
  // 第一次提醒就已經在 300 公尺內（轉彎進來、測速點剛出現）→ 第一次照樣講完整一句，種類、速限才不會漏掉
  // 科技執法也一樣
  // 學區（上下學時段）：完整那句後面多講一句「學校附近，注意學童」
  // 關掉語音時：貓頭鷹模式 500 慢叫、300 快叫、150 嗶一聲；全部語音模式每次嗶一聲；100 公尺都是倒數嘟聲
  let fullTimer = 0;
  function alertAt(meters) {
    if (settings.vibrate && navigator.vibrate) navigator.vibrate(meters <= 100 ? [200, 100, 200] : 200);
    clearTimeout(fullTimer); // 叫聲還沒叫完就到了下一個門檻：改在這次講完整一句
    const owl = OWL_SOUNDS[settings.alertSound];
    const full = !state.alerted.has("full"); // 這個點還沒講過完整的一句
    if (meters <= 100) {
      if (full && settings.voice) sayFull(meters); // 一直到 100 公尺才第一次提醒：還是要講出是什麼、速限多少
      else if (settings.voice && settings.beep && !keepAudio()) speak(phrase("dist", { m: meters })); // 嘟聲放不出來：改用語音，不能完全沒聲音
      if (settings.beep && !settings.countdown) beep(2);
      return;
    }
    if (!settings.voice) {
      if (owl && meters >= 300) playOwl(meters >= 500 ? "slow" : "fast");
      else if (settings.beep) beep(1);
      return;
    }
    if (!full) {
      if (settings.beep && !owl) beep(1);
      speak(phrase("dist", { m: meters }));
      return;
    }
    if (owl) {
      const wait = playOwl("one");
      const set = state.alerted;
      fullTimer = setTimeout(() => { if (state.mode && !state.paused && state.alerted === set) sayFull(meters); }, wait * 1000);
      return;
    }
    if (settings.beep) beep(1);
    sayFull(meters);
  }
  function sayFull(meters) {
    state.alerted.add("full");
    speak(phrase("camera", { m: meters, limit: state.limit, kind: state.kind, road: state.road }));
    const school = state.school && !state.alerted.has("school");
    if (school) {
      state.alerted.add("school");
      speak(phrase("school"), { queue: true });
    }
  }

  // 上下學時段：週一到週五 07:00–08:15、12:00–12:40、15:50–17:30（寒暑假、國定假日不排除：有輔導課，假日也太多種）
  const SCHOOL_TIMES = [[7 * 60, 8 * 60 + 15], [12 * 60, 12 * 60 + 40], [15 * 60 + 50, 17 * 60 + 30]];
  function schoolTime(now = new Date()) {
    const day = now.getDay();
    if (day === 0 || day === 6) return false;
    const m = now.getHours() * 60 + now.getMinutes();
    return SCHOOL_TIMES.some(([a, b]) => m >= a && m < b);
  }

  // 通過測速點：有提醒過、而且曾經靠近到 80 公尺內，才算真的通過（避免方向誤判時亂報）
  function announcePassed(kind, cam) {
    if (kind === "section" && cam && cam.len && settings.showSection) startSection(cam);
    if (settings.voice && settings.passVoice) speak(phrase("passed", { kind, len: kind === "section" && sec ? sec.len : null, limit: sec ? sec.limit : null }), { queue: true });
  }

  // ---------------- 區間平均速度 ----------------
  // 通過區間測速點（當作起點）後開始算：沿著 GPS 軌跡累計距離 ÷ 經過時間 = 平均速度；全長從地址里程算（data.js sectionLen）
  // 平均超過速限：算出剩下的路開多少以內，整段平均就不會超速，每 30 秒提醒一次
  // 開完全長再多 150 公尺就結束，講出這段的平均速度；超過 30 分鐘還沒開完（停下來、走別條路）就默默結束
  const secEl = { box: $(".hud-sec"), avg: $(".hud-sec-avg"), lim: $(".hud-sec-lim"), left: $(".hud-sec-left"), tip: $(".hud-sec-tip") };
  let sec = null; // { limit, len, t0, dist, last, overAt, avg, need }
  function startSection(cam) {
    const here = lastFix && lastFix.coords;
    const d0 = here ? Math.min(150, distM(cam.lat, cam.lng, here.latitude, here.longitude)) : 0;
    const v = (state.speed || 0) / 3.6;
    sec = { limit: cam.limit, len: cam.len, t0: Date.now() - (v > 2 ? (d0 / v) * 1000 : 0), dist: d0, last: here || null, overAt: 0, avg: null, need: null };
  }
  function trackSection(pos) {
    if (!sec) return;
    const c = pos.coords;
    if (sec.last && !(c.accuracy > 50)) {
      const d = haversine(sec.last, c);
      const dt = (pos.timestamp - (sec.lastAt || pos.timestamp)) / 1000;
      if (d >= 5) {
        if (!(dt > 0 && d / dt > 70)) sec.dist += d; // 一秒跳 70 公尺以上是 GPS 跳點
        sec.last = c;
        sec.lastAt = pos.timestamp;
      }
    } else if (!sec.last) { sec.last = c; sec.lastAt = pos.timestamp; }
    const sSec = (Date.now() - sec.t0) / 1000;
    sec.avg = sSec >= 10 && sec.dist >= 100 ? (sec.dist / sSec) * 3.6 : null;
    const left = sec.len - sec.dist;
    if (left < -150 || sSec > 1800) {
      const avg = sec.avg;
      if (trip && sSec <= 1800 && avg != null && sec.limit != null && avg > sec.limit) trip.secOver++;
      sec = null;
      if (avg != null && sSec <= 1800 && settings.voice && settings.passVoice) speak(phrase("secEnd", { avg: Math.round(avg) }), { queue: true });
      return;
    }
    sec.need = null;
    if (sec.avg == null || sec.limit == null || sec.avg <= sec.limit || left < 100) return;
    // 整段要花的最少時間（剛好開速限）－ 已經花的時間 ＝ 剩下的路還有多少時間
    const leftSec = sec.len / (sec.limit / 3.6) - sSec;
    const need = leftSec > 0 ? (left / leftSec) * 3.6 : 0;
    sec.need = need >= 15 ? Math.floor(need) : 0; // 0：怎麼開都會超速
    const now = Date.now();
    if (settings.voice && now - sec.overAt >= 30000 && !(sec.need === 0 && sec.lostSaid)) {
      sec.overAt = now;
      if (sec.need === 0) sec.lostSaid = true; // 「已經超過速限」講一次就好，再講也改變不了
      speak(phrase("secOver", { avg: Math.round(sec.avg), v: sec.need }), { queue: true });
    }
  }
  function renderSection() {
    const on = !!sec && settings.showSection && !!state.mode;
    secEl.box.hidden = !on;
    if (!on) return;
    setText(secEl.avg, sec.avg == null ? "--" : String(Math.round(sec.avg)));
    setText(secEl.lim, sec.limit == null ? "" : `限 ${sec.limit}`);
    const left = Math.max(0, sec.len - sec.dist);
    setText(secEl.left, `剩 ${left >= 1000 ? (left / 1000).toFixed(1) + " km" : Math.round(left / 10) * 10 + " m"}`);
    setText(secEl.tip, sec.need == null ? "" : sec.need ? `接下來 ${sec.need} 以下就安全` : "平均已超過速限");
    secEl.box.classList.toggle("is-over", sec.avg != null && sec.limit != null && sec.avg > sec.limit);
  }

  // 接近測速點時超速：開始超速時播報，持續超速每 15 秒再提醒
  // 降到速限 2 公里以下才算解除，避免在速限附近一直重複播報
  const OVER_REPEAT_MS = 15000;
  const overState = { active: false, lastAt: 0 };
  function checkOverspeed(level) {
    const { speed, limit } = state;
    // 離開測速點範圍才重置；同一個測速點附近兩次提醒至少隔 15 秒
    // 科技執法只標速限、不做超速提醒（多半是抓闖紅燈、違規轉彎）
    if (level === 0 || speed == null || limit == null || state.kind === "tech") { overState.active = false; overState.lastAt = 0; return; }
    if (!overState.active && speed > limit) {
      overState.active = true;
      if (trip) trip.over++;
    } else if (overState.active && speed <= limit - 2) {
      overState.active = false;
    }
    if (!overState.active || !settings.voice || !settings.overVoice) return;
    const now = Date.now();
    if (now - overState.lastAt >= OVER_REPEAT_MS) {
      overState.lastAt = now;
      speak(phrase("over", { v: Math.round(speed) }), { queue: true });
    }
  }

  // ---------------- 聲音 ----------------
  let audioCtx = null;
  // 黃嘴角鴞叫聲，兩種可選。patterns：[秒, 第幾個檔]
  // slow／fast：關掉語音時 500／300 公尺用（fast 也是選聲音時的試聽）；one：500 公尺叫一聲，接著講完整一句
  const OWL_SOUNDS = {
    // 台灣錄音（蔡明剛 XC439754）：一聲「嘟嘟」，野外約 3 秒叫一次
    owl: {
      files: ["assets/owl-call.mp3"],
      slow: [[0, 0], [3.0, 0]],
      fast: [[0, 0], [1.0, 0], [2.0, 0], [3.0, 0]],
      one: [[0, 0]], // 500 公尺：叫一聲再講話（一聲約 0.5 秒）
    },
    // 印度錄音（Mandar Bhagat XC417765）調成仿台灣的「嘟、嘟——」：短音＋長音
    owl2: {
      files: ["assets/owl-note1.mp3", "assets/owl-note2.mp3"],
      slow: [[0, 0], [1.0, 1], [3.2, 0], [4.2, 1]],
      fast: [[0, 0], [0.5, 1], [1.25, 0], [1.75, 1], [2.5, 0], [3.0, 1]],
      one: [[0, 0], [0.5, 1]],
    },
  };
  const hootBufs = {}; // 已解碼的叫聲：{ owl: [AudioBuffer…], owl2: […] }
  function unlockAudio() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      loadHoot(settings.alertSound);
    } catch { audioCtx = null; }
    // iPhone 要在使用者點擊時先講一次話，之後才能自動播報
    if ("speechSynthesis" in window) {
      const u = new SpeechSynthesisUtterance("");
      speechSynthesis.speak(u);
    }
  }
  // 嘟聲、叫聲走 Web Audio，和語音是分開的：來電、Siri、切到別的 App 後，手機會把它停掉（suspended／iPhone 的 interrupted），
  //   原本只有按「開始」時啟動一次，被停掉後語音照講、100 公尺的嘟聲卻整趟都沒有（2026-12-23 使用者回報）
  // 沒在播就叫它恢復；iPhone 有時狀態寫 running 但時間不走，停住 1 秒以上就先暫停再恢復
  // 回傳現在放不放得出聲音
  let audioSeen = { t: -1, at: 0 }, audioKickAt = 0;
  function keepAudio() {
    if (!audioCtx) return false;
    const now = Date.now();
    if (audioCtx.currentTime !== audioSeen.t) audioSeen = { t: audioCtx.currentTime, at: now };
    const running = audioCtx.state === "running";
    const frozen = running && now - audioSeen.at > 1000;
    if (running && !frozen) return true;
    if (now - audioKickAt >= 1000 && !document.hidden) {
      audioKickAt = now;
      const ctx = audioCtx;
      (frozen ? ctx.suspend() : Promise.resolve()).then(() => ctx.resume()).catch(() => {});
    }
    return false;
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && state.mode) keepAudio(); });
  // 有些手機一定要碰一下畫面才准恢復
  document.addEventListener("click", () => { if (state.mode) keepAudio(); }, true);
  const hootLoading = new Set();
  function loadHoot(name) {
    const snd = OWL_SOUNDS[name];
    if (!snd || !audioCtx || hootBufs[name] || hootLoading.has(name)) return;
    hootLoading.add(name);
    const load = (url) => fetch(url)
      .then((r) => r.arrayBuffer())
      // 舊版 Safari 只支援 callback 寫法
      .then((ab) => new Promise((ok, fail) => audioCtx.decodeAudioData(ab, ok, fail)));
    Promise.all(snd.files.map(load))
      .then((bufs) => (hootBufs[name] = bufs))
      .catch((e) => console.warn("叫聲載入失敗", e))
      .finally(() => hootLoading.delete(name));
  }

  // 回傳叫完要幾秒（接著講話用）
  function playOwl(pattern) {
    const name = settings.alertSound;
    const bufs = hootBufs[name];
    if (!audioCtx || !bufs) { loadHoot(name); beep(pattern === "fast" ? 3 : 1); return 0.4; } // 還沒載入就用嗶聲代替
    const t0 = audioCtx.currentTime + 0.05;
    const notes = OWL_SOUNDS[name][pattern];
    for (const [dt, note] of notes) {
      const src = audioCtx.createBufferSource();
      src.buffer = bufs[note];
      src.connect(audioCtx.destination);
      src.start(t0 + dt);
    }
    return 0.05 + notes.at(-1)[0] + bufs[notes.at(-1)[1]].duration + 0.15;
  }

  function beep(times) {
    if (!audioCtx) return;
    for (let i = 0; i < times; i++) {
      const t = audioCtx.currentTime + i * 0.22;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + 0.18);
    }
  }
  // 倒數用的「嘟」：750 Hz 三角波（比純音圓潤、手機喇叭也播得出來），柔和起音、中間保持音量再收尾
  // 原本 1320 Hz、0.08 秒，聽起來像「的、的」（2026-12-13 使用者意見）
  // dur：一聲多長（秒）；越近間隔越短，聲音也跟著縮短，才不會黏在一起
  // freq：越近音調越高（750 → 1000 Hz）；at：幾秒後播（收尾音用）
  function tick(dur = 0.17, freq = 750, at = 0) {
    if (!audioCtx) return;
    const t = audioCtx.currentTime + 0.01 + at;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    const fade = Math.min(0.04, dur / 3);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.45, t + 0.015);
    gain.gain.setValueAtTime(0.45, t + dur - fade);
    gain.gain.linearRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  // 最後 100 公尺倒數：100 公尺的提醒之後開始「嘟、嘟」，越近越快、音調越高
  //   間隔＝90 + 910 ×（距離/100）^1.6 毫秒：100 m 1 秒、50 m 約 0.4 秒、20 m 約 0.17 秒、最後 0.09 秒連續急嘟
  //   （原本是直線比例，最後不夠急，通過時像突然斷掉；2026-12-13 使用者意見）
  // 倒數到 30 公尺內才通過 → 補一聲由高到低的「嘟—嘟」收尾，再接「已通過」語音；中途離開、按結束不播
  // 100 公尺不再講話，只有嘟聲（2026-12-18）；門檻是用推算距離提早觸發的（aheadDist），GPS 那筆可能還在 100 多公尺；通過（目標消失）就停
  // GPS 約 1 秒才更新一次距離，中間用車速推算，嘟聲才會平順地變快；最多只推 2 秒，GPS 太久沒回報就不再往前推
  // 停下來（倒數中停紅燈）：車速 < 5 km/h 暫停嘟聲、畫面照常，起步後從當下的距離接著嘟
  //   iPhone 停住時 GPS 常常不再回報，車速會卡在最後一筆：超過 5 秒沒有新定位也當作停住
  let cdTimer = 0, cdLastD = null;
  function countdownOn() {
    const d = state.distance;
    return settings.beep && settings.countdown && state.mode && !state.paused &&
      d != null && d >= 0 && d <= 160 && state.alerted.has(100) &&
      !(state.mode === "demo" && document.querySelector(".sheet:not([hidden])"));
  }
  function syncCountdown() {
    if (cdTimer || !countdownOn()) return;
    cdLoop();
  }
  function cdLoop() {
    cdTimer = 0;
    if (!countdownOn()) {
      const passed = cdLastD != null && cdLastD < 30 && state.mode && !state.paused &&
        !(state.mode === "demo" && document.querySelector(".sheet:not([hidden])"));
      if (passed && !document.hidden && settings.beep && settings.countdown) passTone();
      cdLastD = null;
      return;
    }
    const now = Date.now();
    const stale = state.mode === "gps" && (!lastFix || now - lastFix.timestamp > 5000);
    if (stale || (state.speed != null && state.speed < 5)) {
      cdTimer = setTimeout(cdLoop, 500); // 停著：不嘟，每 0.5 秒看一次起步了沒
      return;
    }
    const moved = ((state.speed || 0) / 3.6) * Math.min(2000, Math.max(0, now - state.distAt)) / 1000;
    const d = Math.min(100, Math.max(0, state.distance - moved));
    cdLastD = d;
    const k = Math.min(1, d / 100);
    const gap = 90 + 910 * k ** 1.6; // 毫秒
    if (keepAudio() && !document.hidden) tick(Math.min(0.17, (gap / 1000) * 0.6), 1000 - 250 * k);
    cdTimer = setTimeout(cdLoop, gap);
  }
  // 通過的收尾音：高音拉長＋低音，「嘟——嘟」
  function passTone() {
    tick(0.22, 1000);
    tick(0.3, 620, 0.26);
  }

  // ---------------- 語音風格 ----------------
  const ZH_KIND = { camera: "測速照相", section: "區間測速", tech: "路口科技執法", mobile: "移動式測速熱點", mine: "自建測速點" };
  const EN_ROAD = { freeway: "Freeway", expressway: "Expressway", road: "Surface road" };
  const EN_KIND = { camera: "Speed camera", section: "Average speed zone", tech: "Traffic enforcement camera", mobile: "Mobile speed trap", mine: "Your marked camera" };
  const VOICE_STYLES = {
    normal: {
      lang: "zh-TW", pitch: 1, rate: 1.05,
      camera: ({ m, limit, kind = "camera", road }) => `前方 ${m} 公尺，${road ? ROAD_LABEL[road] : ""}${ZH_KIND[kind]}${limit ? `，速限 ${limit}` : ""}`,
      dist: ({ m }) => `${m} 公尺`,
      over: ({ v }) => `您已經超速，車速 ${v} 公里`,
      marked: () => "已標記",
      again: ({ n }) => `已再次確認，第 ${n} 次`,
      undone: () => "已取消",
      passed: ({ kind, len, limit }) => (kind === "section" ? (len ? `已進入區間測速，全長 ${(len / 1000).toFixed(1)} 公里${limit ? `，速限 ${limit}` : ""}` : "已進入區間測速，請保持速限") : kind === "tech" ? "已通過路口" : `已通過${ZH_KIND[kind]}`),
      secOver: ({ avg, v }) => (v ? `區間平均 ${avg} 公里，接下來開 ${v} 以下就安全` : `區間平均 ${avg} 公里，已經超過速限`),
      secEnd: ({ avg }) => `區間測速結束，平均 ${avg} 公里`,
      school: () => "學校附近，注意學童",
      hot: ({ type }) => `前方事故熱點${type ? `，多為${type}` : ""}，請小心`,
      paused: () => "已經停車五分鐘，夜梟暫停定位",
    },
    en: {
      lang: "en-US", pitch: 1, rate: 1,
      camera: ({ m, limit, kind = "camera", road }) => `${road ? EN_ROAD[road] + " " + EN_KIND[kind].toLowerCase() : EN_KIND[kind]} in ${m} meters.${limit ? ` Speed limit ${limit}.` : ""}`,
      dist: ({ m }) => `${m} meters.`,
      over: ({ v }) => `You are speeding. Current speed ${v} kilometers per hour.`,
      marked: () => "Marked.",
      again: ({ n }) => `Confirmed again. ${n} times.`,
      undone: () => "Cancelled.",
      passed: ({ kind, len }) => (kind === "section" ? (len ? `Entering average speed zone, ${(len / 1000).toFixed(1)} kilometers.` : "Entering average speed zone. Keep to the limit.") : `${EN_KIND[kind]} passed.`),
      secOver: ({ avg, v }) => (v ? `Section average ${avg}. Keep under ${v} from here.` : `Section average ${avg}. Over the limit.`),
      secEnd: ({ avg }) => `Average speed zone ended. Average ${avg}.`,
      school: () => "School zone. Watch for children.",
      hot: () => "Accident hotspot ahead. Drive carefully.",
      paused: () => "Parked for five minutes. Night Owl paused.",
    },
  };
  const style = () => VOICE_STYLES[settings.voiceStyle] || VOICE_STYLES.normal;
  const phrase = (key, args = {}) => style()[key](args);

  function pickVoice() {
    if (!("speechSynthesis" in window)) return null;
    const st = style();
    const all = speechSynthesis.getVoices();
    const want = st.lang.toLowerCase();
    const base = want.split("-")[0];
    let list = all.filter((v) => v.lang.replace("_", "-").toLowerCase() === want);
    if (!list.length) list = all.filter((v) => v.lang.toLowerCase().startsWith(base));
    if (!list.length) return null;
    return list.find((v) => v.localService) || list[0];
  }
  if ("speechSynthesis" in window) {
    // 語音清單是非同步載入的，載好後更新設定頁顯示的語音名稱
    speechSynthesis.addEventListener?.("voiceschanged", () => applySettings());
  }

  // queue：排在目前這句後面講（超速提醒），否則打斷目前這句
  function speak(text, { queue = false } = {}) {
    if (!("speechSynthesis" in window)) return;
    if (!queue) speechSynthesis.cancel();
    const st = style();
    const u = new SpeechSynthesisUtterance(text);
    let voice = pickVoice();
    try { if (voice) u.voice = voice; } catch { voice = null; } // 指定失敗就用系統預設語音
    u.lang = voice ? voice.lang : st.lang;
    u.pitch = st.pitch;
    u.rate = st.rate;
    speechSynthesis.speak(u);
    return u;
  }

  // ---------------- 螢幕常亮 ----------------
  let wakeLock = null;
  async function syncWakeLock() {
    const want = settings.wakeLock && state.mode && !state.paused && document.visibilityState === "visible";
    try {
      if (want && !wakeLock && "wakeLock" in navigator) {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => (wakeLock = null));
      } else if (!want && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch { wakeLock = null; }
  }
  document.addEventListener("visibilitychange", syncWakeLock);

  // ---------------- 模擬行車 ----------------
  const SIM_SPEEDUP = 4;
  const LIMITS = [50, 60, 70, 70, 90];
  const sim = { target: 60 };
  let simHeading = null; // 模擬行車的車頭方向（給羅盤看）

  function newSimCamera() {
    if (state.alerted.size && !state.alerted.has("passed")) announcePassed(state.kind);
    state.distance = 900 + Math.random() * 1300;
    state.limit = LIMITS[Math.floor(Math.random() * LIMITS.length)];
    state.kind = Math.random() < 0.15 ? "section" : "camera";
    state.road = state.limit >= 90 ? "expressway" : null; // 示範道路類型播報
    state.school = settings.schoolAlert && state.limit <= 60 && Math.random() < 0.3; // 示範學區提醒（不管時段）
    state.alerted.clear();
    // 有時候會開快一點，看超速效果
    sim.target = state.limit + (Math.random() < 0.35 ? 8 + Math.random() * 10 : -12 + Math.random() * 10);
  }

  let demoTimer = null;
  function startDemo() {
    state.speed = 40;
    simHeading = 30;
    newSimCamera();
    setGps("ok");
    let last = performance.now();
    clearInterval(demoTimer);
    demoTimer = setInterval(() => {
      const now = performance.now();
      // 切到背景、或開著設定／地圖等全畫面頁（看不到行車畫面）時暫停，不要一直講話
      if (document.hidden || document.querySelector(".sheet:not([hidden])")) { last = now; return; }
      // 測速點前後 150 公尺內用正常速度：快轉時 100 公尺只要 1.5 秒，聽不到倒數嘟聲
      const near = state.distance != null && state.distance <= 150;
      const dt = ((now - last) / 1000) * (near ? 1 : SIM_SPEEDUP);
      last = now;
      // 車速慢慢接近目標，加一點抖動
      state.speed += (sim.target - state.speed) * Math.min(1, dt * 0.15) + (Math.random() - 0.5) * 0.8;
      state.speed = Math.max(0, state.speed);
      state.distance -= (state.speed / 3.6) * dt;
      state.distAt = Date.now();
      simHeading = (30 + 50 * Math.sin(now / 15000) + 360) % 360; // 慢慢轉彎
      // 開過 10 公尺就說「已通過」（和真實行車一樣快），開過 40 公尺才換下一個點
      if (state.distance < -10 && state.alerted.has(100) && !state.alerted.has("passed")) {
        state.alerted.add("passed");
        announcePassed(state.kind);
      }
      if (state.distance < -40) newSimCamera();
      checkAlerts();
      render();
    }, 250);
  }
  // 結束行車（GPS、模擬都一樣）：停掉定位、語音、螢幕常亮、導引，回到開始畫面；開始畫面右上可以再關閉夜梟
  function stopDrive(review = true) {
    const done = trip;
    trip = null;
    if (done && review) { done.end = Date.now(); delete done.last; window.NightOwlTrip?.show(done); }
    clearInterval(demoTimer);
    demoTimer = null;
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    window.NightOwlPark?.close();
    document.body.classList.remove("mirror");
    sec = null;
    Object.assign(state, { mode: null, paused: false, speed: null, distance: null, limit: null, kind: "camera", road: null, school: false });
    state.alerted.clear();
    simHeading = null;
    motion.heading = null;
    stillSince = null;
    lastFix = null;
    motion.anchor = null;
    setText(el.mode, "");
    setGps("idle");
    syncWakeLock();
    render();
    el.paused.hidden = true;
    el.start.hidden = false;
  }
  $(".hud-stop").addEventListener("click", () => stopDrive());

  // ---------------- 抬頭顯示（HUD） ----------------
  // 切換：右上按鈕；離開：點兩下畫面（開車時誤觸一下不會跳出）；結束行車也一併離開
  function setMirror(on) {
    document.body.classList.toggle("mirror", on); // 上方「點兩下畫面還原」（.hud-mirror-hint），10 秒後淡出
    $(".hud-mirror-hint").classList.remove("is-again");
  }
  // 鏡像中只點一下（想關掉但不知道要點兩下）：提示再出現 4 秒
  function hintAgain() {
    const h = $(".hud-mirror-hint");
    h.classList.remove("is-again");
    void h.offsetWidth; // 重新開始動畫
    h.classList.add("is-again");
  }
  $(".hud-mirror").addEventListener("click", (e) => { e.stopPropagation(); setMirror(true); });
  let mirrorTap = 0;
  hud.addEventListener("click", () => {
    if (!document.body.classList.contains("mirror")) return;
    const now = Date.now();
    if (now - mirrorTap < 450) { setMirror(false); mirrorTap = 0; } else { mirrorTap = now; hintAgain(); }
  });

  // ---------------- 幾何 ----------------
  const rad = (x) => (x * Math.PI) / 180;
  function distM(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const dLat = rad(lat2 - lat1);
    const dLng = rad(lng2 - lng1);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const haversine = (a, b) => distM(a.latitude, a.longitude, b.latitude, b.longitude);
  // 從 1 到 2 的方位角（0=北，順時針）
  function bearing(lat1, lng1, lat2, lng2) {
    const y = Math.sin(rad(lng2 - lng1)) * Math.cos(rad(lat2));
    const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lng2 - lng1));
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }
  const angDiff = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
  const DIR_NAMES = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];
  const dirName = (deg) => (deg == null ? "雙向" : "往" + DIR_NAMES[Math.round(deg / 45) % 8]);

  // ---------------- 自建標記 ----------------
  const MOBILE_DAYS = 30; // 移動式：最後一次看到後 30 天內才提醒
  const DUP_RADIUS = 50;
  let marksCache = null;

  function loadMarks() {
    if (marksCache) return marksCache;
    let list;
    try { list = JSON.parse(localStorage.getItem(MARKS_KEY) || "[]"); } catch { list = []; }
    // 舊版模擬模式存下的標記沒有位置，直接丟掉
    list = list.filter((m) => m.lat != null && m.lng != null).map((m) => ({
      type: "fixed", count: 1, limit: null, note: "", confirmed: false,
      ...m,
      lastSeen: m.lastSeen || m.time,
      dir: m.dir !== undefined ? m.dir : Number.isFinite(m.heading) ? Math.round(m.heading) : null,
    }));
    marksCache = list;
    return list;
  }
  function saveMarks(list) {
    marksCache = list;
    localStorage.setItem(MARKS_KEY, JSON.stringify(list));
  }
  function markActive(m, now = Date.now()) {
    return m.type !== "mobile" || now - new Date(m.lastSeen).getTime() < MOBILE_DAYS * 86400000;
  }
  function markCams() {
    const now = Date.now();
    return loadMarks().filter((m) => markActive(m, now)).map((m) => ({
      id: "mark:" + m.id, lat: m.lat, lng: m.lng, limit: m.limit, dir: m.dir,
      kind: m.type === "mobile" ? "mobile" : m.type === "tech" ? "tech" : "mine",
    }));
  }

  // ---------------- GPS ----------------
  let lastFix = null;
  let watchId = null;
  const motion = { heading: null, anchor: null };
  const alertMemory = new Map(); // 測速點 id → { set, at }：同一點不重複提醒
  let targetId = null;
  let passing = null; // 目前目標：{ id, kind, minD }，用來判斷「已通過」

  // 行進方向：車速夠快時用 GPS 給的方向，否則用移動超過 20 公尺的兩點自己算
  function updateHeading(c, kmh) {
    if (Number.isFinite(c.heading) && c.heading >= 0 && kmh != null && kmh >= 8) {
      motion.heading = c.heading;
      motion.anchor = c;
      return;
    }
    if (!motion.anchor) { motion.anchor = c; return; }
    // 停著（< 3 km/h）時 GPS 會飄，不拿來算方向，起點也跟著移，羅盤保留最後的車頭方向
    if (kmh != null && kmh < 3) { motion.anchor = c; return; }
    if (haversine(motion.anchor, c) >= 20 && (c.accuracy == null || c.accuracy < 50)) {
      motion.heading = bearing(motion.anchor.latitude, motion.anchor.longitude, c.latitude, c.longitude);
      motion.anchor = c;
    }
  }

  // 找前方最近、而且是拍我這個方向的測速點
  const LOOK_AHEAD = 1200;
  function findTarget(lat, lng, heading) {
    if (heading == null) return null;
    let best = null;
    const list = Data.near(lat, lng, LOOK_AHEAD + 200).concat(markCams());
    for (const c of list) {
      const d = distM(lat, lng, c.lat, c.lng);
      if (d > LOOK_AHEAD) continue;
      if ((c.flags & 4 || c.kind === "tech") && !settings.techAlert) continue; // 自己標的科技執法也照這個開關
      if (alertMemory.get(c.id)?.set.has("passed")) continue;
      // 接近時 GPS 誤差影響變大，角度放寬
      // 已經鎖定（提醒過）的點放寬到 70°：官方座標有時偏離路口一兩百公尺（例：臺中崇德路與文心路口偏 250 m），
      // 照原本 ±35° 會在 300 公尺左右就「消失」、被下一個點搶走；放寬後要真的在旁邊／後面才算通過
      const locked = c.id === targetId;
      const tol = locked ? Math.max(70, d < 60 ? 75 : 0) : d < 60 ? 75 : d < 200 ? 45 : 35;
      if (angDiff(bearing(lat, lng, c.lat, c.lng), heading) > tol) continue;
      // 測速點有拍攝方向：跟我的行進方向差太多（對向車道）就不提醒
      if (c.dir != null && angDiff(heading, c.dir) > 60) continue;
      // 有進路資料的點（科技執法、沒方向的點）：要開在其中一條進路上、朝著它開才算
      // 已鎖定、或 60 公尺內（路口裡 GPS 會飄）不再檢查，避免提醒到一半消失
      if (!locked && d > 60) {
        const ap = Data.approach(c);
        if (ap && !onApproach(lat, lng, heading, ap)) continue;
      }
      if (!best || d < best.d) best = { cam: c, d };
    }
    return best;
  }

  // 進路檢查：離某條進路 30 公尺內（GPS 誤差大時放寬，最多 60），而且行進方向和「沿著這段路往測速點」差 50° 以內
  //   T 字路口對面、建築物後面另一條路上的點，從方向看在正前方，但你不在它的進路上 → 不提醒（2026-12-18 使用者實測）
  function onApproach(lat, lng, heading, ap) {
    const acc = lastFix && lastFix.coords.accuracy;
    const tol = Math.min(60, Math.max(30, (acc || 0) + 15));
    const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
    for (const pts of ap) {
      for (let i = 0; i + 1 < pts.length; i++) {
        const [aLat, aLng] = pts[i + 1], [bLat, bLng] = pts[i]; // a 外、b 內（靠近測速點）
        const ax = (aLng - lng) * kx, ay = (aLat - lat) * ky, bx = (bLng - lng) * kx, by = (bLat - lat) * ky;
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
        if (Math.hypot(ax + t * dx, ay + t * dy) > tol) continue;
        if (angDiff(heading, bearing(aLat, aLng, bLat, bLng)) <= 50) return true;
      }
    }
    return false;
  }

  // 定位誤差超過 50 公尺：Wi-Fi 版 iPad、筆電這類沒有 GPS 晶片的裝置，位置是用 Wi-Fi 推算的
  //   位置一跳幾十公尺，原本自己算的車速會變成 240（2026-12-18 使用者 iPad 實測）
  const WEAK_ACC = 50, SPEED_ACC = 20;
  let weakSince = 0, weakTold = false;
  function trackWeak(acc) {
    if (!(acc > WEAK_ACC)) { weakSince = 0; return false; }
    if (!weakSince) weakSince = Date.now();
    // 連續 10 秒都不準才提醒（剛開定位時前幾筆常常不準）
    if (!weakTold && Date.now() - weakSince > 10000) {
      weakTold = true;
      toast(`定位不精準（誤差約 ${Math.round(acc)} 公尺）：這台裝置可能沒有 GPS（例如 Wi-Fi 版 iPad），車速會顯示「--」，測速提醒也可能不準。請用手機，或到空曠處再試`, 9000);
    }
    return true;
  }

  function onFix(pos) {
    const c = pos.coords;
    setGps(trackWeak(c.accuracy) ? "weak" : "ok");
    let kmh = c.speed != null && c.speed >= 0 ? c.speed * 3.6 : null;
    // 有些裝置不給速度，用兩次定位的距離自己算：兩筆都要夠準（誤差 20 公尺內）才算，不然位置一跳就變成時速兩百多
    if (kmh == null && lastFix) {
      const sec = (pos.timestamp - lastFix.timestamp) / 1000;
      const accOk = c.accuracy <= SPEED_ACC && lastFix.coords.accuracy <= SPEED_ACC;
      if (sec > 0 && accOk) {
        kmh = (haversine(lastFix.coords, c) / sec) * 3.6;
        // 一秒內車速變化超過 25 km/h（約 0.7 G）不是真的，是定位跳點：沿用上一筆
        const prev = state.speed;
        if (kmh > 250 || (prev != null && Math.abs(kmh - prev) / sec > 25)) kmh = prev;
      }
    }
    lastFix = pos;
    state.speed = kmh == null ? null : kmh < 3 ? 0 : kmh;
    updateHeading(c, kmh);
    trackStill(state.speed);
    trackSection(pos);
    trackTrip(pos, state.speed);
    retarget();
  }

  // 已通過：除了測速點跑到側後方（findTarget 找不到它），距離開始變遠也算——
  //   曾經靠近到 50 公尺內、現在比最近時多 20 公尺、車子還在走（停紅燈時 GPS 飄不算）
  //   官方座標偏離路面時角度一直在範圍內，要開過很遠才「消失」，「已通過」就講得很晚（2026-12-18 使用者實測）
  //   算通過的點在記憶裡標 passed，10 分鐘內不再當目標
  function retarget() {
    if (!lastFix || state.paused) return;
    const c = lastFix.coords;
    let t = findTarget(c.latitude, c.longitude, motion.heading);
    if (t && passing && t.cam.id === passing.id && passing.minD <= 50 && t.d > passing.minD + 20 && state.speed >= 10) {
      alertMemory.get(passing.id)?.set.add("passed");
      t = findTarget(c.latitude, c.longitude, motion.heading);
    }
    if (passing && (!t || t.cam.id !== passing.id)) {
      const mem = alertMemory.get(passing.id);
      if (passing.minD <= 80 && mem && mem.set.size) {
        if (trip) trip.cams++;
        announcePassed(passing.kind, passing.cam);
      }
      passing = null;
    }
    if (t) {
      if (t.cam.id !== targetId) {
        targetId = t.cam.id;
        if (!alertMemory.has(targetId)) alertMemory.set(targetId, { set: new Set(), at: 0 });
        state.alerted = alertMemory.get(targetId).set;
      }
      alertMemory.get(targetId).at = Date.now();
      state.distance = t.d;
      state.distAt = Date.now();
      state.kind = t.cam.kind || (t.cam.flags & 1 ? "section" : t.cam.flags & 4 ? "tech" : "camera");
      state.limit = t.cam.limit; // 科技執法官方資料多半沒有速限（631 處有 85 處），有的就標出來
      state.school = !!(t.cam.flags & 16) && settings.schoolAlert && schoolTime();
      // 第一次鎖定這個點時決定要不要講道路類型，之後不變（避免減速時說法前後不一）
      if (!passing || passing.id !== targetId) state.road = roadToSay(t.cam);
      if (!passing) passing = { id: targetId, kind: state.kind, minD: t.d, cam: t.cam };
      passing.minD = Math.min(passing.minD, t.d);
      checkAlerts();
    } else {
      targetId = null;
      state.distance = null;
      state.limit = null;
      state.road = null;
      state.school = false;
    }
    checkHot(c.latitude, c.longitude, motion.heading);
    // 10 分鐘沒再遇到的測速點，下次經過可以再提醒
    const now = Date.now();
    for (const [id, v] of alertMemory) if (now - v.at > 600000) alertMemory.delete(id);
    render();
  }

  // ---------------- 事故熱點 ----------------
  // 前方 300 公尺內（方向 ±30°）有熱點、車速 20 km/h 以上、附近 500 公尺沒有要提醒的測速點（不搶話）→ 講一次
  // 同一個熱點（和旁邊 300 公尺內的熱點）30 分鐘內不再講
  const HOT_AHEAD = 300;
  const HOT_AGAIN_MS = 30 * 60000;
  const hotMemory = new Map(); // 熱點 id → 提醒時間
  function checkHot(lat, lng, heading) {
    if (!settings.hotAlert || heading == null || !(state.speed >= 20) || !Data.hotCount()) return;
    if (state.distance != null && state.distance <= 500) return;
    const now = Date.now();
    for (const [id, at] of hotMemory) if (now - at > HOT_AGAIN_MS) hotMemory.delete(id);
    let best = null;
    for (const h of Data.nearHot(lat, lng, HOT_AHEAD + 100)) {
      if (hotMemory.has(h.id)) continue;
      const d = distM(lat, lng, h.lat, h.lng);
      if (d > HOT_AHEAD || d < 40) continue;
      if (angDiff(bearing(lat, lng, h.lat, h.lng), heading) > 30) continue;
      if (!best || d < best.d) best = { h, d };
    }
    if (!best) return;
    for (const h of Data.nearHot(best.h.lat, best.h.lng, 300)) {
      if (distM(best.h.lat, best.h.lng, h.lat, h.lng) <= 300) hotMemory.set(h.id, now);
    }
    const { n, type } = best.h;
    if (settings.voice) speak(phrase("hot", { type }), { queue: true });
    else if (settings.beep) beep(1);
    toast(`前方事故熱點：一年 ${n} 件${type ? `，多為${type}` : ""}`, 6000);
  }

  function startGps() {
    weakSince = 0;
    state.distance = null;
    state.limit = null;
    if (!("geolocation" in navigator)) {
      setGps("bad");
      toast("這台裝置不支援定位");
      return;
    }
    watchId = navigator.geolocation.watchPosition(
      onFix,
      (err) => {
        setGps("bad");
        toast(err.code === 1 ? "沒有定位權限，請到瀏覽器設定開啟" : "暫時抓不到 GPS 訊號");
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }
    );
  }

  function setGps(status) {
    el.gps.classList.toggle("is-ok", status === "ok");
    el.gps.classList.toggle("is-bad", status === "bad" || status === "weak");
    setText(el.gps.querySelector("b"), status === "weak" ? "定位不準" : "GPS");
  }

  // ---------------- 停車自動暫停 ----------------
  const STILL_MS = 5 * 60 * 1000;
  let stillSince = null;
  function trackStill(kmh) {
    if (kmh != null && kmh >= 5) stillSince = null;
    else if (stillSince == null) stillSince = Date.now();
  }
  function checkPause() {
    if (state.mode !== "gps" || state.paused || !settings.autoPause || stillSince == null) return;
    if (Date.now() - stillSince >= STILL_MS) pauseGps();
  }
  function pauseGps() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    state.paused = true;
    sec = null;
    state.speed = null;
    state.distance = null;
    state.limit = null;
    setGps("idle");
    syncWakeLock();
    render();
    if (settings.voice) speak(phrase("paused"));
    const n = tripMarks().length;
    setText($(".paused-marks"), n ? `本趟標記了 ${n} 個點，要現在整理嗎？` : "");
    $(".paused-review").hidden = !n;
    el.paused.hidden = false;
  }
  function resumeGps() {
    el.paused.hidden = true;
    unlockAudio();
    state.paused = false;
    stillSince = null;
    lastFix = null;
    motion.anchor = null;
    syncWakeLock();
    startGps();
    render();
  }
  const tripMarks = () => loadMarks().filter((m) => !m.confirmed && new Date(m.time).getTime() >= state.tripStart);
  $(".paused-resume").addEventListener("click", resumeGps);
  $(".paused-review").addEventListener("click", () => window.NightOwlMarks.openList({ onlyPending: true }));

  // 每 5 秒：時鐘、停車檢查
  setInterval(() => {
    checkPause();
    if (state.mode) render();
  }, 5000);

  // ---------------- 安全鎖 ----------------
  // 行進中（GPS 車速超過 10 km/h）不能整理標記，乘客模式除外
  function isLocked() {
    return state.mode === "gps" && !state.paused && !settings.passenger && state.speed != null && state.speed > 10;
  }

  // ---------------- 一鍵標記（10 秒內可復原） ----------------
  let undo = null; // { btn, label, timer, left, restore }

  function onMarkButton(btn) {
    if (undo && undo.btn === btn) return doUndo();
    if (undo) endUndo();

    if (state.mode === "demo") {
      flashOk();
      if (settings.voice) speak(phrase("marked"));
      toast("模擬行車不會儲存標記");
      return;
    }
    if (!lastFix) {
      toast("還沒有 GPS 位置，無法標記");
      if (settings.beep) beep(3);
      return;
    }

    const c = lastFix.coords;
    const dir = motion.heading == null ? null : Math.round(motion.heading);
    const type = btn.dataset.type;
    const list = loadMarks().slice();
    const before = JSON.stringify(list);
    const now = new Date().toISOString();

    // 附近 50 公尺內、同方向已經有點：不新增，改成「再次確認」並累計次數
    const dup = list.find((m) =>
      distM(m.lat, m.lng, c.latitude, c.longitude) <= DUP_RADIUS &&
      (m.dir == null || dir == null || angDiff(m.dir, dir) <= 45));
    if (dup) {
      dup.count = (dup.count || 1) + 1;
      dup.lastSeen = now;
      if (type === "mobile") dup.type = "mobile";
      saveMarks(list);
      if (settings.voice) speak(phrase("again", { n: dup.count }));
    } else {
      list.push({
        id: Date.now().toString(36),
        type,
        time: now,
        lastSeen: now,
        count: 1,
        speed: state.speed == null ? null : Math.round(state.speed),
        lat: c.latitude,
        lng: c.longitude,
        heading: dir,
        dir,
        limit: null,
        note: "",
        confirmed: false,
      });
      saveMarks(list);
      if (settings.voice) speak(phrase("marked"));
    }
    if (!settings.voice && settings.beep) beep(1);
    flashOk();

    const label = btn.innerHTML;
    undo = { btn, label, left: 10, timer: null, restore: before };
    btn.classList.add("is-undo");
    const tick = () => {
      setHTML(btn, `<span>復原</span><small>${undo.left} 秒內可取消</small>`);
      if (undo.left-- <= 0) endUndo();
    };
    tick();
    undo.timer = setInterval(tick, 1000);
  }

  function flashOk() {
    hud.classList.remove("flash-ok");
    void hud.offsetWidth; // 讓動畫可以重播
    hud.classList.add("flash-ok");
  }

  function doUndo() {
    marksCache = null;
    localStorage.setItem(MARKS_KEY, undo.restore);
    endUndo();
    if (settings.voice) speak(phrase("undone"));
    toast("已取消標記");
  }
  function endUndo() {
    if (!undo) return;
    clearInterval(undo.timer);
    undo.btn.classList.remove("is-undo");
    undo.btn.innerHTML = undo.label;
    undo = null;
  }

  document.querySelectorAll(".mark-btn").forEach((btn) => {
    btn.addEventListener("click", () => onMarkButton(btn));
  });

  // ---------------- 設定頁 ----------------
  function buildSettings() {
    for (const [group, key, title, desc, , parent] of SETTING_DEFS) {
      const row = document.createElement("label");
      row.className = "set-row" + (parent ? " is-sub" : "");
      row.dataset.key = key;
      if (parent) row.dataset.parent = parent;
      row.innerHTML = `<span>${title}${desc ? `<small>${desc}</small>` : ""}</span>
        <span class="sw"><input type="checkbox" role="switch"><span></span></span>`;
      const input = row.querySelector("input");
      input.checked = !!settings[key];
      input.addEventListener("change", () => {
        settings[key] = input.checked;
        saveSettings();
        applySettings();
        refreshSubRows();
        render();
      });
      $(`.set-group[data-group="${group}"]`).appendChild(row);
    }
    refreshSubRows();
    document.querySelectorAll(".seg[data-setting]").forEach((seg) => {
      const key = seg.dataset.setting;
      seg.querySelectorAll("button").forEach((b) => {
        b.addEventListener("click", () => {
          settings[key] = b.dataset.value;
          saveSettings();
          applySettings();
          if (key === "voiceStyle") playSample(false); // 換風格時直接念一句給你聽
          if (key === "alertSound" && OWL_SOUNDS[b.dataset.value]) { unlockAudio(); setTimeout(() => playOwl("fast"), 400); }
        });
      });
    });
    $(".set-try").addEventListener("click", () => playSample(true));
  }
  // 乘客模式也可以從標記頁打開，打開後讓設定頁的開關同步
  function syncSwitch(key) {
    const input = $(`.set-row[data-key="${key}"] input`);
    if (input) input.checked = !!settings[key];
  }

  // 試聽：測速提醒，加上超速提醒（full 時）
  function playSample(full) {
    unlockAudio();
    if (full && OWL_SOUNDS[settings.alertSound]) {
      // 完整示範：叫一聲＋500 公尺完整一句 → 300 公尺 → 150 公尺 → 倒數嘟聲 → 收尾音＋已通過
      const wait = playOwl("one");
      setTimeout(() => {
        speak(phrase("camera", { m: 500, limit: 70 }));
        speak(phrase("dist", { m: 300 }), { queue: true });
        const last = speak(phrase("dist", { m: 150 }), { queue: true });
        let done = false;
        const ticks = () => {
          if (done) return;
          done = true;
          // 3.6 秒開完 100 公尺（時速 100），嘟聲照倒數的節奏越來越快
          let t = 0;
          for (let d = 100; d > 0;) {
            const k = d / 100, gap = 90 + 910 * k ** 1.6;
            tick(Math.min(0.17, (gap / 1000) * 0.6), 1000 - 250 * k, t / 1000);
            t += gap;
            d -= 27.8 * (gap / 1000);
          }
          setTimeout(() => {
            passTone();
            speak(phrase("passed", { kind: "camera" }), { queue: true });
          }, t);
        };
        if (last) last.onend = () => setTimeout(ticks, 600);
        setTimeout(ticks, 9000); // 有些瀏覽器不觸發 onend：最多等 9 秒
      }, wait * 1000);
      return;
    }
    speak(phrase("camera", { m: 500, limit: 70 }));
    if (full) speak(phrase("over", { v: 82 }), { queue: true });
  }
  function refreshSubRows() {
    document.querySelectorAll(".set-row[data-parent]").forEach((row) => {
      row.classList.toggle("is-disabled", !settings[row.dataset.parent]);
    });
  }

  // ---------------- 測速資料 ----------------
  const fmtDate = (s) => (s ? s.slice(5).replace("-", "/") : "—");
  function fmtTime(ms) {
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  // 最近一次有變動的更新：「12/09 更新，新增 3、移除 6、修改 1 筆」
  function diffSummary(meta) {
    if (!meta || !meta.diffAt || !meta.coverage) return "";
    const sum = (k) => meta.coverage.reduce((n, c) => n + (c[k] || 0), 0);
    const parts = [["新增", sum("added")], ["移除", sum("removed")], ["修改", sum("modified")]].filter(([, n]) => n).map(([t, n]) => `${t} ${n}`);
    return parts.length ? `${fmtDate(meta.diffAt.slice(0, 10))} 更新，${parts.join("、")} 筆` : "";
  }

  function refreshDataInfo() {
    const meta = Data.meta();
    const d = diffSummary(meta);
    const info = meta
      ? `全國 ${Data.count()} 處・資料日期 ${fmtDate(meta.source.modified)}・最後檢查 ${fmtTime(meta.checked)}${d ? `・最近變動：${d}` : ""}`
      : "還沒有下載測速資料";
    setText($(".data-info"), info);
    setText($(".start-data"), meta
      ? `已載入全國 ${Data.count()} 處測速點（資料日期 ${fmtDate(meta.source.modified)}）${d ? `\n最近變動：${d}` : ""}`
      : "正在下載測速資料…");
    buildCoverage(meta);
  }

  const STALE_DAYS = 14;
  function buildCoverage(meta) {
    if (!meta) { $(".cov-list").innerHTML = ""; return; }
    // 縣市資料超過 14 天沒抓到新的（電腦排程沒跑、換電腦忘記設定）就提醒
    const oldest = {};
    for (const s of meta.sources || []) {
      if (s.fetched && (!oldest[s.county] || s.fetched < oldest[s.county])) oldest[s.county] = s.fetched;
    }
    const stale = Object.entries(oldest).filter(([, d]) => (Date.now() - new Date(d + "T00:00:00+08:00")) / 86400000 > STALE_DAYS);
    const warn = $(".cov-stale");
    warn.hidden = !stale.length;
    warn.textContent = stale.length
      ? `⚠ 這些縣市的科技執法／區間資料超過 ${STALE_DAYS} 天沒更新：${stale.map(([c, d]) => `${c}（${fmtDate(d)}）`).join("、")}。請在電腦上執行 scripts/update-local.ps1，或確認每週排程有在跑。`
      : "";
    const cell = (v) => (v ? `<span>${v}</span>` : `<span class="is-none">—</span>`);
    // 縣市名旁：最近一次更新新增／移除幾筆
    const diff = (c) => {
      const out = [];
      if (c.added) out.push(`<b class="is-add">+${c.added}</b>`);
      if (c.removed) out.push(`<b class="is-del">−${c.removed}</b>`);
      if (c.modified) out.push(`<b class="is-mod">改${c.modified}</b>`);
      return out.length ? `<small class="cov-diff">${out.join(" ")}</small>` : "";
    };
    $(".cov-list").innerHTML = meta.coverage.map((c) =>
      `<div class="cov-row${c.fixed ? "" : " is-empty"}"><span>${c.name}${diff(c)}</span>${c.fixed ? cell(c.fixed) : `<span class="is-warn">沒有資料</span>`}${cell(c.tech)}${cell(c.section)}</div>`
    ).join("");
    // 進路比對：科技執法路口、沒方向的點有幾處算出了「哪幾條路會開到它」；沒算到的照舊用方向判斷
    const ap = meta.approaches;
    setText($(".cov-approach"), ap
      ? `路口進路比對：${ap.count}／${ap.targets} 處（科技執法、沒有拍攝方向的點）。有比對到的點，要開在通往它的路上才提醒；其餘照方向判斷。每週自動更新。`
      : "路口進路比對：還沒有資料，全部照方向判斷。");
    const d = diffSummary(meta);
    setText($(".cov-diff-note"), d ? `最近一次有變動：${d}。縣市名旁：+ 新增、− 移除、改 = 同一個點的速限或地址改了。` : "每天自動更新後，縣市名旁會顯示新增（+）、移除（−）、修改（改）幾筆。");
  }

  async function syncData({ silent = false } = {}) {
    const btn = $(".set-check");
    btn.disabled = true;
    btn.textContent = "檢查中…";
    try {
      const r = await Data.sync();
      if (r.updated) {
        // 這支手機這次下載到的變動，逐縣市列出
        const one = (c) => [c.added && `新增 ${c.added}`, c.removed && `移除 ${c.removed}`, c.modified && `修改 ${c.modified}`].filter(Boolean).join("、");
        toast(r.counties.length
          ? `測速資料已更新：${r.counties.map((c) => `${c.name} ${one(c)}`).join("；")}`
          : `測速資料已更新（${Data.count()} 處）`, 6000);
      } else if (!silent) {
        toast("測速資料已是最新");
      }
    } catch (e) {
      if (!silent) toast(Data.count() ? "沒有網路，先用手機裡的資料" : "下載失敗，請確認網路");
      console.warn(e);
    } finally {
      btn.disabled = false;
      btn.textContent = "立即檢查更新";
      refreshDataInfo();
    }
  }
  $(".set-check").addEventListener("click", () => syncData());

  function refreshMarkSummary() {
    const list = loadMarks();
    const pending = list.filter((m) => !m.confirmed).length;
    setText($(".set-mark-sum"), list.length ? `${list.length} 個，其中 ${pending} 個待確認` : "還沒有標記");
  }

  function openSettings() {
    refreshMarkSummary();
    refreshDataInfo();
    el.settings.hidden = false;
  }
  $(".hud-set").addEventListener("click", openSettings);
  $(".start-map").addEventListener("click", () => window.NightOwlMarks.openMap());
  $(".start-set").addEventListener("click", openSettings);

  // 關閉夜梟：先停掉定位、語音、螢幕常亮、導引，再試著關掉視窗
  // 大部分手機瀏覽器（含加到主畫面的 App）不讓網頁自己關掉，關不掉就顯示「已關閉」畫面，請使用者從多工畫面滑掉
  function quitApp() {
    stopDrive(false);
    window.close();
    setTimeout(() => {
      document.querySelectorAll(".sheet:not([hidden])").forEach((n) => (n.hidden = true));
      el.start.hidden = true;
      el.paused.hidden = true;
      $("#closed").hidden = false;
    }, 300);
  }
  $(".start-quit").addEventListener("click", quitApp);
  $(".closed-reopen").addEventListener("click", () => location.reload());
  $(".set-close").addEventListener("click", () => (el.settings.hidden = true));
  $(".set-marks").addEventListener("click", () => window.NightOwlMarks.openList());
  $(".set-map").addEventListener("click", () => window.NightOwlMarks.openMap());
  $(".hud-map").addEventListener("click", () => {
    if (isLocked()) return toast("行車中不能開地圖，停車後再看（或打開乘客模式）");
    window.NightOwlMarks.openMap();
  });

  // ---------------- 提示 ----------------
  let toastTimer;
  function toast(msg, ms = 2600) {
    el.toast.textContent = msg;
    el.toast.classList.add("is-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("is-show"), ms);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    el.toast.classList.remove("is-show");
  }

  // ---------------- 更新提示（Service Worker） ----------------
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    const bar = $("#update");
    let reloading = false;
    const showUpdate = (worker) => {
      bar.hidden = false;
      bar.querySelector("button").onclick = () => worker.postMessage({ type: "skip-waiting" });
    };
    // 新版下載完（installed）就跳「有新版本」
    const watch = (w) => {
      if (!w) return;
      if (w.state === "installed" && navigator.serviceWorker.controller) return showUpdate(w);
      w.addEventListener("statechange", () => {
        if (w.state === "installed" && navigator.serviceWorker.controller) showUpdate(w);
      });
    };
    navigator.serviceWorker.register("sw.js").then((reg) => {
      if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
      // 打開 App 時瀏覽器可能已經先開始下載新版（updatefound 在這之前就發生過了），要接著盯住它，不然這次不會跳提示
      watch(reg.installing);
      reg.addEventListener("updatefound", () => watch(reg.installing));
      const check = () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); };
      check();
      // 回到 App 時、開著的時候每 30 分鐘檢查一次
      document.addEventListener("visibilitychange", check);
      setInterval(check, 30 * 60 * 1000);
    }).catch((e) => console.warn("Service Worker 註冊失敗", e));
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  }

  // ---------------- 更新內容 ----------------
  // ⚠ 和 sw.js 的 VERSION 一起改；更新後第一次打開會跳出這張卡片，設定頁最下面也能再看
  const APP_VERSION = "2026-12-23.3";
  const WHATS_NEW = [
    "行車畫面重新排版：「記住這裡」「標記」並排在最下面，橫放時在左側上下排列；車速字更大",
    "小羅盤拿掉，行進方向（例：東南 135°）改寫在車速下面；直立、橫放、導引分半都不再互相遮住",
    "自建標記可以選「科技執法」：官方資料沒有的路口可以自己補，提醒時會說「路口科技執法」（停車後在標記整理裡選類型）",
    "修正有些科技執法路口完全沒提醒：沿臺中環中路開到西屯路口沒有報，原因是官方座標偏在路口一角、車道離太遠；全台類似的路口一起修正",
    "科技執法標上速限：官方資料有寫速限的點（目前 85 處，在彰化、雲林、嘉義、臺南、屏東），畫面、語音、地圖都會標；沒寫的照舊顯示「--」",
    "設定的「警示音」改名「嘟聲、嗶聲」，並寫清楚它管哪些聲音、和語音是分開的",
    "修正最後 100 公尺有時完全沒有嘟聲：來電、切到別的 App 後手機會停掉嘟聲，現在會自動恢復；真的放不出來時改用語音說「100 公尺」",
    "修正接近路口時貓頭鷹連叫好幾聲：很近才偵測到測速點時，只提醒一次",
    "提醒節奏改成：500 公尺講完整一句（例：前方 500 公尺，快速道路測速照相，速限 90），300、150 公尺只說「300 公尺」「150 公尺」，100 公尺不講話、只有越來越快的嘟聲",
    "提醒不再晚響：用車速推算位置提早觸發，不用等下一筆 GPS（之前 100 公尺的嘟聲常常 70 公尺才開始）",
    "「已通過」講得更快：開過測速點、距離開始變遠就說，不用等測速點跑到車子後面",
    "抬頭顯示（鏡像）：畫面上方用大字提示「點兩下畫面還原」，10 秒後淡出；忘了的話點一下畫面，提示會再出現",
    "修正 Wi-Fi 版 iPad 這類沒有 GPS 的裝置車速亂跳（會跳到 240）：定位不準時車速顯示「--」，上方顯示紅色「定位不準」並提醒原因",
    "路口科技執法不再誤報：T 字路口對面、建築物後面另一條路上的科技執法不會再說「前方 500 公尺」，要開在通往它的路上才提醒（用 OpenStreetMap 道路地圖比對，每週自動更新；設定 → 資料可看比對了幾處）",
    "回到記住的位置：拿掉箭頭線，中間改成大羅盤（上方＝車頭），目的地圖示和名稱繞著羅盤外圈、跟著車頭轉到目的地的方位；下方大字「直線距離剩 3.1 公里」",
    "修正手機直立時看不到「設定」「結束」按鈕（顯示海拔後被擠出畫面）：GPS、海拔放不下時自動排成兩行",
    "走路導引修正：GPS 速度跳一下不再誤判成開車，箭頭照手機朝向（之前約 60 秒才變對）",
    "計時提醒改用手機通知：到期前 10 分鐘、到期各一則，鎖螢幕、夜梟關掉也收得到；Android 通知上可以直接「延長 1 小時」（iPhone 要從主畫面打開夜梟、iOS 16.4 以上）",
    "計時提醒會自動結束：導引走回到附近、從那裡開車離開、或記了新位置；只送提醒時間和名稱，不送位置",
    "區間平均速度：通過區間測速後，大字顯示目前平均速度和剩下多遠；平均超速時告訴你「接下來開多少以下就安全」，開完說出這段平均（查得到全長的區間才有）",
    "每趟回顧卡：按「結束」後顯示距離、時間、最高速、經過幾個測速點、超速次數和守法分數，可以存成圖片分享；設定頁最下面「上一趟回顧」可以再看",
    "事故熱點提醒：前方 300 公尺是一年 30 件以上事故的路口或路段時，語音提醒一次（內政部 A1、A2 事故資料，全台約 1800 處）；地圖上用淡紅色圓圈標出",
    "學區提醒：上下學時段（週一到週五 07:00–08:15、12:00–12:40、15:50–17:30）經過學校附近的測速點，多提醒一句「學校附近，注意學童」（設定 → 提醒可關）",
    "計時提醒：記住位置後可以設 30 分～3 小時（停車、飯店退房、登山回程都能用）",
    "抬頭顯示（HUD）：行車畫面右上的按鈕，畫面左右鏡像、只留大字車速和測速提醒，手機平放在儀表板上反射到擋風玻璃；點兩下離開",
    "海拔高度：行車畫面上方顯示 GPS 海拔（例：海拔 742 m）",
    "回到記住的位置：確認頁加「Google 地圖」「Apple 地圖」按鈕，要沿路路線時交給它們導航（有下載離線地圖，沒網路也能用）",
    "羅盤放大、字加粗，平時也不再調暗",
    "修正測速點提早消失：已提醒的點要真的開過才算通過；臺中崇德路與文心路口科技執法的座標改到正確路口（官方資料偏了約 250 公尺）",
    "導引：車子停著時方向不再亂飄（停著保留最後的行車方向，下車走 20 公尺後才改用手機指南針）",
    "導引：箭頭固定長度、只有距離數字變，最後 100 公尺才縮短；開車時切回分半更快（12 km/h、1.5 秒）",
    "開始畫面、設定頁最下面加上著作權聲明",
    "第一次使用導覽：夜梟做什麼、為什麼要定位、怎麼加到手機主畫面（iPhone、Android 都有步驟圖）；設定頁最下面「使用導覽」可以再看",
    "倒數中停紅燈（車速低於 5 km/h）嘟聲先暫停，起步後接著嘟；修正 GPS 不回報時嘟聲變成連續急嘟",
    "倒數嘟聲最後更急（越近越快、音調越高），通過時補一聲「嘟——嘟」收尾，不會像突然斷掉",
    "倒數提示聲改成較低、較長的「嘟」（原本聽起來像「的、的」）",
    "導引畫面也加羅盤：刻度盤跟著車頭方向轉（上方＝車頭），琥珀色指針永遠指著目的地，下面寫車頭方位和度數",
    "車速改成綠色大字，超速變紅色；畫面上的字都改成清楚的顏色，「平時變暗」只調暗貓頭鷹眼睛",
    "測速畫面加羅盤：指針固定朝前（車頭），刻度盤跟著方向轉，下面寫方位和度數（例：東北 45°）；設定 → 畫面顯示可關",
    "最後 100 公尺倒數嘟聲：從 100 公尺開始「嘟、嘟」（和語音同時），越靠近越快，通過就停（設定 → 提醒可關）",
    "回到記住的位置：線改成箭頭，永遠指向目的地；距離放在兩點中間；上方改說「目的地在右手邊」，不再寫「向右轉」，避免看成幾公里後右轉",
    "導引畫面：車速低於 10 km/h 10 秒就切成全螢幕（原本要 1 分半）；修正 iPhone 停住時 GPS 不回報、一直不切換",
  ];

  const SEEN_KEY = "nightowl.seenVersion";
  function showNews() {
    $(".news-ver").textContent = `版本 ${APP_VERSION}`;
    $(".news-list").innerHTML = WHATS_NEW.map((t) => `<li>${t}</li>`).join("");
    $("#news").hidden = false;
  }
  $(".news-ok").addEventListener("click", () => ($("#news").hidden = true));
  $(".set-news").addEventListener("click", showNews);
  setText($(".set-version"), `夜梟 NightOwl・版本 ${APP_VERSION}`);
  (window.nightOwlSplashDone || Promise.resolve()).then(() => {
    let seen = null;
    try { seen = localStorage.getItem(SEEN_KEY); localStorage.setItem(SEEN_KEY, APP_VERSION); } catch { /* 無痕模式 */ }
    // 第一次安裝不跳（沒有「更新」可言）；之前用過、版本不同才跳
    const used = seen || localStorage.getItem(SETTINGS_KEY);
    if (seen !== APP_VERSION && used) showNews();
    // 第一次安裝：開機畫面結束後跳出導覽（已經用過夜梟的人不跳，設定頁可以再看）
    if (!used && window.NightOwlTour && !window.NightOwlTour.done()) window.NightOwlTour.open();
  });

  // ---------------- 給標記／地圖頁用的介面 ----------------
  window.NightOwl = {
    settings, state, saveSettings, syncSwitch,
    loadMarks, saveMarks, markActive, MOBILE_DAYS,
    reloadMarks: () => { marksCache = null; },
    lastPosition: () => (lastFix ? { lat: lastFix.coords.latitude, lng: lastFix.coords.longitude, acc: lastFix.coords.accuracy, alt: lastFix.coords.altitude, at: lastFix.timestamp } : null),
    isLocked, toast, hideToast, speak, dirName, angDiff, distM, makeCompass, headingText,
    onMarksChanged: () => { refreshMarkSummary(); if (state.mode === "gps") retarget(); },
  };

  // ---------------- 開始 ----------------
  // 要在使用者按下的當下呼叫（語音、螢幕常亮要靠這一下解鎖）；已經在行車中就不動
  function startDrive(mode) {
    unlockAudio();
    el.start.hidden = true;
    if (state.mode) return;
    state.mode = mode;
    state.tripStart = Date.now();
    trip = mode === "gps" ? newTrip() : null;
    setText(el.mode, state.mode === "demo" ? "模擬行車" : "");
    syncWakeLock();
    if (state.mode === "demo") startDemo();
    else startGps();
    render();
  }
  window.NightOwl.startDrive = startDrive;
  el.start.querySelectorAll("button[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => startDrive(btn.dataset.mode));
  });

  buildSettings();
  applySettings();
  render();
  Data.ready.then(() => {
    refreshDataInfo();
    syncData({ silent: Data.count() > 0 });
  });
  (window.nightOwlSplashDone || Promise.resolve()).then(() => {
    el.start.hidden = false;
  });
})();
