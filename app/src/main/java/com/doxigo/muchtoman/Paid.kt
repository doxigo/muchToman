package com.doxigo.muchtoman

import java.math.BigDecimal
import java.math.RoundingMode
import kotlin.math.abs

/**
 * What she paid for a holding against what it is worth today: in Toman, and in dollars at each
 * day's own rate, so inflation does not pass for growth. pwa/src/paid.ts is the same file.
 *
 * Hers alone. [Holding.paidRial] is read here and by the holding's sheet (`PaidUi.kt`) and nowhere
 * else: the total, the history, the widget, the reports and the family share ([assetShareItems],
 * name and Toman) price `amount × rate` and never look at it.
 */
data class PaidGain(val toman: Double, val percent: Double, val usd: Double?, val usdPercent: Double?)

/**
 * What the amount on hand cost, in Toman, or null with no figure. [Holding.paidFor] is how much the
 * figure bought; an amount that moved since (a wallet read more, two coins went to a loan) has the
 * difference costed at the same average price.
 *
 * ponytail: average cost. A top-up bought at another price skews the basis until she retypes the
 * total — keeping each purchase as its own lot is the upgrade if that ever matters.
 */
fun Holding.paidBasisToman(): Double? {
    val paid = paidRial?.takeIf { it > 0 } ?: return null
    val covered = paidFor?.takeIf { it > 0.0 && it.isFinite() } ?: return tomanOf(paid)
    return tomanOf(paid) * amount / covered
}

/**
 * The gain since she bought, or null when there is nothing honest to say: no figure, nothing held,
 * or no price today ([rate]). The dollar half is null when the dollar of [Holding.boughtOn] is not on
 * file ([Store.rateHistory], which `/usd-history` backfills) or today's is unknown — never a
 * neighbouring day's, for the reason [usdHistory] gives.
 */
fun Holding.paidGain(rate: Double?, rateHistory: Map<Long, Double>, usdNow: Double?): PaidGain? {
    if (!amount.isFinite() || amount <= 0.0) return null
    val r = rate?.takeIf { it > 0.0 && it.isFinite() } ?: return null
    val basis = paidBasisToman()?.takeIf { it > 0.0 && it.isFinite() } ?: return null
    val value = amount * r
    val then = boughtOn?.let { rateHistory[it] }?.takeIf { it > 0.0 && it.isFinite() }
    val now = usdNow?.takeIf { it > 0.0 && it.isFinite() }
    val paidUsd = then?.let { basis / it }
    val usd = if (paidUsd != null && now != null) value / now - paidUsd else null
    return PaidGain(value - basis, (value - basis) / basis * 100, usd, usd?.let { it / paidUsd!! * 100 })
}

/**
 * [Holding.paidFor] as the sheet writes it. A figure she typed, or confirmed with «برای همه‌ش همین‌قدر
 * دادم», covers the amount on screen (null while a wallet is still unread: it covers what is read).
 * One she left alone keeps covering what it covered. A holding valued in Toman has no amount to
 * cover — changing it is a revaluation, not buying more.
 */
fun paidForOnSave(paidRial: Long?, edited: Boolean, onScreen: Double?, holding: Holding?, valuedInToman: Boolean): Double? =
    when {
        paidRial == null || valuedInToman -> null
        edited -> onScreen
        else -> holding?.paidFor ?: holding?.amount
    }

// ─────────────────────────── the words ───────────────────────────

/** «۱۸٫۳»: a percent to one place, truncated like every figure, sign dropped — the word carries it. */
private fun faPercentDown(percent: Double): String = faDecimal(
    BigDecimal(abs(percent)).setScale(9, RoundingMode.HALF_UP).setScale(1, RoundingMode.DOWN).toDouble(),
    1,
)

private fun gainWord(delta: Double): String = if (delta > 0) "سود" else "ضرر"

/** «۱۲٫۵۰ میلیون تومان سود، ۱۸٫۳٪». The word says which way; colour only confirms. */
fun paidGainFa(toman: Double, percent: Double): String =
    if (abs(toman) < 1) "سر به سر"
    else "${faCompact(abs(toman), 2, pad = true)} $moneyUnit ${gainWord(toman)}، ${faChange(percent, faPercentDown(percent))}"

/** «به دلار: $۳۰۰ ضرر، ۵٫۱٪» — the same money read in that day's dollars and today's. */
fun paidUsdFa(usd: Double, percent: Double): String =
    "به دلار: " + if (abs(usd) < 1) "سر به سر" else "${faUsd(abs(usd))} ${gainWord(usd)}، ${faChange(percent, faPercentDown(percent))}"

/** The reading's first line: since when. */
fun paidSinceFa(boughtOn: Long?): String =
    if (boughtOn == null) "نسبت به چیزی که دادی" else "از ${faDate(boughtOn)} تا امروز"

/** Under the two fields: what leaving each of them empty means. */
fun paidHintFa(): String =
    "خالی بمونه، سود و زیانش حساب نمی‌شه. بدون تاریخ هم فقط به ${if (showRial) "ریال" else "تومن"} حساب می‌شه."

/** The amount moved under a figure she did not retype: what it now counts as, and why. */
fun paidCoversFa(paidFor: Double, amount: Double, dec: Int, unitFa: String, basisToman: Double): String =
    "این مبلغ برای ${faHeld(paidFor, dec)} ${bidi(unitFa)} بود؛ برای ${faHeld(amount, dec)} به همین نسبت می‌شه " +
        "${faCompact(basisToman, 2, pad = true)} $moneyUnit."

const val PAID_NO_RATE_FA = "قیمت امروزش رو نداریم؛ سود و زیانش حساب نشد."
const val PAID_NO_USD_FA = "نرخ دلار اون روز رو نداریم؛ به دلار حساب نشد."

/** Why the figure in «چند خریدی؟» will not do, or null — blank is an answer: none. */
fun paidProblemFa(text: String): String? = when {
    text.isBlank() -> null
    parseAmount(text) == null -> "این عدد قابل خوندن نیست. فقط عدد وارد کن."
    tomanFieldToRial(text) == null -> "این مبلغ درست نیست؛ درستش کن یا خالیش بذار."
    else -> null
}

/** Why the purchase day will not do, or null — blank is an answer too. Typed as a cheque's date is. */
fun boughtOnProblemFa(digits: String, today: Long): String? {
    if (digits.isEmpty()) return null
    val day = parseChequeDate(digits) ?: return "تاریخ رو هشت‌رقمی بنویس، مثل ۱۴۰۳/۰۵/۲۰."
    return if (day > today) "این روز هنوز نرسیده." else null
}
