package com.doxigo.muchtoman

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The asset rows' one promise after the emoji purge: everything the fixed catalogue offers
 * draws a mark, and the things that carry a real logo are left alone to carry it.
 */
class AssetGlyphTest {

    @Test
    fun `every fixed asset draws a mark`() {
        // Toman excepted: it has the real currency mark, which outranks anything drawn here.
        for (type in STATIC_CATALOG + BANK_TYPE) {
            if (type.id == TOMAN_ID) continue
            assertNotNull("«${type.fa}» (${type.id}) fell back to letters", assetGlyph(type))
        }
    }

    @Test
    fun `a coin keeps its own logo`() {
        val btc = Coin(id = "btc", name = "بیت‌کوین", en = "Bitcoin", icon = "https://x/btc.png")
        assertNull(assetGlyph(btc.toAssetType()))
    }

    /**
     * A member's shared دارایی is a name and a figure each ([AssetShareItem]), so the row's mark is
     * read back off the name — the names below are what a member's phone really sends.
     */
    @Test
    fun `a shared line finds its bank by the name the sender gave it`() {
        assertEquals(Bank.PASARGAD, sharedBankOf("بانک پاسارگاد"))
        assertEquals(Bank.BLU, sharedBankOf("بلو بانک"))
        assertEquals(Bank.EGHTESAD_NOVIN, sharedBankOf("بانک اقتصاد نوین"))
        // Another keyboard's ZWNJ and Arabic ی do not lose the logo.
        assertEquals(Bank.MEHR_IRAN, sharedBankOf("بانک قرض الحسنه مهر ايران"))
        // Every bank's line comes back as that bank: the sender names it by bankNameOf.
        for (bank in Bank.entries) assertEquals(bank, sharedBankOf(bankNameOf(bank.name)))
        assertNull(sharedBankOf("تتر"))
        assertNull(sharedBankOf("پس‌انداز سفر"))
    }

    @Test
    fun `a shared line finds its asset by the catalogue name, and a label of her own finds nothing`() {
        val usdt = Coin(id = "usdt", name = "تتر", en = "Tether", icon = "https://x/usdt.png").toAssetType()
        val dynamic = mapOf(usdt.id to usdt)
        assertEquals("usdt", sharedTypeOf("تتر", dynamic)?.id)
        assertEquals("coin_emami", sharedTypeOf("سکه امامی", dynamic)?.id)
        assertEquals("gold18", sharedTypeOf("طلای ۱۸ عیار", dynamic)?.id)
        assertEquals("coin_nim", sharedTypeOf("نیم سکه", dynamic)?.id)
        assertEquals(TOMAN_ID, sharedTypeOf("پول نقد", dynamic)?.id)
        assertNull(sharedTypeOf("پس‌انداز سفر", dynamic))
        assertNull(sharedTypeOf("طلای مامان", dynamic))
        // An unlabelled holding is sent under its catalogue name, so every fixed one comes back.
        for (type in STATIC_CATALOG) assertEquals(type.id, sharedTypeOf(type.fa, emptyMap())?.id)
    }

    @Test
    fun `a member's share says when it was sent, amber from the bank note's five days`() {
        val now = 100 * DAY_MS
        assertEquals("۲ ساعت پیش فرستاده", sharedAgoFa(now - 2 * 3_600_000L, now))
        assertEquals("همین الان فرستاده", sharedAgoFa(now + 60_000L, now))
        assertNull(sharedAgoFa(0, now))
        assertFalse(sharedStale(now - 4 * DAY_MS, now))
        assertTrue(sharedStale(now - QUIET_AFTER_DAYS * DAY_MS, now))
        assertFalse(sharedStale(0, now))
    }
}
