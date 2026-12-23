/**
 * muchtoman-rates — prices plus read-only public-wallet balance lookup.
 *
 *   { "updatedAt": 1785000000000, "toman": { "usd": 187000, "gold18": 17886329, ... } }
 *
 * The phone does nothing but multiply, so every unit conversion and every source quirk is
 * dealt with here.
 *
 *   fiat / gold / coins   bonbast.com (Toman)  ->  tgju.org (Rial, /10)
 *   crypto                bitpin -> nobitex -> tetherland (Toman, real Tehran price)
 *                         -> coingecko -> kucoin -> okx (USD, x the dollar rate)
 *                         (each fallback starts with the source ahead of it, not after)
 *   cars (GET /cars only) hamrah-mechanic.com (Toman), one page per level, on demand
 *
 * GET /rates/official is the same answer for the edition Bazaar and Myket carry, whose rules take
 * currency, gold and coin prices from official sources only: eghtesadnews.com, then estjt.ir for
 * gold and coins, in place of the first chain, no silver, and everything after it the same (see
 * fetchOfficialFiat).
 *
 * Two independent chains, because they fail independently — and they referee each other
 * before anything is published: the dollar against the USDT-Toman market, gold against the
 * dollar, مثقال / silver / سکه / پارسیان against gold and against each other, and crypto's
 * Tehran prices against its USD prices (see checks.ts for every band and its dated
 * reasoning). A price that fails a check is dropped and named in `sources` — never zeroed,
 * never silently passed through.
 *
 * Names and prices are two different jobs, and only coingecko does both. A price is never
 * held back for want of a name: when the catalogue is the thing that is down, prices still
 * go out and the phone keeps the names and logos it already has.
 */

import {
  agreesWithin,
  applyPlausibility,
  bodyEtag,
  btcUsdVerdict,
  CRYPTO_CROSS_MAX_RATIO,
  deriveParsianPerSoot,
  type Drop,
  etagMatches,
  formatDrops,
  MOFID_FUNDS,
  mofidFundNavs,
  PARSIAN_SOOT,
  reservedTomanIds,
  staleNote,
  tgjuStampMs,
  TokenBucket,
  usdBandVerdict,
} from './checks';
import CAR_SEED from './carCatalog.json';
import QUIPS from './quips.json';

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const TTL_SECONDS = 600; // 10 minutes; these markets do not move meaningfully faster.
// v4: entries now carry an ETag; older cached bodies without one must miss after deploy.
const RATES_CACHE_VERSION = 'checked-rates-v4';
const PUBLIC_ORIGIN = 'https://rates.muchtoman.com';
// Per source, not per build: a chain runs at most two sources back to back (bonbast's token
// dance shares one deadline, and KuCoin starts the moment CoinGecko fails), so a cold build
// answers inside ~6 s, under the sync proxy's 8 s abort and the app's 10 s. At 8 s each, a
// hanging fiat chain alone ran 24 s and every caller gave up on it.
// ponytail: fixed budgets sized to two-deep chains; a shared build deadline if one grows a third.
const UPSTREAM_TIMEOUT_MS = 3_000;
const WALLET_UPSTREAM_TIMEOUT_MS = 5_000;
// APK downloads are bounded on time-to-headers only. A whole-body deadline here used to cut
// slow Iranian connections off mid-file — 30 MB at 2 Mbit/s is about two minutes, and the
// abort killed the tee'd cache fill with it. Once GitHub has answered with headers, the body
// takes as long as it takes.
const APK_HEADERS_TIMEOUT_MS = 30_000;
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_HTML_BYTES = 4 * 1024 * 1024;
const MAX_WALLET_REQUEST_BYTES = 4 * 1024;
const MAX_ICON_BYTES = 1024 * 1024;
const MAX_APK_BYTES = 128 * 1024 * 1024;
const MAX_ERROR_MESSAGE_CHARS = 500;
const COINGECKO_ICON_ORIGIN = 'https://coin-images.coingecko.com';

/** Where the app's own APKs come from — the source of the update note in /rates. */
const REPO = 'doxigo/muchToman';
const APK_PATH = '/download';

/** How many coins the picker offers, by market cap. */
const COIN_LIMIT = 250;

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

type JsonRecord = Record<string, unknown>;

class BodyTooLargeError extends Error {}

function asRecord(value: unknown): JsonRecord {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, MAX_ERROR_MESSAGE_CHARS);
}

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = UPSTREAM_TIMEOUT_MS,
): Promise<Response> {
  return fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(timeoutMs) });
}

async function cancelBody(body: ReadableStream<Uint8Array> | null): Promise<void> {
  if (body != null) await body.cancel().catch(() => undefined);
}

async function readTextLimited(
  body: ReadableStream<Uint8Array> | null,
  headers: Headers,
  maxBytes: number,
): Promise<string> {
  const declared = headers.get('content-length');
  if (declared != null) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > maxBytes) {
      await cancelBody(body);
      throw new BodyTooLargeError();
    }
  }
  if (body == null) return '';

  const reader = body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new BodyTooLargeError();
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join('');
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

async function readBytesLimited(
  body: ReadableStream<Uint8Array> | null,
  headers: Headers,
  maxBytes: number,
): Promise<ArrayBuffer> {
  const declared = headers.get('content-length');
  if (declared != null) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > maxBytes) {
      await cancelBody(body);
      throw new BodyTooLargeError();
    }
  }
  if (body == null) return new ArrayBuffer(0);

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new BodyTooLargeError();
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result.buffer;
}

async function getJson(
  url: string,
  init?: RequestInit,
  timeoutMs = UPSTREAM_TIMEOUT_MS,
): Promise<unknown> {
  const res = await fetchWithTimeout(url, {
    ...init,
    headers: { 'user-agent': UA, accept: 'application/json', ...(init?.headers ?? {}) },
  }, timeoutMs);
  if (!res.ok) {
    await cancelBody(res.body);
    throw new Error(`HTTP ${res.status}`);
  }
  const text = await readTextLimited(res.body, res.headers, MAX_JSON_BYTES);
  return JSON.parse(text) as unknown;
}

/**
 * Runs sources in order, returns the first that yields anything usable. Collects the failures.
 *
 * `usable` returns true or the reason it is not — and it is part of the per-source gate on
 * purpose: plausibility lives here so a wrong-but-numeric source (bonbast quoting the dollar
 * at 4,200, say) is recorded as failed and the chain advances to a healthy tgju, instead of
 * being selected first and then aborting everything downstream of it.
 */
export async function firstOf<T>(
  sources: { name: string; run: () => Promise<T> }[],
  usable: (v: T) => boolean | string,
): Promise<{ value: T; via: string; failures: string[] }> {
  const failures: string[] = [];
  for (const s of sources) {
    try {
      const value = await s.run();
      const verdict = usable(value);
      if (verdict !== true) {
        throw new Error(typeof verdict === 'string' ? verdict : 'response had no usable values');
      }
      return { value, via: s.name, failures };
    } catch (error) {
      failures.push(`${s.name}: ${errorMessage(error)}`);
    }
  }
  throw new Error(failures.join('; ') || 'no sources configured');
}

// ───────────────────────── fiat, gold, coins ─────────────────────────

/** app id -> bonbast field. The "1" fields are the headline (sell) side. Already Toman. */
export const BONBAST_MAP: Record<string, string> = {
  usd: 'usd1',
  eur: 'eur1',
  gbp: 'gbp1',
  nok: 'nok1',
  try: 'try1',
  aed: 'aed1',
  cad: 'cad1',
  gold18: 'gol18',
  gold_mesghal: 'mithqal',
  coin_emami: 'emami1',
  coin_bahar: 'azadi1',
  coin_nim: 'azadi1_2',
  coin_rob: 'azadi1_4',
  coin_gerami: 'azadi1g',
};

/** app id -> tgju indicator key. tgju quotes in RIAL, so every value is divided by 10. */
export const TGJU_MAP: Record<string, string> = {
  usd: 'price_dollar_rl',
  eur: 'price_eur',
  gbp: 'price_gbp',
  nok: 'price_nok',
  try: 'price_try',
  aed: 'price_aed',
  cad: 'price_cad',
  gold18: 'geram18',
  gold_mesghal: 'mesghal',
  coin_emami: 'sekee',
  coin_bahar: 'sekeb',
  coin_nim: 'nim',
  coin_rob: 'rob',
  coin_gerami: 'gerami',
};

/**
 * Ids no crypto ticker may shadow. This used to cover BONBAST_MAP only, which left
 * silver_999/silver_925 and the sixteen parsian rows open to a token coded, say, PARSIAN
 * quietly overwriting a gold price with a coin price.
 */
const RESERVED_TOMAN_IDS = reservedTomanIds(Object.keys(BONBAST_MAP));

/**
 * What a fiat-chain source answers with. [stampMs] is the source's own freshest timestamp
 * where it publishes one (tgju does, bonbast does not) — it feeds a stale note in `sources`,
 * never the top-level updatedAt, which stays "when this worker answered".
 */
type FiatQuote = { prices: Record<string, number>; stampMs: number | null; stamps: Record<string, number> };

async function fetchBonbast(): Promise<FiatQuote> {
  // The JSON endpoint only answers with a token minted into the homepage HTML. Both requests
  // share one deadline, so bonbast costs one source's time before tgju gets its turn.
  const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  const home = await fetchWithTimeout('https://bonbast.com/', {
    headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' },
    signal,
  });
  if (!home.ok) {
    await cancelBody(home.body);
    throw new Error(`homepage HTTP ${home.status}`);
  }

  const html = await readTextLimited(home.body, home.headers, MAX_HTML_BYTES);
  const token = html.match(/param:\s*"([^"]+)"/)?.[1];
  if (!token) throw new Error('token not found in page');

  const setCookie = home.headers.get('set-cookie');
  const data = asRecord(await getJson('https://bonbast.com/json', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-requested-with': 'XMLHttpRequest',
      referer: 'https://bonbast.com/',
      ...(setCookie ? { cookie: setCookie.split(';')[0] } : {}),
    },
    body: new URLSearchParams({ param: token }).toString(),
    signal,
  }));

  const out: Record<string, number> = {};
  for (const [id, field] of Object.entries(BONBAST_MAP)) {
    const v = num(data?.[field]);
    if (v != null) out[id] = v;
  }
  return { prices: out, stampMs: null, stamps: {} };
}

async function fetchTgjuKeys(map: Record<string, string>): Promise<FiatQuote> {
  const keys = Object.values(map).join(',');
  const data = asRecord(await getJson(`https://api.tgju.org/v1/widget/tmp?keys=${keys}`));

  const byName = new Map<string, unknown>();
  const byTime = new Map<string, number>();
  let stampMs: number | null = null;
  for (const value of asArray(asRecord(data.response).indicators)) {
    const indicator = asRecord(value);
    byName.set(String(indicator.name ?? ''), indicator.p);
    // Each row carries the source's own timestamp (the field name has not been stable, so
    // both spellings are tried). The freshest one dates the whole answer; if even that is a
    // day old, the sources note says so in words.
    for (const field of ['updated_at', 'created_at']) {
      const stamp = tgjuStampMs(indicator[field]);
      if (stamp == null) continue;
      byTime.set(String(indicator.name), stamp);
      if (stampMs == null || stamp > stampMs) stampMs = stamp;
      break;
    }
  }

  const out: Record<string, number> = {};
  const stamps: Record<string, number> = {};
  for (const [id, key] of Object.entries(map)) {
    const rial = num(byName.get(key));
    const at = byTime.get(key);
    if (at != null && rial != null) stamps[id] = at;
    if (rial != null) out[id] = rial / 10; // Rial -> Toman
  }
  return { prices: out, stampMs, stamps };
}

const fetchTgju = () => fetchTgjuKeys(TGJU_MAP);

// ───────────────── silver and سکه پارسیان: tgju's pages ─────────────────

/**
 * Named rows off a tgju price page, as Toman.
 *
 * The widget API above would be the nicer way to ask, and it is not used here for two
 * reasons: it carries neither silver nor سکه پارسیان, and it answers 200 with an empty body
 * once it decides you have asked too often. An empty body is a failure this code can see —
 * it matches no rows and throws — but it is a failure that arrives without warning.
 *
 * A row is read whole: the price is only ever taken from the same `<tr>` that carries the
 * slug. Matching slugs and prices independently down the page is how a markup change pairs
 * one coin with its neighbour's price, and neighbouring Parsian sizes are about 5% apart —
 * close enough that the wrong one would look perfectly reasonable on screen.
 */
async function fetchTgjuPage(
  path: string,
  rows: Record<string, string>,
): Promise<Record<string, number>> {
  const res = await fetchWithTimeout(`https://www.tgju.org/${path}`, {
    headers: { 'user-agent': UA },
  });
  if (!res.ok) {
    await cancelBody(res.body);
    throw new Error(`HTTP ${res.status}`);
  }
  const html = await readTextLimited(res.body, res.headers, MAX_HTML_BYTES);

  const out: Record<string, number> = {};
  for (const row of html.split('<tr ')) {
    for (const [slug, id] of Object.entries(rows)) {
      // Either attribute, because neither is dependable on its own: the Parsian rows carry
      // their name in `nameslug` and a bare number in `data-market-row`, and the silver rows
      // do the reverse — and silver_999 in particular ships `nameslug=""` on some fetches and
      // its real name on others. The closing quote is part of the match, so
      // "سکه-پارسیان-۰-۱۰۰" cannot also match "سکه-پارسیان-۱-۱۰۰".
      if (!row.includes(`nameslug="${slug}"`) && !row.includes(`data-market-row="${slug}"`)) {
        continue;
      }
      // The first `nf` cell is the price; the second is the day's change, which is wrapped
      // in a span and so cannot match this.
      const rial = num(row.match(/<td class="nf">([\d,]+)<\/td>/)?.[1]);
      if (rial != null) out[id] = rial / 10; // Rial -> Toman
    }
  }
  if (Object.keys(out).length === 0) throw new Error(`no rows matched on /${path}`);
  return out;
}

/**
 * Silver, per gram, at both purities the Tehran market quotes.
 *
 * There is no second source. bonbast has no silver at any purity, and tgju's own global
 * silver ounce is the same host, so cross-rating it would be redundancy in name only — and
 * would drop the Tehran premium, which ran about 4% over the ounce when this was written.
 * A rate that goes missing is already handled the way every missing rate is here: left out
 * of the total and named in a note. That is the right answer, and better than a quiet guess.
 */
const fetchSilver = () =>
  fetchTgjuPage('gold-chart', { silver_999: 'silver_999', silver_925: 'silver_925' });

/**
 * سکه پارسیان is 18k gold sold by weight in سوت — 1000 سوت to the gram — in the fifteen
 * sizes tgju quotes, 100 through 1500.
 *
 * Every size is priced on its own rather than as its weight in gold, because the اجرت is
 * close to fixed per coin and so weighs heaviest on the smallest: when this was written a
 * 100 سوت piece went for about 24% over its gold content, a 500 سوت one 8%, and a 1500 سوت
 * one 6%. Pricing them as gold18 × weight would understate the smallest by nearly a quarter.
 * The size table itself lives in checks.ts, next to the monotonicity invariant over it.
 */
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const faDigits = (s: string) => s.replace(/\d/g, (d) => FA_DIGITS[Number(d)]);

/** tgju names each row by its weight in grams: 100 سوت is "سکه-پارسیان-۰-۱۰۰". */
const parsianSlug = (soot: number) =>
  `سکه-پارسیان-${faDigits(String(Math.floor(soot / 1000)))}-` +
  faDigits(String(soot % 1000).padStart(3, '0'));

/**
 * The app offers one سکه پارسیان counted in سوت rather than fifteen coins, so alongside the
 * fifteen sizes — still published, because holdings saved against them are priced from them
 * — this derives the per-سوت rate that single row multiplies by.
 *
 * It is an approximation and knowingly so: the اجرت is close to fixed per coin, so a ۱۰۰ سوت
 * piece really costs about a quarter over its gold and a ۱۵۰۰ سوت one a few per cent. One
 * scalar cannot hold both. The reference size is the honest middle, and the phone can
 * override any rate by hand. (If a row is later dropped as implausible, the assembly
 * re-derives this from the rows that survived.)
 */
async function fetchParsian(): Promise<Record<string, number>> {
  const prices = await fetchTgjuPage(
    encodeURIComponent('قیمت-سکه-پارسیان'),
    Object.fromEntries(PARSIAN_SOOT.map((s) => [parsianSlug(s), `parsian_${s}`])),
  );

  const perSoot = deriveParsianPerSoot(prices);
  if (perSoot != null) prices.parsian = perSoot;
  return prices;
}

/**
 * Mofid's issue-and-redeem funds, off the manager's own site (see [mofidFundNavs]). One page
 * answers for all seven, and it stands alone like silver: down, the phone names those funds
 * as «نرخ ندارد» and everything else is untouched.
 */
async function fetchMofidFunds(): Promise<Record<string, number>> {
  const res = await fetchWithTimeout('https://www.emofid.com/funds/atieh/', {
    headers: { 'user-agent': UA },
  });
  if (!res.ok) {
    await cancelBody(res.body);
    throw new Error(`HTTP ${res.status}`);
  }
  const navs = mofidFundNavs(await readTextLimited(res.body, res.headers, MAX_HTML_BYTES));
  if (Object.keys(navs).length === 0) throw new Error('no fund matched on emofid.com');
  return navs;
}

async function fetchFiat() {
  // The absolute dollar band sits inside the gate, so an implausible source counts as a
  // failed one and the chain advances instead of aborting (the relational checks — USDT
  // agreement and everything hanging off gold — run once at assembly, where both chains
  // are in hand).
  const chosen = await firstOf(
    [
      { name: 'bonbast', run: fetchBonbast },
      { name: 'tgju', run: fetchTgju },
    ],
    (v) => usdBandVerdict(v.prices.usd),
  );
  // The gate only asks for the dollar, so bonbast answering with it and without gold, or
  // with a سکه field it can no longer parse, used to leave those out while tgju sat unasked.
  // Its rows fill the gaps; what neither has stays missing.
  let filled = 0;
  const missing = Object.keys(BONBAST_MAP).filter((id) => chosen.value.prices[id] == null);
  if (chosen.via === 'bonbast' && missing.length > 0) {
    const tgju = await fetchTgju().catch(() => null);
    for (const id of missing) {
      if (tgju?.prices[id] == null) continue;
      chosen.value.prices[id] = tgju.prices[id];
      if (tgju.stamps[id] != null) chosen.value.stamps[id] = tgju.stamps[id];
      filled++;
    }
    if (filled > 0) chosen.value.stampMs = tgju?.stampMs ?? null; // bonbast stamps nothing
  }
  return { ...chosen, filled };
}

// ───────────────── the store edition: official sources only ─────────────────

/**
 * What Bazaar's review allows currency, gold and coins to come from is the Central Bank, its
 * exchange centre and the country's licensed news outlets, so the copy on Bazaar and Myket reads
 * these instead of bonbast and tgju. Measured on 2026-12-16:
 *
 *  - eghtesadnews.com, the news site of the Donya-e-Eqtesad group, has the free-market rate of
 *    every currency here but the krone, and all the gold and coins, already Toman. The dollar was
 *    within 1% of bonbast's.
 *  - estjt.ir, the Tehran gold union, has gold and coins and no currency, and takes 4 to 8 s.
 *  - The European Central Bank's daily reference rate turns the euro into the krone.
 *  - ice.ir (the exchange centre) refuses Workers with a 403 and fxmarketrate.cbi.ir times out.
 *    cbi.ir answers, with the transfer rate: 30% under what a dollar in hand is worth. It is not a
 *    fallback for that reason; a missing dollar is named on the phone, a wrong one is believed.
 *  - tasnimnews.ir has a fuller table and is on the US sanctions list, so it is left out on
 *    purpose. Check that list before adding any source for the rows missing here.
 *
 * Nobody here quotes silver, so this feed has none.
 */
const EGHTESADNEWS_CURRENCY: Record<string, string> = {
  'دلار آمریکا': 'usd',
  'یورو': 'eur',
  'پوند انگلستان': 'gbp',
  'لیر ترکیه': 'try',
  'درهم امارات': 'aed',
  'دلار کانادا': 'cad',
};

const EGHTESADNEWS_GOLD: Record<string, string> = {
  'گرم طلای ۱۸ عیار': 'gold18',
  'مثقال طلا ۱۸ عیار': 'gold_mesghal',
  'سکه امامی': 'coin_emami',
  'سکه بهار آزادی': 'coin_bahar',
  'نیم سکه': 'coin_nim',
  'ربع سکه': 'coin_rob',
  'سکه گرمی': 'coin_gerami',
};

const ESTJT_GOLD: Record<string, string> = {
  'طلای ۱۸ عیار': 'gold18',
  'مظنه تهران': 'gold_mesghal',
  'سکه طرح جدید': 'coin_emami',
  'سکه طرح قدیم': 'coin_bahar',
  'نیم سکه': 'coin_nim',
  'ربع سکه': 'coin_rob',
  'سکه یک گرمی': 'coin_gerami',
};

/**
 * A page of Toman prices whose rows open with a name cell and a price cell, read by [rows]' names.
 * One site groups thousands with «٬» and the other with «٫», which is also the decimal point, so a
 * mark before exactly three digits is a separator and any other «٫» is the point.
 */
export function tablePrices(html: string, rows: Record<string, string>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of html.split('<tr').slice(1)) {
    const [name, price] = [...row.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1].trim());
    const id = rows[name];
    const toman = num((price ?? '')
      .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
      .replace(/[,٬٫](?=\d{3}(?!\d))/g, '')
      .replace('٫', '.'));
    if (id != null && toman != null) out[id] = toman;
  }
  return out;
}

async function fetchTable(url: string, rows: Record<string, string>, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  const res = await fetchWithTimeout(url, { headers: { 'user-agent': UA } }, timeoutMs);
  if (!res.ok) {
    await cancelBody(res.body);
    throw new Error(`HTTP ${res.status}`);
  }
  return tablePrices(await readTextLimited(res.body, res.headers, MAX_HTML_BYTES), rows);
}

// The union's page is slow, not broken. The phone gives up at 10 s, but the build outlives it and
// lands in the cache (coalescedRates), so the next request has the gold.
const ESTJT_TIMEOUT_MS = 10_000;

/** Kroner to the euro, from the European Central Bank's daily reference rates. */
async function fetchNokPerEur(): Promise<number> {
  const res = await fetchWithTimeout('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', {
    headers: { 'user-agent': UA },
  });
  if (!res.ok) {
    await cancelBody(res.body);
    throw new Error(`HTTP ${res.status}`);
  }
  const xml = await readTextLimited(res.body, res.headers, MAX_HTML_BYTES);
  const rate = num(xml.match(/currency=['"]NOK['"]\s+rate=['"]([\d.]+)['"]/)?.[1]);
  if (rate == null) throw new Error('no NOK rate');
  return rate;
}

async function fetchOfficialFiat() {
  const [currency, gold, nokPerEur] = await Promise.allSettled([
    firstOf(
      [{ name: 'eghtesadnews', run: () => fetchTable('https://www.eghtesadnews.com/markets/dollar', EGHTESADNEWS_CURRENCY) }],
      (prices) => usdBandVerdict(prices.usd),
    ),
    firstOf(
      [
        { name: 'eghtesadnews', run: () => fetchTable('https://www.eghtesadnews.com/markets/coin', EGHTESADNEWS_GOLD) },
        { name: 'estjt', run: () => fetchTable('https://www.estjt.ir/price/', ESTJT_GOLD, ESTJT_TIMEOUT_MS) },
      ],
      (prices) => prices.gold18 != null,
    ),
    fetchNokPerEur(),
  ]);
  // Two pages, so either can fail without the other: gold stands without a dollar.
  const prices: Record<string, number> = {};
  const via = new Set<string>();
  const failures: string[] = [];
  for (const part of [currency, gold]) {
    if (part.status === 'fulfilled') {
      Object.assign(prices, part.value.value);
      via.add(part.value.via);
      failures.push(...part.value.failures);
    } else {
      failures.push(errorMessage(part.reason));
    }
  }
  if (via.size === 0) throw new Error(failures.join('; '));
  if (nokPerEur.status === 'rejected') failures.push(`ecb: ${errorMessage(nokPerEur.reason)}`);
  else if (prices.eur != null) prices.nok = prices.eur / nokPerEur.value;
  const value: FiatQuote = { prices, stampMs: null, stamps: {} };
  return { value, via: [...via].join(' + '), failures, filled: 0 };
}

// ───────────────────────── crypto ─────────────────────────

/**
 * [name] is what she reads — Persian wherever a local exchange has one. [en] is the latin
 * name CoinGecko knows it by, kept alongside rather than replaced: it is the only way the
 * picker can answer "Polkadot" as well as "پولکادات" and "DOT".
 */
type WalletOption = { network: string; networkFa: string; contract?: string };
type Coin = { id: string; name: string; en: string; icon: string; wallets: WalletOption[] };
/** False for the catalogue [fetchCoinGecko] returns when only its second list was refused. */
const hasContracts = (coins: Coin[]) => coins.some((coin) => coin.wallets.some((wallet) => wallet.contract));

const WALLET_PLATFORMS: Record<string, Omit<WalletOption, 'contract'>> = {
  ethereum: { network: 'ethereum', networkFa: 'اتریوم' },
  tron: { network: 'tron', networkFa: 'ترون' },
  'binance-smart-chain': { network: 'bsc', networkFa: 'BSC' },
  'arbitrum-one': { network: 'arbitrum', networkFa: 'آربیتروم' },
  'polygon-pos': { network: 'polygon', networkFa: 'پالیگان' },
  'optimistic-ethereum': { network: 'optimism', networkFa: 'آپتیمیسم' },
  avalanche: { network: 'avalanche', networkFa: 'آوالانچ' },
};

// CoinGecko publishes some canonical/bridged USDT contracts as separate market assets.
// They belong in the app's single USDT holding, but other bridged tickers stay distinct.
const WALLET_METADATA_ALIASES: Record<string, string[]> = {
  tether: ['binance-bridged-usdt-bnb-smart-chain', 'usdt0'],
};

const WALLET_NETWORK_ORDER = [
  'bitcoin', 'ethereum', 'tron', 'bsc', 'arbitrum', 'polygon', 'optimism', 'avalanche', 'solana',
];

const NATIVE_WALLETS: Record<string, WalletOption> = {
  bitcoin: { network: 'bitcoin', networkFa: 'بیت کوین' },
  ethereum: { network: 'ethereum', networkFa: 'اتریوم' },
  solana: { network: 'solana', networkFa: 'سولانا' },
  tron: { network: 'tron', networkFa: 'ترون' },
};

function walletsFor(
  geckoId: string,
  platformsById: Map<string, Record<string, unknown>>,
): WalletOption[] {
  const wallets: WalletOption[] = [];
  if (NATIVE_WALLETS[geckoId]) wallets.push(NATIVE_WALLETS[geckoId]);

  for (const metadataId of [geckoId, ...(WALLET_METADATA_ALIASES[geckoId] ?? [])]) {
    for (const [platform, value] of Object.entries(platformsById.get(metadataId) ?? {})) {
      const known = WALLET_PLATFORMS[platform];
      const contract = String(value ?? '').trim();
      if (known && contract) wallets.push({ ...known, contract });
    }
  }

  return wallets
    .filter(
      (wallet, index) => wallets.findIndex((other) => other.network === wallet.network) === index,
    )
    .sort((a, b) => WALLET_NETWORK_ORDER.indexOf(a.network) - WALLET_NETWORK_ORDER.indexOf(b.network));
}

function proxiedCoinIcon(value: unknown): string {
  try {
    const source = new URL(String(value ?? ''));
    if (
      source.origin !== COINGECKO_ICON_ORIGIN ||
      !source.pathname.startsWith('/coins/images/') ||
      source.pathname.split('/').includes('..')
    ) return '';
    return `${PUBLIC_ORIGIN}/coin-icon?path=${encodeURIComponent(source.pathname)}`;
  } catch {
    return '';
  }
}

/**
 * The coin catalogue and its USD prices. This is also where the picker's names and logos
 * come from — an emoji standing in for a coin is just a wrong logo, so we ship the real one.
 */
async function fetchCoinGecko(): Promise<{ usd: Record<string, number>; coins: Coin[] }> {
  const [listValue, platformListValue] = await Promise.all([
    getJson(
      `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${COIN_LIMIT}&page=1`,
    ),
    // Contract metadata is an enhancement. If this one large map is rate-limited, prices and
    // native BTC/ETH/SOL/TRX tracking still go out; token tracking returns on the next refresh.
    getJson('https://api.coingecko.com/api/v3/coins/list?include_platform=true').catch(() => []),
  ]);
  const list = asArray(listValue);
  const platformList = asArray(platformListValue);
  if (!Array.isArray(list) || list.length === 0) throw new Error('empty coin list');

  const platformsById = new Map<string, Record<string, unknown>>();
  for (const value of platformList) {
    const coin = asRecord(value);
    platformsById.set(String(coin.id ?? ''), asRecord(coin.platforms));
  }

  const usd: Record<string, number> = {};
  const coins: Coin[] = [];

  for (const value of list) {
    const coin = asRecord(value);
    const id = String(coin.symbol ?? '').toLowerCase();
    const geckoId = String(coin.id ?? '');
    const price = num(coin.current_price);
    // A coin whose ticker collides with a currency/gold/silver/سکه id would shadow it in
    // the rates map. There are none today; skipping is still cheaper than debugging it later.
    if (!id || !geckoId || price == null || RESERVED_TOMAN_IDS.has(id)) continue;
    // The app has historically keyed holdings by ticker. When two current coins share one,
    // the higher-market-cap entry wins instead of the later one silently changing its price,
    // logo, and now its token contract.
    if (id in usd) continue;

    const en = String(coin.name ?? id.toUpperCase());
    usd[id] = price;
    coins.push({
      id,
      name: en, // until a Persian name is found for it below
      en,
      icon: proxiedCoinIcon(coin.image),
      wallets: walletsFor(geckoId, platformsById),
    });
  }
  return { usd, coins };
}

/**
 * Persian names a coin keeps whichever exchange priced it. bitpin is where the Persian names come
 * from; when it is down the list falls back to CoinGecko's latin names, and «Tether» on a phone that
 * said «تتر» yesterday reads as a different coin.
 * ponytail: Tether only, the coin bills and savings are counted in; add others if they show up latin.
 */
const COIN_NAMES_FA: Record<string, string> = { usdt: 'تتر' };

type TomanCrypto = { prices: Record<string, number>; namesFa: Record<string, string> };

/**
 * Every *_IRT market bitpin lists, as symbol -> Toman. Carries the real Tehran premium, and
 * also the Persian coin names — "بیت‌کوین" is what she'd recognise, not "Bitcoin".
 */
async function fetchBitpin(): Promise<TomanCrypto> {
  const data = asRecord(await getJson('https://api.bitpin.ir/v1/mkt/markets/'));
  const prices: Record<string, number> = {};
  const namesFa: Record<string, string> = {};

  for (const value of asArray(data.results)) {
    const market = asRecord(value);
    const code = String(market.code ?? '');
    if (!code.endsWith('_IRT')) continue;

    const id = code.slice(0, -4).toLowerCase();
    const v = num(market.price);
    if (v != null) prices[id] = v;

    const fa = String(asRecord(market.currency1).title_fa ?? '').trim();
    // Some entries just repeat the latin name; only keep it if it is actually Persian.
    if (fa && /[؀-ۿ]/.test(fa)) namesFa[id] = fa;
  }
  if (Object.keys(prices).length === 0) throw new Error('no IRT markets found');
  return { prices, namesFa };
}

/**
 * Every *-rls market nobitex lists, Rial /10: a second Tehran exchange behind bitpin, whose
 * catalogue is megabytes from a server in Iran and is the one that times out — and with only
 * tetherland behind it, that left USDT as the only coin with a price. No Persian names here, so
 * a build that lands on it sends latin ones; the catalogue's logos and prices are unaffected.
 * (Wallex would bring names but answers Cloudflare's edge with a 403, checked 2026-10-10.)
 */
async function fetchNobitex(): Promise<TomanCrypto> {
  const stats = asRecord(asRecord(await getJson('https://apiv2.nobitex.ir/market/stats')).stats);
  const prices: Record<string, number> = {};
  for (const [pair, value] of Object.entries(stats)) {
    const market = asRecord(value);
    // A delisted market stays in the list, closed, quoting 0 or nothing.
    if (!pair.endsWith('-rls') || market.isClosed === true) continue;
    const v = num(market.latest);
    if (v != null) prices[pair.slice(0, -4)] = v / 10;
  }
  if (Object.keys(prices).length === 0) throw new Error('no rls markets found');
  return { prices, namesFa: {} };
}

/**
 * Prices only — no names, no logos. Stands in for the catalogue's USD side when it is down
 * (CoinGecko answers Cloudflare's shared egress with 429 often), which covers the coins bitpin
 * has no IRT market for. USDT is treated as USD, as everywhere else here; a fraction of a
 * percent of peg drift is far below the spread on the dollar rate. Binance used to be here and
 * answers the edge with a 403 on both of its hosts, checked 2026-10-10.
 */
function usdtPairs(list: unknown[], symbolKey: string): Record<string, number> {
  const usd: Record<string, number> = {};
  for (const value of list) {
    const ticker = asRecord(value);
    const sym = String(ticker[symbolKey] ?? '');
    if (!sym.endsWith('-USDT')) continue;
    const v = num(ticker.last);
    if (v != null) usd[sym.slice(0, -5).toLowerCase()] = v;
  }
  if (Object.keys(usd).length === 0) throw new Error('no USDT pairs');
  return usd;
}

const fetchKucoinUsd = async () =>
  usdtPairs(asArray(asRecord(asRecord(await getJson('https://api.kucoin.com/api/v1/market/allTickers')).data).ticker), 'symbol');

const fetchOkxUsd = async () =>
  usdtPairs(asArray(asRecord(await getJson('https://www.okx.com/api/v5/market/tickers?instType=SPOT')).data), 'instId');

// ───────────────────────── the dollar, day by day ─────────────────────────

/** How far back /usd-history reaches: as far as the phone keeps rates (HISTORY_KEEP_DAYS). */
const USD_HISTORY_DAYS = 400;
// A day's close moves once a day; six hours keeps today's fresh without asking nobitex per open.
const USD_HISTORY_TTL_SECONDS = 6 * 3_600;
const USD_HISTORY_CACHE_VERSION = 'usd-history-v1';
/** Tehran is UTC+3:30 all year since 2022, and nobitex opens a daily candle at its midnight. */
const TEHRAN_OFFSET_SECONDS = 12_600;

/**
 * One dollar rate per Tehran day, in Toman: what the phone reads a month at when it ran before
 * the phone started writing rates down.
 *
 * Nobitex keeps no USDT/IRT candles, so a day is bitcoin's Toman close over its USDT close on the
 * same candle — the exchange's own cross rate, with USDT taken as USD as everywhere here. Keyed
 * by epoch day, as the phone keys its own rate history. A day either side lacks, or whose ratio
 * fails the dollar's band, is left out rather than guessed.
 */
export function usdDays(irt: unknown, usdt: unknown): Record<string, number> {
  const closes = (value: unknown): Map<number, number> => {
    const candles = asRecord(value);
    if (candles.s !== 'ok') throw new Error(`no candles: ${String(candles.s ?? candles.status)}`);
    const times = asArray(candles.t);
    const close = asArray(candles.c);
    const out = new Map<number, number>();
    times.forEach((at, i) => {
      const v = num(close[i]);
      if (typeof at === 'number' && v != null) out.set(at, v);
    });
    return out;
  };
  const dollar = closes(usdt);
  const days: Record<string, number> = {};
  for (const [at, toman] of closes(irt)) {
    const usd = dollar.get(at);
    if (usd == null) continue;
    const rate = Math.round(toman / usd);
    if (usdBandVerdict(rate) !== true) continue;
    days[String(Math.floor((at + TEHRAN_OFFSET_SECONDS) / 86_400))] = rate;
  }
  if (Object.keys(days).length === 0) throw new Error('no usable days');
  return days;
}

async function buildUsdHistory(): Promise<Response> {
  const to = Math.floor(Date.now() / 1000);
  const from = to - USD_HISTORY_DAYS * 86_400;
  const candles = (symbol: string) =>
    getJson(`https://apiv2.nobitex.ir/market/udf/history?symbol=${symbol}&resolution=D&from=${from}&to=${to}`);
  const [irt, usdt] = await Promise.all([candles('BTCIRT'), candles('BTCUSDT')]);
  return jsonResponse(
    { updatedAt: Date.now(), days: usdDays(irt, usdt) },
    200,
    `public, max-age=${USD_HISTORY_TTL_SECONDS}`,
  );
}

/**
 * A fallback started now and awaited later, so it costs no time of its own when the source
 * ahead of it fails. The catch only marks it handled; awaiting it still throws.
 */
function started<T>(run: Promise<T>): () => Promise<T> {
  run.catch(() => undefined);
  return () => run;
}

/** USDT-only, but it is the one crypto price that matters most here. */
async function fetchTetherland(): Promise<TomanCrypto> {
  const data = asRecord(await getJson('https://api.tetherland.com/currencies'));
  const currencies = asRecord(asRecord(data.data).currencies);
  const v = num(asRecord(currencies.USDT).price);
  if (v == null) throw new Error('no USDT price');
  return { prices: { usdt: v }, namesFa: { usdt: 'تتر' } };
}

const hasPrices = (v: TomanCrypto) => Object.keys(v.prices).length > 0;

// ───────────────────────── cars ─────────────────────────

/**
 * What a car she owns is worth, by brand, model and year. It has its own path rather than riding
 * /rates, so a phone with no car never downloads a byte of it:
 *
 *   GET /cars                   { brands: [{ id, name }] }
 *   GET /cars/<brand>           { brand, models: [{ id, name, from, to }] }
 *   GET /cars/<brand>/<model>   { brand, model, years: [{ year, trim, toman }] }
 *   GET /cars/catalog           { brands: [{ id, name, alt?, models: [{ id, name }] }] }, no prices
 *
 * The source is hamrah-mechanic.com's /carprice pages, the one public source found (2026-12-04)
 * that prices used cars by year: bama.ir, iranjib and hamrah-mechanic's own front page price only
 * this year's new cars, and Divar and khodro45 value one car at a time through a form. Each level
 * is one of its pages, read out of the Next.js data it ships, fetched the first time it is asked
 * for and kept at the edge — the whole catalogue is ~100 brands and ~500 models, far too many
 * pages to walk per request. A path is checked against the level above it before anything is
 * fetched, so this cannot be pointed at arbitrary pages of their site.
 *
 * One price per model and year, in Toman, for the trim the source names (usually the base one;
 * an automatic or a full option costs more, so `trim` is passed on). Years are as it writes them:
 * 1402 for an Iranian-made car, 2025 for an import. A year without a positive whole price is left
 * out, never zeroed.
 */
// It reprices daily; half a day keeps a colo within a day of it at two fetches per page.
const CARS_TTL_SECONDS = 12 * 3_600;
const CARS_CACHE_VERSION = 'cars-v1';
/** Every brand page carries the whole brand list; this brand's page is never going away. */
const CARS_BRAND_LIST_PAGE = 'irankhodro';

class UnknownCarError extends Error {}

/** Their names carry stray spaces ("کی ام سی ", " Q4  e-tron"); ids only lose the ends. */
const carName = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const carId = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const wholePositive = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? v as number : null);

const carsResponse = (payload: unknown) =>
  jsonResponse(payload, 200, `public, max-age=${CARS_TTL_SECONDS}`);

async function carPage(path: string): Promise<JsonRecord> {
  const res = await fetchWithTimeout(`https://www.hamrah-mechanic.com/carprice/${path}/`, {
    headers: { 'user-agent': UA },
  });
  // Their brand list names a few brands they have no page for (škoda, lynk-&-co on 2026-12-04):
  // that is "no prices for this", not "try again later".
  if (res.status === 404) {
    await cancelBody(res.body);
    throw new UnknownCarError();
  }
  if (!res.ok) {
    await cancelBody(res.body);
    throw new Error(`HTTP ${res.status}`);
  }
  const html = await readTextLimited(res.body, res.headers, MAX_HTML_BYTES);
  const data = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (data == null) throw new Error(`no page data on /carprice/${path}/`);
  return asRecord(asRecord(asRecord(JSON.parse(data)).props).pageProps);
}

/** One level of the catalogue, from this colo's cache or built and put there. */
async function cachedCars<T>(key: string, ctx: ExecutionContext, build: () => Promise<T>): Promise<T> {
  const request = new Request(`${PUBLIC_ORIGIN}/__cache/cars/${CARS_CACHE_VERSION}/${key}`);
  const hit = await caches.default.match(request);
  if (hit) return await hit.json() as T;
  const value = await build();
  ctx.waitUntil(caches.default.put(request, carsResponse(value)));
  return value;
}

const carBrands = (ctx: ExecutionContext) => cachedCars('', ctx, async () => {
  const brands = asArray((await carPage(CARS_BRAND_LIST_PAGE)).brands).flatMap((b) => {
    const r = asRecord(b);
    const id = carId(r.brandEnglishName);
    const name = carName(r.brandName);
    return id !== '' && name !== '' ? [{ id, name }] : [];
  });
  if (brands.length === 0) throw new Error('no brands');
  return { updatedAt: Date.now(), brands };
});

// A brand page lists every model sold under that name, some made by another brand (پراید's are
// سایپا's); the model page answers under either, so the brand asked for is the one fetched.
async function carModels(brand: string, ctx: ExecutionContext, listed?: { id: string; name: string }) {
  const known = listed ?? (await carBrands(ctx)).brands.find((b) => b.id === brand);
  if (known == null) throw new UnknownCarError();
  return cachedCars(encodeURIComponent(brand), ctx, async () => {
    const page = await carPage(encodeURIComponent(brand));
    const models = asArray(page.modelsCardList).flatMap((m) => {
      const r = asRecord(m);
      const id = carId(r.modelEnglishName);
      const name = carName(r.carName);
      if (id === '' || name === '') return [];
      return [{ id, name, from: wholePositive(r.minYear) ?? undefined, to: wholePositive(r.maxYear) ?? undefined }];
    });
    if (models.length === 0) throw new Error(`no models on /carprice/${brand}/`);
    return { updatedAt: Date.now(), brand: known.name, models };
  });
}

async function carYears(brand: string, model: string, ctx: ExecutionContext) {
  const parent = await carModels(brand, ctx);
  const known = parent.models.find((m) => m.id === model);
  if (known == null) throw new UnknownCarError();
  const path = `${encodeURIComponent(brand)}/${encodeURIComponent(model)}`;
  return cachedCars(path, ctx, async () => {
    const page = await carPage(path);
    const years = asArray(asRecord(page.yearsPriceList).carPriceOtherYearsDetails).flatMap((row) => {
      const r = asRecord(row);
      const year = wholePositive(r.carYear);
      const toman = wholePositive(r.marketPrice);
      return year != null && toman != null ? [{ year, trim: carName(r.carTypeName), toman }] : [];
    });
    if (years.length === 0) throw new Error(`no prices on /carprice/${path}/`);
    return { updatedAt: Date.now(), brand: parent.brand, model: known.name, years };
  });
}

// The catalogue: every brand with its models, in one answer and with no prices, so a phone keeps
// the picker's lists and asks only for the years of the car she taps. The pages above are one
// brand each (~100 of them, a quarter of a megabyte apiece), far too many to walk for a request, so
// it starts from the list shipped with this Worker (src/carCatalog.json, `pnpm run car-catalog`)
// and each request that finds a brand a week old has a dozen of the oldest re-read after it
// answers. A colo's copy lives in its cache; one that lost it starts from the shipped list again.
const CATALOG_BRAND_AGE_MS = 7 * 86_400_000;
const CATALOG_SLICE = 12;
const CATALOG_EDGE_SECONDS = 30 * 86_400;
// The phones keep it a week themselves (CAR_CATALOG_AGE_MS); a day here is for whatever sits between.
const CATALOG_CLIENT_SECONDS = 86_400;

type CatalogBrand = { id: string; name: string; at: number; models: { id: string; name: string }[] };
type Catalog = { updatedAt: number; brands: CatalogBrand[] };

/**
 * What people type for a brand when it is neither the source's id nor its name. The clients fold
 * case, digits, spacing and doubled letters before matching (`carKey`), so only names that differ
 * past that are here. Sent with the catalogue, so a new one needs no app release.
 */
const CAR_BRAND_ALIASES: Record<string, string[]> = {
  volkswagen: ['vw', 'فولکس واگن'],
  mercedesbenz: ['مرسدس'],
  bmw: ['ب ام و', 'بی ام دبلیو'],
  irankhodro: ['ikco'],
  hyundai: ['hundai'],
  audi: ['آودی'],
  opel: ['اوپل'],
  toyota: ['تیوتا'],
  peugeot: ['pejo', 'pezho'],
  renault: ['reno'],
  porsche: ['porshe'],
  hongqi: ['hongchi'],
  gakgono: ['gac', 'gonow'],
  greatwall: ['gwm'],
  dongfeng: ['dfm', 'دونگ فنگ'],
  fownix: ['phoenix'],
  haval: ['هوال'],
  bahmangroup: ['bahman motor', 'بهمن موتور'],
};

const catalogRequest = () => new Request(`${PUBLIC_ORIGIN}/__cache/cars/${CARS_CACHE_VERSION}/__catalog`);

async function carCatalog(ctx: ExecutionContext) {
  const hit = await caches.default.match(catalogRequest());
  const stored: Catalog = hit
    ? await hit.json()
    : { updatedAt: CAR_SEED.at, brands: CAR_SEED.brands.map((b) => ({ ...b, at: CAR_SEED.at })) };
  const now = Date.now();
  if (stored.brands.some((b) => now - b.at > CATALOG_BRAND_AGE_MS)) {
    ctx.waitUntil(refreshCatalog(stored, now, ctx).catch((error) => {
      console.error(JSON.stringify({ message: 'car catalogue refresh failed', error: errorMessage(error) }));
    }));
  }
  return {
    updatedAt: stored.updatedAt,
    // A brand with nothing under it (the source lists a few it has no page for) has nothing to pick.
    brands: stored.brands.filter((b) => b.models.length > 0).map(({ id, name, models }) => {
      const alt = CAR_BRAND_ALIASES[id];
      return alt == null ? { id, name, models } : { id, name, alt, models };
    }),
  };
}

async function refreshCatalog(stored: Catalog, now: number, ctx: ExecutionContext): Promise<void> {
  // The source's brand list is the list: a brand it dropped goes, a new one waits its turn empty.
  const old = new Map(stored.brands.map((b) => [b.id, b]));
  const brands: CatalogBrand[] = (await carBrands(ctx)).brands.map((b) => ({ at: 0, models: [], ...old.get(b.id), ...b }));
  const due = brands.filter((b) => now - b.at > CATALOG_BRAND_AGE_MS).sort((a, b) => a.at - b.at).slice(0, CATALOG_SLICE);
  let failed = 0;
  for (const b of due) {
    // Twice running is the source down, not one bad page: leave the rest for the next request.
    if (failed >= 2) break;
    try {
      b.models = (await carModels(b.id, ctx, b)).models.map(({ id, name }) => ({ id, name }));
      b.at = now;
      failed = 0;
    } catch (error) {
      if (error instanceof UnknownCarError) {
        b.models = [];
        b.at = now;
      } else {
        // Kept as it was and asked again tomorrow, so one page that never parses (byd, a page with
        // no models on 2026-12-04) cannot hold the head of the queue.
        failed++;
        b.at = now - CATALOG_BRAND_AGE_MS + 86_400_000;
      }
    }
  }
  await caches.default.put(
    catalogRequest(),
    jsonResponse({ updatedAt: now, brands }, 200, `public, max-age=${CATALOG_EDGE_SECONDS}`),
  );
}

// ───────────────────────── wallet balances ─────────────────────────

class WalletInputError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BASE58_KEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TRON_ADDRESS = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const BITCOIN_ADDRESS = /^(?:[13][a-km-zA-HJ-NP-Z1-9]{25,34}|bc1[ac-hj-np-z02-9]{11,71})$/i;
const EVM_RPCS: Record<string, string[]> = {
  ethereum: ['https://eth.drpc.org', 'https://ethereum-rpc.publicnode.com'],
  bsc: ['https://bsc-dataseed.bnbchain.org', 'https://bsc-dataseed-public.bnbchain.org'],
  arbitrum: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com'],
  polygon: ['https://polygon.drpc.org', 'https://polygon.publicnode.com'],
  optimism: ['https://mainnet.optimism.io', 'https://optimism-rpc.publicnode.com'],
  avalanche: [
    'https://api.avax.network/ext/bc/C/rpc',
    'https://avalanche-c-chain-rpc.publicnode.com',
  ],
};
const SOLANA_RPCS = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];

function validUnits(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

function validBitcoinStats(raw: unknown): boolean {
  const sums = asRecord(raw);
  return validUnits(sums.funded_txo_sum) && validUnits(sums.spent_txo_sum);
}

async function rpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const data = asRecord(await getJson(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }, WALLET_UPSTREAM_TIMEOUT_MS));
  if (data.error || data.result == null) {
    throw new Error(String(asRecord(data.error).message ?? 'RPC returned no result'));
  }
  if (method === 'getBalance' && !validUnits(asRecord(data.result).value)) throw new Error('invalid Solana balance');
  return data.result;
}

async function firstRpc(urls: string[], method: string, params: unknown[]): Promise<unknown> {
  const failures: string[] = [];
  for (const url of urls) {
    try {
      return await rpc(url, method, params);
    } catch (error) {
      failures.push(`${url}: ${errorMessage(error)}`);
    }
  }
  throw new Error(failures.join('; '));
}

function scaledAmount(raw: unknown, decimals: number): number {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error('invalid token decimals');
  }
  const text = String(raw ?? '');
  if (!/^(?:0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/.test(text)) {
    throw new Error('invalid on-chain balance');
  }
  const units = BigInt(text);
  if (units < 0n) throw new Error('negative on-chain balance');
  const scale = 10n ** BigInt(decimals);
  const amount = Number(units / scale) + Number(units % scale) / 10 ** decimals;
  if (!Number.isFinite(amount) || amount < 0) throw new Error('balance outside numeric range');
  return amount;
}

function tokenDecimals(raw: unknown): number {
  const text = String(raw ?? '');
  if (!/^(?:0x[0-9a-fA-F]{1,64}|[0-9]{1,3})$/.test(text)) {
    throw new Error('invalid token decimals');
  }
  const decimals = Number(BigInt(text));
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error('invalid token decimals');
  }
  return decimals;
}

async function evmBalance(network: string, address: string, contract: string): Promise<number> {
  if (!EVM_ADDRESS.test(address)) throw new WalletInputError('invalid_address');
  if (contract && !EVM_ADDRESS.test(contract)) throw new WalletInputError('invalid_contract');
  const urls = EVM_RPCS[network];
  if (!urls) throw new WalletInputError('unsupported_network');

  if (!contract) {
    const raw = await firstRpc(urls, 'eth_getBalance', [address, 'latest']);
    return scaledAmount(raw, 18);
  }

  const account = address.slice(2).padStart(64, '0');
  const [raw, decimalsHex] = await Promise.all([
    firstRpc(urls, 'eth_call', [
      { to: contract, data: `0x70a08231${account}` },
      'latest',
    ]),
    firstRpc(urls, 'eth_call', [
      { to: contract, data: '0x313ce567' },
      'latest',
    ]),
  ]);
  return scaledAmount(raw, tokenDecimals(decimalsHex));
}

async function solanaBalance(address: string, mint: string): Promise<number> {
  if (!BASE58_KEY.test(address)) throw new WalletInputError('invalid_address');
  if (mint && !BASE58_KEY.test(mint)) throw new WalletInputError('invalid_contract');
  if (mint) throw new WalletInputError('unsupported_network');

  const result = asRecord(await firstRpc(SOLANA_RPCS, 'getBalance', [
    address,
    { commitment: 'finalized' },
  ]));
  return Number(result.value) / 1_000_000_000;
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/**
 * Base58check, not just the shape: 0x41, twenty bytes, then the first four bytes of a double
 * SHA-256 over those. The pattern alone passed a one-character typo through to the chain, which
 * answers for an address nobody owns with a confident 0. (EVM's EIP-55 would need keccak, which
 * WebCrypto does not have; those stay shape-checked.)
 */
export async function isTronAddress(text: string): Promise<boolean> {
  return (await tronBytes(text)) != null;
}

/** The 25 bytes behind a base58check Tron address, or null when the text is not one. */
async function tronBytes(text: string): Promise<Uint8Array | null> {
  if (!TRON_ADDRESS.test(text)) return null;
  let n = 0n;
  for (const c of text) n = n * 58n + BigInt(BASE58.indexOf(c));
  const bytes = new Uint8Array(25);
  for (let i = 24; i >= 0; i--, n >>= 8n) bytes[i] = Number(n & 0xffn);
  if (n !== 0n || bytes[0] !== 0x41) return null;
  const once = await crypto.subtle.digest('SHA-256', bytes.subarray(0, 21));
  const twice = new Uint8Array(await crypto.subtle.digest('SHA-256', once));
  return twice.subarray(0, 4).every((b, i) => b === bytes[21 + i]) ? bytes : null;
}

/**
 * TronGrid on its own answered about one lookup in four with a 429 — anonymous requests from
 * Cloudflare's shared egress share its quota with every other Worker. publicnode runs the same
 * full-node HTTP API, and only that API is asked for, so either host can answer any call. An
 * error body a node sends with a 200 moves on to the next host like a failed request does.
 */
const TRON_NODES = ['https://api.trongrid.io', 'https://tron-rpc.publicnode.com'];

async function tronCall(
  path: string,
  body: JsonRecord,
  usable: (value: unknown) => true | string,
): Promise<JsonRecord> {
  const { value } = await firstOf(
    TRON_NODES.map((node) => ({
      name: node,
      run: () => getJson(`${node}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }, WALLET_UPSTREAM_TIMEOUT_MS),
    })),
    usable,
  );
  return asRecord(value);
}

/** A contract call's single 32-byte answer. A revert carries reason data, never one bare word. */
function constantWord(value: unknown): true | string {
  const call = asRecord(value);
  return asRecord(call.result).result === true &&
    /^[0-9a-fA-F]{64}$/.test(String(asArray(call.constant_result)[0] ?? '')) ||
    'contract call returned no result';
}

async function tronBalance(address: string, contract: string): Promise<number> {
  const owner = await tronBytes(address);
  if (owner == null) throw new WalletInputError('invalid_address');
  if (contract && !(await isTronAddress(contract))) throw new WalletInputError('invalid_contract');

  // Every zero below is one the chain said, never one an error body defaulted to: a node
  // answers 200 with an `Error` field, and a 0 here is persisted over a real holding.
  if (!contract) {
    const account = await tronCall(
      '/wallet/getaccount',
      { address, visible: true },
      (value) => asRecord(value) === value && asRecord(value).Error == null || 'Tron account unavailable',
    );
    // An account never activated is `{}`, and one holding no TRX omits `balance` (protobuf
    // drops a zero) but still names its address. Any other shape is not an account.
    if (account.balance == null) {
      if (Object.keys(account).length === 0 || account.address != null) return 0;
      throw new Error('Tron account has no balance field');
    }
    return scaledAmount(account.balance, 6);
  }

  // balanceOf on the contract rather than TronGrid's own /v1 token list, which publicnode does
  // not have. A zero word is the chain's own "holds none of this token".
  const word = [...owner.subarray(1, 21)]
    .map((b) => b.toString(16).padStart(2, '0')).join('').padStart(64, '0');
  const call = (selector: string, parameter: string) => tronCall('/wallet/triggerconstantcontract', {
    owner_address: address,
    contract_address: contract,
    function_selector: selector,
    parameter,
    visible: true,
  }, constantWord);
  const [balance, decimals] = await Promise.all([
    call('balanceOf(address)', word),
    call('decimals()', ''),
  ]);
  return scaledAmount(
    `0x${asArray(balance.constant_result)[0]}`,
    tokenDecimals(`0x${asArray(decimals.constant_result)[0]}`),
  );
}

/**
 * mempool.space and blockstream.info serve the same Esplora API, and both refuse an address that
 * fails its checksum with a 400 — so neither the second host nor a throttled validate-address can
 * turn a typo into a confident zero.
 */
const ESPLORA = ['https://mempool.space/api', 'https://blockstream.info/api'];

async function bitcoinBalance(address: string, contract: string): Promise<number> {
  if (contract) throw new WalletInputError('invalid_contract');
  if (!BITCOIN_ADDRESS.test(address)) throw new WalletInputError('invalid_address');
  const encoded = encodeURIComponent(address);
  // Side by side rather than one after the other: two hosts' timeouts plus the check's would run
  // past the 15 s the phone and the sync proxy give a lookup.
  const [validation, stats] = await Promise.allSettled([
    getJson(
      `https://mempool.space/api/v1/validate-address/${encoded}`,
      undefined,
      WALLET_UPSTREAM_TIMEOUT_MS,
    ),
    // A body without chain_stats is an error page, not an empty address: defaulting it to zero
    // would be persisted over a real holding.
    firstOf(
      ESPLORA.map((host) => ({
        name: host,
        run: () => getJson(`${host}/address/${encoded}`, undefined, WALLET_UPSTREAM_TIMEOUT_MS),
      })),
      (value) => (validBitcoinStats(asRecord(value).chain_stats) && validBitcoinStats(asRecord(value).mempool_stats)) ||
        'Bitcoin address stats unavailable',
    ),
  ]);
  // Only the check's "no" is an answer. A throttled check says nothing either way.
  if (validation.status === 'fulfilled' && asRecord(validation.value).isvalid === false) {
    throw new WalletInputError('invalid_address');
  }
  if (stats.status === 'rejected') throw stats.reason;

  const data = asRecord(stats.value.value);
  const chain = asRecord(data.chain_stats);
  const mempool = asRecord(data.mempool_stats);
  const confirmed = Number(chain.funded_txo_sum) - Number(chain.spent_txo_sum);
  const pending = Number(mempool.funded_txo_sum) - Number(mempool.spent_txo_sum);
  const satoshis = confirmed + pending;
  if (!Number.isFinite(satoshis) || satoshis < 0) throw new Error('invalid Bitcoin balance');
  return satoshis / 100_000_000;
}

async function lookupWalletBalance(body: unknown): Promise<number> {
  if (body == null || typeof body !== 'object') throw new WalletInputError('invalid_request');
  const input = body as Record<string, unknown>;
  const network = String(input.network ?? '');
  const address = String(input.address ?? '').trim();
  const contract = String(input.contract ?? '').trim();
  if (!address || address.length > 128 || contract.length > 128) {
    throw new WalletInputError('invalid_address');
  }

  let amount: number;
  switch (network) {
    case 'bitcoin': amount = await bitcoinBalance(address, contract); break;
    case 'ethereum':
    case 'bsc':
    case 'arbitrum':
    case 'polygon':
    case 'optimism':
    case 'avalanche': amount = await evmBalance(network, address, contract); break;
    case 'solana': amount = await solanaBalance(address, contract); break;
    case 'tron': amount = await tronBalance(address, contract); break;
    default: throw new WalletInputError('unsupported_network');
  }
  if (!Number.isFinite(amount) || amount < 0) throw new Error('invalid wallet balance');
  return amount;
}

/**
 * 30 lookups per IP per five minutes. Per-isolate and in-memory, so this is friction, not a
 * wall — Cloudflare runs many isolates and recycles them freely, and each starts with fresh
 * buckets. That is enough: the point is to keep one misbehaving client from turning this
 * endpoint into a free blockchain-RPC relay, while a phone refreshing a family's handful of
 * wallets never notices it. The 429 carries its own `rate_limited` code so the app cannot
 * mistake being throttled for the upstream being down (`unavailable` keeps the last amount;
 * this should too, but for a different stated reason).
 */
const walletLimiter = new TokenBucket(30, 30 / (5 * 60 * 1000));

function jsonResponse(payload: unknown, status = 200, cacheControl = 'no-store'): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
    },
  });
}

function textResponse(payload: string, status: number, allow?: string): Response {
  return new Response(payload, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...(allow == null ? {} : { allow }),
    },
  });
}

function coinIconSource(path: string | null): string | null {
  if (
    path == null ||
    path.length > 256 ||
    !path.startsWith('/coins/images/') ||
    path.split('/').includes('..') ||
    !/^\/[A-Za-z0-9._/-]+$/.test(path)
  ) return null;
  return `${COINGECKO_ICON_ORIGIN}${path}`;
}

async function fetchCoinIcon(url: URL): Promise<Response> {
  const source = coinIconSource(url.searchParams.get('path'));
  if (source == null) return textResponse('Not found', 404);

  try {
    const upstream = await fetchWithTimeout(source, {
      redirect: 'manual',
      cf: { cacheTtl: 86_400, cacheEverything: true },
      headers: { 'user-agent': UA, accept: 'image/png,image/jpeg,image/webp' },
    });
    const contentType = upstream.headers.get('content-type')?.split(';', 1)[0].trim() ?? '';
    if (!upstream.ok || !['image/png', 'image/jpeg', 'image/webp'].includes(contentType)) {
      await cancelBody(upstream.body);
      return textResponse('Image unavailable', 502);
    }

    const image = await readBytesLimited(upstream.body, upstream.headers, MAX_ICON_BYTES);
    if (image.byteLength === 0) return textResponse('Image unavailable', 502);

    return new Response(image, {
      headers: {
        'content-type': contentType,
        'cache-control': 'public, max-age=86400',
        'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'same-origin',
      },
    });
  } catch (error) {
    console.error(JSON.stringify({ message: 'coin icon fetch failed', error: errorMessage(error) }));
    return textResponse('Image unavailable', 502);
  }
}

// ───────────────────────── assembly ─────────────────────────

/**
 * The newest tagged release, so the phone can mention an update without reaching
 * api.github.com itself — from Iran that is the request most likely to hang, and it would
 * hand GitHub a list of user IPs besides. The subrequest is cached at the edge for an hour on
 * top of the /rates cache, which is the longest a new release can take to start showing up.
 */
async function fetchLatestRelease(): Promise<
  { name: string; url: string; asset: string | null; assetLite: string | null; notes: string[] }
> {
  const res = await fetchWithTimeout(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { 'user-agent': UA, accept: 'application/vnd.github+json' },
    cf: { cacheTtl: 3600, cacheEverything: true },
  });
  if (!res.ok) {
    await cancelBody(res.body);
    throw new Error(`HTTP ${res.status}`);
  }
  const body = asRecord(JSON.parse(
    await readTextLimited(res.body, res.headers, 64 * 1024),
  ) as unknown);
  // The tag ends up in a cache key and in a Content-Disposition filename, so it is checked
  // here rather than at either of those two places.
  const tag = typeof body.tag_name === 'string' ? body.tag_name : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/.test(tag)) throw new Error('no usable tag_name');

  return {
    name: tag.replace(/^v/, ''),
    url: typeof body.html_url === 'string'
      ? body.html_url
      : `https://github.com/${REPO}/releases/latest`,
    asset: releaseAsset(body.assets, tag, false),
    assetLite: releaseAsset(body.assets, tag, true),
    notes: releaseNotesFa(body.body),
  };
}

export function releaseAsset(value: unknown, tag: string, lite: boolean): string | null {
  const stem = lite ? 'muchtoman-lite' : 'muchtoman';
  const assets = asArray(value).map(asRecord);
  for (const name of [`${stem}-${tag}.apk`, `${stem}-latest.apk`]) {
    const asset = assets.find((item) => item.name === name);
    if (typeof asset?.browser_download_url !== 'string') continue;
    let url: URL;
    try { url = new URL(asset.browser_download_url); } catch { continue; }
    if (url.origin === 'https://github.com' && !url.username && !url.password &&
        url.pathname.startsWith(`/${REPO}/releases/download/`) && !url.search && !url.hash) {
      return url.toString();
    }
  }
  return null;
}

/** ۱٬۲۳۴ — the same digits and separator every figure on the page already uses. */
function faFigure(n: number): string {
  return faDigits(n.toLocaleString('en-US')).replace(/,/g, '٬');
}

/**
 * The landing page, with the repo's star count written into the header on the way out.
 * Fetched here rather than by the page: the page ships no scripts at all, and from the
 * audience's side of the network api.github.com is the request most likely to hang — the
 * same reason the release check lives up here. A failed count leaves the badge hidden;
 * a zero nobody earned is worse than nothing.
 */
async function landingPage(request: Request, env: Env): Promise<Response> {
  const page = await env.ASSETS.fetch(request);
  if (!(page.headers.get('content-type') ?? '').includes('text/html')) return await byteRange(request, page);
  const stars = await fetchStars();
  if (stars == null) return page;
  const out = new HTMLRewriter()
    .on('.stars', { element(el) { el.removeAttribute('hidden'); } })
    .on('#stars', { element(el) { el.setInnerContent(faFigure(stars)); } })
    .transform(page);
  // The asset's validators describe the file, not this rewritten body: left on, a browser
  // revalidates, gets a 304, and keeps yesterday's count until the next deploy.
  const headers = new Headers(out.headers);
  headers.delete('etag');
  headers.delete('last-modified');
  return new Response(out.body, { status: out.status, headers });
}

/**
 * One byte range of a static asset. The assets binding answers every Range request with the
 * whole file, and Safari will not play a video from a server that does: it opens with
 * `bytes=0-1` and gives up on the 200. Only the single-range forms players send are honoured;
 * anything else gets the whole file, which RFC 9110 allows. The page's files are a few MB at
 * most, so slicing a buffered copy is fine.
 */
async function byteRange(request: Request, res: Response): Promise<Response> {
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  const ifRange = request.headers.get('if-range');
  if (request.method !== 'GET' || res.status !== 200 || m == null || (m[1] === '' && m[2] === '') ||
    (ifRange != null && ifRange !== res.headers.get('etag'))) return res;
  const body = await res.arrayBuffer();
  const size = body.byteLength;
  const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);   // bytes=-N: the last N
  const end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  const headers = new Headers(res.headers);
  if (start >= size || start > end) {
    headers.set('content-range', `bytes */${size}`);
    headers.delete('content-length');
    return new Response(null, { status: 416, headers });
  }
  headers.set('content-range', `bytes ${start}-${end}/${size}`);
  headers.set('content-length', String(end - start + 1));
  return new Response(body.slice(start, end + 1), { status: 206, headers });
}

async function fetchStars(): Promise<number | null> {
  try {
    const res = await fetchWithTimeout(
      `https://api.github.com/repos/${REPO}`,
      {
        headers: { 'user-agent': UA, accept: 'application/vnd.github+json' },
        cf: { cacheTtl: 3600, cacheEverything: true },
      },
      4_000,
    );
    if (!res.ok) {
      await cancelBody(res.body);
      return null;
    }
    const body = asRecord(JSON.parse(await readTextLimited(res.body, res.headers, 64 * 1024)) as unknown);
    return typeof body.stargazers_count === 'number' ? body.stargazers_count : null;
  } catch {
    return null;
  }
}

/**
 * The Persian half of a release body: what the phone actually shows someone running an old
 * build. The rest of the body is the commit subjects, which are English and written for whoever
 * is reading the diff, not for her.
 *
 * Markers rather than a heading, because a heading is prose and prose gets edited. Everything
 * between them is taken a line at a time, with any leading bullet stripped — release.yml writes
 * the annotated tag's own message in there, and a tag message is written however it is written.
 *
 * The app caps this again on arrival. Doing it here as well is not belt and braces for its own
 * sake: it keeps a release body with a novel in it from being cached at the edge for an hour and
 * served to every phone that asks.
 */
const NOTES_FA = /<!--fa-->([\s\S]*?)<!--\/fa-->/;

function releaseNotesFa(body: unknown): string[] {
  if (typeof body !== 'string') return [];
  const block = NOTES_FA.exec(body);
  if (block == null) return [];
  return block[1]
    .split('\n')
    .map((line) => line.replace(/^\s*[-*•]\s*/, '').trim())
    .filter((line) => line.length > 0)
    .slice(0, 6)
    .map((line) => line.slice(0, 120));
}

/**
 * The APK itself, streamed through this origin. github.com and objects.githubusercontent.com
 * are as unreachable from Iran as workers.dev is (see cloudflare.config.ts), so the update note used
 * to announce a new build and then hand her a link that hangs. This host she can reach — she is
 * talking to it already, or she would not know an update existed.
 *
 * Streamed rather than redirected on purpose: the release URL 302s to
 * objects.githubusercontent.com, and a redirect only moves the unreachable half of the problem
 * onto the phone.
 */
async function fetchApk(request: Request, ctx: ExecutionContext, lite: boolean): Promise<Response> {
  const release = await fetchLatestRelease();
  const asset = lite ? release.assetLite : release.asset;
  if (asset == null) return textResponse('No APK for this edition in the latest release', 502);

  // The bytes behind a tag never change, so nothing has to expire: a new build is a new tag and
  // therefore a new key. The /rates cache in front of this holds the version name for far less.
  const cache = caches.default;
  const key = new Request(
    `${PUBLIC_ORIGIN}/__cache/apk-v2/${lite ? 'lite' : 'full'}/${encodeURIComponent(release.name)}`,
    { method: 'GET' },
  );
  // For the same reason the tag is a strong validator, and a browser only resumes a dropped
  // download against one: it comes back with Range and If-Range, and 30 MB on a flaky link no
  // longer starts again from zero. The Range goes on the lookup, where the cache answers with
  // its own 206 slice, streamed — not byteRange, which would hold the whole APK in memory per
  // request. An If-Range naming another build gets the whole file, as RFC 9110 says.
  const etag = `"muchtoman-${lite ? 'lite-' : ''}${release.name}"`;
  const range = request.headers.get('range');
  const ifRange = request.headers.get('if-range');
  const hit = await cache.match(range != null && (ifRange == null || ifRange === etag)
    ? new Request(key.url, { headers: { range } })
    : key);
  if (hit) return mutableDownload(hit, etag);

  // The deadline covers time-to-headers only and is disarmed the moment GitHub answers. An
  // AbortSignal.timeout here used to run for the whole streamed body, which cut every slow
  // connection off at the sixty-second mark — 30 MB at Iranian mobile speeds is minutes —
  // and took the tee'd cache fill down with it.
  const control = new AbortController();
  const armed = setTimeout(
    () => control.abort(new Error('upstream headers timed out')),
    APK_HEADERS_TIMEOUT_MS,
  );
  let upstream: Response;
  try {
    upstream = await fetch(asset, {
      headers: { 'user-agent': UA, accept: 'application/octet-stream' },
      signal: control.signal,
    });
  } finally {
    clearTimeout(armed);
  }
  // ponytail: the declared length is the cap, and it is forwarded — a body that runs past what
  // it promised errors the stream. Nothing is buffered here, so counting bytes ourselves the way
  // readBytesLimited does would buy nothing but a 128 MB copy in memory.
  const declared = Number(upstream.headers.get('content-length'));
  if (
    !upstream.ok || upstream.body == null ||
    !Number.isFinite(declared) || declared <= 0 || declared > MAX_APK_BYTES
  ) {
    await cancelBody(upstream.body);
    return textResponse('Download unavailable', 502);
  }

  const headers = {
    'content-type': 'application/vnd.android.package-archive',
    'content-length': String(declared),
    'content-disposition': `attachment; filename="muchtoman-${lite ? 'lite-' : ''}${release.name}.apk"`,
    'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
  };
  // The cache fill rides waitUntil on its own branch of the tee: the client dropping out
  // mid-download no longer cancels the write, and it no longer takes a client fast enough to
  // finish inside the old deadline for the edge to ever get seeded.
  const [clientBody, cacheBody] = upstream.body.tee();
  ctx.waitUntil(cache.put(key, new Response(cacheBody, { headers })).catch((error) => {
    console.error(JSON.stringify({ message: 'apk cache write failed', error: errorMessage(error) }));
  }));
  // A cold edge answers a Range with the whole file, which RFC 9110 allows; the resume after it
  // finds the cache filled.
  return mutableDownload(new Response(clientBody, { headers }), etag);
}

/** Set on the way out rather than stored, so the entries cached before them carry them too. */
function mutableDownload(response: Response, etag: string): Response {
  const headers = new Headers(response.headers);
  headers.set('cache-control', 'no-store');
  headers.set('accept-ranges', 'bytes');
  headers.set('etag', etag);
  return new Response(response.body, { status: response.status, headers });
}

/** Which currency, gold and coin sources an answer is built from. Everything else is shared. */
type Edition = 'market' | 'official';

/** [lastCoins] is the catalogue to send when CoinGecko has no whole one; none leaves the phone its own. */
async function buildRates(edition: Edition, lastCoins: Coin[] = []): Promise<BuiltRates> {
  const official = edition === 'official';
  const geckoRun = fetchCoinGecko();
  const [fiat, cryptoToman, gecko, release, silver, parsian, funds, usdFallback] = await Promise.allSettled([
    official ? fetchOfficialFiat() : fetchFiat(),
    firstOf(
      [
        { name: 'bitpin', run: fetchBitpin },
        { name: 'nobitex', run: started(fetchNobitex()) },
        { name: 'tetherland', run: started(fetchTetherland()) },
      ],
      hasPrices,
    ),
    geckoRun,
    fetchLatestRelease(),
    official ? {} : fetchSilver(),
    official ? {} : fetchParsian(),
    fetchMofidFunds(),
    // The moment the catalogue fails, not once everything else has settled: waiting on the
    // slowest chain first put a whole third source on the build's critical path.
    geckoRun.then(
      () => null,
      () => firstOf(
        [
          { name: 'kucoin', run: fetchKucoinUsd },
          { name: 'okx', run: started(fetchOkxUsd()) },
        ],
        () => true,
      ),
    ),
  ]);

  const toman: Record<string, number> = {};
  const sources: Record<string, string> = {};

  const note = (key: string, r: PromiseSettledResult<{ via: string; failures: string[] }>, ok: string) => {
    if (r.status === 'fulfilled') {
      sources[key] = r.value.failures.length
        ? `${ok} via ${r.value.via} (tried first: ${r.value.failures.join('; ')})`
        : `${ok} via ${r.value.via}`;
    } else {
      sources[key] = `failed: ${errorMessage(r.reason)}`;
    }
  };

  if (fiat.status === 'fulfilled') Object.assign(toman, fiat.value.value.prices);
  // Counted against what was asked for, like silver and پارسیان below: a dollar alone is
  // not the same answer as all fourteen rows.
  const fiatRows = fiat.status === 'fulfilled' ? Object.keys(fiat.value.value.prices).length : 0;
  note('fiat_gold_coins', fiat, `ok, ${fiatRows}/${Object.keys(BONBAST_MAP).length} rows`);
  if (fiat.status === 'fulfilled' && fiat.value.filled > 0) {
    sources.fiat_gold_coins += `, ${fiat.value.filled} of them filled in from tgju`;
  }
  if (fiat.status === 'fulfilled') {
    // Words, not a timestamp swap: updatedAt stays "when this worker answered", which the
    // phone depends on. If the source's own freshest stamp is over a day old, say so.
    const stale = staleNote(fiat.value.value.stampMs, Date.now());
    if (stale != null) sources.fiat_gold_coins += ` (${stale})`;
  }

  // Each has one source and stands alone: any of them going down takes nothing else with it, and
  // the phone shows those assets as "نرخ ندارد" rather than folding a guess into the total.
  // The count is reported against what was asked for, because these degrade a row at a time —
  // a page that answers with two of fifteen coins is not the same event as one that 404s, and
  // "ok" on its own would read identically for both.
  const alone = (
    key: string,
    r: PromiseSettledResult<Record<string, number>>,
    want: number,
    what: string,
    via = 'tgju',
  ) => {
    if (r.status === 'fulfilled') {
      Object.assign(toman, r.value);
      sources[key] = `ok via ${via}, ${Object.keys(r.value).length}/${want} ${what}`;
    } else {
      sources[key] = `failed: ${errorMessage(r.reason)}`;
    }
  };
  if (!official) {
    alone('silver', silver, 2, 'grades');
    // +1 for the derived per-سوت row the app's single سکه پارسیان multiplies by.
    alone('parsian_coins', parsian, PARSIAN_SOOT.length + 1, 'rows');
  }
  alone('mofid_funds', funds, Object.keys(MOFID_FUNDS).length, 'funds', 'emofid');

  let tomanNative = cryptoToman.status === 'fulfilled' ? cryptoToman.value.value.prices : {};
  const namesFa = cryptoToman.status === 'fulfilled' ? cryptoToman.value.value.namesFa : {};
  const freshCoins = gecko.status === 'fulfilled' ? gecko.value.coins : [];
  const coins = lastCoins.length > 0 && !hasContracts(freshCoins) ? lastCoins : freshCoins;
  let usdPrices: Record<string, number> = gecko.status === 'fulfilled' ? gecko.value.usd : {};

  // The relational invariants, now that both chains are in hand: the dollar against the
  // Tehran USDT market, gold against the dollar, and مثقال/silver/سکه/پارسیان against gold
  // and each other. Whatever fails is deleted — dropped, not zeroed — and named below, so
  // the phone's "missing rates are named" behaviour does its job.
  const drops: Drop[] = applyPlausibility(toman, tomanNative.usdt ?? null);
  // Gold sided with the dollar against the Tehran USDT price, so the Tehran chain is the
  // broken one: it is treated exactly as if it were down, and coins fall through to the USD
  // side like they always have then. A Tehran-only coin goes out as "نرخ ندارد".
  const tehranBroken = drops.some((d) => d.id === 'usdt');
  if (tehranBroken) tomanNative = {};

  // The catalogue is a source like any other and fails on its own — and it used to take every
  // crypto price down with it, because pricing ran over `coins`: an empty catalogue published
  // bitpin's hundreds of perfectly good Toman prices as nothing at all. KuCoin stands in for
  // the catalogue's USD side, covering the large caps bitpin has no IRT market for. `coins`
  // stays empty rather than going out degraded — the phone keeps the names and logos it
  // already has, which, unlike a price, have not gone stale. For the same reason a scheduled
  // build sends the last whole catalogue instead ([lastCoins]).
  let usdVia = 'coingecko';
  if (gecko.status !== 'fulfilled') {
    const fallback = usdFallback.status === 'fulfilled' ? usdFallback.value : null;
    usdPrices = fallback?.value ?? {};
    usdVia = fallback == null ? 'nothing'
      : fallback.failures.length ? `${fallback.via} (tried first: ${fallback.failures.join('; ')})`
      : fallback.via;
  }

  // Bitcoin's USD side gets absolute rails of its own: a feed quoting cents or satoshis is
  // cheap to catch here and expensive on a phone. The Tehran quote, if any, still stands.
  if (usdPrices.btc != null) {
    const verdict = btcUsdVerdict(usdPrices.btc);
    if (verdict !== true) {
      delete usdPrices.btc;
      drops.push({ id: 'btc', reason: `${verdict} (${usdVia} side dropped)` });
    }
  }

  const sourceTimes = fiat.status === 'fulfilled' ? fiat.value.value.stamps : {};

  // No official source quotes سکه پارسیان, so there it is worth the gold in it, off gold that has
  // passed its checks. That leaves the اجرت out: about 4% under the 1 گرم coin on 2026-12-16, more
  // on the small ones. The app's sources page says so.
  if (official && toman.gold18 != null) {
    toman.parsian = toman.gold18 / 1000;
    for (const soot of PARSIAN_SOOT) toman[`parsian_${soot}`] = toman.parsian * soot;
    sources.parsian_coins = 'ok, by gold weight; no official source quotes them';
  }
  let tehranPriced = 0;
  let converted = 0;

  for (const coin of coins) {
    // Persian name where a local exchange has one; the latin name is the fallback. Only
    // [name] moves — overwriting the latin name here is what used to make a coin findable
    // in Persian and invisible in English the moment bitpin happened to list it.
    const fa = namesFa[coin.id] ?? COIN_NAMES_FA[coin.id];
    if (fa) coin.name = fa;
  }

  // Every id anyone priced, not only the ones the catalogue happens to list. A coin she holds
  // that has since dropped out of the top 250 keeps its rate too, which it did not before.
  for (const id of new Set([...Object.keys(tomanNative), ...Object.keys(usdPrices)])) {
    // A ticker that collides with a currency/gold/silver/سکه/پارسیان id would shadow it in
    // the rates map (this guard used to cover BONBAST_MAP only).
    if (RESERVED_TOMAN_IDS.has(id)) continue;

    // Prefer the Tehran-quoted price; fall back to USD x the dollar rate — but when both
    // exist they must agree, else the coin is dropped rather than guessed at. If the dollar
    // itself was dropped above, no USD price cross-rates at all, by design.
    const tehran = tomanNative[id];
    const crossed = usdPrices[id] != null && toman.usd != null ? usdPrices[id] * toman.usd : null;
    if (tehran != null && crossed != null && !agreesWithin(tehran, crossed, CRYPTO_CROSS_MAX_RATIO)) {
      drops.push({
        id,
        reason: `Tehran ${Math.round(tehran)} vs USD-crossed ${Math.round(crossed)} Toman ` +
          `disagree beyond ×${CRYPTO_CROSS_MAX_RATIO}`,
      });
      continue;
    }
    if (tehran != null) {
      toman[id] = tehran;
      tehranPriced++;
    } else if (crossed != null) {
      toman[id] = crossed;
      if (sourceTimes.usd != null) sourceTimes[id] = sourceTimes.usd;
      converted++;
    }
    // else: no dollar rate and no local price — the coin stays out of the map entirely,
    // and the app shows it as "نرخ ندارد" instead of folding a guess into her total.
  }

  note('crypto_toman', cryptoToman, 'ok');
  if (tehranBroken) sources.crypto_toman += ', set aside: its USDT failed the gold tie-break';
  sources.coin_catalog =
    gecko.status === 'fulfilled'
      ? `ok, ${coins.length} coins`
      : `failed, sending ${coins.length > 0 ? `the last ${coins.length} stored` : 'none so the phone keeps its own'}: ` +
        errorMessage(gecko.reason);
  sources.crypto_pricing =
    `${tehranPriced} at Tehran price, ${converted} cross-rated from USD via ${usdVia}`;
  // Every asset the invariants dropped, named — the counterpart of the phone showing
  // "نرخ ندارد" for it instead of a stale or invented number.
  sources.plausibility = formatDrops(drops);

  sources.latest_release =
    release.status === 'fulfilled'
      ? `ok, ${release.value.name}`
      : `failed, no update note this fetch: ${errorMessage(release.reason)}`;

  // A degraded answer is gone from every cache within minutes; this line is what is left
  // to say which source was down when someone reports «نرخش پیدا نشد».
  const lacking = Object.keys(sources).filter((key) => /failed|tried first/.test(sources[key]));
  if (lacking.length > 0) {
    console.error(JSON.stringify({ message: 'rates build degraded', sources }));
  }
  // Fit for every phone at once ([prebuildRates]): a whole catalogue, a USD side from whichever of
  // its three sources answered, and everything else from its first choice.
  const whole = hasContracts(coins) && usdVia !== 'nothing' &&
    lacking.every((key) => key === 'coin_catalog' || key === 'crypto_pricing');

  const ok = Object.keys(toman).length > 0;
  const updatedAt = Date.now();
  const payload = {
    updatedAt,
    staleIds: Object.keys(sourceTimes).filter((id) => toman[id] != null && staleNote(sourceTimes[id], updatedAt) != null),
    toman,
    coins,
    sources,
    // Null when GitHub is the source that is down. The phone keeps whatever it last heard
    // rather than retracting a note it has already shown.
    //
    // [apk] is the proxied download and is what the app opens; [url] stays the GitHub release
    // page because builds already installed only trust that host, and taking their update note
    // away would leave them with no way to hear about the build that fixes this.
    latest: release.status === 'fulfilled'
      ? {
        name: release.value.name,
        url: release.value.url,
        apk: release.value.asset == null ? '' : `${PUBLIC_ORIGIN}${APK_PATH}`,
        apkLite: release.value.assetLite == null ? '' : `${PUBLIC_ORIGIN}${APK_PATH}/lite`,
        notes: release.value.notes,
      }
      : null,
    // The lines notifications may carry in the voice she picked (quips.json). Here rather than
    // in the app so a new one is a deploy of this Worker, not a release: phones pick them up on
    // their next fetch and keep the last set they heard.
    quips: QUIPS,
  };

  // A strong ETag so a phone that already has this exact body pays for headers, not for the
  // coin catalogue again — Iranian mobile data is metered and the catalogue is the bulk.
  const body = JSON.stringify(payload);
  return {
    body,
    whole,
    status: ok ? 200 : 502,
    headers: [
      ['content-type', 'application/json; charset=utf-8'],
      ['cache-control', ok ? `public, max-age=${TTL_SECONDS}` : 'no-store'],
      ['x-content-type-options', 'nosniff'],
      ...(ok ? [['etag', await bodyEtag(body)] as [string, string]] : []),
    ],
  };
}

/** A built /rates answer as plain data, which unlike a Response may cross request contexts. */
type BuiltRates = { body: string; whole: boolean; status: number; headers: [string, string][] };

const builtResponse = (built: BuiltRates) =>
  new Response(built.body, { status: built.status, headers: built.headers });

/**
 * One in-flight build per isolate and edition: N requests that miss the cache in the same instant become
 * one upstream fan-out instead of N. This matters more here than the usual stampede does,
 * because bonbast fingerprint-blocks bursts — ten simultaneous token dances from one IP is
 * exactly the shape it punishes. Per-isolate, like every module-scoped thing on Workers, so
 * it is coalescing rather than a global lock; that is all it needs to be.
 *
 * What is shared is data, never a Response: a Response (and its body stream) belongs to the
 * request that made it, and workerd refuses I/O on it from any other — a waiter cloning the
 * first caller's Response fails outright. Each caller builds its own from the same string.
 *
 * The build and its cache write ride the first caller's waitUntil, so a client that gives up
 * (the sync proxy aborts at 8 s) no longer cancels the fan-out half-way: it finishes, lands
 * in the cache, and the next request in this colo gets prices instead of starting over.
 */
const ratesInFlight = new Map<Edition, Promise<BuiltRates>>();

async function coalescedRates(
  edition: Edition,
  cache: Cache,
  key: Request,
  ctx: ExecutionContext,
): Promise<Response> {
  let building = ratesInFlight.get(edition);
  if (building == null) {
    building = buildRates(edition).finally(() => ratesInFlight.delete(edition));
    ratesInFlight.set(edition, building);
    ctx.waitUntil(building.then(async (built) => {
      if (built.status === 200) await cache.put(key, builtResponse(built));
    }).catch((error) => {
      console.error(JSON.stringify({ message: 'rates build or cache write failed', error: errorMessage(error) }));
    }));
  }
  return builtResponse(await building);
}

// ───────────────────────── rates, built ahead ─────────────────────────

/**
 * Both editions rebuilt every five minutes into KV, so a location whose cache is empty answers from
 * there instead of making whoever asked first wait out the fan-out, about 2 s. One edition per
 * schedule, each with an invocation's own limits, and two minutes apart because they share most of
 * their sources. The strings are the crons in cloudflare.config.ts.
 */
export const RATES_SCHEDULES: Record<string, Edition> = {
  '*/5 * * * *': 'market',
  '2-57/5 * * * *': 'official',
};
// Three runs, because a run that finds a source down stores nothing, as 2 of the first 5 did.
const PREBUILT_TTL_SECONDS = 15 * 60;
const prebuiltKey = (edition: Edition) => `rates/${edition}/${RATES_CACHE_VERSION}`;
const CATALOGUE_KEY = `catalogue/${RATES_CACHE_VERSION}`;

/**
 * Only a whole build is kept. A source may refuse the schedule and still answer a request, and a
 * stored answer without it would go to every phone; unstored, the last good one stands until it
 * expires and then each location builds for itself, as it did before there was a schedule.
 *
 * CoinGecko refuses about 270 builds a day with a 429 (three days to 2026-12-23), so its last whole
 * catalogue is kept with no expiry and stands in for it. Whole means with token contracts: without
 * them every phone would lose the wallets it can track.
 */
async function prebuildRates(env: Env, edition: Edition): Promise<void> {
  if (env.RATES == null) return;
  const last = await env.RATES.get<Coin[]>(CATALOGUE_KEY, 'json') ?? [];
  const built = await buildRates(edition, last);
  // From one edition, and only when it changed: KV's free plan takes 1,000 writes a day, and the
  // two feeds are up to 576 of them.
  const { coins } = JSON.parse(built.body) as { coins: Coin[] };
  if (edition === 'market' && hasContracts(coins) && JSON.stringify(coins) !== JSON.stringify(last)) {
    await env.RATES.put(CATALOGUE_KEY, JSON.stringify(coins));
  }
  if (built.status !== 200 || !built.whole) return;
  await env.RATES.put(prebuiltKey(edition), JSON.stringify(built), { expirationTtl: PREBUILT_TTL_SECONDS });
}

/** The schedule's last build, or null for the request to make its own. KV down is never prices down. */
async function prebuiltRates(env: Env, edition: Edition): Promise<Response | null> {
  try {
    const built = await env.RATES?.get<BuiltRates>(prebuiltKey(edition), 'json');
    return built == null ? null : builtResponse(built);
  } catch (error) {
    console.error(JSON.stringify({ message: 'prebuilt rates read failed', error: errorMessage(error) }));
    return null;
  }
}

// ───────────────────────── usage ─────────────────────────

/**
 * What the phones say about themselves, and all of it. The day's first rates request carries
 * `X-MuchToman-Daily: <version> <installer>` (the PWA's installer is `pwa`, forwarded by the sync
 * Worker's proxy), and a crash report is a POST she agreed to. Each is one data point in its own
 * Analytics Engine dataset (`USAGE`, `CRASHES` in cloudflare.config.ts). This Worker can only write them;
 * /usage reads the daily one back over the SQL API with a read-only token, and the crashes are only
 * ever read by hand (DEVELOPMENT.md § Usage and crash reports). A point is two tokens, not a phone:
 * there is no id to fill.
 *
 * ponytail: anyone can send the header, and there is no id to dedupe on, by design. Per-IP limits
 * would undercount Iranian carriers, whose CGNAT puts whole cities behind a few addresses. Past
 * Analytics Engine's free writes a day it starts sampling; SUM(_sample_interval) keeps the totals
 * honest, so nothing here changes until the bill does.
 */
function usageField(value: string | undefined): string {
  return (value ?? '').replace(/[^0-9A-Za-z._+-]/g, '').slice(0, 64) || 'unknown';
}

export function countDaily(env: Env, header: string | null): void {
  if (header == null || env.USAGE == null) return;
  const [version, installer] = header.trim().split(/\s+/);
  // Never allowed to cost the prices: a failed count is a log line.
  try {
    env.USAGE.writeDataPoint({ blobs: [usageField(version), usageField(installer)] });
  } catch (error) {
    console.error(JSON.stringify({ message: 'daily count failed', error: errorMessage(error) }));
  }
}

// The app caps a report at 4,000 characters.
const MAX_CRASH_REPORT_BYTES = 8 * 1024;
const crashLimiter = new TokenBucket(10, 10 / (60 * 60 * 1000));

// What she writes in تنظیمات ← درباره ← بازخورد, mailed through a binding pinned at both ends
// (cloudflare.config.ts): this endpoint can only ever write to the one inbox, from the one address, so
// it is a form and not a relay. The app caps a message at 2,000 characters — Persian is two bytes
// a character, so 8 KB holds it and the JSON around it.
const MAX_FEEDBACK_BYTES = 8 * 1024;
const MAX_FEEDBACK_CHARS = 2_000;
const MAX_CONTACT_CHARS = 100;
// Per address. The PWA's messages come through the sync Worker's proxy, which hands on the
// browser's own address (sync/src/index.ts), so each iPhone gets its own ten an hour too.
const feedbackLimiter = new TokenBucket(10, 10 / (60 * 60 * 1000));
const PLAIN_EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
// Builds up to 1.5.6 also asked for a Telegram ID; a Telegram username is 5–32 of these, a letter first.
const TELEGRAM_ID = /^@?([A-Za-z][A-Za-z0-9_]{4,31})$/;

/**
 * Her words, the way back to her if she left one, and which build and phone sent them — nothing
 * the request did not say. Control characters go (a newline stays in the message, where it is
 * hers), and her contact only becomes the Reply-To when it is plainly an address, so a crafted one
 * can never reach a header. The HTML part is what a mail app shows: right to left, the Latin
 * fields isolated so «نسخه: dev-1.5.1» keeps its order, every field escaped so nothing she typed
 * becomes markup. Null when there is nothing to send.
 */
export function feedbackEmail(body: unknown): EmailMessageBuilder | null {
  const record = asRecord(body);
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  const line = (value: unknown): string =>
    text(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, MAX_CONTACT_CHARS);
  const message = text(record.message).replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '')
    .trim().slice(0, MAX_FEEDBACK_CHARS);
  if (message === '') return null;
  const contact = line(record.contact);
  // Absent from builds before the field existed; the row is left out rather than guessed.
  const device = line(record.device);
  const version = usageField(text(record.version));
  const isEmail = PLAIN_EMAIL.test(contact);
  const telegram = TELEGRAM_ID.exec(contact)?.[1];
  const ltr = (html: string) => `<span dir="ltr">${html}</span>`;
  const contactHtml = isEmail ? ltr(`<a href="mailto:${escapeHtml(contact)}">${escapeHtml(contact)}</a>`)
    : telegram ? ltr(`<a href="https://t.me/${telegram}">@${telegram}</a>`)
    : contact ? ltr(escapeHtml(contact)) : 'نذاشته';
  const row = (label: string, html: string) =>
    `<tr><td style="padding:3px 0 3px 20px;color:#888;white-space:nowrap">${label}</td><td>${html}</td></tr>`;
  return {
    from: { email: 'feedback@muchtoman.com', name: 'چقدر تومن' },
    to: 'hey@muchtoman.com',
    subject: `بازخورد چقدر تومن · ${version}`,
    ...(isEmail ? { replyTo: contact } : {}),
    text: `${message}\n\n—\nراه تماس: ${contact || 'نذاشته'}\nنسخه: ${version}\n${device ? `دستگاه: ${device}\n` : ''}`,
    html: '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"></head>' +
      '<body dir="rtl" style="margin:0;padding:16px;font-family:Vazirmatn,system-ui,Tahoma,sans-serif">' +
      '<div dir="auto" style="font-size:16px;line-height:1.9;border-right:3px solid #9fe870;padding:2px 14px 2px 0">' +
      `${escapeHtml(message).replace(/\n/g, '<br>')}</div>` +
      '<table dir="rtl" style="margin-top:20px;font-size:13px;line-height:1.6;border-collapse:collapse">' +
      row('راه تماس', contactHtml) + row('نسخه', ltr(escapeHtml(version))) +
      (device ? row('دستگاه', ltr(escapeHtml(device))) : '') +
      '</table></body></html>',
  };
}

const USAGE_DAYS = 90;
const USAGE_SLOT = /<!--usage-->[\s\S]*?<!--\/usage-->/;

/** Installer package → the name people know it by. Anything else is a downloaded APK. */
const STORES: Record<string, string> = {
  'com.farsitel.bazaar': 'کافه‌بازار',
  'ir.mservices.market': 'مایکت',
  'com.android.vending': 'گوگل‌پلی',
  pwa: 'نسخهٔ PWA',
};
const DIRECT_INSTALL = 'گیت‌هاب و نصب مستقیم';
const MAX_VERSION_ROWS = 10;

type UsageRow = { day: string; version: string; source: string; devices: number };

// Analytics Engine keeps three months, which is where USAGE_DAYS comes from. Timestamps are UTC,
// the same day the phone counts in (utcDay in Diagnostics.kt).
const USAGE_SQL = `SELECT toStartOfDay(timestamp) AS day, blob1 AS version, blob2 AS source,
  SUM(_sample_interval) AS devices
FROM muchtoman_daily
WHERE timestamp > NOW() - INTERVAL '${USAGE_DAYS + 1}' DAY
GROUP BY day, version, source
FORMAT JSON`;

/**
 * The last 90 days of totals, cached at the edge for an hour: the page is public, and a refresh
 * loop must not turn into a SQL API call per request. Null without the two read secrets, and the
 * page keeps its "not available" line.
 */
async function usageRows(env: Env, ctx: ExecutionContext): Promise<UsageRow[] | null> {
  if (!env.ANALYTICS_ACCOUNT_ID || !env.ANALYTICS_TOKEN) return null;
  const cache = caches.default;
  const key = new Request(`${PUBLIC_ORIGIN}/__cache/usage/v2`, { method: 'GET' });
  const hit = await cache.match(key);
  if (hit != null) return await hit.json<UsageRow[]>();
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.ANALYTICS_ACCOUNT_ID}/analytics_engine/sql`,
    { method: 'POST', headers: { authorization: `Bearer ${env.ANALYTICS_TOKEN}` }, body: USAGE_SQL },
  );
  if (!res.ok) throw new Error(`analytics sql ${res.status}`);
  // The day comes back as a DateTime, and the sum as a string (UInt64 does not fit a JSON number).
  const { data } = await res.json<{ data: { day: string; version: string; source: string; devices: string | number }[] }>();
  const rows = data.map((row) => ({
    day: String(row.day).slice(0, 10),
    version: row.version,
    source: row.source,
    devices: Number(row.devices) || 0,
  }));
  ctx.waitUntil(cache.put(key, Response.json(rows, { headers: { 'cache-control': 'public, max-age=3600' } }))
    .catch((error: unknown) => {
      console.error(JSON.stringify({ message: 'usage cache write failed', error: errorMessage(error) }));
    }));
  return rows;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const faDay = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const dayFa = (day: string) => faDay.format(new Date(`${day}T00:00:00Z`));

/** 1, 2, 5 × 10ⁿ: the gridline a reader can take in without doing arithmetic. */
function niceCeil(n: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(n, 1)));
  return [1, 2, 5, 10].map((m) => m * p).find((v) => v >= n)!;
}

function sumBy(rows: UsageRow[], key: (row: UsageRow) => string): [string, number][] {
  const out = new Map<string, number>();
  for (const row of rows) out.set(key(row), (out.get(key(row)) ?? 0) + row.devices);
  return [...out].sort((a, b) => b[1] - a[1]);
}

/** A whole-number share that truncates like every other figure, so a sliver never reads as ۰٪. */
function shareFa(n: number, total: number): string {
  const p = Math.floor((n * 100) / total);
  return p < 1 ? 'زیر ۱٪' : `${faDigits(String(p))}٪`;
}

// A length on the page, not a figure anyone reads, so a tenth of a percent is plenty.
const pct = (fraction: number) => `${Math.round(fraction * 1000) / 10}%`;

function tableFa(caption: string, head: string, rows: [string, number][], share = false): string {
  const total = rows.reduce((sum, [, n]) => sum + n, 0);
  return `<table><caption>${caption}</caption><thead><tr><th>${head}</th><th class="n">گوشی</th>` +
    `${share ? '<th class="n">سهم</th>' : ''}</tr></thead><tbody>` +
    rows.map(([name, n]) => `<tr><td><bdi>${escapeHtml(name)}</bdi>` +
      `${share ? `<span class="meter" style="--p:${pct(n / total)}"></span>` : ''}</td><td class="n">${faFigure(n)}</td>` +
      `${share ? `<td class="n">${shareFa(n, total)}</td>` : ''}</tr>`).join('') +
    '</tbody></table>';
}

/**
 * The numbers, as HTML for the page's slot. Up to yesterday only: today is still being counted, and
 * a half-day bar at the end reads as everyone leaving. Days before the first count were not zero,
 * they were not counted, so they get no bar and no row.
 *
 * There is no "people in total": with no id, two days from one phone look like two phones. The
 * running total is phone-days, and the page's note says so.
 */
export function renderUsage(rows: UsageRow[], now = Date.now()): string {
  const window = Array.from({ length: USAGE_DAYS }, (_, i) =>
    new Date(now - (USAGE_DAYS - i) * 86_400_000).toISOString().slice(0, 10));
  const perDay = new Map(sumBy(rows, (row) => row.day));
  const count = (day: string) => perDay.get(day) ?? 0;
  const first = window.findIndex((day) => count(day) > 0);
  if (first < 0) return '<p class="empty">هنوز هیچ روزی شمرده نشده.</p>';

  const counted = window.slice(first);
  const start = counted[0];
  const yesterday = counted[counted.length - 1];
  const counts = counted.map(count);
  const last = rows.filter((row) => row.day === yesterday);

  // Floored at ten so the half-way gridline is always a whole number.
  const top = niceCeil(Math.max(...counts, 10));
  const n = counted.length;
  const peakAt = counts.indexOf(Math.max(...counts));
  // A week names every day; past that, four or five dates counted back from yesterday, and the
  // figures only over yesterday and the peak (hover shows the rest) so labels never collide.
  const step = n <= 7 ? 1 : Math.ceil(n / 4);
  const bars = counted.map((day, i) => {
    const latest = i === n - 1;
    const shown = n <= 7 || latest || i === peakAt;
    const named = (n - 1 - i) % step === 0;
    return `<li class="day${latest ? ' last' : ''}${shown ? ' shown' : ''}" style="--h:${pct(counts[i] / top)}" ` +
      `title="${dayFa(day)} · ${faFigure(counts[i])} گوشی"><div class="col"><b>${faFigure(counts[i])}</b><i></i></div>` +
      `<span>${named ? (latest ? 'دیروز' : dayFa(day)) : ''}</span></li>`;
  }).join('');

  const versions = sumBy(last, (row) => row.version);
  const rest = versions.slice(MAX_VERSION_ROWS).reduce((sum, [, n]) => sum + n, 0);

  // Words carry the direction; the page has no colour for up or down.
  const diff = counted.length > 1 ? count(yesterday) - count(counted[counted.length - 2]) : null;
  const change = diff == null ? ''
    : diff === 0 ? '<p class="label">همون قدر که پریروز</p>'
    : `<p class="label">${faFigure(Math.abs(diff))} تا ${diff > 0 ? 'بیشتر' : 'کمتر'} از پریروز</p>`;
  const stat = (label: string, figure: number, note: string) =>
    `<div><dt>${label}</dt><dd class="figure">${faFigure(figure)}</dd><dd>${note}</dd></div>`;
  const peak = counted[peakAt];
  // One day would only repeat the hero; a week's average needs a whole week.
  const stats = counted.length < 2 ? '' : '<dl class="stats">' +
    (counted.length >= 7
      ? stat('میانگین هر روز', Math.floor(counted.slice(-7).reduce((s, d) => s + count(d), 0) / 7), 'هفت روز گذشته')
      : '') +
    stat('بیشترین در یک روز', count(peak), dayFa(peak)) +
    stat('روی هم', counted.reduce((s, d) => s + count(d), 0), `روز استفاده از ${dayFa(start)}`) +
    '</dl>';
  const since = first > 0
    ? `از ${dayFa(start)} که شمارش شروع شد`
    : `${faDigits(String(USAGE_DAYS))} روز گذشته`;

  return `<section class="hero"><p class="label">گوشی‌هایی که دیروز برنامه رو باز کردن</p>` +
    `<p class="figure">${faFigure(count(yesterday))}</p>${change}</section>${stats}` +
    `<figure class="chart"><figcaption>گوشی‌های فعال هر روز، ${since}</figcaption>` +
    `<div class="plot" role="img" aria-label="گوشی‌های فعال هر روز از ${dayFa(start)} تا ${dayFa(yesterday)}؛ ` +
    `بیشترین ${faFigure(counts[peakAt])}. جدول روزبه‌روز پایین صفحه است.">` +
    `<div class="ticks"><span>${faFigure(top)}</span><span>${faFigure(top / 2)}</span><span>۰</span></div>` +
    `<ol class="bars">${bars}</ol></div></figure>` +
    '<div class="tables">' +
    tableFa('دیروز، به تفکیک فروشگاه', 'فروشگاه', sumBy(last, (row) => STORES[row.source] ?? DIRECT_INSTALL), true) +
    tableFa('دیروز، به تفکیک نسخه', 'نسخه', [
      ...versions.slice(0, MAX_VERSION_ROWS),
      ...(rest > 0 ? [['بقیه', rest] as [string, number]] : []),
    ], true) +
    '</div>' +
    `<details><summary>همهٔ عددها، روزبه‌روز</summary>` +
    tableFa('گوشی‌های فعال هر روز', 'روز', counted.map((day) => [dayFa(day), count(day)] as [string, number]).reverse()) +
    '</details>';
}

async function usagePage(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const page = await env.ASSETS.fetch(request);
  if (!page.ok) return page;
  let html = await page.text();
  try {
    const rows = await usageRows(env, ctx);
    if (rows != null) html = html.replace(USAGE_SLOT, renderUsage(rows));
  } catch (error) {
    // The page's own "not available" line stays in the slot.
    console.error(JSON.stringify({ message: 'usage query failed', error: errorMessage(error) }));
  }
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=300',
      'x-content-type-options': 'nosniff',
    },
  });
}

/**
 * The landing page's static files (see `assets` in cloudflare.config.ts for why the code serves them),
 * and the usage datasets. All of those are optional so a Worker without them still serves prices;
 * /usage then says it has nothing yet.
 */
interface Env {
  ASSETS: Fetcher;
  /** The rates the schedule built ahead. Absent in tests and local dev, where requests build their own. */
  RATES?: KVNamespace;
  USAGE?: AnalyticsEngineDataset;
  CRASHES?: AnalyticsEngineDataset;
  /** Pinned to hey@muchtoman.com, from feedback@ (cloudflare.config.ts). Absent in tests and local dev. */
  FEEDBACK?: SendEmail;
  /** Read-only (Account Analytics: Read), for /usage's SQL query. Secrets, not vars. */
  ANALYTICS_ACCOUNT_ID?: string;
  ANALYTICS_TOKEN?: string;
}

export default {
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const edition = RATES_SCHEDULES[controller.cron];
    if (edition != null) await prebuildRates(env, edition);
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/coin-icon') {
      if (request.method !== 'GET') {
        return textResponse('Method not allowed', 405, 'GET');
      }
      return fetchCoinIcon(url);
    }

    if (url.pathname === APK_PATH || url.pathname === `${APK_PATH}/lite`) {
      if (request.method !== 'GET') {
        return textResponse('Method not allowed', 405, 'GET');
      }
      try {
        return await fetchApk(request, ctx, url.pathname.endsWith('/lite'));
      } catch (error) {
        console.error(JSON.stringify({ message: 'apk proxy failed', error: errorMessage(error) }));
        return textResponse('Download unavailable', 502);
      }
    }

    if (url.pathname === '/wallet-balance') {
      if (request.method !== 'POST') {
        return textResponse('Method not allowed', 405, 'POST');
      }
      // Before the body is even read: a throttled caller costs headers, not upstream RPCs.
      const verdict = walletLimiter.take(
        request.headers.get('cf-connecting-ip') ?? 'unknown',
        Date.now(),
      );
      if (!verdict.ok) {
        return new Response(JSON.stringify({ code: 'rate_limited' }), {
          status: 429,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            'retry-after': String(verdict.retryAfterSeconds),
          },
        });
      }
      const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      if (contentType !== 'application/json') {
        return jsonResponse({ code: 'invalid_request' }, 415);
      }
      try {
        const text = await readTextLimited(
          request.body,
          request.headers,
          MAX_WALLET_REQUEST_BYTES,
        );
        const amount = await lookupWalletBalance(JSON.parse(text));
        return jsonResponse({ amount, updatedAt: Date.now() });
      } catch (error) {
        if (error instanceof BodyTooLargeError) {
          return jsonResponse({ code: 'invalid_request' }, 413);
        }
        if (error instanceof WalletInputError || error instanceof SyntaxError) {
          const code = error instanceof WalletInputError ? error.code : 'invalid_request';
          return jsonResponse({ code }, 400);
        }
        console.error(JSON.stringify({ message: 'wallet lookup failed', error: errorMessage(error) }));
        return jsonResponse({ code: 'unavailable' }, 502);
      }
    }

    if (url.pathname === '/usd-history') {
      if (request.method !== 'GET') {
        return textResponse('Method not allowed', 405, 'GET');
      }
      const cache = caches.default;
      const key = new Request(
        `${PUBLIC_ORIGIN}/__cache/usd-history/${USD_HISTORY_CACHE_VERSION}`,
        { method: 'GET' },
      );
      const hit = await cache.match(key);
      if (hit) return hit;
      try {
        const res = await buildUsdHistory();
        ctx.waitUntil(cache.put(key, res.clone()));
        return res;
      } catch (error) {
        console.error(JSON.stringify({ message: 'usd history failed', error: errorMessage(error) }));
        return jsonResponse({ code: 'unavailable' }, 502);
      }
    }

    if (url.pathname === '/cars' || url.pathname.startsWith('/cars/')) {
      if (request.method !== 'GET') {
        return textResponse('Method not allowed', 405, 'GET');
      }
      try {
        const parts = url.pathname.split('/').slice(2).map(decodeURIComponent);
        if (parts.length > 2) throw new UnknownCarError();
        const [brand, model] = parts;
        if (brand === 'catalog' && model == null) {
          return jsonResponse(await carCatalog(ctx), 200, `public, max-age=${CATALOG_CLIENT_SECONDS}`);
        }
        return carsResponse(
          brand == null ? await carBrands(ctx)
            : model == null ? await carModels(brand, ctx)
            : await carYears(brand, model, ctx),
        );
      } catch (error) {
        if (error instanceof UnknownCarError || error instanceof URIError) {
          return jsonResponse({ code: 'unknown' }, 404);
        }
        console.error(JSON.stringify({ message: 'car prices failed', error: errorMessage(error) }));
        return jsonResponse({ code: 'unavailable' }, 502);
      }
    }

    if (url.pathname === '/crash') {
      if (request.method !== 'POST') {
        return textResponse('Method not allowed', 405, 'POST');
      }
      // Any web page can make its visitors' browsers send a text/plain POST here, and every
      // browser stamps a POST with Origin; the app never does. Builds already installed send
      // text/plain, so the content type cannot be the line. Refused before the limiter, so a
      // flood does not spend her own ten an hour either.
      if (request.headers.has('origin')) return textResponse('Not from a browser', 403);
      if (!crashLimiter.take(request.headers.get('cf-connecting-ip') ?? 'unknown', Date.now()).ok) {
        return textResponse('Too many reports', 429);
      }
      try {
        const report = (await readTextLimited(request.body, request.headers, MAX_CRASH_REPORT_BYTES)).trim();
        if (report === '') return textResponse('Empty report', 400);
        if (env.CRASHES == null) return textResponse('Report not stored', 503);
        // The phone deletes its copy on a 2xx. writeDataPoint queues rather than confirms, so a
        // 2xx means the runtime took it; a throw here is the only failure it reports.
        env.CRASHES.writeDataPoint({ blobs: [report] });
        return new Response(null, { status: 204 });
      } catch (error) {
        if (error instanceof BodyTooLargeError) return textResponse('Report too large', 413);
        console.error(JSON.stringify({ message: 'crash report failed', error: errorMessage(error) }));
        return textResponse('Report not stored', 502);
      }
    }

    if (url.pathname === '/feedback') {
      if (request.method !== 'POST') {
        return textResponse('Method not allowed', 405, 'POST');
      }
      // JSON only: a cross-site page can send a "simple" POST without asking, but not one
      // marked application/json, so this is what keeps other sites from mailing hey@ through
      // their visitors. The app and the PWA (via the sync proxy, which passes the type on) both
      // send it. Before the limiter, so a flood does not spend a visitor's own ten an hour.
      const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      if (contentType !== 'application/json') return textResponse('Not JSON', 415);
      if (!feedbackLimiter.take(request.headers.get('cf-connecting-ip') ?? 'unknown', Date.now()).ok) {
        return textResponse('Too many messages', 429);
      }
      try {
        const email = feedbackEmail(JSON.parse(await readTextLimited(request.body, request.headers, MAX_FEEDBACK_BYTES)));
        if (email == null) return textResponse('Empty message', 400);
        if (env.FEEDBACK == null) return textResponse('Message not sent', 503);
        // The app keeps her draft until a 2xx, so a failure here costs her a tap, not the words.
        await env.FEEDBACK.send(email);
        return new Response(null, { status: 204 });
      } catch (error) {
        if (error instanceof BodyTooLargeError) return textResponse('Message too large', 413);
        if (error instanceof SyntaxError) return textResponse('Not JSON', 400);
        // The error, never the message: her words go to the inbox and nowhere else, logs included.
        console.error(JSON.stringify({ message: 'feedback not sent', error: errorMessage(error) }));
        return textResponse('Message not sent', 502);
      }
    }

    // The landing page everywhere except the API hostnames — rates. and workers.dev keep
    // answering with the usage line so the rates origin never turns into a website, and
    // `wrangler dev` on localhost gets the page like the apex does.
    const edition: Edition | null = url.pathname === '/rates' ? 'market'
      : url.pathname === '/rates/official' ? 'official' : null;
    if (edition == null) {
      if (url.hostname !== 'rates.muchtoman.com' && !url.hostname.endsWith('.workers.dev')) {
        if (url.pathname === '/usage') return await usagePage(request, env, ctx);
        return await landingPage(request, env);
      }
      return textResponse(
        'muchtoman: GET /rates, GET /rates/official, GET /usd-history, GET /cars, GET /coin-icon, GET /download, POST /wallet-balance, POST /crash, or POST /feedback\n',
        404,
      );
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return textResponse('Method not allowed', 405, 'GET, HEAD');
    }
    // Before the cache, so a 304 counts the same as a full body.
    countDaily(env, request.headers.get('x-muchtoman-daily'));

    const cache = caches.default;
    const key = new Request(
      `${PUBLIC_ORIGIN}/__cache/rates/${edition}/${encodeURIComponent(RATES_CACHE_VERSION)}`,
      { method: 'GET' },
    );

    // The versioned key makes a catalogue schema change miss stale entries in every Cloudflare
    // location after deployment. There is deliberately no public cache-bypass query: it let an
    // unauthenticated caller force the full upstream fan-out on every request.
    const hit = await cache.match(key);
    const res = hit ?? await prebuiltRates(env, edition) ?? await coalescedRates(edition, cache, key, ctx);

    // Conditional requests: the body is mostly the coin catalogue, and mobile data there is
    // metered. A phone re-asking within the TTL with the etag it already has gets 304 and
    // pays for headers. The comparison is RFC 9110's weak one; the etag itself is strong.
    const etag = res.headers.get('etag');
    if (res.status === 200 && etag != null &&
      etagMatches(request.headers.get('if-none-match'), etag)) {
      await cancelBody(res.body);
      return new Response(null, {
        status: 304,
        headers: {
          etag,
          'cache-control': res.headers.get('cache-control') ?? 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    }
    if (request.method === 'HEAD') {
      await cancelBody(res.body);
      return new Response(null, { status: res.status, headers: res.headers });
    }
    return res;
  },
} satisfies ExportedHandler<Env>;
