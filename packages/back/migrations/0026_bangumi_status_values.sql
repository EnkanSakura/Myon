-- 追番状态枚举对齐 Bangumi 官方五态：wish / collect / do / on_hold / dropped。
-- 0001_init 建表时对 status 加了 CHECK (status IN ('watching', 'watched', 'wish', 'paused'))，
-- SQLite 不支持原地改 CHECK 约束，因此在 defer_foreign_keys 保护下重建 bangumi_shows 并迁移既有状态值，
-- 避免 DROP TABLE 误触发 bangumi_featured / bangumi_rank_entries 的级联删除或改写外键目标表名。

PRAGMA defer_foreign_keys = ON;

CREATE TABLE bangumi_shows_new (
  id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL DEFAULT 'anime',
  bangumi_id INTEGER,
  title TEXT NOT NULL,
  original_title TEXT,
  name_cn TEXT,
  aliases TEXT,
  author TEXT,
  publisher TEXT,
  studio TEXT,
  meta_synced_at TEXT,
  status TEXT NOT NULL DEFAULT 'wish' CHECK (status IN ('wish', 'collect', 'do', 'on_hold', 'dropped')),
  total_eps INTEGER NOT NULL DEFAULT 0,
  watched_eps INTEGER NOT NULL DEFAULT 0,
  score INTEGER,
  comment TEXT,
  cover_source TEXT,
  next_air_at TEXT,
  cover_key TEXT,
  updated_at TEXT NOT NULL
);

INSERT INTO bangumi_shows_new (
  id,
  subject_type,
  bangumi_id,
  title,
  original_title,
  name_cn,
  aliases,
  author,
  publisher,
  studio,
  meta_synced_at,
  status,
  total_eps,
  watched_eps,
  score,
  comment,
  cover_source,
  next_air_at,
  cover_key,
  updated_at
)
SELECT
  id,
  subject_type,
  bangumi_id,
  title,
  original_title,
  name_cn,
  aliases,
  author,
  publisher,
  studio,
  meta_synced_at,
  CASE status
    WHEN 'watching' THEN 'do'
    WHEN 'watched' THEN 'collect'
    WHEN 'paused' THEN 'on_hold'
    WHEN 'wish' THEN 'wish'
    WHEN 'collect' THEN 'collect'
    WHEN 'do' THEN 'do'
    WHEN 'on_hold' THEN 'on_hold'
    WHEN 'dropped' THEN 'dropped'
    ELSE 'wish'
  END,
  total_eps,
  watched_eps,
  score,
  comment,
  cover_source,
  next_air_at,
  cover_key,
  updated_at
FROM bangumi_shows;

DROP TABLE bangumi_shows;

ALTER TABLE bangumi_shows_new RENAME TO bangumi_shows;

CREATE INDEX idx_bangumi_status ON bangumi_shows (status, next_air_at);
CREATE INDEX IF NOT EXISTS idx_bangumi_subject_type ON bangumi_shows (subject_type);
