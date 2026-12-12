import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { BONBAST_MAP, TGJU_MAP } from '../src/index';
import { PARSIAN_SOOT } from '../src/checks';

/**
 * Fixture tests for the /rates assembly and every upstream adapter behind it. Each fixture
 * pins today's real response shape (bonbast's token dance, tgju's Rial widget, the two tgju
 * HTML pages, bitpin, CoinGecko); the router throws on any URL it does not know, so the
 * suite is provably hermetic — no test can reach the network. Magnitudes are the 2026-08
 * market values checks.test.ts uses, chosen so every plausibility invariant passes.
 */

// App-id -> Toman, the one source of truth both fiat fixtures are derived from. bonbast
// quotes these directly; the tgju widget quotes them ×10 (Rial).
const TOMAN: Record<string, number> = {
  usd: 187_000,
  eur: 218_000,
  gbp: 252_000,
  nok: 18_500,
  try: 4_540,
  aed: 50_900,
  cad: 136_000,
  gold18: 17_800_000,
  gold_mesghal: 77_100_000,
  coin_emami: 210_000_000,
  coin_bahar: 205_000_000,
  coin_nim: 115_000_000,
  coin_rob: 65_000_000,
  coin_gerami: 33_000_000,
};

const withCommas = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// tgju stamps rows in Tehran local time; a fresh stamp keeps the stale-note suffix out of
// the sources strings no matter when this suite runs.
const tehranStamp = () => {
  const d = new Date(Date.now() + 3.5 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
};

const bonbastJson = () =>
  Object.fromEntries(Object.entries(BONBAST_MAP).map(([id, field]) => [field, withCommas(TOMAN[id])]));

const tgjuWidgetJson = () => ({
  response: {
    indicators: Object.entries(TGJU_MAP).map(([id, name]) => ({
      name,
      p: withCommas(TOMAN[id] * 10), // Rial
      updated_at: tehranStamp(),
    })),
  },
});

// Silver page: one row per attribute spelling, because the adapter must match both —
// silver rows really do flip between them fetch to fetch. Prices are Rial (10× Toman);
// the second nf cell is the day's change wrapped in a span, which the price regex must skip.
const silverPage = () =>
  '<html><table>' +
  '<tr data-market-row="silver_999"><td class="nf">2,700,000</td><td class="nf"><span>1</span></td></tr>' +
  '<tr nameslug="silver_925"><td class="nf">2,500,000</td><td class="nf"><span>1</span></td></tr>' +
  '</table></html>';

// A local copy of the slug rule (سکه-پارسیان-<grams>-<remainder> in Persian digits), so a
// change to the production rule shows up as a fixture mismatch rather than being copied in.
const FA = '۰۱۲۳۴۵۶۷۸۹';
const fa = (s: string) => s.replace(/\d/g, (d) => FA[Number(d)]);
const parsianSlug = (soot: number) =>
  `سکه-پارسیان-${fa(String(Math.floor(soot / 1000)))}-${fa(String(soot % 1000).padStart(3, '0'))}`;
const parsianTomanPrice = (soot: number) => soot * 17_800 * 1.1 + 400_000; // gold + fixed اجرت
const parsianPage = (sizes: readonly number[]) =>
  '<html><table>' +
  sizes
    .map((soot) =>
      `<tr nameslug="${parsianSlug(soot)}"><td class="nf">` +
      `${withCommas(Math.round(parsianTomanPrice(soot) * 10))}</td>` + // Rial
      '<td class="nf"><span>1</span></td></tr>')
    .join('') +
  '</table></html>';

const PARSIAN_URL = `https://www.tgju.org/${encodeURIComponent('قیمت-سکه-پارسیان')}`;

const MOFID_URL = 'https://www.emofid.com/funds/atieh/';
// The page as it ships: the funds sit in a script string, every quote escaped, the page's own
// fund first, then the rest, then that fund's NAV history. Figures are Rial, read 2026-11-26.
const mofidFund = (slug: string, type: string, cancelNav: number | null) =>
  `{"code":"12217","enTitle":"${slug}","title":"x","type":"${type}","icon":"/${slug}.svg"` +
  (cancelNav == null ? '' : `,"cancelNav":${cancelNav},"subscriptionNav":${cancelNav + 400}`) +
  ',"aum":1}';
const mofidPage = (funds: string[]) =>
  '<html><script>self.__next_f.push([1,"' +
  (`7:{"fund":${funds[0]},"list":[${funds.slice(1).join(',')}],` +
    '"history":[{"localDate":"1405/9/3","cancelNav":55185,"subscriptionNav":54768}]}')
    .replaceAll('"', '\\"') +
  '"])</script></html>';
const MOFID_FUNDS_PAGE = [
  mofidFund('atieh', 'صدور ابطالی', 54_768),
  mofidFund('pishtaz', 'صدور ابطالی', 246_760),
  mofidFund('tavan', 'صدور ابطالی', 30_469),
  mofidFund('tavan-leveraged', 'قابل معامله', 98_024),
  mofidFund('ayar', 'قابل معامله', 695_113),
];

type Routes = Record<string, () => Response | Promise<Response>>;

// Keys are the fetched URL with its query string stripped; every URL the Worker can reach
// during /rates must be here, and an unmatched one throws so no test can touch the network.
const defaultRoutes = (): Routes => ({
  'https://bonbast.com/': () =>
    new Response('<html>$.post({ param: "tok123" })</html>', {
      headers: { 'set-cookie': 'session=abc; Path=/' },
    }),
  'https://bonbast.com/json': () => Response.json(bonbastJson()),
  'https://api.tgju.org/v1/widget/tmp': () => Response.json(tgjuWidgetJson()),
  'https://www.tgju.org/gold-chart': () => new Response(silverPage()),
  [PARSIAN_URL]: () => new Response(parsianPage(PARSIAN_SOOT)),
  [MOFID_URL]: () => new Response(mofidPage(MOFID_FUNDS_PAGE)),
  'https://api.bitpin.ir/v1/mkt/markets/': () =>
    Response.json({
      results: [
        { code: 'BTC_IRT', price: '12,062,000,000', currency1: { title_fa: 'بیت کوین' } },
        { code: 'USDT_IRT', price: '187,500', currency1: { title_fa: 'تتر' } },
        { code: 'ETH_USDT', price: '1' }, // not an _IRT market; must be ignored
      ],
    }),
  'https://api.coingecko.com/api/v3/coins/markets': () =>
    Response.json([
      {
        id: 'bitcoin',
        symbol: 'btc',
        name: 'Bitcoin',
        current_price: 64_500,
        image: 'https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png',
      },
      {
        id: 'ethereum',
        symbol: 'eth',
        name: 'Ethereum',
        current_price: 3_300,
        image: 'https://coin-images.coingecko.com/coins/images/279/large/ethereum.png',
      },
    ]),
  'https://api.coingecko.com/api/v3/coins/list': () => Response.json([]),
  'https://apiv2.nobitex.ir/market/stats': () =>
    Response.json({
      status: 'ok',
      stats: {
        'btc-rls': { isClosed: false, latest: '120610000000' }, // Rial
        'eth-rls': { isClosed: false, latest: '6175000000' },
        'usdt-rls': { isClosed: false, latest: '1874500' },
        'busd-rls': { isClosed: true, latest: '0' }, // delisted, still listed
        'eth-usdt': { isClosed: false, latest: '3300' }, // not Rial
      },
    }),
  'https://api.kucoin.com/api/v1/market/allTickers': () =>
    Response.json({
      data: { ticker: [{ symbol: 'BTC-USDT', last: '64500' }, { symbol: 'ETH-USDT', last: '3300' }] },
    }),
  'https://www.okx.com/api/v5/market/tickers': () =>
    Response.json({ data: [{ instId: 'BTC-USDT', last: '64500' }, { instId: 'ETH-USDT', last: '3300' }] }),
  'https://api.tetherland.com/currencies': () =>
    Response.json({ data: { currencies: { USDT: { price: 187_400 } } } }),
  'https://api.github.com/repos/doxigo/muchToman/releases/latest': () =>
    Response.json({ tag_name: 'v9.9.9', body: '<!--fa-->سلام<!--/fa-->', assets: [] }),
});

const unavailable = () => new Response('x', { status: 503 });

type RatesBody = {
  staleIds: string[];
  toman: Record<string, number | undefined>;
  coins: { id: string; name: string; icon: string }[];
  sources: Record<string, string>;
};

/**
 * Installs the fetch router (with per-test route overrides), a fresh cache map — a shared
 * one would serve test 1's cached /rates body to test 2 — and a waitUntil collector.
 */
function setup(overrides: Routes = {}) {
  const routes = { ...defaultRoutes(), ...overrides };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    const route = routes[url.split('?')[0]];
    if (!route) throw new Error('unexpected fetch: ' + url);
    return route();
  });

  // Buffered bodies rather than stored Response clones (download.test.ts keeps clones): the
  // 304 path cancels the cached body it will not send, and under node's spec-faithful
  // streams a tee-branch cancel never resolves while its sibling clone sits unread in the
  // map. A fresh Response per match has no sibling to wait on.
  const cache = new Map<string, { body: string; status: number; headers: Headers }>();
  const pending: Promise<unknown>[] = [];
  vi.stubGlobal('caches', { default: {
    match: async (request: Request) => {
      const hit = cache.get(request.url);
      return hit && new Response(hit.body, { status: hit.status, headers: hit.headers });
    },
    put: async (request: Request, response: Response) => {
      cache.set(request.url, {
        body: await response.text(),
        status: response.status,
        headers: new Headers(response.headers),
      });
    },
  } });

  const env = { ASSETS: {} as Fetcher };
  const ctx = { waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } } as ExecutionContext;

  const request = (headers: HeadersInit = {}) =>
    worker.fetch(new Request('https://rates.muchtoman.com/rates', { headers }), env, ctx);
  const rates = async () => {
    const res = await request();
    return { res, body: (await res.json()) as RatesBody };
  };
  return { cache, pending, request, rates };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GET /rates', () => {
  it('assembles the happy path via bonbast, tgju pages, bitpin, and CoinGecko', async () => {
    const { rates } = setup();
    const { res, body } = await rates();

    expect(res.status).toBe(200);
    expect(res.headers.get('etag')).not.toBeNull();
    expect(res.headers.get('cache-control')).toContain('max-age');

    expect(body.toman.usd).toBe(187_000);
    expect(body.toman.gold18).toBe(17_800_000);
    expect(body.toman.silver_999).toBe(270_000); // Rial fixture ÷ 10
    expect(body.toman.parsian_100).toBeCloseTo(100 * 17_800 * 1.1 + 400_000, 0);
    expect(body.toman.parsian).toBeCloseTo((1000 * 17_800 * 1.1 + 400_000) / 1000, 0);

    // Tehran quote preferred over the USD cross; ETH has no IRT market, so it crosses.
    expect(body.toman.btc).toBe(12_062_000_000);
    expect(body.toman.eth).toBe(3_300 * 187_000);

    expect(body.sources.fiat_gold_coins).toBe('ok, 14/14 rows via bonbast');
    expect(body.sources.silver.startsWith('ok via tgju, 2/2')).toBe(true);
    expect(body.sources.crypto_toman.startsWith('ok via bitpin')).toBe(true);
    expect(body.sources.plausibility).not.toContain('btc');
    expect(body.sources.plausibility).not.toContain('usd');

    expect(body.coins.length).toBe(2);
    const bitcoin = body.coins.find((coin) => coin.id === 'btc');
    expect(bitcoin?.name).toBe('بیت کوین'); // bitpin's Persian name over the catalogue's
    expect(bitcoin?.icon.startsWith('https://rates.muchtoman.com/coin-icon?path=')).toBe(true);
  });

  it('falls back to tgju when bonbast is down, dividing its Rial quotes by 10', async () => {
    const { rates } = setup({
      'https://bonbast.com/': unavailable,
      'https://bonbast.com/json': unavailable,
    });
    const { body } = await rates();

    expect(body.toman.usd).toBe(187_000); // from the 1,870,000 Rial fixture
    expect(body.sources.fiat_gold_coins).toMatch(/^ok, 14\/14 rows via tgju \(tried first: bonbast/);
  });

  it('marks only stale fills when TGJU also quotes fresh rows', async () => {
    const { rates } = setup({
      'https://bonbast.com/json': () => Response.json({ ...bonbastJson(), gol18: null, mithqal: null }),
      'https://api.tgju.org/v1/widget/tmp': () => {
        const widget = tgjuWidgetJson();
        for (const r of widget.response.indicators) {
          if (r.name === TGJU_MAP.gold18 || r.name === TGJU_MAP.usd) r.updated_at = '2024-01-01 10:00:00';
        }
        return Response.json(widget);
      },
    });
    expect((await rates()).body.staleIds).toEqual(['gold18']);
  });

  it('fills what bonbast left out from tgju and counts it, keeping bonbast for the rest', async () => {
    const { rates } = setup({
      'https://bonbast.com/json': () => {
        const json: Record<string, string> = bonbastJson();
        delete json.gol18;
        delete json.mithqal;
        json.emami1 = '—'; // garbled
        json.usd1 = '187,100'; // a bonbast-only number, to show which source each row came from
        return Response.json(json);
      },
    });
    const { body } = await rates();

    expect(body.toman.usd).toBe(187_100);
    expect(body.toman.gold18).toBe(17_800_000);
    expect(body.toman.gold_mesghal).toBe(77_100_000);
    expect(body.toman.coin_emami).toBe(210_000_000);
    expect(body.sources.fiat_gold_coins).toBe('ok, 14/14 rows via bonbast, 3 of them filled in from tgju');
  });

  it('records an implausible bonbast dollar as failed and advances to tgju', async () => {
    const { rates } = setup({
      'https://bonbast.com/json': () => Response.json({ ...bonbastJson(), usd1: '4,200' }),
    });
    const { body } = await rates();

    expect(body.toman.usd).toBe(187_000);
    expect(body.sources.fiat_gold_coins).toMatch(/^ok, 14\/14 rows via tgju \(tried first: bonbast/);
    expect(body.sources.fiat_gold_coins).toContain('implausible');
  });

  it('drops USD-crossed coins but keeps Tehran quotes when the whole fiat chain is down', async () => {
    const { rates } = setup({
      'https://bonbast.com/': unavailable,
      'https://bonbast.com/json': unavailable,
      'https://api.tgju.org/v1/widget/tmp': unavailable,
    });
    const { res, body } = await rates();

    expect(res.status).toBe(200); // silver, parsian, and bitpin still answered
    expect(body.toman.usd).toBeUndefined();
    expect(body.toman.eth).toBeUndefined(); // no dollar to cross through
    expect(body.toman.btc).toBe(12_062_000_000); // bitpin needs no dollar
    expect(body.sources.fiat_gold_coins.startsWith('failed:')).toBe(true);
  });

  it('sets the Tehran chain aside when gold sides with the dollar against its USDT', async () => {
    const { rates } = setup({
      'https://api.bitpin.ir/v1/mkt/markets/': () =>
        Response.json({
          results: [ // quoting Rial: every price 10x, USDT still inside the dollar band
            { code: 'BTC_IRT', price: '120,620,000,000' },
            { code: 'USDT_IRT', price: '1,875,000' },
            { code: 'DOGE_IRT', price: '300,000' }, // Tehran-only: nothing referees it
          ],
        }),
    });
    const { body } = await rates();

    expect(body.toman.usd).toBe(187_000);
    expect(body.toman.gold18).toBe(17_800_000);
    expect(body.toman.btc).toBe(64_500 * 187_000); // the USD side, as if bitpin were down
    expect(body.toman.usdt).toBeUndefined();
    expect(body.toman.doge).toBeUndefined();
    expect(body.sources.plausibility).toContain('usdt');
    expect(body.sources.crypto_toman).toContain('set aside');
  });

  it('names a tgju page whose markup stopped matching without zeroing anything', async () => {
    const { rates } = setup({
      'https://www.tgju.org/gold-chart': () => new Response('<html><table></table></html>'),
    });
    const { body } = await rates();

    expect(body.toman.silver_999).toBeUndefined();
    expect(body.sources.silver.startsWith('failed:')).toBe(true);
    expect(body.sources.silver).toContain('no rows matched');
    expect(body.toman.usd).toBe(187_000); // independent chains
  });

  it('publishes what a partial Parsian page matched and counts it against the ask', async () => {
    const { rates } = setup({
      [PARSIAN_URL]: () => new Response(parsianPage([100, 1000])),
    });
    const { body } = await rates();

    expect(body.toman.parsian_100).toBeCloseTo(parsianTomanPrice(100), 0);
    expect(body.toman.parsian_1000).toBeCloseTo(parsianTomanPrice(1000), 0);
    expect(body.toman.parsian_1500).toBeUndefined();
    // Two matched rows plus the derived per-سوت rate, against fifteen sizes + 1 asked for.
    expect(body.sources.parsian_coins).toBe('ok via tgju, 3/16 rows');
  });

  it('prices Mofid\'s redeemable funds at the redemption NAV and leaves its ETFs to the bourse', async () => {
    const { body } = await setup().rates();

    expect(body.toman.fund_mofid_atieh).toBe(5_476.8); // 54,768 Rial, not the 55,168 it is issued at
    expect(body.toman.fund_mofid_pishtaz).toBe(24_676);
    expect(body.toman.fund_mofid_tavan).toBe(3_046.9); // توان عادی, not «tavan-leveraged» after it
    expect(Object.keys(body.toman).filter((id) => id.startsWith('fund_'))).toHaveLength(3);
    expect(body.sources.mofid_funds).toBe('ok via emofid, 3/7 funds');
  });

  it('leaves out a fund that ships without a price rather than lending it the next one\'s', async () => {
    const { rates } = setup({
      [MOFID_URL]: () => new Response(mofidPage([
        mofidFund('atieh', 'صدور ابطالی', null),
        mofidFund('ayar', 'قابل معامله', 695_113),
        mofidFund('omid', 'صدور ابطالی', 117_809),
      ])),
    });
    const { body } = await rates();

    expect(body.toman.fund_mofid_atieh).toBeUndefined();
    expect(body.toman.fund_mofid_omid).toBe(11_780.9);
  });

  it('names the fund page going down without taking anything else with it', async () => {
    const { rates } = setup({ [MOFID_URL]: () => new Response('nope', { status: 503 }) });
    const { body } = await rates();

    expect(body.sources.mofid_funds).toBe('failed: HTTP 503');
    expect(body.toman.fund_mofid_atieh).toBeUndefined();
    expect(body.toman.usd).toBe(187_000);
  });

  it('answers 304 to a matching if-none-match and writes one versioned cache entry', async () => {
    const { cache, pending, request, rates } = setup();
    const { res } = await rates();
    const etag = res.headers.get('etag');
    expect(etag).not.toBeNull();

    const revalidated = await request({ 'if-none-match': etag as string });
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe('');
    expect(revalidated.headers.get('etag')).toBe(etag);

    await Promise.all(pending.splice(0));
    expect(cache.size).toBe(1);
    expect([...cache.keys()][0]).toContain('__cache/rates/');
  });

  it('builds once for simultaneous misses and never clones a Response across callers', async () => {
    // workerd refuses I/O on a Response from another request's context, and a waiter cloning
    // the first caller's Response is exactly that.
    vi.spyOn(Response.prototype, 'clone').mockImplementation(() => {
      throw new Error('Cannot perform I/O on behalf of a different request');
    });
    let tokenDances = 0;
    const { rates } = setup({
      'https://bonbast.com/': () => {
        tokenDances++;
        return new Response('<html>$.post({ param: "tok123" })</html>');
      },
    });
    const [a, b] = await Promise.all([rates(), rates()]);

    expect(tokenDances).toBe(1);
    expect(a.body.toman.usd).toBe(187_000);
    expect(b.body.toman.usd).toBe(187_000);
  });

  it('asks KuCoin the moment CoinGecko fails, not after the slowest chain', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let kucoinAsked = false;
    const { rates } = setup({
      'https://bonbast.com/': async () => {
        await held;
        return unavailable();
      },
      'https://api.coingecko.com/api/v3/coins/markets': unavailable,
      'https://api.kucoin.com/api/v1/market/allTickers': () => {
        kucoinAsked = true;
        return Response.json({ data: { ticker: [{ symbol: 'ETH-USDT', last: '3300' }] } });
      },
    });
    const answer = rates();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(kucoinAsked).toBe(true); // while the fiat chain is still out

    release();
    const { body } = await answer;
    expect(body.toman.eth).toBe(3_300 * 187_000);
    expect(body.sources.crypto_pricing).toContain('via kucoin');
  });

  it('prices every coin from nobitex when bitpin is down, not just tetherland\'s USDT', async () => {
    const { rates } = setup({
      'https://api.bitpin.ir/v1/mkt/markets/': unavailable,
      'https://api.coingecko.com/api/v3/coins/markets': unavailable,
      'https://api.kucoin.com/api/v1/market/allTickers': unavailable,
      'https://www.okx.com/api/v5/market/tickers': unavailable,
    });
    const { body } = await rates();

    expect(body.toman.eth).toBe(617_500_000);
    expect(body.toman.btc).toBe(12_061_000_000);
    expect(body.toman.usdt).toBe(187_450);
    expect(body.toman.busd).toBeUndefined();
    expect(body.sources.crypto_toman).toBe('ok via nobitex (tried first: bitpin: HTTP 503)');
  });

  it('keeps «تتر» for Tether when bitpin is down and CoinGecko names it in latin', async () => {
    const { rates } = setup({
      'https://api.bitpin.ir/v1/mkt/markets/': unavailable,
      'https://api.coingecko.com/api/v3/coins/markets': () =>
        Response.json([{ id: 'tether', symbol: 'usdt', name: 'Tether', current_price: 1, image: '' }]),
    });
    const { body } = await rates();

    expect(body.coins.find((coin) => coin.id === 'usdt')?.name).toBe('تتر');
  });

  it('cross-rates through OKX when CoinGecko and KuCoin are both down', async () => {
    const { rates } = setup({
      'https://api.coingecko.com/api/v3/coins/markets': () => new Response('{}', { status: 429 }),
      'https://api.kucoin.com/api/v1/market/allTickers': unavailable,
    });
    const { body } = await rates();

    expect(body.toman.eth).toBe(3_300 * 187_000);
    expect(body.sources.crypto_pricing).toContain('via okx (tried first: kucoin: HTTP 503)');
  });

  it('runs the build under waitUntil, so a caller giving up does not cancel it', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const { cache, pending, rates } = setup({
      'https://www.tgju.org/gold-chart': async () => {
        await held;
        return new Response(silverPage());
      },
    });
    const answer = rates();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pending.length).toBe(1); // registered before any upstream has finished

    release();
    expect((await answer).res.status).toBe(200);
    await Promise.all(pending.splice(0));
    expect(cache.size).toBe(1);
  });
});
