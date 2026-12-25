/**
 * Reports.kt, one to one: what a month did, worked out from the ledger and nothing else. Every
 * figure is deterministic and can name the transactions it came from; the narrative is a template
 * over these numbers, never prose asked to be true.
 *
 * Four rules run through all of it, as on the phone:
 *  - A transfer is neither income nor spending.
 *  - Money that only passes through (قرض, همسر) is held apart and named, never hidden.
 *  - Never celebrate spending fewer Toman — inflation makes a nominal fall meaningless. Every
 *    comparison is a rate, a share, or a number of days.
 *  - A month only speaks for itself: every range is closed-open, so a report on تیر cannot cite
 *    a transaction from مرداد, and today's cash is never a past month's runway.
 */
import { splitParts } from './edits';
import { budgetInsight, pressingBudget } from './budget';
import type { BudgetProgress } from './budget';
import { chequeInsight, pressingCheque } from './cheques';
import type { ChequeAccount } from './cheques';
import { INSTALLMENT_REMINDER_DEFAULT, inUnit, installmentIndexIn, installmentInsight, installmentsUnpricedFa, isBill, pressingInstallment } from './installments';
import type { InstallmentProgress } from './installments';
import { MONTHS, faCompact, faDigits, faNumber, faRate, faShare, faWeekdayDate, moneyUnit, tomanOf } from './format';
import { DAY_MS, TEHRAN_OFFSET_MS, jalaliDay, jalaliMonthLength, jalaliOf, weekStart } from './jalali';
import type { Goal, LedgerEntry } from './model';
import { PASS_THROUGH_CATEGORIES, usualSpelling } from './rules';
import { searchFold } from './catalog';

const div = (a: number, b: number): number => Math.trunc(a / b);

/** ۱۴۰۵ and never ۱٬۴۰۵: a year is a name, not a quantity. */
const faYearDigits = (year: number): string => faDigits(String(year));

// ─────────────────────────── the month as a value ───────────────────────────

/** One Jalali month, as a value that can be stepped through, compared and written down. */
export class ReportMonth {
  constructor(readonly year: number, readonly month: number) {
    if (!(month >= 1 && month <= 12)) throw new RangeError(`jalali month out of range: ${month}`);
  }

  /** The first Tehran day of the month. */
  get startDay(): number { return jalaliDay(this.year, this.month, 1); }
  /** The first day of the *next* month: every range here is `startDay until endDay`. */
  get endDay(): number { return this.startDay + jalaliMonthLength(this.year, this.month); }

  previous(): ReportMonth {
    return this.month === 1 ? new ReportMonth(this.year - 1, 12) : new ReportMonth(this.year, this.month - 1);
  }
  next(): ReportMonth {
    return this.month === 12 ? new ReportMonth(this.year + 1, 1) : new ReportMonth(this.year, this.month + 1);
  }
  back(months: number): ReportMonth {
    const total = this.ordinal - months;
    return new ReportMonth(div(total, 12), (total % 12) + 1);
  }

  /** «مرداد ۱۴۰۵». */
  get fa(): string { return `${MONTHS[this.month - 1]} ${faYearDigits(this.year)}`; }

  get ordinal(): number { return this.year * 12 + (this.month - 1); }
  compareTo(other: ReportMonth): number { return this.ordinal - other.ordinal; }
  equals(other: ReportMonth | null | undefined): boolean { return other != null && this.ordinal === other.ordinal; }
}

/** The smallest of [values] mapped, or null — a loop, since a spread has an argument ceiling. */
function minOf<T>(values: T[], of: (v: T) => number): number | null {
  let min: number | null = null;
  for (const v of values) { const n = of(v); if (min == null || n < min) min = n; }
  return min;
}

const indexOfMonth = (months: ReportMonth[], month: ReportMonth): number => months.findIndex((m) => m.equals(month));

/**
 * A run of whole Jalali months, [first] through [last] inclusive — or, when [week] is set, one
 * whole Iranian week, شنبه through جمعه. Never «the last ninety days»: half of فروردین against
 * half of اردیبهشت compares two things each missing a rent payment. Build week ranges through
 * [weekRange], which pins first/last to the month the week starts in.
 */
export class ReportRange {
  constructor(readonly first: ReportMonth, readonly last: ReportMonth, readonly week: number | null = null) {
    if (first.compareTo(last) > 0) throw new RangeError(`range runs backwards: ${first.fa} → ${last.fa}`);
  }

  /** How many months it holds. */
  get count(): number { return (this.last.year * 12 + this.last.month) - (this.first.year * 12 + this.first.month) + 1; }
  get startDay(): number { return this.week ?? this.first.startDay; }
  get endDay(): number { return this.week != null ? this.week + 7 : this.last.endDay; }

  get months(): ReportMonth[] {
    const out = [this.first];
    while (out[out.length - 1].compareTo(this.last) < 0) out.push(out[out.length - 1].next());
    return out;
  }

  /** The closed-open test every figure here is built on. */
  contains(day: number): boolean { return day >= this.startDay && day < this.endDay; }
  containsMonth(month: ReportMonth): boolean { return month.compareTo(this.first) >= 0 && month.compareTo(this.last) <= 0; }

  /**
   * The dollar rate this window's figures are read at: the mean of the days `rateHistory` holds
   * inside it, which is what freezes a month once it is over. Null, never a fallback, when the
   * window has no days on file — today's rate would re-price every month she has ever read.
   *
   * The keys are compared with this window's Tehran days as they are, exactly as the phone does
   * (Data.kt keys the history by UTC epoch day).
   *
   * ponytail: one rate for the whole window; convert each entry at its own day if a stretch
   * where the rial moved hard ever makes the difference matter.
   */
  usdRate(rateHistory: Readonly<Record<string, number>>): number | null {
    const values = Object.entries(rateHistory)
      .filter(([day, rate]) => this.contains(Number(day)) && rate > 0 && Number.isFinite(rate))
      .map(([, rate]) => rate);
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  }

  /**
   * How many days of this window have been lived, read on [today]: the whole length once it is
   * over, only the part so far for the one she is standing in. Never below one.
   */
  daysSoFar(today: number): number {
    return Math.max(Math.min(this.endDay, today + 1) - this.startDay, 1);
  }

  /** «مرداد ۱۴۰۵», «خرداد تا مرداد ۱۴۰۵», «۳ تا ۹ شهریور ۱۴۰۵» — the year said once where shared. */
  get fa(): string {
    const w = this.week;
    if (w != null) {
      const a = jalaliOf(w);
      const b = jalaliOf(w + 6);
      if (a.year !== b.year) {
        return `${faNumber(a.day)} ${MONTHS[a.month - 1]} ${faYearDigits(a.year)} تا ` +
          `${faNumber(b.day)} ${MONTHS[b.month - 1]} ${faYearDigits(b.year)}`;
      }
      if (a.month !== b.month) {
        return `${faNumber(a.day)} ${MONTHS[a.month - 1]} تا ` +
          `${faNumber(b.day)} ${MONTHS[b.month - 1]} ${faYearDigits(a.year)}`;
      }
      return `${faNumber(a.day)} تا ${faNumber(b.day)} ` +
        `${MONTHS[a.month - 1]} ${faYearDigits(a.year)}`;
    }
    if (this.first.equals(this.last)) return this.last.fa;
    if (this.first.year === this.last.year) return `${MONTHS[this.first.month - 1]} تا ${this.last.fa}`;
    return `${this.first.fa} تا ${this.last.fa}`;
  }

  /** What to call a window that ends at the month she is standing in — described by its length. */
  get recentFa(): string {
    if (this.week != null) return 'این هفته';
    if (this.count === 1) return 'این ماه';
    if (this.count === 12) return 'یک سال گذشته';
    return `${faNumber(this.count)} ماه گذشته`;
  }

  nameFa(current: boolean): string { return current ? this.recentFa : this.fa; }

  get beforeFa(): string {
    if (this.week != null) return 'هفتهٔ قبل';
    if (this.count === 1) return 'ماه قبل';
    return 'دورهٔ قبل';
  }

  /** The window of the same length immediately before this one. */
  before(): ReportRange {
    return this.week != null
      ? weekRange(this.week - 7)
      : new ReportRange(this.first.back(this.count), this.first.previous());
  }
}

/** The week beginning at [start] — a شنبه, as [weekStart] hands out — as a report window. */
export function weekRange(start: number): ReportRange {
  const month = reportMonthOf(start);
  return new ReportRange(month, month, start);
}

/**
 * How much of the ledger دخل و خرج reads. WEEK is the one sub-month length and still a whole unit,
 * شنبه تا جمعه. No «همه»: a savings rate averaged over years of different incomes is not one.
 */
export const ReportSpan = {
  WEEK: { name: 'WEEK', months: 0, fa: '۱ هفته' },
  MONTH: { name: 'MONTH', months: 1, fa: '۱ ماه' },
  QUARTER: { name: 'QUARTER', months: 3, fa: '۳ ماه' },
  HALF: { name: 'HALF', months: 6, fa: '۶ ماه' },
  YEAR: { name: 'YEAR', months: 12, fa: '۱ سال' },
} as const;
export type ReportSpan = (typeof ReportSpan)[keyof typeof ReportSpan];
/** `ReportSpan.entries`, in declaration order. */
export const REPORT_SPANS: readonly ReportSpan[] = Object.values(ReportSpan);

/** The month a Tehran day falls in. */
export function reportMonthOf(day: number): ReportMonth {
  const it = jalaliOf(day);
  return new ReportMonth(it.year, it.month);
}

/** Ten years of months: what stops one corrupt day turning the selector into thousands of rows. */
const MAX_REPORT_MONTHS = 120;

/**
 * Every month she can ask about: the first one the ledger recorded anything in, through this
 * one, nothing skipped (an empty month is an answer) and nothing after today.
 */
export function availableReportMonths(entries: LedgerEntry[], today: number): ReportMonth[] {
  const here = reportMonthOf(today);
  const floor = here.back(MAX_REPORT_MONTHS - 1);
  const earliestDay = minOf(spendable(entries), (e) => e.txn.day);
  const earliest = earliestDay != null ? reportMonthOf(earliestDay) : null;
  // A row dated in the future cannot open a month after this one.
  let first = earliest ?? here;
  if (first.compareTo(here) > 0) first = here;
  if (first.compareTo(floor) < 0) first = floor;
  const out: ReportMonth[] = [];
  for (let m = first; m.compareTo(here) <= 0; m = m.next()) out.push(m);
  return out;
}

/**
 * The months the chart shows around [selected] — at most [span], always real, in order. Near
 * the ledger's start the window slides forward rather than padding with months that never were.
 */
export function chartWindow(available: ReportMonth[], selected: ReportMonth, span = 6): ReportMonth[] {
  const at = indexOfMonth(available, selected);
  if (at < 0) return [];
  const end = Math.max(at + 1, Math.min(span, available.length));
  const start = Math.max(end - span, 0);
  return available.slice(start, end);
}

// ─────────────────────────── one window ───────────────────────────

export type CategoryTotal = [name: string, rial: number];

export interface PeriodReportData {
  range: ReportRange;
  incomeRial: number;
  spentRial: number;
  /** Where the money went, biggest first. */
  spendingByCategory: CategoryTotal[];
  /** Where the money came from, biggest first. */
  incomeByCategory: CategoryTotal[];
  transactions: number;
  handledAutomatically: number;
  /** What only passed through, both directions in one magnitude — the real figure whether or not counted. */
  passedRial: number;
  /** «قرض», «همسر», «قرض و همسر» — only what this window holds. */
  passedFa: string;
  countedPassThrough: boolean;
  /** What the categories she set aside moved anyway, spending side — in no figure above. */
  excludedSpending: CategoryTotal[];
  excludedIncome: CategoryTotal[];
}

/** Two days is the least a daily average can be made of; two whole weeks for a weekly one. */
const MIN_AVERAGE_DAYS = 2;
const MIN_AVERAGE_WEEK_DAYS = 14;

export interface PeriodReport extends PeriodReportData {}
/** One window of the ledger — a single Jalali month, a run of them, or a week. */
export class PeriodReport {
  constructor(data: PeriodReportData) { Object.assign(this, data); }

  /** The month it covers, for the report that covers exactly one. */
  get month(): ReportMonth { return this.range.last; }
  get netRial(): number { return this.incomeRial - this.spentRial; }
  /** Null when nothing came in: a rate against no income is a division by zero dressed as a hard month. */
  get savingsRate(): number | null {
    return this.incomeRial > 0 ? (this.incomeRial - this.spentRial) / this.incomeRial : null;
  }
  /** The share of transactions she never had to touch. The number the app is judged on. */
  get automaticShare(): number | null {
    return this.transactions > 0 ? this.handledAutomatically / this.transactions : null;
  }
  /** خرج per day over the days actually lived; refused over a single day. */
  dailySpendRial(today: number): number | null {
    const days = this.range.daysSoFar(today);
    return days >= MIN_AVERAGE_DAYS && this.spentRial > 0 ? div(this.spentRial, days) : null;
  }
  /** The same pace per week, off the days rather than the truncated daily figure; refused under two weeks. */
  weeklySpendRial(today: number): number | null {
    const days = this.range.daysSoFar(today);
    return days >= MIN_AVERAGE_WEEK_DAYS && this.spentRial > 0 ? div(this.spentRial * 7, days) : null;
  }
}

/**
 * Entries that count as money moving: no transfers, no hidden duplicates, and no مانده-only rows
 * (a balance with no amount would drag the automatic share down for every balance message).
 */
export function spendable(entries: LedgerEntry[]): LedgerEntry[] {
  return spendableRows(entries).flatMap(splitParts);
}

/**
 * [spendable] one line per transaction, a split row whole — for what asks about a purchase rather
 * than about money by category: «می‌ارزید؟» and the large-spend bar.
 */
export function spendableRows(entries: LedgerEntry[]): LedgerEntry[] {
  return entries.filter((e) => !(e.duplicate || e.transfer || e.txn.amountRial == null));
}

/**
 * Whether the report counts [row] in its sums (Reports.kt `counted`): not under a category she set
 * aside, and not money that only passes through unless she asked for it. One gate, read by
 * [periodReport] and by every list a figure of it opens, so a figure and its rows are one selection.
 */
export const counted = (row: LedgerEntry, countPassThrough: boolean, excluded: ReadonlySet<string>): boolean =>
  !excluded.has(row.categoryId) && (countPassThrough || !PASS_THROUGH_CATEGORIES.has(row.categoryId));

const add = (map: Map<string, number>, key: string, rial: number): void => { map.set(key, (map.get(key) ?? 0) + rial); };
const biggestFirst = (map: Map<string, number>): CategoryTotal[] => [...map].sort((a, b) => b[1] - a[1]);
const NONE: ReadonlySet<string> = new Set();

/**
 * The window, both sides of it. A run of months adds up exactly as one month does — no figure is
 * a mean of monthly figures. [countPassThrough] folds قرض and همسر back into the sides; [excluded]
 * is the household's set-aside categories, out of every figure but still summed apart.
 */
export function periodReport(
  entries: LedgerEntry[],
  range: ReportRange,
  countPassThrough = false,
  excluded: ReadonlySet<string> = NONE,
): PeriodReport {
  const inWindow = spendable(entries).filter((e) => range.contains(e.txn.day));
  const leftOut = inWindow.filter((e) => excluded.has(e.categoryId));
  const inRange = inWindow.filter((e) => !excluded.has(e.categoryId));

  const excludedSpending = new Map<string, number>();
  const excludedIncome = new Map<string, number>();
  for (const entry of leftOut) {
    const signed = entry.txn.signedRial;
    // A zero moves nothing, and a «name to ۰» line would be a dot claiming to be a figure.
    if (signed == null || signed === 0) continue;
    if (signed > 0) add(excludedIncome, entry.categoryFa, signed);
    else add(excludedSpending, entry.categoryFa, -signed);
  }

  let income = 0;
  let spent = 0;
  let passed = 0;
  const passedNames = new Set<string>();
  const spending = new Map<string, number>();
  const earning = new Map<string, number>();
  for (const entry of inRange) {
    const signed = entry.txn.signedRial;
    if (signed == null) continue;
    const passes = PASS_THROUGH_CATEGORIES.get(entry.categoryId);
    if (passes != null) {
      passed += Math.abs(signed);
      passedNames.add(passes);
    }
    // Measured either way, counted only when she asks: skipping the rest is the whole switch.
    if (!counted(entry, countPassThrough, excluded)) continue;
    if (signed > 0) {
      income += signed;
      add(earning, entry.categoryFa, signed);
    } else {
      spent += -signed;
      add(spending, entry.categoryFa, -signed);
    }
  }
  return new PeriodReport({
    range,
    incomeRial: income,
    spentRial: spent,
    spendingByCategory: biggestFirst(spending),
    incomeByCategory: biggestFirst(earning),
    // Counted by transaction, not by part: a split receipt is still one thing she bought.
    transactions: new Set(inRange.map((e) => e.txn.ref)).size,
    handledAutomatically: new Set(inRange.filter((e) => !e.needsReview).map((e) => e.txn.ref)).size,
    passedRial: passed,
    // The table's order, so it is «قرض و همسر» whichever landed first.
    passedFa: [...new Set(PASS_THROUGH_CATEGORIES.values())].filter((n) => passedNames.has(n)).join(' و '),
    countedPassThrough: countPassThrough,
    excludedSpending: biggestFirst(excludedSpending),
    excludedIncome: biggestFirst(excludedIncome),
  });
}

/** One month of it: the chart's bars and the home screen. */
export function monthReport(
  entries: LedgerEntry[],
  month: ReportMonth,
  countPassThrough = false,
  excluded: ReadonlySet<string> = NONE,
): PeriodReport {
  return periodReport(entries, new ReportRange(month, month), countPassThrough, excluded);
}

export function currentMonthReport(entries: LedgerEntry[], today: number): PeriodReport {
  return monthReport(entries, reportMonthOf(today));
}

export interface ReadingOptions {
  countPassThrough?: boolean;
  excluded?: ReadonlySet<string>;
}

/**
 * How many days of ordinary spending the liquid money would cover: the median daily outflow, so
 * one car repair does not cost her three weeks. Null without 14 days of history. Pass-through and
 * excluded money is left out — lending is not a habit that eats a balance.
 */
export function bufferDays(
  entries: LedgerEntry[],
  liquidRial: number,
  today: number,
  { over = 90, countPassThrough = false, excluded = NONE }: ReadingOptions & { over?: number } = {},
): number | null {
  // Watched from the ledger's first row, so one younger than `over` is not padded with days it never saw.
  let from = today;
  for (const e of entries) if (e.txn.day < from) from = e.txn.day;
  from = Math.max(from, today - over);
  const byDay = new Map<number, number>();
  for (const e of spendable(entries)) {
    const signed = e.txn.signedRial ?? 0;
    if (e.txn.day < from || e.txn.day > today || signed >= 0) continue;
    if (!counted(e, countPassThrough, excluded)) continue;
    byDay.set(e.txn.day, (byDay.get(e.txn.day) ?? 0) - signed);
  }
  const daily = [...byDay.values()];
  if (daily.length < 14) return null;
  const median = daily.sort((a, b) => a - b)[div(daily.length, 2)];
  if (median <= 0) return null;
  // A spending day's median, spread over every day watched — the ones she spent nothing on too.
  // Alone, spending one day in three read a «daily» figure three times its real one. Not the median
  // over every day: below half the days that is nothing, just above half it is her cheapest days.
  const watched = today - from + 1;
  return Math.min(Math.trunc((liquidRial * watched) / (median * daily.length)), 3650);
}

// ─────────────────────────── one category, taken apart ───────────────────────────

/** One category (or member) out of the window's list, opened up. */
export interface CategoryWindow {
  name: string;
  income: boolean;
  range: ReportRange;
  /** What it moved inside [range]. */
  totalRial: number;
  /** That side's whole figure for the window — what the share is a share of. */
  sideRial: number;
  /** The trailing months ending at the window's last, oldest first; empty months are zero. */
  trend: Array<[month: ReportMonth, rial: number]>;
  /** The rows behind [totalRial], newest first. */
  rows: LedgerEntry[];
  /** The member's face for a member window (blank for none); null for a category. */
  face: string | null;
  /** A member window's money by category, biggest first; empty on a category's own window. */
  breakdown: CategoryTotal[];
  share: number | null;
  /** A whole side of the window — the card's «درآمد» or «خرج» — rather than one category ([sideWindow]). */
  whole: boolean;
  /** The one day it is narrowed to, off «خرج روز به روز»; null for the whole [range]. */
  day: number | null;
}

/** When a window covers: the day where it is one, the window's own name otherwise. */
export const windowWhenFa = (w: CategoryWindow): string => (w.day != null ? faWeekdayDate(w.day) : w.range.fa);

/** What a window says in place of a list when nothing is in it — words, never a bare zero. */
export function windowEmptyFa(w: CategoryWindow): string {
  const what = w.income ? 'درآمدی' : 'خرجی';
  return w.day != null ? `${windowWhenFa(w)} ${what} ثبت نشده.` : `در ${windowWhenFa(w)} ${what} ثبت نشده.`;
}

const absRial = (e: LedgerEntry): number => Math.abs(e.txn.signedRial ?? 0);
const sumAbs = (rows: LedgerEntry[]): number => rows.reduce((s, e) => s + absRial(e), 0);

/** By name rather than id: the window's list is aggregated by name, so one line is one sheet. */
export function categoryWindow(
  entries: LedgerEntry[],
  name: string,
  income: boolean,
  range: ReportRange,
  sideRial: number,
  {
    trendMonths = 6,
    face = null,
    matches = (e: LedgerEntry) => e.categoryFa === name,
  }: { trendMonths?: number; face?: string | null; matches?: (e: LedgerEntry) => boolean } = {},
): CategoryWindow {
  const side = spendable(entries).filter((e) => {
    const signed = e.txn.signedRial;
    if (signed == null) return false;
    return matches(e) && (income ? signed > 0 : signed < 0);
  });
  const inRange = side.filter((e) => range.contains(e.txn.day));
  const trend: Array<[ReportMonth, number]> = [];
  for (let back = trendMonths - 1; back >= 0; back--) {
    const month = range.last.back(back);
    trend.push([month, sumAbs(side.filter((e) => e.txn.day >= month.startDay && e.txn.day < month.endDay))]);
  }
  const totalRial = sumAbs(inRange);
  return {
    name,
    income,
    range,
    totalRial,
    sideRial,
    trend,
    rows: [...inRange].sort((a, b) => b.txn.at - a.txn.at),
    face,
    breakdown: [],
    share: sideRial > 0 ? totalRial / sideRial : null,
    whole: false,
    day: null,
  };
}

/**
 * A category's row on the report, opened: [categoryWindow] through the gate its figure was summed
 * through (Reports.kt `reportCategoryWindow`). [aside] is a row under «بیرون از جمع» — the rows
 * [excluded] holds apart, and only those. By name alone, a category remade under the same word with
 * one of the two set aside would open both, and the sheet would state more than the row she tapped.
 */
export function reportCategoryWindow(
  entries: LedgerEntry[],
  name: string,
  income: boolean,
  range: ReportRange,
  sideRial: number,
  { countPassThrough = false, excluded = NONE, aside = false }: ReadingOptions & { aside?: boolean } = {},
): CategoryWindow {
  return categoryWindow(entries, name, income, range, sideRial, {
    matches: (e) => e.categoryFa === name && (aside ? excluded.has(e.categoryId) : counted(e, countPassThrough, excluded)),
  });
}

/**
 * One whole side of the window — «درآمد» or «خرج» as the card states it — in [categoryWindow]'s
 * shape (Reports.kt `sideWindow`): the figure and the rows it is the sum of, out of one walk through
 * [counted], so totalRial is the card's incomeRial or spentRial. [day] narrows it to the one day
 * «خرج روز به روز» reads. «مانده» and «کسری» have no such window: they are one side less the other,
 * both a line above them; the averages are a division, which no list of rows adds up to.
 */
export function sideWindow(
  entries: LedgerEntry[],
  income: boolean,
  range: ReportRange,
  { countPassThrough = false, excluded = NONE, day = null }: ReadingOptions & { day?: number | null } = {},
): CategoryWindow {
  // Inside no larger figure, so it states no share; and its months are the chart already on the page.
  const window = categoryWindow(entries, income ? 'درآمد' : 'خرج', income, range, 0, {
    trendMonths: 0,
    matches: (e) => counted(e, countPassThrough, excluded) && (day == null || e.txn.day === day),
  });
  return { ...window, whole: true, day };
}

/** One note's slice of a category's window (Reports.kt `NoteTotal`). A blank [note] is the rows with none. */
export interface NoteTotal {
  note: string;
  rial: number;
  count: number;
}

/** «شیر (۵ بار)» — not «شیر · ۵ بار», whose dot beside a Persian digit reads as its zero. */
export const noteTotalFa = (t: NoteTotal): string => `${t.note || 'بدون یادداشت'} (${faNumber(t.count)} بار)`;

/**
 * A category's rows regrouped by her notes, biggest first — «شیر» five times and «نان» ten out of one
 * خوراک figure. Folded as noteUseOf folds, so the spelling the suggestions keep steady is the one that
 * sums; the rows with no note close the list, so it still adds up to the figure above it. Empty when
 * there is nothing to tell apart — no notes at all, or the one note on every row.
 */
export function noteTotals(rows: readonly LedgerEntry[]): NoteTotal[] {
  const groups = new Map<string, LedgerEntry[]>();
  for (const e of rows) {
    const key = searchFold(e.note);
    const list = groups.get(key);
    if (list) list.push(e); else groups.set(key, [e]);
  }
  if (groups.size < 2) return [];
  return [...groups]
    .map(([key, group]): NoteTotal => ({ note: key ? usualSpelling(group) : '', rial: sumAbs(group), count: group.length }))
    .sort((a, b) => Number(!a.note) - Number(!b.note) || b.rial - a.rial);
}

// ─────────────────────────── the members, side by side ───────────────────────────

export interface MemberShare {
  id: string;
  name: string;
  /** The face they picked, for the row's disc. */
  avatar: string;
  spentRial: number;
  incomeRial: number;
}

/**
 * The window split by whose row it is, biggest spender first, through the same gates as
 * [periodReport] so the rows add up to the cards. Empty unless more than one member is in it.
 */
export function memberShares(
  entries: LedgerEntry[],
  range: ReportRange,
  countPassThrough = false,
  excluded: ReadonlySet<string> = NONE,
): MemberShare[] {
  const byOwner = new Map<string, LedgerEntry[]>();
  for (const e of spendable(entries)) {
    if (!range.contains(e.txn.day) || excluded.has(e.categoryId)) continue;
    const list = byOwner.get(e.ownerMemberId);
    if (list) list.push(e); else byOwner.set(e.ownerMemberId, [e]);
  }
  if (byOwner.size < 2) return [];
  return [...byOwner].map(([id, rows]): MemberShare => {
    let income = 0;
    let spent = 0;
    for (const row of rows) {
      const signed = row.txn.signedRial;
      if (signed == null) continue;
      if (!counted(row, countPassThrough, excluded)) continue;
      if (signed > 0) income += signed; else spent += -signed;
    }
    return {
      id,
      // A row can outlive its member's name.
      name: rows[0].ownerName.trim() ? rows[0].ownerName : 'عضو قبلی',
      avatar: rows[0].ownerAvatar,
      spentRial: spent,
      incomeRial: income,
    };
  }).sort((a, b) => b.spentRial - a.spentRial);
}

/**
 * One member's rows in [categoryWindow]'s shape, through the gates [memberShares] counted, so the
 * sheet states the figure on the bar she tapped — plus where that money went, by category.
 */
export function memberWindow(
  entries: LedgerEntry[],
  member: MemberShare,
  income: boolean,
  range: ReportRange,
  sideRial: number,
  countPassThrough = false,
  excluded: ReadonlySet<string> = NONE,
): CategoryWindow {
  const window = categoryWindow(entries, member.name, income, range, sideRial, {
    face: member.avatar,
    matches: (row) => row.ownerMemberId === member.id && counted(row, countPassThrough, excluded),
  });
  const byCategory = new Map<string, number>();
  for (const row of window.rows) add(byCategory, row.categoryFa, absRial(row));
  return { ...window, breakdown: biggestFirst(byCategory) };
}

/**
 * Whole percents of [parts] that add up to exactly 100, for a split read as «۴۰٪ سهیل، ۶۰٪ فاطمه»
 * (Reports.kt wholePercents). Each is truncated, as every figure here is, and the points truncation
 * left over go one each to the largest remainders; a tie goes to the smaller part, so a half point
 * never turns ۹۹٫۵ against ۰٫۵ into ۱۰۰ against ۰. Rounding each alone could say ۳۳ + ۳۳ + ۳۳, or
 * ۵۱ + ۵۰. Nothing to split is all zeros.
 */
export function wholePercents(parts: readonly number[]): number[] {
  const total = parts.reduce((s, p) => s + p, 0);
  if (total <= 0) return parts.map(() => 0);
  const floors = parts.map((p) => Math.floor((p * 100) / total));
  const up = new Set(parts.map((_, i) => i)
    .sort((a, b) => (parts[b] * 100) % total - (parts[a] * 100) % total || parts[a] - parts[b])
    .slice(0, 100 - floors.reduce((s, f) => s + f, 0)));
  return floors.map((floor, i) => (up.has(i) ? floor + 1 : floor));
}

/** One member's part of a category's window (Reports.kt `MemberPart`). */
export interface MemberPart {
  id: string;
  name: string;
  avatar: string;
  rial: number;
  percent: number;
}

/**
 * A category's rows split by whose they are, biggest first, each with its whole-percent share
 * (wholePercents). From the very rows the sheet lists, which categoryWindow already walked through
 * spendable, so a transfer or a duplicate is in nobody's share and the parts add up to the sheet's figure.
 */
export function memberParts(rows: readonly LedgerEntry[]): MemberPart[] {
  const byOwner = new Map<string, LedgerEntry[]>();
  for (const e of rows) {
    const list = byOwner.get(e.ownerMemberId);
    if (list) list.push(e); else byOwner.set(e.ownerMemberId, [e]);
  }
  const owners = [...byOwner].map(([id, own]) => ({ id, row: own[0], rial: sumAbs(own) })).sort((a, b) => b.rial - a.rial);
  const percents = wholePercents(owners.map((o) => o.rial));
  return owners.map(({ id, row, rial }, i) => ({
    id,
    // A row can outlive its member's name.
    name: row.ownerName.trim() ? row.ownerName : 'عضو قبلی',
    avatar: row.ownerAvatar,
    rial,
    percent: percents[i],
  }));
}

// ─────────────────────────── the narrative ───────────────────────────

export type InsightTone = 'NEUTRAL' | 'GOOD' | 'ATTENTION';

/** One statement the app is prepared to make, and the transactions behind it («چرا این را می‌بینم؟»). */
export interface Insight {
  text: string;
  why: string;
  refs: string[];
  tone: InsightTone;
}

/** A change of at least a whole percent (incomeInDollars says «مثل» under one), rounded. A share is faShare. */
const faPercent = (change: number): string => faNumber(Math.round(change * 100));

/**
 * What changed, in Persian, from figures computed before any of this ran. Templates, not
 * generation. [current] is «این ماه» versus «در تیر ۱۴۰۵», passed so a past month can never claim
 * to describe the present.
 */
export function narrate(
  now: PeriodReport,
  before: PeriodReport | null,
  entries: LedgerEntry[],
  bufferDays: number | null,
  current: boolean,
): Insight[] {
  const out: Insight[] = [];
  // Closed-open at both ends, or a past report would cite every transaction since.
  const inMonth = spendable(entries).filter((e) => now.range.contains(e.txn.day));
  const monthRefs = inMonth.map((e) => e.txn.ref);
  const named = now.range.nameFa(current);
  const head = current && now.range.count === 1 ? named : `در ${named}،`;
  const beforeNamed = now.range.beforeFa;

  const rate = now.savingsRate;
  if (rate != null) {
    const beforeRate = before?.savingsRate ?? null;
    // A negative rate is not «−۲۹٪ remained»: nothing remained, she spent more than came in.
    let text: string;
    if (rate < 0) text = `${head} ${faShare(-rate)} بیشتر از درآمدت خرج کردی.`;
    else if (beforeRate == null) text = `${head} ${faShare(rate)} از درآمدت مونده.`;
    else if (rate > beforeRate + 0.01) text = `${head} ${faShare(rate)} از درآمدت مونده؛ ${beforeNamed} ${faShare(beforeRate)} بود.`;
    else if (rate < beforeRate - 0.01) text = `${head} ${faShare(rate)} از درآمدت مونده؛ ${beforeNamed} ${faShare(beforeRate)} بود.`;
    else if (current) text = `پس‌اندازت مثل ${beforeNamed} شد: ${faShare(rate)}.`;
    else text = `پس‌انداز ${named} مثل ${beforeNamed}ش بود: ${faShare(rate)}.`;
    out.push({
      text,
      // A rate, never a Toman figure — and the why names everything the figure left out.
      why: `این عدد از درآمد و خرج ${named} به‌دست اومده؛ پولی که بین حساب‌های خودت جابه‌جا کردی، حساب نشده.` +
        (now.passedRial > 0 && !now.countedPassThrough ? ` ${now.passedFa} هم حساب نشده.` : ''),
      refs: monthRefs,
      tone: beforeRate != null && rate > beforeRate + 0.01 ? 'GOOD' : 'NEUTRAL',
    });
  }

  // The single category that moved most, as a share of spending rather than in Toman.
  if (before != null && now.spentRial > 0 && before.spentRial > 0) {
    const beforeShare = new Map(before.spendingByCategory.map(([name, rial]) => [name, rial / before.spentRial]));
    let moved: [string, number, number] | null = null;
    for (const [name, rial] of now.spendingByCategory) {
      const share = rial / now.spentRial;
      const delta = share - (beforeShare.get(name) ?? 0);
      if (Math.abs(delta) < 0.05) continue;
      if (moved == null || Math.abs(delta) > Math.abs(moved[2])) moved = [name, share, delta];
    }
    if (moved) {
      const [name, share, delta] = moved;
      const lead = current && now.range.count === 1 ? '' : `در ${named} `;
      out.push({
        text: delta > 0
          ? `${lead}سهم «${name}» از خرجت بیشتر شده: ${faShare(share)} از کل.`
          : `${lead}سهم «${name}» از خرجت کمتر شده: ${faShare(share)} از کل.`,
        why: `این دسته رو با ${beforeNamed} مقایسه کردیم.`,
        refs: inMonth.filter((e) => e.categoryFa === name).map((e) => e.txn.ref),
        tone: 'NEUTRAL',
      });
    }
  }

  // Only ever present tense — [buildCashFlow] refuses it for a past month.
  if (bufferDays != null) {
    out.push({
      text: `با خرج معمولی‌ات، پول نقدت برای ${faNumber(bufferDays)} روز می‌رسه.`,
      why: 'موجودی حساب‌ها تقسیم بر میانهٔ خرج روزانهٔ سه ماه گذشته.',
      refs: [],
      tone: bufferDays >= 90 ? 'GOOD' : 'NEUTRAL',
    });
  }

  const share = now.automaticShare;
  if (share != null && now.transactions >= 5) {
    out.push({
      // The app earning its silence, which is the thing actually worth reporting.
      text: `${faShare(share)} از ${faNumber(now.transactions)} تراکنش ${named} خودشون دسته‌بندی شدن.`,
      why: 'تراکنش‌هایی که بدون پرسیدن ازت دسته‌بندی شدن.',
      refs: monthRefs,
      tone: share >= 0.9 ? 'GOOD' : 'NEUTRAL',
    });
  }

  // The queue is a thing to do now, counted over the whole ledger: only the current window says it.
  if (current) {
    const waiting = entries.filter((e) => e.needsReview && !e.duplicate && !e.transfer);
    if (waiting.length) {
      out.push({
        text: `${faNumber(waiting.length)} تراکنش منتظر انتخاب توئه.`,
        why: 'تراکنش‌هایی که با اطمینان کافی دسته‌بندی نشدن.',
        refs: waiting.map((e) => e.txn.ref),
        tone: 'ATTENTION',
      });
    }
  }
  return out;
}

/** Wins worth marking, and nothing else: real outcomes, each stated once with its figure. */
export function quietWins(
  now: PeriodReport,
  before: PeriodReport | null,
  bufferDays: number | null,
  current: boolean,
): Insight[] {
  const wins: Insight[] = [];
  const named = now.range.nameFa(current);
  const beforeNamed = now.range.beforeFa;
  const rate = now.savingsRate;
  // Only against a window the ledger watched: with none, the «why» described a month it never saw.
  if (rate != null && rate > 0 && before != null && (before.savingsRate ?? -1) <= 0) {
    wins.push({
      // Not «اولین ماهی که…»: the comparison reaches exactly one window back.
      text: current && now.range.count === 1
        ? `درآمد ${named} از خرجت بیشتر شد.`
        : `در ${named} درآمدت از خرجت بیشتر شد.`,
      why: `${beforeNamed}ش چیزی از درآمدت نمونده بود.`,
      refs: [],
      tone: 'GOOD',
    });
  }
  if (bufferDays != null && bufferDays >= 30) {
    wins.push({
      text: 'یک ماه خرج ضروری‌ات رو کنار گذاشتی.',
      why: 'موجودی نقدی تقسیم بر میانهٔ خرج روزانه.',
      refs: [],
      tone: 'GOOD',
    });
  }
  const beforeRate = before?.savingsRate ?? null;
  if (rate != null && beforeRate != null && rate > beforeRate + 0.05) {
    wins.push({
      text: current ? `پس‌اندازت نسبت به ${beforeNamed} بهتر شده.` : `پس‌انداز ${named} از ${beforeNamed}ش بهتر بود.`,
      why: 'مهم اینه چند درصد از درآمدت مونده، نه چند تومان.',
      refs: [],
      tone: 'GOOD',
    });
  }
  return wins;
}

// ─────────────────────────── one window, assembled ───────────────────────────

/**
 * Everything the cash-flow report says, worked out in one pass: the screen renders this and
 * computes nothing, so the bar she taps and the figure she reads cannot disagree.
 */
export interface CashFlowReport {
  /** The month the window ends at (for WEEK, the month the week starts in). */
  selected: ReportMonth;
  span: ReportSpan;
  /** Every month she may move to, oldest first. Never empty. */
  available: ReportMonth[];
  /** The lengths this ledger can answer at this anchor. Never empty. */
  spans: ReportSpan[];
  period: PeriodReport;
  previous: PeriodReport;
  /** The chart's bars. */
  series: PeriodReport[];
  insights: Insight[];
  wins: Insight[];
  /** Who moved what, on a shared ledger; empty on a ledger of one. */
  members: MemberShare[];
  /** Cash runway, only ever for a window she is standing in. */
  bufferDays: number | null;
  /** Whether the window reaches the month (or week) containing today. */
  current: boolean;
  /** The Tehran day this was built on — one clock for the figures and the tap back to today. */
  today: number;
  canGoBack: boolean;
  canGoForward: boolean;
  range: ReportRange;
  /** When in the week she buys, over this window (Reports.kt spendRhythm); null on a short one. */
  rhythm: SpendRhythm | null;
  /** خرج day by day against the window before (runningSpend); only over «۱ ماه» and «۱ هفته». */
  running: RunningSpend | null;
}

export interface CashFlowOptions extends ReadingOptions {
  span?: ReportSpan;
  /** The day a WEEK span reads the week of; month spans ignore it. Null anchors at today. */
  anchorDay?: number | null;
  /** This device's member, so the rhythm is her own purchases. */
  mineId?: string;
  /** The recorded dollar rates, for the income-in-dollars line (Reports.kt incomeInDollars). */
  rateHistory?: Readonly<Record<string, number>>;
}

export function buildCashFlow(
  entries: LedgerEntry[],
  liquidRial: number,
  today: number,
  selected: ReportMonth,
  { span = ReportSpan.MONTH, countPassThrough = false, excluded = NONE, anchorDay = null, mineId = '', rateHistory = {} }: CashFlowOptions = {},
): CashFlowReport {
  if (span === ReportSpan.WEEK) return buildWeekly(entries, liquidRial, today, anchorDay, countPassThrough, excluded);
  const available = availableReportMonths(entries, today);
  const here = reportMonthOf(today);
  // A month she can no longer reach reports as now, not as an empty month she cannot leave.
  const month = indexOfMonth(available, selected) >= 0 ? selected : here;
  const at = indexOfMonth(available, month);
  // Only lengths the ledger can fill: «۶ ماه» over four months is a four-month report mislabelled.
  const spans = REPORT_SPANS.filter((s) => s.months <= at + 1);
  const use = spans.includes(span) ? span : spans[spans.length - 1];
  const range = new ReportRange(month.back(use.months - 1), month);
  const current = month.equals(here);
  const report = periodReport(entries, range, countPassThrough, excluded);
  const before = range.before();
  const previous = periodReport(entries, before, countPassThrough, excluded);
  // Refused for a past window: today's cash against تیر's spending states a balance تیر never had.
  const buffer = current ? bufferDays(entries, liquidRial, today, { countPassThrough, excluded }) : null;
  // A whole window the ledger watched, or no comparison.
  const had = previous.transactions > 0 && before.first.compareTo(available[0]) >= 0 ? previous : null;
  return {
    selected: month,
    span: use,
    available,
    spans,
    period: report,
    previous,
    // Six bars under a shorter window, the window's own length once longer.
    series: chartWindow(available, month, Math.max(use.months, 6))
      .map((m) => monthReport(entries, m, countPassThrough, excluded)),
    insights: [
      ...narrate(report, had, entries, buffer, current),
      // The newest finished month: the one she is standing in is still arriving.
      ...[incomeInDollars(entries, current ? month.previous() : month, rateHistory, countPassThrough, excluded)]
        .filter((x): x is Insight => x != null),
    ],
    wins: quietWins(report, had, buffer, current),
    members: memberShares(entries, range, countPassThrough, excluded),
    bufferDays: buffer,
    current,
    today,
    canGoBack: month.compareTo(available[0]) > 0,
    canGoForward: month.compareTo(available[available.length - 1]) < 0,
    range,
    rhythm: spendRhythm(entries, range, today, mineId, excluded, countPassThrough),
    running: use === ReportSpan.MONTH ? runningSpend(entries, range, today, had != null, countPassThrough, excluded) : null,
  };
}

/**
 * Her income in dollars: [month] against the mean of up to five months before it, each at its own
 * month's recorded rate (Reports.kt incomeInDollars). The mean, because income is lumpy; through
 * the report's own gates. Null without a rate for the month or two earlier months to compare.
 */
export function incomeInDollars(entries: LedgerEntry[], month: ReportMonth, rateHistory: Readonly<Record<string, number>>,
  countPassThrough = false, excluded: ReadonlySet<string> = NONE): Insight | null {
  const usd = (m: ReportMonth): number | null => {
    const income = monthReport(entries, m, countPassThrough, excluded).incomeRial;
    const rate = new ReportRange(m, m).usdRate(rateHistory);
    return rate != null && income > 0 ? tomanOf(income) / rate : null;
  };
  const now = usd(month);
  if (now == null) return null;
  const before = [1, 2, 3, 4, 5].map((b) => usd(month.back(b))).filter((x): x is number => x != null);
  if (before.length < 2) return null;
  const change = now / (before.reduce((a, b) => a + b, 0) / before.length) - 1;
  const against = `میانگین ${faNumber(before.length)} ماه قبلش`;
  return {
    text: `درآمد ${MONTHS[month.month - 1]} ${faRate(now)} دلار بود؛ ` + (Math.abs(change) < 0.01 ? `مثل ${against}.`
      : change > 0 ? `${faPercent(change)}٪ بیشتر از ${against}.` : `${faPercent(-change)}٪ کمتر از ${against}.`),
    why: 'هر ماه با نرخ دلار همون ماه حساب شده؛ پولی که بین حساب‌های خودت جابه‌جا کردی، حساب نشده.',
    refs: spendable(entries).filter((e) => e.txn.day >= month.startDay && e.txn.day < month.endDay && (e.txn.signedRial ?? 0) > 0)
      .map((e) => e.txn.ref),
    // A raise the dollar did not eat is worth marking; a fall is a reading, not a task.
    tone: change > 0.05 ? 'GOOD' : 'NEUTRAL',
  };
}

/** When she buys: purchases per weekday occurrence (شنبه first) and three-hour block (midnight first). */
export interface SpendRhythm {
  grid: number[][];
  busiestDay: number;
  dayRatio: number;
  busiestBlock: number;
}

const weekdayOf = (day: number): number => day - weekStart(day);

/**
 * When she buys over the report's own window, through its exclusions and its قرض و همسر switch
 * (Reports.kt spendRhythm). Counted, not summed — by Toman the rent's one morning would be her
 * busiest hour of the week. Hers only. Null under four watched weeks or thirty purchases.
 */
export function spendRhythm(entries: LedgerEntry[], range: ReportRange, today: number, mineId: string,
  excluded: ReadonlySet<string> = NONE, countPassThrough = false): SpendRhythm | null {
  const first = minOf(entries, (e) => e.txn.day) ?? today;
  const from = Math.max(range.startDay, first);
  const to = Math.min(range.endDay - 1, today);
  if (to - from + 1 < 28) return null;
  // goals.ts scopedTo(…, false), inlined: goals.ts imports this module.
  const bought = spendableRows(entries).filter((e) => e.ownerMemberId === mineId
    && e.txn.day >= from && e.txn.day <= to && (e.txn.signedRial ?? 0) < 0 && e.txn.at > 0
    && counted(e, countPassThrough, excluded));
  if (bought.length < 30) return null;
  const occurs = new Array<number>(7).fill(0);
  for (let day = from; day <= to; day++) occurs[weekdayOf(day)]++;
  const counts = Array.from({ length: 7 }, () => new Array<number>(8).fill(0));
  for (const e of bought) {
    const hour = Math.floor((((e.txn.at + TEHRAN_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS / 3_600_000);
    counts[weekdayOf(e.txn.day)][Math.floor(hour / 3)]++;
  }
  const grid = counts.map((row, d) => row.map((c) => c / Math.max(occurs[d], 1)));
  const perDay = grid.map((row) => row.reduce((a, b) => a + b, 0));
  // The first of the highest, as Kotlin's maxBy picks.
  const busiest = perDay.reduce((best, v, i) => (v > perDay[best] ? i : best), 0);
  const others = perDay.filter((_, i) => i !== busiest);
  const mean = others.reduce((a, b) => a + b, 0) / others.length;
  const byBlock = Array.from({ length: 8 }, (_, b) => counts.reduce((sum, row) => sum + row[b], 0));
  return {
    grid,
    busiestDay: busiest,
    dayRatio: mean > 0 ? perDay[busiest] / mean : 0,
    busiestBlock: byBlock.reduce((best, v, i) => (v > byBlock[best] ? i : best), 0),
  };
}

/**
 * خرج added up day by day — the window's, and the whole window before it's — so «۱ ماه» and «۱ هفته»
 * can say whether she is spending faster than last time (Reports.kt runningSpend). Through
 * periodReport's gates, so current's last point is the card's خرج; previous is empty unless the
 * ledger watched the whole window before.
 */
export interface RunningSpend {
  /** The window's running خرج at the end of each day lived so far, its first day first. */
  current: number[];
  /** The window before's, for every one of its days. */
  previous: number[];
  /** How many days the window holds, lived or not — the chart's width. */
  days: number;
}

export function runningSpend(entries: LedgerEntry[], range: ReportRange, today: number, watchedBefore: boolean,
  countPassThrough = false, excluded: ReadonlySet<string> = NONE): RunningSpend {
  const spent = spendable(entries).filter((e) => (e.txn.signedRial ?? 0) < 0 && counted(e, countPassThrough, excluded));
  const running = (window: ReportRange, through: number): number[] => {
    const daily = new Array<number>(Math.max(Math.min(window.endDay, through + 1) - window.startDay, 0)).fill(0);
    for (const e of spent) {
      const at = e.txn.day - window.startDay;
      if (at >= 0 && at < daily.length) daily[at] += -e.txn.signedRial!;
    }
    let total = 0;
    return daily.map((d) => (total += d));
  };
  const before = range.before();
  return {
    current: running(range, today),
    previous: watchedBefore ? running(before, before.endDay - 1) : [],
    days: range.endDay - range.startDay,
  };
}

/** How many weeks the weekly chart lines up — the same six the month chart draws. */
const WEEK_BARS = 6;

/** [buildCashFlow] for the one span not made of months: a week against the whole week before. */
function buildWeekly(
  entries: LedgerEntry[],
  liquidRial: number,
  today: number,
  anchorDay: number | null,
  countPassThrough: boolean,
  excluded: ReadonlySet<string>,
): CashFlowReport {
  const thisWeek = weekStart(today);
  // The earliest week the ledger recorded anything in; a future row cannot open a later week.
  const floor = Math.min(minOf(spendable(entries), (e) => weekStart(e.txn.day)) ?? thisWeek, thisWeek);
  const week = Math.min(Math.max(weekStart(anchorDay ?? today), floor), thisWeek);
  const range = weekRange(week);
  const current = week === thisWeek;
  const report = periodReport(entries, range, countPassThrough, excluded);
  const previous = periodReport(entries, range.before(), countPassThrough, excluded);
  const buffer = current ? bufferDays(entries, liquidRial, today, { countPassThrough, excluded }) : null;
  const had = previous.transactions > 0 && range.before().startDay >= floor ? previous : null;
  // The month selector's world, kept so the span picker can still dim what does not fit.
  const available = availableReportMonths(entries, today);
  const startMonth = reportMonthOf(week);
  const month = indexOfMonth(available, startMonth) >= 0 ? startMonth : available[available.length - 1];
  const spans = REPORT_SPANS.filter((s) => s.months <= indexOfMonth(available, month) + 1);
  const series: PeriodReport[] = [];
  for (let back = WEEK_BARS - 1; back >= 0; back--) {
    const start = week - 7 * back;
    if (start >= floor) series.push(periodReport(entries, weekRange(start), countPassThrough, excluded));
  }
  return {
    selected: month,
    span: ReportSpan.WEEK,
    available,
    spans,
    period: report,
    previous,
    series,
    insights: narrate(report, had, entries, buffer, current),
    wins: quietWins(report, had, buffer, current),
    members: memberShares(entries, range, countPassThrough, excluded),
    bufferDays: buffer,
    current,
    today,
    canGoBack: week > floor,
    canGoForward: week < thisWeek,
    range,
    // A week is never a habit: spendRhythm wants four of them.
    rhythm: null,
    running: runningSpend(entries, range, today, had != null, countPassThrough, excluded),
  };
}

/** Everything the home screen says, worked out in one pass. */
export interface HomeStory {
  month: PeriodReport;
  previous: PeriodReport;
  insights: Insight[];
  wins: Insight[];
  bufferDays: number | null;
  /** The budget behind [attention], when a budget is what is asking for her — the card's destination. */
  attentionBudget: BudgetProgress | null;
  /** The plan behind [attention] when a payment is what is asking — read only when [attentionBudget] is null. */
  attentionInstallment: InstallmentProgress | null;
  /** The cheque behind [attention] when one is falling due — ahead of the other two (Reports.kt). */
  attentionCheque: Goal | null;
  /** The one line worth leading with, and never more than one. */
  headline: Insight | null;
  /** The single thing asking for her, if anything is. */
  attention: Insight | null;
  /** What the month leaves once its dues are paid — «این ماه»'s split. See [monthLeft], [monthSplit]. */
  left: MonthLeft | null;
}

export interface StoryOptions extends ReadingOptions {
  /** The caps she keeps, so home can carry the one that has run past itself. */
  budgets?: BudgetProgress[];
  /** This device's member id, so a private cap's evidence is the rows it counted. */
  mineId?: string;
  /** Her plans, so a payment due soon or behind can take the attention card. */
  installments?: InstallmentProgress[];
  /** The reminder's window from تنظیمات, which home keeps to as well. */
  installmentDays?: number;
  /** Her open cheques and the accounts they draw on, on that same window. */
  cheques?: Goal[];
  accounts?: ChequeAccount[];
}

/** The current month for home: [buildCashFlow]'s walk minus the six-month series. */
export function buildStory(
  entries: LedgerEntry[],
  liquidRial: number,
  today: number,
  {
    budgets = [], countPassThrough = false, excluded = NONE, mineId = '',
    installments = [], installmentDays = INSTALLMENT_REMINDER_DEFAULT, cheques = [], accounts = [],
  }: StoryOptions = {},
): HomeStory {
  const here = reportMonthOf(today);
  const month = monthReport(entries, here, countPassThrough, excluded);
  const previous = monthReport(entries, here.previous(), countPassThrough, excluded);
  const buffer = bufferDays(entries, liquidRial, today, { countPassThrough, excluded });
  const had = previous.transactions > 0 ? previous : null;
  const pressing = pressingBudget(budgets);
  const payment = pressingInstallment(installments, today, installmentDays);
  const cheque = pressingCheque(cheques, accounts, today, installmentDays);
  // Her plans and cheques are private, so on a household's ledger the sentence reads her own rows and
  // says so — see [monthLeft].
  // goals.ts scopedTo(…, false), inlined as above: goals.ts imports this module.
  const mine = entries.filter((e) => e.ownerMemberId === mineId);
  const own = mine.length !== entries.length;
  const hers = own ? monthReport(mine, here, countPassThrough, excluded) : month;
  // A cheque falling due first, then the budget, then a payment, so [attention] prefers any of them
  // over a review queue.
  const insights = [
    ...(cheque ? [chequeInsight(cheque, cheques, accounts, today, installmentDays)] : []),
    ...(pressing ? [budgetInsight(pressing, entries, mineId, excluded)] : []),
    ...(payment ? [installmentInsight(payment[0], payment[1], today)] : []),
    ...narrate(month, had, entries, buffer, true),
  ];
  const wins = quietWins(month, had, buffer, true);
  return {
    month,
    previous,
    insights,
    wins,
    bufferDays: buffer,
    attentionBudget: pressing,
    attentionInstallment: payment?.[0] ?? null,
    attentionCheque: cheque,
    headline: wins[0] ?? insights.find((i) => i.tone !== 'ATTENTION') ?? null,
    attention: insights.find((i) => i.tone === 'ATTENTION') ?? null,
    left: monthLeft(hers.incomeRial, hers.spentRial, installments, cheques, today, own),
  };
}

/** What [monthLeft] worked out (Reports.kt MonthLeft): the figures monthSplit draws, and what its words name. */
export interface MonthLeft {
  /** Income so far − spent so far − the priced dues left. Negative when it comes up short. */
  leftRial: number;
  /** The dues in it: what is still unpaid of this Jalali month's payments and cheques. */
  duesRial: number;
  /** «قسط», «خرج ثابت», «چک» — the kinds [duesRial] holds, in that order, for the words. */
  kinds: string[];
  /** Dues with no rate today, by name: said in words, and in no figure. */
  unpriced: string[];
  /** The figures are her own rows rather than the household's the card above them shows. */
  own: boolean;
  /** The income it was worked from — the split's whole. */
  incomeRial: number;
  /** The spending it was worked from — the split's first part. */
  spentRial: number;
}

/**
 * Reports.kt monthLeft: this month's income so far, less what she has spent so far, less every due
 * still unpaid by the end of the Jalali month — each plan's payment for this month, installment or
 * bill, at today's rate through [paymentRial], and every cheque she wrote dated this month and not
 * yet passed; one she was given is not here either way. A due gone by earlier this month still counts; one paid does not; arrears from months
 * before are the plan card's to say. A due with no rate is named and left out, never zero. Always an
 * answer, even of nothing: with no income yet, monthSplit says so in words.
 *
 * Whose: plans and cheques are private to the device that made them, so the dues are always hers. On
 * a household's ledger her dues against everyone's income would read what is left as more than it
 * is, and differently on every device of one family — so the income and خرج are hers there too
 * ([scopedTo], the private cap's rule), and [own] makes the split say «خودت».
 */
export function monthLeft(
  incomeRial: number, spentRial: number, installments: InstallmentProgress[], cheques: Goal[], today: number, own = false,
): MonthLeft {
  const month = reportMonthOf(today);
  let dues = 0;
  const kinds = new Set<string>();
  const unpriced: string[] = [];
  for (const p of installments) {
    const index = installmentIndexIn(p.plan, today);
    if (index == null || (p.count != null && index >= p.count)) continue;
    let owed: number;
    if (!inUnit(p.plan)) owed = Math.min(Math.max(p.plan.targetRial * (index + 1) - p.paidRial, 0), p.plan.targetRial);
    else if (p.paidCount > index) owed = 0;
    else if (p.paymentRial == null) { unpriced.push(p.plan.nameFa); continue; }
    else owed = p.paymentRial;
    if (owed <= 0) continue;
    dues += owed;
    kinds.add(isBill(p.plan) ? 'خرج ثابت' : 'قسط');
  }
  const written = cheques.filter((c) => !c.deleted && c.endsOn == null && c.startsOn >= month.startDay && c.startsOn < month.endDay);
  if (written.length > 0) {
    dues += written.reduce((sum, c) => sum + c.targetRial, 0);
    kinds.add('چک');
  }
  return {
    leftRial: incomeRial - spentRial - dues,
    duesRial: dues,
    kinds: ['قسط', 'خرج ثابت', 'چک'].filter((k) => kinds.has(k)),
    unpriced,
    own,
    incomeRial,
    spentRial,
  };
}

/** One part of «این ماه»'s income split (Reports.kt IncomePart). */
export interface IncomePart {
  kind: 'SPENT' | 'DUES' | 'LEFT';
  /** What it is, in the card's words: «خرج تا امروز», «قسط و چک تا آخر ماه», «می‌مونه». */
  label: string;
  rial: number;
  /** Its share of the income (faShare); null with no income to take a share of. */
  share: string | null;
}

/** «این ماه»'s income split (Reports.kt MonthSplit): its bar, the rows under it, and the words that close it. */
export interface MonthSplit {
  /** The whole — income so far. Zero draws no bar: there is nothing to split. */
  incomeRial: number;
  /** «درآمد», or «درآمد خودت» on a household's ledger, beside the income — the card's title says «این ماه». */
  wholeLabel: string;
  /** Start to end, as the bar draws them: spent, dues, left — each only when it is more than nothing. */
  parts: IncomePart[];
  /** Where the income ends along the bar (0..1) when the parts run past it; null when they fit. */
  incomeEnds: number | null;
  /** What the parts cannot say: short, nothing left, nothing spent, no income yet — and a due with no rate. */
  note: string | null;
}

/**
 * Reports.kt monthSplit: [left] as the income it splits — spent so far, the dues still to come, what
 * is left — each with its amount and share of the income. Fitting, the shares are wholePercents and
 * add up to ۱۰۰; running past the income, the bar is spent and dues together with [incomeEnds] where
 * the income stops, each share its own percent of the income, and the shortfall in words. With no
 * income there is no share of anything; with nothing gone out and nothing due there is no bar.
 */
export function monthSplit(left: MonthLeft): MonthSplit {
  const income = left.incomeRial;
  const short = left.leftRial < 0;
  const ahead = left.kinds.length > 0 || left.unpriced.length > 0;
  const moved = left.spentRial > 0 || left.duesRial > 0;
  const dues = left.kinds.length === 0 ? 'سررسید' : left.kinds.length === 1 ? left.kinds[0]
    : `${left.kinds.slice(0, -1).join('، ')} و ${left.kinds[left.kinds.length - 1]}`;
  const raw: Array<[IncomePart['kind'], string, number]> = [];
  if (left.spentRial > 0) raw.push(['SPENT', left.own ? 'خرج خودت تا امروز' : 'خرج تا امروز', left.spentRial]);
  if (left.duesRial > 0) raw.push(['DUES', `${dues} تا آخر ماه`, left.duesRial]);
  if (income > 0 && left.leftRial > 0 && moved) raw.push(['LEFT', ahead ? 'می‌مونه' : 'مونده', left.leftRial]);
  const whole = income > 0 && !short ? wholePercents(raw.map((r) => r[2])) : null;
  const parts = raw.map(([kind, label, rial], i): IncomePart => ({
    kind, label, rial, share: income > 0 ? faShare(rial / income, whole?.[i]) : null,
  }));
  const from = left.own ? 'از درآمد خودت' : 'از درآمد این ماه';
  const said = income <= 0 ? (left.own ? 'این ماه هنوز درآمدی به اسم خودت ثبت نشده.' : 'این ماه هنوز درآمدی ثبت نشده.')
    : !moved ? 'هنوز چیزی ازش خرج نشده.'
    : short ? `${from} ${faCompact(tomanOf(-left.leftRial))} ${moneyUnit()} ${left.duesRial > 0 ? 'کم میاد' : 'کم اومده'}.`
    : left.leftRial === 0 ? `${from} چیزی ${ahead ? 'نمی‌مونه' : 'نمونده'}.`
    : null;
  const note = [said, left.unpriced.length > 0 ? installmentsUnpricedFa(left.unpriced) : null].filter((x) => x != null).join(' ');
  return {
    incomeRial: income,
    wholeLabel: left.own ? 'درآمد خودت' : 'درآمد',
    parts,
    incomeEnds: income > 0 && short ? income / (left.spentRial + left.duesRial) : null,
    note: note || null,
  };
}

/** Reports.kt monthSplitFa: the split as one sentence, for the card's spoken description (through spokenFa). */
export function monthSplitFa(split: MonthSplit): string {
  const head = split.incomeRial > 0 ? `${split.wholeLabel} ${faCompact(tomanOf(split.incomeRial))} ${moneyUnit()}` : null;
  const parts = split.parts.map((p) => `${p.label} ${faCompact(tomanOf(p.rial))} ${moneyUnit()}${p.share != null ? `، ${p.share}` : ''}`);
  const figures = [...(head != null ? [head] : []), ...parts].join('؛ ');
  return [figures ? `${figures}.` : null, split.note].filter((x) => x != null).join(' ');
}
