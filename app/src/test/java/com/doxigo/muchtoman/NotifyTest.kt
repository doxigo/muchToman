package com.doxigo.muchtoman

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The lock screen: every note carries a redacted public version, which Android shows only when she
 * hides sensitive content there. With the app lock off a note is VISIBILITY_PRIVATE; with it on,
 * VISIBILITY_SECRET keeps it off the lock screen entirely. Either way the full words are the note.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class NotifyTest {

    private val context: Context = ApplicationProvider.getApplicationContext()

    private var n = 0

    /** A transaction fixture, copied from [FilingTest]: اسنپ, ۴۵۰ هزار تومان out. */
    private fun waiting(at: Long, merchant: String = "اسنپ", signed: Long? = -4_500_000L): LedgerEntry {
        n++
        val ref = "s:%04d:0".format(n)
        return LedgerEntry(
            txn = Txn(
                ref = ref, srcHash = ref, seq = 0, at = at, day = tehranDay(at),
                bank = "SAMAN", accountId = "SAMAN",
                direction = signed?.let { if (it > 0) "in" else "out" },
                amountRial = signed?.let { kotlin.math.abs(it) }, signedRial = signed,
                balanceRial = null, feeRial = null, mask = "", instrument = "unknown",
                merchant = merchant, merchantNorm = merchant, refNo = "", printedAt = "",
                channel = "unknown", unitPrinted = "none", inferred = false,
                parserVer = PARSER_VERSION,
            ),
            categoryId = CAT_UNCATEGORISED, categoryFa = "دسته‌بندی نشده", confidence = Confidence.NONE,
            needsReview = true, duplicate = false, transfer = false,
        )
    }

    // ─────────── the budget fixture, copied from [BudgetTest] ───────────

    private val first = jalaliDay(1405, 5, 1)
    private val dining = "cat_dining"

    private fun spend(day: Long, signed: Long): LedgerEntry =
        waiting(at = tehranDayStart(day), signed = signed).copy(
            txn = waiting(at = tehranDayStart(day), signed = signed).txn.copy(day = day, merchant = "جایی", merchantNorm = "جایی"),
            categoryId = dining, categoryFa = "رستوران و کافه", needsReview = false,
        )

    private fun budget(cap: Long) = Goal(
        id = "b1", nameFa = "رستوران و کافه", targetRial = cap, kind = GoalKind.CAP,
        categoryId = dining, period = BudgetPeriod.MONTH.id, startsOn = first,
        createdAt = 0, updatedAt = 0,
    )

    private fun title(note: Notification): String =
        note.extras.getCharSequence(Notification.EXTRA_TITLE)!!.toString()

    private fun text(note: Notification): String =
        note.extras.getCharSequence(Notification.EXTRA_TEXT)!!.toString()

    // ─────────── the three notes ───────────

    @Test
    fun `the budget note is private and its public face names no category and no figure`() {
        val progress = budgetProgress(budget(50_000_000), listOf(spend(first, -41_500_000)), first + 5)
        val note = budgetNote(context, progress)

        assertEquals(NotificationCompat.VISIBILITY_PRIVATE, note.visibility)
        val public = note.publicVersion
        assertNotNull(public)
        assertEquals(budgetPublicTitle(), title(public!!))
        assertEquals(publicBody(), text(public))
        // The actual point: nothing of the category or the figures reaches a locked screen.
        for (line in listOf(title(public), text(public))) {
            assertTrue(!line.contains(progress.categoryFa))
            assertTrue(!line.contains(faNumber(progress.percent.toDouble())))
            assertTrue(!line.contains(faCompact(tomanOf(progress.capRial!!))))
            assertTrue(!line.contains(faCompact(tomanOf(progress.leftRial))))
        }
        // Behind the lock, nothing changed.
        assertEquals(budgetAlertTitle(progress), title(note))
        assertEquals(budgetAlertBody(progress), text(note))
    }

    @Test
    fun `a landed note is private and its public face names no merchant and no amount`() {
        val entry = waiting(at = 1_000L)
        val note = landedNote(context, entry)

        assertEquals(NotificationCompat.VISIBILITY_PRIVATE, note.visibility)
        val public = note.publicVersion
        assertNotNull(public)
        assertEquals(landedPublicTitle(), title(public!!))
        assertEquals(publicBody(), text(public))
        // The actual point: neither the merchant nor a digit of the amount is on a locked screen.
        val rial = entry.txn.amountRial!!
        for (line in listOf(title(public), text(public))) {
            assertTrue(!line.contains(entry.txn.merchant))
            assertTrue(!line.contains(faCompact(tomanOf(rial))))
            assertTrue(!line.contains(faNumber(tomanOf(rial))))
        }
        // Behind the lock, the full words are unchanged.
        assertEquals(landedTitle(entry), title(note))
        assertEquals(landedBody(entry), text(note))
    }

    @Test
    fun `the summary is private and its public face only counts`() {
        val alert = FilingAlert(fresh = 2, waiting = 3, newest = waiting(at = 2_000L), filed = 1)
        val note = filingSummary(context, alert)

        assertEquals(NotificationCompat.VISIBILITY_PRIVATE, note.visibility)
        val public = note.publicVersion
        assertNotNull(public)
        assertEquals(filingPublicTitle(3), title(public!!))
        assertEquals(publicBody(), text(public))
        for (line in listOf(title(public), text(public))) {
            assertTrue(!line.contains(alert.newest.txn.merchant))
            assertTrue(!line.contains(faNumber(tomanOf(alert.newest.txn.amountRial!!))))
        }
        // Behind the lock, the full words are unchanged.
        assertEquals(filingAlertTitle(alert), title(note))
        assertEquals(filingAlertBody(alert), text(note))
    }

    @Test
    fun `a household note is private and its public face names nobody and no figure`() {
        val entry = waiting(at = 1_000L).copy(ownerMemberId = "m2", ownerName = "مریم", needsReview = false)
        val note = familyNote(context, entry)

        assertEquals(NotificationCompat.VISIBILITY_PRIVATE, note.visibility)
        val public = note.publicVersion
        assertNotNull(public)
        assertEquals(familyPublicTitle(), title(public!!))
        assertEquals(publicBody(), text(public))
        // Whose it was is as private as what it was.
        val rial = entry.txn.amountRial!!
        for (line in listOf(title(public), text(public))) {
            assertTrue(!line.contains(entry.ownerName))
            assertTrue(!line.contains(entry.txn.merchant))
            assertTrue(!line.contains(faCompact(tomanOf(rial))))
        }
        assertEquals(familyTitle(entry), title(note))
        assertEquals(familyBody(entry), text(note))
    }

    @Test
    fun `with the app lock on every note is secret and still says its full words`() {
        Store(context).lockEnabled = true
        val progress = budgetProgress(budget(50_000_000), listOf(spend(first, -41_500_000)), first + 5)
        val entry = waiting(at = 1_000L)
        val alert = FilingAlert(fresh = 2, waiting = 3, newest = entry, filed = 1)
        val notes = listOf(
            budgetNote(context, progress) to budgetAlertTitle(progress),
            landedNote(context, entry) to landedTitle(entry),
            filingSummary(context, alert) to filingAlertTitle(alert),
            familyNote(context, entry) to familyTitle(entry),
            familySummary(context, listOf(entry, entry)) to familyAlertTitle(listOf(entry, entry)),
        )
        for ((note, fullTitle) in notes) {
            assertEquals(NotificationCompat.VISIBILITY_SECRET, note.visibility)
            // The regression this pins: the shade she reads once the phone is open had said
            // «تراکنش تازه» and nothing else on every transaction.
            assertEquals(fullTitle, title(note))
        }
        assertEquals(landedBody(entry), text(landedNote(context, entry)))
    }

    // ─────────── a plan edited in place ───────────

    @Test
    fun `an edited plan's reminder says the amount it was edited to`() {
        val due = jalaliDay(1405, 6, 31)
        val now = tehranDayStart(due - 1) + 10 * 3_600_000L
        val plan = newInstallment("phone", "گوشی", 10_000_000, 3, 31, now)!!
        val edited = editedInstallment(plan, 0, "گوشی", 12_000_000, 3, 31, now)!!
        val progress = installmentProgress(edited, emptyMap(), emptyList(), due - 1)
        val (said, on) = installmentNews(listOf(progress), 1, emptyMap(), now).due.single()
        notifyInstallment(context, said, on, now)
        val note = context.getSystemService(NotificationManager::class.java)
            .activeNotifications.single { it.tag == "phone" }.notification
        assertEquals("گوشی: سررسید قسط فرداست", title(note))
        assertEquals("۱٫۲ میلیون تومان • ${faDate(due)}", text(note))
    }

    // ─────────── the public words themselves ───────────

    @Test
    fun `the public words count in Persian and a lone one reads like a note`() {
        assertEquals("۳ تراکنش تازه", filingPublicTitle(3))
        assertEquals(landedPublicTitle(), filingPublicTitle(1))
    }
}
