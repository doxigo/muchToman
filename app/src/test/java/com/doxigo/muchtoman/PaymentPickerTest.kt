package com.doxigo.muchtoman

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The plan sheet's «کدوم تراکنش پرداختش بود؟»: which due it names, which rows it offers, what a
 * search finds, and that no two rows read alike. A wrong tick is a payment counted for a month it
 * did not pay, so the ranking and the words are pinned here.
 */
class PaymentPickerTest {

    private var n = 0

    /** ۵ آبان ۱۴۰۵: rent's first due. */
    private val first = jalaliDay(1405, 8, 5)
    private val second = jalaliMonthsAfter(first, 1)
    private val rent = 175_000_000L

    private fun entry(
        day: Long,
        rial: Long,
        merchant: String = "",
        note: String = "",
        category: String = "دسته‌بندی نشده",
        bank: String = "MELLAT",
        hour: Int = 0,
        mask: String = "",
        direction: String = "out",
        owner: String = "",
        manual: Boolean = false,
    ): LedgerEntry {
        n++
        val ref = if (manual) "m:%04d".format(n) else "s:%04d:0".format(n)
        return LedgerEntry(
            txn = Txn(
                ref = ref, srcHash = ref, seq = 0, at = tehranDayStart(day) + hour * 3_600_000L, day = day,
                bank = if (manual) "MANUAL" else bank, accountId = if (manual) "MANUAL" else bank, direction = direction,
                amountRial = rial, signedRial = if (direction == "out") -rial else rial,
                balanceRial = null, feeRial = null, mask = mask, instrument = "unknown",
                merchant = merchant, merchantNorm = merchant, refNo = "", printedAt = "",
                channel = "unknown", unitPrinted = "none", inferred = false,
                parserVer = PARSER_VERSION, sourceKind = if (manual) "manual" else "sms",
            ),
            categoryId = "cat_x", categoryFa = category, confidence = 95,
            needsReview = false, duplicate = false, transfer = false, ownerMemberId = owner, note = note,
        )
    }

    private fun bill(payment: Long = rent, name: String = "اجاره کافیس") = Goal(
        id = "rent", nameFa = name, targetRial = payment, kind = GoalKind.INSTALLMENT,
        period = GoalPeriod.MONTH, startsOn = first, endsOn = null, createdAt = 0, updatedAt = 0,
    )

    private fun plan(payment: Long = 10_000_000, count: Int = 12) = Goal(
        id = "phone", nameFa = "گوشی", targetRial = payment, kind = GoalKind.INSTALLMENT,
        period = GoalPeriod.MONTH, startsOn = first, endsOn = jalaliMonthsAfter(first, count - 1),
        createdAt = 0, updatedAt = 0,
    )

    private fun progress(
        goal: Goal,
        rows: List<LedgerEntry>,
        today: Long = first,
        linked: List<LedgerEntry> = emptyList(),
        rates: Map<String, Double> = emptyMap(),
    ) = installmentProgress(
        goal, linked.associate { it.txn.ref to InstallmentLink(goal.id, it.txn.amountRial ?: 0L) }, rows + linked, today, rates = rates,
    )

    private fun refs(rows: List<LedgerEntry>) = rows.map { it.txn.ref }

    // ---- which due ----

    @Test
    fun `the question names the due a tick records, and says where it stands`() {
        val phone = paymentHead(progress(plan(), emptyList(), first - 3), first - 3)!!
        assertEquals("کدوم تراکنش پرداخت قسط اول بود؟", phone.question)
        assertEquals("سررسیدش ۵ آبان، ۳ روز مونده.", phone.whenFa)
        assertFalse(phone.late)
        assertNull(phone.partFa)
        assertEquals("هر کدوم رو تیک بزنی، مبلغش برای همین قسط حساب می‌شه.", phone.tickFa)

        // A bill has no «قسط سوم»: its due is named by its day, and a day gone by is said late.
        val late = paymentHead(progress(bill(), emptyList(), first + 9), first + 9)!!
        assertEquals("کدوم تراکنش پرداخت سررسید ۵ آبان بود؟", late.question)
        assertEquals("سررسیدش ۹ روز گذشته.", late.whenFa)
        assertTrue(late.late)
        assertEquals("هر کدوم رو تیک بزنی، مبلغش برای همین سررسید حساب می‌شه.", late.tickFa)
        assertEquals("سررسیدش امروز.", paymentHead(progress(bill(), emptyList(), first), first)!!.whenFa)
    }

    @Test
    fun `a tick moves the question on to the next due, and a part payment is said as one`() {
        val paid = entry(first, 10_000_000)
        val head = paymentHead(progress(plan(), emptyList(), first, linked = listOf(paid)), first)!!
        assertEquals("کدوم تراکنش پرداخت قسط دوم بود؟", head.question)
        assertEquals("سررسیدش ۵ آذر، ۳۰ روز مونده.", head.whenFa)

        // ۱۶ of ۱۷٫۵: the due is still the one asked about, and the sheet says what is in and what is left.
        val part = entry(first, 160_000_000)
        val short = paymentHead(progress(bill(), emptyList(), first, linked = listOf(part)), first)!!
        assertEquals("کدوم تراکنش پرداخت سررسید ۵ آبان بود؟", short.question)
        assertEquals("۱۶ میلیون تومان از این سررسید پرداخت شده، ۱٫۵ میلیون تومان مونده.", short.partFa)
    }

    @Test
    fun `in another unit a tick is a payment whatever its amount, and a plan paid off asks nothing`() {
        val gpt = plan().copy(unitId = "usd", unitAmount = 20.0)
        assertEquals(
            "هر کدوم رو تیک بزنی، پرداخت همین قسط حساب می‌شه.",
            paymentHead(progress(gpt, emptyList(), rates = mapOf("usd" to 92_000.0)), first)!!.tickFa,
        )
        val one = plan(count = 1)
        val done = progress(one, emptyList(), linked = listOf(entry(first, 10_000_000)))
        assertNull(paymentHead(done, first))
        assertTrue(paymentSuggestions(done).isEmpty())
    }

    // ---- what is offered ----

    @Test
    fun `the plan's amount leads, the one nearest the due day first`() {
        val onTheDay = entry(first, rent)
        val weekBefore = entry(first - 7, rent)
        val near = entry(first - 1, 176_000_000)
        val p = progress(bill(), listOf(near, weekBefore, onTheDay), first + 2)
        assertEquals(refs(listOf(onTheDay, weekBefore, near)), refs(paymentSuggestions(p)))
    }

    @Test
    fun `a row that names the plan comes before one that is only near its amount`() {
        // Last month's rent went to «علی رضایی», so this month's transfer to him is likelier than a stranger's.
        val lastMonth = entry(first, rent, merchant = "علی رضایی")
        val sameMan = entry(second - 1, 120_000_000, merchant = "علی رضایی")
        val noted = entry(second - 2, 90_000_000, note = "اجاره کافیس آذر")
        val near = entry(second, 176_000_000)
        val p = progress(bill(), listOf(near, noted, sameMan), second, linked = listOf(lastMonth))
        assertEquals(refs(listOf(sameMan, noted, near)), refs(paymentSuggestions(p)))
    }

    @Test
    fun `near is within a tenth, nearest first, and never more than three`() {
        val a = entry(first, 180_000_000) // ۵۰۰ هزار تومان off
        val b = entry(first, 169_000_000) // ۶۰۰ off
        val c = entry(first, 181_000_000) // ۶۰۰ off, the same day: the newer hour first
            .let { it.copy(txn = it.txn.copy(at = it.txn.at + 3_600_000L)) }
        val d = entry(first, 160_000_000) // ۱٫۵ میلیون off: within a tenth, but the fourth
        val far = entry(first, 150_000_000) // ۲٫۵ off: past a tenth of ۱۷٫۵
        val p = progress(bill(), listOf(far, d, b, a, c))
        assertEquals(refs(listOf(a, c, b)), refs(paymentSuggestions(p)))
        assertEquals(PAYMENT_SUGGESTIONS, paymentSuggestions(p).size)
        assertFalse(far.txn.ref in refs(paymentSuggestions(progress(bill(), listOf(far)))))
    }

    @Test
    fun `a payment made before the due before this one answered that one`() {
        val firstRent = entry(first, rent)
        val early = entry(first - 2, rent) // not linked, but it is from before ۵ آبان
        val thisMonth = entry(second - 1, rent)
        val p = progress(bill(), listOf(early, thisMonth), second, linked = listOf(firstRent))
        assertEquals(refs(listOf(thisMonth)), refs(paymentSuggestions(p)))
        // Not offered is not gone: the search still finds it.
        assertEquals(refs(listOf(thisMonth, early)), refs(paymentSearch(p, "۱۷٫۵")))
    }

    // ---- what a search finds ----

    @Test
    fun `a search finds any row she could link, by the ledger's own matching, newest first`() {
        val cafe = entry(first - 3, 2_500_000, merchant = "کافه دنج", category = "کافی‌شاپ")
        val noted = entry(first - 2, 40_000_000, note = "قسط یخچال", bank = "SAMAN")
        val bills = entry(first - 1, 180_000_000, category = "قبض‌ها")
        val p = progress(bill(), listOf(cafe, noted, bills))
        // None of the three is near ۱۷٫۵ except the last, so the search is the only way to the others.
        assertEquals(refs(listOf(bills)), refs(paymentSuggestions(p)))
        assertEquals(refs(listOf(cafe)), refs(paymentSearch(p, "دنج")))
        assertEquals(refs(listOf(noted)), refs(paymentSearch(p, "یخچال")))
        assertEquals(refs(listOf(bills)), refs(paymentSearch(p, "قبض ها")))
        assertEquals(refs(listOf(noted)), refs(paymentSearch(p, "سامان")))
        // The amount in whichever digits the keyboard has: ۱۸ میلیون تومان is 180000000 Rial.
        for (q in listOf("18", "۱۸", "١٨")) assertEquals(q, refs(listOf(bills)), refs(paymentSearch(p, q)))
        assertEquals(refs(listOf(bills, noted, cafe)), refs(paymentSearch(p, "")))
        assertTrue(paymentSearch(p, "دیجی‌کالا").isEmpty())
    }

    @Test
    fun `a row already linked, somebody else's, or money in, is not found`() {
        val mine = entry(second, rent, merchant = "صاحبخونه")
        val paysPhone = entry(second, rent, merchant = "صاحبخونه")
        val his = entry(second, rent, merchant = "صاحبخونه", owner = "b".repeat(32))
        val incoming = entry(second, rent, merchant = "صاحبخونه", direction = "in")
        val linked = entry(first, rent, merchant = "صاحبخونه")
        val p = installmentProgress(
            bill(),
            mapOf(linked.txn.ref to InstallmentLink("rent", rent), paysPhone.txn.ref to InstallmentLink("phone", rent)),
            listOf(mine, paysPhone, his, incoming, linked),
            second,
        )
        assertEquals(refs(listOf(mine)), refs(paymentSearch(p, "صاحبخونه")))
        assertEquals(refs(listOf(mine)), refs(paymentSuggestions(p)))
        assertEquals(refs(listOf(linked)), refs(p.payments))
    }

    @Test
    fun `nothing matching is said with what she typed and the way on`() {
        assertEquals(
            "برای «${bidi("دیجی")}» بین خرج‌هات چیزی پیدا نشد. اگه نقدی یا از جای دیگه دادی، همین‌جا ثبتش کن.",
            paymentNoMatchFa("  دیجی "),
        )
        assertEquals("۸ تای دیگه هم پیدا شد؛ دقیق‌تر بنویس تا کمتر بشن.", paymentMoreFa(8))
        assertEquals("۹ پرداخت قدیمی‌تر", paymentsOlderFa(9))
    }

    // ---- how a row reads ----

    @Test
    fun `a row is titled by its merchant, else her note, else its category`() {
        val today = jalaliDay(1405, 9, 14)
        val tuesday = jalaliDay(1405, 8, 12)
        val rows = listOf(
            entry(tuesday, 180_000_000, merchant = "علی رضایی", note = "اجاره", category = "خانه و کاشانه"),
            entry(today - 1, 180_000_000, note = "اجاره آبان", bank = "BLU"),
            entry(today, rent, category = "قبض‌ها", manual = true),
        )
        val lines = paymentLines(rows, rent, today)
        assertEquals(listOf("علی رضایی", "اجاره آبان", "قبض‌ها"), lines.map { it.title })
        // Her note under a merchant, the day in دفتر's words without this year, and the bank by name.
        assertEquals(listOf("اجاره، سه‌شنبه ۱۲ آبان، بانک ملت", "دیروز، بلو بانک", "امروز"), lines.map { it.sub })
        assertEquals(listOf(false, false, true), lines.map { it.exact })
        assertEquals("جمعه ۱ فروردین ۱۴۰۴", paymentDayFa(jalaliDay(1404, 1, 1), today))
    }

    @Test
    fun `two rows that would read alike say what differs`() {
        val today = jalaliDay(1405, 9, 14)
        val day = jalaliDay(1405, 9, 3)
        // The screenshot's pair: one category, one day, one amount.
        val morning = entry(day, 160_000_000, hour = 9)
        val evening = entry(day, 160_000_000, hour = 18)
        val other = entry(day, 150_000_000, hour = 9)
        val timed = paymentLines(listOf(morning, evening, other), rent, today)
        assertEquals(
            listOf("سه‌شنبه ۳ آذر، بانک ملت، ${bidi("۰۹:۰۰")}", "سه‌شنبه ۳ آذر، بانک ملت، ${bidi("۱۸:۰۰")}", "سه‌شنبه ۳ آذر، بانک ملت"),
            timed.map { it.sub },
        )
        // No minute recorded on either: the card's last digits.
        val cards = paymentLines(listOf(entry(day, 160_000_000, mask = "6104****1234"), entry(day, 160_000_000, mask = "5678")), rent, today)
        assertEquals(
            listOf("سه‌شنبه ۳ آذر، بانک ملت، کارت یا حساب ${bidi("۱۲۳۴")}", "سه‌شنبه ۳ آذر، بانک ملت، کارت یا حساب ${bidi("۵۶۷۸")}"),
            cards.map { it.sub },
        )
        for (lines in listOf(timed, cards)) {
            assertEquals(lines.size, lines.map { Triple(it.title, it.sub, it.entry.txn.amountRial) }.distinct().size)
        }
    }
}
