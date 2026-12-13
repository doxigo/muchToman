import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BACKUP_MAGIC, BackupError, backupPassphraseProblem, gunzip, gzip, openBackup, restoredSnapshot, sealBackup,
} from '../src/backup';
import type { BrowserPayload } from '../src/backup';
import { newCheque, openCheques } from '../src/cheques';
import { installmentLoan, installmentPaymentRial, newInstallment } from '../src/installments';
import { jalaliDay } from '../src/jalali';

// The real 600k rounds would make each case a second or two; the header carries the count, so a
// small one exercises the same path.
const ROUNDS = 1000;
const payload: BrowserPayload = {
  pwa: 1,
  prefs: { name: 'مریم', themeMode: 'DARK' },
  tables: { sources: [{ id: 'a', bank: 'MELLAT', body: 'برداشت ۱۰۰٬۰۰۰', at: 1, ingestedAt: 2 }] },
};
const fault = async (p: Promise<unknown>): Promise<string> => {
  try { await p; return 'none'; } catch (e) { return e instanceof BackupError ? e.fault : `other: ${e}`; }
};
const headerOf = (bytes: Uint8Array): string => {
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(6);
  return new TextDecoder().decode(bytes.slice(10, 10 + len));
};
/** An envelope with this header and junk after it — enough for every pre-decrypt check. */
function envelope(header: string | Uint8Array, tail = 32): Uint8Array<ArrayBuffer> {
  const h = typeof header === 'string' ? new TextEncoder().encode(header) : header;
  const out = new Uint8Array(10 + h.length + tail);
  out.set(new TextEncoder().encode(BACKUP_MAGIC));
  new DataView(out.buffer).setUint32(6, h.length);
  out.set(h, 10);
  return out;
}
const header = (over: Record<string, unknown> = {}) => JSON.stringify({
  formatVersion: 1, createdAt: 1, kdf: { algo: 'PBKDF2WithHmacSHA256', iterations: ROUNDS, saltB64: 'AAAAAAAAAAAAAAAAAAAAAA==' },
  cipher: { algo: 'AES/GCM/NoPadding', ivB64: 'AAAAAAAAAAAAAAAA' }, ...over,
});

describe('the .mtbak envelope', () => {
  it('round-trips, in Export.kt\'s layout and kotlinx\'s header shape', async () => {
    const sealed = await sealBackup(payload, 'secret-1', 1_750_000_000_000, 0, ROUNDS);
    expect(new TextDecoder().decode(sealed.slice(0, 6))).toBe('MTBAK1');
    expect(headerOf(sealed)).toMatch(
      /^\{"formatVersion":1,"createdAt":1750000000000,"kdf":\{"algo":"PBKDF2WithHmacSHA256","iterations":1000,"saltB64":"[A-Za-z0-9+/]{22}=="\},"cipher":\{"algo":"AES\/GCM\/NoPadding","ivB64":"[A-Za-z0-9+/]{16}"\}\}$/,
    );
    const opened = await openBackup(sealed, 'secret-1');
    expect(opened.payload).toEqual(payload);
    expect(opened.header.createdAt).toBe(1_750_000_000_000);
  });

  it('refuses a short passphrase at sealing', async () => {
    await expect(sealBackup(payload, '12345', 1, 0, ROUNDS)).rejects.toThrow();
  });

  it('asks eight characters of a new passphrase, ten when it is only digits', async () => {
    expect(backupPassphraseProblem('1234567')).not.toBeNull();
    expect(backupPassphraseProblem('abcdefgh')).toBeNull();
    expect(backupPassphraseProblem('123456789')).not.toBeNull();
    expect(backupPassphraseProblem('123456789')).not.toBe(backupPassphraseProblem('1234567'));
    expect(backupPassphraseProblem('۱۲۳۴۵۶۷۸۹')).not.toBeNull();
    expect(backupPassphraseProblem('1234567890')).toBeNull();
    expect(backupPassphraseProblem('1234567a')).toBeNull();
    await expect(sealBackup(payload, '123456789', 1, 0, ROUNDS)).rejects.toThrow();
  });

  it('says one thing for a wrong passphrase and a damaged body', async () => {
    const sealed = await sealBackup(payload, 'secret-1', 1, 0, ROUNDS);
    expect(await fault(openBackup(sealed, 'secret-2'))).toBe('WRONG_PASSPHRASE_OR_CORRUPT');
    const flipped = sealed.slice(); flipped[flipped.length - 20] ^= 1;
    expect(await fault(openBackup(flipped, 'secret-1'))).toBe('WRONG_PASSPHRASE_OR_CORRUPT');
  });

  it('authenticates the plaintext header: an edited createdAt fails like a wrong key', async () => {
    const sealed = await sealBackup(payload, 'secret-1', 1_750_000_000_000, 0, ROUNDS);
    const text = headerOf(sealed);
    const edited = sealed.slice();
    edited.set(new TextEncoder().encode(text.replace('1750000000000', '1750000000001')), 10);
    expect(await fault(openBackup(edited, 'secret-1'))).toBe('WRONG_PASSPHRASE_OR_CORRUPT');
  });

  it('judges the envelope before the passphrase', async () => {
    expect(await fault(openBackup(new TextEncoder().encode('MTBAK'), 'x'))).toBe('NOT_A_BACKUP');
    expect(await fault(openBackup(envelope(header()).map((b, i) => (i === 0 ? 0 : b)), 'x'))).toBe('NOT_A_BACKUP');
    expect(await fault(openBackup(envelope('{not json'), 'x'))).toBe('NOT_A_BACKUP');
    expect(await fault(openBackup(envelope(header({ formatVersion: 2 })), 'x'))).toBe('NEWER_FORMAT');
    expect(await fault(openBackup(envelope(header({ cipher: { algo: 'AES/CBC', ivB64: 'AAAAAAAAAAAAAAAA' } })), 'x'))).toBe('NOT_A_BACKUP');
    expect(await fault(openBackup(envelope(header(), 8), 'x'))).toBe('NOT_A_BACKUP');
  });

  it('holds the reader\'s limits: header size and KDF work', async () => {
    expect(await fault(openBackup(envelope(new Uint8Array(64 * 1024 + 1).fill(32)), 'x'))).toBe('NOT_A_BACKUP');
    const greedy = header({ kdf: { algo: 'PBKDF2WithHmacSHA256', iterations: 10_000_001, saltB64: 'AAAAAAAAAAAAAAAAAAAAAA==' } });
    expect(await fault(openBackup(envelope(greedy), 'x'))).toBe('NOT_A_BACKUP');
  });

  it.runIf(process.env.MT_TRANSFER_TEST === '1')('opens a real Android export including balances', async () => {
    const bytes = new Uint8Array(readFileSync('../app/build/interop/transfer.mtbak'));
    const { payload } = await openBackup(bytes, 'secret-1');
    const { bankAccountsOf, manualToRow } = await import('../src/derived');
    const accounts = bankAccountsOf(payload.tables.manual!.map(manualToRow), payload.tables.anchors!, []);
    expect(accounts.find((a) => a.bank === 'MELLAT')?.balanceRial).toBe(900);
    expect(payload.tables.decisions?.[0].id).toBe('note:m:purchase');
    expect(payload.tables.manual?.find((m) => m.id === 'purchase')).toMatchObject({ id: 'purchase', amountRial: -1234, deleted: false });
    expect(payload.tables.anchors?.find((a) => a.accountId === 'SAMAN')).toMatchObject({ accountId: 'SAMAN', balanceRial: 123 });
    expect(payload.prefs.holdings?.[0]).toMatchObject({ typeId: 'usd', amount: 25, excluded: false });
    expect(payload.tables).not.toHaveProperty('publications');
    expect(payload.prefs).not.toHaveProperty('lockEnabled');
  });

  it('opens the optional browser copy in an Android envelope without opening its SQLite bytes', async () => {
    const file = await sealBackup({ durableDbB64: 'ZGI=', prefs: {}, portable: payload }, 'secret-1', 42, 1, ROUNDS);
    expect((await openBackup(file, 'secret-1')).payload).toEqual(payload);
  });

  it('restores a 1.5.4 transfer without importing its retired preferences', async () => {
    const prefs = { ...payload.prefs, fullAmounts: true, analysisSettings: 'old', refundLinks: 'old' };
    const portable = { ...payload, prefs };
    const file = await sealBackup({ durableDbB64: 'ZGI=', portable }, 'secret-1', 42, 1050400, ROUNDS);
    const current = { prefs: { name: '', refundLinks: 'local' }, tables: {} };
    const restored = restoredSnapshot((await openBackup(file, 'secret-1')).payload, current);
    expect(restored.prefs).toEqual({ ...payload.prefs, fullAmounts: true, refundLinks: 'local' });
    expect(restored.tables.sources).toEqual(payload.tables.sources);
  });

  it('keeps forgotten Android accounts out of the total even when an old anchor remains', async () => {
    const portable = { pwa: 1, prefs: {}, accountKeys: [], tables: { anchors: [
      { id: 'old', accountId: 'SAMAN', at: 1, balanceRial: 987, deleted: false },
    ] } };
    const file = await sealBackup({ durableDbB64: 'ZGI=', portable }, 'secret-1', 42, 1, ROUNDS);
    const { tables } = (await openBackup(file, 'secret-1')).payload;
    const { bankAccountsOf } = await import('../src/derived');
    expect(bankAccountsOf([], tables.anchors!, [])).toEqual([]);
  });

  it('does not forward a foreign shared goal to this household', () => {
    const goal = { ...newCheque('x', 'چک', 100, 1, 'MELLAT', 1)!, shared: true, ownerMemberId: 'old', editedByMemberId: 'old' };
    const next = restoredSnapshot({ pwa: 1, prefs: {}, tables: { goals: [goal] } }, { prefs: {}, tables: {} }, true);
    expect(next.tables.goals?.[0]).toMatchObject({ shared: false, ownerMemberId: '', editedByMemberId: '' });
  });

  it('caps what a payload may inflate to', async () => {
    const packed = await gzip(new Uint8Array(4096));
    expect((await gunzip(packed, 4096)).length).toBe(4096);
    await expect(gunzip(packed, 4095)).rejects.toThrow('payload too large');
  });

  it('refuses a payload a restore could not write whole, before anything is touched', async () => {
    const shapes: object[] = [
      { pwa: 1, prefs: {}, tables: null },
      { pwa: 1, prefs: {}, tables: { sources: {} } },
      { pwa: 1, prefs: {}, tables: { sources: [{ bank: 'MELLAT' }] } },
      { pwa: 1, prefs: [], tables: {} },
      { pwa: 1, prefs: {}, tables: { manual: [{ id: 'm', day: 1, at: 1, note: '', amountRial: -1 }] } },
      { pwa: 1, prefs: {}, tables: { sources: [{ id: 's', bank: 'SAMAN', at: 1 }] } },
      { pwa: 1, prefs: {}, tables: { manual: [{ id: 'm', amountRial: Number.MAX_SAFE_INTEGER + 1 }] } },
      { pwa: 1, prefs: {}, tables: { manual: [{ id: 'm' }, { id: 'm' }] } },
      JSON.parse('{"pwa":1,"prefs":{"__proto__":{"lockEnabled":true}},"tables":{}}'),
    ];
    for (const shape of shapes) {
      expect(await fault(openBackup(await sealBackup(shape, 'secret-1', 1, 0, ROUNDS), 'secret-1'))).toBe('NOT_A_BACKUP');
    }
  });

  it('names a phone\'s backup instead of failing mute', async () => {
    const phone = await sealBackup({ prefs: {}, durableDbB64: 'U1FMaXRlIGZvcm1hdCAz' }, 'secret-1', 1, 1020500, ROUNDS);
    expect(headerOf(phone)).toContain('"appVersionCode":1020500');
    expect(await fault(openBackup(phone, 'secret-1'))).toBe('ANDROID_BACKUP');
  });
});

describe('what a restore keeps', () => {
  it('carries cheques through the file as goal rows, and a file from before them restores with none', async () => {
    const open = newCheque('c1', 'اجاره', 500_000_000, jalaliDay(1405, 9, 15), 'MELLAT', 1)!;
    const passed = { ...newCheque('c2', '', 70_000_000, jalaliDay(1405, 7, 1), 'SAMAN', 1)!, endsOn: jalaliDay(1405, 7, 1) };
    const sealed = await sealBackup({ ...payload, tables: { ...payload.tables, goals: [open, passed] } }, 'secret-1', 1, 0, ROUNDS);
    const restored = restoredSnapshot((await openBackup(sealed, 'secret-1')).payload, { prefs: {}, tables: {} });
    expect(restored.tables.goals).toEqual([open, passed]);
    expect(openCheques(restored.tables.goals ?? [])).toEqual([open]);
    const older = await openBackup(await sealBackup(payload, 'secret-1', 1, 0, ROUNDS), 'secret-1');
    expect(openCheques(restoredSnapshot(older.payload, { prefs: {}, tables: {} }).tables.goals ?? [])).toEqual([]);
  });

  it('carries a plan in dollars through the file with its unit, and an older plan comes back in Toman', async () => {
    const gpt = newInstallment('gpt', 'چت‌جی‌پی‌تی', 18_000_000, 12, 5, 1, '', null, 'usd', 20)!;
    const phone = newInstallment('phone', 'گوشی', 45_000_000, 12, 5, 1)!;
    const sealed = await sealBackup({ ...payload, tables: { ...payload.tables, goals: [gpt, phone] } }, 'secret-1', 1, 0, ROUNDS);
    const restored = restoredSnapshot((await openBackup(sealed, 'secret-1')).payload, { prefs: {}, tables: {} });
    expect(restored.tables.goals).toEqual([gpt, phone]);
    const [dollar, toman] = restored.tables.goals!;
    expect(installmentPaymentRial(dollar, { usd: 92_000 })).toBe(18_400_000);
    expect(installmentPaymentRial(toman, {})).toBe(45_000_000);
  });

  it('carries a plan\'s rate through the file, and a plan from before rates comes back with none', async () => {
    const loan = newInstallment('loan', 'وام', 10_000_000, 12, 5, 1, '', null, '', 0, 2350)!;
    const phone = newInstallment('phone', 'گوشی', 45_000_000, 12, 5, 1)!;
    const sealed = await sealBackup({ ...payload, tables: { ...payload.tables, goals: [loan, phone] } }, 'secret-1', 1, 0, ROUNDS);
    const [withRate, without] = restoredSnapshot((await openBackup(sealed, 'secret-1')).payload, { prefs: {}, tables: {} }).tables.goals!;
    expect(withRate.rateBp).toBe(2350);
    expect('rateBp' in without).toBe(false);
    expect(installmentLoan(without, 12, 0)).toBeNull();
  });

  it('takes her data from the file and keeps this browser\'s lock, household and marks', () => {
    const current = {
      prefs: { name: 'قبلی', lockEnabled: true, lockCredential: 'cred', syncSeq: 44, rates: null } as never,
      tables: { familyMembers: [{ id: 'me', name: 'من', sharesSms: true, avatar: '', updatedAt: 1, deleted: false }], sources: [] },
    };
    const restored = restoredSnapshot({ pwa: 1, prefs: { name: 'مریم', lockEnabled: true } as never, tables: { sources: payload.tables.sources } }, current);
    expect(restored.prefs).toMatchObject({ name: 'مریم', lockEnabled: true, lockCredential: 'cred', syncSeq: 44 });
    expect(restored.tables.familyMembers).toHaveLength(1);
    expect(restored.tables.sources).toEqual(payload.tables.sources);
  });

  it('keeps a paired browser\'s sharing and report set, and takes them from the file when unpaired', () => {
    const mine = {
      syncShareAssets: false, syncExcludedBanks: ['MELLAT'], reportExcluded: ['cat_loan'],
      reportExclusions: { ids: ['cat_loan'], updatedAt: 9, editedByMemberId: 'me' },
    };
    const file = { syncShareAssets: true, syncExcludedBanks: [], reportExcluded: [], reportExclusions: { ids: [], updatedAt: 5, editedByMemberId: 'old' } };
    const restore = (paired: boolean) => restoredSnapshot({ pwa: 1, prefs: file as never, tables: {} }, { prefs: mine as never, tables: {} }, paired).prefs;
    expect(restore(true)).toMatchObject(mine);
    expect(restore(false)).toMatchObject(file);
  });

  it('never switches a lock on in a browser that has no credential for it', () => {
    const restored = restoredSnapshot({ pwa: 1, prefs: { lockEnabled: true, lockCredential: 'elsewhere' } as never, tables: {} }, { prefs: {}, tables: {} });
    expect(restored.prefs.lockEnabled).toBeUndefined();
    expect(restored.prefs.lockCredential).toBeUndefined();
  });
});
