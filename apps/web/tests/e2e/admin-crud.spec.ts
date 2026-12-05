import { type APIRequestContext, expect, test } from '@playwright/test';

// 后台写接口的 e2e：鉴权 + 文章/动态 CRUD + 媒体上传/删除 + Bangumi 手动同步，
// 外加四个前台列表的 ?page= 宽松分页冒烟。
//
// 环境依赖：`apps/web/.dev.vars` 里配置了 ADMIN_TOKEN（本地默认 dev-admin-token）。
// `pnpm dev` 会加载它；如果没配置，后台接口会返回 503 而不是 401，本文件的鉴权用例会失败。
// 需要换令牌时用环境变量 ADMIN_TOKEN 覆盖。
//
// 清理策略：每个用例自己创建数据，并在 finally 里按 id 删除，失败路径也清；
// 删除接口对不存在的记录是幂等的（媒体删除返回 404 也忽略），所以重复运行不会留下测试数据。
// 这里只走 HTTP 层：后台页面的 UI 交互由对应页面用例覆盖，避免和它们抢同一批 DOM。
const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? 'dev-admin-token';
const ADMIN_HEADERS = { 'x-admin-token': ADMIN_TOKEN };

// 1x1 WebP：后端现在只接受最终 WebP / AVIF / SVG，用 Buffer 直接构造。
const WEBP_1PX = Buffer.from(
  'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJQBOgCHwAP7+4AAAAA==',
  'base64',
);

interface Paginated<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

interface PostItem {
  id: string;
  slug: string;
  title: string;
  status: string;
  publishedAt: string | null;
}

interface MomentItem {
  id: string;
  body: string;
  pinned: boolean;
  mediaKey: string | null;
  mediaSize: string | null;
  media?: Array<{ key: string; size: string | null }>;
}

interface GalleryItem {
  id: string;
  no: string;
  name: string;
  mediaKey: string | null;
  mediaSize: string | null;
  displayed: boolean;
}

interface MediaItem {
  id: string;
  key: string;
  mime: string;
  size: number;
  categoryId: string | null;
  categoryName: string | null;
  aliases: string[];
}

interface BangumiSyncResult {
  ok: boolean;
  synced: number;
  reason?: string;
}

function uniqueSuffix(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 清理失败不掩盖原始断言失败：只确保后续用例不再看到这行数据。 */
async function deleteQuietly(
  request: APIRequestContext,
  path: string,
): Promise<void> {
  await request.delete(path, { headers: ADMIN_HEADERS }).catch(() => undefined);
}

test.describe('后台接口鉴权', () => {
  test('不带 token 访问 /api/v1/admin/posts 返回 401', async ({ request }) => {
    const res = await request.get('/api/v1/admin/posts');
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
  });
});

test.describe('后台文章 CRUD', () => {
  test('新建草稿 → 列表可见 → 发布 → 删除后 404', async ({ request }) => {
    const slug = `e2e-draft-${uniqueSuffix()}`;
    let id: string | undefined;
    let deleted = false;

    try {
      const created = await request.post('/api/v1/admin/posts', {
        headers: ADMIN_HEADERS,
        data: {
          slug,
          title: `E2E 测试草稿 ${slug}`,
          excerpt: '由 e2e 用例创建，用例结束会删除。',
          bodyMd: '# e2e\n\n临时内容。',
          status: 'draft',
          category: '随笔',
        },
      });
      expect(created.status()).toBe(201);
      const createdBody = (await created.json()) as { item: PostItem };
      id = createdBody.item.id;
      expect(createdBody.item.slug).toBe(slug);
      expect(createdBody.item.status).toBe('draft');

      const listed = await request.get('/api/v1/admin/posts?limit=100', {
        headers: ADMIN_HEADERS,
      });
      expect(listed.status()).toBe(200);
      const listedBody = (await listed.json()) as Paginated<PostItem>;
      expect(Array.isArray(listedBody.items)).toBe(true);
      expect(listedBody.total).toBeGreaterThan(0);
      expect(listedBody.items.some((item) => item.id === id)).toBe(true);

      const patched = await request.patch(`/api/v1/admin/posts/${id}`, {
        headers: ADMIN_HEADERS,
        data: { status: 'published' },
      });
      expect(patched.status()).toBe(200);
      const patchedBody = (await patched.json()) as { item: PostItem };
      expect(patchedBody.item.status).toBe('published');
      expect(patchedBody.item.publishedAt).toBeTruthy();

      const removed = await request.delete(`/api/v1/admin/posts/${id}`, {
        headers: ADMIN_HEADERS,
      });
      expect(removed.status()).toBe(200);
      expect(await removed.json()).toEqual({ ok: true });
      deleted = true;

      // 删掉之后再查应 404，列表里也不应再出现
      const missing = await request.get(`/api/v1/admin/posts/${id}`, {
        headers: ADMIN_HEADERS,
      });
      expect(missing.status()).toBe(404);

      const after = await request.get('/api/v1/admin/posts?limit=100', {
        headers: ADMIN_HEADERS,
      });
      const afterBody = (await after.json()) as Paginated<PostItem>;
      expect(afterBody.items.some((item) => item.id === id)).toBe(false);
    } finally {
      if (id && !deleted)
        await deleteQuietly(request, `/api/v1/admin/posts/${id}`);
    }
  });
});

test.describe('后台动态 CRUD', () => {
  test('新建动态 → 置顶 → 删除', async ({ request }) => {
    const marker = uniqueSuffix();
    let id: string | undefined;
    let deleted = false;

    try {
      const created = await request.post('/api/v1/admin/moments', {
        headers: ADMIN_HEADERS,
        data: { body: `E2E 临时动态 ${marker}`, category: '碎念' },
      });
      expect(created.status()).toBe(201);
      const createdBody = (await created.json()) as { item: MomentItem };
      id = createdBody.item.id;
      expect(createdBody.item.body).toContain(marker);
      expect(createdBody.item.pinned).toBe(false);

      const patched = await request.patch(`/api/v1/admin/moments/${id}`, {
        headers: ADMIN_HEADERS,
        data: { pinned: true },
      });
      expect(patched.status()).toBe(200);
      const patchedBody = (await patched.json()) as { item: MomentItem };
      expect(patchedBody.item.pinned).toBe(true);

      const removed = await request.delete(`/api/v1/admin/moments/${id}`, {
        headers: ADMIN_HEADERS,
      });
      expect(removed.status()).toBe(200);
      expect(await removed.json()).toEqual({ ok: true });
      deleted = true;

      const after = await request.get('/api/v1/admin/moments?limit=100', {
        headers: ADMIN_HEADERS,
      });
      expect(after.status()).toBe(200);
      const afterBody = (await after.json()) as Paginated<MomentItem>;
      expect(afterBody.items.some((item) => item.id === id)).toBe(false);
    } finally {
      if (id && !deleted)
        await deleteQuietly(request, `/api/v1/admin/moments/${id}`);
    }
  });
});

test.describe('后台媒体上传', () => {
  test('上传 WebP 带分类 → 改别名可搜到 → 删除后 404', async ({ request }) => {
    const filename = `e2e-pixel-${uniqueSuffix()}.webp`;
    const alias = `e2e-alias-${uniqueSuffix()}`;
    let id: string | undefined;
    let key: string | undefined;
    let deleted = false;

    try {
      const uploaded = await request.post('/api/v1/admin/media', {
        headers: ADMIN_HEADERS,
        multipart: {
          file: {
            name: filename,
            mimeType: 'image/webp',
            buffer: WEBP_1PX,
          },
          categoryId: 'cat_posts',
        },
      });
      expect(uploaded.status()).toBe(201);
      const uploadedBody = (await uploaded.json()) as { item: MediaItem };
      id = uploadedBody.item.id;
      key = uploadedBody.item.key;
      expect(uploadedBody.item.mime).toBe('image/webp');
      expect(uploadedBody.item.size).toBe(WEBP_1PX.byteLength);
      // R2 key 不含分类：固定 uploads/<yyyymm>/<uuid>-<name>
      expect(key).toMatch(/^uploads\/\d{6}\//);
      expect(uploadedBody.item.categoryId).toBe('cat_posts');
      expect(uploadedBody.item.categoryName).toBe('文章');
      expect(uploadedBody.item.aliases).toEqual([]);

      const fetched = await request.get(`/media/${key}`);
      expect(fetched.status()).toBe(200);
      expect(fetched.headers()['content-type']).toContain('image/webp');

      // 改别名后能按别名全库搜到（分类/别名只存 D1）
      const patched = await request.patch(`/api/v1/admin/media/${id}`, {
        headers: ADMIN_HEADERS,
        data: { aliases: [alias, alias] },
      });
      expect(patched.status()).toBe(200);
      const patchedBody = (await patched.json()) as { item: MediaItem };
      expect(patchedBody.item.aliases).toEqual([alias]);

      const searched = await request.get(
        `/api/v1/admin/media?limit=100&q=${encodeURIComponent(alias)}`,
        { headers: ADMIN_HEADERS },
      );
      expect(searched.status()).toBe(200);
      const searchedBody = (await searched.json()) as Paginated<MediaItem>;
      expect(searchedBody.items.some((item) => item.id === id)).toBe(true);

      const removed = await request.delete(`/api/v1/admin/media/${id}`, {
        headers: ADMIN_HEADERS,
      });
      expect(removed.status()).toBe(200);
      expect(await removed.json()).toEqual({ ok: true });
      deleted = true;

      // 删除只作用于 R2 对象，出口应回到 404
      const gone = await request.get(`/media/${key}`);
      expect(gone.status()).toBe(404);
    } finally {
      if (id && !deleted)
        await deleteQuietly(request, `/api/v1/admin/media/${id}`);
    }
  });
});

test.describe('后台关于页', () => {
  test('PUT /admin/about 写入后 GET /about 能读到同一份 Markdown', async ({
    request,
  }) => {
    const before = await request.get('/api/v1/about');
    expect(before.status()).toBe(200);
    const original = (await before.json()) as { markdown: string };
    const marker = `# E2E 关于 ${uniqueSuffix()}\n\n临时内容，用例结束会恢复。`;

    try {
      const saved = await request.put('/api/v1/admin/about', {
        headers: ADMIN_HEADERS,
        data: { markdown: marker },
      });
      expect(saved.status()).toBe(200);
      const savedBody = (await saved.json()) as {
        item: { markdown: string; updatedAt: string };
      };
      expect(savedBody.item.markdown).toBe(marker);
      expect(savedBody.item.updatedAt).toBeTruthy();

      const after = await request.get('/api/v1/about');
      expect(after.status()).toBe(200);
      const afterBody = (await after.json()) as { markdown: string };
      expect(afterBody.markdown).toBe(marker);
    } finally {
      await request
        .put('/api/v1/admin/about', {
          headers: ADMIN_HEADERS,
          data: { markdown: original.markdown },
        })
        .catch(() => undefined);
    }
  });
});

test.describe('后台 Bangumi 同步', () => {
  test('手动同步返回 ok 或 not_configured', async ({ request }) => {
    const res = await request.post('/api/v1/admin/bangumi/sync', {
      headers: ADMIN_HEADERS,
    });
    // 本地没配 BANGUMI_ACCESS_TOKEN 时是 200 + {ok:true,synced:0,reason:'not_configured'}；
    // 配了但上游失败时是 502 + {ok:false,reason:'bgm_*'}，两种都不该让用例挂。
    expect([200, 502]).toContain(res.status());
    const body = (await res.json()) as BangumiSyncResult;
    expect(typeof body.ok).toBe('boolean');
    if (body.ok) {
      expect(body.synced).toBeGreaterThanOrEqual(0);
      if (body.reason !== undefined) expect(body.reason).toBe('not_configured');
    } else {
      expect(body.reason).toBeTruthy();
    }
  });
});

test.describe('后台工具 CRUD', () => {
  test('新增工具 → 列表可见 → 启停 → 删除', async ({ request }) => {
    const name = `E2E 临时工具 ${uniqueSuffix()}`;
    const slug = `e2e-tool-${Date.now().toString(36)}`;
    let id: string | undefined;
    let deleted = false;

    try {
      const created = await request.post('/api/v1/admin/tools', {
        headers: ADMIN_HEADERS,
        data: {
          slug,
          name,
          description: '由 e2e 创建，用例结束会删除。',
          position: 999,
        },
      });
      expect(created.status()).toBe(201);
      const createdBody = (await created.json()) as {
        item: {
          id: string;
          slug: string;
          name: string;
          enabled: boolean;
          toolKey: string | null;
        };
      };
      id = createdBody.item.id;
      expect(createdBody.item.slug).toBe(slug);
      expect(createdBody.item.name).toBe(name);
      expect(createdBody.item.enabled).toBe(true);
      expect(createdBody.item.toolKey).toBeNull();

      const listed = await request.get('/api/v1/admin/tools', {
        headers: ADMIN_HEADERS,
      });
      expect(listed.status()).toBe(200);
      const listedBody = (await listed.json()) as {
        items: { id: string }[];
        total: number;
      };
      expect(listedBody.items.some((item) => item.id === id)).toBe(true);

      const patched = await request.patch(`/api/v1/admin/tools/${id}`, {
        headers: ADMIN_HEADERS,
        data: { enabled: false, name: `${name}（改）` },
      });
      expect(patched.status()).toBe(200);
      const patchedBody = (await patched.json()) as {
        item: { name: string; enabled: boolean };
      };
      expect(patchedBody.item.enabled).toBe(false);
      expect(patchedBody.item.name).toContain('（改）');

      // 停用后不应出现在前台工具列表
      const publicRes = await request.get('/api/v1/tools');
      expect(publicRes.status()).toBe(200);
      const publicBody = (await publicRes.json()) as {
        items: { id: string }[];
      };
      expect(publicBody.items.some((item) => item.id === id)).toBe(false);

      const removed = await request.delete(`/api/v1/admin/tools/${id}`, {
        headers: ADMIN_HEADERS,
      });
      expect(removed.status()).toBe(200);
      expect(await removed.json()).toEqual({ ok: true });
      deleted = true;

      const after = await request.get('/api/v1/admin/tools', {
        headers: ADMIN_HEADERS,
      });
      const afterBody = (await after.json()) as { items: { id: string }[] };
      expect(afterBody.items.some((item) => item.id === id)).toBe(false);
    } finally {
      if (id && !deleted)
        await deleteQuietly(request, `/api/v1/admin/tools/${id}`);
    }
  });
});

test.describe('后台展柜读取', () => {
  test('后台列表包含未陈列项，公开列表总量不超过后台', async ({ request }) => {
    const adminRes = await request.get('/api/v1/admin/gallery', {
      headers: ADMIN_HEADERS,
    });
    expect(adminRes.status()).toBe(200);
    const adminBody = (await adminRes.json()) as Paginated<unknown>;
    expect(Array.isArray(adminBody.items)).toBe(true);
    expect(typeof adminBody.total).toBe('number');

    const publicRes = await request.get('/api/v1/gallery');
    expect(publicRes.status()).toBe(200);
    const publicBody = (await publicRes.json()) as Paginated<unknown>;
    expect(Array.isArray(publicBody.items)).toBe(true);
    expect(publicBody.total).toBeLessThanOrEqual(adminBody.total);
  });
});

test.describe('后台动态图片尺寸', () => {
  test('新建 / 编辑动态写入 mediaSize，公开列表返回同一档位', async ({
    request,
  }) => {
    const marker = uniqueSuffix();
    let id: string | undefined;

    try {
      const created = await request.post('/api/v1/admin/moments', {
        headers: ADMIN_HEADERS,
        data: {
          body: `E2E 尺寸动态 ${marker}`,
          category: '碎念',
          mediaKey: 'moments/w3-museum.jpg',
          mediaSize: '1080',
        },
      });
      expect(created.status()).toBe(201);
      const createdBody = (await created.json()) as { item: MomentItem };
      id = createdBody.item.id;
      // 新建时选的尺寸必须落库，不能被 POST 静默丢弃
      expect(createdBody.item.mediaSize).toBe('1080');

      const listed = await request.get('/api/v1/moments?limit=100');
      expect(listed.status()).toBe(200);
      const listedBody = (await listed.json()) as Paginated<MomentItem>;
      const listedItem = listedBody.items.find((item) => item.id === id);
      expect(listedItem?.mediaSize).toBe('1080');

      // 编辑改成「原图」：接口与公开列表同步
      const patched = await request.patch(`/api/v1/admin/moments/${id}`, {
        headers: ADMIN_HEADERS,
        data: { mediaSize: 'orig' },
      });
      expect(patched.status()).toBe(200);
      const patchedBody = (await patched.json()) as { item: MomentItem };
      expect(patchedBody.item.mediaSize).toBe('orig');

      const after = await request.get('/api/v1/moments?limit=100');
      const afterBody = (await after.json()) as Paginated<MomentItem>;
      expect(afterBody.items.find((item) => item.id === id)?.mediaSize).toBe(
        'orig',
      );
    } finally {
      if (id) await deleteQuietly(request, `/api/v1/admin/moments/${id}`);
    }
  });
});

test.describe('后台动态多图', () => {
  test('新建多图动态，公开列表返回 media 数组且旧字段指向第一张', async ({
    request,
  }) => {
    const marker = uniqueSuffix();
    let id: string | undefined;

    try {
      const media = [
        { key: 'moments/w3-museum.jpg', size: '720' },
        { key: 'moments/w3-museum-b.jpg', size: '1080' },
      ];
      const created = await request.post('/api/v1/admin/moments', {
        headers: ADMIN_HEADERS,
        data: {
          body: `E2E 多图动态 ${marker}`,
          category: '碎念',
          media,
        },
      });
      expect(created.status()).toBe(201);
      const createdBody = (await created.json()) as { item: MomentItem };
      id = createdBody.item.id;
      expect(createdBody.item.media).toEqual(media);
      expect(createdBody.item.mediaKey).toBe(media[0]?.key);
      expect(createdBody.item.mediaSize).toBe('720');

      const listed = await request.get('/api/v1/moments?limit=100');
      const listedBody = (await listed.json()) as Paginated<MomentItem>;
      const listedItem = listedBody.items.find((item) => item.id === id);
      expect(listedItem?.media).toEqual(media);

      // PATCH 传 media 时整体替换；旧字段同步第一张
      const patched = await request.patch(`/api/v1/admin/moments/${id}`, {
        headers: ADMIN_HEADERS,
        data: { media: [{ key: 'moments/w3-museum.jpg', size: 'orig' }] },
      });
      expect(patched.status()).toBe(200);
      const patchedBody = (await patched.json()) as { item: MomentItem };
      expect(patchedBody.item.media).toEqual([
        { key: 'moments/w3-museum.jpg', size: 'orig' },
      ]);
      expect(patchedBody.item.mediaKey).toBe('moments/w3-museum.jpg');
      expect(patchedBody.item.mediaSize).toBe('orig');

      // 旧客户端只传 mediaSize：改的是第一张，数组不丢
      const legacy = await request.patch(`/api/v1/admin/moments/${id}`, {
        headers: ADMIN_HEADERS,
        data: { mediaSize: '480' },
      });
      expect(legacy.status()).toBe(200);
      const legacyBody = (await legacy.json()) as { item: MomentItem };
      expect(legacyBody.item.media).toEqual([
        { key: 'moments/w3-museum.jpg', size: '480' },
      ]);
    } finally {
      if (id) await deleteQuietly(request, `/api/v1/admin/moments/${id}`);
    }
  });
});

test.describe('后台展柜图片尺寸', () => {
  test('新增 / 编辑藏品写入 mediaSize，后台列表往返一致', async ({
    request,
  }) => {
    const no = `E2E-${Date.now().toString(36)}`;
    let id: string | undefined;

    try {
      const created = await request.post('/api/v1/admin/gallery', {
        headers: ADMIN_HEADERS,
        data: {
          no,
          name: 'E2E 尺寸藏品',
          category: '画集',
          mediaKey: 'gallery/k6-print.jpg',
          mediaSize: '480',
          // 不陈列：本套用例 fullyParallel，避免并发改动公开列表总量，
          // 让「后台展柜读取」里的 public.total <= admin.total 断言互相干扰。
          displayed: false,
        },
      });
      expect(created.status()).toBe(201);
      const createdBody = (await created.json()) as { item: GalleryItem };
      id = createdBody.item.id;
      // 新建时选的尺寸必须落库，不能被 POST 静默丢弃
      expect(createdBody.item.mediaSize).toBe('480');

      const listed = await request.get('/api/v1/admin/gallery?limit=100', {
        headers: ADMIN_HEADERS,
      });
      expect(listed.status()).toBe(200);
      const listedBody = (await listed.json()) as Paginated<GalleryItem>;
      const listedItem = listedBody.items.find((item) => item.id === id);
      expect(listedItem?.mediaSize).toBe('480');

      // 编辑改成 1080：后台列表同步（公开列表只返回陈列项，由前台用例覆盖）
      const patched = await request.patch(`/api/v1/admin/gallery/${id}`, {
        headers: ADMIN_HEADERS,
        data: { mediaSize: '1080' },
      });
      expect(patched.status()).toBe(200);
      const patchedBody = (await patched.json()) as { item: GalleryItem };
      expect(patchedBody.item.mediaSize).toBe('1080');

      const after = await request.get('/api/v1/admin/gallery?limit=100', {
        headers: ADMIN_HEADERS,
      });
      const afterBody = (await after.json()) as Paginated<GalleryItem>;
      expect(afterBody.items.find((item) => item.id === id)?.mediaSize).toBe(
        '1080',
      );
    } finally {
      if (id) await deleteQuietly(request, `/api/v1/admin/gallery/${id}`);
    }
  });

  test('上传 SVG 经清洗且 /media 输出沙箱 CSP 与 nosniff', async ({
    request,
  }) => {
    let mediaId: string | undefined;
    try {
      const dirtySvg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" onload="alert(1)"><script>alert(2)</script><rect width="16" height="16"/></svg>',
        'utf-8',
      );
      const uploaded = await request.post('/api/v1/admin/media', {
        headers: ADMIN_HEADERS,
        multipart: {
          file: {
            name: `e2e-${Date.now().toString(36)}.svg`,
            mimeType: 'image/svg+xml',
            buffer: dirtySvg,
          },
        },
      });
      expect(uploaded.status()).toBe(201);
      const body = (await uploaded.json()) as { item: MediaItem };
      mediaId = body.item.id;
      expect(body.item.mime).toBe('image/svg+xml');

      const served = await request.get(`/media/${body.item.key}`);
      expect(served.status()).toBe(200);
      expect(served.headers()['x-content-type-options']).toBe('nosniff');
      expect(served.headers()['content-security-policy']).toContain('sandbox');
      const text = await served.text();
      expect(text).not.toContain('<script');
      expect(text).not.toContain('onload');
      expect(text).toContain('<rect');
    } finally {
      if (mediaId) {
        await deleteQuietly(request, `/api/v1/admin/media/${mediaId}`);
      }
    }
  });
});

// 前台分页由另一处实现，断言保持宽松：只确认 ?page= 被接受、页面 200、页头还在。
// 不比较条目数量，也不假设第 2 页一定有内容。
const PAGED_ROUTES = [
  { path: '/articles?page=2', heading: '文章' },
  { path: '/moments?page=2', heading: '动态' },
  { path: '/gallery?page=2', heading: '展柜' },
  { path: '/bangumi?page=2', heading: '追番' },
];

test.describe('前台列表分页', () => {
  for (const route of PAGED_ROUTES) {
    test(`${route.path} 返回 200 并保留页头`, async ({ page }) => {
      const res = await page.goto(route.path);
      expect(res?.status()).toBe(200);
      await expect(page.locator('h1').first()).toContainText(route.heading);
      expect(page.url()).toContain('page=2');
    });
  }
});
