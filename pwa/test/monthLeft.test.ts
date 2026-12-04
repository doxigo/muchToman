/** MonthLeftTest.kt, literally: «این ماه»'s sentence — income so far − spent so far − the dues left to the month's end. */
import { describe, expect, it } from 'vitest';
import { newCheque } from '../src/cheques';
import { GoalKind, GoalPeriod } from '../src/goals';
import { installmentProgress } from '../src/installments';
import { jalaliDay, jalaliMonthsAfter } from '../src/jalali';
import type { Goal } from '../src/model';
import { buildStory, monthLeft, monthLeftFa } from '../src/reports';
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

describe('what the month leaves', () => {
  it('a due gone by earlier this month still counts, and a paid one does not', () => {
    const phone = plan('phone', jalaliDay(1405, 7, 5));
    const early = cheque('early', jalaliDay(1405, 7, 3));
    const left = monthLeft(100_000_000, 20_000_000, [progress(phone)], [early], today)!;
    expect(left.duesRial).toBe(10_000_000 + 50_000_000);
    expect(left.leftRial).toBe(20_000_000);
    expect(left.kinds).toEqual(['قسط', 'چک']);
    expect(monthLeftFa(left)).toBe('بعد از خرج تا امروز و قسط و چکی که تا آخر ماه مونده، از درآمد این ماه ۲ میلیون تومان می‌مونه.');

    // Paid: the link covers this month's payment, and the cheque was marked passed.
    const paid = monthLeft(100_000_000, 20_000_000, [progress(phone, 10_000_000)],
      [{ ...early, endsOn: jalaliDay(1405, 7, 3) }], today)!;
    expect(paid.duesRial).toBe(0);
    expect(paid.leftRial).toBe(80_000_000);
    expect(monthLeftFa(paid)).toBe('بعد از خرج تا امروز، از درآمد این ماه ۸ میلیون تومان مونده.');

    // Half a Toman payment made is half off.
    expect(monthLeft(0, 0, [progress(phone, 5_000_000)], [], today)!.duesRial).toBe(5_000_000);
  });

  it("a dollar bill counts at today's rate, and one with no rate is named and left out", () => {
    const gpt: Goal = { ...plan('gpt', jalaliDay(1405, 7, 20), null, 18_000_000, 'چت‌جی‌پی‌تی'), unitId: 'usd', unitAmount: 20 };
    const priced = monthLeft(100_000_000, 0, [progress(gpt, 0, { usd: 92_000 })], [], today)!;
    expect(priced.duesRial).toBe(18_400_000);
    expect(priced.kinds).toEqual(['خرج ثابت']);
    expect(priced.leftRial).toBe(81_600_000);

    const unpriced = monthLeft(100_000_000, 0, [progress(gpt)], [], today)!;
    // Never zero, never the 18 million it cost the day she saved it.
    expect(unpriced.duesRial).toBe(0);
    expect(unpriced.unpriced).toEqual(['چت‌جی‌پی‌تی']);
    expect(monthLeftFa(unpriced)).toBe('بعد از خرج تا امروز، از درآمد این ماه ۱۰ میلیون تومان مونده. '
      + 'نرخ «چت‌جی‌پی‌تی» رو نداریم، برای همین توی جمع‌ها نیست.');
  });

  it('short is said as short, truncated', () => {
    const rent = plan('rent', jalaliDay(1405, 1, 25), null, 80_000_000, 'اجاره');
    // Rent paid in فروردین through شهریور, so مهر's is the one left.
    const left = monthLeft(10_000_000, 8_123_456, [progress(rent, 6 * 80_000_000)], [], today)!;
    expect(left.leftRial).toBe(10_000_000 - 8_123_456 - 80_000_000);
    expect(monthLeftFa(left)).toBe('بعد از خرج تا امروز و خرج ثابتی که تا آخر ماه مونده، از درآمد این ماه ۷٫۸ میلیون تومان کم میاد.');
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
      [lastDay, firstOfNext, lastMonth], today)!;
    expect(left.duesRial).toBe(10_000_000 + 1_000_000);
    // On the month's last day, and on the first of the next.
    expect(monthLeft(0, 0, [], [lastDay, firstOfNext], jalaliDay(1405, 7, 30))!.duesRial).toBe(1_000_000);
    expect(monthLeft(0, 0, [], [lastDay, firstOfNext], jalaliDay(1405, 8, 1))!.duesRial).toBe(50_000_000);
  });

  it('nothing to say without income or a due left', () => {
    expect(monthLeft(0, 5_000_000, [], [], today)).toBeNull();
    expect(monthLeft(0, 5_000_000, [progress(plan('next', jalaliDay(1405, 8, 1)))], [], today)).toBeNull();
  });

  it("on a household's ledger the sentence is hers and says so", () => {
    const rows = [
      entry(today, 300_000_000, { categoryId: 'cat_shopping', owner: 'him' }),
      entry(today, 50_000_000, { categoryId: 'cat_shopping', owner: 'me' }),
      entry(today, -10_000_000, { categoryId: 'cat_shopping', owner: 'me' }),
    ];
    const story = buildStory(rows, 0, today, { mineId: 'me', installments: [progress(plan('phone', jalaliDay(1405, 7, 20)))] });
    // The card above is the household's; the sentence is her own income less her own خرج and dues.
    expect(story.month.incomeRial).toBe(350_000_000);
    expect(story.left!.leftRial).toBe(50_000_000 - 10_000_000 - 10_000_000);
    expect(monthLeftFa(story.left!)).toBe('بعد از خرج خودت تا امروز و قسطی که تا آخر ماه مونده، از درآمد خودت ۳ میلیون تومان می‌مونه.');
    // Alone, the same rows are simply the month.
    const solo = buildStory(rows.slice(1), 0, today, { mineId: 'me' }).left!;
    expect(monthLeftFa(solo)).toBe('بعد از خرج تا امروز، از درآمد این ماه ۴ میلیون تومان مونده.');
  });
});
