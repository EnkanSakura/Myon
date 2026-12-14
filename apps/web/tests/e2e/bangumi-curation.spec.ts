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
}

interface FeaturedPayload {
  overview: ShowLite[];
  byType: Record<ShowLite['subjectType'], ShowLite[]>;
}

interface RankingPayload {
  tiers: Array<{ id: string; name: string; position: number }>;
  byType: Record<
    ShowLite['subjectType'],
    Array<{ tier: { id: string; name: string }; items: ShowLite[] }>
  >;
}

test.describe('追番推荐条目与作品排行', () => {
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

    // 备份当前推荐条目与作品排行状态，测试结束后完整还原
    const origFeatured = (await (
      await request.get('/api/v1/bangumi/featured')
    ).json()) as FeaturedPayload;
    const origRanking = (await (
      await request.get('/api/v1/bangumi/ranking')
    ).json()) as RankingPayload;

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
      await page.addInitScript((token) => {
        localStorage.setItem('myon-admin-token', token);
      }, ADMIN_TOKEN);

      // 1. 打开后台追番页，等待异步数据加载就绪，验证三子页导航切换并配置「推荐条目」
      await page.goto('/admin/bangumi');
      await expect(page.locator('#paneRecords')).toBeVisible();
      await expect(page.locator('#watchList .wrow').first()).toBeVisible();
      await expect(page.locator('#paneFeatured')).toBeHidden();
      await expect(page.locator('#paneRanking')).toBeHidden();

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

      // 2. 切到「作品排行」子页，自定义档位并分别给动画与书籍排榜
      await page.locator('#subtabRanking').click();
      await expect(page).toHaveURL(/tab=ranking/);
      await expect(page.locator('#paneRanking')).toBeVisible();

      // 修改第一档名称为「神中神」并新增一个自定义档位
      const firstTierInput = page
        .locator('#rankTierList .bg-tier-input')
        .first();
      await firstTierInput.fill('神中神');
      await page.locator('#rankTierAddBtn').click();
      const lastTierInput = page.locator('#rankTierList .bg-tier-input').last();
      await lastTierInput.fill('待定区');

      // 先确保动画池里有 pickAnime1，点击「神中神」一键入榜
      const animeRankedCard = page.locator(
        `#rankBoard .bg-rank-card[data-show-id="${pickAnime1.id}"]`,
      );
      if ((await animeRankedCard.count()) > 0) {
        await animeRankedCard.locator('button[aria-label="移出"]').click();
      }
      await page
        .locator(`#rankPool .bg-pool-row[data-show-id="${pickAnime1.id}"]`)
        .getByRole('button', { name: '神中神' })
        .click();

      // 切到书籍排行榜并把 pickBook1 排入「待定区」
      await page.locator('#rankCatTabs [data-rank-cat="book"]').click();
      const bookRankedCard = page.locator(
        `#rankBoard .bg-rank-card[data-show-id="${pickBook1.id}"]`,
      );
      if ((await bookRankedCard.count()) > 0) {
        await bookRankedCard.locator('button[aria-label="移出"]').click();
      }
      await page
        .locator(`#rankPool .bg-pool-row[data-show-id="${pickBook1.id}"]`)
        .getByRole('button', { name: '待定区' })
        .click();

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
      ).toHaveCount(6);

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
      await expect(
        animePanel.locator(`.rank-item[data-show-id="${pickAnime1.id}"]`),
      ).toBeVisible();
      await expect(animePanel).not.toContainText(pickAnime1.title);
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
      // 还原测试前的推荐条目与作品排行数据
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
            })),
            book: origRanking.byType.book.map((g) => ({
              tierId: g.tier.id,
              showIds: g.items.map((s) => s.id),
            })),
            music: origRanking.byType.music.map((g) => ({
              tierId: g.tier.id,
              showIds: g.items.map((s) => s.id),
            })),
            game: origRanking.byType.game.map((g) => ({
              tierId: g.tier.id,
              showIds: g.items.map((s) => s.id),
            })),
            real: origRanking.byType.real.map((g) => ({
              tierId: g.tier.id,
              showIds: g.items.map((s) => s.id),
            })),
          },
        },
      });
    }
  });
});
