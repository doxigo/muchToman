package com.doxigo.muchtoman

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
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
 * «قیمتش رو چطور وارد می‌کنی؟»: خودکار or دستی, the choice a coin's wallet already is on this sheet.
 * «خودکار» with no car yet opens [CarPicker]; with one, its market price stands in a card where the
 * field she would type into stands, and «عوضش کن» ends that card's own line. «دستی» hands the figure
 * back to her, starting from the price she was just shown.
 */
@Composable
internal fun CarSection(car: CarLink?, toman: Double?, onWant: () -> Unit, onPick: () -> Unit, onTypeOwn: () -> Unit) {
    // A car's sheet is the one place the lists are asked for, and asking here has them ready by the tap.
    LaunchedEffect(Unit) { onWant() }
    val picked = car != null && toman != null
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    SheetLabel("قیمتش رو چطور وارد می‌کنی؟")
    SegmentedChoice(
        options = listOf(true, false),
        selected = picked,
        label = { if (it) "خودکار" else "دستی" },
        onSelect = { auto -> if (auto && !picked) onPick() else if (!auto && picked) onTypeOwn() },
    )
    if (car == null || toman == null) {
        Text(
            CAR_AUTO_FA,
            fontSize = 13.sp,
            lineHeight = 20.sp,
            color = muted,
            modifier = Modifier.padding(top = Space.s, start = Space.xs, end = Space.xs),
        )
        return
    }
    val now = System.currentTimeMillis()
    val fresh = carFresh(car, now)
    val ink = MaterialTheme.colorScheme.onPrimaryContainer
    SheetLabel("ماشینت", act = { PillButton("عوضش کن", onPick) })
    // The wallet's card, for the same reason: the figure is read, not typed.
    Surface(
        shape = RoundedCornerShape(Radius.card),
        color = MaterialTheme.colorScheme.primaryContainer,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(Space.l)) {
            Text(carNameFa(car), fontSize = 14.sp, fontWeight = FontWeight.Bold, color = ink)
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
            color = muted,
            modifier = Modifier.padding(top = Space.s, start = Space.xs, end = Space.xs),
        )
    }
}

/**
 * One field that finds a car by any of its names, over the brands to walk instead; then that car's
 * years, each a specific year with the trim and the price it is for. The lists are the kept
 * catalogue ([cars]), so they are there the moment it opens; only a model's years are fetched,
 * because those are the prices. Inline in the sheet: the sheet she is in is the thing being filled.
 * «برگرد» ends the question's line and goes up a level, and out from the top one. One height for
 * every step, so the field does not drop away under her thumb when a search narrows to one row.
 */
@Composable
internal fun CarPicker(cars: CarCatalogView, onWant: () -> Unit, onPick: (CarLink, Double) -> Unit, onClose: () -> Unit) {
    LaunchedEffect(Unit) { onWant() }
    val brands = cars.catalog.brands
    val index = remember(brands) { carIndex(brands) }
    var brand by remember { mutableStateOf<CarBrand?>(null) }
    var chosen by remember { mutableStateOf<Pair<CarBrand, CarOption>?>(null) }
    var query by remember { mutableStateOf("") }
    val b = brand
    val c = chosen
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    // Up a level: from the years to the list she tapped in, what she typed still there.
    val back = @Composable {
        PillButton("برگرد", { if (c != null) chosen = null else if (b != null) { brand = null; query = "" } else onClose() })
    }

    Column(Modifier.heightIn(min = (LocalConfiguration.current.screenHeightDp * 0.6f).dp)) {
        if (c != null) {
            SheetLabel("مدل چه سالیه؟", act = back)
            Text(carText(c.second.name), fontSize = 14.sp, color = muted, modifier = Modifier.padding(start = Space.xs))
            CarYearRows(c.first, c.second, onPick)
            return@Column
        }
        SheetLabel("کدوم ماشین؟", act = back)
        b?.let { Text(carText(it.name), fontSize = 14.sp, color = muted, modifier = Modifier.padding(start = Space.xs)) }
        if (brands.isEmpty()) {
            if (cars.failed) {
                // The first ask, with nothing kept to fall back on. The way past it is said with the failure.
                Text(
                    "لیست ماشین‌ها الان نمیاد. بعداً دوباره امتحان کن، یا برگرد و قیمت رو دستی بنویس.",
                    fontSize = 14.sp,
                    lineHeight = 22.sp,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier
                        .padding(vertical = Space.l)
                        .semantics { liveRegion = LiveRegionMode.Polite },
                )
                PillButton("دوباره امتحان کن", onWant)
            } else {
                Text("در حال گرفتن لیست ماشین‌ها…", fontSize = 14.sp, color = muted, modifier = Modifier.padding(vertical = Space.l))
            }
            return@Column
        }
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            singleLine = true,
            placeholder = { Text("مثلاً پژو ۲۰۶ یا ID4") },
            shape = RoundedCornerShape(Radius.field),
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = Space.s, bottom = Space.xs)
                .semantics { contentDescription = if (b != null) "جستجو توی ${b.name}" else "جستجوی ماشین یا برند" },
        )
        val q = query.trim()
        val hits = when {
            q.isNotEmpty() -> searchCars(index, q, b?.id)
            b != null -> b.models.map { CarHit(b, it) }
            else -> brands.map { CarHit(it, null) }
        }
        if (hits.isEmpty()) {
            Text(
                "برای «${bidi(q)}» ماشینی پیدا نشد. اسم دیگه‌اش رو امتحان کن، یا برگرد و قیمت رو دستی بنویس.",
                fontSize = 15.sp,
                lineHeight = 23.sp,
                color = muted,
                modifier = Modifier
                    .padding(vertical = Space.l)
                    .semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        hits.forEach { hit ->
            val model = hit.model
            if (model != null) {
                // Whose it is, where the name does not say: «پراید ۱۳۱» is a سایپا.
                val whose = if (b != null || model.name.contains(hit.brand.name)) null else carText(hit.brand.name)
                CarRow(title = carText(model.name), sub = whose, end = null) { chosen = hit.brand to model }
            } else {
                CarRow(title = carText(hit.brand.name), sub = carCountFa(hit.brand.models.size), end = null) {
                    brand = hit.brand
                    query = ""
                }
            }
        }
    }
}

/** A model's years: the one fetch the picker makes, because the years are the prices. */
@Composable
private fun CarYearRows(brand: CarBrand, model: CarOption, onPick: (CarLink, Double) -> Unit) {
    var attempt by remember { mutableIntStateOf(0) }
    // Tagged with the attempt it answers: produceState keeps the last value for the first frame after
    // «دوباره امتحان کن», and a failure read as the new answer would flash the error again.
    val load by produceState<Pair<Int, Result<CarYears>?>>(attempt to null, brand.id, model.id, attempt) {
        value = attempt to null
        value = attempt to fetchCarYears(BuildConfig.RATES_URL, brand.id, model.id)
    }
    val years = load.second.takeIf { load.first == attempt }
    when {
        years == null -> Text(
            "در حال گرفتن قیمت‌ها…",
            fontSize = 14.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(vertical = Space.l),
        )
        // A model with no priced year has nothing to pick, which is the failure she can act on.
        years.getOrNull()?.years.isNullOrEmpty() -> {
            // A source that is one site can be down for days; the way past it is said with the failure.
            Text(
                "قیمت این ماشین الان نمیاد. بعداً دوباره امتحان کن، یا برگرد و قیمت رو دستی بنویس.",
                fontSize = 14.sp,
                lineHeight = 22.sp,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier
                    .padding(vertical = Space.l)
                    .semantics { liveRegion = LiveRegionMode.Polite },
            )
            PillButton("دوباره امتحان کن", { attempt++ })
        }
        else -> years.getOrThrow().let { got ->
            got.years.forEach { y ->
                CarRow(
                    title = faYear(y.year),
                    sub = y.trim.takeIf { it.isNotBlank() }?.let(::carText),
                    end = "${faCompact(y.toman.toDouble(), 2, pad = true)} $moneyUnit",
                ) {
                    onPick(CarLink(brand.id, model.id, y.year, model.name, y.trim, got.updatedAt), y.toman.toDouble())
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
