import { describe, expect, it } from 'vitest';
import { csvField, csvImportFa, csvRecords, csvText, csvToman, ledgerCsv, ledgerCsvName, readLedgerCsv } from '../src/csv';
import { jalaliDay, tehranDayStart } from '../src/jalali';
import type { LedgerEntry, SplitPart } from '../src/model';

/** CsvTest.kt: the same file, byte for byte. */

const day = jalaliDay(1405, 7, 11);
const afternoon = tehranDayStart(day) + (14 * 60 + 3) * 60_000;
let n = 0;
function entry(o: {
  merchant?: string; signed?: number | null; at?: number; bank?: string; sourceKind?: 'sms' | 'manual'; note?: string;
  ownerName?: string; transfer?: boolean; duplicate?: boolean; split?: SplitPart[]; balance?: number | null;
} = {}): LedgerEntry {
  const ref = `s:${String(++n).padStart(4, '0')}:0`;
  const signed = o.signed === undefined ? -2_500_000 : o.signed;
  const bank = o.bank ?? 'SAMAN';
  return {
    txn: {
      ref, srcHash: ref, seq: 0, at: o.at ?? afternoon, day, bank, accountId: bank,
      direction: signed == null ? null : signed > 0 ? 'in' : 'out', amountRial: signed == null ? null : Math.abs(signed), signedRial: signed,
      balanceRial: o.balance ?? null, feeRial: null, mask: '', instrument: 'unknown', merchant: o.merchant ?? '', merchantNorm: '', refNo: '',
      printedAt: '', channel: 'unknown', unitPrinted: 'none', inferred: false, familyRef: '', ownerMemberId: '', sourceKind: o.sourceKind ?? 'sms',
    },
    categoryId: 'cat_x', categoryFa: 'خوراکی', confidence: 95, needsReview: false, duplicate: o.duplicate ?? false, transfer: o.transfer ?? false,
    ownerMemberId: '', ownerName: o.ownerName ?? '', ownerAvatar: '', categoryEditorName: '', note: o.note ?? '', noteAuthorName: '',
    sharedWithFamily: false, split: o.split,
  };
}

describe('the spreadsheet export', () => {
  it('writes the ledger as دفتر lists it, one line per row', () => {
    const csv = ledgerCsv([
      entry({
        merchant: 'کافه دنج', signed: -60_000_000, balance: 845_000_000,
        split: [{ categoryId: 'cat_smokes', categoryFa: 'دخانیات', rial: 53_500_000 }, { categoryId: 'cat_cafe', categoryFa: 'کافی‌شاپ', rial: 6_500_000 }],
      }),
      entry({ merchant: 'کافه دنج', duplicate: true }),
      entry({ signed: -10_000_000, transfer: true }),
      entry({ merchant: '=HYPERLINK("x")', signed: 12_345, note: 'قسط, "دوم"', ownerName: 'مریم' }),
      entry({ signed: -12_340, at: tehranDayStart(day), bank: 'MANUAL', sourceKind: 'manual' }),
      entry({ signed: null }),
    // What each member has as the file is made: one line per thing, no مبلغ, cut to the Rial.
    ], [{ name: 'سهیل', items: [{ name: 'حساب‌های بانکی', toman: 108_400_000.07 }] }], afternoon);
    expect(csv).toBe('\uFEFF' + [
      'تاریخ,ساعت,مبلغ (ریال),مبلغ (تومان),موجودی (ریال),موجودی (تومان),بانک,طرف حساب,دسته,یادداشت,نوع,صاحب تراکنش',
      '1405/07/11,14:03,,,1084000000,108400000,حساب‌های بانکی,,,,موجودی,سهیل',
      // The مانده the message stated sits on the first part of a split payment only.
      '1405/07/11,14:03,-53500000,-5350000,845000000,84500000,بانک سامان,کافه دنج,دخانیات,,خرج,',
      '1405/07/11,14:03,-6500000,-650000,,,بانک سامان,کافه دنج,کافی‌شاپ,,خرج,',
      '1405/07/11,14:03,-10000000,-1000000,,,بانک سامان,,انتقال بین حساب‌ها,,انتقال,',
      '1405/07/11,14:03,12345,1234.5,,,بانک سامان,"\'=HYPERLINK(""x"")",خوراکی,"قسط, ""دوم""",درآمد,مریم',
      // Entered from a bare date: no minute to print.
      '1405/07/11,,-12340,-1234,,,ورود دستی,,خوراکی,,خرج,',
      '1405/07/11,14:03,,,,,بانک سامان,,خوراکی,,مانده,',
    ].map((l) => `${l}\r\n`).join(''));
    expect(csv.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('quotes per RFC 4180', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField('cr\rhere')).toBe('"cr\rhere"');
  });

  it('keeps a text cell that would run as a formula as text', () => {
    for (const s of ['=1+1', '+989120000000', '-2', '@SUM(A1)', '\tx']) expect(csvText(s)).toBe(`'${s}`);
    expect(csvText('\rx')).toBe('"\'\rx"');
    expect(csvText('کافه -دنج')).toBe('کافه -دنج');
    expect(csvText('')).toBe('');
  });

  it('divides the rial by ten, exactly', () => {
    expect(csvToman(12_345)).toBe('1234.5');
    expect(csvToman(12_340)).toBe('1234');
    expect(csvToman(-12_345)).toBe('-1234.5');
    expect(csvToman(-5)).toBe('-0.5');
    expect(csvToman(0)).toBe('0');
    expect(csvToman(9_999_999_999_999)).toBe('999999999999.9');
  });

  it('names the file for today in Tehran, Jalali, Latin digits', () => {
    expect(ledgerCsvName(afternoon)).toBe('muchtoman-1405-07-11.csv');
  });
});

describe('the spreadsheet import', () => {
  const header = 'تاریخ,ساعت,مبلغ (ریال),مبلغ (تومان),موجودی (ریال),موجودی (تومان),بانک,طرف حساب,دسته,یادداشت,نوع,صاحب تراکنش';
  const sheet = (...lines: string[]): string => [header, ...lines].map((l) => `${l}\r\n`).join('');

  it('reads back what the export wrote, as rows to type in', () => {
    const csv = ledgerCsv([
      entry({ merchant: 'کافه دنج', signed: -60_000_000, balance: 845_000_000,
        split: [{ categoryId: 'cat_smokes', categoryFa: 'دخانیات', rial: 53_500_000 }, { categoryId: 'cat_cafe', categoryFa: 'کافی‌شاپ', rial: 6_500_000 }] }),
      entry({ signed: -10_000_000, transfer: true }),
      entry({ merchant: '=HYPERLINK("x")', signed: 12_345, note: 'قسط, "دوم"' }),
      entry({ signed: -12_340, at: tehranDayStart(day), bank: 'MANUAL', sourceKind: 'manual' }),
      entry({ signed: null }),
    ], [{ name: 'سهیل', items: [{ name: 'حساب‌های بانکی', toman: 108_400_000 }] }], afternoon);
    expect(readLedgerCsv(csv, [], '')).toEqual({
      rows: [
        // A split payment comes back as its parts; the مانده and the موجودی line stay out.
        { at: afternoon, rial: -53_500_000, merchant: 'کافه دنج', categoryFa: 'دخانیات', note: '' },
        { at: afternoon, rial: -6_500_000, merchant: 'کافه دنج', categoryFa: 'کافی‌شاپ', note: '' },
        // A message that named nobody keeps its bank as its title.
        { at: afternoon, rial: -10_000_000, merchant: 'بانک سامان', categoryFa: 'انتقال بین حساب‌ها', note: '' },
        { at: afternoon, rial: 12_345, merchant: '=HYPERLINK("x")', categoryFa: 'خوراکی', note: 'قسط, "دوم"' },
        { at: tehranDayStart(day), rial: -12_340, merchant: '', categoryFa: 'خوراکی', note: '' },
      ],
      already: 0, others: 0, unread: 0, privateRows: 0,
    });
  });

  it('adds nothing that is already in the ledger, counting twins', () => {
    const twice = [entry({ signed: -500_000 }), entry({ signed: -500_000 })];
    const csv = ledgerCsv(twice, [], afternoon);
    expect(readLedgerCsv(csv, twice, '')).toMatchObject({ rows: [], already: 2 });
    // One of two real twins already here: the other still comes in.
    expect(readLedgerCsv(csv, twice.slice(0, 1), '')).toMatchObject({ rows: [{ rial: -500_000 }], already: 1 });
  });

  it("leaves another member's rows, and rows it cannot read, out", () => {
    const read = readLedgerCsv(sheet(
      '1405/07/11,14:03,-10,-1,,,بانک سامان,,خوراکی,,خرج,مریم',
      '1405/07/11,14:03,-20,-2,,,بانک سامان,,خوراکی,,خرج,سهیل',
      // No side was read; the day is not a day; the minute is not a minute; no figure.
      '1405/07/11,14:03,-30,-3,,,بانک سامان,,خوراکی,,,',
      '1405/13/01,14:03,-40,-4,,,بانک سامان,,خوراکی,,خرج,',
      '1405/07/11,25:00,-50,-5,,,بانک سامان,,خوراکی,,خرج,',
      '1405/07/11,14:03,abc,,,,بانک سامان,,خوراکی,,خرج,',
    ), [], 'سهیل');
    expect(read).toMatchObject({ rows: [{ rial: -20 }], others: 1, unread: 4 });
  });

  it('deduplicates parsed minutes and signed amounts including blank midnight', () => {
    const file = sheet(
      '1405/7/11,9:05,-0070,-7,,,ورود دستی,نون,خوراکی,,خرج,',
      '1405/07/11,,-80,-8,,,ورود دستی,نون,خوراکی,,خرج,',
    );
    const start = tehranDayStart(day);
    const history = [entry({ signed: -70, at: start + (9 * 60 + 5) * 60_000 + 1 }), entry({ signed: -80, at: start })];
    expect(readLedgerCsv(file, history, '')).toMatchObject({ rows: [], already: 2 });
  });

  it('never turns private bank messages into shared manual rows while paired', () => {
    const file = sheet(
      '1405/07/11,14:03,-10,-1,,,بانک سامان,,خوراکی,,خرج,',
      '1405/07/11,14:03,-20,-2,,,,,خوراکی,,خرج,',
      '1405/07/11,14:03,-30,-3,,,ورود دستی,,خوراکی,,خرج,',
    );
    const result = readLedgerCsv(file, [], '', true)!;
    expect(result).toMatchObject({ rows: [{ rial: -30 }], privateRows: 2 });
    expect(csvImportFa(result)).toContain('خانواده');
  });

  it('takes a file Excel saved back without its BOM or CRs', () => {
    const lf = sheet('1405/07/11,09:05,-70,-7,,,ورود دستی,نون,خوراکی,,خرج,').replace(/\r/g, '');
    expect(readLedgerCsv(lf, [], '')?.rows).toEqual([
      { at: tehranDayStart(day) + (9 * 60 + 5) * 60_000, rial: -70, merchant: 'نون', categoryFa: 'خوراکی', note: '' },
    ]);
  });

  it('turns down a file that is not an export', () => {
    expect(readLedgerCsv('date,amount\r\n2024-01-01,5\r\n', [], '')).toBeNull();
    expect(readLedgerCsv('', [], '')).toBeNull();
  });

  it('says what it did', () => {
    expect(csvImportFa({ rows: [], already: 0, others: 0, unread: 0, privateRows: 0 })).toBe('تراکنش تازه‌ای توی این فایل نبود.');
    const row = { at: 0, rial: -1, merchant: '', categoryFa: '', note: '' };
    expect(csvImportFa({ rows: [row, row], already: 3, others: 1, unread: 4, privateRows: 0 }))
      .toBe('۲ تراکنش به دفتر اضافه شد. ۳ تاش از قبل توی دفتر بود. ۱ تاش به اسم کس دیگه‌ای بود. ۴ تاش خونده نشد.');
  });

  it('undoes RFC 4180 quoting', () => {
    expect(csvRecords('\uFEFFa,"b,c","say ""hi""","two\r\nlines"\r\n,\r\n')).toEqual([['a', 'b,c', 'say "hi"', 'two\r\nlines'], ['', '']]);
  });
});
