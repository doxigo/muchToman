package com.doxigo.muchtoman

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * «این ماه»'s split: income so far, cut into spent so far, the dues left to the Jalali month's end,
 * and what is left — and the words for what the parts cannot say.
 */
class MonthLeftTest {

    /** ۱۵ مهر ۱۴۰۵ — مهر runs ۱ to ۳۰. */
    private val today = jalaliDay(1405, 7, 15)

    private fun plan(id: String, start: Long, count: Int? = 3, payment: Long = 10_000_000, name: String = "گوشی") = Goal(
        id = id, nameFa = name, targetRial = payment, kind = GoalKind.INSTALLMENT, period = GoalPeriod.MONTH,
        startsOn = start, endsOn = count?.let { jalaliMonthsAfter(start, it - 1) }, createdAt = 0, updatedAt = 0,
    )

    private fun progress(plan: Goal, paid: Long = 0, rates: Map<String, Double> = emptyMap()) = installmentProgress(
        plan, if (paid > 0) mapOf("s:1:0" to InstallmentLink(plan.id, paid)) else emptyMap(), emptyList(), today, rates = rates,
    )

    private fun cheque(id: String, day: Long, rial: Long = 50_000_000) = newCheque(id, "", rial, day, "MELLAT", now = 0)!!

    /** Each part as «label amount share», the way a row reads. */
    private fun rows(split: MonthSplit) = split.parts.map { "${it.label} ${faCompact(tomanOf(it.rial))} ${it.share}" }

    @Test
    fun `a due gone by earlier this month still counts, and a paid one does not`() {
        val phone = plan("phone", jalaliDay(1405, 7, 5))
        val early = cheque("early", jalaliDay(1405, 7, 3))
        val left = monthLeft(100_000_000, 20_000_000, listOf(progress(phone)), listOf(early), today)
        assertEquals(10_000_000L + 50_000_000L, left.duesRial)
        assertEquals(20_000_000L, left.leftRial)
        assertEquals(listOf("قسط", "چک"), left.kinds)
        val split = monthSplit(left)
        assertEquals(
            listOf("خرج تا امروز ۲ میلیون ۲۰٪", "قسط و چک تا آخر ماه ۶ میلیون ۶۰٪", "می‌مونه ۲ میلیون ۲۰٪"),
            rows(split),
        )
        assertEquals(listOf(IncomePart.Kind.SPENT, IncomePart.Kind.DUES, IncomePart.Kind.LEFT), split.parts.map { it.kind })
        assertNull(split.incomeEnds)
        assertNull(split.note)
        assertEquals(
            "درآمد ۱۰ میلیون تومان؛ خرج تا امروز ۲ میلیون تومان، ۲۰٪؛ " +
                "قسط و چک تا آخر ماه ۶ میلیون تومان، ۶۰٪؛ می‌مونه ۲ میلیون تومان، ۲۰٪.",
            monthSplitFa(split),
        )

        // Paid: the link covers this month's payment, and the cheque was marked passed.
        val paid = monthLeft(
            100_000_000, 20_000_000, listOf(progress(phone, paid = 10_000_000)),
            listOf(early.copy(endsOn = jalaliDay(1405, 7, 3))), today,
        )
        assertEquals(0L, paid.duesRial)
        assertEquals(80_000_000L, paid.leftRial)
        // Nothing due: what is left is left now, «مونده», not «می‌مونه».
        assertEquals(listOf("خرج تا امروز ۲ میلیون ۲۰٪", "مونده ۸ میلیون ۸۰٪"), rows(monthSplit(paid)))

        // Half a Toman payment made is half off.
        assertEquals(5_000_000L, monthLeft(0, 0, listOf(progress(phone, paid = 5_000_000)), emptyList(), today).duesRial)
    }

    @Test
    fun `a dollar bill counts at today's rate, and one with no rate is named and left out`() {
        val gpt = plan("gpt", jalaliDay(1405, 7, 20), count = null, name = "چت‌جی‌پی‌تی")
            .copy(targetRial = 18_000_000, unitId = "usd", unitAmount = 20.0)
        val priced = monthLeft(100_000_000, 0, listOf(progress(gpt, rates = mapOf("usd" to 92_000.0))), emptyList(), today)
        assertEquals(18_400_000L, priced.duesRial)
        assertEquals(listOf("خرج ثابت"), priced.kinds)
        assertEquals(81_600_000L, priced.leftRial)
        // Whole percents that add up to ۱۰۰: ۱۸٫۴ and ۸۱٫۶ truncate to ۱۸ and ۸۱, and the point left over goes to the larger remainder.
        assertEquals(listOf("خرج ثابت تا آخر ماه ۱٫۸ میلیون ۱۸٪", "می‌مونه ۸٫۱ میلیون ۸۲٪"), rows(monthSplit(priced)))

        val unpriced = monthLeft(100_000_000, 0, listOf(progress(gpt)), emptyList(), today)
        // Never zero, never the 18 million it cost the day she saved it.
        assertEquals(0L, unpriced.duesRial)
        assertEquals(listOf("چت‌جی‌پی‌تی"), unpriced.unpriced)
        // Nothing gone out and nothing priced due: a bar would be the income drawn again.
        val split = monthSplit(unpriced)
        assertEquals(emptyList<IncomePart>(), split.parts)
        assertEquals("هنوز چیزی ازش خرج نشده. نرخ «چت‌جی‌پی‌تی» رو نداریم، برای همین توی جمع‌ها نیست.", split.note)

        // Named beside the parts it is left out of, and «می‌مونه» still: a due is coming.
        val beside = monthSplit(monthLeft(100_000_000, 30_000_000, listOf(progress(gpt)), emptyList(), today))
        assertEquals(listOf("خرج تا امروز ۳ میلیون ۳۰٪", "می‌مونه ۷ میلیون ۷۰٪"), rows(beside))
        assertEquals("نرخ «چت‌جی‌پی‌تی» رو نداریم، برای همین توی جمع‌ها نیست.", beside.note)
    }

    @Test
    fun `short is said as short, truncated`() {
        val rent = plan("rent", jalaliDay(1405, 1, 25), count = null, payment = 80_000_000, name = "اجاره")
        // Rent paid in فروردین through شهریور, so مهر's is the one left.
        val left = monthLeft(10_000_000, 8_123_456, listOf(progress(rent, paid = 6 * 80_000_000L)), emptyList(), today)
        assertEquals(10_000_000L - 8_123_456L - 80_000_000L, left.leftRial)
        val split = monthSplit(left)
        // Past the income each share is its own percent of it, ۱۰۰ or not; the shortfall is no part.
        assertEquals(listOf("خرج تا امروز ۸۱۲٫۳ هزار ۸۱٪", "خرج ثابت تا آخر ماه ۸ میلیون ۸۰۰٪"), rows(split))
        assertEquals(10_000_000.0 / 88_123_456, split.incomeEnds!!, 1e-9)
        assertEquals("از درآمد این ماه ۷٫۸ میلیون تومان کم میاد.", split.note)

        // Spent past it with nothing due: it has come up short, not will.
        val over = monthSplit(monthLeft(10_000_000, 12_000_000, emptyList(), emptyList(), today))
        assertEquals(listOf("خرج تا امروز ۱٫۲ میلیون ۱۲۰٪"), rows(over))
        assertEquals("از درآمد این ماه ۲۰۰ هزار تومان کم اومده.", over.note)
    }

    @Test
    fun `exactly nothing left, and a sliver of a share`() {
        val rent = plan("rent", jalaliDay(1405, 7, 20), count = null, payment = 20_000_000, name = "اجاره")
        val even = monthSplit(monthLeft(30_000_000, 10_000_000, listOf(progress(rent)), emptyList(), today))
        assertEquals(listOf("خرج تا امروز ۱ میلیون ۳۳٪", "خرج ثابت تا آخر ماه ۲ میلیون ۶۷٪"), rows(even))
        assertNull(even.incomeEnds)
        assertEquals("از درآمد این ماه چیزی نمی‌مونه.", even.note)

        // Never a bare «۰٪» beside a real amount, never «۱۰۰٪» short of all of it.
        val sliver = monthSplit(monthLeft(1_000_000_000, 3_000_000, emptyList(), emptyList(), today))
        assertEquals(listOf(ltrFigure("<۱٪"), ltrFigure(">۹۹٪")), sliver.parts.map { it.share })
    }

    @Test
    fun `no income yet has amounts and no shares, and says why`() {
        val rent = plan("rent", jalaliDay(1405, 7, 15), count = null, payment = 80_000_000, name = "اجاره")
        val split = monthSplit(monthLeft(0, 2_500_000, listOf(progress(rent)), emptyList(), today))
        assertEquals(listOf("خرج تا امروز ۲۵۰ هزار null", "خرج ثابت تا آخر ماه ۸ میلیون null"), rows(split))
        assertNull(split.incomeEnds)
        assertEquals("این ماه هنوز درآمدی ثبت نشده.", split.note)
        assertEquals(
            "خرج تا امروز ۲۵۰ هزار تومان؛ خرج ثابت تا آخر ماه ۸ میلیون تومان. این ماه هنوز درآمدی ثبت نشده.",
            monthSplitFa(split),
        )
    }

    @Test
    fun `only this Jalali month's dues, not next month's, not arrears from the last`() {
        val nextMonth = plan("next", jalaliDay(1405, 8, 1))
        val ended = plan("ended", jalaliDay(1405, 4, 10), count = 3)
        // Behind since شهریور: only مهر's payment is this month's.
        val behind = plan("behind", jalaliDay(1405, 6, 10))
        val lastDay = cheque("last", jalaliDay(1405, 7, 30), rial = 1_000_000)
        val firstOfNext = cheque("aban", jalaliDay(1405, 8, 1))
        val lastMonth = cheque("shahrivar", jalaliDay(1405, 6, 31))
        val left = monthLeft(
            100_000_000, 0,
            listOf(progress(nextMonth), progress(ended), progress(behind)),
            listOf(lastDay, firstOfNext, lastMonth),
            today,
        )
        assertEquals(10_000_000L + 1_000_000L, left.duesRial)
        // On the month's last day, and on the first of the next.
        assertEquals(1_000_000L, monthLeft(0, 0, emptyList(), listOf(lastDay, firstOfNext), jalaliDay(1405, 7, 30)).duesRial)
        assertEquals(50_000_000L, monthLeft(0, 0, emptyList(), listOf(lastDay, firstOfNext), jalaliDay(1405, 8, 1)).duesRial)
    }

    @Test
    fun `on a household's ledger the sentence is hers and says so`() {
        fun row(n: Int, rial: Long, direction: String, owner: String) = LedgerEntry(
            txn = Txn(
                ref = "s:$n:0", srcHash = "s:$n", seq = 0, at = tehranDayStart(today), day = today,
                bank = "SAMAN", accountId = "SAMAN", direction = direction,
                amountRial = rial, signedRial = if (direction == "out") -rial else rial,
                balanceRial = null, feeRial = null, mask = "", instrument = "unknown",
                merchant = "جایی", merchantNorm = "جایی", refNo = "", printedAt = "",
                channel = "unknown", unitPrinted = "none", inferred = false, parserVer = PARSER_VERSION,
            ),
            categoryId = "cat_shopping", categoryFa = "خرید", confidence = 95,
            needsReview = false, duplicate = false, transfer = false, ownerMemberId = owner,
        )
        val entries = listOf(
            row(1, 300_000_000, "in", "him"),
            row(2, 50_000_000, "in", "me"),
            row(3, 10_000_000, "out", "me"),
        )
        val story = buildStory(
            entries, 0, today, mineId = "me",
            installments = listOf(progress(plan("phone", jalaliDay(1405, 7, 20)))),
        )
        // The ledger is the household's; the split is her own income less her own خرج and dues.
        assertEquals(350_000_000L, story.month.incomeRial)
        val left = story.left!!
        assertEquals(50_000_000L - 10_000_000L - 10_000_000L, left.leftRial)
        val split = monthSplit(left)
        assertEquals("درآمد خودت", split.wholeLabel)
        assertEquals(listOf("خرج خودت تا امروز ۱ میلیون ۲۰٪", "قسط تا آخر ماه ۱ میلیون ۲۰٪", "می‌مونه ۳ میلیون ۶۰٪"), rows(split))
        // Alone, the same rows are simply the month.
        val solo = monthSplit(buildStory(entries.drop(1), 0, today, mineId = "me").left!!)
        assertEquals("درآمد", solo.wholeLabel)
        assertEquals(listOf("خرج تا امروز ۱ میلیون ۲۰٪", "مونده ۴ میلیون ۸۰٪"), rows(solo))
        // Hers with nothing of her own in: the words say whose income is missing.
        val none = monthSplit(buildStory(entries.take(1), 0, today, mineId = "me").left!!)
        assertEquals(emptyList<IncomePart>(), none.parts)
        assertEquals("این ماه هنوز درآمدی به اسم خودت ثبت نشده.", none.note)
    }
}
