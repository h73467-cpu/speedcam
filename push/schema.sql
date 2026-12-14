-- 夜梟 計時提醒：npx wrangler d1 execute nightowl-push --remote --file=schema.sql
-- timers：一個計時一筆（id、token 由手機隨機產生；token 用來取消／延長）
CREATE TABLE IF NOT EXISTS timers (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  end_at INTEGER NOT NULL,      -- 到期時間（毫秒）
  label TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL
);
-- jobs：要送的通知（warn = 到期前 10 分鐘、end = 到期），送完就刪
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (id, kind)
);
CREATE INDEX IF NOT EXISTS jobs_at ON jobs (at);
