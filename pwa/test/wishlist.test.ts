/**
 * WishlistTest: «می‌خوام بخرم» priced every day, counted nowhere, and moved into her holdings by «خریدمش».
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { TOMAN_ID } from '../src/catalog';
import { assetShareItems, configureWealth, currentList, currentTotals, setOverride } from '../src/data';
import { DAY_MS } from '../src/jalali';
import type { Holding, Rates, Wanted } from '../src/model';
import { paidGain } from '../src/paid';
import { pref, setPref } from '../src/state';
import { buyWanted, moveWanted, removeWanted, setWanted, wantedMissingFa, wantedMovedFa, wantedTotals } from '../src/wishlist';

const H = (typeId: string, amount: number, extra: Partial<Holding> = {}): Holding =>
  ({ typeId, amount, excluded: false, wallet: null, label: '', id: '', ...extra });
const rates = (updatedAt: number, toman: Record<string, number>): Rates => ({ updatedAt, toman, coins: [] });

const coins: Wanted = { typeId: 'coin_bahar', amount: 10, label: '', id: 'w1' };
const car: Wanted = { typeId: 'car', amount: 2_000_000_000, label: 'پژو ۲۰۷', id: 'w2' };
const held = [H('usd', 100, { id: 'u' })];

describe('the wishlist', () => {
  const now = Date.now();
  const today = String(Math.trunc(now / DAY_MS));
  beforeEach(() => {
    configureWealth({ bankToman: () => null });
    setPref('rates', rates(now, { usd: 75_000, coin_bahar: 90_000_000 }));
    setPref('overrides', {});
    setPref('history', {});
    setPref('rateHistory', {});
    setPref('assetRates', {});
    setPref('holdings', held);
    setPref('wanted', []);
  });

  it('the total, the history and the family share never see it, but its rate is recorded', () => {
    const share = () => assetShareItems(pref('holdings'), { usd: 75_000, coin_bahar: 90_000_000, [TOMAN_ID]: 1 }, [], [], [], [], []);
    const before = { list: currentList(), totals: currentTotals(), share: share() };
    setWanted(coins);
    setWanted(car);
    expect(pref('wanted')).toEqual([coins, car]);
    expect(currentList()).toEqual(before.list);
    expect(currentTotals()).toEqual(before.totals);
    expect(share()).toEqual(before.share);

    setOverride('usd', null); // any edit records the day
    expect(pref('history')).toEqual({ [today]: 7_500_000 });
    expect(pref('rateHistory')).toEqual({ [today]: 75_000 });
    // The coins' rate is charted; a car has no market rate to keep.
    expect(pref('assetRates')).toEqual({ coin_bahar: { [today]: 90_000_000 } });
  });

  it('its own sum leaves out what has no rate and names it, never a zero', () => {
    const t = wantedTotals([coins, { typeId: 'btc', amount: 1, label: '', id: 'b' }], { coin_bahar: 90_000_000 });
    expect(t).toEqual({ toman: 900_000_000, missing: ['btc'] });
    expect(wantedMissingFa('بیت‌کوین')).toBe('نرخ بیت‌کوین پیدا نشد و توی جمع این فهرست نیومده.');
  });

  it('bought, it becomes a holding of its own with what it cost, and leaves the list', () => {
    const [holdings, wanted] = moveWanted(held, [coins, car], coins, 9_500_000_000, 99, false, 'h1');
    expect(wanted).toEqual([car]);
    expect(holdings.slice(0, -1)).toEqual(held);
    const h = holdings.at(-1)!;
    expect(h).toEqual(H('coin_bahar', 10, { id: 'h1', paidRial: 9_500_000_000, boughtOn: 99, paidFor: 10 }));
    // Bought for 950 million, worth 900 today.
    expect(paidGain(h, 90_000_000, {}, null)!.toman).toBeCloseTo(-50_000_000, 6);

    // A car keeps her name for it; its price is a valuation, so the figure covers no amount.
    const [withCar, rest] = moveWanted(held, [car], car, 20_000_000_000, 99, true, 'h2');
    expect(withCar.at(-1)).toEqual(H('car', 2_000_000_000, { label: 'پژو ۲۰۷', id: 'h2', paidRial: 20_000_000_000, boughtOn: 99, paidFor: null }));
    expect(rest).toEqual([]);

    // The price left empty: a holding with no purchase figure, which is what she said.
    const [noPrice] = moveWanted([], [coins], coins, null, 99, false, 'h3');
    expect(noPrice[0].paidRial).toBeNull();
    expect(noPrice[0].paidFor).toBeNull();
    expect(wantedMovedFa('سکه بهار آزادی')).toBe('سکه بهار آزادی رفت توی دارایی‌هات');

    // Through the store: both lists move together, and the total now counts it.
    setWanted(coins);
    buyWanted(coins, 9_500_000_000, 99);
    expect(pref('wanted')).toEqual([]);
    expect(pref('holdings').map((x) => [x.typeId, x.paidRial, x.boughtOn, x.paidFor])).toEqual([['usd', undefined, undefined, undefined],
      ['coin_bahar', 9_500_000_000, 99, 10]]);
    expect(currentTotals().toman).toBe(7_500_000 + 900_000_000);
    setWanted(car);
    removeWanted('w2');
    expect(pref('wanted')).toEqual([]);
  });

  it('an older store has an empty list, and the backup carries it both ways', async () => {
    setPref('wanted', undefined as unknown as Wanted[]);
    expect(pref('wanted')).toEqual([]);

    setWanted(coins);
    const { browserPayload, restoredSnapshot } = await import('../src/backup');
    const { prefs } = await browserPayload();
    expect(prefs.wanted).toEqual([coins]);
    const back = restoredSnapshot({ pwa: 1, prefs, tables: {} }, { prefs: { wanted: [car] }, tables: {} });
    expect(back.prefs.wanted).toEqual([coins]);
    // A file from before the list restores as none, not as this browser's leftovers.
    const before = Object.fromEntries(Object.entries(prefs).filter(([k]) => k !== 'wanted'));
    expect(restoredSnapshot({ pwa: 1, prefs: before, tables: {} }, { prefs: { wanted: [car] }, tables: {} }).prefs.wanted).toBeUndefined();
  });
});
