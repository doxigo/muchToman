/**
 * Family sync, as Sync.kt does it: the same records on the wire, the same checks on arrival, the
 * same household operations. The browser is a member like any phone — it publishes its own rows
 * from its own tables and folds everyone else's into them — so nothing here is a companion's
 * shortcut; where this file and Sync.kt disagree, Sync.kt is right.
 *
 * Two things differ, both because a browser is not a phone:
 *  - The scope key is kept as a non-extractable CryptoKey for sealing, and its bytes beside it
 *    only so an invite can put them in the QR. A session paired before the browser kept them has
 *    no bytes and cannot invite (see `pairingUrl`).
 *  - Where the phone's durable_meta keeps sync state, the session and token live in IndexedDB's
 *    `meta` (never in a backup) and the rest in prefs (`SyncPrefs`), so the cursor is written
 *    through the same ordered queue as the rows it covers.
 *
 * Kotlin's `Json { ignoreUnknownKeys = true }` leaves out every field equal to its default, so a
 * phone's member record may carry no `avatar` and its manual transaction no `sourceKind`, `bank`
 * or `categoryKind`. Every payload is therefore read by its envelope's kind, with the Kotlin
 * defaults filled in — never by a `kind` inside the plaintext, which the phone does not send.
 */
import { glyphNamed } from './categoryIcon';
import { generateKey, hexOf, importKey, openSealed, randomHex, seal, toBase64Url } from './crypto';
import { ResponseTooLargeError, readLimited, safeAssetShareItems, timeoutSignal } from './data';
import type { AssetShareItem } from './data';
import { deleteMeta, getMeta, partition, setMeta, withSyncLock } from './db';
import { bankOfRow, familyLocalRef, ledger } from './derived';
import { MAX_SPLIT_PARTS, parseSplit, splitValue } from './edits';
import { tehranDay } from './jalali';
import { MAX_NOTE_CHARS } from './rules';
import { MAX_PLAUSIBLE_RIAL, clampAt, sha256Hex } from './sms';
import type { Category, CategoryKindId, Decision, FamilyMember, Goal, GoalKindId, GoalPeriodId, LedgerEntry, Prefs, Publication, Txn } from './model';
import { batch, commitHousehold, erase, pref, put, putAll, requireSettled, row, rows, setPref, syncWrite } from './state';

// ---- constants (Sync.kt, Ledger.kt, Derived.kt, Rules.kt) ---------------------------------

/**
 * The client half of the server's 24-hour stamp clamp, wider so an honest offline device that
 * pushed through a skewed peer still converges: a record claiming to be written more than two
 * days in the future is treated as written at the horizon.
 */
export const MAX_SYNC_STAMP_SKEW_MS = 48 * 60 * 60 * 1000;
/** `FamilyMember.avatar`'s photo shape: this prefix, then base64 JPEG bytes. */
export const AVATAR_PHOTO_PREFIX = 'b64:';
export const AVATAR_MAN = '👨';
export const AVATAR_WOMAN = '👩';
/** Thumbnail edge in pixels — the largest disc any screen draws. */
export const AVATAR_PX = 128;
/** The longest photo avatar accepted, in base64 characters; the server refuses sealed bodies over 64k. */
export const AVATAR_B64_MAX = 24_000;
/** The one report-exclusion record a household keeps. */
export const REPORT_EXCLUSIONS_RECORD_ID = 'exclusion:report';
const TOKEN_ROTATE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const PUSH_CHUNK = 200;
const PULL_LIMIT = 1000;
/** Sync.kt's read cap. The server keeps a page's records under 768 KiB, so only a hostile one reaches it. */
const MAX_RESPONSE_BYTES = 1 << 20;
/**
 * Sync.kt `SYNC_READ_VERSION`, kept equal to it: what this build can read off the wire. A browser
 * whose stored `syncRead` differs pulls the household from the start once, so the records an
 * older build could not open and moved its cursor past are asked for again.
 *
 * 2: a shared savings goal or cap in another unit (`unitId`/`unitAmount` on the goal record). An
 * older build stored such a goal as its Toman figure, without the unit, so the re-pull has to land
 * it again over that row — which is why applyGoal re-applies the very stamp and editor it holds.
 */
export const SYNC_READ_VERSION = 2;
const MEMBER_FALLBACK = 'عضو خانواده';

// ---- the session -------------------------------------------------------------------------

export interface Session {
  base: string;
  token: string;
  /** When the token was minted; a sync-time rotation runs off it a month later. */
  issuedAt: number;
  device: string;
  member: string;
  scope: string;
  key: CryptoKey;
  /** The scope key's 32 bytes, base64url. Absent on a session paired before the browser kept them. */
  raw?: string;
}

/** The pre-v3 shape too: `name` rode here, and the oldest records kept the key's bytes as numbers. */
interface StoredSession extends Omit<Session, 'key' | 'member' | 'issuedAt'> {
  key: CryptoKey | number[];
  member?: string;
  issuedAt?: number;
  name?: string;
}

const SYNC_IDENTITY = /^[a-f0-9]{16,64}$/;
export const isValidSyncIdentity = (value: string | null | undefined): value is string => !!value && SYNC_IDENTITY.test(value);

export function uuid7(now = Date.now()): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  for (let i = 0; i < 6; i++) b[i] = Math.floor(now / 2 ** (8 * (5 - i))) & 0xff;
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = hexOf(b);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
export const newIdentity = (): string => uuid7().replaceAll('-', '');
export const nextStamp = (previous: number | null | undefined, now: number): number => Math.max(now, (previous ?? 0) + 1);

export async function loadSession(): Promise<Session | null> {
  const stored = await getMeta<StoredSession>('session');
  if (!stored?.base || !stored.token || !stored.scope || !stored.key) return null;
  let changed = false;
  const fresh = (value: string | undefined): string => {
    if (isValidSyncIdentity(value)) return value;
    changed = true;
    return newIdentity();
  };
  const device = fresh(stored.device);
  const member = fresh(stored.member);
  let { key, raw } = stored;
  if (Array.isArray(key)) {
    // The pre-release shape kept the bytes as numbers; they are exactly what an invite needs.
    const bytes = new Uint8Array(key);
    raw = toBase64Url(bytes);
    key = await importKey(bytes);
    changed = true;
  }
  // A missing issue date is written down now, as the phone's META_SYNC_TOKEN_AT is on first read,
  // or a month would never come round for the rotation.
  if (stored.issuedAt == null) changed = true;
  const session: Session = { base: stored.base, token: stored.token, issuedAt: stored.issuedAt ?? Date.now(), device, member, scope: stored.scope, key, raw };
  if (changed) await storeSession(session);
  return session;
}
async function storeSession(session: Session): Promise<void> {
  const { base, token, issuedAt, device, member, scope, key, raw } = session;
  await setMeta('session', { base, token, issuedAt, device, member, scope, key, raw });
}
export function sameHouseholdSession(expected: Session, actual: Session): boolean {
  return expected.base === actual.base && expected.token.split('.')[0] === actual.token.split('.')[0] &&
    expected.member === actual.member && expected.device === actual.device && expected.scope === actual.scope &&
    // CryptoKeys cannot be compared; the bytes can, where both sides still have them.
    (!expected.raw || !actual.raw || expected.raw === actual.raw);
}

/** One family sync or household change at a time, across tabs too. */
export const withFamilySync = <T>(action: () => Promise<T>): Promise<T> => withSyncLock('family', action);

// ---- sync's own prefs ----------------------------------------------------------------------

export interface ReportExclusionsState { ids: string[]; updatedAt: number; editedByMemberId: string }

/**
 * What the phone keeps in durable_meta beside the session, kept here as prefs so a pulled page
 * and its cursor go down one ordered write queue. Not in model.ts's `Prefs`, hence the one cast.
 */
export interface SyncPrefs {
  /** META_SYNC_SEQ. A backup must not carry it back (the phone strips it). */
  syncSeq: number;
  /** META_SYNC_READ: the SYNC_READ_VERSION this browser last pulled the household from the start with. */
  syncRead: number;
  /** META_SYNC_SHARE_SMS — pasted messages count as SMS rows. */
  syncShareSms: boolean;
  syncShareAssets: boolean;
  /** META_SYNC_EXCLUDED_BANKS, sorted: kept out of sharing, transactions and balances both. */
  syncExcludedBanks: string[];
  /** META_SYNC_PRIMARY: the founder, as the server names them on every pull. */
  syncPrimaryMember: string;
  /** META_REPORT_EXCLUSIONS: the LWW state behind `reportExcluded`. Null is a set nobody touched. */
  reportExclusions: ReportExclusionsState | null;
  /** A restore's ask, the browser's own: the next sync pulls everything before it pushes. */
  syncPullFirst: boolean;
}
const SYNC_PREF_DEFAULTS: SyncPrefs = {
  syncSeq: 0, syncRead: 0, syncShareSms: false, syncShareAssets: false, syncExcludedBanks: [], syncPrimaryMember: '',
  reportExclusions: null, syncPullFirst: false,
};
export function syncPref<K extends keyof SyncPrefs>(key: K): SyncPrefs[K] {
  return pref(key) ?? SYNC_PREF_DEFAULTS[key];
}
export function setSyncPref<K extends keyof SyncPrefs>(key: K, value: SyncPrefs[K]): void {
  setPref(key, value as Prefs[K]);
}

// ---- the wire ------------------------------------------------------------------------------

export interface WireRecord {
  id: string;
  scope: string;
  updatedAt: number;
  device: string;
  kind: string;
  ownerMemberId: string;
  authorMemberId: string;
  deleted: boolean;
  nonce: string;
  body: string;
}
/**
 * `settle` brings the local row to the stamp the server clamped this record to (Sync.kt
 * `PreparedRecord.settle`): left ahead, a clock running days fast republishes it at a fresh clamp
 * every sync and refuses the household's newer copies on arrival.
 */
export interface PreparedRecord { wire: WireRecord; publication?: Publication; settle?: (serverAt: number) => void }
export interface SyncResult { sent: number; received: number; unsupportedKinds: string[] }

export class SyncHttpError extends Error {
  readonly code: string;
  constructor(readonly status: number, detail = '') {
    super(`sync ${status}: ${detail}`);
    let code = '';
    try { const value = JSON.parse(detail) as { code?: unknown }; if (typeof value?.code === 'string') code = value.code; } catch { /* not JSON */ }
    this.code = code;
  }
}
/** The browser's IOException: the request never got an answer. */
export class SyncIoError extends Error {}

export function syncErrorFa(error: unknown): string {
  if (error instanceof SyncHttpError) {
    if (error.code === 'invalid_kind') return 'سرویس همگام‌سازی به به‌روزرسانی نیاز داره. تغییرات روی گوشی محفوظ موند.';
    if (error.status === 401 || error.status === 403) return 'دسترسی به خانواده تأیید نشد. تغییرات روی گوشی محفوظ موند.';
    if (error.status === 429) return 'درخواست‌ها زیاد شده. کمی بعد دوباره امتحان کن.';
    return `سرویس همگام‌سازی خطا داد (${error.status}). تغییرات روی گوشی محفوظ موند.`;
  }
  if (error instanceof SyncIoError) return 'متصل نشد. اینترنتت رو چک کن. تغییرات روی گوشی محفوظ موند.';
  return 'همگام‌سازی کامل نشد. تغییرات روی گوشی محفوظ موند.';
}

async function request(url: string, method: string, token: string | null, payload?: string, timeout = 20_000): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      body: payload,
      signal: timeoutSignal(timeout),
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload !== undefined ? { 'content-type': 'application/json' } : {}) },
    });
  } catch (error) {
    throw new SyncIoError(String(error));
  }
  const text = await readLimited(response, MAX_RESPONSE_BYTES).catch((error: unknown) => {
    // Too big is the server's doing, not the connection's: Sync.kt throws it as no IOException.
    throw error instanceof ResponseTooLargeError ? error : new SyncIoError(String(error));
  });
  if (!response.ok) throw new SyncHttpError(response.status, text.slice(0, 120));
  return text;
}

// ---- reading a payload the Kotlin way ------------------------------------------------------

type Json = Record<string, unknown>;
const REQUIRED = Symbol('required');
class Malformed extends Error {}
const isString = (v: unknown): v is string => typeof v === 'string';
const isLong = (v: unknown): v is number => Number.isSafeInteger(v);
const isDouble = (v: unknown): v is number => typeof v === 'number';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isLongOrNull = (v: unknown): v is number | null => v === null || isLong(v);
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString);
const isItems = (v: unknown): v is AssetShareItem[] =>
  Array.isArray(v) && v.every((i) => !!i && typeof i === 'object' && isString((i as Json).name) && isDouble((i as Json).toman));

/** A field as kotlinx reads it: absent takes the default (or fails when there is none), a wrong type fails. */
function field<T>(o: Json, key: string, is: (v: unknown) => v is T, fallback: T | typeof REQUIRED = REQUIRED): T {
  const v = o[key];
  if (v === undefined) {
    if (fallback === REQUIRED) throw new Malformed(key);
    return fallback;
  }
  if (!is(v)) throw new Malformed(key);
  return v;
}
function decode<T>(plain: string, build: (o: Json) => T): T | null {
  try {
    const o = JSON.parse(plain) as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? build(o as Json) : null;
  } catch {
    return null;
  }
}

export interface SyncEntry {
  kind: string; ownerMemberId: string; sourceKind: string; at: number; amountRial: number; direction: string;
  bank: string; categoryId: string; categoryName: string; categoryKind: string; transfer: boolean;
  categoryGlyph: string; categoryEditorId: string; categoryUpdatedAt: number; categoryEditedAt: number;
  /** Compatibility with records written before category ids were synchronized. */
  category: string;
  merchant: string;
  /** Whose spending the owner says this was, when not their own. Absent on every untouched row. */
  member: string;
}
export const parseEntry = (plain: string): SyncEntry | null => decode(plain, (o) => ({
  kind: field(o, 'kind', isString, 'transaction'),
  ownerMemberId: field(o, 'ownerMemberId', isString, ''),
  sourceKind: field(o, 'sourceKind', isString, 'manual'),
  at: field(o, 'at', isLong),
  amountRial: field(o, 'amountRial', isLong),
  direction: field(o, 'direction', isString),
  bank: field(o, 'bank', isString, 'MANUAL'),
  categoryId: field(o, 'categoryId', isString, ''),
  categoryName: field(o, 'categoryName', isString, ''),
  categoryKind: field(o, 'categoryKind', isString, 'expense'),
  transfer: field(o, 'transfer', isBool, false),
  categoryGlyph: field(o, 'categoryGlyph', isString, ''),
  categoryEditorId: field(o, 'categoryEditorId', isString, ''),
  categoryUpdatedAt: field(o, 'categoryUpdatedAt', isLong, 0),
  categoryEditedAt: field(o, 'categoryEditedAt', isLong, 0),
  category: field(o, 'category', isString, ''),
  merchant: field(o, 'merchant', isString, ''),
  member: field(o, 'member', isString, ''),
}));

export interface SyncMemberPayload { memberId: string; name: string; sharesSms: boolean; avatar: string }
export const parseMember = (plain: string): SyncMemberPayload | null => decode(plain, (o) => ({
  memberId: field(o, 'memberId', isString),
  name: field(o, 'name', isString),
  sharesSms: field(o, 'sharesSms', isBool),
  avatar: field(o, 'avatar', isString, ''),
}));

interface SyncAssetPayload { memberId: string; totalToman: number; items: AssetShareItem[] }
const parseAsset = (plain: string): SyncAssetPayload | null => decode(plain, (o) => ({
  memberId: field(o, 'memberId', isString),
  totalToman: field(o, 'totalToman', isDouble),
  items: field(o, 'items', isItems, []).map((i) => ({ name: i.name, toman: i.toman })),
}));

/**
 * A goal or cap in another unit adds `unitId`/`unitAmount` and keeps `targetRial` — its Toman the day
 * it was saved — so a build from before units, which ignores keys it does not know, still shows a
 * Toman figure. A Toman goal's payload carries neither, byte for byte what it always was. ponytail:
 * an older build that edits a goal in dollars publishes it without the unit, and its later stamp
 * wins — Toman from then on. Gone once the household has updated.
 */
export interface SyncGoalPayload {
  goalId: string; nameFa: string; targetRial: number; goalKind: string; categoryId: string; period: string;
  startsOn: number; endsOn: number | null; createdAt: number; ownerMemberId: string; editedByMemberId: string;
  /** Blank for Toman. */
  unitId: string;
  /** Zero for Toman. */
  unitAmount: number;
}
const parseGoal = (plain: string): SyncGoalPayload | null => decode(plain, (o) => ({
  goalId: field(o, 'goalId', isString),
  nameFa: field(o, 'nameFa', isString),
  targetRial: field(o, 'targetRial', isLong),
  goalKind: field(o, 'goalKind', isString),
  categoryId: field(o, 'categoryId', isString, ''),
  period: field(o, 'period', isString),
  startsOn: field(o, 'startsOn', isLong),
  endsOn: field(o, 'endsOn', isLongOrNull, null),
  createdAt: field(o, 'createdAt', isLong),
  ownerMemberId: field(o, 'ownerMemberId', isString),
  editedByMemberId: field(o, 'editedByMemberId', isString),
  unitId: field(o, 'unitId', isString, ''),
  unitAmount: field(o, 'unitAmount', isDouble, 0),
}));

/** A category a split names beside the lead one — enough to draw it on a device that never saw it. */
interface SyncSplitCategory { id: string; name: string; kind: string; glyph: string; editedAt: number }
const isObjects = (v: unknown): v is Json[] => Array.isArray(v) && v.every((c) => !!c && typeof c === 'object' && !Array.isArray(c));
/** Read as kotlinx reads SyncSplitCategory: a field there of the wrong type fails the whole record. */
const splitCategoryOf = (c: Json): SyncSplitCategory => ({
  id: field(c, 'id', isString),
  name: field(c, 'name', isString),
  kind: field(c, 'kind', isString),
  glyph: field(c, 'glyph', isString, ''),
  editedAt: field(c, 'editedAt', isLong, 0),
});

interface SyncCategoryPayload {
  target: string; categoryId: string; categoryName: string; categoryKind: string; categoryGlyph: string;
  editedByMemberId: string; categoryEditedAt: number;
  /** The row in parts, blank when it is one; `categoryId` stays the biggest part (Sync.kt). */
  split: string; splitCategories: SyncSplitCategory[];
}
const parseCategory = (plain: string): SyncCategoryPayload | null => decode(plain, (o) => ({
  target: field(o, 'target', isString),
  categoryId: field(o, 'categoryId', isString),
  categoryName: field(o, 'categoryName', isString),
  categoryKind: field(o, 'categoryKind', isString),
  categoryGlyph: field(o, 'categoryGlyph', isString, ''),
  editedByMemberId: field(o, 'editedByMemberId', isString),
  categoryEditedAt: field(o, 'categoryEditedAt', isLong, 0),
  split: field(o, 'split', isString, ''),
  splitCategories: field(o, 'splitCategories', isObjects, []).map(splitCategoryOf),
}));

interface SyncExclusionPayload { categoryIds: string[]; editedByMemberId: string }
const parseExclusion = (plain: string): SyncExclusionPayload | null => decode(plain, (o) => ({
  categoryIds: field(o, 'categoryIds', isStrings),
  editedByMemberId: field(o, 'editedByMemberId', isString),
}));

interface SyncNotePayload { target: string; note: string; editedByMemberId: string }
const parseNote = (plain: string): SyncNotePayload | null => decode(plain, (o) => ({
  target: field(o, 'target', isString),
  note: field(o, 'note', isString),
  editedByMemberId: field(o, 'editedByMemberId', isString),
}));

/**
 * A delete, said inside the ciphertext. No field has a default: the old contentless shape must
 * fail to parse, so a compromised server cannot mint a delete by flipping the envelope's flag.
 */
export const parseTombstone = (plain: string): { v: number; id: string; deleted: boolean } | null => decode(plain, (o) => ({
  v: field(o, 'v', isLong),
  id: field(o, 'id', isString),
  deleted: field(o, 'deleted', isBool),
}));
const tombstonePayload = (id: string): string => JSON.stringify({ v: 1, id, deleted: true });

interface PullBody {
  /** Null where an envelope would not read: the page keeps its length, so its cursor still moves. */
  seq: number; records: (WireRecord | null)[]; primaryMemberId: string; hasMore: boolean | null; rotationClientSecret: boolean;
}
const isWire = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
/**
 * One envelope, or null — dropped alone, never the page: one bad row failing the whole pull
 * would hold every device's cursor on it for ever.
 */
function wireOf(r: unknown): WireRecord | null {
  try {
    if (!isWire(r)) throw new Malformed('record');
    return {
      id: field(r, 'id', isString),
      scope: field(r, 'scope', isString),
      updatedAt: field(r, 'updatedAt', isLong),
      device: field(r, 'device', isString),
      kind: field(r, 'kind', isString, 'legacy'),
      ownerMemberId: field(r, 'ownerMemberId', isString, ''),
      authorMemberId: field(r, 'authorMemberId', isString, ''),
      deleted: field(r, 'deleted', isBool, false),
      nonce: field(r, 'nonce', isString),
      body: field(r, 'body', isString),
    };
  } catch (error) {
    console.warn('skipped a malformed pulled record', error);
    return null;
  }
}
function parsePull(text: string): PullBody {
  const body = decode(text, (o) => ({
    seq: field(o, 'seq', isLong, 0),
    records: field(o, 'records', (v): v is unknown[] => Array.isArray(v), []).map(wireOf),
    primaryMemberId: field(o, 'primaryMemberId', isString, ''),
    hasMore: field(o, 'hasMore', (v): v is boolean | null => v === null || isBool(v), null),
    rotationClientSecret: field(o, 'rotationClientSecret', isBool, false),
  }));
  if (!body) throw new Error('malformed pull');
  return body;
}

// ---- ids and the shapes both sides store ---------------------------------------------------

const blank = (s: string | null | undefined): boolean => !s || !s.trim();
const withoutControls = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
const utf8Hex = (value: string): string => hexOf(new TextEncoder().encode(value));

export const familyTxnId = (memberId: string, localRef: string): string => `txn:${memberId}:${utf8Hex(localRef)}`;
export function ownerOfFamilyTxnId(familyRef: string): string | null {
  if (!familyRef.startsWith('txn:')) return null;
  const owner = familyRef.split(':')[1];
  return blank(owner) ? null : owner;
}
function hexText(value: string): string | null {
  if (value.length % 2 !== 0 || !/^[0-9a-f]*$/.test(value)) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return new TextDecoder().decode(bytes);
}
export function localRefOfFamilyTxn(familyRef: string, memberId: string): string | null {
  const [head, owner, ...rest] = familyRef.split(':');
  if (!rest.length || head !== 'txn' || owner !== memberId) return null;
  return hexText(rest.join(':'));
}
const memberRecordId = (memberId: string): string => `member:${memberId}`;
const assetRecordId = (memberId: string): string => `asset:${memberId}`;
const categoryRecordId = (familyRef: string): string => `category:${sha256Hex(familyRef)}`;
const noteRecordId = (familyRef: string): string => `note:${sha256Hex(familyRef)}`;
/** Keyed by the goal and not by who made it: any member may move a household budget. */
export const goalRecordId = (goalId: string): string => `goal:${goalId}`;
const removePrefix = (s: string, prefix: string): string => (s.startsWith(prefix) ? s.slice(prefix.length) : s);

export const clampSyncStamp = (stamp: number, now: number): number => Math.min(stamp, now + MAX_SYNC_STAMP_SKEW_MS);

const safeSyncedText = (value: string, max: number, fallback = ''): string => {
  const clean = withoutControls(value).trim().slice(0, max);
  return blank(clean) ? fallback : clean;
};
export const cleanMemberName = (value: string): string => safeSyncedText(value, 32, MEMBER_FALLBACK);
/** Somebody else's words: the newline survives, because a note is prose. */
const safeSyncedNote = (value: string): string =>
  value.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '').trim().slice(0, MAX_NOTE_CHARS);
/** A face another phone chose, held to the two shapes this build renders; anything else is the initial. */
export const safeSyncedAvatar = (value: string): string => value.startsWith(AVATAR_PHOTO_PREFIX)
  ? (value.length <= AVATAR_B64_MAX ? value : '')
  : withoutControls(value).trim().slice(0, 16);

/** A mark another device chose, kept only if this build draws it; blank falls back to the name. */
const safeSyncedGlyph = (value: string): string => glyphNamed(withoutControls(value).trim()) ?? '';

/** When her name and mark for this category were set; 0 for a shipped one nobody has edited. */
const editedAt = (c: Category): number => (blank(c.glyph) ? 0 : c.updatedAt);

/**
 * Category ids in the one shape both sides store and send: canonical (trimmed, deduplicated,
 * sorted) so two phones holding one set build one byte string, and capped so the payload cannot
 * outgrow the server's body cap. Truncated before trimming, so the function is idempotent.
 */
export function safeExcludedCategoryIds(ids: Iterable<string>): string[] {
  const out = [...ids].map((id) => withoutControls(id).slice(0, 80).trim()).filter((id) => !blank(id));
  return [...new Set(out)].sort().slice(0, 400);
}

/** One goal as it goes on the wire, built here and nowhere else — the fixed point the publish loop rests on. */
export function goalPayload(goal: Goal): string {
  return JSON.stringify({
    kind: 'goal',
    goalId: goal.id,
    nameFa: safeSyncedText(goal.nameFa, 40, 'بی‌نام'),
    targetRial: goal.targetRial,
    goalKind: goal.kind,
    categoryId: safeSyncedText(goal.categoryId ?? '', 80),
    period: goal.period,
    startsOn: goal.startsOn,
    endsOn: goal.endsOn,
    createdAt: goal.createdAt,
    ownerMemberId: goal.ownerMemberId,
    editedByMemberId: goal.editedByMemberId,
    // Left out of a Toman goal's, as kotlinx leaves out a default: nothing republished for it.
    ...(goal.unitId ? { unitId: goal.unitId, unitAmount: goal.unitAmount ?? 0 } : {}),
  });
}
export function reportExclusionsPayload(ids: Iterable<string>, editor: string): string {
  return JSON.stringify({ kind: 'exclusion', categoryIds: safeExcludedCategoryIds(ids), editedByMemberId: editor });
}

/** Last write wins, the editor's id breaking a same-millisecond tie. */
export const syncedEditWins = (existingAt: number | null | undefined, existingEditor: string, incomingAt: number, incomingEditor: string): boolean =>
  existingAt == null || existingAt < incomingAt || (existingAt === incomingAt && existingEditor < incomingEditor);

export const categoryUpdateWins = (existingAt: number | null | undefined, existingEditor: string, incomingAt: number, incomingEditor: string): boolean =>
  existingAt == null || incomingAt > existingAt || (incomingAt === existingAt && incomingEditor > existingEditor) ||
  (incomingAt === 0 && existingAt === 0 && incomingEditor === existingEditor);

/**
 * Sync.kt `syncedEditor`: the server's word for who pushed a filing or note, else the sealed name.
 * Null when both are there and disagree — either side forging the other wins a draw it should lose.
 * Only its editor publishes one; goals and the exclusion set are re-sent by every holder after a
 * renewal, sealed with the last editor's name, so they keep the plain rule.
 */
const syncedEditor = (record: WireRecord, sealed: string): string | null =>
  blank(record.authorMemberId) ? sealed : (blank(sealed) || sealed === record.authorMemberId) ? record.authorMemberId : null;

/**
 * Sync.kt `syncedGoalDaysSane`: days the Jalali arithmetic can place. They reach every member's
 * آینده tab, and `jalCal` throws past its table, so one far-off day blanks it on every device.
 */
export const syncedGoalDaysSane = (startsOn: number, endsOn: number | null, now: number): boolean => {
  const last = tehranDay(now) + 36_500;
  return startsOn >= 0 && startsOn <= last && (endsOn == null || (endsOn >= startsOn && endsOn <= last));
};

export const resolvedTransactionOwner = (wireKind: string, wireOwner: string, authenticatedAuthor: string): string =>
  wireKind === 'legacy' ? authenticatedAuthor : (blank(wireOwner) ? authenticatedAuthor : wireOwner);

// ---- publishing: outgoingRecords ----------------------------------------------------------

/**
 * Which shared transaction an answer is about, in the household's own naming: the decision's
 * family ref, else the transaction's, else — one of her own rows — the ref she builds. A row that
 * came from the family carrying neither cannot be named to anybody, so it is left alone.
 */
function familyTargetOf(decision: Decision, txn: Txn | undefined, member: string): string | null {
  if (!blank(decision.familyRef)) return decision.familyRef;
  if (txn && !blank(txn.familyRef)) return txn.familyRef;
  return decision.ref.startsWith('f:') ? null : familyTxnId(member, decision.ref);
}

/**
 * Whether an answer about one row may leave this device: it inherits every gate the transaction
 * rides, and only her own answers go — somebody else's arrived as their record and stays theirs.
 * Only about a row this device can still find: one hidden, deleted or buried is a row nobody is
 * shown, with no bank for the veto to read and no transaction for the record to name.
 */
export function decisionMayLeave(decision: Decision, txn: Txn | undefined, shareSms: boolean, member: string, excludedBanks: Set<string>): boolean {
  if (!blank(decision.memberId) && decision.memberId !== member) return false;
  if (!txn) return false;
  if (!blank(txn.familyRef)) return true;
  if (!shareSms && (txn.sourceKind === 'sms' || decision.ref.startsWith('s:'))) return false;
  return !excludedBanks.has(bankOfRow(txn));
}

export interface PublishInput {
  session: Session;
  now: number;
  /** The ledger as derived.ts builds it — her rows and the family's. */
  entries: LedgerEntry[];
  /** Her own member row, already squared with the SMS switch. */
  member: FamilyMember;
  publications: Publication[];
  /** Every goal, deleted ones included. */
  goals: Goal[];
  /** Every decision, retracted ones included. */
  decisions: Decision[];
  /** Every category; archived ones are left out here, as `categories().all()` leaves them out. */
  categories: Category[];
  shareSms: boolean;
  shareAssets: boolean;
  excludedBanks: string[];
  /** Her دارایی as she shares it, or null when there are no prices to hand. */
  assets: AssetShareItem[] | null;
  exclusions: ReportExclusionsState | null;
}

interface Draft {
  id: string; kind: string; owner: string; updatedAt: number; payload: string; deleted?: boolean; publication?: Publication;
  settle?: (serverAt: number) => void;
}

/** Sync.kt `settleAnswers`: her answers about one row, never raised, only brought back to the server's stamp. */
const settleAnswers = (ref: string, ...kinds: string[]) => (serverAt: number): void => {
  for (const kind of kinds) {
    const answer = row('decisions', `${kind}:${ref}`);
    if (answer && answer.updatedAt > serverAt) put('decisions', { ...answer, updatedAt: serverAt });
  }
};
const settleGoal = (id: string) => (serverAt: number): void => {
  const goal = row('goals', id);
  if (goal && goal.updatedAt > serverAt) put('goals', { ...goal, updatedAt: serverAt });
};

function shareableTransaction(entry: LedgerEntry, shareSms: boolean, excludedBanks: Set<string>): boolean {
  const txn = entry.txn;
  return !entry.duplicate && blank(txn.familyRef) && blank(txn.ownerMemberId) &&
    txn.signedRial != null && (shareSms || txn.sourceKind !== 'sms') && !excludedBanks.has(bankOfRow(txn));
}

export function smsSharingPreview(entries: LedgerEntry[], excludedBanks: string[]): LedgerEntry[] {
  const excluded = new Set(excludedBanks);
  return entries.filter((entry) => entry.txn.sourceKind === 'sms' && shareableTransaction(entry, true, excluded));
}

/** Emit drafts in kind order so sync can seal and send a single batch at a time. */
function* outgoingDrafts(p: PublishInput): Generator<Draft> {
  const { session, now } = p;
  const me = session.member;
  const excludedBanks = new Set(p.excludedBanks);

  const publications = new Map(p.publications.map((pub) => [pub.id, pub]));
  // The profile goes when it is new to this household or its content moved. It used to ride
  // every sync for the server to drop on an equal stamp — an avatar's worth of upload each time.
  const profileId = memberRecordId(p.member.id);
  const profile = JSON.stringify({ kind: 'member', memberId: p.member.id, name: p.member.name, sharesSms: p.member.sharesSms, avatar: p.member.avatar });
  const profileHash = sha256Hex(profile);
  const profileMark = publications.get(profileId);
  if (!profileMark || profileMark.deleted || profileMark.contentHash !== profileHash) {
    yield {
      id: profileId, kind: 'member', owner: p.member.id, updatedAt: p.member.updatedAt, payload: profile,
      publication: { id: profileId, sourceKind: 'member', contentHash: profileHash, updatedAt: p.member.updatedAt, deleted: false },
    };
  }

  const categoryById = new Map(p.categories.filter((c) => !c.archived).map((c) => [c.id, c]));
  const categoryDecisions = p.decisions.filter((d) => d.kind === 'category' && !d.deleted);
  const categoryDecisionByRef = new Map(categoryDecisions.map((d) => [d.ref, d]));
  const activeIds = new Set<string>();

  for (const entry of p.entries) {
    if (!shareableTransaction(entry, p.shareSms, excludedBanks)) continue;
    const txn = entry.txn;
    const signed = txn.signedRial;
    if (signed == null) continue;
    const sourceKind = txn.sourceKind;
    const id = familyTxnId(me, txn.ref);
    activeIds.add(id);
    const category = categoryById.get(entry.categoryId);
    const decision = categoryDecisionByRef.get(txn.ref);
    const payload = JSON.stringify({
      kind: 'transaction',
      ownerMemberId: me,
      sourceKind,
      at: txn.at,
      amountRial: Math.abs(signed),
      direction: signed > 0 ? 'in' : 'out',
      bank: txn.bank,
      categoryId: entry.categoryId,
      categoryName: entry.categoryFa,
      categoryKind: category?.kind ?? 'expense',
      transfer: entry.transfer,
      categoryGlyph: category?.glyph ?? '',
      categoryEditorId: blank(decision?.memberId) ? me : decision!.memberId,
      categoryUpdatedAt: decision?.updatedAt ?? 0,
      categoryEditedAt: category ? editedAt(category) : 0,
      merchant: txn.merchant,
      // Absent, not blank, on a row nobody moved: kotlinx leaves defaults out, and an untouched
      // row's payload has to stay byte for byte what it was or every row republishes at once.
      ...(entry.ownerMemberId !== me && !blank(entry.ownerMemberId) ? { member: entry.ownerMemberId } : {}),
    });
    const contentHash = sha256Hex(payload);
    const previous = publications.get(id);
    if (previous && !previous.deleted && previous.contentHash === contentHash) continue;
    const updatedAt = nextStamp(previous?.updatedAt, now);
    yield { id, kind: 'transaction', owner: me, updatedAt, payload, publication: { id, sourceKind, contentHash, updatedAt, deleted: false } };
  }

  for (const publication of publications.values()) {
    // Only transaction publications sweep here; every other kind answers for itself, so the next
    // kind cannot forget to exempt itself and be swept as a "transaction" the server refuses.
    if (publication.sourceKind !== 'sms' && publication.sourceKind !== 'manual') continue;
    if (publication.deleted || activeIds.has(publication.id)) continue;
    const updatedAt = nextStamp(publication.updatedAt, now);
    yield {
      id: publication.id, kind: 'transaction', owner: me, updatedAt, payload: tombstonePayload(publication.id), deleted: true,
      publication: { ...publication, contentHash: '', updatedAt, deleted: true },
    };
  }

  // دارایی is one record per person, replaced wholesale, tombstoned the sync after sharing stops.
  const assetId = assetRecordId(me);
  const assetPublication = publications.get(assetId);
  if (p.assets && p.shareAssets) {
    const shared = safeAssetShareItems(p.assets);
    const payload = JSON.stringify({ kind: 'asset', memberId: me, totalToman: shared.reduce((sum, i) => sum + i.toman, 0), items: shared });
    const contentHash = sha256Hex(payload);
    if (!assetPublication || assetPublication.deleted || assetPublication.contentHash !== contentHash) {
      const updatedAt = nextStamp(assetPublication?.updatedAt, now);
      yield { id: assetId, kind: 'asset', owner: me, updatedAt, payload, publication: { id: assetId, sourceKind: 'asset', contentHash, updatedAt, deleted: false } };
    }
  } else if (assetPublication && !assetPublication.deleted && !p.shareAssets) {
    // Only her switch unshares: null prices with the switch on leave the record standing.
    const updatedAt = nextStamp(assetPublication.updatedAt, now);
    yield {
      id: assetId, kind: 'asset', owner: me, updatedAt, payload: tombstonePayload(assetId), deleted: true,
      publication: { ...assetPublication, contentHash: '', updatedAt, deleted: true },
    };
  }

  // Shared budgets and goals, one record each. Every device that knows one holds a publication
  // for it (applyGoal writes one), so a device that only ever received a goal stays quiet.
  for (const goal of p.goals) {
    const goalId = goalRecordId(goal.id);
    const previous = publications.get(goalId);
    const owner = blank(goal.ownerMemberId) ? me : goal.ownerMemberId;
    if (goal.shared && !goal.deleted) {
      const payload = goalPayload(goal);
      const contentHash = sha256Hex(payload);
      if (previous && !previous.deleted && previous.contentHash === contentHash && previous.updatedAt >= goal.updatedAt) continue;
      // Stamped from the edit, not from this moment: the stamp is what decides whose edit won.
      const updatedAt = nextStamp(previous?.updatedAt, goal.updatedAt);
      yield {
        id: goalId, kind: 'goal', owner, updatedAt, payload, publication: { id: goalId, sourceKind: 'goal', contentHash, updatedAt, deleted: false },
        settle: settleGoal(goal.id),
      };
    } else {
      // Never shared, or already retracted: nothing out there to take back.
      if (!previous || previous.deleted) continue;
      const updatedAt = nextStamp(previous.updatedAt, goal.updatedAt);
      yield {
        id: goalId, kind: 'goal', owner, updatedAt, payload: tombstonePayload(goalId), deleted: true,
        publication: { ...previous, contentHash: '', updatedAt, deleted: true }, settle: settleGoal(goal.id),
      };
    }
  }

  // The report's excluded categories: only a set somebody here actually touched, never a tombstone.
  const exclusions = p.exclusions;
  if (exclusions && exclusions.updatedAt > 0) {
    const editor = blank(exclusions.editedByMemberId) ? me : exclusions.editedByMemberId;
    const payload = reportExclusionsPayload(exclusions.ids, editor);
    const contentHash = sha256Hex(payload);
    const previous = publications.get(REPORT_EXCLUSIONS_RECORD_ID);
    if (!previous || previous.deleted || previous.contentHash !== contentHash || previous.updatedAt < exclusions.updatedAt) {
      const updatedAt = nextStamp(previous?.updatedAt, exclusions.updatedAt);
      yield {
        id: REPORT_EXCLUSIONS_RECORD_ID, kind: 'exclusion', owner: editor, updatedAt, payload,
        publication: { id: REPORT_EXCLUSIONS_RECORD_ID, sourceKind: 'exclusion', contentHash, updatedAt, deleted: false },
        settle: (serverAt) => {
          const state = syncPref('reportExclusions');
          if (state && state.updatedAt > serverAt) setSyncPref('reportExclusions', { ...state, updatedAt: serverAt });
        },
      };
    }
  }

  const entriesByRef = new Map<string, LedgerEntry>();
  for (const e of p.entries) {
    if (!blank(e.txn.familyRef) || shareableTransaction(e, p.shareSms, excludedBanks)) entriesByRef.set(e.txn.ref, e);
  }
  const splits = new Map(p.decisions.filter((d) => d.kind === 'split' && !d.deleted).map((d) => [d.ref, parseSplit(d.value)]));
  for (const decision of categoryDecisions) {
    const categoryId = decision.value;
    if (categoryId == null) continue;
    const txn = entriesByRef.get(decision.ref)?.txn;
    if (!decisionMayLeave(decision, txn, p.shareSms, me, excludedBanks)) continue;
    const target = familyTargetOf(decision, txn, me);
    if (!target) continue;
    const category = categoryById.get(categoryId);
    if (!category) continue;
    const split = splits.get(decision.ref) ?? [];
    const splitCategories = split.flatMap(([id]) => {
      const c = categoryById.get(id);
      return c && !c.builtin && c.id !== category.id
        ? [{ id: c.id, name: c.nameFa, kind: c.kind, ...(c.glyph ? { glyph: c.glyph } : {}), ...(editedAt(c) ? { editedAt: editedAt(c) } : {}) }]
        : [];
    });
    const payload = JSON.stringify({
      kind: 'category', target, categoryId: category.id, categoryName: category.nameFa, categoryKind: category.kind,
      categoryGlyph: category.glyph, editedByMemberId: blank(decision.memberId) ? me : decision.memberId, categoryEditedAt: editedAt(category),
      ...(split.length ? { split: splitValue(split) } : {}),
      ...(splitCategories.length ? { splitCategories } : {}),
    });
    const id = categoryRecordId(target);
    const contentHash = sha256Hex(payload);
    const previous = publications.get(id);
    if (previous && !previous.deleted && previous.contentHash === contentHash) continue;
    const updatedAt = nextStamp(previous?.updatedAt, decision.updatedAt);
    yield {
      id, kind: 'category', owner: ownerOfFamilyTxnId(target) ?? me, updatedAt, payload,
      publication: { id, sourceKind: 'category', contentHash, updatedAt, deleted: false }, settle: settleAnswers(decision.ref, 'category', 'split'),
    };
  }

  // Notes go out on records of their own; a retracted one is walked too, or her words stay put.
  for (const decision of p.decisions) {
    if (decision.kind !== 'note') continue;
    const txn = entriesByRef.get(decision.ref)?.txn;
    if (!decisionMayLeave(decision, txn, p.shareSms, me, excludedBanks)) continue;
    const target = familyTargetOf(decision, txn, me);
    if (!target) continue;
    const id = noteRecordId(target);
    const previous = publications.get(id);
    const note = decision.deleted ? '' : decision.value ?? '';
    if (blank(note) && (!previous || previous.deleted)) continue;
    const payload = JSON.stringify({ kind: 'note', target, note, editedByMemberId: blank(decision.memberId) ? me : decision.memberId });
    const contentHash = sha256Hex(payload);
    if (previous && !previous.deleted && previous.contentHash === contentHash) continue;
    const updatedAt = nextStamp(previous?.updatedAt, decision.updatedAt);
    yield {
      id, kind: 'note', owner: ownerOfFamilyTxnId(target) ?? me, updatedAt, payload,
      publication: { id, sourceKind: 'note', contentHash, updatedAt, deleted: false }, settle: settleAnswers(decision.ref, 'note'),
    };
  }
}

async function prepareBatch(session: Session, drafts: Draft[]): Promise<PreparedRecord[]> {
  return Promise.all(drafts.map(async (d) => ({
    wire: await wireRecord(session, d.id, d.kind, d.owner, d.updatedAt, d.payload, d.deleted), publication: d.publication, settle: d.settle,
  })));
}

function* outgoingBatches(p: PublishInput): Generator<Draft[]> {
  let batch: Draft[] = [];
  for (const draft of outgoingDrafts(p)) {
    if (batch.length && (batch.length === PUSH_CHUNK || batch[0].kind !== draft.kind)) {
      yield batch;
      batch = [];
    }
    batch.push(draft);
  }
  if (batch.length) yield batch;
}

export async function outgoingRecords(p: PublishInput): Promise<PreparedRecord[]> {
  const out: PreparedRecord[] = [];
  for (const batch of outgoingBatches(p)) out.push(...await prepareBatch(p.session, batch));
  return out;
}

async function wireRecord(session: Session, id: string, kind: string, ownerMemberId: string, updatedAt: number, payload: string, deleted = false): Promise<WireRecord> {
  const { nonce, body } = await seal(session.key, payload, recordAad(session.scope, kind, id));
  return { id, scope: session.scope, updatedAt, device: session.device, kind, ownerMemberId, authorMemberId: '', deleted, nonce, body };
}

/**
 * Sync.kt `recordAad`, byte for byte: the scope, kind and id a record's ciphertext is bound to as
 * AES-GCM additional data, so a server cannot serve one sealed body under another id or kind.
 * The id goes last, so a `|` inside one cannot shift a field; never the stamp, which the server clamps.
 */
export const recordAad = (scope: string, kind: string, id: string): string => `mt1|${scope}|${kind}|${id}`;

/**
 * Sync.kt `openRecord`: opened under the name it arrived with, else as the unbound seal every
 * record before `recordAad` wore.
 *
 * ponytail: the fallback keeps those legacy ciphertexts clonable under any id until their owner
 * rewrites them — an unchanged record is never resent — and with the stamp outside the seal a
 * stale body replayed under its own id at a higher envelope stamp still opens. The upgrade is a
 * release that re-seals everything, then one that drops the fallback once every household has run it.
 */
export async function openRecord(session: Session, record: WireRecord): Promise<string | null> {
  return (await openSealed(session.key, record.nonce, record.body, recordAad(session.scope, record.kind, record.id))) ??
    openSealed(session.key, record.nonce, record.body);
}

// ---- applying: applyRecord ------------------------------------------------------------------

function ensureMemberPlaceholder(id: string): void {
  if (!row('familyMembers', id)) put('familyMembers', { id, name: MEMBER_FALLBACK, sharesSms: false, avatar: '', updatedAt: 0, deleted: false });
}

/**
 * The category row a synced record asks for, or null when this device's row already says it.
 * A newer edit replaces the row, "newer" by the editor's own stamp; a blank mark is never an edit.
 */
export function syncedCategory(existing: Category | undefined, id: string, name: string, kind: CategoryKindId, glyph: string, editedAtStamp: number, arrivedAt: number): Category | null {
  const stamp = editedAtStamp > 0 ? editedAtStamp : arrivedAt;
  if (!existing) {
    return { id, parentId: null, nameFa: blank(name) ? 'دسته‌بندی نشده' : name, kind, sort: 500, builtin: false, archived: false, updatedAt: stamp, glyph };
  }
  if (blank(glyph)) return null;
  if (!blank(existing.glyph) && editedAtStamp <= existing.updatedAt) return null;
  const next = { ...existing, nameFa: blank(name) ? existing.nameFa : name, glyph, updatedAt: stamp };
  return next.nameFa !== existing.nameFa || next.glyph !== existing.glyph ? next : null;
}

function putSyncedCategory(id: string, name: string, kind: string, glyph: string, editedAtStamp: number, arrivedAt: number, now: number): boolean {
  const next = syncedCategory(
    row('categories', id), id, safeSyncedText(name, 60),
    kind === 'expense' || kind === 'income' || kind === 'transfer' ? kind : 'expense',
    safeSyncedGlyph(glyph),
    // Clamped like every other stamp inside a payload, or one skewed clock pins its mark for ever.
    clampSyncStamp(Math.max(editedAtStamp, 0), now),
    arrivedAt,
  );
  if (!next) return false;
  put('categories', next);
  return true;
}

/** The live answer of one kind about one ref — `forRef`, which hides a retracted one. */
const liveDecision = (ref: string, kind: 'category' | 'note'): Decision | undefined => {
  const d = row('decisions', `${kind}:${ref}`);
  return d && !d.deleted ? d : undefined;
};

function applyMember(record: WireRecord, payload: SyncMemberPayload): boolean {
  const memberId = payload.memberId;
  if (blank(memberId)) return false;
  // The sealed id names the record it arrived on, or one member's would rewrite another's name and face.
  if (record.id !== memberRecordId(memberId)) return false;
  if (!blank(record.ownerMemberId) && record.ownerMemberId !== memberId) return false;
  const previous = row('familyMembers', memberId);
  if (previous && previous.updatedAt > record.updatedAt) return false;
  put('familyMembers', {
    id: memberId, name: safeSyncedText(payload.name, 32, MEMBER_FALLBACK), sharesSms: payload.sharesSms,
    avatar: safeSyncedAvatar(payload.avatar), updatedAt: record.updatedAt, deleted: record.deleted,
  });
  return true;
}

function applyTransaction(session: Session, record: WireRecord, payload: SyncEntry, now: number): boolean {
  const owner = resolvedTransactionOwner(record.kind, record.ownerMemberId, record.authorMemberId);
  if (blank(owner) || owner === session.member) return false;
  if (!blank(payload.ownerMemberId) && payload.ownerMemberId !== owner) return false;
  const familyRef = record.id.startsWith('txn:') ? record.id : familyTxnId(owner, record.id);
  if (ownerOfFamilyTxnId(familyRef) !== owner) return false;
  const existing = row('familyTxns', familyRef);
  if (payload.direction !== 'in' && payload.direction !== 'out') return false;
  if (payload.amountRial < 0 || payload.amountRial > MAX_PLAUSIBLE_RIAL) return false;
  if (existing && existing.updatedAt > record.updatedAt) return false;
  // Somebody who has left or been removed: their rows went with them, and an older copy arriving
  // behind the tombstone must not bring them back.
  if (row('familyMembers', owner)?.deleted) return false;
  ensureMemberPlaceholder(owner);
  const sourceKind = payload.sourceKind === 'sms' || payload.sourceKind === 'manual' ? payload.sourceKind : record.id.startsWith('s:') ? 'sms' : 'manual';
  // Clamped as a message's stamp is: a poison `at` derives a day the Jalali arithmetic throws on,
  // and the ledger would stop publishing on every member's device.
  const at = clampAt(payload.at, now);
  put('familyTxns', {
    id: familyRef, ownerMemberId: owner, sourceKind, at, day: tehranDay(at),
    amountRial: payload.direction === 'in' ? payload.amountRial : -payload.amountRial || 0,
    bank: safeSyncedText(payload.bank, 40, 'MANUAL'), merchant: safeSyncedText(payload.merchant, 120),
    updatedAt: record.updatedAt, deleted: false, transfer: payload.transfer,
  });

  // Whose spending the owner says it was. Only the owner writes this record, so its own stamp
  // settles it: a blank one takes an earlier attribution back.
  const localRef = familyLocalRef(familyRef);
  const attributedTo = isValidSyncIdentity(payload.member) && payload.member !== owner ? payload.member : '';
  const attributed = row('decisions', `member:${localRef}`);
  if (attributedTo || (attributed && !attributed.deleted)) {
    put('decisions', {
      id: `member:${localRef}`, ref: localRef, kind: 'member', value: attributedTo,
      createdAt: attributed?.createdAt ?? record.updatedAt, updatedAt: record.updatedAt, deleted: !attributedTo,
      memberId: owner, familyRef,
    });
  }

  const categoryId = safeSyncedText(payload.categoryId, 80);
  if (!blank(categoryId)) {
    putSyncedCategory(categoryId, blank(payload.categoryName) ? payload.category : payload.categoryName, payload.categoryKind,
      payload.categoryGlyph, payload.categoryEditedAt, record.updatedAt, now);
    const localRef = familyLocalRef(familyRef);
    const existingDecision = liveDecision(localRef, 'category');
    // Same skew bound as the envelope stamp: this one rides inside the payload.
    const categoryUpdatedAt = clampSyncStamp(Math.max(payload.categoryUpdatedAt, 0), now);
    const categoryEditorId = blank(payload.categoryEditorId) ? owner : payload.categoryEditorId;
    if (categoryUpdateWins(existingDecision?.updatedAt, existingDecision?.memberId ?? '', categoryUpdatedAt, categoryEditorId)) {
      put('decisions', {
        id: `category:${localRef}`, ref: localRef, kind: 'category', value: categoryId,
        createdAt: existingDecision?.createdAt ?? categoryUpdatedAt, updatedAt: categoryUpdatedAt, deleted: false,
        memberId: categoryEditorId, familyRef,
      });
    }
  }
  return true;
}

function answerTarget(session: Session, target: string): string | null {
  const targetOwner = ownerOfFamilyTxnId(target);
  if (!targetOwner) return null;
  return targetOwner === session.member ? localRefOfFamilyTxn(target, session.member) : familyLocalRef(target);
}

function applyCategory(session: Session, record: WireRecord, payload: SyncCategoryPayload, now: number): boolean {
  // The id is the hash of its target: a filing served under another row's record is not that row's.
  if (record.id !== categoryRecordId(payload.target)) return false;
  const localRef = answerTarget(session, payload.target);
  if (localRef == null) return false;
  const categoryId = safeSyncedText(payload.categoryId, 80);
  if (blank(categoryId)) return false;
  // A new mark is news even when the filing it rides on is not.
  const remarked = putSyncedCategory(categoryId, payload.categoryName, payload.categoryKind, payload.categoryGlyph, payload.categoryEditedAt, record.updatedAt, now);
  const existing = liveDecision(localRef, 'category');
  const editor = syncedEditor(record, payload.editedByMemberId);
  if (editor == null) return false;
  // Its own stamp, not the category's: the transaction record can land the same filing first.
  const resplit = applySplit(localRef, record, payload, editor, now);
  if (!syncedEditWins(existing?.updatedAt, existing?.memberId ?? '', record.updatedAt, editor)) return remarked || resplit;
  put('decisions', {
    id: `category:${localRef}`, ref: localRef, kind: 'category', value: categoryId,
    createdAt: existing?.createdAt ?? record.updatedAt, updatedAt: record.updatedAt, deleted: record.deleted,
    memberId: editor, familyRef: payload.target,
  });
  return true;
}

/** A split arriving on a category record (Sync.kt `applySplit`). Later write wins. */
function applySplit(localRef: string, record: WireRecord, payload: SyncCategoryPayload, editor: string, now: number): boolean {
  const split = splitValue(parseSplit(payload.split));
  const existing = row('decisions', `split:${localRef}`);
  if (!split && (!existing || existing.deleted)) return false;
  if (!syncedEditWins(existing?.updatedAt, existing?.memberId ?? '', record.updatedAt, editor)) return false;
  for (const c of payload.splitCategories.slice(0, MAX_SPLIT_PARTS)) {
    const id = safeSyncedText(c.id, 80);
    if (!blank(id)) putSyncedCategory(id, c.name, c.kind, c.glyph, c.editedAt, record.updatedAt, now);
  }
  put('decisions', {
    id: `split:${localRef}`, ref: localRef, kind: 'split', value: split,
    createdAt: existing?.createdAt ?? record.updatedAt, updatedAt: record.updatedAt, deleted: !split,
    memberId: editor, familyRef: payload.target,
  });
  return true;
}

/** The guard reads the retracted row too, so a note taken back here is not resurrected by an older copy. */
function applyNote(session: Session, record: WireRecord, payload: SyncNotePayload): boolean {
  if (record.id !== noteRecordId(payload.target)) return false;
  const localRef = answerTarget(session, payload.target);
  if (localRef == null) return false;
  const note = safeSyncedNote(payload.note);
  const existing = row('decisions', `note:${localRef}`);
  const editor = syncedEditor(record, payload.editedByMemberId);
  if (editor == null) return false;
  if (!syncedEditWins(existing?.updatedAt, existing?.memberId ?? '', record.updatedAt, editor)) return false;
  put('decisions', {
    id: `note:${localRef}`, ref: localRef, kind: 'note', value: note,
    createdAt: existing?.createdAt ?? record.updatedAt, updatedAt: record.updatedAt, deleted: note === '',
    memberId: editor, familyRef: payload.target,
  });
  return true;
}

function applyAsset(session: Session, record: WireRecord, payload: SyncAssetPayload): boolean {
  const memberId = removePrefix(record.id, 'asset:');
  if (!isValidSyncIdentity(memberId) || memberId === session.member) return false;
  if (record.ownerMemberId !== memberId || payload.memberId !== memberId) return false;
  const existing = row('familyAssets', memberId);
  if (existing && existing.updatedAt > record.updatedAt) return false;
  // Gone from the household, gone from here — see applyTransaction.
  if (row('familyMembers', memberId)?.deleted) return false;
  const items = payload.items.slice(0, 64)
    .map((i) => ({ name: safeSyncedText(i.name, 60, 'دارایی'), toman: i.toman }))
    .filter((i) => Number.isFinite(i.toman) && i.toman >= 0 && i.toman <= MAX_PLAUSIBLE_RIAL);
  ensureMemberPlaceholder(memberId);
  const sane = Number.isFinite(payload.totalToman) && payload.totalToman >= 0 && payload.totalToman <= MAX_PLAUSIBLE_RIAL;
  put('familyAssets', {
    id: memberId, items,
    // Their figure where it is sane, the sum of what survived where it is not.
    totalToman: sane ? payload.totalToman : items.reduce((sum, i) => sum + i.toman, 0),
    updatedAt: record.updatedAt, deleted: false,
  });
  return true;
}

/** One arriving goal record as a row; `goalPayload` of it must be byte-identical to what it would send. */
export function syncedGoal(payload: SyncGoalPayload, kind: GoalKindId, updatedAt: number, owner: string, editor: string): Goal {
  const categoryId = safeSyncedText(payload.categoryId, 80);
  return {
    id: payload.goalId, nameFa: safeSyncedText(payload.nameFa, 40, 'بی‌نام'), targetRial: payload.targetRial, kind,
    // Blank is the total — a cap on everything — never a category id.
    categoryId: blank(categoryId) ? null : categoryId,
    period: (payload.period.length <= 16 ? payload.period : 'jmonth') as GoalPeriodId,
    startsOn: payload.startsOn, endsOn: payload.endsOn, createdAt: payload.createdAt, updatedAt,
    deleted: false, shared: true, ownerMemberId: owner, editedByMemberId: editor,
    ...(payload.unitId !== '' ? { unitId: payload.unitId, unitAmount: payload.unitAmount } : {}),
  };
}

/** Sync.kt `syncedGoalUnitSane`: none, or a catalog-shaped id with an amount of it. Anything else is dropped. */
export const syncedGoalUnitSane = (unitId: string, unitAmount: number): boolean =>
  unitId === '' || (unitId.length <= 40 && unitId.trim() !== '' && unitAmount > 0 && Number.isFinite(unitAmount) &&
    unitAmount <= MAX_PLAUSIBLE_RIAL);

function applyGoal(record: WireRecord, payload: SyncGoalPayload, now: number): boolean {
  const goalId = payload.goalId;
  if (blank(goalId) || record.id !== goalRecordId(goalId)) return false;
  const kind = payload.goalKind;
  if (kind !== 'save' && kind !== 'cap') return false;
  if (payload.targetRial < 0 || payload.targetRial > MAX_PLAUSIBLE_RIAL) return false;
  if (!syncedGoalUnitSane(payload.unitId, payload.unitAmount)) return false;
  if (!syncedGoalDaysSane(payload.startsOn, payload.endsOn, now)) return false;
  const existing = row('goals', goalId);
  if (existing && existing.updatedAt > record.updatedAt) return false;
  // Two edits on one millisecond arrive in whichever order the pull returned them; only a rule
  // both devices apply makes them agree. The same stamp from the same editor is the same edit and
  // lands again: an older build kept it without the fields it could not read (SYNC_READ_VERSION).
  const editor = blank(record.authorMemberId) ? payload.editedByMemberId : record.authorMemberId;
  if (existing && existing.updatedAt === record.updatedAt && existing.editedByMemberId > editor) return false;
  const owner = isValidSyncIdentity(payload.ownerMemberId) ? payload.ownerMemberId : record.ownerMemberId;
  const goal = syncedGoal(payload, kind, record.updatedAt, owner, editor);
  ensureMemberPlaceholder(owner);
  put('goals', goal);
  // This device's copy of what the household record says, hashed from what it would send.
  put('publications', { id: record.id, sourceKind: 'goal', contentHash: sha256Hex(goalPayload(goal)), updatedAt: record.updatedAt, deleted: false });
  return true;
}

function applyReportExclusions(session: Session, record: WireRecord, payload: SyncExclusionPayload): boolean {
  if (record.id !== REPORT_EXCLUSIONS_RECORD_ID) return false;
  const existing = syncPref('reportExclusions');
  const editor = blank(record.authorMemberId) ? payload.editedByMemberId : record.authorMemberId;
  if (blank(editor)) return false;
  // A blank stored editor is an edit from before this device had a member id; published, it wears
  // this member's name, so the draw is broken against that name.
  if (existing && !syncedEditWins(existing.updatedAt, blank(existing.editedByMemberId) ? session.member : existing.editedByMemberId, record.updatedAt, editor)) return false;
  const ids = safeExcludedCategoryIds(payload.categoryIds);
  setSyncPref('reportExclusions', { ids, updatedAt: record.updatedAt, editedByMemberId: editor });
  // landReportExclusions: the copy every figure reads moves with it.
  setPref('reportExcluded', ids);
  put('publications', { id: record.id, sourceKind: 'exclusion', contentHash: sha256Hex(reportExclusionsPayload(ids, editor)), updatedAt: record.updatedAt, deleted: false });
  return true;
}

/** Somebody deleted a shared goal, or took it back: the local row is buried, never un-shared. */
function applyGoalTombstone(session: Session, record: WireRecord): boolean {
  const goalId = removePrefix(record.id, 'goal:');
  if (blank(goalId)) return false;
  const existing = row('goals', goalId);
  if (!existing) return false;
  const editor = record.authorMemberId;
  if (existing.updatedAt > record.updatedAt || (existing.updatedAt === record.updatedAt && existing.editedByMemberId >= editor)) return false;
  // Her own row, retracted by a record naming her: her own unshare heard back through a peer.
  if (!existing.shared && existing.editedByMemberId === session.member) return false;
  put('goals', { ...existing, updatedAt: record.updatedAt, editedByMemberId: editor, deleted: true });
  put('publications', { id: record.id, sourceKind: 'goal', contentHash: '', updatedAt: record.updatedAt, deleted: true });
  return true;
}

function applyAssetTombstone(session: Session, record: WireRecord): boolean {
  const memberId = removePrefix(record.id, 'asset:');
  if (!isValidSyncIdentity(memberId) || memberId === session.member) return false;
  const existing = row('familyAssets', memberId);
  if (!existing || existing.updatedAt > record.updatedAt) return false;
  put('familyAssets', { ...existing, updatedAt: record.updatedAt, deleted: true });
  return true;
}

function applyTransactionTombstone(session: Session, record: WireRecord): boolean {
  const owner = record.ownerMemberId;
  if (blank(owner) || owner === session.member) return false;
  const existing = row('familyTxns', record.id);
  if (!existing || existing.updatedAt > record.updatedAt) return false;
  put('familyTxns', { ...existing, updatedAt: record.updatedAt, deleted: true });
  return true;
}

/**
 * How the household learns someone left or was removed, and their rows go with them. Never
 * applied to this device's own member.
 */
function applyMemberTombstone(session: Session, record: WireRecord): boolean {
  const memberId = removePrefix(record.id, 'member:');
  if (!isValidSyncIdentity(memberId) || memberId === session.member) return false;
  const existing = row('familyMembers', memberId);
  if (existing && existing.updatedAt > record.updatedAt) return false;
  put('familyMembers', { ...(existing ?? { id: memberId, name: MEMBER_FALLBACK, sharesSms: false, avatar: '' }), updatedAt: record.updatedAt, deleted: true });
  dropMemberRows(memberId);
  return true;
}

/**
 * A member who is gone takes their transactions and دارایی with them, on every device the same
 * way: erased, since nobody will publish them again, and kept they would double the day the same
 * person pairs again under a fresh member id. Shared budgets stay — keyed by the goal, a re-pair
 * cannot double them, and the household that is left keeps the figure.
 */
/**
 * Sync.kt `settleDepartedMembers`: [dropMemberRows] for every member already gone, on every sync.
 * Builds before that rule pulled their tombstones and kept the rows, and that pull never repeats.
 * Her own former ids count too: a copy of her old self is exactly the double this prevents.
 */
function settleDepartedMembers(session: Session): void {
  const gone = rows('familyMembers').filter((m) => m.deleted && m.id !== session.member).map((m) => m.id);
  const held = gone.filter((id) => row('familyAssets', id) || rows('familyTxns').some((t) => t.ownerMemberId === id));
  if (held.length) syncWrite(() => { for (const id of held) dropMemberRows(id); });
}

function dropMemberRows(memberId: string): void {
  for (const t of rows('familyTxns')) if (t.ownerMemberId === memberId) erase('familyTxns', t.id);
  erase('familyAssets', memberId);
}

/**
 * Sync.kt `applyRecord`, given the plaintext already opened (null when it would not open). A
 * record that will not open or will not parse is skipped, never the whole pull: it is what a
 * record sealed under a household's previous key looks like.
 */
export function applyRecord(session: Session, record: WireRecord, plain: string | null, now: number): boolean {
  if (record.device === session.device || plain == null) return false;
  if (record.deleted) {
    // A delete is only a delete when the sealed body says so and names this very record.
    const tombstone = parseTombstone(plain);
    if (!tombstone || !tombstone.deleted || blank(tombstone.id) || tombstone.id !== record.id) return false;
    switch (record.kind) {
      case 'transaction': return applyTransactionTombstone(session, record);
      case 'member': return applyMemberTombstone(session, record);
      case 'asset': return applyAssetTombstone(session, record);
      case 'goal': return applyGoalTombstone(session, record);
      default: return false;
    }
  }
  const apply = <T>(payload: T | null, then: (p: T) => boolean): boolean => (payload ? then(payload) : false);
  switch (record.kind) {
    case 'member': return apply(parseMember(plain), (p) => applyMember(record, p));
    case 'category': return apply(parseCategory(plain), (p) => applyCategory(session, record, p, now));
    case 'note': return apply(parseNote(plain), (p) => applyNote(session, record, p));
    case 'asset': return apply(parseAsset(plain), (p) => applyAsset(session, record, p));
    case 'goal': return apply(parseGoal(plain), (p) => applyGoal(record, p, now));
    // Never deleted, only replaced: a deleted envelope under this kind falls through to nothing.
    case 'exclusion': return apply(parseExclusion(plain), (p) => applyReportExclusions(session, record, p));
    case 'transaction': case 'legacy': return apply(parseEntry(plain), (p) => applyTransaction(session, record, p, now));
    default: return false;
  }
}

/** One pulled page, opened first and then folded in as one write, its cursor last in the queue. */
async function applyPage(session: Session, pulled: PullBody, nextCursor: number, now: number): Promise<number> {
  // The client half of the skew bound, in one choke point: everything downstream sees the clamp.
  const bounded = pulled.records.flatMap((r) => (r ? [{ ...r, updatedAt: clampSyncStamp(r.updatedAt, now) }] : []));
  const plains = await Promise.all(bounded.map((r) => (r.device === session.device ? null : openRecord(session, r))));
  let applied = 0;
  syncWrite(() => batch(() => {
    bounded.forEach((record, i) => { if (applyRecord(session, record, plains[i], now)) applied++; });
    setSyncPref('syncSeq', nextCursor);
    if (!blank(pulled.primaryMemberId)) setSyncPref('syncPrimaryMember', pulled.primaryMemberId);
  }));
  return applied;
}

// ---- syncNow -------------------------------------------------------------------------------

async function registerIdentity(session: Session): Promise<void> {
  const identityKey = `sync_identity_ok:${session.member}:${session.device}`;
  if (await getMeta<boolean>(identityKey, partition(session))) return;
  await request(`${session.base}/v1/identity`, 'POST', session.token, JSON.stringify({ memberId: session.member, deviceId: session.device }));
  await setMeta(identityKey, true, partition(session));
}

/** Her own row as the push needs it: made if missing, and squared with the SMS switch. */
function ownMemberRow(session: Session, shareSms: boolean, now: number): FamilyMember {
  const own = row('familyMembers', session.member) ??
    { id: session.member, name: MEMBER_FALLBACK, sharesSms: shareSms, avatar: '', updatedAt: now, deleted: false };
  const member = own.sharesSms === shareSms ? own : { ...own, sharesSms: shareSms, updatedAt: nextStamp(own.updatedAt, now) };
  if (member !== row('familyMembers', session.member)) syncWrite(() => put('familyMembers', member));
  return member;
}

export async function syncNow(session: Session, now = Date.now(), assets: AssetShareItem[] | null = null): Promise<SyncResult> {
  return withFamilySync(async () => {
    const stored = await loadSession();
    if (!stored || !sameHouseholdSession(session, stored)) return { sent: 0, received: 0, unsupportedKinds: [] };
    const active = await recoverTokenRotation(stored);
    await registerIdentity(active);
    let received = 0;
    let canRotate = false;
    const pull = async (): Promise<void> => {
      // A build that reads what an older one dropped goes back for it — see SYNC_READ_VERSION.
      const reread = syncPref('syncRead') !== SYNC_READ_VERSION;
      let cursor = reread ? 0 : syncPref('syncSeq');
      let more: boolean;
      do {
        const pulled = parsePull(await request(`${active.base}/v1/sync?since=${cursor}&limit=${PULL_LIMIT}`, 'GET', active.token));
        const previous = cursor;
        canRotate = pulled.rotationClientSecret;
        const nextCursor = Math.max(cursor, pulled.seq);
        received += await applyPage(active, pulled, nextCursor, now);
        cursor = nextCursor;
        more = (pulled.hasMore ?? pulled.records.length >= PULL_LIMIT) && cursor > previous;
      } while (more);
      // Only once the whole pull is in: one cut short starts over from the beginning next time.
      if (reread) syncWrite(() => setSyncPref('syncRead', SYNC_READ_VERSION));
    };
    // After a restore the cursor is back at zero and her rows are the file's: whatever the
    // household moved on since lands first, or the push would stamp the file's copy over it.
    // Cleared only once the whole pull is in, so a pull cut short asks again next time.
    if (syncPref('syncPullFirst')) {
      await pull();
      syncWrite(() => setSyncPref('syncPullFirst', false));
    }
    const shareSms = syncPref('syncShareSms');
    const outgoing = outgoingBatches({
      session: active, now, entries: ledger().allEntries, member: ownMemberRow(active, shareSms, now),
      publications: rows('publications'), goals: rows('goals'), decisions: rows('decisions'), categories: rows('categories'),
      shareSms, shareAssets: syncPref('syncShareAssets'), excludedBanks: syncPref('syncExcludedBanks'),
      assets, exclusions: syncPref('reportExclusions'),
    });

    let sent = 0;
    const unsupportedKinds = new Set<string>();
    let refused: SyncHttpError | null = null;
    for (const drafts of outgoing) {
      const kind = drafts[0].kind;
      if (unsupportedKinds.has(kind)) continue;
      const chunk = await prepareBatch(active, drafts);
      // A server can commit a prefix or lose its reply. An empty hash keeps each uncertain
      // row eligible for both a resend and a withdrawal, even across a restart.
      const pending = chunk.flatMap(({ publication }) =>
        publication && (kind === 'transaction' || kind === 'asset')
          ? [{ ...publication, contentHash: '', deleted: false }] : []);
      const before = new Map(pending.map(({ id }) => [id, row('publications', id)]));
      if (pending.length) {
        syncWrite(() => putAll('publications', pending));
        await requireSettled();
      }
      let response: string;
      try {
        response = await request(`${active.base}/v1/sync`, 'POST', active.token, JSON.stringify({ records: chunk.map((r) => r.wire) }));
      } catch (error) {
        if (!(error instanceof SyncHttpError)) throw error;
        // An old server refuses a kind it does not know for the whole batch; the rest still go.
        if (error.status === 400 && error.code === 'invalid_kind') {
          syncWrite(() => batch(() => {
            for (const { id } of pending) {
              const old = before.get(id);
              if (old) put('publications', old); else erase('publications', id);
            }
          }));
          unsupportedKinds.add(kind);
          continue;
        }
        // A 401 or 403 is the session's to answer, and a pull would only hear it again.
        if (error.status === 401 || error.status === 403) throw error;
        // Anything else refused is no reason to stop hearing the household: the rest go, the
        // pull runs, then it surfaces. Pending marks force a retry on the next sync.
        refused ??= error;
        continue;
      }
      // The server clamps far-future stamps and says what it stored; the marks take its word.
      const clamped = new Map<string, number>();
      const ack = decode(response, (o) => field(o, 'clamped', (v): v is Json[] => Array.isArray(v) && v.every(isWire), []));
      for (const c of ack ?? []) if (isString(c.id) && isLong(c.updatedAt)) clamped.set(c.id, c.updatedAt);
      const publications = chunk.flatMap((r) => (r.publication ? [{ ...r.publication, updatedAt: clamped.get(r.publication.id) ?? r.publication.updatedAt }] : []));
      syncWrite(() => {
        putAll('publications', publications);
        // The rows that carry their own stamp take the server's word too, or the publisher reads
        // «row newer than publication» as an unsent edit for as long as this clock stays ahead. An
        // edit landing meanwhile still goes: its content no longer matches the publication's hash.
        for (const r of chunk) {
          const serverAt = clamped.get(r.wire.id);
          if (serverAt !== undefined) r.settle?.(serverAt);
        }
      });
      sent += chunk.length;
    }

    await pull();
    if (canRotate) await rotateTokenIfStale(active, now);
    settleDepartedMembers(active);
    if (refused) throw refused;
    return { sent, received, unsupportedKinds: [...unsupportedKinds] };
  });
}

// ---- token rotation ------------------------------------------------------------------------

interface PendingRotation { oldToken: string; newToken: string; startedAt: number }

/** The old token first; a 401 means the server already took the new one and only the answer was lost. */
async function recoverTokenRotation(session: Session): Promise<Session> {
  const space = partition(session);
  const pending = await getMeta<PendingRotation>('pending-rotation', space);
  if (!pending) return session;
  if (session.token !== pending.oldToken && session.token !== pending.newToken) {
    await deleteMeta('pending-rotation', space);
    return session;
  }
  const secret = pending.newToken.split('.')[1];
  const send = async (token: string): Promise<void> => {
    const response = await request(`${session.base}/v1/rotate`, 'POST', token, JSON.stringify({ secret }));
    if ((JSON.parse(response) as { secret?: unknown }).secret !== secret) throw new Error('rotation mismatch');
  };
  try {
    await send(pending.oldToken);
  } catch (error) {
    if (!(error instanceof SyncHttpError) || error.status !== 401) throw error;
    await send(pending.newToken);
  }
  const rotated = { ...session, token: pending.newToken, issuedAt: pending.startedAt };
  await storeSession(rotated);
  await deleteMeta('pending-rotation', space);
  return rotated;
}

async function rotateTokenIfStale(session: Session, now: number): Promise<void> {
  if (now - session.issuedAt < TOKEN_ROTATE_AFTER_MS) return;
  // Written down before it is asked for, so a lost answer is recoverable on the next run.
  const pending: PendingRotation = { oldToken: session.token, newToken: `${session.token.split('.')[0]}.${randomHex(32)}`, startedAt: now };
  await setMeta('pending-rotation', pending, partition(session));
  await recoverTokenRotation(session);
}

async function activeSession(expected: Session): Promise<Session> {
  const actual = await loadSession();
  if (!actual) throw new Error('no household');
  if (!sameHouseholdSession(expected, actual)) throw new Error('household changed');
  return recoverTokenRotation(actual);
}

// ---- the household: claim, pair, invite, remove, leave, renew -----------------------------

async function claimFreshHousehold(base: string, member: string, device: string): Promise<Session> {
  const hid = randomHex(16);
  const scope = `family:${hid}`;
  const trimmed = base.replace(/\/+$/, '');
  const response = await request(`${trimmed}/v1/claim?hid=${hid}`, 'POST', null, JSON.stringify({ scopes: [scope], memberId: member, deviceId: device }));
  const secret = (JSON.parse(response) as { secret?: string }).secret ?? '';
  const { key, raw } = await generateKey();
  return { base: trimmed, token: `${hid}.${secret}`, issuedAt: Date.now(), device, member, scope, key, raw: toBase64Url(raw) };
}

function ownRow(session: Session, memberName: string, stamp = Date.now()): void {
  put('familyMembers', { id: session.member, name: cleanMemberName(memberName), sharesSms: false, avatar: '', updatedAt: stamp, deleted: false });
}
function resetFamilySharing(): void {
  setSyncPref('syncShareSms', false);
  setSyncPref('syncShareAssets', false);
  setSyncPref('syncExcludedBanks', []);
}

export function claimHousehold(base: string, memberName: string): Promise<Session> {
  return withFamilySync(async () => {
    const session = await claimFreshHousehold(base, newIdentity(), newIdentity());
    // No session does not mean no household: whatever an earlier one left here is buried first.
    await commitHousehold(() => {
      buryHousehold(null, null);
      ownRow(session, memberName);
    }, session);
    return session;
  });
}

/**
 * Sync.kt `pairingUrl`: `Uri.encode` leaves exactly what `encodeURIComponent` leaves. [forMember]
 * is who a new-phone code is for: their id, and the name the new phone greets them by.
 */
export function pairingUrl(session: Session, code: string, forMember?: Pick<FamilyMember, 'id' | 'name'>): string {
  if (!session.raw) throw new NoInviteKeyError();
  const hid = session.token.split('.')[0];
  const takeover = forMember ? `&as=${forMember.id}&name=${encodeURIComponent(cleanMemberName(forMember.name))}` : '';
  return `${session.base}/join#url=${encodeURIComponent(session.base)}&hid=${hid}&pair=${code}` +
    `&scope=${encodeURIComponent(session.scope)}&k=${session.raw}${takeover}`;
}
/** A session paired before the browser kept the key's bytes: it can sync, but has nothing to hand on. */
export class NoInviteKeyError extends Error {}

/**
 * A one-time code for a new member — or, given [forMember], for a member's new phone: it redeems
 * as them, and their old phone stops syncing. The server lets only them or the founder make one.
 */
export function invite(session: Session, forMember?: string): Promise<string> {
  return withFamilySync(async () => {
    const active = await activeSession(session);
    await registerIdentity(active);
    const body = forMember ? { scopes: [active.scope], member: forMember } : { scopes: [active.scope] };
    const response = await request(`${active.base}/v1/invite`, 'POST', active.token, JSON.stringify(body));
    return (JSON.parse(response) as { code?: string }).code ?? '';
  });
}

/**
 * What a scanned link means here, decided from the stored token: the hid *is* the household. A
 * code for somebody's new phone in her own household asks too, unless that somebody is already
 * this browser: taken, it stops being who it was here and becomes them.
 */
export type PairingCase = 'JOIN' | 'SAME_HOUSEHOLD' | 'REJOIN';
export function pairingCase(
  sessionToken: string | null | undefined,
  linkHid: string,
  sessionMember?: string | null,
  linkMember?: string | null,
): PairingCase {
  if (sessionToken == null) return 'JOIN';
  if (sessionToken.split('.')[0] !== linkHid) return 'REJOIN';
  return linkMember != null && linkMember !== sessionMember ? 'REJOIN' : 'SAME_HOUSEHOLD';
}

/**
 * Whether the server has stopped answering to this browser's token: it was removed, or its leave
 * went through and the answer was lost — and then her own household's QR is the way back in. Only
 * a 401 or 403 says so; a failed connection says nothing either way.
 */
export function sessionRejected(session: Session): Promise<boolean> {
  return withFamilySync(async () => {
    try {
      const active = await activeSession(session);
      // Asked past every record there is, so the answer is empty whatever the household holds.
      await request(`${active.base}/v1/sync?since=${Number.MAX_SAFE_INTEGER}&limit=1`, 'GET', active.token);
      return false;
    } catch (error) {
      return error instanceof SyncHttpError && (error.status === 401 || error.status === 403);
    }
  });
}

/** A phone holding a key to the household, as the server lists it: whose it is, and when it joined. */
export interface SyncDevice { memberId: string; addedAt: number }

/**
 * Every phone in the household, from the server's own list rather than the profiles (Sync.kt
 * listDevices). Read when the family screen asks, never by the background sync.
 */
export function listDevices(session: Session): Promise<SyncDevice[]> {
  return withFamilySync(async () => {
    const active = await activeSession(session);
    const body = JSON.parse(await request(`${active.base}/v1/devices`, 'GET', active.token)) as { devices?: unknown };
    const devices = Array.isArray(body.devices) ? body.devices as Json[] : null;
    if (!devices || !devices.every((d) => d && isString(d.memberId) && isLong(d.addedAt))) throw new Error('malformed devices');
    return devices.map((d) => ({ memberId: d.memberId as string, addedAt: d.addedAt as number }));
  });
}

/**
 * The phones no profile speaks for (Sync.kt unnamedDevices): paired and never sent a name, or kept
 * after their profile was buried. Ids the server could not have issued are left out: removal
 * writes a record named after the id.
 */
export function unnamedDevices(devices: readonly SyncDevice[], members: readonly FamilyMember[], self: string): SyncDevice[] {
  const named = new Set(members.filter((m) => !m.deleted).map((m) => m.id)).add(self);
  const seen = new Set<string>();
  return devices.filter((d) => {
    if (named.has(d.memberId) || !SYNC_IDENTITY.test(d.memberId) || seen.has(d.memberId)) return false;
    seen.add(d.memberId);
    return true;
  });
}

export interface PairingInvite {
  base: string; hid: string; code: string; scope: string; key: Uint8Array<ArrayBuffer>;
  /** Set on a code for a member's new phone: the browser joins as them rather than as somebody new. */
  member?: string | null;
  /** That member's name, for the join to say whose phone this becomes. */
  name?: string;
}

interface PendingPair { session: Session; name: string }

async function confirmedPair(pending: PendingPair): Promise<Session | null> {
  const { session } = pending;
  const { base, token, member, device } = session;
  try {
    const response = await request(`${base}/v1/identity`, 'POST', token, JSON.stringify({ memberId: member, deviceId: device }), 3000);
    const identity = JSON.parse(response) as { memberId?: string; deviceId?: string };
    if (identity.memberId !== member || identity.deviceId !== device) throw new Error('pairing identity mismatch');
    return session;
  } catch (error) {
    if (!(error instanceof SyncHttpError) || error.status !== 401) throw error;
    await deleteMeta('pending-pair');
    return null;
  }
}

/** Only the already confirmed new-phone action can be resumed. Never redeem a code on startup. */
export function recoverPendingPairing(): Promise<Session | null> {
  return withFamilySync(async () => {
    const pending = await getMeta<PendingPair>('pending-pair');
    if (!pending) return null;
    const recovered = await confirmedPair(pending);
    if (recovered) await finishRejoin(await loadSession(), recovered, pending.name, true);
    return recovered;
  });
}

async function pairHousehold(pairing: PairingInvite): Promise<Session> {
  const member = pairing.member ?? newIdentity();
  const raw = toBase64Url(pairing.key);
  const pending = await getMeta<PendingPair>('pending-pair');
  if (pending && pending.session.member === member && pending.session.raw === raw &&
      pending.session.base === pairing.base && pending.session.scope === pairing.scope &&
      pending.session.token.split('.')[0] === pairing.hid) {
    const recovered = await confirmedPair(pending);
    if (recovered) return recovered;
  }
  const device = newIdentity();
  const secret = pairing.member ? randomHex(32) : undefined;
  const session: Session = {
    base: pairing.base, token: `${pairing.hid}.${secret ?? ''}`, issuedAt: Date.now(), device, member, scope: pairing.scope,
    key: await importKey(pairing.key), raw,
  };
  // The old phone loses its only token when the server accepts the takeover.
  if (secret) await setMeta('pending-pair', { session, name: cleanMemberName(pairing.name ?? '') });
  const response = await request(`${pairing.base}/v1/pair`, 'POST', `${pairing.hid}.${'0'.repeat(64)}`,
    JSON.stringify({ code: pairing.code, memberId: member, deviceId: device, secret }));
  const accepted = (JSON.parse(response) as { secret?: string }).secret;
  if (!accepted) throw new Error('missing pairing credential');
  session.token = `${pairing.hid}.${accepted}`;
  if (secret && secret !== accepted) await setMeta('pending-pair', { session, name: cleanMemberName(pairing.name ?? '') });
  return session;
}

/**
 * The local half: the session becomes this device's household, private until she says otherwise.
 * Whatever a household before it left here is buried first, [former] being who she was in it.
 * Her report-exclusion stamp is put down rather than carried in, or her join would rewrite a set
 * the household settled on months ago. A new phone for someone already here writes her row with
 * the oldest stamp there is, so the household's copy of her — face and name — wins the first sync.
 */
async function commitJoin(session: Session, memberName: string, former: string | null, takeover: boolean): Promise<void> {
  await commitHousehold(() => {
    buryHousehold(null, former);
    setSyncPref('reportExclusions', null);
    ownRow(session, memberName, takeover ? 1 : Date.now());
  }, session);
}

export function joinHousehold(pairing: PairingInvite, memberName: string): Promise<Session> {
  return withFamilySync(async () => {
    const session = await pairHousehold(pairing);
    await commitJoin(session, pairing.name || memberName, null, pairing.member != null);
    return session;
  });
}

/** A confirmed replace: the pair runs first, so a dead code leaves the old household untouched. */
export function rejoinHousehold(pairing: PairingInvite, memberName: string): Promise<Session> {
  return withFamilySync(async () => {
    const old = await loadSession();
    const session = await pairHousehold(pairing);
    await finishRejoin(old, session, pairing.name || memberName, pairing.member != null);
    return session;
  });
}

async function finishRejoin(old: Session | null, session: Session, name: string, takeover: boolean): Promise<void> {
  // Retire the other identity on this phone only when it belonged to this same household.
  if (old && old.token.split('.')[0] === session.token.split('.')[0] && old.member !== session.member) {
    await sayGoodbye(old).catch(() => {});
  }
  await commitJoin(session, name, old?.member ?? null, takeover);
}

/**
 * Cuts a member's devices off the household. The server publishes the sealed tombstone and
 * revokes in one transaction; only after that is the local row buried and their rows dropped —
 * here, because the tombstone carries this device's id and its pull skips it. It does not
 * re-key — `renewHousehold` is the answer to that.
 */
export function removeFamilyMember(session: Session, memberId: string): Promise<void> {
  return withFamilySync(async () => {
    const active = await activeSession(session);
    if (memberId === active.member) throw new Error('not for leaving');
    const member = row('familyMembers', memberId);
    const stamp = nextStamp(member?.updatedAt, Date.now());
    const recordId = memberRecordId(memberId);
    const tombstone = await wireRecord(active, recordId, 'member', memberId, stamp, tombstonePayload(recordId), true);
    await request(`${active.base}/v1/remove`, 'POST', active.token, JSON.stringify({ member: memberId, record: tombstone }));
    batch(() => {
      put('familyMembers', { ...(member ?? { id: memberId, name: MEMBER_FALLBACK, sharesSms: false, avatar: '' }), updatedAt: stamp, deleted: true });
      dropMemberRows(memberId);
    });
  });
}

/**
 * This device walks out: the goodbye and the revocation are one server call, then the burial. A
 * token the server no longer knows counts as that call's success — the device is already out,
 * removed or a leave whose answer was lost, and keeping the session would fail every sync after.
 */
export function leaveFamily(session: Session): Promise<void> {
  return withFamilySync(async () => {
    try {
      await sayGoodbye(await activeSession(session));
    } catch (error) {
      if (!(error instanceof SyncHttpError) || (error.status !== 401 && error.status !== 403)) throw error;
    }
    await commitHousehold(() => {
      buryHousehold(null, session.member);
      setSyncPref('syncPrimaryMember', '');
    }, null);
  });
}

/** The server half of leaving: her tombstone and the end of her token, in one request. */
async function sayGoodbye(active: Session): Promise<void> {
  const recordId = memberRecordId(active.member);
  const stamp = nextStamp(row('familyMembers', active.member)?.updatedAt, Date.now());
  const tombstone = await wireRecord(active, recordId, 'member', active.member, stamp, tombstonePayload(recordId), true);
  await request(`${active.base}/v1/leave`, 'POST', active.token, JSON.stringify({ record: tombstone }));
}

/**
 * Cryptographic eviction: a fresh household under a fresh key. This device keeps its identity and
 * what it shares; the publication marks are buried so the next sync re-pushes everything it owns
 * under the new key, and the old household's copy of everyone else is erased here.
 */
export function renewHousehold(): Promise<Session> {
  return withFamilySync(async () => {
    const old = await loadSession();
    if (!old) throw new Error('no household to renew');
    const session = await claimFreshHousehold(old.base, old.member, old.device);
    await commitHousehold(() => buryHousehold(session.member, old.member), session);
    return session;
  });
}

/**
 * Every local trace of the household being left, buried in the same commit as the session.
 */
function buryHousehold(keepMember: string | null, formerMember: string | null): void {
  const now = Date.now();
  // Sync.kt formerMemberIds: who she was, from the session being replaced and from her own live
  // transaction and دارایی marks — the only kinds never written for somebody else's record.
  const former = new Set<string>(formerMember ? [formerMember] : []);
  for (const p of rows('publications')) {
    if (p.deleted) continue;
    if (p.sourceKind === 'sms' || p.sourceKind === 'manual') { const owner = ownerOfFamilyTxnId(p.id); if (owner) former.add(owner); }
    if (p.sourceKind === 'asset') former.add(p.id.replace(/^asset:/, ''));
  }
  batch(() => {
    setSyncPref('syncSeq', 0);
    // A renewal is the same person in a fresh household, and its copy promises her rows are sent
    // again — so what she shares stays as she set it. Anybody else starts private.
    if (keepMember == null) resetFamilySharing();
    // Buried rather than deleted, so the same rows keep their monotonic stamps under the new key.
    putAll('publications', rows('publications').map((p) => ({ ...p, deleted: true })));
    // Everybody else's rows are a mirror the reset cursor pulls again, so they are erased: a
    // tombstone stamped now would outrank every older record, and a rejoin could never land the
    // same people's rows again. Her own former ids stay buried, so no copy of who she was lands
    // back here as somebody else.
    for (const member of rows('familyMembers')) {
      if (member.id === keepMember) continue;
      if (former.has(member.id)) {
        put('familyMembers', { ...member, updatedAt: nextStamp(member.updatedAt, now), deleted: true });
      } else {
        erase('familyMembers', member.id);
      }
    }
    for (const t of rows('familyTxns')) erase('familyTxns', t.id);
    for (const a of rows('familyAssets')) erase('familyAssets', a.id);
    // Her answers about her own rows name the id she is leaving, and only her own answers are
    // pushed: left so, a note or a split she wrote before a re-pair never reaches the next
    // household. Blank reads as a decision from before any household — hers, under whoever she is next.
    putAll('decisions', rows('decisions')
      .filter((d) => (d.ref.startsWith('s:') || d.ref.startsWith('m:')) && d.memberId !== keepMember && former.has(d.memberId))
      .map((d) => ({ ...d, memberId: '', familyRef: '' })));
    // Somebody else's shared cap goes the way their transactions go; hers stay, back on «مال خودم».
    for (const goal of rows('goals')) {
      if (goal.deleted) continue;
      // Every goal she made while paired carries the member id being left — private caps and
      // instalment plans included — so that id is hers too, or leaving deletes all her plans.
      // With nothing to say who she was (a restore brings goals but neither session nor marks),
      // no goal is provably somebody else's, and a plan of hers deleted is worse than theirs kept.
      const hers = blank(goal.ownerMemberId) || goal.ownerMemberId === keepMember || former.has(goal.ownerMemberId) || former.size === 0;
      if (hers) put('goals', { ...goal, shared: false, ownerMemberId: keepMember ?? '', updatedAt: nextStamp(goal.updatedAt, now) });
      // Erased like their transactions, so the same figure can land again.
      else erase('goals', goal.id);
    }
  });
}
