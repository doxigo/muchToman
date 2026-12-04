package com.doxigo.muchtoman

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * «می‌خوام بخرم»: priced every day, counted nowhere, and moved into her holdings by «خریدمش».
 * pwa/test/wishlist.test.ts holds the browser to the same.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class WishlistTest {

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val now = 100 * DAY_MS + 5_000L
    private val coins = Wanted("coin_bahar", 10.0, id = "w1")
    private val car = Wanted("car", 2_000_000_000.0, label = "پژو ۲۰۷", id = "w2")
    private val held = listOf(Holding("usd", 100.0, id = "u"))
    private val prices = mapOf("usd" to 75_000.0, "coin_bahar" to 90_000_000.0, TOMAN_ID to 1.0, "car" to 1.0)

    @Test
    fun `the total, the history and the family share never see it, but its rate is recorded`() {
        val store = Store(context)
        store.holdings = held
        store.wanted = listOf(coins, car)
        // What everything that counts her money reads is the holdings key, untouched by the list.
        assertEquals(held, store.holdings)
        assertEquals(computeTotals(held, prices), computeTotals(store.holdings, prices))
        assertEquals(
            assetShareItems(held, prices, emptyList(), emptyList(), false, emptyList(), emptySet(), emptySet()),
            assetShareItems(store.holdings, prices, emptyList(), emptyList(), false, emptyList(), emptySet(), emptySet()),
        )

        val plain = snapshotDay(emptyMap(), emptyMap(), held, prices, now, now, assetRates = emptyMap(), live = prices)!!
        val wishing = snapshotDay(
            emptyMap(), emptyMap(), held, prices, now, now, assetRates = emptyMap(), live = prices,
            ids = recordedRateIds(held, store.wanted),
        )!!
        assertEquals(plain.history, wishing.history)
        assertEquals(7_500_000.0, wishing.history.getValue(now / DAY_MS), 0.0)
        assertEquals(plain.rates, wishing.rates)
        // The coins' rate is charted; a car has no market rate to keep.
        assertEquals(mapOf("coin_bahar" to mapOf(now / DAY_MS to 90_000_000.0)), wishing.assets)
    }

    @Test
    fun `its own sum leaves out what has no rate and names it, never a zero`() {
        val t = wantedTotals(listOf(coins, Wanted("btc", 1.0, id = "b")), prices)
        assertEquals(900_000_000.0, t.toman, 0.0)
        assertEquals(listOf("btc"), t.missing)
        assertEquals("نرخ بیت‌کوین پیدا نشد و توی جمع این فهرست نیومده.", wantedMissingFa("بیت‌کوین"))
    }

    @Test
    fun `bought, it becomes a holding of its own with what it cost, and leaves the list`() {
        val (holdings, wanted) = moveWanted(held, listOf(coins, car), coins, 9_500_000_000L, 99L, false, "h1")
        assertEquals(listOf(car), wanted)
        val h = holdings.last()
        assertEquals(Holding("coin_bahar", 10.0, id = "h1", paidRial = 9_500_000_000L, boughtOn = 99L, paidFor = 10.0), h)
        assertEquals(held, holdings.dropLast(1))
        // Bought for 950 million, worth 900 today.
        assertEquals(-50_000_000.0, h.paidGain(90_000_000.0, emptyMap(), null)!!.toman, 1e-6)

        // A car keeps her name for it; its price is a valuation, so the figure covers no amount.
        val (withCar, rest) = moveWanted(held, listOf(car), car, 20_000_000_000L, 99L, true, "h2")
        assertEquals(Holding("car", 2_000_000_000.0, label = "پژو ۲۰۷", id = "h2", paidRial = 20_000_000_000L, boughtOn = 99L), withCar.last())
        assertEquals(emptyList<Wanted>(), rest)

        // The price left empty: a holding with no purchase figure, which is what she said.
        val (noPrice, _) = moveWanted(emptyList(), listOf(coins), coins, null, 99L, false, "h3")
        assertNull(noPrice.single().paidRial)
        assertNull(noPrice.single().paidFor)
        assertEquals("سکه بهار آزادی رفت توی دارایی‌هات", wantedMovedFa("سکه بهار آزادی"))
    }

    @Test
    fun `an older store has an empty list, and the backup carries it both ways`() {
        val prefs = context.getSharedPreferences("muchtoman", 0)
        prefs.edit().clear().putString("holdings", """[{"typeId":"usd","amount":5.0}]""").commit()
        assertEquals(emptyList<Wanted>(), Store(context).wanted)
        assertEquals(listOf(Holding("usd", 5.0)), Store(context).holdings)

        Store(context).wanted = listOf(coins, car)
        val sealed = sealBackup(BackupPayload(exportablePrefs(context)), "قند و نبات", 1L, 1, iterations = 1_000)
        prefs.edit().clear().commit()
        assertEquals(emptyList<Wanted>(), Store(context).wanted)
        val restored = openBackup(sealed, "قند و نبات").payload.prefs
        applyRestoredPrefs(context, restored)
        assertEquals(listOf(coins, car), Store(context).wanted)
        // A backup from before the list restores as none, not as this phone's leftovers.
        applyRestoredPrefs(context, restored - "wanted")
        assertEquals(emptyList<Wanted>(), Store(context).wanted)
    }
}
