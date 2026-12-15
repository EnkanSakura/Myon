-- 追番作品补充元数据：原文标题、中文名、别名（JSON 数组）、作者、出版社、动画制作公司与详情同步时间。
ALTER TABLE bangumi_shows ADD COLUMN original_title TEXT;
ALTER TABLE bangumi_shows ADD COLUMN name_cn TEXT;
ALTER TABLE bangumi_shows ADD COLUMN aliases TEXT;
ALTER TABLE bangumi_shows ADD COLUMN author TEXT;
ALTER TABLE bangumi_shows ADD COLUMN publisher TEXT;
ALTER TABLE bangumi_shows ADD COLUMN studio TEXT;
ALTER TABLE bangumi_shows ADD COLUMN meta_synced_at TEXT;
