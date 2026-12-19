-- 推播地址（每台允許通知的裝置一筆）
CREATE TABLE push_subs (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
-- 待發的提醒
CREATE TABLE reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  remind_at INTEGER NOT NULL,   -- 毫秒時間戳
  event_at INTEGER NOT NULL,
  page_url TEXT,
  sent INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_reminders_due ON reminders (sent, remind_at);
-- 公佈欄：存進 Notion 的紀錄（只留 7 天）
CREATE TABLE saved (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  db TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT,
  saved_at INTEGER NOT NULL
);
-- 整理庫：存進知識庫、專案庫、任務庫的項目（kind：knowledge／project／task）（只留 7 天，和公佈欄分開，撕公佈欄不影響這裡）
CREATE TABLE organize (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  url TEXT,
  saved_at INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'knowledge'
);
-- 整理庫的附加紀錄：在 APP 打開過的時間、手動改回「還沒整理」的時間
CREATE TABLE organize_meta (
  id INTEGER PRIMARY KEY,
  opened_at INTEGER,
  reset_at INTEGER,
  done_at INTEGER
);
