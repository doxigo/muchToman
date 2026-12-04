package com.doxigo.muchtoman

import android.content.Context
import androidx.room.Room
import androidx.room.withTransaction
import androidx.test.core.app.ApplicationProvider
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.net.InetSocketAddress

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class FamilyBudgetSyncTest {
    private class Household : AutoCloseable {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val key = newScopeKey()
        val rows = linkedMapOf<String, JSONObject>()
        var seq = 0L
        var rejectGoals = false
        val phones = mutableListOf<Phone>()

        init {
            server.createContext("/") { exchange ->
                val body = exchange.requestBody.use { it.readBytes().toString(Charsets.UTF_8) }
                val member = exchange.requestHeaders.getFirst("Authorization").removePrefix("Bearer ")
                var status = 200
                val response = when {
                    exchange.requestURI.path == "/v1/identity" -> JSONObject()
                    exchange.requestMethod == "POST" -> {
                        val records = JSONObject(body).getJSONArray("records")
                        if (rejectGoals && (0 until records.length()).any { records.getJSONObject(it).optString("kind") == "goal" }) {
                            status = 400
                            JSONObject().put("code", "invalid_kind")
                        } else {
                            // The production Worker's stamp clamp: a day past this server's clock, no further.
                            val maxStamp = System.currentTimeMillis() + 24L * 60 * 60 * 1000
                            val clamped = JSONArray()
                            for (i in 0 until records.length()) {
                                val row = records.getJSONObject(i)
                                val previous = rows[row.getString("id")]
                                val at = minOf(row.getLong("updatedAt"), maxStamp)
                                if (at != row.getLong("updatedAt")) {
                                    row.put("updatedAt", at)
                                    clamped.put(JSONObject().put("id", row.getString("id")).put("updatedAt", at))
                                }
                                if (previous != null && (previous.getLong("updatedAt") > at ||
                                    (previous.getLong("updatedAt") == at && previous.getString("authorMemberId") >= member))) continue
                                rows[row.getString("id")] = row.put("authorMemberId", member).put("seq", ++seq)
                            }
                            JSONObject().put("seq", seq).put("clamped", clamped)
                        }
                    }
                    else -> {
                        val since = exchange.requestURI.query.substringAfter("since=").substringBefore('&').toLong()
                        val incoming = rows.values.filter { it.getLong("seq") > since }.sortedBy { it.getLong("seq") }
                        JSONObject().put("seq", seq).put("hasMore", false).put("records", JSONArray(incoming))
                    }
                }.toString().toByteArray()
                exchange.sendResponseHeaders(status, response.size.toLong())
                exchange.responseBody.use { it.write(response) }
            }
            server.start()
        }

        suspend fun phone(letter: Char): Phone {
            val member = letter.toString().repeat(32)
            val durable = Room.inMemoryDatabaseBuilder(context, DurableDb::class.java).build()
            val derived = Room.inMemoryDatabaseBuilder(context, DerivedDb::class.java).build()
            val session = SyncSession("http://127.0.0.1:${server.address.port}", member,
                (letter + 2).toString().repeat(32), member, "family:test", key)
            saveSession(durable, session)
            seedBuiltins(durable)
            durable.familyMembers().put(FamilyMember(member, member.take(1), updatedAt = 1))
            return Phone(durable, derived, session).also { phones += it }
        }

        /** A record sealed as any member holding the key could seal it, stored as pushed by [author]. */
        fun plant(id: String, kind: String, plain: String, author: String, owner: String = author) {
            val (nonce, body) = seal(key, plain, recordAad("family:test", kind, id))
            rows[id] = JSONObject().put("id", id).put("scope", "family:test").put("updatedAt", System.currentTimeMillis())
                .put("device", "f".repeat(32)).put("kind", kind).put("ownerMemberId", owner).put("authorMemberId", author)
                .put("deleted", false).put("nonce", nonce).put("body", body).put("seq", ++seq)
        }

        override fun close() {
            server.stop(0)
            phones.forEach { it.derived.close(); it.durable.close() }
        }
    }

    private class Phone(val durable: DurableDb, val derived: DerivedDb, val session: SyncSession) {
        suspend fun sync(): SyncResult {
            derive(durable, derived, emptyMap())
            val result = syncNow(durable, derived, session)
            derive(durable, derived, emptyMap())
            return result
        }
        fun budget(id: String, cap: Long, category: String? = null) = Goal(
            id, category ?: BUDGET_TOTAL_FA, cap, GoalKind.CAP, category, GoalPeriod.MONTH,
            tehranDay(System.currentTimeMillis()), createdAt = 100, updatedAt = 100,
            shared = true, ownerMemberId = session.member, editedByMemberId = session.member,
        )
    }

    @Test
    fun `unsupported budgets do not block avatars or incoming records and retry after upgrade`() = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val b = home.phone('b')
            b.sync()
            a.durable.familyMembers().put(FamilyMember(a.session.member, "سهیل", avatar = AVATAR_MAN, updatedAt = 200))
            a.durable.goals().put(a.budget("total", 200_000_000))
            home.rejectGoals = true
            val result = a.sync()
            assertEquals(setOf("goal"), result.unsupportedKinds)
            assertNotNull(a.durable.familyMembers().get(b.session.member))
            assertFalse(a.durable.syncPublications().all().any { it.sourceKind == "goal" })
            b.sync()
            assertEquals(AVATAR_MAN, b.durable.familyMembers().get(a.session.member)?.avatar)
            home.rejectGoals = false
            assertTrue(a.sync().unsupportedKinds.isEmpty())
            b.sync()
            assertEquals(200_000_000L, b.durable.goals().byId("total")?.targetRial)
        }
    }

    @Test
    fun `a goal in dollars reaches the other phone, and one that kept it as Toman gets its unit on the re-read`() = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val b = home.phone('b')
            a.durable.goals().put(
                Goal(
                    "trip", "سفر", 400_000_000, GoalKind.SAVE, null, GoalPeriod.ONCE, tehranDay(System.currentTimeMillis()),
                    createdAt = 100, updatedAt = 100, shared = true, ownerMemberId = a.session.member,
                    editedByMemberId = a.session.member, unitId = "usd", unitAmount = 5000.0,
                )
            )
            a.sync(); b.sync()
            val landed = b.durable.goals().byId("trip")!!
            assertEquals("usd", landed.unitId)
            assertEquals(5000.0, landed.unitAmount, 0.0)
            assertEquals(400_000_000L, landed.targetRial)

            // B as a build from before units left it: the same row, stamp and editor, without the
            // unit — and a publication hashed from what that build would have sent.
            val stripped = landed.copy(unitId = "", unitAmount = 0.0)
            b.durable.goals().put(stripped)
            b.durable.syncPublications().putAll(
                listOf(SyncPublication(goalRecordId("trip"), "goal", sha256Hex(goalPayload(stripped)), landed.updatedAt, false))
            )
            b.durable.meta().put(DurableMeta(META_SYNC_READ, "1"))
            b.sync()
            assertEquals(landed, b.durable.goals().byId("trip"))
            // Nothing it held as Toman went back out over A's goal.
            a.sync()
            assertEquals("usd", a.durable.goals().byId("trip")?.unitId)
        }
    }

    @Test
    fun `shared category and total budgets reach both phones and conflicts are resolved everywhere`() = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val b = home.phone('b')
            val category = BUILTIN_CATEGORIES.first { it.kind == CategoryKind.EXPENSE && it.id !in PASS_THROUGH_CATEGORIES }.id
            a.durable.goals().put(a.budget("dining-a", 200_000_000, category))
            a.durable.goals().put(a.budget("total", 500_000_000))
            b.durable.goals().put(b.budget("dining-b", 100_000_000, category))
            val now = System.currentTimeMillis()
            a.durable.manual().put(ManualTxn("meal", now, tehranDay(now), -113_000_000,
                categoryId = category, createdAt = now, updatedAt = now))
            a.sync(); b.sync(); a.sync()
            assertEquals(3, a.durable.goals().active().size)
            assertEquals(3, b.durable.goals().active().size)
            val av = ledgerView(a.derived, a.durable)
            val bv = ledgerView(b.derived, b.durable)
            assertEquals(av.budgets.associate { it.goal.id to it.spentRial }, bv.budgets.associate { it.goal.id to it.spentRial })
            assertTrue(av.budgets.all { it.spentRial == 113_000_000L })
            keepBudget(b.durable, "dining-a", now + 10)
            b.sync(); a.sync()
            assertEquals(setOf("total", "dining-a"), a.durable.goals().active().map { it.id }.toSet())
            assertEquals(a.durable.goals().active(), b.durable.goals().active())
        }
    }

    @Test
    fun `a category set aside in the report drops out of the roof, on the phone that set it aside`()
    = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val b = home.phone('b')
            val category = BUILTIN_CATEGORIES.first { it.kind == CategoryKind.EXPENSE && it.id !in PASS_THROUGH_CATEGORIES }.id
            val now = System.currentTimeMillis()
            a.durable.goals().put(a.budget("total", 200_000_000))
            a.durable.manual().put(ManualTxn("meal", now, tehranDay(now), -113_000_000,
                categoryId = category, createdAt = now, updatedAt = now))
            a.sync(); b.sync()
            suspend fun roof(phone: Phone, excluded: Set<String>) =
                ledgerView(phone.derived, phone.durable, excluded = excluded).budgets.single().spentRial

            // The set she has never touched — قرض و همسر — is the roof the app shipped with.
            assertEquals(113_000_000L, roof(a, PASS_THROUGH_CATEGORIES.keys))
            // Set that category aside in دخل و خرج and the roof stops counting it too: «کل خرج»
            // is a cap over what the report counts, and two answers to one month is the thing
            // this must never state.
            assertEquals(0L, roof(a, PASS_THROUGH_CATEGORIES.keys + category))
            // It is this phone's set and not the household's, so his roof still counts the row —
            // the divergence دخل و خرج already has, since each phone reads its own exclusions
            // over the same shared rows.
            assertEquals(113_000_000L, roof(b, PASS_THROUGH_CATEGORIES.keys))
        }
    }

    @Test
    fun `a goal or profile no honest phone could have sent is dropped on arrival`() = runBlocking {
        Household().use { home ->
            val b = home.phone('b')
            val them = "a".repeat(32)
            val today = tehranDay(System.currentTimeMillis())
            fun goal(id: String, startsOn: Long, endsOn: Long?, editor: String = them) = JSONObject()
                .put("goalId", id).put("nameFa", "خرج ماه").put("targetRial", 1).put("goalKind", GoalKind.CAP)
                .put("period", GoalPeriod.MONTH).put("startsOn", startsOn).put("endsOn", endsOn ?: JSONObject.NULL)
                .put("createdAt", 1).put("ownerMemberId", them).put("editedByMemberId", editor).toString()
            // Past the Jalali table, آینده would throw on every phone that stored it.
            home.plant("goal:far", "goal", goal("far", 2_000_000, null), them)
            home.plant("goal:back", "goal", goal("back", today, today - 1), them)
            // Sealed with its last editor's name and pushed by another holder, as every phone re-sends
            // the goals it holds after a renewal: honest, so it lands.
            home.plant("goal:resent", "goal", goal("resent", today, null, editor = "d".repeat(32)), them)
            home.plant("goal:fine", "goal", goal("fine", today, today + 30), them)
            // Their face served under somebody else's record, the envelope owner blanked.
            home.plant("member:${"c".repeat(32)}", "member",
                JSONObject().put("memberId", them).put("name", "x").put("sharesSms", false).toString(), them, owner = "")
            b.sync()
            assertNull(b.durable.goals().anyById("far"))
            assertNull(b.durable.goals().anyById("back"))
            assertNotNull(b.durable.goals().anyById("resent"))
            assertNotNull(b.durable.goals().anyById("fine"))
            assertNotEquals("x", b.durable.familyMembers().get(them)?.name)
        }
    }

    @Test
    fun `a partner's exclusion edit lands with the pull and moves the roof`() = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val b = home.phone('b')
            val category = BUILTIN_CATEGORIES.first { it.kind == CategoryKind.EXPENSE && it.id !in PASS_THROUGH_CATEGORIES }.id
            val now = System.currentTimeMillis()
            a.durable.goals().put(a.budget("total", 200_000_000))
            a.durable.manual().put(ManualTxn("meal", now, tehranDay(now), -113_000_000,
                categoryId = category, createdAt = now, updatedAt = now))
            a.sync(); b.sync()

            // He sets the category aside in دخل و خرج on his phone — the set is one household
            // record now, written the way [AppVm.setReportExcluded] stamps it.
            writeReportExclusions(b.durable, ReportExclusionsState(
                ids = safeExcludedCategoryIds(PASS_THROUGH_CATEGORIES.keys + category),
                updatedAt = now + 1_000,
                editedByMemberId = b.session.member,
            ))
            b.sync()

            // Her pull lands his edit, and the roof published off that pull must be measured
            // against the landed set — not the one from before it, which is why [publishLedger]
            // lands the record before it reads the view. Here that contract is pinned at the
            // layer underneath: the set the pull wrote is the set that empties the roof.
            a.sync()
            val landed = readReportExclusions(a.durable)!!.ids.toSet()
            assertEquals(PASS_THROUGH_CATEGORIES.keys + category, landed)
            assertEquals(
                0L,
                ledgerView(a.derived, a.durable, excluded = landed).budgets.single().spentRial,
            )
        }
    }

    @Test
    fun `simultaneous choices converge without deleting both budgets`() = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val b = home.phone('b')
            a.durable.goals().put(a.budget("one", 100))
            b.durable.goals().put(b.budget("two", 200))
            a.sync(); b.sync(); a.sync()
            val now = System.currentTimeMillis()
            keepBudget(a.durable, "one", now)
            keepBudget(b.durable, "two", now)
            a.sync(); b.sync(); a.sync(); b.sync()
            assertEquals(listOf("two"), a.durable.goals().active().map { it.id })
            assertEquals(a.durable.goals().active(), b.durable.goals().active())
        }
    }

    @Test
    fun `excluding a bank and disabling SMS sharing retracts its spending on both phones`() = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val b = home.phone('b')
            val now = System.currentTimeMillis()
            a.durable.meta().put(DurableMeta(META_SYNC_SHARE_SMS, "true"))
            a.durable.smsSource().insertAll(listOf(SmsSource(
                srcHash = "bank-spend", sender = "100031", addrKey = "100031",
                body = "بانک رفاه برداشت مبلغ 18,000,000 ریال مانده 10,000,000 ریال",
                at = now, ingestedAt = now,
            )))
            a.durable.goals().put(a.budget("total", 200_000_000))
            suspend fun spent(phone: Phone) = ledgerView(phone.derived, phone.durable).budgets.single().spentRial
            a.sync(); b.sync()
            assertEquals(18_000_000L, spent(a))
            assertEquals(spent(a), spent(b))
            a.durable.meta().put(DurableMeta(META_SYNC_EXCLUDED_BANKS, "REFAH"))
            a.sync(); b.sync()
            assertEquals(0L, spent(a))
            assertEquals(spent(a), spent(b))
            assertEquals(1, ledgerEntries(a.derived, a.durable).entries.size)
            a.durable.meta().put(DurableMeta(META_SYNC_EXCLUDED_BANKS, ""))
            a.sync(); b.sync()
            assertEquals(18_000_000L, spent(b))
            a.durable.meta().put(DurableMeta(META_SYNC_SHARE_SMS, "false"))
            a.sync(); b.sync()
            assertEquals(0L, spent(a))
            assertEquals(spent(a), spent(b))
        }
    }

    @Test
    fun `the profile goes once, again when it changes, and not in between`() = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val id = "member:${a.session.member}"
            a.sync()
            val first = home.rows.getValue(id).getLong("seq")
            assertEquals(0, a.sync().sent)
            assertEquals(first, home.rows.getValue(id).getLong("seq"))
            a.durable.familyMembers().put(FamilyMember(a.session.member, "سهیل", avatar = AVATAR_MAN, updatedAt = System.currentTimeMillis()))
            assertEquals(1, a.sync().sent)
            assertTrue(home.rows.getValue(id).getLong("seq") > first)
            assertEquals(0, a.sync().sent)
        }
    }

    @Test
    fun `a hand-typed row on a bank set aside from the family stays home`() = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val b = home.phone('b')
            val now = System.currentTimeMillis()
            fun typed(id: String, merchant: String, account: String?) = ManualTxn(
                id = id, at = now, day = tehranDay(now), amountRial = -7_000_000, accountId = account,
                merchant = merchant, createdAt = now, updatedAt = now,
            )
            a.durable.manual().put(typed("typed-refah", "بقالی", "REFAH"))
            a.durable.manual().put(typed("typed-cash", "تاکسی", null))
            suspend fun seenByB() = b.durable.familyTxns().all().map { it.merchant }.toSet()
            a.sync(); b.sync()
            assertEquals(setOf("بقالی", "تاکسی"), seenByB())
            a.durable.meta().put(DurableMeta(META_SYNC_EXCLUDED_BANKS, "REFAH"))
            a.sync(); b.sync()
            assertEquals(setOf("تاکسی"), seenByB())
            assertEquals(
                mapOf("بقالی" to false, "تاکسی" to true),
                ledgerEntries(a.derived, a.durable).entries.associate { it.txn.merchant to it.sharedWithFamily },
            )
            a.durable.meta().put(DurableMeta(META_SYNC_EXCLUDED_BANKS, ""))
            a.sync(); b.sync()
            assertEquals(setOf("بقالی", "تاکسی"), seenByB())
        }
    }

    /**
     * A phone whose clock runs days fast: the server clamps what it sends, and the goal and the
     * note take that stamp back. Left ahead, they would be republished at a fresh clamp on every
     * sync — talking over the household's later edits — and would refuse those edits on arrival.
     */
    @Test
    fun `a fast clock's goal and note take the server's clamp, so a later edit from the family wins`() = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val b = home.phone('b')
            val now = System.currentTimeMillis()
            val farAhead = now + 30L * 24 * 60 * 60 * 1000
            val day = 24L * 60 * 60 * 1000
            a.durable.goals().put(a.budget("total", 200_000_000).copy(updatedAt = farAhead))
            a.durable.manual().put(ManualTxn("meal", now, tehranDay(now), -113_000_000, createdAt = now, updatedAt = now))
            val target = familyTxnId(a.session.member, manualRef("meal"))
            a.durable.decisions().put(TxnDecision("note-a", manualRef("meal"), DecisionKind.NOTE, "نهار", farAhead, farAhead,
                memberId = a.session.member, familyRef = target))
            a.sync()
            assertTrue(a.durable.goals().byId("total")!!.updatedAt < farAhead)
            assertTrue(a.durable.decisions().answerFor(manualRef("meal"), DecisionKind.NOTE)!!.updatedAt < farAhead)
            val settled = home.rows.getValue(goalRecordId("total")).getLong("seq")
            a.sync()
            assertEquals(settled, home.rows.getValue(goalRecordId("total")).getLong("seq"))

            // His edits, made a day past the clamp: they have to stand on her phone too.
            b.sync()
            b.durable.goals().put(b.durable.goals().byId("total")!!.copy(targetRial = 300_000_000, updatedAt = now + day + 60_000,
                editedByMemberId = b.session.member))
            b.durable.decisions().put(TxnDecision("note-b", familyLocalRef(target), DecisionKind.NOTE, "شام", now + day + 60_000,
                now + day + 60_000, memberId = b.session.member, familyRef = target))
            b.sync(); a.sync(); b.sync()
            assertEquals(300_000_000L, a.durable.goals().byId("total")!!.targetRial)
            assertEquals(300_000_000L, b.durable.goals().byId("total")!!.targetRial)
            assertEquals("شام", a.durable.decisions().answerFor(manualRef("meal"), DecisionKind.NOTE)!!.value)
        }
    }

    @Test
    fun `a derived db that is not current never tombstones what she shares`() = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val now = System.currentTimeMillis()
            a.durable.manual().put(ManualTxn("meal", now, tehranDay(now), -113_000_000, createdAt = now, updatedAt = now))
            a.sync()
            val id = familyTxnId(a.session.member, manualRef("meal"))
            assertFalse(home.rows.getValue(id).optBoolean("deleted"))

            // A derived-schema bump dropped every table, and the derive that refills them has not run.
            val rebuilt = Room.inMemoryDatabaseBuilder(home.context, DerivedDb::class.java).build()
            try {
                syncNow(a.durable, rebuilt, a.session)
            } finally {
                rebuilt.close()
            }
            assertFalse(home.rows.getValue(id).optBoolean("deleted"))
            // A row she deleted still goes, once the ledger is current again.
            a.durable.manual().put(a.durable.manual().all().single().copy(deleted = true, updatedAt = now + 1))
            a.sync()
            assertTrue(home.rows.getValue(id).optBoolean("deleted"))
        }
    }

    @Test
    fun `her oldest shared row stays shared however many family rows are newer`() = runBlocking {
        Household().use { home ->
            val a = home.phone('a')
            val now = System.currentTimeMillis()
            a.durable.manual().put(ManualTxn("old", now - 1_000_000, tehranDay(now - 1_000_000), -1_000, createdAt = now, updatedAt = now))
            a.sync()
            val id = familyTxnId(a.session.member, manualRef("old"))
            val them = "c".repeat(32)
            a.durable.withTransaction {
                repeat(SOURCE_HARD_CAP) { i ->
                    a.durable.familyTxns().put(FamilyTxn(familyTxnId(them, "m:$i"), them, "manual", now - i, tehranDay(now), -(i + 2L) * 1_000, updatedAt = now))
                }
            }
            // One derive, not [Phone.sync]'s two: fifty thousand rows make each one count.
            derive(a.durable, a.derived, emptyMap())
            syncNow(a.durable, a.derived, a.session)
            assertFalse(home.rows.getValue(id).optBoolean("deleted"))
        }
    }

    @Test
    fun `server rejection is not reported as no internet`() {
        val error = SyncHttpException(400, "{\"code\":\"invalid_kind\"}")
        assertEquals("invalid_kind", error.code)
        assertFalse(syncErrorFa(error).contains("اینترنت"))
        assertTrue(syncErrorFa(java.net.SocketTimeoutException()).contains("اینترنت"))
    }
}
