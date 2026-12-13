import { describe, expect, it } from 'vitest';
import {
  adjustOutcomeFa, adjustedField, amountExampleFa, faChange, faCompact, faHeld, faNumber, faOrdinal,
  faRate, faScaledSigned, faShare, faSignedCompact, faSignedParts, faUsd, faWords, faWordsToman, fieldNumber,
  groupDigits, ledgerAmountParts, ltrFigure, moneyUnit, parseAmount, readFullAmountsFrom, readShowRialFrom, spokenFa, tomanOfShown,
} from '../src/format';
import { rialToField, tomanFieldToRial } from '../src/installments';

/** The phone's own FormatTest expectations, verbatim where they are literal. */
describe('format', () => {
  it('previews the ledger in either unit without changing the saved format', () => {
    expect(amountExampleFa(false)).toBe('۱۴۵٫۸ هزار تومان');
    expect(amountExampleFa(true)).toBe('۱۴۵٬۸۰۰ تومان');
    expect(ledgerAmountParts(-1_458_009, false)).toEqual([ltrFigure('−۱۴۵٫۸'), 'هزار']);

    readFullAmountsFrom(() => true);
    try {
      expect(ledgerAmountParts(-1_458_009, false)).toEqual([ltrFigure('−۱۴۵٬۸۰۰'), 'تومان']);
      expect(faCompact(145_800.9, 2, true)).toBe('۱۴۵٬۸۰۰');
      expect(faRate(180_000_000)).toBe('۱۸۰٬۰۰۰٬۰۰۰');

      readShowRialFrom(() => true);
      expect(amountExampleFa(false)).toBe('۱٫۴ میلیون ریال');
      expect(amountExampleFa(true)).toBe('۱٬۴۵۸٬۰۰۰ ریال');
      expect(ledgerAmountParts(1_458_009, true)).toEqual([ltrFigure('+۱٬۴۵۸٬۰۰۹'), 'ریال']);
      expect(faUsd(1_458_000)).toBe(ltrFigure('$۱٬۴۵۸٬۰۰۰'));
      readFullAmountsFrom(() => false);
      expect(ledgerAmountParts(1_458_009, true)).toEqual([ltrFigure('+۱٫۴'), 'میلیون']);
    } finally {
      readShowRialFrom(() => false);
      readFullAmountsFrom(() => false);
    }
  });

  it('shows all digits without changing the amount or rounding up', () => {
    readFullAmountsFrom(() => true);
    try {
      expect(faCompact(1234567.9)).toBe('۱٬۲۳۴٬۵۶۷');
      readShowRialFrom(() => true);
      expect(faCompact(1234567.9)).toBe('۱۲٬۳۴۵٬۶۷۹');
    } finally {
      readShowRialFrom(() => false);
      readFullAmountsFrom(() => false);
    }
  });

  it('truncates, never rounds', () => {
    expect(faNumber(999.9)).toBe('۹۹۹');
    expect(faNumber(118500)).toBe('۱۱۸٬۵۰۰');
    expect(faCompact(11_000_000)).toBe('۱۱ میلیون');
    expect(faCompact(2_950_000_000)).toBe('۲٫۹ میلیارد');
    expect(faCompact(10_899_999)).toBe('۱۰٫۸ میلیون');
    expect(faCompact(1_150_000, 2, true)).toBe('۱٫۱۵ میلیون');
    expect(faCompact(9_643_999_999, 2)).toBe('۹٫۶۴ میلیارد');
    expect(faCompact(3_000_000_000, 2)).toBe('۳ میلیارد');
    expect(faCompact(559_500_000, 2, true)).toBe('۵۵۹٫۵۰ میلیون');
    expect(faCompact(9_700_000_000, 2, true)).toBe('۹٫۷۰ میلیارد');
    expect(faCompact(9_500_000, 2, true)).toBe('۹٫۵۰ میلیون');
    expect(faCompact(180_000_000, 2, true)).toBe('۱۸۰ میلیون');
    expect(faCompact(999)).toBe('۹۹۹');
    expect(faHeld(10709.13, 2)).toBe('۱۰٬۷۰۹٫۱۳');
    expect(faHeld(12.123456, 6)).toBe('۱۲٫۱۲۳۴');
    expect(faHeld(10709.135681, 6)).toBe('۱۰٬۷۰۹٫۱۳');
    expect(faHeld(0.000425, 6)).toBe('۰٫۰۰۰۴۲۵');
    expect(faHeld(0.1234567, 6)).toBe('۰٫۱۲۳۴۵۶');
    expect(faHeld(1.99999995, 6)).toBe('۱٫۹۹۹۹');
  });

  it('spells amounts out', () => {
    expect(faWords(10_800_000)).toBe('ده میلیون و هشتصد هزار');
    expect(faWords(0)).toBe('صفر'); expect(faWords(21)).toBe('بیست و یک');
    expect(faWords(1_000)).toBe('هزار'); expect(faWords(1_000_000)).toBe('یک میلیون');
    expect(faWords(999)).toBe('نهصد و نود و نه');
    expect(faWordsToman(3_054_100_221)).toBe('سه میلیارد و پنجاه و چهار میلیون و صد هزار و دویست و بیست و یک تومان');
    // Truncated like the digits above it, never rounded up.
    expect(faWordsToman(999_999.6)).toBe(`${faWords(999_999)} تومان`);
    expect(faWordsToman(12_345 / 10)).toBe(`${faWords(1_234)} تومان`);
    expect(faWordsToman(2.9999999999)).toBe(`${faWords(3)} تومان`);
  });

  it('which one of a run is said the way it is out loud', () => {
    expect([1, 2, 3, 4, 13, 21, 23, 30, 100, 120].map(faOrdinal))
      .toEqual(['اول', 'دوم', 'سوم', 'چهارم', 'سیزدهم', 'بیست و یکم', 'بیست و سوم', 'سی‌ام', 'صدم', 'صد و بیستم']);
  });

  it('reads what a Persian keyboard types, and nothing else', () => {
    expect(parseAmount('۱۲٬۳۴۵')).toBe(12345); expect(parseAmount('١٢.٥')).toBe(12.5);
    expect(parseAmount('12abc')).toBeNull(); expect(parseAmount('')).toBeNull();
    expect(groupDigits('85000000')).toBe('۸۵٬۰۰۰٬۰۰۰'); expect(groupDigits('1234.5')).toBe('۱٬۲۳۴٫۵');
  });

  it('seeds an edit field with every digit, so saving it back changes nothing', () => {
    expect(fieldNumber(1.43)).toBe('1.43');
    expect(fieldNumber(0.1234567)).toBe('0.1234567');
    expect(fieldNumber(180_000_000)).toBe('180000000');
    expect(fieldNumber(1e-7)).toBe('0.0000001');
    expect(fieldNumber(0)).toBe('0');
    for (const v of [1.43, 0.4, 0.1234567, 10_709.13, 1e-7, 187_350.5]) expect(parseAmount(fieldNumber(v))).toBe(v);
  });

  it("a holding's adjust writes what its preview promised, and never below nothing (MoneyTest)", () => {
    expect(adjustedField(38.5, 2.5, 1, 3)).toBe('41');
    expect(adjustedField(38.5, 2.5, -1, 3)).toBe('36');
    expect(adjustedField(0.1, 0.2, 1, 3)).toBe('0.3');
    expect(adjustedField(0.1234567, 0.0000001, 1, 2)).toBe('0.1234568');
    expect(adjustedField(4, 4, -1, 0)).toBe('0');
    expect(adjustedField(4, 5, -1, 0)).toBeNull();
    expect(adjustOutcomeFa('41', '36', 'گرم')).toBe('اضافه کنی می‌شه ۴۱ گرم، کم کنی ۳۶ گرم.');
    expect(adjustOutcomeFa('12500000', null, 'تومان')).toBe('اضافه کنی می‌شه ۱۲٬۵۰۰٬۰۰۰ تومان.');
  });

  it('keeps the sign on the digits', () => {
    expect(faSignedCompact(400_000_000, false)).toBe('⁦−۴۰۰⁩ میلیون');
    // The halves a row sets apart (SignedFigure), so the word can step down; none under a thousand.
    expect(faSignedParts(400_000_000, false)).toEqual(['⁦−۴۰۰⁩', 'میلیون']);
    expect(faSignedParts(832, true)).toEqual(['⁦+۸۳۲⁩', null]);
    expect(faUsd(832.9)).toBe('\u2066$۸۳۲\u2069');
    expect(faUsd(1_200_000)).toBe('\u2066$۱٫۲\u2069 میلیون');
  });

  it("a row of month nets shares the largest figure's magnitude, cut toward zero (MoneyTest)", () => {
    expect(faScaledSigned([-42_590_000, 12_000_000, 300_000, 40_000, null])).toEqual([
      ['\u2066−۴۲٫۵\u2069', '\u2066+۱۲\u2069', '\u2066+۰٫۳\u2069', '۰', null], 'میلیون',
    ]);
    expect(faScaledSigned([-42_590_000], 0)[0]).toEqual(['\u2066−۴۲\u2069']);
    expect(faScaledSigned([832.9])).toEqual([['\u2066+۸۳۲\u2069'], null]);
  });

  it('in Rial every Toman figure and field gains its zero, and dollars do not (MoneyTest.kt)', () => {
    let rial = true;
    readShowRialFrom(() => rial);
    try {
      expect(moneyUnit()).toBe('ریال');
      expect(faCompact(1_234_567.8)).toBe('۱۲٫۳ میلیون');
      expect(faSignedCompact(1_234_567.8, false)).toBe('⁦−۱۲٫۳⁩ میلیون');
      expect(faWordsToman(1_234.5)).toBe('دوازده هزار و سیصد و چهل و پنج ریال');
      expect(faUsd(1_234_567)).toBe('\u2066$۱٫۲\u2069 میلیون');
      expect(tomanFieldToRial('۱۲۳٬۴۵۷')).toBe(123_457);
      expect(rialToField(123_457)).toBe('123457');
      expect(tomanOfShown(123_457)).toBeCloseTo(12_345.7, 9);
      rial = false;
      expect(faCompact(1_234_567.8)).toBe('۱٫۲ میلیون');
      expect(rialToField(123_457)).toBe('12345.7');
    } finally {
      readShowRialFrom(() => false);
    }
  });

  it('a share is never a bare zero for something, nor a hundred short of all (MoneyTest)', () => {
    expect(faShare(0)).toBe('۰٪');
    expect(faShare(0.00004)).toBe(ltrFigure('<۱٪'));
    expect(faShare(0.004)).toBe(ltrFigure('<۱٪'));
    expect(faShare(0.005)).toBe(ltrFigure('<۱٪'));
    expect(faShare(0.01)).toBe('۱٪');
    expect(faShare(0.42)).toBe('۴۲٪');
    expect(faShare(0.99)).toBe('۹۹٪');
    expect(faShare(0.994)).toBe(ltrFigure('>۹۹٪'));
    expect(faShare(0.996)).toBe(ltrFigure('>۹۹٪'));
    expect(faShare(1)).toBe('۱۰۰٪');
    expect(faShare(1.9)).toBe('۱۹۰٪');
    expect(faShare(0.415, 41)).toBe('۴۱٪');
    expect(faShare(0.004, 1)).toBe(ltrFigure('<۱٪'));
    expect(faShare(0.996, 100)).toBe(ltrFigure('>۹۹٪'));
    expect(faShare(1, 130)).toBe('۱۳۰٪');
  });

  it('a change that moved is never a bare zero under its caret', () => {
    expect(faChange(0)).toBe('۰٪');
    expect(faChange(0.04)).toBe(ltrFigure('<۰٫۱٪'));
    expect(faChange(-0.04)).toBe(ltrFigure('<۰٫۱٪'));
    expect(faChange(0.06)).toBe('۰٫۱٪');
    expect(faChange(-12.5)).toBe('۱۲٫۵٪');
    expect(faChange(0.09, '۰')).toBe(ltrFigure('<۰٫۱٪'));
  });

  it('a screen reader hears the edges in words', () => {
    expect(spokenFa(faShare(0.004))).toBe('کمتر از ۱ درصد');
    expect(spokenFa(faShare(0.996))).toBe('بیشتر از ۹۹ درصد');
    expect(spokenFa(faChange(0.04))).toBe('کمتر از ۰٫۱ درصد');
    expect(spokenFa(`${faShare(0.42)} از کل`)).toBe('۴۲ درصد از کل');
    expect(spokenFa(`سهم «خوراکی»: ${faShare(0.004)} از کل.`)).toBe('سهم «خوراکی»: کمتر از ۱ درصد از کل.');
    expect(spokenFa(faSignedCompact(400, false))).toBe(faSignedCompact(400, false));
  });
});
