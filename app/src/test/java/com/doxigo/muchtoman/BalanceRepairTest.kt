package com.doxigo.muchtoman

import org.junit.Assert.*
import org.junit.Test

/**
 * [repairDeclinedBalances]: a saved balance the Blu advert set is read again from the messages
 * still accepted, and nothing else moves. The advert's own reading — a stated balance of two Rial —
 * is the state an older parser left in prefs, so it is written here as that state, not re-derived.
 */
class BalanceRepairTest {
    private val blu = "0999 998 7641"
    private val advert = RawSms(
        blu,
        "بلو\nروی موجودیت ۲ بار حساب کن\nهر دقیقه موجودی یک نفر در بلو، دو برابر می‌شود.\n" +
            "با افزایش موجودی، می‌توانید مبلغ جایزه خود را بالاتر ببرید.\nhttps://campaign.blubank.com/2x",
        2_000_000L,
    )
    private val before = RawSms(
        blu,
        "بلو\nواریز پول\nسیدسهیل عزیز، 1,000,000,000 ریال به حساب شما نشست.\nموجودی: 1,863,578,773 ریال\n۱۹:۵۸\n۱۴۰۵.۰۵.۰۳",
        1_000_000L,
    )
    private val after = RawSms(
        blu,
        "بلو\nبرداشت پول\nسیدسهیل عزیز، 25,000,000 ریال از حساب شما پرید.\nموجودی: 1,566,643,023 ریال\n۱۶:۰۰\n۱۴۰۵.۰۵.۰۴",
        3_000_000L,
    )
    /** Under the fold's hundred-fold floor, so it lands at once rather than being held. */
    private val small = RawSms(
        blu,
        "بلو\nبرداشت پول\nسیدسهیل عزیز، 1,000,000 ریال از حساب شما پرید.\nموجودی: 325,804,109 ریال\n۱۵:۲۴\n۱۴۰۵.۰۷.۰۵",
        3_000_000L,
    )
    private val saman = BankAccount("SAMAN", balance = 9_000_000.0, updatedAt = 500L, anchored = true)
    private val poisoned = BankAccount("BLU", balance = 0.2, updatedAt = advert.at, anchored = true, sender = blu)

    private fun typed(key: String, at: Long, toman: Double) =
        mapOf(key to BalanceAnchor("t", key, at, Math.round(toman * 10.0), "user", at, at))

    @Test fun `the advert had the last word, so the message before it does again`() {
        val repaired = repairDeclinedBalances(listOf(saman, poisoned), listOf(before, advert), emptyMap())
        val bluNow = repaired.single { it.bank == "BLU" }
        assertEquals(186_357_877.3, bluNow.balance, 1e-6)
        assertEquals(before.at, bluNow.updatedAt)
        assertTrue(bluNow.anchored)
        // Another bank's account is never read again.
        assertEquals(saman, repaired.single { it.bank == "SAMAN" })
    }

    @Test fun `a real message after the advert already put it right, and is left alone`() {
        val accounts = foldBankSms(listOf(saman, poisoned), parseBankSms(small.from, small.body, small.at)!!)
        assertEquals(small.at, accounts.single { it.bank == "BLU" }.updatedAt)
        assertEquals(accounts, repairDeclinedBalances(accounts, listOf(before, advert, small), emptyMap()))
    }

    @Test fun `a real message after the advert held as a jump is read again`() {
        // Two Rial to a hundred and fifty million Toman is the hundred-fold jump the fold holds back,
        // so the advert's stamp stays on the account: the repair reads the held message in.
        val held = poisoned.copy(balance = 0.2, pending = 156_664_302.3)
        val repaired = repairDeclinedBalances(listOf(held), listOf(before, advert, after), emptyMap()).single()
        assertEquals(156_664_302.3, repaired.balance, 1e-6)
        assertEquals(after.at, repaired.updatedAt)
        assertNull(repaired.pending)
    }

    @Test fun `a balance she typed after the advert is hers, and is left alone`() {
        val hers = poisoned.copy(balance = 150_000_000.0, updatedAt = 2_500_000L)
        val accounts = listOf(saman, hers)
        assertEquals(accounts, repairDeclinedBalances(accounts, listOf(before, advert), typed("BLU", 2_500_000L, 150_000_000.0)))
    }

    @Test fun `a balance she typed before the advert stands over older messages`() {
        val repaired = repairDeclinedBalances(listOf(poisoned), listOf(before, advert), typed("BLU", 1_500_000L, 170_000_000.0)).single()
        assertEquals(170_000_000.0, repaired.balance, 1e-6)
        assertEquals(1_500_000L, repaired.updatedAt)
        assertTrue(repaired.anchored)
    }

    @Test fun `nothing stored to read it from leaves the figure unanchored, not invented`() {
        val repaired = repairDeclinedBalances(listOf(saman, poisoned), listOf(advert), emptyMap())
        assertEquals(poisoned.copy(anchored = false), repaired.single { it.bank == "BLU" })
        assertEquals(saman, repaired.single { it.bank == "SAMAN" })
    }

    @Test fun `twice is once`() {
        for (stored in listOf(listOf(before, advert), listOf(advert))) {
            val once = repairDeclinedBalances(listOf(saman, poisoned), stored, emptyMap())
            assertEquals(once, repairDeclinedBalances(once, stored, emptyMap()))
        }
    }
}
