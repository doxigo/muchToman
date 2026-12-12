package com.doxigo.muchtoman

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlin.math.abs

@Serializable
internal data class ExpectedIncome(val name: String, val day: Long, val rial: Long)

@Serializable
internal data class BasketGood(val name: String, val prices: Map<Long, Long>)

internal val basketChoices = linkedMapOf("usd" to "دلار", "eur" to "یورو", "gold18" to "طلای ۱۸ عیار")

@Serializable
internal data class AnalysisSettings(
    val income: List<ExpectedIncome> = emptyList(),
    val units: List<String> = listOf("usd"),
    val goods: List<BasketGood> = emptyList(),
) {
    fun withPrice(name: String, from: Long, then: Long, today: Long, now: Long): AnalysisSettings {
        val prior = goods.find { it.name == name }?.prices.orEmpty().filterKeys { it in from..today }
        return copy(goods = goods.filterNot { it.name == name } + BasketGood(name, prior + (from to then) + (today to now)))
    }
}

internal fun analysisSettings(raw: String, today: Long): AnalysisSettings {
    val parsed = runCatching { Json.decodeFromString<AnalysisSettings>(raw) }.getOrNull() ?: return AnalysisSettings()
    return AnalysisSettings(
        income = parsed.income.filter { it.day in today..today + 29 && it.rial in 1..MAX_PLAUSIBLE_RIAL && it.name.isNotBlank() },
        units = parsed.units.filter { it in basketChoices }.distinct(),
        goods = parsed.goods.mapNotNull { item ->
            val prices = item.prices.filter { (day, rate) -> day in 1..today && rate in 1..MAX_PLAUSIBLE_RIAL }
            if (item.name.isBlank() || prices.isEmpty()) null else item.copy(prices = prices)
        },
    )
}

internal data class CashEvent(val name: String, val day: Long, val rial: Long?)
internal data class CashDay(val day: Long, val events: List<CashEvent>, val balance: Long?)

internal fun forecastEvents(
    today: Long, installments: List<InstallmentProgress>, cheques: List<Goal>, income: List<ExpectedIncome>,
): List<CashEvent> = buildList {
    val last = today + 29
    for (p in installments) {
        if (p.done) continue
        if (p.overdueCount > 0) add(CashEvent("عقب‌افتاده، ${p.plan.nameFa}", today, p.overdueRial?.let { -it }))
        val first = p.paidCount + p.overdueCount
        val end = minOf(installmentIndexIn(p.plan, last) + 1, p.count ?: Int.MAX_VALUE)
        for (i in first until end) {
            val due = installmentDueOn(p.plan, i)
            if (due !in today..last) continue
            // A partial payment reduces only the first unpaid fixed-amount installment.
            val partial = if (!p.plan.inUnit && i == p.paidCount && p.plan.targetRial > 0) p.paidRial % p.plan.targetRial else 0
            add(CashEvent(p.plan.nameFa, due, p.paymentRial?.let { partial - it }))
        }
    }
    for (c in cheques) if (c.endsOn == null && !c.deleted && c.startsOn <= last) {
        val title = chequeTitleFa(c)
        add(CashEvent(if (c.startsOn < today) "عقب‌افتاده، $title" else title, maxOf(today, c.startsOn), -c.targetRial))
    }
    for (i in income) if (i.day in today..last) add(CashEvent(i.name, i.day, i.rial))
}

internal fun cashForecast(today: Long, opening: Long?, events: List<CashEvent>): List<CashDay> {
    val byDay = events.groupBy { it.day }
    var balance = opening
    return List(30) { i ->
        val day = today + i
        val changes = byDay[day].orEmpty()
        for (change in changes) balance = change.rial?.let { balance?.plus(it) }
        CashDay(day, changes, balance)
    }
}

internal fun availableCash(list: List<Holding>, hasBank: Boolean): Long? {
    val cash = list.filter { !it.excluded && (it.typeId == TOMAN_ID || it.typeId == BANK_ID && hasBank) }
    return cash.takeIf { it.isNotEmpty() }?.sumOf { csvRial(it.amount) }
}

internal fun simulatedGap(current: Long?, target: Long?, cost: Long): Long? =
    if (current == null || target == null) null else (target - (current - cost).coerceAtLeast(0)).coerceAtLeast(0)

internal data class PortfolioChange(
    val change: Long?, val market: Long?, val deposits: Long?, val withdrawals: Long?,
) {
    val difference: Long? get() =
        if (change == null || market == null || deposits == null || withdrawals == null) null
        else change - market - deposits + withdrawals
}

internal fun explainPortfolio(
    from: Long, today: Long, before: Double, current: Totals, list: List<Holding>, rates: Map<String, Double>,
    past: Map<String, Map<Long, Double>>, entries: List<LedgerEntry>,
): PortfolioChange {
    val change = if (current.missing.isEmpty()) csvRial(current.toman) - csvRial(before) else null
    // Reprice today's quantities, never assume that the household held them on the first day.
    val prior = computeTotals(list, past.mapNotNull { (id, series) -> series[from]?.let { id to it } }.toMap() + TOMAN_BY_DEFINITION)
    val market = if (change == null || prior.missing.isNotEmpty() || list.any { !it.excluded && it.typeId !in rates }) null
        else csvRial(current.toman) - csvRial(prior.toman)
    val moves = spendableRows(entries).filter { it.txn.ownerMemberId.isBlank() && it.txn.at / DAY_MS in (from + 1)..today }
        .mapNotNull { it.txn.signedRial }.takeIf { it.isNotEmpty() }
    return PortfolioChange(change, market, moves?.sumOf { maxOf(0L, it) }, moves?.sumOf { maxOf(0L, -it) })
}

internal fun BasketGood.price(day: Long): Long? = prices.filterKeys { it <= day }.maxByOrNull { it.key }?.value

/** Each component starts with the same share. A missing market quote omits the day, never a component. */
internal fun purchasingPower(
    wealth: Map<Long, Double>, rates: Map<String, Map<Long, Double>>, units: List<String>, goods: List<BasketGood>,
): List<Pair<Long, Double>> {
    val first = wealth.keys.minOrNull() ?: return emptyList()
    val base = wealth.getValue(first)
    if (base <= 0 || units.isEmpty() && goods.isEmpty()) return emptyList()
    return wealth.toSortedMap().mapNotNull { (day, value) ->
        var sum = 0.0
        for (unit in units) {
            val prices = rates[unit] ?: return@mapNotNull null
            val start = prices[first] ?: return@mapNotNull null
            val end = prices[day] ?: return@mapNotNull null
            if (start <= 0 || end <= 0) return@mapNotNull null
            sum += end / start
        }
        for (item in goods) {
            val start = item.price(first) ?: return@mapNotNull null
            val end = item.price(day) ?: return@mapNotNull null
            sum += end.toDouble() / start
        }
        val real = (value / base / (sum / (units.size + goods.size)) - 1) * 100
        if (real.isFinite()) day to real else null
    }
}

internal data class SpendingJump(val name: String, val before: Long, val now: Long)
internal data class RepeatedPayment(val name: String, val weekly: Boolean, val entries: List<LedgerEntry>, val steady: Boolean)
internal data class SpendingSignals(val jumps: List<SpendingJump>, val repeats: List<RepeatedPayment>)

internal fun spendingSignals(entries: List<LedgerEntry>, today: Long, excluded: Set<String>): SpendingSignals {
    val own = spendableRows(entries).filter {
        it.txn.ownerMemberId.isBlank() && it.txn.day in today - 99..today && (it.txn.signedRial ?: 0) < 0
    }
    val expenses = own.flatMap(::splitParts).filter { it.categoryId !in excluded && it.txn.day > today - 60 }
    val jumps = expenses.groupBy { it.categoryId }.values.mapNotNull { rows ->
        val (recent, earlier) = rows.partition { it.txn.day > today - 30 }
        val before = earlier.sumOf { it.txn.amountRial ?: 0L }
        val now = recent.sumOf { it.txn.amountRial ?: 0L }
        if (before > 0 && recent.size >= 2 && now >= 1.5 * before) SpendingJump(rows.first().categoryFa, before, now) else null
    }.sortedByDescending { it.now - it.before }
    val repeats = own.filter { it.txn.merchantNorm.isNotBlank() && splitParts(it).none { part -> part.categoryId in excluded } }
        .groupBy { it.txn.merchantNorm.lowercase() }.values.mapNotNull { rows ->
            if (rows.size < 3) return@mapNotNull null
            val last = rows.sortedByDescending { it.txn.at }.take(3)
            val gaps = last.zipWithNext { a, b -> a.txn.day - b.txn.day }
            val weekly = gaps.all { it in 6..8 }
            if (!weekly && !gaps.all { it in 26..35 }) return@mapNotNull null
            if (today - last.first().txn.day > (if (weekly) 9 else 36)) return@mapNotNull null
            val amounts = last.map { abs(it.txn.signedRial!!) }
            RepeatedPayment(last.first().txn.merchant, weekly, last, amounts.max() <= amounts.min() * 1.2)
        }.sortedByDescending { it.entries.first().txn.at }
    return SpendingSignals(jumps, repeats)
}
