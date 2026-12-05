package com.doxigo.muchtoman

import android.content.Context
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
        // No list kept either: only a car's own sheet asks for one.
        assertEquals(CarCatalog(), Store(context).carCatalog)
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
        assertEquals("پژو ۲۰۶ مدل ۱۴۰۲، قیمت روز بازار", carNoteFa(car.car!!, now))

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
        assertEquals("قیمت روز بازار، ۱ ساعت پیش به‌روز شد", carStatusFa(peugeot.copy(pricedAt = now - 3_600_000L), now))
        assertEquals("قیمت برای تیپ ۳؛ اگه ماشینت تیپ بالاتریه، «دستی» رو بزن و قیمت رو خودت بنویس.", carTrimFa("تیپ 3"))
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

    // ─────────────────────────── finding a car ───────────────────────────

    @Serializable
    private data class SearchCase(val q: String, val within: String? = null, val want: List<String>)

    @Serializable
    private data class SearchFixture(val about: String, val brands: List<CarBrand>, val cases: List<SearchCase>, val keys: List<List<String>>)

    /** The one fixture both matchers read; pwa/test/cars.test.ts runs the same rows. */
    private val search = Json.decodeFromString<SearchFixture>(
        javaClass.getResourceAsStream("/cars/search.json")!!.readBytes().decodeToString(),
    )

    @Test
    fun `case, digits, spacing, accents and doubled letters fold into one key`() {
        for ((given, key) in search.keys) assertEquals(given, key, carKey(given))
    }

    @Test
    fun `a brand or a model is found by its Persian name, its Latin one, an alias or its letters spelled out, across brands`() {
        val index = carIndex(search.brands)
        assertTrue(search.cases.size > 60)
        for (case in search.cases) {
            val got = searchCars(index, case.q, case.within).map { hit -> hit.model?.let { "${hit.brand.id}/${it.id}" } ?: hit.brand.id }
            assertEquals("«${case.q}»" + (case.within?.let { " in $it" } ?: ""), case.want, got)
        }
    }

    @Test
    fun `a number in a Latin name is written as the car does, and one standing alone in Persian digits`() {
        assertEquals("پژو ۲۰۶", carText("پژو 206"))
        assertEquals("فولکس ID4", carText("فولکس ID4"))
        assertEquals("ام وی ام X22", carText("ام وی ام X22"))
        assertEquals("تیپ ۲ نیمه فول", carText("تیپ 2 نیمه فول"))
        assertEquals("فولکس ID4 مدل ۲۰۲۴", carNameFa(CarLink("volkswagen", "id4", 2024, "فولکس ID4", "پیور", now)))
        assertEquals("۱۱ ماشین", carCountFa(11))
    }

    // ─────────────────────────── the catalogue, kept ───────────────────────────

    /** [wantedCarCatalog] over a source that answers [answer], counting the asks. */
    private fun want(kept: CarCatalog, at: Long, answer: Result<List<CarBrand>>): Pair<CarCatalog, Int> {
        var asked = 0
        val got = runBlocking { wantedCarCatalog(kept, at) { asked++; answer } }
        return got to asked
    }

    @Test
    fun `the catalogue is asked for once, kept, and read back without a fetch until it is a week old`() {
        val brands = search.brands
        val (first, asked) = want(CarCatalog(), now, Result.success(brands))
        assertEquals(1, asked)
        assertEquals(CarCatalog(now, brands), first)
        Store(context).carCatalog = first
        val kept = Store(context).carCatalog
        assertEquals(first, kept)

        assertEquals(kept to 0, want(kept, now + CAR_CATALOG_AGE_MS - 1, Result.failure(IllegalStateException("not asked"))))
        assertFalse(carCatalogStale(kept, now + CAR_CATALOG_AGE_MS - 1))
        assertTrue(carCatalogStale(kept, now + CAR_CATALOG_AGE_MS))
        // A clock set back since it was kept would otherwise keep it for ever.
        assertTrue(carCatalogStale(kept, now - 1))
        assertTrue(carCatalogStale(CarCatalog(), now))
        // A week old, it is fetched again and replaced.
        val old = CarCatalog(now - CAR_CATALOG_AGE_MS, brands.take(1))
        assertEquals(CarCatalog(now, brands) to 1, want(old, now, Result.success(brands)))
    }

    @Test
    fun `a refresh that fails keeps the old list, quietly, and with none kept there is nothing`() {
        val old = CarCatalog(now - 30 * DAY_MS, search.brands.take(2))
        val down = Result.failure<List<CarBrand>>(IllegalStateException("HTTP 502"))
        assertEquals(old to 1, want(old, now, down))
        assertEquals(CarCatalog() to 1, want(CarCatalog(), now, down))
        // An answer with nothing to pick is a failure too, never a list that empties the picker.
        for (body in listOf("""{"updatedAt":3,"brands":[]}""", """{"brands":[{"id":"x","name":"بی‌مدل","models":[]}]}""")) {
            assertTrue(runCatching { parseCarCatalog(body) }.isFailure)
        }
        val parsed = parseCarCatalog(
            """{"updatedAt":1,"brands":[{"id":"volkswagen","name":" فولکس ","alt":["vw",""],"models":[{"id":"id4","name":"فولکس ID4","from":2021}]},{"id":"","name":"x","models":[{"id":"a","name":"b"}]}]}""",
        )
        assertEquals(listOf(CarBrand("volkswagen", "فولکس", listOf("vw"), listOf(CarOption("id4", "فولکس ID4")))), parsed)
    }

    @Test
    fun `a car linked before the catalogue existed is priced by the same path, list or no list`() {
        // Exactly what an older build stored: the ids, the year, the name. No catalogue is consulted.
        val prefs = context.getSharedPreferences("muchtoman", 0)
        prefs.edit().clear()
            .putString("holdings", """[{"typeId":"car","amount":2.0E9,"id":"c","car":{"brand":"irankhodro","model":"peugeot206","year":1402,"name":"پژو 206","trim":"تیپ 2","pricedAt":1}}]""")
            .commit()
        val held = Store(context).holdings
        assertEquals(setOf("irankhodro/peugeot206"), carPaths(held, emptyList()))
        assertEquals(2_250_000_000.0, priceCars(held, mapOf("irankhodro/peugeot206" to quote)).single().amount, 0.0)
        assertEquals(CarCatalog(), Store(context).carCatalog)
    }
}
