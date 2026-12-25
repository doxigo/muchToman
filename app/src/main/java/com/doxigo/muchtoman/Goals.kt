package com.doxigo.muchtoman

import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.pow

/**
 * Goals, and the one place this app is willing to encourage anybody.
 *
 * Concrete, monitored goals are the encouragement with actual evidence behind them, which is
 * why they get a table and streaks do not. Progress is **computed, never stored**: a stored
 * figure is one that can drift away from the transactions underneath it, and then the app is
 * congratulating her on a number it made up.
 *
 * Four shapes, and no more:
 *  - `save` — put this much aside by then. This file.
 *  - `cap`  — keep spending under this much, per week, month or فصل. That is a budget, and it
 *    lives in `Budget.kt`, which is one row of this same table read a different way. A cap names
 *    a category, or names none and is then the roof over all of them — see [Goal.total].
 *  - `installment` — pay this much a month, this many times. `Installments.kt`; always private.
 *  - `cheque` — a cheque she wrote, due on one day from one bank account. `Cheques.kt`; always private.
 *
 * They share a table because they share everything that matters — a target in Rial, a period, a
 * start, an end, and progress that is never written down — and they are two files because the
 * arithmetic runs in opposite directions: a goal is met by reaching its figure and a budget by
 * not reaching its own. Keeping both in one `when` is how the sign of that comparison gets
 * flipped by somebody who is reading the other half.
 *
 * A goal or a cap is hers or the household's, and that is [Goal.shared] — one flag deciding both
 * who sees the figure and whose spending counts against it, because those are not two questions.
 * An installment is only ever hers; `Installments.kt` says why.
 *
 * ## In another unit — «۵٬۰۰۰ دلار»
 *
 * A savings goal, a cap and a plan may be stated in any asset the catalog prices ([Goal.unitId],
 * [Goal.unitAmount]); a cheque never is — an Iranian cheque is a rial instrument. What such a figure
 * costs in Toman moves every day, so it is never stored: [targetRialToday] prices it at today's rate
 * on every read, and every reader of a figure goes through it. No rate means no figure — said in
 * words and left out, never counted as zero.
 *
 *  - **A cap** in dollars is that many dollars at today's rate, and the spending under it is the
 *    Toman it always was. So the roof moves with the dollar: on a day the rial falls the same
 *    spending is a smaller share of it, and the 80% / 95% / over warnings read the re-priced roof
 *    (`Budget.kt`). With no rate the card says so and nothing is judged.
 *  - **A savings goal** in dollars is usually set to keep up with the rial falling, so its progress
 *    is counted in dollars **at the rate of the day each Toman was kept** ([goalProgress]): a month
 *    she saved ten million when the dollar was at 80,000 is 125 dollars put aside, and stays 125
 *    when the dollar reaches 100,000. Counted at today's rate instead, every rise would take back
 *    savings she already made, which is the inflation the goal was set to see past. What is *left*
 *    is the part that costs more, and the card says it at today's rate. A day with no rate on file
 *    near it ([rateOn]) is counted at today's, and the card says that some were.
 */

object GoalKind {
    const val SAVE = "save"
    const val CAP = "cap"
    const val INSTALLMENT = "installment"
    const val CHEQUE = "cheque"

    /** A cheque she was given. Its own kind, so nothing that sums what she owes can pick it up. */
    const val CHEQUE_IN = "cheque_in"
}

/**
 * The `period` column's vocabulary. Values, not an enum, because these strings are on disk —
 * [BudgetPeriod] is the enum that carries the behaviour, and it names these as its ids.
 */
object GoalPeriod {
    /** A budget kept Saturday to Friday. */
    const val WEEK = "week"

    /** A Jalali month, which is what her salary, her rent and her bills already run on. */
    const val MONTH = "jmonth"

    /** A فصل — three Jalali months, which in Iran is exactly a season. */
    const val QUARTER = "jquarter"

    /** A bill due once a Jalali year — see [BillCycle]. No budget runs this long. */
    const val YEAR = "jyear"

    /** A savings goal, which has no period at all: it runs from its start to its deadline. */
    const val ONCE = "once"
}

@Entity(tableName = "goal")
data class Goal(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "name_fa") val nameFa: String,
    @ColumnInfo(name = "target_rial") val targetRial: Long,
    val kind: String,
    /**
     * For a cap, which category it holds down — or **null for the whole month's spending**.
     *
     * Null carries two meanings and they never meet, because they live under different [kind]s: a
     * savings goal has no category to name, and a cap with none is the roof over all of them. See
     * [Goal.total], which is the only way this file asks the question.
     */
    @ColumnInfo(name = "category_id") val categoryId: String? = null,
    val period: String,
    @ColumnInfo(name = "starts_on") val startsOn: Long,
    @ColumnInfo(name = "ends_on") val endsOn: Long? = null,
    @ColumnInfo(name = "created_at") val createdAt: Long,
    @ColumnInfo(name = "updated_at") val updatedAt: Long,
    val deleted: Boolean = false,
    /**
     * Whose figure this is: hers alone, or the household's. One flag, and it decides **both**
     * things that could have been two switches — who can see it and whose spending counts.
     *
     * That is not a shortcut, it is the whole question. A cap that syncs to her partner's phone
     * but only measures her own receipts is a number the two of them read differently while
     * looking at the same card; a cap that stays on this phone but counts his café run is one she
     * can go over without spending a Toman. Neither is a state anybody asked for. So there is one
     * question — «مال خودم» or «خانوادگی» — and everything follows from the answer.
     *
     * False on every row that predates the column, which is the safe direction on an upgrade:
     * nothing that was private starts leaving the phone because a build shipped. On a phone with
     * no household it is also the *only* direction, and it changes nothing — see [scopedTo].
     */
    val shared: Boolean = false,
    /**
     * Who set it, kept for the sentence a shared card carries rather than for permission.
     *
     * Anybody in the household may move a shared figure — it is theirs together, and a budget one
     * of them cannot adjust is a budget they cannot keep. What this field buys is attribution:
     * «سقفی که مریم گذاشت» is a fact about a card that appeared on her phone without her doing
     * anything, and a card that arrives unattributed reads as the app having invented it.
     *
     * Blank on a private row, and on every row written before the column: there is nobody to name
     * when a figure has only ever been on one phone.
     */
    @ColumnInfo(name = "owner_member_id") val ownerMemberId: String = "",
    /**
     * Who last moved the figure, and the tie-break that makes two phones agree about it.
     *
     * The same device [categoryUpdateWins] uses on a filed receipt, for the same reason: two
     * people editing one budget in the same millisecond is rare and must still converge, so the
     * later stamp wins and the higher member id breaks the draw. A losing edit is a figure that
     * reverts on the next pull — the named ceiling, and cheaper than a CRDT for a number two
     * people change a handful of times a year.
     */
    @ColumnInfo(name = "edited_by_member_id") val editedByMemberId: String = "",
    /**
     * What the figure is stated in — a catalog asset id («usd», «usdt», «gold18»…) — or blank for
     * Toman, which is every row written before the column and every cheque. A savings goal, a cap and
     * a plan may each carry one; see the file comment for what it means on each.
     *
     * On a row in a unit, [targetRial] is only what the figure cost the day she saved it — kept so a
     * build from before units, which reads a shared goal's record as Toman, still shows something
     * sensible. Its Toman today is [targetRialToday], and every reader goes through that.
     *
     * The default is the migration's, so a fresh install and an upgraded one hold the same table,
     * and a row written without the column reads as Toman.
     */
    @ColumnInfo(name = "unit_id", defaultValue = "''") val unitId: String = "",
    /** The figure in [unitId]'s unit — the «۲۰» of «۲۰ دلار»: one payment, the target, the cap. Zero in Toman. */
    @ColumnInfo(name = "unit_amount", defaultValue = "0") val unitAmount: Double = 0.0,
    /**
     * An installment's yearly interest in basis points — ۲۳٫۵٪ is 2350, and 0 a قرض‌الحسنه — or null
     * when she gave none, which is every row written before the column, every bill and every other
     * kind. The payment stays the figure the plan is: this only splits it, in the schedule
     * (`Installments.kt`'s [installmentLoan]).
     */
    @ColumnInfo(name = "rate_bp") val rateBp: Int? = null,
) {
    /**
     * True when this is a cap on everything rather than on one category — «سقف کل خرج».
     *
     * Asked here and nowhere else, so «a cap with no category» never has to be spelled out at a
     * call site where somebody could read it as a savings goal instead.
     */
    val total: Boolean get() = kind == GoalKind.CAP && categoryId == null
}

@Dao
interface GoalDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun put(row: Goal)

    @Query("SELECT * FROM goal WHERE deleted = 0 ORDER BY created_at")
    suspend fun active(): List<Goal>

    /**
     * Every row, buried ones included — what the sync reads, and the one query that must.
     *
     * A deleted goal is exactly the row the household still has to be told about: the tombstone
     * that takes it off the other phones is built from it. [active] would hide the only rows that
     * still have something to say.
     */
    @Query("SELECT * FROM goal ORDER BY created_at")
    suspend fun all(): List<Goal>

    /** One live row by its id — the edit sheet can only be open on one that still exists. */
    @Query("SELECT * FROM goal WHERE id = :id AND deleted = 0")
    suspend fun byId(id: String): Goal?

    /** One row whether or not it is buried, so an arriving record can be judged against it. */
    @Query("SELECT * FROM goal WHERE id = :id")
    suspend fun anyById(id: String): Goal?

    @Query("UPDATE goal SET deleted = 1, updated_at = :now, edited_by_member_id = :by WHERE id = :id")
    suspend fun delete(id: String, now: Long, by: String = "")

    /** Somebody else's shared figure, erased outright when the household it came from is buried. */
    @Query("DELETE FROM goal WHERE id = :id")
    suspend fun erase(id: String)
}

/**
 * The rows one figure is allowed to count: the whole household's, or only hers.
 *
 * The single place [Goal.shared] turns into arithmetic, used by both a cap and a savings goal so
 * the two cannot drift into meaning different things by the same word. A shared figure counts
 * only transactions shared with the household, so private banks do not change one phone's
 * family total. A private figure counts all of this member's own rows.
 *
 * [mineId] is `META_SYNC_MEMBER`, and it is blank on a phone that has never paired. That is not a
 * special case to guard — [LedgerEntry.ownerMemberId] is filled in with the same blank on every
 * local row, so «only mine» on a solo phone selects the whole ledger, which is what it means
 * there. The choice never appears on that phone and never has to.
 */
fun scopedTo(entries: List<LedgerEntry>, mineId: String, shared: Boolean): List<LedgerEntry> =
    if (shared) entries.filter { it.sharedWithFamily } else entries.filter { it.ownerMemberId == mineId }

// ─────────────────────── in another unit ───────────────────────

/** A row stated in dollars, Tether, gold… rather than Toman — see [Goal.unitId]. */
val Goal.inUnit: Boolean get() = unitId.isNotBlank()

/**
 * What [goal]'s figure costs in Rial today — a savings target, a cap, one payment of a plan:
 * [Goal.targetRial] in Toman, and in another unit its [Goal.unitAmount] at today's rate in [rates]
 * (Toman per unit, as `effectiveRates` gives them), truncated. Null when that unit has no rate —
 * never zero, and never the price it had the day she saved it.
 *
 * **The one door to a goal row's Toman figure.** The cards, the sheets, the cap warnings, home and
 * every sum read a row through this (a plan's payment as [installmentPaymentRial], which is this)
 * rather than through [Goal.targetRial], which on a row in another unit is a souvenir. A new reader
 * calls this too.
 */
fun targetRialToday(goal: Goal, rates: Map<String, Double>): Long? =
    if (!goal.inUnit) goal.targetRial else rialAt(goal.unitAmount, rates[goal.unitId])

/**
 * [units] at [toman] a unit, in whole Rial — the arithmetic under [targetRialToday], shared with the
 * sheets' «حدود» lines so the two cannot disagree. Null for no rate or no amount.
 *
 * ponytail: truncated after a millionth of a Rial is added back, so 2.3 × 100,000 lands on 230,000
 * rather than one Rial short of it to binary noise. Capped at the parser's plausibility bound so a
 * hundred and twenty of them still fit a Long.
 */
internal fun rialAt(units: Double, toman: Double?): Long? {
    if (toman == null || !(toman > 0.0) || !(units > 0.0) || !toman.isFinite() || !units.isFinite()) return null
    val rial = floor(units * toman * 10.0 + 1e-6)
    return if (rial < 1.0) null else minOf(rial, MAX_PLAUSIBLE_RIAL.toDouble()).toLong()
}

/**
 * The Rial a goal row stores for what she typed: [rial], or — when she saved it in the same unit
 * and amount it already had — the figure it already holds, so re-saving a goal in dollars untouched
 * is not an edit just because the dollar moved since. On a row in a unit that figure is only a
 * souvenir ([Goal.targetRial]), and churning it would re-publish a shared goal and forget what a
 * cap already said, for nothing she changed.
 */
fun keptTargetRial(goal: Goal, rial: Long, unitId: String, unitAmount: Double): Long =
    if (unitId.isNotBlank() && unitId == goal.unitId && unitAmount == goal.unitAmount) goal.targetRial else rial

/**
 * How far from a day its rate may be read: a week either side. Past its last month [recordRates]
 * keeps one point a week, and a day the app was not opened has none of its own.
 */
private const val RATE_NEAR_DAYS = 7

/**
 * [day]'s rate in [series] (day → Toman per unit, as [rateSeries] gives it): that day's own, else
 * the nearest within [RATE_NEAR_DAYS], the earlier on a tie. Null when nothing is that close.
 *
 * ponytail: a scan of the series per row — a year of points against a goal's rows since its start
 * is a few hundred thousand comparisons at most. A sorted map's floor and ceiling if it shows.
 */
internal fun rateOn(series: Map<Long, Double>, day: Long): Double? =
    series.entries
        .filter { abs(it.key - day) <= RATE_NEAR_DAYS && it.value > 0.0 && it.value.isFinite() }
        .minWithOrNull(compareBy<Map.Entry<Long, Double>>({ abs(it.key - day) }, { it.key }))
        ?.value

/**
 * How long a savings goal may run for, offered before any date.
 *
 * A deadline is what makes a goal something she can pace — [GoalProgress.perMonthRial] cannot
 * exist without one — and it was the field that made the difference between the goal card being
 * a progress bar and being a plan. These are one tap for the answer that is «۶ ماه» nine times out
 * of ten; a deadline none of them fits — a wedding, a term's fees — is typed as a date beside them
 * ([typedDeadline]) or picked off a month's grid ([DayPicker]).
 *
 * Each lands on the **last day** of its own month, so «۶ ماه» chosen on the 28th is six whole
 * months and not five and two days — see [jalaliMonthsAheadEnd].
 */
enum class GoalHorizon(val months: Int?, val fa: String) {
    QUARTER(3, "۳ ماه"),
    HALF(6, "۶ ماه"),
    YEAR(12, "۱ سال"),

    /** No deadline at all, which is a real answer: «هر وقت شد». */
    OPEN(null, "بی‌مهلت"),
    ;

    /** The Tehran day this horizon ends on, or null for [OPEN]. */
    fun endsOn(today: Long): Long? = months?.let { jalaliMonthsAheadEnd(today, it) }
}

/**
 * Where a savings goal stands, worked out from the transactions and nothing else.
 *
 * The Rial figures are its Toman: exact on a goal in Toman, and on one in another unit [units]'s
 * figures at today's rate — null there when today has no rate, never zero. On a goal in Toman they
 * are never null.
 */
data class GoalProgress(
    val goal: Goal,
    val currentRial: Long?,
    val targetRial: Long?,
    /** What is still to be put aside. Zero once the goal is met. */
    val remainingRial: Long?,
    /** 0..1, clamped. Zero on a goal in a unit whose progress has no rate to be counted at. */
    val share: Float,
    /**
     * True when a savings goal is under water — she has spent more than came in since it
     * started, so nothing has been put aside.
     *
     * Kept as a flag rather than shown as a negative figure. "−۴۵ million of 50 million" is
     * arithmetic read aloud and lands as a scolding; nothing was set aside, and that is what
     * the screen says.
     */
    val underWater: Boolean,
    val done: Boolean,
    /** Days until the deadline, today counting as one. Null for a goal with no deadline. */
    val daysLeft: Int?,
    /**
     * What she would have to keep each month from here to land on the target on time.
     *
     * The one figure that makes a goal actionable rather than decorative: «۵۰ میلیون تا اسفند» is
     * an aspiration, «ماهی ۸ میلیون» is a decision about this month. Null when there is no
     * deadline, nothing left to save, or under a month to do it in — a per-month rate over eleven
     * days is a number with no month to spend it in, and the card says the days instead.
     */
    val perMonthRial: Long?,
    /** True when the deadline has passed with the target unmet. Never true for a met goal. */
    val expired: Boolean,
    /**
     * Who set it, when that was somebody else — «مریم». Blank on her own and on every private
     * goal, which is the same thing said twice: a private goal can only be hers.
     */
    val ownerName: String = "",
    /** A goal in another unit's own figures — see [GoalInUnit]. Null on a goal in Toman. */
    val units: GoalInUnit? = null,
    /**
     * What she had kept by each day from [Goal.startsOn] to today — the card's chart. The figure's
     * own count run day by day and floored at zero on each, as the figure is, so its last point is
     * the figure. In Rial on a goal in Toman, in the unit on one in another; null where the figure
     * is unknown.
     */
    val kept: List<Double>? = null,
) {
    /** The household's, and therefore measured against what everybody keeps. */
    val shared: Boolean get() = goal.shared
}

/**
 * A savings goal in another unit, in that unit — the figures its card leads with. Its target is
 * [Goal.unitAmount].
 */
data class GoalInUnit(
    /**
     * What she kept since it started, in the unit: each day's net at that day's rate ([rateOn]),
     * at today's where a day has none on file. Null when such a day meets no rate today either —
     * unknown, and said so, never zero.
     */
    val current: Double?,
    /** What is still to be put aside, in the unit. Zero once met; null with [current]. */
    val remaining: Double?,
    /** [GoalProgress.perMonthRial] in the unit, rounded up at the unit's own decimals. */
    val perMonth: Double?,
    /** True when some day's saving had no rate on file near it and was counted at today's. */
    val atToday: Boolean,
)

/**
 * A savings goal counts what was kept: income minus spending since it started, with transfers and
 * duplicates left out of both sides.
 *
 * Net cash flow is a proxy and it is the honest one available — the app has no notion of a
 * separate savings pot, and inventing one would mean asking her to file every transaction twice.
 * What it costs is that two goals running at once read the same net and so advance together;
 * `startsOn` is what keeps that from being wrong as well as coarse, since each counts only from
 * the month it was set in.
 *
 * ponytail: one net for every goal. Allocating savings between goals needs a way for her to say
 * which pot a deposit went to, which is a whole screen and a decision nobody has asked for yet.
 *
 * A shared goal nets the household and a private one nets only her — [scopedTo], the same gate a
 * cap runs through. Which matters more here than on a cap: two people saving for one trip are
 * putting money aside out of one pot, and a goal that counted half of it would ask them to reach
 * the figure twice.
 *
 * In another unit, each row is counted at its own day's rate — see the file comment for why.
 *
 * ponytail: the day rates are this phone's own record, so two phones sharing a goal in euros can
 * read it a little apart where one recorded a day the other did not; the dollar's is backfilled
 * from the Worker and agrees. Sync a rate series when a household notices.
 */
fun goalProgress(
    goal: Goal,
    entries: List<LedgerEntry>,
    today: Long,
    /** This phone's member id, blank when it has never paired — see [scopedTo]. */
    mineId: String = "",
    /** Who set it, when that was somebody else. See [GoalProgress.ownerName]. */
    ownerName: String = "",
    /** Toman per unit today, as `effectiveRates` gives them — for a goal in another unit. */
    rates: Map<String, Double> = emptyMap(),
    /** That unit's rate by day, as [rateSeries] gives it — empty counts every day at today's. */
    dayRates: Map<Long, Double> = emptyMap(),
): GoalProgress {
    val rows = scopedTo(spendable(entries), mineId, goal.shared).filter { it.txn.day >= goal.startsOn }
    // Today counts as a day she can still save in, for the reason [BudgetWindow.daysLeft] counts
    // it: a zero on the deadline itself would read as "the time is up" on a day it is not.
    val daysLeft = goal.endsOn?.let { (it - today + 1).toInt() }
    if (goal.inUnit) return goalProgressInUnit(goal, rows, today, daysLeft, ownerName, rates[goal.unitId], dayRates)
    val net = rows.sumOf { it.txn.signedRial ?: 0L }
    val current = net.coerceAtLeast(0L)
    val remaining = (goal.targetRial - current).coerceAtLeast(0L)
    val done = current >= goal.targetRial
    return GoalProgress(
        goal = goal,
        currentRial = current,
        targetRial = goal.targetRial,
        remainingRial = remaining,
        share = if (goal.targetRial > 0) {
            (current.toDouble() / goal.targetRial).coerceIn(0.0, 1.0).toFloat()
        } else {
            0f
        },
        underWater = net < 0,
        done = done,
        daysLeft = daysLeft,
        // Ceiling division on the months, so the rate is one she can actually finish on: floor
        // would hand her a figure that lands short in the final month, which is the one month
        // where being short is the whole outcome.
        perMonthRial = daysLeft
            ?.takeIf { !done && it >= JALALI_MONTH_DAYS && remaining > 0L }
            ?.let { days ->
                val months = days / JALALI_MONTH_DAYS
                (remaining + months - 1) / months
            },
        expired = daysLeft != null && daysLeft <= 0 && !done,
        ownerName = ownerName,
        kept = keptByDay(goal.startsOn, today, rows.groupingBy { it.txn.day }.fold(0.0) { sum, row -> sum + (row.txn.signedRial ?: 0L) }),
    )
}

/** A running net from [start] to [last] out of each day's own, floored at zero on each day as the card's figure is. */
internal fun keptByDay(start: Long, last: Long, byDay: Map<Long, Double>): List<Double> {
    var net = 0.0
    return (start..last).map { day ->
        net += byDay[day] ?: 0.0
        net.coerceAtLeast(0.0)
    }
}

/** [goalProgress] for a goal in another unit: the same questions, asked in the unit. */
private fun goalProgressInUnit(
    goal: Goal,
    rows: List<LedgerEntry>,
    today: Long,
    daysLeft: Int?,
    ownerName: String,
    rateToday: Double?,
    dayRates: Map<Long, Double>,
): GoalProgress {
    val rateNow = rateToday?.takeIf { it > 0.0 && it.isFinite() }
    var net = 0.0
    var atToday = false
    var unpriced = false
    // Each day's net in the unit, for the chart.
    val byDay = HashMap<Long, Double>()
    for (row in rows) {
        val rial = row.txn.signedRial ?: continue
        if (rial == 0L) continue
        val rate = rateOn(dayRates, row.txn.day) ?: rateNow?.also { atToday = true }
        if (rate == null) {
            unpriced = true
            break
        }
        val units = rial / 10.0 / rate
        net += units
        byDay.merge(row.txn.day, units, Double::plus)
    }
    val current = if (unpriced) null else net.coerceAtLeast(0.0)
    val target = goal.unitAmount
    val remaining = current?.let { (target - it).coerceAtLeast(0.0) }
    val done = current != null && target > 0.0 && current >= target
    // Rounded up at the unit's own decimals, for the reason the Toman rate is: a figure she can
    // finish on. Five cents a month short is still short in the last one.
    val step = 10.0.pow(resolveType(goal.unitId, emptyMap<String, AssetType>()).dec)
    val perMonth = remaining
        ?.takeIf { daysLeft != null && !done && daysLeft >= JALALI_MONTH_DAYS && it > 0.0 }
        ?.let { ceil(it / (daysLeft!! / JALALI_MONTH_DAYS) * step - 1e-9) / step }
    // Its Toman today; zero units is zero Toman, which [rialAt] would call unpriced.
    fun toman(units: Double): Long? = if (units == 0.0) 0L else rialAt(units, rateNow)
    return GoalProgress(
        goal = goal,
        currentRial = current?.let(::toman),
        targetRial = toman(target),
        remainingRial = remaining?.let(::toman),
        share = if (current != null && target > 0.0) (current / target).coerceIn(0.0, 1.0).toFloat() else 0f,
        underWater = current != null && net < 0.0,
        done = done,
        daysLeft = daysLeft,
        perMonthRial = perMonth?.let(::toman),
        expired = daysLeft != null && daysLeft <= 0 && !done,
        ownerName = ownerName,
        units = GoalInUnit(current, remaining, perMonth, atToday),
        kept = if (unpriced) null else keptByDay(goal.startsOn, today, byDay),
    )
}

/**
 * Days in an average Jalali month, as an integer, for turning a deadline into a monthly rate.
 *
 * Thirty rather than 30.44: the rate is rounded up anyway, so the shorter month is the one that
 * cannot leave her short, and integer division is what keeps this out of Double arithmetic.
 */
private const val JALALI_MONTH_DAYS = 30

// ─────────────────────── the goal card's words ───────────────────────

/**
 * What a goal's bar measures, said in the sheet that makes one, because nobody guesses it: not
 * her balances against the target, but what she has kept since the goal began ([goalProgress]).
 */
const val GOAL_COUNTING_FA =
    "پیشرفتش از روز ساختن هدف حساب می‌شه: درآمد منهای خرج. پولی که از قبل داشتی حساب نمی‌شه."

/**
 * Under it, once she picks a unit: what counting in it means — each day at its own day's rate, so a
 * rise in the rate takes nothing back. See the file comment.
 */
fun goalUnitCountingFa(type: AssetType): String = "پس‌انداز هر روز با نرخ همون روز به ${type.fa} حساب می‌شه."

/** On the card, when some of the progress was counted at today's rate — see [GoalInUnit.atToday]. */
const val GOAL_AT_TODAY_FA = "نرخ بعضی روزها رو نداشتیم؛ پس‌انداز اون روزها با نرخ امروز حساب شده."

/** [units] of [goal]'s unit, and its Toman today beside it when there is a rate: «۲۰ دلار آمریکا، حدود ۲ میلیون تومان». */
private fun goalUnitsFa(goal: Goal, units: Double, rial: Long?): String =
    loanAmountFa(resolveType(goal.unitId, emptyMap<String, AssetType>()), units) +
        (rial?.let { "، حدود ${faCompact(tomanOf(it))} $moneyUnit" }.orEmpty())

/**
 * The card's figure: «۱٫۲ میلیون از ۵۰ میلیون», or in the goal's own unit «۱٬۲۰۰ از ۵٬۰۰۰ دلار
 * آمریکا». With no rate to count its progress at, the target alone — the line under it says why.
 */
fun goalFigureFa(progress: GoalProgress): String {
    val units = progress.units
        ?: return "${faCompact(tomanOf(progress.currentRial ?: 0L))} از ${faCompact(tomanOf(progress.targetRial ?: 0L))}"
    val type = resolveType(progress.goal.unitId, emptyMap<String, AssetType>())
    val target = loanAmountFa(type, progress.goal.unitAmount)
    return units.current?.let { "${faHeld(it, type.dec)} از $target" } ?: target
}

/**
 * The one line a goal card is allowed, and whether it is said out loud.
 *
 * Ordered by what is true rather than by what is encouraging. Reaching it is stated once, with the
 * figure that earned it, and nothing animates. Under water is a fact and not a verdict — «you
 * failed» appears nowhere in this app — and the monthly rate is the only line here that asks her
 * to do something, which is why it is the one that gets to be about the future.
 *
 * In another unit the amounts are said in it, with today's Toman beside them where there is a rate:
 * what is left is the part a rise in the rate makes dearer.
 */
fun goalNoteFa(progress: GoalProgress): Pair<String, Boolean>? {
    val units = progress.units
    fun said(inUnit: Double?, rial: Long?): String =
        if (units == null) "${faCompact(tomanOf(rial ?: 0L))} $moneyUnit"
        else goalUnitsFa(progress.goal, inUnit ?: 0.0, rial)
    return when {
        progress.done -> "به هدفت رسیدی." to true
        units != null && units.current == null ->
            "نرخ ${resolveType(progress.goal.unitId, emptyMap<String, AssetType>()).fa} رو نداریم، " +
                "برای همین معلوم نیست چقدر جمع شده." to false
        progress.expired ->
            // Not «نرسیدی». What happened is that the date passed with something still to save, and
            // the useful half of that sentence is the figure, not the verdict.
            "مهلتش تموم شد و ${said(units?.remaining, progress.remainingRial)} مونده بود." to false
        progress.underWater ->
            "از وقتی این هدف رو گذاشتی، هنوز چیزی پس‌انداز نشده." to false
        (if (units != null) units.perMonth else progress.perMonthRial) != null ->
            "برای رسیدن به هدف، ماهی ${said(units?.perMonth, progress.perMonthRial)} لازمه." to false
        progress.daysLeft != null && progress.daysLeft > 0 ->
            "${faNumber(progress.daysLeft.toDouble())} روز مونده و " +
                "${said(units?.remaining, progress.remainingRial)} باقیه." to false
        else -> null
    }
}

// ─────────────────────── «آیا ارزشش را داشت؟» ───────────────────────

object WorthIt {
    const val YES = "yes"
    const val NO = "no"
    const val NEEDED = "needed"
}

/**
 * The question that separates spending she values from spending she regrets.
 *
 * It is asked about **at most two** discretionary purchases a week, and only large ones. The
 * point is not data collection: an app that asks about every coffee is one she stops answering,
 * and the answer is only worth having if it is considered.
 *
 * Rent, bills, fees and cash withdrawals are never asked about — "was it worth it" is not a
 * question about the electricity bill, and asking it would read as the app being smug.
 *
 * Only her own spending is asked about. A household ledger holds her partner's rows too, and
 * this question is not one anybody can answer for somebody else: in a family of two both phones
 * were handed the same two purchases, and the one who did not make them was being asked to have
 * an opinion about a card that is not hers. `txn.ownerMemberId` is blank exactly when the row was
 * read on this phone — see [LedgerEntry.ownerMemberId], which is filled in with the local member
 * and therefore never blank.
 */
private val NEVER_ASKED = setOf(CAT_TRANSFER, CAT_FEES, CAT_INCOME, "cat_bills", CAT_CASH)

const val WORTH_IT_PER_WEEK = 2

fun worthItCandidates(
    entries: List<LedgerEntry>,
    answered: Set<String>,
    today: Long,
    threshold: Long,
): List<LedgerEntry> {
    val weekFrom = weekStart(today)
    return spendableRows(entries)
        .filter {
            it.txn.day >= weekFrom &&
                it.txn.direction == "out" &&
                (it.txn.amountRial ?: 0L) >= threshold &&
                it.categoryId !in NEVER_ASKED &&
                it.txn.ownerMemberId.isBlank() &&
                it.txn.ref !in answered &&
                !it.needsReview // settle what it *is* before asking how she felt about it
        }
        .sortedByDescending { it.txn.amountRial ?: 0L }
        .take(WORTH_IT_PER_WEEK)
}

/**
 * The threshold: the 90th percentile of what she spends, floored so that a quiet month does not
 * start asking about bus fares.
 *
 * `sorted()[n * 9 / 10]` rather than a window function, because API 24 ships SQLite 3.9 and this
 * runs in Kotlin anyway.
 */
fun largeSpendThreshold(entries: List<LedgerEntry>, floorRial: Long = 20_000_000L): Long {
    val amounts = spendableRows(entries)
        .filter { it.txn.direction == "out" }
        .mapNotNull { it.txn.amountRial }
        .sorted()
    if (amounts.size < 10) return floorRial
    return maxOf(amounts[amounts.size * 9 / 10], floorRial)
}

/** What she has said about her own spending, once there is enough of it to say anything. */
data class WorthItSummary(val worth: Long, val notWorth: Long, val needed: Long) {
    val total: Long get() = worth + notWorth + needed
    /**
     * The only actionable half. "Spend less" is advice nobody can act on; "this is what you
     * later wished you had not" is a number attached to decisions she actually made.
     */
    val regretted: Long get() = notWorth
}

fun worthItSummary(entries: List<LedgerEntry>, answers: Map<String, String>): WorthItSummary {
    var worth = 0L
    var notWorth = 0L
    var needed = 0L
    for (entry in spendable(entries)) {
        val amount = entry.txn.amountRial ?: continue
        when (answers[entry.txn.ref]) {
            WorthIt.YES -> worth += amount
            WorthIt.NO -> notWorth += amount
            WorthIt.NEEDED -> needed += amount
        }
    }
    return WorthItSummary(worth, notWorth, needed)
}
