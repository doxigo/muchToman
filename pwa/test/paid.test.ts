/**
 * PaidTest, with its literal expectations: the gain since she bought, and everything that must not
 * notice it.
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { applyRestore, browserPayload, openBackup, sealBackup } from '../src/backup';
import { assetShareItems, computeTotals, configureWealth, effectiveRates, setHolding, setPaid, snapshotHistory } from '../src/data';
import { faUsd, ltrFigure, spokenFa } from '../src/format';
import { jalaliDay } from '../src/jalali';
import type { Holding } from '../src/model';
import {
  boughtOnProblemFa, paidBasisToman, paidForOnSave, paidGain, paidGainFa, paidProblemFa, paidUsdFa,
} from '../src/paid';
import { pref, setPref } from '../src/state';

const H = (typeId: string, amount: number, extra: Partial<Holding> = {}): Holding =>
  ({ typeId, amount, excluded: false, wallet: null, label: '', id: '', ...extra });
// Ten grams bought for 100 million Toman on day 100, when a dollar was 50,000 Toman.
const gold = H('gold18', 10, { id: 'g', paidRial: 1_000_000_000, boughtOn: 100, paidFor: 10 });
const rates = { 100: 50_000 };

describe('the gain since she bought', () => {
  it('up in toman, down in dollars — inflation does not pass for growth', () => {
    // Worth 112.5 million today; the dollar went from 50,000 to 75,000 Toman.
    const g = paidGain(gold, 11_250_000, rates, 75_000)!;
    expect(g.toman).toBeCloseTo(12_500_000, 6);
    expect(g.percent).toBeCloseTo(12.5, 9);
    // $2,000 then, $1,500 now.
    expect(g.usd!).toBeCloseTo(-500, 6);
    expect(g.usdPercent!).toBeCloseTo(-25, 9);
    expect(paidGainFa(g.toman, g.percent)).toBe('۱۲٫۵۰ میلیون تومان سود، ۱۲٫۵٪');
    expect(paidUsdFa(g.usd!, g.usdPercent!)).toBe(`به دلار: ${faUsd(500)} ضرر، ۲۵٪`);
  });

  it('percent truncates and the word carries the sign', () => {
    expect(paidGainFa(-20_000_000, -18.39)).toBe('۲۰ میلیون تومان ضرر، ۱۸٫۳٪');
    expect(paidGainFa(0.4, 0)).toBe('سر به سر');
  });

  it('a gain too small for its one place is under a tenth, never a bare zero', () => {
    expect(paidGainFa(5_000, 0.04)).toBe(`۵ هزار تومان سود، ${ltrFigure('<۰٫۱٪')}`);
    expect(paidUsdFa(-3, -0.09)).toBe(`به دلار: ${faUsd(3)} ضرر، ${ltrFigure('<۰٫۱٪')}`);
    expect(spokenFa(paidGainFa(5_000, 0.04))).toBe('۵ هزار تومان سود، کمتر از ۰٫۱ درصد');
  });

  it('nothing honest to say is no line at all', () => {
    expect(paidGain(gold, null, rates, 75_000)).toBeNull(); // no price today
    expect(paidGain({ ...gold, paidRial: null }, 11_250_000, rates, 75_000)).toBeNull();
    expect(paidGain({ ...gold, amount: 0 }, 11_250_000, rates, 75_000)).toBeNull(); // all of it lent out
  });

  it("no dollar for the day she bought is no dollar line, never a neighbour's", () => {
    const g = paidGain({ ...gold, boughtOn: 101 }, 11_250_000, { 100: 50_000, 102: 50_000 }, 75_000)!;
    expect(g.toman).toBeCloseTo(12_500_000, 6);
    expect(g.usd).toBeNull();
    expect(paidGain({ ...gold, boughtOn: null }, 11_250_000, rates, 75_000)!.usd).toBeNull();
    expect(paidGain(gold, 11_250_000, rates, null)!.usd).toBeNull();
  });

  it('an amount that moved since is costed at the same average', () => {
    // Three grams lent: the seven left cost 70 million, and gained the same 12.5%.
    const g = paidGain({ ...gold, amount: 7 }, 11_250_000, rates, 75_000)!;
    expect(g.toman).toBeCloseTo(7 * 11_250_000 - 70_000_000, 6);
    expect(g.percent).toBeCloseTo(12.5, 9);
    // With nothing recorded about what it covered, the figure covers what is there.
    expect(paidBasisToman({ ...gold, amount: 7, paidFor: null })).toBeCloseTo(100_000_000, 6);
  });

  it('what the sheet writes as covered', () => {
    expect(paidForOnSave(1, true, 15, gold, false)).toBe(15);
    expect(paidForOnSave(1, false, 15, gold, false)).toBe(10);
    expect(paidForOnSave(1, false, 15, H('usd', 4, { paidRial: 1 }), false)).toBe(4);
    expect(paidForOnSave(1, true, 1_500_000_000, undefined, true)).toBeNull();
    expect(paidForOnSave(null, true, 15, gold, false)).toBeNull();
  });

  it('a car bought for less than it is worth now gains the difference', () => {
    const g = paidGain(H('car', 1_500_000_000, { paidRial: 12_000_000_000 }), effectiveRates(null, {}).car, {}, null)!;
    expect(g.toman).toBeCloseTo(300_000_000, 6);
    expect(g.percent).toBeCloseTo(25, 9);
  });

  it('the fields refuse what cannot be saved, and blank is an answer', () => {
    expect(paidProblemFa('')).toBeNull();
    expect(boughtOnProblemFa('', 20_000)).toBeNull();
    expect(paidProblemFa('0')).toBe('این مبلغ درست نیست؛ درستش کن یا خالیش بذار.');
    expect(boughtOnProblemFa('140305', 20_000)).toBe('تاریخ رو هشت‌رقمی بنویس، مثل ۱۴۰۳/۰۵/۲۰.');
    const day = jalaliDay(1403, 5, 20);
    expect(boughtOnProblemFa('14030520', day)).toBeNull();
    expect(boughtOnProblemFa('14030520', day - 1)).toBe('این روز هنوز نرسیده.');
  });
});

describe('what must not notice it', () => {
  it('a store saved before purchase prices reads as none', () => {
    const old = JSON.parse('[{"typeId":"gold18","amount":2.5,"excluded":false,"wallet":null,"label":"النگو","id":"a"}]') as Holding[];
    expect(paidGain(old[0], 11_250_000, rates, 75_000)).toBeNull();
    expect(paidForOnSave(null, false, 2.5, old[0], false)).toBeNull();
  });

  it('the total, the history and the family share are the same with it or without', () => {
    const plain = [{ ...gold, paidRial: undefined, boughtOn: undefined, paidFor: undefined }, H('usd', 100)];
    const paid = [gold, H('usd', 100, { paidRial: 1, boughtOn: 5, paidFor: 1 })];
    const prices = { gold18: 11_250_000, usd: 75_000 };
    expect(computeTotals(paid, prices)).toEqual(computeTotals(plain, prices));
    expect(snapshotHistory({}, paid, prices, 1, 1)).toEqual(snapshotHistory({}, plain, prices, 1, 1));
    expect(assetShareItems(paid, prices, [], [], [], [], [])).toEqual(assetShareItems(plain, prices, [], [], [], [], []));
  });

  it('saving the amount keeps the figure, and setPaid writes only what changed', () => {
    configureWealth({ bankToman: () => null });
    setPref('holdings', [gold]);
    setHolding('g', 'gold18', 12);
    expect(pref('holdings')[0]).toMatchObject({ amount: 12, paidRial: 1_000_000_000, boughtOn: 100, paidFor: 10 });
    setPaid('g', null, 100, null);
    expect(pref('holdings')[0]).toMatchObject({ amount: 12, paidRial: null, boughtOn: 100, paidFor: null });
  });

  it('the backup carries what she paid, and a restore puts it back', async () => {
    const held = [gold, H('usd', 5, { id: 'u' })];
    setPref('holdings', held);
    const sealed = await sealBackup(await browserPayload(), 'قند و نبات', 1, 0, 1000);
    setPref('holdings', []);
    await applyRestore((await openBackup(sealed, 'قند و نبات')).payload);
    expect(pref('holdings')).toEqual(held);
  });
});
