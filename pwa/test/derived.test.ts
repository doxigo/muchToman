import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { webcrypto } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  balanceDiscrepancies, balanceExplanationFa, bankAccountsOf, bankCaptionFa, bankCountNoteFa, bankStaleDays, bankSwitchFa, bankTotal, deriveBalance, familyLocalRef,
  familyToRow, ledgerView, manualToRow, startingFrom,
} from '../src/derived';
import type { BankAccountView, DeriveInput } from '../src/derived';
import { QUIET_AFTER_DAYS } from '../src/quips';
import { editedTxn } from '../src/edits';
import { autoFilePlan } from '../src/filing';
import { jalaliDay, jalaliMonthStart, tehranDay, tehranDayStart } from '../src/jalali';
import type { BalanceAnchor, Decision, FamilyTxn, LedgerEntry, ManualTxn, Source, Txn } from '../src/model';
import { BUILTIN_CATEGORIES, BUILTIN_RULES, CAT_OTHER, CAT_SHOPPING_ID, CAT_UNCATEGORISED } from '../src/rules';
import { accountLabel, cardNoIn, readBundle } from '../src/paste';
import { findDuplicates } from '../src/links';
import { AT_FUTURE_SLACK_MS, assignAccounts, bankOf, parseToRows, pastedMoment, printedMoment, settleDirections, sha256Hex, sourceId } from '../src/sms';

/** Derived.kt, as DeriveTest.kt, LedgerStartTest.kt and FilingTest.kt pin it, and AppVm's ledger actions. */

const CORPUS = join(__dirname, '../../app/src/test/resources/sms');
interface Case { id: string; sender: string; at?: number; body: string[]; expect: Record<string, unknown> | null }
const cases = (): Case[] => readdirSync(CORPUS).filter((f) => f.endsWith('.json')).sort()
  .flatMap((f) => (JSON.parse(readFileSync(join(CORPUS, f), 'utf8')) as { cases: Case[] }).cases);

let n = 0;
function txn(o: { at: number; signed?: number | null; balance?: number | null; account?: string; ref?: string; inferred?: boolean }): Txn {
  const ref = o.ref ?? `s:${String(n++).padStart(8, '0')}:0`;
  const signed = o.signed ?? null;
  const account = o.account ?? 'SAMAN';
  return {
    ref, srcHash: ref, seq: 0, at: o.at, day: tehranDay(o.at), bank: account, accountId: account,
    direction: signed == null ? null : signed > 0 ? 'in' : 'out',
    amountRial: signed == null ? null : Math.abs(signed), signedRial: signed, balanceRial: o.balance ?? null,
    feeRial: null, mask: '', instrument: 'unknown', merchant: '', merchantNorm: '', refNo: '', printedAt: '',
    channel: 'unknown', unitPrinted: 'none', inferred: o.inferred ?? false, familyRef: '', ownerMemberId: '', sourceKind: 'sms',
  };
}
const anchor = (at: number, rial: number, account = 'SAMAN'): BalanceAnchor =>
  ({ id: `a${at}`, accountId: account, at, balanceRial: rial, source: 'user', createdAt: at, updatedAt: at, deleted: false });
const source = (bank: string, body: string, at: number, id = sha256Hex(`${bank}\u0000${at}\u0000${body.trim()}`)): Source =>
  ({ id, bank, body, at, ingestedAt: 0 });

describe('bank reconciliation', () => {
  it('counts transfers, ignores duplicates and remote rows, and clears a resolved difference', () => {
    const row = (txn: Txn, extra: Partial<LedgerEntry> = {}): LedgerEntry => ({
      txn, categoryId: 'food', categoryFa: 'خوراکی', confidence: 95, needsReview: false, duplicate: false,
      transfer: false, ownerMemberId: '', ownerName: '', ownerAvatar: '', categoryEditorName: '', note: '',
      noteAuthorName: '', sharedWithFamily: false, ...extra,
    });
    const first = row(txn({ at: 1, balance: 1000 }));
    const delta = row(txn({ at: 2, signed: -200 }), { transfer: true });
    const last = row(txn({ at: 4, signed: 100, balance: 895 }));
    const rows = [last, row(txn({ at: 3, signed: 50, ref: 'f:other' })), row(txn({ at: 3, signed: -200 }), { duplicate: true }),
      row(txn({ at: 3, signed: -50, account: 'BLU' })), delta, first];
    const mismatch = balanceDiscrepancies(rows, []).get('SAMAN')!;
    expect(mismatch).toEqual({ at: 4, calculatedRial: 900, reportedRial: 895 });
    expect(balanceExplanationFa(mismatch)).toContain('۸۹۵ ریال');
    expect(balanceDiscrepancies(rows, [anchor(5, 895)]).size).toBe(0);
    expect(balanceDiscrepancies([row(txn({ at: 5, signed: 5, balance: 900 })), ...rows], []).size).toBe(0);
    expect(balanceDiscrepancies([last, row(txn({ at: 2, signed: 10 })), delta, first], []).size).toBe(0);
    const unknown = row({ ...txn({ at: 3 }), amountRial: 50 });
    expect(balanceDiscrepancies([last, unknown, delta, first], []).size).toBe(0);
  });
});

describe('identity', () => {
  it('hashes exactly as crypto.subtle does, across block boundaries and scripts', async () => {
    for (const input of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'بانک سامان\u0000۱۴۰۵'.repeat(9)]) {
      const digest = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
      expect(sha256Hex(input)).toBe(Buffer.from(digest).toString('hex'));
    }
  });

  it("matches the phone's pinned message hashes", () => {
    // LedgerTest.kt: sha256(addrKey + NUL + at + NUL + trimmed body), computed outside that codebase.
    expect(sha256Hex('9999920000\u00001\u0000بانک سامان')).toBe('278256bcb1a2ef5ba3dc2951413be77381f974b637d64a3a153a054ffbc9af1a');
    expect(sha256Hex('refah bank\u000042\u0000مانده 80,000,000 ریال')).toBe('8ce70b641e0f2b5dee28dd826ba65a76e7199d55b92265478976e1391d2b9694');
  });

  it('names one pasted message by its bank, its moment and its trimmed body', async () => {
    const body = 'بانک سامان\nواریز 1,000,000 ریال';
    const base = await sourceId('SAMAN', body, 42);
    expect(await sourceId('SAMAN', `\n  ${body}  \n`, 42)).toBe(base);
    expect(await sourceId('BLU', body, 42)).not.toBe(base);
    expect(await sourceId('SAMAN', body, 43)).not.toBe(base);
    expect(await sourceId('SAMAN', body.replace('\n', ' '), 42)).not.toBe(base);
    // NUL between the fields, so no body can slide the boundary and forge another's key.
    expect(await sourceId('SAMAN', '12', 3)).not.toBe(await sourceId('SAMAN', '2', 123));
  });

  it("gives another member's row a compact ref of its own", () => {
    expect(familyLocalRef('txn:m1:abc')).toBe(`f:${sha256Hex('txn:m1:abc')}`);
    const f: FamilyTxn = { id: 'txn:m1:abc', ownerMemberId: 'm1', sourceKind: 'sms', at: 5, day: 0, amountRial: -700, bank: 'BLU', merchant: ' اسنپ ', updatedAt: 1, deleted: false, transfer: false };
    expect(familyToRow(f, 1000)).toMatchObject({
      ref: familyLocalRef(f.id), srcHash: f.id, accountId: 'family:m1:BLU', direction: 'out', amountRial: 700, signedRial: -700,
      merchantNorm: 'اسنپ', familyRef: f.id, ownerMemberId: 'm1', sourceKind: 'sms',
    });
    // A row a sync stored before it clamped: a stamp the Jalali arithmetic cannot place is repaired here.
    const poison = { ...f, at: 6e13, day: tehranDay(6e13) };
    expect(familyToRow(poison, 1000)).toMatchObject({ at: 1000 + 48 * 3_600_000, day: tehranDay(1000 + 48 * 3_600_000) });
    const m: ManualTxn = { id: 'u1', at: 5, day: 0, amountRial: 900, accountId: null, categoryId: null, merchant: '', note: '', createdAt: 0, updatedAt: 0, deleted: false };
    expect(manualToRow(m)).toMatchObject({ ref: 'm:u1', bank: 'MANUAL', accountId: 'MANUAL', direction: 'in', signedRial: 900, sourceKind: 'manual' });
  });
});

describe('reading pasted messages', () => {
  it('turns every corpus message that parses into exactly one row, the same way twice', () => {
    const sources = cases().map((c) => source('SAMAN', c.body.join('\n'), c.at ?? 1));
    const once = sources.flatMap((s) => parseToRows(s, 1e12));
    expect(once.length).toBeGreaterThanOrEqual(25);
    expect(sources.flatMap((s) => parseToRows(s, 1e12))).toEqual(once);
    expect(new Set(once.map((r) => r.ref)).size).toBe(once.length);
    for (const r of once) {
      expect(r.ref).toBe(`s:${r.srcHash}:0`);
      expect(r.day).toBe(tehranDay(r.at));
      expect(r.signedRial != null).toBe(r.direction != null && r.amountRial != null);
      if (r.signedRial != null) expect(r.signedRial).toBe(r.direction === 'in' ? r.amountRial : -r.amountRial!);
    }
  });

  it('declines a message the phone declines for what it says', () => {
    for (const id of ['rejected-otp-from-a-real-bank-number', 'rejected-wallet-promo-from-a-real-bank-number']) {
      const c = cases().find((x) => x.id === id)!;
      expect(parseToRows(source('SAMAN', c.body.join('\n'), 1)), id).toEqual([]);
    }
    // Neither a direction nor a balance: nothing happened.
    expect(parseToRows(source('SAMAN', 'مبلغ 5,000,000 ریال', 1))).toEqual([]);
  });

  it('drops an absurd figure rather than saturating the ledger', () => {
    expect(parseToRows(source('REFAH', 'بانک رفاه واریز مبلغ 999999999999999999999 مانده 99999999999', 1))).toEqual([]);
    const large = parseToRows(source('REFAH', 'بانک رفاه واریز مبلغ 900,000,000,000 ریال مانده 1,000,000,000,000 ریال', 2));
    expect(large[0].amountRial).toBe(900_000_000_000);
  });

  it('keeps a poison stamp\'s money and loses only its day', () => {
    const now = 1_700_000_000_000;
    const body = 'بانک رفاه واریز مبلغ 900,000 ریال مانده 1,000,000 ریال';
    const row = parseToRows(source('REFAH', body, 1_700_000_000_000_000), now)[0];
    expect(row.amountRial).toBe(900_000);
    expect(row.at).toBe(now + AT_FUTURE_SLACK_MS);
    expect(row.day).toBe(tehranDay(row.at));
    expect(parseToRows(source('REFAH', body, -5), now)[0].at).toBe(0);
    expect(parseToRows(source('REFAH', body, 2), now)[0].at).toBe(2);
  });

  it('files a message from a bank she did not name as OTHER', () => {
    expect(parseToRows(source('', 'واریز مبلغ 5,000,000 ریال', 1))[0]).toMatchObject({ bank: 'OTHER', accountId: 'OTHER' });
  });

  it('reads the moment the bank printed', () => {
    const now = tehranDayStart(jalaliDay(1405, 7, 4)) + 12 * 3600_000;
    const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0): number =>
      tehranDayStart(jalaliDay(y, m, d)) + ((h * 60 + min) * 60 + s) * 1000;
    expect(printedMoment('1405/5/1 11:26', now)).toBe(at(1405, 5, 1, 11, 26));
    expect(printedMoment('1405/5/3 21:59:27', now)).toBe(at(1405, 5, 3, 21, 59, 27));
    expect(printedMoment('۱۴۰۵.۰۵.۰۴ ۱۶:۰۰', now)).toBe(at(1405, 5, 4, 16));
    expect(printedMoment('05/05/11-11:52', now)).toBe(at(1405, 5, 11, 11, 52));
    expect(printedMoment('00/12/17_16:43', now)).toBe(at(1400, 12, 17, 16, 43));
    // A bare date is Tehran midnight, which prints no clock.
    expect(printedMoment('05/04/27', now)).toBe(at(1405, 4, 27));
    // Month and day with no year take this one, or last year's when this one's is still to come.
    expect(printedMoment('05/08_13:37', now)).toBe(at(1405, 5, 8, 13, 37));
    expect(printedMoment('5/8-10:04', now)).toBe(at(1405, 5, 8, 10, 4));
    expect(printedMoment('12/25', now)).toBe(at(1404, 12, 25));
    for (const nonsense of ['', '2026/09/26', '1405/13/1', '1405/12/31 10:00', '1405/5/1 25:00', '1406/1/1']) {
      expect(printedMoment(nonsense, now), nonsense).toBeNull();
    }
  });

  it('reads the moment off a body that runs month and day together', () => {
    const now = tehranDayStart(jalaliDay(1405, 7, 4)) + 12 * 3600_000;
    const at = (y: number, m: number, d: number, h = 0, min = 0): number =>
      tehranDayStart(jalaliDay(y, m, d)) + (h * 60 + min) * 60_000;
    // ملی's and صادرات's, off the corpus.
    expect(pastedMoment('بانك ملي ايران\nسود:2,472,328+\nحساب:15102\nمانده:71,655,428\n0425-01:15', now)).toBe(at(1405, 4, 25, 1, 15));
    expect(pastedMoment('پايا: 1,479,680+ حساب: 27007 مانده: 32,203,090 0503 - 13:04', now)).toBe(at(1405, 5, 3, 13, 4));
    // Esfand's message pasted in Farvardin is last year's.
    const farvardin = tehranDayStart(jalaliDay(1405, 1, 2)) + 12 * 3600_000;
    expect(pastedMoment('برداشت 5,000,000\nمانده 20,000,000\n1229 - 10:00', farvardin)).toBe(at(1404, 12, 29, 10));
    // A printed date still wins, and four digits with no clock are no date.
    expect(pastedMoment('واریز 1,000,000\n1405/5/1 11:26', now)).toBe(at(1405, 5, 1, 11, 26));
    expect(pastedMoment('خرید با کارت 0224\n-10,000,000', now)).toBeNull();
  });
});

describe('which way the money went', () => {
  // DeriveTest.kt's case, message for message.
  const saman = (at: number, body: string, bank = 'SAMAN', id?: string): Txn => parseToRows(source(bank, body, at, id), 1e12)[0];
  const rows = [
    saman(1, 'بانک سامان\nواریز مبلغ 1,000,000 ریال\nمانده 10,000,000 ریال'),
    // A deposit worded with a spend word, as some banks head an incoming transfer.
    saman(2, 'بانک سامان\nانتقال وجه مبلغ 2,000,000 ریال\nمانده 12,000,000 ریال'),
    // The same transaction told again, worded its own way: a copy, measured as its original was.
    saman(3, 'بانک سامان\nواریز مبلغ 2,000,000 ریال\nمانده 12,000,000 ریال'),
    // A deposit that names its fee names a spend word too, and read as no direction at all.
    saman(4, 'بانک سامان\nواریز مبلغ 3,000,000 ریال\nکارمزد 5,000 ریال\nمانده 15,000,000 ریال'),
    // A message went missing before this one, so its مانده proves nothing and the words stand.
    saman(5, 'بانک سامان\nبرداشت مبلغ 1,000,000 ریال\nمانده 5,000,000 ریال'),
    // No مانده to measure by.
    saman(6, 'بانک سامان\nانتقال وجه مبلغ 700,000 ریال'),
  ];
  const byAt = (txns: Txn[]): Map<number, Txn> => new Map(txns.map((t) => [t.at, t]));
  const paired = (txns: Txn[]): boolean => findDuplicates(txns)
    .some((l) => new Set([l.aRef, l.bRef, rows[1].ref, rows[2].ref]).size === 2);

  it("reads it off the bank's own مانده where the words got it wrong or said nothing", () => {
    expect(rows.map((r) => r.direction)).toEqual(['in', 'out', 'in', null, 'out', 'out']);
    const settled = byAt(settleDirections([...rows].reverse()));
    expect([1, 2, 3, 4, 5, 6].map((at) => settled.get(at)!.signedRial))
      .toEqual([1_000_000, 2_000_000, 2_000_000, 3_000_000, -1_000_000, -700_000]);
    expect(settled.get(4)!.inferred).toBe(false);
    expect(paired([...settled.values()])).toBe(true);
  });

  it('takes her answer over the words and the مانده both, and her copy with it', () => {
    const hers = byAt(settleDirections(rows, new Map([[rows[5].ref, 'in'], [rows[1].ref, 'out']])));
    expect([6, 2, 3].map((at) => hers.get(at)!.signedRial)).toEqual([700_000, -2_000_000, -2_000_000]);
    expect(paired([...hers.values()])).toBe(true);
    expect(settleDirections([rows[0]], new Map([[rows[0].ref, 'sideways']]))[0]).toBe(rows[0]);
  });

  it('keeps her answer on a row with no amount, and signs the figure she types by it', () => {
    // A channel and a figure, no sign and no direction word: only the مانده is read.
    const bare = saman(7, 'بانک سامان\nپایا 15,201,000\nمانده 792,423,073');
    expect(bare.amountRial).toBeNull();
    const turned = settleDirections([bare], new Map([[bare.ref, 'in']]))[0];
    expect([turned.direction, turned.signedRial]).toEqual(['in', null]);
    expect(editedTxn(turned, 15_201_000, null).signedRial).toBe(15_201_000);
  });
});

describe('what an account holds', () => {
  it('anchors on a stated balance and builds on it', () => {
    const b = deriveBalance('SAMAN', [
      txn({ at: 1, signed: 10_000_000, balance: 50_000_000 }), txn({ at: 2, signed: -20_000_000 }), txn({ at: 3, signed: 5_000_000 }),
    ], null)!;
    expect(b).toMatchObject({ rial: 35_000_000, anchored: true });
  });

  it('takes the last stated balance however many came before it', () => {
    expect(deriveBalance('SAMAN', [
      txn({ at: 1, signed: 3_000_000_000, balance: 19_787_503_090 }), txn({ at: 2, signed: -1_083_381_300, balance: 19_787_503_090 }),
      txn({ at: 3, signed: -50_000_000, balance: 19_607_503_090 }), txn({ at: 4, signed: -15_000_000_000, balance: 4_607_253_090 }),
    ], null)!.rial).toBe(4_607_253_090);
  });

  it('needs no guard for an out-of-order message', () => {
    const forwards = [txn({ at: 100, balance: 90_000_000, ref: 's:a:0' }), txn({ at: 500, signed: -1_000_000, ref: 's:b:0' })];
    expect(deriveBalance('SAMAN', [...forwards].reverse(), null)!.rial).toBe(89_000_000);
    expect(deriveBalance('SAMAN', forwards, null)!.rial).toBe(89_000_000);
  });

  it('never trusts a running sum, which may go negative', () => {
    expect(deriveBalance('SAMAN', [txn({ at: 1, signed: -25_000_000 })], null)).toMatchObject({ rial: -25_000_000, anchored: false });
  });

  it('lets the newest evidence win, hers or the bank\'s, and gives the bank the tie', () => {
    const rows = [txn({ at: 100, balance: 10_000_000 })];
    expect(deriveBalance('SAMAN', rows, anchor(200, 90_000_000))!.rial).toBe(90_000_000);
    expect(deriveBalance('SAMAN', rows, anchor(50, 90_000_000))!.rial).toBe(10_000_000);
    expect(deriveBalance('SAMAN', rows, anchor(100, 90_000_000))!.rial).toBe(10_000_000);
    expect(deriveBalance('SAMAN', [txn({ at: 500, signed: 3_000_000_000 })], anchor(10_000, 500_000_000))!.rial).toBe(500_000_000);
  });

  it('reads an emptied account as zero, still anchored, and an unknown one as nothing', () => {
    expect(deriveBalance('SAMAN', [txn({ at: 2, signed: -50_000_000, balance: 0 })], null)).toMatchObject({ rial: 0, anchored: true });
    expect(deriveBalance('SAMAN', [], null)).toBeNull();
  });
});

describe('the accounts sheet', () => {
  it('reads a stored Blu advert as no balance, leaving no saved figure to repair', () => {
    // The phone saves the balance its fold reads, so Sms.kt repairDeclinedBalances puts right one
    // the advert set. Here every balance is worked out from the rows on each derive: the parser fix
    // is the whole repair, and these are the same four cases.
    const blu = (at: number, body: string): Txn[] => parseToRows(source('BLU', body, at), 1e12);
    const advert = blu(2_000_000, 'بلو\nروی موجودیت ۲ بار حساب کن\nهر دقیقه موجودی یک نفر در بلو، دو برابر می‌شود.\n'
      + 'با افزایش موجودی، می‌توانید مبلغ جایزه خود را بالاتر ببرید.\nhttps://campaign.blubank.com/2x');
    expect(advert).toEqual([]);
    const before = blu(1_000_000, 'بلو\nواریز پول\nسیدسهیل عزیز، 1,000,000,000 ریال به حساب شما نشست.\nموجودی: 1,863,578,773 ریال');
    const after = blu(3_000_000, 'بلو\nبرداشت پول\nسیدسهیل عزیز، 1,000,000 ریال از حساب شما پرید.\nموجودی: 325,804,109 ریال');
    const blus = (rows: Txn[], anchors: BalanceAnchor[] = []) =>
      bankAccountsOf(rows, anchors, []).map((a) => [a.key, a.balanceRial, a.anchored]);
    // The advert was the last Blu message: the one before it says what the account holds.
    expect(blus([...before, ...advert])).toEqual([['BLU', 1_863_578_773, true]]);
    // A real message after it, and a figure she typed after it, each have the last word.
    expect(blus([...before, ...advert, ...after])).toEqual([['BLU', 325_804_109, true]]);
    expect(blus([...before, ...advert], [anchor(2_500_000, 1_500_000_000, 'BLU')])).toEqual([['BLU', 1_500_000_000, true]]);
    // Twice is once: read again from the same rows, it comes out the same.
    expect(blus([...before, ...advert])).toEqual(blus([...before, ...advert]));
  });

  it("keeps a bank's two accounts apart by the «حساب» they name", () => {
    const mellat = (at: number, body: string): Txn => parseToRows(source('MELLAT', body, at), 1e12)[0];
    const rows = assignAccounts([
      mellat(1, 'برداشت1,000,000\nمانده9,000,000'),
      mellat(2, 'حساب7591126460\nبرداشت1,000,000\nمانده8,000,000'),
      mellat(3, 'حساب9750457\nواریز2,000,000\nمانده50,000,000'),
      mellat(4, 'برداشت500,000\nمانده49,500,000'),
      mellat(5, 'حساب***6460\nبرداشت700,000\nمانده7,300,000'),
    ]);
    expect(rows.map((r) => r.accountId)).toEqual(['MELLAT', 'MELLAT', 'MELLAT:0457', 'MELLAT:0457', 'MELLAT']);
    // Her figure for the second lands on the second; switching the bank off switches off both.
    const accounts = bankAccountsOf(rows, [anchor(6, 60_000_000, 'MELLAT:0457')], ['MELLAT']);
    expect(accounts.map((a) => [a.key, a.number, a.balanceRial, a.disabled])).toEqual([
      ['MELLAT', '6460', 7_300_000, true], ['MELLAT:0457', '0457', 60_000_000, true],
    ]);
  });

  it("keeps a bank's fourth account off its third, whatever words label it or digits end it", () => {
    const sepah = (at: number, no: string, mande: string): Txn =>
      parseToRows(source('SEPAH', `برداشت: 1,000,000\n${no}\nمانده: ${mande}`, at), 1e12)[0];
    for (const [fourth, key, label] of [
      ['حساب قرض‌الحسنه 1023300184444', 'SEPAH:4444', 'حساب ۴۴۴۴'],
      ['حساب:7770000003333', 'SEPAH:7770000003333', 'حساب ۷۷۷۰۰۰۰۰۰۳۳۳۳'],
    ]) {
      const rows = assignAccounts([
        sepah(1, 'حساب:1023300181111', '10,000,000'), sepah(2, 'حساب:1023300182222', '20,000,000'),
        sepah(3, 'حساب:1023300183333', '30,000,000'), sepah(4, fourth, '40,000,000'),
        sepah(5, 'حساب:1023300183333', '35,000,000'), sepah(6, fourth, '45,000,000'),
      ]);
      expect(rows.map((r) => r.accountId)).toEqual(['SEPAH', 'SEPAH:2222', 'SEPAH:3333', key, 'SEPAH:3333', key]);
      expect(new Map(bankAccountsOf(rows, [], []).map((a) => [accountLabel(a.number), a.balanceRial]))).toEqual(new Map([
        ['حساب ۱۱۱۱', 10_000_000], ['حساب ۲۲۲۲', 20_000_000], ['حساب ۳۳۳۳', 35_000_000], [label, 45_000_000],
      ]));
    }
    // Only the four they share goes to whichever spoke last; one number however it is printed is one account.
    expect(assignAccounts([
      sepah(1, 'حساب:1023300183333', '30,000,000'), sepah(2, 'حساب:7770000003333', '40,000,000'), sepah(3, 'حساب:***3333', '39,000,000'),
    ]).map((r) => r.accountId)).toEqual(['SEPAH', 'SEPAH:3333', 'SEPAH:3333']);
    expect(new Set(assignAccounts(['***2234', '1023300182234', '0001023300182234', '1023-300-182234', '2234']
      .map((no, i) => sepah(i + 1, `حساب:${no}`, '30,000,000'))).map((r) => r.accountId))).toEqual(new Set(['SEPAH']));
  });

  it('keeps a card a bank names with no «حساب» apart from the account it does name', () => {
    const saderat = (at: number, body: string): Txn => parseToRows(source('SADERAT', body, at), 1e12)[0];
    const rows = settleDirections(assignAccounts([
      saderat(1, 'کارت:5915\nخرید شتابي:2,800,000\nمانده:39,829,135'),
      saderat(2, 'انتقال: 100,000,000+\nحساب:84007\nمانده:300,347,667'),
      saderat(3, 'کارت:5915\nخرید شتابي:4,190,000\nمانده:35,639,135'),
      saderat(4, 'کارت:5915\nبازپرداخت/واریز:50,000,000\nمانده:85,639,135'),
    ]));
    expect(rows.map((r) => [r.accountId, r.direction])).toEqual([
      ['SADERAT', 'out'], ['SADERAT:4007', 'in'], ['SADERAT', 'out'], ['SADERAT', 'in'],
    ]);
    expect(bankAccountsOf(rows, [], []).map((a) => [a.key, accountLabel(a.number), a.balanceRial])).toEqual([
      ['SADERAT', 'کارت ۵۹۱۵', 85_639_135], ['SADERAT:4007', 'حساب ۴۰۰۷', 300_347_667],
    ]);
  });

  it('keeps a بن کارت, whose number is on the line below its label, apart from the account spoken about before it', () => {
    const sepah = (at: number, body: string): Txn => parseToRows(source('SEPAH', body, at), 1e12)[0];
    const rows = assignAccounts([
      sepah(1, 'بانک سپه\nبرداشت:720,000\nحساب : 1023300182031 \nمانده:213,918,000\n10/2-14:07'),
      sepah(2, 'بانک سپه\nخريد با بن کارت\n6585\nمبلغ 8,300,000\nتاريخ 1405/10/3-8:36\nمانده 114,249,390'),
    ]);
    expect(bankAccountsOf(rows, [], []).map((a) => [a.key, accountLabel(a.number), a.balanceRial])).toEqual([
      ['SEPAH', 'حساب ۲۰۳۱', 213_918_000], ['SEPAH:card6585', 'کارت ۶۵۸۵', 114_249_390],
    ]);
    // For a بن کارت alone, and only four digits standing alone — MoneyTest.kt pins the same.
    for (const own of ['خرید با بن کارت\n6585\nمبلغ 8,300,000', 'خرید با بنکارت:\r\n ۶۵۸۵ \r\nمبلغ 8,300,000', 'خرید با بن کارت 6585\nمبلغ 8,300,000']) {
      expect(cardNoIn(own), own).toBe('card6585');
    }
    for (const other of ['خرید با کارت\n6585\nمبلغ 8,300,000', 'خرید با بن کارت\n8,300,000', 'خرید با بن کارت\n8300000',
      'خرید با بن کارت\n1405/10/3-8:36', 'خرید با بن کارت\n5000 ریال', 'انتقال به بن کارت\n6585']) {
      expect(cardNoIn(other), other).toBe('');
    }
  });

  const stated = (at: number, rial: number, account = 'SAMAN'): Txn => txn({ at, balance: rial, account });

  it('refuses one message claiming a hundred-fold jump over an anchored balance', () => {
    let accounts = bankAccountsOf([stated(1, 50_000_000), stated(2, 6_000_000_000)], [], []);
    expect(bankTotal(accounts)).toBe(50_000_000);
    accounts = bankAccountsOf([stated(1, 50_000_000), stated(2, 6_000_000_000), stated(3, 51_000_000)], [], []);
    expect(bankTotal(accounts)).toBe(51_000_000);
    // A believable jump, a small account, an unanchored start and an emptied account all still land.
    expect(bankTotal(bankAccountsOf([stated(1, 100_000_000), stated(2, 2_000_000_000)], [], []))).toBe(2_000_000_000);
    expect(bankTotal(bankAccountsOf([stated(1, 500_000), stated(2, 60_000_000)], [], []))).toBe(60_000_000);
    expect(bankTotal(bankAccountsOf([txn({ at: 1, signed: 100_000_000 }), stated(2, 1_500_000_000)], [], []))).toBe(1_500_000_000);
    expect(bankTotal(bankAccountsOf([txn({ at: 1, signed: -500_000_000, balance: 0 }), stated(2, 1_500_000_000)], [], []))).toBe(1_500_000_000);
    // The figure put right in between settles the refused one: another lone jump is refused afresh.
    accounts = bankAccountsOf([stated(1, 50_000_000), stated(2, 6_000_000_000), stated(3, 51_000_000), stated(4, 6_000_000_000)], [], []);
    expect(bankTotal(accounts)).toBe(51_000_000);
  });

  it('lets a real windfall land once the next stated balance agrees with it', () => {
    // A one-million-Toman account, a 300-million loan, a purchase stating no balance, then the loan's مانده again.
    const rows = [stated(1, 10_000_000), stated(2, 3_010_000_000), txn({ at: 3, signed: -5_000_000 }), stated(4, 3_005_000_000)];
    expect(bankTotal(bankAccountsOf(rows.slice(0, 3), [], []))).toBe(5_000_000);
    const accounts = bankAccountsOf(rows, [], []);
    expect(bankTotal(accounts)).toBe(3_005_000_000);
    expect(accounts[0]).not.toHaveProperty('pending');
  });

  it('refuses a figure past the plausibility bound, balance and all', () => {
    const accounts = bankAccountsOf([stated(1, 50_000_000), txn({ at: 2, signed: 2e17, balance: 5_000_000 })], [], []);
    expect(bankTotal(accounts)).toBe(50_000_000);
  });

  it('counts only anchored, switched-on banks, and lists the rest', () => {
    const rows = [stated(1, 50_000_000), txn({ at: 2, signed: -90_000_000, account: 'BLU' }), stated(3, 20_000_000, 'REFAH')];
    const accounts = bankAccountsOf(rows, [], ['REFAH']);
    expect(accounts.map((a) => [a.bank, a.anchored, a.disabled])).toEqual([['BLU', false, false], ['SAMAN', true, false], ['REFAH', true, true]]);
    expect(accounts.find((a) => a.bank === 'BLU')).toMatchObject({ balanceRial: -90_000_000, trusted: false, bankFa: 'بلو بانک' });
    expect(bankTotal(accounts)).toBe(50_000_000);
  });

  it('lets her figure and the bank\'s compete on time, and builds on whichever is newer', () => {
    const rows = [stated(100, 10_000_000), txn({ at: 300, signed: -1_000_000 })];
    expect(bankTotal(bankAccountsOf(rows, [anchor(200, 90_000_000)], []))).toBe(89_000_000);
    expect(bankTotal(bankAccountsOf(rows, [anchor(50, 90_000_000)], []))).toBe(9_000_000);
    expect(bankTotal(bankAccountsOf(rows, [anchor(100, 90_000_000)], []))).toBe(9_000_000);
    // A typed figure alone is an account — a bank she keeps by hand — until a message folds in.
    expect(bankAccountsOf([], [anchor(5, 7_000_000, 'SINA')], [])).toMatchObject([{ bank: 'SINA', balanceRial: 7_000_000, trusted: true, manual: true }]);
    expect(bankAccountsOf(rows, [anchor(50, 90_000_000)], [])).toMatchObject([{ manual: false }]);
    expect(bankAccountsOf([stated(10, 5_000_000)], [anchor(50, 90_000_000)], [])).toMatchObject([{ manual: false }]);
  });

  it('moves a bank kept by hand by a typed row, and leaves one whose messages are read alone', () => {
    // A typed row on a bank read from messages only says which account it was: the bank's own
    // message reports the money, so its figure stays the message's (ManualTxnTest's SAMAN).
    const read = [stated(10, 5_000_000), txn({ at: 20, signed: -1_000_000, ref: 'm:u1' })];
    expect(bankAccountsOf(read, [], [])).toMatchObject([{ bank: 'SAMAN', balanceRial: 5_000_000, manual: false }]);
    // One kept by hand moves by the row typed after its figure.
    const kept = [txn({ at: 20, signed: -1_000_000, ref: 'm:u2', account: 'SINA' })];
    expect(bankAccountsOf(kept, [anchor(5, 7_000_000, 'SINA')], [])).toMatchObject([{ bank: 'SINA', balanceRial: 6_000_000, manual: true }]);
  });

  it('never counts the echo of a message pasted twice, and never names OTHER', () => {
    const once = txn({ at: 1, signed: -1_000_000, ref: 's:a:0' });
    const echo = { ...once, ref: 's:b:0', at: 2 };
    expect(bankAccountsOf([once, echo], [], [], new Set(['s:b:0']))[0].balanceRial).toBe(-1_000_000);
    expect(bankAccountsOf([stated(1, 5, 'OTHER')], [], [])).toEqual([]);
    // A settled leg that states a balance folds as the phone folds it: saying it again changes nothing.
    const later = txn({ at: 3, signed: -2_000_000, balance: 8_000_000, ref: 's:c:0' });
    expect(bankTotal(bankAccountsOf([stated(1, 10_000_000), later], [], [], new Set(['s:c:0'])))).toBe(8_000_000);
  });

  it('starts a forgotten account again from the next message', () => {
    const forget: BalanceAnchor = { ...anchor(150, 0), id: 'forget:SAMAN', deleted: true };
    expect(bankAccountsOf([stated(100, 10_000_000)], [anchor(120, 5), forget], [])).toEqual([]);
    expect(bankAccountsOf([stated(100, 10_000_000), txn({ at: 200, signed: -1_000 })], [forget], []))
      .toMatchObject([{ balanceRial: -1_000, anchored: false }]);
  });
});

function input(o: Partial<DeriveInput>): DeriveInput {
  return {
    sources: [], manual: [], familyTxns: [], familyMembers: [], decisions: [], links: [], categories: [...BUILTIN_CATEGORIES],
    rules: [...BUILTIN_RULES], anchors: [], mineId: '', sharesSms: false, excludedBanks: [], disabledBanks: [], now: 1e12, ...o,
  };
}
const manual = (id: string, day: number, rial: number): ManualTxn =>
  ({ id, at: tehranDayStart(day) + 3_600_000, day, amountRial: rial, accountId: null, categoryId: null, merchant: '', note: '', createdAt: 0, updatedAt: 0, deleted: false });
const decided = (ref: string, kind: Decision['kind'], value: string | null, memberId = '', deleted = false): Decision =>
  ({ id: `${kind}:${ref}`, ref, kind, value, createdAt: 1, updatedAt: 1, deleted, memberId, familyRef: '' });

describe('the ledger view', () => {
  it('sets months before the start aside without losing them from the picker', () => {
    const now = Date.now();
    const today = tehranDay(now);
    const thisMonth = jalaliMonthStart(today);
    const lastMonth = jalaliMonthStart(thisMonth - 1);
    const all = input({ now, manual: [manual('salary', lastMonth + 2, 50_000_000), manual('rent', lastMonth + 3, -10_000_000), manual('bread', today, -1_000_000)] });
    const whole = ledgerView(all);
    const clean = ledgerView(all, thisMonth);
    expect(whole.entries).toHaveLength(3);
    expect(clean.entries.map((e) => e.txn.day)).toEqual([today]);
    expect(clean.review.every((e) => e.txn.day >= thisMonth)).toBe(true);
    expect(clean.health).toMatchObject({ startsOn: thisMonth, setAside: 2, transactionCount: 1 });
    expect(clean.health.months).toEqual(whole.health.months);
    expect(clean.health.months.reduce((s, [, c]) => s + c, 0)).toBe(3);
    expect(clean.allEntries).toHaveLength(3);
    expect(startingFrom(whole.entries, 0)).toBe(whole.entries);
  });

  it("leaves a bank she switched off out of her ledger, not out of a member's", () => {
    const saman = source('SAMAN', 'برداشت مبلغ 2,000,000 ریال', 10);
    const blu = source('BLU', 'برداشت مبلغ 3,000,000 ریال', 20);
    const his: FamilyTxn = { id: 'txn:him:1', ownerMemberId: 'him', sourceKind: 'sms', at: 5, day: 0, amountRial: -700, bank: 'SAMAN', merchant: '', updatedAt: 1, deleted: false, transfer: false };
    const view = ledgerView(input({ sources: [saman, blu], familyTxns: [his], disabledBanks: ['SAMAN'] }));
    expect(view.entries.map((e) => [e.txn.bank, e.txn.ref[0]])).toEqual([['BLU', 's'], ['SAMAN', 'f']]);
    expect(view.allEntries).toHaveLength(3);
  });

  it('drops a row she deleted, keeps her answers, and names who wrote what', () => {
    const s = source('SAMAN', 'برداشت مبلغ 2,000,000 ریال', 10);
    const gone = source('SAMAN', 'برداشت مبلغ 3,000,000 ریال', 20);
    const ref = `s:${s.id}:0`;
    const view = ledgerView(input({
      sources: [s, gone],
      mineId: 'me',
      familyMembers: [
        { id: 'me', name: 'سارا', sharesSms: true, avatar: '👩', updatedAt: 0, deleted: false },
        { id: 'him', name: 'علی', sharesSms: true, avatar: '👨', updatedAt: 0, deleted: false },
      ],
      decisions: [
        decided(`s:${gone.id}:0`, 'hide', '1'),
        decided(ref, 'category', 'cat_send', 'him'),
        decided(ref, 'note', 'کادوی تولد مامان', 'him'),
      ],
    }));
    expect(view.entries).toHaveLength(1);
    expect(view.entries[0]).toMatchObject({
      // An archived category still names the rows filed under it.
      categoryId: 'cat_send', categoryFa: 'انتقال وجه', needsReview: false, ownerMemberId: 'me', ownerName: 'سارا',
      ownerAvatar: '👩', categoryEditorName: 'علی', note: 'کادوی تولد مامان', noteAuthorName: 'علی', sharedWithFamily: false,
    });
    expect(view.categories.some((c) => c.id === 'cat_send')).toBe(false);
    expect(view.managedCategories.some((c) => c.id === 'cat_send')).toBe(true);
  });

  it('shares with the household exactly what the phone shares', () => {
    const s = source('SAMAN', 'برداشت مبلغ 2,000,000 ریال', 10);
    const m = manual('u1', 100, -5_000);
    const f: FamilyTxn = { id: 'txn:him:1', ownerMemberId: 'him', sourceKind: 'sms', at: 5, day: 0, amountRial: -700, bank: 'BLU', merchant: '', updatedAt: 1, deleted: false, transfer: true };
    const shared = (o: Partial<DeriveInput>) =>
      Object.fromEntries(ledgerView(input({ sources: [s], manual: [m], familyTxns: [f], ...o })).entries.map((e) => [e.txn.sourceKind + e.txn.ref[0], e.sharedWithFamily]));
    expect(shared({})).toEqual({ smss: false, manualm: false, smsf: true });
    expect(shared({ mineId: 'me' })).toEqual({ smss: false, manualm: true, smsf: true });
    expect(shared({ mineId: 'me', sharesSms: true })).toEqual({ smss: true, manualm: true, smsf: true });
    expect(shared({ mineId: 'me', sharesSms: true, excludedBanks: ['SAMAN'] })).toEqual({ smss: false, manualm: true, smsf: true });
    // A member's transfer flag rides across: it is out of every total here too.
    const view = ledgerView(input({ familyTxns: [f] }));
    expect(view.entries[0]).toMatchObject({ transfer: true, ownerMemberId: 'him' });
  });

  it("takes a member's transfer flag as their word, never this browser's own pairing", () => {
    // He filed a payment to her as spending, a verdict that stays on his phone. Re-paired here
    // with her deposit, it left خرج on her side alone, and the household read lower here.
    const sent: FamilyTxn = { id: 'txn:him:2', ownerMemberId: 'him', sourceKind: 'sms', at: 100_000, day: tehranDay(100_000), amountRial: -50_000_000, bank: 'SAMAN', merchant: '', updatedAt: 1, deleted: false, transfer: false };
    const received = source('BLU', 'واریز مبلغ 50,000,000 ریال', 130_000);
    const transfers = (f: FamilyTxn) =>
      Object.fromEntries(ledgerView(input({ sources: [received], familyTxns: [f], mineId: 'me' })).entries.map((e) => [e.txn.ref[0], e.transfer]));
    expect(transfers(sent)).toEqual({ f: false, s: true });
    expect(transfers({ ...sent, transfer: true })).toEqual({ f: true, s: true });
  });

  it('asks about the biggest first, and never about a transfer or a duplicate', () => {
    const view = ledgerView(input({
      sources: [
        source('SAMAN', 'برداشت مبلغ 2,000,000 ریال', 10), source('SAMAN', 'برداشت مبلغ 9,000,000 ریال', 20),
        source('SAMAN', 'برداشت مبلغ 50,000,000 ریال', 100_000), source('BLU', 'واریز مبلغ 50,000,000 ریال', 130_000),
      ],
    }));
    expect(view.review.map((e) => e.txn.amountRial)).toEqual([9_000_000, 2_000_000]);
    expect(view.entries.filter((e) => e.transfer)).toHaveLength(2);
    expect(view.links).toHaveLength(1);
  });

  it('keeps a deleted row\'s echo hidden and its transfer partner a transfer', () => {
    const body = 'برداشت مبلغ 1,000,000 ریال\nشماره پیگیری 771205';
    const purchase = source('SAMAN', body, 10);
    const echo = source('SAMAN', body, 60_010);
    const sent = source('SAMAN', 'برداشت مبلغ 50,000,000 ریال', 100_000);
    const received = source('BLU', 'واریز مبلغ 50,000,000 ریال', 130_000);
    const sources = [purchase, echo, sent, received];
    const byId = (view: ReturnType<typeof ledgerView>) => new Map(view.entries.map((e) => [e.txn.srcHash, e]));
    const before = byId(ledgerView(input({ sources })));
    expect(before.get(echo.id)!.duplicate).toBe(true);
    expect(before.get(received.id)!.transfer).toBe(true);
    const after = byId(ledgerView(input({
      sources, decisions: [decided(`s:${purchase.id}:0`, 'hide', '1'), decided(`s:${sent.id}:0`, 'hide', '1')],
    })));
    expect([...after.keys()]).toEqual([received.id]);
    expect(after.get(received.id)!.transfer).toBe(true);
  });

  it('folds two messages at one moment in the order she pasted them, not by hash', () => {
    // A purchase and its fee under the same printed minute: whichever came in last is what the account holds.
    const purchase = source('SAMAN', 'خرید مبلغ 2,000,000 ریال\nمانده 50,000,000 ریال', 1_000);
    const fee = source('SAMAN', 'کارمزد مبلغ 5,000 ریال\nمانده 49,995,000 ریال', 1_000);
    const pasted = (first: Source, second: Source) =>
      ledgerView(input({ sources: [{ ...first, ingestedAt: 10 }, { ...second, ingestedAt: 20 }] })).bankTotalRial;
    expect(pasted(purchase, fee)).toBe(49_995_000);
    expect(pasted(fee, purchase)).toBe(50_000_000);
  });

  it('files a pasted message by the channel it names', () => {
    const view = ledgerView(input({ sources: [source('MELLAT', 'برداشت از خودپرداز مبلغ 2,000,000 ریال', 10)] }));
    expect(view.entries[0]).toMatchObject({ categoryId: 'cat_cash', needsReview: false });
  });
});

describe('filing the whole backlog', () => {
  const waiting = (signed: number | null, categoryId = CAT_UNCATEGORISED): LedgerEntry => ({
    txn: txn({ at: 1, signed }), categoryId, categoryFa: '', confidence: 0, needsReview: true, duplicate: false, transfer: false,
    ownerMemberId: '', ownerName: '', ownerAvatar: '', categoryEditorName: '', note: '', noteAuthorName: '', sharedWithFamily: true,
  });

  it('keeps a suggestion, and files everything else under «سایر»', () => {
    const suggested = waiting(-4_500_000, CAT_SHOPPING_ID);
    const out = waiting(-4_500_000);
    const inflow = waiting(4_000_000);
    const unknown = waiting(null);
    const plan = autoFilePlan([suggested, out, inflow, unknown]);
    expect(plan).toMatchObject({ total: 4, suggested: 1, other: 3 });
    expect(plan.assignments.map(([, c]) => c)).toEqual([CAT_SHOPPING_ID, CAT_OTHER, CAT_OTHER, CAT_OTHER]);
    expect(autoFilePlan([])).toMatchObject({ total: 0, assignments: [] });
  });
});

describe('ledger actions', () => {
  let state: typeof import('../src/state');
  let derived: typeof import('../src/derived');
  let ledger: typeof import('../src/ledger');
  beforeEach(async () => {
    vi.resetModules();
    globalThis.indexedDB = new IDBFactory();
    state = await import('../src/state');
    derived = await import('../src/derived');
    ledger = await import('../src/ledger');
    (await import('../src/rules')).seedBuiltins(1);
  });
  const entry = (ref: string): LedgerEntry => derived.ledger().allEntries.find((e) => e.txn.ref === ref)!;

  it('stores a pasted message once, and refuses a one-time code', async () => {
    const first = await ledger.addPastedSms('بانک سامان\nبرداشت مبلغ 2,000,000 ریال\n1405/5/1 11:26', 'SAMAN');
    const again = await ledger.addPastedSms('بانک سامان\nبرداشت مبلغ 2,000,000 ریال\n1405/5/1 11:26\n', 'SAMAN');
    expect(again!.id).toBe(first!.id);
    expect(first!.at).toBe(tehranDayStart(jalaliDay(1405, 5, 1)) + (11 * 60 + 26) * 60_000);
    expect(state.rows('sources')).toHaveLength(1);
    expect(state.pref('lastPasteBank')).toBe('SAMAN');
    expect(await ledger.addPastedSms('رمز پویا: 482139\nخرید مبلغ 1,250,000 ریال', 'SAMAN')).toBeNull();
    expect(derived.ledger().entries).toHaveLength(1);
  });

  it('stores an undated message once however late it is pasted again', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000_000_000);
    const first = await ledger.addPastedSms('برداشت مبلغ 3,000,000 ریال', 'SAMAN');
    clock.mockReturnValue(1_000_090_000_000);
    const again = await ledger.addPastedSms('  برداشت مبلغ 3,000,000 ریال\n', 'SAMAN');
    clock.mockRestore();
    expect(again).toEqual(first);
    expect(state.rows('sources')).toHaveLength(1);
    // The same words from another bank are another message.
    expect((await ledger.addPastedSms('برداشت مبلغ 3,000,000 ریال', 'BLU'))!.id).not.toBe(first!.id);
  });

  it('folds two pasted messages by when the bank stamped them, not the order they were pasted', async () => {
    // صادرات's pair the wrong way round: the later purchase's مانده is what the account holds.
    const pos = 'پايانه فروش: 4,100,000- حساب: 27007 مانده:28,103,090 0503 - 17:06';
    const paya = 'پايا: 1,479,680+ حساب: 27007 مانده: 32,203,090 0503 - 13:04';
    await ledger.addPastedSms(pos, 'SADERAT');
    await ledger.addPastedSms(paya, 'SADERAT');
    expect(derived.ledger().bankTotalRial).toBe(28_103_090);
    // Both at once is refused rather than read as one row.
    expect(await ledger.addPastedSms(`${pos}\n${paya}`, 'SADERAT')).toBeNull();
    expect(state.rows('sources')).toHaveLength(2);
  });

  it("stores a shortcut's bundle by its senders, once however often it is pasted", async () => {
    const body = (id: string): string => cases().find((c) => c.id === id)!.body.join('\n');
    const bundle = [
      `#muchtoman 6104 2026-10-03T14:22:05+03:30\n${body('mellat-6104-withdrawal-with-balance')}`,
      `#muchtoman +98 9870 0719\n${body('saderat-paya-deposit-trailing-plus')}`,
      `#muchtoman 0999 992 0000\n${body('rejected-otp-from-a-real-bank-number')}`,
      `#muchtoman Foo\n${body('mellat-6104-interest-deposit')}`,
    ].join('\n');
    const records = readBundle(bundle)!;
    expect(await ledger.addPastedBundle(records, bankOf)).toBe(2);
    const sources = state.rows('sources');
    expect(sources.map((s) => s.bank).sort()).toEqual(['MELLAT', 'SADERAT']);
    // When the Shortcut saw it arrive, not when it was pasted.
    expect(sources.find((s) => s.bank === 'MELLAT')!.at).toBe(Date.parse('2026-10-03T14:22:05+03:30'));
    // The same bundle again adds nothing; her answer for the sender the table lacks adds its one.
    expect(await ledger.addPastedBundle(records, bankOf)).toBe(0);
    expect(await ledger.addPastedBundle(records, (s) => bankOf(s) ?? (s === 'Foo' ? 'MELLAT' : null))).toBe(1);
    expect(await ledger.addPastedBundle(records, (s) => bankOf(s) ?? 'MELLAT')).toBe(0);
    expect(state.rows('sources')).toHaveLength(3);
    expect(derived.ledger().entries).toHaveLength(3);
  });

  it('files one row, and «همیشه» files every one like it', async () => {
    const a = await ledger.addPastedSms('برداشت مبلغ 2,000,000 ریال', 'SAMAN', 1000);
    const b = await ledger.addPastedSms('برداشت مبلغ 7,000,000 ریال', 'SAMAN', 900_000);
    derived.setMineId('me');
    ledger.categorise(entry(`s:${a!.id}:0`), 'cat_health', true);
    const filed = entry(`s:${b!.id}:0`);
    expect(filed).toMatchObject({ categoryId: 'cat_health', needsReview: false });
    const rule = state.rows('rules').find((r) => !r.builtin)!;
    expect(rule).toMatchObject({ pAddrKey: 'SAMAN', pBank: 'SAMAN', pDirection: 'out', pChannel: null, originRef: `s:${a!.id}:0` });
    const d = state.row('decisions', `category:s:${a!.id}:0`)!;
    expect(d).toMatchObject({ value: 'cat_health', memberId: 'me', familyRef: expect.stringMatching(/^txn:me:/) });
    // Monotonic: a stamp from a clock running ahead is never gone back under.
    const ahead = Date.now() + 1e9;
    state.put('decisions', { ...d, updatedAt: ahead });
    ledger.categorise(entry(`s:${a!.id}:0`), 'cat_dining', false);
    expect(state.row('decisions', `category:s:${a!.id}:0`)!.updatedAt).toBe(ahead + 1);
  });

  it('rejects the transfer link when one leg is refiled as spending, and not when it is filed as a transfer', async () => {
    const out = await ledger.addPastedSms('برداشت مبلغ 50,000,000 ریال', 'SAMAN', 100_000);
    const into = await ledger.addPastedSms('واریز مبلغ 50,000,000 ریال', 'BLU', 130_000);
    const [outRef, inRef] = [`s:${out!.id}:0`, `s:${into!.id}:0`];
    expect(entry(outRef).transfer && entry(inRef).transfer).toBe(true);
    ledger.categorise(entry(outRef), 'cat_transfer', false);
    expect(state.rows('links')).toHaveLength(0);
    ledger.categorise(entry(outRef), 'cat_groceries', false);
    expect(state.rows('links')).toMatchObject([{ kind: 'transfer', verdict: 'rejected' }]);
    expect(entry(outRef)).toMatchObject({ transfer: false, categoryId: 'cat_groceries' });
    expect(entry(inRef)).toMatchObject({ transfer: false, categoryId: CAT_UNCATEGORISED });
  });

  it('files the whole deck with rising stamps', async () => {
    await ledger.addPastedSms('برداشت مبلغ 2,000,000 ریال', 'SAMAN', 1000);
    await ledger.addPastedSms('واریز مبلغ 7,000,000 ریال', 'SAMAN', 900_000);
    ledger.categoriseAll(autoFilePlan(derived.ledger().review).assignments);
    expect(derived.ledger().review).toEqual([]);
    const stamps = state.rows('decisions').map((d) => d.updatedAt);
    expect(new Set(stamps).size).toBe(2);
  });

  it('keeps a note to two hundred characters, and takes a blank one back', async () => {
    const s = await ledger.addPastedSms('برداشت مبلغ 2,000,000 ریال', 'SAMAN', 1000);
    const ref = `s:${s!.id}:0`;
    ledger.setNote(entry(ref), `  ${'ن'.repeat(250)}  `);
    expect(entry(ref).note).toHaveLength(200);
    ledger.setNote(entry(ref), '   ');
    expect(entry(ref).note).toBe('');
    expect(state.row('decisions', `note:${ref}`)!.deleted).toBe(true);
  });

  it('adds a typed row with its answers, and refuses nothing at all', () => {
    ledger.addManualTxn(0, 'cat_health', 'x', '', Date.now());
    expect(state.rows('manual')).toHaveLength(0);
    ledger.addManualTxn(-3_000_000, 'cat_health', '  داروخانه  ', 'سرماخوردگی', Date.now());
    const [row] = derived.ledger().entries;
    expect(row).toMatchObject({ categoryId: 'cat_health', note: 'سرماخوردگی', needsReview: false });
    expect(row.txn).toMatchObject({ merchant: 'داروخانه', signedRial: -3_000_000, sourceKind: 'manual' });
  });

  it('deletes and restores her own rows, and never another member\'s', async () => {
    const s = await ledger.addPastedSms('برداشت مبلغ 2,000,000 ریال', 'SAMAN', 1000);
    ledger.addManualTxn(-5_000, null, '', '', 2000);
    const pasted = entry(`s:${s!.id}:0`);
    const typed = derived.ledger().entries.find((e) => e.txn.sourceKind === 'manual')!;
    ledger.deleteTxn(pasted);
    ledger.deleteTxn(typed);
    expect(derived.ledger().entries).toEqual([]);
    expect(state.rows('sources')).toHaveLength(1);
    ledger.restoreTxn(pasted.txn.ref);
    ledger.restoreTxn(typed.txn.ref);
    expect(derived.ledger().entries).toHaveLength(2);
    state.put('familyTxns', { id: 'txn:him:1', ownerMemberId: 'him', sourceKind: 'sms', at: 5, day: 0, amountRial: -700, bank: 'BLU', merchant: '', updatedAt: 1, deleted: false, transfer: false });
    ledger.deleteTxn(entry(familyLocalRef('txn:him:1')));
    expect(derived.ledger().entries).toHaveLength(3);
  });

  it('moves a typed row to another day, keeping its minute, and never into tomorrow', () => {
    const today = tehranDay(Date.now());
    ledger.addManualTxn(-5_000, null, '', '', tehranDayStart(today) + 14 * 3_600_000 + 3 * 60_000);
    const typed = derived.ledger().entries[0];
    ledger.editTxn(typed, null, today - 3, null);
    expect(derived.ledger().entries[0].txn).toMatchObject({ day: today - 3, at: tehranDayStart(today - 3) + (14 * 60 + 3) * 60_000 });
    ledger.editTxn(derived.ledger().entries[0], null, today + 5, null);
    expect(derived.ledger().entries[0].txn.day).toBe(today);
  });

  it('teaches a filed row\'s category when the switch is flipped after the pick, and takes it back', () => {
    ledger.addManualTxn(-5_000, 'cat_dining', 'کافه لمیز', '', Date.now());
    const filed = derived.ledger().entries[0];
    ledger.learnSimilarNow(filed, true);
    expect(state.rows('rules').filter((r) => r.originRef === filed.txn.ref && !r.deleted)).toMatchObject([{ categoryId: 'cat_dining' }]);
    ledger.learnSimilarNow(derived.ledger().entries[0], false);
    expect(state.rows('rules').filter((r) => r.originRef === filed.txn.ref && !r.deleted)).toEqual([]);
  });

  it('turns a pasted deposit read as a spend by her answer, and back', async () => {
    // No مانده to measure it by, so only her answer can say it came in.
    await ledger.addPastedSms('بانک سامان\nانتقال وجه مبلغ 700,000 ریال', 'SAMAN', Date.now() - 86_400_000);
    const read = derived.ledger().entries[0];
    expect(read.txn.signedRial).toBe(-700_000);
    ledger.editTxn(read, null, null, null, 'in');
    expect(derived.ledger().entries[0]).toMatchObject({ edited: true, txn: { direction: 'in', signedRial: 700_000 } });
    ledger.revertTxnEdits(derived.ledger().entries[0]);
    expect(derived.ledger().entries[0]).toMatchObject({ edited: false, txn: { direction: 'out', signedRial: -700_000 } });
  });

  it('corrects a figure over the row, and splits it into parts every total counts', async () => {
    const today = tehranDay(Date.now());
    ledger.addManualTxn(-60_000_000, 'cat_groceries', '', '', tehranDayStart(today) + 60_000);
    const typed = derived.ledger().entries[0];
    ledger.editTxn(typed, 50_000_000, null, null);
    const fixed = derived.ledger().entries[0];
    expect(fixed).toMatchObject({ edited: true, txn: { amountRial: 50_000_000, signedRial: -50_000_000 } });
    // Parts that do not add up to the row are refused whole.
    expect(ledger.splitTxn(fixed, [['cat_groceries', 40_000_000], ['cat_sweets', 20_000_000]])).toBe(false);
    expect(ledger.splitTxn(fixed, [['cat_sweets', 20_000_000], ['cat_groceries', 30_000_000]])).toBe(true);
    const split = derived.ledger().entries[0];
    expect(split.categoryId).toBe('cat_groceries');
    expect(split.split?.map((p) => [p.categoryId, p.rial])).toEqual([['cat_sweets', 20_000_000], ['cat_groceries', 30_000_000]]);
    const { ReportRange, periodReport, reportMonthOf } = await import('../src/reports');
    const month = reportMonthOf(today);
    const report = periodReport(derived.ledger().entries, new ReportRange(month, month));
    expect(report.transactions).toBe(1);
    expect(report.spentRial).toBe(50_000_000);
    expect(report.spendingByCategory.length).toBe(2);
    // One category is the row whole again, and the figure goes back to what was typed.
    ledger.categorise(split, 'cat_dining', false);
    expect(derived.ledger().entries[0].split).toEqual([]);
    ledger.revertTxnEdits(derived.ledger().entries[0]);
    expect(derived.ledger().entries[0]).toMatchObject({ edited: false, txn: { amountRial: 60_000_000 } });
  });

  it('adds, renames and archives categories without touching a filed row', () => {
    const gym = ledger.addCategory(' باشگاه ', 'expense', 'DOTS');
    expect(derived.ledger().categories.some((c) => c.id === gym.id && c.nameFa === 'باشگاه')).toBe(true);
    ledger.editCategory(state.row('categories', 'cat_groceries')!, 'بقالی', 'BASKET');
    expect(derived.ledger().marks['بقالی']).toBe('BASKET');
    ledger.toggleCategoryArchived(gym);
    expect(derived.ledger().categories.some((c) => c.id === gym.id)).toBe(false);
    expect(state.row('categories', gym.id)!.updatedAt).toBe(gym.updatedAt);
  });

  it('moves a bank she keeps by hand by the rows she types against it, and nothing else', () => {
    ledger.setBankBalance('BLU', 20_000_000);
    const after = Date.now() + 1;
    ledger.addManualTxn(-3_000_000, 'cat_health', '', '', after, 'BLU');
    // Cash, and a row from before her figure — already inside it.
    ledger.addManualTxn(-1_000_000, 'cat_health', '', '', after);
    ledger.addManualTxn(-5_000_000, 'cat_health', '', '', after - 60_000, 'BLU');
    expect(derived.ledger().bankTotalRial).toBe(17_000_000);
    expect(derived.bankAccountsView()).toMatchObject([{ bank: 'BLU', manual: true }]);
    const typed = () => derived.ledger().entries.find((e) => e.txn.accountId === 'BLU' && e.txn.at === after)!;
    // Worked out, not stepped: a corrected figure and a deleted row both land as a new one does.
    ledger.editTxn(typed(), 4_000_000, null, null);
    expect(derived.ledger().bankTotalRial).toBe(16_000_000);
    ledger.deleteTxn(typed());
    expect(derived.ledger().bankTotalRial).toBe(20_000_000);
  });

  it('keeps her balances, forgets one on request, and switches banks out of the total', async () => {
    await ledger.addPastedSms('برداشت مبلغ 1,000,000 ریال\nمانده 50,000,000 ریال', 'SAMAN', 1000);
    expect(derived.ledger().bankTotalRial).toBe(50_000_000);
    ledger.setBankBalance('BLU', 20_000_000);
    expect(derived.ledger().bankTotalRial).toBe(70_000_000);
    ledger.toggleBankDisabled('BLU');
    expect(derived.ledger().bankTotalRial).toBe(50_000_000);
    expect(derived.bankAccountsView().find((a) => a.bank === 'BLU')!.disabled).toBe(true);
    ledger.toggleBankDisabled('BLU');
    ledger.forgetAccount('BLU');
    expect(derived.bankAccountsView().map((a) => a.bank)).toEqual(['SAMAN']);
    ledger.setLedgerStartsOn(tehranDay(Date.now()));
    expect(derived.ledger().entries).toEqual([]);
    expect(derived.ledger().bankTotalRial).toBe(50_000_000);
    await state.settled();
  });
});

/** BankCaptionTest.kt: what the accounts sheet, a bank's page and the bank row on دارایی say. */
describe('bank captions', () => {
  const now = 1_800_000_000_000;
  const DAY = 86_400_000;
  const daysAgo = (days: number): number => now - days * DAY - 60_000;
  const read: BankAccountView = {
    key: 'MELLAT', bank: 'MELLAT', number: '', bankFa: 'بانک ملت', mask: '', balanceRial: 10_000, updatedAt: daysAgo(2),
    anchored: true, inferred: false, trusted: true, disabled: false, manual: false,
  };
  const manual: BankAccountView = { ...read, key: 'SAMAN', bank: 'SAMAN', manual: true };

  it("goes quiet at the quiet note's five days, for a bank read from its messages", () => {
    expect(bankStaleDays({ ...read, updatedAt: daysAgo(QUIET_AFTER_DAYS - 1) }, now)).toBeNull();
    expect(bankStaleDays({ ...read, updatedAt: daysAgo(5) }, now)).toBe(5);
    expect(bankCaptionFa({ ...read, updatedAt: daysAgo(8) }, now)).toEqual(['۸ روزه پیامی ازش ندیدیم']);
    expect(bankCaptionFa(read, now)).toEqual(['۲ روز پیش']);
  });

  it('is never quiet when out of the total, kept by hand, or never updated', () => {
    const old = daysAgo(40);
    expect(bankStaleDays({ ...read, updatedAt: old, disabled: true }, now)).toBeNull();
    expect(bankCaptionFa({ ...read, updatedAt: old, disabled: true }, now)).toEqual(['۴۰ روز پیش', 'خاموش']);
    expect(bankCaptionFa({ ...read, updatedAt: old, anchored: false, trusted: false }, now)).toEqual(['۴۰ روز پیش', 'توی جمع حساب نشده']);
    expect(bankStaleDays({ ...manual, updatedAt: old }, now)).toBeNull();
    expect(bankCaptionFa({ ...manual, updatedAt: old }, now)).toEqual(['۴۰ روز پیش', 'دستی']);
    expect(bankStaleDays({ ...read, updatedAt: 0 }, now)).toBeNull();
  });

  it('names which account and a figure to check', () => {
    expect(bankCaptionFa({ ...read, number: '1234', updatedAt: daysAgo(6), inferred: true, trusted: false }, now))
      .toEqual([accountLabel('1234'), '۶ روزه پیامی ازش ندیدیم', 'نیاز به بررسی']);
    expect(accountLabel('1234')).toBe('حساب ۱۲۳۴');
  });

  it('counts the quiet ones on دارایی after the guesses and before the switched off', () => {
    const quiet: BankAccountView = { ...read, key: 'SAMAN', bank: 'SAMAN', updatedAt: daysAgo(9) };
    expect(bankCountNoteFa([read, { ...manual, updatedAt: daysAgo(30) }], now)).toBe('۲ حساب');
    expect(bankCountNoteFa([read, quiet], now)).toBe('۲ حساب  •  ۱ قدیمی');
    expect(bankCountNoteFa([{ ...read, inferred: true, trusted: false }, quiet], now)).toBe('۲ حساب  •  نیاز به بررسی');
    expect(bankCountNoteFa([read, { ...quiet, disabled: true }], now)).toBe('۱ حساب  •  ۱ خاموش');
  });

  it('says what the switch takes away', () => {
    expect(bankSwitchFa(false)).toBe('خاموشش کنی، نه موجودیش توی جمع میاد نه تراکنش‌هاش توی دفتر.');
    expect(bankSwitchFa(true)).toBe('خاموشش کنی، موجودیش توی جمع نمیاد.');
  });
});
