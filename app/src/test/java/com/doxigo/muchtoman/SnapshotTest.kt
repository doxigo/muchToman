package com.doxigo.muchtoman

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SnapshotTest {

    private val day = DAY_MS
    private val now = 100 * DAY_MS + 5_000L

    private fun anchored(bank: String, balance: Double) =
        BankAccount(bank = bank, balance = balance, anchored = true)

    @Test
    fun `nothing on the list records nothing`() {
        assertNull(snapshotHistory(emptyMap(), emptyList(), mapOf("usd" to 100.0), now, now))
    }

    @Test
    fun `stale rates record nothing`() {
        val list = listOf(Holding("usd", 10.0))
        val dayOld = now - 25 * 60 * 60_000L
        assertNull(snapshotHistory(emptyMap(), list, mapOf("usd" to 100.0), dayOld, now))
    }

    @Test
    fun `a missing rate records nothing rather than a partial total`() {
        val list = listOf(Holding("usd", 10.0), Holding("btc", 1.0))
        assertNull(snapshotHistory(emptyMap(), list, mapOf("usd" to 100.0), now, now))
    }

    @Test
    fun `the same day is overwritten, not appended`() {
        val list = listOf(Holding("usd", 10.0))
        val first = snapshotHistory(emptyMap(), list, mapOf("usd" to 100.0), now, now)!!
        val second = snapshotHistory(first, list, mapOf("usd" to 120.0), now, now)!!

        assertEquals(1, second.size)
        assertEquals(1_200.0, second.getValue(now / day), 0.0)
    }

    @Test
    fun `the dollar rate is recorded on the total's gate, never beside a refused day`() {
        val list = listOf(Holding("usd", 10.0))
        val rates = mapOf("usd" to 100.0)

        // A good day writes both, on the same key.
        val good = snapshotDay(emptyMap(), emptyMap(), list, rates, now, now, assetRates = emptyMap(), live = rates)!!
        assertEquals(1_000.0, good.history.getValue(now / day), 0.0)
        assertEquals(100.0, good.rates.getValue(now / day), 0.0)

        // A day the total refuses must not leave a rate behind — a month frozen against a price
        // the chart had already decided not to trust is the whole failure this guards.
        val stale = now - 25 * 60 * 60_000L
        assertNull(snapshotDay(emptyMap(), emptyMap(), list, rates, stale, now, assetRates = emptyMap(), live = rates))

        // A good total with no dollar rate on the wire keeps the rates it had rather than
        // writing a zero, which the report would read as «free» instead of «not known».
        val kept = mapOf(90L to 90_000.0)
        val noUsd = snapshotDay(emptyMap(), kept, listOf(Holding(TOMAN_ID, 5.0)), mapOf(TOMAN_ID to 1.0), now, now, assetRates = emptyMap(), live = emptyMap())!!
        assertEquals(kept, noUsd.rates)
    }

    @Test
    fun `fetched rates fill only the days the phone never wrote down`() {
        val recorded = mapOf(100L to 200_000.0)
        val fetched = mapOf(99L to 190_000.0, 100L to 202_000.0, 101L to 0.0, 102L to 205_000.0)
        // Its own day keeps the rate the app showed; a zero and a day still to come are no rates.
        assertEquals(mapOf(99L to 190_000.0, 100L to 200_000.0), backfillRates(recorded, fetched, today = 101L))
        // Pruned from the old end, as every recorded day is.
        val year = (0L until HISTORY_KEEP_DAYS + 5L).associateWith { 1.0 }
        assertEquals(HISTORY_KEEP_DAYS, backfillRates(emptyMap(), year, today = 1_000L).size)
        assertEquals(5L, backfillRates(emptyMap(), year, today = 1_000L).keys.min())
    }

    @Test
    fun `the bank row lands right after cash`() {
        val holdings = listOf(Holding("usd", 1.0), Holding(TOMAN_ID, 5.0), Holding("btc", 1.0))
        val list = listHoldings(holdings, true, listOf(anchored("SAMAN", 300.0)), emptySet())

        assertEquals(listOf("usd", TOMAN_ID, BANK_ID, "btc"), list.map { it.typeId })
        assertEquals(300.0, list.first { it.typeId == BANK_ID }.amount, 0.0)
    }

    @Test
    fun `without cash the bank row comes first`() {
        val list = listHoldings(listOf(Holding("usd", 1.0)), true, listOf(anchored("SAMAN", 300.0)), emptySet())
        assertEquals(listOf(BANK_ID, "usd"), list.map { it.typeId })
    }

    @Test
    fun `setting an asset aside rebases the chart instead of stepping it down`() {
        val rates = mapOf("usd" to 100.0, "gold" to 100.0)
        val list = listOf(Holding("usd", 10.0), Holding("gold", 70.0, id = "g"))
        val before = computeTotals(list, rates) // 8_000
        val history = mapOf(90L to 7_600.0, 95L to 7_800.0)

        val aside = list.map { if (it.key == "g") it.copy(excluded = true) else it }
        val after = computeTotals(aside, rates) // 1_000
        val next = rebaseHistory(history, before, after)

        // What the report quotes: the same +5.3% month it quoted before she set anything aside.
        fun percent(h: Map<Long, Double>, now: Double) =
            changeOver(h, 100L, 10, now)!!.percent!!
        assertEquals(percent(history, before.toman), percent(next, after.toman), 1e-9)
        // And no step: today lands above the last point, not 87% below it.
        assertEquals(975.0, next.getValue(95L), 1e-9)
    }

    @Test
    fun `changing her mind puts the history back`() {
        val rates = mapOf("usd" to 100.0)
        val list = listOf(Holding("usd", 10.0), Holding("gold", 70.0, id = "g"))
        val priced = rates + ("gold" to 100.0)
        val counted = computeTotals(list, priced)
        val aside = computeTotals(list.map { if (it.key == "g") it.copy(excluded = true) else it }, priced)
        val history = mapOf(90L to 7_600.0)

        val there = rebaseHistory(history, counted, aside)
        val back = rebaseHistory(there, aside, counted)

        assertEquals(7_600.0, back.getValue(90L), 1e-9)
    }

    @Test
    fun `a partial or empty basis leaves the history alone`() {
        val history = mapOf(90L to 7_600.0)
        val partial = Totals(1_000.0, listOf("btc"))
        val whole = Totals(8_000.0, emptyList())

        assertEquals(history, rebaseHistory(history, whole, partial))
        assertEquals(history, rebaseHistory(history, partial, whole))
        // Everything set aside: nothing to scale onto, and a zero could never be scaled back.
        assertEquals(history, rebaseHistory(history, whole, Totals(0.0, emptyList())))
    }

    @Test
    fun `an unpriced bystander does not veto the rebase`() {
        // She sets one asset aside while another happens to have no rate today. The step is
        // still exactly the asset she set aside — refusing to rebase for the bystander is what
        // used to put the very step on the chart this function exists to prevent.
        val history = mapOf(90L to 8_000.0)
        val before = Totals(8_000.0, listOf("btc"))
        val after = Totals(1_000.0, listOf("btc"))
        assertEquals(1_000.0, rebaseHistory(history, before, after).getValue(90L), 1e-9)
    }

    @Test
    fun `switching messages off removes the bank row`() {
        val holdings = listOf(Holding("usd", 1.0))
        val list = listHoldings(holdings, false, listOf(anchored("SAMAN", 300.0)), emptySet())
        assertEquals(holdings, list)
    }

    @Test
    fun `with only blu's notifications read, only blu's balance counts`() {
        // No SMS permission at all: Saman's figure is frozen at its last message, Blu's is live.
        val accounts = listOf(anchored("SAMAN", 300.0), anchored("BLU", 50.0))
        val list = listHoldings(listOf(Holding("usd", 1.0)), false, accounts, emptySet(), notified = true)
        assertEquals(50.0, list.first { it.typeId == BANK_ID }.amount, 0.0)
        // Neither read: no bank row, as before.
        assertEquals(1, listHoldings(listOf(Holding("usd", 1.0)), false, accounts, emptySet()).size)
    }

    @Test
    fun `a bank she keeps by hand counts with nothing read, until a message takes it over`() {
        // سینا ships no number, so only her hand keeps it on file: the store's own filter must not
        // drop it as one of the unnameable rows.
        val sina = BankAccount("SINA", balance = 200.0, updatedAt = 5, anchored = true, manual = true)
        val accounts = collapseAccounts(listOf(anchored("SAMAN", 300.0), sina))
        assertEquals(listOf("SAMAN", "SINA"), accounts.map { it.bank })
        assertEquals(200.0, listHoldings(emptyList(), false, accounts, emptySet()).single().amount, 0.0)
        assertEquals(250.0, listHoldings(emptyList(), false, accounts + anchored("BLU", 50.0), emptySet(), notified = true).single().amount, 0.0)
        // Once a message folds in, the messages keep the figure, and it freezes with them.
        val mine = listOf(BankAccount("SAMAN", balance = 300.0, updatedAt = 5, anchored = true, manual = true))
        val read = applyBankSms(mine, BankSms(Bank.SAMAN, "6219", "", delta = null, balance = 400.0, at = 10L, inferred = false))
        assertTrue(read.single().anchored && !read.single().manual)
        assertEquals(emptyList<Holding>(), listHoldings(emptyList(), false, read, emptySet()))
    }

    @Test
    fun `the dollar line prices each day at its own rate and skips days without one`() {
        // Rates began on day 92; day 94 has a total but no rate; day 96 has a rate but no total.
        val history = mapOf(90L to 900.0, 92L to 1_000.0, 94L to 1_100.0, 95L to 1_500.0)
        val rates = mapOf(92L to 10.0, 95L to 20.0, 96L to 30.0, 91L to 0.0)
        val usd = usdHistory(history, rates)

        // Never priced at a neighbour's rate or today's: day 94 is simply not on the line.
        assertEquals(listOf(92L to 100.0, 95L to 75.0), usd)
        // Measured from the first day with both — day 92, not the window's first Toman day 90 —
        // and the Toman total rose half while the dollars fell a quarter.
        val change = changeAcross(usd)!!
        assertEquals(92L, change.sinceDay)
        assertEquals(-25.0, change.delta, 1e-9)
        assertEquals(-25.0, change.percent!!, 1e-9)
        // One day with both is no line.
        assertNull(changeAcross(usdHistory(history, mapOf(95L to 20.0))))
        assertNull(changeAcross(usdHistory(history, emptyMap())))
    }

    // ─── per-asset rates ───

    @Test
    fun `each asset she holds gets today's market rate, the dollar and Toman keep out`() {
        val today = now / day
        val list = listOf(Holding("gold18", 2.0), Holding("btc", 0.1), Holding("usd", 5.0), Holding(TOMAN_ID, 9.0))
        val effective = mapOf("gold18" to 9_000_000.0, "btc" to 8e9, "usd" to 100_000.0, TOMAN_ID to 1.0)
        // Her override on gold is not the market's rate: the chart records the live one.
        val live = mapOf("gold18" to 8_900_000.0, "btc" to 8e9, "usd" to 100_000.0)
        val good = snapshotDay(emptyMap(), emptyMap(), list, effective, now, now, assetRates = emptyMap(), live = live)!!
        assertEquals(mapOf("gold18" to mapOf(today to 8_900_000.0), "btc" to mapOf(today to 8e9)), good.assets)
        // The dollar keeps its own series, as before.
        assertEquals(100_000.0, good.rates.getValue(today), 0.0)
        // A day the total refuses records no asset rate either.
        val stale = now - 25 * 60 * 60_000L
        assertNull(snapshotDay(emptyMap(), emptyMap(), list, effective, stale, now, assetRates = good.assets, live = live))
        // A set of ids, not the holdings: something she does not hold is recorded when asked for.
        val wished = snapshotDay(emptyMap(), emptyMap(), list, effective, now, now, assetRates = emptyMap(),
            live = live + ("eur" to 110_000.0), ids = setOf("eur"))!!
        assertEquals(setOf("eur"), wished.assets.keys)
    }

    @Test
    fun `a day with no live rate records nothing for that asset, never a zero`() {
        val kept = mapOf("btc" to mapOf(99L to 7e9))
        val next = recordRates(kept, setOf("btc", "eth", "sol", "doge"), mapOf("eth" to 0.0, "sol" to Double.NaN, "doge" to -1.0), 100L)
        assertEquals(kept, next)
        // The same day is overwritten, not appended.
        val twice = recordRates(recordRates(emptyMap(), setOf("btc"), mapOf("btc" to 1.0), 100L), setOf("btc"), mapOf("btc" to 2.0), 100L)
        assertEquals(mapOf("btc" to mapOf(100L to 2.0)), twice)
    }

    @Test
    fun `old points thin to one a week and leave at the horizon, held or not`() {
        val today = 2_000L
        val daily = (today - 500..today).associateWith { it.toDouble() }
        val next = recordRates(mapOf("btc" to daily, "sold" to daily.filterKeys { it < today - 300 }), setOf("btc"), mapOf("btc" to 1.0), today)
        val btc = next.getValue("btc")
        // Every recent day stays, so the 30 days are whole.
        assertTrue((today - DAILY_RATE_DAYS + 1..today).all { it in btc })
        // Beyond them one a week — the last day of each epoch week — and nothing past the horizon.
        val old = btc.keys.filter { it <= today - DAILY_RATE_DAYS }
        assertEquals(old.size, old.map { it / 7 }.toSet().size)
        assertTrue(old.all { it > today - HISTORY_KEEP_DAYS && (it % 7 == 6L || it == today - DAILY_RATE_DAYS) })
        // The PWA keeps the same days (data.test.ts pins the same count).
        assertEquals(53, old.size)
        // Something she sold stops being recorded and ages out; an emptied series is dropped.
        assertTrue(next.getValue("sold").keys.all { it > today - HISTORY_KEEP_DAYS })
        assertFalse("sold" in recordRates(next, emptySet(), emptyMap(), today + 200))
    }

    @Test
    fun `thirty assets for the whole horizon stay small in prefs`() {
        // One point a day for 400 days: the stress case the ponytail comment in recordRates sizes.
        var series = emptyMap<String, Map<Long, Double>>()
        val ids = (1..30).map { "coin$it" }.toSet()
        for (d in 20_000L until 20_000L + HISTORY_KEEP_DAYS) {
            series = recordRates(series, ids, ids.associateWith { 17_856_318.0 + d * 1_234.5678 }, d)
        }
        val json = kotlinx.serialization.json.Json.encodeToString(series)
        // As the prefs XML holds it: every quote escaped to &quot;.
        val xml = json.length + json.count { it == '"' } * 5
        assertTrue("prefs blob is $xml bytes", xml < 100_000)
    }

    @Test
    fun `an asset's chart reads its own days, the dollar's its existing series`() {
        val assetRates = mapOf("btc" to mapOf(90L to 7e9, 91L to 0.0))
        assertEquals(mapOf(90L to 7e9, 100L to 8e9), rateSeries("btc", assetRates, emptyMap(), 8e9, 100L))
        assertEquals(mapOf(90L to 90_000.0), rateSeries("usd", assetRates, mapOf(90L to 90_000.0), null, 100L))
        assertEquals(emptyMap<Long, Double>(), rateSeries("eur", assetRates, emptyMap(), null, 100L))
    }

    @Test
    fun `the change is said in words and a truncated percent`() {
        val today = 1_000L
        val month = (today - 40..today).associateWith { 100.0 } + (today to 112.9)
        val full = rateWindow(month, today, 30, partial = true)!!
        assertTrue(full.full)
        assertEquals(today - 30, full.points.first().first)
        assertEquals("۳۰ روز: ۱۲٪ بالا رفته", rateMoveFa(full, "۳۰ روز"))
        assertEquals("۳۰ روز: ۱۲٪ پایین اومده", rateMoveFa(rateWindow(month + (today to 87.1), today, 30)!!, "۳۰ روز"))
        assertEquals("۳۰ روز: کمتر از ۱٪ بالا رفته", rateMoveFa(rateWindow(month + (today to 100.5), today, 30)!!, "۳۰ روز"))
        assertEquals("۳۰ روز: ثابت مونده", rateMoveFa(rateWindow(month + (today to 100.0), today, 30)!!, "۳۰ روز"))
        // Ten days held: the 30 days settle for them and say how many they are; no year yet.
        val short = mapOf(today - 10 to 100.0, today to 150.0)
        val partial = rateWindow(short, today, 30, partial = true)!!
        assertFalse(partial.full)
        assertEquals("۱۰ روز: ۵۰٪ بالا رفته", rateMoveFa(partial, "۳۰ روز"))
        assertNull(rateWindow(short, today, 365))
        // One point is nothing to draw.
        assertNull(rateWindow(mapOf(today to 1.0), today, 30, partial = true))
        // A year appears once the series reaches a year back.
        assertEquals("یک سال: ۱۰۰٪ بالا رفته", rateMoveFa(rateWindow(mapOf(today - 366 to 50.0, today to 100.0), today, 365)!!, "یک سال"))
        assertEquals(
            "نمودار نرخ طلا، ۳۰ روز: ۱۲٪ بالا رفته؛ از ۱۰۰ به ۱۱۲ تومان.",
            rateSpokenFa("طلا", full, rateMoveFa(full, "۳۰ روز")),
        )
    }
}
