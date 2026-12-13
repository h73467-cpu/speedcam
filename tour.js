// 夜梟 第一次使用導覽（三張卡片，約 30 秒看完）
// 1. 夜梟做什麼  2. 為什麼要定位（可當場允許）  3. 加到手機主畫面（iPhone／Android 分頁，附示意圖）
// - 第一次安裝、開機畫面結束後自動出現（app.js 判斷）；設定頁「使用導覽」可以再看
// - 示意圖是自己畫的簡圖（SVG），不是手機截圖：標出要按哪個按鈕、選哪一項
// - Android Chrome 有給安裝提示（beforeinstallprompt）時，多一顆「立即安裝」一鍵安裝
// 對外：window.NightOwlTour = { open }
window.NightOwlTour = (() => {
  const App = window.NightOwl;
  const $ = (sel, root = document) => root.querySelector(sel);
  const box = $("#tour");
  const DONE_KEY = "nightowl.tour.v1";

  const ua = navigator.userAgent;
  const isIOS = /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/.test(ua);
  const installed = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;

  // Android Chrome：先把安裝提示留著，使用者按「立即安裝」時才跳
  let installEvt = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvt = e;
    if (!box.hidden) render();
  });
  window.addEventListener("appinstalled", () => {
    installEvt = null;
    if (!box.hidden) render();
  });

  // ---------------- 示意圖（SVG 簡圖） ----------------
  const AMB = "#ffb43a", LINE = "#5a5040", TXT = "#f4efe6", DIM = "#a89d89", GRN = "#3ee27f";
  const svg = (w, h, body) => `<svg class="tour-pic" viewBox="0 0 ${w} ${h}" role="img" aria-hidden="true">${body}</svg>`;
  const hl = (cx, cy, r = 17) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${AMB}" stroke-width="3"/><circle cx="${cx}" cy="${cy}" r="${r + 6}" fill="none" stroke="${AMB}" stroke-opacity=".35" stroke-width="2"/>`;
  const t = (x, y, s, size = 13, fill = TXT, anchor = "start", weight = 400) =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}" dominant-baseline="central">${s}</text>`;
  const phone = (inner) => `<rect x="60" y="4" width="160" height="132" rx="16" fill="#0b0906" stroke="${LINE}" stroke-width="2"/>${inner}`;
  // 分享圖示：上方開口的方框＋往上的箭頭
  const shareIco = (x, y, c = TXT) => `<g fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M${x - 6} ${y - 3}h-3v12h18v-12h-3"/><path d="M${x} ${y + 3}v-14M${x - 5} ${y - 6}l5-5 5 5"/></g>`;
  const plusSq = (x, y, c = AMB) => `<g fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"><rect x="${x - 8}" y="${y - 8}" width="16" height="16" rx="4"/><path d="M${x} ${y - 4}v8M${x - 4} ${y}h8"/></g>`;
  const owlIcon = (x, y, s = 34) => `<image href="icons/icon-192.png" x="${x}" y="${y}" width="${s}" height="${s}" style="clip-path: inset(0 round 8px)"/>`;
  const homeScreen = () => svg(280, 140, phone(`
    ${[0, 1, 2].map((i) => `<rect x="${84 + i * 42}" y="22" width="30" height="30" rx="8" fill="#1c1813"/>`).join("")}
    <rect x="84" y="70" width="30" height="30" rx="8" fill="#1c1813"/>
    ${owlIcon(124, 68)}${hl(141, 85, 24)}
    ${t(141, 114, "夜梟", 12, TXT, "middle")}`));

  const PICS = {
    what: () => svg(280, 140, `
      <rect x="20" y="10" width="240" height="120" rx="16" fill="#000" stroke="${LINE}" stroke-width="2"/>
      ${t(84, 62, "62", 58, GRN, "middle", 300)}${t(84, 100, "km/h", 11, GRN, "middle")}
      <rect x="160" y="30" width="78" height="40" rx="8" fill="none" stroke="#d09440" stroke-width="2.5"/>
      ${t(172, 50, "限", 13, "#d09440")}${t(214, 50, "70", 22, AMB, "middle", 700)}
      ${t(160, 92, "300", 22, AMB, "start")}${t(200, 95, "m", 12, "#d09440")}
      ${t(160, 114, "測速照相", 12, "#ffd27a")}`),
    gps: () => svg(280, 140, `
      <circle cx="140" cy="66" r="52" fill="none" stroke="${LINE}" stroke-width="2" stroke-dasharray="4 6"/>
      <path d="M140 30a22 22 0 0 0-22 22c0 16 22 40 22 40s22-24 22-40a22 22 0 0 0-22-22Zm0 30a8 8 0 1 1 0-16 8 8 0 0 1 0 16Z" fill="#3a8bff"/>
      <g transform="translate(196 92)"><rect x="-11" y="-4" width="22" height="18" rx="3" fill="${AMB}"/><path d="M-6-4v-5a6 6 0 0 1 12 0v5" fill="none" stroke="${AMB}" stroke-width="2.5"/></g>
      ${t(140, 128, "位置只在手機裡用，不會上傳", 12, DIM, "middle")}`),
    // iPhone：1 分享鈕 → 2 加入主畫面 → 3 主畫面上的夜梟
    ios1: () => svg(280, 140, phone(`
      <rect x="72" y="16" width="136" height="20" rx="10" fill="#1c1813"/>${t(140, 26, "h73467-cpu.github.io", 9, DIM, "middle")}
      <rect x="60" y="104" width="160" height="32" fill="#16130f"/>
      ${t(84, 120, "‹", 20, DIM, "middle")}${t(110, 120, "›", 20, DIM, "middle")}
      ${shareIco(140, 121, AMB)}${hl(140, 120)}
      <rect x="164" y="113" width="13" height="13" rx="2" fill="none" stroke="${DIM}" stroke-width="2"/>
      ${t(198, 120, "⋯", 16, DIM, "middle")}`)),
    ios2: () => svg(280, 140, phone(`
      <rect x="66" y="30" width="148" height="100" rx="12" fill="#1c1813"/>
      ${t(80, 48, "拷貝", 12, DIM)}<line x1="76" y1="60" x2="204" y2="60" stroke="${LINE}"/>
      ${t(80, 72, "加入書籤", 12, DIM)}<line x1="76" y1="84" x2="204" y2="84" stroke="${LINE}"/>
      <rect x="70" y="88" width="140" height="26" rx="8" fill="#3a2604" stroke="${AMB}" stroke-width="2"/>
      ${t(80, 101, "加入主畫面", 13, TXT, "start", 700)}${plusSq(194, 101)}`)),
    ios3: () => svg(280, 140, phone(`
      <rect x="66" y="12" width="148" height="30" fill="none"/>
      ${t(76, 24, "取消", 12, DIM)}${t(140, 24, "加入主畫面", 12, TXT, "middle", 700)}${t(196, 24, "加入", 13, AMB, "middle", 700)}${hl(196, 24, 15)}
      ${owlIcon(76, 48, 36)}${t(122, 66, "夜梟", 14, TXT, "start", 600)}
      <line x1="76" y1="96" x2="204" y2="96" stroke="${LINE}"/>`)),
    // Android Chrome：1 右上 ⋮ → 2 加到主畫面／安裝應用程式 → 3 安裝
    and1: () => svg(280, 140, phone(`
      <rect x="70" y="14" width="114" height="22" rx="11" fill="#1c1813"/>${t(127, 25, "h73467-cpu.github.io", 9, DIM, "middle")}
      <g fill="${AMB}"><circle cx="202" cy="18" r="2.6"/><circle cx="202" cy="25" r="2.6"/><circle cx="202" cy="32" r="2.6"/></g>${hl(202, 25, 14)}
      <rect x="76" y="50" width="128" height="10" rx="5" fill="#1c1813"/><rect x="76" y="68" width="96" height="10" rx="5" fill="#1c1813"/>`)),
    and2: () => svg(280, 140, phone(`
      <rect x="104" y="12" width="110" height="118" rx="10" fill="#1c1813"/>
      ${t(114, 30, "新分頁", 12, DIM)}${t(114, 52, "書籤", 12, DIM)}${t(114, 74, "分享…", 12, DIM)}
      <rect x="106" y="86" width="106" height="28" rx="6" fill="#3a2604" stroke="${AMB}" stroke-width="2"/>
      ${t(114, 100, "加到主畫面", 12, TXT, "start", 700)}`)),
    and3: () => svg(280, 140, phone(`
      <rect x="72" y="34" width="136" height="76" rx="12" fill="#1c1813"/>
      ${owlIcon(84, 44, 28)}${t(120, 58, "安裝應用程式？", 11, TXT, "start", 700)}
      ${t(150, 94, "取消", 12, DIM, "middle")}${t(188, 94, "安裝", 13, AMB, "middle", 700)}${hl(188, 94, 15)}`)),
    home: homeScreen,
  };

  // ---------------- 卡片內容 ----------------
  const step = (n, pic, html) => `<li class="tour-step"><b class="tour-num">${n}</b><div>${PICS[pic]()}<p>${html}</p></div></li>`;

  function installCard() {
    if (installed()) {
      return `<h2>已經在主畫面了</h2>${PICS.home()}<p class="tour-lead">你現在就是從主畫面打開的夜梟，全螢幕、不會被網址列擋住。</p>`;
    }
    const tab = osTab;
    const tabs = `<div class="seg tour-os" role="tablist">
      <button type="button" role="tab" data-os="ios" aria-checked="${tab === "ios"}">iPhone</button>
      <button type="button" role="tab" data-os="android" aria-checked="${tab === "android"}">Android</button></div>`;
    const ios = `<ol class="tour-steps">
      ${step(1, "ios1", "用 <b>Safari</b> 打開夜梟，按下方的<b>分享</b>按鈕（方框加往上的箭頭）。新版 iOS 要先按右下「⋯」，再按「分享」")}
      ${step(2, "ios2", "往下滑，選<b>加入主畫面</b>（看不到就按最下面的「編輯動作」或「更多」）")}
      ${step(3, "ios3", "確認名字是「夜梟」，按右上的<b>加入</b>")}
      ${step(4, "home", "之後從主畫面的夜梟圖示打開：全螢幕、比較不會被系統關掉")}</ol>
      <p class="tour-note">iPhone 上的 Chrome（iOS 16.4 以後）也可以：按網址列旁的分享按鈕，一樣選「加入主畫面」。主畫面的夜梟和 Safari 裡的資料是分開的，自建標記要在同一個地方用。</p>`;
    const android = `<ol class="tour-steps">
      ${installEvt ? `<li class="tour-quick"><button type="button" class="start-primary tour-install">立即安裝到主畫面</button><small>一鍵安裝；沒反應再照下面的步驟</small></li>` : ""}
      ${step(1, "and1", "用 <b>Chrome</b> 打開夜梟，按右上角的<b>⋮</b>")}
      ${step(2, "and2", "選<b>加到主畫面</b>（有些手機寫「安裝應用程式」）")}
      ${step(3, "and3", "按<b>安裝</b>（或「新增」）")}
      ${step(4, "home", "之後從主畫面的夜梟圖示打開：全螢幕、比較不會被系統關掉")}</ol>
      <p class="tour-note">Samsung 網際網路：按下方的「≡」→「新增頁面至」→「主畫面」。</p>`;
    return `<h2>加到手機主畫面</h2><p class="tour-lead">像一般 App 一樣從主畫面打開，全螢幕、沒有網址列，開車時比較好用。</p>${tabs}${tab === "ios" ? ios : android}`;
  }

  const CARDS = [
    () => `<h2>夜梟是什麼</h2>${PICS.what()}
      <ul class="tour-list">
        <li>接近<b>測速照相、區間測速、路口科技執法</b>時，貓頭鷹叫聲＋語音提醒；最後 100 公尺「嘟、嘟」倒數</li>
        <li>車速是<b class="tour-g">綠色</b>，超速變<b class="tour-r">紅色</b>；貓頭鷹眼睛越睜越大＝越接近</li>
        <li>「記住這裡」：停車處、飯店、登山口，之後箭頭帶你回去</li>
        <li>免費、沒有廣告、不用註冊</li>
      </ul>`,
    () => `<h2>為什麼要定位</h2>${PICS.gps()}
      <ul class="tour-list">
        <li>靠 GPS 知道<b>車速</b>和<b>前方</b>有沒有測速點</li>
        <li>位置只在手機裡計算，<b>不會上傳</b>到任何地方</li>
        <li>開車時夜梟要<b>開在畫面上</b>：iPhone 鎖螢幕或切到別的 App 就不會提醒（網頁 App 的限制）</li>
      </ul>
      <button type="button" class="set-btn tour-locate">${locState === "ok" ? "已允許定位 ✓" : "現在允許定位"}</button>
      ${locState === "denied" ? `<p class="tour-note tour-warn">定位被拒絕了：請到手機的「設定 → 隱私權 → 定位服務」（Android：網站設定 → 位置）允許夜梟。</p>` : ""}`,
    installCard,
  ];

  let page = 0;
  let osTab = isAndroid ? "android" : "ios";
  let locState = null; // null / "ok" / "denied"

  function render() {
    const last = page === CARDS.length - 1;
    $(".tour-body", box).innerHTML = CARDS[page]();
    $(".tour-dots", box).innerHTML = CARDS.map((_, i) => `<i class="${i === page ? "is-on" : ""}"></i>`).join("");
    $(".tour-next", box).textContent = last ? "開始使用" : "下一步";
    $(".tour-skip", box).hidden = last;
    $(".tour-prev", box).hidden = page === 0;
    $(".tour-body", box).scrollTop = 0;
  }

  box.addEventListener("click", async (e) => {
    const os = e.target.closest("[data-os]");
    if (os) { osTab = os.dataset.os; render(); return; }
    if (e.target.closest(".tour-install") && installEvt) {
      const evt = installEvt;
      installEvt = null;
      try { await evt.prompt(); await evt.userChoice; } catch { /* 使用者關掉 */ }
      render();
      return;
    }
    if (e.target.closest(".tour-locate")) {
      if (!("geolocation" in navigator)) return App.toast("這支手機不能定位");
      navigator.geolocation.getCurrentPosition(
        () => { locState = "ok"; render(); },
        (err) => { locState = err.code === 1 ? "denied" : "ok"; if (err.code !== 1) App.toast("已允許，GPS 訊號稍後就會抓到"); render(); },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
      );
    }
  });
  $(".tour-next", box).addEventListener("click", () => (page < CARDS.length - 1 ? (page++, render()) : close()));
  $(".tour-prev", box).addEventListener("click", () => { if (page > 0) { page--; render(); } });
  $(".tour-skip", box).addEventListener("click", close);

  function open() {
    page = 0;
    render();
    box.hidden = false;
  }
  function close() {
    box.hidden = true;
    try { localStorage.setItem(DONE_KEY, "1"); } catch { /* 無痕模式 */ }
  }
  const done = () => { try { return !!localStorage.getItem(DONE_KEY); } catch { return true; } };

  $(".set-tour")?.addEventListener("click", open);
  return { open, done, isIOS };
})();
