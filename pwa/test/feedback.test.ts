import { describe, expect, it } from 'vitest';
import { deviceOf, feedbackFailureFa } from '../src/settings';

describe('feedbackFailureFa', () => {
  it('says whose side a failed send was on, and that her text stayed', () => {
    expect(feedbackFailureFa(null)).toContain('اینترنت رو نگاه کن');
    expect(feedbackFailureFa(429)).toMatch(/^پشت هم زیاد فرستادی/);
    expect(feedbackFailureFa(502)).toContain('مشکل از اینترنتت نیست');
    for (const status of [null, 429, 503]) expect(feedbackFailureFa(status)).toMatch(/متنت سر جاشه\.$/);
  });
});

describe('deviceOf', () => {
  it('names the phone the way the feedback mail shows it', () => {
    // iOS 26 Safari: the OS field says 18_6, Safari's version says 26.
    expect(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'))
      .toBe('iPhone · iOS 26.1');
    // A Home Screen web app may carry no Safari version: the OS field is all there is.
    expect(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'))
      .toBe('iPhone · iOS 17.4');
    expect(deviceOf('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'))
      .toBe('Android');
    expect(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15'))
      .toBe('Macintosh');
    expect(deviceOf('')).toBe('unknown');
  });
});
