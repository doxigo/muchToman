package com.doxigo.muchtoman

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * تقویم سررسیدها on screen — `DuesCalendar.kt` is what a month holds; this is how it is drawn: the
 * month and its steps, a شنبه-first grid marking each day that has a due, then the month's dues as rows,
 * then what they come to.
 *
 * Words carry every state — the rows say «عقب افتاده», each day cell is one spoken sentence — and colour
 * only confirms: `error` once late, amber while near, the selection colour ahead, muted once paid.
 */

/** The door on آینده: this month's count and how many are paid, and the way in. [LoansDoor]'s make. */
@Composable
internal fun DuesDoor(now: DuesMonth, onOpen: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.group))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(Space.l),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(duesDoorFa(now), fontSize = 16.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
            if (now.dues.isNotEmpty()) {
                Text(
                    duesPaidFa(now),
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = Space.xs),
                )
            }
        }
        Icon(
            Icons.AutoMirrored.Rounded.KeyboardArrowRight,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
internal fun DuesCalendarScreen(
    /** Every plan and bill, paid off ones too. */
    installments: List<InstallmentProgress>,
    /** Every cheque she wrote, passed ones too. */
    cheques: List<Goal>,
    accounts: List<BankAccount>,
    /** The reminder's window from تنظیمات, which widens «near» as خانه's list does. */
    reminderDays: Int,
    onInstallmentPayment: (LedgerEntry, String?) -> Unit,
    /** Plan id and the edit sheet's answers — as on آینده: see [BudgetScreen]. */
    onEditInstallment: (String, String, Long, Int, Int, String, Double, Int?) -> Unit,
    installmentUnits: List<AssetType>,
    rates: Map<String, Double>,
    payByHand: PayByHand,
    onSaveCheque: (String?, String, Long, Long, String) -> Unit,
    onDelete: (String) -> Unit,
    onBack: () -> Unit,
) {
    val today = rememberTehranDay()
    val here = reportMonthOf(today)
    // The month's first day: a plain Long survives a process death where a ReportMonth would not.
    var shown by rememberSaveable { mutableLongStateOf(here.startDay) }
    // By id, as آینده opens them, so a payment ticked in the sheet moves the row behind it.
    var openPlan by rememberSaveable { mutableStateOf<String?>(null) }
    var editingPlan by rememberSaveable { mutableStateOf<String?>(null) }
    var openCheque by rememberSaveable { mutableStateOf<String?>(null) }
    val bounds = remember(installments, cheques, today) { duesBounds(installments, cheques, today) }
    val month = reportMonthOf(shown).coerceIn(bounds)
    // خانه's own window for «near»: two weeks, or the reminder's if she set a longer one.
    val dues = remember(month, installments, cheques, today, reminderDays) {
        duesMonth(month, installments, cheques, today, soonDays = maxOf(14, reminderDays))
    }

    Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxSize()) {
        Column(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.huge),
        ) {
            PageHead("تقویم سررسیدها", onBack)
            MonthStepper(month, here, bounds) { shown = it.startDay }
            Spacer(Modifier.height(Space.m))
            MonthGrid(dues, today)
            Spacer(Modifier.height(Space.l))

            if (dues.dues.isEmpty()) {
                Text(duesEmptyFa(month), color = MaterialTheme.colorScheme.onSurfaceVariant, lineHeight = 26.sp)
            } else {
                dues.dues.forEach { due ->
                    DueLine(due, today) { if (due.kind == DueKind.CHEQUE) openCheque = due.id else openPlan = due.id }
                }
                Spacer(Modifier.height(Space.l))
                dues.totalRial?.let {
                    Text("جمع ${MONTHS[month.month - 1]}", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(
                        bidi("${faCompact(tomanOf(it))} $moneyUnit"),
                        style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.ExtraBold),
                        fontSize = 20.sp,
                    )
                }
                Text(duesPaidFa(dues), fontSize = 13.sp, lineHeight = 22.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (dues.unpriced.isNotEmpty()) {
                    Text(installmentsUnpricedFa(dues.unpriced), fontSize = 13.sp, lineHeight = 22.sp, color = MaterialTheme.colorScheme.onSurface)
                }
            }
            // Once, quietly, on the months the schedule is only a projection of.
            if (month > here) {
                Text(
                    DUES_AHEAD_FA,
                    fontSize = 13.sp,
                    lineHeight = 22.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = Space.l),
                )
            }
        }
    }

    installments.firstOrNull { it.plan.id == openPlan }?.let { progress ->
        InstallmentPaymentsSheet(
            progress,
            onChange = { entry, paid -> onInstallmentPayment(entry, progress.plan.id.takeIf { paid }) },
            onDelete = {
                openPlan = null
                onDelete(progress.plan.id)
            },
            onDismiss = { openPlan = null },
            payByHand = payByHand,
            onEdit = { openPlan = null; editingPlan = progress.plan.id },
        )
    }
    installments.firstOrNull { it.plan.id == editingPlan }?.let { progress ->
        InstallmentSheet(
            editing = progress,
            units = installmentUnits,
            rates = rates,
            onSave = { name, payment, count, day, unit, units, rate ->
                editingPlan = null
                openPlan = progress.plan.id
                onEditInstallment(progress.plan.id, name, payment, count, day, unit, units, rate)
            },
            onDismiss = { editingPlan = null; openPlan = progress.plan.id },
        )
    }
    cheques.firstOrNull { it.id == openCheque }?.let { cheque ->
        ChequeSheet(
            accounts = accounts,
            editing = cheque,
            onSave = { name, amount, due, bank ->
                openCheque = null
                onSaveCheque(cheque.id, name, amount, due, bank)
            },
            onDelete = {
                openCheque = null
                onDelete(cheque.id)
            },
            onDismiss = { openCheque = null },
        )
    }
}

/** The month as a heading, the way back to this one when away from it, and the report's own steps. */
@Composable
private fun MonthStepper(month: ReportMonth, here: ReportMonth, bounds: ClosedRange<ReportMonth>, onMonth: (ReportMonth) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(
                bidi(month.fa),
                style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.ExtraBold),
                fontSize = 26.sp,
                modifier = Modifier.semantics { heading() },
            )
            if (month != here) PillButton("برگشت به این ماه", { onMonth(here) }, Modifier.padding(top = Space.xs))
        }
        Spacer(Modifier.width(Space.m))
        StepButton(
            icon = { Icon(Icons.AutoMirrored.Rounded.KeyboardArrowLeft, contentDescription = null) },
            label = "ماه قبل",
            enabled = month > bounds.start,
            onClick = { onMonth(month.previous()) },
        )
        Spacer(Modifier.width(Space.s))
        StepButton(
            icon = { Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, contentDescription = null) },
            label = "ماه بعد",
            enabled = month < bounds.endInclusive,
            onClick = { onMonth(month.next()) },
        )
    }
}

/** The colour that confirms a day's or a row's words: late, near, ahead, or paid. */
@Composable
private fun dueTone(states: Collection<DueState>): Color = when {
    DueState.LATE in states -> MaterialTheme.colorScheme.error
    DueState.TODAY in states || DueState.SOON in states -> MaterialTheme.colorScheme.secondary
    DueState.LATER in states -> MaterialTheme.colorScheme.primary
    else -> MaterialTheme.colorScheme.onSurfaceVariant
}

/**
 * شنبه first, laid right to left by the page's own direction. The weekday letters are not read out:
 * every cell already says its date.
 */
@Composable
private fun MonthGrid(month: DuesMonth, today: Long) {
    val start = month.month.startDay
    val lead = (start - weekStart(start)).toInt()
    val length = (month.month.endDay - start).toInt()
    val byDay = month.dues.groupBy { it.day }
    Row(Modifier.fillMaxWidth().clearAndSetSemantics {}) {
        WEEKDAYS.forEach {
            Text(
                it.take(1),
                Modifier.weight(1f),
                textAlign = TextAlign.Center,
                fontSize = 12.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    for (week in 0 until (lead + length + 6) / 7) {
        Row(Modifier.fillMaxWidth()) {
            for (column in 0 until 7) {
                val i = week * 7 + column - lead
                if (i in 0 until length) DayCell(start + i, byDay[start + i].orEmpty(), today, Modifier.weight(1f))
                else Spacer(Modifier.weight(1f))
            }
        }
    }
}

/** One day: its number, a dot for one due or the count for several, and one sentence for all of it. */
@Composable
private fun DayCell(day: Long, dues: List<MonthDue>, today: Long, modifier: Modifier) {
    val shape = RoundedCornerShape(Radius.field)
    val tone = dueTone(dues.map { it.state })
    Column(
        modifier
            .padding(2.dp)
            .heightIn(min = 48.dp)
            .then(if (day == today) Modifier.border(1.5.dp, MaterialTheme.colorScheme.primary, shape) else Modifier)
            .clearAndSetSemantics { contentDescription = duesDayFa(day, dues, today) },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            faNumber(jalaliOf(day).day.toDouble()),
            fontSize = 15.sp,
            fontWeight = if (dues.isEmpty()) FontWeight.Normal else FontWeight.Bold,
            color = if (dues.isEmpty()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
        )
        Box(Modifier.height(14.dp), contentAlignment = Alignment.Center) {
            when {
                dues.size == 1 -> Box(Modifier.size(6.dp).clip(CircleShape).background(tone))
                dues.size > 1 -> Text(faNumber(dues.size.toDouble()), fontSize = 11.sp, fontWeight = FontWeight.Bold, color = tone)
            }
        }
    }
}

/**
 * One due, خانه's due row made over: what, from which bank and on which day, then the figure — its own
 * amount under a plan in another unit, or «نرخش رو نداریم» in place of a Toman it does not have — and
 * where it stands in words. The row opens the plan's payments sheet, or the cheque's own.
 */
@Composable
private fun DueLine(due: MonthDue, today: Long, onOpen: () -> Unit) {
    val late = due.state == DueState.LATE
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.field))
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(vertical = Space.s, horizontal = Space.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (due.bank != null) {
            BankLogo(due.bank, size = 36.dp)
        } else {
            Box(
                Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.surfaceVariant),
                contentAlignment = Alignment.Center,
            ) { GlyphIcon(CategoryGlyph.INSTALMENT, MaterialTheme.colorScheme.onSurfaceVariant, size = 20.dp) }
        }
        Spacer(Modifier.width(Space.m))
        Column(Modifier.weight(1f)) {
            Text(
                due.title,
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                due.bank?.let { "از ${bankNameOf(it)} • ${faDate(due.day)}" } ?: faDate(due.day),
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 2.dp),
            )
        }
        Spacer(Modifier.width(Space.s))
        Column(horizontalAlignment = Alignment.End) {
            Text(
                bidi(due.rial?.let { faCompact(tomanOf(it)) } ?: due.units.orEmpty()),
                style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.Bold),
                fontSize = 15.sp,
            )
            due.units?.let { units ->
                DueSmall(if (due.rial == null) "نرخش رو نداریم" else units, MaterialTheme.colorScheme.onSurfaceVariant)
            }
            DueSmall(dueStateFa(due, today), dueTone(listOf(due.state)), bold = late)
        }
    }
}

@Composable
private fun DueSmall(text: String, color: Color, bold: Boolean = false) {
    Text(
        text,
        fontSize = 12.sp,
        fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
        color = color,
        modifier = Modifier.padding(top = 2.dp),
    )
}
