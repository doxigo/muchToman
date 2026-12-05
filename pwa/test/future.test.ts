/** FutureTest: what «+ تازه» offers, and the order each of آینده's lists reads in. */
import { describe, expect, it } from 'vitest';
import type { BudgetProgress } from '../src/budget';
import { CATEGORY_GLYPHS } from '../src/categoryIcon';
import { FUTURE_CHOICES, budgetsByUrgency, futureDues, goalsByUrgency } from '../src/future';
import type { FutureDue } from '../src/future';
import type { GoalProgress } from '../src/goals';
import type { InstallmentProgress } from '../src/installments';
import type { Goal } from '../src/model';

// Only what the ordering reads: a plan's next unpaid day, a cheque's date, a cap's percent, a goal's deadline.
const plan = (id: string, nextDue: number | null) => ({ plan: { id }, nextDue }) as InstallmentProgress;
const cheque = (id: string, startsOn: number) => ({ id, startsOn }) as Goal;
const cap = (id: string, percent: number) => ({ goal: { id }, percent }) as BudgetProgress;
const goal = (id: string, endsOn: number | null, done = false) => ({ goal: { id, endsOn }, done }) as GoalProgress;
const named = (due: FutureDue): string => (due.kind === 'CHEQUE' ? due.cheque.id : due.progress.plan.id);

describe('آینده', () => {
  const today = 20_000;

  it('«+ تازه» offers each of the six kinds once, in the page\'s order, each with its line and a mark the app draws', () => {
    expect(FUTURE_CHOICES.map((c) => c.kind)).toEqual(['INSTALLMENT', 'CHEQUE', 'BUDGET', 'GOAL', 'WANTED', 'LOAN']);
    expect(FUTURE_CHOICES.map((c) => c.title)).toEqual(['قسط یا خرج ثابت', 'چک', 'بودجه', 'هدف', 'می‌خوام بخرم', 'طلب یا بدهی']);
    for (const c of FUTURE_CHOICES) {
      expect(c.sub.trim(), c.kind).not.toBe('');
      expect(CATEGORY_GLYPHS, c.kind).toContain(c.glyph);
    }
  });

  it('«سررسیدها» lead with what is late, the furthest behind first, then the soonest, and a plan paid off closes them', () => {
    const dues = futureDues(
      [plan('paid-off', null), plan('next-month', today + 30), plan('two-months-late', today - 60), plan('paid-too', null)],
      [cheque('in-a-week', today + 7), cheque('bounced', today - 2)],
    );
    expect(dues.map(named)).toEqual(['two-months-late', 'bounced', 'in-a-week', 'next-month', 'paid-off', 'paid-too']);
  });

  it('on one day a cheque stands before a payment, and each kind keeps the order it came in', () => {
    const dues = futureDues([plan('rent', today), plan('phone', today)], [cheque('first', today), cheque('second', today)]);
    expect(dues.map(named)).toEqual(['first', 'second', 'rent', 'phone']);
    expect(futureDues([], [])).toEqual([]);
  });

  it('budgets read over the cap first, then nearest it, a tie as it came — and her own list is left alone', () => {
    const list = [cap('quiet', 12), cap('over', 124), cap('near', 89), cap('near-too', 89)];
    expect(budgetsByUrgency(list).map((b) => b.goal.id)).toEqual(['over', 'near', 'near-too', 'quiet']);
    expect(list.map((b) => b.goal.id)).toEqual(['quiet', 'over', 'near', 'near-too']);
  });

  it('goals read by deadline, one gone by first, then those with none, and one reached last', () => {
    const list = [
      goal('someday', null), goal('reached', today + 1, true), goal('spring', today + 90), goal('overdue', today - 5),
      goal('someday-too', null), goal('reached-no-date', null, true),
    ];
    expect(goalsByUrgency(list).map((g) => g.goal.id))
      .toEqual(['overdue', 'spring', 'someday', 'someday-too', 'reached', 'reached-no-date']);
  });
});
