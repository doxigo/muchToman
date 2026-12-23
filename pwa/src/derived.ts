/**
 * Everything between the stored rows and the `LedgerEntry[]` every screen reads — Derived.kt,
 * with derived.db replaced by memory.
 *
 * The browser keeps parsed rows only as long as it keeps their source. It recomputes links,
 * classifications and balances together when an input changes.
 */
import { useEffect, useState } from 'preact/hooks';
import { bidi, faAgo, faDate, faNumber, showRial } from './format';
import { DAY_MS, jalaliMonthStart, tehranDay } from './jalali';
import { findLinks, hiddenRefs, transferRefs } from './links';
import type { LinkCandidate } from './links';
import { loanLinks } from './loans';
import { accountLabel } from './paste';
import { QUIET_AFTER_DAYS } from './quips';
import type { LoanLink } from './loans';
import { editedTxn, splitOf } from './edits';
import { CAT_TRANSFER, CAT_UNCATEGORISED, Confidence, DecisionKind, categoryUseOf, classify, noteUseOf } from './rules';
import type { NoteUse, TxnClass } from './rules';
import { BANKS, MAX_PLAUSIBLE_RIAL, assignAccounts, bankFa, clampAt, isBank, merchantNorm, parseToRows, settleDirections, sha256Hex } from './sms';
import { pref, rows, tableVersion, useData } from './state';
import type {
  BalanceAnchor, Category, Decision, FamilyMember, FamilyTxn, LedgerEntry, LinkDecision, ManualTxn, Rule, Source, Txn,
} from './model';

export const manualRef = (id: string): string => `m:${id}`;

const localRefs = new Map<string, string>();
/** The compact local ref of a row another member published: `f:<sha256(familyRef)>`, memoised. */
export function familyLocalRef(familyRef: string): string {
  let ref = localRefs.get(familyRef);
  if (ref == null) localRefs.set(familyRef, (ref = `f:${sha256Hex(familyRef)}`));
  return ref;
}

/** A hand-entered transaction, in the same shape as one read from a message. */
export function manualToRow(row: ManualTxn): Txn {
  return {
    ref: manualRef(row.id),
    // No message behind it, so the id stands in — nothing downstream reads this but to look a body up.
    srcHash: row.id,
    seq: 0,
    at: row.at,
    day: row.day,
    bank: 'MANUAL',
    accountId: row.accountId ?? 'MANUAL',
    direction: row.amountRial > 0 ? 'in' : 'out',
    amountRial: Math.abs(row.amountRial),
    signedRial: row.amountRial,
    balanceRial: null,
    feeRial: null,
    mask: '',
    instrument: 'unknown',
    merchant: row.merchant,
    merchantNorm: merchantNorm(row.merchant),
    refNo: '',
    printedAt: '',
    channel: 'unknown',
    unitPrinted: 'none',
    inferred: false,
    familyRef: '',
    ownerMemberId: '',
    sourceKind: 'manual',
  };
}

/**
 * A row another member published, without pretending it was entered by hand on this browser.
 * Its stamp clamped again, as parseToRows clamps a message's: a row a sync stored before it
 * learned to clamp is repaired here.
 */
export function familyToRow(row: FamilyTxn, now: number): Txn {
  const at = clampAt(row.at, now);
  return {
    ...manualToRow({
      id: row.id, at, day: tehranDay(at), amountRial: row.amountRial, accountId: null, categoryId: null,
      merchant: row.merchant, note: '', createdAt: 0, updatedAt: 0, deleted: false,
    }),
    ref: familyLocalRef(row.id),
    bank: row.bank,
    accountId: `family:${row.ownerMemberId}:${row.bank}`,
    familyRef: row.id,
    ownerMemberId: row.ownerMemberId,
    sourceKind: row.sourceKind,
  };
}

/**
 * Every leg that counts as a transfer: this browser's settled pairs for her own rows, and for
 * another member's row only the flag its owner published. Their phone holds every leg they have
 * and keeps the verdicts they gave, which never leave it; re-detected here, a payment they filed
 * as spending paired with a leg of hers and dropped out of خرج, so the household read lower here.
 */
export function transferLegs(links: LinkCandidate[], family: FamilyTxn[]): Set<string> {
  const legs = new Set([...transferRefs(links)].filter((ref) => !ref.startsWith('f:')));
  for (const f of family) if (f.transfer) legs.add(familyLocalRef(f.id));
  return legs;
}

/** The ledger from [startsOn] on — every entry when that is 0, which is «از اول». */
export function startingFrom(entries: LedgerEntry[], startsOn: number): LedgerEntry[] {
  return startsOn <= 0 ? entries : entries.filter((e) => e.txn.day >= startsOn);
}

/** How many entries each Jalali month holds, keyed by the month's first day, oldest first. */
export function monthCounts(entries: readonly LedgerEntry[]): Array<[number, number]> {
  const counts = new Map<number, number>();
  for (const e of entries) {
    const month = jalaliMonthStart(e.txn.day);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => a[0] - b[0]);
}

export interface LedgerHealth {
  oldestDay: number | null;
  transactionCount: number;
  sourceCount: number;
  oldestSourceAt: number | null;
  lastIngestAt: number | null;
  derivedAt: number | null;
  deriveMs: number | null;
  /** The day the ledger is read from, as this view was read with it — 0 for all of it. */
  startsOn: number;
  /** How many entries that start leaves out of every screen. */
  setAside: number;
  /** The whole ledger per month, the start notwithstanding — what the start picker offers. */
  months: Array<[number, number]>;
}

// ---- balances --------------------------------------------------------------------------------

/** An account and what it holds, as the ledger works it out. */
export interface DerivedBalance {
  accountId: string;
  rial: number;
  at: number;
  /** False when nothing ever stated a balance, so it is a running sum and not a figure. */
  anchored: boolean;
}

const byTime = (a: Txn, b: Txn): number => a.at - b.at || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);

/**
 * What an account holds, worked out rather than accumulated. The newest evidence wins, a stated
 * balance or a figure she typed alike; the bank takes a tie, because its figure is arithmetic and
 * hers is a memory. Only what came strictly after the anchor is added on top of it.
 */
export function deriveBalance(accountId: string, transactions: readonly Txn[], typed: BalanceAnchor | null): DerivedBalance | null {
  if (!transactions.length && !typed) return null;
  const ordered = [...transactions].sort(byTime);
  const newestAt = Math.max(ordered.at(-1)?.at ?? 0, typed?.at ?? 0);
  const statedRow = [...ordered].reverse().find((t) => t.balanceRial != null);
  const stated = statedRow ? { rial: statedRow.balanceRial!, at: statedRow.at, ref: statedRow.ref } : null;
  const hers = typed ? { rial: typed.balanceRial, at: typed.at, ref: '' } : null;
  const anchor = stated && hers ? (hers.at > stated.at ? hers : stated) : (stated ?? hers);
  // Nothing ever stated a figure: the change since reading began, flagged and kept out of every total.
  if (!anchor) return { accountId, rial: ordered.reduce((sum, t) => sum + (t.signedRial ?? 0), 0), at: newestAt, anchored: false };
  const since = ordered
    .filter((t) => t.at > anchor.at || (t.at === anchor.at && t.ref > anchor.ref))
    .reduce((sum, t) => sum + (t.signedRial ?? 0), 0);
  return { accountId, rial: anchor.rial + since, at: newestAt, anchored: true };
}

/** One account's balance, as the accounts sheet shows it. */
export interface BankAccountView {
  /**
   * The bank's own name for its first account, `BANK:1234` for each one after it — Sms.kt
   * `BankAccount.key`. What anchors, switches and cheques are kept against.
   */
  key: string;
  bank: string;
  /**
   * The four digits its messages label «حساب», blank while none has named it. Whole on an account
   * whose four another at the bank already shows, or the two would read alike.
   */
  number: string;
  bankFa: string;
  /** Whichever message named the account most recently — a label only, never a key. */
  mask: string;
  balanceRial: number;
  updatedAt: number;
  anchored: boolean;
  inferred: boolean;
  /** Whether the figure can be shown as fact rather than as something to check. */
  trusted: boolean;
  /** Switched out of the total, still tracked and listed. */
  disabled: boolean;
  /**
   * Made by the figure she typed and no message since (Sms.kt `BankAccount.manual`): a bank she keeps
   * by hand. The first message folded into it hands the figure to the messages.
   */
  manual: boolean;
}

/** A stated balance under this is pocket money; over it, a hundred-fold jump stops being believable. */
const SPOOF_FLOOR_RIAL = 1_000_000_000;

/** [pending]: a stated balance the hundred-fold gate refused, held until the next one agrees. */
type Account = Omit<BankAccountView, 'bankFa' | 'trusted' | 'disabled'> & { pending?: number | null };

/**
 * Sms.kt `applyBankSms` behind Data.kt `foldBankSms`'s gates, over one message. The bank's own مانده
 * replaces what was held and anchors it; a message carrying none accumulates; nothing older than
 * what is known may change it. Refused outright: a figure past the plausibility bound, and one
 * stated balance claiming over a hundred times a known anchored one past pocket-money size —
 * likelier a misread figure than a windfall. A real windfall keeps stating itself, so the refused
 * figure is held and the next stated balance that agrees with it lands; refused for good, a loan
 * into a small account left it stuck at the old figure.
 *
 * `alike`: another of the bank's accounts already shows this one's four digits, so it shows its whole number.
 */
function foldBankSms(existing: Account | undefined, t: Txn, alike = false): Account | undefined {
  const named = { key: t.accountId, number: existing?.number || (alike ? t.accountFull : '') || t.accountNo || '' };
  const delta = t.signedRial;
  if (t.balanceRial != null && Math.abs(t.balanceRial) > MAX_PLAUSIBLE_RIAL) return existing;
  if (delta != null && Math.abs(delta) > MAX_PLAUSIBLE_RIAL) return existing;
  if (t.balanceRial != null && existing?.anchored && existing.balanceRial > 0 &&
    t.balanceRial > existing.balanceRial * 100 && t.balanceRial > SPOOF_FLOOR_RIAL &&
    (existing.pending == null || t.balanceRial > existing.pending * 100)) {
    return t.at < existing.updatedAt ? existing : { ...existing, pending: t.balanceRial };
  }
  if (existing && t.at < existing.updatedAt) return existing;
  const mask = t.mask.trim() ? t.mask : existing?.mask ?? '';
  if (t.balanceRial != null) {
    return { ...named, bank: t.bank, mask, balanceRial: t.balanceRial, updatedAt: t.at, inferred: t.inferred, anchored: true, manual: false };
  }
  if (delta == null) return existing;
  return {
    ...named, bank: t.bank, mask,
    balanceRial: (existing?.balanceRial ?? 0) + delta,
    updatedAt: Math.max(t.at, existing?.updatedAt ?? 0),
    // Accumulating never un-marks a guess, and never turns a running total into an anchored one.
    inferred: t.inferred || existing?.inferred === true,
    anchored: existing?.anchored === true,
    manual: false,
    pending: existing?.pending,
  };
}

/**
 * A row she typed against a bank she keeps by hand moves its figure, as a message stating no balance
 * would (Data.kt `typedOnto`); one dated before her figure is already in it. On an account whose
 * messages are read it moves nothing: the bank reports that money itself.
 */
function typedOnto(existing: Account | undefined, t: Txn): Account | undefined {
  if (!existing?.manual || t.at <= existing.updatedAt || t.signedRial == null) return existing;
  return { ...existing, balanceRial: existing.balanceRial + t.signedRial };
}

/** The id of the tombstone [forgetAccount] leaves: nothing at or before its `at` counts for that account. */
export const forgetMarkId = (key: string): string => `forget:${key}`;

export interface BalanceDiscrepancy { at: number; calculatedRial: number; reportedRial: number }
interface RunningBalance { floor: number; lastAt: number; rial: number | null; moved: boolean }

/** Reconciliation.kt. Compare consecutive bank statements using the full ledger, newest first. */
export function balanceDiscrepancies(entries: readonly LedgerEntry[], anchors: readonly BalanceAnchor[]) {
  const balances = new Map<string, RunningBalance>();
  const result = new Map<string, BalanceDiscrepancy>();
  for (const a of anchors) {
    if (a.deleted && a.id !== forgetMarkId(a.accountId)) continue;
    if (a.at >= (balances.get(a.accountId)?.floor ?? -Infinity)) {
      balances.set(a.accountId, { floor: a.at, lastAt: a.at, rial: a.deleted ? null : a.balanceRial, moved: false });
    }
  }
  for (let i = entries.length - 1; i >= 0; i--) {
    const { txn: t, duplicate } = entries[i];
    if (duplicate || t.sourceKind !== 'sms' || !t.ref.startsWith('s:')) continue;
    const key = t.accountId;
    let b = balances.get(key);
    if (!b) {
      b = { floor: -Infinity, lastAt: -Infinity, rial: null, moved: false };
      balances.set(key, b);
    }
    if (t.at <= b.floor) continue;
    if (t.at === b.lastAt) {
      result.delete(key);
      b.rial = null;
      continue;
    }
    b.lastAt = t.at;
    if (t.signedRial != null) {
      if (b.rial != null) {
        b.rial += t.signedRial;
        if (Math.abs(b.rial) > MAX_PLAUSIBLE_RIAL) b.rial = null;
      }
      b.moved = true;
    } else if (t.direction != null || t.amountRial != null) b.rial = null;
    if (t.balanceRial == null) continue;
    if (b.moved && b.rial != null && b.rial !== t.balanceRial) {
      result.set(key, { at: t.at, calculatedRial: b.rial, reportedRial: t.balanceRial });
    } else result.delete(key);
    b.rial = t.balanceRial;
    b.moved = false;
  }
  return result;
}

export const BALANCE_DISCREPANCY_FA = 'مانده‌ی بانک با دفتر نمی‌خونه.';

export function balanceExplanationFa({ at, calculatedRial, reportedRial }: BalanceDiscrepancy): string {
  const rial = showRial() || calculatedRial % 10 !== 0 || reportedRial % 10 !== 0;
  const amount = (v: number) => rial ? `${faNumber(v)} ریال` : `${faNumber(v / 10)} تومان`;
  return `طبق تراکنش‌های دفتر، مانده‌ی ${faDate(tehranDay(at))} باید ${amount(calculatedRial)} می‌شد، ` +
    `ولی بانک ${amount(reportedRial)} اعلام کرد. ممکنه پیامکی جا افتاده باشه یا کارمزد جدا حساب شده باشه. موجودی رو با بانک چک کن.`;
}

/** The bank an account key is at: `MELLAT` for `MELLAT` and for `MELLAT:0457`. */
export const bankOfKey = (key: string): string => key.split(':')[0];

/**
 * The bank a row's money sits at (Derived.kt `bankOfRow`): a hand-typed row carries the MANUAL
 * placeholder as its bank and names its account, so the family's bank veto has to ask here.
 */
export const bankOfRow = (txn: Txn): string => (txn.ref.startsWith('m:') && txn.accountId !== 'MANUAL' ? bankOfKey(txn.accountId) : txn.bank);

/**
 * One balance per account — a bank's own, and one more for each further «حساب» its messages name
 * (assignAccounts) — from the pasted messages and the figures she typed: the phone's prefs fold,
 * rebuilt from scratch each time rather than carried, since here the messages are all kept.
 *
 * Folded oldest first, a typed figure ahead of a message at the same millisecond so the bank takes
 * the tie as it does in [deriveBalance]. Two messages at one moment — a purchase and its fee under
 * one printed minute, or a bare date — go in the order she pasted them ([pastedAt], srcHash → when),
 * as the phone folds a tie in inbox order; by ref alone the account took whichever hashed last.
 * The later leg of a settled duplicate is left out when it
 * states no balance: pasting one message twice must not count its money twice, which the phone's
 * fold guards by reference number. One that states a balance is folded as the phone folds it —
 * stating it again changes nothing, and skipping it left this sheet on an older figure than the
 * phone's whenever a pair was wrongly settled.
 * A bank she never named (OTHER) is not an account — it cannot be named on the sheet. Her typed rows
 * (`m:`) ride along as they stand after her edits, for the banks she keeps by hand — see [typedOnto].
 */
export function bankAccountsOf(
  txns: readonly Txn[],
  anchors: readonly BalanceAnchor[],
  disabledBanks: readonly string[],
  hidden: ReadonlySet<string> = new Set(),
  pastedAt: ReadonlyMap<string, number> = new Map(),
): BankAccountView[] {
  const floors = new Map(anchors.filter((a) => a.id === forgetMarkId(a.accountId)).map((a) => [a.accountId, a.at]));
  type Event = { at: number; order: number; pasted: number; txn?: Txn; anchor?: BalanceAnchor; key: string; bank: string };
  const events = [
    ...anchors.filter((a) => !a.deleted)
      .map((a): Event => ({ at: a.at, order: 0, pasted: 0, anchor: a, key: a.accountId, bank: bankOfKey(a.accountId) })),
    ...txns.filter((t) => t.sourceKind === 'sms' && t.ref.startsWith('s:') && !(hidden.has(t.ref) && t.balanceRial == null))
      .map((t): Event => ({ at: t.at, order: 1, pasted: pastedAt.get(t.srcHash) ?? 0, txn: t, key: t.accountId, bank: t.bank })),
    // One on no account is cash: its bank is the MANUAL placeholder, which the bank gate below drops.
    ...txns.filter((t) => t.ref.startsWith('m:'))
      .map((t): Event => ({ at: t.at, order: 1, pasted: 0, txn: t, key: t.accountId, bank: bankOfKey(t.accountId) })),
  ].filter((e) => isBank(e.bank) && e.bank !== 'OTHER' && e.at > (floors.get(e.key) ?? -Infinity))
    .sort((a, b) => a.at - b.at || a.order - b.order || a.pasted - b.pasted ||
      ((a.txn?.ref ?? '') < (b.txn?.ref ?? '') ? -1 : 1));
  const accounts = new Map<string, Account>();
  for (const e of events) {
    const existing = accounts.get(e.key);
    // Her figure makes an account even where no message has yet: the ledger's allBalances reads it so.
    const next = e.anchor
      ? { key: e.key, bank: e.bank, number: existing?.number ?? '', mask: existing?.mask ?? '', balanceRial: e.anchor.balanceRial, updatedAt: e.anchor.at, inferred: false, anchored: true, manual: existing?.manual ?? true }
      : e.txn!.ref.startsWith('m:') ? typedOnto(existing, e.txn!)
      : foldBankSms(existing, e.txn!, [...accounts.values()].some((a) => a.key !== e.key && a.bank === e.bank && a.number === e.txn!.accountNo));
    if (next) accounts.set(e.key, next);
  }
  const disabled = new Set(disabledBanks);
  return [...accounts.values()]
    // Switched on and off per bank, as the phone does: the Settings band is one switch a bank.
    .map(({ pending: _, ...a }) => ({ ...a, bankFa: bankFa(a.bank), trusted: a.anchored && !a.inferred, disabled: disabled.has(a.bank) }))
    .sort((a, b) => bankOrder(a.bank) - bankOrder(b.bank) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
const BANK_ORDER = new Map(BANKS.map((b, i) => [b.name, i]));
const bankOrder = (name: string): number => BANK_ORDER.get(name) ?? BANKS.length;

/**
 * What the tracked accounts add up to: the banks she has switched on, and only those a balance was
 * ever stated for. An unanchored account is a running sum, shown and left out, as an unpriced asset is.
 */
export function bankTotal(accounts: readonly BankAccountView[]): number {
  return accounts.filter((a) => a.anchored && !a.disabled).reduce((sum, a) => sum + a.balanceRial, 0);
}

/**
 * Whole days since a counted bank's figure last moved, once that is long enough to say so (Data.kt
 * `bankStaleDays`): null while fresh, switched off or never anchored, and for a bank she keeps by hand.
 * The quiet note's five on purpose: five days without one message from a bank is the same evidence at
 * one bank's scale — nothing moved, or the messages stopped reaching here — and only she can tell
 * which. `updatedAt` is the newer of its last message and her last correction, so fixing the figure
 * starts the count again. A bank kept by hand never sends one here, so silence says nothing about it.
 */
export function bankStaleDays(account: BankAccountView, now: number): number | null {
  if (account.disabled || !account.anchored || account.manual || account.updatedAt <= 0) return null;
  const days = Math.trunc((now - account.updatedAt) / DAY_MS);
  return days >= QUIET_AFTER_DAYS ? days : null;
}

/** «۸ روزه پیامی ازش ندیدیم» — the quiet note's sentence, for one bank; «پیام», for what she pastes too. */
export const bankStaleFa = (days: number): string => `${faNumber(days)} روزه پیامی ازش ندیدیم`;

/**
 * An account's caption in the sheet and on its page, in parts (Data.kt `bankCaptionFa`): which of the
 * bank's accounts, how fresh — the quiet sentence in place of the age once stale — and its state.
 */
export function bankCaptionFa(account: BankAccountView, now: number): string[] {
  const stale = bankStaleDays(account, now);
  const state = account.disabled ? 'خاموش' : !account.anchored ? 'توی جمع حساب نشده'
    : account.inferred ? 'نیاز به بررسی' : account.manual ? 'دستی' : null;
  return [
    account.number ? accountLabel(account.number) : account.mask.trim() ? bidi(account.mask) : null,
    stale != null ? bankStaleFa(stale) : faAgo(account.updatedAt, now),
    state,
  ].filter((s): s is string => s != null);
}

/** What the switch on a bank's page takes away (Data.kt `bankSwitchFa`); a bank kept by hand has no rows. */
export const bankSwitchFa = (balanceOnly: boolean): string => (balanceOnly
  ? 'خاموشش کنی، موجودیش توی جمع نمیاد.'
  : 'خاموشش کنی، نه موجودیش توی جمع میاد نه تراکنش‌هاش توی دفتر.');

/**
 * The bank row's second line on دارایی (Data.kt `bankCountNoteFa`): how many accounts are behind the
 * figure, and when any is still a guess or has gone quiet, that too — a number she has to open
 * something to distrust is a number she will trust.
 */
export function bankCountNoteFa(accounts: readonly BankAccountView[], now: number): string {
  const live = accounts.filter((a) => !a.disabled);
  const off = accounts.length - live.length;
  const quiet = live.filter((a) => bankStaleDays(a, now) != null).length;
  const counted = `${faNumber(live.length)} حساب`;
  if (live.some((a) => !a.trusted)) return `${counted}  •  نیاز به بررسی`;
  if (quiet > 0) return `${counted}  •  ${faNumber(quiet)} قدیمی`;
  if (off > 0) return `${counted}  •  ${faNumber(off)} خاموش`;
  return counted;
}

// ---- the derive ------------------------------------------------------------------------------

export interface DeriveInput {
  sources: readonly Source[];
  manual: readonly ManualTxn[];
  familyTxns: readonly FamilyTxn[];
  familyMembers: readonly FamilyMember[];
  decisions: readonly Decision[];
  links: readonly LinkDecision[];
  categories: readonly Category[];
  rules: readonly Rule[];
  anchors: readonly BalanceAnchor[];
  /** This browser's member id in its household, blank until it pairs. */
  mineId: string;
  sharesSms: boolean;
  excludedBanks: readonly string[];
  disabledBanks: readonly string[];
  now: number;
}

/** Everything the ledger screens need, read in one pass (Derived.kt `LedgerView`). */
export interface LedgerView {
  entries: LedgerEntry[];
  /** The picker's list: live categories, by sort then name. */
  categories: Category[];
  /** Every category, archived ones included — what names a row and what the manager lists. */
  managedCategories: Category[];
  /** nameFa → the `CategoryGlyph` name she picked, archived categories included; the icons map the name. */
  marks: Record<string, string>;
  mineId: string;
  /** Everything she has to answer, biggest first. Uncapped: this is the deck and the badge. */
  review: LedgerEntry[];
  /** What she files under, for [categoryChoices] to order the picker. */
  categoryUse: Map<string, number>;
  /** Her notes, for [noteSuggestions]. */
  notes: NoteUse[];
  health: LedgerHealth;
  bankAccounts: BankAccountView[];
  discrepancies: Map<string, BalanceDiscrepancy>;
  bankTotalRial: number;
  /** The whole ledger, the start notwithstanding — goals and installments read money that exists. */
  allEntries: LedgerEntry[];
  /** Every link candidate, for the transaction page and the refile that rejects a transfer. */
  links: LinkCandidate[];
  /**
   * ref → whose money it was, for every row she linked to a person (loans.ts). All of them, the
   * pruned rows' too: a balance is summed off these, not off [entries].
   */
  loanLinks: Map<string, LoanLink>;
}

const bySortThenName = (a: Category, b: Category): number =>
  a.sort - b.sort || (a.nameFa < b.nameFa ? -1 : a.nameFa > b.nameFa ? 1 : 0);

function filingView(entries: LedgerEntry[], now: number) {
  return {
    review: entries.filter((e) => e.needsReview && !e.duplicate && !e.transfer)
      .sort((a, b) => (b.txn.amountRial ?? 0) - (a.txn.amountRial ?? 0)),
    categoryUse: categoryUseOf(entries, tehranDay(now)),
    notes: noteUseOf(entries),
  };
}

const parsed = new WeakMap<Source, { id: string; bank: string; body: string; at: number; rows: Txn[] }>();
function sourceRows(source: Source, now: number): Txn[] {
  const { id, bank, body } = source;
  const at = clampAt(source.at, now);
  const cached = parsed.get(source);
  if (cached && cached.id === id && cached.bank === bank && cached.body === body && cached.at === at) return cached.rows;
  const rows = parseToRows(source, now);
  parsed.set(source, { id, bank, body, at, rows });
  return rows;
}

/** The ledger, from the stored rows — derive() and ledgerEntries() in one, pure. */
export function ledgerView(input: DeriveInput, startsOn = 0): LedgerView {
  const started = performance.now();
  const { mineId, now } = input;
  const ofKind = (kind: string): Decision[] => input.decisions.filter((d) => d.kind === kind && !d.deleted);

  // A message she deleted stays stored — evidence is kept — and the row it derives is dropped here,
  // at the one gate every screen, total and family publication reads through.
  const hiddenByHer = new Set(ofKind(DecisionKind.HIDE).map((d) => d.ref));
  const pinned = new Map(ofKind(DecisionKind.CATEGORY).filter((d) => d.value != null).map((d) => [d.ref, d.value!]));
  // The sender key a sender-keyed rule holds a row against: for a pasted message, the bank she picked.
  const addrKeys = new Map(input.sources.map((s) => [s.id, s.addrKey ?? s.bank]));
  const rules = input.rules.filter((r) => !r.deleted);

  const family = input.familyTxns.filter((f) => !f.deleted);
  const read = assignAccounts(input.sources.flatMap((s) => sourceRows(s, now)));
  // Her answer and the bank's arithmetic say which way the money went before anything files or
  // links a row — see settleDirections.
  const turned = new Map(ofKind(DecisionKind.DIRECTION).map((d) => [d.ref, d.value]));
  const hers = settleDirections([...read, ...input.manual.filter((m) => !m.deleted).map(manualToRow)], turned);
  const familyRows = family.map((f) => familyToRow(f, now));
  // Linked with the rows she deleted still in, and only then are they dropped: dropped first, the
  // echo of a message she deleted came back as a spend of its own, and deleting one leg of a
  // transfer turned the other into income. The echo goes with the row she deleted.
  const links = findLinks([...hers, ...familyRows], input.links);
  const dropped = new Set([...hiddenByHer, ...hiddenRefs(links.filter((l) => hiddenByHer.has(l.aRef) || hiddenByHer.has(l.bRef)))]);
  const all: Txn[] = [...hers.filter((t) => !dropped.has(t.ref)), ...familyRows];
  const transfers = transferLegs(links, family);
  const classes = new Map<string, TxnClass>(
    all.map((t) => [t.ref, classify(t, rules, pinned.get(t.ref) ?? null, transfers, addrKeys.get(t.srcHash) ?? null)]),
  );

  const everyCategory = [...input.categories].sort(bySortThenName);
  const names = new Map(everyCategory.map((c) => [c.id, c.nameFa]));
  const members = new Map(input.familyMembers.filter((m) => !m.deleted).map((m) => [m.id, m]));
  const editors = new Map(ofKind(DecisionKind.CATEGORY).map((d) => [d.ref, d.memberId]));
  const notes = new Map(ofKind(DecisionKind.NOTE).filter((d) => d.value?.trim()).map((d) => [d.ref, d]));
  const hidden = hiddenRefs(links);
  const excluded = new Set(input.excludedBanks);
  // Her corrections, laid over the rows here and not in the derive above — see edits.ts.
  const valuesOf = (kind: string) => new Map(ofKind(kind).map((d) => [d.ref, d.value]));
  const amounts = valuesOf(DecisionKind.AMOUNT);
  const days = valuesOf(DecisionKind.DAY);
  const attributed = valuesOf(DecisionKind.MEMBER);
  const splits = valuesOf(DecisionKind.SPLIT);
  const numberOf = (v: string | null | undefined): number | null => (v != null && /^\d+$/.test(v) ? Number(v) : null);

  const entries = all.map((original): LedgerEntry => {
    const txn = editedTxn(original, numberOf(amounts.get(original.ref)), numberOf(days.get(original.ref)));
    const filed = classes.get(txn.ref);
    // A member who has since left falls back to whose row it is.
    const byHer = attributed.get(txn.ref);
    const owner = byHer && (members.has(byHer) || byHer === mineId) ? byHer : txn.ownerMemberId || mineId;
    const note = notes.get(txn.ref);
    return {
      txn,
      edited: txn !== original || turned.has(txn.ref),
      split: splitOf(splits.get(txn.ref), txn.amountRial, names),
      categoryId: filed?.categoryId ?? CAT_UNCATEGORISED,
      categoryFa: names.get(filed?.categoryId ?? '') ?? 'دسته‌بندی نشده',
      confidence: filed?.confidence ?? Confidence.NONE,
      needsReview: filed?.needsReview ?? true,
      duplicate: hidden.has(txn.ref),
      // A detector's pair or her own answer: the same flag to every total.
      transfer: transfers.has(txn.ref) || filed?.categoryId === CAT_TRANSFER,
      ownerMemberId: owner,
      ownerName: members.get(owner)?.name ?? '',
      ownerAvatar: members.get(owner)?.avatar ?? '',
      categoryEditorName: members.get(editors.get(txn.ref) ?? '')?.name ?? '',
      note: note?.value ?? '',
      // Somebody else's words on her row are not hers, and must not read as if they were.
      noteAuthorName: note && note.memberId && note.memberId !== mineId ? members.get(note.memberId)?.name ?? '' : '',
      sharedWithFamily: txn.familyRef !== '' ||
        (mineId !== '' && !excluded.has(bankOfRow(txn)) && (txn.sourceKind !== 'sms' || input.sharesSms)),
    };
  }).sort((a, b) => -byTime(a.txn, b.txn));

  // Set aside here, at the view, and nowhere earlier: every balance still reads every message.
  // A bank she switched off leaves with the months before the start — her rows only, since a
  // member's row at the same bank is their account.
  const disabled = new Set(input.disabledBanks);
  const own = entries.filter((e) => !disabled.has(e.txn.bank) || e.txn.ref.startsWith('f:'));
  const kept = startingFrom(own, startsOn);
  // The messages as read, not as settled: the phone's balances are its prefs fold over each message
  // as the parser read it, and a direction she set never moves a balance the bank stated. Her typed
  // rows as she left them, though: a figure she corrects moves the bank she keeps by hand with it.
  const typed = entries.map((e) => e.txn).filter((t) => t.ref.startsWith('m:'));
  const bankAccounts = bankAccountsOf([...read.filter((t) => !dropped.has(t.ref)), ...typed], input.anchors, input.disabledBanks, hidden,
    new Map(input.sources.map((s) => [s.id, s.ingestedAt])));
  const marks: Record<string, string> = {};
  for (const c of everyCategory) if (c.glyph.trim()) marks[c.nameFa] = c.glyph;
  const least = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => Math.min(a, b)) : null);
  const most = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => Math.max(a, b)) : null);
  return {
    entries: kept,
    categories: everyCategory.filter((c) => !c.archived),
    managedCategories: everyCategory,
    marks,
    mineId,
    ...filingView(kept, now),
    health: {
      oldestDay: least(kept.map((e) => e.txn.day)),
      transactionCount: kept.length,
      sourceCount: input.sources.length,
      oldestSourceAt: least(input.sources.map((s) => s.at)),
      lastIngestAt: most(input.sources.map((s) => s.ingestedAt)),
      derivedAt: now,
      deriveMs: Math.round(performance.now() - started),
      startsOn,
      setAside: own.length - kept.length,
      months: monthCounts(own),
    },
    bankAccounts,
    discrepancies: balanceDiscrepancies(entries, input.anchors),
    bankTotalRial: bankTotal(bankAccounts),
    allEntries: entries,
    links,
    loanLinks: loanLinks(input.decisions),
  };
}

// ---- the store-backed view -------------------------------------------------------------------

let session = { mineId: '', sharesSms: false, excludedBanks: [] as readonly string[] };
let sessionVersion = 0;
const sessionListeners = new Set<() => void>();

/** Who this browser is in its household — set by the sync once it pairs. Blank until then. */
export function setMineId(mineId: string, sharesSms = false, excludedBanks: readonly string[] = []): void {
  session = { mineId, sharesSms, excludedBanks };
  sessionVersion++;
  for (const l of sessionListeners) l();
}
export const mineId = (): string => session.mineId;

/** Only positive category pins can bypass the parser, linking and balance passes. */
export function refreshCategoryPins(
  view: LedgerView, previous: ReadonlyMap<string, Decision>, decisions: readonly Decision[],
  members: readonly FamilyMember[], now: number,
): LedgerView | null {
  const started = performance.now();
  const pins = new Map<string, Decision>();
  let additions = 0;
  for (const d of decisions) {
    const old = previous.get(d.id);
    if (old === d) continue;
    if (d.kind !== DecisionKind.CATEGORY || d.deleted || !d.value ||
        (old && (old.kind !== d.kind || old.ref !== d.ref))) return null;
    if (!old) additions++;
    pins.set(d.ref, d);
  }
  if (!pins.size || previous.size + additions !== decisions.length) return null;
  const names = new Map(view.managedCategories.map((c) => [c.id, c.nameFa]));
  const editors = new Map(members.filter((m) => !m.deleted).map((m) => [m.id, m.name]));
  const replacements = new Map<string, LedgerEntry>();
  for (const entry of view.allEntries) {
    // Future timestamps are clamped to the clock on a full read.
    if (entry.txn.at > (view.health.derivedAt ?? now)) return null;
    const pin = pins.get(entry.txn.ref);
    if (!pin) continue;
    if (entry.transfer || entry.split?.length) return null;
    const filed = classify(entry.txn, [], pin.value);
    replacements.set(entry.txn.ref, {
      ...entry, categoryId: filed.categoryId, categoryFa: names.get(filed.categoryId) ?? 'دسته‌بندی نشده',
      confidence: filed.confidence, needsReview: filed.needsReview, transfer: filed.categoryId === CAT_TRANSFER,
      categoryEditorName: editors.get(pin.memberId) ?? '',
    });
  }
  if (replacements.size !== pins.size) return null;
  const replace = (e: LedgerEntry) => replacements.get(e.txn.ref) ?? e;
  const entries = view.entries.map(replace);
  return {
    ...view, entries, allEntries: view.allEntries.map(replace), ...filingView(entries, now),
    health: { ...view.health, derivedAt: now, deriveMs: Math.round(performance.now() - started) },
  };
}

let memo: { key: string; decisionVersion: number; decisions: Map<string, Decision>; view: LedgerView } | null = null;

/** Every table `ledger()` hands to `ledgerView`. A table added there and not here is a ledger that goes stale. */
export const LEDGER_TABLES = ['sources', 'manual', 'familyTxns', 'familyMembers', 'decisions', 'links', 'categories', 'rules', 'anchors'] as const;

/** The ledger as the store holds it now, derived once per change to its own inputs and shared by every reader. */
export function ledger(): LedgerView {
  const now = Date.now();
  const key = [...LEDGER_TABLES.filter((t) => t !== 'decisions').map(tableVersion),
    JSON.stringify(pref('disabledBanks')), pref('ledgerStartsOn'), sessionVersion, tehranDay(now)].join(':');
  const decisionVersion = tableVersion('decisions');
  if (memo?.key === key && memo.decisionVersion === decisionVersion) return memo.view;
  const decisions = rows('decisions');
  const familyMembers = rows('familyMembers');
  const updated = memo?.key === key ? refreshCategoryPins(memo.view, memo.decisions, decisions, familyMembers, now) : null;
  const view = updated ?? ledgerView({
    sources: rows('sources'),
    manual: rows('manual'),
    familyTxns: rows('familyTxns'),
    familyMembers,
    decisions,
    links: rows('links'),
    categories: rows('categories'),
    rules: rows('rules'),
    anchors: rows('anchors'),
    ...session,
    disabledBanks: pref('disabledBanks'),
    now,
  }, pref('ledgerStartsOn'));
  memo = { key, decisionVersion, decisions: new Map(decisions.map((d) => [d.id, d])), view };
  return view;
}

/** The ledger, re-rendering the caller whenever the store or the household changes. */
export function useLedger(): LedgerView {
  useData();
  const [, set] = useState(sessionVersion);
  useEffect(() => {
    const listener = () => set(sessionVersion);
    sessionListeners.add(listener);
    return () => { sessionListeners.delete(listener); };
  }, []);
  return ledger();
}

export const bankAccountsView = (): BankAccountView[] => ledger().bankAccounts;
