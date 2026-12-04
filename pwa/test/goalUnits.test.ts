/** GoalUnitsTest.kt, literally: savings goals and caps in another unit, with the same figures. */
import { describe, expect, it } from 'vitest';
import {
  BudgetLevel, budgetCapFa, budgetFigureFa, budgetNews, budgetNoteFa, budgetProgress, budgetUnitFa, pressingBudget,
} from '../src/budget';
import {
  GOAL_AT_TODAY_FA, GoalKind, GoalPeriod, goalFigureFa, goalNoteFa, goalProgress, keptTargetRial, rateOn, targetRialToday,
} from '../src/goals';
import { installmentPaymentRial } from '../src/installments';
import { jalaliDay } from '../src/jalali';
import type { Goal } from '../src/model';
import { entry as row, goalRow } from './plans-fixture';

const first = jalaliDay(1405, 5, 1);
const today = first + 20;
const rates = { usd: 100_000 };
const entry = (day: number, signed: number) => row(day, signed, { categoryId: 'cat_dining', merchant: 'جایی' });

const goal = (dollars: number, endsOn: number | null = null): Goal => goalRow({
  id: 'g1', nameFa: 'سفر', targetRial: 400_000_000, kind: GoalKind.SAVE, period: GoalPeriod.ONCE, startsOn: first, endsOn,
  unitId: 'usd', unitAmount: dollars,
});
const cap = (dollars: number): Goal => goalRow({
  id: 'c1', nameFa: 'رستوران و کافه', targetRial: 450_000_000, kind: GoalKind.CAP, categoryId: 'cat_dining',
  period: GoalPeriod.MONTH, startsOn: first, unitId: 'usd', unitAmount: dollars,
});
const toman = (g: Goal, targetRial: number): Goal => {
  const { unitId: _u, unitAmount: _a, ...rest } = g;
  return { ...rest, targetRial };
};

// Ten million Toman kept when the dollar was 50,000 is 200 dollars; two million spent at 100,000 is 20.
const saved = [entry(first, 100_000_000), entry(first + 10, -20_000_000)];
const days = { [first]: 50_000, [first + 10]: 100_000 };

describe('the one door', () => {
  it('a row in a unit is priced at today\'s rate, and with no rate has no figure at all', () => {
    expect(targetRialToday(cap(500), rates)).toBe(500_000_000);
    expect(targetRialToday(cap(500), {})).toBeNull();
    expect(targetRialToday(toman(cap(0), 50_000_000), {})).toBe(50_000_000);
    expect(installmentPaymentRial(cap(20), rates)).toBe(targetRialToday(cap(20), rates));
  });

  it('re-saving a goal in the same unit and amount keeps its stored figure', () => {
    expect(keptTargetRial(goal(1000), 1_000_000_000, 'usd', 1000)).toBe(400_000_000);
    expect(keptTargetRial(goal(1000), 1_100_000_000, 'usd', 1100)).toBe(1_100_000_000);
    expect(keptTargetRial(goal(1000), 30_000_000, '', 0)).toBe(30_000_000);
  });
});

describe('a goal in a unit', () => {
  it('counts each day at that day\'s rate', () => {
    const p = goalProgress(goal(1000), saved, today, { rates, dayRates: days });
    expect(p.units!.current).toBeCloseTo(180, 9);
    expect(p.units!.remaining).toBeCloseTo(820, 9);
    expect(p.units!.atToday).toBe(false);
    expect(p.share).toBeCloseTo(0.18, 4);
    expect(p.remainingRial).toBe(820_000_000);
    expect(p.targetRial).toBe(1_000_000_000);
    expect(goalFigureFa(p)).toBe('۱۸۰ از ۱٬۰۰۰ دلار آمریکا');
  });

  it('a rise in the dollar takes nothing back from what she put aside', () => {
    const dearer = goalProgress(goal(1000), saved, today, { rates: { usd: 200_000 }, dayRates: days });
    expect(dearer.units!.current).toBeCloseTo(180, 9);
    expect(dearer.remainingRial).toBe(1_640_000_000);
  });

  it('a day with no rate near it is counted at today\'s, and the card says so', () => {
    const p = goalProgress(goal(1000), saved, today, { rates, dayRates: { [first + 13]: 80_000 } });
    expect(p.units!.current).toBeCloseTo(75, 9);
    expect(p.units!.atToday).toBe(true);
    expect(GOAL_AT_TODAY_FA).toBe('نرخ بعضی روزها رو نداشتیم؛ پس‌انداز اون روزها با نرخ امروز حساب شده.');
    const flat = goalProgress(goal(1000), saved, today, { rates });
    expect(flat.units!.current).toBeCloseTo(80, 9);
    expect(flat.units!.atToday).toBe(true);
  });

  it('with no rate for a day and none today, progress is unknown — never zero', () => {
    const p = goalProgress(goal(1000), saved, today);
    expect(p.units!.current).toBeNull();
    expect(p.currentRial).toBeNull();
    expect(p.remainingRial).toBeNull();
    expect(p.done).toBe(false);
    expect(p.underWater).toBe(false);
    expect(goalFigureFa(p)).toBe('۱٬۰۰۰ دلار آمریکا');
    expect(goalNoteFa(p)).toEqual(['نرخ دلار آمریکا رو نداریم، برای همین معلوم نیست چقدر جمع شده.', false]);
    const byDay = goalProgress(goal(1000), saved, today, { dayRates: days });
    expect(byDay.units!.current).toBeCloseTo(180, 9);
    expect(byDay.remainingRial).toBeNull();
  });

  it('the monthly rate is said in the unit, rounded up, with today\'s Toman beside it', () => {
    const p = goalProgress(goal(1000, today + 59), saved, today, { rates, dayRates: days });
    expect(p.units!.perMonth).toBeCloseTo(410, 9);
    expect(p.perMonthRial).toBe(410_000_000);
    expect(goalNoteFa(p)).toEqual(['برای رسیدن به هدف، ماهی ۴۱۰ دلار آمریکا، حدود ۴۱ میلیون تومان لازمه.', false]);
    const thirds = goalProgress(goal(1180, today + 89), saved, today, { rates, dayRates: days });
    expect(thirds.units!.perMonth).toBeCloseTo(333.34, 9);
  });

  it('is met in dollars', () => {
    const p = goalProgress(goal(150), saved, today, { rates, dayRates: days });
    expect(p.done).toBe(true);
    expect(p.share).toBeCloseTo(1, 4);
    expect(goalNoteFa(p)).toEqual(['به هدفت رسیدی.', true]);
  });

  it('an old row, with no unit, reads as Toman exactly as before', () => {
    const p = goalProgress(toman(goal(0), 60_000_000), saved, today, { rates, dayRates: days });
    expect(p.units).toBeUndefined();
    expect(p.currentRial).toBe(80_000_000);
    expect(p.targetRial).toBe(60_000_000);
    expect(goalFigureFa(p)).toBe('۸ میلیون از ۶ میلیون');
  });
});

describe('a cap in a unit', () => {
  const spent = [entry(first + 2, -410_000_000)];

  it('is priced today and warned against the re-priced roof', () => {
    const near = budgetProgress(cap(500), spent, today, { rates });
    expect(near.capRial).toBe(500_000_000);
    expect(near.percent).toBe(82);
    expect(near.level).toBe(BudgetLevel.NEAR);
    expect(budgetUnitFa(near)).toBe('سقف: ۵۰۰ دلار آمریکا، حدود ۵۰ میلیون تومان');
    expect(budgetFigureFa(near)).toBe('۴۱ میلیون از ۵۰ میلیون');
    const said = budgetNews([near], []);
    expect(said.alerts).toEqual([near]);
    const close = budgetProgress(cap(500), spent, today, { rates: { usd: 85_000 } });
    expect(close.level).toBe(BudgetLevel.CLOSE);
    const again = budgetNews([close], said.marks);
    expect(again.alerts).toEqual([close]);
    expect(budgetNews([close], again.marks).alerts).toEqual([]);
  });

  it('with no rate judges nothing and says why', () => {
    const p = budgetProgress(cap(500), spent, today);
    expect(p.capRial).toBeNull();
    expect(p.level).toBe(BudgetLevel.OK);
    expect(p.over).toBe(false);
    expect(p.perDayRial).toBeNull();
    expect(budgetNoteFa(p)).toBe('');
    expect(budgetFigureFa(p)).toBe('۴۱ میلیون تومان خرج شده');
    expect(budgetUnitFa(p)).toBe('سقف: ۵۰۰ دلار آمریکا (نرخش رو نداریم)');
    expect(budgetNews([p], []).alerts).toEqual([]);
    expect(pressingBudget([p])).toBeNull();
  });

  it('the sheet names a cap in its own unit', () => {
    expect(budgetCapFa(cap(500))).toBe('۵۰۰ دلار آمریکا');
    expect(budgetCapFa(toman(cap(0), 450_000_000))).toBe('۴۵ میلیون تومان');
  });
});

describe('the rates kept by day', () => {
  it('a day\'s rate is its own, else the nearest within a week, the earlier on a tie', () => {
    const series = { 10: 1, 14: 2, 30: 3 };
    expect(rateOn(series, 10)).toBe(1);
    expect(rateOn(series, 12)).toBe(1);
    expect(rateOn(series, 13)).toBe(2);
    expect(rateOn(series, 21)).toBe(2);
    expect(rateOn(series, 22)).toBeNull();
  });
});
