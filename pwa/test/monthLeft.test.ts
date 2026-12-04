/**
 * MonthLeftTest.kt, literally: «این ماه»'s split — income so far, cut into spent so far, the dues left to
 * the month's end, and what is left — and the words for what the parts cannot say.
 */
import { describe, expect, it } from 'vitest';
import { newCheque } from '../src/cheques';
import { GoalKind, GoalPeriod } from '../src/goals';
import { installmentProgress } from '../src/installments';
import { jalaliDay, jalaliMonthsAfter } from '../src/jalali';
import type { Goal } from '../src/model';
import { faCompact, ltrFigure, tomanOf } from '../src/format';
import { buildStory, monthLeft, monthSplit, monthSplitFa } from '../src/reports';
import type { MonthSplit } from '../src/reports';
import { entry, goalRow } from './plans-fixture';

/** ۱۵ مهر ۱۴۰۵ — مهر runs ۱ to ۳۰. */
const today = jalaliDay(1405, 7, 15);

const plan = (id: string, start: number, count: number | null = 3, payment = 10_000_000, name = 'گوشی'): Goal => goalRow({
  id, nameFa: name, targetRial: payment, kind: GoalKind.INSTALLMENT, period: GoalPeriod.MONTH,
  startsOn: start, endsOn: count == null ? null : jalaliMonthsAfter(start, count - 1),
});

const progress = (p: Goal, paid = 0, rates: Record<string, number> = {}) => installmentProgress(
  p, paid > 0 ? new Map([['s:1:0', { planId: p.id, rial: paid }]]) : new Map(), [], today, '', rates,
);

const cheque = (id: string, day: number, rial = 50_000_000): Goal => newCheque(id, '', rial, day, 'MELLAT', 0)!;

/** Each part as «label amount share», the way a row reads. */
const rows = (split: MonthSplit) => split.parts.map((p) => `${p.label} ${faCompact(tomanOf(p.rial))} ${p.share}`);

describe('what the month leaves', () => {
  it('a due gone by earlier this month still counts, and a paid one does not', () => {
    const phone = plan('phone', jalaliDay(1405, 7, 5));
    const early = cheque('early', jalaliDay(1405, 7, 3));
    const left = monthLeft(100_000_000, 20_000_000, [progress(phone)], [early], today);
    expect(left.duesRial).toBe(10_000_000 + 50_000_000);
    expect(left.leftRial).toBe(20_000_000);
    expect(left.kinds).toEqual(['قسط', 'چک']);
    const split = monthSplit(left);
    expect(rows(split)).toEqual(['خرج تا امروز ۲ میلیون ۲۰٪', 'قسط و چک تا آخر ماه ۶ میلیون ۶۰٪', 'می‌مونه ۲ میلیون ۲۰٪']);
    expect(split.parts.map((p) => p.kind)).toEqual(['SPENT', 'DUES', 'LEFT']);
    expect(split.incomeEnds).toBeNull();
    expect(split.note).toBeNull();
    expect(monthSplitFa(split)).toBe('درآمد ۱۰ میلیون تومان؛ خرج تا امروز ۲ میلیون تومان، ۲۰٪؛ '
      + 'قسط و چک تا آخر ماه ۶ میلیون تومان، ۶۰٪؛ می‌مونه ۲ میلیون تومان، ۲۰٪.');

    // Paid: the link covers this month's payment, and the cheque was marked passed.
    const paid = monthLeft(100_000_000, 20_000_000, [progress(phone, 10_000_000)],
      [{ ...early, endsOn: jalaliDay(1405, 7, 3) }], today);
    expect(paid.duesRial).toBe(0);
    expect(paid.leftRial).toBe(80_000_000);
    // Nothing due: what is left is left now, «مونده», not «می‌مونه».
    expect(rows(monthSplit(paid))).toEqual(['خرج تا امروز ۲ میلیون ۲۰٪', 'مونده ۸ میلیون ۸۰٪']);

    // Half a Toman payment made is half off.
    expect(monthLeft(0, 0, [progress(phone, 5_000_000)], [], today).duesRial).toBe(5_000_000);
  });

  it("a dollar bill counts at today's rate, and one with no rate is named and left out", () => {
    const gpt: Goal = { ...plan('gpt', jalaliDay(1405, 7, 20), null, 18_000_000, 'چت‌جی‌پی‌تی'), unitId: 'usd', unitAmount: 20 };
    const priced = monthLeft(100_000_000, 0, [progress(gpt, 0, { usd: 92_000 })], [], today);
    expect(priced.duesRial).toBe(18_400_000);
    expect(priced.kinds).toEqual(['خرج ثابت']);
    expect(priced.leftRial).toBe(81_600_000);
    // Whole percents that add up to ۱۰۰: ۱۸٫۴ and ۸۱٫۶ truncate to ۱۸ and ۸۱, and the point left over goes to the larger remainder.
    expect(rows(monthSplit(priced))).toEqual(['خرج ثابت تا آخر ماه ۱٫۸ میلیون ۱۸٪', 'می‌مونه ۸٫۱ میلیون ۸۲٪']);

    const unpriced = monthLeft(100_000_000, 0, [progress(gpt)], [], today);
    // Never zero, never the 18 million it cost the day she saved it.
    expect(unpriced.duesRial).toBe(0);
    expect(unpriced.unpriced).toEqual(['چت‌جی‌پی‌تی']);
    // Nothing gone out and nothing priced due: a bar would be the income drawn again.
    const split = monthSplit(unpriced);
    expect(split.parts).toEqual([]);
    expect(split.note).toBe('هنوز چیزی ازش خرج نشده. نرخ «چت‌جی‌پی‌تی» رو نداریم، برای همین توی جمع‌ها نیست.');

    // Named beside the parts it is left out of, and «می‌مونه» still: a due is coming.
    const beside = monthSplit(monthLeft(100_000_000, 30_000_000, [progress(gpt)], [], today));
    expect(rows(beside)).toEqual(['خرج تا امروز ۳ میلیون ۳۰٪', 'می‌مونه ۷ میلیون ۷۰٪']);
    expect(beside.note).toBe('نرخ «چت‌جی‌پی‌تی» رو نداریم، برای همین توی جمع‌ها نیست.');
  });

  it('short is said as short, truncated', () => {
    const rent = plan('rent', jalaliDay(1405, 1, 25), null, 80_000_000, 'اجاره');
    // Rent paid in فروردین through شهریور, so مهر's is the one left.
    const left = monthLeft(10_000_000, 8_123_456, [progress(rent, 6 * 80_000_000)], [], today);
    expect(left.leftRial).toBe(10_000_000 - 8_123_456 - 80_000_000);
    const split = monthSplit(left);
    // Past the income each share is its own percent of it, ۱۰۰ or not; the shortfall is no part.
    expect(rows(split)).toEqual(['خرج تا امروز ۸۱۲٫۳ هزار ۸۱٪', 'خرج ثابت تا آخر ماه ۸ میلیون ۸۰۰٪']);
    expect(split.incomeEnds).toBeCloseTo(10_000_000 / 88_123_456, 9);
    expect(split.note).toBe('از درآمد این ماه ۷٫۸ میلیون تومان کم میاد.');

    // Spent past it with nothing due: it has come up short, not will.
    const over = monthSplit(monthLeft(10_000_000, 12_000_000, [], [], today));
    expect(rows(over)).toEqual(['خرج تا امروز ۱٫۲ میلیون ۱۲۰٪']);
    expect(over.note).toBe('از درآمد این ماه ۲۰۰ هزار تومان کم اومده.');
  });

  it('exactly nothing left, and a sliver of a share', () => {
    const rent = plan('rent', jalaliDay(1405, 7, 20), null, 20_000_000, 'اجاره');
    const even = monthSplit(monthLeft(30_000_000, 10_000_000, [progress(rent)], [], today));
    expect(rows(even)).toEqual(['خرج تا امروز ۱ میلیون ۳۳٪', 'خرج ثابت تا آخر ماه ۲ میلیون ۶۷٪']);
    expect(even.incomeEnds).toBeNull();
    expect(even.note).toBe('از درآمد این ماه چیزی نمی‌مونه.');

    // Never a bare «۰٪» beside a real amount, never «۱۰۰٪» short of all of it.
    const sliver = monthSplit(monthLeft(1_000_000_000, 3_000_000, [], [], today));
    expect(sliver.parts.map((p) => p.share)).toEqual([ltrFigure('<۱٪'), ltrFigure('>۹۹٪')]);
  });

  it('no income yet has amounts and no shares, and says why', () => {
    const rent = plan('rent', jalaliDay(1405, 7, 15), null, 80_000_000, 'اجاره');
    const split = monthSplit(monthLeft(0, 2_500_000, [progress(rent)], [], today));
    expect(rows(split)).toEqual(['خرج تا امروز ۲۵۰ هزار null', 'خرج ثابت تا آخر ماه ۸ میلیون null']);
    expect(split.incomeEnds).toBeNull();
    expect(split.note).toBe('این ماه هنوز درآمدی ثبت نشده.');
    expect(monthSplitFa(split)).toBe('خرج تا امروز ۲۵۰ هزار تومان؛ خرج ثابت تا آخر ماه ۸ میلیون تومان. این ماه هنوز درآمدی ثبت نشده.');
  });

  it("only this Jalali month's dues: not next month's, not arrears from the last", () => {
    const nextMonth = plan('next', jalaliDay(1405, 8, 1));
    const ended = plan('ended', jalaliDay(1405, 4, 10), 3);
    // Behind since شهریور: only مهر's payment is this month's.
    const behind = plan('behind', jalaliDay(1405, 6, 10));
    const lastDay = cheque('last', jalaliDay(1405, 7, 30), 1_000_000);
    const firstOfNext = cheque('aban', jalaliDay(1405, 8, 1));
    const lastMonth = cheque('shahrivar', jalaliDay(1405, 6, 31));
    const left = monthLeft(100_000_000, 0, [progress(nextMonth), progress(ended), progress(behind)],
      [lastDay, firstOfNext, lastMonth], today);
    expect(left.duesRial).toBe(10_000_000 + 1_000_000);
    // On the month's last day, and on the first of the next.
    expect(monthLeft(0, 0, [], [lastDay, firstOfNext], jalaliDay(1405, 7, 30)).duesRial).toBe(1_000_000);
    expect(monthLeft(0, 0, [], [lastDay, firstOfNext], jalaliDay(1405, 8, 1)).duesRial).toBe(50_000_000);
  });

  it("on a household's ledger the split is hers and says so", () => {
    const ledger = [
      entry(today, 300_000_000, { categoryId: 'cat_shopping', owner: 'him' }),
      entry(today, 50_000_000, { categoryId: 'cat_shopping', owner: 'me' }),
      entry(today, -10_000_000, { categoryId: 'cat_shopping', owner: 'me' }),
    ];
    const story = buildStory(ledger, 0, today, { mineId: 'me', installments: [progress(plan('phone', jalaliDay(1405, 7, 20)))] });
    // The ledger is the household's; the split is her own income less her own خرج and dues.
    expect(story.month.incomeRial).toBe(350_000_000);
    expect(story.left!.leftRial).toBe(50_000_000 - 10_000_000 - 10_000_000);
    const split = monthSplit(story.left!);
    expect(split.wholeLabel).toBe('درآمد خودت');
    expect(rows(split)).toEqual(['خرج خودت تا امروز ۱ میلیون ۲۰٪', 'قسط تا آخر ماه ۱ میلیون ۲۰٪', 'می‌مونه ۳ میلیون ۶۰٪']);
    // Alone, the same rows are simply the month.
    const solo = monthSplit(buildStory(ledger.slice(1), 0, today, { mineId: 'me' }).left!);
    expect(solo.wholeLabel).toBe('درآمد');
    expect(rows(solo)).toEqual(['خرج تا امروز ۱ میلیون ۲۰٪', 'مونده ۴ میلیون ۸۰٪']);
    // Hers with nothing of her own in: the words say whose income is missing.
    const none = monthSplit(buildStory(ledger.slice(0, 1), 0, today, { mineId: 'me' }).left!);
    expect(none.parts).toEqual([]);
    expect(none.note).toBe('این ماه هنوز درآمدی به اسم خودت ثبت نشده.');
  });
});
