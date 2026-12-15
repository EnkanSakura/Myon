import { expect, type Page, test } from '@playwright/test';

const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? 'dev-admin-token';

/**
 * 后台路由与共享组件的回归守卫（见 design-spec.md §9.1）：
 * 开关 .switch / 空状态 .empty / 分页 .pager / 提示条 .notice / 筛选栏 .filterbar
 * 在 admin.css 里各只有一套实现，页面与脚本不得再出现旧的逐页类名。
 *
 * 将九个后台页的未登录结构断言收敛为单次访问（按 3 组并行），
 * 避免同一组页面在多个用例里重复 goto 30+ 次。
 */
interface AdminRouteSpec {
  path: string;
  heading: string;
  singleSection?: boolean;
  filterbar?: boolean;
  notice?: boolean;
  pager?: boolean;
}

const ADMIN_ROUTE_GROUPS: Array<{ name: string; routes: AdminRouteSpec[] }> = [
  {
    name: '总览 / 文章 / 动态',
    routes: [
      { path: '/admin', heading: '总览', singleSection: true },
      {
        path: '/admin/articles',
        heading: '文章',
        filterbar: true,
        notice: true,
        pager: true,
      },
      {
        path: '/admin/moments',
        heading: '动态',
        singleSection: true,
        filterbar: true,
        notice: true,
        pager: true,
      },
    ],
  },
  {
    name: '展柜 / 追番 / 媒体库',
    routes: [
      {
        path: '/admin/gallery',
        heading: '展柜',
        singleSection: true,
        filterbar: true,
        notice: true,
        pager: true,
      },
      {
        path: '/admin/bangumi',
        heading: '追番',
        singleSection: true,
        filterbar: true,
      },
      {
        path: '/admin/media',
        heading: '媒体库',
        filterbar: true,
        notice: true,
        pager: true,
      },
    ],
  },
  {
    name: '工具 / 设置 / 关于',
    routes: [
      { path: '/admin/tools', heading: '工具', singleSection: true },
      { path: '/admin/settings', heading: '设置', notice: true },
      { path: '/admin/about', heading: '关于' },
    ],
  },
];

// 旧类名清单：命中任意一个都说明又有人另造了一套。
// 注意 .list-state / .m-loading / .gal-loading 属于 loading 态，不在共享组件范围内。
const LEGACY_SELECTORS = [
  '.tsw',
  '.sw-track',
  '.sw-knob',
  '.sw',
  '.pager2',
  '.pg-info',
  '.pg-btns',
  '.pg-nums',
  '.pg-gap',
  '.pg-btn',
  '.list-banner',
  '.auth-banner',
  '.am-banner',
  '.set-banner',
  '.tbanner',
  '.tbl-empty',
  '.m-empty',
  '.gal-state',
  '.row-empty',
  '.empty-notes',
  // 筛选栏：统一之前的分页私有实现与令牌条
  '.bar',
  '.bar-note',
  '.tabs2',
  '.tab2',
  '.ftabs',
  '.ftab',
  '.cats',
  '.cat-btns',
  '.list-tools',
  '.list-search',
  '.gal-toolbar',
  '.gal-sort',
  '.tk-bar',
  '.tk-input',
  '.syncbar',
  // 旧的 .sec / .sec-h 区块头体系已删除；编号角标改用 .num-badge，这里把旧类名全部禁用
  '.sec',
  '.sec-h',
  '.sec-r',
  '.sec-en',
  '.sec-note',
  '.sec-num',
];

async function assertFilterbarContract(page: Page, route: string) {
  const filterbar = page.locator('.filterbar').first();
  await expect(filterbar, `${route} 缺 .filterbar`).toBeVisible();
  // chips 是可选项：动态页的分类筛选已改成原生 select，只有存在的页面才校验顺序
  const chips = filterbar.locator('.fb-chips');
  const hasChips = (await chips.count()) > 0;
  if (hasChips) {
    await expect(chips, `${route} 缺 chips`).toBeVisible();
  }
  await expect(filterbar.locator('.fb-count'), `${route} 缺计数`).toBeVisible();
  if (route === '/admin/bangumi') {
    await expect(
      filterbar.locator('.fb-clear'),
      `${route} 不应再保留清除按钮`,
    ).toHaveCount(0);
    await expect(
      filterbar.locator('.fb-search'),
      `${route} 缺搜索框`,
    ).toBeVisible();
  } else {
    await expect(
      filterbar.locator('.fb-clear'),
      `${route} 缺清除`,
    ).toBeVisible();
  }

  const order = await filterbar.evaluate((node) =>
    Array.from(node.children).map((child) => {
      const className =
        typeof child.className === 'string' ? child.className : '';
      if (className.includes('fb-chips')) return 'chips';
      if (className.includes('fb-toggle')) return 'toggle';
      if (className.includes('fb-search')) return 'search';
      if (className.includes('fb-sort')) return 'sort';
      if (className.includes('fb-count')) return 'count';
      if (className.includes('fb-clear')) return 'clear';
      return 'other';
    }),
  );
  const index = (name: string) => (order as string[]).indexOf(name);
  if (hasChips) {
    expect(index('chips'), `${route} chips 不在最前`).toBeLessThan(
      index('count'),
    );
  }
  if (route !== '/admin/bangumi') {
    expect(index('count'), `${route} 计数不在清除前`).toBeLessThan(
      index('clear'),
    );
  }
  for (const name of ['search', 'sort']) {
    if (index(name) >= 0) {
      if (hasChips) {
        expect(index(name), `${route} ${name} 顺序不对`).toBeGreaterThan(
          index('chips'),
        );
      }
      expect(index(name), `${route} ${name} 顺序不对`).toBeLessThan(
        index('count'),
      );
    }
  }

  if (route === '/admin/moments') {
    // 动态页分类筛选换成原生 select（由 combo.js 增强为 MyonCombo 外观），
    // 原生控件被隐藏，可见的是 #catSel-combo；不再有 chips。
    await expect(chips, '动态页不该再有分类 chips').toHaveCount(0);
    await expect(filterbar.locator('#catSel')).toHaveCount(1);
    await expect(filterbar.locator('#catSel-combo')).toBeVisible();
    expect(index('sort'), '动态页分类下拉不在计数之前').toBeGreaterThanOrEqual(
      0,
    );
    expect(index('sort'), '动态页分类下拉不在计数之前').toBeLessThan(
      index('count'),
    );
  }
}

test.describe('后台共享组件', () => {
  for (const group of ADMIN_ROUTE_GROUPS) {
    test(`路由与共享组件契约（${group.name}）`, async ({ page }) => {
      for (const spec of group.routes) {
        const res = await page.goto(spec.path);
        expect(res?.status(), spec.path).toBe(200);
        await expect(page.locator('h1').first(), spec.path).toContainText(
          spec.heading,
        );
        await expect(
          page.locator('a[href$=".html"]'),
          `${spec.path} 不应含 .html 链接`,
        ).toHaveCount(0);

        const legacyCount = await page.evaluate(
          (selectors) =>
            selectors.reduce(
              (sum, selector) =>
                sum + document.querySelectorAll(selector).length,
              0,
            ),
          LEGACY_SELECTORS,
        );
        expect(legacyCount, `${spec.path} 仍有旧组件类名`).toBe(0);

        if (spec.singleSection) {
          await expect(
            page.locator('.block-h'),
            `${spec.path} 不该有 .block-h`,
          ).toHaveCount(0);
          await expect(
            page.locator('.block-t'),
            `${spec.path} 不该有区块标题`,
          ).toHaveCount(0);
          await expect(
            page.locator('.page > .num-badge'),
            `${spec.path} 不该有区块编号`,
          ).toHaveCount(0);
        }

        if (spec.filterbar) {
          await assertFilterbarContract(page, spec.path);
        }

        if (spec.notice) {
          await expect(
            page.locator('.notice').first(),
            `${spec.path} 缺 .notice`,
          ).toBeVisible();
        }

        if (spec.pager) {
          // 无数据 / 未填令牌时分页整条是 hidden 的，这里只要求结构存在且是同一套类名
          await expect(
            page.locator('.pager').first(),
            `${spec.path} 缺 .pager`,
          ).toBeAttached();
        }

        if (spec.path === '/admin') {
          // 后台总览不再展示设计稿假数据
          const body = page.locator('body');
          await expect(body).not.toContainText('示例数据');
          await expect(body).not.toContainText('占位数据');
          await expect(body).not.toContainText('24,318');
          await expect(body).not.toContainText('38 MB');
          await expect(body).not.toContainText('2a1f3c9');
        } else if (spec.path === '/admin/bangumi') {
          // 后台追番只读：没有行内编辑控件，页面级提示条已删
          await expect(page.locator('#watchList .wrow').first()).toBeVisible();
          expect(
            await page
              .locator(
                '#watchList input, #watchList select, #watchList textarea, #watchList button',
              )
              .count(),
          ).toBe(0);
          await expect(page.locator('#cfmDlg')).toHaveCount(0);
          await expect(page.locator('.notice')).toHaveCount(0);
          // 封面走统一 w=240，且切换分类时复用已有行节点不重建 DOM
          const firstRow = page.locator('#watchList .wrow').first();
          const firstImg = firstRow.locator('img');
          if ((await firstImg.count()) > 0) {
            await expect(firstImg).toHaveAttribute('width', '56');
            await expect(firstImg).toHaveAttribute('height', '75');
            const src = (await firstImg.getAttribute('src')) ?? '';
            if (src.includes('/api/v1/bangumi/cover')) {
              expect(src).toContain('w=240');
            }
          }
          await firstRow.evaluate((el) => el.setAttribute('data-reused', '1'));
          await page.locator('.filterbar .chip[data-type="anime"]').click();
          await page.locator('.filterbar .chip[data-type="all"]').click();
          await expect(
            page.locator('#watchList .wrow[data-reused="1"]'),
          ).toHaveCount(1);
        } else if (spec.path === '/admin/media') {
          // 空状态、分页、提示条在媒体库是同一套结构
          await expect(
            page.locator('.notice.notice--info').first(),
          ).toBeVisible();
          await expect(page.locator('.empty').first()).toBeVisible();
          await expect(page.locator('.pager')).toBeVisible();
          await expect(page.locator('.pager-info')).toContainText('每页');
          await expect(page.locator('.pager-btn').first()).toBeVisible();
        }
      }
    });
  }

  test('开关只有一套：工具页与总览共用 .switch', async ({ page }) => {
    // 工具列表来自 D1，需要先注入管理令牌才会渲染出行
    await page.addInitScript((token) => {
      localStorage.setItem('myon-admin-token', token);
    }, ADMIN_TOKEN);
    await page.goto('/admin/tools');
    const switches = page.locator('.switch');
    await expect(switches.first()).toBeVisible();
    expect(await switches.count()).toBeGreaterThan(0);

    const first = switches.first();
    await expect(first).toHaveAttribute('role', 'switch');
    await expect(first).toHaveAttribute('aria-checked', 'true');
    // 不在用例里点开关，避免改本地 D1 的工具启停状态

    // 总览的维护模式开关也是同一套类名
    await page.goto('/admin');
    await expect(page.locator('.lamp .switch').first()).toBeVisible();
  });

  test('管理令牌集中在顶栏弹窗，不再散落在各页', async ({ page }) => {
    await page.goto('/admin/settings');
    const open = page.locator('#adminTokenOpen');
    await expect(open).toBeVisible();
    await expect(page.locator('#adminTokenState')).toHaveText('未填写');

    // 各页原有的令牌输入/令牌条都不在了
    await expect(page.locator('#tokenInput')).toHaveCount(0);
    await expect(page.locator('#adminToken')).toHaveCount(0);

    await open.click();
    await expect(page.locator('#adminTokenDlg')).toBeVisible();
    const dlgBackdrop = await page
      .locator('#adminTokenDlg')
      .evaluate((element) => {
        const style = getComputedStyle(element, '::backdrop');
        return { color: style.backgroundColor, filter: style.backdropFilter };
      });
    expect(dlgBackdrop.color).toBe('rgba(0, 0, 0, 0.72)');
    expect(dlgBackdrop.filter).toBe('none');
    await page.locator('#adminTokenInput').fill(ADMIN_TOKEN);
    await Promise.all([
      page.waitForEvent('load'),
      page.locator('#adminTokenSave').click(),
    ]);

    const stored = await page.evaluate(() =>
      localStorage.getItem('myon-admin-token'),
    );
    expect(stored).toBe(ADMIN_TOKEN);
    await expect(page.locator('#adminTokenState')).toHaveText('已连接');

    // 清除后回到未填写，并且依旧不依赖页面内的输入框
    await page.locator('#adminTokenOpen').click();
    await Promise.all([
      page.waitForEvent('load'),
      page.locator('#adminTokenClear').click(),
    ]);
    expect(
      await page.evaluate(() => localStorage.getItem('myon-admin-token')),
    ).toBeNull();
    await expect(page.locator('#adminTokenState')).toHaveText('未填写');
  });
});
