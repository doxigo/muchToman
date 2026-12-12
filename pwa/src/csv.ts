/**
 * دفتر as a spreadsheet (Csv.kt) — the one file this app writes that is *not* sealed. Transactions
 * alone say nothing about what is left, so it opens with what each member has as it is made (the
 * hero's own lines, typed «موجودی») and every row carries the مانده its bank stated after it. The
 * rows are دفتر's rows (`ledgerRows`: duplicates out, a split payment as its parts, transfers in and
 * marked), never a second derivation; the file is what Excel needs to open Persian without asking —
 * UTF-8 with a BOM, CRLF lines, RFC 4180 quoting, Latin digits in the figures so a number lands as one.
 */
import type { AssetShareItem } from './data';
import { splitParts } from './edits';
import { faNumber } from './format';
import { jalaliDay, jalaliOf, tehranDay, tehranDayStart } from './jalali';
import type { LedgerEntry } from './model';
import { bankFa } from './sms';
import { ledgerCategoryFa, ledgerRows } from './timeline';

const HEADER = [
  'تاریخ', 'ساعت', 'مبلغ (ریال)', 'مبلغ (تومان)', 'موجودی (ریال)', 'موجودی (تومان)',
  'بانک', 'طرف حساب', 'دسته', 'یادداشت', 'نوع', 'صاحب تراکنش',
];

/** One member's دارایی for the «موجودی» lines: a `FamilyAssetView`, or hers built the same way. */
export interface CsvBalances { name: string; items: AssetShareItem[] }

const two = (n: number): string => String(n).padStart(2, '0');

/**
 * The whole file, BOM first: a line for each thing each of `balances` holds, stamped `now`, then one
 * line per row دفتر lists, in the order it lists them.
 */
export function ledgerCsv(entries: LedgerEntry[], balances: CsvBalances[] = [], now = Date.now()): string {
  const lines = [HEADER.map(csvText)];
  // Nothing moved, so no مبلغ: a figure there would be summed with the spending under it.
  for (const member of balances) {
    for (const item of member.items) {
      if (!Number.isFinite(item.toman)) continue;
      const rial = csvRial(item.toman);
      lines.push([csvDate(tehranDay(now)), csvClock(now), '', '', String(rial), csvToman(rial),
        csvText(item.name), '', '', '', 'موجودی', csvText(member.name)]);
    }
  }
  let previous = '';
  for (const e of ledgerRows(entries.filter((it) => !it.duplicate), 'ALL', [], '')) {
    const txn = e.txn;
    // As دفتر draws it: a message that did not say which way prints with the minus there, so it
    // does here — and its نوع stays blank rather than claim a side nobody read.
    const rial = txn.signedRial ?? (txn.amountRial == null ? null : -txn.amountRial);
    // The parts of a split payment sit together under the one message's ref, and the مانده that
    // message stated goes on the first of them, not once per part.
    const balance = txn.ref === previous ? null : txn.balanceRial;
    previous = txn.ref;
    lines.push([
      csvDate(txn.day),
      // A row entered from a bare date sits on its midnight; «00:00» would be a minute nobody recorded.
      txn.at === tehranDayStart(txn.day) ? '' : csvClock(txn.at),
      rial == null ? '' : String(rial),
      rial == null ? '' : csvToman(rial),
      balance == null ? '' : String(balance),
      balance == null ? '' : csvToman(balance),
      csvText(txn.sourceKind === 'manual' ? 'ورود دستی' : bankFa(txn.bank)),
      csvText(txn.merchant),
      csvText(ledgerCategoryFa(e)),
      csvText(e.note),
      e.transfer ? 'انتقال' : rial == null ? 'مانده' : txn.signedRial == null ? '' : rial < 0 ? 'خرج' : 'درآمد',
      csvText(e.ownerName),
    ]);
  }
  return '﻿' + lines.map((cells) => `${cells.join(',')}\r\n`).join('');
}

/** `muchtoman-1405-07-11.csv` — today in Tehran, Jalali, Latin digits. */
export function ledgerCsvName(now = Date.now()): string {
  const d = jalaliOf(tehranDay(now));
  return `muchtoman-${d.year}-${two(d.month)}-${two(d.day)}.csv`;
}

/** Rial ÷ 10, exactly: the decimal only when there is one, and never a digit rounded away. */
export function csvToman(rial: number): string {
  const m = Math.abs(rial);
  return `${rial < 0 ? '-' : ''}${Math.trunc(m / 10)}${m % 10 ? `.${m % 10}` : ''}`;
}

/**
 * A Toman value as whole Rial, cut and never rounded up (Csv.kt `csvRial`): settled at nine places
 * first, so a binary hair under a Rial she really has does not eat it.
 */
export const csvRial = (toman: number): number => Math.trunc(Number((toman * 10).toFixed(9)));

/**
 * A text cell. Merchant names and notes are somebody else's words, and a spreadsheet runs a cell
 * that starts with = + - @ as a formula, so those (and a leading tab or CR) get a leading ' and stay
 * text. Never applied to the figures, where a leading minus is the sign.
 */
export const csvText = (s: string): string => csvField(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

/** RFC 4180: quoted when it holds a comma, a quote, CR or LF, inner quotes doubled. */
export const csvField = (s: string): string => (/[,"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** One row of a spreadsheet export, read back to be typed in again (`readLedgerCsv`). */
export interface CsvRow { at: number; rial: number; merchant: string; categoryFa: string; note: string }

/** What a spreadsheet export holds that this ledger does not: `rows` to add, and why the rest stayed out. */
export interface CsvImport { rows: CsvRow[]; already: number; others: number; unread: number; privateRows: number }

/**
 * A file `ledgerCsv` wrote, read back for «ورود از اکسل» — null when it is not one (no تاریخ or
 * مبلغ (ریال) in its header). Only what moved money comes back, as rows she typed: a «موجودی» line
 * or a مانده with no مبلغ says what was, not what happened. A row whose side nobody read stays out
 * rather than be guessed, and a row under a name other than `myName` is another member's, theirs to
 * bring. Match against the retained ledger by parsed day, minute and Rial, counted so two real
 * coffees in one minute stay two. Csv.kt `readLedgerCsv`.
 */
export function readLedgerCsv(text: string, existing: LedgerEntry[], myName: string, paired = false): CsvImport | null {
  const records = csvRecords(text);
  const header = records[0];
  if (!header) return null;
  const col = (name: string): number => header.indexOf(name);
  const date = col('تاریخ'), amount = col('مبلغ (ریال)');
  if (date < 0 || amount < 0) return null;
  const clock = col('ساعت'), bank = col('بانک'), merchant = col('طرف حساب'), category = col('دسته'), note = col('یادداشت');
  const kind = col('نوع'), owner = col('صاحب تراکنش');
  const have = new Map<string, number>();
  const keyOf = (at: number, rial: number) => `${Math.floor(at / 60_000)}|${rial}`;
  for (const entry of existing) {
    if (entry.duplicate || entry.txn.ref.startsWith('f:')) continue;
    for (const { txn } of splitParts(entry)) {
      if (txn.signedRial == null) continue;
      const key = keyOf(txn.at, txn.signedRial);
      have.set(key, (have.get(key) ?? 0) + 1);
    }
  }
  const out: CsvImport = { rows: [], already: 0, others: 0, unread: 0, privateRows: 0 };
  for (const r of records.slice(1)) {
    const cell = (i: number): string => r[i] ?? '';
    if (!cell(amount)) continue;
    const day = csvDay(cell(date));
    const minute = csvMinute(cell(clock));
    const rial = /^-?\d{1,15}$/.test(cell(amount).trim()) ? Number(cell(amount)) : 0;
    if (day == null || minute == null || rial === 0 || (kind >= 0 && !cell(kind))) { out.unread++; continue; }
    const whose = csvUntext(cell(owner));
    if (whose && whose !== myName.trim()) { out.others++; continue; }
    const at = tehranDayStart(day) + minute * 60_000;
    const key = keyOf(at, rial);
    const left = have.get(key) ?? 0;
    if (left > 0) { have.set(key, left - 1); out.already++; continue; }
    // A manual row is shared. Never turn a private bank row into one in a household.
    const from = csvUntext(cell(bank)).trim();
    if (paired && from !== 'ورود دستی') { out.privateRows++; continue; }
    out.rows.push({
      at,
      rial,
      merchant: csvUntext(cell(merchant)) || (from === 'ورود دستی' ? '' : from),
      categoryFa: csvUntext(cell(category)),
      note: csvUntext(cell(note)),
    });
  }
  return out;
}

/** What «ورود از اکسل» did, in words: what was added, then why anything else was not. */
export function csvImportFa(read: CsvImport): string {
  return [
    read.rows.length ? `${faNumber(read.rows.length)} تراکنش به دفتر اضافه شد.`
      : read.privateRows ? 'تراکنشی اضافه نشد.' : 'تراکنش تازه‌ای توی این فایل نبود.',
    read.privateRows ? `${faNumber(read.privateRows)} ردیف بدون برچسب «ورود دستی» وارد نشد تا اطلاعات بانکی با خانواده به اشتراک گذاشته نشه.` : null,
    read.already ? `${faNumber(read.already)} تاش از قبل توی دفتر بود.` : null,
    read.others ? `${faNumber(read.others)} تاش به اسم کس دیگه‌ای بود.` : null,
    read.unread ? `${faNumber(read.unread)} تاش خونده نشد.` : null,
  ].filter((s) => s != null).join(' ');
}

/** RFC 4180 back into cells: BOM dropped, CRLF or bare LF, quotes undoubled. */
export function csvRecords(text: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = text.startsWith('\uFEFF') ? 1 : 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    // A CR in a cell is always quoted (csvField), so one out here ends a line.
    else if (c === '\n') { row.push(cell); cell = ''; records.push(row); row = []; } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); records.push(row); }
  return records;
}

/** `csvText` undone: the ' that kept a formula a formula comes off. */
const csvUntext = (s: string): string => (/^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s);

/** `1405/07/11` back to its day, or null when it names none. */
function csvDay(s: string): number | null {
  const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = jalaliDay(y, mo, d);
  const back = jalaliOf(day);
  return back.year === y && back.month === mo && back.day === d ? day : null;
}

/** `14:03` as minutes past midnight; blank is a row entered from a bare date, on its midnight. */
function csvMinute(s: string): number | null {
  if (!s.trim()) return 0;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const [h, mi] = [Number(m[1]), Number(m[2])];
  return h < 24 && mi < 60 ? h * 60 + mi : null;
}

function csvDate(day: number): string {
  const d = jalaliOf(day);
  return `${d.year}/${two(d.month)}/${two(d.day)}`;
}

function csvClock(at: number): string {
  const since = at - tehranDayStart(tehranDay(at));
  return `${two(Math.trunc(since / 3_600_000))}:${two(Math.trunc(since / 60_000) % 60)}`;
}

/** Handed to the browser as a download — iOS Safari passes it to the share sheet. backup.ts's way. */
export function downloadLedgerCsv(entries: LedgerEntry[], balances: CsvBalances[] = []): void {
  const url = URL.createObjectURL(new Blob([ledgerCsv(entries, balances)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = ledgerCsvName();
  document.body.append(a); a.click(); a.remove();
  // Revoked late: Safari starts the download after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
