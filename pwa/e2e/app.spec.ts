import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes, webcrypto } from 'node:crypto';

const corpus = (file: string, id: string): string =>
  (JSON.parse(readFileSync(`../app/src/test/resources/sms/${file}`, 'utf8')) as { cases: Array<{ id: string; body: string[] }> })
    .cases.find((c) => c.id === id)!.body.join('\n');
const hex = (bytes: number): string => randomBytes(bytes).toString('hex');
/** The row's figure as TimelineRow prints it: the signed digits in an LTR isolate, the magnitude after. */
const signed = (digits: string, magnitude: string): string => `\u2066${digits}\u2069 ${magnitude}`;

// No real network: prices from a fixture, wallets and logos refused, the household API unanswered
// unless a test mocks it.
test.beforeEach(async ({ context }) => {
  await context.route('**/rates', (route) => route.fulfill({ json: { updatedAt: Date.now(), toman: { usd: 60000 }, coins: [] } }));
  await context.route(/\/(wallet-balance|coin-icon)/, (route) => route.abort());
  await context.route('**/v1/**', (route) => route.abort());
});

/** Past the first-run gate on whichever step this browser's notification permission starts it at. */
async function onboard(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  await page.getByRole('button', { name: /^(الان نه|باشه)$/ }).click();
  await onboardedOnDisk(page);
}
/** Prefs are written through to IndexedDB a beat after the screen changes; a reload before that asks again. */
async function onboardedOnDisk(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('muchtoman');
    open.onsuccess = () => { const get = open.result.transaction('prefs_v3').objectStore('prefs_v3').get('onboarded'); get.onsuccess = () => { open.result.close(); resolve(get.result); }; };
  }))).toBe(true);
}
/** The address the Shortcut guide prints for this browser, its key in it, ready for the messages. */
async function shortcutAddress(page: Page): Promise<string> {
  await page.goto('/#paste=');
  await page.getByRole('dialog', { name: 'پیامک بانک' }).getByRole('button', { name: 'چطوری پیامک‌ها خودکار بیان؟' }).click();
  const guide = page.getByRole('dialog', { name: 'پیامک‌ها خودکار' });
  const address = await guide.locator('pre', { hasText: '#key=' }).textContent();
  await guide.getByRole('button', { name: 'برگرد به چسباندن' }).click();
  await page.getByRole('dialog', { name: 'پیامک بانک' }).getByRole('button', { name: 'انصراف' }).click();
  return address!;
}
async function addManual(page: Page, amount: string, merchant: string, category: string): Promise<void> {
  await page.getByRole('button', { name: 'تراکنش دستی' }).click();
  const sheet = page.getByRole('dialog', { name: 'تراکنش دستی' });
  await sheet.getByRole('textbox', { name: 'مبلغ به تومان' }).pressSequentially(amount);
  await sheet.getByRole('textbox', { name: 'بابت چی؟' }).fill(merchant);
  await sheet.getByRole('button', { name: category, exact: true }).click();
  await sheet.getByRole('button', { name: 'ثبت تراکنش' }).click();
  await expect(sheet).toHaveCount(0);
}
/** آینده's one way to add: the title's «+ تازه», then the kind's own row of «چی اضافه می‌کنی؟». */
async function addToFuture(page: Page, kind: string): Promise<void> {
  await page.getByRole('tab', { name: 'آینده' }).click();
  await page.getByRole('button', { name: 'اضافه کردن به آینده' }).click();
  await page.getByRole('dialog', { name: 'چی اضافه می‌کنی؟' }).getByRole('button', { name: new RegExp(`^${kind}`) }).click();
}
async function activeWorker(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state)).toBe('activated');
}
async function sealed(raw: Buffer, plain: string): Promise<{ nonce: string; body: string }> {
  const key = await webcrypto.subtle.importKey('raw', new Uint8Array(raw), 'AES-GCM', false, ['encrypt']);
  const nonce = webcrypto.getRandomValues(new Uint8Array(12));
  const body = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, new TextEncoder().encode(plain));
  return { nonce: Buffer.from(nonce).toString('base64'), body: Buffer.from(body).toString('base64') };
}

test('first run asks once, then lands on خانه with the five tabs', async ({ page }) => {
  // Headless Chromium answers «denied» before anyone asks; a phone's first run starts at «default».
  await page.addInitScript(() => {
    let answer: NotificationPermission = 'default';
    Object.defineProperty(Notification, 'permission', { get: () => answer });
    Notification.requestPermission = async () => (answer = 'granted');
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'قبل از شروع' })).toBeVisible();
  await page.getByRole('button', { name: 'اجازه بده' }).click();
  await expect(page.getByRole('heading', { name: 'یک قدم آخر' })).toBeVisible();
  await page.getByRole('button', { name: 'باشه' }).click();
  await expect(page.getByRole('tab')).toHaveText(['خانه', 'دفتر', 'آینده', 'دارایی', 'گزارش']);
  await expect(page.getByRole('tab', { name: 'خانه' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('جمع دارایی‌هات')).toBeVisible();
  await onboardedOnDisk(page);
  await page.reload();
  await expect(page.getByRole('tab', { name: 'خانه' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'قبل از شروع' })).toHaveCount(0);
});

test('گزارش switches directly between cash flow and asset history', async ({ page }) => {
  await onboard(page);
  await page.getByRole('tab', { name: 'گزارش' }).click();
  const cash = page.getByRole('radio', { name: 'دخل و خرج', exact: true });
  await expect(cash).toBeChecked();
  await expect(page.getByRole('button', { name: 'ماه قبل', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /پیش‌بینی ۳۰ روزه/ })).toHaveCount(0);
  await page.getByRole('radio', { name: 'دارایی', exact: true }).click();
  await expect(page.getByText('از امروز هر روز یک نقطه ثبت می‌شه و نمودار کم‌کم کامل می‌شه.')).toBeVisible();
  await expect(page.getByRole('button', { name: /تغییر دارایی و قدرت خرید/ })).toHaveCount(0);
  await cash.click();
  await expect(cash).toBeChecked();
  await expect(page.getByRole('button', { name: 'ماه قبل', exact: true })).toBeVisible();
});

test('دارایی opens on its own title line, and the pill beside it adds', async ({ page }) => {
  await onboard(page);
  await page.getByRole('tab', { name: 'دارایی' }).click();
  await expect(page.getByRole('heading', { name: 'دارایی', exact: true })).toBeVisible();
  // خانه's greeting and circles stay on خانه.
  await expect(page.getByRole('button', { name: 'تنظیمات' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'اضافه کردن', exact: true })).toHaveCount(0);
  await expect(page.getByText('بالای صفحه اضافه کن')).toBeVisible();
  await page.getByRole('button', { name: 'اضافه کردن دارایی' }).click();
  await expect(page.getByRole('dialog', { name: 'چی می‌خوای اضافه کنی؟' })).toBeVisible();
});

test('what she paid rides on the holding and reads back as a gain', async ({ page }) => {
  await onboard(page);
  await page.getByRole('tab', { name: 'دارایی' }).click();
  await page.getByRole('button', { name: 'اضافه کردن دارایی' }).click();
  await page.getByRole('dialog', { name: 'چی می‌خوای اضافه کنی؟' }).getByRole('button', { name: /دلار آمریکا/ }).first().click();
  const sheet = page.getByRole('dialog', { name: 'دلار آمریکا' });
  await sheet.getByRole('textbox', { name: /^چقدر .* داری؟$/ }).pressSequentially('1000');
  await sheet.getByRole('button', { name: 'قیمت خریدش رو بنویس' }).click();
  await sheet.getByRole('textbox', { name: 'چند خریدی؟ به تومان' }).pressSequentially('50000000');
  // 1,000 dollars at the fixture's 60,000 is 60 million: 10 million over what she paid.
  await expect(sheet.getByText('۱۰ میلیون تومان سود، ۲۰٪')).toBeVisible();
  await sheet.getByRole('button', { name: 'ذخیره', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: /دلار آمریکا/ }).first().click();
  await expect(sheet.getByText('نسبت به چیزی که دادی')).toBeVisible();
  await expect(sheet.getByText('۱۰ میلیون تومان سود، ۲۰٪')).toBeVisible();
});

test('آینده opens on one invitation, and «+ تازه» is the one way to add any of its six kinds', async ({ page }) => {
  await onboard(page);
  await page.getByRole('tab', { name: 'آینده' }).click();
  await expect(page.getByRole('heading', { name: 'هنوز چیزی اضافه نکردی' })).toBeVisible();
  // No heading over an empty band, and no add row of a band's own.
  await expect(page.getByRole('heading', { name: 'بودجه‌ها' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'سررسیدها' })).toHaveCount(0);
  await page.getByRole('button', { name: 'اضافه کردن به آینده' }).click();
  const chooser = page.getByRole('dialog', { name: 'چی اضافه می‌کنی؟' });
  await expect(chooser.locator('.future-kinds').getByRole('button')).toHaveText([/^قسط یا خرج ثابت/, /^چک/, /^بودجه/, /^هدف/, /^می‌خوام بخرم/, /^طلب یا بدهی/]);
  await chooser.getByRole('button', { name: /^هدف/ }).click();
  const goal = page.getByRole('dialog', { name: 'هدف تازه' });
  await goal.getByRole('textbox', { name: 'مثلاً سفر، یا پیش‌پرداخت خونه' }).fill('سفر شمال');
  await goal.getByRole('textbox', { name: /^مبلغ هدف/ }).pressSequentially('40000000');
  await goal.getByRole('button', { name: 'ذخیره هدف' }).click();
  await expect(goal).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'هدف‌ها' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'هنوز چیزی اضافه نکردی' })).toHaveCount(0);
});

test('a wanted thing is added from آینده and priced there, then bought into her holdings at today\'s price', async ({ page }) => {
  await onboard(page);
  await page.getByRole('tab', { name: 'دارایی' }).click();
  await page.getByRole('button', { name: 'اضافه کردن دارایی' }).click();
  await page.getByRole('dialog', { name: 'چی می‌خوای اضافه کنی؟' }).getByRole('button', { name: /دلار آمریکا/ }).first().click();
  await page.getByRole('dialog', { name: 'دلار آمریکا' }).getByRole('textbox', { name: /^چقدر .* داری؟$/ }).pressSequentially('1000');
  await page.getByRole('dialog', { name: 'دلار آمریکا' }).getByRole('button', { name: 'ذخیره', exact: true }).click();
  // The list left دارایی: under what she holds there is nothing to buy from.
  await expect(page.getByRole('heading', { name: 'می‌خوام بخرم' })).toHaveCount(0);

  await addToFuture(page, 'می‌خوام بخرم');
  const picker = page.getByRole('dialog', { name: 'چی می‌خوای بخری؟' });
  await expect(picker.getByRole('button', { name: /پول نقد/ })).toHaveCount(0);
  await picker.getByRole('button', { name: /دلار آمریکا/ }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('textbox', { name: /^چند .* می‌خوای؟$/ }).pressSequentially('500');
  // 500 dollars at the fixture's 60,000.
  await expect(sheet.getByText('یعنی ۳۰ میلیون تومان')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'اگه امروز بخرمش چی؟' })).toHaveCount(0);
  await sheet.getByRole('textbox', { name: 'اسم دلخواه' }).fill('سفر');
  await sheet.getByRole('button', { name: 'ذخیره', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  // Under آینده, where it was added — and not back on دارایی.
  await expect(page.getByRole('tab', { name: 'آینده' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'می‌خوام بخرم' })).toBeVisible();

  await page.getByRole('button', { name: /^سفر/ }).click();
  await sheet.getByRole('button', { name: 'خریدمش' }).click();
  await expect(sheet.getByText('سفر میره توی دارایی‌هات.')).toBeVisible();
  // Seeded with today's price and today: nothing gained yet.
  await expect(sheet.getByText('سر به سر', { exact: true })).toBeVisible();
  await expect(sheet.getByText('به دلار: سر به سر')).toBeVisible();
  await sheet.getByRole('button', { name: 'بذارش توی دارایی‌هام' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('سفر رفت توی دارایی‌هات')).toBeVisible();

  // The list is empty again, so its heading goes; on دارایی it is now a holding with what it cost.
  await expect(page.getByRole('heading', { name: 'می‌خوام بخرم' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'دارایی' }).click();
  await page.getByRole('button', { name: /^سفر/ }).click();
  await expect(page.getByRole('dialog', { name: 'سفر' }).getByText('سر به سر', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'سفر' }).getByRole('button', { name: 'حذف این دارایی' })).toBeVisible();
});

test('a car picked from the market\'s list is priced, and keeps that price when /cars stops answering', async ({ page, context }) => {
  let down = false;
  const cars: Record<string, unknown> = {
    '/cars/catalog': {
      updatedAt: Date.now(),
      brands: [
        { id: 'irankhodro', name: 'ایران خودرو', alt: ['ikco'], models: [{ id: 'peugeot206', name: 'پژو 206' }] },
        { id: 'saipa', name: 'سایپا', models: [{ id: 'pride131', name: 'پراید 131' }] },
      ],
    },
    '/cars/irankhodro/peugeot206': { updatedAt: Date.now(), years: [{ year: 1402, trim: 'تیپ 3', toman: 2250000000 }, { year: 1401, trim: 'تیپ 3', toman: 2050000000 }] },
  };
  const asked: string[] = [];
  await context.route(/\/cars(\/|$)/, (route) => {
    const path = new URL(route.request().url()).pathname;
    asked.push(path);
    const body = cars[path];
    return down || !body ? route.fulfill({ status: 502, json: { code: 'unavailable' } }) : route.fulfill({ json: body });
  });
  await onboard(page);
  await page.getByRole('tab', { name: 'دارایی' }).click();
  await page.getByRole('button', { name: 'اضافه کردن دارایی' }).click();
  // Nothing asked of /cars until a car's own sheet is open, and then the lists once.
  expect(asked).toEqual([]);
  await page.getByRole('dialog', { name: 'چی می‌خوای اضافه کنی؟' }).getByRole('button', { name: /^خودرو/ }).click();
  const sheet = page.getByRole('dialog', { name: 'خودرو' });
  await sheet.getByRole('radio', { name: 'خودکار' }).click();
  const search = sheet.getByRole('textbox', { name: 'جستجوی ماشین یا برند' });
  // A brand by a name the source never prints, then walked; the same car straight from the top.
  await search.fill('IKCO');
  await expect(sheet.getByRole('button', { name: 'سایپا' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'ایران خودرو' }).click();
  await expect(sheet.getByRole('button', { name: /^پژو ۲۰۶/ })).toBeVisible();
  await sheet.getByRole('button', { name: 'برگرد' }).click();
  await search.fill('۲۰۶');
  await sheet.getByRole('button', { name: /^پژو ۲۰۶/ }).click();
  await sheet.getByRole('button', { name: /^۱۴۰۲/ }).click();
  expect(asked).toEqual(['/cars/catalog', '/cars/irankhodro/peugeot206']);
  await expect(sheet.getByText('پژو ۲۰۶ مدل ۱۴۰۲')).toBeVisible();
  await expect(sheet.getByText('قیمت روز بازار، همین الان به‌روز شد')).toBeVisible();
  await expect(sheet.getByText('قیمت برای تیپ ۳؛ اگه ماشینت تیپ بالاتریه، «دستی» رو بزن و قیمت رو خودت بنویس.')).toBeVisible();
  await sheet.getByRole('button', { name: 'ذخیره', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('پژو ۲۰۶ مدل ۱۴۰۲، قیمت روز بازار')).toBeVisible();

  // The source down for the next visit: the price stays, never «نرخش پیدا نشد».
  down = true;
  await page.reload();
  await page.getByRole('tab', { name: 'دارایی' }).click();
  await expect(page.getByText('پژو ۲۰۶ مدل ۱۴۰۲، قیمت روز بازار')).toBeVisible();
  await expect(page.getByText('نرخش پیدا نشد')).toHaveCount(0);

  // Typed over, it is hers again.
  await page.getByRole('button', { name: /^خودرو/ }).click();
  await sheet.getByRole('radio', { name: 'دستی' }).click();
  await sheet.getByRole('button', { name: 'ذخیره', exact: true }).click();
  await expect(page.getByText('دستی وارد شده')).toBeVisible();
});

test('the launcher shortcuts land on the sheet, the deck\'s tab and دارایی, once each', async ({ page }) => {
  await onboard(page);
  await page.goto('/?open=txn');
  const sheet = page.getByRole('dialog', { name: 'تراکنش دستی' });
  await expect(sheet).toBeVisible();
  // Out of the address, so the reload below cannot open it a second time.
  expect(new URL(page.url()).search).toBe('');
  await sheet.getByRole('button', { name: 'انصراف' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'دفتر' })).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(page.getByRole('tab', { name: 'خانه' })).toHaveAttribute('aria-selected', 'true');
  await expect(sheet).toHaveCount(0);

  // Nothing waits for her, so مرور lands on دفتر rather than an empty deck.
  await page.goto('/?open=deck');
  await expect(page.getByRole('tab', { name: 'دفتر' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'دفتر' })).toBeVisible();

  await page.goto('/?tab=ASSETS');
  await expect(page.getByRole('heading', { name: 'دارایی', exact: true })).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
});

test('the lock stands in front of what a shortcut opens', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Virtual WebAuthn authenticator requires CDP');
  // A platform authenticator for the lock to count on; it holds no credential, so nothing opens it.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasUserVerification: true, isUserVerified: true } });
  await onboard(page);
  await page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('muchtoman');
    open.onsuccess = () => {
      const tx = open.result.transaction('prefs_v3', 'readwrite');
      tx.objectStore('prefs_v3').put(true, 'lockEnabled');
      tx.objectStore('prefs_v3').put('AAAA', 'lockCredential');
      tx.oncomplete = () => { open.result.close(); resolve(null); };
    };
  }));
  await page.goto('/?open=txn');
  await expect(page.getByRole('heading', { name: 'چقدر تومن قفل شده' })).toBeVisible();
  // Opened underneath, as the phone does, and out of sight until she is in.
  const sheet = page.locator('[role=dialog]').filter({ hasText: 'تراکنش دستی' });
  await expect(sheet).toHaveCount(1);
  await expect(sheet).toBeHidden();
});

test('the مرور shortcut opens the deck when a transaction waits for her', async ({ page }) => {
  await onboard(page, `/#paste=${encodeURIComponent(corpus('mellat.json', 'mellat-6104-withdrawal-with-balance'))}`);
  const paste = page.getByRole('dialog', { name: 'پیامک بانک' });
  await paste.getByRole('radio', { name: 'بانک ملت' }).click();
  await paste.getByRole('button', { name: 'ثبت', exact: true }).click();
  await expect(paste).toHaveCount(0);
  await page.goto('/?open=deck');
  await expect(page.getByRole('heading', { name: 'این خرج رو چی حساب کنم؟' })).toBeVisible();
  // Closing the deck leaves her on دفتر, the room it belongs to.
  await page.getByRole('button', { name: 'بستن', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'دفتر' })).toHaveAttribute('aria-selected', 'true');
});

test('a card in the deck can be split and deleted, as on its own page', async ({ page }) => {
  await onboard(page, `/#paste=${encodeURIComponent(corpus('mellat.json', 'mellat-6104-withdrawal-with-balance'))}`);
  const paste = page.getByRole('dialog', { name: 'پیامک بانک' });
  await paste.getByRole('radio', { name: 'بانک ملت' }).click();
  await paste.getByRole('button', { name: 'ثبت', exact: true }).click();
  await expect(paste).toHaveCount(0);
  await page.goto('/?open=deck');
  await expect(page.getByRole('heading', { name: 'این خرج رو چی حساب کنم؟' })).toBeVisible();
  // A note opens this card, not the row's page, so the page's acts are here too.
  await expect(page.getByRole('button', { name: /^تقسیم بین دسته‌ها/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^ویرایش تراکنش/ })).toBeVisible();
  // Two taps, and the card leaves the deck with its row.
  await page.getByRole('button', { name: 'حذف این تراکنش' }).click();
  await page.getByRole('button', { name: 'مطمئنی؟ برای حذف دوباره بزن' }).click();
  await expect(page.getByRole('status')).toContainText('تراکنش پاک شد');
  await expect(page.getByRole('heading', { name: 'این خرج رو چی حساب کنم؟' })).toHaveCount(0);
});

test.describe('offline shell', () => {
  test.use({ serviceWorkers: 'allow' });

test('installs every bundle before the first offline reload', async ({ page, context }) => {
  await onboard(page);
  await activeWorker(page);
  const precache = JSON.parse(/const PRECACHE = (\[.*?\]);/.exec(await readFile('dist/sw.js', 'utf8'))![1]) as string[];
  const cached = await page.evaluate(async () => {
    const names = await caches.keys(); const cache = await caches.open(names.find((n) => n.startsWith('muchtoman-shell-'))!);
    return (await cache.keys()).map((r) => new URL(r.url).pathname);
  });
  expect(precache.some((p) => p.startsWith('/assets/') && p.endsWith('.js'))).toBe(true);
  expect(precache).toContain('/modam.woff2');
  expect(cached.sort()).toEqual([...precache].sort());
  await context.setOffline(true); await page.reload();
  await expect(page.getByText('جمع دارایی‌هات')).toBeVisible();
  await page.getByRole('tab', { name: 'دفتر' }).click();
  await expect(page.getByRole('heading', { name: 'دفتر' })).toBeVisible();
});

test('a failed update precache keeps the previous complete shell usable offline', async ({ page, context }) => {
  await onboard(page);
  await addManual(page, '12000', 'بستنی', 'آبمیوه بستنی');
  await activeWorker(page);
  const original = await readFile('dist/sw.js', 'utf8');
  const previousCaches = await page.evaluate(() => caches.keys());
  try {
    await writeFile('dist/sw.js', original.replace(/muchtoman-shell-[a-f0-9]+/, 'muchtoman-shell-failed-test')
      .replace('const PRECACHE = [', "const PRECACHE = ['http://127.0.0.1:1/unavailable.js',"));
    const state = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      const outcome = new Promise<string>((resolve) => {
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing!;
          worker.addEventListener('statechange', () => { if (worker.state === 'redundant' || worker.state === 'installed') resolve(worker.state); });
        }, { once: true });
      });
      await registration.update(); return outcome;
    });
    expect(state).toBe('redundant');
    expect(await page.evaluate(() => caches.keys())).toEqual(expect.arrayContaining(previousCaches));
    await context.setOffline(true); await page.reload();
    await page.getByRole('tab', { name: 'دفتر' }).click();
    await expect(page.getByRole('button').filter({ hasText: 'بستنی' })).toContainText(signed('−۱۲', 'هزار'));
  } finally { await writeFile('dist/sw.js', original); }
});

});

test('a manual transaction is filed, opened, deleted and brought back', async ({ page }) => {
  await onboard(page);
  await page.getByRole('button', { name: 'تراکنش دستی' }).click();
  const sheet = page.getByRole('dialog', { name: 'تراکنش دستی' });
  const amount = sheet.getByRole('textbox', { name: 'مبلغ به تومان' });
  await amount.pressSequentially('۲۵۰۰۰۰');
  await expect(amount).toHaveValue('۲۵۰٬۰۰۰');
  await sheet.getByRole('textbox', { name: 'بابت چی؟' }).fill('میوه‌فروشی');
  await sheet.getByRole('button', { name: 'خواربار', exact: true }).click();
  await sheet.getByRole('button', { name: 'ثبت تراکنش' }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('tab', { name: 'دفتر' }).click();
  const row = page.getByRole('button').filter({ hasText: 'میوه‌فروشی' });
  await expect(row).toContainText('خواربار');
  await expect(row).toContainText(signed('−۲۵۰', 'هزار'));
  await row.click();
  await expect(page.getByRole('heading', { level: 1, name: 'میوه‌فروشی' })).toBeVisible();
  await expect(page.getByText('دویست و پنجاه هزار تومان')).toBeVisible();
  await expect(page.getByText('برگشت پول', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'حذف این تراکنش' }).click();
  await page.getByRole('button', { name: 'مطمئنی؟ برای حذف دوباره بزن' }).click();
  await expect(page.getByRole('status')).toContainText('تراکنش پاک شد');
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'برگردون' }).click();
  await expect(row).toContainText(signed('−۲۵۰', 'هزار'));
});

test('«خروجی اکسل» comes back into a fresh browser through «ورود از اکسل», once', async ({ page, browser }) => {
  await onboard(page);
  await addManual(page, '250000', 'میوه‌فروشی', 'خواربار');
  await addManual(page, '90000', 'تاکسی', 'حمل و نقل');
  const backupRoom = async (p: Page) => {
    await p.getByRole('button', { name: 'تنظیمات' }).click();
    await p.getByRole('button', { name: 'پشتیبان‌گیری', exact: true }).click();
  };
  await backupRoom(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^خروجی اکسل/ }).click()]);
  const file = (await download.path())!;

  // The iPhone she moved to: a browser that has never seen this ledger.
  const context = await browser.newContext();
  await context.route('**/rates', (route) => route.fulfill({ json: { updatedAt: Date.now(), toman: { usd: 60000 }, coins: [] } }));
  await context.route(/\/(wallet-balance|coin-icon)/, (route) => route.abort());
  await context.route('**/v1/**', (route) => route.abort());
  const phone = await context.newPage();
  await onboard(phone);
  await backupRoom(phone);
  const picker = phone.locator('input[type=file]').last();
  await picker.setInputFiles(file);
  await expect(phone.getByText('۲ تراکنش به دفتر اضافه شد.')).toBeVisible();
  // Twice is once: what is already in دفتر is not added again.
  await picker.setInputFiles(file);
  await expect(phone.getByText('تراکنش تازه‌ای توی این فایل نبود. ۲ تاش از قبل توی دفتر بود.')).toBeVisible();

  await phone.goto('/?tab=LEDGER');
  for (const [merchant, category, figure] of [['میوه‌فروشی', 'خواربار', '−۲۵۰'], ['تاکسی', 'حمل و نقل', '−۹۰']]) {
    const row = phone.getByRole('button').filter({ hasText: merchant });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(category);
    await expect(row).toContainText(signed(figure, 'هزار'));
  }
  await context.close();
});

test('holding a row in دفتر selects it; the picks are filed, deleted and brought back together', async ({ page }) => {
  await onboard(page);
  await addManual(page, '250000', 'میوه‌فروشی', 'خواربار');
  await addManual(page, '90000', 'تاکسی', 'حمل و نقل');
  await addManual(page, '40000', 'نانوایی', 'خواربار');
  await page.getByRole('tab', { name: 'دفتر' }).click();
  const list = page.locator('.ledger-list');
  const fruit = list.locator('.txn-row').filter({ hasText: 'میوه‌فروشی' });
  const taxi = list.locator('.txn-row').filter({ hasText: 'تاکسی' });
  const bread = list.locator('.txn-row').filter({ hasText: 'نانوایی' });
  const bar = page.getByRole('region', { name: 'تراکنش‌های انتخاب‌شده' });
  const count = bar.getByRole('status');

  // Touch-and-hold: the press outlasts the half second, and the lift that follows opens nothing.
  const box = (await fruit.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(count).toHaveText('۱ تراکنش انتخاب شده');
  await page.mouse.up();
  await expect(page.getByRole('heading', { level: 1, name: 'دفتر' })).toBeVisible();
  await expect(fruit).toHaveAttribute('aria-checked', 'true');
  // The bar stands where the tabs were.
  await expect(page.getByRole('tab', { name: 'دفتر' })).toBeHidden();

  // In the mode a tap picks, and the bar counts and sums.
  await taxi.click();
  await expect(count).toHaveText('۲ تراکنش انتخاب شده');
  await expect(bar).toContainText(signed('−۳۴۰', 'هزار'));

  // One category for both: the tile only chooses, the pill files.
  await bar.getByRole('button', { name: 'تغییر دسته' }).click();
  const sheet = page.getByRole('dialog', { name: 'این ۲ تراکنش رو چی حساب کنم؟' });
  await sheet.getByRole('button', { name: 'ثبت برای ۲ تراکنش' }).click();
  await expect(sheet.getByRole('status')).toHaveText('دسته‌اش رو انتخاب کن.');
  await sheet.getByRole('button', { name: 'سلامت', exact: true }).click();
  await sheet.getByRole('button', { name: 'ثبت برای ۲ تراکنش' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('۲ تراکنش رفت توی «سلامت»');
  await expect(fruit).toContainText('سلامت');
  await expect(taxi).toContainText('سلامت');
  await expect(bread).toContainText('خواربار');
  await expect(page.getByRole('tab', { name: 'دفتر' })).toBeVisible();

  // Without touch: Shift+Enter on a row, then the day's own tick for the rest of it.
  await bread.focus();
  await page.keyboard.press('Shift+Enter');
  await expect(count).toHaveText('۱ تراکنش انتخاب شده');
  await page.getByRole('checkbox', { name: 'همهٔ امروز' }).click();
  await expect(count).toHaveText('۳ تراکنش انتخاب شده');

  // The bin asks in words that count; the notice after it is the undo.
  await bar.getByRole('button', { name: 'حذف ۳ تراکنش' }).click();
  await bar.getByRole('button', { name: '۳ تراکنش پاک می‌شه. برای حذف دوباره بزن' }).click();
  await expect(page.getByRole('status')).toContainText('۳ تراکنش پاک شد');
  await expect(list.locator('.txn-row')).toHaveCount(0);
  await page.getByRole('button', { name: 'برگردون' }).click();
  await expect(list.locator('.txn-row')).toHaveCount(3);
  await expect(fruit).toContainText('سلامت');

  // Back leaves the mode and nothing else: still دفتر, the rows unpicked.
  await fruit.click({ modifiers: ['Shift'] });
  await expect(count).toHaveText('۱ تراکنش انتخاب شده');
  await page.goBack();
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'دفتر' })).toBeVisible();
  await expect(fruit).not.toHaveAttribute('aria-checked');
});

test('نمایش مبلغ‌ها previews both formats and keeps the ledger choice across reloads and unit changes', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await onboard(page);
  await addManual(page, '145800', 'نانوایی', 'خواربار');
  const home = page.getByRole('tab', { name: 'خانه' });
  const ledger = page.getByRole('tab', { name: 'دفتر' });
  const row = page.getByRole('button', { name: /نانوایی/ });
  const settings = page.getByRole('button', { name: 'تنظیمات' });
  const format = page.getByRole('button', { name: /نمایش مبلغ‌ها/ });
  const picker = page.getByRole('dialog', { name: 'نمایش مبلغ‌ها' });
  const back = page.getByRole('button', { name: 'برگشت', exact: true });

  await ledger.click();
  await expect(row).toContainText(signed('−۱۴۵٫۸', 'هزار'));
  await home.click();
  await settings.click();
  await expect(format).toContainText('خلاصه');
  await format.click();
  await expect(picker.getByRole('radio', { name: /خلاصه/ })).toBeChecked();
  await expect(picker.getByRole('radio', { name: /خلاصه/ })).toContainText('۱۴۵٫۸ هزار تومان');
  const full = picker.getByRole('radio', { name: /عدد کامل/ });
  await expect(full).toContainText('۱۴۵٬۸۰۰ تومان');
  await full.click();
  await expect(format).toContainText('عدد کامل');
  await back.click();
  await ledger.click();
  await expect(row).toContainText(signed('−۱۴۵٬۸۰۰', 'تومان'));

  await page.goto('/?tab=LEDGER');
  await expect(row).toContainText(signed('−۱۴۵٬۸۰۰', 'تومان'));
  await page.getByRole('tab', { name: 'گزارش' }).click();
  const spending = page.getByRole('button', { name: /تراکنش‌های خرج/ });
  await expect(spending.locator('.rp-side-figure')).toContainText('۱۴۵٬۸۰۰');
  await expect(spending.locator('.rp-side-exact')).toHaveText('تومان');
  await home.click();
  await settings.click();
  await page.getByRole('button', { name: /واحد پول/ }).click();
  await page.getByRole('radio', { name: 'ریال' }).click();
  await back.click();
  await ledger.click();
  await expect(row).toContainText(signed('−۱٬۴۵۸٬۰۰۰', 'ریال'));
  await home.click();
  await settings.click();
  await format.click();
  await expect(full).toBeChecked();
  await expect(full).toContainText('۱٬۴۵۸٬۰۰۰ ریال');
  await picker.getByRole('radio', { name: /خلاصه/ }).click();
  await back.click();
  await ledger.click();
  await expect(row).toContainText(signed('−۱٫۴', 'میلیون'));
});

test('نمایش مبلغ‌ها keeps long grouped amounts readable on a narrow phone with large text', async ({ page }) => {
  const fits = async (target: Locator) => {
    await expect(target).toBeVisible();
    await expect.poll(() => target.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  };
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await onboard(page);
  await addManual(page, '9876543210987', 'خرید', 'خواربار');
  await page.getByRole('button', { name: 'تنظیمات' }).click();
  await page.getByRole('button', { name: /ظاهر برنامه/ }).click();
  const larger = page.getByRole('button', { name: 'بزرگ‌تر' });
  for (let i = 0; i < 3; i++) await larger.click();
  await page.keyboard.press('Escape');
  const format = page.getByRole('button', { name: /نمایش مبلغ‌ها/ });
  await format.click();
  await page.getByRole('radio', { name: /عدد کامل/ }).click();
  await expect(format).toContainText('عدد کامل');
  await fits(format.locator('.set-title'));
  await page.getByRole('button', { name: 'برگشت', exact: true }).click();

  await page.getByRole('tab', { name: 'دفتر' }).click();
  const purchase = page.getByRole('button', { name: /خرید/ });
  await expect(purchase).toContainText(signed('−۹٬۸۷۶٬۵۴۳٬۲۱۰٬۹۸۷', 'تومان'));
  await fits(purchase);
  await purchase.click();
  await fits(page.locator('.txn-figure'));
  await page.getByRole('button', { name: 'برگشت', exact: true }).click();
  await page.getByRole('tab', { name: 'گزارش' }).click();
  const spending = page.getByRole('button', { name: /تراکنش‌های خرج/ });
  await fits(spending.locator('.rp-side-figure'));
  const category = page.locator('.rp-share-row:visible').filter({ hasText: 'خواربار' });
  await fits(category.locator('.rp-share-name'));
  await fits(category.locator('.rp-share-amount'));

  await page.getByRole('tab', { name: 'دارایی' }).click();
  await page.getByRole('button', { name: 'اضافه کردن دارایی' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /پول نقد/ }).click();
  const cash = page.getByRole('dialog', { name: 'پول نقد' });
  await cash.getByRole('textbox', { name: /^چقدر .* داری؟$/ }).pressSequentially('9876543210987');
  await cash.getByRole('button', { name: 'ذخیره', exact: true }).click();
  await expect(cash).toHaveCount(0);
  await fits(page.locator('.row-amount:visible'));
  await fits(page.locator('.hero-total:visible'));
  await page.getByRole('tab', { name: 'خانه' }).click();
  await fits(page.locator('.hero-total:visible'));
  await expect(page.locator('.home-hero .full:visible')).toHaveCount(0);
});

test('a tenth of a Toman is typed, kept and edited, never read as a tenfold amount', async ({ page }) => {
  await onboard(page);
  // A whole-number field dropped the ٫ and filed this as 123,456 Toman.
  await addManual(page, '12345.6', 'نانوایی', 'خواربار');
  await page.getByRole('tab', { name: 'دفتر' }).click();
  await page.getByRole('button').filter({ hasText: 'نانوایی' }).click();
  await page.getByRole('button', { name: 'ویرایش تراکنش' }).click();
  const amount = page.getByRole('dialog', { name: 'ویرایش تراکنش' }).getByRole('textbox', { name: 'مبلغ به تومان' });
  await expect(amount).toHaveValue('۱۲٬۳۴۵٫۶');
  await amount.evaluate((el: HTMLInputElement) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
  await amount.press('Backspace');
  await amount.pressSequentially('7');
  await expect(amount).toHaveValue('۱۲٬۳۴۵٫۷');
});

test('a sheet with something typed asks before a stray tap, Escape or back throws it away', async ({ page }) => {
  await onboard(page);
  const sheet = page.getByRole('dialog', { name: 'تراکنش دستی' });
  const question = page.getByRole('dialog', { name: 'بدون ذخیره ببندیم؟' });
  // The scrim's corner: the sheet covers the rest of it.
  const scrim = () => page.locator('.scrim').first().click({ position: { x: 8, y: 8 } });

  await page.getByRole('button', { name: 'تراکنش دستی' }).click();
  const amount = sheet.getByRole('textbox', { name: 'مبلغ به تومان' });
  await amount.pressSequentially('۲۵۰۰۰۰');
  await scrim();
  await expect(question).toContainText('هرچی اینجا نوشتی یا عوض کردی پاک می‌شه.');
  await expect(question.getByRole('button', { name: 'بمونه' })).toBeFocused();
  await question.getByRole('button', { name: 'بمونه' }).click();
  await expect(question).toHaveCount(0);
  await expect(amount).toHaveValue('۲۵۰٬۰۰۰');

  // The browser's back is the phone's: it asks too, and put away, the question's answer is «بمونه».
  await page.goBack();
  await expect(question).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(amount).toHaveValue('۲۵۰٬۰۰۰');

  await page.keyboard.press('Escape');
  await question.getByRole('button', { name: 'بستن بدون ذخیره' }).click();
  await expect(question).toHaveCount(0);
  await expect(sheet).toHaveCount(0);

  // Nothing typed: the scrim closes it at once, as it always did.
  await page.getByRole('button', { name: 'تراکنش دستی' }).click();
  await expect(sheet).toBeVisible();
  await scrim();
  await expect(sheet).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await page.getByRole('tab', { name: 'دفتر' }).click();
  await expect(page.getByText('هنوز هیچ تراکنشی نیست')).toBeVisible();
});

test('a pasted bank message lands in دفتر and sets the account balance', async ({ page }) => {
  const message = corpus('mellat.json', 'mellat-6104-withdrawal-with-balance');
  await onboard(page, `/#paste=${encodeURIComponent(message)}`);
  const sheet = page.getByRole('dialog', { name: 'پیامک بانک' });
  await expect(sheet.getByRole('textbox', { name: 'متن پیامک' })).toHaveValue(message);
  await expect(sheet).toContainText('مانده بعد از تراکنش');
  await sheet.getByRole('radio', { name: 'بانک ملت' }).click();
  await sheet.getByRole('button', { name: 'ثبت', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('پیامک ثبت شد');
  await page.getByRole('tab', { name: 'دفتر' }).click();
  await expect(page.getByRole('button', { name: /^بانک ملت/ })).toContainText(signed('−۴۹۶', 'هزار'));
  await page.getByRole('tab', { name: 'دارایی' }).click();
  const bank = page.getByRole('button').filter({ hasText: 'حساب‌های بانکی' });
  await expect(bank).toContainText('۱۹۹٫۰۸ میلیون');
  await bank.click();
  const accounts = page.getByRole('dialog', { name: 'حساب‌های بانکی' });
  // One row an account; its tools live on its own page, so the sheet carries no switch and no delete.
  const row = accounts.getByRole('button', { name: /بانک ملت/ });
  await expect(row).toContainText('۱۹۹٫۰۸ میلیون');
  await expect(row).toContainText('همین الان');
  await expect(accounts.getByRole('switch')).toHaveCount(0);
  await row.click();
  // The sheet goes as the page comes.
  await expect(accounts).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'بانک ملت' })).toBeVisible();
  await expect(page.getByRole('switch', { name: /توی جمع حساب بشه/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'اصلاح موجودی' }).click();
  await page.getByRole('textbox', { name: 'موجودی به تومان' }).pressSequentially('250500000');
  await page.getByRole('button', { name: 'ذخیره موجودی' }).click();
  await expect(page.locator('.bank-figure')).toContainText('۲۵۰٫۵۰ میلیون');
  // Two taps: the first only says what goes.
  await page.getByRole('button', { name: 'حذف حساب' }).click();
  await expect(page.getByRole('button', { name: 'موجودیش از صفر شروع می‌شه؛ برای حذف دوباره بزن' })).toBeVisible();
  // Back lands where the sheet was opened from, with the figure she wrote.
  await page.getByRole('button', { name: 'برگشت' }).click();
  await expect(bank).toContainText('۲۵۰٫۵۰ میلیون');
});

test('a one-time code is refused on the paste sheet', async ({ page }) => {
  await onboard(page, `/#paste=${encodeURIComponent(corpus('rejected.json', 'rejected-otp-from-a-real-bank-number'))}`);
  const sheet = page.getByRole('dialog', { name: 'پیامک بانک' });
  await expect(sheet.getByRole('textbox', { name: 'متن پیامک' })).toHaveAttribute('aria-invalid', 'true');
  await expect(sheet).toContainText('این پیامک تراکنش بانکی نیست، یا رمز یک‌بارمصرفه.');
  await sheet.getByRole('radio', { name: 'بانک ملت' }).click();
  await sheet.getByRole('button', { name: 'ثبت', exact: true }).click();
  await expect(sheet).toBeVisible();
  // A bank picked is something to lose, so Escape asks first.
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'بدون ذخیره ببندیم؟' }).getByRole('button', { name: 'بستن بدون ذخیره' }).click();
  await page.getByRole('tab', { name: 'دفتر' }).click();
  await expect(page.getByText('هنوز هیچ تراکنشی نیست')).toBeVisible();
});

test('two messages pasted as one are refused on the paste sheet', async ({ page }) => {
  const pair = `${corpus('saderat.json', 'saderat-paya-deposit-trailing-plus')}\n${corpus('saderat.json', 'saderat-pos-purchase-trailing-minus')}`;
  await onboard(page, `/#paste=${encodeURIComponent(pair)}`);
  const sheet = page.getByRole('dialog', { name: 'پیامک بانک' });
  await expect(sheet.getByRole('textbox', { name: 'متن پیامک' })).toHaveAttribute('aria-invalid', 'true');
  await expect(sheet).toContainText('این بیشتر از یک پیامکه. هر بار فقط یکی رو بچسبون.');
  await sheet.getByRole('radio', { name: 'بانک صادرات' }).click();
  await sheet.getByRole('button', { name: 'ثبت', exact: true }).click();
  await expect(sheet).toBeVisible();
});

test("a shortcut's bundle is filed under each sender's bank without the sheet, once, and only with this browser's key", async ({ page }) => {
  const bundle = [
    `#muchtoman 6104\n${corpus('mellat.json', 'mellat-6104-withdrawal-with-balance')}`,
    // Exercise Dima's sender lookup with known Mellat bodies.
    `#muchtoman +9815560001\n${corpus('mellat.json', 'mellat-glued-labels-no-unit')}`,
    `#muchtoman +98500092000\n${corpus('mellat.json', 'mellat-6104-interest-deposit')}`,
    `#muchtoman 98700719\n${corpus('saderat.json', 'saderat-paya-deposit-trailing-plus')}`,
    `#muchtoman 0999 992 0000\n${corpus('rejected.json', 'rejected-otp-from-a-real-bank-number')}`,
  ].join('\n');
  await onboard(page);
  // Any page can open this address with made-up messages: without the key they wait for her tap.
  await page.goto(`/#paste=${encodeURIComponent(bundle)}`);
  const sheet = page.getByRole('dialog', { name: 'پیامک بانک' });
  await expect(sheet).toContainText('کلید این مرورگر رو نداشت');
  await sheet.getByRole('button', { name: 'انصراف' }).click();
  const address = await shortcutAddress(page);
  // Every sender known: the Shortcut runs on its own, so nothing waits for a tap.
  await page.goto(`${address}${encodeURIComponent(bundle)}`);
  await expect(page.getByRole('status')).toContainText('۴ پیامک ثبت شد');
  await expect(sheet).toHaveCount(0);
  await page.goto(`${address}${encodeURIComponent(bundle)}`);
  await expect(page.getByRole('status')).toContainText('پیامک تازه‌ای نبود');
});

test("a sender no table knows is asked once, then filed like the rest", async ({ page }) => {
  // A bank's number saved as a contact reaches the Shortcut as the contact's name.
  const first = `#muchtoman Bankino\n${corpus('mellat.json', 'mellat-6104-withdrawal-with-balance')}`;
  const next = `#muchtoman Bankino\n${corpus('saderat.json', 'saderat-paya-deposit-trailing-plus')}`;
  await onboard(page);
  await page.goto(`/#paste=${encodeURIComponent(first)}`);
  const sheet = page.getByRole('dialog', { name: 'پیامک بانک' });
  await expect(sheet).toContainText(/پیام‌های \u2068Bankino\u2069 از کدوم بانکه؟/);
  // Not answered by the last bank she used: that answer would be kept for good.
  await expect(sheet.getByRole('radio', { checked: true })).toHaveCount(0);
  await sheet.getByRole('radio', { name: 'بانک ملت' }).click();
  await sheet.getByRole('button', { name: 'ثبت', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('۱ پیامک ثبت شد');
  await page.goto(`${await shortcutAddress(page)}${encodeURIComponent(next)}`);
  await expect(page.getByRole('status')).toContainText('۱ پیامک ثبت شد');
  await expect(sheet).toHaveCount(0);

  await page.getByRole('button', { name: 'تنظیمات' }).click();
  await page.getByRole('button', { name: 'پیامک‌های بانک' }).click();
  await page.getByRole('button', { name: /^شماره‌های بانک در میان‌بر/ }).click();
  const guide = page.getByRole('dialog', { name: 'پیامک‌ها خودکار' });
  await expect(guide.locator('.detail-row').filter({ hasText: 'Bankino' })).toContainText('بانک ملت');
  await guide.getByText('بستن', { exact: true }).click();
  await expect(guide).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'پیامک‌های بانک' })).toBeVisible();
});

test('a budget counts this month against its cap', async ({ page }) => {
  await onboard(page);
  await addManual(page, '250000', 'میوه‌فروشی', 'خواربار');
  await addToFuture(page, 'بودجه');
  const sheet = page.getByRole('dialog', { name: 'بودجهٔ تازه' });
  await sheet.getByRole('button', { name: 'خواربار', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'سقف خرج به تومان' }).fill('1000000');
  await sheet.getByRole('button', { name: 'ذخیره بودجه' }).click();
  await expect(sheet).toHaveCount(0);
  const card = page.getByRole('button', { name: /^خواربار،/ });
  await expect(card).toContainText('۲۵۰ هزار از ۱ میلیون');
  await expect(card).toContainText('۲۵٪');
});

test('the bin beside a save asks in words, and reaching back for the save stands it down', async ({ page }) => {
  await onboard(page);
  await addToFuture(page, 'بودجه');
  const fresh = page.getByRole('dialog', { name: 'بودجهٔ تازه' });
  // Nothing to delete yet, so the save has its row to itself.
  await expect(fresh.locator('.bin')).toHaveCount(0);
  await fresh.getByRole('button', { name: 'خواربار', exact: true }).click();
  await fresh.getByRole('textbox', { name: 'سقف خرج به تومان' }).fill('1000000');
  await fresh.getByRole('button', { name: 'ذخیره بودجه' }).click();
  const card = page.getByRole('button', { name: /^خواربار،/ });
  await card.click();
  const sheet = page.getByRole('dialog', { name: 'ویرایش بودجه' });
  const save = sheet.getByRole('button', { name: 'ذخیره تغییرات' });
  // One height for the whole foot: the bin is exactly as tall as the save, and so is the question.
  const tall = async (l: Locator) => (await l.boundingBox())!.height;
  const height = await tall(save);
  expect(await tall(sheet.getByRole('button', { name: 'حذف این بودجه' }))).toBe(height);
  await sheet.getByRole('button', { name: 'حذف این بودجه' }).click();
  // The question takes the save's place, in words; only the bin confirms it.
  const ask = sheet.getByText('مطمئنی؟ برای حذف دوباره بزن');
  await expect(ask).toBeVisible();
  await expect(save).toBeHidden();
  expect(await tall(ask)).toBe(height);
  // A thumb going back for the save lands on the words: that is a tap elsewhere, and nothing is lost.
  await ask.click();
  await expect(save).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'حذف این بودجه' })).toBeVisible();
  await sheet.getByRole('button', { name: 'حذف این بودجه' }).click();
  await sheet.getByRole('button', { name: 'مطمئنی؟ برای حذف دوباره بزن' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(card).toHaveCount(0);
});

test('a budget barely touched says «<۱٪», the mark left of its digit, and in words to a screen reader', async ({ page }) => {
  await onboard(page);
  await addManual(page, '5000', 'نون', 'خواربار');
  await addToFuture(page, 'بودجه');
  const sheet = page.getByRole('dialog', { name: 'بودجهٔ تازه' });
  await sheet.getByRole('button', { name: 'خواربار', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'سقف خرج به تومان' }).fill('1000000');
  await sheet.getByRole('button', { name: 'ذخیره بودجه' }).click();
  await expect(sheet).toHaveCount(0);
  const card = page.getByRole('button', { name: /^خواربار،/ });
  const percent = card.locator('.plan-percent');
  await expect(percent).toHaveText('\u2066<۱٪\u2069');
  await expect(card).toHaveAccessibleName(/کمتر از ۱ درصد\./);
  // Laid out by the browser, not just typed: in this right-to-left card the «<» is drawn on the left
  // of its «۱», pointing at nothing — bare, it would be mirrored and set after the figure.
  const left = await percent.evaluate((el) => {
    const text = el.firstChild as Text;
    const at = (ch: string): number => {
      const range = document.createRange();
      range.setStart(text, text.data.indexOf(ch));
      range.setEnd(text, text.data.indexOf(ch) + 1);
      return range.getBoundingClientRect().left;
    };
    return at('<') < at('۱');
  });
  expect(left).toBe(true);
});

test('a bill has no count to ask and says this month\'s on its card', async ({ page }) => {
  await onboard(page);
  await addToFuture(page, 'قسط یا خرج ثابت');
  await page.getByRole('dialog', { name: 'قسط تازه' }).getByRole('radio', { name: 'خرج ثابت' }).click();
  const sheet = page.getByRole('dialog', { name: 'خرج ثابت تازه' });
  await expect(sheet.getByText('چند قسط مونده؟')).toHaveCount(0);
  await sheet.getByRole('textbox', { name: 'خرجِ چی؟' }).fill('اجاره');
  await sheet.getByRole('textbox', { name: 'مبلغ هر ماه به تومان' }).pressSequentially('8000000');
  // The day defaults to today's, so the first is due today.
  await expect(sheet).toContainText('بعد هر ماه همین روز تا وقتی پاکش کنی.');
  await sheet.getByRole('button', { name: 'ذخیره خرج ثابت' }).click();
  await expect(sheet).toHaveCount(0);
  const card = page.getByRole('button', { name: /^اجاره/ });
  await expect(card).toContainText('ماهی ۸ میلیون تومان');
  await expect(card).toContainText('سررسید این ماه امروزه.');
  await expect(card).not.toContainText('قسط مونده');
});

test('a yearly bill is asked its date, and is silent in the months between', async ({ page }) => {
  await onboard(page);
  await addToFuture(page, 'قسط یا خرج ثابت');
  await page.getByRole('dialog', { name: 'قسط تازه' }).getByRole('radio', { name: 'خرج ثابت' }).click();
  const sheet = page.getByRole('dialog', { name: 'خرج ثابت تازه' });
  await sheet.getByRole('textbox', { name: 'خرجِ چی؟' }).fill('بیمه ماشین');
  await sheet.getByRole('radio', { name: 'سالانه' }).click();
  await expect(sheet.getByText('چندمِ هر ماه سررسیده؟')).toHaveCount(0);
  await sheet.getByRole('textbox', { name: 'مبلغ هر سال به تومان' }).pressSequentially('12000000');
  // A day already gone is refused in words; the last year the field reads is always still to come.
  const date = sheet.getByRole('textbox', { name: 'تاریخ سررسید' });
  await date.pressSequentially('14000101');
  await date.blur();
  await expect(sheet).toContainText('این روز گذشته.');
  await date.fill('');
  await date.pressSequentially('14990515');
  await expect(sheet).toContainText('اولین سررسید ۱۵ مرداد ۱۴۹۹، بعد هر سال همین روز تا وقتی پاکش کنی.');
  await sheet.getByRole('button', { name: 'ذخیره خرج ثابت' }).click();
  await expect(sheet).toHaveCount(0);
  const card = page.getByRole('button', { name: /^بیمه ماشین/ });
  await expect(card).toContainText('سالی ۱۲ میلیون تومان');
  await expect(card).toContainText('اولین سررسید: ۱۵ مرداد ۱۴۹۹');
  await expect(page.getByRole('button', { name: /تقویم سررسیدها/ })).toContainText('این ماه سررسیدی نداری');
});

test('a received cheque needs no account, says it is one, and is in no sum of what she owes', async ({ page }) => {
  await onboard(page);
  await addToFuture(page, 'چک');
  const sheet = page.getByRole('dialog', { name: 'چک تازه' });
  // One she writes is drawn on an account, and there is none here yet.
  await expect(sheet.getByRole('button', { name: 'اضافه کردن بانک' })).toBeVisible();
  await sheet.getByRole('radio', { name: 'چکی که گرفتم' }).click();
  await expect(sheet.getByRole('button', { name: 'اضافه کردن بانک' })).toHaveCount(0);
  await sheet.getByRole('textbox', { name: 'مبلغ چک به تومان' }).pressSequentially('40000000');
  // Today, as the field would have it typed.
  const today = await page.evaluate(() => new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).reduce<Record<string, string>>((parts, p) => ({ ...parts, [p.type]: p.value }), {}));
  await sheet.getByRole('textbox', { name: 'تاریخ چک' }).pressSequentially(`${today.year}${today.month}${today.day}`);
  await sheet.getByRole('textbox', { name: 'اختیاری؛ مثلاً آقای رضایی' }).fill('علی');
  await sheet.getByRole('button', { name: 'ذخیره چک' }).click();
  await expect(sheet).toHaveCount(0);
  const row = page.locator('.cheque-row');
  await expect(row).toContainText('چک دریافتی «علی»');
  await expect(row).toContainText('امروز');
  await expect(row).not.toContainText('موجودی حساب');
  const door = page.getByRole('button', { name: /تقویم سررسیدها/ });
  await expect(door).toContainText('این ماه ۱ چک دریافتی داری');
  await door.click();
  await expect(page.getByText('۱ چک دریافتی، ۴۰ میلیون تومان.')).toBeVisible();
  await expect(page.getByText(/تا پرداخت شده\./)).toHaveCount(0);
});

test('home\'s month splits the income into spent, the bill still due and what is left', async ({ page }) => {
  await onboard(page);
  await page.getByRole('button', { name: 'تراکنش دستی' }).click();
  const txn = page.getByRole('dialog', { name: 'تراکنش دستی' });
  await txn.getByRole('textbox', { name: 'مبلغ به تومان' }).pressSequentially('۲۵۰۰۰۰');
  await txn.getByRole('button', { name: 'خواربار', exact: true }).click();
  await txn.getByRole('button', { name: 'ثبت تراکنش' }).click();
  await expect(txn).toHaveCount(0);
  await addToFuture(page, 'قسط یا خرج ثابت');
  await page.getByRole('dialog', { name: 'قسط تازه' }).getByRole('radio', { name: 'خرج ثابت' }).click();
  const sheet = page.getByRole('dialog', { name: 'خرج ثابت تازه' });
  await sheet.getByRole('textbox', { name: 'خرجِ چی؟' }).fill('اجاره');
  await sheet.getByRole('textbox', { name: 'مبلغ هر ماه به تومان' }).pressSequentially('8000000');
  await sheet.getByRole('button', { name: 'ذخیره خرج ثابت' }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('tab', { name: 'خانه' }).click();
  const card = page.getByRole('button', { name: /^این ماه:/ });
  // No income yet: the amounts with no share of anything, no bar, and the words say why.
  await expect(card).toContainText('این ماه هنوز درآمدی ثبت نشده.');
  await expect(card.locator('.income-bar')).toHaveCount(0);
  expect(await card.getAttribute('aria-label'))
    .toContain('خرج تا امروز ۲۵۰ هزار تومان؛ خرج ثابت تا آخر ماه ۸ میلیون تومان. این ماه هنوز درآمدی ثبت نشده.');

  // The salary comes in: 250 thousand spent, the 8 million rent due today, 1.75 million left (truncated).
  await page.getByRole('button', { name: 'تراکنش دستی' }).click();
  await txn.getByRole('radio', { name: 'دخل' }).click();
  await txn.getByRole('textbox', { name: 'مبلغ به تومان' }).pressSequentially('10000000');
  await txn.getByRole('button', { name: 'حقوق', exact: true }).click();
  await txn.getByRole('button', { name: 'ثبت تراکنش' }).click();
  await expect(txn).toHaveCount(0);
  // Whole percents that add up to ۱۰۰: ۲٫۵ / ۸۰ / ۱۷٫۵, the tied half point to the smaller part.
  await expect.poll(() => card.getAttribute('aria-label')).toContain('درآمد ۱۰ میلیون تومان؛ '
    + 'خرج تا امروز ۲۵۰ هزار تومان، ۳ درصد؛ خرج ثابت تا آخر ماه ۸ میلیون تومان، ۸۰ درصد؛ می‌مونه ۱٫۷ میلیون تومان، ۱۷ درصد.');
  await expect(card.locator('.income-parts > span')).toHaveCount(3);
  await expect(card.locator('.income-ends')).toHaveCount(0);
  await expect(card.locator('.income-row.left')).toContainText('۱۷٪');
  await expect(card).not.toContainText('درآمدی ثبت نشده');
});

test('a bill in dollars is priced at today\'s rate and says both', async ({ page }) => {
  await onboard(page);
  await addToFuture(page, 'قسط یا خرج ثابت');
  await page.getByRole('dialog', { name: 'قسط تازه' }).getByRole('radio', { name: 'خرج ثابت' }).click();
  const sheet = page.getByRole('dialog', { name: 'خرج ثابت تازه' });
  await sheet.getByRole('textbox', { name: 'خرجِ چی؟' }).fill('چت‌جی‌پی‌تی');
  // Toman is the default; the dollar is a chip beside the amount, priced by the stubbed 60,000.
  await expect(sheet.getByRole('radio', { name: 'تومان' })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('radio', { name: 'دلار آمریکا' }).click();
  await sheet.getByRole('textbox', { name: 'مبلغ هر ماه به دلار' }).pressSequentially('20');
  await expect(sheet).toContainText('الان حدود ۱٫۲ میلیون تومان؛ با نرخ هر روز دوباره حساب می‌شه.');
  await sheet.getByRole('button', { name: 'ذخیره خرج ثابت' }).click();
  await expect(sheet).toHaveCount(0);
  const card = page.getByRole('button', { name: /^چت‌جی‌پی‌تی/ });
  await expect(card).toContainText('ماهی ۲۰ دلار آمریکا، حدود ۱٫۲ میلیون تومان');
  await expect(card).toContainText('سررسید این ماه امروزه.');
});

test('a goal in dollars is asked in dollars, counted day by day, and says today\'s Toman', async ({ page }) => {
  await onboard(page);
  await addToFuture(page, 'هدف');
  const sheet = page.getByRole('dialog', { name: 'هدف تازه' });
  await sheet.getByRole('textbox', { name: 'مثلاً سفر، یا پیش‌پرداخت خونه' }).fill('سفر');
  await expect(sheet).toContainText('چقدر، به تومان');
  await sheet.getByRole('radio', { name: 'دلار آمریکا' }).click();
  await expect(sheet).toContainText('چقدر، به دلار');
  await sheet.getByRole('textbox', { name: 'مبلغ هدف به دلار' }).pressSequentially('5000');
  await expect(sheet).toContainText('الان حدود ۳۰۰ میلیون تومان؛ با نرخ هر روز دوباره حساب می‌شه.');
  await expect(sheet).toContainText('پس‌انداز هر روز با نرخ همون روز به دلار آمریکا حساب می‌شه.');
  await sheet.getByRole('button', { name: 'ذخیره هدف' }).click();
  await expect(sheet).toHaveCount(0);
  const card = page.getByRole('button', { name: /^سفر/ });
  await expect(card).toContainText('از ۵٬۰۰۰ دلار آمریکا');
  await expect(card).toContainText('دلار آمریکا، حدود');
  // Opened again, it is still in dollars.
  await card.click();
  const editing = page.getByRole('dialog', { name: 'ویرایش هدف' });
  await expect(editing.getByRole('radio', { name: 'دلار آمریکا' })).toHaveAttribute('aria-checked', 'true');
  await expect(editing.getByRole('textbox', { name: 'مبلغ هدف به دلار' })).toHaveValue(/۵/);
});

test('a cap in dollars is priced today, and its card says both', async ({ page }) => {
  await onboard(page);
  await addManual(page, '250000', 'میوه‌فروشی', 'خواربار');
  await addToFuture(page, 'بودجه');
  const sheet = page.getByRole('dialog', { name: 'بودجهٔ تازه' });
  await sheet.getByRole('button', { name: 'خواربار', exact: true }).click();
  await sheet.getByRole('radio', { name: 'دلار آمریکا' }).click();
  await sheet.getByRole('textbox', { name: 'سقف خرج به دلار' }).pressSequentially('50');
  await expect(sheet).toContainText('الان حدود ۳ میلیون تومان؛ با نرخ هر روز دوباره حساب می‌شه.');
  await sheet.getByRole('button', { name: 'ذخیره بودجه' }).click();
  await expect(sheet).toHaveCount(0);
  const card = page.getByRole('button', { name: /^خواربار،/ });
  await expect(card).toContainText('۲۵۰ هزار از ۳ میلیون');
  await expect(card).toContainText('۸٪');
  await expect(card).toContainText('سقف: ۵۰ دلار آمریکا، حدود ۳ میلیون تومان');
});

test('a loan with a rate splits each payment and says roughly what settling early costs', async ({ page }) => {
  await onboard(page);
  await addToFuture(page, 'قسط یا خرج ثابت');
  const sheet = page.getByRole('dialog', { name: 'قسط تازه' });
  await sheet.getByRole('textbox', { name: 'مثلاً گوشی، یا وام خونه' }).fill('وام');
  await sheet.getByRole('textbox', { name: 'مبلغ هر قسط به تومان' }).pressSequentially('1000000');
  await sheet.getByRole('textbox', { name: 'چند قسط مونده؟' }).fill('12');
  // Empty, the field says what that means; filled, the loan it implies (InstallmentsTest's example).
  await expect(sheet).toContainText('اختیاریه. خالی بمونه، سود و اصل قسط‌ها جدا حساب نمی‌شه');
  await sheet.getByRole('textbox', { name: 'سود سالانه به درصد' }).fill('24');
  await expect(sheet).toContainText('یعنی وامی حدود ۱۰٫۵ میلیون تومان، با ۱٫۴ میلیون تومان سود.');
  await sheet.getByRole('button', { name: 'ذخیره قسط' }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: /^وام/ }).click();
  const plan = page.getByRole('dialog', { name: 'وام' });
  await expect(plan).toContainText('اصل ۷۸۸٫۴ هزار، سود ۲۱۱٫۵ هزار تومان');
  await expect(plan).toContainText('اصل بدهیِ مونده: ۱۰٫۵ میلیون تومان');
  await expect(plan).toContainText('تقریبی');
  await expect(plan).toContainText('سود کل قسط‌ها با سالی ۲۴٪: ۱٫۴ میلیون تومان');
});

test('a plan is edited in place from its sheet, its payment still linked and its first due locked', async ({ page }) => {
  await onboard(page);
  await addManual(page, '1000000', 'فروشگاه', 'خواربار');
  await addToFuture(page, 'قسط یا خرج ثابت');
  const add = page.getByRole('dialog', { name: 'قسط تازه' });
  await add.getByRole('textbox', { name: 'مثلاً گوشی، یا وام خونه' }).fill('گوشی');
  await add.getByRole('textbox', { name: 'مبلغ هر قسط به تومان' }).pressSequentially('1000000');
  await add.getByRole('textbox', { name: 'چند قسط مونده؟' }).fill('3');
  await add.getByRole('button', { name: 'ذخیره قسط' }).click();
  await expect(add).toHaveCount(0);
  await page.getByRole('button', { name: /^گوشی/ }).click();
  const plan = page.getByRole('dialog', { name: 'گوشی' });
  await plan.getByRole('checkbox').first().check();
  await expect(plan).toContainText('پرداخت‌هایی که وصل کردی');

  await plan.getByRole('button', { name: 'ویرایش قسط' }).click();
  const edit = page.getByRole('dialog', { name: 'ویرایش قسط' });
  // A payment is linked: the day is not asked, and the sheet says why.
  await expect(edit).toContainText('چون پرداخت بهش وصل کردی، اولین سررسید دیگه عوض نمی‌شه');
  await expect(edit.getByText('چندمِ هر ماه سررسیده؟')).toHaveCount(0);
  await expect(edit.getByRole('textbox', { name: 'کلاً چند قسطه؟' })).toHaveValue('۳');
  await edit.getByRole('textbox', { name: 'مثلاً گوشی، یا وام خونه' }).fill('گوشی نو');
  await edit.getByRole('textbox', { name: 'کلاً چند قسطه؟' }).fill('5');
  await expect(edit).toContainText('با این تغییر، جمع کل قسط‌ها می‌شه ۵ میلیون تومان.');
  await edit.getByRole('button', { name: 'ذخیره تغییرات' }).click();
  // Back on the plan's own sheet, renamed, five long, the payment still on it.
  const edited = page.getByRole('dialog', { name: 'گوشی نو' });
  await expect(edited).toContainText('قسط اول پرداخت شد.');
  await expect(edited.getByRole('checkbox', { checked: true })).toHaveCount(1);
  await expect(edited).toContainText('قسط پنجم');
});

test('a plan\'s card shows the payment due and the next, and the due one opens the question that records it', async ({ page }) => {
  await onboard(page);
  await addManual(page, '1000000', 'فروشگاه', 'خواربار');
  await addToFuture(page, 'قسط یا خرج ثابت');
  const add = page.getByRole('dialog', { name: 'قسط تازه' });
  await add.getByRole('textbox', { name: 'مثلاً گوشی، یا وام خونه' }).fill('گوشی');
  await add.getByRole('textbox', { name: 'مبلغ هر قسط به تومان' }).pressSequentially('1000000');
  await add.getByRole('textbox', { name: 'چند قسط مونده؟' }).fill('3');
  await add.getByRole('button', { name: 'ذخیره قسط' }).click();
  await expect(add).toHaveCount(0);

  // Nothing paid yet: the first is due, the second follows, and nothing on the card ticks it.
  await expect(page.locator('.inst-pay:not(.current)')).toContainText('بعدی');
  await page.getByRole('button', { name: /^قسط اول، / }).click();
  const plan = page.getByRole('dialog', { name: 'گوشی' });
  // The question that records it comes first, ahead of the schedule; a transaction answers it.
  await expect(plan.getByRole('heading', { level: 3 }).first()).toHaveText('کدوم تراکنش پرداخت قسط اول بود؟');
  await plan.getByRole('checkbox').first().check();
  await expect(plan.getByRole('heading', { level: 3 }).first()).toHaveText('کدوم تراکنش پرداخت قسط دوم بود؟');
  await page.keyboard.press('Escape');
  await expect(plan).toHaveCount(0);
  // Linked, the window moves on: the first paid, the second due.
  await expect(page.locator('.inst-pay').first()).toContainText('پرداخت شد');
  await expect(page.getByRole('button', { name: /^قسط دوم، / })).toBeVisible();
});

test('the payment picker offers the likely rows, finds any other by a word or a figure, and keeps cash in reach', async ({ page }) => {
  await onboard(page);
  await addManual(page, '1000000', 'فروشگاه', 'خواربار');
  await addManual(page, '1050000', 'داروخانه', 'خواربار');
  await addManual(page, '300000', 'کافه', 'خواربار');
  await addManual(page, '250000', 'تاکسی', 'خواربار');
  await addToFuture(page, 'قسط یا خرج ثابت');
  const add = page.getByRole('dialog', { name: 'قسط تازه' });
  await add.getByRole('textbox', { name: 'مثلاً گوشی، یا وام خونه' }).fill('گوشی');
  await add.getByRole('textbox', { name: 'مبلغ هر قسط به تومان' }).pressSequentially('1000000');
  await add.getByRole('textbox', { name: 'چند قسط مونده؟' }).fill('3');
  await add.getByRole('button', { name: 'ذخیره قسط' }).click();
  await expect(add).toHaveCount(0);
  await page.getByRole('button', { name: /^گوشی/ }).click();
  const plan = page.getByRole('dialog', { name: 'گوشی' });

  // Unasked: the row of exactly the amount, said so, then the one within a tenth of it. Not the wall.
  await expect(plan).toContainText('هر کدوم رو تیک بزنی، مبلغش برای همین قسط حساب می‌شه.');
  const rows = plan.getByRole('checkbox');
  await expect(rows).toHaveCount(2);
  await expect(plan.locator('.pay-row').first()).toContainText('فروشگاه');
  await expect(plan.locator('.pay-row').first()).toContainText('همین مبلغ');
  await expect(plan.locator('.pay-row').nth(1)).toContainText('داروخانه');
  await expect(plan.locator('.pay-row').nth(1)).not.toContainText('همین مبلغ');

  // A word finds the rest, and so does a figure in her own digits.
  const search = plan.getByRole('textbox', { name: 'جستجوی تراکنش' });
  await search.fill('کافه');
  await expect(rows).toHaveCount(1);
  await expect(plan.locator('.pay-row')).toContainText('کافه');
  await search.fill('۲۵۰');
  await expect(plan.locator('.pay-row')).toContainText('تاکسی');

  // Nothing found is said, with the way on right under it.
  await search.fill('زعفران');
  await expect(rows).toHaveCount(0);
  // Her words sit in a bidi isolate, so the sentence is matched around them.
  await expect(plan).toContainText(/برای «.زعفران.» بین خرج‌هات چیزی پیدا نشد\. اگه نقدی یا از جای دیگه دادی، همین‌جا ثبتش کن\./);
  await expect(plan.getByRole('button', { name: 'نقدی یا از جای دیگه دادم' })).toBeVisible();
  await plan.getByRole('button', { name: 'پاک کردن جستجو' }).click();
  await expect(rows).toHaveCount(2);

  // A found row ticked: the words are done with, the payment is listed as linked, and a part payment
  // leaves the question on the same due, saying what is left of it.
  await search.fill('تاکسی');
  await rows.click();
  await expect(search).toHaveValue('');
  await expect(plan.getByRole('heading', { level: 3 }).first()).toHaveText('کدوم تراکنش پرداخت قسط اول بود؟');
  await expect(plan).toContainText('۲۵۰ هزار تومان از این قسط پرداخت شده، ۷۵۰ هزار تومان مونده.');
  await expect(plan.getByRole('checkbox', { checked: true })).toHaveCount(1);
  await expect(plan.locator('.pay-row').filter({ has: page.getByRole('checkbox', { checked: true }) })).toContainText('تاکسی');
});

test('an installment amount focused as the add menu closes keeps every digit', async ({ page }) => {
  await onboard(page);
  // Focus the field on insertion, before the previous sheet's after-paint cleanup can run.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const field = document.querySelector<HTMLInputElement>('input[aria-label="مبلغ هر قسط به تومان"]');
      if (!field) return;
      observer.disconnect();
      field.focus();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await addToFuture(page, 'قسط یا خرج ثابت');
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const amount = page.getByRole('textbox', { name: 'مبلغ هر قسط به تومان' });
  await expect(amount).toBeFocused();
  await page.keyboard.type('1000000');
  await expect(amount).toHaveValue('۱٬۰۰۰٬۰۰۰');
});

test('a payment paid by hand is filed from the plan\'s sheet and counted as paid; backing out writes nothing', async ({ page }) => {
  await onboard(page);
  await addToFuture(page, 'قسط یا خرج ثابت');
  const form = page.getByRole('dialog', { name: 'قسط تازه' });
  await form.getByRole('textbox', { name: 'مثلاً گوشی، یا وام خونه' }).fill('گوشی');
  await form.getByRole('textbox', { name: 'مبلغ هر قسط به تومان' }).pressSequentially('1000000');
  await form.getByRole('textbox', { name: 'چند قسط مونده؟' }).fill('12');
  await form.getByRole('button', { name: 'ذخیره قسط' }).click();
  await expect(form).toHaveCount(0);

  await page.getByRole('button', { name: /^گوشی/ }).click();
  const plan = page.getByRole('dialog', { name: 'گوشی' });
  await expect(plan).toContainText('تراکنشی پیدا نشد که بخوره. اگه نقدی یا از جای دیگه دادی، همین‌جا ثبتش کن.');
  await plan.getByRole('button', { name: 'نقدی یا از جای دیگه دادم' }).click();
  const txn = page.getByRole('dialog', { name: 'تراکنش دستی' });
  await expect(txn).toContainText('با ثبتش، پرداخت «گوشی» حساب می‌شه.');
  await expect(txn.getByRole('textbox', { name: 'مبلغ به تومان' })).toHaveValue('۱٬۰۰۰٬۰۰۰');
  await expect(txn.getByRole('button', { name: 'قسط و وام، انتخاب‌شده' })).toBeVisible();
  await expect(txn.getByRole('textbox', { name: 'توضیحات' })).toHaveValue('گوشی');
  // A payment only ever leaves: no خرج/دخل to get wrong.
  await expect(txn.getByText('خرج بود یا دخل؟')).toHaveCount(0);

  // Backing out lands on the plan, with nothing written.
  await txn.getByRole('button', { name: 'انصراف' }).click();
  await expect(plan).toContainText('تراکنشی پیدا نشد که بخوره.');
  await expect(plan).not.toContainText('پرداخت‌هایی که وصل کردی');
  // Typed rows on disk; one only once the save below has run, so a cancel that wrote would leave two.
  const stored = () => page.evaluate(() => new Promise<number>((resolve) => {
    const open = indexedDB.open('muchtoman');
    open.onsuccess = () => {
      const count = open.result.transaction('local_v3').objectStore('local_v3').index('t').count('manual');
      count.onsuccess = () => { open.result.close(); resolve(count.result); };
    };
  }));
  expect(await stored()).toBe(0);

  // Saved, it is back on the plan as the first payment, and in دفتر once.
  await plan.getByRole('button', { name: 'نقدی یا از جای دیگه دادم' }).click();
  await txn.getByRole('button', { name: 'ثبت تراکنش' }).click();
  await expect(plan).toContainText('قسط اول پرداخت شد.');
  await expect(plan).toContainText('پرداخت‌هایی که وصل کردی');
  await expect(plan.getByRole('checkbox', { checked: true })).toHaveCount(1);
  await expect.poll(stored).toBe(1);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'دفتر' }).click();
  await expect(page.getByRole('button').filter({ hasText: signed('−۱', 'میلیون') })).toHaveCount(1);
});

test('joins a household and reads Android payloads that omit their defaults', async ({ page, context }) => {
  const hid = hex(16); const scope = `family:${hid}`; const raw = randomBytes(32); const maryam = hex(16); const now = Date.now();
  // What kotlinx writes with encodeDefaults=false: no `kind`, no field left at its default.
  const envelope = async (id: string, kind: string, plain: object) => ({
    id, scope, updatedAt: now, device: hex(16), kind, ownerMemberId: maryam, authorMemberId: maryam, deleted: false,
    ...(await sealed(raw, JSON.stringify(plain))),
  });
  const records = [
    await envelope(`member:${maryam}`, 'member', { memberId: maryam, name: 'مریم', sharesSms: true }),
    await envelope(`txn:${maryam}:${Buffer.from('m:1').toString('hex')}`, 'transaction',
      { ownerMemberId: maryam, at: now - 60_000, amountRial: 1234560, direction: 'out', merchant: 'نانوایی' }),
  ];
  await context.route('**/v1/**', (route) => {
    const request = route.request(); const url = new URL(request.url());
    if (url.pathname === '/v1/pair') {
      const { memberId, deviceId } = request.postDataJSON() as { memberId: string; deviceId: string };
      return route.fulfill({ json: { secret: hex(32), scopes: [scope], memberId, deviceId } });
    }
    if (url.pathname === '/v1/identity') return route.fulfill({ json: {} });
    if (url.pathname === '/v1/sync' && request.method() === 'POST') {
      return route.fulfill({ json: { seq: 1, accepted: (request.postDataJSON() as { records: unknown[] }).records.length, clamped: [] } });
    }
    if (url.pathname === '/v1/sync') return route.fulfill({ json: { seq: 1, records: url.searchParams.get('since') === '0' ? records : [], hasMore: false } });
    return route.fulfill({ status: 404, json: {} });
  });
  await onboard(page, `/#hid=${hid}&pair=${hex(8)}&scope=${scope}&k=${raw.toString('base64url')}`);
  await expect(page.getByRole('heading', { name: 'پیوستن به خانواده' })).toBeVisible();
  await page.getByRole('textbox', { name: 'اسمت' }).fill('سهیل');
  await page.getByRole('button', { name: 'پیوستن', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'اعضای خانواده (۲)' })).toBeVisible();
  await expect(page.getByRole('button').filter({ hasText: 'مریم' })).toContainText('به اشتراک می‌ذاره');
  for (const [label, title] of [['تراکنش‌های پیامکی', 'پیش‌نمایش تراکنش‌ها'], ['دارایی‌ها', 'پیش‌نمایش دارایی‌ها']]) {
    const sharing = page.getByRole('switch', { name: new RegExp(label) });
    const preview = page.getByRole('dialog', { name: title });
    await sharing.click();
    await expect(preview).toBeVisible();
    await expect(preview).not.toContainText('نانوایی');
    await preview.getByRole('button', { name: 'انصراف' }).click();
    await expect(sharing).not.toBeChecked();
    await sharing.click();
    await preview.getByRole('button', { name: 'اشتراک با خانواده' }).click();
    await expect(sharing).toBeChecked();
    await sharing.click();
    await expect(sharing).not.toBeChecked();
    await expect(preview).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'برگشت' }).click();
  await page.getByRole('tab', { name: 'دفتر' }).click();
  const row = page.getByRole('button').filter({ hasText: 'نانوایی' });
  await expect(row).toContainText('از مریم');
  await expect(row).toContainText(signed('−۱۲۳٫۴', 'هزار'));

  // Two members with rows here: the categories pill becomes the filter, and مریم's rows alone are a pick away.
  await addManual(page, '50000', 'میوه‌فروشی', 'خواربار');
  const mine = page.getByRole('button').filter({ hasText: 'میوه‌فروشی' });
  await expect(mine).toBeVisible();
  await page.getByRole('button', { name: 'فیلتر', exact: true }).click();
  const filter = page.getByRole('dialog', { name: 'فیلتر دفتر' });
  await filter.getByRole('radio', { name: 'مریم', exact: true }).click();
  // The sheet's own «بستن» pill, not its handle, which is a «بستن» button too.
  await filter.locator('.sheet-actions').getByRole('button', { name: 'بستن' }).click();
  await expect(page.getByText('فقط مال مریم')).toBeVisible();
  await expect(page.getByRole('button', { name: 'فیلتر (۱)' })).toBeVisible();
  await expect(mine).toHaveCount(0);
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: 'پاک کردن', exact: true }).click();
  await expect(mine).toBeVisible();
  await expect(row).toBeVisible();
});

test('a store that will not open gets a screen, not a blank page', async ({ page }) => {
  await page.addInitScript(() => { IDBFactory.prototype.open = () => { throw new DOMException('closed', 'UnknownError'); }; });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'برنامه باز نشد' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'دوباره امتحان کن' })).toBeVisible();
  await expect(page.locator('input[type=password]')).toHaveCount(0);
});

test('ledger search narrows and restores rows with Persian letters and both digit sets', async ({ page }) => {
  await onboard(page);
  await addManual(page, '۲۵۰۰۰۰', 'میوه‌فروشی', 'خواربار');
  await page.getByRole('tab', { name: 'دفتر' }).click();
  const row = page.getByRole('button').filter({ hasText: 'میوه‌فروشی' });
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: 'جستجو', exact: true }).click();
  const field = page.getByRole('textbox', { name: 'جستجوی دفتر' });
  await field.fill('۹۹۹۹۹');
  await expect(row).toHaveCount(0);
  await field.fill('ميوه فروشي');
  await expect(row).toBeVisible();
  for (const q of ['۲۵۰۰۰۰', '2500000']) {
    await field.fill('ندارد');
    await expect(row).toHaveCount(0);
    await field.fill(q);
    await expect(row).toBeVisible();
  }
});

test('a search in دفتر says what the rows it found come to', async ({ page }) => {
  await onboard(page);
  await addManual(page, '250000', 'اسنپ', 'خواربار');
  await addManual(page, '100000', 'اسنپ', 'خواربار');
  await addManual(page, '900000', 'نانوایی', 'خواربار');
  await page.getByRole('tab', { name: 'دفتر' }).click();
  const found = page.locator('.ledger-found');
  await expect(found).toHaveCount(0);
  await page.getByRole('button', { name: 'جستجو', exact: true }).click();
  const field = page.getByRole('textbox', { name: 'جستجوی دفتر' });
  await field.fill('اسنپ');
  await expect(found).toHaveText(/^۲ تراکنش از .+: خرج ۳۵۰ هزار تومان$/);
  // One row says its own amount.
  await field.fill('نانوایی');
  await expect(found).toHaveCount(0);
});

test('بازخورد keeps a failed draft, then replaces the form on success', async ({ context, page }) => {
  let attempts = 0;
  await context.route('**/feedback', (route) => route.fulfill({ status: ++attempts === 1 ? 502 : 204 }));
  await onboard(page);
  await page.getByRole('button', { name: 'تنظیمات' }).click();
  await page.getByRole('button', { name: 'بازخورد' }).click();
  const message = page.getByRole('textbox', { name: 'پیامت' });
  const contact = page.getByRole('textbox', { name: /ایمیلت/ });
  const send = page.getByRole('button', { name: 'فرستادن', exact: true });
  await message.fill('پیامک بانکم خونده نمی‌شه.');
  await contact.fill('test@example.com');
  await send.click();
  await expect(page.getByText(/فرستاده نشد، ولی مشکل از اینترنتت نیست/)).toBeVisible();
  await expect(message).toHaveValue('پیامک بانکم خونده نمی‌شه.');
  await expect(contact).toHaveValue('test@example.com');

  await send.click();
  const sent = page.getByRole('heading', { name: 'پیامت فرستاده شد' });
  await expect(sent).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(send).toHaveCount(0);
  await page.getByRole('button', { name: 'نوشتن پیام تازه' }).click();
  await expect(sent).toHaveCount(0);
  await expect(message).toBeFocused();
  await expect(message).toHaveValue('');
  await expect(contact).toHaveValue('test@example.com');
  expect(attempts).toBe(2);
});

test('checking an encrypted backup shows the contents without a replacement action', async ({ page }) => {
  await onboard(page);
  await addManual(page, '250000', 'میوه‌فروشی', 'خواربار');
  await page.getByRole('button', { name: 'تنظیمات' }).click();
  await page.getByRole('button', { name: 'پشتیبان‌گیری', exact: true }).click();
  await page.getByRole('button', { name: /^پشتیبان‌گیری از همه/ }).click();
  const exportSheet = page.getByRole('dialog', { name: 'رمز فایل پشتیبان' });
  const pass = 'نمونه تست رمز';
  await exportSheet.locator('input').first().fill(pass);
  await exportSheet.locator('input').last().fill(pass);
  const [download] = await Promise.all([
    page.waitForEvent('download'), exportSheet.getByRole('button', { name: 'ساختن فایل پشتیبان' }).click(),
  ]);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), page.getByRole('button', { name: /^بررسی پشتیبان/ }).click(),
  ]);
  await chooser.setFiles(await download.path());
  const check = page.getByRole('dialog', { name: 'بررسی پشتیبان' });
  await check.locator('input').fill(pass);
  await check.getByRole('button', { name: 'خواندن فایل' }).click();
  await expect(check).toContainText('۱ تراکنش دستی');
  await expect(check.getByRole('button', { name: /بازگردانی/ })).toHaveCount(0);
  await page.goto('/?tab=LEDGER');
  await expect(page.getByRole('button').filter({ hasText: 'میوه‌فروشی' })).toBeVisible();
});
