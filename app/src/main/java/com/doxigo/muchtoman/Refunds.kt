package com.doxigo.muchtoman

import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.serialization.json.Json

internal fun isPurchase(entry: LedgerEntry) = editable(entry) && !entry.duplicate && !entry.transfer &&
    entry.txn.direction == "out" && (entry.txn.amountRial ?: 0) > 0

internal data class RefundView(
    val netRial: Long,
    val linked: List<LedgerEntry>,
    val available: List<LedgerEntry>,
)

// An incoming row can offset only one purchase. Recheck amounts after every edit or undo.
internal fun refundsFor(purchase: LedgerEntry, entries: List<LedgerEntry>, links: Map<String, String>): RefundView {
    require(isPurchase(purchase))
    val txn = purchase.txn
    var remaining = requireNotNull(txn.amountRial)
    val linked = mutableListOf<LedgerEntry>()
    val available = mutableListOf<LedgerEntry>()
    for (entry in entries) {
        val row = entry.txn
        val amount = row.amountRial ?: continue
        if (!editable(entry) || entry.transfer || entry.duplicate || row.direction != "in" || amount <= 0 ||
            row.day < txn.day || entry.ownerMemberId != purchase.ownerMemberId) continue
        when (links[row.ref]) {
            txn.ref -> {
                linked.add(entry)
                remaining = (remaining - amount).coerceAtLeast(0)
            }
            null -> available.add(entry)
        }
    }
    return RefundView(remaining, linked, available.filter { it.txn.amountRial!! <= remaining })
}

@Composable
internal fun RefundPanel(purchase: LedgerEntry, entries: List<LedgerEntry>, saved: String, onSave: (String) -> Unit) {
    var links by remember(purchase.txn.ref, saved) {
        mutableStateOf(runCatching { Json.decodeFromString<Map<String, String>>(saved) }.getOrDefault(emptyMap()))
    }
    var limit by remember(purchase.txn.ref) { mutableIntStateOf(0) }
    val view = remember(purchase, entries, links) { refundsFor(purchase, entries, links) }
    fun change(next: Map<String, String>) {
        links = next
        onSave(Json.encodeToString(next))
    }
    Column(Modifier.fillMaxWidth().padding(top = Space.m), verticalArrangement = Arrangement.spacedBy(Space.s)) {
        if (view.linked.isNotEmpty()) {
            Text("خرج خالص این خرید ${faNumber(shownOf(tomanOf(view.netRial)))} $moneyUnit")
            Text("فقط همین‌جا حساب می‌شه. گزارش‌ها و موجودی تغییر نمی‌کنن.")
        }
        for (entry in view.linked + view.available.take(limit)) {
            val row = entry.txn
            val linked = row.ref in links
            val what = row.merchant.ifBlank { entry.note }.ifBlank { entry.categoryFa }
            Text("${faDate(row.day)}  $what  ${faNumber(shownOf(tomanOf(row.amountRial!!)))} $moneyUnit")
            PillButton(if (linked) "برداشتن ارتباط" else "برای این خرید بود", {
                change(if (linked) links - row.ref else links + (row.ref to purchase.txn.ref))
            })
        }
        if (limit == 0 && view.netRial > 0) {
            PillButton("انتخاب واریزی برگشتی", { limit = 5 })
        } else if (limit > 0 && view.netRial > 0 && view.available.isEmpty()) {
            Text("واریزی مناسب پیدا نشد.")
        } else if (limit < view.available.size) {
            PillButton("بیشتر", { limit += 5 })
        }
    }
}
