/**
 * Report.kt: the «گزارش» tab — دخل و خرج and دارایی as peers under one pinned switch, each
 * scrolling on its own — with the drill-down sheet behind every category and member bar, and the
 * sheet that chooses what the report leaves out. Home.kt's InsightCard, InsightGrid and QuietStart
 * live here too; home imports them.
 *
 * Every figure arrives worked out by reports.ts, so nothing on this screen can disagree with
 * anything else on it, and what she reads is what the tests assert.
 */
import './report.css';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { KIND_FA, compositionByKind } from './catalog';
import type { Kind } from './catalog';
import { CategoryIcon, categoryHue, customGlyphs, glyphOf } from './categoryIcon';
import type { CategoryGlyph } from './categoryIcon';
import { changeAcross, changeOver, currentEffective, currentList, currentTotals, usdHistory } from './data';
import type { Change } from './data';
import { ledger, useLedger } from './derived';
import type { LedgerView } from './derived';
import { setReportExcluded, useFamily } from './family';
import { MONTHS, WEEKDAYS, bidi, faChange, faCompact, faDecimal, faNumber, faRate, faScaledSigned, faShare, faUsd, faWeekday, spokenFa, tomanOf, usdOf, moneyUnit, shownOf } from './format';
import { isTotal, worthItAnswers, worthItSummary } from './goals';
import type { WorthItSummary } from './goals';
import { Chevron, TrendCaret } from './icons';
import { DAY_MS, jalaliOf, tehranDay } from './jalali';
import type { LedgerEntry } from './model';
import { faDayMonth } from './loans';
import { closeSheet, openPage, openSheet, registerSheet, registerTab, reportIntent, useNav } from './nav';
import type { ReportMode } from './nav';
import { REPORT_SPANS, ReportRange, ReportSpan, buildCashFlow, memberParts, memberWindow, noteTotalFa, noteTotals, reportCategoryWindow, reportMonthOf, sideWindow, wholePercents, windowEmptyFa, windowWhenFa } from './reports';
import type { CashFlowReport, CategoryWindow, Insight, MemberShare, PeriodReport, RunningSpend, SpendRhythm } from './reports';
import { CAT_UNCATEGORISED } from './rules';
import { pref, rows, setPref, textSize } from './state';
import { DayHeading, FilterCategoryChip, MemberFace, TimelineRow, openTxn, useTehranDay } from './timeline';
import { ChipChoice, Panel, PillButton, PillToggle, Said, ScreenTitle, SegmentedChoice, Sheet, SheetLabel, SheetTitle, amountMin, fitSingleLine } from './ui';

// ─────────────────────────── small shared pieces ───────────────────────────

/** `(rial.toFloat() / total).coerceIn(0f, 1f)` — in Float, as the rows compute it. */
const shareOf = (rial: number, total: number): number =>
  Math.min(Math.max(Math.fround(Math.fround(rial) / Math.fround(total)), 0), 1);

/** The category marks she picked, read once per ledger derive rather than once per row. */
let marks: { view: LedgerView; custom: Record<string, CategoryGlyph> } | null = null;
function custom(): Record<string, CategoryGlyph> {
  const view = ledger();
  if (marks?.view !== view) marks = { view, custom: customGlyphs(view.managedCategories) };
  return marks.custom;
}
const glyph = (name: string): CategoryGlyph => glyphOf(name, custom());
const hue = (name: string): string => categoryHue(name, custom());
const alpha = (color: string, percent: number): string => `color-mix(in srgb, ${color} ${percent}%, transparent)`;

/** Growth, in the colour every bank app in the country uses for it — the scheme's gain role. */
const INCOME_TINT = 'var(--tertiary)';
const SPEND_TINT = 'var(--on-surface-variant)';

/**
 * The dollar a window of this report is read at while the switch at the top says دلار, or null for
 * Toman (Report.kt ReportUsd): the window she is standing in at today's rate, one that is over at
 * the days it ran through. Read where it is used rather than handed down, because the drill-down
 * sheet opens outside the report's tree.
 */
function usdFor(range: ReportRange, today = tehranDay(Date.now())): number | null {
  return pref('reportUsd') ? windowRate(range, today) : null;
}
/** The same rate whichever unit the report reads in, for the dollar asides under a Toman figure. */
function windowRate(range: ReportRange, today = tehranDay(Date.now())): number | null {
  const rate = range.contains(today) ? currentEffective().usd ?? null : range.usdRate(pref('rateHistory'));
  return rate != null && rate > 0 && Number.isFinite(rate) ? rate : null;
}
/** The chosen local unit or dollars at the report's rate. */
const figureOf = (rial: number, rate: number | null): string => rate != null ? faUsd(tomanOf(rial) / rate) : faCompact(tomanOf(rial));
/** A full local figure already gives the digits. Dollars still need their local equivalent. */
const figureCaption = (rial: number, rate: number | null): string =>
  pref('fullAmounts') && rate == null ? moneyUnit() : `${faNumber(shownOf(tomanOf(rial)))} ${moneyUnit()}`;
/** The same with its unit, on a line that does not already say it. */
const amountOf = (rial: number, rate: number | null): string =>
  rate != null ? faUsd(tomanOf(rial) / rate) : `${faCompact(tomanOf(rial))} ${moneyUnit()}`;
/** And as a screen reader says it: "$" is read as punctuation, or not at all. */
const spokenOf = (rial: number, rate: number | null): string =>
  rate != null ? `${faRate(tomanOf(rial) / rate)} دلار` : `${faCompact(tomanOf(rial))} ${moneyUnit()}`;

/**
 * BasicText's autoSize: the largest size in [min, max] at which the text fits its box on
 * [lines] lines, measured — a figure that shrinks rather than wraps or ellipsises, which is the
 * rule every amount on this screen keeps.
 */
function Fit({ text, min, max, lines = 1, class: cls = '', color, spoken }: {
  /** What a screen reader says instead of [text] — "$" alone is read as punctuation or skipped. */
  text: string; min: number; max: number; lines?: number; class?: string; color?: string; spoken?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const scale = textSize() / 100;
  useLayoutEffect(() => {
    const el = ref.current!;
    let width = -1;
    const fit = () => {
      // Hidden (another tab, the other report) measures nothing; it refits when shown.
      if (!el.clientWidth || el.clientWidth === width) return;
      width = el.clientWidth;
      if (lines === 1) return fitSingleLine(el, min, max, 0.25);
      let size = max;
      el.style.fontSize = `calc(${size}px * var(--text))`;
      while (size > min && (el.scrollWidth > width || el.scrollHeight > size * scale * 1.3 * lines + 1)) {
        size--;
        el.style.fontSize = `calc(${size}px * var(--text))`;
      }
    };
    fit();
    if (document.fonts?.status === 'loading') {
      void document.fonts.ready.then(() => {
        if (ref.current !== el) return;
        width = -1;
        fit();
      });
    }
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [text, min, max, lines, scale]);
  const shown = <span ref={ref} class={`rp-fit${lines > 1 ? ' wrap' : ''} ${cls}`} style={{ color }} aria-hidden={spoken ? 'true' : undefined}>{text}</span>;
  return spoken ? <>{shown}<span class="sr">{spoken}</span></> : shown;
}

/** A category's mark on its own disc, as everywhere a category leads a row. */
function CategoryDisc({ name, size, icon, stroke, fill = 16, ink = 100, color }: {
  name: string; size: number; icon: number; stroke?: number; fill?: number; ink?: number; color?: string;
}) {
  const tone = color ?? hue(name);
  return (
    <span class="disc" style={{ width: `${size}px`, height: `${size}px`, background: alpha(tone, fill) }}>
      <CategoryIcon glyph={glyph(name)} size={icon} stroke={stroke} color={ink === 100 ? tone : alpha(tone, ink)} />
    </span>
  );
}

// ─────────────────────────── insights (Home.kt) ───────────────────────────

const INSIGHT_ACCENT: Record<Insight['tone'], string> = {
  GOOD: 'var(--tertiary)',
  // Not tertiary: in dark theme that is the same green income speaks in, so the one thing
  // asking for her read as a deposit.
  ATTENTION: 'var(--primary)',
  NEUTRAL: 'var(--on-surface-variant)',
};

/**
 * One statement, and — only where there is somewhere to go — the control that goes there.
 * [why] says where the number came from, unasked; [action] names where the pill goes.
 */
export function InsightCard({ insight, why = false, action, onAction, class: cls = '' }: {
  insight: Insight; why?: boolean; action?: string; onAction?: () => void; class?: string;
}) {
  return (
    <Panel class={`rp-insight ${cls}`}>
      <div class="rp-insight-head">
        <span class="rp-dot" style={{ background: INSIGHT_ACCENT[insight.tone] }} />
        <p><Said text={insight.text} /></p>
      </div>
      {why && <p class="rp-insight-why">{insight.why}</p>}
      {action && <button type="button" class="pill primary rp-insight-action" onClick={onAction}>{action}</button>}
    </Panel>
  );
}

/**
 * Insights two to a row wherever two fit (each at least 168px), one per row below that; the row
 * takes the taller card's height, and an odd card keeps its half rather than stretching.
 */
export function InsightGrid({ insights }: { insights: Insight[] }) {
  return <div class="rp-insights">{insights.map((i) => <InsightCard key={i.text} insight={i} why />)}</div>;
}

/** Before there is any history, say so plainly rather than showing a zero. */
export function QuietStart({ named = 'این ماه' }: { named?: string }) {
  // The phone's smsEnabled branch, with the one word the browser cannot say: messages arrive
  // here by being pasted, not by themselves.
  return (
    <Panel>
      <p class="rp-panel-title">{`هنوز برای ${named} تراکنشی ثبت نشده`}</p>
      <p class="rp-panel-body">اولین پیامک بانکی که بچسبونی، اینجا پر می‌شه.</p>
    </Panel>
  );
}

// ─────────────────────────── the tab ───────────────────────────

const MODES: ReportMode[] = ['CASH_FLOW', 'ASSETS'];
const MODE_FA: Record<ReportMode, string> = { CASH_FLOW: 'دخل و خرج', ASSETS: 'دارایی' };

/** Which report, and the window دخل و خرج reads — Ui.kt's reportMode / reportMonth / reportSpan. */
interface Standing { stamp: number; mode: ReportMode; anchor: number | null; span: ReportSpan }
/**
 * openReport: every door into the report names which of the two it opens, and lands on this
 * month at «۱ ماه» — finding a year's figures because that is where the picker was left last
 * week is the door having lied. A null anchor is «the month containing today», always today's.
 */
const arrived = (): Standing => ({ stamp: reportIntent.stamp, mode: reportIntent.mode, anchor: null, span: ReportSpan.MONTH });

function ReportScreen() {
  useNav();
  const [kept, keep] = useState(arrived);
  const at = kept.stamp === reportIntent.stamp ? kept : arrived();
  useEffect(() => { if (at !== kept) keep(at); });

  // One scroll position per report, kept apart on purpose: switching to دارایی and finding it
  // scrolled to wherever دخل و خرج happened to be is the switch losing her place.
  const scroller = useRef<HTMLDivElement>(null);
  const scrolls = useRef<Record<ReportMode, number>>({ CASH_FLOW: 0, ASSETS: 0 });
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = scrolls.current[at.mode]; }, [at.mode]);
  const onMode = (mode: ReportMode) => {
    scrolls.current[at.mode] = scroller.current?.scrollTop ?? 0;
    keep({ ...at, mode });
  };

  return (
    <div class="rp">
      {/* Pinned above the scroll: which report she is reading has to stay answerable at the
          bottom of a long one, and the gap under it is outside the scroll so content never
          slides up to touch the control that governs it. */}
      <div class="rp-top">
        <div class="screen-head">
          <ScreenTitle>گزارش‌ها</ScreenTitle>
          {/* One unit for the whole screen, over both reports: a toggle on each chart left every card
              around it in Toman. Absent until a dollar rate has ever been seen. */}
          {(currentEffective().usd != null || Object.keys(pref('rateHistory')).length > 0) && (
            <PillToggle options={[false, true]} selected={pref('reportUsd')} label={(usd) => usd ? 'دلار' : moneyUnit()}
              onSelect={(usd) => setPref('reportUsd', usd)} />
          )}
        </div>
        <SegmentedChoice options={MODES} selected={at.mode} label={(m) => MODE_FA[m]} onSelect={onMode} />
      </div>
      <div class="rp-scroll" ref={scroller}>
        {at.mode === 'CASH_FLOW'
          ? <CashFlowReportContent anchor={at.anchor} span={at.span} onWindow={(day, span) => keep({ ...at, anchor: day, span })} />
          : <AssetReportContent />}
      </div>
    </div>
  );
}

// ─────────────────────────── دارایی ───────────────────────────

/**
 * «بیشتر شده یا کمتر؟» over a window she picks — balance change, not profit and loss: deposits
 * count as growth here, exactly as they do at the bank.
 */
const WINDOWS: Array<[label: string, days: number | null]> = [
  ['۱ هفته', 7], ['۱ ماه', 30], ['۳ ماه', 91], ['۶ ماه', 182], ['۱ سال', 365],
  ['همه', null], // since the first recorded day
];

/** The verdict's colour, shared by the figure, its pill and the line. Words carry it; colour confirms. */
function changeTone(change: Change): string {
  if (Math.abs(change.delta) < 1) return 'var(--on-surface-variant)';
  // tertiary is the gain role: primary would set «بیشتر» in the colour of every button.
  return change.delta > 0 ? 'var(--tertiary)' : 'var(--error)';
}

function AssetReportContent() {
  useLedger(); // the bank row in the live total is the ledger's
  const history = pref('history');
  const current = currentTotals().toman;
  const composition = compositionByKind(currentList(), pref('rates')?.coins ?? [], currentEffective());
  // The history is keyed by UTC epoch day, as the phone's `today()` here is.
  const now = Math.trunc(Date.now() / DAY_MS);
  const days = Object.keys(history).map(Number).sort((a, b) => a - b);
  const first = days[0];

  const available = (reach: number | null): boolean =>
    !days.length ? reach == null
      : reach == null ? true
        // Covered when the history reaches (almost) back to the window's edge.
        : first <= now - reach + 3;

  // The shortest window that is at least a month: a week was never what the door was opened to ask.
  const [selected, select] = useState(() => WINDOWS.find(([, d]) => d !== 7 && available(d))?.[0] ?? 'همه');
  // The switch at the top: in Toman the line climbs with inflation almost whatever she does; in
  // dollars it answers whether she is actually any richer.
  const inUsd = pref('reportUsd');
  // Today closes the dollar line as it closes the Toman one: the live total at the live rate.
  const usdRate = currentEffective().usd;
  const rateHistory = pref('rateHistory');
  const dollars = usdHistory({ ...history, [now]: current }, usdRate != null ? { ...rateHistory, [now]: usdRate } : rateHistory);
  const reach = WINDOWS.find(([label]) => label === selected)![1];

  const change: Change | null = !days.length ? null
    : reach == null
      ? { delta: current - history[first], percent: history[first] > 0 ? (current - history[first]) / history[first] * 100 : null, sinceDay: first }
      : changeOver(history, now, reach, current);
  // The window's snapshots, closed with the live total as today's point.
  const points: Array<[number, number]> = !change ? []
    : !inUsd ? [...days.filter((d) => d >= change.sinceDay && d < now).map((d): [number, number] => [d, history[d]]), [now, current]]
      // The same window in dollars, from its first day that has a rate as well as a total.
      : dollars.filter(([d]) => d >= change.sinceDay);
  const shown = points.length < 2 ? null : inUsd ? changeAcross(points) : change;
  // «همه» names no window, and neither does a dollar line that starts inside the one she picked:
  // that one says how far back it really reaches.
  const since = !shown ? ''
    : selected !== 'همه' && shown.sinceDay === change?.sinceDay ? `نسبت به ${selected} پیش` : `از ${faNumber(now - shown.sinceDay)} روز پیش`;

  return (
    <div>
      {/* A window the history is too short to answer is dimmed, not hidden — its absence is data. */}
      <ChipChoice options={WINDOWS.map(([label]) => label)} selected={selected} label={(l) => l}
        enabled={(l) => available(WINDOWS.find(([label]) => label === l)![1])} onSelect={select} scroll />
      <div class="rp-xxl">
        <div class="rp-since"><span>{since}</span></div>
        {shown == null
          // Dollars short of a line say why: the rates start on the day the app first recorded
          // one, which can be long after the Toman history did.
          ? <EmptyReport body={!inUsd ? 'از امروز هر روز یک نقطه ثبت می‌شه و نمودار کم‌کم کامل می‌شه.'
            : dollars.length ? `نرخ دلار از ${faDayMonth(dollars[0][0], now)} ثبت می‌شه؛ نمودار دلاری از روز دوم شروع می‌شه.`
              : 'هنوز نرخ دلاری ثبت نشده که دارایی به دلار حساب بشه.'} />
          : (
          <>
            <ChangeFigure change={shown} usd={inUsd} />
            <div class="rp-chart-card">
              <HistoryChart points={points} tone={changeTone(shown)} />
              {/* Time flows left to right inside the chart, so in this RTL row the first
                  caption lands on the right — under the newest end of the line. */}
              <div class="rp-captions">
                <ChartCaption label="اکنون" value={points[points.length - 1][1]} usd={inUsd} />
                <ChartCaption label="شروع" value={points[0][1]} usd={inUsd} />
              </div>
            </div>
            <p class="rp-footnote">هر روز یک نقطه ثبت می‌شه، حتی اگه برنامه رو باز نکنی.</p>
          </>
        )}
      </div>
      {/* One kind is the hero total said twice. */}
      {composition.length > 1 && <div class="rp-xxl"><CompositionBar composition={composition} usd={inUsd ? usdRate ?? null : null} /></div>}
    </div>
  );
}

/**
 * The bar's own palette, fixed so it holds on both themes: the icon discs' container tints all
 * but vanish on the dark background. Gold stays reserved for the gold kinds.
 */
export const BAR_TINT: Record<Kind, string> = {
  CASH: '#2F7D3F', FIAT: '#79B989', CRYPTO: '#A3BBA6', GOLD: '#F7C948',
  SILVER: '#AEB6BD', COIN: '#C99B2C', STOCK: '#4C8A5E', FUND: '#5E9C8F', PROPERTY: '#8C7B6B',
};

/** What the total is made of, right now, in the home list's own sections. */
function CompositionBar({ composition, usd }: { composition: Array<[Kind, number]>; usd: number | null }) {
  const total = composition.reduce((s, [, v]) => s + v, 0);
  return (
    <div>
      <h2 class="rp-heading">ترکیب دارایی</h2>
      <div class="rp-composition">
        {composition.map(([kind, value]) => <span style={{ flexGrow: value, background: BAR_TINT[kind] }} />)}
      </div>
      {composition.map(([kind, value]) => (
        <div class="rp-legend">
          <span class="rp-legend-dot" style={{ background: BAR_TINT[kind] }} />
          <span class="grow">{KIND_FA[kind]}</span>
          {/* Parentheses, not a middot: beside Persian digits «·» reads as a zero. */}
          <span class="muted"><Said text={`${usd != null ? faUsd(value / usd) : `${faCompact(value, 2, true)} ${moneyUnit()}`} (${faShare(value / total)})`} /></span>
        </div>
      ))}
    </div>
  );
}

/** Bigger or smaller, by how much — stacked the way the hero total is. Since when is the line above, with the unit. */
function ChangeFigure({ change, usd }: { change: Change; usd: boolean }) {
  const gained = change.delta > 0;
  const flat = Math.abs(change.delta) < 1;
  const tone = changeTone(change);
  const delta = Math.abs(change.delta);
  return (
    <div class="rp-fitbox rp-change">
      <Fit text={flat ? 'بدون تغییر' : usd ? faUsd(delta) : `${faCompact(delta, 2, true)} ${moneyUnit()}`} min={amountMin(22)} max={44}
        class="figure rp-w900" color={tone} spoken={usd && !flat ? `${faRate(delta)} دلار` : undefined} />
      {!flat && (
        <>
          <div class="rp-verdict">
            <span class="rp-verdict-pill" style={{ background: alpha(tone, 14), color: tone }}>
              <TrendCaret up={gained} color={tone} size={10} />
              <span class="figure"><Said text={change.percent != null ? faChange(change.percent) : gained ? 'بیشتر' : 'کمتر'} /></span>
            </span>
            <span class="muted">{gained ? 'بیشتر شده' : 'کمتر شده'}</span>
          </div>
          {!usd && !pref('fullAmounts') && <p class="figure muted rp-change-exact">{`${faNumber(shownOf(delta))} ${moneyUnit()}`}</p>}
        </>
      )}
    </div>
  );
}

function ChartCaption({ label, value, usd }: { label: string; value: number; usd: boolean }) {
  return (
    <div>
      <p class="rp-caption-label">{label}</p>
      {usd
        // "$" is read out as punctuation or skipped; the unit has to survive for listeners.
        ? <p class="figure rp-caption-value"><span aria-hidden="true">{faUsd(value)}</span><span class="sr">{`${faRate(value)} دلار`}</span></p>
        : <p class="figure rp-caption-value">{`${faCompact(value)} ${moneyUnit()}`}</p>}
    </div>
  );
}

function EmptyReport({ body }: { body: string }) {
  return (
    <div class="rp-empty">
      {/* The tab bar's own three bars — the empty state introduces the chart in its own pen. */}
      <span class="disc">
        <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
          {[0.55, 0.28, 0].map((top, i) => {
            const x = 36 * (0.14 + i * 0.36);
            return <path d={`M${x} ${36 * top + 1} L${x} 35`} stroke="currentColor" stroke-width={2} stroke-linecap="round" />;
          })}
        </svg>
      </span>
      <p class="rp-empty-title">هنوز نموداری نیست</p>
      <p class="rp-empty-body">{body}</p>
    </div>
  );
}

/**
 * A plain area line — the shape of the money over time, left to right even in RTL, in the
 * verdict's colour so the line and the figure above it can never disagree. Drawn on a stretched
 * 1000-wide box with an unscaled pen; today's marker sits on the right edge as a round element.
 */
export function HistoryChart({ points, tone, height, fill = 'rp-history-fill' }: {
  points: Array<[number, number]>; tone: string;
  /** Another chart's own: a holding's sheet draws it shorter, under a gradient id of its own. */
  height?: number; fill?: string;
}) {
  const W = 1000;
  const H = height ?? 220;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [, v] of points) { minV = Math.min(minV, v); maxV = Math.max(maxV, v); }
  const span = maxV - minV > 0 ? maxV - minV : 1;
  const d0 = points[0][0];
  const dSpan = Math.max(points[points.length - 1][0] - d0, 1);
  const padY = H * 0.12;
  const px = (day: number) => ((day - d0) / dSpan) * W;
  // A flat history draws mid-height: at the bottom edge an unchanged total reads like a crash to zero.
  const py = (v: number) => (maxV === minV ? H / 2 : H - padY - ((v - minV) / span) * (H - 2 * padY));
  const line = points.map(([d, v], i) => `${i ? 'L' : 'M'}${px(d).toFixed(2)} ${py(v).toFixed(2)}`).join(' ');
  return (
    <div class="rp-history" style={height != null ? { height: `${H}px` } : undefined}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} aria-hidden="true">
        <defs>
          <linearGradient id={fill} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={H}>
            <stop offset="0" style={{ stopColor: tone, stopOpacity: 0.28 }} />
            <stop offset="1" style={{ stopColor: tone, stopOpacity: 0 }} />
          </linearGradient>
        </defs>
        <path d={`${line} L${W} ${H} L0 ${H} Z`} fill={`url(#${fill})`} />
        <path d={line} fill="none" style={{ stroke: tone }} stroke-width={3} stroke-linecap="round" stroke-linejoin="round"
          vector-effect="non-scaling-stroke" />
      </svg>
      {/* Ringed in the card's own colour, so it reads as a marker on the line rather than the line gone fat. */}
      <span class="rp-history-end" style={{ top: `${py(points[points.length - 1][1])}px`, '--tone': tone }} />
    </div>
  );
}

// ─────────────────────────── دخل و خرج ───────────────────────────

type OnWindow = (day: number, span: ReportSpan) => void;

/**
 * The window she picked: what came in, what went out, what remained, how it sits against the
 * windows around it, where each side came from, and what changed. One walk over the ledger
 * (buildCashFlow) makes all of it, so the bar she taps and the figure she reads agree.
 */
function CashFlowReportContent({ anchor, span, onWindow }: { anchor: number | null; span: ReportSpan; onWindow: OnWindow }) {
  const view = useLedger();
  const family = useFamily();
  const today = tehranDay(Date.now());
  const excludedIds = pref('reportExcluded');
  const excluded = useMemo(() => new Set(excludedIds), [excludedIds]);
  const rateHistory = pref('rateHistory');
  const cash = useMemo(() => buildCashFlow(view.entries, view.bankTotalRial, today, reportMonthOf(anchor ?? today), {
    span,
    // The exclusion set is the one gate: قرض و همسر ride it as the shipped default.
    countPassThrough: true,
    excluded,
    // «۱ هفته» is the one span that needs the day itself.
    anchorDay: anchor,
    mineId: view.mineId,
    rateHistory,
  }), [view, today, anchor, span, excluded, rateHistory]);
  // Her «ارزش داشت؟» answers over exactly this window — a summary ignoring the picker would be
  // the one section describing different months from every figure around it.
  const worthIt = useMemo(
    () => worthItSummary(view.entries.filter((e) => cash.range.contains(e.txn.day)), worthItAnswers(rows('decisions'))),
    [cash, view],
  );
  // Today's rate prices the window she is standing in; a closed one is frozen at its own days.
  const usdRate = currentEffective().usd ?? null;
  // A window with no rate on file reads in Toman whole, and says so, rather than mixing units.
  const rate = usdFor(cash.range, cash.today);
  const period = cash.period;
  // A window whose only rows are held apart is not empty — those rows are listed under دسته‌ها.
  const heldApart = period.excludedSpending.length > 0 || period.excludedIncome.length > 0;
  const cards = [...cash.insights, ...cash.wins];
  // The card's two figures and the chart's days open the sheet the category rows open, through the
  // gate the figure itself was summed through (sideWindow).
  const openSide = (income: boolean, day: number | null = null) => openCategory({
    name: '', income, range: period.range, sideRial: 0, whole: true, day, countPassThrough: period.countedPassThrough, excluded,
  });

  return (
    <div>
      {/* The anchor handed over is the window's last day: a day of the month she is reading for
          month spans, and the day whose week she should land in for «۱ هفته». */}
      <ChipChoice options={[...REPORT_SPANS]} selected={cash.span} label={(s) => s.fa} enabled={(s) => cash.spans.includes(s)}
        onSelect={(s) => onWindow(cash.range.endDay - 1, s)} scroll />
      <div class="rp-xxl"><WindowNavigator cash={cash} onWindow={onWindow} /></div>
      {pref('reportUsd') && rate == null && <p class="rp-note rp-s">{`نرخ دلارِ این بازه ثبت نشده؛ گزارشش به ${moneyUnit()} مونده.`}</p>}
      <div class="rp-m">
        {period.transactions === 0 && !heldApart
          // This window empty yet is a thing to do; a past one may simply be older than the ledger.
          ? cash.current ? <QuietStart named={cash.range.recentFa} /> : <EmptyMonth range={cash.range} />
          : <MonthSummary month={period} current={cash.current} today={cash.today} usdRate={usdRate} rateHistory={rateHistory} rate={rate} onOpenSide={openSide} />}
      </div>
      {/* One month or one week reads as a pace against the one before; two bars side by side said
          only what the card's figures had. Longer windows compare months, two with something in
          them being the least a comparison can be made of. */}
      {cash.running
        ? (cash.running.current[cash.running.current.length - 1] ?? 0) > 0 &&
          <div class="rp-xxl"><RunningChart cash={cash} running={cash.running} rate={rate} onOpenDay={(day) => openSide(false, day)} /></div>
        : cash.series.filter((r) => r.incomeRial > 0 || r.spentRial > 0).length > 1 &&
          <div class="rp-xxl"><MonthBars cash={cash} onWindow={onWindow} usd={rate != null} /></div>}
      {/* Whose each category is, only where the window is a household's (memberShares). */}
      {(period.transactions > 0 || heldApart) && <div class="rp-xxl"><CategoryDetail period={period} excluded={excluded} rate={rate} household={cash.members.length > 0} /></div>}
      {cash.members.length > 0 && <div class="rp-xxl"><MemberDetail members={cash.members} period={period} excluded={excluded} rate={rate} /></div>}
      {/* Present even when the window is empty while an exclusion stands: a report quietly
          missing a category with no way to see why is the friendlier kind of lie. */}
      {view.categories.length > 0 && (
        <div class="rp-l">
          <ReportExclusions excluded={excludedIds} householdShared={family.paired}
            capsTotal={rows('goals').some((g) => !g.deleted && isTotal(g))} />
        </div>
      )}
      {/* After what she spent on and who spent it, when she spends: the same window, through the same
          exclusions just above it. Absent on a window too short to call a habit. */}
      {cash.rhythm && <div class="rp-xxl"><RhythmDetail rhythm={cash.rhythm} windowFa={cash.range.nameFa(cash.current)} mine={cash.members.length > 0} /></div>}
      {worthIt.total > 0 && <div class="rp-xxl"><WorthItDetail summary={worthIt} range={cash.range} rate={rate} /></div>}
      {/* Findings and wins in one grid: paired by kind, each run could end on a lone card. */}
      {cards.length > 0 && <div class="rp-xxl"><InsightGrid insights={cards} /></div>}
    </div>
  );
}

/**
 * Which window she is reading, and the two steps either side of it: the name leads at a
 * heading's weight, the stepper trails. The title is the way back to today when she has walked
 * away from it. A step is one month even over a year (a week over «۱ هفته»), and an arrow with
 * nowhere to go is dimmed, never hidden.
 */
function WindowNavigator({ cash, onWindow }: { cash: CashFlowReport; onWindow: OnWindow }) {
  const weekly = cash.range.week != null;
  const at = jalaliOf(cash.today);
  // The day, not the month: «۱ هفته» anchors on it.
  const back = () => onWindow(cash.today, cash.span);
  const backFa = weekly ? 'برگشت به این هفته' : 'برگشت به این ماه';
  return (
    <div class="rp-nav">
      <div class={`rp-fitbox rp-nav-title${cash.current ? '' : ' away'}`} onClick={cash.current ? undefined : back}>
        {/* Two lines where there are two ends to name, broken at «تا». */}
        <h2><Fit text={cash.range.fa} min={16} max={26} lines={cash.range.count === 1 && !weekly ? 1 : 2} class="figure rp-w800" /></h2>
        {cash.current
          ? <p class="rp-nav-sub muted">{`تا امروز ${faNumber(at.day)} ${MONTHS[at.month - 1]}`}</p>
          // A pill, not a line of coloured text, which reads as a caption until it is tried (DESIGN § Buttons).
          : <button type="button" class="pill" style={{ marginTop: 'var(--xs)' }} onClick={(e) => { e.stopPropagation(); back(); }}>{backFa}</button>}
      </div>
      <StepButton label={weekly ? 'هفتهٔ قبل' : 'ماه قبل'} enabled={cash.canGoBack} previous
        onClick={() => onWindow(weekly ? cash.range.startDay - 7 : cash.selected.previous().startDay, cash.span)} />
      <StepButton label={weekly ? 'هفتهٔ بعد' : 'ماه بعد'} enabled={cash.canGoForward}
        onClick={() => onWindow(weekly ? cash.range.startDay + 7 : cash.selected.next().startDay, cash.span)} />
    </div>
  );
}

/** A 40px well inside a 48px target, dimmed with the button so a spent arrow looks spent. */
export function StepButton({ label, enabled, previous = false, mark, onClick }: {
  label: string; enabled: boolean; previous?: boolean; mark?: ComponentChildren; onClick: () => void;
}) {
  return (
    <button type="button" class="rp-step" aria-label={label} disabled={!enabled} onClick={onClick}>
      {/* «قبل» points the way the page reads backwards: right, in RTL. */}
      <span>{mark ?? <Chevron size={24} back={previous} />}</span>
    </button>
  );
}

/** A window the ledger has nothing for — which is not the same as one in which nothing happened. */
function EmptyMonth({ range }: { range: ReportRange }) {
  return (
    <Panel>
      <p class="rp-panel-title">{`در ${range.fa} تراکنشی ثبت نشده`}</p>
      {/* The phone's line, with the pasted message in place of messages switched on. */}
      <p class="rp-panel-body">دفترت از اولین پیامکی که چسبوندی پر می‌شه، پس ممکنه این ماه قبل از اون باشه.</p>
    </Panel>
  );
}

/**
 * What came in against what went out, then the one line that settles it. A deficit is never a
 * negative amount under the word «مانده»: the word carries it, «کسری», and colour confirms.
 */
function MonthSummary({ month, current, today, usdRate, rateHistory, rate: usd, onOpenSide }: {
  month: PeriodReport; current: boolean; today: number; usdRate: number | null; rateHistory: Record<string, number>;
  /** The dollar every figure reads at while the switch says دلار; null for Toman. */
  rate: number | null;
  /** Opens the transactions one side is the sum of — true for درآمد. */
  onOpenSide: (income: boolean) => void;
}) {
  // Today's rate only for the window still being written; one that is over is read at the rates
  // recorded while it ran, and one from before the app kept rates shows no dollars at all. In
  // dollars the figures already are that reading, so the aside goes.
  const rate = usd != null ? null : current ? usdRate : month.range.usdRate(rateHistory);
  // «درآمد این ماه» on the month she is standing in; on a longer window just «درآمد».
  const named = current && month.range.count === 1 ? ` ${month.range.recentFa}` : '';
  const kept = month.netRial >= 0;
  const tone = kept ? INCOME_TINT : 'var(--error)';
  const net = Math.abs(month.netRial);
  return (
    <Panel>
      <div class="rp-sides">
        <FlowSide label={`درآمد${named}`} rial={month.incomeRial} tone={INCOME_TINT} rate={rate} usd={usd} onOpen={() => onOpenSide(true)} />
        <FlowSide label={`خرج${named}`} rial={month.spentRial} tone="var(--on-surface)" rate={rate} usd={usd} onOpen={() => onOpenSide(false)} />
      </div>
      {(month.incomeRial > 0 || month.spentRial > 0) && (
        <FlowSplit parts={[[month.incomeRial, INCOME_TINT], [month.spentRial, SPEND_TINT]]} />
      )}
      <hr class="rp-rule rp-l" />
      <div class="rp-net">
        <span class="muted">{kept ? `مانده${named}` : `کسری${named}`}</span>
        {/* The figure yields, not the label: it is the half that grows by orders of magnitude. */}
        <div class="rp-fitbox grow"><Fit text={bidi(figureOf(net, usd))} min={amountMin(15)} max={22} class="figure rp-w800 rp-end" color={tone} /></div>
      </div>
      <p class="figure muted rp-net-exact">{figureCaption(net, usd)}</p>
      <UsdAside rial={net} rate={rate} end />
      <SpendPace month={month} today={today} rate={usd} />
    </Panel>
  );
}

/**
 * The pace behind the خرج figure, per day and per week — what makes windows of different
 * lengths comparable. Absent where the window is too short for «میانگین» to be true.
 */
function SpendPace({ month, today, rate }: { month: PeriodReport; today: number; rate: number | null }) {
  const daily = month.dailySpendRial(today);
  if (daily == null) return null;
  const weekly = month.weeklySpendRial(today);
  return (
    <>
      <hr class="rp-rule rp-m" />
      <PaceLine label="میانگین خرج روزانه" rial={daily} rate={rate} />
      {weekly != null && <PaceLine label="میانگین خرج هفتگی" rial={weekly} rate={rate} />}
    </>
  );
}

function PaceLine({ label, rial, rate }: { label: string; rial: number; rate: number | null }) {
  return (
    <div class="rp-pace">
      <span class="muted">{label}</span>
      <div class="rp-fitbox grow"><Fit text={bidi(amountOf(rial, rate))} min={amountMin(11)} max={14} class="figure rp-w700 rp-end" /></div>
    </div>
  );
}

/**
 * One side of the window: the magnitude to read at a glance, the exact figure under it — and the
 * door to the transactions it is the sum of. The chevron every row that opens on this page ends in
 * sits beside the words, not the amount, so the two figures keep their own edge.
 */
function FlowSide({ label, rial, tone, rate, usd, onOpen }: {
  label: string; rial: number; tone: string; rate: number | null; usd: number | null; onOpen: () => void;
}) {
  return (
    <button type="button" class="rp-btn rp-fitbox rp-side" onClick={onOpen}
      aria-label={`تراکنش‌های ${label}، ${spokenOf(rial, usd)}`}>
      <span class="rp-side-label muted">
        <Fit text={label} min={10} max={12} />
        <Chevron size={16} />
      </span>
      <Fit text={bidi(figureOf(rial, usd))} min={amountMin(13)} max={26} class="figure rp-w800 rp-side-figure" color={tone} />
      <Fit text={figureCaption(rial, usd)} min={8} max={11} class="figure muted rp-side-exact" />
      <UsdAside rial={rial} rate={rate} />
    </button>
  );
}

/** The same figure in dollars, as an aside at the exact figure's size; absent without a rate. */
function UsdAside({ rial, rate, end = false }: { rial: number; rate: number | null; end?: boolean }) {
  const usd = usdOf(tomanOf(rial), rate);
  if (usd == null) return null;
  return (
    // A span, set as a block: it also sits inside the card's two doors, and a button holds no paragraph.
    <span class={`rp-usd figure muted${end ? ' rp-end' : ''}`}>
      <span aria-hidden="true">{faUsd(usd)}</span>
      <span class="sr">{`${faRate(usd)} دلار`}</span>
    </span>
  );
}

/**
 * Lengths off one baseline, in the order the figures above are read. Floored at 6٪ so a small
 * side draws as «a little» rather than a dot; every exact figure is stated above it.
 */
function FlowSplit({ parts }: { parts: Array<[number, string]> }) {
  const shown = parts.filter(([rial]) => rial > 0);
  if (!shown.length) return null;
  const total = shown.reduce((s, [rial]) => s + rial, 0);
  return (
    <div class="rp-split rp-l">
      {shown.map(([rial, tone]) => <span style={{ flexGrow: Math.max(rial / total, 0.06), background: tone }} />)}
    </div>
  );
}

/**
 * خرج added up day by day over the one month or week she picked, on the window before's line
 * (Report.kt RunningChart). Two bars said what the card's figures already had; two lines say where
 * in the month the money went, and whether this one is running ahead. Time runs left to right; the
 * window before is dashed and quieter — the yardstick, not the subject. The two figures are the
 * same day in, and neither is called better: in Toman a smaller figure is often only an older one.
 */
function RunningChart({ cash, running, rate, onOpenDay }: {
  cash: CashFlowReport; running: RunningSpend; rate: number | null;
  /** Opens the transactions one day's خرج is the sum of. */
  onOpenDay: (day: number) => void;
}) {
  const before = cash.range.before();
  const weekly = cash.range.week != null;
  // Each line at its own window's dollar; a window before with none on file loses its line.
  const now = running.current.map((r) => tomanOf(r) / (rate ?? 1));
  const beforeRate = rate == null ? 1 : usdFor(before, cash.today);
  const then = beforeRate == null ? [] : running.previous.map((r) => tomanOf(r) / beforeRate);
  // The same day in: the last one lived, or the window before's last when it was shorter.
  const sameDay = then[now.length - 1] ?? then[then.length - 1] ?? null;
  const said = (v: number) => (rate != null ? faUsd(v) : `${faCompact(v)} ${moneyUnit()}`);
  const nameOf = (r: ReportRange) => {
    if (r.week == null) return MONTHS[r.last.month - 1];
    const at = jalaliOf(r.week);
    return `هفتهٔ ${faNumber(at.day)} ${MONTHS[at.month - 1]}`;
  };
  const name = nameOf(cash.range);
  const beforeName = nameOf(before);
  const nowLabel = cash.current ? `${name} تا امروز` : `کل ${name}`;
  const thenLabel = cash.current ? `${beforeName} تا همین روز` : `کل ${beforeName}`;
  const W = 1000;
  const H = 160;
  const padY = 8;
  const last = Math.max(Math.max(running.days, then.length) - 1, 1);
  const top = Math.max(...now, ...then) || 1;
  const px = (i: number) => (i / last) * W;
  const py = (v: number) => H - padY - (v / top) * (H - 2 * padY);
  const line = (values: number[]) => values.map((v, i) => `${i ? 'L' : 'M'}${px(i).toFixed(2)} ${py(v).toFixed(2)}`).join(' ');
  const end = now[now.length - 1];
  // "$" is read out as punctuation, or not at all.
  const heard = (v: number) => (rate != null ? `${faRate(v)} دلار` : said(v));
  const spoken = `${nowLabel}: ${heard(end)}` + (sameDay != null ? `، ${thenLabel}: ${heard(sameDay)}` : '');
  // The day under her pointer, or null. While she holds (or hovers) the chart the two figures above
  // it read that one day — what each window spent on it — and letting go puts the totals back.
  const [touched, setTouched] = useState<number | null>(null);
  // A tap opens the day it landed on — and soon: holding still is reading the day's figure, and
  // letting go of that must not open anything. A slide is no click at all.
  const downAt = useRef(0);
  // The lived days only: past today there is no figure of hers to read.
  const dayAt = (e: MouseEvent) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.min(Math.max(Math.round(((e.clientX - box.left) / box.width) * last), 0), now.length - 1);
  };
  // Off the Rial, not the drawn line, so a day's figure is the ledger's own and truncates once.
  const spentOn = (rials: number[], i: number) => rials[i] - (rials[i - 1] ?? 0);
  const dayFa = (start: number, i: number) => `${faWeekday(start + i)} ${faDayMonth(start + i, cash.today)}`;
  // A zero at this size is a floating dot; the day said nothing, so the figure says so.
  const daySaid = (rial: number, at: number) => (rial === 0 ? 'بدون خرج' : said(tomanOf(rial) / at));
  const figure = (label: string, text: string, color: string) => (
    <div class="rp-fitbox rp-side">
      <p class="muted rp-running-label">{label}</p>
      <Fit text={bidi(text)} min={amountMin(13)} max={20} class="figure rp-w800 rp-side-figure" color={color} />
    </div>
  );
  return (
    <div>
      <h2 class="rp-heading">خرج روز به روز</h2>
      <div class="rp-sides rp-m">
        {touched == null
          ? figure(nowLabel, said(end), 'var(--on-surface)')
          : figure(dayFa(cash.range.startDay, touched), daySaid(spentOn(running.current, touched), rate ?? 1), 'var(--on-surface)')}
        {sameDay != null && beforeRate != null && (touched == null
          ? figure(thenLabel, said(sameDay), SPEND_TINT)
          : touched < running.previous.length
            ? figure(dayFa(before.startDay, touched), daySaid(spentOn(running.previous, touched), beforeRate), SPEND_TINT)
            // A shorter window before has no such day; its half stays, so hers does not jump wider.
            : <div class="rp-side" />)}
      </div>
      <div class="rp-chart-card" role="img" aria-label={spoken}>
        {/* Hover on a desktop, hold and slide on a phone; pan-y leaves the page's own scroll to the
            browser, which cancels the pointer and lets go of the chart. */}
        <div class="rp-running" onPointerDown={(e) => { downAt.current = e.timeStamp; setTouched(dayAt(e)); }}
          onPointerMove={(e) => setTouched(dayAt(e))} onPointerLeave={() => setTouched(null)} onPointerCancel={() => setTouched(null)}
          onClick={(e) => { if (e.timeStamp - downAt.current < HOLD_MS) onOpenDay(cash.range.startDay + dayAt(e)); }}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} aria-hidden="true">
            <line x1="0" y1={H - padY} x2={W} y2={H - padY} style={{ stroke: SPEND_TINT }} stroke-opacity={0.3} stroke-width={1}
              vector-effect="non-scaling-stroke" />
            {then.length > 1 && (
              <path d={line(then)} fill="none" style={{ stroke: SPEND_TINT }} stroke-width={2} stroke-dasharray="6 5"
                stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
            )}
            {now.length > 1 && (
              <path d={line(now)} fill="none" style={{ stroke: 'var(--on-surface)' }} stroke-width={3}
                stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
            )}
            {/* The day she is holding: a hairline down through both lines. */}
            {touched != null && (
              <line x1={px(touched)} y1={padY} x2={px(touched)} y2={H - padY} style={{ stroke: SPEND_TINT }} stroke-opacity={0.5}
                stroke-width={1} vector-effect="non-scaling-stroke" />
            )}
          </svg>
          {/* Where the window stands, ringed as the asset chart rings today. */}
          <span class="rp-history-end" style={{ left: `${(px(now.length - 1) / W) * 100}%`, top: `${py(end)}px`, '--tone': 'var(--on-surface)' }} />
          {/* And the same ring on her line at the held day, so the figures above say which point they read. */}
          {touched != null && then[touched] != null && (
            <span class="rp-running-dot" style={{ left: `${(px(touched) / W) * 100}%`, top: `${py(then[touched])}px` }} />
          )}
          {touched != null && (
            <span class="rp-history-end" style={{ left: `${(px(touched) / W) * 100}%`, top: `${py(now[touched])}px`, '--tone': 'var(--on-surface)' }} />
          )}
        </div>
        {/* Time runs left to right, so in this RTL row the first label lands on the right, under the last day. */}
        <div class="rp-captions">
          <span class="muted rp-running-axis">{weekly ? 'جمعه' : faNumber(running.days)}</span>
          <span class="muted rp-running-axis">{weekly ? 'شنبه' : faNumber(1)}</span>
        </div>
      </div>
      <div class="rp-keys" style={{ marginTop: 'var(--s)' }}>
        <BarKey label={name} tone="var(--on-surface)" />
        {then.length > 0 && <BarKey label={`${beforeName} (خط‌چین)`} tone={SPEND_TINT} />}
      </div>
    </div>
  );
}

/** How long a press may last and still be a tap on a day — Android's own long-press timeout. */
const HOLD_MS = 400;

/** The shortest a bar may be drawn while still reading as an amount rather than as nothing. */
const BAR_FLOOR = 0.03;

/**
 * Up to six windows side by side on one scale — scaling each to itself would call a two-million
 * month and a two-hundred-million month equal. The newest lands on the left, beside «ماه بعد».
 * Each column is a control: tapping reads that month alone, with the span dropping to «۱ ماه»
 * visibly (a week stays a week).
 */
function MonthBars({ cash, onWindow, usd }: { cash: CashFlowReport; onWindow: OnWindow; usd: boolean }) {
  const weekly = cash.range.week != null;
  // In Toman both sides climb with inflation; in dollars the chart says whether she is earning, or
  // spending, any more (Report.kt MonthBars). Each column at its own window's recorded rate, the one
  // she is standing in at today's; absent, never zero, where no rate is on file.
  const rates = cash.series.map((r) => (usd ? usdFor(r.range, cash.today) : null));
  const shown = (i: number, rial: number): number | null => (!usd ? tomanOf(rial) : rates[i] != null ? tomanOf(rial) / rates[i]! : null);
  const top = Math.max(...cash.series.map((r, i) => Math.max(shown(i, r.incomeRial) ?? 0, shown(i, r.spentRial) ?? 0))) || 1;
  // A year of months thins the bars to keep twelve on a narrow phone, and names give way to numerals.
  const crowded = cash.series.length > 8;
  const barWidth = crowded ? 7 : 12;
  // Only worth marking where there is something outside the window to tell it apart from.
  const markWindow = !weekly && cash.series.length > cash.range.count;
  // What each column came to — the one thing two bars cannot say is how far apart they are — on one
  // magnitude named once under the key (Report.kt MonthBars). None for an empty column, which the
  // ledger may not have watched, nor for one with no dollar rate on file.
  const [nets, netWord] = faScaledSigned(cash.series.map((r, i) =>
    r.incomeRial === 0 && r.spentRial === 0 ? null
      : !usd ? shownOf(tomanOf(r.netRial))
        : rates[i] != null ? tomanOf(r.netRial) / rates[i]! : null), crowded ? 0 : 1);
  const zero = faNumber(0);
  const unit = usd ? 'دلار' : moneyUnit();
  const unfinished = cash.series.some((r) => r.range.contains(cash.today));
  return (
    <div>
      <div class="rp-row-head">
        {/* Not «شش ماه اخیر»: near the ledger's start the window holds fewer. */}
        <h2 class="rp-heading grow">{weekly ? 'هفته به هفته' : 'ماه به ماه'}</h2>
      </div>
      <div class="rp-keys">
        <BarKey label="درآمد" tone={INCOME_TINT} />
        <BarKey label="خرج" tone={SPEND_TINT} />
      </div>
      {/* The card above calls the same figure «مانده» or «کسری», so the chart does too. */}
      {nets.some((n) => n != null) && (
        <p class="rp-note rp-net-key">{`عدد بالای هر ${weekly ? 'هفته' : 'ماه'}: مانده یا کسری‌اش، به ${[netWord, unit].filter(Boolean).join(' ')}`}</p>
      )}
      <div class="rp-bars" role="tablist">
        {cash.series.map((report, i) => {
          // Read alone is a selection; counted into a longer window is not. A week is compared
          // by its own start day, since several weeks share a month.
          const only = weekly ? report.range.startDay === cash.range.startDay
            : cash.range.count === 1 && report.month.equals(cash.selected);
          const inWindow = cash.range.containsMonth(report.month);
          const name = weekly ? report.range.fa : report.month.fa;
          const rate = rates[i];
          // The column still being written: a salary landing on the 28th makes its net a کسری for
          // most of the month, so it says «تا امروز» and its figure takes no colour calling it either.
          const now = report.range.contains(cash.today);
          const net = nets[i];
          const gap = report.netRial >= 0 ? 'مانده' : 'کسری';
          const label = (!usd
            ? `${name}: درآمد ${faCompact(tomanOf(report.incomeRial))} ${moneyUnit()}، خرج ${faCompact(tomanOf(report.spentRial))} ${moneyUnit()}، ${gap} ${faCompact(tomanOf(Math.abs(report.netRial)))} ${moneyUnit()}`
            : rate != null
              ? `${name}: درآمد ${faRate(tomanOf(report.incomeRial) / rate)} دلار، خرج ${faRate(tomanOf(report.spentRial) / rate)} دلار، ${gap} ${faRate(tomanOf(Math.abs(report.netRial)) / rate)} دلار`
              : `${name}: نرخ دلارش ثبت نشده`) +
            (now ? '، تا امروز' : '') +
            (inWindow && markWindow ? '، در بازهٔ انتخاب‌شده' : '');
          // Green and red only confirm the sign beside the digits; «۰» and the unfinished column take neither.
          const netTone = net == null || net === zero || now ? SPEND_TINT : report.netRial > 0 ? INCOME_TINT : 'var(--error)';
          return (
            <button type="button" role="tab" aria-selected={only} aria-label={label}
              class={`rp-bar-col${only || (inWindow && markWindow) ? ' marked' : ''}${only ? ' only' : ''}`}
              onClick={() => onWindow(report.range.startDay, weekly ? ReportSpan.WEEK : ReportSpan.MONTH)}>
              {/* On every column, empty or not, so the figures share a baseline and read as a row. */}
              <span class="figure rp-bar-net" style={{ color: netTone }}>{net ?? ''}</span>
              <span class="rp-bar-box">
                <Bar value={shown(i, report.incomeRial)} top={top} tone={INCOME_TINT} width={barWidth} />
                <Bar value={shown(i, report.spentRial)} top={top} tone={SPEND_TINT} width={barWidth} />
              </span>
              {/* The month's name, stepped down rather than cut; twelve bars leave no room for one, so
                  a year falls back to numerals. A week is named by the day its شنبه falls on. */}
              <span class={`figure rp-bar-label${weekly || crowded ? '' : ' name'}`}>
                {weekly ? faNumber(jalaliOf(report.range.startDay).day)
                  : crowded ? faNumber(report.month.month) : MONTHS[report.month.month - 1]}
              </span>
              {/* On every column once one is unfinished, so the marked grounds end on one line. */}
              {unfinished && <span class="rp-bar-now">{now ? 'تا امروز' : ''}</span>}
            </button>
          );
        })}
      </div>
      {usd && rates.some((r) => r == null) && (
        <p class="rp-note rp-s">{`${weekly ? 'هفته‌هایی' : 'ماه‌هایی'} که نرخ دلارشون ثبت نشده، ستون ندارن.`}</p>
      )}
    </div>
  );
}

/** One bar against the chart's ceiling. Nothing at all is what nothing looks like. */
function Bar({ value, top, tone, width }: { value: number | null; top: number; tone: string; width: number }) {
  const some = value != null && value > 0;
  const height = some ? Math.min(Math.max(Math.fround(value) / top, BAR_FLOOR), 1) : 0;
  return <span class="rp-bar" style={{ width: `${width}px`, height: `${height * 100}%`, background: some ? tone : 'transparent' }} />;
}

function BarKey({ label, tone }: { label: string; tone: string }) {
  return <span class="rp-key"><span style={{ background: tone }} />{label}</span>;
}

type Lens = 'EXPENSE' | 'INCOME';
const LENSES: Lens[] = ['EXPENSE', 'INCOME'];
const LENS_FA: Record<Lens, string> = { EXPENSE: 'خرج', INCOME: 'درآمد' };

/**
 * What the drill-down sheet is asked to open: one category, one held-apart category, one member —
 * or a whole side of the card, or one day of it.
 */
interface ReportCategoryProps {
  name: string;
  income: boolean;
  range: ReportRange;
  /** The side's figure the share is of; zero for a held-apart category, which is inside no total. */
  sideRial: number;
  member?: MemberShare;
  countPassThrough?: boolean;
  excluded?: ReadonlySet<string>;
  /** Split a category's figure by whose rows it is — a household's window only. */
  household?: boolean;
  /** A row under «بیرون از جمع»: the rows the report holds apart, and only those. */
  aside?: boolean;
  /** The card's «درآمد» or «خرج» itself (sideWindow), and the one day of it when [day] is set. */
  whole?: boolean;
  day?: number | null;
}
const openCategory = (props: ReportCategoryProps): void => openSheet('reportCategory', props as unknown as Record<string, unknown>);

/**
 * Where each side of the window came from — both sides, and not truncated: this is the screen she
 * came to for the detail. Money the report is deliberately not counting is listed under the
 * counted rows rather than hidden.
 */
function CategoryDetail({ period, excluded, rate, household }: {
  period: PeriodReport;
  /** What the report leaves out, so a row opens the rows its own figure counted. */
  excluded: ReadonlySet<string>;
  rate: number | null; household: boolean;
}) {
  // خرج unless there is nothing on that side, counted or held apart.
  const [side, setSide] = useState<Lens>(() =>
    period.spentRial <= 0 && !period.excludedSpending.length && (period.incomeRial > 0 || period.excludedIncome.length > 0)
      ? 'INCOME' : 'EXPENSE');
  const income = side === 'INCOME';
  const list = income ? period.incomeByCategory : period.spendingByCategory;
  const total = income ? period.incomeRial : period.spentRial;
  const heldOut = income ? period.excludedIncome : period.excludedSpending;
  // The window written out, never «این ماه»: a fact about named months.
  const named = period.range.fa;
  const gate = { countPassThrough: period.countedPassThrough, excluded };
  return (
    <div>
      <div class="rp-row-head">
        <h2 class="rp-heading grow">دسته‌ها</h2>
        <ChipChoice options={LENSES} selected={side} label={(l) => LENS_FA[l]} onSelect={setSide} />
      </div>
      {!list.length || total <= 0
        ? <p class="rp-none muted">{income ? `در ${named} درآمدی ثبت نشده.` : `در ${named} خرجی ثبت نشده.`}</p>
        : list.map(([name, rial]) => (
          <ShareRow key={name} name={name} rial={rial} total={total} tint={income ? INCOME_TINT : undefined} rate={rate}
            lead={<CategoryDisc name={name} size={32} icon={17} stroke={1.5} />}
            onOpen={() => openCategory({ name, income, range: period.range, sideRial: total, household, ...gate })} />
        ))}
      {heldOut.length > 0 && (
        <>
          <h3 class="rp-aside-head">بیرون از جمع</h3>
          {heldOut.map(([name, rial]) => (
            <AsideCategoryRow key={name} name={name} rial={rial} rate={rate}
              // sideRial zero: this category is inside no total, so its sheet claims no share.
              onOpen={() => openCategory({ name, income, range: period.range, sideRial: 0, household, aside: true, ...gate })} />
          ))}
        </>
      )}
    </div>
  );
}

/** Keep the name and the percentage legible when the full amount takes a line of its own. */
function ShareDetails({ name, rial, rate, usd, muted }: {
  name: string; rial: number; rate: number | null; usd?: number | null; muted?: boolean;
}) {
  const label = <span class={`rp-share-name${muted ? ' muted' : ''}`}>{name}</span>;
  const amount = bidi(figureOf(rial, rate));
  if (pref('fullAmounts')) {
    return (
      <span class="grow">
        {label}
        <Fit text={amount} min={amountMin(14)} max={14} class="figure rp-share-amount" />
        {usd != null && <Fit text={faUsd(usd)} min={8} max={11} class="figure muted" />}
      </span>
    );
  }
  return (
    <>
      {label}
      <span class="figure rp-share-amount">
        {amount}
        {usd != null && <span class="rp-share-usd muted">{faUsd(usd)}</span>}
      </span>
    </>
  );
}

/**
 * One row the report is not counting: [ShareRow] with the share and the bar taken off, dim on
 * purpose — the amount is stated, not weighed. The share's well is kept empty so both lists'
 * amounts sit on one column.
 */
function AsideCategoryRow({ name, rial, rate, onOpen }: { name: string; rial: number; rate: number | null; onOpen: () => void }) {
  return (
    <button type="button" class="rp-btn rp-share" onClick={onOpen}
      aria-label={`${name}: ${spokenOf(rial, rate)}، در جمع حساب نشده`}>
      <span class="rp-share-row">
        <CategoryDisc name={name} size={32} icon={17} stroke={1.5} fill={10} ink={70} />
        <ShareDetails name={name} rial={rial} rate={rate} muted />
        <span class="rp-share-pct" />
        <span class="muted"><Chevron size={18} /></span>
      </span>
    </button>
  );
}

/**
 * The window split by who each row belongs to — «دسته‌ها» grouped the other way, in the same
 * two-lens construction: «خرج» by who paid, «درآمد» by who it reached.
 */
function MemberDetail({ members, period, excluded, rate }: {
  members: MemberShare[]; period: PeriodReport; excluded: ReadonlySet<string>; rate: number | null;
}) {
  const [side, setSide] = useState<Lens>(() =>
    members.every((m) => m.spentRial <= 0) && members.some((m) => m.incomeRial > 0) ? 'INCOME' : 'EXPENSE');
  const income = side === 'INCOME';
  const list = members
    .map((m): [MemberShare, number] => [m, income ? m.incomeRial : m.spentRial])
    .filter(([, rial]) => rial > 0)
    .sort((a, b) => b[1] - a[1]);
  const total = list.reduce((s, [, rial]) => s + rial, 0);
  // Shares that say ۱۰۰ between them, as a category's «نفر به نفر» does (wholePercents).
  const percents = wholePercents(list.map(([, rial]) => rial));
  const named = period.range.fa;
  return (
    <div>
      <div class="rp-row-head">
        <h2 class="rp-heading grow">اعضا</h2>
        <ChipChoice options={LENSES} selected={side} label={(l) => LENS_FA[l]} onSelect={setSide} />
      </div>
      {!list.length || total <= 0
        ? <p class="rp-none muted">{income ? `در ${named} درآمدی از اعضا ثبت نشده.` : `در ${named} خرجی از اعضا ثبت نشده.`}</p>
        : list.map(([member, rial], i) => (
          <ShareRow key={member.id} name={member.name} rial={rial} total={total} pct={percents[i]} tint={income ? INCOME_TINT : undefined} rate={rate}
            lead={<MemberFace name={member.name} avatar={member.avatar} size={32} />}
            // Her rows on the side she is reading, in the sheet the category rows open.
            onOpen={() => openCategory({
              name: member.name, income, range: period.range, sideRial: total, member,
              countPassThrough: period.countedPassThrough, excluded,
            })} />
        ))}
    </div>
  );
}

/**
 * One category (or member) as an amount and a share of its own side. The share is the figure
 * that survives inflation. The amount comes before the fixed-width share box, so the shares line
 * up on the box and the amounts on where it begins.
 */
function ShareRow({ name, rial, total, tint, lead, onOpen, rate = null, pct, aside = null }: {
  name: string; rial: number; total: number; tint?: string; lead: ComponentChildren; onOpen?: () => void;
  /** The dollar the report reads at, or null — خانه's card always reads Toman. */
  rate?: number | null;
  /** The share as stated, where a split has to add up to 100 (wholePercents). */
  pct?: number;
  /** A dollar rate to set the amount's dollars under it at (UsdAside). */
  aside?: number | null;
}) {
  const share = shareOf(rial, total);
  const percent = faShare(rial / total, pct);
  const usd = usdOf(tomanOf(rial), aside);
  const body = (
    <>
      <span class="rp-share-row">
        {lead}
        <ShareDetails name={name} rial={rial} rate={rate} usd={usd} />
        <span class="figure rp-share-pct">{percent}</span>
        {onOpen && <span class="muted"><Chevron size={18} /></span>}
      </span>
      <span class="rp-track"><span style={{ width: `${share * 100}%`, background: tint ?? 'var(--primary)' }} /></span>
    </>
  );
  const label = `${name}: ${spokenOf(rial, rate)}${usd != null ? `، ${faRate(usd)} دلار` : ''}، ${spokenFa(percent)}`;
  return onOpen
    ? <button type="button" class="rp-btn rp-share" aria-label={label} onClick={onOpen}>{body}</button>
    : <div class="rp-share" role="group" aria-label={label}>{body}</div>;
}

/** The calendar's own one-letter days, شنبه first. */
const WEEKDAY_MARKS = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];
const blockFa = (block: number): string => `${faNumber(block * 3)} تا ${faNumber(block * 3 + 3)}`;

/**
 * When she buys, as a week of three-hour blocks (Report.kt RhythmDetail): the darker, the more
 * often. The sentence is the grid's one finding — a weekday that clearly stands out, or else the hours.
 */
function RhythmDetail({ rhythm, windowFa, mine }: { rhythm: SpendRhythm; windowFa: string; mine: boolean }) {
  const dayStands = rhythm.dayRatio >= 1.3;
  const finding = dayStands
    ? `${WEEKDAYS[rhythm.busiestDay]}‌ها ${faDecimal(rhythm.dayRatio, 1)} برابر روزهای دیگه خرید می‌کنی.`
    : `بیشتر بین ساعت ${blockFa(rhythm.busiestBlock)} خرید می‌کنی.`;
  // «خودت» only where the report around it is a household's.
  const source = mine ? `از خریدهای خودت در ${windowFa}` : `از خریدهای ${windowFa}`;
  const top = Math.max(...rhythm.grid.flat()) || 1;
  return (
    <section aria-label={`ریتم خرج: ${finding}${dayStands ? ` شلوغ‌ترین ساعت‌ها ${blockFa(rhythm.busiestBlock)}.` : ''} ${source}.`}>
      <h2 class="rp-heading">ریتم خرج</h2>
      <p class="rp-rhythm-finding">{finding}</p>
      {dayStands && <p class="rp-rhythm-hours">{`شلوغ‌ترین ساعت‌ها: ${blockFa(rhythm.busiestBlock)}`}</p>}
      <div class="rp-rhythm-grid" aria-hidden="true">
        {rhythm.grid.map((blocks, day) => (
          <div key={day} class="rp-rhythm-row">
            <span class={`rp-rhythm-day${dayStands && day === rhythm.busiestDay ? ' busiest' : ''}`}>{WEEKDAY_MARKS[day]}</span>
            {/* The hours run left to right, like time on every chart in the app. */}
            <span class="rp-rhythm-cells">
              {blocks.map((v, b) => (
                <span key={b} style={{ background: v <= 0 ? 'var(--surface-variant)' : `color-mix(in srgb, var(--primary) ${Math.round((0.15 + 0.85 * v / top) * 100)}%, transparent)` }} />
              ))}
            </span>
          </div>
        ))}
        <div class="rp-rhythm-row">
          <span class="rp-rhythm-day" />
          <span class="rp-rhythm-clock">{[0, 6, 12, 18].map((h) => <span key={h}>{faNumber(h)}</span>)}</span>
        </div>
      </div>
      <p class="rp-rhythm-source">{source}</p>
    </section>
  );
}

/** One spending category the way دسته‌ها draws it, for خانه's month card (Home.kt MonthFlow). */
export function CategoryShareRow({ name, rial, total }: { name: string; rial: number; total: number }) {
  return <ShareRow name={name} rial={rial} total={total} lead={<CategoryDisc name={name} size={32} icon={17} stroke={1.5} />} />;
}

/**
 * «به نظر خودت» — her «ارزش داشت؟» answers, summed over this window. Zero rows are skipped: a
 * Persian zero at this size is a floating dot, not a figure.
 */
function WorthItDetail({ summary, range, rate }: { summary: WorthItSummary; range: ReportRange; rate: number | null }) {
  return (
    <div>
      <h2 class="rp-heading">به نظر خودت</h2>
      <p class="rp-note rp-xs">{`جمع جواب‌هایی که به «ارزش داشت؟» دادی، در ${range.fa}.`}</p>
      <div class="rp-worth">
        {summary.worth > 0 && <WorthItLine label="ارزش داشت" rial={summary.worth} tone="var(--tertiary)" rate={rate} />}
        {summary.needed > 0 && <WorthItLine label="لازم بود" rial={summary.needed} tone="var(--on-surface-variant)" rate={rate} />}
        {/* The caution amber: her own «نه» is the one figure that asks to be acted on. */}
        {summary.regretted > 0 && <WorthItLine label="ارزش نداشت" rial={summary.regretted} tone="var(--secondary)" rate={rate} />}
      </div>
      {summary.regretted > 0 && (
        <p class="rp-note rp-s">«ارزش نداشت» تنها رقمیه که می‌شه روش کاری کرد — خرجیه که خودت گفتی می‌شد نباشه.</p>
      )}
    </div>
  );
}

function WorthItLine({ label, rial, tone, rate }: { label: string; rial: number; tone: string; rate: number | null }) {
  return (
    <div class="rp-worth-line">
      <span class="grow">{label}</span>
      <span class="figure rp-w700" style={{ color: tone }}>{bidi(amountOf(rial, rate))}</span>
    </div>
  );
}

/**
 * What this report is deliberately not counting (Report.kt ReportExclusions) — and, as a door, where
 * that is chosen. The choosing lives in تنظیمات: the set governs خانه's month, the runway and the
 * rhythm too, and the household shares it. The note is the honesty half and stays; with nothing
 * excluded there is nothing to confess and no line. Its clauses ride only where they apply.
 */
function ReportExclusions({ excluded, capsTotal, householdShared }: { excluded: string[]; capsTotal: boolean; householdShared: boolean }) {
  const view = useLedger();
  const names = view.categories.filter((c) => excluded.includes(c.id)).map((c) => c.nameFa);
  if (!names.length) return null;
  return (
    <button type="button" class="rp-exclusion-door"
      onClick={() => { openPage('settings'); openSheet('exclude'); }}>
      <span class="rp-note grow">
        {`دسته‌های ${names.join('، ')} توی جمع‌های این گزارش حساب نشدن؛ ` +
          'خرج و درآمدی که داشتن رو جدا، ته فهرست دسته‌ها، می‌بینی.' +
          (capsTotal ? ' و زیر سقف کل خرجت هم نمی‌رن.' : '') +
          (householdShared ? ' این انتخاب بین اعضای خانواده مشترکه.' : '') +
          ' از تنظیمات عوضش کن.'}
      </span>
      <Chevron size={18} />
    </button>
  );
}

// ─────────────────────────── the sheets ───────────────────────────

/**
 * One category or member, opened up: the figure, its share of its side, six months of it, and
 * the transactions it is made of — each a door to its own page, because a share bar is as
 * accountable to «چرا این را می‌بینم؟» as any other number here.
 */
function ReportCategorySheet({
  name, income, range, sideRial, member, countPassThrough = false, excluded, household = false, aside: heldApart = false, whole = false, day = null,
}: ReportCategoryProps) {
  const view = useLedger();
  const today = useTehranDay();
  const win: CategoryWindow = member
    ? memberWindow(view.entries, member, income, range, sideRial, countPassThrough, excluded)
    : whole ? sideWindow(view.entries, income, range, { countPassThrough, excluded, day })
      : reportCategoryWindow(view.entries, name, income, range, sideRial, { countPassThrough, excluded, aside: heldApart });
  // A person's name through categoryHue would borrow a colour that means «خوراک» elsewhere, so a
  // member's sheet wears the colour their bar already wore.
  const tone = win.face == null ? hue(win.name) : income ? INCOME_TINT : 'var(--primary)';
  // The report's own reading of this window — the same rule, so the sheet and the row agree.
  const rate = usdFor(range);
  // Its dollars beside its Toman, as the month card sets them; in dollars the figures already are.
  const aside = rate == null ? windowRate(range) : null;
  // Not on a member's sheet, which is already asking «کجا؟» by category — nor on a whole side's,
  // whose notes belong to forty different categories.
  const byNote = win.face == null && !win.whole ? noteTotals(win.rows) : [];
  // Nor on a member's, which is one person's by construction.
  const byOwner = household && win.face == null ? memberParts(win.rows) : [];
  // The ledger's own grouping: a day, then that day's rows, newest first.
  const byDay = new Map<number, LedgerEntry[]>();
  for (const e of win.rows) {
    const list = byDay.get(e.txn.day);
    if (list) list.push(e); else byDay.set(e.txn.day, [e]);
  }
  return (
    <Sheet label={win.whole ? `${win.name} ${windowWhenFa(win)}` : win.name}>
      <div class="rp-sheet-head">
        {win.face != null ? <MemberFace name={win.name} avatar={win.face} />
          : !win.whole && <CategoryDisc name={win.name} size={44} icon={24} fill={18} color={tone} />}
        <div class="grow">
          <h2 class="rp-sheet-name">{win.name}</h2>
          <p class="muted rp-sheet-range">{windowWhenFa(win)}</p>
        </div>
      </div>
      {win.rows.length === 0
        // Words where there is nothing to add up: a zero at this size is a floating dot, and
        // «nothing came in» is the answer she opened the sheet for.
        ? <p class="rp-sheet-empty muted">{windowEmptyFa(win)}</p>
        : (
          <>
            <div class="rp-fitbox rp-l">
              <Fit text={bidi(amountOf(win.totalRial, rate))} min={amountMin(22)} max={34} class="figure rp-w900"
                color={income ? INCOME_TINT : 'var(--on-surface)'} />
            </div>
            <UsdAside rial={win.totalRial} rate={aside} />
          </>
        )}
      {win.share != null && (
        <p class="muted rp-sheet-share"><Said text={`${faShare(win.share)} از ${income ? 'درآمد' : 'خرج'} این بازه`} /></p>
      )}
      {/* A member's money regrouped by where it went — the question their sheet is opened for. */}
      {win.breakdown.length > 0 && (
        <>
          <SheetLabel>دسته به دسته</SheetLabel>
          {win.breakdown.map(([cat, rial]) => (
            <ShareRow key={cat} name={cat} rial={rial} total={Math.max(win.totalRial, 1)} tint={income ? INCOME_TINT : undefined} rate={rate}
              lead={<CategoryDisc name={cat} size={32} icon={17} stroke={1.5} />} />
          ))}
        </>
      )}
      {/* Whose this category is: each member's part of the figure above, as shares that say ۱۰۰
          between them. One member alone still says so — «۱۰۰٪» is an answer here. */}
      {byOwner.length > 0 && (
        <>
          <SheetLabel>نفر به نفر</SheetLabel>
          {byOwner.map((part) => (
            <ShareRow key={part.id} name={part.name} rial={part.rial} total={Math.max(win.totalRial, 1)} pct={part.percent} aside={aside}
              tint={income ? INCOME_TINT : undefined} rate={rate} lead={<MemberFace name={part.name} avatar={part.avatar} size={32} />} />
          ))}
        </>
      )}
      {/* A category's own rows regrouped by her notes — what «شیر» cost this month. A note has no
          mark, and categoryHue would paint it some category's colour. */}
      {byNote.length > 0 && (
        <>
          <SheetLabel>یادداشت به یادداشت</SheetLabel>
          {byNote.map((line) => (
            <ShareRow key={line.note} name={noteTotalFa(line)} rial={line.rial} total={Math.max(win.totalRial, 1)}
              tint={income ? INCOME_TINT : undefined} rate={rate} lead={null} />
          ))}
        </>
      )}
      {win.trend.some(([, rial]) => rial > 0) && (
        <>
          <SheetLabel>ماه به ماه</SheetLabel>
          <CategoryTrend trend={win.trend} tone={tone} usd={rate != null} />
        </>
      )}
      {/* A whole side's sheet is nothing but its rows, so they need no label of their own. */}
      {win.rows.length > 0 && !win.whole && <SheetLabel>تراکنش‌های این بازه</SheetLabel>}
      {[...byDay].map(([at, dayRows]) => (
        <section key={at}>
          {/* دفتر's own day heading, with the day's figure summed over the rows under it — a row
              says its hour nowhere, so without it a quarter's list has no dates. One day's sheet
              already names its day under the title. */}
          {win.day == null ? <DayHeading day={at} today={today} rows={dayRows} /> : <div class="rp-l" />}
          <div class="band">
            {/* A category's rows are all the one category, so its disc would be noise; a member's
                and a whole side's are not, and the disc is what says where each one went. On a
                category's, the line under the title says her note instead of the category again,
                so each line of «یادداشت به یادداشت» can be found among them. */}
            {dayRows.map((e) => (
              // Tapping goes where it always goes; closing the page lands back on this report.
              // Ref and category: a member's window can hold two parts of one split row.
              <TimelineRow key={`${e.txn.ref}:${e.categoryId}`} entry={e} showIcon={win.face != null || win.whole}
                line={win.face == null && !win.whole && e.note.trim() ? e.note.trim() : undefined} onClick={() => openFromSheet(e.txn.ref)} />
            ))}
          </div>
        </section>
      ))}
    </Sheet>
  );
}

/** Kotlin's `close { onDismiss(); onOpenEntry(e) }`: nav's openPage replaces the sheet with the page in one move. */
function openFromSheet(ref: string): void {
  openTxn(ref);
}

/**
 * Six months of one category on one scale, in its own hue. Only the two end months are named:
 * six Persian month names across a sheet is a caption war, and the ends are the axis.
 */
function CategoryTrend({ trend, tone, usd }: { trend: CategoryWindowTrend; tone: string; usd: boolean }) {
  // Each month at its own dollar in dollars, as the month bars are; none on file draws as nothing.
  const values = trend.map(([month, rial]) => {
    if (!usd) return rial;
    const rate = usdFor(new ReportRange(month, month));
    return rate != null ? rial / rate : 0;
  });
  const top = Math.max(...values) || 1;
  return (
    <div class="rp-trend" aria-hidden="true">
      {trend.map(([month], i) => (
        <div>
          <span style={{ height: `${Math.max(4, (80 * Math.fround(values[i])) / top)}px`, background: values[i] > 0 ? tone : 'var(--surface-variant)' }} />
          <p>{i === 0 || i === trend.length - 1 ? MONTHS[month.month - 1] : ' '}</p>
        </div>
      ))}
    </div>
  );
}
type CategoryWindowTrend = CategoryWindow['trend'];

/**
 * Which categories the report leaves out, chosen live: every tap recomputes the figures behind
 * the scrim, so the sheet needs no apply button. Every category is offered, قرض و همسر included —
 * they arrive pre-excluded on a fresh install, so the honest default survives with one mechanism.
 */
function ExcludeSheet() {
  const view = useLedger();
  const family = useFamily();
  const excluded = pref('reportExcluded');
  const offered = view.categories.filter((c) => !c.archived && c.kind !== 'transfer' && c.id !== CAT_UNCATEGORISED);
  return (
    <Sheet label="کدوم‌ها حساب نشن؟">
      <SheetTitle>کدوم‌ها حساب نشن؟</SheetTitle>
      <p class="rp-note rp-s">
        {'هر دسته‌ای که بزنی از جمع‌های دخل و خرج کنار گذاشته می‌شه — عددش جدا دیده ' +
          'می‌شه و توی دفتر سر جاش می‌مونه.' +
          (family.paired ? ' این انتخاب برای همهٔ خانواده‌ست و روی گوشی بقیه هم اعمال می‌شه.' : '')}
      </p>
      <div class="rp-flow rp-l">
        {offered.map((c) => {
          const chosen = excluded.includes(c.id);
          return (
            <FilterCategoryChip key={c.id} name={c.nameFa} chosen={chosen}
              onToggle={() => setReportExcluded(chosen ? excluded.filter((id) => id !== c.id) : [...excluded, c.id])} />
          );
        })}
      </div>
      <div class="sheet-actions">
        <PillButton label="بستن" voice="primary" block onClick={closeSheet} />
        {excluded.length > 0 && <PillButton label="هیچ‌کدوم حذف نشه" block onClick={() => { setReportExcluded([]); closeSheet(); }} />}
      </div>
    </Sheet>
  );
}

registerTab('REPORT', { Component: ReportScreen });
registerSheet('reportCategory', ReportCategorySheet);
registerSheet('exclude', ExcludeSheet);
