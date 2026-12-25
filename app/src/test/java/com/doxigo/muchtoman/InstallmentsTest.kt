package com.doxigo.muchtoman

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** «قسط»: the due-date arithmetic, the plan's figures, and which rows are offered as payments. */
class InstallmentsTest {

    private var n = 0

    /** The 31st of شهریور — the last month with a 31st, so the next due date has to clamp. */
    private val first = jalaliDay(1405, 6, 31)

    private fun entry(
        day: Long,
        rial: Long,
        direction: String = "out",
        owner: String = "",
    ): LedgerEntry {
        n++
        val ref = "s:%04d:0".format(n)
        return LedgerEntry(
            txn = Txn(
                ref = ref, srcHash = ref, seq = 0, at = tehranDayStart(day), day = day,
                bank = "SAMAN", accountId = "SAMAN", direction = direction,
                amountRial = rial, signedRial = if (direction == "out") -rial else rial,
                balanceRial = null, feeRial = null, mask = "", instrument = "unknown",
                merchant = "جایی", merchantNorm = "جایی", refNo = "", printedAt = "",
                channel = "unknown", unitPrinted = "none", inferred = false,
                parserVer = PARSER_VERSION,
            ),
            categoryId = "cat_shopping", categoryFa = "خرید", confidence = 95,
            needsReview = false, duplicate = false, transfer = false, ownerMemberId = owner,
        )
    }

    private fun plan(id: String = "phone", payment: Long = 10_000_000, count: Int = 3) = Goal(
        id = id, nameFa = "گوشی", targetRial = payment, kind = GoalKind.INSTALLMENT,
        period = GoalPeriod.MONTH, startsOn = first, endsOn = jalaliMonthsAfter(first, count - 1),
        createdAt = 0, updatedAt = 0,
    )

    /** Rent: no end, due on [first]'s day every month. */
    private fun bill(id: String = "rent", payment: Long = 80_000_000) = Goal(
        id = id, nameFa = "اجاره", targetRial = payment, kind = GoalKind.INSTALLMENT,
        period = GoalPeriod.MONTH, startsOn = first, endsOn = null, createdAt = 0, updatedAt = 0,
    )

    private fun links(plan: Goal, vararg paid: Pair<String, Long>) =
        paid.associate { (ref, rial) -> ref to InstallmentLink(plan.id, rial) }

    @Test
    fun `a reminder comes once per due date, inside her days and waking hours`() {
        val p = plan()
        val second = jalaliMonthsAfter(first, 1)
        fun at(day: Long, hour: Int) = tehranDayStart(day) + hour * 3_600_000L
        val unpaid = installmentProgress(p, emptyMap(), emptyList(), first - 1)

        val news = installmentNews(listOf(unpaid), 1, emptyMap(), at(first - 1, 10))
        assertEquals(listOf(unpaid to first), news.due)
        assertEquals("گوشی: سررسید قسط فرداست", installmentReminderTitle(p, first, first - 1))
        // Said once: the next sweep that day, and the one on the due day itself, stay quiet.
        assertTrue(installmentNews(listOf(unpaid), 1, news.marks, at(first - 1, 16)).due.isEmpty())
        assertTrue(installmentNews(listOf(unpaid), 1, news.marks, at(first, 10)).due.isEmpty())
        assertEquals(news.marks, installmentNews(listOf(unpaid), 1, news.marks, at(first, 10)).marks)
        // Not at three in the morning, not two days out on «a day before», not when off.
        assertTrue(installmentNews(listOf(unpaid), 1, emptyMap(), at(first - 1, 3)).due.isEmpty())
        assertTrue(installmentNews(listOf(unpaid), 1, emptyMap(), at(first - 2, 10)).due.isEmpty())
        assertTrue(installmentNews(listOf(unpaid), -1, emptyMap(), at(first - 1, 10)).due.isEmpty())

        // Paid ahead and linked: nothing to remind of until the payment after it.
        val paid = installmentProgress(p, links(p, "a" to 10_000_000), emptyList(), first - 1)
        assertTrue(installmentNews(listOf(paid), 1, emptyMap(), at(first - 1, 10)).due.isEmpty())
        // Paid but never linked: the calendar still moves on to next month's date.
        val behind = installmentProgress(p, emptyMap(), emptyList(), second - 1)
        assertEquals(listOf(behind to second), installmentNews(listOf(behind), 1, news.marks, at(second - 1, 10)).due)
    }

    @Test
    fun `a due date keeps its day where the month has one and clamps where it does not`() {
        assertEquals(JalaliDate(1405, 7, 30), jalaliOf(jalaliMonthsAfter(first, 1)))
        assertEquals(JalaliDate(1405, 12, 29), jalaliOf(jalaliMonthsAfter(first, 6)))
        // Measured from the first due date each time, not from the last one — so the 31st comes
        // back the moment a month has one, instead of having been worn down to the 29th for good.
        assertEquals(JalaliDate(1406, 1, 31), jalaliOf(jalaliMonthsAfter(first, 7)))
        assertEquals(JalaliDate(1405, 5, 31), jalaliOf(jalaliMonthsAfter(first, -1)))
    }

    @Test
    fun `the first due date is the next such day, today included`() {
        val today = jalaliDay(1405, 7, 10)
        assertEquals(today, firstInstallmentDue(10, today))
        assertEquals(jalaliDay(1405, 7, 15), firstInstallmentDue(15, today))
        assertEquals(jalaliDay(1405, 8, 5), firstInstallmentDue(5, today))
        // مهر has no 31st: a plan due on the 31st is due on its last day, not in آبان.
        assertEquals(jalaliDay(1405, 7, 30), firstInstallmentDue(31, jalaliDay(1405, 7, 20)))
    }

    @Test
    fun `a plan is refused unless every answer is one, and is private when it is stored`() {
        val now = tehranDayStart(jalaliDay(1405, 7, 10)) + 1
        assertNull(newInstallment("x", "  ", 10_000_000, 12, 15, now))
        assertNull(newInstallment("x", "گوشی", 0, 12, 15, now))
        assertNull(newInstallment("x", "گوشی", MAX_PLAUSIBLE_RIAL + 1, 12, 15, now))
        assertNull(newInstallment("x", "گوشی", 10_000_000, 0, 15, now))
        assertNull(newInstallment("x", "گوشی", 10_000_000, MAX_INSTALLMENTS + 1, 15, now))
        assertNull(newInstallment("x", "گوشی", 10_000_000, 12, 0, now))
        assertNull(newInstallment("x", "گوشی", 10_000_000, 12, 32, now))

        val plan = newInstallment("x", " گوشی ", 10_000_000, 12, 15, now)!!
        assertEquals(GoalKind.INSTALLMENT, plan.kind)
        assertEquals("گوشی", plan.nameFa)
        // Never shared, so the sync — which publishes shared rows only — never sends it anywhere.
        assertFalse(plan.shared)
        assertEquals(jalaliDay(1405, 7, 15), plan.startsOn)
        assertEquals(jalaliDay(1406, 6, 15), plan.endsOn)
        assertEquals(12, installmentCount(plan))
    }

    @Test
    fun `partial payments settle one due payment between them`() {
        val p = plan()
        val progress = installmentProgress(p, links(p, "a" to 4_000_000, "b" to 6_000_000), emptyList(), first)
        assertEquals(10_000_000L, progress.paidRial)
        assertEquals(1, progress.paidCount)
        assertEquals(0L, progress.overdueRial)
        assertEquals(installmentDueOn(p, 1), progress.nextDue)
    }

    @Test
    fun `a payment is late only once its own day has passed`() {
        val p = plan()
        val paidOne = links(p, "a" to 10_000_000)
        val second = installmentDueOn(p, 1)
        // On the due day itself she can still pay it: not late yet.
        val dueToday = installmentProgress(p, paidOne, emptyList(), second)
        assertEquals(0L, dueToday.overdueRial)
        assertEquals(second, dueToday.nextDue)
        assertEquals(10_000_000L, installmentProgress(p, paidOne, emptyList(), second + 1).overdueRial)
    }

    @Test
    fun `a link too large for the plan reads as paid off, never as a negative balance`() {
        val p = plan()
        val huge = links(p, "a" to MAX_PLAUSIBLE_RIAL, "b" to MAX_PLAUSIBLE_RIAL)
        val progress = installmentProgress(p, huge, listOf(entry(first, 10_000_000)), first)
        assertEquals(30_000_000L, progress.paidRial)
        assertTrue(progress.done)
        assertEquals(1f, progress.share, 0f)
        assertNull(progress.nextDue)
        assertTrue(progress.candidates.isEmpty())
    }

    @Test
    fun `a payment still counts after the ledger has forgotten its message`() {
        // Sources past the thirteen-month horizon are pruned. A two-year loan must not start
        // reading as overdue in its fourteenth month for payments the app watched her make.
        val p = plan()
        val live = entry(first, 10_000_000)
        val progress = installmentProgress(
            p, links(p, live.txn.ref to 10_000_000, "s:pruned:0" to 10_000_000), listOf(live), first,
        )
        assertEquals(20_000_000L, progress.paidRial)
        assertEquals(listOf(live.txn.ref), progress.payments.map { it.txn.ref })
        assertEquals(10_000_000L, progress.olderRial)
    }

    @Test
    fun `payments she can link are her own outgoing rows since the last due date, newest first`() {
        val p = plan()
        val olderExact = entry(first - 5, 10_000_000)
        val newerOther = entry(first, 3_000_000)
        val newerExact = entry(first, 10_000_000)
        val incoming = entry(first, 10_000_000, direction = "in")
        val lastMonths = entry(jalaliMonthsAfter(first, -1), 10_000_000)
        val his = entry(first, 10_000_000, owner = "b".repeat(32))
        val transfer = entry(first, 10_000_000).copy(transfer = true)
        val paysOther = entry(first, 10_000_000)
        val progress = installmentProgress(
            p,
            mapOf(paysOther.txn.ref to InstallmentLink("fridge", 10_000_000)),
            listOf(olderExact, newerOther, newerExact, incoming, lastMonths, his, transfer, paysOther),
            first,
        )
        assertEquals(
            listOf(newerOther, newerExact, olderExact).map { it.txn.ref },
            progress.candidates.map { it.txn.ref },
        )
        // Offered unasked: the plan's amount, the one on the due day first. ۳ میلیون is nowhere near it.
        assertEquals(listOf(newerExact, olderExact).map { it.txn.ref }, paymentSuggestions(progress).map { it.txn.ref })
    }

    @Test
    fun `only her own outgoing payments can pay a plan, from either end of the link`() {
        assertTrue(installmentPayable(entry(first, 10_000_000), mineId = ""))
        assertFalse(installmentPayable(entry(first, 10_000_000, owner = "b".repeat(32)), mineId = ""))
        assertFalse(installmentPayable(entry(first, 10_000_000, direction = "in"), mineId = ""))
        assertFalse(installmentPayable(entry(first, 10_000_000).copy(transfer = true), mineId = ""))
        assertFalse(installmentPayable(entry(first, 10_000_000).copy(duplicate = true), mineId = ""))
    }

    @Test
    fun `a plan made from a payment starts on its day and counts it as the first installment`() {
        // Filed as قسط three days ago; the plan made from it must not push its schedule a month on.
        val paidOn = first - 3
        val plan = newInstallment("p", "گوشی", 10_000_000, 12, jalaliOf(paidOn).day, tehranDayStart(first), firstDue = paidOn)!!
        assertEquals(paidOn, plan.startsOn)
        assertEquals(12, installmentCount(plan))
        val payment = entry(paidOn, 10_000_000)
        val progress = installmentProgress(plan, links(plan, payment.txn.ref to 10_000_000), listOf(payment), first)
        assertEquals(1, progress.paidCount)
        assertEquals(0L, progress.overdueRial)
        assertEquals(installmentDueOn(plan, 1), progress.nextDue)
        assertEquals("p", installmentPaidBy(payment.txn.ref, listOf(progress))?.plan?.id)
        assertNull(installmentPaidBy("s:elsewhere:0", listOf(progress)))
    }

    @Test
    fun `only readable links to a plan that still exists are counted`() {
        val live = plan("phone")
        val gone = plan("tv").copy(deleted = true)
        fun decision(ref: String, value: String?, deleted: Boolean = false) =
            TxnDecision(ref, ref, DecisionKind.INSTALLMENT, value, 0, 0, deleted = deleted)
        val found = installmentLinks(
            listOf(
                decision("a", InstallmentLink("phone", 10_000_000).encode()),
                decision("b", InstallmentLink("tv", 10_000_000).encode()),
                decision("c", "phone:abc"),
                decision("d", "phone:-5"),
                decision("e", null),
                decision("f", InstallmentLink("phone", 10_000_000).encode(), deleted = true),
                TxnDecision("g", "g", DecisionKind.NOTE, "phone:10000000", 0, 0),
            ),
            listOf(live, gone),
        )
        assertEquals(mapOf("a" to InstallmentLink("phone", 10_000_000)), found)
    }

    @Test
    fun `plans are listed soonest payment first, a late one ahead and a paid-off one last`() {
        val late = plan("late")
        val later = plan("later").copy(startsOn = first + 10, endsOn = jalaliMonthsAfter(first + 10, 2))
        val done = plan("done")
        val paid = links(done, "a" to 30_000_000)
        val list = listOf(done, later, late).map { installmentProgress(it, paid, emptyList(), first + 5) }
        assertEquals(listOf("late", "later", "done"), installmentsByDue(list).map { it.plan.id })
    }

    @Test
    fun `the card says how many are left and when the last one falls due`() {
        val p = plan()
        val one = installmentProgress(p, links(p, "a" to 10_000_000), emptyList(), first)
        assertEquals("۲ از ۳ قسط مونده، تا ۳۰ آبان ۱۴۰۵", installmentLeftFa(one))
        assertNull(installmentLeftFa(installmentProgress(p, links(p, "a" to 30_000_000), emptyList(), first)))
    }

    @Test
    fun `the section adds up the running plans, and counts this month's payments paid off or not`() {
        val phone = plan("phone")
        val tv = plan("tv", payment = 5_000_000, count = 12)
        val old = plan("old")
        val paid = links(phone, "a" to 10_000_000) + links(old, "b" to 30_000_000)
        val today = jalaliDay(1405, 6, 20)
        val all = listOf(phone, tv, old).map { installmentProgress(it, paid, emptyList(), today) }

        assertEquals(
            InstallmentSummary(
                monthlyRial = 15_000_000,
                leftRial = 20_000_000 + 60_000_000,
                lastDue = jalaliMonthsAfter(first, 11),
                dueThisMonth = 3,
                paidThisMonth = 2,
            ),
            installmentSummary(all, today),
        )
        // One running plan is its own card already.
        assertNull(installmentSummary(all.filter { it.plan.id != "tv" }, today))
        // A month none of them has a payment in says nothing about this month.
        assertEquals(0, installmentSummary(all, jalaliMonthsAfter(first, 12))!!.dueThisMonth)
    }

    @Test
    fun `home hears of a payment inside the reminder's window, or once it is late`() {
        val p = plan()
        val unpaid = { today: Long -> installmentProgress(p, emptyMap(), emptyList(), today) }

        val tomorrow = pressingInstallment(listOf(unpaid(first - 1)), first - 1, daysBefore = 1)!!
        assertEquals(0, tomorrow.second)
        val insight = installmentInsight(tomorrow.first, tomorrow.second, first - 1)
        assertEquals("سررسید قسط «گوشی» فرداست.", insight.text)
        assertEquals("قسطی که خودت ساختی: ماهی ۱ میلیون تومان، قسط اول از ۳، ۳۱ شهریور ۱۴۰۵.", insight.why)
        assertEquals(Insight.Tone.ATTENTION, insight.tone)

        assertNull(pressingInstallment(listOf(unpaid(first - 1)), first - 1, daysBefore = 0))
        // Reminders off still leaves the day itself.
        assertEquals(0, pressingInstallment(listOf(unpaid(first)), first, daysBefore = -1)!!.second)
        val late = pressingInstallment(listOf(unpaid(first + 1)), first + 1, daysBefore = 1)!!
        assertEquals("سررسید قسط «گوشی» گذشته.", installmentInsight(late.first, late.second, first + 1).text)
        // Paid ahead, the next one is a month off: nothing to say.
        val ahead = installmentProgress(p, links(p, "a" to 10_000_000), emptyList(), first - 1)
        assertNull(pressingInstallment(listOf(ahead), first - 1, daysBefore = 3))
    }

    @Test
    fun `a payment falling due outranks the review queue for home's one slot`() {
        val progress = installmentProgress(plan(), emptyMap(), emptyList(), first - 1)
        val rows = listOf(entry(first - 3, 1_000_000).copy(needsReview = true))
        val story = buildStory(rows, liquidRial = 0L, today = first - 1, installments = listOf(progress))
        assertEquals(progress, story.attentionInstallment)
        assertEquals("سررسید قسط «گوشی» فرداست.", story.attention!!.text)
        val quiet = buildStory(rows, liquidRial = 0L, today = first - 1)
        assertNull(quiet.attentionInstallment)
        assertTrue(quiet.attention!!.text.contains("منتظر"))
    }

    @Test
    fun `a bill is a plan with no end, private like any other`() {
        val now = tehranDayStart(jalaliDay(1405, 7, 10)) + 1
        val rent = newInstallment("x", "اجاره", 80_000_000, NO_END, 5, now)!!
        assertEquals(GoalKind.INSTALLMENT, rent.kind)
        assertNull(rent.endsOn)
        assertTrue(rent.isBill)
        assertFalse(rent.shared)
        assertEquals(jalaliDay(1405, 8, 5), rent.startsOn)
        assertNull(installmentCount(rent))
        // A cheque has no end either until it is passed, and is not a bill.
        assertFalse(rent.copy(kind = GoalKind.CHEQUE).isBill)
        // «۰» left is still no plan at all, and the other answers are checked as before.
        assertNull(newInstallment("x", "اجاره", 80_000_000, 0, 5, now))
        assertNull(newInstallment("x", "اجاره", 80_000_000, NO_END, 32, now))
        // Made from a payment: it starts on the payment's day, and that payment is its first month.
        val fromPayment = newInstallment("y", "اینترنت", 3_000_000, NO_END, 31, now, firstDue = first)!!
        assertEquals(first, fromPayment.startsOn)
        assertNull(fromPayment.endsOn)
    }

    @Test
    fun `a bill has no count, no total and no end, and is never paid off`() {
        val rent = bill()
        val months = installmentProgress(rent, links(rent, "a" to 80_000_000L * 12), emptyList(), jalaliMonthsAfter(first, 11))
        assertNull(months.count)
        assertNull(months.totalRial)
        assertFalse(months.done)
        assertEquals(0f, months.share)
        assertEquals(12, months.paidCount)
        assertEquals(0L, months.overdueRial)
        assertEquals(jalaliMonthsAfter(first, 12), months.nextDue)
        assertNull(installmentLeftFa(months))
        // Still offered as the payment of next month's rent.
        val next = entry(jalaliMonthsAfter(first, 11), 80_000_000)
        assertEquals(
            listOf(next.txn.ref),
            installmentProgress(rent, emptyMap(), listOf(next), first).candidates.map { it.txn.ref },
        )
        assertEquals("ماهی ۸ میلیون تومان • سی و یکم هر ماه", installmentLineFa(months))
    }

    @Test
    fun `a bill falls behind month by month, and only once a date has passed unpaid`() {
        val rent = bill()
        val second = jalaliMonthsAfter(first, 1)
        fun note(paid: Long, today: Long) =
            installmentNoteFa(installmentProgress(rent, if (paid > 0) links(rent, "a" to paid) else emptyMap(), emptyList(), today), today)

        assertEquals("اولین سررسید: ۳۱ شهریور ۱۴۰۵" to false, note(0, jalaliDay(1405, 5, 10)))
        assertEquals("این ماه هنوز پرداخت نشده، سررسید ۳۱ شهریور ۱۴۰۵." to false, note(0, first - 1))
        assertEquals("سررسید این ماه امروزه." to false, note(0, first))
        assertEquals("این ماه پرداخت شده، بعدی ۳۰ مهر ۱۴۰۵." to false, note(80_000_000, first))
        // A new month: last month's is paid, this one's not yet due.
        assertEquals("این ماه هنوز پرداخت نشده، سررسید ۳۰ مهر ۱۴۰۵." to false, note(80_000_000, first + 1))
        // Behind, said out loud, and it grows with each month gone by.
        assertEquals(
            "۸ میلیون تومان از ماه‌هایی که سررسیدشون گذشته، هنوز پرداخت نشده." to true,
            note(0, first + 1),
        )
        assertEquals(160_000_000L, installmentProgress(rent, emptyMap(), emptyList(), second + 1).overdueRial)
        // Half a month paid is still behind by the other half.
        assertEquals(40_000_000L, installmentProgress(rent, links(rent, "a" to 40_000_000), emptyList(), first + 1).overdueRial)
    }

    @Test
    fun `a link far too large for a bill reads as years ahead, never as a wrapped count`() {
        val tiny = bill(payment = 1)
        val progress = installmentProgress(tiny, links(tiny, "a" to MAX_PLAUSIBLE_RIAL), emptyList(), first)
        assertEquals(MAX_INSTALLMENTS, progress.paidCount)
        assertEquals(jalaliMonthsAfter(first, MAX_INSTALLMENTS), progress.nextDue)
        assertEquals(jalaliMonthsAfter(first, MAX_INSTALLMENTS), installmentUpcoming(progress, first))
    }

    @Test
    fun `a bill is reminded of every month, past any count a plan could have`() {
        val rent = bill()
        val far = jalaliMonthsAfter(first, MAX_INSTALLMENTS + 5)
        val paidUp = installmentProgress(rent, links(rent, "a" to 80_000_000L * (MAX_INSTALLMENTS + 5)), emptyList(), far - 1)
        val news = installmentNews(listOf(paidUp), 1, emptyMap(), tehranDayStart(far - 1) + 10 * 3_600_000L)
        assertEquals(listOf(paidUp to far), news.due)
        assertEquals("اجاره: سررسیدش فرداست", installmentReminderTitle(rent, far, far - 1))
        assertEquals("۸ میلیون تومان • ${faDate(far)}", installmentReminderBody(paidUp, far))
        assertEquals("یادآوری خرج ثابت", installmentPublicTitle(rent))
        assertEquals("یادآوری قسط", installmentPublicTitle(plan()))

        // Home: the bill by its own name, with no «قسط سوم از ۲۴».
        val tomorrow = pressingInstallment(listOf(installmentProgress(rent, emptyMap(), emptyList(), first - 1)), first - 1, 1)!!
        val insight = installmentInsight(tomorrow.first, tomorrow.second, first - 1)
        assertEquals("سررسید «اجاره» فرداست.", insight.text)
        assertEquals("خرج ثابتی که خودت ساختی: ماهی ۸ میلیون تومان، ۳۱ شهریور ۱۴۰۵.", insight.why)
        // Behind, it leads home's slot and is said as gone by.
        val late = pressingInstallment(listOf(installmentProgress(rent, emptyMap(), emptyList(), first + 40)), first + 40, 1)!!
        assertEquals(0, late.second)
        assertEquals("سررسید «اجاره» گذشته.", installmentInsight(late.first, late.second, first + 40).text)
    }

    @Test
    fun `bills are left out of the installments' sum and add up to this month's line instead`() {
        val today = jalaliDay(1405, 6, 20)
        val phone = plan("phone")
        val tv = plan("tv", payment = 5_000_000, count = 12)
        val rent = bill("rent")
        val net = bill("net", payment = 3_000_000)
        val paid = links(phone, "a" to 10_000_000) + links(net, "b" to 1_000_000)
        val all = listOf(phone, tv, rent, net).map { installmentProgress(it, paid, emptyList(), today) }

        val summary = installmentSummary(all, today)!!
        assertEquals(15_000_000L, summary.monthlyRial)
        assertEquals(2, summary.dueThisMonth)
        // One installment and two bills is no installments' sum, but the bills' line stands.
        assertNull(installmentSummary(all.filter { it.plan.id != "tv" }, today))
        // The rent whole, and what the internet's partial payment leaves of its month.
        assertEquals(80_000_000L + 2_000_000L, billsLeftThisMonth(all, today))
        assertEquals("این ماه هنوز ۸٫۲ میلیون تومان از خرج‌های ثابت مونده.", billsLeftFa(82_000_000))
        // One bill: its card says it. All paid: nothing to say.
        assertNull(billsLeftThisMonth(all.filter { it.plan.id != "net" }, today))
        val settled = links(rent, "c" to 80_000_000) + links(net, "d" to 3_000_000)
        assertNull(billsLeftThisMonth(listOf(rent, net).map { installmentProgress(it, settled, emptyList(), today) }, today))
        // Last month gone by unpaid is the card's to say, not this line's.
        val later = jalaliMonthsAfter(first, 1)
        assertEquals(83_000_000L, billsLeftThisMonth(listOf(rent, net).map { installmentProgress(it, emptyMap(), emptyList(), later) }, later))
    }

    /** Car insurance and a building charge: the same 31st of شهریور, a year and a season apart. */
    private fun insurance() = bill("insurance", 120_000_000).copy(nameFa = "بیمه ماشین", period = GoalPeriod.YEAR)
    private fun charge() = bill("charge", 30_000_000).copy(nameFa = "شارژ ساختمان", period = GoalPeriod.QUARTER)

    @Test
    fun `a bill falls due by its own cycle, and in no month between`() {
        assertEquals(jalaliDay(1406, 6, 31), installmentDueOn(insurance(), 1))
        // آذر has no 31st, and خرداد does: each step is from the first due, not from the one before.
        assertEquals(jalaliDay(1405, 9, 30), installmentDueOn(charge(), 1))
        assertEquals(jalaliDay(1406, 3, 31), installmentDueOn(charge(), 3))

        assertEquals(0, installmentIndexIn(insurance(), jalaliDay(1405, 6, 1)))
        assertNull(installmentIndexIn(insurance(), jalaliDay(1405, 5, 31)))
        for (month in 7..12) assertNull(installmentIndexIn(insurance(), jalaliDay(1405, month, 1)))
        assertEquals(1, installmentIndexIn(insurance(), jalaliDay(1406, 6, 1)))
        assertEquals(1, installmentIndexIn(charge(), jalaliDay(1405, 9, 1)))
        assertNull(installmentIndexIn(charge(), jalaliDay(1405, 10, 1)))

        // An installment is monthly whatever its column says, and so is a period this build does not know.
        assertEquals(BillCycle.MONTH, plan().copy(period = GoalPeriod.YEAR).cycle)
        assertEquals(BillCycle.MONTH, bill().copy(period = "jdecade").cycle)
    }

    @Test
    fun `a yearly bill is behind by one payment a year, and says only its next date`() {
        val car = insurance()
        fun at(paid: Long, today: Long) =
            installmentProgress(car, if (paid > 0) links(car, "a" to paid) else emptyMap(), emptyList(), today)
        assertEquals("اولین سررسید: ۳۱ شهریور ۱۴۰۵" to false, installmentNoteFa(at(0, first - 40), first - 40))
        assertEquals("سررسیدش امروزه." to false, installmentNoteFa(at(0, first), first))
        assertEquals("سررسید بعدی: ۳۱ شهریور ۱۴۰۶" to false, installmentNoteFa(at(120_000_000, first + 90), first + 90))
        // Five months late is one payment late, not five.
        val late = at(0, first + 150)
        assertEquals(1, late.overdueCount)
        assertEquals(120_000_000L, late.overdueRial)
        assertEquals("۱۲ میلیون تومان از سررسیدهای گذشته هنوز پرداخت نشده." to true, installmentNoteFa(late, first + 150))

        assertEquals("سالی ۱۲ میلیون تومان • سررسید ۳۱ شهریور ۱۴۰۶", installmentLineFa(at(120_000_000, first + 1)))
        assertEquals("هر سه ماه ۳ میلیون تومان", installmentMonthlyFa(installmentProgress(charge(), emptyMap(), emptyList(), first)))
        assertEquals("اولین سررسید ۳۱ شهریور ۱۴۰۵، بعد هر سال همین روز تا وقتی پاکش کنی.", billDatesFa(first, BillCycle.YEAR))
        // Next year's reminder comes next year, the day before.
        val news = installmentNews(listOf(at(120_000_000, first + 1)), 1, emptyMap(), tehranDayStart(jalaliDay(1406, 6, 30)) + 10 * 3_600_000L)
        assertEquals(listOf(jalaliDay(1406, 6, 31)), news.due.map { it.second })
    }

    @Test
    fun `a month's sums and calendar pass over a bill that does not fall due in it`() {
        val all = listOf(bill(), insurance(), charge()).map { installmentProgress(it, emptyMap(), emptyList(), first) }
        assertEquals(80_000_000L + 120_000_000L + 30_000_000L, billsLeftThisMonth(all, first))
        val mehr = jalaliDay(1405, 7, 1)
        assertEquals(80_000_000L, billsLeftThisMonth(all, mehr))
        assertEquals(80_000_000L, monthLeft(0, 0, all, emptyList(), mehr).duesRial)
        assertEquals(110_000_000L, monthLeft(0, 0, all, emptyList(), jalaliDay(1405, 9, 1)).duesRial)
        fun titles(year: Int, month: Int) = duesMonth(reportMonthOf(jalaliDay(year, month, 1)), all, emptyList(), first, 14).dues.map { it.title }
        assertEquals(listOf("اجاره", "بیمه ماشین", "شارژ ساختمان"), titles(1405, 6))
        assertEquals(listOf("اجاره"), titles(1405, 7))
        assertEquals(listOf("اجاره", "شارژ ساختمان"), titles(1405, 9))
        assertEquals(listOf("اجاره", "بیمه ماشین", "شارژ ساختمان"), titles(1406, 6))
    }

    @Test
    fun `a bill's cycle is kept on the row, held by its links, and never an installment's`() {
        val now = tehranDayStart(first)
        val due = jalaliDay(1405, 12, 10)
        fun made(count: Int, cycle: BillCycle) =
            newInstallment("x", "بیمه", 120_000_000, count, 10, now, firstDue = due, cycle = cycle)!!
        assertEquals(GoalPeriod.YEAR, made(NO_END, BillCycle.YEAR).period)
        assertEquals(due, made(NO_END, BillCycle.YEAR).startsOn)
        assertEquals(GoalPeriod.MONTH, made(6, BillCycle.YEAR).period)

        // Nothing linked: both the cycle and the date she typed move.
        val rent = bill()
        fun edited(linked: Int) = editedInstallment(rent, linked, "بیمه", 120_000_000, NO_END, 10, now, cycle = BillCycle.YEAR, firstDue = due)!!
        assertEquals(BillCycle.YEAR to due, edited(0).let { it.cycle to it.startsOn })
        // One linked: five months of rent paid would read as five years.
        assertEquals(BillCycle.MONTH to first, edited(1).let { it.cycle to it.startsOn })
        assertTrue("فاصله‌ی سررسیدها" in installmentLockedFa(bill = true))
        // An edit that says nothing of the cycle keeps it.
        assertEquals(BillCycle.YEAR, editedInstallment(insurance(), 0, "بیمه", 1_000_000, NO_END, 31, now)!!.cycle)
    }

    @Test
    fun `a fixed cost's name is offered while what she typed could still become it`() {
        assertEquals(listOf("اجاره", "اینترنت", "موبایل", "شارژ ساختمان", "بیمه ماشین"), billNameSuggestions(" "))
        assertEquals(listOf("اجاره", "اینترنت"), billNameSuggestions("ا"))
        // Picked, or typed past: nothing left to offer.
        assertEquals(emptyList<String>(), billNameSuggestions("اجاره"))
        assertEquals(emptyList<String>(), billNameSuggestions("اجاره خونه"))
    }

    @Test
    fun `a figure pre-filled into a Toman field saves back to the same Rial`() {
        // Pre-filled as whole Toman, an installment made from a 4,567,891 Rial payment was stored
        // at 4,567,890 and never matched the next identical payment.
        for (rial in listOf(4_567_891L, 4_567_890L, 125_000L, 7L)) {
            assertEquals(rial, tomanFieldToRial(rialToField(rial)))
        }
    }

    @Test
    fun `a Toman field is whole Rial, or nothing this app would store`() {
        assertEquals(125_000L, tomanFieldToRial("۱۲٬۵۰۰"))
        assertNull(tomanFieldToRial("0"))
        // Positive as typed, nothing once it is whole Rial: it was a manual row of 0 dropped unsaid.
        assertNull(tomanFieldToRial("0.04"))
        assertEquals(1L, tomanFieldToRial("0.05"))
        assertNull(tomanFieldToRial("abc"))
        assertNull(tomanFieldToRial(MAX_PLAUSIBLE_RIAL.toString()))
    }

    // ─────────────────────────── a plan in another unit ───────────────────────────

    private val dollars = mapOf("usd" to 92_000.0)

    /** ChatGPT at twenty dollars, saved when a dollar was 90,000 Toman. [count] null is a bill. */
    private fun inDollars(id: String = "gpt", amount: Double = 20.0, count: Int? = 3) = Goal(
        id = id, nameFa = "چت‌جی‌پی‌تی", targetRial = 18_000_000, kind = GoalKind.INSTALLMENT,
        period = GoalPeriod.MONTH, startsOn = first, endsOn = count?.let { jalaliMonthsAfter(first, it - 1) },
        createdAt = 0, updatedAt = 0, unitId = "usd", unitAmount = amount,
    )

    @Test
    fun `a plan in dollars is priced at today's rate, truncated, and has no price without one`() {
        assertEquals(10_000_000L, installmentPaymentRial(plan(), emptyMap()))
        // Today's rate, not the 18 million it cost the day she saved it.
        assertEquals(18_400_000L, installmentPaymentRial(inDollars(), dollars))
        // Binary noise does not take a Rial off: 2.3 × 100,000 Toman is 2,300,000 Rial.
        assertEquals(2_300_000L, installmentPaymentRial(inDollars(amount = 2.3), mapOf("usd" to 100_000.0)))
        // Truncated, never rounded up: a third of a dollar at 100 Toman is 33.3 Toman.
        assertEquals(333L, installmentPaymentRial(inDollars(amount = 1.0 / 3), mapOf("usd" to 100.0)))
        assertNull(installmentPaymentRial(inDollars(), emptyMap()))
        assertNull(installmentPaymentRial(inDollars(), mapOf("usd" to 0.0)))
        assertNull(installmentPaymentRial(inDollars(), mapOf("usd" to Double.NaN)))

        val priced = installmentProgress(inDollars(), emptyMap(), emptyList(), first, rates = dollars)
        assertEquals(18_400_000L, priced.paymentRial)
        assertEquals("ماهی ۲۰ دلار آمریکا، حدود ۱٫۸ میلیون تومان", installmentMonthlyFa(priced))
        assertEquals("۲۰ دلار آمریکا، حدود ۱٫۸ میلیون تومان • ${faDate(first)}", installmentReminderBody(priced, first))
        val dark = installmentProgress(inDollars(), emptyMap(), emptyList(), first)
        assertNull(dark.paymentRial)
        assertEquals("ماهی ۲۰ دلار آمریکا (نرخش رو نداریم)", installmentMonthlyFa(dark))
        assertEquals("ماهی ۱ میلیون تومان", installmentMonthlyFa(installmentProgress(plan(), emptyMap(), emptyList(), first)))
    }

    @Test
    fun `a plan in dollars counts payments, so a rate that rose does not make a paid month short`() {
        val gpt = inDollars()
        val second = jalaliMonthsAfter(first, 1)
        // Paid in the first month at the old rate; the dollar has gone up since.
        val paid = installmentProgress(gpt, links(gpt, "a" to 18_000_000L), emptyList(), second, rates = dollars)
        assertEquals(1, paid.paidCount)
        assertFalse(paid.behind)
        assertEquals(second, paid.nextDue)
        assertEquals(18_000_000L, paid.paidRial)
        assertNull(paid.totalRial)
        assertEquals(1f / 3, paid.share, 1e-6f)
        assertEquals("۲۰ از ۶۰ دلار آمریکا", installmentPaidOfFa(paid))
        assertEquals(2 * 18_400_000L, installmentLeftRial(paid))
        // A day after the second due date: behind by one payment, priced today and said in dollars first.
        val late = installmentProgress(gpt, links(gpt, "a" to 18_000_000L), emptyList(), second + 1, rates = dollars)
        assertTrue(late.behind)
        assertEquals(18_400_000L, late.overdueRial)
        assertEquals(
            "۲۰ دلار آمریکا، حدود ۱٫۸ میلیون تومان از قسط‌هایی که سررسیدشون گذشته، هنوز پرداخت نشده." to true,
            installmentNoteFa(late, second + 1),
        )
        // With no rate it is still behind — by two payments, with no Toman to put on them.
        val dark = installmentProgress(gpt, emptyMap(), emptyList(), second + 1)
        assertTrue(dark.behind)
        assertEquals(2, dark.overdueCount)
        assertNull(dark.overdueRial)
        assertEquals(
            "۴۰ دلار آمریکا (نرخش رو نداریم) از قسط‌هایی که سررسیدشون گذشته، هنوز پرداخت نشده." to true,
            installmentNoteFa(dark, second + 1),
        )
        assertEquals(dark to 0, pressingInstallment(listOf(dark), second + 1, 1))
        // Three links pay it off, whatever each one cost.
        val done = installmentProgress(gpt, links(gpt, "a" to 1L, "b" to 1L, "c" to 1L), emptyList(), second)
        assertTrue(done.done)
        assertNull(done.nextDue)
    }

    @Test
    fun `a plan with no rate is named and left out of every sum, never counted as zero`() {
        val phone = installmentProgress(plan(), emptyMap(), emptyList(), first)
        val gpt = installmentProgress(inDollars(), emptyMap(), emptyList(), first)
        val summary = installmentSummary(listOf(phone, gpt), first)!!
        assertEquals(10_000_000L, summary.monthlyRial)
        assertEquals(30_000_000L, summary.leftRial)
        assertEquals(listOf("چت‌جی‌پی‌تی"), installmentsUnpriced(listOf(phone, gpt)))
        assertEquals("نرخ «چت‌جی‌پی‌تی» رو نداریم، برای همین توی جمع‌ها نیست.", installmentsUnpricedFa(listOf("چت‌جی‌پی‌تی")))
        // Priced, it is in: one payment at today's rate, and what is left of it at today's rate too.
        val priced = installmentProgress(inDollars(), emptyMap(), emptyList(), first, rates = dollars)
        val both = installmentSummary(listOf(phone, priced), first)!!
        assertEquals(10_000_000L + 18_400_000L, both.monthlyRial)
        assertEquals(30_000_000L + 3 * 18_400_000L, both.leftRial)
        assertTrue(installmentsUnpriced(listOf(phone, priced)).isEmpty())
        // Nothing priced at all: no figure, rather than «ماهی ۰ تومان».
        val vpn = installmentProgress(inDollars(id = "vpn"), emptyMap(), emptyList(), first)
        assertNull(installmentSummary(listOf(gpt, vpn), first)!!.monthlyRial)
        assertNull(installmentSummary(listOf(gpt, vpn), first)!!.leftRial)
        // Bills the same: rent in Toman counts; a dollar bill counts at today's rate, and not at all with none.
        val rent = installmentProgress(bill(), emptyMap(), emptyList(), first)
        val vps = installmentProgress(inDollars(id = "vps", count = null), emptyMap(), emptyList(), first)
        assertEquals(80_000_000L, billsLeftThisMonth(listOf(rent, vps), first))
        val vpsPriced = installmentProgress(inDollars(id = "vps", count = null), emptyMap(), emptyList(), first, rates = dollars)
        assertEquals(80_000_000L + 18_400_000L, billsLeftThisMonth(listOf(rent, vpsPriced), first))
        // Home's آینده: no Toman to show, its own amount instead.
        val due = dueSoon(emptyList(), listOf(gpt), emptyList(), first, 1).single()
        assertNull(due.rial)
        assertEquals("۲۰ دلار آمریکا", due.units)
        val pricedDue = dueSoon(emptyList(), listOf(priced), emptyList(), first, 1).single()
        assertEquals(18_400_000L, pricedDue.rial)
        assertEquals("۲۰ دلار آمریکا", pricedDue.units)
        assertNull(dueSoon(emptyList(), listOf(phone), emptyList(), first, 1).single().units)
    }

    @Test
    fun `payments nearest a dollar plan's price today are offered first`() {
        val gpt = inDollars()
        val near = entry(first - 20, 18_450_000) // 50,000 Rial off today's 18,400,000
        val farther = entry(first - 10, 18_200_000) // 200,000 off
        val newest = entry(first, 5_000_000)
        val rows = listOf(near, farther, newest)
        // ۵ میلیون is not a payment of ۱۸٫۴: found by searching, never offered.
        assertEquals(listOf(near, farther), paymentSuggestions(installmentProgress(gpt, emptyMap(), rows, first, rates = dollars)))
        // With no price there is nothing to be near: the rows nearest the due day.
        assertEquals(listOf(newest, farther, near), paymentSuggestions(installmentProgress(gpt, emptyMap(), rows, first)))
        // A Toman plan's exact amount still leads.
        val exact = entry(first - 25, 10_000_000)
        assertEquals(exact, paymentSuggestions(installmentProgress(plan(), emptyMap(), rows + exact, first)).first())
    }

    @Test
    fun `a new plan keeps its unit, and a unit with no amount is not a plan`() {
        val now = tehranDayStart(first) + 10 * 3_600_000L
        val gpt = newInstallment("gpt", "چت‌جی‌پی‌تی", 18_400_000, 12, 31, now, unitId = "usd", unitAmount = 20.0)!!
        assertEquals("usd", gpt.unitId)
        assertEquals(20.0, gpt.unitAmount, 0.0)
        assertTrue(gpt.inUnit)
        assertNull(newInstallment("x", "x", 18_400_000, 12, 31, now, unitId = "usd", unitAmount = 0.0))
        val phone = newInstallment("phone", "گوشی", 10_000_000, 12, 31, now)!!
        assertFalse(phone.inUnit)
        assertEquals(0.0, phone.unitAmount, 0.0)
    }

    @Test
    fun `the units offered are what has a price, less what is valued in Toman and shares`() {
        val rates = mapOf("usd" to 92_000.0, "gold18" to 7_000_000.0, "car" to 1.0, "toman" to 1.0, "fund_mofid_atieh" to 30_000.0)
        val units = installmentUnits(catalog(emptyList()), rates)
        assertEquals(listOf("usd", "gold18"), units.map { it.id })
        assertEquals(listOf("usd", "gold18"), installmentUnitChips(units, "").map { it.id })
        assertEquals(listOf("usd"), installmentUnitSearch(units, "dollar").map { it.id })
        assertEquals("سکه امامی", installmentUnitWordFa(resolveType("coin_emami", emptyList())))
        assertEquals("گرم", installmentUnitWordFa(resolveType("gold18", emptyList())))
    }

    // ─────────────────────────── interest ───────────────────────────
    //
    // The worked example, computed apart from the code — by summing every payment discounted to a
    // month before the first, and by amortizing month by month (Python, exact fractions):
    //
    //   ۱ میلیون تومان (10,000,000 Rial) a month, 12 payments, 24% a year
    //   r         = 24% ÷ 12 = 0.02 a month;  1.02^12 = 1.268241794562545…
    //   principal = 10,000,000 × (1 − 1.02^−12) ÷ 0.02 = 10,000,000 × 10.5753412209… = 105,753,412.209… → 105,753,412
    //   interest  = 12 × 10,000,000 − 105,753,412.209… = 14,246,587.790…                                → 14,246,587
    //   month 1   : interest 105,753,412.209 × 0.02 = 2,115,068.244, principal 7,884,931.756, owed 97,868,480.453
    //   month 2   : interest   1,957,369.609, principal 8,042,630.391, owed 89,825,850.062
    //   month 3   : interest   1,796,517.001, principal 8,203,482.999, owed 81,622,367.064                → 81,622,367
    //   month 4   : interest   1,632,447.341, principal 8,367,552.659

    private fun loanPlan(rateBp: Int? = 2400) = plan("loan", 10_000_000, 12).copy(rateBp = rateBp)

    private fun threePaid(p: Goal, rates: Map<String, Double> = emptyMap()) = installmentProgress(
        p, links(p, "a" to 10_000_000L, "b" to 10_000_000L, "c" to 10_000_000L), emptyList(), first, rates = rates,
    )

    @Test
    fun `the loan is derived from the payment, the rate and the count, as the example has it`() {
        val p = loanPlan()
        val loan = installmentLoan(p, 12, 3)!!
        assertEquals(105_753_412L, rialOfPayments(10_000_000, loan.principal))
        assertEquals(14_246_587L, rialOfPayments(10_000_000, loan.interest))
        assertEquals(81_622_367L, rialOfPayments(10_000_000, loan.owed))
        assertEquals(7_884_931L, rialOfPayments(10_000_000, installmentPrincipalShare(p, 12, 0)!!))
        assertEquals(2_115_068L, rialOfPayments(10_000_000, 1.0 - installmentPrincipalShare(p, 12, 0)!!))
        assertEquals(8_367_552L, rialOfPayments(10_000_000, installmentPrincipalShare(p, 12, 3)!!))
        assertEquals(1_632_447L, rialOfPayments(10_000_000, 1.0 - installmentPrincipalShare(p, 12, 3)!!))
        // Paid off, nothing is owed; the principal shares of all twelve are the loan.
        assertEquals(0.0, installmentLoan(p, 12, 12)!!.owed, 0.0)
        assertEquals(loan.principal, (0 until 12).sumOf { installmentPrincipalShare(p, 12, it)!! }, 1e-9)
    }

    @Test
    fun `the sheet says what is owed, the interest and each payment's split`() {
        val progress = threePaid(loanPlan())
        assertEquals("اصل بدهیِ مونده: ۸٫۱ میلیون تومان", installmentOwedFa(progress))
        assertTrue("تقریبی" in INSTALLMENT_OWED_NOTE)
        assertEquals("سود کل قسط‌ها با سالی ۲۴٪: ۱٫۴ میلیون تومان", installmentInterestFa(progress))
        assertEquals("اصل ۸۳۶٫۷ هزار، سود ۱۶۳٫۲ هزار تومان", installmentSplitFa(progress, 3))
        assertEquals("یعنی وامی حدود ۱۰٫۵ میلیون تومان، با ۱٫۴ میلیون تومان سود.", installmentImpliedFa(10_000_000, 12, 2400))
    }

    @Test
    fun `with no rate a plan is exactly what it was, and a bill never has one`() {
        val old = plan("loan", 10_000_000, 12)
        assertNull(old.rateBp)
        val progress = threePaid(old)
        // A rate changes nothing the plan already said: only the schedule's split reads it.
        assertEquals(progress, threePaid(loanPlan()).copy(plan = old))
        assertNull(installmentLoan(old, 12, 3))
        assertNull(installmentOwedFa(progress))
        assertNull(installmentInterestFa(progress))
        assertNull(installmentSplitFa(progress, 3))
        val now = tehranDayStart(first) + 10 * 3_600_000L
        assertNull(newInstallment("rent", "اجاره", 80_000_000, NO_END, 31, now, rateBp = 2400)!!.rateBp)
        assertNull(installmentLoan(bill().copy(rateBp = 2400), 1, 0))
        assertEquals(2350, newInstallment("loan", "وام", 10_000_000, 12, 31, now, rateBp = 2350)!!.rateBp)
        assertNull(newInstallment("loan", "وام", 10_000_000, 12, 31, now, rateBp = MAX_RATE_BP + 1))
        assertNull(newInstallment("loan", "وام", 10_000_000, 12, 31, now)!!.rateBp)
    }

    @Test
    fun `a قرض‌الحسنه has no interest, every payment all principal`() {
        val progress = threePaid(loanPlan(0))
        assertEquals(9.0, annuityFactor(9, 0.0), 0.0)
        assertEquals("اصل بدهیِ مونده: ۹ میلیون تومان", installmentOwedFa(progress))
        assertEquals("قرض‌الحسنه‌ست، سودی روش نیست.", installmentInterestFa(progress))
        assertNull(installmentSplitFa(progress, 3))
        assertEquals("قرض‌الحسنه: جمع قسط‌ها همون وامه، بدون سود.", installmentImpliedFa(10_000_000, 12, 0))
    }

    @Test
    fun `a loan in dollars is worked in dollars and priced as its payment is`() {
        val gpt = loanPlan().copy(unitId = "usd", unitAmount = 20.0)
        // 20 × 8.1622367… = 163.24 dollars; 18,400,000 Rial × 8.1622367… = 150,185,155 Rial.
        val priced = threePaid(gpt, mapOf("usd" to 92_000.0))
        assertEquals("اصل بدهیِ مونده: ۱۶۳٫۲۴ دلار آمریکا، حدود ۱۵ میلیون تومان", installmentOwedFa(priced))
        assertEquals("اصل ۱۶٫۷۳، سود ۳٫۲۶ دلار آمریکا", installmentSplitFa(priced, 3))
        // No rate for the unit: still said in dollars, and that there is no Toman.
        assertEquals("اصل بدهیِ مونده: ۱۶۳٫۲۴ دلار آمریکا (نرخش رو نداریم)", installmentOwedFa(threePaid(gpt)))
    }

    @Test
    fun `a rate is a yearly percent to two decimals, and nothing else`() {
        assertEquals(2300, rateBpOf("۲۳"))
        assertEquals(2350, rateBpOf("۲۳٫۵"))
        assertEquals(2375, rateBpOf("23.75"))
        assertEquals(0, rateBpOf("0"))
        assertEquals(10_000, rateBpOf("100"))
        assertNull(rateBpOf("23.755"))
        assertNull(rateBpOf("101"))
        assertNull(rateBpOf(""))
        assertNull(rateBpOf("abc"))
        assertEquals("۲۳٫۵٪", ratePercentFa(2350))
    }

    // ─────────────────────────── editing ───────────────────────────

    private val editNow = tehranDayStart(first) + 10 * 3_600_000L

    @Test
    fun `an edited plan keeps its id, so every payment linked to it stays linked`() {
        val p = plan()
        val paid = entry(first, 10_000_000)
        val decisions = listOf(
            TxnDecision("d1", paid.txn.ref, DecisionKind.INSTALLMENT, InstallmentLink(p.id, 10_000_000).encode(), 0, 0),
        )
        val edited = editedInstallment(p.copy(createdAt = 7), 1, " گوشی سامسونگ ", 12_000_000, 5, 31, editNow)!!
        assertEquals(p.id, edited.id)
        assertEquals("گوشی سامسونگ", edited.nameFa)
        assertEquals(12_000_000L, edited.targetRial)
        assertEquals(5, installmentCount(edited))
        assertEquals(7L, edited.createdAt)
        assertEquals(editNow, edited.updatedAt)
        assertFalse(edited.shared)
        val links = installmentLinks(decisions, listOf(edited))
        assertEquals(setOf(paid.txn.ref), links.keys)
        val progress = installmentProgress(edited, links, listOf(paid), first)
        assertEquals(listOf(paid), progress.payments)
        assertEquals(links, progress.links)
    }

    @Test
    fun `once a payment is linked the first due stays put, and with none it moves inside its own month`() {
        val p = plan()
        // Linked: the day she typed is not read — every payment is counted from the first due.
        assertEquals(first, editedInstallment(p, 1, "گوشی", 10_000_000, 3, 10, editNow)!!.startsOn)
        assertEquals(first, editedFirstDue(p, 1, 10))
        // Nothing linked: the 10th of the same month, never a month that drops a due gone by.
        val moved = editedInstallment(p, 0, "گوشی", 10_000_000, 3, 10, editNow)!!
        assertEquals(jalaliDay(1405, 6, 10), moved.startsOn)
        assertEquals(jalaliDay(1405, 8, 10), moved.endsOn)
        // مهر has no 31st.
        assertEquals(jalaliDay(1405, 7, 30), editedFirstDue(p.copy(startsOn = jalaliDay(1405, 7, 5)), 0, 31))
        assertEquals(
            "چون پرداخت بهش وصل کردی، اولین سررسید دیگه عوض نمی‌شه؛ پرداخت‌ها از همین تاریخ شمرده می‌شن.",
            installmentLockedFa(bill = false),
        )
    }

    @Test
    fun `a count below the payments linked is refused, and said`() {
        val p = plan(count = 6)
        assertNull(editedInstallment(p, 3, "گوشی", 10_000_000, 2, 31, editNow))
        assertEquals(3, installmentCount(editedInstallment(p, 3, "گوشی", 10_000_000, 3, 31, editNow)!!))
        assertEquals("۳ پرداخت بهش وصل کردی؛ کمتر از ۳ قسط نمی‌شه.", installmentBelowLinkedFa(3))
        // What a new plan refuses, an edit refuses too.
        assertNull(editedInstallment(p, 0, " ", 10_000_000, 3, 31, editNow))
        assertNull(editedInstallment(p, 0, "گوشی", 0, 3, 31, editNow))
        assertNull(editedInstallment(p, 0, "گوشی", 10_000_000, MAX_INSTALLMENTS + 1, 31, editNow))
        // A bill has no count to fall below, and no rate; made an installment again it takes both.
        val bill = editedInstallment(loanPlan(), 3, "وام", 10_000_000, NO_END, 31, editNow, rateBp = 2400)!!
        assertTrue(bill.isBill)
        assertNull(bill.rateBp)
        val back = editedInstallment(bill, 3, "وام", 10_000_000, 12, 31, editNow, rateBp = 2400)!!
        assertEquals(12, installmentCount(back))
        assertEquals(2400, back.rateBp)
        assertEquals(first, back.startsOn)
    }

    @Test
    fun `a change of unit or rate re-prices the plan, its links counted the edited plan's way`() {
        val p = loanPlan(null)
        val three = links(p, "a" to 10_000_000L, "b" to 10_000_000L, "c" to 10_000_000L)
        // Into dollars with a rate: priced today, three payments still three, the loan in dollars.
        val inUsd = editedInstallment(p, 3, "وام", 18_000_000, 12, 31, editNow, unitId = "usd", unitAmount = 20.0, rateBp = 2400)!!
        val priced = installmentProgress(inUsd, three, emptyList(), first, rates = dollars)
        assertEquals(18_400_000L, priced.paymentRial)
        assertEquals(3, priced.paidCount)
        assertEquals("اصل بدهیِ مونده: ۱۶۳٫۲۴ دلار آمریکا، حدود ۱۵ میلیون تومان", installmentOwedFa(priced))
        // Back into Toman: the unit goes, the same links paid 30 million of it.
        val inToman = editedInstallment(inUsd, 3, "وام", 10_000_000, 12, 31, editNow, rateBp = 2400)!!
        assertEquals("", inToman.unitId)
        assertEquals(0.0, inToman.unitAmount, 0.0)
        val back = installmentProgress(inToman, three, emptyList(), first, rates = dollars)
        assertEquals(10_000_000L, back.paymentRial)
        assertEquals(3, back.paidCount)
        assertEquals("اصل بدهیِ مونده: ۸٫۱ میلیون تومان", installmentOwedFa(back))
        // A rate taken off splits nothing any more.
        val plain = editedInstallment(inToman, 3, "وام", 10_000_000, 12, 31, editNow)!!
        assertNull(installmentOwedFa(installmentProgress(plain, three, emptyList(), first)))
    }

    @Test
    fun `under the amount, what an edit does to the whole and to what is behind`() {
        // Rent up from 8 to 9 million with three months paid at 8: the new amount counts for those too.
        val rent = bill()
        val day = jalaliMonthsAfter(first, 2) + 1
        val before = installmentProgress(rent, links(rent, "a" to 80_000_000L, "b" to 80_000_000L, "c" to 80_000_000L), emptyList(), day)
        assertFalse(before.behind)
        val raised = editedInstallment(rent, 3, "اجاره", 90_000_000, NO_END, 31, editNow)!!
        val after = installmentProgress(raised, before.links, before.payments, day)
        assertEquals("با این تغییر، ۳ میلیون تومان از سررسیدهای گذشته پرداخت‌نشده حساب می‌شه.", installmentEditFa(before, after))
        assertNull(installmentEditFa(before, before))
        assertEquals("با این تغییر، از سررسیدهای گذشته چیزی پرداخت‌نشده نمی‌مونه.", installmentEditFa(after, before))

        // Longer: its whole.
        val phone = plan()
        val one = installmentProgress(phone, links(phone, "a" to 10_000_000L), emptyList(), first)
        val longer = installmentProgress(editedInstallment(phone, 1, "گوشی", 10_000_000, 5, 31, editNow)!!, one.links, one.payments, first)
        assertEquals("با این تغییر، جمع کل قسط‌ها می‌شه ۵ میلیون تومان.", installmentEditFa(one, longer))

        // Dearer, a day after the second due with two paid: the whole and what is behind together.
        val second = jalaliMonthsAfter(first, 1)
        val two = installmentProgress(phone, links(phone, "a" to 10_000_000L, "b" to 10_000_000L), emptyList(), second + 1)
        val dearer = installmentProgress(editedInstallment(phone, 2, "گوشی", 12_000_000, 3, 31, editNow)!!, two.links, two.payments, second + 1)
        assertEquals(
            "با این تغییر، جمع کل قسط‌ها می‌شه ۳٫۶ میلیون تومان و ۴۰۰ هزار تومان از سررسیدهای گذشته پرداخت‌نشده حساب می‌شه.",
            installmentEditFa(two, dearer),
        )

        // Cheaper, until what she paid covers all of it.
        val half = installmentProgress(phone, links(phone, "a" to 5_000_000L, "b" to 5_000_000L, "c" to 5_000_000L), emptyList(), first)
        val cheap = installmentProgress(editedInstallment(phone, 3, "گوشی", 5_000_000, 3, 31, editNow)!!, half.links, half.payments, first)
        assertEquals("با این تغییر، همه‌ی قسط‌ها پرداخت‌شده حساب می‌شه.", installmentEditFa(half, cheap))

        // In dollars, the whole is said in dollars.
        val gpt = inDollars()
        val usd = installmentProgress(gpt, emptyMap(), emptyList(), first, rates = dollars)
        val more = installmentProgress(
            editedInstallment(gpt, 0, "چت‌جی‌پی‌تی", 23_000_000, 3, 31, editNow, unitId = "usd", unitAmount = 25.0)!!,
            emptyMap(), emptyList(), first, rates = dollars,
        )
        assertEquals("با این تغییر، جمع کل قسط‌ها می‌شه ۷۵ دلار آمریکا.", installmentEditFa(usd, more))
    }

    @Test
    fun `paying by hand fills in one payment at the one door's price, and leaves it blank with no rate`() {
        val toman = installmentPayPrefill(installmentProgress(plan(), emptyMap(), emptyList(), first))
        assertEquals(10_000_000L, toman.rial)
        assertEquals(CAT_INSTALMENT, toman.categoryId)
        assertEquals("گوشی", toman.note)
        assertEquals("با ثبتش، پرداخت «گوشی» حساب می‌شه.", toman.lede)
        assertNull(toman.hint)

        val gpt = plan().copy(unitId = "usd", unitAmount = 20.0)
        val priced = installmentPayPrefill(installmentProgress(gpt, emptyMap(), emptyList(), first, rates = mapOf("usd" to 92_000.0)))
        assertEquals(18_400_000L, priced.rial)
        assertEquals("۲۰ دلار آمریکا با نرخ امروز؛ اگه با نرخ دیگه‌ای دادی، عوضش کن.", priced.hint)
        // What the field is filled with saves back to that very Rial.
        assertEquals(18_400_000L, tomanFieldToRial(rialToField(priced.rial!!)))

        // No rate: no figure at all — never zero, never the price on the day it was saved — and why.
        val unpriced = installmentPayPrefill(installmentProgress(gpt, emptyMap(), emptyList(), first))
        assertNull(unpriced.rial)
        assertEquals("نرخ دلار آمریکا رو نداریم، برای همین مبلغ خالیه؛ هرچی دادی رو بنویس.", unpriced.hint)
    }

    @Test
    fun `a bill paid by hand is filed where its last payment was, never as a loan`() {
        val rent = bill()
        val paid = entry(first, 80_000_000)
        val prefill = installmentPayPrefill(installmentProgress(rent, links(rent, paid.txn.ref to 80_000_000), listOf(paid), first + 40))
        assertEquals("cat_shopping", prefill.categoryId)
        assertEquals("اجاره", prefill.note)
        assertNull(installmentPayPrefill(installmentProgress(rent, emptyMap(), emptyList(), first)).categoryId)
    }
}

/** The one read the screen takes, against a real database: a plan is a plan and nothing else. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class InstallmentsLedgerTest {
    @Test
    fun `a plan edited in place keeps its links through the database`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val durable = Room.inMemoryDatabaseBuilder(context, DurableDb::class.java).build()
        val derived = Room.inMemoryDatabaseBuilder(context, DerivedDb::class.java).build()
        try {
            seedBuiltins(durable)
            val now = System.currentTimeMillis()
            val today = tehranDay(now)
            val plan = newInstallment("plan", "گوشی", 10_000_000, 3, jalaliOf(today).day, now)!!
            durable.goals().put(plan)
            durable.decisions().put(
                TxnDecision("d1", "s:gone:0", DecisionKind.INSTALLMENT, InstallmentLink("plan", 10_000_000).encode(), now, now)
            )
            val linked = installmentLinks(durable.decisions().ofKind(DecisionKind.INSTALLMENT), listOf(plan)).size
            assertEquals(1, linked)
            durable.goals().put(editedInstallment(plan, linked, "گوشی نو", 5_000_000, 6, 1, now + 1)!!)

            val edited = ledgerView(derived, durable).installments.single()
            assertEquals("plan", edited.plan.id)
            assertEquals("گوشی نو", edited.plan.nameFa)
            assertEquals(plan.startsOn, edited.plan.startsOn)
            assertEquals(6, edited.count)
            // The one link is still on it, and at the new amount it covers two payments.
            assertEquals(setOf("s:gone:0"), edited.links.keys)
            assertEquals(10_000_000L, edited.paidRial)
            assertEquals(2, edited.paidCount)
        } finally {
            derived.close()
            durable.close()
        }
    }

    @Test
    fun `a payment made by hand is one ledger row, spent once and paid once`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val durable = Room.inMemoryDatabaseBuilder(context, DurableDb::class.java).build()
        val derived = Room.inMemoryDatabaseBuilder(context, DerivedDb::class.java).build()
        try {
            seedBuiltins(durable)
            val now = System.currentTimeMillis()
            val today = tehranDay(now)
            durable.goals().put(newInstallment("plan", "گوشی", 10_000_000, 3, jalaliOf(today).day, now)!!)
            putManualTxn(durable, "cash", now, -10_000_000, CAT_INSTALMENT, "", "گوشی", now, null, null, planId = "plan")
            // The link a tick on the plan's sheet would have made: this row, this plan, this amount.
            val link = durable.decisions().answerFor(manualRef("cash"), DecisionKind.INSTALLMENT)!!
            assertEquals(InstallmentLink("plan", 10_000_000).encode(), link.value)
            // Money coming in never pays a plan, whatever it was opened from.
            putManualTxn(durable, "back", now, 10_000_000, "cat_income", "", "", now, null, null, planId = "plan")
            assertNull(durable.decisions().answerFor(manualRef("back"), DecisionKind.INSTALLMENT))

            derive(durable, derived, emptyMap(), now)
            val view = ledgerView(derived, durable)
            val plan = view.installments.single()
            assertEquals(listOf(manualRef("cash")), plan.payments.map { it.txn.ref })
            assertEquals(1, plan.paidCount)
            assertEquals(10_000_000L, plan.paidRial)
            // Still a real row of دفتر: in the month's spending once, under قسط و وام, with its note.
            val row = view.entries.single { it.txn.ref == manualRef("cash") }
            assertEquals(CAT_INSTALMENT, row.categoryId)
            assertEquals("گوشی", row.note)
            assertEquals(10_000_000L, currentMonthReport(view.entries, today).spentRial)
        } finally {
            derived.close()
            durable.close()
        }
    }

    @Test
    fun `an installment is read as one, and never as a savings goal`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val durable = Room.inMemoryDatabaseBuilder(context, DurableDb::class.java).build()
        val derived = Room.inMemoryDatabaseBuilder(context, DerivedDb::class.java).build()
        try {
            seedBuiltins(durable)
            val now = System.currentTimeMillis()
            val today = tehranDay(now)
            durable.goals().put(newInstallment("plan", "گوشی", 10_000_000, 3, jalaliOf(today).day, now)!!)
            durable.goals().put(
                Goal(
                    id = "trip", nameFa = "سفر", targetRial = 50_000_000, kind = GoalKind.SAVE,
                    period = GoalPeriod.ONCE, startsOn = today, createdAt = now, updatedAt = now,
                )
            )
            // Linked to a message the ledger no longer holds, which is the case the copied amount is for.
            durable.decisions().put(
                TxnDecision(
                    "d1", "s:gone:0", DecisionKind.INSTALLMENT,
                    InstallmentLink("plan", 10_000_000).encode(), now, now,
                )
            )

            val view = ledgerView(derived, durable)
            // Before, every row that was not a cap came back as a savings goal.
            assertEquals(listOf("trip"), view.goals.map { it.goal.id })
            assertTrue(view.budgets.isEmpty())
            val plan = view.installments.single()
            assertEquals("plan", plan.plan.id)
            assertEquals(10_000_000L, plan.paidRial)
            assertEquals(0L, plan.overdueRial)
        } finally {
            derived.close()
            durable.close()
        }
    }

    @Test
    fun `a bill keeps its missing end through the database and comes back a bill`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val durable = Room.inMemoryDatabaseBuilder(context, DurableDb::class.java).build()
        val derived = Room.inMemoryDatabaseBuilder(context, DerivedDb::class.java).build()
        try {
            seedBuiltins(durable)
            val now = System.currentTimeMillis()
            durable.goals().put(newInstallment("rent", "اجاره", 80_000_000, NO_END, jalaliOf(tehranDay(now)).day, now)!!)
            val rent = ledgerView(derived, durable).installments.single()
            assertTrue(rent.plan.isBill)
            assertNull(rent.count)
            assertNull(rent.totalRial)
            assertFalse(rent.done)
            assertEquals(tehranDay(now), rent.nextDue)
        } finally {
            derived.close()
            durable.close()
        }
    }

    @Test
    fun `a plan in dollars keeps its unit through the database and is priced by the rates the view is read with`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val durable = Room.inMemoryDatabaseBuilder(context, DurableDb::class.java).build()
        val derived = Room.inMemoryDatabaseBuilder(context, DerivedDb::class.java).build()
        try {
            seedBuiltins(durable)
            val now = System.currentTimeMillis()
            val day = jalaliOf(tehranDay(now)).day
            durable.goals().put(newInstallment("gpt", "چت‌جی‌پی‌تی", 18_000_000, 12, day, now, unitId = "usd", unitAmount = 20.0)!!)
            val stored = durable.goals().byId("gpt")!!
            assertEquals("usd", stored.unitId)
            assertEquals(20.0, stored.unitAmount, 0.0)
            assertEquals(18_400_000L, ledgerView(derived, durable, rates = mapOf("usd" to 92_000.0)).installments.single().paymentRial)
            // Read with no rates — never zero, and never the 18 million it cost when saved.
            assertNull(ledgerView(derived, durable).installments.single().paymentRial)
        } finally {
            derived.close()
            durable.close()
        }
    }
}
