/**
 * «کدوم تراکنش پرداختش بود؟» — the plan sheet's picker, as lists and words (PaymentPicker.kt).
 *
 * Which due a tick records ([paymentHead]): a link settles the oldest due still open, so that one is
 * named, with where it stands and what a tick does to it. Which rows are likely
 * ([paymentSuggestions]): a short list, ranked by more than the amount. And every other row she
 * could link ([paymentSearch]), found with the ledger's own matcher — the same words, digits and
 * folding as دفتر, never a second one. A row is said the way دفتر says it, and so that no two read
 * alike ([paymentLines]).
 */
import { searchFold } from './catalog';
import { chequeWhenFa } from './cheques';
import { bankOfRow } from './derived';
import { bidi, faClock, faCompact, faDigits, faNumber, faOrdinal, faWeekday, moneyUnit, tomanOf } from './format';
import { inUnit } from './goals';
import { installmentDueOn, isBill } from './installments';
import type { InstallmentProgress } from './installments';
import { tehranDayStart } from './jalali';
import { faDayMonth } from './loans';
import type { LedgerEntry, Txn } from './model';
import { bankFa, isBank } from './sms';
import { ledgerCategoryFa, matchesLedgerSearch, txnTitleFa } from './timeline';

/** How many likely payments lead the picker. More than a glance takes in is the wall again. */
export const PAYMENT_SUGGESTIONS = 3;

/** How many matches a search lists before asking for a narrower one, so the way to cash stays in reach. */
export const PAYMENT_RESULTS = 12;

/** How many linked payments the sheet lists before folding the older ones behind a pill. */
export const PAYMENTS_SHOWN = 3;

/** How far from the plan's amount a row may be and still be offered unasked: a tenth (PaymentPicker.kt). */
const NEAR_SHARE = 10;

/** The mark on a row of exactly the plan's amount. */
export const PAYMENT_EXACT_FA = 'همین مبلغ';

/** The search field's hint, and its name for a screen reader. */
export const PAYMENT_SEARCH_HINT_FA = 'جستجو با اسم، مبلغ یا بانک';
export const PAYMENT_SEARCH_LABEL_FA = 'جستجوی تراکنش';

/** With rows to search but none that looks like this due. */
export const PAYMENT_NO_SUGGESTION_FA =
  'تراکنشی پیدا نشد که به این مبلغ بخوره. توی خرج‌هات جستجو کن، یا اگه نقدی یا از جای دیگه دادی همین‌جا ثبتش کن.';

/** «برای «اجاره» بین خرج‌هات چیزی پیدا نشد. …» — a search that matched nothing, and the way on. */
export const paymentNoMatchFa = (query: string): string =>
  `برای «${bidi(query.trim())}» بین خرج‌هات چیزی پیدا نشد. اگه نقدی یا از جای دیگه دادی، همین‌جا ثبتش کن.`;

/** «۸ تای دیگه هم پیدا شد؛ دقیق‌تر بنویس تا کمتر بشن.» — under [PAYMENT_RESULTS] matches. */
export const paymentMoreFa = (rest: number): string => `${faNumber(rest)} تای دیگه هم پیدا شد؛ دقیق‌تر بنویس تا کمتر بشن.`;

/** «۹ پرداخت قدیمی‌تر» — the pill that unfolds the linked payments past [PAYMENTS_SHOWN]. */
export const paymentsOlderFa = (rest: number): string => `${faNumber(rest)} پرداخت قدیمی‌تر`;

/** What heads the picker. */
export interface PaymentHead {
  /** «کدوم تراکنش پرداخت قسط هشتم بود؟» — a bill's due is named by its day, having no number. */
  question: string;
  /** «سررسیدش ۱۶ آذر، ۳ روز مونده.» */
  whenFa: string;
  /** The due day has gone by: [whenFa] is said in the schedule's late tone. Words first. */
  late: boolean;
  /** «۱۶ میلیون تومان از این قسط پرداخت شده، ۱٫۵ میلیون تومان مونده.» — a due part paid, else null. */
  partFa: string | null;
  /** What a tick does to the plan. */
  tickFa: string;
}

/**
 * The due the picker records, from every door to the sheet: `nextDue`, the oldest one not covered.
 * Null once the plan is paid off, when there is nothing left to record.
 */
export function paymentHead(progress: InstallmentProgress, today: number): PaymentHead | null {
  const due = progress.nextDue;
  if (due == null) return null;
  const { plan } = progress;
  const bill = isBill(plan);
  const noun = bill ? 'سررسید' : 'قسط';
  // What her links have put on this due without covering it. In another unit a link is a payment.
  const into = inUnit(plan) || plan.targetRial <= 0 ? 0 : progress.paidRial - progress.paidCount * plan.targetRial;
  return {
    question: bill ? `کدوم تراکنش پرداخت سررسید ${faDayMonth(due, today)} بود؟` : `کدوم تراکنش پرداخت قسط ${faOrdinal(progress.paidCount + 1)} بود؟`,
    whenFa: bill ? `سررسیدش ${chequeWhenFa(due, today)}.` : `سررسیدش ${faDayMonth(due, today)}، ${chequeWhenFa(due, today)}.`,
    late: due < today,
    partFa: into <= 0 ? null
      : `${faCompact(tomanOf(into))} ${moneyUnit()} از این ${noun} پرداخت شده، ${faCompact(tomanOf(plan.targetRial - into))} ${moneyUnit()} مونده.`,
    // A row of another amount still counts for what it is, so the sentence promises no more.
    tickFa: inUnit(plan) ? `هر کدوم رو تیک بزنی، پرداخت همین ${noun} حساب می‌شه.` : `هر کدوم رو تیک بزنی، مبلغش برای همین ${noun} حساب می‌شه.`,
  };
}

/**
 * The few rows most likely to be the payment of the due [paymentHead] names, best first
 * (PaymentPicker.kt). Only rows from after the due before it. Then: the plan's exact amount; a row
 * that names it, by the merchant of a payment already linked or by the plan's own name in its
 * merchant or her note; a row within a tenth of the amount, nearest first. Within each, the row
 * nearest the due's day, then the newest. With no price today, the name and the day alone.
 *
 * ponytail: a payment made before the due before it — two months paid in one sitting — is not
 * suggested for the second month; the search finds it.
 */
export function paymentSuggestions(progress: InstallmentProgress): LedgerEntry[] {
  const due = progress.nextDue;
  if (due == null) return [];
  const payment = progress.paymentRial;
  const since = installmentDueOn(progress.plan, progress.paidCount - 1);
  const merchants = new Set(progress.payments.map((e) => e.txn.merchantNorm).filter((m) => m.trim() !== ''));
  const name = searchFold(progress.plan.nameFa);
  const named = (e: LedgerEntry): boolean => merchants.has(e.txn.merchantNorm) ||
    (name !== '' && (searchFold(e.txn.merchant).includes(name) || searchFold(e.note).includes(name)));
  const off = (e: LedgerEntry): number => (payment == null ? 0 : Math.abs((e.txn.amountRial ?? 0) - payment));
  const tier = (e: LedgerEntry): number | null =>
    payment != null && e.txn.amountRial === payment ? 0
      : named(e) ? 1
        : payment == null || off(e) <= Math.trunc(payment / NEAR_SHARE) ? 2 : null;
  return progress.candidates
    .filter((e) => e.txn.day > since)
    .flatMap((e) => { const t = tier(e); return t == null ? [] : [{ e, t }]; })
    .sort((a, b) => a.t - b.t || (a.t === 2 ? off(a.e) - off(b.e) : 0) ||
      Math.abs(a.e.txn.day - due) - Math.abs(b.e.txn.day - due) || b.e.txn.at - a.e.txn.at)
    .slice(0, PAYMENT_SUGGESTIONS)
    .map(({ e }) => e);
}

/**
 * Every row she could link that answers to [query], newest first — the ledger's `matchesLedgerSearch`
 * over `candidates`, so a word finds here exactly what it finds in دفتر. Newest first and not best
 * first: she is looking for one payment she remembers, the list is دفتر's own order, and a row does
 * not change places under her as each letter lands.
 */
export const paymentSearch = (progress: InstallmentProgress, query: string): LedgerEntry[] =>
  progress.candidates.filter((e) => matchesLedgerSearch(e, query));

/** One row of the picker, said. */
export interface PaymentLine {
  entry: LedgerEntry;
  /** The merchant, else her note, else the category — never the bank, which the row draws. */
  title: string;
  /** Her note when the merchant took the title, the day, the bank, and whatever tells twins apart. */
  sub: string;
  /** Exactly the plan's amount: [PAYMENT_EXACT_FA]. */
  exact: boolean;
}

/** The bank behind a row, when it is one whose name and logo the app knows; null for cash. */
export function paymentBankOf(txn: Txn): string | null {
  const bank = bankOfRow(txn);
  return isBank(bank) && bank !== 'OTHER' ? bank : null;
}

/** «امروز», «دیروز», or «سه‌شنبه ۱۲ آبان» — the year only when it is not this one. */
export const paymentDayFa = (day: number, today: number): string =>
  day === today ? 'امروز' : day === today - 1 ? 'دیروز' : `${faWeekday(day)} ${faDayMonth(day, today)}`;

/**
 * [entries] as the picker lists them. Two rows that would read the same — one title, one day, one
 * bank, one amount — each say what differs between them: the minute, where one was recorded, and
 * the card or account's last digits. Rows alike in all of that are one hand-entered payment typed
 * twice, and either is as good a tick as the other.
 */
export function paymentLines(entries: LedgerEntry[], paymentRial: number | null, today: number): PaymentLine[] {
  const lines = entries.map((e): PaymentLine => {
    const words = [e.txn.merchant, e.note, ledgerCategoryFa(e)].map((w) => w.trim()).filter((w) => w !== '');
    const note = e.note.trim();
    const bank = paymentBankOf(e.txn);
    return {
      entry: e,
      title: words[0] ?? txnTitleFa(e.txn),
      sub: [note !== '' && note !== words[0] ? note : null, paymentDayFa(e.txn.day, today), bank && bankFa(bank)]
        .filter((part): part is string => !!part).join('، '),
      exact: paymentRial != null && e.txn.amountRial === paymentRial,
    };
  });
  const clock = (e: LedgerEntry): string => (e.txn.at === tehranDayStart(e.txn.day) ? '' : bidi(faClock(e.txn.at)));
  const digits = (e: LedgerEntry): string => {
    const last = e.txn.mask.replace(/[^0-9]/g, '').slice(-4);
    return last === '' ? '' : `کارت یا حساب ${bidi(faDigits(last))}`;
  };
  const key = (l: PaymentLine): string => JSON.stringify([l.title, l.sub, l.entry.txn.amountRial]);
  return lines.map((line) => {
    const twins = lines.filter((other) => key(other) === key(line));
    // Only what differs among them: a minute both share tells nobody which is which.
    const tells = [clock, digits].filter((tell) => new Set(twins.map((t) => tell(t.entry))).size > 1);
    return { ...line, sub: [line.sub, ...tells.map((tell) => tell(line.entry)).filter((s) => s !== '')].join('، ') };
  });
}
