package com.doxigo.muchtoman

import kotlin.math.abs

/**
 * «کدوم تراکنش پرداختش بود؟» — the plan sheet's picker, as lists and words.
 *
 * The sheet used to answer with a wall: the twenty rows nearest the plan's amount, each a checkbox,
 * a category's name and a date. Three things were missing, and each is a function here. Which due a
 * tick records ([paymentHead]): a link settles the oldest due still open, so that one is named, with
 * where it stands and what a tick does to it. Which rows are likely ([paymentSuggestions]): a short
 * list, ranked by more than the amount. And every other row she could link ([paymentSearch]), found
 * with the ledger's own matcher — the same words, digits and folding as دفتر, never a second one.
 *
 * A row is said the way دفتر says it, and so that no two read alike ([paymentLines]).
 */

/** How many likely payments lead the picker. More than a glance takes in is the wall again. */
const val PAYMENT_SUGGESTIONS = 3

/** How many matches a search lists before asking for a narrower one, so the way to cash stays in reach. */
const val PAYMENT_RESULTS = 12

/** How many linked payments the sheet lists before folding the older ones behind a pill. */
const val PAYMENTS_SHOWN = 3

/**
 * How far from the plan's amount a row may be and still be offered unasked: a tenth. A fee, a
 * rounded figure or a rate that moved since she paid explains that much; past it, the row is found
 * by searching, not suggested.
 */
private const val NEAR_SHARE = 10

/** The mark on a row of exactly the plan's amount. */
const val PAYMENT_EXACT_FA = "همین مبلغ"

/** The search field's hint, and its name for TalkBack. */
const val PAYMENT_SEARCH_HINT_FA = "جستجو با اسم، مبلغ یا بانک"
const val PAYMENT_SEARCH_LABEL_FA = "جستجوی تراکنش"

/** With rows to search but none that looks like this due. */
const val PAYMENT_NO_SUGGESTION_FA =
    "تراکنشی پیدا نشد که به این مبلغ بخوره. توی خرج‌هات جستجو کن، یا اگه نقدی یا از جای دیگه دادی همین‌جا ثبتش کن."

/** «برای «اجاره» بین خرج‌هات چیزی پیدا نشد. …» — a search that matched nothing, and the way on. */
fun paymentNoMatchFa(query: String): String =
    "برای «${bidi(query.trim())}» بین خرج‌هات چیزی پیدا نشد. اگه نقدی یا از جای دیگه دادی، همین‌جا ثبتش کن."

/** «۸ تای دیگه هم پیدا شد؛ دقیق‌تر بنویس تا کمتر بشن.» — under [PAYMENT_RESULTS] matches. */
fun paymentMoreFa(rest: Int): String = "${faNumber(rest.toDouble())} تای دیگه هم پیدا شد؛ دقیق‌تر بنویس تا کمتر بشن."

/** «۹ پرداخت قدیمی‌تر» — the pill that unfolds the linked payments past [PAYMENTS_SHOWN]. */
fun paymentsOlderFa(rest: Int): String = "${faNumber(rest.toDouble())} پرداخت قدیمی‌تر"

/** What heads the picker. */
data class PaymentHead(
    /** «کدوم تراکنش پرداخت قسط هشتم بود؟» — a bill's due is named by its day, having no number. */
    val question: String,
    /** «سررسیدش ۱۶ آذر، ۳ روز مونده.» */
    val whenFa: String,
    /** The due day has gone by: [whenFa] is said in the schedule's late tone. Words first. */
    val late: Boolean,
    /** «۱۶ میلیون تومان از این قسط پرداخت شده، ۱٫۵ میلیون تومان مونده.» — a due part paid, else null. */
    val partFa: String?,
    /** What a tick does to the plan. */
    val tickFa: String,
)

/**
 * The due the picker records, from every door to the sheet: [InstallmentProgress.nextDue], the
 * oldest one not covered. Null once the plan is paid off, when there is nothing left to record.
 */
fun paymentHead(progress: InstallmentProgress, today: Long): PaymentHead? {
    val due = progress.nextDue ?: return null
    val plan = progress.plan
    val noun = if (plan.isBill) "سررسید" else "قسط"
    // What her links have put on this due without covering it. In another unit a link is a payment.
    val into = if (plan.inUnit || plan.targetRial <= 0L) 0L else progress.paidRial - progress.paidCount * plan.targetRial
    return PaymentHead(
        question = if (plan.isBill) "کدوم تراکنش پرداخت سررسید ${faDayMonth(due, today)} بود؟"
        else "کدوم تراکنش پرداخت قسط ${faOrdinal(progress.paidCount + 1)} بود؟",
        whenFa = if (plan.isBill) "سررسیدش ${chequeWhenFa(due, today)}."
        else "سررسیدش ${faDayMonth(due, today)}، ${chequeWhenFa(due, today)}.",
        late = due < today,
        partFa = if (into <= 0L) null
        else "${faCompact(tomanOf(into))} $moneyUnit از این $noun پرداخت شده، " +
            "${faCompact(tomanOf(plan.targetRial - into))} $moneyUnit مونده.",
        // A row of another amount still counts for what it is, so the sentence promises no more.
        tickFa = if (plan.inUnit) "هر کدوم رو تیک بزنی، پرداخت همین $noun حساب می‌شه."
        else "هر کدوم رو تیک بزنی، مبلغش برای همین $noun حساب می‌شه.",
    )
}

/**
 * The few rows most likely to be the payment of the due [paymentHead] names, best first.
 *
 * Only rows from after the due before it: an earlier one answered that due. Then, in this order —
 * the plan's exact amount; a row that names it, by the merchant of a payment already linked or by
 * the plan's own name in its merchant or her note; a row within a tenth of the amount, nearest
 * first. Within each, the row nearest the due's day, then the newest. A plan with no price today
 * has no amount to be near, so its rows go by the name and the day alone.
 *
 * ponytail: a payment made before the due before it — two months paid in one sitting — is not
 * suggested for the second month; the search finds it.
 */
fun paymentSuggestions(progress: InstallmentProgress): List<LedgerEntry> {
    val due = progress.nextDue ?: return emptyList()
    val payment = progress.paymentRial
    val since = installmentDueOn(progress.plan, progress.paidCount - 1)
    val merchants = progress.payments.mapNotNullTo(HashSet()) { it.txn.merchantNorm.takeIf(String::isNotBlank) }
    val name = searchFold(progress.plan.nameFa)
    fun named(e: LedgerEntry) = e.txn.merchantNorm in merchants ||
        (name.isNotEmpty() && (name in searchFold(e.txn.merchant) || name in searchFold(e.note)))
    fun off(e: LedgerEntry) = payment?.let { abs((e.txn.amountRial ?: 0L) - it) } ?: 0L
    fun tier(e: LedgerEntry) = when {
        payment != null && e.txn.amountRial == payment -> 0
        named(e) -> 1
        payment == null || off(e) <= payment / NEAR_SHARE -> 2
        else -> null
    }
    return progress.candidates
        .filter { it.txn.day > since }
        .mapNotNull { e -> tier(e)?.let { e to it } }
        .sortedWith(
            compareBy<Pair<LedgerEntry, Int>>({ it.second }, { (e, t) -> if (t == 2) off(e) else 0L }, { abs(it.first.txn.day - due) })
                .thenByDescending { it.first.txn.at },
        )
        .take(PAYMENT_SUGGESTIONS)
        .map { it.first }
}

/**
 * Every row she could link that answers to [query], newest first — [matchesLedgerSearch] over
 * [InstallmentProgress.candidates], so a word finds here exactly what it finds in دفتر.
 *
 * Newest first and not best first: she is looking for one payment she remembers, the list is
 * دفتر's own order, and a row does not change places under her as each letter lands. A row of the
 * plan's amount is marked in words wherever it falls.
 */
fun paymentSearch(progress: InstallmentProgress, query: String): List<LedgerEntry> =
    progress.candidates.filter { matchesLedgerSearch(it, query) }

/** One row of the picker, said. */
data class PaymentLine(
    val entry: LedgerEntry,
    /** The merchant, else her note, else the category — never the bank, which the row draws. */
    val title: String,
    /** Her note when the merchant took the title, the day, the bank, and whatever tells twins apart. */
    val sub: String,
    /** Exactly the plan's amount: [PAYMENT_EXACT_FA]. */
    val exact: Boolean,
)

/** The bank behind a row, when it is one whose name and logo the app knows; null for cash. */
internal fun paymentBankOf(txn: Txn): String? =
    bankOfRow(txn).takeIf { name -> runCatching { Bank.valueOf(name) }.getOrNull().let { it != null && it != Bank.OTHER } }

/** «امروز», «دیروز», or «سه‌شنبه ۱۲ آبان» — the year only when it is not this one ([faDayMonth]). */
fun paymentDayFa(day: Long, today: Long): String = when (day) {
    today -> "امروز"
    today - 1 -> "دیروز"
    else -> "${faWeekday(day)} ${faDayMonth(day, today)}"
}

/**
 * [entries] as the picker lists them. Two rows that would read the same — one title, one day, one
 * bank, one amount — each say what differs between them: the minute, where one was recorded, and
 * the card or account's last digits. Rows alike in all of that are one hand-entered payment typed
 * twice, and either is as good a tick as the other.
 */
fun paymentLines(entries: List<LedgerEntry>, paymentRial: Long?, today: Long): List<PaymentLine> {
    val lines = entries.map { e ->
        val words = listOf(e.txn.merchant, e.note, ledgerCategoryFa(e)).map(String::trim).filter(String::isNotEmpty)
        PaymentLine(
            entry = e,
            title = words.firstOrNull() ?: txnTitleFa(e.txn),
            sub = listOfNotNull(
                e.note.trim().takeIf { it.isNotEmpty() && it != words.firstOrNull() },
                paymentDayFa(e.txn.day, today),
                paymentBankOf(e.txn)?.let(::bankNameOf),
            ).joinToString("، "),
            exact = paymentRial != null && e.txn.amountRial == paymentRial,
        )
    }
    val clock = { e: LedgerEntry -> if (e.txn.at == tehranDayStart(e.txn.day)) "" else bidi(faClock(e.txn.at)) }
    val digits = { e: LedgerEntry ->
        e.txn.mask.filter(Char::isDigit).takeLast(4).let { if (it.isEmpty()) "" else "کارت یا حساب ${bidi(faDigits(it))}" }
    }
    val alike = lines.groupBy { Triple(it.title, it.sub, it.entry.txn.amountRial) }
    return lines.map { line ->
        val twins = alike.getValue(Triple(line.title, line.sub, line.entry.txn.amountRial))
        // Only what differs among them: a minute both share tells nobody which is which.
        val tells = listOf(clock, digits).filter { tell -> twins.map { tell(it.entry) }.distinct().size > 1 }
        line.copy(sub = (listOf(line.sub) + tells.map { it(line.entry) }.filter(String::isNotEmpty)).joinToString("، "))
    }
}
