import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

export const posts = sqliteTable('posts', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  excerpt: text('excerpt').notNull().default(''),
  bodyMd: text('body_md').notNull(),
  status: text('status', { enum: ['draft', 'published', 'archived'] })
    .notNull()
    .default('draft'),
  category: text('category').notNull().default('随笔'),
  publishedAt: text('published_at'),
  updatedAt: text('updated_at').notNull(),
  readingMinutes: integer('reading_minutes').notNull().default(1),
  coverKey: text('cover_key'),
  createdAt: text('created_at').notNull(),
});

export const siteContent = sqliteTable('site_content', {
  key: text('key').primaryKey(),
  markdown: text('markdown').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const moments = sqliteTable('moments', {
  id: text('id').primaryKey(),
  body: text('body').notNull(),
  category: text('category').notNull().default('日常'),
  visibility: text('visibility', { enum: ['public', 'private'] })
    .notNull()
    .default('public'),
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
  mediaKey: text('media_key'),
  /** 配图尺寸档位（长期只写 mediaImageSizes 的值）；为空按默认 720 处理。 */
  mediaSize: text('media_size', {
    enum: ['480', '720', '1080', '1440', 'orig'],
  }),
  /**
   * 多图配图：JSON 数组，元素 { key, size }；null / 空数组表示没有配图。
   * media_key / media_size 仍写第一张，供旧客户端与首页只读第一张。
   */
  media: text('media'),
  createdAt: text('created_at').notNull(),
});

export const galleryItems = sqliteTable('gallery_items', {
  id: text('id').primaryKey(),
  no: text('no').notNull().unique(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  era: text('era'),
  note: text('note'),
  mediaKey: text('media_key'),
  /** 藏品图片尺寸档位（长期只写 mediaImageSizes 的值）；为空按默认 720 处理。 */
  mediaSize: text('media_size', {
    enum: ['480', '720', '1080', '1440', 'orig'],
  }),
  displayed: integer('displayed', { mode: 'boolean' }).notNull().default(false),
  position: integer('position').notNull().default(0),
  createdAt: text('created_at').notNull(),
});

export const bangumiShows = sqliteTable('bangumi_shows', {
  id: text('id').primaryKey(),
  /** 1 书籍 / 2 动画 / 3 音乐 / 4 游戏 / 6 三次元，本站用英文枚举。 */
  subjectType: text('subject_type').notNull().default('anime'),
  bangumiId: integer('bangumi_id'),
  title: text('title').notNull(),
  /** Bangumi 作品名原文（subject.name）。 */
  originalTitle: text('original_title'),
  /** Bangumi 中文名（subject.name_cn）。 */
  nameCn: text('name_cn'),
  /** 别名列表（JSON 字符串数组，来自条目详情 infobox）。 */
  aliases: text('aliases'),
  /** 作者 / 原作等（来自条目详情 infobox）。 */
  author: text('author'),
  /** 出版社（书籍条目来自 infobox）。 */
  publisher: text('publisher'),
  /** 动画制作公司（动画条目来自 infobox）。 */
  studio: text('studio'),
  /** 条目详情（infobox）上次同步时间（ISO）。 */
  metaSyncedAt: text('meta_synced_at'),
  status: text('status', {
    enum: ['wish', 'collect', 'do', 'on_hold', 'dropped'],
  })
    .notNull()
    .default('wish'),
  totalEps: integer('total_eps').notNull().default(0),
  watchedEps: integer('watched_eps').notNull().default(0),
  score: integer('score'),
  /** 我在 Bangumi 写的简评。 */
  comment: text('comment'),
  /** Bangumi 原图 URL；用于判断封面是否更新。 */
  coverSource: text('cover_source'),
  nextAirAt: text('next_air_at'),
  coverKey: text('cover_key'),
  updatedAt: text('updated_at').notNull(),
});

/** 推荐条目：总览与五个分类各自最多 6 条自定义顺序的推荐作品。 */
export const bangumiFeatured = sqliteTable(
  'bangumi_featured',
  {
    /** 'overview' | 'anime' | 'book' | 'music' | 'game' | 'real' */
    scope: text('scope').notNull(),
    showId: text('show_id')
      .notNull()
      .references(() => bangumiShows.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.scope, table.showId] }),
    index('idx_bangumi_featured_scope_pos').on(table.scope, table.position),
  ],
);

/** 作品排行全站共用档位：可自定义数量、名称与从高到低顺序。 */
export const bangumiRankTiers = sqliteTable('bangumi_rank_tiers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  position: integer('position').notNull().default(0),
  updatedAt: text('updated_at').notNull(),
});

/** 作品排行各分类入榜作品：show_id 为主键保证同一作品仅归属一个槽位（正档或骑线）。 */
export const bangumiRankEntries = sqliteTable(
  'bangumi_rank_entries',
  {
    showId: text('show_id')
      .primaryKey()
      .references(() => bangumiShows.id, { onDelete: 'cascade' }),
    subjectType: text('subject_type').notNull(),
    tierId: text('tier_id')
      .notNull()
      .references(() => bangumiRankTiers.id, { onDelete: 'cascade' }),
    /** 'tier' 表示正档内；'boundary' 表示骑在 tier_id 与下一档的分界线上。 */
    placement: text('placement', { enum: ['tier', 'boundary'] })
      .notNull()
      .default('tier'),
    position: integer('position').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_bangumi_rank_entries_type_tier_pos').on(
      table.subjectType,
      table.tierId,
      table.position,
    ),
    index('idx_bangumi_rank_entries_type_tier_place_pos').on(
      table.subjectType,
      table.tierId,
      table.placement,
      table.position,
    ),
  ],
);

/** 站内工具：前台 /tools 与后台 /admin/tools 共用。 */
export const tools = sqliteTable('tools', {
  id: text('id').primaryKey(),
  /** 前台工具页地址：/tools/<slug>。 */
  slug: text('slug').notNull().unique(),
  /** 内置工作台 key（ts/img/md/...）；自定义链接工具为 NULL。 */
  toolKey: text('tool_key'),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  kind: text('kind').notNull().default(''),
  keywords: text('keywords').notNull().default(''),
  /** 自定义工具的目标地址；内置工具为 NULL。 */
  href: text('href'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  position: integer('position').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

/** 页面访问明细：Worker 入口按天写入，后台总览聚合最近 30 天。 */
export const pageViews = sqliteTable('page_views', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** YYYY-MM-DD（Asia/Shanghai，UTC+8）。 */
  day: text('day').notNull(),
  /** 当天有效的访客指纹（IP + UA 的 SHA-256 截断），只用于去重 UV。 */
  visitor: text('visitor').notNull(),
  path: text('path').notNull().default(''),
  createdAt: text('created_at').notNull(),
});

/** 媒体库分类：后台可自定义的分类/相册。分类只存在 D1，与 R2 key / URL 无关。 */
export const mediaCategories = sqliteTable('media_categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  position: integer('position').notNull().default(0),
  createdAt: text('created_at').notNull(),
});

/** 媒体元数据：R2 对象 → 分类/别名的映射；图片文件本身仍只存 R2。 */
export const media = sqliteTable('media', {
  id: text('id').primaryKey(),
  /** R2 对象 key；不含分类信息。 */
  r2Key: text('r2_key').notNull().unique(),
  filename: text('filename').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  width: integer('width'),
  height: integer('height'),
  categoryId: text('category_id').references(() => mediaCategories.id, {
    onDelete: 'set null',
  }),
  uploadedAt: text('uploaded_at').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

/** 媒体别名：每张图最多 8 个，搜索时与文件名/R2 key 一起匹配。 */
export const mediaAliases = sqliteTable('media_aliases', {
  mediaId: text('media_id')
    .notNull()
    .references(() => media.id, { onDelete: 'cascade' }),
  alias: text('alias').notNull(),
});
