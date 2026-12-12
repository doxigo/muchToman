package com.doxigo.muchtoman

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

private fun figure(rial: Long?): String =
    if (rial == null) "نامشخص" else "${faCompact(tomanOf(rial), 2)} $moneyUnit"

@Composable
private fun Hint(words: String, warn: Boolean = false) =
    Text(words, color = if (warn) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 14.sp, lineHeight = 23.sp)

@Composable
private fun Group(title: String, content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(Radius.group), color = MaterialTheme.colorScheme.surface) {
        Column(Modifier.padding(Space.l), verticalArrangement = Arrangement.spacedBy(Space.m)) {
            Text(title, Modifier.semantics { heading() }, fontSize = 18.sp, fontWeight = FontWeight.Bold)
            content()
        }
    }
}

@Composable
private fun FigureRow(name: String, rial: Long?) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.s)) {
        Text(name, Modifier.weight(1f), fontSize = 14.sp)
        Text(figure(rial), Modifier.weight(1f, fill = false), fontWeight = FontWeight.Bold, fontSize = 15.sp)
    }
}

@Composable
private fun NameField(label: String, text: String, onChange: (String) -> Unit) {
    OutlinedTextField(text, { onChange(it.take(32)) }, Modifier.fillMaxWidth(), label = { Text(label) },
        shape = RoundedCornerShape(Radius.field), singleLine = true)
}

@Composable
private fun PriceField(label: String, value: String, change: (String) -> Unit) {
    AmountField(value, change, label = "$label ($moneyUnit)", support = tomanFieldToRial(value)?.let { faWordsToman(tomanOf(it)) })
}

@Composable
private fun RateWarning(state: UiState) {
    if (System.currentTimeMillis() - state.rates.updatedAt > DAY_MS || state.rates.staleIds.isNotEmpty()) {
        Hint("بعضی نرخ‌ها ممکنه قدیمی باشن. مبلغ‌های وابسته به نرخ رو بررسی کن.", true)
    }
}

@Composable
internal fun AnalysisScreen(
    state: UiState, mode: ReportMode, bottom: Dp, onEntry: ((LedgerEntry) -> Unit)?, back: () -> Unit,
) {
    BackHandler(onBack = back)
    val context = LocalContext.current
    val store = remember(context) { Store(context) }
    val today = rememberTehranDay()
    var settings by remember(today) { mutableStateOf(analysisSettings(store.analysisSettings, today)) }
    val save: (AnalysisSettings) -> Unit = {
        store.analysisSettings = Json.encodeToString(it)
        settings = it
    }
    val pages = listOf("۳۰ روز بعد", "قدرت خرید", "خرج‌ها")
    var tab by rememberSaveable { mutableIntStateOf(if (mode == ReportMode.ASSETS) 1 else 0) }
    Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxSize()) {
        Column(
            Modifier.fillMaxSize().statusBarsPadding().verticalScroll(rememberScrollState())
                .padding(horizontal = Space.xl).padding(bottom = bottom + Space.xxl),
            verticalArrangement = Arrangement.spacedBy(Space.l),
        ) {
            PageHead("بررسی پولم", back)
            if (reportModes.size > 1) SegmentedChoice(pages.indices.toList(), tab, { pages[it] }, { tab = it })
            if (tab != 2) RateWarning(state)
            when (tab) {
                0 -> Forecast(state, today, settings, save)
                1 -> WealthDetails(state, settings, save)
                else -> Signals(state, today, onEntry)
            }
        }
    }
}

private data class Projection(val cash: Long?, val events: List<CashEvent>, val checkBanks: Boolean)

@Composable
private fun projection(state: UiState, today: Long, settings: AnalysisSettings): Projection {
    val accounts = countedBankAccounts(state.bankAccounts, state.smsEnabled, state.notified).filterNot { it.bank in state.disabledBanks }
    val cash = availableCash(state.listHoldings, accounts.any { it.anchored })
    val events = remember(today, state.ledger, settings.income) {
        forecastEvents(today, state.ledger.installments, state.ledger.cheques, settings.income)
    }
    return Projection(cash, events, accounts.any { !it.trusted || bankStaleDays(it, false, System.currentTimeMillis()) != null })
}

@Composable
private fun ProjectionNotes(projection: Projection) {
    val missing = projection.events.filter { it.rial == null }.joinToString("، ") { it.name }
    if (projection.cash == null) Hint("اول پول نقد یا موجودی حسابت رو توی دارایی ثبت کن.")
    if (projection.checkBanks) {
        Hint("موجودی بعضی حساب‌ها نیاز به بررسی داره. حساب بدون موجودی اولیه توی جمع نیومده.", true)
    }
    if (missing.isNotEmpty()) Hint("نرخ $missing رو نداریم. مانده از سررسیدش به بعد مشخص نیست.", true)
    Hint("ماندهٔ آخر هر روز، فقط با قسط‌ها، خرج‌های ثابت، چک‌ها و درآمدی که اینجا می‌نویسی. عقب‌افتاده‌ها برای امروز حساب شدن. خرج روزمره حساب نشده.")
    Hint("جمع نقد و حساب‌هاست. موجودی حساب هر چک رو جدا چک کن. قسط ارزی یا طلا با نرخ فعلی حساب شده.")
}

@Composable
private fun Forecast(state: UiState, today: Long, settings: AnalysisSettings, save: (AnalysisSettings) -> Unit) {
    val projection = projection(state, today, settings)
    val (cash, events) = projection
    val days = cashForecast(today, cash, events)
    val first = days.firstOrNull { (it.balance ?: 0) < 0 }
    var all by rememberSaveable { mutableStateOf(false) }
    Group("تا ${faDayMonth(today + 29, today)} چقدر می‌مونه؟") {
        Text(figure(days.last().balance), fontWeight = FontWeight.Black, fontSize = 26.sp)
        FigureRow("نقد و حساب‌ها", cash)
        if (first != null) Hint("اولین کسری در ${faDayMonth(first.day, today)}، ${figure(-first.balance!!)}", true)
        val points = days.mapNotNull { d -> d.balance?.let { d.day to it.toDouble() } }
        if (points.size > 1) HistoryChart(points, MaterialTheme.colorScheme.primary, Modifier.fillMaxWidth().height(108.dp))
        ProjectionNotes(projection)
    }
    IncomeForm(today, settings, save)
    Purchase(state, cash, today, events)
    Group("ماندهٔ روزانه") {
        if (events.isEmpty()) Hint("برای این ۳۰ روز هنوز پرداخت یا درآمدی ثبت نشده.")
        PillButton(if (all) "فقط روزهای تراکنش" else "هر ۳۰ روز", { all = !all })
        for (day in days) if (all || day.events.isNotEmpty()) {
            FigureRow(faDayMonth(day.day, today), day.balance)
            for (event in day.events) Hint("${event.name}، ${figure(event.rial)}")
        }
    }
}

@Composable
private fun IncomeForm(today: Long, settings: AnalysisSettings, save: (AnalysisSettings) -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var text by rememberSaveable { mutableStateOf("") }
    var day by rememberSaveable(today) { mutableLongStateOf(today) }
    var error by rememberSaveable { mutableStateOf(false) }
    Group("چه پولی قراره برسه؟") {
        for ((i, item) in settings.income.withIndex()) {
            FigureRow("${item.name}، ${faDayMonth(item.day, today)}", item.rial)
            ArmedButton("حذف", "برای حذف دوباره بزن", { save(settings.copy(income = settings.income.filterIndexed { j, _ -> j != i })) }, key = item)
        }
        Hint("فقط برای پیش‌بینیه و توی دفتر نمیاد. وقتی پول رسید از این فهرست حذفش کن.")
        NameField("اسم درآمد", name) { name = it }
        PriceField("مبلغ", text) { text = it }
        ChipChoice((today..today + 29).toList(), day, { if (it == today) "امروز" else faDayMonth(it, today) },
            { day = it }, Modifier.horizontalScroll(rememberScrollState()))
        if (error) Hint("اسم و مبلغ درست رو بنویس.", true)
        PillButton("افزودن درآمد", {
            val rial = tomanFieldToRial(text)
            error = name.isBlank() || rial == null
            if (!error && rial != null) {
                save(settings.copy(income = settings.income + ExpectedIncome(name.trim(), day, rial)))
                name = ""; text = ""; day = today
            }
        }, voice = ButtonVoice.PRIMARY)
    }
}

@Composable
private fun Purchase(state: UiState, cash: Long?, today: Long, events: List<CashEvent>) {
    var chosen by rememberSaveable { mutableStateOf("") }
    Group("اگه امروز بخرمش چی؟") {
        val wanted = state.wanted
        if (wanted.isEmpty()) {
            Hint("اول توی آینده، چیزی به «می‌خوام بخرم» اضافه کن.")
            return@Group
        }
        val pick = wanted.find { it.id == chosen } ?: wanted.first()
        ChipChoice(wanted, pick, { it.nameOr(resolveType(it.typeId, state.coins, state.stocks).fa) },
            { chosen = it.id }, Modifier.horizontalScroll(rememberScrollState()))
        PurchaseImpact(state, pick, cash, today, events)
    }
}

@Composable
internal fun PurchasePreview(state: UiState, draft: Wanted, today: Long) {
    val context = LocalContext.current
    val settings = remember(context, today) { analysisSettings(Store(context).analysisSettings, today) }
    val projection = projection(state, today, settings)
    Group("اثر خرید روی پولم") {
        RateWarning(state)
        PurchaseImpact(state, draft, projection.cash, today, projection.events)
        ProjectionNotes(projection)
    }
}

@Composable
private fun PurchaseImpact(state: UiState, pick: Wanted, cash: Long?, today: Long, events: List<CashEvent>) {
    val cost = state.effective[pick.typeId]?.let { pick.amount * it }
        ?.takeIf { it.isFinite() && it * 10 in 1.0..MAX_PLAUSIBLE_RIAL.toDouble() }?.let(::csvRial)
    if (cost == null) {
        Hint("قیمت معتبر نداریم. خرید رو حساب نکردیم.", true)
        return
    }
    val left = cash?.minus(cost)
    val days = cashForecast(today, left, events)
    FigureRow("قیمت خرید", cost)
    FigureRow("نقد بعد از خرید", left)
    FigureRow("ماندهٔ روز سی‌ام", days.last().balance)
    val first = days.firstOrNull { (it.balance ?: 0) < 0 }
    if (left != null && left < 0) Hint("برای خرید ${figure(-left)} کم داری.", true)
    else if (first != null) Hint("اولین کسری در ${faDayMonth(first.day, today)}، ${figure(-first.balance!!)}", true)
    else if (days.last().balance != null) Hint("با همین برنامه، آخر هیچ روزی کسری نداری.")
    for (g in state.ledger.goals) {
        FigureRow("تا هدف ${g.goal.nameFa} بعد از خرید", simulatedGap(g.currentRial, g.targetRial, cost))
    }
    Hint("فقط یه فرضه. اگه خرید رو خرج حساب کنی، از پس‌انداز هر هدف جدا کم می‌شه. چیزی توی دفتر یا دارایی عوض نمی‌شه.")
}

@Composable
private fun WealthDetails(state: UiState, settings: AnalysisSettings, save: (AnalysisSettings) -> Unit) {
    val today = System.currentTimeMillis() / DAY_MS
    val wealth = state.history.filterKeys { it in (today - 30) until today }
    val from = wealth.keys.minOrNull() ?: today - 30
    val past = state.assetRates + ("usd" to state.rateHistory)
    val change = remember(state, from, today) {
        wealth[from]?.let { explainPortfolio(from, today, it, state.totals, state.listHoldings, state.effective, past, state.ledger.entries) }
    }
    if (change == null) {
        Group("تغییر دارایی") { Hint("برای مقایسه، دست‌کم دو روز دارایی با نرخ کامل لازمه.") }
    } else Group("از ${faDate(from)} تا امروز") {
        FigureRow("تغییر کل دارایی", change.change)
        FigureRow("اثر تقریبی نرخ‌ها", change.market)
        if (reportModes.size > 1) {
            FigureRow("واریزهای ثبت‌شده", change.deposits)
            FigureRow("برداشت‌های ثبت‌شده", change.withdrawals)
            FigureRow("باقی تغییرات", change.difference)
            Hint("فقط ردیف‌های خودت توی دفتر، بدون انتقال بین حساب‌ها و تکراری‌ها. تغییر مقدار دارایی و تراکنش ثبت‌نشده می‌تونه باعث اختلاف بشه.")
        }
        Hint("برای اثر نرخ، مقدار امروز هر دارایی رو با نرخ اول بازه مقایسه کردیم. مقدار گذشته رو نداریم، پس این سود و زیان قطعی نیست.")
        if (change.market == null) Hint("برای بعضی دارایی‌ها نرخ اول یا آخر بازه رو نداریم.", true)
    }
    val series = settings.units.associateWith { id ->
        past[id].orEmpty() + (state.effective[id]?.let { mapOf(today to it) } ?: emptyMap())
    }
    val points = if (change?.change == null) emptyList() else purchasingPower(wealth + (today to state.totals.toman), series, settings.units, settings.goods)
    Group("قدرت خرید من") {
        Hint("هر مورد توی سبد سهم برابر داره. نمودار می‌گه نسبت به اول بازه چقدر بیشتر یا کمتر از همین سبد می‌تونی بخری.")
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Space.s)) {
            for ((id, title) in basketChoices) {
                val on = id in settings.units
                Chip(title, on, role = Role.Checkbox) {
                    save(settings.copy(units = if (on) settings.units - id else settings.units + id))
                }
            }
        }
        if (settings.units.isEmpty() && settings.goods.isEmpty()) Hint("دست‌کم یه مورد انتخاب کن.")
        else if (points.size < 2 || points.last().first != today) Hint("نرخ سبد یا ارزش دارایی برای مقایسه کامل نیست.")
        else {
            val real = points.last().second
            Text(when {
                real > 0 -> "${faHeld(real, 1)}٪ بیشتر"
                real < 0 -> "${faHeld(-real, 1)}٪ کمتر"
                else -> "بدون تغییر"
            }, fontSize = 24.sp, fontWeight = FontWeight.Bold)
            HistoryChart(points, MaterialTheme.colorScheme.primary, Modifier.fillMaxWidth().height(108.dp))
            Hint("از ${faDayMonth(from, today)} تا امروز، فقط روزهایی که نرخ سبد کامل بوده.")
        }
    }
    GoodsForm(settings, from, today, save)
}

@Composable
private fun GoodsForm(settings: AnalysisSettings, from: Long, today: Long, save: (AnalysisSettings) -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var before by rememberSaveable { mutableStateOf("") }
    var now by rememberSaveable { mutableStateOf("") }
    var error by rememberSaveable { mutableStateOf(false) }
    Group("کالای روزمره") {
        Hint("قیمت یه مقدار ثابت، مثلاً یه کیلو برنج رو بنویس. تا وقتی قیمت تازه ندی، آخرین قیمت ثبت‌شده رو حساب می‌کنیم.")
        for (good in settings.goods) {
            FigureRow(good.name, good.price(today))
            Row(horizontalArrangement = Arrangement.spacedBy(Space.s)) {
                PillButton("ویرایش", {
                    name = good.name
                    before = good.price(from)?.let(::rialToField).orEmpty()
                    now = good.price(today)?.let(::rialToField).orEmpty()
                })
                ArmedButton("حذف", "برای حذف دوباره بزن", { save(settings.copy(goods = settings.goods - good)) }, key = good)
            }
        }
        NameField("اسم کالا", name) { name = it }
        PriceField("قیمت ${faDate(from)}", before) { before = it }
        PriceField("قیمت امروز", now) { now = it }
        if (error) Hint("اسم کالا و هر دو قیمت رو بنویس.", true)
        PillButton("ثبت قیمت", {
            val start = tomanFieldToRial(before)
            val end = tomanFieldToRial(now)
            error = name.isBlank() || start == null || end == null
            if (!error && start != null && end != null) {
                save(settings.withPrice(name.trim(), from, start, today, end))
                name = ""; before = ""; now = ""
            }
        }, voice = ButtonVoice.PRIMARY)
    }
}

@Composable
private fun Signals(state: UiState, today: Long, open: ((LedgerEntry) -> Unit)?) {
    val signals = remember(state.ledger, state.reportExcluded, today) {
        spendingSignals(state.ledger.entries, today, state.reportExcluded)
    }
    Group("کدوم خرج بیشتر شده؟") {
        Hint("۳۰ روز اخیر در برابر ۳۰ روز قبلش، فقط خرج‌های خودت توی گزارش. دست‌کم دو خرید و ۵۰٪ افزایش.")
        if (signals.jumps.isEmpty()) Hint("با داده‌های فعلی افزایشی با این شرایط پیدا نکردیم.")
        for (jump in signals.jumps) {
            FigureRow(jump.name, jump.now)
            Hint("دورهٔ قبل ${figure(jump.before)}، افزایش ${figure(jump.now - jump.before)}")
        }
    }
    Group("پرداخت‌های تکراری") {
        Hint("سه پرداخت آخر به یه فروشنده، تقریباً هر هفته یا هر ماه. اگه مبلغ‌ها تا ۲۰٪ فرق داشته باشن، شاید اشتراک باشه.")
        if (signals.repeats.isEmpty()) Hint("هنوز الگوی تکراری پیدا نکردیم.")
        for (r in signals.repeats) {
            Text(r.name, fontWeight = FontWeight.Bold)
            Hint(listOfNotNull(if (r.weekly) "هفتگی" else "ماهانه", if (r.steady) "اشتراک احتمالی" else null).joinToString("، "))
            for (entry in r.entries) {
                val label = "${faDayMonth(entry.txn.day, today)}، ${figure(entry.txn.amountRial)}"
                if (open != null) PillButton(label, { open(entry) }) else Hint(label)
            }
        }
    }
}
