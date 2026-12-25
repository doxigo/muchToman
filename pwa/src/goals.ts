/**
 * Goals.kt, one to one, plus the goal card's two text functions from BudgetUi.kt. Progress is
 * computed, never stored: a stored figure can drift from the transactions under it, and then the
 * app is congratulating her on a number it made up.
 *
 * One table, three shapes: `save` (this file), `cap` (budget.ts) and `installment`
 * (installments.ts). A goal is met by reaching its figure, a budget by not reaching its own.
 *
 * In another unit (Goals.kt «In another unit»): a goal, a cap and a plan may be stated in any asset
 * the catalog prices; a cheque never is. [targetRialToday] prices the figure at today's rate on every
 * read, and no rate is no figure — never zero. A cap in dollars is that many dollars today, the
 * spending under it Toman (budget.ts). A savings goal in dollars counts each day's saving at that
 * day's rate, so a rise in the dollar takes back nothing she already put aside; only what is left
 * costs more, and the card says it at today's rate. A day with no rate near it ([rateOn]) is
 * counted at today's, and the card says some were.
 */
import { resolveType } from './catalog';
import type { AssetType } from './catalog';
import { faCompact, faDate, faHeld, faNumber, tomanOf, moneyUnit } from './format';
import { jalaliMonthsAheadEnd, weekStart } from './jalali';
import { loanAmountFa } from './loans';
import type { Decision, Goal, LedgerEntry } from './model';
import { spendable, spendableRows } from './reports';
import { CAT_BILLS_ID, CAT_CASH, CAT_FEES, CAT_INCOME, CAT_TRANSFER, DecisionKind } from './rules';
import { MAX_PLAUSIBLE_RIAL } from './sms';

export const GoalKind = {
  SAVE: 'save', CAP: 'cap', INSTALLMENT: 'installment', CHEQUE: 'cheque',
  /** A cheque she was given. Its own kind, so nothing that sums what she owes can pick it up. */
  CHEQUE_IN: 'cheque_in',
} as const;

/** The `period` column's vocabulary — on disk, so values rather than an enum. */
export const GoalPeriod = {
  /** A budget kept Saturday to Friday. */
  WEEK: 'week',
  /** A Jalali month. */
  MONTH: 'jmonth',
  /** A فصل — three Jalali months. */
  QUARTER: 'jquarter',
  /** A bill due once a Jalali year (BILL_CYCLES). No budget runs this long. */
  YEAR: 'jyear',
  /** A savings goal: from its start to its deadline. */
  ONCE: 'once',
} as const;

/**
 * How often a bill falls due: `period`, read for one (Installments.kt BillCycle). `each` is the word in a
 * sentence and `per` the one before an amount, «سالی ۱۲ میلیون تومان».
 */
export const BILL_CYCLES = {
  MONTH: { id: GoalPeriod.MONTH, months: 1, fa: 'ماهانه', each: 'هر ماه', per: 'ماهی' },
  SEASON: { id: GoalPeriod.QUARTER, months: 3, fa: 'فصلی', each: 'هر سه ماه', per: 'هر سه ماه' },
  YEAR: { id: GoalPeriod.YEAR, months: 12, fa: 'سالانه', each: 'هر سال', per: 'سالی' },
} as const;
export type BillCycle = keyof typeof BILL_CYCLES;

/** `Goal.total`: a cap on everything rather than on one category — «سقف کل خرج». */
export function isTotal(goal: Goal): boolean {
  return goal.kind === GoalKind.CAP && goal.categoryId == null;
}

/**
 * The rows one figure may count: the household's shared rows, or only hers. The single place
 * `Goal.shared` turns into arithmetic. On a device that never paired [mineId] is blank, and so is
 * every local row's owner, so «only mine» is the whole ledger there.
 */
export function scopedTo(entries: LedgerEntry[], mineId: string, shared: boolean): LedgerEntry[] {
  return shared ? entries.filter((e) => e.sharedWithFamily) : entries.filter((e) => e.ownerMemberId === mineId);
}

// ─────────────────────── in another unit ───────────────────────

/** A row stated in dollars, Tether, gold… rather than Toman. An old row has no unit: Toman. */
export const inUnit = (goal: Goal): boolean => !!goal.unitId;

/**
 * What [goal]'s figure costs in Rial today — a savings target, a cap, one payment of a plan:
 * `targetRial` in Toman, and in another unit its `unitAmount` at today's rate in [rates] (Toman per
 * unit, `effectiveRates`), truncated. Null when that unit has no rate — never zero, never the price
 * it had when saved.
 *
 * **The one door to a goal row's Toman figure** (Goals.kt): cards, sheets, cap warnings, home and
 * every sum read a row through this (a plan's payment as installmentPaymentRial, which is this),
 * never through `targetRial`, which on a row in a unit is a souvenir. A new reader does too.
 */
export function targetRialToday(goal: Goal, rates: Readonly<Record<string, number>>): number | null {
  if (!inUnit(goal)) return goal.targetRial;
  return rialAt(goal.unitAmount ?? 0, rates[goal.unitId!]);
}

/**
 * [units] at [toman] a unit, in whole Rial — shared with the sheets' «حدود» lines. Null for no rate
 * or no amount. ponytail: a millionth of a Rial added back before truncating, so 2.3 × 100,000 is
 * 230,000 and not one Rial short to binary noise; capped at the plausibility bound.
 */
export function rialAt(units: number, toman: number | null | undefined): number | null {
  if (toman == null || !(toman > 0) || !(units > 0) || !Number.isFinite(toman) || !Number.isFinite(units)) return null;
  const rial = Math.floor(units * toman * 10 + 1e-6);
  return rial < 1 ? null : Math.min(rial, MAX_PLAUSIBLE_RIAL);
}

/**
 * The Rial a goal row stores for what she typed: [rial], or — saved in the same unit and amount it
 * already had — the figure it already holds, so re-saving a goal in dollars untouched is not an edit
 * just because the dollar moved (a souvenir churned would re-publish a shared goal for nothing).
 */
export function keptTargetRial(goal: Goal, rial: number, unitId: string, unitAmount: number): number {
  return unitId.trim() !== '' && unitId === (goal.unitId ?? '') && unitAmount === (goal.unitAmount ?? 0) ? goal.targetRial : rial;
}

/** How far from a day its rate may be read: a week either side (recordRates keeps one a week past a month). */
const RATE_NEAR_DAYS = 7;

/**
 * [day]'s rate in [series] (day → Toman per unit, as rateSeries gives it): that day's own, else the
 * nearest within a week, the earlier on a tie. Null when nothing is that close.
 */
export function rateOn(series: Readonly<Record<string, number>>, day: number): number | null {
  let best: [number, number] | null = null;
  for (const [key, rate] of Object.entries(series)) {
    const d = Number(key);
    if (Math.abs(d - day) > RATE_NEAR_DAYS || !(rate > 0) || !Number.isFinite(rate)) continue;
    if (best == null || Math.abs(d - day) < Math.abs(best[0] - day) || (Math.abs(d - day) === Math.abs(best[0] - day) && d < best[0])) best = [d, rate];
  }
  return best?.[1] ?? null;
}

const horizon = <N extends string>(name: N, months: number | null, fa: string) => ({
  name,
  months,
  fa,
  /** The Tehran day this horizon ends on — the last day of its own month — or null for OPEN. */
  endsOn: (today: number): number | null => (months == null ? null : jalaliMonthsAheadEnd(today, months)),
});

/** How long a savings goal may run for, offered before any date: one the pills miss is typed (typedDeadline) or picked (DayPicker). */
export const GoalHorizon = {
  QUARTER: horizon('QUARTER', 3, '۳ ماه'),
  HALF: horizon('HALF', 6, '۶ ماه'),
  YEAR: horizon('YEAR', 12, '۱ سال'),
  /** No deadline at all, which is a real answer: «هر وقت شد». */
  OPEN: horizon('OPEN', null, 'بی‌مهلت'),
} as const;
export type GoalHorizon = (typeof GoalHorizon)[keyof typeof GoalHorizon];
export const GOAL_HORIZONS: readonly GoalHorizon[] = Object.values(GoalHorizon);

/**
 * Where a savings goal stands, worked out from the transactions and nothing else. The Rial figures are
 * its Toman: exact on a goal in Toman (never null there), and on one in another unit [units]'s figures
 * at today's rate — null there when today has no rate, never zero.
 */
export interface GoalProgress {
  goal: Goal;
  currentRial: number | null;
  targetRial: number | null;
  /** Zero once the goal is met. */
  remainingRial: number | null;
  /** 0..1, clamped. Zero on a goal in a unit whose progress has no rate to be counted at. */
  share: number;
  /** She spent more than came in since it started: a flag, never a negative figure. */
  underWater: boolean;
  done: boolean;
  /** Days until the deadline, today counting as one. Null with no deadline. */
  daysLeft: number | null;
  /** What to keep each month to land on time, rounded up; null under a month or with none. */
  perMonthRial: number | null;
  /** The deadline passed with the target unmet. Never true for a met goal. */
  expired: boolean;
  /** Who set it, when that was somebody else. */
  ownerName: string;
  shared: boolean;
  /** A goal in another unit's own figures. Absent on a goal in Toman. */
  units?: GoalInUnit;
  /**
   * What she had kept by each day from startsOn to today — the card's chart (Goals.kt `kept`): the
   * figure's own count run day by day, floored at zero on each as the figure is, so its last point is
   * the figure. In Rial on a goal in Toman, in the unit on one in another; null where it is unknown.
   */
  kept?: number[] | null;
}

/** A savings goal in another unit, in that unit (Goals.kt GoalInUnit). Its target is `unitAmount`. */
export interface GoalInUnit {
  /** Kept since it started, each day at that day's rate (today's where a day has none). Null when such a day meets no rate today either. */
  current: number | null;
  /** Still to put aside, in the unit. Zero once met; null with [current]. */
  remaining: number | null;
  /** perMonthRial in the unit, rounded up at the unit's own decimals. */
  perMonth: number | null;
  /** Some day's saving had no rate on file near it and was counted at today's. */
  atToday: boolean;
}

/** Days in an average Jalali month, as an integer: the rate is rounded up anyway. */
const JALALI_MONTH_DAYS = 30;

/**
 * A savings goal counts what was kept: income minus spending since it started, transfers and
 * duplicates out. ponytail: one net for every goal — allocating between pots needs a screen.
 */
export function goalProgress(
  goal: Goal,
  entries: LedgerEntry[],
  today: number,
  { mineId = '', ownerName = '', rates = {}, dayRates = {} }: {
    mineId?: string; ownerName?: string;
    /** Toman per unit today (`currentEffective`), for a goal in another unit. */
    rates?: Readonly<Record<string, number>>;
    /** That unit's rate by day (rateSeries); empty counts every day at today's. */
    dayRates?: Readonly<Record<string, number>>;
  } = {},
): GoalProgress {
  const rows = scopedTo(spendable(entries), mineId, goal.shared).filter((e) => e.txn.day >= goal.startsOn);
  // Today counts: a zero on the deadline itself would read as "the time is up" on a day it is not.
  const daysLeft = goal.endsOn != null ? goal.endsOn - today + 1 : null;
  if (inUnit(goal)) return goalProgressInUnit(goal, rows, today, daysLeft, ownerName, rates[goal.unitId!], dayRates);
  const net = rows.reduce((sum, e) => sum + (e.txn.signedRial ?? 0), 0);
  const current = Math.max(net, 0);
  const remaining = Math.max(goal.targetRial - current, 0);
  const done = current >= goal.targetRial;
  let perMonthRial: number | null = null;
  if (daysLeft != null && !done && daysLeft >= JALALI_MONTH_DAYS && remaining > 0) {
    // Ceiling division: floor lands short in the one month where being short is the outcome.
    const months = Math.trunc(daysLeft / JALALI_MONTH_DAYS);
    perMonthRial = Math.trunc((remaining + months - 1) / months);
  }
  return {
    goal,
    currentRial: current,
    targetRial: goal.targetRial,
    remainingRial: remaining,
    share: goal.targetRial > 0 ? Math.min(Math.max(current / goal.targetRial, 0), 1) : 0,
    underWater: net < 0,
    done,
    daysLeft,
    perMonthRial,
    expired: daysLeft != null && daysLeft <= 0 && !done,
    ownerName,
    shared: goal.shared,
    kept: keptByDay(goal.startsOn, today, netByDay(rows.map((e) => [e.txn.day, e.txn.signedRial ?? 0]))),
  };
}

const netByDay = (rows: Array<[day: number, net: number]>): Map<number, number> => {
  const out = new Map<number, number>();
  for (const [day, net] of rows) out.set(day, (out.get(day) ?? 0) + net);
  return out;
};

/** A running net from [start] to [last] out of each day's own, floored at zero on each day as the card's figure is. */
export function keptByDay(start: number, last: number, byDay: ReadonlyMap<number, number>): number[] {
  const out: number[] = [];
  let net = 0;
  for (let day = start; day <= last; day++) {
    net += byDay.get(day) ?? 0;
    out.push(Math.max(net, 0));
  }
  return out;
}

/** goalProgress for a goal in another unit: the same questions, asked in the unit. */
function goalProgressInUnit(
  goal: Goal, rows: LedgerEntry[], todayDay: number, daysLeft: number | null, ownerName: string, rateToday: number | undefined,
  dayRates: Readonly<Record<string, number>>,
): GoalProgress {
  const today = rateToday != null && rateToday > 0 && Number.isFinite(rateToday) ? rateToday : null;
  let net = 0;
  let atToday = false;
  let unpriced = false;
  // Each day's net in the unit, for the chart.
  const days: Array<[number, number]> = [];
  for (const row of rows) {
    const rial = row.txn.signedRial;
    if (rial == null || rial === 0) continue;
    let rate = rateOn(dayRates, row.txn.day);
    if (rate == null && today != null) { rate = today; atToday = true; }
    if (rate == null) { unpriced = true; break; }
    net += rial / 10 / rate;
    days.push([row.txn.day, rial / 10 / rate]);
  }
  const current = unpriced ? null : Math.max(net, 0);
  const target = goal.unitAmount ?? 0;
  const remaining = current == null ? null : Math.max(target - current, 0);
  const done = current != null && target > 0 && current >= target;
  // Rounded up at the unit's own decimals, as the Toman rate is: a figure she can finish on.
  const step = 10 ** resolveType(goal.unitId!, new Map()).dec;
  const perMonth = remaining != null && daysLeft != null && !done && daysLeft >= JALALI_MONTH_DAYS && remaining > 0
    ? Math.ceil(remaining / Math.trunc(daysLeft / JALALI_MONTH_DAYS) * step - 1e-9) / step : null;
  // Its Toman today; zero units is zero Toman, which rialAt would call unpriced.
  const toman = (units: number): number | null => (units === 0 ? 0 : rialAt(units, today));
  return {
    goal,
    currentRial: current == null ? null : toman(current),
    targetRial: toman(target),
    remainingRial: remaining == null ? null : toman(remaining),
    share: current != null && target > 0 ? Math.min(Math.max(current / target, 0), 1) : 0,
    underWater: current != null && net < 0,
    done,
    daysLeft,
    perMonthRial: perMonth == null ? null : toman(perMonth),
    expired: daysLeft != null && daysLeft <= 0 && !done,
    ownerName,
    shared: goal.shared,
    units: { current, remaining, perMonth, atToday },
    kept: unpriced ? null : keptByDay(goal.startsOn, todayDay, netByDay(days)),
  };
}

// ─────────────────────── «آیا ارزشش را داشت؟» ───────────────────────

export const WorthIt = { YES: 'yes', NO: 'no', NEEDED: 'needed' } as const;

/** The card's three answers, in the order it offers them. */
export const WORTH_IT_ANSWERS: ReadonlyArray<[label: string, value: string]> = [
  ['آره', WorthIt.YES],
  ['لازم بود', WorthIt.NEEDED],
  ['نه', WorthIt.NO],
];

/** Rent, bills, fees and cash are never asked about — asking would read as the app being smug. */
const NEVER_ASKED: ReadonlySet<string> = new Set([CAT_TRANSFER, CAT_FEES, CAT_INCOME, CAT_BILLS_ID, CAT_CASH]);

export const WORTH_IT_PER_WEEK = 2;

/**
 * At most two large discretionary purchases a week, and only her own (`txn.ownerMemberId` is blank
 * exactly on rows read on this device) — and only once filed: settle what it is first.
 */
export function worthItCandidates(
  entries: LedgerEntry[],
  answered: ReadonlySet<string>,
  today: number,
  threshold: number,
): LedgerEntry[] {
  const weekFrom = weekStart(today);
  return spendableRows(entries)
    .filter((e) => e.txn.day >= weekFrom &&
      e.txn.direction === 'out' &&
      (e.txn.amountRial ?? 0) >= threshold &&
      !NEVER_ASKED.has(e.categoryId) &&
      !e.txn.ownerMemberId.trim() &&
      !answered.has(e.txn.ref) &&
      !e.needsReview)
    .sort((a, b) => (b.txn.amountRial ?? 0) - (a.txn.amountRial ?? 0))
    .slice(0, WORTH_IT_PER_WEEK);
}

/** The 90th percentile of what she spends, floored so a quiet month does not ask about bus fares. */
export function largeSpendThreshold(entries: LedgerEntry[], floorRial = 20_000_000): number {
  const amounts = spendableRows(entries)
    .filter((e) => e.txn.direction === 'out')
    .map((e) => e.txn.amountRial)
    .filter((a): a is number => a != null)
    .sort((a, b) => a - b);
  if (amounts.length < 10) return floorRial;
  return Math.max(amounts[Math.trunc((amounts.length * 9) / 10)], floorRial);
}

/** Her answers so far, ref → «yes»/«no»/«needed» (live `worth_it` decisions). */
export function worthItAnswers(decisions: Decision[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of decisions) if (d.kind === DecisionKind.WORTH_IT && !d.deleted && d.value != null) out.set(d.ref, d.value);
  return out;
}

/** What she has said about her own spending. [regretted] is the only actionable half. */
export interface WorthItSummary { worth: number; notWorth: number; needed: number; total: number; regretted: number }

export function worthItSummary(entries: LedgerEntry[], answers: ReadonlyMap<string, string>): WorthItSummary {
  let worth = 0;
  let notWorth = 0;
  let needed = 0;
  for (const entry of spendable(entries)) {
    const amount = entry.txn.amountRial;
    if (amount == null) continue;
    const answer = answers.get(entry.txn.ref);
    if (answer === WorthIt.YES) worth += amount;
    else if (answer === WorthIt.NO) notWorth += amount;
    else if (answer === WorthIt.NEEDED) needed += amount;
  }
  return { worth, notWorth, needed, total: worth + notWorth + needed, regretted: notWorth };
}

// ─────────────────────── the goal card's words (BudgetUi.kt) ───────────────────────

/** What a goal's bar measures: what was kept since it began, never her balances against the target. */
export const GOAL_COUNTING_FA = 'پیشرفتش از روز ساختن هدف حساب می‌شه: درآمد منهای خرج. پولی که از قبل داشتی حساب نمی‌شه.';

/** Under it, once she picks a unit: each day at its own day's rate, so a rise takes nothing back. */
export const goalUnitCountingFa = (type: AssetType): string => `پس‌انداز هر روز با نرخ همون روز به ${type.fa} حساب می‌شه.`;

/** On the card, when some of the progress was counted at today's rate (GoalInUnit.atToday). */
export const GOAL_AT_TODAY_FA = 'نرخ بعضی روزها رو نداشتیم؛ پس‌انداز اون روزها با نرخ امروز حساب شده.';

/** [units] of [goal]'s unit, and its Toman today beside it when there is a rate. */
function goalUnitsFa(goal: Goal, units: number, rial: number | null): string {
  return loanAmountFa(resolveType(goal.unitId!, new Map()), units) + (rial != null ? `، حدود ${faCompact(tomanOf(rial))} ${moneyUnit()}` : '');
}

/** The card's figure: «۱٫۲ میلیون از ۵۰ میلیون», or in the goal's own unit; the target alone with no rate. */
export function goalFigureFa(progress: GoalProgress): string {
  const units = progress.units;
  if (!units) return `${faCompact(tomanOf(progress.currentRial ?? 0))} از ${faCompact(tomanOf(progress.targetRial ?? 0))}`;
  const type = resolveType(progress.goal.unitId!, new Map());
  const target = loanAmountFa(type, progress.goal.unitAmount ?? 0);
  return units.current != null ? `${faHeld(units.current, type.dec)} از ${target}` : target;
}

/** «از ۱ مرداد ۱۴۰۵», and the deadline where there is one. */
export function goalWindowFa(progress: GoalProgress): string {
  const until = progress.goal.endsOn != null ? ` تا ${faDate(progress.goal.endsOn)}` : '';
  return `از ${faDate(progress.goal.startsOn)}${until}`;
}

/**
 * The one line a goal card is allowed, and whether it is said out loud. Ordered by what is true
 * rather than what is encouraging; «you failed» appears nowhere.
 */
export function goalNoteFa(progress: GoalProgress): [text: string, loud: boolean] | null {
  const units = progress.units;
  // In a unit, the amount in it with today's Toman beside it: what is left is the part a rise makes dearer.
  const said = (inUnit: number | null | undefined, rial: number | null): string =>
    units ? goalUnitsFa(progress.goal, inUnit ?? 0, rial) : `${faCompact(tomanOf(rial ?? 0))} ${moneyUnit()}`;
  if (progress.done) return ['به هدفت رسیدی.', true];
  if (units && units.current == null) {
    return [`نرخ ${resolveType(progress.goal.unitId!, new Map()).fa} رو نداریم، ` +
      'برای همین معلوم نیست چقدر جمع شده.', false];
  }
  if (progress.expired) return [`مهلتش تموم شد و ${said(units?.remaining, progress.remainingRial)} مونده بود.`, false];
  if (progress.underWater) return ['از وقتی این هدف رو گذاشتی، هنوز چیزی پس‌انداز نشده.', false];
  if ((units ? units.perMonth : progress.perMonthRial) != null) {
    return [`برای رسیدن به هدف، ماهی ${said(units?.perMonth, progress.perMonthRial)} لازمه.`, false];
  }
  if (progress.daysLeft != null && progress.daysLeft > 0) {
    return [`${faNumber(progress.daysLeft)} روز مونده و ` +
      `${said(units?.remaining, progress.remainingRial)} باقیه.`, false];
  }
  return null;
}
