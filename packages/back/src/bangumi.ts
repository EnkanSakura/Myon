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
  t,
} from '@myon/shared';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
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
  2: 'collect',
  3: 'do',
  4: 'on_hold',
  5: 'dropped',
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
  originalTitle: string | null;
  nameCn: string | null;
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

/** Bangumi v0 单条目详情（GET /v0/subjects/{id}）里本站关心的字段。 */
export interface BangumiSubjectInfoboxItem {
  key?: string;
  value?: string | Array<{ k?: string; v?: string }>;
}

export interface BangumiSubjectDetail {
  id?: number;
  name?: string;
  name_cn?: string;
  infobox?: BangumiSubjectInfoboxItem[];
}

/** Bangumi v0 条目关联人物（GET /v0/subjects/{id}/persons）里本站关心的字段。 */
export interface BangumiSubjectPerson {
  name?: string;
  relation?: string;
}

export interface ParsedBangumiMetadata {
  originalTitle: string | null;
  nameCn: string | null;
  aliases: string[];
  author: string | null;
  publisher: string | null;
  studio: string | null;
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
        status === 'do' && weekday !== undefined
          ? nextAirAtForWeekday(weekday, now)
          : null;
    }
    const originalTitle =
      typeof subject.name === 'string' && subject.name.trim() !== ''
        ? subject.name.trim().slice(0, 200)
        : null;
    const nameCn =
      typeof subject.name_cn === 'string' && subject.name_cn.trim() !== ''
        ? subject.name_cn.trim().slice(0, 200)
        : null;
    rows.push({
      id: `bg_${entry.subject_id}`,
      subjectType,
      bangumiId: entry.subject_id,
      title: nameCn || originalTitle || t('home.defaults.untitled'),
      originalTitle,
      nameCn,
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

/** 提取单个 infobox 项的所有非空字符串值。 */
function extractInfoboxValues(item: BangumiSubjectInfoboxItem): string[] {
  if (typeof item.value === 'string') {
    const trimmed = item.value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (!Array.isArray(item.value)) return [];
  const out: string[] = [];
  for (const entry of item.value) {
    if (entry && typeof entry.v === 'string') {
      const trimmed = entry.v.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

/** 按候选 key 优先级从 infobox 中提取字段并拼接为紧凑文本。 */
function pickInfoboxField(
  byKey: Map<string, string[]>,
  keys: readonly string[],
  maxLength = 240,
): string | null {
  for (const key of keys) {
    const values = byKey.get(key);
    if (!values || values.length === 0) continue;
    const unique = [...new Set(values)];
    if (unique.length > 0) return unique.join(' / ').slice(0, maxLength);
  }
  return null;
}

const AUTHOR_KEYS_BY_TYPE: Record<BangumiSubjectType, readonly string[]> = {
  book: ['作者', '原作', '作画', '脚本', '插图'],
  anime: ['原作', '作者', '导演', '监督'],
  music: ['艺术家', '作曲', '编曲', '作词', '演唱', '演奏'],
  game: ['开发', '发行', '剧本', '原画', '作者'],
  real: ['导演', '编剧', '原作', '主演', '作者'],
};

/**
 * 从 Bangumi `/v0/subjects/{id}` 响应中解析别名、作者、出版社与动画制作公司；
 * 纯函数，便于单测。
 */
/**
 * 从 Bangumi `/v0/subjects/{id}/persons` 提取 `relation === "动画制作"` 的制作公司名；
 * 纯函数，便于单测。
 */
export function parseBangumiSubjectStudio(
  persons: readonly BangumiSubjectPerson[],
): string | null {
  const studios: string[] = [];
  const seen = new Set<string>();
  for (const person of persons) {
    if (typeof person?.relation !== 'string') continue;
    if (person.relation.trim() !== '动画制作') continue;
    const name = typeof person.name === 'string' ? person.name.trim() : '';
    if (!name) continue;
    const lower = name.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    studios.push(name);
  }
  return studios.length > 0 ? studios.join(' / ').slice(0, 240) : null;
}

/**
 * 从 Bangumi `/v0/subjects/{id}`（与动画的 `/v0/subjects/{id}/persons`）解析别名、作者、出版社与动画制作公司；
 * 动画制作公司统一从 `/persons` 中 `relation === "动画制作"` 提取，不再读 infobox。
 */
export function parseBangumiSubjectMetadata(
  detail: BangumiSubjectDetail,
  subjectType: BangumiSubjectType,
  persons: readonly BangumiSubjectPerson[] = [],
): ParsedBangumiMetadata {
  const originalTitle =
    typeof detail.name === 'string' && detail.name.trim() !== ''
      ? detail.name.trim().slice(0, 200)
      : null;
  const nameCn =
    typeof detail.name_cn === 'string' && detail.name_cn.trim() !== ''
      ? detail.name_cn.trim().slice(0, 200)
      : null;

  const byKey = new Map<string, string[]>();
  for (const item of detail.infobox ?? []) {
    const key = typeof item?.key === 'string' ? item.key.trim() : '';
    if (!key) continue;
    const values = extractInfoboxValues(item);
    if (values.length === 0) continue;
    const existing = byKey.get(key);
    if (existing) existing.push(...values);
    else byKey.set(key, [...values]);
  }

  const excludedTitles = new Set(
    [originalTitle, nameCn]
      .filter((v): v is string => Boolean(v))
      .map((v) => v.toLowerCase()),
  );
  const aliasSet = new Set<string>();
  const aliases: string[] = [];
  for (const raw of byKey.get('别名') ?? []) {
    const cleaned = raw.trim().slice(0, 120);
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (excludedTitles.has(lower) || aliasSet.has(lower)) continue;
    aliasSet.add(lower);
    aliases.push(cleaned);
    if (aliases.length >= 20) break;
  }

  let author = pickInfoboxField(byKey, AUTHOR_KEYS_BY_TYPE[subjectType]);
  // 书籍无独立「作者」键但同时存在「原作」与「作画」时合并展示
  if (subjectType === 'book' && !byKey.has('作者')) {
    const combined = [
      ...(byKey.get('原作') ?? []),
      ...(byKey.get('作画') ?? []),
    ];
    if (combined.length > 0) {
      author = [...new Set(combined)].join(' / ').slice(0, 240);
    }
  }

  const publisher =
    subjectType === 'book'
      ? pickInfoboxField(byKey, ['出版社', '连载杂志'])
      : null;
  const studio =
    subjectType === 'anime' ? parseBangumiSubjectStudio(persons) : null;

  return {
    originalTitle,
    nameCn,
    aliases,
    author,
    publisher,
    studio,
  };
}

export type BangumiSyncPhase = 'full' | 'collections' | 'metadata';

export interface SyncBangumiOptions {
  /** full=默认（收藏+增量详情）；collections=仅拉收藏；metadata=按游标分批全量刷新详情。 */
  phase?: BangumiSyncPhase;
  /** phase='metadata' 时的分页游标（上一批最后一条已处理作品的 id）。 */
  cursor?: string;
  /** phase='metadata' 时的单批上限（1..20，默认 15）。 */
  limit?: number;
}

export interface SyncResult {
  ok: boolean;
  synced: number;
  reason?: string;
  /** 本次每类同步到的条数（配置缺失或仅刷详情阶段没有这一项）。 */
  byType?: Record<BangumiSubjectType, number>;
  /** 待补全详情的总条目数（phase='collections' 时返回，供前端展示总进度）。 */
  metadataTotal?: number;
  /** 本次成功补全/刷新详情（infobox / persons）的条目数。 */
  metadataEnriched?: number;
  /** 本批推进处理的条目数（phase='metadata' 时返回）。 */
  metadataProcessed?: number;
  /** 仍待补全详情的条目数。 */
  metadataRemaining?: number;
  /** phase='metadata' 时的下一页游标；全部完成时为 null。 */
  nextCursor?: string | null;
  /** 本批是否触发上游 429 限流（前端可退避后继续）。 */
  rateLimited?: boolean;
}

/** Bangumi 单页上限 100；多数账号一次请求就能拿到全部收藏。 */
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const FETCH_TIMEOUT_MS = 15000;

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
    } catch (error) {
      const isAbort = error instanceof Error && error.name === 'AbortError';
      console.error('[bangumi] fetchCollections failed', {
        username,
        offset,
        isAbort,
        error,
      });
      // 本地直连 api.bgm.tv 常常不通（需代理）；这里如实返回失败，不抛 500
      return { ok: false, reason: isAbort ? 'fetch_timeout' : 'fetch_failed' };
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      console.error('[bangumi] fetchCollections upstream error', {
        username,
        offset,
        status: res.status,
      });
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

/** 一行 13 列，按 6 行一批写入（78 < D1 的 100 绑定参数上限）。 */
const INSERT_CHUNK = 6;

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
          originalTitle: sql`excluded.original_title`,
          nameCn: sql`excluded.name_cn`,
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
 * 单批补全条目详情的默认上限：动画每条会发 /subjects/{id} 与 /persons 两次子请求，
 * 控制在 20 条内（全动画 ≤ 40 次子请求），确保低于 Cloudflare Workers 免费版 50 次子请求上限。
 */
const META_ENRICH_BATCH_SIZE = 20;
const META_MANUAL_BATCH_SIZE = 15;
const META_ENRICH_MAX_BATCH = 20;
const META_ENRICH_CONCURRENCY = 4;

type FetchSubjectDetailResult =
  | { kind: 'ok'; detail: BangumiSubjectDetail }
  | { kind: 'not_found' }
  | { kind: 'rate_limited' }
  | { kind: 'failed' };

type FetchSubjectPersonsResult =
  | { kind: 'ok'; persons: BangumiSubjectPerson[] }
  | { kind: 'not_found' }
  | { kind: 'rate_limited' }
  | { kind: 'failed' };

async function fetchSubjectDetail(
  bangumiId: number,
  token: string,
): Promise<FetchSubjectDetailResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`https://api.bgm.tv/v0/subjects/${bangumiId}`, {
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        'user-agent': 'myon-blog/1.0 (https://myon.top)',
      },
      signal: controller.signal,
    });
    if (res.status === 404) return { kind: 'not_found' };
    if (res.status === 429) return { kind: 'rate_limited' };
    if (!res.ok) return { kind: 'failed' };
    const detail = (await res.json()) as BangumiSubjectDetail;
    return { kind: 'ok', detail };
  } catch {
    return { kind: 'failed' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSubjectPersons(
  bangumiId: number,
  token: string,
): Promise<FetchSubjectPersonsResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://api.bgm.tv/v0/subjects/${bangumiId}/persons`,
      {
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${token}`,
          'user-agent': 'myon-blog/1.0 (https://myon.top)',
        },
        signal: controller.signal,
      },
    );
    if (res.status === 404) return { kind: 'not_found' };
    if (res.status === 429) return { kind: 'rate_limited' };
    if (!res.ok) return { kind: 'failed' };
    const payload = (await res.json()) as unknown;
    return {
      kind: 'ok',
      persons: Array.isArray(payload)
        ? (payload as BangumiSubjectPerson[])
        : [],
    };
  } catch {
    return { kind: 'failed' };
  } finally {
    clearTimeout(timer);
  }
}

export interface EnrichBangumiMetadataOptions {
  batchSize?: number;
  /** true 时按 id 游标全量刷新全部条目（供手动同步分批执行）；false 仅补 metaSyncedAt IS NULL。 */
  refreshAll?: boolean;
  /** refreshAll=true 时的上一批尾游标（id > cursor）。 */
  cursor?: string;
}

export interface EnrichBangumiMetadataResult {
  enriched: number;
  processed: number;
  remaining: number;
  nextCursor: string | null;
  rateLimited: boolean;
}

/**
 * 补全或按游标全量刷新追番条目详情（别名、作者、出版社来自 /subjects/{id}，
 * 动画制作公司 studio 来自 /subjects/{id}/persons 的「动画制作」）；遇 429 立即中止。
 */
export async function enrichBangumiMetadata(
  env: AppBindings,
  token: string,
  optionsOrBatchSize:
    | number
    | EnrichBangumiMetadataOptions = META_ENRICH_BATCH_SIZE,
): Promise<EnrichBangumiMetadataResult> {
  const options: EnrichBangumiMetadataOptions =
    typeof optionsOrBatchSize === 'number'
      ? { batchSize: optionsOrBatchSize }
      : optionsOrBatchSize;
  const batchSize = Math.max(
    1,
    Math.min(
      META_ENRICH_MAX_BATCH,
      Math.floor(options.batchSize ?? META_ENRICH_BATCH_SIZE),
    ),
  );
  const refreshAll = Boolean(options.refreshAll);
  const cursor = options.cursor?.trim() || undefined;

  const db = getDb(env.DB);
  const queryCond = refreshAll
    ? cursor
      ? and(isNotNull(bangumiShows.bangumiId), gt(bangumiShows.id, cursor))
      : isNotNull(bangumiShows.bangumiId)
    : and(isNotNull(bangumiShows.bangumiId), isNull(bangumiShows.metaSyncedAt));

  const pendingRows = await db
    .select({
      id: bangumiShows.id,
      bangumiId: bangumiShows.bangumiId,
      subjectType: bangumiShows.subjectType,
      originalTitle: bangumiShows.originalTitle,
      nameCn: bangumiShows.nameCn,
    })
    .from(bangumiShows)
    .where(queryCond)
    .orderBy(
      ...(refreshAll
        ? [asc(bangumiShows.id)]
        : [desc(bangumiShows.updatedAt), asc(bangumiShows.id)]),
    )
    .limit(batchSize + 1);

  if (pendingRows.length === 0) {
    return {
      enriched: 0,
      processed: 0,
      remaining: 0,
      nextCursor: null,
      rateLimited: false,
    };
  }

  const hasMore = pendingRows.length > batchSize;
  const batch = pendingRows.slice(0, batchSize);
  let enriched = 0;
  let processed = 0;
  let rateLimited = false;
  let lastCompletedId: string | null = cursor ?? null;

  for (let i = 0; i < batch.length; i += META_ENRICH_CONCURRENCY) {
    if (rateLimited) break;
    const slice = batch.slice(i, i + META_ENRICH_CONCURRENCY);
    const results = await Promise.all(
      slice.map(async (row) => {
        if (typeof row.bangumiId !== 'number') {
          return { row, detailRes: null, personsRes: null };
        }
        const isAnime = row.subjectType === 'anime';
        const [detailRes, personsRes] = await Promise.all([
          fetchSubjectDetail(row.bangumiId, token),
          isAnime
            ? fetchSubjectPersons(row.bangumiId, token)
            : Promise.resolve<FetchSubjectPersonsResult | null>(null),
        ]);
        return { row, detailRes, personsRes };
      }),
    );

    const now = new Date().toISOString();
    for (const { row, detailRes, personsRes } of results) {
      if (!detailRes) continue;
      if (
        detailRes.kind === 'rate_limited' ||
        personsRes?.kind === 'rate_limited'
      ) {
        rateLimited = true;
        // 遇到 429 时立即停止推进游标，避免跳过限流条目
        break;
      }

      processed += 1;
      lastCompletedId = row.id;

      if (detailRes.kind === 'not_found') {
        await db
          .update(bangumiShows)
          .set({ metaSyncedAt: now })
          .where(eq(bangumiShows.id, row.id));
        enriched += 1;
        continue;
      }
      if (detailRes.kind !== 'ok') continue;

      const subjectType: BangumiSubjectType = isBangumiSubjectType(
        row.subjectType,
      )
        ? row.subjectType
        : 'anime';
      const personsKnown =
        subjectType !== 'anime' ||
        personsRes?.kind === 'ok' ||
        personsRes?.kind === 'not_found';
      // 增量模式下动画的 /persons 临时失败时暂不标记 metaSyncedAt，留待下次重试
      if (!refreshAll && subjectType === 'anime' && !personsKnown) {
        continue;
      }

      const persons =
        personsRes && personsRes.kind === 'ok' ? personsRes.persons : [];
      const meta = parseBangumiSubjectMetadata(
        detailRes.detail,
        subjectType,
        persons,
      );
      await db
        .update(bangumiShows)
        .set({
          ...(row.originalTitle ? {} : { originalTitle: meta.originalTitle }),
          ...(row.nameCn ? {} : { nameCn: meta.nameCn }),
          aliases:
            meta.aliases.length > 0 ? JSON.stringify(meta.aliases) : null,
          author: meta.author,
          publisher: meta.publisher,
          ...(personsKnown ? { studio: meta.studio } : {}),
          metaSyncedAt: now,
        })
        .where(eq(bangumiShows.id, row.id));
      enriched += 1;
    }
  }

  let nextCursor: string | null = null;
  let remaining = 0;

  if (refreshAll) {
    const moreAfterBatch = hasMore || processed < batch.length;
    nextCursor = moreAfterBatch ? lastCompletedId : null;
    if (moreAfterBatch) {
      const remCond = lastCompletedId
        ? and(
            isNotNull(bangumiShows.bangumiId),
            gt(bangumiShows.id, lastCompletedId),
          )
        : isNotNull(bangumiShows.bangumiId);
      const countRows = await db
        .select({ total: sql<number>`count(*)` })
        .from(bangumiShows)
        .where(remCond);
      remaining =
        Number(countRows[0]?.total) || Math.max(1, batch.length - processed);
    }
  } else {
    remaining = Math.max(0, batch.length - enriched);
    if (hasMore) {
      const countRows = await db
        .select({ total: sql<number>`count(*)` })
        .from(bangumiShows)
        .where(queryCond);
      remaining = Number(countRows[0]?.total) || remaining;
    }
  }

  return { enriched, processed, remaining, nextCursor, rateLimited };
}

/**
 * 同步 Bangumi 收藏与条目详情：
 * - phase='full'（默认，供 Cron 与兼容旧调用）：拉全量收藏 + 增量补全一批未同步过详情的条目；
 * - phase='collections'（手动同步第 1 阶段）：仅拉全量收藏并统计需补全详情的总条目数；
 * - phase='metadata'（手动同步第 2..N 阶段）：按 id 游标分批全量刷新所有条目的 infobox 与动画 /persons。
 */
export async function syncBangumi(
  env: AppBindings,
  options: SyncBangumiOptions = {},
): Promise<SyncResult> {
  const token = env.BANGUMI_ACCESS_TOKEN;
  const username = env.BANGUMI_USERNAME;
  if (!token || !username) {
    return { ok: true, synced: 0, reason: 'not_configured' };
  }

  const phase: BangumiSyncPhase = options.phase ?? 'full';

  if (phase === 'metadata') {
    const batchSize = options.limit ?? META_MANUAL_BATCH_SIZE;
    const metaResult = await enrichBangumiMetadata(env, token, {
      batchSize,
      refreshAll: true,
      cursor: options.cursor,
    });
    return {
      ok: true,
      synced: 0,
      metadataEnriched: metaResult.enriched,
      metadataProcessed: metaResult.processed,
      metadataRemaining: metaResult.remaining,
      nextCursor: metaResult.nextCursor,
      ...(metaResult.rateLimited ? { rateLimited: true } : {}),
    };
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

  if (phase === 'collections') {
    const countRows = await getDb(env.DB)
      .select({ total: sql<number>`count(*)` })
      .from(bangumiShows)
      .where(isNotNull(bangumiShows.bangumiId));
    const metadataTotal = Number(countRows[0]?.total) || rows.length;
    return {
      ok: true,
      synced: rows.length,
      byType,
      metadataTotal,
      metadataRemaining: metadataTotal,
    };
  }

  let metadataEnriched = 0;
  let metadataRemaining = 0;
  try {
    const metaResult = await enrichBangumiMetadata(env, token);
    metadataEnriched = metaResult.enriched;
    metadataRemaining = metaResult.remaining;
  } catch (error) {
    console.error('[bangumi] 增量补全条目详情失败', error);
  }

  return {
    ok: true,
    synced: rows.length,
    byType,
    ...(metadataEnriched > 0 || metadataRemaining > 0
      ? { metadataEnriched, metadataRemaining }
      : {}),
  };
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

/** 解析 D1 存储的别名 JSON 数组字符串；非法或空值返回空数组。 */
export function parseStoredAliases(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function toBangumiShow(
  row: typeof bangumiShows.$inferSelect,
): BangumiShow {
  const subjectType: BangumiSubjectType = isBangumiSubjectType(row.subjectType)
    ? row.subjectType
    : 'anime';
  return {
    id: row.id,
    subjectType,
    bangumiId: row.bangumiId,
    title: row.title,
    originalTitle: row.originalTitle ?? null,
    nameCn: row.nameCn ?? null,
    aliases: parseStoredAliases(row.aliases),
    author: row.author ?? null,
    publisher: row.publisher ?? null,
    studio: row.studio ?? null,
    metaSyncedAt: row.metaSyncedAt ?? null,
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
