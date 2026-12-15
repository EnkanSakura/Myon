import {
  aboutKey,
  type BangumiFeaturedScope,
  type BangumiStatus,
  type BangumiSubjectType,
  bangumiSubjectTypes,
  isIconifyIconName,
  paginationSchema,
  parseBangumiCategories,
  toPublicSiteSettings,
} from '@myon/shared';
import { and, asc, desc, eq, notInArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { requireAdmin } from '../auth';
import {
  isBangumiSubjectType,
  readBangumiFeatured,
  readBangumiFeaturedIds,
  readBangumiRanking,
  toBangumiShow,
} from '../bangumi';
import { getDb } from '../db/client';
import {
  bangumiShows,
  galleryItems,
  moments,
  posts,
  siteContent,
  tools,
} from '../db/schema';
import { MAX_ICONS, resolveIconSvgs } from '../icons';
import {
  BANGUMI_COVER_CACHE_SECONDS,
  BANGUMI_COVER_FALLBACK_CACHE_SECONDS,
  BANGUMI_COVER_QUALITY,
  bangumiCoverR2Key,
  bangumiUpstreamCandidates,
  isBangumiCoverContentType,
  MAX_BANGUMI_COVER_BYTES,
  normalizeBangumiCoverUrl,
  parseBangumiCoverWidth,
} from '../image';
import { fetchLinkPreview } from '../link-preview';
import { renderArticle, renderMarkdown } from '../markdown';
import { readMediaCount } from '../media';
import { momentResponse } from '../moments';
import { readSiteSettings, sanitizeFooterHtml } from '../site';
import { readTraffic } from '../traffic';
import type { AppBindings } from '../types';
import admin from './v1/admin';
import toolWorkbench from './v1/tools-workbench';
import { validationError } from './validation';

/**
 * v1 契约。挂载在 `apiBasePath`（/api/v1）下。
 *
 * 这里的路径和响应结构一旦发布就当作契约：破坏性改动请新增 v2 并在
 * `app.ts` 里同时挂载，不要就地改 v1 —— 手机端 App 无法强制用户升级，
 * 旧版本可能长期在线上。
 */
const v1 = new Hono<{ Bindings: AppBindings }>();

/** 文章与动态的分类统计，/categories 与 /stats 共用。 */
async function readCategoryCounts(client: ReturnType<typeof getDb>) {
  const [postRows, momentRows] = await Promise.all([
    client
      .select({ name: posts.category, count: sql<number>`count(*)` })
      .from(posts)
      .where(eq(posts.status, 'published'))
      .groupBy(posts.category)
      .orderBy(desc(sql`count(*)`)),
    client
      .select({ name: moments.category, count: sql<number>`count(*)` })
      .from(moments)
      .where(eq(moments.visibility, 'public'))
      .groupBy(moments.category)
      .orderBy(desc(sql`count(*)`)),
  ]);

  return { posts: postRows, moments: momentRows };
}

v1.get('/posts', async (c) => {
  const db = getDb(c.env.DB);
  const category = c.req.query('category');
  const parsed = paginationSchema.safeParse(c.req.query());
  if (!parsed.success) return validationError(c, parsed.error);
  const { limit, offset } = parsed.data;
  const published = eq(posts.status, 'published');
  const where = category
    ? and(published, eq(posts.category, category))
    : published;

  const rows = await db
    .select({
      id: posts.id,
      slug: posts.slug,
      title: posts.title,
      excerpt: posts.excerpt,
      category: posts.category,
      publishedAt: posts.publishedAt,
      readingMinutes: posts.readingMinutes,
      coverKey: posts.coverKey,
    })
    .from(posts)
    .where(where)
    .orderBy(desc(posts.publishedAt))
    .limit(limit)
    .offset(offset);
  const totalRows = await db
    .select({ total: sql<number>`count(*)` })
    .from(posts)
    .where(where);

  return c.json({
    items: rows,
    total: totalRows[0]?.total ?? 0,
    limit,
    offset,
  });
});

v1.get('/posts/:slug', async (c) => {
  const db = getDb(c.env.DB);
  const row = await db
    .select()
    .from(posts)
    .where(eq(posts.slug, c.req.param('slug')))
    .get();

  if (row?.status !== 'published') {
    return c.json({ error: 'not_found' }, 404);
  }

  const { html, toc } = renderArticle(row.bodyMd);

  return c.json({
    ...row,
    html,
    toc,
  });
});

v1.get('/about', async (c) => {
  const db = getDb(c.env.DB);
  const row = await db
    .select()
    .from(siteContent)
    .where(eq(siteContent.key, aboutKey))
    .get();

  if (!row) {
    return c.json({ key: 'about', markdown: '', html: '', updatedAt: null });
  }

  return c.json({
    key: row.key,
    markdown: row.markdown,
    html: renderMarkdown(row.markdown),
    updatedAt: row.updatedAt,
  });
});

/** 前台需要的站点配置：主题色与页脚文案，后台可改。 */
v1.get('/site', async (c) => {
  const settings = await readSiteSettings(c.env.SETTINGS);
  const publicSettings = toPublicSiteSettings(settings);
  publicSettings.footerTech = sanitizeFooterHtml(publicSettings.footerTech);
  publicSettings.footerIcp = sanitizeFooterHtml(publicSettings.footerIcp);
  return c.json({ settings: publicSettings });
});

/** 联系方式用到的 Iconify 图标：批量取回并过滤成可内联的 SVG。 */
v1.get('/icons', async (c) => {
  const names = (c.req.query('names') ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);

  if (names.length === 0) return c.json({ icons: [] });
  if (names.length > MAX_ICONS) return c.json({ error: 'too_many_icons' }, 400);
  if (!names.every((name) => isIconifyIconName(name)))
    return c.json({ error: 'invalid_icon_name' }, 400);

  const icons = await resolveIconSvgs(names);
  return c.json({ icons }, 200, { 'Cache-Control': 'public, max-age=3600' });
});

/** 前台工具页：只返回启用中的工具，按后台排序。 */
v1.get('/tools', async (c) => {
  const db = getDb(c.env.DB);
  const items = await db
    .select()
    .from(tools)
    .where(eq(tools.enabled, true))
    .orderBy(asc(tools.position), asc(tools.id));
  return c.json({ items });
});

/**
 * 工具工作台（旧站移植）：X 媒体解析与中转下载、漫画下载器。
 * 与 GET /tools 的列表接口共用 /tools 前缀，子路由见 tools-workbench.ts。
 */
v1.route('/tools', toolWorkbench);

/**
 * 外部网站卡片元数据：给文章里的 `::link{url="…"}` 补标题/描述/favicon。
 * 服务端做 SSRF 限制与 7 天 KV 缓存；失败时返回 ok:false，前端降级成普通链接卡。
 */
v1.get('/link-preview', async (c) => {
  const raw = (c.req.query('url') ?? '').trim();
  if (!raw) return c.json({ ok: false, error: 'url_required' }, 400);

  const result = await fetchLinkPreview(c.env, raw);
  c.header('Cache-Control', 'public, max-age=3600');
  if (!result.ok) return c.json({ ok: false, error: result.reason });
  return c.json({ ok: true, item: result.item });
});

/** 后台总览用：最近 30 天访问量（只读、不缓存；需管理员鉴权，新调用请用 /api/v1/admin/traffic）。 */
v1.get('/traffic', requireAdmin, async (c) => {
  const traffic = await readTraffic(c.env.DB);
  return c.json(traffic, 200, { 'Cache-Control': 'no-store' });
});

v1.get('/moments', async (c) => {
  const db = getDb(c.env.DB);
  const category = c.req.query('category');
  const parsed = paginationSchema.safeParse(c.req.query());
  if (!parsed.success) return validationError(c, parsed.error);
  const { limit, offset } = parsed.data;
  const isPublic = eq(moments.visibility, 'public');
  const where = category
    ? and(isPublic, eq(moments.category, category))
    : isPublic;

  const rows = await db
    .select({
      id: moments.id,
      body: moments.body,
      category: moments.category,
      pinned: moments.pinned,
      mediaKey: moments.mediaKey,
      mediaSize: moments.mediaSize,
      media: moments.media,
      createdAt: moments.createdAt,
    })
    .from(moments)
    .where(where)
    .orderBy(desc(moments.pinned), desc(moments.createdAt))
    .limit(limit)
    .offset(offset);
  const totalRows = await db
    .select({ total: sql<number>`count(*)` })
    .from(moments)
    .where(where);

  return c.json({
    items: rows.map(momentResponse),
    total: totalRows[0]?.total ?? 0,
    limit,
    offset,
  });
});

v1.get('/categories', async (c) => {
  const counts = await readCategoryCounts(getDb(c.env.DB));
  return c.json(counts);
});

v1.get('/gallery', async (c) => {
  const db = getDb(c.env.DB);
  const parsed = paginationSchema.safeParse(c.req.query());
  if (!parsed.success) return validationError(c, parsed.error);
  const { limit, offset } = parsed.data;
  const where = eq(galleryItems.displayed, true);

  const rows = await db
    .select()
    .from(galleryItems)
    .where(where)
    .orderBy(asc(galleryItems.position), desc(galleryItems.createdAt))
    .limit(limit)
    .offset(offset);
  const totalRows = await db
    .select({ total: sql<number>`count(*)` })
    .from(galleryItems)
    .where(where);

  return c.json({
    items: rows,
    total: totalRows[0]?.total ?? 0,
    limit,
    offset,
  });
});

/** 把 ArrayBuffer 转成一次性字节流，供 Cloudflare Images info / transform 消费。 */
function bytesStream(bytes: ArrayBuffer): ReadableStream<Uint8Array> {
  return new Response(bytes).body as ReadableStream<Uint8Array>;
}

/** 将非关键的缓存回填挂到 Worker waitUntil，避免阻塞响应返回。 */
function runInBackground(
  c: { executionCtx: { waitUntil(promise: Promise<unknown>): void } },
  task: Promise<unknown>,
): void {
  const safe = task.catch((error) => {
    console.error('[bangumi-cover] background task failed', error);
  });
  try {
    c.executionCtx.waitUntil(safe);
  } catch {
    // 单测或非 Workers 环境没有 ExecutionContext，允许后台任务自然完成。
  }
}

/** 仅允许本站 D1 已收录的追番封面写入 R2 / 触发 Images 变换，防止外部刷额度。 */
async function isKnownBangumiCover(
  env: AppBindings,
  target: string,
): Promise<boolean> {
  try {
    const rows = await getDb(env.DB)
      .select({ id: bangumiShows.id })
      .from(bangumiShows)
      .where(eq(bangumiShows.coverSource, target))
      .limit(1);
    return rows.length > 0;
  } catch (error) {
    console.error('[bangumi-cover] allowlist lookup failed', error);
    return false;
  }
}

type CoverUpstreamResult =
  | { ok: true; body: ArrayBuffer; contentType: string }
  | { ok: false; status: 413 | 502; error: string };

/** 本地开发态判定：用于在 dev 模式下跳过远端图片回源，避免阻塞页面加载。 */
function isLocalDevEnvironment(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === 'development' || normalized === 'dev';
}

/** 回源单次超时：缩略图正常 <1.5s，超时即快速失败避免拖死页面 load。 */
const COVER_UPSTREAM_TIMEOUT_MS = 6000;

/** 按候选顺序回源拉取封面（先拉 Bangumi 400px 缩略图，仅 HTTP 错误时回退原图；网络/超时立即失败）。 */
async function fetchBangumiUpstream(
  candidates: string[],
): Promise<CoverUpstreamResult> {
  let lastError: CoverUpstreamResult = {
    ok: false,
    status: 502,
    error: 'cover_fetch_failed',
  };

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const isLast = index === candidates.length - 1;
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      COVER_UPSTREAM_TIMEOUT_MS,
    );
    try {
      const upstream = await fetch(candidate, {
        headers: {
          accept: 'image/avif,image/webp,image/png,image/jpeg,image/*',
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          referer: 'https://bgm.tv/',
        },
        signal: controller.signal,
      });
      if (!upstream.ok) {
        lastError = {
          ok: false,
          status: 502,
          error: `cover_upstream_${upstream.status}`,
        };
        if (!isLast) continue;
        return lastError;
      }

      const declaredLength = Number(
        upstream.headers.get('content-length') ?? 0,
      );
      if (
        Number.isFinite(declaredLength) &&
        declaredLength > MAX_BANGUMI_COVER_BYTES
      ) {
        lastError = { ok: false, status: 413, error: 'cover_too_large' };
        if (!isLast) continue;
        return lastError;
      }

      const contentType = upstream.headers.get('content-type');
      if (!isBangumiCoverContentType(contentType)) {
        lastError = {
          ok: false,
          status: 502,
          error: 'invalid_cover_content_type',
        };
        if (!isLast) continue;
        return lastError;
      }

      const body = await upstream.arrayBuffer();
      if (body.byteLength > MAX_BANGUMI_COVER_BYTES) {
        lastError = { ok: false, status: 413, error: 'cover_too_large' };
        if (!isLast) continue;
        return lastError;
      }

      return {
        ok: true,
        body,
        contentType: contentType || 'image/jpeg',
      };
    } catch (error) {
      // 同主机网络不可达或超时时不再重试原图，避免单张封面把等待时间翻倍。
      console.error('[bangumi-cover] upstream fetch failed', candidate, error);
      return { ok: false, status: 502, error: 'cover_fetch_failed' };
    } finally {
      clearTimeout(timer);
    }
  }

  return lastError;
}

/** 用 Cloudflare Images 绑定等比缩小（不放大）并输出 WebP；绑定缺失或失败返回 null。 */
async function transformBangumiCover(
  images: ImagesBinding | undefined,
  bytes: ArrayBuffer,
  targetWidth: number,
): Promise<{ body: ArrayBuffer; contentType: string } | null> {
  if (!images) return null;
  try {
    const info = await images.info(bytesStream(bytes));
    if (!('width' in info) || !('height' in info)) return null;
    const pipeline = images.input(bytesStream(bytes));
    const resized =
      info.width > targetWidth
        ? pipeline.transform({
            width: targetWidth,
            height: Math.max(
              1,
              Math.round(info.height * (targetWidth / info.width)),
            ),
          })
        : pipeline;
    const result = await resized.output({
      format: 'image/webp',
      quality: BANGUMI_COVER_QUALITY,
    });
    return {
      body: await result.response().arrayBuffer(),
      contentType: 'image/webp',
    };
  } catch (error) {
    console.error('[bangumi-cover] image transform failed', targetWidth, error);
    return null;
  }
}

/**
 * Bangumi 封面代理：浏览器只访问本站，不直接连 lain.bgm.tv。
 * 缓存层级：Edge Cache API → R2 二层缓存（仅 D1 已收录封面 + 统一缩放宽）→ 上游缩略图 + Images WebP。
 * 不带 `w` 参数时保留原有 v1 原图透传契约。
 */
v1.get('/bangumi/cover', async (c) => {
  const target = normalizeBangumiCoverUrl(c.req.query('src'));
  if (!target) {
    return c.json({ error: 'invalid_cover_url' }, 400);
  }
  const parsedWidth = parseBangumiCoverWidth(c.req.query('w'));
  if (!parsedWidth.ok) {
    return c.json({ error: 'invalid_cover_width' }, 400);
  }
  const width = parsedWidth.width;

  const cache =
    typeof caches !== 'undefined'
      ? ((caches as unknown as { default?: Cache }).default ?? null)
      : null;
  const cacheUrl = new URL(c.req.url);
  cacheUrl.search = '';
  cacheUrl.searchParams.set('src', target);
  if (width !== null) cacheUrl.searchParams.set('w', String(width));
  const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });

  if (cache) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        // Cache API 返回的 Response 头是不可变的，而 secureHeaders() 中间件会在
        // 响应上补安全头；直接原样返回会抛 "Can't modify immutable headers"
        // （接口变成 500，还会带着一年的缓存头被边缘缓存），这里复制成可变响应。
        return new Response(hit.body, {
          status: hit.status,
          statusText: hit.statusText,
          headers: new Headers(hit.headers),
        });
      }
    } catch (error) {
      console.error('[bangumi-cover] cache read failed', error);
    }
  }

  let known = false;
  let r2Key: string | null = null;
  if (width !== null) {
    known = await isKnownBangumiCover(c.env, target);
    if (known) {
      r2Key = await bangumiCoverR2Key(target, width);
      if (typeof c.env.MEDIA?.get === 'function') {
        try {
          const object = await c.env.MEDIA.get(r2Key);
          if (object) {
            const bytes = await object.arrayBuffer();
            const response = new Response(bytes, {
              status: 200,
              headers: {
                'content-type':
                  object.httpMetadata?.contentType || 'image/webp',
                'cache-control': `public, max-age=${BANGUMI_COVER_CACHE_SECONDS}, immutable`,
                'access-control-allow-origin': '*',
                'x-content-type-options': 'nosniff',
                'x-cover-cache': 'r2',
              },
            });
            if (cache) {
              runInBackground(c, cache.put(cacheKey, response.clone()));
            }
            return response;
          }
        } catch (error) {
          console.error('[bangumi-cover] r2 read failed', r2Key, error);
        }
      }
    }
  }

  // 本地开发态跳过远端图片回源（如 lain.bgm.tv），防止网络不可达时阻塞页面加载；
  // 若本地 R2 / Cache 已有缓存，上方已直接命中返回。
  if (isLocalDevEnvironment(c.env.ENVIRONMENT)) {
    return new Response(null, {
      status: 204,
      headers: {
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
        'x-cover-cache': 'dev-skip',
      },
    });
  }

  const upstream = await fetchBangumiUpstream(
    bangumiUpstreamCandidates(target, width),
  );
  if (!upstream.ok) {
    return c.json({ error: upstream.error }, upstream.status);
  }

  let finalBody = upstream.body;
  let finalContentType = upstream.contentType;
  let optimized = false;
  if (width !== null && known) {
    const transformed = await transformBangumiCover(
      c.env.IMAGES,
      upstream.body,
      width,
    );
    if (transformed) {
      finalBody = transformed.body;
      finalContentType = transformed.contentType;
      optimized = true;
    }
  }

  const isFallback = width !== null && known && !optimized;
  const cacheControl = isFallback
    ? `public, max-age=${BANGUMI_COVER_FALLBACK_CACHE_SECONDS}`
    : `public, max-age=${BANGUMI_COVER_CACHE_SECONDS}, immutable`;

  const response = new Response(finalBody, {
    status: 200,
    headers: {
      'content-type': finalContentType,
      'cache-control': cacheControl,
      'access-control-allow-origin': '*',
      'x-content-type-options': 'nosniff',
    },
  });

  if (
    width !== null &&
    known &&
    optimized &&
    r2Key &&
    typeof c.env.MEDIA?.put === 'function'
  ) {
    runInBackground(
      c,
      c.env.MEDIA.put(r2Key, finalBody.slice(0), {
        httpMetadata: {
          contentType: finalContentType,
          cacheControl,
        },
      }),
    );
  }

  if (cache) {
    runInBackground(c, cache.put(cacheKey, response.clone()));
  }

  return response;
});

/** 推荐条目（总览 + 五类，各最多 6 条自定义顺序）。 */
v1.get('/bangumi/featured', async (c) => {
  const featured = await readBangumiFeatured(getDb(c.env.DB));
  return c.json(featured);
});

/** 作品排行（全站共用档位 + 五类榜单）。 */
v1.get('/bangumi/ranking', async (c) => {
  const ranking = await readBangumiRanking(getDb(c.env.DB));
  return c.json(ranking);
});

/** 追番作品类别的自定义排序与可见性（存在站点设置 KV，前后台共用）。 */
v1.get('/bangumi/categories', async (c) => {
  const settings = await readSiteSettings(c.env.SETTINGS);
  return c.json({
    categories: parseBangumiCategories(settings.bangumi_categories),
  });
});

v1.get('/bangumi', async (c) => {
  const db = getDb(c.env.DB);
  const parsed = paginationSchema.safeParse(c.req.query());
  if (!parsed.success) return validationError(c, parsed.error);
  const { limit, offset } = parsed.data;

  // ?type= 非法时明确报错，避免把「筛选失败」误当成「没有收藏」。
  const type = c.req.query('type');
  if (type && !isBangumiSubjectType(type)) {
    return c.json({ error: 'invalid_subject_type' }, 400);
  }
  const excludeFeatured = c.req.query('excludeFeatured') === '1';
  const featuredScope: BangumiFeaturedScope =
    type && isBangumiSubjectType(type) ? type : 'overview';
  const excludedIds = excludeFeatured
    ? await readBangumiFeaturedIds(db, featuredScope)
    : [];

  const conditions = [];
  if (type) conditions.push(eq(bangumiShows.subjectType, type));
  if (excludedIds.length > 0) {
    conditions.push(notInArray(bangumiShows.id, excludedIds));
  }
  const where =
    conditions.length === 0
      ? undefined
      : conditions.length === 1
        ? conditions[0]
        : and(...conditions);

  // 默认仍按「在追优先 + 下次放送」排序；?sort=recent 改成最近更新优先。
  const orderBy =
    c.req.query('sort') === 'recent'
      ? [desc(bangumiShows.updatedAt), asc(bangumiShows.title)]
      : [
          sql`case when status = 'watching' then 0 else 1 end`,
          asc(bangumiShows.nextAirAt),
        ];

  const rows = await db
    .select()
    .from(bangumiShows)
    .where(where)
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);
  const totalRows = await db
    .select({ total: sql<number>`count(*)` })
    .from(bangumiShows)
    .where(where);

  return c.json({
    items: rows.map(toBangumiShow),
    total: totalRows[0]?.total ?? 0,
    limit,
    offset,
  });
});

/** 站点统计：后台总览与前台页头共用，不含任何正文。 */
v1.get('/stats', async (c) => {
  const db = getDb(c.env.DB);

  // 这些查询互不依赖：并发展开，避免首页/后台为十几次串行 D1 往返等待。
  const [
    postAgg,
    momentAgg,
    galleryAgg,
    bangumiAgg,
    galleryCats,
    toolAgg,
    mediaTotal,
    lastPostAt,
    lastMomentAt,
    lastGalleryAt,
    categories,
  ] = await Promise.all([
    db
      .select({
        published: sql<number>`coalesce(sum(case when status = 'published' then 1 else 0 end), 0)`,
        draft: sql<number>`coalesce(sum(case when status = 'draft' then 1 else 0 end), 0)`,
        words: sql<number>`coalesce(sum(case when status = 'published' then length(body_md) else 0 end), 0)`,
      })
      .from(posts),
    db
      .select({ total: sql<number>`count(*)` })
      .from(moments)
      .where(eq(moments.visibility, 'public')),
    db
      .select({
        total: sql<number>`count(*)`,
        displayed: sql<number>`coalesce(sum(case when displayed = 1 then 1 else 0 end), 0)`,
      })
      .from(galleryItems),
    db
      .select({
        subjectType: bangumiShows.subjectType,
        status: bangumiShows.status,
        count: sql<number>`count(*)`,
      })
      .from(bangumiShows)
      .groupBy(bangumiShows.subjectType, bangumiShows.status),
    db
      .select({ name: galleryItems.category, count: sql<number>`count(*)` })
      .from(galleryItems)
      .where(eq(galleryItems.displayed, true))
      .groupBy(galleryItems.category)
      .orderBy(desc(sql`count(*)`)),
    db
      .select({
        total: sql<number>`count(*)`,
        enabled: sql<number>`coalesce(sum(case when enabled = 1 then 1 else 0 end), 0)`,
      })
      .from(tools),
    readMediaCount(c.env),
    db
      .select({ at: sql<string | null>`max(updated_at)` })
      .from(posts)
      .where(eq(posts.status, 'published')),
    db
      .select({ at: sql<string | null>`max(created_at)` })
      .from(moments)
      .where(eq(moments.visibility, 'public')),
    db
      .select({ at: sql<string | null>`max(created_at)` })
      .from(galleryItems)
      .where(eq(galleryItems.displayed, true)),
    readCategoryCounts(db),
  ]);

  const lastUpdated =
    [lastPostAt[0]?.at, lastMomentAt[0]?.at, lastGalleryAt[0]?.at]
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null;

  // 追番统计是全量聚合：按「类型 × 状态」扫一遍，不再只算第一页。
  const bangumiByType = Object.fromEntries(
    bangumiSubjectTypes.map((subjectType) => [
      subjectType,
      { total: 0, watching: 0 },
    ]),
  ) as Record<BangumiSubjectType, { total: number; watching: number }>;
  const bangumiByStatus: Record<BangumiStatus, number> = {
    watching: 0,
    watched: 0,
    wish: 0,
    paused: 0,
  };
  let bangumiTotal = 0;
  let bangumiWatching = 0;
  for (const row of bangumiAgg) {
    const count = Number(row.count) || 0;
    bangumiTotal += count;
    if (row.status === 'watching') bangumiWatching += count;
    const typeSummary = bangumiByType[row.subjectType as BangumiSubjectType];
    if (typeSummary) {
      typeSummary.total += count;
      if (row.status === 'watching') typeSummary.watching += count;
    }
    if (row.status in bangumiByStatus) {
      bangumiByStatus[row.status as BangumiStatus] += count;
    }
  }

  return c.json({
    lastUpdated,
    posts: {
      published: postAgg[0]?.published ?? 0,
      draft: postAgg[0]?.draft ?? 0,
      words: postAgg[0]?.words ?? 0,
    },
    moments: { total: momentAgg[0]?.total ?? 0 },
    gallery: {
      total: galleryAgg[0]?.total ?? 0,
      displayed: galleryAgg[0]?.displayed ?? 0,
      categories: galleryCats,
    },
    bangumi: {
      total: bangumiTotal,
      watching: bangumiWatching,
      byType: bangumiByType,
      byStatus: bangumiByStatus,
    },
    media: { total: mediaTotal },
    tools: {
      total: toolAgg[0]?.total ?? 0,
      enabled: toolAgg[0]?.enabled ?? 0,
    },
    categories,
  });
});

v1.route('/admin', admin);

export default v1;
