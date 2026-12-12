import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

declare module 'cloudflare:test' {
  interface ProvidedEnv extends Env {}
}

/**
 * The claims this Worker makes about people's money, checked against the real Worker running on
 * real Durable Objects. Every one of these is an exit criterion from the plan rather than a
 * test written to match the code.
 */

const HID_A = 'a'.repeat(32);
const HID_B = 'b'.repeat(32);

interface ClaimedDevice {
  token: string;
  memberId: string;
  deviceId: string;
}

async function claimDevice(
  hid: string,
  scopes: string[],
  identity: { memberId?: string; deviceId?: string } = {},
): Promise<ClaimedDevice> {
  const res = await SELF.fetch(`https://sync.test/v1/claim?hid=${hid}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scopes, ...identity }),
  });
  expect(res.status).toBe(200);
  const result = (await res.json()) as { secret: string; memberId: string; deviceId: string };
  return { token: `${hid}.${result.secret}`, memberId: result.memberId, deviceId: result.deviceId };
}

async function claim(hid: string, scopes: string[]): Promise<string> {
  return (await claimDevice(hid, scopes)).token;
}

async function pairDevice(
  owner: string,
  memberId: string,
  deviceId: string,
): Promise<ClaimedDevice> {
  const invite = await SELF.fetch('https://sync.test/v1/invite', {
    method: 'POST',
    headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  expect(invite.status).toBe(200);
  const { code } = (await invite.json()) as { code: string };
  const paired = await SELF.fetch('https://sync.test/v1/pair', {
    method: 'POST',
    headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
    body: JSON.stringify({ code, memberId, deviceId }),
  });
  expect(paired.status).toBe(200);
  const { secret } = (await paired.json()) as { secret: string };
  return { token: `${owner.split('.')[0]}.${secret}`, memberId, deviceId };
}

function record(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'r1',
    scope: 'personal:her',
    updatedAt: 1000,
    device: 'phone',
    nonce: 'nnnn',
    body: 'Y2lwaGVydGV4dA==',
    ...over,
  };
}

async function push(token: string, records: unknown[]) {
  return SELF.fetch('https://sync.test/v1/sync', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ records }),
  });
}

async function pull(token: string, since = 0) {
  const res = await SELF.fetch(`https://sync.test/v1/sync?since=${since}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  return { status: res.status, json: (await res.json()) as { seq: number; records: any[] } };
}

/**
 * Miniflare counts a rate limit in fixed wall-clock minutes, so a burst that straddles one starts
 * over half way and never reaches its 429. A test that needs the 429 waits out a minute's last
 * ten seconds first; a burst here takes about one.
 */
async function clearOfMinuteEdge() {
  const into = Date.now() % 60_000;
  if (into > 50_000) await new Promise((resolve) => setTimeout(resolve, 60_000 - into + 100));
}

/** What the object runs as it wakes; a test that seeds rows behind its back runs it again. */
function migrate(instance: unknown) {
  (instance as { migrate(): void }).migrate();
}

/** The counts kept in meta, beside the same three figures counted from the rows themselves. */
async function counts(hid: string) {
  return runInDurableObject(env.HOUSEHOLD.getByName(hid), async (_instance, state) => ({
    kept: JSON.parse([...state.storage.sql.exec<{ v: string }>("SELECT v FROM meta WHERE k = 'counts'")][0].v),
    counted: { ...[...state.storage.sql.exec(
      'SELECT COUNT(*) FILTER (WHERE deleted = 0) AS live, COUNT(*) AS stored, ' +
        'COALESCE(SUM(LENGTH(CAST(body AS BLOB))), 0) AS bytes FROM record',
    )][0] },
  }));
}

function memberTombstone(memberId: string, scope: string, updatedAt = 2000) {
  return record({
    id: `member:${memberId}`,
    scope,
    kind: 'member',
    ownerMemberId: memberId,
    updatedAt,
    deleted: true,
  });
}

async function removeMember(token: string, memberId: string, scope: string) {
  return SELF.fetch('https://sync.test/v1/remove', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ member: memberId, record: memberTombstone(memberId, scope) }),
  });
}

async function leave(token: string, memberId: string, scope: string) {
  return SELF.fetch('https://sync.test/v1/leave', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ record: memberTombstone(memberId, scope) }),
  });
}

describe('a household', () => {
  it('is claimed once and never again', async () => {
    const hid = '1'.repeat(32);
    await claim(hid, ['personal:her']);
    const second = await SELF.fetch(`https://sync.test/v1/claim?hid=${hid}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scopes: ['personal:her'] }),
    });
    expect(second.status).toBe(409);
  });

  it('refuses a request with no token, a malformed one, or a token it never issued', async () => {
    expect((await SELF.fetch('https://sync.test/v1/sync')).status).toBe(401);
    const res = await SELF.fetch('https://sync.test/v1/sync', {
      headers: { authorization: 'Bearer not-a-token' },
    });
    expect(res.status).toBe(401);
    const wellFormed = await SELF.fetch('https://sync.test/v1/sync', {
      headers: { authorization: `Bearer ${'2'.repeat(32)}.${'f'.repeat(64)}` },
    });
    expect(wellFormed.status).toBe(401);
  });

  it('writes nothing for a household nobody claimed, so a made-up id leaves nothing behind', async () => {
    const hid = '2a'.repeat(16);
    const headers = { authorization: `Bearer ${hid}.${'f'.repeat(64)}`, 'content-type': 'application/json' };
    expect((await SELF.fetch('https://sync.test/v1/sync', { headers })).status).toBe(401);
    for (const path of ['/v1/sync', '/v1/invite', '/v1/pair', '/v1/identity', '/v1/leave']) {
      const res = await SELF.fetch(`https://sync.test${path}`, { method: 'POST', headers, body: '{}' });
      expect(res.status).toBe(401);
    }
    const tables = await runInDurableObject(env.HOUSEHOLD.getByName(hid), async (_instance, state) =>
      [...state.storage.sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")]
        .map((row) => row.name).filter((name) => !name.startsWith('_cf_')));
    expect(tables).toEqual([]);
    // Unclaimed is still claimable.
    await claim(hid, ['personal:her']);
  });

  it('goes with its last device, and is never handed over with its records', async () => {
    const hid = '2b'.repeat(16);
    const scope = 'family:2b';
    const founder = await claimDevice(hid, [scope], { memberId: '2c'.repeat(16), deviceId: '2d'.repeat(16) });
    await push(founder.token, [record({ scope })]);
    expect((await leave(founder.token, founder.memberId, scope)).status).toBe(200);
    const tables = await runInDurableObject(env.HOUSEHOLD.getByName(hid), async (_instance, state) =>
      [...state.storage.sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")]
        .map((row) => row.name).filter((name) => !name.startsWith('_cf_')));
    expect(tables).toEqual([]);
    // Claiming the id again finds nothing of the household that was there.
    const fresh = await claim(hid, [scope]);
    expect((await pull(fresh)).json.records).toEqual([]);

    // A household emptied before closing existed — every device row gone, the records still
    // there — stays shut to a new claim.
    const orphan = '2e'.repeat(16);
    const last = await claim(orphan, ['personal:her']);
    await push(last, [record()]);
    await runInDurableObject(env.HOUSEHOLD.getByName(orphan), async (_instance, state) => {
      state.storage.sql.exec('DELETE FROM device');
    });
    const reclaimed = await SELF.fetch(`https://sync.test/v1/claim?hid=${orphan}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scopes: ['personal:her'] }),
    });
    expect(reclaimed.status).toBe(409);
  });
});

describe('syncing', () => {
  it('stores and returns a record without ever reading it', async () => {
    const token = await claim('3'.repeat(32), ['personal:her']);
    expect((await push(token, [record()])).status).toBe(200);
    const { json } = await pull(token);
    expect(json.records).toHaveLength(1);
    expect(json.records[0].body).toBe('Y2lwaGVydGV4dA==');
    expect(json.seq).toBeGreaterThan(0);
  });

  it('is idempotent, so a retried push cannot duplicate a transaction', async () => {
    // The plan's exit criterion, and it holds without an idempotency-key table anywhere: the
    // client generates the id, so the retry is an upsert of the same row.
    const token = await claim('4'.repeat(32), ['personal:her']);
    await push(token, [record()]);
    await push(token, [record()]);
    await push(token, [record()]);
    const { json } = await pull(token);
    expect(json.records).toHaveLength(1);
  });

  it('keeps the newer write and ignores spoofed device attribution', async () => {
    const token = await claim('5'.repeat(32), ['personal:her']);
    await push(token, [record({ updatedAt: 2000, body: 'bmV3ZXI=' })]);
    await push(token, [record({ updatedAt: 1000, body: 'b2xkZXI=' })]);
    let { json } = await pull(token);
    expect(json.records[0].body).toBe('bmV3ZXI=');

    // The request body does not decide who wrote a record. Authenticated identity does.
    await push(token, [record({ updatedAt: 2000, device: 'zzz', body: 'd2lucw==' })]);
    ({ json } = await pull(token));
    expect(json.records[0].body).toBe('bmV3ZXI=');
    await push(token, [record({ updatedAt: 2000, device: 'aaa', body: 'bG9zZXM=' })]);
    ({ json } = await pull(token));
    expect(json.records[0].body).toBe('bmV3ZXI=');
  });

  it('attributes a transaction to the authenticated person and device', async () => {
    const memberId = '51'.repeat(16);
    const deviceId = '52'.repeat(16);
    const claimed = await claimDevice('53'.repeat(16), ['family:53'], { memberId, deviceId });
    const transaction = record({
      id: `txn:${memberId}:736f75726365`,
      scope: 'family:53',
      kind: 'transaction',
      ownerMemberId: memberId,
      device: 'spoofed-device',
    });

    expect((await push(claimed.token, [transaction])).status).toBe(200);
    const { json } = await pull(claimed.token);
    expect(json.records[0]).toMatchObject({
      device: deviceId,
      ownerMemberId: memberId,
      authorMemberId: memberId,
    });
  });

  it('does not let a legacy envelope bypass protected record attribution', async () => {
    const claimed = await claimDevice('65'.repeat(16), ['family:65'], {
      memberId: '66'.repeat(16),
      deviceId: '67'.repeat(16),
    });
    const disguised = record({
      id: `txn:${'68'.repeat(16)}:736f75726365`,
      scope: 'family:65',
      kind: 'legacy',
      ownerMemberId: '',
    });
    expect((await push(claimed.token, [disguised])).status).toBe(400);
  });

  it('hands back only what has changed since the cursor', async () => {
    const token = await claim('6'.repeat(32), ['personal:her']);
    await push(token, [record({ id: 'r1' })]);
    const first = await pull(token);
    await push(token, [record({ id: 'r2' })]);
    const second = await pull(token, first.json.seq);
    expect(second.json.records.map((r) => r.id)).toEqual(['r2']);
  });

  it('carries a delete as a tombstone rather than losing the row', async () => {
    const token = await claim('7'.repeat(32), ['personal:her']);
    await push(token, [record()]);
    await push(token, [record({ updatedAt: 2000, deleted: true })]);
    const { json } = await pull(token);
    expect(json.records).toHaveLength(1);
    expect(json.records[0].deleted).toBe(true);
  });

  it('refuses a record for a scope the device has no business writing', async () => {
    const token = await claim('8'.repeat(32), ['personal:her']);
    const res = await push(token, [record({ scope: 'personal:someone-else' })]);
    expect(res.status).toBe(403);
  });

  it('persists the cursor when a later record rejects the batch', async () => {
    const token = await claim('81'.repeat(16), ['personal:her']);
    const rejected = await push(token, [
      record({ id: 'before-error' }),
      record({ id: 'forbidden', scope: 'personal:someone-else' }),
    ]);
    expect(rejected.status).toBe(403);

    const first = await pull(token);
    expect(first.json.records.map((r) => r.id)).toEqual(['before-error']);
    expect(first.json.seq).toBeGreaterThan(0);

    await push(token, [record({ id: 'after-error' })]);
    const second = await pull(token, first.json.seq);
    expect(second.json.records.map((r) => r.id)).toEqual(['after-error']);
  });

  it('accepts a real transaction reference as an id', async () => {
    // "s:" + sha256 + ":0" is 68 characters, and an earlier 64-character cap rejected every
    // SMS-derived transaction there is — with a 400 that said only "invalid_id".
    const token = await claim('a1'.repeat(16), ['personal:her']);
    const ref = `s:${'ab'.repeat(32)}:0`;
    expect(ref.length).toBe(68);
    expect((await push(token, [record({ id: ref })])).status).toBe(200);
    const { json } = await pull(token);
    expect(json.records[0].id).toBe(ref);
  });

  it('refuses a stamp that is not a whole millisecond, on push and on leave alike', async () => {
    // Stored, a fractional stamp is a REAL that both clients' Long parsers reject — the whole
    // pull page with it, and so the household's cursor never moves past it.
    const scope = 'family:a2';
    const owner = await claimDevice('a2'.repeat(16), [scope], { memberId: 'a3'.repeat(16), deviceId: 'a4'.repeat(16) });
    const fractional = 1759000000000.5;
    const pushed = await push(owner.token, [record({ scope, updatedAt: fractional })]);
    expect(pushed.status).toBe(400);
    expect(await pushed.json()).toEqual({ code: 'invalid_updated_at' });

    const member = await pairDevice(owner.token, 'a5'.repeat(16), 'a6'.repeat(16));
    const left = await SELF.fetch('https://sync.test/v1/leave', {
      method: 'POST',
      headers: { authorization: `Bearer ${member.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ record: memberTombstone(member.memberId, scope, fractional) }),
    });
    expect(left.status).toBe(400);
    expect((await pull(member.token)).status).toBe(200);
    expect((await pull(owner.token)).json.records).toHaveLength(0);
  });

  it('caps what one request may carry', async () => {
    const token = await claim('9'.repeat(32), ['personal:her']);
    const many = Array.from({ length: 501 }, (_, i) => record({ id: `r${i}` }));
    expect((await push(token, many)).status).toBe(413);
  });
});

describe('privacy between households and members', () => {
  it('cannot be addressed with another household\'s token', async () => {
    const a = await claim(HID_A, ['personal:her']);
    await claim(HID_B, ['personal:him']);
    await push(a, [record({ body: 'aGVycw==' })]);

    // Same secret, another household's id in front of it. There is no query in the object that
    // could reach across; the object it lands in has simply never heard of this device.
    const forged = `${HID_B}.${a.split('.')[1]}`;
    const res = await SELF.fetch('https://sync.test/v1/sync', {
      headers: { authorization: `Bearer ${forged}` },
    });
    expect(res.status).toBe(401);
  });

  it('gives a member only the scopes they hold', async () => {
    // The family owner writes to two scopes; the member is invited into one. The key is the
    // real lock — the member has no key for the private scope — and this is the second one.
    const owner = await claim('c'.repeat(32), ['personal:owner', 'family:c']);
    await push(owner, [record({ id: 'p1', scope: 'personal:owner', body: 'cHJpdmF0ZQ==' })]);
    await push(owner, [record({ id: 'f1', scope: 'family:c', body: 'c2hhcmVk' })]);

    const invite = await SELF.fetch('https://sync.test/v1/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
      body: JSON.stringify({ scopes: ['family:c'] }),
    });
    expect(invite.status).toBe(200);
    const { code } = (await invite.json()) as { code: string };

    const paired = await SELF.fetch('https://sync.test/v1/pair', {
      method: 'POST',
      headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    expect(paired.status).toBe(200);
    const member = `${'c'.repeat(32)}.${((await paired.json()) as { secret: string }).secret}`;

    const { json } = await pull(member);
    expect(json.records.map((r) => r.id)).toEqual(['f1']);
    expect(json.records.map((r) => r.body)).not.toContain('cHJpdmF0ZQ==');
  });

  it('cannot widen its own scopes at the invite', async () => {
    const owner = await claim('d'.repeat(32), ['family:d']);
    const invite = await SELF.fetch('https://sync.test/v1/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
      body: JSON.stringify({ scopes: ['family:d', 'personal:someone'] }),
    });
    const { code } = (await invite.json()) as { code: string };
    const paired = await SELF.fetch('https://sync.test/v1/pair', {
      method: 'POST',
      headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const { scopes } = (await paired.json()) as { scopes: string[] };
    expect(scopes).toEqual(['family:d']);
  });

  it('spends a pairing code exactly once', async () => {
    const owner = await claim('e'.repeat(32), ['family:e']);
    const invite = await SELF.fetch('https://sync.test/v1/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    const { code } = (await invite.json()) as { code: string };
    const body = JSON.stringify({ code });
    const headers = { authorization: `Bearer ${owner}`, 'content-type': 'application/json' };
    expect((await SELF.fetch('https://sync.test/v1/pair', { method: 'POST', headers, body })).status).toBe(200);
    expect((await SELF.fetch('https://sync.test/v1/pair', { method: 'POST', headers, body })).status).toBe(403);
  });

  it('does not let one member replace another member transaction', async () => {
    const hid = '54'.repeat(16);
    const scope = 'family:54';
    const ownerMember = '55'.repeat(16);
    const owner = await claimDevice(hid, [scope], {
      memberId: ownerMember,
      deviceId: '56'.repeat(16),
    });
    const other = await pairDevice(owner.token, '57'.repeat(16), '58'.repeat(16));
    const id = `txn:${ownerMember}:736f75726365`;
    expect((await push(owner.token, [record({
      id,
      scope,
      kind: 'transaction',
      ownerMemberId: ownerMember,
    })])).status).toBe(200);

    const overwrite = await push(other.token, [record({
      id,
      scope,
      kind: 'transaction',
      ownerMemberId: ownerMember,
      updatedAt: 2000,
    })]);
    expect(overwrite.status).toBe(403);

    const category = await push(other.token, [record({
      id: `category:${'59'.repeat(32)}`,
      scope,
      kind: 'category',
      ownerMemberId: ownerMember,
    })]);
    expect(category.status).toBe(200);

    // A note about somebody else's row is the same story as a category on it: anybody in the
    // household may write one, so no owner check — only the id namespace is fenced.
    const note = await push(other.token, [record({
      id: `note:${'59'.repeat(32)}`,
      scope,
      kind: 'note',
      ownerMemberId: ownerMember,
    })]);
    expect(note.status).toBe(200);

    const misfiled = await push(other.token, [record({
      id: `note:${'5a'.repeat(32)}`,
      scope,
      kind: 'transaction',
      ownerMemberId: ownerMember,
    })]);
    expect(misfiled.status).toBe(400);

    const unnamespaced = await push(other.token, [record({
      id: `notes-${'5b'.repeat(16)}`,
      scope,
      kind: 'note',
      ownerMemberId: ownerMember,
    })]);
    expect(unnamespaced.status).toBe(400);
  });

  it('locks an established token to its person and device identity', async () => {
    const memberId = '61'.repeat(16);
    const deviceId = '62'.repeat(16);
    const claimed = await claimDevice('63'.repeat(16), ['family:63'], { memberId, deviceId });
    const same = await SELF.fetch('https://sync.test/v1/identity', {
      method: 'POST',
      headers: { authorization: `Bearer ${claimed.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ memberId, deviceId }),
    });
    expect(same.status).toBe(200);

    const rebound = await SELF.fetch('https://sync.test/v1/identity', {
      method: 'POST',
      headers: { authorization: `Bearer ${claimed.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ memberId: '64'.repeat(16), deviceId }),
    });
    expect(rebound.status).toBe(409);
  });

  it('locks a device paired into a household older than the lock', async () => {
    // The column arrived by ALTER with a default of 0 — the one upgrade owed to tokens that
    // predate identity. A device paired there today must not inherit it.
    const hid = '6a'.repeat(16);
    const founder = await claimDevice(hid, ['family:6a'], { memberId: '6b'.repeat(16), deviceId: '6c'.repeat(16) });
    await runInDurableObject(env.HOUSEHOLD.getByName(hid), async (_instance, state) => {
      state.storage.sql.exec('ALTER TABLE device DROP COLUMN identity_locked');
      state.storage.sql.exec('ALTER TABLE device ADD COLUMN identity_locked INTEGER NOT NULL DEFAULT 0');
    });
    const joined = await pairDevice(founder.token, '6d'.repeat(16), '6e'.repeat(16));
    const rebound = await SELF.fetch('https://sync.test/v1/identity', {
      method: 'POST',
      headers: { authorization: `Bearer ${joined.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ memberId: '6f'.repeat(16), deviceId: joined.deviceId }),
    });
    expect(rebound.status).toBe(409);
    expect(await rebound.json()).toEqual({ code: 'identity_locked' });
  });

  it('never hands a departed member\'s id, or the founder\'s, to someone new', async () => {
    const hid = '7a'.repeat(16);
    const scope = 'family:7a';
    const founder = await claimDevice(hid, [scope], { memberId: '7b'.repeat(16), deviceId: '7c'.repeat(16) });
    const removed = await pairDevice(founder.token, '7d'.repeat(16), '7e'.repeat(16));
    const stays = await pairDevice(founder.token, '8a'.repeat(16), '8b'.repeat(16));
    expect((await removeMember(founder.token, removed.memberId, scope)).status).toBe(200);
    expect((await leave(founder.token, founder.memberId, scope)).status).toBe(200);

    const pairAs = async (memberId: string) => {
      const invite = await SELF.fetch('https://sync.test/v1/invite', {
        method: 'POST', headers: { authorization: `Bearer ${stays.token}`, 'content-type': 'application/json' }, body: '{}',
      });
      const { code } = (await invite.json()) as { code: string };
      return SELF.fetch('https://sync.test/v1/pair', {
        method: 'POST',
        headers: { authorization: `Bearer ${stays.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ code, memberId, deviceId: '8c'.repeat(16) }),
      });
    };
    expect((await pairAs(removed.memberId)).status).toBe(409);
    expect((await pairAs(founder.memberId)).status).toBe(409);

    // The same door through an identity upgrade: an unlocked token may not claim them either,
    // while confirming its own id stays fine.
    await runInDurableObject(env.HOUSEHOLD.getByName(hid), async (_instance, state) => {
      state.storage.sql.exec('UPDATE device SET identity_locked = 0');
    });
    const claimAs = (memberId: string) => SELF.fetch('https://sync.test/v1/identity', {
      method: 'POST',
      headers: { authorization: `Bearer ${stays.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ memberId, deviceId: stays.deviceId }),
    });
    expect((await claimAs(removed.memberId)).status).toBe(409);
    expect((await claimAs(founder.memberId)).status).toBe(409);
    expect((await claimAs(stays.memberId)).status).toBe(200);
  });
});

describe('a member\'s new phone', () => {
  const invite = (token: string, member: unknown) => SELF.fetch('https://sync.test/v1/invite', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ member }),
  });
  const pairAs = (token: string, code: string, memberId: string, deviceId: string) => SELF.fetch('https://sync.test/v1/pair', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ code, memberId, deviceId }),
  });

  it('recovers a founder takeover after a lost reply using only the saved credential', async () => {
    const hid = '84'.repeat(16);
    const founder = await claimDevice(hid, ['family:84']);
    const { code } = await (await invite(founder.token, founder.memberId)).json() as { code: string };
    const deviceId = '85'.repeat(16);
    const pair = (secret: string) => SELF.fetch('https://sync.test/v1/pair', {
      method: 'POST',
      headers: { authorization: `Bearer ${hid}.${'0'.repeat(64)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ code, memberId: founder.memberId, deviceId, secret }),
    });
    expect((await pair('bad')).status).toBe(400);
    expect((await pull(founder.token)).status).toBe(200);
    const secret = '86'.repeat(32);
    expect((await pair(secret)).status).toBe(200);
    expect((await pair(secret)).status).toBe(403);
    expect((await pull(founder.token)).status).toBe(401);
    const identity = await SELF.fetch('https://sync.test/v1/identity', {
      method: 'POST',
      headers: { authorization: `Bearer ${hid}.${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify({ memberId: founder.memberId, deviceId }),
    });
    expect(await identity.json()).toMatchObject({ deviceId, memberId: founder.memberId });
  });

  it('takes the member over, keeps their rows theirs and cuts the old phone off', async () => {
    const hid = '9a'.repeat(16);
    const scope = 'family:9a';
    const founder = await claimDevice(hid, [scope], { memberId: '9b'.repeat(16), deviceId: '9c'.repeat(16) });
    const old = await pairDevice(founder.token, '9d'.repeat(16), '9e'.repeat(16));
    const txn = `txn:${old.memberId}:736f75726365`;
    expect((await push(old.token, [record({ id: txn, scope, kind: 'transaction', ownerMemberId: old.memberId })])).status).toBe(200);

    const made = await invite(founder.token, old.memberId);
    expect(made.status).toBe(200);
    const { code } = (await made.json()) as { code: string };
    const paired = await pairAs(founder.token, code, old.memberId, '9f'.repeat(16));
    expect(paired.status).toBe(200);
    const fresh = `${hid}.${((await paired.json()) as { secret: string }).secret}`;

    expect((await pull(old.token)).status).toBe(401);
    // The new phone writes as her: her old row is hers to replace, and the list has one of her.
    expect((await push(fresh, [record({ id: txn, scope, kind: 'transaction', ownerMemberId: old.memberId, updatedAt: 2000 })])).status).toBe(200);
    const devices = await SELF.fetch('https://sync.test/v1/devices', { headers: { authorization: `Bearer ${fresh}` } });
    const listed = ((await devices.json()) as { devices: { memberId: string }[] }).devices.map((d) => d.memberId);
    expect(listed).toEqual([founder.memberId, old.memberId]);
  });

  it('is refused to a client that asks to be someone else', async () => {
    const hid = 'a9'.repeat(16);
    const scope = 'family:a9';
    const founder = await claimDevice(hid, [scope], { memberId: 'a8'.repeat(16), deviceId: 'a7'.repeat(16) });
    const her = await pairDevice(founder.token, 'a6'.repeat(16), 'a5'.repeat(16));
    const { code } = (await (await invite(founder.token, her.memberId)).json()) as { code: string };
    // An app from before this code existed asks for a fresh id of its own.
    expect((await pairAs(founder.token, code, 'a4'.repeat(16), 'a3'.repeat(16))).status).toBe(409);
    expect((await pull(her.token)).status).toBe(200);
  });

  it('is made only by the member or the founder, and only for someone here', async () => {
    const hid = 'b9'.repeat(16);
    const scope = 'family:b9';
    const founder = await claimDevice(hid, [scope], { memberId: 'b8'.repeat(16), deviceId: 'b7'.repeat(16) });
    const one = await pairDevice(founder.token, 'b6'.repeat(16), 'b5'.repeat(16));
    const two = await pairDevice(founder.token, 'b4'.repeat(16), 'b3'.repeat(16));
    expect((await invite(one.token, two.memberId)).status).toBe(403);
    expect((await invite(one.token, founder.memberId)).status).toBe(403);
    expect((await invite(one.token, one.memberId)).status).toBe(200);
    expect((await invite(founder.token, 'b2'.repeat(16))).status).toBe(404);
    expect((await invite(founder.token, 'not an id')).status).toBe(400);
    expect((await removeMember(founder.token, two.memberId, scope)).status).toBe(200);
    expect((await invite(founder.token, two.memberId)).status).toBe(404);
  });
});

describe('revocation', () => {
  it('takes effect on the very next request', async () => {
    // Why there is no KV anywhere in this design: the object is the only authority on a token,
    // so there is no cache to expire and no eventual consistency to wait out.
    const owner = await claimDevice('f'.repeat(32), ['family:f'], {
      memberId: 'f1'.repeat(16),
      deviceId: 'f2'.repeat(16),
    });
    const member = await pairDevice(owner.token, 'f3'.repeat(16), 'f4'.repeat(16));
    expect((await pull(member.token)).status).toBe(200);

    const revoke = await SELF.fetch('https://sync.test/v1/revoke', {
      method: 'POST',
      headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ device: member.deviceId }),
    });
    expect(revoke.status).toBe(200);
    expect((await pull(member.token)).status).toBe(401);
  });

  it('revokes a whole member and spends every outstanding pairing code with them', async () => {
    const owner = await claimDevice('cd'.repeat(16), ['family:cd'], {
      memberId: 'ce'.repeat(16),
      deviceId: 'cf'.repeat(16),
    });
    const member = await pairDevice(owner.token, 'd1'.repeat(16), 'd2'.repeat(16));
    // An invite is sitting on a screen — or in an ex-member's photo roll — when the revocation
    // happens. It must die with them: a code is not attributed to whoever minted it.
    const invite = await SELF.fetch('https://sync.test/v1/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    const { code } = (await invite.json()) as { code: string };

    const revoke = await SELF.fetch('https://sync.test/v1/revoke', {
      method: 'POST',
      headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ member: member.memberId }),
    });
    expect(revoke.status).toBe(200);
    expect((await pull(member.token)).status).toBe(401);

    const paired = await SELF.fetch('https://sync.test/v1/pair', {
      method: 'POST',
      headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    expect(paired.status).toBe(403);
  });

  it('removes a member and their profile in one operation', async () => {
    const hid = 'd3'.repeat(16);
    const scope = 'family:d3';
    const owner = await claimDevice(hid, [scope], {
      memberId: 'd4'.repeat(16),
      deviceId: 'd5'.repeat(16),
    });
    const removed = await pairDevice(owner.token, 'd6'.repeat(16), 'd7'.repeat(16));
    await push(removed.token, [
      record({
        id: `member:${removed.memberId}`,
        scope,
        kind: 'member',
        ownerMemberId: removed.memberId,
      }),
    ]);

    const tombstone = memberTombstone(removed.memberId, scope);
    expect((await push(owner.token, [tombstone])).status).toBe(403);
    expect((await removeMember(owner.token, removed.memberId, scope)).status).toBe(200);
    expect((await pull(removed.token)).status).toBe(401);

    const { json } = await pull(owner.token);
    const row = json.records.find((r) => r.id === `member:${removed.memberId}`);
    expect(row.deleted).toBe(true);
  });

  it.each(['leave', 'remove'])('keeps departed rows out of every page after %s, including for a new member', async (operation) => {
    const scope = 'family:fresh';
    const founder = await claimDevice((operation === 'leave' ? '51' : '52').repeat(16), [scope]);
    const member = await pairDevice(founder.token, '53'.repeat(16), '54'.repeat(16));
    const owned = { scope, ownerMemberId: member.memberId };
    const posted = await push(member.token, [
      record({ ...owned, id: `txn:${member.memberId}:01`, kind: 'transaction' }),
      record({ ...owned, id: `asset:${member.memberId}`, kind: 'asset' }),
      record({ ...owned, id: 'legacy-id' }),
      record({ ...owned, id: 'note:related', kind: 'note' }),
      record({ ...owned, id: 'category:related', kind: 'category' }),
      record({ ...owned, id: 'goal:shared', kind: 'goal' }),
    ]);
    expect(posted.status).toBe(200);
    const result = operation === 'leave'
      ? await leave(member.token, member.memberId, scope)
      : await removeMember(founder.token, member.memberId, scope);
    expect(result.status).toBe(200);
    const next = await pairDevice(founder.token, '55'.repeat(16), '56'.repeat(16));
    for (const token of [founder.token, next.token]) {
      const page = await SELF.fetch('https://sync.test/v1/sync?limit=5', { headers: { authorization: `Bearer ${token}` } });
      expect(await page.json()).toMatchObject({ seq: 5, hasMore: true, records: [] });
      const rest = await pull(token, 5);
      expect(rest.json.records.map((r) => r.id)).toEqual(['goal:shared', `member:${member.memberId}`]);
      expect(rest.json.records[1].deleted).toBe(true);
    }
  });

  it('does not let a member tombstone the founder through sync', async () => {
    const scope = 'family:de';
    const founder = await claimDevice('de'.repeat(16), [scope], {
      memberId: 'df'.repeat(16),
      deviceId: 'e0'.repeat(16),
    });
    const other = await pairDevice(founder.token, 'e2'.repeat(16), 'e3'.repeat(16));
    await push(founder.token, [
      record({ id: `member:${founder.memberId}`, scope, kind: 'member', ownerMemberId: founder.memberId }),
    ]);

    expect((await push(other.token, [memberTombstone(founder.memberId, scope)])).status).toBe(403);
    expect((await removeMember(other.token, founder.memberId, scope)).status).toBe(403);
    expect((await pull(founder.token)).status).toBe(200);
  });

  it('does not extend the tombstone exception to another member\'s transactions', async () => {
    const hid = 'd8'.repeat(16);
    const scope = 'family:d8';
    const ownerMember = 'd9'.repeat(16);
    const owner = await claimDevice(hid, [scope], { memberId: ownerMember, deviceId: 'db'.repeat(16) });
    const other = await pairDevice(owner.token, 'da'.repeat(16), 'dc'.repeat(16));
    const id = `txn:${ownerMember}:736f75726365`;
    await push(owner.token, [record({ id, scope, kind: 'transaction', ownerMemberId: ownerMember })]);

    const buried = await push(other.token, [
      record({ id, scope, kind: 'transaction', ownerMemberId: ownerMember, updatedAt: 2000, deleted: true }),
    ]);
    expect(buried.status).toBe(403);
  });

  it('never lets another member remove the founder, while leaving stays anyone\'s right', async () => {
    const founder = await claimDevice('b1'.repeat(16), ['family:b1'], {
      memberId: 'b2'.repeat(16),
      deviceId: 'b3'.repeat(16),
    });
    const member = await pairDevice(founder.token, 'b4'.repeat(16), 'b5'.repeat(16));

    const revoke = (token: string, body: Record<string, string>) =>
      SELF.fetch('https://sync.test/v1/revoke', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    // Neither the founder's member id nor their device id is a door.
    expect((await revoke(member.token, { member: founder.memberId })).status).toBe(403);
    expect((await revoke(member.token, { device: founder.deviceId })).status).toBe(403);
    expect((await pull(founder.token)).status).toBe(200);

    // Leaving writes the profile tombstone and revokes the caller together.
    expect((await leave(member.token, member.memberId, 'family:b1')).status).toBe(200);
    expect((await pull(member.token)).status).toBe(401);
    const founderView = await pull(founder.token);
    expect(founderView.json.records.find((r) => r.id === `member:${member.memberId}`).deleted).toBe(true);
  });

  it('judges a request by who is still in the household once its body has arrived', async () => {
    // The object takes other requests while one trickles its body in. A member removed in that
    // gap must not land the invite or the profile write they started before it.
    const scope = 'family:a7';
    const founder = await claimDevice('a7'.repeat(16), [scope], { memberId: 'a8'.repeat(16), deviceId: 'a9'.repeat(16) });
    const member = await pairDevice(founder.token, 'aa'.repeat(16), 'ac'.repeat(16));
    const held = (path: string, body: unknown) => {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const writer = writable.getWriter();
      const text = new TextEncoder().encode(JSON.stringify(body));
      const response = SELF.fetch(`https://sync.test${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${member.token}`, 'content-type': 'application/json' },
        body: readable,
      });
      return {
        started: writer.write(text.slice(0, 1)),
        finish: async () => { await writer.write(text.slice(1)); await writer.close(); return response; },
      };
    };
    const invite = held('/v1/invite', {});
    const profile = held('/v1/sync', {
      records: [record({ id: `member:${member.memberId}`, scope, kind: 'member', ownerMemberId: member.memberId, updatedAt: 9000 })],
    });
    await invite.started;
    await profile.started;

    expect((await removeMember(founder.token, member.memberId, scope)).status).toBe(200);
    expect((await invite.finish()).status).toBe(401);
    expect((await profile.finish()).status).toBe(401);
    const row = (await pull(founder.token)).json.records.find((r) => r.id === `member:${member.memberId}`);
    expect(row.deleted).toBe(true);
  });

  it('rejects ambiguous revoke selectors before deleting either target', async () => {
    const founder = await claimDevice('e4'.repeat(16), ['family:e4'], {
      memberId: 'e5'.repeat(16),
      deviceId: 'e6'.repeat(16),
    });
    const member = await pairDevice(founder.token, 'e7'.repeat(16), 'e8'.repeat(16));
    const ambiguous = await SELF.fetch('https://sync.test/v1/revoke', {
      method: 'POST',
      headers: { authorization: `Bearer ${member.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ device: founder.deviceId, member: member.memberId }),
    });
    expect(ambiguous.status).toBe(400);
    expect((await pull(founder.token)).status).toBe(200);
    expect((await pull(member.token)).status).toBe(200);
  });

  it('validates a removal tombstone before revoking the target', async () => {
    const scope = 'family:e9';
    const founder = await claimDevice('e9'.repeat(16), [scope], {
      memberId: 'ea'.repeat(16),
      deviceId: 'eb'.repeat(16),
    });
    const member = await pairDevice(founder.token, 'ec'.repeat(16), 'ed'.repeat(16));
    const malformed = await SELF.fetch('https://sync.test/v1/remove', {
      method: 'POST',
      headers: { authorization: `Bearer ${founder.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        member: member.memberId,
        record: memberTombstone(founder.memberId, scope),
      }),
    });
    expect(malformed.status).toBe(400);
    expect((await pull(member.token)).status).toBe(200);
  });

  it('names the founder on every pull', async () => {
    const founder = await claimDevice('b6'.repeat(16), ['family:b6'], {
      memberId: 'b7'.repeat(16),
      deviceId: 'b8'.repeat(16),
    });
    const member = await pairDevice(founder.token, 'b9'.repeat(16), 'ba'.repeat(16));
    const seen = (await pull(member.token)).json as { primaryMemberId?: string };
    expect(seen.primaryMemberId).toBe(founder.memberId);
  });
});

describe('shared assets', () => {
  it('keeps a member\'s asset record theirs alone, tombstone included', async () => {
    const hid = 'c1'.repeat(16);
    const scope = 'family:c1';
    const owner = await claimDevice(hid, [scope], { memberId: 'bc'.repeat(16), deviceId: 'bd'.repeat(16) });
    const other = await pairDevice(owner.token, 'be'.repeat(16), 'bf'.repeat(16));

    const own = record({ id: `asset:${owner.memberId}`, scope, kind: 'asset', ownerMemberId: owner.memberId });
    expect((await push(owner.token, [own])).status).toBe(200);

    // Nobody else writes it, rewrites it, or buries it.
    expect((await push(other.token, [{ ...own, updatedAt: 2000 }])).status).toBe(403);
    expect((await push(other.token, [{ ...own, updatedAt: 2000, deleted: true }])).status).toBe(403);
    // And the id prefix is reserved: it cannot ride in under another kind.
    expect((await push(other.token, [record({ id: `asset:${owner.memberId}`, scope })])).status).toBe(400);

    // Their own record and their own tombstone are theirs.
    const theirs = record({ id: `asset:${other.memberId}`, scope, kind: 'asset', ownerMemberId: other.memberId });
    expect((await push(other.token, [theirs])).status).toBe(200);
    expect((await push(owner.token, [{ ...own, updatedAt: 3000, deleted: true }])).status).toBe(200);
    const { json } = await pull(other.token);
    expect(json.records.find((r) => r.id === `asset:${owner.memberId}`).deleted).toBe(true);
  });
});

describe('report exclusions', () => {
  it('is one household record either member may replace, and its prefix is fenced', async () => {
    const hid = 'c2'.repeat(16);
    const scope = 'family:c2';
    const owner = await claimDevice(hid, [scope], { memberId: 'ca'.repeat(16), deviceId: 'cb'.repeat(16) });
    const other = await pairDevice(owner.token, 'cc'.repeat(16), 'cd'.repeat(16));

    const shared = record({ id: 'exclusion:report', scope, kind: 'exclusion', ownerMemberId: owner.memberId });
    expect((await push(owner.token, [shared])).status).toBe(200);
    // Not fenced to its first author: which categories the household counts is the household's.
    expect((await push(other.token, [{ ...shared, updatedAt: 2000, body: 'bmV4dA==' }])).status).toBe(200);
    // But the id namespace is reserved — it cannot ride in under another kind…
    expect((await push(other.token, [record({ id: 'exclusion:report', scope })])).status).toBe(400);
    // …and the kind cannot wander out of its namespace.
    expect((await push(other.token, [record({ id: 'stray', scope, kind: 'exclusion' })])).status).toBe(400);
    // There is no such thing as a deleted exclusion record — no client honours one, so a stored
    // tombstone could only pin the row against honest edits. Refused outright.
    expect((await push(other.token, [{ ...shared, updatedAt: 3000, deleted: true }])).status).toBe(400);

    const { json } = await pull(owner.token);
    const kept = json.records.find((r) => r.id === 'exclusion:report');
    expect(kept.body).toBe('bmV4dA==');
    expect(kept.authorMemberId).toBe(other.memberId);
  });
});

describe('token rotation', () => {
  it('replaces the secret and kills the old one immediately', async () => {
    const token = await claim('ab'.repeat(16), ['personal:her']);
    await push(token, [record()]);

    const res = await SELF.fetch('https://sync.test/v1/rotate', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    });
    expect(res.status).toBe(200);
    const { secret } = (await res.json()) as { secret: string };
    const fresh = `${token.split('.')[0]}.${secret}`;

    // Same immediacy argument as revocation: the object is the only authority on the secret.
    expect((await pull(token)).status).toBe(401);
    const rotated = await pull(fresh);
    expect(rotated.status).toBe(200);
    expect(rotated.json.records).toHaveLength(1);
  });
});

describe('abuse resistance', () => {
  it('caps how many record rows a household may hold', async () => {
    const hid = 'e1'.repeat(16);
    const token = await claim(hid, ['personal:her']);
    // 120_000 is the production cap; the test seeds to two under it directly in the object's
    // SQLite, because pushing 120k records through HTTP would test patience rather than the cap.
    const capMinusTwo = 120_000 - 2;
    const stub = env.HOUSEHOLD.getByName(hid);
    await runInDurableObject(stub, async (instance, state) => {
      state.storage.sql.exec(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${capMinusTwo})
         INSERT INTO record (id, scope, seq, updated_at, device, kind, owner_member, author_member, deleted, nonce, body)
         SELECT 'seed-' || i, 'personal:her', i, 1, 'seed', 'legacy', '', '', 0, 'n', 'b' FROM n`,
      );
      // Counted the way a household older than the counters is: once, as the object wakes.
      migrate(instance);
    });

    expect((await push(token, [record({ id: 'fits-1' }), record({ id: 'fits-2' })])).status).toBe(200);
    const refused = await push(token, [record({ id: 'one-too-many' })]);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { code: string }).code).toBe('household_full');
    // Replacing an existing row is not growth, so edits keep working at the cap.
    expect((await push(token, [record({ id: 'fits-1', updatedAt: 2000 })])).status).toBe(200);
  });

  it('counts what a household still holds, not every row it ever buried', async () => {
    const hid = '3b'.repeat(16);
    const token = await claim(hid, ['personal:her']);
    // A lifetime of deletes, one short of the backstop on every row ever stored: none of it
    // counts against the cap on live rows, so the household keeps filing new ones.
    const storedMinusOne = 4 * 120_000 - 1;
    await runInDurableObject(env.HOUSEHOLD.getByName(hid), async (instance, state) => {
      state.storage.sql.exec(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${storedMinusOne})
         INSERT INTO record (id, scope, seq, updated_at, device, kind, owner_member, author_member, deleted, nonce, body)
         SELECT 'gone-' || i, 'personal:her', i, 1, 'seed', 'legacy', '', '', 1, 'n', 'b' FROM n`,
      );
      migrate(instance);
    });
    expect((await push(token, [record({ id: 'new-1' })])).status).toBe(200);
    // The backstop still holds: burying is not a way around the bound.
    const refused = await push(token, [record({ id: 'new-2' })]);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { code: string }).code).toBe('household_full');
  });

  it('caps a household at sixteen devices', async () => {
    const owner = await claimDevice('b2'.repeat(16), ['family:b2'], {
      memberId: 'b3'.repeat(16),
      deviceId: 'b4'.repeat(16),
    });
    for (let i = 0; i < 15; i++) {
      await pairDevice(
        owner.token,
        (0xa0 + i).toString(16).repeat(16),
        (0xc0 + i).toString(16).repeat(16),
      );
    }
    const invite = await SELF.fetch('https://sync.test/v1/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    const { code } = (await invite.json()) as { code: string };
    const refused = await SELF.fetch('https://sync.test/v1/pair', {
      method: 'POST',
      headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { code: string }).code).toBe('too_many_devices');
  });

  it('keeps only the newest sixteen invite codes open', async () => {
    const owner = await claim('2f'.repeat(16), ['family:2f']);
    const codes: string[] = [];
    for (let i = 0; i < 17; i++) {
      const invite = await SELF.fetch('https://sync.test/v1/invite', {
        method: 'POST', headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' }, body: '{}',
      });
      codes.push(((await invite.json()) as { code: string }).code);
    }
    const stored = await runInDurableObject(env.HOUSEHOLD.getByName('2f'.repeat(16)), async (_instance, state) =>
      [...state.storage.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM pairing')][0].n);
    expect(stored).toBe(16);
    const pairWith = (code: string) => SELF.fetch('https://sync.test/v1/pair', {
      method: 'POST', headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' }, body: JSON.stringify({ code }),
    });
    expect((await pairWith(codes[0])).status).toBe(403);
    expect((await pairWith(codes[16])).status).toBe(200);
  });

  it('clamps a far-future stamp and returns the value it stored', async () => {
    // Without the bound, one device with a wrong clock — or a griefer — pins a record for
    // ever: nothing honest could ever outbid a stamp from the year 3000.
    const token = await claim('b5'.repeat(16), ['personal:her']);
    const farFuture = Date.now() + 365 * 24 * 60 * 60 * 1000;
    const res = await push(token, [record({ updatedAt: farFuture })]);
    expect(res.status).toBe(200);
    const ack = (await res.json()) as { clamped: Array<{ id: string; updatedAt: number }> };
    expect(ack.clamped).toHaveLength(1);
    expect(ack.clamped[0].id).toBe('r1');
    expect(ack.clamped[0].updatedAt).toBeGreaterThan(Date.now());
    expect(ack.clamped[0].updatedAt).toBeLessThanOrEqual(Date.now() + 24 * 60 * 60 * 1000 + 5_000);

    const { json } = await pull(token);
    expect(json.records[0].updatedAt).toBe(ack.clamped[0].updatedAt);

    // An honest stamp from within the skew window is left alone.
    const near = await push(token, [record({ id: 'r2', updatedAt: Date.now() + 60_000 })]);
    expect(((await near.json()) as { clamped: unknown[] }).clamped).toHaveLength(0);
  });

  it('rate limits household creation per IP, as friction', async () => {
    const claimAs = (ip: string, hid: string) =>
      SELF.fetch(`https://sync.test/v1/claim?hid=${hid}`, {
        method: 'POST',
        headers: { 'cf-connecting-ip': ip, 'content-type': 'application/json' },
        body: JSON.stringify({ scopes: ['personal:her'] }),
      });
    await clearOfMinuteEdge();
    for (let i = 0; i < 5; i++) {
      expect((await claimAs('198.51.100.7', `f${i}`.repeat(16))).status).toBe(200);
    }
    const throttled = await claimAs('198.51.100.7', 'f6'.repeat(16));
    expect(throttled.status).toBe(429);
    expect(((await throttled.json()) as { code: string }).code).toBe('rate_limited');
    // Another address is another bucket; the neighbour is not paying for the flood.
    expect((await claimAs('198.51.100.8', 'f7'.repeat(16))).status).toBe(200);
    expect(throttled.headers.get('retry-after')).toBe('60');
  }, 20_000);

  it('limits membership calls per household and address, so pair-and-remove cycles get nowhere', async () => {
    const owner = await claim('71'.repeat(16), ['family:71']);
    const neighbour = await claim('72'.repeat(16), ['family:72']);
    const inviteFrom = (token: string, ip: string) => SELF.fetch('https://sync.test/v1/invite', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'cf-connecting-ip': ip },
      body: '{}',
    });
    await clearOfMinuteEdge();
    for (let i = 0; i < 30; i++) expect((await inviteFrom(owner, '203.0.113.9')).status).toBe(200);
    const throttled = await inviteFrom(owner, '203.0.113.9');
    expect(throttled.status).toBe(429);
    expect(await throttled.json()).toEqual({ code: 'rate_limited' });
    // Nobody else pays for it: not this household from another address — an ex-member flooding
    // from elsewhere cannot lock the rest out — and not another household behind the same one.
    expect((await inviteFrom(owner, '203.0.113.10')).status).toBe(200);
    expect((await inviteFrom(neighbour, '203.0.113.9')).status).toBe(200);
    // Syncing is not membership: it stays open while invites are refused.
    const pulled = await SELF.fetch('https://sync.test/v1/sync', {
      headers: { authorization: `Bearer ${owner}`, 'cf-connecting-ip': '203.0.113.9' },
    });
    expect(pulled.status).toBe(200);
  }, 20_000);

  it('refuses a POST not labelled JSON, so no other site can make households from its visitors', async () => {
    // A browser sends a cross-site POST unasked only as a form or plain text — and a string body
    // with no type at all goes as text/plain.
    const hid = '49'.repeat(16);
    for (const type of [null, 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      const res = await SELF.fetch(`https://sync.test/v1/claim?hid=${hid}`, {
        method: 'POST',
        headers: type ? { 'content-type': type } : {},
        body: JSON.stringify({ scopes: ['personal:her'] }),
      });
      expect(res.status).toBe(415);
      expect(await res.json()).toEqual({ code: 'unsupported_media_type' });
    }
    const tables = await runInDurableObject(env.HOUSEHOLD.getByName(hid), async (_instance, state) =>
      [...state.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'device'")].length);
    expect(tables).toBe(0);

    const token = await claim(hid, ['personal:her']);
    const typeless = await SELF.fetch('https://sync.test/v1/sync', {
      method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ records: [record()] }),
    });
    expect(typeless.status).toBe(415);
    expect((await pull(token)).json.records).toEqual([]);
    // The type's parameters and case are the sender's business.
    const labelled = await SELF.fetch('https://sync.test/v1/sync', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'Application/JSON; charset=utf-8' },
      body: JSON.stringify({ records: [record()] }),
    });
    expect(labelled.status).toBe(200);
  });

  it('answers a body that is not a JSON object with a 400, never a 500', async () => {
    const hid = '48'.repeat(16);
    for (const body of ['{', 'null', '[]', '"x"', '7']) {
      const claimed = await SELF.fetch(`https://sync.test/v1/claim?hid=${hid}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body,
      });
      expect(claimed.status).toBe(400);
    }
    const token = await claim(hid, ['personal:her']);
    for (const body of ['{', 'null', '[]', '"x"', '7']) {
      for (const path of ['/v1/sync', '/v1/invite', '/v1/pair', '/v1/identity', '/v1/remove', '/v1/leave', '/v1/revoke', '/v1/rotate']) {
        const res = await SELF.fetch(`https://sync.test${path}`, {
          method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body,
        });
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ code: 'invalid_request' });
      }
    }
    expect((await pull(token)).status).toBe(200);
  });

  it('removes only someone who was here, and takes the retry of a removal whose answer was lost', async () => {
    const hid = '70'.repeat(16);
    const scope = 'family:70';
    const founder = await claimDevice(hid, [scope], { memberId: '45'.repeat(16), deviceId: '46'.repeat(16) });
    const member = await pairDevice(founder.token, '47'.repeat(16), '4a'.repeat(16));
    const invite = await SELF.fetch('https://sync.test/v1/invite', {
      method: 'POST', headers: { authorization: `Bearer ${founder.token}`, 'content-type': 'application/json' }, body: '{}',
    });
    const { code } = (await invite.json()) as { code: string };
    const before = await counts(hid).catch(() => null);

    // Nobody by that id ever joined: nothing is written, and the invite on the screen still works.
    const ghost = await removeMember(founder.token, '4b'.repeat(16), scope);
    expect(ghost.status).toBe(404);
    expect(await ghost.json()).toEqual({ code: 'unknown_member' });
    expect((await pull(founder.token)).json.records).toEqual([]);
    expect(await counts(hid).catch(() => null)).toEqual(before);
    const paired = await SELF.fetch('https://sync.test/v1/pair', {
      method: 'POST',
      headers: { authorization: `Bearer ${founder.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ code, memberId: '4c'.repeat(16), deviceId: '4d'.repeat(16) }),
    });
    expect(paired.status).toBe(200);

    expect((await removeMember(founder.token, member.memberId, scope)).status).toBe(200);
    // The phone buries the member only on a yes, so asking again must still get one.
    expect((await removeMember(founder.token, member.memberId, scope)).status).toBe(200);
  });

  it('keeps a legacy row its author\'s, while one older than authorship stays open', async () => {
    const hid = '4e'.repeat(16);
    const scope = 'family:4e';
    const founder = await claimDevice(hid, [scope], { memberId: '4f'.repeat(16), deviceId: '50'.repeat(16) });
    const other = await pairDevice(founder.token, '5c'.repeat(16), '5d'.repeat(16));
    // No kind on the wire is how an old APK writes: a legacy row, naming no owner.
    const mine = record({ id: 'legacy-1', scope });
    expect((await push(founder.token, [mine])).status).toBe(200);

    for (const theirs of [{ ...mine, updatedAt: 2000 }, { ...mine, updatedAt: 2000, deleted: true }]) {
      const refused = await push(other.token, [theirs]);
      expect(refused.status).toBe(403);
      expect(await refused.json()).toEqual({ code: 'forbidden_owner' });
    }
    expect((await push(founder.token, [{ ...mine, updatedAt: 3000, body: 'bWluZQ==' }])).status).toBe(200);
    expect((await pull(other.token)).json.records[0]).toMatchObject({ body: 'bWluZQ==', authorMemberId: founder.memberId });

    await runInDurableObject(env.HOUSEHOLD.getByName(hid), async (_instance, state) => {
      state.storage.sql.exec("UPDATE record SET author_member = '' WHERE id = 'legacy-1'");
    });
    expect((await push(other.token, [{ ...mine, updatedAt: 4000 }])).status).toBe(200);
  });

  it('keeps its counts in step with its rows, so a push never has to count them', async () => {
    const hid = '5e'.repeat(16);
    const scope = 'family:5e';
    const founder = await claimDevice(hid, [scope], { memberId: '5f'.repeat(16), deviceId: '60'.repeat(16) });
    const member = await pairDevice(founder.token, '68'.repeat(16), '69'.repeat(16));
    await push(founder.token, [record({ id: 'r1', scope, body: 'a'.repeat(100) }), record({ id: 'r2', scope, body: 'b'.repeat(50) })]);
    // A body that shrinks, a burial, a stale write the stamp turns away, and a batch that fails
    // half way — the rows before the failure stand, and so must their count.
    await push(founder.token, [record({ id: 'r1', scope, updatedAt: 2000, body: 'c'.repeat(10) })]);
    await push(founder.token, [record({ id: 'r2', scope, updatedAt: 2000, deleted: true, body: '' })]);
    await push(founder.token, [record({ id: 'r1', scope, updatedAt: 1500, body: 'd'.repeat(900) })]);
    expect((await push(founder.token, [record({ id: 'r3', scope, body: 'دو' }), record({ id: 'r4', scope: 'personal:x' })])).status).toBe(403);
    await push(member.token, [record({ id: `member:${member.memberId}`, scope, kind: 'member', ownerMemberId: member.memberId })]);
    expect((await removeMember(founder.token, member.memberId, scope)).status).toBe(200);

    const { kept, counted } = await counts(hid);
    expect(counted).toEqual({ live: 2, stored: 4, bytes: 10 + 0 + 4 + 'Y2lwaGVydGV4dA=='.length });
    expect(kept).toEqual(counted);

    // A household older than the counters is counted once as it wakes, and lands on the same.
    await runInDurableObject(env.HOUSEHOLD.getByName(hid), async (instance, state) => {
      state.storage.sql.exec("DELETE FROM meta WHERE k = 'counts'");
      migrate(instance);
    });
    expect((await counts(hid)).kept).toEqual(counted);
  });

  it('caps a household by the bytes it stores, and a body that shrinks gives them back', async () => {
    const hid = '6b'.repeat(16);
    const token = await claim(hid, ['personal:her']);
    expect((await push(token, [record({ id: 'big', body: 'a'.repeat(1000) })])).status).toBe(200);
    // Pushing 256 MiB would test patience rather than the cap; the counter is what the cap reads.
    await runInDurableObject(env.HOUSEHOLD.getByName(hid), async (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE meta SET v = ? WHERE k = 'counts'",
        JSON.stringify({ live: 1, stored: 1, bytes: 256 * 1024 * 1024 - 100 }),
      );
    });
    const refused = await push(token, [record({ id: 'more', body: 'b'.repeat(200) })]);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ code: 'household_full' });
    // Growing a row that is already there is growth all the same.
    expect((await push(token, [record({ id: 'big', updatedAt: 2000, body: 'a'.repeat(1200) })])).status).toBe(409);
    expect((await push(token, [record({ id: 'big', updatedAt: 3000, body: 'a'.repeat(500) })])).status).toBe(200);
    expect((await push(token, [record({ id: 'more', body: 'b'.repeat(200) })])).status).toBe(200);
  });

  it('keeps no record of when a phone was last online', async () => {
    const device = await claimDevice('6c'.repeat(16), ['personal:her']);
    const stub = env.HOUSEHOLD.getByName('6c'.repeat(16));
    const lastSeen = () => runInDurableObject(stub, async (_instance, state) =>
      [...state.storage.sql.exec<{ last_seen: number }>('SELECT last_seen FROM device')].map((row) => row.last_seen));
    // What an older Worker left behind goes as the object wakes…
    await runInDurableObject(stub, async (instance, state) => {
      state.storage.sql.exec('UPDATE device SET added_at = 1, last_seen = 2');
      migrate(instance);
    });
    expect(await lastSeen()).toEqual([1]);
    // …and nothing writes it again.
    await pull(device.token);
    await push(device.token, [record()]);
    const headers = { authorization: `Bearer ${device.token}`, 'content-type': 'application/json' };
    await SELF.fetch('https://sync.test/v1/identity', {
      method: 'POST', headers, body: JSON.stringify({ memberId: device.memberId, deviceId: device.deviceId }),
    });
    expect((await SELF.fetch('https://sync.test/v1/rotate', { method: 'POST', headers, body: '{}' })).status).toBe(200);
    expect(await lastSeen()).toEqual([1]);
  });
});

describe('listing devices', () => {
  it('names every phone that holds a token, by member and the moment it joined', async () => {
    const hid = '73'.repeat(16);
    const founder = await claimDevice(hid, ['family:73'], { memberId: '74'.repeat(16), deviceId: '75'.repeat(16) });
    // A phone that paired and never published a profile: in nobody's member list, yet holding a key.
    const silent = await pairDevice(founder.token, '76'.repeat(16), '77'.repeat(16));
    const listed = await SELF.fetch('https://sync.test/v1/devices', { headers: { authorization: `Bearer ${silent.token}` } });
    expect(listed.status).toBe(200);
    const { devices } = (await listed.json()) as { devices: { memberId: string; addedAt: number }[] };
    expect(devices.map((d) => d.memberId)).toEqual([founder.memberId, silent.memberId]);
    for (const device of devices) expect(Number.isSafeInteger(device.addedAt)).toBe(true);
    // The device id stays the server's: removal goes by member.
    expect(Object.keys(devices[0]).sort()).toEqual(['addedAt', 'memberId']);

    expect((await removeMember(founder.token, silent.memberId, 'family:73')).status).toBe(200);
    const after = await SELF.fetch('https://sync.test/v1/devices', { headers: { authorization: `Bearer ${founder.token}` } });
    expect(((await after.json()) as { devices: { memberId: string }[] }).devices.map((d) => d.memberId)).toEqual([founder.memberId]);
    expect((await SELF.fetch('https://sync.test/v1/devices', { headers: { authorization: `Bearer ${silent.token}` } })).status).toBe(401);
  });
});

describe('the PWA it serves', () => {
  it('sends the page\'s own policy with every file the asset layer serves', async () => {
    // In production a file that exists never reaches this Worker: the asset layer answers it, and
    // its headers come from pwa/public/_headers. The ASSETS binding is that same layer.
    const html = await (await env.ASSETS.fetch('https://sync.test/')).text();
    const meta = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)![1];
    const script = /src="(\/assets\/[^"]+\.js)"/.exec(html)![1];
    const policy = `${meta}; frame-ancestors 'none'`;
    expect(policy).toContain("base-uri 'none'; form-action 'self'");
    const served = [
      ...await Promise.all(['/', '/sw.js', script].map((path) => env.ASSETS.fetch(`https://sync.test${path}`))),
      // A page load at a path that is no file, from a browser too old to say it is one, does
      // reach this Worker — and leaves with the same headers.
      await SELF.fetch('https://sync.test/join'),
    ];
    for (const res of served) {
      expect(res.headers.get('content-security-policy')).toBe(policy);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
      await res.arrayBuffer();
    }
    // _headers is read, never served, so it is not a file the service worker could install.
    const worker = await (await env.ASSETS.fetch('https://sync.test/sw.js')).text();
    expect(worker).toContain('const PRECACHE = [');
    expect(worker).not.toContain('"/_headers"');
  });

  it('answers a build file that is not there with a 404, never the page', async () => {
    // A service worker installing across a deploy asks for the other build's bundle; index.html
    // with a 200 would be cached as its script and break every launch until the next release.
    const missing = await SELF.fetch('https://sync.test/assets/index-gone.js');
    expect(missing.status).toBe(404);
    await missing.arrayBuffer();
    const html = await (await SELF.fetch('https://sync.test/')).text();
    const script = /src="(\/assets\/[^"]+\.js)"/.exec(html)![1];
    const present = await SELF.fetch(`https://sync.test${script}`);
    expect(present.status).toBe(200);
    expect(present.headers.get('content-type')).toContain('javascript');
    await present.arrayBuffer();
  });
});

describe('bounded resumable pulls', () => {
  it('rejects invalid page limits and caps oversized integer limits', async () => {
    const token = await claim('e101'.repeat(8), ['personal:her']);
    for (const limit of ['-1', '0', '1.5', 'NaN', 'Infinity', '']) {
      const response = await SELF.fetch(`https://sync.test/v1/sync?limit=${limit}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ code: 'invalid_limit' });
    }
    const response = await SELF.fetch('https://sync.test/v1/sync?limit=2000', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
  });

  it('reports remaining pages even when the current page has no visible rows', async () => {
    const owner = await claim('e102'.repeat(8), ['personal:her', 'family:home']);
    await push(owner, [record({ id: 'private' }), record({ id: 'shared', scope: 'family:home' })]);
    const invitation = await SELF.fetch('https://sync.test/v1/invite', {
      method: 'POST', headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
      body: JSON.stringify({ scopes: ['family:home'] }),
    });
    const { code } = await invitation.json() as { code: string };
    const pairing = await SELF.fetch('https://sync.test/v1/pair', {
      method: 'POST', headers: { authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const { secret } = await pairing.json() as { secret: string };
    const token = `${owner.split('.')[0]}.${secret}`;
    const first = await SELF.fetch('https://sync.test/v1/sync?limit=1', {
      headers: { authorization: `Bearer ${token}` },
    });
    const page = await first.json() as { seq: number; hasMore: boolean; records: unknown[] };
    expect(page).toMatchObject({ seq: 1, hasMore: true, records: [] });
    const next = await SELF.fetch(`https://sync.test/v1/sync?since=${page.seq}&limit=1`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(await next.json()).toMatchObject({ seq: 2, hasMore: false, records: [{ id: 'shared' }] });
  });

  it('stays below the Android response budget and resumes without skipping large rows', async () => {
    const token = await claim('e103'.repeat(8), ['personal:her']);
    expect((await push(token, Array.from({ length: 20 }, (_, i) => record({
      id: `large-${i}`, body: 'a'.repeat(64 * 1024),
    })))).status).toBe(200);
    const first = await SELF.fetch('https://sync.test/v1/sync?limit=1000', {
      headers: { authorization: `Bearer ${token}` },
    });
    const text = await first.text();
    expect(new TextEncoder().encode(text).length).toBeLessThan(1024 * 1024);
    const page = JSON.parse(text) as { seq: number; hasMore: boolean; records: { id: string }[] };
    expect(page.hasMore).toBe(true);
    const second = await SELF.fetch(`https://sync.test/v1/sync?since=${page.seq}&limit=1000`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const remainder = await second.json() as { hasMore: boolean; records: { id: string }[] };
    expect(remainder.hasMore).toBe(false);
    expect(new Set([...page.records, ...remainder.records].map(r => r.id)).size).toBe(20);
  });
});

describe('shared conflict ordering', () => {
  it('uses member ordering even when device ordering is reversed, regardless of arrival order', async () => {
    const first = await claimDevice('e104'.repeat(8), ['family:home'], {
      memberId: '1'.repeat(32), deviceId: 'f'.repeat(32),
    });
    const second = await pairDevice(first.token, 'f'.repeat(32), '1'.repeat(32));
    for (const kind of ['category', 'note', 'goal', 'exclusion']) {
      for (const reversed of [false, true]) {
        const id = `${kind}:${reversed}`;
        const low = record({ id, scope: 'family:home', kind, body: 'low-member' });
        const high = record({ id, scope: 'family:home', kind, body: 'high-member' });
        const writes = reversed
          ? [[second.token, high], [first.token, low]] as const
          : [[first.token, low], [second.token, high]] as const;
        for (const [token, row] of writes) expect((await push(token, [row])).status).toBe(200);
      }
    }
    const result = await pull(first.token);
    expect(result.json.records).toHaveLength(8);
    for (const row of result.json.records) {
      expect(row.body).toBe('high-member');
      expect(row.authorMemberId).toBe(second.memberId);
    }
  });
});

describe('recoverable token rotation', () => {
  it('allows only one replacement when the old credential rotates concurrently', async () => {
    const token = await claim('e107'.repeat(8), ['personal:her']);
    const secrets = ['a'.repeat(64), 'b'.repeat(64)];
    const results = await Promise.all(secrets.map(secret => SELF.fetch('https://sync.test/v1/rotate', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ secret }),
    })));
    expect(results.map(response => response.status).sort()).toEqual([200, 401]);
    const accepted = results.findIndex(response => response.status === 200);
    const replacement = `${token.split('.')[0]}.${secrets[accepted]}`;
    expect((await pull(replacement)).status).toBe(200);
    expect((await pull(token)).status).toBe(401);
  });

  it('retries the persisted replacement after a lost response without retaining old-token access', async () => {
    const device = await claimDevice('e105'.repeat(8), ['personal:her']);
    const token = device.token;
    const secret = 'd'.repeat(64);
    const rotate = (auth: string) => SELF.fetch('https://sync.test/v1/rotate', {
      method: 'POST', headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' }, body: JSON.stringify({ secret }),
    });
    expect((await rotate(token)).status).toBe(200);
    expect((await rotate(token)).status).toBe(401);
    const replacement = `${token.split('.')[0]}.${secret}`;
    expect((await rotate(replacement)).status).toBe(200);
    expect((await rotate(replacement)).status).toBe(200);
    expect((await pull(token)).status).toBe(401);
    expect((await pull(replacement)).status).toBe(200);
    const revoked = await SELF.fetch('https://sync.test/v1/revoke', {
      method: 'POST', headers: { authorization: `Bearer ${replacement}`, 'content-type': 'application/json' },
      body: JSON.stringify({ member: device.memberId }),
    });
    expect(revoked.status).toBe(200);
    expect((await rotate(token)).status).toBe(401);
    expect((await rotate(replacement)).status).toBe(401);
  });

  it('rejects malformed replacements without invalidating the working credential', async () => {
    const token = await claim('e106'.repeat(8), ['personal:her']);
    for (const secret of ['', 'short', 42, 'g'.repeat(64)]) {
      const response = await SELF.fetch('https://sync.test/v1/rotate', {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ secret }),
      });
      expect(response.status).toBe(400);
    }
    expect((await pull(token)).status).toBe(200);
  });
});
