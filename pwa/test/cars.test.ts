/**
 * CarsTest: a car that names its model takes the market's price; one that does not is the figure she
 * typed, exactly as before.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CAR_CATALOG_AGE_MS, carCatalogStale, carIndex, carKey, carNameFa, carNoteFa, carPaths, carStatusFa, carText, carTrimFa, priceCars,
  refreshCars, searchCars, wantCarCatalog,
} from '../src/cars';
import type { CarYears } from '../src/cars';
import { configureWealth, currentTotals, setCar, setHolding } from '../src/data';
import { DAY_MS } from '../src/jalali';
import type { CarBrand, CarLink, Holding, Wanted } from '../src/model';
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
    // Not the prices and not the catalogue: only a car's own sheet ever asks for that.
    expect(asked).toEqual([]);
    expect(pref('carCatalog')).toBeNull();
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
    expect(carNoteFa(car.car!, now)).toBe('پژو ۲۰۶ مدل ۱۴۰۲، قیمت روز بازار');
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
    expect(carStatusFa({ ...peugeot, pricedAt: now - 3_600_000 }, now)).toBe('قیمت روز بازار، ۱ ساعت پیش به‌روز شد');
    expect(carTrimFa('تیپ 3')).toBe('قیمت برای تیپ ۳؛ اگه ماشینت تیپ بالاتریه، «دستی» رو بزن و قیمت رو خودت بنویس.');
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

/** The cases both matchers are held to (CarsTest reads the same file). */
const SEARCH = JSON.parse(readFileSync(join(__dirname, '../../app/src/test/resources/cars/search.json'), 'utf8')) as {
  brands: CarBrand[]; cases: { q: string; within?: string; want: string[] }[]; keys: [string, string][];
};

describe('finding a car', () => {
  it('folds case, digits, spacing, accents and doubled letters into one key', () => {
    for (const [given, key] of SEARCH.keys) expect(carKey(given), given).toBe(key);
  });

  it('finds a brand or a model by its Persian name, its Latin one, an alias or its letters spelled out, across brands', () => {
    const index = carIndex(SEARCH.brands);
    expect(SEARCH.cases.length).toBeGreaterThan(60);
    for (const { q, within, want } of SEARCH.cases) {
      const got = searchCars(index, q, within).map((hit) => (hit.model ? `${hit.brand.id}/${hit.model.id}` : hit.brand.id));
      expect(got, `«${q}»${within ? ` in ${within}` : ''}`).toEqual(want);
    }
  });

  it('writes a number in a Latin name as the car does, and one standing alone in Persian digits', () => {
    expect(carText('پژو 206')).toBe('پژو ۲۰۶');
    expect(carText('فولکس ID4')).toBe('فولکس ID4');
    expect(carText('ام وی ام X22')).toBe('ام وی ام X22');
    expect(carText('تیپ 2 نیمه فول')).toBe('تیپ ۲ نیمه فول');
    expect(carNameFa({ brand: 'volkswagen', model: 'id4', year: 2024, name: 'فولکس ID4', trim: 'پیور', pricedAt: now })).toBe('فولکس ID4 مدل ۲۰۲۴');
  });
});

describe('the car catalogue, kept', () => {
  const brands = SEARCH.brands;
  beforeEach(() => { setPref('carCatalog', null); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is asked for once, kept, and read back without a fetch until it is a week old', async () => {
    const asked = serve({ updatedAt: 1, brands });
    const first = await wantCarCatalog(now);
    expect(asked).toEqual(['/cars/catalog']);
    expect(first).toEqual({ fetchedAt: now, brands });
    expect(pref('carCatalog')).toEqual(first);

    expect(await wantCarCatalog(now + CAR_CATALOG_AGE_MS - 1)).toEqual(first);
    expect(asked.length).toBe(1);
    expect(carCatalogStale(first, now + CAR_CATALOG_AGE_MS - 1)).toBe(false);
    expect(carCatalogStale(first, now + CAR_CATALOG_AGE_MS)).toBe(true);
    // A clock set back since it was kept would otherwise keep it for ever.
    expect(carCatalogStale(first, now - 1)).toBe(true);
    expect(carCatalogStale(null, now)).toBe(true);
  });

  it('a week old, is fetched again and replaced', async () => {
    setPref('carCatalog', { fetchedAt: now - CAR_CATALOG_AGE_MS, brands: brands.slice(0, 1) });
    const asked = serve({ updatedAt: 2, brands });
    const got = await wantCarCatalog(now);
    expect(asked).toEqual(['/cars/catalog']);
    expect(got?.brands.length).toBe(brands.length);
    expect(pref('carCatalog')).toEqual({ fetchedAt: now, brands });
  });

  it('a refresh that fails keeps the old list, quietly; with none kept there is nothing, and nothing is stored', async () => {
    const old = { fetchedAt: now - 30 * DAY_MS, brands: brands.slice(0, 2) };
    for (const [body, status] of [[{ code: 'unavailable' }, 502], [{ updatedAt: 3, brands: [] }, 200], [{ brands: [{ id: 'x', name: 'بی‌مدل', models: [] }] }, 200]] as const) {
      setPref('carCatalog', old);
      serve(body, status);
      expect(await wantCarCatalog(now)).toEqual(old);
      expect(pref('carCatalog')).toEqual(old);

      setPref('carCatalog', null);
      expect(await wantCarCatalog(now)).toBeNull();
      expect(pref('carCatalog')).toBeNull();
    }
  });

  it('a car linked before the catalogue existed is priced by the same path, list or no list', async () => {
    // Exactly what an older build stored: the ids, the year, the name. No catalogue is consulted.
    const stored = JSON.parse('{"typeId":"car","amount":2000000000,"excluded":false,"wallet":null,"label":"","id":"c","car":{"brand":"irankhodro","model":"peugeot206","year":1402,"name":"پژو 206","trim":"تیپ 2","pricedAt":1}}') as Holding;
    setPref('holdings', [stored]);
    setPref('wanted', []);
    const asked = serve(quote);
    await refreshCars();
    expect(asked).toEqual(['/cars/irankhodro/peugeot206']);
    expect(pref('holdings')[0].amount).toBe(2_250_000_000);
    expect(pref('carCatalog')).toBeNull();
  });
});
