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

    // ── a figure set by a sibling's message ──

    private fun sepah(no: String, mande: String, at: Long) = RawSms("SEPAH BANK", "برداشت: 1,000,000\n$no\nمانده: $mande", at)
    private fun saved(id: String, number: String, toman: Double, at: Long) =
        BankAccount("SEPAH", balance = toman, updatedAt = at, anchored = true, sender = "SEPAH BANK", number = number, id = id)

    @Test fun `an account holding its sibling's figure gets its own back, and the sibling its row`() {
        for (fourth in listOf("حساب شماره 1023300184444" to "SEPAH:4444", "حساب:7770000003333" to "SEPAH:7770000003333")) {
            val stored = listOf(
                sepah("حساب:1023300181111", "10,000,000", 1L), sepah("حساب:1023300183333", "30,000,000", 2L),
                sepah(fourth.first, "50,000,000", 3L), sepah(fourth.first, "49,000,000", 4L),
            )
            // What the build before left: both of them as the third account, at the fourth's مانده.
            val left = listOf(saman, saved("", "1111", 1_000_000.0, 1L), saved("SEPAH:3333", "3333", 4_900_000.0, 4L))
            val repaired = repairDeclinedBalances(left, stored, emptyMap())
            assertEquals(
                mapOf("SAMAN" to 9_000_000.0, "SEPAH" to 1_000_000.0, "SEPAH:3333" to 3_000_000.0, fourth.second to 4_900_000.0),
                repaired.associate { it.key to it.balance },
            )
            assertTrue(repaired.all { it.anchored })
            assertEquals(repaired, repairDeclinedBalances(repaired, stored, emptyMap()))
            // The rows of the ledger are on the same keys.
            val rows = assignAccounts(stored.flatMap {
                parseToRows(SmsSource(srcHash(it.from, it.body, it.at), it.from, srcAddrKeyV1(it.from), it.body, it.at, 0L), emptyMap())
            })
            assertEquals(listOf("SEPAH", "SEPAH:3333", fourth.second, fourth.second), rows.map { it.accountId })
        }
    }

    @Test fun `an account holding a بن کارت's figure gets its own back, and the card its row`() {
        val stored = listOf(
            sepah("حساب : 1023300182031", "213,918,000", 1L),
            RawSms("SEPAH BANK", "بانک سپه\nخريد با بن کارت\n6585\nمبلغ 8,300,000\nتاريخ 1405/10/3-8:36\nمانده 114,249,390", 2L),
        )
        val repaired = repairDeclinedBalances(listOf(saved("", "2031", 11_424_939.0, 2L)), stored, emptyMap())
        assertEquals(mapOf("SEPAH" to 21_391_800.0, "SEPAH:card6585" to 11_424_939.0), repaired.associate { it.key to it.balance })
        assertTrue(repaired.all { it.anchored })
        assertEquals(repaired, repairDeclinedBalances(repaired, stored, emptyMap()))
    }

    @Test fun `accounts never told apart at all are told apart`() {
        // Every message of the bank labelled its account in words the parser did not know: one row, no number.
        val stored = listOf(sepah("حساب شماره 1023300181111", "10,000,000", 1L), sepah("حساب شماره 1023300182222", "20,000,000", 2L))
        val repaired = repairDeclinedBalances(listOf(saved("", "", 2_000_000.0, 2L)), stored, emptyMap())
        assertEquals(mapOf("SEPAH" to 1_000_000.0, "SEPAH:2222" to 2_000_000.0), repaired.associate { it.key to it.balance })
    }

    @Test fun `an account last set by its own message, or by her, is left where it is`() {
        val stored = listOf(sepah("حساب:1023300182222", "20,000,000", 1L), sepah("حساب شماره 1023300184444", "50,000,000", 2L), sepah("حساب:1023300183333", "30,000,000", 3L))
        // Two and four are not on the sheet — forgotten, or not spoken about since — and are not brought back.
        val own = listOf(saved("", "3333", 3_000_000.0, 3L))
        assertEquals(own.map { it.copy(full = "1023300183333") }, repairDeclinedBalances(own, stored, emptyMap()))
        val hers = listOf(saved("", "3333", 7_000_000.0, 2L))
        assertEquals(7_000_000.0, repairDeclinedBalances(hers, stored.take(2), typed("SEPAH", 2L, 7_000_000.0)).single().balance, 1e-6)
    }

    @Test fun `a figure of its own never stated is left out of the total, not invented`() {
        val stored = listOf(sepah("حساب شماره 1023300184444", "50,000,000", 2L))
        val repaired = repairDeclinedBalances(listOf(saved("", "3333", 5_000_000.0, 2L)), stored, emptyMap())
        assertFalse(repaired.single { it.key == "SEPAH" }.anchored)
        assertEquals(5_000_000.0, bankTotal(repaired, emptySet()), 1e-6)
    }
}
