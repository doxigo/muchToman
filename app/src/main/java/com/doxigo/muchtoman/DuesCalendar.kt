package com.doxigo.muchtoman

/**
 * تقویم سررسیدها — آینده's dues month by month: every payment of every plan and bill, and every
 * cheque, on the day it falls due. A cheque she was given has its day here like the rest and is in none
 * of the counts and sums of what she pays: those are [DuesMonth.owed]'s, and it is said apart.
 *
 * Nothing new is stored. A month is read off what آینده already holds: a payment is paid when the
 * plan's links cover it — [InstallmentProgress.paidCount] settles the oldest first, as the payments
 * sheet's schedule does — and a cheque once she said «پاس شد». A month still to come is the same
 * arithmetic on the schedule as it stands today, at today's rate, so a plan she changes or a rate that
 * moves moves it; the page says so once.
 *
 * A page behind a door on آینده rather than a section of it: آینده is one band per thing she keeps,
 * and a section that only re-reads two others — طلب و بدهی's arrangement — is a heading and a door.
 */

/** Where one due stands. Its words are [dueStateFa]; colour on screen only confirms them. */
enum class DueState { PAID, LATE, TODAY, SOON, LATER }

/** What a due is, as a day cell counts it: «۲ قسط»، «۱ خرج ثابت»، «۱ چک». */
enum class DueKind(val fa: String) { INSTALLMENT("قسط"), BILL("خرج ثابت"), CHEQUE("چک"), CHEQUE_IN("چک دریافتی") }

/** One thing falling due in the month: a payment of a plan or a bill, or a cheque. */
data class MonthDue(
    /** The plan's or the cheque's id — what its row opens. */
    val id: String,
    val kind: DueKind,
    val title: String,
    val day: Long,
    /** One payment at today's rate ([installmentPaymentRial]), or the cheque's amount. Null with no rate. */
    val rial: Long?,
    val state: DueState,
    /** A plan in another unit says its own amount too: «۲۰ دلار آمریکا». */
    val units: String? = null,
    /** The bank a cheque draws on or goes into, for its line. */
    val bank: String? = null,
) {
    val isCheque: Boolean get() = kind == DueKind.CHEQUE || received
    val received: Boolean get() = kind == DueKind.CHEQUE_IN
}

/** One month of the calendar. */
data class DuesMonth(
    val month: ReportMonth,
    /** By day; on one day the cheques first, as [dueSoon] has them. */
    val dues: List<MonthDue>,
    /** Every one of [owed] with a Toman figure, paid or not; null when none has one. */
    val totalRial: Long?,
    /** The plans in another unit with no rate today, by name — left out of [totalRial], never as zero. */
    val unpriced: List<String>,
    /** How many of [owed] are paid. */
    val paid: Int,
) {
    /** What she pays: every due but the cheques she was given. */
    val owed: List<MonthDue> get() = dues.filter { !it.received }
}

/** Where a due falling on [day] stands on [today]: the calendar's one rule, and an installment card's. */
fun dueState(day: Long, paid: Boolean, today: Long, soonDays: Int): DueState = when {
    paid -> DueState.PAID
    day < today -> DueState.LATE
    day == today -> DueState.TODAY
    day - today <= soonDays -> DueState.SOON
    else -> DueState.LATER
}

/**
 * [month]'s dues. [installments] are every plan, paid off ones too, so a month gone by keeps what fell
 * due in it; [cheques] every cheque, hers and received, passed ones too. [soonDays] is how far ahead a due is
 * near — خانه's own window — and said as a countdown rather than as merely «زمان‌بندی‌شده».
 */
fun duesMonth(
    month: ReportMonth,
    installments: List<InstallmentProgress>,
    cheques: List<Goal>,
    today: Long,
    soonDays: Int,
): DuesMonth {
    fun state(day: Long, paid: Boolean) = dueState(day, paid, today, soonDays)
    val dated = cheques.filter { it.startsOn >= month.startDay && it.startsOn < month.endDay }.map {
        MonthDue(
            it.id, if (it.received) DueKind.CHEQUE_IN else DueKind.CHEQUE, chequeTitleFa(it), it.startsOn, it.targetRial,
            state(it.startsOn, paid = it.endsOn != null), bank = it.categoryId.orEmpty(),
        )
    }
    val payments = installments.mapNotNull { p ->
        val index = installmentIndexIn(p.plan, month.startDay) ?: return@mapNotNull null
        val count = p.count
        if (count != null && index >= count) return@mapNotNull null
        val day = installmentDueOn(p.plan, index)
        MonthDue(
            p.plan.id, if (count == null) DueKind.BILL else DueKind.INSTALLMENT, p.plan.nameFa, day, p.paymentRial,
            state(day, paid = p.paidCount > index), units = if (p.plan.inUnit) installmentUnitsFa(p.plan, 1) else null,
        )
    }
    val dues = (dated + payments).sortedBy { it.day }
    val owed = dues.filter { !it.received }
    val priced = owed.mapNotNull { it.rial }
    return DuesMonth(
        month = month,
        dues = dues,
        totalRial = priced.takeIf { it.isNotEmpty() }?.sum(),
        unpriced = dues.filter { it.rial == null }.map { it.title },
        paid = owed.count { it.state == DueState.PAID },
    )
}

/**
 * How far past this month the calendar runs for a bill, which has no last payment.
 *
 * ponytail: a year past this month (or past a bill's first payment, if that is later) — far enough to
 * plan a year around, and no further, since a rent two years out is a guess; widen it if somebody
 * plans further ahead.
 */
const val BILL_MONTHS_AHEAD = 12

/**
 * The months the calendar steps through: from the earliest plan start or cheque date to the last
 * payment or cheque date, [BILL_MONTHS_AHEAD] past this month for a bill — and this month always,
 * so «برگشت به این ماه» has somewhere to land.
 */
fun duesBounds(installments: List<InstallmentProgress>, cheques: List<Goal>, today: Long): ClosedRange<ReportMonth> {
    val here = reportMonthOf(today)
    val starts = installments.map { it.plan.startsOn } + cheques.map { it.startsOn }
    val ends = installments.map { it.plan.endsOn ?: jalaliMonthsAfter(maxOf(today, it.plan.startsOn), BILL_MONTHS_AHEAD) } +
        cheques.map { it.startsOn }
    val first = starts.minOrNull()?.let { minOf(here, reportMonthOf(it)) } ?: here
    val last = ends.maxOrNull()?.let { maxOf(here, reportMonthOf(it)) } ?: here
    return first..last
}

/**
 * A due's state in words: «پرداخت‌شده» (a cheque «پاس شده», its own word), «عقب افتاده» as خانه says it,
 * the countdown «امروز» / «فردا» / «۳ روز مونده» while it is near, and «زمان‌بندی‌شده» past that.
 */
fun dueStateFa(due: MonthDue, today: Long): String = when (due.state) {
    DueState.PAID -> if (due.isCheque) "پاس شده" else "پرداخت‌شده"
    DueState.LATE -> "عقب افتاده"
    DueState.TODAY, DueState.SOON -> chequeWhenFa(due.day, today)
    DueState.LATER -> "زمان‌بندی‌شده"
}

/**
 * One day cell, said: «۱۲ آذر، ۲ قسط، ۱ تا عقب افتاده، ۱ تا پرداخت‌شده». One state for all of them is
 * said once; a day with nothing is its date, and today says so.
 */
fun duesDayFa(day: Long, dues: List<MonthDue>, today: Long): String {
    val date = jalaliOf(day)
    val words = dues.groupBy { dueStateFa(it, today) }
    val parts = mutableListOf("${faNumber(date.day.toDouble())} ${MONTHS[date.month - 1]}")
    if (day == today && "امروز" !in words) parts += "امروز"
    for (kind in DueKind.entries) {
        val n = dues.count { it.kind == kind }
        if (n > 0) parts += "${faNumber(n.toDouble())} ${kind.fa}"
    }
    if (words.size == 1) parts += words.keys.single()
    else words.forEach { (word, of) -> parts += "${faNumber(of.size.toDouble())} تا $word" }
    return parts.joinToString("، ")
}

/**
 * «۲ چک دریافتی، ۸۰ میلیون تومان.», with «تو جمع بالا نیست» when there is a sum above it to be missing
 * from — or null in a month she was given none for.
 */
fun duesReceivedFa(month: DuesMonth): String? {
    val received = month.dues.filter { it.received }
    if (received.isEmpty()) return null
    return "${faNumber(received.size.toDouble())} چک دریافتی، ${faCompact(tomanOf(received.sumOf { it.rial ?: 0L }))} $moneyUnit" +
        if (month.totalRial != null) "؛ تو جمع بالا نیست." else "."
}

/** «۲ از ۵ تا پرداخت شده.» — and first «به نرخ امروز.» when a plan in another unit is in the total. */
fun duesPaidFa(month: DuesMonth): String =
    (if (month.dues.any { it.units != null && it.rial != null }) "به نرخ امروز. " else "") +
        "${faNumber(month.paid.toDouble())} از ${faNumber(month.owed.size.toDouble())} تا پرداخت شده."

/**
 * The key under خانه's month: a word for each colour its grid draws, most pressing first, and only the
 * colours this month has. «نزدیک» stands for امروز and the countdown together, which the grid tints alike;
 * each due's own state is the page's word ([dueStateFa]), so a key that said more would be the rows again.
 */
fun duesKeyFa(month: DuesMonth): List<Pair<DueState, String>> {
    val drawn = month.dues.map { if (it.state == DueState.TODAY) DueState.SOON else it.state }.toSet()
    return listOf(
        DueState.LATE to "عقب افتاده",
        DueState.SOON to "نزدیک",
        DueState.LATER to "زمان‌بندی‌شده",
        DueState.PAID to "پرداخت‌شده",
    ).filter { it.first in drawn }
}

/** «آذر ۱۴۰۵ سررسیدی نداره.» */
fun duesEmptyFa(month: ReportMonth): String = "${month.fa} سررسیدی نداره."

/** Said once, under a month still to come. */
const val DUES_AHEAD_FA = "ماه‌های بعد رو از روی برنامه‌ی الان حساب کردیم."

/** «۱ چک دریافتی», or null with none. */
private fun receivedCountFa(now: DuesMonth): String? =
    (now.dues.size - now.owed.size).takeIf { it > 0 }?.let { "${faNumber(it.toDouble())} چک دریافتی" }

/** The door's line on آینده: «این ماه ۵ سررسید داری», «این ماه ۱ چک دریافتی داری» or «این ماه سررسیدی نداری». */
fun duesDoorFa(now: DuesMonth): String {
    val received = receivedCountFa(now)
    return when {
        now.owed.isNotEmpty() -> "این ماه ${faNumber(now.owed.size.toDouble())} سررسید داری"
        received != null -> "این ماه $received داری"
        else -> "این ماه سررسیدی نداری"
    }
}

/**
 * The door's line on خانه, under what falls due soon: the month as a whole, which the rows above it —
 * only what is still to come, four at most — never say. «این ماه ۷ سررسید داری، ۲ تا پرداخت شده، ۱ چک
 * دریافتی».
 */
fun duesHomeFa(now: DuesMonth): String = listOfNotNull(
    duesDoorFa(now),
    if (now.paid > 0) "${faNumber(now.paid.toDouble())} تا پرداخت شده" else null,
    if (now.owed.isNotEmpty()) receivedCountFa(now) else null,
).joinToString("، ")

// ─────────────────────────── one plan's window ───────────────────────────

/** One payment on an installment card's window — see [installmentWindow]. */
data class WindowPayment(
    /** Which payment, from 0: «قسط پانزدهم» is 14. */
    val index: Int,
    val day: Long,
    val state: DueState,
    /** The one the next link settles: the row that opens the way to record it. */
    val current: Boolean,
    /** Its state in words: «پرداخت شد», a countdown, «بعدی». */
    val word: String,
)

/**
 * An installment card's three payments: the last one paid, the one due now — the first not covered,
 * which the next link settles, as [InstallmentProgress.paidCount] counts — and the one after; fewer at
 * either end of the plan. None for a plan paid off, and none for a bill: a rent has no run to place
 * her in, and its card's one sentence already says this month and the next.
 *
 * The countdown is the cheque card's corner ([chequeWhenFa]). The one after says «بعدی» unless its
 * day has come too, when it says so in the same words rather than look as if it were still ahead.
 */
fun installmentWindow(progress: InstallmentProgress, today: Long, soonDays: Int): List<WindowPayment> {
    val count = progress.count ?: return emptyList()
    if (progress.done) return emptyList()
    val now = progress.paidCount
    return (now - 1..now + 1).filter { it in 0 until count }.map { i ->
        val day = installmentDueOn(progress.plan, i)
        val word = when {
            i < now -> "پرداخت شد"
            i == now || day <= today -> chequeWhenFa(day, today)
            else -> "بعدی"
        }
        WindowPayment(i, day, dueState(day, paid = i < now, today, soonDays), current = i == now, word = word)
    }
}
