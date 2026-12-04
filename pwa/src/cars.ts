/**
 * Cars.kt, one to one: a «خودرو» that names which car it is, priced at the market's used-car price —
 * the rates Worker's `/cars`, reached through the sync Worker's same-origin proxy as `/rates` is.
 *
 * Stored the way a wallet is: the link sits on the Holding (or the Wanted) and `amount` is the price,
 * rewritten whenever `/cars` quotes the car's year, so everything that counts her money reads a car as
 * it always has. An unpicked car keeps the figure she typed. A refresh that gets nothing changes
 * nothing: the last good price stays with its age (`pricedAt`), never a zero.
 *
 * ponytail: no daily price chart for a car, as in Cars.kt — add with it.
 */
import { setHoldings, readLimited, timeoutSignal } from './data';
import { bidi, faAgo, faDigits } from './format';
import { DAY_MS } from './jalali';
import type { CarLink, Holding, Wanted } from './model';
import { MAX_PLAUSIBLE_RIAL } from './sms';
import { batch, pref, setPref } from './state';

/** The catalogue's «خودرو», the one asset that can name a model. */
export const CAR_ID = 'car';

/** A brand or a model as `/cars` lists it; `from`/`to` are a model's year span, when the source has one. */
export interface CarOption { id: string; name: string; from?: number; to?: number }
export interface CarYear { year: number; trim: string; toman: number }
/** `/cars/<brand>/<model>`: one price per year, newest first. */
export interface CarYears { updatedAt: number; years: CarYear[] }

/** One `/cars` fetch per model, however many years and holdings share it. */
export const carPath = (car: CarLink): string => `${car.brand}/${car.model}`;

/** The models to ask `/cars` about: only cars she picked. A browser with no picked car asks nothing. */
export const carPaths = (holdings: Holding[], wanted: Wanted[]): string[] =>
  [...new Set([...holdings, ...wanted].flatMap((h) => (h.car ? [carPath(h.car)] : [])))];

/** `car` repriced from `prices`, with the price; null where they quote nothing for its year. */
export function carQuote(car: CarLink, prices: Map<string, CarYears>): [CarLink, number] | null {
  const quote = prices.get(carPath(car));
  const year = quote?.years.find((y) => y.year === car.year);
  return quote && year ? [{ ...car, trim: year.trim, pricedAt: quote.updatedAt }, year.toman] : null;
}

/** Every picked car at today's price; anything `prices` does not quote keeps the price it had. */
export function priceCars<T extends Holding | Wanted>(list: T[], prices: Map<string, CarYears>): T[] {
  return list.map((h) => {
    const q = h.car ? carQuote(h.car, prices) : null;
    return q ? { ...h, car: q[0], amount: q[1] } : h;
  });
}

// ---- fetching -------------------------------------------------------------------------------

const MAX_CARS_RESPONSE_BYTES = 256 * 1024;
const MAX_CAR_NAME = 64;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const whole = (v: unknown): number | undefined => (Number.isSafeInteger(v) && (v as number) > 0 ? v as number : undefined);

async function fetchCarsBody(ids: string[]): Promise<Record<string, unknown>> {
  const res = await fetch(['/cars', ...ids.map(encodeURIComponent)].join('/'), {
    headers: { Accept: 'application/json' }, signal: timeoutSignal(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return JSON.parse(await readLimited(res, MAX_CARS_RESPONSE_BYTES)) as Record<string, unknown>;
}

const options = (v: unknown): CarOption[] => (Array.isArray(v) ? v : []).flatMap((o: Record<string, unknown>) => {
  const id = str(o?.id);
  const name = str(o?.name).slice(0, MAX_CAR_NAME);
  if (!id || id.length > MAX_CAR_NAME || !name) return [];
  const from = whole(o.from);
  const to = whole(o.to);
  return [{ id, name, ...(from != null ? { from } : {}), ...(to != null ? { to } : {}) }];
});

export const fetchCarBrands = async (): Promise<CarOption[]> => options((await fetchCarsBody([])).brands);
export const fetchCarModels = async (brand: string): Promise<CarOption[]> => options((await fetchCarsBody([brand])).models);

/** A year with no positive, plausible price is dropped here, so nothing downstream can price at zero. */
export async function fetchCarYears(brand: string, model: string): Promise<CarYears> {
  const body = await fetchCarsBody([brand, model]);
  const updatedAt = whole(body.updatedAt);
  if (updatedAt == null) throw new Error('invalid cars timestamp');
  const years = (Array.isArray(body.years) ? body.years : []).flatMap((y: Record<string, unknown>) => {
    const year = whole(y?.year);
    const toman = whole(y?.toman);
    return year != null && toman != null && toman <= MAX_PLAUSIBLE_RIAL / 10
      ? [{ year, trim: str(y.trim).slice(0, MAX_CAR_NAME), toman }] : [];
  });
  return { updatedAt, years };
}

let refreshing = false;
/**
 * Each picked car's market price, one `/cars` fetch per model, beside every rates fetch (AppVm
 * refreshCars). A model that does not answer keeps its last price and its age: the source is one
 * site, and it can be down for days. Quiet — the row's own line says how old the price is.
 */
export async function refreshCars(): Promise<void> {
  const paths = carPaths(pref('holdings'), pref('wanted'));
  if (!paths.length || refreshing) return;
  refreshing = true;
  try {
    const prices = new Map<string, CarYears>();
    for (const path of paths) {
      const [brand, model] = path.split(/\/(.*)/s);
      try {
        prices.set(path, await fetchCarYears(brand, model));
      } catch (error) {
        console.warn('car prices failed', error);
      }
    }
    if (!prices.size) return;
    const held = priceCars(pref('holdings'), prices);
    const wanted = priceCars(pref('wanted'), prices);
    batch(() => {
      if (JSON.stringify(held) !== JSON.stringify(pref('holdings'))) setHoldings(held);
      if (JSON.stringify(wanted) !== JSON.stringify(pref('wanted'))) setPref('wanted', wanted);
    });
  } finally {
    refreshing = false;
  }
}

// ---- the words ------------------------------------------------------------------------------

/** The source's names mix scripts ("پژو 206", "Q4 e-tron"): Persian digits in a Persian name only. */
export const carText = (s: string): string => (/[؀-ۿ]/.test(s) ? faDigits(s) : bidi(s));

/** «پژو ۲۰۶ مدل ۱۴۰۲». */
export const carNameFa = (car: CarLink): string => `${carText(car.name)} مدل ${faDigits(String(car.year))}`;

/** A price under a day old is today's; anything older says how old, since today's did not come. */
export const carFresh = (car: CarLink, now: number): boolean => now - car.pricedAt < DAY_MS;

/** The row's second line: which car, and which figure is the one shown. */
export const carNoteFa = (car: CarLink, now: number): string =>
  (carFresh(car, now) ? `${carNameFa(car)}، قیمت بازار` : `${carNameFa(car)}، قیمت ${faAgo(car.pricedAt, now)}`);

/** The sheet's card, under the price. */
export const carStatusFa = (car: CarLink, now: number): string =>
  (carFresh(car, now) ? `قیمت بازار، ${faAgo(car.pricedAt, now)}` : `قیمت امروز نیومد؛ قیمت ${faAgo(car.pricedAt, now)} نشون داده می‌شه`);

/** Only when the source names a trim: hers may be worth more, and typing her own is the way to say so. */
export const carTrimFa = (trim: string): string => `قیمت برای ${carText(trim)}؛ اگه ماشینت تیپ بالاتریه، قیمت رو خودت بنویس.`;
