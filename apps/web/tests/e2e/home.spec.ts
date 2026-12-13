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

test('首页 SSR 配置、页脚、原色图片与桌面翻页一致', async ({
  page,
  request,
}) => {
  const res = await request.get('/api/v1/site');
  expect(res.status()).toBe(200);
  const { settings } = (await res.json()) as {
    settings: {
      author: string;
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
      end: {
        title: string;
        lead: string;
        afterword: { body: string };
      };
    };
  };
  const home = settings.home;
  const year = String(new Date().getFullYear());

  const nav = await page.goto('/');
  expect(nav?.status()).toBe(200);
  await expect(page.locator('a[href$=".html"]')).toHaveCount(0);

  // P1 封面：标题、关于卡、数据块、联系方式、图位转换地址、贴纸与年份
  await expect(page.locator('.p1 .copy h1')).toContainText(home.title);
  // 关于卡由服务端渲染；内容来自 D1（可能是任意真实文案），这里只校验有结构化内容。
  expect(await page.locator('#aboutBody > *').count()).toBeGreaterThan(0);
  await expect(page.locator('.p1 .stat-box')).toHaveCount(home.stats.length);
  await expect(page.locator('.p1 .contacts a')).toHaveCount(home.links.length);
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
  await expect(page.locator('.p1 .frame img')).toHaveAttribute(
    'src',
    fixedEdgeSrc(home.cover.image, 'size=1600&q=82'),
  );
  await expect(page.locator('.p1 .frame-wrap .sticker')).toContainText(
    home.cover.badge,
  );
  // 副层标是自动年份，封面图不再有图注，只剩右下角年份
  await expect(page.locator('.p1 .kicker .sticker--paper')).toHaveText(
    `VOL. ${year}`,
  );
  await expect(page.locator('.p1 .frame .cap')).toHaveCount(0);
  await expect(page.locator('.p1 .cover-year')).toContainText(year);
  await expect(page.locator('.p1 .about-card .ah')).not.toContainText(
    '可后台编辑',
  );

  // 第 2 页右侧两张装饰图（留空时 /api/v1/site 已回退成封面图）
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

  // 去滤镜：封面与第 2 页装饰图 computed filter 为 none，不再有 grayscale。
  for (const img of await page
    .locator('.p1 .frame img, .p2 .side .frame img')
    .all()) {
    expect(await img.evaluate((el) => getComputedStyle(el).filter)).toBe(
      'none',
    );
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

  // 第 2–6 页页头说明来自配置（空字符串不渲染，第 6 页留空时保留动态工具数文案）
  const pageNotes = home.pageNotes;
  expect(pageNotes).toHaveLength(5);
  for (const [selector, note] of [
    ['.p2 .head p', pageNotes[0]],
    ['.p3 .head p', pageNotes[1]],
    ['.p4 .head p', pageNotes[2]],
    ['.p5 .head p', pageNotes[3]],
  ] as const) {
    const noteLocator = page.locator(selector);
    await expect(noteLocator).toHaveCount(note ? 1 : 0);
    if (note) await expect(noteLocator).toHaveText(note);
  }
  const p6Note = page.locator('.p6 .head p');
  await expect(p6Note).toHaveCount(1);
  if (pageNotes[4]) await expect(p6Note).toHaveText(pageNotes[4]);

  // P7 尾页后记文案来自站点设置
  const end = page.locator('.p7');
  await expect(end.locator('h2')).toContainText(settings.end.title);
  await expect(end.locator('.after')).toContainText(
    settings.end.lead.replace(/\s+/g, ''),
  );
  await expect(end.locator('.letter')).toContainText(
    settings.end.afterword.body.replace(/\s+/g, ''),
  );
  await expect(end.locator('.thank')).toContainText(settings.author);

  // 底栏结构：左格 7 格翻页器，中格备案号，右格 3 链接含 sitemap
  const bar = page.locator('.sitebar');
  await expect(bar.locator('.pager button')).toHaveCount(7);
  await expect(bar.locator('.sb-icp')).toContainText(/ICP|备案/);
  await expect(bar.locator('.sb-right a')).toHaveCount(3);
  await expect(bar.locator('.sb-right .sb-sitemap')).toHaveAttribute(
    'href',
    '/sitemap.xml',
  );

  // 桌面翻页：没有闪光层，用透明度切换而非位移，点击翻页器切到 PAGE 02
  await expect(page.locator('.flash')).toHaveCount(0);
  const transition = await page
    .locator('.panel')
    .first()
    .evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(transition).toContain('opacity');
  expect(transition).not.toContain('transform');
  await page.locator('.pager button[data-go="1"]').click();
  await expect(page.locator('#pageSticker')).toContainText('PAGE 02');
});

test('第 2–6 页展示 D1 真实数据，图位不复用封面图', async ({
  page,
  request,
}) => {
  const [statsRes, momentsRes, galleryRes, bangumiRes] = await Promise.all([
    request.get('/api/v1/stats'),
    request.get('/api/v1/moments?limit=4'),
    request.get('/api/v1/gallery?limit=3'),
    request.get('/api/v1/bangumi?type=anime&limit=100'),
  ]);
  const stats = (await statsRes.json()) as {
    gallery: { displayed: number };
  };
  const momentsBody = (await momentsRes.json()) as {
    items: { mediaKey: string | null; mediaSize?: string | null }[];
  };
  const gallery = (await galleryRes.json()) as {
    items: { mediaKey: string | null; mediaSize?: string | null }[];
  };
  const bangumi = (await bangumiRes.json()) as {
    items: {
      title: string;
      status: string;
      nextAirAt: string | null;
      updatedAt: string;
    }[];
  };
  const watching = bangumi.items.filter((item) => item.status === 'watching');

  // 首页 7 个面板同属一次 SSR 文档，无需反复 reload /?p=2..5。
  await page.goto('/');

  // P2 最近文章来自 D1（后台 CRUD 会并行增删，不绑定瞬时条数）
  const postRows = page.locator('.p2 .rows .r');
  const postCount = await postRows.count();
  expect(postCount).toBeGreaterThan(0);
  expect(postCount).toBeLessThanOrEqual(3);
  for (let i = 0; i < postCount; i += 1) {
    await expect(postRows.nth(i)).toHaveAttribute(
      'href',
      /^\/articles\/[^/]+$/,
    );
  }
  await expect(page.locator('.p2 .home-empty')).toHaveCount(0);

  // P3 动态：计数是真实数字，面板只渲染 1–4 条，图位只用真实条目图片
  await expect(page.locator('.p3 .count b')).toHaveText(/^\d+$/);
  const momentPanels = await page.locator('.p3 .mini-panel').count();
  expect(momentPanels).toBeGreaterThan(0);
  expect(momentPanels).toBeLessThanOrEqual(4);
  const momentSrcs = new Set(
    momentsBody.items.filter((item) => item.mediaKey).map(contentSrc),
  );
  for (const img of await page.locator('.p3 .mini-panel .frame img').all()) {
    expect(momentSrcs.has((await img.getAttribute('src')) ?? '')).toBe(true);
  }

  // P4 展柜：件数与拼贴图来自 D1 已展示的藏品，不复用封面图
  await expect(page.locator('.p4 .big b')).toHaveText(
    String(stats.gallery.displayed),
  );
  await expect(page.locator('.p4 .collage .frame')).toHaveCount(
    gallery.items.filter((item) => item.mediaKey).length,
  );
  const gallerySrcs = new Set(
    gallery.items.filter((item) => item.mediaKey).map(contentSrc),
  );
  for (const img of await page.locator('.p4 .collage .frame img').all()) {
    expect(gallerySrcs.has((await img.getAttribute('src')) ?? '')).toBe(true);
  }

  // P5 追番：在追卡片与放送表来自 Bangumi 同步数据；有放送日期的排在前面
  await expect(page.locator('.p5 .program')).toHaveCount(
    Math.min(3, watching.length),
  );
  const orderedWatching = watching.slice().sort((a, b) => {
    if (!!a.nextAirAt !== !!b.nextAirAt) return a.nextAirAt ? -1 : 1;
    if (a.nextAirAt && b.nextAirAt) {
      return a.nextAirAt.localeCompare(b.nextAirAt);
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  });
  if (orderedWatching.length > 0) {
    await expect(page.locator('.p5 .program h3').first()).toHaveText(
      orderedWatching[0]?.title ?? '',
    );
  }
  const hasAiring = watching.some((item) => item.nextAirAt);
  await expect(page.locator('.p5 .schedule')).toHaveCount(hasAiring ? 1 : 0);

  // P6 工具：抽屉来自 D1 启用项（后台 CRUD 会并行增删，不绑定瞬时条数）
  const drawers = page.locator('.p6 .drawers .drawer:not(.drawer--more)');
  const drawerCount = await drawers.count();
  expect(drawerCount).toBeGreaterThan(0);
  expect(drawerCount).toBeLessThanOrEqual(8);
  await expect(drawers.locator('.dn').first()).not.toBeEmpty();
});
