/**
 * Cars.kt, one to one: a «خودرو» that names which car it is, priced at the market's used-car price —
 * the rates Worker's `/cars`, reached through the sync Worker's same-origin proxy as `/rates` is.
 *
 * Stored the way a wallet is: the link sits on the Holding (or the Wanted) and `amount` is the price,
 * rewritten whenever `/cars` quotes the car's year, so everything that counts her money reads a car as
 * it always has. An unpicked car keeps the figure she typed. A refresh that gets nothing changes
 * nothing: the last good price stays with its age (`pricedAt`), never a zero.
 *
 * Two things are fetched, on two clocks. The catalogue — every brand and its models, no prices —
 * is one answer kept in this browser (`carCatalog`) and asked for again a week later, and only from
 * a car's own sheet, so a browser with no car never asks. The prices are a model's years, fresh
 * each time: when she taps a model in the picker, and beside every rates fetch for cars she picked.
 *
 * ponytail: no daily price chart for a car, as in Cars.kt — add with it.
 */
import { setHoldings, readLimited, timeoutSignal } from './data';
import { bidi, faAgo, faDigits } from './format';
import { DAY_MS } from './jalali';
import type { CarBrand, CarCatalog, CarLink, CarOption, Holding, Wanted } from './model';
import { MAX_PLAUSIBLE_RIAL } from './sms';
import { batch, pref, setPref } from './state';

/** The catalogue's «خودرو», the one asset that can name a model. */
export const CAR_ID = 'car';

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

const named = (o: Record<string, unknown> | null): CarOption | null => {
  const id = str(o?.id);
  const name = str(o?.name).slice(0, MAX_CAR_NAME);
  return !id || id.length > MAX_CAR_NAME || !name ? null : { id, name };
};
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v : []);

/** `/cars/catalog`: every brand with its models. A brand with nothing under it has nothing to pick. */
export async function fetchCarCatalog(): Promise<CarBrand[]> {
  const brands = list((await fetchCarsBody(['catalog'])).brands).flatMap((b): CarBrand[] => {
    const brand = named(b);
    const models = list(b?.models).flatMap((m) => named(m) ?? []);
    const alt = list(b?.alt).flatMap((a) => str(a).slice(0, MAX_CAR_NAME) || []);
    return brand && models.length ? [{ ...brand, alt, models }] : [];
  });
  if (!brands.length) throw new Error('empty car catalogue');
  return brands;
}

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

// ---- the catalogue, kept ----------------------------------------------------------------------

/** New models come a few times a year; a week keeps the list honest without asking on every open. */
export const CAR_CATALOG_AGE_MS = 7 * DAY_MS;

/** Nothing kept yet, a week old, or stamped in the future by a clock that has since been set back. */
export const carCatalogStale = (kept: CarCatalog | null, now: number): boolean =>
  !kept?.brands.length || now - kept.fetchedAt >= CAR_CATALOG_AGE_MS || kept.fetchedAt > now;

let asking: Promise<CarCatalog | null> | null = null;
/**
 * The picker's lists: what is kept, when that is under a week old; otherwise one `/cars/catalog`,
 * kept for next time. A fetch that fails gives back what was kept, quietly — an old list still
 * picks a car — and null only when there has never been one. Called from a car's sheet and nowhere
 * else, so a browser with no car never asks.
 */
export function wantCarCatalog(now = Date.now()): Promise<CarCatalog | null> {
  const kept = pref('carCatalog');
  if (!carCatalogStale(kept, now)) return Promise.resolve(kept);
  asking ??= fetchCarCatalog().then((brands) => {
    const fresh = { fetchedAt: now, brands };
    setPref('carCatalog', fresh);
    return fresh;
  }, (error) => {
    console.warn('car catalogue failed', error);
    return kept?.brands.length ? kept : null;
  }).finally(() => { asking = null; });
  return asking;
}

// ---- finding a car ----------------------------------------------------------------------------

/**
 * What a name is matched by: lower case, Latin digits, Persian letters for their Arabic twins, no
 * accents or hamzas («آ» is «ا», «š» is «s»), nothing that is not a letter or a digit, and a doubled
 * letter once — so «ID.4», «id 4» and «ID4» are one key, «آئودی» answers to «ائودی», and «passat»
 * finds the source's own «pasat».
 */
export const carKey = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '')
  .replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ة/g, 'ه')
  .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 0xf))
  .replace(/[^\p{L}\p{N}]|ـ/gu, '')
  .replace(/(\p{L})\1+/gu, '$1');

/** A Latin letter's name, as it is written when a model is said aloud: «آی‌دی ۴», «سی‌اس ۳۵». */
const LETTER_FA: Record<string, string> = {
  a: 'ای', b: 'بی', c: 'سی', d: 'دی', e: 'ای', f: 'اف', g: 'جی', h: 'اچ', i: 'آی', j: 'جی', k: 'کی', l: 'ال', m: 'ام',
  n: 'ان', o: 'او', p: 'پی', q: 'کیو', r: 'آر', s: 'اس', t: 'تی', u: 'یو', v: 'وی', w: 'دبلیو', x: 'ایکس', y: 'وای', z: 'زد',
};
/** «فولکس ID4» as «فولکس آی‌دی ۴»: runs of up to three Latin letters read out; a word («cross») is left. */
const carSpelled = (name: string): string | null => (/[a-z]/i.test(name)
  ? carKey(name.replace(/[a-z]+/gi, (run) => (run.length <= 3 ? [...run.toLowerCase()].map((c) => LETTER_FA[c]).join('') : run)))
  : null);

/** The catalogue with each name's keys worked out once, not on every letter she types. */
export type CarIndex = { brand: CarBrand; keys: string[]; models: { model: CarOption; keys: string[] }[] }[];
export const carIndex = (brands: CarBrand[]): CarIndex => brands.map((brand) => ({
  brand,
  keys: [brand.name, brand.id, ...brand.alt].map(carKey),
  models: brand.models.map((model) => {
    const spelled = carSpelled(model.name);
    return { model, keys: [carKey(model.name), carKey(model.id), ...(spelled ? [spelled] : [])] };
  }),
}));

/** A row of the answer: a brand to open (`model` null), or a model to price. */
export interface CarHit { brand: CarBrand; model: CarOption | null }
const MAX_CAR_HITS = 40;

/**
 * Brands and models that answer to `query`, by Persian name, Latin id, a brand's other names or a
 * model spelled out — across every brand, so «ID4» finds the car without knowing it is a فولکس.
 * Brands first; then models whose name starts with what she typed and models that hold it anywhere;
 * failing both, those that hold each word somewhere between the model and its brand («vw id4», «۲۰۶ پژو»).
 * A model listed under two brands (پراید is سایپا's too) is given once. `within` keeps to one brand's
 * models. Nothing for an empty query: the caller shows its own list.
 */
export function searchCars(index: CarIndex, query: string, within?: string): CarHit[] {
  const needle = carKey(query);
  if (!needle) return [];
  const words = query.trim().split(/\s+/).map(carKey).filter(Boolean);
  const has = (keys: string[], part: string) => keys.some((k) => k.includes(part));
  const brands: [number, CarHit][] = [];
  const models: [number, CarHit][] = [];
  const seen = new Set<string>();
  for (const b of index) {
    if (within != null && b.brand.id !== within) continue;
    if (within == null && has(b.keys, needle)) {
      brands.push([b.keys.some((k) => k.startsWith(needle)) ? 0 : 1, { brand: b.brand, model: null }]);
    }
    for (const m of b.models) {
      const rank = m.keys.some((k) => k.startsWith(needle)) ? 0
        : has(m.keys, needle) ? 1
        : words.length > 1 && words.some((w) => has(m.keys, w)) && words.every((w) => has(m.keys, w) || has(b.keys, w)) ? 2
        : -1;
      const same = `${m.model.id}\n${m.model.name}`;
      if (rank < 0 || seen.has(same)) continue;
      seen.add(same);
      models.push([rank, { brand: b.brand, model: m.model }]);
    }
  }
  const ranked = (hits: [number, CarHit][]) => hits.sort((a, b) => a[0] - b[0]).map(([, hit]) => hit);
  // Word by word is the fallback: short words («آی», «دی», «۴») sit inside too many other names.
  const whole = models.filter(([rank]) => rank < 2);
  return [...ranked(brands), ...ranked(whole.length ? whole : models).slice(0, MAX_CAR_HITS)];
}

// ---- the words ------------------------------------------------------------------------------

/**
 * The source's names mix scripts («پژو 206», «فولکس ID4», «Q4 e-tron»): a number standing alone in a
 * Persian name takes Persian digits, one that is part of a Latin name («ID4», «X22») stays as written.
 */
export const carText = (s: string): string => (/[؀-ۿ]/.test(s)
  ? s.split(' ').map((word) => (/[a-z]/i.test(word) ? word : faDigits(word))).join(' ')
  : bidi(s));

/** «پژو ۲۰۶ مدل ۱۴۰۲». */
export const carNameFa = (car: CarLink): string => `${carText(car.name)} مدل ${faDigits(String(car.year))}`;

/** «۱۱ ماشین», under a brand in the picker. */
export const carCountFa = (models: number): string => `${faDigits(String(models))} ماشین`;

/** A price under a day old is today's; anything older says how old, since today's did not come. */
export const carFresh = (car: CarLink, now: number): boolean => now - car.pricedAt < DAY_MS;

/** The row's second line: which car, and which figure is the one shown. */
export const carNoteFa = (car: CarLink, now: number): string =>
  (carFresh(car, now) ? `${carNameFa(car)}، قیمت روز بازار` : `${carNameFa(car)}، قیمت ${faAgo(car.pricedAt, now)}`);

/** The sheet's card, under the price. */
export const carStatusFa = (car: CarLink, now: number): string =>
  (carFresh(car, now) ? `قیمت روز بازار، ${faAgo(car.pricedAt, now)} به‌روز شد` : `قیمت امروز نیومد؛ قیمت ${faAgo(car.pricedAt, now)} نشون داده می‌شه`);

/** What «خودکار» does, said under the choice while she is still typing the figure herself. */
export const CAR_AUTO_FA = 'با «خودکار»، قیمت روز بازار برای مدل و سال ماشینت میاد و خودش به‌روز می‌شه.';

/** Only when the source names a trim: hers may be worth more, and typing her own is the way to say so. */
export const carTrimFa = (trim: string): string => `قیمت برای ${carText(trim)}؛ اگه ماشینت تیپ بالاتریه، «دستی» رو بزن و قیمت رو خودت بنویس.`;
