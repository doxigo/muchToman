package com.doxigo.muchtoman

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** One place a price is read from. [address] is what the row prints, [url] what it opens. */
class RateSource(val name: String, val address: String, val url: String = "https://$address/")

/** What a set of sources prices, the sources in the order they are asked, and what to know about them. */
class SourceGroup(val title: String, val sources: List<RateSource>, val notes: List<String> = emptyList())

/**
 * Every source behind a price in the copy Bazaar and Myket carry, in the order the rates Worker's
 * `/rates/official` asks them (worker/src/index.ts), plus the bourse, which the phone reads itself.
 * Bazaar's rules take currency, gold and coins from official sources only, and ask for every source
 * to be credited inside the app; only that copy shows this page ([BuildConfig.STORE]). The GitHub
 * builds and the PWA read the market feed and have neither the page nor the doors to it.
 */
val STORE_SOURCES: List<SourceGroup> = listOf(
    SourceGroup(
        "ارز، طلا و سکه",
        listOf(
            RateSource("اقتصادنیوز", "eghtesadnews.com/markets", "https://www.eghtesadnews.com/markets/dollar"),
            RateSource("اتحادیهٔ طلا و جواهر تهران", "estjt.ir/price", "https://www.estjt.ir/price/"),
            RateSource("بانک مرکزی اروپا", "ecb.europa.eu", "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html"),
        ),
        listOf(
            "وقتی اقتصادنیوز جواب نده، نرخ طلا و سکه از اتحادیه میاد.",
            "نرخ کرون نروژ از روی نرخ یورو و برابری بانک مرکزی اروپا حساب می‌شه.",
            "سکهٔ پارسیان نرخ رسمی نداره. به وزن طلاش حساب می‌شه، بدون اجرت.",
            "نقره توی این منابع نرخ نداره. می‌تونی نرخش رو دستی وارد کنی.",
        ),
    ),
    SourceGroup(
        "رمزارز",
        listOf(
            RateSource("بیت‌پین", "bitpin.ir"),
            RateSource("نوبیتکس", "nobitex.ir"),
            RateSource("تترلند", "tetherland.com"),
            RateSource("کوین‌گکو", "coingecko.com", "https://www.coingecko.com/"),
            RateSource("کوکوین", "kucoin.com", "https://www.kucoin.com/"),
            RateSource("او‌کی‌اکس", "okx.com", "https://www.okx.com/"),
        ),
        listOf("نرخ دلار در روزهای قبل از نصب برنامه هم از معامله‌های نوبیتکس حساب می‌شه."),
    ),
    SourceGroup(
        "بورس و صندوق‌ها",
        listOf(
            RateSource("مدیریت فناوری بورس تهران", "tsetmc.com", "https://www.tsetmc.com/"),
            RateSource("مفید", "emofid.com", "https://www.emofid.com/"),
        ),
    ),
    SourceGroup(
        "ماشین",
        listOf(RateSource("همراه‌مکانیک", "hamrah-mechanic.com/carprice", "https://www.hamrah-mechanic.com/carprice/")),
    ),
)

const val SOURCES_FA = "منابع نرخ‌ها"

/** Why these sources and not the open market's: the stores' rules, said plainly. */
const val SOURCES_LEAD_FA =
    "به‌خاطر قوانین فروشگاه‌های برنامه، نرخ ارز و طلا و سکه توی این نسخه فقط از منابعی میاد که " +
        "اون‌ها قبول دارن. برای همین ممکنه با نسخهٔ گیت‌هاب کمی فرق داشته باشه."

/** What an unreachable source does to her total: an old figure, or one that is named and left out. */
const val SOURCES_DOWN_FA =
    "ممکنه بعضی از این منابع گاهی در دسترس نباشن. اون وقت یا آخرین نرخی که گرفتیم می‌مونه، یا کنار " +
        "اون دارایی می‌نویسیم «نرخش پیدا نشد» و توی جمع حسابش نمی‌کنیم."

/**
 * The build that reads the open market, on its release page. github.com often fails to load from
 * Iran without a VPN; `/download` on the rates Worker serves the same APK if that turns out to matter.
 */
private const val GITHUB_BUILD = "https://github.com/doxigo/muchToman/releases/latest"

/** What the GitHub build has over this one. Same package and key, so it goes in over this copy. */
const val GITHUB_BUILD_FA =
    "نسخهٔ گیت‌هاب نرخ‌هاش رو از بازار آزاد می‌گیره و نقره و سکهٔ پارسیان هم توش نرخ دارن. روی همین " +
        "نسخه نصب می‌شه و اطلاعاتت سر جاش می‌مونه."

/** «منابع نرخ‌ها»: where every price comes from, each row opening the source it names. */
@Composable
internal fun SourcesPage(onBack: () -> Unit) {
    val context = LocalContext.current
    SettingsPage(SOURCES_FA, onBack) {
        for (text in listOf(SOURCES_LEAD_FA, SOURCES_DOWN_FA)) {
            Text(
                text,
                fontSize = 15.sp,
                lineHeight = 26.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(start = Space.xs, end = Space.xs, bottom = Space.s),
            )
        }
        Text(
            GITHUB_BUILD_FA,
            fontSize = 15.sp,
            lineHeight = 26.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(start = Space.xs, end = Space.xs, bottom = Space.m),
        )
        PillButton("گرفتن نسخهٔ گیت‌هاب", { openUrl(context, GITHUB_BUILD) }, block = true)
        for (group in STORE_SOURCES) {
            SectionLabel(group.title)
            group.sources.forEachIndexed { index, source ->
                SourceRow(source, index, group.sources.size) { openUrl(context, source.url) }
            }
            for (note in group.notes) {
                Text(
                    note,
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = Space.m, start = Space.xs, end = Space.xs),
                )
            }
        }
    }
}

/** The way to [SourcesPage] from the foot of دارایی, under the figures it accounts for. */
@Composable
internal fun SourcesDoor(onOpen: () -> Unit) {
    Row(
        Modifier
            .padding(edge)
            .padding(top = Space.l)
            .fillMaxWidth()
            .clip(RoundedCornerShape(Radius.card))
            .clickable(role = Role.Button, onClick = onOpen)
            .heightIn(min = 48.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(SOURCES_FA, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Icon(
            Icons.AutoMirrored.Rounded.KeyboardArrowRight,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(18.dp),
        )
    }
}

/** No disc: a column of the same globe says nothing the address under each name does not. */
@Composable
private fun SourceRow(source: RateSource, index: Int, count: Int, onClick: () -> Unit) {
    Box(
        Modifier
            .fillMaxWidth()
            .clip(bandShape(index, count))
            .background(MaterialTheme.colorScheme.surface),
    ) {
        Row(
            Modifier
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 56.dp)
                .padding(horizontal = Space.l, vertical = Space.m),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(source.name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    bidi(source.address),
                    fontSize = 13.sp,
                    lineHeight = 20.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 2.dp),
                )
            }
            Icon(
                Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (index < count - 1) {
            HorizontalDivider(
                color = MaterialTheme.colorScheme.outlineVariant,
                modifier = Modifier.align(Alignment.BottomStart).padding(start = Space.l),
            )
        }
    }
}
