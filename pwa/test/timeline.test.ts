import { describe, expect, it } from 'vitest';
import { searchFold } from '../src/catalog';
import { accountPicks, filterEmptyFa, LedgerSearch, ledgerRows, matchesLedgerSearch, memberPicks, timelinePages } from '../src/timeline';
import { clockDigits, parseFaClock, stampedAt } from '../src/manualTxn';
import { faClock } from '../src/format';
import { tehranDayStart } from '../src/jalali';
import type { LedgerEntry } from '../src/model';

/** LedgerSearchTest.kt and ManualTxnTest.kt's clock cases: what the ledger's search and the manual sheet's clock treat as the same. */

let n = 0;
function entry(o: {
  merchant?: string; signed?: number | null; category?: string; note?: string; bank?: string; transfer?: boolean;
  sourceKind?: 'sms' | 'manual'; ownerName?: string; refNo?: string; accountId?: string; ownerMemberId?: string; ownerAvatar?: string;
} = {}): LedgerEntry {
  const ref = `s:${String(++n).padStart(4, '0')}:0`;
  const signed = o.signed === undefined ? -2_500_000 : o.signed;
  const bank = o.bank ?? 'SAMAN';
  return {
    txn: {
      ref, srcHash: ref, seq: 0, at: 1_700_000_000_000, day: 20_000, bank, accountId: o.accountId ?? bank,
      direction: signed == null ? null : signed > 0 ? 'in' : 'out', amountRial: signed == null ? null : Math.abs(signed), signedRial: signed,
      balanceRial: null, feeRial: null, mask: '', instrument: 'unknown', merchant: o.merchant ?? '', merchantNorm: '', refNo: o.refNo ?? '',
      printedAt: '', channel: 'unknown', unitPrinted: 'none', inferred: false, familyRef: '', ownerMemberId: '', sourceKind: o.sourceKind ?? 'sms',
    },
    categoryId: 'cat_x', categoryFa: o.category ?? 'خوراکی', confidence: 95, needsReview: false, duplicate: false, transfer: o.transfer ?? false,
    ownerMemberId: o.ownerMemberId ?? '', ownerName: o.ownerName ?? '', ownerAvatar: o.ownerAvatar ?? '', categoryEditorName: '', note: o.note ?? '', noteAuthorName: '', sharedWithFamily: false,
  };
}

describe('the ledger search', () => {
  it('folds three digit sets, ZWNJ and spaces, ي/ك and latin case', () => {
    expect(searchFold('۲۵۰')).toBe('250');
    expect(searchFold('٢٥٠')).toBe('250');
    expect(searchFold('اسنپ‌فود')).toBe(searchFold('اسنپ فود'));
    expect(searchFold('اسنپ‌فود')).toBe(searchFold('اسنپفود'));
    expect(searchFold('علي')).toBe(searchFold('علی'));
    expect(searchFold('SNAPP')).toBe('snapp');
  });

  it('matches what the row shows', () => {
    expect(matchesLedgerSearch(entry({ merchant: 'کافه دنج' }), '   ')).toBe(true);
    expect(matchesLedgerSearch(entry({ merchant: 'اسنپ‌فود' }), 'اسنپ فود')).toBe(true);
    expect(matchesLedgerSearch(entry({ merchant: 'اسنپ‌فود' }), 'دیجی')).toBe(false);
    // A merchantless row is titled by its bank; a transfer by what it prints, not what it hides.
    expect(matchesLedgerSearch(entry({ bank: 'SAMAN' }), 'سامان')).toBe(true);
    expect(matchesLedgerSearch(entry({ transfer: true }), 'انتقال')).toBe(true);
    expect(matchesLedgerSearch(entry({ transfer: true }), 'خوراکی')).toBe(false);
    expect(matchesLedgerSearch(entry({ note: 'قسط ۱۲ لپ‌تاپ' }), '12')).toBe(true);
    expect(matchesLedgerSearch(entry({ note: 'قسط 12 لپ‌تاپ' }), '۱۲')).toBe(true);
    expect(matchesLedgerSearch(entry({ merchant: 'كافه 24' }), 'کافه ۲۴')).toBe(true);
    expect(matchesLedgerSearch(entry({ merchant: 'کافه دنج', ownerName: 'مریم' }), 'مریم')).toBe(true);
    expect(matchesLedgerSearch(entry({ merchant: 'کافه دنج', refNo: '784512' }), '۷۸۴۵۱۲')).toBe(true);
    // The MANUAL placeholder must not answer to the name the bank list falls back to.
    expect(matchesLedgerSearch(entry({ merchant: 'کافه دنج', bank: 'MANUAL', sourceKind: 'manual' }), 'بانک')).toBe(false);
  });

  it('matches the amount by its Rial digits, and nothing on a row with none', () => {
    const row = entry({ merchant: 'کافه دنج' });
    for (const q of ['250', '۲۵۰', '٢٥٠', '250000', '2500000']) expect(matchesLedgerSearch(row, q)).toBe(true);
    expect(matchesLedgerSearch(row, '999')).toBe(false);
    expect(matchesLedgerSearch(entry({ merchant: 'داروخانه' }), 'کافه')).toBe(false);
    expect(matchesLedgerSearch(entry({ merchant: 'کافه دنج', signed: null }), '250')).toBe(false);
  });
});

describe('what دفتر lists', () => {
  it('bounds each page even when one day is long and searches every day', () => {
    const rows = Array.from({ length: 112 }, (_, i) => entry({ merchant: i === 111 ? 'شیرینی' : 'کافه' }));
    rows[111].txn.day--;
    const index = new LedgerSearch(rows);
    const pages = timelinePages(index.rows('ALL', [], ''));
    expect(pages.map((page) => page.flatMap((day) => day.rows).length)).toEqual([48, 48, 16]);
    expect(pages[0][0].header).toHaveLength(111);
    expect(pages[1][0].header).toBeNull();
    expect(pages[2][1].header).toEqual([rows[111]]);
    expect(index.rows('ALL', [], 'کافه')).toHaveLength(111);
    expect(index.rows('ALL', [], 'شيريني')).toEqual([rows[111]]);
  });

  it('keeps reference numbers searchable after the cache fills and never matches across fields', () => {
    const rows = Array.from({ length: 350 }, (_, i) =>
      entry({ merchant: 'كافه', category: 'خوراکی', refNo: String(701000 + i) }));
    const index = new LedgerSearch(rows);
    expect(index.rows('ALL', [], '۷۰۱۳۴۹')).toEqual([rows[349]]);
    expect(index.rows('ALL', [], 'کافه')).toHaveLength(350);
    expect(index.rows('ALL', [], 'کافه خوراکی')).toEqual([]);
  });

  it('lists a split row as its parts, each narrowed on its own', () => {
    const row: LedgerEntry = {
      ...entry({ merchant: 'کافه دنج', signed: -60_000_000 }),
      split: [{ categoryId: 'cat_smokes', categoryFa: 'دخانیات', rial: 53_500_000 }, { categoryId: 'cat_cafe', categoryFa: 'کافی‌شاپ', rial: 6_500_000 }],
    };
    const all = ledgerRows([row], 'ALL', [], '');
    expect(all.map((e) => [e.categoryId, e.txn.signedRial])).toEqual([['cat_smokes', -53_500_000], ['cat_cafe', -6_500_000]]);
    // Both open the one transaction behind them.
    expect(all.map((e) => e.txn.ref)).toEqual([row.txn.ref, row.txn.ref]);
    expect(ledgerRows([row], 'EXPENSE', ['cat_cafe'], '').map((e) => e.categoryId)).toEqual(['cat_cafe']);
    expect(ledgerRows([row], 'ALL', [], 'دخانیات').map((e) => e.categoryId)).toEqual(['cat_smokes']);
    expect(ledgerRows([row], 'INCOME', [], '')).toEqual([]);
  });

  // ReportsTest.kt's lens case, through ledgerRows: lensMatches itself is private.
  it('each lens shows its own side, and only «همه» shows what is neither', () => {
    const income = entry({ signed: 100_000_000 });
    const spent = entry({ signed: -30_000_000 });
    // Both legs of a transfer, and a message that stated a balance without moving anything.
    const legIn = entry({ signed: 500_000_000, transfer: true });
    const legOut = entry({ signed: -500_000_000, transfer: true });
    const stated = entry({ signed: null });
    const rows = [income, spent, legIn, legOut, stated];

    expect(ledgerRows(rows, 'ALL', [], '')).toEqual(rows);
    expect(ledgerRows(rows, 'INCOME', [], '')).toEqual([income]);
    expect(ledgerRows(rows, 'EXPENSE', [], '')).toEqual([spent]);
    // A transfer leg is her own money moving: through «درآمد» it would be half a million never earned.
    for (const lens of ['INCOME', 'EXPENSE'] as const) {
      expect(ledgerRows(rows, lens, [], '').some((e) => e.transfer), lens).toBe(false);
      expect(ledgerRows(rows, lens, [], '').every((e) => e.txn.signedRial != null), lens).toBe(true);
    }
  });
});

describe('whose, and which account (LedgerSearchTest.kt)', () => {
  it('narrows by a member and an account together with the lens and the words', () => {
    const mine = entry({ merchant: 'نانوایی', ownerMemberId: 'me', ownerName: 'سهیل' });
    const second = entry({ merchant: 'کافه', accountId: 'MELLAT:5915', bank: 'MELLAT', ownerMemberId: 'me', ownerName: 'سهیل' });
    const salary = entry({ merchant: 'حقوق', signed: 900_000_000, ownerMemberId: 'me', ownerName: 'سهیل' });
    const hers = entry({ merchant: 'نانوایی', accountId: 'family:m2:SAMAN', ownerMemberId: 'm2', ownerName: 'مریم' });
    const all = [mine, second, salary, hers];
    const refs = (lens: 'ALL' | 'INCOME' | 'EXPENSE' = 'ALL', query = '', member = '', account = ''): string[] =>
      ledgerRows(all, lens, [], query, member, account).map((e) => e.txn.ref);
    expect(refs()).toEqual(all.map((e) => e.txn.ref));
    expect(refs('ALL', '', 'm2')).toEqual([hers.txn.ref]);
    expect(refs('ALL', '', '', 'SAMAN')).toEqual([mine.txn.ref, salary.txn.ref]);
    expect(refs('EXPENSE', '', 'me', 'SAMAN')).toEqual([mine.txn.ref]);
    expect(refs('ALL', 'نانوایی', 'me')).toEqual([mine.txn.ref]);
    // Her account and his name: nobody's rows, which is what the empty answer is for.
    expect(refs('ALL', '', 'm2', 'SAMAN')).toEqual([]);
  });

  it('offers members only where there is more than one, hers first', () => {
    expect(memberPicks([entry(), entry()], '')).toEqual([]);
    expect(memberPicks([entry({ ownerMemberId: 'me', ownerName: 'سهیل' })], 'me')).toEqual([]);
    const picks = memberPicks([
      entry({ ownerMemberId: 'm2', ownerName: 'مریم', ownerAvatar: '👩' }),
      entry({ ownerMemberId: 'me', ownerName: 'سهیل' }),
      entry({ ownerMemberId: 'm2', ownerName: 'مریم', ownerAvatar: '👩' }),
    ], 'me');
    expect(picks.map((p) => [p.id, p.label])).toEqual([['me', 'سهیل'], ['m2', 'مریم']]);
    expect(picks[1].avatar).toBe('👩');
  });

  it('tells accounts apart the way the bank sheet does', () => {
    // One account is no choice; a hand-entered row on none is no account.
    expect(accountPicks([entry(), entry({ bank: 'MANUAL', sourceKind: 'manual' })], new Map())).toEqual([]);
    const picks = accountPicks([
      entry({ bank: 'MELLAT', accountId: 'MELLAT' }),
      entry({ bank: 'MELLAT', accountId: 'MELLAT:5915' }),
      entry({ bank: 'SAMAN', accountId: 'SAMAN' }),
      entry({ bank: 'MANUAL', accountId: 'SAMAN', sourceKind: 'manual' }),
      entry({ bank: 'MELLAT', accountId: 'family:m2:MELLAT', ownerMemberId: 'm2', ownerName: 'مریم' }),
    ], new Map([['MELLAT', '4007'], ['SAMAN', '1111']]));
    expect(picks.map((p) => [p.id, p.label])).toEqual([
      // Alone at its bank, it needs no number.
      ['SAMAN', 'بانک سامان'],
      ['MELLAT', 'بانک ملت، حساب ۴۰۰۷'],
      ['MELLAT:5915', 'بانک ملت، حساب ۵۹۱۵'],
      // Somebody else's, after hers and named for whose it is.
      ['family:m2:MELLAT', 'بانک ملت مریم'],
    ]);
    expect(picks.map((p) => p.bank)).toEqual(['SAMAN', 'MELLAT', 'MELLAT', 'MELLAT']);
  });

  it('names whose and which account when a narrowing empties the ledger', () => {
    expect(filterEmptyFa('مریم', null)).toBe('از مریم چیزی اینجا نیست');
    expect(filterEmptyFa(null, 'بانک ملت')).toBe('از بانک ملت چیزی اینجا نیست');
    expect(filterEmptyFa('مریم', 'بانک ملت')).toBe('از مریم توی بانک ملت چیزی اینجا نیست');
    expect(filterEmptyFa(null, null)).toBe('با این فیلتر چیزی اینجا نیست');
  });
});

describe('the manual sheet clock', () => {
  it('round-trips what faClock prints and refuses a guess', () => {
    const minute = (14 * 60 + 3) * 60_000;
    expect(faClock(tehranDayStart(20_000) + minute)).toBe('۱۴:۰۳');
    expect(parseFaClock('۱۴:۰۳')).toBe(minute);
    expect(parseFaClock('14:03')).toBe(minute);
    // What the field itself holds: digits only, the colon drawn for her.
    expect(parseFaClock(clockDigits(faClock(tehranDayStart(20_000) + minute)))).toBe(minute);
    expect(clockDigits('۱۴:۰۳')).toBe('1403');
    for (const bad of ['۱۴', '930', '25:00', '14:60', '']) expect(parseFaClock(bad)).toBeNull();
    expect(parseFaClock('0000')).toBe(0);
    expect(parseFaClock('۲۳:۵۹')).toBe((23 * 60 + 59) * 60_000);
  });

  it('keeps the very millisecond the sheet opened at while the minute is left alone', () => {
    // A figure typed for a bank at 14:03:45, then a row at the seeded «۱۴:۰۳»: stamped at the
    // minute's start, it would land before the figure and move nothing.
    const openedAt = tehranDayStart(20_000) + (14 * 60 + 3) * 60_000 + 45_000;
    expect(stampedAt(20_000, (14 * 60 + 3) * 60_000, openedAt)).toBe(openedAt);
    expect(stampedAt(20_000, (14 * 60 + 2) * 60_000, openedAt)).toBe(tehranDayStart(20_000) + (14 * 60 + 2) * 60_000);
    expect(stampedAt(19_999, (14 * 60 + 3) * 60_000, openedAt)).toBe(tehranDayStart(19_999) + (14 * 60 + 3) * 60_000);
  });
});
