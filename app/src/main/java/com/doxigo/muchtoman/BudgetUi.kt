package com.doxigo.muchtoman

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.inset
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/**
 * آینده — the caps she keeps, the goals she is saving for, and her own verdict on her own spending.
 *
 * These three are the whole reward system. There are no points, no streaks, no confetti and no
 * leaderboard, because the FCA's own experiments found those change how people take financial
 * risks — and this app has no business doing that to anybody. What is left is the encouragement
 * with evidence behind it: a limit she chose, a figure she is working towards, and her own answer
 * to «آیا ارزشش را داشت؟».
 *
 * ## One screen, by what asks for her
 *
 * Everything she has put ahead of herself is one page (`Future.kt`): «سررسیدها» first — installments,
 * bills and cheques in one band, what is late or soonest leading, the month's calendar its last row —
 * then «بودجه‌ها», «هدف‌ها», «می‌خوام بخرم» and the door to طلب و بدهی. Each section is a **band**: one
 * grouped object, its rows divided by hairlines, under a heading in the voice the asset sections use.
 * A kind she has none of takes no room at all, so a new phone shows one invitation and not six empty
 * headings.
 *
 * There is one way to add, the title line's «+ تازه», as on دفتر and دارایی; it asks which kind
 * ([FutureAddSheet]). A band has no add row of its own: five of them made the page a column of
 * buttons, and the one she wanted was never the one under her thumb.
 *
 * Every row opens its own edit sheet: the figure she picked is a decision, and a decision she
 * cannot revisit without deleting it is a decision the app has taken hostage. Delete lives inside
 * that sheet, behind the same two-tap confirm the asset rows use — the card's corner says the
 * common verb, and the rare destructive one no longer sits one stray tap from a list she scrolls.
 */

/** How the four [BudgetLevel]s speak. Everything on the card takes its colour from here. */
@Composable
private fun budgetTone(level: Int): Color = when (level) {
    // `error` and nothing else. Being over is the one state on this screen that is not a
    // reading of her month but a fact about it, and the app already has exactly one colour for
    // "this needs looking at".
    BudgetLevel.OVER -> MaterialTheme.colorScheme.error
    // Amber — the app's caution, and the one colour it owns that is neither "the answer" nor
    // "a fault". Both thresholds share it: the difference between 80 and 95 is what the
    // sentence says, never a third hue nobody can rank at a glance.
    BudgetLevel.NEAR, BudgetLevel.CLOSE -> MaterialTheme.colorScheme.secondary
    else -> MaterialTheme.colorScheme.primary
}

@Composable
fun BudgetScreen(
    budgets: List<BudgetProgress>,
    goals: List<GoalProgress>,
    categories: List<Category>,
    /**
     * The categories دخل و خرج leaves out, because they are the ones «کل خرج» leaves out too —
     * see [budgetTotalNoteFa]. Only ever read as words on the sheet; the figures arrived
     * already measured against this same set.
     */
    excluded: Set<String>,
    /** True when she keeps budgets and this phone would not be able to tell her about them. */
    notifyBlocked: Boolean,
    /**
     * True when this phone is in a household, and therefore when «مال کیه؟» is a real question.
     *
     * Without one it is not asked at all — not asked and greyed out, not asked. A control whose
     * only answer is the one it already has is a control that teaches her the app is full of
     * things she cannot use, and «مال خودم» on a phone with nobody to share with is not a choice
     * she made. It is simply what a budget is there.
     */
    hasHousehold: Boolean,
    /**
     * [Category] is null for a cap on everything — «کل خرج». See [Goal.total]. The cap in Rial today,
     * then its unit and the amount in it — blank and 0 for Toman — as on every figure below.
     */
    onAddBudget: (Category?, BudgetPeriod, Long, Boolean, String, Double) -> Unit,
    onEditBudget: (String, BudgetPeriod, Long, Boolean, String, Double) -> Unit,
    onAddGoal: (String, Long, Long?, Boolean, String, Double) -> Unit,
    onEditGoal: (String, String, Long, Long?, Boolean, String, Double) -> Unit,
    installments: List<InstallmentProgress>,
    /**
     * Name, one payment in Rial, how many are left, the day of the month they fall due, the unit and
     * the amount in it for a plan in dollars or gold (blank and 0 for Toman), the yearly rate in basis
     * points, null for none, then how often a bill falls due and the first date typed for one that is
     * not monthly, null otherwise.
     */
    onAddInstallment: (String, Long, Int, Int, String, Double, Int?, BillCycle, Long?) -> Unit,
    /** Plan id, then [onAddInstallment]'s answers — the count the whole plan's. See [editedInstallment]. */
    onEditInstallment: (String, String, Long, Int, Int, String, Double, Int?, BillCycle, Long?) -> Unit,
    /** What a plan, a goal or a cap can be stated in besides Toman — [installmentUnits] — and their rates. */
    installmentUnits: List<AssetType>,
    rates: Map<String, Double>,
    /** This transaction paid that plan — or, with null, paid none. */
    onInstallmentPayment: (LedgerEntry, String?) -> Unit,
    /** The manual sheet, filled in for this plan's payment — see [InstallmentPaymentsSheet]. */
    payByHand: PayByHand,
    /** The cheques not yet passed, hers and received — see `Cheques.kt`. */
    cheques: List<Goal>,
    /** What the bank accounts sheet shows: the accounts a cheque can draw on, and is checked against. */
    bankAccounts: List<BankAccount>,
    /** The reminder's window from تنظیمات, which a cheque's warning keeps to. */
    reminderDays: Int,
    /** A cheque, new with a null id or corrected: who for, the amount in Rial, its day, its bank, and whether she was given it. */
    onSaveCheque: (String?, String, Long, Long, String, Boolean) -> Unit,
    onPassCheque: (String) -> Unit,
    /** A bank kept by hand and its balance in Toman, for a cheque with no account to draw on. */
    onAddBank: (String, Double) -> Unit,
    /** This month's dues, for the calendar's door — see `DuesCalendar.kt`. Null hides the door: nothing falls due ever. */
    dues: DuesMonth?,
    onOpenDues: () -> Unit,
    /** «می‌خوام بخرم», under the goals — see [WishlistSection]. Its sheets are the caller's, as its picker is. */
    wanted: List<Wanted>,
    types: Map<String, AssetType>,
    onOpenWanted: (Wanted) -> Unit,
    onAddWanted: () -> Unit,
    /** طلب و بدهی, as one door: see [LoansDoor]. Only once there is somebody. */
    loans: LoanTotals,
    loanPeople: Int,
    onOpenLoans: () -> Unit,
    onAddLoan: () -> Unit,
    /** Where one of خانه's rows asked to land, and the word that it has. */
    landing: FutureLanding?,
    onLanded: () -> Unit,
    onDelete: (String) -> Unit,
    onKeepBudget: (String) -> Unit,
    onAskNotify: () -> Unit,
    bottomInset: Dp,
) {
    var addingBudget by rememberSaveable { mutableStateOf(false) }
    var addingGoal by rememberSaveable { mutableStateOf(false) }
    // The id, not the progress: the ledger can republish under an open sheet — a message
    // arriving, a receipt refiled on the other phone — and a held snapshot would pin the sheet
    // to figures the screen behind it no longer shows. Resolved fresh each pass; a budget
    // deleted elsewhere resolves to nothing and the sheet simply closes.
    var editingBudget by rememberSaveable { mutableStateOf<String?>(null) }
    var editingGoal by rememberSaveable { mutableStateOf<String?>(null) }
    var addingInstallment by rememberSaveable { mutableStateOf(false) }
    var openInstallment by rememberSaveable { mutableStateOf<String?>(null) }
    // Opened from a card's due row, which puts the question that records that payment first.
    var editingInstallment by rememberSaveable { mutableStateOf<String?>(null) }
    var addingCheque by rememberSaveable { mutableStateOf(false) }
    var editingCheque by rememberSaveable { mutableStateOf<String?>(null) }
    var addingBank by rememberSaveable { mutableStateOf(false) }
    var choosing by rememberSaveable { mutableStateOf(false) }
    // Off the spending side alone, in the grid's own order: those are the only categories a roof
    // could have counted, so they are the only ones worth naming as left out of one. «پس‌گرفتن
    // قرض» is set aside on a fresh install too, and listing money coming back under a cap on
    // spending would raise a question the roof never had to answer. A category she has since
    // retired keeps its exclusion and loses its name here; dropping it beats printing an id.
    val excludedFa = remember(categories, excluded) {
        categoryChoices(categories, direction = "out").filter { it.id in excluded }.map { it.nameFa }
    }

    val today = tehranDay(System.currentTimeMillis())
    val rows = remember(installments, cheques) { futureDues(installments, cheques) }
    // A cheque already passed still has its day on the calendar, so the door outlives the rows.
    val anyDue = rows.isNotEmpty() || dues != null
    val empty = !anyDue && budgets.isEmpty() && goals.isEmpty() && wanted.isEmpty() && loanPeople == 0
    val scroll = rememberScrollState()
    // Where «بودجه‌ها» stands in the page, for خانه's cap rows to land on.
    val budgetsTop = remember { mutableIntStateOf(0) }
    LaunchedEffect(landing) {
        if (landing == null) return@LaunchedEffect
        // One frame, so a tab opened by this tap has been laid out and the heading has a place.
        withFrameNanos { }
        scroll.scrollTo(if (landing == FutureLanding.BUDGETS) budgetsTop.intValue else 0)
        onLanded()
    }

    Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxSize()) {
        Column(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .padding(horizontal = Space.xl)
                .verticalScroll(scroll)
                .padding(bottom = bottomInset + Space.l),
        ) {
            // The root tabs' one title line (see دفتر): a 48dp row 12dp under the status bar, and the
            // one thing this room writes beside it — which here is a question, since it holds six kinds.
            Row(
                Modifier.fillMaxWidth().padding(vertical = Space.m),
                horizontalArrangement = Arrangement.spacedBy(Space.s),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ScreenTitle("آینده", modifier = Modifier.weight(1f))
                TitleAddButton(FUTURE_ADD_WORD_FA, FUTURE_ADD_LABEL_FA, onClick = { choosing = true })
            }

            if (empty) FutureEmpty()

            // Above everything it would have said out loud, not below: it is the reason the page
            // would otherwise be silent, and a warning about silence under the thing it is
            // silencing is a warning nobody reads. Only ever shown when there is something to be
            // silent about.
            if (notifyBlocked) {
                Spacer(Modifier.height(Space.s))
                NotifyBlockedCard(
                    // No budget means it was raised for the installment and cheque reminders alone.
                    if (budgets.isEmpty()) "تا اعلان روشن نباشه، یادآوری سررسید قسط‌ها و چک‌ها بهت نمی‌رسه."
                    else "بودجه‌هات همین‌جا حساب می‌شن، ولی تا اعلان روشن نباشه بیرون از برنامه " +
                        "خبری بهت نمی‌رسه.",
                    onAskNotify,
                )
            }
            // The page's first heading stands right under the title line; after the card, a section's air.
            var first = !notifyBlocked
            val top = { (if (first) Space.s else Space.xxl).also { first = false } }

            if (anyDue) {
                SectionLabel(FUTURE_DUES_FA, top = top())
                val summary = installmentSummary(installments, today)
                val billsLeft = billsLeftThisMonth(installments, today)
                // Said once, under the sums it is missing from, whenever there are sums to miss it from.
                val unpriced = installmentsUnpriced(installments).takeIf { installments.size > 1 }.orEmpty()
                if (summary != null || billsLeft != null || unpriced.isNotEmpty()) {
                    summary?.let { InstallmentSummaryLines(it) }
                    // Under the installments' sentence, in its small voice: one more thing this month asks.
                    billsLeft?.let {
                        Text(
                            billsLeftFa(it),
                            fontSize = 13.sp,
                            lineHeight = 22.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (unpriced.isNotEmpty()) {
                        Text(
                            installmentsUnpricedFa(unpriced),
                            fontSize = 13.sp,
                            lineHeight = 22.sp,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                    }
                    Spacer(Modifier.height(Space.l))
                }
                // One band for everything with a day on it, what is late or soonest first; the month
                // they belong to closes it, as it follows the rows on خانه.
                val count = rows.size + if (dues != null) 1 else 0
                rows.forEachIndexed { i, due ->
                    when (due) {
                        is FutureDue.Cheque -> ChequeCard(
                            due.cheque,
                            warning = chequeWarningFa(due.cheque, cheques, bankAccounts, today, reminderDays),
                            today = today,
                            shape = bandShape(i, count),
                            divided = i < count - 1,
                            onOpen = { editingCheque = due.cheque.id },
                            onPass = { onPassCheque(due.cheque.id) },
                        )
                        is FutureDue.Plan -> InstallmentCard(
                            due.progress,
                            today = today,
                            // The calendar's «near», so a due reads in the same colour on both.
                            soonDays = maxOf(14, reminderDays),
                            shape = bandShape(i, count),
                            divided = i < count - 1,
                            onOpen = { openInstallment = due.progress.plan.id },
                            onRecord = { openInstallment = due.progress.plan.id },
                        )
                    }
                }
                dues?.let { DuesDoor(it, bandShape(rows.size, count), onOpenDues) }
            }

            if (budgets.isNotEmpty()) {
                Box(Modifier.onPlaced { budgetsTop.intValue = it.positionInParent().y.roundToInt() }) {
                    SectionLabel(FUTURE_BUDGETS_FA, top = top())
                }
                val caps = remember(budgets) { budgetsByUrgency(budgets) }
                caps.forEachIndexed { i, budget ->
                    if (budgetConflicts(budgets.map { it.goal }, budget.goal).isNotEmpty()) {
                        Text(
                            "بودجهٔ تکراری؛ بازش کن و سقفی که می‌خوای بمونه رو انتخاب کن.",
                            color = MaterialTheme.colorScheme.error,
                            fontSize = 12.sp,
                            modifier = Modifier.padding(vertical = Space.s),
                        )
                    }
                    BudgetCard(
                        budget,
                        shape = bandShape(i, caps.size),
                        divided = i < caps.size - 1,
                        onOpen = { editingBudget = budget.goal.id },
                    )
                }
            }

            if (goals.isNotEmpty()) {
                SectionLabel(FUTURE_GOALS_FA, top = top())
                val ordered = remember(goals) { goalsByUrgency(goals) }
                ordered.forEachIndexed { i, progress ->
                    GoalCard(
                        progress,
                        shape = bandShape(i, ordered.size),
                        divided = i < ordered.size - 1,
                        onOpen = { editingGoal = progress.goal.id },
                    )
                }
            }

            // Under the goals: both are what she is saving towards, one as a sum and one as a thing.
            if (wanted.isNotEmpty()) WishlistSection(wanted, rates, types, top = top(), onOpen = onOpenWanted)

            // Money that comes back, or has to go back. One door rather than a list: the people
            // have a page of their own.
            if (loanPeople > 0) {
                SectionLabel("طلب و بدهی", top = top())
                LoansDoor(loans, loanPeople, onOpenLoans)
            }

            Spacer(Modifier.height(Space.huge))
        }
    }

    if (choosing) {
        FutureAddSheet(onDismiss = { choosing = false }) { kind ->
            choosing = false
            when (kind) {
                FutureKind.INSTALLMENT -> addingInstallment = true
                FutureKind.CHEQUE -> addingCheque = true
                FutureKind.BUDGET -> addingBudget = true
                FutureKind.GOAL -> addingGoal = true
                FutureKind.WANTED -> onAddWanted()
                FutureKind.LOAN -> onAddLoan()
            }
        }
    }

    if (addingBudget) {
        BudgetSheet(
            choices = categoryChoices(categories, direction = "out").filter { it.id != CAT_TRANSFER },
            hasHousehold = hasHousehold,
            excludedFa = excludedFa,
            budgets = budgets.map { it.goal },
            units = installmentUnits,
            rates = rates,
            onSave = { category, period, cap, shared, unit, units ->
                addingBudget = false
                onAddBudget(category, period, cap, shared, unit, units)
            },
            onDismiss = { addingBudget = false },
        )
    }

    budgets.firstOrNull { it.goal.id == editingBudget }?.let { budget ->
        BudgetSheet(
            choices = emptyList(),
            hasHousehold = hasHousehold,
            excludedFa = excludedFa,
            budgets = budgets.map { it.goal },
            units = installmentUnits,
            rates = rates,
            onKeep = { onKeepBudget(budget.goal.id); editingBudget = null },
            onSave = { _, _, _, _, _, _ -> },
            onDismiss = { editingBudget = null },
            editing = budget,
            onUpdate = { period, cap, shared, unit, units ->
                editingBudget = null
                onEditBudget(budget.goal.id, period, cap, shared, unit, units)
            },
            onDelete = {
                editingBudget = null
                onDelete(budget.goal.id)
            },
        )
    }

    if (addingGoal) {
        GoalSheet(
            hasHousehold = hasHousehold,
            units = installmentUnits,
            rates = rates,
            onSave = { name, target, endsOn, shared, unit, units ->
                addingGoal = false
                onAddGoal(name, target, endsOn, shared, unit, units)
            },
            onDismiss = { addingGoal = false },
        )
    }

    goals.firstOrNull { it.goal.id == editingGoal }?.let { progress ->
        GoalSheet(
            hasHousehold = hasHousehold,
            units = installmentUnits,
            rates = rates,
            onSave = { _, _, _, _, _, _ -> },
            onDismiss = { editingGoal = null },
            editing = progress,
            onUpdate = { name, target, endsOn, shared, unit, units ->
                editingGoal = null
                onEditGoal(progress.goal.id, name, target, endsOn, shared, unit, units)
            },
            onDelete = {
                editingGoal = null
                onDelete(progress.goal.id)
            },
        )
    }

    if (addingInstallment) {
        InstallmentSheet(
            onSave = { name, payment, count, day, unit, units, rate, cycle, first ->
                addingInstallment = false
                onAddInstallment(name, payment, count, day, unit, units, rate, cycle, first)
            },
            onDismiss = { addingInstallment = false },
            units = installmentUnits,
            rates = rates,
        )
    }

    if (addingCheque) {
        ChequeSheet(
            accounts = bankAccounts,
            onSave = { name, amount, due, bank, received ->
                addingCheque = false
                onSaveCheque(null, name, amount, due, bank, received)
            },
            onDismiss = { addingCheque = false },
            onAddBank = { addingCheque = false; addingBank = true },
        )
    }

    if (addingBank) {
        AddBankSheet(
            taken = remember(bankAccounts) { bankAccounts.map { it.bank }.toSet() },
            onAdd = onAddBank,
            onDismiss = { addingBank = false },
        )
    }

    cheques.firstOrNull { it.id == editingCheque }?.let { cheque ->
        ChequeSheet(
            accounts = bankAccounts,
            editing = cheque,
            onSave = { name, amount, due, bank, received ->
                editingCheque = null
                onSaveCheque(cheque.id, name, amount, due, bank, received)
            },
            onDelete = {
                editingCheque = null
                onDelete(cheque.id)
            },
            onDismiss = { editingCheque = null },
        )
    }

    // By id, like the budget and goal sheets: every tap on a payment republishes the ledger, and
    // the rows have to move between the two lists under her finger rather than stay where they were.
    installments.firstOrNull { it.plan.id == openInstallment }?.let { progress ->
        InstallmentPaymentsSheet(
            progress,
            onChange = { entry, paid -> onInstallmentPayment(entry, progress.plan.id.takeIf { paid }) },
            onDelete = {
                openInstallment = null
                onDelete(progress.plan.id)
            },
            onDismiss = { openInstallment = null },
            payByHand = payByHand,
            onEdit = { openInstallment = null; editingInstallment = progress.plan.id },
        )
    }
    // Out of the form, saved or not, she is back on the plan's sheet she opened it from.
    installments.firstOrNull { it.plan.id == editingInstallment }?.let { progress ->
        InstallmentSheet(
            editing = progress,
            units = installmentUnits,
            rates = rates,
            onSave = { name, payment, count, day, unit, units, rate, cycle, first ->
                editingInstallment = null
                openInstallment = progress.plan.id
                onEditInstallment(progress.plan.id, name, payment, count, day, unit, units, rate, cycle, first)
            },
            onDismiss = { editingInstallment = null; openInstallment = progress.plan.id },
        )
    }
}

/** The tab before she has added anything ([EmptyHint]'s make): it names the button rather than repeating it. */
@Composable
private fun FutureEmpty() {
    Column(
        Modifier.fillMaxWidth().padding(top = Space.huge, bottom = Space.xxl),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        val ink = MaterialTheme.colorScheme.onPrimaryContainer
        Box(
            Modifier.size(84.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primaryContainer),
            contentAlignment = Alignment.Center,
        ) {
            Canvas(Modifier.size(40.dp)) { inset(3.dp.toPx()) { drawBudget(ink) } }
        }
        Spacer(Modifier.height(Space.xl))
        Text(
            FUTURE_EMPTY_TITLE_FA,
            fontSize = 22.sp,
            fontWeight = FontWeight.ExtraBold,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(Modifier.height(Space.s))
        Text(
            FUTURE_EMPTY_FA,
            fontSize = 15.sp,
            lineHeight = 25.sp,
            textAlign = TextAlign.Center,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/**
 * «چی اضافه می‌کنی؟» — the tab's one way to add, behind the title's «+ تازه»: every kind it holds as a
 * door to that kind's own sheet, each with the line that says what it is for.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FutureAddSheet(onDismiss: () -> Unit, onPick: (FutureKind) -> Unit) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column(
            Modifier
                .nestedScroll(SheetFlingGuard)
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.xl),
        ) {
            SheetTitle(FUTURE_ADD_FA)
            Spacer(Modifier.height(Space.l))
            FUTURE_CHOICES.forEachIndexed { i, choice ->
                DoorRow(
                    title = choice.title,
                    subtitle = choice.sub,
                    glyph = choice.glyph,
                    shape = bandShape(i, FUTURE_CHOICES.size),
                    divided = i < FUTURE_CHOICES.size - 1,
                    enabled = true,
                    // Played out before the next sheet comes in, or the two swap in one frame.
                    onClick = { scope.hideThen(sheetState) { onPick(choice.kind) } },
                )
            }
        }
    }
}

/**
 * A door out of the tab — تقویم سررسیدها, طلب و بدهی: the mark on the green disc, what is behind it,
 * the chevron (DESIGN.md § Actions). [lines] are its name or its figures; [sub] the quiet line under.
 */
@Composable
internal fun FutureDoor(glyph: CategoryGlyph, lines: List<String>, sub: String, shape: Shape, onOpen: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(Space.l),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(36.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primaryContainer),
            contentAlignment = Alignment.Center,
        ) { GlyphIcon(glyph, MaterialTheme.colorScheme.onPrimaryContainer, size = 20.dp) }
        Column(Modifier.padding(horizontal = Space.m).weight(1f)) {
            lines.forEach {
                Text(it, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
            }
            Text(
                sub,
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 2.dp),
            )
        }
        Icon(
            Icons.AutoMirrored.Rounded.KeyboardArrowRight,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/**
 * One row of a section's band: the group shape on the outer rows, square in between, a hairline
 * under everything but the last — the assets list's own construction, so «a band is one object»
 * means the same thing on every tab.
 *
 * [onOpen] is the whole card: the edit sheet is where every figure on it can be changed, and a
 * row-sized target needs no second button to be findable. The corner's «ویرایش» is the label on
 * that target, not a target of its own.
 */
@Composable
private fun BandCard(
    shape: Shape,
    divided: Boolean,
    modifier: Modifier = Modifier,
    onOpen: (() -> Unit)? = null,
    openLabel: String = "ویرایش",
    content: @Composable ColumnScope.() -> Unit,
) {
    val open = onOpen
    Box(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .then(
                if (open != null) {
                    Modifier.clickable(role = Role.Button, onClickLabel = openLabel, onClick = open)
                } else {
                    Modifier
                },
            ),
    ) {
        Column(Modifier.padding(Space.l), content = content)
        // Inset to where the text starts, and only between rows — a rule under the last one
        // would draw the band's own bottom edge twice.
        if (divided) {
            HorizontalDivider(
                color = MaterialTheme.colorScheme.outlineVariant,
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(start = Space.l),
            )
        }
    }
}

/**
 * Notifications are off and the screen has something it would otherwise have said out loud — the
 * one case where a screen has to admit it cannot do the thing it promised.
 *
 * Said once, with the fix on it, and never again once it is granted. Not an error colour: nothing
 * is broken and nothing about her money is wrong, the app has simply been told to stay quiet.
 *
 * The card is shared and the sentence is not, because the permission is one switch and the two
 * things behind it are not the same loss: a budget she cannot be warned about and a receipt she
 * will be filing from memory next week. Whichever screen she is standing on names its own.
 */
@Composable
internal fun NotifyBlockedCard(what: String, onAsk: () -> Unit) {
    BandCard(shape = RoundedCornerShape(Radius.group), divided = false) {
        Text(
            "اعلان‌ها خاموشن",
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Spacer(Modifier.height(Space.xs))
        Text(
            what,
            fontSize = 13.sp,
            lineHeight = 22.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(Space.s))
        PillButton("روشن کردن اعلان", onAsk, voice = ButtonVoice.PRIMARY)
    }
}

// ─────────────────────────── one budget ───────────────────────────

/**
 * One cap, and everything she can act on about it.
 *
 * The order is the order the question is asked in: which category, how much of it is gone, how much
 * is left against how long, and then — only when there is something to say — one sentence. The
 * figure leads with what was **spent**, not with what is left, because «۳۲ از ۵۰ میلیون» is the
 * shape every other figure in this app takes and because what is left is the thing the sentence
 * under the bar is for.
 *
 * The bar cannot overflow, which is why [BudgetProgress.overRial] exists: a bar drawn past its own
 * track is a bug on every other screen, so being over is said in words and in colour instead. The
 * percent beside it is *not* clamped — «۱۳۰٪» is exactly the number she needs.
 */
@Composable
private fun BudgetCard(budget: BudgetProgress, shape: Shape, divided: Boolean, onOpen: () -> Unit) {
    // A total has no category and therefore no hue of its own. `primary` rather than a colour
    // borrowed from the table: the roof is not one of the rooms, and giving it one of their
    // colours would put it in the same set the eye is scanning for a category.
    val hue = if (budget.total) MaterialTheme.colorScheme.primary else categoryHue(budget.categoryFa)
    // The one authored moment on the card: a receipt she has just refiled moves the bar rather
    // than replacing it, which is what makes the two screens read as one ledger. Both channels
    // animate together and everything tinted reads the animated value — a percentage that snaps
    // while the bar under it slides is two clocks on one card. A spring, so a second refile
    // landing mid-slide redirects the bar from wherever it is instead of restarting it.
    val share by animateFloatAsState(budget.share, Motion.settle(), label = "cap")
    val tone by animateColorAsState(
        budgetTone(budget.level),
        tween(Motion.medium, easing = Motion.enter),
        label = "capTone",
    )
    val note = budgetNoteFa(budget)
    val figure = budgetFigureFa(budget)
    // A cap in another unit: what it is in that unit, and its Toman today — or that there is no rate.
    val unitLine = budgetUnitFa(budget)

    // «ماهانه • مرداد» — the shape of the budget and the window it is measuring. Both, because
    // «ماهانه» alone does not say which month and «مرداد» alone does not say it comes back next
    // month. A third part only when there is a third fact: whose it is, and who set it.
    val subtitle = listOf(budget.period.everyFa, budget.window.fa, budgetScopeFa(budget))
        .filter { it.isNotEmpty() }
        .joinToString(" • ")

    BandCard(
        shape = shape,
        divided = divided,
        onOpen = onOpen,
        modifier = Modifier.semantics(mergeDescendants = true) {
            contentDescription = "${budget.categoryFa}، $subtitle: " +
                (if (budget.capRial != null) "$figure $moneyUnit، ${spokenFa(budgetShareFa(budget))}. " else "$figure. ") +
                budgetDaysLeftFa(budget) + ". " + (if (unitLine.isEmpty()) "" else "$unitLine. ") + note
        },
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            // The category's own mark on its own disc, exactly as the picker draws it — this card
            // is what that tap produced, and the mark is what says so without repeating the name.
            Box(
                Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(hue.copy(alpha = 0.18f)),
                contentAlignment = Alignment.Center,
            ) {
                if (budget.total) TotalMark(hue, size = 20.dp)
                else CategoryIcon(budget.categoryFa, hue, size = 20.dp)
            }
            Spacer(Modifier.width(Space.m))
            Column(Modifier.weight(1f).alignByBaseline()) {
                Text(
                    budget.categoryFa,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Text(
                    subtitle,
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            EditHint()
        }

        Spacer(Modifier.height(Space.m))
        Row(verticalAlignment = Alignment.Bottom) {
            // Steps down rather than wrapping, the same way both halves of the month band do.
            // «۲٫۹ میلیون از ۱ میلیون» broken over two lines puts the cap on a line of its own with
            // the percentage beside it, and the pair stops reading as one comparison — which is the
            // only thing this line is for.
            BasicText(
                text = bidi(figure),
                modifier = Modifier.weight(1f),
                maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = 14.sp, maxFontSize = 20.sp),
                style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.ExtraBold),
            )
            // No percent of a roof that has no Toman figure today — the line under the bar says why.
            if (budget.capRial != null) {
                Spacer(Modifier.width(Space.s))
                Text(
                    budgetShareFa(budget),
                    style = figureStyle(tone, FontWeight.ExtraBold),
                    fontSize = 16.sp,
                )
            }
        }

        Spacer(Modifier.height(Space.s))
        Box(
            Modifier
                .fillMaxWidth()
                .height(8.dp)
                .clip(RoundedCornerShape(4.dp))
                .background(MaterialTheme.colorScheme.surface),
        ) {
            Box(
                Modifier
                    .fillMaxWidth(share)
                    .fillMaxHeight()
                    .clip(RoundedCornerShape(4.dp))
                    .background(tone),
            )
        }

        Spacer(Modifier.height(Space.s))
        Text(
            budgetDaysLeftFa(budget),
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (unitLine.isNotEmpty()) {
            Spacer(Modifier.height(Space.xs))
            Text(
                unitLine,
                fontSize = 12.sp,
                lineHeight = 20.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (note.isNotEmpty()) {
            Spacer(Modifier.height(Space.xs))
            Text(
                note,
                fontSize = 13.sp,
                lineHeight = 22.sp,
                fontWeight = if (budget.over) FontWeight.Bold else FontWeight.Normal,
                color = if (budget.over) tone else MaterialTheme.colorScheme.onSurface,
            )
        }
        if (budget.partWindow) {
            // The one thing about a budget that could look like a mistake. The window is the whole
            // month either way — anything else would disagree with دخل و خرج — so a budget set on
            // the 20th opens at whatever the first nineteen days cost, and she is owed the sentence
            // that says so rather than left to work out why it started at 60%.
            Spacer(Modifier.height(Space.xs))
            Text(
                "از اول ${budget.window.fa} حساب شده، نه از روزی که بودجه رو گذاشتی.",
                fontSize = 12.sp,
                lineHeight = 20.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

// ─────────────────────────── one goal ───────────────────────────

@Composable
private fun GoalCard(progress: GoalProgress, shape: Shape, divided: Boolean, onOpen: () -> Unit) {
    val met = MaterialTheme.colorScheme.tertiary
    val tone = if (progress.done) met else MaterialTheme.colorScheme.primary
    // The same third fact a cap's subtitle carries, and blank for the same reason: a goal only
    // says whose it is once that distinguishes it from the one under it.
    val scope = when {
        progress.ownerName.isNotBlank() -> "خانوادگی • ${progress.ownerName}"
        progress.shared -> "خانوادگی"
        else -> ""
    }
    BandCard(shape = shape, divided = divided, onOpen = onOpen) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).alignByBaseline()) {
                Text(
                    progress.goal.nameFa,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                if (scope.isNotEmpty()) {
                    Text(
                        scope,
                        fontSize = 12.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            EditHint()
        }
        Spacer(Modifier.height(Space.s))
        // Steps down rather than wrapping, as the budget figure does: «۱٫۲ میلیارد از ۳۲ میلیارد»
        // split across two lines reads as two amounts rather than as one out of the other.
        BasicText(
            text = bidi(goalFigureFa(progress)),
            maxLines = 1,
            autoSize = TextAutoSize.StepBased(minFontSize = 14.sp, maxFontSize = 20.sp),
            style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.ExtraBold),
        )
        Spacer(Modifier.height(Space.s))
        // The days so far as a line, once there are two of them; a goal set today has only its bar.
        val kept = progress.kept
        if (kept != null && kept.size > 1) {
            GoalChart(progress, kept, tone)
        } else {
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(8.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(MaterialTheme.colorScheme.surface),
            ) {
                Box(
                    Modifier
                        .fillMaxWidth(progress.share)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(4.dp))
                        .background(tone),
                )
            }
        }
        // What progress is counted from, always. A goal set on the 28th opens at whatever the month
        // had already netted, which is the behaviour she wants — this month's saving counts — and is
        // indistinguishable from the app inventing a number unless it says which day it started.
        Spacer(Modifier.height(Space.s))
        Text(
            goalWindowFa(progress),
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        goalNoteFa(progress)?.let { (text, loud) ->
            Spacer(Modifier.height(Space.xs))
            Text(
                text,
                fontSize = 13.sp,
                lineHeight = 22.sp,
                fontWeight = if (loud) FontWeight.Bold else FontWeight.Normal,
                color = if (loud) tone else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        // Said whenever some of the figure is at today's rate, or it would pass for the day-by-day count.
        if (progress.units?.atToday == true) {
            Spacer(Modifier.height(Space.xs))
            Text(
                GOAL_AT_TODAY_FA,
                fontSize = 12.sp,
                lineHeight = 20.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** «از ۱ مرداد ۱۴۰۵», and the deadline where there is one. */
private fun goalWindowFa(progress: GoalProgress): String {
    val from = "از ${faDate(progress.goal.startsOn)}"
    val until = progress.goal.endsOn?.let { " تا ${faDate(it)}" }.orEmpty()
    return from + until
}

// ─────────────────────────── one installment ───────────────────────────

/**
 * A goal card's construction, read as a plan: what her links add up to out of the whole and what is
 * left, then three payments of it ([InstallmentWindow]) — the one just paid, the one due, the one after
 * — so where she stands in the run is on the card, not one sheet away. A bill has no whole and no run,
 * so no figure, no bar and no window: its name, what it costs a month, and the one sentence about this
 * month, [installmentNoteFa]. On a plan the window says what that sentence said about the next
 * payment, so the sentence stays only when the window cannot say it: more than one payment behind
 * (in ink, the sum of them), or paid off. Red is said once on a card, on the due row's countdown; a
 * bill, with no row, says it in its sentence. The bar is what is paid and is never red.
 *
 * The card opens on «پرداخت‌ها», not «ویرایش»: what she comes back to it for each month is to say
 * which transaction paid it, and the sheet behind it leads with that question. The due row opens the
 * same sheet ([onRecord]).
 */
@Composable
private fun InstallmentCard(
    progress: InstallmentProgress,
    today: Long,
    soonDays: Int,
    shape: Shape,
    divided: Boolean,
    onOpen: () -> Unit,
    onRecord: () -> Unit,
) {
    val ink = MaterialTheme.colorScheme.onSurface
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val window = installmentWindow(progress, today, soonDays)
    // Behind is said once in red, where it can be acted on: the due row's countdown. A bill has no row,
    // so its sentence carries the tone; on a plan the sentence stays in ink, and only while it adds a
    // sum the window cannot show — one payment behind is the due row and the monthly line already.
    val note = installmentNoteFa(progress, today)?.takeIf { (_, loud) ->
        window.isEmpty() || (loud && progress.overdueCount > 1)
    }
    BandCard(shape = shape, divided = divided, onOpen = onOpen, openLabel = "پرداخت‌ها") {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).alignByBaseline()) {
                Text(
                    progress.plan.nameFa,
                    fontWeight = FontWeight.Bold,
                    color = ink,
                )
                Text(installmentMonthlyFa(progress), fontSize = 12.sp, color = muted)
            }
            EditHint("پرداخت‌ها")
        }
        installmentPaidOfFa(progress)?.let { figure ->
            Spacer(Modifier.height(Space.m))
            // What is paid in ink, «از» the whole a step back: on a plan with nothing paid yet the
            // whole is not the news, and «۰ از ۲۴۰ دلار» set at one weight was the card's loudest line.
            val text = bidi(figure)
            val of = text.indexOf(" از ")
            BasicText(
                text = buildAnnotatedString {
                    append(text)
                    if (of >= 0) addStyle(SpanStyle(color = muted, fontWeight = FontWeight.SemiBold), of, text.length)
                },
                maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = 14.sp, maxFontSize = 20.sp),
                style = figureStyle(ink, FontWeight.ExtraBold),
            )
            Spacer(Modifier.height(Space.s))
            // What is paid, never red: being behind is the due row's to say, not the progress made.
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(8.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(MaterialTheme.colorScheme.surface),
            ) {
                Box(
                    Modifier
                        .fillMaxWidth(progress.share)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(4.dp))
                        .background(
                            if (progress.done) MaterialTheme.colorScheme.tertiary else MaterialTheme.colorScheme.primary,
                        ),
                )
            }
        }
        installmentLeftFa(progress)?.let {
            Spacer(Modifier.height(Space.s))
            Text(it, fontSize = 12.sp, color = muted)
        }
        note?.let { (text, loud) ->
            Spacer(Modifier.height(Space.xs))
            Text(
                text,
                fontSize = 13.sp,
                lineHeight = 22.sp,
                fontWeight = if (loud && window.isEmpty()) FontWeight.SemiBold else FontWeight.Normal,
                color = when {
                    !loud -> muted
                    window.isNotEmpty() -> ink
                    progress.done -> MaterialTheme.colorScheme.tertiary
                    else -> MaterialTheme.colorScheme.error
                },
            )
        }
        if (window.isNotEmpty()) {
            Spacer(Modifier.height(Space.m))
            InstallmentWindow(window, today, onRecord)
        }
    }
}

/**
 * A plan's three payments on its card ([installmentWindow]): the one just paid, quiet, «پرداخت شد»;
 * the one due, on the tonal pill's wash, its countdown in the calendar's tone; the one after, «بعدی». Each leads
 * with a mark in the app's one pen — the tick on a muted disc, the ring still open, a hairline ring —
 * and names itself as the schedule does, «قسط پانزدهم، ۱۲ مرداد».
 *
 * The due row is the card's one target of its own, and it is never a tick: it opens the payments sheet,
 * which leads with «کدوم تراکنش پرداخت … بود؟», where a transaction, or «نقدی یا از جای دیگه دادم»,
 * records it. A payment is a ledger row, linked; a tick here would count the same money twice.
 */
@Composable
private fun InstallmentWindow(rows: List<WindowPayment>, today: Long, onRecord: () -> Unit) {
    val ink = MaterialTheme.colorScheme.onSurface
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val wash = inkWash()
    // Wider than the card's text by the rows' own inset, so every mark stands in the name's column
    // and the due row's wash reaches a step past it on both sides, as a pressed row would.
    val bleed = Space.s
    Column(
        Modifier.layout { measurable, constraints ->
            val extra = (bleed * 2).roundToPx()
            val placeable = measurable.measure(
                constraints.copy(minWidth = constraints.minWidth + extra, maxWidth = constraints.maxWidth + extra),
            )
            layout(placeable.width - extra, placeable.height) { placeable.place(-extra / 2, 0) }
        },
        verticalArrangement = Arrangement.spacedBy(Space.xs),
    ) {
        rows.forEach { p ->
            val late = p.state == DueState.LATE
            // The due row says its day in the calendar's colour; the others stay quiet unless gone by.
            val tone = when {
                p.current -> dueTone(listOf(p.state))
                late -> MaterialTheme.colorScheme.error
                else -> muted
            }
            Row(
                Modifier
                    .fillMaxWidth()
                    .then(
                        // The tonal pill's wash, not the paper: it is an act, and the paper was a
                        // black slot in the card on the dark theme.
                        if (p.current) {
                            Modifier
                                .clip(RoundedCornerShape(Radius.field))
                                .background(wash)
                                .clickable(role = Role.Button, onClickLabel = "ثبت پرداختش", onClick = onRecord)
                                .heightIn(min = 48.dp)
                        } else {
                            Modifier.heightIn(min = 40.dp)
                        },
                    )
                    .padding(horizontal = bleed, vertical = Space.xs),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                WindowMark(p, tone)
                Spacer(Modifier.width(Space.m))
                Text(
                    buildAnnotatedString {
                        withStyle(
                            SpanStyle(
                                color = if (p.current) ink else muted,
                                fontWeight = if (p.current) FontWeight.Bold else FontWeight.Normal,
                            ),
                        ) { append("قسط ${faOrdinal(p.index + 1)}") }
                        withStyle(SpanStyle(color = muted, fontSize = 13.sp)) { append("، ${faDayMonth(p.day, today)}") }
                    },
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(Space.s))
                Text(
                    p.word,
                    fontSize = 13.sp,
                    fontWeight = when {
                        late -> FontWeight.Bold
                        p.current -> FontWeight.SemiBold
                        else -> FontWeight.Normal
                    },
                    color = tone,
                )
                if (p.current) {
                    Icon(
                        Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                        contentDescription = null,
                        tint = muted,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }
        }
    }
}

/** A window row's mark: paid, the tick on a muted disc; due, the ring still open, in its tone; after, a hairline. */
@Composable
private fun WindowMark(p: WindowPayment, tone: Color) {
    if (p.state == DueState.PAID) {
        val muted = MaterialTheme.colorScheme.onSurfaceVariant
        Box(
            Modifier
                .size(20.dp)
                .clip(CircleShape)
                .background(muted.copy(alpha = 0.16f)),
            contentAlignment = Alignment.Center,
        ) { CheckMark(muted, size = 14.dp, stroke = 1.8.dp) }
        return
    }
    val ring = if (p.current || p.state == DueState.LATE) tone else MaterialTheme.colorScheme.outline
    val width = if (p.current) 2.dp else 1.2.dp
    Canvas(Modifier.size(20.dp)) {
        drawCircle(ring, radius = (size.minDimension - width.toPx()) / 2, style = pen(width))
    }
}

/**
 * Every plan at once, above their cards: what leaves each month, what is left and until when, and
 * how this month's payments stand. Words on the page, not a card — it is the section's opening
 * sentence, and a card here would read as one more plan.
 */
@Composable
private fun InstallmentSummaryLines(summary: InstallmentSummary) {
    summary.monthlyRial?.let { monthly ->
        BasicText(
            text = bidi("ماهی ${faCompact(tomanOf(monthly))} $moneyUnit قسط"),
            maxLines = 1,
            autoSize = TextAutoSize.StepBased(minFontSize = 14.sp, maxFontSize = 20.sp),
            style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.ExtraBold),
        )
    }
    summary.leftRial?.let { left ->
        Text(
            "${faCompact(tomanOf(left))} $moneyUnit مونده، تا ${faDate(summary.lastDue)}",
            fontSize = 13.sp,
            lineHeight = 22.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    if (summary.dueThisMonth > 0) {
        Text(
            "این ماه ${faNumber(summary.paidThisMonth.toDouble())} از " +
                "${faNumber(summary.dueThisMonth.toDouble())} قسط پرداخت شده.",
            fontSize = 13.sp,
            lineHeight = 22.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

// ─────────────────────────── one cheque ───────────────────────────

/**
 * One cheque: who it is for, from which account, on which day and how far off that is, and — inside
 * the reminder's window — whether the account holds it, in words.
 *
 * It leads with the bank's logo where a budget leads with its category's disc: a cheque is the
 * account it draws on. One she was given leads with the account it goes into, or a cheque's own mark when
 * she did not say. The warning is the sentence in ink; the colour that confirms it is on the
 * countdown, which follows the date — amber, bold in error once the date has gone by uncovered.
 *
 * «پاس شد» sits on the card rather than in the sheet: it is the one thing she does with a cheque, and
 * a stray tap is taken back from the notice it leaves. An in-place act, so a 44dp pill ending the
 * figure's line.
 */
@Composable
private fun ChequeCard(
    cheque: Goal,
    warning: String?,
    today: Long,
    shape: Shape,
    divided: Boolean,
    onOpen: () -> Unit,
    onPass: () -> Unit,
) {
    val late = cheque.startsOn < today
    val tone = if (late) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.secondary
    BandCard(shape = shape, divided = divided, onOpen = onOpen) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            DueMark(cheque.categoryId.orEmpty())
            Spacer(Modifier.width(Space.m))
            Column(Modifier.weight(1f).alignByBaseline()) {
                Text(
                    chequeTitleFa(cheque),
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                // The countdown follows its date, as a row of the dues calendar says its state: the
                // figure's line belongs to «پاس شد». Toned, and bold, only while there is a warning.
                Text(
                    buildAnnotatedString {
                        chequeBankFa(cheque.categoryId, cheque.received)?.let { append("$it • ") }
                        append("${faDate(cheque.startsOn)}، ")
                        withStyle(
                            if (warning != null) SpanStyle(color = tone, fontWeight = FontWeight.Bold) else SpanStyle(),
                        ) { append(chequeWhenFa(cheque.startsOn, today)) }
                    },
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            EditHint()
        }
        Spacer(Modifier.height(Space.m))
        // «پاس شد» ends the figure's line, an in-place act's 44dp pill: full width, it was the card's
        // biggest thing, and a list of cheques read as a column of buttons.
        Row(verticalAlignment = Alignment.CenterVertically) {
            BasicText(
                text = bidi("${faCompact(tomanOf(cheque.targetRial), dec = 2)} $moneyUnit"),
                maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = 14.sp, maxFontSize = 20.sp),
                style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.ExtraBold),
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(Space.m))
            PillButton("پاس شد", onPass)
        }
        // The words in ink; the countdown above is the colour that confirms them.
        warning?.let {
            Spacer(Modifier.height(Space.xs))
            Text(
                it,
                fontSize = 13.sp,
                lineHeight = 22.sp,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
    }
}

/**
 * «ویرایش», the same size and place on every card — the word for what tapping the card does.
 *
 * Not a target of its own: the card already is one, row-sized, and a second focusable inside it
 * would be the same action announced twice. It replaced a «حذف» that sat here, one stray tap
 * from a list she scrolls; delete now lives inside the sheet this word leads to, behind the
 * same two-tap confirm the asset rows use.
 *
 * It sits on the name's line (the name's column takes `alignByBaseline` too): centred on a two-line
 * head it floated between the name and the line under it, belonging to neither.
 */
@Composable
private fun RowScope.EditHint(label: String = "ویرایش") {
    Text(
        label,
        fontSize = 12.sp,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.alignByBaseline().padding(horizontal = Space.s),
    )
}

/**
 * The mark a total wears: a ring drawn full.
 *
 * Not a glyph from [CategoryGlyph], and the omission is the point — that table is the app's
 * vocabulary for *kinds of spending*, and a seventeenth entry meaning «all of them» would sit in
 * the settings picker offering itself as a category's mark. Drawn here, in the tab set's own pen
 * ([pen]), so it belongs to the app without belonging to that list.
 *
 * A ring with its centre filled reads as a pie chart at 100% — the whole of something — which is
 * exactly what the card under it caps. The gap between the two is what keeps it from being a
 * plain disc, which would read as a bullet.
 */
@Composable
private fun TotalMark(tint: Color, size: Dp = 20.dp) {
    Canvas(Modifier.size(size)) {
        val radius = this.size.minDimension * 0.42f
        drawCircle(tint, radius, style = pen(1.6.dp))
        drawCircle(tint, radius * 0.5f)
    }
}

/**
 * «کل خرج» as a thing to pick — the roof, offered above the rooms.
 *
 * A full-width row and not a tile in [CategoryGrid], because the grid is seventeen answers to
 * «which category» and this is not one of them. Put in there it would have to be read to be told
 * apart from its neighbours, which is the one thing that grid is built so she never has to do.
 *
 * It wears the selected tile's own colours when chosen — `primary` filled, `onPrimary` ink — so
 * «this one» is said in the same colour here as it is three lines below.
 */
@Composable
private fun TotalChoice(selected: Boolean, onClick: () -> Unit) {
    val fill by animateColorAsState(
        if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant,
        tween(Motion.fast, easing = Motion.enter),
        label = "totalFill",
    )
    val ink by animateColorAsState(
        if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
        tween(Motion.fast, easing = Motion.enter),
        label = "totalInk",
    )
    val mark by animateColorAsState(
        if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.primary,
        tween(Motion.fast, easing = Motion.enter),
        label = "totalMark",
    )
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.field))
            .background(fill)
            .clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 64.dp)
            .padding(horizontal = Space.m, vertical = Space.s)
            .semantics {
                contentDescription = "$BUDGET_TOTAL_FA" + if (selected) "، انتخاب‌شده" else ""
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(36.dp)
                .clip(CircleShape)
                .background(mark.copy(alpha = 0.18f)),
            contentAlignment = Alignment.Center,
        ) {
            TotalMark(mark, size = 20.dp)
        }
        Spacer(Modifier.width(Space.m))
        Column(Modifier.weight(1f)) {
            Text(BUDGET_TOTAL_FA, fontWeight = FontWeight.Bold, color = ink)
            Text(
                "سقف روی همهٔ خرج‌ها با هم",
                fontSize = 12.sp,
                color = ink.copy(alpha = 0.75f),
            )
        }
    }
}

/**
 * «مال کیه؟» — the one question that decides both who sees a figure and whose spending counts.
 *
 * Two pills and a sentence, and the sentence is not decoration: the control's effect is invisible
 * — a record leaving the phone, a filter narrowing — so the only way she can know what she just
 * chose is to be told in words. See [budgetScopeNoteFa], which is where those words live so the
 * budget sheet and the goal sheet cannot drift into promising different things.
 *
 * Drawn only where there is a household to share with. See [BudgetScreen]'s `hasHousehold`.
 */
@Composable
private fun WhoseChoice(shared: Boolean, wasShared: Boolean, onChange: (Boolean) -> Unit) {
    SheetLabel("مال کیه؟")
    SegmentedChoice(
        options = listOf(false, true),
        selected = shared,
        label = { if (it) "خانوادگی" else "مال خودم" },
        onSelect = onChange,
    )
    Text(
        budgetScopeNoteFa(shared, wasShared),
        fontSize = 12.sp,
        lineHeight = 20.sp,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
            .padding(top = Space.s, start = Space.xs)
            // Announced when it changes, or the consequence of the pill she just pressed is the
            // one thing on this sheet TalkBack never says.
            .semantics { liveRegion = LiveRegionMode.Polite },
    )
}

// ─────────────────────────── making one ───────────────────────────

/**
 * A budget, in three answers: which category, how long, how much.
 *
 * In that order on purpose. The category is the only one of the three with no sensible default, so
 * it is asked first and the rest of the sheet stays out of the way until it is answered — and the
 * amount is asked last because a cap is a figure she picks *for* something, and typing it before
 * choosing the something is how she ends up budgeting the wrong category.
 *
 * There is no name field. A budget's name is its category, and asking for one again would be asking
 * her to type «رستوران و کافه» underneath the tile she just tapped.
 *
 * Editing is the same sheet with the first answer already given: the category is the budget's
 * identity, so it is shown rather than asked, and the period and the cap arrive filled in with
 * what she keeps now. Delete lives here too, behind the asset sheet's own two-tap confirm — the
 * rare destructive verb belongs inside the room, not on the door.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BudgetSheet(
    choices: List<Category>,
    /** Whether «مال کیه؟» is a real question here — see [BudgetScreen]. */
    hasHousehold: Boolean,
    /** What a total leaves out, named — see [budgetTotalNoteFa]. */
    excludedFa: List<String>,
    budgets: List<Goal>,
    /** What the cap can be stated in besides Toman — [installmentUnits]. Empty asks in Toman only. */
    units: List<AssetType> = emptyList(),
    rates: Map<String, Double> = emptyMap(),
    onKeep: () -> Unit = {},
    /** The cap in Rial today, then its unit and the amount in it (blank and 0 for Toman). */
    onSave: (Category?, BudgetPeriod, Long, Boolean, String, Double) -> Unit,
    onDismiss: () -> Unit,
    editing: BudgetProgress? = null,
    onUpdate: (BudgetPeriod, Long, Boolean, String, Double) -> Unit = { _, _, _, _, _ -> },
    onDelete: () -> Unit = {},
) {
    val guard = remember { SheetGuard() }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = guard::allows)
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, guard, then)

    var pickedId by rememberSaveable { mutableStateOf<String?>(null) }
    val picked = choices.firstOrNull { it.id == pickedId }
    // «کل خرج», which is a choice about *what* rather than a category, so it is its own piece of
    // state and not a synthetic row in [choices]. Picking either clears the other: a budget caps
    // one thing.
    var wantsTotal by rememberSaveable { mutableStateOf(false) }
    // What she keeps now while editing, and «مال خودم» on a new one — a figure starts out hers
    // and becomes the household's by her saying so, never the other way round.
    var shared by rememberSaveable { mutableStateOf(editing?.shared ?: false) }
    // A month, because that is what her salary, her rent and every bill she pays already run on.
    var period by rememberSaveable { mutableStateOf(editing?.period ?: BudgetPeriod.MONTH) }
    val row = editing?.goal
    val offered = remember(units, row) { unitsOffered(units, row) }
    // Blank for Toman, the default; otherwise a catalog id.
    var unit by rememberSaveable { mutableStateOf(row?.unitId ?: "") }
    val unitType = offered.firstOrNull { it.id == unit }
    // Toman, exactly what she typed to make it: a cap is stored in Rial but was never entered in
    // Rial, and a field pre-filled with ten times the number she knows is a typo she has to
    // notice before she can change anything else. A tenth only when there is one — cut off, a
    // re-save dropped that Rial. In a unit, the amount in it.
    var amount by rememberSaveable { mutableStateOf(row?.let(::amountFieldOf) ?: "") }
    val unitAmount = remember(amount, unitType) { unitAmountOf(amount, unitType) }
    val todayRial = remember(amount, unitType, rates) { todayRialOf(amount, unitType, unitAmount, rates) }
    val capRial = todayRial ?: souvenirRial(row, unit, unitAmount)
    val candidate = Goal(
        id = editing?.goal?.id.orEmpty(), nameFa = "", targetRial = capRial ?: 0,
        kind = GoalKind.CAP, categoryId = editing?.goal?.categoryId ?: picked?.id,
        period = period.id, startsOn = 0, createdAt = 0, updatedAt = 0, shared = shared,
    )
    val conflicts = budgetConflicts(budgets, candidate)
    val chosen = editing != null || wantsTotal || picked != null
    // Raised by a save tap that could not save: from then on every blank answer says so.
    var tried by remember { mutableStateOf(false) }

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        guard = guard,
        dirty = changedSinceOpen(pickedId, wantsTotal, shared, period, unit, amount),
    ) {
        Column(
            Modifier
                .nestedScroll(SheetFlingGuard)
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.l),
        ) {
            SheetTitle(if (editing != null) "ویرایش بودجه" else "بودجهٔ تازه")

            if (editing != null) {
                // Which budget this sheet is open on, said the way its own card says it: the
                // category's mark on its disc, then the name. Not a field — a cap on a different
                // category is a different budget, and the sentence under it says the way there.
                val hue =
                    if (editing.total) MaterialTheme.colorScheme.primary
                    else categoryHue(editing.categoryFa)
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.padding(top = Space.l),
                ) {
                    Box(
                        Modifier
                            .size(36.dp)
                            .clip(CircleShape)
                            .background(hue.copy(alpha = 0.18f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (editing.total) TotalMark(hue, size = 20.dp)
                        else CategoryIcon(editing.categoryFa, hue, size = 20.dp)
                    }
                    Spacer(Modifier.width(Space.m))
                    Text(
                        editing.categoryFa,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                }
                Text(
                    if (editing.total) budgetTotalNoteFa(excludedFa)
                    else "دسته‌اش عوض نمی‌شه — برای دستهٔ دیگه، بودجهٔ تازه بساز.",
                    fontSize = 12.sp,
                    lineHeight = 20.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = Space.s, start = Space.xs),
                )
            } else {
                SheetLabel("روی چی؟")
                // The roof above the rooms, and above them on the sheet too. A full-width row
                // rather than a seventeenth tile in the grid: it is not one of the categories,
                // and a cell among them would have to be read as one to be told apart.
                TotalChoice(
                    selected = wantsTotal,
                    onClick = {
                        wantsTotal = !wantsTotal
                        if (wantsTotal) pickedId = null
                    },
                )
                // Only once she has picked it, and before she has typed a figure: what a roof
                // leaves out is the one thing «کل خرج» does not say about itself, and it is
                // worth knowing while she is deciding the number rather than afterwards.
                if (wantsTotal) {
                    Text(
                        budgetTotalNoteFa(excludedFa),
                        fontSize = 12.sp,
                        lineHeight = 20.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = Space.s, start = Space.xs),
                    )
                }
                Spacer(Modifier.height(Space.m))
                if (choices.isNotEmpty()) {
                    CategoryGrid(
                        choices = choices,
                        selectedId = picked?.id,
                        onPick = {
                            pickedId = it.id
                            wantsTotal = false
                        },
                        selectedLabel = "انتخاب‌شده",
                    )
                }
                // The grid cannot flag itself the way a field does, so a refused save's words
                // live under it.
                if (tried && !chosen) MissingText("کل خرج یا یه دسته رو انتخاب کن.")
            }

            SheetLabel("هر چه مدت؟")
            SegmentedChoice(
                options = BudgetPeriod.entries.toList(),
                selected = period,
                label = { it.everyFa },
                onSelect = { period = it },
            )

            val unitWord = unitType?.let(::installmentUnitWordFa) ?: moneyUnit
            SheetLabel("سقف خرج، به $unitWord")
            if (offered.isNotEmpty()) UnitChoice(offered, unit) { unit = it }
            AmountField(
                value = amount,
                onValueChange = { amount = it },
                label = if (unitType == null) "مثلاً ۵ میلیون" else "مثلاً ۵۰۰",
                description = "سقف خرج به $unitWord",
                error = when {
                    amount.isBlank() && tried -> "سقفش رو بنویس."
                    amount.isNotBlank() && capRial == null -> "این عدد قابل خوندن نیست. فقط عدد وارد کن."
                    else -> null
                },
                // Spelled out, for the same reason every other amount field in the app spells
                // it out: digits are quick to scan and easy to misread by a factor of ten. In a
                // unit, its Toman today and that the roof moves with the rate.
                support = todayRial?.let {
                    if (unitType == null) faWordsToman(tomanOf(it)).orEmpty() else installmentUnitTodayFa(it)
                },
                // Clear of the chips: the field's label rides its top edge, and at a chip's own gap it
                // read as one more line of them.
                modifier = Modifier.padding(top = if (offered.isNotEmpty()) Space.xl else 0.dp),
            )

            if (hasHousehold) {
                WhoseChoice(shared, wasShared = editing?.shared == true) { shared = it }
            }

            if (chosen && conflicts.isNotEmpty()) {
                Text(
                    "برای همین دسته، دوره و افراد، بودجهٔ دیگه‌ای هست: " +
                        conflicts.joinToString("، ") { budgetCapFa(it) } + ". برای تغییر سقف، همون بودجه رو ویرایش کن.",
                    color = MaterialTheme.colorScheme.error,
                    fontSize = 13.sp,
                    modifier = Modifier
                        .padding(top = Space.m)
                        // Announced as it appears: it is why the save below will not save.
                        .semantics { liveRegion = LiveRegionMode.Polite },
                )
                if (editing != null && period == editing.period && shared == editing.shared) {
                    // Error ink: the way out of the clash deletes the other budgets. A block, as
                    // in the PWA: the label is a sentence and it answers the sheet as much as
                    // the save under it does.
                    ArmedButton(
                        "فقط سقف ${budgetCapFa(editing.goal)} بمونه؛ بودجه‌های تکراری حذف بشن",
                        "بودجه‌های تکراری پاک می‌شن؛ برای حذف دوباره بزن",
                        { close(onKeep) },
                        Modifier.fillMaxWidth().padding(top = Space.m),
                        block = true,
                    )
                }
            }
            Spacer(Modifier.height(Space.xl))
            // The delete beside the save, a gap between them and two taps of its own ([BinPair]).
            BinPair("حذف این بودجه", { close(onDelete) }.takeIf { editing != null }) {
                PillButton(
                    if (editing != null) "ذخیره تغییرات" else "ذخیره بودجه",
                    {
                        // Never dimmed — a dead button explains nothing — so a tap that cannot save
                        // raises the words under whatever is missing. Focus lets go first: the
                        // keyboard was covering them. A clash is already said above, in error ink.
                        focus.clearFocus()
                        tried = true
                        val cap = capRial ?: return@PillButton
                        if (!chosen || conflicts.isNotEmpty()) return@PillButton
                        val unitId = unitType?.id.orEmpty()
                        val inIt = unitAmount ?: 0.0
                        if (editing != null) {
                            close { onUpdate(period, cap, shared, unitId, inIt) }
                        } else {
                            close { onSave(picked.takeUnless { wantsTotal }, period, cap, shared, unitId, inIt) }
                        }
                    },
                    Modifier.fillMaxWidth(),
                    voice = ButtonVoice.PRIMARY,
                    block = true,
                )
            }
        }
    }
}

/**
 * A goal, in three answers: what for, how much, and by when.
 *
 * «تا کِی» is three lengths, «بی‌مهلت» and «تاریخ», and it is the field that turned this card from
 * a progress bar into a plan — [GoalProgress.perMonthRial] cannot exist without a deadline. The
 * lengths are one tap for an answer that is «۶ ماه» nine times out of ten; «تاریخ» opens the
 * cheque's eight-digit field for a deadline none of them fits, filled with the date already showing,
 * and a month's grid under it to pick the day from instead ([DayPicker]) — the two write one date.
 * «بی‌مهلت» is there because it is a real answer.
 *
 * Editing arrives on «تاریخ» holding the deadline she has, or on «بی‌مهلت»: the lengths measure
 * from today, so pre-selecting «۶ ماه» on a four-month-old goal would quietly move its deadline.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun GoalSheet(
    /** Whether «مال کیه؟» is a real question here — see [BudgetScreen]. */
    hasHousehold: Boolean,
    /** What the target can be stated in besides Toman — [installmentUnits]. Empty asks in Toman only. */
    units: List<AssetType> = emptyList(),
    rates: Map<String, Double> = emptyMap(),
    /** The target in Rial today, the deadline (null for none), then its unit and the amount in it. */
    onSave: (String, Long, Long?, Boolean, String, Double) -> Unit,
    onDismiss: () -> Unit,
    editing: GoalProgress? = null,
    onUpdate: (String, Long, Long?, Boolean, String, Double) -> Unit = { _, _, _, _, _, _ -> },
    onDelete: () -> Unit = {},
) {
    val guard = remember { SheetGuard() }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = guard::allows)
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, guard, then)

    var shared by rememberSaveable { mutableStateOf(editing?.shared ?: false) }
    var name by rememberSaveable { mutableStateOf(editing?.goal?.nameFa ?: "") }
    val row = editing?.goal
    val offered = remember(units, row) { unitsOffered(units, row) }
    // Blank for Toman, the default; otherwise a catalog id.
    var unit by rememberSaveable { mutableStateOf(row?.unitId ?: "") }
    val unitType = offered.firstOrNull { it.id == unit }
    // Toman, as in [BudgetSheet]: stored in Rial, never typed in it. In a unit, the amount in it.
    var amount by rememberSaveable { mutableStateOf(row?.let(::amountFieldOf) ?: "") }
    val today = tehranDay(System.currentTimeMillis())
    // Null is «تاریخ», the typed date. A new goal opens on «۶ ماه»; an edited one on what it has.
    var horizon by rememberSaveable {
        mutableStateOf(if (row == null) GoalHorizon.HALF else if (row.endsOn == null) GoalHorizon.OPEN else null)
    }
    var dateDigits by rememberSaveable { mutableStateOf(chequeDateDigits(row?.endsOn ?: GoalHorizon.HALF.endsOn(today)!!)) }
    val deadline = horizon.let { if (it != null) it.endsOn(today) else typedDeadline(dateDigits, today, row?.endsOn) }
    val dateError = when {
        horizon != null || deadline != null -> null
        parseChequeDate(dateDigits) == null -> "تاریخ رو هشت‌رقمی بنویس، مثل ۱۴۰۵/۰۹/۱۵."
        else -> "این روز گذشته."
    }
    val unitAmount = remember(amount, unitType) { unitAmountOf(amount, unitType) }
    val todayRial = remember(amount, unitType, rates) { todayRialOf(amount, unitType, unitAmount, rates) }
    val targetRial = todayRial ?: souvenirRial(row, unit, unitAmount)
    // Raised by a save tap that could not save, as in [BudgetSheet].
    var tried by remember { mutableStateOf(false) }

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        guard = guard,
        dirty = changedSinceOpen(shared, name, unit, amount, horizon, dateDigits),
    ) {
        Column(
            Modifier
                .nestedScroll(SheetFlingGuard)
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.l),
        ) {
            SheetTitle(if (editing != null) "ویرایش هدف" else "هدف تازه")

            SheetLabel("هدفت چیه؟")
            OutlinedTextField(
                value = name,
                onValueChange = { name = it.take(40) },
                label = { Text("مثلاً سفر، یا پیش‌پرداخت خونه") },
                singleLine = true,
                isError = tried && name.isBlank(),
                supportingText = if (tried && name.isBlank()) ({ FieldError("اسمش رو بنویس.") }) else null,
                shape = RoundedCornerShape(Radius.field),
                modifier = Modifier.fillMaxWidth(),
            )

            // «چقدر، به دلار» once she picks dollars: the label follows the unit.
            val unitWord = unitType?.let(::installmentUnitWordFa) ?: moneyUnit
            SheetLabel("چقدر، به $unitWord")
            if (offered.isNotEmpty()) UnitChoice(offered, unit) { unit = it }
            AmountField(
                value = amount,
                onValueChange = { amount = it },
                label = "مبلغ هدف",
                description = "مبلغ هدف به $unitWord",
                error = when {
                    amount.isBlank() && tried -> "مبلغش رو بنویس."
                    amount.isNotBlank() && targetRial == null -> "این عدد قابل خوندن نیست. فقط عدد وارد کن."
                    else -> null
                },
                support = todayRial?.let {
                    if (unitType == null) faWordsToman(tomanOf(it)).orEmpty() else installmentUnitTodayFa(it)
                },
                // Clear of the chips: the field's label rides its top edge, and at a chip's own gap it
                // read as one more line of them.
                modifier = Modifier.padding(top = if (offered.isNotEmpty()) Space.xl else 0.dp),
            )

            SheetLabel("تا کِی؟")
            SegmentedChoice(
                options = GoalHorizon.entries + null,
                selected = horizon,
                label = { it?.fa ?: "تاریخ" },
                onSelect = { horizon = it },
                fontSize = 14.sp,
            )
            if (horizon == null) {
                OutlinedTextField(
                    value = dateDigits,
                    onValueChange = { dateDigits = clockDigits(it).take(8) },
                    label = { Text("تاریخ مهلت") },
                    singleLine = true,
                    visualTransformation = ChequeDateMask,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    isError = dateError != null,
                    supportingText = dateError?.let { ({ FieldError(it) }) },
                    shape = RoundedCornerShape(Radius.field),
                    // Clear of the pills, as [AmountField] is of the unit chips: the label rides its top edge.
                    modifier = Modifier.fillMaxWidth().padding(top = Space.xl),
                )
                // Or off the calendar: a tapped day is written into the field, so both say one date.
                Spacer(Modifier.height(Space.m))
                DayPicker(parseChequeDate(dateDigits), today) { dateDigits = chequeDateDigits(it) }
            }
            // The deadline written out, so «۶ ماه» is never a length she has to convert into a
            // date in her head and a typed date's slipped digit shows — the answer she is about to
            // store is on screen before she stores it. The end of the month, not today plus ninety
            // days: [jalaliMonthsAheadEnd]. Unsaid while the typed date is not one; the field says why.
            if (dateError == null) {
                Text(
                    if (deadline == null) "بدون مهلت، هر وقت رسید." else "مهلت: ${faDate(deadline)}",
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = Space.s, start = Space.xs),
                )
            }
            Text(
                GOAL_COUNTING_FA,
                fontSize = 12.sp,
                lineHeight = 20.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = Space.s, start = Space.xs),
            )
            // In a unit, what «progress» means there: each day at its own rate. See `Goals.kt`.
            unitType?.let {
                Text(
                    goalUnitCountingFa(it),
                    fontSize = 12.sp,
                    lineHeight = 20.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = Space.xs, start = Space.xs),
                )
            }

            if (hasHousehold) {
                WhoseChoice(shared, wasShared = editing?.shared == true) { shared = it }
            }

            Spacer(Modifier.height(Space.xl))
            // The delete beside the save, a gap between them and two taps of its own ([BinPair]).
            BinPair("حذف این هدف", { close(onDelete) }.takeIf { editing != null }) {
                PillButton(
                    if (editing != null) "ذخیره تغییرات" else "ذخیره هدف",
                    {
                        // Never dimmed: a tap that cannot save says why, as [BudgetSheet]'s does.
                        focus.clearFocus()
                        tried = true
                        val target = targetRial ?: return@PillButton
                        if (name.isBlank() || dateError != null) return@PillButton
                        val unitId = unitType?.id.orEmpty()
                        val inIt = unitAmount ?: 0.0
                        if (editing != null) {
                            close { onUpdate(name.trim(), target, deadline, shared, unitId, inIt) }
                        } else {
                            close { onSave(name.trim(), target, deadline, shared, unitId, inIt) }
                        }
                    },
                    Modifier.fillMaxWidth(),
                    voice = ButtonVoice.PRIMARY,
                    block = true,
                )
            }
        }
    }
}

/**
 * A plan, in four answers: what for, how much each month, how many are left, and on which day — or,
 * for a bill, three, since a rent has no count to ask. The choice between the two leads the sheet
 * because it decides what the rest of it asks; the line under the day says what a bill means, that
 * it comes back until she deletes it. A bill is also asked how often ([BillCycle]), and one that is
 * not monthly its next date in the cheque's field, where a monthly one is asked the day.
 *
 * «چند قسط مونده؟» rather than the plan's full length, so a loan she is a year into is entered as
 * what is left of it — the app never saw the first year's payments and has nothing to link them to.
 * The day is a number rather than a picker for the reason [GoalSheet] gives, and the two dates it
 * implies are written out under it before she saves, so what she stores is on screen first.
 *
 * The amount can be in another unit — twenty dollars, a gram of gold — picked beside it from what
 * the catalog prices ([UnitChoice]); the line under it then says what that is in Toman
 * today, and that it moves with the rate.
 *
 * Editing ([editing]) is the same sheet filled in — [editedInstallment] keeps the plan's id, so its
 * links stay. The count is then the whole plan's; once a payment is linked the day is not asked and
 * the sheet says why; and a line under the amount says what the answers do to the whole and to
 * what is behind ([installmentEditFa]).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun InstallmentSheet(
    /**
     * Name, one payment in Rial today, the count or [NO_END], the day, the unit (blank for Toman), the
     * amount in it, the yearly rate in basis points (null for none, always for a bill), how often it
     * falls due, and the first date she typed when that is not monthly.
     */
    onSave: (String, Long, Int, Int, String, Double, Int?, BillCycle, Long?) -> Unit,
    onDismiss: () -> Unit,
    /**
     * Set when the plan is made from a payment she has just filed: the amount starts as that
     * payment's, the plan starts on its day, and the day of the month is not asked — it is the day
     * the money actually left. See [InstallmentLinkSheet].
     */
    fromPayment: LedgerEntry? = null,
    /** What the amount can be stated in besides Toman — [installmentUnits]. Empty asks in Toman only. */
    units: List<AssetType> = emptyList(),
    rates: Map<String, Double> = emptyMap(),
    /** The plan she is editing, as the screen behind shows it. The count saved is then the whole plan's. */
    editing: InstallmentProgress? = null,
) {
    val guard = remember { SheetGuard() }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = guard::allows)
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, guard, then)

    val today = remember { tehranDay(System.currentTimeMillis()) }
    val plan = editing?.plan
    val linked = editing?.links?.size ?: 0
    val offered = remember(units, plan) { unitsOffered(units, plan) }
    var name by rememberSaveable { mutableStateOf(plan?.nameFa ?: "") }
    // Blank for Toman, the default; otherwise a catalog id.
    var unit by rememberSaveable { mutableStateOf(plan?.unitId ?: "") }
    val unitType = offered.firstOrNull { it.id == unit }
    var amount by rememberSaveable {
        mutableStateOf(plan?.let(::amountFieldOf) ?: fromPayment?.txn?.amountRial?.let(::rialToField) ?: "")
    }
    var countText by rememberSaveable { mutableStateOf(plan?.let(::installmentCount)?.toString() ?: "") }
    var rateText by rememberSaveable { mutableStateOf(plan?.rateBp?.let { fieldNumber(it / 100.0) } ?: "") }
    var bill by rememberSaveable { mutableStateOf(plan?.isBill ?: false) }
    var cycle by rememberSaveable { mutableStateOf(plan?.cycle ?: BillCycle.MONTH) }
    val firstDue = fromPayment?.txn?.day
    // Once a payment is linked neither the first due nor the cycle moves, and the sheet says why.
    val locked = plan != null && linked > 0
    val every = if (bill) cycle else BillCycle.MONTH
    // «دهمِ هر ماه» does not say which month, so a bill that is not monthly is asked its date.
    val byDate = every != BillCycle.MONTH && firstDue == null && !locked
    var dateDigits by rememberSaveable { mutableStateOf(plan?.let { chequeDateDigits(it.startsOn) } ?: "") }
    val typedFirst = remember(dateDigits) { typedDeadline(dateDigits, today, plan?.startsOn) }.takeIf { byDate }
    // Today's day, because the likeliest moment to add a plan is the day a payment has just gone.
    var dayText by rememberSaveable { mutableStateOf(jalaliOf(plan?.startsOn ?: firstDue ?: today).day.toString()) }
    val unitAmount = remember(amount, unitType) { unitAmountOf(amount, unitType) }
    // In a unit, what one payment is in Toman today — the same arithmetic the plan is read with.
    val todayRial = remember(amount, unitType, rates) { todayRialOf(amount, unitType, unitAmount, rates) }
    val paymentRial = todayRial ?: souvenirRial(plan, unit, unitAmount)
    val count = remember(countText) { wholeIn(countText, 1..MAX_INSTALLMENTS) }
    // Blank is no rate; anything else has to be one.
    val rateBp = remember(rateText) { rateBpOf(rateText) }
    val rateBad = !bill && rateText.isNotBlank() && rateBp == null
    val dayOfMonth = if (byDate) typedFirst?.let { jalaliOf(it).day } else remember(dayText) { wholeIn(dayText, 1..31) }
    // Raised by a save tap that could not save, as in [BudgetSheet].
    var tried by remember { mutableStateOf(false) }
    val countBad = !bill && count == null && (tried || countText.isNotBlank())
    // Each linked payment paid a due the plan has to still have.
    val belowLinked = !bill && count != null && count < linked
    val rate = rateBp.takeIf { !bill && rateText.isNotBlank() }
    // While editing, the plan these answers make, read off the same links — null until they make one.
    val change = editing?.let { before ->
        val n = if (bill) NO_END else count
        if (n == null || paymentRial == null || dayOfMonth == null || rateBad) return@let null
        val edited = editedInstallment(
            before.plan, linked, name.ifBlank { before.plan.nameFa }, paymentRial, n, dayOfMonth, System.currentTimeMillis(),
            unitId = unitType?.id.orEmpty(), unitAmount = unitAmount ?: 0.0, rateBp = rate, cycle = every, firstDue = typedFirst,
        ) ?: return@let null
        installmentEditFa(before, installmentProgress(edited, before.links, before.payments, today, rates = rates))
    }

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        guard = guard,
        dirty = changedSinceOpen(name, unit, amount, countText, rateText, bill, dayText, cycle, dateDigits),
    ) {
        Column(
            Modifier
                .nestedScroll(SheetFlingGuard)
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.l),
        ) {
            SheetTitle(
                when {
                    plan != null -> if (bill) "ویرایش خرج ثابت" else "ویرایش قسط"
                    bill -> "خرج ثابت تازه"
                    else -> "قسط تازه"
                }
            )
            SegmentedChoice(
                options = listOf(false, true),
                selected = bill,
                label = { if (it) "خرج ثابت" else "قسط" },
                onSelect = { bill = it },
                modifier = Modifier.padding(top = Space.m),
            )

            SheetLabel(if (bill) "خرجِ چی؟" else "قسطِ چی؟")
            OutlinedTextField(
                value = name,
                onValueChange = { name = it.take(40) },
                // A fixed cost's examples are the words under the field, one tap each.
                label = if (bill) null else ({ Text("مثلاً گوشی، یا وام خونه") }),
                singleLine = true,
                isError = tried && name.isBlank(),
                supportingText = if (tried && name.isBlank()) ({ FieldError("اسمش رو بنویس.") }) else null,
                shape = RoundedCornerShape(Radius.field),
                modifier = Modifier.fillMaxWidth(),
            )
            if (bill) SuggestionStrip(billNameSuggestions(name), "نوشتن همین اسم") { name = it }

            if (bill && !locked) {
                SheetLabel("هر چند وقت یه بار؟")
                ChipChoice(options = BillCycle.entries, selected = cycle, label = { it.fa }, onSelect = { cycle = it })
            }

            val unitWord = unitType?.let(::installmentUnitWordFa) ?: moneyUnit
            val each = if (bill) every.each else "هر قسط"
            SheetLabel("$each چقدره، به $unitWord")
            if (offered.isNotEmpty()) UnitChoice(offered, unit) { unit = it }
            AmountField(
                value = amount,
                onValueChange = { amount = it },
                label = "مبلغ $each",
                description = "مبلغ $each به $unitWord",
                error = when {
                    amount.isBlank() && tried -> "مبلغش رو بنویس."
                    amount.isNotBlank() && paymentRial == null -> "این عدد قابل خوندن نیست. فقط عدد وارد کن."
                    else -> null
                },
                support = todayRial?.let {
                    if (unitType == null) faWordsToman(tomanOf(it)).orEmpty() else installmentUnitTodayFa(it)
                },
                // Clear of the chips: the field's label rides its top edge, and at a chip's own gap it
                // read as one more line of them.
                modifier = Modifier.padding(top = if (offered.isNotEmpty()) Space.xl else 0.dp),
            )
            // What the edit does to the whole and to what is behind: the amount counts for every due.
            change?.let {
                Text(
                    it,
                    fontSize = 13.sp,
                    lineHeight = 22.sp,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.padding(top = Space.xs, start = Space.xs),
                )
            }

            if (!bill) {
                val countAsk = when {
                    plan != null -> "کلاً چند قسطه؟"
                    firstDue != null -> "چند قسط، با همین یکی؟"
                    else -> "چند قسط مونده؟"
                }
                SheetLabel(countAsk)
                AmountField(
                    value = countText,
                    onValueChange = { countText = it.take(4) },
                    description = countAsk,
                    keyboardType = KeyboardType.Number,
                    // The range names the fix for a blank count as well as a wrong one.
                    error = when {
                        countBad -> "یه عدد بین ۱ و ${faNumber(MAX_INSTALLMENTS.toDouble())} بنویس."
                        belowLinked -> installmentBelowLinkedFa(linked)
                        else -> null
                    },
                    support = when {
                        plan != null -> "از اولین سررسید تا آخری، با اونایی که دادی."
                        firstDue != null -> "همین پرداخت می‌شه قسط اول؛ قسط‌های قبلش رو نشمار."
                        else -> "اگه چندتاش رو قبلاً دادی، فقط باقی‌مونده‌ها رو بشمار."
                    },
                )
                InstallmentRateField(rateText, { rateText = it }, rateBad, todayRial, count, rateBp)
            }

            // Once a payment is linked the day is the first due's, and the line under the dates says why.
            if (byDate) {
                SheetLabel(if (plan != null) "اولین سررسیدش کِیه؟" else "سررسید بعدیش کِیه؟")
                val dateError = when {
                    typedFirst != null || (dateDigits.isEmpty() && !tried) -> null
                    parseChequeDate(dateDigits) == null -> "تاریخ رو هشت‌رقمی بنویس، مثل ۱۴۰۵/۰۹/۱۵."
                    else -> "این روز گذشته."
                }
                OutlinedTextField(
                    value = dateDigits,
                    onValueChange = { dateDigits = clockDigits(it).take(8) },
                    label = { Text("مثلاً ۱۴۰۵/۰۹/۱۵") },
                    singleLine = true,
                    visualTransformation = ChequeDateMask,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    isError = dateError != null,
                    supportingText = dateError?.let { ({ FieldError(it) }) },
                    shape = RoundedCornerShape(Radius.field),
                    modifier = Modifier.fillMaxWidth(),
                )
            } else if (firstDue == null && !locked) {
                SheetLabel("چندمِ هر ماه سررسیده؟")
                AmountField(
                    value = dayText,
                    onValueChange = { dayText = it.take(2) },
                    keyboardType = KeyboardType.Number,
                    // Its words are the line under it, «یه روز بین ۱ و ۳۱.», whenever the day is
                    // not one.
                    isError = dayOfMonth == null && (tried || dayText.isNotBlank()),
                )
            } else if (locked) {
                SheetLabel("سررسیدها")
            }
            // The two dates the answers imply, so a wrong count or day is caught before it is saved.
            val first = when {
                firstDue != null -> firstDue
                byDate -> typedFirst
                plan != null -> dayOfMonth?.let { editedFirstDue(plan, linked, it) }
                else -> dayOfMonth?.let { firstInstallmentDue(it, today) }
            }
            // A typed date that is not one says so in its own field.
            if (first != null || !byDate) Text(
                when {
                    first == null -> "یه روز بین ۱ و ۳۱."
                    bill -> billDatesFa(first, every)
                    count == null -> "اولین سررسید: ${faDate(first)}"
                    else -> "اولین سررسید ${faDate(first)}، آخری ${faDate(jalaliMonthsAfter(first, count - 1))}."
                },
                fontSize = 12.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier
                    .padding(top = Space.s, start = Space.xs)
                    // Announced only while it is the day's refusal; the dates change with every
                    // digit of the count and would chatter.
                    .semantics { if (first == null) liveRegion = LiveRegionMode.Polite },
            )
            if (locked) {
                Text(
                    installmentLockedFa(bill),
                    fontSize = 12.sp,
                    lineHeight = 20.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = Space.xs, start = Space.xs),
                )
            }

            Spacer(Modifier.height(Space.xl))
            PillButton(
                when {
                    plan != null -> "ذخیره تغییرات"
                    bill -> "ذخیره خرج ثابت"
                    else -> "ذخیره قسط"
                },
                {
                    // Never dimmed: a tap that cannot save says why, as [BudgetSheet]'s does.
                    focus.clearFocus()
                    tried = true
                    val payment = paymentRial ?: return@PillButton
                    val n = if (bill) NO_END else count ?: return@PillButton
                    val day = dayOfMonth ?: return@PillButton
                    if (name.isBlank() || rateBad || belowLinked) return@PillButton
                    close { onSave(name.trim(), payment, n, day, unitType?.id.orEmpty(), unitAmount ?: 0.0, rate, every, typedFirst) }
                },
                Modifier.fillMaxWidth(),
                voice = ButtonVoice.PRIMARY,
                block = true,
            )
        }
    }
}

/**
 * The optional yearly rate: what leaving it empty means while it is empty, and once it and the
 * answers above it are in, the loan they imply ([installmentImpliedFa]) — a mistyped rate shows here,
 * before it is saved, as a wrong count shows in the dates under the day.
 */
@Composable
private fun InstallmentRateField(
    text: String,
    onText: (String) -> Unit,
    bad: Boolean,
    paymentRial: Long?,
    count: Int?,
    rateBp: Int?,
) {
    SheetLabel("سود سالانه، چند درصد؟")
    AmountField(
        value = text,
        onValueChange = { onText(it.take(6)) },
        label = "مثلاً ۲۳ یا ۲۳٫۵",
        description = "سود سالانه به درصد",
        error = if (bad) "یه درصد بین ۰ و ۱۰۰ بنویس، تا دو رقم اعشار." else null,
        support = when {
            text.isBlank() -> "اختیاریه. خالی بمونه، سود و اصل قسط‌ها جدا حساب نمی‌شه؛ برای قرض‌الحسنه ۰ بنویس."
            paymentRial != null && count != null && rateBp != null -> installmentImpliedFa(paymentRial, count, rateBp)
            else -> null
        },
    )
}

/**
 * The units a sheet offers for [row]: [units], and the row's own unit when it has no price today —
 * dropped from the chips, the amount would be read as Toman and twenty dollars saved as twenty Toman.
 */
internal fun unitsOffered(units: List<AssetType>, row: Goal?): List<AssetType> =
    if (row == null || !row.inUnit || units.any { it.id == row.unitId }) units
    else units + resolveType(row.unitId, emptyMap<String, AssetType>())

/** What a sheet's amount field opens with on [row]: its amount in its unit, or its Toman. */
internal fun amountFieldOf(row: Goal): String = if (row.inUnit) fieldNumber(row.unitAmount) else rialToField(row.targetRial)

/** The field's amount in [unitType], when a unit is picked and the field holds an amount. */
internal fun unitAmountOf(amount: String, unitType: AssetType?): Double? =
    parseAmount(amount)?.takeIf { unitType != null && it > 0.0 && it.isFinite() }

/** The field in Rial today: Toman as typed, or [unitAmount] at today's rate — [rialAt], the one arithmetic. */
internal fun todayRialOf(amount: String, unitType: AssetType?, unitAmount: Double?, rates: Map<String, Double>): Long? =
    if (unitType == null) tomanFieldToRial(amount) else unitAmount?.let { rialAt(it, rates[unitType.id]) }

/**
 * Edited in [row]'s own unit with no price today: the Rial it was saved at, which on a row in a unit
 * is only ever a souvenir — no figure reads it — so the edit can still be saved.
 */
internal fun souvenirRial(row: Goal?, unit: String, unitAmount: Double?): Long? =
    row?.targetRial?.takeIf { unitAmount != null && row.inUnit && unit == row.unitId }

/**
 * What an amount is in — a plan's payment, a goal's target, a cap: Toman first, then the units bills
 * are paid in ([INSTALLMENT_UNIT_CHIPS]) as chips, and «واحد دیگه» for the rest of what the catalog
 * prices — a search, the asset picker's own match ([matchesSearch]), because the coins alone run to
 * hundreds. A unit picked from the search joins the chips, chosen.
 */
@Composable
private fun UnitChoice(units: List<AssetType>, selected: String, onSelect: (String) -> Unit) {
    var searching by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    val shown = remember(units, selected) { installmentUnitChips(units, selected) }
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(Space.s),
        verticalArrangement = Arrangement.spacedBy(Space.s),
    ) {
        Chip(moneyUnit, selected.isBlank()) { onSelect("") }
        shown.forEach { type -> Chip(type.fa, type.id == selected) { onSelect(type.id) } }
        Chip("واحد دیگه", searching) { searching = !searching }
    }
    if (!searching) return
    OutlinedTextField(
        value = query,
        onValueChange = { query = it },
        singleLine = true,
        placeholder = { Text("جستجو...") },
        shape = RoundedCornerShape(Radius.field),
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = Space.m)
            .semantics { contentDescription = "جستجوی واحد" },
    )
    val found = remember(units, query) { installmentUnitSearch(units, query) }
    if (found.isEmpty()) {
        if (query.isNotBlank()) Text(
            "برای «${bidi(query.trim())}» چیزی پیدا نشد. اسم انگلیسی یا نمادش رو هم امتحان کن.",
            fontSize = 13.sp,
            lineHeight = 22.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(top = Space.s),
        )
        return
    }
    FlowRow(
        Modifier
            .fillMaxWidth()
            .padding(top = Space.s),
        horizontalArrangement = Arrangement.spacedBy(Space.s),
        verticalArrangement = Arrangement.spacedBy(Space.s),
    ) {
        found.forEach { type ->
            Chip(type.fa, type.id == selected) {
                onSelect(type.id)
                searching = false
                query = ""
            }
        }
    }
}

/** «۱۴۰۵۰۹۱۵» drawn as «۱۴۰۵/۰۹/۱۵» — the date as the cheque has it printed. */
private val ChequeDateMask = digitsMask('/', 4, 6)

/**
 * A cheque, in four answers: how much, the date on it, the account it draws on, and — if she likes —
 * who or what it is for. Over them, whether she wrote it or was given it: one she was given is asked
 * who it is from, and its account only if she knows it, so it needs no account here at all.
 *
 * The date is typed as it is printed on the cheque and written out under the field before she saves,
 * [InstallmentSheet]'s day-of-month arrangement: a picker stepping a day at a time is the wrong tool
 * for a date three months out, and a cheque's date is exact. The accounts are the ones the bank
 * accounts sheet lists, because the balance the warning reads is theirs.
 *
 * Editing is the same sheet filled in, with delete under it behind the two-tap confirm.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChequeSheet(
    accounts: List<BankAccount>,
    /** Who for, the amount in Rial, the day, the bank — blank on a received one that names none — and whether it is received. */
    onSave: (String, Long, Long, String, Boolean) -> Unit,
    onDismiss: () -> Unit,
    editing: Goal? = null,
    onDelete: () -> Unit = {},
    /** Opens the add-a-bank-by-hand sheet, for a new cheque with no account to draw it on. */
    onAddBank: () -> Unit = {},
) {
    val guard = remember { SheetGuard() }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = guard::allows)
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, guard, then)

    var amount by rememberSaveable { mutableStateOf(editing?.let { rialToField(it.targetRial) } ?: "") }
    var dateDigits by rememberSaveable { mutableStateOf(editing?.let { chequeDateDigits(it.startsOn) } ?: "") }
    var received by rememberSaveable { mutableStateOf(editing?.received ?: false) }
    // The only account there is, when there is only one.
    var bank by rememberSaveable { mutableStateOf(if (editing != null) editing.categoryId else accounts.singleOrNull()?.bank) }
    var name by rememberSaveable { mutableStateOf(editing?.nameFa ?: "") }
    val amountRial = remember(amount) { tomanFieldToRial(amount) }
    val due = remember(dateDigits) { parseChequeDate(dateDigits) }
    // An account forgotten since the cheque was written stays offered, or editing would lose it.
    val banks = (accounts.map { it.bank } + listOfNotNull(editing?.categoryId)).distinct()
    // Raised by a save tap that could not save, as in [BudgetSheet].
    var tried by remember { mutableStateOf(false) }
    val dateBad = due == null && (tried || dateDigits.isNotEmpty())

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        guard = guard,
        dirty = changedSinceOpen(amount, dateDigits, bank, name, received),
    ) {
        Column(
            Modifier
                .nestedScroll(SheetFlingGuard)
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.l),
        ) {
            SheetTitle(if (editing != null) "ویرایش چک" else "چک تازه")
            SegmentedChoice(
                options = listOf(false, true),
                selected = received,
                label = { if (it) "چکی که گرفتم" else "چکی که دادم" },
                onSelect = { received = it },
            )

            // No account to draw on: every field would end at a save that demands one, so the
            // sheet offers the one thing that unblocks it instead. One she was given demands none.
            if (editing == null && !received && banks.isEmpty()) {
                Text(
                    "چک از یه حساب بانکی کشیده می‌شه و هنوز حسابی اینجا نیست. با اولین پیامک بانک خودش میاد، یا همین حالا دستی اضافه‌اش کن.",
                    fontSize = 14.sp,
                    lineHeight = 23.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = Space.s),
                )
                Spacer(Modifier.height(Space.xl))
                PillButton(
                    "اضافه کردن بانک",
                    { close(onAddBank) },
                    Modifier.fillMaxWidth(),
                    voice = ButtonVoice.PRIMARY,
                    block = true,
                )
                return@Column
            }

            SheetLabel("چقدر، به $moneyUnit")
            AmountField(
                value = amount,
                onValueChange = { amount = it },
                label = "مبلغ چک",
                description = "مبلغ چک به $moneyUnit",
                error = when {
                    amount.isBlank() && tried -> "مبلغش رو بنویس."
                    amount.isNotBlank() && amountRial == null -> "این عدد قابل خوندن نیست. فقط عدد وارد کن."
                    else -> null
                },
                support = amountRial?.let { faWordsToman(tomanOf(it)).orEmpty() },
            )

            SheetLabel("سررسیدش کِیه؟")
            OutlinedTextField(
                value = dateDigits,
                onValueChange = { dateDigits = clockDigits(it).take(8) },
                label = { Text("مثلاً ۱۴۰۵/۰۹/۱۵") },
                singleLine = true,
                visualTransformation = ChequeDateMask,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                isError = dateBad,
                // The date written out, so a slipped digit is caught before it is saved.
                supportingText = when {
                    due != null -> ({ Text(faWeekdayDate(due)) })
                    dateBad -> ({ FieldError("تاریخ رو هشت‌رقمی بنویس، مثل ۱۴۰۵/۰۹/۱۵.") })
                    else -> null
                },
                shape = RoundedCornerShape(Radius.field),
                modifier = Modifier.fillMaxWidth(),
            )

            // Optional for one she was given, so with no account here there is nothing to ask.
            if (!received || banks.isNotEmpty()) {
                SheetLabel(if (received) "اگه می‌دونی، می‌ره به کدوم حساب؟" else "از کدوم حساب؟")
            }
            if (banks.isEmpty()) {
                if (!received) Text(
                    "هنوز حساب بانکی‌ای نداریم؛ با اولین پیامک بانک، حسابش اینجا میاد.",
                    fontSize = 13.sp,
                    lineHeight = 22.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                FlowRow(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(Space.s),
                    verticalArrangement = Arrangement.spacedBy(Space.s),
                ) {
                    banks.forEach { b ->
                        Chip(bankNameOf(b), bank == b, lead = { BankLogo(b, size = 24.dp) }) {
                            bank = b.takeIf { !received || bank != b }
                        }
                    }
                }
            }
            if (tried && bank == null && !received) MissingText("حسابش رو انتخاب کن.")

            SheetLabel(if (received) "از کی؟" else "برای کی یا چی؟")
            OutlinedTextField(
                value = name,
                onValueChange = { name = it.take(40) },
                label = { Text(if (received) "اختیاری؛ مثلاً آقای رضایی" else "اختیاری؛ مثلاً اجاره") },
                singleLine = true,
                shape = RoundedCornerShape(Radius.field),
                modifier = Modifier.fillMaxWidth(),
            )
            if (received) {
                Text(
                    CHEQUE_RECEIVED_NOTE_FA,
                    fontSize = 13.sp,
                    lineHeight = 22.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = Space.m),
                )
            }

            Spacer(Modifier.height(Space.xl))
            // The delete beside the save, a gap between them and two taps of its own ([BinPair]).
            BinPair("حذف این چک", { close(onDelete) }.takeIf { editing != null }) {
                PillButton(
                    if (editing != null) "ذخیره تغییرات" else "ذخیره چک",
                    {
                        // Never dimmed: a tap that cannot save says why, as [BudgetSheet]'s does.
                        focus.clearFocus()
                        tried = true
                        val rial = amountRial ?: return@PillButton
                        val day = due ?: return@PillButton
                        if (bank == null && !received) return@PillButton
                        close { onSave(name.trim(), rial, day, bank.orEmpty(), received) }
                    },
                    Modifier.fillMaxWidth(),
                    voice = ButtonVoice.PRIMARY,
                    block = true,
                )
            }
        }
    }
}

/** A whole number within [range] in whatever digits she typed, or null. */
private fun wholeIn(text: String, range: IntRange): Int? =
    parseAmount(text)
        ?.takeIf { it % 1.0 == 0.0 && it >= range.first && it <= range.last }
        ?.toInt()

/**
 * The manual sheet filled in for a plan's payment ([installmentPayPrefill]), saving with the link;
 * [back] is the way back to the plan's sheet, saved or not. Built where the ledger's categories and
 * notes are at hand, in Ui.kt, so each host of [InstallmentPaymentsSheet] passes one thing along.
 */
typealias PayByHand = @Composable (progress: InstallmentProgress, back: () -> Unit) -> Unit

/**
 * Which transactions paid this plan, and the doors to editing it ([InstallmentSheet]) and deleting it.
 *
 * One order from every door — the card, its due row, the calendar: the question that records the
 * due still open ([PaymentPicker]), the payments she has linked, then the plan's schedule. The
 * picker leads because recording a payment is what the sheet is opened for; it is a few rows tall,
 * so the schedule is a flick away and never behind a wall. Two lists of the same row: a tap moves
 * one from «could be» to «linked», and back. Cash has no message, so «نقدی یا از جای دیگه دادم»
 * opens the manual sheet filled in for this payment, in this sheet's place: saved, the row is in
 * دفتر like any other and already ticked here; backed out of, nothing is written and she is back on
 * the plan. No figure typed twice.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun InstallmentPaymentsSheet(
    progress: InstallmentProgress,
    onChange: (LedgerEntry, Boolean) -> Unit,
    onDelete: () -> Unit,
    onDismiss: () -> Unit,
    payByHand: PayByHand,
    /** Opens the plan's own form, its answers filled in. */
    onEdit: () -> Unit,
) {
    var paying by rememberSaveable(progress.plan.id) { mutableStateOf(false) }
    if (paying) {
        payByHand(progress) { paying = false }
        return
    }

    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, then)
    val today = rememberTehranDay()
    val focus = LocalFocusManager.current
    var query by rememberSaveable(progress.plan.id) { mutableStateOf("") }
    var allPaid by rememberSaveable(progress.plan.id) { mutableStateOf(false) }

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column(
            Modifier
                .nestedScroll(SheetFlingGuard)
                .navigationBarsPadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.l),
        ) {
            SheetTitle(progress.plan.nameFa)
            Text(
                "${installmentMonthlyFa(progress)}، از ${faDate(progress.plan.startsOn)} " +
                    (progress.plan.endsOn?.let { "تا ${faDate(it)}" } ?: "به بعد"),
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )

            paymentHead(progress, today)?.let { head ->
                PaymentPicker(
                    progress = progress,
                    head = head,
                    today = today,
                    query = query,
                    onQuery = { query = it },
                    // Ticked, the question has moved on to the next due: the words that found this
                    // row are done, and the keyboard is off the list it just landed in.
                    onLink = { entry ->
                        query = ""
                        focus.clearFocus()
                        onChange(entry, true)
                    },
                    onPayByHand = { paying = true },
                )
            }

            if (progress.payments.isNotEmpty() || progress.olderRial > 0L) {
                SheetLabel("پرداخت‌هایی که وصل کردی")
                val shown = if (allPaid) progress.payments else progress.payments.take(PAYMENTS_SHOWN)
                paymentLines(shown, null, today).forEach { line ->
                    PaymentRow(line, paid = true) { onChange(line.entry, it) }
                }
                val rest = progress.payments.size - shown.size
                if (rest > 0) {
                    PillButton(paymentsOlderFa(rest), { allPaid = true }, Modifier.padding(top = Space.xs))
                }
                if (progress.olderRial > 0L) {
                    Text(
                        "${faCompact(tomanOf(progress.olderRial))} $moneyUnit هم از پرداخت‌های قدیمی‌تری " +
                            "حساب شده که دیگه توی دفتر نیستن.",
                        fontSize = 12.sp,
                        lineHeight = 20.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = Space.xs),
                    )
                }
            }

            InstallmentSchedule(progress, today)
            InstallmentLoanLines(progress)

            SheetActs(
                listOf(Act(if (progress.plan.isBill) "ویرایش خرج ثابت" else "ویرایش قسط", ActGlyph.PENCIL) { close(onEdit) }),
                if (progress.plan.isBill) "حذف این خرج ثابت" else "حذف این قسط",
                deleteKey = progress.plan.id,
                onDelete = { close(onDelete) },
                section = true,
            )
            Spacer(Modifier.height(Space.l))
        }
    }
}

/**
 * «کدوم تراکنش پرداخت قسط هشتم بود؟» — the due a tick records ([paymentHead]), then the rows that
 * could be it. With nothing typed, the few likely ones ([paymentSuggestions]); typing replaces them
 * with every row of hers that answers ([paymentSearch]). «نقدی یا از جای دیگه دادم» closes the list
 * whatever it holds, so it is never more than [PAYMENT_RESULTS] rows away.
 */
@Composable
private fun PaymentPicker(
    progress: InstallmentProgress,
    head: PaymentHead,
    today: Long,
    query: String,
    onQuery: (String) -> Unit,
    onLink: (LedgerEntry) -> Unit,
    onPayByHand: () -> Unit,
) {
    val note = @Composable { text: String ->
        Text(text, fontSize = 13.sp, lineHeight = 22.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    SheetLabel(head.question)
    Column(Modifier.padding(start = Space.xs)) {
        // Late is said by the words; the schedule's tone only confirms it.
        Text(
            head.whenFa,
            fontSize = 13.sp,
            lineHeight = 22.sp,
            fontWeight = if (head.late) FontWeight.Bold else FontWeight.Normal,
            color = if (head.late) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
        )
        head.partFa?.let {
            Text(it, fontSize = 13.sp, lineHeight = 22.sp, color = MaterialTheme.colorScheme.onSurface)
        }
        if (progress.candidates.isEmpty()) note(INSTALLMENT_NO_CANDIDATES_FA) else note(head.tickFa)
    }
    if (progress.candidates.isNotEmpty()) {
        val suggested = remember(progress) { paymentSuggestions(progress) }
        // A field that could only find the rows already under it is one more thing to read.
        if (progress.candidates.size > suggested.size) PaymentSearchField(query, onQuery)
        val found = if (query.isBlank()) suggested else paymentSearch(progress, query)
        val rows = found.take(PAYMENT_RESULTS)
        if (rows.isEmpty()) {
            // Said as it happens: the list under the field she is typing in has just emptied.
            Column(Modifier.padding(start = Space.xs, top = Space.s).semantics { liveRegion = LiveRegionMode.Polite }) {
                note(if (query.isBlank()) PAYMENT_NO_SUGGESTION_FA else paymentNoMatchFa(query))
            }
        }
        paymentLines(rows, progress.paymentRial, today).forEach { line ->
            PaymentRow(line, paid = false) { onLink(line.entry) }
        }
        if (found.size > rows.size) {
            Column(Modifier.padding(start = Space.xs)) { note(paymentMoreFa(found.size - rows.size)) }
        }
    }
    ListAddRow(INSTALLMENT_PAY_BY_HAND_FA, onPayByHand, underDiscs = true)
}

/** دفتر's own search field, with its mark inside and a way to take the words back. */
@Composable
private fun PaymentSearchField(query: String, onQuery: (String) -> Unit) {
    val focus = LocalFocusManager.current
    OutlinedTextField(
        value = query,
        onValueChange = onQuery,
        singleLine = true,
        placeholder = { Text(PAYMENT_SEARCH_HINT_FA, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        leadingIcon = { SearchMark(MaterialTheme.colorScheme.onSurfaceVariant) },
        trailingIcon = if (query.isEmpty()) {
            null
        } else {
            {
                Box(
                    Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button, onClickLabel = "پاک کردن جستجو") { onQuery("") }
                        .semantics { contentDescription = "پاک کردن جستجو" },
                    contentAlignment = Alignment.Center,
                ) {
                    // The pen's plus, turned: a cross in the same hand as the mark at the field's start.
                    Box(Modifier.rotate(45f)) { PlusMark(MaterialTheme.colorScheme.onSurfaceVariant, size = 18.dp) }
                }
            }
        },
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
        shape = RoundedCornerShape(Radius.field),
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = Space.m, bottom = Space.xs)
            .semantics { contentDescription = PAYMENT_SEARCH_LABEL_FA },
    )
}

/** How many open payments the schedule lists before folding the rest into a line — half a year. */
private const val SCHEDULE_ROWS = 6

/**
 * The plan month by month: the payments covered folded into one line, then the ones still open,
 * each on its day, with a late one said in words. Covered counts from the first, as
 * [InstallmentProgress.paidCount] does — a payment settles the oldest one still open.
 *
 * A bill has no last row, so its list stops at the next date still to come: the months gone by
 * unpaid, then that one, each named by its date. Nothing about the months it has covered — the
 * card already says this month's.
 */
@Composable
private fun InstallmentSchedule(progress: InstallmentProgress, today: Long) {
    val count = progress.count
    SheetLabel(if (count == null) "سررسیدها" else "جدول قسط‌ها")
    val paid = progress.paidCount
    when {
        count == null -> null
        progress.done -> "همه‌ی قسط‌ها پرداخت شد."
        paid == 1 -> "قسط اول پرداخت شد."
        paid > 1 -> "${faNumber(paid.toDouble())} قسط اول پرداخت شد."
        else -> null
    }?.let {
        Text(it, fontSize = 13.sp, lineHeight = 22.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    // A bill always has a next date, so [installmentUpcomingIndex] is never null for one.
    val last = count ?: ((installmentUpcomingIndex(progress, today) ?: paid) + 1)
    val open = paid until last
    open.take(SCHEDULE_ROWS).forEach { i ->
        val due = installmentDueOn(progress.plan, i)
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 40.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (count == null) {
                Text(faDate(due), Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurface)
            } else {
                Text("قسط ${faOrdinal(i + 1)}", Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurface)
                Text(faDate(due), fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            when {
                due < today -> "گذشته" to MaterialTheme.colorScheme.error
                due == today -> "امروز" to MaterialTheme.colorScheme.primary
                else -> null
            }?.let { (word, tone) ->
                Spacer(Modifier.width(Space.s))
                Text(word, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = tone)
            }
        }
        installmentSplitFa(progress, i)?.let { InstallmentSplitLine(it) }
    }
    val rest = last - paid - SCHEDULE_ROWS
    if (rest > 0) {
        Text(
            if (count == null) "و ${faNumber(rest.toDouble())} سررسید دیگه، تا ${faDate(installmentDueOn(progress.plan, last - 1))}."
            else "و ${faNumber(rest.toDouble())} قسط دیگه، تا ${faDate(progress.plan.endsOn ?: progress.plan.startsOn)}.",
            fontSize = 13.sp,
            lineHeight = 22.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** Under a schedule row of a plan with a rate: its principal and interest ([installmentSplitFa]). */
@Composable
private fun InstallmentSplitLine(text: String) {
    Text(
        text,
        fontSize = 12.sp,
        lineHeight = 18.sp,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(bottom = Space.xs),
    )
}

/**
 * Under the schedule of a plan with a rate: the principal still owed, said as the rough figure it
 * is, and the interest over the whole loan. Nothing with no rate — the sheet is what it always was.
 */
@Composable
private fun InstallmentLoanLines(progress: InstallmentProgress) {
    val owed = installmentOwedFa(progress)
    val interest = installmentInterestFa(progress) ?: return
    Column(Modifier.padding(top = Space.m)) {
        owed?.let {
            Text(it, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
            Text(
                INSTALLMENT_OWED_NOTE,
                fontSize = 12.sp,
                lineHeight = 20.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Text(
            interest,
            fontSize = 13.sp,
            lineHeight = 22.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(top = if (owed != null) Space.s else 0.dp),
        )
    }
}

/**
 * One transaction, ticked when it is a payment of the plan; the whole row is the checkbox.
 *
 * دفتر's own row, so she recognises the payment before she reads it — the category's disc, the name,
 * the figure at the end — with what دفتر has room to leave out: the bank's logo on the disc's edge
 * (the corner دفتر gives to whose row it is, and every row here is hers), the day, and
 * [PAYMENT_EXACT_FA] under a figure that is the plan's own. The box closes the row: it is what says
 * a tap here ticks, where the same row in دفتر opens.
 */
@Composable
private fun PaymentRow(line: PaymentLine, paid: Boolean, onChange: (Boolean) -> Unit) {
    val txn = line.entry.txn
    Row(
        Modifier
            .fillMaxWidth()
            .toggleable(value = paid, role = Role.Checkbox, onValueChange = onChange)
            .heightIn(min = 64.dp)
            .padding(vertical = Space.s),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box {
            CategoryDisc(ledgerMarkFa(line.entry))
            paymentBankOf(txn)?.let { bank ->
                Box(
                    Modifier
                        .align(Alignment.BottomStart)
                        // On the disc's line, as دفتر sets the member's face ([TimelineRow]).
                        .offset(x = -Space.xs, y = 7.dp)
                        .size(24.dp)
                        .clip(CircleShape)
                        .background(MaterialTheme.colorScheme.surfaceContainerLow)
                        .padding(1.5.dp)
                        // The line under the title says the bank by name.
                        .clearAndSetSemantics {},
                ) { BankLogo(bank, size = 21.dp) }
            }
        }
        Spacer(Modifier.width(Space.m))
        Column(Modifier.weight(1f)) {
            Text(
                line.title,
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.onSurface,
            )
            // Two lines before it is cut: a day is never the part that goes missing.
            Text(
                line.sub,
                fontSize = 13.sp,
                lineHeight = 20.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 2.dp),
            )
        }
        txn.amountRial?.let { rial ->
            Spacer(Modifier.width(Space.s))
            Column(horizontalAlignment = Alignment.End) {
                // دفتر's figure without its sign: every row here is money out.
                val parts = faCompact(tomanOf(rial)).split(' ', limit = 2)
                Text(
                    signedFigure(ltrFigure(parts[0]) to parts.getOrNull(1)),
                    style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.Bold),
                    fontSize = 15.sp,
                    maxLines = 1,
                )
                if (line.exact) {
                    Text(
                        PAYMENT_EXACT_FA,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
        }
        Spacer(Modifier.width(Space.m))
        Checkbox(checked = paid, onCheckedChange = null)
    }
}

/**
 * The other end of the link: from a payment to the plan it paid.
 *
 * A plan's own sheet asks «which of these transactions paid me?»; this asks the question the way it
 * comes up while filing — she has just called a payment قسط و وام, and the next thing worth knowing
 * is which قسط. Her unfinished plans, the one of exactly this amount first; the one this payment
 * already pays ticked; and a way to make the plan right here when the payment is the first she has
 * filed of it, which is the only moment the app knows both its amount and its day.
 *
 * Dismissing it is an answer too: the payment stays filed under قسط و وام and linked to nothing,
 * and its own page keeps the offer open.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun InstallmentLinkSheet(
    entry: LedgerEntry,
    installments: List<InstallmentProgress>,
    onLink: (planId: String?) -> Unit,
    onCreate: (name: String, paymentRial: Long, count: Int, rateBp: Int?, cycle: BillCycle) -> Unit,
    onDismiss: () -> Unit,
) {
    var creating by rememberSaveable(entry.txn.ref) { mutableStateOf(false) }
    if (creating) {
        // Back out of the form and she is back at the choice, not dropped out of both.
        InstallmentSheet(
            fromPayment = entry,
            onSave = { name, payment, count, _, _, _, rate, cycle, _ ->
                creating = false
                onCreate(name, payment, count, rate, cycle)
                onDismiss()
            },
            onDismiss = { creating = false },
        )
        return
    }

    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, then)
    val amount = entry.txn.amountRial
    val current = installmentPaidBy(entry.txn.ref, installments)
    val offered = installments
        .filter { !it.done || it.plan.id == current?.plan?.id }
        // Nearest to this payment at today's rate first; a plan with no rate has nothing to be near.
        .sortedBy { p -> p.paymentRial?.let { abs(it - (amount ?: 0L)) } ?: Long.MAX_VALUE }

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column(
            Modifier
                .nestedScroll(SheetFlingGuard)
                .navigationBarsPadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.l),
        ) {
            SheetTitle("پرداخت کدوم قسط یا خرج ثابته؟")
            Text(
                txnTitleFa(entry.txn) + "، " +
                    (amount?.let { bidi(faCompact(tomanOf(it)) + " $moneyUnit") + "، " } ?: "") +
                    faDay(entry.txn.day),
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )

            if (offered.isEmpty()) {
                Spacer(Modifier.height(Space.l))
                Text(
                    "هنوز قسط یا خرج ثابتی نساختی. اگه این پرداخت تکرار می‌شه، با همین بسازش.",
                    lineHeight = 26.sp,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.height(Space.xl))
                PillButton(
                    "ساختن قسط یا خرج ثابت",
                    { creating = true },
                    Modifier.fillMaxWidth(),
                    voice = ButtonVoice.PRIMARY,
                    block = true,
                )
                PillButton(
                    "فعلاً نه",
                    { close(onDismiss) },
                    Modifier.fillMaxWidth().padding(top = Space.s),
                    block = true,
                )
                return@Column
            }

            Spacer(Modifier.height(Space.m))
            offered.forEach { plan ->
                val selected = plan.plan.id == current?.plan?.id
                Row(
                    Modifier
                        .fillMaxWidth()
                        .selectable(selected = selected, role = Role.RadioButton) {
                            close { if (!selected) onLink(plan.plan.id); onDismiss() }
                        }
                        .heightIn(min = 56.dp)
                        .padding(vertical = Space.xs),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(selected = selected, onClick = null)
                    Spacer(Modifier.width(Space.s))
                    Column(Modifier.weight(1f)) {
                        Text(plan.plan.nameFa, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
                        Text(
                            installmentLineFa(plan) + if (plan.paymentRial == amount) " • همین مبلغ" else "",
                            fontSize = 12.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
            ListAddRow("قسط یا خرج ثابت تازه با همین پرداخت", { creating = true })
            SheetActs(
                listOfNotNull(
                    current?.let {
                        Act("از «${it.plan.nameFa}» جداش کن", ActGlyph.UNLINK, door = false) { close { onLink(null); onDismiss() } }
                    },
                ),
                section = true,
            )
        }
    }
}

/**
 * «ماهی ۴٫۵ میلیون تومان • ۳ از ۲۴ قسط» — a plan in one line, wherever it is offered. A bill has no
 * count, so its day instead: «ماهی ۸ میلیون تومان • پنجم هر ماه», or the date it next falls due when
 * it is not monthly.
 */
internal fun installmentLineFa(plan: InstallmentProgress): String =
    "${installmentMonthlyFa(plan)} • " +
        (plan.count?.let { "${faNumber(plan.paidCount.toDouble())} از ${faNumber(it.toDouble())} قسط" }
            ?: if (plan.plan.cycle == BillCycle.MONTH) "${faOrdinal(jalaliOf(plan.plan.startsOn).day)} هر ماه"
            else "سررسید ${faDate(plan.nextDue ?: plan.plan.startsOn)}")

/**
 * The link as the payment's own page shows it: which plan it paid, or that it paid none, and the
 * card is the way to change either. Shown on a قسط و وام payment and on any payment already linked.
 */
@Composable
internal fun InstallmentLinkRow(current: InstallmentProgress?, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.card))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .clickable(
                role = Role.Button,
                onClickLabel = when {
                    current == null -> "وصل کردن به قسط"
                    current.plan.isBill -> "تغییر خرج ثابت"
                    else -> "تغییر قسط"
                },
                onClick = onOpen,
            )
            .padding(Space.l),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                current?.let { if (it.plan.isBill) "پرداختِ ${it.plan.nameFa}" else "پرداخت قسطِ ${it.plan.nameFa}" }
                    ?: "به هیچ قسطی وصل نیست",
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Text(
                current?.let(::installmentLineFa) ?: "وصلش کن تا توی قسط‌ها حساب بشه.",
                fontSize = 12.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Text(
            if (current != null) "تغییر" else "وصل کن",
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.padding(start = Space.s),
        )
    }
}

/**
 * What she typed, as whole Rial — or null when it is not a figure this app will store.
 *
 * The ceiling is not decoration. `parseAmount` returns a Double, and a twenty-digit run of digits
 * multiplied by ten saturates `Long` on the way in; [MAX_PLAUSIBLE_RIAL] is the same bound the
 * parser applies to a bank message, and a cap or a target beyond it is a typo rather than money.
 * Nothing is checked against zero until it is whole Rial: «0.04» passed as positive, rounded to
 * 0, and a manual row or a split part of nothing was dropped further down without a word.
 */
internal fun tomanFieldToRial(text: String): Long? =
    parseAmount(text)
        ?.let(::tomanOfShown) // the field is in her unit, Rial when she reads in Rial
        ?.takeIf { it <= MAX_PLAUSIBLE_RIAL / 10.0 }
        ?.let { (it * 10.0).roundToLong() }
        ?.takeIf { it > 0 }

// ─────────────────────────── «آیا ارزشش را داشت؟» ───────────────────────────

/**
 * The weekly question, asked about at most two large discretionary purchases.
 *
 * Never about rent, bills, fees or cash — "was it worth it" is not a question about the
 * electricity bill, and asking it would read as the app being smug.
 */
@Composable
fun WorthItCard(entry: LedgerEntry, onAnswer: (String) -> Unit, modifier: Modifier = Modifier) {
    Panel(modifier) {
        Text(
            faDay(entry.txn.day),
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(Space.xs))
        Text(
            entry.txn.merchant.ifBlank { entry.categoryFa },
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onSurface,
        )
        entry.txn.amountRial?.let {
            Spacer(Modifier.height(Space.xs))
            Text(
                bidi(faCompact(tomanOf(it)) + " $moneyUnit"),
                style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.ExtraBold),
                fontSize = 24.sp,
            )
        }
        Spacer(Modifier.height(Space.l))
        Text(
            "ارزش داشت؟",
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Spacer(Modifier.height(Space.s))
        // Three routine answers, so three equal cells of one row — none of them is the commit.
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s)) {
            PillButton("آره", { onAnswer(WorthIt.YES) }, Modifier.weight(1f))
            PillButton("لازم بود", { onAnswer(WorthIt.NEEDED) }, Modifier.weight(1f))
            PillButton("نه", { onAnswer(WorthIt.NO) }, Modifier.weight(1f))
        }
    }
}
