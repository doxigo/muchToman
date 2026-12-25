/**
 * DuesCalendar.kt, one to one — تقویم سررسیدها: آینده's dues month by month, every payment of every
 * plan and bill and every cheque, on the day it falls due. A cheque she was given has its day here too,
 * and is in none of the counts and sums of what she pays ([owedOf]); it is said apart.
 *
 * Nothing new is stored. A payment is paid when the plan's links cover it — `paidCount` settles the
 * oldest first, as the payments sheet's schedule does — and a cheque once she said «پاس شد». A month
 * still to come is the same arithmetic on today's schedule at today's rate; the page says so once.
 */
import { chequeTitleFa, chequeWhenFa, isReceived } from './cheques';
import { MONTHS, faCompact, faNumber, moneyUnit, tomanOf } from './format';
import { inUnit, installmentDueOn, installmentIndexIn, installmentUnitsFa } from './installments';
import type { InstallmentProgress } from './installments';
import { jalaliMonthsAfter, jalaliOf } from './jalali';
import type { Goal } from './model';
import { ReportMonth, reportMonthOf } from './reports';

/** Where one due stands. Its words are [dueStateFa]; colour on screen only confirms them. */
export type DueState = 'PAID' | 'LATE' | 'TODAY' | 'SOON' | 'LATER';

/** What a due is, as a day cell counts it: «۲ قسط»، «۱ خرج ثابت»، «۱ چک». In this order. */
export const DUE_KINDS = { INSTALLMENT: 'قسط', BILL: 'خرج ثابت', CHEQUE: 'چک', CHEQUE_IN: 'چک دریافتی' } as const;
export type DueKind = keyof typeof DUE_KINDS;

/** One thing falling due in the month: a payment of a plan or a bill, or a cheque. */
export interface MonthDue {
  /** The plan's or the cheque's id — what its row opens. */
  id: string;
  kind: DueKind;
  title: string;
  day: number;
  /** One payment at today's rate (installmentPaymentRial), or the cheque's amount. Null with no rate. */
  rial: number | null;
  state: DueState;
  /** A plan in another unit says its own amount too: «۲۰ دلار آمریکا». */
  units?: string;
  /** The bank a cheque draws on or goes into, for its line. */
  bank?: string;
}

/** Whether a due is a cheque, either way. */
export const isChequeDue = (due: MonthDue): boolean => due.kind === 'CHEQUE' || due.kind === 'CHEQUE_IN';

/** What she pays: every due but the cheques she was given (DuesMonth.owed). */
export const owedOf = (dues: readonly MonthDue[]): MonthDue[] => dues.filter((d) => d.kind !== 'CHEQUE_IN');

/** One month of the calendar. */
export interface DuesMonth {
  month: ReportMonth;
  /** By day; on one day the cheques first, as dueSoon has them. */
  dues: MonthDue[];
  /** Everything she pays ([owedOf]) with a Toman figure, paid or not; null when none has one. */
  totalRial: number | null;
  /** The plans in another unit with no rate today, by name — left out of [totalRial], never as zero. */
  unpriced: string[];
  /** How many of what she pays are paid. */
  paid: number;
}

/** Where a due falling on [day] stands on [today]: the calendar's one rule, and an installment card's. */
export const dueState = (day: number, paid: boolean, today: number, soonDays: number): DueState =>
  paid ? 'PAID' : day < today ? 'LATE' : day === today ? 'TODAY' : day - today <= soonDays ? 'SOON' : 'LATER';

/**
 * [month]'s dues. [installments] are every plan, paid off ones too; [cheques] every cheque, hers and
 * received, passed ones too. [soonDays] is how far ahead a due is near — خانه's own window.
 */
export function duesMonth(month: ReportMonth, installments: readonly InstallmentProgress[], cheques: readonly Goal[],
  today: number, soonDays: number): DuesMonth {
  const state = (day: number, paid: boolean): DueState => dueState(day, paid, today, soonDays);
  const dated = cheques.filter((c) => c.startsOn >= month.startDay && c.startsOn < month.endDay).map((c): MonthDue => ({
    id: c.id, kind: isReceived(c) ? 'CHEQUE_IN' : 'CHEQUE', title: chequeTitleFa(c), day: c.startsOn, rial: c.targetRial,
    state: state(c.startsOn, c.endsOn != null), bank: c.categoryId ?? '',
  }));
  const payments = installments.flatMap((p): MonthDue[] => {
    const index = installmentIndexIn(p.plan, month.startDay);
    if (index == null || (p.count != null && index >= p.count)) return [];
    const day = installmentDueOn(p.plan, index);
    return [{
      id: p.plan.id, kind: p.count == null ? 'BILL' : 'INSTALLMENT', title: p.plan.nameFa, day, rial: p.paymentRial,
      state: state(day, p.paidCount > index), ...(inUnit(p.plan) ? { units: installmentUnitsFa(p.plan, 1) } : {}),
    }];
  });
  // Stable, as Kotlin's sortedBy is.
  const dues = [...dated, ...payments].sort((a, b) => a.day - b.day);
  const owed = owedOf(dues);
  const priced = owed.filter((d) => d.rial != null);
  return {
    month,
    dues,
    totalRial: priced.length ? priced.reduce((sum, d) => sum + (d.rial ?? 0), 0) : null,
    unpriced: dues.filter((d) => d.rial == null).map((d) => d.title),
    paid: owed.filter((d) => d.state === 'PAID').length,
  };
}

/**
 * How far past this month the calendar runs for a bill, which has no last payment.
 *
 * ponytail: a year past this month (or past a bill's first payment, if later) — far enough to plan a
 * year around, and a rent two years out is a guess; widen it if somebody plans further ahead.
 */
export const BILL_MONTHS_AHEAD = 12;

/**
 * The months the calendar steps through: the earliest plan start or cheque date to the last payment or
 * cheque date, [BILL_MONTHS_AHEAD] past this month for a bill — and this month always.
 */
export function duesBounds(installments: readonly InstallmentProgress[], cheques: readonly Goal[], today: number):
  { first: ReportMonth; last: ReportMonth } {
  const here = reportMonthOf(today);
  const starts = [...installments.map((p) => p.plan.startsOn), ...cheques.map((c) => c.startsOn)];
  const ends = [
    ...installments.map((p) => p.plan.endsOn ?? jalaliMonthsAfter(Math.max(today, p.plan.startsOn), BILL_MONTHS_AHEAD)),
    ...cheques.map((c) => c.startsOn),
  ];
  let first = here;
  let last = here;
  for (const day of starts) { const m = reportMonthOf(day); if (m.compareTo(first) < 0) first = m; }
  for (const day of ends) { const m = reportMonthOf(day); if (m.compareTo(last) > 0) last = m; }
  return { first, last };
}

/**
 * A due's state in words: «پرداخت‌شده» (a cheque «پاس شده», its own word), «عقب افتاده» as خانه says it,
 * the countdown «امروز» / «فردا» / «۳ روز مونده» while it is near, and «زمان‌بندی‌شده» past that.
 */
export function dueStateFa(due: MonthDue, today: number): string {
  switch (due.state) {
    case 'PAID': return isChequeDue(due) ? 'پاس شده' : 'پرداخت‌شده';
    case 'LATE': return 'عقب افتاده';
    case 'TODAY': case 'SOON': return chequeWhenFa(due.day, today);
    case 'LATER': return 'زمان‌بندی‌شده';
  }
}

/** One day cell, said: «۱۲ آذر، ۲ قسط، ۱ تا عقب افتاده، ۱ تا پرداخت‌شده». A day with nothing is its date. */
export function duesDayFa(day: number, dues: readonly MonthDue[], today: number): string {
  const date = jalaliOf(day);
  const words = new Map<string, number>();
  for (const due of dues) { const word = dueStateFa(due, today); words.set(word, (words.get(word) ?? 0) + 1); }
  const parts = [`${faNumber(date.day)} ${MONTHS[date.month - 1]}`];
  if (day === today && !words.has('امروز')) parts.push('امروز');
  for (const [kind, fa] of Object.entries(DUE_KINDS)) {
    const n = dues.filter((d) => d.kind === kind).length;
    if (n > 0) parts.push(`${faNumber(n)} ${fa}`);
  }
  if (words.size === 1) parts.push(...words.keys());
  else for (const [word, n] of words) parts.push(`${faNumber(n)} تا ${word}`);
  return parts.join('، ');
}

/**
 * «۲ چک دریافتی، ۸۰ میلیون تومان.», with «تو جمع بالا نیست» when there is a sum above it to be missing
 * from — or null in a month she was given none for.
 */
export function duesReceivedFa(month: DuesMonth): string | null {
  const received = month.dues.filter((d) => d.kind === 'CHEQUE_IN');
  if (received.length === 0) return null;
  return `${faNumber(received.length)} چک دریافتی، ${faCompact(tomanOf(received.reduce((sum, d) => sum + (d.rial ?? 0), 0)))} ${moneyUnit()}` +
    (month.totalRial != null ? '؛ تو جمع بالا نیست.' : '.');
}

/** «۲ از ۵ تا پرداخت شده.» — and first «به نرخ امروز.» when a plan in another unit is in the total. */
export const duesPaidFa = (month: DuesMonth): string =>
  (month.dues.some((d) => d.units != null && d.rial != null) ? 'به نرخ امروز. ' : '') +
  `${faNumber(month.paid)} از ${faNumber(owedOf(month.dues).length)} تا پرداخت شده.`;

/**
 * The key under خانه's month (DuesCalendar.kt duesKeyFa): a word for each colour its grid draws, most
 * pressing first, and only the colours this month has. «نزدیک» stands for امروز and the countdown
 * together, which the grid tints alike; each due's own state is the page's word, so a key that said
 * more would be the rows again.
 */
export function duesKeyFa(month: DuesMonth): [DueState, string][] {
  const drawn = new Set<DueState>(month.dues.map((d) => (d.state === 'TODAY' ? 'SOON' : d.state)));
  const key: [DueState, string][] = [['LATE', 'عقب افتاده'], ['SOON', 'نزدیک'], ['LATER', 'زمان‌بندی‌شده'], ['PAID', 'پرداخت‌شده']];
  return key.filter(([state]) => drawn.has(state));
}

/** «آذر ۱۴۰۵ سررسیدی نداره.» */
export const duesEmptyFa = (month: ReportMonth): string => `${month.fa} سررسیدی نداره.`;

/** Said once, under a month still to come. */
export const DUES_AHEAD_FA = 'ماه‌های بعد رو از روی برنامه‌ی الان حساب کردیم.';

/** «۱ چک دریافتی», or null with none. */
function receivedCountFa(now: DuesMonth): string | null {
  const n = now.dues.length - owedOf(now.dues).length;
  return n > 0 ? `${faNumber(n)} چک دریافتی` : null;
}

/** The door's line on آینده: «این ماه ۵ سررسید داری», «این ماه ۱ چک دریافتی داری» or «این ماه سررسیدی نداری». */
export function duesDoorFa(now: DuesMonth): string {
  const owed = owedOf(now.dues).length;
  const received = receivedCountFa(now);
  if (owed > 0) return `این ماه ${faNumber(owed)} سررسید داری`;
  return received ? `این ماه ${received} داری` : 'این ماه سررسیدی نداری';
}

/**
 * The door's line on خانه, under what falls due soon: the month as a whole, which the rows above it —
 * only what is still to come, four at most — never say. «این ماه ۷ سررسید داری، ۲ تا پرداخت شده، ۱ چک
 * دریافتی».
 */
export const duesHomeFa = (now: DuesMonth): string => [
  duesDoorFa(now),
  now.paid > 0 ? `${faNumber(now.paid)} تا پرداخت شده` : null,
  owedOf(now.dues).length > 0 ? receivedCountFa(now) : null,
].filter(Boolean).join('، ');

// ─────────────────────────── one plan's window ───────────────────────────

/** One payment on an installment card's window (DuesCalendar.kt WindowPayment) — see [installmentWindow]. */
export interface WindowPayment {
  /** Which payment, from 0: «قسط پانزدهم» is 14. */
  index: number;
  day: number;
  state: DueState;
  /** The one the next link settles: the row that opens the way to record it. */
  current: boolean;
  /** Its state in words: «پرداخت شد», a countdown, «بعدی». */
  word: string;
}

/**
 * An installment card's three payments: the last one paid, the one due now — the first not covered,
 * which the next link settles, as paidCount counts — and the one after; fewer at either end of the
 * plan. None for a plan paid off, and none for a bill: a rent has no run to place her in, and its
 * card's one sentence already says this month and the next. The countdown is the cheque card's corner
 * (chequeWhenFa); the one after says «بعدی» unless its day has come too, said in the same words.
 */
export function installmentWindow(progress: InstallmentProgress, today: number, soonDays: number): WindowPayment[] {
  const { count } = progress;
  if (count == null || progress.done) return [];
  const now = progress.paidCount;
  return [now - 1, now, now + 1].filter((i) => i >= 0 && i < count).map((i) => {
    const day = installmentDueOn(progress.plan, i);
    const word = i < now ? 'پرداخت شد' : i === now || day <= today ? chequeWhenFa(day, today) : 'بعدی';
    return { index: i, day, state: dueState(day, i < now, today, soonDays), current: i === now, word };
  });
}
