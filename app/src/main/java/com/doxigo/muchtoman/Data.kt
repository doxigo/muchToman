package com.doxigo.muchtoman

import android.content.Context
import androidx.core.content.edit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import kotlin.math.abs

@Serializable
data class WalletOption(
    val network: String,
    val networkFa: String,
    val contract: String = "",
)

@Serializable
data class WalletLink(
    val network: String,
    val networkFa: String,
    val address: String,
    val contract: String = "",
    val updatedAt: Long = 0L,
)

/**
 * [excluded] keeps a rainy-day asset on the list but out of the total. [wallet] is absent on
 * every holding saved before automatic tracking existed, so old data remains manual.
 */
@Serializable
data class Holding(
    val typeId: String,
    val amount: Double,
    val excluded: Boolean = false,
    val wallet: WalletLink? = null,
    /**
     * Her own name for this one, where the asset's name is not enough to tell it apart —
     * "تتر شخصی" beside "تتر مشترک". Blank means the asset's own name, which is what every
     * holding saved before this field existed decodes to.
     */
    val label: String = "",
    /**
     * What tells two holdings of the same asset apart — two Tether accounts, one tracked from a
     * wallet and one typed in. Blank on everything saved before that was allowed, where the
     * asset id was the identity; [key], not this, is what anything else should compare.
     */
    val id: String = "",
    /**
     * What she paid for it, all of it, in Rial — her own statement, read only by the holding's sheet
     * (`Paid.kt`): not the total, the history, the widget, the reports or the family share. Null on
     * every holding saved before this existed, and whenever she leaves «چند خریدی؟» empty.
     */
    val paidRial: Long? = null,
    /** The Tehran day she bought it, so the gain can be read in that day's dollars. Null: not said. */
    val boughtOn: Long? = null,
    /**
     * How much of the asset [paidRial] bought — the amount on the sheet when she wrote it — so an
     * amount that moves later (a wallet read, a loan) is costed at the same average. Null covers
     * whatever the amount is, and always for a holding valued in Toman, whose amount is a valuation.
     */
    val paidFor: Double? = null,
    /**
     * Which car a «خودرو» is, when she picked it from the market's list: [amount] is then the market's
     * price, rewritten by each refresh as a wallet's balance is (`Cars.kt`). Null on every holding saved
     * before this existed and whenever she types the value herself.
     */
    val car: CarLink? = null,
) {
    /** What to print for this holding. Never blank: the asset's own name is the fallback. */
    fun nameOr(default: String): String = label.ifBlank { default }

    /** This one holding, for as long as it exists. Unique across the list. */
    val key: String get() = id.ifBlank { typeId }
}

/** A fresh [Holding.id]. Only ever called when she adds one, so uniqueness is all it owes. */
fun newHoldingId(): String = java.util.UUID.randomUUID().toString()

/**
 * A coin the Worker knows how to price, with its real name and logo. [name] is what she
 * reads (Persian where a Tehran exchange has one); [en] is the latin name it is also known
 * by, so the picker can be searched in either language. Empty on rates cached by an older
 * build — search just falls back to the Persian name and the ticker until the next fetch.
 */
@Serializable
data class Coin(
    val id: String,
    val name: String,
    val en: String = "",
    val icon: String = "",
    val wallets: List<WalletOption> = emptyList(),
)

/**
 * The newest tagged release the Worker could see. The app is sideloaded, so nothing updates it
 * on its own — this is the whole of how a new build gets mentioned to someone running an old one.
 *
 * [apk] is the Worker's own proxied copy of the file and is what the note opens; [url] is the
 * GitHub release page, and is the fallback for the run where the Worker found no APK to serve.
 * GitHub is routinely unreachable from Iran, so the page is the worse of the two links.
 */
@Serializable
data class Release(
    val name: String = "",
    val url: String = "",
    val apk: String = "",
    /**
     * What changed, in her own language, one short line at a time — written on the tag itself
     * and carried here by the Worker. Empty is an ordinary case, not a failure: a release cut
     * without a note still announces itself, and the sheet simply has nothing to list.
     */
    val notes: List<String> = emptyList(),
    val apkLite: String = "",
) {
    /** Whichever of the two she has the better chance of actually opening. */
    val downloadUrl: String get() = downloadUrlFor(BuildConfig.LITE)

    /**
     * The version rides along on the link. The Worker ignores it and serves the newest build
     * either way, but whatever opens the link on the phone keys its cache on the whole URL, and a
     * bare /download is the same URL for every release: a phone kept handing her 1.2.5 from it
     * long after 1.4.0 was out.
     */
    fun downloadUrlFor(lite: Boolean): String {
        val file = if (lite) apkLite else apk
        return if (file.isBlank()) url else "$file?v=${URLEncoder.encode(name, "UTF-8")}"
    }
}

/** Everything the Worker sends: Toman per one unit of each asset id, plus the coin catalogue. */
@Serializable
data class Rates(
    val updatedAt: Long = 0L,
    val toman: Map<String, Double> = emptyMap(),
    val coins: List<Coin> = emptyList(),
    val latest: Release? = null,
    /** Moment → the lines a note may carry — see `Quips.kt`. Null when the Worker sent none. */
    @Serializable(with = LenientQuips::class)
    val quips: Map<String, List<Quip>>? = null,
    /**
     * The Worker's ETag for the body these rates came from — a response header, not part of the
     * body. Kept inside the cached copy rather than beside it, so the two can never disagree:
     * clearing the rates clears the validator with them.
     */
    val etag: String? = null,
    val staleIds: Set<String> = emptySet(),
)

@Serializable
private data class WalletBalanceRequest(
    val network: String,
    val address: String,
    val contract: String = "",
)

@Serializable
data class WalletBalance(val amount: Double, val updatedAt: Long)

@Serializable
private data class WalletError(val code: String = "unavailable")

class WalletFetchException(val reason: String) : Exception(reason)

data class Totals(val toman: Double, val missing: List<String>)

/**
 * Pure so it can be tested without a device. Anything we have no rate for is left OUT of
 * the total and reported in [Totals.missing] — quietly counting it as zero would show her a
 * total that is wrong in the reassuring direction, which is the worst possible failure here.
 */
fun computeTotals(holdings: List<Holding>, rates: Map<String, Double>): Totals {
    var sum = 0.0
    val missing = mutableListOf<String>()
    for (h in holdings) {
        if (h.excluded) continue // set aside on purpose — not summed, and not "missing" either
        val rate = rates[h.typeId]
        val value = rate?.let { h.amount * it }
        val next = value?.let { sum + it }
        if (
            !h.amount.isFinite() ||
            rate == null ||
            !rate.isFinite() ||
            rate <= 0.0 ||
            value == null ||
            !value.isFinite() ||
            next == null ||
            !next.isFinite()
        ) {
            missing += h.typeId
        } else {
            sum = next
        }
    }
    return Totals(sum, missing)
}

/**
 * True when [latest] names a higher version than [current]. Numeric runs only, compared
 * component by component: "1.10" beats "1.9", which a string compare gets backwards, and a
 * missing component reads as zero so "1.2" and "1.2.0" are the same build. A suffix like
 * "-beta" is ignored rather than guessed at — a pre-release of what she already runs is not
 * an update worth a banner.
 */
fun isNewerVersion(latest: String, current: String): Boolean {
    fun parts(v: String) = v.split('.').map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
    val a = parts(latest)
    val b = parts(current)
    for (i in 0 until maxOf(a.size, b.size)) {
        val x = a.getOrElse(i) { 0 }
        val y = b.getOrElse(i) { 0 }
        if (x != y) return x > y
    }
    return false
}

const val DAY_MS = 86_400_000L

/** How many daily entries the history keeps — a year of chart plus margin. */
const val HISTORY_KEEP_DAYS = 400

/**
 * One remembered total per day, keyed by epoch day. Overwrites the same day, so the entry
 * converges to the day's last good total; prunes from the old end so the map never outgrows
 * a year of chart.
 */
fun recordDay(history: Map<Long, Double>, epochDay: Long, total: Double): Map<Long, Double> {
    val next = history + (epochDay to total)
    if (next.size <= HISTORY_KEEP_DAYS) return next
    return next.entries.sortedBy { it.key }.takeLast(HISTORY_KEEP_DAYS)
        .associate { it.key to it.value }
}

/**
 * The balances something still reads: every bank's while bank SMS is on, only Blu's while only its
 * app's notifications are, none while neither is. A balance nothing reads any more is frozen at its
 * last message, and a frozen figure must not sit in her total as if it were today's. The banks she
 * keeps by hand ([BankAccount.manual]) are read by her, so they count either way.
 */
fun countedBankAccounts(accounts: List<BankAccount>, smsEnabled: Boolean, notified: Boolean): List<BankAccount> =
    when {
        smsEnabled -> accounts
        notified -> accounts.filter { it.bank == Bank.BLU.name || it.manual }
        else -> accounts.filter { it.manual }
    }

/**
 * Whole days since a counted bank's figure last moved, once that is long enough to say so: null while
 * it is fresh, switched off or never anchored (neither is in her total), and for a bank she keeps by
 * hand.
 *
 * [QUIET_AFTER_DAYS], the quiet note's five, on purpose. The app already holds five days without a
 * spend to be worth asking about, and five days without one message from a bank it reads is the same
 * evidence at one bank's scale: either nothing moved, or the messages stopped reaching it (a new
 * sender number, a permission taken back), and only she can tell which. So the row states the fact
 * and leaves the judgement to her. A savings account that rarely moves reads as quiet too, which is
 * true; fixing its balance, even to the same figure, starts the count again, because
 * [BankAccount.updatedAt] is the newer of its last message and her last correction — and either way
 * no message has come in those days.
 *
 * Never for a bank she keeps by hand: nothing reads it, so silence says nothing about it, and «no
 * message» would be untrue of a bank that never sends one here. Its caption says «دستی» and when she
 * wrote the figure, as a holding she types does.
 */
fun bankStaleDays(account: BankAccount, off: Boolean, now: Long): Int? {
    if (off || !account.anchored || account.manual || account.updatedAt <= 0L) return null
    return ((now - account.updatedAt) / DAY_MS).toInt().takeIf { it >= QUIET_AFTER_DAYS }
}

/**
 * «۸ روزه پیامی ازش ندیدیم» — the quiet note's «۵ روزه خرجی ندیدیم», for one bank. «پیام», not
 * «پیامک»: Blu's may come as its app's notifications, and the PWA's as messages she pastes.
 */
fun bankStaleFa(days: Int): String = "${faNumber(days.toDouble())} روزه پیامی ازش ندیدیم"

/**
 * An account's caption, in the accounts sheet and on its own page, in parts: which of the bank's
 * accounts (two at one bank are two rows with one name), how fresh — [bankStaleFa] in place of the
 * age once it is stale, so the age is never said twice — and the state that keeps it out of the
 * total or makes it a figure to check.
 */
fun bankCaptionFa(account: BankAccount, off: Boolean, now: Long): List<String> = listOfNotNull(
    account.number.takeIf { it.isNotBlank() }?.let(::accountLabel)
        ?: account.mask.takeIf { it.isNotBlank() }?.let(::bidi),
    bankStaleDays(account, off, now)?.let(::bankStaleFa) ?: faAgo(account.updatedAt, now),
    when {
        off -> "خاموش"
        !account.anchored -> "توی جمع حساب نشده"
        account.inferred -> "نیاز به بررسی"
        // تنظیمات's word for it: nothing will move this figure but her.
        account.manual -> "دستی"
        else -> null
    },
)

/**
 * What the switch on a bank's page takes away. Since a switched-off bank also leaves the ledger, a
 * bank whose messages are read loses both; one she keeps by hand has no rows to lose, and the lite
 * edition keeps no ledger to lose them from.
 */
fun bankSwitchFa(balanceOnly: Boolean): String =
    if (balanceOnly) "خاموشش کنی، موجودیش توی جمع نمیاد."
    else "خاموشش کنی، نه موجودیش توی جمع میاد نه تراکنش‌هاش توی دفتر."

/**
 * The bank row's second line on دارایی. It names how many accounts are behind the figure and, when
 * any of them is still a guess or has gone quiet, says so there rather than only inside the sheet — a
 * number she has to open something to distrust is a number she will trust. [shown] is
 * [countedBankAccounts]: with SMS off the row stands for the banks she keeps by hand, and a frozen
 * one beside them would be counted here and not there.
 */
fun bankCountNoteFa(shown: List<BankAccount>, disabled: Set<String>, now: Long): String {
    val live = shown.filterNot { it.bank in disabled }
    val off = shown.size - live.size
    val quiet = live.count { bankStaleDays(it, off = false, now) != null }
    // Just "۴ حساب": the row is already titled حساب‌های بانکی, and the longer wording pushed the
    // warning off the end of a single line, which is the half it cannot afford to lose. «قدیمی» is the
    // hero's word for rates past their day («نرخ‌ها قدیمی‌ان»).
    val counted = "${faNumber(live.size.toDouble())} حساب"
    return when {
        live.any { !it.trusted } -> "$counted  •  نیاز به بررسی"
        quiet > 0 -> "$counted  •  ${faNumber(quiet.toDouble())} قدیمی"
        off > 0 -> "$counted  •  ${faNumber(off.toDouble())} خاموش"
        else -> counted
    }
}

/**
 * What the list actually shows: her own holdings, plus — once there is anything to show —
 * one row standing for every bank account, dropped in right after her cash so the تومان
 * section reads cash first, then bank. It is not persisted with the holdings: its amount
 * is not hers to type, and it must vanish the moment she stops reading messages.
 *
 * Pure and shared: the screen, the widget and the daily worker must all agree on what
 * "everything" is, and they can only do that by asking the same function.
 */
fun listHoldings(
    holdings: List<Holding>,
    smsEnabled: Boolean,
    bankAccounts: List<BankAccount>,
    disabledBanks: Set<String>,
    /** Whether Blu's app notifications are read — see [countedBankAccounts]. */
    notified: Boolean = false,
): List<Holding> {
    val counted = countedBankAccounts(bankAccounts, smsEnabled, notified)
    if (counted.isEmpty()) return holdings
    val bank = Holding(BANK_ID, bankTotal(counted, disabledBanks))
    val cash = holdings.indexOfFirst { it.typeId == TOMAN_ID }
    return if (cash < 0) listOf(bank) + holdings
    else holdings.take(cash + 1) + bank + holdings.drop(cash + 1)
}

/**
 * دارایی as this member shares it with the family: her holdings priced with this phone's rates,
 * then one line per bank balance. It mirrors the hero total's own rules — a set-aside holding
 * stays home, an unpriced one is left out rather than shared as zero, a switched-off bank is out
 * of her total and out of the share alike — with [familyExcluded] as the family-only veto on top.
 * Pure, so the sharing rules can be tested without a device.
 */
fun assetShareItems(
    holdings: List<Holding>,
    rates: Map<String, Double>,
    coins: List<Coin>,
    stocks: List<Stock>,
    smsEnabled: Boolean,
    bankAccounts: List<BankAccount>,
    disabledBanks: Set<String>,
    familyExcluded: Set<String>,
    notified: Boolean = false,
): List<AssetShareItem> {
    val own = holdings.filterNot { it.excluded }.mapNotNull { h ->
        val rate = rates[h.typeId] ?: return@mapNotNull null
        AssetShareItem(h.nameOr(resolveType(h.typeId, coins, stocks).fa), h.amount * rate)
    }
    val banks = countedBankAccounts(bankAccounts, smsEnabled, notified)
        .filter { it.anchored && it.bank !in disabledBanks && it.bank !in familyExcluded }
        .map { AssetShareItem(bankNameOf(it.bank), it.balance) }
    return safeAssetShareItems(own + banks)
}

/**
 * Builds before this one sent «بانک » in front of a name that already carries it («بانک بانک سامان»),
 * and a member on such a build keeps sending it. Folded where the row is read, so a stored or
 * freshly arrived line reads as the bank's own name either way.
 */
internal fun undoubledBankName(name: String): String {
    val rest = name.removePrefix("بانک ")
    return if (rest != name && Bank.entries.any { it.fa == rest }) rest else name
}

/**
 * Which bank a member's shared line is, from its name alone — the share carries a name and a
 * figure and nothing else ([AssetShareItem]), and a bank's line is sent under [Bank.fa] exactly
 * ([assetShareItems]). Compared as search does, so a ZWNJ or an Arabic ی from another keyboard
 * does not lose the logo. Never a guess: a name she chose herself matches nothing.
 */
internal fun sharedBankOf(name: String): Bank? {
    val key = searchKey(name)
    return Bank.entries.firstOrNull { searchKey(it.fa) == key }
}

/**
 * The catalogue asset a member's shared line names, the way [sharedBankOf] finds a bank: an
 * unlabelled holding is sent under its catalogue name, so it comes back whole — a fixed asset
 * first, as [resolveType] has it, then the coins and نمادها this phone knows ([dynamic]). A
 * holding she renamed matches nothing, and the row says so with the neutral mark.
 */
internal fun sharedTypeOf(name: String, dynamic: Map<String, AssetType>): AssetType? {
    val key = searchKey(name)
    return STATIC_BY_ID.values.firstOrNull { searchKey(it.fa) == key }
        ?: dynamic.values.firstOrNull { searchKey(it.fa) == key }
}

/**
 * «۲ ساعت پیش فرستاده»: when a member last sent their دارایی. The record is re-sent only when its
 * content moves, so this is how old the figures on screen are; null on a record with no time.
 */
internal fun sharedAgoFa(updatedAt: Long, now: Long): String? =
    if (updatedAt <= 0) null else "${faAgo(updatedAt, now)} فرستاده"

/** Figures old enough to say so in amber, at the bank note's own [QUIET_AFTER_DAYS]. */
internal fun sharedStale(updatedAt: Long, now: Long): Boolean =
    updatedAt > 0 && now - updatedAt >= QUIET_AFTER_DAYS * DAY_MS

/** Keeps malformed or overflowing values out of the JSON serializer and the receiving ledger. */
internal fun safeAssetShareItems(items: Iterable<AssetShareItem>): List<AssetShareItem> {
    val safe = ArrayList<AssetShareItem>(64)
    var total = 0.0
    for (item in items) {
        if (safe.size == 64) break
        val next = total + item.toman
        if (
            !item.toman.isFinite() ||
            item.toman !in 0.0..MAX_PLAUSIBLE_RIAL.toDouble() ||
            !next.isFinite() ||
            next > MAX_PLAUSIBLE_RIAL.toDouble()
        ) continue
        safe += item
        total = next
    }
    return safe
}

/**
 * Today's history entry, but only a total worth remembering: something on the list, every
 * holding priced, rates younger than a day. A partial or stale total drawn into the chart
 * would look like a crash that never happened. Null means leave the history as it is.
 *
 * [stocksUpdatedAt] is the bourse snapshot's own clock. It has one, separately from the
 * Worker's — [Store.cachedStocks] is the one price the phone fetches for itself and it goes
 * stale on its own schedule — so gating on [ratesUpdatedAt] alone let a stockholder record
 * "good" daily points that valued her shares at week-old prices. Only checked when a نماد is
 * actually on the list: stale bourse prices on a phone with no shares gate nothing. Defaults
 * to [now] so a caller with no stocks in play keeps the old behaviour.
 */
fun snapshotHistory(
    history: Map<Long, Double>,
    list: List<Holding>,
    rates: Map<String, Double>,
    ratesUpdatedAt: Long,
    now: Long,
    stocksUpdatedAt: Long = now,
): Map<Long, Double>? {
    if (list.isEmpty()) return null
    if (now - ratesUpdatedAt > 24 * 60 * 60_000L) return null
    // The same 24h rule the rates just passed, applied to the shares' own clock — a stale
    // بورس skips the day exactly as stale rates do, and the next fresh fetch fills it in.
    if (list.any { isStockId(it.typeId) } && now - stocksUpdatedAt > 24 * 60 * 60_000L) return null
    if (list.any { holding ->
        !holding.excluded && holding.wallet?.let {
            it.updatedAt <= 0 || it.updatedAt > now + MAX_FUTURE_CLOCK_SKEW_MS ||
                now - it.updatedAt > WALLET_SNAPSHOT_MAX_AGE_MS
        } == true
    }) return null
    val totals = computeTotals(list, rates)
    if (totals.missing.isNotEmpty()) return null
    return recordDay(history, now / DAY_MS, totals.toman)
}

const val WALLET_SNAPSHOT_MAX_AGE_MS = 10 * 60_000L

/** What one recordable day adds to the histories — see [snapshotDay]. [assets] is [Store.assetRates]. */
data class DayRecord(
    val history: Map<Long, Double>,
    val rates: Map<Long, Double>,
    val assets: Map<String, Map<Long, Double>>,
)

/** How many recent days [recordRates] keeps every point of: the sheet's 30 days and their edge. */
const val DAILY_RATE_DAYS = 35

/**
 * Today's rate for every asset in [ids], one point a day per asset beside the dollar's
 * [Store.rateHistory] — which keeps its own series, so "usd" is skipped here, as is everything
 * priced in Toman by definition. [live] is the market's rates only, never her overrides: the
 * sheet's chart is what the asset did, and a rate she typed would chart a flat line of her own.
 * An asset with no live rate today records nothing (never a zero, which would chart a crash).
 *
 * ponytail: at one point a day, 30 assets × [HISTORY_KEEP_DAYS] is 12,000 points — about 360 KB
 * of JSON in the prefs XML (every quote escaped), rewritten whole by every apply() of any pref.
 * So past [DAILY_RATE_DAYS] a series keeps one point a week (the last day of each epoch week),
 * which is ~87 points an asset: ~80 KB at 30 assets, ~13 KB at a typical five. The year chart
 * loses nothing it could draw at a phone's width. A file of its own if anyone holds hundreds.
 *
 * Every series is pruned to the horizon on each call, held or not, so an asset she sold ages out.
 */
fun recordRates(
    series: Map<String, Map<Long, Double>>,
    ids: Set<String>,
    live: Map<String, Double>,
    epochDay: Long,
): Map<String, Map<Long, Double>> {
    val next = series.toMutableMap()
    for (id in ids) {
        if (id == "usd" || id in TOMAN_BY_DEFINITION) continue
        val rate = live[id]?.takeIf { it > 0.0 && it.isFinite() } ?: continue
        next[id] = next[id].orEmpty() + (epochDay to rate)
    }
    val horizon = epochDay - HISTORY_KEEP_DAYS
    val daily = epochDay - DAILY_RATE_DAYS
    return next.mapValues { (_, days) ->
        val weekly = days.keys.filter { it in (horizon + 1)..daily }.groupBy { it / 7 }.values.mapTo(HashSet()) { it.max() }
        days.filterKeys { it > daily || it in weekly }
    }.filterValues { it.isNotEmpty() }
}

/**
 * Today's total and today's dollar rate, recorded together or not at all.
 *
 * The rate rides the total's own gate: [snapshotHistory] returning null means the day was not
 * good enough to record — stale prices, a wallet nobody could reach, an asset with no rate —
 * and a dollar rate written on a day the total refused would be a closed month frozen against
 * a price this app had already decided not to trust. Both maps are pruned by [recordDay] to
 * the same [HISTORY_KEEP_DAYS], so the frozen figures reach back exactly as far as the chart.
 *
 * A day with a good total but no dollar rate leaves the rate history untouched rather than
 * writing a zero: the report reads a missing day as «no figure», which is the truth, where a
 * zero would read as «free».
 */
fun snapshotDay(
    history: Map<Long, Double>,
    rateHistory: Map<Long, Double>,
    list: List<Holding>,
    rates: Map<String, Double>,
    ratesUpdatedAt: Long,
    now: Long,
    stocksUpdatedAt: Long = now,
    // Required, not defaulted: a caller that forgot them would write an empty map over every
    // series. The per-asset rates ride the same gate as the dollar's, for the dollar's reason.
    assetRates: Map<String, Map<Long, Double>>,
    live: Map<String, Double>,
    /** Whose rates to keep — today the types on the list; see [recordRates]. */
    ids: Set<String> = list.mapTo(HashSet()) { it.typeId },
    staleIds: Set<String> = emptySet(),
): DayRecord? {
    if (list.any { !it.excluded && it.typeId in staleIds }) return null
    val next = snapshotHistory(history, list, rates, ratesUpdatedAt, now, stocksUpdatedAt)
        ?: return null
    val usd = rates["usd"]?.takeIf { "usd" !in staleIds && it > 0.0 && it.isFinite() }
    return DayRecord(
        next,
        if (usd == null) rateHistory else recordDay(rateHistory, now / DAY_MS, usd),
        recordRates(assetRates, ids - staleIds, live, now / DAY_MS),
    )
}

/**
 * Due after thirty days, or at once when the file she has holds one-time codes: the only thing
 * that fixes that file is a new one to replace it, which is what this line asks for anyway.
 */
fun backupReminderDue(enabled: Boolean, lastExportAt: Long, now: Long, holdsCodes: Boolean = false): Boolean =
    enabled && (holdsCodes || lastExportAt <= 0L || now - lastExportAt >= 30 * DAY_MS)

/**
 * Whether a backup file she already has holds what [sweepSources] has just deleted or blanked
 * here — one-time codes, and bank messages with no money in them: one made on this phone after the
 * oldest of them was stored, or the file this very launch was restored from. The file itself is out of reach — her passphrase is never kept and
 * neither is the grant to where she saved it — so all the app can do is say so.
 */
fun backupHoldsSweptCodes(oldestSweptAt: Long?, lastBackupAt: Long, restoredNow: Boolean): Boolean =
    oldestSweptAt != null && (restoredNow || lastBackupAt >= oldestSweptAt)

fun refreshedSnapshotHoldings(
    current: List<Holding>,
    results: Map<String, Pair<Holding, WalletBalance>>,
): List<Holding> = current.map { holding ->
    val (original, balance) = results[holding.key] ?: return@map holding
    if (holding.wallet == null || holding.wallet != original.wallet || holding.amount != original.amount) {
        return@map holding
    }
    holding.copy(amount = balance.amount, wallet = holding.wallet.copy(updatedAt = balance.updatedAt))
}

/**
 * The history rebased when what the total *counts* changes without any money moving — an asset
 * set aside, a bank switched off, messages stopped. The money is still hers; she only told the
 * report to stop counting it, so the chart must not step and the report must not call it a loss.
 *
 * Rescaled rather than shifted, because nothing here remembers what one holding was worth on a
 * past day and only this guess keeps the shape: every percentage the report quotes comes out
 * exactly as it did before the toggle, where subtracting today's figure from every past point
 * shrinks the denominator too and reads a quiet +3% month as +35%. It also undoes itself, so
 * setting an asset aside and thinking better of it leaves the history where it started.
 *
 * Refused when the toggle itself changed what is missing, or when either basis is not positive:
 * a step whose size is hidden inside an unpriced holding cannot be scaled away, and a zero can
 * never be scaled back if she changes her mind. The *same* holding unpriced on both sides does
 * not refuse — she set one asset aside, some other asset happens to have no rate today, and
 * declining to rebase for that would put the very step on the chart this function exists to
 * prevent.
 */
fun rebaseHistory(history: Map<Long, Double>, before: Totals, after: Totals): Map<Long, Double> {
    if (before.missing != after.missing) return history
    if (before.toman <= 0.0 || after.toman <= 0.0) return history
    val factor = after.toman / before.toman
    if (!factor.isFinite() || factor == 1.0) return history
    return history.mapValues { (_, total) -> total * factor }
}

data class Change(val delta: Double, val percent: Double?, val sinceDay: Long)

/**
 * The total's change against the newest snapshot at least [windowDays] old. A few days of
 * grace just inside the window cover the days the app was not opened; a history shorter than
 * that returns null rather than passing a two-week change off as a monthly one.
 */
fun changeOver(history: Map<Long, Double>, today: Long, windowDays: Int, current: Double): Change? {
    val target = today - windowDays
    val day = history.keys.filter { it <= target }.maxOrNull()
        ?: history.keys.filter { it in (target + 1)..(target + 3) }.minOrNull()
        ?: return null
    val base = history.getValue(day)
    return Change(current - base, if (base > 0) (current - base) / base * 100 else null, day)
}

/**
 * The total history in dollars, oldest first: each day's Toman over the dollar rate recorded
 * *that* day ([Store.rateHistory]; the caller adds today's live rate beside today's live total).
 *
 * A day with no rate drops out rather than borrowing a neighbour's or today's. Priced at today's
 * rate, every past day would re-price itself whenever the dollar moved, and the line would only
 * ever be the Toman line rescaled — inflation and all, which is what this reading is for seeing
 * past.
 */
fun usdHistory(history: Map<Long, Double>, rates: Map<Long, Double>): List<Pair<Long, Double>> =
    history.toSortedMap().mapNotNull { (day, toman) ->
        rates[day]?.takeIf { it > 0.0 && it.isFinite() }?.let { day to toman / it }
    }

/** First point to last, so it is measured from the first day that has both a total and a rate. */
fun changeAcross(points: List<Pair<Long, Double>>): Change? {
    if (points.size < 2) return null
    val (day, base) = points.first()
    val delta = points.last().second - base
    return Change(delta, if (base > 0) delta / base * 100 else null, day)
}

/**
 * An asset's rate as its sheet charts it: what [recordRates] kept — the dollar's own
 * [Store.rateHistory] for "usd" — closed with today's [live] rate, so the line ends where the
 * row's figure does. Only real rates; anything else a stored map might hold drops out.
 */
fun rateSeries(
    id: String,
    assetRates: Map<String, Map<Long, Double>>,
    rateHistory: Map<Long, Double>,
    live: Double?,
    today: Long,
): Map<Long, Double> {
    val recorded = if (id == "usd") rateHistory else assetRates[id].orEmpty()
    return (live?.let { recorded + (today to it) } ?: recorded).filterValues { it > 0.0 && it.isFinite() }
}

/** One window of an asset's rate: its points oldest first, and whether they reach the window's edge. */
data class RateWindow(val points: List<Pair<Long, Double>>, val change: Change, val full: Boolean)

/**
 * The last [windowDays] of [series], from [changeOver]'s own day when the series reaches it. A
 * [partial] window settles for what it has (the 30 days of an asset held for ten); a whole one
 * (the year) is null until there is a year. Null too under two points: nothing to draw yet.
 */
fun rateWindow(series: Map<Long, Double>, today: Long, windowDays: Int, partial: Boolean = false): RateWindow? {
    val edge = changeOver(series, today, windowDays, 0.0)?.sinceDay
    val since = edge ?: series.keys.filter { it >= today - windowDays }.minOrNull()?.takeIf { partial } ?: return null
    val points = series.filterKeys { it >= since }.toSortedMap().map { it.key to it.value }
    return changeAcross(points)?.let { RateWindow(points, it, edge != null) }
}

/**
 * «۳۰ روز: ۱۲٪ بالا رفته» — the window's move in words, its percent truncated like every figure.
 * A window short of its edge names the days it really covers («۱۰ روز: …»), and a move under a
 * whole percent says so rather than printing «۰٪».
 */
fun rateMoveFa(window: RateWindow, windowFa: String): String {
    val label = if (window.full) windowFa
    else "${faNumber((window.points.last().first - window.points.first().first).toDouble())} روز"
    val delta = window.change.delta
    val way = if (delta > 0) "بالا رفته" else "پایین اومده"
    val percent = abs(window.change.percent ?: 0.0)
    return "$label: " + when {
        delta == 0.0 -> "ثابت مونده"
        percent < 1 -> "کمتر از ۱٪ $way"
        else -> "${faNumber(percent)}٪ $way"
    }
}

/** The chart said as one sentence, for a screen reader: whose rate, the move, from what to what. */
fun rateSpokenFa(assetFa: String, window: RateWindow, move: String): String =
    "نمودار نرخ $assetFa، $move؛ از ${faCompact(window.points.first().second)} " +
        "به ${faCompact(window.points.last().second)} $moneyUnit."

/**
 * Her total against the dollar over one window, in percent: what the Toman figure did, what the
 * dollar's rate did, and what that leaves her with in dollars.
 *
 * In Toman the total climbs with inflation almost whatever she does, so the change pill alone
 * cannot say whether she is any richer. The rate's own move beside it can.
 */
data class DollarLens(val wealth: Double, val dollar: Double, val real: Double, val sinceDay: Long)

/**
 * Measured from [changeOver]'s own day, so the figure beside «دارایی‌ات» is the change pill's
 * figure and the two never disagree. Null when that day has no recorded rate: borrowing a
 * neighbour's is the re-pricing [usdHistory] refuses, and an absent card is the honest answer.
 */
fun dollarLens(
    history: Map<Long, Double>,
    rateHistory: Map<Long, Double>,
    today: Long,
    current: Double,
    usdNow: Double?,
    windowDays: Int = 30,
): DollarLens? {
    if (usdNow == null || usdNow <= 0.0 || !usdNow.isFinite() || current <= 0.0) return null
    val day = changeOver(history, today, windowDays, current)?.sinceDay ?: return null
    val base = history.getValue(day).takeIf { it > 0.0 } ?: return null
    val rate = rateHistory[day]?.takeIf { it > 0.0 && it.isFinite() } ?: return null
    return DollarLens(
        wealth = (current / base - 1) * 100,
        dollar = (usdNow / rate - 1) * 100,
        real = ((current / usdNow) / (base / rate) - 1) * 100,
        sinceDay = day,
    )
}

/**
 * What the Toman she holds today lost against the dollar over the lens's window, in dollars: the
 * same Toman at the rate of [DollarLens.sinceDay] bought this many more dollars than it does now.
 * Exactly that and no more — it reads today's balance at two rates, so it needs no claim about
 * what she held thirty days ago. Negative when the dollar fell.
 */
fun DollarLens.heldTomanCostUsd(toman: Double, usdNow: Double): Double = toman / usdNow * dollar / 100

/**
 * What خانه's «به دلار» card reads the total in. Dollars unless she picks otherwise, so nobody's
 * card changes on its own; the coin and the gram of gold are the other two yardsticks savings are
 * counted in. [id] is the asset's catalog id, and what [Store.lensUnit] keeps.
 */
enum class LensUnit(val id: String, val fa: String, val title: String, val asset: String, val rateFa: String) {
    USD("usd", "دلار", "به دلار", "دلار", "نرخ دلار"),
    COIN("coin_emami", "سکه امامی", "به سکه", "سکه امامی", "نرخ سکه"),
    GOLD("gold18", "گرم طلای ۱۸", "به طلا", "طلای ۱۸", "نرخ طلا"),
}

/** A stored choice back to its unit: nothing stored, or anything unknown, is dollars. */
fun lensUnitOf(id: String?): LensUnit = LensUnit.entries.firstOrNull { it.id == id } ?: LensUnit.USD

/**
 * The total in coins or grams: [amount] is today's total over today's rate, and [change] the
 * dollar card's own comparison made against this asset's recorded rate ([Store.assetRates]) —
 * null when the base day's rate is not on file, which the card says rather than borrowing a
 * neighbour's.
 */
data class AssetLens(val amount: Double, val change: DollarLens?)

/** Null with no rate today: no figure at all, never a zero. */
fun assetLens(
    history: Map<Long, Double>,
    series: Map<Long, Double>,
    today: Long,
    current: Double,
    rateNow: Double?,
    windowDays: Int = 30,
): AssetLens? {
    if (rateNow == null || rateNow <= 0.0 || !rateNow.isFinite()) return null
    return AssetLens(current / rateNow, dollarLens(history, series, today, current, rateNow, windowDays))
}

/** «۱۲٫۴»: truncated to one place, two under one, and never a bare «۰». */
fun lensAmountFa(amount: Double): String = when {
    amount >= 1 -> faHeld(amount, 1)
    amount >= 0.01 -> faHeld(amount, 2)
    else -> "کمتر از ${faHeld(0.01, 2)}"
}

/** No rate for [unit] today, in the paid line's words ([PAID_NO_USD_FA]). */
fun lensNoRateFa(unit: LensUnit): String = "نرخ امروز ${unit.asset} رو نداریم؛ ${unit.title} حساب نشد."

/** Why a coin or gold card has no comparison: the base day's rate was never recorded. */
fun lensNoHistoryFa(unit: LensUnit): String = "نرخ ۳۰ روز پیش ${unit.asset} رو نداریم؛ برای همین مقایسه‌ای نیست."

/** «۴٫۲٪ کمتر از ۳۰ روز پیش» split as the card sets it: the figure, then the words it finishes. */
fun lensChangeFa(real: Double): Pair<String, String> = when {
    abs(real) < 0.05 -> "بدون تغییر" to "در ۳۰ روز گذشته"
    real > 0 -> "${faDecimal(abs(real), 1)}٪" to "بیشتر از ۳۰ روز پیش"
    else -> "${faDecimal(abs(real), 1)}٪" to "کمتر از ۳۰ روز پیش"
}

/** «۸ درصد بیشتر»: one bar's move, as the card's sentence says it. */
fun lensWords(percent: Double): String = when {
    abs(percent) < 0.05 -> "بدون تغییر"
    percent > 0 -> "${faDecimal(percent, 1)} درصد بیشتر"
    else -> "${faDecimal(-percent, 1)} درصد کمتر"
}

/** The coin or gold card as one spoken sentence — what the eye gets from it, in order. */
fun assetLensSpokenFa(unit: LensUnit, lens: AssetLens?): String {
    val body = when {
        lens == null -> lensNoRateFa(unit)
        lens.change == null -> "${lensAmountFa(lens.amount)} ${unit.fa}. ${lensNoHistoryFa(unit)}"
        else -> {
            val (figure, tail) = lensChangeFa(lens.change.real)
            "${lensAmountFa(lens.amount)} ${unit.fa}، $figure $tail. " +
                "دارایی‌ات ${lensWords(lens.change.wealth)}، ${unit.rateFa} ${lensWords(lens.change.dollar)}."
        }
    }
    return "${unit.title}: $body برای گزارش دارایی باز کن"
}

/**
 * The fold's figures are Toman by the time [parseBankSms] is done; the ledger states its bound
 * in Rial ([MAX_PLAUSIBLE_RIAL], Derived.kt), so this is the same line in the fold's unit.
 */
private val MAX_PLAUSIBLE_TOMAN = MAX_PLAUSIBLE_RIAL / 10.0

/** A stated balance under this is pocket money; over it, a hundred-fold jump stops being believable. */
private const val SPOOF_FLOOR_TOMAN = 100_000_000.0 // 1e9 Rial

/**
 * [applyBankSms], behind the same plausibility rule the ledger applies (see [MAX_PLAUSIBLE_RIAL]
 * and PARSER_VERSION 2's note in Derived.kt): an implausible figure is DROPPED, never clamped —
 * saturating would still invent money, and folding it raw set the shown balance to ~1e20 from one
 * garbled twenty-one-digit read until the next real مانده. The whole message is refused when
 * either figure fails, because a parse that produced one impossible number is not trusted about
 * the other. The inbox stays the record either way: the message costs nothing, and the next clean
 * one reads normally.
 *
 * The second refusal is about spoofing and parse slips rather than garbling. A stated balance is
 * an anchor — it overwrites outright — so a single message asserting more than a hundred times
 * what the account was last known to hold, and past pocket-money size, is far likelier a spoofed
 * sender or a misread figure than a windfall; the next message consistent with what the account
 * holds wins normally. A real windfall keeps stating itself, so the refused figure is held
 * ([BankAccount.pending]) and the next stated balance that agrees with it — would pass this same
 * gate measured against it — lands: a 300-million loan into a one-million account used to be
 * refused on every message after it too, leaving the account stuck at one million and «trusted».
 * The gate only speaks when the old figure is *known*: an unanchored balance is a running sum of
 * whatever transactions happened to be read, not knowledge, and an anchored zero cannot scale — an
 * emptied account refilling is the ordinary case, not a hundred-fold jump.
 *
 * Nothing is folded at a moment past [now], as the scan's own watermark never is: [applyBankSms]
 * refuses whatever is older than what it last folded, so one message stamped in 2030 — a restore
 * that wrote DATE wrong, a skewed clock — parked the account there and every real message after it
 * was refused as older, for good. Its money still counts and only its moment is pulled back. An
 * account an earlier build already parked out there holds no moment at all, so whatever arrives
 * next is not older than it. Not [clampAt]'s two days of slack: here that slack is two days of
 * messages refused.
 *
 * A message that states no balance is skipped when one with the same reference number and the same
 * amount was folded inside [DUPLICATE_REFNO_WINDOW_MS] — the ledger's own refNo rule, see
 * [findDuplicates]. A carrier delivering the same message twice stamps the copy afresh, so its
 * [smsKey] is new and only this stops its amount being added a second time; a stated balance needs
 * no such guard, since stating it again changes nothing.
 */
fun foldBankSms(accounts: List<BankAccount>, sms: BankSms, now: Long = System.currentTimeMillis()): List<BankAccount> {
    if (sms.balance != null && abs(sms.balance) > MAX_PLAUSIBLE_TOMAN) return accounts
    if (sms.delta != null && abs(sms.delta) > MAX_PLAUSIBLE_TOMAN) return accounts
    val at = sms.at.coerceIn(0L, now)
    val held = accounts.map { if (it.bank == sms.bank.name && it.updatedAt > now) it.copy(updatedAt = at) else it }
    val known = accountFor(held, sms)
    val key = accountKeyFor(held, sms)
    val ref = if (sms.balance == null && sms.delta != null && sms.refNo.isNotEmpty()) "${sms.refNo}|${sms.delta}" else null
    val folded = ref?.let { known?.refs?.get(it) }
    if (folded != null && abs(at - folded) <= DUPLICATE_REFNO_WINDOW_MS) return held
    if (
        sms.balance != null && known != null && known.anchored && known.balance > 0.0 &&
        sms.balance > known.balance * 100 && sms.balance > SPOOF_FLOOR_TOMAN &&
        (known.pending == null || sms.balance > known.pending * 100)
    ) {
        return if (at < known.updatedAt) held else held.map { if (it === known) it.copy(pending = sms.balance) else it }
    }
    val next = applyBankSms(held, sms.copy(at = at))
    if (next === held) return held
    // A stated balance that lands settles whatever was held; one that states none leaves it held.
    val pending = if (sms.balance == null) known?.pending else null
    val refs = (known?.refs.orEmpty() + listOfNotNull(ref?.to(at)))
        .filterValues { at - it <= DUPLICATE_REFNO_WINDOW_MS }
    return next.map { if (it.key == key) it.copy(pending = pending, refs = refs) else it }
}

/**
 * The banks she keeps by hand ([BankAccount.manual]), each at her last figure moved by every row
 * she typed against it since — the way a message stating no balance moves a bank the app reads. A
 * row dated before her figure is already in it. An account whose messages are read is left alone:
 * the bank reports that money itself. [typed] is her newest figure per account, and one that is
 * not the figure the account holds (an anchor write that failed) leaves the account alone too.
 */
fun typedOnto(accounts: List<BankAccount>, typed: Map<String, BalanceAnchor>, rows: List<Txn>): List<BankAccount> =
    accounts.map { account ->
        val figure = typed[account.key]?.takeIf { account.manual && it.at == account.updatedAt }
            ?: return@map account
        val rial = figure.balanceRial + rows
            .filter { it.ref.startsWith("m:") && it.accountId == account.key && it.at > figure.at }
            .sumOf { it.signedRial ?: 0L }
        if (Math.round(account.balance * 10.0) == rial) account else account.copy(balance = rial / 10.0)
    }

/**
 * [foldBankSms] over the messages the app's scan has not counted yet, skipped by the same keys it
 * skips them by — the balances her next app open will land on. Pure and written nowhere: the
 * background share reads it while the scan stays the only writer of the balances.
 */
fun foldUnseen(
    accounts: List<BankAccount>,
    seen: Set<String>,
    messages: List<RawSms>,
    extra: Map<String, Bank> = emptyMap(),
): List<BankAccount> {
    val counted = HashSet<String>()
    return messages.sortedBy { it.at }.fold(accounts) { folded, m ->
        // No bank, no parse: skipped before the hash, as the scan skips it.
        if (bankOf(m.from, extra) == null) return@fold folded
        val key = smsKey(m.from, m.body, m.at)
        if (key in seen || legacySmsKey(m.body, m.at) in seen || !counted.add(key)) return@fold folded
        parseBankSms(m.from, m.body, m.at, extra)?.let { foldBankSms(folded, it) } ?: folded
    }
}

/**
 * The one gate over everything that publishes the ledger or read-modify-writes the prefs kept
 * beside it — budget marks, the filing mark, the day-by-day history.
 *
 * [LedgerWatchWorker] and [AppVm.publishLedger] run the same read → announce → mark sequence
 * from different coroutines, and the marks are get-then-set on SharedPreferences: interleaved,
 * that is an alert said twice or a mark lost, and the history write raced the same way between
 * [DailySnapshotWorker] and the app. One coarse object-level Mutex on purpose, not a lattice —
 * every section it guards is milliseconds, and a second lock is a deadlock waiting for the call
 * graph to grow. It is NOT reentrant: nothing that runs under it may call back into anything
 * that takes it, which is why the announce helpers in Notify.kt rely on their callers holding it
 * rather than locking again.
 */
val ledgerGate = Mutex()

/**
 * Raised by the background paths — [LedgerWatchWorker], [BankNotificationListener] — when a
 * bank message may have landed, and collected by the screen only while it is in front of her.
 *
 * No replay, on purpose. A publish takes the filing note down ([markFilingSeen]), which is
 * right while she is looking and wrong while she is not: a tick kept for a later collector
 * would cancel the very note the worker posted for her to find. Missed ticks cost nothing —
 * coming back to the app reads everything again anyway.
 */
val ledgerLanded = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

private val JSON = Json { ignoreUnknownKeys = true }
private const val MAX_RATES_RESPONSE_BYTES = 2 * 1024 * 1024
private const val MAX_USD_HISTORY_BYTES = 64 * 1024
private const val MAX_WALLET_RESPONSE_BYTES = 64 * 1024
private const val MAX_RATE_ENTRIES = 10_000
private const val MAX_COIN_ENTRIES = 500
private const val MAX_WALLET_OPTIONS = 16
private const val MAX_ASSET_ID_LENGTH = 64
private const val MAX_COIN_NAME_LENGTH = 100
private const val MAX_NETWORK_NAME_LENGTH = 40
private const val MAX_CONTRACT_LENGTH = 128
private const val MAX_RELEASE_NOTES = 6
private const val MAX_RELEASE_NOTE_LENGTH = 120
private const val MAX_FUTURE_CLOCK_SKEW_MS = 5 * 60_000L
private const val OFFICIAL_RATES_ORIGIN = "https://rates.muchtoman.com"

private val EVM_ADDRESS = Regex("^0x[0-9a-fA-F]{40}$")
private val BASE58_KEY = Regex("^[1-9A-HJ-NP-Za-km-z]{32,44}$")
private val TRON_ADDRESS = Regex("^T[1-9A-HJ-NP-Za-km-z]{33}$")
private val BITCOIN_ADDRESS =
    Regex("^(?:[13][a-km-zA-HJ-NP-Z1-9]{25,34}|bc1[ac-hj-np-z02-9]{11,71})$", RegexOption.IGNORE_CASE)
private val EVM_NETWORKS = setOf("ethereum", "bsc", "arbitrum", "polygon", "optimism", "avalanche")
private val WALLET_NETWORKS = EVM_NETWORKS + setOf("bitcoin", "solana", "tron")

fun isWalletAddressFormatValid(network: String, value: String): Boolean {
    val address = value.trim()
    if (address.isEmpty() || address.length > 128) return false
    return when (network) {
        "bitcoin" -> BITCOIN_ADDRESS.matches(address)
        "solana" -> BASE58_KEY.matches(address)
        "tron" -> TRON_ADDRESS.matches(address)
        in EVM_NETWORKS -> EVM_ADDRESS.matches(address)
        else -> false
    }
}

fun isWalletContractFormatValid(network: String, value: String): Boolean {
    val contract = value.trim()
    if (contract.isEmpty()) return true
    if (contract.length > MAX_CONTRACT_LENGTH) return false
    return when (network) {
        "tron" -> TRON_ADDRESS.matches(contract)
        in EVM_NETWORKS -> EVM_ADDRESS.matches(contract)
        else -> false
    }
}

internal fun isWalletBalanceValid(
    balance: WalletBalance,
    now: Long = System.currentTimeMillis(),
): Boolean =
    balance.amount.isFinite() &&
        balance.amount >= 0.0 &&
        balance.updatedAt in 1..(now + MAX_FUTURE_CLOCK_SKEW_MS)

private data class UrlOrigin(val scheme: String, val host: String, val port: Int)

private fun URL.origin(): UrlOrigin = UrlOrigin(
    protocol.lowercase(),
    host.lowercase(),
    if (port >= 0) port else defaultPort,
)

private fun trustedCoinIcon(value: String, ratesUrl: String): String {
    if (value.isBlank()) return ""
    return runCatching {
        val icon = URL(value)
        val configured = URL(ratesUrl)
        val official = URL(OFFICIAL_RATES_ORIGIN)
        val trustedOrigin = icon.origin() == configured.origin() || icon.origin() == official.origin()
        if (
            !trustedOrigin ||
            icon.path != "/coin-icon" ||
            icon.userInfo != null ||
            icon.ref != null ||
            icon.query.isNullOrBlank()
        ) "" else icon.toExternalForm()
    }.getOrDefault("")
}

/**
 * The download link is the one thing in the payload that sends her somewhere, so both halves of
 * it are checked against a fixed origin: GitHub for the release page, and the Worker she is
 * already talking to for the proxied APK. An [apk] that fails is dropped on its own rather than
 * taking the whole note with it — [Release.downloadUrl] then falls back to the page.
 *
 * [Release.notes] is free text that ends up on screen, so it is capped in both directions here
 * rather than trusted to be short: six lines of 120 characters is a changelog, and anything
 * longer is either a mistake upstream or someone using the update card as a billboard.
 */
private fun trustedRelease(value: Release?, ratesUrl: String): Release? {
    value ?: return null
    val name = value.name.trim().take(32)
    if (name.isEmpty()) return null
    val url = runCatching { URL(value.url) }.getOrNull() ?: return null
    val releasePath = url.path.lowercase()
    return value.copy(
        name = name,
        url = url.toExternalForm(),
        apk = trustedApk(value.apk, ratesUrl),
        apkLite = trustedApk(value.apkLite, ratesUrl, "/download/lite"),
        notes = value.notes.asSequence()
            .map { safeText(it, MAX_RELEASE_NOTE_LENGTH, "") }
            .filter { it.isNotEmpty() }
            .take(MAX_RELEASE_NOTES)
            .toList(),
    ).takeIf {
        url.protocol.equals("https", ignoreCase = true) &&
            url.host.equals("github.com", ignoreCase = true) &&
            (url.port == -1 || url.port == 443) &&
            url.userInfo == null &&
            releasePath.startsWith("/doxigo/muchtoman/releases/")
    }
}

/** Same rule as [trustedCoinIcon]: this origin or the official one, and only that one path. */
private fun trustedApk(value: String, ratesUrl: String, path: String = "/download"): String {
    if (value.isBlank()) return ""
    return runCatching {
        val apk = URL(value)
        val trustedOrigin = apk.origin() == URL(ratesUrl).origin() ||
            apk.origin() == URL(OFFICIAL_RATES_ORIGIN).origin()
        if (
            !trustedOrigin ||
            !apk.protocol.equals("https", ignoreCase = true) ||
            apk.path != path ||
            apk.userInfo != null ||
            apk.ref != null ||
            !apk.query.isNullOrBlank()
        ) "" else apk.toExternalForm()
    }.getOrDefault("")
}

private fun safeText(value: String, maxLength: Int, fallback: String): String =
    value.filterNot { it.isISOControl() }.trim().take(maxLength).ifBlank { fallback }

internal fun sanitizeRates(
    raw: Rates,
    ratesUrl: String,
    now: Long = System.currentTimeMillis(),
): Rates {
    val toman = LinkedHashMap<String, Double>()
    for ((id, value) in raw.toman) {
        if (toman.size >= MAX_RATE_ENTRIES) break
        if (
            id.isNotBlank() &&
            id.length <= MAX_ASSET_ID_LENGTH &&
            id.none { it.isISOControl() || it.isWhitespace() } &&
            value.isFinite() &&
            value > 0.0
        ) toman[id] = value
    }

    val seen = HashSet<String>()
    val coins = ArrayList<Coin>()
    for (coin in raw.coins) {
        if (coins.size >= MAX_COIN_ENTRIES) break
        val id = coin.id.trim()
        if (
            id.isEmpty() ||
            id.length > MAX_ASSET_ID_LENGTH ||
            id.any { it.isISOControl() || it.isWhitespace() } ||
            !seen.add(id)
        ) continue
        val wallets = coin.wallets.asSequence()
            .filter {
                it.network in WALLET_NETWORKS &&
                    it.contract.length <= MAX_CONTRACT_LENGTH &&
                    it.contract.none(Char::isISOControl) &&
                    isWalletContractFormatValid(it.network, it.contract)
            }
            .distinctBy { it.network }
            .take(MAX_WALLET_OPTIONS)
            .map {
                it.copy(
                    networkFa = safeText(it.networkFa, MAX_NETWORK_NAME_LENGTH, it.network),
                    contract = it.contract.trim(),
                )
            }
            .toList()
        coins += coin.copy(
            id = id,
            name = safeText(coin.name, MAX_COIN_NAME_LENGTH, id.uppercase()),
            en = safeText(coin.en, MAX_COIN_NAME_LENGTH, ""),
            icon = trustedCoinIcon(coin.icon, ratesUrl),
            wallets = wallets,
        )
    }

    return raw.copy(
        updatedAt = raw.updatedAt.takeIf { it in 1..(now + MAX_FUTURE_CLOCK_SKEW_MS) } ?: 0L,
        toman = toman,
        coins = coins,
        staleIds = raw.staleIds.intersect(toman.keys),
        latest = trustedRelease(raw.latest, ratesUrl),
        quips = sanitizeQuips(raw.quips),
    )
}

internal fun InputStream.readUtf8Limited(maxBytes: Int): String {
    val output = ByteArrayOutputStream(minOf(maxBytes, DEFAULT_BUFFER_SIZE))
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    var total = 0
    while (true) {
        val read = read(buffer)
        if (read < 0) break
        total += read
        if (total > maxBytes) error("response too large")
        output.write(buffer, 0, read)
    }
    return output.toString(Charsets.UTF_8.name())
}

private const val SMS_SCHEMA = 12

class Store(context: Context) {
    private val prefs = context.getSharedPreferences("muchtoman", Context.MODE_PRIVATE)

    init {
        if (prefs.getInt("smsSchema", 0) != SMS_SCHEMA) {
            prefs.edit().putInt("smsSchema", SMS_SCHEMA).putBoolean("smsFoldNeedsRefresh", true).apply()
        }
        com.doxigo.muchtoman.showRial = showRial
        com.doxigo.muchtoman.fullAmounts = fullAmounts
    }

    /**
     * The hottest JSON blobs, decoded once per write instead of once per read. The rates blob
     * alone is ~80KB, and every access used to parse it from scratch — on Main, several times
     * per composition. The memo is keyed by the raw string's *identity*: SharedPreferences
     * keeps its map in memory and hands back the same String instance until the key is
     * rewritten, so `===` is an exact dirty check that costs nothing (a copying implementation
     * would only ever miss, never lie). Store is touched from Main, Default and IO, hence one
     * @Volatile reference to an immutable pair rather than two fields — two fields could pair
     * a new raw with a stale value, where a race on the single cell only costs a re-decode.
     */
    private inner class CachedBlob<T : Any>(
        private val key: String,
        /** Raw string to the value exactly as the getter must return it, sanitising included. */
        private val decode: (String) -> T,
        private val encode: (T) -> String,
        private val fallback: () -> T,
        /** The value as handed to the setter, to the value a following get must return. */
        private val onSet: (T) -> T = { it },
    ) {
        @Volatile private var cell: Pair<String, T>? = null

        fun get(): T {
            val raw = prefs.getString(key, null) ?: return fallback()
            cell?.let { (from, value) -> if (from === raw) return value }
            val value = runCatching { decode(raw) }.getOrElse {
                stashCorrupt(key, raw, it)
                // Cached against the corrupt raw too, so it is stashed and logged once per
                // generation rather than on every read until something writes.
                fallback()
            }
            cell = raw to value
            return value
        }

        fun set(value: T) {
            val encoded = encode(value)
            prefs.edit().putString(key, encoded).apply()
            cell = encoded to onSet(value)
        }
    }

    private val holdingsBlob = CachedBlob(
        "holdings",
        decode = { JSON.decodeFromString<List<Holding>>(it) },
        encode = { JSON.encodeToString(it) },
        fallback = { emptyList() },
    )

    private val ratesBlob = CachedBlob(
        "rates",
        decode = { sanitizeRates(JSON.decodeFromString<Rates>(it), BuildConfig.RATES_URL) },
        encode = { JSON.encodeToString(it) },
        fallback = { Rates() },
        // The getter always sanitises, so the memo must hold what a re-read would produce.
        onSet = { sanitizeRates(it, BuildConfig.RATES_URL) },
    )

    private val stocksBlob = CachedBlob(
        "stocks",
        decode = { JSON.decodeFromString<TseSnapshot>(it) },
        encode = { JSON.encodeToString(it) },
        fallback = { TseSnapshot() },
    )

    var holdings: List<Holding>
        get() = holdingsBlob.get()
        set(v) = holdingsBlob.set(v)

    private val loansBlob = CachedBlob(
        "loans",
        decode = { JSON.decodeFromString<LoanBook>(it) },
        encode = { JSON.encodeToString(it) },
        fallback = { LoanBook() },
    )

    /** طلب و بدهی: the people and what she wrote down about them — see `Loans.kt`. Hers, so exported. */
    var loans: LoanBook
        get() = loansBlob.get()
        set(v) = loansBlob.set(v)

    /** Last successful fetch, so the app still shows something offline. */
    var cachedRates: Rates
        get() = ratesBlob.get()
        set(v) = ratesBlob.set(v)

    /**
     * Last successful TSETMC snapshot. Kept apart from [cachedRates] because that is the
     * Worker's payload and this is the one thing the phone fetches for itself — and because
     * bourse prices go stale on their own schedule: outside Iran they never refresh at all,
     * and this is what keeps the shares she already priced showing a number.
     */
    var cachedStocks: TseSnapshot
        get() = stocksBlob.get()
        set(v) = stocksBlob.set(v)

    private val carCatalogBlob = CachedBlob(
        "carCatalog",
        decode = { JSON.decodeFromString<CarCatalog>(it) },
        encode = { JSON.encodeToString(it) },
        fallback = { CarCatalog() },
    )

    /** The car picker's lists as `/cars/catalog` last sent them — see `Cars.kt`. Empty until a car's sheet asks. */
    var carCatalog: CarCatalog
        get() = carCatalogBlob.get()
        set(v) = carCatalogBlob.set(v)

    /** The release she has already waved off, so the note does not come back every time. */
    var dismissedUpdate: String
        get() = prefs.getString("dismissedUpdate", "").orEmpty()
        set(v) { prefs.edit().putString("dismissedUpdate", v).apply() }

    /**
     * The UTC day this phone was last counted ([utcDay]). Not in the backup on purpose: a restored
     * phone is a phone in use today, and should be counted today.
     */
    var countedDay: Long
        get() = prefs.getLong("countedDay", -1L)
        set(v) { prefs.edit().putLong("countedDay", v).apply() }

    var lastBackupAt: Long
        get() = prefs.getLong("lastBackupAt", 0L)
        set(v) { check(prefs.edit().putLong("lastBackupAt", v).commit()) }

    var backupReminderEnabled: Boolean
        get() = prefs.getBoolean("backupReminderEnabled", false)
        set(v) { prefs.edit().putBoolean("backupReminderEnabled", v).apply() }

    /**
     * A backup file she has holds one-time codes — see [backupHoldsSweptCodes]. Cleared by her next
     * backup. Per phone and off [EXPORTED_PREFS], like [lastBackupAt]: the backup made while it is
     * set is itself clean, and would otherwise bring the warning back on the phone it restores.
     */
    var backupHoldsCodes: Boolean
        get() = prefs.getBoolean("backupHoldsCodes", false)
        set(v) { prefs.edit().putBoolean("backupHoldsCodes", v).apply() }

    /** Who the app greets. Empty means greet nobody. */
    var name: String
        get() = prefs.getString("name", "").orEmpty()
        set(v) { prefs.edit().putString("name", v.trim()).apply() }

    /** SYSTEM / LIGHT / DARK, stored by name so an unknown value falls back safely. */
    var themeMode: ThemeMode
        get() = runCatching { ThemeMode.valueOf(prefs.getString("themeMode", "")!!) }
            .getOrDefault(ThemeMode.SYSTEM)
        set(v) { prefs.edit().putString("themeMode", v.name).apply() }

    /** Text size in percent of the phone's own, one of [TEXT_SIZES] — see [ScaledText]. Hers, so exported. */
    var textSize: Int
        get() = prefs.getInt("textSize", 100).takeIf { it in TEXT_SIZES } ?: 100
        set(v) { prefs.edit().putInt("textSize", v).apply() }

    var fullAmounts: Boolean
        get() = prefs.getBoolean("fullAmounts", false)
        set(value) {
            prefs.edit { putBoolean("fullAmounts", value) }
            com.doxigo.muchtoman.fullAmounts = value
        }

    var analysisSettings: String
        get() = prefs.getString("analysisSettings", "").orEmpty()
        set(value) { prefs.edit { putString("analysisSettings", value) } }

    var refundLinks: String
        get() = prefs.getString("refundLinks", "").orEmpty()
        set(value) { prefs.edit { putString("refundLinks", value) } }

    /** Figures in Rial rather than Toman — see the top-level [com.doxigo.muchtoman.showRial] it drives. Hers, so exported. */
    var showRial: Boolean
        get() = prefs.getBoolean("showRial", false)
        set(v) {
            prefs.edit().putBoolean("showRial", v).apply()
            com.doxigo.muchtoman.showRial = v
        }

    /** Whether the app hides itself behind fingerprint / device PIN. */
    var lockEnabled: Boolean
        get() = prefs.getBoolean("lockEnabled", false)
        set(v) { prefs.edit().putBoolean("lockEnabled", v).apply() }

    /**
     * Whether the home-screen widget masks the total with «٭٭٭». Its own switch, not the app
     * lock's: she may want the app guarded but the number glanceable, or the other way round.
     */
    var widgetLock: Boolean
        get() = prefs.getBoolean("widgetLock", false)
        set(v) { prefs.edit().putBoolean("widgetLock", v).apply() }

    /**
     * Whether the hero total counts the household — hers plus what the family shares in — or
     * just her own. A reading preference, deliberately off [EXPORTED_PREFS]: the family rows
     * it folds in never ride a backup either, so on a restored phone it would point at money
     * that is not there until she re-pairs.
     */
    var familyTotal: Boolean
        get() = prefs.getBoolean("familyTotal", false)
        set(v) { prefs.edit().putBoolean("familyTotal", v).apply() }

    /**
     * Whether the household's transactions get a note each on this phone — see [notifyFamily].
     * Off [EXPORTED_PREFS] for [familyTotal]'s reason: a restored phone has no household until
     * she pairs it again.
     */
    var familyNotes: Boolean
        get() = prefs.getBoolean("familyNotes", false)
        set(v) { prefs.edit().putBoolean("familyNotes", v).apply() }

    /** Rates the user typed in by hand; these win over whatever the Worker says. */
    var overrides: Map<String, Double>
        get() = read("overrides", emptyMap())
        set(v) = write("overrides", v)

    /** One total per day, for the report chart. Written by AppVm, pruned by [recordDay]. */
    var history: Map<Long, Double>
        get() = read("history", emptyMap())
        set(v) = write("history", v)

    /**
     * One dollar rate per day, written beside [history] by [snapshotDay] and on the same gate.
     *
     * This is what lets a month that is over keep the «$» it had when it ended, instead of
     * every past month silently re-pricing itself each time the rial moves. It only ever grows
     * forward: a month with no days on file gets no dollar figure at all, because nothing here
     * can know what the dollar was worth before the app started writing this down.
     */
    var rateHistory: Map<Long, Double>
        get() = read("rateHistory", emptyMap())
        set(v) = write("rateHistory", v)

    /**
     * One rate per day for each asset she holds, keyed by asset id — written by [recordRates]
     * beside [rateHistory] and on its gate, for the chart on each holding's sheet. Absent on every
     * phone before it existed, which reads as nothing recorded yet. Hers, so exported.
     */
    var assetRates: Map<String, Map<Long, Double>>
        get() = read("assetRates", emptyMap())
        set(v) = write("assetRates", v)

    /**
     * «می‌خوام بخرم» — see `Wishlist.kt`. A key of its own, not a field on [holdings], so nothing that
     * reads her money can read it. Absent on every phone before it existed: an empty list. Hers, so exported.
     */
    var wanted: List<Wanted>
        get() = read("wanted", emptyList())
        set(v) = write("wanted", v)

    /** When [fetchUsdHistory] was last asked, so it is asked at most once a day. This phone's own. */
    var usdHistoryAt: Long
        get() = prefs.getLong("usdHistoryAt", 0L)
        set(v) { prefs.edit().putLong("usdHistoryAt", v).apply() }

    /** Whether گزارش‌ها states every figure in dollars. A reading preference, like [familyTotal]. */
    var reportUsd: Boolean
        get() = prefs.getBoolean("reportUsd", false)
        set(v) { prefs.edit().putBoolean("reportUsd", v).apply() }

    /** What خانه's «به دلار» card reads the total in. A reading preference, like [reportUsd]. */
    var lensUnit: LensUnit
        get() = lensUnitOf(prefs.getString("lensUnit", null))
        set(v) { prefs.edit().putString("lensUnit", v.id).apply() }

    /**
     * Whether the first-run sheet has had its one turn.
     *
     * Written when she answers it *or* skips it, because the sheet's promise is that it appears
     * once. Everything it asks for stays reachable afterwards from تنظیمات, which is where a mind
     * changed a week later goes — a sheet that came back until it got the answer it wanted would
     * be a nag with a permission dialog attached.
     */
    var onboarded: Boolean
        // The second half is what keeps the sheet away from a phone that has been running this app
        // for a year. The flag did not exist before the sheet did, so every install that predates
        // it reads false — and any of these three keys being present means she has already made
        // the choices the sheet asks about, in the rooms the app used to ask them in. Deliberately
        // not cachedRates or history, which the app writes for itself on first launch and which
        // would mark a genuinely new phone as done before the sheet ever drew.
        get() = prefs.getBoolean("onboarded", false) ||
            prefs.contains("smsEnabled") || prefs.contains("name") || prefs.contains("holdings")
        set(v) { prefs.edit().putBoolean("onboarded", v).apply() }

    /** Whether she has asked the app to read her bank messages at all. */
    var smsEnabled: Boolean
        get() = prefs.getBoolean("smsEnabled", false)
        set(v) { prefs.edit().putBoolean("smsEnabled", v).apply() }

    /**
     * One balance per account, built from her messages. Collapsed on the way in as well as on the
     * way out, so a phone carrying the rows an older build wrote — one per printed identifier,
     * thirty-eight of them on a real device — is put right the first time it is read, without
     * waiting for a new message to arrive.
     */
    var bankAccounts: List<BankAccount>
        get() = collapseAccounts(read("bankAccounts", emptyList()), extraLookup(extraBankNumbers))
        set(v) = write("bankAccounts", collapseAccounts(v, extraLookup(extraBankNumbers)))

    /** Banks she switched off: still tracked and still listed, just not in the total. */
    var disabledBanks: Set<String>
        get() = read("disabledBanks", emptySet())
        set(v) = write("disabledBanks", v)

    /**
     * Messages already folded in. Counting one twice invents money, so this is checked before
     * anything is applied — and it is keyed by content, not by the inbox row id, which a
     * restore or a different SMS app will happily change.
     */
    var seenSms: Set<String>
        get() = read("seenSms", emptySet())
        set(v) = write("seenSms", v)

    /**
     * Sender numbers she confirmed herself, per bank — a bank that starts sending from a new
     * shortcode is a tap here, not a new build. Kept across the schema wipe on purpose.
     */
    var extraBankNumbers: Map<String, List<String>>
        get() = read("extraBankNumbers", emptyMap())
        set(v) = write("extraBankNumbers", v)

    /**
     * What this phone has already told her about each budget, and for which window.
     *
     * Here rather than in `durable.db` on purpose: it is neither a message nor a decision of hers,
     * it is a note about a notification *this device* posted. Her husband's phone keeps its own and
     * neither owes the other one. Pruned on every write by [budgetNews], which only ever returns a
     * mark for a live budget in its current window — so a deleted budget and a finished month both
     * fall off without anything having to remember to sweep them.
     */
    var budgetMarks: List<BudgetMark>
        get() = read("budgetMarks", emptyList())
        set(v) = write("budgetMarks", v)

    /**
     * How far this phone has accounted for the review backlog: the newest transaction it has either
     * shown her or told her about. Beside [budgetMarks] and for the same reason — a note about what
     * *this* device has said, which is neither a message nor a decision of hers.
     *
     * Zero means it has never looked, and [filingNews] reads that as «seed, do not speak»: the first
     * pass after an install or an upgrade learns where the ledger is instead of announcing a backlog
     * she has been living with.
     */
    var filingMark: Long
        get() = prefs.getLong("filingMark", 0L)
        set(v) { prefs.edit().putLong("filingMark", v).apply() }

    /** Days before an installment falls due that its reminder comes, -1 for never. Hers, so exported. */
    var installmentReminder: Int
        get() = prefs.getInt("installmentReminder", INSTALLMENT_REMINDER_DEFAULT)
        set(v) { prefs.edit().putInt("installmentReminder", v).apply() }

    /** The Tehran hour of the daily summary, -1 for a note per thing — see `Summary.kt`. Hers, so exported. */
    var dailySummary: Int
        get() = prefs.getInt("dailySummary", DAILY_SUMMARY_DEFAULT)
        set(v) { prefs.edit().putInt("dailySummary", v).apply() }

    /** The Tehran day this phone last said its summary on. [budgetMarks]'s kind, kept off the backup. */
    var summaryDay: Long
        get() = prefs.getLong("summaryDay", 0L)
        set(v) { prefs.edit().putLong("summaryDay", v).apply() }

    /** Plan id → the due day this phone last reminded her of. [budgetMarks]'s kind, kept off the backup for its reason. */
    var installmentMarks: Map<String, Long>
        get() = read("installmentMarks", emptyMap())
        set(v) = write("installmentMarks", v)

    /**
     * The voice notes speak in — see [QuipTone]. Hers, so exported. Unset reads as
     * [QUIP_TONE_DEFAULT]; lite is always ساده, having no notes to voice and no row to change it.
     */
    var quipTone: QuipTone
        get() = if (BuildConfig.LITE) QuipTone.PLAIN else QuipTone.of(prefs.getString("quipTone", null))
        set(v) { prefs.edit().putString("quipTone", v.name).apply() }

    /** Which lines this phone has already said — see [pickQuip]. [budgetMarks]'s kind, kept off the backup. */
    var quipsSeen: Set<String>
        get() = read("quipsSeen", emptyList<String>()).toSet()
        set(v) = write("quipsSeen", v.toList())

    /** The spend the quiet note last asked about — see [quietDays]. [budgetMarks]'s kind again. */
    var quietMark: Long
        get() = prefs.getLong("quietMark", 0L)
        set(v) { prefs.edit().putLong("quietMark", v).apply() }

    /** How far the inbox has been read, so each scan only looks at what arrived since. */
    var smsFoldNeedsRefresh: Boolean
        get() = prefs.getBoolean("smsFoldNeedsRefresh", false)
        set(v) { prefs.edit().putBoolean("smsFoldNeedsRefresh", v).apply() }

    var smsScannedTo: Long
        get() = prefs.getLong("smsScannedTo", 0L)
        set(v) { prefs.edit().putLong("smsScannedTo", v).apply() }

    /** [smsScannedTo] for Blu's app notifications — its own, so neither source skips the other's. */
    var notifyScannedTo: Long
        get() = prefs.getLong("notifyScannedTo", 0L)
        set(v) { prefs.edit().putLong("notifyScannedTo", v).apply() }

    /**
     * Category ids she has told دخل و خرج to leave out. A way of reading the report and not a
     * fact about the ledger, which is why it lives here beside [budgetMarks] rather than in
     * either database — nothing about her money changes when this does.
     *
     * The default is [PASS_THROUGH_CATEGORIES]: a قرض out and back is one movement told in two
     * halves months apart, and counting it printed «۱۹۰٪ بیشتر از درآمدت خرج کردی» about money
     * that netted nothing. That used to be a separate switch on the month card; it is a seed
     * here instead, so there is one mechanism and it is hers.
     */
    var reportExcluded: Set<String>
        get() = read("reportExcluded", PASS_THROUGH_CATEGORIES.keys)
        set(v) = write("reportExcluded", v)

    /**
     * The first Tehran day the ledger is read from — the first of the month she chose to start
     * clean at — or 0 for everything this phone has kept. A way of reading, here beside
     * [reportExcluded] for that one's reason: nothing about her money changes when it moves.
     * Balances still read every message, goals still count every rial put aside, and 0 brings
     * every row back as it was.
     */
    var ledgerStartsOn: Long
        get() = prefs.getLong("ledgerStartsOn", 0L)
        set(v) { prefs.edit().putLong("ledgerStartsOn", v).apply() }

    private inline fun <reified T> read(key: String, fallback: T): T {
        val raw = prefs.getString(key, null) ?: return fallback
        return runCatching { JSON.decodeFromString<T>(raw) }.getOrElse {
            stashCorrupt(key, raw, it)
            fallback
        }
    }

    /**
     * A blob that stops decoding is still the only copy of itself. This read returns the
     * fallback, the caller carries on, and the first ordinary write through the setter then
     * destroys both the raw string and whatever it held — a bank balance gone without a trace.
     * So one generation of the raw is stashed under "<key>.corrupt" first, recoverable off the
     * device, and the log names the key only: the content may be a bank balance, and the
     * exception message may quote it.
     */
    private fun stashCorrupt(key: String, raw: String, cause: Throwable) {
        prefs.edit().putString("$key.corrupt", raw).apply()
        android.util.Log.w(
            "muchtoman",
            "prefs blob '$key' failed to decode (${cause.javaClass.simpleName}); raw kept at '$key.corrupt'",
        )
    }

    private inline fun <reified T> write(key: String, value: T) {
        prefs.edit().putString(key, JSON.encodeToString(value)).apply()
    }
}

/**
 * Every preference the encrypted backup carries — her own statements and the cheap settings,
 * exactly the keys [Store] writes. `smsSchema` rides along so the schema gate can judge restored
 * balances by the parser that built them: a backup from an older build lands, the gate sees the
 * old number, and the rescan rebuilds exactly as an upgrade would. Pinned by ExportTest, so a new
 * key is a deliberate decision here rather than a drive-by.
 */
val EXPORTED_PREFS: List<String> = listOf(
    "holdings", "overrides", "history", "rateHistory", "assetRates", "bankAccounts", "disabledBanks",
    "seenSms", "smsScannedTo", "smsSchema", "smsFoldNeedsRefresh", "extraBankNumbers",
    "name", "themeMode", "lockEnabled", "widgetLock", "onboarded", "smsEnabled",
    "dismissedUpdate", "reportExcluded", "ledgerStartsOn", "installmentReminder", "loans", "notifyScannedTo",
    "quipTone", "showRial", "fullAmounts", "analysisSettings", "refundLinks", "textSize", "wanted", "dailySummary",
)

/**
 * Deliberately left out, and pinned by ExportTest so nobody quietly adds one back:
 *
 * - `rates`, `stocks` — caches of public prices; the restored phone refetches them in seconds.
 * - `budgetMarks`, `filingMark`, `installmentMarks`, `quipsSeen`, `quietMark`, `summaryDay` — what *this phone* has already announced. Imported onto another
 *   phone they would silence alerts it never said, or say ones it already had.
 *
 * The family-sync token and keys are not on either list because they never lived in prefs — they
 * are `durable_meta` rows, stripped from the exported database itself (see BACKUP_STRIPPED_META
 * in Ledger.kt): a restored phone is a new device and must re-pair, or two phones would write to
 * the household as one.
 */
val EXCLUDED_PREFS: List<String> = listOf("rates", "stocks", "carCatalog", "budgetMarks", "filingMark", "installmentMarks", "quipsSeen", "quietMark", "summaryDay")

/**
 * One preference as the backup stores it, or null for a shape [Store] never writes. Pure, so the
 * typing — the part a mistake in which destroys a restored preference — is testable off-device.
 */
fun prefBackupValue(value: Any?): BackupPref? = when (value) {
    is String -> BackupPref("s", value)
    is Boolean -> BackupPref("b", value.toString())
    is Int -> BackupPref("i", value.toString())
    is Long -> BackupPref("l", value.toString())
    else -> null
}

/** The exportable slice of the prefs file, raw strings and all — decoding them is not our job. */
fun exportablePrefs(context: Context): Map<String, BackupPref> {
    val all = context.getSharedPreferences("muchtoman", Context.MODE_PRIVATE).all
    return EXPORTED_PREFS.mapNotNull { key -> prefBackupValue(all[key])?.let { key to it } }.toMap()
}

/**
 * Write a backup's preferences over this phone's, for exactly the keys a backup may carry. A key
 * the backup lacks is *removed* — restoring is replacement, and a holdings list surviving from
 * the phone's own life would be this phone's data wearing the backup's name. Keys outside
 * [EXPORTED_PREFS] — the per-phone marks, the caches — stay this phone's own on purpose.
 *
 * commit(), not apply(): the database swap runs right behind this at next-launch completion, and
 * the two halves of a restore must not be separable by a badly timed process death.
 */
fun applyRestoredPrefs(context: Context, restored: Map<String, BackupPref>, rollback: Boolean = false) {
    val prefs = context.getSharedPreferences("muchtoman", Context.MODE_PRIVATE)
    val editor = prefs.edit()
    for (key in EXPORTED_PREFS) {
        if (!rollback && (key == "lockEnabled" || key == "widgetLock") && prefs.getBoolean(key, false)) continue
        val pref = restored[key]
        if (pref == null) {
            editor.remove(key)
            continue
        }
        // A lock restored onto a phone with no fingerprint and no PIN is a lockout, not a
        // setting: the lock screen would ask for a credential the phone cannot produce.
        if (!rollback && key == "lockEnabled" && pref.v.toBoolean() && !canLock(context)) {
            editor.putBoolean(key, false)
            continue
        }
        when (pref.t) {
            "s" -> editor.putString(key, pref.v)
            "b" -> editor.putBoolean(key, pref.v.toBoolean())
            "i" -> pref.v.toIntOrNull()?.let { editor.putInt(key, it) }
            "l" -> pref.v.toLongOrNull()?.let { editor.putLong(key, it) }
            // A tag from a future build: skipped rather than guessed at.
        }
    }
    check(editor.commit()) { "Could not persist restored preferences" }
}

/**
 * Manual overrides layered on top of fetched rates, with Toman pinned at 1 on top of both.
 * Toman-in-the-bank must still count when the network is down and must not be "correctable"
 * to anything other than itself — and the same goes for the bank balances, which are already
 * Toman by the time [parseBankSms] is done with them, and for the assets she prices herself.
 */
fun effectiveRates(
    fetched: Rates,
    overrides: Map<String, Double>,
    tse: TseSnapshot = TseSnapshot(),
): Map<String, Double> =
    fetched.toman + tse.toman + overrides + TOMAN_BY_DEFINITION

/**
 * Fresh prices, but the old catalogue if the new one is empty. When the Worker's name-and-logo
 * source is the thing that is down it sends prices with no coin list at all, and taking that
 * list at face value emptied the picker and turned every held coin into a bare ticker. Names
 * and logos do not go stale the way a price does, so the last ones we saw are still right.
 */
fun mergeRates(fresh: Rates, cached: Rates): Rates = fresh.copy(
    coins = fresh.coins.ifEmpty { cached.coins },
    // GitHub is a source like any other and fails on its own. One fetch that could not reach it
    // must not retract an update note already on screen.
    latest = fresh.latest ?: cached.latest,
    // A body from before the Worker sent lines has none; the ones she already has stay.
    quips = fresh.quips ?: cached.quips,
)

/**
 * [daily] is the day's one count ([dailyPing]); null on every other fetch. [cached] is what the
 * phone already holds: its ETag goes out as If-None-Match, and a 304 hands it back as it is —
 * the body is the bulk of a fetch (the coin catalogue), and her mobile data is metered.
 */
suspend fun fetchRates(url: String, daily: String? = null, cached: Rates = Rates()): Result<Rates> = withContext(Dispatchers.IO) {
    runCatching {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 10_000
            requestMethod = "GET"
            setRequestProperty("Accept", "application/json")
            // Fetches are ten minutes apart, so a kept-alive socket is only ever a stale
            // one — reusing it is where "unexpected end of stream" came from.
            setRequestProperty("Connection", "close")
            if (daily != null) setRequestProperty("X-MuchToman-Daily", daily)
            cached.etag?.let { setRequestProperty("If-None-Match", it) }
        }
        try {
            val code = conn.responseCode
            if (code == HttpURLConnection.HTTP_NOT_MODIFIED && cached.etag != null) return@runCatching cached
            if (code !in 200..299) error("HTTP $code")
            val body = conn.inputStream.use { it.readUtf8Limited(MAX_RATES_RESPONSE_BYTES) }
            val parsed = sanitizeRates(JSON.decodeFromString<Rates>(body), url)
            if (parsed.toman.isEmpty()) error("empty rates")
            if (parsed.updatedAt <= 0L) error("invalid rates timestamp")
            // updatedAt is when the Worker last pulled real prices, not when we asked — that
            // is the number worth showing, since a cached response is still old prices.
            parsed.copy(
                etag = conn.getHeaderField("ETag")?.takeIf { it.length <= 128 && it.none(Char::isISOControl) },
            )
        } finally {
            conn.disconnect()
        }
    }
}

/** The rates Worker's `/usd-history`: epoch day → Toman per dollar. */
@Serializable
private data class UsdHistory(val days: Map<String, Double> = emptyMap())

/**
 * The dollar on each of the last [HISTORY_KEEP_DAYS] days, from the rates Worker — for the days
 * this phone never wrote a rate down. Asked at the rates origin, as [fetchWalletBalance] is.
 */
suspend fun fetchUsdHistory(ratesUrl: String): Result<Map<Long, Double>> = withContext(Dispatchers.IO) {
    runCatching {
        val rates = URL(ratesUrl)
        val endpoint = URL(rates.protocol, rates.host, rates.port, "/usd-history")
        val conn = (endpoint.openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 10_000
            requestMethod = "GET"
            instanceFollowRedirects = false
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Connection", "close")
        }
        try {
            val code = conn.responseCode
            if (code !in 200..299) error("HTTP $code")
            val body = conn.inputStream.use { it.readUtf8Limited(MAX_USD_HISTORY_BYTES) }
            JSON.decodeFromString<UsdHistory>(body).days
                .mapNotNull { (day, rate) -> day.toLongOrNull()?.let { it to rate } }
                .toMap()
        } finally {
            conn.disconnect()
        }
    }
}

/**
 * [recorded] with the days it lacks filled in from [fetched], pruned as [recordDay] prunes.
 *
 * A day this phone wrote down keeps its own rate: it is the dollar the app showed her that day,
 * and a closed month must not re-price itself because a second source reads it a percent apart.
 * A fetched rate that is no rate, or one for a day still to come, is dropped.
 */
fun backfillRates(recorded: Map<Long, Double>, fetched: Map<Long, Double>, today: Long): Map<Long, Double> {
    val filled = fetched.filter { (day, rate) -> day <= today && rate > 0.0 && rate.isFinite() } + recorded
    return filled.entries.sortedBy { it.key }.takeLast(HISTORY_KEEP_DAYS).associate { it.key to it.value }
}

/**
 * Wallet addresses go in a POST body so they do not land in URLs, edge-cache keys, or routine
 * access logs. The endpoint is deliberately derived from the configured rates origin: debug,
 * self-hosted, and release builds always ask the same Worker they already trust for prices.
 */
suspend fun fetchWalletBalance(ratesUrl: String, wallet: WalletLink): Result<WalletBalance> =
    withContext(Dispatchers.IO) {
        runCatching {
            if (!isWalletAddressFormatValid(wallet.network, wallet.address)) {
                throw WalletFetchException("invalid_address")
            }
            if (!isWalletContractFormatValid(wallet.network, wallet.contract)) {
                throw WalletFetchException("invalid_contract")
            }
            val rates = URL(ratesUrl)
            val endpoint = URL(rates.protocol, rates.host, rates.port, "/wallet-balance")
            val conn = (endpoint.openConnection() as HttpURLConnection).apply {
                connectTimeout = 10_000
                readTimeout = 15_000
                requestMethod = "POST"
                instanceFollowRedirects = false
                doOutput = true
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Connection", "close")
            }
            try {
                val request = WalletBalanceRequest(
                    network = wallet.network,
                    address = wallet.address.trim(),
                    contract = wallet.contract,
                )
                conn.outputStream.bufferedWriter(Charsets.UTF_8).use {
                    it.write(JSON.encodeToString(request))
                }

                val status = conn.responseCode
                val stream = if (status in 200..299) conn.inputStream else conn.errorStream
                val body = stream?.use { it.readUtf8Limited(MAX_WALLET_RESPONSE_BYTES) }.orEmpty()
                if (status !in 200..299) {
                    val reason = runCatching { JSON.decodeFromString<WalletError>(body).code }
                        .getOrDefault("unavailable")
                    throw WalletFetchException(reason)
                }

                val balance = JSON.decodeFromString<WalletBalance>(body)
                if (!isWalletBalanceValid(balance)) {
                    throw WalletFetchException("invalid_response")
                }
                balance
            } finally {
                conn.disconnect()
            }
        }
    }
