/**
 * The two-tap's clock (Armed.kt). The first tap on anything that cannot be taken back only arms it;
 * the second confirms, but only while the first is still fresh. Left alone, an armed delete stands
 * down by itself, so a first tap she forgot — or a phone picked up again later — is never one tap
 * from losing something.
 */
export const ARMED_MS = 8_000;

/** Whether a tap at `now` confirms: armed, and still inside its window. Otherwise the tap arms. */
export function armedConfirms(armedAt: number | null, now: number): boolean {
  return armedAt != null && now >= armedAt && now - armedAt < ARMED_MS;
}
