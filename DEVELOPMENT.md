# Development

```
app/      Android app (Kotlin + Compose)
worker/   Cloudflare Worker that serves prices and public-wallet balances
sync/     Cloudflare Worker + Durable Object for encrypted family sync
pwa/      the same app for iPhone users, served by sync/
```

The Worker normalises fiat, metal, coin, and crypto prices so the app only ever multiplies
`amount × rate`. TSETMC is the one exception: it rejects Cloudflare traffic, so the phone
fetches it directly only while the stock picker is used or a stock is held.

## Building

Needs Android Studio (for the SDK) or a standalone Android SDK + JDK 17.

```bash
./gradlew installFullDev
```

`dev` installs beside the released app with its own data. `debug` can replace the released app
when a local release keystore is configured, so use it only when testing an in-place upgrade
and pass a `muchtoman.versionCode` at least as high as the installed release.

### Editions

Three flavours, `full`, `lite` and `store`, so every task name carries one: `installFullDev`,
`assembleLiteRelease`, and so on. `assembleRelease` builds all three.

`lite` is دارایی and nothing else — the app as it shipped through v1.0.4, for someone who wants
to know what their gold is worth and has no household to run. It installs as
`com.doxigo.muchtoman.lite` under the name «چقدر تومن دارم», so both can sit on one phone. `full`
keeps the released `com.doxigo.muchtoman`, which is why a v1.0.4 install upgrades into it in place
with its balances and categories intact.

The screen selection uses `BuildConfig.LITE` in `tabs` in `TabBar.kt`. The updater also uses
that flag to select the matching APK, and تنظیمات uses it to drop the doors whose rooms only the
full app reads: categories, the household, installment reminders and ledger health. In their
place lite gets a card that opens «نسخهٔ کامل», a preview of the full app's screens from
`app/src/main/res/drawable-nodpi/upgrade_*.webp` (made by `tools/site/assets.mjs`; the full
release's resource shrinker drops them) and a link to the full APK. Shared behavior stays common: a bank detection fix has to land in both APKs
without anyone remembering to do it twice, which is the entire reason this is a flavour and not a
second repository. The cost is that the lite APK carries the ledger code it never shows, so it is
fewer screens rather than a smaller download.

`store` is `full` as Bazaar and Myket carry it, and exists because of their rules: in December 2026
Bazaar turned v1.5.5 down for taking currency, gold and coin prices from bonbast and tgju, and for
not crediting its sources inside the app. It differs from `full` in three things, all off
`BuildConfig.STORE`: prices come from `/rates/official` (see Sources), «منابع نرخ‌ها» (`Sources.kt`,
from تنظیمات and the foot of دارایی) credits those sources, says why they were chosen and links the
GitHub build, and the GitHub update card never shows. Same package, key and version code as `full`,
so either installs over the other. The GitHub APKs and the PWA keep the
market feed. Figures differ slightly between the two, so a family with phones from both can see
slightly different totals.

Both builds talk to the deployed Worker, so a debug install behaves like the shipped app —
same prices, same wallet lookups. Point it somewhere else with `-Pmuchtoman.ratesUrl`:

```bash
cd worker && pnpm exec cf dev -- --port 8787
./gradlew installFullDebug -Pmuchtoman.ratesUrl=http://10.0.2.2:8787/rates
```

`10.0.2.2` is how the **emulator** reaches this machine; a physical device cannot route it at
all. On a real phone, tunnel through adb with `adb reverse tcp:8787 tcp:8787` and pass
`http://localhost:8787/rates`. Cleartext is limited to these two debug/dev hosts.

Getting this wrong fails quietly: prices keep rendering from the last cached fetch while every
wallet balance times out into "به‌روز نشد".

Tests are plain JVM, no device needed:

```bash
./gradlew testFullDebugUnitTest testLiteDebugUnitTest lint
./gradlew testStoreDebugUnitTest --tests '*EditionTest' --tests '*DiagnosticsTest'
```

Use `-Pmuchtoman.syncUrl` to point family sync at a local Worker. The emulator reaches a local
port through `10.0.2.2`; a physical phone needs `adb reverse`, as with the rates Worker.

Family records are encrypted on the client. The sync Worker stores routing metadata and
ciphertext only. A member's SMS sharing starts off, raw SMS bodies are never synchronized, and
disabling sharing publishes tombstones for that member's previously shared SMS transactions.

**A new record kind means the Worker ships first.** `asRecords` rejects an unknown `kind` for the
whole batch with a 400, so a phone that pushes one at a Worker which has not learned it yet does
not sync at all — not the new record, not the transactions beside it. Deploy `sync/`, then the
APK. Going the other way keeps sync running but loses records: an old client drops whatever it
cannot open or parse — a new kind, a new seal, a payload its parser refuses — and moves its cursor
past it, so updating alone never brings those records back.

**A release that teaches clients to read something new bumps `SYNC_READ_VERSION`** (`Sync.kt` and
`pwa/src/sync.ts`, kept equal). Every phone and browser that updates then pulls the household from
the start once, and applying is last-write-wins, so only the dropped records change anything.
Version 1 exists because record sealing changed in v1.3.2: one member's phone, still on v1.3.1,
dropped everything another member's phone wrote for five days. Its shared budgets read 150
million Toman lower than the other phone's, and stayed that way after it updated.
Version 2 is a shared goal or cap in another unit (`unitId`/`unitAmount` on the `goal` record). An
older build does not drop it — it ignores the two keys and stores the Toman figure the record keeps
for it — so `applyGoal` lands the same stamp from the same editor again, and the re-pull fills the
unit in over the row it holds.


The September 2026 family refresh failure was a deployment mismatch: production rejected
`note` and `goal` with `400 invalid_kind`. Android now sends record kinds in separate batches,
retains unsupported records for retry, and still pulls the household. The UI reports a service
compatibility error instead of blaming the internet. Budget and goal saves, edits and deletions
request sync immediately.

Family budgets and savings goals count only shared transactions. Excluded banks and unshared
SMS stay in personal figures. Once both phones have synced, they must use the same shared rows.
A total budget can coexist with category budgets; their amounts are never added together.
Duplicates mean the same category, period and personal/family scope. The editor prevents new
matching budgets and flags duplicates arriving from another phone. Choosing which cap to keep
publishes that choice and tombstones the other copies in one local transaction. Equal-time
choices use the existing member-id tie break.

```bash
cd pwa && pnpm install && pnpm run check
cd sync && pnpm install && pnpm run check
```

## The Worker

```bash
cd worker
pnpm install
pnpm run check
pnpm run deploy
```

`pnpm run deploy` refuses uncommitted changes in `worker/` and records the commit as the
version message (`tools/deploy-guard.sh`).

It is served from `rates.muchtoman.com`, **not** the `muchtoman-rates.milaniz.workers.dev`
address it also answers on. `workers.dev` is a common host for circumvention proxies, so Iran
filters the entire domain — DNS for it resolves to the `10.10.34.36` sinkhole — and Iran is
where the users are. Pointing the app at workers.dev fails in a peculiarly unhelpful way:
gold, ارز and سکه still list themselves, because that catalogue is compiled into the APK, so
only their prices go missing; رمزارز loses its whole section, because the coin list is the one
part of the catalogue that arrives over the network. It reads as "this app has no crypto"
rather than "the price server is unreachable". Keep the app pointed at a real domain.

`GET /rates` returns Toman-per-unit for every asset id, plus the picker's coin catalogue and
verified wallet-network options:

```json
{
  "updatedAt": 1785000000000,
  "toman": { "usd": 187000, "gold18": 17856318, "btc": 12062547606, ... },
  "coins": [
    {
      "id": "btc",
      "name": "بیت کوین",
      "icon": "https://rates.muchtoman.com/coin-icon?path=…",
      "wallets": [ { "network": "bitcoin", "networkFa": "بیت کوین" } ]
    }
  ],
  "sources": { "fiat_gold_coins": "ok via bonbast", "crypto_toman": "ok via bitpin", ... }
}
```

`POST /wallet-balance` reads one public wallet without changing anything on-chain:

```json
{ "network": "ethereum", "address": "0x...", "contract": "0x..." }
```

It returns `{ "amount": 1.23, "updatedAt": 1785000000000 }`. `contract` is empty for native
coins and comes from curated CoinGecko platform metadata for tokens. The endpoint supports
Bitcoin, Ethereum/ERC-20, native Solana, TRON/TRC-20, and EVM tokens on BSC, Arbitrum,
Polygon, Optimism, and Avalanche. Bad addresses return a stable `invalid_address` code;
upstream failures return `unavailable`, so the phone can keep the previous amount.

### Usage and crash reports

Everything the app reports about itself, which `Diagnostics.kt` holds on the phone:

- **The daily count.** The first rates fetch of a UTC day that she causes (never the background
  worker's) carries `X-MuchToman-Daily: <versionName> <installer package>`, in release builds
  only. The PWA sends `<version> pwa` through the sync Worker's `/rates` proxy, which passes that
  one header on. The Worker writes the two tokens to the `muchtoman_daily` Analytics Engine
  dataset. There is no identifier, so a day's rows count devices only because each sends once.
- **Crash reports.** An uncaught exception is written to `files/crash.txt` (class names and frames,
  never messages) and offered in a sheet on the next launch. `POST /crash` stores what she agrees
  to send in `muchtoman_crashes`. The PWA does not send crash reports: a browser error does not end
  the app the way it does on Android, extensions and failed fetches throw their own, and the bundle
  ships without source maps, so the reports would be noise.
- **The public page.** `muchtoman.com/usage` reads `muchtoman_daily` over the SQL API and shows
  totals per day, store and version, cached for an hour, plus a 7-day average, the record day and
  a running total. That total is phone-days, not people: with no identifier there is nothing to
  dedupe on. Days before the first count get no bar and no row. It never reads the crash dataset.
- **Feedback.** Not about the app but from her: تنظیمات ← درباره ← بازخورد posts
  `{message, contact, version, device}` to `POST /feedback` (the PWA through the sync Worker's proxy), and
  the Worker emails it to the developer through the `FEEDBACK` `send_email` binding, pinned in
  `cloudflare.config.ts` to that one recipient and to `feedback@muchtoman.com` as the sender. A contact
  that is plainly an address becomes the Reply-To. Device details include the model and OS version
  when available, and the page says so. Nothing is stored and the message
  is never logged. The zone has only Email Routing, so the binding can send only to a *verified
  destination address*: hey@ is one (`wrangler email routing addresses list`). A forwarding rule for
  hey@ alone does not make it one: until it was verified, every send failed with «destination
  address is not a verified address» and the form said «فرستاده نشد». A newly verified address took
  a few minutes to start working. Deploy this Worker before `sync/` and before any app release
  that has the form, or the form answers «فرستاده نشد» against a 404.

The Worker can only write the two datasets. Reading needs an API token with *Account Analytics:
Read* and nothing else, set once as secrets so the page can use it:

```bash
cd worker
pnpm exec wrangler secret put ANALYTICS_ACCOUNT_ID
pnpm exec wrangler secret put ANALYTICS_TOKEN
```

The crash reports, newest first, and one of them turned back into names with that release's
`mapping.txt` (see Releasing):

```bash
curl -s "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/analytics_engine/sql" \
  -H "Authorization: Bearer $TOKEN" \
  --data "SELECT timestamp, blob1 AS report FROM muchtoman_crashes ORDER BY timestamp DESC LIMIT 20 FORMAT JSONEachRow"
retrace mapping.txt trace.txt
```

### Sources

Two independent chains, because they fail independently. `sources` in every response names
which link actually answered.

**Both feeds are built ahead.** A build takes about 2 s, and with few phones per Cloudflare location
somebody was nearly always the one waiting for it. So a schedule builds each edition every five
minutes (`RATES_SCHEDULES` in `src/index.ts`, the same crons in `cloudflare.config.ts`) into the
`RATES` KV namespace, and a request reads the location's cache, then KV, and builds only when both
are empty. A scheduled build that lacks a price, or took one from a second choice, is not stored:
the last whole one stands for 15 minutes, three runs, then requests build their own as they did
before the schedule. So a source that refuses the schedule costs speed, never a price. CoinGecko is
the exception, because it refuses often: KuCoin or OKX price its side, and its last whole catalogue
of names and logos, kept in the same namespace, stands in for it.

- **Fiat, gold, coins:** `bonbast.com` → `tgju.org`. Bonbast quotes Toman directly; tgju
  quotes Rial and is divided by 10.
- **The store edition's fiat, gold and coins** (`GET /rates/official`, same shape, its own cache
  entry): `eghtesadnews.com` → `estjt.ir` for gold and coins. They are there because of the
  marketplaces' rules, not because they are better. Eghtesad News (Donya-e-Eqtesad group) quotes
  free-market Toman on two pages, `/markets/dollar` and `/markets/coin`, scraped a row at a time, so
  one can fail without the other. The Tehran gold union (estjt.ir) has gold and coins only and takes
  4–8 s, so it is asked only when the first has no gold. The krone is the euro over the European
  Central Bank's daily rate. Nobody here quotes silver, which is missing from the answer, or سکه
  پارسیان, which is valued at the gold in it: about 4% under the market for 1 gram, about 14% under
  for 100 سوت. **Any of these may be unreachable at times**; a currency that is missing reads «نرخش
  پیدا نشد» rather than a guess. As of 2026-12-16, `ice.ir` answers Cloudflare with a 403 and
  `fxmarketrate.cbi.ir` times out; `cbi.ir` answers, with the transfer rate, some 30% under the
  market, so it must never become a fallback. `tasnimnews.ir` has a fuller table and is on the US
  sanctions list: left out on purpose. `sources.fiat_gold_coins` in the response says which one
  answered. Everything below is shared by both feeds except tgju's silver and پارسیان pages.
- **Silver and سکه پارسیان:** tgju's own pages, `/gold-chart` and `/قیمت-سکه-پارسیان`, scraped
  a table row at a time. These have no second source and do not ride the chain above, because
  that chain stops at the first source that answers and bonbast — which answers nearly always
  — quotes neither. tgju's widget API is not used for them: it carries neither, and it returns
  HTTP 200 with an empty body once it decides you have asked too often.
- **Mofid's issue-and-redeem funds:** `emofid.com/funds/atieh/`, whose inline data carries every
  Mofid fund; `mofidFundNavs` takes each one's `cancelNav` (Rial, the redemption price). No
  second source. The seven ids (`MOFID_FUNDS` in `checks.ts`) are also static rows in
  `Catalog.kt` and `pwa/src/catalog.ts`, so a new fund is added in all three.
- **Crypto:** bitpin, with nobitex then tetherland as its Toman fallbacks; CoinGecko, with KuCoin
  then OKX as its USD fallbacks. Each fallback starts alongside the source ahead of it, so it
  costs no time when that one fails. The Iranian sources carry the Tehran premium. USD prices
  are cross-rated through whatever dollar rate the fiat chain produced. A build where any source
  failed logs `rates build degraded` with its `sources` (Workers Logs).
- **Cars:** `hamrah-mechanic.com/carprice/`, its own path rather than `/rates`, so a phone with
  no car never downloads it. `GET /cars` lists brands, `/cars/<brand>` its models with their
  year span, `/cars/<brand>/<model>` one Toman price per year with the trim it is for; each is
  one upstream page, read from its Next.js data on first ask and cached 12 hours per colo, and
  a path is checked against the level above before anything is fetched. No second source: it is
  the one public source found that prices used cars by year (bama.ir and iranjib quote only new
  cars; Divar and khodro45 value one car at a time through a form). It sits behind ArvanCloud,
  as bitpin does, and answers from the edge (local workerd cannot reach it). The clients
  (`Cars.kt`, `pwa/src/cars.ts`) ask only about cars she picked, one model path each beside
  every rates fetch, and write the price into the holding's amount the way a wallet read does; a
  model that does not answer keeps its last price and says how old it is. The PWA reaches it
  through `sync/`'s same-origin proxy, which passes `/cars` and `/cars/*` as it passes `/rates`
  (see «Deploying» for the order).
- **The car catalogue:** `GET /cars/catalog` is every brand with its models and no prices, the
  picker's lists in one answer (~36 KB, ~7 KB gzipped, `max-age` a day). The source has no such
  page, only one ~240 KB page per brand, so the Worker starts from a list shipped with it
  (`worker/src/carCatalog.json`, written by `pnpm run car-catalog`) and, once any brand in it is
  a week old, re-reads the twelve oldest behind the answer and keeps the result in the colo's
  cache; a source that is down leaves the list as it was. A brand's other names («vw», «بی ام
  دبلیو») ride along as `alt` from `CAR_BRAND_ALIASES`. A client keeps the answer (the
  `carCatalog` pref, off backups) and asks again after a week, only from a car's own sheet, so
  the picker opens with no wait and a phone with no car still asks `/cars` nothing; a refresh
  that fails keeps the kept list. Search is local: `carKey` folds case, digits, spacing, accents
  and doubled letters, and a model answers to its Persian name, its Latin id and its letters
  spelled out («آی‌دی ۴»); `app/src/test/resources/cars/search.json` pins both matchers.
  `/cars` and `/cars/<brand>` stay for app versions that walk the lists a level at a time.
- **Wallet balances:** mempool.space for Bitcoin, JSON-RPC for supported EVM networks and
  Solana, and TronGrid for TRON. These calls use public addresses only and are read-only.

Wallex and Binance answer Cloudflare's edge with a 403 and CoinGecko often with a 429 (probed
from the edge 2026-10-10), which is why the chains exist rather than single sources. If the
fiat chain fails entirely there is no dollar rate, so the Worker drops every USD-cross-rated
crypto price rather than inventing a conversion; coins with a Tehran Toman quote
(bitpin/nobitex/tetherland) keep publishing, because those never needed the dollar.

Every price passes relational plausibility checks before it is published — gold against the
dollar, mesghal against gold, silver far under gold, سکه against their gold content, پارسیان
monotonic in سوت, crypto's Tehran quote against its USD cross — and a failing asset is dropped
and named in `sources.plausibility`, never zeroed. The bands and their reasoning live in
`worker/src/checks.ts`, which is also where the Worker's tests point.

## Adding an asset

**Crypto: nothing to do** — anything in CoinGecko's top 250 is already in the picker.

**A new fiat currency** is two lines: one in `STATIC_CATALOG` in
[Catalog.kt](app/src/main/java/com/doxigo/muchtoman/Catalog.kt) and one in `BONBAST_MAP` /
`TGJU_MAP` in [worker/src/index.ts](worker/src/index.ts).

Check the two sources agree on the unit before adding one. Most currencies are quoted per
unit by both, but bonbast quotes JPY and AMD per 10 and IQD per 100 where tgju quotes all
three per 1 — mapping those straight across makes the holding wrong by that factor, but only
on whichever source answered, so it would be intermittent as well as wrong.

**Anything only tgju has** — silver, سکه پارسیان — comes from `fetchTgjuPage`, which reads
named rows off a price page. Give it the page path and a `slug -> app id` map. A row is
matched by `data-market-nameslug` **or** `data-market-row`, since neither is dependable
alone: the Parsian rows carry the name in the first and a bare number in the second, silver
does the reverse, and silver_999 ships an empty `nameslug` on some fetches.

**A new bank** is one line in `Bank` in [Sms.kt](app/src/main/java/com/doxigo/muchtoman/Sms.kt)
— the bank's name and the senders it writes from — plus one in `BankLogo` for its mark; the
`when` is exhaustive, so the compiler asks. A number is compared by its last ten digits, so
every form Android hands over for the same line matches (`+989999987641`, `989999987641`,
`09999987641`, `0999 998 7641` are one sender), and a shortcode is shorter than ten digits so
it matches itself. A lettered sender ID ("Refah Bank") is matched as its whole name, case and
spacing ignored.

The PWA keeps a mirror of the same table, `BANKS` in [sms.ts](pwa/src/sms.ts), which files each
message of a pasted Shortcuts bundle (`readBundle` in [paste.ts](pwa/src/paste.ts) documents the
format) under its sender's bank. `pwa/test/paste.test.ts` reads Sms.kt's `Bank` enum and fails
unless the two agree, so a new bank or sender lands in both in the same change.

## Releasing

A signed APK is built and attached to a GitHub Release whenever a tag is pushed, by
[release.yml](.github/workflows/release.yml):

```bash
git tag -a v1.0.1 -m 'سود بانکی رو دیگه اشتباه نمی‌خونه' && git push origin v1.0.1
```

**Annotate the tag, and write its message in Persian.** That message is what the app shows on
the update sheet to someone still running the old build — casual, one short line per change, no
commit subjects. The workflow copies it into the release body between `<!--fa-->` markers, the
Worker reads it back out of the GitHub API, and the phone caps it at six lines of 120
characters. A lightweight tag (`git tag v1.0.1`) has no message: the update card still appears
and the sheet simply lists nothing. The English `## Changes` list under it is the commit
subjects, for whoever is reading the diff rather than using the app.

The card is only for APK installs. A copy Cafe Bazaar, Myket or Play installed never shows it
(`installedByStore`): the store announces its own update once its review passes, and the card
would otherwise send that person to the GitHub build days early.

`versionName` comes from the tag, `versionCode` from arithmetic on it — `v1.2.3` → `1020300` —
so each release installs over the last. It used to be the CI run number, which resets to 1 if
the workflow file is renamed or the repo migrated, and a lower code makes every installed phone
refuse the update; the tag survives both. `mapping.txt` is attached beside the APK: R8 renames everything, so a
stack trace off someone's phone is unreadable without the map for that exact build, and the
build is gone the moment the runner is. `retrace mapping.txt trace.txt` turns one back into
names.

Before it publishes anything, the workflow boots an emulator, installs the APK it is about to
release and opens it, and fails if the app is not on screen afterwards. That step exists
because 1.0.2 shipped an APK that could not start at all: R8 shrank away a constructor
WorkManager reflects on, and every install died before the first frame. Nothing caught it,
because nothing had ever *run* the artifact — unit tests are JVM-only and never load the app,
and lint reads source rather than R8's output. **A release-only crash is invisible to both by
construction**, which is why the smoke test tests the APK rather than the code.

That is also the rule for anything added here later: a check that runs against `src/` cannot
tell you the shipped build works.

**The stores get their own APK.** Upload `muchtoman-store-vX.Y.Z.apk` to Bazaar and Myket, never the
full one: theirs reads the official sources their rules ask for (see Editions). It is on the GitHub
release in `muchtoman-store-vX.Y.Z.zip`, with its `mapping.txt`. Keep it zipped there. Obtainium
remembers which of a release's APKs a person chose by its place in the list, so a store `.apk` beside
the others would move full installs onto the store edition at their next update.

The Worker has to be deployed with `/rates/official` before the first store release, or that copy
has no prices at all.

### Signing setup (once)

```bash
keytool -genkeypair -v -keystore muchtoman-release.jks -alias muchtoman \
  -keyalg RSA -keysize 4096 -validity 10000
```

For local release builds, a gitignored `keystore.properties` in the repo root:

```properties
storeFile=muchtoman-release.jks
storePassword=…
keyAlias=muchtoman
keyPassword=…
```

Without it the release build still compiles, just unsigned — it never falls back to the debug
key. **Back up the .jks**: lose it and no future build can install over an existing one.

CI needs the same four values as repo secrets, piped in so they never hit the screen:

```bash
base64 -i muchtoman-release.jks | gh secret set KEYSTORE_B64
```

```bash
gh secret set KEYSTORE_STORE_PASSWORD
```

Plus `KEYSTORE_KEY_ALIAS` and `KEYSTORE_KEY_PASSWORD` the same way.

One more, unrelated to signing: `check.yml` keeps Gradle's configuration cache between runs only
if it can encrypt it. Any random key will do, and nothing else ever reads it:

```bash
openssl rand -base64 16 | gh secret set GRADLE_CACHE_ENCRYPTION_KEY
```

## Typography

The app is set in **Modam**, shipped as one variable font at
`app/src/main/res/font/modam.ttf` — two axes, `wght` 200–900 and `wdth` 70–100. Body text takes
the `Modam` family; every figure takes `ModamFigures`, which is the same file at `wdth` 90 with
`tnum` on. Width, not letter-spacing, is what buys room for a long Toman total: Persian is a
connected script and negative tracking breaks the joins.

That file is **not** the one the foundry ships. Modam's variable font defaults to ExtraLight
Condensed, and Compose only applies font variation settings on API 26+ — below that (minSdk is
24) the whole app would render at the default instance. `tools/make-font.py` retargets the
default to Regular at normal width, keeping both axis ranges:

```bash
python3 tools/make-font.py "/path/to/Modam Pro/04 - Modam Variable/ModamVF.ttf"
```

The PWA is set in the same face, from the same file, in the container browsers want.
It is generated out of the app's copy rather than from the foundry's, so the two can never drift
apart:

```bash
python3 -c "from fontTools.ttLib import TTFont; f=TTFont('app/src/main/res/font/modam.ttf'); f.flavor='woff2'; f.save('pwa/public/modam.woff2')"
```

Both axes survive the conversion, so `font-stretch: 90%` in `pwa/index.html` is exactly
`ModamFigures` and `font-variant-numeric: tabular-nums` is exactly `tnum`. 106 KB, preloaded in
the head, and in the service worker's cache from the first visit on.

> **Licensing.** Modam is a commercial face from fontiran.com — its name table reads "To use
> this font, it is necessary to obtain the license from www.fontiran.com". Embedding it in the
> APK is one permission; committing the `.ttf` to a public repository redistributes the binary
> and is another; **serving `modam.woff2` from sync.muchtoman.com is a third**, because a webfont
> is handed to every browser that asks for the page. Check your licence covers web use before
> deploying the PWA. If it does not, gitignore both font paths and regenerate them with the
> commands above — note that the release workflow builds from a clean checkout and would need
> them restored there too, and that dropping the woff2 leaves the PWA on the system face while
> the app keeps Modam.

Modam has no `·` (U+00B7), `≈`, `…` or `▲`. Separators in the UI use `•` (U+2022), which the
font does have; the trend caret is drawn. Anything else falls back to a system face, which for
punctuation is invisible in practice.

## Implementation notes

- Holdings and optional public-wallet links are a short JSON string in SharedPreferences (the
  ledger's two Room databases are described below), and everything is explicitly excluded from
  Android backup and device transfer. No accounts and no analytics SDK (the daily count and crash
  reports are under The Worker § Usage and crash reports). The recovery path is the
  app's own passphrase-encrypted backup file (`Export.kt`, the two rows in تنظیمات): AES-GCM
  over the durable database and the exported prefs, with the sync identity stripped so a leaked
  backup cannot impersonate the phone. Wallet tracking adds an opt-in call to
  `POST /wallet-balance`; manual holdings use the rates endpoint, plus direct TSETMC access
  when stocks are involved.
- Displayed figures **truncate**, never round, so the number shown is never larger than the
  real one. The spelled-out Persian words are never abbreviated at all.
- Latin tickers are wrapped in Unicode bidi isolates, or "۴۰ SOL · نرخ ۱۴ میلیون" renders
  with the number and ticker swapped.
- With the app lock on, Android 13+ hides only the app-switcher thumbnail
  (`setRecentsScreenshotEnabled(false)`): screenshots and screen recording still work, on
  purpose, so a screenshot can be sent to whoever helps with the phone. Below Android 13
  there is no narrow tool, so `FLAG_SECURE` is set and `adb screencap` returns black — that
  is the flag working, not a bug.
- The home-screen widget has three layouts, picked per placed widget from the host's own
  size in dp (`Face` in `Widget.kt`): stacked, then a second column for the freshness, then
  a month of chart. Thresholds are dp, not cells, because a cell is not a fixed size — the
  same "two by one" is 110×40dp on the grid the platform documents and nearer 160×100dp on a
  Pixel. Every step up adds a line and never removes one; `WidgetFaceTest` pins that down.
- Nothing in the widget's layouts is a `TextView` and nothing uses `fitCenter`. The launcher
  inflates them in its own process and cannot load this APK's fonts, so every line is a
  bitmap set in the real Modam instance; and `fitCenter` scales those bitmaps *up* to fill
  the view, which is how a four-cell tile ended up showing less than a two-cell one.

## The ledger

```
app/      Android app (Kotlin + Compose) — the household's sensor
worker/   Cloudflare Worker: public prices and wallet balances
sync/     Cloudflare Worker: the household ledger, as ciphertext it cannot read
pwa/      the same app in the browser, for iPhone users, served by sync/ as its static assets
```

Two databases on the phone, and the split between them is the whole design:

| | `durable.db` | `derived.db` |
|---|---|---|
| holds | the messages themselves, and every decision she makes | everything a parser computed |
| migrations | hand-written and tested; destructive fallback **forbidden** | version bump drops every table, on purpose |
| rebuild cost | irreplaceable | ~40 ms |

`sms_source` is durable rather than derived because the inbox stops being a trustworthy source
of truth at a thirteen-month horizon — SMS apps prune, people clear bank threads, phone
migrations lose messages. Once a message is here, re-deriving is offline, instant, needs no
permission, and still works after `READ_SMS` is revoked.

Money in the ledger is **`Long` Rial**, never Toman and never a `Double`. Rial is what the
messages actually print; Toman is a display transform, and rounding one leg of a transfer down
while the other rounds up is how exact-amount matching stops working silently.

### Budgets and filing — two of the things the app says while it is closed

A budget is a `goal` row with `kind = 'cap'`, a `category_id`, and a `period` of `week`, `jmonth` or
`jquarter`. There is no budget table and no migration: `Goals.kt` declared both shapes from the
start and only the savings one was ever reachable from a screen. `Goals.kt` keeps the savings half,
`Budget.kt` reads the same rows the other way, and they are two files because the arithmetic runs in
opposite directions — a goal is met by reaching its figure, a budget by not reaching past its own.

Both can be stated in another unit, on the same `unit_id`/`unit_amount` columns a plan uses, and
read through `targetRialToday` — the one door, which `installmentPaymentRial` is for a plan. A cap
in dollars is that many dollars at today's rate, re-priced on every read, and the 80/95/over
warnings read the re-priced roof; with no rate it is not judged at all. A savings goal in dollars
counts each day's net at that day's rate (`rateSeries`: `rateHistory` for the dollar, `assetRates`
for the rest, the nearest day within a week), so a rise in the dollar takes back nothing already
put aside; a day with no rate near it is counted at today's and the card says so.
`recordedRateIds` keeps the plan sheet's chip units recorded daily for that.

Every figure is computed from the transactions on each read, and the window is always the current
one. Spend is counted by the same rule `periodReport` counts `spendingByCategory` by, negatives
only, so «رستوران و کافه» on the budget card and in دخل و خرج is one number read twice. The one
deliberate divergence is `PASS_THROUGH_CATEGORIES`: a قرض is held out of the report by default and
is counted by a budget, because a cap on a category is an explicit request to measure it.

One thing *is* stored, and it is in `SharedPreferences` rather than in either database, because it
is neither a message nor a decision of hers: `budgetMarks`, the highest threshold this phone has
already announced, per budget per window. Keyed by window start, so a new month is a new key and
nothing has to remember to reset anything; `budgetNews` only ever returns a mark for a live budget in
its current window, which is also how the list is pruned. The level is a high-water mark and never
lowered, so refiling a receipt back under 80% and then crossing it again does not say the same thing
twice. Another phone in the household keeps its own and neither owes the other one.

**Freshness is event-driven, with a six-hour floor.** `SmsReceiver` hears a bank message land and
runs the ledger watch at once — but it never ingests its own broadcast payload: `readSmsInbox`
stays the single reader, so one message cannot enter under two identities. `LedgerWatchWorker`
remains the unattended sweep — every six hours, no network constraint, scheduled by whether any
budget exists **or** bank messages are switched on, and cancelled when the last of both goes — and
is the floor for whatever the receiver missed (permission revoked, force-stop, a dropped
broadcast). The app's own `publishLedger` covers the foreground case, and it is the single place
any path may publish a ledger, precisely so that `announceBudgets` cannot be forgotten by one of
the eight callers that change one.

**The household's transactions, once she asks.** «تراکنش‌های بقیه» on the خانواده page
(`Store.familyNotes`, off by default, Android only — the PWA posts no transaction notes). Filing's
mark cannot serve it: another member's row reaches this phone whenever both phones next sync, hours
late and out of order. So `syncNow` reports what it stored for the first time (`SyncResult.arrived`,
empty on a pull from cursor 0, which is history) and the worker posts those right after its sync,
through `familyNews` — money that moved, under two days old. The foreground sync never posts them,
and opening the app takes them down. There is no push channel, so the lag is the worker's: the next
bank message or the six-hour sweep, which the switch keeps scheduled. Their own channel, «خانواده»,
at IMPORTANCE_LOW. To watch one land, switch it on, have the other phone record a spend and sync,
then send this phone a bank message (on an emulator, `adb emu sms send <sender> "<text>"`): the
watch it wakes syncs, then posts.

**Blu's app notifications are the one exception to "the inbox is the single reader".** A
notification exists once, when it is posted, so `BankNotificationListener` stores it itself
(`ingestNotifications`, same gate as the inbox) under the sender `com.samanpr.blu`, derives, and
then wakes the same worker `SmsReceiver` does. The balance fold (`runScan`) reads those rows back
next to the inbox. Title and text joined by a newline are Blu's SMS body exactly (corpus case
`blu-app-notification-parid`). It answers to Android's notification-access switch alone, not to
the SMS one: with SMS off, `countedBankAccounts` keeps only Blu's balance in the total (and the banks
she keeps by hand, below), and the fold has its own `notifyScannedTo` so neither source moves the
other's watermark.

**Banks kept by hand** are for someone who will not grant `READ_SMS`: تنظیمات ← پیامک‌های بانک offers a
«+» on its bank band while the inbox is not read, and the sheet takes a bank and its balance
(`AppVm.addManualBank`). The account is `BankAccount.manual`, which `countedBankAccounts` counts with
SMS off and `collapseAccounts` keeps even for a bank with no numbers. The first message `applyBankSms`
folds in builds a fresh account without the flag, so from then on it is an SMS account like any other.
The PWA needs no flag in storage: a typed anchor with no message after it is already an account in
`bankAccountsOf`, which marks it `manual` for the copy. To test it, grant
access (`adb shell cmd notification allow_listener com.doxigo.muchtoman/.BankNotificationListener`)
with a Blu notification still in the shade; the listener takes it on connect.

`announceBudgets` is shared by the worker and the app and is idempotent. Notifications use the goal
id as the tag with one fixed id, so one budget is one live note that gets replaced rather than
stacked, and a genuine race between the worker and the app posts one note instead of two.

To watch an alert fire, set a cap below what the category has already cost this month: saving the
budget publishes the ledger, which announces it on the spot.

### Installments

A plan is a `goal` row with `kind = 'installment'` — no table and no migration, like a budget:
one payment in `target_rial`, the first due day in `starts_on`, the last in `ends_on`, and the
count is the Jalali months between them. Due dates keep the first one's day of the month and
clamp where a month is shorter (`jalaliMonthsAfter`), so the 31st is the 30th in مهر and back
to the 31st in فروردین.

A bill (rent, the internet, the phone) is the same row with `ends_on` null: no count, no total,
due every month until it is deleted (`Goal.isBill`, `NO_END` for the count). Not a new kind, so
no migration and nothing for the sync to learn; an older build reads it as a one-payment plan
(`endsOn ?: startsOn`) and never rewrites it.

How often a bill falls due is `period` (`BillCycle`: `jmonth`, `jquarter` or `jyear`), so that is no
migration either; an installment is always monthly, and an unknown period reads as monthly. Payment n
is n cycles after `starts_on`. `installmentIndexIn` is null in a month with no due, and every «this
month» figure and the dues calendar go through it. The cycle is fixed once a payment is linked, as the
first due is: five payments of a monthly bill would read as five years of a yearly one. A build from
before this reads a yearly bill as a monthly one, which only a downgrade or a restore into an older
version can meet.

A payment is never typed in. It is a transaction the ledger already holds, and a
`txn_decision` with `kind = 'installment'` says which plan it paid, as `<planId>:<rial>`.
Progress is summed from those decisions rather than from live rows, because sources are pruned
at the thirteen-month horizon and a two-year loan must not start reading as overdue for payments
the app watched her make. A cash payment goes into دفتر by hand first, then gets linked.

A plan can be stated in another unit — ChatGPT at twenty dollars, rent in dollars, a payment in
gold (durable schema 12: `unit_id`, `unit_amount` on `goal`; blank and 0 is Toman, which every
older row is). Its Toman is `installmentPaymentRial` at today's `effectiveRates` on every read, the
one door every figure of a plan goes through: the derive takes the rates, and the app reads the
ledger again when a rate lands. `target_rial` keeps only what a payment cost the day it was saved.
No rate is said in words and left out of every sum. Progress counts payments, one per link, so a
rate that rose never reads a month she paid as short.

An installment (never a bill) can carry a yearly interest rate (durable schema 13: `rate_bp` on
`goal`, basis points, nullable — null is «not given», which every older row is; 0 is a
قرض‌الحسنه). The payment stays the input, since it is what the bank's message prints and what a
link matches; the principal is derived from payment, rate and count by the annuity formula at a
twelfth of the yearly rate a month. The schedule splits each payment into principal and interest
and the sheet says the principal still owed — labelled as roughly what settling early costs — and
the interest over the loan. The arithmetic is in payments of the plan's own size, so a plan in
dollars is worked in dollars and priced through `installmentPaymentRial` last. No rate: the sheet
is exactly what it was.

Private only: plans are never `shared`, so the goal sync never publishes them, and the sync
reads no `installment` decisions. A household plan would need its links to travel, which is a
new record kind and therefore `sync/` first.

### Cheques

A cheque is a `goal` row with `kind = 'cheque'`, stored like a plan: the amount in `target_rial`,
the due day in `starts_on`, the `Bank` name it draws on in `category_id`, the optional label in
`name_fa`, and the day she pressed «پاس شد» in `ends_on` (null while it is open). Private like
plans — never `shared`, so the goal sync never publishes one, and an arriving `goal` record is
only ever a budget or a savings goal. The backup already carries the whole goal table.

The warning compares the account's folded balance, counted only when it is anchored, with the
running need of every open cheque on that account, earliest first; an unanchored or missing
balance is said as unknown, never as zero. Reminders ride the installment path: same channel
(renamed «قسط و چک»), same lead days, and `installmentMarks` holds cheque ids too. The date is
typed as eight digits through `digitsMask` / `DigitsField`, the clock field's mask generalised.

A cheque she was given is `kind = 'cheque_in'`: the same columns, with who it is from in `name_fa` and
the account it goes into in `category_id`, null when she did not say. It is its own kind so that no
sum of what she owes can pick one up: `LedgerView.cheques` stays the ones she wrote, and a screen that
shows both adds `receivedCheques` to it by name (آینده, خانه's due rows, the calendar, the reminders,
the summary). «می‌مونه» on خانه and the calendar's total leave it out. It never has a balance warning,
so with the daily summary on it has no note of its own. An older build ignores the kind.

### Notification lines (quips)

«لحن اعلان‌ها» in تنظیمات picks ساده (every note reads as it always did), شوخ (the default,
upgrades included, since only an explicit choice is stored) or بی‌تعارف. Lite has no row and is
always ساده. Past ساده, budget and installment notes get one line on top of their plain body, and
a ledger with no spend of her own for five days (under thirty, 10:00–21:00 Tehran) gets asked
after on its own «احوال‌پرسی» channel. `Quips.kt` and `pwa/src/quips.ts` are the logic.

The lines live in `worker/src/quips.json` and ride the `/rates` payload, so **adding one is a
deploy of the rates Worker, not an app release**:

```bash
cd worker && pnpm run check && pnpm run deploy
```

Phones pick them up on their next rates fetch (the schedule rebuilds `/rates` every five minutes) and
keep the last set they heard. Each line is `{ "tone": "witty" | "roast", "text": "…" }` under one
of `budget_near`, `budget_over`, `installment` or `quiet`, with an optional `"category": "cat_…"`
to keep it to one category's budget. Placeholders are `{name}` everywhere, `{cat}` on budgets,
`{plan}` on installments, `{days}` and `{usd}` (the dollar's rise since her last spend) on quiet;
a line whose placeholder has no value (no name set, a total budget, a dollar that fell) is
skipped. `worker/test/quips.test.ts` rejects unknown moments, tones, categories and
placeholders, Latin digits, Arabic ي/ك, dashes and duplicates, so run `check` before deploying.

A tone hears its own lines and the gentler ones. Nothing repeats until everything that fits has
been said once. Editing a line's text makes it a new line. A malformed entry costs that entry
only, never the prices around it (`LenientQuips`). A new moment needs an app release to be said,
but it is safe to add to the file first: old builds ignore moments they don't know.

### Daily summary

«خلاصهٔ روزانه» in تنظیمات is `-1` (the default, upgrades included: a note per thing, as before)
or a Tehran hour from `DAILY_SUMMARY_HOURS` (۸ صبح، ۱ ظهر، ۹ شب). With an hour set, the payment
and budget notes stop and one inbox-style note comes at that hour on its own «خلاصهٔ روزانه»
channel, listing every payment and open cheque inside the «یادآوری قسط و چک» window on each day
of it, then each budget that crossed a line since it was last said (`budgetNews`, so once). A day
with nothing on it is silent. A cheque its account cannot cover still notifies at once as well:
the fix is a transfer before the date, and an evening summary can be a day late for it.
`DailySummaryWorker` is a one-time request that appends tomorrow's behind itself, not a periodic
one (a period counts from when the last run finished, so Doze delays add up); no exact-alarm
permission. `summaryDay` is this phone's mark and stays out of backups. The PWA cannot wake
itself, so it says the same note the first time the app is open at or after the hour.
`Summary.kt` and `pwa/src/summary.ts` are the words.

### Shared report exclusions

Which categories دخل و خرج leaves out of its totals is one household record, `exclusion:report`
(kind `exclusion`), replaced wholesale like a shared goal: any member may write it, last write
wins, the author id breaks a same-millisecond draw, and there is no tombstone — an empty list
means «count everything». The phone's LWW state lives in `durable_meta` under `report_exclusions`
and is mirrored into the `reportExcluded` preference every screen reads (after each sync in
`refreshFamily`, and by `LedgerWatchWorker` for pulls that land while the app is closed). Joining
a household deletes the local stamp so the family's record is adopted rather than talked over;
founding or renewing one keeps it, so the founder's set seeds the household. Deploy the sync
Worker before shipping clients that send it — an old Worker answers `invalid_kind`, and the
client skips that chunk, keeps everything else flowing, and retries after the upgrade. Excluded
categories stay visible on the report — their خرج و درآمد is listed under دسته‌ها, outside
every total (`PeriodReport.excludedSpending`/`excludedIncome`).

**The second thing it says is «این چی بود؟».** A bank message never carries a category, so anything
the rules are not sure about lands in `LedgerView.review` and waits — and the answer decays, because
a merchant she can place today is archaeology in two weeks. `Filing.kt` is the pure half: `filingNews`
takes the review list and one `Long`, and returns one entry per transaction that landed
(`FilingNews.landed`), the summary they add up to (`FilingAlert`), and the mark to write down.
`filingMark` sits in `SharedPreferences` beside `budgetMarks` and is the newest `at` this phone has
accounted for — a stamp rather than a count, so filing some and receiving more is still news, so a
receipt refiled into the backlog is not, and so `rewindIngest` importing a year of past-stamped rows
cannot ambush anyone. Zero means "never looked" and is read as *seed, do not speak*, which is what
keeps a fresh install and an upgrade from opening with a note about sixty-seven old receipts.

The asymmetry with budgets is deliberate and lives in two places. The worker calls `announceFiling`;
`publishLedger` calls **`markFilingSeen`**, which takes the note down and moves the mark past
everything on screen — the app never posts this one, because the tab badge, the pill on دفتر and the
deck they open have already said it better, and a note about rows she is looking at is the app
talking over itself. Both channels are `IMPORTANCE_DEFAULT` — filing was `IMPORTANCE_LOW` while it
trailed the spend by up to six hours and was therefore homework, and `SmsReceiver` is what changed
that. Two channels so either can be silenced without the other.

**One note per transaction, not one for the backlog.** Each is tagged with the row's `ref` under
`FILING_NOTE_ID`, so a second spend stacks rather than overwriting the first — which is what it used
to do, quietly, leaving one line on the lock screen for two receipts. They carry `FILING_GROUP` and
sit under a `setGroupSummary` note at `FILING_SUMMARY_ID`; the children alert and the summary is
silent (`GROUP_ALERT_CHILDREN`), because the platform hides the summary when only one child exists
and a group alerting through a hidden note alerts through nothing. `LANDED_NOTE_LIMIT` caps a batch
at eight so a busy sweep cannot fill the shade — the summary's counts stay honest about all of it.

`clearFilingNote` takes the whole stack down by asking `NotificationManagerCompat` for its live
notifications and cancelling everything at `FILING_NOTE_ID`, rather than keeping a list of posted
tags that could drift past a process death. That also collects the single untagged note left
standing by any build before this one, whose id was the same.

Tapping goes through `EXTRA_OPEN_DECK` → `AppVm.openDeck` → `UiState.openDeck`, the same one-shot
shape `openTab` uses: a row still waiting opens the deck, one the rules already filed opens دفتر,
where re-filing it is one tap on the row. The `PendingIntent`s differ **only** in their extras, and
the platform does not compare extras — so they carry request codes `0`, `1` and `2`, without which
`FLAG_UPDATE_CURRENT` would quietly point the budget note at the review deck.

**Watching it fire is harder than the budget one, and worth writing down.** Opening the app is what
takes the note away, so it cannot be triggered from the UI, and `cmd jobscheduler run -f` does not
work either: JobScheduler starts the job, and WorkManager then refuses it with *"executed before
schedule"* because the six hours have not passed. Three things have to be true at once — a stale
mark, an overdue `WorkSpec`, and no foreground app — and this is the sequence that gets there:

```bash
P=com.doxigo.muchtoman.dev
adb shell am force-stop $P                     # also cancels its jobs; the broadcast brings them back

# 1. stale mark — pull shared_prefs/muchtoman.xml, set filingMark to something older, push it back
adb shell run-as $P cat shared_prefs/muchtoman.xml > mt.xml    # edit <long name="filingMark" …>
adb push mt.xml /data/local/tmp/ && adb shell run-as $P cp /data/local/tmp/mt.xml shared_prefs/muchtoman.xml

# 2. overdue WorkSpec — the phone has no sqlite3, so edit it here
adb shell run-as $P cat no_backup/androidx.work.workdb > w.db
adb shell run-as $P rm -f no_backup/androidx.work.workdb-shm no_backup/androidx.work.workdb-wal
sqlite3 w.db "UPDATE WorkSpec SET last_enqueue_time = last_enqueue_time - 25200000
              WHERE worker_class_name LIKE '%LedgerWatchWorker'; PRAGMA wal_checkpoint(TRUNCATE);"
adb push w.db /data/local/tmp/ && adb shell run-as $P cp /data/local/tmp/w.db no_backup/androidx.work.workdb

# 3. start the process without the activity, so nothing marks the backlog seen on the way in.
#    WorkManager's own diagnostics receiver does it; -f 0x20 is FLAG_INCLUDE_STOPPED_PACKAGES,
#    without which a force-stopped package never sees the broadcast.
adb shell am broadcast -f 0x20 -a androidx.work.diagnostics.REQUEST_DIAGNOSTICS -p $P
adb shell dumpsys notification --noredact | grep -A20 "pkg=$P" | grep android.title
```

Clearing app data puts a device back into the "never looked" state, which is the other case worth
seeing: the first pass must stay silent.

### Edits and splits

Her figure, day and member for one of her own rows, and a row split between categories, are
`txn_decision` kinds (`amount`, `day`, `member`, `split`) laid over the rows in `ledgerEntries`,
never in `derive` — so reports, budgets, the timeline and the family's copy read the corrected
row while every balance still reads the bank's stamp and مانده. `spendable` expands a split into
one entry per part; `spendableRows` keeps it whole for the per-purchase questions. No new record
kind: the member rides the owner's `transaction` payload and the split rides the `category`
record (any member may split any shared row), both as defaulted fields an older build ignores.

Which way a row's money went is the exception: `settleDirections` lays it on in `derive`, because
filing, rules and transfer links all read the direction. Her `direction` answer wins; failing that,
a row whose stated مانده sits exactly its amount above or below the one stated before it on the
same account goes that way, whatever its words said; failing that, the parser's words stand. A
row repeating the previous مانده and amount is a copy and goes the way its original did, so the
duplicate check still pairs them.

An account is a bank's, told from its siblings only by the figure a message labels «حساب» or
«سپرده» (`accountNoIn`, known by its last four digits — never `accountIn`'s card masks and
references, which once forked one Saman account into thirty-eight). The label may say more before
the number, «حساب شماره», «حساب قرض‌الحسنه» (`ACCOUNT_KIND`). Two numbers printed whole that end in
the same four are two accounts unless one is the end of the other (`couldBeOne`); a message
printing only the four goes to whichever of them spoke last. A transfer naming both its sides is
about the one the money left, or reached, when the message says which. A message labelling no «حساب» is kept on
the card it labels «کارت» (`cardNoIn`, `card` and the last four digits), because a card is usually
an account of its own: صادرات's «کارت:5915» alerts are one account and its «حساب:84007» messages
another. Never the other side of a transfer («به کارت», «از کارت»). سپه's «خرید با بن کارت» puts the
four digits on the line below; only a بن کارت is read that way, because its money is its own and
another card's may be in an account shown already. The bank's first account keeps
the bank's own name as its key, so a phone's typed figures, switches and cheques stay on it — which
is also why Saman's card and its unlabelled transfers stay one account; each further number is
`BANK:1234` or `BANK:card1234`, or `BANK:` and the whole number where a sibling holds those four. A message naming none goes to the account the bank last spoke about. The
prefs fold (`accountFor`), derive (`assignAccounts`) and the PWA's accounts sheet apply the same
rule; a bank's switch and its family exclusion stay per bank. Balances are untouched: the phone's are its fold over each
message as parsed, and the PWA's accounts sheet reads the rows as parsed for the same reason.

### Shipping a parser fix

Bump `PARSER_VERSION` in `Derived.kt`. The next launch re-derives every transaction from the
stored messages and replays her corrections onto them. It does not read the inbox, does not need
the permission, and does not touch a single anchor.

**Do not bump `SMS_SCHEMA`.** That block was deleted; `Store.init` removed `bankAccounts` before
any migration could read it, which would have deleted every balance she typed in by hand — the
one figure no rescan can rebuild.

### Tests

```bash
./gradlew testFullDebugUnitTest testLiteDebugUnitTest   # every JVM test, full and lite, no device
./gradlew testStoreDebugUnitTest --tests '*EditionTest' --tests '*DiagnosticsTest'   # what sets the store edition apart
cd pwa  && pnpm run check         # incl. the shared-corpus agreement check; builds pwa/dist
cd sync && pnpm run check         # real Durable Objects under workerd; serves ../pwa/dist, so after pwa
```

The golden corpus is `app/src/test/resources/sms/*.json` — real bank messages kept verbatim,
each with the reading it must produce and a `why` explaining which phone produced that shape.
Both parsers read it, so the Kotlin and TypeScript sides cannot drift on the cases they share.
An absent key is not asserted; an unknown key fails the run, so a typo cannot quietly weaken it.

### Deploying

```bash
cd sync && pnpm run deploy        # builds ../pwa first; refuses uncommitted changes in sync/ or pwa/
```

`sync.muchtoman.com`, custom domain only — `workers.dev` is DNS-sinkholed inside Iran, same as
for the rates Worker.

Car prices need all three in order: the rates Worker (it serves `/cars`), then `sync/` (its proxy
passes `/cars` and `/cars/*` to the PWA), then the clients. A PWA ahead of either finds no prices
and keeps every car at the figure she typed; nothing breaks, nothing is priced. The same order
holds for `/cars/catalog`: the Worker before any client that asks for it, or the picker says the
list is not coming and she types the price.

## September 2026 review fixes

Durable schema 11 adds the family transaction transfer flag. Keep the historical schema files
unchanged; Robolectric persistence tests open versions 1 through 12 through the real Room
migrations. Restore validates and migrates a staged database before touching the live database,
and keeps rollback copies of the database, sidecars and exported preferences until commit.

Deploy the updated sync Worker before shipping the updated clients. The Worker advertises
`rotationClientSecret` before clients begin recoverable token rotation, bounds pull responses,
and returns `hasMore`. Android and the browser serialize sync and persist pending rotation
credentials. Applied pull revisions force a later ledger rebuild if a subsequent request fails.
The rates Worker serves the full APK at `/download` and Lite at `/download/lite`; both mutable
aliases send `Cache-Control: no-store`, while internal version caches remain immutable.

Parser upgrades re-read bank messages without erasing legacy anchors. Old preferences do not
record whether an anchor was typed or supplied by a bank, so those anchors are retained unless
an equally recent or newer bank statement supersedes them. Unanchored delta totals can be
recomputed from the inbox. Deleted historical messages cannot be reconstructed.

Accounting uses all retained ledger entries. Timeline/browser presentation can page independently.
Daily portfolio history requires fresh linked-wallet quantities as well as fresh prices; an
incomplete refresh skips the point. Backup settings show the last successful export date and
an optional in-app reminder after 30 days. This date does not verify the exported file still exists.
Ledger health shows retained coverage and the last successful ingestion and derivation.

The browser keeps its own ledger the way the phone does — see «The PWA» below — and
precaches every emitted shell asset in its service worker before activation. Browser regressions
run against the production build:

```bash
cd pwa
pnpm install
pnpm exec playwright install chromium webkit
pnpm run check
pnpm run test:browser
```

Dependency advisory checking was intentionally skipped for this review.

## The PWA

`pwa/` is the Android app for iPhone users — not a companion. **Every feature ships on both, in
the same change** (AGENTS.md). The one thing a browser cannot do is read the SMS inbox, so the
دفتر takes a pasted bank message instead («پیامک», `pasteUi.tsx`); a `#paste=<text>` link opens
that sheet prefilled, or files an iOS Shortcut's bundle straight away when every sender has a bank
(the Shortcut runs on its own as each bank SMS lands, with nobody there to tap ثبت). Beyond that the standing platform gaps are: no home-screen widget, no
background work or notifications while the page is closed (budget and instalment notes fire while
it is open, through the service worker), no TSETMC prices (geo-blocked, no CORS), and the app lock
is a passkey (Face ID / Touch ID) rather than BiometricPrompt. The Android transfer option includes
a browser payload alongside SQLite in the authenticated `.mtbak` envelope. Ordinary Android
backups omit that extra copy. Browser exports contain only the browser payload. Android
verification checks SQLite integrity and runs Room migrations on a disposable copy. The PWA
checks authentication, payload version, table structure, unique keys and whole Rial values.
Neither verification flow replaces the open ledger.

To check the actual Android-to-browser export locally, run the following from the project root.
The file under `app/build/interop` uses artificial data and a test-only password.

```bash
MT_TRANSFER_TEST=1 ./gradlew testFullDebugUnitTest --tests '*PersistenceTest*' --rerun
(cd pwa && MT_TRANSFER_TEST=1 pnpm exec vitest run test/backup.test.ts)
```

For timings at 1,000, 10,000 and 50,000 rows, run the synthetic tests below. JVM and Node
timings depend on the machine. Use a phone to evaluate frame times and memory pressure.

```bash
LEDGER_BENCH=1 ./gradlew testFullDebugUnitTest --tests '*PinClassTest.profileLedger' --rerun --info
(cd pwa && LEDGER_BENCH=1 pnpm exec vitest run test/ledgerPerformance.test.ts)
(cd pwa && LEDGER_BENCH=1 pnpm exec vitest run test/sync.test.ts -t 'profiles first sync')
```

It is a port, file for file, so the Kotlin is the spec and the two read side by side:

| Kotlin | PWA |
|---|---|
| `Jalali.kt`, `Format.kt` (+ Timeline.kt's date words) | `jalali.ts`, `format.ts` |
| `Ledger.kt`/`Rules.kt`/`Links.kt`/`Goals.kt` tables, `Data.kt` prefs | `model.ts` (types), `state.ts` (in memory, written through to IndexedDB) |
| `Sms.kt` (parser) · `Derived.kt` · `Rules.kt` · `Links.kt` · `Filing.kt` | `paste.ts`, `sms.ts` · `derived.ts` · `rules.ts` · `links.ts` · `filing.ts` |
| AppVm's ledger actions | `ledger.ts` |
| `Edits.kt` · `EditsUi.kt` | `edits.ts` · `editsUi.tsx` |
| `Catalog.kt` · `Data.kt` (holdings, rates, history, wallets) | `catalog.ts` · `data.ts` |
| `Paid.kt` · `PaidUi.kt` («چند خریدی؟» on a holding's sheet) | `paid.ts` · `paidUi.tsx` |
| `Cars.kt` · `CarsUi.kt` («خودکار / دستی» on a car's sheet, the kept catalogue and its search, `/cars` prices) | `cars.ts` · `carsUi.tsx` |
| `Wishlist.kt` · `WishlistUi.kt` («می‌خوام بخرم» on دارایی) | `wishlist.ts` · `wishlistUi.tsx` (+ the section in `home.tsx`) |
| `Reports.kt` · `Budget.kt` · `Goals.kt` · `Installments.kt` · `Cheques.kt` · AppVm's plan actions + `Notify.kt` | `reports.ts` · `budget.ts` · `goals.ts` · `installments.ts` · `cheques.ts` · `plans.ts` |
| `Csv.kt` | `csv.ts` |
| `Sync.kt` · AppVm's family actions | `sync.ts` · `family.ts` (+ `crypto.ts`, `db.ts`) |
| `Export.kt` | `backup.ts` |
| `Theme.kt`, `Ui.kt` kit, `TabBar.kt`, `CategoryIcon.kt`, `AssetGlyph.kt`, logos | `app.css`, `ui.tsx`, `icons.tsx`, `categoryIcon.tsx`, `assetGlyph.tsx`, `logos.tsx` |
| `HomeUi.kt`/`Home.kt` home · `AssetsUi.kt` · `BanksUi.kt` · `LoansUi.kt` · `Timeline.kt` · `ManualTxnUi.kt` · `CategoriesUi.kt` · `BudgetUi.kt` · `Report.kt` · `Settings.kt` · `Family.kt` · `Lock.kt` · `Onboarding.kt` | `home.tsx` · `homeSheets.tsx` (asset sheets) · `homeSheets.tsx` (bank page), `logos.tsx` · `loansUi.tsx` · `timeline.tsx` · `manualTxn.tsx` · `categoriesUi.tsx` · `budgetUi.tsx` · `report.tsx` · `settings.tsx` · `familyUi.tsx` · `lock.tsx` · `onboarding.tsx` |

Preact renders it (`app.tsx` is AppScreens; `nav.ts` holds the tab, the page stack, the one sheet
and the undo band, with the browser's back as the phone's back). Every table lives in memory and
is written through to IndexedDB (`local_v3`/`prefs_v3`; the old companion's stores are migrated,
never deleted), and the whole derive runs in memory on each change — milliseconds for a household.
The browser is a full member of a household: it publishes and applies every record kind exactly as
`Sync.kt` does, parsing Android's payloads with their omitted defaults (`encodeDefaults` is off).

Working on it:

```bash
cd pwa && pnpm run dev            # http://localhost:5173 — /rates, /wallet-balance, /coin-icon proxied
open http://localhost:5173/?demo=1   # Demo.kt's household, row for row (dev builds only)
```

The phone's way into the same household is a launch extra only the `dev` build reads (`false`
takes it back out; anything added by hand stays):

```bash
adb shell am start -n com.doxigo.muchtoman.dev/com.doxigo.muchtoman.MainActivity --ez com.doxigo.muchtoman.DEMO true
```

In the dev build `window.mt` holds the app's own module instances for the console — after an HMR
update a hand-typed `import('/src/state.ts')` can be a second, empty copy. The same build against
a real household (`/v1` proxied to production; the page's CSP is `connect-src 'self'`):

```bash
cd pwa && pnpm run build && SYNC_PROXY=https://sync.muchtoman.com pnpm exec vite preview --port 4175
```

