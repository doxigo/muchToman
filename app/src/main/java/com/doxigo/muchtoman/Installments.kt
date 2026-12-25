package com.doxigo.muchtoman

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.pow
import kotlin.math.roundToLong

/**
 * Installments — «قسط», the monthly payment on a phone, a fridge or a loan.
 *
 * A plan is one more row of the `goal` table, as a budget is: `kind = installment`, one payment in
 * [Goal.targetRial], the first due day in [Goal.startsOn] and the last in [Goal.endsOn], one Jalali
 * month apart. No table and no migration, for the reason `Budget.kt` gives — the columns were
 * already the right ones, and the count is simply the months between the two ends.
 *
 * A payment is not a figure she types here. It is a transaction the ledger already holds — the
 * bank's message, or a row she entered by hand for cash — and a [DecisionKind.INSTALLMENT] decision
 * on it says which plan it paid. Typing the amount in here as well would count the same money
 * twice: once as spending in دخل و خرج and once as a payment, with nothing to say which was real.
 *
 * Always private: [Goal.shared] is false on these rows, so the sync never publishes them, and the
 * link decisions are a kind the sync never reads.
 *
 * ponytail: private only. A household plan needs its links to travel with it, which is a new sync
 * record kind and so a server deploy before any client; add it when two people pay one plan.
 *
 * ## Editing — the same plan, changed
 *
 * Rent goes up every year, so a plan is edited in place ([editedInstallment]): the same row and id,
 * so every payment linked to it stays linked. Name, amount, unit, rate, count, and قسط or خرج ثابت
 * can all change. Two things the links settle: once one is linked the first due stays put — the
 * payments are counted from it — and the count can't go below the payments linked.
 *
 * A new amount counts for every due, the ones gone by too: the plan has one amount, and its
 * progress is read off the links the same way after an edit as before ([installmentEditFa] says
 * under the amount what that does to the whole and to what is behind).
 *
 * ponytail: one amount for the whole plan. A rent that is 10 million until مهر and 12 after needs an
 * amount per stretch of months; add it when a raise reading as «behind» actually bothers somebody.
 *
 * ## Bills — «خرج ثابت»
 *
 * Rent, the internet, the phone: a plan with no last payment, [Goal.endsOn] null ([isBill]). Said
 * «خرج ثابت» on screen, never «قبض»: a rent is not a قبض, and the sheet called it one. Due on
 * [Goal.startsOn]'s day every month until she deletes it, with no count, no total and nothing «left
 * of the whole» — its card says whether this month's is paid, when the next falls due, and that it
 * is behind once a date has gone by unpaid. Payments link exactly as an installment's do.
 *
 * Every month unless she says otherwise: a building charge comes by the season and car insurance once
 * a year ([BillCycle], in [Goal.period]). Payment n is then n cycles after the first due, so a month
 * with none is the ordinary case — [installmentIndexIn] is null there, and every «this month» sum and
 * the calendar pass it over. Such a bill is asked its next date rather than a day of the month, since
 * «دهمِ هر ماه» does not say which month. An installment has no such choice; it is monthly.
 *
 * The same kind with no end rather than a kind of its own, because the row already says it: the
 * column was always nullable, the rows are private so the sync never meets one, and every reader of
 * a kind — the links, the reminder, home, the backup — takes it as it is. A new kind would be all of
 * those taught again. An older build reads a bill as `endsOn ?: startsOn`, a plan of one payment:
 * wrong until it updates, but it neither crashes nor rewrites the row, so nothing is lost.
 *
 * ## In another unit — «۲۰ دلار»
 *
 * ChatGPT at twenty dollars, rent in dollars, a payment in gold: a plan may be stated in any asset
 * the catalog prices ([Goal.unitId], [Goal.unitAmount]). What it costs in Toman moves every day, so
 * nothing stores that figure — [installmentPaymentRial] prices one payment at today's rate on every
 * read, and every Toman figure of a plan, on every screen and in every sum, goes through it. No rate
 * means no figure: the plan is said in its own unit, «نرخش رو نداریم», and left out of every sum,
 * never counted as zero.
 *
 * Its progress is counted in payments, not Toman: each linked transaction pays one. Dividing what
 * she paid last month by today's price would read a month she paid in full as short the day the
 * rate moved.
 *
 * ponytail: one link, one payment. A transfer that paid two months at once counts one; carry the
 * units on the link when somebody pays ahead in one go.
 *
 * ## Interest — «سود»
 *
 * An installment (never a bill) may carry a yearly rate, [Goal.rateBp]; 0 is a قرض‌الحسنه, and none
 * at all leaves the plan exactly as it was. The payment stays what she types and what linking
 * matches — it is what the bank's message prints — and the loan under it is derived: the payments
 * discounted at a twelfth of the yearly rate a month, the standard annuity formula the banks quote
 * ([annuityFactor]). The schedule splits each payment into principal and interest, and the sheet
 * says the principal still owed — roughly what settling early costs, since banks differ — and the
 * interest over the whole loan.
 *
 * Counted in payments of the plan's own size ([InstallmentLoan]), because all of it is linear in the
 * payment: the arithmetic in dollars and in Rial is one, and a plan in another unit is priced as its
 * payment is, through [installmentPaymentRial], at the last step. No rate for the unit, no Toman.
 */

/** Ten years of monthly payments. Past that it is a mortgage, and a typo is likelier. */
const val MAX_INSTALLMENTS = 120

/**
 * The count that makes [newInstallment] a bill: «how many are left?» answered «it never ends». Not
 * a count any field can type, so a «۰» is still refused rather than read as a bill.
 *
 * ponytail: a value of the same Int rather than an `Int?`, so the callbacks between the sheet and
 * the view model keep their shape; widen it if a third answer ever needs saying.
 */
const val NO_END = -1

/** A plan with no last payment — rent, the internet, the phone. See the file comment. */
val Goal.isBill: Boolean get() = kind == GoalKind.INSTALLMENT && endsOn == null

/**
 * How often a bill falls due: [Goal.period], read for one. [each] is the word in a sentence and
 * [per] the one before an amount, «سالی ۱۲ میلیون تومان».
 */
enum class BillCycle(val id: String, val months: Int, val fa: String, val each: String, val per: String) {
    MONTH(GoalPeriod.MONTH, 1, "ماهانه", "هر ماه", "ماهی"),
    SEASON(GoalPeriod.QUARTER, 3, "فصلی", "هر سه ماه", "هر سه ماه"),
    YEAR(GoalPeriod.YEAR, 12, "سالانه", "هر سال", "سالی"),
}

/** An installment's is always [BillCycle.MONTH], and so is a bill whose period this build does not know. */
val Goal.cycle: BillCycle
    get() = if (!isBill) BillCycle.MONTH else BillCycle.entries.firstOrNull { it.id == period } ?: BillCycle.MONTH

/**
 * What one payment of [plan] costs in Rial today — [targetRialToday], the one door every goal row's
 * Toman figure goes through, read for a plan. Null when its unit has no rate: never zero, and never
 * the price it had the day she saved it.
 */
fun installmentPaymentRial(plan: Goal, rates: Map<String, Double>): Long? = targetRialToday(plan, rates)

/**
 * Units worth stating a plan in: what the catalog prices right now, less what is valued in Toman
 * already and the shares and funds nobody pays a bill in. In catalog order — the fixed assets first.
 */
fun installmentUnits(catalog: List<AssetType>, rates: Map<String, Double>): List<AssetType> =
    catalog.filter {
        it.id != BANK_ID && !it.valuedInToman && it.kind != Kind.STOCK && it.kind != Kind.FUND &&
            rates[it.id]?.let { rate -> rate > 0.0 && rate.isFinite() } == true
    }

/** The units the sheet offers as chips before any search, in this order: the ones bills are paid in. */
val INSTALLMENT_UNIT_CHIPS = listOf("usd", "usdt", "eur", "try", "aed", "gold18", "coin_emami")

/** How many units a search under «واحد دیگه» shows at once. */
private const val INSTALLMENT_UNIT_RESULTS = 12

/** The chips the sheet shows: [INSTALLMENT_UNIT_CHIPS] that are priced, in that order, and the chosen unit if it is none of them. */
fun installmentUnitChips(units: List<AssetType>, selected: String): List<AssetType> {
    val byId = units.associateBy { it.id }
    val chips = INSTALLMENT_UNIT_CHIPS.mapNotNull { byId[it] }
    return chips + listOfNotNull(byId[selected]?.takeIf { it !in chips })
}

/**
 * «واحد دیگه»: what [query] finds — by name, latin name or ticker, the asset picker's own match — or,
 * with nothing typed, the fixed units the chips leave out. A coin is found by searching for it.
 */
fun installmentUnitSearch(units: List<AssetType>, query: String): List<AssetType> =
    if (query.isBlank()) units.filter { it.id !in INSTALLMENT_UNIT_CHIPS && it.kind != Kind.CRYPTO }.take(INSTALLMENT_UNIT_RESULTS)
    else units.filter { matchesSearch(it, query) }.take(INSTALLMENT_UNIT_RESULTS)

/** What the amount field is «به»: the unit, or for a thing counted whole its own name — «به سکه امامی», not «به عدد». */
fun installmentUnitWordFa(type: AssetType): String = if (type.unitFa == "عدد") type.fa else type.unitFa

/** The line under an amount in another unit: today's Toman, and that it moves. */
fun installmentUnitTodayFa(rial: Long): String =
    "الان حدود ${faCompact(tomanOf(rial))} $moneyUnit؛ با نرخ هر روز دوباره حساب می‌شه."

/**
 * [n] payments of a plan in another unit, in that unit's words — «۲۰ دلار آمریکا», «۱ سکه امامی».
 *
 * ponytail: named from the fixed catalog only, so a coin reads by its ticker («۲۰ USDT»), the way a
 * held coin's amount does; threading the Worker's coin list through every sentence would buy «تتر».
 */
fun installmentUnitsFa(plan: Goal, n: Int): String =
    loanAmountFa(resolveType(plan.unitId, emptyMap<String, AssetType>()), plan.unitAmount * n)

/**
 * [rial] said for [plan]: Toman as ever, and on a plan in another unit its own amount first —
 * [n] payments of it — then today's Toman: «۲۰ دلار آمریکا، حدود ۱٫۸ میلیون تومان». With no rate,
 * «۲۰ دلار آمریکا (نرخش رو نداریم)». Truncated, as every figure is.
 */
fun installmentAmountFa(plan: Goal, n: Int, rial: Long?): String = installmentAmountFa(plan, n.toDouble(), rial)

/** The same for a share of payments — what is still owed, the interest — rather than a count of them. */
fun installmentAmountFa(plan: Goal, n: Double, rial: Long?): String {
    val toman = rial?.let { "${faCompact(tomanOf(it))} $moneyUnit" }
    if (!plan.inUnit) return toman ?: "—"
    return loanAmountFa(resolveType(plan.unitId, emptyMap<String, AssetType>()), plan.unitAmount * n) +
        (toman?.let { "، حدود $it" } ?: " (نرخش رو نداریم)")
}

/** «ماهی ۲۰ دلار آمریکا، حدود ۱٫۸ میلیون تومان» — one payment, as the card and the lists say it; a yearly bill «سالی …». */
fun installmentMonthlyFa(progress: InstallmentProgress): String =
    "${progress.plan.cycle.per} ${installmentAmountFa(progress.plan, 1, progress.paymentRial)}"

/**
 * The plans that have no Toman figure today, by name — what a sum says it left out. Paid-off ones
 * are not in any sum, so they are not named either.
 */
fun installmentsUnpriced(installments: List<InstallmentProgress>): List<String> =
    installments.filter { it.paymentRial == null && !it.done }.map { it.plan.nameFa }

/** «نرخ «چت‌جی‌پی‌تی» رو نداریم، برای همین توی جمع‌ها نیست.» — [installmentsUnpriced], said. */
fun installmentsUnpricedFa(names: List<String>): String =
    "نرخ ${names.joinToString("، ") { "«$it»" }} رو نداریم، برای همین توی جمع‌ها نیست."

/**
 * What most fixed costs are called, one tap each under the sheet's name field, less any that what
 * she has typed rules out. An installment gets none: «وام» alone names nobody's loan.
 */
fun billNameSuggestions(typed: String): List<String> {
    val t = typed.trim()
    return listOf("اجاره", "اینترنت", "موبایل", "شارژ ساختمان", "بیمه ماشین").filter { it != t && it.startsWith(t) }
}

/**
 * What a [DecisionKind.INSTALLMENT] decision's value holds: the plan it paid, and how much.
 *
 * The amount is copied onto the link when she makes it, and progress is summed from these rather
 * than from the transactions, because the ledger forgets: sources older than
 * [SOURCE_HORIZON_MONTHS] are pruned, and a two-year loan counted off live rows would start reading
 * as overdue in its fourteenth month, for payments the app itself watched her make.
 *
 * ponytail: the copy's ceiling is that a parser fix which changes a linked row's amount does not
 * reach the link. Unlinking and linking again refreshes it.
 */
data class InstallmentLink(val planId: String, val rial: Long) {
    /** `<planId>:<rial>`. A plan id is a [uuid7], which has no colon in it. */
    fun encode(): String = "$planId:$rial"

    companion object {
        /** Null for anything this build did not write, so one bad row cannot poison a total. */
        fun decode(value: String?): InstallmentLink? {
            val raw = value ?: return null
            val planId = raw.substringBeforeLast(':', "")
            val rial = raw.substringAfterLast(':').toLongOrNull()
            if (planId.isEmpty() || rial == null || rial <= 0L || rial > MAX_PLAUSIBLE_RIAL) return null
            return InstallmentLink(planId, rial)
        }
    }
}

/**
 * Every live link, by the transaction it is on.
 *
 * Only links to a plan that still exists: a deleted plan leaves its decisions behind, and a
 * transaction that paid something she has since deleted is free to be linked again.
 */
fun installmentLinks(decisions: List<TxnDecision>, plans: List<Goal>): Map<String, InstallmentLink> {
    val live = plans.filter { it.kind == GoalKind.INSTALLMENT && !it.deleted }.mapTo(HashSet()) { it.id }
    return decisions
        .filter { it.kind == DecisionKind.INSTALLMENT && !it.deleted }
        .mapNotNull { d -> InstallmentLink.decode(d.value)?.takeIf { it.planId in live }?.let { d.ref to it } }
        .toMap()
}

/**
 * A new plan, or null when the answers are not one.
 *
 * [count] is what is **left** to pay, and the first due is the next [dayOfMonth] from today, today
 * included — so a plan already half paid is entered as its remainder, with nothing to reconstruct.
 * [NO_END] makes it a bill, with no last payment at all.
 *
 * [firstDue] overrides that, for a plan made from a payment she has just filed: the payment is the
 * first installment, so the plan starts on its day — past or not — and [count] includes it. A bill
 * that is not monthly comes with one too: the date she typed. [cycle] is a bill's; an installment
 * drops it.
 */
fun newInstallment(
    id: String,
    nameFa: String,
    paymentRial: Long,
    count: Int,
    dayOfMonth: Int,
    now: Long,
    mineId: String = "",
    firstDue: Long? = null,
    /** Blank for Toman; otherwise the unit [unitAmount] is in, and [paymentRial] its price today. */
    unitId: String = "",
    unitAmount: Double = 0.0,
    /** The yearly rate in basis points, or null for none. A bill has no loan under it and drops it. */
    rateBp: Int? = null,
    cycle: BillCycle = BillCycle.MONTH,
): Goal? {
    val name = nameFa.trim().take(40)
    if (name.isEmpty() || paymentRial <= 0L || paymentRial > MAX_PLAUSIBLE_RIAL) return null
    if (unitId.isNotBlank() && !(unitAmount > 0.0 && unitAmount.isFinite())) return null
    if (rateBp != null && rateBp !in 0..MAX_RATE_BP) return null
    if ((count != NO_END && count !in 1..MAX_INSTALLMENTS) || dayOfMonth !in 1..31) return null
    val first = firstDue ?: firstInstallmentDue(dayOfMonth, tehranDay(now))
    return Goal(
        id = id,
        nameFa = name,
        targetRial = paymentRial,
        kind = GoalKind.INSTALLMENT,
        period = if (count == NO_END) cycle.id else GoalPeriod.MONTH,
        startsOn = first,
        endsOn = if (count == NO_END) null else jalaliMonthsAfter(first, count - 1),
        createdAt = now,
        updatedAt = now,
        ownerMemberId = mineId,
        editedByMemberId = mineId,
        unitId = unitId.trim(),
        unitAmount = if (unitId.isBlank()) 0.0 else unitAmount,
        rateBp = rateBp.takeIf { count != NO_END },
    )
}

/**
 * The next [dayOfMonth] on or after [today], clamped to the month's length.
 *
 * ponytail: the day is kept by the first due date and nowhere else, so a «۳۱ام» whose first due
 * lands in a thirty-day month is the 30th from then on — one day early, never late, in the six
 * months that have a 31st. Keeping the day she typed needs a column; add one if a lender minds.
 */
fun firstInstallmentDue(dayOfMonth: Int, today: Long): Long {
    val t = jalaliOf(today)
    val thisMonth = jalaliDay(t.year, t.month, minOf(dayOfMonth, jalaliMonthLength(t.year, t.month)))
    if (thisMonth >= today) return thisMonth
    val next = jalaliOf(jalaliMonthsAheadEnd(today, 1))
    return jalaliDay(next.year, next.month, minOf(dayOfMonth, next.day))
}

/**
 * Whether this row could be a payment of one of her plans: money out, of a known amount, hers, and
 * neither a duplicate nor a move between her own accounts — [spendable] under [scopedTo]'s private
 * rule. One test for both directions of the link: the rows a plan's sheet offers, and the rows whose
 * own page offers a plan, so the two can never disagree about what counts.
 */
fun installmentPayable(entry: LedgerEntry, mineId: String): Boolean =
    entry.txn.direction == "out" && entry.txn.amountRial != null && !entry.duplicate &&
        !entry.transfer && entry.ownerMemberId == mineId

/** The plan this transaction paid, if she linked it to one the ledger still shows. */
fun installmentPaidBy(ref: String, installments: List<InstallmentProgress>): InstallmentProgress? =
    installments.firstOrNull { plan -> plan.payments.any { it.txn.ref == ref } }

/** How many payments the plan has — the months from its first due to its last, both counted. Null for a bill. */
fun installmentCount(plan: Goal): Int? {
    if (plan.isBill) return null
    val first = jalaliOf(plan.startsOn)
    val last = jalaliOf(plan.endsOn ?: plan.startsOn)
    return ((last.year - first.year) * 12 + (last.month - first.month) + 1).coerceIn(1, MAX_INSTALLMENTS)
}

/** The day payment [index] (from 0) falls due. */
fun installmentDueOn(plan: Goal, index: Int): Long = jalaliMonthsAfter(plan.startsOn, index * plan.cycle.months)

/**
 * Which payment (from 0) falls in [today]'s Jalali month. Null when none does: before the first one's
 * month, and in the months between two dues of a bill that is not monthly. Past an installment's last
 * it still counts on, so a caller with a [InstallmentProgress.count] stops there itself.
 */
internal fun installmentIndexIn(plan: Goal, today: Long): Int? {
    val first = jalaliOf(plan.startsOn)
    val here = jalaliOf(today)
    val months = (here.year - first.year) * 12 + (here.month - first.month)
    val step = plan.cycle.months
    return (months / step).takeIf { months >= 0 && months % step == 0 }
}

/** Where one plan stands, worked out from her links and nothing else. */
data class InstallmentProgress(
    val plan: Goal,
    /** Null for a bill, which has no last payment — and so no [totalRial] either. */
    val count: Int?,
    /**
     * Every payment's Toman together. Null for a bill, and for a plan in another unit: its whole has
     * no one price, the payments ahead costing whatever the rate is on their day.
     */
    val totalRial: Long?,
    /** What her links add up to, never past [totalRial]: overpaying one plan pays no other. */
    val paidRial: Long,
    /** Payments covered in full — the «۳» of «۳ از ۱۲». In another unit, one per link. */
    val paidCount: Int,
    /**
     * What fell due **before** today and has not been paid. Zero when she is ahead or on time — and
     * on a due day itself, which is still a day she can pay it on. Null on a plan in another unit
     * with no rate: it is behind by [overdueCount] payments, and that has no Toman today.
     */
    val overdueRial: Long?,
    /** How many payments that fell due before today are not covered in full. Behind is this above 0. */
    val overdueCount: Int,
    /** One payment at today's rate — [installmentPaymentRial], read once. Null when there is no rate. */
    val paymentRial: Long?,
    /** When the first payment not yet covered falls due. Null once the plan is paid off. */
    val nextDue: Long?,
    /** Never, for a bill. */
    val done: Boolean,
    /** 0..1; 0 for a bill, which has no whole to be a share of. */
    val share: Float,
    /** Her linked transactions the ledger still holds, newest first. */
    val payments: List<LedgerEntry>,
    /**
     * What links to transactions the ledger has since forgotten still count for. Said on the sheet,
     * or the list above it would not add up to the figure on the card.
     */
    val olderRial: Long,
    /**
     * Every one of her own outgoing rows that could be a payment of this plan and pays no plan yet,
     * newest first. What the sheet's search looks through; the few it offers unasked are
     * [paymentSuggestions]. Empty once the plan is paid off.
     */
    val candidates: List<LedgerEntry>,
    /**
     * Her links to this plan by the transaction each is on, the forgotten ones too — what an edit
     * keeps, how many payments it may not go below, and what [installmentEditFa] re-counts.
     */
    val links: Map<String, InstallmentLink> = emptyMap(),
) {
    /** A due day went by without its payment. Said as a fact, in words; colour only confirms it. */
    val behind: Boolean get() = overdueCount > 0
}

fun installmentProgress(
    plan: Goal,
    links: Map<String, InstallmentLink>,
    entries: List<LedgerEntry>,
    today: Long,
    /** This phone's member id — a payment she can link is one of her own rows. See [scopedTo]. */
    mineId: String = "",
    /**
     * Toman per unit, as `effectiveRates` gives them, for a plan in another unit. Empty reads every
     * such plan as unpriced — said so, never zero — and changes nothing for a plan in Toman.
     */
    rates: Map<String, Double> = emptyMap(),
): InstallmentProgress {
    val count = installmentCount(plan)
    val payment = installmentPaymentRial(plan, rates)
    // Cannot overflow: a payment is at most MAX_PLAUSIBLE_RIAL and there are at most 120 of them.
    val total = count?.takeIf { !plan.inUnit }?.let { plan.targetRial * it }
    val mine = links.filterValues { it.planId == plan.id }
    // Clamped as it goes, so a link too large for the plan reads as «paid off» and never wraps. A
    // bill has no total to clamp to, and would need 92,000 links at the plausibility cap to wrap.
    var paid = 0L
    for (link in mine.values) paid = minOf(total ?: Long.MAX_VALUE, paid + link.rial)
    // Every due day before today: up to the last for a plan, every one so far for a bill.
    var lateCount = 0
    while ((count == null || lateCount < count) && installmentDueOn(plan, lateCount) < today) lateCount++
    // A bill is never counted paid more than 120 dues ahead of the calendar: past that a link is a
    // typo, and the months would no longer fit an Int. In another unit a link is one payment.
    val ceiling = (lateCount + MAX_INSTALLMENTS).toLong()
    val paidCount = when {
        plan.inUnit -> minOf(mine.size.toLong(), count?.toLong() ?: ceiling).toInt()
        plan.targetRial > 0L -> (paid / plan.targetRial).coerceAtMost(ceiling).toInt()
        else -> 0
    }
    val done = if (plan.inUnit) count != null && paidCount >= count else total != null && paid >= total
    val overdueCount = (lateCount - paidCount).coerceAtLeast(0)
    val payments = entries.filter { it.txn.ref in mine }.sortedByDescending { it.txn.day }
    val held = payments.mapTo(HashSet()) { it.txn.ref }
    // A payment for the first installment is one made after the one before it would have fallen
    // due. Any earlier and it is last month's payment on a plan she entered as its remainder.
    val after = installmentDueOn(plan, -1)
    return InstallmentProgress(
        plan = plan,
        count = count,
        totalRial = total,
        paidRial = paid,
        paidCount = paidCount,
        overdueRial = if (plan.inUnit) payment?.let { it * overdueCount }
        else (plan.targetRial * lateCount - paid).coerceAtLeast(0L),
        overdueCount = overdueCount,
        paymentRial = payment,
        nextDue = if (done) null else installmentDueOn(plan, paidCount),
        done = done,
        share = when {
            plan.inUnit -> count?.let { (paidCount.toFloat() / it).coerceIn(0f, 1f) } ?: 0f
            total != null && total > 0L -> (paid.toDouble() / total).coerceIn(0.0, 1.0).toFloat()
            else -> 0f
        },
        payments = payments,
        olderRial = minOf(total ?: Long.MAX_VALUE, mine.filterKeys { it !in held }.values.sumOf { it.rial }),
        candidates = if (done) emptyList() else entries
            .filter { installmentPayable(it, mineId) && it.txn.ref !in links && it.txn.day > after }
            .sortedWith(compareByDescending<LedgerEntry> { it.txn.day }.thenByDescending { it.txn.at }),
        links = mine,
    )
}

// ─────────────────────────── editing ───────────────────────────

/**
 * [plan] with her edited answers, or null when they are not a plan or ask what its links forbid.
 *
 * The same id, so every link stays on it. [count] is the whole plan's, from its first due — not
 * «what is left» as on a new plan, since the payments it has are on it — or [NO_END] for a bill.
 * With any payment [linked] the first due stays where it is and [dayOfMonth] is not read: every
 * payment is counted from that date. With none, the day moves within the first due's own month,
 * never to another, which would drop dues gone by from what she owes without a word. Fewer
 * payments than are linked is refused: each link paid a due the plan has to still have.
 *
 * A bill's [cycle] is held by its links as the first due is: five payments of a monthly bill read as
 * five years of a yearly one. With none, a bill that is not monthly takes the [firstDue] she typed.
 */
fun editedInstallment(
    plan: Goal,
    linked: Int,
    nameFa: String,
    paymentRial: Long,
    count: Int,
    dayOfMonth: Int,
    now: Long,
    mineId: String = "",
    unitId: String = "",
    unitAmount: Double = 0.0,
    rateBp: Int? = null,
    cycle: BillCycle = plan.cycle,
    firstDue: Long? = null,
): Goal? {
    if ((count != NO_END && count < linked) || dayOfMonth !in 1..31) return null
    val first = firstDue?.takeIf { linked == 0 } ?: editedFirstDue(plan, linked, dayOfMonth)
    val every = if (linked > 0) plan.cycle else cycle
    return newInstallment(plan.id, nameFa, paymentRial, count, dayOfMonth, now, mineId, first, unitId, unitAmount, rateBp, every)
        ?.copy(createdAt = plan.createdAt, ownerMemberId = plan.ownerMemberId)
}

/** Where an edited plan's first due falls: where it was once a payment is [linked], else [dayOfMonth] of its month. */
fun editedFirstDue(plan: Goal, linked: Int, dayOfMonth: Int): Long {
    if (linked > 0) return plan.startsOn
    val start = jalaliOf(plan.startsOn)
    return jalaliDay(start.year, start.month, minOf(dayOfMonth, jalaliMonthLength(start.year, start.month)))
}

/** Under the day once a payment is linked: why it no longer moves — nor, on a bill, how often it comes. */
fun installmentLockedFa(bill: Boolean): String =
    "چون پرداخت بهش وصل کردی، اولین سررسید${if (bill) " و فاصله‌ی سررسیدها" else ""} دیگه عوض نمی‌شه؛ " +
        "پرداخت‌ها از همین تاریخ شمرده می‌شن."

/** The dates a bill's answers imply, under them: the first, and that it comes back until she deletes it. */
fun billDatesFa(first: Long, cycle: BillCycle): String =
    "اولین سررسید ${faDate(first)}، بعد ${cycle.each} همین روز تا وقتی پاکش کنی."

/** «۳ پرداخت بهش وصل کردی؛ کمتر از ۳ قسط نمی‌شه.» — a count below what is linked, refused. */
fun installmentBelowLinkedFa(linked: Int): String =
    "${faNumber(linked.toDouble())} پرداخت بهش وصل کردی؛ کمتر از ${faNumber(linked.toDouble())} قسط نمی‌شه."

/**
 * Under the amount while she edits: what the answers do to the whole and to what is behind, read
 * off the same links ([after] is [installmentProgress] of the edited plan). Null when neither moves.
 */
fun installmentEditFa(before: InstallmentProgress, after: InstallmentProgress): String? {
    if (after.done && !before.done) return "با این تغییر، همه‌ی قسط‌ها پرداخت‌شده حساب می‌شه."
    val total = installmentWholeFa(after)?.takeIf { it != installmentWholeFa(before) }?.let { "جمع کل قسط‌ها می‌شه $it" }
    val behind = when {
        after.overdueCount == before.overdueCount && after.overdueRial == before.overdueRial -> null
        after.behind -> "${installmentAmountFa(after.plan, after.overdueCount, after.overdueRial)} از سررسیدهای گذشته پرداخت‌نشده حساب می‌شه"
        else -> "از سررسیدهای گذشته چیزی پرداخت‌نشده نمی‌مونه"
    }
    val said = listOfNotNull(total, behind).ifEmpty { return null }
    return "با این تغییر، ${said.joinToString(" و ")}."
}

/** A plan's whole, as its card says it — in Toman, or in its own unit. Null for a bill. */
private fun installmentWholeFa(progress: InstallmentProgress): String? {
    val count = progress.count ?: return null
    if (progress.plan.inUnit) return installmentUnitsFa(progress.plan, count)
    return progress.totalRial?.let { "${faCompact(tomanOf(it))} $moneyUnit" }
}

/**
 * The card's figure: what her links add up to out of the whole — «۱۲ میلیون از ۴۸ میلیون» in Toman,
 * or in the plan's own unit, «۶۰ از ۲۴۰ دلار آمریکا», since a whole in dollars has no one Toman
 * price. Null for a bill, which has no whole.
 */
fun installmentPaidOfFa(progress: InstallmentProgress): String? {
    val count = progress.count ?: return null
    if (!progress.plan.inUnit) {
        val total = progress.totalRial ?: return null
        return "${faCompact(tomanOf(progress.paidRial))} از ${faCompact(tomanOf(total))}"
    }
    val type = resolveType(progress.plan.unitId, emptyMap<String, AssetType>())
    return "${faHeld(progress.plan.unitAmount * progress.paidCount, type.dec)} از ${installmentUnitsFa(progress.plan, count)}"
}

/** What is left to pay of a running installment at today's rate; null for a bill and with no rate. */
fun installmentLeftRial(progress: InstallmentProgress): Long? {
    val count = progress.count ?: return null
    if (!progress.plan.inUnit) return (progress.totalRial ?: progress.paidRial) - progress.paidRial
    return progress.paymentRial?.let { it * (count - progress.paidCount).coerceAtLeast(0) }
}

// ─────────────────────────── interest ───────────────────────────

/** The highest yearly rate a plan takes, in basis points: ۱۰۰٪. Past that it is a typo. */
const val MAX_RATE_BP = 10_000

/**
 * What she typed as a yearly percent, in basis points — «۲۳٫۵» is 2350, «۰» a قرض‌الحسنه. Null when
 * it is not a rate: not a number, more than two decimals, or past [MAX_RATE_BP]. A blank field is
 * the sheet's to read as «no rate».
 */
fun rateBpOf(text: String): Int? {
    val percent = parseAmount(text) ?: return null
    val bp = (percent * 100).roundToLong()
    return bp.takeIf { abs(percent * 100 - it) < 1e-6 && it in 0..MAX_RATE_BP }?.toInt()
}

/** «۲۳٫۵٪». */
fun ratePercentFa(rateBp: Int): String = faHeld(rateBp / 100.0, 2) + "٪"

/** A month's rate from a yearly one: a twelfth, as the banks' formula takes it. */
private fun monthlyRateOf(rateBp: Int): Double = rateBp / 120_000.0

/**
 * What [k] payments of one are worth a month before the first of them at [rate] a month — the
 * annuity factor, (1 − (1 + r)^−k) ÷ r — and plain [k] with no interest.
 */
internal fun annuityFactor(k: Int, rate: Double): Double =
    if (rate == 0.0) k.toDouble() else (1.0 - (1.0 + rate).pow(-k)) / rate

/**
 * The loan under a plan with a rate, in payments of the plan's own size — see the file comment for
 * why that one arithmetic serves Toman and every other unit.
 */
data class InstallmentLoan(
    /** What she borrowed: every payment, discounted to a month before the first. */
    val principal: Double,
    /** Every payment together, less [principal]. */
    val interest: Double,
    /** Principal still owed once [paid] payments are in — roughly what settling now costs. */
    val owed: Double,
)

/** [plan]'s loan with [paid] of its [count] payments made. Null with no rate, and for a bill. */
fun installmentLoan(plan: Goal, count: Int, paid: Int): InstallmentLoan? {
    val bp = plan.rateBp?.takeIf { !plan.isBill } ?: return null
    val rate = monthlyRateOf(bp)
    val principal = annuityFactor(count, rate)
    return InstallmentLoan(principal, count - principal, annuityFactor((count - paid).coerceAtLeast(0), rate))
}

/**
 * Payment [index]'s (from 0) part that pays the loan down, in payments: (1 + r)^−k, k the payments
 * from it to the last. The rest of it is interest. Null with no rate, and for a bill.
 */
fun installmentPrincipalShare(plan: Goal, count: Int, index: Int): Double? {
    val bp = plan.rateBp?.takeIf { !plan.isBill } ?: return null
    return (1.0 + monthlyRateOf(bp)).pow(-(count - index))
}

/** [payments] at [paymentRial] each, in whole Rial, truncated. Null with no price. */
internal fun rialOfPayments(paymentRial: Long?, payments: Double): Long? =
    paymentRial?.let { floor(it * payments).toLong() }

/** «اصل بدهیِ مونده: ۸٫۱ میلیون تومان». Null with no rate, for a bill, and once it is paid off. */
fun installmentOwedFa(progress: InstallmentProgress): String? {
    val count = progress.count ?: return null
    if (progress.done) return null
    val loan = installmentLoan(progress.plan, count, progress.paidCount) ?: return null
    return "اصل بدهیِ مونده: ${installmentAmountFa(progress.plan, loan.owed, rialOfPayments(progress.paymentRial, loan.owed))}"
}

/** Under [installmentOwedFa]: that it is rough, and the decision it is for. */
const val INSTALLMENT_OWED_NOTE = "تقریبی: برای تسویه‌ی زودتر حدود همین‌قدر لازمه، ولی حساب هر بانک یه کم فرق داره."

/** «سود کل قسط‌ها با سالی ۲۴٪: ۱٫۴ میلیون تومان»; a قرض‌الحسنه says it has none. Null with no rate. */
fun installmentInterestFa(progress: InstallmentProgress): String? {
    val count = progress.count ?: return null
    val loan = installmentLoan(progress.plan, count, progress.paidCount) ?: return null
    val bp = progress.plan.rateBp ?: return null
    if (bp == 0) return "قرض‌الحسنه‌ست، سودی روش نیست."
    return "سود کل قسط‌ها با سالی ${ratePercentFa(bp)}: " +
        installmentAmountFa(progress.plan, loan.interest, rialOfPayments(progress.paymentRial, loan.interest))
}

/**
 * Payment [index]'s split, in the plan's own unit as its card says it: «اصل ۷۸۸٫۴ هزار، سود ۲۱۱٫۵ هزار
 * تومان», or «اصل ۱۵٫۷۶، سود ۴٫۲۳ دلار آمریکا». Null with no rate, and at zero, where every payment
 * is all principal and the row would only repeat it.
 */
fun installmentSplitFa(progress: InstallmentProgress, index: Int): String? {
    val count = progress.count ?: return null
    val plan = progress.plan
    if (plan.rateBp == 0) return null
    val share = installmentPrincipalShare(plan, count, index) ?: return null
    if (plan.inUnit) {
        val type = resolveType(plan.unitId, emptyMap<String, AssetType>())
        return "اصل ${faHeld(plan.unitAmount * share, type.dec)}، سود ${loanAmountFa(type, plan.unitAmount * (1.0 - share))}"
    }
    val principal = rialOfPayments(progress.paymentRial, share) ?: return null
    val interest = rialOfPayments(progress.paymentRial, 1.0 - share) ?: return null
    return "اصل ${faCompact(tomanOf(principal))}، سود ${faCompact(tomanOf(interest))} $moneyUnit"
}

/**
 * Under the sheet's rate field, once the payment and the count are in: the loan they imply, so a
 * mistyped rate is caught before it is saved — «یعنی وامی حدود ۱۰٫۵ میلیون تومان، با ۱٫۴ میلیون
 * تومان سود.» In another unit, at today's price.
 */
fun installmentImpliedFa(paymentRial: Long, count: Int, rateBp: Int): String {
    if (rateBp == 0) return "قرض‌الحسنه: جمع قسط‌ها همون وامه، بدون سود."
    val principal = annuityFactor(count, monthlyRateOf(rateBp))
    val loan = floor(paymentRial * principal).toLong()
    val interest = floor(paymentRial * (count - principal)).toLong()
    return "یعنی وامی حدود ${faCompact(tomanOf(loan))} $moneyUnit، با ${faCompact(tomanOf(interest))} $moneyUnit سود."
}

/**
 * Soonest payment first: a plan behind has its next due in the past, so it leads without a rule of
 * its own, and a plan paid off has none and goes last. Ties keep the order they were made in.
 */
fun installmentsByDue(installments: List<InstallmentProgress>): List<InstallmentProgress> =
    installments.sortedBy { it.nextDue ?: Long.MAX_VALUE }

/** «۲۱ از ۲۴ قسط مونده، تا ۷ شهریور ۱۴۰۷» — what is left and when it ends. Null once paid off, and for a bill. */
fun installmentLeftFa(progress: InstallmentProgress): String? {
    val count = progress.count ?: return null
    if (progress.done) return null
    val left = count - progress.paidCount
    return "${faNumber(left.toDouble())} از ${faNumber(count.toDouble())} قسط مونده، " +
        "تا ${faDate(progress.plan.endsOn ?: progress.plan.startsOn)}"
}

/**
 * The section's installments in one place: what leaves each month, what is left, and this month's.
 * Bills have a line of their own, [billsLeftThisMonth].
 */
data class InstallmentSummary(
    /**
     * One payment of every plan still running, at today's rate. A plan with no rate is left out
     * ([installmentsUnpriced] names it); null when none of them has one.
     */
    val monthlyRial: Long?,
    /** What the running plans have left between them, on the same terms. */
    val leftRial: Long?,
    /** The last payment of the last plan to finish. */
    val lastDue: Long,
    /** Plans with a payment that falls due this Jalali month, paid off or not. */
    val dueThisMonth: Int,
    /** How many of those that month's payment is covered on. */
    val paidThisMonth: Int,
)

/**
 * Null under two running plans: with one, every figure here is already on its card. Bills are left
 * out: none of them has a «left» or a last date to add in.
 */
fun installmentSummary(installments: List<InstallmentProgress>, today: Long): InstallmentSummary? {
    val plans = installments.filter { !it.plan.isBill }
    val running = plans.filter { !it.done }
    if (running.size < 2) return null
    var due = 0
    var paid = 0
    for (p in plans) {
        val count = p.count ?: continue
        val index = installmentIndexIn(p.plan, today)?.takeIf { it < count } ?: continue
        due++
        if (p.paidCount > index) paid++
    }
    val priced = running.filter { it.paymentRial != null }
    return InstallmentSummary(
        monthlyRial = priced.takeIf { it.isNotEmpty() }?.sumOf { it.paymentRial ?: 0L },
        leftRial = priced.takeIf { it.isNotEmpty() }?.sumOf { installmentLeftRial(it) ?: 0L },
        lastDue = running.maxOf { it.plan.endsOn ?: it.plan.startsOn },
        dueThisMonth = due,
        paidThisMonth = paid,
    )
}

/**
 * What her bills still want this month, between them: each one's payment for this month less what
 * her links already cover of it. Null under two bills — one bill's card already says it — and when
 * nothing is left. Months gone by unpaid are not in it; the card of a bill behind says those — nor is
 * a yearly bill in the eleven months it does not fall due. A bill
 * in another unit counts at today's rate, and one with no rate not at all ([installmentsUnpriced]).
 */
fun billsLeftThisMonth(installments: List<InstallmentProgress>, today: Long): Long? {
    val bills = installments.filter { it.plan.isBill }
    if (bills.size < 2) return null
    val left = bills.sumOf { p ->
        val index = installmentIndexIn(p.plan, today)
        when {
            index == null -> 0L
            p.plan.inUnit -> if (p.paidCount > index) 0L else p.paymentRial ?: 0L
            else -> (p.plan.targetRial * (index + 1) - p.paidRial).coerceIn(0L, p.plan.targetRial)
        }
    }
    return left.takeIf { it > 0L }
}

/** «این ماه هنوز ۱۲ میلیون تومان از خرج‌های ثابت مونده.» — [billsLeftThisMonth], said. */
fun billsLeftFa(rial: Long): String = "این ماه هنوز ${faCompact(tomanOf(rial))} $moneyUnit از خرج‌های ثابت مونده."

/**
 * The card's one line, and whether it is said out loud. Behind is said as a figure and a fact —
 * what fell due and is not paid — never as a verdict, and only once a due day has actually passed:
 * on the day itself she can still pay it, and the card says so rather than turning red at breakfast.
 *
 * A bill says this month's instead of the next payment's number: paid or not, and the date that
 * matters next. There is no «قسط سوم» of a rent. One that is not monthly has no «this month» most
 * months, so it says only its next date.
 */
fun installmentNoteFa(progress: InstallmentProgress, today: Long): Pair<String, Boolean>? {
    if (progress.plan.isBill) {
        val index = installmentIndexIn(progress.plan, today)
        val next = progress.nextDue ?: progress.plan.startsOn
        if (progress.plan.cycle != BillCycle.MONTH) return when {
            progress.behind ->
                "${installmentAmountFa(progress.plan, progress.overdueCount, progress.overdueRial)} از سررسیدهای گذشته " +
                    "هنوز پرداخت نشده." to true
            next == today -> "سررسیدش امروزه." to false
            progress.paidCount == 0 -> "اولین سررسید: ${faDate(next)}" to false
            else -> "سررسید بعدی: ${faDate(next)}" to false
        }
        return when {
            progress.behind ->
                "${installmentAmountFa(progress.plan, progress.overdueCount, progress.overdueRial)} از ماه‌هایی که سررسیدشون گذشته، " +
                    "هنوز پرداخت نشده." to true
            index == null -> "اولین سررسید: ${faDate(progress.plan.startsOn)}" to false
            progress.paidCount > index -> "این ماه پرداخت شده، بعدی ${faDate(next)}." to false
            next == today -> "سررسید این ماه امروزه." to false
            else -> "این ماه هنوز پرداخت نشده، سررسید ${faDate(next)}." to false
        }
    }
    return when {
        progress.done -> "همه‌ی قسط‌ها پرداخت شد." to true
        progress.behind ->
            "${installmentAmountFa(progress.plan, progress.overdueCount, progress.overdueRial)} از قسط‌هایی که سررسیدشون گذشته، " +
                "هنوز پرداخت نشده." to true
        progress.nextDue == today -> "سررسید قسط ${faOrdinal(progress.paidCount + 1)} امروزه." to false
        progress.nextDue != null -> "قسط ${faOrdinal(progress.paidCount + 1)}: ${faDate(progress.nextDue)}" to false
        else -> null
    }
}

// ─────────────────────────── paid by hand ───────────────────────────

/** The payments sheet's way to a payment no message reported. */
const val INSTALLMENT_PAY_BY_HAND_FA = "نقدی یا از جای دیگه دادم"

/** Over it, when the ledger holds no row at all that could be a payment of this plan. */
const val INSTALLMENT_NO_CANDIDATES_FA = "تراکنشی پیدا نشد که بخوره. اگه نقدی یا از جای دیگه دادی، همین‌جا ثبتش کن."

/**
 * What [INSTALLMENT_PAY_BY_HAND_FA] opens the manual sheet with. The row it saves is an ordinary
 * ledger row — spending in دخل و خرج once — and the same write links it to the plan, a payment of it
 * once: the round trip through دفتر without the trip.
 */
data class ManualPrefill(
    /** One payment at today's rate; null leaves the amount to her, and [hint] says why. */
    val rial: Long?,
    val categoryId: String?,
    val note: String,
    /** Under the title: what saving does besides adding a row. */
    val lede: String,
    /** Under the amount, on a plan in another unit: the rate the figure is at, or that there is none. */
    val hint: String?,
)

/**
 * [progress]'s next payment as a manual row: [InstallmentProgress.paymentRial] (the one door's
 * price), قسط و وام, the plan's name as the note. A bill is not a loan, so it takes the category its
 * newest linked payment was filed under, or none for her to pick.
 */
fun installmentPayPrefill(progress: InstallmentProgress): ManualPrefill {
    val plan = progress.plan
    val type = resolveType(plan.unitId, emptyMap<String, AssetType>())
    return ManualPrefill(
        rial = progress.paymentRial,
        categoryId = if (plan.isBill) progress.payments.firstOrNull()?.categoryId else CAT_INSTALMENT,
        note = plan.nameFa,
        lede = "با ثبتش، پرداخت «${plan.nameFa}» حساب می‌شه.",
        hint = when {
            !plan.inUnit -> null
            progress.paymentRial == null -> "نرخ ${type.fa} رو نداریم، برای همین مبلغ خالیه؛ هرچی دادی رو بنویس."
            else -> "${installmentUnitsFa(plan, 1)} با نرخ امروز؛ اگه با نرخ دیگه‌ای دادی، عوضش کن."
        },
    )
}

// ─────────────────────────── on home ───────────────────────────

/**
 * The plan worth home's one attention card, and which payment (from 0) it is about: one already
 * behind, the longest behind first; or else the soonest payment within [daysBefore] of today — the
 * reminder's own window, and never less than the day itself, so a phone with reminders off still
 * hears about it on the day.
 */
fun pressingInstallment(
    installments: List<InstallmentProgress>,
    today: Long,
    daysBefore: Int,
): Pair<InstallmentProgress, Int>? {
    installments.filter { it.behind }.minByOrNull { it.nextDue ?: Long.MAX_VALUE }
        ?.let { return it to it.paidCount }
    val window = daysBefore.coerceAtLeast(0)
    return installments
        .mapNotNull { p ->
            installmentUpcomingIndex(p, today)
                ?.takeIf { installmentDueOn(p.plan, it) - today <= window }
                ?.let { p to it }
        }
        .minByOrNull { (p, i) -> installmentDueOn(p.plan, i) }
}

/** «سررسید قسط «گوشی» فرداست.» — the reminder's words, on home, with the linked payments as evidence. */
fun installmentInsight(progress: InstallmentProgress, index: Int, today: Long): Insight {
    val due = installmentDueOn(progress.plan, index)
    val monthly = installmentMonthlyFa(progress)
    val count = progress.count
    return Insight(
        // A bill is named on its own, «سررسید «اجاره» فرداست.», and never as a قسط.
        text = if (count == null) "سررسید «${progress.plan.nameFa}» ${installmentWhenFa(due - today)}."
        else "سررسید قسط «${progress.plan.nameFa}» ${installmentWhenFa(due - today)}.",
        why = if (count == null) "خرج ثابتی که خودت ساختی: $monthly، ${faDate(due)}."
        else "قسطی که خودت ساختی: $monthly، قسط ${faOrdinal(index + 1)} از ${faNumber(count.toDouble())}، ${faDate(due)}.",
        refs = progress.payments.map { it.txn.ref },
        tone = Insight.Tone.ATTENTION,
    )
}

// ─────────────────────────── the reminder ───────────────────────────

/**
 * How many days before a due date the reminder comes — what تنظیمات offers, `-1` for never.
 *
 * On by default, a day ahead: the plan is one she made, as a budget is, and a budget speaks without
 * being asked to as well.
 */
val INSTALLMENT_REMINDER_DAYS = listOf(-1, 0, 1, 3)
const val INSTALLMENT_REMINDER_DEFAULT = 1

/**
 * The Tehran hours a reminder may be posted in. The watch sweeps every six hours round the clock,
 * and a reminder is the one note that is not answering something that just happened — ungated, it
 * would ring at whatever hour past midnight the day's first sweep landed. Thirteen hours is two
 * sweeps wide, so a day whose first chance is lost to Doze still has another.
 */
private val REMIND_HOURS = 9..21

/** Whether [now] falls inside [REMIND_HOURS] in Tehran — shared with the cheque reminder. */
internal fun remindAwake(now: Long): Boolean = (now + TEHRAN_OFFSET_MS).mod(DAY_MS) / 3_600_000L in REMIND_HOURS

/**
 * The next payment she has not covered that falls due today or later.
 *
 * Not [InstallmentProgress.nextDue], which stops at the first unpaid payment: a plan she pays but
 * never links would be reminded once, of a date already gone, and then never again. A reminder
 * follows the calendar, and only a payment linked ahead holds it back.
 */
fun installmentUpcoming(progress: InstallmentProgress, today: Long): Long? =
    installmentUpcomingIndex(progress, today)?.let { installmentDueOn(progress.plan, it) }

/** Which payment (from 0) [installmentUpcoming] is: a bill always has one, a plan until its last. */
internal fun installmentUpcomingIndex(progress: InstallmentProgress, today: Long): Int? {
    val last = progress.count ?: Int.MAX_VALUE
    var i = progress.paidCount
    // Ends for a bill too: the due days only move forward, a cycle a step.
    while (i < last && installmentDueOn(progress.plan, i) < today) i++
    return i.takeIf { it < last }
}

/**
 * Which plans are worth a reminder now, and what to remember having said: plan id → the due day it
 * was last reminded of.
 *
 * The mark is the date, so next month's payment is a new date and a new reminder with nothing to
 * reset, and a deleted plan simply stops producing one — [BudgetMark]'s arrangement.
 */
data class InstallmentNews(val due: List<Pair<InstallmentProgress, Long>>, val marks: Map<String, Long>)

fun installmentNews(
    installments: List<InstallmentProgress>,
    daysBefore: Int,
    said: Map<String, Long>,
    now: Long,
): InstallmentNews {
    val today = tehranDay(now)
    val awake = remindAwake(now)
    val due = mutableListOf<Pair<InstallmentProgress, Long>>()
    val marks = HashMap<String, Long>()
    for (progress in installments) {
        val id = progress.plan.id
        val next = installmentUpcoming(progress, today)
        if (next != null && daysBefore >= 0 && awake && next - today <= daysBefore && said[id] != next) {
            due += progress to next
            marks[id] = next
        } else {
            said[id]?.let { marks[id] = it }
        }
    }
    return InstallmentNews(due, marks)
}

/** When a due day is, from today: «گذشته», «امروزه», «فرداست», «۳ روز دیگه‌ست». */
internal fun installmentWhenFa(days: Long): String = when {
    days < 0L -> "گذشته"
    days == 0L -> "امروزه"
    days == 1L -> "فرداست"
    days == 2L -> "پس‌فرداست"
    else -> "${faNumber(days.toDouble())} روز دیگه‌ست"
}

/** «گوشی: سررسید قسط فرداست» — the card's own «سررسید قسط اول امروزه», said ahead. A bill: «اجاره: سررسیدش فرداست». */
fun installmentReminderTitle(plan: Goal, due: Long, today: Long): String =
    "${plan.nameFa}: ${if (plan.isBill) "سررسیدش" else "سررسید قسط"} ${installmentWhenFa(due - today)}"

/** How much, and on which date — what she needs in the banking app. A plan in dollars says both. */
fun installmentReminderBody(progress: InstallmentProgress, due: Long): String =
    "${installmentAmountFa(progress.plan, 1, progress.paymentRial)} • ${faDate(due)}"

/** The setting's answer, on the تنظیمات row and in its sheet. */
fun installmentReminderFa(days: Int): String = when {
    days < 0 -> "خاموش"
    days == 0 -> "همون روز"
    else -> "${faNumber(days.toDouble())} روز قبل"
}
