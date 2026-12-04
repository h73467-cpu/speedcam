// 夜梟 開機畫面控制
// - 底圖載入後至少顯示 MIN_MS，最多 MAX_MS（圖片載入失敗也不會卡住）
// - 點一下畫面可以跳過；網址加 ?splash=hold 可停住畫面方便調整
// - 結束後淡出並移除，觸發 window 事件 "nightowl:splash-done"
//   主程式可用 await window.nightOwlSplashDone 等開機畫面結束
(() => {
  const splash = document.getElementById("splash");
  if (!splash) {
    window.nightOwlSplashDone = Promise.resolve();
    return;
  }

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const MIN_MS = reduceMotion ? 800 : 2200;
  const MAX_MS = 4000;
  const FADE_MS = 500;

  let finished = false;
  let resolveDone;
  window.nightOwlSplashDone = new Promise((r) => (resolveDone = r));

  function finish() {
    if (finished) return;
    finished = true;
    splash.classList.add("is-leaving");
    setTimeout(() => {
      splash.remove();
      window.dispatchEvent(new Event("nightowl:splash-done"));
      resolveDone();
    }, reduceMotion ? 0 : FADE_MS);
  }

  const img = splash.querySelector("img");
  const imgReady =
    !img || img.complete
      ? Promise.resolve()
      : new Promise((r) => {
          img.addEventListener("load", r, { once: true });
          img.addEventListener("error", r, { once: true });
        });

  splash.addEventListener("click", finish);

  // 開發用：網址加 ?splash=hold 讓開機畫面停住（點一下才關閉）
  if (new URLSearchParams(location.search).get("splash") === "hold") return;

  imgReady.then(() => setTimeout(finish, MIN_MS));
  setTimeout(finish, MAX_MS);
})();
