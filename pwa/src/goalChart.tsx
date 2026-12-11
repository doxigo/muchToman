/**
 * A savings goal's line, in the bar's place once there is more than one day to draw (GoalChart.kt):
 * what she had kept by each day (GoalProgress.kept) from the day it counts from, in HistoryChart's
 * make — the line over its fading wash, time left to right, today ringed. The target is a hairline
 * across the top and nothing-kept one across the floor, so the line's height between them is the share
 * the bar gave. Ahead of today, while the deadline is to come and the target unmet, a dashed line runs
 * from where she stands to the target on the deadline; a deadline already behind her is a hairline
 * down the chart where it fell. No words of its own: the card's figure, window and sentence say it.
 */
import type { GoalProgress } from './goals';
import './goalChart.css';

const W = 1000;
const H = 96;
/** Room for the ring over the target line and under the floor. */
const PAD_Y = 11;

export function GoalChart({ progress, kept, tone }: { progress: GoalProgress; kept: number[]; tone: string }) {
  const goal = progress.goal;
  const start = goal.startsOn;
  const today = start + kept.length - 1;
  const end = Math.max(goal.endsOn ?? today, today);
  const target = goal.unitId ? goal.unitAmount ?? 0 : goal.targetRial;
  const top = Math.max(target, ...kept) || 1;
  const span = Math.max(end - start, 1);
  const px = (day: number) => ((day - start) / span) * W;
  const py = (v: number) => H - PAD_Y - (v / top) * (H - 2 * PAD_Y);
  const floor = py(0);
  const roof = py(target);
  const nowX = px(today);
  const nowY = py(kept[kept.length - 1]);
  const line = kept.map((v, i) => `${i ? 'L' : 'M'}${px(start + i).toFixed(2)} ${py(v).toFixed(2)}`).join(' ');
  const fill = `goal-fill-${goal.id}`;
  const pen = { 'vector-effect': 'non-scaling-stroke' } as const;
  return (
    // A span: the card it sits in is a button, which holds phrasing content only.
    <span class="goal-chart" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H}>
        <defs>
          <linearGradient id={fill} gradientUnits="userSpaceOnUse" x1="0" y1={roof} x2="0" y2={floor}>
            <stop offset="0" style={{ stopColor: tone, stopOpacity: 0.24 }} />
            <stop offset="1" style={{ stopColor: tone, stopOpacity: 0 }} />
          </linearGradient>
        </defs>
        <line x1="0" y1={floor} x2={W} y2={floor} class="goal-chart-rule" stroke-opacity={0.25} {...pen} />
        <line x1="0" y1={roof} x2={W} y2={roof} class="goal-chart-rule" stroke-opacity={0.45} {...pen} />
        {goal.endsOn != null && goal.endsOn < today && (
          <line x1={px(goal.endsOn)} y1={roof} x2={px(goal.endsOn)} y2={floor} class="goal-chart-rule" stroke-opacity={0.45} {...pen} />
        )}
        {goal.endsOn != null && goal.endsOn > today && !progress.done && (
          <line x1={nowX} y1={nowY} x2={px(goal.endsOn)} y2={roof} class="goal-chart-ahead" stroke-dasharray="6 5" {...pen} />
        )}
        <path d={`${line} L${nowX.toFixed(2)} ${floor} L0 ${floor} Z`} fill={`url(#${fill})`} />
        <path d={line} fill="none" style={{ stroke: tone }} stroke-width={3} stroke-linecap="round" stroke-linejoin="round" {...pen} />
      </svg>
      <span class="goal-chart-now" style={{ left: `${(nowX / W) * 100}%`, top: `${nowY}px`, '--tone': tone }} />
    </span>
  );
}
