/**
 * آینده's shape (Future.kt is the same file): what the tab can hold, in the order the page lays it
 * out, and the order each list reads in — what asks for her first, what is fine after it.
 *
 * The page has one way to add anything, the title line's «+ تازه», which asks [FUTURE_ADD_FA] over
 * [FUTURE_CHOICES]. A kind she has none of takes no room on the page, so its one line of meaning
 * lives here, on the row that starts it.
 */
import type { BudgetProgress } from './budget';
import type { CategoryGlyph } from './categoryIcon';
import type { GoalProgress } from './goals';
import type { InstallmentProgress } from './installments';
import type { Goal } from './model';

export type FutureKind = 'INSTALLMENT' | 'CHEQUE' | 'BUDGET' | 'GOAL' | 'WANTED' | 'LOAN';

/** One row of the chooser: what it adds, what that is for, and its mark. */
export interface FutureChoice { kind: FutureKind; title: string; sub: string; glyph: CategoryGlyph }

/** The title pill's word and its name aloud, the chooser's question, and the tab before she has added anything. */
export const FUTURE_ADD_WORD_FA = 'تازه';
export const FUTURE_ADD_LABEL_FA = 'اضافه کردن به آینده';
export const FUTURE_ADD_FA = 'چی اضافه می‌کنی؟';
export const FUTURE_EMPTY_TITLE_FA = 'هنوز چیزی اضافه نکردی';
export const FUTURE_EMPTY_FA =
  'بودجه، هدف، قسط و چک، چیزی که می‌خوای بخری یا قرضی که دادی و گرفتی رو از دکمه «+ تازه» بالای صفحه اضافه کن.';

/** The page's sections, by name. */
export const FUTURE_DUES_FA = 'سررسیدها';
export const FUTURE_BUDGETS_FA = 'بودجه‌ها';
export const FUTURE_GOALS_FA = 'هدف‌ها';

/** What «+ تازه» offers, in the page's own order: what falls due, what she limits, what she is after, who owes whom. */
export const FUTURE_CHOICES: readonly FutureChoice[] = [
  { kind: 'INSTALLMENT', title: 'قسط یا خرج ثابت', glyph: 'INSTALMENT', sub: 'وام، اجاره، قبض، بیمه؛ هر چی سر موعد می‌دی.' },
  { kind: 'CHEQUE', title: 'چک', glyph: 'RECEIPT', sub: 'چکی که دادی یا گرفتی؛ اگه حساب چکت کم باشه می‌گیم.' },
  { kind: 'BUDGET', title: 'بودجه', glyph: 'PERCENT', sub: 'سقف کل خرجت یا یه دسته؛ نزدیکش خبرت می‌کنیم.' },
  { kind: 'GOAL', title: 'هدف', glyph: 'STAR', sub: 'مبلغی که می‌خوای تا یه روزی جمع کنی.' },
  { kind: 'WANTED', title: 'می‌خوام بخرم', glyph: 'TAG', sub: 'چیزی که می‌خوای بخری، با قیمت امروزش.' },
  { kind: 'LOAN', title: 'طلب یا بدهی', glyph: 'LEND', sub: 'قرضی که دادی یا گرفتی؛ کنار جمع دارایی‌هات، نه توش.' },
];

/** One row of «سررسیدها»: a plan — an installment or a bill — or a cheque. */
export type FutureDue = { kind: 'CHEQUE'; cheque: Goal } | { kind: 'PLAN'; progress: InstallmentProgress };

/** The day a due is waiting on: a cheque's own date; a plan's first payment not yet covered, or none once paid off. */
const dueDay = (due: FutureDue): number =>
  due.kind === 'CHEQUE' ? due.cheque.startsOn : due.progress.nextDue ?? Number.POSITIVE_INFINITY;

/**
 * «سررسیدها» in the order they ask for her: by the day the oldest thing still owed fell or falls due,
 * so what is late leads — the furthest behind first — then what comes soonest, and a plan paid off,
 * which asks for nothing, closes the list. Stable, as خانه's own list is (dueSoon): on one day a cheque
 * stands before a payment.
 */
export function futureDues(installments: readonly InstallmentProgress[], cheques: readonly Goal[]): FutureDue[] {
  const all: FutureDue[] = [
    ...cheques.map((cheque): FutureDue => ({ kind: 'CHEQUE', cheque })),
    ...installments.map((progress): FutureDue => ({ kind: 'PLAN', progress })),
  ];
  // Compared, not subtracted: two plans paid off are both at infinity, and ∞ − ∞ is not a number.
  return all.sort((a, b) => (dueDay(a) === dueDay(b) ? 0 : dueDay(a) < dueDay(b) ? -1 : 1));
}

/** The caps furthest along first — over its roof, then nearest it — as خانه lists them. Stable. */
export const budgetsByUrgency = (budgets: readonly BudgetProgress[]): BudgetProgress[] =>
  [...budgets].sort((a, b) => b.percent - a.percent);

/** Where a goal stands in the list: one with a deadline, one without, one already reached. */
const goalRank = (g: GoalProgress): number => (g.done ? 2 : g.goal.endsOn == null ? 1 : 0);

/**
 * Goals with a deadline first, the nearest leading — a deadline gone by is the nearest of all — then
 * the ones with none, and a goal reached last: it asks for nothing more. Stable.
 */
export const goalsByUrgency = (goals: readonly GoalProgress[]): GoalProgress[] =>
  [...goals].sort((a, b) => goalRank(a) - goalRank(b) || (goalRank(a) === 0 ? a.goal.endsOn! - b.goal.endsOn! : 0));
