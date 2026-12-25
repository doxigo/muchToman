package com.doxigo.muchtoman

import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.requiredHeight
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.selection.triStateToggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import java.text.Collator
import java.util.Locale

/**
 * The activity timeline — what happened, grouped by the day it happened in Tehran.
 *
 * Every row traces back to the message it came from, because "every number can be traced back
 * to a transaction" is not a feature that can be added later: it is either true of every row on
 * the screen or it is not true at all.
 */

internal val MONTHS = listOf(
    "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
    "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
)

/** The Iranian week, in the order it is lived: شنبه first, جمعه last. */
internal val WEEKDAYS = listOf(
    "شنبه", "یک‌شنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنج‌شنبه", "جمعه",
)

/**
 * «دوشنبه» — which day of the week a Tehran day fell on.
 *
 * Off [weekStart] rather than its own modulo: how far a day sits past its own شنبه *is* the
 * index into a شنبه-first list, so the one fact that epoch day 0 was a Thursday stays stated
 * in exactly one place.
 */
fun faWeekday(day: Long): String = WEEKDAYS[(day - weekStart(day)).toInt()]

/**
 * «دوشنبه ۳ مرداد ۱۴۰۵» — the date with the weekday in front of it.
 *
 * The form a transaction's own date takes, and only that. «دوشنبه» is what tells her whether a
 * figure came out of a working day or a Friday — a thing the ledger has always known and never
 * said. It is not the form a goal's deadline or the last backup takes: there the weekday is a
 * word nobody asked for, which is why [faDate] stays as it is and this sits beside it.
 */
fun faWeekdayDate(day: Long): String = "${faWeekday(day)} ${faDate(day)}"

/** «دوشنبه ۳ مرداد ۱۴۰۵», or «امروز» and «دیروز» for the two days she is actually thinking about. */
fun faDay(day: Long, today: Long = tehranDay(System.currentTimeMillis())): String = when (day) {
    // The weekday of today is the one weekday she cannot need telling, and «امروز» is the whole
    // answer where it applies — a third clause here would only lengthen every heading it heads.
    today -> "امروز"
    today - 1 -> "دیروز"
    else -> faWeekdayDate(day)
}

/** The same day, always written out — where «امروز» would be less information rather than more. */
fun faDate(day: Long): String =
    jalaliOf(day).let { "${faNumber(it.day.toDouble())} ${MONTHS[it.month - 1]} ${faYear(it.year)}" }

/**
 * «۱۴:۰۳» — the wall clock in Tehran, zero-padded so two of them line up under each other.
 *
 * Read off the same day arithmetic the ledger files the transaction under, so the hour can never
 * disagree with the date printed beside it.
 */
fun faClock(epochMillis: Long): String {
    val sinceMidnight = epochMillis - tehranDayStart(tehranDay(epochMillis))
    val hour = sinceMidnight / 3_600_000L
    val minute = sinceMidnight / 60_000L % 60
    return faDigits("$hour".padStart(2, '0') + ":" + "$minute".padStart(2, '0'))
}

/**
 * «دوشنبه ۳ مرداد ۱۴۰۵، ۱۴:۰۳» — the day a transaction happened, and the minute where one is known.
 *
 * Every writer stamps `day` as `tehranDay(at)`, so the two halves cannot disagree. What they can
 * differ in is how much they know: a message carries the instant the network stamped it, while a
 * row entered from a date alone — a hand-entered one back-dated to last Tuesday — lands on that
 * day's Tehran midnight exactly. Printing «۰۰:۰۰» there would state a minute nobody recorded, so
 * the date stands on its own instead. A message that genuinely arrived at midnight is stamped to
 * the millisecond and keeps its clock.
 */
fun faMoment(at: Long, day: Long): String =
    if (at == tehranDayStart(day)) faWeekdayDate(day)
    else "${faWeekdayDate(day)}، ${bidi(faClock(at))}"

/**
 * «دیروز، ۱۴:۰۳» — the day as she says it, with the minute beside it where one was recorded.
 *
 * The hero's corner used to print the day alone, and «دیروز» over a card of three withdrawals
 * from the same shop is three cards saying the same word. The clock is what tells them apart at
 * a glance; a row that genuinely has no minute — a hand-entered one backdated to a bare date —
 * keeps the day alone rather than claiming «۰۰:۰۰».
 */
fun faDayMoment(at: Long, day: Long, today: Long = tehranDay(System.currentTimeMillis())): String =
    if (at == tehranDayStart(day)) faDay(day, today)
    else "${faDay(day, today)}، ${bidi(faClock(at))}"

internal fun faYear(year: Int): String = faDigits(year.toString())

internal fun faDigits(s: String): String = buildString {
    for (c in s) append(if (c in '0'..'9') '۰' + (c - '0') else c)
}

/**
 * Which side of the ledger she is looking at.
 *
 * Not a search and not a date range — three lenses on the same rows, in the order she reads them:
 * «همه» first because it is the one she is in unless she asked for otherwise.
 *
 * [matches] does not invent a second definition of money moving. A transfer leg is neither income
 * nor spending — that is the whole reason both legs are struck through and left out of every total
 * — so it appears under «همه» and nowhere else. A row the parser read no amount from is a stated
 * balance rather than a movement, and it goes the same way.
 */
internal enum class LedgerLens(val fa: String, val emptyFa: String) {
    ALL("همه", ""),
    INCOME("درآمد", "هنوز درآمدی ثبت نشده"),
    EXPENSE("خرج", "هنوز خرجی ثبت نشده"),
    ;

    fun matches(entry: LedgerEntry): Boolean {
        if (this == ALL) return true
        if (entry.transfer) return false
        val signed = entry.txn.signedRial ?: return false
        return if (this == INCOME) signed > 0 else signed < 0
    }
}

/**
 * The Tehran day it is *right now*, kept true across midnight.
 *
 * `remember { tehranDay(...) }` froze the answer at composition, so a ledger left open past
 * midnight went on calling yesterday «امروز» — the one word on this screen that is a claim about
 * the present. The effect sleeps until the next Tehran midnight and recomputes; the floor under
 * the delay is for a clock yanked backwards, where an instant re-fire would spin. A phone asleep
 * at midnight can deliver the alarm late, so coming back to the app rechecks — ON_START is the
 * first moment she can be looking at a stale «امروز».
 */
@Composable
internal fun rememberTehranDay(): Long {
    var day by remember { mutableStateOf(tehranDay(System.currentTimeMillis())) }
    LaunchedEffect(Unit) {
        while (true) {
            val midnight = tehranDayStart(tehranDay(System.currentTimeMillis()) + 1)
            delay((midnight - System.currentTimeMillis()).coerceAtLeast(1_000L))
            day = tehranDay(System.currentTimeMillis())
        }
    }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_START) day = tehranDay(System.currentTimeMillis())
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    return day
}

/**
 * One string folded for searching the ledger, the same folding on both sides of the match.
 *
 * Persian, Arabic-Indic and ASCII digits become one set — she types on whichever keyboard is up,
 * and the bank wrote in whichever its gateway uses. ZWNJ and spaces go entirely, `Catalog.kt`'s
 * own reasoning: «اسنپ‌فود», «اسنپ فود» and «اسنپفود» are one merchant three ways. [faLetters]
 * folds the Arabic ي/ك a bank's system spells where her keyboard makes ی/ک, and lowercasing
 * covers the latin merchants.
 */
internal fun searchFold(s: String): String = buildString {
    for (c in faLetters(s)) when {
        c in '۰'..'۹' -> append('0' + (c - '۰'))
        c in '٠'..'٩' -> append('0' + (c - '٠'))
        c == '\u200C' || c.isWhitespace() -> Unit  // ZWNJ
        else -> append(c.lowercaseChar())
    }
}

/** What the row prints on its category line — the transfer override included, so a search for
 * «انتقال» finds what a search of the visible words should find. */
internal fun ledgerCategoryFa(entry: LedgerEntry): String =
    if (entry.split.isNotEmpty()) entry.split.joinToString("، ") { it.categoryFa } else ledgerMarkFa(entry)

/** The one category whose mark the row wears — a split row's biggest part. */
internal fun ledgerMarkFa(entry: LedgerEntry): String =
    if (entry.transfer) "انتقال بین حساب‌ها" else entry.categoryFa

/**
 * Does this row answer to what she typed? Searched over what the row actually shows — the title
 * ([txnTitleFa], so a merchantless row is findable by its bank's name), the category line, her
 * note, the bank behind the row even when a merchant took the title, who it belongs to (the row
 * prints «از مریم», so مریم finds her rows), the bank's own reference number — and over the
 * amount's digits, because «۲۵۰» is how she remembers a purchase she cannot name. The amount is
 * matched in Rial digits, which contain the Toman digits as a prefix, so either way she thinks
 * of the figure lands. A blank query narrows nothing.
 */
internal fun matchesLedgerSearch(entry: LedgerEntry, query: String): Boolean {
    val q = searchFold(query)
    return q.isEmpty() || q in searchableText(entry) || amountMatches(entry, q.filter { it in '0'..'9' })
}

private fun searchableText(entry: LedgerEntry): String {
    val bank = if (entry.txn.sourceKind == "manual") "" else bankNameOf(entry.txn.bank)
    return searchFold(listOf(txnTitleFa(entry.txn), ledgerCategoryFa(entry), entry.note,
        bank, entry.ownerName, entry.txn.refNo).joinToString("\u0000"))
}

private fun amountMatches(entry: LedgerEntry, digits: String) =
    digits.isNotEmpty() && entry.txn.amountRial?.toString()?.contains(digits) == true

internal class LedgerSearch(entries: List<LedgerEntry>) {
    private val parts = entries.flatMap(::splitParts)
    private val text by lazy { parts.map(::searchableText) }

    fun prepare() { text }

    fun rows(lens: LedgerLens, categories: List<String>, query: String, member: String, account: String): List<LedgerEntry> {
        val q = searchFold(query)
        val digits = q.filter { it in '0'..'9' }
        if (lens == LedgerLens.ALL && categories.isEmpty() && q.isEmpty() && member.isEmpty() && account.isEmpty()) return parts
        return parts.filterIndexed { i, e ->
            lens.matches(e) && (categories.isEmpty() || e.categoryId in categories) &&
                (member.isEmpty() || e.ownerMemberId == member) && (account.isEmpty() || e.txn.accountId == account) &&
                (q.isEmpty() || q in text[i] || amountMatches(e, digits))
        }
    }
}

/**
 * The rows دفتر lists. A split row is listed as its parts — each its own category, mark and
 * figure, the way every total already counts it ([spendable]) — so a payment that bought two
 * things is two rows, and each is narrowed on its own: «کافی‌شاپ» keeps the coffee and drops the
 * cigarettes. A part still opens the one transaction behind it, by ref.
 */
internal fun ledgerRows(
    entries: List<LedgerEntry>,
    lens: LedgerLens,
    catFilter: List<String>,
    query: String,
    /** A [LedgerPick.id] from [memberPicks], blank for everyone. */
    member: String = "",
    /** A [LedgerPick.id] from [accountPicks] — a [Txn.accountId] — blank for every account. */
    account: String = "",
): List<LedgerEntry> = LedgerSearch(entries).rows(lens, catFilter, query, member, account)

/**
 * One way to narrow دفتر beside the categories: whose rows ([memberPicks]) or which account's
 * ([accountPicks]). [id] is what the rows are matched on; [avatar] and [bank] are the chip's mark.
 */
internal data class LedgerPick(val id: String, val label: String, val avatar: String = "", val bank: String = "")

/** Persian alphabetical, as the bank picker in تنظیمات sorts: «پ» before «ت», «ک» before «ل». */
private val faOrder: Comparator<Any?> get() = Collator.getInstance(Locale("fa"))

/**
 * Whose rows دفتر can narrow to: every member who owns a row here, hers first. Empty on a ledger of
 * one — and on a household where only one member has anything here, because a choice of one is no
 * choice, and the filter can only ever narrow to things that exist.
 */
internal fun memberPicks(entries: List<LedgerEntry>, mineId: String): List<LedgerPick> =
    entries.filter { it.ownerName.isNotBlank() }
        .distinctBy { it.ownerMemberId }
        .map { LedgerPick(it.ownerMemberId, it.ownerName, avatar = it.ownerAvatar) }
        .sortedWith(compareBy<LedgerPick> { it.id != mineId }.thenBy(faOrder) { it.label })
        .takeIf { it.size > 1 }.orEmpty()

/**
 * Which accounts دفتر can narrow to, as the bank sheet tells them apart: one bank's accounts
 * ([Txn.accountId] is `BANK` for its first, `BANK:1234` after) carry their number only when the
 * bank has more than one here, read off [numbers] (the sheet's own, by key) and then off the key.
 * Another member's rows arrive keyed `family:<member>:<BANK>`, one per bank, and say whose they are
 * — her «بانک ملت» and his are two accounts. A hand-entered row on no account is on none of these.
 * Hers first; empty unless there are at least two.
 */
internal fun accountPicks(entries: List<LedgerEntry>, numbers: Map<String, String>): List<LedgerPick> {
    val names = entries.associate { it.ownerMemberId to it.ownerName }
    class Account(val key: String, val bank: String, val owner: String, val number: String)
    val accounts = entries.map { it.txn.accountId }.distinct().mapNotNull { key ->
        val parts = key.split(':')
        val family = parts[0] == "family" && parts.size == 3
        val bank = if (family) parts[2] else parts[0]
        if (bank == "MANUAL") return@mapNotNull null
        Account(
            key, bank,
            owner = if (family) names[parts[1]].orEmpty() else "",
            number = if (family) "" else numbers[key].orEmpty().ifBlank { parts.getOrNull(1).orEmpty() },
        )
    }
    return accounts.map { a ->
        val siblings = accounts.count { it.bank == a.bank && it.owner == a.owner }
        val label = buildString {
            append(bankNameOf(a.bank))
            if (siblings > 1 && a.number.isNotBlank()) append("، ${accountLabel(a.number)}")
            if (a.owner.isNotBlank()) append(" ${a.owner}")
        }
        a.owner to LedgerPick(a.key, label, bank = a.bank)
    }.sortedWith(compareBy<Pair<String, LedgerPick>> { it.first.isNotBlank() }.thenBy(faOrder) { it.second.label })
        .map { it.second }
        .takeIf { it.size > 1 }.orEmpty()
}

/**
 * What a filtered ledger with nothing left says. Whose and which account are named in the row's
 * own «از …», because «با این فیلتر» over a household's ledger reads as her money gone missing
 * when it is only that مریم has nothing here; the categories alone keep the plain line.
 */
internal fun filterEmptyFa(member: String?, account: String?): String = when {
    member != null && account != null -> "از $member توی $account چیزی اینجا نیست"
    member != null -> "از $member چیزی اینجا نیست"
    account != null -> "از $account چیزی اینجا نیست"
    else -> "با این فیلتر چیزی اینجا نیست"
}

@Composable
fun TimelineScreen(
    ledger: LedgerView,
    bottomInset: androidx.compose.ui.unit.Dp,
    /** True when messages are being read and this phone could not tell her one had landed. */
    notifyBlocked: Boolean,
    onReview: () -> Unit,
    onAskNotify: () -> Unit,
    onOpen: (LedgerEntry) -> Unit,
    /** A transaction no message will ever report, typed in by hand. */
    onAddTxn: (() -> Unit)? = null,
    /** True while a family sync is in flight — see [FamilyState.syncing]. */
    syncing: Boolean = false,
    /** Pull-down asks the household what is new. Null on a phone that is not in one. */
    onSync: (() -> Unit)? = null,
    /** The bank sheet's accounts, for the numbers that tell one bank's accounts apart. */
    accounts: List<BankAccount> = emptyList(),
    /** Whether bank messages are read at all, which decides what an empty ledger says. */
    smsEnabled: Boolean = true,
    /** Opens تنظیمات onto the messages room, from the empty ledger with them off. */
    onSmsSettings: (() -> Unit)? = null,
    /** The plans' progress: which picks a plan counts as a payment, for the selection's armed question. */
    installments: List<InstallmentProgress> = emptyList(),
    /** The selection is up or down: the tab bar steps off its floor for [SelectionBar]. */
    onSelecting: (Boolean) -> Unit = {},
    /** The picks that are hers, to delete together; the count is how many were someone else's and stay. */
    onDeleteMany: (List<LedgerEntry>, Int) -> Unit = { _, _ -> },
    /** Every pick, filed under one category. */
    onCategoriseMany: (List<LedgerEntry>, Category) -> Unit = { _, _ -> },
) {
    val today = rememberTehranDay()
    var lens by rememberSaveable { mutableStateOf(LedgerLens.ALL) }
    // Which categories she has narrowed the ledger to. Ids, empty for «all» — session state,
    // like the lens: a filter that survived a week would be a week of «where did my money go».
    var catFilter by rememberSaveable { mutableStateOf(listOf<String>()) }
    // Whose rows and which account's, blank for all — picked in the same sheet, session state alike.
    var memberPick by rememberSaveable { mutableStateOf("") }
    var accountPick by rememberSaveable { mutableStateOf("") }
    var filtering by remember { mutableStateOf(false) }
    // The words she is looking for, and whether the field for typing them is open. Two states,
    // because closing the field must not silently drop the narrowing — like the category sheet,
    // the filter outlives its own controls, and the sentence under the chips is what names it.
    var searching by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    val listState = rememberLazyListState()
    // Two lists, not one: «nothing here at all» and «nothing on this side» are different facts
    // and get different answers, and telling her the ledger is empty when she has merely filtered
    // it to a side she has none of would be the screen lying about her money.
    val everything = remember(ledger.entries) { ledger.entries.filterNot { it.duplicate } }
    val members = remember(everything, ledger.mineId) { memberPicks(everything, ledger.mineId) }
    val accountChoices = remember(everything, accounts) {
        accountPicks(everything, accounts.associate { it.key to it.number })
    }
    // A pick no longer on offer — the household down to one, an account's rows gone — narrows
    // nothing, rather than hiding rows behind a choice the sheet no longer shows.
    val member = members.firstOrNull { it.id == memberPick }
    val account = accountChoices.firstOrNull { it.id == accountPick }
    val index = remember(everything) { LedgerSearch(everything) }
    LaunchedEffect(index, searching) {
        if (searching) kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { index.prepare() }
    }
    val visible = remember(index, lens, catFilter, query, member, account) {
        index.rows(lens, catFilter, query, member?.id.orEmpty(), account?.id.orEmpty())
    }
    // What the narrowing adds up to. A side of the ledger alone is not one: دخل و خرج has that figure.
    val narrowing = query.isNotBlank() || catFilter.isNotEmpty() || member != null || account != null
    val found = remember(visible, narrowing, today, moneyUnit, fullAmounts) {
        if (narrowing) foundTotalFa(visible, today) else null
    }
    val grouped = remember(visible) { visible.groupBy { it.txn.day }.toSortedMap(compareByDescending { it }) }
    val waiting = ledger.review.size

    // The picks, as refs (Selection.kt) — session state like the lens. The mode is nothing more
    // than «something is picked»: holding a row starts it, letting the last one go ends it, and
    // none of the narrowing above touches it.
    var picks by rememberSaveable { mutableStateOf(listOf<String>()) }
    val picked = remember(picks) { picks.toSet() }
    val chosen = remember(everything, picked) { chosenRows(everything, picked) }
    val selecting = chosen.isNotEmpty()
    // A pick whose row is gone — deleted from another phone, say — is let go with it.
    LaunchedEffect(chosen.size, picked.size) { if (chosen.size != picked.size) picks = chosen.map { it.txn.ref } }
    LaunchedEffect(selecting) { onSelecting(selecting) }
    BackHandler(selecting) { picks = emptyList() }
    var bulkCategory by remember { mutableStateOf(false) }
    val summary = remember(chosen, visible, installments, ledger.loanLinks) {
        if (chosen.isEmpty()) null
        else pickSummary(chosen, visible.mapTo(HashSet()) { it.txn.ref }) {
            it in ledger.loanLinks || installmentPaidBy(it, installments) != null
        }
    }
    val toggle = { ref: String -> picks = togglePick(picked, ref).toList() }

    // Every category the ledger actually holds rows under, in the picker's own order — the
    // filter can only ever narrow to things that exist, so nothing here is a dead option.
    val filterOptions = remember(everything, ledger.categories) {
        val used = everything.flatMap { e -> listOf(e.categoryId) + e.split.map { it.categoryId } }.toSet()
        val known = ledger.categories.filter { it.id in used }
        val named = known.map { it.id to it.nameFa }
        val leftover = (used - known.map { it.id }.toSet()).mapNotNull { id ->
            everything.flatMap(::splitParts).firstOrNull { it.categoryId == id }?.let { id to it.categoryFa }
        }
        named + leftover
    }

    // The newest of what she just asked for, not wherever the old offset happened to land — two
    // hundred rows into «همه» is the middle of nothing in a list that is now nine rows long.
    // Instant rather than animated: the content was replaced, not moved, so there is no distance
    // to travel and scrolling it would only be a delay wearing choreography.
    //
    // Only when she actually narrowed something, though. The first pass is also the screen
    // coming back from a transaction with its place restored, and scrolling then would throw
    // away the one thing that restore exists for.
    var narrowed by remember { mutableStateOf(false) }
    // By id: a renamed member or a new avatar is the same narrowing, and must not move the list.
    LaunchedEffect(lens, catFilter, query, member?.id, account?.id) {
        if (!narrowed) narrowed = true
        else if (visible.isNotEmpty()) listState.scrollToItem(0)
    }

    Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxSize()) {
        // Pulling the list down asks the family server what the others added — the same sync
        // the app already runs on its own at open and foreground, here on her own say-so. The
        // indicator answers the pull alone, exactly as on the home tab: those silent syncs also
        // raise [syncing], and ungated they would drop uninvited spinners over the دفتر.
        var pulled by remember { mutableStateOf(false) }
        LaunchedEffect(syncing) { if (!syncing) pulled = false }
        val pullState = rememberPullToRefreshState()
        PullToRefreshBox(
            isRefreshing = syncing && pulled,
            onRefresh = { if (onSync != null) { pulled = true; onSync() } },
            state = pullState,
            indicator = {
                PullToRefreshDefaults.Indicator(
                    state = pullState,
                    isRefreshing = syncing && pulled,
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .statusBarsPadding(),
                )
            },
            modifier = Modifier.fillMaxSize(),
        ) {
        // statusBars only: the tab bar below owns the bottom, and taking systemBars here
        // would leave a gap the width of the navigation bar above it.
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
        // Everything but the selection's bar, which stands under it whatever the list says —
        // an empty filter included, since the picks outlive it.
        Column(Modifier.weight(1f)) {
            BoxWithConstraints(
                Modifier.fillMaxWidth().padding(horizontal = Space.xl, vertical = Space.m),
            ) {
                // Three things want this line and a narrow phone has room for two and a half, so
                // the order they yield in is decided here rather than by whichever measured last.
                // The word on the add pill goes first — its mark still says «افزودن» without it.
                // The count never goes: «مرور ۵۳ مورد» is the one control on the line she has to
                // act on, and a truncated number is worse than no pill at all.
                val labelled = waiting == 0 || maxWidth >= 300.dp
                // spacedBy rather than a Spacer after the add pill: the gap belongs *between* two
                // pills, and written as a trailing Spacer it was still emitted on the ledger that
                // has nothing waiting — leaving the add pill 8dp off the edge the چیپ‌ها below it
                // are flush with, on the screen she sees most of the time.
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(Space.s),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ScreenTitle("دفتر", modifier = Modifier.weight(1f))
                    if (onAddTxn != null) TitleAddButton("تراکنش", "تراکنش دستی", onAddTxn, labelled)
                    if (waiting > 0) ReviewPill(waiting, onReview)
                }
            }

            if (everything.isEmpty()) {
                EmptyLedger(ledger.health.startsOn, smsEnabled, onSmsSettings)
                return@Column
            }

            // Between the pill and the list, and only while something is actually waiting: this is
            // an offer to be told about a backlog, and on a ledger with none of one it would be the
            // app asking for a permission it has no use for — the nag the first-run sheet refuses
            // to be, moved down a screen.
            if (notifyBlocked && waiting > 0) {
                Box(Modifier.padding(horizontal = Space.xl, vertical = Space.s)) {
                    NotifyBlockedCard(
                        "تراکنش‌ها همین‌جا جمع می‌شن، ولی تا اعلان روشن نباشه خبری از تراکنش " +
                            "تازه بهت نمی‌رسه — و دسته‌بندی همون روز خیلی راحت‌تره.",
                        onAskNotify,
                    )
                }
            }

            // Pinned above the list rather than scrolled with it. A filter she cannot see is a
            // filter she forgets she set, and on this screen that reads as money having gone
            // missing — the one thing the ledger must never look like.
            Row(
                Modifier.padding(start = Space.xl, end = Space.xl, bottom = Space.m),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.weight(1f)) { LensPicker(lens) { lens = it } }
                Spacer(Modifier.width(Space.s))
                SearchButton(active = searching || query.isNotBlank()) { searching = !searching }
                Spacer(Modifier.width(Space.s))
                // «دسته‌ها» while categories are all its sheet holds; «فیلتر» once the sheet also
                // asks whose and which account, so the word on the door never undersells the room.
                FilterButton(
                    word = if (members.isEmpty() && accountChoices.isEmpty()) "دسته‌ها" else "فیلتر",
                    count = catFilter.size + listOfNotNull(member, account).size,
                ) { filtering = true }
            }
            // The field the search disc opens. It narrows as she types — the sheet's own live
            // rule, no apply button — and closing it keeps the words at work, named below.
            if (searching) {
                val searchFocus = remember { FocusRequester() }
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    singleLine = true,
                    // No fontSize on the placeholder: it sits in the same slot as the value and
                    // must not shrink the moment she starts typing.
                    placeholder = { Text("جستجو…") },
                    shape = RoundedCornerShape(Radius.field),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = Space.xl, end = Space.xl, bottom = Space.m)
                        .focusRequester(searchFocus)
                        .semantics { contentDescription = "جستجوی دفتر" },
                )
                // She opened it to type, so the caret goes where the typing goes.
                LaunchedEffect(Unit) { searchFocus.requestFocus() }
            }
            // The narrowing named where it acts, for the reason the picker is pinned: a hidden
            // filter reads as money gone missing. «پاک کردن» beside it is the one-tap way back.
            if (query.isNotBlank()) {
                NarrowedLine("فقط نتیجه‌های «${bidi(query.trim())}»") { query = "" }
            }
            if (member != null) NarrowedLine("فقط مال ${member.label}") { memberPick = "" }
            if (account != null) NarrowedLine("فقط ${account.label}") { accountPick = "" }
            if (catFilter.isNotEmpty()) {
                val names = filterOptions.filter { it.first in catFilter }.map { it.second }
                NarrowedLine("فقط ${names.joinToString("، ")}") { catFilter = emptyList() }
            }
            found?.let {
                Text(
                    it,
                    fontSize = 13.sp,
                    lineHeight = 22.sp,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.padding(start = Space.xl, end = Space.xl, bottom = Space.s),
                )
            }

            if (visible.isEmpty()) {
                when {
                    // The words go first: they are the narrowing she touched last, and clearing
                    // them may still leave the category filter standing to answer for itself.
                    // Names the words, like the asset picker's own empty answer: a bare «nothing
                    // here» over a query she may have mistyped is an accusation aimed at the
                    // ledger. bidi(): a mixed query like «cafe ۲» would otherwise reorder inside
                    // the guillemets.
                    query.isNotBlank() ->
                        NothingMatched("برای «${bidi(query.trim())}» چیزی پیدا نشد", "پاک کردن جستجو") { query = "" }
                    // Whose, which account and which categories are one sheet, so one answer that
                    // clears the sheet — each line above still takes back its own part alone.
                    catFilter.isNotEmpty() || member != null || account != null ->
                        NothingMatched(filterEmptyFa(member?.label, account?.label), "پاک کردن فیلتر") {
                            catFilter = emptyList(); memberPick = ""; accountPick = ""
                        }
                    // A side of the ledger she has nothing on. Not [EmptyLedger]: that one says
                    // the ledger is empty and tells her how to fill it, and either would be false.
                    else -> NothingMatched(lens.emptyFa, "همه رو نشون بده") { lens = LedgerLens.ALL }
                }
                return@Column
            }

            LazyColumn(
                Modifier.fillMaxSize(),
                state = listState,
                contentPadding = androidx.compose.foundation.layout.PaddingValues(
                    start = Space.xl, end = Space.xl, bottom = bottomInset + Space.l,
                ),
            ) {
                for ((day, rows) in grouped) {
                    item(key = "day-$day", contentType = "day") {
                        val refs = rows.map { it.txn.ref }.distinct()
                        DayHeading(
                            day, today, rows,
                            pick = if (selecting) dayPick(picked, refs) else null,
                            onPick = { picks = toggleDay(picked, refs).toList() },
                        )
                    }
                    // One lazy item per transaction rather than the whole day as a block, so a
                    // single row can recompose — or later animate — without dragging its whole
                    // day with it. The rows are container-less on the paper, so nothing visual
                    // belonged to the day composable but the heading.
                    // Ref and category: the parts of a split row share the ref.
                    items(rows, key = { "${it.txn.ref}:${it.categoryId}" }, contentType = { "txn" }) { entry ->
                        val ref = entry.txn.ref
                        TimelineRow(
                            entry,
                            selected = if (selecting) ref in picked else null,
                            onHold = { toggle(ref) },
                        ) { if (selecting) toggle(ref) else onOpen(entry) }
                    }
                }
                // Where the list stops because she chose where it starts, said where the older
                // months would have been — a ledger that simply ends reads as money gone missing.
                if (ledger.health.startsOn > 0L) {
                    item(key = "starts-on", contentType = "note") {
                        Text(
                            setAsideFa(ledger.health.startsOn),
                            fontSize = 13.sp,
                            lineHeight = 20.sp,
                            textAlign = TextAlign.Center,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = Space.xl, horizontal = Space.l),
                        )
                    }
                }
            }
        }
        summary?.let { s ->
            SelectionBar(
                s,
                onClose = { picks = emptyList() },
                onCategory = { bulkCategory = true },
                onDelete = ({ onDeleteMany(s.mine, s.kept); picks = emptyList() }).takeIf { s.mine.isNotEmpty() },
            )
        }
        }
        }
    }

    if (bulkCategory && selecting) {
        BulkCategorySheet(
            chosen, ledger.categories, ledger.categoryUse,
            onConfirm = { category -> onCategoriseMany(chosen, category); bulkCategory = false; picks = emptyList() },
            onDismiss = { bulkCategory = false },
        )
    }

    if (filtering) {
        LedgerFilterSheet(
            options = filterOptions,
            selected = catFilter,
            onChange = { catFilter = it },
            members = members,
            member = member?.id.orEmpty(),
            onMember = { memberPick = it },
            accounts = accountChoices,
            account = account?.id.orEmpty(),
            onAccount = { accountPick = it },
            onDismiss = { filtering = false },
        )
    }
}

/**
 * The plus, drawn with the pen every other mark in this app is drawn with. A typed «+» is text
 * doing an icon's job: it sits on a baseline, inherits a weight axis, and lands off-centre in
 * any disc that holds it.
 */
@Composable
internal fun PlusMark(tint: Color, size: androidx.compose.ui.unit.Dp = 20.dp) {
    Canvas(Modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val ink = pen(2.2.dp)
        drawPath(Path().apply { moveTo(w * 0.5f, h * 0.14f); lineTo(w * 0.5f, h * 0.86f) }, tint, style = ink)
        drawPath(Path().apply { moveTo(w * 0.14f, h * 0.5f); lineTo(w * 0.86f, h * 0.5f) }, tint, style = ink)
    }
}

/** [PlusMark]'s crossbar alone. */
@Composable
internal fun MinusMark(tint: Color, size: androidx.compose.ui.unit.Dp = 20.dp) {
    Canvas(Modifier.size(size)) {
        val w = this.size.width
        val y = this.size.height * 0.5f
        drawPath(Path().apply { moveTo(w * 0.14f, y); lineTo(w * 0.86f, y) }, tint, style = pen(2.2.dp))
    }
}

/**
 * The door to narrowing by category — and by whose and which account, where there is a choice —
 * beside the lens it composes with. Active, it wears the app's «this one» and carries the count,
 * so a narrowed ledger names itself from across the room.
 */
@Composable
private fun FilterButton(word: String, count: Int, onClick: () -> Unit) {
    val active = count > 0
    Box(
        Modifier
            .clip(RoundedCornerShape(Radius.pill))
            .background(
                if (active) MaterialTheme.colorScheme.primary
                else MaterialTheme.colorScheme.surfaceContainer,
            )
            .clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 48.dp)
            .padding(horizontal = Space.l),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            // «(۱)», as «اعضای خانواده (۲)» counts: a «•» at 14sp is the size of «۰», and «فیلتر • ۱»
            // read as «۱۰».
            if (active) "$word (${faNumber(count.toDouble())})" else word,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            color = if (active) {
                MaterialTheme.colorScheme.onPrimary
            } else {
                MaterialTheme.colorScheme.onSurface
            },
        )
    }
}

/**
 * The door to narrowing by words, in the disc [TitleAddButton] already wears when its own word is
 * gone: mark-only, pill-round, 48dp. Open — or closed over words still at work — it holds the
 * app's «this one», exactly as the filter button beside it does when it is the thing narrowing.
 */
@Composable
private fun SearchButton(active: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .clip(RoundedCornerShape(Radius.pill))
            .background(
                if (active) MaterialTheme.colorScheme.primary
                else MaterialTheme.colorScheme.surfaceContainer,
            )
            .clickable(role = Role.Button, onClickLabel = "جستجو", onClick = onClick)
            .size(48.dp)
            // The mark is the only thing on the disc, and a mark says nothing to TalkBack.
            .semantics { contentDescription = "جستجو" },
        contentAlignment = Alignment.Center,
    ) {
        SearchMark(
            if (active) MaterialTheme.colorScheme.onPrimary
            else MaterialTheme.colorScheme.onSurface,
        )
    }
}

/** The magnifier, drawn with the one pen — same nib as [PlusMark] beside it on the screen. */
@Composable
internal fun SearchMark(tint: Color, size: androidx.compose.ui.unit.Dp = 20.dp) {
    Canvas(Modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val ink = pen(2.2.dp)
        drawCircle(tint, radius = w * 0.27f, center = Offset(w * 0.44f, h * 0.44f), style = ink)
        drawPath(
            Path().apply { moveTo(w * 0.64f, h * 0.64f); lineTo(w * 0.86f, h * 0.86f) },
            tint,
            style = ink,
        )
    }
}

/**
 * One narrowing named in words where it acts, with the one-tap way back beside it — the words
 * and the category picks each get their own line, because each «پاک کردن» must say exactly what
 * it will stop doing by sitting next to the sentence that describes it.
 */
@Composable
private fun NarrowedLine(words: String, onClear: () -> Unit) {
    Row(
        Modifier.padding(start = Space.xl, end = Space.xl, bottom = Space.m),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            words,
            fontSize = 12.sp,
            lineHeight = 18.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.width(Space.s))
        // The in-place pill (44dp drawn, 48 touched), not a third size: DESIGN.md § Buttons.
        PillButton("پاک کردن", onClear)
    }
}

/**
 * A search, filter or side of the ledger that matched nothing. Not an empty ledger: it names the
 * absence and hands back the one thing that undoes it — a narrowing with no way out is a dead end
 * she has to guess her way off.
 */
@Composable
private fun NothingMatched(title: String, clearLabel: String, onClear: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(Space.xl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            title,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Spacer(Modifier.height(Space.m))
        PillButton(clearLabel, onClear)
    }
}

/**
 * What the ledger shows, chosen live: every tap lands on the list behind the scrim, so the sheet
 * never needs an apply button — «بستن» is the only verb left, and «هیچ‌کدوم انتخاب نشده» simply
 * means the whole ledger.
 *
 * Whose and which account ride in this sheet rather than on the screen: the line above the list is
 * already full, and a row of chips pinned there for a choice made once a week would take the
 * stream's height every day. They appear only where there is a choice — [memberPicks] and
 * [accountPicks] are empty otherwise, and then the sheet is the category picker it always was.
 * One of each, «همه» first, because «only مریم's, only her ملت» is the question; categories stay
 * many.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun LedgerFilterSheet(
    options: List<Pair<String, String>>,
    selected: List<String>,
    onChange: (List<String>) -> Unit,
    members: List<LedgerPick>,
    member: String,
    onMember: (String) -> Unit,
    accounts: List<LedgerPick>,
    account: String,
    onAccount: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val sectioned = members.isNotEmpty() || accounts.isNotEmpty()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, then)

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column(
            Modifier
                .navigationBarsPadding()
                .nestedScroll(SheetFlingGuard)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.l),
        ) {
            if (sectioned) {
                SheetTitle("فیلتر دفتر")
                if (members.isNotEmpty()) {
                    SheetLabel("مال کیه؟")
                    PickRow(members, member, onMember)
                }
                if (accounts.isNotEmpty()) {
                    SheetLabel("کدوم حساب؟")
                    PickRow(accounts, account, onAccount)
                }
                SheetLabel("کدوم دسته‌ها؟")
            } else {
                SheetTitle("کدوم دسته‌ها؟")
            }
            Text(
                "هر چندتا که می‌خوای بزن؛ دفتر فقط همون‌ها رو نشون می‌ده.",
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = if (sectioned) 0.dp else Space.s, start = if (sectioned) Space.xs else 0.dp),
            )

            Spacer(Modifier.height(Space.l))
            FlowRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(Space.s),
                verticalArrangement = Arrangement.spacedBy(Space.s),
            ) {
                options.forEach { (id, name) ->
                    FilterCategoryChip(
                        name = name,
                        chosen = id in selected,
                        onToggle = {
                            onChange(if (id in selected) selected - id else selected + id)
                        },
                    )
                }
            }

            Spacer(Modifier.height(Space.xl))
            PillButton(
                "بستن",
                { close(onDismiss) },
                voice = ButtonVoice.PRIMARY,
                modifier = Modifier.fillMaxWidth(),
                block = true,
            )
            if (selected.isNotEmpty() || member.isNotEmpty() || account.isNotEmpty()) {
                Spacer(Modifier.height(Space.s))
                PillButton(
                    "پاک کردن فیلتر",
                    { onChange(emptyList()); onMember(""); onAccount(""); close(onDismiss) },
                    modifier = Modifier.fillMaxWidth(),
                    block = true,
                )
            }
        }
    }
}

/** One of a few — a member or an account — «همه» first, in [FilterCategoryChip]'s make beside it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PickRow(picks: List<LedgerPick>, chosen: String, onPick: (String) -> Unit) {
    FlowRow(
        Modifier.fillMaxWidth().selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(Space.s),
        verticalArrangement = Arrangement.spacedBy(Space.s),
    ) {
        Chip("همه", chosen.isEmpty()) { onPick("") }
        picks.forEach { p ->
            Chip(p.label, p.id == chosen, lead = {
                // A chip that names a bank carries its logo; a member's carries the face on her rows.
                if (p.bank.isNotEmpty()) BankLogo(p.bank, size = 24.dp) else MemberFace(p.label, p.avatar, size = 24.dp)
            }) { onPick(p.id) }
        }
    }
}

/** One category as a [Chip]: its own mark in its own hue, one of many that can be on at once. */
@Composable
internal fun FilterCategoryChip(name: String, chosen: Boolean, onToggle: () -> Unit) {
    Chip(name, chosen, role = Role.Checkbox, lead = {
        CategoryIcon(name, if (chosen) MaterialTheme.colorScheme.onPrimary else categoryHue(name), size = 16.dp)
    }, onClick = onToggle)
}

/**
 * A day's quiet heading; its transactions follow as plain rows on the paper, each its own lazy
 * item keyed by ref.
 *
 * The rows used to sit inside a grouped band, and then inside this composable. Containers are
 * for money that *is* somewhere — an account, a budget, a cap — and activity is not a container,
 * it is a stream: Wise's own split, and the reason the asset list keeps its bands while this
 * list breathes. Nothing visual ever belonged to the day but this heading, so the rows ride the
 * LazyColumn directly. The heading still carries the day's figure, the one number the ledger
 * owns and no other screen shows — summed over [rows] so it can never disagree with the rows
 * printed under it.
 *
 * The figure is the sum of the rows actually under it, so under a [LedgerLens] it is that day's
 * income or that day's spending rather than its net — which is what the heading of a filtered
 * day should say, and why the picker stays on screen and the narrowings are named in words
 * above the list. Narrowed to one member or one account it is the same rule: that day's net for
 * مریم, or for her ملت, never a figure the rows under it do not add up to.
 */
@Composable
internal fun DayHeading(
    day: Long,
    today: Long,
    /** The day's visible rows — read for the figure only; they are laid out by the caller. */
    rows: List<LedgerEntry>,
    /** The gap above it: none under a label that already opens the list (the report's sheet). */
    top: androidx.compose.ui.unit.Dp = Space.xl,
    /** دفتر's selection: how much of the day is picked, as a tick in the discs' column. Null outside it. */
    pick: DayPick? = null,
    onPick: () -> Unit = {},
) {
    // Transfers move money between her own accounts. Counting them would show a day that only
    // shuffled funds as a day she earned or spent, which is the whole reason they are struck
    // through in the rows below.
    val moved = rows.filterNot { it.transfer }.mapNotNull { it.txn.signedRial }.filter { it != 0L }
    val net = moved.sum()
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = top, bottom = Space.xs, start = Space.xs, end = Space.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (pick != null) {
            DayTick(pick, faDay(day, today), onPick)
            Spacer(Modifier.width(Space.m))
        }
        Text(
            faDay(day, today),
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        // Only when it is actually summarising. A day holding one movement already prints this
        // exact figure two lines down, and under a [LedgerLens] most days hold exactly one — so
        // the filter turned a rare bit of redundancy into the dominant pattern on the screen.
        if (net != 0L && moved.size > 1) {
            Text(
                signedFigure(ledgerAmountParts(net, net > 0)),
                // A step under the rows it summarises: the day's figure is context for them,
                // not another entry competing with them.
                style = figureStyle(
                    if (net > 0) MaterialTheme.colorScheme.tertiary
                    else MaterialTheme.colorScheme.onSurfaceVariant,
                    FontWeight.Bold,
                ),
                fontSize = 13.sp,
            )
        }
    }
}

/**
 * A day's tick while دفتر is selecting: all of the day in, or all of it out. A ring where the rows
 * have their discs, so the column reads as one control; 44dp to the finger without making the
 * heading any taller than it is outside the mode.
 */
@Composable
private fun DayTick(pick: DayPick, dayFa: String, onPick: () -> Unit) {
    val primary = MaterialTheme.colorScheme.primary
    Box(
        Modifier
            .width(44.dp)
            .height(20.dp)
            .requiredHeight(44.dp)
            .clip(CircleShape)
            .triStateToggleable(
                state = when (pick) {
                    DayPick.ALL -> ToggleableState.On
                    DayPick.SOME -> ToggleableState.Indeterminate
                    DayPick.NONE -> ToggleableState.Off
                },
                role = Role.Checkbox,
                onClick = onPick,
            )
            .semantics { contentDescription = "همهٔ $dayFa" },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(22.dp)
                .clip(CircleShape)
                .then(
                    if (pick == DayPick.ALL) Modifier.background(primary)
                    else Modifier.border(2.dp, if (pick == DayPick.SOME) primary else MaterialTheme.colorScheme.outline, CircleShape),
                ),
            contentAlignment = Alignment.Center,
        ) {
            when (pick) {
                DayPick.ALL -> CheckMark(MaterialTheme.colorScheme.onPrimary, size = 14.dp, stroke = 2.dp)
                DayPick.SOME -> Box(Modifier.size(10.dp, 2.dp).background(primary, RoundedCornerShape(1.dp)))
                DayPick.NONE -> {}
            }
        }
    }
}

/**
 * The one thing asking for her, on the title line rather than across the page.
 *
 * It was a full-width card, and a card is what the app uses for something to read — so the only
 * control on the screen was wearing the costume of content, taking a whole band of the scroll to
 * say what the tab bar already says with a badge. A pill in the empty half of the title line
 * says it in the app's own «this one» green, names its action instead of describing a state, and
 * gives the day bands the top of the list back.
 */
@Composable
internal fun ReviewPill(waiting: Int, onReview: () -> Unit) {
    // The title line's own 48dp family — [TitleAddButton]'s pill, the paste and search discs — in
    // the CTA fill, rather than a 44dp PillButton sitting a size short of its neighbours.
    Box(
        Modifier
            .clip(RoundedCornerShape(Radius.pill))
            .background(Cta.fill)
            .clickable(role = Role.Button, onClick = onReview)
            .heightIn(min = 48.dp)
            .padding(horizontal = Space.l),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "مرور ${faNumber(waiting.toDouble())} مورد",
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            color = Cta.ink,
            maxLines = 1,
        )
    }
}

/**
 * Which side she is looking at, in the app's own shape for picking exactly one of a few.
 *
 * Deliberately not a new control. [SegmentedChoice] already answers this question on the report
 * and in settings, and a filter that invented its own chips would be a fourth answer to a question
 * the app settled once. `Role.Tab` and 14sp are the report's window picker exactly, because this is
 * the same kind of question — which slice of the same data am I reading — and it has earned the
 * same kind of answer.
 */
@Composable
private fun LensPicker(lens: LedgerLens, onSelect: (LedgerLens) -> Unit) {
    SegmentedChoice(
        options = LedgerLens.entries,
        selected = lens,
        label = { it.fa },
        onSelect = onSelect,
        role = Role.Tab,
        fontSize = 14.sp,
    )
}

@Composable
internal fun TimelineRow(
    entry: LedgerEntry,
    /** The category sheet lists one category, so the repeated mark would be noise there. */
    showIcon: Boolean = true,
    /** What the line under the title says instead of the category — her note, on that sheet. */
    line: String? = null,
    /** دفتر's selection: whether this row is picked — null outside the mode, where a tap opens it. */
    selected: Boolean? = null,
    /** Touch-and-hold, which is how the selection starts. Only دفتر passes it. */
    onHold: (() -> Unit)? = null,
    onClick: () -> Unit,
) {
    val txn = entry.txn
    val incoming = txn.direction == "in"
    val tone = when {
        entry.transfer -> MaterialTheme.colorScheme.onSurfaceVariant
        incoming -> MaterialTheme.colorScheme.tertiary
        else -> MaterialTheme.colorScheme.onBackground
    }
    val categoryFa = ledgerCategoryFa(entry)
    val markFa = ledgerMarkFa(entry)
    val rial = txn.signedRial ?: txn.amountRial
    // The amber dot below is colour and nothing else, and colour is the one channel TalkBack
    // and a colour-blind reader share none of. On a waiting row the whole line is restated the
    // way BudgetCard states its card — the same words in the same order the eye reads them —
    // with the dot's meaning in words at the end. Only on waiting rows: everywhere else the
    // texts already say everything there is.
    val pendingWords = if (entry.needsReview && !entry.transfer) {
        buildString {
            append(txnTitleFa(txn))
            append("، ")
            append(categoryFa)
            if (entry.ownerName.isNotBlank()) append("، از ${entry.ownerName}")
            if (rial != null) {
                append("، ${faSignedCompact(tomanOf(rial), incoming)} $moneyUnit")
            } else {
                append("، مانده")
            }
            append("، در انتظار دسته‌بندی")
        }
    } else {
        null
    }
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.field))
            // Picked is said three ways — the wash, the tick where the mark was, and the state
            // TalkBack reads — so it never rests on colour alone.
            .then(
                if (selected == true) Modifier.background(MaterialTheme.colorScheme.primary.copy(alpha = 0.09f))
                else Modifier,
            )
            .then(
                when {
                    selected != null -> Modifier.toggleable(selected, role = Role.Checkbox) { onClick() }
                    onHold != null -> Modifier.combinedClickable(
                        role = Role.Button,
                        onLongClickLabel = "انتخاب",
                        onLongClick = onHold,
                        onClick = onClick,
                    )
                    else -> Modifier.clickable(role = Role.Button, onClick = onClick)
                },
            )
            .then(
                if (pendingWords == null) Modifier
                else Modifier.semantics { contentDescription = pendingWords },
            )
            .padding(vertical = 10.dp, horizontal = Space.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (showIcon) {
            Box {
                CategoryDisc(markFa, ticked = selected == true)
                // Whose row, on the disc's edge — the face they picked ([MemberFace]),
                // shrunk to a badge. A badge rather than a disc of its own because the disc's
                // hue is the category and stays the first thing the eye reads; on a shared
                // ledger *who* is the second question, and the corner answers it before the
                // «از …» text is reached. Ringed in the background colour so it sits on the
                // disc instead of bleeding into it. Absent on a ledger of one, like everything
                // else that names an owner. Silent to TalkBack: the visible «از …» text
                // already says the name in full, and a bare letter or face is noise.
                if (entry.ownerName.isNotBlank()) {
                    Box(
                        Modifier
                            .align(Alignment.BottomStart)
                            // Sitting *on* the disc's line, not inside it. Pinned flat to the
                            // corner, a 24.dp badge has its centre 10.dp out from the middle of
                            // a 22.dp radius — that is the disc's open field, and the badge
                            // reads as floating in it, half over the mark. Pushed out along the
                            // diagonal until the centre lands on the circumference: 14.dp
                            // start-ward and 17.dp down measures 22.02.dp from the middle. x is
                            // counted from the start edge, so out of the corner is negative.
                            // The diagonal leans low on purpose — the row lends 10.dp above and
                            // below to the overhang but only Space.xs at the start, and the
                            // sideways half has to stay inside the row's own clip.
                            .offset(x = -Space.xs, y = 7.dp)
                            .size(24.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.background)
                            .padding(1.5.dp)
                            .clearAndSetSemantics {},
                    ) {
                        MemberFace(entry.ownerName, entry.ownerAvatar, size = 21.dp)
                    }
                }
            }
            Spacer(Modifier.width(Space.m))
        }
        Column(Modifier.weight(1f)) {
            Text(
                txnTitleFa(txn),
                fontSize = 16.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onBackground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 2.dp)) {
                Text(
                    line ?: categoryFa,
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (entry.ownerName.isNotBlank()) {
                    Spacer(Modifier.width(Space.xs))
                    Text(
                        "از ${entry.ownerName}",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                        maxLines = 1,
                    )
                }
                if (entry.needsReview && !entry.transfer) {
                    Spacer(Modifier.width(Space.xs))
                    // A dot, not a warning. Nothing here is wrong; something is merely
                    // unconfirmed — and it wears the caution amber, because both greens on
                    // this screen already mean money.
                    Box(
                        Modifier
                            .size(6.dp)
                            .clip(RoundedCornerShape(3.dp))
                            .background(MaterialTheme.colorScheme.secondary),
                    )
                }
            }
        }
        Spacer(Modifier.width(Space.s))
        if (rial != null) {
            Text(
                signedFigure(ledgerAmountParts(rial, incoming)),
                style = figureStyle(tone, FontWeight.Bold),
                fontSize = 15.sp,
                maxLines = 1,
                autoSize = if (fullAmounts) TextAutoSize.StepBased(amountMin(12.sp), 15.sp) else null,
                modifier = if (fullAmounts) Modifier.widthIn(max = 148.dp) else Modifier,
                textDecoration = if (entry.transfer) TextDecoration.LineThrough else null,
            )
        } else {
            Text(
                "مانده",
                fontSize = 12.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/**
 * A row's category disc: same mark *and* same colour as the grid she chose it in — a hundred rows
 * are read by the disc at the start of the line long before the word is. «دسته‌بندی نشده» has no
 * mark of its own, falls to DOTS, and DOTS is the one entry in [categoryHue] that returns muted
 * text rather than a hue — a row still waiting for her stays grey while every filed row beside it
 * carries colour, which is the distinction the disc is for.
 */
@Composable
internal fun CategoryDisc(markFa: String, /** Picked in دفتر's selection: the tick stands where the mark was. */ ticked: Boolean = false) {
    val hue = categoryHue(markFa)
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(if (ticked) MaterialTheme.colorScheme.primary else hue.copy(alpha = 0.16f)),
        contentAlignment = Alignment.Center,
    ) {
        if (ticked) CheckMark(MaterialTheme.colorScheme.onPrimary, size = 22.dp, stroke = 2.6.dp)
        else CategoryIcon(markFa, hue, size = 22.dp, stroke = 1.8.dp)
    }
}

/**
 * Nothing to show. When that is because of where she started the ledger, it says so instead —
 * «turn the messages on» would be the wrong answer to a ledger she emptied on purpose.
 *
 * Otherwise it says what will fill it: with the bank messages read, the next one will; with them
 * off, nothing will until they are on, and the pill opens the room that turns them on.
 */
@Composable
private fun EmptyLedger(startsOn: Long, smsEnabled: Boolean, onSmsSettings: (() -> Unit)?) {
    val off = startsOn <= 0L && !smsEnabled
    Column(
        Modifier.fillMaxSize().padding(Space.xl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        // The tab's own mark on the standard empty-state disc, as دارایی and گزارش‌ها draw theirs.
        val ink = MaterialTheme.colorScheme.onPrimaryContainer
        Box(
            Modifier
                .size(84.dp)
                .clip(CircleShape)
                .background(MaterialTheme.colorScheme.primaryContainer),
            contentAlignment = Alignment.Center,
        ) { Canvas(Modifier.size(36.dp)) { drawLedger(ink) } }
        Spacer(Modifier.height(Space.xl))
        Text(
            when {
                startsOn > 0L -> "از ${reportMonthOf(startsOn).fa} به بعد هنوز تراکنشی نیست"
                off -> "پیامک‌های بانکی خاموشن"
                else -> "هنوز هیچ تراکنشی نیست"
            },
            fontSize = 22.sp,
            fontWeight = FontWeight.ExtraBold,
            textAlign = TextAlign.Center,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Spacer(Modifier.height(Space.s))
        Text(
            when {
                startsOn > 0L -> setAsideFa(startsOn)
                off -> "از تنظیمات روشنشون کن تا دفترت خودش پر بشه."
                else -> "اولین پیامک بانکی که برسه، اینجا خودش پر می‌شه."
            },
            fontSize = 15.sp,
            lineHeight = 25.sp,
            textAlign = TextAlign.Center,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (off && onSmsSettings != null) {
            Spacer(Modifier.height(Space.l))
            PillButton("روشن کردن پیامک‌ها", onSmsSettings)
        }
    }
}

/**
 * What a start leaves out of دفتر and where it comes back — said wherever the months would be.
 * The room's name is held together, so «وضعیت» and «دفتر» never land on two lines of a centred
 * note: an ordinary space with a word joiner after it, because a no-break space draws wider than
 * Modam's own space and left a visible hole in the name.
 */
internal fun setAsideFa(startsOn: Long): String =
    "تراکنش‌های قبل از ${reportMonthOf(startsOn).fa} کنار گذاشته شدن؛ از «وضعیت \u2060دفتر» توی تنظیمات برمی‌گردن."


internal fun bankNameOf(bank: String): String =
    runCatching { Bank.valueOf(bank) }.getOrDefault(Bank.OTHER).fa

/**
 * What one transaction is called wherever it is named on its own: the merchant, or the bank that
 * reported it when the message named nobody.
 *
 * One function because the row, the hero at the top of a card and the notification that asks her to
 * file it are all naming the same thing, and three copies of the fallback would be three chances for
 * one of them to call it «بانک» while the others call it «بانک سامان».
 */
internal fun txnTitleFa(txn: Txn): String = txn.merchant.ifBlank {
    if (txn.sourceKind == "manual") "مورد دستی" else bankNameOf(txn.bank)
}

@Composable
fun TransactionScreen(
    entry: LedgerEntry,
    categories: List<Category>,
    onCategorise: (LedgerEntry, String, Boolean) -> Unit,
    onLoadSource: suspend (LedgerEntry) -> String,
    onBack: () -> Unit,
    /** What she files things under, which decides the order of the grid. */
    categoryUse: Map<String, Double> = emptyMap(),
    /** Her note on this transaction. Null hides the section — the deck has no room for prose. */
    onNote: ((LedgerEntry, String) -> Unit)? = null,
    /** The notes she has written before, offered under hers — see [NoteSuggestions]. */
    notes: List<NoteUse> = emptyList(),
    /** Takes back a hand-entered row. Only ever offered on one — a message is evidence. */
    onDelete: ((LedgerEntry) -> Unit)? = null,
    /**
     * Her figure, day, member and direction for one of this phone's own rows — see `Edits.kt`.
     * Null leaves that one as it stands. Offered on the rows [onDelete] is: another member's row
     * is theirs.
     */
    onEdit: ((LedgerEntry, Long?, Long?, String?, String?) -> Unit)? = null,
    /** Back to the figure, day and direction the row came with. */
    onRevertEdits: ((LedgerEntry) -> Unit)? = null,
    /** The household, for «خرج کی بود؟». Fewer than two and the question is not asked. */
    members: List<FamilyMember> = emptyList(),
    /** The row in parts, or with none whole again — see [SplitSheet]. */
    onSplit: ((LedgerEntry, List<Pair<String, Long>>) -> Unit)? = null,
    /** «برای موارد مشابه» flipped on a row already filed: teach it now, or take it back. */
    onLearnSimilar: ((LedgerEntry, Boolean) -> Unit)? = null,
    /** A category of her own, made right here where its absence was discovered. */
    onCreateCategory: ((String, String, CategoryGlyph) -> Unit)? = null,
    /** Her installment plans, for the «قسط» section and [InstallmentLinkSheet]. */
    installments: List<InstallmentProgress> = emptyList(),
    /**
     * Links this payment to a plan, or with null to none. Null when it cannot pay one — somebody
     * else's row, or money that came in — and then the section is not offered at all.
     */
    onInstallmentPayment: ((LedgerEntry, String?) -> Unit)? = null,
    /** A plan made from this payment, which becomes its first installment. */
    onCreateInstallment: ((LedgerEntry, String, Long, Int, Int?, BillCycle) -> Unit)? = null,
    /** Everyone in طلب و بدهی, for the «قرض» section and [LoanLinkSheet]. */
    loanViews: List<LoanView> = emptyList(),
    loanLinks: Map<String, LoanLink> = emptyMap(),
    loanType: (String) -> AssetType = { resolveType(it, emptyList()) },
    /** Says whose money this was, or with null nobody's. Null where the row cannot be linked. */
    onLoanLink: ((LedgerEntry, String?) -> Unit)? = null,
    onCreateLoanPerson: ((LedgerEntry, String) -> Unit)? = null,
) {
    val txn = entry.txn
    val incoming = txn.direction == "in"
    var learnSimilar by rememberSaveable(txn.ref) { mutableStateOf(false) }
    var linking by rememberSaveable(txn.ref) { mutableStateOf(false) }
    var lending by rememberSaveable(txn.ref) { mutableStateOf(false) }
    val paidPlan = installmentPaidBy(txn.ref, installments)
    val loanPerson = loanLinks[txn.ref]?.personId
    val loanView = loanViews.firstOrNull { it.person.id == loanPerson }
    var chosen by remember(txn.ref) { mutableStateOf(entry.categoryId) }
    var source by remember(txn.ref) { mutableStateOf<String?>(null) }
    var makingCategory by rememberSaveable(txn.ref) { mutableStateOf(false) }
    var editing by rememberSaveable(txn.ref) { mutableStateOf(false) }
    var splitting by rememberSaveable(txn.ref) { mutableStateOf(false) }
    val canEdit = onEdit != null && editable(entry)
    val canSplit = onSplit != null && splittable(entry)

    LaunchedEffect(txn.ref) { source = onLoadSource(entry) }
    LaunchedEffect(entry.categoryId) { chosen = entry.categoryId }

    val details = transactionDetails(entry)
    // Worked out once for this transaction and held there. The order follows what she files
    // things under, and filing this one changes that — so recomputing on every recomposition
    // would rearrange the grid under her thumb in the instant after she tapped it. It settles
    // into its new order the next time she opens a transaction, which is the first moment the
    // rearrangement can help rather than startle.
    // Its direction too: turned in the edit sheet, the row now wants the other side's grid.
    val choices = remember(txn.ref, txn.direction, categories) {
        categoryChoices(categories, txn.direction, categoryUse)
    }

    // The hero bleeds to both edges and under the status bar, so the gutter belongs to the
    // items rather than to the list.
    val gutter = Modifier.padding(horizontal = Space.xl)

    Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .navigationBarsPadding()
                // Edge to edge, the keyboard is an inset like any other: without this it covered
                // the note field and its suggestions instead of the list scrolling them above it.
                .imePadding(),
            // The foot every page leaves under its last act (a person's, a bank's): the delete
            // pair is never the screen's edge.
            contentPadding = PaddingValues(bottom = Space.huge),
        ) {
            item(key = "hero") {
                TransactionHero(
                    entry = entry,
                    incoming = incoming,
                    onBack = onBack,
                )
            }

            item(key = "category_heading") {
                Column(gutter) {
                    Spacer(Modifier.height(Space.xxl))
                    Text(
                        "دسته‌بندی",
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onBackground,
                        modifier = Modifier.semantics { heading() },
                    )
                    // No caption for an ordinary filed row: the chosen tile already says which.
                    when {
                        entry.transfer -> "این مورد انتقال تشخیص داده شده. با انتخاب یک دسته می‌تونی اصلاحش کنی."
                        entry.split.isNotEmpty() -> "بین این دسته‌ها تقسیم شده. با زدن یک دسته، کلش همون دسته حساب می‌شه."
                        entry.needsReview -> "دسته درست رو بزن تا این مورد تایید بشه."
                        else -> null
                    }?.let { caption ->
                        Spacer(Modifier.height(Space.xs))
                        Text(
                            caption,
                            fontSize = 13.sp,
                            lineHeight = 22.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (entry.split.isNotEmpty()) {
                        Spacer(Modifier.height(Space.m))
                        SplitPanel(entry.split)
                    }
                    Spacer(Modifier.height(Space.l))
                }
            }

            item(key = "categories") {
                // A grid, not a stack of full-width rows: seventeen categories are five lines
                // instead of seventeen screens' worth of scrolling, and the one already on this
                // transaction is visible without hunting for it.
                CategoryGrid(
                    choices = choices,
                    selectedId = chosen,
                    onPick = { category ->
                        chosen = category.id
                        onCategorise(entry, category.id, learnSimilar)
                        // Filed as a قسط, the next question is which one — asked while the payment
                        // is in front of her, and not again once it is answered.
                        if (category.id == CAT_INSTALMENT && onInstallmentPayment != null && paidPlan == null) {
                            linking = true
                        }
                        // Filed as قرض, the next question is whose — the same moment, the same rule.
                        if (isLoanCategory(category.id) && onLoanLink != null && loanView == null) lending = true
                    },
                    modifier = gutter,
                    onAdd = onCreateCategory?.let { { makingCategory = true } },
                )
            }

            // Under the grid, because it is seldom wanted — which also means it is as often
            // flipped after the pick as before it. On a row already filed it acts at once, and
            // off takes back what on taught; on one still waiting it rides the next pick.
            item(key = "learn") {
                Column(gutter) {
                    Spacer(Modifier.height(Space.m))
                    LearnSimilarToggle(txn, learnSimilar) { on ->
                        learnSimilar = on
                        if (onLearnSimilar != null && !entry.needsReview && !entry.transfer && entry.split.isEmpty()) {
                            onLearnSimilar(entry, on)
                        }
                    }
                }
            }

            // Right under the grid that raised it: a قسط و وام payment, or any payment already
            // linked, says which plan it paid, and the card is the way to change that.
            if (onInstallmentPayment != null && (chosen == CAT_INSTALMENT || paidPlan != null)) {
                item(key = "installment") {
                    Column(gutter) {
                        Spacer(Modifier.height(Space.xxl))
                        SectionHeading(if (paidPlan?.plan?.isBill == true) "خرج ثابت" else "قسط")
                        Spacer(Modifier.height(Space.m))
                        InstallmentLinkRow(paidPlan, onOpen = { linking = true })
                    }
                }
            }

            // Whose money it was, under the grid that raised it: a قرض row, or any row already linked.
            if (onLoanLink != null && (isLoanCategory(chosen) || loanView != null)) {
                item(key = "loan") {
                    Column(gutter) {
                        Spacer(Modifier.height(Space.xxl))
                        SectionHeading("قرض")
                        Spacer(Modifier.height(Space.m))
                        LoanLinkRow(entry, loanView, loanType, onOpen = { lending = true })
                    }
                }
            }

            if (onNote != null) {
                item(key = "note") {
                    Column(gutter) {
                        Spacer(Modifier.height(Space.xxl))
                        SectionHeading("یادداشت")
                        Spacer(Modifier.height(Space.m))
                        NoteField(entry, onNote, notes, chosen)
                    }
                }
            }

            item(key = "details") {
                Column(gutter) {
                    Spacer(Modifier.height(Space.xxl))
                    SectionHeading("جزئیات")
                    Spacer(Modifier.height(Space.m))
                    DetailsPanel(details)
                }
            }

            item(key = "source") {
                Column(gutter) {
                    Spacer(Modifier.height(Space.xxl))
                    SectionHeading("منبع")
                    Spacer(Modifier.height(Space.m))
                    // Whole and selectable here, where the message is the subject of the screen
                    // rather than one of the things on it. The deck shows the same text with a
                    // floor under it, because there the grid has to stay reachable.
                    SelectionContainer {
                        Text(
                            sourceText(entry, source),
                            fontSize = 13.sp,
                            lineHeight = 23.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.panel(),
                        )
                    }
                }
            }

            // The acts on the row itself, at its foot — see [TxnActs]. Delete only on this phone's
            // own rows — `m:` typed in, `s:` read from a message; a row another member shared
            // (`f:`) is theirs to delete, not ours. The message itself stays in the archive
            // either way: deleting an SMS row hides what was made of it, it does not destroy
            // evidence.
            val canDelete = onDelete != null && (txn.ref.startsWith("m:") || txn.ref.startsWith("s:"))
            if (canEdit || canSplit || canDelete) {
                item(key = "acts") {
                    TxnActs(
                        entry = entry,
                        onEdit = { editing = true }.takeIf { canEdit },
                        onSplit = { splitting = true }.takeIf { canSplit },
                        onDelete = { onDelete?.invoke(entry); onBack() }.takeIf { canDelete },
                        modifier = gutter.padding(top = Space.xxl),
                    )
                }
            }
        }
    }

    if (makingCategory && onCreateCategory != null) {
        CategorySheet(
            taken = categories.map { it.nameFa },
            initialKind = if (incoming) CategoryKind.INCOME else CategoryKind.EXPENSE,
            onSave = onCreateCategory,
            onDismiss = { makingCategory = false },
        )
    }

    if (linking && onInstallmentPayment != null && onCreateInstallment != null) {
        InstallmentLinkSheet(
            entry = entry,
            installments = installments,
            onLink = { onInstallmentPayment(entry, it) },
            onCreate = { name, payment, count, rate, cycle -> onCreateInstallment(entry, name, payment, count, rate, cycle) },
            onDismiss = { linking = false },
        )
    }

    if (editing && onEdit != null) {
        EditTxnSheet(
            entry = entry,
            members = members,
            onSave = { rial, day, member, direction -> onEdit(entry, rial, day, member, direction) },
            onRevert = onRevertEdits?.takeIf { entry.edited }?.let { revert -> { revert(entry) } },
            onDismiss = { editing = false },
        )
    }

    if (splitting && onSplit != null) {
        SplitSheet(
            entry = entry,
            categories = categories,
            categoryUse = categoryUse,
            onSave = { parts -> onSplit(entry, parts) },
            onDismiss = { splitting = false },
        )
    }

    if (lending && onLoanLink != null && onCreateLoanPerson != null) {
        LoanLinkSheet(
            entry = entry,
            views = loanViews,
            current = loanView?.person?.id,
            type = loanType,
            onLink = { onLoanLink(entry, it) },
            onCreate = { onCreateLoanPerson(entry, it) },
            onDismiss = { lending = false },
        )
    }
}

/**
 * «برای موارد مشابه هم همین دسته» — the one switch both filing surfaces share.
 *
 * The deck used to ask this as a two-button sheet after every pick, which was this switch wearing
 * a heavier costume — and «فقط همین یکی» is the answer nine times out of ten, so the sheet was a
 * tax on the common case. One control, one default, both screens: off, because a standing rule is
 * the exception she opts into, never the price of filing one receipt.
 *
 * Switched on, the caption becomes [learnedRule]'s exact promise for this transaction — «همیشه»
 * must never be a surprise afterwards, and what it keys on differs card by card.
 */
@Composable
private fun LearnSimilarToggle(txn: Txn, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.field))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .toggleable(
                value = checked,
                role = Role.Switch,
                onValueChange = onChange,
            )
            .padding(Space.m),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                "برای موارد مشابه هم همین دسته",
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Text(
                if (checked) learnedRule(txn) else "موارد قبلی و بعدی مشابه هم اصلاح می‌شن",
                fontSize = 12.sp,
                lineHeight = 19.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Spacer(Modifier.width(Space.m))
        Switch(checked = checked, onCheckedChange = null)
    }
}

/**
 * Words about the row, kept as she leaves them.
 *
 * There is no save. A note is not a form, and its save pill was one more thing to finish first:
 * on the deck a category tap moves to the next card, and words typed before it and never saved
 * went with the card. So what she typed is kept the moment she leaves it — the field let go, the
 * page or card closed, the app sent away — and a suggestion the moment it is tapped. Only what she
 * changed is written: [kept] is what the field opened with or last wrote, so a note another member
 * edits while this page is open is not overwritten by the copy it opened with.
 *
 * A note is the household's, not one phone's, so the words here can be somebody else's — and
 * when they are, the line underneath says whose before she edits over them. Her own note gets
 * no byline: «یادداشت از سهیل» on her own sentence is the app telling her who she is.
 */
@Composable
private fun NoteField(
    entry: LedgerEntry,
    onNote: (LedgerEntry, String) -> Unit,
    notes: List<NoteUse>,
    categoryId: String?,
) {
    val ref = entry.txn.ref
    var draft by rememberSaveable(ref) { mutableStateOf(entry.note) }
    var kept by rememberSaveable(ref) { mutableStateOf(entry.note.trim()) }
    val focus = LocalFocusManager.current
    fun keep() {
        val next = draft.trim()
        if (next != kept) {
            kept = next
            onNote(entry, next)
        }
    }
    // The card or page going away, and the app going to the background: a process killed there
    // would take an unkept draft with it.
    DisposableEffect(ref) { onDispose { keep() } }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { keep() }
    Column {
        OutlinedTextField(
            value = draft,
            onValueChange = { draft = it.take(MAX_NOTE_CHARS) },
            placeholder = { Text("مثلاً کادوی تولد مامان") },
            shape = RoundedCornerShape(Radius.field),
            minLines = 2,
            modifier = Modifier
                .fillMaxWidth()
                .onFocusChanged { if (!it.isFocused) keep() }
                .semantics { contentDescription = "یادداشت تراکنش" },
        )
        if (entry.noteAuthorName.isNotBlank()) {
            Spacer(Modifier.height(Space.s))
            Text(
                "یادداشت از ${entry.noteAuthorName}",
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        // While she is writing one, not under a note already kept.
        if (draft.isBlank() || draft.trim() != kept) {
            NoteSuggestions(notes, draft, categoryId) {
                draft = it
                keep()
                // A pick is a finished note: the keyboard goes with it.
                focus.clearFocus()
            }
        }
    }
}

/**
 * The notes she keeps writing, under a note field — see [noteSuggestions]. This is what makes
 * «یادداشت به یادداشت» in the report add up: «شیر» picked is «شیر» spelled the same way every time.
 *
 * Words offered to the field, not acts, so not pills. Filled pills under the field read as more
 * buttons beside its save. These are outlined and a size under a chip, on the one line a keyboard
 * puts its guesses on, scrolling rather than wrapping so the page under them does not jump with
 * every letter. Drawn at 32dp and touched at 48, which Compose gives any smaller clickable; the
 * row's own padding holds that 48 so the strip does not clip it.
 */
@Composable
internal fun NoteSuggestions(notes: List<NoteUse>, draft: String, categoryId: String?, onPick: (String) -> Unit) {
    val offered = remember(notes, draft, categoryId) { noteSuggestions(notes, draft, categoryId) }
    SuggestionStrip(offered, "نوشتن همین یادداشت", onPick)
}

/** Words offered to a field, [NoteSuggestions]' make; [pickLabel] is what TalkBack says a tap does. */
@Composable
internal fun SuggestionStrip(offered: List<String>, pickLabel: String, onPick: (String) -> Unit) {
    if (offered.isEmpty()) return
    val shape = RoundedCornerShape(Radius.pill)
    Row(
        Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(vertical = Space.s),
        horizontalArrangement = Arrangement.spacedBy(Space.s),
    ) {
        for (text in offered) {
            Box(
                Modifier
                    .clip(shape)
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
                    .clickable(role = Role.Button, onClickLabel = pickLabel) { onPick(text) }
                    .heightIn(min = 32.dp)
                    .widthIn(max = 240.dp)
                    .padding(horizontal = Space.m),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/**
 * Everything the app knows about one transaction that is not its figure, in reading order.
 *
 * Built here rather than on the screen that shows it, because two screens now show it: the
 * transaction page and the deck. A card in the deck is the same transaction it would be one tap
 * further in, and «which of the two am I looking at» must never change what the app says about it.
 */
private fun transactionDetails(entry: LedgerEntry): List<Pair<String, String>> {
    val txn = entry.txn
    return buildList {
        add("نوع" to when (txn.direction) {
            "in" -> "واریز"
            "out" -> "برداشت"
            else -> "نامشخص"
        })
        entry.ownerName.takeIf { it.isNotBlank() }?.let { add("صاحب تراکنش" to it) }
        entry.categoryEditorName.takeIf { it.isNotBlank() }?.let { add("دسته‌بندی توسط" to it) }
        if (entry.edited) add("ویرایش" to "نوع، مبلغ یا تاریخش دستی اصلاح شده")
        // The field above says «امروز» for the two days she is thinking about, so the written-out
        // date belongs here — with the minute beside it, which nothing else on the screen states.
        // «زمان ثبت» below is a different fact: the stamp the bank itself printed in the message,
        // which is often the date alone and can lag the minute the message actually arrived.
        add("تاریخ" to faMoment(txn.at, txn.day))
        add("ثبت شده از" to if (txn.sourceKind == "manual") "ورود دستی" else bankNameOf(txn.bank))
        // A typed row on a bank she keeps by hand moved that bank's figure; which one is stated.
        if (txn.ref.startsWith("m:") && txn.accountId != "MANUAL") add("حساب" to bankNameOf(txn.accountId.substringBefore(':')))
        txn.printedAt.takeIf { it.isNotBlank() }?.let { add("زمان ثبت" to bidi(it)) }
        txn.mask.takeIf { it.isNotBlank() }?.let { add("کارت یا حساب" to bidi(it)) }
        txn.refNo.takeIf { it.isNotBlank() }?.let { add("شماره پیگیری" to bidi(it)) }
        txn.balanceRial?.let { add("مانده بعد از تراکنش" to bidi("${faCompact(tomanOf(it))} $moneyUnit")) }
        txn.feeRial?.takeIf { it > 0 }?.let { add("کارمزد" to bidi("${faCompact(tomanOf(it))} $moneyUnit")) }
    }
}

/** «جزئیات», «منبع» — the one heading a band of a transaction sits under, on either screen. */
@Composable
private fun SectionHeading(text: String) {
    Text(
        text,
        fontSize = 18.sp,
        fontWeight = FontWeight.Bold,
        color = MaterialTheme.colorScheme.onBackground,
        modifier = Modifier.semantics { heading() },
    )
}

/** [transactionDetails], as the panel both screens set it in. */
@Composable
private fun DetailsPanel(details: List<Pair<String, String>>) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.card))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .padding(horizontal = Space.l, vertical = Space.m),
    ) {
        details.forEach { (label, value) -> DetailRow(label, value) }
    }
}

/**
 * The message the row was read out of, or the reason it is not here to be read.
 *
 * One function for two screens: the transaction page files it under «منبع», and the deck asks its
 * whole question *about* it. «Why can I not see the text» must not have two different answers
 * depending on which screen she happens to be standing on.
 *
 * [LedgerEntry.ownerMemberId] is not the field to test. That one is filled in with the local
 * member when the transaction is this phone's own, so it is non-blank for almost every row here;
 * `txn.ownerMemberId` is blank unless the row arrived from somebody else's phone, which is the
 * only case where the body genuinely is not on this device.
 */
private fun sourceText(entry: LedgerEntry, source: String?): String = when {
    entry.txn.sourceKind == "manual" -> "این مورد دستی ثبت شده."
    entry.txn.ownerMemberId.isNotBlank() ->
        "متن خام پیامک فقط روی گوشی ${entry.ownerName.ifBlank { "صاحب تراکنش" }} نگه داشته می‌شه."
    source == null -> "در حال خواندن پیامک اصلی..."
    source.isBlank() -> "متن پیامک اصلی پیدا نشد."
    else -> source
}

/**
 * The message the card was read out of, in the panel the transaction page sets it in.
 *
 * The deck used to ask «این خرج رو چی حساب کنم؟» over a bank name, a figure, and nothing else —
 * and the parser reads no merchant out of a transfer, so on those cards the bank name *was* the
 * whole card. A hundred and fifty million Toman from بانک سامان is not a question anybody can
 * answer. The message is, and it was already on the phone: the transaction page has printed it
 * since the beginning, one tap away in a screen the deck does not go through.
 *
 * The one difference from that page is a floor of four lines. Banks write with hard line breaks
 * and Blu takes seven of them to say a hundred million Toman arrived, so printed whole under a
 * grid that already fills the screen it is a scroll with no end in sight. Four lines and a tap
 * for the rest; nothing is hidden, only folded.
 */
@Composable
private fun SourcePreview(entry: LedgerEntry, source: String?) {
    val txn = entry.txn
    var expanded by rememberSaveable(txn.ref) { mutableStateOf(false) }
    // Set by the layout rather than guessed from the string: a message wraps differently at every
    // system font size, and «متن کامل» on a message already showing all of itself is a promise of
    // something that is not there.
    var clipped by remember(txn.ref, source) { mutableStateOf(false) }
    Column(
        Modifier
            .then(
                if (clipped || expanded) {
                    Modifier.clickable(role = Role.Button) { expanded = !expanded }
                } else {
                    Modifier
                }
            )
            .panel(),
    ) {
        Text(
            sourceText(entry, source),
            fontSize = 13.sp,
            lineHeight = 23.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = if (expanded) Int.MAX_VALUE else 4,
            overflow = TextOverflow.Ellipsis,
            // Sticky: expanded, nothing overflows any more, and the way back would vanish under
            // her finger the moment she took it.
            onTextLayout = { if (it.hasVisualOverflow) clipped = true },
        )
        if (clipped || expanded) {
            Spacer(Modifier.height(Space.s))
            Text(
                if (expanded) "کوتاه‌تر" else "متن کامل پیامک",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.primary,
            )
        }
    }
}

/**
 * The transaction, in the field the app keeps for a figure that stands on its own.
 *
 * This screen is about one number, and it was setting that number two sizes down from the home
 * total inside a grey card — opting out of the app's strongest device on the one screen with
 * the strongest claim to it. Gold stays the net worth's alone: up here the figure speaks in the
 * ledger's own in/out colours, because whether money came or went is the first thing to read on
 * a transaction and the last thing that should need a second glance.
 */
@Composable
private fun TransactionHero(
    entry: LedgerEntry,
    incoming: Boolean,
    onBack: () -> Unit,
    backLabel: String = "برگشت",
    /** Progress, when the transaction is one of a run being worked through. */
    note: String? = null,
) {
    val txn = entry.txn
    val tone = if (incoming) Hero.mint else Hero.strong
    // A card floating on the paper, like the hero it echoes — it takes the glass inset and the
    // page gutter itself, because the lists it heads are edge-to-edge scrollers.
    HeroPanel(
        Modifier
            .statusBarsPadding()
            .padding(horizontal = Space.xl)
            .padding(top = Space.s),
    ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    faDayMoment(txn.at, txn.day),
                    fontSize = 15.sp,
                    color = Hero.muted,
                    modifier = Modifier.weight(1f),
                )
                note?.let {
                    Text(
                        it,
                        fontSize = 13.sp,
                        fontFamily = ModamFigures,
                        color = Hero.muted,
                    )
                }
                Spacer(Modifier.width(Space.m))
                PillButton(backLabel, onBack, voice = ButtonVoice.HERO)
            }

            Spacer(Modifier.height(Space.s))
            Text(
                txnTitleFa(txn),
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                color = Hero.strong,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.semantics { heading() },
            )

            Spacer(Modifier.height(Space.xs))
            txn.amountRial?.let { rial ->
                val toman = tomanOf(rial)
                BasicText(
                    // Three steps down, and the first one is what keeps the sign a sign. The
                    // sign travels with the digits; «میلیون» and «تومان» stay in the RTL line so
                    // the phrase still ends where a Persian sentence ends.
                    text = heroFigure(signedFigure(faSignedParts(toman, incoming), step = 0.58f), tone),
                    maxLines = 1,
                    autoSize = TextAutoSize.StepBased(minFontSize = amountMin(24.sp), maxFontSize = 52.sp),
                    style = figureStyle(tone, FontWeight.Black),
                )
                // faCompact truncates, so the words are the only exact figure on this screen —
                // and the check against reading a میلیون as a میلیارد.
                faWordsToman(toman)?.let { words ->
                    Text(
                        words,
                        fontSize = 14.sp,
                        lineHeight = 24.sp,
                        color = Hero.strong.copy(alpha = 0.93f),
                        modifier = Modifier.padding(top = Space.s),
                    )
                }
            } ?: Text(
                "مبلغ در پیامک مشخص نشده",
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                // The field's one caution colour: green up here already means «the answer».
                color = Hero.warn,
                modifier = Modifier.padding(top = Space.s),
            )
    }
}

/** Four across. Three wastes the row on «خواربار»; five puts «پس‌انداز و سرمایه» on three lines. */
private const val CATEGORY_COLUMNS = 4

/**
 * The categories, as a grid of equal cells rather than a wrap of pills.
 *
 * Pills are sized by their labels, and Persian category names run from three characters to
 * seventeen — so the wrap came out three-two-three-three-two with both edges ragged, and the
 * only thing the eye could do with it was read every word in order. Nothing about it said these
 * are seventeen of one kind of thing. A fixed column does, and it is what lets the mark and its
 * colour do the finding instead of the text.
 *
 * [Modifier.weight] is what makes the cells equal, which is also why the short last row has to
 * be padded: four tiles of one width and then one tile of four widths is not a grid.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CategoryGrid(
    choices: List<Category>,
    selectedId: String?,
    onPick: (Category) -> Unit,
    modifier: Modifier = Modifier,
    // What «selected» means differs by screen: on a transaction it is what the entry is filed
    // as; in the deck it is what she has just picked and not yet confirmed.
    selectedLabel: String = "دسته فعلی",
    /**
     * The way to a category that is not here yet, as the grid's own last cell. The moment she
     * discovers a category is missing is the moment she is looking at this grid — sending her
     * to تنظیمات for it was asking her to remember the errand through two screens.
     */
    onAdd: (() -> Unit)? = null,
) {
    FlowRow(
        modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(Space.s),
        verticalArrangement = Arrangement.spacedBy(Space.s),
        maxItemsInEachRow = CATEGORY_COLUMNS,
    ) {
        choices.forEach { category ->
            CategoryTile(
                category = category,
                selected = category.id == selectedId,
                onClick = { onPick(category) },
                selectedLabel = selectedLabel,
                // fillMaxRowHeight so a two-line label in one cell lifts its whole row instead
                // of leaving its neighbours short and the row bottom broken.
                modifier = Modifier.weight(1f).fillMaxRowHeight(),
            )
        }
        if (onAdd != null) {
            AddCategoryTile(onAdd, Modifier.weight(1f).fillMaxRowHeight())
        }
        val cells = choices.size + if (onAdd != null) 1 else 0
        repeat((CATEGORY_COLUMNS - cells % CATEGORY_COLUMNS) % CATEGORY_COLUMNS) {
            Spacer(Modifier.weight(1f))
        }
    }
}

/**
 * A ghost cell, deliberately not a seventeenth filled tile: the categories are answers and this
 * is a door, and drawing the door in the answers' own surface made it read as one of them. The
 * outline is the app's hairline and the ink is `primary`, which is how every other door speaks.
 */
@Composable
private fun AddCategoryTile(onClick: () -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(Radius.field)
    Column(
        modifier
            .clip(shape)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
            .clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 92.dp)
            .padding(horizontal = Space.xs, vertical = Space.m),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(
            Modifier
                .size(36.dp)
                .clip(CircleShape)
                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.14f)),
            contentAlignment = Alignment.Center,
        ) {
            PlusMark(MaterialTheme.colorScheme.primary, size = 18.dp)
        }
        Spacer(Modifier.height(Space.s))
        Text(
            "دستهٔ تازه",
            fontSize = 12.sp,
            lineHeight = 16.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.primary,
            textAlign = TextAlign.Center,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * The chosen category wears the same filled block the selected tab does — the app already says
 * "this one" in `primary`, and the screen whose whole job is choosing was saying it in a
 * container colour a shade off the unselected ones.
 *
 * The mark carries the category's own hue, on a disc of the same hue: a 1.6dp stroke is too
 * little ink to read as colour on its own, and the disc is what gives it area. The label stays
 * `onSurface` throughout — the colour is for finding the cell, never for reading it, so nothing
 * legible depends on a hue.
 *
 * Selecting takes the hue away rather than intensifying it, which looks backwards written down
 * and is right on the screen: «this one» is a thing the app says in exactly one colour, and a
 * grid where the chosen cell is merely a stronger version of its own colour has seventeen cells
 * all claiming it at once.
 *
 * Tapping writes immediately, so the colour landing over [Motion.fast] is the only receipt the
 * choice gets. It is the one authored moment on the screen; a snap reads as a redraw.
 */
@Composable
private fun CategoryTile(
    category: Category,
    selected: Boolean,
    onClick: () -> Unit,
    selectedLabel: String,
    modifier: Modifier = Modifier,
) {
    val hue = categoryHue(category.nameFa)
    val fill by animateColorAsState(
        if (selected) MaterialTheme.colorScheme.primary
        else MaterialTheme.colorScheme.surfaceVariant,
        tween(Motion.fast, easing = Motion.enter),
        label = "tileFill",
    )
    val ink by animateColorAsState(
        if (selected) MaterialTheme.colorScheme.onPrimary
        else MaterialTheme.colorScheme.onSurface,
        tween(Motion.fast, easing = Motion.enter),
        label = "tileInk",
    )
    val mark by animateColorAsState(
        if (selected) MaterialTheme.colorScheme.onPrimary else hue,
        tween(Motion.fast, easing = Motion.enter),
        label = "tileMark",
    )
    Column(
        modifier
            .clip(RoundedCornerShape(Radius.field))
            .background(fill)
            .clickable(role = Role.Button, onClick = onClick)
            // A floor, not a height: at a large system font the label takes a third line and the
            // cell has to grow with it rather than clip it.
            .heightIn(min = 92.dp)
            .padding(horizontal = Space.xs, vertical = Space.m)
            .semantics {
                contentDescription = category.nameFa + if (selected) ", $selectedLabel" else ""
            },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(
            Modifier
                .size(36.dp)
                .clip(CircleShape)
                .background(mark.copy(alpha = 0.18f)),
            contentAlignment = Alignment.Center,
        ) {
            CategoryIcon(category.nameFa, mark, size = 20.dp)
        }
        Spacer(Modifier.height(Space.s))
        Text(
            category.nameFa,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            // One weight for every state. Modam's weight axis changes the advance, so a bold
            // selected label is a wider word — and in a fixed cell that is a word that rewraps
            // under her finger on the tap that chose it.
            fontWeight = FontWeight.SemiBold,
            color = ink,
            textAlign = TextAlign.Center,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun DetailRow(label: String, value: String) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = Space.s),
        verticalAlignment = Alignment.Top,
    ) {
        Text(
            label,
            fontSize = 13.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f),
        )
        Text(
            value,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(1.4f),
        )
    }
}

/**
 * The exception deck.
 *
 * One card at a time, and tapping a category files it on the spot — the same gesture, the same
 * switch and the same default as opening the row from دفتر, because «which of the two screens am
 * I on» must never change what a tap does. «فعلاً نه» writes nothing at all, on purpose: skipping
 * must cost her nothing and must not be recorded as an opinion she does not have.
 *
 * A rule is opted into with [LearnSimilarToggle] *before* the tap, never extracted by a sheet
 * after it: the old two-button question landed on every single card, and «فقط همین یکی» was the
 * answer nine times out of ten.
 */
@Composable
fun ReviewDeck(
    ledger: LedgerView,
    onDecide: (LedgerEntry, String, Boolean) -> Unit,
    onWorthIt: (LedgerEntry, String) -> Unit,
    onLoadSource: suspend (LedgerEntry) -> String,
    onDone: () -> Unit,
    /** The whole backlog at once — see [autoFilePlan]. Null hides the offer. */
    onAutoFile: ((List<Pair<LedgerEntry, String>>) -> Unit)? = null,
    onCreateCategory: ((String, String, CategoryGlyph) -> Unit)? = null,
    /** Her note on the card, so the deck and the transaction page stay one screen. */
    onNote: ((LedgerEntry, String) -> Unit)? = null,
    /** The two ends of the link a قسط و وام filing offers — see [InstallmentLinkSheet]. */
    onInstallmentPayment: ((LedgerEntry, String?) -> Unit)? = null,
    onCreateInstallment: ((LedgerEntry, String, Long, Int, Int?, BillCycle) -> Unit)? = null,
    /** The «به کی دادی؟» a قرض filing raises — see [LoanLinkSheet]. */
    loanViews: List<LoanView> = emptyList(),
    loanType: (String) -> AssetType = { resolveType(it, emptyList()) },
    onLoanLink: ((LedgerEntry, String?) -> Unit)? = null,
    onCreateLoanPerson: ((LedgerEntry, String) -> Unit)? = null,
    /**
     * The acts at the foot of a transaction's page — see [TxnActs] — on the card as well. A note
     * opens this deck, not the row's page, so a row she can only meet here must not be one she
     * can neither split nor take back.
     */
    onDelete: ((LedgerEntry) -> Unit)? = null,
    onEdit: ((LedgerEntry, Long?, Long?, String?, String?) -> Unit)? = null,
    onRevertEdits: ((LedgerEntry) -> Unit)? = null,
    members: List<FamilyMember> = emptyList(),
    onSplit: ((LedgerEntry, List<Pair<String, Long>>) -> Unit)? = null,
) {
    var skipped by rememberSaveable { mutableStateOf(setOf<String>()) }
    // The card being edited or split, held like [linking]: a split files the row, so the deck
    // has moved on before its sheet has closed.
    var editing by remember { mutableStateOf<LedgerEntry?>(null) }
    var splitting by remember { mutableStateOf<LedgerEntry?>(null) }
    // The card she just filed as قرض, for the same reason [linking] outlives its card.
    var lending by remember { mutableStateOf<LedgerEntry?>(null) }
    // The card she just filed as a قسط, held here because the deck has already moved past it: the
    // question of which plan it paid outlives the card that raised it by one tap.
    var linking by remember { mutableStateOf<LedgerEntry?>(null) }
    var autoFiling by remember { mutableStateOf(false) }
    var makingCategory by rememberSaveable { mutableStateOf(false) }
    // Always the head of what is left: answering or skipping a card changes [pending] itself,
    // so there is no position to keep — the deck is a countdown, not a carousel, and the state
    // that pretended otherwise only ever read «۱ از N».
    val pending = ledger.review.filterNot { it.txn.ref in skipped }
    val entry = pending.firstOrNull()

    // Off on every new card, exactly as on the transaction page: a standing rule is opted into
    // per transaction, and a switch that stayed on across cards would write rules she never read.
    var learnSimilar by rememberSaveable(entry?.txn?.ref) { mutableStateOf(false) }

    // The tap's receipt: filing runs off-thread and the card stays up until the ledger comes
    // back, so the tile she chose holds the app's «this one» for that beat. Keyed by card, so
    // the highlight can never survive onto a transaction she has not read.
    var picked by remember(entry?.txn?.ref) { mutableStateOf<String?>(null) }
    // When this card came up. A pick moves the deck on, so the second half of a double-tap
    // landed on the card that replaced it and filed a transaction she had not read; nobody
    // reads a card and answers it inside half a second.
    val shownAt = remember(entry?.txn?.ref) { android.os.SystemClock.uptimeMillis() }

    // Read off the database per card rather than carried in [LedgerView]: the deck holds one
    // card at a time and the view holds three hundred rows, so keeping every message body in
    // memory would be paying for two hundred and ninety-nine she will not read.
    var source by remember(entry?.txn?.ref) { mutableStateOf<String?>(null) }

    // A new card starts at its own top. The deck answers one question and immediately replaces
    // everything under the field with a different transaction, and leaving the old offset in
    // place opened the next one half way down its own message — the two lines that say what it
    // is scrolled off the screen, above a grid asking her to file it. Instant, not animated:
    // this is a replacement, not a movement, and there is no distance to travel.
    val cardScroll = rememberScrollState()
    LaunchedEffect(entry?.txn?.ref) {
        cardScroll.scrollTo(0)
        entry?.let { source = onLoadSource(it) }
    }

    Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            if (entry != null) {
                TransactionHero(
                    entry = entry,
                    incoming = entry.txn.direction == "in",
                    onBack = onDone,
                    backLabel = "بستن",
                    // What is left, not a position: the deck never moves through the list, the
                    // list shrinks — «۱ از ۵۳» claimed a place in a queue nothing was walking.
                    note = "${faNumber(pending.size.toDouble())} مونده",
                )
            }

            Column(
                Modifier
                    .fillMaxSize()
                    .then(if (entry == null) Modifier.systemBarsPadding() else Modifier)
                    // The card shrinks over the keyboard, so the note field scrolls above it and
                    // the pinned row rides on top of it rather than under it.
                    .imePadding()
                    .padding(horizontal = Space.xl),
            ) {
            if (entry == null) {
                // The exceptions are done, so the one optional question gets asked — at most
                // two a week, and only about something large she chose to buy. Asked here
                // rather than mixed into the deck because it is not a correction: nothing is
                // wrong with these, and she is not obliged to have an opinion.
                val asking = remember(ledger) {
                    worthItCandidates(
                        ledger.entries,
                        ledger.worthIt.keys,
                        tehranDay(System.currentTimeMillis()),
                        largeSpendThreshold(ledger.entries),
                    )
                }
                if (asking.isEmpty()) {
                    DeckDone(
                        ledger,
                        onDone,
                        left = setAsideCount(ledger.review, skipped),
                        onAgain = { skipped = emptySet() },
                    )
                } else {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        ScreenTitle("مرور هفتگی")
                        Spacer(Modifier.weight(1f))
                        PillButton("بستن", onDone)
                    }
                    Spacer(Modifier.height(Space.l))
                    for (candidate in asking) {
                        WorthItCard(candidate, onAnswer = { onWorthIt(candidate, it) })
                        Spacer(Modifier.height(Space.m))
                    }
                    PillButton("بعداً", onDone)
                }
                return@Column
            }

            // Per card, and held for as long as that card is up: the deck files as she answers,
            // and a grid that reshuffles between two taps of the same card is one she has to read
            // again from the top.
            val choices = remember(entry.txn.ref, ledger.categories) {
                categoryChoices(ledger.categories, entry.txn.direction, ledger.categoryUse)
            }
            // The card scrolls; the one answer that is always available does not. It is the
            // transaction page's own order under a different heading — the question where that
            // page says «دسته‌بندی», then the same grid, the same «جزئیات», the same «منبع» — so
            // that opening a row and being handed one in the deck are the same screen, and what
            // she learns to look for in either place is where she left it in the other.
            Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(cardScroll)) {
                Spacer(Modifier.height(Space.xl))
                Text(
                    // «خرج» on money that arrived is the question asking her to agree with
                    // something untrue before she has answered it.
                    when (entry.txn.direction) {
                        "in" -> "این واریز رو چی حساب کنم؟"
                        "out" -> "این خرج رو چی حساب کنم؟"
                        else -> "این تراکنش رو چی حساب کنم؟"
                    },
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onBackground,
                    modifier = Modifier.semantics { heading() },
                )
                Spacer(Modifier.height(Space.m))
                CategoryGrid(
                    choices = choices,
                    selectedId = picked,
                    onPick = { category ->
                        if (android.os.SystemClock.uptimeMillis() - shownAt < 500) return@CategoryGrid
                        picked = category.id
                        onDecide(entry, category.id, learnSimilar)
                        if (category.id == CAT_INSTALMENT && onInstallmentPayment != null &&
                            installmentPayable(entry, ledger.mineId) &&
                            installmentPaidBy(entry.txn.ref, ledger.installments) == null
                        ) {
                            linking = entry
                        }
                        if (isLoanCategory(category.id) && onLoanLink != null &&
                            loanLinkable(entry, ledger.mineId) && entry.txn.ref !in ledger.loanLinks
                        ) {
                            lending = entry
                        }
                    },
                    selectedLabel = "انتخاب‌شده",
                    onAdd = onCreateCategory?.let { { makingCategory = true } },
                )
                // Seldom wanted, so under the grid; here it rides the next pick, since a pick
                // moves the deck on.
                Spacer(Modifier.height(Space.m))
                LearnSimilarToggle(entry.txn, learnSimilar) { learnSimilar = it }

                if (onNote != null) {
                    Spacer(Modifier.height(Space.xxl))
                    SectionHeading("یادداشت")
                    Spacer(Modifier.height(Space.m))
                    NoteField(entry, onNote, ledger.notes, picked)
                }

                Spacer(Modifier.height(Space.xxl))
                SectionHeading("جزئیات")
                Spacer(Modifier.height(Space.m))
                DetailsPanel(remember(entry.txn.ref) { transactionDetails(entry) })

                Spacer(Modifier.height(Space.xxl))
                SectionHeading("منبع")
                Spacer(Modifier.height(Space.m))
                SourcePreview(entry, source)

                // The same conditions as on the row's own page: delete only on this phone's rows.
                val canEdit = onEdit != null && editable(entry)
                val canSplit = onSplit != null && splittable(entry)
                val canDelete = onDelete != null &&
                    (entry.txn.ref.startsWith("m:") || entry.txn.ref.startsWith("s:"))
                if (canEdit || canSplit || canDelete) {
                    TxnActs(
                        entry = entry,
                        onEdit = { editing = entry }.takeIf { canEdit },
                        onSplit = { splitting = entry }.takeIf { canSplit },
                        onDelete = onDelete?.takeIf { canDelete }?.let { delete -> { delete(entry) } },
                        modifier = Modifier.padding(top = Space.xxl),
                    )
                }
                Spacer(Modifier.height(Space.l))
            }

            // What stands at the foot needs no category: «فعلاً نه» writes nothing at all, and
            // skipping must cost her nothing. Beside it, only while the backlog is real, is the
            // way out of the whole chore — behind its own sheet, because fifty-three filings in
            // one tap deserve one look at what will happen first.
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(bottom = Space.m)
                    .navigationBarsPadding(),
                horizontalArrangement = Arrangement.spacedBy(Space.s),
            ) {
                PillButton(
                    // Named by what it does — it sets this card aside unanswered and moves on,
                    // which «نه» alone read as a verdict on the question above the grid.
                    "بمونه برای بعد",
                    { skipped = skipped + entry.txn.ref },
                    modifier = Modifier.weight(1f),
                    block = true,
                )
                if (onAutoFile != null && pending.size >= 5) {
                    PillButton(
                        "خودکار برای همه",
                        { autoFiling = true },
                        modifier = Modifier.weight(1f),
                        block = true,
                    )
                }
            }
            }
        }
    }

    if (autoFiling) {
        AutoFileSheet(
            plan = remember(pending) { autoFilePlan(pending) },
            onConfirm = { assignments ->
                onAutoFile?.invoke(assignments)
                autoFiling = false
            },
            onDismiss = { autoFiling = false },
        )
    }

    if (makingCategory && onCreateCategory != null) {
        CategorySheet(
            taken = ledger.categories.map { it.nameFa },
            initialKind = if (entry?.txn?.direction == "in") CategoryKind.INCOME else CategoryKind.EXPENSE,
            onSave = onCreateCategory,
            onDismiss = { makingCategory = false },
        )
    }

    val paid = linking
    if (paid != null && onInstallmentPayment != null && onCreateInstallment != null) {
        InstallmentLinkSheet(
            entry = paid,
            installments = ledger.installments,
            onLink = { onInstallmentPayment(paid, it) },
            onCreate = { name, payment, count, rate, cycle -> onCreateInstallment(paid, name, payment, count, rate, cycle) },
            onDismiss = { linking = null },
        )
    }

    val edited = editing
    if (edited != null && onEdit != null) {
        EditTxnSheet(
            entry = edited,
            members = members,
            onSave = { rial, day, member, direction -> onEdit(edited, rial, day, member, direction) },
            onRevert = onRevertEdits?.takeIf { edited.edited }?.let { revert -> { revert(edited) } },
            onDismiss = { editing = null },
        )
    }

    val parted = splitting
    if (parted != null && onSplit != null) {
        SplitSheet(
            entry = parted,
            categories = ledger.categories,
            categoryUse = ledger.categoryUse,
            onSave = { parts -> onSplit(parted, parts) },
            onDismiss = { splitting = null },
        )
    }

    val lent = lending
    if (lent != null && onLoanLink != null && onCreateLoanPerson != null) {
        LoanLinkSheet(
            entry = lent,
            views = loanViews,
            current = null,
            type = loanType,
            onLink = { onLoanLink(lent, it) },
            onCreate = { onCreateLoanPerson(lent, it) },
            onDismiss = { lending = null },
        )
    }
}

/**
 * The deck with nothing left in it — the state the whole screen exists to reach, so it earns a
 * real moment rather than a line floating on an empty page.
 *
 * Calm on purpose: no confetti and no score, because finishing the homework is meant to be
 * ordinary here. What it does earn is the figure the app is judged on — how much of the month
 * never needed her at all — and the check is drawn in the ledger's own green, the colour a
 * settled figure already speaks in. One number, one sentence, one way back.
 *
 * When the deck ran out only because cards were set aside ([left] of them still waiting), it
 * says so instead: the same make on a neutral disc with the waiting row's three dots, and a way
 * to see those cards again. Claiming «همه‌چی بررسی شد» over skipped cards was false.
 */
@Composable
private fun DeckDone(ledger: LedgerView, onDone: () -> Unit, left: Int = 0, onAgain: () -> Unit = {}) {
    val month = remember(ledger.entries) {
        currentMonthReport(ledger.entries, tehranDay(System.currentTimeMillis()))
    }
    val later = left > 0
    // DOTS on muted ink is how a row still waiting is drawn in دفتر (see [CategoryDisc]).
    val tone = if (later) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.tertiary
    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier.weight(1f).fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Box(
                Modifier
                    .size(96.dp)
                    .clip(CircleShape)
                    .background(tone.copy(alpha = 0.16f)),
                contentAlignment = Alignment.Center,
            ) {
                if (later) GlyphIcon(CategoryGlyph.DOTS, tone, size = 46.dp)
                else CheckMark(tone, size = 46.dp)
            }
            Spacer(Modifier.height(Space.xl))
            Text(
                if (later) "${faNumber(left.toDouble())} مورد موند برای بعد" else "همه‌چی بررسی شد",
                fontSize = 26.sp,
                fontWeight = FontWeight.Black,
                textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(Modifier.height(Space.s))
            Text(
                if (later) "تا تأییدشون نکنی، توی مرور می‌مونن." else "هر رقمی که توی گزارش‌هاست، حالا تأییدشده‌ست.",
                fontSize = 14.sp,
                lineHeight = 23.sp,
                textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            // The receipt for all that tapping, and only when the month has enough rows for a
            // share to mean anything — the same floor the report's own automation line keeps.
            if (!later) month.automaticShare?.takeIf { month.transactions >= 5 }?.let { share ->
                Spacer(Modifier.height(Space.xxl))
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radius.group))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .padding(Space.xl),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        faShare(share),
                        style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.Black),
                        fontSize = 36.sp,
                        modifier = Modifier.semantics { contentDescription = spokenFa(faShare(share)) },
                    )
                    Spacer(Modifier.height(Space.xs))
                    Text(
                        "از ${faNumber(month.transactions.toDouble())} تراکنش این ماه " +
                            "بدون پرسیدن ازت دسته‌بندی شد",
                        fontSize = 13.sp,
                        lineHeight = 21.sp,
                        textAlign = TextAlign.Center,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        PillButton(
            "برگشت به دفتر",
            onDone,
            voice = ButtonVoice.PRIMARY,
            modifier = Modifier.fillMaxWidth().padding(bottom = if (later) Space.s else Space.m),
            block = true,
        )
        if (later) {
            PillButton(
                "دوباره ببینمشون",
                onAgain,
                modifier = Modifier.fillMaxWidth().padding(bottom = Space.m),
                block = true,
            )
        }
    }
}

/** Cards set aside with «بمونه برای بعد» that still wait; one filed from دفتر since no longer does. */
internal fun setAsideCount(review: List<LedgerEntry>, skipped: Set<String>): Int =
    review.count { it.txn.ref in skipped }

/** The one check mark in the app, drawn with the same pen every other glyph is. */
@Composable
internal fun CheckMark(tint: Color, size: androidx.compose.ui.unit.Dp = 40.dp, stroke: androidx.compose.ui.unit.Dp = 3.dp) {
    Canvas(Modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        drawPath(
            Path().apply {
                moveTo(w * 0.22f, h * 0.56f)
                lineTo(w * 0.42f, h * 0.74f)
                lineTo(w * 0.78f, h * 0.30f)
            },
            tint,
            style = pen(stroke),
        )
    }
}

/**
 * دفتر's selection bar, on the tab bar's floor for as long as anything is picked (the same ground and
 * hairline — [TabBar] steps aside for it): how many and what they add up to, the way out, then the
 * foot every other surface ends in — the one act as a row and the bin beside it ([Acts]), armed in
 * words that count.
 */
@Composable
internal fun SelectionBar(
    summary: PickSummary,
    onClose: () -> Unit,
    onCategory: () -> Unit,
    /** Null when none of the picks is hers: no bin, and a line that says why. */
    onDelete: (() -> Unit)?,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerHigh)) {
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Column(Modifier.navigationBarsPadding().padding(horizontal = Space.xl, vertical = Space.m)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(
                        pickCountFa(summary.count),
                        fontSize = 18.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.semantics {
                            liveRegion = LiveRegionMode.Polite
                            contentDescription = pickSaidFa(summary.count)
                        },
                    )
                    summary.netRial?.let { net ->
                        Row(horizontalArrangement = Arrangement.spacedBy(Space.xs), verticalAlignment = Alignment.CenterVertically) {
                            Text("جمع", fontSize = 13.sp, color = muted)
                            Text(
                                signedFigure(faSignedParts(tomanOf(net), net > 0)),
                                style = figureStyle(
                                    if (net > 0) MaterialTheme.colorScheme.tertiary else MaterialTheme.colorScheme.onSurface,
                                    FontWeight.Bold,
                                ),
                                fontSize = 13.sp,
                            )
                            Text(moneyUnit, fontSize = 13.sp, color = muted)
                        }
                    }
                    if (summary.hidden > 0) {
                        Text(pickHiddenFa(summary.hidden, summary.count), fontSize = 13.sp, lineHeight = 20.sp, color = muted)
                    }
                    if (summary.mine.isEmpty()) Text(PICK_NOT_MINE_FA, fontSize = 13.sp, lineHeight = 20.sp, color = muted)
                }
                Spacer(Modifier.width(Space.s))
                PillButton("انصراف", onClose)
            }
            Acts(
                listOf(Act("تغییر دسته", ActGlyph.TAG, onClick = onCategory)),
                modifier = Modifier.padding(top = Space.m),
                deleteKey = summary.mine.joinToString(",") { it.txn.ref },
                deleteLabel = bulkDeleteFa(summary.mine.size),
                armedLabel = bulkDeleteAskFa(summary.mine.size, summary.kept, summary.linked),
                onDelete = onDelete,
            )
        }
    }
}

/**
 * The transaction page's grid over every pick. A tap only chooses and the pill files: one tap over
 * twenty rows has no undo, so it is asked for by a commit that says how many. No «برای موارد مشابه»
 * here — that switch teaches a rule from one row she is looking at, and the page it lives on already
 * re-files everything like that row.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BulkCategorySheet(
    chosen: List<LedgerEntry>,
    categories: List<Category>,
    categoryUse: Map<String, Double>,
    onConfirm: (Category) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, then)
    val summary = remember(chosen) { pickSummary(chosen, emptySet()) { false } }
    // Held while the sheet is up: a grid that reshuffles between two taps is one she reads again.
    val choices = remember(summary.direction) { categoryChoices(categories, summary.direction, categoryUse) }
    var id by rememberSaveable { mutableStateOf(summary.categoryId) }
    // Raised by a tap on the commit with nothing chosen: until then it is just not chosen yet.
    var missing by remember { mutableStateOf(false) }

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column(
            Modifier
                .navigationBarsPadding()
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.l),
        ) {
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                SheetTitle(bulkCategoryTitleFa(summary.count))
                (listOf(BULK_NO_RULE_FA) + bulkCategoryNotesFa(summary.split, summary.transfers)).forEach { note ->
                    Text(
                        note,
                        fontSize = 13.sp,
                        lineHeight = 21.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = Space.xs),
                    )
                }
                Spacer(Modifier.height(Space.l))
                CategoryGrid(choices, id, { id = it.id; missing = false }, selectedLabel = "انتخاب‌شده")
            }
            // The commit stays under the thumb: the grid is longer than the sheet, and the tile only chooses.
            if (missing) {
                Text(
                    "دسته‌اش رو انتخاب کن.",
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.padding(top = Space.s).semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
            Spacer(Modifier.height(Space.m))
            Row(horizontalArrangement = Arrangement.spacedBy(Space.s)) {
                PillButton(
                    bulkCategoryCommitFa(summary.count),
                    { choices.firstOrNull { it.id == id }?.let { category -> close { onConfirm(category) } } ?: run { missing = true } },
                    voice = ButtonVoice.PRIMARY,
                    modifier = Modifier.weight(1f),
                    block = true,
                )
                PillButton("انصراف", { close(onDismiss) }, block = true)
            }
        }
    }
}

/**
 * The plan spelled out before anything is written: how many keep the app's own suggestion, how
 * many go to «سایر». Nothing here is a rule — every filing is
 * an ordinary answer she can undo one row at a time from دفتر, and the sheet says so, because
 * that sentence is what makes one tap over fifty-three transactions a relief instead of a risk.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AutoFileSheet(
    plan: AutoFilePlan,
    onConfirm: (List<Pair<LedgerEntry, String>>) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, then)

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Column(
            Modifier
                .navigationBarsPadding()
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.l),
        ) {
            SheetTitle("دسته‌بندی خودکار")
            Text(
                "${faNumber(plan.total.toDouble())} تراکنش منتظر، در یک حرکت:",
                fontSize = 14.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = Space.s),
            )

            Spacer(Modifier.height(Space.l))
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radius.field))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .padding(horizontal = Space.l, vertical = Space.s),
            ) {
                if (plan.suggested > 0) {
                    AutoFileLine(plan.suggested, "با همون پیشنهاد خود برنامه تأیید می‌شن")
                }
                if (plan.other > 0) {
                    AutoFileLine(plan.other, "مورد نامشخص می‌رن توی «سایر»")
                }
            }
            Text(
                "هیچ قانونی ساخته نمی‌شه — هر کدوم رو بعداً می‌تونی از دفتر باز کنی و عوض کنی.",
                fontSize = 13.sp,
                lineHeight = 21.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = Space.m),
            )

            Spacer(Modifier.height(Space.xl))
            PillButton(
                "دسته‌بندی کن",
                { close { onConfirm(plan.assignments) } },
                voice = ButtonVoice.PRIMARY,
                modifier = Modifier.fillMaxWidth(),
                block = true,
            )
            Spacer(Modifier.height(Space.s))
            PillButton("انصراف", { close(onDismiss) }, modifier = Modifier.fillMaxWidth(), block = true)
        }
    }
}

@Composable
private fun AutoFileLine(count: Int, what: String) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = Space.s),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            faNumber(count.toDouble()),
            style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.ExtraBold),
            fontSize = 17.sp,
        )
        Spacer(Modifier.width(Space.m))
        Text(
            what,
            fontSize = 14.sp,
            lineHeight = 22.sp,
            color = MaterialTheme.colorScheme.onSurface,
        )
    }
}

/**
 * What «از این به بعد» will actually key on, in her own words rather than the rule engine's.
 *
 * It is not the same promise on every card, and the difference is the whole reason this line
 * exists: with a merchant in the message the rule is that merchant and nothing else, and without
 * one — which is most transfers, and every card where the deck can only print a bank name — it
 * keys on the sender, the bank and the channel together. That is a far wider net, and «همیشه» is
 * the answer that must never be a surprise afterwards.
 *
 * Both apply backwards as well as forwards: rules are re-run over every stored message on the
 * next derive, and only a transaction she has answered by hand is immune to them.
 */
private fun learnedRule(txn: Txn): String {
    if (txn.merchant.isNotBlank()) {
        return "«از این به بعد» یعنی هر تراکنش دیگه‌ای از «${txn.merchant}» هم خودکار همین دسته " +
            "می‌شه، و مشابه‌های قبلی هم اصلاح می‌شن."
    }
    val kind = when (txn.direction) {
        "in" -> "واریزهای"
        "out" -> "برداشت‌های"
        else -> "تراکنش‌های"
    }
    return "این پیامک اسم فروشنده نداره، پس «از این به بعد» روی $kind شبیه این از " +
        "${bankNameOf(txn.bank)} اعمال می‌شه، و مشابه‌های قبلی هم اصلاح می‌شن."
}
