/**
 * «خلاصهٔ روزانه» (Summary.kt) — one note a day in place of a note per payment, cheque and budget.
 *
 * The phone posts it at her hour while the app is closed. A browser cannot wake itself, so here it
 * comes the first time the app is open at or after that hour ([announce] in plans.ts) — the same
 * words, once a day. Off by default, as on the phone.
 */
import type { BudgetProgress } from './budget';
import { budgetAlertTitle } from './budget';
import type { ChequeAccount } from './cheques';
import { chequeReminderTitle, chequeWarningFa } from './cheques';
import { faNumber } from './format';
import type { InstallmentProgress } from './installments';
import { installmentReminderTitle, installmentUpcoming } from './installments';
import type { Goal } from './model';

/** The Tehran hours the summary can come at, -1 for none — a note per thing, as before it existed. */
export const DAILY_SUMMARY_HOURS = [-1, 8, 13, 21];

/** The setting's answer, on the تنظیمات row and in its sheet. */
export function dailySummaryFa(hour: number): string {
  if (hour === 8) return '۸ صبح';
  if (hour === 13) return '۱ ظهر';
  if (hour === 21) return '۹ شب';
  return 'خاموش';
}

/** The sheet's caption: what the switch changes, and the one note it does not. */
export const DAILY_SUMMARY_CAPTION =
  'به‌جای یه اعلان برای هر قسط، چک و بودجه، روزی یه بار همه رو با هم می‌گیم. چند روز جلوتر رو ' +
  '«یادآوری قسط و چک» تعیین می‌کنه. چکی که موجودی حسابش کمه، همون موقع جدا هم گفته می‌شه.';

/** The day [progress]'s next payment falls due when that is inside the window, else null. */
export function summaryDue(progress: InstallmentProgress, daysBefore: number, today: number): number | null {
  const due = installmentUpcoming(progress, today);
  return due != null && daysBefore >= 0 && due - today <= daysBefore ? due : null;
}

/**
 * What the summary says on [today], one line each: payments and open cheques inside [daysBefore]
 * (-1 for none), soonest first, then [budgets] — budgetNews's alerts, already only the news.
 * Empty is silence. The words are the separate notes' own titles.
 */
export function dailySummaryLines(
  installments: readonly InstallmentProgress[],
  cheques: readonly Goal[],
  budgets: readonly BudgetProgress[],
  accounts: readonly ChequeAccount[],
  daysBefore: number,
  today: number,
): string[] {
  const open = cheques.filter((c) => c.endsOn == null);
  const owed: Array<[number, string]> = open
    .filter((c) => daysBefore >= 0 && c.startsOn >= today && c.startsOn - today <= daysBefore)
    .map((c) => {
      const warning = chequeWarningFa(c, open, accounts, today, daysBefore);
      return [c.startsOn, chequeReminderTitle(c, today) + (warning ? `؛ ${warning}` : '')];
    });
  const payments: Array<[number, string]> = [];
  for (const p of installments) {
    const due = summaryDue(p, daysBefore, today);
    if (due != null) payments.push([due, installmentReminderTitle(p.plan, due, today)]);
  }
  // Stable, so a cheque sorts ahead of a payment on the same day: it is the one that can bounce.
  return [...owed, ...payments].sort((a, b) => a[0] - b[0]).map(([, line]) => line).concat(budgets.map(budgetAlertTitle));
}

/** «خلاصهٔ امروز: ۳ مورد». A colon, not «•», beside the digit: the title is bold. */
export const dailySummaryTitle = (count: number): string => `خلاصهٔ امروز: ${faNumber(count)} مورد`;
