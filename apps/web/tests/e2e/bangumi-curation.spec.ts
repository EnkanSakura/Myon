import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

/** 与 admin-crud.spec.ts 一致：从 apps/web/.dev.vars 读取本地 ADMIN_TOKEN。 */
function readLocalAdminToken(): string {
  const varsPath = path.resolve(process.cwd(), '.dev.vars');
  if (!fs.existsSync(varsPath)) return '';
  const content = fs.readFileSync(varsPath, 'utf8');
  const match = /^ADMIN_TOKEN\s*=\s*(.+)$/m.exec(content);
  return match ? match[1].trim().replace(/^["']|["']$/g, '') : '';
}

const ADMIN_TOKEN = readLocalAdminToken();
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64',
);

interface ShowLite {
  id: string;
  subjectType: 'anime' | 'book' | 'music' | 'game' | 'real';
  title: string;
  originalTitle?: string | null;
  nameCn?: string | null;
  aliases?: string[];
  author?: string | null;
  publisher?: string | null;
  studio?: string | null;
}

interface CategoryItem {
  type: ShowLite['subjectType'];
  visible: boolean;
}

interface FeaturedPayload {
  overview: ShowLite[];
  byType: Record<ShowLite['subjectType'], ShowLite[]>;
}

interface RankingPayload {
  tiers: Array<{ id: string; name: string; position: number }>;
  byType: Record<
    ShowLite['subjectType'],
    Array<{
      tier: { id: string; name: string };
      items: ShowLite[];
      boundaryItems?: ShowLite[];
    }>
  >;
}

test.describe('追番推荐条目与作品排行', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(!ADMIN_TOKEN, '未在 .dev.vars 配置 ADMIN_TOKEN');

  test('后台设置推荐条目与作品排行后，前台首页第 05 页与 /bangumi 实时生效且自动去重', async ({
    page,
    request,
  }) => {
    const auth = {
      'x-admin-token': ADMIN_TOKEN,
      'content-type': 'application/json',
    };

    // 拦截外部封面代理，避免本地直连 lain.bgm.tv 抖动
    await page.route('**/api/v1/bangumi/cover*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: PIXEL_PNG,
      });
    });

    // 备份当前推荐条目、作品排行与类别配置状态，测试结束后完整还原
    const origFeatured = (await (
      await request.get('/api/v1/bangumi/featured')
    ).json()) as FeaturedPayload;
    const origRanking = (await (
      await request.get('/api/v1/bangumi/ranking')
    ).json()) as RankingPayload;
    const origCategories = (
      (await (await request.get('/api/v1/bangumi/categories')).json()) as {
        categories: CategoryItem[];
      }
    ).categories;

    const allShowsRes = await request.get('/api/v1/bangumi?limit=100');
    expect(allShowsRes.status()).toBe(200);
    const allShows = ((await allShowsRes.json()) as { items: ShowLite[] })
      .items;
    const animeShows = allShows.filter((s) => s.subjectType === 'anime');
    const bookShows = allShows.filter((s) => s.subjectType === 'book');
    expect(animeShows.length).toBeGreaterThanOrEqual(2);
    expect(bookShows.length).toBeGreaterThanOrEqual(1);

    const pickAnime1 = animeShows[0];
    const pickAnime2 = animeShows[1];
    const pickBook1 = bookShows[0];

    try {
      // 先重置为全部 5 类可见，避免受本地 KV 既有隐藏配置影响；finally 会完整还原 origCategories
      const resetCatRes = await request.put(
        '/api/v1/admin/bangumi/categories',
        {
          headers: auth,
          data: {
            categories: [
              { type: 'anime', visible: true },
              { type: 'book', visible: true },
              { type: 'music', visible: true },
              { type: 'game', visible: true },
              { type: 'real', visible: true },
            ],
          },
        },
      );
      expect(resetCatRes.status()).toBe(200);

      await page.addInitScript((token) => {
        localStorage.setItem('myon-admin-token', token);
      }, ADMIN_TOKEN);

      // 1. 打开后台追番页，等待异步数据加载就绪，验证原名展示、作品记录搜索与无清除按钮
      await page.goto('/admin/bangumi');
      await expect(page.locator('#paneRecords')).toBeVisible();
      await expect(page.locator('#watchList .wrow').first()).toBeVisible();
      await expect(page.locator('#paneFeatured')).toBeHidden();
      await expect(page.locator('#paneRanking')).toBeHidden();
      await expect(page.locator('#clearFilters')).toHaveCount(0);
      await expect(page.locator('#recordSearch')).toBeVisible();

      // 作品记录卡片在 .w-meta 前显示作品名原文（使用相同 .w-meta 样式）
      const firstRecordRow = page.locator(
        `#watchList .wrow[data-id="${pickAnime1.id}"]`,
      );
      const origLine = firstRecordRow.locator('.w-meta.w-orig');
      await expect(origLine).toBeVisible();
      await expect(origLine).toHaveText(
        pickAnime1.originalTitle?.trim() || pickAnime1.title,
      );

      // 作品记录支持搜索过滤
      await page.locator('#recordSearch').fill(pickAnime1.title);
      await expect(firstRecordRow).toBeVisible();
      await page.locator('#recordSearch').fill('__不存在的作品关键词__');
      await expect(firstRecordRow).toBeHidden();
      await page.locator('#recordSearch').fill('');
      await expect(firstRecordRow).toBeVisible();

      // 验证内联类别排序与显隐编辑：隐藏 real 并前移 book，保存后前后台同步生效
      await page.locator('#catEditToggle').click();
      await expect(page.locator('#catEditor')).toBeVisible();
      const realSwitch = page.locator(
        '#catEditorList .bg-cat-item[data-cat-type="real"] .switch',
      );
      if ((await realSwitch.getAttribute('data-on')) === 'true') {
        await realSwitch.click();
      }
      await expect(realSwitch).toHaveAttribute('data-on', 'false');
      const [catSaveRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes('/api/v1/admin/bangumi/categories') &&
            res.request().method() === 'PUT',
        ),
        page.locator('#catEditSave').click(),
      ]);
      expect(catSaveRes.status()).toBe(200);
      await expect(page.locator('#catEditor')).toBeHidden();
      await expect(
        page.locator('#recordTypeChips .chip[data-type="real"]'),
      ).toHaveCount(0);

      await page.locator('#subtabFeatured').click();
      await expect(page).toHaveURL(/tab=featured/);
      await expect(page.locator('#paneFeatured')).toBeVisible();
      await expect(page.locator('#paneRecords')).toBeHidden();

      // 在「动画」类别选入 2 部，在「书籍」类别选入 1 部
      const clearScopeIfNeeded = async () => {
        const clearBtn = page.locator('#featClearScopeBtn');
        if (await clearBtn.isEnabled()) await clearBtn.click();
      };
      await page.locator('#featScopes [data-scope="anime"]').click();
      await clearScopeIfNeeded();
      await page
        .locator(`#featCandidateList [data-show-id="${pickAnime1.id}"] button`)
        .click();
      await page
        .locator(`#featCandidateList [data-show-id="${pickAnime2.id}"] button`)
        .click();

      await page.locator('#featScopes [data-scope="book"]').click();
      await clearScopeIfNeeded();
      await page
        .locator(`#featCandidateList [data-show-id="${pickBook1.id}"] button`)
        .click();

      // 切到「总览」，验证候选池仅含各类已选条目，选入 2 部并调整顺序
      await page.locator('#featScopes [data-scope="overview"]').click();
      await clearScopeIfNeeded();
      await page
        .locator(`#featCandidateList [data-show-id="${pickBook1.id}"] button`)
        .click();
      await page
        .locator(`#featCandidateList [data-show-id="${pickAnime1.id}"] button`)
        .click();

      const [featSaveRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes('/api/v1/admin/bangumi/featured') &&
            res.request().method() === 'PUT',
        ),
        page.locator('#featSaveBtn').click(),
      ]);
      expect(featSaveRes.status()).toBe(200);

      // 2. 切到「作品排行」子页，原地改档位名、新增自定义档位、拖拽入正档与骑线跨档
      await page.locator('#subtabRanking').click();
      await expect(page).toHaveURL(/tab=ranking/);
      await expect(page.locator('#paneRanking')).toBeVisible();

      // 单击第一档表头原地改名为「神中神」，并在表尾新增一个「待定区」档位
      await page.locator('#rankBoard .bg-rt-name-btn').first().click();
      const firstTierInput = page.locator('#rankBoard .bg-rt-name-input');
      await firstTierInput.fill('神中神');
      await firstTierInput.press('Enter');
      await expect(
        page.locator('#rankBoard .bg-rt-name-btn').first(),
      ).toHaveText('神中神');

      await page.locator('#rankTierAddBtn').click();
      const lastTierInput = page.locator('#rankBoard .bg-rt-name-input');
      await lastTierInput.fill('待定区');
      await lastTierInput.press('Enter');
      await expect(
        page.locator('#rankBoard .bg-rt-name-btn').last(),
      ).toHaveText('待定区');

      // 辅助：若作品已在榜上，通过点击封面弹出悬浮条退回作品池
      const ensureInPool = async (showId: string) => {
        const rankedCard = page.locator(
          `#rankBoard .bg-rt-card[data-show-id="${showId}"]`,
        );
        if ((await rankedCard.count()) > 0) {
          await rankedCard.first().click();
          await expect(page.locator('#rankPickPopover')).toBeVisible();
          await page.locator('#rankPickRemove').click();
        }
      };

      // 动画榜：把 pickAnime1 拖入第一档「神中神」，把 pickAnime2 拖到第一档与第二档分界线上（骑线跨档）
      await ensureInPool(pickAnime1.id);
      await ensureInPool(pickAnime2.id);

      const anime1PoolCard = page.locator(
        `#rankPool .bg-rt-pool-card[data-show-id="${pickAnime1.id}"]`,
      );
      await anime1PoolCard.scrollIntoViewIfNeeded();
      await anime1PoolCard.click();
      await expect(page.locator('#rankPickPopover')).toBeVisible();
      const firstTray = page
        .locator('#rankBoard .bg-rt-row')
        .first()
        .locator('.bg-rt-tray');
      const firstTrayBox = await firstTray.boundingBox();
      await firstTray.click({
        position: {
          x: Math.max(24, Math.floor((firstTrayBox?.width ?? 400) - 24)),
          y: 70,
        },
      });
      const rankedAnime1 = page
        .locator(`#rankBoard .bg-rt-row`)
        .first()
        .locator(`.bg-rt-tray .bg-rt-card[data-show-id="${pickAnime1.id}"]`);
      await expect(rankedAnime1).toBeVisible();
      // 验证表内卡片注入了随机小幅位置/角度 CSS 变量
      await expect(rankedAnime1).toHaveAttribute('style', /--rot:/);

      // 拖拽 pickAnime2 到第一行与第二行交界线（骑线跨档），并验证表格高度零跳动
      const boardHeightBeforeBoundary =
        (await page.locator('#rankBoard').boundingBox())?.height ?? 0;
      const anime2Box = await page
        .locator(`#rankPool .bg-rt-pool-card[data-show-id="${pickAnime2.id}"]`)
        .boundingBox();
      const firstRowBox = await page
        .locator('#rankBoard .bg-rt-row')
        .first()
        .boundingBox();
      expect(anime2Box && firstRowBox).toBeTruthy();
      if (anime2Box && firstRowBox) {
        await page.mouse.move(
          anime2Box.x + anime2Box.width / 2,
          anime2Box.y + anime2Box.height / 2,
        );
        await page.mouse.down();
        await page.mouse.move(
          firstRowBox.x + 220,
          firstRowBox.y + firstRowBox.height,
          { steps: 12 },
        );
        await page.mouse.up();
      }
      await expect(
        page.locator(
          `#rankBoard .bg-rt-boundary-items .bg-rt-card[data-show-id="${pickAnime2.id}"]`,
        ),
      ).toBeVisible();
      const boardHeightAfterBoundary =
        (await page.locator('#rankBoard').boundingBox())?.height ?? 0;
      expect(boardHeightAfterBoundary).toBe(boardHeightBeforeBoundary);

      // 切到书籍排行榜并把 pickBook1 排入「待定区」
      await page.locator('#rankCatTabs [data-rank-cat="book"]').click();
      await ensureInPool(pickBook1.id);
      const book1PoolCard = page.locator(
        `#rankPool .bg-rt-pool-card[data-show-id="${pickBook1.id}"]`,
      );
      await book1PoolCard.scrollIntoViewIfNeeded();
      await book1PoolCard.click();
      const lastTray = page
        .locator('#rankBoard .bg-rt-row')
        .last()
        .locator('.bg-rt-tray');
      const lastTrayBox = await lastTray.boundingBox();
      await lastTray.click({
        position: {
          x: Math.max(24, Math.floor((lastTrayBox?.width ?? 400) - 24)),
          y: 70,
        },
      });
      await expect(
        page
          .locator('#rankBoard .bg-rt-row')
          .last()
          .locator(`.bg-rt-tray .bg-rt-card[data-show-id="${pickBook1.id}"]`),
      ).toBeVisible();

      const [rankSaveRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes('/api/v1/admin/bangumi/ranking') &&
            res.request().method() === 'PUT',
        ),
        page.locator('#rankSaveBtn').click(),
      ]);
      expect(rankSaveRes.status()).toBe(200);

      // 3. 验证前台 /bangumi 总览：并列切换控件默认选中「追番」，推荐条目在最近更新之前且不重复塞作品排行
      await page.goto('/bangumi');
      const modeSwitch = page.locator('[data-bangumi-switch]');
      await expect(modeSwitch).toBeVisible();
      await expect(page.locator('#bangumiTabRecords')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.locator('#bangumiTabRanking')).toHaveAttribute(
        'aria-selected',
        'false',
      );
      await expect(page.locator('#bangumiPaneRecords')).toBeVisible();
      await expect(page.locator('#bangumiPaneRanking')).toBeHidden();
      await expect(
        page.locator('#bangumiPaneRecords [data-ranking-board]'),
      ).toHaveCount(0);
      await expect(
        page.locator('#bangumiPaneRecords .filterbar-tab'),
      ).toHaveCount(5);
      await expect(
        page.locator('#bangumiPaneRecords .filterbar-tab[href*="type=real"]'),
      ).toHaveCount(0);

      // 前台作品卡片在 .record-meta 前显示作品名原文
      const firstFrontOrig = page
        .locator('.sec--featured .record')
        .first()
        .locator('.record-meta.record-orig');
      await expect(firstFrontOrig).toBeVisible();
      await expect(firstFrontOrig).toHaveText(
        pickBook1.originalTitle?.trim() || pickBook1.title,
      );

      const featuredSection = page.locator('.sec--featured');
      await expect(featuredSection).toBeVisible();
      const featuredTitles = await featuredSection
        .locator('.record-title')
        .allTextContents();
      expect(featuredTitles).toEqual([pickBook1.title, pickAnime1.title]);

      const featuredBox = await featuredSection.boundingBox();
      const recentBox = await page.locator('#recentTitle').boundingBox();
      expect(featuredBox && recentBox).toBeTruthy();
      if (featuredBox && recentBox) {
        expect(featuredBox.y).toBeLessThan(recentBox.y);
      }

      const recentTitles = await page
        .locator('section[aria-labelledby="recentTitle"] .record-title')
        .allTextContents();
      expect(recentTitles).not.toContain(pickBook1.title);
      expect(recentTitles).not.toContain(pickAnime1.title);

      // 点击并列切换控件原地无刷新切到「作品排行」，再切回「追番」
      await page.locator('#bangumiTabRanking').click();
      await expect(page).toHaveURL(/view=ranking/);
      await expect(page.locator('#bangumiPaneRanking')).toBeVisible();
      await expect(page.locator('#bangumiPaneRecords')).toBeHidden();
      await page.locator('#bangumiTabRecords').click();
      await expect(page).toHaveURL(/\/bangumi$/);
      await expect(page.locator('#bangumiPaneRecords')).toBeVisible();
      await expect(page.locator('#bangumiPaneRanking')).toBeHidden();

      // 4. 验证前台 /bangumi?type=anime：本类推荐条目在前，下方常规列表自动去重
      await page.goto('/bangumi?type=anime');
      const animeFeaturedTitles = await page
        .locator('.sec--featured .record-title')
        .allTextContents();
      expect(animeFeaturedTitles).toEqual([pickAnime1.title, pickAnime2.title]);
      const animeListTitles = await page
        .locator('section[aria-labelledby="categoryListTitle"] .record-title')
        .allTextContents();
      expect(animeListTitles).not.toContain(pickAnime1.title);
      expect(animeListTitles).not.toContain(pickAnime2.title);

      // 5. 验证直链 /bangumi?view=ranking 进入作品排行视图：纯封面展示、不显示作品标题，且可原地切回「追番」
      await page.goto('/bangumi?view=ranking');
      await expect(page.locator('#bangumiTabRanking')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.locator('#bangumiPaneRanking')).toBeVisible();
      await expect(page.locator('#bangumiPaneRecords')).toBeHidden();
      const rankBoard = page.locator('[data-ranking-board]').first();
      await expect(rankBoard).toBeVisible();
      await expect(rankBoard.locator('.rank-item-title')).toHaveCount(0);
      await rankBoard.locator('[data-rank-tab="anime"]').click();
      const animePanel = rankBoard.locator('[data-rank-panel="anime"]');
      await expect(animePanel).toContainText('神中神');
      const frontAnime1 = animePanel.locator(
        `.rank-item[data-show-id="${pickAnime1.id}"]`,
      );
      const frontAnime2 = animePanel.locator(
        `.rank-boundary .rank-item[data-show-id="${pickAnime2.id}"]`,
      );
      await expect(frontAnime1).toBeVisible();
      await expect(frontAnime2).toBeVisible();
      await expect(frontAnime1).toHaveAttribute('style', /--rot:/);
      await expect(frontAnime1.locator('.rank-cover')).toHaveAttribute(
        'data-title',
        pickAnime1.originalTitle?.trim() || pickAnime1.title,
      );
      await expect(animePanel).not.toContainText(pickAnime1.title);
      // 深色模式下遮罩与展柜灯箱一致，固定黑色半透明、不模糊，避免随 --ink 变亮
      await page.evaluate(() =>
        document.documentElement.setAttribute('data-theme', 'dark'),
      );
      await frontAnime1.click();
      await expect(frontAnime1).toHaveClass(/is-active/);
      const detailDialog = page.locator('#rankDetailDialog');
      await expect(detailDialog).toBeVisible();
      await expect(detailDialog).toContainText(
        pickAnime1.originalTitle?.trim() || pickAnime1.title,
      );
      const rankBackdrop = await detailDialog.evaluate((element) => {
        const style = getComputedStyle(element, '::backdrop');
        return { color: style.backgroundColor, filter: style.backdropFilter };
      });
      expect(rankBackdrop.color).toBe('rgba(0, 0, 0, 0.72)');
      expect(rankBackdrop.filter).toBe('none');
      await page.keyboard.press('Escape');
      await expect(detailDialog).toBeHidden();
      await page.evaluate(() =>
        document.documentElement.removeAttribute('data-theme'),
      );
      await expect(rankBoard.locator('[data-rank-tab="real"]')).toHaveCount(0);
      await rankBoard.locator('[data-rank-tab="book"]').click();
      const bookPanel = rankBoard.locator('[data-rank-panel="book"]');
      await expect(bookPanel).toContainText('待定区');
      await expect(
        bookPanel.locator(`.rank-item[data-show-id="${pickBook1.id}"]`),
      ).toBeVisible();
      await expect(bookPanel).not.toContainText(pickBook1.title);
      await page.locator('#bangumiTabRecords').click();
      await expect(page.locator('#bangumiPaneRecords')).toBeVisible();
      await expect(page.locator('.sec--featured')).toBeVisible();

      // 6. 验证首页第 05 页（.p5）：已移除 .programs，作品排行在前
      await page.goto('/#p=4');
      const p5 = page.locator('.panel.p5');
      await expect(p5.locator('.programs')).toHaveCount(0);
      const p5Ranking = p5.locator('.p5-ranking');
      await expect(p5Ranking).toBeVisible();
      const p5Watching = p5.locator('.p5-watching');
      if ((await p5Watching.count()) > 0) {
        const rankBox = await p5Ranking.boundingBox();
        const watchBox = await p5Watching.boundingBox();
        expect(rankBox && watchBox).toBeTruthy();
        if (rankBox && watchBox) {
          expect(rankBox.y).toBeLessThan(watchBox.y);
        }
      }
      await p5Ranking.locator('[data-rank-tab="anime"]').click();
      await expect(
        p5Ranking.locator('[data-rank-panel="anime"]'),
      ).toContainText('神中神');
      await expect(
        p5Ranking.locator(
          `[data-rank-panel="anime"] .rank-item[data-show-id="${pickAnime1.id}"]`,
        ),
      ).toBeVisible();
    } finally {
      // 还原测试前的推荐条目、作品排行与类别配置数据
      await request.put('/api/v1/admin/bangumi/categories', {
        headers: auth,
        data: { categories: origCategories },
      });
      await request.put('/api/v1/admin/bangumi/featured', {
        headers: auth,
        data: {
          overview: origFeatured.overview.map((s) => s.id),
          byType: {
            anime: origFeatured.byType.anime.map((s) => s.id),
            book: origFeatured.byType.book.map((s) => s.id),
            music: origFeatured.byType.music.map((s) => s.id),
            game: origFeatured.byType.game.map((s) => s.id),
            real: origFeatured.byType.real.map((s) => s.id),
          },
        },
      });
      await request.put('/api/v1/admin/bangumi/ranking', {
        headers: auth,
        data: {
          tiers: origRanking.tiers.map((tier) => ({
            id: tier.id,
            name: tier.name,
          })),
          byType: {
            anime: origRanking.byType.anime.map((g) => ({
              tierId: g.tier.id,
              showIds: g.items.map((s) => s.id),
              boundaryShowIds: (g.boundaryItems ?? []).map((s) => s.id),
            })),
            book: origRanking.byType.book.map((g) => ({
              tierId: g.tier.id,
              showIds: g.items.map((s) => s.id),
              boundaryShowIds: (g.boundaryItems ?? []).map((s) => s.id),
            })),
            music: origRanking.byType.music.map((g) => ({
              tierId: g.tier.id,
              showIds: g.items.map((s) => s.id),
              boundaryShowIds: (g.boundaryItems ?? []).map((s) => s.id),
            })),
            game: origRanking.byType.game.map((g) => ({
              tierId: g.tier.id,
              showIds: g.items.map((s) => s.id),
              boundaryShowIds: (g.boundaryItems ?? []).map((s) => s.id),
            })),
            real: origRanking.byType.real.map((g) => ({
              tierId: g.tier.id,
              showIds: g.items.map((s) => s.id),
              boundaryShowIds: (g.boundaryItems ?? []).map((s) => s.id),
            })),
          },
        },
      });
    }
  });

  test('后台手动同步按 phase=collections → 多批 phase=metadata 游标拉完所有作品数据', async ({
    page,
  }) => {
    await page.addInitScript((token) => {
      localStorage.setItem('myon-admin-token', token);
    }, ADMIN_TOKEN);

    await page.route('**/api/v1/bangumi/cover*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: PIXEL_PNG,
      });
    });

    const syncCalls: string[] = [];
    await page.route('**/api/v1/admin/bangumi/sync*', async (route) => {
      const url = new URL(route.request().url());
      const phase = url.searchParams.get('phase') ?? '';
      const cursor = url.searchParams.get('cursor') ?? '';
      syncCalls.push(`${phase}:${cursor}`);

      if (phase === 'collections') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            synced: 32,
            metadataTotal: 32,
            metadataRemaining: 32,
          }),
        });
        return;
      }
      if (phase === 'metadata' && !cursor) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            synced: 0,
            metadataEnriched: 15,
            metadataProcessed: 15,
            metadataRemaining: 17,
            nextCursor: 'bg_015',
          }),
        });
        return;
      }
      if (phase === 'metadata' && cursor === 'bg_015') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            synced: 0,
            metadataEnriched: 15,
            metadataProcessed: 15,
            metadataRemaining: 2,
            nextCursor: 'bg_030',
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          synced: 0,
          metadataEnriched: 2,
          metadataProcessed: 2,
          metadataRemaining: 0,
          nextCursor: null,
        }),
      });
    });

    await page.goto('/admin/bangumi');
    await expect(page.locator('#syncMain')).toBeVisible();
    await page.locator('#syncMain').click();

    await expect(page.locator('#toast')).toContainText('补全详情 32 条');
    expect(syncCalls).toEqual([
      'collections:',
      'metadata:',
      'metadata:bg_015',
      'metadata:bg_030',
    ]);
  });

  test('调整作品类别顺序后，/admin/bangumi?tab=ranking 默认选中顺序第一项', async ({
    page,
    request,
  }) => {
    const auth = { 'x-admin-token': ADMIN_TOKEN };
    const origCategories = (
      (await (await request.get('/api/v1/bangumi/categories')).json()) as {
        categories: Array<{ type: string; visible: boolean }>;
      }
    ).categories;

    try {
      const reordered = [
        { type: 'book', visible: true },
        { type: 'anime', visible: true },
        { type: 'music', visible: true },
        { type: 'game', visible: true },
        { type: 'real', visible: true },
      ];
      const saveRes = await request.put('/api/v1/admin/bangumi/categories', {
        headers: auth,
        data: { categories: reordered },
      });
      expect(saveRes.status()).toBe(200);

      await page.addInitScript((token) => {
        localStorage.setItem('myon-admin-token', token);
      }, ADMIN_TOKEN);
      await page.route('**/api/v1/bangumi/cover*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'image/png',
          body: PIXEL_PNG,
        });
      });

      await page.goto('/admin/bangumi?tab=ranking');
      await expect(page.locator('#paneRanking')).toBeVisible();

      const firstChip = page.locator('#rankCatTabs .bg-scope-chip').first();
      await expect(firstChip).toHaveAttribute('data-rank-cat', 'book');
      await expect(firstChip).toHaveClass(/is-on/);
      await expect(firstChip).toHaveAttribute('aria-pressed', 'true');

      const animeChip = page.locator(
        '#rankCatTabs .bg-scope-chip[data-rank-cat="anime"]',
      );
      await expect(animeChip).not.toHaveClass(/is-on/);
      await expect(animeChip).toHaveAttribute('aria-pressed', 'false');
    } finally {
      await request.put('/api/v1/admin/bangumi/categories', {
        headers: auth,
        data: { categories: origCategories },
      });
    }
  });
});
