/**
 * آینده — BudgetUi.kt: the caps she keeps, the goals she is saving for, the installments she is
 * paying off, and her own verdict on her own spending. That is the whole reward system: no points,
 * no streaks, no confetti — a limit she chose, a figure she is working towards, and her answer to
 * «ارزش داشت؟».
 *
 * One screen, laid out by what asks for her (future.ts): «سررسیدها» — installments, bills and cheques
 * in one band, what is late or soonest first, the month's calendar its last row — then «بودجه‌ها»,
 * «هدف‌ها», «می‌خوام بخرم» and the door to طلب و بدهی (loansUi.tsx). A kind she has none of takes no
 * room: the title's «+ تازه» is the one way to add, and it asks which kind. Every row opens its own
 * sheet, and delete lives inside that sheet behind the two-tap confirm.
 *
 * Sheets are opened by id and resolve their row fresh on every render: the ledger can move under
 * an open sheet (a pasted message, a refile synced in), and a held snapshot would pin the sheet to
 * figures the screen behind it no longer shows. A row deleted elsewhere resolves to nothing and
 * the sheet simply closes.
 */
import { Fragment } from 'preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  BUDGET_PERIODS, BUDGET_TOTAL_FA, BudgetLevel, BudgetPeriod, budgetCapFa, budgetConflicts, budgetDaysLeftFa, budgetFigureFa,
  budgetNoteFa, budgetScopeFa, budgetScopeNoteFa, budgetShareFa, budgetTotalNoteFa, budgetUnitFa,
} from './budget';
import type { BudgetProgress } from './budget';
import { carNoteFa } from './cars';
import { catalog, resolveType } from './catalog';
import type { AssetType } from './catalog';
import {
  CHEQUE_RECEIVED_NOTE_FA, chequeBankFa, chequeDateDigits, chequeTitleFa, chequeWarningFa, chequeWhenFa, isReceived,
  parseChequeDate, typedDeadline,
} from './cheques';
import { currentEffective } from './data';
import { CategoryGrid } from './categoryGrid';
import { CategoryIcon, customGlyphs, glyphOf, hueCss } from './categoryIcon';
import type { CategoryGlyph } from './categoryIcon';
import { useLedger } from './derived';
import type { LedgerView } from './derived';
import { requestFamilySync, useFamily } from './family';
import { faDayMonth } from './loans';
import { bidi, faCompact, faDate, faDay, faDigits, faNumber, faOrdinal, faWeekdayDate, fieldNumber, ltrFigure, parseAmount, spokenFa, today as tehranToday, tomanOf, moneyUnit } from './format';
import {
  GOAL_AT_TODAY_FA, GOAL_COUNTING_FA, GOAL_HORIZONS, GoalHorizon, GoalKind, WORTH_IT_ANSWERS, goalFigureFa, goalNoteFa, goalUnitCountingFa,
  goalWindowFa,
} from './goals';
import type { GoalProgress } from './goals';
import {
  BILL_CYCLES, INSTALLMENT_NO_CANDIDATES_FA, INSTALLMENT_OWED_NOTE, INSTALLMENT_PAY_BY_HAND_FA, MAX_INSTALLMENTS, NO_END,
  billDatesFa, billNameSuggestions, billsLeftFa, billsLeftThisMonth, cycleOf,
  editedFirstDue, editedInstallment, firstInstallmentDue, inUnit, installmentBelowLinkedFa, installmentCount, installmentDueOn,
  installmentEditFa, installmentProgress, installmentImpliedFa, installmentInterestFa, installmentLeftFa,
  installmentLineFa, installmentLockedFa, installmentMonthlyFa, installmentNoteFa, installmentOwedFa, installmentPaidBy, installmentPaidOfFa, installmentPayPrefill,
  installmentSplitFa, installmentSummary,
  installmentUnitChips, installmentUnitSearch, installmentUnitTodayFa, installmentUnitWordFa, installmentUnits,
  installmentUpcomingIndex, installmentsUnpriced, installmentsUnpricedFa, isBill, rateBpOf, rialAt, rialToField, tomanFieldToRial,
} from './installments';
import type { BillCycle, InstallmentProgress, InstallmentSummary } from './installments';
import { jalaliMonthsAfter, jalaliOf, tehranDay } from './jalali';
import { installmentWindow } from './duesCalendar';
import type { WindowPayment } from './duesCalendar';
import { DayPicker, DueMark, DuesDoor, soonDays, toneOf } from './duesCalendarUi';
import {
  FUTURE_ADD_FA, FUTURE_ADD_LABEL_FA, FUTURE_ADD_WORD_FA, FUTURE_BUDGETS_FA, FUTURE_CHOICES, FUTURE_DUES_FA, FUTURE_EMPTY_FA,
  FUTURE_EMPTY_TITLE_FA, FUTURE_GOALS_FA, budgetsByUrgency, futureDues, goalsByUrgency,
} from './future';
import type { FutureKind } from './future';
import { HoldingRow } from './home';
import { rateIn } from './homeSheets';
import { CheckMark, Chevron, PlusMark, SearchMark, TabIcon } from './icons';
import { LoansDoor } from './loansUi';
import { BankLogo } from './logos';
import { DigitsField, ManualTxnSheet } from './manualTxn';
import type { Category, Goal, LedgerEntry, Txn } from './model';
import { closeSheet, openSheet, registerSheet, registerTab, selectTab, showNotice } from './nav';
import {
  PAYMENTS_SHOWN, PAYMENT_EXACT_FA, PAYMENT_NO_SUGGESTION_FA, PAYMENT_RESULTS, PAYMENT_SEARCH_HINT_FA, PAYMENT_SEARCH_LABEL_FA,
  paymentBankOf, paymentHead, paymentLines, paymentMoreFa, paymentNoMatchFa, paymentSearch, paymentSuggestions, paymentsOlderFa,
} from './paymentPicker';
import type { PaymentHead, PaymentLine } from './paymentPicker';
import {
  addBudget, addGoal, addInstallment, addInstallmentFrom, deleteGoal, editBudget, editGoal, editInstallment, keepBudget,
  payInstallmentByHand, readPlans,
  saveCheque, setChequePassed, setInstallmentPayment,
} from './plans';
import type { Plans } from './plans';
import { CAT_TRANSFER, categoryChoices } from './rules';
import { Band, DoorRow } from './settings';
import { bankFa } from './sms';
import { dataVersion, pref } from './state';
import { CategoryDisc, ledgerMarkFa } from './timeline';
import {
  AmountField, ArmedButton, ChipChoice, ListAdd, Panel, PillButton, Screen, SegmentedChoice, Sheet, SheetLabel, SheetTitle, SuggestionStrip,
  SignedFigure, TextField, TitleAddButton, useChangedSinceOpen } from './ui';
import { WISHLIST_FA, wantedMissingFa, wantedName, wantedTotals } from './wishlist';
import './wishlistUi';
import { BinPair, SheetActs } from './editsUi';
import { GoalChart } from './goalChart';
import './budgetUi.css';

// ─────────────────────────── shared reads ───────────────────────────

/** The ledger and the plans read off it. The view is memoised per data version, household and Tehran day — all the plans read. */
export function usePlans(): { view: LedgerView; plans: Plans } {
  const view = useLedger();
  // The plans are read from tables the ledger does not read, so the ledger's identity alone no longer says they moved.
  const plans = useMemo(() => readPlans(view.allEntries, view.entries), [view, dataVersion()]);
  return { view, plans };
}

/** Every edit the household can see asks for a sync, as the phone's view model does after each one. */
function synced(paired: boolean, action: () => void): () => void {
  return () => {
    action();
    if (paired) requestFamilySync(true);
  };
}

/**
 * A sheet's way out, once: a second closeSheet() before the first history pop lands would pop the
 * page underneath too. `then` runs after, as Kotlin's `close { … }` hides the sheet and then acts.
 */
function useClose(): (then?: () => void) => void {
  const done = useRef(false);
  return (then) => {
    if (!done.current) {
      done.current = true;
      closeSheet();
    }
    then?.();
  };
}

/** Closes the sheet when what it was opened on is gone — deleted here or on another phone. */
function useGone(gone: boolean, close: () => void): void {
  useEffect(() => { if (gone) close(); }, [gone]);
}

// ─────────────────────────── notifications ───────────────────────────

const noteListeners = new Set<() => void>();

/** Whether this browser will show a note. No API at all (Safari outside a home-screen app) is «no». */
export const canNotify = (): boolean => typeof Notification !== 'undefined' && Notification.permission === 'granted';

/**
 * The card's button. Denied is denied for good in a browser — there is no settings page to send her
 * to — so the card simply stays, as it does on the phone until the switch is on.
 */
export async function askNotify(): Promise<void> {
  if (typeof Notification === 'undefined') return;
  await Notification.requestPermission();
  for (const l of noteListeners) l();
}

/** [canNotify], re-rendering the caller when [askNotify] gets an answer. */
export function useCanNotify(): boolean {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    noteListeners.add(l);
    return () => { noteListeners.delete(l); };
  }, []);
  // ponytail: a permission changed in the browser's own settings shows on the next render; a
  // `permissions.query` onchange would make it live if that ever matters.
  return canNotify();
}

/**
 * Notifications are off and the screen has something it would otherwise have said out loud. Not an
 * error colour: nothing is broken, the app has been told to stay quiet. The card is shared and the
 * sentence is not — each screen names its own loss.
 */
export function NotifyBlockedCard({ what, onAsk = askNotify }: { what: string; onAsk?: () => void }) {
  return (
    <div class="plan-row notify-card" style={{ borderRadius: 'var(--r-group)' }}>
      <p class="plan-name">اعلان‌ها خاموشن</p>
      <p class="notify-what">{what}</p>
      {/* A browser with no notification API has nothing to ask; the sentence still stands. */}
      {typeof Notification !== 'undefined' && (
        <div class="mt-s"><PillButton voice="primary" label="روشن کردن اعلان" onClick={() => onAsk()} /></div>
      )}
    </div>
  );
}

// ─────────────────────────── the screen ───────────────────────────

/** Where a row sits in its band: the group's corners on the outer rows, square in between. */
function bandShape(index: number, count: number): string {
  const r = 'var(--r-group)';
  if (count === 1) return r;
  if (index === 0) return `${r} ${r} 0 0`;
  if (index === count - 1) return `0 0 ${r} ${r}`;
  return '0';
}

/** Where خانه's rows land: a due at the head of «سررسیدها», a cap at «بودجه‌ها» — the tab opens on what was tapped. */
let landing: 'future-dues' | 'future-budgets' | null = null;
export function openFuture(at: 'future-dues' | 'future-budgets'): void {
  landing = at;
  selectTab('BUDGET');
}

function BudgetScreen() {
  const { view, plans } = usePlans();
  const canNote = useCanNotify();
  const { budgets, goals, installments } = plans;
  const cheques = [...plans.cheques, ...plans.receivedCheques];
  const custom = customGlyphs(view.managedCategories);
  const days = pref('installmentReminder');
  const today = tehranToday();
  const wanted = pref('wanted');
  const people = pref('loans').people.length;
  // Only raised where there is something to be quiet about — never the launch-time prompt.
  const notifyBlocked = (budgets.length > 0 ||
    (days >= 0 && (installments.some((p) => !p.done) || cheques.length > 0))) && !canNote;
  const caps = budgets.map((b) => b.goal);
  const dues = futureDues(installments, cheques);
  // A cheque already passed still has its day on the calendar, so the door outlives the rows.
  const anyDue = dues.length > 0 || plans.passedCheques.length > 0;
  const empty = !anyDue && budgets.length === 0 && goals.length === 0 && wanted.length === 0 && people === 0;

  // After the shell has put the tab back where she left it (app.tsx useScrollPerView, a layout effect).
  useEffect(() => {
    const at = landing && document.getElementById(landing);
    if (!at || at.offsetParent == null) return;
    // The dues lead the page, so a due lands on the page's own top, title and all.
    if (landing === 'future-dues') scrollTo(0, 0); else at.scrollIntoView({ block: 'start' });
    landing = null;
  });

  return (
    <Screen title="آینده"
      trailing={<TitleAddButton word={FUTURE_ADD_WORD_FA} label={FUTURE_ADD_LABEL_FA} onClick={() => openSheet('futureAdd')} />}>
      <div class="future">
        {empty && <FutureEmpty />}
        {/* Above everything it would have said out loud: it is the reason the page is silent. */}
        {notifyBlocked && (
          <NotifyBlockedCard what={budgets.length === 0
            // No budget means it was raised for the installment and cheque reminders alone.
            ? 'تا اعلان روشن نباشه، یادآوری سررسید قسط‌ها و چک‌ها بهت نمی‌رسه.'
            : 'بودجه‌هات همین‌جا حساب می‌شن، ولی تا اعلان روشن نباشه بیرون از برنامه خبری بهت نمی‌رسه.'} />
        )}

        {anyDue && (
          <>
            <SectionLabel id="future-dues">{FUTURE_DUES_FA}</SectionLabel>
            <InstallmentSummaryLines summary={installmentSummary(installments, today)}
              billsLeft={billsLeftThisMonth(installments, today)}
              unpriced={installments.length > 1 ? installmentsUnpriced(installments) : []} />
            {/* One band for everything with a day on it, what is late or soonest first; the month they belong to closes it. */}
            {dues.map((due, i) => (due.kind === 'CHEQUE' ? (
              <ChequeCard key={due.cheque.id} cheque={due.cheque} today={today} radius={bandShape(i, dues.length + 1)}
                warning={chequeWarningFa(due.cheque, cheques, view.bankAccounts, today, days)}
                onOpen={() => openSheet('cheque', { id: due.cheque.id })} />
            ) : (
              <InstallmentCard key={due.progress.plan.id} progress={due.progress} today={today} radius={bandShape(i, dues.length + 1)}
                onOpen={() => openSheet('installmentPayments', { id: due.progress.plan.id })}
                onRecord={() => openSheet('installmentPayments', { id: due.progress.plan.id })} />
            )))}
            <DuesDoor plans={plans} radius={bandShape(dues.length, dues.length + 1)} />
          </>
        )}

        {budgets.length > 0 && (
          <>
            <SectionLabel id="future-budgets">{FUTURE_BUDGETS_FA}</SectionLabel>
            {budgetsByUrgency(budgets).map((budget, i) => (
              <Fragment key={budget.goal.id}>
                {budgetConflicts(caps, budget.goal).length > 0 && (
                  <p class="plan-dup">بودجهٔ تکراری؛ بازش کن و سقفی که می‌خوای بمونه رو انتخاب کن.</p>
                )}
                <BudgetCard budget={budget} radius={bandShape(i, budgets.length)} divided={i < budgets.length - 1} custom={custom}
                  onOpen={() => openSheet('budget', { id: budget.goal.id })} />
              </Fragment>
            ))}
          </>
        )}

        {goals.length > 0 && (
          <>
            <SectionLabel>{FUTURE_GOALS_FA}</SectionLabel>
            {goalsByUrgency(goals).map((progress, i) => (
              <GoalCard key={progress.goal.id} progress={progress} radius={bandShape(i, goals.length)} divided={i < goals.length - 1}
                onOpen={() => openSheet('goal', { id: progress.goal.id })} />
            ))}
          </>
        )}

        {/* Under the goals: both are what she is saving towards, one as a sum and one as a thing. */}
        {wanted.length > 0 && <Wishlist />}

        {people > 0 && (
          <>
            <SectionLabel>طلب و بدهی</SectionLabel>
            <LoansDoor />
          </>
        )}
      </div>
    </Screen>
  );
}

/** The tab before she has added anything (دارایی's EmptyHint): it names the button rather than repeating it. */
function FutureEmpty() {
  return (
    <div class="empty-hint">
      <span class="disc"><TabIcon tab="BUDGET" /></span>
      <h2>{FUTURE_EMPTY_TITLE_FA}</h2>
      <p>{FUTURE_EMPTY_FA}</p>
    </div>
  );
}

/**
 * «می‌خوام بخرم» (WishlistUi.kt WishlistSection): each item at today's price as a holding row, so a
 * missing rate reads «نرخش پیدا نشد» exactly as a holding's does, and the sum by the holdings' own rule.
 */
function Wishlist() {
  const wanted = pref('wanted');
  const effective = currentEffective();
  const coins = pref('rates')?.coins ?? [];
  const totals = wantedTotals(wanted, effective);
  const counted = wanted.length - totals.missing.length;
  return (
    <>
      <SectionLabel trailing={counted > 1 ? <span class="sub figure">{`${faCompact(totals.toman, 2, true)} ${moneyUnit()}`}</span> : undefined}>
        {WISHLIST_FA}
      </SectionLabel>
      <div class="band holdings wish-band">
        {wanted.map((w) => {
          const type = resolveType(w.typeId, coins);
          return (
            <HoldingRow key={w.id} type={type} name={wantedName(w, type.fa)} amount={w.amount} rate={rateIn(effective, w.typeId)}
              excluded={false} onClick={() => openSheet('wanted', { typeId: w.typeId, id: w.id })}
              note={w.car ? carNoteFa(w.car, Date.now()) : null} wallet={null} walletRefreshing={false} walletError={null} />
          );
        })}
      </div>
      {/* The sum above left these out: say which, the way the total's own note does. */}
      {counted > 1 && totals.missing.length > 0 && (
        <p class="wish-missing">{wantedMissingFa([...new Set(totals.missing)].map((id) => resolveType(id, coins).fa).join('، '))}</p>
      )}
    </>
  );
}

/**
 * «چی اضافه می‌کنی؟» — the tab's one way to add, behind the title's «+ تازه»: every kind it holds as a
 * door to that kind's own sheet, each with the line that says what it is for.
 */
function FutureAddSheet() {
  const start: Record<FutureKind, () => void> = {
    INSTALLMENT: () => openSheet('installment'),
    CHEQUE: () => openSheet('cheque'),
    BUDGET: () => openSheet('budget'),
    GOAL: () => openSheet('goal'),
    WANTED: () => openSheet('pickType', { wish: true }),
    LOAN: () => openSheet('loanAccount'),
  };
  return (
    <Sheet label={FUTURE_ADD_FA}>
      <SheetTitle>{FUTURE_ADD_FA}</SheetTitle>
      <div class="future-kinds">
        <Band>
          {FUTURE_CHOICES.map((c) => <DoorRow key={c.kind} title={c.title} subtitle={c.sub} glyph={c.glyph} onClick={start[c.kind]} />)}
        </Band>
      </div>
    </Sheet>
  );
}

/** The band title: one size and weight for every section, so the page reads as one document. */
function SectionLabel({ children, trailing, id }: { children: ComponentChildren; trailing?: ComponentChildren; id?: string }) {
  return <div class="plan-section" id={id}><h2>{children}</h2>{trailing}</div>;
}

/**
 * One row of a band, and the whole row is the way into its sheet — a row-sized target needs no
 * second button. A hairline under every card but a band's last.
 */
function BandCard({ radius, divided, onOpen, label, tone, children }: {
  radius: string; divided: boolean; onOpen: () => void; label?: string; tone: string; children: ComponentChildren;
}) {
  return (
    <button type="button" class={`plan-row${divided ? ' divided' : ''}`} style={{ borderRadius: radius, '--tone': tone }} aria-label={label} onClick={onOpen}>
      {children}
    </button>
  );
}

/** «ویرایش» — the word for what tapping the card does, not a target of its own. */
function EditHint({ label = 'ویرایش' }: { label?: string }) {
  return <span class="plan-hint">{label}</span>;
}

/**
 * «۳۲ از ۵۰ میلیون» on one line, stepping down from 20px to 14px rather than wrapping: broken over
 * two lines it reads as two amounts instead of one out of the other. The step is an estimate from
 * its length against the row's width, the same kind the transaction page's figure makes (`--fit`).
 * [quiet] follows it a step back, in the muted ink: a plan's «از» the whole.
 */
function FitFigure({ text, quiet }: { text: string; quiet?: string }) {
  const chars = [...(text + (quiet ?? '')).replace(/[⁦-⁩]/g, '')].length;
  return (
    <span class="plan-fit">
      <span class="figure plan-figure" style={{ '--fit': Math.max(1, chars * FIT_EM_PER_CHAR) }}>
        {text}{quiet && <span class="plan-of">{quiet}</span>}
      </span>
    </span>
  );
}
/** Modam at the figure width averages about .43em a character, digits and words alike; a little over it steps down before it clips. */
const FIT_EM_PER_CHAR = 0.45;

/** The bar cannot overflow: being over is said in words and colour, never drawn past the track. */
function Bar({ share }: { share: number }) {
  return <span class="plan-bar" aria-hidden="true"><span style={{ width: `${share * 100}%` }} /></span>;
}

/** The mark a total wears: a ring drawn full — the whole of something, and not one of the rooms. */
function TotalMark({ size = 20 }: { size?: number }) {
  const r = size * 0.42;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" focusable="false" style={{ color: 'var(--mark)', display: 'block' }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" stroke-width={1.6} />
      <circle cx={size / 2} cy={size / 2} r={r * 0.5} fill="currentColor" />
    </svg>
  );
}

/** The category's own mark on its disc, as the picker draws it; the total's ring in `primary`. */
function BudgetDisc({ budget, custom }: { budget: BudgetProgress; custom: Record<string, CategoryGlyph> }) {
  const glyph = glyphOf(budget.categoryFa, custom);
  return (
    <span class="disc plan-disc" style={{ '--mark': budget.total ? 'var(--primary)' : hueCss(glyph) }}>
      {budget.total ? <TotalMark /> : <CategoryIcon glyph={glyph} size={20} color="var(--mark)" />}
    </span>
  );
}

/** How the four levels speak: `error` only when over, amber for both thresholds, else `primary`. */
function budgetTone(level: number): string {
  if (level === BudgetLevel.OVER) return 'var(--error)';
  if (level === BudgetLevel.NEAR || level === BudgetLevel.CLOSE) return 'var(--secondary)';
  return 'var(--primary)';
}

/**
 * One cap: which category, how much of it is gone, how long is left, and one sentence when there is
 * something to say. The percent is not clamped — «۱۳۰٪» is exactly the number she needs.
 */
function BudgetCard({ budget, radius, divided, custom, onOpen }: {
  budget: BudgetProgress; radius: string; divided: boolean; custom: Record<string, CategoryGlyph>; onOpen: () => void;
}) {
  const note = budgetNoteFa(budget);
  // «ماهانه • مرداد»: the shape and the window it is measuring; a third part only for whose it is.
  const subtitle = [budget.period.everyFa, budget.window.fa, budgetScopeFa(budget)].filter((s) => s !== '').join(' • ');
  const figure = budgetFigureFa(budget);
  // A cap in another unit: what it is in that unit, and its Toman today — or that there is no rate.
  const unitLine = budgetUnitFa(budget);
  const label = `${budget.categoryFa}، ${subtitle}: ` +
    (budget.capRial != null ? `${figure} ${moneyUnit()}، ${spokenFa(budgetShareFa(budget))}. ` : `${figure}. `) +
    `${budgetDaysLeftFa(budget)}. ${unitLine !== '' ? `${unitLine}. ` : ''}${note}`;
  return (
    <BandCard radius={radius} divided={divided} onOpen={onOpen} label={label} tone={budgetTone(budget.level)}>
      <span class="plan-head">
        <BudgetDisc budget={budget} custom={custom} />
        <span class="grow">
          <span class="plan-name">{budget.categoryFa}</span>
          <span class="plan-sub">{subtitle}</span>
        </span>
        <EditHint />
      </span>
      <span class="plan-figure-row mt-m">
        <FitFigure text={bidi(figure)} />
        {/* No percent of a roof that has no Toman figure today — the line under the bar says why. */}
        {budget.capRial != null && <span class="figure plan-percent">{budgetShareFa(budget)}</span>}
      </span>
      <span class="mt-s"><Bar share={budget.share} /></span>
      <span class="plan-sub mt-s">{budgetDaysLeftFa(budget)}</span>
      {unitLine !== '' && <span class="plan-sub mt-xs">{unitLine}</span>}
      {note !== '' && <span class={`plan-note mt-xs${budget.over ? ' loud' : ''}`}>{note}</span>}
      {budget.partWindow && (
        // The window is the whole month either way — anything else would disagree with دخل و خرج.
        <span class="plan-part mt-xs">از اول {budget.window.fa} حساب شده، نه از روزی که بودجه رو گذاشتی.</span>
      )}
    </BandCard>
  );
}

function GoalCard({ progress, radius, divided, onOpen }: { progress: GoalProgress; radius: string; divided: boolean; onOpen: () => void }) {
  const tone = progress.done ? 'var(--tertiary)' : 'var(--primary)';
  // Blank for the reason a cap's subtitle is: a goal says whose it is only when that distinguishes it.
  const scope = progress.ownerName.trim() ? `خانوادگی • ${progress.ownerName}` : progress.shared ? 'خانوادگی' : '';
  const note = goalNoteFa(progress);
  return (
    <BandCard radius={radius} divided={divided} onOpen={onOpen} tone={tone}>
      <span class="plan-head">
        <span class="grow">
          <span class="plan-name">{progress.goal.nameFa}</span>
          {scope !== '' && <span class="plan-sub">{scope}</span>}
        </span>
        <EditHint />
      </span>
      <span class="plan-figure-row mt-s">
        <FitFigure text={bidi(goalFigureFa(progress))} />
      </span>
      {/* The days so far as a line, once there are two of them; a goal set today has only its bar. */}
      <span class="mt-s">
        {progress.kept && progress.kept.length > 1 ? <GoalChart progress={progress} kept={progress.kept} tone={tone} /> : <Bar share={progress.share} />}
      </span>
      {/* What progress is counted from, always — or a goal set on the 28th reads as a made-up number. */}
      <span class="plan-sub mt-s">{goalWindowFa(progress)}</span>
      {note && <span class={`plan-note quiet mt-xs${note[1] ? ' loud' : ''}`}>{note[0]}</span>}
      {/* Whenever some of the figure is at today's rate, or it would pass for the day-by-day count. */}
      {progress.units?.atToday && <span class="plan-sub mt-xs">{GOAL_AT_TODAY_FA}</span>}
    </BandCard>
  );
}

/**
 * A goal card read as a plan (BudgetUi.kt InstallmentCard): what her links add up to out of the whole
 * and what is left, then three payments of it (InstallmentWindow) — the one just paid, the one due, the
 * one after. A bill has no whole and no run: no figure, no bar, no window — its name, its month and its
 * one line. On a plan the window says what that line said about the next payment, so the line stays
 * only when the window cannot say it: more than one behind (in ink, their sum), or paid off. Red is
 * said once, on the due row's countdown; a bill says it in its line. The card opens on «پرداخت‌ها»; the due row opens the same
 * sheet at its question. A button cannot hold a button, so the card's open target is one of its own,
 * as a cheque's is beside «پاس شد».
 */
function InstallmentCard({ progress, today, radius, onOpen, onRecord }: {
  progress: InstallmentProgress; today: number; radius: string; onOpen: () => void; onRecord: () => void;
}) {
  const rows = installmentWindow(progress, today, soonDays());
  // The bar is what is paid, never red: being behind is the due row's to say. Red is for a bill's
  // sentence, which has no row to say it — and no bar.
  const tone = progress.done ? 'var(--tertiary)' : progress.behind && rows.length === 0 ? 'var(--error)' : 'var(--primary)';
  // Behind is said once in red, on the due row's countdown. On a plan the sentence stays in ink, and
  // only while it adds a sum the window cannot show: one payment behind is the due row and the monthly line.
  const note = installmentNoteFa(progress, today);
  const shown = note && (rows.length === 0 || (note[1] && progress.overdueCount > 1)) ? note : null;
  const voice = !shown?.[1] ? ' quiet' : rows.length > 0 ? '' : ' loud';
  const left = installmentLeftFa(progress);
  const figure = installmentPaidOfFa(progress);
  // What is paid in ink, «از» the whole a step back: with nothing paid yet the whole is not the news.
  const of = figure?.indexOf(' از ') ?? -1;
  return (
    <div class="plan-row divided" style={{ borderRadius: radius, '--tone': tone }}>
      <button type="button" class="cheque-open" onClick={onOpen}>
        <span class="plan-head">
          <span class="grow">
            <span class="plan-name">{progress.plan.nameFa}</span>
            <span class="plan-sub">{installmentMonthlyFa(progress)}</span>
          </span>
          <EditHint label="پرداخت‌ها" />
        </span>
        {figure != null && (
          <>
            <span class="plan-figure-row mt-m">
              {of < 0 ? <FitFigure text={bidi(figure)} /> : <FitFigure text={figure.slice(0, of)} quiet={figure.slice(of)} />}
            </span>
            <span class="mt-s"><Bar share={progress.share} /></span>
          </>
        )}
        {left && <span class="plan-sub mt-s">{left}</span>}
        {shown && <span class={`plan-note mt-xs${voice}`}>{shown[0]}</span>}
      </button>
      {rows.length > 0 && <InstallmentWindow rows={rows} today={today} onRecord={onRecord} />}
    </div>
  );
}

/**
 * A plan's three payments on its card (BudgetUi.kt InstallmentWindow): the one just paid, quiet,
 * «پرداخت شد»; the one due, on the tonal wash, its countdown in the calendar's tone; the one after, «بعدی».
 * Each leads with a mark — the tick on a muted disc, the ring still open, a hairline ring — and names
 * itself as the schedule does. The due row is never a tick: it opens the payments sheet at «کدوم تراکنش
 * پرداخت … بود؟», where a transaction or «نقدی یا از جای دیگه دادم» records it — a ledger row, linked.
 */
function InstallmentWindow({ rows, today, onRecord }: { rows: WindowPayment[]; today: number; onRecord: () => void }) {
  return (
    <div class="inst-window">
      {rows.map((p) => {
        const late = p.state === 'LATE';
        // The due row says its day in the calendar's colour; the others stay quiet unless gone by.
        const tone = p.current ? toneOf([p.state]) : late ? 'var(--error)' : 'var(--on-surface-variant)';
        const body = (
          <>
            <WindowMark p={p} />
            <span class="grow"><b>قسط {faOrdinal(p.index + 1)}</b><span class="inst-date">، {faDayMonth(p.day, today)}</span></span>
            <span class={`inst-word${late ? ' late' : ''}`}>{p.word}</span>
            {p.current && <Chevron size={20} />}
          </>
        );
        return p.current
          ? <button key={p.index} type="button" class="inst-pay current" style={{ '--tone': tone }} onClick={onRecord}
            aria-description="ثبت پرداختش">{body}</button>
          : <div key={p.index} class={`inst-pay${late ? ' late' : ''}`} style={{ '--tone': tone }}>{body}</div>;
      })}
    </div>
  );
}

/** A window row's mark: paid, the tick on a muted disc; due, the ring still open, in its tone; after, a hairline. */
function WindowMark({ p }: { p: WindowPayment }) {
  if (p.state === 'PAID') return <span class="inst-mark paid" aria-hidden="true"><CheckMark size={14} stroke={1.8} /></span>;
  return <span class={`inst-mark${p.current ? ' due' : ''}`} aria-hidden="true" />;
}

/**
 * One cheque (ChequeCard, BudgetUi.kt): who for, from which account, on which day and how far off,
 * and — inside the reminder's window — whether the account holds it, in words. It leads with the
 * bank's logo where a budget leads with its disc; one she was given with the account it goes into, or a
 * cheque's own mark when she did not say. The warning is the sentence in ink; the colour that
 * confirms it is on the countdown after the date — amber, bold in error once the date has gone by.
 * «پاس شد», an in-place act, is a 44px pill ending the figure's line, and a stray tap is taken back
 * from the notice it leaves.
 */
function ChequeCard({ cheque, warning, today, radius, onOpen }: {
  cheque: Goal; warning: string | null; today: number; radius: string; onOpen: () => void;
}) {
  const late = cheque.startsOn < today;
  const tone = late ? 'var(--error)' : 'var(--secondary)';
  const bank = chequeBankFa(cheque.categoryId, isReceived(cheque));
  const pass = () => {
    setChequePassed(cheque.id, true);
    showNotice('چک پاس شد', { label: 'برگردون', run: () => setChequePassed(cheque.id, false) });
  };
  // The open target is the name, stretched over the whole row (`.stretch`), so «پاس شد» can end the
  // figure's line — a button cannot hold a button.
  return (
    <div class="plan-row divided cheque-row" style={{ borderRadius: radius, '--tone': tone }}>
      <span class="plan-head">
        <DueMark bank={cheque.categoryId ?? ''} />
        <span class="grow">
          <button type="button" class="plan-name stretch" onClick={onOpen}>{chequeTitleFa(cheque)}</button>
          {/* The countdown follows its date, as a dues-calendar row says its state; toned while warned. */}
          <span class="plan-sub">
            {bank && `${bank} • `}{faDate(cheque.startsOn)}،{' '}
            <span class={`cheque-when${warning ? ' warned' : ''}`}>{chequeWhenFa(cheque.startsOn, today)}</span>
          </span>
        </span>
        <EditHint />
      </span>
      <span class="plan-figure-row mt-m">
        <FitFigure text={bidi(`${faCompact(tomanOf(cheque.targetRial), 2)} ${moneyUnit()}`)} />
        <PillButton label="پاس شد" onClick={pass} />
      </span>
      {/* The words in ink; the countdown is the colour that confirms them. */}
      {warning && <span class="plan-note mt-xs">{warning}</span>}
    </div>
  );
}

/**
 * Every plan at once, above their cards: what leaves each month, what is left and until when, and how
 * this month's payments stand. Words on the page, not a card — a card here would read as one more plan.
 */
function InstallmentSummaryLines({ summary, billsLeft, unpriced }: {
  summary: InstallmentSummary | null; billsLeft: number | null; unpriced: string[];
}) {
  if (!summary && billsLeft == null && unpriced.length === 0) return null;
  return (
    <div class="inst-summary">
      {summary && (
        <>
          {summary.monthlyRial != null && <FitFigure text={bidi(`ماهی ${faCompact(tomanOf(summary.monthlyRial))} ${moneyUnit()} قسط`)} />}
          {summary.leftRial != null && (
            <p class="plan-lede">{faCompact(tomanOf(summary.leftRial))} {moneyUnit()} مونده، تا {faDate(summary.lastDue)}</p>
          )}
          {summary.dueThisMonth > 0 && (
            <p class="plan-lede">این ماه {faNumber(summary.paidThisMonth)} از {faNumber(summary.dueThisMonth)} قسط پرداخت شده.</p>
          )}
        </>
      )}
      {/* Under the installments' sentence, in its small voice: one more thing this month asks. */}
      {billsLeft != null && <p class="plan-lede">{billsLeftFa(billsLeft)}</p>}
      {/* Said once, under the sums it is missing from. */}
      {unpriced.length > 0 && <p class="plan-lede ink">{installmentsUnpricedFa(unpriced)}</p>}
    </div>
  );
}

// ─────────────────────────── the sheets' shared parts ───────────────────────────

/** A line under a control, in the sheet's small voice. */
function SheetNote({ children, live }: { children: ComponentChildren; live?: boolean }) {
  return <p class="plan-sheet-note" aria-live={live ? 'polite' : undefined}>{children}</p>;
}

/** «کل خرج» as a thing to pick — the roof, offered above the rooms rather than as a seventeenth tile. */
function TotalChoice({ selected, onClick }: { selected: boolean; onClick: () => void }) {
  return (
    <button type="button" class={`total-choice${selected ? ' selected' : ''}`} onClick={onClick}
      aria-label={BUDGET_TOTAL_FA + (selected ? '، انتخاب‌شده' : '')}>
      <span class="disc plan-disc"><TotalMark /></span>
      <span class="grow">
        <span class="plan-name">{BUDGET_TOTAL_FA}</span>
        <span class="total-sub">سقف روی همهٔ خرج‌ها با هم</span>
      </span>
    </button>
  );
}

/**
 * «مال کیه؟» — who sees a figure and whose spending counts. The effect is invisible, so the only way
 * she knows what she chose is the sentence under it, announced when it changes. Only drawn in a
 * household: «مال خودم» with nobody to share with is not a choice.
 */
function WhoseChoice({ shared, wasShared, onChange }: { shared: boolean; wasShared: boolean; onChange: (v: boolean) => void }) {
  return (
    <>
      <SheetLabel>مال کیه؟</SheetLabel>
      <SegmentedChoice options={[false, true]} selected={shared} label={(it) => (it ? 'خانوادگی' : 'مال خودم')} onSelect={onChange} />
      <SheetNote live>{budgetScopeNoteFa(shared, wasShared)}</SheetNote>
    </>
  );
}

const UNREADABLE = 'این عدد قابل خوندن نیست. فقط عدد وارد کن.';

/** A whole number within [lo, hi] in whatever digits she typed, or null. */
function wholeIn(text: string, lo: number, hi: number): number | null {
  const n = parseAmount(text);
  return n != null && Number.isInteger(n) && n >= lo && n <= hi ? n : null;
}

// ─────────────────────────── a budget ───────────────────────────

/**
 * A budget in three answers — which category, how long, how much — in that order: the category has
 * no sensible default, and a cap is a figure picked *for* something. No name field: its name is its
 * category. Editing is the same sheet with the category shown rather than asked.
 */
function BudgetSheet({ id }: { id?: string }) {
  const { view, plans } = usePlans();
  const paired = useFamily().paired;
  const close = useClose();
  const editing = id != null ? plans.budgets.find((b) => b.goal.id === id) ?? null : null;
  useGone(id != null && editing == null, close);
  const row = editing?.goal ?? null;
  const { units, rates } = unitChoices();
  const offered = unitsOffered(units, row);

  const [picked, setPicked] = useState<Category | null>(null);
  // «کل خرج» is a choice about *what*, not a category; picking either clears the other.
  const [wantsTotal, setWantsTotal] = useState(false);
  // A figure starts out hers and becomes the household's by her saying so.
  const [shared, setShared] = useState(editing?.shared ?? false);
  // A month: what her salary, her rent and every bill already run on.
  const [period, setPeriod] = useState<BudgetPeriod>(editing?.period ?? BudgetPeriod.MONTH);
  // Blank for Toman, the default; otherwise a catalog id. In a unit the field holds the amount in it.
  const [unit, setUnit] = useState(row?.unitId ?? '');
  const [amount, setAmount] = useState(row ? amountFieldOf(row) : '');
  const dirty = useChangedSinceOpen(picked?.id, wantsTotal, shared, period, unit, amount);
  // Raised by a save tap that could not save: from then on every blank answer says so.
  const [tried, setTried] = useState(false);
  if (id != null && editing == null) return null;

  const unitType = offered.find((t) => t.id === unit) ?? null;
  const unitAmount = unitAmountOf(amount, unitType);
  const todayRial = todayRialOf(amount, unitType, unitAmount, rates);
  const capRial = todayRial ?? souvenirRial(row, unit, unitAmount);
  const unitWord = unitType ? installmentUnitWordFa(unitType) : moneyUnit();
  const candidate: Goal = {
    id: editing?.goal.id ?? '', nameFa: '', targetRial: capRial ?? 0, kind: GoalKind.CAP,
    categoryId: editing ? editing.goal.categoryId : picked?.id ?? null, period: period.id, startsOn: 0, endsOn: null,
    createdAt: 0, updatedAt: 0, deleted: false, shared, ownerMemberId: '', editedByMemberId: '',
  };
  const conflicts = budgetConflicts(plans.budgets.map((b) => b.goal), candidate);
  const chosen = editing != null || wantsTotal || picked != null;
  const spending = categoryChoices(view.categories, 'out');
  // Only the spending side, in the grid's order: those are the only ones a roof could have counted.
  const excludedFa = spending.filter((c) => pref('reportExcluded').includes(c.id)).map((c) => c.nameFa);
  const title = editing ? 'ویرایش بودجه' : 'بودجهٔ تازه';

  const save = () => {
    // Never dimmed — a dead button explains nothing — so a tap that cannot save raises the words under
    // whatever is missing. Focus lets go first: the keyboard was covering them. A clash is already said.
    (document.activeElement as HTMLElement | null)?.blur();
    setTried(true);
    if (capRial == null || !chosen || conflicts.length > 0) return;
    const unitId = unitType?.id ?? '';
    const inIt = unitAmount ?? 0;
    if (editing) return close(synced(paired, () => editBudget(editing.goal.id, period, capRial, shared, unitId, inIt)));
    close(synced(paired, () => addBudget(wantsTotal ? null : picked, period, capRial, shared, unitId, inIt)));
  };

  return (
    <Sheet dirty={dirty} onClose={() => close()} label={title}>
      <SheetTitle>{title}</SheetTitle>
      {editing ? (
        <>
          {/* Which budget this is, said the way its card says it — not a field: another category is another budget. */}
          <div class="row-flex plan-editing">
            <BudgetDisc budget={editing} custom={customGlyphs(view.managedCategories)} />
            <span class="plan-name">{editing.categoryFa}</span>
          </div>
          <SheetNote>{editing.total ? budgetTotalNoteFa(excludedFa) : 'دسته‌اش عوض نمی‌شه — برای دستهٔ دیگه، بودجهٔ تازه بساز.'}</SheetNote>
        </>
      ) : (
        <>
          <SheetLabel>روی چی؟</SheetLabel>
          <TotalChoice selected={wantsTotal} onClick={() => {
            setWantsTotal(!wantsTotal);
            if (!wantsTotal) setPicked(null);
          }} />
          {/* What a roof leaves out, while she is deciding the number rather than afterwards. */}
          {wantsTotal && <SheetNote>{budgetTotalNoteFa(excludedFa)}</SheetNote>}
          <div class="mt-m">
            <CategoryGrid categories={spending.filter((c) => c.id !== CAT_TRANSFER)} selected={picked?.id ?? null}
              onSelect={(c) => { setPicked(c); setWantsTotal(false); }} selectedLabel="انتخاب‌شده" />
          </div>
          {/* The grid cannot flag itself the way a field does, so a refused save's words live under it. */}
          <p role="status" class={tried && !chosen ? 'grid-error' : undefined}>{tried && !chosen && 'کل خرج یا یه دسته رو انتخاب کن.'}</p>
        </>
      )}

      <SheetLabel>هر چه مدت؟</SheetLabel>
      <SegmentedChoice options={[...BUDGET_PERIODS]} selected={period} label={(p) => p.everyFa} onSelect={setPeriod} />

      <SheetLabel>سقف خرج، به {unitWord}</SheetLabel>
      {offered.length > 0 && <UnitChoice units={offered} selected={unit} onSelect={setUnit} />}
      <div class={offered.length > 0 ? 'under-chips' : undefined}>
        <AmountField key={unit} label={unitType ? 'مثلاً ۵۰۰' : 'مثلاً ۵ میلیون'} ariaLabel={`سقف خرج به ${unitWord}`} raw={amount}
          onRaw={setAmount} decimals={unitType ? unitType.dec : 1} words={!unitType}
          error={amount.trim() === '' ? (tried ? 'سقفش رو بنویس.' : null) : capRial == null ? UNREADABLE : null} />
      </div>
      {/* In a unit, its Toman today and that the roof moves with the rate. */}
      {unitType && todayRial != null && <SheetNote>{installmentUnitTodayFa(todayRial)}</SheetNote>}

      {paired && <WhoseChoice shared={shared} wasShared={editing?.shared === true} onChange={setShared} />}

      {chosen && conflicts.length > 0 && (
        <>
          <p class="plan-conflict" role="status">
            {'برای همین دسته، دوره و افراد، بودجهٔ دیگه‌ای هست: ' +
              conflicts.map(budgetCapFa).join('، ') + '. برای تغییر سقف، همون بودجه رو ویرایش کن.'}
          </p>
          {editing && period === editing.period && shared === editing.shared && (
            // The way out of the clash deletes the other budgets, so it is the two-tap. A block: the label is a sentence.
            <div class="mt-m">
              <ArmedButton block label={`فقط سقف ${budgetCapFa(editing.goal)} بمونه؛ بودجه‌های تکراری حذف بشن`}
                armedLabel="بودجه‌های تکراری پاک می‌شن؛ برای حذف دوباره بزن"
                onConfirmed={() => close(synced(paired, () => keepBudget(editing.goal.id)))} />
            </div>
          )}
        </>
      )}
      <div class="sheet-actions">
        <BinPair label="حذف این بودجه" onDelete={editing ? () => close(synced(paired, () => deleteGoal(editing.goal.id))) : undefined}>
          <PillButton voice="primary" block label={editing ? 'ذخیره تغییرات' : 'ذخیره بودجه'} onClick={save} />
        </BinPair>
      </div>
    </Sheet>
  );
}

// ─────────────────────────── a goal ───────────────────────────

/**
 * A goal in three answers: what for, how much, by when. «تا کِی» is three lengths, «بی‌مهلت» and
 * «تاریخ», which opens the cheque's eight-digit field filled with the date already showing and a
 * month's grid under it to pick the day from instead (DayPicker) — the two write one date. Editing
 * arrives on «تاریخ» holding the deadline she has, or on «بی‌مهلت»: the lengths measure from today,
 * so pre-selecting «۶ ماه» on an old goal would quietly move its deadline.
 */
function GoalSheet({ id }: { id?: string }) {
  const { plans } = usePlans();
  const paired = useFamily().paired;
  const close = useClose();
  const editing = id != null ? plans.goals.find((g) => g.goal.id === id) ?? null : null;
  useGone(id != null && editing == null, close);
  const row = editing?.goal ?? null;
  const { units, rates } = unitChoices();
  const offered = unitsOffered(units, row);

  const [shared, setShared] = useState(editing?.shared ?? false);
  const [name, setName] = useState(editing?.goal.nameFa ?? '');
  // Blank for Toman, the default; otherwise a catalog id. In a unit the field holds the amount in it.
  const [unit, setUnit] = useState(row?.unitId ?? '');
  const [amount, setAmount] = useState(row ? amountFieldOf(row) : '');
  const today = tehranDay(Date.now());
  // Null is «تاریخ», the typed date. A new goal opens on «۶ ماه»; an edited one on what it has.
  const [horizon, setHorizon] = useState<GoalHorizon | null>(
    !row ? GoalHorizon.HALF : row.endsOn == null ? GoalHorizon.OPEN : null);
  const [dateDigits, setDateDigits] = useState(() => chequeDateDigits(row?.endsOn ?? GoalHorizon.HALF.endsOn(today)!));
  const dirty = useChangedSinceOpen(shared, name, unit, amount, horizon, dateDigits);
  // Raised by a save tap that could not save, as in BudgetSheet.
  const [tried, setTried] = useState(false);
  if (id != null && editing == null) return null;

  const unitType = offered.find((t) => t.id === unit) ?? null;
  const unitAmount = unitAmountOf(amount, unitType);
  const todayRial = todayRialOf(amount, unitType, unitAmount, rates);
  const targetRial = todayRial ?? souvenirRial(row, unit, unitAmount);
  // «چقدر، به دلار» once she picks dollars: the label follows the unit.
  const unitWord = unitType ? installmentUnitWordFa(unitType) : moneyUnit();
  const deadline = horizon != null ? horizon.endsOn(today) : typedDeadline(dateDigits, today, row?.endsOn ?? null);
  const dateError = horizon != null || deadline != null ? null
    : parseChequeDate(dateDigits) == null ? 'تاریخ رو هشت‌رقمی بنویس، مثل ۱۴۰۵/۰۹/۱۵.' : 'این روز گذشته.';
  const title = editing ? 'ویرایش هدف' : 'هدف تازه';
  const save = () => {
    // Never dimmed: a tap that cannot save says why, as BudgetSheet's does.
    (document.activeElement as HTMLElement | null)?.blur();
    setTried(true);
    if (targetRial == null || name.trim() === '' || dateError != null) return;
    const unitId = unitType?.id ?? '';
    const inIt = unitAmount ?? 0;
    if (editing) close(synced(paired, () => editGoal(editing.goal.id, name.trim(), targetRial, deadline, shared, unitId, inIt)));
    else close(synced(paired, () => addGoal(name.trim(), targetRial, deadline, shared, unitId, inIt)));
  };

  return (
    <Sheet dirty={dirty} onClose={() => close()} label={title}>
      <SheetTitle>{title}</SheetTitle>
      <SheetLabel>هدفت چیه؟</SheetLabel>
      <TextField label="مثلاً سفر، یا پیش‌پرداخت خونه" value={name} onInput={(v) => setName(v.slice(0, 40))} maxLength={40}
        error={tried && name.trim() === '' ? 'اسمش رو بنویس.' : null} />
      <SheetLabel>چقدر، به {unitWord}</SheetLabel>
      {offered.length > 0 && <UnitChoice units={offered} selected={unit} onSelect={setUnit} />}
      <div class={offered.length > 0 ? 'under-chips' : undefined}>
        <AmountField key={unit} label="مبلغ هدف" ariaLabel={`مبلغ هدف به ${unitWord}`} raw={amount} onRaw={setAmount}
          decimals={unitType ? unitType.dec : 1} words={!unitType}
          error={amount.trim() === '' ? (tried ? 'مبلغش رو بنویس.' : null) : targetRial == null ? UNREADABLE : null} />
      </div>
      {unitType && todayRial != null && <SheetNote>{installmentUnitTodayFa(todayRial)}</SheetNote>}
      <SheetLabel>تا کِی؟</SheetLabel>
      <SegmentedChoice<GoalHorizon | null> options={[...GOAL_HORIZONS, null]} selected={horizon} label={(h) => h?.fa ?? 'تاریخ'}
        onSelect={setHorizon} fontSize={14} />
      {horizon == null && (
        <div class="under-chips">
          <DigitsField digits={dateDigits} onDigits={setDateDigits} length={8} sep="/" at={[4, 6]} label="تاریخ مهلت"
            ariaLabel="تاریخ مهلت" hint={dateError} />
          {/* Or off the calendar: a tapped day is written into the field, so both say one date. */}
          <DayPicker selected={parseChequeDate(dateDigits)} from={today} label="تاریخ مهلت"
            onPick={(day) => setDateDigits(chequeDateDigits(day))} />
        </div>
      )}
      {/* Written out, so «۶ ماه» is never a length to convert in her head and a typed date's slipped
          digit shows. Unsaid while the typed date is not one; the field says why. */}
      {dateError == null && <SheetNote>{deadline == null ? 'بدون مهلت، هر وقت رسید.' : `مهلت: ${faDate(deadline)}`}</SheetNote>}
      <SheetNote>{GOAL_COUNTING_FA}</SheetNote>
      {/* In a unit, what «progress» means there: each day at its own rate (goals.ts). */}
      {unitType && <SheetNote>{goalUnitCountingFa(unitType)}</SheetNote>}

      {paired && <WhoseChoice shared={shared} wasShared={editing?.shared === true} onChange={setShared} />}

      <div class="sheet-actions">
        <BinPair label="حذف این هدف" onDelete={editing ? () => close(synced(paired, () => deleteGoal(editing.goal.id))) : undefined}>
          <PillButton voice="primary" block label={editing ? 'ذخیره تغییرات' : 'ذخیره هدف'} onClick={save} />
        </BinPair>
      </div>
    </Sheet>
  );
}

// ─────────────────────────── a cheque ───────────────────────────

/**
 * 'cheque' {id?} (ChequeSheet, BudgetUi.kt): how much, the date on it, the account it draws on, and —
 * if she likes — who or what it is for; over them, whether she wrote it or was given it. One she was
 * given is asked who it is from, and its account only if she knows it. The date is typed as printed and written out under the field
 * before she saves; the accounts are the bank accounts sheet's, whose balance the warning reads.
 * Editing is the same sheet filled in, with delete under it.
 */
function ChequeSheet({ id }: { id?: string }) {
  const { view, plans } = usePlans();
  const close = useClose();
  // Passed ones too: the dues calendar opens a cheque that has gone through.
  const editing = id != null ? [...plans.cheques, ...plans.receivedCheques, ...plans.passedCheques].find((c) => c.id === id) ?? null : null;
  useGone(id != null && editing == null, close);
  const accounts = view.bankAccounts;
  const [amount, setAmount] = useState(editing ? rialToField(editing.targetRial) : '');
  const [dateDigits, setDateDigits] = useState(editing ? chequeDateDigits(editing.startsOn) : '');
  // The only account there is, when there is only one.
  const [bank, setBank] = useState(editing ? editing.categoryId ?? '' : accounts.length === 1 ? accounts[0].bank : '');
  const [name, setName] = useState(editing?.nameFa ?? '');
  const [received, setReceived] = useState(editing != null && isReceived(editing));
  const dirty = useChangedSinceOpen(amount, dateDigits, bank, name, received);
  // Raised by a save tap that could not save, as in BudgetSheet.
  const [tried, setTried] = useState(false);
  if (id != null && editing == null) return null;

  const amountRial = tomanFieldToRial(amount);
  const due = parseChequeDate(dateDigits);
  // An account forgotten since the cheque was written stays offered, or editing would lose it.
  const banks = [...new Set([...accounts.map((a) => a.bank), ...(editing?.categoryId ? [editing.categoryId] : [])])];
  const title = editing ? 'ویرایش چک' : 'چک تازه';
  const save = () => {
    // Never dimmed: a tap that cannot save says why, as BudgetSheet's does.
    (document.activeElement as HTMLElement | null)?.blur();
    setTried(true);
    if (amountRial == null || due == null || (bank === '' && !received)) return;
    close(() => saveCheque(editing?.id ?? null, name.trim(), amountRial, due, bank, received));
  };
  const which = (
    <SegmentedChoice options={[false, true]} selected={received} label={(r) => (r ? 'چکی که گرفتم' : 'چکی که دادم')} onSelect={setReceived} />
  );
  const bankAsk = received ? 'اگه می‌دونی، می‌ره به کدوم حساب؟' : 'از کدوم حساب؟';

  // A cheque is drawn on an account, so with none yet there is nothing to fill in: only the way to one.
  // One she was given needs none.
  if (!editing && !received && banks.length === 0) return (
    <Sheet dirty={dirty} onClose={() => close()} label={title}>
      <SheetTitle>{title}</SheetTitle>
      {which}
      <p class="sheet-body">چک از یه حساب بانکی کشیده می‌شه و هنوز حسابی اینجا نیست. با اولین پیامک بانک خودش میاد، یا همین حالا دستی اضافه‌اش کن.</p>
      <div class="sheet-actions">
        <PillButton voice="primary" block label="اضافه کردن بانک" onClick={() => openSheet('addBank')} />
      </div>
    </Sheet>
  );

  return (
    <Sheet dirty={dirty} onClose={() => close()} label={title}>
      <SheetTitle>{title}</SheetTitle>
      {which}
      <SheetLabel>چقدر، به {moneyUnit()}</SheetLabel>
      <AmountField label="مبلغ چک" ariaLabel={`مبلغ چک به ${moneyUnit()}`} raw={amount} onRaw={setAmount} decimals={1}
        error={amount.trim() === '' ? (tried ? 'مبلغش رو بنویس.' : null) : amountRial == null ? UNREADABLE : null} />
      <SheetLabel>سررسیدش کِیه؟</SheetLabel>
      <DigitsField digits={dateDigits} onDigits={setDateDigits} length={8} sep="/" at={[4, 6]} label="مثلاً ۱۴۰۵/۰۹/۱۵"
        ariaLabel="تاریخ چک" hint={due == null && (tried || dateDigits !== '') ? 'تاریخ رو هشت‌رقمی بنویس، مثل ۱۴۰۵/۰۹/۱۵.' : null} />
      {/* The date written out, so a slipped digit is caught before it is saved. */}
      {due != null && <SheetNote>{faWeekdayDate(due)}</SheetNote>}
      {/* Optional for one she was given, so with no account here there is nothing to ask. */}
      {(!received || banks.length > 0) && <SheetLabel>{bankAsk}</SheetLabel>}
      {/* Only an edited cheque that names no account gets here; a new one was answered above. */}
      {banks.length === 0
        ? !received && <p class="plan-lede">هنوز حساب بانکی‌ای نداریم؛ با اولین پیامک بانک، حسابش اینجا میاد.</p>
        : (
          // The paste sheet's bank chips: each bank's logo on its plate, then its name.
          <div class="chips" role="radiogroup" aria-label={bankAsk}>
            {banks.map((b) => (
              <button type="button" key={b} class="chip bank-chip" role="radio" aria-checked={b === bank}
                onClick={() => setBank(received && b === bank ? '' : b)}>
                <BankLogo bank={b} size={24} />
                {bankFa(b)}
              </button>
            ))}
          </div>
        )}
      <p role="status" class={tried && bank === '' && !received ? 'grid-error' : undefined}>{tried && bank === '' && !received && 'حسابش رو انتخاب کن.'}</p>
      <SheetLabel>{received ? 'از کی؟' : 'برای کی یا چی؟'}</SheetLabel>
      <TextField label={received ? 'اختیاری؛ مثلاً آقای رضایی' : 'اختیاری؛ مثلاً اجاره'} value={name}
        onInput={(v) => setName(v.slice(0, 40))} maxLength={40} />
      {received && <SheetNote>{CHEQUE_RECEIVED_NOTE_FA}</SheetNote>}
      <div class="sheet-actions">
        <BinPair label="حذف این چک" onDelete={editing ? () => close(() => deleteGoal(editing.id)) : undefined}>
          <PillButton voice="primary" block label={editing ? 'ذخیره تغییرات' : 'ذخیره چک'} onClick={save} />
        </BinPair>
      </div>
    </Sheet>
  );
}

// ─────────────────────────── an installment ───────────────────────────

/**
 * A plan in four answers: what for, how much each month, how many are left, and on which day — or,
 * for a bill, three: a rent has no count. The choice leads because it decides what the rest asks. A
 * bill is also asked how often (BILL_CYCLES), and one that is not monthly its next date in the cheque's
 * field, where a monthly one is asked the day.
 * The dates they imply are written out before she saves. [fromPayment] is a payment she has just
 * filed: its amount, its day, and the day of the month is not asked — it is the day money left.
 * [editing] is the same sheet filled in (BudgetUi.kt): the count is the whole plan's, the day is not
 * asked once a payment is linked and the sheet says why, and a line under the amount says what the
 * answers do to the whole and to what is behind.
 */
function InstallmentSheet({ fromPayment, onSave, onDismiss, units = [], rates = {}, editing = null }: {
  fromPayment: LedgerEntry | null;
  /**
   * Name, one payment in Rial today, the count or NO_END, the day, the unit (blank for Toman), the amount
   * in it, the yearly rate in basis points (null for none, always for a bill), how often it falls due, and
   * the first date she typed when that is not monthly.
   */
  onSave: (name: string, paymentRial: number, count: number, dayOfMonth: number, unitId: string, unitAmount: number, rateBp: number | null,
    cycle: BillCycle, firstDue: number | null) => void;
  onDismiss: () => void;
  /** What the amount can be stated in besides Toman (installmentUnits). Empty asks in Toman only. */
  units?: AssetType[];
  rates?: Readonly<Record<string, number>>;
  /** The plan she is editing, as the screen behind shows it. The count saved is then the whole plan's. */
  editing?: InstallmentProgress | null;
}) {
  const [today] = useState(() => tehranDay(Date.now()));
  const plan = editing?.plan ?? null;
  const linked = editing?.links.size ?? 0;
  const offered = unitsOffered(units, plan);
  const firstDue = fromPayment?.txn.day ?? null;
  const paid = fromPayment?.txn.amountRial;
  const [name, setName] = useState(plan?.nameFa ?? '');
  const [amount, setAmount] = useState(plan ? amountFieldOf(plan) : paid != null ? rialToField(paid) : '');
  const [countText, setCountText] = useState(plan ? String(installmentCount(plan) ?? '') : '');
  const [rateText, setRateText] = useState(plan?.rateBp != null ? fieldNumber(plan.rateBp / 100) : '');
  const [bill, setBill] = useState(plan ? isBill(plan) : false);
  // Today's day: the likeliest moment to add a plan is the day a payment has just gone.
  const [dayText, setDayText] = useState(String(jalaliOf(plan?.startsOn ?? firstDue ?? today).day));
  // Blank for Toman, the default; otherwise a catalog id.
  const [unit, setUnit] = useState(plan?.unitId ?? '');
  const [cycle, setCycle] = useState<BillCycle>(plan ? cycleOf(plan) : 'MONTH');
  const [dateDigits, setDateDigits] = useState(plan ? chequeDateDigits(plan.startsOn) : '');
  const dirty = useChangedSinceOpen(name, unit, amount, countText, rateText, bill, dayText, cycle, dateDigits);
  // Once a payment is linked neither the first due nor the cycle moves, and the sheet says why.
  const locked = plan != null && linked > 0;
  const every: BillCycle = bill ? cycle : 'MONTH';
  // «دهمِ هر ماه» does not say which month, so a bill that is not monthly is asked its date.
  const byDate = every !== 'MONTH' && firstDue == null && !locked;
  const typedFirst = byDate ? typedDeadline(dateDigits, today, plan?.startsOn ?? null) : null;
  const unitType = offered.find((t) => t.id === unit) ?? null;
  const unitAmount = unitAmountOf(amount, unitType);
  // In a unit, what one payment is in Toman today — the same arithmetic the plan is read with.
  const todayRial = todayRialOf(amount, unitType, unitAmount, rates);
  const paymentRial = todayRial ?? souvenirRial(plan, unit, unitAmount);
  const unitWord = unitType ? installmentUnitWordFa(unitType) : moneyUnit();
  const count = wholeIn(countText, 1, MAX_INSTALLMENTS);
  // Blank is no rate; anything else has to be one.
  const rateBp = rateBpOf(rateText);
  const rateBad = !bill && rateText.trim() !== '' && rateBp == null;
  const rate = !bill && rateText.trim() !== '' ? rateBp : null;
  const dayOfMonth = !byDate ? wholeIn(dayText, 1, 31) : typedFirst == null ? null : jalaliOf(typedFirst).day;
  // Raised by a save tap that could not save, as in BudgetSheet.
  const [tried, setTried] = useState(false);
  const dateError = !byDate || typedFirst != null || (dateDigits === '' && !tried) ? null
    : parseChequeDate(dateDigits) == null ? 'تاریخ رو هشت‌رقمی بنویس، مثل ۱۴۰۵/۰۹/۱۵.' : 'این روز گذشته.';
  const countBad = !bill && count == null && (tried || countText.trim() !== '');
  // Each linked payment paid a due the plan has to still have.
  const belowLinked = !bill && count != null && count < linked;
  const first = firstDue ?? (byDate ? typedFirst : dayOfMonth == null ? null : plan ? editedFirstDue(plan, linked, dayOfMonth) : firstInstallmentDue(dayOfMonth, today));
  // While editing, the plan these answers make, read off the same links — null until they make one.
  const n = bill ? NO_END : count;
  const edited = editing && n != null && paymentRial != null && dayOfMonth != null && !rateBad
    ? editedInstallment(editing.plan, linked, name.trim() || editing.plan.nameFa, paymentRial, n, dayOfMonth, Date.now(), '',
      unitType?.id ?? '', unitAmount ?? 0, rate, every, typedFirst)
    : null;
  const change = editing && edited ? installmentEditFa(editing, installmentProgress(edited, editing.links, editing.payments, today, '', rates)) : null;
  const title = plan ? (bill ? 'ویرایش خرج ثابت' : 'ویرایش قسط') : bill ? 'خرج ثابت تازه' : 'قسط تازه';
  const each = bill ? BILL_CYCLES[every].each : 'هر قسط';
  const countAsk = plan ? 'کلاً چند قسطه؟' : firstDue != null ? 'چند قسط، با همین یکی؟' : 'چند قسط مونده؟';
  const save = () => {
    // Never dimmed: a tap that cannot save says why, as BudgetSheet's does.
    (document.activeElement as HTMLElement | null)?.blur();
    setTried(true);
    if (name.trim() === '' || paymentRial == null || n == null || dayOfMonth == null || rateBad || belowLinked) return;
    onSave(name.trim(), paymentRial, n, dayOfMonth, unitType?.id ?? '', unitAmount ?? 0, rate, every, typedFirst);
  };

  return (
    <Sheet dirty={dirty} onClose={onDismiss} label={title}>
      <SheetTitle>{title}</SheetTitle>
      <div class="mt-m">
        <SegmentedChoice options={[false, true]} selected={bill} label={(b) => (b ? 'خرج ثابت' : 'قسط')} onSelect={setBill} />
      </div>
      <SheetLabel>{bill ? 'خرجِ چی؟' : 'قسطِ چی؟'}</SheetLabel>
      {/* A fixed cost's examples are the words under the field, one tap each. */}
      <TextField label={bill ? undefined : 'مثلاً گوشی، یا وام خونه'} ariaLabel={bill ? 'خرجِ چی؟' : undefined} value={name}
        onInput={(v) => setName(v.slice(0, 40))} maxLength={40}
        error={tried && name.trim() === '' ? 'اسمش رو بنویس.' : null} />
      {bill && <SuggestionStrip offered={billNameSuggestions(name)} onPick={setName} />}
      {bill && !locked && (
        <>
          <SheetLabel>هر چند وقت یه بار؟</SheetLabel>
          <ChipChoice options={Object.keys(BILL_CYCLES) as BillCycle[]} selected={cycle} label={(c) => BILL_CYCLES[c].fa} onSelect={setCycle} />
        </>
      )}
      <SheetLabel>{each} چقدره، به {unitWord}</SheetLabel>
      {offered.length > 0 && <UnitChoice units={offered} selected={unit} onSelect={setUnit} />}
      <div class={offered.length > 0 ? 'under-chips' : undefined}>
        <AmountField key={unit} label={`مبلغ ${each}`} ariaLabel={`مبلغ ${each} به ${unitWord}`}
          raw={amount} onRaw={setAmount} decimals={unitType ? unitType.dec : 1} words={!unitType}
          error={amount.trim() === '' ? (tried ? 'مبلغش رو بنویس.' : null) : paymentRial == null ? UNREADABLE : null} />
      </div>
      {unitType && todayRial != null && <SheetNote>{installmentUnitTodayFa(todayRial)}</SheetNote>}
      {/* What the edit does to the whole and to what is behind: the amount counts for every due. */}
      {change && <p class="plan-lede ink plan-change">{change}</p>}
      {!bill && (
        <>
          <SheetLabel>{countAsk}</SheetLabel>
          {/* The range names the fix for a blank count as well as a wrong one. */}
          <TextField ariaLabel={countAsk}
            value={faDigits(countText)} onInput={(v) => setCountText(v.slice(0, 4))} inputMode="numeric"
            error={countBad ? `یه عدد بین ۱ و ${faNumber(MAX_INSTALLMENTS)} بنویس.` : belowLinked ? installmentBelowLinkedFa(linked) : null}
            support={plan ? 'از اولین سررسید تا آخری، با اونایی که دادی.'
              : firstDue != null ? 'همین پرداخت می‌شه قسط اول؛ قسط‌های قبلش رو نشمار.'
              : 'اگه چندتاش رو قبلاً دادی، فقط باقی‌مونده‌ها رو بشمار.'} />
          <InstallmentRateField text={rateText} onText={setRateText} bad={rateBad} paymentRial={todayRial} count={count} rateBp={rateBp} />
        </>
      )}
      {byDate && (
        <>
          <SheetLabel>{plan ? 'اولین سررسیدش کِیه؟' : 'سررسید بعدیش کِیه؟'}</SheetLabel>
          <DigitsField digits={dateDigits} onDigits={setDateDigits} length={8} sep="/" at={[4, 6]} label="مثلاً ۱۴۰۵/۰۹/۱۵"
            ariaLabel="تاریخ سررسید" hint={dateError} />
        </>
      )}
      {firstDue == null && !locked && !byDate && (
        <>
          <SheetLabel>چندمِ هر ماه سررسیده؟</SheetLabel>
          {/* Its words are the line under it, «یه روز بین ۱ و ۳۱.», whenever the day is not one. */}
          <div class={dayOfMonth == null && (tried || dayText.trim() !== '') ? 'field-invalid' : ''}>
            <TextField value={faDigits(dayText)} onInput={(v) => setDayText(v.slice(0, 2))} inputMode="numeric" />
          </div>
        </>
      )}
      {locked && <SheetLabel>سررسیدها</SheetLabel>}
      {/* The two dates the answers imply, so a wrong count or day is caught before it is saved. Announced
          only while it is the day's refusal: the dates change with every digit of the count. A typed date
          that is not one says so in its own field. */}
      {(first != null || !byDate) && <SheetNote live={first == null}>
        {first == null ? 'یه روز بین ۱ و ۳۱.'
          : bill ? billDatesFa(first, every)
          : count == null ? `اولین سررسید: ${faDate(first)}`
          : `اولین سررسید ${faDate(first)}، آخری ${faDate(jalaliMonthsAfter(first, count - 1))}.`}
      </SheetNote>}
      {locked && <SheetNote>{installmentLockedFa(bill)}</SheetNote>}
      <div class="sheet-actions">
        <PillButton voice="primary" block label={plan ? 'ذخیره تغییرات' : bill ? 'ذخیره خرج ثابت' : 'ذخیره قسط'} onClick={save} />
      </div>
    </Sheet>
  );
}

/**
 * 'installment' {fromRef?, id?}: a new plan — from the tab, or made from a payment she has just
 * filed — or with [id] that plan edited. Out of the edit, saved or not, she is back on the plan's
 * own sheet she opened it from.
 */
function InstallmentRoute({ fromRef, id }: { fromRef?: string; id?: string }) {
  const { view, plans } = usePlans();
  const close = useClose();
  const entry = fromRef != null ? view.allEntries.find((e) => e.txn.ref === fromRef) ?? null : null;
  const editing = id != null ? plans.installments.find((p) => p.plan.id === id) ?? null : null;
  const gone = (fromRef != null && entry == null) || (id != null && editing == null);
  useGone(gone, close);
  if (gone) return null;
  // From a payment the amount is that payment's, in Toman: no unit to choose (BudgetUi.kt InstallmentLinkSheet).
  const choices = unitChoices();
  const rates = choices.rates;
  const units = entry ? [] : choices.units;
  if (editing) {
    const back = () => openSheet('installmentPayments', { id: editing.plan.id });
    return (
      <InstallmentSheet fromPayment={null} editing={editing} units={units} rates={rates} onDismiss={back}
        onSave={(name, payment, count, day, unit, unitAmount, rate, cycle, first) => {
          editInstallment(editing.plan.id, name, payment, count, day, unit, unitAmount, rate, cycle, first);
          back();
        }} />
    );
  }
  return (
    <InstallmentSheet fromPayment={entry} units={units} rates={rates} onDismiss={() => close()}
      onSave={(name, payment, count, day, unit, unitAmount, rate, cycle, first) => close(() => {
        if (entry) addInstallmentFrom(entry, name, payment, count, rate, cycle);
        else addInstallment(name, payment, count, day, unit, unitAmount, rate, cycle, first);
      })} />
  );
}

/**
 * The optional yearly rate (BudgetUi.kt InstallmentRateField): what leaving it empty means while it is
 * empty, and once it and the answers above it are in, the loan they imply — a mistyped rate shows here
 * before it is saved.
 */
function InstallmentRateField({ text, onText, bad, paymentRial, count, rateBp }: {
  text: string; onText: (text: string) => void; bad: boolean; paymentRial: number | null; count: number | null; rateBp: number | null;
}) {
  return (
    <>
      <SheetLabel>سود سالانه، چند درصد؟</SheetLabel>
      <TextField label="مثلاً ۲۳ یا ۲۳٫۵" ariaLabel="سود سالانه به درصد" value={faDigits(text).replace('.', '٫')}
        onInput={(v) => onText(v.slice(0, 6))} inputMode="decimal"
        error={bad ? 'یه درصد بین ۰ و ۱۰۰ بنویس، تا دو رقم اعشار.' : null}
        support={text.trim() === '' ? 'اختیاریه. خالی بمونه، سود و اصل قسط‌ها جدا حساب نمی‌شه؛ برای قرض‌الحسنه ۰ بنویس.'
          : paymentRial != null && count != null && rateBp != null ? installmentImpliedFa(paymentRial, count, rateBp) : undefined} />
    </>
  );
}

/** The units the goal and cap sheets offer, and today's rates — what the plan sheet's route reads too. */
function unitChoices(): { units: AssetType[]; rates: Record<string, number> } {
  const rates = currentEffective();
  return { units: installmentUnits(catalog(pref('rates')?.coins ?? []), rates), rates };
}

/** BudgetUi.kt unitsOffered: [units], and the row's own unit when it has no price today — dropped, twenty dollars would save as twenty Toman. */
function unitsOffered(units: AssetType[], row: Goal | null): AssetType[] {
  return row && inUnit(row) && !units.some((t) => t.id === row.unitId) ? [...units, resolveType(row.unitId ?? '', new Map())] : units;
}

/** What a sheet's amount field opens with on [row]: its amount in its unit, or its Toman. */
const amountFieldOf = (row: Goal): string => (inUnit(row) ? fieldNumber(row.unitAmount ?? 0) : rialToField(row.targetRial));

/** The field's amount in [unitType], when a unit is picked and the field holds an amount. */
function unitAmountOf(amount: string, unitType: AssetType | null): number | null {
  const typed = parseAmount(amount);
  return unitType && typed != null && typed > 0 && Number.isFinite(typed) ? typed : null;
}

/** The field in Rial today: Toman as typed, or the amount at today's rate — rialAt, the one arithmetic. */
function todayRialOf(amount: string, unitType: AssetType | null, unitAmount: number | null, rates: Readonly<Record<string, number>>): number | null {
  return unitType ? (unitAmount == null ? null : rialAt(unitAmount, rates[unitType.id])) : tomanFieldToRial(amount);
}

/** Edited in [row]'s own unit with no price today: the Rial it was saved at — a souvenir no figure reads — so the edit still saves. */
function souvenirRial(row: Goal | null, unit: string, unitAmount: number | null): number | null {
  return row && unitAmount != null && inUnit(row) && unit === row.unitId ? row.targetRial : null;
}

/**
 * What an amount is in — a plan's payment, a goal's target, a cap (BudgetUi.kt UnitChoice): Toman
 * first, the units bills are paid in as chips, and «واحد دیگه» for the rest of what the catalog
 * prices — a search, since the coins alone run to hundreds. A unit picked from the search joins the
 * chips, chosen.
 */
function UnitChoice({ units, selected, onSelect }: { units: AssetType[]; selected: string; onSelect: (id: string) => void }) {
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const chip = (t: AssetType, after?: () => void) => (
    <button type="button" key={t.id} class="chip" role="radio" aria-checked={t.id === selected}
      onClick={() => { onSelect(t.id); after?.(); }}>{t.fa}</button>
  );
  const found = searching ? installmentUnitSearch(units, query) : [];
  return (
    <>
      <div class="chips">
        <span role="radiogroup" aria-label="واحد" style={{ display: 'contents' }}>
          <button type="button" class="chip" role="radio" aria-checked={selected === ''} onClick={() => onSelect('')}>{moneyUnit()}</button>
          {installmentUnitChips(units, selected).map((t) => chip(t))}
        </span>
        <button type="button" class="chip" aria-pressed={searching} onClick={() => setSearching(!searching)}>واحد دیگه</button>
      </div>
      {searching && (
        <>
          <div class="mt-m">
            <TextField ariaLabel="جستجوی واحد" placeholder="جستجو..." value={query} onInput={setQuery} />
          </div>
          {found.length > 0 ? (
            <div class="chips mt-s" role="radiogroup" aria-label="واحدهای پیدا شده">
              {found.map((t) => chip(t, () => { setSearching(false); setQuery(''); }))}
            </div>
          ) : query.trim() !== '' && (
            <SheetNote>برای «{bidi(query.trim())}» چیزی پیدا نشد. اسم انگلیسی یا نمادش رو هم امتحان کن.</SheetNote>
          )}
        </>
      )}
    </>
  );
}

/**
 * Which transactions paid this plan, and the doors to editing it (InstallmentSheet) and deleting it
 * (BudgetUi.kt InstallmentPaymentsSheet). One order from every door — the card, its due row, the
 * calendar: the question that records the due still open (PaymentPicker), the payments she has
 * linked, then the plan's schedule. The picker leads because recording a payment is what the sheet is
 * opened for; it is a few rows tall, so the schedule is a flick away and never behind a wall. Two
 * lists of the same row: a tap moves one from «could be» to «linked», and back. Cash has no message,
 * so «نقدی یا از جای دیگه دادم» opens the manual sheet filled in for this payment, in this sheet's
 * place: saved, the row is in دفتر like any other and already ticked here; backed out of, nothing is
 * written and she is back on the plan. No figure typed twice.
 */
function InstallmentPaymentsSheet({ id }: { id: string }) {
  const { plans } = usePlans();
  const paired = useFamily().paired;
  const close = useClose();
  const [paying, setPaying] = useState(false);
  const [query, setQuery] = useState('');
  const [allPaid, setAllPaid] = useState(false);
  const progress = plans.installments.find((p) => p.plan.id === id) ?? null;
  useGone(progress == null, close);
  if (!progress) return null;
  const { plan } = progress;
  if (paying) {
    return (
      <ManualTxnSheet prefill={installmentPayPrefill(progress)} onDismiss={() => setPaying(false)}
        onSave={(rial, categoryId, merchant, note, at, account) => {
          payInstallmentByHand(plan.id, rial, categoryId, merchant, note, at, account);
          setPaying(false);
        }} />
    );
  }
  const today = tehranToday();
  const change = (entry: LedgerEntry, paid: boolean) => setInstallmentPayment(entry, paid ? plan.id : null);
  const head = paymentHead(progress, today);
  const shown = allPaid ? progress.payments : progress.payments.slice(0, PAYMENTS_SHOWN);
  const rest = progress.payments.length - shown.length;
  return (
    <Sheet onClose={() => close()} label={plan.nameFa}>
      <SheetTitle>{plan.nameFa}</SheetTitle>
      <p class="plan-lede">
        {installmentMonthlyFa(progress)}، از {faDate(plan.startsOn)} {plan.endsOn != null ? `تا ${faDate(plan.endsOn)}` : 'به بعد'}
      </p>
      {head && (
        <PaymentPicker progress={progress} head={head} today={today} query={query} onQuery={setQuery}
          // Ticked, the question has moved on to the next due: the words that found this row are
          // done, and the keyboard is off the list it just landed in.
          onLink={(entry) => {
            setQuery('');
            (document.activeElement as HTMLElement | null)?.blur();
            change(entry, true);
          }}
          onPayByHand={() => setPaying(true)} />
      )}
      {(progress.payments.length > 0 || progress.olderRial > 0) && (
        <>
          <SheetLabel>پرداخت‌هایی که وصل کردی</SheetLabel>
          {paymentLines(shown, null, today).map((line) => (
            <PaymentRow key={line.entry.txn.ref} line={line} paid onChange={(v) => change(line.entry, v)} />
          ))}
          {rest > 0 && <div class="mt-xs"><PillButton label={paymentsOlderFa(rest)} onClick={() => setAllPaid(true)} /></div>}
          {progress.olderRial > 0 && (
            <p class="plan-older">{faCompact(tomanOf(progress.olderRial))} {moneyUnit()} هم از پرداخت‌های قدیمی‌تری حساب شده که دیگه توی دفتر نیستن.</p>
          )}
        </>
      )}
      <InstallmentSchedule progress={progress} today={today} />
      <InstallmentLoanLines progress={progress} />
      <SheetActs id={plan.id}
        acts={[{ title: isBill(plan) ? 'ویرایش خرج ثابت' : 'ویرایش قسط', glyph: 'PENCIL', onClick: () => openSheet('installment', { id: plan.id }) }]}
        deleteLabel={isBill(plan) ? 'حذف این خرج ثابت' : 'حذف این قسط'} onDelete={() => close(synced(paired, () => deleteGoal(plan.id)))} />
    </Sheet>
  );
}

/**
 * «کدوم تراکنش پرداخت قسط هشتم بود؟» — the due a tick records (paymentHead), then the rows that
 * could be it (BudgetUi.kt PaymentPicker). With nothing typed, the few likely ones
 * (paymentSuggestions); typing replaces them with every row of hers that answers (paymentSearch).
 * «نقدی یا از جای دیگه دادم» closes the list whatever it holds, so it is never more than
 * PAYMENT_RESULTS rows away.
 */
function PaymentPicker({ progress, head, today, query, onQuery, onLink, onPayByHand }: {
  progress: InstallmentProgress; head: PaymentHead; today: number; query: string; onQuery: (q: string) => void;
  onLink: (entry: LedgerEntry) => void; onPayByHand: () => void;
}) {
  const pool = progress.candidates;
  const suggested = useMemo(() => paymentSuggestions(progress), [progress]);
  const blank = query.trim() === '';
  const found = blank ? suggested : paymentSearch(progress, query);
  const rows = found.slice(0, PAYMENT_RESULTS);
  return (
    <>
      <SheetLabel>{head.question}</SheetLabel>
      {/* Late is said by the words; the schedule's tone only confirms it. */}
      <div class="pay-head">
        <p class={`plan-lede ink${head.late ? ' pay-late' : ''}`}>{head.whenFa}</p>
        {head.partFa && <p class="plan-lede ink">{head.partFa}</p>}
        <p class="plan-lede">{pool.length === 0 ? INSTALLMENT_NO_CANDIDATES_FA : head.tickFa}</p>
      </div>
      {pool.length > 0 && (
        <>
          {/* A field that could only find the rows already under it is one more thing to read. */}
          {pool.length > suggested.length && <PaymentSearchField query={query} onQuery={onQuery} />}
          {/* Said as it happens: the list under the field she is typing in has just emptied. */}
          <div role="status" class="pay-note">
            {rows.length === 0 && <p class="plan-lede pay-none">{blank ? PAYMENT_NO_SUGGESTION_FA : paymentNoMatchFa(query)}</p>}
          </div>
          {paymentLines(rows, progress.paymentRial, today).map((line) => (
            <PaymentRow key={line.entry.txn.ref} line={line} paid={false} onChange={() => onLink(line.entry)} />
          ))}
          {found.length > rows.length && <p class="plan-lede pay-note">{paymentMoreFa(found.length - rows.length)}</p>}
        </>
      )}
      <ListAdd underDiscs label={INSTALLMENT_PAY_BY_HAND_FA} onClick={onPayByHand} />
    </>
  );
}

/** دفتر's own search field, with its mark inside and a way to take the words back. */
function PaymentSearchField({ query, onQuery }: { query: string; onQuery: (q: string) => void }) {
  return (
    <div class="field pay-search">
      <span class="pay-search-mark" aria-hidden="true"><SearchMark /></span>
      <input enterKeyHint="search" value={query} placeholder={PAYMENT_SEARCH_HINT_FA} aria-label={PAYMENT_SEARCH_LABEL_FA}
        onInput={(e) => onQuery(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      {query !== '' && (
        // The pen's plus, turned: a cross in the same hand as the mark at the field's start.
        <button type="button" class="pay-search-clear" aria-label="پاک کردن جستجو" onClick={() => onQuery('')}><PlusMark size={18} /></button>
      )}
    </div>
  );
}

/** How many open payments the schedule lists before folding the rest into a line — half a year. */
const SCHEDULE_ROWS = 6;

/**
 * The plan month by month: the payments covered folded into one line, then the ones still open, each
 * on its day, with a late one said in words. Covered counts from the first, as paidCount does. A bill
 * has no last row, so it stops at the next date still to come, each row named by its date.
 */
function InstallmentSchedule({ progress, today }: { progress: InstallmentProgress; today: number }) {
  const { count } = progress;
  const paid = progress.paidCount;
  const covered = count == null ? null
    : progress.done ? 'همه‌ی قسط‌ها پرداخت شد.'
    : paid === 1 ? 'قسط اول پرداخت شد.'
    : paid > 1 ? `${faNumber(paid)} قسط اول پرداخت شد.`
    : null;
  // A bill always has a next date, so installmentUpcomingIndex is never null for one.
  const last = count ?? (installmentUpcomingIndex(progress, today) ?? paid) + 1;
  const open = Array.from({ length: Math.min(last - paid, SCHEDULE_ROWS) }, (_, k) => paid + k);
  const rest = last - paid - SCHEDULE_ROWS;
  return (
    <>
      <SheetLabel>{count == null ? 'سررسیدها' : 'جدول قسط‌ها'}</SheetLabel>
      {covered && <p class="plan-lede">{covered}</p>}
      {open.map((i) => {
        const due = installmentDueOn(progress.plan, i);
        const state = due < today ? 'late' : due === today ? 'today' : null;
        const split = installmentSplitFa(progress, i);
        return (
          <Fragment key={i}>
            <div class="due-row">
              {count == null ? <span class="grow plan-title">{faDate(due)}</span> : (
                <>
                  <span class="grow plan-title">قسط {faOrdinal(i + 1)}</span>
                  <span class="plan-lede">{faDate(due)}</span>
                </>
              )}
              {state && <span class={`due-state ${state}`}>{state === 'late' ? 'گذشته' : 'امروز'}</span>}
            </div>
            {split && <p class="due-split">{split}</p>}
          </Fragment>
        );
      })}
      {rest > 0 && (
        <p class="plan-lede">
          {count == null ? `و ${faNumber(rest)} سررسید دیگه، تا ${faDate(installmentDueOn(progress.plan, last - 1))}.`
            : `و ${faNumber(rest)} قسط دیگه، تا ${faDate(progress.plan.endsOn ?? progress.plan.startsOn)}.`}
        </p>
      )}
    </>
  );
}

/**
 * Under the schedule of a plan with a rate (BudgetUi.kt InstallmentLoanLines): the principal still
 * owed, said as the rough figure it is, and the interest over the whole loan. Nothing with no rate.
 */
function InstallmentLoanLines({ progress }: { progress: InstallmentProgress }) {
  const owed = installmentOwedFa(progress);
  const interest = installmentInterestFa(progress);
  if (interest == null) return null;
  return (
    <div class="loan-lines">
      {owed != null && (
        <>
          <p class="plan-title">{owed}</p>
          <p class="plan-sheet-note">{INSTALLMENT_OWED_NOTE}</p>
        </>
      )}
      <p class="plan-lede">{interest}</p>
    </div>
  );
}

/**
 * One transaction, ticked when it is a payment of the plan (BudgetUi.kt PaymentRow). دفتر's row —
 * the category's disc, what it was, when, how much — with the bank's logo where دفتر sets a member's
 * face, since every row here is hers. The whole row is the checkbox, and the box at its end says so:
 * a tap here ticks, where a tap on دفتر's row opens.
 */
function PaymentRow({ line, paid, onChange }: { line: PaymentLine; paid: boolean; onChange: (paid: boolean) => void }) {
  const { txn } = line.entry;
  const bank = paymentBankOf(txn);
  // دفتر's figure without its sign: every row here is money out.
  const [digits, magnitude] = txn.amountRial == null ? ['', undefined] : faCompact(tomanOf(txn.amountRial)).split(' ', 2);
  return (
    <label class="pay-row">
      <CategoryDisc markFa={ledgerMarkFa(line.entry)}>
        {/* The line under the title says the bank by name. */}
        {bank && <span class="owner-badge pay-bank" aria-hidden="true"><BankLogo bank={bank} size={21} /></span>}
      </CategoryDisc>
      <span class="grow">
        <span class="txn-title ellipsis">{line.title}</span>
        {/* Two lines before it is cut: a day is never the part that goes missing. */}
        <span class="pay-sub">{line.sub}</span>
      </span>
      {txn.amountRial != null && (
        <span class="pay-figure">
          <span class="figure txn-amount"><SignedFigure parts={[ltrFigure(digits), magnitude ?? null]} /></span>
          {line.exact && <span class="pay-exact">{PAYMENT_EXACT_FA}</span>}
        </span>
      )}
      <input type="checkbox" checked={paid} onChange={(e) => onChange(e.currentTarget.checked)} />
    </label>
  );
}

// ─────────────────────────── from a payment to its plan ───────────────────────────

/** What one transaction is called on its own: the merchant, or the bank that reported it (Timeline.kt txnTitleFa). */
function txnTitleFa(txn: Txn): string {
  return txn.merchant.trim() ? txn.merchant : txn.sourceKind === 'manual' ? 'مورد دستی' : bankFa(txn.bank);
}

/**
 * Opens the link sheet for one transaction. The prop is `txnRef`, not `ref`: Preact takes `ref` out
 * of a component's props and would try to write to the string.
 */
export function openInstallmentLink(ref: string): void {
  openSheet('installmentLink', { txnRef: ref });
}

/**
 * The other end of the link: from a payment she has just filed as قسط و وام to the plan it paid.
 * Her unfinished plans, the one of exactly this amount first; the one it already pays ticked; and a
 * way to make the plan right here — the only moment the app knows both its amount and its day.
 * Dismissing is an answer too: the payment stays filed and linked to nothing.
 */
function InstallmentLinkSheet({ txnRef }: { txnRef: string }) {
  const { view, plans } = usePlans();
  const close = useClose();
  // Back out of the form and she is back at the choice, not dropped out of both.
  const [creating, setCreating] = useState(false);
  const entry = view.allEntries.find((e) => e.txn.ref === txnRef) ?? null;
  useGone(entry == null, close);
  if (!entry) return null;

  if (creating) {
    return (
      <InstallmentSheet fromPayment={entry} onDismiss={() => setCreating(false)}
        onSave={(name, payment, count, _day, _unit, _units, rate, cycle) => close(() => addInstallmentFrom(entry, name, payment, count, rate, cycle))} />
    );
  }

  const amount = entry.txn.amountRial;
  const near = (p: InstallmentProgress): number => (p.paymentRial == null ? Number.MAX_SAFE_INTEGER : Math.abs(p.paymentRial - (amount ?? 0)));
  const current = installmentPaidBy(txnRef, plans.installments);
  const offered = plans.installments
    .filter((p) => !p.done || p.plan.id === current?.plan.id)
    // Nearest to this payment at today's rate first; a plan with no rate has nothing to be near.
    .sort((a, b) => near(a) - near(b));
  const link = (planId: string | null) => close(() => setInstallmentPayment(entry, planId));

  return (
    <Sheet onClose={() => close()} label="پرداخت کدوم قسط یا خرج ثابته؟">
      <SheetTitle>پرداخت کدوم قسط یا خرج ثابته؟</SheetTitle>
      <p class="plan-lede">
        {txnTitleFa(entry.txn) + '، ' + (amount != null ? bidi(`${faCompact(tomanOf(amount))} ${moneyUnit()}`) + '، ' : '') + faDay(entry.txn.day)}
      </p>
      {offered.length === 0 ? (
        <>
          <p class="plan-first-plan">هنوز قسط یا خرج ثابتی نساختی. اگه این پرداخت تکرار می‌شه، با همین بسازش.</p>
          <div class="sheet-actions">
            <PillButton voice="primary" block label="ساختن قسط یا خرج ثابت" onClick={() => setCreating(true)} />
            <PillButton block label="فعلاً نه" onClick={() => close()} />
          </div>
        </>
      ) : (
        <>
          <div class="mt-m" role="radiogroup">
            {offered.map((plan) => {
              const selected = plan.plan.id === current?.plan.id;
              return (
                <button type="button" role="radio" aria-checked={selected} class="link-row" key={plan.plan.id}
                  onClick={() => (selected ? close() : link(plan.plan.id))}>
                  <span class="radio" aria-hidden="true" />
                  <span class="grow">
                    <span class="plan-name">{plan.plan.nameFa}</span>
                    <span class="plan-sub">{installmentLineFa(plan) + (plan.paymentRial === amount ? ' • همین مبلغ' : '')}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <ListAdd label="قسط یا خرج ثابت تازه با همین پرداخت" onClick={() => setCreating(true)} />
          <SheetActs acts={[current && { title: `از «${current.plan.nameFa}» جداش کن`, glyph: 'UNLINK', door: false, onClick: () => link(null) }]} />
        </>
      )}
    </Sheet>
  );
}

/**
 * The link as the payment's own page shows it: which plan it paid, or that it paid none, and the
 * card is the way to change either. Shown on a قسط و وام payment and on any payment already linked.
 * [current] is `installmentPaidBy(ref, plans.installments)`; [onOpen] usually `openInstallmentLink(ref)`.
 */
export function InstallmentLinkRow({ current, onOpen }: { current: InstallmentProgress | null; onOpen: () => void }) {
  return (
    <button type="button" class="link-card" onClick={onOpen}>
      <span class="grow">
        <span class="plan-name">
          {current ? (isBill(current.plan) ? `پرداختِ ${current.plan.nameFa}` : `پرداخت قسطِ ${current.plan.nameFa}`) : 'به هیچ قسطی وصل نیست'}
        </span>
        <span class="plan-sub">{current ? installmentLineFa(current) : 'وصلش کن تا توی قسط‌ها حساب بشه.'}</span>
      </span>
      <span class="link-verb">{current ? 'تغییر' : 'وصل کن'}</span>
    </button>
  );
}

// ─────────────────────────── «ارزش داشت؟» ───────────────────────────

/**
 * The weekly question, asked about at most two large discretionary purchases — never rent, bills,
 * fees or cash. [onAnswer] gets a WorthIt value; the caller passes it to `answerWorthIt`.
 */
export function WorthItCard({ entry, onAnswer, class: cls = '' }: { entry: LedgerEntry; onAnswer: (answer: string) => void; class?: string }) {
  return (
    <Panel class={`worth-it ${cls}`}>
      <p class="plan-sub">{faDay(entry.txn.day)}</p>
      <p class="worth-title">{entry.txn.merchant.trim() ? entry.txn.merchant : entry.categoryFa}</p>
      {entry.txn.amountRial != null && <p class="figure worth-amount">{bidi(`${faCompact(tomanOf(entry.txn.amountRial))} ${moneyUnit()}`)}</p>}
      <p class="worth-ask">ارزش داشت؟</p>
      <div class="worth-answers">
        {/* Three routine answers, so three equal cells of one row — none of them is the commit. */}
        {WORTH_IT_ANSWERS.map(([label, value]) => <PillButton key={value} label={label} onClick={() => onAnswer(value)} />)}
      </div>
    </Panel>
  );
}

registerTab('BUDGET', { Component: BudgetScreen });
registerSheet('budget', BudgetSheet);
registerSheet('goal', GoalSheet);
registerSheet('installment', InstallmentRoute);
registerSheet('installmentPayments', InstallmentPaymentsSheet);
registerSheet('installmentLink', InstallmentLinkSheet);
registerSheet('cheque', ChequeSheet);
registerSheet('futureAdd', FutureAddSheet);
