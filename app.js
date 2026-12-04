// 夜梟 駕駛介面（雛型）
// 模擬行車：假的測速點，時間加速 4 倍，用來看畫面和提醒效果
// GPS：真實車速，但還沒有測速資料
(() => {
  "use strict";

  // ---------------- 設定 ----------------
  const SETTINGS_KEY = "nightowl.settings.v1";
  const MARKS_KEY = "nightowl.marks.v1";

  const SETTING_DEFS = [
    // group, key, 標題, 說明, 預設
    ["display", "showSpeed", "目前車速", "", true],
    ["display", "showLimit", "速限", "接近測速點時顯示", true],
    ["display", "showDistance", "下一個測速點距離", "", true],
    ["display", "showEyes", "貓頭鷹眼睛", "越接近測速點，眼睛睜得越大", true],
    ["display", "showClock", "時鐘", "", false],
    ["display", "showGps", "GPS 狀態", "", true],
    ["display", "showMark", "標記按鈕", "", true],
    ["display", "markTwo", "分成固定式／移動式兩顆", "", false, "showMark"],
    ["power", "dimIdle", "平時變暗", "500 公尺內沒有測速點時，畫面調暗", true],
    ["power", "wakeLock", "螢幕常亮", "行車中不自動鎖定螢幕", true],
    ["alert", "voice", "語音播報", "例：前方 300 公尺，測速照相，速限 70", true],
    ["alert", "beep", "警示音", "", true],
    ["alert", "vibrate", "震動", "只有 Android 有效", true],
  ];

  const settings = loadSettings();

  function loadSettings() {
    const s = { textSize: "l" }; // 文字大小：m 標準 / l 大 / xl 特大

    for (const [, key, , , def] of SETTING_DEFS) s[key] = def;
    try {
      Object.assign(s, JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"));
    } catch { /* 壞掉的設定就用預設值 */ }
    return s;
  }
  function saveSettings() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }

  // ---------------- 元素 ----------------
  const $ = (sel, root = document) => root.querySelector(sel);
  const hud = $("#hud");
  const el = {
    gps: $(".hud-gps"),
    clock: $(".hud-clock"),
    mode: $(".hud-mode"),
    speed: $(".hud-speed-num"),
    dist: $(".hud-dist-num"),
    limit: $(".hud-limit b"),
    start: $("#start"),
    settings: $("#settings"),
    toast: $("#toast"),
  };

  function applySettings() {
    document.querySelectorAll("[data-show]").forEach((node) => {
      node.classList.toggle("is-off", !settings[node.dataset.show]);
    });
    document.body.dataset.text = settings.textSize;
    document.querySelectorAll(".seg button").forEach((b) => {
      b.setAttribute("aria-checked", String(b.dataset.text === settings.textSize));
    });
    document.body.classList.toggle("dim-idle", settings.dimIdle);
    document.body.classList.toggle("mark-two", settings.markTwo);
    syncWakeLock();
  }

  // 只有值變了才寫入畫面，減少重繪
  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }
  function setHTML(node, html) {
    if (node.innerHTML !== html) node.innerHTML = html;
  }

  // ---------------- 行車狀態 ----------------
  const THRESHOLDS = [500, 300, 100];
  const state = {
    mode: null, // "demo" | "gps"
    speed: null, // km/h
    distance: null, // 公尺，到下一個測速點
    limit: null,
    alerted: new Set(), // 這個測速點已經提醒過的距離
  };

  function levelOf(d) {
    if (d == null) return 0;
    if (d <= 100) return 3;
    if (d <= 300) return 2;
    if (d <= 500) return 1;
    return 0;
  }

  function render() {
    const level = levelOf(state.distance);
    if (hud.dataset.level !== String(level)) hud.dataset.level = level;

    const over = level > 0 && state.speed != null && state.limit != null && state.speed > state.limit;
    hud.classList.toggle("is-over", over);

    if (settings.showSpeed) setText(el.speed, state.speed == null ? "--" : String(Math.round(state.speed)));
    if (settings.showLimit) setText(el.limit, state.limit == null ? "--" : String(state.limit));
    if (settings.showDistance) {
      const d = state.distance;
      if (d == null) setHTML(el.dist, "--");
      else if (d >= 1000) setHTML(el.dist, `${(d / 1000).toFixed(1)}<small>km</small>`);
      else setHTML(el.dist, `${Math.max(0, Math.round(d / 10) * 10)}<small>m</small>`);
    }
    if (settings.showClock) {
      const now = new Date();
      setText(el.clock, `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`);
    }
  }

  // 經過 500 / 300 / 100 公尺時各提醒一次
  function checkAlerts() {
    if (state.distance == null) return;
    for (const t of THRESHOLDS) {
      if (state.distance <= t && !state.alerted.has(t)) {
        // 一次跳過好幾個門檻時，只提醒最近的那個
        THRESHOLDS.filter((x) => x >= t).forEach((x) => state.alerted.add(x));
        alertAt(t);
        break;
      }
    }
  }

  function alertAt(meters) {
    if (settings.beep) beep(meters <= 100 ? 2 : 1);
    if (settings.vibrate && navigator.vibrate) navigator.vibrate(meters <= 100 ? [200, 100, 200] : 200);
    if (settings.voice) {
      const limitText = state.limit ? `，速限 ${state.limit}` : "";
      speak(`前方 ${meters} 公尺，測速照相${limitText}`);
    }
  }

  // ---------------- 聲音 ----------------
  let audioCtx = null;
  function unlockAudio() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
    } catch { audioCtx = null; }
    // iPhone 要在使用者點擊時先講一次話，之後才能自動播報
    if ("speechSynthesis" in window) {
      const u = new SpeechSynthesisUtterance("");
      speechSynthesis.speak(u);
    }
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
  function speak(text) {
    if (!("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-TW";
    u.rate = 1.05;
    speechSynthesis.speak(u);
  }

  // ---------------- 螢幕常亮 ----------------
  let wakeLock = null;
  async function syncWakeLock() {
    const want = settings.wakeLock && state.mode && document.visibilityState === "visible";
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

  function newSimCamera() {
    state.distance = 900 + Math.random() * 1300;
    state.limit = LIMITS[Math.floor(Math.random() * LIMITS.length)];
    state.alerted.clear();
    // 有時候會開快一點，看超速效果
    sim.target = state.limit + (Math.random() < 0.35 ? 8 + Math.random() * 10 : -12 + Math.random() * 10);
  }

  function startDemo() {
    state.speed = 40;
    newSimCamera();
    setGps("ok");
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      const dt = ((now - last) / 1000) * SIM_SPEEDUP;
      last = now;
      // 車速慢慢接近目標，加一點抖動
      state.speed += (sim.target - state.speed) * Math.min(1, dt * 0.15) + (Math.random() - 0.5) * 0.8;
      state.speed = Math.max(0, state.speed);
      state.distance -= (state.speed / 3.6) * dt;
      if (state.distance < -40) newSimCamera();
      checkAlerts();
      render();
    }, 250);
  }

  // ---------------- GPS ----------------
  let lastFix = null;
  function startGps() {
    state.distance = null;
    state.limit = null;
    if (!("geolocation" in navigator)) {
      setGps("bad");
      toast("這台裝置不支援定位");
      return;
    }
    navigator.geolocation.watchPosition(
      (pos) => {
        setGps("ok");
        let kmh = pos.coords.speed != null && pos.coords.speed >= 0 ? pos.coords.speed * 3.6 : null;
        // 有些裝置不給速度，用兩次定位的距離自己算
        if (kmh == null && lastFix) {
          const sec = (pos.timestamp - lastFix.timestamp) / 1000;
          if (sec > 0) kmh = (haversine(lastFix.coords, pos.coords) / sec) * 3.6;
        }
        lastFix = pos;
        state.speed = kmh == null ? null : kmh < 3 ? 0 : kmh;
        render();
      },
      (err) => {
        setGps("bad");
        toast(err.code === 1 ? "沒有定位權限，請到瀏覽器設定開啟" : "暫時抓不到 GPS 訊號");
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }
    );
    setInterval(render, 15000); // 時鐘
  }

  function haversine(a, b) {
    const R = 6371000;
    const rad = (x) => (x * Math.PI) / 180;
    const dLat = rad(b.latitude - a.latitude);
    const dLng = rad(b.longitude - a.longitude);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function setGps(status) {
    el.gps.classList.toggle("is-ok", status === "ok");
    el.gps.classList.toggle("is-bad", status === "bad");
  }

  // ---------------- 一鍵標記（10 秒內可復原） ----------------
  let undo = null; // { id, btn, timer, left }

  function loadMarks() {
    try { return JSON.parse(localStorage.getItem(MARKS_KEY) || "[]"); } catch { return []; }
  }
  function saveMarks(list) {
    localStorage.setItem(MARKS_KEY, JSON.stringify(list));
  }

  function onMarkButton(btn) {
    if (undo && undo.btn === btn) return doUndo();
    if (undo) endUndo();

    const mark = {
      id: Date.now().toString(36),
      type: btn.dataset.type,
      time: new Date().toISOString(),
      speed: state.speed == null ? null : Math.round(state.speed),
      lat: lastFix ? lastFix.coords.latitude : null,
      lng: lastFix ? lastFix.coords.longitude : null,
      heading: lastFix ? lastFix.coords.heading : null,
      confirmed: false,
      demo: state.mode === "demo",
    };
    const list = loadMarks();
    list.push(mark);
    saveMarks(list);

    hud.classList.remove("flash-ok");
    void hud.offsetWidth; // 讓動畫可以重播
    hud.classList.add("flash-ok");
    if (settings.voice) speak("已標記");
    else if (settings.beep) beep(1);

    const label = btn.innerHTML;
    undo = { id: mark.id, btn, label, left: 10, timer: null };
    btn.classList.add("is-undo");
    const tick = () => {
      setHTML(btn, `<span>復原</span><small>${undo.left} 秒內可取消</small>`);
      if (undo.left-- <= 0) endUndo();
    };
    tick();
    undo.timer = setInterval(tick, 1000);
  }

  function doUndo() {
    saveMarks(loadMarks().filter((m) => m.id !== undo.id));
    endUndo();
    if (settings.voice) speak("已取消");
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
    buildCoverage();
    document.querySelectorAll(".seg button").forEach((b) => {
      b.addEventListener("click", () => {
        settings.textSize = b.dataset.text;
        saveSettings();
        applySettings();
      });
    });
  }
  function refreshSubRows() {
    document.querySelectorAll(".set-row[data-parent]").forEach((row) => {
      row.classList.toggle("is-disabled", !settings[row.dataset.parent]);
    });
  }

  // 雛型示意數字（不是真實資料）
  const COVERAGE = [
    ["基隆市", 38, 6, null, "2026-11-30"], ["臺北市", 142, 64, 2, "2026-12-01"],
    ["新北市", 236, 51, 5, "2026-12-01"], ["桃園市", 188, 40, 3, "2026-11-29"],
    ["新竹市", 41, 12, null, "2026-11-28"], ["新竹縣", 67, 9, 2, "2026-11-28"],
    ["苗栗縣", 74, 14, 1, "2026-11-20"], ["臺中市", 215, 58, 4, "2026-12-01"],
    ["彰化縣", 121, 22, 1, "2026-11-27"], ["南投縣", 83, "—", 2, "2026-11-15"],
    ["雲林縣", 92, 11, null, "2026-11-26"], ["嘉義市", 29, 8, null, "2026-11-25"],
    ["嘉義縣", 77, "—", 1, "2026-11-10"], ["臺南市", 198, 47, 3, "2026-11-30"],
    ["高雄市", 241, 62, 4, "2026-12-01"], ["屏東縣", 104, 16, 2, "2026-11-22"],
    ["宜蘭縣", 69, 13, 3, "2026-11-29"], ["花蓮縣", 52, 18, 3, "2026-11-28"],
    ["臺東縣", 41, "—", "PDF", "2026-10-02"], ["澎湖縣", 18, 4, null, "2026-11-01"],
    ["金門縣", 12, 6, 2, "2026-11-30"], ["連江縣", 3, "—", null, "2026-08-14"],
  ];
  function buildCoverage() {
    const today = new Date();
    const cell = (v) => {
      if (v == null || v === "—") return `<span class="is-none">—</span>`;
      if (typeof v === "string") return `<span class="is-warn">${v}無座標</span>`;
      return `<span>${v}</span>`;
    };
    $(".cov-list").innerHTML = COVERAGE.map(([name, fixed, tech, section, date]) => {
      const old = (today - new Date(date)) / 86400000 > 45;
      return `<div class="cov-row"><span>${name}</span>${cell(fixed)}${cell(tech)}${cell(section)}
        <span class="cov-date${old ? " is-old" : ""}">${date.slice(5).replace("-", "/")}${old ? " ⚠" : ""}</span></div>`;
    }).join("");
  }

  function openSettings() {
    setText($(".set-mark-count"), `${loadMarks().length} 個`);
    el.settings.hidden = false;
  }
  $(".hud-gear").addEventListener("click", openSettings);
  $(".set-close").addEventListener("click", () => (el.settings.hidden = true));
  $(".set-check").addEventListener("click", (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "檢查中…";
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = "立即檢查更新";
      const now = new Date();
      setText($(".set-last-check"), `${now.getMonth() + 1}/${now.getDate()} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}・已是最新（示意）`);
      toast("資料已是最新（示意）");
    }, 900);
  });

  // ---------------- 提示 ----------------
  let toastTimer;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add("is-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("is-show"), 2200);
  }

  // ---------------- 開始 ----------------
  el.start.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      unlockAudio();
      state.mode = btn.dataset.mode;
      setText(el.mode, state.mode === "demo" ? "模擬行車" : "");
      el.start.hidden = true;
      syncWakeLock();
      if (state.mode === "demo") startDemo();
      else startGps();
    });
  });

  buildSettings();
  applySettings();
  render();
  (window.nightOwlSplashDone || Promise.resolve()).then(() => {
    el.start.hidden = false;
  });
})();
