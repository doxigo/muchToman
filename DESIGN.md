# DESIGN.md — the Wise-fa world (seed wise-fa-2026-08)

Recorded from the built app on 2026-08-21, after the redesign shipped. Ground truth lives in
[Theme.kt](app/src/main/java/com/doxigo/muchtoman/Theme.kt); this file says what the values
mean and which rules keep the system whole. The previous world (teal-green + gold on warm
paper) is retired; treat it as anti-reference.

## Identity

One pair carries the brand, fixed across both themes:

- **Forest** `#163300` family — the ground of the hero card, dark-theme fills, light-theme
  selection.
- **Bright green** `#9FE870` — the answer and the action. The hero total, every loud button,
  the dark theme's primary.

Two objects in Theme.kt sit outside the Material scheme on purpose:

- **`Hero`** — the answer's card, **flat, never a gradient**. Light theme: Wise's forest
  `#163300`. Dark theme: the scheme's neutral elevated surface with a hairline border —
  Wise's dark cards are neutral rooms the green visits, and a forest slab on near-black
  reads as olive mud (two earlier cuts proved it). The `accent` (#9FE870, the total),
  `mint` (growth — the same green, Wise's own rule) and `warn` (#FFB59F, the card's only
  caution) are fixed; `strong`/`muted` are green-tinted on forest and the scheme's neutrals
  in the dark. The lock screen and the widget keep the fixed forest full-bleed.
- **`Cta`** — `fill #9FE870` / `ink #163300` in *both* themes. Every "press this" pill:
  PillButton PRIMARY (every save, the review pill, the deck's primary answer) and the tab badge.

**CTA ≠ selection.** Selected states (segmented pills, chips, category tiles, tab indicator
context) use the scheme's `primary` — forest in light, bright in dark — so *press this* and
*this one* stay two different statements even when both are green.

## Color roles (Material scheme)

- `primary` light `#163300` / dark `#9FE870`; `onPrimary` is always the other of the pair.
- `primaryContainer` — soft green tint; action circles, tab indicator, empty-state discs.
- `secondary` — **amber caution** (light `#7A5900`, dark `#EDCB5A`): budget NEAR/CLOSE, the
  unconfirmed-row dot, «ارزش نداشت». Never green, never error red.
- `tertiary` — **gain, and only gain** (light `#1F7A40`, dark the brand green `#9FE870`):
  income figures, day nets, deposits, "بیشتر شده", goal met. The one Iranian-bank
  convention never traded.
- `error` — Wise-toned red `#A8200D` (light). Facts that need looking at, two-tap deletes.
- Light ground: **real white** background; cards `#F3F5EE` / panels `#EAEEE0` (gray with a
  green whisper); text `#131711`; muted `#59614F` — green-tinted, never flat grey.
- Dark ground: **near-neutral, not forest-tinted** — Wise's dark screen `#121511`, surfaces
  `#1C1F1A` / `#262923`, muted text `#A8AAA6` (Wise's neutral grey). Dark mode is its own
  neutral room the green visits; tinting every surface green is how the theme turns olive.
- Dark `primaryContainer` `#2A3A1D` with the bright green as its content — quiet dark chips
  (action circles, tab pill), never green slabs.
- Category hues are their own two fixed sets in CategoryIcon.kt, keyed by glyph, chosen by
  background luminance — they ride above the scheme and survive theming.

## Type

Modam variable only (`wght`, `wdth`); zero tracking everywhere — Persian joins break under
letterSpacing; tightness comes off the width axis. `ModamFigures` (width 90) for every
figure, always with `tnum`.

- **ScreenTitle** — 30sp Black, one voice for every root page.
- **SheetTitle** — 26sp Black, one voice for every sheet.
- «نمایش مبلغ‌ها» in تنظیمات previews «خلاصه» (default) and «عدد کامل» in the selected
  currency. A full transaction amount keeps the sign with the grouped digits and carries
  the currency in place of the magnitude. «واحد پول» controls the currency independently.
- The hero total uses Black in `Hero.accent`, autosized 28–60sp (20–34sp on دارایی's compact
  header). خانه spells it out underneath and adds the full digits there only in compact mode.
  Full amounts can shrink further to fit. Never wrap or ellipsise mid-number.
- A signed figure with a magnitude or unit word sets the word a step down, at every size: 0.58em
  at display size (the transaction hero), 0.72em at row size (`signedFigure` / `SignedFigure`).
  At the digits' own size the sign reads as a dash joining two words («میلیون −۱»).

## Shape & structure

Radius scale: field 14 · card 18 · group 22 · sheet 28 · hero 34 · pill ∞.

**Containers hold money; activity flows.** The rule that decides a surface:

- Money that *is* somewhere — assets, budgets, goals, settings — sits in **bands**
  (`bandShape`: one grouped object, hairline-divided rows, the «+» row built in).
- **تنظیمات is an index; its settings are rooms.** The page is her card and three bands of
  doors — دفترت, برنامه, نگهداری — plus «درباره» with the site, and every switch, and every
  paragraph that qualifies one, lives on the page its door opens
  ([Settings.kt](app/src/main/java/com/doxigo/muchtoman/Settings.kt)). The lite edition adds
  one card under hers, on the hero's field with the page's only `Cta` pill: the way to the
  full edition's preview.
  One rule keeps the two legible: a **`primaryContainer` disc is a door**, a neutral
  **`surfaceContainerHighest` disc is a control**. It is the quiet chip, never `Cta` — «press
  this» keeps meaning one thing.
- Activity — the ledger — is **container-less**: day heading (13sp bold muted + the day's
  net), then plain rows on the paper. Each row leads with a 44dp circle in the category's
  hue at 16% behind its glyph; merchant 16sp SemiBold; category line under; amount at the
  end. The category sheet reuses the row with `showIcon = false` inside its band.
- **One title line for the root tabs.** دفتر, دارایی, آینده and گزارش‌ها set `ScreenTitle` on
  the same 48dp row 12dp under the status bar (`.title-line` / `.screen-head` on the PWA), so the
  title stays put as she moves between tabs; a room that writes something puts its add pill
  (`TitleAddButton`: «+ تراکنش», «+ دارایی», آینده's «+ تازه») on that row. خانه alone opens on her greeting, and
  it writes one thing, on the same terms: «+ تراکنش» at the end of the greeting row, because
  cash paid at the till belongs to no tab. Not in the lite edition, which keeps no ledger.
- The **hero is a card**, not a field: floats on the paper under خانه's greeting top bar or
  دارایی's title line, all corners `Radius.hero`. Transaction and deck pages reuse it via
  `HeroPanel` (it takes the glass inset and gutter itself).
- **دارایی opens like دفتر: its title line, then the hero, compact** — a deliberate second
  reading of the same object (`HeroCard(compact = true)`, `.home-hero.compact`): same
  `Hero.field`, `Radius.hero` and dark hairline, top padding `Space.l`; whose (the scope toggle,
  only with a family), then the compact total on a line of its own with its dollars under it
  (beside it they squeezed the figure on a small phone), then the freshness line — about a third
  of خانه's card. No greeting bar and no action circles on this tab (its one verb
  is the title pill); no label, words, exact digits, loans door or change pill: خانه's card
  carries those. The lite edition keeps the greeting, the full card and its circles on دارایی,
  its only screen.
- **The hero's doors share one make.** Under خانه's total, the month's change (`ChangePill`) and
  طلب و بدهی (`HeroLoans`, `.loan-hero`) are the same row: a 32dp mark on the well — the change's
  tinted pill, قرض's hand-and-coins on a disc — a 13sp muted sentence with its figure in
  `Hero.strong`, and a chevron, the row itself the 48dp target. The loans door comes second: beside
  the total and never in it, it follows the total's own story instead of splitting the total from
  its change.
- **The hero ends on its freshness line**, whose 48dp target already holds ~13dp of air under
  the words, so the card's bottom padding is a step under its top (`HeroPanel(bottom = …)`:
  `Space.m` under `Space.xl`, `Space.s` under the compact `Space.l`). Full padding there read
  bottom-heavy.
- **The freshness line is the refresh control.** «نرخ‌ها: … پیش» under the total is a
  full-width, ≥48dp button (`FreshnessLine`, both platforms, and both readings of the hero) with
  a small pen-drawn ↺ (`ActGlyph.REFRESH`) beside the words. While a fetch runs it reads «در حال
  تازه کردن…», dims to 38% and spins its mark. There is no «تازه کردن» action circle; pull to
  refresh on خانه, دارایی and دفتر is the gesture for the same act. The PWA has no pull, so the
  line is its only control.
- **Action circles** (`ActionCircle`): 56dp `primaryContainer` discs with labels, fixed
  108dp cells clustered to the centre — same rhythm at any count. Only where a page has no title
  line to hold its verbs: the lite edition's one screen («اضافه کردن», «گزارش»), and خانه before
  she holds anything («اضافه کردن دارایی», named in full beside «+ تراکنش»). Otherwise خانه is a
  reading with no circles, and دارایی has none.
- **خانه is the app's index: one section per tab, in the bar's order.** Under the hero, دفتر,
  آینده, دارایی and گزارش each get a section headed by `TabSectionHead` (`.tab-section-head`): the
  tab's own glyph from the bar (`TabGlyph`), its name at 18sp ExtraBold — a size over the cards
  inside — and the chevron, the three one door to that tab. A tab with nothing to say has no
  section, except گزارش, whose quiet start is the thing to do on an empty ledger. Sections are
  `Space.xxl` apart; the head sits `Space.s` over its first card, cards `Space.m` apart.
  - **دفتر**: the newest four rows on the paper under plain day names (never a day total — four
    rows are not a whole day), and دفتر's own review pill on the head's line, opening the deck.
  - **آینده**: what falls due in two weeks (or the reminder's window, if longer) — cheques with
    their bank's logo, each plan's next payment — with the cheque card's own warning in ink under
    the name and the countdown in amber beside the figure, bold `error` once past; then this
    month in the dues calendar, on a home card (`DuesHomeMonth`, `.dues-home`), present while this
    month has a due: its head is the door — «تقویم سررسیدها», the month in a line («این ماه ۷ سررسید
    داری، ۲ تا پرداخت شده») and the chevron — then the calendar page's own grid a size down
    (`MonthGrid(compact)`: 30dp discs, 14sp digits), each day with a due a way in too, then the key
    to its colours in words, only those the month draws («عقب افتاده»، «نزدیک»، «زمان‌بندی‌شده»،
    «پرداخت‌شده», `duesKeyFa`), unspoken because every cell already says its state. Unlike the other
    home cards it is not one door with one sentence: the head and each day speak for themselves. Then
    the three caps furthest along, each with the budget card's own sentence under its bar
    (`budgetNoteFa`), so amber is never colour alone. This is where the old attention card went:
    the thing asking for her is said in the row it is about. The rows and the month both stay, the
    rows first: the rows are what needs her next, with its figure and its warning, reaching back to a
    payment months behind; the month is where in it the dues fall and how much of it is done, which a
    list of four cannot draw. The card carries no figure, so nothing is said twice.
  - **دارایی**: «به دلار» (the change pill's 30 days in Toman against the dollar's rate over the
    same days, and what that leaves in dollars) and «پولت کجاست» (the composition, largest first,
    led by the Toman share and what that Toman would have bought at the dollar of 30 days ago, in
    the report's `barTint`). Both open the asset report. «به دلار» re-reads in coins or gold by a
    `PillToggle` on its own line under the title (دلار / سکه امامی / گرم طلای ۱۸, remembered as
    `lensUnit`, دلار by default): the total in that unit leads, then the same 30-day comparison
    against that asset's recorded rate, or one quiet line saying the rate of that day is not on file.
  - **گزارش**: «این ماه» and the one headline sentence under it. The card is the month's income,
    split: the income leads (`LeadFigure`, «درآمد»), then «پولت کجاست»'s bar — spent so far in the
    muted ink, the dues still to come before the month is out in a 40% wash of it, what is left in
    `tertiary` — and a row per part, its amount and share (`faShare`, `wholePercents` so the three
    make ۱۰۰) in the category rows' own columns (`monthSplit`, `IncomePart`). A bar and not a ring:
    when spent and dues run past the income the bar is the two of them with an ink mark where the
    income ends, each share its own percent of the income, and the shortfall a sentence in ink; a
    ring has no honest place for more than all of it. With no income yet the amounts stand alone,
    no bar and no shares, and a line says why; a due with no rate is named under them. Then the
    three biggest spending categories as the report's own `CategoryShare` rows («بیشترین خرج‌های
    خانواده» on a household's ledger, where the split above is her own).

  Every card is one make (`HomeCard`, `.home-card`): `surfaceVariant`, `Radius.card`, a 15sp
  ExtraBold title with the chevron, the whole card the door, and one spoken sentence for all of
  it. A card that answers leads with the answer (`LeadFigure`: the figure at 26sp, its sentence a
  step down beside it), then the evidence. Tracks on these cards are the paper (`background`).
- **What the reports leave out is a setting.** «کنار گذاشته از گزارش‌ها» is a row in تنظیمات's
  «دفترت» band, opening the choice (`ExcludeSheet`); the set governs دخل و خرج, خانه's month,
  the runway and the rhythm, and the household shares it. The report keeps the honesty half: a
  line naming what it is not counting, which is the door to that row (it opens تنظیمات onto the
  choice). With nothing left out there is no line.
- **«ریتم خرج» lives in دخل و خرج, not on خانه**, after the categories, the members and the
  exclusions: her own purchases by weekday and three-hour block over the report's window,
  counted rather than summed (by Toman the rent's one morning would be her busiest hour), one
  finding on top and the grid under it, hours left to right, empty blocks `surfaceVariant`. A
  habit barely moves from one day to the next, so it is a thing to read rather than to glance
  at; under four watched weeks or thirty purchases (every «۱ هفته») it is absent.
- **One unit for the whole of گزارش‌ها**: a «تومان / دلار» `PillToggle` ends the title line and
  governs both reports — every card, chart, row and drill-down sheet — rather than one toggle per
  chart, which left the cards around a dollar chart in Toman. Remembered (`reportUsd`), and
  absent until a rate has ever been seen. A window is read at its own rate: the current one at
  today's, one that is over at the mean of its recorded days, with the rates worker's
  `/usd-history` filling the days the phone never recorded. In dollars the big figures are
  dollars and the exact Toman stays under them; a chart column, line or trend month with no rate
  draws nothing, and a window with none reads in Toman whole under a line saying so. The
  sentence is an insight card: the newest finished month's «درآمد» in dollars against the mean
  of up to five before it (`incomeInDollars`), the mean because income is lumpy.
- **«۱ ماه» and «۱ هفته» chart the pace, not two bars**: «خرج روز به روز» is the window's خرج
  added up day by day, solid `onSurface`, over the whole window before's, dashed
  `onSurfaceVariant`, time left to right and today ringed as on the asset chart. Above it, the
  two figures the same day in («مهر تا امروز» / «شهریور تا همین روز»), neither called better. The
  window before draws only when the ledger watched all of it. Holding the chart (hovering, on a
  desktop) reads one lived day: a hairline through both lines, and the two figures become what
  each window spent on that day under its weekday and date («سه‌شنبه ۱۴ مهر»), «بدون خرج» for
  none; letting go puts the totals back. Longer spans keep «ماه به ماه», and its bars are not
  bare: over each column its net, the card's «مانده» or «کسری» as a signed figure, all on one
  magnitude named once under the key («عدد بالای هر ماه: مانده یا کسری‌اش، به میلیون تومان»;
  `faScaledSigned`). Green or red only beside the sign; a bare «۰» and the month still being
  written take neither, and that month says «تا امروز» under its name.
- **A category's sheet says whose it is** on a household's window: «نفر به نفر», each member's
  part as the report's own share row, in whole percents that add up to ۱۰۰ (truncated, the
  leftover points to the largest remainders). While the report reads Toman, the sheet's total
  and each part carry their dollars under them (`UsdAside`, at the window's own rate), and
  nothing at all where no rate is on file.
- **A member's shared دارایی is read-only, and looks it.** Under her own bands (and, in the lite
  edition, which has no آینده, «می‌خوام بخرم» with its add row),
  each member who shares gets a head — their face (`MemberFace`, 32dp), «دارایی فاطمه» with their
  total, and under it when they sent it («۲ ساعت پیش فرستاده», amber from `QUIET_AFTER_DAYS`) — then
  a band **outlined, not filled**: a hairline `outlineVariant`, the note suggestions' mark for «not a
  button» (`FamilyAssetHead`/`FamilyAssetBand`, `.member-assets-head`/`.band.family`). Rows keep her
  rows' columns (44dp mark; text and hairline from the same start) on one line. The share is a name
  and a figure, so the mark is read off the name: a bank's own name gives its logo, its white plate
  ringed because the band has no fill (`sharedBankOf`); a catalogue name gives the asset's mark
  (`sharedTypeOf`); a name she chose herself gets the دارایی tab's two coins on `surfaceVariant`.
  Largest first; an empty line last, its mark at 55% and its words muted.
- **آینده is one page, laid out by what asks for her** (`Future.kt`, `future.ts`). A section is
  there only while it holds something, in a fixed order, so the page is never a column of headings
  over nothing:
  - «سررسیدها»: the plans' opening lines (what leaves each month, what is left and until when, how
    this month stands), then installments, bills and cheques as **one band**, sorted by the day the
    oldest thing still owed falls due (`futureDues`) — late first, the furthest behind leading, then
    the soonest, a plan paid off last. The band's last row is the door to the month, «تقویم
    سررسیدها» with خانه's sentence under it: rows first, the month after, as on خانه.
  - «بودجه‌ها», over the cap first, then nearest it (`budgetsByUrgency`); «هدف‌ها», by deadline, one
    reached last (`goalsByUrgency`).
  - «می‌خوام بخرم», right under the goals — both are what she is saving towards, one as a sum and one
    as a thing: the holding rows on the tab's `surfaceVariant` band (`WishlistSection`,
    `.wish-band`), its sum on the heading's line once two items make one, the missing-rate line under.
  - «طلب و بدهی», one door, once there is somebody.

  The notifications-off card (`NotifyBlockedCard`) stands above them all: it is why the page would
  be silent. **One way to add**: the title line's «+ تازه» opens «چی اضافه می‌کنی؟» (`FutureAddSheet`,
  sheet `futureAdd`) — the six kinds as door rows (`DoorRow`, on the sheet's panel ground), each with
  one line saying what it is for, each opening that kind's own sheet. A band here has no add row:
  the page is not a list, and five of them made it a column of buttons. Before anything is added
  the page is دارایی's empty hint — the tab's glyph on `primaryContainer`, «هنوز چیزی اضافه نکردی»,
  one sentence that names the pill — and nothing else. A door out of the tab (`FutureDoor`,
  `.future-door`) is a band row: a 36dp `primaryContainer` disc, its name or figures at 16sp Bold, a
  quiet line under, the chevron. خانه's rows land where they point: a due at the head of the tab, a
  cap at «بودجه‌ها» (`FutureLanding`, `openFuture`).
- **A row on آینده leads with what it is**: a budget with its category's disc, a cheque with
  the logo of the bank it draws on (`BankLogo`, 36dp, the disc's slot). One she was given has the bank
  it goes into there, or the receipt glyph on a muted disc when she did not say (`DueMark`), and its
  title starts «چک دریافتی», since a name alone reads as money she owes. Goals and installments
  have no such mark and lead with their name. A cheque's caution is the sentence in ink; the
  colour that confirms it sits on the countdown, which on آینده follows the date in the line under
  the name («از بانک سامان • ۱۶ آذر ۱۴۰۵، ۴ روز گذشته», as a calendar row says its state): amber
  while there is a warning, bold `error` once the date has passed uncovered. The figure's line ends
  in «پاس شد», an in-place act's 44dp `TONAL` pill — full width, it was the card's biggest thing and a
  list of cheques read as a column of buttons. (خانه's cheque row keeps the countdown beside its
  figure: it has no act to make room for.) A chip that names a bank carries its logo (`bank-chip`,
  `Chip(lead = …)`).
- **One red per due card** (2026-12 polish): «late» is said in red once, where it can be acted on — a
  plan's due-row countdown, a cheque's countdown, and only on a bill, which has neither, its
  sentence (SemiBold, not Bold). Every other caution on the card is words in ink. A plan's bar is
  what is paid and is never red (`primary`, `tertiary` once paid off); its figure sets what is paid
  in ink and «از» the whole in `onSurfaceVariant` SemiBold, so «۰ از ۲۴۰ دلار» does not shout. The
  head's «ویرایش» / «پرداخت‌ها» sits on the name's baseline on every آینده card, not centred on the
  two-line head.
- **An installment's card places her in the run** (`InstallmentWindow`, `.inst-window`): under the
  figure, bar and «… قسط مونده» line, three payments — the last paid, quiet, a tick on a muted disc
  and «پرداخت شد»; the one due, on the tonal pill's wash (`inkWash()` / `--wash`, `Radius.field`,
  48dp, the others 40dp, `Space.xs` apart; the paper was a black slot in the card on the dark
  theme), its ring open in
  the calendar's tone and its countdown in the cheque card's words («۳ روز مونده», «فردا», «۲ روز
  گذشته»), with a chevron; the one after, a hairline ring and «بعدی» (or its own countdown once its
  day has come too). Each names itself as the schedule does, «قسط هشتم، ۱۶ آذر». The due row is the
  card's one target of its own and never a tick: it opens the payments sheet, which leads with
  «کدوم تراکنش پرداخت قسط هشتم بود؟», where a transaction or «نقدی یا از جای دیگه دادم» records it.
  The window is wider than the card's text by the rows' `Space.s` inset, so every mark stands in the
  name's column. The card's «قسط هشتم: …» line went, since the window says it; paid off stays said
  in words, and behind too once more than one payment is (in ink, their sum) — one payment behind is
  the due row and the monthly line already. A bill has no window: no run to place her in, and its one sentence already says this month
  and the next.
- **A plan's sheet asks before it tells** (`PaymentPicker`, `.pay-row`): from every door — the card,
  its due row, the calendar — the question that records the due still open comes first, then
  «پرداخت‌هایی که وصل کردی» (three, the older behind a pill), then the schedule. Under the question,
  where the due stands («سررسیدش ۱۶ آذر، ۳ روز مونده.»; bold `error` once past, the words first) and
  what a tick does. Then at most three likely rows — the exact amount, a row that names the plan,
  one within a tenth — and دفتر's search field over every row she could link, newest first, twelve
  at most. «نقدی یا از جای دیگه دادم» closes the list whatever it holds. The row is دفتر's (disc,
  title, line, figure) with three differences: the bank's logo sits on the disc where دفتر sets a
  member's face, a row of exactly the plan's amount says «همین مبلغ» under its figure in `primary`,
  and a checkbox ends it, because a tap here ticks where دفتر's row opens. Two rows that would read
  alike add the minute, then the card's last digits.
- **تقویم سررسیدها reads by day.** The month sits centred between its two steps (the earlier on
  the start side), heading the grid; «برگشت به این ماه» under it when away. A day with dues sets
  its number on a 34dp disc in the tone of what falls due — `error` late, amber near, `primary`
  ahead, muted paid — at the category disc's 16%, the digits in that tone (at 16% a disc alone
  is mud on the dark theme); today is ringed in `primary`, as the asset chart rings today; a 5dp
  dot under it per due, three at most, each in its own tone. Each row leads with the same disc
  at 40dp, so a row finds its cell: name, then its state in words in the tone (bold once late)
  with a cheque's bank after it, and the figure at the end; the heading carries the month, so
  the row says only the day. The month's total closes the rows as a statement does — a
  hairline, «جمع آذر» and its figure in the rows' figure column. A cheque she was given has its day and
  its row but is not in that total, and a line under it says so with its own sum.
- **Choices, three tiers.** `SegmentedChoice` switches the screen (one in view at most);
  `ChipChoice` slices the data below it; `PillToggle` re-reads one figure (whose total, which
  unit) and sits on that figure's own line — the chosen word on a small pill, the others bare,
  drawn about 31dp and touched at 48. On paper the pill is `primary`, never `Cta`; on the hero
  it is `Hero.well` with `Hero.strong`, `Hero.muted` for the idle word.
- Tab bar: full-width floor on `surfaceContainerHigh`, hairline on top, M3-sized soft
  `primaryContainer` indicator pill, CTA-green badge. No shadow, no island.

## Actions

Every act on a surface has one of seven roles, and the role decides its shape. A shape is never
shared between two roles: three full-width pills under each other — «نقدی یا از جای دیگه دادم»,
«ویرایش خرج ثابت», «حذف این خرج ثابت» — were one shape saying three things, the delete told apart
by the colour of its words alone (the 2026-12 audit that wrote this section).

| Role | What it is | Shape |
|---|---|---|
| **Commit** | the one answer the surface exists for: every save, «ثبت», «بفرست» | `PRIMARY` pill, `block` |
| **Way out** | leaving without it: «انصراف», «فعلاً نه», «بعداً», «برگرد» | `TONAL` pill, `block`, under the commit |
| **In-place act** | works on one line of the surface: «تغییر نرخ», «اضافه یا کم کردن» | `TONAL` pill, 44dp, ending that line |
| **Object act** | something else to do with the thing the surface is about: «ویرایش قسط», «به کسی قرض دادم», «خریدمش», «جداش کن» | a row in the act band (`Acts`) |
| **Delete** | removing that thing | the bin, a button of its own at the far end of the foot's last wide thing (`BinPair`) |
| **Door** | leads somewhere else: a tab, a room of تنظیمات, the backup reminder | a card or band row with a chevron, a `primaryContainer` disc where it has one; never a pill |
| **Dismiss** | putting the surface away | a sheet: its handle (a button, «بستن»), the scrim, Back; a page: «برگشت», a 44dp `TONAL` pill ending the title line |

**A surface ends in at most two full-width pills: the commit and its way out.** Nothing else is a
pill down there. Whatever else can be done with the thing — and its delete — comes after them as
`Acts` (`SheetActs` on a sheet, `.acts`) — `Space.m` under a sheet's pills, the same gap the bin
keeps from its companion, so pills and rows are one foot; a section's air (`Space.xxl`) where they
follow content instead (a page, a plan's schedule, a picker's list): the acts
as rows of one band, each a pen mark on a 36dp disc, its name, and a chevron when it opens a sheet
or a step (`door`; an act that happens here and now, «یکی‌اش کن», has none). An act that loses something
without being the delete («دوباره خوندن همه پیامک‌ها») is `armed`: its first tap fills the row with `error`
and puts the consequence in its words, as `ArmedButton` does to a pill. A row is exactly as tall as
the pill that saves, and so is the bin and the armed question — one token, `BlockHeight` /
`--block` (52dp), with the row's 16sp — so the foot reads as one family and cannot drift apart. A name
wraps; it never ellipsises. On a page the band is `surface` with a `surfaceContainerHighest` disc; on a sheet,
where `surface` is all but the sheet's own ground, it is `surfaceVariant` with the tonal wash for
its disc (`LocalOnSheet`, `.sheet .acts`). There is no overflow menu: an act hidden behind «⋯»
costs a tap to find out it exists.

**The delete is the bin: a button of its own, never a row among rows or a pill among pills.** Error
ink on the delete's own wash (`dangerWash()`, `--danger-wash`), the group's corner, the mark alone
with its name («حذف این قسط») as its accessible name. It is the same object in the same place on
every surface that can delete: **at the far end of the last wide thing in the foot** (`BinPair`),
which narrows for it — `Space.m` of ground between them, the bin 64dp wide and as tall as its
companion. Two buttons, two surfaces; the gap is ground, not a hairline inside one band.
- **An act row, where the surface has one** («ویرایش قسط», «به کسی قرض دادم», «خریدمش», «ویرایش اسم
  و قرار»). Where it has several (a transaction's page, a bank's) the others keep their band and the
  last stands `Space.s` under it with the bin, so the band never gets a notch cut out of it.
- **The way out, where there is no act row but two pills** (a category: beside «انصراف», the further
  of the two from the one that saves).
- **The save, where it is the only wide thing** (budget, goal, cheque, a loan's line, a holding that
  cannot be lent). The commit stays the one green pill; the bin is nothing like its shape or colour,
  and what guards a slip is the gap and the two taps (below), not distance.
- **Nothing to stand beside** (a bank's page while its balance field is open and no other row is
  left): the bin stands alone at the far end and says its name in words. This is the only place it carries words unarmed.

A switch that belongs to the thing (a bank's «توی جمع حساب بشه») sits over the acts, so the bin and
its companion stay the surface's last line.

**Pills share a row only as equal answers to one question** — «آره / لازم بود / نه», «اضافه کن /
کم کن», a person's two moves — in equal cells, short words. A commit and its way out stack: their
labels are sentences («برگردون به همونی که پیامک گفته») and big text must wrap, not cut. The one
thing a commit shares a row with that is not such an answer is the bin, on the terms above.

**A list's way to grow is its own last row** (`ListAddRow`, `ListAdd`): the pen's «+» where the
radios and ticks stand and the words in `primary` — «یه نفر تازه» under the people, «قسط یا خرج
ثابت تازه با همین پرداخت» under the plans, «نقدی یا از جای دیگه دادم» under the transactions that
could have paid, where it closes the picker's list whatever that holds, the no-match line included.
It is one more answer to the list's question, so it is not a pill under the list and not a typed
«+» on one. Under rows that lead with دفتر's disc the «+» takes the disc's slot instead. A root
tab's bands are not such a list: what آینده holds is added from its title pill alone.

**Losing something is two taps, in one of two forms, and both say the consequence.** Deleting the
thing a surface is about is the bin: the first tap fills it with `error` and its companion gives
way to the question, in words on the delete's wash («مطمئنی؟ برای حذف دوباره بزن», or what goes:
«موجودی‌ای که نوشتی پاک می‌شه؛ برای حذف دوباره بزن»). **Only the bin confirms**, where the first tap
found it. The words are not a button: a thumb that slipped off «ذخیره» onto the bin and reaches
back for the save lands on them, and that stands the delete down like any other tap elsewhere —
which is what makes it safe for the bin to sit beside a save. The companion is back the moment it
stands down. Where losing something *is* the surface's answer — «بستن بدون ذخیره»,
restoring a backup over the ledger, joining another family, removing a member, clearing duplicate
budgets from inside their card — it is a `DANGER` pill armed by `ArmedButton` the same way. The
armed words are a live region on both. Red is never the only signal at the step that deletes: the
words carry it, the colour confirms.

**An armed two-tap stands down by itself** (`rememberArmed`, `useArmed`; `armedConfirms` is the
rule, tested on both sides): a tap anywhere else, focus leaving it, or eight seconds (`ARMED_MS`)
going by. A second tap after that arms again and deletes nothing, so a first tap she forgot, or a
phone picked up later, is never one tap from losing something. The tap that stood it down still
does whatever it was for.

**دفتر's selection is the same foot, on the tab bar's floor** (`SelectionBar`, `SelectBar`;
`Selection.kt` / `selection.ts` hold its rules and words). Holding a row starts it — on the PWA
Shift-click or Shift+Enter too — and the mode is nothing more than «something is picked»: a tap
picks, a day's heading ticks its whole day, and «انصراف», back or letting the last row go ends it.
A picked row says so three ways (the wash, the tick where its mark was, the checkbox a screen
reader hears), and a pick is the transaction, so search and filters hide rows without unpicking
them — the bar says how many it cannot show. The bar takes the tab bar's ground and hairline
rather than floating over it: the count and what the picks add up to, the way out, then `Acts` —
«تغییر دسته» as the one row, the bin beside it. Its armed words count («۳ تراکنش پاک می‌شه…»), say
what stays because it is someone else's and what a plan or a loan stops counting, and the notice
after it is the undo. One category over the picks is asked by a commit that says how many
(«ثبت برای ۳ تراکنش»), since a tile tap over twenty rows has no undo; no «برای موارد مشابه» there.

## Buttons

**Every control that stands on its own is a pill** (`PillButton` / `.pill`); a bare line of
coloured text reads as a caption until it is tried. No `TextButton` anywhere. The voices:

- `PRIMARY` — `Cta`, the one commit on a surface. 9.4:1.
- `TONAL` — the ordinary act. Its fill is a **wash of ink** (forest 9% light, on-surface 10%
  dark; `inkWash()`, `--wash`), not a fixed surface, so it stands off page, sheet and card alike;
  `surfaceVariant` vanished on cards (1.08:1).
- `DANGER` — error ink on **its own wash** (error 10% light, 14% dark; `dangerWash()`,
  `--danger-wash`): an act that loses something, quiet until armed, and never the same pill as the
  tonal one beside it. The bin's ground is the same wash. 5.2:1 at worst.
- `ARMED` — error-filled, set only by `ArmedButton`: the first tap turns the label into the
  consequence and the pill red, announced as a live region. 7.3:1.
- `HERO` — the tonal pill on the green field.

**Two sizes, and only two.** `block` is a sheet's full-width answer (52dp, 16sp); in-place acts
are 44dp, 14sp (drawn; Compose and the browser give the finger its 48). `PillButton` takes no
size parameters and no CSS resizes `.pill`: a 2026-10 audit found sheet commits at 52, 56 and
60dp, a Material `Button` beside a pill under the same sheet, and the day stepper at 40dp/12sp —
one app speaking in five accents. The commit and its way out both wear `block`, so «انصراف» is
never a size down from the commit it sits under. The one
family outside the two sizes is the title line (دفتر, دارایی) — the «+ تراکنش» / «+ دارایی» pill
(`TitleAddButton`), the paste and search discs,
«دسته‌ها» and the review pill — a 48dp toolbar on the neutral well, sized as one row; a 44dp pill
in it would sit visibly short of its neighbours.
Inside a card, answers to one question share a row in equal cells («آره / لازم بود / نه»), and
the one act that loses something takes its own full-width row, so its armed sentence always has
room. A list of figures keeps its tools off the list: «حساب‌های بانکی» is one band of rows — logo,
name, how fresh, figure, the asset row's make — and a row opens that account's own page, built like a
transaction's or a person's: the figure and its words, then the acts as bands (اصلاح موجودی, دیدن
پیامک‌ها), the «توی جمع حساب بشه» switch as تنظیمات's bank row, and «حذف حساب» last in a band of its
own, its armed line naming what goes. A card of switches and pills per bank made the sheet four
screens tall and put a delete one tap inside every correction. What works on the whole list sits a
section's air under it as one act band, not pills: «اضافه کردن شمارهٔ بانک از پیامک‌ها» (the envelope,
a door into the sender picker) and «دوباره خوندن همه پیامک‌ها» (armed). Two grey full-width pills
there read as a commit and its way out on a sheet that has neither. A bank read from messages that has
gone [`QUIET_AFTER_DAYS`] without one says so on its row in words («۸ روزه پیامی ازش ندیدیم», amber
confirming) and دارایی's bank row counts it («۱ قدیمی»); a bank she keeps by hand is never called
quiet — its row says «دستی» and when she wrote it. A **door** that leads elsewhere
(the backup reminder) is a card with a chevron, not a pill.

**A secondary act ends the line it works on.** On a holding's sheet the name's pill ends the title
line (the title wraps rather than cut), «اضافه یا کم کردن» ends the amount's own question
(`SheetLabel(act = …)`, `.sheet-label-line`) and «تغییر نرخ» the rate's; the one door to a closed
section, «قیمت خریدش رو بنویس», stands where «چند خریدی؟» opens, with a section's air over it. On lines
of their own they were four loose pills at three alignments, and the adjust split the amount from its
«یعنی …». Open, the adjust is a panel under the amount — `surfaceContainer`, `Radius.card`, the
«یعنی …» card's sibling — holding its question with the unit («چقدر گرم اضافه یا کم شده؟»), the change,
a line under it saying what each side makes the amount, and «اضافه کن» / «کم کن» in equal cells; the
pill that opened it reads «بستن». A pill may lead with a pen mark (`lead`, children on the PWA), never
a typed «＋».

**A car's price is the wallet's choice again.** «قیمتش رو چطور وارد می‌کنی؟» over «خودکار / دستی»
(`SegmentedChoice`), the same question a coin's sheet asks about its balance, not a door row of its
own: two ways to fill one figure is a choice, and the sheet already had the control for it. «خودکار»
with no car picked opens the picker; picked, the market's figure stands in the `primaryContainer`
card under «ماشینت», whose line ends in «عوضش کن». «دستی» gives the field back, seeded with the price
just shown. The picker takes the sheet over at one height (60% of the screen) so the search field
does not move as results narrow: «کدوم ماشین؟» with «برگرد» ending its line, one field that finds a
brand or a model by any of its names, the brands under it to walk instead, then «مدل چه سالیه؟» with
one row per year, its trim and its price.

**A commit never greys out.** It is `PRIMARY` from the moment the sheet opens, and a tap on an
unfinished form saves nothing: it lets go of focus (the keyboard was covering the words) and
raises a sentence under each field that is in the way — «مبلغش رو بنویس.», «دسته‌اش رو انتخاب
کن.» A dimmed button says *no* without saying *why*; a commit that sat tonal until the form was
complete looked like «انصراف» beside it. Dimmed (38% on both platforms) is kept for two cases
only: work in flight, whose label already says «در حال …», and a stepper at its end — «روز بعد»
beside «امروز».

**A note keeps itself.** A transaction's note field has no save: what she typed is kept when the
field lets go, when the page or deck card closes, and when the app is sent away. A save pill there
was one more thing to finish, and on the deck a category tap moves to the next card and took
unsaved words with it. Only a changed note is written. The manual-entry sheet is a form, so its
note goes with «ثبت تراکنش».

**Suggestions are not pills.** Under a note field, the notes she keeps writing sit on one
scrolling line as outlined chips: hairline `outlineVariant`, no fill, 13sp Medium, 32dp drawn and
48 touched (`NoteSuggestions`, `.note-suggestion`). Filled pills there read as more buttons beside
the field. A tap fills the field, keeps it and closes the keyboard; on the manual-entry form it
only fills.

## Spacing

`Space` scale: 4 / 8 / 12 / 16 / 20 / 32 / 48. Screen gutter is `Space.xl` (20) — `edge` in
Ui.kt is the one place that number lives. Section gaps are `Space.xxl`; more air above a
heading than below it, everywhere.

## Motion

- `Motion.settle()` — critically damped spring (stiffness 340), the default for any moving
  value (budget bars). `Motion.press()` — stiffer spring for press-give: PillButton and
  ActionCircle scale to 0.97/0.94 on touch-down, from the frame the finger lands.
- `Motion.enter`/`exit` easings stay for enter/exit choreography. The one authored moment
  is the hero total sliding up on refresh. Nothing overshoots.

## Iconography

One pen (`pen()`: round caps, 2dp at 24, thinner in smaller boxes) draws everything: tab
glyphs, category marks, the person, the check, the plus, the receipt. Category marks are
Lucide's drawings (ISC, vendored as path data in `CategoryIcon.kt`, licence in
`assets/licenses/lucide.txt`) inked with that pen, so they match the hand-drawn tab bar; six
stay drawn by hand because no set has them (همسر's ring, the unknown dots, and the faces:
خرج اتینا's, مامان's bun, بابا's سبیل, پارتنر's heart eyes).
**No emoji as icons**
— empty states use the drawn glyphs on `primaryContainer` discs; settings rows use drawn
marks or real logos (banks on white plates). Settings rows borrow category marks (ENVELOPE, TAG,
STACK, SWAP, TRAY, HOUSE) plus `SHEET` (Lucide `sheet`, the CSV export's row), which is a row
mark only and never offered in the category picker.

## Standing rules the visuals must keep

- Words carry warnings; colour only confirms — and never contradicts: the freshness dot is
  `Hero.warn` whenever any caution sentence is on the card, `Hero.mint` only when connected
  and fresh.
- Figures truncate, never round up; large amounts are spelled out in words underneath.
- A share of a whole is never a bare «۰٪» for something nor «۱۰۰٪» short of all: «<۱٪» and «>۹۹٪»,
  the mark and its digits one LTR island, said «کمتر از ۱ درصد» aloud (`faShare`, `spokenFa`). A
  change that moved says «<۰٫۱٪» where its one place would print «۰» (`faChange`).
- Charts run LTR inside the RTL page; gain is green in both themes.
- No gamification: no confetti, streaks, scores, or comparison.
- Widget and launcher carry the same pair (Widget.kt constants, `widget_bg.xml`,
  `ic_launcher_*`): forest ground, bright-green figure.
