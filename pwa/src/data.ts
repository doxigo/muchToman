/**
 * Data.kt's wealth half and AppVm's holding/rate/wallet actions, one to one. The SMS fold stays
 * with the ledger; where Kotlin summed `bankTotal(bankAccounts, disabledBanks)` this takes the
 * figure as `bankToman` — null when there are no bank accounts to show at all.
 *
 * Network: `/rates`, `/cars` and `/wallet-balance` are fetched same-origin (the sync Worker proxies both;
 * the page's CSP is connect-src 'self'), and coin logos are rewritten to its `/coin-icon` proxy.
 * There is no APK update note in a browser, so the payload's `latest` is dropped unread.
 */
import { useEffect, useState } from 'preact/hooks';
import { refreshCars } from './cars';
import { BANK_ID, STATIC_BY_ID, TOMAN_BY_DEFINITION, TOMAN_ID, catalogOrdered, coinType, resolveType, searchKey, stockType } from './catalog';
import type { AssetType, Stock } from './catalog';
import { faAgo, faCompact, faDecimal, faHeld, faNumber, moneyUnit } from './format';
import { DAY_MS } from './jalali';
import { holdingKey } from './model';
import type { CarLink, Coin, Holding, Rates, WalletLink, WalletOption } from './model';
import { QUIET_AFTER_DAYS, sanitizeQuips } from './quips';
import { BANKS, MAX_PLAUSIBLE_RIAL, bankFa } from './sms';
import { INSTALLMENT_UNIT_CHIPS } from './installments';
import type { Bank } from './sms';
import { batch, pref, rows, setPref } from './state';

// ---- pure ------------------------------------------------------------------------------------

export interface Totals { toman: number; missing: string[] }
export interface Change { delta: number; percent: number | null; sinceDay: number }
/** What one recordable day adds to the histories; `assets` is the assetRates pref. */
export interface DayRecord { history: Record<string, number>; rates: Record<string, number>; assets: AssetRates }
/** Asset id → UTC epoch day → Toman per unit (Data.kt Store.assetRates). */
export type AssetRates = Record<string, Record<string, number>>;
export interface WalletBalance { amount: number; updatedAt: number }
export interface AssetShareItem { name: string; toman: number }
/** One bank balance as the family share needs it: Sms.kt BankAccount's fields, balance in Toman. */
export interface BankShare { bank: string; balance: number; anchored: boolean }

export const EMPTY_RATES: Rates = { updatedAt: 0, toman: {}, coins: [] };
export const HISTORY_KEEP_DAYS = 400;
export const WALLET_SNAPSHOT_MAX_AGE_MS = 10 * 60_000;
const MAX_FUTURE_CLOCK_SKEW_MS = 5 * 60_000;

/** A rate map lookup that cannot land on Object.prototype ("constructor" is a legal coin id). */
const rateOf = (rates: Record<string, number>, id: string): number | undefined =>
  Object.hasOwn(rates, id) ? rates[id] : undefined;

/** What to print for a holding: her name for it, never blank. */
export const nameOr = (h: Holding, fallback: string): string => (h.label.trim() ? h.label : fallback);
/** A fresh Holding.id, only ever minted when she adds one. */
export const newHoldingId = (): string => crypto.randomUUID();

/**
 * Anything with no rate is left OUT of the total and named in `missing` — counting it as zero
 * would show a total wrong in the reassuring direction, the worst failure here.
 */
export function computeTotals(holdings: Holding[], rates: Record<string, number>): Totals {
  let sum = 0;
  const missing: string[] = [];
  for (const h of holdings) {
    if (h.excluded) continue; // set aside on purpose — not summed, and not "missing" either
    const rate = rateOf(rates, h.typeId);
    const value = rate === undefined ? undefined : h.amount * rate;
    const next = value === undefined ? undefined : sum + value;
    if (!Number.isFinite(h.amount) || rate === undefined || !Number.isFinite(rate) || rate <= 0 ||
      value === undefined || !Number.isFinite(value) || next === undefined || !Number.isFinite(next)) {
      missing.push(h.typeId);
    } else {
      sum = next;
    }
  }
  return { toman: sum, missing };
}

/** One total per UTC epoch day; the same day converges to its last good total; ≤ 400 days. */
export function recordDay(history: Record<string, number>, epochDay: number, total: number): Record<string, number> {
  const next: Record<string, number> = { ...history, [epochDay]: total };
  const days = Object.keys(next);
  if (days.length <= HISTORY_KEEP_DAYS) return next;
  return Object.fromEntries(
    days.map(Number).sort((a, b) => a - b).slice(-HISTORY_KEEP_DAYS).map((d) => [String(d), next[d]]),
  );
}

/**
 * What the list shows: her holdings, plus one row for every bank account right after her cash,
 * so تومان reads cash, then bank. Never persisted: its amount is not hers to type.
 */
export function listHoldings(holdings: Holding[], bankToman: number | null): Holding[] {
  if (bankToman === null) return holdings;
  const bank: Holding = { typeId: BANK_ID, amount: bankToman, excluded: false, wallet: null, label: '', id: '' };
  const cash = holdings.findIndex((h) => h.typeId === TOMAN_ID);
  return cash < 0 ? [bank, ...holdings] : [...holdings.slice(0, cash + 1), bank, ...holdings.slice(cash + 1)];
}

/**
 * دارایی as shared with the family: her holdings priced with these rates, then one line per bank.
 * The hero total's own rules — set-aside stays home, unpriced is left out rather than shared as
 * zero, a switched-off bank is out — with `familyExcluded` as the family-only veto on top.
 */
export function assetShareItems(
  holdings: Holding[], rates: Record<string, number>, coins: Coin[], stocks: Stock[],
  bankAccounts: BankShare[], disabledBanks: string[], familyExcluded: string[],
): AssetShareItem[] {
  const own = holdings.filter((h) => !h.excluded).flatMap((h) => {
    const rate = rateOf(rates, h.typeId);
    return rate === undefined ? [] : [{ name: nameOr(h, resolveType(h.typeId, coins, stocks).fa), toman: h.amount * rate }];
  });
  const banks = bankAccounts
    .filter((a) => a.anchored && !disabledBanks.includes(a.bank) && !familyExcluded.includes(a.bank))
    .map((a) => ({ name: bankFa(a.bank), toman: a.balance }));
  return safeAssetShareItems([...own, ...banks]);
}

/**
 * Builds before this one sent «بانک » in front of a name that already carries it («بانک بانک سامان»),
 * and a member on such a build keeps sending it. Folded where the row is read, as Kotlin does.
 */
export function undoubledBankName(name: string): string {
  const rest = name.startsWith('بانک ') ? name.slice('بانک '.length) : name;
  return rest !== name && BANKS.some((b) => b.fa === rest) ? rest : name;
}

/**
 * Which bank a member's shared line is, from its name alone (Data.kt `sharedBankOf`): the share is a
 * name and a figure, and a bank's line is sent under its `fa` exactly. Compared as search does, so a
 * ZWNJ or an Arabic ی does not lose the logo; a name she chose herself matches nothing.
 */
export function sharedBankOf(name: string): Bank | null {
  const key = searchKey(name);
  return BANKS.find((b) => searchKey(b.fa) === key) ?? null;
}

/**
 * The catalogue asset a member's shared line names (Data.kt `sharedTypeOf`): a fixed asset first, as
 * resolveType has it, then the coins this browser knows. A renamed holding matches nothing.
 */
export function sharedTypeOf(name: string, coins: Coin[], stocks: Stock[] = []): AssetType | null {
  const key = searchKey(name);
  const named = (t: AssetType): boolean => searchKey(t.fa) === key;
  return [...STATIC_BY_ID.values()].find(named) ?? coins.map(coinType).find(named) ?? stocks.map(stockType).find(named) ?? null;
}

/** «۲ ساعت پیش فرستاده»: when a member last sent their دارایی (Data.kt `sharedAgoFa`); null with no time. */
export const sharedAgoFa = (updatedAt: number, now: number): string | null =>
  updatedAt <= 0 ? null : `${faAgo(updatedAt, now)} فرستاده`;

/** Figures old enough to say so in amber, at the bank note's own QUIET_AFTER_DAYS. */
export const sharedStale = (updatedAt: number, now: number): boolean =>
  updatedAt > 0 && now - updatedAt >= QUIET_AFTER_DAYS * DAY_MS;

/**
 * Keeps malformed or overflowing values out of the payload and the receiving ledger. The bound is
 * the ledger's Rial one compared against Toman, exactly as Kotlin compares it.
 */
export function safeAssetShareItems(items: Iterable<AssetShareItem>): AssetShareItem[] {
  const safe: AssetShareItem[] = [];
  let total = 0;
  for (const item of items) {
    if (safe.length === 64) break;
    const next = total + item.toman;
    if (!Number.isFinite(item.toman) || item.toman < 0 || item.toman > MAX_PLAUSIBLE_RIAL ||
      !Number.isFinite(next) || next > MAX_PLAUSIBLE_RIAL) continue;
    safe.push(item);
    total = next;
  }
  return safe;
}

/**
 * Today's history entry, but only a total worth remembering: something on the list, every
 * holding priced, rates younger than a day, every counted wallet read in the last ten minutes.
 * A partial or stale point would draw a crash that never happened. Null: leave history alone.
 */
export function snapshotHistory(
  history: Record<string, number>, list: Holding[], rates: Record<string, number>, ratesUpdatedAt: number, now: number,
): Record<string, number> | null {
  if (!list.length) return null;
  if (now - ratesUpdatedAt > 24 * 60 * 60_000) return null;
  if (list.some((h) => !h.excluded && h.wallet !== null && (
    h.wallet.updatedAt <= 0 || h.wallet.updatedAt > now + MAX_FUTURE_CLOCK_SKEW_MS ||
    now - h.wallet.updatedAt > WALLET_SNAPSHOT_MAX_AGE_MS))) return null;
  const totals = computeTotals(list, rates);
  if (totals.missing.length) return null;
  return recordDay(history, Math.trunc(now / DAY_MS), totals.toman);
}

/**
 * Today's total and today's dollar rate, recorded together or not at all: a rate written on a
 * day the total refused would freeze a closed month against a price already distrusted. No
 * dollar rate leaves the rate history as it was — a missing day reads «no figure», a zero «free».
 */
export function snapshotDay(
  history: Record<string, number>, rateHistory: Record<string, number>, list: Holding[],
  rates: Record<string, number>, ratesUpdatedAt: number, now: number,
  // Required: a caller that forgot them would write an empty map over every series. The per-asset
  // rates ride the dollar's gate, for the dollar's reason. `live` is the market's, never an override.
  assetRates: AssetRates, live: Record<string, number>,
  /** Whose rates to keep — today the types on the list; see recordRates. */
  ids: Iterable<string> = list.map((h) => h.typeId),
  staleIds: string[] = [],
): DayRecord | null {
  const stale = new Set(staleIds);
  if (list.some((h) => !h.excluded && stale.has(h.typeId))) return null;
  const next = snapshotHistory(history, list, rates, ratesUpdatedAt, now);
  if (!next) return null;
  const usd = rateOf(rates, 'usd');
  const good = !stale.has('usd') && usd !== undefined && usd > 0 && Number.isFinite(usd);
  const day = Math.trunc(now / DAY_MS);
  return { history: next, rates: good ? recordDay(rateHistory, day, usd) : rateHistory, assets: recordRates(assetRates, [...ids].filter((id) => !stale.has(id)), live, day) };
}

/** How many recent days recordRates keeps every point of: the sheet's 30 days and their edge. */
export const DAILY_RATE_DAYS = 35;

/**
 * Today's rate for every asset in `ids`, one point a day per asset (Data.kt recordRates). The
 * dollar keeps its own rateHistory, so "usd" is skipped, as is everything priced in Toman by
 * definition; an asset with no live rate today records nothing, never a zero. Past
 * DAILY_RATE_DAYS a series keeps one point a week (the last day of each epoch week) — the phone's
 * prefs sizing, kept here so both store the same thing — and every series is pruned to the
 * horizon on each call, held or not, so an asset she sold ages out.
 */
export function recordRates(series: AssetRates, ids: Iterable<string>, live: Record<string, number>, epochDay: number): AssetRates {
  const next: AssetRates = Object.assign(Object.create(null), series);
  for (const id of ids) {
    if (id === 'usd' || Object.hasOwn(TOMAN_BY_DEFINITION, id)) continue;
    const rate = rateOf(live, id);
    if (rate === undefined || !(rate > 0) || !Number.isFinite(rate)) continue;
    next[id] = { ...(Object.hasOwn(series, id) ? series[id] : {}), [epochDay]: rate };
  }
  const horizon = epochDay - HISTORY_KEEP_DAYS;
  const daily = epochDay - DAILY_RATE_DAYS;
  const out: AssetRates = Object.create(null);
  for (const [id, days] of Object.entries(next)) {
    const weekly = new Map<number, number>();
    for (const d of Object.keys(days).map(Number)) {
      if (d > horizon && d <= daily) weekly.set(Math.floor(d / 7), Math.max(weekly.get(Math.floor(d / 7)) ?? -Infinity, d));
    }
    const keep = new Set(weekly.values());
    const kept = Object.fromEntries(Object.entries(days).filter(([d]) => Number(d) > daily || keep.has(Number(d))));
    if (Object.keys(kept).length) out[id] = kept;
  }
  return out;
}

/** Due after thirty days, or at once when the file she has holds one-time codes. */
export const backupReminderDue = (enabled: boolean, lastExportAt: number, now: number, holdsCodes = false): boolean =>
  enabled && (holdsCodes || lastExportAt <= 0 || now - lastExportAt >= 30 * DAY_MS);

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The history rescaled when what the total *counts* changes without money moving — an asset set
 * aside, a bank switched off — so the chart does not step and every percentage the report quotes
 * stays what it was; it also undoes itself. Refused when the toggle changed what is missing, or
 * either basis is not positive: a zero can never be scaled back.
 */
export function rebaseHistory(history: Record<string, number>, before: Totals, after: Totals): Record<string, number> {
  if (!sameList(before.missing, after.missing)) return history;
  if (before.toman <= 0 || after.toman <= 0) return history;
  const factor = after.toman / before.toman;
  if (!Number.isFinite(factor) || factor === 1) return history;
  return Object.fromEntries(Object.entries(history).map(([day, total]) => [day, total * factor]));
}

/**
 * The change against the newest snapshot at least `windowDays` old, with three days of grace
 * just inside the window; a shorter history is null, never a two-week change sold as a month.
 */
export function changeOver(history: Record<string, number>, today: number, windowDays: number, current: number): Change | null {
  const target = today - windowDays;
  const days = Object.keys(history).map(Number);
  const before = days.filter((d) => d <= target);
  const grace = days.filter((d) => d >= target + 1 && d <= target + 3);
  const day = before.length ? Math.max(...before) : grace.length ? Math.min(...grace) : null;
  if (day === null) return null;
  const base = history[day];
  return { delta: current - base, percent: base > 0 ? (current - base) / base * 100 : null, sinceDay: day };
}

/**
 * The total history in dollars, oldest first: each day's Toman over the rate recorded *that* day
 * (the caller adds today's live rate beside today's live total). A day with no rate drops out
 * rather than borrowing a neighbour's or today's — priced at today's, every past day would
 * re-price itself as the dollar moved, and the line would be the Toman one rescaled, inflation
 * and all. Data.kt usdHistory.
 */
export function usdHistory(history: Record<string, number>, rates: Record<string, number>): Array<[number, number]> {
  return Object.keys(history).map(Number).sort((a, b) => a - b).flatMap((day): Array<[number, number]> => {
    const rate = rates[day];
    return rate > 0 && Number.isFinite(rate) ? [[day, history[day] / rate]] : [];
  });
}

/** First point to last, so it is measured from the first day that has both a total and a rate. */
export function changeAcross(points: Array<[number, number]>): Change | null {
  if (points.length < 2) return null;
  const [day, base] = points[0];
  const delta = points[points.length - 1][1] - base;
  return { delta, percent: base > 0 ? delta / base * 100 : null, sinceDay: day };
}

/**
 * An asset's rate as its sheet charts it (Data.kt rateSeries): what recordRates kept — the
 * dollar's own rateHistory for "usd" — closed with today's live rate. Only real rates survive.
 */
export function rateSeries(id: string, assetRates: AssetRates, rateHistory: Record<string, number>,
  live: number | null | undefined, today: number): Record<string, number> {
  const recorded = id === 'usd' ? rateHistory : Object.hasOwn(assetRates, id) ? assetRates[id] : {};
  const all: Record<string, unknown> = live != null ? { ...recorded, [today]: live } : { ...recorded };
  return Object.fromEntries(Object.entries(all).filter((e): e is [string, number] =>
    /^\d+$/.test(e[0]) && typeof e[1] === 'number' && e[1] > 0 && Number.isFinite(e[1])));
}

/** One window of an asset's rate: its points oldest first, and whether they reach the window's edge. */
export interface RateWindow { points: Array<[number, number]>; change: Change; full: boolean }

/**
 * The last `windowDays` of `series`, from changeOver's own day when the series reaches it (Data.kt
 * rateWindow). A `partial` window settles for what it has; a whole one (the year) is null until
 * there is a year. Null too under two points.
 */
export function rateWindow(series: Record<string, number>, today: number, windowDays: number, partial = false): RateWindow | null {
  const edge = changeOver(series, today, windowDays, 0)?.sinceDay ?? null;
  const inside = Object.keys(series).map(Number).filter((d) => d >= today - windowDays);
  const since = edge ?? (partial && inside.length ? Math.min(...inside) : null);
  if (since === null) return null;
  const points = Object.keys(series).map(Number).filter((d) => d >= since).sort((a, b) => a - b)
    .map((d): [number, number] => [d, series[d]]);
  const change = changeAcross(points);
  return change ? { points, change, full: edge !== null } : null;
}

/**
 * «۳۰ روز: ۱۲٪ بالا رفته» — the window's move in words, its percent truncated (Data.kt rateMoveFa).
 * A window short of its edge names the days it covers; a move under a whole percent says so.
 */
export function rateMoveFa(window: RateWindow, windowFa: string): string {
  const { points, change } = window;
  const label = window.full ? windowFa : `${faNumber(points[points.length - 1][0] - points[0][0])} روز`;
  const way = change.delta > 0 ? 'بالا رفته' : 'پایین اومده';
  const percent = Math.abs(change.percent ?? 0);
  return `${label}: ${change.delta === 0 ? 'ثابت مونده' : percent < 1 ? `کمتر از ۱٪ ${way}` : `${faNumber(percent)}٪ ${way}`}`;
}

/** The chart said as one sentence, for a screen reader (Data.kt rateSpokenFa). */
export const rateSpokenFa = (assetFa: string, window: RateWindow, move: string): string =>
  `نمودار نرخ ${assetFa}، ${move}؛ از ${faCompact(window.points[0][1])} به ${faCompact(window.points[window.points.length - 1][1])} ${moneyUnit()}.`;

/**
 * Her total against the dollar over one window, in percent: what the Toman figure did, what the
 * dollar's rate did, and what that leaves her with in dollars. In Toman the total climbs with
 * inflation almost whatever she does; the rate's own move beside it says whether she is richer.
 */
export interface DollarLens { wealth: number; dollar: number; real: number; sinceDay: number }

/**
 * From changeOver's own day, so «دارایی‌ات» states the change pill's figure. Null when that day has
 * no recorded rate — a neighbour's would be the re-pricing usdHistory refuses. Data.kt dollarLens.
 */
export function dollarLens(history: Record<string, number>, rateHistory: Record<string, number>, today: number,
  current: number, usdNow: number | null | undefined, windowDays = 30): DollarLens | null {
  if (usdNow == null || !(usdNow > 0) || !Number.isFinite(usdNow) || !(current > 0)) return null;
  const day = changeOver(history, today, windowDays, current)?.sinceDay;
  if (day == null) return null;
  const base = history[day];
  const rate = rateHistory[day];
  if (!(base > 0) || !(rate > 0) || !Number.isFinite(rate)) return null;
  return {
    wealth: (current / base - 1) * 100,
    dollar: (usdNow / rate - 1) * 100,
    real: ((current / usdNow) / (base / rate) - 1) * 100,
    sinceDay: day,
  };
}

/**
 * What the Toman she holds today lost against the dollar over the lens's window, in dollars: today's
 * balance read at two rates, so it claims nothing about what she held then. Negative when the
 * dollar fell. Data.kt heldTomanCostUsd.
 */
export const heldTomanCostUsd = (lens: DollarLens, toman: number, usdNow: number): number =>
  toman / usdNow * lens.dollar / 100;

/**
 * What خانه's «به دلار» card reads the total in (Data.kt LensUnit). Dollars unless she picks
 * otherwise, so nobody's card changes on its own; `id` is the catalog id and the stored choice.
 */
export interface LensUnit { id: string; fa: string; title: string; asset: string; rateFa: string }
export const LENS_UNITS: LensUnit[] = [
  { id: 'usd', fa: 'دلار', title: 'به دلار', asset: 'دلار', rateFa: 'نرخ دلار' },
  { id: 'coin_emami', fa: 'سکه امامی', title: 'به سکه', asset: 'سکه امامی', rateFa: 'نرخ سکه' },
  { id: 'gold18', fa: 'گرم طلای ۱۸', title: 'به طلا', asset: 'طلای ۱۸', rateFa: 'نرخ طلا' },
];
/** A stored choice back to its unit: nothing stored, or anything unknown, is dollars. */
export const lensUnitOf = (id: string | null | undefined): LensUnit => LENS_UNITS.find((u) => u.id === id) ?? LENS_UNITS[0];

/**
 * The total in coins or grams (Data.kt AssetLens): today's total over today's rate, and the dollar
 * card's own comparison against this asset's recorded rate — null when the base day's rate is not
 * on file, which the card says rather than borrowing a neighbour's.
 */
export interface AssetLens { amount: number; change: DollarLens | null }

/** Null with no rate today: no figure at all, never a zero. */
export function assetLens(history: Record<string, number>, series: Record<string, number>, today: number,
  current: number, rateNow: number | null | undefined, windowDays = 30): AssetLens | null {
  if (rateNow == null || !(rateNow > 0) || !Number.isFinite(rateNow)) return null;
  return { amount: current / rateNow, change: dollarLens(history, series, today, current, rateNow, windowDays) };
}

/** «۱۲٫۴»: truncated to one place, two under one, and never a bare «۰». */
export const lensAmountFa = (amount: number): string =>
  amount >= 1 ? faHeld(amount, 1) : amount >= 0.01 ? faHeld(amount, 2) : `کمتر از ${faHeld(0.01, 2)}`;

/** No rate for the unit today, in the paid line's words (paid.ts PAID_NO_USD_FA). */
export const lensNoRateFa = (unit: LensUnit): string => `نرخ امروز ${unit.asset} رو نداریم؛ ${unit.title} حساب نشد.`;

/** Why a coin or gold card has no comparison: the base day's rate was never recorded. */
export const lensNoHistoryFa = (unit: LensUnit): string => `نرخ ۳۰ روز پیش ${unit.asset} رو نداریم؛ برای همین مقایسه‌ای نیست.`;

/** «۴٫۲٪ کمتر از ۳۰ روز پیش» split as the card sets it: the figure, then the words it finishes. */
export const lensChangeFa = (real: number): [string, string] =>
  Math.abs(real) < 0.05 ? ['بدون تغییر', 'در ۳۰ روز گذشته']
    : [`${faDecimal(Math.abs(real), 1)}٪`, real > 0 ? 'بیشتر از ۳۰ روز پیش' : 'کمتر از ۳۰ روز پیش'];

/** «۸ درصد بیشتر»: one bar's move, as the card's sentence says it. */
export const lensWords = (percent: number): string =>
  Math.abs(percent) < 0.05 ? 'بدون تغییر'
    : percent > 0 ? `${faDecimal(percent, 1)} درصد بیشتر` : `${faDecimal(-percent, 1)} درصد کمتر`;

/** The coin or gold card as one spoken sentence — what the eye gets from it, in order. */
export function assetLensSpokenFa(unit: LensUnit, lens: AssetLens | null): string {
  let body: string;
  if (!lens) body = lensNoRateFa(unit);
  else if (!lens.change) body = `${lensAmountFa(lens.amount)} ${unit.fa}. ${lensNoHistoryFa(unit)}`;
  else {
    const [figure, tail] = lensChangeFa(lens.change.real);
    body = `${lensAmountFa(lens.amount)} ${unit.fa}، ${figure} ${tail}. دارایی‌ات ${lensWords(lens.change.wealth)}، ${unit.rateFa} ${lensWords(lens.change.dollar)}.`;
  }
  return `${unit.title}: ${body} برای گزارش دارایی باز کن`;
}

/**
 * Overrides over fetched rates, and rate 1 pinned on top of both for Toman, the bank balances
 * and what she values herself: none of them may be "corrected" to anything else.
 */
export const effectiveRates = (fetched: Rates | null, overrides: Record<string, number>): Record<string, number> =>
  ({ ...fetched?.toman, ...overrides, ...TOMAN_BY_DEFINITION });

/**
 * Fresh prices, but the old catalogue when the new one is empty: when the Worker's name-and-logo
 * source is down it sends prices with no coins, and names and logos do not go stale like a price.
 */
export function mergeRates(fresh: Rates, cached: Rates | null): Rates {
  // A body from before the Worker sent lines has none; the ones she already has stay.
  const quips = fresh.quips ?? cached?.quips;
  return { ...fresh, coins: fresh.coins.length ? fresh.coins : cached?.coins ?? [], ...(quips ? { quips } : {}) };
}

// ---- the payload's trust boundary -----------------------------------------------------------

const MAX_RATES_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_WALLET_RESPONSE_BYTES = 64 * 1024;
const MAX_RATE_ENTRIES = 10_000;
const MAX_COIN_ENTRIES = 500;
const MAX_WALLET_OPTIONS = 16;
const MAX_ASSET_ID_LENGTH = 64;
const MAX_COIN_NAME_LENGTH = 100;
const MAX_NETWORK_NAME_LENGTH = 40;
const MAX_CONTRACT_LENGTH = 128;
const OFFICIAL_RATES_ORIGIN = 'https://rates.muchtoman.com';

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BASE58_KEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TRON_ADDRESS = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const BITCOIN_ADDRESS = /^(?:[13][a-km-zA-HJ-NP-Z1-9]{25,34}|bc1[ac-hj-np-z02-9]{11,71})$/i;
const EVM_NETWORKS = new Set(['ethereum', 'bsc', 'arbitrum', 'polygon', 'optimism', 'avalanche']);
const WALLET_NETWORKS = new Set([...EVM_NETWORKS, 'bitcoin', 'solana', 'tron']);

export function isWalletAddressFormatValid(network: string, value: string): boolean {
  const address = value.trim();
  if (!address || address.length > 128) return false;
  if (network === 'bitcoin') return BITCOIN_ADDRESS.test(address);
  if (network === 'solana') return BASE58_KEY.test(address);
  if (network === 'tron') return TRON_ADDRESS.test(address);
  return EVM_NETWORKS.has(network) && EVM_ADDRESS.test(address);
}

export function isWalletContractFormatValid(network: string, value: string): boolean {
  const contract = value.trim();
  if (!contract) return true;
  if (contract.length > MAX_CONTRACT_LENGTH) return false;
  if (network === 'tron') return TRON_ADDRESS.test(contract);
  return EVM_NETWORKS.has(network) && EVM_ADDRESS.test(contract);
}

export const isWalletBalanceValid = (b: WalletBalance, now = Date.now()): boolean =>
  Number.isFinite(b.amount) && b.amount >= 0 && b.updatedAt >= 1 && b.updatedAt <= now + MAX_FUTURE_CLOCK_SKEW_MS;

// Kotlin's isISOControl and isWhitespace.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const BAD_ID_CHAR = /[\u0000-\u001f\u007f-\u009f\s]/;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function safeText(value: string, maxLength: number, fallback: string): string {
  const text = value.replace(CONTROL, '').trim().slice(0, maxLength);
  return text.trim() ? text : fallback;
}

/**
 * A logo only from the rates origin (or this one) and only its `/coin-icon` path, served back
 * through this origin's proxy because img-src is 'self'. Idempotent, so a cached payload passes.
 */
function trustedCoinIcon(value: string): string {
  if (!value.trim()) return '';
  try {
    const icon = new URL(value, OFFICIAL_RATES_ORIGIN);
    const trusted = icon.origin === OFFICIAL_RATES_ORIGIN || icon.origin === globalThis.location?.origin;
    if (!trusted || icon.pathname !== '/coin-icon' || icon.username || icon.password || value.includes('#') ||
      !icon.search.slice(1).trim()) return '';
    return `/coin-icon${icon.search}`;
  } catch {
    return '';
  }
}

/** Everything from the Worker is capped and checked here, field by field, before anything reads it. */
export function sanitizeRates(raw: unknown, now = Date.now()): Rates {
  const r = raw as { staleIds?: unknown; updatedAt?: unknown; toman?: unknown; coins?: unknown; quips?: unknown } | null;
  // Where kotlinx would have refused to decode, refuse too.
  if (typeof r !== 'object' || r === null) throw new Error('rates is not an object');
  const rawToman = r.toman ?? {};
  const rawCoins = r.coins ?? [];
  if (typeof rawToman !== 'object' || Array.isArray(rawToman) || !Array.isArray(rawCoins)) throw new Error('rates has the wrong shape');

  const toman: Array<[string, number]> = [];
  for (const [id, value] of Object.entries(rawToman as Record<string, unknown>)) {
    if (toman.length >= MAX_RATE_ENTRIES) break;
    if (id.trim() && id.length <= MAX_ASSET_ID_LENGTH && !BAD_ID_CHAR.test(id) &&
      typeof value === 'number' && Number.isFinite(value) && value > 0) toman.push([id, value]);
  }

  const seen = new Set<string>();
  const coins: Coin[] = [];
  for (const c of rawCoins as Array<Record<string, unknown> | null>) {
    if (coins.length >= MAX_COIN_ENTRIES) break;
    const id = str(c?.id).trim();
    if (!id || id.length > MAX_ASSET_ID_LENGTH || BAD_ID_CHAR.test(id) || seen.has(id)) continue;
    seen.add(id);
    const networks = new Set<string>();
    const wallets: WalletOption[] = [];
    for (const w of Array.isArray(c?.wallets) ? c.wallets as Array<Record<string, unknown> | null> : []) {
      const network = str(w?.network);
      const contract = str(w?.contract);
      if (!WALLET_NETWORKS.has(network) || contract.length > MAX_CONTRACT_LENGTH || /[\u0000-\u001f\u007f-\u009f]/.test(contract) ||
        !isWalletContractFormatValid(network, contract) || networks.has(network)) continue;
      networks.add(network);
      if (wallets.length < MAX_WALLET_OPTIONS) {
        wallets.push({ network, networkFa: safeText(str(w?.networkFa), MAX_NETWORK_NAME_LENGTH, network), contract: contract.trim() });
      }
    }
    coins.push({
      id,
      name: safeText(str(c?.name), MAX_COIN_NAME_LENGTH, id.toUpperCase()),
      en: safeText(str(c?.en), MAX_COIN_NAME_LENGTH, ''),
      icon: trustedCoinIcon(str(c?.icon)),
      wallets,
    });
  }

  const updatedAt = Number.isInteger(r.updatedAt) && (r.updatedAt as number) >= 1 &&
    (r.updatedAt as number) <= now + MAX_FUTURE_CLOCK_SKEW_MS ? r.updatedAt as number : 0;
  // Judged apart from the prices, and never able to fail them: a malformed line is dropped here.
  const quips = sanitizeQuips(r.quips);
  const stale = new Set(Array.isArray(r.staleIds) ? r.staleIds : []);
  const staleIds = toman.map(([id]) => id).filter((id) => stale.has(id));
  return { updatedAt, ...(staleIds.length ? { staleIds } : {}), toman: Object.fromEntries(toman), coins, ...(quips ? { quips } : {}) };
}

/** What `readLimited` throws past its cap: the sender's doing, never the connection's. */
export class ResponseTooLargeError extends Error {
  constructor() { super('response too large'); }
}

/** The body, but never more than `maxBytes` of it: a payload that big is a mistake or an attack. */
export async function readLimited(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel();
      throw new ResponseTooLargeError();
    }
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * The Worker's prices. `updatedAt` is when it last pulled real prices, not when we asked — the
 * number worth showing, since a cached response is still old prices.
 */
/**
 * A fetch deadline. `AbortSignal.timeout` is Safari 16+, and the PWA otherwise runs on iOS 15.4
 * (the build's es2022 target, `Object.hasOwn`, `Array.at`) — the last iOS for the iPhone 6s, 7 and
 * first SE. Without it every request there threw before it was sent: sync said «متصل نشد» and
 * rates never loaded.
 */
export function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), ms);
  return controller.signal;
}

export async function fetchRates(now = Date.now()): Promise<Rates> {
  const daily = dailyPing(now);
  const res = await fetch('/rates', {
    headers: { Accept: 'application/json', ...(daily ? { 'X-MuchToman-Daily': daily } : {}) },
    cache: 'no-cache', signal: timeoutSignal(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const parsed = sanitizeRates(JSON.parse(await readLimited(res, MAX_RATES_RESPONSE_BYTES)), now);
  if (!Object.keys(parsed.toman).length) throw new Error('empty rates');
  if (parsed.updatedAt <= 0) throw new Error('invalid rates timestamp');
  if (daily) setCountedDay(now);
  return parsed;
}

/** The dollar on each of the last 400 days, from the rates Worker (Data.kt fetchUsdHistory): epoch day → Toman. */
export async function fetchUsdHistory(): Promise<Record<string, number>> {
  const res = await fetch('/usd-history', { headers: { Accept: 'application/json' }, signal: timeoutSignal(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const days = (JSON.parse(await readLimited(res, 64 * 1024)) as { days?: unknown }).days;
  if (days == null || typeof days !== 'object') throw new Error('no days');
  return days as Record<string, number>;
}

/**
 * [recorded] with the days it lacks filled from [fetched], pruned as recordDay prunes (Data.kt
 * backfillRates). A day this browser wrote down keeps its own rate — the dollar it showed her that
 * day — and a fetched one that is no rate, or for a day still to come, is dropped.
 */
export function backfillRates(recorded: Record<string, number>, fetched: Record<string, unknown>, today: number): Record<string, number> {
  const filled: Record<string, number> = {};
  for (const [day, rate] of Object.entries(fetched)) {
    if (/^\d+$/.test(day) && Number(day) <= today && typeof rate === 'number' && rate > 0 && Number.isFinite(rate)) filled[day] = rate;
  }
  Object.assign(filled, recorded);
  return Object.fromEntries(
    Object.keys(filled).map(Number).sort((a, b) => a - b).slice(-HISTORY_KEEP_DAYS).map((d) => [String(d), filled[d]]),
  );
}

/**
 * The dollar on the days this browser never wrote one down — every month before she started, and
 * the days it sat closed — so a month from before then can be read in dollars (AppVm fillRateGaps).
 * At most once a day, and only while the history is short of a full 400 days.
 */
export async function fillRateGaps(now = Date.now()): Promise<void> {
  if (Object.keys(pref('rateHistory')).length >= HISTORY_KEEP_DAYS || now - pref('usdHistoryAt') < DAY_MS) return;
  setPref('usdHistoryAt', now);
  try {
    const fetched = await fetchUsdHistory();
    // Read again after the wait: a snapshot may have written today's rate meanwhile.
    const next = backfillRates(pref('rateHistory'), fetched, Math.trunc(now / DAY_MS));
    if (!sameRecord(next, pref('rateHistory'))) setPref('rateHistory', next);
  } catch (error) {
    console.warn('usd history fetch failed', error);
  }
}

/**
 * The day's one count, as on the phone (Diagnostics.kt): the first rates fetch of a UTC day names
 * the version and `pwa` as where it came from, and nothing else. localStorage rather than a pref
 * keeps it out of the backup: a restored browser is a browser in use today. Built pages only, so a
 * dev server does not count itself.
 */
const utcDay = (now: number) => String(Math.floor(now / 86_400_000));
export function dailyPing(now: number): string | null {
  if (!import.meta.env.PROD) return null;
  try {
    if (globalThis.localStorage?.getItem('countedDay') === utcDay(now)) return null;
  } catch { /* storage refused: count anyway, the Worker cannot tell twice from once */ }
  return `${import.meta.env.VITE_VERSION || '1.0'} pwa`;
}
function setCountedDay(now: number): void {
  try { globalThis.localStorage?.setItem('countedDay', utcDay(now)); } catch { /* next fetch counts again */ }
}

export class WalletFetchError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}

/** The address goes in a POST body so it lands in no URL, cache key or access log. */
export async function fetchWalletBalance(network: string, address: string, contract: string): Promise<WalletBalance> {
  if (!isWalletAddressFormatValid(network, address)) throw new WalletFetchError('invalid_address');
  if (!isWalletContractFormatValid(network, contract)) throw new WalletFetchError('invalid_contract');
  const res = await fetch('/wallet-balance', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json; charset=utf-8' },
    // kotlinx leaves a default-valued contract out of the body, so this does too.
    body: JSON.stringify(contract ? { network, address: address.trim(), contract } : { network, address: address.trim() }),
    redirect: 'manual',
    cache: 'no-store',
    signal: timeoutSignal(25_000),
  });
  const body = await readLimited(res, MAX_WALLET_RESPONSE_BYTES);
  if (!res.ok) {
    let reason = 'unavailable';
    try {
      const code: unknown = JSON.parse(body)?.code;
      if (typeof code === 'string') reason = code;
    } catch { /* not JSON: unavailable */ }
    throw new WalletFetchError(reason);
  }
  const parsed = JSON.parse(body) as { amount?: unknown; updatedAt?: unknown };
  if (typeof parsed?.amount !== 'number' || !Number.isInteger(parsed.updatedAt)) throw new Error('bad wallet response');
  const balance = { amount: parsed.amount, updatedAt: parsed.updatedAt as number };
  if (!isWalletBalanceValid(balance)) throw new WalletFetchError('invalid_response');
  return balance;
}

export function walletErrorMessage(error: unknown): string {
  switch (error instanceof WalletFetchError ? error.reason : null) {
    case 'invalid_address':
    case 'invalid_contract':
      return 'این آدرس با شبکه انتخاب‌شده جور نیست.';
    case 'unsupported_network':
      return 'هنوز نمی‌شه از این شبکه استفاده کرد.';
    default:
      return 'موجودی نیومد. اینترنتت رو چک کن و دوباره امتحان کن.';
  }
}

// ---- actions (AppVm) -------------------------------------------------------------------------

const WALLET_REFRESH_MS = 10 * 60_000;
const MAX_PARALLEL_WALLET_FETCHES = 4;

/** What the refresh indicator and the wallet rows read; in memory, never persisted. */
export interface WealthStatus {
  loading: boolean;
  error: string | null;
  refreshingWallets: ReadonlySet<string>;
  /** Holding key → what to tell her about its wallet. */
  walletErrors: ReadonlyMap<string, string>;
  refreshing: boolean;
}
let status: WealthStatus = { loading: false, error: null, refreshingWallets: new Set(), walletErrors: new Map(), refreshing: false };
const statusListeners = new Set<() => void>();

function setStatus(patch: Partial<WealthStatus>): void {
  const next = { ...status, ...patch };
  status = { ...next, refreshing: next.loading || next.refreshingWallets.size > 0 };
  for (const l of statusListeners) l();
}
function without(from: ReadonlySet<string>, keys: Iterable<string>): Set<string>;
function without(from: ReadonlyMap<string, string>, keys: Iterable<string>): Map<string, string>;
function without(from: ReadonlySet<string> | ReadonlyMap<string, string>, keys: Iterable<string>): Set<string> | Map<string, string> {
  const next = from instanceof Map ? new Map(from) : new Set(from as ReadonlySet<string>);
  for (const k of keys) next.delete(k);
  return next;
}

export const wealthStatus = (): WealthStatus => status;
export function useWealthStatus(): WealthStatus {
  const [, set] = useState(status);
  useEffect(() => {
    const listener = () => set(status);
    statusListeners.add(listener);
    return () => { statusListeners.delete(listener); };
  }, []);
  return status;
}

let bankToman: () => number | null = () => null;
let afterSnapshot: () => void = () => {};
/**
 * Wires in what lives elsewhere: the ledger's bank figure (Kotlin's `bankTotal` over the enabled,
 * anchored accounts; null when there are no accounts at all, so there is no bank row), and what
 * to kick after every snapshot (Kotlin requests a silent family sync when she shares assets).
 */
export function configureWealth(options: { bankToman?: () => number | null; afterSnapshot?: () => void }): void {
  if (options.bankToman) bankToman = options.bankToman;
  if (options.afterSnapshot) afterSnapshot = options.afterSnapshot;
}

export const currentEffective = (): Record<string, number> => effectiveRates(pref('rates'), pref('overrides'));
export const currentList = (): Holding[] => listHoldings(pref('holdings'), bankToman());
export const currentTotals = (): Totals => computeTotals(currentList(), currentEffective());

const sameRecord = (a: Record<string, number>, b: Record<string, number>): boolean => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
};

/**
 * Remembers today's total (and dollar rate) through the same `snapshotDay` gate, rebasing first
 * when a toggle changed what the total counts. `countedBefore` is the totals read just before
 * that toggle; the pair is taken now, one toggle apart. Synchronous, so nothing can land between
 * the history read and its write — the job Kotlin's ledgerGate does.
 */
export function recordSnapshot(countedBefore?: Totals, now = Date.now()): void {
  const history = pref('history');
  const base = countedBefore ? rebaseHistory(history, countedBefore, currentTotals()) : history;
  const rates = pref('rates');
  // Stale rates refuse today's point, but the rebase still stands.
  const list = currentList();
  const day = snapshotDay(base, pref('rateHistory'), list, currentEffective(), rates?.updatedAt ?? 0, now,
    // What she wants to buy is charted too, never counted — see wishlist.ts — and the units خانه's
    // «به دلار» card reads the total in, so their comparison has a day to start from (Wishlist.kt recordedRateIds).
    // And the units a savings goal can be counted in day by day: the chips' always, and her goals' own.
    pref('assetRates'), rates?.toman ?? {}, [...[...list, ...pref('wanted')].map((h) => h.typeId), ...LENS_UNITS.map((u) => u.id),
      ...INSTALLMENT_UNIT_CHIPS, ...rows('goals').filter((g) => !g.deleted && g.kind === 'save' && !!g.unitId).map((g) => g.unitId!)], rates?.staleIds);
  const next = day?.history ?? base;
  if (!sameRecord(next, history)) setPref('history', next);
  if (day && !sameRecord(day.rates, pref('rateHistory'))) setPref('rateHistory', day.rates);
  if (day && JSON.stringify(day.assets) !== JSON.stringify(pref('assetRates'))) setPref('assetRates', day.assets);
  afterSnapshot();
}

function persist(list: Holding[], countedBefore?: Totals): void {
  batch(() => {
    setPref('holdings', list);
    recordSnapshot(countedBefore);
  });
}

/**
 * The whole list at once, for a loan that moved coins out of the drawer or back in (loans.ts). No
 * rebase: what she lent really left the total, and the chart should show it leave.
 */
export function setHoldings(list: Holding[]): void {
  persist(catalogOrdered(list));
}

/**
 * Writes the row `key` names, or adds one under that key — how a second Tether beside the first
 * is made: the picker hands out a fresh key. Copied, not rebuilt, so an edit never un-excludes
 * a set-aside asset nor drops her name for it.
 */
function saveHolding(key: string, typeId: string, amount: number, wallet: WalletLink | null, car: CarLink | null = null): void {
  const list = pref('holdings');
  const next = list.some((h) => holdingKey(h) === key)
    ? list.map((h) => (holdingKey(h) === key ? withCar({ ...h, amount, wallet }, car) : h))
    : [...list, withCar({ typeId, amount, excluded: false, wallet, label: '', id: key }, car)];
  persist(catalogOrdered(next));
}

/** `car` set, or the key gone — absent, as on every holding saved before it, rather than null. */
function withCar(h: Holding, car: CarLink | null): Holding {
  const next = { ...h };
  delete next.car;
  return car ? { ...next, car } : next;
}

/** Typing an amount is taking it over by hand: any wallet link goes, and any picked car. */
export function setHolding(key: string, typeId: string, amount: number): void {
  saveHolding(key, typeId, amount, null);
  setStatus({ walletErrors: without(status.walletErrors, [key]) });
}

/** A car she picked from the market's list, at the price the picker showed her — see cars.ts. */
export function setCar(key: string, typeId: string, car: CarLink, toman: number): void {
  saveHolding(key, typeId, toman, null, car);
}

/** Her own name for a holding, or blank to go back to the asset's own. */
export function setLabel(key: string, label: string): void {
  persist(pref('holdings').map((h) => (holdingKey(h) === key ? { ...h, label: label.trim().slice(0, 32) } : h)));
}

/** «چند خریدی؟» and when, for the holding's sheet alone — see paid.ts. Nothing else reads it. */
export function setPaid(key: string, paidRial: number | null, boughtOn: number | null, paidFor: number | null): void {
  const list = pref('holdings');
  const h = list.find((x) => holdingKey(x) === key);
  if (!h || ((h.paidRial ?? null) === paidRial && (h.boughtOn ?? null) === boughtOn && (h.paidFor ?? null) === paidFor)) return;
  persist(list.map((x) => (x === h ? { ...x, paidRial, boughtOn, paidFor } : x)));
}

/** A rainy-day asset: stays on the list, drops out of the total — and the chart rebases, not steps. */
export function setExcluded(key: string, excluded: boolean): void {
  const before = currentTotals();
  persist(pref('holdings').map((h) => (holdingKey(h) === key ? { ...h, excluded } : h)), before);
}

/** Returns what was removed, for `reinstateHolding` to undo. */
export function removeHolding(key: string): Holding | undefined {
  const list = pref('holdings');
  const gone = list.find((h) => holdingKey(h) === key);
  persist(list.filter((h) => holdingKey(h) !== key));
  setStatus({ refreshingWallets: without(status.refreshingWallets, [key]), walletErrors: without(status.walletErrors, [key]) });
  return gone;
}

/** Puts back exactly what removeHolding took — amount, label, wallet, set-aside flag. */
export function reinstateHolding(h: Holding): void {
  const list = pref('holdings');
  if (list.some((x) => holdingKey(x) === holdingKey(h))) return; // undo tapped twice
  persist(catalogOrdered([...list, h]));
}

export function clearWalletError(key: string): void {
  if (status.walletErrors.has(key)) setStatus({ walletErrors: without(status.walletErrors, [key]) });
}

/** A hand-typed rate that wins over the Worker's; null clears it. */
export function setOverride(typeId: string, rate: number | null): void {
  const entries = Object.entries(pref('overrides')).filter(([id]) => id !== typeId);
  if (rate !== null) entries.push([typeId, rate]);
  setPref('overrides', Object.fromEntries(entries));
  recordSnapshot();
}

// Kotlin's Semaphore(4): the permit is handed straight to the next waiter.
let permits = MAX_PARALLEL_WALLET_FETCHES;
const waiting: Array<() => void> = [];
async function withPermit<T>(task: () => Promise<T>): Promise<T> {
  if (permits > 0) permits--; else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await task();
  } finally {
    const next = waiting.shift();
    if (next) next(); else permits++;
  }
}

/** Reads the wallet once and saves the holding on it. Resolves true on success (Kotlin's onSuccess). */
export async function connectWallet(key: string, typeId: string, option: WalletOption, address: string): Promise<boolean> {
  if (status.refreshingWallets.has(key)) return false;
  const wallet: WalletLink = { network: option.network, networkFa: option.networkFa, address: address.trim(), contract: option.contract, updatedAt: 0 };
  setStatus({ refreshingWallets: new Set([...status.refreshingWallets, key]), walletErrors: without(status.walletErrors, [key]) });
  try {
    const balance = await withPermit(() => fetchWalletBalance(wallet.network, wallet.address, wallet.contract));
    saveHolding(key, typeId, balance.amount, { ...wallet, updatedAt: balance.updatedAt });
    setStatus({ refreshingWallets: without(status.refreshingWallets, [key]), walletErrors: without(status.walletErrors, [key]) });
    return true;
  } catch (error) {
    setStatus({
      refreshingWallets: without(status.refreshingWallets, [key]),
      walletErrors: new Map([...status.walletErrors, [key, walletErrorMessage(error)]]),
    });
    return false;
  }
}

const sameWallet = (a: WalletLink | null, b: WalletLink | null): boolean =>
  a === b || (a !== null && b !== null && a.network === b.network && a.networkFa === b.networkFa &&
    a.address === b.address && a.contract === b.contract && a.updatedAt === b.updatedAt);

/**
 * Re-reads every tracked wallet older than ten minutes (or all, forced), four at a time. A result
 * lands only on a holding whose wallet is still the one asked about — she may have re-linked or
 * typed over it meanwhile.
 */
export async function refreshWallets(force = false, now = Date.now()): Promise<void> {
  const busy = status.refreshingWallets;
  const tracked = pref('holdings').filter((h) =>
    h.wallet !== null && !busy.has(holdingKey(h)) && (force || now - h.wallet.updatedAt >= WALLET_REFRESH_MS));
  if (!tracked.length) return;
  const ids = tracked.map(holdingKey);
  setStatus({ refreshingWallets: new Set([...busy, ...ids]), walletErrors: without(status.walletErrors, ids) });

  type Outcome = { original: Holding; balance: WalletBalance } | { original: Holding; error: unknown };
  const results = new Map(await Promise.all(tracked.map(async (h): Promise<[string, Outcome]> => {
    const w = h.wallet as WalletLink;
    try {
      return [holdingKey(h), { original: h, balance: await withPermit(() => fetchWalletBalance(w.network, w.address, w.contract)) }];
    } catch (error) {
      return [holdingKey(h), { original: h, error }];
    }
  })));

  const errors = new Map(status.walletErrors);
  let changed = false;
  const next = pref('holdings').map((h) => {
    const result = results.get(holdingKey(h));
    if (!result || h.wallet === null || !sameWallet(h.wallet, result.original.wallet)) return h;
    if ('balance' in result) {
      changed = true;
      errors.delete(holdingKey(h));
      return { ...h, amount: result.balance.amount, wallet: { ...h.wallet, updatedAt: result.balance.updatedAt } };
    }
    errors.set(holdingKey(h), walletErrorMessage(result.error));
    return h;
  });
  if (changed) setPref('holdings', next);
  setStatus({ refreshingWallets: without(status.refreshingWallets, ids), walletErrors: errors });
  if (changed) recordSnapshot();
}

/** Fetches the Worker's prices; on failure the cached ones stay, and a calm line says so. */
export async function refreshRates(): Promise<void> {
  if (status.loading) return;
  setStatus({ loading: true, error: null });
  let failure: string | null = null;
  try {
    const fetched = await fetchRates();
    setPref('rates', mergeRates(fetched, pref('rates')));
  } catch (error) {
    // The console is the only place the real reason survives; the UI stays Persian and calm.
    console.warn('rates fetch failed', error);
    failure = 'نرخ‌ها به‌روز نشدن. اینترنتت رو چک کن.';
  }
  setStatus({ loading: false, error: failure });
  recordSnapshot();
  void fillRateGaps();
  void refreshCars();
}

/**
 * On every return to the foreground. The Worker's edge cache is ten minutes, so anything younger
 * cannot change; anything older is refetched without her finding the button.
 */
export function refreshIfStale(now = Date.now()): void {
  if (now - (pref('rates')?.updatedAt ?? 0) > 10 * 60_000) void refreshRates();
  void refreshWallets(false, now);
}

export function refreshAll(): void {
  void refreshRates();
  void refreshWallets(true);
}
