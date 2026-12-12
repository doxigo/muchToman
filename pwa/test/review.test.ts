import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { manualToRow } from '../src/derived';
import type { LedgerEntry } from '../src/model';
import { refundsFor } from '../src/refunds';
import { getMeta, setMeta } from '../src/db';
import { commitHousehold, pref, requireSettled, setPref } from '../src/state';
import { sanitizeRates, snapshotDay } from '../src/data';
import { TOMAN_ID } from '../src/catalog';
import { DAY_MS } from '../src/jalali';

const entry = (id: string, amountRial: number, day = 2) => ({
  txn: manualToRow({ id, amountRial, day, at: day, createdAt: 1, updatedAt: 1, deleted: false, note: '', merchant: '', accountId: null, categoryId: null }),
  duplicate: false, transfer: false, ownerMemberId: '',
} as LedgerEntry);

describe('ledger protections', () => {
  it('only credits an eligible refund once and limits the rest to the remaining expense', () => {
    const expense = entry('p', -100);
    const rows = [entry('a', 30), entry('b', 70), entry('large', 71), entry('old', 2, 1),
      { ...entry('dup', 1), duplicate: true }, { ...entry('move', 1), transfer: true },
      { ...entry('theirs', 1), ownerMemberId: 'other' }, entry('taken', 10)];
    const links = { 'm:a': 'm:p', 'm:taken': 'm:other' };
    const view = refundsFor(expense, rows, links);
    expect(view.netRial).toBe(70);
    expect(view.available.map((e) => e.txn.ref)).toEqual(['m:b']);
    expect(refundsFor(expense, rows, { ...links, 'm:b': 'm:p' }).netRial).toBe(0);
    expect(refundsFor(expense, rows, {}).netRial).toBe(100);
  });

  it('does not stamp stale sources into history', () => {
    const rates = { usd: 10, [TOMAN_ID]: 1, gold18: 20 };
    const stale = sanitizeRates({ updatedAt: DAY_MS, toman: rates, staleIds: ['usd', 'gold18', 'bad', 1] }).staleIds;
    expect(stale).toEqual(['usd', 'gold18']);
    const record = (typeId: string) => snapshotDay({}, {}, [{ typeId, amount: 1, id: '', label: '', wallet: null, excluded: false }],
      rates, DAY_MS, DAY_MS, {}, rates, Object.keys(rates), stale);
    expect(record('gold18')).toBeNull();
    expect(record(TOMAN_ID)).toMatchObject({ rates: {}, assets: {} });
  });

  it('aborts ownership changes together with a failed session write', async () => {
    await setMeta('session', { member: 'old' });
    await setMeta('pending-pair', { member: 'new' });
    setPref('name', 'old');
    await requireSettled();
    await expect(commitHousehold(() => setPref('name', 'new'), { invalid: () => {} })).rejects.toThrow();
    expect(pref('name')).toBe('old');
    expect(await getMeta('session')).toEqual({ member: 'old' });
    expect(await getMeta('pending-pair')).toEqual({ member: 'new' });
    await commitHousehold(() => setPref('name', 'new'), { member: 'new' });
    expect(pref('name')).toBe('new');
    expect(await getMeta('session')).toEqual({ member: 'new' });
    expect(await getMeta('pending-pair')).toBeUndefined();
  });
});
