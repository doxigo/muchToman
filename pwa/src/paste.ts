/**
 * A message she pasted herself, read the way the phone reads one — Sms.kt's `parseBankSms`
 * body path, less the sender gate: iOS cannot read an inbox, so the paste sheet asks which bank
 * it was instead of trusting a number, and nothing here ever runs unattended.
 *
 * Everything the phone takes out of a body is taken here too — the money, and the merchant,
 * reference, channel, fee and account mask the rules, the transfer detector and the duplicate
 * detector key on — and every field is held to the same golden corpus (`test/paste.test.ts`), so
 * the two implementations cannot drift apart on anything they both read without a red test.
 */

import { faDigits } from './format';
import type { Channel, Instrument, PrintedUnit } from './sms';

const IN_WORDS = ['واریز', 'بستانکار', 'افزایش یافت', 'دریافت وجه', 'نشست'];
const OUT_WORDS = [
  'برداشت', 'بدهکار', 'خرید', 'پرداخت', 'انتقال', 'کاهش یافت', 'کارمزد', 'قبض', 'پرید',
];
const AMOUNT_WORDS = ['مبلغ', 'مقدار'];
const BALANCE_WORDS = ['مانده', 'موجودی'];
const NOT_A_BALANCE = ['بدهی', 'تسهیلات', 'وام', 'قسط', 'چک', 'کارت اعتباری'];
// An operator's bundle or an app wallet — data, minutes, «کیف پول» — not money at a bank. The
// bare «کیف» is deliberate: normalise strips ZWNJ, so «کیف‌پول» arrives glued.
const OPERATOR_WORDS = ['اینترنت', 'بسته', 'گیگ', 'مکالمه', 'شارژ', 'کیف'];
// One veto for every place that reads a مانده as money, so a bank's own wallet promo cannot
// state the account's balance here while the Android side refuses it.
const BALANCE_VETO = [...NOT_A_BALANCE, ...OPERATOR_WORDS];

export interface Pasted {
  amountRial: number | null;
  direction: 'in' | 'out' | null;
  balanceRial: number | null;
  printedAt: string;
  feeRial: number | null;
  mask: string;
  instrument: Instrument;
  merchant: string;
  refNo: string;
  channel: Channel;
  unitPrinted: PrintedUnit;
  /** An amount and a balance, but no word for which way the money went. */
  inferred: boolean;
  /** Which of the bank's accounts — {@link accountNoIn}'s four digits, else {@link cardNoIn}'s card, or blank for unnamed. */
  accountNo: string;
  /** The whole number `accountNo` is the end of, blank where the message starred it or printed no more. */
  accountFull: string;
}

const NOTHING: Pasted = {
  amountRial: null, direction: null, balanceRial: null, printedAt: '', feeRial: null, mask: '',
  instrument: 'unknown', merchant: '', refNo: '', channel: 'unknown', unitPrinted: 'none', inferred: false, accountNo: '', accountFull: '',
};

/** Persian and Arabic-Indic digits fold to ASCII; every separator is dropped, the dot included. */
export function digitsOf(s: string): string {
  let out = '';
  for (const c of s) {
    const code = c.codePointAt(0)!;
    if (c >= '0' && c <= '9') out += c;
    else if (code >= 0x06f0 && code <= 0x06f9) out += String(code - 0x06f0);
    else if (code >= 0x0660 && code <= 0x0669) out += String(code - 0x0660);
  }
  return out;
}

function normalise(s: string): string {
  return s
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/‌/g, '')
    .replace(/ /g, ' ')
    .toLowerCase();
}

const NUMBER = /[0-9۰-۹٠-٩][0-9۰-۹٠-٩,،٬.٫]*[0-9۰-۹٠-٩]|[0-9۰-۹٠-٩]/g;

/**
 * The character in front of a place in the text — two code units, so one outside the BMP arrives
 * whole. This is what a regex lookbehind used to ask. Safari had none before 16.4, and a regex it
 * cannot read stops the whole bundle from loading, so nothing in this file uses one
 * (test/lookbehind.test.ts keeps it that way): a regex either takes the character in front as part
 * of its match, or the caller asks here.
 */
const before = (text: string, at: number): string => text.slice(Math.max(0, at - 2), at);
const LETTER_LAST = /\p{L}$/u;
/** What may stand in front of a signed figure: nothing, whitespace, a colon or a letter. */
const SIGN_LEAD = /[\s:\p{L}]$/u;

/**
 * The amount with the bank's own sign glued to it — in front on a line of its own, "+6,000,000"
 * from خاورمیانه, پاسارگاد and رسالت, or behind after a label, «پایانه فروش: 4,100,000-» and
 * «سود:2,472,328+» from صادرات and ملی. The sign is the direction and outranks the words:
 * «انتقال از اینترنت بانک از کارت 9295» is money arriving. Thousands separators are required so a
 * "+98…" phone number is not a deposit, and only whitespace, a colon or a letter may stand in front
 * of it. The letter is for any bank that glues the figure to a word; رفاه is where it was seen —
 * «پایا15,201,000+», with no direction named in words at all.
 */
const GROUPED = '[0-9۰-۹٠-٩]{1,3}(?:[,،٬][0-9۰-۹٠-٩]{3})+';
const SIGNED = new RegExp(`(?:([+-])(${GROUPED})|(${GROUPED})([+-]))(?![0-9۰-۹٠-٩])`, 'gu');

/**
 * The first signed figure that is not a balance: one with «مانده» or «موجودی» in front of it on its
 * own line is the balance being stated, and reading it as the amount would report everything the
 * account holds as the sum that moved.
 */
function signedAmount(text: string): { value: number; divisor: number | null; plus: boolean } | null {
  for (const m of text.matchAll(SIGNED)) {
    if (m.index! > 0 && !SIGN_LEAD.test(before(text, m.index!))) continue;
    const lineStart = text.lastIndexOf('\n', m.index! - 1) + 1;
    if (BALANCE_WORDS.some((w) => text.slice(lineStart, m.index).includes(w))) continue;
    return {
      value: Number(digitsOf(m[2] ?? m[3])),
      divisor: unitAfter(text, m.index! + m[0].length),
      plus: (m[1] ?? m[4]) === '+',
    };
  }
  return null;
}

/**
 * Which way a Blu box move went: true into the account, false out of it, null when it is not one.
 * A box is her own money set aside inside Blu, and «از حساب در باکس … نشست» is money leaving the
 * account whatever «نشست» says — the side the money left decides. A purchase («پرید») never is.
 */
function boxMove(text: string): boolean | null {
  if (!text.includes('باکس') || text.includes('پرید')) return null;
  const fromBox = /از\s+باکس/.test(text);
  const fromAccount = /از\s+حساب/.test(text);
  return fromBox && !fromAccount ? true : fromAccount && !fromBox ? false : null;
}

const PRINTED_AT =
  /(?:^|[^0-9۰-۹٠-٩.\/\-_])([0-9۰-۹٠-٩]{1,4}[/.][0-9۰-۹٠-٩]{1,2}(?:[/.][0-9۰-۹٠-٩]{1,2})?(?:[ _-]{1,3}[0-9۰-۹٠-٩]{1,2}:[0-9۰-۹٠-٩]{2}(?::[0-9۰-۹٠-٩]{2})?)?)(?![0-9۰-۹٠-٩])/;

/**
 * ملی's and صادرات's stamp, month and day run together beside the clock: «0425-01:15», «0503 -
 * 13:04». The corpus keeps it out of «زمان ثبت» on both sides — four bare digits are a date
 * nowhere else — so only the paste flow reads it, for when the money moved.
 */
export const RUN_TOGETHER =
  /(?:^|[^0-9۰-۹٠-٩./\-_])([0-9۰-۹٠-٩]{2})([0-9۰-۹٠-٩]{2})[ _-]{1,3}([0-9۰-۹٠-٩]{1,2}:[0-9۰-۹٠-٩]{2}(?::[0-9۰-۹٠-٩]{2})?)(?![0-9۰-۹٠-٩])/;

/** A clock time, hours to optional seconds, in either set of digits. */
const CLOCK = '[0-9۰-۹٠-٩]{1,2}:[0-9۰-۹٠-٩]{2}(?::[0-9۰-۹٠-٩]{2})?';

/**
 * The same time, on a line of its own rather than glued to the date — سامان and خاورمیانه write
 * it under the date, بلو above it, and [PRINTED_AT] alone sees none of those.
 *
 * Anchored to the date on both sides, so only whitespace may stand between the two and a stamp is
 * never a colon picked up from two lines away.
 */
const CLOCK_AFTER = new RegExp(`^\\s*(${CLOCK})(?![0-9۰-۹٠-٩:])`);
const CLOCK_BEFORE = new RegExp(`(?:^|[^0-9۰-۹٠-٩:])(${CLOCK})\\s*$`);

/**
 * The stamp the bank printed, read off the raw body so the Android side and this one answer
 * «زمان ثبت» with the same string.
 *
 * A time with no date beside it is not a stamp and is left alone: half the corpus carries no date
 * at all, and a bare hour would claim the bank said when this happened when it did not.
 */
function printedStampIn(rawBody: string): string {
  const date = PRINTED_AT.exec(rawBody);
  if (!date) return '';
  const stamp = date[1].trim();
  if (stamp.includes(':')) return stamp;
  const after = date.index + date[0].length;
  // The match may begin one character early, on whatever stands in front of the stamp.
  const from = after - date[1].length;
  const time =
    CLOCK_AFTER.exec(rawBody.slice(after))?.[1] ?? CLOCK_BEFORE.exec(rawBody.slice(0, from))?.[1];
  return time === undefined ? stamp : `${stamp} ${time}`;
}

function isDigit(c: string | undefined): boolean {
  if (!c) return false;
  const code = c.codePointAt(0)!;
  return (
    (c >= '0' && c <= '9') ||
    (code >= 0x06f0 && code <= 0x06f9) ||
    (code >= 0x0660 && code <= 0x0669)
  );
}

/**
 * An account, card or reference number, a date or a clock rather than an amount: a dash or a colon
 * between digit runs ("829-800-1092308-1", "16:59"), a slash or a mask star touching it ("07/01"),
 * or a leading zero, which no amount is printed with. A colon after a label is not one —
 * «مانده:2,271,325,358» is the balance — and neither is a minus after a space.
 */
function isIdentifierPart(text: string, start: number, end: number): boolean {
  const before = text[start - 1];
  const after = text[end];
  if (before === '*' || after === '*' || before === '/' || after === '/') return true;
  if ((before === '-' || before === ':') && isDigit(text[start - 2])) return true;
  if ((after === '-' || after === ':') && isDigit(text[end + 1])) return true;
  const digits = digitsOf(text.slice(start, end));
  return digits.length > 1 && digits[0] === '0';
}

/**
 * A label whose figure the bank starred out. Whatever digits follow are something else — a date, a
 * clock, a fee — and reading on to them is how خاورمیانه's «مانده **********» above «07/01» became
 * a balance of 0.7 Toman that anchored the account.
 */
const STARRED = /^[\s:]*\S*\*/;

/**
 * Whether the word found at [at] sits right after «قابل», which turns an event into an ability:
 * «موجودی قابل برداشت» is what she may take out, not money leaving. Read as a withdrawal, a
 * Saman balance statement became a spend of everything the account held. normalise already
 * strips ZWNJ, so «قابل‌برداشت» arrives glued and the whitespace here is optional.
 */
function qualifiedAt(text: string, at: number): boolean {
  let i = at - 1;
  while (i >= 0 && /\s/.test(text.charAt(i))) i--;
  if (i < 3 || text.slice(i - 3, i + 1) !== 'قابل') return false;
  // «مقابل» ends in the same four letters and is a different word.
  return !/\p{L}/u.test(text.charAt(i - 4));
}

/**
 * Whether the word found at [at] is the «پرداخت» inside «بازپرداخت» — Sms.kt `repaidAt`. صادرات heads
 * a deposit «بازپرداخت/واریز», and that «پرداخت» had it naming both directions, so it had none. On
 * its own «بازپرداخت» is a repayment, which leaves or arrives depending on whose; the مانده decides.
 */
const repaidAt = (text: string, at: number): boolean => at >= 3 && text.startsWith('بازپرداخت', at - 3);

/** Whether any of [words] appears unqualified: a message whose only «برداشت» follows «قابل» states no direction. */
function statesDirection(text: string, words: string[]): boolean {
  for (const word of words) {
    let i = text.indexOf(word);
    while (i >= 0) {
      if (!qualifiedAt(text, i) && !repaidAt(text, i)) return true;
      i = text.indexOf(word, i + 1);
    }
  }
  return false;
}

/** The unit printed beside a figure, not one decided for the whole message. */
function unitAfter(text: string, end: number): number | null {
  const tail = text.slice(end, end + 14);
  if (tail.includes('تومان') || tail.includes('تومن')) return 1;
  if (tail.includes('ریال') || tail.includes('ر.ی')) return 10;
  return null;
}

/**
 * The unit for a figure that printed none: Toman only when the body prints a money figure in تومان
 * and never names ریال. A تومان anywhere else — an advert's «وام تا ۲۰۰ میلیون تومان» under a bank
 * that prints bare Rial — read every figure ten times high; «۲۰۰» needs «میلیون» to be money, so it
 * is prose and its unit governs nothing.
 */
function fallbackDivisor(text: string): number {
  if (text.includes('ریال')) return 10;
  for (const m of text.matchAll(NUMBER)) {
    if (Number(digitsOf(m[0])) >= MIN_MONEY_FIGURE && unitAfter(text, m.index! + m[0].length) === 1) return 1;
  }
  return 10;
}

function figureAfter(
  text: string,
  labels: string[],
  opts: { allowZero?: boolean; veto?: string[]; window?: number; stopAt?: string[]; wholeWord?: boolean } = {},
): { value: number; divisor: number | null; minus: boolean } | null {
  const window = opts.window ?? 48;
  for (const label of labels) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(label, from);
      if (at < 0) break;
      const start = at + label.length;
      from = start;
      if (qualifiedAt(text, at)) continue;
      // The label running on into a longer word is that word, not the label: «موجودیت».
      if (opts.wholeWord && /\p{L}/u.test(text[start] ?? '')) continue;
      const ahead = text.slice(start, start + 16);
      // This line only: an advert under the balance — «وام تا …» — names no part of it.
      if (opts.veto?.some((v) => ahead.split('\n')[0].includes(v))) continue;
      if (STARRED.test(ahead)) continue;
      // Where this search must give up rather than keep walking. A figure on the far side of
      // «موجودی» is that balance being stated, and returning it as the amount reports everything
      // she has as the sum that just moved.
      const limit = (opts.stopAt ?? [])
        .map((w) => text.indexOf(w, start))
        .filter((i) => i >= 0)
        .reduce((a, b) => Math.min(a, b), text.length);

      NUMBER.lastIndex = 0;
      for (const m of text.matchAll(NUMBER)) {
        const index = m.index!;
        if (index < start) continue;
        if (index - start > window) break;
        if (index >= limit) break;
        if (isIdentifierPart(text, index, index + m[0].length)) continue;
        const digits = digitsOf(m[0]);
        if (!digits) continue;
        const value = Number(digits);
        if (value === 0 && !opts.allowZero) continue;
        // A dash glued on that isIdentifierPart let through is a sign. Only statedBalance reads it:
        // an amount's direction is the words' or signedAmount's to say.
        const end = index + m[0].length;
        return { value, divisor: unitAfter(text, end), minus: text[index - 1] === '-' || text[end] === '-' };
      }
    }
  }
  return null;
}

/**
 * The last money figure *before* any of [labels], never crossing a line break.
 *
 * Most banks name the amount and then say what became of it — "واریز مبلغ ۵۰۰٬۰۰۰" — which is what
 * {@link figureAfter} reads. Blu says it the other way round: "۱٬۰۰۰٬۰۰۰٬۰۰۰ ریال به حساب شما
 * نشست", with the only word that gives the money a direction trailing the figure it belongs to.
 *
 * Bounded to the one line because that is how these messages are written: an amount and the phrase
 * directing it are a sentence, while the موجودی, the time and the date each get a line of their
 * own. Without the bound the nearest thing behind «نشست» on the previous line is the balance,
 * which is the bug this exists to fix, arriving from the other side.
 */
function figureBefore(text: string, labels: string[]): { value: number; divisor: number | null } | null {
  for (const label of labels) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(label, from);
      if (at < 0) break;
      from = at + label.length;
      if (qualifiedAt(text, at)) continue;
      const lineStart = text.lastIndexOf('\n', at - 1) + 1;

      let found: { value: number; divisor: number | null } | null = null;
      NUMBER.lastIndex = 0;
      for (const m of text.slice(lineStart, at).matchAll(NUMBER)) {
        const index = lineStart + m.index!;
        const end = index + m[0].length;
        if (isIdentifierPart(text, index, end)) continue;
        const value = Number(digitsOf(m[0]));
        if (!value) continue;
        found = { value, divisor: unitAfter(text, end) };
      }
      if (found) return found;
    }
  }
  return null;
}

/** Whole Rial, exactly as the Android side stores it, so the two never disagree about a unit. */
function rialOf(figure: { value: number; divisor: number | null }, fallback: number): number {
  return Math.round(figure.value * (10 / (figure.divisor ?? fallback)));
}

/**
 * Under this, a run of digits is not the amount of a transaction: «... تا ۱ میلیون تومان تخفیف»
 * in a bank's advert is a «۱» with a unit close behind it. Banks print amounts in full, never in
 * words, so a figure that needs «میلیون» to be money is prose.
 */
const MIN_MONEY_FIGURE = 1000;

/** A رمز پویا asks her to approve a purchase; it does not report one, whatever else it says. */
const OTP = /رمز ?(?:پویا|دوم)/u;
/**
 * The same code worded more loosely: «رمز» as a word of its own — never the one inside «کارمزد»
 * or «رمزارز» — or «کد» from a closed list, never alone, which is «کد پیگیری» too. These count only
 * where no balance is stated: a bare «رمز» is also a debit's security footer, «رمز خود را در اختیار
 * دیگران قرار ندهید».
 */
const OTP_CODE = /(?:^|\P{L})(?:رمز(?!\p{L})|کد ?(?:تایید|تأیید|تائید|یک ?بار|فعال ?سازی|ورود|پویا))/gu;

/**
 * A transfer still being looked at has not happened: Blu's «در حال بررسی ویدیو انتقال مبلغ …» is
 * followed by the debit itself, «… از حساب شما پرید», once it goes through. Only the «در حال …»
 * wording — a bare «بررسی» is also a real debit's footer, «جهت بررسی تماس بگیرید».
 */
const PENDING = /در\s*حال\s*(?:بررسی|انجام|پردازش)/u;

/**
 * A link to tap: what an advert carries and a balance statement does not — Sms.kt `LINK`. An advert
 * can quote a balance in full, «با موجودی بالای 10,000,000 ریال», and a stated balance is all a row
 * needs; only the link says it is not hers. Refused only with no amount and no account or card
 * named; the scheme keeps a signature «bmi.ir» out.
 */
const LINK = /https?:\/\//;

/**
 * The مانده, zero and below included: an overdrawn account states «مانده: -5,000,000», or
 * «مانده:5,000,000-» from a bank that signs behind the figure, and dropping the sign anchored her
 * at five million in hand when she owed it.
 *
 * The label is a whole word — Sms.kt `statedBalance`. Blu's advert «روی موجودیت ۲ بار حساب کن» has
 * «موجودی» inside «موجودیت», and the «۲» after it was a balance of two Rial. Only the end is held to
 * it: «باقیمانده» is a balance.
 */
function statedBalance(text: string): { value: number; divisor: number | null } | null {
  const f = figureAfter(text, BALANCE_WORDS, { allowZero: true, veto: BALANCE_VETO, wholeWord: true });
  return f?.minus ? { value: -f.value, divisor: f.divisor } : f;
}

/**
 * Whether a body is a one-time code. A «کد» wording or a bare «رمز» is let through when the message
 * states a مانده: a debit that prints its authorisation code as «کد تایید», or warns her to keep
 * her «رمز» to herself, and was dropped would be gone for good, balance and all, while a code kept
 * beside a balance costs one row she can hide.
 */
export function isOneTimeCode(body: string): boolean {
  const text = normalise(body);
  // search, not test: a global regex's test moves lastIndex, and matchAll below would start there.
  return OTP.test(text) || (text.search(OTP_CODE) >= 0 && statedBalance(text) == null);
}

const GROUPED_FIGURE = /[0-9۰-۹٠-٩]{1,3}(?:[,،٬.٫][0-9۰-۹٠-٩]{3})+/;
const UNIT_WORDS = ['ریال', 'ر.ی', 'تومان', 'تومن'];
const carriesMoney = (text: string): boolean =>
  [...BALANCE_WORDS, ...AMOUNT_WORDS, ...IN_WORDS, ...OUT_WORDS, ...UNIT_WORDS].some((w) => text.includes(w)) ||
  GROUPED_FIGURE.test(text);

/** A code's digits: never glued to a separator or a mask star, so never an amount, a date or a card. */
const CODE_AFTER = /^[^0-9۰-۹٠-٩\n•*]{0,24}([0-9۰-۹٠-٩]{4,10})(?![0-9۰-۹٠-٩,،٬.٫/:\-*])/;
const DIGIT_RUN = /[0-9۰-۹٠-٩]+/g;

/**
 * What is kept of a pasted body, or null for none of it — Sms.kt `bodyToStore`. A one-time code
 * is refused, a body that says nothing about money is refused, and a «کد» or «رمز» code set
 * beside a stated مانده is kept for the money with only the code's own digits blanked. Nothing is
 * refused that the ledger reads, so a body is never worth less stored than it was pasted.
 */
export function bodyToStore(body: string): string | null {
  if (isOneTimeCode(body)) return null;
  const text = normalise(body);
  if (!carriesMoney(text)) return null;
  // Found in the normalised text, blanked in the raw body by its place among the digit runs:
  // normalising never adds, drops or reorders a digit, so the n-th run is the same run in both.
  const runs = [...text.matchAll(DIGIT_RUN)];
  const codes = new Set<number>();
  for (const m of text.matchAll(OTP_CODE)) {
    const from = m.index! + m[0].length;
    const code = CODE_AFTER.exec(text.slice(from));
    if (!code) continue;
    const n = runs.findIndex((r) => r.index === from + code[0].length - code[1].length);
    if (n >= 0) codes.add(n);
  }
  if (!codes.size) return body;
  let n = -1;
  return body.replace(DIGIT_RUN, (run) => {
    n++;
    return codes.has(n) && run === runs[n]?.[0] ? '•'.repeat(run.length) : run;
  });
}

/** Longer than any bank message: a paste this size is several of them, or none. */
export const MAX_PASTE_CHARS = 2000;
const PRINTED_AT_ALL = new RegExp(PRINTED_AT.source, 'g');
const RUN_TOGETHER_ALL = new RegExp(RUN_TOGETHER.source, 'g');

/**
 * Whether a paste is more than one message: too long for one, or two stamps, or two مانده. The
 * phone reads each message apart; read as one, two of them made one row — the first مبلغ, the first
 * مانده, and no direction at all when one was in and one out. A مانده a veto word or «قابل» follows
 * is not counted: «مانده بدهی» and «موجودی قابل برداشت» sit beside the real one in one message.
 */
export function severalMessages(text: string): boolean {
  if (text.length > MAX_PASTE_CHARS) return true;
  const stamps = (text.match(PRINTED_AT_ALL)?.length ?? 0) + (text.match(RUN_TOGETHER_ALL)?.length ?? 0);
  if (stamps > 1) return true;
  const t = normalise(text);
  let balances = 0;
  for (const word of BALANCE_WORDS) {
    for (let i = t.indexOf(word); i >= 0; i = t.indexOf(word, i + 1)) {
      const ahead = t.slice(i + word.length, i + word.length + 16);
      if (!BALANCE_VETO.some((v) => ahead.includes(v)) && !/^\s*قابل/.test(ahead)) balances++;
    }
  }
  return balances > 1;
}

/**
 * A Shortcut's bundle: many messages in one paste, each saying who sent it. iOS lets no app read
 * the inbox, but a Shortcuts automation on «Message» can append every bank message to a file as it
 * arrives, and she pastes the lot here. The format is the least a Text action can build:
 *
 *     #muchtoman <sender> <arrival time, ISO 8601, optional>
 *     <the message, every line of it>
 *
 * one after another. The marker is Latin and opens its own line, which no bank message does. The
 * sender is for the phone's own table to name (sms.ts `bankOf`). The time is when the message
 * arrived — the stamp the phone has on every message and a lone paste has not — so a week of
 * undated messages pasted on Friday is not all filed on Friday. Persian digits are read in it, for
 * a phone set to Persian; a time that does not parse is dropped and the message keeps its own.
 *
 * Null when there is no marker: the text is one plain message, or several the sheet refuses.
 * Anything before the first marker is a record with no sender — asked about, never lost.
 */
const BUNDLE_HEAD = /^#muchtoman(?!\S)[ \t]*(.*)$/gm;
const D = '[0-9۰-۹]';
const ARRIVED = new RegExp(
  `(?:^|\\s)(${D}{4}-${D}{2}-${D}{2}T${D}{2}:${D}{2}(?::${D}{2}(?:\\.${D}+)?)?(?:Z|[+-]${D}{2}:${D}{2})?)\\s*$`,
);

export interface Bundled { sender: string; body: string; at: number | null }

export function readBundle(text: string): Bundled[] | null {
  const heads = [...text.matchAll(BUNDLE_HEAD)];
  if (!heads.length) return null;
  const lead = text.slice(0, heads[0].index).trim();
  const out: Bundled[] = lead ? [{ sender: '', body: lead, at: null }] : [];
  heads.forEach((m, i) => {
    const stamp = ARRIVED.exec(m[1]);
    const at = stamp ? Date.parse(stamp[1].replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))) : NaN;
    out.push({
      sender: (stamp ? m[1].slice(0, stamp.index) : m[1]).trim(),
      body: text.slice(m.index! + m[0].length, heads[i + 1]?.index ?? text.length).trim(),
      at: Number.isNaN(at) ? null : at,
    });
  });
  return out;
}

/** The records back as a bundle, for the ones still waiting on her answer. */
export const writeBundle = (records: Bundled[]): string => records
  .map((r) => `#muchtoman ${r.sender}${r.at == null ? '' : ` ${new Date(r.at).toISOString()}`}\n${r.body}`)
  .join('\n');

// ---- enrichment: nothing below feeds the money above ----------------------------------------

const FEE_WORDS = ['کارمزد', 'هزینه'];
const REF_WORDS = ['پیگیری', 'رهگیری', 'مرجع', 'شماره سند', 'شناسه پرداخت'];
// «مرکز» is deliberately not here: its only use was اقتصاد نوین signing its own call centre.
const MERCHANT_WORDS = ['فروشگاه', 'پذیرنده', 'به نام', 'بنام'];
const WHITESPACE = /[\s\p{Z}]+/gu;

const digitsIn = (s: string): number => [...s].filter(isDigit).length;

/**
 * Some banks mask a tail ("۱۲۳****"); Saman prints the number in full ("829-800-1092308-1").
 * Each is tried only where a run of digits starts, by taking the character in front of it (Sms.kt
 * guards the same two): the same matches, linear where every digit of a long run once rescanned
 * the rest of it.
 */
const MASKED = /(?:^|[^0-9۰-۹٠-٩])([0-9۰-۹٠-٩]*\*{2,}[0-9۰-۹٠-٩]*)/;
const DASHED = /(?:^|[^0-9۰-۹٠-٩])([0-9۰-۹٠-٩]{2,}(?:-[0-9۰-۹٠-٩]+)+)/g;
function accountIn(text: string): string {
  const masked = MASKED.exec(text);
  if (masked) return masked[1];
  // A Jalali date written 1405-05-01 is digits and dashes too; an account number is longer.
  for (const m of text.matchAll(DASHED)) if (digitsIn(m[1]) >= 10) return m[1];
  return '';
}

/** What may stand between «حساب» and its number — Sms.kt `ACCOUNT_KIND`. */
const ACCOUNT_KIND = '(?:(?:به +)?شماره|شما|جاری|سپرده|پس ?انداز|قرض ?الحسنه|(?:کوتاه|بلند) ?مدت)';

/**
 * A figure a bank labels «حساب», or «سپرده»: the label, the words of ACCOUNT_KIND that describe it,
 * an optional colon, and digits on the same line.
 */
const ACCOUNT_NO = new RegExp(
  `((?:حساب|سپرده)(?:[^\\S\\n]*${ACCOUNT_KIND})*)[^\\S\\n]*:?[^\\S\\n]*([0-9۰-۹٠-٩*][0-9۰-۹٠-٩*./\\-]*)`, 'gu');

/** Which side of a transfer a labelled account is on: «از حساب», «به شماره حساب». */
const ACCOUNT_SIDE = /(?:^|\P{L})(به|از)\s*(?:شماره\s*)?$/u;

/** The one number in `numbers`, the same one printed whole and by its tail counted once. */
function oneOf(numbers: string[]): string {
  const all = [...new Set(numbers)];
  const whole = all.filter((n) => !all.some((o) => o !== n && o.endsWith(n)));
  return whole.length === 1 ? whole[0] : '';
}

/**
 * The account a message names, as the figure it labels «حساب» — whole where it is printed whole, its
 * last four digits where it is starred, blank when it names none, or two (Sms.kt `accountNoIn`).
 * Not accountIn, which takes a card mask or a starred reference as readily: never a «مانده حساب» or
 * «صورتحساب», never one written as money is, grouped in threes or followed by its unit, and never a
 * date. A label longer than the bare «حساب» is held to more, because it also introduces money.
 *
 * A message naming two accounts is about the one the money left when it says money left
 * (`moneyOut`), and the one it reached when it says money arrived; else it names none. One set apart
 * from the transfer — «حساب:…» at the head, «به حساب …» under it — is the account it is about, and a
 * «سپرده» beside a «حساب» is not.
 */
export function accountNoIn(text: string, moneyOut: boolean | null = null): string {
  const all: { account: boolean; side: string; no: string }[] = [];
  for (const m of text.matchAll(ACCOUNT_NO)) {
    // A letter in front makes the label part of another word: «صورتحساب» is not a «حساب».
    if (LETTER_LAST.test(before(text, m.index!))) continue;
    const run = m[2];
    const end = m.index! + m[0].length;
    const ahead = text.slice(Math.max(0, m.index! - 200), m.index!);
    const near = ahead.slice(-8);
    const line = ahead.slice(ahead.lastIndexOf('\n') + 1);
    const digits = digitsOf(run);
    const tail = text.slice(end, end + 8).split('\n')[0];
    if (BALANCE_WORDS.some((w) => near.includes(w)) || digits.length < 4) continue;
    if (m[1] !== 'حساب' && (BALANCE_WORDS.some((w) => line.includes(w)) ||
      near.includes('سود') || AMOUNT_WORDS.some((w) => near.includes(w)))) continue;
    if (run.includes('/') && digits.length < 9) continue;
    if (',،٬'.includes(tail[0] ?? '_') || UNIT_WORDS.some((w) => tail.includes(w))) continue;
    all.push({ account: m[1].startsWith('حساب'), side: ACCOUNT_SIDE.exec(ahead)?.[1] ?? '', no: run.includes('*') ? digits.slice(-4) : digits });
  }
  const named = all.some((n) => n.account) ? all.filter((n) => n.account) : all;
  const on = (side: string): string => oneOf(named.filter((n) => n.side === side).map((n) => n.no));
  return oneOf(named.map((n) => n.no)) || on('') || (moneyOut == null ? '' : on(moneyOut ? 'از' : 'به'));
}

/** Marks an account a bank names only by its card — Sms.kt `CARD_PREFIX`. */
export const CARD_PREFIX = 'card';

// A «بن کارت» alone may put its four digits on the line below — Sms.kt `CARD_NO` says why no other card may.
const CARD_NO = /(?:کارت[^\S\n]*:?[^\S\n]*|بن\s?کارت[^\S\n]*:?[^\S\n]*\n[^\S\n]*(?=[0-9۰-۹٠-٩]{4}[^\S\n]*(?:\n|$)))([0-9۰-۹٠-٩][0-9۰-۹٠-٩*\-]*)/gu;
/** «به کارت 9525», «از کارت 9295»: the other side of a transfer, someone else's card. */
const OTHER_SIDE = /(?:^|\P{L})(?:به|از)\s*$/u;

/**
 * The card a message names as `CARD_PREFIX` and its last four digits, for a message that names no
 * «حساب» — Sms.kt `cardNoIn`; blank when it names none, or two. صادرات sends a card's alerts as
 * «کارت:5915» with no account at all, and a card is usually an account of its own. Not the other
 * side of a transfer, and not a figure written the way money is: رفاه's «کارت2,870,000+».
 */
export function cardNoIn(text: string): string {
  const found = new Set<string>();
  for (const m of text.matchAll(CARD_NO)) {
    // A letter in front makes the label part of another word: «صورتحساب» is not a «حساب».
    if (LETTER_LAST.test(before(text, m.index!))) continue;
    const digits = digitsOf(m[1]);
    const end = m.index! + m[0].length;
    const tail = text.slice(end, end + 8).split('\n')[0];
    if (OTHER_SIDE.test(text.slice(0, m.index!)) || digits.length < 4) continue;
    if (',،٬'.includes(tail[0] ?? '_') || UNIT_WORDS.some((w) => tail.includes(w))) continue;
    found.add(CARD_PREFIX + digits.slice(-4));
  }
  return found.size === 1 ? [...found][0] : '';
}

/** The four digits an account goes by; a card is already no more than that — Sms.kt `accountTail`. */
export const accountTail = (no: string): string => (no.startsWith(CARD_PREFIX) ? no : no.slice(-4));

/** The whole number, where `no` is more than the tail an account goes by — Sms.kt `accountWhole`. */
export const accountWhole = (no: string): string => (no === accountTail(no) ? '' : no);

/** How an account's number reads under its bank's name: «حساب ۴۰۰۷», or «کارت ۵۹۱۵». Sms.kt `accountLabel`. */
export const accountLabel = (number: string): string =>
  number.startsWith(CARD_PREFIX) ? `کارت ${faDigits(number.slice(CARD_PREFIX.length))}` : `حساب ${faDigits(number)}`;

function instrumentOf(mask: string): Instrument {
  if (!mask) return 'unknown';
  if (mask.includes('*')) return 'card';
  // Sixteen digits is a card however it is punctuated; Iranian account numbers are shorter.
  return digitsIn(mask) >= 16 ? 'card' : 'account';
}

/** Most specific first: «پایانه فروش» beats «خرید», «کارت به کارت» beats the «انتقال» beside it. */
function channelOf(text: string): Channel {
  if (boxMove(text) != null) return 'box';
  if (text.includes('خودپرداز') || text.includes('atm')) return 'atm';
  if (text.includes('پایانه فروش') || text.includes('پایانه')) return 'pos';
  if (text.includes('کارت به کارت')) return 'card';
  if (text.includes('ساتنا')) return 'satna';
  if (text.includes('پایا')) return 'paya';
  if (text.includes('قبض')) return 'bill';
  if (text.includes('خرید')) return 'pos';
  if (text.includes('انتقال')) return 'transfer';
  // Last, because a fee named beside a purchase does not make the purchase a fee.
  if (FEE_WORDS.some((w) => text.includes(w))) return 'fee';
  return 'unknown';
}

/**
 * A fee named inside another transaction's message. It must name its own unit or be too big to
 * be a count: پاسارگاد's «کارمزد پیامک بانکی ۶ ماهه» is six months, not six Rial.
 */
function feeIn(text: string, fallback: number): number | null {
  const fee = figureAfter(text, FEE_WORDS);
  if (!fee || (fee.divisor == null && fee.value < 1000)) return null;
  return rialOf(fee, fallback);
}

function refIn(text: string): string {
  for (const word of REF_WORDS) {
    const at = text.indexOf(word);
    if (at < 0) continue;
    for (const m of text.slice(at + word.length).matchAll(NUMBER)) {
      if (m.index! > 24) break;
      if (digitsIn(m[0]) >= 6) return m[0];
    }
  }
  // Nothing unlabelled is a reference: خاورمیانه's bare "020/000016703" is the account number,
  // the same on every message, and read as one it hid real payments as copies of each other.
  return '';
}

/** The shop or terminal, cut at a colon, a line break or a digit run (a phone number, a terminal code). */
function merchantIn(text: string): string {
  for (const word of MERCHANT_WORDS) {
    const at = text.indexOf(word);
    if (at < 0) continue;
    const tail = text.slice(at + word.length).replace(/^[ :\-،]+/, '');
    let name = '';
    for (const c of tail) {
      if (c === '\n' || c === ':' || c === '،' || isDigit(c)) break;
      name += c;
    }
    name = name.trim();
    if (name.length >= 2) return name.replace(WHITESPACE, ' ');
  }
  return '';
}

export function parsePasted(body: string): Pasted {
  if (isOneTimeCode(body)) return NOTHING;
  const text = normalise(body);
  const fallback = fallbackDivisor(text);

  const balance = statedBalance(text);
  const deposit = statesDirection(text, IN_WORDS);
  const withdrawal = statesDirection(text, OUT_WORDS);
  const inWords = deposit ? IN_WORDS : [];
  const outWords = withdrawal ? OUT_WORDS : [];
  const signed = signedAmount(text);
  const found =
    signed ??
    figureAfter(text, AMOUNT_WORDS, { stopAt: BALANCE_WORDS }) ??
    figureAfter(text, inWords, { stopAt: BALANCE_WORDS }) ??
    figureAfter(text, outWords, { stopAt: BALANCE_WORDS }) ??
    // Nothing after the direction word, so the figure it refers to is the one in front of it: Blu
    // heads a deposit «دریافت پل», which names no direction at all, leaving «نشست» at the end of
    // the sentence as the only word that says which way the money went.
    figureBefore(text, inWords) ??
    figureBefore(text, outWords);
  // A pending transfer moves nothing yet; a مانده it states is still the balance.
  const amount = found && found.value >= MIN_MONEY_FIGURE && !PENDING.test(text) ? found : null;

  // Both or neither means the message did not say which way the money went, and guessing is how
  // a deposit becomes a withdrawal.
  const box = boxMove(text);
  const direction =
    amount == null ? null
    : signed ? (signed.plus ? 'in' : 'out')
    : box != null ? (box ? 'in' : 'out')
    : deposit && !withdrawal ? 'in'
    : withdrawal && !deposit ? 'out'
    : null;

  const mask = accountIn(text);
  // Which way the money went, for a message naming both sides of a transfer. «انتقال» says it moved,
  // not which way, so it settles nothing here.
  const leaves = statesDirection(text, OUT_WORDS.filter((w) => w !== 'انتقال'));
  const moneyOut = signed ? !signed.plus : leaves !== deposit ? leaves : null;
  const accountNo = accountNoIn(text, moneyOut) || cardNoIn(text);
  // An advert: whatever balance word it quoted, no money moved and no account was spoken of.
  if (amount == null && !mask && !accountNo && LINK.test(text)) return NOTHING;
  return {
    amountRial: amount ? rialOf(amount, fallback) : null,
    direction,
    balanceRial: balance ? rialOf(balance, fallback) : null,
    printedAt: printedStampIn(body),
    feeRial: feeIn(text, fallback),
    mask,
    instrument: instrumentOf(mask),
    merchant: merchantIn(text),
    refNo: refIn(text),
    channel: channelOf(text),
    unitPrinted: amount?.divisor === 1 ? 'toman' : amount?.divisor === 10 ? 'rial' : 'none',
    inferred: direction == null && balance != null && amount != null,
    accountNo: accountTail(accountNo),
    accountFull: accountWhole(accountNo),
  };
}
