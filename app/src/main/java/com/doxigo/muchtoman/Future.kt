package com.doxigo.muchtoman

/**
 * آینده's shape (pwa/src/future.ts is the same file): what the tab can hold, in the order the page
 * lays it out, and the order each list reads in — what asks for her first, what is fine after it.
 *
 * The page has one way to add anything, the title line's «+ تازه», which asks [FUTURE_ADD_FA] over
 * [FUTURE_CHOICES]. A kind she has none of takes no room on the page, so its one line of meaning
 * lives here, on the row that starts it.
 */
enum class FutureKind { INSTALLMENT, CHEQUE, BUDGET, GOAL, WANTED, LOAN }

/** One row of the chooser: what it adds, what that is for, and its mark. */
class FutureChoice(val kind: FutureKind, val title: String, val sub: String, val glyph: CategoryGlyph)

/** The title pill's word and its name aloud, the chooser's question, and the tab before she has added anything. */
const val FUTURE_ADD_WORD_FA = "تازه"
const val FUTURE_ADD_LABEL_FA = "اضافه کردن به آینده"
const val FUTURE_ADD_FA = "چی اضافه می‌کنی؟"
const val FUTURE_EMPTY_TITLE_FA = "هنوز چیزی اضافه نکردی"
const val FUTURE_EMPTY_FA =
    "بودجه، هدف، قسط و چک، چیزی که می‌خوای بخری یا قرضی که دادی و گرفتی رو از دکمه «+ تازه» بالای صفحه اضافه کن."

/** The page's sections, by name. */
const val FUTURE_DUES_FA = "سررسیدها"
const val FUTURE_BUDGETS_FA = "بودجه‌ها"
const val FUTURE_GOALS_FA = "هدف‌ها"

/** What «+ تازه» offers, in the page's own order: what falls due, what she limits, what she is after, who owes whom. */
val FUTURE_CHOICES: List<FutureChoice> = listOf(
    FutureChoice(FutureKind.INSTALLMENT, "قسط یا خرج ثابت", "وام، اجاره، قبض، بیمه؛ هر چی سر موعد می‌دی.", CategoryGlyph.INSTALMENT),
    FutureChoice(FutureKind.CHEQUE, "چک", "چکی که دادی یا گرفتی؛ اگه حساب چکت کم باشه می‌گیم.", CategoryGlyph.RECEIPT),
    FutureChoice(FutureKind.BUDGET, "بودجه", "سقف کل خرجت یا یه دسته؛ نزدیکش خبرت می‌کنیم.", CategoryGlyph.PERCENT),
    FutureChoice(FutureKind.GOAL, "هدف", "مبلغی که می‌خوای تا یه روزی جمع کنی.", CategoryGlyph.STAR),
    FutureChoice(FutureKind.WANTED, "می‌خوام بخرم", "چیزی که می‌خوای بخری، با قیمت امروزش.", CategoryGlyph.TAG),
    FutureChoice(FutureKind.LOAN, "طلب یا بدهی", "قرضی که دادی یا گرفتی؛ کنار جمع دارایی‌هات، نه توش.", CategoryGlyph.LEND),
)

/** One row of «سررسیدها»: a plan — an installment or a bill — or a cheque. */
sealed interface FutureDue {
    class Cheque(val cheque: Goal) : FutureDue
    class Plan(val progress: InstallmentProgress) : FutureDue
}

/** The day a due is waiting on: a cheque's own date; a plan's first payment not yet covered, or none once paid off. */
private val FutureDue.day: Long
    get() = when (this) {
        is FutureDue.Cheque -> cheque.startsOn
        is FutureDue.Plan -> progress.nextDue ?: Long.MAX_VALUE
    }

/**
 * «سررسیدها» in the order they ask for her: by the day the oldest thing still owed fell or falls due,
 * so what is late leads — the furthest behind first — then what comes soonest, and a plan paid off,
 * which asks for nothing, closes the list. Stable, as خانه's own list is ([dueSoon]): on one day a
 * cheque stands before a payment.
 */
fun futureDues(installments: List<InstallmentProgress>, cheques: List<Goal>): List<FutureDue> =
    (cheques.map { FutureDue.Cheque(it) } + installments.map { FutureDue.Plan(it) }).sortedBy { it.day }

/** The caps furthest along first — over its roof, then nearest it — as خانه lists them. Stable. */
fun budgetsByUrgency(budgets: List<BudgetProgress>): List<BudgetProgress> = budgets.sortedByDescending { it.percent }

/**
 * Goals with a deadline first, the nearest leading — a deadline gone by is the nearest of all — then
 * the ones with none, and a goal reached last: it asks for nothing more. Stable.
 */
fun goalsByUrgency(goals: List<GoalProgress>): List<GoalProgress> =
    goals.sortedWith(
        compareBy<GoalProgress> { if (it.done) 2 else if (it.goal.endsOn == null) 1 else 0 }
            .thenBy { if (it.done) 0L else it.goal.endsOn ?: 0L },
    )

/** Where one of خانه's rows lands on the tab: a due at the head of «سررسیدها», a cap at «بودجه‌ها». */
enum class FutureLanding { DUES, BUDGETS }
