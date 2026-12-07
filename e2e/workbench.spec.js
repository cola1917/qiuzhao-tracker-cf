import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // Wait for cloud data to load and the table to render.
    await expect(page.locator('#rows tr[data-row]').first()).toBeVisible();
});

test('dashboard renders stats, company table and heatmap', async ({ page }) => {
    // Stats + sample data present.
    await expect(page.locator('#stats .stat').first()).toBeVisible();
    await expect(page.locator('#rows tr[data-row]')).toHaveCount(6);
    await expect(page.locator('#view-title')).toContainText('全部投递');

    // Heatmap is expanded by default and the collapsed summary carries the totals.
    await expect(page.locator('#heatmap-details')).toHaveAttribute('open', '');
    await expect(page.locator('#heatmap-summary')).toContainText('份投递');
    // Heatmap: current calendar year, navigation, labels and square cells.
    await expect(page.locator('#heatmap-year')).toHaveText(String(new Date().getFullYear()));
    await expect(page.locator('#heatmap .heat-cell').first()).toBeVisible();
    await expect(page.locator('#heat-months span').first()).toContainText('月');
    await expect(page.locator('#heat-weekdays span').first()).toHaveText('一');
    await expect(page.locator('#heatmap-summary')).toContainText('份投递');
});

test('heatmap year navigation switches the displayed year', async ({ page }) => {
    const year = new Date().getFullYear();
    await page.locator('#heat-prev').click();
    await expect(page.locator('#heatmap-year')).toHaveText(String(year - 1));
    await expect(page.locator('#heatmap-summary')).toContainText(`${year - 1} 年共`);
    await page.locator('#heat-next').click();
    await expect(page.locator('#heatmap-year')).toHaveText(String(year));
});

test('clicking a heatmap day reveals that day\'s applications and filters the table', async ({ page }) => {
    const cell = page.locator('#heatmap .heat-cell[data-date="2026-10-08"]');
    await expect(cell).toHaveAttribute('data-count', '5');
    await cell.click();
    const pop = page.locator('#day-popover');
    await expect(pop).toBeVisible();
    await expect(pop).toContainText('5 条投递');
    await expect(pop).toContainText('远山科技');
    // 在弹层内部滚动不应把它关掉，也不应滚动背后页面
    await pop.hover();
    await page.mouse.wheel(0, 200);
    await expect(pop).toBeVisible();
    await pop.locator('[data-filter-day]').click();
    await expect(page.locator('#date-chip')).toBeVisible();
    await expect(page.locator('#rows tr[data-row]')).toHaveCount(5);
});

test('add a company inline and paginate to the next page', async ({ page }) => {
    await page.locator('#add').click();
    const nameInput = page.locator('#rows tr[data-row]').first().locator('[data-field="name"]');
    await nameInput.fill('E2E 测试公司');
    await nameInput.press('Tab'); // blur to commit value
    await expect(nameInput).toHaveValue('E2E 测试公司');
    await expect(page.locator('#footcount')).toContainText('筛选出 7 条');
    await expect(page.locator('#table-pager')).toContainText('1 / 2');
    await expect(page.locator('#rows tr[data-row]')).toHaveCount(6);
    await page.locator('[data-page-next]').click();
    await expect(page.locator('#rows tr[data-row]')).toHaveCount(1);
});

test('search filters companies', async ({ page }) => {
    const total = await page.locator('#rows tr[data-row]').count();
    await page.locator('#q').fill('星河');
    await expect(page.locator('#rows tr[data-row]')).toHaveCount(1);
    await expect(page.locator('#rows tr[data-row]').first().locator('[data-field="name"]')).toHaveValue('星河机器人');
    await page.locator('#q').fill('');
    await expect(page.locator('#rows tr[data-row]')).toHaveCount(total);
});

test('interview reviews page shows timeline and hotword chips', async ({ page }) => {
    await page.locator('[data-page="reviews"]').click();
    await expect(page.locator('#reviews-page')).toBeVisible();
    await expect(page.locator('.heatmap-strip')).toBeHidden();
    await expect(page.locator('#reviews-page')).toContainText('面试复盘与历程');
    await expect(page.locator('.review-item')).toHaveCount(2);
    await expect(page.locator('#reviews-page')).toContainText('复盘总览与高频考点');
    await expect(page.locator('.kw-chip').first()).toBeVisible();
});

test('dark theme toggle changes the html data-theme attribute', async ({ page }) => {
    const before = await page.locator('html').getAttribute('data-theme');
    await page.locator('#theme').click();
    const after = await page.locator('html').getAttribute('data-theme');
    expect(after).not.toBe(before);
    expect(['light', 'dark']).toContain(after);
});
