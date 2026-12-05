package com.doxigo.muchtoman

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.text.Normalizer

/** The catalogue's «خودرو» ([STATIC_CATALOG]), the one asset that can name a model. */
const val CAR_ID = "car"

/**
 * A «خودرو» that names which car it is, priced at the market's used-car price — the rates Worker's
 * `/cars` (DEVELOPMENT.md § Sources). pwa/src/cars.ts is the same file.
 *
 * Stored the way a wallet is: the link sits on the [Holding] (or the [Wanted]) and [Holding.amount]
 * is the price, rewritten whenever `/cars` quotes the car's year — so the total, the history, the
 * widget and the family share read a car exactly as they always have, with no second path. An
 * unpicked car has no link and keeps the figure she typed. A refresh that gets nothing — `/cars`
 * down, the model or the year gone from the source — changes nothing, so the last good price stays
 * with its age ([CarLink.pricedAt]) and is never replaced by a zero.
 *
 * Two things are fetched, on two clocks. The catalogue — every brand and its models, no prices — is
 * one answer kept on the phone ([CarCatalog], `Store.carCatalog`) and asked for again a week later,
 * and only from a car's own sheet, so a phone with no car never asks. The prices are a model's
 * years, fresh each time: when she taps a model in the picker, and beside every rates fetch for the
 * cars she picked.
 *
 * ponytail: no daily price chart for a car. [recordRates] keys by asset type and a car model is not
 * one; the day-to-day total already carries the car. Add when asked: record `car:<brand>/<model>/<year>`
 * through [recordedRateIds] and the `live` map, and show [RateTrend] for a linked car.
 */
@Serializable
data class CarLink(
    /** `/cars` brand id, e.g. "irankhodro". */
    val brand: String,
    /** `/cars` model id within it, e.g. "peugeot206". */
    val model: String,
    /** As the source writes it: 1402 for an Iranian-made car, 2024 for an import. */
    val year: Int,
    /** The source's own name for the model, e.g. "پژو 206". */
    val name: String,
    /** The trim the price is for, usually the base one; blank when the source names none. */
    val trim: String = "",
    /** When the Worker read the price now in the amount. */
    val pricedAt: Long = 0L,
) {
    /** One `/cars` fetch per model, however many years and holdings share it. */
    val path: String get() = "$brand/$model"
}

/** A brand or a model as the catalogue lists it. */
@Serializable
data class CarOption(val id: String, val name: String)

/** [alt] is what else people call the brand («vw»), sent by the Worker with the list. */
@Serializable
data class CarBrand(val id: String, val name: String, val alt: List<String> = emptyList(), val models: List<CarOption> = emptyList())

/** `/cars/catalog` as this phone last got it, and when. No brands is no catalogue yet. */
@Serializable
data class CarCatalog(val fetchedAt: Long = 0L, val brands: List<CarBrand> = emptyList())

@Serializable
data class CarYear(val year: Int, val trim: String = "", val toman: Long)

/** `/cars/<brand>/<model>`: one price per year, newest first. */
@Serializable
data class CarYears(val updatedAt: Long = 0L, val years: List<CarYear> = emptyList())

/** The models to ask `/cars` about: only cars she picked. A phone with no picked car asks nothing. */
fun carPaths(holdings: List<Holding>, wanted: List<Wanted>): Set<String> =
    (holdings.mapNotNull { it.car } + wanted.mapNotNull { it.car }).mapTo(LinkedHashSet()) { it.path }

/** [car] repriced from [prices], with the price; null where they quote nothing for its year. */
fun carQuote(car: CarLink, prices: Map<String, CarYears>): Pair<CarLink, Double>? {
    val quote = prices[car.path] ?: return null
    val year = quote.years.firstOrNull { it.year == car.year } ?: return null
    return car.copy(trim = year.trim, pricedAt = quote.updatedAt) to year.toman.toDouble()
}

/** Every picked car at today's price; anything [prices] does not quote keeps the price it had. */
fun priceCars(holdings: List<Holding>, prices: Map<String, CarYears>): List<Holding> = holdings.map { h ->
    h.car?.let { carQuote(it, prices) }?.let { (car, toman) -> h.copy(car = car, amount = toman) } ?: h
}

fun priceWantedCars(wanted: List<Wanted>, prices: Map<String, CarYears>): List<Wanted> = wanted.map { w ->
    w.car?.let { carQuote(it, prices) }?.let { (car, toman) -> w.copy(car = car, amount = toman) } ?: w
}

// ─────────────────────────── fetching ───────────────────────────

private val CARS_JSON = Json { ignoreUnknownKeys = true }
private const val MAX_CARS_RESPONSE_BYTES = 256 * 1024
private const val MAX_CAR_NAME = 64

/** A path segment: some ids carry spaces ("max motor"), which URLEncoder would turn into «+». */
private fun segment(id: String) = URLEncoder.encode(id, "UTF-8").replace("+", "%20")

/** `/cars[/<brand>[/<model>]]` at the rates origin, as [fetchWalletBalance] asks it. */
private suspend fun fetchCarsBody(ratesUrl: String, ids: List<String>): Result<String> = withContext(Dispatchers.IO) {
    runCatching {
        val rates = URL(ratesUrl)
        val path = (listOf("cars") + ids.map(::segment)).joinToString("/", prefix = "/")
        val conn = (URL(rates.protocol, rates.host, rates.port, path).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 15_000
            requestMethod = "GET"
            instanceFollowRedirects = false
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Connection", "close")
        }
        try {
            val code = conn.responseCode
            if (code !in 200..299) error("HTTP $code")
            conn.inputStream.use { it.readUtf8Limited(MAX_CARS_RESPONSE_BYTES) }
        } finally {
            conn.disconnect()
        }
    }
}

private fun CarOption.clean(): CarOption? {
    val cleaned = name.trim().take(MAX_CAR_NAME)
    return copy(name = cleaned).takeIf { id.isNotBlank() && id.length <= MAX_CAR_NAME && cleaned.isNotEmpty() }
}

/** The body of `/cars/catalog`, cleaned: a brand with nothing under it has nothing to pick. */
internal fun parseCarCatalog(body: String): List<CarBrand> {
    val brands = CARS_JSON.decodeFromString<CarCatalog>(body).brands.mapNotNull { b ->
        val brand = CarOption(b.id, b.name).clean() ?: return@mapNotNull null
        val models = b.models.mapNotNull { it.clean() }
        val alt = b.alt.map { it.trim().take(MAX_CAR_NAME) }.filter { it.isNotEmpty() }
        CarBrand(brand.id, brand.name, alt, models).takeIf { models.isNotEmpty() }
    }
    if (brands.isEmpty()) error("empty car catalogue")
    return brands
}

/** `/cars/catalog`: every brand with its models, no prices. */
suspend fun fetchCarCatalog(ratesUrl: String): Result<List<CarBrand>> =
    fetchCarsBody(ratesUrl, listOf("catalog")).mapCatching(::parseCarCatalog)

/** A year with no positive, plausible price is dropped here, so nothing downstream can price at zero. */
suspend fun fetchCarYears(ratesUrl: String, brand: String, model: String): Result<CarYears> =
    fetchCarsBody(ratesUrl, listOf(brand, model)).map { body ->
        val parsed = CARS_JSON.decodeFromString<CarYears>(body)
        if (parsed.updatedAt <= 0L) error("invalid cars timestamp")
        parsed.copy(
            years = parsed.years
                .filter { it.toman > 0 && it.toman <= MAX_PLAUSIBLE_RIAL / 10 }
                .map { it.copy(trim = it.trim.trim().take(MAX_CAR_NAME)) },
        )
    }

// ─────────────────────────── the catalogue, kept ───────────────────────────

/** New models come a few times a year; a week keeps the list honest without asking on every open. */
const val CAR_CATALOG_AGE_MS = 7 * DAY_MS

/** Nothing kept yet, a week old, or stamped in the future by a clock that has since been set back. */
fun carCatalogStale(kept: CarCatalog, now: Long): Boolean =
    kept.brands.isEmpty() || now - kept.fetchedAt >= CAR_CATALOG_AGE_MS || kept.fetchedAt > now

/**
 * The picker's lists: [kept], when that is under a week old; otherwise one `/cars/catalog`, stamped
 * [now] for the caller to keep. A fetch that fails gives back what was kept, quietly — an old list
 * still picks a car — which is an empty catalogue only when there has never been one.
 */
suspend fun wantedCarCatalog(kept: CarCatalog, now: Long, fetch: suspend () -> Result<List<CarBrand>>): CarCatalog =
    if (!carCatalogStale(kept, now)) kept else fetch().getOrNull()?.let { CarCatalog(now, it) } ?: kept

/** What the picker draws: the list, and whether the first ask for one came back with nothing. */
data class CarCatalogView(val catalog: CarCatalog = CarCatalog(), val failed: Boolean = false)

// ─────────────────────────── finding a car ───────────────────────────

private val MARKS = Regex("\\p{M}+")
private val NOT_NAME = Regex("[^\\p{L}\\p{N}]|ـ")
private val DOUBLED = Regex("(\\p{L})\\1+")
private val LATIN_RUN = Regex("[A-Za-z]+")

/**
 * What a name is matched by: lower case, Latin digits, Persian letters for their Arabic twins, no
 * accents or hamzas («آ» is «ا», «š» is «s»), nothing that is not a letter or a digit, and a doubled
 * letter once — so «ID.4», «id 4» and «ID4» are one key, «آئودی» answers to «ائودی», and «passat»
 * finds the source's own «pasat».
 */
fun carKey(s: String): String {
    val folded = buildString {
        for (c in Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD).replace(MARKS, "")) {
            append(
                when (c) {
                    'ي' -> 'ی'
                    'ك' -> 'ک'
                    'ة' -> 'ه'
                    in '۰'..'۹' -> '0' + (c - '۰')
                    in '٠'..'٩' -> '0' + (c - '٠')
                    else -> c
                },
            )
        }
    }
    return folded.replace(NOT_NAME, "").replace(DOUBLED, "$1")
}

/** A Latin letter's name, as it is written when a model is said aloud: «آی‌دی ۴», «سی‌اس ۳۵». */
private val LETTER_FA = mapOf(
    'a' to "ای", 'b' to "بی", 'c' to "سی", 'd' to "دی", 'e' to "ای", 'f' to "اف", 'g' to "جی", 'h' to "اچ", 'i' to "آی",
    'j' to "جی", 'k' to "کی", 'l' to "ال", 'm' to "ام", 'n' to "ان", 'o' to "او", 'p' to "پی", 'q' to "کیو", 'r' to "آر",
    's' to "اس", 't' to "تی", 'u' to "یو", 'v' to "وی", 'w' to "دبلیو", 'x' to "ایکس", 'y' to "وای", 'z' to "زد",
)

/** «فولکس ID4» as «فولکس آی‌دی ۴»: runs of up to three Latin letters read out; a word («cross») is left. */
private fun carSpelled(name: String): String? =
    if (!LATIN_RUN.containsMatchIn(name)) null
    else carKey(
        LATIN_RUN.replace(name) { run ->
            if (run.value.length <= 3) run.value.lowercase().map { LETTER_FA.getValue(it) }.joinToString("") else run.value
        },
    )

/** A brand with each name's keys worked out once, not on every letter she types. */
class CarIndexed(val brand: CarBrand) {
    val keys: List<String> = (listOf(brand.name, brand.id) + brand.alt).map(::carKey)
    val models: List<Pair<CarOption, List<String>>> = brand.models.map { m ->
        m to listOfNotNull(carKey(m.name), carKey(m.id), carSpelled(m.name))
    }
}

fun carIndex(brands: List<CarBrand>): List<CarIndexed> = brands.map(::CarIndexed)

/** A row of the answer: a brand to open ([model] null), or a model to price. */
data class CarHit(val brand: CarBrand, val model: CarOption?)

private const val MAX_CAR_HITS = 40

/**
 * Brands and models that answer to [query], by Persian name, Latin id, a brand's other names or a
 * model spelled out — across every brand, so «ID4» finds the car without knowing it is a فولکس.
 * Brands first; then models whose name starts with what she typed and models that hold it anywhere;
 * failing both, those that hold each word somewhere between the model and its brand («vw id4», «۲۰۶ پژو»).
 * A model listed under two brands (پراید is سایپا's too) is given once. [within] keeps to one brand's
 * models. Nothing for an empty query: the caller shows its own list.
 */
fun searchCars(index: List<CarIndexed>, query: String, within: String? = null): List<CarHit> {
    val needle = carKey(query)
    if (needle.isEmpty()) return emptyList()
    val words = query.trim().split(Regex("\\s+")).map(::carKey).filter { it.isNotEmpty() }
    fun List<String>.has(part: String) = any { it.contains(part) }
    val brands = mutableListOf<Pair<Int, CarHit>>()
    val models = mutableListOf<Pair<Int, CarHit>>()
    val seen = HashSet<Pair<String, String>>()
    for (b in index) {
        if (within != null && b.brand.id != within) continue
        if (within == null && b.keys.has(needle)) {
            brands += (if (b.keys.any { it.startsWith(needle) }) 0 else 1) to CarHit(b.brand, null)
        }
        for ((model, keys) in b.models) {
            val rank = when {
                keys.any { it.startsWith(needle) } -> 0
                keys.has(needle) -> 1
                words.size > 1 && words.any { keys.has(it) } && words.all { keys.has(it) || b.keys.has(it) } -> 2
                else -> continue
            }
            if (seen.add(model.id to model.name)) models += rank to CarHit(b.brand, model)
        }
    }
    // Word by word is the fallback: short words («آی», «دی», «۴») sit inside too many other names.
    val whole = models.filter { it.first < 2 }
    return brands.sortedBy { it.first }.map { it.second } +
        (whole.ifEmpty { models }).sortedBy { it.first }.take(MAX_CAR_HITS).map { it.second }
}

// ─────────────────────────── the words ───────────────────────────

/**
 * The source's names mix scripts («پژو 206», «فولکس ID4», «Q4 e-tron»): a number standing alone in a
 * Persian name takes Persian digits, one that is part of a Latin name («ID4», «X22») stays as written.
 */
internal fun carText(s: String): String =
    if (s.none { it in '؀'..'ۿ' }) bidi(s)
    else s.split(' ').joinToString(" ") { word -> if (LATIN_RUN.containsMatchIn(word)) word else faDigits(word) }

/** «پژو ۲۰۶ مدل ۱۴۰۲». */
fun carNameFa(car: CarLink): String = "${carText(car.name)} مدل ${faYear(car.year)}"

/** «۱۱ ماشین», under a brand in the picker. */
fun carCountFa(models: Int): String = "${faDigits(models.toString())} ماشین"

/** A price under a day old is today's; anything older says how old, since today's did not come. */
fun carFresh(car: CarLink, now: Long): Boolean = now - car.pricedAt < DAY_MS

/** The row's second line: which car, and which figure is the one shown. */
fun carNoteFa(car: CarLink, now: Long): String =
    if (carFresh(car, now)) "${carNameFa(car)}، قیمت روز بازار"
    else "${carNameFa(car)}، قیمت ${faAgo(car.pricedAt, now)}"

/** The sheet's card, under the price. */
fun carStatusFa(car: CarLink, now: Long): String =
    if (carFresh(car, now)) "قیمت روز بازار، ${faAgo(car.pricedAt, now)} به‌روز شد"
    else "قیمت امروز نیومد؛ قیمت ${faAgo(car.pricedAt, now)} نشون داده می‌شه"

/** What «خودکار» does, said under the choice while she is still typing the figure herself. */
const val CAR_AUTO_FA = "با «خودکار»، قیمت روز بازار برای مدل و سال ماشینت میاد و خودش به‌روز می‌شه."

/** Only when the source names a trim: hers may be worth more, and typing her own is the way to say so. */
fun carTrimFa(trim: String): String = "قیمت برای ${carText(trim)}؛ اگه ماشینت تیپ بالاتریه، «دستی» رو بزن و قیمت رو خودت بنویس."
