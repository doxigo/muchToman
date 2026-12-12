package com.doxigo.muchtoman

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

/**
 * «می‌خوام بخرم» on آینده, under the goals (BudgetUi.kt): each item at today's price, and the list's
 * sum by the holdings' own rule, only once two items make it a sum. Rows are [HoldingRow]s on the
 * tab's own band, so a missing rate reads «نرخش پیدا نشد» exactly as a holding's does. No add row:
 * the tab's «+ تازه» starts one.
 */
@Composable
internal fun WishlistSection(
    wanted: List<Wanted>,
    effective: Map<String, Double>,
    types: Map<String, AssetType>,
    top: Dp,
    onOpen: (Wanted) -> Unit,
) {
    val totals = wantedTotals(wanted, effective)
    val counted = wanted.size - totals.missing.size
    Row(verticalAlignment = Alignment.Bottom) {
        Box(Modifier.weight(1f)) { SectionLabel(WISHLIST_FA, top = top) }
        if (counted > 1) {
            Text(
                "${faCompact(totals.toman, 2, pad = true)} $moneyUnit",
                fontSize = 13.sp,
                fontFamily = ModamFigures,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                modifier = Modifier.padding(bottom = Space.m, end = Space.xs),
            )
        }
    }
    wanted.forEachIndexed { i, w ->
        val type = resolveType(w.typeId, types)
        HoldingRow(
            type = type,
            name = w.nameOr(type.fa),
            amount = w.amount,
            rate = effective[w.typeId],
            excluded = false,
            onClick = { onOpen(w) },
            note = w.car?.let { carNoteFa(it, System.currentTimeMillis()) },
            shape = bandShape(i, wanted.size),
            divided = i < wanted.size - 1,
            ground = MaterialTheme.colorScheme.surfaceVariant,
            inset = PaddingValues(),
        )
    }
    // The sum above left these out: say which, the way the total's own note does.
    if (counted > 1 && totals.missing.isNotEmpty()) {
        Text(
            wantedMissingFa(totals.missing.distinct().joinToString("، ") { resolveType(it, types).fa }),
            fontSize = 13.sp,
            lineHeight = 21.sp,
            color = MaterialTheme.colorScheme.error,
            modifier = Modifier.padding(top = Space.s, start = Space.xs, end = Space.xs),
        )
    }
}

/**
 * The same list on دارایی, for the lite edition, which has no آینده: under what she holds, with the
 * add row closing the band, since that edition's one tab has no «+ تازه» to start one from.
 */
internal fun LazyListScope.wishlistItems(
    wanted: List<Wanted>,
    effective: Map<String, Double>,
    types: Map<String, AssetType>,
    onOpen: (Wanted) -> Unit,
    onAdd: () -> Unit,
) {
    val totals = wantedTotals(wanted, effective)
    val counted = wanted.size - totals.missing.size
    item(key = "wish_head") {
        SectionHead(WISHLIST_FA, subtotal = totals.toman.takeIf { counted > 1 }, modifier = Modifier.animateItem())
    }
    val rows = wanted.size + 1
    itemsIndexed(wanted, key = { _, w -> "wish_${w.id}" }) { i, w ->
        val type = resolveType(w.typeId, types)
        HoldingRow(
            type = type,
            name = w.nameOr(type.fa),
            amount = w.amount,
            rate = effective[w.typeId],
            excluded = false,
            onClick = { onOpen(w) },
            note = w.car?.let { carNoteFa(it, System.currentTimeMillis()) },
            shape = bandShape(i, rows),
            divided = i < wanted.size - 1,
            modifier = Modifier.animateItem(),
        )
    }
    item(key = "wish_add") {
        Box(Modifier.padding(edge).animateItem()) {
            AddRow("یه چیز تازه", bandShape(wanted.size, rows), onAdd)
        }
    }
    // The sum above left these out: say which, the way the total's own note does.
    if (counted > 1 && totals.missing.isNotEmpty()) item(key = "wish_missing") {
        val names = totals.missing.distinct().joinToString("، ") { resolveType(it, types).fa }
        Text(
            wantedMissingFa(names),
            fontSize = 13.sp,
            lineHeight = 21.sp,
            color = MaterialTheme.colorScheme.error,
            modifier = Modifier.padding(edge).padding(top = Space.s, start = Space.xs, end = Space.xs),
        )
    }
}

/**
 * One wanted thing: how much, her name for it, what it costs today and its chart. «خریدمش» turns the
 * sheet to purchase price's two fields ([PaidSection]), filled with today's price and today, and
 * the commit moves it into her holdings ([moveWanted]).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun WantedSheet(
    id: String,
    analysisState: UiState,
    type: AssetType,
    item: Wanted?,
    rate: Double?,
    rateSeries: Map<Long, Double>,
    rateHistory: Map<Long, Double>,
    usdNow: Double?,
    onSave: (Wanted) -> Unit,
    onBuy: (Wanted, paidRial: Long?, boughtOn: Long?) -> Unit,
    onDelete: () -> Unit,
    onDismiss: () -> Unit,
    /** The car picker's lists, and the ask for them that only a car's sheet makes. */
    cars: CarCatalogView = CarCatalogView(),
    onWantCars: () -> Unit = {},
) {
    // A car or a house is wanted at a price she gives, in her unit, as a holding of one is.
    val inMoney = type.valuedInToman
    var text by rememberSaveable(id) {
        mutableStateOf(item?.amount?.let { fieldNumber(if (inMoney) shownOf(it) else it) }.orEmpty())
    }
    var labelText by rememberSaveable(id) { mutableStateOf(item?.label.orEmpty()) }
    var submitted by remember { mutableStateOf(false) }
    var buying by rememberSaveable(id) { mutableStateOf(false) }
    // A car she picked from the market's list: its price is then the amount — see `Cars.kt`.
    var car by remember(id) { mutableStateOf(item?.car) }
    var carToman by remember(id) { mutableStateOf(item?.takeIf { it.car != null }?.amount) }
    var pickingCar by remember(id) { mutableStateOf(false) }
    val typed = parseAmount(text)
    val amount = if (car != null) carToman else typed?.let { if (inMoney) tomanOfShown(it) else it }
    val draft = amount?.let { Wanted(type.id, it, labelText.trim().take(32), id, car) }
    val name = draft?.nameOr(type.fa) ?: item?.nameOr(type.fa) ?: type.fa
    val today = rememberTehranDay()
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val focus = LocalFocusManager.current

    val guard = remember { SheetGuard() }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = guard::allows)
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, guard, then)

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        guard = guard,
        dirty = changedSinceOpen(text, labelText, buying, car, carToman),
    ) {
        Column(
            Modifier
                .nestedScroll(SheetFlingGuard)
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.xl),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                AssetIcon(type, size = 42.dp)
                Spacer(Modifier.width(Space.m))
                Column(Modifier.weight(1f)) {
                    Text(name, fontSize = 26.sp, fontWeight = FontWeight.Black, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (name != type.fa) Text(type.fa, fontSize = 13.sp, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }

            if (buying && draft != null) {
                // Seeded with what it costs today, and today: true for most, and one edit away otherwise.
                val seed = rate?.let { draft.amount * it * 10 }
                    ?.takeIf { it.isFinite() && it >= 1 && it <= MAX_PLAUSIBLE_RIAL }?.toLong()
                val paid = rememberPaidDraft("buy_$id", Holding(type.id, draft.amount, paidRial = seed, boughtOn = today))
                Text(wantedMovesFa(name), fontSize = 15.sp, lineHeight = 24.sp, modifier = Modifier.padding(top = Space.m))
                PaidSection(paid, type, null, draft.amount, rate, rateHistory, usdNow, today)
                Spacer(Modifier.height(Space.xl))
                PillButton(
                    "بذارش توی دارایی‌هام",
                    {
                        focus.clearFocus()
                        // Otherwise the purchase fields say why, under themselves.
                        if (paid.ok(today)) close { onBuy(draft, paid.paidRial, paid.boughtOn) }
                    },
                    Modifier.fillMaxWidth(),
                    voice = ButtonVoice.PRIMARY,
                    block = true,
                )
                PillButton("برگرد", { buying = false }, Modifier.fillMaxWidth().padding(top = Space.s), block = true)
                Spacer(Modifier.height(Space.l))
                return@Column
            }

            if (pickingCar) {
                CarPicker(
                    cars = cars,
                    onWant = onWantCars,
                    onPick = { picked, toman -> car = picked; carToman = toman; pickingCar = false },
                    onClose = { pickingCar = false },
                )
                Spacer(Modifier.height(Space.l))
                return@Column
            }
            if (type.id == CAR_ID) {
                CarSection(
                    car, carToman,
                    onWant = onWantCars,
                    onPick = { focus.clearFocus(); pickingCar = true },
                    onTypeOwn = {
                        carToman?.let { text = fieldNumber(shownOf(it)) }
                        car = null
                        carToman = null
                    },
                )
            }

            if (car == null) {
                val prompt = if (inMoney) "قیمتش چند ${if (showRial) "ریال" else "تومن"}ه؟" else "چند ${bidi(type.unitFa)} می‌خوای؟"
                SheetLabel(prompt)
                val amountFocus = remember { FocusRequester() }
                if (item == null) LaunchedEffect(Unit) {
                    delay(250) // let the sheet finish sliding in before the IME starts moving it
                    amountFocus.requestFocus()
                }
                AmountField(
                    value = text,
                    onValueChange = { text = it; submitted = false },
                    description = prompt,
                    error = when {
                        typed != null || (text.isBlank() && !submitted) -> null
                        text.isBlank() -> "مقدارش رو بنویس."
                        else -> "این عدد قابل خوندن نیست. فقط عدد وارد کن."
                    },
                    textStyle = TextStyle(
                        fontFamily = ModamFigures,
                        fontSize = 26.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                    ),
                    modifier = Modifier.focusRequester(amountFocus),
                )
                // The figure she just typed, in words — the guard against an extra zero.
                if (typed != null && typed % 1.0 == 0.0 && typed >= 1000) {
                    Text(
                        "${faWords(typed.toLong())} ${bidi(if (inMoney) moneyUnit else type.unitFa)}",
                        fontSize = 14.sp,
                        lineHeight = 22.sp,
                        color = muted,
                        modifier = Modifier.padding(top = Space.s, start = Space.xs, end = Space.xs),
                    )
                }
            }

            if (!inMoney) {
                Spacer(Modifier.height(Space.l))
                if (rate == null) {
                    Text("نرخش پیدا نشد", fontSize = 14.sp, color = MaterialTheme.colorScheme.error)
                } else if (amount != null) {
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(Radius.card))
                            .background(MaterialTheme.colorScheme.primaryContainer)
                            .padding(Space.l),
                    ) {
                        Text(
                            "یعنی ${faCompact(amount * rate, 2, pad = true)} $moneyUnit",
                            style = figureStyle(MaterialTheme.colorScheme.onPrimaryContainer, FontWeight.Bold),
                            fontSize = 18.sp,
                            maxLines = 1,
                        )
                    }
                }
                if (item != null) RateTrend(name, rateSeries)
            }

            SheetLabel("اسم دلخواه")
            OutlinedTextField(
                value = labelText,
                onValueChange = { labelText = it.take(32) },
                singleLine = true,
                placeholder = { Text("اختیاری") },
                shape = RoundedCornerShape(Radius.field),
                modifier = Modifier.fillMaxWidth(),
            )

            if (draft != null && draft.amount > 0) {
                var preview by rememberSaveable(id) { mutableStateOf(false) }
                Spacer(Modifier.height(Space.m))
                PillButton(
                    if (preview) "بستن پیش‌بینی" else "اگه امروز بخرمش چی؟",
                    { focus.clearFocus(); preview = !preview }, Modifier.fillMaxWidth(),
                )
                if (preview) {
                    Spacer(Modifier.height(Space.m))
                    PurchasePreview(analysisState, draft, today)
                }
            }

            Spacer(Modifier.height(Space.xl))
            // Never greyed out: a tap on an unfinished form says why, under the field.
            fun ready(then: (Wanted) -> Unit) {
                focus.clearFocus()
                submitted = true
                draft?.let(then)
            }
            PillButton("ذخیره", { ready { close { onSave(it) } } }, Modifier.fillMaxWidth(), voice = ButtonVoice.PRIMARY, block = true)
            if (item != null) {
                SheetActs(
                    listOf(Act("خریدمش", ActGlyph.CHECK) { ready { buying = true } }),
                    "حذف از فهرست",
                    onDelete = { close(onDelete) },
                )
            }
            Spacer(Modifier.height(Space.l))
        }
    }
}
