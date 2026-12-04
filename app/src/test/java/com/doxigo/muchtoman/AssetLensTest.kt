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
 * خانه's «به دلار» card read in coins or grams of gold. DollarLensTest holds the dollar's own
 * figures, unchanged; pwa/test/lens.test.ts holds the browser to the same.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class AssetLensTest {

    private val context = ApplicationProvider.getApplicationContext<Context>()

    @Test
    fun `the total in coins and grams, truncated and never a bare zero`() {
        // 1.2499 billion at 100 million a coin is 12.499 coins: «۱۲٫۴», never rounded up to «۱۲٫۵».
        val coin = assetLens(emptyMap(), emptyMap(), 100, 1_249_900_000.0, 100_000_000.0)!!
        assertEquals(12.499, coin.amount, 1e-9)
        assertEquals("۱۲٫۴", lensAmountFa(coin.amount))
        // 5 billion at 7 million a gram is 714.28… grams.
        assertEquals("۷۱۴٫۲", lensAmountFa(assetLens(emptyMap(), emptyMap(), 100, 5e9, 7e6)!!.amount))
        assertEquals("۳", lensAmountFa(3.0))
        // Under one, two places; under a hundredth, words rather than «۰».
        assertEquals("۰٫۰۴", lensAmountFa(0.0499))
        assertEquals("کمتر از ۰٫۰۱", lensAmountFa(0.004))
    }

    @Test
    fun `the 30-day comparison runs on the asset's own recorded rate`() {
        // Day 70: 100 Toman at 10 a coin = 10 coins. Today: 108 Toman at 12 a coin = 9 coins.
        val lens = assetLens(mapOf(65L to 90.0, 70L to 100.0), mapOf(70L to 10.0), 100, 108.0, 12.0)!!
        assertEquals(9.0, lens.amount, 1e-9)
        val change = lens.change!!
        assertEquals(70L, change.sinceDay) // changeOver's day, as the dollar card's is
        assertEquals(8.0, change.wealth, 1e-9)
        assertEquals(20.0, change.dollar, 1e-9)
        assertEquals(-10.0, change.real, 1e-9)
        assertEquals(
            "به سکه: ۹ سکه امامی، ۱۰٪ کمتر از ۳۰ روز پیش. دارایی‌ات ۸ درصد بیشتر، نرخ سکه ۲۰ درصد بیشتر. " +
                "برای گزارش دارایی باز کن",
            assetLensSpokenFa(LensUnit.COIN, lens),
        )
    }

    @Test
    fun `without the base day's rate there is a count, no comparison, and a line saying why`() {
        // A neighbour's rate is never borrowed.
        val lens = assetLens(mapOf(70L to 100.0), mapOf(69L to 10.0, 71L to 10.0), 100, 108.0, 12.0)!!
        assertEquals(9.0, lens.amount, 1e-9)
        assertNull(lens.change)
        assertNull(assetLens(mapOf(70L to 100.0), emptyMap(), 100, 108.0, 12.0)!!.change)
        assertEquals("نرخ ۳۰ روز پیش طلای ۱۸ رو نداریم؛ برای همین مقایسه‌ای نیست.", lensNoHistoryFa(LensUnit.GOLD))
        assertEquals(
            "به طلا: ۹ گرم طلای ۱۸. نرخ ۳۰ روز پیش طلای ۱۸ رو نداریم؛ برای همین مقایسه‌ای نیست. برای گزارش دارایی باز کن",
            assetLensSpokenFa(LensUnit.GOLD, lens),
        )
    }

    @Test
    fun `no rate today is words, never a zero`() {
        val history = mapOf(70L to 100.0)
        val series = mapOf(70L to 10.0)
        assertNull(assetLens(history, series, 100, 108.0, null))
        assertNull(assetLens(history, series, 100, 108.0, 0.0))
        assertNull(assetLens(history, series, 100, 108.0, Double.NaN))
        assertEquals("نرخ امروز سکه امامی رو نداریم؛ به سکه حساب نشد.", lensNoRateFa(LensUnit.COIN))
        assertEquals(
            "به سکه: نرخ امروز سکه امامی رو نداریم؛ به سکه حساب نشد. برای گزارش دارایی باز کن",
            assetLensSpokenFa(LensUnit.COIN, null),
        )
    }

    @Test
    fun `the choice persists, and is dollars until she picks`() {
        assertEquals(LensUnit.USD, Store(context).lensUnit)
        Store(context).lensUnit = LensUnit.GOLD
        assertEquals(LensUnit.GOLD, Store(context).lensUnit)
        assertEquals(LensUnit.USD, lensUnitOf("silver"))
        assertEquals(listOf("دلار", "سکه امامی", "گرم طلای ۱۸"), LensUnit.entries.map { it.fa })
        assertEquals(listOf("usd", "coin_emami", "gold18"), LensUnit.entries.map { it.id })
    }

    @Test
    fun `the dollar card says what it always said`() {
        assertEquals("به دلار", LensUnit.USD.title)
        assertEquals("نرخ دلار", LensUnit.USD.rateFa)
        assertEquals("۱۰٪" to "کمتر از ۳۰ روز پیش", lensChangeFa(-10.0))
        assertEquals("۴٫۲٪" to "بیشتر از ۳۰ روز پیش", lensChangeFa(4.2))
        assertEquals("بدون تغییر" to "در ۳۰ روز گذشته", lensChangeFa(0.04))
        assertEquals("۸ درصد بیشتر", lensWords(8.0))
        assertEquals("۲٫۵ درصد کمتر", lensWords(-2.5))
        assertEquals("بدون تغییر", lensWords(0.0))
    }

    @Test
    fun `the coin and the gram are recorded every day, held or not`() {
        val now = 100 * DAY_MS + 5_000L
        val prices = mapOf("usd" to 75_000.0, "coin_emami" to 100_000_000.0, "gold18" to 7_000_000.0)
        val held = listOf(Holding("usd", 100.0, id = "u"))
        val day = snapshotDay(
            emptyMap(), emptyMap(), held, prices, now, now, assetRates = emptyMap(), live = prices,
            ids = recordedRateIds(held, emptyList()),
        )!!
        assertEquals(
            mapOf("coin_emami" to mapOf(100L to 100_000_000.0), "gold18" to mapOf(100L to 7_000_000.0)),
            day.assets,
        )
    }
}
