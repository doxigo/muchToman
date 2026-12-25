package com.doxigo.muchtoman

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.provider.Telephony
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import java.util.concurrent.TimeUnit

/**
 * The chart's safety net: one snapshot a day whether or not the app is opened, so a week of
 * not looking is a week of chart, not a hole. Runs the exact code path the app runs —
 * [snapshotDay] guards against stale rates, and [recordDay] overwrites the same day, so
 * this and an app open on the same day converge on one entry instead of arguing.
 *
 * Bar one: a day whose bank balances are behind her messages ([foldIsBehind]) is skipped, as a
 * day with stale rates is. Only the app's own scan moves those balances, so a week of not opening
 * it charted a flat bank line and then the whole week's spending as one step on the day she did.
 * ponytail: skips rather than folds — folding here would race the app's scan over the same prefs.
 */
class DailySnapshotWorker(context: Context, params: WorkerParameters) :
    CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val store = Store(applicationContext)
        val behind = foldIsBehind(applicationContext, store)
        val holdings = store.holdings
        val (rates, stocks) = coroutineScope {
            val rates = async { fetchRates(BuildConfig.RATES_URL, cached = store.cachedRates) }
            val stocks = if (holdings.any { isStockId(it.typeId) }) async { fetchTse() } else null
            rates.await() to stocks?.await()
        }
        rates.onSuccess {
            store.cachedRates = mergeRates(it, store.cachedRates)
        }
        // بورس has to be fetched here too. Without it the unattended snapshot values a
        // portfolio holding shares against rates that have none, snapshotHistory refuses the
        // whole day, and the chart quietly stops for anyone who owns a single نماد.
        stocks?.onSuccess { store.cachedStocks = it }
        val slots = Semaphore(4)
        val refreshedWallets = coroutineScope {
            holdings.filter { !it.excluded && it.wallet != null }.map { holding ->
                async {
                    slots.withPermit { fetchWalletBalance(BuildConfig.RATES_URL, holding.wallet!!) }
                        .getOrNull()?.let { holding.key to (holding to it) }
                }
            }.awaitAll().filterNotNull().toMap()
        }
        // A failed fetch still falls through: cached rates younger than a day are good enough,
        // and snapshotHistory is the one that decides.
        //
        // Under [ledgerGate]: the history write is a read-modify-write on one prefs blob, and
        // the app's own recordSnapshot does the same under the same gate — this worker landing
        // between its read and its write silently dropped the day it had just recorded.
        if (!behind) ledgerGate.withLock {
            snapshotDay(
                store.history,
                store.rateHistory,
                listHoldings(
                    refreshedSnapshotHoldings(store.holdings, refreshedWallets),
                    store.smsEnabled, store.bankAccounts, store.disabledBanks,
                    canReadNotifications(applicationContext),
                ),
                effectiveRates(store.cachedRates, store.overrides, store.cachedStocks),
                store.cachedRates.updatedAt,
                System.currentTimeMillis(),
                // The bourse cache keeps its own clock, and it is the one price nobody refetched
                // while the phone was abroad or the fetch above failed — passed so a stockholder's
                // "good" daily point cannot value shares at week-old prices. See [snapshotHistory].
                store.cachedStocks.updatedAt,
                staleIds = store.cachedRates.staleIds,
                assetRates = store.assetRates,
                live = store.cachedRates.toman + store.cachedStocks.toman,
                // What she wants to buy is charted too, never counted — see `Wishlist.kt`.
                ids = recordedRateIds(store.holdings, store.wanted),
            )?.let { store.history = it.history; store.rateHistory = it.rates; store.assetRates = it.assets }
        }
        // AndWait: doWork returning is what makes this process killable again, and a
        // fire-and-forget redraw would race that.
        updateTotalWidgetAndWait(applicationContext)
        return Result.success()
    }
}

/**
 * Whether a bank message, or a Blu notification, has landed since the app last folded them into
 * the balances the total counts — strictly after each watermark, which the scan itself has read.
 */
suspend fun foldIsBehind(context: Context, store: Store): Boolean {
    val extra = extraLookup(store.extraBankNumbers)
    if (store.smsEnabled && canReadSms(context) &&
        readSmsInbox(context, store.smsScannedTo + 1).any { bankOf(it.from, extra) != null }
    ) return true
    return canReadNotifications(context) &&
        runCatching { DurableDb.get(context).smsSource().fromSince(BLU_APP, store.notifyScannedTo + 1) }
            .getOrDefault(emptyList()).isNotEmpty()
}

/** Idempotent; KEEP means calling this on every app start never resets the schedule. */
fun scheduleDailySnapshot(context: Context) {
    WorkManager.getInstance(context).enqueueUniquePeriodicWork(
        "daily-snapshot",
        ExistingPeriodicWorkPolicy.KEEP,
        PeriodicWorkRequestBuilder<DailySnapshotWorker>(24, TimeUnit.HOURS)
            .setConstraints(
                Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build(),
            )
            .build(),
    )
}

/**
 * How often the ledger is looked at while the app is closed *without being asked to*.
 *
 * Six hours is no longer the freshness of anything: [SmsReceiver] runs the watch within seconds of
 * a bank message landing, and this schedule is the net under it. What falls through is real —
 * `RECEIVE_SMS` denied on its own, an OEM that quietly stops delivering the broadcast, a message
 * that arrived before the permission did — and in every one of those cases four sweeps a day is
 * what keeps «۸۰٪ رفته» arriving the same day rather than never.
 */
private const val LEDGER_WATCH_HOURS = 6L

private const val LEDGER_WATCH_WORK = "ledger-watch"

/**
 * What this work was called when it only watched budgets, cancelled on the way past.
 *
 * The unique name is the platform's identity for a schedule, and the enqueued spec names the worker
 * class that is going to run — so a rename of the class alone would leave every phone that already
 * keeps a budget scheduled against a class that no longer exists. Cancelling the old name and
 * enqueueing the new one is the arrangement with no way to get it half right, and it costs one
 * no-op call on every phone that never had the old work.
 *
 * ponytail: droppable once no install can still be carrying a v1.1.x schedule.
 */
private const val LEGACY_BUDGET_WATCH_WORK = "budget-watch"

/**
 * The unattended half of the app: the only thing that reads the inbox while she is not looking, and
 * the only thing that speaks while the app is closed.
 *
 * Reached two ways — by [SmsReceiver] seconds after a bank message lands, and by
 * [scheduleLedgerWatch]'s six-hour sweep for whatever the broadcast path missed. The same worker on
 * both on purpose: one definition of what a wakeup does, however the wakeup came about.
 *
 * It runs the same pipeline the app runs on every foreground — ingest, derive, then read the
 * ledger — because both things it might say are figures over her transactions and there is no
 * shortcut to either that is not a second, disagreeing definition. Every step of that pipeline is
 * already total and idempotent, which is the property that makes running it from here safe: a scan
 * that lands at the same moment as an app open produces the same rows.
 *
 * Nothing is written that she can see except a notification. No balance, no snapshot, no widget —
 * this worker's whole output is «a budget of yours crossed a line», «an installment falls due»,
 * «something landed that nobody has filed» and, once she asked for a voice, «زنده‌ای؟» — and
 * [announceBudgets], [announceInstallments], [announceFiling] and [announceQuiet] are what decide
 * whether any is worth saying.
 *
 * On a phone that belongs to a household, one more thing: the family sync runs here too, so a
 * spend reaches the rest of the family the minute its message lands rather than the next time
 * this phone's owner happens to open the app — her shared دارایی with it — and whatever the family
 * pushed while the app was closed is already in the ledger before she next looks. Once she has asked
 * for it, each of their transactions that sync brought gets a note of its own ([notifyFamily]).
 */
class LedgerWatchWorker(context: Context, params: WorkerParameters) :
    CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext
        val store = Store(app)
        val durable = DurableDb.get(app)
        // Every check before anything expensive. A phone with nothing to watch, or one where she
        // has turned the notifications off, must pay for this wakeup with a SQLite read and a
        // preference lookup — not with a rebuild of the ledger it was never going to say anything
        // about. A household is its own reason to go on: the sync must not answer to the
        // notification permission, or turning alerts off would silently stop her spends reaching
        // the family.
        val goals = durable.goals().active()
        val budgets = goals.any { it.kind == GoalKind.CAP }
        // An installment or a cheque only has something to say while its reminder is on.
        val reminders = store.installmentReminder >= 0 &&
            goals.any { it.kind == GoalKind.INSTALLMENT || it.isCheque && it.endsOn == null }
        val announce = (budgets || reminders || store.smsEnabled || canReadNotifications(app)) &&
            canNotify(app)
        val session = loadSession(durable)
        if (!announce && session == null) {
            ledgerLanded.tryEmit(Unit)
            return Result.success()
        }

        val derived = DerivedDb.get(app)
        val extra = extraLookup(store.extraBankNumbers)
        val watched = runCatching {
            // The same [ledgerGate] the app's publishLedger holds around its read → announce →
            // mark: the marks the announce helpers write are get-then-set on prefs, and this
            // worker interleaving with a foreground publish was an alert said twice or a mark
            // lost. The gate is not reentrant; nothing under this lock takes it again.
            ledgerGate.withLock {
                refreshLedger(app, durable, derived, extra)
                if (announce) {
                    // One read of the ledger for both. Two would be two walks over four thousand rows
                    // and, worse, two answers to «what is in the ledger right now».
                    val view = watchedView(store, derived, durable)
                    announceBudgets(app, store, view.budgets)
                    announceInstallments(app, store, view.installments, view.cheques + view.receivedCheques)
                    announceFiling(app, store, view)
                    announceQuiet(app, store, view.entries)
                }
            }
            // The screen she has open reads what this just stored; outside the gate, as the
            // publish it asks for takes the same one.
            ledgerLanded.tryEmit(Unit)
            Result.success()
        }.getOrElse {
            // Retry rather than success: a failed read here is an alert that did not happen, and
            // WorkManager's backoff is a better answer than waiting six hours for the next one.
            logFailure("ledger watch failed", it)
            Result.retry()
        }

        if (session != null) {
            // Best effort, outside the gate — network I/O must not hold up a foreground publish —
            // and outside the retry: offline here is normal, the rows are safe on this phone, and
            // the next wakeup or app open sends them.
            runCatching {
                // Her دارایی rides along. Left to app opens, a transfer into her account reached
                // the family as a transaction within seconds while her shared balance sat at
                // her last open for days, and the family total was short by the whole transfer.
                val assets = runCatching { sharedAssetsNow(app, store, durable) }.getOrNull()
                val result = syncNow(durable, derived, session, assets = assets)
                // Pulled rows sit in durable until a derive folds them in, and the foreground
                // won't repeat it: this pull advanced the cursor, so its own sync receives nought.
                if (result.received > 0 || needsDerive(derived, durable)) {
                    derive(durable, derived, extra)
                    ledgerLanded.tryEmit(Unit)
                }
                // Their transactions, a note each, once she asked for that. After the derive, so
                // the rows the sync named are in the ledger to be read.
                if (store.familyNotes && result.arrived.isNotEmpty()) {
                    notifyFamily(app, familyNews(ledgerEntries(derived, durable).entries, result.arrived, System.currentTimeMillis()))
                }
                // The categories the household leaves out of the report, landed on this phone's
                // own setting while the app is closed — the report has to open on the family's
                // answer rather than wait for a foreground sync to repeat what this one learnt.
                readReportExclusions(durable)?.ids?.toSet()?.let { excluded ->
                    if (excluded != store.reportExcluded) store.reportExcluded = excluded
                }
            }.onFailure { logFailure("background family sync failed", it) }
        }
        return watched
    }
}

/** Every bank message since the last look into the ledger, and the ledger rebuilt if that or a parser fix calls for it. */
private suspend fun refreshLedger(context: Context, durable: DurableDb, derived: DerivedDb, extra: Map<String, Bank>) {
    val added = ingestBankSms(context, durable, extra)
    if (added > 0 || needsDerive(derived, durable)) derive(durable, derived, extra)
}

/**
 * The ledger as the screen reads it, for what the workers say about it. The same exclusion set the
 * screen reads, or a worker would announce a roof over money دخل و خرج leaves out — see
 * [budgetRows]. And the same start, or it would count a backlog out of months she has set aside.
 */
private suspend fun watchedView(store: Store, derived: DerivedDb, durable: DurableDb): LedgerView = ledgerView(
    derived, durable,
    excluded = store.reportExcluded,
    startsOn = store.ledgerStartsOn,
    disabledBanks = store.disabledBanks,
    // The rates the app last cached, so a plan in dollars is reminded of at the figure its card
    // shows — see [installmentPaymentRial].
    rates = effectiveRates(store.cachedRates, store.overrides, store.cachedStocks),
    rateHistory = store.rateHistory,
    assetRates = store.assetRates,
)

private const val DAILY_SUMMARY_WORK = "daily-summary"

/**
 * The daily summary's run: at her hour, read the ledger as the watch does and say what needs her —
 * see [announceSummary] and `Summary.kt`.
 *
 * A one-time run that books tomorrow's rather than a 24-hour periodic one: WorkManager counts a
 * period from when the last run finished, so a summary Doze held back ten minutes a day would have
 * crept to ten at night within a week. No exact alarm either — a summary a few minutes late is the
 * same summary, and the permission is one more thing to ask her for.
 *
 * Always succeeds. Tomorrow's run is appended behind this one, and a chain whose link fails takes
 * every link after it down with it.
 */
class DailySummaryWorker(context: Context, params: WorkerParameters) :
    CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext
        val store = Store(app)
        val hour = store.dailySummary
        if (hour < 0) return Result.success()
        // Tomorrow's first, so a failure below costs one summary and not every one after it.
        scheduleDailySummary(app, hour, ExistingWorkPolicy.APPEND_OR_REPLACE)
        val now = System.currentTimeMillis()
        if (store.summaryDay == tehranDay(now) || !canNotify(app)) return Result.success()
        runCatching {
            val durable = DurableDb.get(app)
            val derived = DerivedDb.get(app)
            // Under [ledgerGate] for the watch's reason: the marks are get-then-set on prefs.
            ledgerGate.withLock {
                refreshLedger(app, durable, derived, extraLookup(store.extraBankNumbers))
                val view = watchedView(store, derived, durable)
                announceSummary(app, store, view.installments, view.cheques + view.receivedCheques, view.budgets, now)
            }
            ledgerLanded.tryEmit(Unit)
        }.onFailure { logFailure("daily summary failed", it) }
        return Result.success()
    }
}

/**
 * Books the next summary at [hour] in Tehran, or takes it off the books at -1. [policy] is KEEP on
 * app start, so opening the app never moves a run already booked; REPLACE when she changes the hour;
 * APPEND_OR_REPLACE from the run itself — KEEP would see the running run and book nothing, REPLACE
 * would cancel it.
 */
fun scheduleDailySummary(context: Context, hour: Int, policy: ExistingWorkPolicy = ExistingWorkPolicy.KEEP) {
    val work = WorkManager.getInstance(context)
    if (hour < 0) {
        work.cancelUniqueWork(DAILY_SUMMARY_WORK)
        return
    }
    work.enqueueUniqueWork(
        DAILY_SUMMARY_WORK,
        policy,
        OneTimeWorkRequestBuilder<DailySummaryWorker>()
            .setInitialDelay(dailySummaryDelay(hour, System.currentTimeMillis()), TimeUnit.MILLISECONDS)
            .build(),
    )
}

/**
 * Her دارایی as the app would share it if she opened it now: the same [assetShareItems], priced
 * with the rates the app last cached, over her balances with every bank message since her last
 * open folded in ([foldUnseen] — in memory, so the scan stays the only writer of the balances).
 * Null while sharing is off or a fold rebuild is pending, which leaves the shared record standing.
 */
private suspend fun sharedAssetsNow(context: Context, store: Store, durable: DurableDb): List<AssetShareItem>? {
    if (!durable.meta().get(META_SYNC_SHARE_ASSETS).toBoolean() || store.smsFoldNeedsRefresh) return null
    val inbox = if (store.smsEnabled) readSmsInbox(context, store.smsScannedTo) else emptyList()
    val notes = durable.smsSource().fromSince(BLU_APP, store.notifyScannedTo).map { RawSms(it.sender, it.body, it.at) }
    return assetShareItems(
        holdings = store.holdings.filterNot { it.id.startsWith(DEMO_PREFIX) },
        rates = effectiveRates(store.cachedRates, store.overrides, store.cachedStocks),
        coins = store.cachedRates.coins,
        stocks = store.cachedStocks.stocks,
        smsEnabled = store.smsEnabled,
        bankAccounts = foldUnseen(store.bankAccounts, store.seenSms, inbox + notes, extraLookup(store.extraBankNumbers)),
        disabledBanks = store.disabledBanks,
        familyExcluded = parseExcludedBanks(durable.meta().get(META_SYNC_EXCLUDED_BANKS)),
        notified = canReadNotifications(context),
    )
}

/**
 * Watch the ledger, or stop watching once there is nothing to watch.
 *
 * Scheduled by whether there is anything to say rather than KEEP-on-every-start, which is the one
 * place this differs from [scheduleDailySnapshot] and the reason is the asymmetry: the snapshot has
 * something to do on every phone, and this has something to do only on a phone that keeps a budget,
 * wants an installment reminded, or reads bank messages. Cancelling when the last of those goes is
 * what keeps a feature she is not using from waking her phone four times a day for ever.
 *
 * [wanted] is that question already answered by the caller, because the two halves of it live in
 * two different places — the goals table and her SMS switch — and the callers have both to hand.
 */
fun scheduleLedgerWatch(context: Context, wanted: Boolean) {
    val work = WorkManager.getInstance(context)
    work.cancelUniqueWork(LEGACY_BUDGET_WATCH_WORK)
    if (!wanted) {
        work.cancelUniqueWork(LEDGER_WATCH_WORK)
        return
    }
    work.enqueueUniquePeriodicWork(
        LEDGER_WATCH_WORK,
        // KEEP, so the schedule is not reset every time the app is opened — which would push the
        // next run six hours out on a phone she opens every morning, i.e. never run it at all.
        ExistingPeriodicWorkPolicy.KEEP,
        PeriodicWorkRequestBuilder<LedgerWatchWorker>(LEDGER_WATCH_HOURS, TimeUnit.HOURS)
            // No network constraint on purpose: everything this needs is the inbox and two local
            // databases, and neither alert must wait for Wi-Fi.
            .build(),
    )
}

/** The receiver's one-shot runs of the watch, named apart from the schedule so neither owns the other. */
private const val LEDGER_WATCH_NOW_WORK = "ledger-watch-now"

/**
 * How long after the broadcast the watch runs. SMS_RECEIVED reaches us and the default SMS app in
 * parallel, and only that app writes the message into the store [readSmsInbox] reads — run at once
 * and the message this is about is the one message not there yet. A few seconds is comfortably past
 * that write, and «the second it arrives» to a person.
 */
private const val LEDGER_WATCH_NOW_DELAY_SECONDS = 5L

/**
 * The real-time half of what [scheduleLedgerWatch] does four times a day: a bank message has just
 * landed, so run [LedgerWatchWorker] now rather than at the next tick.
 *
 * The receiver deliberately knows nothing the worker does not. It ingests nothing, parses no body,
 * and posts no notification — it answers one question, «was that a bank?», with the same [bankOf]
 * the ingest gate uses, and enqueues the exact worker the schedule runs. Anything the broadcast
 * path misses — permission denied, an OEM that drops the broadcast — is therefore not a second
 * code path half-covered, it is the same code path on the six-hour net.
 *
 * The sender check is not an optimisation. The alternative is this app's process waking for every
 * verification code and family message a phone receives, which is a battery cost paid to banks'
 * spam competitors — and the check is one map lookup against the same numbers ingest would refuse
 * anyway.
 */
class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        // Everything below used to run right here, on Main: Store() faults the whole prefs file
        // in on first touch, and extraBankNumbers is a JSON decode — paid inside whatever frame
        // the foreground app was drawing. goAsync moves it to a worker thread. The platform's
        // budget for a goAsync receiver is about ten seconds before it declares the process
        // hung; this work is milliseconds, and the budget is respected by keeping the handler
        // this small — never by starting anything slow here. finish() must run on every path,
        // or the system holds the process (and its wakelock) for that whole allowance.
        val pending = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                val store = Store(context)
                if (!store.smsEnabled) return@launch
                // getMessagesFromIntent reassembles a long message's parts, but the sender is on every
                // part, so any() is asking one question however the message was split. Wrapped because a
                // malformed PDU from a broken SMSC throws inside the platform's parser, and a message this
                // app cannot even look at must not crash it.
                val extra = extraLookup(store.extraBankNumbers)
                val fromBank = runCatching {
                    Telephony.Sms.Intents.getMessagesFromIntent(intent)
                        .any { bankOf(it?.originatingAddress.orEmpty(), extra) != null }
                }.getOrDefault(false)
                if (!fromBank) return@launch
                watchLedgerSoon(context)
            } finally {
                pending.finish()
            }
        }
    }
}

/** Run [LedgerWatchWorker] in a few seconds — for [SmsReceiver] and [BankNotificationListener]. */
fun watchLedgerSoon(context: Context) {
    WorkManager.getInstance(context).enqueueUniqueWork(
        LEDGER_WATCH_NOW_WORK,
        // APPEND_OR_REPLACE, never REPLACE: a purchase and its balance line arrive as two
        // messages seconds apart, and REPLACE would cancel a run already past its marks but
        // not yet past its notify — an alert written down as said and never posted. Appending
        // runs again after, and a run with nothing new says nothing.
        ExistingWorkPolicy.APPEND_OR_REPLACE,
        OneTimeWorkRequestBuilder<LedgerWatchWorker>()
            .setInitialDelay(LEDGER_WATCH_NOW_DELAY_SECONDS, TimeUnit.SECONDS)
            .build(),
    )
}

/**
 * Whether the phone will let this app's background work run when it is due.
 *
 * Doze and App Standby are the stock behaviour and are not the problem: the system delivers
 * SMS_RECEIVED to a manifest receiver either way. The problem is what every OEM layers over them —
 * MIUI, EMUI, One UI, ColorOS all suspend backgrounded apps far harder than AOSP does, and on those
 * phones a spend can go quiet until the six-hour sweep. Exemption is the one lever the platform
 * offers to ask for that to stop.
 *
 * True is not a promise. An OEM's own «autostart» switch lives outside this API and cannot be read
 * or asked for at all, so a phone can report itself unrestricted here and still throttle the
 * receiver. It is the difference between the app knowing it has a problem and knowing it does not
 * have *this* problem.
 */
fun backgroundUnrestricted(context: Context): Boolean {
    val power = context.getSystemService(PowerManager::class.java) ?: return true
    return runCatching { power.isIgnoringBatteryOptimizations(context.packageName) }
        .getOrDefault(true)
}

/**
 * Ask to be exempted, and fall back to the list she can do it from by hand.
 *
 * The direct request is one dialog with one Yes in it, which is the whole reason to prefer it. It
 * is also the one an OEM is most likely to have removed — hence the settings-list fallback, which
 * is a longer road to the same switch but exists on every build. Returns false when neither opens,
 * which is a phone this app cannot help and must not pretend it has.
 */
@SuppressLint("BatteryLife")
fun askBackgroundExemption(context: Context): Boolean {
    val direct = Intent(
        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
        Uri.fromParts("package", context.packageName, null),
    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    if (runCatching { context.startActivity(direct) }.isSuccess) return true
    val list = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return runCatching { context.startActivity(list) }.isSuccess
}
