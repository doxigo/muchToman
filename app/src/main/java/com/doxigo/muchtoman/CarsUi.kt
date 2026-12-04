package com.doxigo.muchtoman

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Which car a «خودرو» is, inside the holding's sheet and the wanted thing's — `Cars.kt` for what is
 * stored. pwa/src/carsUi.tsx is the same file.
 */

/**
 * «کدوم ماشین؟»: the pill that opens [CarPicker] while none is picked; once one is, its market price
 * in a card that stands where the field she would type into stands, and the two ways out of it.
 */
@Composable
internal fun CarSection(car: CarLink?, toman: Double?, onPick: () -> Unit, onTypeOwn: () -> Unit) {
    SheetLabel("کدوم ماشین؟")
    if (car == null || toman == null) {
        PillButton("انتخاب از قیمت بازار", onPick)
        return
    }
    val now = System.currentTimeMillis()
    val fresh = carFresh(car, now)
    val ink = MaterialTheme.colorScheme.onPrimaryContainer
    // The wallet's card, for the same reason: the figure is read, not typed.
    Surface(
        shape = RoundedCornerShape(Radius.card),
        color = MaterialTheme.colorScheme.primaryContainer,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(Space.l)) {
            Text(carNameFa(car), fontSize = 13.sp, fontWeight = FontWeight.Bold, color = ink)
            BasicText(
                text = "${faCompact(toman, 2, pad = true)} $moneyUnit",
                maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = 18.sp, maxFontSize = 30.sp),
                modifier = Modifier.padding(top = 2.dp),
                style = figureStyle(ink, FontWeight.ExtraBold),
            )
            // Words first: an old price says it is old and which one is shown; red only confirms.
            Text(
                carStatusFa(car, now),
                fontSize = 12.sp,
                lineHeight = 19.sp,
                color = if (fresh) ink else MaterialTheme.colorScheme.error,
            )
        }
    }
    if (car.trim.isNotBlank()) {
        Text(
            carTrimFa(car.trim),
            fontSize = 13.sp,
            lineHeight = 20.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(top = Space.s, start = Space.xs, end = Space.xs),
        )
    }
    Row(horizontalArrangement = Arrangement.spacedBy(Space.s), modifier = Modifier.padding(top = Space.m)) {
        PillButton("عوضش کن", onPick)
        PillButton("قیمت رو خودم می‌نویسم", onTypeOwn)
    }
}

/**
 * Brand, then model, then year, each a list `/cars` sends when it is reached — so the picker costs
 * three small fetches and only when she opens it. Inline in the sheet rather than a sheet of its own:
 * the sheet she is in is the thing being filled. «برگرد» goes up a level, and out from the top one.
 */
@Composable
internal fun CarPicker(onPick: (CarLink, Double) -> Unit, onClose: () -> Unit) {
    var brand by remember { mutableStateOf<CarOption?>(null) }
    var model by remember { mutableStateOf<CarOption?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var query by remember(brand, model) { mutableStateOf("") }
    val b = brand
    val m = model
    // Tagged with the level it answers: produceState keeps the last level's value for the first
    // frame after a tap, and a brand list read as a year list is a crash.
    val step = Triple(b, m, attempt)
    val load by produceState<Pair<Any, Result<Any>?>>(step to null, step) {
        value = step to when {
            b == null -> fetchCarBrands(BuildConfig.RATES_URL)
            m == null -> fetchCarModels(BuildConfig.RATES_URL, b.id)
            else -> fetchCarYears(BuildConfig.RATES_URL, b.id, m.id)
        }
    }
    val muted = MaterialTheme.colorScheme.onSurfaceVariant

    SheetLabel(
        when {
            b == null -> "کدوم برند؟"
            m == null -> "کدوم ماشین؟"
            else -> "مدل چه سالیه؟"
        },
    )
    // Where she is so far, so the year list says whose years they are.
    listOfNotNull(b?.name, m?.name).takeIf { it.isNotEmpty() }?.let { path ->
        Text(path.joinToString("، ") { carText(it) }, fontSize = 14.sp, color = muted, modifier = Modifier.padding(start = Space.xs))
    }
    PillButton("برگرد", { if (m != null) model = null else if (b != null) brand = null else onClose() }, Modifier.padding(top = Space.s))

    val result = load.second.takeIf { load.first == step }
    when {
        result == null -> Text(
            "در حال گرفتن قیمت‌ها…",
            fontSize = 14.sp,
            color = muted,
            modifier = Modifier.padding(vertical = Space.l),
        )
        result.isFailure -> {
            // A source that is one site can be down for days; the way past it is said with the failure.
            Text(
                "قیمت ماشین‌ها الان نمیاد. بعداً دوباره امتحان کن، یا قیمت رو خودت بنویس.",
                fontSize = 14.sp,
                lineHeight = 22.sp,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier
                    .padding(vertical = Space.l)
                    .semantics { liveRegion = LiveRegionMode.Polite },
            )
            PillButton("دوباره امتحان کن", { attempt++ })
        }
        b != null && m != null -> {
            val years = result.getOrNull() as CarYears
            years.years.forEach { y ->
                CarRow(
                    title = faYear(y.year),
                    sub = y.trim.takeIf { it.isNotBlank() }?.let(::carText),
                    end = "${faCompact(y.toman.toDouble(), 2, pad = true)} $moneyUnit",
                ) {
                    onPick(CarLink(b.id, m.id, y.year, m.name, y.trim, years.updatedAt), y.toman.toDouble())
                }
            }
        }
        else -> {
            @Suppress("UNCHECKED_CAST")
            val options = result.getOrNull() as List<CarOption>
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                singleLine = true,
                placeholder = { Text("جستجو...") },
                shape = RoundedCornerShape(Radius.field),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = Space.m, bottom = Space.xs)
                    .semantics { contentDescription = "جستجو" },
            )
            val needle = searchKey(query)
            val shown = options.filter { needle.isEmpty() || searchKey(it.name).contains(needle) || it.id.contains(query.trim(), ignoreCase = true) }
            if (shown.isEmpty() && needle.isNotEmpty()) {
                Text("برای «${bidi(query.trim())}» چیزی پیدا نشد.", fontSize = 15.sp, color = muted, modifier = Modifier.padding(vertical = Space.l))
            }
            shown.forEach { o ->
                val span = if (o.from != null && o.to != null) "${faYear(o.from)} تا ${faYear(o.to)}" else null
                CarRow(title = carText(o.name), sub = span, end = null) {
                    if (b == null) brand = o else model = o
                }
            }
        }
    }
}

@Composable
private fun CarRow(title: String, sub: String?, end: String?, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.field))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = Space.s, vertical = Space.m),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            sub?.let {
                Text(it, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        end?.let {
            Spacer(Modifier.width(Space.s))
            Text(it, style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.Bold), fontSize = 16.sp, maxLines = 1)
        }
    }
}
