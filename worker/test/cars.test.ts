import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import SEED from '../src/carCatalog.json';
import BRAND_PAGE from './fixtures/hamrah-brand-irankhodro.html?raw';
import MODEL_PAGE from './fixtures/hamrah-model-peugeot206.html?raw';

/**
 * GET /cars, /cars/<brand>, /cars/<brand>/<model>: hamrah-mechanic's /carprice pages, read out of
 * their Next.js data. The fixtures are real pages captured 2026-12-04, trimmed to a handful of
 * brands, three models and five years; the brand list keeps the ids and names that carry stray
 * spaces ("bestune ", "کی ام سی ") and the non-ASCII id (škoda). The router throws on any URL it
 * does not know, so nothing here reaches the network.
 */

const ORIGIN = 'https://www.hamrah-mechanic.com/carprice';

type Routes = Record<string, () => Response>;

function stub(overrides: Routes = {}) {
  const routes: Routes = {
    [`${ORIGIN}/irankhodro/`]: () => new Response(BRAND_PAGE),
    [`${ORIGIN}/irankhodro/peugeot206/`]: () => new Response(MODEL_PAGE),
    ...overrides,
  };
  const fetched: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    fetched.push(url);
    const route = routes[url];
    if (route == null) throw new Error('unexpected fetch: ' + url);
    return route();
  });
  const cache = new Map<string, string>();
  vi.stubGlobal('caches', { default: {
    match: async (request: Request) => {
      const hit = cache.get(request.url);
      return hit == null ? undefined : new Response(hit, { headers: { 'content-type': 'application/json' } });
    },
    put: async (request: Request, response: Response) => { cache.set(request.url, await response.text()); },
  } });
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => { pending.push(p); } } as ExecutionContext;
  const get = async (path: string) => {
    const res = await worker.fetch(new Request(`https://rates.muchtoman.com${path}`), { ASSETS: {} as Fetcher }, ctx);
    await Promise.all(pending);
    return { res, body: await res.json() as Record<string, unknown> };
  };
  return { get, fetched, cache };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('GET /cars', () => {
  it('lists every brand by its id and Persian name, stray spaces gone', async () => {
    const { get } = stub();
    const { res, body } = await get('/cars');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=43200');
    expect(body.brands).toEqual([
      { id: 'irankhodro', name: 'ایران خودرو' },
      { id: 'saipa', name: 'سایپا' },
      { id: 'peugeot', name: 'پژو' },
      { id: 'škoda', name: 'اشکودا' },
      { id: 'bestune', name: 'بستیون' },
      { id: 'kmc', name: 'کی ام سی' },
      { id: 'max motor', name: 'مکث موتور' },
    ]);
  });

  it('fails with 502 and caches nothing when the page stops carrying its data', async () => {
    const { get, cache } = stub({ [`${ORIGIN}/irankhodro/`]: () => new Response('<html><body></body></html>') });
    const { res, body } = await get('/cars');
    expect(res.status).toBe(502);
    expect(body).toEqual({ code: 'unavailable' });
    expect(cache.size).toBe(0);
  });
});

describe('GET /cars/<brand>', () => {
  it("lists the brand's models with their year span", async () => {
    const { get } = stub();
    const { res, body } = await get('/cars/irankhodro');
    expect(res.status).toBe(200);
    expect(body.brand).toBe('ایران خودرو');
    expect(body.models).toEqual([
      { id: 'rd', name: 'پژو آردی', from: 1380, to: 1385 },
      { id: 'peugeot206', name: 'پژو 206', from: 1380, to: 1402 },
      { id: 'peugeot207', name: 'پژو 207', from: 1389, to: 1405 },
    ]);
  });

  it('answers 404 for a brand not on the list, without asking the source', async () => {
    const { get, fetched } = stub();
    const { res, body } = await get('/cars/not-a-brand');
    expect(res.status).toBe(404);
    expect(body).toEqual({ code: 'unknown' });
    expect(fetched).toEqual([`${ORIGIN}/irankhodro/`]); // the brand list, nothing else
  });

  it('answers 404, not 502, for a listed brand the source has no page for', async () => {
    const { get } = stub({ [`${ORIGIN}/%C5%A1koda/`]: () => new Response('not found', { status: 404 }) });
    const { res, body } = await get('/cars/%C5%A1koda');
    expect(res.status).toBe(404);
    expect(body).toEqual({ code: 'unknown' });
  });

  it('fetches a brand whose id needs encoding by its encoded path', async () => {
    const { get, fetched } = stub({ [`${ORIGIN}/max%20motor/`]: () => new Response(BRAND_PAGE) });
    const { res } = await get('/cars/max%20motor');
    expect(res.status).toBe(200);
    expect(fetched).toContain(`${ORIGIN}/max%20motor/`);
  });
});

describe('GET /cars/<brand>/<model>', () => {
  it('prices each year in whole Toman, with the trim the price is for', async () => {
    const { get } = stub();
    const { res, body } = await get('/cars/irankhodro/peugeot206');
    expect(res.status).toBe(200);
    expect(body.brand).toBe('ایران خودرو');
    expect(body.model).toBe('پژو 206');
    expect(body.years).toEqual([
      { year: 1402, trim: 'تیپ 3', toman: 2_250_000_000 },
      { year: 1401, trim: 'تیپ 2', toman: 2_050_000_000 },
      { year: 1398, trim: 'تیپ 2 نیمه فول', toman: 1_710_000_000 },
      { year: 1381, trim: 'تیپ 2', toman: 750_000_000 },
      { year: 1380, trim: 'تیپ 1', toman: 670_000_000 },
    ]);
  });

  it('leaves out a year with no price, a zero, or a fraction, rather than zeroing it', async () => {
    const page = MODEL_PAGE
      .replace('"marketPrice":2050000000', '"marketPrice":null')
      .replace('"marketPrice":1710000000', '"marketPrice":0')
      .replace('"marketPrice":750000000', '"marketPrice":750000000.5');
    const { get } = stub({ [`${ORIGIN}/irankhodro/peugeot206/`]: () => new Response(page) });
    const { body } = await get('/cars/irankhodro/peugeot206');
    expect((body.years as { year: number }[]).map((y) => y.year)).toEqual([1402, 1380]);
  });

  it('answers 404 for a model the brand does not list, without fetching its page', async () => {
    const { get, fetched } = stub();
    const { res } = await get('/cars/irankhodro/peugeot405');
    expect(res.status).toBe(404);
    expect(fetched).not.toContain(`${ORIGIN}/irankhodro/peugeot405/`);
  });

  it('answers 404 for a path deeper than a model', async () => {
    const { get, fetched } = stub();
    const { res } = await get('/cars/irankhodro/peugeot206/1402');
    expect(res.status).toBe(404);
    expect(fetched).toEqual([]);
  });

  it('fails with 502 when the source is down, and caches nothing for that model', async () => {
    const { get, cache } = stub({ [`${ORIGIN}/irankhodro/peugeot206/`]: () => new Response('x', { status: 503 }) });
    const { res } = await get('/cars/irankhodro/peugeot206');
    expect(res.status).toBe(502);
    expect([...cache.keys()].some((k) => k.endsWith('/peugeot206'))).toBe(false);
  });

  it('answers a second time from the edge cache, every level of it', async () => {
    const { get, fetched } = stub();
    await get('/cars/irankhodro/peugeot206');
    const calls = fetched.length;
    const { res, body } = await get('/cars/irankhodro/peugeot206');
    expect(res.status).toBe(200);
    expect((body.years as unknown[]).length).toBe(5);
    expect(fetched.length).toBe(calls);
  });
});

/**
 * GET /cars/catalog: the picker's lists in one answer. It starts from the list shipped with the
 * Worker and re-reads a dozen of the oldest brands behind a request once they are a week old.
 */
describe('GET /cars/catalog', () => {
  type Brand = { id: string; name: string; alt?: string[]; models: { id: string; name: string }[] };
  const DAY = 86_400_000;
  const at = (days: number) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(SEED.at + days * DAY); };

  it('answers the shipped list at once, names and aliases and no prices, and asks the source nothing while it is fresh', async () => {
    at(1);
    const { get, fetched, cache } = stub();
    const { res, body } = await get('/cars/catalog');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
    const brands = body.brands as Brand[];
    expect(brands.length).toBe(SEED.brands.length);
    const vw = brands.find((b) => b.id === 'volkswagen')!;
    expect(vw.name).toBe('فولکس');
    expect(vw.alt).toEqual(['vw', 'فولکس واگن']);
    expect(vw.models).toContainEqual({ id: 'id4', name: 'فولکس ID4' });
    // Brands and models and nothing else: no year span, no price, none of the refresh's own marks.
    expect(Object.keys(vw).sort()).toEqual(['alt', 'id', 'models', 'name']);
    expect(Object.keys(brands.find((b) => b.id === 'saipa')!).sort()).toEqual(['id', 'models', 'name']);
    expect(brands.every((b) => b.models.length > 0 && b.models.every((m) => Object.keys(m).sort().join() === 'id,name'))).toBe(true);
    expect(fetched).toEqual([]);
    expect(cache.size).toBe(0);
    // The whole picker in one answer has to stay a small one.
    expect(JSON.stringify(body).length).toBeLessThan(64 * 1024);
  });

  it('a week on, still answers at once, then re-reads the oldest brands behind the request', async () => {
    at(8);
    const down = () => new Response('x', { status: 503 });
    const { get, fetched } = stub({
      [`${ORIGIN}/%C5%A1koda/`]: () => new Response('not found', { status: 404 }),
      [`${ORIGIN}/saipa/`]: down,
      [`${ORIGIN}/peugeot/`]: () => new Response(BRAND_PAGE),
      [`${ORIGIN}/bestune/`]: down,
      [`${ORIGIN}/kmc/`]: down,
    });
    const first = (await get('/cars/catalog')).body.brands as Brand[];
    expect(first.length).toBe(SEED.brands.length);
    // Two failures running are the source down: «max motor», last in line, is left for next time.
    // The brand list first; then «škoda», new to the catalogue, ahead of the ones the seed already had.
    expect(fetched).toEqual(['irankhodro', '%C5%A1koda', 'irankhodro', 'saipa', 'peugeot', 'bestune', 'kmc'].map((b) => `${ORIGIN}/${b}/`));
    expect(fetched).not.toContain(`${ORIGIN}/max%20motor/`);

    const calls = fetched.length;
    const second = (await get('/cars/catalog')).body.brands as Brand[];
    // The source's own list is the list now: its seven brands, less the one it has no page for.
    expect(second.map((b) => b.id)).toEqual(['irankhodro', 'saipa', 'peugeot', 'bestune', 'kmc', 'max motor']);
    expect(second[0].models).toEqual([
      { id: 'rd', name: 'پژو آردی' }, { id: 'peugeot206', name: 'پژو 206' }, { id: 'peugeot207', name: 'پژو 207' },
    ]);
    // A brand whose page failed keeps the models it had.
    expect(second[1].models).toEqual(SEED.brands.find((b) => b.id === 'saipa')!.models);
    // Read today or put off till tomorrow, nothing is due: the second answer asked for nothing.
    expect(fetched.length).toBe(calls + 1); // «max motor», the one brand still a week old
  });

  it('keeps answering from the shipped list while the source is down', async () => {
    at(30);
    const { get, cache } = stub({ [`${ORIGIN}/irankhodro/`]: () => new Response('x', { status: 503 }) });
    for (let i = 0; i < 2; i++) {
      const { res, body } = await get('/cars/catalog');
      expect(res.status).toBe(200);
      expect((body.brands as Brand[]).length).toBe(SEED.brands.length);
    }
    expect(cache.size).toBe(0);
  });

  it('is not a brand: nothing lives under it', async () => {
    at(1);
    const { get } = stub();
    expect((await get('/cars/catalog/id4')).res.status).toBe(404);
  });
});
