package com.doxigo.muchtoman

import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import kotlinx.serialization.json.*
import java.io.File
import kotlin.io.encoding.Base64

private val portableJson = Json { encodeDefaults = true; ignoreUnknownKeys = true }

internal suspend fun makeBackupPayload(context: Context, db: DurableDb, portable: Boolean): BackupPayload {
    val prefs = exportablePrefs(context)
    var browser: JsonObject? = null
    val bytes = backupDurableDbBytes(context, db) { copy ->
        if (portable) browser = browserCopy(copy, Store(context), canReadNotifications(context))
    }
    return BackupPayload(prefs, Base64.encode(bytes), browser)
}

// Only local ledger tables. Neither household mirrors, publication marks nor session keys travel.
private val portableTables = mapOf(
    "categories" to "category", "rules" to "rule", "manual" to "manual_txn",
    "links" to "link_decision", "decisions" to "txn_decision", "goals" to "goal",
    "anchors" to "balance_anchor", "sources" to "sms_source",
)
private val flags = setOf("deleted", "builtin", "archived", "enabled", "shared")
private val underscore = Regex("_([a-z])")

internal fun browserCopy(db: SQLiteDatabase, store: Store, notified: Boolean): JsonObject {
    val accounts = store.bankAccounts
    val counted = countedBankAccounts(accounts, store.smsEnabled, notified)
    val frozen = accounts.map { it.bank }.toSet() - counted.map { it.bank }.toSet()
    val extra = extraLookup(store.extraBankNumbers)
    val preferences = buildJsonObject {
        put("name", store.name)
        put("themeMode", store.themeMode.name)
        put("textSize", store.textSize)
        put("showRial", store.showRial)
        put("fullAmounts", store.fullAmounts)
        put("analysisSettings", store.analysisSettings)
        put("refundLinks", store.refundLinks)
        put("quipTone", store.quipTone.name)
        put("ledgerStartsOn", store.ledgerStartsOn)
        put("installmentReminder", store.installmentReminder)
        put("dailySummary", store.dailySummary)
        put("holdings", portableJson.encodeToJsonElement(store.holdings))
        put("history", portableJson.encodeToJsonElement(store.history))
        put("rateHistory", portableJson.encodeToJsonElement(store.rateHistory))
        put("assetRates", portableJson.encodeToJsonElement(store.assetRates))
        put("wanted", portableJson.encodeToJsonElement(store.wanted))
        put("overrides", portableJson.encodeToJsonElement(store.overrides))
        put("loans", portableJson.encodeToJsonElement(store.loans))
        put("reportExcluded", portableJson.encodeToJsonElement(store.reportExcluded))
        put("disabledBanks", portableJson.encodeToJsonElement(store.disabledBanks + frozen))
    }
    val typed = mutableMapOf<String, Long>()
    val tables = buildJsonObject {
        for ((target, table) in portableTables) putJsonArray(target) {
            db.rawQuery("SELECT * FROM $table", null).use { rows ->
                val names = rows.columnNames.map { column -> underscore.replace(column) { it.groupValues[1].uppercase() } }
                while (rows.moveToNext()) addJsonObject {
                    fun field(column: String) = rows.getString(rows.getColumnIndexOrThrow(column))
                    if (target == "anchors" && field("deleted") == "0") {
                        val key = field("account_id")
                        typed[key] = maxOf(typed[key] ?: Long.MIN_VALUE, field("at").toLong())
                    }
                    for ((i, key) in names.withIndex()) {
                        if (target == "sources") {
                            when (key) {
                                "srcHash" -> put("id", rows.getString(i))
                                "sender" -> put("bank", (bankOf(rows.getString(i), extra) ?: Bank.OTHER).name)
                                "body", "at", "ingestedAt", "addrKey" -> put(key, rows.valueAt(i, key))
                            }
                        } else if (key == "id" && target == "decisions") {
                            put(key, "${field("kind")}:${field("ref")}")
                        } else if (key == "id" && target == "links") {
                            put(key, "${field("kind")}:${field("a_ref")}:${field("b_ref")}")
                        } else put(key, rows.valueAt(i, key))
                    }
                }
            }
            // A saved balance may predate the retained inbox or have no source at all. Apply
            // it after the last event included in that balance, never before the same SMS.
            if (target == "anchors") for (account in accounts.filter { it.anchored }) {
                if (account.manual) {
                    // Switching to a hand-kept account leaves older SMS in the ledger only.
                    addJsonObject {
                        put("id", "forget:${account.key}")
                        put("accountId", account.key)
                        put("at", account.updatedAt - 1)
                        put("balanceRial", 0)
                        put("source", "user")
                        put("createdAt", account.updatedAt)
                        put("updatedAt", account.updatedAt)
                        put("deleted", true)
                    }
                    if (typed[account.key] == account.updatedAt) continue
                }
                val at = account.updatedAt + 1
                addJsonObject {
                    put("id", "portable:${account.key}")
                    put("accountId", account.key)
                    put("at", at)
                    put("balanceRial", csvRial(account.balance))
                    put("source", "migrated")
                    put("createdAt", at)
                    put("updatedAt", at)
                    put("deleted", false)
                }
            }
        }
    }
    return buildJsonObject {
        put("pwa", 1)
        put("prefs", preferences)
        put("tables", tables)
        put("accountKeys", portableJson.encodeToJsonElement(accounts.map { it.key }))
    }
}

private fun Cursor.valueAt(i: Int, key: String): JsonElement = when (getType(i)) {
    Cursor.FIELD_TYPE_NULL -> JsonNull
    Cursor.FIELD_TYPE_INTEGER -> if (key in flags) JsonPrimitive(getLong(i) != 0L) else JsonPrimitive(getLong(i))
    Cursor.FIELD_TYPE_FLOAT -> JsonPrimitive(getDouble(i))
    else -> JsonPrimitive(getString(i))
}

internal fun verifyBackupDatabase(context: Context, payload: BackupPayload): String {
    val file = File(context.cacheDir, "verify-${uuid7()}.db")
    try {
        file.writeBytes(Base64.decode(payload.durableDbB64))
        validateRestoreDatabase(context, file)
        val holdings = payload.prefs["holdings"]?.let { portableJson.decodeFromString<List<Holding>>(it.v).size } ?: 0
        SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY).use { db ->
            fun count(table: String) = db.rawQuery("SELECT count(*) FROM $table", null).use {
                check(it.moveToFirst())
                faNumber(it.getDouble(0))
            }
            return "${count("sms_source")} پیامک، ${count("manual_txn WHERE deleted = 0")} تراکنش دستی، ${faNumber(holdings.toDouble())} دارایی"
        }
    } finally {
        for (suffix in listOf("", "-wal", "-shm", "-journal")) File(file.path + suffix).delete()
    }
}
