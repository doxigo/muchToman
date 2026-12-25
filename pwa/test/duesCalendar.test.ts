/** DuesCalendarTest.kt, literally: what each month holds, where each due stands, and which months there are. */
import { describe, expect, it } from 'vitest';
import { newCheque } from '../src/cheques';
import {
  duesBounds, duesDayFa, duesDoorFa, duesEmptyFa, duesHomeFa, duesKeyFa, duesMonth, duesPaidFa, duesReceivedFa, dueStateFa,
  installmentWindow,
} from '../src/duesCalendar';
import type { DueState, WindowPayment } from '../src/duesCalendar';
import { GoalKind, GoalPeriod } from '../src/goals';
import { installmentDueOn, installmentProgress } from '../src/installments';
import { jalaliDay, jalaliMonthsAfter } from '../src/jalali';
import type { Goal } from '../src/model';
import { ReportMonth } from '../src/reports';
import { goalRow } from './plans-fixture';

/** The 31st of شهریور: the next two payments clamp to مهر's and آبان's 30th. */
const first = jalaliDay(1405, 6, 31);
const shahrivar = new ReportMonth(1405, 6);
const mehr = new ReportMonth(1405, 7);
const aban = new ReportMonth(1405, 8);
const azar = new ReportMonth(1405, 9);

const plan = (id = 'phone', count: number | null = 3, unit = ''): Goal => goalRow({
  id, nameFa: unit ? 'چت‌جی‌پی‌تی' : 'گوشی', targetRial: 10_000_000, kind: GoalKind.INSTALLMENT, period: GoalPeriod.MONTH,
  startsOn: first, endsOn: count == null ? null : jalaliMonthsAfter(first, count - 1),
  ...(unit ? { unitId: unit, unitAmount: 20 } : {}),
});

const progress = (p: Goal, today: number, paid = 0, rates: Record<string, number> = {}) => installmentProgress(
  p, new Map(Array.from({ length: paid }, (_, i) => [`p${i + 1}`, { planId: p.id, rial: 10_000_000 }])), [], today, '', rates,
);

const cheque = (day: number, passed = false): Goal => ({ ...newCheque(`c${day}`, 'اجاره', 500_000_000, day, 'MELLAT', 0)!, endsOn: passed ? day : null });

describe('dues calendar', () => {
  it('a month gone by reads paid or late off the links, and one ahead projects the schedule', () => {
    const today = jalaliDay(1405, 8, 1);
    const one = [progress(plan(), today, 1)];

    const paid = duesMonth(shahrivar, one, [], today, 14);
    expect(paid.dues.map((d) => d.state)).toEqual(['PAID']);
    expect(paid.dues[0].day).toBe(first);
    expect(dueStateFa(paid.dues[0], today)).toBe('پرداخت‌شده');
    expect(duesPaidFa(paid)).toBe('۱ از ۱ تا پرداخت شده.');

    // The 31st clamps to مهر's 30th, and it went by with nothing linked to it.
    const late = duesMonth(mehr, one, [], today, 14);
    expect(late.dues[0].day).toBe(jalaliDay(1405, 7, 30));
    expect(dueStateFa(late.dues[0], today)).toBe('عقب افتاده');
    expect(duesPaidFa(late)).toBe('۰ از ۱ تا پرداخت شده.');

    // Twenty-nine days off: scheduled, or a countdown once inside the window.
    expect(dueStateFa(duesMonth(aban, one, [], today, 14).dues[0], today)).toBe('زمان‌بندی‌شده');
    expect(dueStateFa(duesMonth(aban, one, [], today, 30).dues[0], today)).toBe('۲۹ روز مونده');
    const onTheDay = jalaliDay(1405, 8, 30);
    expect(dueStateFa(duesMonth(aban, [progress(plan(), onTheDay, 2)], [], onTheDay, 14).dues[0], onTheDay)).toBe('امروز');

    // Three payments, so آذر holds none of them.
    const after = duesMonth(azar, one, [], today, 14);
    expect(after.dues).toEqual([]);
    expect(after.totalRial).toBeNull();
    expect(duesEmptyFa(azar)).toBe('آذر ۱۴۰۵ سررسیدی نداره.');
    expect(late.totalRial).toBe(10_000_000);
  });

  it('a payment linked ahead reads paid in the month it falls due', () => {
    const today = jalaliDay(1405, 6, 20);
    expect(duesMonth(aban, [progress(plan(), today, 3)], [], today, 14).dues[0].state).toBe('PAID');
  });

  it('a bill with no end falls due every month, as far ahead as the calendar runs', () => {
    const today = jalaliDay(1405, 9, 10);
    const rent = [progress(plan('rent', null), today, 3)];
    const later = duesMonth(new ReportMonth(1406, 6), rent, [], today, 14).dues[0];
    expect(later.kind).toBe('BILL');
    expect(later.day).toBe(jalaliDay(1406, 6, 31));
    expect(later.state).toBe('LATER');
    // Three paid: شهریور through آبان. آذر's is near; nothing before the first one.
    expect(duesMonth(azar, rent, [], today, 30).dues[0].state).toBe('SOON');
    expect(duesMonth(new ReportMonth(1405, 5), rent, [], today, 14).dues).toEqual([]);

    const bounds = duesBounds(rent, [], today);
    expect(bounds.first.equals(shahrivar)).toBe(true);
    expect(bounds.last.equals(new ReportMonth(1406, 9))).toBe(true);
  });

  it('a cheque falls on its date, passed is paid, and its bank comes with it', () => {
    const today = jalaliDay(1405, 9, 14);
    const open = cheque(jalaliDay(1405, 9, 15));
    const passed = cheque(jalaliDay(1405, 9, 2), true);
    const elsewhere = cheque(jalaliDay(1405, 10, 1));
    const month = duesMonth(azar, [], [open, passed, elsewhere], today, 14);

    expect(month.dues.map((d) => d.id)).toEqual([passed.id, open.id]);
    expect(dueStateFa(month.dues[0], today)).toBe('پاس شده');
    expect(dueStateFa(month.dues[1], today)).toBe('فردا');
    expect(month.dues[1].bank).toBe('MELLAT');
    expect(month.dues[1].kind).toBe('CHEQUE');
    expect(month.totalRial).toBe(1_000_000_000);
    expect(month.paid).toBe(1);
  });

  it('a plan in dollars is priced at today\'s rate, and with no rate is named and left out of the total', () => {
    const today = jalaliDay(1405, 7, 1);
    const plans = (rates: Record<string, number>) => [progress(plan(), today), progress(plan('gpt', 3, 'usd'), today, 0, rates)];

    const priced = duesMonth(mehr, plans({ usd: 92_000 }), [], today, 14);
    const gpt = priced.dues.find((d) => d.id === 'gpt')!;
    expect(gpt.rial).toBe(18_400_000);
    expect(gpt.units).toBe('۲۰ دلار آمریکا');
    expect(priced.totalRial).toBe(28_400_000);
    expect(duesPaidFa(priced)).toBe('به نرخ امروز. ۰ از ۲ تا پرداخت شده.');

    const dark = duesMonth(mehr, plans({}), [], today, 14);
    expect(dark.dues.find((d) => d.id === 'gpt')!.rial).toBeNull();
    expect(dark.totalRial).toBe(10_000_000);
    expect(dark.unpriced).toEqual(['چت‌جی‌پی‌تی']);
    expect(duesPaidFa(dark)).toBe('۰ از ۲ تا پرداخت شده.');
  });

  it('the months run from the first due to the last, and always hold this one', () => {
    const today = jalaliDay(1405, 9, 10);
    const phone = progress(plan(), today, 3);
    const bounds = duesBounds([phone], [cheque(jalaliDay(1406, 2, 1))], today);
    expect(bounds.first.equals(shahrivar)).toBe(true);
    expect(bounds.last.equals(new ReportMonth(1406, 2))).toBe(true);

    // A plan long paid off still leaves this month in reach.
    const paidOff = duesBounds([phone], [], jalaliDay(1406, 1, 5));
    expect([paidOff.first.fa, paidOff.last.fa]).toEqual([shahrivar.fa, new ReportMonth(1406, 1).fa]);
    const none = duesBounds([], [], today);
    expect([none.first.fa, none.last.fa]).toEqual([azar.fa, azar.fa]);
  });

  it('a day cell is one sentence, with its count and its states in words', () => {
    const today = jalaliDay(1405, 8, 1);
    const due = jalaliDay(1405, 7, 30);
    const month = duesMonth(mehr, [progress(plan(), today, 2), progress(plan('tv'), today, 1)], [], today, 14);
    expect(duesDayFa(due, month.dues, today)).toBe('۳۰ مهر، ۲ قسط، ۱ تا پرداخت‌شده، ۱ تا عقب افتاده');
    expect(duesDayFa(due, month.dues.slice(1), today)).toBe('۳۰ مهر، ۱ قسط، عقب افتاده');
    expect(duesDayFa(today, [], today)).toBe('۱ آبان، امروز');
    expect(duesDayFa(today + 1, [], today)).toBe('۲ آبان');
  });

  it('the door says how many fall due this month', () => {
    const today = jalaliDay(1405, 7, 1);
    expect(duesDoorFa(duesMonth(mehr, [progress(plan(), today)], [], today, 14))).toBe('این ماه ۱ سررسید داری');
    expect(duesDoorFa(duesMonth(azar, [], [], today, 14))).toBe('این ماه سررسیدی نداری');
  });

  it("home's door adds how many are paid, and says nothing of none", () => {
    const today = jalaliDay(1405, 8, 1);
    const one = [progress(plan(), today, 1)];
    expect(duesHomeFa(duesMonth(shahrivar, one, [], today, 14))).toBe('این ماه ۱ سررسید داری، ۱ تا پرداخت شده');
    expect(duesHomeFa(duesMonth(mehr, one, [], today, 14))).toBe('این ماه ۱ سررسید داری');
  });

  it("home's key names only the colours the month draws, today with the near ones", () => {
    const key = (...states: DueState[]) => duesKeyFa({
      month: mehr, totalRial: null, unpriced: [], paid: 0,
      dues: states.map((state) => ({ id: 'x', kind: 'BILL' as const, title: 'اجاره', day: 0, rial: 1, state })),
    }).map(([, word]) => word);
    expect(key('PAID', 'LATER', 'TODAY', 'LATE')).toEqual(['عقب افتاده', 'نزدیک', 'زمان‌بندی‌شده', 'پرداخت‌شده']);
    expect(key('TODAY', 'SOON')).toEqual(['نزدیک']);
    expect(key()).toEqual([]);
  });

  it("a plan's card window is the last one paid, the one due and the one after", () => {
    const p = plan('phone', 6);
    const window = (today: number, paid: number, of: Goal = p) => installmentWindow(progress(of, today, paid), today, 14);
    const said = (rows: WindowPayment[]) => rows.map((r) => `${r.current ? '→ ' : ''}${r.index} ${r.word}`);

    // At the start nothing is paid, so two rows: the first, three days off, and the second.
    const start = window(first - 3, 0);
    expect(said(start)).toEqual(['→ 0 ۳ روز مونده', '1 بعدی']);
    expect(start.map((r) => r.day)).toEqual([first, installmentDueOn(p, 1)]);
    expect(start.map((r) => r.state)).toEqual(['SOON', 'LATER']);

    // In the middle: the second paid, the third due tomorrow (آبان's 30th), the fourth after it.
    const middle = jalaliDay(1405, 8, 29);
    expect(said(window(middle, 2))).toEqual(['1 پرداخت شد', '→ 2 فردا', '3 بعدی']);
    expect(window(middle, 2)[0].state).toBe('PAID');

    // The last payment, on its day: nothing comes after it.
    const last = installmentDueOn(p, 5);
    expect(said(window(last, 5))).toEqual(['4 پرداخت شد', '→ 5 امروز']);
    expect(window(last, 5)[1].state).toBe('TODAY');

    // Behind: the one due went by two days ago, and says so in the calendar's own state.
    const behind = jalaliDay(1405, 8, 2);
    expect(said(window(behind, 1))).toEqual(['0 پرداخت شد', '→ 1 ۲ روز گذشته', '2 بعدی']);
    expect(window(behind, 1)[1].state).toBe('LATE');
    // Two behind: the one after has gone by too, so it says that rather than «بعدی».
    expect(said(window(behind, 0))).toEqual(['→ 0 ۳۲ روز گذشته', '1 ۲ روز گذشته']);

    // Paid off, and a bill: no window; the card's own sentence says those.
    expect(window(last, 6)).toEqual([]);
    expect(window(behind, 0, plan('rent', null))).toEqual([]);
  });

  it('a plan in another unit counts its window in payments, with a rate or without', () => {
    const gpt = plan('gpt', 6, 'usd');
    const middle = jalaliDay(1405, 8, 29);
    // A link is one payment whatever it came to in Toman, so the window is the Toman plan's.
    for (const rates of [{}, { usd: 92_000 }] as Record<string, number>[]) {
      const rows = installmentWindow(progress(gpt, middle, 2, rates), middle, 14);
      expect(rows.map((r) => r.index)).toEqual([1, 2, 3]);
      expect(rows.map((r) => r.word)).toEqual(['پرداخت شد', 'فردا', 'بعدی']);
    }
  });
});

describe('a received cheque in the calendar', () => {
  it('has its day, and is in none of what she pays', () => {
    const today = jalaliDay(1405, 9, 1);
    const given = newCheque('given', 'علی', 400_000_000, jalaliDay(1405, 9, 10), '', 0, '', true)!;
    const both = duesMonth(azar, [], [cheque(jalaliDay(1405, 9, 5), true), given], today, 14);
    expect(both.dues.map((d) => d.title)).toEqual(['اجاره', 'چک دریافتی «علی»']);
    expect(both.totalRial).toBe(500_000_000);
    expect(duesPaidFa(both)).toBe('۱ از ۱ تا پرداخت شده.');
    expect(duesReceivedFa(both)).toBe('۱ چک دریافتی، ۴۰ میلیون تومان؛ تو جمع بالا نیست.');
    expect(duesHomeFa(both)).toBe('این ماه ۱ سررسید داری، ۱ تا پرداخت شده، ۱ چک دریافتی');
    expect(duesDayFa(given.startsOn, both.dues.slice(1), today)).toBe('۱۰ آذر، ۱ چک دریافتی، ۹ روز مونده');

    // Alone in its month: no total to be missing from, and nothing of hers to count.
    const alone = duesMonth(azar, [], [{ ...given, endsOn: given.startsOn }], today, 14);
    expect([alone.totalRial, alone.paid]).toEqual([null, 0]);
    expect(dueStateFa(alone.dues[0], today)).toBe('پاس شده');
    expect(duesReceivedFa(alone)).toBe('۱ چک دریافتی، ۴۰ میلیون تومان.');
    expect(duesHomeFa(alone)).toBe('این ماه ۱ چک دریافتی داری');
    expect(duesReceivedFa(duesMonth(azar, [], [cheque(jalaliDay(1405, 9, 5))], today, 14))).toBeNull();
  });
});
