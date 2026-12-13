package com.doxigo.muchtoman

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.*
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class PersistenceTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val now = 1_780_000_000_000L

    private inline fun <T : androidx.room.RoomDatabase, R> T.use(block: (T) -> R): R =
        try { block(this) } finally { close() }

    @Test
    fun `disabled defaults survive reseeding and remain available for history and restoration`() = runBlocking {
        DurableDb.builder(context, "category-disable.db").build().use { db ->
            seedBuiltins(db, now)
            val sport = db.categories().get("cat_sport")!!
            db.categories().putAll(listOf(sport.copy(archived = true)))
            seedBuiltins(db, now + 1)
            assertFalse(db.categories().all().any { it.id == sport.id })
            assertEquals(sport.nameFa, db.categories().withArchived().single { it.id == sport.id }.nameFa)
            db.categories().putAll(listOf(sport.copy(archived = false)))
            seedBuiltins(db, now + 2)
            assertTrue(db.categories().all().any { it.id == sport.id })
            assertTrue(db.categories().get("cat_send")!!.archived)
        }
    }

    @Test
    fun `a renamed or re-marked default keeps her name and mark through reseeding`() = runBlocking {
        DurableDb.builder(context, "category-edit.db").build().use { db ->
            seedBuiltins(db, now)
            val groceries = db.categories().get("cat_groceries")!!
            db.categories().putAll(listOf(groceries.copy(nameFa = "بقالی", glyph = CategoryGlyph.BASKET.name)))
            val dining = db.categories().get("cat_dining")!!
            db.categories().putAll(listOf(dining.copy(nameFa = "an older build's name")))
            seedBuiltins(db, now + 1)

            val kept = db.categories().get("cat_groceries")!!
            assertEquals("بقالی", kept.nameFa)
            assertEquals(groceries.sort, kept.sort)
            // A name no build knows still draws her mark rather than three dots.
            assertEquals(CategoryGlyph.BASKET, customGlyphs(db.categories().withArchived())["بقالی"])
            // Untouched, a default still takes whatever the build ships.
            assertEquals("رستوران و کافه", db.categories().get("cat_dining")!!.nameFa)
        }
    }

    private fun schemaDatabase(version: Int, name: String, body: String = "saved message"): File {
        val schema = requireNotNull(javaClass.classLoader!!.getResourceAsStream("com.doxigo.muchtoman.DurableDb/$version.json"))
            .bufferedReader().use { Json.parseToJsonElement(it.readText()).jsonObject["database"]!!.jsonObject }
        val file = context.getDatabasePath(name)
        file.parentFile!!.mkdirs()
        SQLiteDatabase.openOrCreateDatabase(file, null).use { sql ->
            for (entity in schema["entities"]!!.jsonArray) {
                val table = entity.jsonObject
                val tableName = table["tableName"]!!.jsonPrimitive.content
                fun execute(template: String) = sql.execSQL(template.replace("\${TABLE_NAME}", tableName))
                execute(table["createSql"]!!.jsonPrimitive.content)
                for (index in table["indices"]?.jsonArray.orEmpty()) {
                    execute(index.jsonObject["createSql"]!!.jsonPrimitive.content)
                }
            }
            for (query in schema["setupQueries"]!!.jsonArray) sql.execSQL(query.jsonPrimitive.content)
            sql.version = version
            sql.execSQL(
                "INSERT INTO sms_source VALUES (?, ?, ?, ?, ?, ?, ?)",
                arrayOf<Any>("preserved", "09999920000", "9999920000", body, now, now, 1),
            )
            if (version >= 2) sql.execSQL(
                "INSERT INTO balance_anchor VALUES ('anchor', 'SAMAN', ?, 987654321, 'user', ?, ?, 0)",
                arrayOf(now, now, now),
            )
            if (version >= 6) sql.execSQL(
                "INSERT INTO family_txn (id,owner_member_id,source_kind,at,day,amount_rial,bank,merchant,updated_at,deleted) " +
                    "VALUES ('family-row','member','manual',1,1,-123456,'MANUAL','saved merchant',1,0)",
            )
            if (version >= 5) sql.execSQL(
                "INSERT INTO goal (id,name_fa,target_rial,kind,category_id,period,starts_on,ends_on," +
                    "created_at,updated_at,deleted" +
                    (if (version >= 10) ",shared,owner_member_id,edited_by_member_id" else "") +
                    ") VALUES ('goal','saved goal',123456789,'save',NULL,'month',1,NULL,1,1,0" +
                    (if (version >= 10) ",0,'',''" else "") + ")",
            )
        }
        return file
    }

    @Test
    fun `every historical schema opens through real Room migrations without losing user data`() = runBlocking {
        for (version in 1 until DURABLE_DB_VERSION) {
            val file = schemaDatabase(version, "migration-$version.db")
            DurableDb.builder(context, file.path).build().use { db ->
                assertEquals("version $version", "saved message", db.smsSource().bodyOf("preserved"))
                assertEquals(DURABLE_DB_VERSION, db.openHelper.writableDatabase.version)
                if (version >= 2) assertEquals(987654321L, db.anchors().newest("SAMAN")!!.balanceRial)
                if (version >= 6) {
                    val shared = db.familyTxns().get("family-row")!!
                    assertEquals(-123456L, shared.amountRial)
                    assertFalse(shared.transfer)
                }
                if (version >= 5) {
                    val goal = db.goals().active().single()
                    assertEquals(123456789L, goal.targetRial)
                    assertFalse(goal.shared)
                    assertEquals("", goal.ownerMemberId)
                    // Schema 12's unit: every older row is in Toman, its figure what it always was.
                    assertEquals("", goal.unitId)
                    assertEquals(0.0, goal.unitAmount, 0.0)
                    assertEquals(123456789L, installmentPaymentRial(goal, emptyMap()))
                    // Schema 13's rate: every older row has none, and its schedule is what it was.
                    assertNull(goal.rateBp)
                }
            }
        }
    }

    @Test
    fun `a plan saved before units opens through 11 to 12 as a plan in Toman`() = runBlocking {
        val file = schemaDatabase(11, "migration-11-plan.db")
        SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READWRITE).use { sql ->
            sql.execSQL(
                "INSERT INTO goal (id,name_fa,target_rial,kind,category_id,period,starts_on,ends_on,created_at,updated_at," +
                    "deleted,shared,owner_member_id,edited_by_member_id) " +
                    "VALUES ('phone','گوشی',45000000,'installment',NULL,'jmonth',100,111,1,1,0,0,'','')",
            )
        }
        DurableDb.builder(context, file.path).build().use { db ->
            assertEquals(DURABLE_DB_VERSION, db.openHelper.writableDatabase.version)
            val plan = db.goals().byId("phone")!!
            assertEquals(45_000_000L, plan.targetRial)
            assertEquals("", plan.unitId)
            assertEquals(0.0, plan.unitAmount, 0.0)
            assertFalse(plan.inUnit)
            assertEquals(45_000_000L, installmentPaymentRial(plan, emptyMap()))
            // And a plan in dollars written after it reads back as one.
            db.goals().put(plan.copy(id = "gpt", unitId = "usd", unitAmount = 20.0))
            val gpt = db.goals().byId("gpt")!!
            assertEquals("usd", gpt.unitId)
            assertEquals(18_400_000L, installmentPaymentRial(gpt, mapOf("usd" to 92_000.0)))
        }
    }

    @Test
    fun `a plan saved before rates opens through 12 to 13 with no rate, and a rate written after reads back`() = runBlocking {
        val file = schemaDatabase(12, "migration-12-plan.db")
        SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READWRITE).use { sql ->
            sql.execSQL(
                "INSERT INTO goal (id,name_fa,target_rial,kind,category_id,period,starts_on,ends_on,created_at,updated_at," +
                    "deleted,shared,owner_member_id,edited_by_member_id,unit_id,unit_amount) " +
                    "VALUES ('loan','وام',10000000,'installment',NULL,'jmonth',100,111,1,1,0,0,'','','',0)",
            )
        }
        DurableDb.builder(context, file.path).build().use { db ->
            assertEquals(DURABLE_DB_VERSION, db.openHelper.writableDatabase.version)
            val plan = db.goals().byId("loan")!!
            assertEquals(10_000_000L, plan.targetRial)
            assertNull(plan.rateBp)
            assertNull(installmentLoan(plan, 12, 0))
            db.goals().put(plan.copy(rateBp = 2350))
            assertEquals(2350, db.goals().byId("loan")!!.rateBp)
            db.goals().put(plan.copy(rateBp = 0))
            assertEquals(0, db.goals().byId("loan")!!.rateBp)
        }
    }

    @Test
    fun `empty initial scan preserves a boundary for later arrivals without importing history`() = runBlocking {
        DurableDb.builder(context, "ingest.db").build().use { db ->
            // Bodies that name money, because ingest keeps nothing else.
            val inbox = mutableListOf(RawSms("09999920000", "old: واریز 1,000,000 ریال", now - 1))
            suspend fun scan(at: Long) = ingestBankSms(db, emptyMap(), at) { since ->
                inbox.filter { it.at >= since }.sortedBy { it.at }
            }
            assertEquals(0, scan(now))
            inbox += RawSms("09999920000", "new: واریز 2,000,000 ریال", now + 10)
            assertEquals(1, scan(now + 20))
            assertEquals(listOf("new: واریز 2,000,000 ریال"), db.smsSource().allOldestFirst().map { it.body })
            assertEquals(0, scan(now + 30))
            inbox += RawSms("09999920000", "same timestamp: واریز 3,000,000 ریال", now + 10)
            assertEquals(1, scan(now + 40))
            assertEquals(2, db.smsSource().count())
        }
    }

    @Test
    fun `a one-time code from a bank's own number is never stored, while its transactions are`() = runBlocking {
        DurableDb.builder(context, "ingest-otp.db").build().use { db ->
            // Saman sends both from the one number: the code she types to approve a purchase, and
            // the debit that arrives once she has. The sender cannot tell them apart; the body can.
            val code = RawSms("0999 992 0000", "بانک سامان\nرمز پویا: 48213967\nخرید مبلغ 1,250,000 ریال", now + 1)
            val debit = RawSms("0999 992 0000", "بانک سامان\nخرید مبلغ 1,250,000 ریال\nمانده 8,000,000 ریال", now + 2)
            assertEquals(1, ingestBankSms(db, emptyMap(), now) { listOf(code, debit) })
            assertEquals(listOf(debit.body), db.smsSource().allOldestFirst().map { it.body })
        }
    }

    @Test
    fun `the codes an older build stored are swept, and nothing the ledger reads goes with them`() = runBlocking {
        DurableDb.builder(context, "sweep-otp.db").build().use { db ->
            fun stored(body: String, at: Long) = SmsSource(
                srcHash = srcHash("0999 992 0000", body, at), sender = "0999 992 0000",
                addrKey = srcAddrKeyV1("0999 992 0000"), body = body, at = at, ingestedAt = at,
            )
            val code = stored("رمز پویا: 48213967\nخرید مبلغ 1,250,000 ریال", now)
            val debit = stored("خرید مبلغ 1,250,000 ریال\nمانده 8,000,000 ریال", now + 1)
            // The «رمز» inside «کارمزد» is not a code, and a fee is money she paid.
            val fee = stored("کارمزد مبلغ 5,000 ریال", now + 2)
            val worded = stored("کد تایید خرید: 482139\nمبلغ 450,000 ریال", now + 3)
            val login = stored("شناسه ورود موقت شما: 4821", now + 4)
            val authorised = stored("خرید مبلغ 1,250,000 ریال\nکد تایید 482139\nمانده 8,000,000 ریال", now + 5)
            db.smsSource().insertAll(listOf(code, debit, fee, worded, login, authorised))
            // Deleting them is free because the parser never read them: nothing was derived.
            for (gone in listOf(code, worded, login)) assertTrue(parseToRows(gone, emptyMap(), now).isEmpty())
            val before = parseToRows(authorised, emptyMap(), now)
            // What it answers is how old the oldest row it changed was, so a backup made since is
            // known to hold one — and once swept under this reading, there is nothing to answer.
            assertEquals(now, sweepSources(db))
            val left = db.smsSource().allOldestFirst()
            assertEquals(
                listOf(debit.body, fee.body, "خرید مبلغ 1,250,000 ریال\nکد تایید ••••••\nمانده 8,000,000 ریال"),
                left.map { it.body },
            )
            // Blanked in place: the same message, deriving the same transaction.
            assertEquals(before, parseToRows(left.last(), emptyMap(), now))
            assertNull(sweepSources(db))
        }
    }

    @Test
    fun `what ingest keeps of a code beside a balance is still the message a re-read finds`() = runBlocking {
        DurableDb.builder(context, "ingest-blank.db").build().use { db ->
            val inbox = listOf(RawSms(
                "0999 992 0000", "خرید مبلغ 1,250,000 ریال\nکد تایید 482139\nمانده 8,000,000 ریال", now + 1,
            ))
            assertEquals(1, ingestBankSms(db, emptyMap(), now) { inbox })
            val row = db.smsSource().allOldestFirst().single()
            assertEquals("خرید مبلغ 1,250,000 ریال\nکد تایید ••••••\nمانده 8,000,000 ریال", row.body)
            // Keyed by the message as it arrived, so reading the same inbox row again — a rewind,
            // a second scan — lands on this row instead of storing it a second time.
            assertEquals(srcHash(inbox[0].from, inbox[0].body, inbox[0].at), row.srcHash)
            assertEquals(0, ingestBankSms(db, emptyMap(), now + 2) { inbox })
        }
    }

    @Test
    fun `a blu notification is stored once as a blu message and reads as the sms it stands for`() = runBlocking {
        DurableDb.builder(context, "ingest-notification.db").build().use { db ->
            // Off the Pixel: Blu's title, and its text as the app posts it.
            val text = "برداشت پول\nسیدسهیل عزیز، 1,000,000 ریال از حساب شما پرید.\n" +
                "موجودی: 325,804,109 ریال\n۱۵:۲۴\n۱۴۰۵.۰۷.۰۵"
            val note = bankNotification(BLU_APP, "بلو", text, now + 1)!!
            assertEquals(1, ingestNotifications(db, listOf(note), emptyMap(), now))
            // Heard again on a reconnect, from the shade: the primary key drops it.
            assertEquals(0, ingestNotifications(db, listOf(note), emptyMap(), now + 2))
            // The gate is the one the inbox has: an app that is not a bank's stores nothing.
            val stranger = RawSms("com.example.chat", "۱,۰۰۰,۰۰۰ ریال از حساب شما پرید.", now + 3)
            assertEquals(0, ingestNotifications(db, listOf(stranger), emptyMap(), now))

            val txn = parseToRows(db.smsSource().fromSince(BLU_APP, now).single(), emptyMap(), now).single()
            assertEquals("BLU", txn.bank)
            assertEquals(-1_000_000L, txn.signedRial)
            assertEquals(325_804_109L, txn.balanceRial)
            assertNull(bankNotification(BLU_APP, "بلو", " ", now))
        }
    }

    @Test
    fun `a backup file never holds a one-time code, even one no launch has swept yet`() = runBlocking {
        DurableDb.builder(context, "backup-otp.db").build().use { db ->
            // A file, once saved, is out of this app's reach for good: it keeps no grant to where
            // she put it and never knows her passphrase. So the copy is made clean or not at all.
            val body = "رمز پویا: 48213967\nخرید مبلغ 1,250,000 ریال"
            db.smsSource().insertAll(listOf(SmsSource(
                srcHash = srcHash("0999 992 0000", body, now), sender = "0999 992 0000",
                addrKey = srcAddrKeyV1("0999 992 0000"), body = body, at = now, ingestedAt = now,
            )))
            val copy = context.getDatabasePath("backup-otp-copy.db")
                .apply { writeBytes(backupDurableDbBytes(context, db)) }
            DurableDb.builder(context, copy.path).build().use { restored ->
                assertEquals(0, restored.smsSource().count())
            }
        }
    }

    @Test
    fun `legacy preference upgrade keeps anchored balances for durable migration`() = runBlocking {
        val prefs = context.getSharedPreferences("muchtoman", 0)
        prefs.edit().putInt("smsSchema", 11).putString(
            "bankAccounts",
            """[{"bank":"SAMAN","balance":123456.7,"updatedAt":100,"anchored":true}]""",
        ).commit()
        val store = Store(context)
        assertTrue(store.smsFoldNeedsRefresh)
        val exported = exportablePrefs(context)
        store.smsFoldNeedsRefresh = false
        applyRestoredPrefs(context, exported)
        assertTrue(Store(context).smsFoldNeedsRefresh)
        assertEquals(123456.7, store.bankAccounts.single().balance, 0.0)
        DurableDb.builder(context, "anchor-upgrade.db").build().use { db ->
            migrateAnchorsFromPrefs(store.bankAccounts, db, now)
            assertEquals(1234567L, db.anchors().newest("SAMAN")!!.balanceRial)
            migrateAnchorsFromPrefs(store.bankAccounts, db, now + 1)
            assertEquals(1, db.anchors().count())
        }
    }

    @Test
    fun `retired preferences in a 1_5_4 backup stay local while active settings restore`() {
        val prefs = context.getSharedPreferences("muchtoman", 0)
        prefs.edit().putString("refundLinks", "local").commit()
        applyRestoredPrefs(context, mapOf(
            "analysisSettings" to BackupPref("s", "old"),
            "refundLinks" to BackupPref("s", "old"),
            "fullAmounts" to BackupPref("b", "true"),
        ))
        assertTrue(prefs.getBoolean("fullAmounts", false))
        assertFalse(prefs.contains("analysisSettings"))
        assertEquals("local", prefs.getString("refundLinks", null))
        assertFalse("refundLinks" in exportablePrefs(context))
    }

    @Test
    fun `per-asset rates are empty on an older phone and ride the backup`() {
        val prefs = context.getSharedPreferences("muchtoman", 0)
        prefs.edit().putString("rateHistory", """{"100":90000.0}""").commit()
        // A phone from before the key: nothing recorded yet, and nothing else disturbed.
        assertEquals(emptyMap<String, Map<Long, Double>>(), Store(context).assetRates)
        assertEquals(mapOf(100L to 90_000.0), Store(context).rateHistory)

        val kept = mapOf("gold18" to mapOf(100L to 9e6, 101L to 9.1e6), "btc" to mapOf(101L to 8e9))
        Store(context).assetRates = kept
        val exported = exportablePrefs(context)
        Store(context).assetRates = emptyMap()
        applyRestoredPrefs(context, exported)
        assertEquals(kept, Store(context).assetRates)
        // A backup made before the key restores as nothing recorded, not as this phone's leftovers.
        applyRestoredPrefs(context, exported - "assetRates")
        assertEquals(emptyMap<String, Map<Long, Double>>(), Store(context).assetRates)
    }

    @Test
    fun `a balance she types is kept beside the messages, where a rescan cannot reach it`() = runBlocking {
        DurableDb.builder(context, "typed-anchor.db").build().use { db ->
            migrateAnchorsFromPrefs(emptyList(), db, now)
            anchorTyped(db, "SAMAN", 4_200_000.0, now + 1)
            val anchor = db.anchors().newest("SAMAN")!!
            assertEquals(42_000_000L, anchor.balanceRial)
            assertEquals("user", anchor.source)
            assertEquals(now + 1, anchor.at)
        }
    }

    @Test
    fun `a bank read only through a number she added keeps its balance across a restart`() {
        // سینا ships no number, so only her confirmed one reads it; the collapse used to drop
        // every row of a bank without a built-in number on the next write.
        val store = Store(context)
        store.extraBankNumbers = mapOf(Bank.SINA.name to listOf("+98 21 1234"))
        store.bankAccounts = listOf(
            BankAccount(Bank.SINA.name, balance = 7_000_000.0, updatedAt = 1, anchored = true),
            BankAccount(Bank.SHAHR.name, balance = 9.0, updatedAt = 1, anchored = true),
        )
        assertEquals(listOf(Bank.SINA.name), Store(context).bankAccounts.map { it.bank })
        assertEquals(7_000_000.0, Store(context).bankAccounts.single().balance, 0.0)
    }

    @Test
    fun `complete ledger and goal include the spending before four thousand newest rows`() = runBlocking {
        DurableDb.builder(context, "large-ledger.db").build().use { durable ->
            androidx.room.Room.databaseBuilder(context, DerivedDb::class.java, "large-derived.db")
                .build().use { derived ->
                    val rows = (0..4000).map { index ->
                        manualToRow(ManualTxn(
                            id = "row-$index", at = now + index, day = tehranDay(now),
                            amountRial = if (index == 0) -10_000 else 1,
                            createdAt = now, updatedAt = now,
                        ))
                    }
                    derived.txn().insertAll(rows)
                    durable.goals().put(Goal(
                        id = "saving", nameFa = "saving", targetRial = 1_000_000,
                        kind = GoalKind.SAVE, period = GoalPeriod.ONCE,
                        startsOn = tehranDay(now) - 1, createdAt = now, updatedAt = now,
                    ))
                    val view = ledgerView(derived, durable)
                    assertEquals(4001, view.entries.size)
                    assertTrue(view.entries.any { it.txn.ref == "m:row-0" })
                    assertEquals(-6000L, view.entries.sumOf { it.txn.signedRial ?: 0 })
                    assertEquals(0L, view.goals.single().currentRial)
                    assertEquals(100, ledgerEntries(derived, durable, limit = 100).entries.size)
                }
        }
    }

    @Test
    fun `a local commit survives interruption before the next derive even after a duplicate scan`() = runBlocking {
        DurableDb.builder(context, "local-pending.db").build().use { durable ->
            androidx.room.Room.databaseBuilder(context, DerivedDb::class.java, "local-derived.db").build().use { derived ->
                derive(durable, derived, emptyMap(), now)
                putManualTxn(durable, "recent", now, -123L, null, "", "", now, null, null)
                assertTrue(needsDerive(derived, durable))
                derive(durable, derived, emptyMap(), now)
                assertFalse(needsDerive(derived, durable))
                val note = RawSms("100031", "بانک رفاه واریز مبلغ 900,000 ریال مانده 1,000,000 ریال", now + 1)
                suspend fun scan() = ingestBankSms(durable, emptyMap(), now + 1) { listOf(note) }
                assertEquals(1, scan())
                assertEquals(0, scan())
                assertTrue(needsDerive(derived, durable))
                derive(durable, derived, emptyMap(), now + 1)
                assertFalse(needsDerive(derived, durable))
                assertEquals(setOf(-123L, 900_000L), derived.txn().newest(10).map { it.signedRial }.toSet())
                assertEquals(0, scan())
                assertFalse(needsDerive(derived, durable))
            }
        }
    }

    @Test
    fun `overlapping derives cannot replace a newer source snapshot with an older one`() = runBlocking {
        val paused = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val first = java.util.concurrent.atomic.AtomicBoolean(true)
        val queryThreads = java.util.concurrent.Executors.newFixedThreadPool(4)
        val writerThread = java.util.concurrent.Executors.newSingleThreadExecutor()
        val durable = DurableDb.builder(context, "concurrent-durable.db")
            .setQueryExecutor(queryThreads)
            .setTransactionExecutor(writerThread)
            .setQueryCallback(object : androidx.room.RoomDatabase.QueryCallback {
                override fun onQuery(sqlQuery: String, bindArgs: List<Any?>) {
                    if (sqlQuery == "SELECT * FROM link_decision WHERE deleted = 0" && first.compareAndSet(true, false)) {
                        paused.countDown()
                        check(release.await(10, java.util.concurrent.TimeUnit.SECONDS))
                    }
                }
            }, java.util.concurrent.Executor { it.run() })
            .build()
        val derived = androidx.room.Room.databaseBuilder(context, DerivedDb::class.java, "concurrent-derived.db").build()
        try {
            val source = SmsSource(
                srcHash = "first", sender = "100031", addrKey = "100031",
                body = "بانک رفاه واریز مبلغ 900,000 ریال مانده 1,000,000 ریال",
                at = now, ingestedAt = now,
            )
            durable.smsSource().insertAll(listOf(source))
            val older = async(Dispatchers.IO) { derive(durable, derived, emptyMap(), now) }
            assertTrue(withContext(Dispatchers.IO) { paused.await(10, java.util.concurrent.TimeUnit.SECONDS) })
            durable.smsSource().insertAll(listOf(source.copy(srcHash = "second", at = now + 1)))
            val entered = CompletableDeferred<Unit>()
            val newer = async(Dispatchers.IO) {
                entered.complete(Unit)
                derive(durable, derived, emptyMap(), now + 2)
            }
            entered.await()
            try {
                assertNull("a newer rebuild must not pass the paused older snapshot", withTimeoutOrNull(1000) { newer.await() })
            } finally {
                release.countDown()
            }
            older.await()
            newer.await()
            assertEquals(setOf("first", "second"), derived.txn().newest(10).map { it.srcHash }.toSet())
        } finally {
            release.countDown()
            durable.close()
            derived.close()
            queryThreads.shutdownNow()
            writerThread.shutdownNow()
        }
    }

    @Test
    fun `backup copy contains live WAL data and removes every device credential`() = runBlocking {
        DurableDb.builder(context, "backup-source.db").build().use { db ->
            for (key in BACKUP_STRIPPED_META) db.meta().put(DurableMeta(key, "test-only"))
            db.meta().put(DurableMeta("ordinary", "keep"))
            db.anchors().put(BalanceAnchor("a", "SAMAN", now, 7654321, "user", now, now))
            val bytes = backupDurableDbBytes(context, db)
            val copy = context.getDatabasePath("backup-copy.db").apply { writeBytes(bytes) }
            DurableDb.builder(context, copy.path).build().use { restored ->
                assertEquals(7654321L, restored.anchors().newest("SAMAN")!!.balanceRial)
                assertEquals("keep", restored.meta().get("ordinary"))
                for (key in BACKUP_STRIPPED_META) assertNull(key, restored.meta().get(key))
            }
            assertEquals("test-only", db.meta().get(BACKUP_STRIPPED_META.first()))
        }
    }

    @Test
    fun `an encrypted transfer includes local rows but no family metadata and verifies in isolation`() = runBlocking {
        DurableDb.builder(context, "portable.db").build().use { db ->
            val store = Store(context)
            store.holdings = listOf(Holding("usd", 25.0))
            store.bankAccounts = listOf(
                BankAccount("SAMAN", balance = 12.3, anchored = true, updatedAt = now),
                BankAccount("MELLAT", balance = 90.0, anchored = true, manual = true, updatedAt = now),
            )
            anchorTyped(db, "MELLAT", 100.0, now)
            db.decisions().put(TxnDecision("uuid", "m:purchase", "note", "note", now, now))
            db.linkDecisions().put(linkDecision("m:purchase", "m:other", "transfer", "rejected", now))
            db.meta().put(DurableMeta(META_SYNC_PAIRING, "private"))
            db.manual().put(ManualTxn("purchase", now, 4L, -1234, createdAt = now, updatedAt = now))
            db.manual().put(ManualTxn("manual-bank", now + 60_000, 4L, -100, "MELLAT", createdAt = now, updatedAt = now))
            val payload = makeBackupPayload(context, db, portable = true)
            val file = sealBackup(payload, "secret-1", now, 1, iterations = 1000)
            if (!BuildConfig.LITE && System.getenv("MT_TRANSFER_TEST") == "1") {
                val fixture = File("build/interop/transfer.mtbak")
                fixture.parentFile!!.mkdirs()
                fixture.writeBytes(file)
            }
            val opened = openBackup(file, "secret-1").payload
            val portable = requireNotNull(opened.portable)
            val tables = portable.getValue("tables").jsonObject
            assertFalse(portable.toString().contains("private"))
            val anchors = tables.getValue("anchors").jsonArray.map { it.jsonObject }
            assertEquals("123", anchors.single { it["accountId"]!!.jsonPrimitive.content == "SAMAN" }["balanceRial"].toString())
            assertEquals(2, anchors.count { it["deleted"].toString() == "false" })
            assertEquals("note:m:purchase", tables.getValue("decisions").jsonArray.single().jsonObject["id"]!!.jsonPrimitive.content)
            assertEquals("transfer:m:other:m:purchase", tables.getValue("links").jsonArray.single().jsonObject["id"]!!.jsonPrimitive.content)
            val txn = tables.getValue("manual").jsonArray.first { it.jsonObject["id"]!!.jsonPrimitive.content == "purchase" }.jsonObject
            assertEquals("-1234", txn["amountRial"].toString())
            assertEquals("false", txn["deleted"].toString())
            assertTrue(verifyBackupDatabase(context, opened).contains("۲ تراکنش دستی"))
            assertEquals("private", db.meta().get(META_SYNC_PAIRING))
            assertTrue(runCatching { verifyBackupDatabase(context, opened.copy(durableDbB64 = "YQ==")) }.isFailure)
            assertEquals(2, db.manual().all().size)
        }
    }

    @Test
    fun `a cheque rides the backup as a goal row, open or passed, and comes back the same`() = runBlocking {
        DurableDb.builder(context, "cheque-source.db").build().use { db ->
            val open = newCheque("c1", "اجاره", 500_000_000, jalaliDay(1405, 9, 15), "MELLAT", now)!!
            val passed = newCheque("c2", "", 70_000_000, jalaliDay(1405, 7, 1), "SAMAN", now)!!.copy(endsOn = jalaliDay(1405, 7, 1))
            db.goals().put(open)
            db.goals().put(passed)
            val copy = context.getDatabasePath("cheque-copy.db").apply { writeBytes(backupDurableDbBytes(context, db)) }
            DurableDb.builder(context, copy.path).build().use { restored ->
                assertEquals(setOf(open, passed), restored.goals().active().toSet())
                assertEquals(listOf(open), openCheques(restored.goals().active()))
            }
        }
    }

    @Test
    fun `newer schema and invalid database leave current data and preferences untouched`() {
        val original = schemaDatabase(DURABLE_DB_VERSION, "durable.db", "original")
        val originalBytes = original.readBytes()
        context.getSharedPreferences("muchtoman", 0).edit().putString("name", "original").commit()
        val newer = schemaDatabase(DURABLE_DB_VERSION, "newer.db")
        SQLiteDatabase.openDatabase(newer.path, null, SQLiteDatabase.OPEN_READWRITE).use {
            it.version = DURABLE_DB_VERSION + 1
        }
        val fault = assertThrows(BackupException::class.java) {
            stageRestore(context, newer.readBytes(), "{}")
        }
        assertEquals(BackupFault.NEWER_FORMAT, fault.fault)
        assertThrows(Exception::class.java) { stageRestore(context, byteArrayOf(1, 2, 3), "{}") }
        val wrongShape = context.getDatabasePath("wrong-shape.db")
        SQLiteDatabase.openOrCreateDatabase(wrongShape, null).use {
            it.execSQL("CREATE TABLE unrelated (id INTEGER)")
            it.version = DURABLE_DB_VERSION
        }
        assertThrows(IllegalStateException::class.java) { stageRestore(context, wrongShape.readBytes(), "{}") }
        assertArrayEquals(originalBytes, original.readBytes())
        assertEquals("original", context.getSharedPreferences("muchtoman", 0).getString("name", null))
        assertFalse(File(original.parentFile, "durable.db.restore-ready").exists())
    }

    @Test
    fun `a restore cannot silently turn off an existing app or widget lock`() {
        val store = Store(context)
        store.lockEnabled = true
        store.widgetLock = true
        applyRestoredPrefs(context, mapOf("lockEnabled" to BackupPref("b", "false")))
        assertTrue(store.lockEnabled)
        assertTrue(store.widgetLock)
    }

    @Test
    fun `restore migrates its staged copy and installs both halves only after validation`() = runBlocking {
        schemaDatabase(DURABLE_DB_VERSION, "durable.db", "original")
        val backup = schemaDatabase(9, "older.db", "restored")
        val prefs = context.getSharedPreferences("muchtoman", 0)
        prefs.edit().putString("name", "original").commit()
        stageRestore(context, backup.readBytes(), encodeBackupPrefs(mapOf("name" to BackupPref("s", "restored"))))
        assertEquals("original", prefs.getString("name", null))
        assertTrue(finishStagedRestore(context))
        DurableDb.builder(context, "durable.db").build().use { db ->
            assertEquals("restored", db.smsSource().bodyOf("preserved"))
            assertEquals(987654321L, db.anchors().newest("SAMAN")!!.balanceRial)
        }
        assertEquals("restored", prefs.getString("name", null))
        assertFalse(finishStagedRestore(context))
    }

    @Test
    fun `failed completion preserves edits made after rollback until a new explicit restore`() = runBlocking {
        val original = schemaDatabase(DURABLE_DB_VERSION, "durable.db", "original")
        val backup = schemaDatabase(9, "older.db", "restored")
        val prefs = context.getSharedPreferences("muchtoman", 0)
        prefs.edit().putString("name", "original").commit()
        stageRestore(context, backup.readBytes(), encodeBackupPrefs(mapOf("name" to BackupPref("s", "restored"))))
        val blockedCache = File(original.parentFile, "derived.db").apply { mkdir() }
        File(blockedCache, "block-deletion").writeText("test")
        assertThrows(IllegalStateException::class.java) { finishStagedRestore(context) }
        assertEquals("original", prefs.getString("name", null))
        DurableDb.builder(context, "durable.db").build().use { db ->
            assertEquals("original", db.smsSource().bodyOf("preserved"))
        }
        blockedCache.deleteRecursively()
        prefs.edit().putString("name", "edited after rollback").commit()
        assertFalse(finishStagedRestore(context))
        assertEquals("edited after rollback", prefs.getString("name", null))
        stageRestore(context, backup.readBytes(), encodeBackupPrefs(mapOf("name" to BackupPref("s", "restored"))))
        assertTrue(finishStagedRestore(context))
        assertEquals("restored", prefs.getString("name", null))
    }

    @Test
    fun `a staged file damaged after staging is caught after the install and rolled back`() = runBlocking {
        val original = schemaDatabase(DURABLE_DB_VERSION, "durable.db", "original")
        val backup = schemaDatabase(9, "older.db", "restored")
        val prefs = context.getSharedPreferences("muchtoman", 0)
        prefs.edit().putString("name", "original").commit()
        stageRestore(context, backup.readBytes(), encodeBackupPrefs(mapOf("name" to BackupPref("s", "restored"))))
        File(original.parentFile, "durable.db.restore").writeBytes(byteArrayOf(1, 2, 3))
        assertThrows(Exception::class.java) { finishStagedRestore(context) }
        assertEquals("original", prefs.getString("name", null))
        DurableDb.builder(context, "durable.db").build().use { db ->
            assertEquals("original", db.smsSource().bodyOf("preserved"))
        }
    }

    @Test
    fun `startup recovers an interrupted swap from its original files before retrying`() = runBlocking {
        val original = schemaDatabase(DURABLE_DB_VERSION, "durable.db", "original")
        val backup = schemaDatabase(9, "older.db", "restored")
        val dir = original.parentFile!!
        val prefs = context.getSharedPreferences("muchtoman", 0)
        prefs.edit().putString("name", "original").commit()
        stageRestore(context, backup.readBytes(), encodeBackupPrefs(mapOf("name" to BackupPref("s", "restored"))))
        original.copyTo(File(dir, "durable.db.restore-original"))
        File(dir, "durable.db.restore-original-prefs").writeText(encodeBackupPrefs(exportablePrefs(context)))
        File(dir, "durable.db.restore-original-ready").writeBytes(byteArrayOf())
        original.writeBytes(byteArrayOf(1, 2, 3))
        prefs.edit().putString("name", "partially changed").commit()
        assertTrue(finishStagedRestore(context))
        DurableDb.builder(context, "durable.db").build().use { db ->
            assertEquals("restored", db.smsSource().bodyOf("preserved"))
        }
        assertEquals("restored", prefs.getString("name", null))
    }
}
