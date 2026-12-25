package com.doxigo.muchtoman

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** تقویم سررسیدها: what each month holds, where each due stands, and which months there are. */
class DuesCalendarTest {

    /** The 31st of شهریور: the next two payments clamp to مهر's and آبان's 30th. */
    private val first = jalaliDay(1405, 6, 31)
    private val shahrivar = ReportMonth(1405, 6)
    private val mehr = ReportMonth(1405, 7)
    private val aban = ReportMonth(1405, 8)
    private val azar = ReportMonth(1405, 9)

    private fun plan(id: String = "phone", count: Int? = 3, unit: String = "") = Goal(
        id = id, nameFa = if (unit.isEmpty()) "گوشی" else "چت‌جی‌پی‌تی", targetRial = 10_000_000,
        kind = GoalKind.INSTALLMENT, period = GoalPeriod.MONTH, startsOn = first,
        endsOn = count?.let { jalaliMonthsAfter(first, it - 1) }, createdAt = 0, updatedAt = 0,
        unitId = unit, unitAmount = if (unit.isEmpty()) 0.0 else 20.0,
    )

    private fun progress(plan: Goal, today: Long, paid: Int = 0, rates: Map<String, Double> = emptyMap()) =
        installmentProgress(
            plan, (1..paid).associate { "p$it" to InstallmentLink(plan.id, 10_000_000) }, emptyList(), today, rates = rates,
        )

    private fun cheque(day: Long, passed: Boolean = false) =
        newCheque("c$day", "اجاره", 500_000_000, day, "MELLAT", now = 0)!!.copy(endsOn = if (passed) day else null)

    @Test
    fun `a month gone by reads paid or late off the links, and one ahead projects the schedule`() {
        val today = jalaliDay(1405, 8, 1)
        val one = listOf(progress(plan(), today, paid = 1))

        val paid = duesMonth(shahrivar, one, emptyList(), today, soonDays = 14)
        assertEquals(listOf(DueState.PAID), paid.dues.map { it.state })
        assertEquals(first, paid.dues.single().day)
        assertEquals("پرداخت‌شده", dueStateFa(paid.dues.single(), today))
        assertEquals("۱ از ۱ تا پرداخت شده.", duesPaidFa(paid))

        // The 31st clamps to مهر's 30th, and it went by with nothing linked to it.
        val late = duesMonth(mehr, one, emptyList(), today, soonDays = 14)
        assertEquals(jalaliDay(1405, 7, 30), late.dues.single().day)
        assertEquals("عقب افتاده", dueStateFa(late.dues.single(), today))
        assertEquals("۰ از ۱ تا پرداخت شده.", duesPaidFa(late))

        // Twenty-nine days off: scheduled, or a countdown once inside the window.
        val ahead = duesMonth(aban, one, emptyList(), today, soonDays = 14).dues.single()
        assertEquals("زمان‌بندی‌شده", dueStateFa(ahead, today))
        assertEquals("۲۹ روز مونده", dueStateFa(duesMonth(aban, one, emptyList(), today, soonDays = 30).dues.single(), today))
        val onTheDay = jalaliDay(1405, 8, 30)
        assertEquals(
            "امروز",
            dueStateFa(duesMonth(aban, listOf(progress(plan(), onTheDay, paid = 2)), emptyList(), onTheDay, 14).dues.single(), onTheDay),
        )

        // Three payments, so آذر holds none of them.
        val after = duesMonth(azar, one, emptyList(), today, soonDays = 14)
        assertTrue(after.dues.isEmpty())
        assertNull(after.totalRial)
        assertEquals("آذر ۱۴۰۵ سررسیدی نداره.", duesEmptyFa(azar))
        assertEquals(10_000_000L, late.totalRial)
    }

    @Test
    fun `a payment linked ahead reads paid in the month it falls due`() {
        val today = jalaliDay(1405, 6, 20)
        val month = duesMonth(aban, listOf(progress(plan(), today, paid = 3)), emptyList(), today, soonDays = 14)
        assertEquals(DueState.PAID, month.dues.single().state)
    }

    @Test
    fun `a bill with no end falls due every month, as far ahead as the calendar runs`() {
        val today = jalaliDay(1405, 9, 10)
        val rent = listOf(progress(plan("rent", count = null), today, paid = 3))
        val later = duesMonth(ReportMonth(1406, 6), rent, emptyList(), today, soonDays = 14).dues.single()
        assertEquals(DueKind.BILL, later.kind)
        assertEquals(jalaliDay(1406, 6, 31), later.day)
        assertEquals(DueState.LATER, later.state)
        // Three paid: شهریور through آبان. آذر's is near; nothing before the first one.
        assertEquals(DueState.SOON, duesMonth(azar, rent, emptyList(), today, 30).dues.single().state)
        assertTrue(duesMonth(ReportMonth(1405, 5), rent, emptyList(), today, 14).dues.isEmpty())

        val bounds = duesBounds(rent, emptyList(), today)
        assertEquals(shahrivar, bounds.start)
        assertEquals(ReportMonth(1406, 9), bounds.endInclusive)
    }

    @Test
    fun `a cheque falls on its date, passed is paid, and its bank comes with it`() {
        val today = jalaliDay(1405, 9, 14)
        val open = cheque(jalaliDay(1405, 9, 15))
        val passed = cheque(jalaliDay(1405, 9, 2), passed = true)
        val elsewhere = cheque(jalaliDay(1405, 10, 1))
        val month = duesMonth(azar, emptyList(), listOf(open, passed, elsewhere), today, soonDays = 14)

        assertEquals(listOf(passed.id, open.id), month.dues.map { it.id })
        assertEquals("پاس شده", dueStateFa(month.dues[0], today))
        assertEquals("فردا", dueStateFa(month.dues[1], today))
        assertEquals("MELLAT", month.dues[1].bank)
        assertEquals(DueKind.CHEQUE, month.dues[1].kind)
        assertEquals(1_000_000_000L, month.totalRial)
        assertEquals(1, month.paid)
    }

    @Test
    fun `a plan in dollars is priced at today's rate, and with no rate is named and left out of the total`() {
        val today = jalaliDay(1405, 7, 1)
        val plans = { rates: Map<String, Double> ->
            listOf(progress(plan(), today), progress(plan("gpt", unit = "usd"), today, rates = rates))
        }

        val priced = duesMonth(mehr, plans(mapOf("usd" to 92_000.0)), emptyList(), today, 14)
        val gpt = priced.dues.single { it.id == "gpt" }
        assertEquals(18_400_000L, gpt.rial)
        assertEquals("۲۰ دلار آمریکا", gpt.units)
        assertEquals(28_400_000L, priced.totalRial)
        assertEquals("به نرخ امروز. ۰ از ۲ تا پرداخت شده.", duesPaidFa(priced))

        val dark = duesMonth(mehr, plans(emptyMap()), emptyList(), today, 14)
        assertNull(dark.dues.single { it.id == "gpt" }.rial)
        assertEquals(10_000_000L, dark.totalRial)
        assertEquals(listOf("چت‌جی‌پی‌تی"), dark.unpriced)
        assertEquals("۰ از ۲ تا پرداخت شده.", duesPaidFa(dark))
    }

    @Test
    fun `the months run from the first due to the last, and always hold this one`() {
        val today = jalaliDay(1405, 9, 10)
        val phone = progress(plan(), today, paid = 3)
        val bounds = duesBounds(listOf(phone), listOf(cheque(jalaliDay(1406, 2, 1))), today)
        assertEquals(shahrivar, bounds.start)
        assertEquals(ReportMonth(1406, 2), bounds.endInclusive)

        // A plan long paid off still leaves this month in reach.
        val paidOff = duesBounds(listOf(phone), emptyList(), jalaliDay(1406, 1, 5))
        assertEquals(shahrivar..ReportMonth(1406, 1), paidOff)
        assertEquals(azar..azar, duesBounds(emptyList(), emptyList(), today))
    }

    @Test
    fun `a day cell is one sentence, with its count and its states in words`() {
        val today = jalaliDay(1405, 8, 1)
        val due = jalaliDay(1405, 7, 30)
        val plans = listOf(progress(plan(), today, paid = 2), progress(plan("tv"), today, paid = 1))
        val month = duesMonth(mehr, plans, emptyList(), today, 14)
        assertEquals("۳۰ مهر، ۲ قسط، ۱ تا پرداخت‌شده، ۱ تا عقب افتاده", duesDayFa(due, month.dues, today))
        assertEquals("۳۰ مهر، ۱ قسط، عقب افتاده", duesDayFa(due, month.dues.drop(1), today))
        assertEquals("۱ آبان، امروز", duesDayFa(today, emptyList(), today))
        assertEquals("۲ آبان", duesDayFa(today + 1, emptyList(), today))
    }

    @Test
    fun `the door says how many fall due this month`() {
        val today = jalaliDay(1405, 7, 1)
        assertEquals("این ماه ۱ سررسید داری", duesDoorFa(duesMonth(mehr, listOf(progress(plan(), today)), emptyList(), today, 14)))
        assertEquals("این ماه سررسیدی نداری", duesDoorFa(duesMonth(azar, emptyList(), emptyList(), today, 14)))
    }

    @Test
    fun `home's door adds how many are paid, and says nothing of none`() {
        val today = jalaliDay(1405, 8, 1)
        val one = listOf(progress(plan(), today, paid = 1))
        assertEquals("این ماه ۱ سررسید داری، ۱ تا پرداخت شده", duesHomeFa(duesMonth(shahrivar, one, emptyList(), today, 14)))
        assertEquals("این ماه ۱ سررسید داری", duesHomeFa(duesMonth(mehr, one, emptyList(), today, 14)))
    }

    @Test
    fun `home's key names only the colours the month draws, today with the near ones`() {
        fun key(vararg states: DueState) = duesKeyFa(
            DuesMonth(mehr, states.map { MonthDue("x", DueKind.BILL, "اجاره", 0, 1, it) }, null, emptyList(), 0),
        ).map { it.second }
        assertEquals(
            listOf("عقب افتاده", "نزدیک", "زمان‌بندی‌شده", "پرداخت‌شده"),
            key(DueState.PAID, DueState.LATER, DueState.TODAY, DueState.LATE),
        )
        assertEquals(listOf("نزدیک"), key(DueState.TODAY, DueState.SOON))
        assertEquals(emptyList<String>(), key())
    }

    @Test
    fun `a plan's card window is the last one paid, the one due and the one after`() {
        val p = plan(count = 6)
        fun window(today: Long, paid: Int, of: Goal = p) = installmentWindow(progress(of, today, paid), today, soonDays = 14)
        fun said(rows: List<WindowPayment>) = rows.map { (if (it.current) "→ " else "") + "${it.index} ${it.word}" }

        // At the start nothing is paid, so two rows: the first, three days off, and the second.
        val start = window(first - 3, paid = 0)
        assertEquals(listOf("→ 0 ۳ روز مونده", "1 بعدی"), said(start))
        assertEquals(listOf(first, installmentDueOn(p, 1)), start.map { it.day })
        assertEquals(listOf(DueState.SOON, DueState.LATER), start.map { it.state })

        // In the middle: the second paid, the third due tomorrow (آبان's 30th), the fourth after it.
        val middle = jalaliDay(1405, 8, 29)
        assertEquals(listOf("1 پرداخت شد", "→ 2 فردا", "3 بعدی"), said(window(middle, paid = 2)))
        assertEquals(DueState.PAID, window(middle, paid = 2).first().state)

        // The last payment, on its day: nothing comes after it.
        val last = installmentDueOn(p, 5)
        assertEquals(listOf("4 پرداخت شد", "→ 5 امروز"), said(window(last, paid = 5)))
        assertEquals(DueState.TODAY, window(last, paid = 5).last().state)

        // Behind: the one due went by two days ago, and says so in the calendar's own state.
        val behind = jalaliDay(1405, 8, 2)
        assertEquals(listOf("0 پرداخت شد", "→ 1 ۲ روز گذشته", "2 بعدی"), said(window(behind, paid = 1)))
        assertEquals(DueState.LATE, window(behind, paid = 1)[1].state)
        // Two behind: the one after has gone by too, so it says that rather than «بعدی».
        assertEquals(listOf("→ 0 ۳۲ روز گذشته", "1 ۲ روز گذشته"), said(window(behind, paid = 0)))

        // Paid off, and a bill: no window; the card's own sentence says those.
        assertTrue(window(last, paid = 6).isEmpty())
        assertTrue(window(behind, paid = 0, of = plan("rent", count = null)).isEmpty())
    }

    @Test
    fun `a plan in another unit counts its window in payments, with a rate or without`() {
        val gpt = plan("gpt", count = 6, unit = "usd")
        val middle = jalaliDay(1405, 8, 29)
        // A link is one payment whatever it came to in Toman, so the window is the Toman plan's.
        for (rates in listOf(emptyMap(), mapOf("usd" to 92_000.0))) {
            val rows = installmentWindow(progress(gpt, middle, paid = 2, rates = rates), middle, soonDays = 14)
            assertEquals(listOf(1, 2, 3), rows.map { it.index })
            assertEquals(listOf("پرداخت شد", "فردا", "بعدی"), rows.map { it.word })
        }
    }

    @Test
    fun `a received cheque has its day, and is in none of what she pays`() {
        val today = jalaliDay(1405, 9, 1)
        val given = newCheque("given", "علی", 400_000_000, jalaliDay(1405, 9, 10), "", now = 0, received = true)!!
        val both = duesMonth(azar, emptyList(), listOf(cheque(jalaliDay(1405, 9, 5), passed = true), given), today, soonDays = 14)
        assertEquals(listOf("اجاره", "چک دریافتی «علی»"), both.dues.map { it.title })
        assertEquals(500_000_000L, both.totalRial)
        assertEquals("۱ از ۱ تا پرداخت شده.", duesPaidFa(both))
        assertEquals("۱ چک دریافتی، ۴۰ میلیون تومان؛ تو جمع بالا نیست.", duesReceivedFa(both))
        assertEquals("این ماه ۱ سررسید داری، ۱ تا پرداخت شده، ۱ چک دریافتی", duesHomeFa(both))
        assertEquals("۱۰ آذر، ۱ چک دریافتی، ۹ روز مونده", duesDayFa(given.startsOn, both.dues.drop(1), today))

        // Alone in its month: no total to be missing from, and nothing of hers to count.
        val alone = duesMonth(azar, emptyList(), listOf(given.copy(endsOn = given.startsOn)), today, soonDays = 14)
        assertNull(alone.totalRial)
        assertEquals(0, alone.paid)
        assertEquals("پاس شده", dueStateFa(alone.dues.single(), today))
        assertEquals("۱ چک دریافتی، ۴۰ میلیون تومان.", duesReceivedFa(alone))
        assertEquals("این ماه ۱ چک دریافتی داری", duesHomeFa(alone))
        assertNull(duesReceivedFa(duesMonth(azar, emptyList(), listOf(cheque(jalaliDay(1405, 9, 5))), today, soonDays = 14)))
    }
}
