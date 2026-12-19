import { describe, expect, it, vi } from 'vitest';
import app from '../../src/app';
import type { AppBindings } from '../../src/types';

/**
 * 够用的 D1 桩：health 走原生 `prepare().first()`，业务路由走 drizzle
 * （内部按是否带字段分别调 `raw()` / `all()`）。按 SQL 区分，避免互相干扰。
 */
interface EnvStubs {
  /** /stats 的「类型 × 状态」聚合行：[subjectType, status, count]。 */
  bangumiGroups?: Array<[string, string, number]>;
  /** 追番列表查询返回的行（按 schema 列顺序的 values 数组）。 */
  bangumiList?: unknown[][];
  /** 后台 PATCH 读取单条追番时返回的行（按 schema 列顺序的 values 数组）。 */
  bangumiRow?: unknown[];
  /** 公开 /moments 列表返回的行（列顺序：id、body、category、pinned、media_key、media_size、created_at）。 */
  momentsList?: unknown[][];
  /** 后台读取单条动态时返回的行（按 moments 全列顺序）。 */
  momentsRow?: unknown[];
  /** 公开 /gallery 列表返回的行（按 gallery_items 全列顺序）。 */
  galleryList?: unknown[][];
  /** 后台读取单件藏品时返回的行（按 gallery_items 全列顺序）。 */
  galleryRow?: unknown[];
  /** 后台 PATCH 校验藏品编号冲突时返回的行（仅 id 列）。 */
  galleryNoConflictRow?: unknown[];
  /** 后台读取单篇文章时返回的行（按 posts 全列顺序）。 */
  postRow?: unknown[];
  /** 后台 PATCH 校验文章 slug 冲突时返回的行（仅 id 列）。 */
  postSlugConflictRow?: unknown[];
  /** 追番封面 D1 白名单查表：存在记录时返回命中行。 */
  bangumiCoverKnown?: boolean;
  /** 可选 Cloudflare Images 绑定桩，供封面缩略图测试。 */
  images?: ImagesBinding;
}

function createEnv(
  environment = 'test',
  adminToken?: string,
  stubs: EnvStubs = {},
) {
  /** 执行过的 SQL，供「确实写了 site_content」这类断言用。 */
  const statements: string[] = [];
  /** 执行过的语句与绑定参数，供「确实写了 media_size」这类断言用。 */
  const bound: Array<{ sql: string; params: unknown[] }> = [];

  const statement = (sql: string) => {
    const normalized = sql.toLowerCase();
    const isHealth = sql.includes('SELECT 1 AS ok');
    const isBangumiGroup =
      normalized.includes('from "bangumi_shows"') &&
      normalized.includes('group by');
    const isBangumiCoverLookup =
      normalized.includes('from "bangumi_shows"') &&
      normalized.includes('"bangumi_shows"."cover_source" =');
    const isBangumiById =
      normalized.includes('from "bangumi_shows"') &&
      !isBangumiCoverLookup &&
      normalized.includes(' where ');
    const isBangumiList =
      normalized.includes('from "bangumi_shows"') &&
      !isBangumiGroup &&
      !isBangumiCoverLookup &&
      !isBangumiById &&
      !normalized.includes('count(*)');
    const isMomentsTable = normalized.includes('from "moments"');
    const isMomentsById =
      isMomentsTable && normalized.includes('"moments"."id" =');
    const isMomentsList =
      isMomentsTable && !isMomentsById && !normalized.includes('count(*)');
    const isGalleryTable = normalized.includes('from "gallery_items"');
    const isGalleryNoConflict =
      isGalleryTable && normalized.includes('"gallery_items"."no" =');
    const isGalleryById =
      isGalleryTable &&
      !isGalleryNoConflict &&
      normalized.includes('"gallery_items"."id" =');
    const isGalleryList =
      isGalleryTable &&
      !isGalleryNoConflict &&
      !isGalleryById &&
      !normalized.includes('count(*)');
    const isPostsTable = normalized.includes('from "posts"');
    const isPostSlugConflict =
      isPostsTable && normalized.includes('"posts"."slug" =');
    const isPostById =
      isPostsTable &&
      !isPostSlugConflict &&
      normalized.includes('"posts"."id" =');

    // drizzle 的 select 带字段时走 raw()；行是 values 数组而不是对象。
    const rows = isBangumiGroup
      ? (stubs.bangumiGroups ?? [])
      : isBangumiCoverLookup
        ? stubs.bangumiCoverKnown
          ? [['bg_1']]
          : []
        : isBangumiById && stubs.bangumiRow
          ? [stubs.bangumiRow]
          : isBangumiList && stubs.bangumiList
            ? stubs.bangumiList
            : isMomentsById && stubs.momentsRow
              ? [stubs.momentsRow]
              : isMomentsList && stubs.momentsList
                ? stubs.momentsList
                : isGalleryNoConflict && stubs.galleryNoConflictRow
                  ? [stubs.galleryNoConflictRow]
                  : isGalleryById && stubs.galleryRow
                    ? [stubs.galleryRow]
                    : isGalleryList && stubs.galleryList
                      ? stubs.galleryList
                      : isPostSlugConflict && stubs.postSlugConflictRow
                        ? [stubs.postSlugConflictRow]
                        : isPostById && stubs.postRow
                          ? [stubs.postRow]
                          : [];

    const stmt = {
      bind: (...params: unknown[]) => {
        bound.push({ sql: normalized, params });
        return stmt;
      },
      first: async () => (isHealth ? { ok: 1 } : null),
      all: async () => ({ results: [], success: true, meta: {} }),
      raw: async () => rows,
      run: async () => ({ success: true, meta: {} }),
    };
    return stmt;
  };

  // 够用的 KV 桩：站点设置就是一份 JSON。
  const kvData = new Map<string, string>();
  const settings = {
    get: async (key: string, type?: string) => {
      const raw = kvData.get(key);
      if (raw === undefined) return null;
      return type === 'json' ? JSON.parse(raw) : raw;
    },
    put: async (key: string, value: string) => {
      kvData.set(key, value);
    },
    delete: async (key: string) => {
      kvData.delete(key);
    },
  };

  // 够用的 R2 桩：媒体库列表直接遍历对象；封面二层缓存支持按 key 读写字节。
  const objects = new Map<
    string,
    {
      key: string;
      size: number;
      bytes?: ArrayBuffer;
      httpMetadata?: { contentType?: string; cacheControl?: string };
      customMetadata?: Record<string, string>;
    }
  >();
  const media = {
    get: async (key: string) => {
      const entry = objects.get(key);
      if (!entry) return null;
      const buf = entry.bytes ?? new ArrayBuffer(0);
      return {
        key: entry.key,
        size: entry.size,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
        arrayBuffer: async () => buf.slice(0),
      };
    },
    put: async (
      key: string,
      value: unknown,
      options?: {
        httpMetadata?: { contentType?: string; cacheControl?: string };
        customMetadata?: Record<string, string>;
      },
    ) => {
      let bytes: ArrayBuffer | undefined;
      if (value instanceof ArrayBuffer) {
        bytes = value.slice(0);
      } else if (ArrayBuffer.isView(value)) {
        bytes = value.buffer.slice(
          value.byteOffset,
          value.byteOffset + value.byteLength,
        ) as ArrayBuffer;
      }
      objects.set(key, {
        key,
        size: bytes?.byteLength ?? 1,
        bytes,
        httpMetadata: options?.httpMetadata,
        customMetadata: options?.customMetadata,
      });
      return { key };
    },
    delete: async (key: string) => {
      objects.delete(key);
    },
    head: async (key: string) => objects.get(key) ?? null,
    list: async () => ({
      objects: [...objects.values()],
      truncated: false,
    }),
  };

  return {
    DB: {
      prepare: (sql: string) => {
        statements.push(sql);
        return statement(sql);
      },
    },
    MEDIA: media,
    SETTINGS: settings,
    IMAGES: stubs.images,
    ENVIRONMENT: environment,
    ADMIN_TOKEN: adminToken,
    statements,
    bound,
    r2Objects: objects,
  } as unknown as AppBindings & {
    statements: string[];
    bound: Array<{ sql: string; params: unknown[] }>;
    r2Objects: typeof objects;
  };
}

const env = createEnv();
const adminEnv = createEnv('test', 'secret-token');

describe('GET /api/health', () => {
  it('returns ok, the environment and the served API version', async () => {
    const res = await app.request('/api/health', {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      environment: string;
      apiVersion: string;
    };
    expect(body.ok).toBe(true);
    expect(body.environment).toBe('test');
    expect(body.apiVersion).toBe('v1');
  });
});

// 版本文本是契约的一部分，这里刻意写死字面量而不用 @myon/shared 的常量：
// 如果实现和测试共用同一个常量，改错版本号时两边会一起静默通过。
describe('API versioning', () => {
  it('serves content routes under /api/v1', async () => {
    const list = await app.request('/api/v1/posts', {}, env);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({
      items: [],
      total: 0,
      limit: 20,
      offset: 0,
    });

    const about = await app.request('/api/v1/about', {}, env);
    expect(about.status).toBe(200);
    expect(await about.json()).toEqual({
      key: 'about',
      markdown: '',
      html: '',
      updatedAt: null,
    });
  });

  it('no longer exposes the unversioned content routes', async () => {
    for (const path of ['/api/posts', '/api/about']) {
      const res = await app.request(path, {}, env);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
  });

  it('keeps the health probe unversioned', async () => {
    const res = await app.request('/api/v1/health', {}, env);
    expect(res.status).toBe(404);
  });

  it('returns a JSON 404 inside a known version', async () => {
    const res = await app.request('/api/v1/nope', {}, env);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });
});

describe('GET /api/v1/site', () => {
  it('falls back to the default settings when D1 has no rows', async () => {
    const res = await app.request('/api/v1/site', {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { settings: Record<string, string> };
    expect(body.settings.themeColor).toBe('#EC88C2');
    expect(body.settings.name).toBe('Myon');
    expect(body.settings.subtitle).toBe('同人志');
    expect(body.settings.description).toBe('一个人的二次元生活志');
    expect(body.settings.footerRss).toBe('/rss.xml');
    expect(body.settings.footerIcp).toContain('ICP备');
  });
});

describe('GET /api/v1/icons', () => {
  it('returns an empty list when no names are requested', async () => {
    const res = await app.request('/api/v1/icons', {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ icons: [] });
  });

  it('rejects malformed and too many icon names before calling upstream', async () => {
    const invalid = await app.request('/api/v1/icons?names=mail', {}, env);
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: 'invalid_icon_name' });

    const names = Array.from(
      { length: 13 },
      (_, index) => `ri:icon-${index}`,
    ).join(',');
    const tooMany = await app.request(`/api/v1/icons?names=${names}`, {}, env);
    expect(tooMany.status).toBe(400);
    expect(await tooMany.json()).toEqual({ error: 'too_many_icons' });
  });
});

describe('content categories', () => {
  it('returns empty category lists without data', async () => {
    const res = await app.request('/api/v1/categories', {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ posts: [], moments: [] });
  });

  it('exposes public moments', async () => {
    const res = await app.request('/api/v1/moments', {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      items: [],
      total: 0,
      limit: 20,
      offset: 0,
    });
  });

  it('exposes the gallery and bangumi collections', async () => {
    const gallery = await app.request('/api/v1/gallery', {}, env);
    expect(gallery.status).toBe(200);
    expect(await gallery.json()).toEqual({
      items: [],
      total: 0,
      limit: 20,
      offset: 0,
    });

    const bangumi = await app.request('/api/v1/bangumi', {}, env);
    expect(bangumi.status).toBe(200);
    expect(await bangumi.json()).toEqual({
      items: [],
      total: 0,
      limit: 20,
      offset: 0,
    });
  });

  it('filters the bangumi collection by type and supports recent sorting', async () => {
    for (const type of ['anime', 'book', 'music', 'game', 'real']) {
      const res = await app.request(`/api/v1/bangumi?type=${type}`, {}, env);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
      });
    }

    const recent = await app.request('/api/v1/bangumi?sort=recent', {}, env);
    expect(recent.status).toBe(200);
    expect((await recent.json()) as { total: number }).toMatchObject({
      total: 0,
    });

    const invalid = await app.request('/api/v1/bangumi?type=comic', {}, env);
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: 'invalid_subject_type' });
  });

  it('returns subjectType on bangumi items', async () => {
    const listEnv = createEnv('test', undefined, {
      bangumiList: [
        [
          'bg_1',
          'book',
          1,
          '某本书',
          'Original Book',
          '某本书',
          '["别名一","Book Alias"]',
          '某作者',
          '某出版社',
          null,
          '2026-10-01T00:00:00.000Z',
          'do',
          10,
          2,
          null,
          null,
          null,
          null,
          null,
          '2026-10-01T00:00:00.000Z',
        ],
      ],
    });
    const res = await app.request('/api/v1/bangumi', {}, listEnv);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{
        id: string;
        subjectType: string;
        originalTitle: string | null;
        aliases: string[];
        author: string | null;
        publisher: string | null;
      }>;
    };
    expect(body.items[0]?.id).toBe('bg_1');
    expect(body.items[0]?.subjectType).toBe('book');
    expect(body.items[0]?.originalTitle).toBe('Original Book');
    expect(body.items[0]?.aliases).toEqual(['别名一', 'Book Alias']);
    expect(body.items[0]?.author).toBe('某作者');
    expect(body.items[0]?.publisher).toBe('某出版社');
  });

  it('reports zeroed site stats without data', async () => {
    const res = await app.request('/api/v1/stats', {}, env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      lastUpdated: null,
      posts: { published: 0, draft: 0, words: 0 },
      moments: { total: 0 },
      gallery: { total: 0, displayed: 0, categories: [] },
      bangumi: {
        total: 0,
        watching: 0,
        byType: {
          anime: { total: 0, watching: 0 },
          book: { total: 0, watching: 0 },
          music: { total: 0, watching: 0 },
          game: { total: 0, watching: 0 },
          real: { total: 0, watching: 0 },
        },
        byStatus: { wish: 0, collect: 0, do: 0, on_hold: 0, dropped: 0 },
      },
      media: { total: 0 },
      tools: { total: 0, enabled: 0 },
      categories: { posts: [], moments: [] },
    });
  });

  it('aggregates bangumi stats across every subject type and status', async () => {
    const statsEnv = createEnv('test', undefined, {
      bangumiGroups: [
        ['anime', 'do', 2],
        ['anime', 'collect', 1],
        ['book', 'do', 1],
        ['music', 'on_hold', 1],
        ['game', 'dropped', 1],
      ],
    });
    const res = await app.request('/api/v1/stats', {}, statsEnv);
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      bangumi: {
        total: number;
        watching: number;
        byType: Record<string, { total: number; watching: number }>;
        byStatus: Record<string, number>;
      };
    };
    expect(body.bangumi.total).toBe(6);
    expect(body.bangumi.watching).toBe(3);
    expect(body.bangumi.byType.anime).toEqual({ total: 3, watching: 2 });
    expect(body.bangumi.byType.book).toEqual({ total: 1, watching: 1 });
    expect(body.bangumi.byType.music).toEqual({ total: 1, watching: 0 });
    expect(body.bangumi.byType.game).toEqual({ total: 1, watching: 0 });
    expect(body.bangumi.byType.real).toEqual({ total: 0, watching: 0 });
    expect(body.bangumi.byStatus).toEqual({
      wish: 0,
      collect: 1,
      do: 3,
      on_hold: 1,
      dropped: 1,
    });
  });
});

describe('admin settings API', () => {
  it('stays closed when ADMIN_TOKEN is not configured', async () => {
    const res = await app.request('/api/v1/admin/settings', {}, env);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'admin_not_configured' });
  });

  it('rejects a missing or wrong token', async () => {
    const missing = await app.request('/api/v1/admin/settings', {}, adminEnv);
    expect(missing.status).toBe(401);

    const wrong = await app.request(
      '/api/v1/admin/settings',
      { headers: { 'x-admin-token': 'nope' } },
      adminEnv,
    );
    expect(wrong.status).toBe(401);
  });

  it('reads settings with a valid token', async () => {
    const res = await app.request(
      '/api/v1/admin/settings',
      { headers: { 'x-admin-token': 'secret-token' } },
      adminEnv,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { settings: Record<string, string> };
    expect(body.settings.theme_color).toBe('#EC88C2');
  });

  it('validates the patch payload before writing', async () => {
    const res = await app.request(
      '/api/v1/admin/settings',
      {
        method: 'PUT',
        headers: {
          'x-admin-token': 'secret-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ theme_color: 'pink' }),
      },
      adminEnv,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('validation_failed');
  });

  it('writes a valid patch', async () => {
    const res = await app.request(
      '/api/v1/admin/settings',
      {
        method: 'PUT',
        headers: {
          'x-admin-token': 'secret-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          theme_color: '#3366FF',
          site_subtitle: '测试副标题',
        }),
      },
      adminEnv,
    );
    expect(res.status).toBe(200);

    const readBack = await app.request(
      '/api/v1/admin/settings',
      { headers: { 'x-admin-token': 'secret-token' } },
      adminEnv,
    );
    const settings = (await readBack.json()) as {
      settings: Record<string, string>;
    };
    expect(settings.settings.theme_color).toBe('#3366FF');
    expect(settings.settings.site_subtitle).toBe('测试副标题');
  });
});

describe('admin content write API', () => {
  const auth = { 'x-admin-token': 'secret-token' };
  const json = { ...auth, 'content-type': 'application/json' };

  it('rejects invalid payloads before touching the database', async () => {
    const res = await app.request(
      '/api/v1/admin/posts',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ slug: 'Bad Slug', title: '' }),
      },
      adminEnv,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; issues: unknown[] };
    expect(body.error).toBe('validation_failed');
    expect(body.issues.length).toBeGreaterThan(0);
  });

  it('requires an explicit category when creating posts and moments', async () => {
    const postRes = await app.request(
      '/api/v1/admin/posts',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ slug: 'no-category', title: '没有分类' }),
      },
      adminEnv,
    );
    expect(postRes.status).toBe(400);

    const momentRes = await app.request(
      '/api/v1/admin/moments',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ body: '没有分类的动态' }),
      },
      adminEnv,
    );
    expect(momentRes.status).toBe(400);
  });

  it('creates a post and a moment', async () => {
    const postRes = await app.request(
      '/api/v1/admin/posts',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({
          slug: 'e2e-draft',
          title: '草稿标题',
          status: 'draft',
          category: '随笔',
        }),
      },
      adminEnv,
    );
    expect(postRes.status).toBe(201);
    const post = (await postRes.json()) as {
      item: { category: string; readingMinutes: number };
    };
    expect(post.item.category).toBe('随笔');
    expect(post.item.readingMinutes).toBeGreaterThan(0);

    const momentRes = await app.request(
      '/api/v1/admin/moments',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ body: '今天的动态', category: '日常' }),
      },
      adminEnv,
    );
    expect(momentRes.status).toBe(201);
    const moment = (await momentRes.json()) as {
      item: { body: string; category: string; tag?: unknown };
    };
    expect(moment.item.body).toBe('今天的动态');
    expect(moment.item.category).toBe('日常');
    // 动态的 tag 字段已从数据层与接口移除，响应里不应再出现
    expect(moment.item).not.toHaveProperty('tag');
  });

  it('no longer exposes admin bangumi edit endpoints', async () => {
    for (const method of ['GET', 'POST'] as const) {
      const res = await app.request(
        '/api/v1/admin/bangumi',
        { method, headers: auth },
        adminEnv,
      );
      expect(res.status).toBe(404);
    }
    for (const method of ['PATCH', 'DELETE'] as const) {
      const res = await app.request(
        '/api/v1/admin/bangumi/bg_1',
        { method, headers: auth },
        adminEnv,
      );
      expect(res.status).toBe(404);
    }
  });

  it('uploads an image to R2 and registers it', async () => {
    const form = new FormData();
    const webp = Buffer.from(
      'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJQBOgCHwAP7+4AAAAA==',
      'base64',
    );
    form.set('file', new File([webp], 'pixel.webp', { type: 'image/webp' }));

    const res = await app.request(
      '/api/v1/admin/media',
      { method: 'POST', headers: auth, body: form },
      adminEnv,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { item: { key: string; mime: string } };
    expect(body.item.key).toMatch(/^uploads\//);
    expect(body.item.mime).toBe('image/webp');
  });

  it('rejects an unsupported upload type', async () => {
    const form = new FormData();
    form.set(
      'file',
      new File([Buffer.from('hello')], 'note.txt', { type: 'text/plain' }),
    );

    const res = await app.request(
      '/api/v1/admin/media',
      { method: 'POST', headers: auth, body: form },
      adminEnv,
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'unsupported_type',
    );
  });

  it('reports bangumi sync as skipped without credentials', async () => {
    const res = await app.request(
      '/api/v1/admin/bangumi/sync',
      { method: 'POST', headers: auth },
      adminEnv,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      synced: 0,
      reason: 'not_configured',
    });
  });

  it('returns 502 when bangumi upstream fails', async () => {
    const syncEnv = {
      ...createEnv('test', 'secret-token'),
      BANGUMI_ACCESS_TOKEN: 'bgm-token',
      BANGUMI_USERNAME: 'myon',
    } as AppBindings;
    const fetchMock = vi.fn(async () => new Response('', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const res = await app.request(
        '/api/v1/admin/bangumi/sync',
        { method: 'POST', headers: auth },
        syncEnv,
      );
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({
        ok: false,
        synced: 0,
        reason: 'bgm_500',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('admin GIF to WebP proxy', () => {
  const auth = { 'x-admin-token': 'secret-token' };
  const gifWebpEnv = {
    ...createEnv('test', 'secret-token'),
    IMG2WEBP_TOKEN: 'img2webp-secret',
  } as AppBindings;

  function gifForm() {
    const form = new FormData();
    form.set(
      'file',
      new File([Buffer.from('GIF89a', 'ascii')], 'anim.gif', {
        type: 'image/gif',
      }),
    );
    return form;
  }

  it('forwards the GIF to img2webp with the server secret and returns WebP', async () => {
    const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x00]);
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(webp, { headers: { 'content-type': 'image/webp' } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    try {
      const res = await app.request(
        '/api/v1/admin/media/gif-webp',
        { method: 'POST', headers: auth, body: gifForm() },
        gifWebpEnv,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/webp');
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(webp);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.myon.top/img2webp');
      expect((init as RequestInit).headers).toMatchObject({
        authorization: 'Bearer img2webp-secret',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('returns 503 when the img2webp secret is missing', async () => {
    const res = await app.request(
      '/api/v1/admin/media/gif-webp',
      { method: 'POST', headers: auth, body: gifForm() },
      createEnv('test', 'secret-token'),
    );
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe(
      'img2webp_not_configured',
    );
  });

  it('rejects non-GIF uploads', async () => {
    const form = new FormData();
    form.set(
      'file',
      new File([Buffer.from('x')], 'a.png', { type: 'image/png' }),
    );
    const res = await app.request(
      '/api/v1/admin/media/gif-webp',
      { method: 'POST', headers: auth, body: form },
      gifWebpEnv,
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'gif_required',
    );
  });
});

describe('admin about API', () => {
  const auth = { 'x-admin-token': 'secret-token' };
  const json = { ...auth, 'content-type': 'application/json' };
  // 独立一份环境，方便断言这次 PUT 真的写了 site_content。
  const aboutEnv = createEnv('test', 'secret-token');

  it('requires the admin token', async () => {
    const res = await app.request(
      '/api/v1/admin/about',
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ markdown: '# 关于' }),
      },
      aboutEnv,
    );
    expect(res.status).toBe(401);
  });

  it('rejects malformed and invalid payloads before writing', async () => {
    const invalid = await app.request(
      '/api/v1/admin/about',
      {
        method: 'PUT',
        headers: json,
        body: JSON.stringify({ markdown: 123 }),
      },
      aboutEnv,
    );
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { error: string }).error).toBe(
      'validation_failed',
    );

    const malformed = await app.request(
      '/api/v1/admin/about',
      { method: 'PUT', headers: json, body: 'not-json' },
      aboutEnv,
    );
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: 'invalid_json' });
  });

  it('writes the about row and returns rendered html', async () => {
    const res = await app.request(
      '/api/v1/admin/about',
      {
        method: 'PUT',
        headers: json,
        body: JSON.stringify({
          markdown: '## 关于本站\n\n这里是正文。',
        }),
      },
      aboutEnv,
    );
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      item: {
        key: string;
        markdown: string;
        html: string;
        updatedAt: string;
      };
    };
    expect(body.item.key).toBe('about');
    expect(body.item.markdown).toContain('关于本站');
    expect(body.item.html).toContain('<h2>关于本站</h2>');
    expect(body.item.html).toContain('这里是正文');
    expect(body.item.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const executed = aboutEnv.statements.map((sql) => sql.toLowerCase());
    expect(
      executed.some(
        (sql) => sql.includes('insert') && sql.includes('site_content'),
      ),
    ).toBe(true);
    expect(
      executed.some(
        (sql) => sql.includes('site_content') && sql.includes('on conflict'),
      ),
    ).toBe(true);
  });
});

describe('tools and traffic API', () => {
  const auth = { 'x-admin-token': 'secret-token' };
  const json = { ...auth, 'content-type': 'application/json' };

  it('returns empty tools and protects traffic endpoints behind admin auth', async () => {
    const toolsRes = await app.request('/api/v1/tools', {}, env);
    expect(toolsRes.status).toBe(200);
    expect(await toolsRes.json()).toEqual({ items: [] });

    // 未鉴权访问流量统计返回 401
    expect((await app.request('/api/v1/traffic', {}, adminEnv)).status).toBe(
      401,
    );
    expect(
      (await app.request('/api/v1/admin/traffic', {}, adminEnv)).status,
    ).toBe(401);

    // 携带管理员令牌时 /api/v1/traffic 与 /api/v1/admin/traffic 均返回 30 天窗口
    for (const path of ['/api/v1/traffic', '/api/v1/admin/traffic']) {
      const trafficRes = await app.request(path, { headers: auth }, adminEnv);
      expect(trafficRes.status).toBe(200);
      expect(trafficRes.headers.get('cache-control')).toBe('no-store');
      const traffic = (await trafficRes.json()) as {
        days: { date: string; pv: number; uv: number }[];
        totals: { pv: number; uv: number };
        today: { date: string; pv: number; uv: number };
      };
      expect(traffic.days).toHaveLength(30);
      expect(traffic.totals).toEqual({ pv: 0, uv: 0 });
      expect(traffic.days[traffic.days.length - 1]).toEqual(traffic.today);
    }
  });

  it('guards the admin tools API and validates payloads', async () => {
    const unauth = await app.request('/api/v1/admin/tools', {}, adminEnv);
    expect(unauth.status).toBe(401);

    const invalid = await app.request(
      '/api/v1/admin/tools',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ name: '', href: 'javascript:alert(1)' }),
      },
      adminEnv,
    );
    expect(invalid.status).toBe(400);
    const body = (await invalid.json()) as {
      error: string;
      issues: unknown[];
    };
    expect(body.error).toBe('validation_failed');
    expect(body.issues.length).toBeGreaterThan(0);
  });

  it('creates a tool with defaults', async () => {
    const res = await app.request(
      '/api/v1/admin/tools',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({
          slug: 'test-tool',
          name: '测试工具',
          description: '一句说明',
        }),
      },
      adminEnv,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      item: {
        id: string;
        name: string;
        enabled: boolean;
        position: number;
        slug: string;
        toolKey: string | null;
        href: string | null;
      };
    };
    expect(body.item.id).toMatch(/^tool_/);
    expect(body.item.slug).toBe('test-tool');
    expect(body.item.name).toBe('测试工具');
    expect(body.item.enabled).toBe(true);
    expect(body.item.position).toBe(0);
    expect(body.item.toolKey).toBeNull();
    expect(body.item.href).toBeNull();
  });

  it('rejects an invalid tool slug before writing', async () => {
    const res = await app.request(
      '/api/v1/admin/tools',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ slug: 'Bad Slug', name: '测试工具' }),
      },
      adminEnv,
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'validation_failed',
    );
  });

  it('returns 404 when patching a missing tool', async () => {
    const res = await app.request(
      '/api/v1/admin/tools/missing',
      {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({ name: '改个名' }),
      },
      adminEnv,
    );
    expect(res.status).toBe(404);
  });
});

describe('admin access mode', () => {
  /**
   * 造一份 RS256 的 Access JWT 和对应 JWKS：`requireAdmin` 走 cookie 校验时
   * 会用 `verifyAccessJwt` 拉 JWKS 验签，这里用同一对密钥签名。
   */
  async function createAccessToken(options: {
    teamDomain: string;
    aud: string;
    /** 覆盖默认 claims：用来造 meta 令牌这类「签名有效但用途不对」的令牌。 */
    claims?: Record<string, unknown>;
  }) {
    const keyPair = (await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    )) as { publicKey: CryptoKey; privateKey: CryptoKey };
    const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
    const kid = 'unit-test-kid';
    const now = Math.floor(Date.now() / 1000);
    const base64Url = (bytes: Uint8Array) => {
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    };
    const encode = (value: unknown) =>
      base64Url(new TextEncoder().encode(JSON.stringify(value)));
    const data = `${encode({ alg: 'RS256', kid, typ: 'JWT' })}.${encode({
      type: 'app',
      aud: [options.aud],
      iss: `https://${options.teamDomain}`,
      sub: 'unit-test-user',
      email: 'admin@example.com',
      iat: now,
      exp: now + 600,
      ...options.claims,
    })}`;
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      keyPair.privateKey,
      new TextEncoder().encode(data),
    );
    return {
      token: `${data}.${base64Url(new Uint8Array(signature))}`,
      jwks: { keys: [{ ...publicJwk, kid, alg: 'RS256' }] },
    };
  }

  const accessEnv = {
    ...createEnv('test'),
    ACCESS_TEAM_DOMAIN: 'demo.cloudflareaccess.com',
    ACCESS_AUD: 'demo-aud',
  } as unknown as AppBindings;

  it('requires the Access JWT header once Access is configured', async () => {
    const missing = await app.request('/api/v1/admin/settings', {}, accessEnv);
    expect(missing.status).toBe(401);

    const malformed = await app.request(
      '/api/v1/admin/settings',
      { headers: { 'cf-access-jwt-assertion': 'not.a.jwt' } },
      accessEnv,
    );
    expect(malformed.status).toBe(401);
  });

  it('accepts the CF_Authorization cookie for API requests', async () => {
    const teamDomain = 'cookie-auth.example.com';
    const aud = 'cookie-auth-aud';
    const { token, jwks } = await createAccessToken({ teamDomain, aud });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify(jwks), {
            headers: { 'content-type': 'application/json' },
          }),
      ),
    );
    try {
      const cookieEnv = {
        ...createEnv('test'),
        ACCESS_TEAM_DOMAIN: teamDomain,
        ACCESS_AUD: aud,
      } as unknown as AppBindings;

      const ok = await app.request(
        '/api/v1/admin/settings',
        { headers: { cookie: `theme=dark; CF_Authorization=${token}` } },
        cookieEnv,
      );
      expect(ok.status).toBe(200);
      expect(await ok.json()).toHaveProperty('settings');

      const bad = await app.request(
        '/api/v1/admin/settings',
        { headers: { cookie: 'CF_Authorization=not-a-jwt' } },
        cookieEnv,
      );
      expect(bad.status).toBe(401);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('accepts a Cloudflare Access service token JWT with empty sub and common_name', async () => {
    const teamDomain = 'service-token.example.com';
    const aud = 'service-token-aud';
    const { token, jwks } = await createAccessToken({
      teamDomain,
      aud,
      claims: {
        sub: '',
        email: undefined,
        common_name: '0123456789abcdef.access',
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify(jwks), {
            headers: { 'content-type': 'application/json' },
          }),
      ),
    );
    try {
      const env = {
        ...createEnv('test'),
        ACCESS_TEAM_DOMAIN: teamDomain,
        ACCESS_AUD: aud,
      } as unknown as AppBindings;

      const ok = await app.request(
        '/api/v1/admin/settings',
        { headers: { 'cf-access-jwt-assertion': token } },
        env,
      );
      expect(ok.status).toBe(200);
      expect(await ok.json()).toHaveProperty('settings');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects an app token when sub, email, and common_name are all empty', async () => {
    const teamDomain = 'empty-identity.example.com';
    const aud = 'empty-identity-aud';
    const { token, jwks } = await createAccessToken({
      teamDomain,
      aud,
      claims: {
        sub: '',
        email: undefined,
        common_name: '   ',
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify(jwks), {
            headers: { 'content-type': 'application/json' },
          }),
      ),
    );
    try {
      const env = {
        ...createEnv('test'),
        ACCESS_TEAM_DOMAIN: teamDomain,
        ACCESS_AUD: aud,
      } as unknown as AppBindings;

      const res = await app.request(
        '/api/v1/admin/settings',
        { headers: { 'cf-access-jwt-assertion': token } },
        env,
      );
      expect(res.status).toBe(401);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects the meta token from the Access login redirect', async () => {
    const teamDomain = 'meta-token.example.com';
    const aud = 'meta-token-aud';
    // 登录跳转里的 meta 令牌：Access 签的、aud 对得上，但没有 type/iss/sub，
    // 任何未登录的人请求一次 /admin 就能拿到，不能当登录态用。
    const { token, jwks } = await createAccessToken({
      teamDomain,
      aud,
      claims: {
        type: 'meta',
        iss: undefined,
        sub: undefined,
        email: undefined,
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify(jwks), {
            headers: { 'content-type': 'application/json' },
          }),
      ),
    );
    try {
      const env = {
        ...createEnv('test'),
        ACCESS_TEAM_DOMAIN: teamDomain,
        ACCESS_AUD: aud,
      } as unknown as AppBindings;

      for (const header of [
        { 'cf-access-jwt-assertion': token },
        { cookie: `CF_Authorization=${token}` },
      ] as Array<Record<string, string>>) {
        const res = await app.request(
          '/api/v1/admin/settings',
          { headers: header },
          env,
        );
        expect(res.status).toBe(401);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('marks admin responses as non-cacheable', async () => {
    const unauthorized = await app.request(
      '/api/v1/admin/settings',
      {},
      accessEnv,
    );
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get('cache-control')).toBe('no-store');

    const authorized = await app.request(
      '/api/v1/admin/settings',
      { headers: { 'x-admin-token': 'secret-token' } },
      adminEnv,
    );
    expect(authorized.status).toBe(200);
    expect(authorized.headers.get('cache-control')).toBe('no-store');
  });
});

describe('bangumi cover proxy', () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  it('proxies a Bangumi cover with long-lived cache headers', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(png, { headers: { 'content-type': 'image/png' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      const src = 'https://lain.bgm.tv/pic/cover/l/aa/bb/cache-test-1.jpg';
      const res = await app.request(
        `/api/v1/bangumi/cover?src=${encodeURIComponent(src)}`,
        {},
        createEnv('test'),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/png');
      expect(res.headers.get('cache-control')).toContain('max-age=31536000');
      expect(await res.arrayBuffer()).toEqual(png.buffer);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('copies a cached cover into a fresh mutable response', async () => {
    const cached = new Response(png, {
      status: 200,
      headers: {
        'content-type': 'image/png',
        'cache-control': 'public, max-age=31536000, immutable',
      },
    });
    const cacheStub = {
      match: vi.fn(async () => cached),
      put: vi.fn(async () => undefined),
    };
    vi.stubGlobal('caches', { default: cacheStub });
    const fetchMock = vi.fn(async () => {
      throw new Error('cache hit 不应回源');
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const src = 'https://lain.bgm.tv/pic/cover/l/cc/dd/cache-hit-test.jpg';
      const res = await app.request(
        `/api/v1/bangumi/cover?src=${encodeURIComponent(src)}`,
        {},
        createEnv('test'),
      );
      expect(res.status).toBe(200);
      // cache.match() 返回的响应头在 Workers 运行时不可变，直接返回会被
      // secureHeaders() 撞出 "Can't modify immutable headers"（接口 500）。
      // 这里断言拿到的是新响应、头可写、内容与缓存一致。
      expect(res).not.toBe(cached);
      expect(() => res.headers.set('x-test', '1')).not.toThrow();
      expect(res.headers.get('cache-control')).toContain('max-age=31536000');
      expect(await res.arrayBuffer()).toEqual(png.buffer);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects non-Bangumi cover sources', async () => {
    const res = await app.request(
      '/api/v1/bangumi/cover?src=' +
        encodeURIComponent('https://evil.example/cover.jpg'),
      {},
      createEnv('test'),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'invalid_cover_url',
    );
  });

  it('rejects non-whitelisted cover widths', async () => {
    const src = 'https://lain.bgm.tv/pic/cover/l/aa/bb/width-test.jpg';
    const res = await app.request(
      `/api/v1/bangumi/cover?src=${encodeURIComponent(src)}&w=999`,
      {},
      createEnv('test'),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'invalid_cover_width',
    );
  });

  it('transforms known covers to WebP, persists to R2, and serves subsequent hits from R2', async () => {
    const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x01, 0x02]);
    const transformSpy = vi.fn();
    const imagesStub = {
      info: vi.fn(async () => ({
        format: 'image/jpeg',
        width: 1200,
        height: 1800,
        fileSize: 500000,
      })),
      input: vi.fn(() => {
        const chain = {
          transform: (opts: unknown) => {
            transformSpy(opts);
            return chain;
          },
          output: vi.fn(async () => ({
            response: () =>
              new Response(webp, { headers: { 'content-type': 'image/webp' } }),
          })),
        };
        return chain;
      }),
    } as unknown as ImagesBinding;

    const testEnv = createEnv('test', undefined, {
      bangumiCoverKnown: true,
      images: imagesStub,
    });
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL) =>
        new Response(png, { headers: { 'content-type': 'image/jpeg' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      const src = 'https://lain.bgm.tv/pic/cover/l/aa/bb/r2-hit-test.jpg';
      const first = await app.request(
        `/api/v1/bangumi/cover?src=${encodeURIComponent(src)}&w=240`,
        {},
        testEnv,
      );
      expect(first.status).toBe(200);
      expect(first.headers.get('content-type')).toBe('image/webp');
      expect(first.headers.get('cache-control')).toContain('max-age=31536000');
      expect(await first.arrayBuffer()).toEqual(webp.buffer);
      // 优先请求 /r/400/ 上游缩略图并按 240px 等比缩放
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]?.[0]).toBe(
        'https://lain.bgm.tv/r/400/pic/cover/l/aa/bb/r2-hit-test.jpg',
      );
      expect(transformSpy).toHaveBeenCalledWith({ width: 240, height: 360 });
      // 等待后台 R2 put 完成
      await Promise.resolve();
      const r2Keys = [...testEnv.r2Objects.keys()];
      expect(r2Keys).toHaveLength(1);
      expect(r2Keys[0]).toMatch(/^_cache\/bangumi\/[0-9a-f]{64}-w240\.webp$/);

      // 第二次请求直接命中 R2，不再回源也不再调用 Images
      const second = await app.request(
        `/api/v1/bangumi/cover?src=${encodeURIComponent(src)}&w=240`,
        {},
        testEnv,
      );
      expect(second.status).toBe(200);
      expect(second.headers.get('content-type')).toBe('image/webp');
      expect(second.headers.get('x-cover-cache')).toBe('r2');
      expect(await second.arrayBuffer()).toEqual(webp.buffer);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(imagesStub.input).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('falls back to original URL when /r/400/ thumbnail fails and uses short cache when IMAGES is unavailable', async () => {
    const testEnv = createEnv('test', undefined, {
      bangumiCoverKnown: true,
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/r/400/')) {
        return new Response('not found', { status: 404 });
      }
      return new Response(png, { headers: { 'content-type': 'image/png' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const src = 'https://lain.bgm.tv/pic/cover/l/ee/ff/fallback-test.jpg';
      const res = await app.request(
        `/api/v1/bangumi/cover?src=${encodeURIComponent(src)}&w=240`,
        {},
        testEnv,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/png');
      expect(res.headers.get('cache-control')).toBe('public, max-age=300');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1]?.[0]).toBe(src);
      expect(testEnv.r2Objects.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('skips R2 and IMAGES for unknown Bangumi URLs not recorded in D1', async () => {
    const imagesStub = {
      info: vi.fn(),
      input: vi.fn(),
    } as unknown as ImagesBinding;
    const testEnv = createEnv('test', undefined, {
      bangumiCoverKnown: false,
      images: imagesStub,
    });
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL) =>
        new Response(png, { headers: { 'content-type': 'image/jpeg' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      const src = 'https://lain.bgm.tv/pic/cover/l/99/88/unknown-show.jpg';
      const res = await app.request(
        `/api/v1/bangumi/cover?src=${encodeURIComponent(src)}&w=240`,
        {},
        testEnv,
      );
      expect(res.status).toBe(200);
      expect(imagesStub.info).not.toHaveBeenCalled();
      expect(imagesStub.input).not.toHaveBeenCalled();
      expect(testEnv.r2Objects.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fails fast without retrying the same unreachable host on network error', async () => {
    const fetchMock = vi.fn(async () => {
      throw new DOMException('The operation was aborted', 'AbortError');
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const src = 'https://lain.bgm.tv/pic/cover/l/ee/ff/timeout-test.jpg';
      const res = await app.request(
        `/api/v1/bangumi/cover?src=${encodeURIComponent(src)}&w=240`,
        {},
        createEnv('test', undefined, { bangumiCoverKnown: true }),
      );
      expect(res.status).toBe(502);
      expect(((await res.json()) as { error: string }).error).toBe(
        'cover_fetch_failed',
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('skips upstream bgm.tv fetch in local development environment when uncached', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('local dev should not fetch remote cover');
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const src = 'https://lain.bgm.tv/pic/cover/l/aa/bb/dev-skip-test.jpg';
      const res = await app.request(
        `/api/v1/bangumi/cover?src=${encodeURIComponent(src)}&w=240`,
        {},
        createEnv('development', undefined, { bangumiCoverKnown: true }),
      );
      expect(res.status).toBe(204);
      expect(res.headers.get('x-cover-cache')).toBe('dev-skip');
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects upstream responses that are not images', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('<html>nope</html>', {
            headers: { 'content-type': 'text/html' },
          }),
      ),
    );
    try {
      const res = await app.request(
        '/api/v1/bangumi/cover?src=' +
          encodeURIComponent('https://lain.bgm.tv/pic/cover/l/html-test.jpg'),
        {},
        createEnv('test'),
      );
      expect(res.status).toBe(502);
      expect(((await res.json()) as { error: string }).error).toBe(
        'invalid_cover_content_type',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('mediaSize on moments and gallery', () => {
  const auth = { 'x-admin-token': 'secret-token' };
  const json = { ...auth, 'content-type': 'application/json' };

  /** 找执行过的某类语句（如 insert into "moments"）。 */
  function findStatements(
    target: ReturnType<typeof createEnv>,
    fragment: string,
  ) {
    return target.bound.filter((entry) => entry.sql.includes(fragment));
  }

  /**
   * INSERT 语句的列名顺序与绑定参数一一对应：取出某一列实际写入的值，
   * 确认 media_size 不是「列名在 SQL 里、参数却错位」。
   */
  function insertedValue(
    entry: { sql: string; params: unknown[] } | undefined,
    table: string,
    column: string,
  ) {
    if (!entry) return undefined;
    const match = new RegExp(`insert into "${table}" \\((.+?)\\) values`).exec(
      entry.sql,
    );
    const columns =
      match?.[1]?.split(',').map((name) => name.trim().replace(/"/g, '')) ?? [];
    return entry.params[columns.indexOf(column)];
  }

  // 后台读取单条动态：moments 全列顺序（media 在 media_size 之后）。
  function momentRow(mediaSize: string | null, media: string | null = null) {
    return [
      'm_1',
      '一条动态',
      '日常',
      'public',
      0,
      'uploads/moment.webp',
      mediaSize,
      media,
      '2026-10-20T00:00:00.000Z',
    ];
  }

  // 公开 /moments 的字段顺序：id、body、category、pinned、media_key、media_size、media、created_at。
  function publicMomentRow(
    mediaSize: string | null,
    media: string | null = null,
  ) {
    return [
      'm_1',
      '一条动态',
      '日常',
      0,
      'uploads/moment.webp',
      mediaSize,
      media,
      '2026-10-20T00:00:00.000Z',
    ];
  }

  // gallery_items 全列顺序：id、no、name、category、era、note、media_key、media_size、displayed、position、created_at。
  function galleryRow(mediaSize: string | null) {
    return [
      'g_1',
      'G-001',
      '藏品',
      '小物',
      null,
      null,
      'uploads/gallery.webp',
      mediaSize,
      1,
      1,
      '2026-10-20T00:00:00.000Z',
    ];
  }

  it('stores a multi-image media array and keeps legacy first-image fields', async () => {
    const writeEnv = createEnv('test', 'secret-token');
    const media = [
      { key: 'uploads/a.webp', size: '720' },
      { key: 'uploads/b.webp', size: '1080' },
    ];

    const res = await app.request(
      '/api/v1/admin/moments',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({
          body: '多图动态',
          category: '日常',
          media,
        }),
      },
      writeEnv,
    );
    expect(res.status).toBe(201);
    const item = (
      (await res.json()) as {
        item: {
          media: typeof media;
          mediaKey: string | null;
          mediaSize: string | null;
        };
      }
    ).item;
    expect(item.media).toEqual(media);
    expect(item.mediaKey).toBe('uploads/a.webp');
    expect(item.mediaSize).toBe('720');

    const inserts = findStatements(writeEnv, 'insert into "moments"');
    expect(inserts).toHaveLength(1);
    expect(insertedValue(inserts[0], 'moments', 'media')).toBe(
      JSON.stringify(media),
    );
    expect(insertedValue(inserts[0], 'moments', 'media_key')).toBe(
      'uploads/a.webp',
    );
    expect(insertedValue(inserts[0], 'moments', 'media_size')).toBe('720');
  });

  it('stores mediaSize when creating a moment, null when omitted', async () => {
    const writeEnv = createEnv('test', 'secret-token');

    const sized = await app.request(
      '/api/v1/admin/moments',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({
          body: '带尺寸的动态',
          category: '日常',
          mediaKey: 'uploads/a.webp',
          mediaSize: '1080',
        }),
      },
      writeEnv,
    );
    expect(sized.status).toBe(201);
    const sizedItem = (
      (await sized.json()) as {
        item: { mediaKey: string | null; mediaSize: string | null };
      }
    ).item;
    expect(sizedItem.mediaKey).toBe('uploads/a.webp');
    expect(sizedItem.mediaSize).toBe('1080');

    const inserts = findStatements(writeEnv, 'insert into "moments"');
    expect(inserts).toHaveLength(1);
    expect(insertedValue(inserts[0], 'moments', 'media_size')).toBe('1080');

    const plain = await app.request(
      '/api/v1/admin/moments',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ body: '不带尺寸的动态', category: '日常' }),
      },
      writeEnv,
    );
    expect(plain.status).toBe(201);
    const plainItem = (
      (await plain.json()) as { item: { mediaSize: string | null } }
    ).item;
    expect(plainItem.mediaSize).toBeNull();

    const allInserts = findStatements(writeEnv, 'insert into "moments"');
    expect(allInserts).toHaveLength(2);
    expect(insertedValue(allInserts[1], 'moments', 'media_size')).toBeNull();
  });

  it('rejects an unknown mediaSize before touching the database', async () => {
    const writeEnv = createEnv('test', 'secret-token');
    const res = await app.request(
      '/api/v1/admin/moments',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({
          body: '动态',
          category: '日常',
          mediaSize: '999',
        }),
      },
      writeEnv,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      error: string;
      issues: Array<{ path: string }>;
    };
    expect(body.error).toBe('validation_failed');
    expect(body.issues[0]?.path).toBe('mediaSize');
    expect(findStatements(writeEnv, 'insert into "moments"')).toHaveLength(0);
  });

  it('returns mediaSize from the public moments list, null for legacy rows', async () => {
    const readEnv = createEnv('test', undefined, {
      momentsList: [publicMomentRow('1080'), publicMomentRow(null)],
    });
    const res = await app.request('/api/v1/moments', {}, readEnv);
    expect(res.status).toBe(200);
    const items = (
      (await res.json()) as {
        items: Array<{
          mediaSize: string | null;
          mediaKey: string | null;
          media: Array<{ key: string; size: string | null }>;
        }>;
      }
    ).items;
    expect(items[0]?.mediaSize).toBe('1080');
    expect(items[0]?.mediaKey).toBe('uploads/moment.webp');
    expect(items[1]?.mediaSize).toBeNull();
    // 老数据没有 media 数组时，接口按 mediaKey / mediaSize 回退成一张图。
    expect(items[0]?.media).toEqual([
      { key: 'uploads/moment.webp', size: '1080' },
    ]);
    expect(items[1]?.media).toEqual([
      { key: 'uploads/moment.webp', size: null },
    ]);

    // 公开接口的 select 真的把 media_size 查出来了（老数据是 NULL）。
    const selects = readEnv.statements
      .map((sql) => sql.toLowerCase())
      .filter(
        (sql) => sql.includes('select') && sql.includes('from "moments"'),
      );
    expect(selects.some((sql) => sql.includes('media_size'))).toBe(true);
  });

  it('updates mediaSize with a moment PATCH', async () => {
    const writeEnv = createEnv('test', 'secret-token', {
      momentsRow: momentRow(null),
    });
    const res = await app.request(
      '/api/v1/admin/moments/m_1',
      {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({ mediaSize: 'orig' }),
      },
      writeEnv,
    );
    expect(res.status).toBe(200);
    const item = (
      (await res.json()) as {
        item: { id: string; body: string; mediaSize: string | null };
      }
    ).item;
    expect(item.id).toBe('m_1');
    expect(item.body).toBe('一条动态');
    expect(item.mediaSize).toBe('orig');

    const updates = findStatements(writeEnv, 'update "moments"');
    expect(updates).toHaveLength(1);
    expect(updates[0]?.sql).toContain('"media_size" = ?');
    expect(updates[0]?.params).toContain('orig');
  });

  it('writes mediaSize on gallery items and exposes it publicly', async () => {
    const createTarget = createEnv('test', 'secret-token');
    const created = await app.request(
      '/api/v1/admin/gallery',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({
          no: 'T-001',
          name: '测试藏品',
          category: '小物',
          mediaKey: 'uploads/g.webp',
          mediaSize: 'orig',
        }),
      },
      createTarget,
    );
    expect(created.status).toBe(201);
    const createdItem = (
      (await created.json()) as {
        item: { mediaKey: string | null; mediaSize: string | null };
      }
    ).item;
    expect(createdItem.mediaKey).toBe('uploads/g.webp');
    expect(createdItem.mediaSize).toBe('orig');

    const inserts = findStatements(createTarget, 'insert into "gallery_items"');
    expect(inserts).toHaveLength(1);
    expect(insertedValue(inserts[0], 'gallery_items', 'media_size')).toBe(
      'orig',
    );

    const readEnv = createEnv('test', undefined, {
      galleryList: [galleryRow('1440')],
    });
    const listed = await app.request('/api/v1/gallery', {}, readEnv);
    expect(listed.status).toBe(200);
    const items = (
      (await listed.json()) as {
        items: Array<{ mediaKey: string | null; mediaSize: string | null }>;
      }
    ).items;
    expect(items[0]?.mediaSize).toBe('1440');
    expect(items[0]?.mediaKey).toBe('uploads/gallery.webp');

    const patchEnv = createEnv('test', 'secret-token', {
      galleryRow: galleryRow(null),
    });
    const patched = await app.request(
      '/api/v1/admin/gallery/g_1',
      {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({ mediaSize: '720' }),
      },
      patchEnv,
    );
    expect(patched.status).toBe(200);
    const patchedItem = (
      (await patched.json()) as {
        item: { id: string; mediaSize: string | null };
      }
    ).item;
    expect(patchedItem.id).toBe('g_1');
    expect(patchedItem.mediaSize).toBe('720');

    const updates = findStatements(patchEnv, 'update "gallery_items"');
    expect(updates).toHaveLength(1);
    expect(updates[0]?.sql).toContain('"media_size" = ?');
    expect(updates[0]?.params).toContain('720');

    const invalid = await app.request(
      '/api/v1/admin/gallery',
      {
        method: 'POST',
        headers: json,
        body: JSON.stringify({
          no: 'T-002',
          name: '测试藏品',
          category: '小物',
          mediaSize: '999',
        }),
      },
      createTarget,
    );
    expect(invalid.status).toBe(400);
  });
});

// 媒体库列表是目前唯一允许浏览器缓存的在台接口：private 不进边缘缓存，
// 其它后台响应（含未授权）仍然 no-store。
describe('admin media list cache headers', () => {
  const auth = { 'x-admin-token': 'secret-token' };

  it('lets the browser cache the media list and keeps the rest no-store', async () => {
    const list = await app.request(
      '/api/v1/admin/media?limit=30&offset=0&category=uncategorized',
      { headers: auth },
      adminEnv,
    );
    expect(list.status).toBe(200);
    const cacheControl = list.headers.get('cache-control') ?? '';
    expect(cacheControl).toContain('private');
    expect(cacheControl).toMatch(/max-age=\d+/);
    expect(cacheControl).not.toContain('public');
    const vary = (list.headers.get('vary') ?? '').toLowerCase();
    expect(vary).toContain('x-admin-token');
    expect(vary).toContain('cookie');

    const categories = await app.request(
      '/api/v1/admin/media/categories',
      { headers: auth },
      adminEnv,
    );
    expect(categories.status).toBe(200);
    expect(categories.headers.get('cache-control')).toBe('no-store');

    const unauthorized = await app.request(
      '/api/v1/admin/media?limit=30&offset=0',
      {},
      adminEnv,
    );
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get('cache-control')).toBe('no-store');
  });
});

describe('query validation and PATCH conflict guards', () => {
  const auth = { 'x-admin-token': 'secret-token' };
  const json = { ...auth, 'content-type': 'application/json' };

  it('returns 400 validation_failed on invalid pagination queries instead of 500', async () => {
    for (const path of [
      '/api/v1/posts?limit=abc',
      '/api/v1/moments?offset=-1',
      '/api/v1/gallery?limit=999',
      '/api/v1/bangumi?limit=0',
    ]) {
      const res = await app.request(path, {}, env);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe(
        'validation_failed',
      );
    }

    for (const path of [
      '/api/v1/admin/posts?limit=abc',
      '/api/v1/admin/moments?offset=-5',
      '/api/v1/admin/gallery?limit=999',
      '/api/v1/admin/media?limit=abc',
    ]) {
      const res = await app.request(path, { headers: auth }, adminEnv);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe(
        'validation_failed',
      );
    }
  });

  it('returns 409 slug_taken when PATCH /admin/posts/:id collides with another post', async () => {
    const conflictEnv = createEnv('test', 'secret-token', {
      postRow: [
        'post_1',
        'old-slug',
        '旧标题',
        '摘要',
        '正文',
        '杂谈',
        null,
        'draft',
        1,
        null,
        '2026-10-01T00:00:00.000Z',
        '2026-10-01T00:00:00.000Z',
      ],
      postSlugConflictRow: ['post_2'],
    });

    const res = await app.request(
      '/api/v1/admin/posts/post_1',
      {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({ slug: 'taken-slug' }),
      },
      conflictEnv,
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'slug_taken' });
  });

  it('returns 409 no_taken when PATCH /admin/gallery/:id collides with another item', async () => {
    const conflictEnv = createEnv('test', 'secret-token', {
      galleryRow: [
        'g_1',
        'G-01',
        '藏品一',
        '小物',
        '',
        null,
        null,
        1,
        1,
        '2026-10-01T00:00:00.000Z',
      ],
      galleryNoConflictRow: ['g_2'],
    });

    const res = await app.request(
      '/api/v1/admin/gallery/g_1',
      {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({ no: 'G-02' }),
      },
      conflictEnv,
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'no_taken' });
  });
});
