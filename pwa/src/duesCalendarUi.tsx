/**
 * تقویم سررسیدها on screen — DuesCalendarUi.kt. duesCalendar.ts is what a month holds; this is how it
 * is drawn: the month and its steps, a شنبه-first grid marking each day that has a due, then the
 * month's dues as rows (خانه's due row), then what they come to.
 *
 * Words carry every state — the rows say «عقب افتاده», each day cell is one spoken sentence — and
 * colour only confirms: `error` once late, amber while near, the selection colour ahead, muted once paid.
 */
import { useState } from 'preact/hooks';
import { usePlans } from './budgetUi';
import { CategoryIcon } from './categoryIcon';
import {
  DUES_AHEAD_FA, duesBounds, duesDayFa, duesDoorFa, duesEmptyFa, duesMonth, duesPaidFa, dueStateFa,
} from './duesCalendar';
import type { DueState, MonthDue } from './duesCalendar';
import { MONTHS, WEEKDAYS, bidi, faCompact, faDate, faNumber, moneyUnit, today as tehranToday, tomanOf } from './format';
import { Chevron } from './icons';
import { installmentsUnpricedFa } from './installments';
import { jalaliOf, weekStart } from './jalali';
import { BankLogo } from './logos';
import { openPage, openSheet, registerPage } from './nav';
import type { Plans } from './plans';
import { StepButton } from './report';
import { reportMonthOf } from './reports';
import { bankFa } from './sms';
import { pref } from './state';
import { PillButton, Screen } from './ui';
import './duesCalendar.css';

/** خانه's own window for «near»: two weeks, or the reminder's if she set a longer one. */
const soonDays = (): number => Math.max(14, pref('installmentReminder'));

/** The colour that confirms a day's or a row's words: late, near, ahead, or paid. */
function toneOf(states: readonly DueState[]): string {
  if (states.includes('LATE')) return 'var(--error)';
  if (states.includes('TODAY') || states.includes('SOON')) return 'var(--secondary)';
  if (states.includes('LATER')) return 'var(--primary)';
  return 'var(--on-surface-variant)';
}

/**
 * The heading and the door on آینده, under the cheques: this month's count and how many are paid
 * (LoansSection's make). No section at all when nothing ever falls due.
 */
export function DuesSection({ plans }: { plans: Plans }) {
  const cheques = [...plans.cheques, ...plans.passedCheques];
  if (plans.installments.length === 0 && cheques.length === 0) return null;
  const today = tehranToday();
  const now = duesMonth(reportMonthOf(today), plans.installments, cheques, today, soonDays());
  return (
    <>
      <h2 class="plan-section">تقویم سررسیدها</h2>
      <button type="button" class="plan-row dc-door" style={{ borderRadius: 'var(--r-group)' }} onClick={() => openPage('dues')}>
        <span class="grow">
          <span class="dc-door-line">{duesDoorFa(now)}</span>
          {now.dues.length > 0 && <span class="dc-door-sub">{duesPaidFa(now)}</span>}
        </span>
        <Chevron size={18} />
      </button>
    </>
  );
}

function DuesPage() {
  const { plans } = usePlans();
  const today = tehranToday();
  const here = reportMonthOf(today);
  const [shown, setShown] = useState(here.startDay);
  const cheques = [...plans.cheques, ...plans.passedCheques];
  const bounds = duesBounds(plans.installments, cheques, today);
  let month = reportMonthOf(shown);
  if (month.compareTo(bounds.first) < 0) month = bounds.first;
  if (month.compareTo(bounds.last) > 0) month = bounds.last;
  const dues = duesMonth(month, plans.installments, cheques, today, soonDays());
  const start = month.startDay;
  const lead = start - weekStart(start);
  const days = Array.from({ length: month.endDay - start }, (_, i) => start + i);

  return (
    <Screen title="تقویم سررسیدها" back tabs={false}>
      <div class="rp-nav">
        <div class="rp-nav-title">
          <h2 class="figure dc-month">{bidi(month.fa)}</h2>
          {!month.equals(here) && <div class="mt-xs"><PillButton label="برگشت به این ماه" onClick={() => setShown(here.startDay)} /></div>}
        </div>
        <StepButton label="ماه قبل" enabled={month.compareTo(bounds.first) > 0} previous onClick={() => setShown(month.previous().startDay)} />
        <StepButton label="ماه بعد" enabled={month.compareTo(bounds.last) < 0} onClick={() => setShown(month.next().startDay)} />
      </div>

      {/* شنبه first, laid right to left by the page's own direction. The letters are not read out: every cell says its date. */}
      <div class="dc-grid">
        {WEEKDAYS.map((w) => <span key={w} class="dc-weekday" aria-hidden="true">{w.slice(0, 1)}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`lead${i}`} aria-hidden="true" />)}
        {days.map((day) => <DayCell key={day} day={day} dues={dues.dues.filter((d) => d.day === day)} today={today} />)}
      </div>

      {dues.dues.length === 0 ? <p class="dc-note">{duesEmptyFa(month)}</p> : (
        <>
          <div class="dc-rows">{dues.dues.map((due) => <DueLine key={`${due.kind}:${due.id}`} due={due} today={today} />)}</div>
          {dues.totalRial != null && (
            <>
              <p class="dc-total-label">{`جمع ${MONTHS[month.month - 1]}`}</p>
              <p class="figure dc-total">{bidi(`${faCompact(tomanOf(dues.totalRial))} ${moneyUnit()}`)}</p>
            </>
          )}
          <p class="dc-note">{duesPaidFa(dues)}</p>
          {dues.unpriced.length > 0 && <p class="dc-note ink">{installmentsUnpricedFa(dues.unpriced)}</p>}
        </>
      )}
      {/* Once, quietly, on the months the schedule is only a projection of. */}
      {month.compareTo(here) > 0 && <p class="dc-note dc-ahead">{DUES_AHEAD_FA}</p>}
    </Screen>
  );
}

/** One day: its number, a dot for one due or the count for several, and one sentence for all of it. */
function DayCell({ day, dues, today }: { day: number; dues: MonthDue[]; today: number }) {
  return (
    <div class={`dc-day${day === today ? ' today' : ''}${dues.length ? ' has' : ''}`} style={{ '--tone': toneOf(dues.map((d) => d.state)) }}>
      <span class="sr">{duesDayFa(day, dues, today)}</span>
      <span class="figure dc-num" aria-hidden="true">{faNumber(jalaliOf(day).day)}</span>
      <span class="dc-mark" aria-hidden="true">
        {dues.length === 1 ? <i class="dc-dot" /> : dues.length > 1 ? faNumber(dues.length) : null}
      </span>
    </div>
  );
}

/**
 * One due, خانه's due row made over: what, from which bank and on which day, then the figure — its own
 * amount under a plan in another unit, or «نرخش رو نداریم» in place of a Toman it does not have — and
 * where it stands in words. The row opens the plan's payments sheet, or the cheque's own.
 */
function DueLine({ due, today }: { due: MonthDue; today: number }) {
  const open = () => openSheet(due.kind === 'CHEQUE' ? 'cheque' : 'installmentPayments', { id: due.id });
  return (
    <button type="button" class="due-row" onClick={open}>
      {due.bank != null ? <BankLogo bank={due.bank} size={36} /> : <span class="due-mark"><CategoryIcon glyph="INSTALMENT" size={20} /></span>}
      <span class="grow due-text">
        <span class="due-title ellipsis">{due.title}</span>
        <span class="due-line">{due.bank != null ? `از ${bankFa(due.bank)} • ${faDate(due.day)}` : faDate(due.day)}</span>
      </span>
      <span class="due-end">
        <span class="figure due-amount">{bidi(due.rial != null ? faCompact(tomanOf(due.rial)) : due.units ?? '')}</span>
        {due.units && <span class="due-units">{due.rial == null ? 'نرخش رو نداریم' : due.units}</span>}
        <span class={`dc-state${due.state === 'LATE' ? ' late' : ''}`} style={{ color: toneOf([due.state]) }}>{dueStateFa(due, today)}</span>
      </span>
    </button>
  );
}

registerPage('dues', DuesPage);
