/**
 * muchtoman-sync — a household's ledger, moved between her devices and never read on the way.
 *
 * The server stores ciphertext. Every report, every narrative and every classification runs on
 * the device that owns the data, so this side has no use for plaintext and is not given any:
 * a record is an opaque AES-GCM blob plus the routing it takes to reach the right devices.
 *
 * That is not only a privacy position, it is less code. There is no transaction schema here, no
 * field validation, no rounding, and no way for an amount to reach a log line — the Phase 3
 * exit criterion "private transaction data never appears in application logs" is true by
 * construction rather than by review.
 *
 * It also makes the family sharing model real rather than decorative. "Share the amount and the
 * category but not the merchant" is not a policy this Worker promises to enforce; it is the
 * sending device encrypting a projection under the family key and the full record under its
 * own. The owner cannot read a private record because the owner does not have the key.
 *
 * Conventions follow ../worker/src/index.ts: uniform response builders that always set an
 * explicit cache-control and nosniff, size-capped body reads, a typed error carrying a stable
 * string code, and single-line structured console.error.
 */

import { DurableObject } from 'cloudflare:workers';

const MAX_SYNC_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_RECORDS_PER_PUSH = 500;
const MAX_PULL_RECORD_BYTES = 768 * 1024;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_SCOPE_CHARS = 128;
// A household is a family, not a tenant: sixteen devices and a hundred and twenty thousand
// records are an order of magnitude past any real household, and a bound that exists is what
// keeps one hijacked token from growing a Durable Object without limit.
const MAX_RECORD_ROWS = 120_000;
// The cap counts live rows: a tombstone is history, not growth, and a household that deletes as
// it goes must not fill up on its own deletions. Every row ever stored still meets this wider
// backstop, so burying is not a way around the bound.
// ponytail: tombstones are never compacted — this server keeps no device cursors, so it cannot
// tell when every phone has pulled one. A household that buries 360k rows in its life hits
// household_full for good; dropping tombstones older than every live device's cursor is the
// upgrade.
const MAX_STORED_ROWS = 4 * MAX_RECORD_ROWS;
// And by size, counted in ciphertext bytes. A real household's rows are a few hundred bytes each,
// tens of megabytes at the row cap; at 64 KiB a body, the row caps alone would allow some 30 GB,
// three times what the object can store. This is room to spare for the first and a wall for the second.
const MAX_STORED_BYTES = 256 * 1024 * 1024;
const MAX_DEVICES = 16;
// LWW griefing/skew bound: a stamp from the far future would win every merge for ever, so
// nothing may claim to be written more than a day ahead of this server's clock. The clamped
// value is returned to the pusher so both sides converge on the same stamp.
const MAX_STAMP_SKEW_MS = 24 * 60 * 60 * 1000;
// A record id is the client's own transaction reference: "s:" + a 64-character SHA-256 + ":"
// + a sequence number, or "m:" + a UUID. 128 clears both with room to spare; 64 did not clear
// the first one, which is every SMS-derived transaction there is.
const MAX_ID_CHARS = 256;
const MAX_DEVICE_CHARS = 64;
const MAX_MEMBER_CHARS = 64;
const DEFAULT_RATES_ORIGIN = 'https://rates.muchtoman.com';
/** The rates Worker's own caps on a wallet lookup's body and on a feedback message's. */
const MAX_WALLET_REQUEST_BYTES = 4 * 1024;
const MAX_FEEDBACK_BYTES = 8 * 1024;

/** How long a pairing token is good for. Long enough to walk to the other phone, no longer. */
const PAIRING_TTL_MS = 10 * 60 * 1000;
// A code is somebody about to join, and no household has room for more of them than it has for
// devices. Past that the oldest gives way, so a token stuck in an invite loop cannot grow the
// table without bound inside one TTL.
const MAX_PAIRING_CODES = MAX_DEVICES;

class SyncError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
  }
}

class BodyTooLargeError extends Error {}

function jsonResponse(payload: unknown, status = 200, cacheControl = 'no-store'): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
    },
  });
}

function textResponse(body: string, status = 200, allow?: string): Response {
  const headers: Record<string, string> = {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  };
  if (allow) headers.allow = allow;
  return new Response(body, { status, headers });
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

async function readTextLimited(request: Request, maxBytes: number): Promise<string> {
  const declared = request.headers.get('content-length');
  if (declared && Number(declared) > maxBytes) throw new BodyTooLargeError();
  const body = request.body;
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new BodyTooLargeError();
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const joined = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(joined);
}

/**
 * A request body that must be a JSON object. Anything else is the caller's mistake and a 400 —
 * never a 500 whose log line would quote the start of the body back out of V8's SyntaxError.
 */
async function readJson(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  let value: unknown;
  try {
    value = JSON.parse((await readTextLimited(request, maxBytes)) || '{}');
  } catch (error) {
    if (error instanceof SyntaxError) throw new SyncError('invalid_request', 400);
    throw error;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new SyncError('invalid_request', 400);
  return value as Record<string, unknown>;
}

/**
 * Every POST here carries JSON, and both clients say so. Requiring the header is what keeps other
 * sites out: a browser sends a cross-site POST without asking first only when its type is a form
 * or plain text, and a JSON one needs a preflight nothing here answers.
 */
function isJson(request: Request): boolean {
  return request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json';
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(input: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)));
}

/** Constant-time compare, so a token cannot be recovered a byte at a time from response timing. */
function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  return crypto.subtle.timingSafeEqual(encoder.encode(a.padEnd(64, '0')), encoder.encode(b.padEnd(64, '0')));
}

function randomToken(bytes = 32): string {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
}

/**
 * `<householdId>.<secret>`.
 *
 * The household is in the token so the Worker can route to the right object without a lookup
 * table anywhere — and therefore without a KV namespace whose eventual consistency would make
 * "a revoked device loses access immediately" false. The object itself is the only authority on
 * whether the secret is good, so revocation takes effect on the very next request.
 */
function splitToken(raw: string | null): { hid: string; secret: string } | null {
  if (!raw) return null;
  const value = raw.startsWith('Bearer ') ? raw.slice(7) : raw;
  const dot = value.indexOf('.');
  if (dot <= 0) return null;
  const hid = value.slice(0, dot);
  const secret = value.slice(dot + 1);
  if (!/^[a-f0-9]{16,64}$/.test(hid) || !/^[a-f0-9]{32,128}$/.test(secret)) return null;
  return { hid, secret };
}

interface PushRecord {
  id: string;
  scope: string;
  updatedAt: number;
  device: string;
  kind: 'legacy' | 'member' | 'transaction' | 'category' | 'asset' | 'note' | 'goal' | 'exclusion';
  ownerMemberId: string;
  authorMemberId?: string;
  deleted?: boolean;
  nonce: string;
  body: string;
}

function asRecords(value: unknown): PushRecord[] {
  if (!Array.isArray(value)) throw new SyncError('invalid_request', 400);
  if (value.length > MAX_RECORDS_PER_PUSH) throw new SyncError('too_many_records', 413);
  return value.map((raw) => {
    if (raw == null || typeof raw !== 'object') throw new SyncError('invalid_record', 400);
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id : '';
    const scope = typeof r.scope === 'string' ? r.scope : '';
    const device = typeof r.device === 'string' ? r.device : '';
    const nonce = typeof r.nonce === 'string' ? r.nonce : '';
    const body = typeof r.body === 'string' ? r.body : '';
    const kind = typeof r.kind === 'string' ? r.kind : 'legacy';
    const ownerMemberId = typeof r.ownerMemberId === 'string' ? r.ownerMemberId : '';
    const updatedAt = typeof r.updatedAt === 'number' ? r.updatedAt : NaN;
    // Shape only. Nothing here inspects what the blob means, because nothing here can.
    if (!id || id.length > MAX_ID_CHARS) throw new SyncError('invalid_id', 400);
    if (!scope || scope.length > MAX_SCOPE_CHARS) throw new SyncError('invalid_scope', 400);
    if (!device || device.length > MAX_DEVICE_CHARS) throw new SyncError('invalid_device', 400);
    if (!['legacy', 'member', 'transaction', 'category', 'asset', 'note', 'goal', 'exclusion'].includes(kind)) {
      throw new SyncError('invalid_kind', 400);
    }
    if (ownerMemberId.length > MAX_MEMBER_CHARS) throw new SyncError('invalid_member', 400);
    // A whole millisecond or nothing: both clients read the stamp as a Long, so one fractional
    // value stored here would fail every pull page it lands on, for every device, for ever.
    if (!Number.isSafeInteger(updatedAt) || updatedAt < 0) throw new SyncError('invalid_updated_at', 400);
    if (!nonce || nonce.length > 64) throw new SyncError('invalid_nonce', 400);
    if (body.length > MAX_BODY_BYTES) throw new SyncError('body_too_large', 413);
    return {
      id, scope, updatedAt, device,
      kind: kind as PushRecord['kind'], ownerMemberId,
      deleted: r.deleted === true, nonce, body,
    };
  });
}

const IDENTITY = /^[a-f0-9]{16,64}$/;

function identity(value: unknown, fallback: () => string): string {
  return typeof value === 'string' && IDENTITY.test(value) ? value : fallback();
}

/** What a household holds: rows not buried, rows ever stored, and the bytes of their bodies. */
type Counts = {
  live: number;
  stored: number;
  bytes: number;
};

/**
 * The counts after one more row is written, or household_full if it would grow past a bound. A
 * replaced row is not a new one and a tombstone is not a live one, so editing and deleting never
 * fill a household; only a body that grows is held to the byte cap, and a shrinking one gives back.
 */
function grown(
  counts: Counts,
  existing: { deleted: number; size: number } | undefined,
  deleted: boolean,
  body: string,
): Counts {
  const wasLive = existing?.deleted === 0;
  const added = new TextEncoder().encode(body).byteLength - (existing?.size ?? 0);
  if (!deleted && !wasLive && counts.live >= MAX_RECORD_ROWS) throw new SyncError('household_full', 409);
  if (!existing && counts.stored >= MAX_STORED_ROWS) throw new SyncError('household_full', 409);
  if (added > 0 && counts.bytes + added > MAX_STORED_BYTES) throw new SyncError('household_full', 409);
  return {
    live: counts.live + Number(!deleted) - Number(wasLive),
    stored: counts.stored + Number(!existing),
    bytes: counts.bytes + added,
  };
}

/** A device's member: its own id, or for a token older than identity, one derived from the token. */
function memberOf(row: { member_id: string; token_hash: string }): string {
  return IDENTITY.test(row.member_id) ? row.member_id : row.token_hash.slice(0, 32);
}

interface AuthorisedDevice {
  id: string;
  memberId: string;
  scopes: string[];
  tokenHash: string;
  identityLocked: boolean;
}

/**
 * One household. Everything it owns lives in this object's own SQLite database, which is the
 * whole security argument: there is no query in this file that could reach another household's
 * rows even if someone wrote one.
 */
export class Household extends DurableObject<Env> {
  private sql: SqlStorage;
  /** Whether a claim has made this household's tables; nothing else may make them. */
  private claimed: boolean;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // Any well-formed token routes here, made-up household id and all, and the object comes into
    // being by being addressed. One that writes nothing is not kept, so until a claim makes the
    // tables every request is answered without writing — otherwise each random id would leave a
    // permanent, empty household behind.
    this.claimed = [...this.sql.exec(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'device'",
    )].length > 0;
    if (this.claimed) ctx.blockConcurrencyWhile(async () => this.migrate());
  }

  private migrate(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS record (
        id         TEXT PRIMARY KEY,
        scope      TEXT NOT NULL,
        seq        INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        device     TEXT NOT NULL,
        kind       TEXT NOT NULL DEFAULT 'legacy',
        owner_member TEXT NOT NULL DEFAULT '',
        author_member TEXT NOT NULL DEFAULT '',
        deleted    INTEGER NOT NULL DEFAULT 0,
        nonce      TEXT NOT NULL,
        body       TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS record_seq ON record(seq);
      DROP INDEX IF EXISTS record_scope_seq;

      CREATE TABLE IF NOT EXISTS device (
        id         TEXT PRIMARY KEY,
        member_id  TEXT NOT NULL DEFAULT '',
        identity_locked INTEGER NOT NULL DEFAULT 1,
        token_hash TEXT NOT NULL,
        scopes     TEXT NOT NULL,
        added_at   INTEGER NOT NULL,
        last_seen  INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pairing (
        code_hash  TEXT PRIMARY KEY,
        scopes     TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        member     TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS _sql_schema_migrations (
        id INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    const recordColumns = new Set(
      [...this.sql.exec<{ name: string }>('PRAGMA table_info(record)')].map((row) => row.name),
    );
    if (!recordColumns.has('kind')) {
      this.sql.exec("ALTER TABLE record ADD COLUMN kind TEXT NOT NULL DEFAULT 'legacy'");
    }
    if (!recordColumns.has('owner_member')) {
      this.sql.exec("ALTER TABLE record ADD COLUMN owner_member TEXT NOT NULL DEFAULT ''");
    }
    if (!recordColumns.has('author_member')) {
      this.sql.exec("ALTER TABLE record ADD COLUMN author_member TEXT NOT NULL DEFAULT ''");
    }
    const deviceColumns = new Set(
      [...this.sql.exec<{ name: string }>('PRAGMA table_info(device)')].map((row) => row.name),
    );
    if (!deviceColumns.has('member_id')) {
      this.sql.exec("ALTER TABLE device ADD COLUMN member_id TEXT NOT NULL DEFAULT ''");
    }
    if (!deviceColumns.has('identity_locked')) {
      // Existing tokens predate explicit person/device identity. They get exactly one upgrade.
      this.sql.exec('ALTER TABLE device ADD COLUMN identity_locked INTEGER NOT NULL DEFAULT 0');
    }
    const pairingColumns = new Set(
      [...this.sql.exec<{ name: string }>('PRAGMA table_info(pairing)')].map((row) => row.name),
    );
    if (!pairingColumns.has('member')) {
      this.sql.exec("ALTER TABLE pairing ADD COLUMN member TEXT NOT NULL DEFAULT ''");
    }
    this.sql.exec('INSERT OR IGNORE INTO _sql_schema_migrations (id) VALUES (2)');
    this.sql.exec('INSERT OR IGNORE INTO _sql_schema_migrations (id) VALUES (3)');
    // last_seen is no longer kept: nothing read it, and it said when each phone was last online.
    // The column stays NOT NULL, so it holds the day the device joined, and what it held goes.
    this.sql.exec('UPDATE device SET last_seen = added_at WHERE last_seen != added_at');
    // How full the household is, counted once here and kept by every write after, so a push never
    // scans the table to find out. An empty table is not written down: a household with anything
    // in meta reads to claim() as one that once lived here.
    if (![...this.sql.exec('SELECT 1 FROM meta WHERE k = ?', 'counts')].length) {
      const counted = [...this.sql.exec<Counts>(
        'SELECT COUNT(*) AS stored, COUNT(*) FILTER (WHERE deleted = 0) AS live, ' +
          'COALESCE(SUM(LENGTH(CAST(body AS BLOB))), 0) AS bytes FROM record',
      )][0];
      if (counted.stored > 0) this.saveCounts(counted);
    }
  }

  private counts(): Counts {
    const row = [...this.sql.exec<{ v: string }>('SELECT v FROM meta WHERE k = ?', 'counts')][0];
    return row ? JSON.parse(row.v) as Counts : { live: 0, stored: 0, bytes: 0 };
  }

  private saveCounts(counts: Counts): void {
    this.sql.exec(
      'INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)',
      'counts',
      JSON.stringify({ live: counts.live, stored: counts.stored, bytes: counts.bytes }),
    );
  }

  /**
   * The founder: the member who claimed the household. Recorded at claim; a household created
   * before this existed backfills lazily from its oldest device row, which is the claimer's.
   */
  private primaryMember(): string {
    const stored = [...this.sql.exec<{ v: string }>('SELECT v FROM meta WHERE k = ?', 'primary_member')][0];
    if (stored) return stored.v;
    const oldest = [...this.sql.exec<{ member_id: string }>(
      'SELECT member_id FROM device ORDER BY added_at ASC, id ASC LIMIT 1',
    )][0];
    const member = oldest && IDENTITY.test(oldest.member_id) ? oldest.member_id : '';
    if (member) this.sql.exec('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'primary_member', member);
    return member;
  }

  /**
   * Whether this member id has ever been someone here: the founder, a profile live or buried, or
   * the author of any row. Handed to a newcomer it would let them rewrite that person's rows —
   * and, as the founder's, never be removed.
   */
  private memberTaken(memberId: string): boolean {
    if (memberId === this.primaryMember()) return true;
    return [...this.sql.exec(
      'SELECT 1 FROM record WHERE id = ? OR author_member = ? LIMIT 1',
      `member:${memberId}`,
      memberId,
    )].length > 0;
  }

  /** Whether this member is in the household now: a phone of theirs, or a profile not buried. */
  private memberHere(memberId: string): boolean {
    return [...this.sql.exec(
      'SELECT 1 FROM device WHERE member_id = ? UNION ALL SELECT 1 FROM record WHERE id = ? AND deleted = 0 LIMIT 1',
      memberId,
      `member:${memberId}`,
    )].length > 0;
  }

  private device(secretHash: string): AuthorisedDevice | null {
    for (const row of this.sql.exec<{
      id: string; member_id: string; identity_locked: number; token_hash: string; scopes: string;
    }>(
      'SELECT id, member_id, identity_locked, token_hash, scopes FROM device',
    )) {
      if (timingSafeEqual(row.token_hash, secretHash)) {
        return {
          id: row.id,
          memberId: memberOf(row),
          scopes: JSON.parse(row.scopes) as string[],
          tokenHash: row.token_hash,
          identityLocked: row.identity_locked === 1,
        };
      }
    }
    return null;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === '/claim' && request.method === 'POST') return await this.claim(request);
      if (!this.claimed) return jsonResponse({ code: 'unauthorised' }, 401);
      if (path === '/invite' && request.method === 'POST') return await this.invite(request);
      if (path === '/pair' && request.method === 'POST') return await this.pair(request);
      if (path === '/identity' && request.method === 'POST') return await this.setIdentity(request);
      if (path === '/pull' && request.method === 'GET') return await this.pull(request, url);
      if (path === '/push' && request.method === 'POST') return await this.push(request);
      if (path === '/remove' && request.method === 'POST') return await this.remove(request);
      if (path === '/leave' && request.method === 'POST') return await this.leave(request);
      if (path === '/revoke' && request.method === 'POST') return await this.revoke(request);
      if (path === '/rotate' && request.method === 'POST') return await this.rotate(request);
      if (path === '/devices' && request.method === 'GET') return await this.devices(request);
      return textResponse('not found\n', 404);
    } catch (error) {
      if (error instanceof BodyTooLargeError) return jsonResponse({ code: 'body_too_large' }, 413);
      if (error instanceof SyncError) return jsonResponse({ code: error.code }, error.status);
      // The record body never appears here: it is ciphertext and nothing in this file decodes it.
      console.error(JSON.stringify({ message: 'household failed', error: errorMessage(error) }));
      return jsonResponse({ code: 'internal' }, 500);
    }
  }

  /** First device. Creates the household and takes the first token; refused ever after. */
  private async claim(request: Request): Promise<Response> {
    const body = await readJson(request, 4096);
    const scopes = Array.isArray(body.scopes) ? (body.scopes as string[]).slice(0, 16) : [];
    if (scopes.length === 0) throw new SyncError('invalid_scope', 400);
    const memberId = identity(body.memberId, () => randomToken(16));
    const deviceId = identity(body.deviceId, () => randomToken(16));
    const secret = randomToken();
    const secretHash = await sha256Hex(secret);
    if (!this.claimed) this.migrate();
    this.claimed = true;
    // After the last await, so two claims racing for one household cannot both find it empty.
    // Anything in meta means a household lived here — one whose last device left before leaving
    // cleared the records away — and its records are nobody's to claim.
    const existing = [...this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM device')][0];
    const lived = [...this.sql.exec('SELECT 1 FROM meta LIMIT 1')].length > 0;
    if ((existing && existing.n > 0) || lived) throw new SyncError('already_claimed', 409);
    const now = Date.now();
    this.sql.exec(
      // Locked by name: in a household older than the column its default is 0, the one free
      // rebinding meant for tokens that predate identity — never for a device made today.
      'INSERT INTO device (id, member_id, identity_locked, token_hash, scopes, added_at, last_seen) ' +
        'VALUES (?, ?, 1, ?, ?, ?, ?)',
      deviceId,
      memberId,
      secretHash,
      JSON.stringify(scopes),
      now,
      now,
    );
    this.sql.exec('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'primary_member', memberId);
    return jsonResponse({ secret, memberId, deviceId });
  }

  /** A one-time code an existing device shows, which the new one redeems for a token of its own. */
  private async invite(request: Request): Promise<Response> {
    const secretHash = await this.credential(request);
    const body = await readJson(request, 4096);
    const code = randomToken(16);
    const codeHash = await sha256Hex(code);
    const auth = this.authorise(secretHash);
    const scopes = Array.isArray(body.scopes)
      ? (body.scopes as string[]).filter((s) => auth.scopes.includes(s))
      : auth.scopes;
    if (scopes.length === 0) throw new SyncError('invalid_scope', 400);
    // A new phone for someone already here: the code redeems as them, not as a new person. Only
    // they or the founder may make one — it cuts their old phone off and writes as them after.
    const member = typeof body.member === 'string' ? body.member : '';
    if (body.member != null && !IDENTITY.test(member)) throw new SyncError('invalid_request', 400);
    if (member) {
      if (member !== auth.memberId && auth.memberId !== this.primaryMember()) throw new SyncError('forbidden_member', 403);
      if (!this.memberHere(member)) throw new SyncError('unknown_member', 404);
    }
    this.sql.exec('DELETE FROM pairing WHERE expires_at < ?', Date.now());
    this.sql.exec(
      'DELETE FROM pairing WHERE rowid NOT IN (SELECT rowid FROM pairing ORDER BY rowid DESC LIMIT ?)',
      MAX_PAIRING_CODES - 1,
    );
    this.sql.exec(
      'INSERT OR REPLACE INTO pairing (code_hash, scopes, expires_at, member) VALUES (?, ?, ?, ?)',
      codeHash,
      JSON.stringify(scopes),
      Date.now() + PAIRING_TTL_MS,
      member,
    );
    // The scope KEY is not here and never passes through this Worker. It rides in the fragment
    // of the QR's URL, which is never sent in an HTTP request at all.
    return jsonResponse({ code, expiresIn: PAIRING_TTL_MS });
  }

  private async pair(request: Request): Promise<Response> {
    const body = await readJson(request, 4096);
    const code = typeof body.code === 'string' ? body.code : '';
    if (!code) throw new SyncError('invalid_request', 400);
    if (body.secret !== undefined && (typeof body.secret !== 'string' || !/^[a-f0-9]{64}$/.test(body.secret))) {
      throw new SyncError('invalid_secret', 400);
    }
    const codeHash = await sha256Hex(code);
    // A replacement phone saves its secret before redeeming the code. If this reply is lost
    // it can prove its identity without redeeming again. Older clients still need a secret.
    const secret = typeof body.secret === 'string' ? body.secret : randomToken();
    const secretHash = await sha256Hex(secret);
    // Nothing below awaits: the code, the collision checks and the device cap are all read in
    // the same turn that inserts the device, so no concurrent pair or revoke can slip between.
    const now = Date.now();
    this.sql.exec('DELETE FROM pairing WHERE expires_at < ?', now);
    const row = [...this.sql.exec<{ scopes: string; member: string }>(
      'SELECT scopes, member FROM pairing WHERE code_hash = ?',
      codeHash,
    )][0];
    if (!row) throw new SyncError('invalid_code', 403);
    if (this.device(secretHash)) throw new SyncError('identity_exists', 409);
    // One time means one time: redeeming consumes it whether or not anything later fails.
    this.sql.exec('DELETE FROM pairing WHERE code_hash = ?', codeHash);
    const memberId = identity(body.memberId, () => randomToken(16));
    const deviceId = identity(body.deviceId, () => randomToken(16));
    if (row.member) {
      // A new phone for someone already here takes their id, and their old phones' keys go in
      // the same turn: one person, one phone, rows that stay theirs. A client that asks for an id
      // of its own does not know this code and is refused, not paired as somebody else. Leaving
      // or removal spends every code, so the member is still here.
      if (memberId !== row.member) throw new SyncError('member_mismatch', 409);
      const deviceTaken = [...this.sql.exec('SELECT 1 FROM device WHERE id = ?', deviceId)].length > 0;
      if (deviceTaken) throw new SyncError('identity_exists', 409);
      this.sql.exec('DELETE FROM device WHERE member_id = ?', memberId);
      this.sql.exec('DELETE FROM pairing WHERE member = ?', memberId);
    } else {
      const identityCollision = [...this.sql.exec<{ n: number }>(
        'SELECT COUNT(*) AS n FROM device WHERE id = ? OR member_id = ?',
        deviceId,
        memberId,
      )][0];
      if ((identityCollision && identityCollision.n > 0) || this.memberTaken(memberId)) {
        throw new SyncError('identity_exists', 409);
      }
    }
    const devices = [...this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM device')][0];
    if (devices && devices.n >= MAX_DEVICES) throw new SyncError('too_many_devices', 409);
    this.sql.exec(
      'INSERT INTO device (id, member_id, identity_locked, token_hash, scopes, added_at, last_seen) ' +
        'VALUES (?, ?, 1, ?, ?, ?, ?)',
      deviceId,
      memberId,
      secretHash,
      row.scopes,
      now,
      now,
    );
    return jsonResponse({ secret, scopes: JSON.parse(row.scopes), memberId, deviceId });
  }

  /** The caller's secret, hashed before anything else is awaited — see `authorise`. */
  private async credential(request: Request): Promise<string> {
    const secret = request.headers.get('x-device-secret');
    if (!secret) throw new SyncError('unauthorised', 401);
    return sha256Hex(secret);
  }

  /**
   * Synchronous, and called only once a handler has nothing left to await. The object takes
   * other requests while one waits on its body, so a check made before that wait goes stale: a
   * member removed meanwhile would still mint an invite and walk back in, and a held push of
   * their profile would land on top of its tombstone. Checked here, the check and every write
   * after it run in one turn that no other request can enter.
   */
  private authorise(secretHash: string): AuthorisedDevice {
    const found = this.device(secretHash);
    if (!found) throw new SyncError('unauthorised', 401);
    return found;
  }

  private async setIdentity(request: Request): Promise<Response> {
    const secretHash = await this.credential(request);
    const body = await readJson(request, 4096);
    const auth = this.authorise(secretHash);
    const memberId = identity(body.memberId, () => '');
    const deviceId = identity(body.deviceId, () => '');
    if (!memberId || !deviceId) throw new SyncError('invalid_identity', 400);
    if (auth.identityLocked) {
      if (memberId !== auth.memberId || deviceId !== auth.id) {
        throw new SyncError('identity_locked', 409);
      }
      return jsonResponse({ memberId: auth.memberId, deviceId: auth.id });
    }
    const collision = [...this.sql.exec<{ n: number }>(
      'SELECT COUNT(*) AS n FROM device WHERE id = ? AND token_hash != ?',
      deviceId,
      auth.tokenHash,
    )][0];
    if (collision && collision.n > 0) throw new SyncError('device_exists', 409);
    const memberCollision = [...this.sql.exec<{ n: number }>(
      'SELECT COUNT(*) AS n FROM device WHERE member_id = ? AND token_hash != ?',
      memberId,
      auth.tokenHash,
    )][0];
    if ((memberCollision && memberCollision.n > 0) || (memberId !== auth.memberId && this.memberTaken(memberId))) {
      throw new SyncError('member_exists', 409);
    }
    this.sql.exec(
      'UPDATE device SET id = ?, member_id = ?, identity_locked = 1 WHERE token_hash = ?',
      deviceId,
      memberId,
      auth.tokenHash,
    );
    return jsonResponse({ memberId, deviceId });
  }

  private async pull(request: Request, url: URL): Promise<Response> {
    const auth = this.authorise(await this.credential(request));
    const since = Number(url.searchParams.get('since') ?? '0');
    if (!Number.isFinite(since) || since < 0) throw new SyncError('invalid_since', 400);
    const requestedLimit = Number(url.searchParams.get('limit') ?? '500');
    if (!Number.isSafeInteger(requestedLimit) || requestedLimit <= 0) {
      throw new SyncError('invalid_limit', 400);
    }
    const limit = Math.min(requestedLimit, 1000);

    // The second lock. The key is the first: a scope she has no key for is unreadable even if
    // this filter were wrong. Both, because one of them being enough is not a thing to rely on.
    const rows: PushRecord[] = [];
    let highest = since;
    let scanned = 0;
    let bytes = 0;
    let hasMore = false;
    for (const row of this.sql.exec<{
      id: string; scope: string; seq: number; updated_at: number; kind: PushRecord['kind'];
      device: string; owner_member: string; author_member: string;
      deleted: number; nonce: string; body: string; departed: number;
    }>(
      // The profile tombstone alone reaches a new phone too late: it may already have read
      // pages of that person's rows. Still advance past them, even on an entirely hidden page.
      `SELECT r.*, CASE WHEN r.kind IN ('transaction', 'asset', 'legacy', 'note', 'category')
        THEN EXISTS (
          SELECT 1 FROM record AS m
          WHERE m.id = 'member:' || CASE WHEN r.kind = 'legacy' THEN r.author_member ELSE r.owner_member END
            AND m.kind = 'member' AND m.deleted = 1
        ) ELSE 0 END AS departed
        FROM record AS r WHERE r.seq > ? ORDER BY r.seq ASC LIMIT ?`,
      since,
      limit + 1,
    )) {
      if (scanned >= limit) {
        hasMore = true;
        break;
      }
      if (row.departed || !auth.scopes.includes(row.scope)) {
        highest = row.seq;
        scanned++;
        continue;
      }
      const record: PushRecord = {
        id: row.id,
        scope: row.scope,
        updatedAt: row.updated_at,
        device: row.device,
        kind: row.kind,
        ownerMemberId: row.owner_member,
        authorMemberId: row.author_member,
        deleted: row.deleted === 1,
        nonce: row.nonce,
        body: row.body,
      };
      const recordBytes = new TextEncoder().encode(JSON.stringify(record)).byteLength;
      if (rows.length > 0 && bytes + recordBytes > MAX_PULL_RECORD_BYTES) {
        hasMore = true;
        break;
      }
      rows.push(record);
      bytes += recordBytes;
      highest = row.seq;
      scanned++;
    }
    return jsonResponse({
      seq: highest,
      records: rows,
      hasMore,
      rotationClientSecret: true,
      memberId: auth.memberId,
      deviceId: auth.id,
      primaryMemberId: this.primaryMember(),
    });
  }

  private async push(request: Request): Promise<Response> {
    const secretHash = await this.credential(request);
    const parsed = await readJson(request, MAX_SYNC_REQUEST_BYTES);
    const auth = this.authorise(secretHash);
    const records = asRecords(parsed.records);

    const head = [...this.sql.exec<{ v: string }>('SELECT v FROM meta WHERE k = ?', 'seq')][0];
    const start = head ? Number(head.v) : 0;
    let seq = start;
    let counts = this.counts();
    const maxStamp = Date.now() + MAX_STAMP_SKEW_MS;
    const clamped: { id: string; updatedAt: number }[] = [];
    try {
      for (const record of records) {
        if (!auth.scopes.includes(record.scope)) throw new SyncError('forbidden_scope', 403);
        const reservedKind = record.id.startsWith('member:') ? 'member'
          : record.id.startsWith('txn:') ? 'transaction'
            : record.id.startsWith('category:') ? 'category'
              : record.id.startsWith('asset:') ? 'asset'
                : record.id.startsWith('note:') ? 'note'
                  : record.id.startsWith('goal:') ? 'goal'
                    : record.id.startsWith('exclusion:') ? 'exclusion'
                      : null;
        if (reservedKind && record.kind !== reservedKind) throw new SyncError('invalid_kind', 400);
        if (record.kind === 'member') {
          // Member deletion changes household membership, so it never rides the general-purpose
          // push path. Dedicated remove/leave operations validate and commit the profile
          // tombstone together with token revocation.
          const ownWrite = !record.deleted &&
            record.ownerMemberId === auth.memberId &&
            record.id === `member:${auth.memberId}`;
          if (!ownWrite) throw new SyncError('forbidden_owner', 403);
        }
        if (record.kind === 'transaction') {
          if (record.ownerMemberId !== auth.memberId || !record.id.startsWith(`txn:${auth.memberId}:`)) {
            throw new SyncError('forbidden_owner', 403);
          }
        }
        if (record.kind === 'asset') {
          // One assets record per person, written only by that person — tombstone included.
          // Unlike a member row there is no removal ceremony to speak for: a removed member's
          // assets simply stop being shown once their profile is buried.
          if (record.ownerMemberId !== auth.memberId || record.id !== `asset:${auth.memberId}`) {
            throw new SyncError('forbidden_owner', 403);
          }
        }
        if (record.kind === 'category' && !record.id.startsWith('category:')) {
          throw new SyncError('invalid_id', 400);
        }
        // A note is written by whoever is reading the row, not by whose row it is, so — exactly
        // like a category — it carries no owner check. The id namespace is all that is fenced.
        if (record.kind === 'note' && !record.id.startsWith('note:')) {
          throw new SyncError('invalid_id', 400);
        }
        // A shared budget or goal belongs to the household rather than to whoever typed it in:
        // a cap only one of them may adjust is a cap they cannot keep together. So, like a
        // category and a note, it carries no owner check — the record names its owner for the
        // sentence on the card, and the stamp settles who moved the figure last. The id
        // namespace is all that is fenced, and the tombstone rides the same path for the same
        // reason: either of them may put the figure away.
        if (record.kind === 'goal' && !record.id.startsWith('goal:')) {
          throw new SyncError('invalid_id', 400);
        }
        // Which categories the household's reports leave out is one setting the household keeps
        // together, exactly as a shared budget is one figure: any member may move it and the
        // stamp settles whose edit stands, so — like a goal — only the id namespace is fenced.
        if (record.kind === 'exclusion') {
          if (!record.id.startsWith('exclusion:')) throw new SyncError('invalid_id', 400);
          // «Count everything» is an empty list, never a tombstone: no client honours a deleted
          // exclusion record, so storing one could only pin the row — stamped at the clamp
          // horizon by a hostile push — against a day of honest edits nobody would see refused.
          if (record.deleted) throw new SyncError('invalid_kind', 400);
        }
        const existing = [...this.sql.exec<{
          updated_at: number; author_member: string; kind: PushRecord['kind']; owner_member: string;
          deleted: number; size: number;
        }>(
          'SELECT updated_at, author_member, kind, owner_member, deleted, LENGTH(CAST(body AS BLOB)) AS size ' +
            'FROM record WHERE id = ?',
          record.id,
        )][0];
        if (
          existing &&
          existing.owner_member !== auth.memberId &&
          (existing.kind === 'transaction' || existing.kind === 'asset' || existing.kind === 'member')
        ) throw new SyncError('forbidden_owner', 403);
        // A legacy row names no owner — old APKs never sent one — so whoever wrote it is its owner,
        // and nobody else replaces or buries it. A row with no author predates authorship and stays
        // open, or the phones that wrote those could no longer touch their own.
        if (
          existing?.kind === 'legacy' &&
          existing.author_member !== '' &&
          existing.author_member !== auth.memberId
        ) throw new SyncError('forbidden_owner', 403);
        const storedAt = Math.min(record.updatedAt, maxStamp);
        if (storedAt !== record.updatedAt) clamped.push({ id: record.id, updatedAt: storedAt });
        // Last write wins, with the member id breaking a tie so two phones that disagree at the
        // same millisecond still converge on the same answer rather than flapping.
        //
        // Ceiling, named: two people editing one transaction's category in the same second — one
        // of them wins. A CRDT would fix that and cost more than the problem is worth.
        if (
          existing &&
          (existing.updated_at > storedAt ||
            (existing.updated_at === storedAt && existing.author_member >= auth.memberId))
        ) {
          continue;
        }
        const next = grown(counts, existing, record.deleted === true, record.body);
        seq += 1;
        this.sql.exec(
          'INSERT OR REPLACE INTO record ' +
            '(id, scope, seq, updated_at, device, kind, owner_member, author_member, deleted, nonce, body) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          record.id,
          record.scope,
          seq,
          storedAt,
          auth.id,
          record.kind,
          record.ownerMemberId,
          auth.memberId,
          record.deleted ? 1 : 0,
          record.nonce,
          record.body,
        );
        counts = next;
      }
    } finally {
      // The same turn as the rows, so the counts can never disagree with what was written.
      if (seq !== start) {
        this.sql.exec('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'seq', String(seq));
        this.saveCounts(counts);
      }
    }
    return jsonResponse({ seq, accepted: records.length, clamped });
  }

  private memberTombstone(value: unknown, auth: AuthorisedDevice, targetMember: string): PushRecord {
    const [record] = asRecords([value]);
    if (
      !IDENTITY.test(targetMember) ||
      record.kind !== 'member' ||
      !record.deleted ||
      record.id !== `member:${targetMember}` ||
      record.ownerMemberId !== targetMember ||
      !auth.scopes.includes(record.scope)
    ) {
      throw new SyncError('invalid_member_tombstone', 400);
    }
    return record;
  }

  /** Writes the profile tombstone and cuts off the member as one SQLite transaction. */
  private removeMember(auth: AuthorisedDevice, targetMember: string, record: PushRecord): Response {
    const head = [...this.sql.exec<{ v: string }>('SELECT v FROM meta WHERE k = ?', 'seq')][0];
    const seq = (head ? Number(head.v) : 0) + 1;
    const existing = [...this.sql.exec<{ updated_at: number; deleted: number; size: number }>(
      'SELECT updated_at, deleted, LENGTH(CAST(body AS BLOB)) AS size FROM record WHERE id = ?',
      record.id,
    )][0];
    const counts = grown(this.counts(), existing, true, record.body);
    // Leaving is authoritative. It must beat a previously clamped future profile stamp because
    // the member will have no token left with which to retry a later tombstone.
    const requestedAt = Math.min(record.updatedAt, Date.now() + MAX_STAMP_SKEW_MS);
    const storedAt = Math.max(requestedAt, (existing?.updated_at ?? -1) + 1);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        'INSERT OR REPLACE INTO record ' +
          '(id, scope, seq, updated_at, device, kind, owner_member, author_member, deleted, nonce, body) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        record.id,
        record.scope,
        seq,
        storedAt,
        auth.id,
        'member',
        targetMember,
        auth.memberId,
        1,
        record.nonce,
        record.body,
      );
      this.sql.exec('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'seq', String(seq));
      this.saveCounts(counts);
      this.sql.exec('DELETE FROM device WHERE member_id = ?', targetMember);
      this.sql.exec('DELETE FROM pairing');
    });
    const clamped = storedAt === record.updatedAt ? [] : [{ id: record.id, updatedAt: storedAt }];
    return jsonResponse({ revoked: targetMember, seq, clamped });
  }

  /** Removes another member, including their profile, or changes nothing. */
  private async remove(request: Request): Promise<Response> {
    const secretHash = await this.credential(request);
    const body = await readJson(request, MAX_SYNC_REQUEST_BYTES);
    const auth = this.authorise(secretHash);
    const member = typeof body.member === 'string' ? body.member : '';
    if (!member || member === auth.memberId) throw new SyncError('invalid_request', 400);
    const primary = this.primaryMember();
    if (primary && member === primary) throw new SyncError('forbidden_primary', 403);
    // Only someone who was here: a device of theirs, or their profile. A made-up id would leave a
    // tombstone behind for nobody, take that id out of reach for ever and sweep every invite. A
    // buried profile still counts, so a removal whose answer was lost can be sent again — the
    // phone buries the member only once the server says yes, and never pulls its own tombstone.
    const known = [...this.sql.exec(
      'SELECT 1 FROM device WHERE member_id = ? UNION ALL SELECT 1 FROM record WHERE id = ? LIMIT 1',
      member,
      `member:${member}`,
    )].length > 0;
    if (!known) throw new SyncError('unknown_member', 404);
    const record = this.memberTombstone(body.record, auth, member);
    return this.removeMember(auth, member, record);
  }

  /** Lets the caller leave and publishes that fact in the same transaction. */
  private async leave(request: Request): Promise<Response> {
    const secretHash = await this.credential(request);
    const body = await readJson(request, MAX_SYNC_REQUEST_BYTES);
    const auth = this.authorise(secretHash);
    const record = this.memberTombstone(body.record, auth, auth.memberId);
    const response = this.removeMember(auth, auth.memberId, record);
    await this.closeIfEmpty();
    return response;
  }

  /**
   * A household nobody holds a token for any more ends with its last device. Kept, it would wait
   * for ever with every record in it for anyone who knows its id — which every token and every
   * invite carries — to claim it again and pull the lot.
   */
  private async closeIfEmpty(): Promise<void> {
    const devices = [...this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM device')][0];
    if (devices && devices.n > 0) return;
    await this.ctx.storage.deleteAll();
    this.claimed = false;
  }

  /**
   * Immediate, because this object is the only thing that decides whether a token is good. There
   * is no cache anywhere to expire and no eventually-consistent store to catch up.
   *
   * Takes a device id or a member id: the phones list people, not devices, so removing a person
   * is the request they can actually make. Revoking by member cuts every device that person has.
   */
  private async revoke(request: Request): Promise<Response> {
    const secretHash = await this.credential(request);
    const body = await readJson(request, 4096);
    const auth = this.authorise(secretHash);
    const device = typeof body.device === 'string' ? body.device : '';
    const member = typeof body.member === 'string' ? body.member : '';
    if ((!device && !member) || (device && member)) throw new SyncError('invalid_request', 400);
    // The founder is not removable by anyone else — a family survives its members falling out.
    // Removing themselves stays their own right, which is also how anyone leaves: revoke your
    // own member and walk.
    const targetMember = member || ([...this.sql.exec<{ member_id: string }>(
      'SELECT member_id FROM device WHERE id = ?', device,
    )][0]?.member_id ?? '');
    const primary = this.primaryMember();
    if (primary && targetMember === primary && auth.memberId !== primary) {
      throw new SyncError('forbidden_primary', 403);
    }
    if (device) this.sql.exec('DELETE FROM device WHERE id = ?', device);
    if (member) this.sql.exec('DELETE FROM device WHERE member_id = ?', member);
    // Outstanding invite codes die with the revocation. A pairing row is not attributed to the
    // device that minted it, and an ex-member who photographed a QR before being evicted must
    // not be able to walk back in with it — the remaining members can mint a fresh code in one
    // tap, so sweeping them all costs nothing.
    this.sql.exec('DELETE FROM pairing');
    await this.closeIfEmpty();
    return jsonResponse({ revoked: device || member });
  }

  /**
   * Who holds a token here: each device, by member and the moment it joined. The phones draw
   * people from their profiles, so one that paired and never published a profile reads the
   * household like anyone else and shows up in nobody's list — this is how the others see it.
   * Nothing is returned that the members could not already learn from each other.
   */
  private async devices(request: Request): Promise<Response> {
    this.authorise(await this.credential(request));
    const devices = [...this.sql.exec<{ member_id: string; token_hash: string; added_at: number }>(
      'SELECT member_id, token_hash, added_at FROM device ORDER BY added_at, id',
    )].map((row) => ({ memberId: memberOf(row), addedAt: row.added_at }));
    return jsonResponse({ devices });
  }

  /**
   * A new secret for the calling device; the old one is gone the moment the row updates — the
   * same immediacy argument as revoke. Clients rotate opportunistically after a month, so a
   * token lifted from a backup or a bus-shoulder photo has a bounded useful life.
   */
  private async rotate(request: Request): Promise<Response> {
    const secretHash = await this.credential(request);
    const body = await readJson(request, 4096);
    if (body.secret !== undefined && (typeof body.secret !== 'string' || !/^[a-f0-9]{64}$/.test(body.secret))) {
      throw new SyncError('invalid_secret', 400);
    }
    const secret = typeof body.secret === 'string' ? body.secret : randomToken();
    const nextHash = await sha256Hex(secret);
    const auth = this.authorise(secretHash);
    const existing = this.device(nextHash);
    if (existing && existing.id !== auth.id) throw new SyncError('identity_exists', 409);
    const changed = [...this.sql.exec<{ id: string }>(
      'UPDATE device SET token_hash = ? WHERE id = ? AND token_hash = ? RETURNING id',
      nextHash,
      auth.id,
      auth.tokenHash,
    )];
    if (changed.length === 0) throw new SyncError('unauthorised', 401);
    return jsonResponse({ secret });
  }
}

/**
 * Cloudflare's own counters (cloudflare.config.ts `ratelimits`): how many calls one key may make a
 * minute, counted per location. Friction, not a wall — permissive and eventually consistent by
 * design, so a flood spread across locations gets further; the caps inside the Durable Object
 * are what bounds a household's cost. Requests that never crossed the edge carry no
 * CF-Connecting-IP — tests and local workerd — and are exactly the callers not to throttle.
 */
async function throttled(limiter: RateLimit, request: Request, key: (ip: string) => string): Promise<boolean> {
  const ip = request.headers.get('cf-connecting-ip');
  return ip != null && !(await limiter.limit({ key: key(ip) })).success;
}

/** The calls that change who is in a household, rather than what it holds. */
const MEMBERSHIP_ROUTES = new Set(['invite', 'pair', 'identity', 'remove', 'leave', 'revoke', 'rotate']);

/**
 * The page's policy, for the one asset response this Worker hands out: index.html at a path that
 * is no file, from a browser too old to mark the request as a navigation. Every file that exists
 * is served before this Worker runs, and gets the same headers from pwa/public/_headers; the
 * `<meta>` in index.html keeps the policy in a saved page. All three say the same thing, which
 * the tests check. `unsafe-inline` styles are real: the page ships its stylesheet as an inline
 * `<style>` and sizes figures with inline `style="--fit:…"` attributes. Scripts stay 'self' only.
 */
const ASSET_HEADERS = {
  'content-security-policy':
    "default-src 'self'; connect-src 'self'; img-src 'self' data:; " +
    "style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      // Without this, a page anywhere could create households from its visitors' addresses, and
      // a typeless POST would reach the rates Worker's JSON-only /feedback and /wallet-balance.
      const json = path.startsWith('/v1/') || path === '/wallet-balance' || path === '/feedback';
      if (json && request.method === 'POST' && !isJson(request)) {
        return jsonResponse({ code: 'unsupported_media_type' }, 415);
      }

      // Served from here so the PWA is same-origin with its prices. The rates Worker sets no
      // CORS headers at all today, and proxying is both cheaper and safer than teaching a
      // public endpoint to answer cross-origin — its own edge cache still does the work.
      // The dollar's daily history rides the same way: a GET the rates Worker caches for hours. So
      // do used-car prices, a path per brand and model (`/cars/<brand>/<model>`, kept encoded).
      if (path === '/rates' || path === '/usd-history' || path === '/cars' || path.startsWith('/cars/')) {
        if (request.method !== 'GET') return textResponse('GET only\n', 405, 'GET');
        const origin = env.RATES_ORIGIN ?? DEFAULT_RATES_ORIGIN;
        // Two request headers are passed on: the day's count (see "usage" in the rates Worker),
        // and the browser's If-None-Match, so the PWA's no-cache revalidation can come back as a
        // 304 with headers instead of the whole coin catalogue over metered data.
        const headers: Record<string, string> = {};
        for (const name of ['x-muchtoman-daily', 'if-none-match']) {
          const value = request.headers.get(name);
          if (value != null) headers[name] = value;
        }
        const upstream = await fetch(`${origin}${path}`, { headers, signal: AbortSignal.timeout(8_000) });
        const etag = upstream.headers.get('etag');
        return new Response(upstream.body, {
          status: upstream.status,
          headers: {
            'content-type': upstream.headers.get('content-type') ?? 'application/json',
            'cache-control': upstream.headers.get('cache-control') ?? 'no-store',
            'x-content-type-options': 'nosniff',
            ...(etag == null ? {} : { etag }),
          },
        });
      }

      // The same reason for a wallet's balance, a coin's icon and the feedback form: the page may
      // only talk to its own origin. The body is capped here at the rates Worker's own cap, so an
      // oversized one never costs a subrequest.
      //
      // The rates Worker throttles both per CF-Connecting-IP, and from there every proxied request
      // would come from this Worker, every browser in one bucket. Between two Workers on the same
      // zone, Cloudflare sets the far side's CF-Connecting-IP from the caller's x-real-ip, so the
      // browser's own address goes as that. Nobody else can do it: a subrequest from another zone
      // arrives with Cloudflare's fixed Workers address, and a browser cannot set the header at all.
      if (path === '/wallet-balance' || path === '/feedback') {
        if (request.method !== 'POST') return textResponse('POST only\n', 405, 'POST');
        let body: string;
        try {
          body = await readTextLimited(request, path === '/feedback' ? MAX_FEEDBACK_BYTES : MAX_WALLET_REQUEST_BYTES);
        } catch (error) {
          if (error instanceof BodyTooLargeError) return jsonResponse({ code: 'invalid_request' }, 413);
          throw error;
        }
        const origin = env.RATES_ORIGIN ?? DEFAULT_RATES_ORIGIN;
        const clientIp = request.headers.get('cf-connecting-ip');
        let upstream: Response;
        try {
          upstream = await fetch(`${origin}${path}`, {
            method: 'POST',
            // Passed on as sent, which isJson has already checked; a default here is how a typeless
            // cross-site POST used to arrive upstream looking like JSON.
            headers: {
              'content-type': request.headers.get('content-type')!,
              ...(clientIp == null ? {} : { 'x-real-ip': clientIp }),
            },
            body,
            signal: AbortSignal.timeout(15_000),
          });
        } catch (error) {
          console.error(JSON.stringify({ message: `${path} proxy failed`, error: errorMessage(error) }));
          return jsonResponse({ code: 'unavailable' }, 502);
        }
        const headers: Record<string, string> = {
          'content-type': upstream.headers.get('content-type') ?? 'application/json',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        };
        const retryAfter = upstream.headers.get('retry-after');
        if (retryAfter) headers['retry-after'] = retryAfter;
        return new Response(upstream.body, { status: upstream.status, headers });
      }

      if (path === '/coin-icon') {
        if (request.method !== 'GET') return textResponse('GET only\n', 405, 'GET');
        const origin = env.RATES_ORIGIN ?? DEFAULT_RATES_ORIGIN;
        const upstream = await fetch(`${origin}/coin-icon${url.search}`, {
          signal: AbortSignal.timeout(8_000),
        });
        return new Response(upstream.body, {
          status: upstream.status,
          headers: {
            'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
            'cache-control': upstream.headers.get('cache-control') ?? 'no-store',
            'x-content-type-options': 'nosniff',
            // Bytes from a third party, on the page's own origin: opened directly, an SVG with a
            // script in it must run nothing and reach nothing.
            'content-security-policy': "default-src 'none'; sandbox",
          },
        });
      }

      if (path === '/v1/claim') {
        if (request.method !== 'POST') return textResponse('POST only\n', 405, 'POST');
        // The one write anybody may make unauthenticated: five new households a minute an address.
        if (await throttled(env.CLAIM_LIMIT, request, (ip) => ip)) return rateLimited();
        // A new household names itself; there is no registry to collide with because the id is
        // 32 random bytes and the object is created by being addressed.
        const hid = url.searchParams.get('hid') ?? '';
        if (!/^[a-f0-9]{16,64}$/.test(hid)) return jsonResponse({ code: 'invalid_hid' }, 400);
        return await env.HOUSEHOLD.getByName(hid).fetch(
          new Request('https://household/claim', {
            method: 'POST',
            headers: request.headers,
            body: request.body,
          }),
        );
      }

      if (path.startsWith('/v1/')) {
        const token = splitToken(
          request.headers.get('authorization') ?? request.headers.get('x-muchtoman-token'),
        );
        if (!token) return jsonResponse({ code: 'unauthorised' }, 401);

        const route =
          path === '/v1/sync' && request.method === 'GET' ? 'pull'
            : path === '/v1/sync' && request.method === 'POST' ? 'push'
            : path === '/v1/invite' && request.method === 'POST' ? 'invite'
            : path === '/v1/pair' && request.method === 'POST' ? 'pair'
            : path === '/v1/identity' && request.method === 'POST' ? 'identity'
            : path === '/v1/remove' && request.method === 'POST' ? 'remove'
            : path === '/v1/leave' && request.method === 'POST' ? 'leave'
            : path === '/v1/revoke' && request.method === 'POST' ? 'revoke'
            : path === '/v1/rotate' && request.method === 'POST' ? 'rotate'
            : path === '/v1/devices' && request.method === 'GET' ? 'devices'
            : null;
        if (!route) return textResponse('not found\n', 404);

        // Every call, by address, generously: carriers here put many phones behind one address.
        // Then membership, which a real household changes a few times a year, by household and
        // address together — tight enough that a member cycling pair and remove gets nowhere,
        // and keyed so neither a stranger nor an ex-member elsewhere can spend a household's turn.
        if (await throttled(env.API_LIMIT, request, (ip) => ip)) return rateLimited();
        if (MEMBERSHIP_ROUTES.has(route) && await throttled(env.MEMBERSHIP_LIMIT, request, (ip) => `${token.hid}:${ip}`)) {
          return rateLimited();
        }

        const inner = new Request(`https://household/${route}${url.search}`, {
          method: request.method,
          headers: withSecret(request.headers, token.secret),
          body: request.body,
        });
        return await env.HOUSEHOLD.getByName(token.hid).fetch(inner);
      }

      // Anything else is the PWA's shell, at a path that is no file.
      const asset = await env.ASSETS.fetch(request);
      // Except a build file that is not there: a page from another deploy asking for its own
      // bundle. The shell fallback would answer index.html with a 200, which a service worker
      // installing across a deploy caches as the script, and every launch then dies on a MIME
      // error until the next release. A 404 fails that install instead, and the next one retries.
      if (path.startsWith('/assets/') && asset.headers.get('content-type')?.startsWith('text/html')) {
        return textResponse('not found\n', 404);
      }
      const headers = new Headers(asset.headers);
      for (const [name, value] of Object.entries(ASSET_HEADERS)) headers.set(name, value);
      return new Response(asset.body, { status: asset.status, headers });
    } catch (error) {
      console.error(JSON.stringify({ message: 'sync failed', error: errorMessage(error) }));
      return jsonResponse({ code: 'internal' }, 500);
    }
  },
};

/** Both clients read a 429 as «too many requests, try again shortly», whatever the body says. */
function rateLimited(): Response {
  const response = jsonResponse({ code: 'rate_limited' }, 429);
  response.headers.set('retry-after', '60');
  return response;
}

/** The household half of the token never reaches the object; only the secret it must check. */
function withSecret(headers: Headers, secret: string): Headers {
  const copy = new Headers(headers);
  copy.delete('authorization');
  copy.delete('x-muchtoman-token');
  copy.set('x-device-secret', secret);
  return copy;
}
