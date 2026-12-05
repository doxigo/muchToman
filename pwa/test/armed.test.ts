import { describe, expect, it } from 'vitest';
import { ARMED_MS, armedConfirms } from '../src/armed';

// ArmedTest.kt holds the app to the same cases.
describe('the two-tap', () => {
  it('only arms on the first tap', () => {
    expect(armedConfirms(null, 1_000)).toBe(false);
  });
  it('confirms on a second tap inside the window', () => {
    expect(armedConfirms(1_000, 1_000)).toBe(true);
    expect(armedConfirms(1_000, 1_000 + ARMED_MS - 1)).toBe(true);
  });
  it('arms again, and deletes nothing, once the window has passed', () => {
    expect(armedConfirms(1_000, 1_000 + ARMED_MS)).toBe(false);
    expect(armedConfirms(1_000, 1_000 + 10 * ARMED_MS)).toBe(false);
  });
  it('does not confirm when the clock has gone backwards', () => {
    expect(armedConfirms(1_000, 999)).toBe(false);
  });
});
