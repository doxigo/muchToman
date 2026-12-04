package com.doxigo.muchtoman

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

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

/** A brand or a model as `/cars` lists it; [from]/[to] are a model's year span, when the source has one. */
@Serializable
data class CarOption(val id: String, val name: String, val from: Int? = null, val to: Int? = null)

@Serializable
data class CarYear(val year: Int, val trim: String = "", val toman: Long)

/** `/cars/<brand>/<model>`: one price per year, newest first. */
@Serializable
data class CarYears(val updatedAt: Long = 0L, val years: List<CarYear> = emptyList())

@Serializable
private data class CarBrands(val brands: List<CarOption> = emptyList())

@Serializable
private data class CarModels(val models: List<CarOption> = emptyList())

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

private fun List<CarOption>.clean() = mapNotNull { o ->
    val name = o.name.trim().take(MAX_CAR_NAME)
    o.copy(name = name).takeIf { o.id.isNotBlank() && o.id.length <= MAX_CAR_NAME && name.isNotEmpty() }
}

suspend fun fetchCarBrands(ratesUrl: String): Result<List<CarOption>> =
    fetchCarsBody(ratesUrl, emptyList()).map { CARS_JSON.decodeFromString<CarBrands>(it).brands.clean() }

suspend fun fetchCarModels(ratesUrl: String, brand: String): Result<List<CarOption>> =
    fetchCarsBody(ratesUrl, listOf(brand)).map { CARS_JSON.decodeFromString<CarModels>(it).models.clean() }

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

// ─────────────────────────── the words ───────────────────────────

/** The source's names mix scripts ("پژو 206", "Q4 e-tron"): Persian digits in a Persian name only. */
internal fun carText(s: String): String = if (s.any { it in '؀'..'ۿ' }) faDigits(s) else bidi(s)

/** «پژو ۲۰۶ مدل ۱۴۰۲». */
fun carNameFa(car: CarLink): String = "${carText(car.name)} مدل ${faYear(car.year)}"

/** A price under a day old is today's; anything older says how old, since today's did not come. */
fun carFresh(car: CarLink, now: Long): Boolean = now - car.pricedAt < DAY_MS

/** The row's second line: which car, and which figure is the one shown. */
fun carNoteFa(car: CarLink, now: Long): String =
    if (carFresh(car, now)) "${carNameFa(car)}، قیمت بازار"
    else "${carNameFa(car)}، قیمت ${faAgo(car.pricedAt, now)}"

/** The sheet's card, under the price. */
fun carStatusFa(car: CarLink, now: Long): String =
    if (carFresh(car, now)) "قیمت بازار، ${faAgo(car.pricedAt, now)}"
    else "قیمت امروز نیومد؛ قیمت ${faAgo(car.pricedAt, now)} نشون داده می‌شه"

/** Only when the source names a trim: hers may be worth more, and typing her own is the way to say so. */
fun carTrimFa(trim: String): String = "قیمت برای ${carText(trim)}؛ اگه ماشینت تیپ بالاتریه، قیمت رو خودت بنویس."
