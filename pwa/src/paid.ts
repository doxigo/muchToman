/**
 * Paid.kt, one to one: what she paid for a holding against what it is worth today — in Toman, and
 * in dollars at each day's own rate, so inflation does not pass for growth.
 *
 * Hers alone. `paidRial` is read here and by the holding's sheet (paidUi.tsx) and nowhere else: the
 * total, the history, the reports and the family share (assetShareItems, name and Toman) price
 * `amount × rate` and never look at it.
 */
import { parseChequeDate } from './cheques';
import { bidi, faChange, faCompact, faDate, faDecimal, faHeld, faUsd, moneyUnit, parseAmount, showRial, tomanOf } from './format';
import { tomanFieldToRial } from './installments';
import type { Holding } from './model';

export interface PaidGain { toman: number; percent: number; usd: number | null; usdPercent: number | null }

const positive = (n: number | null | undefined): n is number => n != null && Number.isFinite(n) && n > 0;

/**
 * What the amount on hand cost, in Toman, or null with no figure. `paidFor` is how much the figure
 * bought; an amount that moved since (a wallet read more, two coins went to a loan) has the
 * difference costed at the same average price.
 *
 * ponytail: average cost. A top-up bought at another price skews the basis until she retypes the
 * total — keeping each purchase as its own lot is the upgrade if that ever matters.
 */
export function paidBasisToman(h: Holding): number | null {
  if (!positive(h.paidRial)) return null;
  return positive(h.paidFor) ? tomanOf(h.paidRial) * h.amount / h.paidFor : tomanOf(h.paidRial);
}

/**
 * The gain since she bought, or null when there is nothing honest to say: no figure, nothing held,
 * or no price today. The dollar half is null when the dollar of `boughtOn` is not on file
 * (rateHistory, which /usd-history backfills) or today's is unknown — never a neighbouring day's.
 */
export function paidGain(h: Holding, rate: number | null, rateHistory: Record<string, number>, usdNow: number | null): PaidGain | null {
  if (!Number.isFinite(h.amount) || h.amount <= 0 || !positive(rate)) return null;
  const basis = paidBasisToman(h);
  if (!positive(basis)) return null;
  const value = h.amount * rate;
  const then = h.boughtOn != null && Object.hasOwn(rateHistory, h.boughtOn) ? rateHistory[h.boughtOn] : null;
  const paidUsd = positive(then) ? basis / then : null;
  const usd = paidUsd != null && positive(usdNow) ? value / usdNow - paidUsd : null;
  return { toman: value - basis, percent: (value - basis) / basis * 100, usd, usdPercent: usd != null ? usd / paidUsd! * 100 : null };
}

/**
 * `paidFor` as the sheet writes it. A figure she typed, or confirmed with «برای همه‌ش همین‌قدر دادم»,
 * covers the amount on screen (null while a wallet is still unread). One she left alone keeps
 * covering what it covered. A holding valued in Toman has no amount to cover: changing it revalues.
 */
export function paidForOnSave(paidRial: number | null, edited: boolean, onScreen: number | null, holding: Holding | undefined,
  valuedInToman: boolean): number | null {
  if (paidRial == null || valuedInToman) return null;
  if (edited) return onScreen;
  return holding ? holding.paidFor ?? holding.amount : null;
}

// ---- the words ------------------------------------------------------------------------------

/** «۱۸٫۳»: a percent to one place, truncated like every figure, sign dropped — the word carries it. */
function faPercentDown(percent: number): string {
  const [int, frac = ''] = Math.abs(percent).toFixed(9).split('.');
  return faDecimal(Number(`${int}.${frac[0] ?? '0'}`), 1);
}

const gainWord = (delta: number): string => (delta > 0 ? 'سود' : 'ضرر');

/** «۱۲٫۵۰ میلیون تومان سود، ۱۸٫۳٪». The word says which way; colour only confirms. */
export function paidGainFa(toman: number, percent: number): string {
  return Math.abs(toman) < 1 ? 'سر به سر'
    : `${faCompact(Math.abs(toman), 2, true)} ${moneyUnit()} ${gainWord(toman)}، ${faChange(percent, faPercentDown(percent))}`;
}

/** «به دلار: $۳۰۰ ضرر، ۵٫۱٪» — the same money read in that day's dollars and today's. */
export function paidUsdFa(usd: number, percent: number): string {
  return 'به دلار: ' + (Math.abs(usd) < 1 ? 'سر به سر' : `${faUsd(Math.abs(usd))} ${gainWord(usd)}، ${faChange(percent, faPercentDown(percent))}`);
}

/** The reading's first line: since when. */
export const paidSinceFa = (boughtOn: number | null): string =>
  boughtOn == null ? 'نسبت به چیزی که دادی' : `از ${faDate(boughtOn)} تا امروز`;

/** Under the two fields: what leaving each of them empty means. */
export const paidHintFa = (): string =>
  `خالی بمونه، سود و زیانش حساب نمی‌شه. بدون تاریخ هم فقط به ${showRial() ? 'ریال' : 'تومن'} حساب می‌شه.`;

/** The amount moved under a figure she did not retype: what it now counts as, and why. */
export const paidCoversFa = (paidFor: number, amount: number, dec: number, unitFa: string, basisToman: number): string =>
  `این مبلغ برای ${faHeld(paidFor, dec)} ${bidi(unitFa)} بود؛ برای ${faHeld(amount, dec)} به همین نسبت می‌شه ` +
  `${faCompact(basisToman, 2, true)} ${moneyUnit()}.`;

export const PAID_NO_RATE_FA = 'قیمت امروزش رو نداریم؛ سود و زیانش حساب نشد.';
export const PAID_NO_USD_FA = 'نرخ دلار اون روز رو نداریم؛ به دلار حساب نشد.';

/** Why the figure in «چند خریدی؟» will not do, or null — blank is an answer: none. */
export function paidProblemFa(text: string): string | null {
  if (!text.trim()) return null;
  if (parseAmount(text) == null) return 'این عدد قابل خوندن نیست. فقط عدد وارد کن.';
  return tomanFieldToRial(text) == null ? 'این مبلغ درست نیست؛ درستش کن یا خالیش بذار.' : null;
}

/** Why the purchase day will not do, or null — blank is an answer too. Typed as a cheque's date is. */
export function boughtOnProblemFa(digits: string, today: number): string | null {
  if (digits === '') return null;
  const day = parseChequeDate(digits);
  if (day == null) return 'تاریخ رو هشت‌رقمی بنویس، مثل ۱۴۰۳/۰۵/۲۰.';
  return day > today ? 'این روز هنوز نرسیده.' : null;
}
