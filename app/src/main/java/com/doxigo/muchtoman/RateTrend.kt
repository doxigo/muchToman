package com.doxigo.muchtoman

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * A holding's own rate on its sheet: 30 days, and a year once a year is on file, as the report's
 * [HistoryChart] draws the total. Its own composable so the sheet gains it in one line.
 *
 * [series] is [rateSeries]: recorded days closed with today's live rate. The 30 days settle for
 * what is there (ten days of a coin bought ten days ago); with under two points the chart is a
 * sentence saying the points are coming.
 */
@Composable
internal fun RateTrend(assetFa: String, series: Map<Long, Double>) {
    val today = System.currentTimeMillis() / DAY_MS
    val month = remember(series) { rateWindow(series, today, 30, partial = true) }
    val year = remember(series) { rateWindow(series, today, 365) }
    var yearly by rememberSaveable { mutableStateOf(false) }
    val window = year?.takeIf { yearly } ?: month
    val muted = MaterialTheme.colorScheme.onSurfaceVariant

    SheetLabel("روند نرخ")
    if (window == null) {
        Text(
            "نرخش از این به بعد هر روز ثبت می‌شه و نمودارش کم‌کم اینجا کامل می‌شه.",
            fontSize = 13.sp,
            lineHeight = 20.sp,
            color = muted,
            modifier = Modifier.padding(horizontal = Space.xs),
        )
        return
    }
    val move = rateMoveFa(window, if (window === year) "یک سال" else "۳۰ روز")
    // Words carry the move; the line's colour only confirms it, in the report's own roles.
    val tone = when {
        window.change.delta > 0 -> MaterialTheme.colorScheme.tertiary
        window.change.delta < 0 -> MaterialTheme.colorScheme.error
        else -> muted
    }
    // The toggle sits on the sentence it re-reads, as [PillToggle]s do.
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(start = Space.xs)) {
        Text(move, fontSize = 15.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
        if (year != null && month != null) {
            PillToggle(
                options = listOf(false, true),
                selected = window === year,
                label = { if (it) "یک سال" else "۳۰ روز" },
                onSelect = { yearly = it },
            )
        }
    }
    Box(
        Modifier
            .padding(top = Space.m)
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.group))
            .background(MaterialTheme.colorScheme.surface)
            .padding(Space.l)
            .semantics { contentDescription = rateSpokenFa(assetFa, window, move) },
    ) {
        HistoryChart(window.points, tone, Modifier.fillMaxWidth().height(120.dp))
    }
}
