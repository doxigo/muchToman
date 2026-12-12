import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 360, height: 760 } });
test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/rates') return route.fulfill({ json: { updatedAt: Date.now(), toman: { usd: 60000 }, coins: [] } });
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(الان نه|باشه)$/ }).click();
});

test('the first day can plan income and choose a basket without fabricating a trend', async ({ page }) => {
  await page.getByRole('tab', { name: 'گزارش' }).click();
  await page.getByRole('radio', { name: 'دخل و خرج', exact: true }).click();
  await page.getByRole('button', { name: 'پیش‌بینی ۳۰ روزه و بررسی خرج‌ها' }).click();
  const analysis = page.locator('.analysis-page');
  await analysis.getByRole('textbox', { name: 'اسم درآمد' }).fill('حقوق');
  await analysis.getByRole('textbox', { name: /^مبلغ/ }).pressSequentially('3000000');
  await analysis.getByRole('button', { name: 'افزودن درآمد' }).click();
  await expect(analysis.locator('.analysis-row').filter({ hasText: 'حقوق' })).toContainText('۳ میلیون');
  await analysis.getByRole('radio', { name: 'قدرت خرید' }).click();
  await expect(analysis.getByText('برای مقایسه، دست‌کم دو روز دارایی با نرخ کامل لازمه.')).toBeVisible();
  await analysis.getByRole('checkbox', { name: 'دلار' }).click();
  await analysis.getByRole('textbox', { name: 'اسم کالا' }).fill('نان');
  await analysis.getByRole('textbox', { name: /^قیمت/ }).first().pressSequentially('3000');
  await analysis.getByRole('textbox', { name: /^قیمت امروز/ }).pressSequentially('4000');
  await analysis.getByRole('button', { name: 'ثبت قیمت' }).click();
  await expect(analysis.locator('.analysis-row').filter({ hasText: 'نان' })).toBeVisible();
  await analysis.getByRole('radio', { name: 'خرج‌ها' }).click();
  await expect(analysis.getByRole('heading', { name: 'پرداخت‌های تکراری' })).toBeVisible();
  await analysis.getByRole('radio', { name: '۳۰ روز بعد' }).click();
  await expect(analysis.locator('.analysis-row').filter({ hasText: 'حقوق' })).toContainText('۳ میلیون');
});

test('a wishlist draft previews the payment without saving it', async ({ page }) => {
  await page.getByRole('tab', { name: 'آینده' }).click();
  await page.getByRole('button', { name: 'اضافه کردن به آینده' }).click();
  await page.getByRole('dialog', { name: 'چی اضافه می‌کنی؟' }).getByRole('button', { name: /^می‌خوام بخرم/ }).click();
  await page.getByRole('dialog', { name: 'چی می‌خوای بخری؟' }).getByRole('button', { name: /دلار آمریکا/ }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('textbox', { name: /^چند .* می‌خوای؟$/ }).pressSequentially('500');
  await sheet.getByRole('button', { name: 'اگه امروز بخرمش چی؟' }).click();
  await expect(sheet.locator('.analysis-row').filter({ hasText: 'قیمت خرید' })).toContainText('۳۰ میلیون');
  await expect(sheet.locator('.analysis-row').filter({ hasText: 'نقد بعد از خرید' })).toContainText('نامشخص');
  await sheet.getByRole('button', { name: 'بستن پیش‌بینی' }).click();
  await expect(sheet.getByRole('heading', { name: 'اثر خرید روی پولم' })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'خریدمش' })).toHaveCount(0);
});
