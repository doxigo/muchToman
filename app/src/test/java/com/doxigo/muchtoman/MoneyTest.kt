package com.doxigo.muchtoman

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The money path only. If these pass, a wrong total on screen is a display bug, not a
 * maths bug. Run with: ./gradlew test
 */
class MoneyTest {

    @Test
    fun `dollars are absent rather than wrong when the rate is`() {
        // A month's income in Toman at a real rate, then the same figure with nothing to stand on.
        assertEquals(2_022.46, usdOf(239_661_282.0, 118_500.0)!!, 0.01)
        assertNull(usdOf(239_661_282.0, null))   // no rate fetched yet
        assertNull(usdOf(239_661_282.0, 0.0))    // a rate of zero is not a rate
        assertNull(usdOf(0.0, 118_500.0))        // "$۰" is noise, not information
    }

    @Test
    fun `parses persian digits`() {
        assertEquals(3000.0, parseAmount("۳۰۰۰")!!, 0.0)
        assertEquals(3000.0, parseAmount("3000")!!, 0.0)
        assertEquals(3000.0, parseAmount("٣٠٠٠")!!, 0.0)  // Arabic-Indic
    }

    @Test
    fun `ignores thousands separators and spaces`() {
        assertEquals(3000.0, parseAmount("۳٬۰۰۰")!!, 0.0)
        assertEquals(3000.0, parseAmount("3,000")!!, 0.0)
        assertEquals(1200.0, parseAmount(" ۱ ۲۰۰ ")!!, 0.0)
    }

    @Test
    fun `parses both decimal separators`() {
        assertEquals(0.5, parseAmount("۰٫۵")!!, 1e-9)
        assertEquals(0.5, parseAmount("0.5")!!, 1e-9)
    }

    @Test
    fun `an edit field is seeded with every digit and reads back exactly`() {
        // Seeded at the asset's places, a rate of 1.43 was saved back as 1, a rate under half a
        // Toman as «0», and 0.1234567 ETH as 0.123457.
        assertEquals("1.43", fieldNumber(1.43))
        assertEquals("0.1234567", fieldNumber(0.1234567))
        assertEquals("180000000", fieldNumber(180_000_000.0))
        assertEquals("0.0000001", fieldNumber(1e-7))
        assertEquals("0", fieldNumber(0.0))
        for (v in listOf(1.43, 0.4, 0.1234567, 10_709.13, 1e-7, 187_350.5)) {
            assertEquals(v, parseAmount(fieldNumber(v))!!, 0.0)
        }
    }

    @Test
    fun `a holding's adjust writes what its preview promised, and never below nothing`() {
        // 38.5 g of gold (dec 3): binary noise from 0.1 + 0.2 is erased, the amount's own places kept.
        assertEquals("41", adjustedField(38.5, 2.5, 1, 3))
        assertEquals("36", adjustedField(38.5, 2.5, -1, 3))
        assertEquals("0.3", adjustedField(0.1, 0.2, 1, 3))
        // A dust balance past the asset's places keeps its own.
        assertEquals("0.1234568", adjustedField(0.1234567, 0.0000001, 1, 2))
        assertEquals("0", adjustedField(4.0, 4.0, -1, 0))
        assertNull(adjustedField(4.0, 5.0, -1, 0))
        assertEquals("اضافه کنی می‌شه ۴۱ گرم، کم کنی ۳۶ گرم.", adjustOutcomeFa("41", "36", "گرم"))
        assertEquals("اضافه کنی می‌شه ۱۲٬۵۰۰٬۰۰۰ تومان.", adjustOutcomeFa("12500000", null, "تومان"))
    }

    @Test
    fun `rejects nonsense instead of guessing`() {
        assertNull(parseAmount("abc"))
        assertNull(parseAmount("۱۲۳x"))
        assertNull(parseAmount(""))
        assertNull(parseAmount("-۵"))   // negative holdings are not a thing
    }

    @Test
    fun `total multiplies each holding by its rate`() {
        val holdings = listOf(Holding("usd", 3000.0), Holding("usdt", 2000.0))
        val rates = mapOf("usd" to 118_500.0, "usdt" to 118_000.0)
        assertEquals(3000 * 118_500.0 + 2000 * 118_000.0, computeTotals(holdings, rates).toman, 0.01)
    }

    @Test
    fun `a set-aside holding is out of the total and not reported missing`() {
        val holdings = listOf(
            Holding("usd", 100.0, excluded = true),
            Holding(TOMAN_ID, 5_000.0),
            Holding("btc", 1.0, excluded = true),   // excluded AND unpriced: still not "missing"
        )
        val t = computeTotals(holdings, mapOf("usd" to 118_500.0, TOMAN_ID to 1.0))
        assertEquals(5_000.0, t.toman, 0.0)
        assertTrue(t.missing.isEmpty())
    }

    @Test
    fun `assets with no rate are excluded and reported, never counted as zero`() {
        val holdings = listOf(Holding("usd", 100.0), Holding("btc", 0.5))
        val t = computeTotals(holdings, mapOf("usd" to 118_500.0))
        assertEquals(11_850_000.0, t.toman, 0.01)
        assertEquals(listOf("btc"), t.missing)
    }

    @Test
    fun `a zero or negative rate counts as missing, not as free money`() {
        val t = computeTotals(listOf(Holding("usd", 100.0)), mapOf("usd" to 0.0))
        assertEquals(0.0, t.toman, 0.0)
        assertEquals(listOf("usd"), t.missing)
    }

    @Test
    fun `toman counts at face value even with no rates at all`() {
        // Cash in the bank must survive a dead network and an empty rates payload.
        val rates = effectiveRates(Rates(), emptyMap())
        val t = computeTotals(listOf(Holding(TOMAN_ID, 50_000_000.0)), rates)
        assertEquals(50_000_000.0, t.toman, 0.0)
        assertTrue(t.missing.isEmpty())
    }

    @Test
    fun `toman rate cannot be overridden to something other than itself`() {
        val rates = effectiveRates(Rates(1L, mapOf(TOMAN_ID to 7.0)), mapOf(TOMAN_ID to 99.0))
        assertEquals(1.0, rates[TOMAN_ID]!!, 0.0)
    }

    @Test
    fun `a car is worth what she typed, whatever any rate says`() {
        // Nobody quotes her car, so the figure she typed IS the value: a stray "car" price from
        // the network, or a نرخ she once typed against it, must not scale her own valuation.
        val rates = effectiveRates(Rates(1L, mapOf("car" to 7.0)), mapOf("car" to 99.0))
        for (id in listOf("car", "house", "land")) {
            assertEquals(Kind.PROPERTY, resolveType(id, emptyList()).kind)
            val t = computeTotals(listOf(Holding(id, 900_000_000.0)), rates)
            assertEquals(id, 900_000_000.0, t.toman, 0.0)
            assertTrue(t.missing.isEmpty())
        }
    }

    @Test
    fun `toman adds to the rest of the portfolio`() {
        val holdings = listOf(Holding(TOMAN_ID, 50_000_000.0), Holding("usd", 3000.0))
        val rates = effectiveRates(Rates(1L, mapOf("usd" to 187_000.0)), emptyMap())
        assertEquals(50_000_000.0 + 561_000_000.0, computeTotals(holdings, rates).toman, 0.01)
    }

    @Test
    fun `typed digits are grouped so zeroes never have to be counted`() {
        assertEquals("۸۵٬۰۰۰٬۰۰۰", groupDigits("85000000").text)
        assertEquals("۱۲۳", groupDigits("123").text)
        assertEquals("۱٬۲۳۴", groupDigits("1234").text)
        // no trailing separator on an exact multiple of three
        assertEquals("۱۰۰", groupDigits("100").text)
        assertEquals("", groupDigits("").text)
    }

    @Test
    fun `grouping leaves the decimal part alone`() {
        assertEquals("۱٬۲۳۴٫۵۶۷۸", groupDigits("1234.5678").text)
        assertEquals("۰٫۱۵", groupDigits("0.15").text)
    }

    @Test
    fun `grouping accepts digits the persian keyboard produces`() {
        assertEquals("۸۵٬۰۰۰٬۰۰۰", groupDigits("۸۵۰۰۰۰۰۰").text)
    }

    @Test
    fun `caret maps across injected separators in both directions`() {
        val g = groupDigits("85000000") // -> ۸۵٬۰۰۰٬۰۰۰
        assertEquals(0, g.origToDisp[0])
        assertEquals(g.text.length, g.origToDisp[8])          // caret at end stays at end
        assertEquals(8, g.dispToOrig[g.text.length])
        // every position must round-trip back to itself
        for (i in 0..8) assertEquals(i, g.dispToOrig[g.origToDisp[i]])
    }

    @Test
    fun `grouped display still parses back to the same number`() {
        for (raw in listOf("85000000", "1234.5678", "0.15", "۸۵۰۰۰۰۰۰")) {
            assertEquals(parseAmount(raw)!!, parseAmount(groupDigits(raw).text)!!, 1e-9)
        }
    }

    @Test
    fun `compact form never rounds money upward`() {
        // regression: 10,800,000 used to render as "۱۱ میلیون"
        val c = faCompact(10_800_000.0)
        assertTrue("got $c", c.contains("میلیون"))
        assertTrue("got $c", !c.startsWith(faNumber(11.0)))
        assertEquals("${faDecimal(10.8, 1)} میلیون", c)
        // a whole number keeps no stray decimal
        assertEquals("${faNumber(11.0)} میلیون", faCompact(11_000_000.0))
    }

    @Test
    fun `compact form never overstates - it truncates rather than rounds`() {
        // 2.95 billion must not become "۳ میلیارد"
        assertEquals("${faDecimal(2.9, 1)} میلیارد", faCompact(2_950_000_000.0))
        assertEquals("${faDecimal(10.8, 1)} میلیون", faCompact(10_899_999.0))
        assertEquals("${faNumber(11.0)} میلیون", faCompact(11_000_000.0))
        // never larger than the true value, across a spread of magnitudes
        for (v in listOf(1_999_999.0, 2_950_000_000.0, 10_899_999.0, 999_999.0, 45_678.0)) {
            val shown = faCompact(v)
            val unit = when {
                v >= 1_000_000_000 -> 1_000_000_000.0
                v >= 1_000_000 -> 1_000_000.0
                else -> 1_000.0
            }
            val digits = shown.substringBefore(' ')
            assertTrue("$shown overstates $v", parseAmount(digits)!! * unit <= v + 0.001)
        }
    }

    @Test
    fun `binary representation error does not eat a decimal the compact form owes her`() {
        // 1,150,000 over a million is 1.14999999… as a raw double, and truncating that binary
        // hair renders «۱٫۱۴ میلیون» — ten thousand Toman she really has. Settled in decimal
        // first, the same BigDecimal move faHeld makes, then cut in the one safe direction.
        assertEquals("۱٫۱۵ میلیون", faCompact(1_150_000.0, 2, pad = true))
        assertEquals("${faDecimal(1.15, 2)} میلیون", faCompact(1_150_000.0, 2))
    }

    @Test
    fun `grouped whole figures truncate too - rounding inflated them`() {
        // faNumber used to round: 999.9 became «۱٬۰۰۰», money the account does not hold.
        assertEquals("۹۹۹", faNumber(999.9))
        assertEquals(faNumber(999.0), faNumber(999.999))
        // Truncation, so a real fraction is simply dropped…
        assertEquals(faNumber(2.0), faNumber(2.999999))
        // …while a sub-Rial binary hair under a figure she really has is not eaten.
        assertEquals(faNumber(3.0), faNumber(2.9999999999))
    }

    @Test
    fun `numbers are spelled out in persian`() {
        assertEquals("ده میلیون و هشتصد هزار", faWords(10_800_000))
        assertEquals("صفر", faWords(0))
        assertEquals("یک", faWords(1))
        assertEquals("بیست و یک", faWords(21))
        assertEquals("صد", faWords(100))
        assertEquals("صد و پنج", faWords(105))
        assertEquals("هزار", faWords(1_000))            // not "یک هزار"
        assertEquals("یک میلیون", faWords(1_000_000))   // but یک is kept here
        assertEquals("سه هزار", faWords(3_000))
        assertEquals("پانزده", faWords(15))
        assertEquals("نهصد و نود و نه", faWords(999))
    }

    @Test
    fun `which one of a run is said the way it is out loud`() {
        assertEquals(
            listOf("اول", "دوم", "سوم", "چهارم", "سیزدهم", "بیست و یکم", "بیست و سوم", "سی‌ام", "صدم", "صد و بیستم"),
            listOf(1, 2, 3, 4, 13, 21, 23, 30, 100, 120).map(::faOrdinal),
        )
    }

    @Test
    fun `spelled out amounts skip what cannot help`() {
        assertNull(faWordsToman(0.0))
        assertTrue(faWordsToman(10_800_000.0)!!.endsWith("تومان"))
    }

    @Test
    fun `spelled out amounts truncate like the digits above them`() {
        // Rounded, a hero of 999,999.6 Toman read «یک میلیون» over «۹۹۹٬۹۹۹».
        assertEquals("${faWords(999_999)} تومان", faWordsToman(999_999.6))
        assertEquals("${faWords(1_234)} تومان", faWordsToman(tomanOf(12_345)))
        // …while a binary hair under a whole Toman she has is settled, not eaten.
        assertEquals("${faWords(3)} تومان", faWordsToman(2.9999999999))
    }

    @Test
    fun `rates are shown full when small and compact when huge`() {
        assertTrue(faRate(187_000.0).contains("۱۸۷"))
        assertTrue(!faRate(187_000.0).contains("هزار"))
        assertTrue(faRate(180_000_000.0).contains("میلیون"))
    }

    @Test
    fun `the amount picker previews the ledger in either unit without changing the saved format`() {
        val originalFormat = fullAmounts
        val originalUnit = showRial
        try {
            showRial = false
            fullAmounts = false
            assertEquals("۱۴۵٫۸ هزار تومان", amountExampleFa(false))
            assertEquals("۱۴۵٬۸۰۰ تومان", amountExampleFa(true))
            assertEquals(ltrFigure("−۱۴۵٫۸") to "هزار", ledgerAmountParts(-1_458_009L, false))

            fullAmounts = true
            assertEquals(ltrFigure("−۱۴۵٬۸۰۰") to "تومان", ledgerAmountParts(-1_458_009L, false))
            assertEquals("۱۴۵٬۸۰۰", faCompact(145_800.9, 2, pad = true))
            assertEquals("۱۸۰٬۰۰۰٬۰۰۰", faRate(180_000_000.0))

            showRial = true
            assertEquals("۱٫۴ میلیون ریال", amountExampleFa(false))
            assertEquals("۱٬۴۵۸٬۰۰۰ ریال", amountExampleFa(true))
            assertEquals(ltrFigure("+۱٬۴۵۸٬۰۰۹") to "ریال", ledgerAmountParts(1_458_009L, true))
            assertEquals(ltrFigure("\$۱٬۴۵۸٬۰۰۰"), faUsd(1_458_000.0))
            fullAmounts = false
            assertEquals(ltrFigure("+۱٫۴") to "میلیون", ledgerAmountParts(1_458_009L, true))
        } finally {
            fullAmounts = originalFormat
            showRial = originalUnit
        }
    }

    @Test
    fun `a signed row figure says what faSignedCompact says, the magnitude a step down`() {
        // Same characters as before — TalkBack reads it unchanged — only the word is set smaller.
        val figure = signedFigure(faSignedParts(400_000_000.0, false))
        assertEquals(faSignedCompact(400_000_000.0, false), figure.text)
        val word = figure.spanStyles.single { figure.text.substring(it.start, it.end) == "میلیون" }
        assertEquals(0.72f, word.item.fontSize.value, 0f)
        // Under a thousand there is no word, so nothing to step down.
        val small = signedFigure(faSignedParts(832.0, true))
        assertEquals(faSignedCompact(832.0, true), small.text)
        assertTrue(small.spanStyles.isEmpty())
    }

    @Test
    fun `a row of month nets shares the largest figure's magnitude, cut toward zero`() {
        val (figures, word) = faScaledSigned(listOf(-42_590_000.0, 12_000_000.0, 300_000.0, 40_000.0, null))
        assertEquals("میلیون", word)
        assertEquals(
            // 40 هزار is nothing at a million's scale: a bare «۰», never «+۰».
            listOf("⁦−۴۲٫۵⁩", "⁦+۱۲⁩", "⁦+۰٫۳⁩", "۰", null),
            figures,
        )
        // A crowded year drops the decimal; under a thousand (dollars) the digits are whole.
        assertEquals(listOf("⁦−۴۲⁩"), faScaledSigned(listOf(-42_590_000.0), dec = 0).first)
        assertEquals(listOf("⁦+۸۳۲⁩") to null, faScaledSigned(listOf(832.9)))
    }

    @Test
    fun `dollars put the sign on the left of the digits, magnitude outside`() {
        assertEquals("\u2066\$۸۳۲\u2069", faUsd(832.9))
        assertEquals("\u2066\$۱٫۲\u2069 میلیون", faUsd(1_200_000.0))
    }

    @Test
    fun `a held amount sheds decimals it has the digits to spare`() {
        // The row that started this: six decimals of Tether left no line for the rate.
        assertEquals(faDecimal(10_709.13, 2), faHeld(10_709.135681, 6))
        // Never rounded up — she must not read more than she has.
        assertEquals(faDecimal(10_709.99, 2), faHeld(10_709.999, 6))
        // …and never rounded down past what she does have: 10709.13 is not exactly a double.
        assertEquals(faDecimal(10_709.13, 2), faHeld(10_709.13, 6))
        // Under a thousand there is room; under one unit every decimal is the amount.
        assertEquals(faDecimal(12.3456, 4), faHeld(12.345678, 6))
        assertEquals(faDecimal(0.000425, 6), faHeld(0.000425, 6))
        // Never more precision than the asset itself claims.
        assertEquals(faDecimal(1_234.0, 0), faHeld(1_234.0, 0))
        assertEquals(faDecimal(152.375, 3), faHeld(152.375, 3))
        // More decimals stored than the asset shows are cut too, never rounded up.
        assertEquals("۰٫۱۲۳۴۵۶", faHeld(0.1234567, 6))
        assertEquals(faDecimal(1.9999, 4), faHeld(1.99999995, 6))
    }

    @Test
    fun `an unknown held asset still resolves instead of disappearing`() {
        val t = resolveType("sol", emptyList())
        assertEquals("sol", t.id)
        assertEquals(Kind.CRYPTO, t.kind)
    }

    @Test
    fun `a static id is never shadowed by a coin with the same ticker`() {
        val t = resolveType("nok", listOf(Coin("nok", "Some Coin", icon = "")))
        assertEquals("کرون نروژ", t.fa)
        assertEquals(Kind.FIAT, t.kind)
    }

    @Test
    fun `overrides win over fetched rates`() {
        val merged = effectiveRates(Rates(1L, mapOf("usd" to 100.0)), mapOf("usd" to 130.0))
        assertEquals(130.0, merged["usd"]!!, 0.0)
    }

    @Test
    fun `the hero total carries two decimals without ever rounding up`() {
        assertEquals("${faDecimal(9.64, 2)} میلیارد", faCompact(9_643_999_999.0, 2))
        assertEquals("${faNumber(3.0)} میلیارد", faCompact(3_000_000_000.0, 2))
        assertEquals("${faDecimal(10.8, 2)} میلیون", faCompact(10_800_000.0, 2))
    }

    @Test
    fun `figures on the list hold two decimals unless they are all zeros`() {
        // A fractional figure keeps its full width, so precision does not appear and vanish
        // between one row and the next…
        assertEquals("۵۵۹٫۵۰ میلیون", faCompact(559_500_000.0, 2, pad = true))
        assertEquals("۹٫۷۰ میلیارد", faCompact(9_700_000_000.0, 2, pad = true))
        // …never three: «۹٫۵۰۰ میلیون» reads as 9,500 million, «٫» and «٬» being near the same mark
        assertEquals("۹٫۵۰ میلیون", faCompact(9_500_000.0, 2, pad = true))
        // …and one that lands exactly on the unit drops the decimals entirely: the zeros in
        // "۱۸۰٫۰۰ میلیون" carry nothing and only slow the reading down.
        assertEquals("۳ میلیارد", faCompact(3_000_000_000.0, 2, pad = true))
        assertEquals("۱۸۰ میلیون", faCompact(180_000_000.0, 2, pad = true))
        // padding adds zeros; it must never add value
        assertEquals("۹٫۶۴ میلیارد", faCompact(9_643_999_999.0, 2, pad = true))
    }

    @Test
    fun `prose keeps dropping the trailing zero`() {
        // "۱۱ میلیون" is how it is said mid-sentence; "۱۱٫۰ میلیون" is not.
        assertEquals("${faNumber(11.0)} میلیون", faCompact(11_000_000.0))
        assertEquals("${faDecimal(9.7, 1)} میلیارد", faCompact(9_700_000_000.0))
    }

    @Test
    fun `big amounts are spoken in persian magnitudes`() {
        assertTrue(faCompact(355_500_000.0).contains("میلیون"))
        assertTrue(faCompact(3_555_000_000.0).contains("میلیارد"))
        assertTrue(faCompact(45_000.0).contains("هزار"))
    }

    @Test
    fun `history keeps one entry per day and never outgrows a year`() {
        var h = emptyMap<Long, Double>()
        h = recordDay(h, 100, 5.0)
        h = recordDay(h, 100, 7.0)          // same day converges to the latest total
        assertEquals(1, h.size)
        assertEquals(7.0, h[100L]!!, 0.0)
        for (d in 0L until 500L) h = recordDay(h, d, d.toDouble())
        assertEquals(HISTORY_KEEP_DAYS, h.size)
        assertNull(h[99L])                  // pruned from the old end
        assertEquals(499.0, h[499L]!!, 0.0)
    }

    @Test
    fun `change is measured against the newest snapshot old enough`() {
        val h = mapOf(65L to 7.0, 70L to 8.0, 100L to 10.0)
        val c = changeOver(h, today = 100, windowDays = 30, current = 12.0)!!
        assertEquals(70L, c.sinceDay)       // newest at or before day 70, not day 65
        assertEquals(4.0, c.delta, 0.0)
        assertEquals(50.0, c.percent!!, 1e-9)
    }

    @Test
    fun `a short history refuses to impersonate a longer window`() {
        // 10 days of data must not be sold as a one-month change.
        val h = mapOf(90L to 8.0, 100L to 10.0)
        assertNull(changeOver(h, today = 100, windowDays = 30, current = 12.0))
    }

    @Test
    fun `a small gap just inside the window is tolerated`() {
        // Window edge is day 70; the app was first opened on day 72. Close enough to answer.
        val h = mapOf(72L to 8.0)
        val c = changeOver(h, today = 100, windowDays = 30, current = 12.0)
        assertEquals(72L, c!!.sinceDay)
        assertEquals(4.0, c.delta, 0.0)
    }

    // ───────────────── real messages, copied verbatim ─────────────────
    // Saman and Blu, from the user's own phone, sender numbers and all. Kept character for
    // character — the Arabic ك and ي, the missing space before ريال, the "انتقال پل" typo —
    // because every one of those is a thing the parser has to survive, and tidying them here
    // would only hide it.

    private val SAMAN_NUM = "0999 992 0000"
    private val BLU_NUM = "0999 998 7641"

    private val SAMAN_IN = """
        بانك سامان
        واريز مبلغ  300,000,000ريال
        به  829-800-1092308-1
        مانده 1,978,750,309
        1405/5/1
        11:26
    """.trimIndent()

    private val SAMAN_OUT = """
        بانك سامان
        برداشت مبلغ 1,500,000,000 انتقال وجه
        از  829-800-1092308-1
        مانده 460,725,309
        1405/5/3
        21:59:27
    """.trimIndent()

    private val BLU_IN = """
        بلو
        واریز پول
        سیدسهیل عزیز، 1,000,000,000 ریال به حساب شما نشست.
        موجودی: 1,863,578,773 ریال
        ۱۹:۵۸
        ۱۴۰۵.۰۵.۰۳
    """.trimIndent()

    private val BLU_OUT = """
        بلو
        برداشت پول
        سیدسهیل عزیز، 25,000,000 ریال از حساب شما پرید.
        موجودی: 1,566,643,023 ریال
        ۱۶:۰۰
        ۱۴۰۵.۰۵.۰۴
    """.trimIndent()

    private val BLU_TRANSFER = """
        بلو
        انتقال پل
         سیدسهیل عزیز، 500,000,000 ریال از حساب شما پرید.
         موجودی: 1,007,033,963 ریال
        ۱۰:۰۴
        ۱۴۰۵.۰۵.۰۵
    """.trimIndent()

    // ───────────────── the stamp the bank printed ─────────────────

    /**
     * «زمان ثبت» is the bank's own stamp, and for three of the banks in the corpus that stamp is
     * two lines rather than one. Reading only the date meant the hour sat visible in «منبع» right
     * under a row that would not say it.
     */
    @Test
    fun `a time on its own line belongs to the date above or below it`() {
        // سامان writes the time under the date, بلو over it, and both are the bank's own stamp.
        assertEquals("1405/5/1 11:26", printedStampIn(SAMAN_IN))
        assertEquals("1405/5/3 21:59:27", printedStampIn(SAMAN_OUT))
        assertEquals("۱۴۰۵.۰۵.۰۵ ۱۰:۰۴", printedStampIn(BLU_TRANSFER))

        // Where the bank set the two together itself, its own separator stands untouched.
        assertEquals("05/08_13:37", printedStampIn("276.800.504939.1\n-30,000,000\n05/08_13:37"))

        // Only whitespace may stand between the two, so a colon from elsewhere in the message is
        // never mistaken for the time of the transaction.
        assertEquals("05/04/27", printedStampIn("ساعات کار: 08:00 تا 14:00\nمبلغ8,444,425\n05/04/27"))

        // A bare hour is not a stamp: most messages print no date at all, and answering «زمان ثبت»
        // with one would have the bank state a time it never stated.
        assertEquals("", printedStampIn("ملت\nبرداشت4,960,000\n11:26"))
    }

    // ───────────────── who sent it ─────────────────

    @Test
    fun `the same sender matches in every form the network writes it`() {
        // Android reports the sender as +98…, 98… or 0… depending on the network and the SIM,
        // and comparing the strings would make those three different banks.
        for (form in listOf(
            "0999 992 0000", "09999920000", "+989999920000", "989999920000",
            "9999920000", "0999-992-0000", "۰۹۹۹۹۹۲۰۰۰۰",
        )) {
            assertEquals("«$form» did not match Saman", Bank.SAMAN, bankOf(form))
        }
        assertEquals(Bank.BLU, bankOf("+989999987641"))
    }

    @Test
    fun `a bank is found from any of the numbers it sends from`() {
        assertEquals(Bank.BLU, bankOf("0999 998 7641"))
        assertEquals(Bank.KHAVARMIANEH, bankOf("20004861")) // خاورمیانه's second shortcode
        assertEquals(Bank.SAMAN, bankOf("+989999920000"))
        assertEquals(Bank.REFAH, bankOf("100031"))
        assertEquals(Bank.REFAH, bankOf("100032"))
        assertEquals(Bank.BLU, bankOf("90000258"))
        assertEquals(Bank.KHAVARMIANEH, bankOf("+9820004861"))
        assertEquals(Bank.BLU, bankOf("+9890000258"))
        assertEquals(Bank.BLU, bankOf("98300087641"))
        assertEquals(Bank.SAMAN, bankOf("+989820000"))
        assertEquals(Bank.SAMAN, bankOf("9820000"))
        assertEquals(Bank.KHAVARMIANEH, bankOf("+989820004860"))
        // Melli sends from a card prefix and from a mobile line, and that line is one digit from
        // Saderat's — the three forms of each fold onto its own key, never onto its neighbour's.
        assertEquals(Bank.MELLI, bankOf("6037"))
        assertEquals(Bank.MELLI, bankOf("09830009417"))
        assertEquals(Bank.MELLI, bankOf("+98 983 000 9417"))
        assertEquals(Bank.MELLI, bankOf("9830009417"))
        assertEquals(Bank.SADERAT, bankOf("09830009419"))
        // A shortcode is exactly itself. Nothing is folded into it and nothing is trimmed off
        // it — one digit out, or a country code bolted on, is a different sender. If a carrier
        // ever does deliver one in an unexpected shape it becomes a suggestion card, which is
        // a better answer than matching loosely and letting a stranger in.
        assertNull(bankOf("2000486"))
        assertNull(bankOf("200048610"))
        assertNull(bankOf("9000025"))
        assertNull(bankOf("+989126271948"))
    }

    @Test
    fun `Dima uses two reported Mellat senders`() {
        for (sender in listOf("+9815560001", "+98500092000", "+۹۸ ۱۵۵۶ ۰۰۰۱", "98 5000 92000")) {
            assertEquals(sender, Bank.MELLAT, bankOf(sender))
        }
        for (sender in listOf("+9815560002", "+98500092001", "15560001", "500092000")) {
            assertNull(sender, bankOf(sender))
        }
    }

    @Test
    fun `ayandeh senders are not trusted as another bank`() {
        assertNull(bankOf("AyandehBank"))
        assertNull(bankOf("+98700745"))
        assertTrue(isIgnoredBankSms("AyandehBank", "مانده 5,000,000 ریال"))
        assertTrue(isIgnoredBankSms("+98700745", "مانده 5,000,000 ریال"))
        assertTrue(isIgnoredBankSms("unknown", "بانک آينده\nمانده 5,000,000 ریال"))
    }

    @Test
    fun `the last stated balance wins however many messages came before it`() {
        // Her real Saman thread: the final message states مانده 460,725,309 ریال, so the
        // balance is 46,072,530.9 تومان no matter what the earlier ones did. A stale figure
        // survived only because the messages were never re-read, not because the maths drifted.
        val thread = listOf(
            "بانك سامان\nواريز مبلغ  300,000,000ريال\nبه  829-800-1092308-1\nمانده 1,978,750,309",
            "بانك سامان\nبرداشت مبلغ 108,338,130 انتقال وجه\nاز  829-800-1092308-1\nمانده 1,978,750,309",
            "بانك سامان\nبرداشت مبلغ 5,000,000 ازخود پرداز\nاز  829-800-1092308-1\nمانده 1,960,750,309",
            SAMAN_OUT,   // مانده 460,725,309
        )
        var accounts = listOf<BankAccount>()
        for ((i, body) in thread.withIndex()) {
            accounts = applyBankSms(accounts, parseBankSms(SAMAN_NUM, body, i.toLong())!!)
        }
        assertEquals(1, accounts.size)
        assertEquals(46_072_530.9, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `a number she confirmed herself reads exactly like a built-in one`() {
        val extra = extraLookup(mapOf("KHAVARMIANEH" to listOf("2000 4001")))
        assertNull(bankOf("20004001"))
        assertEquals(Bank.KHAVARMIANEH, bankOf("20004001", extra))
        // A shortcode is exactly itself: no country code bolted on, nothing trimmed off.
        assertNull(bankOf("+9820004001", extra))
        assertNull(bankOf("4001", extra))
        val m = parseBankSms(
            "20004001",
            "بانک خاورمیانه برداشت وجه از خودپرداز\n-5,025,000\nمانده 338,185,038",
            1L,
            extra,
        )!!
        assertEquals(Bank.KHAVARMIANEH, m.bank)
        assertEquals(33_818_503.8, m.balance!!, 0.01)
        // A bank name the enum no longer has is skipped, never crashed on.
        assertTrue(extraLookup(mapOf("NOPE" to listOf("123456"))).isEmpty())
    }

    @Test
    fun `the picker offers unknown senders whose messages would be read, newest first`() {
        // She names the bank herself: nothing is guessed from the body's wording.
        val recent = listOf(
            RawSms("20004001", "بانک خاورمیانه\nبرداشت وجه از خودپرداز\n-5,025,000\nمانده **********", 9),
            RawSms("+989121234567", "سلام قربونت برم", 8),                         // nothing to read
            RawSms("10001", "رمز پویا: 48213\nمبلغ: 1,500,000 ریال", 7),            // a code, declined
            RawSms("B.Pasargad", "-30,000,000\nمانده: 33,916,067", 6),             // built in already
            RawSms("98700799", "پايانه فروش: 4,100,000- حساب: 27007 مانده:28,103,090", 5),
            RawSms("20004001", "بانک خاورمیانه\n+6,000,000\nمانده **********", 4),   // offered once
            RawSms("AyandehBank", "مانده 5,000,000 ریال", 3),                       // ignored on purpose
            RawSms("MEB2024", "واریز 2,000,000 ریال\nمانده 9,000,000 ریال", 2),      // she added it
        )
        val offered = senderCandidates(recent, extraLookup(mapOf("KHAVARMIANEH" to listOf("MEB2024"))))
        assertEquals(listOf("20004001", "98700799"), offered.map { it.sender })
        assertEquals(9L, offered[0].at)   // its newest message, not the older one
        assertTrue(Bank.OTHER !in PICKABLE_BANKS && Bank.AYANDEH !in PICKABLE_BANKS)
    }

    @Test
    fun `parsian's lettered header matches whatever case it arrives in`() {
        // No sample message for پارسیان yet, so only the gate is claimed here: messages from
        // this header reach the parser at all. Whether its body shape reads is untested until
        // a real one turns up.
        assertEquals(Bank.PARSIAN, bankOf("PARSIANBANK"))
        assertEquals(Bank.PARSIAN, bankOf("ParsianBank"))
        assertNull(bankOf("Parsian Bank"))   // a different header, not a spacing variant
    }

    @Test
    fun `refah's lettered header is built in and matches like a number`() {
        // Refah really does send from "Refah Bank" — a name, not a number. The whole header
        // is the identity: case and the spacing between the words are the carrier's noise,
        // but a different name, or the words run together, is a different sender.
        assertEquals(Bank.REFAH, bankOf("Refah Bank"))
        assertEquals(Bank.REFAH, bankOf("REFAH BANK"))
        assertEquals(Bank.REFAH, bankOf(" refah  bank "))
        assertEquals(Bank.REFAH, bankOf("Refah\u00A0Bank"))   // carriers send NBSP too
        assertEquals(Bank.REFAH, bankOf("RefahBank"))   // listed separately; not a fold
        assertEquals(Bank.REFAH, bankOf("refahbank"))
        assertNull(bankOf("Refah"))
        val m = parseBankSms("Refah Bank", "بانک رفاه\nواریز مبلغ 5,000,000 ریال\nمانده 80,000,000 ریال", 1L)!!
        assertEquals(Bank.REFAH, m.bank)
        assertEquals(8_000_000.0, m.balance!!, 0.01)
    }

    @Test
    fun `pasargad's lettered header and bare-figure message read to the stated remainder`() {
        assertEquals(Bank.PASARGAD, bankOf("B.Pasargad"))
        assertEquals(Bank.PASARGAD, bankOf(" b.pasargad "))   // case and spacing forgiven
        assertNull(bankOf("Pasargad"))                        // a different header entirely
        // Real message, shape and all: a dotted account number, a bare minus figure with no
        // direction word but its own sign, a date with underscores, and a مانده that names no unit.
        val body = """
            276.800.504939.1
            -30,000,000
            05/08_13:37
            مانده: 33,916,067
        """.trimIndent()
        val m = parseBankSms("B.Pasargad", body, 1L)!!
        assertEquals(Bank.PASARGAD, m.bank)
        assertEquals(3_391_606.7, m.balance!!, 0.01)   // no unit anywhere reads as Rial
        assertEquals(-3_000_000.0, m.delta!!, 0.01)   // the sign is the direction
        assertTrue(!m.inferred)
        // The مانده still wins over the delta: the balance is what the bank stated.
        val accounts = applyBankSms(emptyList(), m)
        assertTrue(accounts.single().trusted)
        assertEquals(3_391_606.7, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `pasargad's fee message states its remainder as موجودی in rial`() {
        // A different shape from the one above: موجودی rather than مانده, a dotted account
        // number, and both figures naming ریال outright.
        val body = "*بانك ياساركاد* كارمزد پيامك بانكي 6 ماهه دوم سال 1400 برداشت از: " +
            "1503.8000.11222610.1 مبلغ: 75,000 ريال 00/12/17_16:43 موجودي: 154,874 ريال"
        val m = parseBankSms("B.Pasargad", body, 1L)!!
        assertEquals(Bank.PASARGAD, m.bank)
        assertEquals(-7_500.0, m.delta!!, 0.01)      // برداشت/کارمزد both say which way
        assertEquals(15_487.4, m.balance!!, 0.01)
        assertTrue(!m.inferred)
    }

    @Test
    fun `saderat's shortcodes and bare-figure messages read to the stated remainder`() {
        assertEquals(Bank.SADERAT, bankOf("+98 9870 0719"))
        assertEquals(Bank.SADERAT, bankOf("98700719"))       // same shortcode, no country code
        assertEquals(Bank.SADERAT, bankOf("09830009419"))    // and +98… 98… 0… are one line
        assertEquals(Bank.SADERAT, bankOf("BankSaderat"))
        assertNull(bankOf("Saderat"))

        // Direction is a +/- glued to the back of the figure rather than a word, and it says which
        // way the money went as surely as خاورمیانه's sign in front does. The مانده it prints is
        // still what the balance comes from.
        val deposit = parseBankSms("98700719", "پايا: 1,479,680+ حساب: 27007 مانده: 32,203,090 0503 - 13:04", 1L)!!
        assertEquals(3_220_309.0, deposit.balance!!, 0.01)   // no unit anywhere reads as Rial
        assertEquals(147_968.0, deposit.delta!!, 0.01)
        assertTrue(!deposit.inferred)

        val purchase = parseBankSms("BankSaderat", "پايانه فروش: 4,100,000- حساب: 27007 مانده:28,103,090 0503 - 17:06", 2L)!!
        assertEquals(2_810_309.0, purchase.balance!!, 0.01)
        assertEquals(-410_000.0, purchase.delta!!, 0.01)

        val accounts = applyBankSms(applyBankSms(emptyList(), deposit), purchase)
        assertTrue(accounts.single().trusted)
        assertEquals(2_810_309.0, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `eghtesad novin's lettered header and real withdrawal message are read`() {
        val body = """
            برداشت: 126-800-1026659-1
            -3,100,000ريال
            مانده:2,271,325,358ريال
            5/8-10:04
            مرکزآواي نوين:02162740
        """.trimIndent()

        assertEquals(Bank.EGHTESAD_NOVIN, bankOf("ENBank"))
        assertEquals(Bank.EGHTESAD_NOVIN, bankOf(" enbank "))
        val message = parseBankSms("ENBank", body, 1L)!!
        assertEquals(Bank.EGHTESAD_NOVIN, message.bank)
        assertEquals("126-800-1026659-1", message.mask)
        assertEquals(-310_000.0, message.delta!!, 0.01)
        assertEquals(227_132_535.8, message.balance!!, 0.01)
        assertTrue(!message.inferred)
        val account = applyBankSms(emptyList(), message).single()
        assertTrue(account.trusted)
        assertEquals("ENBank", account.sender)
    }

    @Test
    fun `a blu box move goes the way the money left, not the way نشست says`() {
        // Blu's wording for a box move, not yet a message off a real phone — the corpus takes one
        // when it turns up. A box is her own money set aside inside Blu: into one is out of the
        // account, back out of one is in, and classify() files both as transfers.
        val intoBox = parseBankSms(
            "90000258",
            "بلو\nمبلغ 5,000,000 ریال از حساب در باکس «سفر» نشست.\nموجودی: 95,000,000 ریال",
            1L,
        )!!
        assertEquals(-500_000.0, intoBox.delta!!, 0.01)
        assertEquals(5_000_000L, intoBox.amountRial)
        assertEquals(9_500_000.0, intoBox.balance!!, 0.01)
        assertEquals(Channel.BOX, intoBox.channel)

        val outOfBox = parseBankSms(
            "90000258",
            "بلو\nمبلغ 2,000,000 ریال از باکس «سفر» به حساب شما نشست.\nموجودی: 97,000,000 ریال",
            2L,
        )!!
        assertEquals(200_000.0, outOfBox.delta!!, 0.01)
        assertEquals(Channel.BOX, outOfBox.channel)

        // A purchase that rounds up into a box is still a purchase, at the price paid — filed as
        // a box move it would vanish from spending.
        val roundUp = parseBankSms(
            "90000258",
            "بلو\nخرید\n1,230,000 ریال از حساب شما پرید. 70,000 ریال هم رند شد و به باکس رفت.\nموجودی: 93,700,000 ریال",
            3L,
        )!!
        assertEquals(-123_000.0, roundUp.delta!!, 0.01)
        assertEquals(Channel.POS, roundUp.channel)
    }

    @Test
    fun `a lettered sender id she confirmed matches like a number`() {
        // Banks really do send from IDs like SAMANBANK. Reducing a sender to its digits
        // reduced those to nothing, so confirming one changed nothing — the silent kind of
        // broken, since the tap "worked" and the balance stayed frozen.
        val extra = extraLookup(mapOf("SAMAN" to listOf("SAMANBANK")))
        assertNull(bankOf("SAMANBANK"))
        assertEquals(Bank.SAMAN, bankOf("SAMANBANK", extra))
        assertEquals(Bank.SAMAN, bankOf("  samanbank ", extra))   // case and spacing forgiven
        assertNull(bankOf("OTHERBANK", extra))
        assertNull(bankOf("", extra))
        val m = parseBankSms("SAMANBANK", SAMAN_OUT, 1L, extra)!!
        assertEquals(46_072_530.9, m.balance!!, 0.01)
    }

    @Test
    fun `a header cannot wear a shortcode it merely contains`() {
        // "Tel100031" reduced to digits is Refah's shortcode. Reading it would let a sender
        // that is neither built in nor confirmed overwrite her Refah balance.
        assertNull(bankOf("Tel100031"))
        assertNull(bankOf("X20004861"))
        assertNull(bankOf("A90000258"))
        assertNull(parseBankSms("Tel100031", "مانده حساب: 500,000,000 ریال", 1L))
        // …and confirming a mixed header grants that header alone, not its digit tail.
        val extra = extraLookup(mapOf("KHAVARMIANEH" to listOf("MEB2024")))
        assertEquals(Bank.KHAVARMIANEH, bankOf("MEB2024", extra))
        assertNull(bankOf("Foroosh2024", extra))
        assertNull(bankOf("2024", extra))
        // A mobile line she confirms is one sender however the network writes it, and nothing
        // sharing its tail rides along.
        val line = extraLookup(mapOf("SAMAN" to listOf("0912 345 6789")))
        assertEquals(Bank.SAMAN, bankOf("+989123456789", line))
        assertEquals(Bank.SAMAN, bankOf("09123456789", line))
        assertEquals(Bank.SAMAN, bankOf("9123456789", line))
        assertNull(bankOf("3456789", line))
        assertNull(bankOf("989123456789123", line))
    }

    @Test
    fun `every sender number belongs to exactly one bank`() {
        // The lookup is built with toMap(), so two banks sharing a number would silently
        // resolve to whichever was declared last — and a number written with no digits at all
        // would key on "", which every alphanumeric sender in her inbox also keys on. This is
        // the check that keeps "adding a bank is one line" safe to keep doing.
        val keyed = Bank.entries.flatMap { b -> b.numbers.map { senderKey(it) to b } }
        assertEquals(keyed.size, keyed.map { it.first }.distinct().size)
        assertTrue(keyed.none { it.first.isBlank() })
    }

    @Test
    fun `everything else in her inbox is not read at all`() {
        // This is the whole point of matching on the number: no one-time code, no advert, no
        // message from her family can reach a function that moves money, whatever it says.
        assertNull(bankOf("+989121234567"))
        assertNull(bankOf("SAMANBANK"))          // the bank's name is not the bank's number
        assertNull(bankOf(""))
        // Not even a message that reads exactly like a real one.
        assertNull(parseBankSms("+989121234567", SAMAN_IN, 1L))
        assertNull(parseBankSms("10001", "بانک سامان واریز 500,000,000 ریال مانده 900,000,000", 1L))
    }

    @Test
    fun `an advert from the bank's own number is not a one-toman spend`() {
        // The sender gate cannot help here — the bank really did send it. What made an advert a
        // spend was a direction word and the first digits after it, and «۱ میلیون» is a «۱» with
        // «تومان» near enough behind it to be read as its unit, so it arrived in the deck as a
        // purchase of one Toman with a category grid under it.
        assertNull(parseBankSms(BLU_NUM, "بلو\nبا خرید از فروشگاه‌های طرف قرارداد تا ۱ میلیون تومان تخفیف بگیر!", 1L))
        assertNull(parseBankSms(BLU_NUM, "بلو\nقبض‌هاتو با بلو پرداخت کن و ۲ هزار تومان هدیه بگیر", 2L))
        assertNull(parseBankSms(BLU_NUM, "بلو\nانتقال وجه بین‌بانکی حالا ۰ تومان کارمزد داره", 3L))
        // And the real ones are untouched: a bank prints the whole figure, never the word, so
        // every amount it has ever sent is orders of magnitude over the floor.
        assertEquals(-2_500_000.0, parseBankSms(BLU_NUM, BLU_OUT, 4L)!!.delta!!, 0.01)
        assertEquals(100_000_000.0, parseBankSms(BLU_NUM, BLU_IN, 5L)!!.delta!!, 0.01)
    }

    @Test
    fun `a real saman message reads as arabic letters, no space before the unit, and all`() {
        val m = parseBankSms(SAMAN_NUM, SAMAN_IN, 1L)!!
        assertEquals(Bank.SAMAN, m.bank)          // "بانك" with the Arabic kaf
        assertEquals(30_000_000.0, m.delta!!, 0.01)   // 300,000,000ريال, no space
        assertEquals(197_875_030.9, m.balance!!, 0.01) // مانده, which carries no unit of its own
        assertEquals("829-800-1092308-1", m.mask)  // the account, not the 1405/5/1 date
        assertTrue(!m.inferred)

        val out = parseBankSms(SAMAN_NUM, SAMAN_OUT, 2L)!!
        assertEquals(-150_000_000.0, out.delta!!, 0.01)
        assertEquals(46_072_530.9, out.balance!!, 0.01)
        // Same account both ways, so the two fold into one balance rather than two.
        assertEquals(m.mask, out.mask)
    }

    @Test
    fun `a real blu message reads without any مبلغ label to hang the amount on`() {
        val inb = parseBankSms(BLU_NUM, BLU_IN, 1L)!!
        assertEquals(Bank.BLU, inb.bank)
        assertEquals(100_000_000.0, inb.delta!!, 0.01)   // "…نشست", no مبلغ anywhere
        assertEquals(186_357_877.3, inb.balance!!, 0.01) // موجودی, not مانده
        assertTrue(!inb.inferred)

        val out = parseBankSms(BLU_NUM, BLU_OUT, 2L)!!
        assertEquals(-2_500_000.0, out.delta!!, 0.01)
        assertEquals(156_664_302.3, out.balance!!, 0.01)
    }

    @Test
    fun `blu's mistyped transfer still moves the money the right way`() {
        // The message says "انتقال پل" — a typo for پول, and not "انتقال وجه" either. The
        // direction has to come from Blu's own "از حساب شما پرید" instead.
        val m = parseBankSms(BLU_NUM, BLU_TRANSFER, 3L)!!
        assertEquals(Bank.BLU, m.bank)
        assertEquals(-50_000_000.0, m.delta!!, 0.01)
        assertEquals(100_703_396.3, m.balance!!, 0.01)
    }

    @Test
    fun `the real messages fold into one balance per bank, at the bank's own figure`() {
        val thread = listOf(
            SAMAN_NUM to SAMAN_IN, SAMAN_NUM to SAMAN_OUT,
            BLU_NUM to BLU_IN, BLU_NUM to BLU_OUT, BLU_NUM to BLU_TRANSFER,
        )
        var accounts = listOf<BankAccount>()
        for ((i, m) in thread.withIndex()) {
            accounts = applyBankSms(accounts, parseBankSms(m.first, m.second, i.toLong())!!)
        }
        assertEquals(2, accounts.size)
        // Whatever the transactions were, each balance is the last figure its bank stated.
        assertEquals(46_072_530.9, accounts.first { it.bank == Bank.SAMAN.name }.balance, 0.01)
        assertEquals(100_703_396.3, accounts.first { it.bank == Bank.BLU.name }.balance, 0.01)
        assertTrue(accounts.all { it.trusted })
        assertEquals(146_775_927.2, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `two accounts at one bank keep a balance each, and a message naming neither goes to the last`() {
        val mellat = "Bank Mellat"
        // What a phone held before this build: both accounts as one row under the bank's name.
        var accounts = listOf(BankAccount(Bank.MELLAT.name, balance = 1_000_000.0, updatedAt = 1L, anchored = true))
        accounts = foldBankSms(accounts, parseBankSms(mellat, "حساب7591126460\nبرداشت500,000,000\nمانده140,285,187", 2L)!!, 10L)
        accounts = foldBankSms(accounts, parseBankSms(mellat, "حساب9750457\nبرداشت4,960,000\nمانده1,990,880,025", 3L)!!, 10L)
        // The row she had keeps the bank's own name — and with it every figure and switch she set.
        assertEquals(listOf("MELLAT" to "6460", "MELLAT:0457" to "0457"), accounts.map { it.key to it.number })
        assertEquals(14_028_518.7 + 199_088_002.5, bankTotal(accounts, emptySet()), 0.01)

        accounts = foldBankSms(accounts, parseBankSms(mellat, "برداشت1,000,000\nمانده1,989,880,025", 4L)!!, 10L)
        assertEquals(198_988_002.5, accounts.single { it.key == "MELLAT:0457" }.balance, 0.01)
        assertEquals(14_028_518.7, accounts.single { it.key == "MELLAT" }.balance, 0.01)
        // The store collapses what it reads and writes by account, so the second one survives it.
        assertEquals(accounts, collapseAccounts(accounts))
    }

    @Test
    fun `a card a bank names with no «حساب» is an account of its own`() {
        val saderat = "98700719"
        // What 1.4.6 left on the phone: the card's alerts folded onto «حساب:84007», holding the card's مانده.
        var accounts = listOf(
            BankAccount(Bank.SADERAT.name, balance = 3_982_913.5, updatedAt = 1L, anchored = true, number = "4007"),
        )
        accounts = foldBankSms(accounts, parseBankSms(saderat, "کارت:5915\nخرید شتابي:4,190,000\nمانده:35,639,135", 2L)!!, 10L)
        accounts = foldBankSms(accounts, parseBankSms(saderat, "انتقال: 100,000,000+\nحساب:84007\nمانده:300,347,667", 3L)!!, 10L)
        assertEquals(
            listOf("SADERAT" to "4007", "SADERAT:card5915" to "card5915"),
            accounts.map { it.key to it.number }.sortedBy { it.first },
        )
        assertEquals(30_034_766.7 + 3_563_913.5, bankTotal(accounts, emptySet()), 0.01)
        assertEquals(listOf("حساب ۴۰۰۷", "کارت ۵۹۱۵"), listOf(accountLabel("4007"), accountLabel("card5915")))
    }

    @Test
    fun `a card's number is read from the line below for a بن کارت alone, and only four digits standing alone`() {
        assertEquals("card6585", cardNoIn("خرید با بن کارت\n6585\nمبلغ 8,300,000"))
        assertEquals("card6585", cardNoIn("خرید با بنکارت:\r\n ۶۵۸۵ \r\nمبلغ 8,300,000"))
        assertEquals("card6585", cardNoIn("خرید با بن کارت 6585\nمبلغ 8,300,000"))
        for (other in listOf(
            "خرید با کارت\n6585\nمبلغ 8,300,000", // may be the card of an account shown already
            "خرید با بن کارت\n8,300,000", "خرید با بن کارت\n8300000", "خرید با بن کارت\n1405/10/3-8:36",
            "خرید با بن کارت\n5000 ریال", "انتقال به بن کارت\n6585",
        )) assertEquals(other, "", cardNoIn(other))
    }

    private fun sepah(no: String, mande: String, at: Long) =
        parseBankSms("SEPAH BANK", "برداشت: 1,000,000\n$no\nمانده: $mande", at)!!

    @Test
    fun `a bank's fourth account is not its third, whatever words label it or digits end it`() {
        val three = listOf("حساب:1023300181111", "حساب:1023300182222", "حساب:1023300183333")
        for (fourth in listOf("حساب قرض‌الحسنه 1023300184444", "حساب:7770000003333")) {
            var accounts = emptyList<BankAccount>()
            for ((i, no) in (three + fourth).withIndex()) accounts = foldBankSms(accounts, sepah(no, "${i + 1}0,000,000", i + 1L), 100L)
            assertEquals(listOf(1_000_000.0, 2_000_000.0, 3_000_000.0, 4_000_000.0), accounts.map { it.balance })
            assertEquals(4, accounts.map { it.key }.distinct().size)
            // Told apart on the sheet as well as in the total.
            assertEquals(4, accounts.map { accountLabel(it.number) }.distinct().size)

            // Each goes on being itself, and the store keeps all four.
            accounts = foldBankSms(accounts, sepah(three[2], "35,000,000", 5L), 100L)
            accounts = foldBankSms(accounts, sepah(fourth, "45,000,000", 6L), 100L)
            assertEquals(listOf(1_000_000.0, 2_000_000.0, 3_500_000.0, 4_500_000.0), accounts.map { it.balance }.sorted())
            assertEquals(accounts, collapseAccounts(accounts))
        }
    }

    @Test
    fun `one number printed whole, with zeros in front and by its tail is one account`() {
        var accounts = emptyList<BankAccount>()
        val forms = listOf("حساب:***2234", "حساب:1023300182234", "حساب:0001023300182234", "حساب:1023-300-182234", "حساب:2234")
        for ((i, no) in forms.withIndex()) accounts = foldBankSms(accounts, sepah(no, "${i + 1}0,000,000", i + 1L), 100L)
        assertEquals(listOf("SEPAH" to 5_000_000.0), accounts.map { it.key to it.balance })
        assertEquals("حساب ۲۲۳۴", accountLabel(accounts.single().number))
    }

    // ─────────────────── reading the body ───────────────────
    // Shaped like the real messages but shortened. The senders are real, because nothing is
    // read without one.

    private fun sms(body: String, at: Long = 1_000L, from: String = "0999 992 0000") =
        parseBankSms(from, body, at)

    /** A bank-stated مانده alone, built directly so the figure is exact. Toman, like the fold. */
    private fun stated(balanceToman: Double, at: Long, bank: Bank = Bank.SAMAN) =
        BankSms(bank, SAMAN_NUM, "", delta = null, balance = balanceToman, at = at, inferred = false)

    @Test
    fun `a rial amount is never read as toman`() {
        // The tenfold error. 5,000,000 ریال is 500,000 تومان and nothing else.
        val m = sms("بانک سامان\nبرداشت: 5,000,000 ریال\nمانده: 12,000,000 ریال")!!
        assertEquals(Bank.SAMAN, m.bank)
        assertEquals(-500_000.0, m.delta!!, 0.01)
        assertEquals(1_200_000.0, m.balance!!, 0.01)
        assertTrue(!m.inferred)
        // Stated in Toman, it is taken at face value.
        val t = sms("واریز مبلغ 250,000 تومان\nمانده 3,000,000 تومان", from = BLU_NUM)!!
        assertEquals(Bank.BLU, t.bank)
        assertEquals(250_000.0, t.delta!!, 0.01)
    }

    @Test
    fun `a body naming both units reads each figure in the unit printed beside it`() {
        // The tenfold error, arriving by the back door: deciding the unit once for the whole
        // message meant one "معادل … تومان" aside made every ریال figure in it ten times bigger.
        val m = sms("واریز مبلغ 300,000,000 ریال (معادل 30,000,000 تومان)\nمانده 1,978,750,309 ریال")!!
        assertEquals(30_000_000.0, m.delta!!, 0.01)
        assertEquals(197_875_030.9, m.balance!!, 0.01)
        // …and a fee quoted in Toman does not lift the Rial balance beside it either.
        val f = sms("برداشت مبلغ 5,000,000 ریال\nمانده 200,000,000 ریال\nکارمزد 500 تومان")!!
        assertEquals(-500_000.0, f.delta!!, 0.01)
        assertEquals(20_000_000.0, f.balance!!, 0.01)
    }

    @Test
    fun `a toman in an advert does not make a bare-rial message toman`() {
        // پاسارگاد, رسالت and صادرات print bare Rial; the advert's «۲۰۰ میلیون تومان» under it is prose.
        val m = sms("برداشت 5,000,000\nمانده 20,000,000\nبا همراه‌بانک تا ۲۰۰ میلیون تومان جایزه ببرید")!!
        assertEquals(-500_000.0, m.delta!!, 0.01)
        assertEquals(2_000_000.0, m.balance!!, 0.01)
        // A money figure printed in تومان still speaks for the bare ones beside it.
        assertEquals(20_000_000.0, sms("برداشت 5,000,000 تومان\nمانده 20,000,000")!!.balance!!, 0.01)
    }

    @Test
    fun `an account number between the label and the figure is not the figure`() {
        // "مانده حساب 829-800-1092308-1 : 50,000,000 ریال" — the first digits after the label
        // are the account, and reading them as the balance turned 5 million into 82 Toman.
        val m = sms("برداشت 5,000,000 ریال\nمانده حساب 829-800-1092308-1 : 50,000,000 ریال")!!
        assertEquals(5_000_000.0, m.balance!!, 0.01)
        assertEquals("829-800-1092308-1", m.mask)
        // A masked card number is skipped the same way.
        val c = sms("موجودی کارت 6037-9911-1234-5678 مبلغ 5,000,000 ریال")!!
        assertEquals(500_000.0, c.balance!!, 0.01)
    }

    @Test
    fun `khavarmianeh writes its withdrawals as a bare minus figure`() {
        // Real message. There is no مبلغ label, the amount is a bare "-5,025,000" on its own
        // line, and the account number sits between it and the مانده. Reading the minus sign as
        // an identifier dash skipped the amount and took "020" out of that number instead —
        // harmless here because the مانده wins, and a silent nonsense in any message without one.
        val body = """
            بانک خاورمیانه
            برداشت وجه از خودپرداز
            -5,025,000
            020/000016703
            مانده 338,185,038
            05/03
            15:39
        """.trimIndent()
        val m = parseBankSms("+9820004861", body, 1L)!!
        assertEquals(Bank.KHAVARMIANEH, m.bank)
        assertEquals(33_818_503.8, m.balance!!, 0.01)   // 338,185,038 ریال
        assertEquals(-502_500.0, m.delta!!, 0.01)       // 5,025,000 ریال, out
        assertTrue(!m.inferred)
        // The slashed line is the account, on every message alike — never a reference, or two
        // equal payments in one week settle as a duplicate and one is hidden.
        assertEquals("", m.refNo)
        // The balance is what is stored, and it is the figure her bank app shows.
        val accounts = applyBankSms(emptyList(), m)
        assertEquals(33_818_503.8, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `resalat's sign is the only direction it states`() {
        // رسالت writes no واریز and no برداشت — just a signed amount on its own line. The sign
        // is the direction; the مانده still replaces what we hold outright.
        val body = """
            10.7488478.1
            -1,000,000,000
            05/03_15:14
            مانده: 2,807,813
        """.trimIndent()
        val m = parseBankSms("ResalatBank", body, 1L)!!
        assertEquals(Bank.RESALAT, m.bank)
        assertEquals(280_781.3, m.balance!!, 0.01)   // 2,807,813 ریال — no unit printed
        assertEquals(-100_000_000.0, m.delta!!, 0.01)   // 1,000,000,000 ریال, out
        assertTrue(!m.inferred)
        val accounts = applyBankSms(emptyList(), m)
        assertEquals(280_781.3, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `mellat labels every line and prints no unit at all`() {
        // ملت glues its figures straight onto the label — "برداشت500,000,000" — and names
        // neither ریال nor تومان anywhere, so both figures fall back to ریال.
        val body = """
            حساب7591126460
            برداشت500,000,000
            مانده140,285,187
            05/05/11-11:52
        """.trimIndent()
        val m = parseBankSms("Bank Mellat", body, 1L)!!
        assertEquals(Bank.MELLAT, m.bank)
        assertEquals(14_028_518.7, m.balance!!, 0.01)   // 140,285,187 ریال
        assertEquals(-50_000_000.0, m.delta!!, 0.01)    // 500,000,000 ریال, out
        assertTrue(!m.inferred)
        // The date on the last line is digits and a dash; it is not an account number.
        assertEquals("", m.mask)
        val accounts = applyBankSms(emptyList(), m)
        assertEquals(14_028_518.7, bankTotal(accounts, emptySet()), 0.01)
    }

    // The masked-tail search once rescanned a run of digits from each of its digits: 4 s on this.
    @Test(timeout = 2_000)
    fun `a long run of digits does not stall the masked-account search`() {
        val body = "برداشت مبلغ 500,000 ریال\nشماره پیگیری 771205\n" + "1".repeat(39_000) + "\n12****34"
        val m = parseBankSms("Bank Mellat", body, 1L)!!
        assertEquals("12****34", m.mask)
    }

    // The dashed-account search rescanned a run of digits. No mask here, so it runs.
    @Test(timeout = 2_000)
    fun `a long run of digits does not stall the dashed account search`() {
        val body = "برداشت مبلغ 500,000 ریال\n" + "1".repeat(39_000)
        val m = parseBankSms("Bank Mellat", body, 1L)!!
        assertEquals("", m.mask)
        assertEquals("", m.refNo)
    }

    @Test
    fun `a long figure is never cut in half by the search window`() {
        val m = sms("موجودی قابل برداشت حساب سپرده کوتاه مدت 1,978,750,309 ریال")!!
        assertEquals(197_875_030.9, m.balance!!, 0.01)
    }

    @Test
    fun `a dot is a thousands separator here, never a decimal point`() {
        // Rial has no fractions. Reading "500.000" as five hundred is the same figure a
        // thousand times too small.
        val m = sms("واریز مبلغ 500.000 ریال\nمانده 20.000.000 ریال")!!
        assertEquals(50_000.0, m.delta!!, 0.01)
        assertEquals(2_000_000.0, m.balance!!, 0.01)
    }

    @Test
    fun `a loan balance is debt, not money`() {
        // "مانده بدهی" is what she owes. Counting it as cash adds the size of her debt to her
        // wealth — wrong in the one direction this app must never be wrong in.
        val m = sms("قسط تسهیلات پرداخت مبلغ 3,000,000 ریال\nمانده بدهی 2,400,000,000 ریال")
        assertTrue("a loan balance must not become a balance", m?.balance == null)
        assertEquals(-300_000.0, m!!.delta!!, 0.01)
        // A loan advert on the line under a real balance is not that balance's qualifier.
        val advert = sms("برداشت مبلغ 1,000,000 ریال\nمانده 20,000,000\nوام فوری با اقساط کم")!!
        assertEquals(20_000_000L, advert.balanceRial)
    }

    @Test
    fun `a starred balance is none, and a date, a clock or an account number never is one`() {
        // The figure the stars stand for is unknown; the 07 of the date under them is not it.
        assertNull(sms("خرید مبلغ 1,000,000 ریال\nمانده **********\n07/01\n16:13")!!.balance)
        assertNull(sms("خرید مبلغ 1,000,000 ریال\nمانده ****\nکارمزد 5,000 ریال")!!.balance)
        assertNull(sms("برداشت مبلغ 1,000,000 ریال\nموجودی در تاریخ 1405/07/01 ساعت 10:30")!!.balance)
        assertEquals(500_000.0, sms("موجودی حساب 0101234567 : 5,000,000 ریال")!!.balance!!, 0.01)
        // A colon after the label is still the label's.
        assertEquals(500_000.0, sms("مانده:5,000,000")!!.balance!!, 0.01)
    }

    @Test
    fun `an overdrawn balance reads below zero, whichever side the bank signs it`() {
        val lead = sms("برداشت مبلغ 1,000,000 ریال\nمانده: -5,000,000 ریال")!!
        assertEquals(-500_000.0, lead.balance!!, 0.01)
        assertEquals(-5_000_000L, lead.balanceRial)
        assertEquals(-100_000.0, lead.delta!!, 0.01)
        assertEquals(-500_000.0, sms("برداشت مبلغ 1,000,000 ریال\nمانده:5,000,000-")!!.balance!!, 0.01)
    }

    @Test
    fun `an emptied account is allowed to read zero`() {
        var accounts = applyBankSms(emptyList(), sms("مانده 50,000,000 ریال", at = 1)!!)
        assertEquals(5_000_000.0, bankTotal(accounts, emptySet()), 0.01)
        accounts = applyBankSms(accounts, sms("برداشت 50,000,000 ریال\nمانده: 0 ریال", at = 2)!!)
        assertEquals(0.0, bankTotal(accounts, emptySet()), 0.01)
        assertTrue(accounts.single().anchored)   // still a stated balance, still counted
    }

    @Test
    fun `one account that a bank sometimes names and sometimes does not stays one account`() {
        // Saman prints the number on a transfer and leaves it off a card purchase. Keying on
        // the number alone forked that into two accounts and bankTotal added both.
        var accounts = applyBankSms(emptyList(), parseBankSms(SAMAN_NUM, SAMAN_IN, 1L)!!)
        accounts = applyBankSms(accounts, sms("خرید مبلغ 5,000,000 ریال\nمانده 1,973,750,309 ریال", at = 2)!!)
        assertEquals(1, accounts.size)
        assertEquals(197_375_030.9, bankTotal(accounts, emptySet()), 0.01)
        assertEquals("829-800-1092308-1", accounts.single().mask)  // the specific name is kept
    }

    @Test
    fun `a transaction older than the balance she typed in does not move it`() {
        var accounts = applyBankSms(emptyList(), sms("واریز 1,000,000 ریال", at = 1)!!)
        accounts = anchorAccount(accounts, accounts.single().key, 50_000_000.0, at = 10_000)
        // A message from before she told us the balance is already inside that figure.
        accounts = applyBankSms(accounts, sms("واریز 300,000,000 ریال", at = 500)!!)
        assertEquals(50_000_000.0, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `an amount with no unit anywhere is still read as rial`() {
        // Saman's own withdrawals name no unit at all. Flagging that would put a warning on
        // half her statement, and a warning that is always on is one she stops reading.
        val m = sms("واریز 10,000,000\nمانده 45,000,000")!!
        assertEquals(1_000_000.0, m.delta!!, 0.01)
        assertEquals(4_500_000.0, m.balance!!, 0.01)
        assertTrue(!m.inferred)
    }

    @Test
    fun `persian digits read the same as latin ones`() {
        val m = sms("واریز مبلغ ۱٬۲۰۰٬۰۰۰ ریال\nمانده ۸٬۰۰۰٬۰۰۰ ریال")!!
        assertEquals(120_000.0, m.delta!!, 0.01)
        assertEquals(800_000.0, m.balance!!, 0.01)
    }

    @Test
    fun `a message that does not say which way the money went states no delta`() {
        // Guessing a direction is how a deposit becomes a withdrawal.
        val m = sms("مانده حساب شما: 9,000,000 ریال")!!
        assertNull(m.delta)
        assertEquals(900_000.0, m.balance!!, 0.01)
        // …and something with no amount and no balance is not a transaction, even from a bank.
        assertNull(sms("رمز یکبار مصرف شما: 48213"))
    }

    @Test
    fun `a dynamic password names an amount and a purchase and is still not a spend`() {
        // Approving it is what produces the real debit, as a message of its own.
        assertNull(sms("بانک سامان\nرمز پویا: 48213967\nخرید مبلغ 1,250,000 ریال\nپذیرنده: فروشگاه اینترنتی"))
        assertNull(sms("رمز‌دوم پویا 512093\nمبلغ 3,000,000 ریال\nمهلت 2 دقیقه"))
        assertNull(sms("رمزپویا:771204 خرید به مبلغ 450,000 ریال"))
        // The «رمز» inside «کارمزد» is not one.
        assertEquals(-50_000.0, sms("کارمزد مبلغ 500,000 ریال")!!.delta!!, 0.01)
    }

    @Test
    fun `a code worded with «کد» is one too, but not a reference, and not beside a balance`() {
        assertNull(sms("کد تایید خرید: 482139\nمبلغ 1,250,000 ریال\nپذیرنده: فروشگاه اینترنتی"))
        assertNull(sms("کد یک‌بار مصرف شما 771204\nخرید به مبلغ 450,000 ریال"))
        // A transaction is full of codes that are not one-time: this is a reference, and money.
        assertEquals(-125_000.0, sms("خرید مبلغ 1,250,000 ریال\nکد پیگیری 123456")!!.delta!!, 0.01)
        // A debit that prints its authorisation code is still a debit when it states what the
        // account holds: dropping it at ingest would lose the balance for good.
        val debit = sms("خرید مبلغ 1,250,000 ریال\nکد تایید 482139\nمانده 8,000,000 ریال")!!
        assertEquals(-125_000.0, debit.delta!!, 0.01)
        assertEquals(800_000.0, debit.balance!!, 0.01)
    }

    @Test
    fun `a bare «رمز» beside a balance is a security footer, not a code`() {
        val body = "برداشت مبلغ 1,250,000 ریال\nمانده 8,000,000 ریال\nرمز خود را در اختیار دیگران قرار ندهید"
        assertEquals(-125_000.0, sms(body)!!.delta!!, 0.01)
        assertEquals(body, bodyToStore(body))
        // A code beside a balance keeps the money and loses its digits, never a card's.
        assertEquals(
            "مانده 8,000,000 ریال\nرمز ورود: ••••••\nرمز کارت ****1234",
            bodyToStore("مانده 8,000,000 ریال\nرمز ورود: 482139\nرمز کارت ****1234"),
        )
        // With no balance it is still a code, and «رمز پویا» is one whatever else it says.
        assertNull(sms("رمز یکبار مصرف شما: 48213\nخرید مبلغ 1,250,000 ریال"))
        assertNull(sms("رمز پویا: 482139\nخرید مبلغ 1,250,000 ریال\nمانده 8,000,000 ریال"))
    }

    @Test
    fun `a stated balance wins over accumulating, so a missed message self-corrects`() {
        var accounts = listOf<BankAccount>()
        accounts = applyBankSms(accounts, sms("واریز 1,000,000 ریال\nمانده 5,000,000 ریال", at = 1)!!)
        assertEquals(500_000.0, bankTotal(accounts, emptySet()), 0.01)
        // Pretend the next message never arrived. The one after it still puts her right.
        accounts = applyBankSms(accounts, sms("برداشت 2,000,000 ریال\nمانده 20,000,000 ریال", at = 3)!!)
        assertEquals(2_000_000.0, bankTotal(accounts, emptySet()), 0.01)
        assertTrue(accounts.single().trusted)
    }

    @Test
    fun `a balance built only from transactions is never counted, and never goes negative`() {
        // Adding up transactions from zero gives the change since we started reading, not the
        // account — so it is shown and flagged, but stays out of the total until she says what
        // the account really holds. Start on a withdrawal and the figure is below zero, which
        // counted would take money off her total that never existed.
        var accounts = applyBankSms(emptyList(), sms("برداشت 25,000,000 ریال", at = 1)!!)
        val acc = accounts.single()
        assertEquals(-2_500_000.0, acc.balance, 0.01)
        assertTrue(!acc.anchored)
        assertTrue(!acc.trusted)
        assertEquals(0.0, bankTotal(accounts, emptySet()), 0.01)

        accounts = anchorAccount(accounts, acc.key, 9_000_000.0, at = 5)
        assertTrue(accounts.single().trusted)
        assertEquals(9_000_000.0, bankTotal(accounts, emptySet()), 0.01)
        // …and transactions after that build on the real figure.
        accounts = applyBankSms(accounts, sms("برداشت 1,000,000 ریال", at = 6)!!)
        assertEquals(8_900_000.0, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `one unanchored account does not drag down the banks that are anchored`() {
        // Saman states a مانده and counts; Blu has only sent a purchase alert so far and does
        // not — the total must be Saman's alone, not Saman minus Blu's running deficit.
        var accounts = applyBankSms(emptyList(), sms("مانده 50,000,000 ریال", at = 1)!!)
        accounts = applyBankSms(accounts, sms("برداشت 9,000,000 ریال", at = 2, from = BLU_NUM)!!)
        assertEquals(2, accounts.size)                                   // both are still listed
        assertEquals(5_000_000.0, bankTotal(accounts, emptySet()), 0.01) // only one is counted
    }

    @Test
    fun `an older message never overwrites a newer balance`() {
        var accounts = applyBankSms(emptyList(), sms("واریز 1 ریال\nمانده 90,000,000 ریال", at = 500)!!)
        accounts = applyBankSms(accounts, sms("واریز 1 ریال\nمانده 10,000,000 ریال", at = 100)!!)
        assertEquals(9_000_000.0, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `one message stamped years ahead does not freeze the balance behind it`() {
        val now = 1_780_000_000_000L
        val years = 5 * 365 * DAY_MS
        // A restored row stamped in 2030 folds — its money is real — but at now, not in 2030…
        var accounts = foldBankSms(emptyList(), stated(5_000_000.0, at = now + years), now)
        assertEquals(now, accounts.single().updatedAt)
        // …so the next real message is newer than it, and lands.
        accounts = foldBankSms(accounts, stated(6_000_000.0, at = now + 60_000), now + 120_000)
        assertEquals(6_000_000.0, bankTotal(accounts, emptySet()), 0.01)
        // An account an earlier build already parked in 2030 is pulled back the same way.
        val parked = listOf(BankAccount("SAMAN", balance = 5_000_000.0, updatedAt = now + years, anchored = true))
        accounts = foldBankSms(parked, stated(7_000_000.0, at = now - 60_000), now)
        assertEquals(7_000_000.0, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `a second copy of a message that states no balance is not counted twice`() {
        // A carrier delivering it again stamps the copy afresh, so its content key is new.
        val purchase = BankSms(
            Bank.SAMAN, SAMAN_NUM, "", delta = -500_000.0, balance = null, at = 10, inferred = false, refNo = "771205",
        )
        var accounts = listOf(BankAccount("SAMAN", balance = 5_000_000.0, updatedAt = 1, anchored = true))
        accounts = foldBankSms(accounts, purchase)
        accounts = foldBankSms(accounts, purchase.copy(at = 70_000))
        assertEquals(4_500_000.0, bankTotal(accounts, emptySet()), 0.01)
        // Another reference is another purchase, however alike…
        accounts = foldBankSms(accounts, purchase.copy(at = 80_000, refNo = "771206"))
        assertEquals(4_000_000.0, bankTotal(accounts, emptySet()), 0.01)
        // …and past the window the same one is a new movement: a contract number reprinted next month.
        accounts = foldBankSms(accounts, purchase.copy(at = 10 + DUPLICATE_REFNO_WINDOW_MS + 1))
        assertEquals(3_500_000.0, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `the background share folds what the scan has not counted, and each message once`() {
        val start = listOf(BankAccount("SAMAN", balance = 5_000_000.0, updatedAt = 1, anchored = true))
        val counted = RawSms(SAMAN_NUM, "واریز 10,000,000 ریال", 100)
        val transfer = RawSms(SAMAN_NUM, "واریز 9,000,000 ریال", 200)
        val seen = setOf(smsKey(counted.from, counted.body, counted.at))
        // The scan already folded the first. The second is the transfer the family is waiting on,
        // and the inbox handing it back twice is still one transfer.
        val next = foldUnseen(start, seen, listOf(transfer, counted, transfer, RawSms("Hamrah", "سلام", 300)))
        assertEquals(5_900_000.0, bankTotal(next, emptySet()), 0.01)
        assertEquals(start, foldUnseen(start, seen, listOf(counted)))
    }

    // ────────── the fold's plausibility gate — the ledger's own rule, applied here too ──────────

    @Test
    fun `a figure past the ledger's plausibility bound contributes nothing`() {
        // PARSER_VERSION 2's decision, mirrored: dropped, never clamped — saturating still
        // invents money. 2e16 Toman is 2e17 Rial, far past MAX_PLAUSIBLE_RIAL.
        val start = applyBankSms(emptyList(), sms("مانده 50,000,000 ریال", at = 1)!!)
        assertEquals(start, foldBankSms(start, stated(2e16, at = 2)))
        // The delta path is clamped the same way: no account is invented from a garbled figure.
        val garbledDelta =
            BankSms(Bank.SAMAN, SAMAN_NUM, "", delta = 2e16, balance = null, at = 3, inferred = false)
        assertTrue(foldBankSms(emptyList(), garbledDelta).isEmpty())
        // One impossible figure poisons the whole message: the balance beside it is not trusted.
        val half =
            BankSms(Bank.SAMAN, SAMAN_NUM, "", delta = 2e16, balance = 5_000_000.0, at = 4, inferred = false)
        assertEquals(start, foldBankSms(start, half))
        // The bound itself is still money, exactly as the ledger reads it (inclusive).
        val atBound = foldBankSms(emptyList(), stated(MAX_PLAUSIBLE_RIAL / 10.0, at = 5))
        assertEquals(MAX_PLAUSIBLE_RIAL / 10.0, bankTotal(atBound, emptySet()), 0.01)
    }

    @Test
    fun `one message asserting a hundred-fold jump does not overwrite an anchored balance`() {
        // 5,000,000 Toman, anchored by the bank itself…
        var accounts = foldBankSms(emptyList(), sms("مانده 50,000,000 ریال", at = 1)!!)
        // …then a single message asserting 600,000,000 Toman: 120× and over 1e9 Rial. Likelier
        // a spoofed sender or a parse slip than a windfall, so it neither folds nor anchors.
        accounts = foldBankSms(accounts, stated(600_000_000.0, at = 2))
        assertEquals(5_000_000.0, bankTotal(accounts, emptySet()), 0.01)
        // The next message consistent with what the account holds wins normally.
        accounts = foldBankSms(accounts, stated(5_100_000.0, at = 3))
        assertEquals(5_100_000.0, bankTotal(accounts, emptySet()), 0.01)
        // And it settled the refused figure: one more lone jump is refused afresh.
        accounts = foldBankSms(accounts, stated(600_000_000.0, at = 4))
        assertEquals(5_100_000.0, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `a real windfall lands once the next stated balance agrees with it`() {
        // A one-million account, then a 300-million loan: 300×, refused the first time…
        var accounts = foldBankSms(emptyList(), stated(1_000_000.0, at = 1))
        accounts = foldBankSms(accounts, stated(301_000_000.0, at = 2))
        assertEquals(1_000_000.0, bankTotal(accounts, emptySet()), 0.01)
        // …a purchase that states no balance in between leaves the refused figure held…
        val purchase = BankSms(Bank.SAMAN, SAMAN_NUM, "", delta = -500_000.0, balance = null, at = 3, inferred = false)
        accounts = foldBankSms(accounts, purchase)
        // …and the next مانده says the same again, so it stands, rather than every message after
        // the loan being refused and the account stuck at one million.
        accounts = foldBankSms(accounts, stated(300_500_000.0, at = 4))
        assertEquals(300_500_000.0, bankTotal(accounts, emptySet()), 0.01)
        assertEquals(null, accounts.single().pending)
    }

    @Test
    fun `a large but believable jump still anchors`() {
        var accounts = foldBankSms(emptyList(), stated(10_000_000.0, at = 1))
        accounts = foldBankSms(accounts, stated(200_000_000.0, at = 2))  // 20×: a windfall, kept
        assertEquals(200_000_000.0, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `a small account growing a hundredfold stays under the floor and is kept`() {
        var accounts = foldBankSms(emptyList(), stated(50_000.0, at = 1))
        accounts = foldBankSms(accounts, stated(6_000_000.0, at = 2))  // 120×, but only 6e7 Rial
        assertEquals(6_000_000.0, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `an unanchored running total does not veto the first stated balance`() {
        // The running figure is the change since we started reading, not knowledge of the
        // account — the first real مانده must land whatever the ratio says.
        var accounts = foldBankSms(emptyList(), sms("واریز 10,000,000 ریال", at = 1)!!)
        accounts = foldBankSms(accounts, stated(150_000_000.0, at = 2))
        assertEquals(150_000_000.0, bankTotal(accounts, emptySet()), 0.01)
        assertTrue(accounts.single().anchored)
    }

    @Test
    fun `an account emptied to zero can be refilled by any figure`() {
        // 100× of an anchored zero forbids every deposit, so the gate stands aside for it.
        var accounts = foldBankSms(emptyList(), sms("برداشت 50,000,000 ریال\nمانده: 0 ریال", at = 1)!!)
        accounts = foldBankSms(accounts, stated(150_000_000.0, at = 2))
        assertEquals(150_000_000.0, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `one bank is one balance, however many ways its messages name the account`() {
        // The doubling. Saman prints the account number on a transfer and the card mask on a
        // purchase, and both state the same مانده. Telling accounts apart by what was printed
        // made that one account into two rows, each anchored at the full balance, and the total
        // added both — her money doubled on screen with nothing flagged.
        var accounts = applyBankSms(emptyList(), parseBankSms(SAMAN_NUM, SAMAN_OUT, 1L)!!)
        assertEquals(46_072_530.9, bankTotal(accounts, emptySet()), 0.01)
        accounts = applyBankSms(accounts, sms("خرید مبلغ 1,000,000 ریال کارت 6037****1234 مانده 460,725,309 ریال", at = 2)!!)
        assertEquals(1, accounts.size)
        assertEquals(46_072_530.9, bankTotal(accounts, emptySet()), 0.01)
        // Two different banks, however, never merge.
        accounts = applyBankSms(accounts, sms("موجودی 20,000,000 ریال", at = 3, from = BLU_NUM)!!)
        assertEquals(2, accounts.size)
        assertEquals(48_072_530.9, bankTotal(accounts, emptySet()), 0.01)
    }

    @Test
    fun `a bank switched off stays tracked but leaves the total`() {
        var accounts = applyBankSms(emptyList(), sms("مانده 50,000,000 ریال", at = 1)!!)
        accounts = applyBankSms(accounts, sms("موجودی 20,000,000 ریال", at = 2, from = BLU_NUM)!!)
        assertEquals(7_000_000.0, bankTotal(accounts, emptySet()), 0.01)
        assertEquals(5_000_000.0, bankTotal(accounts, setOf(Bank.BLU.name)), 0.01)
        assertEquals(2, accounts.size) // switching off is not forgetting
    }

    @Test
    fun `the rows an older build wrote collapse to one per bank on the way in`() {
        // A real phone came back with 38 rows across three banks: the build that keyed on the
        // identifier a message printed treated every reference and card number as its own
        // account, and summed all of them. They also share a key now, and duplicate keys in the
        // accounts list crash the sheet the moment she opens it.
        val stored = listOf(
            BankAccount("SAMAN", "829-800-1092308-1", 46_072_530.9, updatedAt = 50, anchored = true),
            BankAccount("SAMAN", "6037****1234", 46_072_530.9, updatedAt = 40, anchored = true),
            BankAccount("SAMAN", "", -300_000.0, updatedAt = 90),               // newer, but a guess
            BankAccount("BLU", "", 100_703_396.3, updatedAt = 10, anchored = true),
        ) + (1..34).map { BankAccount("REFAH", "ref-$it", 1_000_000.0, updatedAt = it.toLong()) }

        val collapsed = collapseAccounts(stored)
        assertEquals(3, collapsed.size)
        assertEquals(3, collapsed.map { it.key }.distinct().size)   // unique, so the sheet opens
        // A stated balance beats a running total even when the running total is newer.
        val saman = collapsed.first { it.bank == "SAMAN" }
        assertEquals(46_072_530.9, saman.balance, 0.01)
        assertEquals("829-800-1092308-1", saman.mask)               // the newest anchored row
        // And the total is one balance per bank, not the sum of the duplicates.
        assertEquals(146_775_927.2, bankTotal(collapsed, emptySet()), 0.01)
    }

    @Test
    fun `rows from banks we no longer read are dropped, not shown as an unnamed bank`() {
        // Her phone showed a column of rows all titled «بانک» — MELLAT, TEJARAT and the rest,
        // written when the bank was guessed from wording. They cannot be named, they can never
        // be corrected by another message, and one of them read −۹۱۶ میلیارد.
        //
        // A name that later joins the enum leaves this filter by design: it can be named and a
        // real message will correct it, which is the visible-and-correctable case the sheet is
        // for, not the unnameable one this drops.
        val stored = listOf(
            BankAccount("MELLAT", balance = -916_104_000_000.0, updatedAt = 9, anchored = true),
            // تجارت has since joined too, so سینا, still known by name only, stands in for the
            // rows that stay dropped.
            BankAccount("SINA", balance = 53_012_000_000_000.0, updatedAt = 8, anchored = true),
            BankAccount("OTHER", balance = 47_815_000.0, updatedAt = 7, anchored = true),
            BankAccount("SAMAN", balance = 46_072_530.9, updatedAt = 6, anchored = true),
            BankAccount("KHAVARMIANEH", balance = 300_000_000.0, updatedAt = 5, anchored = true),
        )
        val kept = collapseAccounts(stored)
        // ملت is that later joiner: it has a number now, so its row stays rather than
        // vanishing — and one real message from that number replaces the −۹۱۶ میلیارد outright.
        assertEquals(listOf("MELLAT", "SAMAN", "KHAVARMIANEH"), kept.map { it.bank })
        assertTrue(kept.none { it.bankFa == Bank.OTHER.fa })
        val fixed = applyBankSms(kept, parseBankSms("Bank Mellat", "مانده140,285,187", 10L)!!)
        assertEquals(360_101_049.6, bankTotal(fixed, emptySet()), 0.01)
    }

    @Test
    fun `the same message counted twice would invent money, so it is keyed by content`() {
        val body = "بانک سامان\nواریز 1,000,000 ریال"
        assertEquals(smsKey("Bank", body, 42L), smsKey("Bank", body, 42L))
        assertTrue(smsKey("Bank", body, 42L) != smsKey("Bank", body, 43L))
        assertTrue(smsKey("Bank A", body, 42L) != smsKey("Bank B", body, 42L))
        // Pruning keeps the newest keys, so a long-lived inbox cannot grow the set forever.
        val many = (1..SMS_KEEP + 50).map { "k$it" }
        val kept = rememberSeen(emptySet(), many)
        assertEquals(SMS_KEEP, kept.size)
        assertTrue("k${SMS_KEEP + 50}" in kept)
    }

    @Test
    fun `a coin is found by its persian name, its latin name or its ticker`() {
        // The reported bug: once bitpin gave DOT a Persian name, the Worker overwrote the
        // latin one and "Polkadot" stopped finding anything.
        val dot = Coin("dot", "پولکادات", en = "Polkadot").toAssetType()
        for (q in listOf("Polkadot", "polkadot", "POLKA", " polka dot ", "dot", "DOT", "پولکادات")) {
            assertTrue("«$q» found nothing", matchesSearch(dot, q))
        }
        assertTrue(!matchesSearch(dot, "Cardano"))
        // A coin the Worker never named in latin is still reachable the two old ways.
        val sol = Coin("sol", "سولانا").toAssetType()
        assertTrue(matchesSearch(sol, "سولانا"))
        assertTrue(matchesSearch(sol, "sol"))
    }

    @Test
    fun `the fixed assets answer to english too`() {
        val usd = STATIC_CATALOG.first { it.id == "usd" }
        assertTrue(matchesSearch(usd, "dollar"))
        assertTrue(matchesSearch(usd, "USD"))
        assertTrue(matchesSearch(usd, "دلار"))
        assertTrue(matchesSearch(STATIC_CATALOG.first { it.id == "gold18" }, "gold"))
        // An empty query is not a match-everything.
        assertTrue(!matchesSearch(usd, "   "))
    }

    @Test
    fun `the picker offers one parsian coin, counted in سوت`() {
        // Fifteen sizes of one coin buried every other سکه in the list. The id is a contract
        // with the Worker, which derives a per-سوت rate under exactly this key.
        val offered = STATIC_CATALOG.filter { it.id.startsWith("parsian") }
        assertEquals(listOf("parsian"), offered.map { it.id })

        val parsian = offered.single()
        assertEquals("سکه پارسیان", parsian.fa)
        assertEquals("سوت", parsian.unitFa)
        // سوت come in whole numbers, and a holding is their sum across whatever sizes she has.
        assertEquals(0, parsian.dec)
        assertEquals(Kind.COIN, parsian.kind)
        assertTrue(matchesSearch(parsian, "پارسیان"))
        assertTrue(matchesSearch(parsian, "parsian"))
    }

    @Test
    fun `a holding saved against an old per-size parsian id still resolves`() {
        // Dropping the fifteen from the picker must not turn a saved holding into a bare
        // ticker priced at nothing — they are still quoted, and per size they are the more
        // accurate of the two.
        for (soot in (1..15).map { it * 100 }) {
            val type = resolveType("parsian_$soot", emptyList())
            assertEquals("parsian_$soot", type.id)
            assertEquals(Kind.COIN, type.kind)
            assertEquals("عدد", type.unitFa)
        }
        assertEquals("سکه پارسیان ۱۰۰ سوت", resolveType("parsian_100", emptyList()).fa)
        assertEquals("سکه پارسیان ۱۵۰۰ سوت", resolveType("parsian_1500", emptyList()).fa)
    }

    @Test
    fun `silver is priced by the gram at both purities`() {
        val silver = STATIC_CATALOG.filter { it.kind == Kind.SILVER }
        assertEquals(listOf("silver_999", "silver_925"), silver.map { it.id })
        assertTrue(silver.all { it.unitFa == "گرم" && it.dec == 3 })
        assertTrue(matchesSearch(silver.first(), "silver"))
        assertTrue(matchesSearch(silver.first(), "نقره"))
    }

    @Test
    fun `no two assets in the catalogue share an id`() {
        // Two rows with one id is a holding that renders twice and totals twice. The picker
        // grew fifteen coins and two metals at once; this is the cheap guard on that.
        val ids = STATIC_CATALOG.map { it.id }
        assertEquals(ids.size, ids.toSet().size)
        // Nor once the network's coins join them: the picker keys rows by id, and the Worker
        // reserves none of «car», «house» or «land».
        val picker = catalog(listOf(Coin("car", "Car Coin"), Coin("btc", "بیت‌کوین")))
        assertEquals(picker.size, picker.map { it.id }.toSet().size)
        assertEquals(Kind.PROPERTY, picker.single { it.id == "car" }.kind)
    }

    /** The list she reads, banded by kind. Same holdings, same order, same total. */
    private val banded = listOf(
        Holding(TOMAN_ID, 50_000_000.0),
        Holding("usd", 3_000.0),
        Holding("eur", 500.0),
        Holding("gold18", 12.0),
        Holding("btc", 0.5),
        Holding("sol", 40.0, excluded = true),   // set aside on purpose
        Holding("doge", 100_000.0),              // no rate for it
    )
    private val bandedCoins =
        listOf(Coin("btc", "بیت‌کوین"), Coin("sol", "سولانا"), Coin("doge", "دوج‌کوین"))
    private val bandedRates = effectiveRates(
        Rates(
            1L,
            mapOf(
                "usd" to 187_000.0,
                "eur" to 200_000.0,
                "gold18" to 90_000_000.0,
                "btc" to 10_000_000_000.0,
                "sol" to 14_000_000.0,
            ),
        ),
        emptyMap(),
    )

    @Test
    fun `sections keep every holding, in the order the list already had them`() {
        // Grouping the list is a way of reading it, not of rewriting it: no row may move,
        // vanish or appear twice, and a kind she does not hold gets no heading.
        val sections = holdingsByKind(banded, bandedCoins)
        assertEquals(listOf(Kind.CASH, Kind.FIAT, Kind.GOLD, Kind.CRYPTO), sections.keys.toList())
        assertEquals(banded, sections.values.flatten())
    }

    @Test
    fun `the section subtotals add up to exactly the total above them`() {
        // A section head that showed money the hero total leaves out would be the same
        // quietly-wrong total this app exists to avoid, arriving from the other end.
        val sections = holdingsByKind(banded, bandedCoins)
        assertEquals(
            computeTotals(banded, bandedRates).toman,
            sections.values.sumOf { computeTotals(it, bandedRates).toman },
            0.01,
        )
        // …and specifically: the set-aside SOL and the unpriced DOGE are in nobody's subtotal.
        assertEquals(
            0.5 * 10_000_000_000.0,
            computeTotals(sections.getValue(Kind.CRYPTO), bandedRates).toman,
            0.01,
        )
    }

    @Test
    fun `percent is omitted when the baseline was zero`() {
        val c = changeOver(mapOf(50L to 0.0), today = 100, windowDays = 30, current = 12.0)!!
        assertNull(c.percent)
    }

    @Test
    fun `in Rial every Toman figure and field gains its zero, and dollars do not`() {
        try {
            showRial = true
            assertEquals("ریال", moneyUnit)
            assertEquals("۱۲٫۳ میلیون", faCompact(1_234_567.8))           // ۱۲٬۳۴۵٬۶۷۸ Rial, truncated
            assertEquals("−۱۲٫۳ میلیون", faSignedCompact(1_234_567.8, positive = false).filter { it.code !in 0x2066..0x2069 })
            assertEquals("دوازده هزار و سیصد و چهل و پنج ریال", faWordsToman(1_234.5))
            assertEquals("\u2066\$۱٫۲\u2069 میلیون", faUsd(1_234_567.0)) // dollars are dollars in either unit
            // Fields: typed in Rial, stored in Rial, and back out to the same digits.
            assertEquals(123_457L, tomanFieldToRial("۱۲۳٬۴۵۷"))
            assertEquals("123457", rialToField(123_457L))
            assertEquals(12_345.7, tomanOfShown(123_457.0), 1e-9)
        } finally {
            showRial = false
        }
        assertEquals("۱٫۲ میلیون", faCompact(1_234_567.8))
        assertEquals("12345.7", rialToField(123_457L))
    }

    // ─────────────────────────── shares and changes ───────────────────────────

    @Test
    fun `a share is never a bare zero for something, nor a hundred short of all`() {
        assertEquals("۰٪", faShare(0.0))
        assertEquals(ltrFigure("<۱٪"), faShare(0.00004))
        assertEquals(ltrFigure("<۱٪"), faShare(0.004))
        assertEquals(ltrFigure("<۱٪"), faShare(0.005))
        assertEquals("۱٪", faShare(0.01))
        assertEquals("۴۲٪", faShare(0.42))
        assertEquals("۹۹٪", faShare(0.99))
        assertEquals(ltrFigure(">۹۹٪"), faShare(0.994))
        assertEquals(ltrFigure(">۹۹٪"), faShare(0.996))
        assertEquals("۱۰۰٪", faShare(1.0))
        assertEquals("۱۹۰٪", faShare(1.9)) // spent past what came in: just the percent
        // The caller's own whole percent stands in the middle, never at the edges.
        assertEquals("۴۱٪", faShare(0.415, whole = 41))
        assertEquals(ltrFigure("<۱٪"), faShare(0.004, whole = 1))
        assertEquals(ltrFigure(">۹۹٪"), faShare(0.996, whole = 100))
        assertEquals("۱۳۰٪", faShare(1.0, whole = 130)) // a budget past its cap
    }

    @Test
    fun `a change that moved is never a bare zero under its caret`() {
        assertEquals("۰٪", faChange(0.0))
        assertEquals(ltrFigure("<۰٫۱٪"), faChange(0.04))
        assertEquals(ltrFigure("<۰٫۱٪"), faChange(-0.04))
        assertEquals("۰٫۱٪", faChange(0.06))
        assertEquals("۱۲٫۵٪", faChange(-12.5))
        assertEquals(ltrFigure("<۰٫۱٪"), faChange(0.09, digits = "۰")) // a caller that truncates
    }

    @Test
    fun `the less-than sits left of its digits in a right-to-left line, unmirrored`() {
        for (figure in listOf(faShare(0.004), faShare(0.996), faChange(0.04))) {
            val line = "سهم «خوراکی» از خرجت: $figure از کل."
            val mark = line.indexOfFirst { it == '<' || it == '>' }
            val bidi = java.text.Bidi(line, java.text.Bidi.DIRECTION_RIGHT_TO_LEFT)
            // An even level: laid out left to right, before its digits, and drawn as typed.
            assertEquals(line, 2, bidi.getLevelAt(mark))
            assertEquals(line, 2, bidi.getLevelAt(mark + 1))
        }
        // Bare, it takes the line's odd level: mirrored to «>» and set after the figure.
        val bare = "سهم «خوراکی» از خرجت: <۱٪ از کل."
        assertEquals(1, java.text.Bidi(bare, java.text.Bidi.DIRECTION_RIGHT_TO_LEFT).getLevelAt(bare.indexOf('<')))
    }

    @Test
    fun `a screen reader hears the edges in words`() {
        assertEquals("کمتر از ۱ درصد", spokenFa(faShare(0.004)))
        assertEquals("بیشتر از ۹۹ درصد", spokenFa(faShare(0.996)))
        assertEquals("کمتر از ۰٫۱ درصد", spokenFa(faChange(0.04)))
        assertEquals("۴۲ درصد از کل", spokenFa("${faShare(0.42)} از کل"))
        assertEquals("سهم «خوراکی»: کمتر از ۱ درصد از کل.", spokenFa("سهم «خوراکی»: ${faShare(0.004)} از کل."))
        // A signed figure's isolate is not a share's, and is left as it is.
        assertEquals(faSignedCompact(400.0, positive = false), spokenFa(faSignedCompact(400.0, positive = false)))
    }
}
