package com.doxigo.muchtoman

data class BalanceDiscrepancy(val at: Long, val calculatedRial: Long, val reportedRial: Long)

private class RunningBalance(val floor: Long, var rial: Long?) {
    var lastAt = floor
    var moved = false
}

/** Newest first, before timeline filters. A bank statement closes one interval and starts the next. */
fun balanceDiscrepancies(
    entries: List<LedgerEntry>,
    anchors: List<BalanceAnchor>,
): Map<String, BalanceDiscrepancy> {
    val balances = HashMap<String, RunningBalance>()
    for (a in anchors) {
        if (!a.deleted && a.at >= (balances[a.accountId]?.floor ?: Long.MIN_VALUE)) {
            balances[a.accountId] = RunningBalance(a.at, a.balanceRial)
        }
    }
    val result = HashMap<String, BalanceDiscrepancy>()
    for (entry in entries.asReversed()) {
        val t = entry.txn
        if (entry.duplicate || t.sourceKind != "sms" || !t.ref.startsWith("s:")) continue
        val key = t.accountId
        val balance = balances.getOrPut(key) { RunningBalance(Long.MIN_VALUE, null) }
        if (t.at <= balance.floor) continue
        // Two independent messages stamped together have no reliable order.
        if (balance.lastAt == t.at) {
            result.remove(key)
            balance.rial = null
            continue
        }
        balance.lastAt = t.at
        val delta = t.signedRial
        if (delta != null) {
            balance.rial = balance.rial?.plus(delta)?.takeIf { it in -MAX_PLAUSIBLE_RIAL..MAX_PLAUSIBLE_RIAL }
            balance.moved = true
        } else if (t.direction != null || t.amountRial != null) {
            balance.rial = null
        }
        val reported = t.balanceRial ?: continue
        val expected = balance.rial
        if (balance.moved && expected != null && expected != reported) {
            result[key] = BalanceDiscrepancy(t.at, expected, reported)
        } else result.remove(key)
        balance.rial = reported
        balance.moved = false
    }
    return result
}

const val BALANCE_DISCREPANCY_FA = "مانده‌ی بانک با دفتر نمی‌خونه."

fun balanceExplanationFa(difference: BalanceDiscrepancy): String {
    val (at, calculated, reported) = difference
    val rial = showRial || calculated % 10L != 0L || reported % 10L != 0L
    fun amount(value: Long) = if (rial) "${faNumber(value.toDouble())} ریال" else "${faNumber((value / 10).toDouble())} تومان"
    return "طبق تراکنش‌های دفتر، مانده‌ی ${faDate(tehranDay(at))} باید ${amount(calculated)} می‌شد، " +
        "ولی بانک ${amount(reported)} اعلام کرد. ممکنه پیامکی جا افتاده باشه یا کارمزد جدا حساب شده باشه. موجودی رو با بانک چک کن."
}
