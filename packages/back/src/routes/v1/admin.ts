import {
  aboutKey,
  aboutPatchSchema,
  bangumiCategoriesPutSchema,
  bangumiFeaturedPutSchema,
  bangumiRankingPutSchema,
  galleryInputSchema,
  galleryPatchSchema,
  mediaCategoryInputSchema,
  mediaCategoryPatchSchema,
  mediaListQuerySchema,
  mediaPatchSchema,
  mediaUploadCategorySchema,
  momentInputSchema,
  momentPatchSchema,
  paginationSchema,
  parseBangumiCategories,
  postInputSchema,
  postPatchSchema,
  siteSettingsPatchSchema,
  toolInputSchema,
  toolPatchSchema,
} from '@myon/shared';
import { asc, desc, eq, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { requireAdmin } from '../../auth';
import {
  BangumiCurationError,
  type BangumiSyncPhase,
  saveBangumiFeatured,
  saveBangumiRanking,
  syncBangumi,
} from '../../bangumi';
import { getDb } from '../../db/client';
import {
  galleryItems,
  moments,
  posts,
  siteContent,
  tools,
} from '../../db/schema';
import { renderMarkdown } from '../../markdown';
import {
  createMediaCategory,
  deleteMedia,
  deleteMediaCategory,
  listMedia,
  listMediaCategories,
  MediaError,
  storeMedia,
  updateMediaCategory,
  updateMediaMeta,
} from '../../media';
import {
  momentMediaColumns,
  momentResponse,
  normalizeMomentMedia,
  resolveMomentMedia,
} from '../../moments';
import { readSiteSettings, writeSiteSettings } from '../../site';
import { readTraffic } from '../../traffic';
import type { AppBindings } from '../../types';
import { validationError } from '../validation';

/** 后台接口：挂在 /api/v1/admin 下，整组需要管理员身份。 */
const admin = new Hono<{ Bindings: AppBindings }>();

/**
 * 后台响应默认不缓存。后台接口靠 Access cookie 鉴权，但边缘缓存/CDN 按 URL
 * 命中、不区分请求头：一条 200 被缓存后会原样发给未登录访客，401 也会被缓存
 * 住挡掉真正的管理员。后台读写都是实时数据，默认没有缓存价值。
 *
 * 例外：路由自己声明了 Cache-Control 时以路由为准（目前只有媒体库列表用
 * `private, max-age` 让浏览器少查几次 D1）。`private` 只落在当前浏览器、
 * 不进边缘缓存，上面「不能发给未登录访客」的前提仍然成立。
 */
admin.use('*', async (c, next) => {
  await next();
  if (!c.res.headers.has('Cache-Control')) {
    c.header('Cache-Control', 'no-store');
  }
});

admin.use('*', requireAdmin);

type Ctx = Context<{ Bindings: AppBindings }>;

async function readJson(c: Ctx): Promise<unknown | undefined> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

function estimateReadingMinutes(markdown: string): number {
  const chars = markdown.replace(/\s/g, '').length;
  return Math.max(1, Math.min(999, Math.ceil(chars / 400)));
}

// ---------------------------------------------------------------------------
// 访问统计
// ---------------------------------------------------------------------------

/** 后台总览用：最近 30 天访问量（需管理员鉴权，整组默认 no-store）。 */
admin.get('/traffic', async (c) => {
  const traffic = await readTraffic(c.env.DB);
  return c.json(traffic);
});

// ---------------------------------------------------------------------------
// 设置
// ---------------------------------------------------------------------------

admin.get('/settings', async (c) => {
  const settings = await readSiteSettings(c.env.SETTINGS);
  return c.json({ settings });
});

admin.put('/settings', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = siteSettingsPatchSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  const settings = await writeSiteSettings(c.env.SETTINGS, parsed.data);
  return c.json({ settings });
});

// ---------------------------------------------------------------------------
// 关于页
// ---------------------------------------------------------------------------

/** 写入 site_content 的 about 行；GET /api/v1/about 的读取逻辑不变。 */
admin.put('/about', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = aboutPatchSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  const updatedAt = new Date().toISOString();
  const db = getDb(c.env.DB);
  await db
    .insert(siteContent)
    .values({ key: aboutKey, markdown: parsed.data.markdown, updatedAt })
    .onConflictDoUpdate({
      target: siteContent.key,
      set: { markdown: parsed.data.markdown, updatedAt },
    });

  return c.json({
    item: {
      key: aboutKey,
      markdown: parsed.data.markdown,
      html: renderMarkdown(parsed.data.markdown),
      updatedAt,
    },
  });
});

// ---------------------------------------------------------------------------
// 文章
// ---------------------------------------------------------------------------

admin.get('/posts', async (c) => {
  const parsed = paginationSchema.safeParse(c.req.query());
  if (!parsed.success) return validationError(c, parsed.error);
  const { limit, offset } = parsed.data;
  const db = getDb(c.env.DB);
  const items = await db
    .select()
    .from(posts)
    .orderBy(desc(posts.updatedAt))
    .limit(limit)
    .offset(offset);
  const totalRows = await db
    .select({ total: sql<number>`count(*)` })
    .from(posts);

  return c.json({ items, total: totalRows[0]?.total ?? 0, limit, offset });
});

admin.get('/posts/:id', async (c) => {
  const db = getDb(c.env.DB);
  const item = await db
    .select()
    .from(posts)
    .where(eq(posts.id, c.req.param('id')))
    .get();
  if (!item) return c.json({ error: 'not_found' }, 404);
  return c.json({ item });
});

admin.post('/posts', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = postInputSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);
  const input = parsed.data;

  const db = getDb(c.env.DB);
  const taken = await db
    .select({ id: posts.id })
    .from(posts)
    .where(eq(posts.slug, input.slug))
    .get();
  if (taken) return c.json({ error: 'slug_taken' }, 409);

  const now = new Date().toISOString();
  const item = {
    id: `p_${crypto.randomUUID()}`,
    slug: input.slug,
    title: input.title,
    excerpt: input.excerpt,
    bodyMd: input.bodyMd,
    status: input.status,
    category: input.category,
    coverKey: input.coverKey ?? null,
    readingMinutes:
      input.readingMinutes ?? estimateReadingMinutes(input.bodyMd),
    publishedAt:
      input.status === 'published'
        ? (input.publishedAt ?? now)
        : (input.publishedAt ?? null),
    updatedAt: now,
    createdAt: now,
  };

  await db.insert(posts).values(item);
  return c.json({ item }, 201);
});

admin.patch('/posts/:id', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = postPatchSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  const id = c.req.param('id');
  const db = getDb(c.env.DB);
  const current = await db.select().from(posts).where(eq(posts.id, id)).get();
  if (!current) return c.json({ error: 'not_found' }, 404);
  if (Object.keys(parsed.data).length === 0) return c.json({ item: current });

  if (parsed.data.slug && parsed.data.slug !== current.slug) {
    const taken = await db
      .select({ id: posts.id })
      .from(posts)
      .where(eq(posts.slug, parsed.data.slug))
      .get();
    if (taken) return c.json({ error: 'slug_taken' }, 409);
  }

  const now = new Date().toISOString();
  const next = { ...current, ...parsed.data, updatedAt: now };

  if (
    parsed.data.bodyMd !== undefined &&
    parsed.data.readingMinutes === undefined
  ) {
    next.readingMinutes = estimateReadingMinutes(parsed.data.bodyMd);
  }
  if (next.status === 'published' && !next.publishedAt) next.publishedAt = now;

  await db
    .update(posts)
    .set({
      slug: next.slug,
      title: next.title,
      excerpt: next.excerpt,
      bodyMd: next.bodyMd,
      status: next.status,
      category: next.category,
      coverKey: next.coverKey,
      readingMinutes: next.readingMinutes,
      publishedAt: next.publishedAt,
      updatedAt: now,
    })
    .where(eq(posts.id, id));

  return c.json({ item: next });
});

admin.delete('/posts/:id', async (c) => {
  const db = getDb(c.env.DB);
  await db.delete(posts).where(eq(posts.id, c.req.param('id')));
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 动态
// ---------------------------------------------------------------------------

admin.get('/moments', async (c) => {
  const parsed = paginationSchema.safeParse(c.req.query());
  if (!parsed.success) return validationError(c, parsed.error);
  const { limit, offset } = parsed.data;
  const db = getDb(c.env.DB);
  const items = await db
    .select()
    .from(moments)
    .orderBy(desc(moments.pinned), desc(moments.createdAt))
    .limit(limit)
    .offset(offset);
  const totalRows = await db
    .select({ total: sql<number>`count(*)` })
    .from(moments);

  return c.json({
    items: items.map(momentResponse),
    total: totalRows[0]?.total ?? 0,
    limit,
    offset,
  });
});

admin.post('/moments', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = momentInputSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);
  const input = parsed.data;
  const media =
    input.media !== undefined
      ? normalizeMomentMedia(input.media)
      : resolveMomentMedia(
          null,
          input.mediaKey ?? null,
          input.mediaSize ?? null,
        );

  const item = {
    id: `m_${crypto.randomUUID()}`,
    body: input.body,
    category: input.category,
    visibility: input.visibility,
    pinned: input.pinned,
    ...momentMediaColumns(media),
    createdAt: new Date().toISOString(),
  };

  await getDb(c.env.DB).insert(moments).values(item);
  return c.json({ item: momentResponse(item) }, 201);
});

admin.patch('/moments/:id', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = momentPatchSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  const id = c.req.param('id');
  const db = getDb(c.env.DB);
  const current = await db
    .select()
    .from(moments)
    .where(eq(moments.id, id))
    .get();
  if (!current) return c.json({ error: 'not_found' }, 404);
  if (Object.keys(parsed.data).length === 0) {
    return c.json({ item: momentResponse(current) });
  }

  const patch = parsed.data;
  // 兼容三种写入方式：新后台传 media 数组；旧后台只传 mediaKey / mediaSize。
  let media = resolveMomentMedia(
    current.media,
    current.mediaKey,
    current.mediaSize,
  );
  if (patch.media !== undefined) {
    media = normalizeMomentMedia(patch.media);
  } else if (patch.mediaKey !== undefined) {
    if (!patch.mediaKey) {
      media = [];
    } else if (media.length) {
      media = [
        {
          key: patch.mediaKey,
          size:
            patch.mediaSize !== undefined
              ? patch.mediaSize
              : (media[0]?.size ?? null),
        },
        ...media.slice(1),
      ];
    } else {
      media = [{ key: patch.mediaKey, size: patch.mediaSize ?? null }];
    }
  } else if (patch.mediaSize !== undefined && media.length) {
    // 只改第一张尺寸：同步进 media 数组，避免数组与旧字段打架。
    media = media.map((entry, index) =>
      index === 0 ? { ...entry, size: patch.mediaSize ?? null } : entry,
    );
  }

  const values = {
    ...(patch.body !== undefined ? { body: patch.body } : {}),
    ...(patch.category !== undefined ? { category: patch.category } : {}),
    ...(patch.visibility !== undefined ? { visibility: patch.visibility } : {}),
    ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
    ...momentMediaColumns(media),
  };
  await db.update(moments).set(values).where(eq(moments.id, id));
  return c.json({ item: momentResponse({ ...current, ...values }) });
});

admin.delete('/moments/:id', async (c) => {
  const db = getDb(c.env.DB);
  await db.delete(moments).where(eq(moments.id, c.req.param('id')));
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 展柜
// ---------------------------------------------------------------------------

admin.get('/gallery', async (c) => {
  const parsed = paginationSchema.safeParse(c.req.query());
  if (!parsed.success) return validationError(c, parsed.error);
  const { limit, offset } = parsed.data;
  const db = getDb(c.env.DB);
  const items = await db
    .select()
    .from(galleryItems)
    .orderBy(galleryItems.position)
    .limit(limit)
    .offset(offset);
  const totalRows = await db
    .select({ total: sql<number>`count(*)` })
    .from(galleryItems);

  return c.json({ items, total: totalRows[0]?.total ?? 0, limit, offset });
});

admin.post('/gallery', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = galleryInputSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);
  const input = parsed.data;

  const taken = await getDb(c.env.DB)
    .select({ id: galleryItems.id })
    .from(galleryItems)
    .where(eq(galleryItems.no, input.no))
    .get();
  if (taken) return c.json({ error: 'no_taken' }, 409);

  const item = {
    id: crypto.randomUUID(),
    no: input.no,
    name: input.name,
    category: input.category,
    era: input.era ?? null,
    note: input.note ?? null,
    mediaKey: input.mediaKey ?? null,
    mediaSize: input.mediaSize ?? null,
    displayed: input.displayed,
    position: input.position,
    createdAt: new Date().toISOString(),
  };

  await getDb(c.env.DB).insert(galleryItems).values(item);
  return c.json({ item }, 201);
});

admin.patch('/gallery/:id', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = galleryPatchSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  const id = c.req.param('id');
  const db = getDb(c.env.DB);
  const current = await db
    .select()
    .from(galleryItems)
    .where(eq(galleryItems.id, id))
    .get();
  if (!current) return c.json({ error: 'not_found' }, 404);
  if (Object.keys(parsed.data).length === 0) return c.json({ item: current });

  if (parsed.data.no && parsed.data.no !== current.no) {
    const taken = await db
      .select({ id: galleryItems.id })
      .from(galleryItems)
      .where(eq(galleryItems.no, parsed.data.no))
      .get();
    if (taken) return c.json({ error: 'no_taken' }, 409);
  }

  const next = { ...current, ...parsed.data };
  await db.update(galleryItems).set(parsed.data).where(eq(galleryItems.id, id));
  return c.json({ item: next });
});

admin.delete('/gallery/:id', async (c) => {
  const db = getDb(c.env.DB);
  await db.delete(galleryItems).where(eq(galleryItems.id, c.req.param('id')));
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 追番
// ---------------------------------------------------------------------------

// 后台追番条目本体由 Bangumi 同步维护（只读）；站内可配置推荐条目与作品排行。

/**
 * 手动触发 Bangumi 同步；未配置令牌时返回 not_configured。
 * 支持分阶段调用：?phase=collections（拉收藏）→ 循环 ?phase=metadata&cursor=…&limit=15（分批全量补全详情）；
 * 不传 phase 时保持原有 full 行为（拉收藏 + 增量补全一批）。
 */
admin.post('/bangumi/sync', async (c) => {
  const rawPhase = c.req.query('phase')?.trim();
  let phase: BangumiSyncPhase = 'full';
  if (rawPhase) {
    if (
      rawPhase !== 'full' &&
      rawPhase !== 'collections' &&
      rawPhase !== 'metadata'
    ) {
      return c.json({ error: 'invalid_sync_phase' }, 400);
    }
    phase = rawPhase;
  }
  const cursor = c.req.query('cursor')?.trim() || undefined;
  const rawLimit = c.req.query('limit');
  let limit: number | undefined;
  if (rawLimit !== undefined && rawLimit !== '') {
    const parsed = Number.parseInt(rawLimit, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 20) {
      return c.json({ error: 'invalid_sync_limit' }, 400);
    }
    limit = parsed;
  }

  const result = await syncBangumi(c.env, { phase, cursor, limit });
  return c.json(result, result.ok ? 200 : 502);
});

/** 保存推荐条目（五类各最多 6 条 + 总览从各类已推荐中选 6 条）。 */
admin.put('/bangumi/featured', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = bangumiFeaturedPutSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  try {
    const featured = await saveBangumiFeatured(getDb(c.env.DB), parsed.data);
    return c.json(featured);
  } catch (error) {
    if (error instanceof BangumiCurationError) {
      return c.json(
        { error: error.code, message: error.message },
        error.status,
      );
    }
    throw error;
  }
});

/** 保存作品排行全站档位与五类榜单条目。 */
admin.put('/bangumi/ranking', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = bangumiRankingPutSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  try {
    const ranking = await saveBangumiRanking(getDb(c.env.DB), parsed.data);
    return c.json(ranking);
  } catch (error) {
    if (error instanceof BangumiCurationError) {
      return c.json(
        { error: error.code, message: error.message },
        error.status,
      );
    }
    throw error;
  }
});

/** 保存追番作品类别的排序与可见性配置（写入站点设置 KV）。 */
admin.put('/bangumi/categories', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = bangumiCategoriesPutSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  const updated = await writeSiteSettings(c.env.SETTINGS, {
    bangumi_categories: JSON.stringify(parsed.data.categories),
  });
  return c.json({
    categories: parseBangumiCategories(updated.bangumi_categories),
  });
});

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

admin.get('/tools', async (c) => {
  const db = getDb(c.env.DB);
  const items = await db
    .select()
    .from(tools)
    .orderBy(asc(tools.position), asc(tools.id));
  return c.json({ items, total: items.length });
});

admin.post('/tools', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = toolInputSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);
  const input = parsed.data;

  const now = new Date().toISOString();
  const item = {
    id: `tool_${crypto.randomUUID()}`,
    slug: input.slug,
    toolKey: input.toolKey ?? null,
    name: input.name,
    description: input.description,
    kind: input.kind,
    keywords: input.keywords,
    href: input.href ?? null,
    enabled: input.enabled,
    position: input.position,
    createdAt: now,
    updatedAt: now,
  };

  const db = getDb(c.env.DB);
  const taken = await db
    .select({ id: tools.id })
    .from(tools)
    .where(eq(tools.slug, input.slug))
    .get();
  if (taken) return c.json({ error: 'slug_taken' }, 409);

  await db.insert(tools).values(item);
  return c.json({ item }, 201);
});

admin.patch('/tools/:id', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = toolPatchSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  const id = c.req.param('id');
  const db = getDb(c.env.DB);
  const current = await db.select().from(tools).where(eq(tools.id, id)).get();
  if (!current) return c.json({ error: 'not_found' }, 404);
  if (Object.keys(parsed.data).length === 0) return c.json({ item: current });

  if (parsed.data.slug && parsed.data.slug !== current.slug) {
    const taken = await db
      .select({ id: tools.id })
      .from(tools)
      .where(eq(tools.slug, parsed.data.slug))
      .get();
    if (taken) return c.json({ error: 'slug_taken' }, 409);
  }

  const updatedAt = new Date().toISOString();
  await db
    .update(tools)
    .set({ ...parsed.data, updatedAt })
    .where(eq(tools.id, id));
  return c.json({ item: { ...current, ...parsed.data, updatedAt } });
});

admin.delete('/tools/:id', async (c) => {
  const db = getDb(c.env.DB);
  await db.delete(tools).where(eq(tools.id, c.req.param('id')));
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 媒体
// ---------------------------------------------------------------------------

/** 分类增删改查（分类只存在 D1；图片 R2 key / URL 不含分类信息）。 */
admin.get('/media/categories', async (c) => {
  const items = await listMediaCategories(c.env);
  return c.json({ items });
});

admin.post('/media/categories', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = mediaCategoryInputSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  try {
    const item = await createMediaCategory(c.env, parsed.data.name);
    return c.json({ item }, 201);
  } catch (error) {
    if (error instanceof MediaError) {
      return c.json(
        { error: error.code, message: error.message },
        error.code === 'name_taken' ? 409 : 400,
      );
    }
    throw error;
  }
});

admin.patch('/media/categories/:id', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = mediaCategoryPatchSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  try {
    const item = await updateMediaCategory(
      c.env,
      c.req.param('id'),
      parsed.data,
    );
    if (!item) return c.json({ error: 'not_found' }, 404);
    return c.json({ item });
  } catch (error) {
    if (error instanceof MediaError) {
      return c.json(
        { error: error.code, message: error.message },
        error.code === 'name_taken' ? 409 : 400,
      );
    }
    throw error;
  }
});

admin.delete('/media/categories/:id', async (c) => {
  const removed = await deleteMediaCategory(c.env, c.req.param('id'));
  if (!removed) return c.json({ error: 'not_found' }, 404);
  return c.json({ ok: true });
});

/** 媒体库列表允许浏览器缓存 60 秒；`private` 不进边缘缓存，写操作后由前端强刷。 */
const MEDIA_LIST_CACHE_SECONDS = 60;

admin.get('/media', async (c) => {
  const parsed = mediaListQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return validationError(c, parsed.error);
  const query = parsed.data;
  const result = await listMedia(c.env, {
    limit: query.limit,
    offset: query.offset,
    category: query.category,
    q: query.q,
    sort: query.sort,
  });
  return c.json(
    {
      ...result,
      limit: query.limit,
      offset: query.offset,
    },
    200,
    {
      'Cache-Control': `private, max-age=${MEDIA_LIST_CACHE_SECONDS}`,
      Vary: 'x-admin-token, cookie',
    },
  );
});

admin.post('/media', async (c) => {
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json({ error: 'invalid_form' }, 400);
  }

  const file = form.get('file');
  if (!(file instanceof File)) return c.json({ error: 'file_required' }, 400);

  const rawCategory = form.get('categoryId');
  const parsedCategory = mediaUploadCategorySchema.safeParse(
    typeof rawCategory === 'string' ? rawCategory : undefined,
  );
  if (!parsedCategory.success) {
    return c.json({ error: 'invalid_category' }, 400);
  }

  try {
    const item = await storeMedia(c.env, file, parsedCategory.data);
    return c.json({ item }, 201);
  } catch (error) {
    if (error instanceof MediaError) {
      return c.json({ error: error.code, message: error.message }, 400);
    }
    console.error('media upload failed', error);
    return c.json({ error: 'upload_failed' }, 500);
  }
});

admin.patch('/media/:id', async (c) => {
  const payload = await readJson(c);
  if (payload === undefined) return c.json({ error: 'invalid_json' }, 400);

  const parsed = mediaPatchSchema.safeParse(payload);
  if (!parsed.success) return validationError(c, parsed.error);

  try {
    const item = await updateMediaMeta(c.env, c.req.param('id'), parsed.data);
    if (!item) return c.json({ error: 'not_found' }, 404);
    return c.json({ item });
  } catch (error) {
    if (error instanceof MediaError) {
      return c.json(
        { error: error.code, message: error.message },
        error.code === 'invalid_category' ? 400 : 500,
      );
    }
    throw error;
  }
});

admin.delete('/media/:id', async (c) => {
  const removed = await deleteMedia(c.env, c.req.param('id'));
  if (!removed) return c.json({ error: 'not_found' }, 404);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// GIF → animated WebP（外部服务）
// ---------------------------------------------------------------------------

const GIF_TO_WEBP_URL = 'https://api.myon.top/img2webp';
const MAX_GIF_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_GIF_WEBP_BYTES = 8 * 1024 * 1024;
const GIF_TO_WEBP_TIMEOUT_MS = 30000;

/**
 * 浏览器把 GIF 发到这里，Worker 带 Bearer token 调外部 img2webp，
 * 再把 animated WebP 二进制返回给浏览器；secret 不下发到前端。
 */
admin.post('/media/gif-webp', async (c) => {
  const token = c.env.IMG2WEBP_TOKEN;
  if (!token) {
    return c.json({ error: 'img2webp_not_configured' }, 503);
  }

  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json({ error: 'invalid_form' }, 400);
  }
  const file = form.get('file');
  if (!(file instanceof File) || file.type !== 'image/gif') {
    return c.json({ error: 'gif_required' }, 400);
  }
  if (file.size > MAX_GIF_SOURCE_BYTES) {
    return c.json({ error: 'gif_too_large' }, 413);
  }

  const upstreamForm = new FormData();
  upstreamForm.append('file', file, file.name || 'image.gif');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GIF_TO_WEBP_TIMEOUT_MS);

  try {
    const response = await fetch(GIF_TO_WEBP_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'image/webp',
      },
      body: upstreamForm,
      signal: controller.signal,
    });
    if (!response.ok) {
      console.error('[media] img2webp failed', response.status);
      return c.json({ error: 'img2webp_failed' }, 502);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType && !/^image\/webp\b/i.test(contentType)) {
      return c.json({ error: 'img2webp_invalid_content_type' }, 502);
    }

    const body = await response.arrayBuffer();
    if (body.byteLength > MAX_GIF_WEBP_BYTES) {
      return c.json({ error: 'gif_webp_too_large' }, 413);
    }

    return new Response(body, {
      status: 200,
      headers: {
        'content-type': 'image/webp',
        'cache-control': 'no-store',
      },
    });
  } catch (error) {
    console.error('[media] img2webp request failed', error);
    return c.json({ error: 'img2webp_failed' }, 502);
  } finally {
    clearTimeout(timer);
  }
});

export default admin;
