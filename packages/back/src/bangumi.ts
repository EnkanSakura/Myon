import {
  type BangumiFeaturedPutInput,
  type BangumiFeaturedResponse,
  type BangumiFeaturedScope,
  type BangumiRankingPutInput,
  type BangumiRankingResponse,
  type BangumiRankPlacement,
  type BangumiRankTier,
  type BangumiShow,
  type BangumiStatus,
  type BangumiSubjectType,
  bangumiFeaturedMaxCount,
  bangumiSubjectTypes,
  defaultBangumiRankTiers,
} from '@myon/shared';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from './db/client';
import {
  bangumiFeatured,
  bangumiRankEntries,
  bangumiRankTiers,
  bangumiShows,
} from './db/schema';
import type { AppBindings } from './types';

/** Bangumi v0 API 的收藏条目（只取本站需要的字段）。 */
export interface BangumiCollectionEntry {
  subject_id: number;
  subject?: {
    name?: string;
    name_cn?: string;
    /** 话数（动画 / 书籍的章节数）。 */
    eps?: number;
    /** 册数，书籍才有。 */
    volumes?: number;
    /** Bangumi 封面；large 是原图，medium/common 是缩略图。 */
    images?: {
      large?: string;
      medium?: string;
      common?: string;
      small?: string;
      grid?: string;
    };
  };
  /** 1 想看 · 2 看过 · 3 在看 · 4 搁置 · 5 抛弃 */
  type?: number;
  rate?: number;
  ep_status?: number;
  /** 书籍的已读卷数；其他类型没有这个字段。 */
  vol_status?: number;
  /** 本站保留的简评。 */
  comment?: string | null;
  /** 条目的 Bangumi 类型：1 书籍 / 2 动画 / 3 音乐 / 4 游戏 / 6 三次元。 */
  subject_type?: number;
  updated_at?: string;
}

const STATUS_BY_TYPE: Record<number, BangumiStatus> = {
  1: 'wish',
  2: 'watched',
  3: 'watching',
  4: 'paused',
  5: 'paused',
};

/** Bangumi API 的 subject_type → 本站枚举：1 书籍 / 2 动画 / 3 音乐 / 4 游戏 / 6 三次元。 */
const SUBJECT_TYPE_BY_ID: Record<number, BangumiSubjectType> = {
  1: 'book',
  2: 'anime',
  3: 'music',
  4: 'game',
  6: 'real',
};

/** Bangumi 放送日历（legacy `/calendar`）：只用来知道条目在星期几放送。 */
interface BangumiCalendarDay {
  weekday?: { id?: number; cn?: string };
  items?: Array<{ id?: number }>;
}

/** 判断查询参数里的字符串是不是本站支持的追番类型。 */
export function isBangumiSubjectType(
  value: string,
): value is BangumiSubjectType {
  return (bangumiSubjectTypes as readonly string[]).includes(value);
}

export interface BangumiUpsertRow {
  id: string;
  subjectType: BangumiSubjectType;
  bangumiId: number;
  title: string;
  status: BangumiStatus;
  totalEps: number;
  watchedEps: number;
  score: number | null;
  comment: string | null;
  /** Bangumi 原图 URL；没有封面时为空。 */
  coverSource: string | null;
  /**
   * 下一话放送时间（ISO，UTC）。
   * 只有拿到放送星期时才知道「哪一天」，时间记当天 00:00（UTC+8）；
   * undefined 表示这次同步没拿到日历数据，写入时保留数据库里的旧值。
   */
  nextAirAt?: string | null;
  updatedAt: string;
}

export interface BangumiMapOptions {
  /** Bangumi subject id → 放送星期（1 周一 … 7 周日）。整份日历都没取到时传 undefined。 */
  airWeekdays?: Map<number, number>;
  /** 计算下一话日期用的「当前时间」，测试可注入。 */
  now?: Date;
}

/** Bangumi 的星期编号（1 周一 … 7 周日）→ 与 UTC 对齐的 JS 星期（0 周日 … 6 周六）。 */
const WEEKDAY_TO_UTC_DAY: Record<number, number> = {
  1: 1,
  2: 2,
  3: 3,
  4: 4,
  5: 5,
  6: 6,
  7: 0,
};

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 按放送星期算「下一话」的日期：取今天或之后最近的该星期几，
 * 时间未知，统一记当天 00:00（UTC+8）。
 */
export function nextAirAtForWeekday(
  weekday: number,
  now: Date = new Date(),
): string | null {
  const utcDay = WEEKDAY_TO_UTC_DAY[weekday];
  if (utcDay === undefined) return null;
  const shanghaiNow = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  const daysAhead = (utcDay - shanghaiNow.getUTCDay() + 7) % 7;
  const targetMidnightUtc = Date.UTC(
    shanghaiNow.getUTCFullYear(),
    shanghaiNow.getUTCMonth(),
    shanghaiNow.getUTCDate() + daysAhead,
  );
  return new Date(targetMidnightUtc - SHANGHAI_OFFSET_MS).toISOString();
}

/**
 * 把 Bangumi 收藏条目映射成可写库的行；纯函数，便于单测。
 *
 * 类型来自条目自身的 `subject_type`（兼容旧调用传入 fallback）；
 * 书籍的进度优先取 `vol_status`（已读卷数），没有时才退回 `ep_status`；
 * 其余类型只用 `ep_status`。
 */
export function mapBangumiCollections(
  entries: BangumiCollectionEntry[],
  fallbackSubjectType: BangumiSubjectType = 'anime',
  options: BangumiMapOptions = {},
): BangumiUpsertRow[] {
  const airWeekdays = options.airWeekdays;
  const now = options.now ?? new Date();
  const rows: BangumiUpsertRow[] = [];
  for (const entry of entries) {
    const subjectType =
      (entry.subject_type !== undefined
        ? SUBJECT_TYPE_BY_ID[entry.subject_type]
        : undefined) ?? fallbackSubjectType;
    const subject = entry.subject ?? {};
    const totalEps =
      subjectType === 'book' &&
      typeof subject.volumes === 'number' &&
      subject.volumes > 0
        ? subject.volumes
        : typeof subject.eps === 'number' && subject.eps > 0
          ? subject.eps
          : 0;
    const progress =
      subjectType === 'book' && typeof entry.vol_status === 'number'
        ? entry.vol_status
        : entry.ep_status;
    const watched = typeof progress === 'number' ? Math.max(0, progress) : 0;
    const status = STATUS_BY_TYPE[entry.type ?? 0] ?? 'wish';
    // 放送日程只有动画能对上 Bangumi 日历：命中的在追条目填下一话日期，
    // 其余动画条目清空旧值；日历整份缺失时保持 undefined，写入时保留数据库旧值。
    let nextAirAt: string | null | undefined;
    if (subjectType === 'anime' && airWeekdays) {
      const weekday = airWeekdays.get(entry.subject_id);
      nextAirAt =
        status === 'watching' && weekday !== undefined
          ? nextAirAtForWeekday(weekday, now)
          : null;
    }
    rows.push({
      id: `bg_${entry.subject_id}`,
      subjectType,
      bangumiId: entry.subject_id,
      title: (subject.name_cn || subject.name || '未命名').slice(0, 200),
      status,
      totalEps,
      watchedEps: totalEps > 0 ? Math.min(watched, totalEps) : watched,
      score:
        typeof entry.rate === 'number' && entry.rate > 0
          ? Math.round(entry.rate)
          : null,
      comment:
        typeof entry.comment === 'string' && entry.comment.trim() !== ''
          ? entry.comment.trim().slice(0, 500)
          : null,
      coverSource:
        subject.images?.large ||
        subject.images?.medium ||
        subject.images?.common ||
        null,
      nextAirAt,
      updatedAt: entry.updated_at || new Date().toISOString(),
    });
  }
  return rows;
}

export interface SyncResult {
  ok: boolean;
  synced: number;
  reason?: string;
  /** 本次每类同步到的条数（配置缺失时没有这一项）。 */
  byType?: Record<BangumiSubjectType, number>;
}

/** Bangumi 单页上限 100；多数账号一次请求就能拿到全部收藏。 */
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const FETCH_TIMEOUT_MS = 8000;

type FetchCollectionsResult =
  | { ok: true; entries: BangumiCollectionEntry[] }
  | { ok: false; reason: string };

/**
 * 拉取一个用户的全部收藏：先不带 subject_type 请求一次，由响应里的
 * subject_type 分类；只有收藏超过 100 条时才继续翻页。
 */
async function fetchCollections(
  username: string,
  token: string,
): Promise<FetchCollectionsResult> {
  const entries: BangumiCollectionEntry[] = [];
  let offset = 0;

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const url = new URL(
      `https://api.bgm.tv/v0/users/${encodeURIComponent(username)}/collections`,
    );
    url.searchParams.set('limit', String(PAGE_SIZE));
    url.searchParams.set('offset', String(offset));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(url.toString(), {
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${token}`,
          'user-agent': 'myon-blog/1.0 (https://myon.top)',
        },
        signal: controller.signal,
      });
    } catch {
      // 本地直连 api.bgm.tv 常常不通（需代理）；这里如实返回失败，不抛 500
      return { ok: false, reason: 'fetch_failed' };
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      return { ok: false, reason: `bgm_${res.status}` };
    }

    let payload: {
      data?: BangumiCollectionEntry[];
      total?: number;
      limit?: number;
    };
    try {
      payload = (await res.json()) as {
        data?: BangumiCollectionEntry[];
        total?: number;
        limit?: number;
      };
    } catch {
      return { ok: false, reason: 'bgm_invalid_payload' };
    }
    const page = payload.data ?? [];
    entries.push(...page);
    const limit = payload.limit ?? PAGE_SIZE;
    const total = payload.total ?? entries.length;
    offset += page.length;
    if (page.length === 0 || offset >= total || page.length < limit) break;
  }

  return { ok: true, entries };
}

/** 一行 11 列，按 8 行一批写入，确保不超过 D1 的 100 个绑定参数。 */
const INSERT_CHUNK = 8;

async function writeBangumiRows(
  env: AppBindings,
  rows: BangumiUpsertRow[],
  withNextAirAt: boolean,
): Promise<void> {
  if (rows.length === 0) return;
  const db = getDb(env.DB);
  for (let index = 0; index < rows.length; index += INSERT_CHUNK) {
    const chunk = rows.slice(index, index + INSERT_CHUNK).map((row) => {
      const { nextAirAt, ...rest } = row;
      return {
        ...rest,
        nextAirAt: withNextAirAt ? (nextAirAt ?? null) : null,
      };
    });
    await db
      .insert(bangumiShows)
      .values(chunk)
      .onConflictDoUpdate({
        target: bangumiShows.id,
        set: {
          subjectType: sql`excluded.subject_type`,
          title: sql`excluded.title`,
          status: sql`excluded.status`,
          totalEps: sql`excluded.total_eps`,
          watchedEps: sql`excluded.watched_eps`,
          score: sql`excluded.score`,
          comment: sql`excluded.comment`,
          coverSource: sql`excluded.cover_source`,
          ...(withNextAirAt ? { nextAirAt: sql`excluded.next_air_at` } : {}),
          updatedAt: sql`excluded.updated_at`,
        },
      });
  }
}

/**
 * 拿到放送日历的那批行才更新 next_air_at（包含「清空」）；没有日历数据时保留旧值，
 * 避免 Bangumi 日历临时失败把已有的下一话时间抹掉。
 */
async function upsertBangumiRows(
  env: AppBindings,
  rows: BangumiUpsertRow[],
): Promise<void> {
  await writeBangumiRows(
    env,
    rows.filter((row) => row.nextAirAt !== undefined),
    true,
  );
  await writeBangumiRows(
    env,
    rows.filter((row) => row.nextAirAt === undefined),
    false,
  );
}

/** Bangumi 放送日历：用来知道在追动画在星期几放送（不含具体时刻）。 */
const CALENDAR_URL = 'https://api.bgm.tv/calendar';

/**
 * 拉取 Bangumi 放送日历，得到「subject id → 放送星期」。
 * 只用于补 next_air_at 的日期；失败时返回 null，同步继续并保留数据库旧值。
 */
async function fetchAiringWeekdays(): Promise<Map<number, number> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(CALENDAR_URL, {
      headers: {
        accept: 'application/json',
        'user-agent': 'myon-blog/1.0 (https://myon.top)',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as BangumiCalendarDay[];
    if (!Array.isArray(payload)) return null;
    const weekdays = new Map<number, number>();
    for (const day of payload) {
      const weekday = day?.weekday?.id;
      if (typeof weekday !== 'number') continue;
      for (const item of day.items ?? []) {
        if (typeof item?.id === 'number') weekdays.set(item.id, weekday);
      }
    }
    return weekdays;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 一次请求拉取全部收藏（超过 100 条才分页），按响应里的 subject_type 分类后写入 D1。
 * 只保存元数据与封面源 URL；封面本身由站内 `/api/v1/bangumi/cover` 代理 + 边缘缓存提供。
 */
export async function syncBangumi(env: AppBindings): Promise<SyncResult> {
  const token = env.BANGUMI_ACCESS_TOKEN;
  const username = env.BANGUMI_USERNAME;
  if (!token || !username) {
    return { ok: true, synced: 0, reason: 'not_configured' };
  }

  const [fetched, airWeekdays] = await Promise.all([
    fetchCollections(username, token),
    fetchAiringWeekdays(),
  ]);
  if (!fetched.ok) {
    return { ok: false, synced: 0, reason: fetched.reason };
  }

  const rows = mapBangumiCollections(fetched.entries, 'anime', {
    airWeekdays: airWeekdays ?? undefined,
  });
  await upsertBangumiRows(env, rows);
  const byType: Record<BangumiSubjectType, number> = {
    anime: 0,
    book: 0,
    music: 0,
    game: 0,
    real: 0,
  };
  for (const row of rows) byType[row.subjectType] += 1;
  return { ok: true, synced: rows.length, byType };
}

// ---------------------------------------------------------------------------
// 推荐条目与作品排行
// ---------------------------------------------------------------------------

/** 推荐或排行写入时的业务校验错误。 */
export class BangumiCurationError extends Error {
  readonly status: 400 | 404;
  readonly code: string;

  constructor(status: 400 | 404, code: string, message?: string) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

type DbClient = ReturnType<typeof getDb>;

function emptyFeaturedByType(): Record<BangumiSubjectType, BangumiShow[]> {
  return { anime: [], book: [], music: [], game: [], real: [] };
}

function toBangumiShow(row: typeof bangumiShows.$inferSelect): BangumiShow {
  const subjectType: BangumiSubjectType = isBangumiSubjectType(row.subjectType)
    ? row.subjectType
    : 'anime';
  return {
    id: row.id,
    subjectType,
    bangumiId: row.bangumiId,
    title: row.title,
    status: row.status,
    totalEps: row.totalEps,
    watchedEps: row.watchedEps,
    score: row.score,
    comment: row.comment,
    coverSource: row.coverSource,
    nextAirAt: row.nextAirAt,
    coverKey: row.coverKey,
    updatedAt: row.updatedAt,
  };
}

/** 按 50 条分片查询已存在的追番条目，避免超过 D1 100 绑定参数上限。 */
async function loadShowsMap(
  db: DbClient,
  ids: string[],
): Promise<Map<string, typeof bangumiShows.$inferSelect>> {
  const unique = [...new Set(ids)];
  const map = new Map<string, typeof bangumiShows.$inferSelect>();
  const CHUNK = 50;
  for (let index = 0; index < unique.length; index += CHUNK) {
    const slice = unique.slice(index, index + CHUNK);
    const rows = await db
      .select()
      .from(bangumiShows)
      .where(inArray(bangumiShows.id, slice));
    for (const row of rows) map.set(row.id, row);
  }
  return map;
}

/** 读取某一栏目（总览或具体分类）已入选推荐条目的作品 ID，供列表去重。 */
export async function readBangumiFeaturedIds(
  db: DbClient,
  scope: BangumiFeaturedScope,
): Promise<string[]> {
  try {
    const rows = await db
      .select({ showId: bangumiFeatured.showId })
      .from(bangumiFeatured)
      .where(eq(bangumiFeatured.scope, scope))
      .orderBy(asc(bangumiFeatured.position), asc(bangumiFeatured.showId));
    return rows.slice(0, bangumiFeaturedMaxCount).map((row) => row.showId);
  } catch (error) {
    console.error('[bangumi] 读取推荐条目 ID 失败', scope, error);
    return [];
  }
}

/** 读取全部推荐条目：总览 + 五个分类，严格按自定义 position 升序。 */
export async function readBangumiFeatured(
  db: DbClient,
): Promise<BangumiFeaturedResponse> {
  const overview: BangumiShow[] = [];
  const byType = emptyFeaturedByType();
  try {
    const rows = await db
      .select({
        scope: bangumiFeatured.scope,
        show: bangumiShows,
      })
      .from(bangumiFeatured)
      .innerJoin(bangumiShows, eq(bangumiFeatured.showId, bangumiShows.id))
      .orderBy(asc(bangumiFeatured.position), asc(bangumiFeatured.showId));

    for (const row of rows) {
      const show = toBangumiShow(row.show);
      if (row.scope === 'overview') {
        if (overview.length < bangumiFeaturedMaxCount) overview.push(show);
      } else if (
        isBangumiSubjectType(row.scope) &&
        row.scope === show.subjectType &&
        byType[row.scope].length < bangumiFeaturedMaxCount
      ) {
        byType[row.scope].push(show);
      }
    }
  } catch (error) {
    console.error('[bangumi] 读取推荐条目失败', error);
  }
  return { overview, byType };
}

/**
 * 整体保存推荐条目：
 * - 每类最多 6 条且必须属于该类；
 * - 总览最多 6 条且只能从各类别已推荐条目中选取。
 */
export async function saveBangumiFeatured(
  db: DbClient,
  input: BangumiFeaturedPutInput,
): Promise<BangumiFeaturedResponse> {
  const dedupe = (ids: string[]) => [...new Set(ids)];
  const cleanedByType: Record<BangumiSubjectType, string[]> = {
    anime: dedupe(input.byType.anime),
    book: dedupe(input.byType.book),
    music: dedupe(input.byType.music),
    game: dedupe(input.byType.game),
    real: dedupe(input.byType.real),
  };
  const cleanedOverview = dedupe(input.overview);

  const categoryPool = new Set<string>();
  const allIds: string[] = [...cleanedOverview];
  for (const type of bangumiSubjectTypes) {
    for (const id of cleanedByType[type]) {
      categoryPool.add(id);
      allIds.push(id);
    }
  }

  for (const id of cleanedOverview) {
    if (!categoryPool.has(id)) {
      throw new BangumiCurationError(
        400,
        'overview_must_be_in_category_featured',
        `总览推荐条目 ${id} 必须先出现在对应类别的推荐条目中`,
      );
    }
  }

  const showsMap = await loadShowsMap(db, allIds);
  for (const type of bangumiSubjectTypes) {
    for (const id of cleanedByType[type]) {
      const show = showsMap.get(id);
      if (!show) {
        throw new BangumiCurationError(
          400,
          'show_not_found',
          `作品 ${id} 不存在`,
        );
      }
      if (show.subjectType !== type) {
        throw new BangumiCurationError(
          400,
          'show_type_mismatch',
          `作品 ${id} 不属于 ${type} 类别`,
        );
      }
    }
  }

  const now = new Date().toISOString();
  const rowsToInsert: Array<typeof bangumiFeatured.$inferInsert> = [];
  cleanedOverview.forEach((showId, position) => {
    rowsToInsert.push({ scope: 'overview', showId, position, updatedAt: now });
  });
  for (const type of bangumiSubjectTypes) {
    cleanedByType[type].forEach((showId, position) => {
      rowsToInsert.push({ scope: type, showId, position, updatedAt: now });
    });
  }

  await db.delete(bangumiFeatured);
  const CHUNK = 20;
  for (let index = 0; index < rowsToInsert.length; index += CHUNK) {
    await db
      .insert(bangumiFeatured)
      .values(rowsToInsert.slice(index, index + CHUNK));
  }

  return readBangumiFeatured(db);
}

/** 读取全站共用档位与五个分类的作品排行。 */
export async function readBangumiRanking(
  db: DbClient,
): Promise<BangumiRankingResponse> {
  let tiers: BangumiRankTier[] = [...defaultBangumiRankTiers];
  try {
    const tierRows = await db
      .select()
      .from(bangumiRankTiers)
      .orderBy(asc(bangumiRankTiers.position), asc(bangumiRankTiers.id));
    if (tierRows.length > 0) {
      tiers = tierRows.map((row) => ({
        id: row.id,
        name: row.name,
        position: row.position,
      }));
    }
  } catch (error) {
    console.error('[bangumi] 读取排行档位失败', error);
  }

  const byType: BangumiRankingResponse['byType'] = {
    anime: tiers.map((tier) => ({ tier, items: [], boundaryItems: [] })),
    book: tiers.map((tier) => ({ tier, items: [], boundaryItems: [] })),
    music: tiers.map((tier) => ({ tier, items: [], boundaryItems: [] })),
    game: tiers.map((tier) => ({ tier, items: [], boundaryItems: [] })),
    real: tiers.map((tier) => ({ tier, items: [], boundaryItems: [] })),
  };
  const tierIndex = new Map(tiers.map((tier, index) => [tier.id, index]));

  try {
    const entryRows = await db
      .select({
        tierId: bangumiRankEntries.tierId,
        placement: bangumiRankEntries.placement,
        show: bangumiShows,
      })
      .from(bangumiRankEntries)
      .innerJoin(bangumiShows, eq(bangumiRankEntries.showId, bangumiShows.id))
      .orderBy(
        asc(bangumiRankEntries.position),
        asc(bangumiRankEntries.showId),
      );

    for (const row of entryRows) {
      const show = toBangumiShow(row.show);
      const index = tierIndex.get(row.tierId);
      if (index === undefined) continue;
      if (row.placement === 'boundary' && index < tiers.length - 1) {
        byType[show.subjectType][index].boundaryItems.push(show);
      } else {
        byType[show.subjectType][index].items.push(show);
      }
    }
  } catch (error) {
    console.error('[bangumi] 读取排行条目失败', error);
  }

  return { tiers, byType };
}

/** 整体保存作品排行全站档位与五类榜单条目（含相邻两档之间的骑线跨档）。 */
export async function saveBangumiRanking(
  db: DbClient,
  input: BangumiRankingPutInput,
): Promise<BangumiRankingResponse> {
  const tierPosById = new Map<string, number>();
  const normalizedTiers: BangumiRankTier[] = input.tiers.map((tier, index) => {
    if (tierPosById.has(tier.id)) {
      throw new BangumiCurationError(
        400,
        'duplicate_tier_id',
        `档位 ID 重复：${tier.id}`,
      );
    }
    tierPosById.set(tier.id, index);
    return { id: tier.id, name: tier.name, position: index };
  });

  const seenShows = new Set<string>();
  const pendingEntries: Array<{
    showId: string;
    subjectType: BangumiSubjectType;
    tierId: string;
    placement: BangumiRankPlacement;
    position: number;
  }> = [];

  for (const type of bangumiSubjectTypes) {
    for (const group of input.byType[type]) {
      const tierPosition = tierPosById.get(group.tierId);
      if (tierPosition === undefined) {
        throw new BangumiCurationError(
          400,
          'unknown_tier_id',
          `未知档位：${group.tierId}`,
        );
      }
      group.showIds.forEach((showId, position) => {
        if (seenShows.has(showId)) {
          throw new BangumiCurationError(
            400,
            'duplicate_ranked_show',
            `作品 ${showId} 在排行榜中重复出现`,
          );
        }
        seenShows.add(showId);
        pendingEntries.push({
          showId,
          subjectType: type,
          tierId: group.tierId,
          placement: 'tier',
          position,
        });
      });

      const boundaryShowIds = group.boundaryShowIds ?? [];
      if (
        boundaryShowIds.length > 0 &&
        tierPosition >= normalizedTiers.length - 1
      ) {
        throw new BangumiCurationError(
          400,
          'boundary_on_last_tier',
          `最末档位 ${group.tierId} 下方没有相邻档位，不能放置骑线作品`,
        );
      }
      boundaryShowIds.forEach((showId, position) => {
        if (seenShows.has(showId)) {
          throw new BangumiCurationError(
            400,
            'duplicate_ranked_show',
            `作品 ${showId} 在排行榜中重复出现`,
          );
        }
        seenShows.add(showId);
        pendingEntries.push({
          showId,
          subjectType: type,
          tierId: group.tierId,
          placement: 'boundary',
          position,
        });
      });
    }
  }

  const showsMap = await loadShowsMap(
    db,
    pendingEntries.map((entry) => entry.showId),
  );
  for (const entry of pendingEntries) {
    const show = showsMap.get(entry.showId);
    if (!show) {
      throw new BangumiCurationError(
        400,
        'show_not_found',
        `作品 ${entry.showId} 不存在`,
      );
    }
    if (show.subjectType !== entry.subjectType) {
      throw new BangumiCurationError(
        400,
        'show_type_mismatch',
        `作品 ${entry.showId} 不属于 ${entry.subjectType} 类别`,
      );
    }
  }

  const now = new Date().toISOString();
  await db.delete(bangumiRankEntries);
  await db.delete(bangumiRankTiers);

  await db.insert(bangumiRankTiers).values(
    normalizedTiers.map((tier) => ({
      id: tier.id,
      name: tier.name,
      position: tier.position,
      updatedAt: now,
    })),
  );

  const ENTRY_CHUNK = 16;
  for (let index = 0; index < pendingEntries.length; index += ENTRY_CHUNK) {
    await db.insert(bangumiRankEntries).values(
      pendingEntries.slice(index, index + ENTRY_CHUNK).map((entry) => ({
        showId: entry.showId,
        subjectType: entry.subjectType,
        tierId: entry.tierId,
        placement: entry.placement,
        position: entry.position,
        updatedAt: now,
      })),
    );
  }

  return readBangumiRanking(db);
}
