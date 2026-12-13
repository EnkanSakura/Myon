import { expect, type Page, test } from '@playwright/test';

const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? 'dev-admin-token';

const PUBLIC_ROUTES = [
  '/',
  '/articles',
  '/articles/cloudflare-workers-blog',
  '/moments',
  '/gallery',
  '/bangumi',
  '/tools',
  '/tools/lc-calculator',
];

const ADMIN_ROUTES = [
  '/admin',
  '/admin/articles',
  '/admin/moments',
  '/admin/gallery',
  '/admin/bangumi',
  '/admin/media',
  '/admin/tools',
  '/admin/settings',
  '/admin/about',
];

/** 按各后台页的真实就绪信号等待异步数据渲染，避免每个路由空等 500ms networkidle。 */
async function waitForAdminRouteReady(page: Page, route: string) {
  switch (route) {
    case '/admin':
      await expect(page.locator('#maintSwitch')).toBeVisible();
      await expect(page.locator('#chart')).toHaveAttribute(
        'aria-busy',
        'false',
      );
      break;
    case '/admin/articles':
    case '/admin/tools':
      await expect(page.locator('#listState')).toBeHidden();
      break;
    case '/admin/moments':
      await expect(
        page.locator('#noteList .note-r, #emptyNotes:not([hidden])').first(),
      ).toBeVisible();
      break;
    case '/admin/gallery':
      await expect(page.locator('#galGrid')).toHaveAttribute(
        'aria-busy',
        'false',
      );
      break;
    case '/admin/bangumi':
      await expect(page.locator('#watchList')).toHaveAttribute(
        'aria-busy',
        'false',
      );
      break;
    case '/admin/media':
      await expect(page.locator('#mediaGrid')).toHaveAttribute(
        'aria-busy',
        'false',
      );
      break;
    case '/admin/settings':
    case '/admin/about':
      await expect(page.locator('#saveBtn')).toBeEnabled();
      break;
  }
}

test.describe('移动端与竖屏自适应', () => {
  test('桌面竖屏（1080×1920）首页单列无裁切并支持横向翻页', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1080, height: 1920 });
    await page.goto('/?p=0');

    const metrics = await page.evaluate(() => {
      const topbar = document.querySelector('.topbar')?.getBoundingClientRect();
      const copy = document.querySelector('.p1 .copy')?.getBoundingClientRect();
      const frame = document
        .querySelector('.p1 .frame-wrap')
        ?.getBoundingClientRect();
      const panel = document.querySelector('.panel.is-active');
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        topbarBottom: topbar?.bottom ?? 0,
        copyTop: copy?.top ?? 0,
        copyBottom: copy?.bottom ?? 0,
        frameTop: frame?.top ?? 0,
        transition: panel ? getComputedStyle(panel).transitionProperty : '',
      };
    });

    expect(metrics.overflow).toBe(false);
    expect(metrics.copyTop).toBeGreaterThanOrEqual(metrics.topbarBottom - 1);
    expect(metrics.frameTop).toBeGreaterThanOrEqual(metrics.copyBottom - 4);
    expect(metrics.transition).toContain('transform');

    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#pageSticker')).toContainText('PAGE 02');

    await page.waitForTimeout(500);
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#pageSticker')).toContainText('PAGE 01');
  });

  test('手机竖屏（390×844）首页面板顶部不被裁切且支持左右滑动翻页', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    try {
      const page = await context.newPage();
      await page.goto('/?p=0');

      const layout = await page.evaluate(() => {
        const topbar = document
          .querySelector('.topbar')
          ?.getBoundingClientRect();
        const kicker = document
          .querySelector('.p1 .kicker')
          ?.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth > window.innerWidth,
          topbarBottom: topbar?.bottom ?? 0,
          kickerTop: kicker?.top ?? 0,
        };
      });
      expect(layout.overflow).toBe(false);
      expect(layout.kickerTop).toBeGreaterThanOrEqual(layout.topbarBottom - 2);

      // 纵向滑动不误翻页，横向左滑翻到第 2 页，右滑返回第 1 页
      await page.evaluate(() => {
        const swipe = (x1: number, y1: number, x2: number, y2: number) => {
          const target =
            document.querySelector('.panel.is-active') ?? document.body;
          const start = new Touch({
            identifier: 1,
            target,
            clientX: x1,
            clientY: y1,
          });
          const end = new Touch({
            identifier: 1,
            target,
            clientX: x2,
            clientY: y2,
          });
          window.dispatchEvent(
            new TouchEvent('touchstart', {
              touches: [start],
              changedTouches: [start],
            }),
          );
          window.dispatchEvent(
            new TouchEvent('touchend', {
              touches: [],
              changedTouches: [end],
            }),
          );
        };
        swipe(200, 500, 200, 320);
      });
      await expect(page.locator('#pageSticker')).toContainText('PAGE 01');

      await page.evaluate(() => {
        const target =
          document.querySelector('.panel.is-active') ?? document.body;
        const start = new Touch({
          identifier: 2,
          target,
          clientX: 320,
          clientY: 420,
        });
        const end = new Touch({
          identifier: 2,
          target,
          clientX: 120,
          clientY: 430,
        });
        window.dispatchEvent(
          new TouchEvent('touchstart', {
            touches: [start],
            changedTouches: [start],
          }),
        );
        window.dispatchEvent(
          new TouchEvent('touchend', {
            touches: [],
            changedTouches: [end],
          }),
        );
      });
      await expect(page.locator('#pageSticker')).toContainText('PAGE 02');

      await page.waitForTimeout(500);
      await page.evaluate(() => {
        const target =
          document.querySelector('.panel.is-active') ?? document.body;
        const start = new Touch({
          identifier: 3,
          target,
          clientX: 100,
          clientY: 420,
        });
        const end = new Touch({
          identifier: 3,
          target,
          clientX: 300,
          clientY: 430,
        });
        window.dispatchEvent(
          new TouchEvent('touchstart', {
            touches: [start],
            changedTouches: [start],
          }),
        );
        window.dispatchEvent(
          new TouchEvent('touchend', {
            touches: [],
            changedTouches: [end],
          }),
        );
      });
      await expect(page.locator('#pageSticker')).toContainText('PAGE 01');
    } finally {
      await context.close();
    }
  });

  // 按视口 × 前/后台拆成 4 个并行用例，保留全部 17 路由 × 2 视口组合，并用真实就绪信号替代 networkidle。
  for (const preset of [
    { name: '手机 390×844', width: 390, height: 844, isMobile: true },
    { name: '平板竖屏 820×1180', width: 820, height: 1180, isMobile: false },
  ]) {
    test(`${preset.name}下全站前台页面无横向溢出`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: preset.width, height: preset.height },
        hasTouch: true,
        isMobile: preset.isMobile,
      });
      try {
        const page = await context.newPage();
        for (const route of PUBLIC_ROUTES) {
          await page.goto(route);
          const { scrollWidth, innerWidth } = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }));
          expect(
            scrollWidth,
            `${preset.name} ${route} scrollWidth=${scrollWidth} > ${innerWidth}`,
          ).toBeLessThanOrEqual(innerWidth);
        }
      } finally {
        await context.close();
      }
    });

    test(`${preset.name}下全站后台页面无横向溢出`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: preset.width, height: preset.height },
        hasTouch: true,
        isMobile: preset.isMobile,
      });
      try {
        await context.addInitScript((token) => {
          localStorage.setItem('myon-admin-token', token);
        }, ADMIN_TOKEN);
        const page = await context.newPage();
        for (const route of ADMIN_ROUTES) {
          await page.goto(route);
          await waitForAdminRouteReady(page, route);
          const { scrollWidth, innerWidth } = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }));
          expect(
            scrollWidth,
            `${preset.name} ${route} scrollWidth=${scrollWidth} > ${innerWidth}`,
          ).toBeLessThanOrEqual(innerWidth);
        }
      } finally {
        await context.close();
      }
    });
  }

  // gallery.css 竖屏断点为 (max-width:1100px)/(orientation:portrait)；820×1180 与 1080×1920 命中同一套规则且横向更紧。
  test('展柜灯箱在竖屏（820×1180）下采用上下堆叠且不超出视口', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.goto('/gallery');
    const firstOpen = page.locator('.gal-grid .ex .ex-open').first();
    await expect(firstOpen).toBeVisible();
    await firstOpen.click();

    const lb = page.locator('#lb');
    await expect(lb).toHaveAttribute('open', '');
    // 等待弹窗开场 rotate(-1deg) -> none 动画落定后度量上下盒模型坐标
    await expect
      .poll(async () => {
        const boxes = await page.evaluate(() => {
          const dlg = document.getElementById('lb')?.getBoundingClientRect();
          const inner = document.querySelector('#lb .lb-inner');
          const fig = document
            .querySelector('#lb .lb-fig')
            ?.getBoundingClientRect();
          const side = document
            .querySelector('#lb .lb-side')
            ?.getBoundingClientRect();
          const cols = inner
            ? getComputedStyle(inner).gridTemplateColumns.trim().split(/\s+/)
                .length
            : 0;
          return {
            cols,
            dlgWidth: dlg?.width ?? 0,
            viewportWidth: window.innerWidth,
            overlap: (fig?.bottom ?? 0) - (side?.top ?? 0),
          };
        });
        return (
          boxes.cols === 1 &&
          boxes.dlgWidth <= boxes.viewportWidth &&
          boxes.overlap <= 1
        );
      })
      .toBe(true);
  });

  test('后台手机触控端：文章/工具表格卡片化免横滚，媒体卡操作常驻可见', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    try {
      await context.addInitScript((token) => {
        localStorage.setItem('myon-admin-token', token);
      }, ADMIN_TOKEN);
      const page = await context.newPage();

      // 文章表卡片化：操作按钮在首屏宽度内可见
      await page.goto('/admin/articles');
      const postOp = page.locator('#rows .op').first();
      await expect(postOp).toBeVisible();
      const postOpBox = await postOp.boundingBox();
      expect((postOpBox?.x ?? 0) + (postOpBox?.width ?? 0)).toBeLessThanOrEqual(
        390,
      );

      // 工具表卡片化：开关在首屏宽度内可见
      await page.goto('/admin/tools');
      const toolSwitch = page.locator('#rows .switch').first();
      await expect(toolSwitch).toBeVisible();
      const swBox = await toolSwitch.boundingBox();
      expect((swBox?.x ?? 0) + (swBox?.width ?? 0)).toBeLessThanOrEqual(390);

      // 触控端媒体卡：操作条不用 hover 直接可见且可点击（原 #grid 错选且 if(count>0) 导致静默跳过）
      await page.goto('/admin/media');
      await expect(page.locator('#mediaGrid')).toHaveAttribute(
        'aria-busy',
        'false',
      );
      const mediaAct = page.locator('#mediaGrid .mcard .mo').first();
      await expect(mediaAct).toBeVisible();
      const opacity = await page
        .locator('#mediaGrid .mcard .mover')
        .first()
        .evaluate((el) => getComputedStyle(el).opacity);
      expect(opacity).toBe('1');
    } finally {
      await context.close();
    }
  });

  test('竖屏与窄屏：顶栏单行并由靠右三横线按钮展开含后台入口的二级菜单，页脚单行排列', async ({
    page,
  }) => {
    // v2.css 仅区分 ≤760px（手机）与 (max-width:1100px)/(orientation:portrait)（820×1180 与 1080×1920 规则相同且前者更窄）
    for (const preset of [
      {
        name: '手机竖屏 390×844',
        width: 390,
        height: 844,
        topMax: 62,
        barMax: 52,
      },
      {
        name: '平板竖屏 820×1180',
        width: 820,
        height: 1180,
        topMax: 74,
        barMax: 60,
      },
    ]) {
      await page.setViewportSize({
        width: preset.width,
        height: preset.height,
      });
      for (const route of ['/', '/articles']) {
        await page.goto(route);

        const topbar = await page.evaluate(() => {
          const bar = document
            .querySelector('.topbar')
            ?.getBoundingClientRect();
          const brand = document
            .querySelector('.topbar .brand')
            ?.getBoundingClientRect();
          const sticker = document
            .querySelector('.topbar .page-sticker')
            ?.getBoundingClientRect();
          const themeBtn = document
            .querySelector('.topbar .theme-btn')
            ?.getBoundingClientRect();
          const toggle = document
            .querySelector('.topbar .nav-toggle')
            ?.getBoundingClientRect();
          const topmeta = document.querySelector('.topbar .topmeta');
          const topmetaDisplay = topmeta
            ? getComputedStyle(topmeta).display
            : '';
          const centerY = (r?: DOMRect) => (r ? r.top + r.height / 2 : 0);
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            barHeight: bar?.height ?? 0,
            topmetaDisplay,
            brandCenter: centerY(brand),
            stickerCenter: centerY(sticker),
            themeCenter: centerY(themeBtn),
            toggleCenter: centerY(toggle),
            themeRight: themeBtn?.right ?? 0,
            toggleLeft: toggle?.left ?? 0,
            toggleRight: toggle?.right ?? 0,
          };
        });

        expect(
          topbar.scrollWidth,
          `${preset.name} ${route}`,
        ).toBeLessThanOrEqual(topbar.innerWidth);
        expect(topbar.barHeight, `${preset.name} ${route}`).toBeLessThanOrEqual(
          preset.topMax,
        );
        expect(topbar.topmetaDisplay).toBe('none');
        expect(
          Math.abs(topbar.brandCenter - topbar.toggleCenter),
        ).toBeLessThanOrEqual(6);
        expect(
          Math.abs(topbar.stickerCenter - topbar.toggleCenter),
        ).toBeLessThanOrEqual(6);
        expect(
          Math.abs(topbar.themeCenter - topbar.toggleCenter),
        ).toBeLessThanOrEqual(6);
        // 三横线按钮靠右对齐且位于主题按钮右侧
        expect(topbar.toggleLeft).toBeGreaterThanOrEqual(topbar.themeRight - 1);
        expect(topbar.toggleRight).toBeLessThanOrEqual(preset.width);

        const toggleBtn = page.locator('.topbar .nav-toggle');
        const navMenu = page.locator('#siteNavMenu');
        await expect(toggleBtn).toBeVisible();
        await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
        await expect(navMenu).not.toBeVisible();

        // 点击三横线按钮展开二级菜单：包含 5 个主导航和后台入口
        await toggleBtn.click();
        await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
        await expect(navMenu).toBeVisible();
        await expect(navMenu.locator('a[href="/articles"]')).toBeVisible();
        await expect(navMenu.locator('a[href="/moments"]')).toBeVisible();
        await expect(navMenu.locator('a[href="/gallery"]')).toBeVisible();
        await expect(navMenu.locator('a[href="/bangumi"]')).toBeVisible();
        await expect(navMenu.locator('a[href="/tools"]')).toBeVisible();
        await expect(navMenu.locator('a[href="/admin"]')).toBeVisible();
        if (route === '/articles') {
          await expect(navMenu.locator('a[href="/articles"]')).toHaveAttribute(
            'aria-current',
            'page',
          );
        }

        const menuBox = await navMenu.boundingBox();
        expect(menuBox).not.toBeNull();
        expect((menuBox?.x ?? 0) + (menuBox?.width ?? 0)).toBeLessThanOrEqual(
          preset.width,
        );

        await page.keyboard.press('Escape');
        await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
        await expect(navMenu).not.toBeVisible();

        // 页脚同一水平行排列不折行；竖屏首页隐藏左侧页码器
        if (route === '/') {
          await expect(page.locator('.sitebar .pager')).not.toBeVisible();
        }
        const footer = await page.evaluate(() => {
          const bar = document
            .querySelector('.sitebar')
            ?.getBoundingClientRect();
          const slots = ['.sb-left', '.sb-mid', '.sb-right']
            .map((sel) => {
              const el = document.querySelector(`.sitebar ${sel}`);
              if (!el) return null;
              const r = el.getBoundingClientRect();
              return { sel, top: r.top, height: r.height, right: r.right };
            })
            .filter((x): x is NonNullable<typeof x> => !!x && x.height > 0);
          return {
            barHeight: bar?.height ?? 0,
            slots,
          };
        });

        expect(
          footer.barHeight,
          `${preset.name} ${route} footer`,
        ).toBeLessThanOrEqual(preset.barMax);
        expect(footer.slots.length).toBeGreaterThanOrEqual(2);
        const slotCenters = footer.slots.map((s) => s.top + s.height / 2);
        const minC = Math.min(...slotCenters);
        const maxC = Math.max(...slotCenters);
        expect(
          maxC - minC,
          `${preset.name} ${route} footer slots wrapped`,
        ).toBeLessThanOrEqual(6);
        for (const s of footer.slots) {
          expect(s.right).toBeLessThanOrEqual(preset.width + 1);
        }
      }
    }

    // 桌面横屏回归：隐藏三横线按钮，保持横向导航、.topmeta 与首页 7 格页码器
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await expect(page.locator('.sitebar .pager')).toBeVisible();
    await expect(page.locator('.sitebar .pager button')).toHaveCount(7);
    await page.goto('/articles');
    await expect(page.locator('.topbar .nav-toggle')).not.toBeVisible();
    await expect(
      page.locator('#siteNavMenu a[href="/articles"]'),
    ).toBeVisible();
    await expect(
      page.locator('#siteNavMenu a[href="/admin"]'),
    ).not.toBeVisible();
    await expect(
      page.locator('.topbar .topmeta a[href="/admin"]'),
    ).toBeVisible();
  });

  test('竖屏下首页图片大小与元素覆盖关系和横屏保持一致且不越界', async ({
    page,
  }) => {
    // home.css 仅区分 ≤760px 与 (max-width:1100px)/(orientation:portrait)；820×1180 与 1080×1920 规则与尺寸上限完全一致且前者更易越界
    for (const preset of [
      {
        name: '手机竖屏 390×844',
        width: 390,
        height: 844,
        p1MaxWidth: 350,
        p4MaxWidth: 350,
        p4MaxHeight: 900,
      },
      {
        name: '平板竖屏 820×1180',
        width: 820,
        height: 1180,
        p1MaxWidth: 525,
        p4MaxWidth: 700,
        p4MaxHeight: 520,
      },
    ]) {
      await page.setViewportSize({
        width: preset.width,
        height: preset.height,
      });

      // P1 封面：4/5 图框 + 绝对定位重叠的 README 纸卡与角标贴纸
      await page.goto('/?p=0');
      await expect
        .poll(async () => {
          return page.evaluate(() => {
            const frame = document
              .querySelector('.p1 .frame')
              ?.getBoundingClientRect();
            const card = document
              .querySelector('.p1 .about-card')
              ?.getBoundingClientRect();
            const sticker = document
              .querySelector('.p1 .frame-wrap .sticker')
              ?.getBoundingClientRect();
            const meta = document
              .querySelector('.p1 .frame-wrap .meta-strip')
              ?.getBoundingClientRect();
            const cardEl = document.querySelector('.p1 .about-card');
            const frameEl = document.querySelector('.p1 .frame');
            if (!frame || !card || !sticker || !meta || !cardEl || !frameEl) {
              return null;
            }
            const cardStyle = getComputedStyle(cardEl);
            const frameStyle = getComputedStyle(frameEl);
            const aspect = frame.height / frame.width;
            const cardOverlapsFrame =
              card.right > frame.left + 8 &&
              card.left < frame.right &&
              card.top < frame.bottom - 8;
            const stickerNearTopRight =
              sticker.right > frame.right - 30 &&
              sticker.top < frame.top + 30 &&
              sticker.bottom > frame.top - 10;
            const metaOverlapsLeft =
              meta.left < frame.left + 12 &&
              meta.right > frame.left + 4 &&
              meta.top >= frame.top &&
              meta.top <= frame.bottom;
            return {
              overflow:
                document.documentElement.scrollWidth > window.innerWidth,
              frameWidth: frame.width,
              aspectOk: aspect >= 1.15 && aspect <= 1.35,
              noInternalScroll:
                cardStyle.overflowY === 'visible' &&
                cardEl.scrollHeight <= cardEl.clientHeight + 2,
              cardZ: Number(cardStyle.zIndex || 0),
              frameZ: Number(frameStyle.zIndex || 0) || 1,
              cardOverlapsFrame,
              cardInViewport:
                card.left >= -1 && card.right <= window.innerWidth + 2,
              stickerNearTopRight,
              stickerInViewport: sticker.right <= window.innerWidth + 2,
              metaOverlapsLeft,
              metaInViewport: meta.left >= -1,
            };
          });
        })
        .toMatchObject({
          overflow: false,
          aspectOk: true,
          noInternalScroll: true,
          cardOverlapsFrame: true,
          cardInViewport: true,
          stickerNearTopRight: true,
          stickerInViewport: true,
          metaOverlapsLeft: true,
          metaInViewport: true,
        });

      const p1Sizes = await page.evaluate(() => {
        const frame = document
          .querySelector('.p1 .frame')
          ?.getBoundingClientRect();
        const card = document.querySelector('.p1 .about-card');
        return {
          frameWidth: frame?.width ?? 0,
          cardZ: card ? Number(getComputedStyle(card).zIndex || 0) : 0,
        };
      });
      expect(p1Sizes.frameWidth, `${preset.name} P1 width`).toBeLessThanOrEqual(
        preset.p1MaxWidth,
      );
      expect(
        p1Sizes.cardZ,
        `${preset.name} P1 card z-index`,
      ).toBeGreaterThanOrEqual(7);

      // P2 文章：显示右侧双图装饰，并保留 FIGURE B 压在 FIGURE A 右下角
      await page.goto('/?p=1');
      await expect(page.locator('.p2 .side .frame').first()).toBeVisible();
      await expect(page.locator('.p2 .side .frame.two')).toBeVisible();
      await expect
        .poll(async () => {
          return page.evaluate(() => {
            const first = document
              .querySelector('.p2 .side .frame:not(.two)')
              ?.getBoundingClientRect();
            const two = document
              .querySelector('.p2 .side .frame.two')
              ?.getBoundingClientRect();
            if (!first || !two) return null;
            return {
              overflow:
                document.documentElement.scrollWidth > window.innerWidth,
              overlaps:
                two.left < first.right - 8 &&
                two.top < first.bottom - 8 &&
                two.right >= first.right - 2,
              twoInViewport: two.right <= window.innerWidth + 2,
            };
          });
        })
        .toEqual({
          overflow: false,
          overlaps: true,
          twoInViewport: true,
        });

      // P4 展柜：拼贴尺寸受控且贴纸 s1 / s2 压角不溢出视口
      await page.goto('/?p=3');
      await expect(page.locator('.p4 .collage')).toBeVisible();
      await expect
        .poll(async () => {
          return page.evaluate(() => {
            const col = document
              .querySelector('.p4 .collage')
              ?.getBoundingClientRect();
            const s1 = document
              .querySelector('.p4 .collage .s1')
              ?.getBoundingClientRect();
            const s2 = document
              .querySelector('.p4 .collage .s2')
              ?.getBoundingClientRect();
            if (!col || !s1 || !s2) return null;
            return {
              overflow:
                document.documentElement.scrollWidth > window.innerWidth,
              width: col.width,
              height: col.height,
              s1InViewport:
                s1.left >= -1 &&
                s1.right <= window.innerWidth + 2 &&
                s1.right > col.left,
              s2InViewport:
                s2.left >= -1 &&
                s2.right <= window.innerWidth + 2 &&
                s2.left < col.right,
            };
          });
        })
        .toMatchObject({
          overflow: false,
          s1InViewport: true,
          s2InViewport: true,
        });

      const p4Box = await page
        .locator('.p4 .collage')
        .evaluate((el) => el.getBoundingClientRect());
      expect(p4Box.width, `${preset.name} P4 width`).toBeLessThanOrEqual(
        preset.p4MaxWidth,
      );
      expect(p4Box.height, `${preset.name} P4 height`).toBeLessThanOrEqual(
        preset.p4MaxHeight,
      );
    }
  });
});
