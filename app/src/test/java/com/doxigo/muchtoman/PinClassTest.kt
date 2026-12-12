package com.doxigo.muchtoman

import android.content.Context
import androidx.room.Room
import androidx.room.withTransaction
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A plain category pick written to its one row: the rows a full derive would have written. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class PinClassTest {
    private val saman = "0999 992 0000"
    private val blu = "0999 998 7641"
    private val now = 1_780_000_000_000L

    private fun source(sender: String, body: String, at: Long) = SmsSource(
        srcHash = srcHash(sender, body, at), sender = sender, addrKey = srcAddrKeyV1(sender),
        body = body, at = at, ingestedAt = at,
    )

    @Test
    fun profileLedger() = runBlocking {
        if (System.getenv("LEDGER_BENCH") != "1") return@runBlocking
        val context = ApplicationProvider.getApplicationContext<Context>()
        for (size in listOf(1_000, 10_000, 50_000)) {
            val durable = Room.inMemoryDatabaseBuilder(context, DurableDb::class.java).build()
            val derived = Room.inMemoryDatabaseBuilder(context, DerivedDb::class.java).build()
            try {
                seedBuiltins(durable, now)
                for (chunk in (0 until size).chunked(500)) {
                    durable.smsSource().insertAll(chunk.map { i ->
                        source(saman, "بانک سامان\nبرداشت مبلغ 1,000,000 ریال\nشماره پیگیری ${100000 + i}",
                            now - (size - i) * 3_600_000L)
                    })
                }
                val start = System.nanoTime()
                derive(durable, derived, emptyMap(), now)
                val view = ledgerView(derived, durable)
                val loaded = System.nanoTime()
                assertEquals(size, view.entries.size)
                val index = LedgerSearch(view.entries)
                index.prepare()
                val indexed = System.nanoTime()
                for (query in listOf("س", "سا", "سام", "ساما", "سامان")) {
                    assertEquals(size, index.rows(LedgerLens.ALL, emptyList(), query, "", "").size)
                }
                val searched = System.nanoTime()
                val entry = view.entries.first()
                val revision = durable.withTransaction {
                    fileRow(durable, derived, entry, "cat_groceries", "", now)
                    durable.markLedgerChanged()
                }
                assertTrue(pinClasses(derived, listOf(entry to "cat_groceries"), revision))
                val filed = System.nanoTime()
                println("rows=$size deriveMs=${(loaded - start) / 1000000} indexMs=${(indexed - loaded) / 1000000} " +
                    "meanSearchMs=${(searched - indexed) / 5000000} pinMs=${(filed - searched) / 1000000}")
            } finally {
                durable.close()
                derived.close()
            }
        }
    }

    @Test
    fun `pinning one row matches a full derive`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val durable = Room.inMemoryDatabaseBuilder(context, DurableDb::class.java).build()
        val derived = Room.inMemoryDatabaseBuilder(context, DerivedDb::class.java).build()
        try {
            seedBuiltins(durable, now)
            val purchase = source(saman, "بانک سامان\nبرداشت مبلغ 1,000,000 ریال\nشماره پیگیری 771205", now - 3_600_000)
            val sent = source(saman, "بانک سامان\nانتقال مبلغ 50,000,000 ریال", now - 600_000)
            val received = source(blu, "واریز مبلغ 50,000,000 ریال", now - 540_000)
            durable.smsSource().insertAll(listOf(purchase, sent, received))
            derive(durable, derived, emptyMap(), now)
            val before = derived.classes().all().sortedBy { it.ref }
            val entry = ledgerView(derived, durable).entries.first { it.txn.srcHash == purchase.srcHash }
            val revision = durable.withTransaction {
                fileRow(durable, derived, entry, "cat_groceries", "", now)
                durable.markLedgerChanged()
            }
            assertTrue(needsDerive(derived, durable))
            assertTrue(pinClasses(derived, listOf(entry to "cat_groceries"), revision))
            assertFalse(needsDerive(derived, durable))
            val pinned = derived.classes().all().sortedBy { it.ref }
            assertNotEquals(before, pinned)
            derive(durable, derived, emptyMap(), now)
            assertEquals(derived.classes().all().sortedBy { it.ref }, pinned)

            // A row the derive did not write is not pinned into being: the caller derives instead.
            val gone = entry.copy(txn = entry.txn.copy(ref = "s:gone:0"))
            assertFalse(pinClasses(derived, listOf(gone to "cat_groceries"), revision + 1))
            assertFalse(pinClasses(derived, listOf(entry to "cat_other"), revision + 2))
            assertEquals(pinned, derived.classes().all().sortedBy { it.ref })
        } finally {
            durable.close()
            derived.close()
        }
    }
}
