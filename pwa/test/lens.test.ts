/**
 * AssetLensTest: خانه's «به دلار» card read in coins or grams of gold. The dollar's own figures stay
 * pinned, unchanged, in data.test.ts.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import {
  LENS_UNITS, assetLens, assetLensSpokenFa, configureWealth, lensAmountFa, lensChangeFa, lensNoHistoryFa, lensNoRateFa,
  lensUnitOf, lensWords, setOverride,
} from '../src/data';
import { DAY_MS } from '../src/jalali';
import type { Holding, Rates } from '../src/model';
import { pref, setPref } from '../src/state';

const COIN = lensUnitOf('coin_emami');
const GOLD = lensUnitOf('gold18');

describe('the total in coins and gold', () => {
  it('divides by today\'s rate, truncated and never a bare zero', () => {
    // 1.2499 billion at 100 million a coin is 12.499 coins: «۱۲٫۴», never rounded up to «۱۲٫۵».
    const coin = assetLens({}, {}, 100, 1_249_900_000, 100_000_000)!;
    expect(coin.amount).toBeCloseTo(12.499, 9);
    expect(lensAmountFa(coin.amount)).toBe('۱۲٫۴');
    // 5 billion at 7 million a gram is 714.28… grams.
    expect(lensAmountFa(assetLens({}, {}, 100, 5e9, 7e6)!.amount)).toBe('۷۱۴٫۲');
    expect(lensAmountFa(3)).toBe('۳');
    // Under one, two places; under a hundredth, words rather than «۰».
    expect(lensAmountFa(0.0499)).toBe('۰٫۰۴');
    expect(lensAmountFa(0.004)).toBe('کمتر از ۰٫۰۱');
  });

  it('runs the 30-day comparison on the asset\'s own recorded rate', () => {
    // Day 70: 100 Toman at 10 a coin = 10 coins. Today: 108 Toman at 12 a coin = 9 coins.
    const lens = assetLens({ 65: 90, 70: 100 }, { 70: 10 }, 100, 108, 12)!;
    expect(lens.amount).toBeCloseTo(9, 9);
    expect(lens.change!.sinceDay).toBe(70);
    expect(lens.change!.wealth).toBeCloseTo(8, 9);
    expect(lens.change!.dollar).toBeCloseTo(20, 9);
    expect(lens.change!.real).toBeCloseTo(-10, 9);
    expect(assetLensSpokenFa(COIN, lens)).toBe(
      'به سکه: ۹ سکه امامی، ۱۰٪ کمتر از ۳۰ روز پیش. دارایی‌ات ۸ درصد بیشتر، نرخ سکه ۲۰ درصد بیشتر. برای گزارش دارایی باز کن');
  });

  it('without the base day\'s rate keeps the count, drops the comparison, and says why', () => {
    // A neighbour's rate is never borrowed.
    const lens = assetLens({ 70: 100 }, { 69: 10, 71: 10 }, 100, 108, 12)!;
    expect(lens.amount).toBeCloseTo(9, 9);
    expect(lens.change).toBeNull();
    expect(assetLens({ 70: 100 }, {}, 100, 108, 12)!.change).toBeNull();
    expect(lensNoHistoryFa(GOLD)).toBe('نرخ ۳۰ روز پیش طلای ۱۸ رو نداریم؛ برای همین مقایسه‌ای نیست.');
    expect(assetLensSpokenFa(GOLD, lens)).toBe(
      'به طلا: ۹ گرم طلای ۱۸. نرخ ۳۰ روز پیش طلای ۱۸ رو نداریم؛ برای همین مقایسه‌ای نیست. برای گزارش دارایی باز کن');
  });

  it('with no rate today says so in words, never a zero', () => {
    for (const rate of [null, undefined, 0, NaN]) expect(assetLens({ 70: 100 }, { 70: 10 }, 100, 108, rate)).toBeNull();
    expect(lensNoRateFa(COIN)).toBe('نرخ امروز سکه امامی رو نداریم؛ به سکه حساب نشد.');
    expect(assetLensSpokenFa(COIN, null)).toBe('به سکه: نرخ امروز سکه امامی رو نداریم؛ به سکه حساب نشد. برای گزارش دارایی باز کن');
  });

  it('leaves the dollar card saying what it always said', () => {
    expect(lensUnitOf('silver')).toBe(LENS_UNITS[0]);
    expect(LENS_UNITS.map((u) => [u.id, u.fa])).toEqual([['usd', 'دلار'], ['coin_emami', 'سکه امامی'], ['gold18', 'گرم طلای ۱۸']]);
    expect(LENS_UNITS[0].title).toBe('به دلار');
    expect(LENS_UNITS[0].rateFa).toBe('نرخ دلار');
    expect(lensChangeFa(-10)).toEqual(['۱۰٪', 'کمتر از ۳۰ روز پیش']);
    expect(lensChangeFa(4.2)).toEqual(['۴٫۲٪', 'بیشتر از ۳۰ روز پیش']);
    expect(lensChangeFa(0.04)).toEqual(['بدون تغییر', 'در ۳۰ روز گذشته']);
    expect(lensWords(8)).toBe('۸ درصد بیشتر');
    expect(lensWords(-2.5)).toBe('۲٫۵ درصد کمتر');
    expect(lensWords(0)).toBe('بدون تغییر');
  });

  it('records the coin and the gram every day, held or not', () => {
    const now = Date.now();
    const today = String(Math.trunc(now / DAY_MS));
    const usd: Holding = { typeId: 'usd', amount: 100, excluded: false, wallet: null, label: '', id: 'u' };
    configureWealth({ bankToman: () => null });
    const rates: Rates = { updatedAt: now, toman: { usd: 75_000, coin_emami: 100_000_000, gold18: 7_000_000 }, coins: [] };
    setPref('rates', rates);
    setPref('overrides', {});
    setPref('history', {});
    setPref('rateHistory', {});
    setPref('assetRates', {});
    setPref('holdings', [usd]);
    setPref('wanted', []);
    setOverride('usd', null); // any edit records the day
    expect(pref('assetRates')).toEqual({ coin_emami: { [today]: 100_000_000 }, gold18: { [today]: 7_000_000 } });
  });
});

describe('the choice', () => {
  it('persists, and is dollars until she picks', async () => {
    vi.resetModules();
    globalThis.indexedDB = new IDBFactory();
    let state = await import('../src/state');
    await state.load();
    expect(state.pref('lensUnit')).toBe('usd');
    state.setPref('lensUnit', 'gold18');
    await state.settled();
    vi.resetModules();
    state = await import('../src/state');
    await state.load();
    expect(state.pref('lensUnit')).toBe('gold18');
  });
});
