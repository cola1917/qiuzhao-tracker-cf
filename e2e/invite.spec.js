import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#rows tr[data-row]').first()).toBeVisible();
});

// 打开第 2 行（预览数据里「远山科技」是一面）的历史详情
async function openInterviewDetails(page) {
  await page.locator('#rows tr[data-row]').nth(1).locator('.history-button').click();
  await expect(page.locator('.company-details .invite-import')).toBeVisible();
  return page.locator('.company-details');
}

test('paste a Feishu interview invite and auto-fill the scheduling form', async ({ page }) => {
  const details = await openInterviewDetails(page);

  await details.locator('.invite-import > summary').click();
  await details.locator('[data-invite-text]').fill(`面试形式：视频面试\n面试时间：2026-12-08 14:00 (GMT+08:00) 中国标准时间 - 北京\n面试链接：https://lightwheel.feishu.cn/hire/short_url/sGGf-yw5fk8（飞书）`);
  await details.locator('[data-parse-invite]').click();

  // 预览出现识别结果
  const preview = details.locator('[data-invite-preview]');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('2026-12-08 14:00');
  await expect(preview).toContainText('lightwheel.feishu.cn');

  // 填入表单
  await details.locator('[data-apply-invite]').click();
  await expect(details.locator('[data-meeting-date]')).toHaveValue('2026-12-08');
  await expect(details.locator('[data-meeting-time]')).toHaveValue('14:00');
  await expect(details.locator('[data-meeting-location]')).toHaveValue('https://lightwheel.feishu.cn/hire/short_url/sGGf-yw5fk8');

  // 手动保存仍走原来的确认按钮
  await details.locator('[data-save-meeting]').click();
  await expect(page.locator('#feature-toast')).toBeVisible();
  // 提示会自动消失，不用手动点 ×
  await expect(page.locator('#feature-toast')).toBeHidden({ timeout: 6000 });
});

test('dirty text does not fabricate a schedule', async ({ page }) => {
  const details = await openInterviewDetails(page);
  await details.locator('.invite-import > summary').click();
  await details.locator('[data-invite-text]').fill('你好，请查收附件。');
  await details.locator('[data-parse-invite]').click();
  await expect(details.locator('[data-invite-preview]')).toContainText('没识别到');
});
