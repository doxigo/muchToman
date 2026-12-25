package com.doxigo.muchtoman

/**
 * Cheques — «چک صیادی»: the ones she has written, each a dated promise drawn on one of her bank
 * accounts, and the ones she was given.
 *
 * A cheque is one more row of the `goal` table, as an installment plan is: `kind = cheque`, the
 * amount in [Goal.targetRial], the date written on it in [Goal.startsOn], the bank it draws on — a
 * [Bank] name, the key the bank accounts sheet folds its balance under — in [Goal.categoryId], and
 * who or what it is for in [Goal.nameFa], blank when she left that out. [Goal.endsOn] is the day she
 * said «پاس شد», null while it is still out there. No table and no migration, for `Budget.kt`'s
 * reason — and so the backup, which carries the whole table, carries cheques with nothing added.
 *
 * Always private, as a plan is: [Goal.shared] is false, so the sync never publishes these.
 *
 * Why it exists: a cheque that bounces in Iran is a penalty and a mark against her name, and the app
 * already reads each account's balance off its messages. So when the account a cheque draws on does
 * not hold it as the date nears, the card says so in words, with the figure missing — before the day
 * rather than after.
 *
 * One she was given is the same row under its own kind, [GoalKind.CHEQUE_IN]: [Goal.nameFa] is who it
 * is from, and [Goal.categoryId] the account it goes into, null when she did not say. It is reminded of
 * and stands on the calendar as hers do, and it is in no sum: not in what she has to pay, and not in
 * what she has either, since a cheque can bounce and the money shows in the account once it lands. So
 * it never warns of a balance, and the words «چک دریافتی» are on it everywhere it appears.
 *
 * ponytail: settled by her tap, and with no «برگشت خورد» for one that bounced. Settling from the
 * bank's own message waits until somebody asks.
 */

/** A cheque either way — written or received. */
val Goal.isCheque: Boolean get() = kind == GoalKind.CHEQUE || received

/** A cheque she was given. */
val Goal.received: Boolean get() = kind == GoalKind.CHEQUE_IN

/** A cheque she has just written, or was given ([received]), or null when the answers are not one: only hers must name a bank. */
fun newCheque(
    id: String,
    nameFa: String,
    amountRial: Long,
    due: Long,
    bank: String,
    now: Long,
    mineId: String = "",
    received: Boolean = false,
): Goal? {
    if (amountRial <= 0L || amountRial > MAX_PLAUSIBLE_RIAL || (bank.isBlank() && !received)) return null
    return Goal(
        id = id,
        nameFa = nameFa.trim().take(40),
        targetRial = amountRial,
        kind = if (received) GoalKind.CHEQUE_IN else GoalKind.CHEQUE,
        categoryId = bank.ifBlank { null },
        period = GoalPeriod.ONCE,
        startsOn = due,
        createdAt = now,
        updatedAt = now,
        ownerMemberId = mineId,
        editedByMemberId = mineId,
    )
}

/** Her cheques of one [kind] still out there — not passed, not deleted — soonest first, ties in the order written. */
fun openCheques(goals: List<Goal>, kind: String = GoalKind.CHEQUE): List<Goal> =
    goals.filter { it.kind == kind && !it.deleted && it.endsOn == null }
        .sortedWith(compareBy({ it.startsOn }, { it.createdAt }))

/**
 * The card's title: who it is for, or the bank when she left that blank. A received one says what it
 * is before whose it is — «چک دریافتی «علی»» — since a name alone reads as money she owes.
 */
fun chequeTitleFa(cheque: Goal): String =
    if (cheque.received) chequeFa(cheque) else cheque.nameFa.ifBlank { "چک ${bankNameOf(cheque.categoryId.orEmpty())}" }

/** The cheque inside a sentence: «چک «اجاره»», or «چک بانک ملت» with no name to quote. */
private fun chequeFa(cheque: Goal): String {
    val word = if (cheque.received) "چک دریافتی" else "چک"
    return when {
        cheque.nameFa.isNotBlank() -> "$word «${cheque.nameFa}»"
        cheque.received -> word
        else -> chequeTitleFa(cheque)
    }
}

/** «از بانک ملت»; for a received one «به بانک ملت», or null when she did not say where it goes. */
fun chequeBankFa(bank: String?, received: Boolean): String? = when {
    !received -> "از ${bankNameOf(bank.orEmpty())}"
    bank.isNullOrEmpty() -> null
    else -> "به ${bankNameOf(bank)}"
}

/** «۳ روز مونده», «فردا», «امروز», «۲ روز گذشته» — the card's corner; «فردا» as home and the reminder say it. */
fun chequeWhenFa(due: Long, today: Long): String = when {
    due == today -> "امروز"
    due == today + 1 -> "فردا"
    due > today -> "${faNumber((due - today).toDouble())} روز مونده"
    else -> "${faNumber((today - due).toDouble())} روز گذشته"
}

/**
 * The card's warning, or null while there is nothing to warn of: the date is further off than
 * [daysBefore] — the reminder's window from تنظیمات, never less than the day itself, as
 * [pressingInstallment] keeps it — or the account holds it, or it is one she was given, which draws
 * on somebody else's. [open] can therefore hold both kinds; only hers count against a balance.
 *
 * Holds it means holds every open cheque on that account up to and including this one: two of ۲۰
 * against ۳۰ are each covered alone and not together. Unknown is said as unknown — no account for
 * that bank, or one whose figure is only a running sum ([BankAccount.anchored]) — and never read as
 * nothing in it.
 *
 * The balance truncates as every figure does; what is needed or missing is said to the Toman, in
 * grouped digits, because a shortfall read low is a cheque that still bounces.
 */
fun chequeWarningFa(
    cheque: Goal,
    open: List<Goal>,
    accounts: List<BankAccount>,
    today: Long,
    daysBefore: Int,
): String? {
    if (cheque.received || cheque.startsOn - today > daysBefore.coerceAtLeast(0)) return null
    val bank = bankNameOf(cheque.categoryId.orEmpty())
    val need = cheque.targetRial + open
        .filter {
            it.id != cheque.id && !it.received && it.categoryId == cheque.categoryId &&
                compareValuesBy(it, cheque, { c -> c.startsOn }, { c -> c.createdAt }) < 0
        }
        .sumOf { it.targetRial }
    // A cheque names its bank, not which of the bank's accounts: it is read against the first, the
    // one that keeps the bank's own name. ponytail: a cheque picks its account once someone writes
    // them on a second account at the same bank.
    val account = accounts.firstOrNull { it.key == cheque.categoryId && it.anchored }
        ?: return "موجودی حساب $bank رو نمی‌دونیم؛ مطمئن شو ${faNumber(shownOf(tomanOf(need)))} $moneyUnit توش هست."
    val balanceRial = Math.round(account.balance * 10.0)
    if (balanceRial >= need) return null
    val earlier = if (need > cheque.targetRial) "با چک‌های زودتر همین حساب، " else ""
    return "تو حساب $bank ${faCompact(tomanOf(balanceRial))} $moneyUnit هست؛ " +
        "$earlier${faNumber(shownOf(tomanOf(need - balanceRial)))} $moneyUnit کمه."
}

/** Under a received cheque's answers: that it is in no figure until the bank says the money came. */
const val CHEQUE_RECEIVED_NOTE_FA = "مبلغش تو جمع دارایی‌هات نیست تا به حسابت بشینه."

// ─────────────────────────── on home ───────────────────────────

/** One thing آینده has falling due soon, as خانه's آینده section lists it. */
data class DueItem(
    val title: String,
    val day: Long,
    /** Null for a plan in another unit with no rate today: [units] is then the whole figure. */
    val rial: Long?,
    /** The bank a cheque draws on or goes into, for its logo, blank when she did not say; null for a plan's payment. */
    val bank: String?,
    /** The sentence that needs her — a cheque its account cannot cover, a payment behind — or null. */
    val warning: String?,
    /** A plan in another unit says its own amount too: «۲۰ دلار آمریکا». Null for Toman. */
    val units: String? = null,
)

/**
 * What falls due in the next [days], soonest first: every open cheque, and the first unpaid
 * payment of every plan — one already behind sorts first of all, its day having passed, and is
 * stated at what is behind rather than at one payment.
 *
 * A cheque's warning is [chequeWarningFa]'s own on the reminder's window, so خانه and the cheque's
 * card say the same thing about the same account.
 */
fun dueSoon(
    cheques: List<Goal>,
    installments: List<InstallmentProgress>,
    accounts: List<BankAccount>,
    today: Long,
    daysBefore: Int,
    days: Int = 14,
): List<DueItem> {
    val open = cheques.filter { it.endsOn == null }
    val owed = open.filter { it.startsOn <= today + days }.map {
        DueItem(chequeTitleFa(it), it.startsOn, it.targetRial, it.categoryId.orEmpty(), chequeWarningFa(it, open, accounts, today, daysBefore))
    }
    val payments = installments.mapNotNull { p ->
        val due = p.nextDue?.takeIf { !p.done && it <= today + days } ?: return@mapNotNull null
        val behind = p.behind
        DueItem(
            p.plan.nameFa, due, if (behind) p.overdueRial else p.paymentRial, null, "عقب افتاده".takeIf { behind },
            units = if (p.plan.inUnit) installmentUnitsFa(p.plan, if (behind) p.overdueCount else 1) else null,
        )
    }
    return (owed + payments).sortedBy { it.day }
}


/** The cheque worth home's attention card: inside the window, one the account cannot cover first. */
fun pressingCheque(open: List<Goal>, accounts: List<BankAccount>, today: Long, daysBefore: Int): Goal? {
    val near = open.filter { it.startsOn - today <= daysBefore.coerceAtLeast(0) }
    return near.firstOrNull { chequeWarningFa(it, open, accounts, today, daysBefore) != null } ?: near.firstOrNull()
}

/** «سررسید چک «اجاره» فرداست.» and, when it applies, the warning after it — home leaves out the why. */
fun chequeInsight(cheque: Goal, open: List<Goal>, accounts: List<BankAccount>, today: Long, daysBefore: Int): Insight {
    val warning = chequeWarningFa(cheque, open, accounts, today, daysBefore)
    return Insight(
        text = "${chequeReminderTitle(cheque, today)}." + warning?.let { " $it" }.orEmpty(),
        why = "چکی که خودت ثبت کردی: ${chequeLineFa(cheque)}، ${faDate(cheque.startsOn)}.",
        refs = emptyList(),
        tone = Insight.Tone.ATTENTION,
    )
}

// ─────────────────────────── the reminder ───────────────────────────

/**
 * Which cheques are worth a reminder now, and what to remember having said — [installmentNews]'s
 * arrangement, on the same window and waking hours: once per date, and only a date still to come.
 * Cheque ids and plan ids are both [uuid7]s, so the marks share `installmentMarks` without meeting.
 *
 * ponytail: one reminder per cheque. A balance that drops after the reminder said it was covered
 * is said on the card, not by a second note.
 */
fun chequeNews(open: List<Goal>, daysBefore: Int, said: Map<String, Long>, now: Long): Pair<List<Goal>, Map<String, Long>> {
    val today = tehranDay(now)
    val awake = remindAwake(now)
    val due = mutableListOf<Goal>()
    val marks = HashMap<String, Long>()
    for (cheque in open) {
        val day = cheque.startsOn
        if (daysBefore >= 0 && awake && day >= today && day - today <= daysBefore && said[cheque.id] != day) {
            due += cheque
            marks[cheque.id] = day
        } else {
            said[cheque.id]?.let { marks[cheque.id] = it }
        }
    }
    return due to marks
}

/** «سررسید چک «اجاره» فرداست» — the note's title, and home's sentence. */
fun chequeReminderTitle(cheque: Goal, today: Long): String =
    "سررسید ${chequeFa(cheque)} ${installmentWhenFa(cheque.startsOn - today)}"

/** «۵۰ میلیون تومان از بانک ملت» — the cheque in one line; a received one «… به بانک ملت», or the amount alone. */
fun chequeLineFa(cheque: Goal): String = listOfNotNull(
    "${faCompact(tomanOf(cheque.targetRial), dec = 2)} $moneyUnit", chequeBankFa(cheque.categoryId, cheque.received),
).joinToString(" ")

/** The warning when there is one; otherwise how much, from where, and when. */
fun chequeReminderBody(cheque: Goal, open: List<Goal>, accounts: List<BankAccount>, today: Long, daysBefore: Int): String =
    chequeWarningFa(cheque, open, accounts, today, daysBefore) ?: "${chequeLineFa(cheque)} • ${faDate(cheque.startsOn)}"

// ─────────────────────────── the date she types ───────────────────────────

/**
 * The date as written on the cheque, typed as its eight digits — «۱۴۰۵۰۹۱۵», which the field draws as
 * «۱۴۰۵/۰۹/۱۵» — as a Tehran day, or null. Anything but digits is ignored. A day past its month is
 * refused, never clamped: «۳۱ مهر» is a typo, not the 30th.
 */
fun parseChequeDate(text: String): Long? {
    val digits = clockDigits(text)
    if (digits.length != 8) return null
    val year = digits.take(4).toInt()
    val month = digits.substring(4, 6).toInt()
    val day = digits.takeLast(2).toInt()
    if (year !in 1300..1499 || month !in 1..12 || day !in 1..jalaliMonthLength(year, month)) return null
    return jalaliDay(year, month, day)
}

/** A stored date back in the field, as she would have typed it: «14050915». */
fun chequeDateDigits(day: Long): String = clockDigits(jalaliOf(day).toString())

/**
 * A savings goal's deadline typed in this same field (`GoalSheet`'s «تاریخ»), or null when it is not
 * one: unreadable, or a day already gone — a goal overdue the moment it is saved. The deadline the
 * goal already has stands even once passed, so an overdue goal can be renamed without a new date.
 */
fun typedDeadline(digits: String, today: Long, kept: Long?): Long? =
    parseChequeDate(digits)?.takeIf { it >= today || it == kept }
