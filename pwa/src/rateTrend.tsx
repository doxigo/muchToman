/**
 * A holding's own rate on its sheet — RateTrend.kt: 30 days, and a year once a year is on file,
 * drawn by the report's own HistoryChart. Its own component so the sheet gains it in one line.
 *
 * `series` is data.ts rateSeries: recorded days closed with today's live rate. The 30 days settle
 * for what is there; with under two points the chart is a sentence saying the points are coming.
 */
import { useState } from 'preact/hooks';
import { rateMoveFa, rateSpokenFa, rateWindow } from './data';
import { DAY_MS } from './jalali';
import { HistoryChart } from './report';
import { PillToggle, SheetLabel } from './ui';

export function RateTrend({ assetFa, series }: { assetFa: string; series: Record<string, number> }) {
  const [yearly, setYearly] = useState(false);
  const today = Math.trunc(Date.now() / DAY_MS);
  const month = rateWindow(series, today, 30, true);
  const year = rateWindow(series, today, 365);
  const shown = (yearly ? year : null) ?? month;
  if (!shown) {
    return (
      <>
        <SheetLabel>روند نرخ</SheetLabel>
        <p class="note">نرخش از این به بعد هر روز ثبت می‌شه و نمودارش کم‌کم اینجا کامل می‌شه.</p>
      </>
    );
  }
  const move = rateMoveFa(shown, shown === year ? 'یک سال' : '۳۰ روز');
  // Words carry the move; the line's colour only confirms it, in the report's own roles.
  const tone = shown.change.delta > 0 ? 'var(--tertiary)' : shown.change.delta < 0 ? 'var(--error)' : 'var(--on-surface-variant)';
  return (
    <>
      <SheetLabel>روند نرخ</SheetLabel>
      {/* The toggle sits on the sentence it re-reads, as PillToggles do. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s)', paddingInlineStart: 'var(--xs)' }}>
        <span style={{ flex: 1, fontSize: 'calc(15px * var(--text))', fontWeight: 700 }}>{move}</span>
        {year && month && (
          <PillToggle options={[false, true]} selected={shown === year} label={(y) => (y ? 'یک سال' : '۳۰ روز')} onSelect={setYearly} />
        )}
      </div>
      <div class="rp-chart-card" role="img" aria-label={rateSpokenFa(assetFa, shown, move)}>
        <HistoryChart points={shown.points} tone={tone} height={120} fill="rate-trend-fill" />
      </div>
    </>
  );
}
