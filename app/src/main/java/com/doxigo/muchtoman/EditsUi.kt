package com.doxigo.muchtoman

import androidx.compose.foundation.background
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SheetState
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.toMutableStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * Slides a sheet away, then runs [then] — however the slide ends. A back press or a scrim tap
 * in those ~250 ms starts the sheet's own hide, which cancels this one, and a save queued behind
 * it in the same coroutine was dropped with the sheet. Every sheet's `close` comes through here.
 */
@OptIn(ExperimentalMaterial3Api::class)
internal fun CoroutineScope.hideThen(sheetState: SheetState, then: () -> Unit) {
    launch { sheetState.hide() }.invokeOnCompletion { then() }
}

/**
 * [hideThen] for a sheet with a [SheetGuard]: this is the sheet's own answer, which a gesture's
 * question must not stand in front of — `hide()` asks the guard like any gesture does.
 */
@OptIn(ExperimentalMaterial3Api::class)
internal fun CoroutineScope.hideThen(sheetState: SheetState, guard: SheetGuard, then: () -> Unit) {
    guard.leaving = true
    hideThen(sheetState, then)
}

/** A Rial figure as the amount field holds it: in her unit ([showRial]); in Toman, a tenth only when there is one. */
internal fun rialToField(rial: Long): String = when {
    showRial -> rial.toString()
    rial % 10 == 0L -> (rial / 10).toString()
    else -> "${rial / 10}.${rial % 10}"
}

/**
 * «ویرایش تراکنش» — which way the money went, the figure, the day, and in a household whose
 * spending it was.
 *
 * Nothing is saved until she says so, and what she leaves alone is not written at all: a sheet
 * opened to fix the day must not pin the figure it happened to show. On a message's row the one
 * line under the fields says what the correction does *not* touch — the account's balance is the
 * bank's own مانده, and a figure she fixed here must not quietly disagree with it unannounced.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun EditTxnSheet(
    entry: LedgerEntry,
    members: List<FamilyMember>,
    onSave: (rial: Long?, day: Long?, memberId: String?, direction: String?) -> Unit,
    onRevert: (() -> Unit)?,
    onDismiss: () -> Unit,
) {
    val guard = remember { SheetGuard() }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = guard::allows)
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, guard, then)

    val txn = entry.txn
    val today = remember { tehranDay(System.currentTimeMillis()) }
    var amount by rememberSaveable(txn.ref) { mutableStateOf(txn.amountRial?.let(::rialToField).orEmpty()) }
    var day by rememberSaveable(txn.ref) { mutableLongStateOf(txn.day) }
    var member by rememberSaveable(txn.ref) { mutableStateOf(entry.ownerMemberId) }
    // Null on a row whose message named no direction: neither side is lit until she picks one.
    var outgoing by rememberSaveable(txn.ref) { mutableStateOf(txn.direction?.let { it == "out" }) }
    val rial = remember(amount) { tomanFieldToRial(amount) }
    val focus = LocalFocusManager.current

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        guard = guard,
        dirty = changedSinceOpen(amount, day, member, outgoing),
    ) {
        Column(
            Modifier
                .nestedScroll(SheetFlingGuard)
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.l),
        ) {
            SheetTitle("ویرایش تراکنش")

            // A bank's wording is a guess at which way its money went, and this is where a deposit
            // read as a spend is put right — in the words «نوع» shows on the transaction page.
            SheetLabel("برداشت بود یا واریز؟")
            SegmentedChoice(
                options = listOf<Boolean?>(true, false),
                selected = outgoing,
                label = { if (it == true) "برداشت" else "واریز" },
                onSelect = { outgoing = it },
            )

            SheetLabel("چقدر، به $moneyUnit")
            AmountField(
                value = amount,
                onValueChange = { amount = it },
                description = "مبلغ به $moneyUnit",
                error = when {
                    rial != null -> null
                    // The row the message named no figure for: the field is empty because the bank
                    // left it out, not because she typed something wrong.
                    amount.isBlank() && txn.amountRial == null -> "پیامک مبلغ رو نگفته؛ خودت بنویسش."
                    else -> "مبلغ رو فقط با عدد بنویس."
                },
                support = rial?.let { faWordsToman(tomanOf(it)) },
            )

            SheetLabel("کِی؟")
            DayStepper(day, today) { day = it }

            if (members.size > 1) {
                SheetLabel("خرج کی بود؟")
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(Space.s),
                    verticalArrangement = Arrangement.spacedBy(Space.s),
                ) {
                    members.forEach { m ->
                        Chip(m.name, m.id == member, lead = { MemberFace(m.name, m.avatar, size = 24.dp) }) { member = m.id }
                    }
                }
            }

            if (txn.ref.startsWith("s:")) {
                Spacer(Modifier.height(Space.l))
                Text(
                    "گزارش‌ها و بودجه‌ها با عدد تو حساب می‌شن؛ موجودی حساب همون مانده‌ای می‌مونه که بانک گفته.",
                    fontSize = 13.sp,
                    lineHeight = 22.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            Spacer(Modifier.height(Space.xl))
            PillButton(
                "ذخیره",
                {
                    // Never greyed: the field already says what is wrong with the figure, and the
                    // tap takes the keyboard off those words.
                    focus.clearFocus()
                    val clean = rial ?: return@PillButton
                    close {
                        onSave(
                            clean.takeIf { it != txn.amountRial },
                            day.takeIf { it != txn.day },
                            member.takeIf { it != entry.ownerMemberId && members.size > 1 },
                            outgoing?.let { if (it) "out" else "in" }?.takeIf { it != txn.direction },
                        )
                        onDismiss()
                    }
                },
                voice = ButtonVoice.PRIMARY,
                block = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(Space.s))
            PillButton("انصراف", { close(onDismiss) }, block = true, modifier = Modifier.fillMaxWidth())
            // An act on the row, not a third answer to the form: after the two that are.
            SheetActs(
                listOfNotNull(
                    onRevert?.let {
                        Act(
                            if (txn.ref.startsWith("s:")) "برگردون به همونی که پیامک گفته" else "برگردون به همونی که اول نوشتی",
                            ActGlyph.REFRESH,
                            door = false,
                        ) { close { it(); onDismiss() } }
                    },
                ),
            )
        }
    }
}

/** A typed list that outlives the lock (AppScreens' `unlocked`): saved as a plain list, restored live. */
private fun <T> draftListSaver() = listSaver<SnapshotStateList<T>, T>(
    save = { it.toList() },
    restore = { it.toMutableStateList() },
)

/**
 * «تقسیم بین دسته‌ها» — one payment, several things bought.
 *
 * The first part takes whatever the others leave, so the parts always add up to the row and
 * there is no remainder to reconcile: she types what the شیرینی cost and the rest stays خواربار.
 * The first part's category is the row's own to start with, because that is what she has already
 * said most of it was.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SplitSheet(
    entry: LedgerEntry,
    categories: List<Category>,
    categoryUse: Map<String, Double>,
    onSave: (List<Pair<String, Long>>) -> Unit,
    onDismiss: () -> Unit,
) {
    val guard = remember { SheetGuard() }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = guard::allows)
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) = scope.hideThen(sheetState, guard, then)

    val total = entry.txn.amountRial ?: 0L
    val choices = remember(categories, categoryUse) {
        categoryChoices(categories, entry.txn.direction, categoryUse).filter { it.id != CAT_TRANSFER }
    }
    val names = remember(categories) { categories.associate { it.id to it.nameFa } }
    // The first part's figure is never typed, so it is never stored here — see [firstRial].
    val ids = rememberSaveable(entry.txn.ref, saver = draftListSaver()) {
        mutableStateListOf<String?>().apply {
            if (entry.split.isNotEmpty()) addAll(entry.split.map { it.categoryId })
            else addAll(listOf(entry.categoryId.takeIf { it != CAT_UNCATEGORISED }, null))
        }
    }
    val amounts = rememberSaveable(entry.txn.ref, saver = draftListSaver()) {
        mutableStateListOf<String>().apply {
            if (entry.split.isNotEmpty()) addAll(entry.split.map { rialToField(it.rial) })
            else addAll(listOf("", ""))
        }
    }
    var picking by rememberSaveable(entry.txn.ref) { mutableStateOf<Int?>(null) }
    // Raised by a save tap: a part with no category or no figure is only wrong once she has asked
    // for the split to be saved — until then it is just not filled in yet.
    var missing by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current

    val rest = (1 until amounts.size).map { tomanFieldToRial(amounts[it]) }
    val firstRial = total - rest.sumOf { it ?: 0L }
    val chosen = ids.filterNotNull()
    val complete = ids.all { it != null } && chosen.toSet().size == chosen.size &&
        rest.all { it != null } && firstRial > 0

    AppSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        shape = RoundedCornerShape(topStart = Radius.sheet, topEnd = Radius.sheet),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        guard = guard,
        dirty = changedSinceOpen(ids.toList(), amounts.toList()),
    ) {
        Column(
            Modifier
                .nestedScroll(SheetFlingGuard)
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.xl)
                .padding(bottom = Space.l),
        ) {
            SheetTitle("تقسیم بین دسته‌ها")
            Spacer(Modifier.height(Space.xs))
            // Exact, not compact: she is reconciling a receipt, and «۶ میلیون» over parts that
            // add to ۶٬۰۱۲٬۰۰۰ would read as a split that does not add up.
            Text(
                bidi("کل تراکنش ${faNumber(shownOf(tomanOf(total)))} $moneyUnit"),
                fontSize = 14.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(Space.m))

            ids.indices.forEach { i ->
                if (i > 0) PartDivider()
                val over = i == 0 && firstRial <= 0
                Row(Modifier.fillMaxWidth().padding(vertical = Space.xs), verticalAlignment = Alignment.CenterVertically) {
                    SplitPartHead(
                        nameFa = ids[i]?.let { names[it] },
                        sub = when {
                            over -> "بخش‌های دیگه از کل تراکنش بیشتر شدن."
                            missing && ids[i] == null -> "دسته‌اش رو انتخاب کن."
                            i == 0 -> "باقی مبلغ"
                            else -> null
                        },
                        error = over || (missing && ids[i] == null),
                        open = picking == i,
                        modifier = Modifier.weight(1f),
                    ) { picking = if (picking == i) null else i }
                    if (i == 0 && !over) {
                        Text(
                            faNumber(shownOf(tomanOf(firstRial))),
                            style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.Bold),
                            fontSize = 15.sp,
                            modifier = Modifier.padding(start = Space.s, end = Space.xs),
                        )
                    }
                    if (i > 0 && ids.size > 2) {
                        Spacer(Modifier.width(Space.s))
                        PillButton("حذف", {
                            ids.removeAt(i); amounts.removeAt(i); picking = null
                        }, voice = ButtonVoice.DANGER)
                    }
                }
                if (picking == i) {
                    Spacer(Modifier.height(Space.s))
                    CategoryGrid(
                        choices = choices.filter { it.id == ids[i] || it.id !in chosen },
                        selectedId = ids[i],
                        onPick = { ids[i] = it.id; picking = null },
                        selectedLabel = "انتخاب‌شده",
                    )
                    Spacer(Modifier.height(Space.s))
                }
                if (i > 0) {
                    val parsed = rest[i - 1]
                    val blank = amounts[i].isBlank()
                    AmountField(
                        value = amounts[i],
                        onValueChange = { amounts[i] = it },
                        label = "چقدر، به $moneyUnit",
                        error = when {
                            blank && missing -> "مبلغش رو بنویس."
                            // A figure it cannot read holds the save back, so it has to say so.
                            parsed == null && !blank -> "مبلغ رو فقط با عدد بنویس."
                            else -> null
                        },
                        support = parsed?.let { faWordsToman(tomanOf(it)).orEmpty() },
                        modifier = Modifier.padding(start = PartInset),
                    )
                }
            }

            if (ids.size < MAX_SPLIT_PARTS) {
                PartDivider()
                // The grid opens with the part: a category is the first thing a new part needs.
                AddPartRow { ids.add(null); amounts.add(""); picking = ids.lastIndex }
            }

            Spacer(Modifier.height(Space.xl))
            PillButton(
                "ذخیره تقسیم",
                {
                    // Never greyed: a tap that cannot save marks every part still missing something,
                    // with the keyboard out of the way of the words.
                    focus.clearFocus()
                    missing = true
                    if (!complete) return@PillButton
                    val parts = ids.mapIndexed { i, id ->
                        id!! to if (i == 0) firstRial else rest[i - 1]!!
                    }
                    close { onSave(parts); onDismiss() }
                },
                voice = ButtonVoice.PRIMARY,
                block = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(Space.s))
            PillButton("انصراف", { close(onDismiss) }, block = true, modifier = Modifier.fillMaxWidth())
            SheetActs(
                listOfNotNull(
                    Act("یکی‌اش کن", ActGlyph.MERGE, door = false) { close { onSave(emptyList()); onDismiss() } }
                        .takeIf { entry.split.isNotEmpty() },
                ),
            )
        }
    }
}

/** Where a part's text starts — past the row's own inset, the disc and the gap after it. */
private val PartInset = Space.xs + 44.dp + Space.m

/** Between two parts, from where the text starts: the discs stay one column. */
@Composable
private fun PartDivider() {
    HorizontalDivider(
        color = MaterialTheme.colorScheme.outlineVariant,
        modifier = Modifier.padding(start = PartInset, top = Space.s, bottom = Space.s),
    )
}

/**
 * A part's head in the anatomy دفتر gives the row it becomes — the category's disc, its name — so
 * the sheet already shows the rows a save will list. Unchosen, it is the grey dots of a row still
 * waiting. Disc and name are one target that opens the grid under it, and the chevron says so.
 */
@Composable
private fun SplitPartHead(
    nameFa: String?,
    sub: String?,
    error: Boolean,
    open: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val turn by animateFloatAsState(if (open) 180f else 0f, Motion.settle(), label = "chevron")
    Row(
        modifier
            .clip(RoundedCornerShape(Radius.field))
            .clickable(role = Role.Button, onClickLabel = if (open) "بستن دسته‌ها" else "انتخاب دسته", onClick = onClick)
            .padding(Space.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CategoryDisc(nameFa ?: "دسته‌بندی نشده")
        Spacer(Modifier.width(Space.m))
        Column(Modifier.weight(1f)) {
            // The chevron rides the name's own line, so a two-line sentence under it cannot push
            // it away from the word it belongs to.
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    nameFa ?: "انتخاب دسته",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (nameFa == null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                Icon(
                    Icons.Rounded.KeyboardArrowDown,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = Space.xs).size(20.dp).rotate(turn),
                )
            }
            if (sub != null) {
                Text(
                    sub,
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                    color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 2.dp).semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
        }
    }
}

/** The way to one more part, in the grid's own «add» voice: a `primary` plus on its wash. */
@Composable
private fun AddPartRow(onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(vertical = Space.xs)
            .clip(RoundedCornerShape(Radius.field))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(Space.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(44.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary.copy(alpha = 0.14f)),
            contentAlignment = Alignment.Center,
        ) { PlusMark(MaterialTheme.colorScheme.primary, size = 18.dp) }
        Spacer(Modifier.width(Space.m))
        Text("یه بخش دیگه", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
    }
}

/** The parts of a split row, as the transaction page lists them under its category. */
@Composable
internal fun SplitPanel(split: List<SplitPart>) {
    Column(Modifier.panel()) {
        split.forEach { part ->
            Row(
                Modifier.fillMaxWidth().padding(vertical = Space.xs),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CategoryIcon(part.categoryFa, categoryHue(part.categoryFa), size = 18.dp)
                Spacer(Modifier.width(Space.s))
                Text(
                    part.categoryFa,
                    fontSize = 14.sp,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    bidi("${faCompact(tomanOf(part.rial))} $moneyUnit"),
                    style = figureStyle(MaterialTheme.colorScheme.onSurface, FontWeight.Bold),
                    fontSize = 14.sp,
                )
            }
        }
    }
}

/**
 * The foot of a transaction's page: what can be done to the row, in the band تنظیمات speaks in.
 *
 * Down here because none of it is the page's job — the page is for reading a transaction and
 * filing it — and in a band because that is how this app already offers a short list of acts: a
 * mark on a disc, a name, where it stands, and the chevron to the sheet it opens. Grey discs,
 * because each acts on this row rather than leading anywhere (DESIGN.md: a green disc is a door).
 *
 * Delete is a button of its own, the bin beside the last row and never a row among them
 * ([BinPair]). Its two taps are the app's one two-tap — the first fills it red and puts what the
 * second will do in the row's place, in words and aloud.
 */
@Composable
internal fun TxnActs(
    entry: LedgerEntry,
    onEdit: (() -> Unit)?,
    onSplit: (() -> Unit)?,
    onDelete: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    Acts(
        listOfNotNull(
            onEdit?.let { Act("ویرایش تراکنش", ActGlyph.PENCIL, "اصلاح‌شده".takeIf { entry.edited }, onClick = it) },
            onSplit?.let {
                Act(
                    "تقسیم بین دسته‌ها", ActGlyph.SPLIT,
                    entry.split.takeIf { p -> p.isNotEmpty() }?.let { p -> "${faNumber(p.size.toDouble())} دسته" },
                    onClick = it,
                )
            },
        ),
        modifier,
        deleteKey = entry.txn.ref,
        onDelete = onDelete,
    )
}

/**
 * One thing that can be done with what a surface is about. A [door] opens a sheet or a step and
 * wears the chevron; an act that happens here and now («یکی‌اش کن») does not. An act that loses
 * something without being the delete («دوباره خوندن همه پیامک‌ها») is [armed]: the first tap only
 * turns its row into that consequence, the way [ArmedButton] turns a pill.
 */
internal class Act(
    val title: String,
    val glyph: ActGlyph,
    val value: String? = null,
    val door: Boolean = true,
    val armed: String? = null,
    val onClick: () -> Unit,
)

/**
 * What else can be done with the thing a page or a sheet is about, after its answer (DESIGN.md
 * § Actions): the acts as rows of one band, and the delete as a button of its own, the bin, beside
 * the last of them ([BinPair]) — the others keep their band just over it. With no row to stand
 * beside it stands alone at the far end and says its name ([BinButton]). Never a pill among pills,
 * never a row among rows: the one act that loses something is a different shape from everything
 * that does not. Nothing at all when there is neither.
 */
@Composable
internal fun Acts(
    acts: List<Act>,
    modifier: Modifier = Modifier,
    deleteKey: String = "",
    deleteLabel: String = "حذف این تراکنش",
    armedLabel: String = ARMED_FA,
    onDelete: (() -> Unit)? = null,
) {
    if (acts.isEmpty() && onDelete == null) return
    Column(modifier) {
        val band = if (onDelete == null) acts else acts.dropLast(1)
        band.forEachIndexed { i, act ->
            ActRow(act.title, act.glyph, bandShape(i, band.size), i < band.size - 1, act.onClick, act.value, act.door, act.armed)
        }
        if (onDelete == null) return@Column
        val last = acts.lastOrNull()
        if (last == null) {
            BinButton(rememberArmed(deleteKey), deleteLabel, armedLabel, onDelete, Modifier.align(Alignment.End))
        } else {
            if (band.isNotEmpty()) Spacer(Modifier.height(Space.s))
            BinPair(deleteLabel, onDelete, key = deleteKey, armedLabel = armedLabel) {
                ActRow(last.title, last.glyph, bandShape(0, 1), false, last.onClick, last.value, last.door, last.armed)
            }
        }
    }
}

/**
 * A sheet's acts: [Acts] under its commit, as close as the bin stands to its companion, so the
 * pills and the rows read as one foot. A [section]'s air over them instead where they follow the
 * sheet's content — a schedule, a list — and there is no pill to belong with.
 */
@Composable
internal fun SheetActs(
    acts: List<Act>,
    deleteLabel: String = "",
    deleteKey: String = "",
    onDelete: (() -> Unit)? = null,
    section: Boolean = false,
) {
    Acts(acts, Modifier.padding(top = if (section) Space.xxl else Space.m), deleteKey, deleteLabel, onDelete = onDelete)
}

internal const val ARMED_FA = "مطمئنی؟ برای حذف دوباره بزن"

/**
 * The delete's one place on every surface: the bin at the far end of the last wide thing in the
 * foot — an act row, or the save (or its way out) where there is no row — which narrows for it,
 * a gap between them. Just the [companion] when there is nothing to delete yet.
 *
 * The first tap takes the companion away and puts the question in its place, in words on the
 * delete's own ground, and fills the bin. Only the bin confirms, where the first tap found it: the
 * words are not a button, so a thumb that slipped off a save and reaches back for it stands the
 * delete down instead of confirming it ([rememberArmed]).
 */
@Composable
internal fun BinPair(
    label: String,
    onDelete: (() -> Unit)?,
    modifier: Modifier = Modifier,
    key: String = "",
    armedLabel: String = ARMED_FA,
    companion: @Composable () -> Unit,
) {
    if (onDelete == null) {
        Box(modifier) { companion() }
        return
    }
    val two = rememberArmed(key)
    Row(modifier.heightIn(min = BlockHeight).height(IntrinsicSize.Min)) {
        Box(Modifier.weight(1f).fillMaxHeight()) {
            if (two.on) {
                // Said by the bin itself (its live region), so not a second time from here.
                Box(
                    Modifier
                        .fillMaxSize()
                        .clip(RoundedCornerShape(Radius.group))
                        .background(dangerWash())
                        .padding(horizontal = Space.l, vertical = Space.s)
                        .clearAndSetSemantics {},
                    contentAlignment = Alignment.CenterStart,
                ) {
                    Text(
                        armedLabel,
                        fontSize = 16.sp,
                        lineHeight = 23.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            } else {
                companion()
            }
        }
        Spacer(Modifier.width(Space.m))
        BinButton(two, label, armedLabel, onDelete, Modifier.width(64.dp).fillMaxHeight(), words = false)
    }
}

/**
 * A band's ground and the disc on it. On a page the band is `surface`, one step off the paper; on
 * a sheet `surface` is all but the sheet's own ground, so the band is a panel's there and the disc
 * a wash of ink on it.
 */
@Composable
private fun actGround(): Color =
    if (LocalOnSheet.current) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.surface

@Composable
private fun actDisc(): Color =
    if (LocalOnSheet.current) inkWash() else MaterialTheme.colorScheme.surfaceContainerHighest

/**
 * One act in the band: [IndexRow]'s anatomy with the control's grey disc, at the height of the pill
 * that saves so the foot reads as one family. Its name wraps: a sentence cut off at «برگردون به
 * همونی که…» says nothing.
 */
@Composable
internal fun ActRow(
    title: String,
    glyph: ActGlyph,
    shape: Shape,
    divided: Boolean,
    onClick: () -> Unit,
    value: String? = null,
    door: Boolean = true,
    armed: String? = null,
) {
    val scheme = MaterialTheme.colorScheme
    val two = rememberArmed(armed)
    val on = armed != null && two.on
    val ink = if (on) scheme.onError else scheme.onSurface
    Box(Modifier.fillMaxWidth().clip(shape).background(if (on) scheme.error else actGround())) {
        Row(
            Modifier
                .then(
                    if (armed == null) Modifier
                    else Modifier.armedTarget().semantics { liveRegion = LiveRegionMode.Polite },
                )
                .clickable(role = Role.Button) { if (armed == null) onClick() else two.tap(onClick) }
                .heightIn(min = BlockHeight)
                .padding(horizontal = Space.m, vertical = Space.s),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.size(36.dp).clip(CircleShape).background(if (on) scheme.onError.copy(alpha = 0.16f) else actDisc()),
                contentAlignment = Alignment.Center,
            ) { ActIcon(glyph, ink, 20.dp) }
            Text(
                armed.takeIf { on } ?: title,
                fontSize = 16.sp,
                lineHeight = 23.sp,
                fontWeight = FontWeight.Bold,
                color = ink,
                modifier = Modifier.padding(horizontal = Space.m).weight(1f),
            )
            value?.let {
                Text(
                    it,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    modifier = Modifier.padding(start = Space.s),
                )
            }
            if (door) {
                Icon(
                    Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(20.dp),
                )
            }
        }
        if (divided) {
            HorizontalDivider(
                color = MaterialTheme.colorScheme.outlineVariant,
                modifier = Modifier.align(Alignment.BottomStart).padding(start = Space.m + 36.dp + Space.m),
            )
        }
    }
}

/**
 * The delete: a button of its own on the delete's own ground. Beside its companion ([BinPair]) it
 * is the bin alone, named for TalkBack; with nothing to stand beside ([words]) it says its name.
 * The first tap fills it with `error` and makes it the question — said aloud either way, and in
 * words beside it or inside it — and it stands down when she taps anything else or leaves it be
 * ([rememberArmed]). A bank's [armedLabel] says what the delete loses rather than only asking.
 */
@Composable
internal fun BinButton(
    two: Armed,
    label: String,
    armedLabel: String,
    onConfirmed: () -> Unit,
    modifier: Modifier = Modifier,
    words: Boolean = true,
) {
    val scheme = MaterialTheme.colorScheme
    val ground by animateColorAsState(
        if (two.on) scheme.error else dangerWash(), tween(Motion.fast, easing = Motion.enter), label = "binGround",
    )
    val ink by animateColorAsState(
        if (two.on) scheme.onError else scheme.error, tween(Motion.fast, easing = Motion.enter), label = "binInk",
    )
    val saying = if (two.on) armedLabel else label
    Row(
        modifier
            .heightIn(min = BlockHeight)
            .widthIn(min = 64.dp)
            .clip(RoundedCornerShape(Radius.group))
            .background(ground)
            .armedTarget()
            .clickable(role = Role.Button) { two.tap(onConfirmed) }
            .semantics {
                liveRegion = LiveRegionMode.Polite
                if (!words) contentDescription = saying
            }
            .padding(horizontal = if (words) Space.l else 0.dp, vertical = Space.s),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = if (words) Arrangement.spacedBy(Space.s) else Arrangement.Center,
    ) {
        ActIcon(ActGlyph.TRASH, ink, 20.dp)
        if (words) {
            Text(
                saying,
                fontSize = 15.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.Bold,
                color = ink,
                modifier = Modifier.weight(1f, fill = false),
            )
        }
    }
}
