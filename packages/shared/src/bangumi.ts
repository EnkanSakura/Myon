import { z } from 'zod';
import { getMessages } from './i18n';

export const bangumiSubjectTypes = [
  'anime',
  'book',
  'music',
  'game',
  'real',
] as const;
export type BangumiSubjectType = (typeof bangumiSubjectTypes)[number];

const bangumiMessages = getMessages().common.bangumi;

export const bangumiSubjectTypeLabels: Record<BangumiSubjectType, string> = {
  anime: bangumiMessages.types.anime,
  book: bangumiMessages.types.book,
  music: bangumiMessages.types.music,
  game: bangumiMessages.types.game,
  real: bangumiMessages.types.real,
};

export const bangumiStatuses = [
  'wish',
  'collect',
  'do',
  'on_hold',
  'dropped',
] as const;
export type BangumiStatus = (typeof bangumiStatuses)[number];

export interface BangumiShow {
  id: string;
  subjectType: BangumiSubjectType;
  bangumiId: number | null;
  /** 站内主展示标题（中文优先，兼容既有 /api/v1 契约）。 */
  title: string;
  /** Bangumi 作品名原文（subject.name）。 */
  originalTitle: string | null;
  /** Bangumi 中文名（subject.name_cn）。 */
  nameCn: string | null;
  /** 从 Bangumi 条目详情 infobox 解析出的别名列表。 */
  aliases: string[];
  /** 作者 / 原作 / 艺术家 / 开发 / 导演（按类型从 infobox 提取）。 */
  author: string | null;
  /** 出版社（书籍条目从 infobox 提取）。 */
  publisher: string | null;
  /** 动画制作公司（动画条目从 infobox 提取）。 */
  studio: string | null;
  /** 条目详情（infobox）上次同步时间（ISO），未同步过为 null。 */
  metaSyncedAt: string | null;
  status: BangumiStatus;
  totalEps: number;
  watchedEps: number;
  score: number | null;
  /** 我在 Bangumi 写的简评。 */
  comment: string | null;
  /** Bangumi 原图 URL；同步封面时用来判断是否需要更新。 */
  coverSource: string | null;
  /** 下一话放送时间（ISO）。同步从 Bangumi 放送日历只拿到星期几时，记当天 00:00（UTC+8），前端只显示星期。 */
  nextAirAt: string | null;
  coverKey: string | null;
  updatedAt: string;
}

/** 作品名原文兜底：有 originalTitle 用原文，否则回退主标题。 */
export function bangumiOriginalTitle(
  show: Pick<BangumiShow, 'title' | 'originalTitle'>,
): string {
  const raw = show.originalTitle?.trim();
  return raw ? raw : show.title;
}

/** 追番搜索统一匹配：作品原名、中文名、主标题、别名、作者（不区分大小写）。 */
export function matchesBangumiSearch(
  show: Pick<
    BangumiShow,
    'title' | 'originalTitle' | 'nameCn' | 'aliases' | 'author'
  >,
  rawQuery: string,
): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;
  if (show.title.toLowerCase().includes(query)) return true;
  if (show.originalTitle?.toLowerCase().includes(query)) return true;
  if (show.nameCn?.toLowerCase().includes(query)) return true;
  if (show.author?.toLowerCase().includes(query)) return true;
  if (
    Array.isArray(show.aliases) &&
    show.aliases.some((alias) => alias.toLowerCase().includes(query))
  ) {
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 作品类别排序与可见性（存在站点设置 KV，前后台共用）
// ---------------------------------------------------------------------------

export interface BangumiCategoryConfigItem {
  type: BangumiSubjectType;
  visible: boolean;
}

export const defaultBangumiCategories: readonly BangumiCategoryConfigItem[] =
  bangumiSubjectTypes.map((type) => ({ type, visible: true }));

export const bangumiCategoryConfigItemSchema = z.object({
  type: z.enum(bangumiSubjectTypes),
  visible: z.boolean(),
});

export const bangumiCategoriesSchema = z
  .array(bangumiCategoryConfigItemSchema)
  .length(bangumiSubjectTypes.length, {
    message: `作品类别配置需包含全部 ${bangumiSubjectTypes.length} 个类别`,
  })
  .refine(
    (items) => new Set(items.map((item) => item.type)).size === items.length,
    { message: '作品类别不能重复' },
  )
  .refine((items) => items.some((item) => item.visible), {
    message: '至少保留一个可见类别',
  });

export const bangumiCategoriesPutSchema = z.object({
  categories: bangumiCategoriesSchema,
});
export type BangumiCategoriesPutInput = z.infer<
  typeof bangumiCategoriesPutSchema
>;

/**
 * 解析并规范化类别排序与可见性配置：
 * 自动去重、过滤未知类别、补齐缺失类别，且保证至少有一个可见类别。
 */
export function parseBangumiCategories(
  raw: unknown,
): BangumiCategoryConfigItem[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    if (!raw.trim())
      return defaultBangumiCategories.map((item) => ({ ...item }));
    try {
      list = JSON.parse(raw);
    } catch {
      return defaultBangumiCategories.map((item) => ({ ...item }));
    }
  }
  if (!Array.isArray(list)) {
    return defaultBangumiCategories.map((item) => ({ ...item }));
  }

  const seen = new Set<BangumiSubjectType>();
  const normalized: BangumiCategoryConfigItem[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const type = (entry as { type?: unknown }).type;
    const visible = (entry as { visible?: unknown }).visible;
    if (
      typeof type !== 'string' ||
      !(bangumiSubjectTypes as readonly string[]).includes(type)
    ) {
      continue;
    }
    const typed = type as BangumiSubjectType;
    if (seen.has(typed)) continue;
    seen.add(typed);
    normalized.push({ type: typed, visible: visible !== false });
  }

  for (const type of bangumiSubjectTypes) {
    if (!seen.has(type)) {
      normalized.push({ type, visible: true });
    }
  }

  if (!normalized.some((item) => item.visible) && normalized.length > 0) {
    normalized[0].visible = true;
  }
  return normalized;
}

/** 返回按配置顺序排好的可见作品类别列表。 */
export function visibleBangumiSubjectTypes(
  categories: readonly BangumiCategoryConfigItem[],
): BangumiSubjectType[] {
  const visible = categories
    .filter((item) => item.visible)
    .map((item) => item.type);
  return visible.length > 0 ? visible : [...bangumiSubjectTypes];
}

// ---------------------------------------------------------------------------
// 推荐条目
// ---------------------------------------------------------------------------

/** 每个类别与总览各自最多可设置的推荐条目数。 */
export const bangumiFeaturedMaxCount = 6;

export const bangumiFeaturedScopes = [
  'overview',
  ...bangumiSubjectTypes,
] as const;
export type BangumiFeaturedScope = (typeof bangumiFeaturedScopes)[number];

export interface BangumiFeaturedResponse {
  overview: BangumiShow[];
  byType: Record<BangumiSubjectType, BangumiShow[]>;
}

const featuredIdListSchema = z
  .array(z.string().trim().min(1).max(64))
  .max(bangumiFeaturedMaxCount, {
    message: `每栏最多设置 ${bangumiFeaturedMaxCount} 个推荐条目`,
  });

export const bangumiFeaturedPutSchema = z.object({
  overview: featuredIdListSchema,
  byType: z.object({
    anime: featuredIdListSchema,
    book: featuredIdListSchema,
    music: featuredIdListSchema,
    game: featuredIdListSchema,
    real: featuredIdListSchema,
  }),
});
export type BangumiFeaturedPutInput = z.infer<typeof bangumiFeaturedPutSchema>;

// ---------------------------------------------------------------------------
// 作品排行（全站共用档位，按类别独立排榜）
// ---------------------------------------------------------------------------

export const bangumiRankTierMinCount = 1;
export const bangumiRankTierMaxCount = 10;
export const bangumiRankTierNameMaxLength = 16;

export interface BangumiRankTier {
  id: string;
  name: string;
  position: number;
}

/** 首次迁移与空表兜底用的默认五档（由高到低）。 */
export const defaultBangumiRankTiers: readonly BangumiRankTier[] = [
  {
    id: 'tier_hang',
    name: bangumiMessages.defaultTiers.tier_hang,
    position: 0,
  },
  { id: 'tier_top', name: bangumiMessages.defaultTiers.tier_top, position: 1 },
  {
    id: 'tier_upper',
    name: bangumiMessages.defaultTiers.tier_upper,
    position: 2,
  },
  { id: 'tier_npc', name: bangumiMessages.defaultTiers.tier_npc, position: 3 },
  { id: 'tier_la', name: bangumiMessages.defaultTiers.tier_la, position: 4 },
];

export type BangumiRankPlacement = 'tier' | 'boundary';

export interface BangumiRankCardScatter {
  /** 水平微偏移（px），正负 3px 内。 */
  tx: number;
  /** 垂直微偏移（px），正负 4px 内。 */
  ty: number;
  /** 旋转微倾角（deg），正负 3.2deg 内。 */
  rot: number;
}

/**
 * 由作品 ID 生成确定性的随机小幅度位置与角度偏移，模拟卡片随意摆放且刷新/SSR 不跳动。
 */
export function bangumiRankCardScatter(showId: string): BangumiRankCardScatter {
  let hash = 2166136261;
  for (let i = 0; i < showId.length; i += 1) {
    hash ^= showId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const u1 = ((hash >>> 0) % 1000) / 999;
  const h2 = Math.imul(hash ^ 0x9e3779b9, 2246822519);
  const u2 = ((h2 >>> 0) % 1000) / 999;
  const h3 = Math.imul(h2 ^ 0x85ebca6b, 3266489917);
  const u3 = ((h3 >>> 0) % 1000) / 999;
  return {
    tx: Math.round((u1 * 2 - 1) * 30) / 10,
    ty: Math.round((u2 * 2 - 1) * 40) / 10,
    rot: Math.round((u3 * 2 - 1) * 32) / 10,
  };
}

export interface BangumiRankTierGroup {
  tier: BangumiRankTier;
  items: BangumiShow[];
  /** 骑在当前档位与下一档分界线上的跨档作品（末档为空数组）。 */
  boundaryItems: BangumiShow[];
}

export interface BangumiRankingResponse {
  tiers: BangumiRankTier[];
  byType: Record<BangumiSubjectType, BangumiRankTierGroup[]>;
}

const rankTierInputSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9_-]+$/i, {
      message: '档位 ID 仅支持字母、数字、下划线和连字符',
    }),
  name: z
    .string()
    .trim()
    .min(1, { message: '档位名称不能为空' })
    .max(bangumiRankTierNameMaxLength, {
      message: `档位名称最多 ${bangumiRankTierNameMaxLength} 字`,
    }),
});

const rankCategoryEntriesSchema = z.array(
  z.object({
    tierId: z.string().trim().min(1).max(40),
    showIds: z.array(z.string().trim().min(1).max(64)).max(500),
    /** 可选：骑在当前档位与下一档分界线上的作品 ID 列表（兼容旧客户端缺省）。 */
    boundaryShowIds: z
      .array(z.string().trim().min(1).max(64))
      .max(500)
      .optional(),
  }),
);

export const bangumiRankingPutSchema = z.object({
  tiers: z
    .array(rankTierInputSchema)
    .min(bangumiRankTierMinCount, {
      message: `至少保留 ${bangumiRankTierMinCount} 个档位`,
    })
    .max(bangumiRankTierMaxCount, {
      message: `最多设置 ${bangumiRankTierMaxCount} 个档位`,
    }),
  byType: z.object({
    anime: rankCategoryEntriesSchema,
    book: rankCategoryEntriesSchema,
    music: rankCategoryEntriesSchema,
    game: rankCategoryEntriesSchema,
    real: rankCategoryEntriesSchema,
  }),
});
export type BangumiRankingPutInput = z.infer<typeof bangumiRankingPutSchema>;
