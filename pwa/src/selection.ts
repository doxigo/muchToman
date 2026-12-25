/**
 * دفتر's selection (Selection.kt, line for line): which rows she has picked by holding one, what the
 * bar says about them, and the words its two acts ask in.
 *
 * A pick is a transaction's ref, never a row on screen: the parts of a split row are one pick, and
 * a pick outlives whatever search or filter hides its row — which is why the bar counts the picks
 * and says in words when some of them are not in the list she is looking at.
 */
import { editable } from './edits';
import { faCompact, faNumber, moneyUnit, tomanOf } from './format';
import { faDayMonth } from './loans';
import type { LedgerEntry } from './model';

export type Picked = ReadonlySet<string>;

/** One row in or out. Taking the last one out leaves nothing picked, which is what ends the mode. */
export function togglePick(picked: Picked, ref: string): Set<string> {
  const next = new Set(picked);
  if (!next.delete(ref)) next.add(ref);
  return next;
}

/** A day's heading: every row under it in — or, when they all already are, every one of them out. */
export function toggleDay(picked: Picked, refs: readonly string[]): Set<string> {
  const next = new Set(picked);
  const all = refs.every((r) => next.has(r));
  for (const r of refs) if (all) next.delete(r); else next.add(r);
  return next;
}

export type DayPick = 'none' | 'some' | 'all';
export function dayPick(picked: Picked, refs: readonly string[]): DayPick {
  const n = refs.filter((r) => picked.has(r)).length;
  return n === 0 ? 'none' : n === refs.length ? 'all' : 'some';
}

/**
 * The picked rows the ledger still holds, each whole — a split row once, not as its parts — in the
 * ledger's own order. Read off every row, not the ones on screen: a filter must not unpick anything.
 */
export const chosenRows = (entries: readonly LedgerEntry[], picked: Picked): LedgerEntry[] =>
  entries.filter((e) => picked.has(e.txn.ref));

/** What the bar and its two acts need to know about the picks. */
export interface PickSummary {
  count: number;
  /** The day heading's own sum over the picks: transfers left out, null when nothing moved money. */
  netRial: number | null;
  /** Picked, and not in the list as it is narrowed now. */
  hidden: number;
  /** Hers to delete — the same rows the transaction page offers its bin on. */
  mine: LedgerEntry[];
  /** Another member's: theirs to delete, so a delete leaves them. */
  kept: number;
  /** Of [mine], those a plan or a loan counts as a payment. */
  linked: number;
  split: number;
  transfers: number;
  /** The way they all went, or null when they differ or one does not say. */
  direction: 'in' | 'out' | null;
  /** The category they all share, or null. */
  categoryId: string | null;
}

export function pickSummary(
  chosen: readonly LedgerEntry[], shown: ReadonlySet<string>, linked: (ref: string) => boolean,
): PickSummary {
  const moved = chosen.filter((e) => !e.transfer).map((e) => e.txn.signedRial).filter((r): r is number => r != null && r !== 0);
  const mine = chosen.filter(editable);
  const same = <T,>(of: (e: LedgerEntry) => T): T | null =>
    chosen.length && chosen.every((e) => of(e) === of(chosen[0])) ? of(chosen[0]) : null;
  return {
    count: chosen.length,
    netRial: moved.length ? moved.reduce((a, b) => a + b, 0) : null,
    hidden: chosen.filter((e) => !shown.has(e.txn.ref)).length,
    mine,
    kept: chosen.length - mine.length,
    linked: mine.filter((e) => linked(e.txn.ref)).length,
    split: chosen.filter((e) => !!e.split?.length).length,
    transfers: chosen.filter((e) => e.transfer).length,
    direction: same((e) => e.txn.direction),
    categoryId: chosen.some((e) => e.split?.length || e.transfer) ? null : same((e) => e.categoryId),
  };
}

// ---- words ------------------------------------------------------------------------------------

export const pickCountFa = (n: number): string => `${faNumber(n)} تراکنش`;
/**
 * What a narrowed دفتر adds up to, over the list (Selection.kt foundTotalFa): «۱۲ تراکنش از ۳ مهر: خرج
 * ۲٫۳ میلیون تومان». The two ways apart and never netted, and from when. Transfers are left out, as
 * every total leaves them, and it says so when there were some. Null under two rows: one row is its
 * own sum. [rows] are the list as it stands, so a split row counts only the parts the narrowing kept.
 */
export function foundTotalFa(rows: readonly LedgerEntry[], today: number): string | null {
  const moved = rows.filter((e) => !e.transfer && !!e.txn.signedRial);
  if (moved.length < 2) return null;
  let spent = 0; let gained = 0; let since = Infinity;
  for (const { txn } of moved) {
    const rial = txn.signedRial ?? 0;
    if (rial > 0) gained += rial; else spent -= rial;
    since = Math.min(since, txn.day);
  }
  const sides = ([['خرج', spent], ['درآمد', gained]] as const).filter(([, rial]) => rial > 0)
    .map(([word, rial]) => `${word} ${faCompact(tomanOf(rial))} ${moneyUnit()}`);
  return `${pickCountFa(new Set(moved.map((e) => e.txn.ref)).size)} از ${faDayMonth(since, today)}: ${sides.join('، ')}` +
    (rows.some((e) => e.transfer) ? '؛ انتقال‌ها حساب نشده' : '');
}
/** The count as a screen reader hears it each time it changes. */
export const pickSaidFa = (n: number): string => `${pickCountFa(n)} انتخاب شده`;

/** Picks the narrowing hides, named under the count: the bar acts on all of them, seen or not. */
export const pickHiddenFa = (hidden: number, count: number): string =>
  hidden === count ? 'با فیلتر الان هیچ‌کدومش دیده نمی‌شه.' : `${faNumber(hidden)} تاش با فیلتر الان دیده نمی‌شه.`;

/** Where the bin would be when none of the picks is hers. */
export const PICK_NOT_MINE_FA = 'این‌ها مال بقیه‌ست؛ پاک کردنش با خودشونه.';

export const bulkDeleteFa = (n: number): string => `حذف ${pickCountFa(n)}`;

/**
 * The armed bin's question: how many go, how many stay because they are someone else's, and what
 * else stops counting them — said before the tap that deletes, not after.
 */
export function bulkDeleteAskFa(mine: number, kept: number, linked: number): string {
  const said = [kept > 0 ? `${faNumber(mine)} تا از ${pickCountFa(mine + kept)} پاک می‌شه` : `${pickCountFa(mine)} پاک می‌شه`];
  if (kept > 0) said.push(`${faNumber(kept)} تا مال بقیه‌ست و می‌مونه`);
  if (linked > 0) said.push(`${faNumber(linked)} تاش به قسط یا قرض وصله و اون‌جا هم دیگه حساب نمی‌شه`);
  return `${said.join('؛ ')}. برای حذف دوباره بزن`;
}

/** The notice the undo rides on. */
export const bulkDeletedFa = (deleted: number, kept: number): string =>
  `${pickCountFa(deleted)} پاک شد` + (kept > 0 ? `؛ ${faNumber(kept)} تا مال بقیه بود و موند` : '');

export const bulkCategoryTitleFa = (n: number): string =>
  n === 1 ? 'این تراکنش رو چی حساب کنم؟' : `این ${pickCountFa(n)} رو چی حساب کنم؟`;

export const bulkCategoryCommitFa = (n: number): string => `ثبت برای ${pickCountFa(n)}`;

/** What one category over all of them does that is not to be guessed — the transaction page's own two cautions, counted. */
export function bulkCategoryNotesFa(split: number, transfers: number): string[] {
  const notes: string[] = [];
  if (split > 0) notes.push(`${faNumber(split)} تاش تقسیم شده؛ کلش همین دسته حساب می‌شه.`);
  if (transfers > 0) notes.push(`${faNumber(transfers)} تاش انتقال بین حساب‌هاست؛ با دستهٔ تازه دیگه انتقال حساب نمی‌شه.`);
  return notes;
}

/** Why the sheet has no «برای موارد مشابه»: a rule per picked row would be a net nobody read. */
export const BULK_NO_RULE_FA = 'فقط همین‌ها عوض می‌شن؛ برای مشابه‌ها از صفحهٔ خود تراکنش برو.';

export const bulkCategorisedFa = (n: number, categoryFa: string): string => `${pickCountFa(n)} رفت توی «${categoryFa}»`;
