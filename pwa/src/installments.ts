/**
 * Installments.kt, one to one, plus the plan card's two text functions from BudgetUi.kt — «قسط».
 *
 * A plan is a `goal` row with `kind = installment`: one payment in `targetRial`, the first due day
 * in `startsOn`, the last in `endsOn`, a Jalali month apart. A payment is a transaction the ledger
 * already holds plus an `installment` decision saying which plan it paid — never a figure typed
 * twice. Always private: `shared` is false, so the sync never publishes these.
 *
 * A bill (rent, the internet, the phone) is the same kind with `endsOn` null: due on `startsOn`'s
 * day every month until she deletes it, with no count and no total. Installments.kt says why it is
 * not a kind of its own, and what an older build makes of one.
 *
 * A plan may be stated in another unit — «۲۰ دلار» — (`unitId`, `unitAmount`): its Toman is
 * [installmentPaymentRial] at today's rate on every read, the one door every figure goes through;
 * no rate is said in words and left out of every sum. Its progress counts payments, one per link.
 *
 * An installment (never a bill) may carry a yearly rate, `rateBp`; 0 is a قرض‌الحسنه, none leaves it
 * exactly as it was. The payment stays the figure; the loan under it is derived by the annuity
 * formula at a twelfth of the yearly rate a month, counted in payments of the plan's own size so
 * Toman and every other unit share one arithmetic, priced through installmentPaymentRial last.
 *
 * A bill falls due every month unless she says otherwise: by the season, or once a year (BILL_CYCLES,
 * in `period`). Payment n is n cycles after the first due, so most months may have none of it:
 * [installmentIndexIn] is null there, and every «this month» sum and the calendar pass it over. Such a
 * bill is asked its next date rather than a day of the month. An installment is always monthly.
 *
 * Editing is in place (Installments.kt § Editing): the same row and id, so every linked payment stays
 * linked. Once one is linked the first due stays put — the payments are counted from it — and the
 * count can't go below the payments linked. A new amount counts for every due, past ones too, and
 * [installmentEditFa] says under the amount what that does to the whole and to what is behind.
 * ponytail: one amount for the whole plan; an amount per stretch of months when a raise reading as
 * «behind» actually bothers somebody.
 */
import { BANK_ID, matchesSearch, resolveType, valuedInToman } from './catalog';
import type { AssetType } from './catalog';
import { faCompact, faDate, faHeld, faNumber, faOrdinal, parseAmount, showRial, today as tehranToday, tomanOf, tomanOfShown, moneyUnit } from './format';
import { BILL_CYCLES, GoalKind, GoalPeriod, inUnit, rialAt, targetRialToday } from './goals';
import type { BillCycle } from './goals';
import {
  DAY_MS, TEHRAN_OFFSET_MS, jalaliDay, jalaliMonthLength, jalaliMonthsAfter, jalaliMonthsAheadEnd, jalaliOf, tehranDay,
} from './jalali';
import type { Decision, Goal, LedgerEntry } from './model';
import { loanAmountFa } from './loans';
import type { Insight } from './reports';
import { CAT_INSTALMENT, DecisionKind } from './rules';
import { MAX_PLAUSIBLE_RIAL } from './sms';

/**
 * A Rial figure as an amount field is pre-filled with (EditsUi.kt): in her unit (showRial); in Toman,
 * a tenth only when there is one. Whole Toman alone dropped the last Rial, so a re-saved installment
 * never matched its payment again.
 */
export const rialToField = (rial: number): string =>
  showRial() ? String(rial) : rial % 10 === 0 ? String(rial / 10) : `${Math.trunc(rial / 10)}.${rial % 10}`;

/**
 * What she typed into a Toman field, as whole Rial — or null when it is not a figure this app will
 * store (BudgetUi.kt). The ceiling is the parser's own: a cap or target past it is a typo. Checked
 * against zero only once it is whole Rial: «0.04» passed as positive and rounded to nothing.
 */
export function tomanFieldToRial(text: string): number | null {
  const typed = parseAmount(text);
  const toman = typed == null ? null : tomanOfShown(typed); // the field is in her unit, Rial when she reads in Rial
  const rial = toman != null && toman <= MAX_PLAUSIBLE_RIAL / 10 ? Math.round(toman * 10) : 0;
  return rial > 0 ? rial : null;
}

/** Ten years of monthly payments. Past that it is a mortgage, and a typo is likelier. */
export const MAX_INSTALLMENTS = 120;

/**
 * The count that makes [newInstallment] a bill: «how many are left?» answered «it never ends» — no
 * field can type it, so a «۰» is still refused. ponytail: a value of the same number, as Installments.kt keeps it, so the two stay one to one.
 */
export const NO_END = -1;

/**
 * A plan with no last payment — rent, the internet, the phone. Said «خرج ثابت» on screen, never «قبض»:
 * a rent is not a قبض, and the sheet called it one.
 */
export const isBill = (plan: Goal): boolean => plan.kind === GoalKind.INSTALLMENT && plan.endsOn == null;

/** An installment's is always MONTH, and so is a bill whose period this build does not know. */
export const cycleOf = (plan: Goal): BillCycle => (!isBill(plan) ? 'MONTH'
  : (Object.keys(BILL_CYCLES) as BillCycle[]).find((c) => BILL_CYCLES[c].id === plan.period) ?? 'MONTH');

// Read from goals.ts, where every goal row's unit lives now; kept importable from here.
export { BILL_CYCLES, inUnit, rialAt };
export type { BillCycle };

/**
 * What one payment of [plan] costs in Rial today — targetRialToday (goals.ts), the one door every
 * goal row's Toman figure goes through, read for a plan. Null when its unit has no rate.
 */
export function installmentPaymentRial(plan: Goal, rates: Readonly<Record<string, number>>): number | null {
  return targetRialToday(plan, rates);
}

/**
 * Units worth stating a plan in: what the catalog prices right now, less what is valued in Toman
 * already and the shares and funds nobody pays a bill in. In catalog order.
 */
export function installmentUnits(catalog: AssetType[], rates: Readonly<Record<string, number>>): AssetType[] {
  return catalog.filter((t) => t.id !== BANK_ID && !valuedInToman(t) && t.kind !== 'STOCK' && t.kind !== 'FUND' &&
    (rates[t.id] ?? 0) > 0 && Number.isFinite(rates[t.id]));
}

/** The units the sheet offers as chips before any search, in this order: the ones bills are paid in. */
export const INSTALLMENT_UNIT_CHIPS = ['usd', 'usdt', 'eur', 'try', 'aed', 'gold18', 'coin_emami'];

/** How many units a search under «واحد دیگه» shows at once. */
const INSTALLMENT_UNIT_RESULTS = 12;

/** The chips the sheet shows: the priced [INSTALLMENT_UNIT_CHIPS] in order, and the chosen unit if none of them. */
export function installmentUnitChips(units: AssetType[], selected: string): AssetType[] {
  const byId = new Map(units.map((t) => [t.id, t]));
  const chips = INSTALLMENT_UNIT_CHIPS.flatMap((id) => byId.get(id) ?? []);
  const chosen = byId.get(selected);
  return chosen && !chips.includes(chosen) ? [...chips, chosen] : chips;
}

/** «واحد دیگه»: what [query] finds (the asset picker's own match), or with nothing typed the fixed units the chips leave out. */
export function installmentUnitSearch(units: AssetType[], query: string): AssetType[] {
  const found = query.trim() === ''
    ? units.filter((t) => !INSTALLMENT_UNIT_CHIPS.includes(t.id) && t.kind !== 'CRYPTO')
    : units.filter((t) => matchesSearch(t, query));
  return found.slice(0, INSTALLMENT_UNIT_RESULTS);
}

/** What the amount field is «به»: the unit, or for a thing counted whole its own name. */
export const installmentUnitWordFa = (type: AssetType): string => (type.unitFa === 'عدد' ? type.fa : type.unitFa);

/** The line under an amount in another unit: today's Toman, and that it moves. */
export const installmentUnitTodayFa = (rial: number): string =>
  `الان حدود ${faCompact(tomanOf(rial))} ${moneyUnit()}؛ با نرخ هر روز دوباره حساب می‌شه.`;

/**
 * [n] payments of a plan in another unit, in that unit's words — «۲۰ دلار آمریکا». ponytail: named
 * from the fixed catalog only, so a coin reads by its ticker («۲۰ USDT»), as a held coin does.
 */
export const installmentUnitsFa = (plan: Goal, n: number): string =>
  loanAmountFa(resolveType(plan.unitId ?? '', new Map()), (plan.unitAmount ?? 0) * n);

/**
 * [rial] said for [plan]: Toman as ever; on a plan in another unit its own amount first ([n]
 * payments) then today's Toman, «۲۰ دلار آمریکا، حدود ۱٫۸ میلیون تومان», or with no rate
 * «۲۰ دلار آمریکا (نرخش رو نداریم)».
 */
export function installmentAmountFa(plan: Goal, n: number, rial: number | null): string {
  const toman = rial == null ? null : `${faCompact(tomanOf(rial))} ${moneyUnit()}`;
  if (!inUnit(plan)) return toman ?? '—';
  return installmentUnitsFa(plan, n) + (toman != null ? `، حدود ${toman}` : ' (نرخش رو نداریم)');
}

/** «ماهی ۲۰ دلار آمریکا، حدود ۱٫۸ میلیون تومان» — one payment, as the card and the lists say it; a yearly bill «سالی …». */
export const installmentMonthlyFa = (progress: InstallmentProgress): string =>
  `${BILL_CYCLES[cycleOf(progress.plan)].per} ${installmentAmountFa(progress.plan, 1, progress.paymentRial)}`;

/** The plans with no Toman figure today, by name — what a sum says it left out. Paid-off ones are in no sum. */
export const installmentsUnpriced = (installments: InstallmentProgress[]): string[] =>
  installments.filter((p) => p.paymentRial == null && !p.done).map((p) => p.plan.nameFa);

/** «نرخ «چت‌جی‌پی‌تی» رو نداریم، برای همین توی جمع‌ها نیست.» */
export const installmentsUnpricedFa = (names: string[]): string =>
  `نرخ ${names.map((n) => `«${n}»`).join('، ')} رو نداریم، برای همین توی جمع‌ها نیست.`;

/**
 * What most fixed costs are called, one tap each under the sheet's name field, less any that what she
 * has typed rules out. An installment gets none: «وام» alone names nobody's loan.
 */
export function billNameSuggestions(typed: string): string[] {
  const t = typed.trim();
  return ['اجاره', 'اینترنت', 'موبایل', 'شارژ ساختمان', 'بیمه ماشین'].filter((n) => n !== t && n.startsWith(t));
}

/**
 * What an `installment` decision's value holds: the plan it paid, and how much. The amount is
 * copied onto the link because the ledger forgets pruned sources, and a loan counted off live rows
 * would read as overdue for payments the app watched her make.
 */
export interface InstallmentLink { planId: string; rial: number }

/** `<planId>:<rial>`. A plan id is a uuid7, which has no colon in it. */
export function encodeInstallmentLink(link: InstallmentLink): string {
  return `${link.planId}:${link.rial}`;
}

/** Null for anything this build did not write, so one bad row cannot poison a total. */
export function decodeInstallmentLink(value: string | null | undefined): InstallmentLink | null {
  if (value == null) return null;
  const at = value.lastIndexOf(':');
  const planId = at < 0 ? '' : value.slice(0, at);
  const digits = value.slice(at + 1);
  // Kotlin's toLongOrNull: an optional sign and decimal digits, nothing else.
  const rial = /^[+-]?\d+$/.test(digits) ? Number(digits) : null;
  if (!planId || rial == null || rial <= 0 || rial > MAX_PLAUSIBLE_RIAL) return null;
  return { planId, rial };
}

/** Every live link, by the transaction it is on — only to plans that still exist. */
export function installmentLinks(decisions: Decision[], plans: Goal[]): Map<string, InstallmentLink> {
  const live = new Set(plans.filter((p) => p.kind === GoalKind.INSTALLMENT && !p.deleted).map((p) => p.id));
  const out = new Map<string, InstallmentLink>();
  for (const d of decisions) {
    if (d.kind !== DecisionKind.INSTALLMENT || d.deleted) continue;
    const link = decodeInstallmentLink(d.value);
    if (link && live.has(link.planId)) out.set(d.ref, link);
  }
  return out;
}

/**
 * A new plan, or null when the answers are not one. [count] is what is left to pay, from the next
 * [dayOfMonth] today included, and [NO_END] makes it a bill; [firstDue] instead starts it on a
 * payment she just filed, which [count] then includes — or on the date she typed, for a bill that is
 * not monthly. [cycle] is a bill's; an installment drops it.
 */
export function newInstallment(
  id: string,
  nameFa: string,
  paymentRial: number,
  count: number,
  dayOfMonth: number,
  now: number,
  mineId = '',
  firstDue: number | null = null,
  /** Blank for Toman; otherwise the unit [unitAmount] is in, and [paymentRial] its price today. */
  unitId = '',
  unitAmount = 0,
  /** The yearly rate in basis points, or null for none. A bill has no loan under it and drops it. */
  rateBp: number | null = null,
  cycle: BillCycle = 'MONTH',
): Goal | null {
  const name = nameFa.trim().slice(0, 40);
  if (!name || !(paymentRial > 0) || paymentRial > MAX_PLAUSIBLE_RIAL) return null;
  if (unitId.trim() && !(unitAmount > 0 && Number.isFinite(unitAmount))) return null;
  if (rateBp != null && (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > MAX_RATE_BP)) return null;
  if (count !== NO_END && (!Number.isInteger(count) || count < 1 || count > MAX_INSTALLMENTS)) return null;
  if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) return null;
  const first = firstDue ?? firstInstallmentDue(dayOfMonth, tehranDay(now));
  return {
    id,
    nameFa: name,
    targetRial: paymentRial,
    kind: GoalKind.INSTALLMENT,
    categoryId: null,
    period: count === NO_END ? BILL_CYCLES[cycle].id : GoalPeriod.MONTH,
    startsOn: first,
    endsOn: count === NO_END ? null : jalaliMonthsAfter(first, count - 1),
    createdAt: now,
    updatedAt: now,
    deleted: false,
    shared: false,
    ownerMemberId: mineId,
    editedByMemberId: mineId,
    // Only a plan in a unit carries the fields, so a Toman plan's row is what it always was.
    ...(unitId.trim() ? { unitId: unitId.trim(), unitAmount } : {}),
    // Likewise the rate: a plan with none has no field, and a bill never has one.
    ...(rateBp != null && count !== NO_END ? { rateBp } : {}),
  };
}

/**
 * The next [dayOfMonth] on or after [today], clamped to the month's length. ponytail: the day is
 * kept only by the first due date, so a «۳۱ام» first due in a 30-day month is the 30th from then
 * on — early, never late. Keeping the typed day needs a column.
 */
export function firstInstallmentDue(dayOfMonth: number, today: number): number {
  const t = jalaliOf(today);
  const thisMonth = jalaliDay(t.year, t.month, Math.min(dayOfMonth, jalaliMonthLength(t.year, t.month)));
  if (thisMonth >= today) return thisMonth;
  const next = jalaliOf(jalaliMonthsAheadEnd(today, 1));
  return jalaliDay(next.year, next.month, Math.min(dayOfMonth, next.day));
}

/**
 * Whether this row could pay one of her plans: money out, of a known amount, hers, and neither a
 * duplicate nor a transfer. One test for both ends of the link.
 */
export function installmentPayable(entry: LedgerEntry, mineId: string): boolean {
  return entry.txn.direction === 'out' && entry.txn.amountRial != null && !entry.duplicate &&
    !entry.transfer && entry.ownerMemberId === mineId;
}

/** The plan this transaction paid, if she linked it to one the ledger still shows. */
export function installmentPaidBy(ref: string, installments: InstallmentProgress[]): InstallmentProgress | null {
  return installments.find((plan) => plan.payments.some((p) => p.txn.ref === ref)) ?? null;
}

/** How many payments the plan has — the months from its first due to its last, both counted. Null for a bill. */
export function installmentCount(plan: Goal): number | null {
  if (isBill(plan)) return null;
  const first = jalaliOf(plan.startsOn);
  const last = jalaliOf(plan.endsOn ?? plan.startsOn);
  const months = (last.year - first.year) * 12 + (last.month - first.month) + 1;
  return Math.min(Math.max(months, 1), MAX_INSTALLMENTS);
}

/** The day payment [index] (from 0) falls due. */
export function installmentDueOn(plan: Goal, index: number): number {
  return jalaliMonthsAfter(plan.startsOn, index * BILL_CYCLES[cycleOf(plan)].months);
}

/**
 * Which payment (from 0) falls in [today]'s Jalali month. Null when none does: before the first one's
 * month, and between two dues of a bill that is not monthly. Past an installment's last it still counts
 * on, so a caller with a `count` stops there itself.
 */
export function installmentIndexIn(plan: Goal, today: number): number | null {
  const first = jalaliOf(plan.startsOn);
  const here = jalaliOf(today);
  const months = (here.year - first.year) * 12 + (here.month - first.month);
  const step = BILL_CYCLES[cycleOf(plan)].months;
  return months >= 0 && months % step === 0 ? months / step : null;
}

/** Where one plan stands, worked out from her links and nothing else. */
export interface InstallmentProgress {
  plan: Goal;
  /** Null for a bill, which has no last payment — and so no [totalRial] either. */
  count: number | null;
  /** Every payment's Toman together. Null for a bill, and for a plan in another unit (no one price). */
  totalRial: number | null;
  /** What her links add up to, never past [totalRial]. */
  paidRial: number;
  /** Payments covered in full — the «۳» of «۳ از ۱۲». In another unit, one per link. */
  paidCount: number;
  /** What fell due before today and is unpaid; zero on a due day itself. Null in a unit with no rate. */
  overdueRial: number | null;
  /** Payments due before today not covered in full. */
  overdueCount: number;
  /** A due day went by without its payment — [overdueCount] above 0. */
  behind: boolean;
  /** One payment at today's rate — [installmentPaymentRial], read once. Null with no rate. */
  paymentRial: number | null;
  /** When the first payment not yet covered falls due. Null once paid off. */
  nextDue: number | null;
  /** Never, for a bill. */
  done: boolean;
  /** 0..1; 0 for a bill, which has no whole to be a share of. */
  share: number;
  /** Her linked transactions the ledger still holds, newest first. */
  payments: LedgerEntry[];
  /** What links to forgotten transactions still count for. */
  olderRial: number;
  /** Every outgoing row of hers that could pay this plan and pays none yet, newest first: what the sheet's search looks through (paymentPicker.ts). */
  candidates: LedgerEntry[];
  /** Her links to this plan by transaction, forgotten ones too — what an edit keeps, may not go below, and re-counts. */
  links: ReadonlyMap<string, InstallmentLink>;
}

export function installmentProgress(
  plan: Goal,
  links: ReadonlyMap<string, InstallmentLink>,
  entries: LedgerEntry[],
  today: number,
  /** This device's member id — a payment she can link is one of her own rows. */
  mineId = '',
  /** Toman per unit (`effectiveRates`) for a plan in another unit; empty reads it as unpriced. */
  rates: Readonly<Record<string, number>> = {},
): InstallmentProgress {
  const count = installmentCount(plan);
  const unit = inUnit(plan);
  const payment = installmentPaymentRial(plan, rates);
  // ponytail: a Number, exact to 2^53 — past it only for a payment near the plausibility cap × 120.
  const total = count == null || unit ? null : plan.targetRial * count;
  const mine = new Map([...links].filter(([, link]) => link.planId === plan.id));
  // Clamped as it goes, so a link too large reads as «paid off» and never wraps. A bill has no total.
  let paid = 0;
  for (const link of mine.values()) paid = Math.min(total ?? Infinity, paid + link.rial);
  // Every due day before today: up to the last for a plan, every one so far for a bill.
  let lateCount = 0;
  while ((count == null || lateCount < count) && installmentDueOn(plan, lateCount) < today) lateCount++;
  // A bill is never counted paid more than 120 dues ahead of the calendar: past that, a typo. In
  // another unit a link is one payment.
  const ceiling = lateCount + MAX_INSTALLMENTS;
  const paidCount = unit ? Math.min(mine.size, count ?? ceiling)
    : plan.targetRial > 0 ? Math.min(Math.trunc(paid / plan.targetRial), ceiling) : 0;
  const done = unit ? count != null && paidCount >= count : total != null && paid >= total;
  const overdueCount = Math.max(lateCount - paidCount, 0);
  const payments = entries.filter((e) => mine.has(e.txn.ref)).sort((a, b) => b.txn.day - a.txn.day);
  const held = new Set(payments.map((e) => e.txn.ref));
  let older = 0;
  for (const [ref, link] of mine) if (!held.has(ref)) older += link.rial;
  // A payment for the first installment is one made after the one before it would have fallen due.
  const after = installmentDueOn(plan, -1);
  return {
    plan,
    count,
    totalRial: total,
    paidRial: paid,
    paidCount,
    overdueRial: unit ? (payment == null ? null : payment * overdueCount) : Math.max(plan.targetRial * lateCount - paid, 0),
    overdueCount,
    behind: overdueCount > 0,
    paymentRial: payment,
    nextDue: done ? null : installmentDueOn(plan, paidCount),
    done,
    share: unit ? (count == null ? 0 : Math.min(Math.max(paidCount / count, 0), 1))
      : total != null && total > 0 ? Math.min(Math.max(paid / total, 0), 1) : 0,
    payments,
    olderRial: Math.min(total ?? Infinity, older),
    candidates: done ? [] : entries
      .filter((e) => installmentPayable(e, mineId) && !links.has(e.txn.ref) && e.txn.day > after)
      .sort((a, b) => b.txn.day - a.txn.day || b.txn.at - a.txn.at),
    links: mine,
  };
}

// ─────────────────────────── editing ───────────────────────────

/**
 * [plan] with her edited answers, or null when they are not a plan or ask what its links forbid
 * (Installments.kt editedInstallment). The same id, so every link stays. [count] is the whole plan's
 * from its first due, or NO_END. With any payment [linked] the first due stays and [dayOfMonth] is
 * not read; with none it moves within its own month. Fewer payments than are linked is refused.
 *
 * A bill's [cycle] is held by its links as the first due is: five payments of a monthly bill read as
 * five years of a yearly one. With none, a bill that is not monthly takes the [firstDue] she typed.
 */
export function editedInstallment(
  plan: Goal, linked: number, nameFa: string, paymentRial: number, count: number, dayOfMonth: number, now: number,
  mineId = '', unitId = '', unitAmount = 0, rateBp: number | null = null,
  cycle: BillCycle = cycleOf(plan), firstDue: number | null = null,
): Goal | null {
  if ((count !== NO_END && count < linked) || !Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) return null;
  const made = newInstallment(plan.id, nameFa, paymentRial, count, dayOfMonth, now, mineId,
    linked === 0 && firstDue != null ? firstDue : editedFirstDue(plan, linked, dayOfMonth),
    unitId, unitAmount, rateBp, linked > 0 ? cycleOf(plan) : cycle);
  return made && { ...made, createdAt: plan.createdAt, ownerMemberId: plan.ownerMemberId };
}

/** Where an edited plan's first due falls: where it was once a payment is [linked], else [dayOfMonth] of its month. */
export function editedFirstDue(plan: Goal, linked: number, dayOfMonth: number): number {
  if (linked > 0) return plan.startsOn;
  const start = jalaliOf(plan.startsOn);
  return jalaliDay(start.year, start.month, Math.min(dayOfMonth, jalaliMonthLength(start.year, start.month)));
}

/** Under the day once a payment is linked: why it no longer moves — nor, on a bill, how often it comes. */
export const installmentLockedFa = (bill: boolean): string =>
  `چون پرداخت بهش وصل کردی، اولین سررسید${bill ? ' و فاصله‌ی سررسیدها' : ''} دیگه عوض نمی‌شه؛ پرداخت‌ها از همین تاریخ شمرده می‌شن.`;

/** The dates a bill's answers imply, under them: the first, and that it comes back until she deletes it. */
export const billDatesFa = (first: number, cycle: BillCycle): string =>
  `اولین سررسید ${faDate(first)}، بعد ${BILL_CYCLES[cycle].each} همین روز تا وقتی پاکش کنی.`;

/** «۳ پرداخت بهش وصل کردی؛ کمتر از ۳ قسط نمی‌شه.» — a count below what is linked, refused. */
export const installmentBelowLinkedFa = (linked: number): string =>
  `${faNumber(linked)} پرداخت بهش وصل کردی؛ کمتر از ${faNumber(linked)} قسط نمی‌شه.`;

/**
 * Under the amount while she edits: what the answers do to the whole and to what is behind, read off
 * the same links ([after] is installmentProgress of the edited plan). Null when neither moves.
 */
export function installmentEditFa(before: InstallmentProgress, after: InstallmentProgress): string | null {
  if (after.done && !before.done) return 'با این تغییر، همه‌ی قسط‌ها پرداخت‌شده حساب می‌شه.';
  const whole = installmentWholeFa(after);
  const total = whole != null && whole !== installmentWholeFa(before) ? `جمع کل قسط‌ها می‌شه ${whole}` : null;
  const behind = after.overdueCount === before.overdueCount && after.overdueRial === before.overdueRial ? null
    : after.behind ? `${installmentAmountFa(after.plan, after.overdueCount, after.overdueRial)} از سررسیدهای گذشته پرداخت‌نشده حساب می‌شه`
    : 'از سررسیدهای گذشته چیزی پرداخت‌نشده نمی‌مونه';
  const said = [total, behind].filter((x): x is string => x != null);
  return said.length === 0 ? null : `با این تغییر، ${said.join(' و ')}.`;
}

/** A plan's whole, as its card says it — in Toman, or in its own unit. Null for a bill. */
function installmentWholeFa(progress: InstallmentProgress): string | null {
  const { count, plan } = progress;
  if (count == null) return null;
  if (inUnit(plan)) return installmentUnitsFa(plan, count);
  return progress.totalRial == null ? null : `${faCompact(tomanOf(progress.totalRial))} ${moneyUnit()}`;
}

/**
 * The card's figure: her links out of the whole — «۱۲ میلیون از ۴۸ میلیون» in Toman, or in the plan's
 * own unit «۶۰ از ۲۴۰ دلار آمریکا», since a whole in dollars has no one Toman price. Null for a bill.
 */
export function installmentPaidOfFa(progress: InstallmentProgress): string | null {
  const { count, plan } = progress;
  if (count == null) return null;
  if (!inUnit(plan)) {
    return progress.totalRial == null ? null : `${faCompact(tomanOf(progress.paidRial))} از ${faCompact(tomanOf(progress.totalRial))}`;
  }
  const type = resolveType(plan.unitId ?? '', new Map());
  return `${faHeld((plan.unitAmount ?? 0) * progress.paidCount, type.dec)} از ${installmentUnitsFa(plan, count)}`;
}

/** What is left to pay of a running installment at today's rate; null for a bill and with no rate. */
export function installmentLeftRial(progress: InstallmentProgress): number | null {
  const { count } = progress;
  if (count == null) return null;
  if (!inUnit(progress.plan)) return (progress.totalRial ?? progress.paidRial) - progress.paidRial;
  return progress.paymentRial == null ? null : progress.paymentRial * Math.max(count - progress.paidCount, 0);
}

// ─────────────────────────── interest ───────────────────────────

/** The highest yearly rate a plan takes, in basis points: ۱۰۰٪. Past that it is a typo. */
export const MAX_RATE_BP = 10_000;

/**
 * What she typed as a yearly percent, in basis points — «۲۳٫۵» is 2350, «۰» a قرض‌الحسنه. Null when
 * it is not a rate: not a number, more than two decimals, or past MAX_RATE_BP. Blank is the sheet's
 * to read as «no rate».
 */
export function rateBpOf(text: string): number | null {
  const percent = parseAmount(text);
  if (percent == null) return null;
  const bp = Math.round(percent * 100);
  return Math.abs(percent * 100 - bp) < 1e-6 && bp >= 0 && bp <= MAX_RATE_BP ? bp : null;
}

/** «۲۳٫۵٪». */
export const ratePercentFa = (rateBp: number): string => `${faHeld(rateBp / 100, 2)}٪`;

/** A month's rate from a yearly one: a twelfth, as the banks' formula takes it. */
const monthlyRateOf = (rateBp: number): number => rateBp / 120_000;

/**
 * What [k] payments of one are worth a month before the first of them at [rate] a month — the
 * annuity factor, (1 − (1 + r)^−k) ÷ r — and plain [k] with no interest.
 */
export function annuityFactor(k: number, rate: number): number {
  return rate === 0 ? k : (1 - (1 + rate) ** -k) / rate;
}

/** The loan under a plan with a rate, in payments of the plan's own size (Installments.kt InstallmentLoan). */
export interface InstallmentLoan {
  /** What she borrowed: every payment, discounted to a month before the first. */
  principal: number;
  /** Every payment together, less principal. */
  interest: number;
  /** Principal still owed once the payments made so far are in — roughly what settling now costs. */
  owed: number;
}

/** [plan]'s loan with [paid] of its [count] payments made. Null with no rate, and for a bill. */
export function installmentLoan(plan: Goal, count: number, paid: number): InstallmentLoan | null {
  if (plan.rateBp == null || isBill(plan)) return null;
  const rate = monthlyRateOf(plan.rateBp);
  const principal = annuityFactor(count, rate);
  return { principal, interest: count - principal, owed: annuityFactor(Math.max(count - paid, 0), rate) };
}

/**
 * Payment [index]'s (from 0) part that pays the loan down, in payments: (1 + r)^−k, k the payments
 * from it to the last. The rest of it is interest. Null with no rate, and for a bill.
 */
export function installmentPrincipalShare(plan: Goal, count: number, index: number): number | null {
  if (plan.rateBp == null || isBill(plan)) return null;
  return (1 + monthlyRateOf(plan.rateBp)) ** -(count - index);
}

/** [payments] at [paymentRial] each, in whole Rial, truncated. Null with no price. */
export const rialOfPayments = (paymentRial: number | null, payments: number): number | null =>
  paymentRial == null ? null : Math.floor(paymentRial * payments);

/** «اصل بدهیِ مونده: ۸٫۱ میلیون تومان». Null with no rate, for a bill, and once it is paid off. */
export function installmentOwedFa(progress: InstallmentProgress): string | null {
  const { count } = progress;
  if (count == null || progress.done) return null;
  const loan = installmentLoan(progress.plan, count, progress.paidCount);
  if (!loan) return null;
  return `اصل بدهیِ مونده: ${installmentAmountFa(progress.plan, loan.owed, rialOfPayments(progress.paymentRial, loan.owed))}`;
}

/** Under installmentOwedFa: that it is rough, and the decision it is for. */
export const INSTALLMENT_OWED_NOTE = 'تقریبی: برای تسویه‌ی زودتر حدود همین‌قدر لازمه، ولی حساب هر بانک یه کم فرق داره.';

/** «سود کل قسط‌ها با سالی ۲۴٪: ۱٫۴ میلیون تومان»; a قرض‌الحسنه says it has none. Null with no rate. */
export function installmentInterestFa(progress: InstallmentProgress): string | null {
  const { count } = progress;
  if (count == null) return null;
  const loan = installmentLoan(progress.plan, count, progress.paidCount);
  const bp = progress.plan.rateBp;
  if (!loan || bp == null) return null;
  if (bp === 0) return 'قرض‌الحسنه‌ست، سودی روش نیست.';
  return `سود کل قسط‌ها با سالی ${ratePercentFa(bp)}: ` +
    installmentAmountFa(progress.plan, loan.interest, rialOfPayments(progress.paymentRial, loan.interest));
}

/**
 * Payment [index]'s split, in the plan's own unit as its card says it: «اصل ۷۸۸٫۴ هزار، سود ۲۱۱٫۵ هزار
 * تومان», or «اصل ۱۵٫۷۶، سود ۴٫۲۳ دلار آمریکا». Null with no rate, and at zero, where every payment
 * is all principal and the row would only repeat it.
 */
export function installmentSplitFa(progress: InstallmentProgress, index: number): string | null {
  const { count, plan } = progress;
  if (count == null || plan.rateBp === 0) return null;
  const share = installmentPrincipalShare(plan, count, index);
  if (share == null) return null;
  if (inUnit(plan)) {
    const type = resolveType(plan.unitId ?? '', new Map());
    const units = plan.unitAmount ?? 0;
    return `اصل ${faHeld(units * share, type.dec)}، سود ${loanAmountFa(type, units * (1 - share))}`;
  }
  const principal = rialOfPayments(progress.paymentRial, share);
  const interest = rialOfPayments(progress.paymentRial, 1 - share);
  if (principal == null || interest == null) return null;
  return `اصل ${faCompact(tomanOf(principal))}، سود ${faCompact(tomanOf(interest))} ${moneyUnit()}`;
}

/**
 * Under the sheet's rate field, once the payment and the count are in: the loan they imply, so a
 * mistyped rate is caught before it is saved. In another unit, at today's price.
 */
export function installmentImpliedFa(paymentRial: number, count: number, rateBp: number): string {
  if (rateBp === 0) return 'قرض‌الحسنه: جمع قسط‌ها همون وامه، بدون سود.';
  const principal = annuityFactor(count, monthlyRateOf(rateBp));
  const loan = Math.floor(paymentRial * principal);
  const interest = Math.floor(paymentRial * (count - principal));
  return `یعنی وامی حدود ${faCompact(tomanOf(loan))} ${moneyUnit()}، با ${faCompact(tomanOf(interest))} ${moneyUnit()} سود.`;
}

/**
 * Soonest payment first: a plan behind has its next due in the past, so it leads without a rule of
 * its own, and a plan paid off has none and goes last. Ties keep the order they were made in.
 */
export function installmentsByDue(installments: InstallmentProgress[]): InstallmentProgress[] {
  const key = (p: InstallmentProgress) => p.nextDue ?? Number.MAX_SAFE_INTEGER;
  return [...installments].sort((a, b) => key(a) - key(b));
}

/** «۲۱ از ۲۴ قسط مونده، تا ۷ شهریور ۱۴۰۷» — what is left and when it ends. Null once paid off, and for a bill. */
export function installmentLeftFa(progress: InstallmentProgress): string | null {
  const { count } = progress;
  if (progress.done || count == null) return null;
  return `${faNumber(count - progress.paidCount)} از ${faNumber(count)} قسط مونده، ` +
    `تا ${faDate(progress.plan.endsOn ?? progress.plan.startsOn)}`;
}

/** The section's installments in one place: what leaves each month, what is left, and this month's. Bills: [billsLeftThisMonth]. */
export interface InstallmentSummary {
  /** One payment of every running plan at today's rate; one with no rate left out. Null when none has one. */
  monthlyRial: number | null;
  /** What the running plans have left between them, on the same terms. */
  leftRial: number | null;
  /** The last payment of the last plan to finish. */
  lastDue: number;
  /** Plans with a payment that falls due this Jalali month, paid off or not. */
  dueThisMonth: number;
  /** How many of those that month's payment is covered on. */
  paidThisMonth: number;
}

/** Null under two running plans: with one, every figure here is already on its card. Bills are left out. */
export function installmentSummary(installments: InstallmentProgress[], today: number): InstallmentSummary | null {
  const plans = installments.filter((p) => !isBill(p.plan));
  const running = plans.filter((p) => !p.done);
  if (running.length < 2) return null;
  let due = 0;
  let paid = 0;
  for (const p of plans) {
    const index = installmentIndexIn(p.plan, today);
    if (p.count == null || index == null || index >= p.count) continue;
    due++;
    if (p.paidCount > index) paid++;
  }
  const priced = running.filter((p) => p.paymentRial != null);
  return {
    monthlyRial: priced.length ? priced.reduce((sum, p) => sum + (p.paymentRial ?? 0), 0) : null,
    leftRial: priced.length ? priced.reduce((sum, p) => sum + (installmentLeftRial(p) ?? 0), 0) : null,
    lastDue: Math.max(...running.map((p) => p.plan.endsOn ?? p.plan.startsOn)),
    dueThisMonth: due,
    paidThisMonth: paid,
  };
}

/**
 * What her bills still want this month, between them: each one's payment for this month less what
 * her links already cover of it. Null under two bills (one bill's card already says it) and when
 * nothing is left. Months gone by unpaid are not in it; a bill behind says those on its card — nor is
 * a yearly bill in the eleven months it does not fall due.
 */
export function billsLeftThisMonth(installments: InstallmentProgress[], today: number): number | null {
  const bills = installments.filter((p) => isBill(p.plan));
  if (bills.length < 2) return null;
  let left = 0;
  for (const p of bills) {
    const index = installmentIndexIn(p.plan, today);
    if (index == null) continue;
    // A bill in another unit counts at today's rate, and one with no rate not at all.
    if (inUnit(p.plan)) left += p.paidCount > index ? 0 : p.paymentRial ?? 0;
    else left += Math.min(Math.max(p.plan.targetRial * (index + 1) - p.paidRial, 0), p.plan.targetRial);
  }
  return left > 0 ? left : null;
}

/** «این ماه هنوز ۱۲ میلیون تومان از خرج‌های ثابت مونده.» — [billsLeftThisMonth], said. */
export function billsLeftFa(rial: number): string {
  return `این ماه هنوز ${faCompact(tomanOf(rial))} ${moneyUnit()} از خرج‌های ثابت مونده.`;
}

// ─────────────────────────── paid by hand ───────────────────────────

/** The payments sheet's way to a payment no message reported. */
export const INSTALLMENT_PAY_BY_HAND_FA = 'نقدی یا از جای دیگه دادم';

/** Over it, when nothing in the ledger could be this payment. */
export const INSTALLMENT_NO_CANDIDATES_FA = 'تراکنشی پیدا نشد که بخوره. اگه نقدی یا از جای دیگه دادی، همین‌جا ثبتش کن.';

/**
 * What [INSTALLMENT_PAY_BY_HAND_FA] opens the manual sheet with (Installments.kt ManualPrefill). The row
 * it saves is an ordinary ledger row — spending in دخل و خرج once — and the same write links it to the
 * plan, a payment of it once.
 */
export interface ManualPrefill {
  /** One payment at today's rate; null leaves the amount to her, and [hint] says why. */
  rial: number | null;
  categoryId: string | null;
  note: string;
  /** Under the title: what saving does besides adding a row. */
  lede: string;
  /** Under the amount, on a plan in another unit: the rate the figure is at, or that there is none. */
  hint: string | null;
}

/**
 * [progress]'s next payment as a manual row: `paymentRial` (the one door's price), قسط و وام, the plan's
 * name as the note. A bill is not a loan, so it takes the category its newest linked payment was filed
 * under, or none for her to pick.
 */
export function installmentPayPrefill(progress: InstallmentProgress): ManualPrefill {
  const { plan } = progress;
  const type = resolveType(plan.unitId ?? '', new Map());
  return {
    rial: progress.paymentRial,
    categoryId: isBill(plan) ? progress.payments[0]?.categoryId ?? null : CAT_INSTALMENT,
    note: plan.nameFa,
    lede: `با ثبتش، پرداخت «${plan.nameFa}» حساب می‌شه.`,
    hint: !inUnit(plan) ? null
      : progress.paymentRial == null ? `نرخ ${type.fa} رو نداریم، برای همین مبلغ خالیه؛ هرچی دادی رو بنویس.`
      : `${installmentUnitsFa(plan, 1)} با نرخ امروز؛ اگه با نرخ دیگه‌ای دادی، عوضش کن.`,
  };
}

// ─────────────────────────── on home ───────────────────────────

/**
 * The plan worth home's one attention card, and which payment (from 0) it is about: one already
 * behind, the longest behind first; or else the soonest payment within [daysBefore] of today — the
 * reminder's own window, and never less than the day itself.
 */
export function pressingInstallment(
  installments: InstallmentProgress[],
  today: number,
  daysBefore: number,
): [progress: InstallmentProgress, index: number] | null {
  const late = installments.filter((p) => p.behind)
    .sort((a, b) => (a.nextDue ?? Number.MAX_SAFE_INTEGER) - (b.nextDue ?? Number.MAX_SAFE_INTEGER))[0];
  if (late) return [late, late.paidCount];
  const window = Math.max(daysBefore, 0);
  let best: [InstallmentProgress, number] | null = null;
  for (const p of installments) {
    const i = installmentUpcomingIndex(p, today);
    if (i == null || installmentDueOn(p.plan, i) - today > window) continue;
    if (!best || installmentDueOn(p.plan, i) < installmentDueOn(best[0].plan, best[1])) best = [p, i];
  }
  return best;
}

/** «سررسید قسط «گوشی» فرداست.» — the reminder's words, on home, with the linked payments as evidence. */
export function installmentInsight(progress: InstallmentProgress, index: number, today: number): Insight {
  const due = installmentDueOn(progress.plan, index);
  const monthly = installmentMonthlyFa(progress);
  const { count } = progress;
  return {
    // A bill is named on its own, «سررسید «اجاره» فرداست.», and never as a قسط.
    text: count == null ? `سررسید «${progress.plan.nameFa}» ${installmentWhenFa(due - today)}.`
      : `سررسید قسط «${progress.plan.nameFa}» ${installmentWhenFa(due - today)}.`,
    why: count == null ? `خرج ثابتی که خودت ساختی: ${monthly}، ${faDate(due)}.`
      : `قسطی که خودت ساختی: ${monthly}، قسط ${faOrdinal(index + 1)} از ${faNumber(count)}، ${faDate(due)}.`,
    refs: progress.payments.map((e) => e.txn.ref),
    tone: 'ATTENTION',
  };
}

// ─────────────────────────── the reminder ───────────────────────────

/** How many days before a due date the reminder comes — `-1` for never. On by default, a day ahead. */
export const INSTALLMENT_REMINDER_DAYS = [-1, 0, 1, 3];
export const INSTALLMENT_REMINDER_DEFAULT = 1;

/** The Tehran hours a reminder may be shown in: never at whatever hour a sweep lands past midnight. */
const REMIND_FROM = 9;
const REMIND_TO = 21;

/** Whether [now] falls inside those hours in Tehran — shared with the cheque reminder. */
export function remindAwake(now: number): boolean {
  const hour = Math.trunc(((((now + TEHRAN_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS) / 3_600_000);
  return hour >= REMIND_FROM && hour <= REMIND_TO;
}

/**
 * The next payment she has not covered that falls due today or later. Not [nextDue]: a plan she
 * pays but never links would be reminded once, of a date already gone, and then never again.
 */
export function installmentUpcoming(progress: InstallmentProgress, today: number): number | null {
  const i = installmentUpcomingIndex(progress, today);
  return i == null ? null : installmentDueOn(progress.plan, i);
}

/** Which payment (from 0) [installmentUpcoming] is: a bill always has one, a plan until its last. */
export function installmentUpcomingIndex(progress: InstallmentProgress, today: number): number | null {
  const last = progress.count ?? Infinity;
  let i = progress.paidCount;
  // Ends for a bill too: the due days only move forward, a cycle a step.
  while (i < last && installmentDueOn(progress.plan, i) < today) i++;
  return i < last ? i : null;
}

/**
 * Which plans are worth a reminder now, and what to remember having said: plan id → the due day
 * last reminded of. The mark is the date, so next month is a new reminder with nothing to reset.
 */
export interface InstallmentNews { due: Array<[progress: InstallmentProgress, due: number]>; marks: Record<string, number> }

export function installmentNews(
  installments: InstallmentProgress[],
  daysBefore: number,
  said: Readonly<Record<string, number>>,
  now: number,
): InstallmentNews {
  const today = tehranDay(now);
  const awake = remindAwake(now);
  const due: Array<[InstallmentProgress, number]> = [];
  const marks: Record<string, number> = {};
  for (const progress of installments) {
    const id = progress.plan.id;
    const next = installmentUpcoming(progress, today);
    if (next != null && daysBefore >= 0 && awake && next - today <= daysBefore && said[id] !== next) {
      due.push([progress, next]);
      marks[id] = next;
    } else if (said[id] != null) {
      marks[id] = said[id];
    }
  }
  return { due, marks };
}

/** When a due day is, from today: «گذشته», «امروزه», «فرداست», «۳ روز دیگه‌ست». */
export function installmentWhenFa(days: number): string {
  if (days < 0) return 'گذشته';
  if (days === 0) return 'امروزه';
  if (days === 1) return 'فرداست';
  if (days === 2) return 'پس‌فرداست';
  return `${faNumber(days)} روز دیگه‌ست`;
}

/** «گوشی: سررسید قسط فرداست»; a bill, «اجاره: سررسیدش فرداست». */
export function installmentReminderTitle(plan: Goal, due: number, today: number): string {
  return `${plan.nameFa}: ${isBill(plan) ? 'سررسیدش' : 'سررسید قسط'} ${installmentWhenFa(due - today)}`;
}

/** How much, and on which date — what she needs in the banking app. A plan in dollars says both. */
export function installmentReminderBody(progress: InstallmentProgress, due: number): string {
  return `${installmentAmountFa(progress.plan, 1, progress.paymentRial)} • ${faDate(due)}`;
}

/** The setting's answer, on the تنظیمات row and in its sheet. */
export function installmentReminderFa(days: number): string {
  if (days < 0) return 'خاموش';
  if (days === 0) return 'همون روز';
  return `${faNumber(days)} روز قبل`;
}

// ─────────────────────────── the plan card's words (BudgetUi.kt) ───────────────────────────

/**
 * The card's one line, and whether it is said out loud. Behind is a figure and a fact, and only
 * once a due day has passed: on the day itself she can still pay it. A bill says this month's,
 * paid or not, and the date that matters next — there is no «قسط سوم» of a rent. One that is not
 * monthly has no «this month» most months, so it says only its next date.
 */
export function installmentNoteFa(progress: InstallmentProgress, today: number = tehranToday()): [text: string, loud: boolean] | null {
  if (isBill(progress.plan)) {
    const index = installmentIndexIn(progress.plan, today);
    const next = progress.nextDue ?? progress.plan.startsOn;
    if (cycleOf(progress.plan) !== 'MONTH') {
      if (progress.behind) {
        return [`${installmentAmountFa(progress.plan, progress.overdueCount, progress.overdueRial)} از سررسیدهای گذشته هنوز پرداخت نشده.`, true];
      }
      if (next === today) return ['سررسیدش امروزه.', false];
      return [`${progress.paidCount === 0 ? 'اولین سررسید' : 'سررسید بعدی'}: ${faDate(next)}`, false];
    }
    if (progress.behind) {
      return [`${installmentAmountFa(progress.plan, progress.overdueCount, progress.overdueRial)} از ماه‌هایی که سررسیدشون گذشته، ` +
        'هنوز پرداخت نشده.', true];
    }
    if (index == null) return [`اولین سررسید: ${faDate(progress.plan.startsOn)}`, false];
    if (progress.paidCount > index) return [`این ماه پرداخت شده، بعدی ${faDate(next)}.`, false];
    if (next === today) return ['سررسید این ماه امروزه.', false];
    return [`این ماه هنوز پرداخت نشده، سررسید ${faDate(next)}.`, false];
  }
  if (progress.done) return ['همه‌ی قسط‌ها پرداخت شد.', true];
  if (progress.behind) {
    return [`${installmentAmountFa(progress.plan, progress.overdueCount, progress.overdueRial)} از قسط‌هایی که سررسیدشون گذشته، ` +
      'هنوز پرداخت نشده.', true];
  }
  const next = faOrdinal(progress.paidCount + 1);
  if (progress.nextDue === today) return [`سررسید قسط ${next} امروزه.`, false];
  if (progress.nextDue != null) return [`قسط ${next}: ${faDate(progress.nextDue)}`, false];
  return null;
}

/** «ماهی ۴٫۵ میلیون تومان • ۳ از ۲۴ قسط» — a plan in one line; a bill, its day: «… • پنجم هر ماه», or its next date when not monthly. */
export function installmentLineFa(plan: InstallmentProgress): string {
  return `${installmentMonthlyFa(plan)} • ` +
    (plan.count == null ? (cycleOf(plan.plan) === 'MONTH' ? `${faOrdinal(jalaliOf(plan.plan.startsOn).day)} هر ماه`
      : `سررسید ${faDate(plan.nextDue ?? plan.plan.startsOn)}`)
      : `${faNumber(plan.paidCount)} از ${faNumber(plan.count)} قسط`);
}

/** The lock screen's word for one plan's reminder (Notify.kt installmentPublicTitle). */
export function installmentPublicTitle(plan: Goal): string {
  return isBill(plan) ? 'یادآوری خرج ثابت' : 'یادآوری قسط';
}
