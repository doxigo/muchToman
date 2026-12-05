/**
 * PaymentPickerTest.kt, literally: which due the plan sheet's «کدوم تراکنش پرداختش بود؟» names, which
 * rows it offers, what a search finds, and that no two rows read alike.
 */
import { describe, expect, it } from 'vitest';
import { bidi } from '../src/format';
import { GoalKind, GoalPeriod } from '../src/goals';
import { installmentProgress } from '../src/installments';
import type { InstallmentLink, InstallmentProgress } from '../src/installments';
import { jalaliDay, jalaliMonthsAfter, tehranDayStart } from '../src/jalali';
import type { Goal, LedgerEntry } from '../src/model';
import {
  PAYMENT_SUGGESTIONS, paymentDayFa, paymentHead, paymentLines, paymentMoreFa, paymentNoMatchFa, paymentSearch, paymentSuggestions,
  paymentsOlderFa,
} from '../src/paymentPicker';
import { entry as row, goalRow } from './plans-fixture';

/** ۵ آبان ۱۴۰۵: rent's first due. */
const first = jalaliDay(1405, 8, 5);
const second = jalaliMonthsAfter(first, 1);
const rent = 175_000_000;

interface Opts {
  merchant?: string; note?: string; category?: string; bank?: string; hour?: number; mask?: string;
  direction?: 'in' | 'out'; owner?: string; manual?: boolean;
}
let m = 0;
function entry(day: number, rial: number, o: Opts = {}): LedgerEntry {
  const base = row(day, o.direction === 'in' ? rial : -rial, {
    merchant: o.merchant, note: o.note, category: o.category ?? 'دسته‌بندی نشده', owner: o.owner,
  });
  const bank = o.manual ? 'MANUAL' : o.bank ?? 'MELLAT';
  return {
    ...base,
    txn: {
      ...base.txn, bank, accountId: bank, mask: o.mask ?? '', at: tehranDayStart(day) + (o.hour ?? 0) * 3_600_000,
      ...(o.manual ? { ref: `m:${++m}`, sourceKind: 'manual' as const } : {}),
    },
  };
}

const bill = (payment = rent, nameFa = 'اجاره کافیس'): Goal => goalRow({
  id: 'rent', nameFa, targetRial: payment, kind: GoalKind.INSTALLMENT, period: GoalPeriod.MONTH, startsOn: first, endsOn: null,
});

const plan = (payment = 10_000_000, count = 12): Goal => goalRow({
  id: 'phone', nameFa: 'گوشی', targetRial: payment, kind: GoalKind.INSTALLMENT, period: GoalPeriod.MONTH,
  startsOn: first, endsOn: jalaliMonthsAfter(first, count - 1),
});

function progress(
  goal: Goal, rows: LedgerEntry[], today = first, linked: LedgerEntry[] = [], rates: Record<string, number> = {},
): InstallmentProgress {
  const links = new Map<string, InstallmentLink>(linked.map((e) => [e.txn.ref, { planId: goal.id, rial: e.txn.amountRial ?? 0 }]));
  return installmentProgress(goal, links, [...rows, ...linked], today, '', rates);
}

const refs = (rows: LedgerEntry[]): string[] => rows.map((e) => e.txn.ref);

describe('the payment picker', () => {
  // ---- which due ----

  it('the question names the due a tick records, and says where it stands', () => {
    const phone = paymentHead(progress(plan(), [], first - 3), first - 3)!;
    expect(phone.question).toBe('کدوم تراکنش پرداخت قسط اول بود؟');
    expect(phone.whenFa).toBe('سررسیدش ۵ آبان، ۳ روز مونده.');
    expect(phone.late).toBe(false);
    expect(phone.partFa).toBeNull();
    expect(phone.tickFa).toBe('هر کدوم رو تیک بزنی، مبلغش برای همین قسط حساب می‌شه.');

    // A bill has no «قسط سوم»: its due is named by its day, and a day gone by is said late.
    const late = paymentHead(progress(bill(), [], first + 9), first + 9)!;
    expect(late.question).toBe('کدوم تراکنش پرداخت سررسید ۵ آبان بود؟');
    expect(late.whenFa).toBe('سررسیدش ۹ روز گذشته.');
    expect(late.late).toBe(true);
    expect(late.tickFa).toBe('هر کدوم رو تیک بزنی، مبلغش برای همین سررسید حساب می‌شه.');
    expect(paymentHead(progress(bill(), [], first), first)!.whenFa).toBe('سررسیدش امروز.');
  });

  it('a tick moves the question on to the next due, and a part payment is said as one', () => {
    const paid = entry(first, 10_000_000);
    const head = paymentHead(progress(plan(), [], first, [paid]), first)!;
    expect(head.question).toBe('کدوم تراکنش پرداخت قسط دوم بود؟');
    expect(head.whenFa).toBe('سررسیدش ۵ آذر، ۳۰ روز مونده.');

    // ۱۶ of ۱۷٫۵: the due is still the one asked about, and the sheet says what is in and what is left.
    const part = entry(first, 160_000_000);
    const short = paymentHead(progress(bill(), [], first, [part]), first)!;
    expect(short.question).toBe('کدوم تراکنش پرداخت سررسید ۵ آبان بود؟');
    expect(short.partFa).toBe('۱۶ میلیون تومان از این سررسید پرداخت شده، ۱٫۵ میلیون تومان مونده.');
  });

  it('in another unit a tick is a payment whatever its amount, and a plan paid off asks nothing', () => {
    const gpt = { ...plan(), unitId: 'usd', unitAmount: 20 };
    expect(paymentHead(progress(gpt, [], first, [], { usd: 92_000 }), first)!.tickFa).toBe('هر کدوم رو تیک بزنی، پرداخت همین قسط حساب می‌شه.');
    const done = progress(plan(10_000_000, 1), [], first, [entry(first, 10_000_000)]);
    expect(paymentHead(done, first)).toBeNull();
    expect(paymentSuggestions(done)).toEqual([]);
  });

  // ---- what is offered ----

  it("the plan's amount leads, the one nearest the due day first", () => {
    const onTheDay = entry(first, rent);
    const weekBefore = entry(first - 7, rent);
    const near = entry(first - 1, 176_000_000);
    const p = progress(bill(), [near, weekBefore, onTheDay], first + 2);
    expect(refs(paymentSuggestions(p))).toEqual(refs([onTheDay, weekBefore, near]));
  });

  it('a row that names the plan comes before one that is only near its amount', () => {
    // Last month's rent went to «علی رضایی», so this month's transfer to him is likelier than a stranger's.
    const lastMonth = entry(first, rent, { merchant: 'علی رضایی' });
    const sameMan = entry(second - 1, 120_000_000, { merchant: 'علی رضایی' });
    const noted = entry(second - 2, 90_000_000, { note: 'اجاره کافیس آذر' });
    const near = entry(second, 176_000_000);
    const p = progress(bill(), [near, noted, sameMan], second, [lastMonth]);
    expect(refs(paymentSuggestions(p))).toEqual(refs([sameMan, noted, near]));
  });

  it('near is within a tenth, nearest first, and never more than three', () => {
    const a = entry(first, 180_000_000); // ۵۰۰ هزار تومان off
    const b = entry(first, 169_000_000); // ۶۰۰ off
    const c = entry(first, 181_000_000, { hour: 1 }); // ۶۰۰ off, the same day: the newer hour first
    const d = entry(first, 160_000_000); // ۱٫۵ میلیون off: within a tenth, but the fourth
    const far = entry(first, 150_000_000); // ۲٫۵ off: past a tenth of ۱۷٫۵
    const p = progress(bill(), [far, d, b, a, c]);
    expect(refs(paymentSuggestions(p))).toEqual(refs([a, c, b]));
    expect(paymentSuggestions(p)).toHaveLength(PAYMENT_SUGGESTIONS);
    expect(paymentSuggestions(progress(bill(), [far]))).toEqual([]);
  });

  it('a payment made before the due before this one answered that one', () => {
    const firstRent = entry(first, rent);
    const early = entry(first - 2, rent); // not linked, but it is from before ۵ آبان
    const thisMonth = entry(second - 1, rent);
    const p = progress(bill(), [early, thisMonth], second, [firstRent]);
    expect(refs(paymentSuggestions(p))).toEqual(refs([thisMonth]));
    // Not offered is not gone: the search still finds it.
    expect(refs(paymentSearch(p, '۱۷٫۵'))).toEqual(refs([thisMonth, early]));
  });

  // ---- what a search finds ----

  it("a search finds any row she could link, by the ledger's own matching, newest first", () => {
    const cafe = entry(first - 3, 2_500_000, { merchant: 'کافه دنج', category: 'کافی‌شاپ' });
    const noted = entry(first - 2, 40_000_000, { note: 'قسط یخچال', bank: 'SAMAN' });
    const bills = entry(first - 1, 180_000_000, { category: 'قبض‌ها' });
    const p = progress(bill(), [cafe, noted, bills]);
    // None of the three is near ۱۷٫۵ except the last, so the search is the only way to the others.
    expect(refs(paymentSuggestions(p))).toEqual(refs([bills]));
    expect(refs(paymentSearch(p, 'دنج'))).toEqual(refs([cafe]));
    expect(refs(paymentSearch(p, 'یخچال'))).toEqual(refs([noted]));
    expect(refs(paymentSearch(p, 'قبض ها'))).toEqual(refs([bills]));
    expect(refs(paymentSearch(p, 'سامان'))).toEqual(refs([noted]));
    // The amount in whichever digits the keyboard has: ۱۸ میلیون تومان is 180000000 Rial.
    for (const q of ['18', '۱۸', '١٨']) expect(refs(paymentSearch(p, q)), q).toEqual(refs([bills]));
    expect(refs(paymentSearch(p, ''))).toEqual(refs([bills, noted, cafe]));
    expect(paymentSearch(p, 'دیجی‌کالا')).toEqual([]);
  });

  it("a row already linked, somebody else's, or money in, is not found", () => {
    const mine = entry(second, rent, { merchant: 'صاحبخونه' });
    const paysPhone = entry(second, rent, { merchant: 'صاحبخونه' });
    const his = entry(second, rent, { merchant: 'صاحبخونه', owner: 'b'.repeat(32) });
    const incoming = entry(second, rent, { merchant: 'صاحبخونه', direction: 'in' });
    const linked = entry(first, rent, { merchant: 'صاحبخونه' });
    const p = installmentProgress(
      bill(),
      new Map([[linked.txn.ref, { planId: 'rent', rial: rent }], [paysPhone.txn.ref, { planId: 'phone', rial: rent }]]),
      [mine, paysPhone, his, incoming, linked],
      second,
    );
    expect(refs(paymentSearch(p, 'صاحبخونه'))).toEqual(refs([mine]));
    expect(refs(paymentSuggestions(p))).toEqual(refs([mine]));
    expect(refs(p.payments)).toEqual(refs([linked]));
  });

  it('nothing matching is said with what she typed and the way on', () => {
    expect(paymentNoMatchFa('  دیجی ')).toBe(`برای «${bidi('دیجی')}» بین خرج‌هات چیزی پیدا نشد. اگه نقدی یا از جای دیگه دادی، همین‌جا ثبتش کن.`);
    expect(paymentMoreFa(8)).toBe('۸ تای دیگه هم پیدا شد؛ دقیق‌تر بنویس تا کمتر بشن.');
    expect(paymentsOlderFa(9)).toBe('۹ پرداخت قدیمی‌تر');
  });

  // ---- how a row reads ----

  it('a row is titled by its merchant, else her note, else its category', () => {
    const today = jalaliDay(1405, 9, 14);
    const tuesday = jalaliDay(1405, 8, 12);
    const rows = [
      entry(tuesday, 180_000_000, { merchant: 'علی رضایی', note: 'اجاره', category: 'خانه و کاشانه' }),
      entry(today - 1, 180_000_000, { note: 'اجاره آبان', bank: 'BLU' }),
      entry(today, rent, { category: 'قبض‌ها', manual: true }),
    ];
    const lines = paymentLines(rows, rent, today);
    expect(lines.map((l) => l.title)).toEqual(['علی رضایی', 'اجاره آبان', 'قبض‌ها']);
    // Her note under a merchant, the day in دفتر's words without this year, and the bank by name.
    expect(lines.map((l) => l.sub)).toEqual(['اجاره، سه‌شنبه ۱۲ آبان، بانک ملت', 'دیروز، بلو بانک', 'امروز']);
    expect(lines.map((l) => l.exact)).toEqual([false, false, true]);
    expect(paymentDayFa(jalaliDay(1404, 1, 1), today)).toBe('جمعه ۱ فروردین ۱۴۰۴');
  });

  it('two rows that would read alike say what differs', () => {
    const today = jalaliDay(1405, 9, 14);
    const day = jalaliDay(1405, 9, 3);
    // The screenshot's pair: one category, one day, one amount.
    const morning = entry(day, 160_000_000, { hour: 9 });
    const evening = entry(day, 160_000_000, { hour: 18 });
    const other = entry(day, 150_000_000, { hour: 9 });
    const timed = paymentLines([morning, evening, other], rent, today);
    expect(timed.map((l) => l.sub)).toEqual([
      `سه‌شنبه ۳ آذر، بانک ملت، ${bidi('۰۹:۰۰')}`, `سه‌شنبه ۳ آذر، بانک ملت، ${bidi('۱۸:۰۰')}`, 'سه‌شنبه ۳ آذر، بانک ملت',
    ]);
    // No minute recorded on either: the card's last digits.
    const cards = paymentLines([entry(day, 160_000_000, { mask: '6104****1234' }), entry(day, 160_000_000, { mask: '5678' })], rent, today);
    expect(cards.map((l) => l.sub)).toEqual([
      `سه‌شنبه ۳ آذر، بانک ملت، کارت یا حساب ${bidi('۱۲۳۴')}`, `سه‌شنبه ۳ آذر، بانک ملت، کارت یا حساب ${bidi('۵۶۷۸')}`,
    ]);
    for (const lines of [timed, cards]) {
      expect(new Set(lines.map((l) => JSON.stringify([l.title, l.sub, l.entry.txn.amountRial]))).size).toBe(lines.length);
    }
  });
});
