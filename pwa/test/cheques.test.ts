/** ChequesTest.kt, literally: the warning in words, the reminder's once-per-date, and the date as she types it. */
import { describe, expect, it } from 'vitest';
import {
  chequeBankFa, chequeDateDigits, chequeLineFa, chequeNews, chequeReminderBody, chequeTitleFa, chequeReminderTitle, chequeWarningFa, chequeWhenFa, dueSoon, newCheque,
  openCheques, parseChequeDate, pressingCheque,
} from '../src/cheques';
import type { ChequeAccount } from '../src/cheques';
import { GoalKind } from '../src/goals';
import { jalaliDay, tehranDayStart } from '../src/jalali';
import type { Goal } from '../src/model';
import { buildStory } from '../src/reports';

const due = jalaliDay(1405, 9, 15);

const cheque = (id = 'rent', rial = 500_000_000, day = due, name = 'اجاره', at = 0): Goal =>
  newCheque(id, name, rial, day, 'MELLAT', at)!;

/** ۳۰ میلیون تومان, stated by the bank. */
const mellat: ChequeAccount = { bank: 'MELLAT', balanceRial: 300_000_000, anchored: true };

describe('cheques', () => {
  it('a short account says how much it holds and how much is missing', () => {
    const c = cheque();
    expect(chequeWarningFa(c, [c], [mellat], due - 1, 1)).toBe('تو حساب بانک ملت ۳۰ میلیون تومان هست؛ ۲۰٬۰۰۰٬۰۰۰ تومان کمه.');
    // Further off than her window: nothing yet. Covered: nothing at all.
    expect(chequeWarningFa(c, [c], [mellat], due - 2, 1)).toBeNull();
    expect(chequeWarningFa(c, [c], [{ ...mellat, balanceRial: 500_000_000 }], due, 1)).toBeNull();
  });

  it('an unknown balance is said as unknown, never as nothing in the account', () => {
    const c = cheque();
    const unknown = 'موجودی حساب بانک ملت رو نمی‌دونیم؛ مطمئن شو ۵۰٬۰۰۰٬۰۰۰ تومان توش هست.';
    expect(chequeWarningFa(c, [c], [], due, 1)).toBe(unknown);
    // A running sum of the messages read is not a balance.
    expect(chequeWarningFa(c, [c], [{ ...mellat, anchored: false }], due, 1)).toBe(unknown);
  });

  it('on the day and past it the warning stands, reminders off or not', () => {
    const c = cheque();
    expect(chequeWhenFa(due, due)).toBe('امروز');
    expect(chequeWhenFa(due, due - 3)).toBe('۳ روز مونده');
    // The day before, the word home and the reminder already use — not «۱ روز مونده».
    expect(chequeWhenFa(due, due - 1)).toBe('فردا');
    expect(chequeWhenFa(due, due + 1)).toBe('۱ روز گذشته');
    expect(chequeWhenFa(due, due + 2)).toBe('۲ روز گذشته');
    const short = 'تو حساب بانک ملت ۳۰ میلیون تومان هست؛ ۲۰٬۰۰۰٬۰۰۰ تومان کمه.';
    expect(chequeWarningFa(c, [c], [mellat], due, -1)).toBe(short);
    expect(chequeWarningFa(c, [c], [mellat], due + 2, 1)).toBe(short);
  });

  it('cheques on one account are covered together, the earlier one first', () => {
    const first = cheque('a', 200_000_000, due, 'اجاره', 1);
    const second = cheque('b', 200_000_000, due, 'اجاره', 2);
    const open = openCheques([second, first]);
    expect(open).toEqual([first, second]);
    expect(chequeWarningFa(first, open, [mellat], due, 1)).toBeNull();
    expect(chequeWarningFa(second, open, [mellat], due, 1))
      .toBe('تو حساب بانک ملت ۳۰ میلیون تومان هست؛ با چک‌های زودتر همین حساب، ۱۰٬۰۰۰٬۰۰۰ تومان کمه.');
    // Home leads with the one that cannot be covered.
    expect(pressingCheque(open, [mellat], due, 1)).toEqual(second);
  });

  it('home\'s attention card is the cheque, warning and all', () => {
    const c = cheque();
    const story = buildStory([], 0, due - 1, { cheques: [c], accounts: [mellat] });
    expect(story.attentionCheque).toEqual(c);
    expect(story.attention?.text).toBe('سررسید چک «اجاره» فرداست. تو حساب بانک ملت ۳۰ میلیون تومان هست؛ ۲۰٬۰۰۰٬۰۰۰ تومان کمه.');
    expect(buildStory([], 0, due - 3, { cheques: [c], accounts: [mellat] }).attentionCheque).toBeNull();
  });

  it('a passed cheque leaves the list, and other shapes were never on it', () => {
    const passed = { ...cheque('p'), endsOn: due };
    const plan = { ...cheque('i'), kind: GoalKind.INSTALLMENT };
    const gone = { ...cheque('d'), deleted: true };
    expect(openCheques([passed, plan, gone, cheque()])).toEqual([cheque()]);
    expect(newCheque('x', '', 0, due, 'MELLAT', 0)).toBeNull();
    expect(newCheque('x', '', 10, due, '', 0)).toBeNull();
  });

  it('a reminder comes once per date, inside her days and waking hours', () => {
    const c = cheque();
    const at = (day: number, hour: number) => tehranDayStart(day) + hour * 3_600_000;
    const news = chequeNews([c], 1, {}, at(due - 1, 10));
    expect(news).toEqual({ due: [c], marks: { [c.id]: due } });
    expect(chequeNews([c], 1, news.marks, at(due, 10)).due).toEqual([]);
    expect(chequeNews([c], 1, {}, at(due - 1, 3)).due).toEqual([]);
    expect(chequeNews([c], -1, {}, at(due, 10)).due).toEqual([]);
    expect(chequeReminderTitle(c, due - 1)).toBe('سررسید چک «اجاره» فرداست');
    expect(chequeReminderTitle(cheque('x', 1, due, ' '), due)).toBe('سررسید چک بانک ملت امروزه');
    expect(chequeReminderBody(c, [c], [{ ...mellat, balanceRial: 900_000_000 }], due, 1)).toBe('۵۰ میلیون تومان از بانک ملت • ۱۵ آذر ۱۴۰۵');
  });

  it('the date is typed as printed and refused when it is not one', () => {
    expect(parseChequeDate('۱۴۰۵۰۹۱۵')).toBe(due);
    expect(parseChequeDate('1405/09/15')).toBe(due);
    expect(chequeDateDigits(due)).toBe('14050915');
    expect(parseChequeDate('14050731')).toBeNull(); // مهر has thirty days
    expect(parseChequeDate('1405091')).toBeNull();
    expect(parseChequeDate('14051315')).toBeNull();
  });
});

describe("home's due list (ChequesTest.kt)", () => {
  it("is the soonest first, with the cheque card's own warning", () => {
    const soon = cheque('soon', 10_000_000, due - 1, 'قسط ماشین');
    const later = cheque('later', 500_000_000, due + 5);
    const tooFar = cheque('far', 500_000_000, due + 40);
    const cheques = [later, tooFar, soon];
    const list = dueSoon(cheques, [], [mellat], due - 2, 3);
    expect(list.map((d) => d.day)).toEqual([soon.startsOn, later.startsOn]);
    expect(list[0].bank).toBe('MELLAT');
    expect(list[0].warning).toBeNull();
    expect(list[1].warning).toBeNull();
    const warned = dueSoon(cheques, [], [mellat], due - 2, 10)[1].warning;
    expect(warned).toBe(chequeWarningFa(later, cheques, [mellat], due - 2, 10));
    expect(warned).not.toBeNull();
  });
});

describe('a received cheque', () => {
  /** ۴۰ میلیون تومان from علی, on the same day as [cheque]'s. */
  const given = (name = 'علی', bank = 'MELLAT'): Goal => newCheque('given', name, 400_000_000, due, bank, 0, '', true)!;

  it('says so in words, and needs no bank', () => {
    expect(chequeTitleFa(given())).toBe('چک دریافتی «علی»');
    expect(chequeTitleFa(given(' '))).toBe('چک دریافتی');
    expect(chequeReminderTitle(given(), due - 1)).toBe('سررسید چک دریافتی «علی» فرداست');
    expect(chequeLineFa(given())).toBe('۴۰ میلیون تومان به بانک ملت');
    const unsaid = given('علی', '');
    expect(unsaid.categoryId).toBeNull();
    expect(chequeLineFa(unsaid)).toBe('۴۰ میلیون تومان');
    expect(chequeBankFa(unsaid.categoryId, true)).toBeNull();
    // One she writes still has to name its account.
    expect(newCheque('x', 'اجاره', 1_000, due, '', 0)).toBeNull();
  });

  it('warns of no balance and never counts against one', () => {
    const hers = cheque('rent', 300_000_000);
    const open = [given(), hers];
    expect(chequeWarningFa(given(), open, [], due, 1)).toBeNull();
    // The account holds hers exactly; ۴۰ million coming in is not ۴۰ million more to cover.
    expect(chequeWarningFa(hers, open, [mellat], due, 1)).toBeNull();
    // On home and in the reminder it stands with the rest, its own words on it.
    const soon = dueSoon([hers, given('علی', '')], [], [mellat], due, 1);
    expect(soon.map((d) => d.title)).toEqual(['اجاره', 'چک دریافتی «علی»']);
    // Blank, not null: a cheque with no bank said, never a plan.
    expect(soon.map((d) => d.bank)).toEqual(['MELLAT', '']);
    expect(chequeNews([given()], 1, {}, tehranDayStart(due - 1) + 10 * 3_600_000).due.map((c) => c.id)).toEqual(['given']);
  });

  it('is never in what she owes', () => {
    const goals = [given(), cheque()];
    expect(openCheques(goals).map((c) => c.id)).toEqual(['rent']);
    expect(openCheques(goals, GoalKind.CHEQUE_IN).map((c) => c.id)).toEqual(['given']);
    expect(openCheques([{ ...given(), endsOn: due }], GoalKind.CHEQUE_IN)).toEqual([]);
  });
});
