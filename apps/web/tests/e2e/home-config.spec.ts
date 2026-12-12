import { expect, test } from '@playwright/test';

/** 首页固定长边图位：站内 /media/ 地址追加转换参数，外链原样（对齐 apps/web/src/lib/media.ts）。 */
function fixedEdgeSrc(src: string, query: string): string {
  return src.startsWith('/media/') ? `${src}?${query}` : src;
}

/** 内容图片地址：老数据没有尺寸记录时按默认 720，orig 不带转换参数。 */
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

// 首页第一页的文案、七页主标签、数据块与联系方式来自后台设置；
// 窄屏时先滚内容，滚到底才翻页。
test.describe('首页封面配置', () => {
  test('渲染与 /api/v1/site 返回的 home 配置一致', async ({
    page,
    request,
  }) => {
    const res = await request.get('/api/v1/site');
    expect(res.status()).toBe(200);
    const { settings } = (await res.json()) as {
      settings: {
        home: {
          title: string;
          lead: string;
          pages: string[];
          pageNotes: string[];
          stats: { preset: string; label: string; unit: string }[];
          links: { label: string; href: string }[];
          cover: { image: string; badge: string; note: string };
          figures: { a: string; b: string };
        };
      };
    };
    const home = settings.home;
    const year = String(new Date().getFullYear());

    await page.goto('/?p=0');
    await expect(page.locator('.p1 .copy h1')).toContainText(home.title);
    await expect(page.locator('.p1 .stat-box')).toHaveCount(home.stats.length);
    await expect(page.locator('.p1 .contacts a')).toHaveCount(
      home.links.length,
    );
    // 说明文字已去掉，只保留标签与前置图标
    await expect(page.locator('.p1 .contacts a')).toHaveText(
      home.links.map((link) => link.label),
    );
    await expect(page.locator('.p1 .contacts a svg')).toHaveCount(
      home.links.length,
    );
    await expect(page.locator('.p1 .contacts a').first()).toHaveAttribute(
      'href',
      home.links[0]?.href as string,
    );
    // 封面与装饰图走固定长边转换地址（站内 /media/ 才追加参数，外链原样）
    await expect(page.locator('.p1 .frame img')).toHaveAttribute(
      'src',
      fixedEdgeSrc(home.cover.image, 'size=1600&q=82'),
    );
    await expect(page.locator('.p1 .frame-wrap .sticker')).toContainText(
      home.cover.badge,
    );
    // 第 2 页右侧两张装饰图来自后台「第 2 页装饰图」设置；
    // 后台留空时 /api/v1/site 已经回退成封面图，所以直接按接口返回值断言。
    const p2Frames = page.locator('.p2 .side .frame img');
    await expect(p2Frames).toHaveCount(2);
    await expect(p2Frames.nth(0)).toHaveAttribute(
      'src',
      fixedEdgeSrc(home.figures.a, 'size=1200&q=80'),
    );
    await expect(p2Frames.nth(1)).toHaveAttribute(
      'src',
      fixedEdgeSrc(home.figures.b, 'size=1200&q=80'),
    );
    // 第 3/4 页的图位只展示 D1 真实条目自带的图片，不再复用封面图
    const momentsBody = (await (
      await request.get('/api/v1/moments?limit=4')
    ).json()) as {
      items: { mediaKey: string | null; mediaSize?: string | null }[];
    };
    const momentSrcs = new Set(
      momentsBody.items.filter((item) => item.mediaKey).map(contentSrc),
    );
    for (const img of await page.locator('.p3 .mini-panel .frame img').all()) {
      expect(momentSrcs.has((await img.getAttribute('src')) ?? '')).toBe(true);
    }
    const galleryBody = (await (
      await request.get('/api/v1/gallery?limit=3')
    ).json()) as {
      items: { mediaKey: string | null; mediaSize?: string | null }[];
    };
    const gallerySrcs = new Set(
      galleryBody.items.filter((item) => item.mediaKey).map(contentSrc),
    );
    for (const img of await page.locator('.p4 .collage .frame img').all()) {
      expect(gallerySrcs.has((await img.getAttribute('src')) ?? '')).toBe(true);
    }

    // 七页主标签都来自配置
    await expect(page.locator('.p1 .kicker .sticker').first()).toHaveText(
      home.pages[0] as string,
    );
    await expect(page.locator('.p2 .kicker .sticker')).toHaveText(
      home.pages[1] as string,
    );
    await expect(page.locator('.p3 .sticker').first()).toHaveText(
      home.pages[2] as string,
    );
    await expect(page.locator('.p4 .kicker .sticker')).toHaveText(
      home.pages[3] as string,
    );
    await expect(page.locator('.p5 .kicker .sticker')).toHaveText(
      home.pages[4] as string,
    );
    await expect(page.locator('.p6 .kicker .sticker')).toHaveText(
      home.pages[5] as string,
    );
    await expect(page.locator('.p7 .label .sticker').first()).toHaveText(
      home.pages[6] as string,
    );

    // 副层标是自动年份，封面图不再有图注，只剩右下角年份
    await expect(page.locator('.p1 .kicker .sticker--paper')).toHaveText(
      `VOL. ${year}`,
    );

    // 第 2–6 页页头说明：接口固定返回 5 项，页面按第 3 页的配置值渲染（默认非空）。
    expect(home.pageNotes).toHaveLength(5);
    const p3Note = page.locator('.p3 .head p');
    await expect(p3Note).toHaveCount(home.pageNotes[1] ? 1 : 0);
    if (home.pageNotes[1]) await expect(p3Note).toHaveText(home.pageNotes[1]);
    await expect(page.locator('.p1 .frame .cap')).toHaveCount(0);
    await expect(page.locator('.p1 .cover-year')).toContainText(year);
    await expect(page.locator('.p1 .about-card .ah')).not.toContainText(
      '可后台编辑',
    );
  });

  test('各子路由页 .room-kicker 主标签与首页对应页 .kicker 保持一致', async ({
    page,
    request,
  }) => {
    const siteRes = await request.get('/api/v1/site');
    expect(siteRes.status()).toBe(200);
    const { settings } = (await siteRes.json()) as {
      settings: { home: { pages: string[] } };
    };
    const subRoutes: Array<[string, number]> = [
      ['/articles', 1],
      ['/moments', 2],
      ['/gallery', 3],
      ['/bangumi', 4],
      ['/tools', 5],
    ];
    for (const [route, pageIndex] of subRoutes) {
      await page.goto(route);
      await expect(
        page.locator('.room-kicker .sticker').first(),
        `${route} .room-kicker 应与首页第 ${pageIndex + 1} 页一致`,
      ).toHaveText(settings.home.pages[pageIndex]);
    }
  });
});

// 自定义 pageNotes 的渲染路径由 packages/back/tests/unit/site.test.ts（toPublicSiteSettings）
// 与 admin-settings.spec.ts（保存 payload）覆盖；e2e 不写全局 KV，避免并行用例读到中间态。
test.describe('窄屏翻页', () => {
  test('窄屏改为横向翻页：纵向滚轮只滚动本页，横向滚轮与方向键可翻页', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto('/?p=0');

    const active = page.locator('.panel.is-active');
    await expect(active).toBeVisible();

    const sizes = await active.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(sizes.scrollHeight).toBeGreaterThan(sizes.clientHeight);

    await page.mouse.move(200, 350);
    await page.mouse.wheel(0, 420);
    await expect
      .poll(() => active.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    await expect(page.locator('#pageSticker')).toContainText('PAGE 01');

    // 即使已经滚到页面底部，继续纵向滚轮也不会误翻页
    await active.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.mouse.wheel(0, 320);
    await expect(page.locator('#pageSticker')).toContainText('PAGE 01');

    // 横向滚轮或方向键触发横向翻页
    await page.mouse.wheel(320, 0);
    await expect(page.locator('#pageSticker')).toContainText('PAGE 02');

    // 等待 0.46s 切页节流释放后再用方向键翻回第一页
    await page.waitForTimeout(500);
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#pageSticker')).toContainText('PAGE 01');
  });

  test('桌面高度足够时不出现“本页还有内容”提示', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?p=0');
    await expect(page.locator('#scrollCue')).not.toHaveClass(/is-on/);
  });
});
