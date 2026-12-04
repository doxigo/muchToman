/**
 * «خلاصهٔ روزانه» (SummaryTest.kt): what goes in it on a given day, in the phone's words.
 */
import { describe, expect, it } from 'vitest';
import { budgetAlertTitle, budgetProgress } from '../src/budget';
import { newCheque } from '../src/cheques';
import { GoalKind, GoalPeriod } from '../src/goals';
import { installmentProgress } from '../src/installments';
import { jalaliDay, jalaliMonthsAfter } from '../src/jalali';
import type { Goal } from '../src/model';
import { dailySummaryFa, dailySummaryLines, dailySummaryTitle } from '../src/summary';
import { entry, goalRow } from './plans-fixture';

const first = jalaliDay(1405, 6, 31);
const today = first - 3;

const phone: Goal = goalRow({
  id: 'phone', nameFa: 'گوشی', targetRial: 10_000_000, kind: GoalKind.INSTALLMENT,
  period: GoalPeriod.MONTH, startsOn: first, endsOn: jalaliMonthsAfter(first, 2), createdAt: 0, updatedAt: 0,
});
const rent: Goal = goalRow({
  id: 'rent', nameFa: 'اجاره', targetRial: 80_000_000, kind: GoalKind.INSTALLMENT,
  period: GoalPeriod.MONTH, startsOn: first - 1, endsOn: null, createdAt: 0, updatedAt: 0,
});
const cheque = (id: string, day: number): Goal => newCheque(id, 'ودیعه', 500_000_000, day, 'MELLAT', 0)!;
const mellat = { bank: 'MELLAT', balanceRial: 300_000_000, anchored: true };
const progress = (plan: Goal) => installmentProgress(plan, new Map(), [], today);

describe('the daily summary', () => {
  it('lists what falls due inside her window, soonest first, then the budgets crossed', () => {
    const start = jalaliDay(1405, 5, 1);
    const cap = goalRow({
      id: 'b1', nameFa: 'رستوران و کافه', targetRial: 50_000_000, kind: GoalKind.CAP, categoryId: 'cat_dining',
      period: 'jmonth', startsOn: start, createdAt: 0, updatedAt: 0,
    });
    const dining = budgetProgress(cap, [entry(start, -41_500_000, { categoryId: 'cat_dining', category: 'رستوران و کافه' })], start + 5);
    const tomorrow = cheque('c1', today + 1);
    const lines = dailySummaryLines(
      [progress(phone), progress(rent)],
      [cheque('c2', today + 10), { ...cheque('c3', today + 1), endsOn: today }, tomorrow],
      [dining], [mellat], 3, today,
    );
    expect(lines).toEqual([
      'سررسید چک «ودیعه» فرداست؛ تو حساب بانک ملت ۳۰ میلیون تومان هست؛ ۲۰٬۰۰۰٬۰۰۰ تومان کمه.',
      'اجاره: سررسیدش پس‌فرداست',
      'گوشی: سررسید قسط ۳ روز دیگه‌ست',
      budgetAlertTitle(dining),
    ]);
    expect(dailySummaryLines([progress(phone), progress(rent)], [tomorrow], [], [mellat], 1, today)).toHaveLength(1);
    expect(dailySummaryLines([progress(phone)], [tomorrow], [dining], [mellat], -1, today)).toEqual([budgetAlertTitle(dining)]);
    expect(dailySummaryLines([], [], [], [], 3, today)).toEqual([]);
    expect(dailySummaryTitle(lines.length)).toBe('خلاصهٔ امروز: ۴ مورد');
    expect(dailySummaryFa(-1)).toBe('خاموش');
    expect(dailySummaryFa(21)).toBe('۹ شب');
  });
});
