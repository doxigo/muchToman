package com.doxigo.muchtoman

import android.content.Context
import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.withTransaction
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Which reading produced a row. Bump it whenever [parseBankSms] changes what it makes of a
 * message, and the next launch rebuilds every transaction from the stored messages.
 *
 * This is what `SMS_SCHEMA` used to be, with its teeth pulled. It no longer deletes anything:
 * a rebuild is a local recompute of a few thousand rows, offline, needing no permission, and
 * leaving every anchor and every correction exactly where she left them.
 */
// 2: implausible figures are dropped rather than saturating Long. Bumping this is the whole
// mechanism — the next launch rebuilds every transaction from the stored messages, offline,
// with no inbox read and no permission, and every correction and anchor stays exactly put.
// 3: an amount is no longer read across «موجودی», and may sit in front of the word that gives
// it a direction. Every Blu deposit headed «دریافت پل» was stored at the account's balance
// rather than what arrived, and only a rebuild puts those rows right. The same rebuild reruns
// [findLinks], which is what this bump also buys: the transfer detector now reads the rail off
// either leg, and the pairs it previously missed are only found by looking again.
// 4: «زمان ثبت» now carries the hour when the bank printed one on its own line rather than
// beside the date — سامان, خاورمیانه and بلو all do, and all three were stored as a bare date.
// The time was never lost, only unread: it is in the message, so the rebuild recovers it for
// every transaction already in the ledger.
// 5: the reading and the linking both tightened, and one bump carries both because both only
// take effect by looking again. «قابل برداشت» is ability, not a withdrawal — a Saman balance
// statement had been deriving as spending of the entire balance; a wallet promo's «موجودی کیف
// پول» no longer states or anchors the bank balance; a «مبلغ» search now stops at a balance
// word, as the direction searches have since 3. The parser stops mistaking a figure printed
// beside the amount for the amount; the duplicate matches on refNo and balance now carry time
// windows, so a fixed
// rent cycling an account back to the same figure every month is no longer auto-hidden from
// every report; one incoming leg can no longer settle two equal outgoing payments at once; the
// leg a settled duplicate hides is now the later one in time rather than the larger hash; and a
// poison timestamp is clamped on the way through, so its money counts under an approximated day
// instead of crashing the timeline it would sort on top of.
// 6: a figure under a thousand is no longer an amount, and a مانده announcement is no longer a
// question. Both only take effect by reading the stored messages again: an advert from a bank's
// own number had been deriving as a one-Toman spend — «۱ میلیون تومان» is a «۱» with a unit
// close behind it — and those rows are still sitting in the deck until this rebuild drops them.
// 7: «مرکز» is no longer a merchant word. The only thing it ever matched was اقتصاد نوین
// signing its own call centre on every message, which stored «آوای نوین» as the merchant and
// titled every one of that bank's rows with it instead of the bank's name. The wrong merchant
// is sitting in every stored row until this rebuild reads them again.
// Rebuild duplicate and transfer classifications, including synced transfer flags.
// 9: a رمز پویا is no longer a spend. It names a مبلغ and «خرید» from the bank's own number, and
// every one already stored sits in the deck as a purchase that either never happened or is
// counted twice beside the real debit. Only reading them again drops those rows.
// 10: a figure alone on its line with the bank's own sign — خاورمیانه's "+6,000,000" — is the
// amount, and the sign is its direction. خاورمیانه transfers had been stored at the card's last
// four digits as a spend, and its interest, fees and PAYA deposits with no amount at all. The
// same holds for پاسارگاد and رسالت, which print the amount the same way.
// 11: a code worded «کد تایید», «کد یکبار مصرف» and the like is a one-time code too, unless the
// message states a مانده. Any one already stored was being read as a spend exactly as a رمز پویا
// was before 9; the rebuild drops it, and [sweepSources], keyed to this number, deletes it.
// 12: a sign glued behind a figure, or in front of one after a label, is its direction just as a
// sign on a line of its own already was — صادرات's «پايانه فروش: 4,100,000-», ملی's
// «سود:2,472,328+». Those purchases, deposits and interest had been stored with no amount at all.
// 13: a Blu box move goes the way the money left — «از حساب در باکس … نشست» is out of the
// account, not the deposit «نشست» made it — and is filed as a transfer on channel «box».
// 14: a starred مانده states no balance, and a date, a clock or a zero-led account number is never
// one. خاورمیانه's «مانده **********» had been read as the 07 of the date under it — a balance of
// 0.7 Toman, stored on every such row and anchoring the account there until the rebuild.
// 15: a sign glued to a stated مانده is kept. An overdrawn account's «مانده: -5,000,000» had been
// stored as five million in hand.
// 16: a تومان decides the unit of bare figures only when it sits on a money figure. An advert's
// «۲۰۰ میلیون تومان» under a bare-Rial message had every figure in it stored ten times high.
// 17: a bare «رمز» beside a stated مانده is a security footer, not a one-time code — the same
// escape «کد» has had since 11. A debit warning her to keep her «رمز» to herself was refused at
// ingest; [sweepSources] now keeps such rows rather than deleting them.
// 18: links are found with the rows she deleted still in. The echo of a deleted message had come
// back as a spend of its own, and the other leg of a deleted transfer as income, in every ledger
// derived since; only linking again puts them right. The same rebuild un-hides a payment repeated
// after a refund: a shared balance settles a duplicate now only with nothing moved in between. And
// a مانده's veto reads its own line only: a «وام …» advert on the line under it had refused the
// real balance, and those rows are stored with none until they are read again.
// 19: a bill, an ATM withdrawal and a fee are filed without asking — the channel names the
// category. Every one already stored is still sitting in the deck until this rebuild refiles it.
// 20: a transfer «در حال بررسی» is not a spend. Blu's notice that it is reviewing a transfer had
// been stored as a withdrawal beside the real debit that follows it, counting the money twice.
// 21: a row whose مانده moved from the one before it by exactly its amount goes the way the
// مانده went, whatever its words said — see [settleDirections]. Deposits worded with «انتقال» or
// «پرداخت» had been stored as spends, and ones naming both a deposit and a fee with no direction.
// And a row is kept on the account its «حساب» names ([assignAccounts]): two accounts at one bank
// had been one account, so a transfer between them read as a spend and an income both.
// 22: a sign glued to a word is read — رفاه's «پایا15,201,000+». Its deposits name the channel
// instead of «واریز», and every one had been stored with no amount and no direction.
// 23: the «پرداخت» inside «بازپرداخت» is not a spend word — صادرات's «بازپرداخت/واریز» deposits
// had named both directions and been stored with none. And a message naming no «حساب» is kept on
// the card it names ([cardNoIn]): صادرات's «کارت:5915» alerts had shared one account with «حساب:84007».
// 24: a purchase is no longer filed under «خرید روزانه», nor money in under «درآمد» — both were
// guesses, and a خاورمیانه «خرید با کارت» showed the guess as if the message had said it. The rules
// retired in [BUILTIN_RULES]; only classifying again takes them off the rows already stored.
// 25: خاورمیانه's unlabelled "020/000016703" is its account number, not a reference. Read as one,
// every row on the account shared it, and two payments of the same size inside a week were
// settled as a duplicate — the later one hidden from every total.
// 26: an advert is not a transaction. A balance label is read as a whole word, so «موجودیت» is not
// «موجودی»; and a message with a link that names no amount, no account and no card is refused,
// whatever balance it quotes. Blu's «روی موجودیت ۲ بار حساب کن» campaign had been read as a stated
// balance of two Rial and sits in the ledger as a Blu row until this rebuild.
// 27: a bank's accounts are told apart where four digits did not do it. «حساب شماره …», «حساب
// قرض‌الحسنه …», «سپرده: …», a number with slashes in it and a transfer naming both its sides had
// named no account, so the row went to whichever the bank spoke about last; and two accounts ending
// in the same four digits had been one ([couldBeOne]). The rows move; [returnMisplaced] moves the
// balances they had been folded into.
// 28: سپه's بن کارت is an account of its own. «خرید با بن کارت» prints the card's four digits on the
// line below the label, so its rows had named no account and went to whichever سپه spoke about last,
// taking that account's balance with them.
const val PARSER_VERSION = 28

private const val META_PARSER_VER = "parser_ver"
private const val META_DERIVED_AT = "derived_at"
private const val META_DERIVE_MS = "derive_ms"
private const val META_APPLIED_FAMILY_REVISION = "applied_family_revision"
private const val META_APPLIED_LOCAL_REVISION = "applied_local_revision"
private val derivationGate = Mutex()

/** One message as last read, and everything the reading came from but the bank numbers and this build's parser. */
private class ReadMessage(val source: SmsSource, val at: Long, val rows: List<Txn>)
private var readMessages: Map<String, ReadMessage> = emptyMap()
private var readWith: Map<String, Bank> = emptyMap()
private val readGate = Any()

/**
 * [parseToRows] over every stored message, skipping the ones already read as they stand: reading is
 * most of a rebuild, and one edit used to read them all again. In memory only, so a new process
 * reads them all once and a new [PARSER_VERSION] always does. Matched on the whole message, not its
 * hash, because [sweepSources] rewrites a body under the hash it had.
 */
internal fun readSources(sources: List<SmsSource>, extra: Map<String, Bank>, now: Long): List<Txn> = synchronized(readGate) {
    val before = if (extra == readWith) readMessages else emptyMap()
    val read = sources.map { source ->
        val at = clampAt(source.at, now)
        before[source.srcHash]?.takeIf { it.at == at && it.source == source }
            ?: ReadMessage(source, at, parseToRows(source, extra, now))
    }
    readMessages = read.associateBy { it.source.srcHash }
    readWith = extra
    read.flatMap { it.rows }
}

/**
 * `derived.db` — everything a parser computed, and nothing else.
 *
 * Every table here is disposable by design. It is dropped and rebuilt from `sms_source` whenever
 * the reading changes, which is why it may carry a destructive fallback and why `durable.db`
 * never may. Nothing in here is referenced by a foreign key from outside this file, because
 * nothing outside this file is allowed to depend on a row that a rebuild will delete.
 */
@Database(
    entities = [Txn::class, TxnClass::class, LinkCandidate::class, LedgerMeta::class],
    // Bump this whenever anything in this file's schema changes. There are no migrations here
    // on purpose — the version going up drops every table, and the marker that says which
    // parser built these rows goes with them, so the next launch rebuilds. That is the intended
    // behaviour and not a shortcut: it costs under a second and nothing here is irreplaceable.
    version = 6,
    exportSchema = true,
)
abstract class DerivedDb : RoomDatabase() {
    abstract fun txn(): TxnDao
    abstract fun classes(): TxnClassDao
    abstract fun links(): LinkCandidateDao
    abstract fun meta(): LedgerMetaDao

    companion object {
        @Volatile private var instance: DerivedDb? = null

        fun get(context: Context): DerivedDb = instance ?: synchronized(this) {
            instance ?: Room
                .databaseBuilder(context.applicationContext, DerivedDb::class.java, "derived.db")
                // Allowed here and nowhere else: everything in this file can be rebuilt from
                // durable.db in under a second.
                .fallbackToDestructiveMigration(dropAllTables = true)
                .build()
                .also { instance = it }
        }
    }
}

/**
 * One transaction, as read from one message.
 *
 * [ref] is `s:<srcHash>:<seq>` — a function of the message, never of what was made of it. That
 * is what lets a correction she made a year ago survive a parser fix: the pointer is to the
 * thing that did not change.
 */
@Entity(
    tableName = "txn",
    indices = [
        Index("at"),
        Index("account_id", "at"),
    ],
)
data class Txn(
    @PrimaryKey val ref: String,
    @ColumnInfo(name = "src_hash") val srcHash: String,
    val seq: Int,
    /** When the network stamped the message. */
    val at: Long,
    /** Tehran day, precomputed — API 24's SQLite has no generated columns. */
    val day: Long,
    val bank: String,
    /**
     * The account this belongs to: the bank's own name for its first account, `BANK:1234` for
     * each one after it — [BankAccount.key], settled by [assignAccounts].
     *
     * Told apart only by the number a message labels «حساب», never by whatever identifier it
     * printed. One real Saman account prints its number on a transfer, a card mask on a purchase,
     * and nothing at all on some alerts; keying on what was printed forked it into three accounts,
     * each anchored at the same full balance, and the total added all three. [mask] and
     * [instrument] live on the row where they group card spend and key nothing.
     */
    @ColumnInfo(name = "account_id") val accountId: String,
    /** "in", "out", or null when the message did not say. */
    val direction: String?,
    /** Magnitude in whole Rial. Present even when [direction] is not. */
    @ColumnInfo(name = "amount_rial") val amountRial: Long?,
    /** [amountRial] with its sign, or null when the direction is unknown. */
    @ColumnInfo(name = "signed_rial") val signedRial: Long?,
    /** The bank's own stated مانده, which is what anchors a derived balance. */
    @ColumnInfo(name = "balance_rial") val balanceRial: Long?,
    @ColumnInfo(name = "fee_rial") val feeRial: Long?,
    val mask: String,
    val instrument: String,
    val merchant: String,
    @ColumnInfo(name = "merchant_norm") val merchantNorm: String,
    @ColumnInfo(name = "ref_no") val refNo: String,
    @ColumnInfo(name = "printed_at") val printedAt: String,
    val channel: String,
    @ColumnInfo(name = "unit_printed") val unitPrinted: String,
    val inferred: Boolean,
    @ColumnInfo(name = "parser_ver") val parserVer: Int,
    /** Stable family sync id. Blank for a transaction created on this device. */
    @ColumnInfo(name = "family_ref") val familyRef: String = "",
    /** Immutable person identity. Blank means the current local member, or no family yet. */
    @ColumnInfo(name = "owner_member_id") val ownerMemberId: String = "",
    /** `sms` or `manual`; independent from which device currently renders the row. */
    @ColumnInfo(name = "source_kind") val sourceKind: String = "sms",
)

/**
 * Notes about the derivation, kept **in `derived.db`** rather than beside the messages.
 *
 * That placement is the whole point. The marker saying "these rows came from parser version N"
 * has to be destroyed by the same thing that destroys the rows, or the two disagree — and they
 * did: bumping this database's version dropped every table while a marker over in `durable.db`
 * went on claiming the work was done, so nothing rebuilt and the ledger sat empty. Keeping the
 * marker with the thing it describes makes that unrepresentable.
 */
@Entity(tableName = "ledger_meta")
data class LedgerMeta(@PrimaryKey val k: String, val v: String)

@Dao
interface LedgerMetaDao {
    @Query("SELECT v FROM ledger_meta WHERE k = :key")
    suspend fun get(key: String): String?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun put(row: LedgerMeta)
}

/** An account and what it holds, as the ledger works it out. */
data class DerivedBalance(
    val accountId: String,
    val rial: Long,
    val at: Long,
    /** False when nothing has ever stated a balance, so it is a running sum and not a figure. */
    val anchored: Boolean,
)

private class Anchor(val rial: Long, val at: Long, val ref: String)

@Dao
interface TxnDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAll(rows: List<Txn>)

    @Query("DELETE FROM txn")
    suspend fun deleteAll()

    @Query("SELECT COUNT(*) FROM txn")
    suspend fun count(): Int

    @Query("SELECT COUNT(*) FROM txn WHERE ref IN (:refs)")
    suspend fun countRefs(refs: List<String>): Int

    @Query("SELECT * FROM txn ORDER BY at DESC LIMIT :limit")
    suspend fun newest(limit: Int): List<Txn>

    @Query("SELECT DISTINCT account_id FROM txn")
    suspend fun accountIds(): List<String>

    /**
     * One account's transactions, oldest first, `ref` breaking a tie on the millisecond.
     *
     * The whole account rather than an aggregate: thirteen months of one account is a few
     * hundred rows, and the arithmetic being an ordinary Kotlin function is what lets
     * [deriveBalance] be tested on a JVM instead of only on a phone.
     *
     * ponytail: loads the account. Push the sum back into SQL if an account ever holds enough
     * rows for this to show up in a frame.
     */
    @Query("SELECT * FROM txn WHERE account_id = :accountId ORDER BY at ASC, ref ASC")
    suspend fun forAccount(accountId: String): List<Txn>
}

/** Whitespace-collapsed and trimmed. The body was already letter-folded by the parser. */
fun merchantNorm(merchant: String): String =
    merchant.trim().replace(WHITESPACE, " ")

/**
 * One stored message, read into transaction rows.
 *
 * A list because a single message can in principle describe more than one movement; today it
 * never does, so [Txn.seq] is 0 on every row there is. The shape is here so that the day one
 * bank starts batching, nothing above has to change.
 */
/**
 * Beyond this, a figure is a parse gone wrong rather than money.
 *
 * Ten trillion Toman is orders of magnitude past any personal transaction in Iran, and the
 * failure it catches is real: a twenty-one-digit run parses into a `Double` that has already
 * lost precision and then saturates `Long` at 9.2 × 10¹⁸ on the way in. A confident wrong total
 * is the one thing this app must never produce, so an implausible figure is dropped exactly the
 * way an asset with no rate is — left out, not guessed at.
 */
const val MAX_PLAUSIBLE_RIAL = 100_000_000_000_000L // 10 trillion Toman

private fun plausible(rial: Long?): Boolean =
    rial == null || (rial in -MAX_PLAUSIBLE_RIAL..MAX_PLAUSIBLE_RIAL)

fun parseToRows(source: SmsSource, extra: Map<String, Bank>, now: Long = System.currentTimeMillis()): List<Txn> {
    // Clamped again here, not only at ingest: rows stored before the ingest gate learned to
    // clamp re-derive through this line, and this is what repairs them. The money is never
    // wrong, only its day — a poison stamp otherwise derives a day the Jalali arithmetic throws
    // on, sorts newest for ever, and drags the whole timeline down with it. The clamp moves
    // with `now`, so only a row that was never a real time can differ between two derives.
    val at = clampAt(source.at, now)
    val read = parseBankSms(source.sender, source.body, at, extra) ?: return emptyList()
    if (!plausible(read.amountRial) || !plausible(read.balanceRial)) return emptyList()
    val direction = read.delta?.let { if (it > 0) "in" else "out" }
    return listOf(
        Txn(
            ref = refOf(source.srcHash, 0),
            srcHash = source.srcHash,
            seq = 0,
            at = at,
            day = tehranDay(at),
            bank = read.bank.name,
            // The account it names, if any; [assignAccounts] settles which of the bank's that is.
            accountId = if (read.accountNo.isEmpty()) read.bank.name
            else "${read.bank.name}:${read.accountFull.ifEmpty { read.accountNo }}",
            direction = direction,
            amountRial = read.amountRial,
            signedRial = read.amountRial?.let { a -> direction?.let { if (it == "in") a else -a } },
            balanceRial = read.balanceRial,
            feeRial = read.feeRial,
            mask = read.mask,
            instrument = read.instrument.name.lowercase(),
            merchant = read.merchant,
            merchantNorm = merchantNorm(read.merchant),
            refNo = read.refNo,
            printedAt = read.printedAt,
            channel = read.channel.name.lowercase(),
            unitPrinted = read.unitPrinted.name.lowercase(),
            inferred = read.inferred,
            parserVer = PARSER_VERSION,
        )
    )
}

/**
 * Each message row on the account it belongs to, by [accountFor]'s own rule walked oldest first: a
 * row naming a number keeps that number's account, the first number a bank names takes the bank's
 * own name, and a row naming none lands on the account the bank last spoke about.
 *
 * ponytail: the phone's balances also count a figure she typed as the bank last speaking about
 * that account, and these rows do not. They part only for a message naming no account right
 * after she typed one in, and only in which row it is linked against.
 */
fun assignAccounts(rows: List<Txn>): List<Txn> {
    val held = HashMap<String, List<BankAccount>>()   // bank → its accounts so far; no balance is kept here
    val moved = HashMap<String, String>()
    for (row in rows.sortedWith(compareBy({ it.at }, { it.ref }))) {
        if (!row.ref.startsWith("s:")) continue
        val no = row.accountId.substringAfter(':', "")
        val named = BankSms(
            Bank.valueOf(row.bank), sender = "", mask = "", delta = null, balance = 0.0, at = row.at,
            inferred = false, accountNo = accountTail(no), accountFull = accountWhole(no),
        )
        val accounts = held[row.bank].orEmpty()
        val key = accountKeyFor(accounts, named)
        held[row.bank] = applyBankSms(accounts, named)
        if (key != row.accountId) moved[row.ref] = key
    }
    if (moved.isEmpty()) return rows
    return rows.map { row -> moved[row.ref]?.let { row.copy(accountId = it) } ?: row }
}

/** The مانده an account last stated, how much moved on that row, and which way it was settled. */
private class Stated(val balance: Long, val amount: Long?, val direction: String?)

/**
 * Which way each of her rows' money went, by the best evidence there is: her own answer, then the
 * bank's arithmetic, then the words [parseBankSms] read.
 *
 * Words are a guess about wording. «انتقال» heads a transfer whichever way it went, «پرداخت سود» is
 * interest paid *to* her, and a deposit that names its کارمزد names a spend word too — so a deposit
 * read as a spend, or as no direction at all, depends on which bank wrote it. Two مانده do not:
 * when the one a row states sits exactly its amount above the one stated before it on the same
 * account, the money came in, and exactly below, it went out. Anything else — a message missed in
 * between, a second account at the same bank — matches neither and leaves the words standing.
 *
 * A row stating the مانده and amount the row before it stated is a copy of that message — Blu's
 * SMS and its app's notification — and goes whichever way that one was settled, or the duplicate
 * check, which pairs copies by their signed figure, would stop seeing them as one.
 *
 * Her answer beats both: it is how a row with no مانده, from a bank whose words this file has never
 * seen, is put right. Applied here and not where the ledger is read, so filing, rules and transfer
 * links all see the money going the way she said.
 *
 * ponytail: measured against the one مانده just before. Walk further back if two accounts at one
 * bank interleave often enough to matter.
 */
fun settleDirections(rows: List<Txn>, chosen: Map<String, String?> = emptyMap()): List<Txn> {
    val decided = HashMap<String, String>()
    val latest = HashMap<String, Stated>()
    for (row in rows.sortedWith(compareBy({ it.at }, { it.ref }))) {
        val amount = row.amountRial
        val after = row.balanceRial
        val last = latest[row.accountId]
        val copy = last != null && after == last.balance && amount == last.amount
        val measured = when {
            amount == null || after == null || last == null -> null
            copy -> last.direction
            after - last.balance == amount -> "in"
            after - last.balance == -amount -> "out"
            else -> null
        }
        val direction = chosen[row.ref]?.takeIf { it == "in" || it == "out" } ?: measured ?: row.direction
        // Kept on a row with no amount as well: only her answer can reach one, and the figure she
        // typed for it is laid on afterwards by [editedTxn], which signs it by this direction.
        if (direction != null && direction != row.direction) decided[row.ref] = direction
        if (after != null && !copy) latest[row.accountId] = Stated(after, amount, direction)
    }
    if (decided.isEmpty()) return rows
    return rows.map { row ->
        val direction = decided[row.ref] ?: return@map row
        val signed = row.amountRial?.let { if (direction == "in") it else -it }
        row.copy(direction = direction, signedRial = signed, inferred = false)
    }
}

/**
 * The bank a row's money sits at. A hand-typed row carries the "MANUAL" placeholder as its bank
 * and names its account in [Txn.accountId] (`MELLAT`, `MELLAT:0457`), so anything that asks
 * «is this row at a bank she set aside?» has to ask here, not [Txn.bank]. Cash names no account.
 */
internal fun bankOfRow(txn: Txn): String =
    if (txn.ref.startsWith("m:") && txn.accountId != "MANUAL") txn.accountId.substringBefore(':') else txn.bank

/** A hand-entered transaction, in the same shape as one read from a message. */
fun manualToRow(row: ManualTxn): Txn = Txn(
    ref = manualRef(row.id),
    // There is no message behind it, so the id stands in — nothing downstream reads this except
    // to look a body up, and there is no body to find.
    srcHash = row.id,
    seq = 0,
    at = row.at,
    day = row.day,
    bank = "MANUAL",
    accountId = row.accountId ?: "MANUAL",
    direction = if (row.amountRial > 0) "in" else "out",
    amountRial = kotlin.math.abs(row.amountRial),
    signedRial = row.amountRial,
    balanceRial = null,
    feeRial = null,
    mask = "",
    instrument = "unknown",
    merchant = row.merchant,
    merchantNorm = merchantNorm(row.merchant),
    refNo = "",
    printedAt = "",
    channel = "unknown",
    unitPrinted = "none",
    inferred = false,
    parserVer = PARSER_VERSION,
    sourceKind = "manual",
)

/**
 * A remote parsed transaction, without pretending it was entered manually on this phone.
 *
 * Its stamp clamped again, as [parseToRows] clamps a message's: rows a sync stored before it
 * learned to clamp re-derive through here, and this is what repairs their day.
 */
fun familyToRow(row: FamilyTxn, now: Long = System.currentTimeMillis()): Txn = Txn(
    ref = familyLocalRef(row.id),
    srcHash = row.id,
    seq = 0,
    at = clampAt(row.at, now),
    day = tehranDay(clampAt(row.at, now)),
    bank = row.bank,
    accountId = "family:${row.ownerMemberId}:${row.bank}",
    direction = if (row.amountRial > 0) "in" else "out",
    amountRial = kotlin.math.abs(row.amountRial),
    signedRial = row.amountRial,
    balanceRial = null,
    feeRial = null,
    mask = "",
    instrument = "unknown",
    merchant = row.merchant,
    merchantNorm = merchantNorm(row.merchant),
    refNo = "",
    printedAt = "",
    channel = "unknown",
    unitPrinted = "none",
    inferred = false,
    parserVer = PARSER_VERSION,
    familyRef = row.id,
    ownerMemberId = row.ownerMemberId,
    sourceKind = row.sourceKind,
)

/**
 * Every leg that counts as a transfer: this phone's settled pairs for its own rows, and for
 * another member's row only the flag its owner published.
 *
 * Their row is theirs to judge. Their phone holds every leg they have, private ones included,
 * and keeps the verdicts they gave, which never leave it. Re-detected here, a payment they had
 * filed as spending paired with a leg on this phone and dropped out of خرج, and the household's
 * report and shared budgets read lower on this phone than on theirs.
 */
fun transferLegs(links: List<LinkCandidate>, family: List<FamilyTxn>): Set<String> =
    transferRefs(links).filterNot { it.startsWith("f:") }.toSet() +
        family.filter { it.transfer }.map { familyLocalRef(it.id) }

/**
 * Rebuild every transaction from the stored messages.
 *
 * Total and idempotent, with no incremental path and no watermark: running it twice over the
 * same `sms_source` must produce byte-identical rows, and that property is what makes shipping
 * a parser fix a thing you can do on a Tuesday. About 8,000 rows land in well under a second.
 *
 * The applied revisions commit with the rows. A local write that lands during this rebuild
 * remains pending, as does a write followed by process death before the rebuild completes.
 *
 * ponytail: full rebuild every time, though a message already read in this process is not read
 * again ([readSources]). Add an incremental path when sms_source passes ~50k rows
 * or measured rebuild time passes ~2s — [META_DERIVE_MS] records the real trigger.
 */
suspend fun derive(
    durable: DurableDb,
    derived: DerivedDb,
    extra: Map<String, Bank>,
    now: Long = System.currentTimeMillis(),
): Int = derivationGate.withLock {
    val started = System.currentTimeMillis()
    val localRevision = durable.meta().get(LOCAL_LEDGER_REVISION) ?: "0"
    val familyRevision = durable.meta().get(META_SYNC_DERIVE_REVISION) ?: "0"
    val sources = durable.smsSource().allOldestFirst()
    // The frozen sender key of each message, for sender-keyed rules: it lives on the message
    // and not on the row, so it rides across in a map the way every durable→derived join does.
    val addrKeys = sources.associate { it.srcHash to it.addrKey }

    // Everything she has decided, loaded once. The two databases cannot be joined — that is the
    // point of them being two files — so the join happens here, in a map, keyed by the message.
    val pinned = durable.decisions().ofKind(DecisionKind.CATEGORY).associate { it.ref to it.value }
    // A transaction she deleted. The message stays in sms_source — evidence is kept — but the
    // row it derives is dropped here, at the one gate every screen, total and family
    // publication reads through, so the delete also tombstones the family's copy on its own.
    val hiddenByHer = durable.decisions().ofKind(DecisionKind.HIDE).mapTo(HashSet()) { it.ref }
    val rules = durable.rules().active()
    val verdicts = durable.linkDecisions().all()

    // Finish durable reads before locking derived.db. A filing can read links while it
    // holds a durable transaction, so acquiring these locks in reverse order can deadlock.
    val hers = settleDirections(
        assignAccounts(readSources(sources, extra, now)) + durable.manual().all().map(::manualToRow),
        durable.decisions().ofKind(DecisionKind.DIRECTION).associate { it.ref to it.value },
    )
    val familyRecords = durable.familyTxns().all()
    val family = familyRecords.map { familyToRow(it, now) }
    // Link before dropping hidden rows, so deleting a message also hides its duplicate.
    val links = findLinks(hers + family, verdicts)
    val dropped = hiddenByHer + hiddenRefs(links.filter { it.aRef in hiddenByHer || it.bRef in hiddenByHer })
    val all = hers.filterNot { it.ref in dropped } + family
    val transfers = transferLegs(links, familyRecords)
    val classes = all.map { classify(it, rules, pinned[it.ref], transfers, addrKeys[it.srcHash]) }
    derived.withTransaction {
        derived.txn().deleteAll()
        derived.classes().deleteAll()
        derived.links().deleteAll()
        for (chunk in all.chunked(500)) derived.txn().insertAll(chunk)
        derived.links().putAll(links)
        derived.classes().putAll(classes)
        derived.meta().put(LedgerMeta(META_APPLIED_LOCAL_REVISION, localRevision))
        derived.meta().put(LedgerMeta(META_APPLIED_FAMILY_REVISION, familyRevision))
        derived.meta().put(LedgerMeta(META_PARSER_VER, PARSER_VERSION.toString()))
        derived.meta().put(LedgerMeta(META_DERIVED_AT, now.toString()))
        derived.meta().put(LedgerMeta(META_DERIVE_MS, (System.currentTimeMillis() - started).toString()))
    }
    all.size
}

/**
 * Plain pins change only their own rows. Advance the marker only from the revision immediately
 * before this edit. Otherwise a pin could acknowledge an unrelated, unfinished rebuild.
 */
internal suspend fun pinClasses(
    derived: DerivedDb,
    assignments: List<Pair<LedgerEntry, String>>,
    revision: Long,
): Boolean = derivationGate.withLock {
    derived.withTransaction {
        val applied = derived.meta().get(META_APPLIED_LOCAL_REVISION)?.toLongOrNull() ?: return@withTransaction false
        if (applied + 1 != revision || needsDerive(derived)) return@withTransaction false
        val refs = assignments.map { it.first.txn.ref }
        if (refs.chunked(500).any { derived.txn().countRefs(it) != it.size }) return@withTransaction false
        derived.classes().putAll(assignments.map { (entry, id) -> classify(entry.txn, emptyList(), pinned = id) })
        derived.meta().put(LedgerMeta(META_APPLIED_LOCAL_REVISION, revision.toString()))
        true
    }
}

/**
 * Whether the stored transactions were produced by the reading this build ships.
 *
 * True when the parser has moved on, and true when this database was rebuilt from scratch —
 * which is the same question, because the marker lives here and dies with the rows.
 */
suspend fun needsDerive(derived: DerivedDb, durable: DurableDb? = null): Boolean {
    if (derived.meta().get(META_PARSER_VER)?.toIntOrNull() != PARSER_VERSION) return true
    if (durable == null) return false
    val local = durable.meta().get(LOCAL_LEDGER_REVISION) ?: "0"
    if (derived.meta().get(META_APPLIED_LOCAL_REVISION) != local) return true
    val required = durable.meta().get(META_SYNC_DERIVE_REVISION) ?: "0"
    val applied = derived.meta().get(META_APPLIED_FAMILY_REVISION) ?: "0"
    return required != applied
}

/**
 * Put the shipped categories and rules in place, and keep them current.
 *
 * REPLACE by id, so a build that renames a category or retunes a shipped rule takes effect —
 * while anything she made, which carries an id of its own, is untouched. Archiving is how a
 * builtin retires; deleting one would orphan every row that named it.
 *
 * A shipped category she renamed or re-marked keeps her name and mark over the build's: the
 * stored mark is how that is told apart (see [Category.glyph]), and the sort and kind still come
 * from the build.
 */
suspend fun seedBuiltins(durable: DurableDb, now: Long = System.currentTimeMillis()) {
    durable.withTransaction {
        val existing = durable.categories().withArchived().associateBy { it.id }
        durable.categories().putAll(BUILTIN_CATEGORIES.map { shipped ->
            val mine = existing[shipped.id]
            val edited = mine?.takeIf { it.glyph.isNotBlank() }
            shipped.copy(
                nameFa = edited?.nameFa ?: shipped.nameFa,
                glyph = edited?.glyph.orEmpty(),
                archived = shipped.archived || mine?.archived == true,
                // An edit keeps its own stamp: the household compares it (see [syncedCategory]),
                // and a stamp renewed every launch would outrank a newer edit from another phone.
                updatedAt = edited?.updatedAt ?: now,
            )
        })
        durable.rules().putAll(BUILTIN_RULES.map { it.copy(createdAt = now, updatedAt = now) })
    }
}

/** One line of the timeline: what happened, what it was filed as, and whether that is settled. */
data class LedgerEntry(
    val txn: Txn,
    val categoryId: String,
    val categoryFa: String,
    val confidence: Int,
    val needsReview: Boolean,
    /** The later leg of a duplicate. Shown struck through, never deleted, always undoable. */
    val duplicate: Boolean,
    /** Both legs of a settled transfer. Counted in neither income nor spending. */
    val transfer: Boolean,
    val ownerMemberId: String = "",
    val ownerName: String = "",
    /** The owner's chosen face, for the rows that mark whose a line is — see [MemberFace]. */
    val ownerAvatar: String = "",
    val categoryEditorName: String = "",
    /** Her own words about this transaction, or blank. A [DecisionKind.NOTE] decision. */
    val note: String = "",
    /**
     * Who wrote [note], when that was somebody else. Blank for her own, which needs no byline.
     *
     * A note is shared with the household and any member can write one on any shared row, so
     * «کادوی تولد مامان» on a row can be words she is reading rather than words she wrote, and a
     * screen that does not say so is putting somebody else's sentence in her mouth.
     */
    val noteAuthorName: String = "",
    val sharedWithFamily: Boolean = true,
    /** Her figure or day laid over the row — see `Edits.kt`. The balance still reads the bank's. */
    val edited: Boolean = false,
    /** The parts the row is split into, empty when it is one — see [splitParts]. */
    val split: List<SplitPart> = emptyList(),
)

/** Everything the ledger screens need, read in one pass. */
data class LedgerView(
    val entries: List<LedgerEntry> = emptyList(),
    val categories: List<Category> = emptyList(),
    val managedCategories: List<Category> = categories,
    val goals: List<GoalProgress> = emptyList(),
    /**
     * The same table as [goals], read the other way — see `Budget.kt`. Ordered by how much of each
     * cap is gone, so the one she needs is the one at the top of the screen.
     */
    val budgets: List<BudgetProgress> = emptyList(),
    /** The same table a third way — see `Installments.kt`. In the order she added them. */
    val installments: List<InstallmentProgress> = emptyList(),
    /** And a fourth — see `Cheques.kt`. The ones she wrote and that have not passed, soonest first: what she owes. */
    val cheques: List<Goal> = emptyList(),
    /** The ones she was given, not yet passed. Apart from [cheques], so no sum of what she owes can hold one. */
    val receivedCheques: List<Goal> = emptyList(),
    /** Both kinds, once she said «پاس شد» — only the dues calendar reads them, for the months they fell due in. */
    val passedCheques: List<Goal> = emptyList(),
    /** ref → yes | no | needed, for the ones she has answered. */
    val worthIt: Map<String, String> = emptyMap(),
    /**
     * ref → whose money it was, for every row she linked to a person — see `Loans.kt`. All of
     * them, the pruned rows' too: a balance is summed off these, not off [entries].
     */
    val loanLinks: Map<String, LoanLink> = emptyMap(),
    /**
     * The marks she picked, by category name — [LocalCustomGlyphs]'s contents.
     *
     * Read off every category rather than off [categories], archived ones included, for the same
     * reason the names are: a row filed under a category she has retired keeps saying what it was
     * filed as, and it must keep drawing it too.
     */
    val marks: Map<String, CategoryGlyph> = emptyMap(),
    /**
     * Who this phone is in its household, blank until it pairs.
     *
     * Carried on the view rather than looked up again wherever it is wanted, because it is what
     * decides whose rows a private cap counts — and a screen that answered that question from a
     * different read than [budgets] did would draw a bar that disagreed with its own figure.
     */
    val mineId: String = "",
    val ready: Boolean = false,
    val health: LedgerHealth = LedgerHealth(),
    val manualBankRows: List<Txn> = emptyList(),
    val discrepancies: Map<String, BalanceDiscrepancy> = emptyMap(),
) {
    /**
     * Everything she actually has to answer, biggest first.
     *
     * Uncapped on purpose: this list is both the deck and the number on the tab badge, and a
     * badge that reads 12 against a backlog of 67 is telling her something false about her own
     * ledger. The deck is finishable because she can close it at any card, not because the
     * count was trimmed to look finishable.
     */
    val review: List<LedgerEntry> by lazy {
        entries.filter { it.needsReview && !it.duplicate && !it.transfer }
            .sortedByDescending { it.txn.amountRial ?: 0L }
    }

    /**
     * Which categories she actually files things under, for [categoryChoices] to order the picker.
     *
     * `by lazy` for the reason `review` is: it walks every entry, and both pickers ask for it on
     * every recomposition. Read off [entries] rather than stored anywhere, so it cannot drift out
     * of step with the ledger — and so that undoing a filing un-learns it, which a counter written
     * at the moment she picked would not.
     */
    val categoryUse: Map<String, Double> by lazy {
        categoryUseOf(entries, tehranDay(System.currentTimeMillis()))
    }

    /** Her notes, for [noteSuggestions] — lazy and read off [entries] for [categoryUse]'s reasons. */
    val notes: List<NoteUse> by lazy { noteUseOf(entries) }
}

data class LedgerEntries(
    val entries: List<LedgerEntry>,
    val categories: List<Category>,
    val categoryDecisions: Map<String, TxnDecision>,
    val marks: Map<String, CategoryGlyph> = emptyMap(),
    val managedCategories: List<Category> = categories,
)

/**
 * Reports and goals need the complete retained ledger. Timeline rendering is lazy;
 * a display page size must never truncate the collection used for accounting.
 */
const val LEDGER_VIEW_LIMIT = Int.MAX_VALUE

suspend fun ledgerEntries(
    derived: DerivedDb,
    durable: DurableDb,
    limit: Int = LEDGER_VIEW_LIMIT,
): LedgerEntries {
    // One snapshot of derived.db: a derive rewrites transactions, links and classes in a single
    // transaction, and reading them one call at a time could straddle it — transactions from
    // before the rebuild, links from after — which is how the filing note once inflated its
    // count. The durable reads stay outside: nothing rewrites those tables underneath a read.
    val (transactions, links, classes) = derived.withTransaction {
        Triple(
            derived.txn().newest(limit),
            derived.links().all(),
            derived.classes().all().associateBy { it.ref },
        )
    }
    val categories = durable.categories().all()
    // Every category ever, for the names — a transaction filed under one she has since retired
    // still says what she filed it as. `categories` stays the live list: that one is the picker.
    val everyCategory = durable.categories().withArchived()
    val names = everyCategory.associate { it.id to it.nameFa }
    val members = durable.familyMembers().all().associateBy { it.id }
    val currentMemberId = durable.meta().get(META_SYNC_MEMBER).orEmpty()
    val sharesSms = durable.meta().get(META_SYNC_SHARE_SMS).toBoolean()
    val excludedBanks = parseExcludedBanks(durable.meta().get(META_SYNC_EXCLUDED_BANKS))
    val categoryDecisions = durable.decisions().ofKind(DecisionKind.CATEGORY).associateBy { it.ref }
    // Kept as the decisions rather than as text: the row says who last wrote it, and a shared
    // note needs that as much as a shared category does. One row per ref — `ref` and `kind` are
    // unique together — so there is nothing to collapse.
    val notes = durable.decisions().ofKind(DecisionKind.NOTE)
        .filter { !it.value.isNullOrBlank() }
        .associateBy { it.ref }
    val hidden = hiddenRefs(links)
    val transfers = transferLegs(links, durable.familyTxns().all())
    // Her corrections, laid over the rows here and not in derive — see `Edits.kt`.
    val edits = listOf(DecisionKind.AMOUNT, DecisionKind.DAY, DecisionKind.MEMBER, DecisionKind.SPLIT)
        .associateWith { kind -> durable.decisions().ofKind(kind).associate { it.ref to it.value } }
    val amounts = edits.getValue(DecisionKind.AMOUNT)
    val days = edits.getValue(DecisionKind.DAY)
    val attributed = edits.getValue(DecisionKind.MEMBER)
    val splits = edits.getValue(DecisionKind.SPLIT)
    // Laid on in derive, not here — see [settleDirections] — so only asked whether she answered it.
    val turned = durable.decisions().ofKind(DecisionKind.DIRECTION).mapTo(HashSet()) { it.ref }
    val entries = transactions.map { original ->
        val txn = editedTxn(original, amounts[original.ref]?.toLongOrNull(), days[original.ref]?.toLongOrNull())
        val filed = classes[txn.ref]
        // A member who has since left falls back to whose row it is.
        val ownerMemberId = attributed[txn.ref]?.takeIf { it in members || it == currentMemberId }
            ?: txn.ownerMemberId.ifBlank { currentMemberId }
        val categoryEditorId = categoryDecisions[txn.ref]?.memberId.orEmpty()
        LedgerEntry(
            txn = txn,
            edited = txn != original || txn.ref in turned,
            split = splitOf(splits[txn.ref], txn.amountRial, names),
            categoryId = filed?.categoryId ?: CAT_UNCATEGORISED,
            categoryFa = names[filed?.categoryId] ?: "دسته‌بندی نشده",
            confidence = filed?.confidence ?: Confidence.NONE,
            needsReview = filed?.needsReview ?: true,
            duplicate = txn.ref in hidden,
            // A detector's pair, or her own answer. Both mean the same thing to every total, so
            // they are the same flag: `spendable`, the day's net and the deck all read this one
            // field, and only this field keeps a transfer out of income and out of spending.
            transfer = txn.ref in transfers || filed?.categoryId == CAT_TRANSFER,
            ownerMemberId = ownerMemberId,
            sharedWithFamily = txn.familyRef.isNotBlank() ||
                (currentMemberId.isNotBlank() && bankOfRow(txn) !in excludedBanks &&
                    (txn.sourceKind != "sms" || sharesSms)),
            ownerName = members[ownerMemberId]?.name.orEmpty(),
            ownerAvatar = members[ownerMemberId]?.avatar.orEmpty(),
            categoryEditorName = members[categoryEditorId]?.name.orEmpty(),
            note = notes[txn.ref]?.value.orEmpty(),
            noteAuthorName = notes[txn.ref]?.memberId
                ?.takeIf { it.isNotBlank() && it != currentMemberId }
                ?.let { members[it]?.name }
                .orEmpty(),
        )
    }.let { rows -> if (days.isEmpty()) rows else rows.sortedByDescending { it.txn.at } }
    return LedgerEntries(entries, categories, categoryDecisions, customGlyphs(everyCategory), everyCategory)
}

suspend fun ledgerView(
    derived: DerivedDb,
    durable: DurableDb,
    limit: Int = LEDGER_VIEW_LIMIT,
    /**
     * The categories دخل و خرج leaves out — `Store.reportExcluded`, one of the two preferences
     * this database-only read takes.
     *
     * It is here rather than read off the screen because a total is measured twice: once for the
     * card she is looking at and once by [LedgerWatchWorker] at 3am for the notification. Left to
     * the screen, the alert would announce a roof the card never showed. Defaulted to the
     * setting's own default — see [budgetRows].
     */
    excluded: Set<String> = PASS_THROUGH_CATEGORIES.keys,
    /**
     * The first day she reads the ledger from — `Store.ledgerStartsOn`, 0 for all of it. Taken
     * here for [excluded]'s reason: the 3am worker counts the same caps and the same backlog, and
     * a start the screen honoured and the worker did not would announce money she set aside.
     */
    startsOn: Long = 0L,
    /**
     * The banks she switched off in تنظیمات — `Store.disabledBanks`. Taken for [startsOn]'s
     * reason: the 3am worker's note reads this view, and a bank the screen left out but the
     * worker did not would announce every one of its spends.
     */
    disabledBanks: Set<String> = emptySet(),
    /**
     * Toman per unit — `effectiveRates` — for a plan, a goal or a cap stated in dollars or gold,
     * priced here so every screen and the 3am note read one figure ([targetRialToday]). Empty leaves
     * such a row unpriced, which it says rather than reading as zero.
     */
    rates: Map<String, Double> = emptyMap(),
    /**
     * The dollar's rate by day and every other recorded asset's — `Store.rateHistory` and
     * `Store.assetRates` — so a savings goal in a unit counts each day at its own rate ([goalProgress]).
     * Empty counts every day at today's, which its card then says.
     */
    rateHistory: Map<Long, Double> = emptyMap(),
    assetRates: Map<String, Map<Long, Double>> = emptyMap(),
): LedgerView {
    val ledger = ledgerEntries(derived, durable, limit)
    // Her rows only: a household member's row at the same bank is their account, not the one
    // she switched off.
    val own = ledger.entries.filterNot { it.txn.bank in disabledBanks && !it.txn.ref.startsWith("f:") }
    // Set aside here, at the view, and nowhere earlier. Below this line the months before the
    // start and the banks she switched off are gone from the timeline, the deck, the reports, the
    // caps and the notes; above it nothing moved — derived.db still holds them, so every balance
    // still reads every message, and the family publication, which reads [ledgerEntries] itself,
    // never mistakes a choice she made on her own phone for deletions to pass on to everyone else's.
    val kept = startingFrom(own, startsOn)
    val answers = durable.decisions().ofKind(DecisionKind.WORTH_IT)
        .mapNotNull { d -> d.value?.let { d.ref to it } }
        .toMap()
    val today = tehranDay(System.currentTimeMillis())
    // One read of the table, split by shape. A budget is a cap goal — see `Budget.kt` — and the
    // live category name is looked up here rather than trusted from the row, so a build that
    // renames a shipped category renames the budget kept against it.
    val active = durable.goals().active()
    val names = ledger.categories.associate { it.id to it.nameFa }
    // Who this phone is, and who else is in the household: the first decides whose rows a private
    // figure counts, the second is how a shared one says whose figure it is. Both blank and empty
    // on a phone that never paired, which is the answer there — see [scopedTo].
    val mineId = durable.meta().get(META_SYNC_MEMBER).orEmpty()
    val memberNames = durable.familyMembers().all().associate { it.id to it.name }
    val links = installmentLinks(durable.decisions().ofKind(DecisionKind.INSTALLMENT), active)
    return LedgerView(
        entries = kept,
        manualBankRows = ledger.entries.mapNotNull { e ->
            e.txn.takeIf { it.ref.startsWith("m:") && it.accountId != "MANUAL" }
        },
        discrepancies = balanceDiscrepancies(ledger.entries, durable.anchors().all()),
        categories = ledger.categories,
        managedCategories = ledger.managedCategories,
        // SAVE by name, not «everything but a cap»: an installment is a row of this table too.
        // Goals and installments read the whole record, not [kept]: what she has put aside and
        // what she has paid off is money that exists, and choosing where to start reading must
        // not take any of it back.
        goals = active.filter { it.kind == GoalKind.SAVE }
            .map {
                goalProgress(
                    goal = it,
                    entries = ledger.entries,
                    today = today,
                    mineId = mineId,
                    ownerName = it.ownerMemberId
                        .takeIf { owner -> owner.isNotBlank() && owner != mineId }
                        ?.let { owner -> memberNames[owner] }
                        .orEmpty(),
                    rates = rates,
                    dayRates = if (it.inUnit) rateSeries(it.unitId, assetRates, rateHistory, rates[it.unitId], today) else emptyMap(),
                )
            },
        budgets = budgetsOf(active, kept, today, names, mineId, memberNames, excluded, rates),
        installments = installmentsByDue(
            active.filter { it.kind == GoalKind.INSTALLMENT }
                .map { installmentProgress(it, links, ledger.entries, today, mineId, rates) },
        ),
        cheques = openCheques(active),
        receivedCheques = openCheques(active, GoalKind.CHEQUE_IN),
        passedCheques = active.filter { it.isCheque && it.endsOn != null },
        worthIt = answers,
        loanLinks = loanLinks(durable.decisions().ofKind(DecisionKind.LOAN)),
        marks = ledger.marks,
        mineId = mineId,
        ready = true,
        health = LedgerHealth(
            oldestDay = kept.minOfOrNull { it.txn.day },
            transactionCount = kept.size,
            sourceCount = durable.smsSource().count(),
            oldestSourceAt = durable.smsSource().oldestAt(),
            lastIngestAt = durable.smsSource().newestIngestedAt(),
            scannedTo = durable.meta().get(SOURCE_SCANNED_TO)?.toLongOrNull(),
            derivedAt = derived.meta().get(META_DERIVED_AT)?.toLongOrNull(),
            deriveMs = derived.meta().get(META_DERIVE_MS)?.toLongOrNull(),
            startsOn = startsOn,
            setAside = own.size - kept.size,
            months = monthCounts(own),
        ),
    )
}

/** The ledger from [startsOn] on — every entry when that is 0, which is «از اول». */
fun startingFrom(entries: List<LedgerEntry>, startsOn: Long): List<LedgerEntry> =
    if (startsOn <= 0L) entries else entries.filter { it.txn.day >= startsOn }

/** How many entries each Jalali month holds, keyed by the month's first day, oldest first. */
fun monthCounts(entries: List<LedgerEntry>): List<Pair<Long, Int>> =
    entries.groupingBy { jalaliMonthStart(it.txn.day) }.eachCount().toSortedMap().toList()

data class LedgerHealth(
    val oldestDay: Long? = null,
    val transactionCount: Int = 0,
    val sourceCount: Int = 0,
    val oldestSourceAt: Long? = null,
    val lastIngestAt: Long? = null,
    val scannedTo: Long? = null,
    val derivedAt: Long? = null,
    val deriveMs: Long? = null,
    /** The day the ledger is read from, as this view was read with it — 0 for all of it. */
    val startsOn: Long = 0L,
    /** How many entries that start leaves out of every screen. */
    val setAside: Int = 0,
    /** The whole ledger per month, the start notwithstanding — what the start picker offers. */
    val months: List<Pair<Long, Int>> = emptyList(),
)

/**
 * What an account holds, worked out rather than accumulated.
 *
 * The newest evidence wins, from either source: a balance the bank stated and a figure she
 * typed in compete on time alone. The bank takes a tie, because a stated balance is the bank's
 * own arithmetic and hers is a memory.
 *
 * Everything the old left fold guaranteed falls out of this more cleanly. A stated balance still
 * beats a computed delta — it *is* the anchor. An out-of-order message needs no guard, because
 * it is just a row with a timestamp. And a parser fix can repair a balance, which a fold could
 * only ever do by wiping and re-folding in order.
 */
fun deriveBalance(
    accountId: String,
    transactions: List<Txn>,
    typed: BalanceAnchor?,
): DerivedBalance? {
    if (transactions.isEmpty() && typed == null) return null
    val ordered = transactions.sortedWith(compareBy({ it.at }, { it.ref }))
    val newestAt = maxOf(ordered.lastOrNull()?.at ?: 0L, typed?.at ?: 0L)

    val stated = ordered.lastOrNull { it.balanceRial != null }
        ?.let { Anchor(it.balanceRial!!, it.at, it.ref) }
    val hers = typed?.let { Anchor(it.balanceRial, it.at, "") }
    // The bank takes a tie: a stated balance is the bank's own arithmetic, hers is a memory.
    val anchor = when {
        stated != null && hers != null -> if (hers.at > stated.at) hers else stated
        else -> stated ?: hers
    }
        ?: return DerivedBalance(
            accountId,
            // Nothing has ever stated a figure, so this is the change since we started reading
            // and not a balance at all. Reported, flagged, and kept out of every total —
            // exactly as an asset with no rate already is. Start on a withdrawal and it is
            // negative, and counting that would take money off her total that never existed.
            ordered.sumOf { it.signedRial ?: 0L },
            newestAt,
            anchored = false,
        )

    // Strictly after: a message that states a balance *and* a delta states the balance after
    // the transaction, so adding its own delta on top would count it twice.
    val since = ordered
        .filter { it.at > anchor.at || (it.at == anchor.at && it.ref > anchor.ref) }
        .sumOf { it.signedRial ?: 0L }
    return DerivedBalance(accountId, anchor.rial + since, newestAt, anchored = true)
}

/** Every account the ledger knows about, with what it holds. */
suspend fun allBalances(derived: DerivedDb, durable: DurableDb): List<DerivedBalance> {
    val fromTransactions = derived.txn().accountIds()
    val anchors = durable.anchors().all()
        .groupBy { it.accountId }
        .mapValues { (_, rows) -> rows.maxByOrNull { it.at }!! }
    val fromAnchors = anchors.keys
    return (fromTransactions + fromAnchors).distinct()
        .mapNotNull { accountId ->
            deriveBalance(accountId, derived.txn().forAccount(accountId), anchors[accountId])
        }
}
