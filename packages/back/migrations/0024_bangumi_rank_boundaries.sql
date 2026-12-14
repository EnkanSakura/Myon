-- 作品排行支持相邻两档之间的骑线跨档摆放：
-- placement 默认 'tier'（正档内），'boundary' 表示骑在 tier_id 与下一档的分界线上。

ALTER TABLE bangumi_rank_entries
  ADD COLUMN placement TEXT NOT NULL DEFAULT 'tier';

CREATE INDEX IF NOT EXISTS idx_bangumi_rank_entries_type_tier_place_pos
  ON bangumi_rank_entries (subject_type, tier_id, placement, position);
