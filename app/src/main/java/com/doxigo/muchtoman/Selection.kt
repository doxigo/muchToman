package com.doxigo.muchtoman

/**
 * دفتر's selection (pwa/src/selection.ts, line for line): which rows she has picked by holding one,
 * what the bar says about them, and the words its two acts ask in.
 *
 * A pick is a transaction's ref, never a row on screen: the parts of a split row are one pick, and
 * a pick outlives whatever search or filter hides its row — which is why the bar counts the picks
 * and says in words when some of them are not in the list she is looking at.
 */

/** One row in or out. Taking the last one out leaves nothing picked, which is what ends the mode. */
fun togglePick(picked: Set<String>, ref: String): Set<String> =
    if (ref in picked) picked - ref else picked + ref

/** A day's heading: every row under it in — or, when they all already are, every one of them out. */
fun toggleDay(picked: Set<String>, refs: List<String>): Set<String> =
    if (picked.containsAll(refs)) picked - refs.toSet() else picked + refs

enum class DayPick { NONE, SOME, ALL }

fun dayPick(picked: Set<String>, refs: List<String>): DayPick {
    val n = refs.count { it in picked }
    return when (n) {
        0 -> DayPick.NONE
        refs.size -> DayPick.ALL
        else -> DayPick.SOME
    }
}

/**
 * The picked rows the ledger still holds, each whole — a split row once, not as its parts — in the
 * ledger's own order. Read off every row, not the ones on screen: a filter must not unpick anything.
 */
fun chosenRows(entries: List<LedgerEntry>, picked: Set<String>): List<LedgerEntry> =
    entries.filter { it.txn.ref in picked }

/** What the bar and its two acts need to know about the picks. */
data class PickSummary(
    val count: Int,
    /** The day heading's own sum over the picks: transfers left out, null when nothing moved money. */
    val netRial: Long?,
    /** Picked, and not in the list as it is narrowed now. */
    val hidden: Int,
    /** Hers to delete — the same rows the transaction page offers its bin on. */
    val mine: List<LedgerEntry>,
    /** Another member's: theirs to delete, so a delete leaves them. */
    val kept: Int,
    /** Of [mine], those a plan or a loan counts as a payment. */
    val linked: Int,
    val split: Int,
    val transfers: Int,
    /** The way they all went, or null when they differ or one does not say. */
    val direction: String?,
    /** The category they all share, or null. */
    val categoryId: String?,
)

fun pickSummary(chosen: List<LedgerEntry>, shown: Set<String>, linked: (String) -> Boolean): PickSummary {
    val moved = chosen.filterNot { it.transfer }.mapNotNull { it.txn.signedRial }.filter { it != 0L }
    val mine = chosen.filter(::editable)
    fun <T> same(of: (LedgerEntry) -> T): T? =
        chosen.firstOrNull()?.let(of)?.takeIf { first -> chosen.all { of(it) == first } }
    return PickSummary(
        count = chosen.size,
        netRial = if (moved.isEmpty()) null else moved.sum(),
        hidden = chosen.count { it.txn.ref !in shown },
        mine = mine,
        kept = chosen.size - mine.size,
        linked = mine.count { linked(it.txn.ref) },
        split = chosen.count { it.split.isNotEmpty() },
        transfers = chosen.count { it.transfer },
        direction = same { it.txn.direction },
        categoryId = if (chosen.any { it.split.isNotEmpty() || it.transfer }) null else same { it.categoryId },
    )
}

// ---- words ------------------------------------------------------------------------------------

fun pickCountFa(n: Int): String = "${faNumber(n.toDouble())} تراکنش"

/**
 * What a narrowed دفتر adds up to, over the list: «۱۲ تراکنش از ۳ مهر: خرج ۲٫۳ میلیون تومان». The two
 * ways apart and never netted, because a refund beside eleven rides is not a cheaper ride; and from
 * when, since a sum with no beginning answers nothing. Transfers are left out, as every total leaves
 * them ([spendable]), and it says so when there were some. Null under two rows: one row is its own sum.
 *
 * [rows] are the list as it stands, so a split row counts only the parts the narrowing kept.
 */
fun foundTotalFa(rows: List<LedgerEntry>, today: Long): String? {
    val moved = rows.filter { !it.transfer && (it.txn.signedRial ?: 0L) != 0L }
    if (moved.size < 2) return null
    val (gained, spent) = moved.map { it.txn.signedRial ?: 0L }.partition { it > 0L }
    val sides = listOf("خرج" to -spent.sum(), "درآمد" to gained.sum()).filter { it.second > 0L }
        .map { (word, rial) -> "$word ${faCompact(tomanOf(rial))} $moneyUnit" }
    return "${pickCountFa(moved.distinctBy { it.txn.ref }.size)} از ${faDayMonth(moved.minOf { it.txn.day }, today)}: " +
        sides.joinToString("، ") + if (rows.any { it.transfer }) "؛ انتقال‌ها حساب نشده" else ""
}

/** The count as a screen reader hears it each time it changes. */
fun pickSaidFa(n: Int): String = "${pickCountFa(n)} انتخاب شده"

/** Picks the narrowing hides, named under the count: the bar acts on all of them, seen or not. */
fun pickHiddenFa(hidden: Int, count: Int): String =
    if (hidden == count) "با فیلتر الان هیچ‌کدومش دیده نمی‌شه."
    else "${faNumber(hidden.toDouble())} تاش با فیلتر الان دیده نمی‌شه."

/** Where the bin would be when none of the picks is hers. */
const val PICK_NOT_MINE_FA = "این‌ها مال بقیه‌ست؛ پاک کردنش با خودشونه."

fun bulkDeleteFa(n: Int): String = "حذف ${pickCountFa(n)}"

/**
 * The armed bin's question: how many go, how many stay because they are someone else's, and what
 * else stops counting them — said before the tap that deletes, not after.
 */
fun bulkDeleteAskFa(mine: Int, kept: Int, linked: Int): String {
    val said = mutableListOf(
        if (kept > 0) "${faNumber(mine.toDouble())} تا از ${pickCountFa(mine + kept)} پاک می‌شه"
        else "${pickCountFa(mine)} پاک می‌شه",
    )
    if (kept > 0) said += "${faNumber(kept.toDouble())} تا مال بقیه‌ست و می‌مونه"
    if (linked > 0) said += "${faNumber(linked.toDouble())} تاش به قسط یا قرض وصله و اون‌جا هم دیگه حساب نمی‌شه"
    return "${said.joinToString("؛ ")}. برای حذف دوباره بزن"
}

/** The notice the undo rides on. */
fun bulkDeletedFa(deleted: Int, kept: Int): String =
    "${pickCountFa(deleted)} پاک شد" + if (kept > 0) "؛ ${faNumber(kept.toDouble())} تا مال بقیه بود و موند" else ""

fun bulkCategoryTitleFa(n: Int): String =
    if (n == 1) "این تراکنش رو چی حساب کنم؟" else "این ${pickCountFa(n)} رو چی حساب کنم؟"

fun bulkCategoryCommitFa(n: Int): String = "ثبت برای ${pickCountFa(n)}"

/** What one category over all of them does that is not to be guessed — the transaction page's own two cautions, counted. */
fun bulkCategoryNotesFa(split: Int, transfers: Int): List<String> = buildList {
    if (split > 0) add("${faNumber(split.toDouble())} تاش تقسیم شده؛ کلش همین دسته حساب می‌شه.")
    if (transfers > 0) add("${faNumber(transfers.toDouble())} تاش انتقال بین حساب‌هاست؛ با دستهٔ تازه دیگه انتقال حساب نمی‌شه.")
}

/** Why the sheet has no «برای موارد مشابه»: a rule per picked row would be a net nobody read. */
const val BULK_NO_RULE_FA = "فقط همین‌ها عوض می‌شن؛ برای مشابه‌ها از صفحهٔ خود تراکنش برو."

fun bulkCategorisedFa(n: Int, categoryFa: String): String = "${pickCountFa(n)} رفت توی «$categoryFa»"
