import { SELF } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The page may only talk to its own origin, so the rates Worker's wallet lookup and coin icons are
 * reached through this one. What must hold: the request arrives upstream as sent, the answer comes
 * back as given, and an oversized body never costs a subrequest.
 */

afterEach(() => { vi.restoreAllMocks(); });

describe('rates proxies', () => {
  it('forwards a wallet lookup and passes the status and JSON through, never cached', async () => {
    // Built inside the call: a body made in the test's context cannot be read in the Worker's.
    const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response('{"code":"rate_limited"}', {
        status: 429,
        headers: { 'content-type': 'application/json; charset=utf-8', 'retry-after': '12', 'cache-control': 'max-age=60' },
      }));
    const body = JSON.stringify({ network: 'tron', address: 'T'.repeat(34), contract: '' });
    const res = await SELF.fetch('https://sync.test/wallet-balance', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body,
    });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ code: 'rate_limited' });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('retry-after')).toBe('12');
    const [url, init] = upstream.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://rates.muchtoman.com/wallet-balance');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(body);
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
  });

  it('passes the day\'s count on to /rates and no other request header', async () => {
    const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}'));
    await SELF.fetch('https://sync.test/rates', { headers: { 'x-muchtoman-daily': '1.2.5 pwa', cookie: 'a=b' } });
    const [url, init] = upstream.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://rates.muchtoman.com/rates');
    expect([...new Headers(init.headers)]).toEqual([['x-muchtoman-daily', '1.2.5 pwa']]);
  });

  it('passes /usd-history through to the rates Worker', async () => {
    const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response('{"days":{"20738":262970}}', { headers: { 'cache-control': 'public, max-age=21600' } }));
    const res = await SELF.fetch('https://sync.test/usd-history');
    expect(await res.json()).toEqual({ days: { 20738: 262970 } });
    expect(res.headers.get('cache-control')).toBe('public, max-age=21600');
    expect(upstream.mock.calls[0][0]).toBe('https://rates.muchtoman.com/usd-history');
  });

  it('passes /cars and its paths through to the rates Worker, encoded as sent, GET only', async () => {
    const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response('{"code":"unknown"}', { status: 404, headers: { 'cache-control': 'public, max-age=43200' } }));
    const res = await SELF.fetch('https://sync.test/cars/max%20motor/x1');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ code: 'unknown' });
    expect(res.headers.get('cache-control')).toBe('public, max-age=43200');
    expect(upstream.mock.calls[0][0]).toBe('https://rates.muchtoman.com/cars/max%20motor/x1');
    await SELF.fetch('https://sync.test/cars');
    expect(upstream.mock.calls[1][0]).toBe('https://rates.muchtoman.com/cars');
    expect((await SELF.fetch('https://sync.test/cars/irankhodro', { method: 'POST' })).status).toBe(405);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('carries a /rates revalidation through both ways, so the browser can get a 304', async () => {
    const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(null, { status: 304, headers: { etag: '"abc"', 'cache-control': 'public, max-age=600' } }));
    const res = await SELF.fetch('https://sync.test/rates', { headers: { 'if-none-match': '"abc"' } });
    expect(res.status).toBe(304);
    expect(res.headers.get('etag')).toBe('"abc"');
    const [, init] = upstream.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('if-none-match')).toBe('"abc"');
  });

  it('refuses an oversized wallet body before asking upstream', async () => {
    const upstream = vi.spyOn(globalThis, 'fetch');
    const res = await SELF.fetch('https://sync.test/wallet-balance', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(5000),
    });
    expect(res.status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
    expect((await SELF.fetch('https://sync.test/wallet-balance')).status).toBe(405);
  });

  it('refuses a POST not labelled JSON before asking upstream, and passes the label on as sent', async () => {
    // A browser sends a cross-site POST unasked only as a form or plain text; defaulting a missing
    // type to JSON here is what once let one through to the rates Worker's JSON-only routes.
    const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    for (const path of ['/wallet-balance', '/feedback']) {
      for (const type of [null, 'text/plain', 'application/x-www-form-urlencoded']) {
        const res = await SELF.fetch(`https://sync.test${path}`, {
          method: 'POST', headers: type ? { 'content-type': type } : {}, body: '{}',
        });
        expect(res.status).toBe(415);
        expect(await res.json()).toEqual({ code: 'unsupported_media_type' });
      }
    }
    expect(upstream).not.toHaveBeenCalled();
    await SELF.fetch('https://sync.test/feedback', {
      method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: '{}',
    });
    const [, init] = upstream.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('content-type')).toBe('application/json; charset=utf-8');
  });

  it('answers 502 when the rates Worker cannot be reached', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('down'));
    const res = await SELF.fetch('https://sync.test/wallet-balance', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ code: 'unavailable' });
  });

  it('carries the feedback form on to the rates Worker, capped at its size', async () => {
    const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    const body = JSON.stringify({ message: 'سلام', contact: '', version: 'pwa' });
    const res = await SELF.fetch('https://sync.test/feedback', {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7' }, body,
    });
    expect(res.status).toBe(204);
    const [url, init] = upstream.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://rates.muchtoman.com/feedback');
    expect(init.body).toBe(body);
    // The browser's address, so the rates Worker's throttle counts her and not every PWA at once.
    expect(new Headers(init.headers).get('x-real-ip')).toBe('203.0.113.7');
    const big = await SELF.fetch('https://sync.test/feedback', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(9000),
    });
    expect(big.status).toBe(413);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('forwards a coin icon query and passes the bytes and cache headers through', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(png, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } }));
    const res = await SELF.fetch('https://sync.test/coin-icon?path=%2Fcoins%2Fimages%2F1%2Flarge%2Fbitcoin.png');
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
    // Opened on its own, an icon from a third party runs nothing on this origin.
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(upstream.mock.calls[0][0]).toBe('https://rates.muchtoman.com/coin-icon?path=%2Fcoins%2Fimages%2F1%2Flarge%2Fbitcoin.png');
    expect((await SELF.fetch('https://sync.test/coin-icon', { method: 'POST' })).status).toBe(405);
  });
});
