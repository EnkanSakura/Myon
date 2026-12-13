import { expect, test } from '@playwright/test';

/** 内容图片记录 → 前台 URL：老数据没有尺寸记录时按默认 720，orig 不带转换参数（对齐 lib/media.ts）。 */
function contentSrc(item: {
  mediaKey: string | null;
  mediaSize?: string | null;
}): string {
  const key = item.mediaKey ?? '';
  const base = /^(?:https?:)?\/\//.test(key)
    ? key
    : key.startsWith('/assets/')
      ? `/media/${key.slice('/assets/'.length)}`
      : key.startsWith('/')
        ? key
        : `/media/${key}`;
  const size = item.mediaSize ?? '720';
  if (!base.startsWith('/media/') || size === 'orig') return base;
  return `${base}?size=${size}&q=80`;
}

// 前台公开路由覆盖（首页由 home.spec.ts 覆盖，九个后台路由由 admin-components.spec.ts 覆盖）。
const PUBLIC_ROUTES: Array<{
  path: string;
  heading: string;
  homePageIndex?: number;
}> = [
  { path: '/articles', heading: '文章', homePageIndex: 1 },
  { path: '/moments', heading: '动态', homePageIndex: 2 },
  { path: '/gallery', heading: '展柜', homePageIndex: 3 },
  { path: '/bangumi', heading: '追番', homePageIndex: 4 },
  { path: '/tools', heading: '工具', homePageIndex: 5 },
  { path: '/tools/x-downloader', heading: 'X 视频 / GIF 下载器' },
];

test.describe('页面路由', () => {
  test('前台公开路由正常渲染、无旧链接/清理类名且章节主标签与首页一致', async ({
    page,
    request,
  }) => {
    const siteRes = await request.get('/api/v1/site');
    expect(siteRes.status()).toBe(200);
    const { settings } = (await siteRes.json()) as {
      settings: { home: { pages: string[] } };
    };

    for (const route of PUBLIC_ROUTES) {
      const res = await page.goto(route.path);
      expect(res?.status(), route.path).toBe(200);
      await expect(page.locator('h1').first(), route.path).toContainText(
        route.heading,
      );
      // 迁移后不应再有指向设计稿 .html 的链接与已清理视觉类名
      await expect(page.locator('a[href$=".html"]'), route.path).toHaveCount(0);
      expect(await page.locator('.sub').count(), route.path).toBe(0);
      expect(await page.locator('.narration').count(), route.path).toBe(0);
      expect(await page.locator('.kai-note').count(), route.path).toBe(0);
      expect(await page.locator('.syncbar').count(), route.path).toBe(0);
      if (route.homePageIndex !== undefined) {
        await expect(
          page.locator('.room-kicker .sticker').first(),
          `${route.path} .room-kicker 应与首页第 ${route.homePageIndex + 1} 页一致`,
        ).toHaveText(settings.home.pages[route.homePageIndex] ?? '');
      }
    }
  });
});

test.describe('文章详情', () => {
  test('正文与目录来自 D1', async ({ page }) => {
    const res = await page.goto('/articles/cloudflare-workers-blog');
    expect(res?.status()).toBe(200);
    await expect(page.locator('.art-head h1')).toContainText(
      'Cloudflare Workers',
    );

    const headings = page.locator('.body h2[id]');
    await expect(headings.first()).toBeVisible();
    await expect(page.locator('.toc a')).toHaveCount(await headings.count());
  });

  test('不存在的文章返回 404', async ({ page }) => {
    const res = await page.goto('/articles/no-such-post');
    expect(res?.status()).toBe(404);
    const missing = page.locator('.art-missing');
    await expect(missing.locator('h1')).toContainText('这篇还没写下');
    await expect(missing).not.toHaveAttribute('style');
    await expect(missing.locator('[style]')).toHaveCount(0);
  });
});

test.describe('图片转换地址', () => {
  // 只断言 URL 参数：本地种子图 480×360，720/1600 都会回退原图，像素不可靠。
  test('动态配图按记录尺寸取图，老数据默认 720', async ({ page, request }) => {
    await page.goto('/moments');
    const srcs = await page
      .locator('.stream .frame img')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('src') ?? ''),
      );
    expect(srcs.length).toBeGreaterThan(0);

    // 后台 CRUD 用例会并行增删动态，按集合核对而不是绑定瞬时条数。
    const body = (await (
      await request.get('/api/v1/moments?limit=12')
    ).json()) as {
      items: {
        mediaKey: string | null;
        mediaSize?: string | null;
        media?: { key: string; size: string | null }[];
      }[];
    };
    const expected = new Set(
      body.items.flatMap((item) => {
        const media = item.media?.length
          ? item.media
          : item.mediaKey
            ? [{ key: item.mediaKey, size: item.mediaSize ?? null }]
            : [];
        return media.map((entry) =>
          contentSrc({ mediaKey: entry.key, mediaSize: entry.size }),
        );
      }),
    );
    for (const src of srcs) expect(expected.has(src)).toBe(true);
    // 种子里有没记录尺寸档位的旧动态，必须落到默认 720。
    expect(srcs.some((src) => src.endsWith('?size=720&q=80'))).toBe(true);
  });

  test('展柜网格与灯箱使用同一张转换图', async ({ page, request }) => {
    await page.goto('/gallery');
    const srcs = await page
      .locator('.gal-grid .ex .frame img')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('src') ?? ''),
      );
    expect(srcs.length).toBeGreaterThan(0);

    const body = (await (
      await request.get('/api/v1/gallery?limit=24')
    ).json()) as {
      items: { mediaKey: string | null; mediaSize?: string | null }[];
    };
    const expected = new Set(
      body.items.filter((item) => item.mediaKey).map(contentSrc),
    );
    for (const src of srcs) expect(expected.has(src)).toBe(true);
    expect(srcs.some((src) => src.endsWith('?size=720&q=80'))).toBe(true);

    // 去滤镜后照片按原色显示：网格图默认与 hover 状态都不叠 grayscale。
    const gridImg = page.locator('.gal-grid .ex .frame img').first();
    expect(await gridImg.evaluate((el) => getComputedStyle(el).filter)).toBe(
      'none',
    );
    await gridImg.hover();
    expect(await gridImg.evaluate((el) => getComputedStyle(el).filter)).toBe(
      'none',
    );

    // 灯箱不单独拼地址：点开有图的展品后直接沿用卡片 img 的 src。
    const card = page
      .locator('.gal-grid .ex')
      .filter({ has: page.locator('img') })
      .first();
    const cardSrc = await card.locator('img').getAttribute('src');
    expect(cardSrc).toBeTruthy();
    // 深色模式下遮罩也必须变暗，不能因为 --ink 翻成纸白色而发白。
    await page.evaluate(() =>
      document.documentElement.setAttribute('data-theme', 'dark'),
    );
    await card.locator('.ex-open').click();
    await expect(page.locator('.lb')).toBeVisible();
    await expect(page.locator('#lbImg')).toHaveAttribute('src', cardSrc ?? '');
    const backdrop = await page.locator('.lb').evaluate((element) => {
      const style = getComputedStyle(element, '::backdrop');
      return { color: style.backgroundColor, filter: style.backdropFilter };
    });
    expect(backdrop.color).toBe('rgba(0, 0, 0, 0.72)');
    expect(backdrop.filter).toBe('none');
  });
});
