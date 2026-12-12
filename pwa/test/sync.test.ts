import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerEntry, ManualTxn, Txn } from '../src/model';
import type { Session, WireRecord } from '../src/sync';

/**
 * The browser as a member of a household, held to what Sync.kt does on the wire: the phone's
 * payloads as Kotlin writes them (defaults left out), the phone's rules on arrival, and the
 * phone's bookkeeping on the way out.
 */

let state: typeof import('../src/state');
let sync: typeof import('../src/sync');
let crypt: typeof import('../src/crypto');
let db: typeof import('../src/db');
let derived: typeof import('../src/derived');
let session: Session;

const HID = 'a'.repeat(32);
const ME = '1'.repeat(32);
const MY_DEVICE = '2'.repeat(32);
const THEM = '3'.repeat(32);
const THEIR_DEVICE = '4'.repeat(32);
const NOW = Date.UTC(2026, 8, 20, 9, 0);

beforeEach(async () => {
  vi.resetModules(); vi.unstubAllGlobals(); globalThis.indexedDB = new IDBFactory();
  // Measure a single tab. The previous benchmark's fake database kept listening to every write.
  if (process.env.LEDGER_BENCH === '1') vi.stubGlobal('BroadcastChannel', undefined);
  state = await import('../src/state'); sync = await import('../src/sync'); crypt = await import('../src/crypto');
  db = await import('../src/db'); derived = await import('../src/derived');
  await state.load();
  const { key, raw } = await crypt.generateKey();
  session = { base: 'https://sync.test', token: `${HID}.${'b'.repeat(64)}`, issuedAt: NOW, device: MY_DEVICE, member: ME, scope: `family:${HID}`, key, raw: crypt.toBase64Url(raw) };
  await db.setMeta('session', session);
  derived.setMineId(ME);
});

/** Sealed as a phone seals it now — bound to the id and kind it travels under (`legacy` drops the binding). */
async function record(id: string, kind: string, plain: string, extra: Partial<WireRecord> = {}, legacy = false): Promise<WireRecord> {
  const { nonce, body } = await crypt.seal(session.key, plain, legacy ? undefined : sync.recordAad(session.scope, kind, id));
  return { id, scope: session.scope, updatedAt: NOW - 1000, device: THEIR_DEVICE, kind, ownerMemberId: THEM, authorMemberId: THEM, deleted: false, nonce, body, ...extra };
}
/** A filing's or note's record id: the hash of the row it is about, as Sync.kt names it. */
const answerId = (kind: 'category' | 'note', target: string): string => `${kind}:${createHash('sha256').update(target).digest('hex')}`;
async function apply(r: WireRecord): Promise<boolean> {
  return sync.applyRecord(session, r, await sync.openRecord(session, r), NOW);
}

describe('reading what a phone sends', () => {
  it('fills in the Kotlin defaults a member record leaves out', async () => {
    // What `Json { ignoreUnknownKeys = true }` writes for SyncMemberPayload(memberId, name, false):
    // no kind, no avatar.
    const plain = JSON.stringify({ memberId: THEM, name: 'علی', sharesSms: false });
    expect(sync.parseMember(plain)).toEqual({ memberId: THEM, name: 'علی', sharesSms: false, avatar: '' });
    expect(await apply(await record(`member:${THEM}`, 'member', plain))).toBe(true);
    expect(state.row('familyMembers', THEM)).toMatchObject({ name: 'علی', avatar: '', sharesSms: false, deleted: false });
  });

  it('reads a manual transaction with no kind, sourceKind, bank or categoryKind as the defaults', async () => {
    const localRef = 'm:0190d1a2-0000-7000-8000-000000000000';
    const id = sync.familyTxnId(THEM, localRef);
    const plain = JSON.stringify({
      ownerMemberId: THEM, at: NOW - 5000, amountRial: 125000, direction: 'out',
      categoryId: 'cat_food', categoryName: 'خوراک', categoryEditorId: THEM, categoryUpdatedAt: NOW - 6000, merchant: 'نانوایی',
    });
    expect(sync.parseEntry(plain)).toMatchObject({ kind: 'transaction', sourceKind: 'manual', bank: 'MANUAL', categoryKind: 'expense', transfer: false });
    expect(await apply(await record(id, 'transaction', plain))).toBe(true);
    expect(state.row('familyTxns', id)).toMatchObject({ ownerMemberId: THEM, sourceKind: 'manual', bank: 'MANUAL', amountRial: -125000, merchant: 'نانوایی' });
    expect(state.row('categories', 'cat_food')).toMatchObject({ nameFa: 'خوراک', kind: 'expense', sort: 500 });
    // Their filing lands as a decision on the family row, the way txn_decision holds it.
    const ref = derived.familyLocalRef(id);
    expect(state.row('decisions', `category:${ref}`)).toMatchObject({ ref, kind: 'category', value: 'cat_food', memberId: THEM, familyRef: id, updatedAt: NOW - 6000 });
    // And the ledger shows it as theirs.
    const entry = derived.ledger().allEntries.find((e) => e.txn.familyRef === id);
    expect(entry).toMatchObject({ ownerMemberId: THEM, categoryId: 'cat_food' });
  });

  it('clamps a transaction stamp the ledger cannot place, and repairs one stored before the clamp', async () => {
    const id = sync.familyTxnId(THEM, 'm:far');
    expect(await apply(await record(id, 'transaction', JSON.stringify({ ownerMemberId: THEM, at: 6e13, amountRial: 1000, direction: 'out' })))).toBe(true);
    expect(state.row('familyTxns', id)).toMatchObject({ at: NOW + 48 * 3_600_000 });
    state.put('familyTxns', { ...state.row('familyTxns', id)!, id: sync.familyTxnId(THEM, 'm:old'), at: -6e13, day: -1e9 });
    expect(derived.ledger().allEntries.filter((e) => e.txn.familyRef).map((e) => e.txn.at)).toContain(0);
  });

  it('lands somebody else\'s note on my own row, and a blank one as taken back', async () => {
    const mine = sync.familyTxnId(ME, 'm:abc');
    const note = (text: string, at: number) => record(answerId('note', mine), 'note',
      JSON.stringify({ target: mine, note: text, editedByMemberId: THEM }), { updatedAt: at, ownerMemberId: ME });
    expect(await apply(await note('کادوی تولد', NOW - 100))).toBe(true);
    expect(state.row('decisions', 'note:m:abc')).toMatchObject({ value: 'کادوی تولد', memberId: THEM, familyRef: mine, deleted: false });
    expect(await apply(await note('', NOW - 50))).toBe(true);
    expect(state.row('decisions', 'note:m:abc')).toMatchObject({ value: '', deleted: true });
    // The older copy coming back round does not resurrect it.
    expect(await apply(await note('کادوی تولد', NOW - 100))).toBe(false);
  });

  it('skips a record from this very device and one it cannot parse', async () => {
    const plain = JSON.stringify({ memberId: THEM, name: 'علی', sharesSms: false });
    expect(await apply(await record(`member:${THEM}`, 'member', plain, { device: MY_DEVICE }))).toBe(false);
    expect(await apply(await record(`member:${THEM}`, 'member', '{"memberId":1}'))).toBe(false);
    expect(sync.applyRecord(session, await record(`member:${THEM}`, 'member', plain), null, NOW)).toBe(false);
    expect(state.row('familyMembers', THEM)).toBeUndefined();
  });
});

describe('last write wins', () => {
  it('breaks a same-millisecond draw by the editor id, whichever arrives first', async () => {
    expect(sync.syncedEditWins(10, 'b', 10, 'c')).toBe(true);
    expect(sync.syncedEditWins(10, 'c', 10, 'b')).toBe(false);
    expect(sync.syncedEditWins(11, 'a', 10, 'z')).toBe(false);
    expect(sync.categoryUpdateWins(0, 'x', 0, 'x')).toBe(true);
    expect(sync.categoryUpdateWins(5, 'x', 5, 'x')).toBe(false);

    const target = sync.familyTxnId(THEM, 'm:1');
    const filing = (author: string, categoryId: string) => record(answerId('category', target), 'category', JSON.stringify({
      target, categoryId, categoryName: categoryId, categoryKind: 'expense', editedByMemberId: author,
    }), { updatedAt: NOW - 10, authorMemberId: author });
    const ref = derived.familyLocalRef(target);
    const low = '5'.repeat(32); const high = '6'.repeat(32);
    await apply(await filing(high, 'cat_high')); await apply(await filing(low, 'cat_low'));
    expect(state.row('decisions', `category:${ref}`)?.value).toBe('cat_high');
  });

  it('drops a malformed envelope alone and still moves the cursor past it', async () => {
    const plain = JSON.stringify({ ownerMemberId: THEM, at: NOW - 5000, amountRial: 1000, direction: 'out' });
    const good = await record(sync.familyTxnId(THEM, 'm:3'), 'transaction', plain);
    const fractional = { ...(await record(sync.familyTxnId(THEM, 'm:1'), 'transaction', plain)), updatedAt: NOW - 1000.5 };
    const { nonce: _, ...noNonce } = await record(sync.familyTxnId(THEM, 'm:2'), 'transaction', plain);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/v1/sync?')) return Response.json({ seq: 4, records: [fractional, noNonce, 'junk', good], hasMore: false });
      return Response.json({ clamped: [] });
    }));
    await sync.syncNow(session, NOW);
    expect(state.rows('familyTxns').map((t) => t.id)).toEqual([good.id]);
    expect(sync.syncPref('syncSeq')).toBe(4);
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  it('still hears the household when a push is refused, then says why; a 401 stops it', async () => {
    const plain = JSON.stringify({ ownerMemberId: THEM, at: NOW - 5000, amountRial: 1000, direction: 'out' });
    const page = async (ref: string) => Response.json({ seq: 1, records: [await record(sync.familyTxnId(THEM, ref), 'transaction', plain)], hasMore: false });
    let pushStatus = 409;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/v1/sync?')) return page(pushStatus === 409 ? 'm:1' : 'm:2');
      if (url.endsWith('/v1/sync')) return Response.json({ code: 'x' }, { status: pushStatus });
      return Response.json({});
    }));
    await expect(sync.syncNow(session, NOW)).rejects.toMatchObject({ status: 409 });
    expect(state.row('familyTxns', sync.familyTxnId(THEM, 'm:1'))).toBeDefined();

    pushStatus = 401;
    await expect(sync.syncNow(session, NOW)).rejects.toMatchObject({ status: 401 });
    expect(state.row('familyTxns', sync.familyTxnId(THEM, 'm:2'))).toBeUndefined();
  });

  it('clamps a stamp from the far future to two days ahead', async () => {
    const plain = JSON.stringify({ memberId: THEM, name: 'علی', sharesSms: false });
    expect(sync.clampSyncStamp(NOW + 10 * 86_400_000, NOW)).toBe(NOW + sync.MAX_SYNC_STAMP_SKEW_MS);
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/v1/sync?')) return Response.json({ seq: 1, records: [await record(`member:${THEM}`, 'member', plain, { updatedAt: NOW + 10 * 86_400_000 })], hasMore: false });
      return Response.json(init?.method === 'POST' && url.endsWith('/v1/sync') ? { clamped: [] } : {});
    });
    vi.stubGlobal('fetch', fetch);
    await sync.syncNow(session, NOW);
    expect(state.row('familyMembers', THEM)?.updatedAt).toBe(NOW + sync.MAX_SYNC_STAMP_SKEW_MS);
  });
});

describe('the seal names its record', () => {
  // Sealed once by hand and pinned on both sides (SyncLifecycleTest holds the same bytes): the
  // AAD each client builds has to be the same string, or the phones and browsers in one
  // household stop reading each other.
  const VECTOR = {
    key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=',
    nonce: 'oKGio6Slpqeoqaqr',
    scope: `family:${'a'.repeat(32)}`,
    id: `txn:${'3'.repeat(32)}:6d3a31`,
    body: 'nToKD3/6Lp0LAaXpJQ64sEqfaiOhhHFfrz0VtUyYRjLhRXTMnBFgDmyvN/s6SbDKdCFwLFGxKU9jcik6wRzgxNHYp1VE15GFicVMP+n0d667i33AIUM6EO0=',
  };

  it('opens the pinned vector only under its own scope, kind and id', async () => {
    const key = await crypt.importKey(crypt.fromBase64(VECTOR.key));
    const aad = sync.recordAad(VECTOR.scope, 'transaction', VECTOR.id);
    expect(aad).toBe(`mt1|family:${'a'.repeat(32)}|transaction|txn:${'3'.repeat(32)}:6d3a31`);
    expect(await crypt.openSealed(key, VECTOR.nonce, VECTOR.body, aad)).toBe(JSON.stringify({ v: 1, id: VECTOR.id, deleted: true }));
    expect(await crypt.openSealed(key, VECTOR.nonce, VECTOR.body)).toBeNull();
    expect(await crypt.openSealed(key, VECTOR.nonce, VECTOR.body, sync.recordAad(VECTOR.scope, 'note', VECTOR.id))).toBeNull();
  });

  it('refuses a body served under another id or kind, and still reads one sealed before the binding', async () => {
    const plain = JSON.stringify({ ownerMemberId: THEM, at: NOW - 5000, amountRial: 125000, direction: 'out' });
    const real = await record(sync.familyTxnId(THEM, 'm:1'), 'transaction', plain);
    // The same owner, so every envelope check passes: only the seal can tell.
    const cloned = { ...real, id: sync.familyTxnId(THEM, 'm:2') };
    expect(await sync.openRecord(session, cloned)).toBeNull();
    expect(await apply(cloned)).toBe(false);
    expect(await sync.openRecord(session, { ...real, kind: 'legacy' })).toBeNull();
    expect(await apply(real)).toBe(true);
    expect(state.rows('familyTxns').map((t) => t.id)).toEqual([real.id]);
    expect(await apply(await record(sync.familyTxnId(THEM, 'm:3'), 'transaction', plain, {}, true))).toBe(true);
  });

  it('seals what it sends under the record\'s own name', async () => {
    const [member] = await sync.outgoingRecords({
      session, now: NOW, entries: [], member: { id: ME, name: 'مریم', sharesSms: false, avatar: '', updatedAt: NOW - 1, deleted: false },
      publications: [], goals: [], decisions: [], categories: [], shareSms: false, shareAssets: false, excludedBanks: [], assets: null, exclusions: null,
    });
    const { nonce, body } = member.wire;
    expect(await crypt.openSealed(session.key, nonce, body, sync.recordAad(session.scope, 'member', `member:${ME}`))).not.toBeNull();
    expect(await crypt.openSealed(session.key, nonce, body)).toBeNull();
  });
});

describe('deletes', () => {
  it('believes a tombstone only when the sealed body names the record it arrived on', async () => {
    const id = sync.familyTxnId(THEM, 'm:1');
    await apply(await record(id, 'transaction', JSON.stringify({ at: NOW - 9000, amountRial: 1000, direction: 'in' }), { updatedAt: NOW - 9000 }));
    const aimedElsewhere = await record(id, 'transaction', JSON.stringify({ v: 1, id: 'txn:other', deleted: true }), { deleted: true });
    const contentless = await record(id, 'transaction', JSON.stringify({ deleted: true }), { deleted: true });
    expect(await apply(aimedElsewhere)).toBe(false);
    expect(await apply(contentless)).toBe(false);
    expect(state.row('familyTxns', id)?.deleted).toBe(false);
    expect(await apply(await record(id, 'transaction', JSON.stringify({ v: 1, id, deleted: true }), { deleted: true }))).toBe(true);
    expect(state.row('familyTxns', id)?.deleted).toBe(true);
  });

  it('drops a departed member\'s rows on their tombstone, and refuses an older copy after it', async () => {
    const asset = (at: number) => record(`asset:${THEM}`, 'asset', JSON.stringify({ memberId: THEM, totalToman: 100, items: [] }), { updatedAt: at });
    const txnOf = (ref: string, at: number) => record(sync.familyTxnId(THEM, ref), 'transaction', JSON.stringify({ ownerMemberId: THEM, at: 1, amountRial: 1, direction: 'out' }), { updatedAt: at });
    // The placeholder created for a transaction must not outrank a slower phone's removal.
    await apply(await txnOf('m:1', NOW));
    await apply(await asset(NOW - 5000));
    expect(await apply(await record(`member:${THEM}`, 'member', JSON.stringify({ v: 1, id: `member:${THEM}`, deleted: true }), { deleted: true, updatedAt: NOW - 100 }))).toBe(true);
    expect(state.row('familyMembers', THEM)?.deleted).toBe(true);
    expect(state.row('familyTxns', sync.familyTxnId(THEM, 'm:1'))).toBeUndefined();
    expect(state.row('familyAssets', THEM)).toBeUndefined();
    expect(await apply(await txnOf('m:2', NOW))).toBe(false);
    expect(await apply(await asset(NOW))).toBe(false);
  });

  it('drops a removed member\'s rows on the remover\'s own device, which never pulls its tombstone', async () => {
    state.put('familyMembers', { id: THEM, name: 'علی', sharesSms: false, avatar: '', updatedAt: 1, deleted: false });
    state.put('familyTxns', { id: sync.familyTxnId(THEM, 'm:1'), ownerMemberId: THEM, sourceKind: 'manual', at: 1, day: 1, amountRial: -1, bank: 'MANUAL', merchant: '', updatedAt: 1, deleted: false, transfer: false });
    state.put('familyAssets', { id: THEM, items: [], totalToman: 0, updatedAt: 1, deleted: false });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
    await sync.removeFamilyMember(session, THEM);
    expect(state.row('familyMembers', THEM)?.deleted).toBe(true);
    expect(state.rows('familyTxns')).toEqual([]);
    expect(state.row('familyAssets', THEM)).toBeUndefined();
  });

  it('never erases this device\'s own member on a server\'s word', async () => {
    const id = `member:${ME}`;
    expect(await apply(await record(id, 'member', JSON.stringify({ v: 1, id, deleted: true }), { deleted: true, ownerMemberId: ME }))).toBe(false);
  });
});

const txn = (ref: string, signed: number, over: Partial<Txn> = {}): Txn => ({
  ...derived.manualToRow({ id: ref.slice(2), at: NOW - 60_000, day: 0, amountRial: signed, accountId: null, categoryId: null, merchant: 'بقالی', note: '', createdAt: 0, updatedAt: 0, deleted: false } as ManualTxn),
  ref, ...over,
});
const entry = (t: Txn, over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  txn: t, categoryId: 'cat_uncategorised', categoryFa: 'دسته‌بندی نشده', confidence: 0, needsReview: true, duplicate: false, transfer: false,
  ownerMemberId: t.ownerMemberId || ME, ownerName: '', ownerAvatar: '', categoryEditorName: '', note: '', noteAuthorName: '', sharedWithFamily: true, ...over,
});

describe('publishing', () => {
  const input = (entries: LedgerEntry[], over: Partial<import('../src/sync').PublishInput> = {}): import('../src/sync').PublishInput => ({
    session, now: NOW, entries,
    member: { id: ME, name: 'مریم', sharesSms: false, avatar: '', updatedAt: NOW - 1, deleted: false },
    publications: [], goals: [], decisions: [], categories: [], shareSms: false, shareAssets: false, excludedBanks: [], assets: null, exclusions: null, ...over,
  });
  const plainOf = async (r: { wire: WireRecord }) => JSON.parse((await sync.openRecord(session, r.wire))!);

  it('previews every eligible SMS row and keeps notes on skipped rows local', async () => {
    const sms = (ref: string, detail: Partial<Txn> = {}) => entry(txn(ref, -10_000, { sourceKind: 'sms', bank: 'SAMAN', ...detail }));
    const visible = sms('s:a:0');
    const entries = [
      visible, entry(txn('m:b', -5)), { ...sms('s:c:0'), duplicate: true }, sms('s:d:0', { signedRial: null }),
      sms('s:e:0', { bank: 'MELLI' }), sms('f:f', { familyRef: 'txn:f', ownerMemberId: THEM }),
    ];
    const preview = sync.smsSharingPreview(entries, ['MELLI']);
    expect(preview).toEqual([visible]);
    const note = { id: 'note:s:c:0', ref: 's:c:0', kind: 'note' as const, value: 'نه', createdAt: 1, updatedAt: 1, deleted: false, memberId: ME, familyRef: '' };
    const out = await sync.outgoingRecords(input(entries, { shareSms: true, excludedBanks: ['MELLI'], decisions: [note] }));
    expect(out.filter((r) => r.publication?.sourceKind === 'sms').map((r) => r.wire.id))
      .toEqual(preview.map((e) => sync.familyTxnId(ME, e.txn.ref)));
    expect(out.some((r) => r.wire.kind === 'note')).toBe(false);
  });

  it('sends the member, her own shareable rows, and nothing already published unchanged', async () => {
    const own = entry(txn('m:one', -50_000));
    const theirs = entry(txn('f:x', -1, { familyRef: 'txn:x:y', ownerMemberId: THEM }));
    const sms = entry(txn('s:h:0', 70_000, { sourceKind: 'sms', bank: 'MELLI' }));
    const dup = entry(txn('m:dup', -1), { duplicate: true });
    const first = await sync.outgoingRecords(input([own, theirs, sms, dup]));
    expect(first.map((r) => r.wire.kind)).toEqual(['member', 'transaction']);
    const [member, published] = first;
    expect(await plainOf(member)).toEqual({ kind: 'member', memberId: ME, name: 'مریم', sharesSms: false, avatar: '' });
    expect(published.wire).toMatchObject({ id: sync.familyTxnId(ME, 'm:one'), ownerMemberId: ME, updatedAt: NOW, deleted: false });
    expect(await plainOf(published)).toMatchObject({ ownerMemberId: ME, sourceKind: 'manual', amountRial: 50_000, direction: 'out', categoryEditorId: ME });
    expect(published.publication?.contentHash).toBe(createHash('sha256').update(JSON.stringify(await plainOf(published))).digest('hex'));

    const again = await sync.outgoingRecords(input([own, theirs, sms], { publications: [published.publication!] }));
    expect(again.map((r) => r.wire.kind)).toEqual(['member']);

    // SMS sharing on: the pasted row goes too; its bank set aside: it does not.
    expect((await sync.outgoingRecords(input([sms], { shareSms: true }))).map((r) => r.wire.kind)).toEqual(['member', 'transaction']);
    expect((await sync.outgoingRecords(input([sms], { shareSms: true, excludedBanks: ['MELLI'] }))).map((r) => r.wire.kind)).toEqual(['member']);
  });

  it('sends the profile when it is new or changed, and not when its mark matches', async () => {
    const first = await sync.outgoingRecords(input([]));
    expect(first.map((r) => r.wire.kind)).toEqual(['member']);
    expect(first[0].publication).toMatchObject({ id: `member:${ME}`, sourceKind: 'member', deleted: false });
    const mark = first[0].publication!;
    expect(await sync.outgoingRecords(input([], { publications: [mark] }))).toEqual([]);
    const renamed = { id: ME, name: 'مریم جان', sharesSms: false, avatar: '', updatedAt: NOW - 1, deleted: false };
    expect((await sync.outgoingRecords(input([], { publications: [mark], member: renamed }))).map((r) => r.wire.kind)).toEqual(['member']);
    // What a household burial leaves: the mark is deleted, so the next household gets the profile.
    expect((await sync.outgoingRecords(input([], { publications: [{ ...mark, deleted: true }] }))).map((r) => r.wire.kind)).toEqual(['member']);
  });

  it('re-sends a changed row under a later stamp, and tombstones one that left the set', async () => {
    const id = sync.familyTxnId(ME, 'm:one');
    const previous = { id, sourceKind: 'manual', contentHash: 'stale', updatedAt: NOW + 5, deleted: false };
    const [, changed] = await sync.outgoingRecords(input([entry(txn('m:one', -1))], { publications: [previous] }));
    expect(changed.wire.updatedAt).toBe(NOW + 6);
    const [, gone] = await sync.outgoingRecords(input([], { publications: [previous] }));
    expect(gone.wire).toMatchObject({ id, kind: 'transaction', deleted: true, updatedAt: NOW + 6 });
    expect(await plainOf(gone)).toEqual({ v: 1, id, deleted: true });
    expect(gone.publication).toMatchObject({ deleted: true, contentHash: '' });
    // Other kinds answer for themselves: a stray goal publication is never swept as a transaction.
    const goal = { id: 'goal:g', sourceKind: 'goal', contentHash: 'x', updatedAt: 1, deleted: false };
    expect((await sync.outgoingRecords(input([], { publications: [goal] }))).map((r) => r.wire.kind)).toEqual(['member']);
  });

  it('publishes her category and note answers under the household\'s name for the row', async () => {
    const target = sync.familyTxnId(THEM, 'm:theirs');
    const ref = derived.familyLocalRef(target);
    const theirs = entry(txn(ref, -1, { familyRef: target, ownerMemberId: THEM }));
    const category = { id: 'cat_food', parentId: null, nameFa: 'خوراک', kind: 'expense' as const, sort: 1, builtin: true, archived: false, updatedAt: 0, glyph: '' };
    const decisions = [
      { id: `category:${ref}`, ref, kind: 'category' as const, value: 'cat_food', createdAt: 1, updatedAt: NOW - 7, deleted: false, memberId: ME, familyRef: target },
      { id: `note:${ref}`, ref, kind: 'note' as const, value: 'برای مهمونی', createdAt: 1, updatedAt: NOW - 3, deleted: false, memberId: ME, familyRef: target },
      // Somebody else's answer stays theirs.
      { id: 'note:m:x', ref: 'm:x', kind: 'note' as const, value: 'نه', createdAt: 1, updatedAt: 1, deleted: false, memberId: THEM, familyRef: '' },
    ];
    const out = await sync.outgoingRecords(input([theirs], { decisions, categories: [category] }));
    const [filing, note] = out.slice(1);
    expect(filing.wire).toMatchObject({ kind: 'category', ownerMemberId: THEM, updatedAt: NOW - 7 });
    expect(await plainOf(filing)).toMatchObject({ target, categoryId: 'cat_food', editedByMemberId: ME });
    expect(note.wire).toMatchObject({ kind: 'note', ownerMemberId: THEM, updatedAt: NOW - 3 });
    expect(await plainOf(note)).toEqual({ kind: 'note', target, note: 'برای مهمونی', editedByMemberId: ME });
    expect(out).toHaveLength(3);
  });

  it('sends no answer about a row it can no longer find', async () => {
    const note = (ref: string, familyRef = '') => ({ id: `note:${ref}`, ref, kind: 'note' as const, value: 'نه', createdAt: 1, updatedAt: 1, deleted: false, memberId: ME, familyRef });
    const setAside = txn('s:cc:0', -1, { sourceKind: 'sms', bank: 'MELLAT' });
    expect(sync.decisionMayLeave(note('s:cc:0'), setAside, true, ME, new Set(['MELLAT']))).toBe(false);
    // Hidden or deleted, the bank veto has nothing to read; buried, the target row is gone.
    expect(sync.decisionMayLeave(note('s:cc:0'), undefined, true, ME, new Set(['MELLAT']))).toBe(false);
    expect(sync.decisionMayLeave(note('m:bb'), undefined, false, ME, new Set())).toBe(false);
    const f = note('f:dd', sync.familyTxnId(THEM, 'm:1'));
    expect(sync.decisionMayLeave(f, undefined, true, ME, new Set())).toBe(false);
    expect((await sync.outgoingRecords(input([], { decisions: [f] }))).map((r) => r.wire.kind)).toEqual(['member']);
  });

  it('says whose spending her row was, and carries a split on the filing record', async () => {
    const custom = { id: 'cat_mine', parentId: null, nameFa: 'باشگاه', kind: 'expense' as const, sort: 500, builtin: false, archived: false, updatedAt: NOW - 50, glyph: 'DOTS' };
    const groceries = { id: 'cat_groceries', parentId: null, nameFa: 'خواربار', kind: 'expense' as const, sort: 10, builtin: true, archived: false, updatedAt: 0, glyph: '' };
    const decisions = [
      { id: 'category:m:one', ref: 'm:one', kind: 'category' as const, value: 'cat_groceries', createdAt: 1, updatedAt: NOW - 7, deleted: false, memberId: ME, familyRef: '' },
      { id: 'split:m:one', ref: 'm:one', kind: 'split' as const, value: 'cat_groceries:30,cat_mine:20', createdAt: 1, updatedAt: NOW - 7, deleted: false, memberId: ME, familyRef: '' },
    ];
    const out = await sync.outgoingRecords(input([entry(txn('m:one', -50), { ownerMemberId: THEM })], { decisions, categories: [custom, groceries] }));
    expect(await plainOf(out[1])).toMatchObject({ amountRial: 50, member: THEM });
    expect(await plainOf(out[2])).toMatchObject({
      categoryId: 'cat_groceries', split: 'cat_groceries:30,cat_mine:20',
      splitCategories: [{ id: 'cat_mine', name: 'باشگاه', kind: 'expense', glyph: 'DOTS', editedAt: NOW - 50 }],
    });
    // An untouched row says neither: its payload is byte for byte what it was before splits.
    const [, plain] = await sync.outgoingRecords(input([entry(txn('m:two', -5))]));
    expect(await plainOf(plain)).not.toHaveProperty('member');
  });

  it('lands the owner\'s word on whose it was, and a split another member filed', async () => {
    const id = sync.familyTxnId(THEM, 'm:theirs');
    const ref = derived.familyLocalRef(id);
    const row = (member: string | undefined, at: number) => record(id, 'transaction', JSON.stringify({
      ownerMemberId: THEM, at: NOW - 5000, amountRial: 50, direction: 'out', ...(member ? { member } : {}),
    }), { updatedAt: at });
    expect(await apply(await row(ME, NOW - 900))).toBe(true);
    expect(derived.ledger().allEntries.find((e) => e.txn.ref === ref)?.ownerMemberId).toBe(ME);

    const filing = (split: string, at: number) => record(answerId('category', id), 'category', JSON.stringify({
      target: id, categoryId: 'cat_groceries', categoryName: 'خواربار', categoryKind: 'expense', editedByMemberId: THEM,
      ...(split ? { split, splitCategories: [{ id: 'cat_theirs', name: 'باشگاه', kind: 'expense' }] } : {}),
    }), { updatedAt: at });
    expect(await apply(await filing('cat_groceries:30,cat_theirs:20', NOW - 800))).toBe(true);
    const split = derived.ledger().allEntries.find((e) => e.txn.ref === ref)!;
    expect(split.split?.map((p) => [p.categoryFa, p.rial])).toEqual([['خواربار', 30], ['باشگاه', 20]]);

    // Taken back: a later record without a split, and a later row without a member.
    expect(await apply(await filing('', NOW - 700))).toBe(true);
    expect(await apply(await row(undefined, NOW - 600))).toBe(true);
    const whole = derived.ledger().allEntries.find((e) => e.txn.ref === ref)!;
    expect(whole.split).toEqual([]);
    expect(whole.ownerMemberId).toBe(THEM);
  });

  it('holds a received goal at its fixed point, so it is never echoed back', async () => {
    const payload = JSON.stringify({ goalId: 'g1', nameFa: 'خرج ماه', targetRial: 5_000_000, goalKind: 'cap', period: 'jmonth', startsOn: 20_000, createdAt: 1, ownerMemberId: THEM, editedByMemberId: THEM });
    expect(await apply(await record('goal:g1', 'goal', payload))).toBe(true);
    const goal = state.row('goals', 'g1')!;
    expect(goal).toMatchObject({ shared: true, categoryId: null, endsOn: null, ownerMemberId: THEM });
    const out = await sync.outgoingRecords(input([], { goals: [goal], publications: state.rows('publications') }));
    expect(out.map((r) => r.wire.kind)).toEqual(['member']);
  });

  // GoalUnitsTest.kt's two payloads, byte for byte: what the phone sends for a goal of 5,000 dollars,
  // and what this browser sends for the same goal. Each side reads the other's.
  const A = 'a'.repeat(32);
  const ANDROID_UNIT_GOAL = `{"goalId":"g1","nameFa":"سفر","targetRial":400000000,"goalKind":"save","period":"once","startsOn":20657,` +
    `"createdAt":1,"ownerMemberId":"${A}","editedByMemberId":"${A}","unitId":"usd","unitAmount":5000.0}`;
  const PWA_UNIT_GOAL = `{"kind":"goal","goalId":"g1","nameFa":"سفر","targetRial":400000000,"goalKind":"save","categoryId":"",` +
    `"period":"once","startsOn":20657,"endsOn":null,"createdAt":1,"ownerMemberId":"${A}","editedByMemberId":"${A}",` +
    `"unitId":"usd","unitAmount":5000}`;

  it('lands a goal in dollars as the phone sends it, and sends it back the way GoalUnitsTest.kt reads it', async () => {
    expect(await apply(await record('goal:g1', 'goal', ANDROID_UNIT_GOAL, { authorMemberId: A }))).toBe(true);
    const goal = state.row('goals', 'g1')!;
    expect(goal).toMatchObject({ unitId: 'usd', unitAmount: 5000, targetRial: 400_000_000, shared: true, ownerMemberId: A });
    expect(sync.goalPayload({ ...goal, updatedAt: 1 })).toBe(PWA_UNIT_GOAL);
    // Its own canonical form is its fixed point: nothing is echoed back.
    const out = await sync.outgoingRecords(input([], { goals: [goal], publications: state.rows('publications') }));
    expect(out.map((r) => r.wire.kind)).toEqual(['member']);
  });

  it('reads an old-shape goal as Toman, and sends a Toman goal byte for byte as before', async () => {
    const old = PWA_UNIT_GOAL.replace(',"unitId":"usd","unitAmount":5000', '');
    expect(await apply(await record('goal:g1', 'goal', old, { authorMemberId: A }))).toBe(true);
    const goal = state.row('goals', 'g1')!;
    expect('unitId' in goal).toBe(false);
    expect(sync.goalPayload(goal)).toBe(old);
  });

  it('gives a goal it kept as Toman its unit when the re-read brings the same edit back', async () => {
    // What a build before units stored: the same stamp and editor, without the unit.
    const old = PWA_UNIT_GOAL.replace(',"unitId":"usd","unitAmount":5000', '');
    expect(await apply(await record('goal:g1', 'goal', old, { authorMemberId: A }))).toBe(true);
    expect(await apply(await record('goal:g1', 'goal', PWA_UNIT_GOAL, { authorMemberId: A }))).toBe(true);
    expect(state.row('goals', 'g1')).toMatchObject({ unitId: 'usd', unitAmount: 5000 });
    // A draw against a higher editor still loses, as it always did.
    expect(await apply(await record('goal:g1', 'goal', old, { authorMemberId: '0'.repeat(32) }))).toBe(false);
  });

  it('refuses a goal in a unit no phone could price', async () => {
    const bad = PWA_UNIT_GOAL.replace('"unitAmount":5000', '"unitAmount":0');
    expect(await apply(await record('goal:g1', 'goal', bad, { authorMemberId: A }))).toBe(false);
    expect(sync.syncedGoalUnitSane(' ', 1)).toBe(false);
    expect(sync.syncedGoalUnitSane('x'.repeat(41), 1)).toBe(false);
    expect(sync.syncedGoalUnitSane('', 0)).toBe(true);
  });

  it('refuses a goal whose days the Jalali calendar cannot place, so آینده never blanks', async () => {
    const goal = (startsOn: number, endsOn: number | null) => record('goal:g', 'goal', JSON.stringify({
      goalId: 'g', nameFa: 'خرج ماه', targetRial: 1, goalKind: 'cap', period: 'jmonth', startsOn, endsOn, createdAt: 1, ownerMemberId: THEM, editedByMemberId: THEM,
    }));
    const today = Math.floor(NOW / 86_400_000);
    expect(await apply(await goal(2_000_000, null))).toBe(false);
    expect(await apply(await goal(-1, null))).toBe(false);
    expect(await apply(await goal(today, today - 1))).toBe(false);
    expect(await apply(await goal(today, today + 40_000))).toBe(false);
    expect(state.row('goals', 'g')).toBeUndefined();
    expect(await apply(await goal(today, today + 30))).toBe(true);
  });

  it('lands a goal another holder re-sent under its own name, as every device does after a renewal', async () => {
    const today = Math.floor(NOW / 86_400_000);
    const resent = await record('goal:r', 'goal', JSON.stringify({
      goalId: 'r', nameFa: 'خرج ماه', targetRial: 1, goalKind: 'cap', period: 'jmonth', startsOn: today, endsOn: null,
      createdAt: 1, ownerMemberId: THEM, editedByMemberId: '7'.repeat(32),
    }));
    expect(await apply(resent)).toBe(true);
    expect(state.row('goals', 'r')).toMatchObject({ editedByMemberId: THEM });
  });

  it('drops a record whose sealed names disagree with the envelope it came in', async () => {
    const target = sync.familyTxnId(ME, 'm:1');
    const note = (id: string, editor: string) => record(id, 'note', JSON.stringify({ target, note: 'سلام', editedByMemberId: editor }));
    // Under another row's id, or sealed in a name other than the member who pushed it.
    expect(await apply(await note(answerId('note', sync.familyTxnId(ME, 'm:2')), THEM))).toBe(false);
    expect(await apply(await note(answerId('note', target), ME))).toBe(false);
    const filing = await record(answerId('category', sync.familyTxnId(ME, 'm:2')), 'category', JSON.stringify({
      target, categoryId: 'cat_food', categoryName: 'خوراک', categoryKind: 'expense', editedByMemberId: THEM,
    }));
    expect(await apply(filing)).toBe(false);
    // Their face under somebody else's record, the envelope owner blanked.
    const face = JSON.stringify({ memberId: THEM, name: 'x', sharesSms: false });
    expect(await apply(await record(`member:${'5'.repeat(32)}`, 'member', face, { ownerMemberId: '' }))).toBe(false);
    expect(state.row('familyMembers', THEM)).toBeUndefined();
    expect(state.rows('decisions')).toEqual([]);
    expect(await apply(await note(answerId('note', target), THEM))).toBe(true);
  });

  it('lands the household\'s report exclusions on the setting every figure reads', async () => {
    const payload = JSON.stringify({ categoryIds: ['cat_b', 'cat_a'], editedByMemberId: THEM });
    expect(await apply(await record(sync.REPORT_EXCLUSIONS_RECORD_ID, 'exclusion', payload))).toBe(true);
    expect(state.pref('reportExcluded')).toEqual(['cat_a', 'cat_b']);
    expect(sync.syncPref('reportExclusions')).toMatchObject({ ids: ['cat_a', 'cat_b'], editedByMemberId: THEM });
    const out = await sync.outgoingRecords(input([], { exclusions: sync.syncPref('reportExclusions'), publications: state.rows('publications') }));
    expect(out.map((r) => r.wire.kind)).toEqual(['member']);
  });
});

describe('syncNow', () => {
  interface Server { pushes: WireRecord[][]; pulls: string[] }
  function serve(pages: unknown[], onPush: (records: WireRecord[]) => Response = () => Response.json({ clamped: [] })): Server {
    const server: Server = { pushes: [], pulls: [] };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/v1/identity')) return Response.json({});
      if (url.includes('/v1/sync?')) { server.pulls.push(url); return Response.json(pages.shift() ?? { seq: 0, records: [], hasMore: false }); }
      if (url.endsWith('/v1/sync')) {
        const records = (JSON.parse(String(init?.body)) as { records: WireRecord[] }).records;
        server.pushes.push(records);
        return onPush(records);
      }
      return new Response('', { status: 404 });
    }));
    return server;
  }
  const manual = (i: number): ManualTxn => ({
    id: `0190d1a2-0000-7000-8000-${String(i).padStart(12, '0')}`, at: NOW - i * 1000, day: 0, amountRial: -(i + 1) * 1000,
    accountId: null, categoryId: null, merchant: `مورد ${i}`, note: '', createdAt: NOW, updatedAt: NOW, deleted: false,
  });

  // LEDGER_BENCH=1 pnpm exec vitest run test/sync.test.ts -t 'profiles first sync'
  it.runIf(process.env.LEDGER_BENCH === '1').each([1_000, 10_000, 50_000])(
    'profiles first sync of %i transactions', { timeout: 120_000 }, async (size) => {
      state.putAll('manual', Array.from({ length: size }, (_, i) => manual(i)));
      await state.requireSettled();
      let batches = 0, largest = 0, first = 0;
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        if (url.includes('/v1/sync?')) return Response.json({ records: [], seq: 0, hasMore: false });
        if (url.endsWith('/v1/sync')) {
          const records = (JSON.parse(String(init?.body)) as { records: WireRecord[] }).records;
          if (records[0].kind === 'transaction') {
            if (batches === 0) first = performance.now();
            batches++;
            largest = Math.max(largest, records.length);
          }
        }
        return Response.json({});
      });
      const start = performance.now();
      const result = await sync.syncNow(session, NOW);
      await state.requireSettled();
      const complete = performance.now();
      expect(result.sent).toBe(size + 1);
      expect(batches).toBe(Math.ceil(size / 200));
      expect(largest).toBe(200);
      console.log({ size, batches, largest, firstTransactionMs: Math.round(first - start), firstSyncMs: Math.round(complete - start) });
    },
  );

  it('drops on sync the rows an older build kept for a member already gone', async () => {
    // What a build before that rule left behind: the tombstone applied, the rows kept for good.
    state.put('familyMembers', { id: THEM, name: 'علی', sharesSms: false, avatar: '', updatedAt: 2, deleted: true });
    state.put('familyTxns', { id: sync.familyTxnId(THEM, 'm:1'), ownerMemberId: THEM, sourceKind: 'manual', at: 1, day: 1, amountRial: -1, bank: 'MANUAL', merchant: '', updatedAt: 1, deleted: false, transfer: false });
    state.put('familyAssets', { id: THEM, items: [], totalToman: 0, updatedAt: 1, deleted: false });
    serve([]);
    await sync.syncNow(session, NOW);
    expect(state.rows('familyTxns')).toEqual([]);
    expect(state.row('familyAssets', THEM)).toBeUndefined();
  });

  it('marks its own writes, so an edit made while it runs still asks for the next sync', async () => {
    const heard: Array<[string, boolean]> = [];
    const off = state.subscribe((_, bySync) => heard.push([bySync ? 'sync' : 'her', bySync]));
    const page = { seq: 1, records: [await record(`member:${THEM}`, 'member', JSON.stringify({ memberId: THEM, name: 'علی', sharesSms: false }))], hasMore: false };
    serve([page], (records) => {
      // Filed while the push is on the wire: hers, not the sync's.
      state.put('manual', manual(7));
      return Response.json({ clamped: records.map((r) => ({ id: r.id, updatedAt: r.updatedAt })) });
    });
    await sync.syncNow(session, NOW);
    off();
    expect(heard.filter(([who]) => who === 'her')).toHaveLength(1);
    expect(heard.filter(([who]) => who === 'sync').length).toBeGreaterThan(1);
    expect(state.row('familyMembers', THEM)?.name).toBe('علی');
  });

  it('brings a fast clock\'s goal and note back to the server\'s clamp, so a later edit from the household wins', async () => {
    const far = NOW + 30 * 86_400_000;
    const horizon = NOW + 86_400_000;
    const m = manual(1);
    const ref = `m:${m.id}`;
    state.put('manual', m);
    state.put('goals', {
      id: 'g', nameFa: 'خرج ماه', targetRial: 1, kind: 'cap', categoryId: null, period: 'jmonth', startsOn: 1, endsOn: null,
      createdAt: 1, updatedAt: far, deleted: false, shared: true, ownerMemberId: ME, editedByMemberId: ME,
    });
    state.put('decisions', { id: `note:${ref}`, ref, kind: 'note', value: 'نهار', createdAt: far, updatedAt: far, deleted: false, memberId: ME, familyRef: sync.familyTxnId(ME, ref) });
    const clampAll = (records: WireRecord[]) =>
      Response.json({ clamped: records.filter((r) => r.updatedAt > horizon).map((r) => ({ id: r.id, updatedAt: horizon })) });
    serve([], clampAll);
    await sync.syncNow(session, NOW);
    expect(state.row('goals', 'g')?.updatedAt).toBe(horizon);
    expect(state.row('decisions', `note:${ref}`)?.updatedAt).toBe(horizon);
    // Settled: the next sync does not send them again at a fresh clamp.
    const again = serve([], clampAll);
    await sync.syncNow(session, NOW + 1);
    expect(again.pushes.flat().map((r) => r.kind)).toEqual([]);
    // His edit a minute past the clamp lands here instead of being refused.
    const his = JSON.stringify({ goalId: 'g', nameFa: 'خرج ماه', targetRial: 2, goalKind: 'cap', period: 'jmonth', startsOn: 1, createdAt: 1, ownerMemberId: ME, editedByMemberId: THEM });
    expect(await apply(await record('goal:g', 'goal', his, { updatedAt: horizon + 60_000, ownerMemberId: ME }))).toBe(true);
    expect(state.row('goals', 'g')?.targetRial).toBe(2);
  });

  it('skips a record it cannot open instead of failing the pull, and moves the cursor on', async () => {
    const good = await record(`member:${THEM}`, 'member', JSON.stringify({ memberId: THEM, name: 'علی', sharesSms: true }));
    const foreign = { ...good, id: 'member:x', nonce: crypt.toBase64(new Uint8Array(12)), body: 'AAAA' };
    const server = serve([
      { seq: 1000, records: [foreign], hasMore: true, primaryMemberId: THEM },
      { seq: 1001, records: [good], hasMore: false },
    ]);
    const result = await sync.syncNow(session, NOW);
    expect(result.received).toBe(1);
    expect(server.pulls).toEqual([`https://sync.test/v1/sync?since=0&limit=1000`, `https://sync.test/v1/sync?since=1000&limit=1000`]);
    expect(sync.syncPref('syncSeq')).toBe(1001);
    expect(sync.syncPref('syncPrimaryMember')).toBe(THEM);
    expect(state.row('familyMembers', THEM)?.sharesSms).toBe(true);
  });

  it('pulls the household from the start once after an update that reads more, then carries on from the cursor', async () => {
    // An older build pulled up to seq 5 and dropped the one record there it could not open.
    sync.setSyncPref('syncSeq', 5);
    const id = sync.familyTxnId(THEM, 'm:dropped');
    const dropped = await record(id, 'transaction', JSON.stringify({ ownerMemberId: THEM, at: NOW - 5000, amountRial: 1000, direction: 'out' }));
    const server = serve([{ seq: 5, records: [dropped], hasMore: false }]);
    await sync.syncNow(session, NOW);
    expect(state.row('familyTxns', id)).toMatchObject({ amountRial: -1000 });
    expect(sync.syncPref('syncRead')).toBe(sync.SYNC_READ_VERSION);
    await sync.syncNow(session, NOW + 1);
    expect(server.pulls).toEqual([`https://sync.test/v1/sync?since=0&limit=1000`, `https://sync.test/v1/sync?since=5&limit=1000`]);
  });

  it('pushes per kind in chunks of 200, skips a kind an old server refuses, and keeps its clamped stamps', async () => {
    const sealed = vi.spyOn(crypt, 'seal');
    const sealedAtPush: number[] = [];
    state.putAll('manual', Array.from({ length: 450 }, (_, i) => manual(i)));
    sync.setSyncPref('syncShareAssets', true);
    const clampedId = sync.familyTxnId(ME, `m:${manual(0).id}`);
    const server = serve([], (records) => {
      sealedAtPush.push(sealed.mock.calls.length);
      if (records[0].kind === 'asset') return Response.json({ code: 'invalid_kind' }, { status: 400 });
      return Response.json({ clamped: records.some((r) => r.id === clampedId) ? [{ id: clampedId, updatedAt: 42 }] : [] });
    });
    const result = await sync.syncNow(session, NOW, [{ name: 'طلا', toman: 1000 }]);
    sealed.mockRestore();
    expect(sealedAtPush).toEqual([1, 201, 401, 451, 452]);
    expect(server.pushes.map((p) => `${p[0].kind}:${p.length}`)).toEqual(['member:1', 'transaction:200', 'transaction:200', 'transaction:50', 'asset:1']);
    expect(result).toMatchObject({ sent: 451, unsupportedKinds: ['asset'] });
    expect(state.row('publications', clampedId)?.updatedAt).toBe(42);
    expect(state.row('publications', `asset:${ME}`)).toBeUndefined();
    // Nothing changed, so the next sync sends nothing at all.
    serve([]);
    expect((await sync.syncNow(session, NOW + 1)).sent).toBe(0);
  });

  it.each(['transaction', 'asset'])('withdraws a first %s upload even after a lost reply', async (kind) => {
    if (kind === 'transaction') state.put('manual', manual(1));
    else sync.setSyncPref('syncShareAssets', true);
    const first = serve([], (records) => {
      if (records[0].kind === kind) throw new Error('lost reply');
      return Response.json({});
    });
    await expect(sync.syncNow(session, NOW, [{ name: 'طلا', toman: 2000 }])).rejects.toBeInstanceOf(sync.SyncIoError);
    const sent = first.pushes.flat().find((r) => r.kind === kind)!;
    vi.resetModules();
    state = await import('../src/state');
    sync = await import('../src/sync');
    derived = await import('../src/derived');
    await state.load();
    derived.setMineId(ME);
    expect(state.row('publications', sent.id)).toMatchObject({ contentHash: '', deleted: false });
    if (kind === 'transaction') state.put('manual', { ...manual(1), deleted: true });
    else sync.setSyncPref('syncShareAssets', false);
    const next = serve([]);
    await sync.syncNow(session, NOW);
    const withdrawn = next.pushes.flat().find((r) => r.id === sent.id)!;
    expect(withdrawn.deleted).toBe(true);
    expect(withdrawn.updatedAt).toBeGreaterThan(sent.updatedAt);
    expect(state.row('publications', sent.id)?.deleted).toBe(true);
    expect((await sync.syncNow(session, NOW + 1)).sent).toBe(0);
  });

  it('after a restore, pulls the household from the start before pushing the file\'s rows over it', async () => {
    const goal = {
      id: 'g', nameFa: 'خرج ماه', targetRial: 1, kind: 'cap' as const, categoryId: null, period: 'jmonth' as const, startsOn: 1, endsOn: null,
      createdAt: 1, updatedAt: NOW - 5000, deleted: false, shared: true, ownerMemberId: ME, editedByMemberId: ME,
    };
    // A member deleted the shared goal after the backup was made, and this browser heard it.
    state.put('goals', { ...goal, updatedAt: NOW - 1000, editedByMemberId: THEM, deleted: true });
    state.put('publications', { id: 'goal:g', sourceKind: 'goal', contentHash: '', updatedAt: NOW - 1000, deleted: true });
    sync.setSyncPref('syncSeq', 50);
    await (await import('../src/backup')).applyRestore({ pwa: 1, prefs: {}, tables: { goals: [goal] } });
    const tombstone = await record('goal:g', 'goal', JSON.stringify({ v: 1, id: 'goal:g', deleted: true }), { deleted: true, ownerMemberId: ME });
    const server = serve([{ seq: 50, records: [tombstone], hasMore: false }]);
    await sync.syncNow(session, NOW);
    expect(server.pulls[0]).toBe('https://sync.test/v1/sync?since=0&limit=1000');
    expect(server.pushes.flat().filter((r) => r.kind === 'goal')).toEqual([]);
    expect(state.row('goals', 'g')?.deleted).toBe(true);
    expect(sync.syncPref('syncPullFirst')).toBe(false);
  });

  it('does nothing for a session that is no longer the stored household', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    expect(await sync.syncNow({ ...session, token: `${'c'.repeat(32)}.x` }, NOW)).toEqual({ sent: 0, received: 0, unsupportedKinds: [] });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('recovers a rotation the server applied before its answer was lost', async () => {
    const secret = 'e'.repeat(64);
    await db.setMeta('pending-rotation', { oldToken: session.token, newToken: `${HID}.${secret}`, startedAt: NOW }, db.partition(session));
    let rotations = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/rotate')) return ++rotations === 1 ? new Response('', { status: 401 }) : Response.json({ secret });
      if (url.includes('/v1/sync?')) return Response.json({ seq: 0, records: [], hasMore: false, rotationClientSecret: true });
      return Response.json({});
    }));
    await sync.syncNow(session, NOW);
    expect(rotations).toBe(2);
    expect((await sync.loadSession())?.token).toBe(`${HID}.${secret}`);
    expect(await db.getMeta('pending-rotation', db.partition(session))).toBeUndefined();
  });
});

describe('the household', () => {
  it('resumes a replacement from the persisted credential without replaying the code', async () => {
    await db.deleteMeta('session');
    let pairs = 0;
    let proposed!: { deviceId: string; secret: string };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/v1/pair')) {
        pairs++;
        proposed = JSON.parse(String(init?.body));
        throw new Error('lost reply');
      }
      if (url.endsWith('/v1/identity')) {
        expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${HID}.${proposed.secret}`);
        return Response.json({ deviceId: proposed.deviceId, memberId: THEM });
      }
      throw new Error('unexpected request');
    }));
    const pairing = { base: session.base, hid: HID, scope: session.scope, key: crypt.fromBase64Url(session.raw!),
      code: '0'.repeat(32), member: THEM, name: 'فاطمه' };
    await expect(sync.joinHousehold(pairing, 'فاطمه')).rejects.toBeInstanceOf(sync.SyncIoError);
    expect(await sync.loadSession()).toBeNull();
    expect(proposed.secret).toMatch(/^[a-f0-9]{64}$/);
    await sync.recoverPendingPairing();
    expect(await sync.loadSession()).toMatchObject({ device: proposed.deviceId, member: THEM, token: `${HID}.${proposed.secret}` });
    expect(await db.getMeta('pending-pair')).toBeUndefined();
    expect(pairs).toBe(1);
  });

  it('builds the invite URL the phone builds, byte for byte', () => {
    // Bytes whose standard base64 carries '+', '/' and padding, so every rule is exercised.
    const raw = new Uint8Array(32).fill(0xfb); raw[31] = 0xff;
    const s = { ...session, base: 'https://sync.muchtoman.com', raw: crypt.toBase64Url(raw) };
    const code = '0123456789abcdef0123456789abcdef';
    const url = sync.pairingUrl(s, code);
    expect(crypt.toBase64(raw)).toMatch(/[+/]/);
    expect(url).toBe(`https://sync.muchtoman.com/join#url=https%3A%2F%2Fsync.muchtoman.com&hid=${HID}&pair=${code}` +
      `&scope=family%3A${HID}&k=${Buffer.from(raw).toString('base64url')}`);
    expect(url).not.toContain('=&');
    const read = crypt.readPairing(url.slice(url.indexOf('#')));
    expect(read).toMatchObject({ url: 'https://sync.muchtoman.com', hid: HID, code, scope: `family:${HID}` });
    expect([...read!.key]).toEqual([...raw]);
    expect(() => sync.pairingUrl({ ...s, raw: undefined }, code)).toThrow(sync.NoInviteKeyError);
  });

  it('tells a join from her own household from a different one', () => {
    expect(sync.pairingCase(null, HID)).toBe('JOIN');
    expect(sync.pairingCase(session.token, HID)).toBe('SAME_HOUSEHOLD');
    expect(sync.pairingCase(session.token, 'f'.repeat(32))).toBe('REJOIN');
    // A new-phone code in her own household asks, unless it is for this very browser.
    expect(sync.pairingCase(session.token, HID, ME, THEM)).toBe('REJOIN');
    expect(sync.pairingCase(session.token, HID, ME, ME)).toBe('SAME_HOUSEHOLD');
    expect(sync.pairingCase(null, HID, null, THEM)).toBe('JOIN');
  });

  it('builds a new-phone code the phone builds, and reads back whose phone it becomes', () => {
    const code = '0123456789abcdef0123456789abcdef';
    const url = sync.pairingUrl(session, code, { id: THEM, name: 'فاطمه' });
    expect(url).toBe(`${sync.pairingUrl(session, code)}&as=${THEM}&name=${encodeURIComponent('فاطمه')}`);
    expect(crypt.readPairing(url.slice(url.indexOf('#')))).toMatchObject({ member: THEM, name: 'فاطمه' });
    expect(crypt.readPairing(sync.pairingUrl(session, code).split('#')[1])).toMatchObject({ member: null, name: '' });
    expect(crypt.readPairing(`${url.split('#')[1]}`.replace(THEM, 'not-an-id'))).toBeNull();
  });

  it('takes a new-phone code on a browser already here as somebody else: that somebody leaves, she arrives', async () => {
    const pairs: unknown[] = [];
    const leaves: { record: WireRecord }[] = [];
    const pages: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/v1/sync?')) return Response.json(pages.shift() ?? { seq: 0, records: [], hasMore: false });
      if (url.endsWith('/v1/pair')) pairs.push(JSON.parse(String(init?.body)));
      if (url.endsWith('/v1/leave')) leaves.push(JSON.parse(String(init?.body)));
      return Response.json(url.endsWith('/v1/pair') ? { secret: 'c'.repeat(64) } : { clamped: [] });
    }));
    state.put('familyMembers', { id: ME, name: 'فاطمه', sharesSms: false, avatar: '', updatedAt: NOW - 5000, deleted: false });
    const pairing = { base: session.base, hid: HID, code: '0'.repeat(32), scope: session.scope, key: crypt.fromBase64Url(session.raw!), member: THEM, name: 'فاطمه' };
    const moved = await sync.rejoinHousehold(pairing, 'مریم');

    expect(leaves.map((l) => l.record.id)).toEqual([`member:${ME}`]);
    expect(pairs).toMatchObject([{ memberId: THEM }]);
    expect(moved.member).toBe(THEM);
    expect(state.row('familyMembers', ME)?.deleted).toBe(true);
    // The oldest stamp there is: the household's copy of her lands over it on the first pull.
    expect(state.row('familyMembers', THEM)).toMatchObject({ name: 'فاطمه', updatedAt: 1 });
    pages.push({ seq: 1, hasMore: false, records: [
      await record(`member:${THEM}`, 'member', JSON.stringify({ memberId: THEM, name: 'فاطی', sharesSms: true })),
    ] });
    await sync.syncNow(moved, NOW);
    expect(state.row('familyMembers', THEM)?.name).toBe('فاطی');
  });

  it('creates a household with a fresh 16-byte id, its own key, and her as its first member', async () => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      requests.push(url);
      expect(JSON.parse(String(init?.body))).toMatchObject({ scopes: [expect.stringMatching(/^family:[0-9a-f]{32}$/)] });
      return Response.json({ secret: 'c'.repeat(64) });
    }));
    const claimed = await sync.claimHousehold('https://sync.test/', 'سارا');
    const hid = claimed.token.split('.')[0];
    expect(hid).toMatch(/^[0-9a-f]{32}$/);
    expect(requests).toEqual([`https://sync.test/v1/claim?hid=${hid}`]);
    expect(claimed).toMatchObject({ base: 'https://sync.test', scope: `family:${hid}` });
    expect(crypt.fromBase64Url(claimed.raw!).byteLength).toBe(32);
    expect(state.row('familyMembers', claimed.member)).toMatchObject({ name: 'سارا', sharesSms: false });
    expect((await sync.loadSession())?.token).toBe(claimed.token);
  });

  it('renews into a new household, burying the old one\'s rows and keeping her own goals private', async () => {
    state.put('familyMembers', { id: ME, name: 'مریم', sharesSms: true, avatar: '', updatedAt: 1, deleted: false });
    // The renewal's copy promises her rows are sent again, so her switches ride along.
    sync.setSyncPref('syncShareSms', true);
    sync.setSyncPref('syncExcludedBanks', ['MELLAT']);
    state.put('familyMembers', { id: THEM, name: 'علی', sharesSms: true, avatar: '', updatedAt: 1, deleted: false });
    state.put('familyTxns', { id: 'txn:x:y', ownerMemberId: THEM, sourceKind: 'manual', at: 1, day: 1, amountRial: -1, bank: 'MANUAL', merchant: '', updatedAt: 1, deleted: false, transfer: false });
    state.put('publications', { id: 'txn:1:2', sourceKind: 'manual', contentHash: 'h', updatedAt: 9, deleted: false });
    const goal = { id: 'g', nameFa: 'x', targetRial: 1, kind: 'cap' as const, categoryId: null, period: 'jmonth' as const, startsOn: 1, endsOn: null, createdAt: 1, updatedAt: 1, deleted: false, shared: true, ownerMemberId: ME, editedByMemberId: ME };
    state.putAll('goals', [goal, { ...goal, id: 'h', ownerMemberId: THEM }]);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ secret: 'c'.repeat(64) })));
    const renewed = await sync.renewHousehold();
    expect(renewed).toMatchObject({ member: ME, device: MY_DEVICE });
    expect(renewed.token.split('.')[0]).not.toBe(HID);
    expect(state.row('familyMembers', ME)).toMatchObject({ deleted: false, sharesSms: true });
    expect(sync.syncPref('syncShareSms')).toBe(true);
    expect(sync.syncPref('syncExcludedBanks')).toEqual(['MELLAT']);
    expect(state.row('familyMembers', THEM)).toBeUndefined();
    expect(state.row('familyTxns', 'txn:x:y')).toBeUndefined();
    expect(state.row('publications', 'txn:1:2')).toMatchObject({ deleted: true, updatedAt: 9 });
    expect(state.row('goals', 'g')).toMatchObject({ shared: false, deleted: false });
    expect(state.row('goals', 'h')).toBeUndefined();
  });

  describe('after a restore', () => {
    const OLD_ME = '5'.repeat(32);
    const goal = { id: 'g', nameFa: 'x', targetRial: 1, kind: 'cap' as const, categoryId: null, period: 'jmonth' as const, startsOn: 1, endsOn: null, createdAt: 1, updatedAt: 1, deleted: false, shared: true, ownerMemberId: OLD_ME, editedByMemberId: OLD_ME };
    /** A paired store with its session gone and the old household still in it, as a phone's restore leaves it. */
    async function leftovers(marks: import('../src/model').Publication[]): Promise<void> {
      await db.deleteMeta('session');
      state.put('familyMembers', { id: OLD_ME, name: 'سهیل', sharesSms: false, avatar: '', updatedAt: 1, deleted: false });
      state.put('familyMembers', { id: THEM, name: 'رضا', sharesSms: true, avatar: '', updatedAt: 1, deleted: false });
      state.put('familyTxns', { id: sync.familyTxnId(THEM, 'm:1'), ownerMemberId: THEM, sourceKind: 'manual', at: 1, day: 1, amountRial: -1, bank: 'MANUAL', merchant: '', updatedAt: 1, deleted: false, transfer: false });
      state.put('familyAssets', { id: THEM, items: [], totalToman: 0, updatedAt: 1, deleted: false });
      state.putAll('publications', marks);
      state.putAll('goals', [{ ...goal, id: 'hers' }, { ...goal, id: 'hers-private', shared: false }, { ...goal, id: 'theirs', ownerMemberId: THEM }]);
    }
    function serve(): WireRecord[] {
      const pushed: WireRecord[] = [];
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('/v1/sync?')) return Response.json({ seq: 0, records: [], hasMore: false });
        if (url.endsWith('/v1/sync')) { pushed.push(...(JSON.parse(String(init?.body)) as { records: WireRecord[] }).records); return Response.json({ clamped: [] }); }
        return Response.json({ secret: 'c'.repeat(64) });
      }));
      return pushed;
    }
    async function expectBuried(joined: Session, pushed: WireRecord[]): Promise<void> {
      expect(state.rows('familyMembers').filter((m) => !m.deleted).map((m) => m.id)).toEqual([joined.member]);
      await sync.syncNow(joined, NOW);
      expect(pushed.length).toBeGreaterThan(0);
      for (const r of pushed) {
        expect(r.id).not.toContain(OLD_ME);
        expect(r.id).not.toContain(THEM);
        if (['transaction', 'asset', 'member'].includes(r.kind)) expect(r.ownerMemberId).toBe(joined.member);
      }
      for (const id of ['hers', 'hers-private']) expect(state.row('goals', id)).toMatchObject({ deleted: false, shared: false, ownerMemberId: '' });
      expect(state.rows('familyTxns').every((t) => t.deleted)).toBe(true);
      expect(state.rows('familyAssets').every((a) => a.deleted)).toBe(true);
    }

    it('claims a household with the old one buried, and her goals kept', async () => {
      await leftovers([
        { id: sync.familyTxnId(OLD_ME, 'm:1'), sourceKind: 'manual', contentHash: 'h', updatedAt: 1, deleted: false },
        { id: `category:${'c'.repeat(64)}`, sourceKind: 'category', contentHash: 'h', updatedAt: 1, deleted: false },
      ]);
      const pushed = serve();
      await expectBuried(await sync.claimHousehold('https://sync.test', 'سهیل'), pushed);
      expect(state.row('goals', 'theirs')).toBeUndefined();
    });

    it('joins a household with the old one buried, knowing her by her دارایی mark alone', async () => {
      await leftovers([{ id: `asset:${OLD_ME}`, sourceKind: 'asset', contentHash: 'h', updatedAt: 1, deleted: false }]);
      const pushed = serve();
      const pairing = { base: 'https://sync.test', hid: HID, code: '0'.repeat(32), scope: `family:${HID}`, key: crypt.fromBase64Url(session.raw!) };
      await expectBuried(await sync.joinHousehold(pairing, 'سهیل'), pushed);
      expect(state.row('goals', 'theirs')).toBeUndefined();
    });

    it('keeps every goal a browser backup brings back, since nothing in it says which were hers', async () => {
      state.putAll('goals', [{ ...goal, id: 'hers', ownerMemberId: ME }, { ...goal, id: 'theirs', ownerMemberId: THEM }]);
      state.put('publications', { id: sync.familyTxnId(ME, 'm:1'), sourceKind: 'manual', contentHash: 'h', updatedAt: 1, deleted: false });
      const payload = await (await import('../src/backup')).browserPayload();
      // A fresh browser: the file brings the goals, never the session or the publication marks.
      vi.resetModules(); globalThis.indexedDB = new IDBFactory();
      state = await import('../src/state'); sync = await import('../src/sync');
      await state.load();
      await (await import('../src/backup')).applyRestore(payload);
      expect(state.rows('publications')).toEqual([]);
      serve();
      await sync.claimHousehold('https://sync.test', 'سهیل');
      for (const id of ['hers', 'theirs']) expect(state.row('goals', id)).toMatchObject({ deleted: false, shared: false, ownerMemberId: '' });
    });
  });

  it('lands the people a burial took away when a rejoin pulls them again, older stamps and all', async () => {
    const id = sync.familyTxnId(THEM, 'm:1');
    state.put('familyMembers', { id: THEM, name: 'علی', sharesSms: false, avatar: '', updatedAt: NOW - 1000, deleted: false });
    state.put('familyTxns', { id, ownerMemberId: THEM, sourceKind: 'manual', at: 1, day: 1, amountRial: -1, bank: 'MANUAL', merchant: '', updatedAt: NOW - 1000, deleted: false, transfer: false });
    const pages: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/v1/sync?')) return Response.json(pages.shift() ?? { seq: 0, records: [], hasMore: false });
      return Response.json(url.endsWith('/v1/pair') ? { secret: 'c'.repeat(64) } : { clamped: [] });
    }));
    await sync.leaveFamily(session);
    const pairing = { base: session.base, hid: HID, code: '0'.repeat(32), scope: session.scope, key: crypt.fromBase64Url(session.raw!) };
    const rejoined = await sync.joinHousehold(pairing, 'مریم');
    pages.push({ seq: 2, hasMore: false, records: [
      await record(`member:${THEM}`, 'member', JSON.stringify({ memberId: THEM, name: 'علی', sharesSms: false })),
      await record(id, 'transaction', JSON.stringify({ ownerMemberId: THEM, at: 1, amountRial: 1, direction: 'out' })),
    ] });
    await sync.syncNow(rejoined, NOW);
    expect(state.row('familyMembers', THEM)?.deleted).toBe(false);
    expect(state.row('familyTxns', id)?.deleted).toBe(false);
  });

  it('leaves through the server first, then buries the household and forgets the session', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/v1/leave')) bodies.push(JSON.parse(String(init?.body)));
      return Response.json({});
    }));
    await sync.leaveFamily(session);
    const tombstone = (bodies[0] as { record: WireRecord }).record;
    expect(tombstone).toMatchObject({ id: `member:${ME}`, kind: 'member', ownerMemberId: ME, deleted: true });
    expect(JSON.parse((await sync.openRecord(session, tombstone))!)).toEqual({ v: 1, id: `member:${ME}`, deleted: true });
    expect(await sync.loadSession()).toBeNull();
  });

  it('takes a token the server no longer knows as a device already out', async () => {
    const answer = (status: number) => vi.stubGlobal('fetch', vi.fn(async () => (status ? new Response('{}', { status }) : Promise.reject(new TypeError('offline')))));
    answer(200);
    expect(await sync.sessionRejected(session)).toBe(false);
    answer(0);
    expect(await sync.sessionRejected(session)).toBe(false);
    answer(401);
    expect(await sync.sessionRejected(session)).toBe(true);

    state.put('familyMembers', { id: ME, name: 'مریم', sharesSms: false, avatar: '', updatedAt: 1, deleted: false });
    await sync.leaveFamily(session);
    expect(await sync.loadSession()).toBeNull();
    expect(state.row('familyMembers', ME)?.deleted).toBe(true);
  });

  it('sends her note on her own row to the household she pairs into next', async () => {
    state.put('manual', { id: 'one', at: NOW - 60_000, day: 0, amountRial: -60_000, accountId: null, categoryId: null, merchant: '', note: '', createdAt: NOW, updatedAt: NOW, deleted: false });
    state.put('decisions', { id: 'note:m:one', ref: 'm:one', kind: 'note', value: 'قسط', createdAt: NOW, updatedAt: NOW, deleted: false, memberId: ME, familyRef: sync.familyTxnId(ME, 'm:one') });
    const pushed: WireRecord[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/v1/sync?')) return Response.json({ seq: 0, records: [], hasMore: false });
      if (url.endsWith('/v1/sync')) pushed.push(...(JSON.parse(String(init?.body)) as { records: WireRecord[] }).records);
      return Response.json(url.endsWith('/v1/pair') ? { secret: 'c'.repeat(64) } : { clamped: [] });
    }));
    await sync.leaveFamily(session);
    const rejoined = await sync.joinHousehold({ base: session.base, hid: HID, code: '0'.repeat(32), scope: session.scope, key: crypt.fromBase64Url(session.raw!) }, 'مریم');
    await sync.syncNow(rejoined, NOW);
    expect(pushed.filter((r) => r.kind === 'note').map((r) => r.ownerMemberId)).toEqual([rejoined.member]);
  });

  it('keeps the session when a leave fails for any other reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));
    await expect(sync.leaveFamily(session)).rejects.toThrow(sync.SyncHttpError);
    expect((await sync.loadSession())?.token).toBe(session.token);
  });
});

it('hashes UTF-8 the way the phone does', async () => {
  const { sha256Hex } = await import('../src/sms');
  for (const s of ['', 'txn:abc', 'خوراک'.repeat(40)]) expect(sha256Hex(s)).toBe(createHash('sha256').update(s).digest('hex'));
});
