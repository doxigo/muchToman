import { BANK_ID, TOMAN_BY_DEFINITION, TOMAN_ID } from './catalog';
import { chequeTitleFa } from './cheques';
import { csvRial } from './csv';
import { computeTotals } from './data';
import type { AssetRates, Totals } from './data';
import { splitParts } from './edits';
import { inUnit } from './goals';
import { installmentDueOn, installmentIndexIn } from './installments';
import type { InstallmentProgress } from './installments';
import { DAY_MS } from './jalali';
import type { Goal, Holding, LedgerEntry } from './model';
import { spendableRows } from './reports';
import { MAX_PLAUSIBLE_RIAL } from './sms';

export interface ExpectedIncome { name: string; day: number; rial: number }
export interface BasketGood { name: string; prices: Record<string, number> }
export const basketChoices: Record<string, string> = { usd: 'دلار', eur: 'یورو', gold18: 'طلای ۱۸ عیار' };
export interface AnalysisSettings { income: ExpectedIncome[]; units: string[]; goods: BasketGood[] }

export function withPrice(settings: AnalysisSettings, name: string, from: number, then: number, today: number, now: number): AnalysisSettings {
  const prior = settings.goods.find((item) => item.name === name)?.prices ?? {};
  const prices = Object.fromEntries(Object.entries(prior).filter(([day]) => Number(day) >= from && Number(day) <= today));
  return { ...settings, goods: [...settings.goods.filter((item) => item.name !== name), { name, prices: { ...prices, [from]: then, [today]: now } }] };
}

export function analysisSettings(raw: string, today: number): AnalysisSettings {
  const positive = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= MAX_PLAUSIBLE_RIAL;
  try {
    const { income = [], units = ['usd'], goods = [] } = JSON.parse(raw) as AnalysisSettings;
    return {
      income: income.filter((i) => Number.isInteger(i.day) && i.day >= today && i.day <= today + 29 && positive(i.rial) && i.name.trim()),
      units: [...new Set(units.filter((u) => Object.hasOwn(basketChoices, u)))],
      goods: goods.flatMap((item) => {
        const prices = Object.fromEntries(Object.entries(item.prices)
          .filter(([day, rate]) => positive(Number(day)) && Number(day) <= today && positive(rate)));
        return item.name.trim() && Object.keys(prices).length ? [{ name: item.name, prices }] : [];
      }),
    };
  } catch { return { income: [], units: ['usd'], goods: [] }; }
}

export interface CashEvent { name: string; day: number; rial: number | null }
export interface CashDay { day: number; events: CashEvent[]; balance: number | null }

export function forecastEvents(today: number, installments: InstallmentProgress[], cheques: Goal[], income: ExpectedIncome[]): CashEvent[] {
  const events: CashEvent[] = [];
  const last = today + 29;
  for (const p of installments) {
    if (p.done) continue;
    if (p.overdueCount > 0) events.push({ name: `عقب‌افتاده، ${p.plan.nameFa}`, day: today, rial: p.overdueRial == null ? null : -p.overdueRial });
    const first = p.paidCount + p.overdueCount;
    const end = Math.min(installmentIndexIn(p.plan, last) + 1, p.count ?? Infinity);
    for (let i = first; i < end; i++) {
      const due = installmentDueOn(p.plan, i);
      if (due < today || due > last) continue;
      const partial = !inUnit(p.plan) && i === p.paidCount && p.plan.targetRial > 0 ? p.paidRial % p.plan.targetRial : 0;
      events.push({ name: p.plan.nameFa, day: due, rial: p.paymentRial == null ? null : partial - p.paymentRial });
    }
  }
  for (const c of cheques) if (c.endsOn == null && !c.deleted && c.startsOn <= last) {
    const title = chequeTitleFa(c);
    events.push({ name: c.startsOn < today ? `عقب‌افتاده، ${title}` : title, day: Math.max(today, c.startsOn), rial: -c.targetRial });
  }
  for (const i of income) if (i.day >= today && i.day <= last) events.push(i);
  return events;
}

export function cashForecast(today: number, opening: number | null, events: CashEvent[]): CashDay[] {
  const days = Array.from({ length: 30 }, (_, i): CashDay => ({ day: today + i, events: [], balance: null }));
  for (const e of events) days[e.day - today]?.events.push(e);
  let balance = opening;
  for (const day of days) {
    for (const change of day.events) balance = change.rial == null || balance == null ? null : balance + change.rial;
    day.balance = balance;
  }
  return days;
}

export function availableCash(list: Holding[], hasBank: boolean): number | null {
  const cash = list.filter((it) => !it.excluded && (it.typeId === TOMAN_ID || it.typeId === BANK_ID && hasBank));
  return cash.length ? cash.reduce((sum, h) => sum + csvRial(h.amount), 0) : null;
}

export function simulatedGap(current: number | null, target: number | null, cost: number): number | null {
  return current == null || target == null ? null : Math.max(0, target - Math.max(0, current - cost));
}

export function explainPortfolio(from: number, today: number, before: number, current: Totals, list: Holding[],
  rates: Record<string, number>, past: AssetRates, entries: LedgerEntry[]) {
  const change = current.missing.length ? null : csvRial(current.toman) - csvRial(before);
  const old = Object.fromEntries(Object.entries(past).map(([id, series]) => [id, series[from]]));
  const prior = computeTotals(list, { ...old, ...TOMAN_BY_DEFINITION });
  const market = change == null || prior.missing.length || list.some((it) => !it.excluded && !Object.hasOwn(rates, it.typeId)) ? null
    : csvRial(current.toman) - csvRial(prior.toman);
  const moves = spendableRows(entries).filter((e) => {
    const day = Math.trunc(e.txn.at / DAY_MS);
    return !e.txn.ownerMemberId && day > from && day <= today;
  }).flatMap((e) => e.txn.signedRial == null ? [] : [e.txn.signedRial]);
  const deposits = moves.length ? moves.reduce((sum, n) => sum + Math.max(0, n), 0) : null;
  const withdrawals = moves.length ? moves.reduce((sum, n) => sum + Math.max(0, -n), 0) : null;
  const difference = change == null || market == null || deposits == null || withdrawals == null ? null
    : change - market - deposits + withdrawals;
  return { change, market, deposits, withdrawals, difference };
}

export function price(good: BasketGood, day: number): number | null {
  const key = Object.keys(good.prices).map(Number).filter((d) => d <= day).sort((a, b) => b - a)[0];
  return key == null ? null : good.prices[key];
}

/** Equal initial shares. A missing market quote omits the day, never a component. */
export function purchasingPower(wealth: Record<string, number>, rates: AssetRates, units: string[], goods: BasketGood[]): Array<[number, number]> {
  const days = Object.keys(wealth).map(Number).sort((a, b) => a - b);
  const first = days[0];
  const base = wealth[first];
  if (!(base > 0) || (!units.length && !goods.length)) return [];
  return days.flatMap((day): Array<[number, number]> => {
    let sum = 0;
    for (const unit of units) {
      const start = rates[unit]?.[first];
      const end = rates[unit]?.[day];
      if (!(start > 0) || !(end > 0)) return [];
      sum += end / start;
    }
    for (const item of goods) {
      const start = price(item, first);
      const end = price(item, day);
      if (start == null || end == null) return [];
      sum += end / start;
    }
    const real = (wealth[day] / base / (sum / (units.length + goods.length)) - 1) * 100;
    return Number.isFinite(real) ? [[day, real]] : [];
  });
}

export function spendingSignals(entries: LedgerEntry[], today: number, excluded: Set<string>) {
  const own = spendableRows(entries).filter(({ txn: t }) =>
    !t.ownerMemberId && t.day > today - 100 && t.day <= today && (t.signedRial ?? 0) < 0);
  const amounts = new Map<string, { name: string; before: number; now: number; count: number }>();
  const merchants = new Map<string, LedgerEntry[]>();
  for (const entry of own) {
    const parts = splitParts(entry);
    for (const e of parts) {
      if (excluded.has(e.categoryId) || e.txn.day <= today - 60) continue;
      const row = amounts.get(e.categoryId) ?? { name: e.categoryFa, before: 0, now: 0, count: 0 };
      if (e.txn.day > today - 30) { row.now += e.txn.amountRial ?? 0; row.count++; }
      else row.before += e.txn.amountRial ?? 0;
      amounts.set(e.categoryId, row);
    }
    const name = entry.txn.merchantNorm.trim().toLowerCase();
    if (!name || parts.some((e) => excluded.has(e.categoryId))) continue;
    const list = merchants.get(name) ?? [];
    list.push(entry);
    merchants.set(name, list);
  }
  const jumps = [...amounts.values()].filter((r) => r.before > 0 && r.count >= 2 && r.now >= 1.5 * r.before)
    .sort((a, b) => (b.now - b.before) - (a.now - a.before));
  const repeats = [...merchants.values()].flatMap((rows) => {
    if (rows.length < 3) return [];
    const last = rows.sort((a, b) => b.txn.at - a.txn.at).slice(0, 3);
    const gaps = [last[0].txn.day - last[1].txn.day, last[1].txn.day - last[2].txn.day];
    const weekly = gaps.every((n) => n >= 6 && n <= 8);
    if (!weekly && !gaps.every((n) => n >= 26 && n <= 35)) return [];
    if (today - last[0].txn.day > (weekly ? 9 : 36)) return [];
    const values = last.map((e) => Math.abs(e.txn.signedRial!));
    return [{ name: last[0].txn.merchant, weekly, entries: last, steady: Math.max(...values) <= Math.min(...values) * 1.2 }];
  }).sort((a, b) => b.entries[0].txn.at - a.entries[0].txn.at);
  return { jumps, repeats };
}
