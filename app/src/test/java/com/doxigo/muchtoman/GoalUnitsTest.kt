package com.doxigo.muchtoman

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Savings goals and caps in another unit — `Goals.kt`'s «In another unit» and `Budget.kt`'s file
 * comment. The PWA's twin is `pwa/test/goalUnits.test.ts`, with the same figures.
 */
class GoalUnitsTest {

    private var n = 0
    private val first = jalaliDay(1405, 5, 1)
    private val today = first + 20
    private val rates = mapOf("usd" to 100_000.0)

    private fun entry(day: Long, signed: Long, categoryId: String = "cat_dining"): LedgerEntry {
        n++
        val ref = "s:%04d:0".format(n)
        return LedgerEntry(
            txn = Txn(
                ref = ref, srcHash = ref, seq = 0, at = tehranDayStart(day), day = day,
                bank = "SAMAN", accountId = "SAMAN",
                direction = if (signed > 0) "in" else "out",
                amountRial = kotlin.math.abs(signed), signedRial = signed,
                balanceRial = null, feeRial = null, mask = "", instrument = "unknown",
                merchant = "جایی", merchantNorm = "جایی", refNo = "", printedAt = "",
                channel = "unknown", unitPrinted = "none", inferred = false,
                parserVer = PARSER_VERSION,
            ),
            categoryId = categoryId, categoryFa = "رستوران و کافه", confidence = 95,
            needsReview = false, duplicate = false, transfer = false,
        )
    }

    private fun goal(dollars: Double, endsOn: Long? = null, souvenir: Long = 400_000_000) = Goal(
        id = "g1", nameFa = "سفر", targetRial = souvenir, kind = GoalKind.SAVE, period = GoalPeriod.ONCE,
        startsOn = first, endsOn = endsOn, createdAt = 0, updatedAt = 0, unitId = "usd", unitAmount = dollars,
    )

    private fun cap(dollars: Double) = Goal(
        id = "c1", nameFa = "رستوران و کافه", targetRial = 450_000_000, kind = GoalKind.CAP, categoryId = "cat_dining",
        period = GoalPeriod.MONTH, startsOn = first, createdAt = 0, updatedAt = 0, unitId = "usd", unitAmount = dollars,
    )

    // Ten million Toman kept on a day the dollar was 50,000 is 200 dollars; two million spent on a
    // day it was 100,000 is 20. 180 dollars put aside, whatever the dollar does after.
    private val saved = listOf(entry(first, 100_000_000), entry(first + 10, -20_000_000))
    private val days = mapOf(first to 50_000.0, first + 10 to 100_000.0)

    // ─────────────────────────── the one door ───────────────────────────

    @Test
    fun `a row in a unit is priced at today's rate, and with no rate has no figure at all`() {
        assertEquals(500_000_000L, targetRialToday(cap(500.0), rates))
        assertNull(targetRialToday(cap(500.0), emptyMap()))
        // An old row, and every Toman one, is its own figure.
        val toman = cap(0.0).copy(unitId = "", targetRial = 50_000_000)
        assertEquals(50_000_000L, targetRialToday(toman, emptyMap()))
        // A plan's payment is the same door.
        assertEquals(targetRialToday(cap(20.0), rates), installmentPaymentRial(cap(20.0), rates))
    }

    @Test
    fun `re-saving a goal in the same unit and amount keeps its stored figure`() {
        val g = goal(1000.0)
        assertEquals(400_000_000L, keptTargetRial(g, 1_000_000_000, "usd", 1000.0))
        assertEquals(1_100_000_000L, keptTargetRial(g, 1_100_000_000, "usd", 1100.0))
        assertEquals(30_000_000L, keptTargetRial(g, 30_000_000, "", 0.0))
    }

    // ─────────────────────────── a goal in a unit ───────────────────────────

    @Test
    fun `a goal in dollars counts each day at that day's rate`() {
        val p = goalProgress(goal(1000.0), saved, today, rates = rates, dayRates = days)
        val u = p.units!!
        assertEquals(180.0, u.current!!, 1e-9)
        assertEquals(820.0, u.remaining!!, 1e-9)
        assertFalse(u.atToday)
        assertEquals(0.18f, p.share, 0.0001f)
        // Its Toman is at today's rate: what is left is the part a rise makes dearer.
        assertEquals(820_000_000L, p.remainingRial)
        assertEquals(1_000_000_000L, p.targetRial)
        assertEquals("۱۸۰ از ۱٬۰۰۰ دلار آمریکا", goalFigureFa(p))
    }

    @Test
    fun `a rise in the dollar takes nothing back from what she put aside`() {
        val dearer = goalProgress(goal(1000.0), saved, today, rates = mapOf("usd" to 200_000.0), dayRates = days)
        assertEquals(180.0, dearer.units!!.current!!, 1e-9)
        // Only what is left costs more.
        assertEquals(1_640_000_000L, dearer.remainingRial)
    }

    @Test
    fun `a day with no rate near it is counted at today's, and the card says so`() {
        // The 10th's rate is three days off — close enough; the first has none within a week.
        val p = goalProgress(goal(1000.0), saved, today, rates = rates, dayRates = mapOf(first + 13 to 80_000.0))
        val u = p.units!!
        // 100 at today's 100,000, less 25 at the 13th's 80,000.
        assertEquals(75.0, u.current!!, 1e-9)
        assertTrue(u.atToday)
        assertEquals("نرخ بعضی روزها رو نداشتیم؛ پس‌انداز اون روزها با نرخ امروز حساب شده.", GOAL_AT_TODAY_FA)
        // With no day rates at all, every day is today's — the fallback, said the same way.
        val flat = goalProgress(goal(1000.0), saved, today, rates = rates)
        assertEquals(80.0, flat.units!!.current!!, 1e-9)
        assertTrue(flat.units!!.atToday)
    }

    @Test
    fun `with no rate for a day and none today, progress is unknown — never zero`() {
        val p = goalProgress(goal(1000.0), saved, today)
        assertNull(p.units!!.current)
        assertNull(p.currentRial)
        assertNull(p.remainingRial)
        assertFalse(p.done)
        assertFalse(p.underWater)
        assertEquals("۱٬۰۰۰ دلار آمریکا", goalFigureFa(p))
        assertEquals("نرخ دلار آمریکا رو نداریم، برای همین معلوم نیست چقدر جمع شده." to false, goalNoteFa(p))
        // Day rates alone still count it; only today's Toman beside it is missing.
        val days = goalProgress(goal(1000.0), saved, today, dayRates = days)
        assertEquals(180.0, days.units!!.current!!, 1e-9)
        assertNull(days.remainingRial)
    }

    @Test
    fun `the monthly rate is said in the unit, rounded up, with today's Toman beside it`() {
        // 820 left over two months: 410 a month, at today's rate 41 million Toman.
        val p = goalProgress(goal(1000.0, endsOn = today + 59), saved, today, rates = rates, dayRates = days)
        assertEquals(410.0, p.units!!.perMonth!!, 1e-9)
        assertEquals(410_000_000L, p.perMonthRial)
        assertEquals("برای رسیدن به هدف، ماهی ۴۱۰ دلار آمریکا، حدود ۴۱ میلیون تومان لازمه." to false, goalNoteFa(p))
        // A cent it cannot finish on is a cent short: 1000/3 a month rounds up, never down.
        val thirds = goalProgress(goal(1180.0, endsOn = today + 89), saved, today, rates = rates, dayRates = days)
        assertEquals(333.34, thirds.units!!.perMonth!!, 1e-9)
    }

    @Test
    fun `a goal in dollars is met in dollars`() {
        val p = goalProgress(goal(150.0), saved, today, rates = rates, dayRates = days)
        assertTrue(p.done)
        assertEquals(1f, p.share, 0.0001f)
        assertEquals("به هدفت رسیدی." to true, goalNoteFa(p))
    }

    @Test
    fun `an old row, with no unit, reads as Toman exactly as before`() {
        val toman = goal(0.0).copy(unitId = "", targetRial = 60_000_000)
        val p = goalProgress(toman, saved, today, rates = rates, dayRates = days)
        assertNull(p.units)
        assertEquals(80_000_000L, p.currentRial)
        assertEquals(60_000_000L, p.targetRial)
        assertEquals("۸ میلیون از ۶ میلیون", goalFigureFa(p))
    }

    // ─────────────────────────── a cap in a unit ───────────────────────────

    @Test
    fun `a cap in dollars is priced today and warned against the re-priced roof`() {
        val spent = listOf(entry(first + 2, -410_000_000))
        // 500 dollars at 100,000 is a 50 million roof; 41 million gone is 82%.
        val near = budgetProgress(cap(500.0), spent, today, rates = rates)
        assertEquals(500_000_000L, near.capRial)
        assertEquals(82, near.percent)
        assertEquals(BudgetLevel.NEAR, near.level)
        assertEquals("سقف: ۵۰۰ دلار آمریکا، حدود ۵۰ میلیون تومان", budgetUnitFa(near))
        assertEquals("۴۱ میلیون از ۵۰ میلیون", budgetFigureFa(near))
        val said = budgetNews(listOf(near), emptyList())
        assertEquals(listOf(near), said.alerts)
        // The dollar falls to 85,000: the same spending is now 96% of a 42.5 million roof, and the
        // next warning is said — once.
        val close = budgetProgress(cap(500.0), spent, today, rates = mapOf("usd" to 85_000.0))
        assertEquals(BudgetLevel.CLOSE, close.level)
        val again = budgetNews(listOf(close), said.marks)
        assertEquals(listOf(close), again.alerts)
        assertTrue(budgetNews(listOf(close), again.marks).alerts.isEmpty())
    }

    @Test
    fun `a cap in dollars with no rate judges nothing and says why`() {
        val spent = listOf(entry(first + 2, -410_000_000))
        val p = budgetProgress(cap(500.0), spent, today)
        assertNull(p.capRial)
        assertEquals(BudgetLevel.OK, p.level)
        assertFalse(p.over)
        assertNull(p.perDayRial)
        assertEquals("", budgetNoteFa(p))
        assertEquals("۴۱ میلیون تومان خرج شده", budgetFigureFa(p))
        assertEquals("سقف: ۵۰۰ دلار آمریکا (نرخش رو نداریم)", budgetUnitFa(p))
        assertTrue(budgetNews(listOf(p), emptyList()).alerts.isEmpty())
        assertNull(pressingBudget(listOf(p)))
    }

    @Test
    fun `the sheet names a cap in its own unit`() {
        assertEquals("۵۰۰ دلار آمریکا", budgetCapFa(cap(500.0)))
        assertEquals("۴۵ میلیون تومان", budgetCapFa(cap(0.0).copy(unitId = "")))
    }

    // ─────────────────────────── the rates kept by day ───────────────────────────

    @Test
    fun `a day's rate is its own, else the nearest within a week, the earlier on a tie`() {
        val series = mapOf(10L to 1.0, 14L to 2.0, 30L to 3.0)
        assertEquals(1.0, rateOn(series, 10)!!, 0.0)
        assertEquals(1.0, rateOn(series, 12)!!, 0.0)
        assertEquals(2.0, rateOn(series, 13)!!, 0.0)
        assertEquals(2.0, rateOn(series, 21)!!, 0.0)
        assertNull(rateOn(series, 22))
    }

    @Test
    fun `the units a goal can be in are recorded every day, held or not`() {
        val ids = recordedRateIds(emptyList(), emptyList(), setOf("gbp"))
        assertTrue(ids.containsAll(INSTALLMENT_UNIT_CHIPS))
        assertTrue("gbp" in ids)
    }

    // ─────────────────────────── the shared record ───────────────────────────

    private val shared = goal(5000.0).copy(
        shared = true, ownerMemberId = "a".repeat(32), editedByMemberId = "a".repeat(32), createdAt = 1, updatedAt = 1,
    )

    @Test
    fun `a Toman goal's record is byte for byte what it always was`() {
        val toman = shared.copy(unitId = "", unitAmount = 0.0)
        assertFalse("unit" in goalPayload(toman))
    }

    @Test
    fun `a goal in dollars carries its unit and a Toman figure an older build can read`() {
        val payload = goalPayload(shared)
        assertEquals(ANDROID_UNIT_GOAL, payload)
        // What a build before units reads off it: every key it knows, the Toman figure among them.
        val old = Json.parseToJsonElement(payload).jsonObject
        assertEquals(400_000_000L, old.getValue("targetRial").jsonPrimitive.long)
        val back = syncedGoal(Json { ignoreUnknownKeys = true }.decodeFromString(payload), GoalKind.SAVE, 1, "a".repeat(32), "a".repeat(32))
        assertEquals("usd", back.unitId)
        assertEquals(5000.0, back.unitAmount, 0.0)
        // The fixed point: what this phone would send back is what it was sent.
        assertEquals(payload, goalPayload(back))
    }

    @Test
    fun `the PWA's record of the same goal reads the same here`() {
        val back = syncedGoal(
            Json { ignoreUnknownKeys = true }.decodeFromString(PWA_UNIT_GOAL), GoalKind.SAVE, 1, "a".repeat(32), "a".repeat(32),
        )
        assertEquals(shared.copy(updatedAt = 1), back)
    }

    @Test
    fun `an old-shape record reads as Toman`() {
        val old = PWA_UNIT_GOAL.replace(",\"unitId\":\"usd\",\"unitAmount\":5000", "")
        val back = syncedGoal(Json { ignoreUnknownKeys = true }.decodeFromString(old), GoalKind.SAVE, 1, "a".repeat(32), "a".repeat(32))
        assertFalse(back.inUnit)
        assertEquals(400_000_000L, targetRialToday(back, emptyMap()))
    }

    @Test
    fun `a unit no phone could price is refused at the door`() {
        assertTrue(syncedGoalUnitSane("", 0.0))
        assertTrue(syncedGoalUnitSane("usd", 20.0))
        assertFalse(syncedGoalUnitSane("usd", 0.0))
        assertFalse(syncedGoalUnitSane("usd", Double.NaN))
        assertFalse(syncedGoalUnitSane(" ", 1.0))
        assertFalse(syncedGoalUnitSane("x".repeat(41), 1.0))
    }

    companion object {
        /** What this app sends for [shared] — `pwa/test/goalUnits.test.ts` reads these exact bytes. */
        const val ANDROID_UNIT_GOAL = "{\"goalId\":\"g1\",\"nameFa\":\"سفر\",\"targetRial\":400000000,\"goalKind\":\"save\"," +
            "\"period\":\"once\",\"startsOn\":20657,\"createdAt\":1,\"ownerMemberId\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"," +
            "\"editedByMemberId\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"unitId\":\"usd\",\"unitAmount\":5000.0}"

        /** What the PWA sends for the same goal — its own test pins these bytes too. */
        const val PWA_UNIT_GOAL = "{\"kind\":\"goal\",\"goalId\":\"g1\",\"nameFa\":\"سفر\",\"targetRial\":400000000,\"goalKind\":\"save\"," +
            "\"categoryId\":\"\",\"period\":\"once\",\"startsOn\":20657,\"endsOn\":null,\"createdAt\":1," +
            "\"ownerMemberId\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"editedByMemberId\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"," +
            "\"unitId\":\"usd\",\"unitAmount\":5000}"
    }
}
