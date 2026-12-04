package com.doxigo.muchtoman

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * The only thing in this app that speaks while it is closed.
 *
 * There are three channels for three things she asked to hear about: a budget she set has crossed a
 * line, a transaction has landed — filed by a rule, or waiting for her to say what it was — and an
 * installment of hers is about to fall due. Nothing on those fires because the app was opened,
 * because a price moved, or because a week went by — the rule the reward system already runs on,
 * applied to the one surface that can interrupt her.
 *
 * The fourth channel is the one exception, and it goes with the voice set in تنظیمات (`Quips.kt`),
 * شوخ unless she changed it: a ledger that has gone [QUIET_AFTER_DAYS] days without a spend gets
 * asked after — which is a joke, and also the likeliest sign that this phone stopped hearing from
 * her bank. The same voice puts a line on top of the budget and installment notes. At ساده, and
 * always in lite, neither happens and every note reads exactly as it did.
 *
 * The fifth is off until she switches it on, on the خانواده page: a household member's transaction
 * has reached this phone. Late by nature — see [notifyFamily] — so it is quiet by default.
 *
 * ## Why any of this exists
 *
 * A budget that is only true while the app is open is a scoreboard. «۸۰٪ رفته» is worth knowing at
 * the till, and by the time she next opens the app the decision it was for has been made. The
 * backlog is the same argument on a different clock: «این چی بود؟» is one tap on the day it happened
 * — see `Filing.kt`. Both have to reach her where she is, which on Android means a notification and
 * therefore a permission. It is asked for once, beside `READ_SMS`, on the first-run sheet that says
 * what each is for — see `Onboarding.kt` — and after that only when she reaches for it.
 *
 * ## Two channels, so either can be silenced without the other
 *
 * Both are IMPORTANCE_DEFAULT now that `SmsReceiver` makes them prompt: a budget crossing is a
 * decision she can still make, and a transaction note that arrives while the purchase is still in
 * her hand is the moment worth a sound — six hours later it was only homework, which is what it
 * used to be and why this channel used to be IMPORTANCE_LOW. The split remains so a household that
 * wants budget alerts and no transaction notes — or the reverse — is one switch in Android's own
 * settings, not an uninstall, and either can be turned back down there too.
 *
 * ## One note per thing, and what «thing» means on each channel
 *
 * A budget is one conversation, so it gets one note that is replaced: «۸۰٪» followed by «۹۵٪» is
 * that conversation moving on, not two of them.
 *
 * A transaction is not. Each is a separate question with its own answer and its own clock, and the
 * backlog used to get one note that each new arrival overwrote — so two spends five minutes apart
 * left one line on her lock screen and the first receipt quietly stopped existing. Now every
 * transaction gets its own note, tagged with its `ref`, stacked under a group summary the platform
 * bundles them into and capped at [LANDED_NOTE_LIMIT] so a Thursday cannot fill the shade. Opening
 * the app takes the whole stack back at once — see [clearFilingNote].
 *
 * Beyond that: nothing is ongoing, nothing is a foreground service, and every note is dismissible
 * and opens the screen it is about.
 */

/** «بودجه» — one of the two channels. Named so it can be silenced on its own in Android's settings. */
private const val BUDGET_CHANNEL = "budget"

/** «دسته‌بندی» — the quiet one. See [ensureFilingChannel] for why it is quiet. */
private const val FILING_CHANNEL = "filing"

/** «قسط» — the reminder before a payment falls due, silenceable on its own like the other two. */
private const val INSTALLMENT_CHANNEL = "installment"

/** One id for every reminder, with the plan's id as the tag — [BUDGET_NOTE_ID]'s arrangement. */
private const val INSTALLMENT_NOTE_ID = 4

/** «احوال‌پرسی» — the quiet note's channel, silenceable on its own. See [announceQuiet]. */
private const val QUIET_CHANNEL = "quiet"

/** One quiet note at most, untagged: a second quiet spell replaces the first. */
private const val QUIET_NOTE_ID = 5

/**
 * One id for every budget note, with the goal's id as the tag.
 *
 * Tag-plus-id is what the platform offers for "one of a set", and it is collision-free by
 * construction — hashing goal ids into an int space is not, and two budgets whose notes replaced
 * each other would be a bug nobody could reproduce.
 */
private const val BUDGET_NOTE_ID = 1

/**
 * One id for every transaction note, with the transaction's `ref` as the tag.
 *
 * The same tag-plus-id arrangement [BUDGET_NOTE_ID] uses, and for the same reason: `ref` is already
 * the primary key of the row, so it is collision-free without hashing anything into an int space.
 * It is also what makes the whole stack findable — see [clearFilingNote], which asks the platform
 * for everything it has posted under this id rather than keeping a list of its own that could drift.
 *
 * There is one more thing it buys, quietly: a phone upgrading from the build that posted a single
 * untagged note at this id still has that note live, and it comes down with the rest.
 */
private const val FILING_NOTE_ID = 2

/**
 * The line over the stack: how many landed, and how much is waiting in all.
 *
 * Untagged and separate from [FILING_NOTE_ID], so [clearFilingNote] can tell the summary from the
 * notes it summarises without inspecting either. When only one transaction has landed the platform
 * shows that note and hides this — which is why [filingAlertTitle] still reads correctly alone.
 */
private const val FILING_SUMMARY_ID = 3

/**
 * What bundles the transaction notes together.
 *
 * Without it, four spends are four separate lines competing with everything else in her shade;
 * with it they are one entry she can expand, and the platform takes the summary down on its own
 * once she has swiped the last child away.
 */
private const val FILING_GROUP = "com.doxigo.muchtoman.FILING"

/** «خانواده» — the household's transactions, a note each, once she asks. See [notifyFamily]. */
private const val FAMILY_CHANNEL = "family"

/** One id for every household note, with the row's `ref` as the tag — [FILING_NOTE_ID]'s arrangement. */
private const val FAMILY_NOTE_ID = 6

/** The line over them, untagged — [FILING_SUMMARY_ID]'s arrangement. */
private const val FAMILY_SUMMARY_ID = 7

/** Their own bundle: under hers, the summary's «تا یادته» would be asking her about their spends. */
private const val FAMILY_GROUP = "com.doxigo.muchtoman.FAMILY"

/** «خلاصهٔ روزانه» — the one note a day she asked for in place of the rest. See `Summary.kt`. */
private const val SUMMARY_CHANNEL = "summary"

/** One summary at most, untagged: today's replaces yesterday's. */
private const val SUMMARY_NOTE_ID = 8

/** Read by [MainActivity] to open on the screen a notification was about. */
const val EXTRA_OPEN_TAB = "com.doxigo.muchtoman.OPEN_TAB"

/**
 * Set by the filing note, which asks for something rather than reporting something — so it opens the
 * deck that answers it rather than a screen she would then have to find her way out of.
 */
const val EXTRA_OPEN_DECK = "com.doxigo.muchtoman.OPEN_DECK"

/**
 * Set by the «تراکنش» launcher shortcut (src/full/res/xml/shortcuts.xml), which opens the hand-entry
 * sheet: cash paid at the till, written down from the home screen without finding the pill first.
 */
const val EXTRA_ADD_TXN = "com.doxigo.muchtoman.ADD_TXN"

/**
 * لفظ روی قفل‌صفحه — the public face of every note: the kind of news and nothing else, no
 * merchant, no figure, no category. Android shows it on a secure lock screen only when she has
 * hidden sensitive content there, which is not its default; with the app lock on the lock screen
 * shows no note at all — see [withLockFace]. The PWA's notes say the same words (plans.ts).
 */
internal fun budgetPublicTitle(): String = "خبری از بودجه"

internal fun landedPublicTitle(): String = "تراکنش تازه"

internal fun filingPublicTitle(count: Int): String =
    if (count > 1) "${faNumber(count.toDouble())} تراکنش تازه" else landedPublicTitle()

internal fun installmentPublicTitle(plan: Goal): String = if (plan.isBill) "یادآوری خرج ثابت" else "یادآوری قسط"

internal fun chequePublicTitle(): String = "یادآوری چک"

internal fun quietPublicTitle(): String = "احوال‌پرسی"

internal fun familyPublicTitle(): String = "خبری از خانواده"

internal fun summaryPublicTitle(): String = "خلاصهٔ روزانه"

internal fun publicBody(): String = "جزئیات توی برنامه"

/**
 * Whether a notification posted right now would actually appear.
 *
 * Both halves are load-bearing. From API 33 the runtime permission may be denied; on every version
 * she can switch the app's notifications off in system settings, and a feature that promises to
 * tell her something must be able to find out that it cannot.
 */
fun canNotify(context: Context): Boolean {
    if (
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
        PackageManager.PERMISSION_GRANTED
    ) {
        return false
    }
    return NotificationManagerCompat.from(context).areNotificationsEnabled()
}

/**
 * Creates the channel if it is not already there. Idempotent, and cheap enough to call before
 * every post rather than tracking whether it has been done.
 *
 * IMPORTANCE_DEFAULT, which makes a sound: this is the one thing the app has to say while it is
 * closed, and a silent budget alert is a budget alert that arrives tomorrow. She can turn the
 * sound off per channel in Android's settings, and the channel exists so that is one tap and not
 * "turn off notifications for this app".
 */
private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(BUDGET_CHANNEL) != null) return
    manager.createNotificationChannel(
        NotificationChannel(
            BUDGET_CHANNEL,
            "بودجه",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "وقتی خرج یک دسته به بودجه‌ای که گذاشتی نزدیک می‌شه یا از اون می‌گذره."
            setShowBadge(true)
        },
    )
}

/**
 * The transaction channel, created the same way and for the same reasons.
 *
 * IMPORTANCE_DEFAULT, like «بودجه» — but it was IMPORTANCE_LOW until `SmsReceiver` existed, and the
 * old reasoning is worth keeping: a note that trailed the spend by up to six hours was homework,
 * and homework belongs in the shade. Now the note lands while the purchase is still in her hand,
 * and a sound at that moment is the difference between filing it in one tap and the small
 * archaeology `Filing.kt` describes. She can turn it back down per channel in Android's settings —
 * and a phone whose channel already exists keeps whatever weight it has, because the platform lets
 * an app lower an existing channel but never raise one.
 */
private fun ensureFilingChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(FILING_CHANNEL) != null) return
    manager.createNotificationChannel(
        NotificationChannel(
            FILING_CHANNEL,
            "دسته‌بندی",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "وقتی تراکنش تازه‌ای می‌رسه — چه منتظر دسته‌بندی، چه خودکار ثبت‌شده."
            setShowBadge(true)
        },
    )
}

/**
 * The installment channel, made the way the other two are — and the cheque reminder's too, since
 * both are one setting's window. Created every time rather than once: the platform renames an
 * existing channel when asked again, which is how a phone made before cheques learns their name,
 * and it never raises a weight she has turned down.
 */
private fun ensureInstallmentChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    manager.createNotificationChannel(
        NotificationChannel(
            INSTALLMENT_CHANNEL,
            "قسط و چک",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "یادآوری سررسید قسط‌ها و چک‌هایی که ثبت کردی."
            setShowBadge(true)
        },
    )
}

/**
 * The household's channel, made as soon as she switches it on so its own switch is in Android's
 * settings when she goes looking.
 *
 * IMPORTANCE_LOW — the weight [ensureFilingChannel] had while its notes trailed the spend by hours.
 * These always can: this phone hears of a member's spend only when it next syncs. A note that late
 * belongs in the shade rather than in her ear, least of all from the sweep that runs through the
 * night. She can raise it there.
 */
internal fun ensureFamilyChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(FAMILY_CHANNEL) != null) return
    manager.createNotificationChannel(
        NotificationChannel(
            FAMILY_CHANNEL,
            "خانواده",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "تراکنش‌های بقیه‌ی اعضای خانواده؛ ممکنه چند ساعت دیر برسن."
            setShowBadge(true)
        },
    )
}

/**
 * The summary's channel, made as soon as she picks an hour so its switch is in Android's settings
 * when she goes looking. IMPORTANCE_DEFAULT: it comes at the hour she chose to hear it.
 */
internal fun ensureSummaryChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(SUMMARY_CHANNEL) != null) return
    manager.createNotificationChannel(
        NotificationChannel(
            SUMMARY_CHANNEL,
            "خلاصهٔ روزانه",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "روزی یه بار، قسط‌ها و چک‌ها و بودجه‌هایی که باید حواست بهشون باشه."
            setShowBadge(true)
        },
    )
}

/** The quiet channel, made the way the others are — as soon as she picks a voice, not on first post. */
private fun ensureQuietChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(QUIET_CHANNEL) != null) return
    manager.createNotificationChannel(
        NotificationChannel(
            QUIET_CHANNEL,
            "احوال‌پرسی",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "وقتی چند روز خرجی نبینیم، حالت رو می‌پرسیم."
            setShowBadge(false)
        },
    )
}

/**
 * Where a budget note goes when it is tapped: the budget screen, and the budget screen only.
 *
 * SINGLE_TOP with CLEAR_TOP so it reuses the activity she already has rather than stacking a
 * second one — [MainActivity.onNewIntent] is what reads the extra in that case. One PendingIntent
 * for every budget on purpose: they all lead to the same screen, so distinguishing them would only
 * buy the platform more objects to keep.
 */
private fun openBudgets(context: Context): PendingIntent = destination(context, 0) {
    it.putExtra(EXTRA_OPEN_TAB, Tab.BUDGET.name)
}

/**
 * Where the filing note goes: straight into the deck, which is the answer to the question it asked.
 *
 * The deck rather than the دفتر tab, because this note is a request and the tab is only the room the
 * request is answered in. It is safe to land on even when there is nothing left — a deck with no
 * cards is the «مرور هفتگی» summary, which is a reasonable place to arrive at from a note about a
 * backlog she has since cleared on the other phone.
 */
private fun openDeck(context: Context): PendingIntent = destination(context, 1) {
    it.putExtra(EXTRA_OPEN_DECK, true)
}

/**
 * Where a filed-only note goes: the دفتر tab, where the row it reported is the newest thing on
 * screen. Not the deck — a note that says «ثبت شد» has nothing for the deck to ask, and landing her
 * in the weekly summary would answer a question she did not tap to ask. Refiling from the timeline
 * is one tap on the row, which is exactly the veto the note offered.
 */
private fun openLedgerTab(context: Context): PendingIntent = destination(context, 2) {
    it.putExtra(EXTRA_OPEN_TAB, Tab.LEDGER.name)
}

/**
 * The widget's tap: the app as she left it. Its own request code and the same CLEAR_TOP|SINGLE_TOP
 * as the notes — on code 0 a widget redraw rewrote the budget note's extras (and the other way
 * round), and without SINGLE_TOP a tap with the app in the background stacked a second activity
 * and a second AppVm scanning and syncing beside the first.
 */
fun openFromWidget(context: Context): PendingIntent = destination(context, 3) {}

/**
 * One activity, reached four ways.
 *
 * [requestCode] is the whole reason this is a function. Two PendingIntents are the same
 * PendingIntent as far as the platform is concerned when their intents match on component, action,
 * data, type and categories — and **neither extras nor launch flags are compared**. These differ in
 * nothing but their extra, so with one request code the second `FLAG_UPDATE_CURRENT` would silently
 * rewrite the first's extras (keeping the first's flags): tapping a budget alert would open the
 * review deck, and no test on a JVM could ever catch it.
 */
private fun destination(context: Context, requestCode: Int, extra: (Intent) -> Unit): PendingIntent {
    val intent = Intent(context, MainActivity::class.java)
        .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .also(extra)
    return PendingIntent.getActivity(
        context,
        requestCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
}

/**
 * The redacted note a secure lock screen shows in place of the real one.
 *
 * Same channel, icon, colour, category and destination as its private counterpart — tapping it
 * from the lock screen goes where the full note would have gone — but the words are the vague
 * ones above, with no BigText, no ticker and no count for anything on the lock screen to read.
 */
private fun publicVersion(
    context: Context,
    channel: String,
    category: String,
    title: String,
    intent: PendingIntent,
): Notification = NotificationCompat.Builder(context, channel)
    .setSmallIcon(R.drawable.ic_toman)
    .setColor(0xFF0A423B.toInt())
    .setContentTitle(title)
    .setContentText(publicBody())
    .setCategory(category)
    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
    .setAutoCancel(true)
    .setContentIntent(intent)
    .build()

/**
 * Finishes a note with its lock-screen face.
 *
 * VISIBILITY_PRIVATE and [publicVersion] are the platform's redaction, but Android only uses them
 * when she has hidden sensitive content on the lock screen — its default shows the full note. So
 * with the app lock on the note is VISIBILITY_SECRET, the one visibility a secure lock screen
 * honours whatever that setting says: a figure she locked inside the app must not sit readable over
 * the phone's own lock. The note itself keeps its full words either way. Swapping them for the
 * public ones, which this once did, redacted the shade she reads once the phone is open too, and
 * every transaction note there said «تراکنش تازه» and nothing else.
 */
private fun NotificationCompat.Builder.withLockFace(
    context: Context,
    channel: String,
    category: String,
    publicTitle: String,
    intent: PendingIntent,
): Notification {
    setVisibility(
        if (Store(context).lockEnabled) NotificationCompat.VISIBILITY_SECRET else NotificationCompat.VISIBILITY_PRIVATE,
    )
    setPublicVersion(publicVersion(context, channel, category, publicTitle, intent))
    return build()
}

/**
 * Says one thing about one budget, and replaces whatever it said last.
 *
 * Every word comes from [budgetAlertTitle] and [budgetAlertBody], which are pure and tested. This
 * function's whole job is the platform: no figure is computed here, and no sentence is assembled
 * here, so what a test asserts and what lands on her lock screen are the same strings.
 */
// The permission *is* checked, one line into the body, by [canNotify] — which is the only place in
// the app that knows all the ways a note can fail to appear, and is deliberately not inlined here so
// that the screen and the worker ask the same question this does. Lint's dataflow does not follow a
// check across a function boundary, so it is told here, at the single call it applies to. The
// runCatching below is the belt to that braces: a SecurityException from an OEM's own idea of
// notification policy costs a missed alert and never a crash.
@SuppressLint("MissingPermission")
fun notifyBudget(context: Context, budget: BudgetProgress, quip: String? = null) {
    if (!canNotify(context)) return
    ensureChannel(context)
    val note = budgetNote(context, budget, quip)
    // Wrapped: posting can throw on an OEM build that has its own idea about notification limits,
    // and a budget note that cannot be shown must not take down the worker that computed it.
    runCatching { NotificationManagerCompat.from(context).notify(budget.goal.id, BUDGET_NOTE_ID, note) }
        .onFailure { logFailure("budget notify failed", it) }
}

/** The budget note itself, built apart from the posting so a test can hold it. [quip] goes on top — see `Quips.kt`. */
internal fun budgetNote(context: Context, budget: BudgetProgress, quip: String? = null): Notification {
    val title = budgetAlertTitle(budget)
    val body = withQuip(quip, budgetAlertBody(budget))
    return NotificationCompat.Builder(context, BUDGET_CHANNEL)
        // The app's own mark. A notification icon is drawn from the alpha channel alone, so the
        // solid toman glyph comes out as the silhouette the platform wants.
        .setSmallIcon(R.drawable.ic_toman)
        .setColor(0xFF0A423B.toInt())
        .setContentTitle(title)
        .setContentText(body)
        // Persian wraps long and these two lines carry the whole message; collapsed, the figure
        // at the end of the body — which is the part she needs — is the part that is cut.
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .setAutoCancel(true)
        .setContentIntent(openBudgets(context))
        // Read out as one sentence rather than as a heading and an orphaned figure.
        .setTicker("$title. $body")
        // Kept off the lock screen — see [withLockFace] for when Android does that and when the
        // app has to.
        .withLockFace(context, BUDGET_CHANNEL, NotificationCompat.CATEGORY_REMINDER, budgetPublicTitle(), openBudgets(context))
}

/**
 * Says one thing per transaction that landed, and one thing over the top of them.
 *
 * The notes are posted oldest-last so the newest is the one that arrives most recently and sorts to
 * the top of the shade, and the summary goes out after all of them: a summary that lands first is a
 * group with no children for as long as the loop takes, which some system UIs draw as an empty
 * bundle.
 *
 * Every word comes from [landedTitle], [landedBody], [filingAlertTitle] and [filingAlertBody], which
 * are pure and tested, for the reason [notifyBudget]'s do: what a test asserts and what lands on
 * her lock screen have to be the same strings.
 *
 * Each post is wrapped on its own. One note refused — an OEM's per-app ceiling, a `ref` the
 * platform dislikes — must not cost the other seven, and least of all the summary.
 */
// Same reasoning as [notifyBudget]: [canNotify] is the one place that knows every way a note can
// fail to appear, and lint's dataflow does not follow the check across a function boundary.
@SuppressLint("MissingPermission")
fun notifyFiling(context: Context, news: FilingNews) {
    val alert = news.alert ?: return
    if (!canNotify(context)) return
    ensureFilingChannel(context)
    val manager = NotificationManagerCompat.from(context)
    for (entry in news.landed.asReversed()) {
        runCatching { manager.notify(entry.txn.ref, FILING_NOTE_ID, landedNote(context, entry)) }
            .onFailure { logFailure("filing notify failed", it) }
    }
    runCatching { manager.notify(FILING_SUMMARY_ID, filingSummary(context, alert)) }
        .onFailure { logFailure("filing summary failed", it) }
}

/**
 * One transaction's note: what landed, and the one thing there is to do about it.
 *
 * GROUP_ALERT_CHILDREN rather than the summary, and it is the difference between hearing about a
 * spend and not: the summary is hidden whenever a single transaction has landed, which is nearly
 * every time, and a group that alerts through a hidden note alerts through nothing. The platform
 * rate-limits an app's sounds to roughly one a second, so the sweep that brings four still makes
 * about one noise.
 *
 * No `setNumber` here, deliberately. The count belongs to [filingSummary], and launchers that draw
 * a badge sum a group's children — eight notes each carrying the backlog's size would badge the
 * backlog eight times over.
 *
 * ## No `setWhen(txn.at)` either, which cost a note before it was found
 *
 * Stamping the note with the transaction's own time reads better — the six-hour sweep can be hours
 * behind the پیامک — and the platform **silently drops** anything whose `when` is more than about a
 * fortnight old: `NotificationService: Ignored enqueue for old …`, no exception, nothing for the
 * `runCatching` around the post to catch. A four-transaction batch posted three notes and a summary
 * that counted four, and the one that vanished was the oldest, which is the one she is least likely
 * to remember unaided.
 *
 * That is not a rewind-only curiosity. A phone whose notifications were off for a fortnight leaves
 * its mark where it stood — [LedgerWatchWorker] skips the announce entirely — so the batch waiting
 * on the far side of switching them back on is exactly the batch this would eat. The post time is
 * what every other app shows; the transaction's own time is on the row in دفتر, one tap away.
 */
internal fun landedNote(context: Context, entry: LedgerEntry): Notification {
    val title = landedTitle(entry)
    val body = landedBody(entry)
    return NotificationCompat.Builder(context, FILING_CHANNEL)
        .setSmallIcon(R.drawable.ic_toman)
        .setColor(0xFF0A423B.toInt())
        .setContentTitle(title)
        .setContentText(body)
        // Persian wraps long, and on a filed row the category at the end of the body is the half
        // she cannot work out from the title.
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        // Not CATEGORY_REMINDER, which the platform reserves for something *she* asked to be
        // reminded of at a time she chose. This is the app noticing something.
        .setCategory(NotificationCompat.CATEGORY_STATUS)
        // The pre-O mirror of the channel importance, kept in step with [ensureFilingChannel].
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .setGroup(FILING_GROUP)
        .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
        .setAutoCancel(true)
        // A row still waiting opens the deck that answers it; one the rules already filed opens the
        // timeline it is sitting in, where changing its category is one tap on the row.
        .setContentIntent(if (entry.needsReview) openDeck(context) else openLedgerTab(context))
        // Read out as one sentence rather than as a heading and an orphaned figure.
        .setTicker("$title. $body")
        // Kept off the lock screen — see [withLockFace].
        .withLockFace(context, FILING_CHANNEL, NotificationCompat.CATEGORY_STATUS, landedPublicTitle(), if (entry.needsReview) openDeck(context) else openLedgerTab(context))
}

/**
 * The line over the stack, and on a phone showing a single note, the note itself.
 *
 * Silent — GROUP_ALERT_CHILDREN — because the notes underneath already made the sound. Its content
 * intent is the deck whenever anything is waiting, since that is what a total is an argument for.
 *
 * ## What it counts, and the one thing it does not
 *
 * [FilingAlert] is *this wakeup's* batch, and the stack under it is not: a spend at noon she never
 * looked at is still standing when the half-past-twelve one arrives, so «۲ تراکنش تازه رسید» can
 * head a bundle of three. That is left alone deliberately. «تازه رسید» is a claim about arrival and
 * stays true of every note under it; the figure that must not drift — [setNumber], and the «روی هم»
 * line in [filingAlertBody] — is the whole backlog either way, read off the ledger and not off the
 * batch. Making the heading count the shade instead would mean asking the platform what is standing
 * and building these words from the answer, which trades a pure, tested sentence for a query that
 * can only be checked on a phone.
 */
internal fun filingSummary(context: Context, alert: FilingAlert): Notification {
    val title = filingAlertTitle(alert)
    val body = filingAlertBody(alert)
    return NotificationCompat.Builder(context, FILING_CHANNEL)
        .setSmallIcon(R.drawable.ic_toman)
        .setColor(0xFF0A423B.toInt())
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setCategory(NotificationCompat.CATEGORY_STATUS)
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .setGroup(FILING_GROUP)
        .setGroupSummary(true)
        .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
        // The whole backlog, not the new ones: launchers that draw a number draw this one, and a
        // badge that disagrees with the badge on the دفتر tab is two apps' worth of counting.
        // Zero — everything filed — draws no number, which is the platform's own convention.
        .setNumber(alert.waiting)
        .setAutoCancel(true)
        // Anything left to file opens the deck that files it; a batch that only reported the rules'
        // work opens the timeline the work is sitting in.
        .setContentIntent(if (alert.waiting > 0) openDeck(context) else openLedgerTab(context))
        .setTicker("$title. $body")
        // Kept off the lock screen — see [withLockFace]. No `setGroup` on the
        // public version: the lock screen renders it standalone.
        .withLockFace(context, FILING_CHANNEL, NotificationCompat.CATEGORY_STATUS, filingPublicTitle(alert.fresh + alert.filed), if (alert.waiting > 0) openDeck(context) else openLedgerTab(context))
}

/**
 * Takes back every transaction note at once. Called the moment she opens the app, which is the
 * answer to all of them.
 *
 * The live set is asked for rather than remembered. A list of posted tags kept in prefs would have
 * to survive process death, an import, and her swiping half of them away by hand — and every one of
 * those drifts silently into a note that can never be taken down. The platform already holds the
 * truth, keyed by [FILING_NOTE_ID], which is exactly the set this posted.
 *
 * That also picks up the single untagged note left standing by the build before this one, whose id
 * was the same.
 */
fun clearFilingNote(context: Context) = clearStack(context, FILING_NOTE_ID, FILING_SUMMARY_ID)

/** [clearFilingNote] for the household's notes, at the moment it runs: she opened the app. */
fun clearFamilyNotes(context: Context) = clearStack(context, FAMILY_NOTE_ID, FAMILY_SUMMARY_ID)

/** One stack's notes and the line over them, asked of the platform rather than remembered. */
private fun clearStack(context: Context, noteId: Int, summaryId: Int) {
    val manager = NotificationManagerCompat.from(context)
    runCatching {
        manager.cancel(summaryId)
        for (live in manager.activeNotifications) {
            if (live.id == noteId) manager.cancel(live.tag, noteId)
        }
    }.onFailure { logFailure("notes cancel failed", it) }
}

/**
 * One note per household transaction this phone has just heard of, under a line of their own —
 * [notifyFiling]'s arrangement, and its cap, since the platform's ceiling on live notes is shared.
 *
 * Posted only by the watch worker, straight after the sync that brought them: the app in front of
 * her shows their rows better, and takes these back — see [markFilingSeen]. No mark to keep, unlike
 * hers: [SyncResult.arrived] is new to this phone by construction, and a row arrives once.
 */
// [canNotify] checked in the body — see [notifyBudget].
@SuppressLint("MissingPermission")
fun notifyFamily(context: Context, news: List<LedgerEntry>) {
    if (news.isEmpty() || !canNotify(context)) return
    ensureFamilyChannel(context)
    val manager = NotificationManagerCompat.from(context)
    for (entry in news.take(LANDED_NOTE_LIMIT).asReversed()) {
        runCatching { manager.notify(entry.txn.ref, FAMILY_NOTE_ID, familyNote(context, entry)) }
            .onFailure { logFailure("family notify failed", it) }
    }
    runCatching { manager.notify(FAMILY_SUMMARY_ID, familySummary(context, news)) }
        .onFailure { logFailure("family summary failed", it) }
}

/** One of theirs. Opens دفتر, where their row sits beside hers. */
internal fun familyNote(context: Context, entry: LedgerEntry): Notification =
    familyBuilder(context, familyTitle(entry), familyBody(entry))
        .withLockFace(context, FAMILY_CHANNEL, NotificationCompat.CATEGORY_STATUS, familyPublicTitle(), openLedgerTab(context))

/** The line over them — [filingSummary]'s job, counting this batch. */
internal fun familySummary(context: Context, news: List<LedgerEntry>): Notification =
    familyBuilder(context, familyAlertTitle(news), familyAlertBody(news))
        .setGroupSummary(true)
        .withLockFace(context, FAMILY_CHANNEL, NotificationCompat.CATEGORY_STATUS, familyPublicTitle(), openLedgerTab(context))

private fun familyBuilder(context: Context, title: String, body: String) =
    NotificationCompat.Builder(context, FAMILY_CHANNEL)
        .setSmallIcon(R.drawable.ic_toman)
        .setColor(0xFF0A423B.toInt())
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setCategory(NotificationCompat.CATEGORY_STATUS)
        // The pre-O mirror of [ensureFamilyChannel]'s weight.
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setGroup(FAMILY_GROUP)
        // Should she raise the channel, one sound for a batch rather than one more for its summary.
        .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
        .setAutoCancel(true)
        .setContentIntent(openLedgerTab(context))
        .setTicker("$title. $body")

/**
 * Reminds her of one plan's next payment. Opens «آینده», where the plan's card is.
 *
 * Words from [installmentReminderTitle] and [installmentReminderBody], for [notifyBudget]'s reason.
 */
// [canNotify] checked in the body — see [notifyBudget].
@SuppressLint("MissingPermission")
fun notifyInstallment(context: Context, progress: InstallmentProgress, due: Long, now: Long, quip: String? = null) {
    if (!canNotify(context)) return
    ensureInstallmentChannel(context)
    val title = installmentReminderTitle(progress.plan, due, tehranDay(now))
    val body = withQuip(quip, installmentReminderBody(progress, due))
    val note = NotificationCompat.Builder(context, INSTALLMENT_CHANNEL)
        .setSmallIcon(R.drawable.ic_toman)
        .setColor(0xFF0A423B.toInt())
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        // She chose to be reminded, and when — exactly what the platform keeps this category for.
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .setAutoCancel(true)
        // Gone when its day is: a «فرداست» still standing the day after is wrong.
        // ponytail: it outlives a payment linked before then; cancel on link if that grates.
        .setTimeoutAfter(tehranDayStart(due + 1) - now)
        .setContentIntent(openBudgets(context))
        .setTicker("$title. $body")
        // Kept off the lock screen — see [withLockFace].
        .withLockFace(context, INSTALLMENT_CHANNEL, NotificationCompat.CATEGORY_REMINDER, installmentPublicTitle(progress.plan), openBudgets(context))
    runCatching { NotificationManagerCompat.from(context).notify(progress.plan.id, INSTALLMENT_NOTE_ID, note) }
        .onFailure { logFailure("installment notify failed", it) }
}

/**
 * Reminds her of one cheque's date — and, when the account it draws on cannot cover it, says that
 * instead of the amount. [notifyInstallment]'s note in every other respect: the channel, the
 * id with the cheque's own id as the tag, the lock face, and gone once its day is.
 */
// [canNotify] checked in the body — see [notifyBudget].
@SuppressLint("MissingPermission")
fun notifyCheque(context: Context, cheque: Goal, body: String, now: Long) {
    if (!canNotify(context)) return
    ensureInstallmentChannel(context)
    val title = chequeReminderTitle(cheque, tehranDay(now))
    val note = NotificationCompat.Builder(context, INSTALLMENT_CHANNEL)
        .setSmallIcon(R.drawable.ic_toman)
        .setColor(0xFF0A423B.toInt())
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .setAutoCancel(true)
        .setTimeoutAfter(tehranDayStart(cheque.startsOn + 1) - now)
        .setContentIntent(openBudgets(context))
        .setTicker("$title. $body")
        // Kept off the lock screen — see [withLockFace].
        .withLockFace(context, INSTALLMENT_CHANNEL, NotificationCompat.CATEGORY_REMINDER, chequePublicTitle(), openBudgets(context))
    runCatching { NotificationManagerCompat.from(context).notify(cheque.id, INSTALLMENT_NOTE_ID, note) }
        .onFailure { logFailure("cheque notify failed", it) }
}

/**
 * The daily summary: one line per thing, in Android's inbox style, under «خلاصهٔ امروز: ۳ مورد».
 * [quip] is the first line and, collapsed, the only one — the rule every voiced note keeps (`Quips.kt`);
 * without one, the soonest thing is. Opens «آینده», where every one of them has its card, and is
 * gone at midnight, when its «فرداست» stops being true.
 *
 * ponytail: the platform draws seven lines and drops the rest; the title's count is the whole.
 */
internal fun summaryNote(context: Context, lines: List<String>, quip: String?, now: Long): Notification {
    val title = dailySummaryTitle(lines.size)
    val style = NotificationCompat.InboxStyle().setBigContentTitle(title)
    for (line in listOfNotNull(quip) + lines) style.addLine(line)
    return NotificationCompat.Builder(context, SUMMARY_CHANNEL)
        .setSmallIcon(R.drawable.ic_toman)
        .setColor(0xFF0A423B.toInt())
        .setContentTitle(title)
        .setContentText(quip ?: lines.first())
        .setStyle(style)
        // She chose the hour — the platform's reminder.
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .setAutoCancel(true)
        .setTimeoutAfter(tehranDayStart(tehranDay(now) + 1) - now)
        .setContentIntent(openBudgets(context))
        .setTicker("$title. ${lines.joinToString("، ")}")
        // Kept off the lock screen — see [withLockFace]. Names and figures are hers.
        .withLockFace(context, SUMMARY_CHANNEL, NotificationCompat.CATEGORY_REMINDER, summaryPublicTitle(), openBudgets(context))
}

/**
 * The daily summary, once a day at her hour — [DailySummaryWorker]'s whole say. What it lists is
 * [dailySummaryLines]; the budgets in it are [budgetNews]'s alerts, so it moves the marks that
 * [announceBudgets] leaves alone while the summary is on. Nothing to list is silence, and the day
 * still counts as said, so the summary does not ring again the same day for something that came after.
 *
 * Nothing is marked while nothing can be shown — [announceInstallments]' rule. Runs under
 * [ledgerGate], held by the worker: the marks and the lines said are get-then-set.
 */
// [canNotify] checked in the body — see [notifyBudget].
@SuppressLint("MissingPermission")
fun announceSummary(
    context: Context,
    store: Store,
    installments: List<InstallmentProgress>,
    cheques: List<Goal>,
    budgets: List<BudgetProgress>,
    now: Long,
) {
    val today = tehranDay(now)
    if (store.dailySummary < 0 || store.summaryDay == today || !canNotify(context)) return
    ensureSummaryChannel(context)
    val news = budgetNews(budgets, store.budgetMarks)
    store.budgetMarks = news.marks
    store.summaryDay = today
    val days = store.installmentReminder
    val lines = dailySummaryLines(installments, cheques, news.alerts, store.bankAccounts, days, today)
    if (lines.isEmpty()) return
    // The voice of whatever has one, as on the separate notes: a debt's payment, else a budget.
    // No line for a bill or a cheque, which have none there either.
    val quip = installments.firstOrNull { !it.plan.isBill && summaryDue(it, days, today) != null }
        ?.let { store.takeQuip("installment", vars = mapOf("plan" to it.plan.nameFa)) }
        ?: news.alerts.firstOrNull()?.let { store.budgetQuip(it) }
    runCatching { NotificationManagerCompat.from(context).notify(SUMMARY_NOTE_ID, summaryNote(context, lines, quip, now)) }
        .onFailure { logFailure("summary notify failed", it) }
}

/**
 * Takes back whatever was said about one budget.
 *
 * Called for every budget that is no longer near its cap, which is how a new month clears last
 * month's warning off her lock screen without her having to swipe it: the window rolled over, the
 * figure went back to nothing, and the note that described the old window is no longer true.
 */
fun clearBudgetNote(context: Context, goalId: String) {
    runCatching { NotificationManagerCompat.from(context).cancel(goalId, BUDGET_NOTE_ID) }
        .onFailure { logFailure("budget cancel failed", it) }
}

/**
 * The whole of what happens when the ledger has moved: work out what is worth saying, say it, and
 * write down what was said.
 *
 * Shared by the app's own ledger pipeline and by [LedgerWatchWorker], deliberately — two callers
 * with two copies of this sequence is two chances to notify twice or not at all. Idempotent: the
 * marks it writes are what stop the next call repeating itself, and the notification tag means
 * that even a genuine race between the app and the worker posts one note rather than two.
 *
 * Notifies even when the app is in the foreground. She may be reading the ledger on another tab,
 * and a redundant note she can dismiss is a much smaller failure than a missed one — which is the
 * only kind of failure this feature has.
 *
 * The marks below are get-then-set on prefs, so this must run under [ledgerGate] — which both
 * callers ([AppVm]'s publishLedger and [LedgerWatchWorker]) already hold around the larger
 * section this belongs to. Held there rather than taken here because the gate is not reentrant:
 * locking again inside would hang the very callers that protect it.
 */
fun announceBudgets(context: Context, store: Store, budgets: List<BudgetProgress>) {
    // As soon as she keeps a budget, not when the first one crosses a line. A channel created
    // lazily on the first post does not exist in Android's own settings until then, so the switch
    // that silences these is missing at exactly the moment she might go looking for it.
    if (budgets.isNotEmpty()) ensureChannel(context)
    // With the daily summary on, a crossing waits for it, and the marks are the summary's to move.
    if (store.dailySummary < 0) {
        val news = budgetNews(budgets, store.budgetMarks)
        store.budgetMarks = news.marks
        for (budget in news.alerts) notifyBudget(context, budget, store.budgetQuip(budget))
    }
    // Anything back under the first threshold — a new window, or a receipt she refiled — has no
    // note to keep standing.
    for (budget in budgets) if (!budget.loud) clearBudgetNote(context, budget.goal.id)
}

/**
 * [announceBudgets] for the reminders: what falls due within her chosen days, said once per date.
 *
 * Nothing is marked while the app cannot post — unlike a budget crossing, a reminder is worth
 * nothing a day late, and one written down as said and never shown is a payment she was not told of.
 * Runs under [ledgerGate], held by both callers, for [announceBudgets]'s reason.
 *
 * With the daily summary on, only a cheque its account cannot cover still speaks on its own — see
 * `Summary.kt` for why — and only it is marked: the payments' marks stay as they were, so switching
 * the summary off says at worst one thing twice, never nothing.
 */
fun announceInstallments(
    context: Context,
    store: Store,
    installments: List<InstallmentProgress>,
    cheques: List<Goal> = emptyList(),
    now: Long = System.currentTimeMillis(),
) {
    val days = store.installmentReminder
    if (days < 0 || (installments.isEmpty() && cheques.isEmpty()) || !canNotify(context)) return
    ensureInstallmentChannel(context)
    val said = store.installmentMarks
    // One map for both: each news keeps only its own ids, so the union is exactly what was said.
    val (chequesDue, chequeMarks) = chequeNews(cheques, days, said, now)
    if (store.dailySummary >= 0) {
        val accounts = store.bankAccounts
        val today = tehranDay(now)
        val bounces = chequesDue.filter { chequeWarningFa(it, cheques, accounts, today, days) != null }
        if (bounces.isEmpty()) return
        store.installmentMarks = said + bounces.associate { it.id to it.startsOn }
        for (cheque in bounces) notifyCheque(context, cheque, chequeReminderBody(cheque, cheques, accounts, today, days), now)
        return
    }
    val news = installmentNews(installments, days, said, now)
    store.installmentMarks = news.marks + chequeMarks
    for ((progress, due) in news.due) {
        // No line on a bill: the moment's jokes are about a debt ending («یه قدم نزدیک‌تر به آزادی»),
        // and a rent does not. ponytail: a «bill» moment in worker/src/quips.json would give it its own.
        val quip = if (progress.plan.isBill) null
        else store.takeQuip("installment", vars = mapOf("plan" to progress.plan.nameFa))
        notifyInstallment(context, progress, due, now, quip)
    }
    if (chequesDue.isEmpty()) return
    val accounts = store.bankAccounts
    val today = tehranDay(now)
    for (cheque in chequesDue) notifyCheque(context, cheque, chequeReminderBody(cheque, cheques, accounts, today, days), now)
}

/**
 * The line over a budget note. A total has no category to be kept for, and none to name either —
 * «کل خرج؟ جدی؟ دوباره؟» reads as a category called کل خرج — so it only hears the lines that name none.
 */
private fun Store.budgetQuip(budget: BudgetProgress): String? = takeQuip(
    if (budget.over) "budget_over" else "budget_near",
    category = budget.goal.categoryId,
    vars = if (budget.total) emptyMap() else mapOf("cat" to budget.categoryFa),
)

/**
 * Asks after her when the ledger has gone quiet — only once she picked a voice, and once a spell.
 *
 * Called from the watch worker only, like [announceFiling]: the app she is holding is its own
 * answer to «زنده‌ای؟». Nothing is marked while nothing can be shown, [announceInstallments]' rule —
 * a spell marked as asked about and never shown would stay silent until she next spent.
 *
 * The standing note comes down the moment a spend arrives: the question has been answered. Runs
 * under [ledgerGate], held by the worker, because the mark and the lines said are get-then-set.
 */
fun announceQuiet(context: Context, store: Store, entries: List<LedgerEntry>) {
    if (store.quipTone == QuipTone.PLAIN) return
    ensureQuietChannel(context)
    val last = lastSpendAt(entries)
    if (last != store.quietMark) clearQuietNote(context)
    val now = System.currentTimeMillis()
    val days = quietDays(last, store.quietMark, now) ?: return
    if (!canNotify(context)) return
    store.quietMark = last!!
    val usd = usdRiseFa(store.rateHistory, last, store.cachedRates.toman["usd"])
    notifyQuiet(context, days, store.takeQuip("quiet", vars = mapOf("days" to faNumber(days.toDouble()), "usd" to usd)))
}

/** The quiet note. Opens دفتر, where a missing spend would be. Words from `Quips.kt`. */
// [canNotify] checked in the body — see [notifyBudget].
@SuppressLint("MissingPermission")
fun notifyQuiet(context: Context, days: Int, quip: String?) {
    if (!canNotify(context)) return
    ensureQuietChannel(context)
    val title = quietTitle(days)
    val body = withQuip(quip, quietBody())
    val note = NotificationCompat.Builder(context, QUIET_CHANNEL)
        .setSmallIcon(R.drawable.ic_toman)
        .setColor(0xFF0A423B.toInt())
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        // The app noticing something, not a reminder she set — [landedNote]'s category.
        .setCategory(NotificationCompat.CATEGORY_STATUS)
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .setAutoCancel(true)
        .setContentIntent(openLedgerTab(context))
        .setTicker("$title. $body")
        // Kept off the lock screen — see [withLockFace]. A roast is for her eyes.
        .withLockFace(context, QUIET_CHANNEL, NotificationCompat.CATEGORY_STATUS, quietPublicTitle(), openLedgerTab(context))
    runCatching { NotificationManagerCompat.from(context).notify(QUIET_NOTE_ID, note) }
        .onFailure { logFailure("quiet notify failed", it) }
}

private fun clearQuietNote(context: Context) {
    runCatching { NotificationManagerCompat.from(context).cancel(QUIET_NOTE_ID) }
        .onFailure { logFailure("quiet cancel failed", it) }
}

/**
 * The same sequence for the backlog: work out what has landed, say it, and write down how far this
 * phone has got.
 *
 * Called **only from the watch worker**, and that is the whole difference from [announceBudgets].
 * A budget crossing is worth repeating to her face because it is about a decision she is in the
 * middle of making; a backlog is not, because the app she is holding is already showing it to her
 * on the tab badge, on the pill at the top of دفتر, and in the deck those two open. The foreground
 * calls [markFilingSeen] instead.
 *
 * Idempotent, like its sibling: the mark it writes is what stops the next call repeating itself.
 *
 * Like [announceBudgets], the mark is get-then-set on prefs and runs under [ledgerGate], held by
 * the worker around the section this is part of — never taken here, because it is not reentrant.
 */
fun announceFiling(context: Context, store: Store, view: LedgerView) {
    // Any ledger at all means this channel can speak — the note covers filed landings too, so
    // waiting for a backlog would create the channel after its first reason to exist.
    if (view.entries.isNotEmpty()) ensureFilingChannel(context)
    val news = filingNews(view.entries, view.review, store.filingMark)
    store.filingMark = news.mark
    // Nothing left to file and nothing new to say — she cleared the backlog on the other phone,
    // or a parser fix filed the last of it — so a standing *ask* is describing work that is gone.
    // This also retires an unread filed-only note at the next sweep, deliberately: what it
    // reported is on the timeline either way, and a report is not worth keeping stale.
    //
    // The whole stack, not just the summary: every one of those notes is describing the same
    // vanished work.
    if (view.review.isEmpty() && news.alert == null) clearFilingNote(context)
    notifyFiling(context, news)
}

/**
 * She is looking at the ledger, so the backlog has been said better than a notification could say
 * it: take the note back and move the mark past everything on her screen.
 *
 * This is what makes the whole feature quiet rather than nagging. Without it, an evening spent in
 * the app filing nine of twelve receipts would be followed at 3am by a note about the three she
 * decided to leave — which she did not decide by accident.
 *
 * The mark is get-then-set on prefs and its one caller — [AppVm]'s publishLedger — holds
 * [ledgerGate] around it; not taken here, because the gate is not reentrant.
 */
fun markFilingSeen(context: Context, store: Store, view: LedgerView) {
    // As soon as there is a ledger, not when the first note is posted — the same rule
    // [announceBudgets] follows, and for the same reason: a channel created lazily on the first
    // post is missing from Android's own settings at exactly the moment she goes looking for the
    // switch that silences it.
    if (view.entries.isNotEmpty()) ensureFilingChannel(context)
    store.filingMark = filingNews(view.entries, view.review, store.filingMark).mark
    clearFilingNote(context)
    // The household's rows are on the same screen as hers.
    clearFamilyNotes(context)
}
