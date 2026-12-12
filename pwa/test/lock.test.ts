import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { fromBase64Url } from '../src/crypto';

const create = vi.fn();
const get = vi.fn();
let lock: typeof import('../src/lock');
let state: typeof import('../src/state');

beforeEach(async () => {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  create.mockReset().mockResolvedValue({ rawId: new Uint8Array([1, 2, 3]).buffer });
  get.mockReset();
  vi.stubGlobal('location', { hostname: 'example.test' });
  vi.stubGlobal('navigator', { credentials: { create, get } });
  vi.stubGlobal('PublicKeyCredential', { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
  state = await import('../src/state');
  lock = await import('../src/lock');
});
afterEach(() => vi.unstubAllGlobals());

const handle = (call: number): Uint8Array => new Uint8Array(create.mock.calls[call][0].publicKey.user.id);

describe('the lock', () => {
  it('every enrolment of one browser uses the same handle', async () => {
    await lock.enableLock();
    lock.disableLock();
    await lock.enableLock();
    expect(handle(0)).toHaveLength(16);
    expect(handle(1)).toEqual(handle(0));
    expect(handle(0)).toEqual(fromBase64Url(state.pref('lockUser')));
  });

  it('the handle never rides a backup', async () => {
    await lock.enableLock();
    const { prefs } = await (await import('../src/backup')).browserPayload();
    for (const key of ['lockUser', 'lockCredential', 'lockEnabled']) expect(prefs).not.toHaveProperty(key);
  });

  it('does not trust a different credential arriving from another tab', async () => {
    await lock.enableLock();
    expect(lock.lockActive()).toBe(false);
    state.setPref('lockCredential', 'BAUG');
    expect(lock.lockActive()).toBe(true);
    get.mockResolvedValue({});
    await lock.unlock();
    expect(lock.lockActive()).toBe(false);
    state.setPref('lockCredential', '');
    expect(lock.lockActive()).toBe(true);
    state.setPref('lockEnabled', false);
    expect(lock.lockActive()).toBe(false);
  });

  it('keeps the lock and refuses recovery exports during an authenticator outage', async () => {
    await lock.enableLock();
    vi.stubGlobal('PublicKeyCredential', { isUserVerifyingPlatformAuthenticatorAvailable: async () => false });
    get.mockRejectedValue(new DOMException('unavailable', 'NotAllowedError'));
    await lock.unlock(true);
    expect(state.pref('lockEnabled')).toBe(true);
    expect(await lock.verifyForRecovery()).toBe(false);
    get.mockResolvedValue({});
    expect(await lock.verifyForRecovery()).toBe(true);
    state.setPref('lockCredential', '');
    expect(await lock.verifyForRecovery()).toBe(false);
  });

  it('a single refused tap asks for the same passkey again', async () => {
    await lock.enableLock();
    get.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    create.mockClear();
    await lock.unlock(true);
    await lock.unlock(true);
    expect(get).toHaveBeenCalledTimes(2);
    expect(create).not.toHaveBeenCalled();
    await lock.unlock(true);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
