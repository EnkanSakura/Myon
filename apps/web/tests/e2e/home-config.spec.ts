import { expect, test } from '@playwright/test';

// 首页 SSR 配置与子路由主标签对比已收敛至 home.spec.ts / pages.spec.ts；
// 自定义 pageNotes 的渲染路径由 packages/back/tests/unit/site.test.ts（toPublicSiteSettings）
// 与 admin-settings.spec.ts（保存 payload）覆盖；e2e 不写全局 KV，避免并行用例读到中间态。
// 本文件保留窄屏与桌面高度下的滚轮/键盘翻页交互检查。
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
