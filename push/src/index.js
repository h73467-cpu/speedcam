// 夜梟 計時提醒推播：手機設定計時 → 這裡記下兩個時間（到期前 10 分鐘、到期）→ 每分鐘檢查，到了就送 Web Push
// 不存位置；送完最後一則、取消、或推播代碼失效就刪掉
//
// API（只接受夜梟網站的請求）：
//   PUT    /timer/:id          { token, sub: { endpoint, keys: { p256dh, auth } }, end, label }  新增或改時間
//   DELETE /timer/:id          { token }                                                         取消
//   POST   /timer/:id/extend   { token, minutes }                                                延長（通知上的「延長 1 小時」）
//
// Web Push：VAPID（RFC 8292，ES256 JWT）＋內容加密（RFC 8291，aes128gcm），只用 WebCrypto

const WARN_MS = 10 * 60000;
const MAX_AHEAD_MS = 24 * 3600000; // 最多 24 小時後
// 只送到瀏覽器的推播服務（避免被拿來亂打別的網址）
const PUSH_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com|[a-z0-9.-]+\.push\.apple\.com)$/;

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowed = env.ALLOW_ORIGINS.split(",").includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const cors = {
      "Access-Control-Allow-Origin": allowed ? origin : env.ALLOW_ORIGINS.split(",")[0],
      "Access-Control-Allow-Methods": "PUT, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, "Content-Type": "application/json" } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    if (url.pathname === "/" && req.method === "GET") return json({ ok: true, name: "nightowl-push" });
    if (!allowed) return json({ error: "origin" }, 403);

    const m = url.pathname.match(/^\/timer\/([A-Za-z0-9_-]{16,64})(\/extend)?$/);
    if (!m) return json({ error: "not found" }, 404);
    const id = m[1];
    let body;
    try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
    const token = String(body.token || "");
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return json({ error: "token" }, 400);
    const row = await env.DB.prepare("SELECT token, end_at FROM timers WHERE id = ?").bind(id).first();
    if (row && row.token !== token) return json({ error: "forbidden" }, 403);
    const now = Date.now();

    if (req.method === "DELETE" && !m[2]) {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM jobs WHERE id = ?").bind(id),
        env.DB.prepare("DELETE FROM timers WHERE id = ?").bind(id),
      ]);
      return json({ ok: true });
    }

    if (req.method === "POST" && m[2]) {
      if (!row) return json({ error: "gone" }, 404);
      const minutes = Math.round(Number(body.minutes));
      if (!(minutes >= 5 && minutes <= 240)) return json({ error: "minutes" }, 400);
      const end = Math.max(row.end_at, now) + minutes * 60000;
      if (end - now > MAX_AHEAD_MS) return json({ error: "too far" }, 400);
      await schedule(env, id, end);
      return json({ ok: true, end });
    }

    if (req.method === "PUT" && !m[2]) {
      const end = Math.round(Number(body.end));
      if (!(end > now && end - now <= MAX_AHEAD_MS)) return json({ error: "end" }, 400);
      const sub = body.sub || {};
      let host = "";
      try { host = new URL(sub.endpoint).hostname; } catch { /* 下面擋 */ }
      if (!String(sub.endpoint).startsWith("https://") || !PUSH_HOSTS.test(host)) return json({ error: "endpoint" }, 400);
      const p256dh = String(sub.keys?.p256dh || ""), auth = String(sub.keys?.auth || "");
      if (!/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,32}$/.test(auth)) return json({ error: "keys" }, 400);
      const label = String(body.label || "").slice(0, 40);
      await env.DB.prepare(
        `INSERT INTO timers (id, token, endpoint, p256dh, auth, end_at, label, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label`
      ).bind(id, token, sub.endpoint, p256dh, auth, end, label, now).run();
      await schedule(env, id, end);
      return json({ ok: true, end });
    }
    return json({ error: "method" }, 405);
  },

  // 每分鐘：送出到時間的通知
  async scheduled(_ev, env, ctx) {
    ctx.waitUntil(sendDue(env));
  },
};

async function schedule(env, id, end) {
  const now = Date.now();
  const stmts = [
    env.DB.prepare("UPDATE timers SET end_at = ? WHERE id = ?").bind(end, id),
    env.DB.prepare("DELETE FROM jobs WHERE id = ?").bind(id),
    env.DB.prepare("INSERT INTO jobs (id, kind, at) VALUES (?, 'end', ?)").bind(id, end),
  ];
  if (end - WARN_MS > now + 30000) stmts.push(env.DB.prepare("INSERT INTO jobs (id, kind, at) VALUES (?, 'warn', ?)").bind(id, end - WARN_MS));
  await env.DB.batch(stmts);
}

export async function sendDue(env) {
  const now = Date.now();
  const { results } = await env.DB.prepare(
    `SELECT j.id, j.kind, t.endpoint, t.p256dh, t.auth, t.end_at, t.label FROM jobs j JOIN timers t ON t.id = j.id
     WHERE j.at <= ? ORDER BY j.at LIMIT 200`
  ).bind(now + 20000).all();
  for (const r of results) {
    const payload = JSON.stringify({ id: r.id, kind: r.kind, end: r.end_at, label: r.label });
    let status = 0;
    try {
      const res = await sendPush(env, { endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth }, payload);
      status = res.status;
    } catch (e) {
      console.log("push error", e && e.message);
    }
    const gone = status === 404 || status === 410; // 推播代碼失效（App 刪了、通知權限關了）
    if (status >= 200 && status < 300 || gone || status === 400 || status === 403) {
      await env.DB.prepare("DELETE FROM jobs WHERE id = ? AND kind = ?").bind(r.id, r.kind).run();
    } else {
      console.log("push failed, retry next minute", status); // 5xx、429：下一分鐘再試
    }
    if (gone) await env.DB.prepare("DELETE FROM jobs WHERE id = ?").bind(r.id).run();
  }
  // 沒有待送通知、而且到期超過 1 小時的計時刪掉（延長用的 token 也一起消失）
  await env.DB.prepare("DELETE FROM timers WHERE end_at < ? AND id NOT IN (SELECT id FROM jobs)").bind(now - 3600000).run();
}

// ---------------- Web Push ----------------
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

// RFC 8291：aes128gcm 加密內容
export async function encrypt(p256dhB64, authB64, plaintext) {
  const uaPublic = unb64u(p256dhB64);
  const authSecret = unb64u(authB64);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const data = concat(enc.encode(plaintext), new Uint8Array([2])); // 0x02：最後一個 record
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, data));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = 65;
  return concat(header, asPublic, cipher);
}

// RFC 8292：VAPID JWT（ES256）
export async function vapidAuth(env, endpoint) {
  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${env.VAPID_PUBLIC}`;
}

export async function sendPush(env, sub, payload) {
  const body = await encrypt(sub.p256dh, sub.auth, payload);
  return fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidAuth(env, sub.endpoint),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "1800", // 手機 30 分鐘內沒連上就不送了（過期的提醒沒意義）
      Urgency: "high",
    },
    body,
  });
}
