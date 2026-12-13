import { expect, test } from '@playwright/test';

test.describe('浮动底栏', () => {
  test('内页左格是版权与技术支持，中格备案号，右格 RSS 与邮箱', async ({
    page,
    request,
  }) => {
    const res = await request.get('/api/v1/site');
    expect(res.status()).toBe(200);
    const { settings } = (await res.json()) as {
      settings: { author: string };
    };

    await page.goto('/articles');
    const bar = page.locator('.sitebar');
    await expect(bar).toBeVisible();

    // 顶栏和底栏都浮在内容之上
    expect(await bar.evaluate((el) => getComputedStyle(el).position)).toBe(
      'fixed',
    );

    // 页脚文字来自后台设置，不在测试里写死
    await expect(bar.locator('.sb-copy')).toContainText(settings.author);
    await expect(bar.locator('.sb-tech')).not.toBeEmpty();
    await expect(bar.locator('.sb-icp')).toContainText(/ICP|备案/);
    await expect(bar.locator('.sb-right a')).toHaveCount(3);
    await expect(bar.locator('.sb-right .sb-sitemap')).toHaveAttribute(
      'href',
      '/sitemap.xml',
    );
  });
});

test.describe('文章展示', () => {
  test('显示分类，首字不再放大', async ({ page, request }) => {
    await page.goto('/articles/cloudflare-workers-blog');
    await expect(page.locator('.art-kicker .sticker').first()).toHaveText(
      '技术',
    );
    await expect(page.locator('.byline .tag')).toHaveText('技术');

    const css = await (await request.get('/css/pages/article.css')).text();
    expect(css).not.toContain('::first-letter');
  });
});

test.describe('站点配置与订阅', () => {
  test('/rss.xml 输出可解析的订阅源', async ({ request }) => {
    const res = await request.get('/rss.xml');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('application/rss+xml');
    const text = await res.text();
    expect(text).toContain('<rss version="2.0"');
    expect(text).toContain('<item>');
  });

  test('/api/v1/site 暴露主题色与页脚配置', async ({ request }) => {
    const res = await request.get('/api/v1/site');
    expect(res.status()).toBe(200);
    const body = (await res.json()) as {
      settings: { themeColor: string; footerRss: string };
    };
    expect(body.settings.themeColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(body.settings.footerRss).toBeTruthy();
  });

  test('站点名与作者统一来自设置：品牌、封面年份、署名、展柜标签', async ({
    page,
    request,
  }) => {
    const siteRes = await request.get('/api/v1/site');
    expect(siteRes.status()).toBe(200);
    const { settings } = (await siteRes.json()) as {
      settings: { name: string; author: string };
    };
    const brand = settings.name.toUpperCase();

    // 首页：封面年份标签 + 关于纸卡 aria-label
    await page.goto('/');
    await expect(page.locator('.cover-year')).toContainText(brand);
    await expect(page.locator('.about-card')).toHaveAttribute(
      'aria-label',
      `关于 ${settings.name}（README）`,
    );

    // 内页顶栏品牌、文章作者署名
    await page.goto('/articles');
    await expect(page.locator('.topbar .brand b')).toHaveText(brand);
    const postsRes = await request.get('/api/v1/posts?limit=1');
    expect(postsRes.status()).toBe(200);
    const posts = (await postsRes.json()) as { items: { slug: string }[] };
    expect(posts.items.length).toBeGreaterThan(0);
    await page.goto(`/articles/${posts.items[0].slug}`);
    await expect(page.locator('.byline .who')).toHaveText(settings.author);

    // 展柜灯箱底部标签
    await page.goto('/gallery');
    const first = page
      .locator('.gal-grid .ex')
      .filter({ has: page.locator('img') })
      .first();
    await expect(first).toHaveCount(1);
    await first.locator('.ex-open').click();
    await expect(page.locator('.lb .cap')).toContainText(`${brand} COLLECTION`);

    // 后台品牌同样取站点设置
    await page.goto('/admin');
    await expect(page.locator('.s-brand b')).toHaveText(brand);
  });

  test('head-title 与 head-description 来自站点设置', async ({
    page,
    request,
  }) => {
    const res = await request.get('/api/v1/site');
    expect(res.status()).toBe(200);
    const { settings } = (await res.json()) as {
      settings: {
        name: string;
        subtitle: string;
        description: string;
      };
    };
    const expectedTitle = [settings.name, settings.subtitle]
      .filter(Boolean)
      .join(' ');

    await page.goto('/articles');
    await expect(page).toHaveTitle(`文章 · ${expectedTitle}`);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      settings.description,
    );

    // 首页也是同一套规则
    await page.goto('/');
    await expect(page).toHaveTitle(`首页 · ${expectedTitle}`);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      settings.description,
    );
  });
});

test.describe('视觉清理', () => {
  test('三态主题：系统 → 深色 → 浅色 → 系统，并实时跟随系统变化', async ({
    page,
  }) => {
    await page.goto('/');
    const meta = page.locator('meta[name="color-scheme"]');
    const btn = page.locator('.theme-btn');
    const stored = () =>
      page.evaluate(() => localStorage.getItem('myon-theme'));

    // 默认：跟随系统（Playwright 默认浅色），不写偏好
    await expect(meta).toHaveAttribute('content', 'light dark');
    await expect(btn.locator('.tb-label')).toHaveText('系统');
    expect(await stored()).toBeNull();

    // 第一次点击：显式深色
    await btn.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(meta).toHaveAttribute('content', 'dark');
    await expect(btn.locator('.tb-label')).toHaveText('深色');
    expect(await stored()).toBe('dark');

    // 第二次：显式浅色
    await btn.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(meta).toHaveAttribute('content', 'light');
    await expect(btn.locator('.tb-label')).toHaveText('浅色');
    expect(await stored()).toBe('light');

    // 第三次：回到跟随系统
    await btn.click();
    await expect(meta).toHaveAttribute('content', 'light dark');
    await expect(btn.locator('.tb-label')).toHaveText('系统');
    expect(await stored()).toBeNull();

    // 跟随系统时，系统配色变化会实时生效
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    // 刷新后仍是跟随系统
    await page.reload();
    expect(await stored()).toBeNull();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('深色模式投影使用纸白色', async ({ page }) => {
    await page.goto('/articles?theme=dark');
    const shadow = await page
      .locator('.filterbar')
      .evaluate((el) => getComputedStyle(el).boxShadow);
    expect(shadow).not.toContain('rgba(0, 0, 0');
    expect(shadow).not.toContain('rgb(0, 0, 0)');
    expect(shadow).toContain('rgb(241, 234, 230)');
  });
});

test.describe('性能与 SEO 优化', () => {
  test('/robots.txt 与 /sitemap.xml 输出有效规则与公开路由', async ({
    request,
  }) => {
    const robotsRes = await request.get('/robots.txt');
    expect(robotsRes.status()).toBe(200);
    expect(robotsRes.headers()['content-type']).toContain('text/plain');
    const robots = await robotsRes.text();
    expect(robots).toContain('Disallow: /admin');
    expect(robots).toContain('Disallow: /api/');
    expect(robots).toContain('Sitemap:');
    expect(robots).toContain('/sitemap.xml');

    const sitemapRes = await request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    expect(sitemapRes.headers()['content-type']).toContain('application/xml');
    const sitemap = await sitemapRes.text();
    expect(sitemap).toContain('<urlset');
    expect(sitemap).toContain('/articles</loc>');
    expect(sitemap).toContain('/articles/cloudflare-workers-blog</loc>');
    expect(sitemap).toContain('/tools/lc-calculator</loc>');
    expect(sitemap).not.toContain('/admin');
  });

  test('首页、文章详情与后台具备 canonical / OG / JSON-LD / noindex 与 LCP 优先级优化', async ({
    page,
  }) => {
    // 首页：canonical、OG、WebSite JSON-LD、LCP 封面 preload + fetchpriority=high、静态资源哈希化、隐藏面板延迟渲染
    await page.goto('/?p=0');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      /\/$/,
    );
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute(
      'content',
      'website',
    );
    const homeLd = JSON.parse(
      (await page
        .locator('script[type="application/ld+json"]')
        .textContent()) ?? '{}',
    ) as { '@type'?: string };
    expect(homeLd['@type']).toBe('WebSite');
    // P0：静态 CSS / JS 引用带构建期 8 位内容哈希
    await expect(
      page.locator('link[rel="stylesheet"][href^="/css/v2.css"]'),
    ).toHaveAttribute('href', /^\/css\/v2\.css\?v=[0-9a-f]{8}$/);
    await expect(page.locator('script[src^="/js/site.js"]')).toHaveAttribute(
      'src',
      /^\/js\/site\.js\?v=[0-9a-f]{8}$/,
    );
    // P1：首页预加载 LCP 封面图（不再用 261 KiB 字体抢占首屏带宽），非激活面板走 content-visibility: hidden
    await expect(
      page.locator('link[rel="preload"][as="image"][fetchpriority="high"]'),
    ).toHaveCount(1);
    await expect(page.locator('link[rel="preload"][as="font"]')).toHaveCount(0);
    await expect(page.locator('.p1 .frame img')).toHaveAttribute(
      'fetchpriority',
      'high',
    );
    await expect(page.locator('.p2 .side .frame img').first()).toHaveAttribute(
      'loading',
      'lazy',
    );
    await expect(page.locator('.p2 .side .frame img').first()).toHaveAttribute(
      'fetchpriority',
      'low',
    );
    expect(
      await page
        .locator('.p2')
        .evaluate((el) => getComputedStyle(el).contentVisibility),
    ).toBe('hidden');
    await page.locator('.pager button[data-go="1"]').click();
    expect(
      await page
        .locator('.p2')
        .evaluate((el) => getComputedStyle(el).contentVisibility),
    ).toBe('visible');

    // 文章列表页不加载无关的 katex / markdown-extras / combo 资源
    await page.goto('/articles');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      /\/articles$/,
    );
    await expect(page.locator('link[href*="markdown-extras.css"]')).toHaveCount(
      0,
    );
    await expect(page.locator('link[href*="combo.css"]')).toHaveCount(0);
    await expect(page.locator('script[src*="combo.js"]')).toHaveCount(0);
    await expect(page.locator('link[href*="katex"]')).toHaveCount(0);

    // 文章详情：BlogPosting JSON-LD、article OG 与独立摘要 description
    await page.goto('/articles/cloudflare-workers-blog');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      /\/articles\/cloudflare-workers-blog$/,
    );
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute(
      'content',
      'article',
    );
    const articleLd = JSON.parse(
      (await page
        .locator('script[type="application/ld+json"]')
        .textContent()) ?? '{}',
    ) as { '@type'?: string; headline?: string };
    expect(articleLd['@type']).toBe('BlogPosting');
    expect(articleLd.headline).toBeTruthy();
    await expect(page.locator('link[href*="markdown-extras.css"]')).toHaveCount(
      1,
    );

    // 404 文章页禁止索引且不输出 canonical
    await page.goto('/articles/no-such-article-seo-check');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex',
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);

    // 后台禁止搜索引擎索引
    await page.goto('/admin');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, nofollow',
    );
  });

  test('追番页封面统一带 w=240 且首屏优先加载', async ({ page }) => {
    // 本地环境直连 lain.bgm.tv 往往不可达，这里拦截代理接口返回 1x1 占位图以稳定校验属性与请求参数
    const pixel = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
      'base64',
    );
    const requestedCoverUrls: string[] = [];
    await page.route('**/api/v1/bangumi/cover*', async (route) => {
      requestedCoverUrls.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: pixel,
      });
    });

    await page.goto('/bangumi');
    const covers = page.locator('.record-cover img[data-cover]');
    const count = await covers.count();
    expect(count).toBeGreaterThan(0);

    const first = covers.first();
    await expect(first).toHaveAttribute('width', '104');
    await expect(first).toHaveAttribute('height', '142');
    await expect(first).toHaveAttribute('loading', 'eager');
    await expect(first).toHaveAttribute('fetchpriority', 'high');
    await expect(first).toHaveAttribute('decoding', 'async');
    const firstSrc = (await first.getAttribute('src')) ?? '';
    if (firstSrc.includes('/api/v1/bangumi/cover')) {
      expect(firstSrc).toContain('w=240');
    }

    if (count > 6) {
      await expect(covers.nth(6)).toHaveAttribute('loading', 'lazy');
    }
    for (const url of requestedCoverUrls) {
      expect(url).toContain('w=240');
    }

    await page.goto('/bangumi?type=anime');
    const animeCovers = page.locator('.record-cover img[data-cover]');
    if ((await animeCovers.count()) > 0) {
      await expect(animeCovers.first()).toHaveAttribute('loading', 'eager');
      await expect(animeCovers.first()).toHaveAttribute(
        'fetchpriority',
        'high',
      );
    }
  });
});
