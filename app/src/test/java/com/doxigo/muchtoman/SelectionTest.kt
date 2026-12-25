package com.doxigo.muchtoman

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** دفتر's selection (pwa/test/selection.test.ts): what a pick is, what the bar says of the picks, and in which words. */
class SelectionTest {

    private var n = 0

    private fun entry(
        ref: String? = null,
        signed: Long? = -2_500_000L,
        category: String = "cat_x",
        merchant: String = "",
        transfer: Boolean = false,
        split: List<SplitPart> = emptyList(),
    ): LedgerEntry {
        val r = ref ?: "s:%04d:0".format(++n)
        return LedgerEntry(
            txn = Txn(
                ref = r, srcHash = r, seq = 0, at = 1_700_000_000_000L, day = 20_000L,
                bank = "SAMAN", accountId = "SAMAN",
                direction = signed?.let { if (it > 0) "in" else "out" },
                amountRial = signed?.let { kotlin.math.abs(it) }, signedRial = signed,
                balanceRial = null, feeRial = null, mask = "", instrument = "unknown",
                merchant = merchant, merchantNorm = "", refNo = "", printedAt = "",
                channel = "unknown", unitPrinted = "none", inferred = false,
                parserVer = PARSER_VERSION, sourceKind = if (r.startsWith("m:")) "manual" else "sms",
            ),
            categoryId = category, categoryFa = "خوراکی", confidence = 95,
            needsReview = false, duplicate = false, transfer = transfer, split = split,
        )
    }

    @Test
    fun `a tap takes a row in and out, and the last one out leaves nothing picked`() {
        var picked = togglePick(emptySet(), "a")
        picked = togglePick(picked, "b")
        assertEquals(setOf("a", "b"), picked)
        picked = togglePick(picked, "a")
        assertEquals(setOf("b"), picked)
        assertEquals(emptySet<String>(), togglePick(picked, "b"))
    }

    @Test
    fun `a day's tick takes the whole day in, and out once it all is`() {
        val day = listOf("a", "b", "c")
        assertEquals(DayPick.NONE, dayPick(emptySet(), day))
        val some = togglePick(setOf("z"), "b")
        assertEquals(DayPick.SOME, dayPick(some, day))
        val all = toggleDay(some, day)
        assertEquals(DayPick.ALL, dayPick(all, day))
        // The other days' picks are not the day's to touch.
        assertEquals(setOf("z"), toggleDay(all, day))
    }

    @Test
    fun `a pick outlives the search and the filter that hide its row`() {
        val cafe = entry(merchant = "کافه", category = "cat_cafe")
        val pay = entry(merchant = "حقوق", signed = 90_000_000L, category = "cat_salary")
        val everything = listOf(cafe, pay)
        val picked = setOf(cafe.txn.ref, pay.txn.ref)
        for (visible in listOf(
            ledgerRows(everything, LedgerLens.INCOME, emptyList(), ""),
            ledgerRows(everything, LedgerLens.ALL, listOf("cat_salary"), ""),
            ledgerRows(everything, LedgerLens.ALL, emptyList(), "حقوق"),
        )) {
            assertEquals(listOf(pay.txn.ref), visible.map { it.txn.ref })
            val summary = pickSummary(chosenRows(everything, picked), visible.map { it.txn.ref }.toSet()) { false }
            assertEquals(2 to 1, summary.count to summary.hidden)
        }
        // A row the ledger no longer holds is not chosen, whatever the set still says.
        assertEquals(listOf(pay), chosenRows(listOf(pay), picked))
    }

    @Test
    fun `a narrowed list says what it adds up to, each way apart and from when`() {
        val today = jalaliDay(1405, 10, 4)
        fun on(day: Int, e: LedgerEntry) = e.copy(txn = e.txn.copy(day = jalaliDay(1405, 7, day)))
        val ride = on(9, entry(signed = -1_200_000L, merchant = "اسنپ"))
        val older = on(3, entry(signed = -800_000L, merchant = "اسنپ"))
        val refund = on(12, entry(signed = 500_000L, merchant = "اسنپ"))
        val moved = on(1, entry(signed = -90_000_000L, merchant = "اسنپ", transfer = true))
        assertEquals("۲ تراکنش از ۳ مهر: خرج ۲۰۰ هزار تومان", foundTotalFa(listOf(ride, older), today))
        assertEquals("۳ تراکنش از ۳ مهر: خرج ۲۰۰ هزار تومان، درآمد ۵۰ هزار تومان", foundTotalFa(listOf(ride, older, refund), today))
        // Money between her own accounts is in no total, and the line says it was left out.
        assertEquals("۲ تراکنش از ۳ مهر: خرج ۲۰۰ هزار تومان؛ انتقال‌ها حساب نشده", foundTotalFa(listOf(ride, older, moved), today))
        // One row is its own sum, and a balance message moved nothing.
        assertNull(foundTotalFa(listOf(ride, entry(signed = null), moved), today))
        assertNull(foundTotalFa(emptyList(), today))
        // A split row counts only the part the category kept, and is still one transaction.
        val both = on(9, entry(signed = -1_000_000L, category = "cat_a", split = listOf(SplitPart("cat_a", "کافه", 700_000L), SplitPart("cat_b", "سیگار", 300_000L))))
        val plain = on(9, entry(signed = -1_000_000L, category = "cat_a"))
        assertEquals(
            "۲ تراکنش از ۹ مهر: خرج ۱۷۰ هزار تومان",
            foundTotalFa(ledgerRows(listOf(both, plain), LedgerLens.ALL, listOf("cat_a"), ""), today),
        )
    }

    @Test
    fun `the bar sums what moved, leaves transfers out, and knows whose rows these are`() {
        val mineSms = entry(signed = -3_000_000L, category = "cat_a")
        val mineTyped = entry(ref = "m:1", signed = 1_000_000L, category = "cat_a")
        val theirs = entry(ref = "f:abc", signed = -500_000L, category = "cat_a")
        val moved = entry(signed = -70_000_000L, transfer = true, category = CAT_TRANSFER)
        val whole = pickSummary(listOf(mineSms, mineTyped, theirs), emptySet()) { it == "m:1" }
        assertEquals(3, whole.count)
        assertEquals(-2_500_000L, whole.netRial)
        assertEquals(3, whole.hidden)
        assertEquals(listOf(mineSms, mineTyped), whole.mine)
        assertEquals(1, whole.kept)
        assertEquals(1, whole.linked)
        assertNull(whole.direction)
        assertEquals("cat_a", whole.categoryId)
        // A link on a row that is not hers to delete is not one the delete would touch.
        val notHers = pickSummary(listOf(theirs), emptySet()) { true }
        assertEquals(listOf(1, 0, 0), listOf(notHers.kept, notHers.linked, notHers.mine.size))
        assertEquals("out", notHers.direction)
        val transfer = pickSummary(listOf(moved), emptySet()) { false }
        assertNull(transfer.netRial)
        assertEquals(1, transfer.transfers)
        assertNull(transfer.categoryId)
        val parts = entry(category = "cat_a", split = listOf(SplitPart("cat_a", "الف", 1L), SplitPart("cat_b", "ب", 2L)))
        val split = pickSummary(listOf(parts), emptySet()) { false }
        assertEquals(1, split.split)
        assertNull(split.categoryId)
    }

    @Test
    fun `says it in counted words`() {
        assertEquals("۳ تراکنش", pickCountFa(3))
        assertEquals("۳ تراکنش انتخاب شده", pickSaidFa(3))
        assertEquals("۲ تاش با فیلتر الان دیده نمی‌شه.", pickHiddenFa(2, 5))
        assertEquals("با فیلتر الان هیچ‌کدومش دیده نمی‌شه.", pickHiddenFa(5, 5))
        assertEquals("حذف ۴ تراکنش", bulkDeleteFa(4))
        assertEquals("۴ تراکنش پاک می‌شه. برای حذف دوباره بزن", bulkDeleteAskFa(4, 0, 0))
        assertEquals(
            "۳ تا از ۵ تراکنش پاک می‌شه؛ ۲ تا مال بقیه‌ست و می‌مونه؛ ۱ تاش به قسط یا قرض وصله و اون‌جا هم دیگه حساب نمی‌شه. برای حذف دوباره بزن",
            bulkDeleteAskFa(3, 2, 1),
        )
        assertEquals("۳ تراکنش پاک شد", bulkDeletedFa(3, 0))
        assertEquals("۳ تراکنش پاک شد؛ ۲ تا مال بقیه بود و موند", bulkDeletedFa(3, 2))
        assertEquals("این تراکنش رو چی حساب کنم؟", bulkCategoryTitleFa(1))
        assertEquals("این ۱۲ تراکنش رو چی حساب کنم؟", bulkCategoryTitleFa(12))
        assertEquals("ثبت برای ۱۲ تراکنش", bulkCategoryCommitFa(12))
        assertEquals(emptyList<String>(), bulkCategoryNotesFa(0, 0))
        assertEquals(
            listOf(
                "۱ تاش تقسیم شده؛ کلش همین دسته حساب می‌شه.",
                "۲ تاش انتقال بین حساب‌هاست؛ با دستهٔ تازه دیگه انتقال حساب نمی‌شه.",
            ),
            bulkCategoryNotesFa(1, 2),
        )
        assertEquals("فقط همین‌ها عوض می‌شن؛ برای مشابه‌ها از صفحهٔ خود تراکنش برو.", BULK_NO_RULE_FA)
        assertEquals("۳ تراکنش رفت توی «خواربار»", bulkCategorisedFa(3, "خواربار"))
    }
}
