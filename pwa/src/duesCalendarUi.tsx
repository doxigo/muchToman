/**
 * تقویم سررسیدها on screen — DuesCalendarUi.kt. duesCalendar.ts is what a month holds; this is how it
 * is drawn: the month and its steps, a شنبه-first grid marking each day that has a due, then the
 * month's dues as rows (خانه's due row), then what they come to.
 *
 * Words carry every state — the rows say «عقب افتاده», each day cell is one spoken sentence — and
 * colour only confirms: `error` once late, amber while near, the selection colour ahead, muted once paid.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { usePlans } from './budgetUi';
import { CategoryIcon } from './categoryIcon';
import { chequeBankFa } from './cheques';
import {
  DUES_AHEAD_FA, duesBounds, duesDayFa, duesEmptyFa, duesHomeFa, duesMonth, duesPaidFa, duesReceivedFa, dueStateFa, isChequeDue,
  owedOf,
} from './duesCalendar';
import type { DueState, DuesMonth, MonthDue } from './duesCalendar';
import { MONTHS, WEEKDAYS, bidi, faCompact, faNumber, faWeekday, faWeekdayDate, moneyUnit, today as tehranToday, tomanOf } from './format';
import { Chevron } from './icons';
import { installmentsUnpricedFa } from './installments';
import { jalaliOf, weekStart } from './jalali';
import { BankLogo } from './logos';
import { openPage, openSheet, registerPage } from './nav';
import type { Plans } from './plans';
import { StepButton } from './report';
import { ReportMonth, reportMonthOf } from './reports';
import { pref } from './state';
import { PillButton, Screen } from './ui';
import './duesCalendar.css';

/** خانه's own window for «near»: two weeks, or the reminder's if she set a longer one. */
export const soonDays = (): number => Math.max(14, pref('installmentReminder'));

/** The colour that confirms a day's or a row's words: late, near, ahead, or paid. */
export function toneOf(states: readonly DueState[]): string {
  if (states.includes('LATE')) return 'var(--error)';
  if (states.includes('TODAY') || states.includes('SOON')) return 'var(--secondary)';
  if (states.includes('LATER')) return 'var(--primary)';
  return 'var(--on-surface-variant)';
}

/**
 * The last row of آینده's «سررسیدها»: the month its rows belong to, behind a door — the calendar's
 * name, and this month's count and how many are paid, in خانه's own sentence.
 */
export function DuesDoor({ plans, radius }: { plans: Plans; radius: string }) {
  const today = tehranToday();
  const now = duesMonth(reportMonthOf(today), plans.installments, [...plans.cheques, ...plans.receivedCheques, ...plans.passedCheques], today, soonDays());
  return (
    <button type="button" class="plan-row future-door" style={{ borderRadius: radius }} onClick={() => openPage('dues')}>
      <span class="disc future-disc"><CategoryIcon glyph="INSTALMENT" size={20} /></span>
      <span class="grow">
        <span class="future-door-line">تقویم سررسیدها</span>
        <span class="future-door-sub">{duesHomeFa(now)}</span>
      </span>
      <Chevron size={18} />
    </button>
  );
}

function DuesPage() {
  const { plans } = usePlans();
  const today = tehranToday();
  const here = reportMonthOf(today);
  const [shown, setShown] = useState(here.startDay);
  const cheques = [...plans.cheques, ...plans.receivedCheques, ...plans.passedCheques];
  const bounds = duesBounds(plans.installments, cheques, today);
  let month = reportMonthOf(shown);
  if (month.compareTo(bounds.first) < 0) month = bounds.first;
  if (month.compareTo(bounds.last) > 0) month = bounds.last;
  const dues = duesMonth(month, plans.installments, cheques, today, soonDays());
  const received = duesReceivedFa(dues);

  return (
    <Screen title="تقویم سررسیدها" back tabs={false}>
      <MonthStepper month={month} here={here} first={bounds.first} last={bounds.last} onMonth={(m) => setShown(m.startDay)} />

      <MonthGrid month={dues} today={today} />

      {dues.dues.length === 0 ? <p class="dc-note">{duesEmptyFa(month)}</p> : (
        <>
          <div class="dc-rows">{dues.dues.map((due) => <DueLine key={`${due.kind}:${due.id}`} due={due} today={today} />)}</div>
          {/* The total closes the rows as a statement does: under a hairline, in the rows' own figure column. */}
          {dues.totalRial != null && (
            <p class="dc-total">
              <span class="grow">{`جمع ${MONTHS[month.month - 1]}`}</span>
              <span class="figure">{bidi(`${faCompact(tomanOf(dues.totalRial))} ${moneyUnit()}`)}</span>
            </p>
          )}
          <div class="dc-sum">
            {owedOf(dues.dues).length > 0 && <p class="dc-note">{duesPaidFa(dues)}</p>}
            {received && <p class="dc-note">{received}</p>}
            {dues.unpriced.length > 0 && <p class="dc-note ink">{installmentsUnpricedFa(dues.unpriced)}</p>}
          </div>
        </>
      )}
      {/* Once, quietly, on the months the schedule is only a projection of. */}
      {month.compareTo(here) > 0 && <p class="dc-note dc-ahead">{DUES_AHEAD_FA}</p>}
    </Screen>
  );
}

/** The month between its steps, as a calendar heads its grid: the earlier month on the start side (MonthStepper). */
function MonthStepper({ month, here, first, last, onMonth }: {
  month: ReportMonth; here: ReportMonth; first: ReportMonth; last: ReportMonth; onMonth: (month: ReportMonth) => void;
}) {
  return (
    <>
      <div class="dc-nav">
        <StepButton label="ماه قبل" enabled={month.compareTo(first) > 0} previous onClick={() => onMonth(month.previous())} />
        <h2 class="figure dc-month">{bidi(month.fa)}</h2>
        <StepButton label="ماه بعد" enabled={month.compareTo(last) < 0} onClick={() => onMonth(month.next())} />
      </div>
      {!month.equals(here) && <div class="dc-back"><PillButton label="برگشت به این ماه" onClick={() => onMonth(here)} /></div>}
    </>
  );
}

/**
 * شنبه first, laid right to left by the page's own direction (DuesCalendarUi.kt MonthGrid). The letters
 * are not read out: every cell says its date. [compact] is خانه's reading, inside a card: a smaller disc,
 * the same cell. [onDay], where given, makes each day that has a due a way in — on خانه, to this page.
 */
export function MonthGrid({ month, today, compact = false, onDay }: {
  month: DuesMonth; today: number; compact?: boolean; onDay?: () => void;
}) {
  return (
    <Weeks month={month.month} compact={compact}
      cell={(day) => <DayCell key={day} day={day} dues={month.dues.filter((d) => d.day === day)} today={today} onOpen={onDay} />} />
  );
}

/** The weekday letters, then [month]'s days in شنبه-first weeks, each drawn by [cell] (Weeks). */
function Weeks({ month, compact = false, cell }: { month: ReportMonth; compact?: boolean; cell: (day: number) => ComponentChildren }) {
  const start = month.startDay;
  const lead = start - weekStart(start);
  return (
    <div class={`dc-grid${compact ? ' compact' : ''}`}>
      {WEEKDAYS.map((w) => <span key={w} class="dc-weekday" aria-hidden="true">{w.slice(0, 1)}</span>)}
      {Array.from({ length: lead }, (_, i) => <span key={`lead${i}`} aria-hidden="true" />)}
      {Array.from({ length: month.endDay - start }, (_, i) => cell(start + i))}
    </div>
  );
}

/**
 * A day picked off this page's own grid (DuesCalendarUi.kt DayPicker) — the goal sheet's «تاریخ», beside
 * the digits she can type instead. It opens on [selected]'s month and follows a date typed in that field.
 * A day before [from] cannot be picked, except [selected] itself: the deadline an overdue goal has. The
 * months run to the end of ۱۴۹۹, the last year the typed field reads (parseChequeDate).
 */
export function DayPicker({ selected, from, label, onPick }: {
  selected: number | null; from: number; label: string; onPick: (day: number) => void;
}) {
  const here = reportMonthOf(from);
  const [shown, setShown] = useState(selected ?? from);
  useEffect(() => { if (selected != null) setShown(selected); }, [selected]);
  const month = reportMonthOf(shown);
  const first = reportMonthOf(Math.min(from, selected ?? from));
  return (
    <div class="dc-picker">
      <MonthStepper month={month} here={here} first={first.compareTo(here) < 0 ? first : here} last={new ReportMonth(1499, 12)}
        onMonth={(m) => setShown(m.startDay)} />
      <div role="radiogroup" aria-label={label}>
        <Weeks month={month} cell={(day) => (
          <button key={day} type="button" role="radio" aria-checked={day === selected} aria-label={faWeekdayDate(day)}
            disabled={day < from && day !== selected} onClick={() => onPick(day)}
            class={`dc-day${day === from ? ' today' : ''}${day === selected ? ' picked' : ''}`}>
            <span class="figure dc-num" aria-hidden="true">{faNumber(jalaliOf(day).day)}</span>
          </button>
        )} />
      </div>
    </div>
  );
}

/**
 * One day (DuesCalendarUi.kt DayCell): its number on a disc in the tone of what falls due on it (the
 * ledger's category disc, at 16%), ringed when it is today, a dot under it per due in that due's own
 * tone — and one sentence for all of it. A button when it has dues and somewhere to open.
 */
function DayCell({ day, dues, today, onOpen }: { day: number; dues: MonthDue[]; today: number; onOpen?: () => void }) {
  const Tag = onOpen && dues.length ? 'button' : 'div';
  return (
    <Tag
      {...(Tag === 'button' ? { type: 'button', onClick: onOpen } : {})}
      class={`dc-day${day === today ? ' today' : ''}${dues.length ? ' has' : ''}`}
      style={{ '--tone': toneOf(dues.map((d) => d.state)) }}
    >
      <span class="sr">{duesDayFa(day, dues, today)}</span>
      <span class="figure dc-num" aria-hidden="true">{faNumber(jalaliOf(day).day)}</span>
      {/* ponytail: three dots at most — four dues on one day is rare, and the sentence and the rows count them all. */}
      <span class="dc-dots" aria-hidden="true">
        {dues.slice(0, 3).map((d, i) => <i key={i} style={{ background: toneOf([d.state]) }} />)}
      </span>
    </Tag>
  );
}

/**
 * One due, read as one thought (DuesCalendarUi.kt DueLine): the day on the grid's own disc, the name,
 * where it stands in words in the colour that confirms them with a cheque's bank after it, and the
 * figure at the end — its own amount under a plan in another unit, or «نرخش رو نداریم» in place of a
 * Toman it does not have. The month is the heading's. It opens the plan's payments sheet, or the cheque's.
 */
function DueLine({ due, today }: { due: MonthDue; today: number }) {
  const open = () => openSheet(isChequeDue(due) ? 'cheque' : 'installmentPayments', { id: due.id });
  const date = jalaliOf(due.day);
  const tone = toneOf([due.state]);
  const bank = isChequeDue(due) ? chequeBankFa(due.bank, due.kind === 'CHEQUE_IN') : null;
  return (
    <button type="button" class="due-row" onClick={open}>
      <span class="figure dc-date" style={{ '--tone': tone }}>
        <span class="sr">{`${faWeekday(due.day)} ${faNumber(date.day)} ${MONTHS[date.month - 1]}`}</span>
        <span aria-hidden="true">{faNumber(date.day)}</span>
      </span>
      <span class="grow due-text">
        <span class="due-title ellipsis">{due.title}</span>
        <span class="due-line ellipsis">
          <span class={`dc-state${due.state === 'LATE' ? ' late' : ''}`} style={{ color: tone }}>{dueStateFa(due, today)}</span>
          {bank && ` • ${bank}`}
        </span>
      </span>
      <span class="due-end">
        <span class="figure due-amount">{bidi(due.rial != null ? faCompact(tomanOf(due.rial)) : due.units ?? '')}</span>
        {due.units && <span class="due-units">{due.rial == null ? 'نرخش رو نداریم' : due.units}</span>}
      </span>
    </button>
  );
}

/** What leads a due (Home.kt DueMark): a cheque's bank, a cheque's own mark when she did not say which, a plan's otherwise. */
export function DueMark({ bank }: { bank: string | null }) {
  if (bank) return <BankLogo bank={bank} size={36} />;
  return <span class="due-mark"><CategoryIcon glyph={bank == null ? 'INSTALMENT' : 'RECEIPT'} size={20} /></span>;
}

registerPage('dues', DuesPage);
