package com.doxigo.muchtoman

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A car that names its model takes the market's price; one that does not is the figure she typed,
 * exactly as before. pwa/test/cars.test.ts holds the browser to the same.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class CarsTest {

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val now = 20_000 * DAY_MS
    private val peugeot = CarLink("irankhodro", "peugeot206", 1402, "پژو 206", "تیپ 2", pricedAt = now - 5 * DAY_MS)
    private val quote = CarYears(
        updatedAt = now - 3_600_000L,
        years = listOf(CarYear(1402, "تیپ 3", 2_250_000_000L), CarYear(1401, "تیپ 3", 2_050_000_000L)),
    )
    private val rates = mapOf("usd" to 100_000.0) + TOMAN_BY_DEFINITION

    @Test
    fun `an old car holding is read, counted and left alone exactly as before`() {
        val prefs = context.getSharedPreferences("muchtoman", 0)
        prefs.edit().clear()
            .putString("holdings", """[{"typeId":"car","amount":1.5E9,"label":"پراید"}]""")
            .putString("wanted", """[{"typeId":"car","amount":3.0E9,"id":"w"}]""")
            .commit()
        val held = Store(context).holdings
        assertEquals(listOf(Holding("car", 1.5e9, label = "پراید")), held)
        assertEquals(listOf(Wanted("car", 3.0e9, id = "w")), Store(context).wanted)
        assertEquals(1.5e9, computeTotals(held, rates).toman, 0.0)
        // Nothing to ask the market about, and nothing a quote could change.
        assertEquals(emptySet<String>(), carPaths(held, Store(context).wanted))
        assertEquals(held, priceCars(held, mapOf(peugeot.path to quote)))
    }

    @Test
    fun `a picked car takes its year's market price, and the store keeps the link`() {
        val held = listOf(Holding("car", 2_000_000_000.0, id = "c", car = peugeot), Holding("usd", 10.0, id = "u"))
        val priced = priceCars(held, mapOf(peugeot.path to quote))
        val car = priced.first()
        assertEquals(2_250_000_000.0, car.amount, 0.0)
        assertEquals(peugeot.copy(trim = "تیپ 3", pricedAt = quote.updatedAt), car.car)
        assertEquals(held[1], priced[1])
        assertEquals(2_251_000_000.0, computeTotals(priced, rates).toman, 0.0)
        assertEquals("پژو ۲۰۶ مدل ۱۴۰۲، قیمت بازار", carNoteFa(car.car!!, now))

        Store(context).holdings = priced
        assertEquals(priced, Store(context).holdings)
        Store(context).wanted = listOf(Wanted("car", 1.0, id = "w", car = peugeot))
        assertEquals(peugeot, Store(context).wanted.single().car)
    }

    @Test
    fun `a car the market quotes nothing for keeps its last price and says how old, never zero`() {
        val held = listOf(Holding("car", 2_000_000_000.0, id = "c", car = peugeot))
        // /cars unreachable: no quote at all. The model there but the year gone: no price for it.
        val unreachable = priceCars(held, emptyMap())
        val yearGone = priceCars(held, mapOf(peugeot.path to quote.copy(years = listOf(CarYear(1401, "", 2_050_000_000L)))))
        for (list in listOf(unreachable, yearGone)) {
            assertEquals(held, list)
            val totals = computeTotals(list, rates)
            assertEquals(2_000_000_000.0, totals.toman, 0.0)
            assertTrue(totals.missing.isEmpty())
        }
        assertEquals("پژو ۲۰۶ مدل ۱۴۰۲، قیمت ۵ روز پیش", carNoteFa(peugeot, now))
        assertEquals("قیمت امروز نیومد؛ قیمت ۵ روز پیش نشون داده می‌شه", carStatusFa(peugeot, now))
        assertEquals("قیمت بازار، ۱ ساعت پیش", carStatusFa(peugeot.copy(pricedAt = now - 3_600_000L), now))
        assertEquals("قیمت برای تیپ ۳؛ اگه ماشینت تیپ بالاتریه، قیمت رو خودت بنویس.", carTrimFa("تیپ 3"))
    }

    @Test
    fun `only a picked car sends the phone to cars, once per model`() {
        val unpicked = listOf(Holding("car", 1e9, id = "a"), Holding("btc", 0.1, id = "b"))
        assertEquals(emptySet<String>(), carPaths(unpicked, listOf(Wanted("car", 2e9, id = "w"))))
        val other = peugeot.copy(year = 1399)
        assertEquals(
            setOf("irankhodro/peugeot206"),
            carPaths(unpicked + Holding("car", 1e9, id = "c", car = peugeot), listOf(Wanted("car", 2e9, id = "w", car = other))),
        )
    }

    @Test
    fun `wanted, it is priced like one held, and «خریدمش» carries the model across`() {
        val wish = Wanted("car", 1_900_000_000.0, label = "ماشین بعدی", id = "w", car = peugeot)
        val priced = priceWantedCars(listOf(wish), mapOf(peugeot.path to quote)).single()
        assertEquals(2_250_000_000.0, priced.amount, 0.0)

        val (holdings, wanted) = moveWanted(emptyList(), listOf(priced), priced, 22_500_000_000L, 99L, true, "h")
        assertEquals(emptyList<Wanted>(), wanted)
        val bought = holdings.single()
        assertEquals(priced.car, bought.car)
        assertEquals(2_250_000_000.0, bought.amount, 0.0)
        assertNull(bought.paidFor)
        // Bought, it is refreshed like any picked car.
        assertEquals(setOf(peugeot.path), carPaths(holdings, wanted))
    }
}
