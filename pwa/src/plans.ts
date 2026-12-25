/**
 * The «آینده» tab's actions — AppVm.kt's addBudget … answerWorthIt and setReportExcluded —
 * written through state.ts, plus [plansOf] (the goals/budgets/installments part of ledgerView)
 * and the browser notifier ([announce], Notify.kt's announceBudgets/announceInstallments/announceQuiet).
 *
 * The phone republishes the ledger after every write; here every screen re-derives on the state
 * version, so a write is the whole of it. Family sync is the sync module's to trigger.
 */
import {
  BUDGET_TOTAL_FA, BudgetLevel, budgetAlertBody, budgetAlertTitle, budgetConflicts, budgetNews, budgetsOf, ownerNameOf,
} from './budget';
import type { BudgetMark, BudgetPeriod, BudgetProgress } from './budget';
import { chequeNews, chequeReminderBody, chequeReminderTitle, chequeWarningFa, newCheque, isCheque, openCheques } from './cheques';
import { currentEffective, rateSeries } from './data';
import { ledger, mineId } from './derived';
import { faNumber } from './format';
import { GoalKind, GoalPeriod, goalProgress, inUnit, keptTargetRial, worthItAnswers } from './goals';
import type { GoalProgress } from './goals';
import {
  editedInstallment, encodeInstallmentLink, installmentLinks, installmentNews, installmentProgress, installmentPublicTitle,
  installmentReminderBody, installmentReminderTitle, installmentsByDue, isBill, newInstallment,
} from './installments';
import type { BillCycle, InstallmentProgress } from './installments';
import { jalaliMonthStart, jalaliOf, tehranDay, tehranDayStart } from './jalali';
import type { Category, Decision, Goal, LedgerEntry, Prefs } from './model';
import { addManualTxn } from './ledger';
import { lastSpendAt, quietBody, quietDays, quietTitle, quipToneOf, takeQuip, usdRiseFa, withQuip } from './quips';
import { DecisionKind, PASS_THROUGH_CATEGORIES } from './rules';
import { batch, pref, put, row, rows, setPref } from './state';
import { dailySummaryLines, dailySummaryTitle, summaryDue } from './summary';
import { uuid7 } from './sync';

// ─────────────────────────── what the tab reads ───────────────────────────

export interface Plans {
  /** Savings goals, in the order she added them. */
  goals: GoalProgress[];
  /** Caps, the total first and then the closest to trouble. */
  budgets: BudgetProgress[];
  /** Installment plans, in the order she added them. */
  installments: InstallmentProgress[];
  /** The cheques she wrote and that have not passed, soonest first: what she owes (cheques.ts). */
  cheques: Goal[];
  /** The ones she was given, not yet passed. Apart from [cheques], so no sum of what she owes can hold one. */
  receivedCheques: Goal[];
  /** Both kinds, once she said «پاس شد» on — only the dues calendar reads them, for the months they fell due in. */
  passedCheques: Goal[];
  /** ref → her «ارزش داشت؟» answer. */
  worthIt: Map<string, string>;
}

export interface PlansInput {
  /** Every goal row, tombstones included — they are dropped here. */
  goals: Goal[];
  decisions: Decision[];
  /** The whole ledger: what she saved and paid off is money that exists wherever she starts reading. */
  entries: LedgerEntry[];
  /** From `ledgerStartsOn` on — what budgets read. Defaults to [entries]. */
  kept?: LedgerEntry[];
  today: number;
  /** Live category names by id. */
  names?: ReadonlyMap<string, string>;
  mineId?: string;
  /** Member names by id (live members only). */
  members?: ReadonlyMap<string, string>;
  /** `reportExcluded` as a set. */
  excluded?: ReadonlySet<string>;
  /** Toman per unit (`currentEffective`), pricing a plan, goal or cap stated in dollars or gold. Empty: unpriced. */
  rates?: Readonly<Record<string, number>>;
  /**
   * The dollar's rate by day and every other recorded asset's (`rateHistory`, `assetRates`), so a
   * savings goal in a unit counts each day at its own rate. Empty: every day at today's, said so.
   */
  rateHistory?: Readonly<Record<string, number>>;
  assetRates?: Readonly<Record<string, Record<string, number>>>;
}

/** One read of the goal table, split by shape — ledgerView's goals, budgets and installments. */
export function plansOf({
  goals, decisions, entries, kept = entries, today, names = new Map(), mineId = '', members = new Map(),
  excluded = new Set(PASS_THROUGH_CATEGORIES.keys()), rates = {}, rateHistory = {}, assetRates = {},
}: PlansInput): Plans {
  const active = goals.filter((g) => !g.deleted).sort((a, b) => a.createdAt - b.createdAt);
  const links = installmentLinks(decisions, active);
  return {
    // SAVE by name, not «everything but a cap»: an installment is a row of this table too.
    goals: active.filter((g) => g.kind === GoalKind.SAVE)
      .map((g) => goalProgress(g, entries, today, {
        mineId, ownerName: ownerNameOf(g, mineId, members), rates,
        dayRates: inUnit(g) ? rateSeries(g.unitId!, { ...assetRates }, { ...rateHistory }, rates[g.unitId!], today) : {},
      })),
    budgets: budgetsOf(active, kept, today, { names, mineId, members, excluded, rates }),
    installments: installmentsByDue(active.filter((g) => g.kind === GoalKind.INSTALLMENT)
      .map((g) => installmentProgress(g, links, entries, today, mineId, rates))),
    cheques: openCheques(active),
    receivedCheques: openCheques(active, GoalKind.CHEQUE_IN),
    passedCheques: active.filter((g) => isCheque(g) && g.endsOn != null),
    worthIt: worthItAnswers(decisions),
  };
}

/** Everything [plansOf] reads off the store besides the goals and the ledger. */
function stored(now: number): Omit<PlansInput, 'goals' | 'entries' | 'kept'> {
  return {
    decisions: rows('decisions'),
    today: tehranDay(now),
    names: new Map(rows('categories').map((c) => [c.id, c.nameFa])),
    mineId: mineId(),
    members: new Map(rows('familyMembers').filter((m) => !m.deleted).map((m) => [m.id, m.name])),
    excluded: new Set(pref('reportExcluded')),
    // Read with the rest, so a rate that lands re-prices a plan, goal or cap in dollars on the next render.
    rates: currentEffective(),
    rateHistory: pref('rateHistory'),
    assetRates: pref('assetRates'),
  };
}

/** [plansOf] over the store, for the «آینده» tab. */
export function readPlans(entries: LedgerEntry[], kept: LedgerEntry[] = entries, now = Date.now()): Plans {
  return plansOf({ ...stored(now), goals: rows('goals'), entries, kept });
}

const activeGoals = (): Goal[] => rows('goals').filter((g) => !g.deleted);
const liveGoal = (id: string): Goal | null => {
  const goal = row('goals', id);
  return goal && !goal.deleted ? goal : null;
};
/** Only ever shared on a device with somebody to share with. */
const sharedIf = (shared: boolean): boolean => shared && mineId().trim() !== '';
/** A row's unit fields: none at all in Toman, which is how every row before units reads. */
const unitOf = (unitId: string, unitAmount: number): Pick<Goal, 'unitId' | 'unitAmount'> =>
  unitId.trim() !== '' ? { unitId: unitId.trim(), unitAmount } : {};
/** [goal] with its unit taken off, so an edit back to Toman leaves no stale one behind. */
const withoutUnit = ({ unitId: _u, unitAmount: _a, ...rest }: Goal): Goal => rest;

// ─────────────────────────── budgets ───────────────────────────

/**
 * A cap on one category — or, with [category] null, on everything («سقف کل خرج») — per week,
 * month or فصل. `startsOn` is the day she set it (the window is still the whole period; the card
 * says so), and `nameFa` snapshots the category's name so the row stays readable once archived.
 */
export function addBudget(
  category: Category | null, period: BudgetPeriod, capRial: number, shared: boolean,
  /** Blank for Toman; else the unit [unitAmount] is in, and [capRial] its price today. */
  unitId = '', unitAmount = 0,
): void {
  const now = Date.now();
  put('goals', {
    id: uuid7(now),
    nameFa: category ? category.nameFa.slice(0, 40) : BUDGET_TOTAL_FA,
    targetRial: capRial,
    ...unitOf(unitId, unitAmount),
    kind: GoalKind.CAP,
    categoryId: category?.id ?? null,
    period: period.id,
    startsOn: tehranDay(now),
    endsOn: null,
    createdAt: now,
    updatedAt: now,
    deleted: false,
    shared: sharedIf(shared),
    ownerMemberId: mineId(),
    editedByMemberId: mineId(),
  });
}

/**
 * Changes the ceiling, rhythm or scope of a cap; the category stays. Saved untouched is a no-op.
 * What was said about the old cap is forgotten: 80% of a figure she chose five minutes ago is news.
 */
export function editBudget(id: string, period: BudgetPeriod, capRial: number, shared: boolean, unitId = '', unitAmount = 0): void {
  const goal = liveGoal(id);
  if (!goal) return;
  const next = sharedIf(shared);
  const unit = unitOf(unitId, unitAmount);
  // Kept as it was when the unit and its amount are: a dollar that moved since is not an edit.
  const cap = keptTargetRial(goal, capRial, unit.unitId ?? '', unit.unitAmount ?? 0);
  if (goal.targetRial === cap && goal.period === period.id && goal.shared === next &&
    (goal.unitId ?? '') === (unit.unitId ?? '') && (goal.unitAmount ?? 0) === (unit.unitAmount ?? 0)) return;
  batch(() => {
    put('goals', { ...withoutUnit(goal), ...unit, targetRial: cap, period: period.id, updatedAt: Date.now(), shared: next, editedByMemberId: mineId() });
    setBudgetMarks(budgetMarks().filter((m) => m.goalId !== id));
  });
  void closeNote(budgetTag(id));
}

/**
 * Keeps [id] and tombstones every budget it collides with (same category, period and scope) —
 * stamped past all of them so the choice wins on every device.
 */
export function keepBudget(id: string, now = Date.now()): void {
  const budget = liveGoal(id);
  if (!budget) return;
  const conflicts = budgetConflicts(activeGoals(), budget);
  if (!conflicts.length) return;
  const stamp = Math.max(now, Math.max(...[...conflicts, budget].map((g) => g.updatedAt)) + 1);
  batch(() => {
    put('goals', { ...budget, updatedAt: stamp, editedByMemberId: mineId() });
    for (const c of conflicts) put('goals', { ...c, deleted: true, updatedAt: stamp, editedByMemberId: mineId() });
  });
  for (const c of conflicts) void closeNote(budgetTag(c.id));
}

// ─────────────────────────── savings goals ───────────────────────────

/**
 * A savings goal. `startsOn` is the first of this Jalali month, deliberately: what she already
 * kept this month counts, and the card states the date it counts from. [endsOn] is the deadline
 * the sheet showed her, null for none.
 */
export function addGoal(
  name: string, targetRial: number, endsOn: number | null, shared: boolean,
  /** Blank for Toman; else the unit [unitAmount] is in, and [targetRial] its price today. */
  unitId = '', unitAmount = 0,
): void {
  const now = Date.now();
  const today = tehranDay(now);
  put('goals', {
    id: uuid7(now),
    nameFa: name.slice(0, 40),
    targetRial,
    ...unitOf(unitId, unitAmount),
    kind: GoalKind.SAVE,
    categoryId: null,
    period: GoalPeriod.ONCE,
    startsOn: jalaliMonthStart(today),
    endsOn,
    createdAt: now,
    updatedAt: now,
    deleted: false,
    shared: sharedIf(shared),
    ownerMemberId: mineId(),
    editedByMemberId: mineId(),
  });
}

/**
 * Renames, resizes or re-deadlines a goal without moving the day it counts from. [endsOn] is the
 * deadline the sheet showed her, null for none; a length she picked was measured from today.
 */
export function editGoal(
  id: string, name: string, targetRial: number, endsOn: number | null, shared: boolean, unitId = '', unitAmount = 0,
): void {
  const goal = liveGoal(id);
  if (!goal) return;
  const now = Date.now();
  const unit = unitOf(unitId, unitAmount);
  const next = {
    ...withoutUnit(goal),
    ...unit,
    nameFa: name.slice(0, 40),
    // keptTargetRial: a goal in dollars re-saved as it was is not an edit.
    targetRial: keptTargetRial(goal, targetRial, unit.unitId ?? '', unit.unitAmount ?? 0),
    endsOn,
    shared: sharedIf(shared),
  };
  if (next.nameFa === goal.nameFa && next.targetRial === goal.targetRial && next.endsOn === goal.endsOn &&
    next.shared === goal.shared && (next.unitId ?? '') === (goal.unitId ?? '') && (next.unitAmount ?? 0) === (goal.unitAmount ?? 0)) return;
  put('goals', { ...next, updatedAt: now, editedByMemberId: mineId() });
}

/** Deletes any shape — one table, one tombstone, stamped with who did it for the sync. */
export function deleteGoal(id: string): void {
  const goal = row('goals', id);
  if (goal) put('goals', { ...goal, deleted: true, updatedAt: Date.now(), editedByMemberId: mineId() });
  // A warning about a budget she has deleted is the app talking about nothing.
  void closeNote(budgetTag(id));
}

// ─────────────────────────── installments ───────────────────────────

/** A plan she pays monthly; [count] is what is left, from the next [dayOfMonth], or NO_END for a bill. Private. */
export function addInstallment(
  name: string, paymentRial: number, count: number, dayOfMonth: number,
  /** Blank for Toman; else the unit [unitAmount] is in, [paymentRial] its price today. */
  unitId = '', unitAmount = 0,
  /** The yearly rate in basis points; null for none. */
  rateBp: number | null = null,
  /** How often a bill falls due, and the first date she typed for one that is not monthly. */
  cycle: BillCycle = 'MONTH', firstDue: number | null = null,
): void {
  const now = Date.now();
  const plan = newInstallment(uuid7(now), name, paymentRial, count, dayOfMonth, now, mineId(), firstDue, unitId, unitAmount, rateBp, cycle);
  if (plan) put('goals', plan);
}

/**
 * Plan [id] with her edited answers, in place (AppVm.kt editInstallment, installments.ts editedInstallment):
 * the same row, so every payment linked to it stays linked. The links are counted here, off the
 * table, so a count below them is refused even if the sheet read an older copy. Private.
 */
export function editInstallment(
  id: string, name: string, paymentRial: number, count: number, dayOfMonth: number,
  unitId: string, unitAmount: number, rateBp: number | null, cycle?: BillCycle, firstDue: number | null = null,
): void {
  const plan = liveGoal(id);
  if (!plan || plan.kind !== GoalKind.INSTALLMENT) return;
  const linked = installmentLinks(rows('decisions'), [plan]).size;
  const next = editedInstallment(plan, linked, name, paymentRial, count, dayOfMonth, Date.now(), mineId(), unitId, unitAmount, rateBp,
    cycle, firstDue);
  if (next) put('goals', next);
}

/** Says this transaction paid plan [planId], or with null that it paid none. */
export function setInstallmentPayment(entry: LedgerEntry, planId: string | null): void {
  writeInstallmentLink(entry, planId);
}

// ─────────────────────────── cheques ───────────────────────────

/**
 * A cheque she has written or was given, or with [id] one she is correcting (AppVm.kt saveCheque).
 * Private like a plan. A moved date is a new date to remind her of: the mark is the date.
 */
export function saveCheque(id: string | null, name: string, amountRial: number, due: number, bank: string, received = false): void {
  const now = Date.now();
  const made = newCheque(id ?? uuid7(now), name, amountRial, due, bank, now, mineId(), received);
  const old = id != null ? liveGoal(id) : null;
  // A passed cheque corrected from the dues calendar stays passed.
  if (made) put('goals', old ? { ...made, createdAt: old.createdAt, endsOn: old.endsOn } : made);
}

/** «پاس شد», or with [passed] false the undo of it: the day she said so goes on the row. */
export function setChequePassed(id: string, passed: boolean): void {
  const cheque = liveGoal(id);
  const now = Date.now();
  if (cheque) put('goals', { ...cheque, endsOn: passed ? tehranDay(now) : null, updatedAt: now });
}

/**
 * A plan made from the payment she just filed, that payment linked as its first installment —
 * one write, so the plan never shows without the payment that prompted it.
 */
export function addInstallmentFrom(entry: LedgerEntry, name: string, paymentRial: number, count: number, rateBp: number | null = null,
  cycle: BillCycle = 'MONTH'): void {
  const now = Date.now();
  const plan = newInstallment(uuid7(now), name, paymentRial, count, jalaliOf(entry.txn.day).day, now, mineId(), entry.txn.day, '', 0, rateBp, cycle);
  if (!plan) return;
  batch(() => {
    put('goals', plan);
    writeInstallmentLink(entry, plan.id);
  });
}

/**
 * The link itself, false when there was nothing to change. One decision per transaction, so
 * linking a row to a second plan moves it rather than counting it twice.
 */
export function writeInstallmentLink(entry: LedgerEntry, planId: string | null): boolean {
  return linkRef(entry.txn.ref, entry.txn.amountRial, planId);
}

function linkRef(ref: string, amount: number | null, planId: string | null): boolean {
  const value = planId != null && amount != null ? encodeInstallmentLink({ planId, rial: amount }) : null;
  const id = `installment:${ref}`;
  const previous = row('decisions', id);
  if (value == null && (!previous || previous.deleted)) return false;
  if (previous && !previous.deleted && previous.value === value) return false;
  const now = Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1);
  put('decisions', {
    id,
    ref,
    kind: DecisionKind.INSTALLMENT,
    value,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    deleted: value == null,
    memberId: '',
    familyRef: '',
  });
  return true;
}

/**
 * A payment of [planId] she typed in by hand (AppVm.kt putManualTxn): an ordinary manual row — spending
 * once in دخل و خرج — and its link to the plan, as a tick on the plan's sheet makes it, in one write.
 * Only money out pays a plan, so a row coming in is never linked.
 */
export function payInstallmentByHand(
  planId: string, signedRial: number, categoryId: string | null, merchant: string, note: string, at: number, accountId: string | null,
): void {
  batch(() => {
    const ref = addManualTxn(signedRial, categoryId, merchant, note, at, accountId);
    if (ref && signedRial < 0) linkRef(ref, -signedRial, planId);
  });
}

// ─────────────────────────── «ارزش داشت؟» ───────────────────────────

/** Her verdict on one purchase (a WorthIt value). No rule follows from it — an opinion, not a pattern. */
export function answerWorthIt(entry: LedgerEntry, answer: string): void {
  const now = Date.now();
  put('decisions', {
    id: `worth_it:${entry.txn.ref}`,
    ref: entry.txn.ref,
    kind: DecisionKind.WORTH_IT,
    value: answer,
    createdAt: now,
    updatedAt: now,
    deleted: false,
    memberId: '',
    familyRef: '',
  });
}

// ─────────────────────────── what the report leaves out ───────────────────────────

/**
 * The household half of `reportExcluded`: the set as the sync carries it, when it last moved and
 * by whom — the LWW state an arriving `exclusion:report` record is judged against (Sync.kt
 * ReportExclusionsState). `reportExcluded` stays the copy every screen reads; whoever writes one
 * writes both. `updatedAt === 0` is a set nobody here touched and never leaves the device.
 *
 * Kept as a pref of its own under [REPORT_EXCLUSIONS_PREF] until Prefs declares it.
 */
export interface ReportExclusionsState { ids: string[]; updatedAt: number; editedByMemberId: string }
export const REPORT_EXCLUSIONS_PREF = 'reportExclusions';

type LoosePrefs = { pref(key: string): unknown; setPref(key: string, value: unknown): void };
const loose = { pref, setPref } as unknown as LoosePrefs;

export function readReportExclusions(): ReportExclusionsState | null {
  return (loose.pref(REPORT_EXCLUSIONS_PREF) as ReportExclusionsState | undefined) ?? null;
}
export function writeReportExclusions(state: ReportExclusionsState): void {
  loose.setPref(REPORT_EXCLUSIONS_PREF, state);
}

/**
 * Category ids in the one shape both sides store and send: control characters out, each held to
 * 80, blanks and duplicates out, sorted (two devices holding one set must build one byte string)
 * and capped at 400 so the payload cannot outgrow the server's body cap.
 */
export function safeExcludedCategoryIds(ids: Iterable<string>): string[] {
  // Truncate before trimming, so the function is idempotent.
  const clean = [...ids].map((id) => id.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 80).trim()).filter((id) => id !== '');
  return [...new Set(clean)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).slice(0, 400);
}

/**
 * Which categories دخل و خرج leaves out — a way the household reads the report together, so the
 * edit is stamped for the sync (last write wins) as well as written for the screens. «کل خرج»
 * reads this set too, and moves with it.
 */
export function setReportExcluded(ids: Iterable<string>, now = Date.now()): void {
  const list = [...ids];
  const previous = readReportExclusions();
  batch(() => {
    setPref('reportExcluded', list);
    writeReportExclusions({
      ids: safeExcludedCategoryIds(list),
      updatedAt: Math.max(now, (previous?.updatedAt ?? 0) + 1),
      editedByMemberId: mineId(),
    });
  });
}

// ─────────────────────────── notifications ───────────────────────────
//
// No push server: this runs while the app is open, after the ledger moves. The words are
// budget.ts's and installments.ts's, so what the tests assert is what lands on the screen.

const budgetTag = (goalId: string): string => `budget:${goalId}`;
const installmentTag = (planId: string): string => `installment:${planId}`;
const chequeTag = (id: string): string => `cheque:${id}`;
/** Both notes open «آینده», where the cards are. The worker's click handler reads `tab`. */
const OPEN_BUDGET = { tab: 'BUDGET' };
/** The quiet note: one at most, opening دفتر, where a missing spend would be. */
const QUIET_TAG = 'quiet';
const OPEN_LEDGER = { tab: 'LEDGER' };
/** The daily summary: one at most, today's replacing yesterday's (summary.ts). */
const SUMMARY_TAG = 'summary';

/**
 * The line over a budget note (Notify.kt budgetQuip). A total has no category to be kept for and
 * none to name — «کل خرج؟ جدی؟ دوباره؟» reads as a category — so it hears only the general lines.
 */
const budgetQuip = (budget: BudgetProgress): string | null => takeQuip(
  budget.over ? 'budget_over' : 'budget_near', budget.goal.categoryId, budget.total ? {} : { cat: budget.categoryFa },
);

// Prefs types `level` as a string; the phone's BudgetMark holds the Int level, as here.
const budgetMarks = (): BudgetMark[] => pref('budgetMarks') as unknown as BudgetMark[];
const setBudgetMarks = (marks: BudgetMark[]): void => setPref('budgetMarks', marks as unknown as Prefs['budgetMarks']);

const canNotify = (): boolean => typeof Notification !== 'undefined' && Notification.permission === 'granted';

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  // `ready` never settles on a page with no worker (a dev server), so ask first.
  if (!(await navigator.serviceWorker.getRegistration())) return null;
  return navigator.serviceWorker.ready;
}

/**
 * لفظ روی قفل‌صفحه — each note's public face, the phone's words (Notify.kt budgetPublicTitle and
 * the rest): the kind of news and nothing else, no figure, no category, no plan name.
 */
const BUDGET_PUBLIC_TITLE = 'خبری از بودجه';
const CHEQUE_PUBLIC_TITLE = 'یادآوری چک';
const QUIET_PUBLIC_TITLE = 'احوال‌پرسی';
const SUMMARY_PUBLIC_TITLE = 'خلاصهٔ روزانه';
const PUBLIC_BODY = 'جزئیات توی برنامه';

async function showNote(title: string, body: string, publicTitle: string, tag: string, data: Record<string, unknown>): Promise<void> {
  if (!canNotify()) return;
  // With the app lock on, the public face is the note itself: a browser has no lock-screen
  // visibility to set, the way the phone keeps its note off the lock screen (Notify.kt
  // withLockFace), and a figure she locked inside the app must not sit readable there. With it
  // off, the full words.
  const locked = pref('lockEnabled');
  try {
    const reg = await registration();
    // A tag replaces what was said last under it, as the phone's tag-plus-id does.
    await reg?.showNotification(locked ? publicTitle : title, {
      body: locked ? PUBLIC_BODY : body, tag, data, dir: 'rtl', lang: 'fa', icon: '/icon-192.png',
    });
  } catch (error) {
    // A note that cannot be shown must not take down the ledger that computed it.
    console.warn('notify failed', error);
  }
}

async function closeNote(tag: string, stale: (data: unknown) => boolean = () => true): Promise<void> {
  try {
    const reg = await registration();
    for (const note of (await reg?.getNotifications({ tag })) ?? []) if (stale(note.data)) note.close();
  } catch (error) {
    console.warn('notify cancel failed', error);
  }
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Work out what is worth saying, say it, and write down what was said — idempotent, so it can run
 * after every ledger change. [entries] are the whole ledger (what installments read), [kept] the
 * ledger from `ledgerStartsOn` on (what the caps read, as their cards do); [goals] every goal row.
 * With the whole ledger alone, a moved start left the note at «۸۳٪» over a card saying «۶۰٪».
 *
 * Marks are read and written before anything awaits, so two overlapping calls cannot both announce
 * one crossing; and written only when they changed, because a pref write re-renders every screen
 * and a caller subscribed to the store would otherwise loop.
 */
export async function announce(entries: LedgerEntry[], kept: LedgerEntry[], goals: Goal[], now = Date.now()): Promise<void> {
  const plans = plansOf({ ...stored(now), goals, entries, kept });
  const pending: Array<Promise<void>> = [];
  // With the daily summary on, payments and crossings wait for it (summary.ts).
  const summary = pref('dailySummary') >= 0;

  // Budgets: marked whether or not the device can show a note (Notify.kt announceBudgets) — by
  // the summary instead while it is on.
  if (!summary) {
    const news = budgetNews(plans.budgets, budgetMarks());
    if (!same(news.marks, budgetMarks())) setBudgetMarks(news.marks);
    for (const budget of news.alerts) {
      pending.push(showNote(budgetAlertTitle(budget), withQuip(budgetQuip(budget), budgetAlertBody(budget)), BUDGET_PUBLIC_TITLE, budgetTag(budget.goal.id), OPEN_BUDGET));
    }
  }
  // Back under the first threshold — a new window, a refiled receipt — has no note to keep standing.
  for (const budget of plans.budgets) if (budget.level < BudgetLevel.NEAR) pending.push(closeNote(budgetTag(budget.goal.id)));

  // Installments: nothing is marked while nothing can be shown — a reminder marked as said and
  // never seen is a payment she was not told of.
  const today = tehranDay(now);
  for (const plan of plans.installments) {
    // Gone when its day is: a «فرداست» still standing the day after is wrong.
    pending.push(closeNote(installmentTag(plan.plan.id), (data) => ((data as { due?: number } | null)?.due ?? today) < today));
  }
  const open = [...plans.cheques, ...plans.receivedCheques];
  for (const cheque of open) {
    pending.push(closeNote(chequeTag(cheque.id), (data) => ((data as { due?: number } | null)?.due ?? today) < today));
  }
  const days = pref('installmentReminder');
  if (days >= 0 && (plans.installments.length || open.length) && canNotify()) {
    const said = pref('installmentMarks');
    const reminders = installmentNews(plans.installments, days, said, now);
    // One map for both, as on the phone: each news keeps only its own ids.
    const cheques = chequeNews(open, days, said, now);
    // Read only when there is something to say: the ledger is the one figure the warning needs.
    const accounts = cheques.due.length ? ledger().bankAccounts : [];
    // With the summary on, only a cheque its account cannot cover speaks on its own, and only it
    // is marked (Notify.kt announceInstallments).
    const bounces = summary ? cheques.due.filter((c) => chequeWarningFa(c, open, accounts, today, days) != null) : cheques.due;
    const marks = summary ? { ...said, ...Object.fromEntries(bounces.map((c) => [c.id, c.startsOn])) } : { ...reminders.marks, ...cheques.marks };
    if (!same(marks, said)) setPref('installmentMarks', marks);
    for (const cheque of bounces) {
      pending.push(showNote(
        chequeReminderTitle(cheque, today),
        chequeReminderBody(cheque, open, accounts, today, days),
        CHEQUE_PUBLIC_TITLE,
        chequeTag(cheque.id),
        { ...OPEN_BUDGET, due: cheque.startsOn },
      ));
    }
    for (const [progress, due] of summary ? [] : reminders.due) {
      pending.push(showNote(
        installmentReminderTitle(progress.plan, due, today),
        // No line on a bill (Notify.kt announceInstallments): the moment's jokes are about a debt ending.
        withQuip(isBill(progress.plan) ? null : takeQuip('installment', null, { plan: progress.plan.nameFa }),
          installmentReminderBody(progress, due)),
        installmentPublicTitle(progress.plan),
        installmentTag(progress.plan.id),
        { ...OPEN_BUDGET, due },
      ));
    }
  }

  // The summary (Notify.kt announceSummary): the phone's comes at her hour; a browser cannot wake
  // itself, so here it is the first time the app is open at or after it, once a day. Marked only
  // when it can be shown; a day with nothing on it still counts as said. Gone once its day is.
  pending.push(closeNote(SUMMARY_TAG, (data) => ((data as { due?: number } | null)?.due ?? today) < today));
  const hour = pref('dailySummary');
  if (summary && pref('summaryDay') !== today && now - tehranDayStart(today) >= hour * 3_600_000 && canNotify()) {
    const news = budgetNews(plans.budgets, budgetMarks());
    batch(() => {
      if (!same(news.marks, budgetMarks())) setBudgetMarks(news.marks);
      setPref('summaryDay', today);
    });
    const lines = dailySummaryLines(plans.installments, open, news.alerts, ledger().bankAccounts, days, today);
    if (lines.length) {
      // The voice of whatever has one: a debt's payment, else a budget. None for a bill or a cheque.
      const plan = plans.installments.find((p) => !isBill(p.plan) && summaryDue(p, days, today) != null);
      const quip = plan ? takeQuip('installment', null, { plan: plan.plan.nameFa }) : news.alerts.length ? budgetQuip(news.alerts[0]) : null;
      // No inbox style in a browser: the lines are the body, one to a line, under her line.
      pending.push(showNote(dailySummaryTitle(lines.length), withQuip(quip, lines.join('\n')), SUMMARY_PUBLIC_TITLE, SUMMARY_TAG, { ...OPEN_BUDGET, due: today }));
    }
  }

  // Quiet (Notify.kt announceQuiet): only once she picked a voice, once a spell, and marked only
  // when it can be shown. A spend since the note was posted answers it, so it comes down.
  if (quipToneOf(pref('quipTone')) !== 'PLAIN') {
    const last = lastSpendAt(kept);
    if (last !== pref('quietMark')) pending.push(closeNote(QUIET_TAG));
    const days = quietDays(last, pref('quietMark'), now);
    if (days != null && last != null && canNotify()) {
      setPref('quietMark', last);
      const usd = usdRiseFa(pref('rateHistory'), last, pref('rates')?.toman.usd);
      const quip = takeQuip('quiet', null, { days: faNumber(days), usd });
      pending.push(showNote(quietTitle(days), withQuip(quip, quietBody()), QUIET_PUBLIC_TITLE, QUIET_TAG, OPEN_LEDGER));
    }
  }
  await Promise.all(pending);
}
