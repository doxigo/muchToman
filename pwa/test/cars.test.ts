/**
 * CarsTest: a car that names its model takes the market's price; one that does not is the figure she
 * typed, exactly as before.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { carNoteFa, carPaths, carStatusFa, carTrimFa, priceCars, refreshCars } from '../src/cars';
import type { CarYears } from '../src/cars';
import { configureWealth, currentTotals, setCar, setHolding } from '../src/data';
import { DAY_MS } from '../src/jalali';
import type { CarLink, Holding, Wanted } from '../src/model';
import { pref, setPref } from '../src/state';
import { buyWanted, moveWanted } from '../src/wishlist';

const H = (typeId: string, amount: number, extra: Partial<Holding> = {}): Holding =>
  ({ typeId, amount, excluded: false, wallet: null, label: '', id: '', ...extra });

const now = Date.now();
const peugeot: CarLink = { brand: 'irankhodro', model: 'peugeot206', year: 1402, name: 'پژو 206', trim: 'تیپ 2', pricedAt: now - 5 * DAY_MS };
const quote: CarYears = {
  updatedAt: now - 3_600_000,
  years: [{ year: 1402, trim: 'تیپ 3', toman: 2_250_000_000 }, { year: 1401, trim: 'تیپ 3', toman: 2_050_000_000 }],
};

/** `/cars/<brand>/<model>` answering `body`, every URL asked for kept. */
function serve(body: unknown, status = 200): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(body), { status });
  }));
  return asked;
}

describe('car prices', () => {
  beforeEach(() => {
    configureWealth({ bankToman: () => null });
    setPref('rates', { updatedAt: now, toman: { usd: 100_000 }, coins: [] });
    setPref('overrides', {});
    setPref('history', {});
    setPref('holdings', []);
    setPref('wanted', []);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('an old car holding is read, counted and left alone exactly as before — and asks /cars nothing', async () => {
    const old = [H('car', 1.5e9, { label: 'پراید' })];
    setPref('holdings', old);
    setPref('wanted', [{ typeId: 'car', amount: 3e9, label: '', id: 'w' }]);
    expect(currentTotals()).toEqual({ toman: 1.5e9, missing: [] });
    expect(carPaths(pref('holdings'), pref('wanted'))).toEqual([]);
    const asked = serve(quote);
    await refreshCars();
    expect(asked).toEqual([]);
    expect(pref('holdings')).toEqual(old);
    expect(priceCars(old, new Map([['irankhodro/peugeot206', quote]]))).toEqual(old);
  });

  it('a picked car takes its year\'s market price, one fetch per model', async () => {
    setPref('holdings', [H('car', 2e9, { id: 'c', car: peugeot }), H('usd', 10, { id: 'u' })]);
    setPref('wanted', [{ typeId: 'car', amount: 1.9e9, label: '', id: 'w', car: { ...peugeot, year: 1401 } }]);
    const asked = serve(quote);
    await refreshCars();
    expect(asked).toEqual(['/cars/irankhodro/peugeot206']);
    // Catalogue order puts the dollar first; the car is found by its key.
    const car = pref('holdings').find((h) => h.id === 'c')!;
    expect(car.amount).toBe(2_250_000_000);
    expect(car.car).toEqual({ ...peugeot, trim: 'تیپ 3', pricedAt: quote.updatedAt });
    expect(pref('wanted')[0].amount).toBe(2_050_000_000);
    expect(currentTotals()).toEqual({ toman: 2_251_000_000, missing: [] });
    expect(carNoteFa(car.car!, now)).toBe('پژو ۲۰۶ مدل ۱۴۰۲، قیمت بازار');
  });

  it('a car the market quotes nothing for keeps its last price and says how old, never zero', async () => {
    const held = [H('car', 2e9, { id: 'c', car: peugeot })];
    for (const [body, status] of [
      [{ code: 'unavailable' }, 502], // /cars down
      [{ ...quote, years: [{ year: 1401, trim: '', toman: 2_050_000_000 }] }, 200], // the year gone
      [{ ...quote, years: [{ year: 1402, trim: '', toman: 0 }] }, 200], // no price is no price
    ] as const) {
      setPref('holdings', held);
      serve(body, status);
      await refreshCars();
      expect(pref('holdings')).toEqual(held);
      expect(currentTotals()).toEqual({ toman: 2e9, missing: [] });
    }
    expect(carNoteFa(peugeot, now)).toBe('پژو ۲۰۶ مدل ۱۴۰۲، قیمت ۵ روز پیش');
    expect(carStatusFa(peugeot, now)).toBe('قیمت امروز نیومد؛ قیمت ۵ روز پیش نشون داده می‌شه');
    expect(carStatusFa({ ...peugeot, pricedAt: now - 3_600_000 }, now)).toBe('قیمت بازار، ۱ ساعت پیش');
    expect(carTrimFa('تیپ 3')).toBe('قیمت برای تیپ ۳؛ اگه ماشینت تیپ بالاتریه، قیمت رو خودت بنویس.');
  });

  it('picked, the link is stored; typed over, it goes', () => {
    setCar('c', 'car', peugeot, 2e9);
    expect(pref('holdings')).toEqual([H('car', 2e9, { id: 'c', car: peugeot })]);
    setHolding('c', 'car', 1.8e9);
    expect(pref('holdings')).toEqual([H('car', 1.8e9, { id: 'c' })]);
    expect('car' in pref('holdings')[0]).toBe(false);
  });

  it('wanted, «خریدمش» carries the model across', () => {
    const wish: Wanted = { typeId: 'car', amount: 2_250_000_000, label: 'ماشین بعدی', id: 'w', car: peugeot };
    const [holdings, wanted] = moveWanted([], [wish], wish, 22_500_000_000, 99, true, 'h');
    expect(wanted).toEqual([]);
    expect(holdings[0].car).toEqual(peugeot);
    expect(holdings[0].paidFor).toBeNull();

    setPref('wanted', [wish]);
    buyWanted(wish, 22_500_000_000, 99);
    expect(pref('wanted')).toEqual([]);
    expect(pref('holdings')[0]).toMatchObject({ typeId: 'car', amount: 2_250_000_000, label: 'ماشین بعدی', car: peugeot });
    expect(carPaths(pref('holdings'), pref('wanted'))).toEqual(['irankhodro/peugeot206']);
  });
});
