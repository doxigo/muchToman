package com.doxigo.muchtoman

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AnalysisTest {
    @Serializable
    private data class Row(
        val day: Long, val signed: Long, val merchant: String = "", val transfer: Boolean = false,
        val duplicate: Boolean = false, val owner: String = "",
    )

    @Serializable
    private data class Fixture(
        val today: Long, val income: List<ExpectedIncome>, val opening: Long, val installment: Long,
        val paid: Long, val cheque: Long, val balances: List<Long>, val wealth: Map<Long, Double>,
        val usd: Map<Long, Double>, val goods: List<BasketGood>, val powerPercent: Double, val entries: List<Row>,
    )

    private val f = Json.decodeFromString<Fixture>(javaClass.getResource("/analysis.json")!!.readText())
    private val today = f.today
    private val from = f.wealth.keys.min()
    private val settings = analysisSettings(Json.encodeToString(AnalysisSettings(income = f.income, goods = f.goods)), today)
    private val entries = f.entries.mapIndexed { i, row ->
        val ref = "s:$i:0"
        LedgerEntry(
            txn = Txn(
                ref = ref, srcHash = ref, seq = 0, at = tehranDayStart(row.day), day = row.day,
                bank = "SAMAN", accountId = "SAMAN", direction = if (row.signed > 0) "in" else "out",
                amountRial = kotlin.math.abs(row.signed), signedRial = row.signed,
                balanceRial = null, feeRial = null, mask = "", instrument = "unknown",
                merchant = row.merchant, merchantNorm = row.merchant, refNo = "", printedAt = "",
                channel = "unknown", unitPrinted = "none", inferred = false, parserVer = PARSER_VERSION,
                ownerMemberId = row.owner,
            ),
            categoryId = "cat_x", categoryFa = "خرید", confidence = 95, needsReview = false,
            duplicate = row.duplicate, transfer = row.transfer,
        )
    }

    @Test fun dailyForecastRetiresYesterdayAndCountsPartialPaymentOnce() {
        assertEquals(jalaliDay(1405, 6, 31), today)
        assertEquals(1, settings.income.size)
        val plan = Goal(id = "x", nameFa = "گوشی", targetRial = f.installment, kind = GoalKind.INSTALLMENT,
            period = GoalPeriod.MONTH, startsOn = today, endsOn = jalaliMonthsAfter(today, 1), createdAt = 0, updatedAt = 0)
        val links = mapOf("paid" to InstallmentLink("x", f.paid))
        val cheque = newCheque("c", "چک", f.cheque, today + 1, "MELLAT", 0)!!
        fun days(day: Long) = cashForecast(day, f.opening, forecastEvents(day,
            listOf(installmentProgress(plan, links, emptyList(), day)), listOf(cheque), settings.income))
        val due = days(today)
        assertEquals(30, due.size)
        assertEquals(f.balances, due.take(3).map { it.balance })
        assertEquals(70L, due.last().balance)
        val late = days(today + 2)
        assertEquals(70L, late.first().balance)
        assertEquals(-30L, late.last().balance)
    }

    @Test fun unknownPaymentsAndMissingCashAreNeverTreatedAsZero() {
        val events = listOf(CashEvent("طلا", today + 1, null), CashEvent("حقوق", today + 2, 80))
        assertTrue(cashForecast(today, 100, events).drop(1).all { it.balance == null })
        assertNull(availableCash(listOf(Holding(BANK_ID, 0.0), Holding(TOMAN_ID, 50.0, excluded = true)), false))
        assertEquals(150L, availableCash(listOf(Holding(BANK_ID, 10.0), Holding(TOMAN_ID, 5.0)), true))
        assertNull(simulatedGap(null, 100, 50))
        assertEquals(70L, simulatedGap(80, 100, 50))
    }

    @Test fun changeSeparatesMarketAndOwnLedgerWithAnExplicitResidual() {
        val list = listOf(Holding("usd", 2.0))
        val rates = mapOf("usd" to f.usd.getValue(today))
        fun explain(prices: Map<Long, Double>, rows: List<LedgerEntry>) = explainPortfolio(from, today,
            f.wealth.getValue(from), computeTotals(list, rates), list, rates, mapOf("usd" to prices), rows)
        val result = explain(f.usd, entries)
        assertEquals(PortfolioChange(500, 500, 50, 100), result)
        assertEquals(50L, result.difference)
        assertNull(explain(emptyMap(), entries).market)
        assertNull(explain(f.usd, emptyList()).difference)
    }

    @Test fun spendingUsesOnlyHerRowsAndRespectsExclusions() {
        val signals = spendingSignals(entries, today, emptySet())
        assertEquals(SpendingJump("خرید", 100, 160), signals.jumps.single())
        val repeated = signals.repeats.single()
        assertTrue(repeated.steady && !repeated.weekly && repeated.name == "اینترنت")
        assertEquals(SpendingSignals(emptyList(), emptyList()), spendingSignals(entries, today, setOf("cat_x")))
    }

    @Test fun equalShareBasketOmitsTheDayWithMissingQuote() {
        val trend = purchasingPower(f.wealth, mapOf("usd" to f.usd), settings.units, settings.goods)
        assertEquals(listOf(from, today), trend.map { it.first })
        assertEquals(f.powerPercent, trend.last().second, 1e-8)
        val updated = settings.withPrice("نان", from, 10, today + 1, 25).goods.single()
        assertEquals(20L, updated.price(today))
        assertEquals(25L, updated.price(today + 2))
    }
}
