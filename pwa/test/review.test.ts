import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { getMeta, setMeta } from '../src/db';
import { commitHousehold, pref, requireSettled, setPref } from '../src/state';
import { sanitizeRates, snapshotDay } from '../src/data';
import { TOMAN_ID } from '../src/catalog';
import { DAY_MS } from '../src/jalali';

describe('ledger protections', () => {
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
