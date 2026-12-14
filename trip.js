// 夜梟 每趟回顧卡：按「結束」後顯示這趟的距離、時間、最高速、經過幾個測速點、超速幾次、守法分數
// 可以存成圖片、分享到 LINE 等；資料只在手機上（最後一趟存在 localStorage，設定頁可以再看）
// 對外：window.NightOwlTrip = { show(trip), last() }
window.NightOwlTrip = (() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const KEY = "nightowl.lastTrip";
  const box = $("#trip");

  // 分數：100 分起算，接近測速點時超速一次扣 10、區間平均超速一次扣 15，最低 0
  const scoreOf = (t) => Math.max(0, 100 - t.over * 10 - t.secOver * 15);
  const verdict = (s) => (s >= 100 ? "滿分！一路守法" : s >= 80 ? "很不錯，再放慢一點點" : s >= 60 ? "有幾次太快了" : "下次慢一點，平安最重要");

  const pad = (n) => String(n).padStart(2, "0");
  const hm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const md = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()}`; };
  function dur(ms) {
    const m = Math.max(1, Math.round(ms / 60000));
    return m >= 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分` : `${m} 分鐘`;
  }
  const km = (m) => (m >= 10000 ? (m / 1000).toFixed(0) : (m / 1000).toFixed(1));

  function rows(t) {
    return [
      ["距離", `${km(t.dist)}`, "公里"],
      ["時間", dur(t.end - t.start), ""],
      ["最高速", t.max == null ? "--" : String(Math.round(t.max)), "km/h"],
      ["經過測速點", String(t.cams), "處"],
      ["接近測速點超速", String(t.over), "次"],
      ["區間平均超速", String(t.secOver), "次"],
    ];
  }

  let current = null;
  function show(t) {
    if (!t) return;
    current = t;
    const s = scoreOf(t);
    $(".trip-when").textContent = `${md(t.start)} ${hm(t.start)} – ${hm(t.end)}`;
    $(".trip-score b").textContent = String(s);
    $(".trip-score").classList.toggle("is-low", s < 80);
    $(".trip-verdict").textContent = verdict(s);
    $(".trip-grid").innerHTML = rows(t).map(([k, v, u]) => `<div><small>${k}</small><b>${v}<i>${u}</i></b></div>`).join("");
    box.hidden = false;
  }

  function save(t) {
    try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { /* 無痕模式 */ }
  }
  function last() {
    try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; }
  }

  // ---------------- 存成圖片 ----------------
  function draw(t) {
    const W = 1080, H = 1350;
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d");
    const font = (px, w = 400) => `${w} ${px}px system-ui, -apple-system, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
    g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
    // 上方：夜梟、日期
    g.textAlign = "center";
    g.fillStyle = "#ffb43a"; g.font = font(64, 700); g.fillText("夜梟 NightOwl", W / 2, 130);
    g.fillStyle = "#d3c7b2"; g.font = font(38); g.fillText(`${md(t.start)} ${hm(t.start)} – ${hm(t.end)}　這趟行程`, W / 2, 200);
    // 分數
    const s = scoreOf(t);
    g.strokeStyle = s < 80 ? "#ff4b3a" : "#3ee27f"; g.lineWidth = 14;
    g.beginPath(); g.arc(W / 2, 420, 150, 0, Math.PI * 2); g.stroke();
    g.fillStyle = s < 80 ? "#ff4b3a" : "#3ee27f"; g.font = font(150, 700); g.textBaseline = "middle"; g.fillText(String(s), W / 2, 425);
    g.textBaseline = "alphabetic";
    g.fillStyle = "#d3c7b2"; g.font = font(34); g.fillText("守法分數", W / 2, 620);
    g.fillStyle = "#f4efe6"; g.font = font(44, 600); g.fillText(verdict(s), W / 2, 690);
    // 數據：兩欄三列
    rows(t).forEach(([k, v, u], i) => {
      const x = i % 2 ? W * 0.73 : W * 0.27, y = 800 + Math.floor(i / 2) * 170;
      g.fillStyle = "#d3c7b2"; g.font = font(34); g.fillText(k, x, y);
      g.fillStyle = "#ffb43a"; g.font = font(78, 700);
      const vw = g.measureText(v).width;
      g.font = font(34); const uw = u ? g.measureText(" " + u).width : 0;
      g.font = font(78, 700); g.textAlign = "left"; g.fillText(v, x - (vw + uw) / 2, y + 90);
      g.fillStyle = "#d3c7b2"; g.font = font(34); if (u) g.fillText(" " + u, x - (vw + uw) / 2 + vw, y + 90);
      g.textAlign = "center";
    });
    g.fillStyle = "#6b4a17"; g.fillRect(140, 1290 - 40, W - 280, 2);
    g.fillStyle = "#d09440"; g.font = font(30); g.fillText("h73467-cpu.github.io/speedcam", W / 2, 1300);
    return new Promise((ok) => c.toBlob(ok, "image/png"));
  }

  async function shareImage() {
    if (!current) return;
    const blob = await draw(current);
    if (!blob) return window.NightOwl?.toast("圖片產生失敗");
    const name = `夜梟-${md(current.start).replace("/", "-")}.png`;
    const file = new File([blob], name, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "夜梟 這趟行程" }); return; }
      catch (e) { if (e && e.name === "AbortError") return; }
    }
    // 不能直接分享（電腦瀏覽器）：下載圖片
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    window.NightOwl?.toast("已存成圖片");
  }

  $(".trip-share").addEventListener("click", shareImage);
  $(".trip-ok").addEventListener("click", () => (box.hidden = true));
  const again = $(".set-trip");
  if (again) again.addEventListener("click", () => { const t = last(); t ? show(t) : window.NightOwl?.toast("還沒有行程紀錄"); });

  return {
    // 結束行車時呼叫：太短（不到 500 公尺）不顯示也不存
    show: (t) => { if (!t || t.dist < 500) return false; save(t); show(t); return true; },
    last,
  };
})();
