/**
 * خانه and دارایی: one list, switched by `portfolio` (Ui.kt AppScreens), with Home.kt's story under
 * the total on خانه and the holdings banded by kind on دارایی.
 *
 * On خانه: her, above the money; the answer as the one deep-green object on the page; the verbs
 * she might reach for next, right under the number that prompts them; then how the month is going
 * and its newest rows, and last the total against the dollar and what it is made of.
 * On دارایی: the title line with its add pill, the compact hero, then what she owns. The sheets
 * behind the list are in homeSheets.tsx.
 *
 * Not ported: pull-to-refresh (the browser's own gesture reloads the page; the freshness line under
 * the total is the labelled control either way), the APK update card, and the stocks refresh the
 * picker kicks.
 */
import type { ComponentChildren } from 'preact';
import { useMemo } from 'preact/hooks';
import { ActIcon, CategoryIcon, categoryHue, customGlyphs, glyphOf } from './categoryIcon';
import type { CategoryGlyph } from './categoryIcon';
import { carNoteFa } from './cars';
import { BANK_ID, KIND_FA, compositionByKind, holdingsByKind, resolveType, valuedInToman } from './catalog';
import type { AssetType, Kind } from './catalog';
import { LENS_UNITS, assetLens, assetLensSpokenFa, changeOver, computeTotals, backupReminderDue, currentEffective, currentList, dollarLens, heldTomanCostUsd, lensAmountFa, lensChangeFa, lensNoHistoryFa, lensNoRateFa, lensUnitOf, lensWords, nameOr, refreshAll, sharedAgoFa, sharedBankOf, sharedStale, sharedTypeOf, useWealthStatus } from './data';
import type { AssetLens, Change, DollarLens, LensUnit, Totals } from './data';
import { bankCountNoteFa, useLedger } from './derived';
import type { LedgerView } from './derived';
import { familyAssetViews, setFamilyTotal, useFamily } from './family';
import type { FamilyAssetView } from './family';
import { bidi, faAgo, faChange, faCompact, faDay, faHeld, faNumber, faRate, faShare, faUsd, faWordsToman, spokenFa, tomanOf, usdOf, moneyUnit, shownOf } from './format';
import { Chevron, PersonMark, PlusMark, TabIcon, TrendCaret } from './icons';
import type { TabId } from './icons';
import { DAY_MS, tehranDay } from './jalali';
import { holdingKey } from './model';
import type { Coin, Holding, LedgerEntry, WalletLink } from './model';
import { openPage, openReport, openSheet, registerTab, selectTab } from './nav';
import { readPlans } from './plans';
import { BudgetLevel, budgetNoteFa, budgetShareFa } from './budget';
import type { BudgetProgress } from './budget';
import { chequeWhenFa, dueSoon } from './cheques';
import type { DueItem } from './cheques';
import { duesHomeFa, duesKeyFa, duesMonth } from './duesCalendar';
import { MonthGrid, toneOf } from './duesCalendarUi';
import type { DuesMonth } from './duesCalendar';
import { BankLogo } from './logos';
import { buildStory, monthSplit, monthSplitFa, reportMonthOf } from './reports';
import type { HomeStory, IncomePart, MonthSplit } from './reports';
import { BAR_TINT, CategoryShareRow, InsightCard, QuietStart } from './report';
import { dataVersion, pref, setPref, useData } from './state';
import { ActionCircle, HeroPanel, PillToggle, Said, ScreenTitle, Section, TitleAddButton } from './ui';
import { AssetIcon, RowAmount, RowTitle, rateIn, useAutoSize, useNow } from './homeSheets';
import { LoansHeroStrip } from './loansUi';
import { WISHLIST_FA, wantedMissingFa, wantedName, wantedTotals } from './wishlist';
import './wishlistUi';
import { MemberFace, TimelineRow, openTxn, useTehranDay } from './timeline';
import './home.css';

// ---- the list -----------------------------------------------------------------------------------

function HomeList({ portfolio }: { portfolio: boolean }) {
  useData();
  useFamily();
  const status = useWealthStatus();
  const view = useLedger();
  const list = currentList();
  const effective = currentEffective();
  const totals = computeTotals(list, effective);
  const coins = pref('rates')?.coins ?? [];
  const familyAssets = familyAssetViews();

  return (
    <div class="screen home">
      {portfolio ? (
        // دارایی is a room like دفتر and آینده, so it opens the way they do: its name, and the one
        // thing it writes beside it — دفتر's title line exactly, so the title stays put between tabs.
        <div class="title-line">
          <ScreenTitle>دارایی</ScreenTitle>
          <TitleAddButton word="دارایی" label="اضافه کردن دارایی" onClick={() => openSheet('pickType')} />
        </div>
      ) : (
        // Her, above the money: the greeting is the door to تنظیمات. خانه writes one thing, where every
        // room does — the add pill at the end of its top line: cash paid at the till belongs to no tab.
        <div class="home-top-line">
          <HomeTopBar name={pref('name')} />
          <TitleAddButton word="تراکنش" label="تراکنش دستی" onClick={() => openSheet('manualTxn')} />
        </div>
      )}

      {backupReminderDue(pref('backupReminderEnabled'), pref('lastBackupAt'), Date.now()) && (
        // A door, not a caption: it opens the backup page itself, so it wears the card and chevron every
        // door does, and back from there is خانه again.
        <button type="button" class="backup-due" onClick={() => openPage('settings', { room: 'BACKUP' })}>
          <span>وقت پشتیبان جدیده. یک فایل پشتیبان بساز.</span>
          <Chevron size={24} />
        </button>
      )}

      <HeroCard totals={totals} usdRate={rateIn(effective, 'usd')} portfolio={portfolio} familyAssets={familyAssets} />

      {/* خانه is a reading; its one verb is the greeting row's pill and the asset is دارایی's to add. The
          circle stays only before she holds anything, where adding the first asset is the one thing the
          page can ask for — named in full, since «اضافه کردن» beside «+ تراکنش» would not say what. */}
      {!portfolio && list.length === 0 && (
        <div class="action-circles">
          <ActionCircle label="اضافه کردن دارایی" icon={<PlusMark size={24} />} onClick={() => openSheet('pickType')} />
        </div>
      )}

      {!portfolio ? (
        <>
          <TabSections view={view} total={totals.toman} effective={effective} list={list} coins={coins} />
          {totals.missing.length > 0 && <MissingNote missing={totals.missing} coins={coins} />}
        </>
      ) : (
        <>
          {list.length === 0 ? <EmptyHint /> : (
            <Holdings list={list} effective={effective} coins={coins} view={view}
              refreshing={status.refreshingWallets} errors={status.walletErrors} />
          )}
          {totals.missing.length > 0 && <MissingNote missing={totals.missing} coins={coins} />}
          {/* What she means to buy, under what she has — never in the total above it. */}
          {(list.length > 0 || pref('wanted').length > 0) && <Wishlist effective={effective} coins={coins} />}
          {/* What the family shares back, under her own: one band per member, as sent. */}
          {familyAssets.map((shared) => (
            <div key={shared.memberId}>
              <FamilyAssetHead shared={shared} />
              <FamilyAssetBand shared={shared} coins={coins} />
            </div>
          ))}
        </>
      )}
    </div>
  );
}

/**
 * Her, and the door to تنظیمات: the disc, the name and the chevron are one target. Without a name
 * it reads «تنظیمات», because on a first run the app's own name tells her nothing.
 */
function HomeTopBar({ name }: { name: string }) {
  const her = name.trim();
  return (
    <button type="button" class="home-top" onClick={() => openPage('settings')} aria-label={her ? `${her}، تنظیمات` : 'تنظیمات'}>
      <span class="disc"><PersonMark size={24} /></span>
      <span class="name">{her ? `سلام، ${her}` : 'تنظیمات'}</span>
      <Chevron size={18} />
    </button>
  );
}

// ---- the hero -----------------------------------------------------------------------------------

function HeroCard({ totals, usdRate, portfolio, familyAssets }: {
  totals: Totals; usdRate: number | null; portfolio: boolean; familyAssets: FamilyAssetView[];
}) {
  // The household total is a reading of the card, never a second total: history, the report and
  // the snapshot stay hers.
  const familyMode = pref('familyTotal') && familyAssets.length > 0;
  const total = totals.toman + (familyMode ? familyAssets.reduce((sum, a) => sum + a.totalToman, 0) : 0);
  const usd = usdOf(total, usdRate);
  const history = pref('history');
  // A month, against her own total only — the history never recorded the household's.
  const change = useMemo(() => changeOver(history, Math.trunc(Date.now() / DAY_MS), 30, totals.toman), [history, totals.toman]);
  const shownChange = familyMode ? null : change;
  const figure = faCompact(total, 2, true);
  const words = faWordsToman(total);
  const usdAside = usd != null && <span class="usd figure" aria-label={`${faRate(usd)} دلار`}>{faUsd(usd)}</span>;

  // دارایی's header, not خانه's answer (HomeUi.kt HeroCard `compact`): whose, how much, how fresh, in a
  // third of the height, so the list the tab exists for starts above the fold. The words, the exact
  // digits, the loans and the change pill stay on خانه's card; no «جمع دارایی‌هات» either — under
  // the دارایی tab, above its own breakdown, the figure names itself.
  if (portfolio) {
    return (
      <div class="home-hero compact">
        <HeroPanel>
          {familyAssets.length > 0 && <HeroScopeToggle family={familyMode} onSelect={setFamilyTotal} />}
          {/* The figure has its line to itself and the dollars sit under it, as the exact digits do on
              خانه's card: beside it they took the width the figure shrinks into, and sat on the
              headline's line as a second headline. */}
          <HeroFigure key={figure} figure={figure} max={34} min={20} />
          {usdAside && <p class="usd-line">{usdAside}</p>}
          <FreshnessLine />
        </HeroPanel>
      </div>
    );
  }

  return (
    <div class="home-hero">
      <HeroPanel>
        <div class="label-row">
          {familyAssets.length === 0
            ? <span class="label">جمع دارایی‌هات</span>
            : <HeroScopeToggle family={familyMode} onSelect={setFamilyTotal} />}
          {usdAside}
        </div>
        {/* Keyed on the figure: every refresh lifts the new one into place, the receipt that it did something. */}
        <HeroFigure key={figure} figure={figure} />
        {/* Digits are quick to scan but easy to misread by a factor of ten; the words are the check. */}
        {words && <p class="words">{words}</p>}
        <p class="full figure">{`${faNumber(shownOf(total))} ${moneyUnit()}`}</p>
        {shownChange ? <ChangePill change={shownChange} onClick={() => openReport('ASSETS')} />
          // Before thirty days there is no honest figure; the slot keeps its target and drops the number.
          : <ReportLink onClick={() => openReport('ASSETS')} />}
        {/* Beside the total, never in it: after its own story, the card's second door. Hers alone, so
            not on the household's reading. */}
        {!familyMode && <LoansHeroStrip />}
        <FreshnessLine />
      </HeroPanel>
    </div>
  );
}

/**
 * How old the rates under the total are, and the way to make them younger (HomeUi.kt FreshnessLine):
 * the sentence that tells her whether she needs a refresh is the thing she presses, instead of a
 * third circle in the action row. Same reach as Android's: rates and wallet balances.
 */
export function FreshnessLine() {
  const { error, refreshing: busy } = useWealthStatus();
  const now = useNow();
  const updatedAt = pref('rates')?.updatedAt ?? 0;
  // A day-old rate silently shown as current is the quietly wrong total this app exists to avoid.
  const stale = updatedAt > 0 && now - updatedAt > 24 * 60 * 60_000;
  const failed = error != null && updatedAt === 0;
  // Anything worth a caution sentence dims the dot too: an all-clear green beside «متصل نشد» contradicts the words.
  const trouble = failed || stale || error != null;
  // Work in flight says so in words — the one case DESIGN.md lets a control dim for.
  const line = busy ? 'در حال تازه کردن…'
    : failed ? 'نرخ‌ها به‌روز نشدن. اینترنتت رو چک کن'
      : stale ? `نرخ‌ها قدیمی‌ان؛ ${faAgo(updatedAt, now)}`
        : `نرخ‌ها: ${faAgo(updatedAt, now)}`;
  const caution = error != null && updatedAt > 0 ? 'متصل نشد. نرخ‌های قبلی نشون داده می‌شن.' : null;
  return (
    <button type="button" class="freshness" onClick={refreshAll} disabled={busy}>
      <span class="hero-strip">
        <span class={`dot${trouble ? ' trouble' : ''}`} />
        <span class={(stale || failed) && !busy ? 'warn' : undefined}>{line}</span>
        {/* Beside the words, not across the card: the mark is what turns a caption into a control. */}
        <ActIcon glyph="REFRESH" size={16} stroke={1.5} class={busy ? 'spin' : undefined} />
      </span>
      {caution && <span class="stale-note">{caution}</span>}
    </button>
  );
}

/**
 * Never wraps: «۳٫۲ میلیارد تومان» broken over two lines reads as a layout bug, so it shrinks to
 * fit between 28 and 60 instead (20 and 34 on دارایی's compact header). Three decimals here: the
 * headline is the one figure she watches move.
 */
function HeroFigure({ figure, max = 60, min = 28 }: { figure: string; max?: number; min?: number }) {
  const ref = useAutoSize<HTMLSpanElement>(max, min, figure);
  return <span ref={ref} class="hero-total figure fig">{figure}<span class="unit">{moneyUnit()}</span></span>;
}

/** Whose money the headline counts, in the label's own slot and the field's own colours. */
function HeroScopeToggle({ family, onSelect }: { family: boolean; onSelect: (family: boolean) => void }) {
  return <PillToggle options={[false, true]} selected={family} label={(o) => o ? 'خانواده' : 'دارایی‌هات'} onSelect={onSelect} />;
}

/** The way into the report when the change pill has nothing honest to say yet. */
function ReportLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" class="hero-door link" onClick={onClick}>
      گزارش دارایی<Chevron size={18} />
    </button>
  );
}

/** How the total has moved in a month. Percent leads: it survives being compared to last month's. */
function ChangePill({ change, onClick }: { change: Change; onClick: () => void }) {
  const flat = Math.abs(change.delta) < 1;
  const gained = change.delta > 0;
  const tone = flat ? 'var(--hero-muted)' : gained ? 'var(--hero-mint)' : 'var(--hero-warn)';
  const figure = flat ? 'بدون تغییر'
    : change.percent != null ? faChange(change.percent) : faCompact(Math.abs(change.delta));
  const tail = flat ? 'در ۳۰ روز گذشته' : gained ? 'بیشتر از ۳۰ روز پیش' : 'کمتر از ۳۰ روز پیش';
  return (
    <button type="button" class="hero-door" onClick={onClick}>
      <span class="pillbox figure" style={{ '--tone': tone }}>
        {!flat && <TrendCaret up={gained} color={tone} />}
        <Said text={figure} />
      </span>
      {tail}
      {/* The chevron is what makes a percentage on a green field a door rather than a statistic. */}
      <Chevron size={18} />
    </button>
  );
}

// ---- خانه: the story ----------------------------------------------------------------------------

/**
 * The month as its own card, then one good line and at most one thing asking for her — and then it
 * stops. Every figure comes out of buildStory, so what she reads and what the tests check agree.
 */
/**
 * خانه as the app's index (Ui.kt's home list): under the total, one section per tab in the bar's own
 * order, each headed by that tab's mark and name — the head is the door, what sits under it is the
 * tab at a glance. A tab with nothing to say has no section, except گزارش, whose quiet start is the
 * thing to do on an empty ledger.
 */
function TabSections({ view, total, effective, list, coins }: {
  view: LedgerView; total: number; effective: Record<string, number>; list: Holding[]; coins: Coin[];
}) {
  const reportExcluded = pref('reportExcluded');
  const installmentDays = pref('installmentReminder');
  // The plans are read from tables the ledger does not read, so the ledger's identity alone no longer says they moved.
  const plans = useMemo(() => readPlans(view.allEntries, view.entries), [view, dataVersion()]);
  const story = useMemo<HomeStory>(() => buildStory(view.entries, view.bankTotalRial, tehranDay(Date.now()), {
    budgets: plans.budgets,
    // The one gate دخل و خرج reads: قرض و همسر are its shipped default, not a mechanism of their own.
    countPassThrough: true,
    excluded: new Set(reportExcluded),
    mineId: view.mineId,
    installments: plans.installments,
    installmentDays,
    cheques: plans.cheques,
    accounts: view.bankAccounts,
  }), [view, plans, reportExcluded, installmentDays]);
  // آینده's next two weeks — or the reminder's own window, where she has set a longer one.
  const due = useMemo(() => dueSoon(plans.cheques, plans.installments, view.bankAccounts, tehranDay(Date.now()),
    installmentDays, Math.max(14, installmentDays)), [plans, view, installmentDays]);
  // This month in the dues calendar, for خانه's card of it — null with nothing falling due in it.
  const duesNow = useMemo(() => {
    const today = tehranDay(Date.now());
    const month = duesMonth(reportMonthOf(today), plans.installments, [...plans.cheques, ...plans.passedCheques], today,
      Math.max(14, installmentDays));
    return month.dues.length ? month : null;
  }, [plans, installmentDays]);
  const recent = recentEntries(view.entries);
  const waiting = view.review.length;
  const history = pref('history');
  const rateHistory = pref('rateHistory');
  const usd = rateIn(effective, 'usd');
  const lens = useMemo(() => dollarLens(history, rateHistory, Math.trunc(Date.now() / DAY_MS), total, usd),
    [history, rateHistory, total, usd]);
  // The same card read in coins or grams, when she has picked one (data.ts assetLens).
  const unit = lensUnitOf(pref('lensUnit'));
  const assetRates = pref('assetRates');
  const unitRate = rateIn(effective, unit.id);
  const asset = useMemo(() => unit.id === 'usd' ? null
    : assetLens(history, Object.hasOwn(assetRates, unit.id) ? assetRates[unit.id] : {}, Math.trunc(Date.now() / DAY_MS), total, unitRate),
  [history, assetRates, total, unitRate, unit]);
  const composition = compositionByKind(list, coins, effective);
  return (
    <>
      {/* دفتر: the newest rows, and the review queue on the head's line — دفتر's own pill, its own deck. */}
      {recent.length > 0 && (
        <section class="tab-section">
          <TabSectionHead tab="LEDGER" onOpen={() => selectTab('LEDGER')}>
            {waiting > 0 && <button type="button" class="pill primary ledger-pill" onClick={() => openPage('deck')}>{`مرور ${faNumber(waiting)} مورد`}</button>}
          </TabSectionHead>
          <RecentActivity entries={recent} />
        </section>
      )}
      {/* آینده: what falls due soon, with the cheque card's own warnings, and the caps furthest along. */}
      {(due.length > 0 || duesNow || plans.budgets.length > 0) && (
        <section class="tab-section">
          <TabSectionHead tab="BUDGET" onOpen={() => selectTab('BUDGET')} />
          <FutureSummary due={due} month={duesNow} budgets={plans.budgets} custom={customGlyphs(view.categories)} />
        </section>
      )}
      {/* دارایی: the total against the dollar, and what it is made of — with what its Toman share cost. */}
      {(lens || composition.length > 1) && (
        <section class="tab-section">
          <TabSectionHead tab="ASSETS" onOpen={() => selectTab('ASSETS')} />
          {lens && <DollarLensCard lens={lens} unit={unit} asset={asset} />}
          {composition.length > 1 && <WhereMoneyIs composition={composition} lens={lens} usdNow={usd} />}
        </section>
      )}
      {/* گزارش: the month, and the one sentence worth leading with — its «why» left to the report. */}
      <section class="tab-section">
        <TabSectionHead tab="REPORT" onOpen={() => openReport('CASH_FLOW')} />
        {story.month.transactions > 0 ? <MonthFlow story={story} onOpen={() => openReport('CASH_FLOW')} /> : <QuietStart />}
        {story.headline && <InsightCard insight={story.headline} />}
      </section>
    </>
  );
}

/**
 * A section's head (Home.kt TabSectionHead): the tab's own mark from the bar, its name and the chevron,
 * one door to the tab; a size over the cards' titles beneath it. [children] is that tab's one act.
 */
function TabSectionHead({ tab, onOpen, children }: { tab: TabId; onOpen: () => void; children?: ComponentChildren }) {
  return (
    <div class="tab-section-head">
      <button type="button" class="tab-door" onClick={onOpen} aria-label={`${TAB_FA[tab]} رو باز کن`}>
        <TabIcon tab={tab} />
        <h2>{TAB_FA[tab]}</h2>
        <Chevron size={18} />
      </button>
      {children}
    </div>
  );
}

const TAB_FA: Record<TabId, string> = { HOME: 'خانه', LEDGER: 'دفتر', BUDGET: 'آینده', ASSETS: 'دارایی', REPORT: 'گزارش' };

/** How many of آینده's dues and caps خانه lists — the soonest and the furthest along. */
const FUTURE_ROWS = 4;
const FUTURE_CAPS = 3;

/**
 * آینده at a glance (Home.kt FutureSummary): what falls due soon, then this month in the dues calendar,
 * then the caps furthest along. The rows and the month say different things, so both stay: the rows are
 * what needs her next, with its figure and its warning in words; the month is where in it the dues fall
 * and how much of it is done. The card carries no figure, and the rows come first: what asks for her leads.
 */
function FutureSummary({ due, month, budgets, custom }: {
  due: DueItem[]; month: DuesMonth | null; budgets: BudgetProgress[]; custom: Record<string, CategoryGlyph>;
}) {
  const today = useTehranDay();
  const caps = [...budgets].sort((a, b) => b.percent - a.percent).slice(0, FUTURE_CAPS);
  return (
    <div class="future">
      {due.slice(0, FUTURE_ROWS).map((item) => <DueRow key={`${item.title}:${item.day}`} item={item} today={today} />)}
      {month && <DuesHomeMonth month={month} today={today} />}
      {caps.length > 0 && (due.length > 0 || month) && <span class="future-gap" />}
      {caps.map((b) => <BudgetLine key={b.goal.id} budget={b} custom={custom} />)}
    </div>
  );
}

/**
 * This month in the dues calendar (Home.kt DuesHomeMonth), on a home card's make: the head is the door —
 * its name and the month in a line — then the page's own grid a size down, every day with a due a way
 * in too, then the key to its colours in words, unspoken since each day already says its state.
 */
function DuesHomeMonth({ month, today }: { month: DuesMonth; today: number }) {
  const open = () => openPage('dues');
  return (
    <div class="dues-home">
      <button type="button" class="dues-home-head" onClick={open}>
        <span class="grow">
          <span class="dues-home-title">تقویم سررسیدها</span>
          <span class="dues-home-line">{duesHomeFa(month)}</span>
        </span>
        <Chevron size={18} />
      </button>
      <MonthGrid month={month} today={today} compact onDay={open} />
      <div class="dues-key" aria-hidden="true">
        {duesKeyFa(month).map(([state, word]) => <span key={state}><i style={{ background: toneOf([state]) }} />{word}</span>)}
      </div>
    </div>
  );
}

/**
 * One due (Home.kt DueRow): a warning takes the line under the name in ink, in the cheque card's own
 * words, and the day moves beside the figure in caution amber; bold `error` once the day has passed.
 */
function DueRow({ item, today }: { item: DueItem; today: number }) {
  const late = item.day < today;
  const when = chequeWhenFa(item.day, today);
  return (
    <button type="button" class="due-row" onClick={() => selectTab('BUDGET')}>
      {item.bank ? <BankLogo bank={item.bank} size={36} /> : <span class="due-mark"><CategoryIcon glyph="INSTALMENT" size={20} /></span>}
      <span class="grow due-text">
        <span class="due-title ellipsis">{item.title}</span>
        <span class={`due-line${item.warning ? ' warned' : late ? ' late' : ''}`}>{item.warning ?? when}</span>
      </span>
      <span class="due-end">
        {/* A plan in dollars with no rate today has no Toman to show: its own amount stands in, and says why. */}
        <span class="figure due-amount">{bidi(item.rial != null ? faCompact(tomanOf(item.rial)) : item.units ?? '')}</span>
        {item.units && <span class="due-units">{item.rial == null ? 'نرخش رو نداریم' : item.units}</span>}
        {item.warning && <span class={`due-when${late ? ' late' : ''}`}>{when}</span>}
      </span>
    </button>
  );
}

/**
 * One cap (Home.kt BudgetLine), with the budget card's own sentence under its bar — the words that
 * say why it is amber — so colour only confirms: the selection colour on pace, caution amber ahead of
 * its days or near the cap, `error` once over.
 */
function BudgetLine({ budget, custom }: { budget: BudgetProgress; custom: Record<string, CategoryGlyph> }) {
  const over = budget.overRial > 0;
  const tone = over ? 'var(--error)' : budget.level >= BudgetLevel.NEAR || budget.outpacing ? 'var(--secondary)' : 'var(--primary)';
  const hue = categoryHue(budget.categoryFa, custom);
  const said = over ? 'از سقف گذشتی' : budgetShareFa(budget);
  const note = budgetNoteFa(budget);
  return (
    <button type="button" class="budget-line" onClick={() => selectTab('BUDGET')}
      aria-label={`${budget.categoryFa}: ${over ? 'از سقف گذشتی' : `${spokenFa(said)} از سقف رفته`}${note ? `. ${note}` : ''}`}>
      <span class="budget-line-row">
        <span class="disc" style={{ width: '32px', height: '32px', background: `color-mix(in srgb, ${hue} 16%, transparent)` }}>
          <CategoryIcon glyph={glyphOf(budget.categoryFa, custom)} size={17} stroke={1.5} color={hue} />
        </span>
        <span class="grow ellipsis">{budget.categoryFa}</span>
        <span class="figure budget-said" style={over ? { color: tone } : undefined}>{said}</span>
      </span>
      <span class="rp-track"><span style={{ width: `${Math.min(1, Math.max(0.02, budget.share)) * 100}%`, background: tone }} /></span>
      {note && <span class="budget-note">{note}</span>}
    </button>
  );
}

/**
 * This month's income, split (Home.kt MonthFlow): spent so far, the dues still to come, and what
 * that leaves — one bar and a row per part with its amount and share. A bar, not a ring: the parts can
 * run past the income, which a bar shows as length beyond a mark; and «پولت کجاست» is the same make.
 */
export function MonthFlow({ story, onOpen }: { story: HomeStory; onOpen: () => void }) {
  const month = story.month;
  // Where the خرج went, three deep: the report's own category rows, the long list one tap away.
  const top = month.spentRial > 0 ? month.spendingByCategory.slice(0, 3) : [];
  const split = story.left ? monthSplit(story.left) : null;
  // On a household's ledger the split is hers and the categories are everyone's; the caption says so.
  const topLabel = story.left?.own ? 'بیشترین خرج‌های خانواده' : 'بیشترین خرج‌ها';
  return (
    <HomeCard title="این ماه" class="month-flow" onOpen={onOpen}
      label={['این ماه:', split ? spokenFa(monthSplitFa(split)) : null,
        top.length > 0 ? `${topLabel}: ${top.map(([name, rial]) => `${name} ${faCompact(tomanOf(rial))} ${moneyUnit()}`).join('، ')}.` : null,
        'برای گزارش کامل باز کن'].filter((x) => x != null).join(' ')}>
      {split && <MonthSplitBody split={split} />}
      {top.length > 0 && (
        <span class="top-spend">
          <span class="caption">{topLabel}</span>
          {top.map(([name, rial]) => <CategoryShareRow key={name} name={name} rial={rial} total={month.spentRial} />)}
        </span>
      )}
    </HomeCard>
  );
}

/** Each part's colour (Home.kt splitTint): spent in muted ink, the dues a lighter wash of it, what is left in gain. */
const SPLIT_TINT: Record<IncomePart['kind'], string> = {
  SPENT: 'var(--on-surface-variant)',
  DUES: 'color-mix(in srgb, var(--on-surface-variant) 40%, transparent)',
  LEFT: 'var(--tertiary)',
};

/** The income as the whole, the bar, a row per part, and the words the parts cannot say (Home.kt MonthSplitBody). */
function MonthSplitBody({ split }: { split: MonthSplit }) {
  const bar = split.incomeRial > 0 && split.parts.length > 0;
  const total = split.parts.reduce((sum, p) => sum + p.rial, 0);
  return (
    <>
      {split.incomeRial > 0 && <LeadFigure figure={bidi(faCompact(tomanOf(split.incomeRial)))} tone="var(--tertiary)" tail={split.wholeLabel} />}
      {/* Floored like «پولت کجاست»: a sliver under the gap would be a part drawn as nothing. Past the
          income, the bar is all the parts and a mark stands where the income ends. */}
      {bar && (
        <span class="income-bar">
          <span class="income-parts">
            {split.parts.map((p) => <span key={p.kind} style={{ flexGrow: Math.max(p.rial / total, 0.015), background: SPLIT_TINT[p.kind] }} />)}
          </span>
          {split.incomeEnds != null && <span class="income-ends" style={{ insetInlineStart: `${split.incomeEnds * 100}%` }} />}
        </span>
      )}
      {split.parts.map((p) => (
        <span key={p.kind} class={`income-row${p.kind === 'LEFT' ? ' left' : ''}`}>
          {bar && <span class="dot" style={{ background: SPLIT_TINT[p.kind] }} />}
          <span class="name">{p.label}</span>
          <span class="figure amount">{bidi(faCompact(tomanOf(p.rial)))}</span>
          {p.share != null && <span class="figure pct">{p.share}</span>}
        </span>
      ))}
      {/* Short is said in ink, as آینده says a warning; the words carry it either way. */}
      {split.note && <span class={`month-left${split.incomeEnds != null ? ' short' : ''}`}>{split.note}</span>}
    </>
  );
}

/**
 * The make every card on خانه shares (Home.kt HomeCard): a 15px title with the chevron that says
 * the card is a door, and one spoken sentence for the whole of it.
 */
function HomeCard({ title, label, onOpen, class: cls = '', children }: {
  title: string; label: string; onOpen: () => void; class?: string; children: ComponentChildren;
}) {
  return (
    <button type="button" class={`home-card ${cls}`} onClick={onOpen} aria-label={label}>
      <span class="head"><span>{title}</span><Chevron size={18} /></span>
      {children}
    </button>
  );
}

/** A card's answer before its evidence: the figure at 26px, its sentence a step down. */
function LeadFigure({ figure, tone, tail, up }: { figure: string; tone: string; tail: string; up?: boolean }) {
  return (
    <span class="lead">
      <span class="lead-figure figure" style={{ color: tone }}>
        {up != null && <TrendCaret up={up} color={tone} size={10} />}
        {figure}
      </span>
      <span class="lead-tail">{tail}</span>
    </span>
  );
}

function MissingNote({ missing, coins }: { missing: string[]; coins: Coin[] }) {
  const names = [...new Set(missing.map((id) => resolveType(id, coins).fa))].join('، ');
  return <p class="missing-note">{`نرخ ${names} پیدا نشد و توی جمع حساب نشده. می‌تونی نرخش رو دستی وارد کنی.`}</p>;
}

// ---- دارایی: the bands --------------------------------------------------------------------------

function Holdings({ list, effective, coins, view, refreshing, errors }: {
  list: Holding[]; effective: Record<string, number>; coins: Coin[]; view: LedgerView;
  refreshing: ReadonlySet<string>; errors: ReadonlyMap<string, string>;
}) {
  // Banding by kind separates without moving anything: sections come out in stored order.
  const sections = [...holdingsByKind(list, coins)];
  return (
    <>
      {sections.map(([kind, held]) => {
        // The same function as the hero, so sections always add up to it; counted contributors, not
        // rows — a sum of one is the card below it said twice.
        const sum = computeTotals(held, effective);
        const counted = held.filter((h) => !h.excluded).length - sum.missing.length;
        return (
          <div key={kind}>
            {sections.length > 1
              ? <Section title={KIND_FA[kind]} trailing={counted > 1 ? <span class="sub figure">{`${faCompact(sum.toman, 2, true)} ${moneyUnit()}`}</span> : undefined} />
              : <div class="band-gap" />}
            <div class="band holdings">
              {held.map((h) => {
                const type = resolveType(h.typeId, coins);
                const bank = h.typeId === BANK_ID;
                return (
                  <HoldingRow key={holdingKey(h)} type={type} name={nameOr(h, type.fa)} amount={h.amount}
                    rate={rateIn(effective, h.typeId)} excluded={h.excluded}
                    // The bank row is not hers to edit — its amount comes from the messages.
                    onClick={() => (bank ? openSheet('bank') : openSheet('editHolding', { typeId: h.typeId, holdingKey: holdingKey(h) }))}
                    note={bank ? bankNote(view) : h.car ? carNoteFa(h.car, Date.now()) : null} wallet={h.wallet}
                    walletRefreshing={refreshing.has(holdingKey(h))} walletError={errors.get(holdingKey(h)) ?? null} />
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}

/**
 * «می‌خوام بخرم» (WishlistUi.kt wishlistItems): each item at today's price as a holding row, so a missing
 * rate reads «نرخش پیدا نشد» exactly as a holding's does; the sum by the holdings' own rule; and the add
 * row closing the band.
 */
function Wishlist({ effective, coins }: { effective: Record<string, number>; coins: Coin[] }) {
  const wanted = pref('wanted');
  const totals = wantedTotals(wanted, effective);
  const counted = wanted.length - totals.missing.length;
  return (
    <div>
      <Section title={WISHLIST_FA}
        trailing={counted > 1 ? <span class="sub figure">{`${faCompact(totals.toman, 2, true)} ${moneyUnit()}`}</span> : undefined} />
      <div class="band holdings">
        {wanted.map((w) => {
          const type = resolveType(w.typeId, coins);
          return (
            <HoldingRow key={w.id} type={type} name={wantedName(w, type.fa)} amount={w.amount} rate={rateIn(effective, w.typeId)}
              excluded={false} onClick={() => openSheet('wanted', { typeId: w.typeId, id: w.id })}
              note={w.car ? carNoteFa(w.car, Date.now()) : null} wallet={null} walletRefreshing={false} walletError={null} />
          );
        })}
        <button type="button" class="band-row add-row" onClick={() => openSheet('pickType', { wish: true })}>
          <PlusMark size={20} />یه چیز تازه
        </button>
      </div>
      {/* The sum above left these out: say which, the way the total's own note does. */}
      {counted > 1 && totals.missing.length > 0 && (
        <p class="wish-missing">{wantedMissingFa([...new Set(totals.missing)].map((id) => resolveType(id, coins).fa).join('، '))}</p>
      )}
    </div>
  );
}

/** The bank row's second line — see derived.ts `bankCountNoteFa`. */
const bankNote = (view: LedgerView): string => bankCountNoteFa(view.bankAccounts, Date.now());

const shortWalletAddress = (address: string): string =>
  address.length <= 15 ? address : `${address.slice(0, 7)}...${address.slice(-5)}`;

function HoldingRow({ type, name, amount, rate, excluded, onClick, note, wallet, walletRefreshing, walletError }: {
  type: AssetType; name: string; amount: number; rate: number | null; excluded: boolean; onClick: () => void;
  note: string | null; wallet: WalletLink | null; walletRefreshing: boolean; walletError: string | null;
}) {
  const valued = valuedInToman(type);
  const held = `${faHeld(amount, type.dec)} ${bidi(type.unitFa)}`;
  // Null when this line is a sentence rather than an amount-and-rate pair.
  const shownRate = rate != null && note == null && !valued ? faRate(shownOf(rate)) : null;
  const visibleStatus = wallet && (walletRefreshing ? `در حال گرفتن از ${wallet.networkFa}`
    : walletError != null ? 'به‌روز نشد  •  موجودی قبلی نشون داده می‌شه'
      : `${wallet.networkFa}  •  ${bidi(shortWalletAddress(wallet.address))}`);
  const spokenStatus = wallet && (walletRefreshing ? `در حال گرفتن موجودی از ${wallet.networkFa}`
    : walletError != null ? 'موجودی به‌روز نشد؛ موجودی قبلی نشون داده می‌شه'
      : `خوندن خودکار از ${wallet.networkFa}، آدرس ${wallet.address}`);
  return (
    <button type="button" class="band-row" onClick={onClick}>
      <span class="holding">
        {/* Set aside dims the badge, and only by colour elsewhere: alpha took the caption below every floor. */}
        <span class={excluded ? 'dim' : ''}><AssetIcon type={type} network={wallet?.network} /></span>
        <span class="body">
          <span class="top">
            <span class="grow"><RowTitle text={name} max={17} class={excluded ? 'off' : ''} /></span>
            <span class="ends">
              {excluded ? (
                <>
                  {rate != null && <RowAmount toman={amount * rate} struck class="off" />}
                  <span class="state">توی جمع حساب نشده</span>
                </>
              ) : rate == null ? <span class="missing">نرخش پیدا نشد</span>
                : <RowAmount toman={amount * rate} unit={moneyUnit()} />}
            </span>
          </span>
          {shownRate == null ? (
            <span class="sub"><span class="held">{note ?? (valued ? 'دستی وارد شده' : held)}</span></span>
          ) : (
            // The rate is measured first: when the line cannot hold both, her amount gives way.
            <span class="sub">
              <span class="held">{held}</span>
              <span class="rate">•  نرخ <b>{shownRate}</b></span>
            </span>
          )}
          {wallet && <span class={`wallet${walletError != null ? ' error' : ''}`} aria-label={spokenStatus ?? undefined}>{visibleStatus}</span>}
        </span>
      </span>
    </button>
  );
}

/**
 * A member's section head (AssetsUi.kt FamilyAssetHead): their face, their total, and when they sent
 * it — amber once the figures are old, the words saying it first.
 */
function FamilyAssetHead({ shared }: { shared: FamilyAssetView }) {
  const now = useNow();
  const ago = sharedAgoFa(shared.updatedAt, now);
  return (
    <div class="section member-assets-head">
      <MemberFace name={shared.name} avatar={shared.avatar} size={32} />
      <span class="who">
        <span class="line">
          <h2>{`دارایی ${shared.name}`}</h2>
          {/* A sum of one is the row below it said twice. */}
          {shared.items.length > 1 && <span class="sub figure">{`${faCompact(shared.totalToman, 2, true)} ${moneyUnit()}`}</span>}
        </span>
        {ago && <span class={`ago${sharedStale(shared.updatedAt, now) ? ' stale' : ''}`}>{ago}</span>}
      </span>
    </div>
  );
}

/**
 * One band per member (AssetsUi.kt FamilyAssetBand): her holdings' anatomy, read-only. Each row leads
 * with what its name says it is — the bank's logo, the asset's mark, or the tab's two coins for a name
 * she chose herself; largest first, an empty line last and quiet. Outlined, not filled: the app's mark
 * for «not a button». The figures are the owner's, as sent.
 */
function FamilyAssetBand({ shared, coins }: { shared: FamilyAssetView; coins: Coin[] }) {
  const rows = useMemo(() => [...shared.items].sort((a, b) => b.toman - a.toman), [shared.items]);
  return (
    <div class="band holdings family">
      {rows.length === 0 && <p class="band-row muted" style={{ fontSize: 'calc(13px * var(--text))' }}>فعلاً چیزی برای نمایش نفرستاده.</p>}
      {rows.map((item, i) => {
        const empty = item.toman <= 0;
        return (
          <div class="band-row" key={i}>
            <span class="holding">
              <span class={empty ? 'dim' : ''}><SharedMark name={item.name} coins={coins} /></span>
              <span class="body top">
                <span class="grow"><RowTitle text={item.name} max={17} class={empty ? 'off' : ''} /></span>
                <RowAmount toman={item.toman} unit={moneyUnit()} class={empty ? 'off' : ''} />
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function SharedMark({ name, coins }: { name: string; coins: Coin[] }) {
  const bank = sharedBankOf(name);
  // Ringed: on this unfilled band in the light theme a white plate on the white page is no disc at all.
  if (bank) return <span class="plate-ring"><BankLogo bank={bank.name} size={44} /></span>;
  const type = sharedTypeOf(name, coins);
  if (type) return <AssetIcon type={type} />;
  return <span class="shared-mark" aria-hidden="true"><TabIcon tab="ASSETS" /></span>;
}

/** It names the button rather than repeating it: two identical pills read as a mistake. */
function EmptyHint() {
  return (
    <div class="empty-hint">
      <span class="disc"><TabIcon tab="ASSETS" /></span>
      <h2>هنوز چیزی اضافه نکردی</h2>
      <p>پول نقد، دلار، طلا، سکه یا رمزارز رو از دکمه «+ دارایی» بالای صفحه اضافه کن تا جمعشون رو ببینی.</p>
    </div>
  );
}

// Stable components, so the shell keeps each tab mounted with its own scroll.
const HomeTab = () => <HomeList portfolio={false} />;
const AssetsTab = () => <HomeList portfolio />;
registerTab('HOME', { Component: HomeTab });
registerTab('ASSETS', { Component: AssetsTab });

// ---- خانه: the total's own story ------------------------------------------------------------------

/**
 * Whether she is any richer, or the dollar simply went up (Home.kt DollarLensCard): the answer
 * first, then the two moves on one scale — hers in the spending-share colour, the dollar's muted,
 * because the dollar is the yardstick and not a second account.
 *
 * `unit` re-reads it in coins or grams of gold, chosen by the PillToggle on its own line under the
 * title. A button cannot hold buttons, so this card alone is a div: its door is a button stretched
 * under everything, and the toggle sits above the door (home.css .lens-card).
 */
function DollarLensCard({ lens, unit, asset }: { lens: DollarLens; unit: LensUnit; asset: AssetLens | null }) {
  const usd = unit.id === 'usd';
  const [figure, tail] = lensChangeFa(lens.real);
  const label = usd
    ? `به دلار: ${figure} ${tail}. دارایی‌ات ${lensWords(lens.wealth)}، نرخ دلار ${lensWords(lens.dollar)}. برای گزارش دارایی باز کن`
    : assetLensSpokenFa(unit, asset);
  return (
    <div class="home-card lens-card">
      <button type="button" class="lens-door" onClick={() => openReport('ASSETS')} aria-label={label} />
      <span class="head" aria-hidden="true"><span>{unit.title}</span><Chevron size={18} /></span>
      <PillToggle options={LENS_UNITS} selected={unit} label={(u) => u.fa} onSelect={(u) => setPref('lensUnit', u.id)} />
      <span class="lens-body" aria-hidden="true">
        {usd ? <LensChange lens={lens} unit={unit} lead /> : <AssetLensBody unit={unit} asset={asset} />}
      </span>
    </div>
  );
}

/** The verdict and its two bars, against whichever rate `unit` names (Home.kt LensChange). */
function LensChange({ lens, unit, lead }: { lens: DollarLens; unit: LensUnit; lead: boolean }) {
  const flat = Math.abs(lens.real) < 0.05;
  const tone = flat ? 'var(--on-surface-variant)' : lens.real > 0 ? 'var(--tertiary)' : 'var(--error)';
  const [figure, tail] = lensChangeFa(lens.real);
  const up = flat ? undefined : lens.real > 0;
  const top = Math.max(Math.abs(lens.wealth), Math.abs(lens.dollar));
  return (
    <>
      {lead ? <LeadFigure figure={figure} tone={tone} tail={tail} up={up} /> : (
        // Under the coin count it is the evidence, not the answer: the same words a size down.
        <span class="lens-change">
          <span class="figure" style={{ color: tone }}>{up != null && <TrendCaret up={up} color={tone} size={8} />}{figure}</span>
          <span class="tail">{tail}</span>
        </span>
      )}
      <span class="lens-bars">
        <LensBar label="دارایی‌ات" percent={lens.wealth} top={top} tint="var(--primary)" />
        <LensBar label={unit.rateFa} percent={lens.dollar} top={top} tint="var(--on-surface-variant)" />
      </span>
    </>
  );
}

/**
 * The total in coins or grams — «۱۲٫۴ سکه امامی» — then the dollar card's comparison against that
 * asset's rate, when the base day's rate was recorded (Home.kt AssetLensBody). Without it, one
 * quiet line says why; with no rate today, the words say that instead of a figure.
 */
function AssetLensBody({ unit, asset }: { unit: LensUnit; asset: AssetLens | null }) {
  if (!asset) return <span class="lead-note ink">{lensNoRateFa(unit)}</span>;
  return (
    <>
      <LeadFigure figure={lensAmountFa(asset.amount)} tone="var(--on-surface)" tail={unit.fa} />
      {asset.change ? <LensChange lens={asset.change} unit={unit} lead={false} /> : <span class="lead-note">{lensNoHistoryFa(unit)}</span>}
    </>
  );
}

/** The shortest a lens bar is drawn while it still reads as a move rather than as none. */
const LENS_FLOOR = 0.04;

function LensBar({ label, percent, top, tint }: { label: string; percent: number; top: number; tint: string }) {
  const flat = Math.abs(percent) < 0.05;
  const width = flat || top <= 0 ? 0 : Math.min(1, Math.max(LENS_FLOOR, Math.abs(percent) / top));
  return (
    <span class="lens-bar">
      <span class="lens-label">{label}</span>
      <span class="lens-track">{width > 0 && <span style={{ width: `${width * 100}%`, background: tint }} />}</span>
      <span class="lens-pct figure">
        {!flat && <TrendCaret up={percent > 0} color="var(--on-surface-variant)" size={8} />}
        {faChange(percent)}
      </span>
    </span>
  );
}

/**
 * What the total is made of, largest first (Home.kt WhereMoneyIs), led by the share that matters
 * most in a rial economy: how much of it is still Toman.
 */
function WhereMoneyIs({ composition, lens, usdNow }: {
  composition: Array<[Kind, number]>; lens: DollarLens | null; usdNow: number | null;
}) {
  const total = composition.reduce((sum, [, v]) => sum + v, 0);
  if (total <= 0) return null;
  const parts = [...composition].sort((a, b) => b[1] - a[1]);
  const toman = composition.find(([kind]) => kind === 'CASH')?.[1];
  // The share's price: today's Toman at the dollar of the lens's first day. Under a twentieth of a
  // percent, or under a dollar, it is a sentence about nothing.
  const cost = toman != null && lens && usdNow != null && usdNow > 0 && Math.abs(lens.dollar) >= 0.05
    ? heldTomanCostUsd(lens, toman, usdNow) : null;
  const costWords = cost != null && Math.abs(cost) >= 1
    ? `با نرخ دلار ۳۰ روز پیش، همین پول تومنی ${bidi(faUsd(Math.abs(cost)))} ${cost > 0 ? 'بیشتر' : 'کمتر'} می‌ارزید.` : null;
  return (
    <HomeCard title="پولت کجاست" onOpen={() => openReport('ASSETS')}
      label={`پولت کجاست: ${parts.map(([kind, v]) => `${KIND_FA[kind]} ${spokenFa(faShare(v / total))}`).join('، ')}. ${costWords ? `${costWords} ` : ''}برای گزارش دارایی باز کن`}>
      {toman != null && <LeadFigure figure={faShare(toman / total)} tone="var(--on-surface)" tail="از دارایی‌ات به تومانه" />}
      {toman != null && costWords && <span class="lead-note">{costWords}</span>}
      {/* Floored like the month's bar: a sliver under the gap would be a kind she holds drawn as none. */}
      <span class="where-bar">
        {parts.map(([kind, v]) => <span key={kind} style={{ flexGrow: Math.max(v / total, 0.015), background: BAR_TINT[kind] }} />)}
      </span>
      <span class="where-legend">
        {parts.map(([kind, v]) => (
          <span key={kind} class="where-kind">
            <span class="dot" style={{ background: BAR_TINT[kind] }} />
            <span class="name">{KIND_FA[kind]}</span>
            <span class="figure">{faShare(v / total)}</span>
          </span>
        ))}
      </span>
    </HomeCard>
  );
}

/** How many rows خانه shows of دفتر — enough to see the day moving, few enough to stay a glance. */
const RECENT_ROWS = 4;

/** The newest RECENT_ROWS of the ledger, as دفتر lists them: hidden duplicates left out. */
export const recentEntries = (entries: LedgerEntry[]): LedgerEntry[] =>
  entries.filter((e) => !e.duplicate).sort((a, b) => b.txn.at - a.txn.at).slice(0, RECENT_ROWS);

/**
 * The newest few rows of دفتر, on the paper (Home.kt RecentActivity); the section head above is the
 * door to the rest. Under a plain day name and never the ledger's day total: four rows are not a whole day.
 */
function RecentActivity({ entries }: { entries: LedgerEntry[] }) {
  const today = useTehranDay();
  if (!entries.length) return null;
  const days: Array<[number, LedgerEntry[]]> = [];
  for (const e of entries) {
    const last = days[days.length - 1];
    if (last && last[0] === e.txn.day) last[1].push(e);
    else days.push([e.txn.day, [e]]);
  }
  return (
    <div class="recent">
      {days.map(([day, rows]) => (
        <div key={day}>
          <h3 class="recent-day">{faDay(day, today)}</h3>
          {rows.map((e) => <TimelineRow key={`${e.txn.ref}:${e.categoryId}`} entry={e} onClick={() => openTxn(e.txn.ref)} />)}
        </div>
      ))}
    </div>
  );
}
