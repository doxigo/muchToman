/** InstallmentsTest.kt, literally: the due-date arithmetic, the plan's figures, and which rows are offered as payments. */
import { describe, expect, it } from 'vitest';
import { GoalKind, GoalPeriod } from '../src/goals';
import {
  MAX_INSTALLMENTS, NO_END, billNameSuggestions, billsLeftFa, billsLeftThisMonth, encodeInstallmentLink, firstInstallmentDue, installmentCount,
  installmentDueOn, installmentInsight, installmentLeftFa, installmentLineFa, installmentLinks, installmentNews,
  installmentNoteFa, installmentPaidBy, installmentPayable, installmentProgress, installmentPublicTitle,
  installmentReminderBody, installmentReminderFa, installmentReminderTitle, installmentSummary, installmentUpcoming,
  installmentsByDue, isBill, newInstallment, pressingInstallment, rialToField, tomanFieldToRial,
  inUnit, installmentLeftRial, installmentMonthlyFa, installmentPaidOfFa, installmentPaymentRial, installmentUnitChips,
  installmentUnitSearch, installmentUnitWordFa, installmentUnits, installmentsUnpriced, installmentsUnpricedFa,
  INSTALLMENT_OWED_NOTE, MAX_RATE_BP, annuityFactor, installmentImpliedFa, installmentInterestFa, installmentLoan, installmentOwedFa,
  installmentPrincipalShare, installmentSplitFa, rateBpOf, ratePercentFa, rialOfPayments, installmentPayPrefill,
  billDatesFa, cycleOf, installmentIndexIn, installmentLockedFa, editedFirstDue, editedInstallment, installmentBelowLinkedFa, installmentEditFa,
} from '../src/installments';
import { paymentSuggestions } from '../src/paymentPicker';
import { CAT_INSTALMENT } from '../src/rules';
import { catalog, resolveType } from '../src/catalog';
import { dueSoon } from '../src/cheques';
import { buildStory, monthLeft, reportMonthOf } from '../src/reports';
import { duesMonth } from '../src/duesCalendar';
import type { BillCycle, InstallmentLink } from '../src/installments';
import { faDate } from '../src/format';
import { jalaliDay, jalaliMonthsAfter, jalaliOf, tehranDayStart } from '../src/jalali';
import type { Decision, Goal, LedgerEntry } from '../src/model';
import { MAX_PLAUSIBLE_RIAL } from '../src/sms';
import { entry as row, goalRow } from './plans-fixture';

/** The 31st of شهریور — the last month with a 31st, so the next due date has to clamp. */
const first = jalaliDay(1405, 6, 31);

const entry = (day: number, rial: number, direction: 'in' | 'out' = 'out', owner = ''): LedgerEntry =>
  row(day, direction === 'out' ? -rial : rial, { categoryId: 'cat_shopping', merchant: 'جایی', owner });

const plan = (id = 'phone', payment = 10_000_000, count = 3): Goal => goalRow({
  id, nameFa: 'گوشی', targetRial: payment, kind: GoalKind.INSTALLMENT, period: GoalPeriod.MONTH,
  startsOn: first, endsOn: jalaliMonthsAfter(first, count - 1),
});

/** Rent: no end, due on [first]'s day every month. */
const bill = (id = 'rent', payment = 80_000_000): Goal => goalRow({
  id, nameFa: 'اجاره', targetRial: payment, kind: GoalKind.INSTALLMENT, period: GoalPeriod.MONTH, startsOn: first, endsOn: null,
});

const links = (p: Goal, ...paid: Array<[string, number]>): Map<string, InstallmentLink> =>
  new Map(paid.map(([ref, rial]) => [ref, { planId: p.id, rial }]));

describe('installments', () => {
  it('a reminder comes once per due date, inside her days and waking hours', () => {
    const p = plan();
    const second = jalaliMonthsAfter(first, 1);
    const at = (day: number, hour: number) => tehranDayStart(day) + hour * 3_600_000;
    const unpaid = installmentProgress(p, new Map(), [], first - 1);

    const news = installmentNews([unpaid], 1, {}, at(first - 1, 10));
    expect(news.due).toEqual([[unpaid, first]]);
    expect(installmentReminderTitle(p, first, first - 1)).toBe('گوشی: سررسید قسط فرداست');
    expect(installmentNews([unpaid], 1, news.marks, at(first - 1, 16)).due).toEqual([]);
    expect(installmentNews([unpaid], 1, news.marks, at(first, 10)).due).toEqual([]);
    expect(installmentNews([unpaid], 1, news.marks, at(first, 10)).marks).toEqual(news.marks);
    expect(installmentNews([unpaid], 1, {}, at(first - 1, 3)).due).toEqual([]);
    expect(installmentNews([unpaid], 1, {}, at(first - 2, 10)).due).toEqual([]);
    expect(installmentNews([unpaid], -1, {}, at(first - 1, 10)).due).toEqual([]);

    const paid = installmentProgress(p, links(p, ['a', 10_000_000]), [], first - 1);
    expect(installmentNews([paid], 1, {}, at(first - 1, 10)).due).toEqual([]);
    const behind = installmentProgress(p, new Map(), [], second - 1);
    expect(installmentNews([behind], 1, news.marks, at(second - 1, 10)).due).toEqual([[behind, second]]);
  });

  it('a due date keeps its day where the month has one and clamps where it does not', () => {
    expect(jalaliOf(jalaliMonthsAfter(first, 1))).toEqual({ year: 1405, month: 7, day: 30 });
    expect(jalaliOf(jalaliMonthsAfter(first, 6))).toEqual({ year: 1405, month: 12, day: 29 });
    expect(jalaliOf(jalaliMonthsAfter(first, 7))).toEqual({ year: 1406, month: 1, day: 31 });
    expect(jalaliOf(jalaliMonthsAfter(first, -1))).toEqual({ year: 1405, month: 5, day: 31 });
  });

  it('the first due date is the next such day, today included', () => {
    const today = jalaliDay(1405, 7, 10);
    expect(firstInstallmentDue(10, today)).toBe(today);
    expect(firstInstallmentDue(15, today)).toBe(jalaliDay(1405, 7, 15));
    expect(firstInstallmentDue(5, today)).toBe(jalaliDay(1405, 8, 5));
    expect(firstInstallmentDue(31, jalaliDay(1405, 7, 20))).toBe(jalaliDay(1405, 7, 30));
  });

  it('a plan is refused unless every answer is one, and is private when it is stored', () => {
    const now = tehranDayStart(jalaliDay(1405, 7, 10)) + 1;
    expect(newInstallment('x', '  ', 10_000_000, 12, 15, now)).toBeNull();
    expect(newInstallment('x', 'گوشی', 0, 12, 15, now)).toBeNull();
    expect(newInstallment('x', 'گوشی', MAX_PLAUSIBLE_RIAL + 1, 12, 15, now)).toBeNull();
    expect(newInstallment('x', 'گوشی', 10_000_000, 0, 15, now)).toBeNull();
    expect(newInstallment('x', 'گوشی', 10_000_000, MAX_INSTALLMENTS + 1, 15, now)).toBeNull();
    expect(newInstallment('x', 'گوشی', 10_000_000, 12, 0, now)).toBeNull();
    expect(newInstallment('x', 'گوشی', 10_000_000, 12, 32, now)).toBeNull();

    const p = newInstallment('x', ' گوشی ', 10_000_000, 12, 15, now)!;
    expect(p.kind).toBe(GoalKind.INSTALLMENT);
    expect(p.nameFa).toBe('گوشی');
    expect(p.shared).toBe(false);
    expect(p.startsOn).toBe(jalaliDay(1405, 7, 15));
    expect(p.endsOn).toBe(jalaliDay(1406, 6, 15));
    expect(installmentCount(p)).toBe(12);
  });

  it('partial payments settle one due payment between them', () => {
    const p = plan();
    const progress = installmentProgress(p, links(p, ['a', 4_000_000], ['b', 6_000_000]), [], first);
    expect(progress.paidRial).toBe(10_000_000);
    expect(progress.paidCount).toBe(1);
    expect(progress.overdueRial).toBe(0);
    expect(progress.nextDue).toBe(installmentDueOn(p, 1));
  });

  it('a payment is late only once its own day has passed', () => {
    const p = plan();
    const paidOne = links(p, ['a', 10_000_000]);
    const second = installmentDueOn(p, 1);
    const dueToday = installmentProgress(p, paidOne, [], second);
    expect(dueToday.overdueRial).toBe(0);
    expect(dueToday.nextDue).toBe(second);
    expect(installmentProgress(p, paidOne, [], second + 1).overdueRial).toBe(10_000_000);
  });

  it('a link too large for the plan reads as paid off, never as a negative balance', () => {
    const p = plan();
    const progress = installmentProgress(p, links(p, ['a', MAX_PLAUSIBLE_RIAL], ['b', MAX_PLAUSIBLE_RIAL]), [entry(first, 10_000_000)], first);
    expect(progress.paidRial).toBe(30_000_000);
    expect(progress.done).toBe(true);
    expect(progress.share).toBe(1);
    expect(progress.nextDue).toBeNull();
    expect(progress.candidates).toEqual([]);
  });

  it('a payment still counts after the ledger has forgotten its message', () => {
    const p = plan();
    const live = entry(first, 10_000_000);
    const progress = installmentProgress(p, links(p, [live.txn.ref, 10_000_000], ['s:pruned:0', 10_000_000]), [live], first);
    expect(progress.paidRial).toBe(20_000_000);
    expect(progress.payments.map((e) => e.txn.ref)).toEqual([live.txn.ref]);
    expect(progress.olderRial).toBe(10_000_000);
  });

  it('payments she can link are her own outgoing rows since the last due date, newest first', () => {
    const p = plan();
    const olderExact = entry(first - 5, 10_000_000);
    const newerOther = entry(first, 3_000_000);
    const newerExact = entry(first, 10_000_000);
    const incoming = entry(first, 10_000_000, 'in');
    const lastMonths = entry(jalaliMonthsAfter(first, -1), 10_000_000);
    const his = entry(first, 10_000_000, 'out', 'b'.repeat(32));
    const transfer = { ...entry(first, 10_000_000), transfer: true };
    const paysOther = entry(first, 10_000_000);
    const progress = installmentProgress(
      p,
      new Map([[paysOther.txn.ref, { planId: 'fridge', rial: 10_000_000 }]]),
      [olderExact, newerOther, newerExact, incoming, lastMonths, his, transfer, paysOther],
      first,
    );
    expect(progress.candidates.map((e) => e.txn.ref)).toEqual([newerOther, newerExact, olderExact].map((e) => e.txn.ref));
    // Offered unasked: the plan's amount, the one on the due day first. ۳ میلیون is nowhere near it.
    expect(paymentSuggestions(progress).map((e) => e.txn.ref)).toEqual([newerExact, olderExact].map((e) => e.txn.ref));
  });

  it('only her own outgoing payments can pay a plan, from either end of the link', () => {
    expect(installmentPayable(entry(first, 10_000_000), '')).toBe(true);
    expect(installmentPayable(entry(first, 10_000_000, 'out', 'b'.repeat(32)), '')).toBe(false);
    expect(installmentPayable(entry(first, 10_000_000, 'in'), '')).toBe(false);
    expect(installmentPayable({ ...entry(first, 10_000_000), transfer: true }, '')).toBe(false);
    expect(installmentPayable({ ...entry(first, 10_000_000), duplicate: true }, '')).toBe(false);
  });

  it('a plan made from a payment starts on its day and counts it as the first installment', () => {
    const paidOn = first - 3;
    const p = newInstallment('p', 'گوشی', 10_000_000, 12, jalaliOf(paidOn).day, tehranDayStart(first), '', paidOn)!;
    expect(p.startsOn).toBe(paidOn);
    expect(installmentCount(p)).toBe(12);
    const payment = entry(paidOn, 10_000_000);
    const progress = installmentProgress(p, links(p, [payment.txn.ref, 10_000_000]), [payment], first);
    expect(progress.paidCount).toBe(1);
    expect(progress.overdueRial).toBe(0);
    expect(progress.nextDue).toBe(installmentDueOn(p, 1));
    expect(installmentPaidBy(payment.txn.ref, [progress])?.plan.id).toBe('p');
    expect(installmentPaidBy('s:elsewhere:0', [progress])).toBeNull();
  });

  it('only readable links to a plan that still exists are counted', () => {
    const live = plan('phone');
    const gone = { ...plan('tv'), deleted: true };
    const decision = (ref: string, value: string | null, deleted = false, kind: Decision['kind'] = 'installment'): Decision =>
      ({ id: `${kind}:${ref}`, ref, kind, value, createdAt: 0, updatedAt: 0, deleted, memberId: '', familyRef: '' });
    const found = installmentLinks([
      decision('a', encodeInstallmentLink({ planId: 'phone', rial: 10_000_000 })),
      decision('b', encodeInstallmentLink({ planId: 'tv', rial: 10_000_000 })),
      decision('c', 'phone:abc'),
      decision('d', 'phone:-5'),
      decision('e', null),
      decision('f', encodeInstallmentLink({ planId: 'phone', rial: 10_000_000 }), true),
      decision('g', 'phone:10000000', false, 'note'),
    ], [live, gone]);
    expect(found).toEqual(new Map([['a', { planId: 'phone', rial: 10_000_000 }]]));
  });

  it("the plan's words, the reminder's and the setting's", () => {
    const p = plan();
    expect(installmentReminderTitle(p, first, first)).toBe('گوشی: سررسید قسط امروزه');
    expect(installmentReminderTitle(p, first, first - 2)).toBe('گوشی: سررسید قسط پس‌فرداست');
    expect(installmentReminderTitle(p, first, first - 3)).toBe('گوشی: سررسید قسط ۳ روز دیگه‌ست');
    expect(installmentReminderBody(installmentProgress(p, new Map(), [], first), first)).toBe('۱ میلیون تومان • ۳۱ شهریور ۱۴۰۵');
    expect([-1, 0, 1, 3].map(installmentReminderFa)).toEqual(['خاموش', 'همون روز', '۱ روز قبل', '۳ روز قبل']);

    const unpaid = installmentProgress(p, new Map(), [], first);
    expect(installmentLineFa(unpaid)).toBe('ماهی ۱ میلیون تومان • ۰ از ۳ قسط');
    expect(installmentNoteFa(unpaid, first)).toEqual(['سررسید قسط اول امروزه.', false]);
    expect(installmentNoteFa(installmentProgress(p, new Map(), [], first - 1), first - 1)).toEqual(['قسط اول: ۳۱ شهریور ۱۴۰۵', false]);
    expect(installmentNoteFa(installmentProgress(p, links(p, ['a', 10_000_000]), [], first), first)).toEqual(['قسط دوم: ۳۰ مهر ۱۴۰۵', false]);
    expect(installmentNoteFa(installmentProgress(p, new Map(), [], first + 1), first + 1))
      .toEqual(['۱ میلیون تومان از قسط‌هایی که سررسیدشون گذشته، هنوز پرداخت نشده.', true]);
    expect(installmentNoteFa(installmentProgress(p, links(p, ['a', 30_000_000]), [], first), first)).toEqual(['همه‌ی قسط‌ها پرداخت شد.', true]);
  });

  it('plans are listed soonest payment first, a late one ahead and a paid-off one last', () => {
    const late = plan('late');
    const later = { ...plan('later'), startsOn: first + 10, endsOn: jalaliMonthsAfter(first + 10, 2) };
    const done = plan('done');
    const paid = links(done, ['a', 30_000_000]);
    const list = [done, later, late].map((g) => installmentProgress(g, paid, [], first + 5));
    expect(installmentsByDue(list).map((p) => p.plan.id)).toEqual(['late', 'later', 'done']);
  });

  it('the card says how many are left and when the last one falls due', () => {
    const p = plan();
    expect(installmentLeftFa(installmentProgress(p, links(p, ['a', 10_000_000]), [], first))).toBe('۲ از ۳ قسط مونده، تا ۳۰ آبان ۱۴۰۵');
    expect(installmentLeftFa(installmentProgress(p, links(p, ['a', 30_000_000]), [], first))).toBeNull();
  });

  it("the section adds up the running plans, and counts this month's payments paid off or not", () => {
    const phone = plan('phone');
    const tv = plan('tv', 5_000_000, 12);
    const old = plan('old');
    const paid = new Map([...links(phone, ['a', 10_000_000]), ...links(old, ['b', 30_000_000])]);
    const today = jalaliDay(1405, 6, 20);
    const all = [phone, tv, old].map((g) => installmentProgress(g, paid, [], today));
    expect(installmentSummary(all, today)).toEqual({
      monthlyRial: 15_000_000,
      leftRial: 20_000_000 + 60_000_000,
      lastDue: jalaliMonthsAfter(first, 11),
      dueThisMonth: 3,
      paidThisMonth: 2,
    });
    // One running plan is its own card already.
    expect(installmentSummary(all.filter((p) => p.plan.id !== 'tv'), today)).toBeNull();
    // A month none of them has a payment in says nothing about this month.
    expect(installmentSummary(all, jalaliMonthsAfter(first, 12))!.dueThisMonth).toBe(0);
  });

  it("home hears of a payment inside the reminder's window, or once it is late", () => {
    const p = plan();
    const unpaid = (today: number) => installmentProgress(p, new Map(), [], today);

    const tomorrow = pressingInstallment([unpaid(first - 1)], first - 1, 1)!;
    expect(tomorrow[1]).toBe(0);
    const insight = installmentInsight(tomorrow[0], tomorrow[1], first - 1);
    expect(insight.text).toBe('سررسید قسط «گوشی» فرداست.');
    expect(insight.why).toBe('قسطی که خودت ساختی: ماهی ۱ میلیون تومان، قسط اول از ۳، ۳۱ شهریور ۱۴۰۵.');
    expect(insight.tone).toBe('ATTENTION');

    expect(pressingInstallment([unpaid(first - 1)], first - 1, 0)).toBeNull();
    // Reminders off still leaves the day itself.
    expect(pressingInstallment([unpaid(first)], first, -1)![1]).toBe(0);
    const late = pressingInstallment([unpaid(first + 1)], first + 1, 1)!;
    expect(installmentInsight(late[0], late[1], first + 1).text).toBe('سررسید قسط «گوشی» گذشته.');
    // Paid ahead, the next one is a month off: nothing to say.
    expect(pressingInstallment([installmentProgress(p, links(p, ['a', 10_000_000]), [], first - 1)], first - 1, 3)).toBeNull();
  });

  it("a payment falling due outranks the review queue for home's one slot", () => {
    const progress = installmentProgress(plan(), new Map(), [], first - 1);
    const rows = [row(first - 3, -1_000_000, { review: true })];
    const story = buildStory(rows, 0, first - 1, { installments: [progress] });
    expect(story.attentionInstallment).toBe(progress);
    expect(story.attention!.text).toBe('سررسید قسط «گوشی» فرداست.');
    const quiet = buildStory(rows, 0, first - 1);
    expect(quiet.attentionInstallment).toBeNull();
    expect(quiet.attention!.text).toContain('منتظر');
  });

  it('a bill is a plan with no end, private like any other', () => {
    const now = tehranDayStart(jalaliDay(1405, 7, 10)) + 1;
    const rent = newInstallment('x', 'اجاره', 80_000_000, NO_END, 5, now)!;
    expect(rent.kind).toBe(GoalKind.INSTALLMENT);
    expect(rent.endsOn).toBeNull();
    expect(isBill(rent)).toBe(true);
    expect(rent.shared).toBe(false);
    expect(rent.startsOn).toBe(jalaliDay(1405, 8, 5));
    expect(installmentCount(rent)).toBeNull();
    // A cheque has no end either until it is passed, and is not a bill.
    expect(isBill({ ...rent, kind: GoalKind.CHEQUE })).toBe(false);
    // «۰» left is still no plan at all, and the other answers are checked as before.
    expect(newInstallment('x', 'اجاره', 80_000_000, 0, 5, now)).toBeNull();
    expect(newInstallment('x', 'اجاره', 80_000_000, NO_END, 32, now)).toBeNull();
    const fromPayment = newInstallment('y', 'اینترنت', 3_000_000, NO_END, 31, now, '', first)!;
    expect(fromPayment.startsOn).toBe(first);
    expect(fromPayment.endsOn).toBeNull();
  });

  it('a bill has no count, no total and no end, and is never paid off', () => {
    const rent = bill();
    const months = installmentProgress(rent, links(rent, ['a', 80_000_000 * 12]), [], jalaliMonthsAfter(first, 11));
    expect(months.count).toBeNull();
    expect(months.totalRial).toBeNull();
    expect(months.done).toBe(false);
    expect(months.share).toBe(0);
    expect(months.paidCount).toBe(12);
    expect(months.overdueRial).toBe(0);
    expect(months.nextDue).toBe(jalaliMonthsAfter(first, 12));
    expect(installmentLeftFa(months)).toBeNull();
    const next = entry(jalaliMonthsAfter(first, 11), 80_000_000);
    expect(installmentProgress(rent, new Map(), [next], first).candidates.map((e) => e.txn.ref)).toEqual([next.txn.ref]);
    expect(installmentLineFa(months)).toBe('ماهی ۸ میلیون تومان • سی و یکم هر ماه');
  });

  it('a bill falls behind month by month, and only once a date has passed unpaid', () => {
    const rent = bill();
    const second = jalaliMonthsAfter(first, 1);
    const note = (paid: number, today: number) =>
      installmentNoteFa(installmentProgress(rent, paid > 0 ? links(rent, ['a', paid]) : new Map(), [], today), today);
    expect(note(0, jalaliDay(1405, 5, 10))).toEqual(['اولین سررسید: ۳۱ شهریور ۱۴۰۵', false]);
    expect(note(0, first - 1)).toEqual(['این ماه هنوز پرداخت نشده، سررسید ۳۱ شهریور ۱۴۰۵.', false]);
    expect(note(0, first)).toEqual(['سررسید این ماه امروزه.', false]);
    expect(note(80_000_000, first)).toEqual(['این ماه پرداخت شده، بعدی ۳۰ مهر ۱۴۰۵.', false]);
    expect(note(80_000_000, first + 1)).toEqual(['این ماه هنوز پرداخت نشده، سررسید ۳۰ مهر ۱۴۰۵.', false]);
    expect(note(0, first + 1)).toEqual(['۸ میلیون تومان از ماه‌هایی که سررسیدشون گذشته، هنوز پرداخت نشده.', true]);
    expect(installmentProgress(rent, new Map(), [], second + 1).overdueRial).toBe(160_000_000);
    expect(installmentProgress(rent, links(rent, ['a', 40_000_000]), [], first + 1).overdueRial).toBe(40_000_000);
  });

  it('a link far too large for a bill reads as years ahead, never as a runaway count', () => {
    const tiny = bill('tiny', 1);
    const progress = installmentProgress(tiny, links(tiny, ['a', MAX_PLAUSIBLE_RIAL]), [], first);
    expect(progress.paidCount).toBe(MAX_INSTALLMENTS);
    expect(progress.nextDue).toBe(jalaliMonthsAfter(first, MAX_INSTALLMENTS));
    expect(installmentUpcoming(progress, first)).toBe(jalaliMonthsAfter(first, MAX_INSTALLMENTS));
  });

  it('a bill is reminded of every month, past any count a plan could have', () => {
    const rent = bill();
    const far = jalaliMonthsAfter(first, MAX_INSTALLMENTS + 5);
    const paidUp = installmentProgress(rent, links(rent, ['a', 80_000_000 * (MAX_INSTALLMENTS + 5)]), [], far - 1);
    expect(installmentNews([paidUp], 1, {}, tehranDayStart(far - 1) + 10 * 3_600_000).due).toEqual([[paidUp, far]]);
    expect(installmentReminderTitle(rent, far, far - 1)).toBe('اجاره: سررسیدش فرداست');
    expect(installmentReminderBody(paidUp, far)).toBe(`۸ میلیون تومان • ${faDate(far)}`);
    expect(installmentPublicTitle(rent)).toBe('یادآوری خرج ثابت');
    expect(installmentPublicTitle(plan())).toBe('یادآوری قسط');

    const tomorrow = pressingInstallment([installmentProgress(rent, new Map(), [], first - 1)], first - 1, 1)!;
    const insight = installmentInsight(tomorrow[0], tomorrow[1], first - 1);
    expect(insight.text).toBe('سررسید «اجاره» فرداست.');
    expect(insight.why).toBe('خرج ثابتی که خودت ساختی: ماهی ۸ میلیون تومان، ۳۱ شهریور ۱۴۰۵.');
    const late = pressingInstallment([installmentProgress(rent, new Map(), [], first + 40)], first + 40, 1)!;
    expect(late[1]).toBe(0);
    expect(installmentInsight(late[0], late[1], first + 40).text).toBe('سررسید «اجاره» گذشته.');
  });

  it("bills are left out of the installments' sum and add up to this month's line instead", () => {
    const today = jalaliDay(1405, 6, 20);
    const [phone, tv, rent, net] = [plan('phone'), plan('tv', 5_000_000, 12), bill('rent'), bill('net', 3_000_000)];
    const paid = new Map([...links(phone, ['a', 10_000_000]), ...links(net, ['b', 1_000_000])]);
    const all = [phone, tv, rent, net].map((g) => installmentProgress(g, paid, [], today));
    const summary = installmentSummary(all, today)!;
    expect(summary.monthlyRial).toBe(15_000_000);
    expect(summary.dueThisMonth).toBe(2);
    expect(installmentSummary(all.filter((p) => p.plan.id !== 'tv'), today)).toBeNull();
    expect(billsLeftThisMonth(all, today)).toBe(80_000_000 + 2_000_000);
    expect(billsLeftFa(82_000_000)).toBe('این ماه هنوز ۸٫۲ میلیون تومان از خرج‌های ثابت مونده.');
    expect(billsLeftThisMonth(all.filter((p) => p.plan.id !== 'net'), today)).toBeNull();
    const settled = new Map([...links(rent, ['c', 80_000_000]), ...links(net, ['d', 3_000_000])]);
    expect(billsLeftThisMonth([rent, net].map((g) => installmentProgress(g, settled, [], today)), today)).toBeNull();
    const later = jalaliMonthsAfter(first, 1);
    expect(billsLeftThisMonth([rent, net].map((g) => installmentProgress(g, new Map(), [], later)), later)).toBe(83_000_000);
  });

  it("a fixed cost's name is offered while what she typed could still become it", () => {
    expect(billNameSuggestions(' ')).toEqual(['اجاره', 'اینترنت', 'موبایل', 'شارژ ساختمان', 'بیمه ماشین']);
    expect(billNameSuggestions('ا')).toEqual(['اجاره', 'اینترنت']);
    // Picked, or typed past: nothing left to offer.
    expect(billNameSuggestions('اجاره')).toEqual([]);
    expect(billNameSuggestions('اجاره خونه')).toEqual([]);
  });

  it('a Toman field is whole Rial, or nothing this app would store', () => {
    expect(tomanFieldToRial('۱۲٬۵۰۰')).toBe(125_000);
    expect(tomanFieldToRial('0')).toBeNull();
    expect(tomanFieldToRial('0.04')).toBeNull(); // positive, but nothing once it is whole Rial
    expect(tomanFieldToRial('0.05')).toBe(1);
    expect(tomanFieldToRial('abc')).toBeNull();
    expect(tomanFieldToRial(String(MAX_PLAUSIBLE_RIAL))).toBeNull();
  });

  it('a figure pre-filled into a Toman field saves back to the same Rial', () => {
    // Pre-filled as whole Toman, an installment made from a 4,567,891 Rial payment was stored at 4,567,890.
    for (const rial of [4_567_891, 4_567_890, 125_000, 7]) expect(tomanFieldToRial(rialToField(rial))).toBe(rial);
  });
});

// ─────────────────────────── a plan in another unit ───────────────────────────

const dollars = { usd: 92_000 };

/** ChatGPT at twenty dollars, saved when a dollar was 90,000 Toman. [count] null is a bill. */
const inDollars = (id = 'gpt', amount = 20, count: number | null = 3): Goal => goalRow({
  id, nameFa: 'چت‌جی‌پی‌تی', targetRial: 18_000_000, kind: GoalKind.INSTALLMENT, period: GoalPeriod.MONTH,
  startsOn: first, endsOn: count == null ? null : jalaliMonthsAfter(first, count - 1), unitId: 'usd', unitAmount: amount,
});

describe('a plan in another unit (InstallmentsTest.kt)', () => {
  it("is priced at today's rate, truncated, and has no price without one", () => {
    expect(installmentPaymentRial(plan(), {})).toBe(10_000_000);
    // Today's rate, not the 18 million it cost the day she saved it.
    expect(installmentPaymentRial(inDollars(), dollars)).toBe(18_400_000);
    // Binary noise does not take a Rial off: 2.3 × 100,000 Toman is 2,300,000 Rial.
    expect(installmentPaymentRial(inDollars('gpt', 2.3), { usd: 100_000 })).toBe(2_300_000);
    // Truncated, never rounded up: a third of a dollar at 100 Toman is 33.3 Toman.
    expect(installmentPaymentRial(inDollars('gpt', 1 / 3), { usd: 100 })).toBe(333);
    expect(installmentPaymentRial(inDollars(), {})).toBeNull();
    expect(installmentPaymentRial(inDollars(), { usd: 0 })).toBeNull();
    expect(installmentPaymentRial(inDollars(), { usd: NaN })).toBeNull();

    const priced = installmentProgress(inDollars(), new Map(), [], first, '', dollars);
    expect(priced.paymentRial).toBe(18_400_000);
    expect(installmentMonthlyFa(priced)).toBe('ماهی ۲۰ دلار آمریکا، حدود ۱٫۸ میلیون تومان');
    expect(installmentReminderBody(priced, first)).toBe(`۲۰ دلار آمریکا، حدود ۱٫۸ میلیون تومان • ${faDate(first)}`);
    const dark = installmentProgress(inDollars(), new Map(), [], first);
    expect(dark.paymentRial).toBeNull();
    expect(installmentMonthlyFa(dark)).toBe('ماهی ۲۰ دلار آمریکا (نرخش رو نداریم)');
    expect(installmentMonthlyFa(installmentProgress(plan(), new Map(), [], first))).toBe('ماهی ۱ میلیون تومان');
  });

  it('counts payments, so a rate that rose does not make a paid month short', () => {
    const gpt = inDollars();
    const second = jalaliMonthsAfter(first, 1);
    // Paid in the first month at the old rate; the dollar has gone up since.
    const paid = installmentProgress(gpt, links(gpt, ['a', 18_000_000]), [], second, '', dollars);
    expect(paid.paidCount).toBe(1);
    expect(paid.behind).toBe(false);
    expect(paid.nextDue).toBe(second);
    expect(paid.paidRial).toBe(18_000_000);
    expect(paid.totalRial).toBeNull();
    expect(paid.share).toBeCloseTo(1 / 3, 6);
    expect(installmentPaidOfFa(paid)).toBe('۲۰ از ۶۰ دلار آمریکا');
    expect(installmentLeftRial(paid)).toBe(2 * 18_400_000);
    // A day after the second due date: behind by one payment, priced today and said in dollars first.
    const late = installmentProgress(gpt, links(gpt, ['a', 18_000_000]), [], second + 1, '', dollars);
    expect(late.behind).toBe(true);
    expect(late.overdueRial).toBe(18_400_000);
    expect(installmentNoteFa(late, second + 1))
      .toEqual(['۲۰ دلار آمریکا، حدود ۱٫۸ میلیون تومان از قسط‌هایی که سررسیدشون گذشته، هنوز پرداخت نشده.', true]);
    // With no rate it is still behind — by two payments, with no Toman to put on them.
    const dark = installmentProgress(gpt, new Map(), [], second + 1);
    expect(dark.behind).toBe(true);
    expect(dark.overdueCount).toBe(2);
    expect(dark.overdueRial).toBeNull();
    expect(installmentNoteFa(dark, second + 1))
      .toEqual(['۴۰ دلار آمریکا (نرخش رو نداریم) از قسط‌هایی که سررسیدشون گذشته، هنوز پرداخت نشده.', true]);
    expect(pressingInstallment([dark], second + 1, 1)).toEqual([dark, 0]);
    // Three links pay it off, whatever each one cost.
    const done = installmentProgress(gpt, links(gpt, ['a', 1], ['b', 1], ['c', 1]), [], second);
    expect(done.done).toBe(true);
    expect(done.nextDue).toBeNull();
  });

  it('with no rate is named and left out of every sum, never counted as zero', () => {
    const phone = installmentProgress(plan(), new Map(), [], first);
    const gpt = installmentProgress(inDollars(), new Map(), [], first);
    const summary = installmentSummary([phone, gpt], first)!;
    expect(summary.monthlyRial).toBe(10_000_000);
    expect(summary.leftRial).toBe(30_000_000);
    expect(installmentsUnpriced([phone, gpt])).toEqual(['چت‌جی‌پی‌تی']);
    expect(installmentsUnpricedFa(['چت‌جی‌پی‌تی'])).toBe('نرخ «چت‌جی‌پی‌تی» رو نداریم، برای همین توی جمع‌ها نیست.');
    // Priced, it is in: one payment at today's rate, and what is left of it at today's rate too.
    const priced = installmentProgress(inDollars(), new Map(), [], first, '', dollars);
    const both = installmentSummary([phone, priced], first)!;
    expect(both.monthlyRial).toBe(10_000_000 + 18_400_000);
    expect(both.leftRial).toBe(30_000_000 + 3 * 18_400_000);
    expect(installmentsUnpriced([phone, priced])).toEqual([]);
    // Nothing priced at all: no figure, rather than «ماهی ۰ تومان».
    const vpn = installmentProgress(inDollars('vpn'), new Map(), [], first);
    expect(installmentSummary([gpt, vpn], first)!.monthlyRial).toBeNull();
    expect(installmentSummary([gpt, vpn], first)!.leftRial).toBeNull();
    // Bills the same: rent in Toman counts; a dollar bill counts at today's rate, and not at all with none.
    const rent = installmentProgress(bill(), new Map(), [], first);
    const vps = installmentProgress(inDollars('vps', 20, null), new Map(), [], first);
    expect(billsLeftThisMonth([rent, vps], first)).toBe(80_000_000);
    const vpsPriced = installmentProgress(inDollars('vps', 20, null), new Map(), [], first, '', dollars);
    expect(billsLeftThisMonth([rent, vpsPriced], first)).toBe(80_000_000 + 18_400_000);
    // Home's آینده: no Toman to show, its own amount instead.
    const [due] = dueSoon([], [gpt], [], first, 1);
    expect(due.rial).toBeNull();
    expect(due.units).toBe('۲۰ دلار آمریکا');
    const [pricedDue] = dueSoon([], [priced], [], first, 1);
    expect(pricedDue.rial).toBe(18_400_000);
    expect(pricedDue.units).toBe('۲۰ دلار آمریکا');
    expect(dueSoon([], [phone], [], first, 1)[0].units).toBeUndefined();
  });

  it("offers the payments nearest its price today first", () => {
    const gpt = inDollars();
    const near = entry(first - 20, 18_450_000); // 50,000 Rial off today's 18,400,000
    const farther = entry(first - 10, 18_200_000); // 200,000 off
    const newest = entry(first, 5_000_000);
    const rows = [near, farther, newest];
    // ۵ میلیون is not a payment of ۱۸٫۴: found by searching, never offered.
    expect(paymentSuggestions(installmentProgress(gpt, new Map(), rows, first, '', dollars))).toEqual([near, farther]);
    // With no price there is nothing to be near: the rows nearest the due day.
    expect(paymentSuggestions(installmentProgress(gpt, new Map(), rows, first))).toEqual([newest, farther, near]);
    // A Toman plan's exact amount still leads.
    const exact = entry(first - 25, 10_000_000);
    expect(paymentSuggestions(installmentProgress(plan(), new Map(), [...rows, exact], first))[0]).toBe(exact);
  });

  it('a new plan keeps its unit, and a unit with no amount is not a plan', () => {
    const now = tehranDayStart(first) + 10 * 3_600_000;
    const gpt = newInstallment('gpt', 'چت‌جی‌پی‌تی', 18_400_000, 12, 31, now, '', null, 'usd', 20)!;
    expect(gpt.unitId).toBe('usd');
    expect(gpt.unitAmount).toBe(20);
    expect(inUnit(gpt)).toBe(true);
    expect(newInstallment('x', 'x', 18_400_000, 12, 31, now, '', null, 'usd', 0)).toBeNull();
    // A Toman plan's row is what it always was: no unit fields at all.
    const phone = newInstallment('phone', 'گوشی', 10_000_000, 12, 31, now)!;
    expect(inUnit(phone)).toBe(false);
    expect('unitId' in phone).toBe(false);
  });

  it('offers what has a price, less what is valued in Toman and shares', () => {
    const rates = { usd: 92_000, gold18: 7_000_000, car: 1, toman: 1, fund_mofid_atieh: 30_000 };
    const units = installmentUnits(catalog([]), rates);
    expect(units.map((t) => t.id)).toEqual(['usd', 'gold18']);
    expect(installmentUnitChips(units, '').map((t) => t.id)).toEqual(['usd', 'gold18']);
    expect(installmentUnitSearch(units, 'dollar').map((t) => t.id)).toEqual(['usd']);
    expect(installmentUnitWordFa(resolveType('coin_emami', []))).toBe('سکه امامی');
    expect(installmentUnitWordFa(resolveType('gold18', []))).toBe('گرم');
  });

  it('reads a row from before units as a plan in Toman', () => {
    const old = plan();
    expect('unitId' in old).toBe(false);
    expect(inUnit(old)).toBe(false);
    expect(installmentPaymentRial(old, {})).toBe(old.targetRial);
  });
});

describe('a plan with interest (InstallmentsTest.kt)', () => {
  /*
   * The worked example, computed apart from the code — by summing every payment discounted to a month
   * before the first, and by amortizing month by month (Python, exact fractions):
   *
   *   ۱ میلیون تومان (10,000,000 Rial) a month, 12 payments, 24% a year
   *   r          = 24% ÷ 12 = 0.02 a month;  1.02^12 = 1.268241794562545…
   *   principal  = 10,000,000 × (1 − 1.02^−12) ÷ 0.02 = 10,000,000 × 10.5753412209… = 105,753,412.209… → 105,753,412
   *   interest   = 12 × 10,000,000 − 105,753,412.209… = 14,246,587.790…                                → 14,246,587
   *   month 1    : interest 105,753,412.209 × 0.02 = 2,115,068.244, principal 7,884,931.756, owed 97,868,480.453
   *   month 2    : interest   1,957,369.609, principal 8,042,630.391, owed 89,825,850.062
   *   month 3    : interest   1,796,517.001, principal 8,203,482.999, owed 81,622,367.064                → 81,622,367
   *   month 4    : interest   1,632,447.341, principal 8,367,552.659
   */
  const loanPlan = (rateBp = 2400) => ({ ...plan('loan', 10_000_000, 12), rateBp });
  const threePaid = (p: Goal) => installmentProgress(p, links(p, ['a', 10_000_000], ['b', 10_000_000], ['c', 10_000_000]), [], first, '');

  it('derives the loan from the payment, the rate and the count, as the example has it', () => {
    const p = loanPlan();
    const loan = installmentLoan(p, 12, 3)!;
    expect(rialOfPayments(10_000_000, loan.principal)).toBe(105_753_412);
    expect(rialOfPayments(10_000_000, loan.interest)).toBe(14_246_587);
    expect(rialOfPayments(10_000_000, loan.owed)).toBe(81_622_367);
    expect(rialOfPayments(10_000_000, installmentPrincipalShare(p, 12, 0)!)).toBe(7_884_931);
    expect(rialOfPayments(10_000_000, 1 - installmentPrincipalShare(p, 12, 0)!)).toBe(2_115_068);
    expect(rialOfPayments(10_000_000, installmentPrincipalShare(p, 12, 3)!)).toBe(8_367_552);
    expect(rialOfPayments(10_000_000, 1 - installmentPrincipalShare(p, 12, 3)!)).toBe(1_632_447);
    // Paid off, nothing is owed; the shares of all twelve are the principal.
    expect(installmentLoan(p, 12, 12)!.owed).toBe(0);
    const shares = Array.from({ length: 12 }, (_, i) => installmentPrincipalShare(p, 12, i)!).reduce((a, b) => a + b);
    expect(shares).toBeCloseTo(loan.principal, 9);
  });

  it('says what is owed, the interest and each payment\'s split', () => {
    const progress = threePaid(loanPlan());
    expect(installmentOwedFa(progress)).toBe('اصل بدهیِ مونده: ۸٫۱ میلیون تومان');
    expect(INSTALLMENT_OWED_NOTE).toContain('تقریبی');
    expect(installmentInterestFa(progress)).toBe('سود کل قسط‌ها با سالی ۲۴٪: ۱٫۴ میلیون تومان');
    expect(installmentSplitFa(progress, 3)).toBe('اصل ۸۳۶٫۷ هزار، سود ۱۶۳٫۲ هزار تومان');
    expect(installmentImpliedFa(10_000_000, 12, 2400)).toBe('یعنی وامی حدود ۱۰٫۵ میلیون تومان، با ۱٫۴ میلیون تومان سود.');
  });

  it('with no rate is exactly the plan it always was, and a bill never has one', () => {
    const old = plan('loan', 10_000_000, 12);
    expect('rateBp' in old).toBe(false);
    const progress = threePaid(old);
    // A rate changes nothing the plan already said: only the schedule's split reads it.
    expect({ ...threePaid(loanPlan()), plan: old }).toEqual(progress);
    expect(installmentLoan(old, 12, 3)).toBeNull();
    expect(installmentOwedFa(progress)).toBeNull();
    expect(installmentInterestFa(progress)).toBeNull();
    expect(installmentSplitFa(progress, 3)).toBeNull();
    const now = tehranDayStart(first) + 10 * 3_600_000;
    expect(newInstallment('rent', 'اجاره', 80_000_000, NO_END, 31, now, '', null, '', 0, 2400)!.rateBp).toBeUndefined();
    expect(installmentLoan({ ...bill(), rateBp: 2400 }, 1, 0)).toBeNull();
    expect(newInstallment('loan', 'وام', 10_000_000, 12, 31, now, '', null, '', 0, 2350)!.rateBp).toBe(2350);
    expect(newInstallment('loan', 'وام', 10_000_000, 12, 31, now, '', null, '', 0, MAX_RATE_BP + 1)).toBeNull();
    expect('rateBp' in newInstallment('loan', 'وام', 10_000_000, 12, 31, now)!).toBe(false);
  });

  it('reads a قرض‌الحسنه as no interest, every payment all principal', () => {
    const progress = threePaid(loanPlan(0));
    expect(annuityFactor(9, 0)).toBe(9);
    expect(installmentOwedFa(progress)).toBe('اصل بدهیِ مونده: ۹ میلیون تومان');
    expect(installmentInterestFa(progress)).toBe('قرض‌الحسنه‌ست، سودی روش نیست.');
    expect(installmentSplitFa(progress, 3)).toBeNull();
    expect(installmentImpliedFa(10_000_000, 12, 0)).toBe('قرض‌الحسنه: جمع قسط‌ها همون وامه، بدون سود.');
  });

  it('does the arithmetic in dollars and prices it as the payment is', () => {
    const gpt = { ...loanPlan(), unitId: 'usd', unitAmount: 20 };
    const progress = installmentProgress(gpt, links(gpt, ['a', 1], ['b', 1], ['c', 1]), [], first, '', { usd: 92_000 });
    // 20 × 8.1622367… = 163.24 dollars; 18,400,000 Rial × 8.1622367… = 150,185,155 Rial.
    expect(installmentOwedFa(progress)).toBe('اصل بدهیِ مونده: ۱۶۳٫۲۴ دلار آمریکا، حدود ۱۵ میلیون تومان');
    expect(installmentSplitFa(progress, 3)).toBe('اصل ۱۶٫۷۳، سود ۳٫۲۶ دلار آمریکا');
    // No rate for the unit: still said in dollars, and that there is no Toman.
    const unpriced = installmentProgress(gpt, links(gpt, ['a', 1], ['b', 1], ['c', 1]), [], first, '');
    expect(installmentOwedFa(unpriced)).toBe('اصل بدهیِ مونده: ۱۶۳٫۲۴ دلار آمریکا (نرخش رو نداریم)');
  });

  it('takes a yearly percent to two decimals, and nothing else', () => {
    expect(rateBpOf('۲۳')).toBe(2300);
    expect(rateBpOf('۲۳٫۵')).toBe(2350);
    expect(rateBpOf('23.75')).toBe(2375);
    expect(rateBpOf('0')).toBe(0);
    expect(rateBpOf('100')).toBe(10_000);
    expect(rateBpOf('23.755')).toBeNull();
    expect(rateBpOf('101')).toBeNull();
    expect(rateBpOf('')).toBeNull();
    expect(rateBpOf('abc')).toBeNull();
    expect(ratePercentFa(2350)).toBe('۲۳٫۵٪');
  });

  it('paying by hand fills in one payment at the one door\'s price, and leaves it blank with no rate', () => {
    const toman = installmentPayPrefill(installmentProgress(plan(), new Map(), [], first));
    expect(toman).toEqual({ rial: 10_000_000, categoryId: CAT_INSTALMENT, note: 'گوشی', lede: 'با ثبتش، پرداخت «گوشی» حساب می‌شه.', hint: null });

    const gpt = { ...plan(), unitId: 'usd', unitAmount: 20 };
    const priced = installmentPayPrefill(installmentProgress(gpt, new Map(), [], first, '', { usd: 92_000 }));
    expect(priced.rial).toBe(18_400_000);
    expect(priced.hint).toBe('۲۰ دلار آمریکا با نرخ امروز؛ اگه با نرخ دیگه‌ای دادی، عوضش کن.');
    // What the field is filled with saves back to that very Rial.
    expect(tomanFieldToRial(rialToField(priced.rial!))).toBe(18_400_000);

    // No rate: no figure at all — never zero, never the price on the day it was saved — and why.
    const unpriced = installmentPayPrefill(installmentProgress(gpt, new Map(), [], first));
    expect(unpriced.rial).toBeNull();
    expect(unpriced.hint).toBe('نرخ دلار آمریکا رو نداریم، برای همین مبلغ خالیه؛ هرچی دادی رو بنویس.');
  });

  it('a bill paid by hand is filed where its last payment was, never as a loan', () => {
    const rent = bill();
    const paid = entry(first, 80_000_000);
    const prefill = installmentPayPrefill(installmentProgress(rent, links(rent, [paid.txn.ref, 80_000_000]), [paid], first + 40));
    expect(prefill.categoryId).toBe('cat_shopping');
    expect(prefill.note).toBe('اجاره');
    expect(installmentPayPrefill(installmentProgress(rent, new Map(), [], first)).categoryId).toBeNull();
  });
});

describe('a plan edited in place (InstallmentsTest.kt)', () => {
  const editNow = tehranDayStart(first) + 10 * 3_600_000;
  const loan = (rateBp: number | null = 2400): Goal => ({ ...plan('loan', 10_000_000, 12), ...(rateBp != null ? { rateBp } : {}) });

  it('keeps its id, so every payment linked to it stays linked', () => {
    const p = { ...plan(), createdAt: 7 };
    const paid = entry(first, 10_000_000);
    const decisions: Decision[] = [{
      id: 'd1', ref: paid.txn.ref, kind: 'installment', value: encodeInstallmentLink({ planId: p.id, rial: 10_000_000 }),
      createdAt: 0, updatedAt: 0, deleted: false, memberId: '', familyRef: '',
    }];
    const edited = editedInstallment(p, 1, ' گوشی سامسونگ ', 12_000_000, 5, 31, editNow)!;
    expect(edited).toMatchObject({ id: p.id, nameFa: 'گوشی سامسونگ', targetRial: 12_000_000, createdAt: 7, updatedAt: editNow, shared: false });
    expect(installmentCount(edited)).toBe(5);
    const linked = installmentLinks(decisions, [edited]);
    expect([...linked.keys()]).toEqual([paid.txn.ref]);
    const progress = installmentProgress(edited, linked, [paid], first);
    expect(progress.payments).toEqual([paid]);
    expect(progress.links).toEqual(linked);
  });

  it('once a payment is linked the first due stays put, and with none it moves inside its own month', () => {
    const p = plan();
    expect(editedInstallment(p, 1, 'گوشی', 10_000_000, 3, 10, editNow)!.startsOn).toBe(first);
    expect(editedFirstDue(p, 1, 10)).toBe(first);
    const moved = editedInstallment(p, 0, 'گوشی', 10_000_000, 3, 10, editNow)!;
    expect(moved.startsOn).toBe(jalaliDay(1405, 6, 10));
    expect(moved.endsOn).toBe(jalaliDay(1405, 8, 10));
    expect(editedFirstDue({ ...p, startsOn: jalaliDay(1405, 7, 5) }, 0, 31)).toBe(jalaliDay(1405, 7, 30));
    expect(installmentLockedFa(false)).toBe('چون پرداخت بهش وصل کردی، اولین سررسید دیگه عوض نمی‌شه؛ پرداخت‌ها از همین تاریخ شمرده می‌شن.');
  });

  it('refuses a count below the payments linked, and says so', () => {
    const p = plan('phone', 10_000_000, 6);
    expect(editedInstallment(p, 3, 'گوشی', 10_000_000, 2, 31, editNow)).toBeNull();
    expect(installmentCount(editedInstallment(p, 3, 'گوشی', 10_000_000, 3, 31, editNow)!)).toBe(3);
    expect(installmentBelowLinkedFa(3)).toBe('۳ پرداخت بهش وصل کردی؛ کمتر از ۳ قسط نمی‌شه.');
    expect(editedInstallment(p, 0, ' ', 10_000_000, 3, 31, editNow)).toBeNull();
    expect(editedInstallment(p, 0, 'گوشی', 0, 3, 31, editNow)).toBeNull();
    expect(editedInstallment(p, 0, 'گوشی', 10_000_000, MAX_INSTALLMENTS + 1, 31, editNow)).toBeNull();
    const asBill = editedInstallment(loan(), 3, 'وام', 10_000_000, NO_END, 31, editNow, '', '', 0, 2400)!;
    expect(isBill(asBill)).toBe(true);
    expect(asBill.rateBp).toBeUndefined();
    const back = editedInstallment(asBill, 3, 'وام', 10_000_000, 12, 31, editNow, '', '', 0, 2400)!;
    expect(installmentCount(back)).toBe(12);
    expect(back.rateBp).toBe(2400);
    expect(back.startsOn).toBe(first);
  });

  it("re-prices on a change of unit or rate, its links counted the edited plan's way", () => {
    const p = loan(null);
    const three = links(p, ['a', 10_000_000], ['b', 10_000_000], ['c', 10_000_000]);
    const inUsd = editedInstallment(p, 3, 'وام', 18_000_000, 12, 31, editNow, '', 'usd', 20, 2400)!;
    const priced = installmentProgress(inUsd, three, [], first, '', dollars);
    expect(priced.paymentRial).toBe(18_400_000);
    expect(priced.paidCount).toBe(3);
    expect(installmentOwedFa(priced)).toBe('اصل بدهیِ مونده: ۱۶۳٫۲۴ دلار آمریکا، حدود ۱۵ میلیون تومان');
    const inToman = editedInstallment(inUsd, 3, 'وام', 10_000_000, 12, 31, editNow, '', '', 0, 2400)!;
    expect(inUnit(inToman)).toBe(false);
    expect(inToman.unitAmount).toBeUndefined();
    const back = installmentProgress(inToman, three, [], first, '', dollars);
    expect(back.paymentRial).toBe(10_000_000);
    expect(back.paidCount).toBe(3);
    expect(installmentOwedFa(back)).toBe('اصل بدهیِ مونده: ۸٫۱ میلیون تومان');
    const plain = editedInstallment(inToman, 3, 'وام', 10_000_000, 12, 31, editNow)!;
    expect(installmentOwedFa(installmentProgress(plain, three, [], first))).toBeNull();
  });

  it('says under the amount what an edit does to the whole and to what is behind', () => {
    const rent = bill();
    const day = jalaliMonthsAfter(first, 2) + 1;
    const before = installmentProgress(rent, links(rent, ['a', 80_000_000], ['b', 80_000_000], ['c', 80_000_000]), [], day);
    expect(before.behind).toBe(false);
    const raised = editedInstallment(rent, 3, 'اجاره', 90_000_000, NO_END, 31, editNow)!;
    const after = installmentProgress(raised, before.links, before.payments, day);
    expect(installmentEditFa(before, after)).toBe('با این تغییر، ۳ میلیون تومان از سررسیدهای گذشته پرداخت‌نشده حساب می‌شه.');
    expect(installmentEditFa(before, before)).toBeNull();
    expect(installmentEditFa(after, before)).toBe('با این تغییر، از سررسیدهای گذشته چیزی پرداخت‌نشده نمی‌مونه.');

    const phone = plan();
    const one = installmentProgress(phone, links(phone, ['a', 10_000_000]), [], first);
    const longer = installmentProgress(editedInstallment(phone, 1, 'گوشی', 10_000_000, 5, 31, editNow)!, one.links, one.payments, first);
    expect(installmentEditFa(one, longer)).toBe('با این تغییر، جمع کل قسط‌ها می‌شه ۵ میلیون تومان.');

    const second = jalaliMonthsAfter(first, 1);
    const two = installmentProgress(phone, links(phone, ['a', 10_000_000], ['b', 10_000_000]), [], second + 1);
    const dearer = installmentProgress(editedInstallment(phone, 2, 'گوشی', 12_000_000, 3, 31, editNow)!, two.links, two.payments, second + 1);
    expect(installmentEditFa(two, dearer))
      .toBe('با این تغییر، جمع کل قسط‌ها می‌شه ۳٫۶ میلیون تومان و ۴۰۰ هزار تومان از سررسیدهای گذشته پرداخت‌نشده حساب می‌شه.');

    const half = installmentProgress(phone, links(phone, ['a', 5_000_000], ['b', 5_000_000], ['c', 5_000_000]), [], first);
    const cheap = installmentProgress(editedInstallment(phone, 3, 'گوشی', 5_000_000, 3, 31, editNow)!, half.links, half.payments, first);
    expect(installmentEditFa(half, cheap)).toBe('با این تغییر، همه‌ی قسط‌ها پرداخت‌شده حساب می‌شه.');

    const gpt = inDollars();
    const usd = installmentProgress(gpt, new Map(), [], first, '', dollars);
    const more = installmentProgress(editedInstallment(gpt, 0, 'چت‌جی‌پی‌تی', 23_000_000, 3, 31, editNow, '', 'usd', 25)!, new Map(), [], first, '', dollars);
    expect(installmentEditFa(usd, more)).toBe('با این تغییر، جمع کل قسط‌ها می‌شه ۷۵ دلار آمریکا.');
  });
});

describe('a bill that is not monthly', () => {
  /** Car insurance and a building charge: the same 31st of شهریور, a year and a season apart. */
  const insurance = (): Goal => ({ ...bill('insurance', 120_000_000), nameFa: 'بیمه ماشین', period: GoalPeriod.YEAR });
  const charge = (): Goal => ({ ...bill('charge', 30_000_000), nameFa: 'شارژ ساختمان', period: GoalPeriod.QUARTER });

  it('falls due by its own cycle, and in no month between', () => {
    expect(installmentDueOn(insurance(), 1)).toBe(jalaliDay(1406, 6, 31));
    // آذر has no 31st, and خرداد does: each step is from the first due, not from the one before.
    expect(installmentDueOn(charge(), 1)).toBe(jalaliDay(1405, 9, 30));
    expect(installmentDueOn(charge(), 3)).toBe(jalaliDay(1406, 3, 31));

    expect(installmentIndexIn(insurance(), jalaliDay(1405, 6, 1))).toBe(0);
    expect(installmentIndexIn(insurance(), jalaliDay(1405, 5, 31))).toBeNull();
    for (let month = 7; month <= 12; month++) expect(installmentIndexIn(insurance(), jalaliDay(1405, month, 1))).toBeNull();
    expect(installmentIndexIn(insurance(), jalaliDay(1406, 6, 1))).toBe(1);
    expect(installmentIndexIn(charge(), jalaliDay(1405, 9, 1))).toBe(1);
    expect(installmentIndexIn(charge(), jalaliDay(1405, 10, 1))).toBeNull();

    // An installment is monthly whatever its column says, and so is a period this build does not know.
    expect(cycleOf({ ...plan(), period: GoalPeriod.YEAR })).toBe('MONTH');
    expect(cycleOf({ ...bill(), period: 'jdecade' as Goal['period'] })).toBe('MONTH');
  });

  it('is behind by one payment a year, and says only its next date', () => {
    const car = insurance();
    const at = (paid: number, today: number) => installmentProgress(car, paid ? links(car, ['a', paid]) : new Map(), [], today);
    expect(installmentNoteFa(at(0, first - 40), first - 40)).toEqual(['اولین سررسید: ۳۱ شهریور ۱۴۰۵', false]);
    expect(installmentNoteFa(at(0, first), first)).toEqual(['سررسیدش امروزه.', false]);
    expect(installmentNoteFa(at(120_000_000, first + 90), first + 90)).toEqual(['سررسید بعدی: ۳۱ شهریور ۱۴۰۶', false]);
    // Five months late is one payment late, not five.
    const late = at(0, first + 150);
    expect([late.overdueCount, late.overdueRial]).toEqual([1, 120_000_000]);
    expect(installmentNoteFa(late, first + 150)).toEqual(['۱۲ میلیون تومان از سررسیدهای گذشته هنوز پرداخت نشده.', true]);

    expect(installmentLineFa(at(120_000_000, first + 1))).toBe('سالی ۱۲ میلیون تومان • سررسید ۳۱ شهریور ۱۴۰۶');
    expect(installmentMonthlyFa(installmentProgress(charge(), new Map(), [], first))).toBe('هر سه ماه ۳ میلیون تومان');
    expect(billDatesFa(first, 'YEAR')).toBe('اولین سررسید ۳۱ شهریور ۱۴۰۵، بعد هر سال همین روز تا وقتی پاکش کنی.');
    // Next year's reminder comes next year, the day before.
    const news = installmentNews([at(120_000_000, first + 1)], 1, {}, tehranDayStart(jalaliDay(1406, 6, 30)) + 10 * 3_600_000);
    expect(news.due.map(([, day]) => day)).toEqual([jalaliDay(1406, 6, 31)]);
  });

  it("is passed over by a month's sums and calendar when it does not fall due in it", () => {
    const all = [bill(), insurance(), charge()].map((p) => installmentProgress(p, new Map(), [], first));
    expect(billsLeftThisMonth(all, first)).toBe(230_000_000);
    const mehr = jalaliDay(1405, 7, 1);
    expect(billsLeftThisMonth(all, mehr)).toBe(80_000_000);
    expect(monthLeft(0, 0, all, [], mehr).duesRial).toBe(80_000_000);
    expect(monthLeft(0, 0, all, [], jalaliDay(1405, 9, 1)).duesRial).toBe(110_000_000);
    const titles = (year: number, month: number) => duesMonth(reportMonthOf(jalaliDay(year, month, 1)), all, [], first, 14).dues.map((d) => d.title);
    expect(titles(1405, 6)).toEqual(['اجاره', 'بیمه ماشین', 'شارژ ساختمان']);
    expect(titles(1405, 7)).toEqual(['اجاره']);
    expect(titles(1405, 9)).toEqual(['اجاره', 'شارژ ساختمان']);
    expect(titles(1406, 6)).toEqual(['اجاره', 'بیمه ماشین', 'شارژ ساختمان']);
  });

  it("keeps its cycle on the row, held by its links, and an installment never has one", () => {
    const now = tehranDayStart(first);
    const due = jalaliDay(1405, 12, 10);
    const made = (count: number, cycle: BillCycle) => newInstallment('x', 'بیمه', 120_000_000, count, 10, now, '', due, '', 0, null, cycle)!;
    expect(made(NO_END, 'YEAR')).toMatchObject({ period: GoalPeriod.YEAR, startsOn: due });
    expect(made(6, 'YEAR').period).toBe(GoalPeriod.MONTH);

    // Nothing linked: both the cycle and the date she typed move. One linked: five months of rent
    // paid would read as five years.
    const edited = (linked: number) => editedInstallment(bill(), linked, 'بیمه', 120_000_000, NO_END, 10, now, '', '', 0, null, 'YEAR', due)!;
    expect(edited(0)).toMatchObject({ period: GoalPeriod.YEAR, startsOn: due });
    expect(edited(1)).toMatchObject({ period: GoalPeriod.MONTH, startsOn: first });
    expect(installmentLockedFa(true)).toContain('فاصله‌ی سررسیدها');
    // An edit that says nothing of the cycle keeps it.
    expect(cycleOf(editedInstallment(insurance(), 0, 'بیمه', 1_000_000, NO_END, 31, now)!)).toBe('YEAR');
  });
});
