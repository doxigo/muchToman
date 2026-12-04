package com.doxigo.muchtoman

import kotlinx.serialization.Serializable

/**
 * «می‌خوام بخرم»: something she means to buy — an asset and how much of it, priced every day like
 * what she holds. pwa/src/wishlist.ts is the same file.
 *
 * Its own type in its own list ([Store.wanted]), never a flag on [Holding]: every total, history
 * snapshot, family share, widget, CSV and report takes a `List<Holding>`, so none of them can be
 * handed a wanted thing by accident. The only way into her money is [moveWanted].
 */
@Serializable
data class Wanted(
    val typeId: String,
    /** In the asset's own unit; for something valued in Toman (a car, a house), its price in Toman. */
    val amount: Double,
    /** Her own name for it; blank is the asset's own. */
    val label: String = "",
    val id: String,
    /** A car picked from the market's list, as on [Holding.car]: [amount] is then its market price. */
    val car: CarLink? = null,
) {
    fun nameOr(default: String): String = label.ifBlank { default }
}

/**
 * The list's sum at today's [rates], by [computeTotals]' own rules: an item with no rate is left
 * out and named in [Totals.missing], never summed as zero.
 */
fun wantedTotals(items: List<Wanted>, rates: Map<String, Double>): Totals =
    computeTotals(items.map { Holding(it.typeId, it.amount) }, rates)

/**
 * «خریدمش»: [item] leaves the list and joins her holdings as a row of its own under [newId], with
 * what she says it cost — purchase price's fields ([Holding.paidRial]). A quantity's figure covers
 * the amount bought ([Holding.paidFor]); one valued in Toman has no amount to cover. A row of its
 * own even beside the same asset: its price is this purchase's, and folding it into an older row
 * would re-average a cost she gave for something else.
 */
fun moveWanted(
    holdings: List<Holding>,
    wanted: List<Wanted>,
    item: Wanted,
    paidRial: Long?,
    boughtOn: Long?,
    valuedInToman: Boolean,
    newId: String,
): Pair<List<Holding>, List<Wanted>> {
    val bought = Holding(
        typeId = item.typeId,
        amount = item.amount,
        label = item.label,
        id = newId,
        paidRial = paidRial,
        boughtOn = boughtOn,
        paidFor = paidForOnSave(paidRial, edited = true, item.amount, null, valuedInToman),
        // The car she picked comes along, so the one she bought keeps its market price.
        car = item.car,
    )
    return holdings + bought to wanted.filterNot { it.id == item.id }
}

/**
 * Every id whose rate is recorded each day ([recordRates]): what she holds, what she wants, and the
 * units خانه's «به دلار» card can read the total in, so their 30-day comparison has a day to start
 * from whether or not she owns any.
 *
 * And the units a savings goal can be counted in, day by day ([goalProgress]): the chips' always
 * ([INSTALLMENT_UNIT_CHIPS]), so a goal set in euros finds the days before it was set on file, and
 * [goals]' own units — one found under «واحد دیگه» — on the days the app records with them to hand.
 *
 * ponytail: the 3am worker passes no goals, as it has none in hand; a searched unit's days it alone
 * recorded are missed, and the goal reads today's rate for those — said on its card.
 */
fun recordedRateIds(list: List<Holding>, wanted: List<Wanted>, goals: Collection<String> = emptyList()): Set<String> =
    list.mapTo(HashSet()) { it.typeId } + wanted.map { it.typeId } + LensUnit.entries.map { it.id } +
        INSTALLMENT_UNIT_CHIPS + goals

/** The units her savings goals are stated in — what [recordedRateIds] keeps a day's rate of. */
fun goalUnitIds(ledger: LedgerView): Set<String> =
    ledger.goals.mapNotNullTo(HashSet()) { it.goal.unitId.takeIf { id -> id.isNotBlank() } }

// ─────────────────────────── the words ───────────────────────────

const val WISHLIST_FA = "می‌خوام بخرم"

/** The section's own missing line: the items its sum left out, by name. */
fun wantedMissingFa(names: String): String = "نرخ $names پیدا نشد و توی جمع این فهرست نیومده."

/** «خریدمش»'s consequence, said before it happens, then after. */
fun wantedMovesFa(name: String): String = "$name میره توی دارایی‌هات."
fun wantedMovedFa(name: String): String = "$name رفت توی دارایی‌هات"
