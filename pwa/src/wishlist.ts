/**
 * «می‌خوام بخرم»: something she means to buy, priced every day like what she holds (Wishlist.kt).
 *
 * Its own pref (`wanted`), never a flag on Holding: the total, the history, the family share and the
 * reports read `holdings`, so none of them can be handed a wanted thing by accident. The only way
 * into her money is moveWanted.
 */
import { TOMAN_BY_DEFINITION } from './catalog';
import { computeTotals, newHoldingId, setHoldings } from './data';
import type { Totals } from './data';
import type { Holding, Wanted } from './model';
import { paidForOnSave } from './paid';
import { batch, pref, setPref } from './state';

export const wantedName = (w: Wanted, fallback: string): string => (w.label.trim() ? w.label : fallback);

/** The list's sum at today's rates, by computeTotals' own rules: no rate is left out and named, never zero. */
export const wantedTotals = (items: Wanted[], rates: Record<string, number>): Totals =>
  computeTotals(items.map((w) => ({ typeId: w.typeId, amount: w.amount, excluded: false, wallet: null, label: '', id: '' })), rates);

/**
 * «خریدمش»: `item` leaves the list and joins her holdings as a row of its own under `newId`, with
 * what she says it cost. A quantity's figure covers the amount bought; one valued in Toman covers
 * none. Its own row even beside the same asset: folding it in would re-average another purchase.
 */
export function moveWanted(holdings: Holding[], wanted: Wanted[], item: Wanted, paidRial: number | null, boughtOn: number | null,
  valuedInToman: boolean, newId: string): [Holding[], Wanted[]] {
  const bought: Holding = {
    typeId: item.typeId, amount: item.amount, excluded: false, wallet: null, label: item.label, id: newId,
    paidRial, boughtOn, paidFor: paidForOnSave(paidRial, true, item.amount, undefined, valuedInToman),
    // The car she picked comes along, so the one she bought keeps its market price.
    ...(item.car ? { car: item.car } : {}),
  };
  return [[...holdings, bought], wanted.filter((w) => w.id !== item.id)];
}

/** Adds or rewrites one item, by its id. */
export function setWanted(item: Wanted): void {
  const list = pref('wanted');
  setPref('wanted', list.some((w) => w.id === item.id) ? list.map((w) => (w.id === item.id ? item : w)) : [...list, item]);
}

export function removeWanted(id: string): void {
  setPref('wanted', pref('wanted').filter((w) => w.id !== id));
}

/** «خریدمش», both lists in one batch, so the thing is never both wanted and held. */
export function buyWanted(item: Wanted, paidRial: number | null, boughtOn: number | null): void {
  const [held, wanted] = moveWanted(pref('holdings'), pref('wanted'), item, paidRial, boughtOn,
    Object.hasOwn(TOMAN_BY_DEFINITION, item.typeId), newHoldingId());
  batch(() => {
    setPref('wanted', wanted);
    setHoldings(held);
  });
}

// ---- the words ------------------------------------------------------------------------------

export const WISHLIST_FA = 'می‌خوام بخرم';

/** The section's own missing line: the items its sum left out, by name. */
export const wantedMissingFa = (names: string): string => `نرخ ${names} پیدا نشد و توی جمع این فهرست نیومده.`;

/** «خریدمش»'s consequence, said before it happens, then after. */
export const wantedMovesFa = (name: string): string => `${name} میره توی دارایی‌هات.`;
export const wantedMovedFa = (name: string): string => `${name} رفت توی دارایی‌هات`;
