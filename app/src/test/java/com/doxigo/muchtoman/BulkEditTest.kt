package com.doxigo.muchtoman

import android.content.Context
import androidx.room.Room
import androidx.room.withTransaction
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * دفتر's selection acting on its picks: each act is the single-row write ([deleteRow],
 * [restoreRow], [fileRow] — what [AppVm.deleteTxn] and [AppVm.categorise] make) applied once per
 * row in one transaction, so the database ends where that many taps on that many pages leave it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class BulkEditTest {
    private val saman = "0999 992 0000"
    private val blu = "0999 998 7641"
    private val now = 1_780_000_000_000L

    private class Ledger(val durable: DurableDb, val derived: DerivedDb) {
        suspend fun rows() = ledgerView(derived, durable).entries.filterNot { it.duplicate }
        suspend fun row(ref: String) = rows().first { it.txn.ref == ref }

        /** What she decided, without the stamps and ids — which say when, not what. */
        fun said(): List<String> = listOf(
            "SELECT ref, kind, value, deleted, member_id FROM txn_decision ORDER BY ref, kind",
            "SELECT id, deleted, category_id FROM manual_txn ORDER BY id",
            "SELECT a_ref, b_ref, kind, verdict, deleted FROM link_decision ORDER BY a_ref, b_ref, kind",
        ).flatMap { sql ->
            durable.openHelper.readableDatabase.query(sql).use { c ->
                buildList { while (c.moveToNext()) add((0 until c.columnCount).joinToString("|") { c.getString(it) ?: "∅" }) }
            }
        }

        /** What the ledger shows for it. */
        suspend fun shown(): List<String> =
            rows().map { "${it.txn.ref}|${it.categoryId}|${it.transfer}|${it.split.map { p -> p.categoryId to p.rial }}" }.sorted()
    }

    private fun source(sender: String, body: String, at: Long) = SmsSource(
        srcHash = srcHash(sender, body, at), sender = sender, addrKey = srcAddrKeyV1(sender),
        body = body, at = at, ingestedAt = at,
    )

    private val purchase = source(saman, "بانک سامان\nبرداشت مبلغ 1,000,000 ریال\nشماره پیگیری 771205", now - 3_600_000)
    private val sent = source(saman, "بانک سامان\nانتقال مبلغ 50,000,000 ریال", now - 600_000)
    private val received = source(blu, "واریز مبلغ 50,000,000 ریال", now - 540_000)
    private val typed = manualRef("typed")
    private val lent = manualRef("lent")
    private val parts = manualRef("parts")

    /** A message, a transfer in two legs, a typed row, a typed row a loan counts, and a split one — the same every time. */
    private suspend fun seeded(context: Context): Ledger {
        val ledger = Ledger(
            Room.inMemoryDatabaseBuilder(context, DurableDb::class.java).build(),
            Room.inMemoryDatabaseBuilder(context, DerivedDb::class.java).build(),
        )
        val durable = ledger.durable
        seedBuiltins(durable, now)
        durable.smsSource().insertAll(listOf(purchase, sent, received))
        listOf("typed" to -3_000_000L, "lent" to -9_000_000L, "parts" to -6_000_000L).forEachIndexed { i, (id, rial) ->
            val at = now - 7_200_000L - i * 60_000L
            durable.manual().put(ManualTxn(id, at, tehranDay(at), rial, categoryId = "cat_groceries", merchant = id, createdAt = at, updatedAt = at))
        }
        derive(durable, ledger.derived, emptyMap(), now)
        durable.decisions().put(TxnDecision("loan", lent, DecisionKind.LOAN, LoanLink("reza", 9_000_000L).encode(), now, now))
        assertTrue(splitRow(durable, ledger.row(parts), listOf("cat_groceries" to 4_000_000L, "cat_health" to 2_000_000L), ""))
        derive(durable, ledger.derived, emptyMap(), now)
        assertEquals(2, ledger.row(parts).split.size)
        assertTrue(ledger.row(refOf(sent.srcHash)).transfer)
        return ledger
    }

    private fun both(test: suspend (bulk: Ledger, single: Ledger) -> Unit) = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val bulk = seeded(context)
        val single = seeded(context)
        try {
            test(bulk, single)
        } finally {
            listOf(bulk, single).forEach { it.durable.close(); it.derived.close() }
        }
    }

    @Test
    fun `a bulk delete is that many single deletes, and leaves what is not hers`() = both { bulk, single ->
        val refs = listOf(refOf(purchase.srcHash), typed, lent)
        suspend fun picked(l: Ledger) = refs.map { l.row(it) } +
            // Another member's row: selectable, never deletable from here.
            l.row(typed).let { it.copy(txn = it.txn.copy(ref = "f:abc")) }

        val chosen = picked(bulk)
        val gone = bulk.durable.withTransaction { chosen.filter { deleteRow(bulk.durable, it, "", now) } }
        derive(bulk.durable, bulk.derived, emptyMap(), now)
        assertEquals(refs, gone.map { it.txn.ref })
        assertEquals(setOf(parts, refOf(sent.srcHash), refOf(received.srcHash)), bulk.rows().map { it.txn.ref }.toSet())

        for (entry in picked(single)) {
            deleteRow(single.durable, entry, "", now)
            derive(single.durable, single.derived, emptyMap(), now)
        }
        assertEquals(single.said(), bulk.said())
        assertEquals(single.shown(), bulk.shown())
    }

    @Test
    fun `the undo brings every row back as it was, its link with it`() = both { bulk, untouched ->
        val refs = listOf(refOf(purchase.srcHash), typed, lent)
        val before = bulk.shown()
        val chosen = refs.map { bulk.row(it) }
        bulk.durable.withTransaction { chosen.forEach { deleteRow(bulk.durable, it, "", now) } }
        derive(bulk.durable, bulk.derived, emptyMap(), now)
        assertFalse(bulk.shown() == before)
        // The link is an answer of its own and stays through the delete: what it counted is simply not there.
        assertTrue(lent in ledgerView(bulk.derived, bulk.durable).loanLinks)

        bulk.durable.withTransaction { refs.forEach { restoreRow(bulk.durable, it, now + 1) } }
        derive(bulk.durable, bulk.derived, emptyMap(), now)
        assertEquals(before, bulk.shown())
        assertEquals(untouched.shown(), bulk.shown())
        assertTrue(lent in ledgerView(bulk.derived, bulk.durable).loanLinks)
        // Brought back with a newer stamp, so the other phones learn it is back.
        assertTrue(bulk.durable.manual().all().first { it.id == "typed" }.updatedAt > untouched.durable.manual().all().first { it.id == "typed" }.updatedAt)
    }

    @Test
    fun `one category over the picks is that many single filings, with no rule taught`() = both { bulk, single ->
        val refs = listOf(refOf(purchase.srcHash), typed, parts, refOf(sent.srcHash))
        val rules = bulk.durable.rules().active().size

        val chosen = refs.map { bulk.row(it) }
        bulk.durable.withTransaction { chosen.forEach { fileRow(bulk.durable, bulk.derived, it, "cat_dining", "", now) } }
        derive(bulk.durable, bulk.derived, emptyMap(), now)
        assertEquals(List(4) { "cat_dining" }, refs.map { bulk.row(it).categoryId })
        // The split row is whole again, and nothing was learnt for the rows like these.
        assertTrue(bulk.row(parts).split.isEmpty())
        assertEquals(rules, bulk.durable.rules().active().size)
        // Filed as a spend, the leg is no transfer any more — and neither is the half it was paired with.
        assertFalse(bulk.row(refOf(sent.srcHash)).transfer)
        assertFalse(bulk.row(refOf(received.srcHash)).transfer)
        // The row it did not pick is where it was.
        assertEquals(single.row(lent).categoryId, bulk.row(lent).categoryId)

        for (ref in refs) {
            fileRow(single.durable, single.derived, single.row(ref), "cat_dining", "", now)
            derive(single.durable, single.derived, emptyMap(), now)
        }
        assertEquals(single.said(), bulk.said())
        assertEquals(single.shown(), bulk.shown())
    }
}
