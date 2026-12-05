package com.doxigo.muchtoman

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The reports, which are the only place the ledger becomes a claim about her money — so every
 * one of them has to be arithmetic that can be checked by hand.
 */
class ReportsTest {

    private var n = 0

    private fun entry(
        day: Long,
        signed: Long?,
        category: String = "خرید",
        categoryId: String = "cat_x",
        transfer: Boolean = false,
        duplicate: Boolean = false,
        review: Boolean = false,
        ownerId: String = "",
        ownerName: String = "",
    ): LedgerEntry {
        n++
        val ref = "s:%04d:0".format(n)
        return LedgerEntry(
            txn = Txn(
                ref = ref, srcHash = ref, seq = 0, at = tehranDayStart(day), day = day,
                bank = "SAMAN", accountId = "SAMAN",
                direction = signed?.let { if (it > 0) "in" else "out" },
                amountRial = signed?.let { kotlin.math.abs(it) }, signedRial = signed,
                balanceRial = null, feeRial = null, mask = "", instrument = "unknown",
                merchant = "", merchantNorm = "", refNo = "", printedAt = "",
                channel = "unknown", unitPrinted = "none", inferred = false,
                parserVer = PARSER_VERSION,
            ),
            categoryId = categoryId, categoryFa = category, confidence = if (review) 40 else 95,
            needsReview = review, duplicate = duplicate, transfer = transfer,
            ownerMemberId = ownerId, ownerName = ownerName,
        )
    }

    /** Money handed over, money handed back, money to a husband — the three that pass through. */
    private fun loan(day: Long, signed: Long) =
        entry(day, signed, category = "قرض", categoryId = CAT_LOAN)

    private fun loanBack(day: Long, signed: Long) =
        entry(day, signed, category = "پس‌گرفتن قرض", categoryId = CAT_LOAN_BACK)

    private fun spouse(day: Long, signed: Long) =
        entry(day, signed, category = "همسر", categoryId = CAT_SPOUSE)

    private val year = 1405
    private val month = 5
    private val here = ReportMonth(year, month)
    private val first = jalaliDay(year, month, 1)

    @Test
    fun `a window is priced from the rates recorded inside it, or not at all`() {
        val range = ReportRange(here, here)
        // Two days inside the month, one the day before it and one the day after: a window is
        // priced by what it actually ran through, not by whatever is nearest.
        val recorded = mapOf(
            first - 1 to 500_000.0,
            first to 100_000.0,
            first + 1 to 120_000.0,
            range.endDay to 900_000.0,
        )
        assertEquals(110_000.0, range.usdRate(recorded)!!, 0.001)

        // The month before this one is priced by its own last day and nothing of this one's:
        // `first - 1` belongs to it, which is the whole point of a closed-open window.
        assertEquals(500_000.0, ReportRange(here.previous(), here.previous()).usdRate(recorded)!!, 0.001)

        // A month that ran before the app started writing rates down cannot be priced at all —
        // today's rate would silently re-price it every time she opened the report.
        assertNull(ReportRange(ReportMonth(year, 3), ReportMonth(year, 3)).usdRate(recorded))
        assertNull(range.usdRate(emptyMap()))
        // A rate that is not a rate is not a day on file.
        assertNull(range.usdRate(mapOf(first to 0.0, first + 1 to Double.NaN)))
    }

    @Test
    fun `income and spending are what the month actually moved`() {
        val rows = listOf(
            entry(first, 100_000_000),
            entry(first + 1, -30_000_000),
            entry(first + 2, -20_000_000),
        )
        val r = monthReport(rows, year, month)
        assertEquals(100_000_000L, r.incomeRial)
        assertEquals(50_000_000L, r.spentRial)
        assertEquals(50_000_000L, r.netRial)
        assertEquals(0.5, r.savingsRate!!, 0.0001)
    }

    @Test
    fun `a transfer between her own accounts is neither income nor spending`() {
        // Without this, moving money between her own accounts reads as earning it and spending
        // it in the same month — the same quietly-wrong total this app exists to avoid.
        val rows = listOf(
            entry(first, 100_000_000),
            entry(first + 1, -500_000_000, transfer = true),
            entry(first + 1, 500_000_000, transfer = true),
        )
        val r = monthReport(rows, year, month)
        assertEquals(100_000_000L, r.incomeRial)
        assertEquals(0L, r.spentRial)
        assertEquals(1, r.transactions)
    }

    @Test
    fun `the later leg of a duplicate is not counted twice`() {
        val rows = listOf(
            entry(first, -5_000_000),
            entry(first, -5_000_000, duplicate = true),
        )
        assertEquals(5_000_000L, monthReport(rows, year, month).spentRial)
    }

    @Test
    fun `each lens shows its own side, and only «همه» shows what is neither`() {
        val income = entry(first, 100_000_000)
        val spent = entry(first, -30_000_000)
        // Both legs of a transfer, and a message that stated a balance without moving anything.
        val legIn = entry(first, 500_000_000, transfer = true)
        val legOut = entry(first, -500_000_000, transfer = true)
        val stated = entry(first, null)
        val rows = listOf(income, spent, legIn, legOut, stated)

        assertEquals(rows, rows.filter { LedgerLens.ALL.matches(it) })
        assertEquals(listOf(income), rows.filter { LedgerLens.INCOME.matches(it) })
        assertEquals(listOf(spent), rows.filter { LedgerLens.EXPENSE.matches(it) })

        // The load-bearing one: a transfer leg is her own money moving, so it is neither income
        // nor spending on either side. Letting the incoming leg through «درآمد» would show her
        // half a million she never earned — the same wrong total the struck-through row prevents.
        for (lens in listOf(LedgerLens.INCOME, LedgerLens.EXPENSE)) {
            assertTrue(rows.filter { lens.matches(it) }.none { it.transfer })
            assertTrue(rows.filter { lens.matches(it) }.all { it.txn.signedRial != null })
        }
    }

    /**
     * The averages, which are the one pair of figures on the card that divides by a *date*
     * rather than by the ledger — so the divisor is what has to be checked.
     */
    @Test
    fun `the daily average divides by the days lived, not by the window's length`() {
        val length = jalaliMonthLength(year, month).toLong()
        // Three days in, thirty million spent. Over the days that have happened that is ten a
        // day; over the whole month it would be under a million, and it would look better the
        // earlier in the month she read it.
        val rows = listOf(
            entry(first, -10_000_000),
            entry(first + 1, -10_000_000),
            entry(first + 2, -10_000_000),
        )
        val r = monthReport(rows, year, month)
        assertEquals(3, r.range.daysSoFar(first + 2))
        assertEquals(10_000_000L, r.dailySpendRial(first + 2))
        // And a month that is over divides by the whole of itself.
        assertEquals(length.toInt(), r.range.daysSoFar(first + length))
        assertEquals(30_000_000L / length, r.dailySpendRial(first + length))
        // Days from outside the window cannot stretch or shrink the divisor either way.
        assertEquals(length.toInt(), r.range.daysSoFar(first + length + 400))
        assertEquals(1, r.range.daysSoFar(first - 10))
    }

    @Test
    fun `an average is absent until the window is long enough to be one`() {
        val rows = listOf(entry(first, -10_000_000), entry(first + 7, -60_000_000))
        val r = monthReport(rows, year, month)
        // One day in, «میانگین روزانه» is that day's خرج printed a second time under a word
        // claiming it is a habit.
        assertNull(r.dailySpendRial(first))
        assertNotNull(r.dailySpendRial(first + 1))
        // A weekly figure needs two whole weeks: at exactly one it restates the window's own
        // خرج, and under one it is a claim about days that have not happened.
        assertNull(r.weeklySpendRial(first + 6))
        assertNull(r.weeklySpendRial(first + 12))
        assertEquals(70_000_000L * 7 / 14, r.weeklySpendRial(first + 13))
        // The week is taken off the days, not off the rounded daily figure — seven times a
        // truncated average is not the same number.
        assertEquals(70_000_000L * 7 / 20, r.weeklySpendRial(first + 19))

        // A window where nothing was spent prints neither: «روزی ۰» is an empty window said a
        // second way, not a habit.
        val quiet = monthReport(listOf(entry(first, 90_000_000)), year, month)
        assertNull(quiet.dailySpendRial(first + 20))
        assertNull(quiet.weeklySpendRial(first + 20))
    }

    @Test
    fun `the average counts exactly the خرج the card above it prints`() {
        // Not a second definition of spending: a قرض and an excluded category are out of
        // [spentRial], so they are out of the pace too — or the card would state a habit made
        // of money it has just finished saying it is not counting.
        val rows = listOf(
            entry(first, -10_000_000),
            loan(first + 1, -500_000_000),
            entry(first + 2, -10_000_000, category = "قبض", categoryId = "cat_bill"),
        )
        val r = periodReport(rows, ReportRange(here, here), excluded = setOf("cat_bill"))
        assertEquals(10_000_000L, r.spentRial)
        assertEquals(10_000_000L / 10, r.dailySpendRial(first + 9))
    }

    @Test
    fun `a week's report averages over the week and says nothing weekly about it`() {
        val week = weekStart(first + 10)
        val whole = periodReport((0..6).map { entry(week + it, -7_000_000) }, weekRange(week))
        assertEquals(49_000_000L, whole.spentRial)
        assertEquals(7, whole.range.daysSoFar(week + 6))
        assertEquals(7_000_000L, whole.dailySpendRial(week + 6))
        // The weekly average over one week is the week's own خرج printed twice.
        assertNull(whole.weeklySpendRial(week + 6))

        // Three days into the week she is standing in: the divisor is the days lived, never the
        // seven the window is made of — which is the whole difference on the one span short
        // enough for the two to be confused.
        val sofar = periodReport((0..2).map { entry(week + it, -7_000_000) }, weekRange(week))
        assertEquals(21_000_000L, sofar.spentRial)
        assertEquals(3, sofar.range.daysSoFar(week + 2))
        assertEquals(7_000_000L, sofar.dailySpendRial(week + 2))
    }

    @Test
    fun `a month with no income has no savings rate rather than a bad one`() {
        // Zero income is not a hard month, it is no information. A rate here would be a
        // division by zero wearing a percentage sign.
        val r = monthReport(listOf(entry(first, -5_000_000)), year, month)
        assertNull(r.savingsRate)
    }

    @Test
    fun `nothing from another month leaks in`() {
        val rows = listOf(
            entry(first - 1, -9_000_000),
            entry(first, -1_000_000),
            entry(first + jalaliMonthLength(year, month), -8_000_000),
        )
        assertEquals(1_000_000L, monthReport(rows, year, month).spentRial)
    }

    // ─────────────────────────── the month as a value ───────────────────────────

    @Test
    fun `the month before فروردین is اسفند of the year before`() {
        assertEquals(ReportMonth(1404, 12), ReportMonth(1405, 1).previous())
        assertEquals(ReportMonth(1405, 1), ReportMonth(1404, 12).next())
        assertEquals(ReportMonth(1405, 4), here.previous())
        assertEquals(ReportMonth(1405, 6), here.next())
        // …and it sorts as it reads, across the year boundary as well as inside it.
        assertTrue(ReportMonth(1404, 12) < ReportMonth(1405, 1))
        assertTrue(ReportMonth(1405, 6) > here)
    }

    @Test
    fun `a month ends exactly where the next one starts`() {
        // The one invariant every range in the report rests on. A day of daylight between two
        // months is a transaction that belongs to neither, and اسفند is the leap year's problem.
        for (m in 1..12) {
            val it = ReportMonth(1404, m)
            assertEquals(it.next().startDay, it.endDay)
        }
        assertEquals(jalaliDay(1405, 1, 1), ReportMonth(1404, 12).endDay)
    }

    @Test
    fun `a month writes itself out with its year and no separator`() {
        assertEquals("مرداد ۱۴۰۵", here.fa)
        assertEquals("اسفند ۱۴۰۴", ReportMonth(1404, 12).fa)
    }

    // ─────────────────────────── which months she may ask about ───────────────────────────

    @Test
    fun `with nothing recorded, the only month she can report on is this one`() {
        assertEquals(listOf(here), availableReportMonths(emptyList(), first + 10))
    }

    @Test
    fun `an empty month between the first and this one is still a month`() {
        // تیر has nothing in it. Skipping it would make the selector step from خرداد to مرداد as
        // though تیر had not happened, and «هیچ تراکنشی ثبت نشده» is an answer.
        val rows = listOf(entry(jalaliDay(1405, 3, 5), -1_000_000))
        assertEquals(
            listOf(ReportMonth(1405, 3), ReportMonth(1405, 4), here),
            availableReportMonths(rows, first + 10),
        )
    }

    @Test
    fun `a transfer or a duplicate does not open a month of its own`() {
        val rows = listOf(
            entry(jalaliDay(1404, 1, 5), -5_000_000, transfer = true),
            entry(jalaliDay(1404, 2, 5), -5_000_000, duplicate = true),
            entry(jalaliDay(1405, 4, 3), -1_000_000),
        )
        assertEquals(
            listOf(ReportMonth(1405, 4), here),
            availableReportMonths(rows, first + 10),
        )
    }

    @Test
    fun `no month after this one is ever offered`() {
        // A row stamped with a later day — a phone's clock, a bank's clock, a hand-entered date —
        // must not open a month that has not happened, and must not push the list past today.
        val rows = listOf(entry(first + 40, -1_000_000))
        assertEquals(listOf(here), availableReportMonths(rows, first + 10))
    }

    @Test
    fun `the chart shows six months, in order, and never invents one`() {
        val available = (1..10).map { ReportMonth(1405, it) }
        assertEquals((5..10).map { ReportMonth(1405, it) }, chartWindow(available, ReportMonth(1405, 10)))
        // Near the start of the ledger the window slides forward rather than padding with
        // months that never existed.
        assertEquals((1..6).map { ReportMonth(1405, it) }, chartWindow(available, ReportMonth(1405, 2)))
        // A short ledger gives back only what it has, and keeps its order.
        val short = listOf(ReportMonth(1405, 4), ReportMonth(1405, 5))
        assertEquals(short, chartWindow(short, ReportMonth(1405, 5)))
        assertEquals(emptyList<ReportMonth>(), chartWindow(short, ReportMonth(1399, 1)))
    }

    // ─────────────────────────── both sides of the month ───────────────────────────

    @Test
    fun `income is categorised as well as spending`() {
        // «حقوق» and «فروش» are different answers to "where did it come from", and the report
        // used to total them into one figure while giving the other side six rows.
        val rows = listOf(
            entry(first, 90_000_000, category = "حقوق"),
            entry(first, 10_000_000, category = "فروش"),
            entry(first + 1, -30_000_000, category = "خوراکی"),
            entry(first + 2, -40_000_000, category = "اجاره"),
        )
        val r = monthReport(rows, year, month)
        assertEquals(listOf("حقوق" to 90_000_000L, "فروش" to 10_000_000L), r.incomeByCategory)
        assertEquals(listOf("اجاره" to 40_000_000L, "خوراکی" to 30_000_000L), r.spendingByCategory)
    }

    @Test
    fun `neither side of the categories counts a transfer or a duplicate`() {
        val rows = listOf(
            entry(first, 100_000_000, category = "حقوق"),
            entry(first, 500_000_000, category = "حقوق", transfer = true),
            entry(first, 100_000_000, category = "حقوق", duplicate = true),
            entry(first + 1, -20_000_000, category = "خوراکی"),
            entry(first + 1, -20_000_000, category = "خوراکی", duplicate = true),
            entry(first + 1, -500_000_000, category = "خوراکی", transfer = true),
        )
        val r = monthReport(rows, year, month)
        assertEquals(listOf("حقوق" to 100_000_000L), r.incomeByCategory)
        assertEquals(listOf("خوراکی" to 20_000_000L), r.spendingByCategory)
        assertEquals(100_000_000L, r.incomeRial)
        assertEquals(20_000_000L, r.spentRial)
    }

    // ─────────────────────────── money that only passes through ───────────────────────────

    @Test
    fun `a قرض is neither spent nor earned`() {
        // Two hundred in, eighty out, and five hundred handed to somebody. Counted as خرج that
        // is «۱۹۰٪ بیشتر از درآمدت خرج کردی» for a month she kept three fifths of her income in.
        val rows = listOf(
            entry(first, 200_000_000, category = "حقوق"),
            entry(first + 1, -80_000_000, category = "خوراکی"),
            loan(first + 2, -500_000_000),
        )
        val r = monthReport(rows, here)
        assertEquals(200_000_000L, r.incomeRial)
        assertEquals(80_000_000L, r.spentRial)
        assertEquals(0.6, r.savingsRate!!, 0.0001)
        // Held apart, not dropped: the card has to be able to name it in Toman.
        assertEquals(500_000_000L, r.passedRial)
        assertEquals("قرض", r.passedFa)
        // Out of the list beneath the card too, or its share would be a share of a total it is
        // not part of.
        assertEquals(listOf("خوراکی" to 80_000_000L), r.spendingByCategory)
    }

    @Test
    fun `getting a قرض back is not a month to be congratulated for`() {
        // The two halves, a month apart. Counted, the first month spends far past its income and
        // the second earns three times what it earns, for a movement that netted nothing.
        val rows = listOf(
            entry(first, 200_000_000, category = "حقوق"),
            loan(first + 2, -500_000_000),
            entry(first + 31, 200_000_000, category = "حقوق"),
            loanBack(first + 33, 500_000_000),
        )
        val lent = monthReport(rows, here)
        val repaid = monthReport(rows, here.next())
        assertEquals(1.0, lent.savingsRate!!, 0.0001)
        assertEquals(1.0, repaid.savingsRate!!, 0.0001)
        assertEquals(200_000_000L, repaid.incomeRial)
        // Nothing to celebrate in the second month, because nothing changed between them.
        assertTrue(quietWins(repaid, lent, bufferDays = null, current = true).isEmpty())
    }

    @Test
    fun `counting it puts every figure back`() {
        val rows = listOf(
            entry(first, 200_000_000, category = "حقوق"),
            entry(first + 1, -80_000_000, category = "خوراکی"),
            loan(first + 2, -500_000_000),
        )
        val r = monthReport(rows, here, countPassThrough = true)
        assertEquals(200_000_000L, r.incomeRial)
        assertEquals(580_000_000L, r.spentRial)
        assertTrue(r.countedPassThrough)
        assertEquals(listOf("قرض" to 500_000_000L, "خوراکی" to 80_000_000L), r.spendingByCategory)
        // Still measured while it is counted, or the card could never offer the way back.
        assertEquals(500_000_000L, r.passedRial)
    }

    @Test
    fun `the label names only what the window actually holds`() {
        assertEquals("", monthReport(listOf(entry(first, -1_000_000)), here).passedFa)
        assertEquals("قرض", monthReport(listOf(loan(first, -1_000_000)), here).passedFa)
        assertEquals("همسر", monthReport(listOf(spouse(first, -1_000_000)), here).passedFa)
        // Table order and not ledger order: همسر arriving first must not print «همسر و قرض».
        val both = listOf(spouse(first, -1_000_000), loan(first + 1, -2_000_000))
        assertEquals("قرض و همسر", monthReport(both, here).passedFa)
        // One word for the two halves of a قرض, never «قرض و قرض» — and both directions are in
        // the figure, exactly as درآمد and خرج are each one direction of the same window.
        val halves = listOf(loan(first, -5_000_000), loanBack(first + 1, 5_000_000))
        assertEquals("قرض", monthReport(halves, here).passedFa)
        assertEquals(10_000_000L, monthReport(halves, here).passedRial)
    }

    @Test
    fun `the savings rate names the قرض it left out, and only while it is out`() {
        val rows = listOf(
            entry(first, 200_000_000, category = "حقوق"),
            loan(first + 2, -500_000_000),
        )
        fun whyOfRate(report: PeriodReport) = narrate(report, null, rows, null, current = true)
            .first { it.text.contains("درآمدت") }.why
        assertTrue(whyOfRate(monthReport(rows, here)).contains("قرض"))
        // Silent about it once it is being counted, because then it is not left out of anything.
        assertTrue(!whyOfRate(monthReport(rows, here, countPassThrough = true)).contains("قرض"))
    }

    @Test
    fun `انتقال بین حساب‌ها is already out, by the older and stronger gate`() {
        // Filing a row under CAT_TRANSFER sets LedgerEntry.transfer — see [ledgerEntries] — and
        // `spendable` drops it before [periodReport] counts anything. So it is out of both sides
        // *and* out of [passedRial]: it never reaches the loop that measures pass-through money,
        // and adding it to [PASS_THROUGH_CATEGORIES] would be a row that can never match.
        //
        // Which is the whole difference between the two mechanisms. قرض is excluded and named on
        // the card; a transfer is excluded and silent, because moving her own money between her
        // own accounts is not a decision the report has anything to say about.
        val rows = listOf(
            entry(first, 200_000_000, category = "حقوق"),
            entry(
                first + 1, -500_000_000,
                category = "انتقال بین حساب‌ها", categoryId = CAT_TRANSFER, transfer = true,
            ),
        )
        val r = monthReport(rows, here)
        assertEquals(200_000_000L, r.incomeRial)
        assertEquals(0L, r.spentRial)
        assertEquals(0L, r.passedRial)
        assertEquals("", r.passedFa)
        // And counting the pass-through money does not bring it back either.
        assertEquals(0L, monthReport(rows, here, countPassThrough = true).spentRial)
    }

    @Test
    fun `a month of nothing but قرض is still a month she can open`() {
        // The list of months is about whether anything happened, never about whether it counted.
        val rows = listOf(loan(first, -500_000_000))
        assertEquals(listOf(here), availableReportMonths(rows, today = first))
        assertEquals(1, monthReport(rows, here).transactions)
    }

    @Test
    fun `the chart's bars leave it out on the same terms as the card above them`() {
        val rows = listOf(
            entry(first, 200_000_000, category = "حقوق"),
            loan(first + 2, -500_000_000),
        )
        val apart = buildCashFlow(rows, liquidRial = 0, today = first + 5, selected = here)
        assertEquals(apart.period.spentRial, apart.series.first { it.month == here }.spentRial)
        assertEquals(0L, apart.series.first { it.month == here }.spentRial)

        val folded = buildCashFlow(
            rows, liquidRial = 0, today = first + 5, selected = here, countPassThrough = true,
        )
        assertEquals(folded.period.spentRial, folded.series.first { it.month == here }.spentRial)
        assertEquals(500_000_000L, folded.series.first { it.month == here }.spentRial)
    }

    @Test
    fun `lending does not shorten the runway`() {
        // Twenty ordinary days and one large قرض. «خرج معمولی» is what the sentence built on
        // this says, and handing money over is not a habit that eats a balance.
        val rows = (0 until 20).map { entry(first + it, -1_000_000) } +
            loan(first + 20, -500_000_000)
        // The 500m day and the five quiet days after it are days of nothing ordinary: 26 days
        // watched, 20m spent across them.
        assertEquals(130, bufferDays(rows, liquidRial = 100_000_000, today = first + 25))
    }

    @Test
    fun `runway uses the median day so one big repair does not shorten it`() {
        // Twenty ordinary days and one enormous one. A mean would report roughly half the
        // runway the median does, and she would plan around the wrong number.
        val rows = (0 until 20).map { entry(first + it, -1_000_000) } +
            entry(first + 20, -500_000_000)
        val days = bufferDays(rows, liquidRial = 100_000_000, today = first + 25)
        // 21 spending days of 26 watched, at the ordinary 1m: the repair moved nothing.
        assertEquals(123, days)
    }

    @Test
    fun `a day she spends nothing is a day of runway too`() {
        // 3m on one day in three, for sixty days: 1m a day. Over spending days alone the figure
        // was 3m a day, and the runway a third of what the money covers.
        val sparse = (0 until 60 step 3).map { entry(first + it, -3_000_000) }
        assertEquals(30, bufferDays(sparse, liquidRial = 30_000_000, today = first + 59))
        // Days before the ledger's first row were never watched, so they are not days of nothing.
        val young = (0 until 20).map { entry(first + it, -1_000_000) }
        assertEquals(30, bufferDays(young, liquidRial = 30_000_000, today = first + 19))
    }

    @Test
    fun `too little history says nothing at all`() {
        val rows = (0 until 5).map { entry(first + it, -1_000_000) }
        assertNull(bufferDays(rows, liquidRial = 100_000_000, today = first + 10))
    }

    @Test
    fun `the automatic share is the number the app is judged on`() {
        val rows = listOf(
            entry(first, -1_000_000),
            entry(first, -1_000_000),
            entry(first, -1_000_000, review = true),
            entry(first, -1_000_000),
        )
        assertEquals(0.75, monthReport(rows, year, month).automaticShare!!, 0.0001)
    }

    // ─────────────────────────── what it says out loud ───────────────────────────

    @Test
    fun `every insight carries the transactions it came from`() {
        val rows = listOf(entry(first, 100_000_000), entry(first + 1, -40_000_000))
        val now = monthReport(rows, year, month)
        val insights = narrate(now, null, rows, bufferDays = 45, current = true)
        assertTrue(insights.isNotEmpty())
        // «چرا این را می‌بینم؟» has to be answerable for every line on the screen.
        for (insight in insights) {
            assertTrue("«${insight.text}» explains nothing", insight.why.isNotBlank())
        }
        val savings = insights.first { it.text.contains("درآمدت") }
        assertTrue("a claim about the month must name its transactions", savings.refs.isNotEmpty())
    }

    @Test
    fun `a report on a past month cites that month and nothing else`() {
        // With only a lower bound — all a report on the current month ever needed — every line
        // of a تیر report would carry مرداد's transactions as its evidence.
        val july = ReportMonth(1405, 4)
        val before = entry(july.startDay - 1, -3_000_000)
        val inside = entry(july.startDay + 2, -3_000_000)
        val after = entry(july.endDay, -3_000_000)
        val earned = entry(july.startDay + 1, 20_000_000)
        val rows = listOf(before, inside, after, earned)

        val insights = narrate(monthReport(rows, july), null, rows, null, current = false)
        assertTrue(insights.isNotEmpty())
        val refs = insights.flatMap { it.refs }.toSet()
        assertTrue(refs.contains(inside.txn.ref))
        assertTrue(refs.contains(earned.txn.ref))
        assertTrue("a past month must not cite an earlier one", !refs.contains(before.txn.ref))
        assertTrue("a past month must not cite a later one", !refs.contains(after.txn.ref))
    }

    @Test
    fun `a sliver saved and an all-but share say so, never «۰٪» or «۱۰۰٪»`() {
        fun kept(rows: List<LedgerEntry>) =
            narrate(monthReport(rows, year, month), null, rows, null, current = true).first { it.text.contains("درآمدت") }
        // ۱۰۰ million in, ۹۹٫۶ out: ۰٫۴٪ of it kept.
        val sliver = kept(listOf(entry(first, 100_000_000), entry(first + 1, -99_600_000)))
        assertEquals("این ماه ${ltrFigure("<۱٪")} از درآمدت مونده.", sliver.text)
        assertEquals("این ماه کمتر از ۱ درصد از درآمدت مونده.", spokenFa(sliver.text))
        // ۱۰۰ million in, ۴۰۰ thousand out: ۹۹٫۶٪ kept.
        assertEquals("این ماه ${ltrFigure(">۹۹٪")} از درآمدت مونده.", kept(listOf(entry(first, 100_000_000), entry(first + 1, -400_000))).text)
    }

    @Test
    fun `a member with a sliver of a category is not «۰٪» beside an all-but «۱۰۰٪»`() {
        val split = wholePercents(listOf(995L, 4L))
        assertEquals(listOf(100, 0), split) // the split still adds up to ۱۰۰…
        // …and each row says what is true at its edge, as MemberShareRow sets it.
        assertEquals(ltrFigure(">۹۹٪"), faShare(995.0 / 999, split[0]))
        assertEquals(ltrFigure("<۱٪"), faShare(4.0 / 999, split[1]))
        assertEquals("۴۰٪", faShare(0.4, 40))
    }

    @Test
    fun `only the month she is standing in says «این ماه»`() {
        val rows = listOf(entry(first, 100_000_000), entry(first + 1, -40_000_000))
        val now = monthReport(rows, year, month)

        val today = narrate(now, null, rows, null, current = true).joinToString(" ") { it.text }
        assertTrue(today.contains("این ماه"))

        val past = narrate(now, null, rows, null, current = false).joinToString(" ") { it.text }
        assertTrue("a past month must not call itself the current one", !past.contains("این ماه"))
        assertTrue("a past month has to name itself", past.contains("مرداد ۱۴۰۵"))
    }

    @Test
    fun `nothing is celebrated for being fewer toman`() {
        // Inflation makes a nominal fall meaningless. Every comparison the narrative draws has
        // to be a rate, a share, or a number of days — never an amount.
        val before = monthReport(
            listOf(entry(first - 31, 100_000_000), entry(first - 30, -90_000_000)),
            here.previous(),
        )
        val now = monthReport(
            listOf(entry(first, 40_000_000), entry(first + 1, -38_000_000)),
            year, month,
        )
        // Spending fell in Toman (90m to 38m) while the savings rate got worse (10% to 5%).
        assertTrue(now.spentRial < before.spentRial)
        assertTrue(now.savingsRate!! < before.savingsRate!!)
        val text = narrate(now, before, emptyList(), null, current = true).joinToString(" ") { it.text }
        assertTrue("a worse month must not be reported as an improvement", !text.contains("بهتر"))
        assertTrue(quietWins(now, before, null, current = true).isEmpty())
    }

    @Test
    fun `spending more than came in is said plainly, not as a negative percentage`() {
        // "minus twenty-nine percent of your income remained" is arithmetic read aloud.
        // Nothing remained; she spent more than came in, and that is what the line has to say.
        val rows = listOf(entry(first, 100_000_000), entry(first + 1, -129_000_000))
        val now = monthReport(rows, year, month)
        assertTrue(now.savingsRate!! < 0)
        val text = narrate(now, null, rows, null, current = true).first { it.text.contains("درآمد") }.text
        assertTrue("«$text» should not report a negative remainder", !text.contains("−"))
        assertTrue("«$text» should not report a negative remainder", !text.contains("-"))
        assertTrue("«$text» should say she overspent", text.contains("بیشتر از درآمدت"))
    }

    @Test
    fun `a win is a real outcome, never an app-opening`() {
        val before = monthReport(listOf(entry(first - 31, -5_000_000)), here.previous())
        val now = monthReport(
            listOf(entry(first, 100_000_000), entry(first + 1, -10_000_000)),
            year, month,
        )
        val wins = quietWins(now, before, bufferDays = 45, current = true)
        // Not «اولین ماهی که…»: the comparison behind that line reaches exactly one month back,
        // so it was a claim about a history it had never read.
        assertTrue(wins.none { it.text.contains("اولین") })
        assertTrue(wins.any { it.text.contains("درآمد این ماه از خرجت بیشتر شد") })
        assertTrue(wins.any { it.text.contains("یک ماه خرج") })
        assertTrue(wins.all { it.tone == Insight.Tone.GOOD })

        // The same month, read as history, names itself and claims nothing about the present.
        val past = quietWins(now, before, bufferDays = null, current = false)
        assertTrue(past.none { it.text.contains("این ماه") })
        assertTrue(past.any { it.text.contains("مرداد ۱۴۰۵") })

        // Her first month: no window before it to have had nothing left over.
        assertTrue(quietWins(now, null, bufferDays = null, current = true).isEmpty())
    }

    @Test
    fun `the review queue counts every open item, not a capped deck's worth`() {
        // This number is the tab badge. It used to be trimmed to twelve, which meant a real
        // backlog of sixty-seven read as twelve and never moved as she worked through it.
        val open = (1..40).map { entry(first, -it * 1_000_000L, review = true) }
        val settled = (1..5).map { entry(first, -1_000_000, review = false) }
        val excluded = listOf(
            entry(first, -999_000_000, review = true, transfer = true),
            entry(first, -998_000_000, review = true, duplicate = true),
        )
        val view = LedgerView(entries = open + settled + excluded)

        assertEquals(40, view.review.size)
        // Biggest first, so the deck opens on the ones worth her attention.
        assertEquals(40_000_000L, view.review.first().txn.amountRial)
        // A transfer and a hidden duplicate are bookkeeping; neither is a question for her.
        assertTrue(view.review.none { it.transfer || it.duplicate })
    }

    // ─────────────────────────── the report, assembled ───────────────────────────

    /** خرداد, تیر and مرداد, with a transfer and a duplicate that must not reach any figure. */
    // ─────────────────────────── categories she excludes ───────────────────────────

    @Test
    fun `an excluded category is in none of the figures`() {
        val entries = listOf(
            entry(first, -1_000_000L, category = "خواربار", categoryId = "cat_groceries"),
            entry(first + 1, -2_000_000L, category = "کافیس", categoryId = "cat_cafes"),
            entry(first + 2, 5_000_000L, category = "درآمد", categoryId = CAT_INCOME),
        )
        val report = periodReport(entries, ReportRange(here, here), excluded = setOf("cat_cafes"))
        assertEquals(1_000_000L, report.spentRial)
        assertEquals(5_000_000L, report.incomeRial)
        // Out of the count too: an excluded row is not a transaction this report saw.
        assertEquals(2, report.transactions)
        assertTrue(report.spendingByCategory.none { it.first == "کافیس" })
    }

    @Test
    fun `an excluded income category comes off that side the same way`() {
        val entries = listOf(
            entry(first, 5_000_000L, category = "حقوق", categoryId = "cat_salary"),
            entry(first + 1, 2_000_000L, category = "مامان", categoryId = "cat_mom"),
        )
        val report = periodReport(entries, ReportRange(here, here), excluded = setOf("cat_mom"))
        assertEquals(5_000_000L, report.incomeRial)
        assertTrue(report.incomeByCategory.none { it.first == "مامان" })
    }

    @Test
    fun `exclusion reaches the runway too`() {
        val today = first + 20
        val entries = (0 until 20L).flatMap { i ->
            listOf(
                entry(first + i, -2_000_000L, categoryId = "cat_a"),
                entry(first + i, -1_000_000L, category = "قهوه", categoryId = "cat_b"),
            )
        }
        // Twenty spending days of the 21 watched — today has nothing yet.
        assertEquals(7, bufferDays(entries, 20_000_000L, today))
        assertEquals(10, bufferDays(entries, 20_000_000L, today, excluded = setOf("cat_b")))
    }

    @Test
    fun `nothing excluded is the report unchanged`() {
        val entries = listOf(
            entry(first, -1_000_000L),
            entry(first + 1, 5_000_000L, category = "درآمد", categoryId = CAT_INCOME),
        )
        assertEquals(
            periodReport(entries, ReportRange(here, here)),
            periodReport(entries, ReportRange(here, here), excluded = emptySet()),
        )
        assertTrue(periodReport(entries, ReportRange(here, here)).excludedSpending.isEmpty())
        assertTrue(periodReport(entries, ReportRange(here, here)).excludedIncome.isEmpty())
    }

    @Test
    fun `what an exclusion holds out is stated apart, biggest first, and counted nowhere`() {
        val entries = listOf(
            entry(first, -1_000_000L, category = "خواربار", categoryId = "cat_groceries"),
            entry(first + 1, -2_000_000L, category = "کافیس", categoryId = "cat_cafes"),
            entry(first + 2, -6_000_000L, category = "سفر", categoryId = "cat_travel"),
            entry(first + 3, 5_000_000L, category = "درآمد", categoryId = CAT_INCOME),
            // A refund under an excluded spending category: held apart on the income side.
            entry(first + 4, 500_000L, category = "کافیس", categoryId = "cat_cafes"),
            // Outside the window: an excluded row from another month is nothing here either.
            entry(here.endDay, -9_000_000L, category = "کافیس", categoryId = "cat_cafes"),
        )
        val report = periodReport(
            entries,
            ReportRange(here, here),
            excluded = setOf("cat_cafes", "cat_travel"),
        )
        // The sides and the count are exactly what the exclusion tests above pin…
        assertEquals(1_000_000L, report.spentRial)
        assertEquals(5_000_000L, report.incomeRial)
        assertEquals(2, report.transactions)
        // …and the held-out money is still named, in Toman, on its own two sides.
        assertEquals(listOf("سفر" to 6_000_000L, "کافیس" to 2_000_000L), report.excludedSpending)
        assertEquals(listOf("کافیس" to 500_000L), report.excludedIncome)
    }

    // ─────────────────────────── one category, taken apart ───────────────────────────

    @Test
    fun `a category window holds its own rows, its share, and its months`() {
        val entries = listOf(
            entry(first, -3_000_000L, category = "خوراک", categoryId = "cat_food"),
            entry(first + 1, -1_000_000L, category = "خوراک", categoryId = "cat_food"),
            entry(first + 2, -6_000_000L, category = "خرید", categoryId = "cat_x"),
            // Same name, other side: an income row must not leak into a spending window.
            entry(first + 3, 2_000_000L, category = "خوراک", categoryId = "cat_food"),
            // Last month's خوراک: out of the window's rows, inside the trend.
            entry(first - 5, -5_000_000L, category = "خوراک", categoryId = "cat_food"),
        )
        val period = periodReport(entries, ReportRange(here, here))
        val window = categoryWindow(entries, "خوراک", income = false, ReportRange(here, here), period.spentRial)

        assertEquals(4_000_000L, window.totalRial)
        assertEquals(10_000_000L, window.sideRial)
        assertEquals(0.4, window.share!!, 1e-9)
        assertEquals(2, window.rows.size)
        // Newest first, and only this window's.
        assertEquals(first + 1, window.rows.first().txn.day)
        // Six months ending at the window's own, oldest first; last month's five million is there.
        assertEquals(6, window.trend.size)
        assertEquals(here, window.trend.last().first)
        assertEquals(4_000_000L, window.trend.last().second)
        assertEquals(5_000_000L, window.trend[4].second)
    }

    private fun threeMonths(): List<LedgerEntry> = listOf(
        entry(jalaliDay(1405, 3, 5), 60_000_000, category = "حقوق"),
        entry(jalaliDay(1405, 3, 8), -20_000_000, category = "خوراکی"),
        entry(jalaliDay(1405, 4, 10), 50_000_000, category = "حقوق"),
        entry(jalaliDay(1405, 4, 12), -20_000_000, category = "اجاره"),
        entry(first + 1, 100_000_000, category = "حقوق"),
        entry(first + 2, -40_000_000, category = "خوراکی"),
        entry(first + 3, -500_000_000, category = "خوراکی", transfer = true),
        entry(first + 4, -40_000_000, category = "خوراکی", duplicate = true),
    )

    @Test
    fun `the chart's months are the same arithmetic as the totals under them`() {
        val cash = buildCashFlow(threeMonths(), liquidRial = 0, today = first + 20, selected = here)
        assertEquals(listOf(ReportMonth(1405, 3), ReportMonth(1405, 4), here), cash.series.map { it.month })
        val selected = cash.series.first { it.month == cash.selected }
        assertEquals(cash.period.incomeRial, selected.incomeRial)
        assertEquals(cash.period.spentRial, selected.spentRial)
        // The transfer and the duplicate are gone from the bar as well as from the figure.
        assertEquals(100_000_000L, selected.incomeRial)
        assertEquals(40_000_000L, selected.spentRial)
    }

    @Test
    fun `she can reach every month the ledger has, and no month it does not`() {
        val rows = threeMonths()
        val today = first + 20

        val now = buildCashFlow(rows, 0, today, here)
        assertTrue(now.current)
        assertTrue(now.canGoBack)
        assertTrue("there is no month after this one", !now.canGoForward)

        val oldest = buildCashFlow(rows, 0, today, ReportMonth(1405, 3))
        assertTrue(!oldest.current)
        assertTrue("خرداد is the first month the ledger has", !oldest.canGoBack)
        assertTrue(oldest.canGoForward)

        // A month restored from a state older than the ledger it was chosen against reports as
        // now, rather than as an empty month she has no way to leave.
        assertEquals(here, buildCashFlow(rows, 0, today, ReportMonth(1399, 1)).selected)
    }

    @Test
    fun `a past month is never told what today's cash would cover`() {
        // Enough ordinary days for the runway to be computable at all, so its absence on the
        // historical report is a refusal rather than a shortage of history.
        val rows = threeMonths() + (0 until 20).map { entry(first + it, -1_000_000) }
        val today = first + 25

        val now = buildCashFlow(rows, liquidRial = 100_000_000, today = today, selected = here)
        assertNotNull(now.bufferDays)
        assertTrue(now.insights.any { it.text.contains("روز می‌رسه") })

        val past = buildCashFlow(rows, liquidRial = 100_000_000, today = today, selected = ReportMonth(1405, 4))
        assertTrue(!past.current)
        assertNull("today's balance is not تیر's runway", past.bufferDays)
        assertTrue(past.insights.isNotEmpty())
        assertTrue(past.insights.none { it.text.contains("روز می‌رسه") })
        assertTrue(past.insights.none { it.text.contains("این ماه") })
        assertTrue(past.wins.none { it.text.contains("این ماه") })
        assertTrue(past.insights.any { it.text.contains("تیر ۱۴۰۵") })
        // Every figure it does state is تیر's own.
        assertEquals(50_000_000L, past.period.incomeRial)
        assertEquals(20_000_000L, past.period.spentRial)
    }

    @Test
    fun `the queue of open items is asked about now and not in a past month`() {
        val rows = threeMonths() + entry(first + 6, -3_000_000, review = true)
        val today = first + 20
        assertTrue(
            buildCashFlow(rows, 0, today, here).insights
                .any { it.tone == Insight.Tone.ATTENTION },
        )
        // On a past report it would both cite a transaction from outside the month and ask her
        // to act on a screen she is reading as history.
        assertTrue(
            buildCashFlow(rows, 0, today, ReportMonth(1405, 4)).insights
                .none { it.tone == Insight.Tone.ATTENTION },
        )
    }

    // ─────────────────────────── longer windows ───────────────────────────

    /** A year and a month of months, each one earning and spending a little more than the last. */
    private fun aYear(): List<LedgerEntry> {
        val rows = mutableListOf<LedgerEntry>()
        for (back in 0..12) {
            val m = here.back(back)
            rows += entry(m.startDay + 1, 10_000_000L * (13 - back), category = "حقوق")
            rows += entry(m.startDay + 2, -4_000_000L * (13 - back), category = "خوراکی")
        }
        return rows
    }

    @Test
    fun `a window of months is the months added up, and nothing from outside them`() {
        val rows = aYear()
        val quarter = buildCashFlow(rows, 0, first + 20, here, ReportSpan.QUARTER)

        assertEquals(ReportRange(here.back(2), here), quarter.range)
        assertEquals(3, quarter.range.count)
        // مرداد, تیر and خرداد: 130 + 120 + 110 million in, and 40% of each back out.
        assertEquals(360_000_000L, quarter.period.incomeRial)
        assertEquals(144_000_000L, quarter.period.spentRial)
        // The same three months read one at a time have to add up to exactly that.
        val byMonth = (0..2).map { monthReport(rows, here.back(it)) }
        assertEquals(quarter.period.incomeRial, byMonth.sumOf { it.incomeRial })
        assertEquals(quarter.period.spentRial, byMonth.sumOf { it.spentRial })
        // And the category split is the window's own, not an average of three months' splits.
        assertEquals(listOf("خوراکی" to 144_000_000L), quarter.period.spendingByCategory)
        assertEquals(listOf("حقوق" to 360_000_000L), quarter.period.incomeByCategory)
    }

    @Test
    fun `a window is compared with the whole window before it`() {
        val rows = aYear()
        val quarter = buildCashFlow(rows, 0, first + 20, here, ReportSpan.QUARTER)
        // اردیبهشت, فروردین and اسفند — three months, not one, and none of them in the report.
        assertEquals(ReportRange(here.back(5), here.back(3)), quarter.previous.range)
        assertEquals(270_000_000L, quarter.previous.incomeRial)
        assertTrue(quarter.range.months.none { it in quarter.previous.range })
    }

    @Test
    fun `a length the ledger cannot fill is not offered, and not silently shortened`() {
        // Four months of ledger. «۶ ماه» over it would be a four-month report wearing a
        // six-month label, and its comparison would be against months that never existed.
        val rows = (0..3).map { entry(here.back(it).startDay + 1, -1_000_000) }
        val cash = buildCashFlow(rows, 0, first + 20, here, ReportSpan.HALF)

        assertEquals(listOf(ReportSpan.WEEK, ReportSpan.MONTH, ReportSpan.QUARTER), cash.spans)
        // Asked for six, given the longest it can actually answer rather than a mislabelled four.
        assertEquals(ReportSpan.QUARTER, cash.span)
        assertEquals(3, cash.range.count)

        val year = buildCashFlow(aYear(), 0, first + 20, here, ReportSpan.YEAR)
        assertEquals(ReportSpan.entries.toList(), year.spans)
        assertEquals(12, year.range.count)
    }

    @Test
    fun `a window at the start of the ledger is not compared with one nobody watched`() {
        // Exactly six months of ledger, read as two quarters: the older quarter is real, so the
        // comparison stands. Step the window one month back and half of *its* previous quarter
        // is before the ledger began — comparing against that is comparing against nothing.
        val rows = (0..5).map { entry(here.back(it).startDay + 1, -1_000_000) }
        val full = buildCashFlow(rows, 0, first + 20, here, ReportSpan.QUARTER)
        assertTrue(full.previous.transactions > 0)

        val stepped = buildCashFlow(rows, 0, first + 20, here.previous(), ReportSpan.QUARTER)
        assertEquals(3, stepped.range.count)
        // It still reports its own three months in full; it just declines the comparison.
        assertEquals(3, stepped.period.transactions)
        assertTrue(stepped.insights.none { it.text.contains("دورهٔ قبل") })
    }

    @Test
    fun `a window says its own name and never calls three months «این ماه»`() {
        val rows = aYear()
        val quarter = buildCashFlow(rows, 0, first + 20, here, ReportSpan.QUARTER)
        assertEquals("۳ ماه گذشته", quarter.range.recentFa)
        assertEquals("خرداد تا مرداد ۱۴۰۵", quarter.range.fa)

        val text = (quarter.insights + quarter.wins).joinToString(" ") { it.text }
        assertTrue(text.isNotBlank())
        assertTrue("three months are not «این ماه»", !text.contains("این ماه"))
        assertTrue(text.contains("۳ ماه گذشته"))
        // The comparison names a window, not a month, because that is what it reached back to.
        assertTrue(text.contains("دورهٔ قبل"))
        assertTrue("a window is never compared with «ماه قبل»", !text.contains("ماه قبل "))

        // A past window names its months at both ends, and one that crosses new year says both.
        val past = buildCashFlow(rows, 0, first + 20, ReportMonth(1405, 2), ReportSpan.QUARTER)
        assertEquals("اسفند ۱۴۰۴ تا اردیبهشت ۱۴۰۵", past.range.fa)
        assertTrue(past.insights.joinToString(" ") { it.text }.contains("اسفند ۱۴۰۴ تا اردیبهشت ۱۴۰۵"))
    }

    @Test
    fun `a single month is exactly the report it always was`() {
        // The whole point of the span defaulting to one month: nothing about the existing report
        // moved. Same figures, same six bars, same words.
        val rows = threeMonths()
        val cash = buildCashFlow(rows, 0, first + 20, here)

        assertEquals(ReportSpan.MONTH, cash.span)
        assertEquals(ReportRange(here, here), cash.range)
        assertEquals(monthReport(rows, here), cash.period)
        assertEquals(monthReport(rows, here.previous()), cash.previous)
        // One month still reaches back exactly one month, and still calls it «ماه قبل».
        val text = cash.insights.joinToString(" ") { it.text }
        assertTrue(text.contains("ماه قبل"))
        assertTrue(!text.contains("دورهٔ قبل"))
    }

    @Test
    fun `the chart keeps six months of context under a shorter window, and grows for a longer one`() {
        val rows = aYear()
        // Three months read against the six around them: the bars are still context, and the
        // window is a stretch of them rather than the whole chart.
        val quarter = buildCashFlow(rows, 0, first + 20, here, ReportSpan.QUARTER)
        assertEquals(6, quarter.series.size)
        assertEquals(3, quarter.series.count { it.month in quarter.range })
        assertEquals(here, quarter.series.last().month)

        val year = buildCashFlow(rows, 0, first + 20, here, ReportSpan.YEAR)
        assertEquals(12, year.series.size)
        assertTrue(year.series.all { it.month in year.range })
        // Every bar is one month of the window, so they add up to the figures above them.
        assertEquals(year.period.incomeRial, year.series.sumOf { it.incomeRial })
        assertEquals(year.period.spentRial, year.series.sumOf { it.spentRial })
    }

    @Test
    fun `stepping the window moves it one month, not one window`() {
        val rows = aYear()
        val year = buildCashFlow(rows, 0, first + 20, here.previous(), ReportSpan.YEAR)
        assertEquals(ReportRange(here.back(12), here.previous()), year.range)
        assertTrue(!year.current)
        assertTrue(year.canGoForward)
    }

    @Test
    fun `a range cannot run backwards`() {
        var refused = false
        runCatching { ReportRange(here, here.previous()) }.onFailure { refused = true }
        assertTrue("a window ending before it starts is not a window", refused)
    }

    @Test
    fun `the home story is still the month she is standing in`() {
        val rows = threeMonths()
        val story = buildStory(rows, liquidRial = 0, today = first + 20)
        assertEquals(here, story.month.month)
        assertEquals(100_000_000L, story.month.incomeRial)
        assertEquals(40_000_000L, story.month.spentRial)
        assertEquals(60_000_000L, story.month.netRial)
        assertEquals(ReportMonth(1405, 4), story.previous.month)
        // The home screen is always the present tense, so nothing on it names the month it is
        // describing — that is what «این ماه» means and what a dated line would contradict.
        assertTrue(story.insights.isNotEmpty())
        assertTrue(story.insights.none { it.text.contains("مرداد ۱۴۰۵") })
    }

    // ─────────────────────────── «۱ هفته» ───────────────────────────

    @Test
    fun `«۱ هفته» reads one whole week and compares it with the whole week before`() {
        val today = first + 20
        val week = weekStart(today)
        val rows = listOf(
            entry(week - 7, -40_000_000), // the whole of last week…
            entry(week - 1, -10_000_000), // …through its own جمعه
            entry(week, 60_000_000),
            entry(today, -30_000_000),
        )
        val cash = buildCashFlow(rows, 0, today, here, ReportSpan.WEEK)

        assertEquals(ReportSpan.WEEK, cash.span)
        assertEquals(week, cash.range.startDay)
        assertEquals(week + 7, cash.range.endDay)
        assertTrue(cash.current)
        assertEquals(60_000_000L, cash.period.incomeRial)
        assertEquals(30_000_000L, cash.period.spentRial)
        // Both of last week's days, and neither of this week's.
        assertEquals(50_000_000L, cash.previous.spentRial)
        assertTrue("this week has no week after it", !cash.canGoForward)
        assertTrue(cash.canGoBack)
        // The words are the week's, not a month's.
        val text = (cash.insights + cash.wins).joinToString(" ") { it.text }
        assertTrue(text.contains("این هفته"))
        assertTrue(!text.contains("این ماه"))
    }

    @Test
    fun `a week anchor lands on that week, and the walk stops at the ledger's first`() {
        val today = first + 20
        val week = weekStart(today)
        val rows = listOf(
            entry(week - 14, -10_000_000),
            entry(today, -30_000_000),
        )
        val past = buildCashFlow(rows, 0, today, here, ReportSpan.WEEK, anchorDay = week - 14)
        assertEquals(week - 14, past.range.startDay)
        assertTrue(!past.current)
        assertTrue("the ledger's first week has nothing before it", !past.canGoBack)
        assertTrue(past.canGoForward)
        // No comparison against a week nobody watched.
        assertTrue(past.insights.none { it.text.contains("هفتهٔ قبل") })

        // An anchor restored from after today cannot open a future week.
        val future = buildCashFlow(rows, 0, today, here, ReportSpan.WEEK, anchorDay = today + 40)
        assertEquals(week, future.range.startDay)
    }

    @Test
    fun `the weekly chart lines up the recent weeks and none from before the ledger`() {
        val today = first + 20
        val week = weekStart(today)
        val rows = listOf(
            entry(week - 7, -10_000_000),
            entry(week, -20_000_000),
        )
        val cash = buildCashFlow(rows, 0, today, here, ReportSpan.WEEK)
        // Two watched weeks, not six bars three of which nobody recorded.
        assertEquals(listOf(week - 7, week), cash.series.map { it.range.startDay })
        assertTrue(cash.series.all { it.range.week != null })
        // And the window's own bar is the same arithmetic as the figures above it.
        assertEquals(cash.period, cash.series.last())
    }

    @Test
    fun `«۱ هفته» is offered however young the ledger is`() {
        val rows = listOf(entry(first + 20, -1_000_000))
        val cash = buildCashFlow(rows, 0, first + 20, here)
        assertEquals(listOf(ReportSpan.WEEK, ReportSpan.MONTH), cash.spans)
    }

    @Test
    fun `a week names its two ends, and says the month and year once where it can`() {
        // Inside one month: «۳ تا ۹ شهریور ۱۴۰۵».
        val inside = weekRange(jalaliDay(1405, 6, 3))
        assertEquals("۳ تا ۹ شهریور ۱۴۰۵", inside.fa)
        assertEquals("این هفته", inside.recentFa)
        assertEquals("هفتهٔ قبل", inside.beforeFa)
        assertEquals(inside.startDay - 7, inside.before().startDay)

        // Across a month: the month said for each end, the year once.
        assertEquals("۲۹ شهریور تا ۴ مهر ۱۴۰۵", weekRange(jalaliDay(1405, 6, 29)).fa)

        // Across نوروز: nothing shared, so both ends say themselves in full.
        val esfand = jalaliMonthLength(1404, 12)
        val cross = weekRange(jalaliDay(1404, 12, esfand - 2))
        assertEquals(
            "${faNumber((esfand - 2).toDouble())} اسفند ۱۴۰۴ تا ۴ فروردین ۱۴۰۵",
            cross.fa,
        )
    }

    @Test
    fun `member shares split the window by owner, through the same gates as the report`() {
        val range = ReportRange(here, here)
        val rows = listOf(
            entry(first, -30_000_000, ownerId = "a", ownerName = "ندا"),
            entry(first + 1, -10_000_000, ownerId = "b", ownerName = "امیر"),
            entry(first + 2, 50_000_000, ownerId = "b", ownerName = "امیر"),
            // Excluded rides the same gate as the report cards, so it counts in nobody's rows.
            entry(first + 3, -99_000_000, category = "قرض", categoryId = CAT_LOAN, ownerId = "a", ownerName = "ندا"),
            // Outside the window: next month's row must not reach back into this one.
            entry(here.endDay, -70_000_000, ownerId = "b", ownerName = "امیر"),
        )
        val shares = memberShares(rows, range, countPassThrough = true, excluded = setOf(CAT_LOAN))
        assertEquals(listOf("ندا", "امیر"), shares.map { it.name })
        assertEquals(30_000_000L, shares[0].spentRial)
        assertEquals(0L, shares[0].incomeRial)
        assertEquals(10_000_000L, shares[1].spentRial)
        assertEquals(50_000_000L, shares[1].incomeRial)

        // The pass-through switch off keeps the قرض out of the sides without her excluding it.
        val held = memberShares(rows, range, countPassThrough = false)
        assertEquals(30_000_000L, held.first { it.id == "a" }.spentRial)

        // One owner is no comparison: the section stays away from an unshared ledger.
        assertTrue(memberShares(rows.filter { it.ownerMemberId == "a" }, range).isEmpty())
    }

    @Test
    fun `a member's window holds the rows behind their own bar, and only those`() {
        val range = ReportRange(here, here)
        val rows = listOf(
            entry(first, -30_000_000, ownerId = "b", ownerName = "امیر"),
            entry(first + 1, -10_000_000, ownerId = "b", ownerName = "امیر"),
            entry(first + 2, 50_000_000, ownerId = "b", ownerName = "امیر"),
            entry(first + 3, -20_000_000, ownerId = "a", ownerName = "ندا"),
            entry(first + 4, -99_000_000, category = "قرض", categoryId = CAT_LOAN, ownerId = "b", ownerName = "امیر"),
            entry(here.endDay, -70_000_000, ownerId = "b", ownerName = "امیر"),
        )
        val shares = memberShares(rows, range)
        val amir = shares.first { it.id == "b" }

        // The sheet's figure is the bar's figure: same rows, same gates, nobody else's.
        val spent = memberWindow(rows, amir, income = false, range, sideRial = amir.spentRial)
        assertEquals(amir.spentRial, spent.totalRial)
        assertEquals(listOf(-10_000_000L, -30_000_000L), spent.rows.map { it.txn.signedRial })

        // The other side of the same member, and the قرض the switch is holding out of both.
        val earned = memberWindow(rows, amir, income = true, range, sideRial = amir.incomeRial)
        assertEquals(amir.incomeRial, earned.totalRial)
        assertTrue(spent.rows.none { it.categoryId == CAT_LOAN })
        assertEquals(
            memberShares(rows, range, countPassThrough = true).first { it.id == "b" }.spentRial,
            memberWindow(rows, amir, income = false, range, 0L, countPassThrough = true).totalRial,
        )

        // And a category she excluded from the report is out of her members' sheets too.
        val without = memberWindow(rows, amir, income = false, range, 0L, excluded = setOf("cat_x"))
        assertEquals(0L, without.totalRial)
    }

    @Test
    fun `a member's sheet groups their own rows by category, biggest first`() {
        val range = ReportRange(here, here)
        val rows = listOf(
            entry(first, -30_000_000, category = "خوراک", categoryId = "cat_food", ownerId = "b", ownerName = "امیر"),
            entry(first + 1, -10_000_000, category = "سفر", categoryId = "cat_travel", ownerId = "b", ownerName = "امیر"),
            entry(first + 2, -5_000_000, category = "خوراک", categoryId = "cat_food", ownerId = "b", ownerName = "امیر"),
            // Somebody else's خوراک must not leak into his answer.
            entry(first + 3, -80_000_000, category = "خوراک", categoryId = "cat_food", ownerId = "a", ownerName = "ندا"),
            // His income, off the spending sheet.
            entry(first + 4, 50_000_000, category = "حقوق", categoryId = "cat_salary", ownerId = "b", ownerName = "امیر"),
        )
        val amir = memberShares(rows, range).first { it.id == "b" }

        val spent = memberWindow(rows, amir, income = false, range, sideRial = amir.spentRial)
        // The breakdown is the very rows the sheet lists, asked «کجا؟»: his categories, biggest
        // first, adding up to the figure on the bar that opened the sheet.
        assertEquals(listOf("خوراک" to 35_000_000L, "سفر" to 10_000_000L), spent.breakdown)
        assertEquals(spent.totalRial, spent.breakdown.sumOf { it.second })

        val earned = memberWindow(rows, amir, income = true, range, sideRial = amir.incomeRial)
        assertEquals(listOf("حقوق" to 50_000_000L), earned.breakdown)

        // A category's own sheet has no list to give: its rows are all the one category.
        val food = categoryWindow(rows, "خوراک", income = false, range, sideRial = 0L)
        assertTrue(food.breakdown.isEmpty())
    }

    @Test
    fun `a category's sheet splits its figure by member, in whole percents that make 100`() {
        val range = ReportRange(here, here)
        fun food(day: Long, signed: Long, id: String, name: String, transfer: Boolean = false, duplicate: Boolean = false) =
            entry(day, signed, category = "خوراک", categoryId = "cat_food", transfer = transfer, duplicate = duplicate,
                ownerId = id, ownerName = name)
        val rows = listOf(
            food(first, -4_000_000, "a", "سهیل"),
            food(first + 1, -2_000_000, "b", "فاطمه"),
            food(first + 2, -4_000_000, "b", "فاطمه"),
            // Neither a transfer nor a duplicate is anybody's spending.
            food(first + 3, -50_000_000, "a", "سهیل", transfer = true),
            food(first + 4, -4_000_000, "a", "سهیل", duplicate = true),
        )
        val window = categoryWindow(rows, "خوراک", income = false, range, sideRial = 0L)
        val parts = memberParts(window.rows)
        assertEquals(listOf("فاطمه" to 60, "سهیل" to 40), parts.map { it.name to it.percent })
        assertEquals(window.totalRial, parts.sumOf { it.rial })

        // The dollars the sheet sets under the total and each part, at the window's rate and
        // truncated: ۶۰۰ هزار تومن at ۷۰ هزار is $8.57, said «$۸»; the ۱ میلیون total is «$۱۴».
        // With no rate, or a zero one, there is nothing to say — never «$۰».
        val rate = 70_000.0
        assertEquals(faUsd(8.0), faUsd(usdOf(tomanOf(parts[0].rial), rate)!!))
        assertEquals(faUsd(14.0), faUsd(usdOf(tomanOf(window.totalRial), rate)!!))
        assertNull(usdOf(tomanOf(parts[0].rial), null))
        assertNull(usdOf(tomanOf(parts[0].rial), 0.0))

        // Truncated, then the leftover points to the largest remainders: never ۳۳ + ۳۳ + ۳۳.
        assertEquals(listOf(34, 33, 33), wholePercents(listOf(1L, 1L, 1L)))
        assertEquals(listOf(67, 33), wholePercents(listOf(2L, 1L)))
        assertEquals(listOf(50, 50), wholePercents(listOf(1_005L, 995L)))
        assertEquals(listOf(99, 1), wholePercents(listOf(995L, 5L)))
        assertEquals(listOf(100, 0), wholePercents(listOf(7L, 0L)))
        assertEquals(listOf(0, 0), wholePercents(listOf(0L, 0L)))
        for (split in listOf(listOf(3L, 3L, 3L, 1L), listOf(1L, 2L, 3L, 4L, 5L, 6L), listOf(999_999L, 1L))) {
            assertEquals(100, wholePercents(split).sum())
        }

        // A row whose member was removed still counts, under a name that says so.
        assertEquals("عضو قبلی", memberParts(listOf(food(first, -1_000, "c", ""))).single().name)
    }

    @Test
    fun `a category's sheet adds its rows up note by note`() {
        val range = ReportRange(here, here)
        fun food(day: Long, signed: Long, note: String) =
            entry(day, signed, category = "خوراک", categoryId = "cat_food").copy(note = note)
        val rows = listOf(
            food(first, -1_000_000, "شیر"),
            food(first + 1, -1_200_000, "شير"),
            food(first + 2, -300_000, "شیر "),
            food(first + 3, -500_000, "نان"),
            food(first + 4, -500_000, "نان"),
            food(first + 5, -600_000, "نان"),
            food(first + 6, -9_000_000, ""),
        )
        val window = categoryWindow(rows, "خوراک", income = false, range, sideRial = 0L)

        // One «شیر» however it was typed, biggest first with the counts, the rows without a note
        // last however big, and every line together is the figure on the sheet.
        val byNote = noteTotals(window.rows)
        assertEquals(
            listOf(NoteTotal("شیر", 2_500_000, 3), NoteTotal("نان", 1_600_000, 3), NoteTotal("", 9_000_000, 1)),
            byNote,
        )
        assertEquals(window.totalRial, byNote.sumOf { it.rial })
        assertEquals("نان (۳ بار)", byNote[1].fa)
        assertEquals("بدون یادداشت (۱ بار)", byNote[2].fa)

        // Nothing to tell apart, nothing to list: no notes, or the one note on every row.
        assertTrue(noteTotals(rows.map { it.copy(note = "") }).isEmpty())
        assertTrue(noteTotals(rows.map { it.copy(note = "شیر") }).isEmpty())
    }

    private fun at(e: LedgerEntry, hour: Int) = e.copy(txn = e.txn.copy(at = e.txn.at + hour * 3_600_000L))

    @Test
    fun `the rhythm counts purchases per weekday occurrence, over the report's own window`() {
        // A whole quarter ending on a جمعه, one purchase every noon and two more every پنج‌شنبه evening.
        val range = ReportRange(ReportMonth(1405, 4), ReportMonth(1405, 6))
        val today = range.endDay - 1
        val rows = (range.startDay..today).flatMap { day ->
            listOf(at(entry(day, -10_000), 12)) +
                if (day - weekStart(day) == 5L) listOf(at(entry(day, -10_000), 19), at(entry(day, -10_000), 20)) else emptyList()
        }
        val r = spendRhythm(rows, range, today, mineId = "")!!
        assertEquals(5, r.busiestDay)
        assertEquals(3.0, r.dayRatio, 1e-9)
        assertEquals(4, r.busiestBlock) // 12:00–15:00, every day
        assertEquals(2.0, r.grid[5][6], 1e-9) // two per پنج‌شنبه in 18:00–21:00
        // A lent sum is no purchase unless the switch counts it, and a week is no habit.
        assertNull(spendRhythm(rows.map { it.copy(categoryId = CAT_LOAN) }, range, today, ""))
        assertNull(spendRhythm(rows, weekRange(weekStart(today)), today, ""))
    }

    @Test
    fun `the running خرج adds up day by day to the card's own figure, against the whole month before`() {
        val mehr = ReportMonth(1405, 7)
        val range = ReportRange(mehr, mehr)
        val today = mehr.startDay + 9 // ۱۰ مهر
        val rows = listOf(
            entry(mehr.startDay, -3_000), entry(mehr.startDay + 4, -2_000), entry(mehr.startDay + 4, 9_000),
            loan(mehr.startDay + 5, -50_000), entry(mehr.startDay + 6, -1_000, transfer = true),
            entry(mehr.previous().startDay, -4_000), entry(mehr.previous().endDay - 1, -6_000),
        )
        val run = runningSpend(rows, range, today, watchedBefore = true)
        // Ten days lived of thirty; income, a قرض and a transfer move none of it.
        assertEquals(listOf(3_000L, 3_000, 3_000, 3_000, 5_000, 5_000, 5_000, 5_000, 5_000, 5_000), run.current)
        assertEquals(periodReport(rows, range).spentRial, run.current.last())
        assertEquals(30, run.days)
        assertEquals(31, run.previous.size) // شهریور, whole
        assertEquals(listOf(4_000L, 10_000L), listOf(run.previous.first(), run.previous.last()))
        // A month the ledger did not watch whole is no pace to read against.
        assertTrue(runningSpend(rows, range, today, watchedBefore = false).previous.isEmpty())
        // The قرض counts once the report has been asked to count it.
        assertEquals(55_000L, runningSpend(rows, range, today, true, countPassThrough = true).current.last())
    }

    @Test
    fun `income in dollars is the month against the mean of the ones before it, each at its own rate`() {
        val mehr = ReportMonth(1405, 7)
        val months = (4 downTo 0).map { mehr.back(it) } // خرداد … مهر
        // 40M Toman a month for four months at 100k a dollar ($400), then 44M in مهر at 110k ($400).
        val rows = months.map { m -> entry(m.startDay + 2, if (m == mehr) 440_000_000L else 400_000_000L) }
        val rates = months.associate { m -> (m.startDay + 2) to if (m == mehr) 110_000.0 else 100_000.0 }
        val line = incomeInDollars(rows, mehr, rates)!!
        assertEquals("درآمد مهر ۴۰۰ دلار بود؛ مثل میانگین ۴ ماه قبلش.", line.text)
        // The raise the Toman figure shows, read against a dollar that moved more.
        val worse = rates + ((mehr.startDay + 2) to 125_000.0)
        assertTrue(incomeInDollars(rows, mehr, worse)!!.text.endsWith("۱۲٪ کمتر از میانگین ۴ ماه قبلش."))
        // One earlier month is no mean to compare against.
        assertNull(incomeInDollars(rows.takeLast(2), mehr, rates))
    }

    // ─────────────── every figure opens the rows it is the sum of ───────────────

    private val ghost = "cat_food_old"
    private val gift = "cat_gift"

    /**
     * One household month with everything the report has a rule about in it: two members, a split
     * receipt, a transfer, a duplicate, a balance message, a قرض, a category set aside, a category
     * remade under an old one's name, and a row either side of both ends of the month.
     */
    private fun household(): List<LedgerEntry> {
        fun of(day: Long, signed: Long?, name: String, id: String, who: String, transfer: Boolean = false, duplicate: Boolean = false) =
            entry(day, signed, category = name, categoryId = id, transfer = transfer, duplicate = duplicate,
                ownerId = who, ownerName = if (who == "a") "ندا" else "امیر")
        val last = here.endDay - 1
        return listOf(
            of(first, 100_000_000, "حقوق", "cat_salary", "a"),
            of(first + 3, 20_000_000, "فروش", "cat_sale", "b"),
            of(first, -30_000_000, "خوراک", "cat_food", "a"),
            of(first, -5_000_000, "خوراک", "cat_food", "b"),
            of(first + 1, -10_000_000, "سفر", "cat_travel", "b"),
            // One receipt, two things bought: each part under its own category, nowhere twice.
            of(first + 2, -12_000_000, "خوراک", "cat_food", "a").copy(
                split = listOf(SplitPart("cat_food", "خوراک", 8_000_000), SplitPart("cat_travel", "سفر", 4_000_000)),
            ),
            of(first + 1, -500_000_000, "خرید", "cat_x", "a", transfer = true),
            of(first + 2, -7_000_000, "خوراک", "cat_food", "a", duplicate = true),
            of(first + 2, null, "خرید", "cat_x", "a"),
            of(first + 2, -40_000_000, "قرض", CAT_LOAN, "b"),
            // Set aside from the report: counted nowhere, stated apart.
            of(first + 1, -9_000_000, "هدیه", gift, "a"),
            of(first + 4, 3_000_000, "هدیه", gift, "b"),
            // «خوراک» again, under the id of a category she archived and set aside.
            of(first + 4, -2_000_000, "خوراک", ghost, "a"),
            // The month's two ends, and the day past each of them.
            of(last, -6_000_000, "سفر", "cat_travel", "a"),
            of(first - 1, -1_000_000, "خوراک", "cat_food", "a"),
            of(here.endDay, -2_000_000, "خوراک", "cat_food", "b"),
        )
    }

    private fun sum(rows: List<LedgerEntry>) = rows.sumOf { kotlin.math.abs(it.txn.signedRial!!) }

    /** The window's figure and its rows are one number, and the rows are the report's own. */
    private fun assertAddsUp(figure: Long, window: CategoryWindow, range: ReportRange) {
        assertEquals(figure, window.totalRial)
        assertEquals(figure, sum(window.rows))
        assertTrue(window.rows.none { it.transfer || it.duplicate })
        assertTrue(window.rows.all { it.txn.day in range })
    }

    @Test
    fun `درآمد and خرج each open the rows they are the sum of`() {
        val rows = household()
        val range = ReportRange(here, here)
        val excluded = setOf(gift, ghost)
        for (pass in listOf(false, true)) {
            val period = periodReport(rows, range, pass, excluded)
            val income = sideWindow(rows, income = true, range, pass, excluded)
            val spent = sideWindow(rows, income = false, range, pass, excluded)
            assertAddsUp(period.incomeRial, income, range)
            assertAddsUp(period.spentRial, spent, range)
            // The قرض is in the list exactly when it is in the figure.
            assertEquals(pass, spent.rows.any { it.categoryId == CAT_LOAN })
            // Nothing she set aside, and the split receipt as its two parts.
            assertTrue((income.rows + spent.rows).none { it.categoryId in excluded })
            assertEquals(listOf(8_000_000L, 4_000_000L), spent.rows.filter { it.txn.day == first + 2 && it.categoryId != CAT_LOAN }.map { it.txn.amountRial })
        }
        // By hand, once: 30 + 5 + 10 + 8 + 4 + 6, and the two incomes.
        assertEquals(63_000_000L, sideWindow(rows, income = false, range, excluded = excluded).totalRial)
        assertEquals(120_000_000L, sideWindow(rows, income = true, range, excluded = excluded).totalRial)
    }

    @Test
    fun `a month's list stops at the month's own two ends`() {
        val rows = household()
        val range = ReportRange(here, here)
        val days = sideWindow(rows, income = false, range, countPassThrough = true).rows.map { it.txn.day }
        assertTrue(first in days && here.endDay - 1 in days)
        assertTrue(first - 1 !in days && here.endDay !in days)
        // The day before belongs to the month before, and opens there.
        assertEquals(listOf(first - 1), sideWindow(rows, income = false, range.before()).rows.map { it.txn.day })
    }

    @Test
    fun `each category row opens its own counted rows, and a set-aside one only what was set aside`() {
        val rows = household()
        val range = ReportRange(here, here)
        val excluded = setOf(gift, ghost)
        val period = periodReport(rows, range, countPassThrough = true, excluded = excluded)
        assertTrue(period.spendingByCategory.isNotEmpty() && period.incomeByCategory.isNotEmpty())
        for ((name, rial) in period.spendingByCategory) {
            assertAddsUp(rial, reportCategoryWindow(rows, name, income = false, range, period.spentRial, true, excluded), range)
        }
        for ((name, rial) in period.incomeByCategory) {
            assertAddsUp(rial, reportCategoryWindow(rows, name, income = true, range, period.incomeRial, true, excluded), range)
        }
        // «خوراک» is on both lists: 43 counted, and the 2 under the archived id held apart. By name
        // alone the two would open as one sheet of 45.
        assertEquals(listOf("هدیه" to 9_000_000L, "خوراک" to 2_000_000L), period.excludedSpending)
        for ((name, rial) in period.excludedSpending) {
            val aside = reportCategoryWindow(rows, name, income = false, range, 0L, excluded = excluded, aside = true)
            assertAddsUp(rial, aside, range)
            assertTrue(aside.rows.all { it.categoryId in excluded })
        }
        for ((name, rial) in period.excludedIncome) {
            assertAddsUp(rial, reportCategoryWindow(rows, name, income = true, range, 0L, excluded = excluded, aside = true), range)
        }
        assertEquals(43_000_000L, period.spendingByCategory.first { it.first == "خوراک" }.second)
    }

    @Test
    fun `each member's share opens their own rows, and together they are the household's`() {
        val rows = household()
        val range = ReportRange(here, here)
        val excluded = setOf(gift, ghost)
        val period = periodReport(rows, range, countPassThrough = true, excluded = excluded)
        val members = memberShares(rows, range, countPassThrough = true, excluded = excluded)
        assertEquals(2, members.size)
        for (member in members) {
            val spent = memberWindow(rows, member, income = false, range, 0L, true, excluded)
            val earned = memberWindow(rows, member, income = true, range, 0L, true, excluded)
            assertAddsUp(member.spentRial, spent, range)
            assertAddsUp(member.incomeRial, earned, range)
            assertTrue((spent.rows + earned.rows).all { it.ownerMemberId == member.id })
            // Her own ledger read alone is the same figure: own scope is the member's rows.
            val own = scopedTo(rows, member.id, shared = false)
            assertEquals(member.spentRial, sideWindow(own, income = false, range, true, excluded).totalRial)
            assertEquals(member.spentRial, periodReport(own, range, true, excluded).spentRial)
        }
        assertEquals(period.spentRial, members.sumOf { it.spentRial })
        assertEquals(period.incomeRial, members.sumOf { it.incomeRial })
    }

    @Test
    fun `a day of خرج روز به روز opens that day's rows`() {
        val rows = household()
        val range = ReportRange(here, here)
        val excluded = setOf(gift, ghost)
        val today = here.endDay - 1
        for (pass in listOf(false, true)) {
            val run = runningSpend(rows, range, today, watchedBefore = false, pass, excluded).current
            var total = 0L
            for (i in run.indices) {
                // The figure the chart reads on that day: the running line's own step.
                val figure = run[i] - (run.getOrNull(i - 1) ?: 0L)
                val day = sideWindow(rows, income = false, range, pass, excluded, day = range.startDay + i)
                assertAddsUp(figure, day, range)
                assertTrue(day.rows.all { it.txn.day == range.startDay + i })
                total += day.totalRial
            }
            assertEquals(periodReport(rows, range, pass, excluded).spentRial, total)
        }
        // And a day nothing was spent on says so, in words.
        val quiet = sideWindow(rows, income = false, range, excluded = excluded, day = first + 10)
        assertTrue(quiet.rows.isEmpty())
        assertEquals("${faWeekdayDate(first + 10)} خرجی ثبت نشده.", quiet.emptyFa)
    }

    @Test
    fun `a window with no income says so instead of listing nothing`() {
        val range = ReportRange(here, here)
        val window = sideWindow(listOf(entry(first, -4_000_000)), income = true, range)
        assertEquals(0L, window.totalRial)
        assertTrue(window.rows.isEmpty())
        assertEquals("در مرداد ۱۴۰۵ درآمدی ثبت نشده.", window.emptyFa)
        assertEquals("مرداد ۱۴۰۵", window.whenFa)
        assertEquals("در مرداد ۱۴۰۵ خرجی ثبت نشده.", sideWindow(emptyList(), income = false, range).emptyFa)
    }

    @Test
    fun `every length of window, and one she stepped back to, opens what its card states`() {
        // Fourteen months of ledger, so «۱ سال» fits both at today and one month back.
        val rows = (0..13).flatMap { back ->
            val month = here.back(back)
            listOf(
                entry(month.startDay, 10_000_000L * (back + 1), category = "حقوق", categoryId = "cat_salary"),
                entry(month.startDay + 3, -1_000_000L * (back + 1), category = "خوراک", categoryId = "cat_food"),
                entry(month.endDay - 1, -500_000L * (back + 2), category = "سفر", categoryId = "cat_travel"),
                entry(month.startDay + 5, -9_000_000, category = "هدیه", categoryId = gift),
            )
        }
        val today = first + 12
        val excluded = setOf(gift)
        for (span in ReportSpan.entries) {
            for (selected in listOf(here, here.previous())) {
                val anchor = if (selected == here) today else selected.startDay + 12
                val cash = buildCashFlow(rows, 0L, today, selected, span, countPassThrough = true, excluded = excluded, anchorDay = anchor)
                assertEquals(span, cash.span)
                val period = cash.period
                assertTrue(period.spentRial > 0L || span == ReportSpan.WEEK)
                assertAddsUp(period.incomeRial, sideWindow(rows, true, cash.range, period.countedPassThrough, excluded), cash.range)
                assertAddsUp(period.spentRial, sideWindow(rows, false, cash.range, period.countedPassThrough, excluded), cash.range)
                for ((name, rial) in period.spendingByCategory) {
                    assertAddsUp(rial, reportCategoryWindow(rows, name, false, cash.range, period.spentRial, true, excluded), cash.range)
                }
                for ((name, rial) in period.excludedSpending) {
                    assertAddsUp(rial, reportCategoryWindow(rows, name, false, cash.range, 0L, excluded = excluded, aside = true), cash.range)
                }
            }
        }
    }
}
