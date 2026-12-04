package com.doxigo.muchtoman

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * «چند خریدی؟»: the gain since she bought, and everything that must not notice it. pwa/test/paid.test.ts
 * holds the browser to the same numbers and words.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class PaidTest {

    // Ten grams bought for 100 million Toman on day 100, when a dollar was 50,000 Toman.
    private val gold = Holding("gold18", 10.0, id = "g", paidRial = 1_000_000_000L, boughtOn = 100L, paidFor = 10.0)
    private val rates = mapOf(100L to 50_000.0)

    @Test
    fun `up in toman, down in dollars — inflation does not pass for growth`() {
        // Worth 112.5 million today; the dollar went from 50,000 to 75,000 Toman.
        val g = gold.paidGain(rate = 11_250_000.0, rateHistory = rates, usdNow = 75_000.0)!!
        assertEquals(12_500_000.0, g.toman, 1e-6)
        assertEquals(12.5, g.percent, 1e-9)
        // $2,000 then, $1,500 now.
        assertEquals(-500.0, g.usd!!, 1e-6)
        assertEquals(-25.0, g.usdPercent!!, 1e-9)
        assertEquals("۱۲٫۵۰ میلیون تومان سود، ۱۲٫۵٪", paidGainFa(g.toman, g.percent))
        assertEquals("به دلار: ${faUsd(500.0)} ضرر، ۲۵٪", paidUsdFa(g.usd!!, g.usdPercent!!))
    }

    @Test
    fun `percent truncates and the word carries the sign`() {
        assertEquals("۲۰ میلیون تومان ضرر، ۱۸٫۳٪", paidGainFa(-20_000_000.0, -18.39))
        assertEquals("سر به سر", paidGainFa(0.4, 0.0))
    }

    @Test
    fun `nothing honest to say is no line at all`() {
        assertNull(gold.paidGain(rate = null, rateHistory = rates, usdNow = 75_000.0)) // no price today
        assertNull(gold.copy(paidRial = null).paidGain(11_250_000.0, rates, 75_000.0))
        assertNull(gold.copy(amount = 0.0).paidGain(11_250_000.0, rates, 75_000.0)) // all of it lent out
    }

    @Test
    fun `no dollar for the day she bought is no dollar line, never a neighbour's`() {
        val g = gold.copy(boughtOn = 101L).paidGain(11_250_000.0, mapOf(100L to 50_000.0, 102L to 50_000.0), 75_000.0)!!
        assertEquals(12_500_000.0, g.toman, 1e-6)
        assertNull(g.usd)
        assertNull(gold.copy(boughtOn = null).paidGain(11_250_000.0, rates, 75_000.0)!!.usd)
        assertNull(gold.paidGain(11_250_000.0, rates, usdNow = null)!!.usd)
    }

    @Test
    fun `an amount that moved since is costed at the same average`() {
        // Three grams lent: the seven left cost 70 million, and gained the same 12.5%.
        val g = gold.copy(amount = 7.0).paidGain(11_250_000.0, rates, 75_000.0)!!
        assertEquals(7 * 11_250_000.0 - 70_000_000.0, g.toman, 1e-6)
        assertEquals(12.5, g.percent, 1e-9)
        // With nothing recorded about what it covered, the figure covers what is there.
        assertEquals(100_000_000.0, gold.copy(amount = 7.0, paidFor = null).paidBasisToman()!!, 1e-6)
    }

    @Test
    fun `what the sheet writes as covered`() {
        // Retyped (or «برای همه‌ش همین‌قدر دادم»): the amount on screen.
        assertEquals(15.0, paidForOnSave(1L, edited = true, onScreen = 15.0, holding = gold, valuedInToman = false))
        // Left alone while the amount changed: still the ten grams it bought.
        assertEquals(10.0, paidForOnSave(1L, edited = false, onScreen = 15.0, holding = gold, valuedInToman = false))
        assertEquals(4.0, paidForOnSave(1L, false, 15.0, Holding("usd", 4.0, paidRial = 1L), valuedInToman = false))
        // A car's amount is what it is worth, not how many: nothing to cover. No figure, nothing either.
        assertNull(paidForOnSave(1L, true, 1_500_000_000.0, null, valuedInToman = true))
        assertNull(paidForOnSave(null, true, 15.0, gold, valuedInToman = false))
    }

    @Test
    fun `a car bought for less than it is worth now gains the difference`() {
        val car = Holding("car", 1_500_000_000.0, paidRial = 12_000_000_000L)
        val g = car.paidGain(effectiveRates(Rates(), emptyMap())["car"], emptyMap(), null)!!
        assertEquals(300_000_000.0, g.toman, 1e-6)
        assertEquals(25.0, g.percent, 1e-9)
    }

    @Test
    fun `the fields refuse what cannot be saved, and blank is an answer`() {
        assertNull(paidProblemFa(""))
        assertNull(boughtOnProblemFa("", 20_000L))
        assertEquals("این مبلغ درست نیست؛ درستش کن یا خالیش بذار.", paidProblemFa("0"))
        assertEquals("تاریخ رو هشت‌رقمی بنویس، مثل ۱۴۰۳/۰۵/۲۰.", boughtOnProblemFa("140305", 20_000L))
        val day = jalaliDay(1403, 5, 20)
        assertNull(boughtOnProblemFa("14030520", day))
        assertEquals("این روز هنوز نرسیده.", boughtOnProblemFa("14030520", day - 1))
    }

    @Test
    fun `a store saved before purchase prices decodes with none`() {
        val old = Json.decodeFromString<List<Holding>>(
            """[{"typeId":"gold18","amount":2.5,"excluded":false,"label":"النگو","id":"a"},{"typeId":"usd","amount":40}]""",
        )
        assertEquals(listOf(null, null), old.map { it.paidRial })
        assertEquals(listOf(null, null), old.map { it.boughtOn })
        assertEquals(listOf(null, null), old.map { it.paidFor })
        // And a phone on an older build reads a newer store: the keys it does not know are passed over.
        val newer = Json { ignoreUnknownKeys = true }.encodeToString(listOf(gold))
        assertEquals("gold18", Json { ignoreUnknownKeys = true }.decodeFromString<List<OldHolding>>(newer).single().typeId)
    }

    @Test
    fun `the total, the history and the family share never see it`() {
        val plain = listOf(gold.copy(paidRial = null, boughtOn = null, paidFor = null), Holding("usd", 100.0))
        val paid = listOf(gold, Holding("usd", 100.0, paidRial = 1L, boughtOn = 5L, paidFor = 1.0))
        val prices = mapOf("gold18" to 11_250_000.0, "usd" to 75_000.0)
        assertEquals(computeTotals(plain, prices), computeTotals(paid, prices))
        assertEquals(
            snapshotHistory(emptyMap(), plain, prices, ratesUpdatedAt = 1L, now = 1L),
            snapshotHistory(emptyMap(), paid, prices, ratesUpdatedAt = 1L, now = 1L),
        )
        val share = { list: List<Holding> ->
            assetShareItems(list, prices, emptyList(), emptyList(), false, emptyList(), emptySet(), emptySet())
        }
        assertEquals(share(plain), share(paid))
    }

    @Test
    fun `the backup carries what she paid, and a restore puts it back`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val held = listOf(gold, Holding("usd", 5.0, id = "u"))
        Store(context).holdings = held
        val sealed = sealBackup(BackupPayload(exportablePrefs(context)), "قند و نبات", 1L, 1, iterations = 1_000)
        context.getSharedPreferences("muchtoman", Context.MODE_PRIVATE).edit().clear().commit()
        assertEquals(emptyList<Holding>(), Store(context).holdings)

        applyRestoredPrefs(context, openBackup(sealed, "قند و نبات").payload.prefs)
        assertEquals(held, Store(context).holdings)
    }

    @Test
    fun `a gain too small for its one place is under a tenth, never a bare zero`() {
        assertEquals("۵ هزار تومان سود، ${ltrFigure("<۰٫۱٪")}", paidGainFa(5_000.0, 0.04))
        assertEquals("به دلار: ${faUsd(3.0)} ضرر، ${ltrFigure("<۰٫۱٪")}", paidUsdFa(-3.0, -0.09))
        assertEquals("۵ هزار تومان سود، کمتر از ۰٫۱ درصد", spokenFa(paidGainFa(5_000.0, 0.04)))
    }
}

/** A holding as builds before purchase prices knew it. */
@kotlinx.serialization.Serializable
private data class OldHolding(val typeId: String, val amount: Double)
