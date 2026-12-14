-- 追番推荐条目与作品排行（全站共用档位，按类别分榜）

CREATE TABLE IF NOT EXISTS bangumi_featured (
  scope TEXT NOT NULL,
  show_id TEXT NOT NULL REFERENCES bangumi_shows(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (scope, show_id)
);

CREATE INDEX IF NOT EXISTS idx_bangumi_featured_scope_pos
  ON bangumi_featured (scope, position);

CREATE TABLE IF NOT EXISTS bangumi_rank_tiers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bangumi_rank_entries (
  show_id TEXT PRIMARY KEY REFERENCES bangumi_shows(id) ON DELETE CASCADE,
  subject_type TEXT NOT NULL,
  tier_id TEXT NOT NULL REFERENCES bangumi_rank_tiers(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bangumi_rank_entries_type_tier_pos
  ON bangumi_rank_entries (subject_type, tier_id, position);

-- 预置默认五档（由高到低），后台可随时自定义数量、名称与顺序
INSERT OR IGNORE INTO bangumi_rank_tiers (id, name, position, updated_at) VALUES
  ('tier_hang',  '夯',     0, '2026-12-13T00:00:00.000Z'),
  ('tier_top',   '顶级',   1, '2026-12-13T00:00:00.000Z'),
  ('tier_upper', '人上人', 2, '2026-12-13T00:00:00.000Z'),
  ('tier_npc',   'NPC',    3, '2026-12-13T00:00:00.000Z'),
  ('tier_la',    '拉完了', 4, '2026-12-13T00:00:00.000Z');
