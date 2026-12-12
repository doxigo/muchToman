package com.doxigo.muchtoman

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Delete
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.room.withTransaction
import androidx.sqlite.SQLiteConnection
import androidx.sqlite.execSQL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream

/**
 * `durable.db` — the messages themselves, and later everything she decides about them.
 *
 * Nothing a parser computed lives here. That is the whole point of the split: a parser fix must
 * be shippable for ever without destroying a year of her corrections, and one database with a
 * naming convention makes that a discipline while two files make it something SQLite enforces.
 * `DELETE FROM txn` in the derived database cannot reach across a file boundary.
 *
 * The inbox is the source for *ingest* and nothing else. It stopped being a trustworthy source
 * of truth the moment the horizon became thirteen months of itemised history: SMS apps prune,
 * people clear bank threads, and a phone migration loses messages routinely. Once a message is
 * here, re-deriving the ledger from it is offline, instant, needs no permission, and still works
 * after she revokes READ_SMS.
 */
const val DURABLE_DB_VERSION = 13

@Database(
    entities = [
        SmsSource::class, DurableMeta::class, BalanceAnchor::class,
        Category::class, Rule::class, TxnDecision::class, LinkDecision::class,
        ManualTxn::class, Goal::class, FamilyMember::class, FamilyTxn::class,
        SyncPublication::class, FamilyAsset::class,
    ],
    version = DURABLE_DB_VERSION,
    exportSchema = true,
)
abstract class DurableDb : RoomDatabase() {
    abstract fun smsSource(): SmsSourceDao
    abstract fun meta(): DurableMetaDao
    abstract fun anchors(): BalanceAnchorDao
    abstract fun categories(): CategoryDao
    abstract fun rules(): RuleDao
    abstract fun decisions(): TxnDecisionDao
    abstract fun linkDecisions(): LinkDecisionDao
    abstract fun manual(): ManualTxnDao
    abstract fun goals(): GoalDao
    abstract fun familyMembers(): FamilyMemberDao
    abstract fun familyTxns(): FamilyTxnDao
    abstract fun syncPublications(): SyncPublicationDao
    abstract fun familyAssets(): FamilyAssetDao

    companion object {
        @Volatile private var instance: DurableDb? = null

        /** Balances she typed in herself, which no rescan can ever reconstruct. */
        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL(
                    "CREATE TABLE IF NOT EXISTS `balance_anchor` (" +
                        "`id` TEXT NOT NULL, `account_id` TEXT NOT NULL, `at` INTEGER NOT NULL, " +
                        "`balance_rial` INTEGER NOT NULL, `source` TEXT NOT NULL, " +
                        "`created_at` INTEGER NOT NULL, `updated_at` INTEGER NOT NULL, " +
                        "`deleted` INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(`id`))"
                )
                connection.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_balance_anchor_account_id_at` " +
                        "ON `balance_anchor` (`account_id`, `at`)"
                )
            }
        }

        /** Categories, rules, and every answer she gives about a transaction. */
        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL(
                    "CREATE TABLE IF NOT EXISTS `category` (`id` TEXT NOT NULL, " +
                        "`parent_id` TEXT, `name_fa` TEXT NOT NULL, `kind` TEXT NOT NULL, " +
                        "`sort` INTEGER NOT NULL, `builtin` INTEGER NOT NULL, " +
                        "`archived` INTEGER NOT NULL, `updated_at` INTEGER NOT NULL, " +
                        "PRIMARY KEY(`id`))"
                )
                connection.execSQL(
                    "CREATE TABLE IF NOT EXISTS `rule` (`id` TEXT NOT NULL, " +
                        "`priority` INTEGER NOT NULL, `category_id` TEXT NOT NULL, " +
                        "`p_merchant_norm` TEXT, `p_merchant_like` TEXT, `p_addr_key` TEXT, " +
                        "`p_bank` TEXT, `p_channel` TEXT, `p_direction` TEXT, " +
                        "`p_min_rial` INTEGER, `p_max_rial` INTEGER, `p_instrument` TEXT, " +
                        "`enabled` INTEGER NOT NULL, `builtin` INTEGER NOT NULL, " +
                        "`origin_ref` TEXT, `created_at` INTEGER NOT NULL, " +
                        "`updated_at` INTEGER NOT NULL, `deleted` INTEGER NOT NULL, " +
                        "PRIMARY KEY(`id`))"
                )
                connection.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_rule_enabled_deleted_priority` " +
                        "ON `rule` (`enabled`, `deleted`, `priority`)"
                )
                connection.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_rule_p_merchant_norm` ON `rule` (`p_merchant_norm`)"
                )
                connection.execSQL(
                    "CREATE TABLE IF NOT EXISTS `txn_decision` (`id` TEXT NOT NULL, " +
                        "`ref` TEXT NOT NULL, `kind` TEXT NOT NULL, `value` TEXT, " +
                        "`created_at` INTEGER NOT NULL, `updated_at` INTEGER NOT NULL, " +
                        "`deleted` INTEGER NOT NULL, PRIMARY KEY(`id`))"
                )
                connection.execSQL(
                    "CREATE UNIQUE INDEX IF NOT EXISTS `index_txn_decision_ref_kind` " +
                        "ON `txn_decision` (`ref`, `kind`)"
                )
                connection.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_txn_decision_updated_at` " +
                        "ON `txn_decision` (`updated_at`)"
                )
                connection.execSQL(
                    "CREATE TABLE IF NOT EXISTS `link_decision` (`id` TEXT NOT NULL, " +
                        "`a_ref` TEXT NOT NULL, `b_ref` TEXT NOT NULL, `kind` TEXT NOT NULL, " +
                        "`verdict` TEXT NOT NULL, `created_at` INTEGER NOT NULL, " +
                        "`updated_at` INTEGER NOT NULL, `deleted` INTEGER NOT NULL, " +
                        "PRIMARY KEY(`id`))"
                )
                connection.execSQL(
                    "CREATE UNIQUE INDEX IF NOT EXISTS `index_link_decision_a_ref_b_ref_kind` " +
                        "ON `link_decision` (`a_ref`, `b_ref`, `kind`)"
                )
                connection.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_link_decision_updated_at` " +
                        "ON `link_decision` (`updated_at`)"
                )
            }
        }

        /** Transactions somebody typed in, here or on another device in the household. */
        val MIGRATION_3_4 = object : Migration(3, 4) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL(
                    "CREATE TABLE IF NOT EXISTS `manual_txn` (`id` TEXT NOT NULL, " +
                        "`at` INTEGER NOT NULL, `day` INTEGER NOT NULL, " +
                        "`amount_rial` INTEGER NOT NULL, `account_id` TEXT, " +
                        "`category_id` TEXT, `merchant` TEXT NOT NULL, `note` TEXT NOT NULL, " +
                        "`created_at` INTEGER NOT NULL, `updated_at` INTEGER NOT NULL, " +
                        "`deleted` INTEGER NOT NULL, PRIMARY KEY(`id`))"
                )
                connection.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_manual_txn_day` ON `manual_txn` (`day`)"
                )
            }
        }

        /** Goals, which are the one thing this app is willing to encourage anybody about. */
        val MIGRATION_4_5 = object : Migration(4, 5) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL(
                    "CREATE TABLE IF NOT EXISTS `goal` (`id` TEXT NOT NULL, " +
                        "`name_fa` TEXT NOT NULL, `target_rial` INTEGER NOT NULL, " +
                        "`kind` TEXT NOT NULL, `category_id` TEXT, `period` TEXT NOT NULL, " +
                        "`starts_on` INTEGER NOT NULL, `ends_on` INTEGER, " +
                        "`created_at` INTEGER NOT NULL, `updated_at` INTEGER NOT NULL, " +
                        "`deleted` INTEGER NOT NULL, PRIMARY KEY(`id`))"
                )
            }
        }

        /** Member identities and parsed family transactions. Raw SMS stays in sms_source. */
        val MIGRATION_5_6 = object : Migration(5, 6) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL(
                    "ALTER TABLE `txn_decision` ADD COLUMN `member_id` TEXT NOT NULL DEFAULT ''"
                )
                connection.execSQL(
                    "ALTER TABLE `txn_decision` ADD COLUMN `family_ref` TEXT NOT NULL DEFAULT ''"
                )
                connection.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_txn_decision_family_ref_kind` " +
                        "ON `txn_decision` (`family_ref`, `kind`)"
                )
                connection.execSQL(
                    "CREATE TABLE IF NOT EXISTS `family_member` (`id` TEXT NOT NULL, " +
                        "`name` TEXT NOT NULL, `shares_sms` INTEGER NOT NULL, " +
                        "`updated_at` INTEGER NOT NULL, `deleted` INTEGER NOT NULL, " +
                        "PRIMARY KEY(`id`))"
                )
                connection.execSQL(
                    "CREATE TABLE IF NOT EXISTS `family_txn` (`id` TEXT NOT NULL, " +
                        "`owner_member_id` TEXT NOT NULL, `source_kind` TEXT NOT NULL, " +
                        "`at` INTEGER NOT NULL, `day` INTEGER NOT NULL, `amount_rial` INTEGER NOT NULL, " +
                        "`bank` TEXT NOT NULL, `merchant` TEXT NOT NULL, `updated_at` INTEGER NOT NULL, " +
                        "`deleted` INTEGER NOT NULL, PRIMARY KEY(`id`))"
                )
                connection.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_family_txn_day` ON `family_txn` (`day`)"
                )
                connection.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_family_txn_owner_member_id` " +
                        "ON `family_txn` (`owner_member_id`)"
                )
                connection.execSQL(
                    "CREATE TABLE IF NOT EXISTS `sync_publication` (`id` TEXT NOT NULL, " +
                        "`source_kind` TEXT NOT NULL, `content_hash` TEXT NOT NULL, " +
                        "`updated_at` INTEGER NOT NULL, `deleted` INTEGER NOT NULL, " +
                        "PRIMARY KEY(`id`))"
                )
            }
        }

        /** A mark of her own on a category she made. Blank on everything that shipped. */
        val MIGRATION_6_7 = object : Migration(6, 7) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL(
                    "ALTER TABLE `category` ADD COLUMN `glyph` TEXT NOT NULL DEFAULT ''"
                )
            }
        }

        /** دارایی another member shared: their names, their prices, one row per person. */
        val MIGRATION_7_8 = object : Migration(7, 8) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL(
                    "CREATE TABLE IF NOT EXISTS `family_asset` (`member_id` TEXT NOT NULL, " +
                        "`items_json` TEXT NOT NULL, `total_toman` REAL NOT NULL, " +
                        "`updated_at` INTEGER NOT NULL, `deleted` INTEGER NOT NULL, " +
                        "PRIMARY KEY(`member_id`))"
                )
            }
        }

        /** The face a member picked — an emoji, or a photo thumbnail small enough to sync. */
        val MIGRATION_8_9 = object : Migration(8, 9) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL(
                    "ALTER TABLE `family_member` ADD COLUMN `avatar` TEXT NOT NULL DEFAULT ''"
                )
            }
        }

        /**
         * Whose a budget or a goal is — hers, or the household's — and who last moved its figure.
         *
         * All three default to the private, unattributed answer, which is the only safe direction
         * for a column about sharing: an upgrade must not put a figure on somebody else's phone
         * because a build shipped. On a phone that has never paired the default is also the whole
         * truth, and nothing on screen moves — see [Goal.shared].
         */
        val MIGRATION_9_10 = object : Migration(9, 10) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL("ALTER TABLE `goal` ADD COLUMN `shared` INTEGER NOT NULL DEFAULT 0")
                connection.execSQL(
                    "ALTER TABLE `goal` ADD COLUMN `owner_member_id` TEXT NOT NULL DEFAULT ''"
                )
                connection.execSQL(
                    "ALTER TABLE `goal` ADD COLUMN `edited_by_member_id` TEXT NOT NULL DEFAULT ''"
                )
            }
        }

        val MIGRATION_10_11 = object : Migration(10, 11) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL("ALTER TABLE `family_txn` ADD COLUMN `transfer` INTEGER NOT NULL DEFAULT 0")
            }
        }

        /**
         * The unit a plan is stated in, and one payment in it — `Installments.kt`'s
         * [installmentPaymentRial]. Blank and zero on every existing row, which is exactly what they
         * are: plans in Toman, with `target_rial` meaning what it always meant.
         */
        val MIGRATION_11_12 = object : Migration(11, 12) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL("ALTER TABLE `goal` ADD COLUMN `unit_id` TEXT NOT NULL DEFAULT ''")
                connection.execSQL("ALTER TABLE `goal` ADD COLUMN `unit_amount` REAL NOT NULL DEFAULT 0")
            }
        }

        /**
         * An installment's yearly interest — `Installments.kt`'s [installmentLoan]. Nullable with no
         * default, so every existing row reads as what it is: a plan she gave no rate for, its
         * schedule and every figure exactly what they were. Nothing else in the row moves.
         */
        val MIGRATION_12_13 = object : Migration(12, 13) {
            override fun migrate(connection: SQLiteConnection) {
                connection.execSQL("ALTER TABLE `goal` ADD COLUMN `rate_bp` INTEGER")
            }
        }

        internal fun builder(context: Context, name: String): RoomDatabase.Builder<DurableDb> =
            Room.databaseBuilder(context, DurableDb::class.java, name)
                .addMigrations(
                    MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4, MIGRATION_4_5,
                    MIGRATION_5_6, MIGRATION_6_7, MIGRATION_7_8, MIGRATION_8_9,
                    MIGRATION_9_10, MIGRATION_10_11, MIGRATION_11_12, MIGRATION_12_13,
                )

        fun get(context: Context): DurableDb = instance ?: synchronized(this) {
            instance ?: run {
                // A staged restore is finished here, inside the one window where "durable.db is
                // not open in this process" is a guarantee rather than a hope — this lock, with
                // no instance built yet, before Room ever touches the file. Never thrown out of:
                // a restore that cannot finish must not take the working database with it.
                runCatching { finishStagedRestore(context.applicationContext) }
                    .onFailure {
                        if (restoreInProgress(context)) throw it
                        logFailure("restore completion failed", it)
                    }
                builder(context.applicationContext, "durable.db").build()
                    .also { instance = it }
            }
        }

        /**
         * The early call [AppVm]'s constructor makes, before the first [Store] read, so the
         * first frame after «ببند و باز کن» already shows the backup. Skipped when the database
         * is open — then the swap belongs to the next process, where [get] will make it.
         * Returns whether a restore was completed just now.
         */
        fun completePendingRestore(context: Context): Boolean = synchronized(this) {
            if (instance != null) return false
            runCatching { finishStagedRestore(context.applicationContext) }
                .onFailure {
                    if (restoreInProgress(context)) throw it
                    logFailure("restore completion failed", it)
                }
                .getOrDefault(false)
        }
    }
}

/**
 * A balance she typed in herself.
 *
 * Only hers. A bank's own stated مانده is something a parser read, so it is derived data and
 * lives on the transaction row. These two are conflated today in `BankAccount.anchored`, which
 * is set both by a stated balance and by her typing one, and that is why the migration treats
 * every inherited anchor as hers: a figure of hers wrongly discarded is unrecoverable and
 * silent, while a bank's wrongly kept is superseded by the bank's next message.
 */
@Entity(tableName = "balance_anchor", indices = [Index("account_id", "at")])
data class BalanceAnchor(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "account_id") val accountId: String,
    /** The instant the balance was true, not when she typed it. */
    val at: Long,
    @ColumnInfo(name = "balance_rial") val balanceRial: Long,
    /** `user` or `migrated`. */
    val source: String,
    @ColumnInfo(name = "created_at") val createdAt: Long,
    @ColumnInfo(name = "updated_at") val updatedAt: Long,
    val deleted: Boolean = false,
)

/**
 * A transaction somebody typed in — here, or on the iPhone, which has no other way to add one.
 *
 * The id *is* the ledger reference: `ref = "m:" + id`. That keeps a manual entry in the same
 * namespace as an SMS-derived one without ever colliding with it, so every decision, link and
 * report treats the two identically.
 */
@Entity(tableName = "manual_txn", indices = [Index("day")])
data class ManualTxn(
    @PrimaryKey val id: String,
    val at: Long,
    val day: Long,
    /** Signed: negative is money out. Whole Rial, like everything else in the ledger. */
    @ColumnInfo(name = "amount_rial") val amountRial: Long,
    @ColumnInfo(name = "account_id") val accountId: String? = null,
    @ColumnInfo(name = "category_id") val categoryId: String? = null,
    val merchant: String = "",
    val note: String = "",
    @ColumnInfo(name = "created_at") val createdAt: Long,
    @ColumnInfo(name = "updated_at") val updatedAt: Long,
    val deleted: Boolean = false,
)

/** [FamilyMember.avatar]'s photo shape: this prefix, then base64 JPEG bytes. */
const val AVATAR_PHOTO_PREFIX = "b64:"

/** The two stock faces the picker offers. Plain emoji, so a stock face costs no drawing. */
const val AVATAR_MAN = "👨"
const val AVATAR_WOMAN = "👩"

/** Thumbnail edge in pixels — 44dp at 3x density, the largest disc any screen draws. */
const val AVATAR_PX = 128

/**
 * The longest photo avatar accepted, in base64 characters. [avatarThumbnail] produces ~6–8k
 * for a 128px JPEG; the sync server refuses sealed bodies over 64k. Three-fold headroom on
 * one side, two-fold on the other.
 */
const val AVATAR_B64_MAX = 24_000

/** A person in the family. Names and sharing status are encrypted before synchronization. */
@Entity(tableName = "family_member")
data class FamilyMember(
    @PrimaryKey val id: String,
    val name: String,
    @ColumnInfo(name = "shares_sms") val sharesSms: Boolean = false,
    /**
     * The face they picked: blank for the initial, an emoji for a stock face, or
     * `b64:`-prefixed JPEG bytes for a photo thumbnail — see [MemberFace]. Encrypted before
     * synchronization like the name, because a face is at least as identifying as one.
     */
    val avatar: String = "",
    @ColumnInfo(name = "updated_at") val updatedAt: Long,
    val deleted: Boolean = false,
)

/** A parsed transaction shared by another member. It never contains the original SMS body. */
@Entity(
    tableName = "family_txn",
    indices = [Index("day"), Index("owner_member_id")],
)
data class FamilyTxn(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "owner_member_id") val ownerMemberId: String,
    @ColumnInfo(name = "source_kind") val sourceKind: String,
    val at: Long,
    val day: Long,
    /** Signed whole Rial. */
    @ColumnInfo(name = "amount_rial") val amountRial: Long,
    val bank: String = "MANUAL",
    val merchant: String = "",
    @ColumnInfo(name = "updated_at") val updatedAt: Long,
    val deleted: Boolean = false,
    @ColumnInfo(defaultValue = "0") val transfer: Boolean = false,
)

/** What this device has successfully published, used to send reliable unshare tombstones. */
@Entity(tableName = "sync_publication")
data class SyncPublication(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "source_kind") val sourceKind: String,
    @ColumnInfo(name = "content_hash") val contentHash: String,
    @ColumnInfo(name = "updated_at") val updatedAt: Long,
    val deleted: Boolean = false,
)

/**
 * Another member's دارایی, as they chose to share it: names and Toman values priced on their
 * phone, never re-derived here. One row per member — the record replaces itself wholesale.
 */
@Entity(tableName = "family_asset")
data class FamilyAsset(
    @PrimaryKey @ColumnInfo(name = "member_id") val memberId: String,
    /** Serialized list of [AssetShareItem]. */
    @ColumnInfo(name = "items_json") val itemsJson: String,
    @ColumnInfo(name = "total_toman") val totalToman: Double,
    @ColumnInfo(name = "updated_at") val updatedAt: Long,
    val deleted: Boolean = false,
)

@Dao
interface ManualTxnDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun put(row: ManualTxn)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun putAll(rows: List<ManualTxn>)

    @Query("SELECT * FROM manual_txn WHERE deleted = 0 ORDER BY at DESC")
    suspend fun all(): List<ManualTxn>

    @Query("SELECT COUNT(*) FROM manual_txn WHERE deleted = 0")
    suspend fun count(): Int

    /**
     * Erased outright, not tombstoned — allowed only for rows nobody else was ever told about.
     *
     * `deleted = 1` is how a transaction *she* entered goes away: the row stays so the other
     * phones in the household learn it is gone. Nothing here was ever hers, so there is nobody to
     * tell. See [DEMO_PREFIX].
     */
    @Query("DELETE FROM manual_txn WHERE id LIKE :prefix || '%'")
    suspend fun deleteWithIdPrefix(prefix: String)
}

@Dao
interface FamilyMemberDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun put(row: FamilyMember)

    @Query("SELECT * FROM family_member WHERE deleted = 0 ORDER BY name, id")
    suspend fun all(): List<FamilyMember>

    @Query("SELECT * FROM family_member WHERE id = :id LIMIT 1")
    suspend fun get(id: String): FamilyMember?

    /** Everybody but [kept], erased outright: a mirror of other phones, see `buryHousehold`. */
    @Query("DELETE FROM family_member WHERE id NOT IN (:kept)")
    suspend fun eraseAllBut(kept: List<String>)
}

@Dao
interface FamilyTxnDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun put(row: FamilyTxn)

    @Query("SELECT * FROM family_txn WHERE deleted = 0 ORDER BY at DESC")
    suspend fun all(): List<FamilyTxn>

    @Query("SELECT * FROM family_txn WHERE id = :id LIMIT 1")
    suspend fun get(id: String): FamilyTxn?

    /** Erased, not tombstoned: every row here is another phone's, and the server still has it. */
    @Query("DELETE FROM family_txn")
    suspend fun eraseAll()

    @Query("DELETE FROM family_txn WHERE owner_member_id = :member")
    suspend fun eraseOwnedBy(member: String)

    /** What is still held for a member already gone — see [settleDepartedMembers]. */
    @Query("DELETE FROM family_txn WHERE owner_member_id IN (SELECT id FROM family_member WHERE deleted = 1 AND id != :self)")
    suspend fun eraseDeparted(self: String): Int
}

@Dao
interface SyncPublicationDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun putAll(rows: List<SyncPublication>)

    @Query("SELECT * FROM sync_publication")
    suspend fun all(): List<SyncPublication>

    @Query("DELETE FROM sync_publication WHERE id IN (:ids)")
    suspend fun erase(ids: List<String>)
}

@Dao
interface FamilyAssetDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun put(row: FamilyAsset)

    @Query("SELECT * FROM family_asset WHERE deleted = 0")
    suspend fun all(): List<FamilyAsset>

    @Query("SELECT * FROM family_asset WHERE member_id = :memberId LIMIT 1")
    suspend fun get(memberId: String): FamilyAsset?

    /** Erased, not tombstoned, for the reason [FamilyTxnDao.eraseAll] is. */
    @Query("DELETE FROM family_asset")
    suspend fun eraseAll()

    @Query("DELETE FROM family_asset WHERE member_id = :member")
    suspend fun erase(member: String)

    /** What is still held for a member already gone — see [settleDepartedMembers]. */
    @Query("DELETE FROM family_asset WHERE member_id IN (SELECT id FROM family_member WHERE deleted = 1 AND id != :self)")
    suspend fun eraseDeparted(self: String): Int
}

@Dao
interface BalanceAnchorDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun put(row: BalanceAnchor)

    @Query(
        "SELECT * FROM balance_anchor WHERE account_id = :accountId AND deleted = 0 " +
            "ORDER BY at DESC LIMIT 1"
    )
    suspend fun newest(accountId: String): BalanceAnchor?

    @Query("SELECT * FROM balance_anchor WHERE deleted = 0")
    suspend fun all(): List<BalanceAnchor>

    @Query("SELECT COUNT(*) FROM balance_anchor WHERE deleted = 0")
    suspend fun count(): Int
}

/**
 * One inbox row, kept verbatim.
 *
 * [sender], [addrKey], [body] and [at] are stored rather than only hashed, which is what makes
 * [srcHash] reversible: if a v2 of the hash is ever forced, a migration recomputes it from these
 * columns and rewrites every decision that points at it, in one transaction. A hash whose inputs
 * you did not keep is a trapdoor. There are two exceptions, both made in [ingestBankSms]: a row
 * whose stamp [clampAt] had to move, where the hash keeps the raw stamp the columns no longer
 * hold, and a row whose code [bodyToStore] blanked, where it keeps the raw body. A code is the
 * one input that must not be kept, so those rows can never recompute their own hash.
 */
@Entity(
    tableName = "sms_source",
    indices = [Index("at"), Index("addr_key", "at")],
)
data class SmsSource(
    @PrimaryKey @ColumnInfo(name = "src_hash") val srcHash: String,
    /** Exactly as the provider gave it, spacing and all. */
    val sender: String,
    /** [srcAddrKeyV1] of [sender] — the hash input, stored so the hash can be recomputed. */
    @ColumnInfo(name = "addr_key") val addrKey: String,
    /**
     * Verbatim, but for a code [bodyToStore] blanked. Never normalised on the way in; normalising
     * is the parser's job, downstream.
     */
    val body: String,
    /** `Telephony.Sms.DATE`, epoch milliseconds — [clampAt]-ed at ingest, see [ingestBankSms]. */
    val at: Long,
    @ColumnInfo(name = "ingested_at") val ingestedAt: Long,
    /** Which generation of [srcHash] produced the key. Bumped only by a hash migration. */
    @ColumnInfo(name = "key_gen") val keyGen: Int = 1,
)

@Entity(tableName = "durable_meta")
data class DurableMeta(@PrimaryKey val k: String, val v: String)

@Dao
interface SmsSourceDao {
    /**
     * IGNORE, not REPLACE: re-reading a stretch of inbox must be free and must not rewrite
     * [SmsSource.ingestedAt] on rows that were already here. The primary key is the whole
     * deduplication mechanism now — there is no seen-set and no cap on how many keys it holds.
     */
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertAll(rows: List<SmsSource>): List<Long>

    /** Oldest first — the order a rebuild wants, so a stated balance is never re-applied late. */
    @Query("SELECT * FROM sms_source ORDER BY at ASC")
    suspend fun allOldestFirst(): List<SmsSource>

    /** One sender's rows from [since] on, oldest first — the balance fold's read of notifications. */
    @Query("SELECT * FROM sms_source WHERE sender = :sender AND at >= :since ORDER BY at ASC")
    suspend fun fromSince(sender: String, since: Long): List<SmsSource>

    @Query("SELECT COUNT(*) FROM sms_source")
    suspend fun count(): Int

    @Query("SELECT MAX(at) FROM sms_source")
    suspend fun newestAt(): Long?

    @Query("SELECT MIN(at) FROM sms_source")
    suspend fun oldestAt(): Long?

    /** When something last actually arrived, which is what [clockRunsAhead] holds `now` against. */
    @Query("SELECT MAX(ingested_at) FROM sms_source")
    suspend fun newestIngestedAt(): Long?

    @Query("SELECT addr_key FROM sms_source WHERE src_hash = :srcHash")
    suspend fun addrKeyOf(srcHash: String): String?

    @Query("SELECT body FROM sms_source WHERE src_hash = :srcHash")
    suspend fun bodyOf(srcHash: String): String?

    @Query("DELETE FROM sms_source WHERE at < :before")
    suspend fun deleteBefore(before: Long): Int

    /**
     * By primary key, one statement per row — so no list is ever long enough to pass the 999
     * bound variables API 24's SQLite allows a single `IN (…)`.
     */
    @Delete
    suspend fun delete(rows: List<SmsSource>): Int

    /** The body only: the hash stays the raw message's, as ingest wrote it — see [bodyToStore]. */
    @Query("UPDATE sms_source SET body = :body WHERE src_hash = :srcHash")
    suspend fun setBody(srcHash: String, body: String)

    /**
     * The backstop against a pathological inbox. `LIMIT -1 OFFSET n` is the only way to say
     * "everything past the first n" on the SQLite that API 24 ships (3.9.2 — no window
     * functions, no UPSERT, no generated columns).
     */
    @Query(
        "DELETE FROM sms_source WHERE src_hash IN " +
            "(SELECT src_hash FROM sms_source ORDER BY at DESC LIMIT -1 OFFSET :keep)"
    )
    suspend fun trimToNewest(keep: Int): Int
}

@Dao
interface DurableMetaDao {
    @Query("SELECT v FROM durable_meta WHERE k = :key")
    suspend fun get(key: String): String?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun put(row: DurableMeta)

    /** Absence, not blank: [loadSession] treats any stored value as a session to resume. */
    @Query("DELETE FROM durable_meta WHERE k = :key")
    suspend fun delete(key: String)
}

/** How far back the ledger keeps messages it has read, in Jalali months. */
const val SOURCE_HORIZON_MONTHS = 13

/**
 * Two months of slack below the horizon, so a horizon rolling forward on the first of the month
 * does not throw away a month she has not finished reviewing.
 */
const val SOURCE_GRACE_DAYS = 62L

/**
 * ponytail: a flat row cap as a backstop against a pathological inbox, not a design goal.
 * Thirteen months at a heavy twenty messages a day is about 8,000 rows and 3 MB.
 */
const val SOURCE_HARD_CAP = 50_000

internal const val SOURCE_SCANNED_TO = "source_scanned_to"
internal const val LOCAL_LEDGER_REVISION = "local_ledger_revision"

/** Call inside the same transaction as the change. A killed derive leaves this revision pending. */
internal suspend fun DurableDb.markLedgerChanged(): Long {
    val next = (meta().get(LOCAL_LEDGER_REVISION)?.toLongOrNull() ?: 0L) + 1
    meta().put(DurableMeta(LOCAL_LEDGER_REVISION, next.toString()))
    return next
}

/**
 * The oldest message the ledger will hold on to, as an epoch millisecond.
 *
 * Retention, not reach. It stays a year deep so a ledger that has already been backfilled — or
 * one filled month by month as she uses the app — keeps its year-over-year comparisons.
 */
fun sourceHorizon(now: Long): Long =
    tehranDayStart(jalaliMonthsBack(tehranDay(now), SOURCE_HORIZON_MONTHS))

/** Below this, a stored message is past the horizon plus its grace and can go. */
fun sourcePruneFloor(now: Long): Long = sourceHorizon(now) - SOURCE_GRACE_DAYS * DAY_MS

/** Slack for a bank or carrier clock running a little fast; further out than this is not a time. */
const val AT_FUTURE_SLACK_MS = 48 * 60 * 60 * 1000L

/**
 * A timestamp forced into the span the ledger can live with.
 *
 * A restore tool that writes `DATE` in microseconds stamps a message fifty thousand years out;
 * a negative one stamps it before time. Either way the figure in the body is real money and only
 * its stamp is nonsense — so the money is kept and the day approximated, never the other way
 * round. Left unclamped, the row sorts newest for ever, sits under [SmsSourceDao.trimToNewest]'s
 * protection while real months fall off, and derives a day the Jalali arithmetic cannot even
 * represent (jalCal throws outside years −61..3177).
 */
fun clampAt(at: Long, now: Long): Long = at.coerceIn(0L, now + AT_FUTURE_SLACK_MS)

/** Longer than any real gap between a scan and the newest thing it ever stored. */
const val INGEST_CLOCK_SKEW_MAX_MS = 30L * DAY_MS

/**
 * Whether the wall clock has run away from reality.
 *
 * A clock more than a month past everything ever ingested is a broken clock, not a year of
 * silence: real silence ends the moment a message arrives, and ingesting it moves
 * `MAX(ingested_at)` forward with it. Null means an empty archive, which has nothing to protect.
 */
fun clockRunsAhead(now: Long, lastIngestedAt: Long?): Boolean =
    lastIngestedAt != null && now - lastIngestedAt > INGEST_CLOCK_SKEW_MAX_MS

/**
 * The identity of one inbox row, frozen for ever.
 *
 * This is a **copy** of [senderKey] as it stands today, and it must never be changed again even
 * when [senderKey] itself changes. That is not duplication by accident.
 *
 * [senderKey] is a live function. It has already moved once — the whitespace collapse noted in
 * the scan loop — and it will move again the next time a carrier delivers a header in a shape
 * nobody expected. That is exactly right for "which bank is this", where the answer should
 * improve. It is exactly wrong for a key that a year of her corrections hangs off: the day it
 * changes, every hash changes, and every correction orphans at once.
 *
 * So the two are allowed to drift apart, on purpose. If this one ever has to change, it becomes
 * `srcAddrKeyV2`, [SmsSource.keyGen] goes to 2, and a migration rewrites the stored keys and
 * every reference to them together.
 */
fun srcAddrKeyV1(sender: String): String {
    val trimmed = sender.trim()
    if (trimmed.any { it.isLetter() }) return trimmed.replace(FROZEN_WHITESPACE, " ").lowercase()
    val digits = buildString {
        for (c in trimmed) when (c) {
            in '0'..'9' -> append(c)
            in '۰'..'۹' -> append('0' + (c - '۰'))
            in '٠'..'٩' -> append('0' + (c - '٠'))
            else -> Unit
        }
    }
    return when {
        digits.length == 12 && digits.startsWith("98") -> digits.drop(2)
        digits.length == 11 && digits.startsWith("0") -> digits.drop(1)
        else -> digits
    }
}

private val FROZEN_WHITESPACE = Regex("[\\s\\p{Z}]+")

/**
 * NUL, which cannot occur in an SMS body, so no message can be shaped to forge another's hash by
 * moving the boundary between its fields.
 */
private val FIELD_SEP = Char(0).toString()

/**
 * The identity of one message: a function of the **input** rather than of any interpretation of
 * it, which is the entire reason it survives a parser change. Every alternative — the amount,
 * the category, the account, a row id — is a function of the interpretation, and so changes at
 * precisely the moment the pointer has to hold.
 */
fun srcHash(sender: String, body: String, at: Long): String =
    sha256Hex(srcAddrKeyV1(sender) + FIELD_SEP + at + FIELD_SEP + body.trim())

/** How many transactions one message produced. Zero for nearly every message there is. */
fun refOf(srcHash: String, seq: Int = 0): String = "s:$srcHash:$seq"

/** The reference for a transaction she entered herself. */
fun manualRef(id: String): String = "m:$id"

/** The local, compact reference for a parsed transaction received from another family member. */
fun familyLocalRef(familyRef: String): String = "f:${sha256Hex(familyRef)}"

/**
 * Copy every recognised message the inbox has that we do not already hold.
 *
 * The privacy gate is two checks, and both sit one layer earlier than the parser's own. A body
 * is stored **only** when the sender is a bank we read, so no message from her family or anyone
 * else ever reaches this table; and then only as much of it as [bodyToStore] keeps, because a
 * bank sends its one-time codes from the very number its transactions come from, so the first
 * check lets them through. The second refuses nothing the ledger reads: a code the parser
 * declines, a body with no money in it at all, the digits of a code beside a stated balance. A
 * bank's advert that quotes money is still stored — telling it from a transaction is the
 * parser's job, and a parser fix can only re-read what was kept. The manifest's
 * `allowBackup="false"` keeps what is stored off Google's servers.
 *
 * Her switch is checked here, beside the permission, because it is the one every caller must
 * honour: turning «خواندن پیامک‌های بانک» off with the grant still in place went on storing,
 * deriving and publishing every bank message from both the app and the watch worker.
 *
 * Returns how many new rows were stored.
 */
suspend fun ingestBankSms(
    context: Context,
    db: DurableDb,
    extra: Map<String, Bank>,
    now: Long = System.currentTimeMillis(),
): Int {
    if (!canReadSms(context) || !Store(context).smsEnabled) return 0
    return ingestBankSms(db, extra, now) { since -> readSmsInbox(context, since) }
}

internal suspend fun ingestBankSms(
    db: DurableDb,
    extra: Map<String, Bank>,
    now: Long,
    readInbox: suspend (Long) -> List<RawSms>,
): Int {
    // A first ingest starts here, at `now`: nothing already sitting in the inbox is read. This
    // used to start at the first of the current Jalali month, which let the calendar decide how
    // much homework a new ledger opened on — four weeks of it on the 29th, none on the 1st.
    // Reaching back is [rewindIngest]'s job, and that one is asked for. A watermark, once
    // written, always wins, so this is only ever consulted when nothing has been read yet.
    val since = db.withTransaction {
        db.meta().get(SOURCE_SCANNED_TO)?.toLongOrNull() ?: now.also {
            db.meta().put(DurableMeta(SOURCE_SCANNED_TO, it.toString()))
        }
    }
    val messages = readInbox(since)
    if (messages.isEmpty()) return 0

    // Read before anything is written, so it describes the archive and not this scan. One scan
    // with the phone at 2035 used to run the prune below against 2035's floor — the whole
    // archive, gone — and park the watermark ten years out, freezing ingest long after the
    // clock was fixed. When the clock is that far past everything ever received, nothing
    // destructive and nothing irreversible happens on its say-so.
    val lastIngest = db.smsSource().newestIngestedAt()
    val brokenClock = clockRunsAhead(now, lastIngest)
    val ceiling = if (brokenClock) lastIngest!! + INGEST_CLOCK_SKEW_MAX_MS else now

    var stored = 0
    // Chunked so a kill part way through resumes at the last chunk boundary rather than starting
    // again: the rows and the watermark move in one transaction, so they can never disagree about
    // what has been read. The next read is `DATE >=` the watermark — see [readSmsInbox] — so the
    // boundary row is read twice and the primary key absorbs it; strictly-after lost the second
    // of two same-millisecond rows straddling a chunk cut for ever.
    for (chunk in messages.chunked(500)) {
        val rows = chunk.mapNotNull { sourceRow(it, extra, now) }
        // Never past now, or past what a broken clock may claim: one inbox row stamped in 2030
        // by a restored backup or a skewed carrier clock would otherwise park the watermark
        // there and freeze ingest for ever.
        val watermark = minOf(chunk.maxOf { it.at }, ceiling)
        db.withTransaction {
            val added = db.smsSource().insertAll(rows).count { it != -1L }
            if (added > 0) db.markLedgerChanged()
            stored += added
            db.meta().put(DurableMeta(SOURCE_SCANNED_TO, watermark.toString()))
        }
    }
    if (!brokenClock) {
        db.withTransaction {
            val removed = db.smsSource().deleteBefore(sourcePruneFloor(now)) +
                db.smsSource().trimToNewest(SOURCE_HARD_CAP)
            if (removed > 0) db.markLedgerChanged()
        }
    }
    return stored
}

/**
 * Store what a bank's own app said, beside its messages — see [BankNotificationListener].
 *
 * The same two-check gate as [ingestBankSms], through the same [sourceRow]: a notification from an
 * app that is not a bank's never reaches the table, and a code in one is blanked like a code in a
 * message. No watermark, because nothing can be re-read: a notification exists once, when it is
 * posted. The primary key is what makes hearing the same one twice free.
 */
suspend fun ingestNotifications(
    db: DurableDb,
    notes: List<RawSms>,
    extra: Map<String, Bank>,
    now: Long = System.currentTimeMillis(),
): Int {
    val rows = notes.mapNotNull { sourceRow(it, extra, now) }
    if (rows.isEmpty()) return 0
    return db.withTransaction {
        val added = db.smsSource().insertAll(rows).count { it != -1L }
        if (added > 0) db.markLedgerChanged()
        added
    }
}

private fun sourceRow(m: RawSms, extra: Map<String, Bank>, now: Long): SmsSource? {
    if (bankOf(m.from, extra) == null) return null
    val body = bodyToStore(m.body) ?: return null
    return SmsSource(
        // The hash keeps the raw stamp and the raw body: identity must be whatever every future
        // re-read of the same inbox row computes, and the clamp below moves with `now`. The one
        // cost is that a clamped or blanked row's stored columns no longer recompute its own hash
        // — accepted, because that stamp was never a real time to begin with, and that code is
        // exactly what must not be kept.
        srcHash = srcHash(m.from, m.body, m.at),
        sender = m.from,
        addrKey = srcAddrKeyV1(m.from),
        body = body,
        // The money is never wrong, only its day — see [clampAt].
        at = clampAt(m.at, now),
        ingestedAt = now,
    )
}

private val RANDOM by lazy { java.security.SecureRandom() }

/**
 * A time-ordered UUID. The first six bytes are the millisecond, so ids sort by creation and an
 * index over them stays local — which matters once these rows are the unit the sync layer moves
 * and orders. The JDK has no v7 of its own.
 */
fun uuid7(now: Long = System.currentTimeMillis()): String {
    val b = ByteArray(16)
    RANDOM.nextBytes(b)
    for (i in 0..5) b[i] = (now shr (40 - 8 * i)).toByte()
    b[6] = ((b[6].toInt() and 0x0f) or 0x70).toByte() // version 7
    b[8] = ((b[8].toInt() and 0x3f) or 0x80).toByte() // RFC variant
    val hex = "0123456789abcdef"
    return buildString(36) {
        for (i in b.indices) {
            if (i == 4 || i == 6 || i == 8 || i == 10) append('-')
            val v = b[i].toInt() and 0xff
            append(hex[v ushr 4]); append(hex[v and 0x0f])
        }
    }
}

private const val ANCHORS_MIGRATED = "anchors_migrated"

/**
 * Carry the balances she anchored by hand into the ledger, once.
 *
 * `BankAccount.anchored` is set both by a bank stating a مانده and by her typing a figure in,
 * and nothing stored today can tell those apart. **Every one of them is treated as hers.** The
 * risk is asymmetric and only points one way: a figure of hers wrongly discarded is
 * unrecoverable and silent, while a bank's wrongly preserved is superseded the moment that bank
 * states another balance at a later time. Rows written from here on carry the distinction.
 *
 * Her total must not move on the launch that introduces the ledger. Anything else reads as the
 * app losing her money.
 */
suspend fun migrateAnchorsFromPrefs(accounts: List<BankAccount>, db: DurableDb, now: Long) {
    if (db.meta().get(ANCHORS_MIGRATED) != null) return
    db.withTransaction {
        for (account in accounts) {
            if (!account.anchored) continue
            db.anchors().put(
                BalanceAnchor(
                    id = uuid7(now),
                    accountId = account.key,
                    at = account.updatedAt,
                    balanceRial = Math.round(account.balance * 10.0),
                    source = "migrated",
                    createdAt = now,
                    updatedAt = now,
                )
            )
        }
        db.meta().put(DurableMeta(ANCHORS_MIGRATED, now.toString()))
    }
}

/**
 * The typed figure kept beside the ledger as well as in the balance fold's preferences.
 */
suspend fun anchorTyped(db: DurableDb, accountId: String, balanceToman: Double, at: Long) {
    db.anchors().put(BalanceAnchor(uuid7(at), accountId, at, Math.round(balanceToman * 10.0), "user", at, at))
}

private const val BALANCES_REPAIRED = "balances_repaired"

/**
 * Whether [repairBalances] has run under this [PARSER_VERSION]. Keyed to it like [sweepSources]: a
 * parser change is the one thing that can turn a message the fold already read into one it declines.
 */
suspend fun balancesRepaired(db: DurableDb): Boolean =
    db.meta().get(BALANCES_REPAIRED) == PARSER_VERSION.toString()

/** [repairDeclinedBalances] over every stored message, with her newest typed figure per account. */
suspend fun repairBalances(db: DurableDb, accounts: List<BankAccount>, extra: Map<String, Bank>): List<BankAccount> {
    val stored = db.smsSource().allOldestFirst().map { RawSms(it.sender, it.body, it.at) }
    val typed = db.anchors().all().groupBy { it.accountId }.mapValues { (_, rows) -> rows.maxBy { it.at } }
    return repairDeclinedBalances(accounts, stored, typed, extra)
}

suspend fun markBalancesRepaired(db: DurableDb) =
    db.meta().put(DurableMeta(BALANCES_REPAIRED, PARSER_VERSION.toString()))

private const val SOURCES_SWEPT = "sources_swept"

/**
 * Hold every stored body to what [bodyToStore] would keep of it today, as though it had arrived
 * now: a one-time code or a body with no money in it is deleted, a code beside a stated balance
 * has its digits blanked in place. Builds from before [ingestBankSms] asked kept them all.
 *
 * Nothing she sees moves. [bodyToStore] refuses nothing the ledger reads, so no transaction,
 * balance or anchor was ever derived from a deleted row, and a blanked one derives exactly what it
 * did. What goes is a code sitting in the table, and in every backup made of it from here on.
 *
 * Keyed to [PARSER_VERSION] rather than run once: what is kept is the parser's call, changing it
 * bumps that version, and the archive is then swept again under the new reading. A backup restored
 * from before any sweep carries no marker, so it is swept too.
 *
 * Returns when the oldest row it changed had been stored, or null when it changed none — which is
 * how the caller tells whether a backup file made before now still holds one.
 */
suspend fun sweepSources(db: DurableDb): Long? {
    val swept = PARSER_VERSION.toString()
    if (db.meta().get(SOURCES_SWEPT) == swept) return null
    return db.withTransaction {
        val changed = db.smsSource().allOldestFirst()
            .map { it to bodyToStore(it.body) }
            .filter { (row, kept) -> kept != row.body }
        db.smsSource().delete(changed.filter { it.second == null }.map { it.first })
        for ((row, kept) in changed) if (kept != null) db.smsSource().setBody(row.srcHash, kept)
        db.meta().put(DurableMeta(SOURCES_SWEPT, swept))
        changed.minOfOrNull { it.first.ingestedAt }
    }
}

/**
 * Reach back to the horizon again on the next ingest.
 *
 * Needed when a sender becomes readable that was not before — she confirms a new shortcode, or a
 * bank is added to the enum. Those messages were skipped by the gate above, so the watermark has
 * long since passed them and only a walk back to the horizon finds them. Idempotent: re-reading
 * costs time and nothing else, because the primary key absorbs everything already held.
 *
 * The horizon is written out rather than the watermark cleared. Clearing it would fall through to
 * `now` — reading nothing at all — and a sender she has just confirmed is one whose *history* she
 * is asking for. Retention reaches a year back, so nothing read here is pruned on the way out.
 */
suspend fun rewindIngest(db: DurableDb, now: Long = System.currentTimeMillis()) {
    db.meta().put(DurableMeta(SOURCE_SCANNED_TO, sourceHorizon(now).toString()))
}

// ——— The encrypted backup: durable.db as bytes going out, and the staged swap coming back ———

/**
 * `durable_meta` rows stripped from every exported copy: the family-sync device identity, its
 * token, keys and cursor. A backup restored onto a second phone must arrive as a *new* device and
 * re-pair with a fresh invite — two phones writing to the household under one token and one seq
 * cursor would corrupt each other's sync, and a leaked backup file must not be able to impersonate
 * the phone it came from even to someone who has the passphrase. Pinned by ExportTest. The same
 * keys are deleted from a file being restored, in [validateRestoreDatabase].
 */
val BACKUP_STRIPPED_META: List<String> = listOf(
    META_SYNC_BASE, META_SYNC_TOKEN, META_SYNC_TOKEN_AT, META_SYNC_DEVICE, META_SYNC_MEMBER,
    META_SYNC_SCOPE, META_SYNC_KEY, META_SYNC_SEQ, META_SYNC_IDENTITY_OK, META_SYNC_SHARE_SMS,
    META_SYNC_ROTATION, META_SYNC_READ, META_SYNC_PAIRING,
)

/**
 * The durable database as one byte array, safe to hand to the envelope.
 *
 * A live SQLite file cannot simply be read — half its truth may be sitting in the WAL, and a
 * writer landing mid-copy tears the pages. So: checkpoint everything into the main file, then
 * take the database's own write lock for the duration of the copy. With the one writer slot held
 * and nothing committing, no page of the main file can move; WAL readers are untouched. A busy
 * checkpoint leaves changes outside the main file. Refuse an incomplete export after retries.
 *
 * The copy — never the live file — then has [BACKUP_STRIPPED_META] deleted from it.
 *
 * The live file is swept first ([sweepSources]), so no file made here can hold a one-time code
 * even if the launch that should have swept has not got that far: a file, once saved, is out of
 * reach.
 */
suspend fun backupDurableDbBytes(
    context: Context,
    db: DurableDb,
    readCopy: ((SQLiteDatabase) -> Unit)? = null,
): ByteArray =
    withContext(Dispatchers.IO) {
        sweepSources(db)
        val sql = db.openHelper.writableDatabase
        val checkpointed = (1..3).any {
            sql.query("PRAGMA wal_checkpoint(TRUNCATE)").use { c ->
                c.moveToFirst() && c.getInt(0) == 0
            }
        }
        check(checkpointed) { "database busy during backup" }
        val temp = File(context.cacheDir, "backup-${uuid7()}.db")
        try {
            sql.beginTransaction()
            try {
                val source = File(sql.path!!)
                check(File(source.path + "-wal").length() == 0L) { "database changed during backup" }
                source.copyTo(temp, overwrite = true)
            } finally {
                sql.endTransaction()
            }
            SQLiteDatabase.openDatabase(temp.path, null, SQLiteDatabase.OPEN_READWRITE).use { plain ->
                for (key in BACKUP_STRIPPED_META) {
                    plain.execSQL("DELETE FROM durable_meta WHERE k = ?", arrayOf(key))
                }
                // Rebuild the copy so old credentials and swept SMS cannot survive on free pages.
                plain.execSQL("VACUUM")
                readCopy?.invoke(plain)
                // The sole connection, so this cannot be busy: the deletes land in the main file.
                plain.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null).use { check(it.moveToFirst() && it.getInt(0) == 0) }
            }
            temp.readBytes()
        } finally {
            for (suffix in listOf("", "-wal", "-shm", "-journal")) File(temp.path + suffix).delete()
        }
    }

private const val RESTORE_DB = "durable.db.restore"
private const val RESTORE_PREFS = "durable.db.restore-prefs"
private const val RESTORE_READY = "durable.db.restore-ready"
private const val RESTORE_ROLLBACK = "durable.db.restore-original"
private const val RESTORE_ROLLBACK_PREFS = "durable.db.restore-original-prefs"
private const val RESTORE_ROLLBACK_READY = "durable.db.restore-original-ready"
private val DATABASE_SUFFIXES = listOf("", "-wal", "-shm", "-journal")

private fun writeSynced(file: File, bytes: ByteArray) {
    FileOutputStream(file).use { out ->
        out.write(bytes)
        out.fd.sync()
    }
}

private fun copySynced(source: File, target: File) {
    source.inputStream().use { input ->
        FileOutputStream(target).use { output ->
            input.copyTo(output)
            output.fd.sync()
        }
    }
}

/**
 * Opens the actual Room schema, including migrations, before any live data is replaced — and
 * takes the sync session out of the copy ([BACKUP_STRIPPED_META]).
 */
internal fun validateRestoreDatabase(context: Context, file: File) {
    SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY).use { sql ->
        if (sql.version > DURABLE_DB_VERSION) {
            throw BackupException(BackupFault.NEWER_FORMAT, "newer database schema")
        }
        require(sql.version in 1..DURABLE_DB_VERSION) { "unsupported database schema" }
        sql.rawQuery("PRAGMA integrity_check", null).use { result ->
            check(result.moveToFirst() && result.getString(0) == "ok" && !result.moveToNext()) {
                "database integrity check failed"
            }
        }
        // The ledger's own schema has no trigger and no view, so one in a backup was put there
        // by hand — and a trigger on durable_meta could write a session back after the strip below.
        sql.rawQuery("SELECT COUNT(*) FROM sqlite_master WHERE type IN ('trigger', 'view')", null).use { found ->
            check(found.moveToFirst() && found.getInt(0) == 0) { "database carries triggers or views" }
        }
    }
    val db = DurableDb.builder(context, file.absolutePath).build()
    try {
        val sql = db.openHelper.writableDatabase
        sql.query("SELECT COUNT(*) FROM sms_source").use { check(it.moveToFirst()) }
        // What export leaves out, import refuses to take: a file made by this app has none of
        // these rows, so one that has them was edited — and a session it carried would point
        // this phone's sync at whoever wrote it. A restored phone pairs again, as it always did.
        for (key in BACKUP_STRIPPED_META) {
            sql.execSQL("DELETE FROM durable_meta WHERE k = ?", arrayOf<Any?>(key))
        }
        sql.query("PRAGMA wal_checkpoint(TRUNCATE)").use {
            check(it.moveToFirst() && it.getInt(0) == 0) { "database checkpoint failed" }
        }
    } finally {
        db.close()
    }
}

/** The ready marker is written only after decryption, schema validation and migration succeed. */
fun stageRestore(context: Context, dbBytes: ByteArray, prefsJson: String) {
    decodeBackupPrefs(prefsJson)
    val dir = context.getDatabasePath("durable.db").parentFile ?: error("no database dir")
    dir.mkdirs()
    val dbTmp = File(dir, "$RESTORE_DB.tmp")
    try {
        DATABASE_SUFFIXES.forEach { File(dbTmp.path + it).delete() }
        writeSynced(dbTmp, dbBytes)
        validateRestoreDatabase(context, dbTmp)
        val ready = File(dir, RESTORE_READY)
        check(!ready.exists() || ready.delete()) { "could not clear previous restore marker" }
        DATABASE_SUFFIXES.drop(1).forEach { suffix ->
            val sidecar = File(dir, RESTORE_DB + suffix)
            check(!sidecar.exists() || sidecar.delete()) { "could not clear staged database sidecar" }
        }
        check(dbTmp.renameTo(File(dir, RESTORE_DB))) { "could not stage database" }
        val prefsTmp = File(dir, "$RESTORE_PREFS.tmp")
        writeSynced(prefsTmp, prefsJson.toByteArray(Charsets.UTF_8))
        check(prefsTmp.renameTo(File(dir, RESTORE_PREFS))) { "could not stage preferences" }
        writeSynced(File(dir, RESTORE_READY), ByteArray(0))
    } finally {
        DATABASE_SUFFIXES.forEach { File(dbTmp.path + it).delete() }
    }
}

private fun restoreInProgress(context: Context): Boolean {
    val dir = context.getDatabasePath("durable.db").parentFile
    return File(dir, RESTORE_ROLLBACK_READY).exists() || File(dir, RESTORE_READY).exists()
}

private fun clearRestoreRollback(dir: File) {
    val marker = File(dir, RESTORE_ROLLBACK_READY)
    check(!marker.exists() || marker.delete()) { "could not finish restore rollback" }
    DATABASE_SUFFIXES.forEach { File(dir, RESTORE_ROLLBACK + it).delete() }
    File(dir, RESTORE_ROLLBACK_PREFS).delete()
}

private fun restoreOriginal(context: Context, target: File, dir: File) {
    val prefs = decodeBackupPrefs(File(dir, RESTORE_ROLLBACK_PREFS).readText())
    DATABASE_SUFFIXES.forEach { suffix ->
        val original = File(dir, RESTORE_ROLLBACK + suffix)
        val destination = File(target.path + suffix)
        if (original.exists()) {
            val temp = File(destination.path + ".rollback-tmp")
            copySynced(original, temp)
            check(temp.renameTo(destination)) { "could not restore original database" }
        } else {
            check(!destination.exists() || destination.delete()) { "could not clear restored database" }
        }
    }
    applyRestoredPrefs(context, prefs, rollback = true)
    clearRestoreRollback(dir)
}

/** Only called before the durable singleton is opened. Staging remains intact until commit. */
internal fun finishStagedRestore(context: Context): Boolean {
    try {
        return installStagedRestore(context)
    } catch (failure: Throwable) {
        val dir = context.getDatabasePath("durable.db").parentFile
        val ready = File(dir, RESTORE_READY)
        // After a successful rollback the original ledger will accept edits again. A future
        // launch must not replace them with a previously failed import.
        if (!File(dir, RESTORE_ROLLBACK_READY).exists() && ready.delete()) {
            File(dir, RESTORE_PREFS).delete()
            DATABASE_SUFFIXES.forEach { File(dir, RESTORE_DB + it).delete() }
        }
        throw failure
    }
}

private fun installStagedRestore(context: Context): Boolean {
    val target = context.getDatabasePath("durable.db")
    val dir = target.parentFile ?: return false
    val ready = File(dir, RESTORE_READY)
    val rollbackReady = File(dir, RESTORE_ROLLBACK_READY)
    if (!ready.exists()) {
        clearRestoreRollback(dir)
        return false
    }
    if (rollbackReady.exists()) restoreOriginal(context, target, dir)

    val stagedPrefs = File(dir, RESTORE_PREFS)
    val stagedDb = File(dir, RESTORE_DB)
    val prefs = decodeBackupPrefs(stagedPrefs.readText())
    // The staged file is not validated again here. stageRestore checked it when it was written,
    // and the check after the install below reads the very same bytes with the rollback already in
    // place — a second integrity pass and Room open on Main at launch bought nothing those two
    // do not.

    clearRestoreRollback(dir)
    DATABASE_SUFFIXES.forEach { suffix ->
        File(target.path + suffix).takeIf { it.exists() }?.let {
            copySynced(it, File(dir, RESTORE_ROLLBACK + suffix))
        }
    }
    writeSynced(
        File(dir, RESTORE_ROLLBACK_PREFS),
        encodeBackupPrefs(exportablePrefs(context)).toByteArray(Charsets.UTF_8),
    )
    writeSynced(rollbackReady, ByteArray(0))

    try {
        val install = File(dir, "$RESTORE_DB.install")
        copySynced(stagedDb, install)
        DATABASE_SUFFIXES.drop(1).forEach { suffix ->
            val sidecar = File(target.path + suffix)
            check(!sidecar.exists() || sidecar.delete()) { "could not remove database sidecar" }
        }
        check(install.renameTo(target)) { "could not install restored database" }
        validateRestoreDatabase(context, target)
        applyRestoredPrefs(context, prefs)
        for (name in listOf("derived.db", "derived.db-wal", "derived.db-shm")) {
            val cache = File(dir, name)
            check(!cache.exists() || cache.delete()) { "could not clear derived database" }
        }
        check(ready.delete()) { "could not commit restore" }
    } catch (failure: Throwable) {
        runCatching { restoreOriginal(context, target, dir) }
            .onFailure { failure.addSuppressed(it) }
        throw failure
    }
    clearRestoreRollback(dir)
    stagedPrefs.delete()
    DATABASE_SUFFIXES.forEach { File(stagedDb.path + it).delete() }
    return true
}
