import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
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
