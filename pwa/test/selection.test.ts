import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { TABLES } from '../src/model';
import type { FamilyTxn, LedgerEntry, TableName } from '../src/model';
import {
  BULK_NO_RULE_FA, bulkCategorisedFa, bulkCategoryCommitFa, bulkCategoryNotesFa, bulkCategoryTitleFa, bulkDeleteAskFa,
  bulkDeleteFa, bulkDeletedFa, chosenRows, dayPick, foundTotalFa, pickCountFa, pickHiddenFa, pickSaidFa, pickSummary, toggleDay, togglePick,
} from '../src/selection';
import { ledgerRows } from '../src/timeline';
import { jalaliDay } from '../src/jalali';

/** SelectionTest.kt and BulkEditTest.kt: دفتر's selection, and its two acts as the single-row operations applied N times. */

let n = 0;
function entry(o: { ref?: string; signed?: number | null; category?: string; merchant?: string; transfer?: boolean; split?: LedgerEntry['split'] } = {}): LedgerEntry {
  const ref = o.ref ?? `s:${String(++n).padStart(4, '0')}:0`;
  const signed = o.signed === undefined ? -2_500_000 : o.signed;
  return {
    txn: {
      ref, srcHash: ref, seq: 0, at: 1_700_000_000_000, day: 20_000, bank: 'SAMAN', accountId: 'SAMAN',
      direction: signed == null ? null : signed > 0 ? 'in' : 'out', amountRial: signed == null ? null : Math.abs(signed), signedRial: signed,
      balanceRial: null, feeRial: null, mask: '', instrument: 'unknown', merchant: o.merchant ?? '', merchantNorm: '', refNo: '',
      printedAt: '', channel: 'unknown', unitPrinted: 'none', inferred: false, familyRef: '', ownerMemberId: '', sourceKind: ref.startsWith('m:') ? 'manual' : 'sms',
    },
    categoryId: o.category ?? 'cat_x', categoryFa: 'خوراکی', confidence: 95, needsReview: false, duplicate: false, transfer: o.transfer ?? false,
    ownerMemberId: '', ownerName: '', ownerAvatar: '', categoryEditorName: '', note: '', noteAuthorName: '', sharedWithFamily: false,
    ...(o.split ? { split: o.split } : {}),
  };
}

describe("the selection's rules", () => {
  it('a tap takes a row in and out, and the last one out leaves nothing picked', () => {
    let picked = togglePick(new Set(), 'a');
    picked = togglePick(picked, 'b');
    expect([...picked]).toEqual(['a', 'b']);
    picked = togglePick(picked, 'a');
    expect([...picked]).toEqual(['b']);
    expect(togglePick(picked, 'b').size).toBe(0);
  });

  it("a day's tick takes the whole day in, and out once it all is", () => {
    const day = ['a', 'b', 'c'];
    expect(dayPick(new Set(), day)).toBe('none');
    const some = togglePick(new Set(['z']), 'b');
    expect(dayPick(some, day)).toBe('some');
    const all = toggleDay(some, day);
    expect(dayPick(all, day)).toBe('all');
    // The other days' picks are not the day's to touch.
    expect([...toggleDay(all, day)]).toEqual(['z']);
  });

  it('a narrowed list says what it adds up to, each way apart and from when', () => {
    const today = jalaliDay(1405, 10, 4);
    const on = (day: number, e: LedgerEntry): LedgerEntry => ({ ...e, txn: { ...e.txn, day: jalaliDay(1405, 7, day) } });
    const ride = on(9, entry({ signed: -1_200_000, merchant: 'اسنپ' }));
    const older = on(3, entry({ signed: -800_000, merchant: 'اسنپ' }));
    const refund = on(12, entry({ signed: 500_000, merchant: 'اسنپ' }));
    const moved = on(1, entry({ signed: -90_000_000, merchant: 'اسنپ', transfer: true }));
    expect(foundTotalFa([ride, older], today)).toBe('۲ تراکنش از ۳ مهر: خرج ۲۰۰ هزار تومان');
    expect(foundTotalFa([ride, older, refund], today)).toBe('۳ تراکنش از ۳ مهر: خرج ۲۰۰ هزار تومان، درآمد ۵۰ هزار تومان');
    // Money between her own accounts is in no total, and the line says it was left out.
    expect(foundTotalFa([ride, older, moved], today)).toBe('۲ تراکنش از ۳ مهر: خرج ۲۰۰ هزار تومان؛ انتقال‌ها حساب نشده');
    // One row is its own sum, and a balance message moved nothing.
    expect(foundTotalFa([ride, entry({ signed: null }), moved], today)).toBeNull();
    expect(foundTotalFa([], today)).toBeNull();
    // A split row counts only the part the category kept, and is still one transaction.
    const both = on(9, entry({ signed: -1_000_000, category: 'cat_a', split: [
      { categoryId: 'cat_a', categoryFa: 'کافه', rial: 700_000 }, { categoryId: 'cat_b', categoryFa: 'سیگار', rial: 300_000 }] }));
    const plain = on(9, entry({ signed: -1_000_000, category: 'cat_a' }));
    expect(foundTotalFa(ledgerRows([both, plain], 'ALL', ['cat_a'], ''), today)).toBe('۲ تراکنش از ۹ مهر: خرج ۱۷۰ هزار تومان');
  });

  it('a pick outlives the search and the filter that hide its row', () => {
    const cafe = entry({ merchant: 'کافه', category: 'cat_cafe' });
    const pay = entry({ merchant: 'حقوق', signed: 90_000_000, category: 'cat_salary' });
    const everything = [cafe, pay];
    const picked = new Set([cafe.txn.ref, pay.txn.ref]);
    for (const visible of [
      ledgerRows(everything, 'INCOME', [], ''),
      ledgerRows(everything, 'ALL', ['cat_salary'], ''),
      ledgerRows(everything, 'ALL', [], 'حقوق'),
    ]) {
      expect(visible.map((e) => e.txn.ref)).toEqual([pay.txn.ref]);
      const summary = pickSummary(chosenRows(everything, picked), new Set(visible.map((e) => e.txn.ref)), () => false);
      expect([summary.count, summary.hidden]).toEqual([2, 1]);
    }
    // A row the ledger no longer holds is not chosen, whatever the set still says.
    expect(chosenRows([pay], picked)).toEqual([pay]);
  });

  it('the bar sums what moved, leaves transfers out, and knows whose rows these are', () => {
    const mineSms = entry({ signed: -3_000_000, category: 'cat_a' });
    const mineTyped = entry({ ref: 'm:1', signed: 1_000_000, category: 'cat_a' });
    const theirs = entry({ ref: 'f:abc', signed: -500_000, category: 'cat_a' });
    const moved = entry({ signed: -70_000_000, transfer: true, category: 'cat_transfer' });
    const whole = pickSummary([mineSms, mineTyped, theirs], new Set(), (ref) => ref === 'm:1');
    expect(whole).toMatchObject({ count: 3, netRial: -2_500_000, hidden: 3, kept: 1, linked: 1, split: 0, transfers: 0, direction: null, categoryId: 'cat_a' });
    expect(whole.mine).toEqual([mineSms, mineTyped]);
    // A link on a row that is not hers to delete is not one the delete would touch.
    expect(pickSummary([theirs], new Set(), () => true)).toMatchObject({ kept: 1, linked: 0, mine: [], direction: 'out' });
    expect(pickSummary([moved], new Set(), () => false)).toMatchObject({ netRial: null, transfers: 1, categoryId: null });
    const parts = entry({ category: 'cat_a', split: [{ categoryId: 'cat_a', categoryFa: 'الف', rial: 1 }, { categoryId: 'cat_b', categoryFa: 'ب', rial: 2 }] });
    expect(pickSummary([parts], new Set(), () => false)).toMatchObject({ split: 1, categoryId: null });
  });

  it('says it in counted words', () => {
    expect(pickCountFa(3)).toBe('۳ تراکنش');
    expect(pickSaidFa(3)).toBe('۳ تراکنش انتخاب شده');
    expect(pickHiddenFa(2, 5)).toBe('۲ تاش با فیلتر الان دیده نمی‌شه.');
    expect(pickHiddenFa(5, 5)).toBe('با فیلتر الان هیچ‌کدومش دیده نمی‌شه.');
    expect(bulkDeleteFa(4)).toBe('حذف ۴ تراکنش');
    expect(bulkDeleteAskFa(4, 0, 0)).toBe('۴ تراکنش پاک می‌شه. برای حذف دوباره بزن');
    expect(bulkDeleteAskFa(3, 2, 1)).toBe(
      '۳ تا از ۵ تراکنش پاک می‌شه؛ ۲ تا مال بقیه‌ست و می‌مونه؛ ۱ تاش به قسط یا قرض وصله و اون‌جا هم دیگه حساب نمی‌شه. برای حذف دوباره بزن',
    );
    expect(bulkDeletedFa(3, 0)).toBe('۳ تراکنش پاک شد');
    expect(bulkDeletedFa(3, 2)).toBe('۳ تراکنش پاک شد؛ ۲ تا مال بقیه بود و موند');
    expect(bulkCategoryTitleFa(1)).toBe('این تراکنش رو چی حساب کنم؟');
    expect(bulkCategoryTitleFa(12)).toBe('این ۱۲ تراکنش رو چی حساب کنم؟');
    expect(bulkCategoryCommitFa(12)).toBe('ثبت برای ۱۲ تراکنش');
    expect(bulkCategoryNotesFa(0, 0)).toEqual([]);
    expect(bulkCategoryNotesFa(1, 2)).toEqual([
      '۱ تاش تقسیم شده؛ کلش همین دسته حساب می‌شه.',
      '۲ تاش انتقال بین حساب‌هاست؛ با دستهٔ تازه دیگه انتقال حساب نمی‌شه.',
    ]);
    expect(BULK_NO_RULE_FA).toBe('فقط همین‌ها عوض می‌شن؛ برای مشابه‌ها از صفحهٔ خود تراکنش برو.');
    expect(bulkCategorisedFa(3, 'خواربار')).toBe('۳ تراکنش رفت توی «خواربار»');
  });
});

describe("the selection's two acts", () => {
  let state: typeof import('../src/state');
  let derived: typeof import('../src/derived');
  let ledger: typeof import('../src/ledger');
  let loans: typeof import('../src/loans');
  const now = 1_780_000_000_000;

  beforeEach(async () => {
    vi.resetModules();
    globalThis.indexedDB = new IDBFactory();
    state = await import('../src/state');
    derived = await import('../src/derived');
    ledger = await import('../src/ledger');
    loans = await import('../src/loans');
    (await import('../src/rules')).seedBuiltins(1);
  });

  /** Every table as it stands, without the stamps — which say when, not what. */
  const dump = (): Record<string, unknown[]> => Object.fromEntries(TABLES.map((t) => [t, structuredClone(state.rows(t))]));
  const load = (saved: Record<string, unknown[]>): void => state.batch(() => {
    for (const t of TABLES as readonly TableName[]) {
      const keep = new Set(saved[t].map((r) => (r as { id: string }).id));
      for (const r of state.rows(t)) if (!keep.has((r as { id: string }).id)) state.erase(t, (r as { id: string }).id);
      state.putAll(t, structuredClone(saved[t]) as never);
    }
  });
  const said = (): unknown => JSON.parse(JSON.stringify(dump(), (key, value) => (key === 'updatedAt' || key === 'createdAt' ? undefined : value)));
  const rowsNow = (): LedgerEntry[] => derived.ledger().entries;
  const byRef = (ref: string): LedgerEntry => rowsNow().find((e) => e.txn.ref === ref)!;

  /** A pasted message, a typed row, a typed row a loan counts, a split one, and one from another member. */
  async function seed(): Promise<{ sms: string; typed: string; lent: string; parts: string; theirs: string }> {
    const source = await ledger.addPastedSms('بانک سامان\nبرداشت مبلغ 2,000,000 ریال\nشماره پیگیری 771205', 'SAMAN', now - 3_600_000);
    const typed = ledger.addManualTxn(-3_000_000, 'cat_health', 'داروخانه', '', now - 7_200_000)!;
    const lent = ledger.addManualTxn(-9_000_000, 'cat_other', 'دستی به رضا', '', now - 9_000_000)!;
    const parts = ledger.addManualTxn(-6_000_000, 'cat_groceries', 'هایپر', '', now - 10_000_000)!;
    const person = loans.addLoanPerson('رضا', null, null)!;
    expect(loans.setLoanLink(byRef(lent), person)).toBe(true);
    expect(ledger.splitTxn(byRef(parts), [['cat_groceries', 4_000_000], ['cat_health', 2_000_000]])).toBe(true);
    const family: FamilyTxn = { id: 'txn:m1:abc', ownerMemberId: 'm1', sourceKind: 'sms', at: now - 5_000_000, day: 0, amountRial: -700_000, bank: 'BLU', merchant: 'اسنپ', updatedAt: 1, deleted: false, transfer: false };
    state.put('familyTxns', family);
    const sms = rowsNow().find((e) => e.txn.srcHash === source!.id)!.txn.ref;
    const theirs = rowsNow().find((e) => e.txn.ref.startsWith('f:'))!.txn.ref;
    expect(byRef(parts).split).toHaveLength(2);
    expect(derived.ledger().loanLinks.has(lent)).toBe(true);
    return { sms, typed, lent, parts, theirs };
  }

  it('a bulk delete is that many single deletes, and leaves what is not hers', async () => {
    const refs = await seed();
    const start = dump();
    const picked = [refs.sms, refs.typed, refs.lent, refs.theirs].map(byRef);

    const gone = ledger.deleteTxns(picked);
    expect(gone).toEqual([refs.sms, refs.typed, refs.lent]);
    const bulk = said();
    expect(rowsNow().map((e) => e.txn.ref).sort()).toEqual([refs.parts, refs.theirs].sort());

    load(start);
    for (const e of picked) ledger.deleteTxn(e);
    expect(said()).toEqual(bulk);
  });

  it('the undo brings every row back as it was, its link with it', async () => {
    const refs = await seed();
    const before = rowsNow();
    const manual = JSON.stringify(state.rows('manual').map(({ updatedAt, ...rest }) => rest));
    const gone = ledger.deleteTxns([refs.sms, refs.typed, refs.lent, refs.theirs].map(byRef));
    // The link is an answer of its own and stays through the delete: what it counted is simply not there.
    expect(state.rows('decisions').some((d) => d.kind === 'loan' && d.ref === refs.lent && !d.deleted)).toBe(true);

    ledger.restoreTxns(gone);
    expect(rowsNow()).toEqual(before);
    expect(JSON.stringify(state.rows('manual').map(({ updatedAt, ...rest }) => rest))).toBe(manual);
    expect(derived.ledger().loanLinks.has(refs.lent)).toBe(true);
  });

  it('one category over the picks is that many single filings, with no rule taught', async () => {
    const refs = await seed();
    // Money moved between two of her own accounts, which the ledger pairs as a transfer.
    const sent = await ledger.addPastedSms('بانک سامان\nانتقال مبلغ 50,000,000 ریال', 'SAMAN', now - 600_000);
    const received = await ledger.addPastedSms('واریز مبلغ 50,000,000 ریال', 'BLU', now - 540_000);
    const leg = rowsNow().find((e) => e.txn.srcHash === sent!.id)!.txn.ref;
    const other = rowsNow().find((e) => e.txn.srcHash === received!.id)!.txn.ref;
    expect([byRef(leg).transfer, byRef(other).transfer]).toEqual([true, true]);
    const start = dump();
    const picked = [refs.sms, refs.typed, refs.parts, refs.theirs, leg].map(byRef);
    const rules = state.rows('rules').length;

    ledger.categoriseMany(picked, 'cat_dining');
    const bulk = said();
    expect(picked.map((e) => byRef(e.txn.ref).categoryId)).toEqual(Array(5).fill('cat_dining'));
    // Filed as a spend, the leg is no transfer any more — and neither is the half it was paired with.
    expect([byRef(leg).transfer, byRef(other).transfer]).toEqual([false, false]);
    // The split row is whole again, and nothing was learnt for the rows like these.
    expect(byRef(refs.parts).split ?? []).toEqual([]);
    expect(state.rows('rules')).toHaveLength(rules);
    // The row it did not pick is where it was.
    expect(byRef(refs.lent).categoryId).toBe('cat_other');

    load(start);
    for (const e of picked) ledger.categorise(e, 'cat_dining', false);
    expect(said()).toEqual(bulk);
  });

  it('the picks are let go on the way out — the close control, the last row, or back', async () => {
    const pushed = vi.fn();
    const went = vi.fn();
    let back: () => void = () => {};
    vi.stubGlobal('history', { pushState: pushed, go: went });
    vi.stubGlobal('addEventListener', (type: string, listener: () => void) => { if (type === 'popstate') back = listener; });
    vi.resetModules();
    try {
      const ui = await import('../src/selectionUi');
      // The mode is one step of back, however many rows are in it.
      ui.setPicked(togglePick(ui.pickedNow(), 'a'));
      ui.setPicked(togglePick(ui.pickedNow(), 'b'));
      expect(pushed).toHaveBeenCalledTimes(1);
      // Letting the last row go leaves it, and gives that step back.
      ui.setPicked(togglePick(ui.pickedNow(), 'a'));
      ui.setPicked(togglePick(ui.pickedNow(), 'b'));
      expect(ui.pickedNow().size).toBe(0);
      expect(went).toHaveBeenCalledTimes(1);
      back(); // the browser settling the entry given back: nothing to leave
      // «انصراف».
      ui.setPicked(new Set(['c', 'd']));
      ui.clearPicked();
      expect(ui.pickedNow().size).toBe(0);
      expect(went).toHaveBeenCalledTimes(2);
      back();
      // The phone's back button: the picks go, and there is no second step to give back.
      ui.setPicked(new Set(['e']));
      back();
      expect(ui.pickedNow().size).toBe(0);
      expect(went).toHaveBeenCalledTimes(2);
      expect(pushed).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
