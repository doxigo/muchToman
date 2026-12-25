/**
 * The activity timeline — what happened, grouped by the day it happened in Tehran (Timeline.kt).
 * The «دفتر» tab, one transaction's page, the review deck, and the two sheets they open.
 *
 * Every row traces back to the message it came from, because "every number can be traced back
 * to a transaction" is either true of every row on the screen or it is not true at all.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import './timeline.css';
import { bankOfKey, useLedger, ledger } from './derived';
import type { LedgerView } from './derived';
import { categoriseAll, categorise, deleteTxn, learnSimilarNow, restoreTxn, setNote } from './ledger';
import { editable, splitParts, splittable } from './edits';
import { SplitPanel, TxnActs } from './editsUi';
import { chosenRows, dayPick, foundTotalFa, pickSummary, toggleDay, togglePick } from './selection';
import type { DayPick } from './selection';
import { SelectBar, setPicked, useHold, usePicked } from './selectionUi';
import { autoFilePlan } from './filing';
import { CAT_INSTALMENT, MAX_NOTE_CHARS, categoryChoices, noteSuggestions } from './rules';
import type { NoteUse } from './rules';
import { bankFa } from './sms';
import { accountLabel } from './paste';
import { BankLogo } from './logos';
import { searchFold } from './catalog';
import { CategoryIcon, customGlyphs, glyphOf, hueCss } from './categoryIcon';
import type { CategoryGlyph } from './categoryIcon';
import { CategoryGrid } from './categoryGrid';
import { InstallmentLinkRow, WorthItCard, openInstallmentLink } from './budgetUi';
import { installmentPaidBy, installmentPayable, isBill } from './installments';
import { isLoanCategory, loanLinkable } from './loans';
import { LoanLinkRow, openLoanLink } from './loansUi';
import { largeSpendThreshold, worthItAnswers, worthItCandidates } from './goals';
import { readPlans, answerWorthIt } from './plans';
import { currentMonthReport, reportMonthOf } from './reports';
import { tehranDay, tehranDayStart } from './jalali';
import {
  bidi, faCompact, faDay, faDayMoment, faMoment, faNumber, faShare, faSignedCompact, faSignedParts, faWordsToman, ledgerAmountParts, tomanOf, moneyUnit,
} from './format';
import { closePage, closeSheet, openPage, openSheet, registerPage, registerSheet, registerTab, showNotice } from './nav';
import { dataVersion, pref, row, rows } from './state';
import { CheckMark, SearchMark } from './icons';
import { HeroPanel, PillButton, Said, Screen, ScreenTitle, Sheet, SheetLabel, SheetTitle, SegmentedChoice, SignedFigure, SuggestionStrip, Switch, TitleAddButton, amountMin } from './ui';
import type { Category, LedgerEntry, Txn } from './model';

// ---- words ------------------------------------------------------------------------------------

/**
 * What one transaction is called wherever it is named on its own: the merchant, or the bank that
 * reported it when the message named nobody. One function, so the row, the hero and the deck can
 * never call the same thing two different names.
 */
export function txnTitleFa(txn: Txn): string {
  return txn.merchant.trim() || (txn.sourceKind === 'manual' ? 'مورد دستی' : bankFa(txn.bank));
}

/** What the row prints on its category line — the transfer override included, so a search for
 * «انتقال» finds what a search of the visible words should find. */
export const ledgerCategoryFa = (entry: LedgerEntry): string =>
  entry.split?.length ? entry.split.map((p) => p.categoryFa).join('، ') : ledgerMarkFa(entry);

/** The one category whose mark the row wears — a split row's biggest part. */
export const ledgerMarkFa = (entry: LedgerEntry): string =>
  entry.transfer ? 'انتقال بین حساب‌ها' : entry.categoryFa;

/**
 * Does this row answer to what she typed? Searched over what the row shows — title, category line,
 * note, the bank behind it, whose it is, the bank's reference — and over the amount's Rial digits,
 * which contain the Toman digits as a prefix, so either way she remembers the figure lands.
 */
export function matchesLedgerSearch(entry: LedgerEntry, query: string): boolean {
  const q = searchFold(query);
  return !q || searchableText(entry).includes(q) || amountMatches(entry, q.replace(/[^0-9]/g, ''));
}

function searchableText(entry: LedgerEntry, fold = searchFold): string {
  const bank = entry.txn.sourceKind === 'manual' ? '' : bankFa(entry.txn.bank);
  return [txnTitleFa(entry.txn), ledgerCategoryFa(entry), entry.note, bank, entry.ownerName, entry.txn.refNo]
    .map((field) => field ? fold(field) : '').join('\0');
}

const amountMatches = (entry: LedgerEntry, digits: string) =>
  digits !== '' && entry.txn.amountRial != null && String(entry.txn.amountRial).includes(digits);

/**
 * What a start leaves out of دفتر and where it comes back. The room's name is held together with a
 * word joiner, so «وضعیت» and «دفتر» never land on two lines of a centred note.
 */
export const setAsideFa = (startsOn: number): string =>
  `تراکنش‌های قبل از ${reportMonthOf(startsOn).fa} کنار گذاشته شدن؛ از «وضعیت ⁠دفتر» توی تنظیمات برمی‌گردن.`;

/**
 * Which side of the ledger she is looking at. A transfer leg is neither income nor spending, and a
 * row with no amount is a stated balance — both appear under «همه» and nowhere else.
 */
export type Lens = 'ALL' | 'INCOME' | 'EXPENSE';
const LENSES: Lens[] = ['ALL', 'INCOME', 'EXPENSE'];
const LENS_FA: Record<Lens, string> = { ALL: 'همه', INCOME: 'درآمد', EXPENSE: 'خرج' };
const LENS_EMPTY_FA: Record<Lens, string> = { ALL: '', INCOME: 'هنوز درآمدی ثبت نشده', EXPENSE: 'هنوز خرجی ثبت نشده' };
function lensMatches(lens: Lens, entry: LedgerEntry): boolean {
  if (lens === 'ALL') return true;
  if (entry.transfer) return false;
  const signed = entry.txn.signedRial;
  if (signed == null) return false;
  return lens === 'INCOME' ? signed > 0 : signed < 0;
}

/**
 * The rows دفتر lists (Timeline.kt `ledgerRows`). A split row is listed as its parts — each its own
 * category, mark and figure, the way every total already counts it — so a payment that bought two
 * things is two rows, each narrowed on its own. A part still opens the one transaction behind it.
 */
export function ledgerRows(
  entries: LedgerEntry[], lens: Lens, filter: readonly string[], query: string,
  /** A [memberPicks] id, '' for everyone; an [accountPicks] id — a `txn.accountId` — '' for every account. */
  member = '', account = '',
): LedgerEntry[] {
  return new LedgerSearch(entries).rows(lens, filter, query, member, account);
}

export class LedgerSearch {
  private parts: LedgerEntry[];
  private text: string[] = [];

  constructor(entries: LedgerEntry[]) { this.parts = entries.flatMap(splitParts); }

  rows(lens: Lens, filter: readonly string[], query: string, member = '', account = ''): LedgerEntry[] {
    const q = searchFold(query);
    const digits = q.replace(/[^0-9]/g, '');
    if (lens === 'ALL' && !filter.length && !member && !account && !q) return this.parts;
    // Bank names, categories and merchants repeat. Bound the cache for unique notes and reference numbers.
    const folded = new Map<string, string>();
    const fold = (field: string) => {
      const known = folded.get(field);
      if (known !== undefined) return known;
      const value = searchFold(field);
      if (folded.size < 256) folded.set(field, value);
      return value;
    };
    return this.parts.filter((e, i) => lensMatches(lens, e) &&
      (!filter.length || filter.includes(e.categoryId)) &&
      (!member || e.ownerMemberId === member) && (!account || e.txn.accountId === account) &&
      (!q || (this.text[i] ??= searchableText(e, fold)).includes(q) || amountMatches(e, digits)));
  }
}

/** One way to narrow دفتر beside the categories: whose rows or which account's (Timeline.kt `LedgerPick`). */
export interface LedgerPick { id: string; label: string; avatar?: string; bank?: string }

/** Persian alphabetical, as the bank picker in settings sorts: «پ» before «ت», «ک» before «ل». */
const byUnits = (a: string, b: string): number => a.localeCompare(b, 'fa');

/**
 * Whose rows دفتر can narrow to (Timeline.kt `memberPicks`): every member who owns a row here, hers
 * first. Empty on a ledger of one, and where only one member has anything here — a choice of one is
 * no choice.
 */
export function memberPicks(entries: LedgerEntry[], mineId: string): LedgerPick[] {
  const seen = new Map<string, LedgerPick>();
  for (const e of entries) {
    if (e.ownerName.trim() && !seen.has(e.ownerMemberId)) seen.set(e.ownerMemberId, { id: e.ownerMemberId, label: e.ownerName, avatar: e.ownerAvatar });
  }
  const picks = [...seen.values()].sort((a, b) => Number(a.id !== mineId) - Number(b.id !== mineId) || byUnits(a.label, b.label));
  return picks.length > 1 ? picks : [];
}

/**
 * Which accounts دفتر can narrow to, as the bank sheet tells them apart (Timeline.kt `accountPicks`):
 * one bank's accounts carry their number only when the bank has more than one here, read off
 * [numbers] (the sheet's own, by key) and then off the key. Another member's rows are keyed
 * `family:<member>:<BANK>` and say whose they are; a hand-entered row on no account is on none.
 * Hers first; empty unless there are at least two.
 */
export function accountPicks(entries: LedgerEntry[], numbers: ReadonlyMap<string, string>): LedgerPick[] {
  const names = new Map(entries.map((e) => [e.ownerMemberId, e.ownerName]));
  const accounts = [...new Set(entries.map((e) => e.txn.accountId))].flatMap((key) => {
    const parts = key.split(':');
    const family = parts[0] === 'family' && parts.length === 3;
    const bank = family ? parts[2] : parts[0];
    if (bank === 'MANUAL') return [];
    return [{
      key, bank,
      owner: family ? names.get(parts[1]) ?? '' : '',
      number: family ? '' : numbers.get(key) || (parts[1] ?? ''),
    }];
  });
  const picks = accounts.map((a) => {
    const siblings = accounts.filter((o) => o.bank === a.bank && o.owner === a.owner).length;
    const label = bankFa(a.bank) + (siblings > 1 && a.number ? `، ${accountLabel(a.number)}` : '') + (a.owner ? ` ${a.owner}` : '');
    return { owner: a.owner, pick: { id: a.key, label, bank: a.bank } };
  }).sort((a, b) => Number(a.owner !== '') - Number(b.owner !== '') || byUnits(a.pick.label, b.pick.label))
    .map((a) => a.pick);
  return picks.length > 1 ? picks : [];
}

/**
 * What a filtered ledger with nothing left says (Timeline.kt `filterEmptyFa`): whose and which
 * account in the row's own «از …»; the categories alone keep the plain line.
 */
export function filterEmptyFa(member: string | null, account: string | null): string {
  if (member && account) return `از ${member} توی ${account} چیزی اینجا نیست`;
  if (member) return `از ${member} چیزی اینجا نیست`;
  if (account) return `از ${account} چیزی اینجا نیست`;
  return 'با این فیلتر چیزی اینجا نیست';
}

/** Everything the app knows about one transaction that is not its figure — one list for the page and the deck. */
function transactionDetails(entry: LedgerEntry): Array<[string, string]> {
  const txn = entry.txn;
  const out: Array<[string, string]> = [['نوع', txn.direction === 'in' ? 'واریز' : txn.direction === 'out' ? 'برداشت' : 'نامشخص']];
  if (entry.ownerName.trim()) out.push(['صاحب تراکنش', entry.ownerName]);
  if (entry.categoryEditorName.trim()) out.push(['دسته‌بندی توسط', entry.categoryEditorName]);
  if (entry.edited) out.push(['ویرایش', 'نوع، مبلغ یا تاریخش دستی اصلاح شده']);
  // The hero says «امروز»; the written-out date and its minute belong here. «زمان ثبت» is a
  // different fact: the stamp the bank printed, often a bare date.
  out.push(['تاریخ', faMoment(txn.at, txn.day)]);
  out.push(['ثبت شده از', txn.sourceKind === 'manual' ? 'ورود دستی' : bankFa(txn.bank)]);
  // A typed row on a bank she keeps by hand moved that bank's figure; which one is stated.
  if (txn.ref.startsWith('m:') && txn.accountId !== 'MANUAL') out.push(['حساب', bankFa(bankOfKey(txn.accountId))]);
  if (txn.printedAt.trim()) out.push(['زمان ثبت', bidi(txn.printedAt)]);
  if (txn.mask.trim()) out.push(['کارت یا حساب', bidi(txn.mask)]);
  if (txn.refNo.trim()) out.push(['شماره پیگیری', bidi(txn.refNo)]);
  if (txn.balanceRial != null) out.push(['مانده بعد از تراکنش', bidi(`${faCompact(tomanOf(txn.balanceRial))} ${moneyUnit()}`)]);
  if (txn.feeRial != null && txn.feeRial > 0) out.push(['کارمزد', bidi(`${faCompact(tomanOf(txn.feeRial))} ${moneyUnit()}`)]);
  return out;
}

/**
 * The message the row was read out of, or the reason it is not here. `txn.ownerMemberId` (not the
 * entry's) is blank unless the row arrived from somebody else's device — the only case where the
 * body genuinely is not here. A pasted body is in memory, so there is no «still reading» state.
 */
function sourceText(entry: LedgerEntry): string {
  if (entry.txn.sourceKind === 'manual') return 'این مورد دستی ثبت شده.';
  if (entry.txn.ownerMemberId.trim()) return `متن خام پیامک فقط روی گوشی ${entry.ownerName.trim() || 'صاحب تراکنش'} نگه داشته می‌شه.`;
  return row('sources', entry.txn.srcHash)?.body || 'متن پیامک اصلی پیدا نشد.';
}

/**
 * What «از این به بعد» will actually key on, in her words: a merchant when the message named one,
 * otherwise the sender, bank and channel together — a far wider net, and «همیشه» must never be a
 * surprise afterwards.
 */
function learnedRule(txn: Txn): string {
  if (txn.merchant.trim()) {
    return `«از این به بعد» یعنی هر تراکنش دیگه‌ای از «${txn.merchant}» هم خودکار همین دسته می‌شه، و مشابه‌های قبلی هم اصلاح می‌شن.`;
  }
  const kind = txn.direction === 'in' ? 'واریزهای' : txn.direction === 'out' ? 'برداشت‌های' : 'تراکنش‌های';
  return `این پیامک اسم فروشنده نداره، پس «از این به بعد» روی ${kind} شبیه این از ${bankFa(txn.bank)} اعمال می‌شه، و مشابه‌های قبلی هم اصلاح می‌شن.`;
}

// ---- shared state and lookups -------------------------------------------------------------------

/** The page of one transaction, by ref — the one way in, so nobody else spells the prop. */
export const openTxn = (ref: string): void => openPage('txn', { txnRef: ref });

/**
 * The Tehran day it is right now, kept true across midnight: a timer to the next midnight, and a
 * recheck when the page is shown again — a phone asleep at midnight fires late.
 */
export function useTehranDay(): number {
  const [day, setDay] = useState(() => tehranDay(Date.now()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (): void => {
      clearTimeout(timer);
      const now = Date.now();
      setDay(tehranDay(now));
      // The floor is for a clock yanked backwards, where an instant re-fire would spin.
      timer = setTimeout(arm, Math.max(tehranDayStart(tehranDay(now) + 1) - now, 1000));
    };
    arm();
    const shown = (): void => { if (document.visibilityState === 'visible') arm(); };
    document.addEventListener('visibilitychange', shown);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', shown); };
  }, []);
  return day;
}

/**
 * A page opens at its own top and hands back the screen under it where she left it: the window's
 * scroll is shared by every tab and page, so without this a transaction opened from two hundred
 * rows down would open two hundred rows down, and the ledger would come back at the top.
 */
export function usePageTop(): void {
  useLayoutEffect(() => {
    const was = scrollY;
    scrollTo(0, 0);
    // After the commit that shows the screen underneath again, before it paints.
    return () => queueMicrotask(() => scrollTo(0, was));
  }, []);
}

/** The marks she gave her categories, once per derived view rather than once per row. */
const glyphMemo = new WeakMap<LedgerView, Record<string, CategoryGlyph>>();
export function glyphsOf(view: LedgerView): Record<string, CategoryGlyph> {
  let glyphs = glyphMemo.get(view);
  if (!glyphs) glyphMemo.set(view, (glyphs = customGlyphs(view.managedCategories)));
  return glyphs;
}

/**
 * Which categories she has narrowed the ledger to, and whose and which account's rows ('' for all)
 * — session state, like the lens: a filter that survived a week would be a week of «where did my
 * money go». Held here rather than in the screen because the sheet that edits it lives in the sheet
 * slot, and every tap there lands live.
 */
interface LedgerFilter { cats: readonly string[]; member: string; account: string }
let ledgerFilter: LedgerFilter = { cats: [], member: '', account: '' };
const filterListeners = new Set<() => void>();
function setFilter(next: Partial<LedgerFilter>): void {
  ledgerFilter = { ...ledgerFilter, ...next };
  for (const l of filterListeners) l();
}
const clearFilter = (): void => setFilter({ cats: [], member: '', account: '' });
function useLedgerFilter(): LedgerFilter {
  const [, set] = useState(0);
  useEffect(() => {
    const l = (): void => set((n) => n + 1);
    filterListeners.add(l);
    return () => { filterListeners.delete(l); };
  }, []);
  return ledgerFilter;
}

/**
 * The members and accounts on offer, and the picks that still are — a pick no longer on offer (the
 * household down to one, an account's rows gone) narrows nothing rather than hiding rows behind a
 * choice the sheet no longer shows. One function for the screen and its sheet.
 */
function picksOf(everything: LedgerEntry[], view: LedgerView, f: LedgerFilter) {
  const members = memberPicks(everything, view.mineId);
  const accounts = accountPicks(everything, new Map(view.bankAccounts.map((a) => [a.key, a.number])));
  return {
    members, accounts,
    member: members.find((m) => m.id === f.member) ?? null,
    account: accounts.find((a) => a.id === f.account) ?? null,
  };
}

/** Every category the ledger actually holds rows under, in the picker's order — no dead options. */
function filterOptionsOf(everything: LedgerEntry[], view: LedgerView): Array<[string, string]> {
  const parts = everything.flatMap((e) => [e, ...splitParts(e)]);
  const used = new Set(parts.map((e) => e.categoryId));
  const known = view.categories.filter((c) => used.has(c.id));
  const knownIds = new Set(known.map((c) => c.id));
  const leftover = [...used].filter((id) => !knownIds.has(id))
    .map((id): [string, string] => [id, parts.find((e) => e.categoryId === id)!.categoryFa]);
  return [...known.map((c): [string, string] => [c.id, c.nameFa]), ...leftover];
}

// ---- دفتر ---------------------------------------------------------------------------------------

function TimelineScreen() {
  const view = useLedger();
  const today = useTehranDay();
  const [lens, setLens] = useState<Lens>('ALL');
  const f = useLedgerFilter();
  const filter = f.cats;
  // Two states: closing the field must not silently drop the narrowing — the line under the
  // controls is what names it.
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  // «Nothing here at all» and «nothing on this side» are different facts with different answers.
  const everything = useMemo(() => view.entries.filter((e) => !e.duplicate), [view.entries]);
  const { members, accounts, member, account } = useMemo(() => picksOf(everything, view, f), [everything, view, f]);
  // By id: the picks are rebuilt whenever the ledger is, and a sync landing must not scroll her to the top.
  const memberId = member?.id ?? '';
  const accountId = account?.id ?? '';
  const index = useMemo(() => new LedgerSearch(everything), [everything]);
  const visible = useMemo(() => index.rows(lens, filter, query, memberId, accountId),
    [index, lens, filter, query, memberId, accountId]);
  const pages = useMemo(() => timelinePages(visible), [visible]);
  // What the narrowing adds up to. A side of the ledger alone is not one: دخل و خرج has that figure.
  const narrowing = query.trim() !== '' || filter.length > 0 || member != null || account != null;
  const found = useMemo(() => (narrowing ? foundTotalFa(visible, today) : null), [visible, narrowing, today, dataVersion()]);
  const waiting = view.review.length;

  // The rows she is holding on to (selectionUi.tsx). Read off every row, so no search or filter
  // unpicks one; the mode is nothing more than there being a pick.
  const picks = usePicked();
  const chosen = useMemo(() => chosenRows(everything, picks), [everything, picks]);
  const selecting = chosen.length > 0;
  // A pick whose row has gone — deleted on another phone, set aside by a new start — goes with it.
  useEffect(() => { if (chosen.length !== picks.size) setPicked(new Set(chosen.map((e) => e.txn.ref))); }, [chosen, picks]);
  const summary = useMemo(() => {
    if (!selecting) return null;
    const plans = readPlans(view.allEntries, view.entries).installments;
    return pickSummary(chosen, new Set(visible.map((e) => e.txn.ref)),
      (ref) => view.loanLinks.has(ref) || installmentPaidBy(ref, plans) != null);
  }, [chosen, visible, view, selecting, dataVersion()]);
  const toggle = (ref: string): void => setPicked(togglePick(picks, ref));

  // The newest of what she just asked for, not wherever the old offset landed — but only once she
  // actually narrowed something; the first pass is the tab coming back with its place kept.
  const narrowed = useRef(false);
  useEffect(() => {
    if (!narrowed.current) narrowed.current = true;
    else if (visible.length) scrollTo(0, 0);
  }, [lens, filter, query, memberId, accountId]);

  const filterNames = filter.length
    ? filterOptionsOf(everything, view).filter(([id]) => filter.includes(id)).map(([, name]) => name).join('، ')
    : '';
  const filterWord = members.length || accounts.length ? 'فیلتر' : 'دسته‌ها';
  const picked = filter.length + (member ? 1 : 0) + (account ? 1 : 0);

  return (
    <Screen>
      {/* Pinned: a filter she cannot see is a filter she forgets she set, and on this screen
          that reads as money gone missing. */}
      <div class="ledger-top">
        <div class={`title-line ledger-head${waiting > 0 ? ' crowded' : ''}`}>
          <ScreenTitle>دفتر</ScreenTitle>
          <TitleAddButton word="تراکنش" label="تراکنش دستی" onClick={() => openSheet('manualTxn')} />
          <PasteButton />
          {waiting > 0 && <button type="button" class="pill primary ledger-pill" onClick={() => openPage('deck')}>{`مرور ${faNumber(waiting)} مورد`}</button>}
        </div>
        {everything.length > 0 && (
          <>
            <div class="ledger-controls">
              <div class="grow">
                <SegmentedChoice options={LENSES} selected={lens} label={(l) => LENS_FA[l]} onSelect={setLens} fontSize={14} />
              </div>
              <button type="button" class={`ledger-disc${searching || query.trim() ? ' active' : ''}`} aria-label="جستجو"
                aria-pressed={searching} onClick={() => setSearching(!searching)}>
                <SearchMark />
              </button>
              {/* «دسته‌ها» while categories are all its sheet holds; «فیلتر» once it also asks whose and which account. */}
              <button type="button" class={`pill ledger-pill${picked ? ' active' : ''}`} onClick={() => openSheet('categoryFilter')}>
                {/* «(۱)», as «اعضای خانواده (۲)» counts: a «•» is the size of «۰», and «فیلتر • ۱» read as «۱۰». */}
                {picked ? `${filterWord} (${faNumber(picked)})` : filterWord}
              </button>
            </div>
            {searching && <SearchField query={query} onQuery={setQuery} />}
            {query.trim() && <NarrowedLine words={`فقط نتیجه‌های «${bidi(query.trim())}»`} onClear={() => setQuery('')} />}
            {member && <NarrowedLine words={`فقط مال ${member.label}`} onClear={() => setFilter({ member: '' })} />}
            {account && <NarrowedLine words={`فقط ${account.label}`} onClear={() => setFilter({ account: '' })} />}
            {filter.length > 0 && <NarrowedLine words={`فقط ${filterNames}`} onClear={() => setFilter({ cats: [] })} />}
            {found && <p class="ledger-found">{found}</p>}
          </>
        )}
      </div>

      {everything.length === 0 ? <EmptyLedger startsOn={view.health.startsOn} />
        : !visible.length ? (
          // The words first: they are the narrowing she touched last.
          query.trim() ? <Answer title={`برای «${bidi(query.trim())}» چیزی پیدا نشد`} action="پاک کردن جستجو" onAction={() => setQuery('')} />
            // Whose, which account and which categories are one sheet, so one answer that clears it.
            : filter.length || member || account
              ? <Answer title={filterEmptyFa(member?.label ?? null, account?.label ?? null)} action="پاک کردن فیلتر" onAction={clearFilter} />
              : <Answer title={LENS_EMPTY_FA[lens]} action="همه رو نشون بده" onAction={() => setLens('ALL')} />
        ) : (
          <div class={`ledger-list${selecting ? ' selecting' : ''}`}>
            <TimelineWindow key={JSON.stringify([lens, filter, query, memberId, accountId])}
              pages={pages} picks={picks} selecting={selecting} today={today} toggle={toggle} startsOn={view.health.startsOn} />
          </div>
        )}
      {summary && <SelectBar summary={summary} />}
    </Screen>
  );
}

interface DayPart { day: number; header: LedgerEntry[] | null; rows: LedgerEntry[] }
const PAGE_ROWS = 48;

/** A day can span pages. Its total and selection always cover all of its matches. */
export function timelinePages(visible: LedgerEntry[]): DayPart[][] {
  const days = new Map<number, LedgerEntry[]>();
  for (const e of visible) {
    const list = days.get(e.txn.day);
    if (list) list.push(e); else days.set(e.txn.day, [e]);
  }
  const pages: DayPart[][] = [];
  let page: DayPart[] = [];
  let space = 0;
  for (const [day, entries] of [...days].sort((a, b) => b[0] - a[0])) {
    for (let i = 0; i < entries.length;) {
      if (!space) {
        pages.push(page = []);
        space = PAGE_ROWS;
      }
      const rows = entries.slice(i, i + space);
      page.push({ day, header: i ? null : entries, rows });
      i += rows.length;
      space -= rows.length;
    }
  }
  return pages;
}

interface TimelineActions {
  picks: ReadonlySet<string>; selecting: boolean; today: number; toggle: (ref: string) => void;
}

function TimelineWindow({ pages, startsOn, ...actions }: TimelineActions & { pages: DayPart[][]; startsOn: number }) {
  const [limit, setLimit] = useState(1);
  const more = useRef<HTMLButtonElement>(null);
  const hasMore = limit < pages.length;
  useEffect(() => {
    const button = more.current;
    if (!button || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setLimit(limit + 1);
    }, { rootMargin: '700px' });
    observer.observe(button);
    return () => observer.disconnect();
  }, [limit, hasMore]);

  return <>
    {pages.slice(0, limit).map((page, i) => <TimelinePage key={i} parts={page} {...actions} />)}
    {hasMore ? (
      <button ref={more} type="button" class="pill ledger-pill" onClick={() => setLimit(limit + 1)}>تراکنش‌های بیشتر</button>
    ) : startsOn > 0 && <p class="ledger-aside">{setAsideFa(startsOn)}</p>}
  </>;
}

function TimelinePage({ parts, picks, selecting, toggle, today }: TimelineActions & { parts: DayPart[] }) {
  const host = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = host.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setHeight(0);
      else if (!el.contains(document.activeElement) && entry.boundingClientRect.height) {
        setHeight(entry.boundingClientRect.height);
      }
    }, { rootMargin: '1000px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return <div ref={host} style={height ? { height } : undefined}>
    {!height && parts.map(({ day, header, rows }) => {
      const refs = selecting && header ? header.map((e) => e.txn.ref) : [];
      return (
        <section key={day}>
          {header && <DayHeading day={day} today={today} rows={header}
            pick={selecting ? { state: dayPick(picks, refs), toggle: () => setPicked(toggleDay(picks, refs)) } : undefined} />}
          {rows.map((e) => (
            <TimelineRow key={e.txn.ref + ':' + e.categoryId} entry={e} picked={selecting ? picks.has(e.txn.ref) : undefined}
              onHold={() => toggle(e.txn.ref)} onClick={() => (selecting ? toggle(e.txn.ref) : openTxn(e.txn.ref))} />
          ))}
        </section>
      );
    })}
  </div>;
}

/** The browser's one door the phone does not need: a bank message she pastes, since nothing here can read her inbox. */
function PasteButton() {
  return (
    <button type="button" class="pill ledger-pill add paste" aria-label="پیامک" onClick={() => openSheet('pasteSms')}>
      <MessageMark />
      <span class="word">پیامک</span>
    </button>
  );
}

/** A speech bubble in the one pen the plus and the magnifier are drawn with. */
function MessageMark() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" aria-hidden="true" style={{ flex: 'none', display: 'block' }}>
      <path fill="none" stroke="var(--primary)" stroke-width={2.6} stroke-linecap="round" stroke-linejoin="round"
        d="M4 6.5a2.5 2.5 0 0 1 2.5-2.5h11a2.5 2.5 0 0 1 2.5 2.5v7a2.5 2.5 0 0 1-2.5 2.5h-6.5l-5 4v-4a2.5 2.5 0 0 1-2-2.5z" />
    </svg>
  );
}

function SearchField({ query, onQuery }: { query: string; onQuery: (q: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  // She opened it to type, so the caret goes where the typing goes.
  useEffect(() => { input.current?.focus(); }, []);
  return (
    <label class="field ledger-search">
      <input ref={input} enterKeyHint="search" value={query} placeholder="جستجو…" aria-label="جستجوی دفتر"
        onInput={(e) => onQuery((e.currentTarget as HTMLInputElement).value)} />
    </label>
  );
}

/** One narrowing named where it acts, with the one-tap way back beside the sentence it undoes. */
function NarrowedLine({ words, onClear }: { words: string; onClear: () => void }) {
  return (
    <div class="narrowed">
      <p class="grow">{words}</p>
      <PillButton label="پاک کردن" onClick={onClear} />
    </div>
  );
}

/** A narrowing that matched nothing — never «the ledger is empty», and always the way back. */
function Answer({ title, action, onAction }: { title: string; action: string; onAction: () => void }) {
  return (
    <div class="ledger-answer">
      <p class="strong">{title}</p>
      <PillButton label={action} onClick={onAction} />
    </div>
  );
}

/**
 * Nothing to show. When that is because of where she started the ledger it says so; otherwise it
 * says how a browser ledger fills — pasting, since nothing here reads her messages.
 */
function EmptyLedger({ startsOn }: { startsOn: number }) {
  return (
    <div class="ledger-answer">
      <p class="strong">{startsOn > 0 ? `از ${reportMonthOf(startsOn).fa} به بعد هنوز تراکنشی نیست` : 'هنوز هیچ تراکنشی نیست'}</p>
      <p class="muted small">
        {startsOn > 0 ? setAsideFa(startsOn) : 'پیامک بانکت رو کپی کن و با «پیامک» همین بالا بچسبون تا دفترت پر بشه.'}
      </p>
    </div>
  );
}

/**
 * A day's quiet heading, carrying the day's figure — summed over the rows under it so it can never
 * disagree with them, transfers left out, and only when it actually summarises more than one row.
 */
export function DayHeading({ day, today, rows: dayRows, pick }: {
  day: number; today: number; rows: LedgerEntry[];
  /** While دفتر is selecting: how much of this day is picked, and the tick that takes or lets go of all of it. */
  pick?: { state: DayPick; toggle: () => void };
}) {
  const moved = dayRows.filter((e) => !e.transfer).map((e) => e.txn.signedRial).filter((r): r is number => r != null && r !== 0);
  const net = moved.reduce((a, b) => a + b, 0);
  return (
    <div class="day-heading">
      {/* In the discs' own column, so the day's tick stands over the ticks it sets. */}
      {pick && (
        <button type="button" class="day-tick" role="checkbox" aria-checked={pick.state === 'all' ? 'true' : pick.state === 'some' ? 'mixed' : 'false'}
          aria-label={`همهٔ ${faDay(day, today)}`} onClick={pick.toggle}>
          <span class="ring">{pick.state === 'all' ? <CheckMark size={14} stroke={3} /> : pick.state === 'some' ? <span class="dash" /> : null}</span>
        </button>
      )}
      <h2 class="grow">{faDay(day, today)}</h2>
      {net !== 0 && moved.length > 1 && (
        <span class={`figure${net > 0 ? ' gain' : ' muted'}`}><SignedFigure parts={ledgerAmountParts(net, net > 0)} /></span>
      )}
    </div>
  );
}

/** Whose row: the face they picked, their initial, or their photo (Family.kt MemberFace). */
export function MemberFace({ name, avatar, size = 44 }: { name: string; avatar: string; size?: number }) {
  const photo = avatar.startsWith('b64:');
  return (
    // The name is always said beside the face, so the face says nothing itself.
    <span class="member-face" aria-hidden="true" style={{ width: `${size}px`, height: `${size}px`, fontSize: `calc(${size * (avatar && !photo ? 0.62 : 0.56)}px * var(--text))` }}>
      {photo ? <img src={`data:image/jpeg;base64,${avatar.slice(4)}`} alt="" />
        : avatar.trim() ? avatar
          : <b>{name.trim().charAt(0)}</b>}
    </span>
  );
}

/**
 * One transaction in the list: its category's mark in its category's hue — a waiting row stays
 * grey, which is the distinction the disc is for — whose it is on the disc's edge, the amount in
 * the ledger's in/out colours, and a transfer leg struck through because it is in no total.
 */
export function TimelineRow({ entry, showIcon = true, line, onClick, picked, onHold }: {
  entry: LedgerEntry; showIcon?: boolean;
  /** What the line under the title says instead of the category — her note, on that sheet. */
  line?: string;
  onClick: () => void;
  /** While دفتر is selecting: whether this row is one of the picks. Then the row is a tick, not a door. */
  picked?: boolean;
  /**
   * دفتر only: touch-and-hold picks the row and starts selecting. Shift, Ctrl or ⌘ with a click — or
   * with Enter on the row — is the same act without a finger to hold down.
   */
  onHold?: () => void;
}) {
  const hold = useHold(onHold);
  const txn = entry.txn;
  const incoming = txn.direction === 'in';
  const categoryFa = ledgerCategoryFa(entry);
  const rial = txn.signedRial ?? txn.amountRial;
  const amount = rial == null ? null : ledgerAmountParts(rial, incoming);
  // Keep the title's share of a narrow row without measuring every transaction in the ledger.
  const fit = amount && pref('fullAmounts') ? amount[0].length * 0.62 + 1.6 : undefined;
  const waiting = entry.needsReview && !entry.transfer;
  const owner = entry.ownerName.trim();
  // The amber dot is colour alone, so on a waiting row the whole line is restated in words.
  const pendingWords = waiting
    ? [txnTitleFa(txn), categoryFa, ...(owner ? [`از ${entry.ownerName}`] : []),
      rial != null ? `${faSignedCompact(tomanOf(rial), incoming)} ${moneyUnit()}` : 'مانده', 'در انتظار دسته‌بندی'].join('، ')
    : undefined;
  return (
    <button type="button" class={`txn-row${hold ? ' holds' : ''}${picked ? ' picked' : ''}`} aria-label={pendingWords}
      role={picked != null ? 'checkbox' : undefined} aria-checked={picked} aria-keyshortcuts={hold && picked == null ? 'Shift+Enter' : undefined}
      onPointerDown={hold?.onPointerDown} onPointerMove={hold?.onPointerMove} onPointerUp={hold?.onPointerUp}
      onPointerCancel={hold?.onPointerCancel} onPointerLeave={hold?.onPointerLeave} onContextMenu={hold?.onContextMenu}
      onClick={(e) => {
        // The click a lifted hold makes has already been answered by the hold.
        if (hold?.swallow()) return;
        if (onHold && picked == null && (e.shiftKey || e.ctrlKey || e.metaKey)) onHold(); else onClick();
      }}>
      {showIcon && (
        // Picked, the disc is the tick: a mark, not a tint, so the state is not colour alone.
        <CategoryDisc markFa={ledgerMarkFa(entry)} ticked={picked}>
          {owner && <span class="owner-badge" aria-hidden="true"><MemberFace name={entry.ownerName} avatar={entry.ownerAvatar} size={21} /></span>}
        </CategoryDisc>
      )}
      <span class="grow txn-text">
        <span class="txn-title ellipsis">{txnTitleFa(txn)}</span>
        <span class="txn-line">
          <span class="ellipsis">{line ?? categoryFa}</span>
          {owner && <span class="txn-owner">{`از ${entry.ownerName}`}</span>}
          {/* A dot, not a warning: nothing is wrong, something is merely unconfirmed. */}
          {waiting && <span class="review-dot" />}
        </span>
      </span>
      {amount ? (
        <span class={`figure txn-amount${entry.transfer ? ' transfer' : incoming ? ' gain' : ''}`} style={{ '--fit': fit }}>
          <SignedFigure parts={amount} />
        </span>
      ) : <span class="muted txn-balance">مانده</span>}
    </button>
  );
}

/**
 * A row's category disc (Timeline.kt `CategoryDisc`): the mark she chose it by, in its hue on a 16%
 * wash of it — and the grey dots of «دسته‌بندی نشده» while a row waits, which is what the disc is for.
 */
export function CategoryDisc({ markFa, ticked, children }: { markFa: string; ticked?: boolean; children?: ComponentChildren }) {
  const glyph = glyphOf(markFa, glyphsOf(ledger()));
  return (
    <span class={`txn-disc${ticked ? ' ticked' : ''}`} style={{ '--hue': hueCss(glyph) }}>
      {ticked ? <CheckMark size={22} stroke={2.6} color="var(--on-primary)" /> : <CategoryIcon glyph={glyph} size={22} stroke={1.8} color="var(--hue)" />}
      {children}
    </span>
  );
}

/** One category as a pill: its own mark in its own hue, and `primary` when chosen. */
export function FilterCategoryChip({ name, chosen, onToggle }: { name: string; chosen: boolean; onToggle: () => void }) {
  const glyph = glyphOf(name, glyphsOf(ledger()));
  return (
    <button type="button" class="filter-chip" role="checkbox" aria-checked={chosen} onClick={onToggle}>
      <CategoryIcon glyph={glyph} size={16} color={chosen ? 'var(--on-primary)' : hueCss(glyph)} />
      {name}
    </button>
  );
}

/**
 * What the ledger shows, chosen live: every tap lands behind the scrim, so «بستن» is the only verb.
 * Whose and which account ride here rather than on the screen (Timeline.kt `LedgerFilterSheet`): the
 * line above the list is full, and they appear only where there is a choice — otherwise this is the
 * category picker it always was. One of each, «همه» first; categories stay many.
 */
function CategoryFilterSheet() {
  const view = useLedger();
  const f = useLedgerFilter();
  const selected = f.cats;
  const everything = view.entries.filter((e) => !e.duplicate);
  const { members, accounts, member, account } = picksOf(everything, view, f);
  const sectioned = members.length > 0 || accounts.length > 0;
  const title = sectioned ? 'فیلتر دفتر' : 'کدوم دسته‌ها؟';
  return (
    <Sheet label={title}>
      <SheetTitle>{title}</SheetTitle>
      {members.length > 0 && (
        <PickRow label="مال کیه؟" picks={members} chosen={member?.id ?? ''} onPick={(id) => setFilter({ member: id })} />
      )}
      {accounts.length > 0 && (
        <PickRow label="کدوم حساب؟" picks={accounts} chosen={account?.id ?? ''} onPick={(id) => setFilter({ account: id })} />
      )}
      {sectioned && <SheetLabel>کدوم دسته‌ها؟</SheetLabel>}
      <p class="muted small" style={sectioned ? { paddingInlineStart: 'var(--xs)' } : { paddingTop: 'var(--s)' }}>هر چندتا که می‌خوای بزن؛ دفتر فقط همون‌ها رو نشون می‌ده.</p>
      <div class="filter-chips">
        {filterOptionsOf(everything, view).map(([id, name]) => (
          <FilterCategoryChip key={id} name={name} chosen={selected.includes(id)}
            onToggle={() => setFilter({ cats: selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id] })} />
        ))}
      </div>
      <div class="sheet-actions">
        <PillButton label="بستن" voice="primary" block onClick={closeSheet} />
        {(selected.length > 0 || member || account) && <PillButton label="پاک کردن فیلتر" block onClick={() => { clearFilter(); closeSheet(); }} />}
      </div>
    </Sheet>
  );
}

/** One of a few — a member or an account — «همه» first, in the category chip's make beside it. */
function PickRow({ label, picks, chosen, onPick }: { label: string; picks: LedgerPick[]; chosen: string; onPick: (id: string) => void }) {
  return (
    <>
      <SheetLabel>{label}</SheetLabel>
      <div class="filter-chips" role="radiogroup" aria-label={label} style={{ marginTop: 0 }}>
        <button type="button" class="filter-chip" role="radio" aria-checked={!chosen} onClick={() => onPick('')}>همه</button>
        {picks.map((p) => (
          <button key={p.id} type="button" class="filter-chip leads" role="radio" aria-checked={p.id === chosen} onClick={() => onPick(p.id)}>
            {/* A chip that names a bank carries its logo; a member's carries the face on her rows. */}
            {p.bank ? <BankLogo bank={p.bank} size={24} /> : <MemberFace name={p.label} avatar={p.avatar ?? ''} size={24} />}
            {p.label}
          </button>
        ))}
      </div>
    </>
  );
}

// ---- one transaction ------------------------------------------------------------------------------

/** «جزئیات», «منبع» — the one heading a band of a transaction sits under, on either screen. */
function SectionHeading({ children }: { children: ComponentChildren }) {
  return <h2 class="txn-section">{children}</h2>;
}

/**
 * The transaction, in the field the app keeps for a figure that stands on its own — in the
 * ledger's in/out colours, the words under it the only exact figure on the screen.
 */
function TransactionHero({ entry, backLabel = 'برگشت', onBack = closePage, note }: {
  entry: LedgerEntry; backLabel?: string; onBack?: () => void; note?: string;
}) {
  const txn = entry.txn;
  const incoming = txn.direction === 'in';
  const toman = txn.amountRial == null ? null : tomanOf(txn.amountRial);
  const [digits, magnitude] = toman == null ? ['', null] : faSignedParts(toman, incoming);
  const fit = Math.max(5, [...digits].length * 0.62 + (magnitude ? [...magnitude].length * 0.36 + 0.3 : 0) + 1.6);
  const words = toman == null ? null : faWordsToman(toman);
  return (
    <HeroPanel class="txn-hero">
      <div class="row-flex">
        <span class="grow muted txn-when">{faDayMoment(txn.at, txn.day)}</span>
        {note && <span class="muted figure small">{note}</span>}
        <PillButton label={backLabel} voice="hero" onClick={onBack} />
      </div>
      <h1 class="txn-hero-title">{txnTitleFa(txn)}</h1>
      {toman != null ? (
        <>
          {/* The sign travels with the digits; «میلیون» and «تومان» stay in the RTL line. */}
          <p class="figure txn-figure" style={{ color: incoming ? 'var(--hero-mint)' : 'var(--hero-strong)', '--fit': fit, '--min': `${amountMin(24)}px` }}>
            <SignedFigure parts={[digits, magnitude]} />
            {' '}<span class="unit">{moneyUnit()}</span>
          </p>
          {words && <p class="txn-words">{words}</p>}
        </>
      ) : <p class="txn-no-amount">مبلغ در پیامک مشخص نشده</p>}
    </HeroPanel>
  );
}

/**
 * «برای موارد مشابه هم همین دسته» — the one switch both filing surfaces share, off by default: a
 * standing rule is the exception she opts into. On, the caption is the rule's exact promise.
 */
function LearnSimilarToggle({ txn, checked, onChange }: { txn: Txn; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label class="learn-toggle">
      <span class="grow">
        <span class="title">برای موارد مشابه هم همین دسته</span>
        <span class="caption">{checked ? learnedRule(txn) : 'موارد قبلی و بعدی مشابه هم اصلاح می‌شن'}</span>
      </span>
      <Switch checked={checked} onChange={onChange} label="برای موارد مشابه هم همین دسته" />
    </label>
  );
}

/**
 * Words about the row, kept as she leaves them (Timeline.kt `NoteField`). No save pill: on the deck a
 * category tap moved to the next card and took unsaved words with it. The field letting go, the page
 * or card closing and the app being hidden all keep it; a suggestion is kept as it is tapped. Only
 * what she changed is written — [kept] is what the field opened with or last wrote, so a note another
 * member edits meanwhile is not overwritten by this copy. Somebody else's note says whose it is.
 */
function NoteField({ entry, notes, categoryId }: { entry: LedgerEntry; notes: NoteUse[]; categoryId: string | null }) {
  const [draft, setDraft] = useState(entry.note);
  const [kept, setKept] = useState(entry.note.trim());
  // Read by the unmount and hide handlers, which outlive the render that made them.
  const latest = useRef({ draft, kept });
  latest.current.draft = draft;
  const keep = (): void => {
    const next = latest.current.draft.trim();
    if (next === latest.current.kept) return;
    latest.current.kept = next;
    setKept(next);
    setNote(entry, next);
  };
  useEffect(() => {
    const hidden = (): void => { if (document.visibilityState === 'hidden') keep(); };
    document.addEventListener('visibilitychange', hidden);
    return () => { document.removeEventListener('visibilitychange', hidden); keep(); };
  }, []);
  return (
    <div>
      <label class="field">
        <textarea rows={2} value={draft} maxLength={MAX_NOTE_CHARS} placeholder="مثلاً کادوی تولد مامان" aria-label="یادداشت تراکنش"
          onInput={(e) => setDraft((e.currentTarget as HTMLTextAreaElement).value.slice(0, MAX_NOTE_CHARS))} onBlur={keep} />
      </label>
      {entry.noteAuthorName.trim() && <p class="muted small" style={{ marginTop: 'var(--s)' }}>{`یادداشت از ${entry.noteAuthorName}`}</p>}
      {/* While she is writing one, not under a note already kept. */}
      {(!draft.trim() || draft.trim() !== kept) && (
        <NoteSuggestions notes={notes} draft={draft} categoryId={categoryId} onPick={(text) => {
          setDraft(text);
          latest.current.draft = text;
          keep();
          // A pick is a finished note: the keyboard goes with it.
          (document.activeElement as HTMLElement | null)?.blur();
        }} />
      )}
    </div>
  );
}

/**
 * The notes she keeps writing, under a note field (Timeline.kt `NoteSuggestions`) — «شیر» picked is
 * «شیر» spelled one way, which is what lets «یادداشت به یادداشت» in the report add up. Words offered
 * to the field, not acts, so outlined rather than pills, a size under a chip, on one line that
 * scrolls. Pressing one keeps the field focused (no blur keeping half a word first); the pick decides.
 */
export function NoteSuggestions({ notes, draft, categoryId, onPick }: {
  notes: NoteUse[]; draft: string; categoryId: string | null; onPick: (text: string) => void;
}) {
  const offered = useMemo(() => noteSuggestions(notes, draft, categoryId), [notes, draft, categoryId]);
  return <SuggestionStrip offered={offered} onPick={onPick} />;
}

function DetailsPanel({ details }: { details: Array<[string, string]> }) {
  return (
    <div class="details">
      {details.map(([label, value]) => <div class="detail-row" key={label}><span>{label}</span><span>{value}</span></div>)}
    </div>
  );
}

/**
 * The message, in the deck: four lines and a tap for the rest — banks write with hard line breaks
 * and a grid already fills the screen. «متن کامل» appears only when the layout says it clipped.
 */
function SourcePreview({ entry }: { entry: LedgerEntry }) {
  const text = sourceText(entry);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  const body = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    // Sticky: expanded, nothing overflows any more, and the way back must not vanish under her finger.
    const el = body.current;
    if (el && !expanded && el.scrollHeight > el.clientHeight + 1) setClipped(true);
  }, [text, expanded]);
  const inner = (
    <>
      <span ref={body} class={`source-text${expanded ? '' : ' clamp'}`}>{text}</span>
      {(clipped || expanded) && <span class="source-more">{expanded ? 'کوتاه‌تر' : 'متن کامل پیامک'}</span>}
    </>
  );
  return clipped || expanded
    ? <button type="button" class="panel source" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{inner}</button>
    : <div class="panel source">{inner}</div>;
}

/** The categories in her most-used order, held for as long as this transaction is up: a grid that
 * reshuffles between two taps is one she has to read again. Keyed on the categories' content,
 * because every derive hands over a new array of the same categories, and on the direction, which
 * the edit sheet can turn. */
function useChoices(entry: LedgerEntry, view: LedgerView) {
  const key = `${entry.txn.ref}|${entry.txn.direction}|${view.categories.map((c) => `${c.id}:${c.nameFa}`).join(',')}`;
  const memo = useRef<{ key: string; choices: Category[] } | null>(null);
  if (memo.current?.key !== key) memo.current = { key, choices: categoryChoices(view.categories, entry.txn.direction, view.categoryUse) };
  return memo.current.choices;
}

function TransactionPage({ txnRef }: { txnRef: string }) {
  usePageTop();
  const view = useLedger();
  const live = view.entries.find((e) => e.txn.ref === txnRef);
  // The last sight of it, for the beat between a delete and the page closing.
  const last = useRef(live);
  if (live) last.current = live;
  const entry = live ?? last.current;
  if (!entry) return null;
  return <TransactionBody key={entry.txn.ref} entry={entry} view={view} />;
}

function TransactionBody({ entry, view }: { entry: LedgerEntry; view: LedgerView }) {
  const txn = entry.txn;
  const [learnSimilar, setLearnSimilar] = useState(false);
  const [chosen, setChosen] = useState(entry.categoryId);
  useEffect(() => setChosen(entry.categoryId), [entry.categoryId]);
  const choices = useChoices(entry, view);
  const payable = installmentPayable(entry, view.mineId);
  const lendable = loanLinkable(entry, view.mineId);
  const lent = view.loanLinks.has(txn.ref);
  const paidPlan = useMemo(
    () => (payable ? installmentPaidBy(txn.ref, readPlans(view.allEntries, view.entries).installments) : null),
    [payable, view, txn.ref, dataVersion()],
  );
  // Only where a tap does something not to be guessed: on a row filed once, the selected tile says it all.
  const caption = entry.transfer ? 'این مورد انتقال تشخیص داده شده. با انتخاب یک دسته می‌تونی اصلاحش کنی.'
    : entry.split?.length ? 'بین این دسته‌ها تقسیم شده. با زدن یک دسته، کلش همون دسته حساب می‌شه.'
      : entry.needsReview ? 'دسته درست رو بزن تا این مورد تایید بشه.'
        : null;
  return (
    <div class="screen no-tabs txn-page">
      <TransactionHero entry={entry} />

      <SectionHeading>دسته‌بندی</SectionHeading>
      {caption && <p class="txn-caption">{caption}</p>}
      {!!entry.split?.length && <div style={{ marginTop: 'var(--m)' }}><SplitPanel split={entry.split} /></div>}
      <div style={{ marginTop: 'var(--l)' }} />
      <CategoryGrid categories={choices} selected={chosen}
        onSelect={(category) => {
          setChosen(category.id);
          categorise(entry, category.id, learnSimilar);
          // Filed as a قسط, the next question is which one — asked while the payment is in front of her.
          if (category.id === CAT_INSTALMENT && payable && !paidPlan) openInstallmentLink(txn.ref);
          // Filed as a قرض, the question is whose — the same moment, the same reason.
          if (isLoanCategory(category.id) && lendable && !lent) openLoanLink(txn.ref);
        }}
        addTile={() => openSheet('category', { kind: txn.direction === 'in' ? 'income' : 'expense', grid: true })} />
      {/* Under the grid because it is seldom wanted, so as often flipped after the pick as before:
          on a row already filed it acts at once, and off takes back what on taught. */}
      <div style={{ marginTop: 'var(--m)' }}>
        <LearnSimilarToggle txn={txn} checked={learnSimilar} onChange={(on) => {
          setLearnSimilar(on);
          if (!entry.needsReview && !entry.transfer && !entry.split?.length) learnSimilarNow(entry, on);
        }} />
      </div>

      {payable && (chosen === CAT_INSTALMENT || paidPlan) && (
        <>
          <SectionHeading>{paidPlan && isBill(paidPlan.plan) ? 'خرج ثابت' : 'قسط'}</SectionHeading>
          <div style={{ marginTop: 'var(--m)' }}><InstallmentLinkRow current={paidPlan} onOpen={() => openInstallmentLink(txn.ref)} /></div>
        </>
      )}

      {lendable && (isLoanCategory(chosen) || lent) && (
        <>
          <SectionHeading>قرض</SectionHeading>
          <div style={{ marginTop: 'var(--m)' }}><LoanLinkRow entry={entry} /></div>
        </>
      )}

      <SectionHeading>یادداشت</SectionHeading>
      <div style={{ marginTop: 'var(--m)' }}><NoteField entry={entry} notes={view.notes} categoryId={chosen} /></div>

      <SectionHeading>جزئیات</SectionHeading>
      <div style={{ marginTop: 'var(--m)' }}><DetailsPanel details={transactionDetails(entry)} /></div>

      <SectionHeading>منبع</SectionHeading>
      {/* Whole and selectable here, where the message is the subject of the screen. */}
      <p class="panel source source-text" style={{ marginTop: 'var(--m)' }}>{sourceText(entry)}</p>

      <RowActs entry={entry} afterDelete={closePage} />
    </div>
  );
}

/**
 * The acts on the row itself, at its foot (TxnActs) — on its own page and on its card in the deck
 * alike: a note opens the deck, so a row she only ever meets there must not be one she can neither
 * split nor take back. Delete only on her own rows: another member's (`f:`) is theirs to delete. A
 * pasted message stays stored either way — deleting hides what was made of it; it does not destroy
 * evidence.
 */
function RowActs({ entry, afterDelete }: { entry: LedgerEntry; afterDelete?: () => void }) {
  const ref = entry.txn.ref;
  const own = ref.startsWith('m:') || ref.startsWith('s:');
  const canEdit = editable(entry);
  const canSplit = splittable(entry);
  if (!canEdit && !canSplit && !own) return null;
  return (
    <TxnActs entry={entry}
      onEdit={canEdit ? () => openSheet('editTxn', { txnRef: ref }) : undefined}
      onSplit={canSplit ? () => openSheet('splitTxn', { txnRef: ref }) : undefined}
      onDelete={own ? () => {
        deleteTxn(entry);
        afterDelete?.();
        // The undo is a second net under the two-tap arming, not a replacement.
        showNotice('تراکنش پاک شد', { label: 'برگردون', run: () => restoreTxn(ref) });
      } : undefined} />
  );
}

// ---- the review deck ------------------------------------------------------------------------------

/**
 * The exception deck: one card at a time, and a tap files it on the spot — the same gesture, switch
 * and default as the transaction page. «بمونه برای بعد» writes nothing at all: skipping must cost
 * her nothing and must not be recorded as an opinion she does not have.
 */
function ReviewDeck() {
  usePageTop();
  const view = useLedger();
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  // Always the head of what is left: the deck is a countdown, not a carousel.
  const pending = view.review.filter((e) => !skipped.has(e.txn.ref));
  const entry = pending[0];
  // Cards put off and still waiting: the end never says everything is reviewed over those.
  if (!entry) return <DeckEnd view={view} left={view.review.length} onAgain={() => setSkipped(new Set())} />;
  return (
    <DeckCard key={entry.txn.ref} entry={entry} view={view} left={pending.length}
      onSkip={() => setSkipped(new Set([...skipped, entry.txn.ref]))}
      onAutoFile={() => openSheet('autoFile', { skipped: [...skipped] })} />
  );
}

function DeckCard({ entry, view, left, onSkip, onAutoFile }: {
  entry: LedgerEntry; view: LedgerView; left: number; onSkip: () => void; onAutoFile: () => void;
}) {
  const txn = entry.txn;
  // Off on every card: a switch that stayed on across cards would write rules she never read.
  const [learnSimilar, setLearnSimilar] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  // When this card came up. A pick moves the deck on, so a double-click's second half landed on the
  // card that replaced it and filed one she had not read; nobody answers a card inside half a second.
  const [shownAt] = useState(() => performance.now());
  const choices = useChoices(entry, view);
  // A new card starts at its own top, instantly: a replacement, not a movement.
  useEffect(() => { scrollTo(0, 0); }, []);
  return (
    <div class="screen no-tabs deck">
      {/* What is left, not a position: the list shrinks, nothing walks through it. */}
      <TransactionHero entry={entry} backLabel="بستن" note={`${faNumber(left)} مونده`} />
      <h2 class="deck-question">
        {txn.direction === 'in' ? 'این واریز رو چی حساب کنم؟' : txn.direction === 'out' ? 'این خرج رو چی حساب کنم؟' : 'این تراکنش رو چی حساب کنم؟'}
      </h2>
      <div style={{ marginTop: 'var(--m)' }} />
      <CategoryGrid categories={choices} selected={picked} selectedLabel="انتخاب‌شده"
        onSelect={(category) => {
          if (performance.now() - shownAt < 500) return;
          setPicked(category.id);
          categorise(entry, category.id, learnSimilar);
          if (category.id === CAT_INSTALMENT && installmentPayable(entry, view.mineId) &&
            !installmentPaidBy(txn.ref, readPlans(view.allEntries, view.entries).installments)) openInstallmentLink(txn.ref);
          if (isLoanCategory(category.id) && loanLinkable(entry, view.mineId) && !view.loanLinks.has(txn.ref)) openLoanLink(txn.ref);
        }}
        addTile={() => openSheet('category', { kind: txn.direction === 'in' ? 'income' : 'expense', grid: true })} />
      {/* Seldom wanted, so under the grid; here it rides the next pick, since a pick moves the deck on. */}
      <div style={{ marginTop: 'var(--m)' }}><LearnSimilarToggle txn={txn} checked={learnSimilar} onChange={setLearnSimilar} /></div>

      <SectionHeading>یادداشت</SectionHeading>
      <div style={{ marginTop: 'var(--m)' }}><NoteField entry={entry} notes={view.notes} categoryId={picked} /></div>
      <SectionHeading>جزئیات</SectionHeading>
      <div style={{ marginTop: 'var(--m)' }}><DetailsPanel details={transactionDetails(entry)} /></div>
      <SectionHeading>منبع</SectionHeading>
      <div style={{ marginTop: 'var(--m)' }}><SourcePreview entry={entry} /></div>
      {/* Deleting needs no way out of here: the card leaves the deck with its row. */}
      <RowActs entry={entry} />
      <div style={{ height: 'var(--l)' }} />

      {/* The one answer that is always available does not scroll away. Beside it, while the
          backlog is real, the way out of the whole chore — behind a sheet that says what happens. */}
      <div class="deck-foot">
        <PillButton label="بمونه برای بعد" block onClick={onSkip} />
        {left >= 5 && <PillButton label="خودکار برای همه" block onClick={onAutoFile} />}
      </div>
    </div>
  );
}

/**
 * The deck with nothing left: the one optional question gets asked — at most two a week, about
 * something large she chose to buy — and otherwise the moment the whole screen exists to reach.
 */
function DeckEnd({ view, left, onAgain }: { view: LedgerView; left: number; onAgain: () => void }) {
  const today = useTehranDay();
  const asking = useMemo(
    () => worthItCandidates(view.entries, new Set(worthItAnswers(rows('decisions')).keys()), today, largeSpendThreshold(view.entries)),
    [view, today],
  );
  if (!asking.length) return <DeckDone view={view} today={today} left={left} onAgain={onAgain} />;
  return (
    <div class="screen no-tabs">
      <div class="screen-head">
        <ScreenTitle>مرور هفتگی</ScreenTitle>
        <PillButton label="بستن" onClick={closePage} />
      </div>
      <div class="gap-m">
        {asking.map((candidate) => (
          <WorthItCard key={candidate.txn.ref} entry={candidate} onAnswer={(answer: string) => answerWorthIt(candidate, answer)} />
        ))}
        <div><PillButton label="بعداً" onClick={closePage} /></div>
      </div>
    </div>
  );
}

/**
 * Calm on purpose: no confetti and no score. What it earns is the figure the app is judged on —
 * how much of the month never needed her — and only when the month has enough rows for it to mean
 * anything. With cards put off and still waiting ([left]), the same make says so instead, on a
 * neutral disc, with the way back to them under the way out.
 */
function DeckDone({ view, today, left, onAgain }: { view: LedgerView; today: number; left: number; onAgain: () => void }) {
  const month = useMemo(() => currentMonthReport(view.entries, today), [view, today]);
  const share = month.transactions >= 5 ? month.automaticShare : null;
  if (left > 0) return (
    <div class="screen no-tabs deck-done">
      <div class="deck-done-body">
        <span class="disc done-disc later"><CategoryIcon glyph="DOTS" size={46} color="var(--on-surface-variant)" /></span>
        <h1 class="done-title">{`${faNumber(left)} مورد موند برای بعد`}</h1>
        <p class="muted done-caption">تا تأییدشون نکنی، توی مرور می‌مونن.</p>
      </div>
      <div class="sheet-actions">
        <PillButton label="برگشت به دفتر" voice="primary" block onClick={closePage} />
        <PillButton label="دوباره ببینمشون" block onClick={onAgain} />
      </div>
    </div>
  );
  return (
    <div class="screen no-tabs deck-done">
      <div class="deck-done-body">
        <span class="disc done-disc"><CheckMark size={46} color="var(--tertiary)" /></span>
        <h1 class="done-title">همه‌چی بررسی شد</h1>
        <p class="muted done-caption">هر رقمی که توی گزارش‌هاست، حالا تأییدشده‌ست.</p>
        {share != null && (
          <div class="done-share">
            <span class="figure"><Said text={faShare(share)} /></span>
            <p class="muted">{`از ${faNumber(month.transactions)} تراکنش این ماه بدون پرسیدن ازت دسته‌بندی شد`}</p>
          </div>
        )}
      </div>
      <PillButton label="برگشت به دفتر" voice="primary" block onClick={closePage} />
    </div>
  );
}

/**
 * The plan spelled out before anything is written. Nothing here is a rule — every filing is an
 * ordinary answer she can undo one row at a time, and the sheet says so, which is what makes one
 * tap over fifty transactions a relief instead of a risk.
 */
function AutoFileSheet({ skipped = [] }: { skipped?: string[] }) {
  const view = useLedger();
  const plan = autoFilePlan(view.review.filter((e) => !skipped.includes(e.txn.ref)));
  const line = (count: number, what: string) => count > 0 && (
    <div class="autofile-line"><span class="figure">{faNumber(count)}</span><span>{what}</span></div>
  );
  return (
    <Sheet label="دسته‌بندی خودکار">
      <SheetTitle>دسته‌بندی خودکار</SheetTitle>
      <p class="muted" style={{ paddingTop: 'var(--s)', fontSize: 'calc(14px * var(--text))' }}>{`${faNumber(plan.total)} تراکنش منتظر، در یک حرکت:`}</p>
      <div class="autofile-lines">
        {line(plan.suggested, 'با همون پیشنهاد خود برنامه تأیید می‌شن')}
        {line(plan.other, 'مورد نامشخص می‌رن توی «سایر»')}
      </div>
      <p class="muted small" style={{ marginTop: 'var(--m)', lineHeight: 'calc(21px * var(--text))' }}>
        هیچ قانونی ساخته نمی‌شه — هر کدوم رو بعداً می‌تونی از دفتر باز کنی و عوض کنی.
      </p>
      <div class="sheet-actions">
        <PillButton label="دسته‌بندی کن" voice="primary" block onClick={() => { categoriseAll(plan.assignments); closeSheet(); }} />
        <PillButton label="انصراف" block onClick={closeSheet} />
      </div>
    </Sheet>
  );
}

registerTab('LEDGER', { Component: TimelineScreen, badge: () => ledger().review.length });
registerPage('txn', TransactionPage);
registerPage('deck', ReviewDeck);
registerSheet('categoryFilter', CategoryFilterSheet);
registerSheet('autoFile', AutoFileSheet);
