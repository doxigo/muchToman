package com.doxigo.muchtoman

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.sp

/**
 * «چند خریدی؟» on the holding's sheet: the two fields, and what they say about the holding since.
 * Its own file so the sheet only hosts it — the sheet's one ذخیره writes it, through [PaidDraft].
 */
@Stable
internal class PaidDraft(
    /** The stored figure as the field shows it: a field still holding this was not retyped. */
    val seed: String,
    text: MutableState<String>,
    digits: MutableState<String>,
    open: MutableState<Boolean>,
    coverAll: MutableState<Boolean>,
) {
    var text by text
    var digits by digits
    /** Behind a pill until she asks, as «اسم دلخواه» is — or open from the start once there is a figure. */
    var open by open
    /** «برای همه‌ش همین‌قدر دادم»: the figure she left alone covers the amount on screen after all. */
    var coverAll by coverAll

    val paidRial: Long? get() = tomanFieldToRial(text)
    val boughtOn: Long? get() = parseChequeDate(digits)
    val edited: Boolean get() = text != seed || coverAll
    fun ok(today: Long): Boolean = paidProblemFa(text) == null && boughtOnProblemFa(digits, today) == null
}

@Composable
internal fun rememberPaidDraft(key: String, holding: Holding?): PaidDraft {
    val seed = holding?.paidRial?.let(::rialToField).orEmpty()
    val text = rememberSaveable(key) { mutableStateOf(seed) }
    val digits = rememberSaveable(key) { mutableStateOf(holding?.boughtOn?.let(::chequeDateDigits).orEmpty()) }
    val open = rememberSaveable(key) { mutableStateOf(holding?.paidRial != null || holding?.boughtOn != null) }
    val coverAll = rememberSaveable(key) { mutableStateOf(false) }
    return remember(key, seed) { PaidDraft(seed, text, digits, open, coverAll) }
}

/** «۱۴۰۳۰۵۲۰» drawn as «۱۴۰۳/۰۵/۲۰», the cheque's own field. */
private val BoughtOnMask = digitsMask('/', 4, 6)

/**
 * [amount] is what is on screen in the holding's own unit (Toman for one valued in Toman), null
 * while a wallet is still unread; [rate] the price the sheet is showing.
 */
@Composable
internal fun PaidSection(
    draft: PaidDraft,
    type: AssetType,
    holding: Holding?,
    amount: Double?,
    rate: Double?,
    rateHistory: Map<Long, Double>,
    usdNow: Double?,
    today: Long,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    if (!draft.open) {
        // The section closed, not a pill hanging off the rate line above it: it stands where
        // «چند خریدی؟» will open, with a section's air over it (SheetLabel's).
        PillButton("قیمت خریدش رو بنویس", { draft.open = true }, Modifier.padding(top = Space.xxl))
        return
    }

    SheetLabel("چند خریدی؟")
    AmountField(
        value = draft.text,
        onValueChange = { draft.text = it },
        description = "چند خریدی؟ به $moneyUnit",
        error = paidProblemFa(draft.text),
        support = draft.paidRial?.let { faWordsToman(tomanOf(it)) },
    )

    // The amount moved under a figure she did not retype: say what it now counts as, and offer the
    // other answer. Typing a new figure is the third.
    val stated = holding?.paidRial?.takeIf { !draft.edited && !type.valuedInToman }
    val covered = holding?.let { it.paidFor ?: it.amount }
    if (stated != null && covered != null && covered > 0.0 && amount != null && amount != covered) {
        Text(
            paidCoversFa(covered, amount, type.dec, type.unitFa, tomanOf(stated) * amount / covered),
            fontSize = 13.sp,
            lineHeight = 20.sp,
            color = muted,
            modifier = Modifier.padding(top = Space.s, start = Space.xs, end = Space.xs),
        )
        PillButton("برای همه‌ش همین‌قدر دادم", { draft.coverAll = true }, Modifier.padding(top = Space.s))
    }

    SheetLabel("کِی خریدی؟")
    val day = draft.boughtOn?.takeIf { it <= today }
    val dayProblem = boughtOnProblemFa(draft.digits, today)
    OutlinedTextField(
        value = draft.digits,
        onValueChange = { draft.digits = clockDigits(it).take(8) },
        label = { Text("مثلاً ۱۴۰۳/۰۵/۲۰") },
        singleLine = true,
        visualTransformation = BoughtOnMask,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        isError = dayProblem != null,
        // The date written out, so a slipped digit is caught before it is saved.
        supportingText = when {
            dayProblem != null -> ({ FieldError(dayProblem) })
            day != null -> ({ Text(faWeekdayDate(day)) })
            else -> null
        },
        shape = RoundedCornerShape(Radius.field),
        modifier = Modifier.fillMaxWidth(),
    )
    Text(
        paidHintFa(),
        fontSize = 13.sp,
        lineHeight = 20.sp,
        color = muted,
        modifier = Modifier.padding(top = Space.xs, start = Space.xs, end = Space.xs),
    )

    // Live, like «یعنی …» above: what is on screen, before it is saved.
    val paid = draft.paidRial ?: return
    if (amount == null || amount <= 0.0) return
    Column(Modifier.padding(top = Space.l, start = Space.xs, end = Space.xs)) {
        Text(paidSinceFa(day), fontSize = 13.sp, color = muted)
        if (rate == null) {
            Text(PAID_NO_RATE_FA, fontSize = 14.sp, lineHeight = 22.sp, color = MaterialTheme.colorScheme.onSurface)
            return@Column
        }
        val live = Holding(
            typeId = type.id,
            amount = amount,
            paidRial = paid,
            boughtOn = day,
            paidFor = paidForOnSave(paid, draft.edited, amount, holding, type.valuedInToman),
        )
        val gain = live.paidGain(rate, rateHistory, usdNow) ?: return@Column
        val said = paidGainFa(gain.toman, gain.percent)
        Text(
            said,
            style = figureStyle(toneOf(gain.toman), FontWeight.Bold),
            fontSize = 17.sp,
            modifier = Modifier.semantics { contentDescription = spokenFa(said) },
        )
        when {
            gain.usd != null && gain.usdPercent != null -> paidUsdFa(gain.usd, gain.usdPercent).let { usdSaid ->
                Text(
                    usdSaid,
                    style = figureStyle(toneOf(gain.usd), FontWeight.SemiBold),
                    fontSize = 14.sp,
                    modifier = Modifier.semantics { contentDescription = spokenFa(usdSaid) },
                )
            }
            day != null -> Text(PAID_NO_USD_FA, fontSize = 12.sp, lineHeight = 19.sp, color = muted)
        }
    }
}

/** Gain is `tertiary` and only gain (DESIGN.md); a loss is `error`; nothing either way is ink. */
@Composable
private fun toneOf(delta: Double): Color = when {
    kotlin.math.abs(delta) < 1 -> MaterialTheme.colorScheme.onSurface
    delta > 0 -> MaterialTheme.colorScheme.tertiary
    else -> MaterialTheme.colorScheme.error
}
