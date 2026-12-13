package com.doxigo.muchtoman

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.math.BigDecimal
import java.math.RoundingMode
import java.text.NumberFormat
import java.util.Locale
import kotlin.math.abs
import kotlin.math.round
import kotlin.math.roundToLong

private val FA: Locale = Locale.forLanguageTag("fa-IR")
private val FA_INTEGER = object : ThreadLocal<NumberFormat>() {
    override fun initialValue(): NumberFormat = NumberFormat.getIntegerInstance(FA)
}

/**
 * How far past the shown precision a figure is settled before it is cut. Nine decimals is far
 * below anything that is money — a milliard of Toman is off by half a Toman at worst — and far
 * above the binary noise a double carries, so HALF_UP here only ever erases representation
 * error, never a Rial she is owed. The same move [faHeld] makes with the asset's own precision.
 */
private const val SETTLE_SCALE = 9

/** Grouped Persian digits: 118500 -> "۱۱۸٬۵۰۰" */
fun faNumber(value: Double): String {
    // NaN and infinity cannot enter BigDecimal; they keep the old saturating path.
    if (!value.isFinite()) return FA_INTEGER.get()!!.format(value.roundToLong())
    // Truncated, never rounded — the policy every displayed figure follows: «۹۹۹٫۹» is «۹۹۹»,
    // not «۱٬۰۰۰», because the number shown must never be larger than the real one. Settled in
    // decimal first, as [faCompact] and [faHeld] are, so a binary hair under a whole figure she
    // really has does not eat a Toman. BigInteger, not toLong(): a figure past Long would wrap.
    return FA_INTEGER.get()!!.format(
        BigDecimal(value)
            .setScale(SETTLE_SCALE, RoundingMode.HALF_UP)
            .setScale(0, RoundingMode.DOWN)
            .toBigInteger(),
    )
}

/**
 * Persian digits with decimals kept: 0.0345 -> "۰٫۰۳۴۵". With [pad] the decimals are held at
 * exactly [decimals] places, zeros and all, so a column of figures keeps one shape.
 */
fun faDecimal(value: Double, decimals: Int, pad: Boolean = false): String {
    val f = NumberFormat.getNumberInstance(FA)
    f.maximumFractionDigits = decimals
    f.minimumFractionDigits = if (pad) decimals else 0
    return f.format(value)
}

fun tomanOf(rial: Long): Double = rial / 10.0

/**
 * Whether figures are shown, and typed, in Rial rather than Toman — her choice in تنظیمات
 * ([Store.showRial] writes it). Display only, like Toman itself: storage is Rial and the sums are
 * Toman whatever this says, so flipping it rewrites no figure. Snapshot state, so every screen
 * that read a figure redraws the moment she flips it; set from prefs whenever a [Store] is made,
 * which the widget and the workers do before they write a word.
 */
var showRial by mutableStateOf(false)
var fullAmounts by mutableStateOf(false)

/** «تومان» or «ریال»: the word after a figure. */
val moneyUnit: String get() = if (showRial) "ریال" else "تومان"

/** A Toman figure in the unit she reads in. */
fun shownOf(toman: Double): Double = if (showRial) toman * 10 else toman

/** A figure she typed, in her unit, back in Toman — [shownOf] undone. */
fun tomanOfShown(typed: Double): Double = if (showRial) typed / 10 else typed

/** A Toman figure in the chosen unit and display format. */
fun faCompact(toman: Double, dec: Int = 1, pad: Boolean = false): String =
    amountDigits(shownOf(toman), fullAmounts, dec, pad)

private fun amountDigits(value: Double, full: Boolean, dec: Int = 1, pad: Boolean = false): String =
    if (full) faNumber(value) else faMagnitude(value, dec, pad)

fun amountFormatFa(full: Boolean): String = if (full) "عدد کامل" else "خلاصه"

fun amountExampleFa(full: Boolean): String = "${amountDigits(shownOf(145_800.0), full)} $moneyUnit"

/** [faCompact] for a figure that is not Toman — a dollar, which [showRial] must never multiply. */
private fun faMagnitude(value: Double, dec: Int = 1, pad: Boolean = false): String {
    val (unit, div) = magnitudeOf(abs(value)) ?: return faNumber(value)
    // Truncated, never rounded. Rounding is what made 10.8 million read as "۱۱ میلیون", and
    // rounding to one decimal still turns 2.95 into "۳". For money there is only one safe
    // direction: never show more than she has. The exact figure sits alongside.
    //
    // Two forms, and the difference is deliberate. Prose (dec = 1, unpadded) drops a trailing
    // zero, because "۱۱ میلیون" is how the amount is actually said mid-sentence. The figures
    // on the list and the hero use dec = 2 padded: a holding is usually a whole number times a
    // round rate, so without padding they collapse to "۸۵۰٫۸" and the precision looks like it
    // comes and goes — except a figure that lands exactly on the unit, which drops its
    // decimals entirely: "۱۸۰٫۰۰ میلیون" is zeros carrying nothing, and reads worse than
    // "۱۸۰ میلیون".
    //
    // Never three decimals. In Modam «٫» and «٬» are near the same mark, so three digits after
    // it read as a thousands group: «۹٫۵۰۰ میلیون» is 9,500 million to the eye, a misreading
    // by a thousand. Two digits can never be a group.
    //
    // The cut is made in decimal, not on the raw double — the same BigDecimal move [faHeld]
    // makes. 1,150,000 over a million is 1.14999999… as a binary double, and truncating that
    // directly renders «۱٫۱۴ میلیون»: ten thousand Toman she really has, eaten by
    // representation error. Settling at SETTLE_SCALE first erases the noise; DOWN then
    // enforces the one safe direction.
    val t = cutDown(value / div, dec)
    return "${faDecimal(t, dec, pad && t % 1.0 != 0.0)} $unit"
}

/** The word a figure of size [n] is said in, and what it divides by; null under a thousand. */
private fun magnitudeOf(n: Double): Pair<String, Double>? = when {
    n >= 1_000_000_000_000.0 -> "همت" to 1_000_000_000_000.0   // هزار میلیارد
    n >= 1_000_000_000.0 -> "میلیارد" to 1_000_000_000.0
    n >= 1_000_000.0 -> "میلیون" to 1_000_000.0
    n >= 1_000.0 -> "هزار" to 1_000.0
    else -> null
}

/** Settled at [SETTLE_SCALE], then truncated to [dec] places — see [faMagnitude] for why both. */
private fun cutDown(q: Double, dec: Int): Double =
    if (!q.isFinite()) q // NaN/∞ cannot enter BigDecimal; formatted as before
    else BigDecimal(q)
        .setScale(SETTLE_SCALE, RoundingMode.HALF_UP)
        .setScale(dec, RoundingMode.DOWN)
        .toDouble()

/**
 * A row of signed figures on one magnitude, the word said once for all of them: the مانده or
 * کسری over each column of ماه به ماه. The magnitude is the largest figure's, so «−۴۲٫۵» and
 * «+۰٫۳» read at one scale and stay short enough for a column a sixth of a phone wide. Cut toward
 * zero like every figure; one that comes to nothing at this scale is a bare «۰», because «+۰»
 * claims a direction nothing on screen can show. Under a thousand the digits are whole.
 *
 * [values] are already in the unit she reads in ([shownOf], or dollars); a null stays null.
 * Returns the figures, and the magnitude word — null under a thousand.
 */
fun faScaledSigned(values: List<Double?>, dec: Int = 1): Pair<List<String?>, String?> {
    val scale = magnitudeOf(values.maxOfOrNull { abs(it ?: 0.0) } ?: 0.0)
    val div = scale?.second ?: 1.0
    val places = if (scale == null) 0 else dec
    return values.map { v ->
        v?.let {
            val cut = cutDown(abs(it) / div, places)
            if (cut == 0.0) faNumber(0.0) else ltrFigure((if (it > 0) "+" else "−") + faDecimal(cut, places))
        }
    } to scale?.first
}

private val ONES = arrayOf("", "یک", "دو", "سه", "چهار", "پنج", "شش", "هفت", "هشت", "نه")
private val TEENS = arrayOf(
    "ده", "یازده", "دوازده", "سیزده", "چهارده",
    "پانزده", "شانزده", "هفده", "هجده", "نوزده",
)
private val TENS = arrayOf("", "", "بیست", "سی", "چهل", "پنجاه", "شصت", "هفتاد", "هشتاد", "نود")
private val HUNDREDS =
    arrayOf("", "صد", "دویست", "سیصد", "چهارصد", "پانصد", "ششصد", "هفتصد", "هشتصد", "نهصد")
private val SCALES = arrayOf("", "هزار", "میلیون", "میلیارد", "هزار میلیارد")

/** 1..999 in words. */
private fun tripleToWords(n: Int): String {
    val parts = mutableListOf<String>()
    val h = n / 100
    val r = n % 100
    if (h > 0) parts += HUNDREDS[h]
    when {
        r in 10..19 -> parts += TEENS[r - 10]
        else -> {
            if (r / 10 > 0) parts += TENS[r / 10]
            if (r % 10 > 0) parts += ONES[r % 10]
        }
    }
    return parts.joinToString(" و ")
}

/**
 * The amount spelled out: 10_800_000 -> "ده میلیون و هشتصد هزار". Digits are quick to scan
 * but easy to misread by a factor of ten; the words are the check on that, which is the whole
 * reason they are here. Exact, never rounded.
 */
fun faWords(value: Long): String {
    if (value == 0L) return "صفر"
    if (value < 0) return "منفی ${faWords(-value)}"

    val groups = mutableListOf<Int>()      // least significant first
    var v = value
    while (v > 0) {
        groups += (v % 1000).toInt()
        v /= 1000
    }
    if (groups.size > SCALES.size) return "" // beyond هزار میلیارد; caller shows digits only

    val parts = mutableListOf<String>()
    for (i in groups.indices.reversed()) {
        val g = groups[i]
        if (g == 0) continue
        // "هزار" alone reads naturally; "یک هزار" does not. Every larger scale keeps its یک.
        val words = if (g == 1 && i == 1) "" else tripleToWords(g)
        parts += listOf(words, SCALES[i]).filter { it.isNotBlank() }.joinToString(" ")
    }
    return parts.joinToString(" و ")
}

/**
 * Which one of a run, in words: 1 → «اول», 3 → «سوم», 4 → «چهارم», 30 → «سی‌ام», 23 → «بیست و سوم».
 * «قسط چهارم» is how a payment is named out loud; «قسط ۴» is how a form names it.
 */
fun faOrdinal(n: Int): String {
    if (n == 1) return "اول"
    val words = faWords(n.toLong())
    return when {
        words.endsWith("سه") -> words.dropLast(2) + "سوم"
        words.endsWith("ی") -> "$words‌ام"
        else -> "${words}م"
    }
}

/** Words for a Toman figure, in her unit ([shownOf]), or null when spelling it out would not help. */
fun faWordsToman(toman: Double): String? {
    val value = shownOf(toman)
    if (value <= 0 || value >= 1e15) return null
    // Settled, then cut — the words sit under digits that truncate, and rounding here spelled
    // 999,999.6 as «یک میلیون» above «۹۹۹٬۹۹۹».
    val words = faWords(
        BigDecimal(value).setScale(SETTLE_SCALE, RoundingMode.HALF_UP).setScale(0, RoundingMode.DOWN).toLong(),
    )
    return if (words.isBlank()) null else "$words $moneyUnit"
}

/**
 * Reads a number the way a Persian keyboard actually produces it: Persian (۰-۹) or
 * Arabic-Indic (٠-٩) digits, Persian decimal separator, thousands separators ignored.
 * Returns null on anything it doesn't understand rather than guessing — this is the
 * money path, a silent misparse would show her the wrong total.
 */
fun parseAmount(input: String): Double? {
    val sb = StringBuilder()
    for (c in input) {
        when {
            c in '۰'..'۹' -> sb.append('0' + (c - '۰'))
            c in '٠'..'٩' -> sb.append('0' + (c - '٠'))
            c.isDigit() -> sb.append(c)
            c == '.' || c == '٫' -> sb.append('.')
            // thousands separators and stray spaces are simply ignored
            c == ',' || c == '،' || c == '٬' || c == ' ' || c == '‏' -> Unit
            else -> return null
        }
    }
    val s = sb.toString()
    if (s.isEmpty() || s == ".") return null
    return s.toDoubleOrNull()?.takeIf { it >= 0 && it.isFinite() }
}

/**
 * How much of a thing she holds, sized for a list row. Every coin carries six decimals so the
 * edit field can round-trip a dust balance, but six decimals of ten thousand Tether is
 * precision nobody scans — and on a row it is what pushed the rate, the figure she opened the
 * app to check, off the end of the line. Below one unit every decimal still counts, so a
 * fraction of a Bitcoin keeps all of them; the exact figure is one tap away either way.
 *
 * Truncated, never rounded, for the same reason [faCompact] is: never show more than she has.
 */
fun faHeld(amount: Double, dec: Int): String {
    val d = when {
        amount >= 1_000 -> 2
        amount >= 1 -> 4
        else -> dec
    }.coerceAtMost(dec)
    if (!amount.isFinite()) return faDecimal(amount, d) // NaN/∞ cannot enter BigDecimal
    // Settled before anything is cut. 10709.13 is not exactly representable as a double —
    // truncating the stored value directly takes off a cent that she really has, which is the
    // one direction this function must never round. Settled at SETTLE_SCALE, not at the
    // asset's own precision: a stored 0.1234567 ETH settled at six places read «۰٫۱۲۳۴۵۷».
    return faDecimal(
        BigDecimal(amount).setScale(SETTLE_SCALE, RoundingMode.HALF_UP).setScale(d, RoundingMode.DOWN).toDouble(),
        d,
    )
}

/** Even in compact mode, keep prices below one million in full. */
fun faRate(rate: Double): String =
    if (rate >= 1_000_000 && !fullAmounts) faMagnitude(rate) else faNumber(rate)

/**
 * «$۸۳۲»: the "$" on the left of its digits, the way a dollar figure is written even inside a
 * Persian line. Same arrangement as [faSignedParts] — the "$" and digits are one left-to-right
 * island and a magnitude word stays outside it, so «$۱٫۲ میلیون» still reads in order.
 */
fun faUsd(usd: Double): String {
    val parts = faRate(usd).split(' ', limit = 2)
    return ltrFigure("\$" + parts[0]) + (parts.getOrNull(1)?.let { " $it" } ?: "")
}

/**
 * The same money in dollars, or nothing at all.
 *
 * Absent — not zero, not a dash — whenever it cannot be stated honestly: no rate fetched yet,
 * a rate of zero, or nothing to convert. A converted figure is only ever as honest as the rate
 * under it, so the guard lives here once and every card that prints dollars comes through it.
 */
fun usdOf(toman: Double, rate: Double?): Double? =
    rate?.takeIf { it > 0.0 && it.isFinite() && toman > 0.0 }?.let { toman / it }

/**
 * Wraps a run in Unicode isolates. A latin ticker dropped into Persian text drags the
 * numbers around it out of order — "۴۰ SOL • نرخ ۱۴ میلیون" renders as "SOL ۴۰ • نرخ..."
 * without this. FSI/PDI tells the bidi algorithm to treat the run as one opaque unit.
 */
// Lint flags the isolate characters as spoofing, which is what the check is for: bidi controls
// smuggled into a string change what a reader sees without changing what the code does. Here
// they are the payload rather than a hidden passenger — one FSI, one PDI, balanced, wrapping
// exactly the run named in the argument. Suppressed at the single line that is allowed to
// contain them, so the check keeps working everywhere else.
@Suppress("BidiSpoofing")
fun bidi(s: String): String = "⁨$s⁩"

/**
 * The same isolate, but forced left-to-right, for the digits of a signed amount.
 *
 * [bidi] resolves direction from the first strong character, so an isolate wrapped around
 * "+۱۶۵٫۱ میلیون" takes its direction from the «م» of the magnitude, turns the whole run
 * right-to-left, and throws the sign to the far side of the figure.
 */
// Same reasoning as above: LRI and PDI, balanced, wrapping exactly the argument.
@Suppress("BidiSpoofing")
fun ltrFigure(s: String): String = "⁦$s⁩"

/**
 * A share of a whole, as a percent: «۰٪» only for nothing at all, «<۱٪» for a real sliver a whole
 * percent would print as nothing, «>۹۹٪» for all-but-all, where «۱۰۰٪» would sit beside shares that
 * are not nothing — otherwise the whole percent, rounded. [whole] is that whole percent where the
 * caller already has it: a split that must add up to ۱۰۰ ([wholePercents]), a budget's truncated
 * [BudgetProgress.percent]. Past a whole — a budget over its cap — it is just the percent.
 *
 * The «<» and «>» are one left-to-right island with their digits, like a sign ([ltrFigure]): bare in a
 * right-to-left line, the bidi algorithm mirrors the mark and sets it after the figure. [spokenFa]
 * says them in words.
 */
fun faShare(share: Double, whole: Int? = null): String = when {
    share > 0.0 && share < 0.01 -> ltrFigure("<۱٪")
    share > 0.99 && share < 1.0 -> ltrFigure(">۹۹٪")
    else -> "${faNumber(whole?.toDouble() ?: round(share * 100))}٪"
}

/**
 * A change's percent, sign dropped — the word or the caret beside it says which way — as [digits]
 * puts it, one place by default. Where that place prints «۰» for a move that is not nothing it says
 * «<۰٫۱٪», [faShare]'s rule at the precision shown: a caret over a bare «۰٪» contradicts itself.
 */
fun faChange(percent: Double, digits: String = faDecimal(abs(percent), 1)): String =
    if (digits == "۰" && percent != 0.0) ltrFigure("<۰٫۱٪") else "$digits٪"

// The isolates [ltrFigure] sets the mark in, as escapes: the characters themselves here would need
// a second BidiSpoofing suppression, and the check should keep watching everything but [bidi]/[ltrFigure].
private val EDGE_FIGURE = Regex("\u2066([<>])([^\u2069]*)٪\u2069")

/**
 * [text] as a screen reader should say it: the «<۱٪» of [faShare] and [faChange] in words — «کمتر از
 * ۱ درصد» — and every «٪» as «درصد». Aloud, «<» is a symbol's name at best, and not a Persian one.
 */
fun spokenFa(text: String): String =
    EDGE_FIGURE.replace(text) { "${if (it.groupValues[1] == "<") "کمتر از" else "بیشتر از"} ${it.groupValues[2]}٪" }
        .replace("٪", " درصد")

/**
 * «−۴۰۰ میلیون»: signed, compact, and laid out the way Persian actually reads it.
 *
 * Two things have to be true at once, and only one arrangement gives both. The sign belongs on
 * the left of the digits, the way every bank writes it — and the magnitude and «تومان» after it
 * belong at the end of the phrase, which in a right-to-left line is the left end. So the digits
 * and their sign are isolated as one left-to-right island, and the magnitude word is left
 * outside it to flow on in the RTL line: «تومان میلیون −۴۰۰» on screen, «−۴۰۰ میلیون تومان»
 * read aloud. Isolating the pair together, or forcing the whole line left-to-right, each
 * satisfies one of the two and breaks the other.
 */
fun faSignedCompact(toman: Double, positive: Boolean): String =
    faSignedParts(toman, positive).let { (digits, magnitude) ->
        if (magnitude == null) digits else "$digits $magnitude"
    }

/**
 * The same figure, split so the two halves can be set differently — at every size ([signedFigure]).
 *
 * With a magnitude word the same size beside it, the sign sits between two equal runs and stops
 * reading as a sign at all — «۴۰۰ − میلیون» looks like a dash joining two words, at 50sp on the
 * hero and at 15sp in a ledger row alike. The split lets the caller step the magnitude down so
 * the sign clearly belongs to the digits.
 * Returns the isolated signed digits, and the magnitude word, which is null under a thousand.
 */
fun faSignedParts(toman: Double, positive: Boolean): Pair<String, String?> {
    val parts = faCompact(abs(toman)).split(' ', limit = 2)
    return ltrFigure((if (positive) "+" else "−") + parts[0]) to parts.getOrNull(1)
}

/** In the ledger, full figures put the currency where the magnitude used to be. */
fun ledgerAmountParts(rial: Long, positive: Boolean): Pair<String, String?> {
    val parts = faSignedParts(tomanOf(rial), positive)
    return if (fullAmounts) parts.first to moneyUnit else parts
}

/**
 * Plain ASCII digits for the *raw* text-field state — Locale.US on purpose, so the stored
 * string always round-trips through [parseAmount] no matter what the device locale is.
 * Grouping and Persian digits are applied on top of this purely for display.
 */
fun trimNumber(value: Double, dec: Int): String {
    val s = String.format(Locale.US, "%.${dec}f", value)
    return if (s.contains('.')) s.trimEnd('0').trimEnd('.') else s
}

/**
 * A stored figure as an edit field is seeded with: every digit it has — the shortest decimal
 * that reads back through [parseAmount] as exactly [value]. A seed rounded to the asset's places
 * (or a rate's whole Toman) was saved back rounded, revaluing what she never touched.
 */
fun fieldNumber(value: Double): String =
    if (!value.isFinite()) "" else BigDecimal.valueOf(value).stripTrailingZeros().toPlainString()

/**
 * «اضافه یا کم کردن» on a holding: what [base] becomes with [delta] added ([sign] 1) or taken (−1),
 * as the amount field will hold it — at the finer of the asset's places and the amount's own, which
 * only erases binary noise (0.1 + 0.2), so a dust balance past [dec] is kept. Null below nothing:
 * taking out more than is there is a typo, not a request. The preview and the tap both read this, so
 * what the line under the field promises is what the field becomes.
 */
fun adjustedField(base: Double, delta: Double, sign: Int, dec: Int): String? {
    val next = base + sign * delta
    if (next < 0) return null
    return trimNumber(next, maxOf(dec, fieldNumber(base).substringAfter('.', "").length))
}

/** Under the change she typed, before she picks a side: what each one makes the amount. */
fun adjustOutcomeFa(plus: String, minus: String?, unit: String): String =
    "اضافه کنی می‌شه ${groupDigits(plus).text} $unit" +
        (minus?.let { "، کم کنی ${groupDigits(it).text} $unit" } ?: "") + "."

/**
 * Digits grouped for reading while she types, so "85000000" is never a column of zeroes she
 * has to count. Carries the index maps the text field needs to keep the caret in the right
 * place across the separators we inject.
 */
class GroupedDigits(val text: String, val origToDisp: IntArray, val dispToOrig: IntArray)

private fun persianDigit(c: Char): Char? = when (c) {
    in '0'..'9' -> '۰' + (c - '0')
    in '۰'..'۹' -> c
    in '٠'..'٩' -> '۰' + (c - '٠')
    else -> null
}

fun groupDigits(raw: String): GroupedDigits {
    val isSep = { c: Char -> c == '.' || c == '٫' }
    // Only the integer part gets separators; everything after the decimal point is left alone.
    val decimalAt = raw.indexOfFirst(isSep).let { if (it < 0) raw.length else it }
    val intDigits = (0 until decimalAt).count { persianDigit(raw[it]) != null }

    val out = StringBuilder()
    val owner = ArrayList<Int>()          // output index -> original index
    val origToDisp = IntArray(raw.length + 1)

    var seen = 0
    for (i in raw.indices) {
        origToDisp[i] = out.length
        val c = raw[i]
        val digit = persianDigit(c)

        when {
            digit != null -> {
                out.append(digit); owner.add(i)
                if (i < decimalAt) {
                    seen++
                    val remaining = intDigits - seen
                    // Group from the right, never trailing.
                    if (remaining > 0 && remaining % 3 == 0) {
                        out.append('٬'); owner.add(i + 1)
                    }
                }
            }
            isSep(c) -> { out.append('٫'); owner.add(i) }
            else -> { out.append(c); owner.add(i) }
        }
    }
    origToDisp[raw.length] = out.length

    val dispToOrig = IntArray(out.length + 1)
    for (j in 0 until out.length) dispToOrig[j] = owner[j]
    dispToOrig[out.length] = raw.length

    return GroupedDigits(out.toString(), origToDisp, dispToOrig)
}

/** "۵ دقیقه پیش" — vague on purpose; the exact second never matters here. */
fun faAgo(epochMillis: Long, now: Long): String {
    if (epochMillis <= 0) return "هنوز به‌روز نشده"
    val mins = ((now - epochMillis) / 60_000L).coerceAtLeast(0)
    return when {
        mins < 1 -> "همین الان"
        mins < 60 -> "${faNumber(mins.toDouble())} دقیقه پیش"
        mins < 60 * 24 -> "${faNumber((mins / 60).toDouble())} ساعت پیش"
        else -> "${faNumber((mins / (60 * 24)).toDouble())} روز پیش"
    }
}
