package com.doxigo.muchtoman

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The spreadsheet export (Csv.kt): what Excel needs to open it right, the guard that keeps a
 * merchant's name from running as a formula, and دفتر's rows — split, transfer, family — as
 * lines. Mirrored by `pwa/test/csv.test.ts`, which pins the same file byte for byte.
 */
class CsvTest {

    private var n = 0
    private val day = jalaliDay(1405, 7, 11)
    private val afternoon = tehranDayStart(day) + (14 * 60 + 3) * 60_000L

    private fun entry(
        merchant: String = "",
        signed: Long? = -2_500_000L,
        at: Long = afternoon,
        bank: String = "SAMAN",
        sourceKind: String = "sms",
        note: String = "",
        ownerName: String = "",
        transfer: Boolean = false,
        duplicate: Boolean = false,
        split: List<SplitPart> = emptyList(),
        balance: Long? = null,
    ): LedgerEntry {
        n++
        val ref = "s:%04d:0".format(n)
        return LedgerEntry(
            txn = Txn(
                ref = ref, srcHash = ref, seq = 0, at = at, day = day,
                bank = bank, accountId = bank,
                direction = signed?.let { if (it > 0) "in" else "out" },
                amountRial = signed?.let { kotlin.math.abs(it) }, signedRial = signed,
                balanceRial = balance, feeRial = null, mask = "", instrument = "unknown",
                merchant = merchant, merchantNorm = "", refNo = "", printedAt = "",
                channel = "unknown", unitPrinted = "none", inferred = false,
                parserVer = PARSER_VERSION, sourceKind = sourceKind,
            ),
            categoryId = "cat_x", categoryFa = "خوراکی", confidence = 95,
            needsReview = false, duplicate = duplicate, transfer = transfer,
            ownerName = ownerName, note = note, split = split,
        )
    }

    @Test
    fun `the ledger as دفتر lists it, one line per row`() {
        val csv = ledgerCsv(
            listOf(
                entry(
                    merchant = "کافه دنج", signed = -60_000_000L, balance = 845_000_000L,
                    split = listOf(SplitPart("cat_smokes", "دخانیات", 53_500_000L), SplitPart("cat_cafe", "کافی‌شاپ", 6_500_000L)),
                ),
                entry(merchant = "کافه دنج", duplicate = true),
                entry(signed = -10_000_000L, transfer = true),
                entry(merchant = "=HYPERLINK(\"x\")", signed = 12_345L, note = "قسط, \"دوم\"", ownerName = "مریم"),
                entry(signed = -12_340L, at = tehranDayStart(day), bank = "MANUAL", sourceKind = "manual"),
                entry(signed = null),
            ),
            // What each member has as the file is made: one line per thing, no مبلغ, cut to the Rial.
            balances = listOf(
                FamilyAssetView("m1", "سهیل", listOf(AssetShareItem("حساب‌های بانکی", 108_400_000.07)), 108_400_000.07),
            ),
            now = afternoon,
        )
        assertEquals(
            "\uFEFF" + listOf(
                "تاریخ,ساعت,مبلغ (ریال),مبلغ (تومان),موجودی (ریال),موجودی (تومان),بانک,طرف حساب,دسته,یادداشت,نوع,صاحب تراکنش",
                "1405/07/11,14:03,,,1084000000,108400000,حساب‌های بانکی,,,,موجودی,سهیل",
                // The مانده the message stated sits on the first part of a split payment only.
                "1405/07/11,14:03,-53500000,-5350000,845000000,84500000,بانک سامان,کافه دنج,دخانیات,,خرج,",
                "1405/07/11,14:03,-6500000,-650000,,,بانک سامان,کافه دنج,کافی‌شاپ,,خرج,",
                "1405/07/11,14:03,-10000000,-1000000,,,بانک سامان,,انتقال بین حساب‌ها,,انتقال,",
                "1405/07/11,14:03,12345,1234.5,,,بانک سامان,\"'=HYPERLINK(\"\"x\"\")\",خوراکی,\"قسط, \"\"دوم\"\"\",درآمد,مریم",
                // Entered from a bare date: no minute to print.
                "1405/07/11,,-12340,-1234,,,ورود دستی,,خوراکی,,خرج,",
                "1405/07/11,14:03,,,,,بانک سامان,,خوراکی,,مانده,",
            ).joinToString("") { "$it\r\n" },
            csv,
        )
        assertTrue(csv.startsWith("\uFEFF"))
        assertFalse(csv.replace("\r\n", "").contains('\n'))
    }

    @Test
    fun `quoting is RFC 4180`() {
        assertEquals("plain", csvField("plain"))
        assertEquals("\"a,b\"", csvField("a,b"))
        assertEquals("\"say \"\"hi\"\"\"", csvField("say \"hi\""))
        assertEquals("\"two\nlines\"", csvField("two\nlines"))
        assertEquals("\"cr\rhere\"", csvField("cr\rhere"))
    }

    @Test
    fun `a text cell that would run as a formula stays text`() {
        for (s in listOf("=1+1", "+989120000000", "-2", "@SUM(A1)", "\tx")) assertEquals("'$s", csvText(s))
        assertEquals("\"'\rx\"", csvText("\rx"))
        assertEquals("کافه -دنج", csvText("کافه -دنج"))
        assertEquals("", csvText(""))
    }

    @Test
    fun `toman is the rial divided by ten, exactly`() {
        assertEquals("1234.5", csvToman(12_345L))
        assertEquals("1234", csvToman(12_340L))
        assertEquals("-1234.5", csvToman(-12_345L))
        assertEquals("-0.5", csvToman(-5L))
        assertEquals("0", csvToman(0L))
        assertEquals("999999999999.9", csvToman(9_999_999_999_999L))
    }

    @Test
    fun `the file is named for today in Tehran, Jalali, Latin digits`() {
        assertEquals("muchtoman-1405-07-11.csv", ledgerCsvName(afternoon))
    }

    // ---- the import: the same cases as pwa/test/csv.test.ts ----

    private val header = "تاریخ,ساعت,مبلغ (ریال),مبلغ (تومان),موجودی (ریال),موجودی (تومان),بانک,طرف حساب,دسته,یادداشت,نوع,صاحب تراکنش"
    private fun sheet(vararg lines: String) = (listOf(header) + lines).joinToString("") { "$it\r\n" }

    @Test
    fun `what the export wrote comes back as rows to type in`() {
        val csv = ledgerCsv(
            listOf(
                entry(
                    merchant = "کافه دنج", signed = -60_000_000L, balance = 845_000_000L,
                    split = listOf(SplitPart("cat_smokes", "دخانیات", 53_500_000L), SplitPart("cat_cafe", "کافی‌شاپ", 6_500_000L)),
                ),
                entry(signed = -10_000_000L, transfer = true),
                entry(merchant = "=HYPERLINK(\"x\")", signed = 12_345L, note = "قسط, \"دوم\""),
                entry(signed = -12_340L, at = tehranDayStart(day), bank = "MANUAL", sourceKind = "manual"),
                entry(signed = null),
            ),
            listOf(FamilyAssetView("m1", "سهیل", listOf(AssetShareItem("حساب‌های بانکی", 108_400_000.0)), 108_400_000.0)),
            afternoon,
        )
        assertEquals(
            CsvImport(
                rows = listOf(
                    // A split payment comes back as its parts; the مانده and the موجودی line stay out.
                    CsvRow(afternoon, -53_500_000L, "کافه دنج", "دخانیات", ""),
                    CsvRow(afternoon, -6_500_000L, "کافه دنج", "کافی‌شاپ", ""),
                    // A message that named nobody keeps its bank as its title.
                    CsvRow(afternoon, -10_000_000L, "بانک سامان", "انتقال بین حساب‌ها", ""),
                    CsvRow(afternoon, 12_345L, "=HYPERLINK(\"x\")", "خوراکی", "قسط, \"دوم\""),
                    CsvRow(tehranDayStart(day), -12_340L, "", "خوراکی", ""),
                ),
                already = 0, others = 0, unread = 0,
            ),
            readLedgerCsv(csv, emptyList(), ""),
        )
    }

    @Test
    fun `nothing already in the ledger is added again, twins counted`() {
        val twice = listOf(entry(signed = -500_000L), entry(signed = -500_000L))
        val csv = ledgerCsv(twice, emptyList(), afternoon)
        val all = readLedgerCsv(csv, twice, "")!!
        assertEquals(0, all.rows.size)
        assertEquals(2, all.already)
        // One of two real twins already here: the other still comes in.
        val one = readLedgerCsv(csv, twice.take(1), "")!!
        assertEquals(listOf(-500_000L), one.rows.map { it.rial })
        assertEquals(1, one.already)
    }

    @Test
    fun `another member's rows, and rows it cannot read, stay out`() {
        val read = readLedgerCsv(
            sheet(
                "1405/07/11,14:03,-10,-1,,,بانک سامان,,خوراکی,,خرج,مریم",
                "1405/07/11,14:03,-20,-2,,,بانک سامان,,خوراکی,,خرج,سهیل",
                // No side was read; the day is not a day; the minute is not a minute; no figure.
                "1405/07/11,14:03,-30,-3,,,بانک سامان,,خوراکی,,,",
                "1405/13/01,14:03,-40,-4,,,بانک سامان,,خوراکی,,خرج,",
                "1405/07/11,25:00,-50,-5,,,بانک سامان,,خوراکی,,خرج,",
                "1405/07/11,14:03,abc,,,,بانک سامان,,خوراکی,,خرج,",
            ),
            emptyList(), "سهیل",
        )!!
        assertEquals(listOf(-20L), read.rows.map { it.rial })
        assertEquals(1, read.others)
        assertEquals(4, read.unread)
    }

    @Test
    fun `duplicates use the parsed minute and signed amount, including blank midnight`() {
        val file = sheet(
            "1405/7/11,9:05,-0070,-7,,,ورود دستی,نون,خوراکی,,خرج,",
            "1405/07/11,,-80,-8,,,ورود دستی,نون,خوراکی,,خرج,",
        )
        val start = tehranDayStart(day)
        val history = listOf(entry(signed = -70, at = start + (9 * 60 + 5) * 60_000L + 1), entry(signed = -80, at = start))
        val result = readLedgerCsv(file, history, "")!!
        assertEquals(2, result.already)
        assertTrue(result.rows.isEmpty())
    }

    @Test
    fun `paired imports never turn private bank messages into shared manual rows`() {
        val file = sheet(
            "1405/07/11,14:03,-10,-1,,,بانک سامان,,خوراکی,,خرج,",
            "1405/07/11,14:03,-20,-2,,,,,خوراکی,,خرج,",
            "1405/07/11,14:03,-30,-3,,,ورود دستی,,خوراکی,,خرج,",
        )
        val result = readLedgerCsv(file, emptyList(), "", paired = true)!!
        assertEquals(listOf(-30L), result.rows.map { it.rial })
        assertEquals(2, result.privateRows)
        assertTrue(csvImportFa(result).contains("خانواده"))
    }

    @Test
    fun `a file Excel saved back without its BOM or CRs is still read`() {
        val lf = sheet("1405/07/11,09:05,-70,-7,,,ورود دستی,نون,خوراکی,,خرج,").replace("\r", "")
        assertEquals(
            listOf(CsvRow(tehranDayStart(day) + (9 * 60 + 5) * 60_000L, -70L, "نون", "خوراکی", "")),
            readLedgerCsv(lf, emptyList(), "")?.rows,
        )
    }

    @Test
    fun `a file that is not an export is turned down`() {
        assertEquals(null, readLedgerCsv("date,amount\r\n2024-01-01,5\r\n", emptyList(), ""))
        assertEquals(null, readLedgerCsv("", emptyList(), ""))
    }

    @Test
    fun `it says what it did`() {
        assertEquals("تراکنش تازه‌ای توی این فایل نبود.", csvImportFa(CsvImport(emptyList(), 0, 0, 0)))
        val row = CsvRow(0L, -1L, "", "", "")
        assertEquals(
            "۲ تراکنش به دفتر اضافه شد. ۳ تاش از قبل توی دفتر بود. ۱ تاش به اسم کس دیگه‌ای بود. ۴ تاش خونده نشد.",
            csvImportFa(CsvImport(listOf(row, row), 3, 1, 4)),
        )
    }

    @Test
    fun `RFC 4180 quoting is undone`() {
        assertEquals(
            listOf(listOf("a", "b,c", "say \"hi\"", "two\r\nlines"), listOf("", "")),
            csvRecords("\uFEFFa,\"b,c\",\"say \"\"hi\"\"\",\"two\r\nlines\"\r\n,\r\n"),
        )
    }
}
