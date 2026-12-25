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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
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

/**
 * The last row of آینده's «سررسیدها»: the month its rows belong to, behind a door — the calendar's
 * name, and this month's count and how many are paid, in خانه's own sentence.
 */
@Composable
internal fun DuesDoor(now: DuesMonth, shape: Shape, onOpen: () -> Unit) =
    FutureDoor(CategoryGlyph.INSTALMENT, listOf("تقویم سررسیدها"), duesHomeFa(now), shape, onOpen)

@Composable
internal fun DuesCalendarScreen(
    /** Every plan and bill, paid off ones too. */
    installments: List<InstallmentProgress>,
    /** Every cheque, hers and received, passed ones too. */
    cheques: List<Goal>,
    accounts: List<BankAccount>,
    /** The reminder's window from تنظیمات, which widens «near» as خانه's list does. */
    reminderDays: Int,
    onInstallmentPayment: (LedgerEntry, String?) -> Unit,
    /** Plan id and the edit sheet's answers — as on آینده: see [BudgetScreen]. */
    onEditInstallment: (String, String, Long, Int, Int, String, Double, Int?, BillCycle, Long?) -> Unit,
    installmentUnits: List<AssetType>,
    rates: Map<String, Double>,
    payByHand: PayByHand,
    onSaveCheque: (String?, String, Long, Long, String, Boolean) -> Unit,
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
                    DueLine(due, today) { if (due.isCheque) openCheque = due.id else openPlan = due.id }
                }
                // The total closes the rows as a statement does: under a hairline, its figure in the
                // rows' own figure column, so the month adds up where the eye already is.
                dues.totalRial?.let {
                    HorizontalDivider(
                        color = MaterialTheme.colorScheme.outlineVariant,
                        modifier = Modifier.padding(top = Space.s),
                    )
                    Row(
                        Modifier.fillMaxWidth().padding(top = Space.m, start = Space.xs, end = Space.xs),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "جمع ${MONTHS[month.month - 1]}",
                            Modifier.weight(1f),
                            fontSize = 15.sp,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Text(
                            bidi("${faCompact(tomanOf(it))} $moneyUnit"),
                            style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.ExtraBold),
                            fontSize = 20.sp,
                        )
                    }
                }
                Column(Modifier.padding(top = Space.xs, start = Space.xs, end = Space.xs)) {
                    if (dues.owed.isNotEmpty()) {
                        Text(duesPaidFa(dues), fontSize = 13.sp, lineHeight = 22.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    duesReceivedFa(dues)?.let {
                        Text(it, fontSize = 13.sp, lineHeight = 22.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (dues.unpriced.isNotEmpty()) {
                        Text(installmentsUnpricedFa(dues.unpriced), fontSize = 13.sp, lineHeight = 22.sp, color = MaterialTheme.colorScheme.onSurface)
                    }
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
            onSave = { name, payment, count, day, unit, units, rate, cycle, first ->
                editingPlan = null
                openPlan = progress.plan.id
                onEditInstallment(progress.plan.id, name, payment, count, day, unit, units, rate, cycle, first)
            },
            onDismiss = { editingPlan = null; openPlan = progress.plan.id },
        )
    }
    cheques.firstOrNull { it.id == openCheque }?.let { cheque ->
        ChequeSheet(
            accounts = accounts,
            editing = cheque,
            onSave = { name, amount, due, bank, received ->
                openCheque = null
                onSaveCheque(cheque.id, name, amount, due, bank, received)
            },
            onDelete = {
                openCheque = null
                onDelete(cheque.id)
            },
            onDismiss = { openCheque = null },
        )
    }
}

/**
 * The month between its two steps, as a calendar heads its grid — the earlier month on the page's
 * start side, the later on its end — and under it, away from this month, the way back. The report's
 * stepper puts its steps at the end of a title; here the month *is* the grid's heading, and a name at
 * one edge with its arrows at the other read as two things.
 */
@Composable
private fun MonthStepper(month: ReportMonth, here: ReportMonth, bounds: ClosedRange<ReportMonth>, onMonth: (ReportMonth) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        StepButton(
            icon = { Icon(Icons.AutoMirrored.Rounded.KeyboardArrowLeft, contentDescription = null) },
            label = "ماه قبل",
            enabled = month > bounds.start,
            onClick = { onMonth(month.previous()) },
        )
        Text(
            bidi(month.fa),
            Modifier.weight(1f).semantics { heading() },
            style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.ExtraBold),
            fontSize = 22.sp,
            textAlign = TextAlign.Center,
        )
        StepButton(
            icon = { Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, contentDescription = null) },
            label = "ماه بعد",
            enabled = month < bounds.endInclusive,
            onClick = { onMonth(month.next()) },
        )
    }
    if (month != here) {
        Box(Modifier.fillMaxWidth().padding(top = Space.xs), contentAlignment = Alignment.Center) {
            PillButton("برگشت به این ماه", { onMonth(here) })
        }
    }
}

/** The colour that confirms a day's or a row's words: late, near, ahead, or paid. */
@Composable
internal fun dueTone(states: Collection<DueState>): Color = when {
    DueState.LATE in states -> MaterialTheme.colorScheme.error
    DueState.TODAY in states || DueState.SOON in states -> MaterialTheme.colorScheme.secondary
    DueState.LATER in states -> MaterialTheme.colorScheme.primary
    else -> MaterialTheme.colorScheme.onSurfaceVariant
}

/**
 * شنبه first, laid right to left by the page's own direction. The weekday letters are not read out:
 * every cell already says its date. [compact] is خانه's reading, inside a card: a smaller disc, the same
 * cell. [onDay], where given, makes each day that has a due a way in — on خانه, to this page.
 */
@Composable
internal fun MonthGrid(month: DuesMonth, today: Long, compact: Boolean = false, onDay: (() -> Unit)? = null) {
    val byDay = month.dues.groupBy { it.day }
    Weeks(month.month) { day, modifier ->
        val dues = byDay[day].orEmpty()
        DayCell(
            day, dues, today, compact,
            modifier.then(
                if (onDay == null || dues.isEmpty()) Modifier
                else Modifier
                    .clip(RoundedCornerShape(Radius.field))
                    .clickable(role = Role.Button, onClick = onDay),
            ),
        )
    }
}

/** The weekday letters, then [month]'s days in شنبه-first weeks, each drawn by [cell] a seventh wide. */
@Composable
private fun Weeks(month: ReportMonth, cell: @Composable (day: Long, modifier: Modifier) -> Unit) {
    val start = month.startDay
    val lead = (start - weekStart(start)).toInt()
    val length = (month.endDay - start).toInt()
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
                if (i in 0 until length) cell(start + i, Modifier.weight(1f)) else Spacer(Modifier.weight(1f))
            }
        }
    }
}

/**
 * A day picked off this page's own grid — the goal sheet's «تاریخ», beside the digits she can type
 * instead. It opens on [selected]'s month and follows a date typed in that field. A day before [from]
 * cannot be picked, except [selected] itself: the deadline an overdue goal already has.
 *
 * The months run to the end of ۱۴۹۹, the last year the typed field reads ([parseChequeDate]).
 */
@Composable
internal fun DayPicker(selected: Long?, from: Long, onPick: (Long) -> Unit) {
    val here = reportMonthOf(from)
    var shown by rememberSaveable { mutableLongStateOf(selected ?: from) }
    LaunchedEffect(selected) { if (selected != null) shown = selected }
    val month = reportMonthOf(shown)
    MonthStepper(month, here, minOf(here, reportMonthOf(selected ?: from))..ReportMonth(1499, 12)) { shown = it.startDay }
    Spacer(Modifier.height(Space.s))
    Weeks(month) { day, modifier ->
        val picked = day == selected
        val open = day >= from || picked
        val ink = when {
            picked -> MaterialTheme.colorScheme.onPrimary
            !open -> MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.38f)
            day == from -> MaterialTheme.colorScheme.onSurface
            else -> MaterialTheme.colorScheme.onSurfaceVariant
        }
        Box(
            modifier
                .padding(vertical = 2.dp)
                .clip(RoundedCornerShape(Radius.field))
                .selectable(selected = picked, enabled = open, role = Role.RadioButton) { onPick(day) }
                .semantics { contentDescription = faWeekdayDate(day) },
            contentAlignment = Alignment.Center,
        ) {
            // [DayCell]'s disc, filled for the day picked; today ringed as there.
            Box(
                Modifier
                    .size(34.dp)
                    .clearAndSetSemantics {}
                    .clip(CircleShape)
                    .background(if (picked) MaterialTheme.colorScheme.primary else Color.Transparent)
                    .then(if (day == from && !picked) Modifier.border(1.5.dp, MaterialTheme.colorScheme.primary, CircleShape) else Modifier),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    faNumber(jalaliOf(day).day.toDouble()),
                    style = figureStyle(ink, if (picked || day == from) FontWeight.ExtraBold else FontWeight.Normal),
                    fontSize = 15.sp,
                )
            }
        }
    }
}

/**
 * One day: its number on a disc in the tone of what falls due on it (the ledger's category disc, at
 * the same 16%), ringed when it is today as the asset chart rings today, a dot under it per due in
 * that due's own tone — and one sentence for all of it.
 */
@Composable
private fun DayCell(day: Long, dues: List<MonthDue>, today: Long, compact: Boolean, modifier: Modifier) {
    val tone = dueTone(dues.map { it.state })
    Column(
        modifier
            .padding(vertical = 2.dp)
            .clearAndSetSemantics { contentDescription = duesDayFa(day, dues, today) },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier
                .size(if (compact) 30.dp else 34.dp)
                .clip(CircleShape)
                .background(if (dues.isEmpty()) Color.Transparent else tone.copy(alpha = DISC_ALPHA))
                .then(if (day == today) Modifier.border(1.5.dp, MaterialTheme.colorScheme.primary, CircleShape) else Modifier),
            contentAlignment = Alignment.Center,
        ) {
            // The digits in the tone, not ink: at 16% a disc alone reads as mud on the dark theme.
            Text(
                faNumber(jalaliOf(day).day.toDouble()),
                style = figureStyle(
                    when {
                        dues.isNotEmpty() -> tone
                        day == today -> MaterialTheme.colorScheme.onSurface
                        else -> MaterialTheme.colorScheme.onSurfaceVariant
                    },
                    if (dues.isEmpty() && day != today) FontWeight.Normal else FontWeight.ExtraBold,
                ),
                fontSize = if (compact) 14.sp else 15.sp,
            )
        }
        // ponytail: three dots at most — four dues on one day is rare, and the day's sentence and the
        // rows under the grid still count every one of them.
        Row(
            Modifier.padding(top = 3.dp).height(5.dp),
            horizontalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            dues.take(3).forEach { Box(Modifier.size(5.dp).clip(CircleShape).background(dueTone(listOf(it.state)))) }
        }
    }
}

/** The day's disc behind its number, in the grid and leading each row: the category disc's 16%. */
private const val DISC_ALPHA = 0.16f

/**
 * One due, read as one thought: the day on the grid's own disc, so a row finds its cell above; the
 * name; where it stands in words, in the colour that confirms them, with the bank a cheque draws on
 * after it; and the figure at the row's end — its own amount under a plan in another unit, or
 * «نرخش رو نداریم» in place of a Toman it does not have. The month and year are the heading's, so
 * the row says only the day. It opens the plan's payments sheet, or the cheque's own.
 */
@Composable
private fun DueLine(due: MonthDue, today: Long, onOpen: () -> Unit) {
    val tone = dueTone(listOf(due.state))
    val date = jalaliOf(due.day)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.field))
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(vertical = Space.s, horizontal = Space.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(40.dp)
                .clip(CircleShape)
                .background(tone.copy(alpha = DISC_ALPHA))
                .clearAndSetSemantics {
                    contentDescription = "${faWeekday(due.day)} ${faNumber(date.day.toDouble())} ${MONTHS[date.month - 1]}"
                },
            contentAlignment = Alignment.Center,
        ) {
            Text(faNumber(date.day.toDouble()), style = figureStyle(tone, FontWeight.ExtraBold), fontSize = 16.sp)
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
                buildAnnotatedString {
                    withStyle(SpanStyle(color = tone, fontWeight = if (due.state == DueState.LATE) FontWeight.Bold else FontWeight.Medium)) {
                        append(dueStateFa(due, today))
                    }
                    if (due.isCheque) chequeBankFa(due.bank, due.received)?.let { append(" • $it") }
                },
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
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
                Text(
                    if (due.rial == null) "نرخش رو نداریم" else units,
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 2.dp),
                )
            }
        }
    }
}
