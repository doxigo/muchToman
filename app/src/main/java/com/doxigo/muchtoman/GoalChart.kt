package com.doxigo.muchtoman

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp

/**
 * A savings goal's line, in the bar's place once there is more than one day to draw: what she had
 * kept by each day ([GoalProgress.kept]) from the day it counts from, in [HistoryChart]'s make — the
 * line over its fading wash, time left to right, today ringed. The target is a hairline across the
 * top and nothing-kept one across the floor, so the line's height between them is the share the bar
 * gave.
 *
 * Ahead of today, while the deadline is still to come and the target is not met, a dashed line runs
 * from where she stands to the target on the deadline: the rest of the way, which the card's sentence
 * prices per month. A deadline already behind her is a hairline down the chart where it fell, and the
 * line runs on to today, as the figure does. With no deadline the chart is the days so far.
 *
 * No words of its own: the card's figure, window and sentence say all of it, and are what is read out.
 */
@Composable
internal fun GoalChart(progress: GoalProgress, kept: List<Double>, tone: Color, modifier: Modifier = Modifier) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    // The band's own ground, for the hole in the ring.
    val ground = MaterialTheme.colorScheme.surfaceVariant
    val goal = progress.goal
    val start = goal.startsOn
    val today = start + kept.lastIndex
    val end = maxOf(goal.endsOn ?: today, today)
    val target = if (goal.inUnit) goal.unitAmount else goal.targetRial.toDouble()
    val top = maxOf(target, kept.max()).takeIf { it > 0.0 } ?: 1.0
    Canvas(modifier.fillMaxWidth().height(96.dp)) {
        // Room for the ring over the target line and under the floor.
        val padY = 11.dp.toPx()
        val span = (end - start).coerceAtLeast(1L).toFloat()
        fun px(day: Long) = (day - start) / span * size.width
        fun py(v: Double) = size.height - padY - (v / top).toFloat() * (size.height - 2 * padY)
        val hairline = 1.dp.toPx()
        val floor = py(0.0)
        val roof = py(target)
        drawLine(quiet.copy(alpha = 0.25f), Offset(0f, floor), Offset(size.width, floor), hairline)
        drawLine(quiet.copy(alpha = 0.45f), Offset(0f, roof), Offset(size.width, roof), hairline)
        goal.endsOn?.takeIf { it < today }?.let {
            drawLine(quiet.copy(alpha = 0.45f), Offset(px(it), roof), Offset(px(it), floor), hairline)
        }
        val now = Offset(px(today), py(kept.last()))
        val deadline = goal.endsOn
        if (deadline != null && deadline > today && !progress.done) {
            drawLine(
                quiet,
                now,
                Offset(px(deadline), roof),
                strokeWidth = 2.dp.toPx(),
                cap = StrokeCap.Round,
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 5.dp.toPx())),
            )
        }
        val line = Path()
        kept.forEachIndexed { i, v -> if (i == 0) line.moveTo(px(start), py(v)) else line.lineTo(px(start + i), py(v)) }
        val area = Path().apply {
            addPath(line)
            lineTo(now.x, floor)
            lineTo(0f, floor)
            close()
        }
        drawPath(area, Brush.verticalGradient(listOf(tone.copy(alpha = 0.24f), tone.copy(alpha = 0f)), startY = roof, endY = floor))
        drawPath(line, tone, style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        drawCircle(tone.copy(alpha = 0.22f), radius = 11.dp.toPx(), center = now)
        drawCircle(ground, radius = 6.dp.toPx(), center = now)
        drawCircle(tone, radius = 4.dp.toPx(), center = now)
    }
}
