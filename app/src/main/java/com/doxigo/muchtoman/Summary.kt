package com.doxigo.muchtoman

/**
 * «خلاصهٔ روزانه» — one note at an hour she picks, in place of a note per payment, cheque and
 * budget: «یک گزارش، نه ده‌تا نوتیف».
 *
 * Off by default, upgrades included: a phone that never chose keeps the separate notes it always
 * had. On, the summary lists every payment and open cheque inside her reminder window («یادآوری قسط
 * و چک» — the same days the separate notes use, so the two settings do not argue) on each day of
 * it, «۳ روز دیگه‌ست» to «امروزه», and each budget that crossed a line since the last thing said
 * about it — once, as the separate note would have, since a budget at ۸۵٪ is not news every evening.
 * A day with nothing on it is silent.
 *
 * One kind of note still speaks on its own: a cheque its account cannot cover ([announceInstallments]).
 * Fixing it is a transfer that has to land before the date, and a bounced cheque is a mark on her
 * name — a summary that comes at ۹ شب can be a day too late for that, and a second note is not.
 */

/** The Tehran hours the summary can come at, -1 for none — a note per thing, as before it existed. */
val DAILY_SUMMARY_HOURS = listOf(-1, 8, 13, 21)

const val DAILY_SUMMARY_DEFAULT = -1

/** The setting's answer, on the تنظیمات row and in its sheet. */
fun dailySummaryFa(hour: Int): String = when (hour) {
    8 -> "۸ صبح"
    13 -> "۱ ظهر"
    21 -> "۹ شب"
    else -> "خاموش"
}

/** The sheet's caption: what the switch changes, and the one note it does not. */
const val DAILY_SUMMARY_CAPTION =
    "به‌جای یه اعلان برای هر قسط، چک و بودجه، روزی یه بار همه رو با هم می‌گیم. چند روز جلوتر رو " +
        "«یادآوری قسط و چک» تعیین می‌کنه. چکی که موجودی حسابش کمه، همون موقع جدا هم گفته می‌شه."

/** The day [progress]'s next payment falls due when that is inside the window, else null. */
internal fun summaryDue(progress: InstallmentProgress, daysBefore: Int, today: Long): Long? =
    installmentUpcoming(progress, today)?.takeIf { daysBefore >= 0 && it - today <= daysBefore }

/**
 * What the summary says on [today], one line each: payments and open cheques inside [daysBefore]
 * (-1 for none), soonest first, then [budgets] — [budgetNews]'s alerts, already only the news.
 * Empty is silence. The words are the separate notes' own titles, so both modes say one thing.
 */
fun dailySummaryLines(
    installments: List<InstallmentProgress>,
    cheques: List<Goal>,
    budgets: List<BudgetProgress>,
    accounts: List<BankAccount>,
    daysBefore: Int,
    today: Long,
): List<String> {
    val open = cheques.filter { it.endsOn == null }
    val owed = open
        .filter { daysBefore >= 0 && it.startsOn >= today && it.startsOn - today <= daysBefore }
        .map { cheque ->
            val warning = chequeWarningFa(cheque, open, accounts, today, daysBefore)
            cheque.startsOn to chequeReminderTitle(cheque, today) + warning?.let { "؛ $it" }.orEmpty()
        }
    val payments = installments.mapNotNull { p ->
        summaryDue(p, daysBefore, today)?.let { it to installmentReminderTitle(p.plan, it, today) }
    }
    // Stable, so a cheque sorts ahead of a payment on the same day: it is the one that can bounce.
    return (owed + payments).sortedBy { it.first }.map { it.second } + budgets.map(::budgetAlertTitle)
}

/** «خلاصهٔ امروز: ۳ مورد». A colon, not «•», beside the digit: the title is bold. */
fun dailySummaryTitle(count: Int): String = "خلاصهٔ امروز: ${faNumber(count.toDouble())} مورد"

/** Milliseconds from [now] to the next [hour]:00 in Tehran — today's if still ahead, else tomorrow's. */
fun dailySummaryDelay(hour: Int, now: Long): Long {
    val slot = tehranDayStart(tehranDay(now)) + hour * 3_600_000L
    return (if (slot > now) slot else slot + DAY_MS) - now
}
