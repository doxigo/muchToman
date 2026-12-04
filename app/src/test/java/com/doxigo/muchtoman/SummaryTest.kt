package com.doxigo.muchtoman

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** «خلاصهٔ روزانه»: what goes in it on a given day, silence on an empty one, the lock face, and the default. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class SummaryTest {

    private val context: Context = ApplicationProvider.getApplicationContext()

    private val first = jalaliDay(1405, 6, 31)
    private val today = first - 3
    private val tenAm = tehranDayStart(today) + 10 * 3_600_000L

    /** گوشی: three payments, the first on [first]. */
    private val phone = Goal(
        id = "phone", nameFa = "گوشی", targetRial = 10_000_000, kind = GoalKind.INSTALLMENT,
        period = GoalPeriod.MONTH, startsOn = first, endsOn = jalaliMonthsAfter(first, 2),
        createdAt = 0, updatedAt = 0,
    )

    /** Rent, a bill: no end, due the day before [first]. */
    private val rent = Goal(
        id = "rent", nameFa = "اجاره", targetRial = 80_000_000, kind = GoalKind.INSTALLMENT,
        period = GoalPeriod.MONTH, startsOn = first - 1, endsOn = null, createdAt = 0, updatedAt = 0,
    )

    private fun cheque(id: String, day: Long) = newCheque(id, "ودیعه", 500_000_000, day, "MELLAT", now = 0)!!

    /** ۳۰ میلیون تومان, stated by the bank: short of a ۵۰ میلیون cheque. */
    private val mellat = BankAccount(bank = "MELLAT", balance = 30_000_000.0, anchored = true)

    private fun progress(plan: Goal) = installmentProgress(plan, emptyMap(), emptyList(), today)

    /** رستوران و کافه at ۸۳٪ of its مرداد cap — NotifyTest's fixture. */
    private val dining: BudgetProgress = run {
        val start = jalaliDay(1405, 5, 1)
        val goal = Goal(
            id = "b1", nameFa = "رستوران و کافه", targetRial = 50_000_000, kind = GoalKind.CAP,
            categoryId = "cat_dining", period = BudgetPeriod.MONTH.id, startsOn = start, createdAt = 0, updatedAt = 0,
        )
        val txn = Txn(
            ref = "s:0001:0", srcHash = "s:0001:0", seq = 0, at = tehranDayStart(start), day = start,
            bank = "SAMAN", accountId = "SAMAN", direction = "out", amountRial = 41_500_000, signedRial = -41_500_000,
            balanceRial = null, feeRial = null, mask = "", instrument = "unknown", merchant = "جایی", merchantNorm = "جایی",
            refNo = "", printedAt = "", channel = "unknown", unitPrinted = "none", inferred = false, parserVer = PARSER_VERSION,
        )
        val spend = LedgerEntry(
            txn = txn, categoryId = "cat_dining", categoryFa = "رستوران و کافه", confidence = Confidence.NONE,
            needsReview = false, duplicate = false, transfer = false,
        )
        budgetProgress(goal, listOf(spend), start + 5)
    }

    private fun live(): List<Notification> =
        context.getSystemService(NotificationManager::class.java).activeNotifications.map { it.notification }

    private fun title(note: Notification): String = note.extras.getCharSequence(Notification.EXTRA_TITLE)!!.toString()

    private fun text(note: Notification): String = note.extras.getCharSequence(Notification.EXTRA_TEXT)!!.toString()

    @Test
    fun `the summary lists what falls due inside her window, soonest first, then the budgets crossed`() {
        val tomorrow = cheque("c1", today + 1)
        val far = cheque("c2", today + 10)
        val passed = cheque("c3", today + 1).copy(endsOn = today)
        val lines = dailySummaryLines(
            installments = listOf(progress(phone), progress(rent)),
            cheques = listOf(far, passed, tomorrow),
            budgets = listOf(dining),
            accounts = listOf(mellat),
            daysBefore = 3,
            today = today,
        )
        assertEquals(
            listOf(
                // The one that can bounce says why, and sorts first by its date.
                "سررسید چک «ودیعه» فرداست؛ تو حساب بانک ملت ۳۰ میلیون تومان هست؛ ۲۰٬۰۰۰٬۰۰۰ تومان کمه.",
                "اجاره: سررسیدش پس‌فرداست",
                "گوشی: سررسید قسط ۳ روز دیگه‌ست",
                budgetAlertTitle(dining),
            ),
            lines,
        )
        // A narrower window lists less; reminders off lists only the budget.
        assertEquals(1, dailySummaryLines(listOf(progress(phone), progress(rent)), listOf(tomorrow), emptyList(), listOf(mellat), 1, today).size)
        assertEquals(listOf(budgetAlertTitle(dining)), dailySummaryLines(listOf(progress(phone)), listOf(tomorrow), listOf(dining), listOf(mellat), -1, today))
        assertEquals("خلاصهٔ امروز: ۴ مورد", dailySummaryTitle(lines.size))
    }

    @Test
    fun `nothing due is silence, and something due is said once a day`() {
        val store = Store(context)
        store.dailySummary = 21
        val nine = tehranDayStart(today) + 21 * 3_600_000L
        // Due in three days, her window one: nothing for today.
        announceSummary(context, store, listOf(progress(phone)), emptyList(), emptyList(), nine)
        assertTrue(live().isEmpty())
        // The day still counts as said: nothing rings again for it.
        assertEquals(today, store.summaryDay)

        store.installmentReminder = 3
        val next = nine + DAY_MS
        announceSummary(context, store, listOf(progress(phone)), emptyList(), listOf(dining), next)
        val note = live().single()
        assertEquals("خلاصهٔ امروز: ۲ مورد", title(note))
        assertEquals(
            listOf("گوشی: سررسید قسط پس‌فرداست", budgetAlertTitle(dining)),
            note.extras.getCharSequenceArray(NotificationCompat.EXTRA_TEXT_LINES)!!.map { it.toString() },
        )
        // A budget is news once: the next day's summary has only the payment.
        announceSummary(context, store, listOf(progress(phone)), emptyList(), listOf(dining), next + DAY_MS)
        assertEquals("خلاصهٔ امروز: ۱ مورد", title(live().single()))
    }

    @Test
    fun `the summary is inbox style with her line on top, and its public face names nothing of hers`() {
        val lines = listOf("گوشی: سررسید قسط فرداست", budgetAlertTitle(dining))
        val quip = "یه قدم نزدیک‌تر به آزادی"
        val note = summaryNote(context, lines, quip, tenAm)

        assertEquals("خلاصهٔ امروز: ۲ مورد", title(note))
        // Collapsed, the line; expanded, the line and then the facts.
        assertEquals(quip, text(note))
        assertEquals(
            listOf(quip) + lines,
            note.extras.getCharSequenceArray(NotificationCompat.EXTRA_TEXT_LINES)!!.map { it.toString() },
        )
        assertEquals(NotificationCompat.VISIBILITY_PRIVATE, note.visibility)
        val public = note.publicVersion!!
        assertEquals(summaryPublicTitle(), title(public))
        assertEquals(publicBody(), text(public))
        for (line in listOf(title(public), text(public))) {
            assertTrue(!line.contains("گوشی") && !line.contains(dining.categoryFa) && !line.contains("۲"))
        }
        // Without a line, the soonest thing leads.
        assertEquals(lines.first(), text(summaryNote(context, lines, null, tenAm)))

        Store(context).lockEnabled = true
        val locked = summaryNote(context, lines, quip, tenAm)
        assertEquals(NotificationCompat.VISIBILITY_SECRET, locked.visibility)
        assertEquals("خلاصهٔ امروز: ۲ مورد", title(locked))
    }

    @Test
    fun `with the summary on, only a cheque its account cannot cover speaks on its own`() {
        val store = Store(context)
        store.dailySummary = 8
        val tomorrowPlan = phone.copy(startsOn = today + 1, endsOn = jalaliMonthsAfter(today + 1, 2))
        val bounce = cheque("c1", today + 1)
        announceInstallments(context, store, listOf(progress(tomorrowPlan)), listOf(bounce), tenAm)
        // No balance known for ملت: said at once, as unknown. The payment waits for the summary.
        assertEquals(listOf("سررسید چک «ودیعه» فرداست"), live().map(::title))
        assertEquals(mapOf("c1" to today + 1), store.installmentMarks)

        // A crossing waits too, its marks left for the summary to move.
        announceBudgets(context, store, listOf(dining))
        assertEquals(1, live().size)
        assertTrue(store.budgetMarks.isEmpty())
    }

    @Test
    fun `the summary is off by default, and comes at the next of her hours`() {
        assertEquals(-1, Store(context).dailySummary)
        assertEquals("خاموش", dailySummaryFa(Store(context).dailySummary))
        assertEquals("۹ شب", dailySummaryFa(21))
        val start = tehranDayStart(today)
        assertEquals(3_600_000L, dailySummaryDelay(21, start + 20 * 3_600_000L))
        // Past today's: tomorrow's, never a second one now.
        assertEquals(DAY_MS, dailySummaryDelay(21, start + 21 * 3_600_000L))
        assertEquals(DAY_MS - 30 * 60_000L, dailySummaryDelay(21, start + 21 * 3_600_000L + 30 * 60_000L))
    }
}
