/**
 * Cheques.kt, one to one — «چک صیادی», cheques she has written and ones she was given.
 *
 * A cheque is a `goal` row with `kind = cheque`: the amount in `targetRial`, the date on it in
 * `startsOn`, the bank it draws on (a Bank name, the key the bank accounts sheet folds its balance
 * under) in `categoryId`, who or what it is for in `nameFa` (blank if she left it), and in `endsOn`
 * the day she said «پاس شد» — null while it is still out there. No new store: the backup carries the
 * goals table whole, so it carries cheques. Always private: `shared` is false, never synced.
 *
 * When the account cannot cover a cheque as its date nears, the card says so in words, with the
 * figure missing.
 *
 * One she was given is the same row under its own kind, `cheque_in`: `nameFa` is who it is from, and
 * `categoryId` the account it goes into, null when she did not say. It is reminded of and stands on the
 * calendar as hers do, and is in no sum — a cheque can bounce, and the money shows in the account once
 * it lands. So it never warns of a balance, and says «چک دریافتی» wherever it appears.
 *
 * ponytail: settled by her tap, and with no «برگشت خورد» for one that bounced.
 */
import type { BankAccountView } from './derived';
import { faCompact, faDate, faNumber, shownOf, tomanOf, moneyUnit } from './format';
import { GoalKind, GoalPeriod } from './goals';
import { installmentUnitsFa, installmentWhenFa, remindAwake } from './installments';
import type { InstallmentProgress } from './installments';
import { jalaliDay, jalaliMonthLength, jalaliOf, tehranDay } from './jalali';
import type { Goal } from './model';
import type { Insight } from './reports';
import { MAX_PLAUSIBLE_RIAL, bankFa } from './sms';

/** What the warning reads off an account — the bank accounts sheet's own rows. */
export type ChequeAccount = Pick<BankAccountView, 'bank' | 'balanceRial' | 'anchored'> & { key?: string };

/** A cheque either way — written or received. */
export const isCheque = (goal: Goal): boolean => goal.kind === GoalKind.CHEQUE || isReceived(goal);

/** A cheque she was given. */
export const isReceived = (goal: Goal): boolean => goal.kind === GoalKind.CHEQUE_IN;

/** A cheque she has just written, or was given ([received]), or null when the answers are not one: only hers must name a bank. */
export function newCheque(id: string, nameFa: string, amountRial: number, due: number, bank: string, now: number, mineId = '',
  received = false): Goal | null {
  if (amountRial <= 0 || amountRial > MAX_PLAUSIBLE_RIAL || (bank.trim() === '' && !received)) return null;
  return {
    id, nameFa: nameFa.trim().slice(0, 40), targetRial: amountRial,
    kind: received ? GoalKind.CHEQUE_IN : GoalKind.CHEQUE, categoryId: bank.trim() === '' ? null : bank,
    period: GoalPeriod.ONCE, startsOn: due, endsOn: null, createdAt: now, updatedAt: now, deleted: false, shared: false,
    ownerMemberId: mineId, editedByMemberId: mineId,
  };
}

const bySooner = (a: Goal, b: Goal): number => a.startsOn - b.startsOn || a.createdAt - b.createdAt;

/** Her cheques of one [kind] still out there — not passed, not deleted — soonest first, ties in the order written. */
export function openCheques(goals: readonly Goal[], kind: Goal['kind'] = GoalKind.CHEQUE): Goal[] {
  return goals.filter((g) => g.kind === kind && !g.deleted && g.endsOn == null).sort(bySooner);
}

/**
 * The card's title: who it is for, or the bank when she left that blank. A received one says what it is
 * before whose it is — «چک دریافتی «علی»» — since a name alone reads as money she owes.
 */
export const chequeTitleFa = (cheque: Goal): string =>
  (isReceived(cheque) ? chequeFa(cheque) : cheque.nameFa.trim() || `چک ${bankFa(cheque.categoryId ?? '')}`);

/** The cheque inside a sentence: «چک «اجاره»», or «چک بانک ملت» with no name to quote. */
function chequeFa(cheque: Goal): string {
  const word = isReceived(cheque) ? 'چک دریافتی' : 'چک';
  if (cheque.nameFa.trim()) return `${word} «${cheque.nameFa}»`;
  return isReceived(cheque) ? word : chequeTitleFa(cheque);
}

/** «از بانک ملت»; for a received one «به بانک ملت», or null when she did not say where it goes. */
export const chequeBankFa = (bank: string | null | undefined, received: boolean): string | null =>
  (!received ? `از ${bankFa(bank ?? '')}` : bank ? `به ${bankFa(bank)}` : null);

/** «۳ روز مونده», «فردا», «امروز», «۲ روز گذشته» — the card's corner; «فردا» as home and the reminder say it. */
export function chequeWhenFa(due: number, today: number): string {
  if (due === today) return 'امروز';
  if (due === today + 1) return 'فردا';
  return due > today ? `${faNumber(due - today)} روز مونده` : `${faNumber(today - due)} روز گذشته`;
}

/**
 * The card's warning, or null while there is nothing to warn of: the date is further off than
 * [daysBefore] (never less than the day itself), or the account holds every open cheque on it up to
 * and including this one, or it is one she was given, which draws on somebody else's. [open] can hold
 * both kinds; only hers count against a balance. Unknown — no account, or only a running sum — is said as unknown. What is
 * needed or missing is said to the Toman: a shortfall read low is a cheque that still bounces.
 */
export function chequeWarningFa(cheque: Goal, open: readonly Goal[], accounts: readonly ChequeAccount[], today: number, daysBefore: number): string | null {
  if (isReceived(cheque) || cheque.startsOn - today > Math.max(daysBefore, 0)) return null;
  const bank = bankFa(cheque.categoryId ?? '');
  const need = cheque.targetRial + open
    .filter((c) => c.id !== cheque.id && !isReceived(c) && c.categoryId === cheque.categoryId && bySooner(c, cheque) < 0)
    .reduce((sum, c) => sum + c.targetRial, 0);
  // A cheque names its bank, not which of its accounts: read against the first, which keeps the bank's name.
  const account = accounts.find((a) => (a.key ?? a.bank) === cheque.categoryId && a.anchored);
  if (!account) return `موجودی حساب ${bank} رو نمی‌دونیم؛ مطمئن شو ${faNumber(shownOf(tomanOf(need)))} ${moneyUnit()} توش هست.`;
  if (account.balanceRial >= need) return null;
  const earlier = need > cheque.targetRial ? 'با چک‌های زودتر همین حساب، ' : '';
  return `تو حساب ${bank} ${faCompact(tomanOf(account.balanceRial))} ${moneyUnit()} هست؛ ` +
    `${earlier}${faNumber(shownOf(tomanOf(need - account.balanceRial)))} ${moneyUnit()} کمه.`;
}

/** Under a received cheque's answers: that it is in no figure until the bank says the money came. */
export const CHEQUE_RECEIVED_NOTE_FA = 'مبلغش تو جمع دارایی‌هات نیست تا به حسابت بشینه.';

// ─────────────────────────── on home ───────────────────────────

/** One thing آینده has falling due soon, as خانه's آینده section lists it (Cheques.kt DueItem). */
export interface DueItem {
  title: string;
  day: number;
  /** Null for a plan in another unit with no rate today: [units] is then the whole figure. */
  rial: number | null;
  /** The bank a cheque draws on or goes into, for its logo, blank when she did not say; null for a plan's payment. */
  bank: string | null;
  /** The sentence that needs her — a cheque its account cannot cover, a payment behind — or null. */
  warning: string | null;
  /** A plan in another unit says its own amount too: «۲۰ دلار آمریکا». Absent for Toman. */
  units?: string;
}

/**
 * What falls due in the next [days], soonest first: every open cheque, and the first unpaid payment of
 * every plan — one already behind sorts first, stated at what is behind. A cheque's warning is the
 * card's own, on the reminder's window (Cheques.kt dueSoon).
 */
export function dueSoon(cheques: readonly Goal[], installments: readonly InstallmentProgress[], accounts: readonly ChequeAccount[],
  today: number, daysBefore: number, days = 14): DueItem[] {
  const open = cheques.filter((c) => c.endsOn == null);
  const owed = open.filter((c) => c.startsOn <= today + days).map((c): DueItem => ({
    title: chequeTitleFa(c), day: c.startsOn, rial: c.targetRial, bank: c.categoryId ?? '',
    warning: chequeWarningFa(c, open, accounts, today, daysBefore),
  }));
  const payments = installments.flatMap((p): DueItem[] => {
    if (p.done || p.nextDue == null || p.nextDue > today + days) return [];
    const { behind } = p;
    return [{
      title: p.plan.nameFa, day: p.nextDue, rial: behind ? p.overdueRial : p.paymentRial, bank: null, warning: behind ? 'عقب افتاده' : null,
      ...(p.plan.unitId ? { units: installmentUnitsFa(p.plan, behind ? p.overdueCount : 1) } : {}),
    }];
  });
  // Stable, as Kotlin's sortedBy is: cheques before payments on the same day.
  return [...owed, ...payments].sort((a, b) => a.day - b.day);
}

/** The cheque worth home's attention card: inside the window, one the account cannot cover first. */
export function pressingCheque(open: readonly Goal[], accounts: readonly ChequeAccount[], today: number, daysBefore: number): Goal | null {
  const near = open.filter((c) => c.startsOn - today <= Math.max(daysBefore, 0));
  return near.find((c) => chequeWarningFa(c, open, accounts, today, daysBefore) != null) ?? near[0] ?? null;
}

/** «سررسید چک «اجاره» فرداست.» and, when it applies, the warning after it. */
export function chequeInsight(cheque: Goal, open: readonly Goal[], accounts: readonly ChequeAccount[], today: number, daysBefore: number): Insight {
  const warning = chequeWarningFa(cheque, open, accounts, today, daysBefore);
  return {
    text: `${chequeReminderTitle(cheque, today)}.${warning ? ` ${warning}` : ''}`,
    why: `چکی که خودت ثبت کردی: ${chequeLineFa(cheque)}، ${faDate(cheque.startsOn)}.`,
    refs: [],
    tone: 'ATTENTION',
  };
}

// ─────────────────────────── the reminder ───────────────────────────

/**
 * Which cheques are worth a reminder now, and what to remember having said — installmentNews's
 * arrangement, once per date and only a date still to come. Ids are uuid7s, so the marks share
 * `installmentMarks` with the plans' without meeting.
 */
export function chequeNews(open: readonly Goal[], daysBefore: number, said: Readonly<Record<string, number>>, now: number):
  { due: Goal[]; marks: Record<string, number> } {
  const today = tehranDay(now);
  const awake = remindAwake(now);
  const due: Goal[] = [];
  const marks: Record<string, number> = {};
  for (const cheque of open) {
    const day = cheque.startsOn;
    if (daysBefore >= 0 && awake && day >= today && day - today <= daysBefore && said[cheque.id] !== day) {
      due.push(cheque);
      marks[cheque.id] = day;
    } else if (said[cheque.id] != null) {
      marks[cheque.id] = said[cheque.id];
    }
  }
  return { due, marks };
}

/** «سررسید چک «اجاره» فرداست» — the note's title, and home's sentence. */
export const chequeReminderTitle = (cheque: Goal, today: number): string =>
  `سررسید ${chequeFa(cheque)} ${installmentWhenFa(cheque.startsOn - today)}`;

/** «۵۰ میلیون تومان از بانک ملت» — the cheque in one line; a received one «… به بانک ملت», or the amount alone. */
export const chequeLineFa = (cheque: Goal): string =>
  [`${faCompact(tomanOf(cheque.targetRial), 2)} ${moneyUnit()}`, chequeBankFa(cheque.categoryId, isReceived(cheque))].filter(Boolean).join(' ');

/** The warning when there is one; otherwise how much, from where, and when. */
export const chequeReminderBody = (cheque: Goal, open: readonly Goal[], accounts: readonly ChequeAccount[], today: number, daysBefore: number): string =>
  chequeWarningFa(cheque, open, accounts, today, daysBefore) ?? `${chequeLineFa(cheque)} • ${faDate(cheque.startsOn)}`;

// ─────────────────────────── the date she types ───────────────────────────

/** ASCII digits from either digit set, nothing else — manualTxn.tsx clockDigits, kept pure here. */
const digitsOf = (text: string): string => text.replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0))
  .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/\D/g, '');

/**
 * The date as printed on the cheque, typed as its eight digits («۱۴۰۵۰۹۱۵», drawn «۱۴۰۵/۰۹/۱۵»), as
 * a Tehran day — or null. A day past its month is refused, never clamped: «۳۱ مهر» is a typo.
 */
export function parseChequeDate(text: string): number | null {
  const digits = digitsOf(text);
  if (digits.length !== 8) return null;
  const year = Number(digits.slice(0, 4)); const month = Number(digits.slice(4, 6)); const day = Number(digits.slice(6));
  if (year < 1300 || year > 1499 || month < 1 || month > 12 || day < 1 || day > jalaliMonthLength(year, month)) return null;
  return jalaliDay(year, month, day);
}

/** A stored date back in the field, as she would have typed it: «14050915». */
export function chequeDateDigits(day: number): string {
  const j = jalaliOf(day);
  return `${j.year}${String(j.month).padStart(2, '0')}${String(j.day).padStart(2, '0')}`;
}

/**
 * A savings goal's deadline typed in this same field (GoalSheet's «تاریخ»), or null when it is not
 * one: unreadable, or a day already gone. The deadline the goal already has stands even once passed,
 * so an overdue goal can be renamed without a new date.
 */
export function typedDeadline(digits: string, today: number, kept: number | null): number | null {
  const day = parseChequeDate(digits);
  return day != null && (day >= today || day === kept) ? day : null;
}
