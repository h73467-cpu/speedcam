// 夜梟 分享標記：產生連結／QR Code，對方打開就能匯入
// 分享內容放在網址 # 後面，不會傳到任何伺服器（連 GitHub 都收不到）。
// 格式：#share=<版本><base64url>；版本 2 = deflate 壓縮的 JSON，1 = 沒壓縮（舊瀏覽器）
// JSON：[[id, 類型(0 固定/1 移動/2 科技執法；舊版收到 2 會當成固定), 緯度×1e5, 經度×1e5, 方向, 速限, 註記, 標記時間(分鐘), 最後看到(分鐘), 次數, 已確認(0/1)], …]
// 對外：window.NightOwlShare = { open(ids?), receive(text) }
window.NightOwlShare = (() => {
  "use strict";

  const App = window.NightOwl;
  const Marks = window.NightOwlMarks;
  const $ = (sel, root = document) => root.querySelector(sel);
  const BASE = location.origin + location.pathname;
  const QR_MAX = 1400; // 網址再長，手機螢幕上的 QR Code 太密很難掃

  // ---------------- 編碼 ----------------
  const toMin = (iso) => Math.round(new Date(iso).getTime() / 60000);
  const fromMin = (n) => new Date(n * 60000).toISOString();
  const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

  function pack(m) {
    return [m.id, m.type === "mobile" ? 1 : m.type === "tech" ? 2 : 0, Math.round(m.lat * 1e5), Math.round(m.lng * 1e5),
      m.dir == null ? null : Math.round(m.dir), m.limit ?? null, m.note || "",
      toMin(m.time), toMin(m.lastSeen || m.time), m.count || 1, m.confirmed ? 1 : 0];
  }
  function unpack(a) {
    if (!Array.isArray(a) || a.length < 9) return null;
    const [id, type, lat, lng, dir, limit, note, time, lastSeen, count, confirmed] = a;
    if (typeof id !== "string" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      id: id.slice(0, 40), type: type === 1 ? "mobile" : type === 2 ? "tech" : "fixed",
      lat: lat / 1e5, lng: lng / 1e5,
      dir: Number.isFinite(dir) ? dir % 360 : null,
      limit: Number.isFinite(limit) ? limit : null,
      note: String(note || "").slice(0, 80),
      time: fromMin(time), lastSeen: fromMin(lastSeen || time),
      count: Number.isFinite(count) ? count : 1, confirmed: confirmed === 1,
      heading: null, speed: null,
    };
  }

  async function encode(marks) {
    const json = new TextEncoder().encode(JSON.stringify(marks.map(pack)));
    if ("CompressionStream" in window) {
      try { return "2" + b64url(await pipe(json, new CompressionStream("deflate-raw"))); } catch { /* 用沒壓縮的 */ }
    }
    return "1" + b64url(json);
  }
  async function decode(code) {
    let bytes = unb64url(code.slice(1));
    if (code[0] === "2") {
      if (!("DecompressionStream" in window)) throw new Error("這支手機的瀏覽器太舊，無法讀取分享碼");
      bytes = await pipe(bytes, new DecompressionStream("deflate-raw"));
    } else if (code[0] !== "1") throw new Error("看不懂的分享碼");
    const list = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(list)) throw new Error("看不懂的分享碼");
    return list.map(unpack).filter(Boolean);
  }
  // 從貼上的文字找出分享碼：可以是整個網址，也可以只有分享碼
  function findCode(text) {
    const s = String(text || "").trim();
    const m = s.match(/[#&?]share=([12][A-Za-z0-9_-]+)/) || s.match(/^([12][A-Za-z0-9_-]{8,})$/);
    return m ? m[1] : null;
  }

  // ---------------- 分享 ----------------
  const shareSheet = $("#share");
  let shareUrl = "";
  let qrP = null;
  function loadQr() {
    qrP = qrP || new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = "vendor/qrcode/qrcode.js";
      s.onload = () => ok(window.qrcode);
      s.onerror = () => { qrP = null; fail(new Error("QR Code 元件載入失敗")); };
      document.head.appendChild(s);
    });
    return qrP;
  }

  async function open(ids) {
    const now = Date.now();
    const all = App.loadMarks();
    const list = ids ? all.filter((m) => ids.includes(m.id)) : all.filter((m) => App.markActive(m, now));
    if (!list.length) return App.toast(all.length ? "沒有還在有效期的標記可以分享" : "還沒有標記可以分享");
    const mobile = list.filter((m) => m.type === "mobile").length;
    $(".share-what").textContent = `${list.length} 個測速點` + (mobile ? `（其中移動式 ${mobile} 個）` : "") +
      (ids ? "" : "。已過期的移動式不會分享。");
    shareUrl = `${BASE}#share=${await encode(list)}`;
    const box = $(".share-qr");
    box.innerHTML = "";
    $(".share-toolong").hidden = true;
    shareSheet.hidden = false;
    if (shareUrl.length > QR_MAX) { $(".share-toolong").hidden = false; return; }
    try {
      const qrcode = await loadQr();
      const qr = qrcode(0, "L");
      qr.addData(shareUrl);
      qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 3, scalable: true, alt: "夜梟分享 QR Code" });
    } catch (e) {
      $(".share-toolong").hidden = false;
    }
  }

  async function copy(text, okMsg) {
    try { await navigator.clipboard.writeText(text); App.toast(okMsg); }
    catch { prompt("請長按複製：", text); }
  }
  $(".share-send").addEventListener("click", async () => {
    const text = `夜梟測速點分享：${$(".share-what").textContent.split("。")[0]}，用手機打開連結就能加入`;
    if (navigator.share) {
      try { await navigator.share({ title: "夜梟測速點", text, url: shareUrl }); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    copy(shareUrl, "已複製連結");
  });
  $(".share-copy").addEventListener("click", () => copy(shareUrl, "已複製連結"));
  $(".share-close").addEventListener("click", () => (shareSheet.hidden = true));
  document.querySelectorAll(".do-share").forEach((b) => b.addEventListener("click", () => open()));

  // ---------------- 收到分享 ----------------
  const recvSheet = $("#receive");
  let pending = null; // { code, marks }

  async function receive(text) {
    const code = findCode(text);
    if (!code) return App.toast("找不到分享碼，請貼上夜梟的分享連結");
    try {
      const marks = await decode(code);
      if (!marks.length) throw new Error("分享碼裡沒有測速點");
      pending = { code, marks };
      const mobile = marks.filter((m) => m.type === "mobile").length;
      const mine = new Set(App.loadMarks().map((m) => m.id));
      const known = marks.filter((m) => mine.has(m.id)).length;
      $(".recv-what").textContent = `收到 ${marks.length} 個測速點` + (mobile ? `（其中移動式 ${mobile} 個）` : "") +
        (known ? `，其中 ${known} 個你已經有了，會更新成較新的資料` : "") + "。要加入嗎？";
      // iPhone 的 Safari 和主畫面夜梟資料分開：提示改用分享碼
      const iosBrowser = /iP(hone|ad|od)/.test(navigator.userAgent) && !navigator.standalone;
      $(".recv-ios").hidden = !iosBrowser;
      recvSheet.hidden = false;
    } catch (e) {
      App.toast(e.message.startsWith("這支") || e.message.startsWith("看不懂") || e.message.startsWith("分享碼") ? e.message : "分享碼壞掉了，請對方重新分享");
    }
  }
  $(".recv-add").addEventListener("click", () => {
    if (!pending) return;
    const { added, updated } = Marks.merge(pending.marks);
    recvSheet.hidden = true;
    pending = null;
    App.toast(added || updated ? `已加入：新增 ${added} 個${updated ? `、更新 ${updated} 個` : ""}` : "這些點你都有了");
  });
  $(".recv-cancel").addEventListener("click", () => { recvSheet.hidden = true; pending = null; });
  $(".recv-copy").addEventListener("click", () => pending && copy(pending.code, "已複製分享碼，請到主畫面的夜梟貼上"));

  document.querySelectorAll(".do-paste").forEach((b) => b.addEventListener("click", async () => {
    let text = "";
    try { text = await navigator.clipboard.readText(); } catch { /* 沒權限就請使用者貼 */ }
    if (!findCode(text)) text = prompt("貼上夜梟的分享連結或分享碼：") || "";
    if (text) receive(text);
  }));

  // 用分享連結打開：讀完就把 # 後面清掉，重新整理不會再問一次
  function checkHash() {
    if (!/[#&]share=/.test(location.hash)) return;
    const h = location.hash;
    history.replaceState(null, "", location.pathname + location.search);
    receive(h);
  }
  window.addEventListener("hashchange", checkHash);
  checkHash();

  return { open, receive };
})();
