package com.doxigo.muchtoman

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** آینده: what «+ تازه» offers, and the order each of the tab's lists reads in. pwa/test/future.test.ts is the same test. */
class FutureTest {

    private val today = jalaliDay(1405, 9, 15)

    /** A plan of three payments whose first fell due on [first], [paid] of them covered. */
    private fun plan(id: String, first: Long, paid: Int = 0): InstallmentProgress {
        val goal = Goal(
            id = id, nameFa = id, targetRial = 10_000_000, kind = GoalKind.INSTALLMENT, period = GoalPeriod.MONTH,
            startsOn = first, endsOn = jalaliMonthsAfter(first, 2), createdAt = 0, updatedAt = 0,
        )
        return installmentProgress(goal, (1..paid).associate { "$id$it" to InstallmentLink(id, 10_000_000) }, emptyList(), today)
    }

    private fun cheque(id: String, day: Long) = newCheque(id, id, 500_000_000, day, "MELLAT", now = 0)!!

    private fun cap(id: String, percent: Int) = budgetProgress(
        Goal(
            id = id, nameFa = "", targetRial = 50_000_000, kind = GoalKind.CAP, period = BudgetPeriod.MONTH.id,
            startsOn = today, createdAt = 0, updatedAt = 0, categoryId = "cat_dining",
        ),
        emptyList(), today,
    ).copy(percent = percent)

    private fun goal(id: String, endsOn: Long?, done: Boolean = false) = goalProgress(
        Goal(
            id = id, nameFa = id, targetRial = 50_000_000, kind = GoalKind.SAVE, period = GoalPeriod.ONCE,
            startsOn = today - 30, endsOn = endsOn, createdAt = 0, updatedAt = 0,
        ),
        emptyList(), today,
    ).copy(done = done)

    private fun FutureDue.named() = when (this) {
        is FutureDue.Cheque -> cheque.id
        is FutureDue.Plan -> progress.plan.id
    }

    @Test
    fun `the chooser offers each of the six kinds once, in the page's order, each with its line`() {
        assertEquals(FutureKind.entries, FUTURE_CHOICES.map { it.kind })
        assertEquals(listOf("قسط یا خرج ثابت", "چک", "بودجه", "هدف", "می‌خوام بخرم", "طلب یا بدهی"), FUTURE_CHOICES.map { it.title })
        assertTrue(FUTURE_CHOICES.all { it.sub.isNotBlank() })
    }

    @Test
    fun `dues lead with what is late, the furthest behind first, then the soonest, and a plan paid off closes them`() {
        val dues = futureDues(
            listOf(
                plan("paid-off", today - 200, paid = 3), plan("next-month", today + 30), plan("two-months-late", today - 60),
                plan("paid-too", today - 300, paid = 3),
            ),
            listOf(cheque("in-a-week", today + 7), cheque("bounced", today - 2)),
        )
        assertEquals(listOf("two-months-late", "bounced", "in-a-week", "next-month", "paid-off", "paid-too"), dues.map { it.named() })
    }

    @Test
    fun `on one day a cheque stands before a payment, and each kind keeps the order it came in`() {
        val dues = futureDues(listOf(plan("rent", today), plan("phone", today)), listOf(cheque("first", today), cheque("second", today)))
        assertEquals(listOf("first", "second", "rent", "phone"), dues.map { it.named() })
        assertEquals(emptyList<FutureDue>(), futureDues(emptyList(), emptyList()))
    }

    @Test
    fun `budgets read over the cap first, then nearest it, a tie as it came`() {
        val list = listOf(cap("quiet", 12), cap("over", 124), cap("near", 89), cap("near-too", 89))
        assertEquals(listOf("over", "near", "near-too", "quiet"), budgetsByUrgency(list).map { it.goal.id })
    }

    @Test
    fun `goals read by deadline, one gone by first, then those with none, and one reached last`() {
        val list = listOf(
            goal("someday", null), goal("reached", today + 1, done = true), goal("spring", today + 90), goal("overdue", today - 5),
            goal("someday-too", null), goal("reached-no-date", null, done = true),
        )
        assertEquals(
            listOf("overdue", "spring", "someday", "someday-too", "reached", "reached-no-date"),
            goalsByUrgency(list).map { it.goal.id },
        )
    }
}
