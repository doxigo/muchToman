import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { analysisSettings, availableCash, cashForecast, explainPortfolio, forecastEvents, price,
  purchasingPower, simulatedGap, spendingSignals, withPrice } from '../src/analysis';
import type { BasketGood, ExpectedIncome } from '../src/analysis';
import { BANK_ID, TOMAN_ID } from '../src/catalog';
import { newCheque } from '../src/cheques';
import { computeTotals } from '../src/data';
import { GoalKind, GoalPeriod } from '../src/goals';
import { installmentProgress } from '../src/installments';
import { jalaliDay, jalaliMonthsAfter } from '../src/jalali';
import type { Holding } from '../src/model';
import { entry, goalRow } from './plans-fixture';

const f: {
  today: number; income: ExpectedIncome[]; opening: number; installment: number; paid: number; cheque: number;
  balances: number[]; wealth: Record<string, number>; usd: Record<string, number>; goods: BasketGood[]; powerPercent: number;
  entries: { day: number; signed: number; merchant?: string; transfer?: boolean; duplicate?: boolean; owner?: string }[];
} = JSON.parse(readFileSync(join(__dirname, '../../app/src/test/resources/analysis.json'), 'utf8'));
const today = f.today;
const from = Math.min(...Object.keys(f.wealth).map(Number));
const settings = analysisSettings(JSON.stringify({ income: f.income, goods: f.goods }), today);
const entries = f.entries.map((r) => entry(r.day, r.signed,
  { merchant: r.merchant, transfer: r.transfer, duplicate: r.duplicate, txnOwner: r.owner }));
const holding = (typeId: string, amount: number, excluded = false): Holding =>
  ({ typeId, amount, excluded, wallet: null, id: 'h', label: '' });

it('retires old income and counts partial payments once even when past due', () => {
  expect(today).toBe(jalaliDay(1405, 6, 31));
  expect(settings.income).toHaveLength(1);
  const plan = goalRow({ id: 'x', nameFa: 'گوشی', targetRial: f.installment, kind: GoalKind.INSTALLMENT,
    period: GoalPeriod.MONTH, startsOn: today, endsOn: jalaliMonthsAfter(today, 1) });
  const links = new Map([['paid', { planId: 'x', rial: f.paid }]]);
  const cheque = newCheque('c', 'چک', f.cheque, today + 1, 'MELLAT', 0)!;
  const days = (day: number) => cashForecast(day, f.opening, forecastEvents(day,
    [installmentProgress(plan, links, [], day)], [cheque], settings.income));
  const due = days(today);
  expect(due).toHaveLength(30);
  expect(due.slice(0, 3).map((d) => d.balance)).toEqual(f.balances);
  expect(due[29].balance).toBe(70);
  const late = days(today + 2);
  expect(late[0].balance).toBe(70);
  expect(late[29].balance).toBe(-30);
});

it('keeps unknown payments and missing cash distinct from zero', () => {
  const events = [{ name: 'طلا', day: today + 1, rial: null }, { name: 'حقوق', day: today + 2, rial: 80 }];
  expect(cashForecast(today, 100, events).slice(1).every((d) => d.balance == null)).toBe(true);
  expect(availableCash([holding(BANK_ID, 0), holding(TOMAN_ID, 50, true)], false)).toBeNull();
  expect(availableCash([holding(BANK_ID, 10), holding(TOMAN_ID, 5)], true)).toBe(150);
  expect(simulatedGap(null, 100, 50)).toBeNull();
  expect(simulatedGap(80, 100, 50)).toBe(70);
});

it('separates the market and own ledger with an explicit residual', () => {
  const list = [holding('usd', 2)];
  const rates = { usd: f.usd[today] };
  const explain = (prices: typeof f.usd, rows: typeof entries) => explainPortfolio(from, today,
    f.wealth[from], computeTotals(list, rates), list, rates, { usd: prices }, rows);
  expect(explain(f.usd, entries)).toEqual({ change: 500, market: 500, deposits: 50, withdrawals: 100, difference: 50 });
  expect(explain({}, entries).market).toBeNull();
  expect(explain(f.usd, []).difference).toBeNull();
});

it('uses only own rows for spending signals and respects exclusions', () => {
  const signals = spendingSignals(entries, today, new Set());
  expect(signals.jumps).toEqual([{ name: 'خرید', before: 100, now: 160, count: 2 }]);
  expect(signals.repeats).toMatchObject([{ steady: true, weekly: false, name: 'اینترنت' }]);
  expect(spendingSignals(entries, today, new Set(['cat_x']))).toEqual({ jumps: [], repeats: [] });
});

it('weights the basket equally and omits the day missing a quote', () => {
  const trend = purchasingPower(f.wealth, { usd: f.usd }, settings.units, settings.goods);
  expect(trend.map(([day]) => day)).toEqual([from, today]);
  expect(trend.at(-1)?.[1]).toBeCloseTo(f.powerPercent, 8);
  const updated = withPrice(settings, 'نان', from, 10, today + 1, 25).goods[0];
  expect(price(updated, today)).toBe(20);
  expect(price(updated, today + 2)).toBe(25);
});
