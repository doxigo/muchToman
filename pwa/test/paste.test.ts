import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_PASTE_CHARS, bodyToStore, parsePasted, readBundle, severalMessages, writeBundle } from '../src/paste';
import { BANKS, bankOf, parseToRows } from '../src/sms';
import { nextStamp, uuid7 } from '../src/sync';

/**
 * The paste parser, held to the **same golden corpus** the Android parser is.
 *
 * This is the whole reason the corpus is a JSON file rather than Kotlin: two implementations,
 * one set of expectations, and no way for them to drift apart without a red test. This one never
 * sees a sender, so it has no opinion about which bank sent anything — `bank` is the one field
 * it skips — but every other field has to match exactly.
 */

const CORPUS = join(__dirname, '../../app/src/test/resources/sms');

interface Case {
  id: string;
  sender: string;
  body: string[];
  why: string;
  expect: Record<string, unknown> | null;
}

function cases(): Case[] {
  return readdirSync(CORPUS)
    .filter((f: string) => f.endsWith('.json'))
    .sort()
    .flatMap((f: string) => (JSON.parse(readFileSync(join(CORPUS, f), 'utf8')) as { cases: Case[] }).cases);
}

/** Every field this file asserts. `bank` is the one it cannot: a paste has no sender. */
const ASSERTED = [
  'amountRial', 'direction', 'balanceRial', 'printedAt', 'mask', 'instrument', 'merchant', 'refNo',
  'channel', 'unitPrinted', 'account', 'feeRial', 'inferred',
];

/** SmsCorpusTest.kt's EXPECT_KEYS, read off its source: the fields a case may assert at all. */
function androidKeys(): string[] {
  const source = readFileSync(join(__dirname, '../../app/src/test/java/com/doxigo/muchtoman/SmsCorpusTest.kt'), 'utf8');
  const m = /private val EXPECT_KEYS = setOf\(([\s\S]*?)\)/.exec(source);
  if (!m) throw new Error('EXPECT_KEYS is not in SmsCorpusTest.kt any more — point this test at wherever it went');
  return [...m[1].matchAll(/"(\w+)"/g)].map((k) => k[1]);
}

describe('quick paste', () => {
  it('reads the corpus at all', () => {
    // The corpus lives in the Android module. If the relative path ever breaks, this fails
    // loudly rather than passing zero cases in silence.
    expect(cases().length).toBeGreaterThanOrEqual(30);
  });

  it('asserts every field the android side does, bar the bank it cannot see', () => {
    // A key added to EXPECT_KEYS and not handled below would be asserted on one side only.
    expect([...ASSERTED, 'bank'].sort()).toEqual(androidKeys().sort());
  });

  it('declines every message the phone declines for what it says rather than who sent it', () => {
    let declined = 0;
    for (const c of cases()) {
      // A null for a sender the phone does not read is about the sender, which a paste never has.
      const bank = bankOf(c.sender);
      if (c.expect !== null || bank == null) continue;
      const rows = parseToRows({ id: c.id, bank, body: c.body.join('\n'), at: 1, ingestedAt: 1 });
      expect(rows, `${c.id} — ${c.why}`).toEqual([]);
      declined++;
    }
    expect(declined).toBeGreaterThanOrEqual(5);
  });

  it('agrees with the android parser on every field it can see', () => {
    let checked = 0;
    for (const c of cases()) {
      // A declined case is declined for who sent it, and this side never sees a sender.
      if (c.expect === null) continue;
      const got = parsePasted(c.body.join('\n'));
      const where = `${c.id} — ${c.why}`;
      // A typo asserts nothing: "balanceRail" must fail here as it does in SmsCorpusTest.
      const unknown = Object.keys(c.expect).filter((k) => k !== 'bank' && !ASSERTED.includes(k));
      expect(unknown, `${where} asserts nothing: unknown keys`).toEqual([]);

      if ('amountRial' in c.expect) {
        expect(got.amountRial, `${where} (amountRial)`).toBe(c.expect.amountRial ?? null);
      }
      if ('direction' in c.expect) {
        expect(got.direction, `${where} (direction)`).toBe(c.expect.direction ?? null);
      }
      if ('balanceRial' in c.expect) {
        expect(got.balanceRial, `${where} (balanceRial)`).toBe(c.expect.balanceRial ?? null);
      }
      for (const key of ['printedAt', 'mask', 'instrument', 'merchant', 'refNo', 'channel', 'unitPrinted'] as const) {
        if (key in c.expect) expect(got[key], `${where} (${key})`).toBe(c.expect[key] ?? '');
      }
      if ('account' in c.expect) expect(got.accountNo, `${where} (account)`).toBe(c.expect.account);
      if ('feeRial' in c.expect) expect(got.feeRial, `${where} (feeRial)`).toBe(c.expect.feeRial ?? null);
      if ('inferred' in c.expect) expect(got.inferred, `${where} (inferred)`).toBe(c.expect.inferred);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(25);
  });

  it('gives back nothing rather than a guess when the message says nothing', () => {
    expect(parsePasted('رمز یکبار مصرف شما: 48213').amountRial).toBeNull();
    expect(parsePasted('سلام قربونت برم').balanceRial).toBeNull();
  });

  it('reads a one-time code as nothing, even one that names a purchase', () => {
    // It asks her to approve a spend; the real debit, if she approves, arrives as its own message.
    const code = parsePasted('رمز پویا: 482139\nخرید مبلغ 1,250,000 ریال');
    expect(code.amountRial).toBeNull();
    expect(code.direction).toBeNull();
    // «کارمزد» carries «رمز» inside it and is a fee, not a code.
    expect(parsePasted('کارمزد 5,000 ریال\nبرداشت مبلغ 1,000,000 ریال').amountRial).toBe(1_000_000);
  });

  it('reads a transfer still under review as nothing moved', () => {
    // The corpus declines blu-transfer-under-review, which this side skips; the debit follows as its own message.
    const review = cases().find((c) => c.id === 'blu-transfer-under-review')!;
    expect(parsePasted(review.body.join('\n'))).toMatchObject({ amountRial: null, direction: null, inferred: false });
    // A مانده beside it is still the balance.
    expect(parsePasted('در حال بررسی انتقال مبلغ 1,000,000 ریال\nموجودی: 9,000,000 ریال'))
      .toMatchObject({ amountRial: null, direction: null, balanceRial: 9_000_000 });
  });

  it('never reads an advert\'s «۱ میلیون تومان» as a one-toman spend', () => {
    expect(parsePasted('با خرید از فروشگاه تا ۱ میلیون تومان تخفیف بگیرید').amountRial).toBeNull();
  });

  it('reads a blu box move the way the money left', () => {
    // Blu's wording, not yet a message off a real phone. «نشست» is its word for money arriving,
    // but into a box is out of the account and back out of one is in.
    const into = parsePasted('بلو\nمبلغ 5,000,000 ریال از حساب در باکس «سفر» نشست.\nموجودی: 95,000,000 ریال');
    expect(into.direction).toBe('out');
    expect(into.amountRial).toBe(5_000_000);
    expect(parsePasted('بلو\nمبلغ 2,000,000 ریال از باکس «سفر» به حساب شما نشست.').direction).toBe('in');
  });

  it('never reads a loan balance as money', () => {
    const got = parsePasted('قسط تسهیلات پرداخت مبلغ 3,000,000 ریال\nمانده بدهی 2,400,000,000 ریال');
    expect(got.balanceRial).toBeNull();
    expect(got.amountRial).toBe(3_000_000);
    // A loan advert on the line under a real balance is not that balance's qualifier.
    expect(parsePasted('برداشت مبلغ 1,000,000 ریال\nمانده 20,000,000\nوام فوری با اقساط کم').balanceRial).toBe(20_000_000);
  });

  it('reads no balance off a starred one, a date, a clock or an account number', () => {
    // The figure the stars stand for is unknown; the 07 of the date under them is not it.
    expect(parsePasted('خرید مبلغ 1,000,000 ریال\nمانده **********\n07/01\n16:13').balanceRial).toBeNull();
    expect(parsePasted('خرید مبلغ 1,000,000 ریال\nمانده ****\nکارمزد 5,000 ریال').balanceRial).toBeNull();
    expect(parsePasted('برداشت مبلغ 1,000,000 ریال\nموجودی در تاریخ 1405/07/01 ساعت 10:30').balanceRial).toBeNull();
    expect(parsePasted('موجودی حساب 0101234567 : 5,000,000 ریال').balanceRial).toBe(5_000_000);
    // A colon after the label is still the label's.
    expect(parsePasted('مانده:5,000,000').balanceRial).toBe(5_000_000);
  });

  it('reads an overdrawn balance below zero, whichever side the bank signs it', () => {
    const lead = parsePasted('برداشت مبلغ 1,000,000 ریال\nمانده: -5,000,000 ریال');
    expect(lead).toMatchObject({ balanceRial: -5_000_000, amountRial: 1_000_000, direction: 'out' });
    expect(parsePasted('برداشت مبلغ 1,000,000 ریال\nمانده:5,000,000-').balanceRial).toBe(-5_000_000);
  });

  it('never lets an advert\'s toman make a bare-rial message toman', () => {
    // پاسارگاد, رسالت and صادرات print bare Rial; the advert's «۲۰۰ میلیون تومان» under it is prose.
    expect(parsePasted('برداشت 5,000,000\nمانده 20,000,000\nبا همراه‌بانک تا ۲۰۰ میلیون تومان جایزه ببرید'))
      .toMatchObject({ amountRial: 5_000_000, balanceRial: 20_000_000, direction: 'out' });
    // A money figure printed in تومان still speaks for the bare ones beside it.
    expect(parsePasted('برداشت 5,000,000 تومان\nمانده 20,000,000').balanceRial).toBe(200_000_000);
  });

  it('never reads a wallet promo as the bank balance', () => {
    // The corpus pins this as a declined message, which this side skips — declining is about
    // who sent it. The veto itself still has to hold here, or a pasted promo states a balance.
    const got = parsePasted('بانک سامان\nموجودی کیف پول شما: 200,000 ریال\nهمین حالا از همراه‌بانک شارژش کن!');
    expect(got.balanceRial).toBeNull();
    expect(got.amountRial).toBeNull();
  });
});

describe('one message at a time', () => {
  it('takes every corpus message as one, with its loan balance or its «قابل برداشت» beside it', () => {
    // Every message the parser reads. One it declines loses nothing to the refusal: Blu's campaign
    // says «موجودی» three times in prose and is refused as several, which keeps it out all the same.
    for (const c of cases()) if (c.expect !== null) expect(severalMessages(c.body.join('\n')), c.id).toBe(false);
    expect(severalMessages('برداشت مبلغ 3,000,000 ریال\nمانده 8,000,000 ریال\nمانده بدهی 2,400,000,000 ریال')).toBe(false);
    expect(severalMessages('مانده 8,000,000 ریال\nموجودی قابل برداشت 7,000,000 ریال')).toBe(false);
  });

  it('refuses two messages pasted as one, and a paste longer than any message', () => {
    // صادرات's pair: one in, one out — read as one it named no direction at all.
    const pair = 'پايا: 1,479,680+ حساب: 27007 مانده: 32,203,090 0503 - 13:04\n'
      + 'پايانه فروش: 4,100,000- حساب: 27007 مانده:28,103,090 0503 - 17:06';
    expect(severalMessages(pair)).toBe(true);
    expect(severalMessages('واریز مبلغ 5,000,000 ریال\n1405/5/1 11:26\nبرداشت مبلغ 2,000,000 ریال\n1405/5/2 09:10')).toBe(true);
    expect(severalMessages('واریز 5,000,000\nمانده 9,000,000\nبرداشت 2,000,000\nمانده 7,000,000')).toBe(true);
    expect(severalMessages(`برداشت مبلغ 2,000,000 ریال\n${' '.repeat(MAX_PASTE_CHARS)}`)).toBe(true);
  });
});

const body = (id: string): string => cases().find((c) => c.id === id)!.body.join('\n');

describe("a shortcut's bundle", () => {
  it('splits into its messages, each with its sender and when it arrived', () => {
    const mellat = body('mellat-6104-withdrawal-with-balance');
    const saman = body('saman-deposit-arabic-kaf');
    expect(readBundle(`#muchtoman 6104 2026-10-03T14:22:05+03:30\n${mellat}\n#muchtoman 0999 992 0000\n${saman}\n`)).toEqual([
      { sender: '6104', body: mellat, at: Date.parse('2026-10-03T14:22:05+03:30') },
      { sender: '0999 992 0000', body: saman, at: null },
    ]);
  });

  it('reads a stamp a Persian phone wrote, and keeps what came before the first marker', () => {
    expect(readBundle('برداشت مبلغ 2,000,000 ریال\r\n#muchtoman Bank Mellat ۲۰۲۶-۱۰-۰۳T۱۴:۲۲:۰۵Z\r\nواریز مبلغ 5,000,000 ریال')).toEqual([
      { sender: '', body: 'برداشت مبلغ 2,000,000 ریال', at: null },
      { sender: 'Bank Mellat', body: 'واریز مبلغ 5,000,000 ریال', at: Date.parse('2026-10-03T14:22:05Z') },
    ]);
    // A time that is no time is dropped, and the sender keeps the rest of the line.
    expect(readBundle('#muchtoman 6104 2026-13-45T99:99\nواریز')![0]).toEqual({ sender: '6104', body: 'واریز', at: null });
  });

  it('writes back what it read, for the messages still waiting on an answer', () => {
    const records = readBundle(`#muchtoman Foo 2026-10-03T10:52:05Z\n${body('melli-interest-trailing-plus')}\n#muchtoman\nواریز`)!;
    expect(readBundle(writeBundle(records))).toEqual(records);
  });

  it('is no bundle without its marker, so several plain messages are still refused', () => {
    for (const c of cases()) expect(readBundle(c.body.join('\n')), c.id).toBeNull();
    const pair = `${body('saderat-paya-deposit-trailing-plus')}\n${body('saderat-pos-purchase-trailing-minus')}`;
    expect(readBundle(pair)).toBeNull();
    expect(severalMessages(pair)).toBe(true);
    // Only a marker that opens its line and stands as a word of its own.
    expect(readBundle('واریز #muchtoman 6104')).toBeNull();
    expect(readBundle('#muchtomanx 6104\nواریز')).toBeNull();
  });
});

describe('the sender table', () => {
  it("is Sms.kt's, bank for bank and number for number", () => {
    const kt = readFileSync(join(__dirname, '../../app/src/main/java/com/doxigo/muchtoman/Sms.kt'), 'utf8');
    const start = kt.indexOf('enum class Bank(');
    const android = [...kt.slice(start, kt.indexOf('\n}\n', start))
      .matchAll(/^\s+([A-Z_]+)\(\s*"([^"]*)",\s*(?:listOf\(([^)]*)\)|emptyList\(\))/gm)]
      // BLU_APP, the Blu app's package, is a constant rather than a quoted sender: a phone's alone.
      .map((m) => ({ name: m[1], fa: m[2], numbers: [...(m[3] ?? '').matchAll(/"([^"]*)"/g)].map((n) => n[1]) }));
    expect(android.length).toBeGreaterThanOrEqual(28);
    expect(BANKS.map(({ name, fa, numbers }) => ({ name, fa, numbers: [...numbers] }))).toEqual(android);
  });

  it('files the two reported Dima senders under Mellat', () => {
    for (const sender of ['+9815560001', '+98500092000', '+۹۸ ۱۵۵۶ ۰۰۰۱', '98 5000 92000']) {
      expect(bankOf(sender), sender).toBe('MELLAT');
    }
    for (const sender of ['+9815560002', '+98500092001', '15560001', '500092000']) {
      expect(bankOf(sender), sender).toBeNull();
    }
  });

  it('names the bank of every corpus sender it lists, however the carrier writes it, and no stranger', () => {
    let named = 0;
    for (const c of cases()) {
      const bank = bankOf(c.sender);
      if (!bank || !c.expect?.bank) continue;
      expect(bank, c.id).toBe(c.expect.bank);
      named++;
    }
    expect(named).toBeGreaterThanOrEqual(20);
    for (const sender of ['+98 999 992 0000', '+989999920000', '09999920000', '9999920000']) expect(bankOf(sender), sender).toBe('SAMAN');
    expect(bankOf('۶۱۰۴')).toBe('MELLAT');
    expect(bankOf(' refah  bank ')).toBe('REFAH');
    for (const stranger of ['+989121234567', '10001', 'Tel100031', '', 'بانک ملت']) expect(bankOf(stranger), stranger).toBeNull();
  });
});

describe('what a pasted body keeps', () => {
  it('keeps nothing of a body with no money in it, however its code is worded', () => {
    expect(bodyToStore('شناسه ورود موقت شما: 4821')).toBeNull();
    expect(bodyToStore('Your OTP is 482139. Do not share it.')).toBeNull();
    expect(bodyToStore('به همراه بانک خوش آمدید')).toBeNull();
    const debit = 'بانک سامان\nخرید مبلغ 1,250,000 ریال\nمانده 8,000,000 ریال';
    expect(bodyToStore(debit)).toBe(debit);
  });

  it('keeps a code beside a stated balance for the money, with only its digits blanked', () => {
    const raw = 'خرید مبلغ 1,250,000 ریال\nکد تایید 482139\nمانده 8,000,000 ریال';
    const kept = bodyToStore(raw)!;
    expect(kept).toBe('خرید مبلغ 1,250,000 ریال\nکد تایید ••••••\nمانده 8,000,000 ریال');
    expect(parsePasted(kept)).toEqual(parsePasted(raw));
    expect(bodyToStore(kept)).toBe(kept);
    expect(bodyToStore('مانده ۸٬۰۰۰٬۰۰۰ ریال\nکد‌تایید: ۴۸۲۱۳۹')).toBe('مانده ۸٬۰۰۰٬۰۰۰ ریال\nکد‌تایید: ••••••');
  });

  it('keeps a debit whose «رمز» is a security footer beside a balance', () => {
    const body = 'برداشت مبلغ 1,250,000 ریال\nمانده 8,000,000 ریال\nرمز خود را در اختیار دیگران قرار ندهید';
    expect(bodyToStore(body)).toBe(body);
    expect(parsePasted(body)).toMatchObject({ amountRial: 1_250_000, direction: 'out' });
    // A code beside a balance keeps the money and loses its digits, never a card's.
    expect(bodyToStore('مانده 8,000,000 ریال\nرمز ورود: 482139\nرمز کارت ****1234'))
      .toBe('مانده 8,000,000 ریال\nرمز ورود: ••••••\nرمز کارت ****1234');
    // With no balance it is still a code, and «رمز پویا» is one whatever else it says.
    expect(bodyToStore('رمز یکبار مصرف شما: 48213\nخرید مبلغ 1,250,000 ریال')).toBeNull();
    expect(bodyToStore('رمز پویا: 482139\nخرید مبلغ 1,250,000 ریال\nمانده 8,000,000 ریال')).toBeNull();
  });

  it('keeps every corpus message the parser reads, and reads the same off what it kept', () => {
    let read = 0;
    for (const c of cases()) {
      if (c.expect === null) continue;
      const body = c.body.join('\n');
      const kept = bodyToStore(body);
      expect(kept, c.id).not.toBeNull();
      expect(parsePasted(kept!), c.id).toEqual(parsePasted(body));
      read++;
    }
    expect(read).toBeGreaterThanOrEqual(25);
  });
});

describe('sync bookkeeping', () => {
  it('never stamps a record at or before the one it replaces', () => {
    // A phone with a hand-set clock is not hypothetical in Iran, and plain wall-clock
    // last-write-wins silently drops her edit when the clock is behind.
    expect(nextStamp(5000, 1000)).toBe(5001);
    expect(nextStamp(1000, 5000)).toBe(5000);
    expect(nextStamp(undefined, 42)).toBe(42);
  });

  it('generates ids that sort by the moment they were made', () => {
    const early = uuid7(1_000_000_000_000);
    const late = uuid7(2_000_000_000_000);
    expect(early < late).toBe(true);
    expect(uuid7()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
