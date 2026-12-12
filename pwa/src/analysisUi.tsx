import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { analysisSettings, availableCash, basketChoices, cashForecast, explainPortfolio, forecastEvents, price,
  purchasingPower, simulatedGap, spendingSignals, withPrice } from './analysis';
import type { AnalysisSettings, CashEvent } from './analysis';
import { usePlans } from './budgetUi';
import { resolveType } from './catalog';
import { csvRial } from './csv';
import { currentEffective, currentList, currentTotals } from './data';
import type { AssetRates } from './data';
import { bankStaleDays, useLedger } from './derived';
import { faCompact, faDate, faHeld, moneyUnit, showRial, tomanOf } from './format';
import { rialToField, tomanFieldToRial } from './installments';
import { DAY_MS } from './jalali';
import { faDayMonth } from './loans';
import type { Wanted } from './model';
import { registerPage } from './nav';
import type { Plans } from './plans';
import { HistoryChart } from './report';
import { MAX_PLAUSIBLE_RIAL } from './sms';
import { pref, setPref, useData } from './state';
import { openTxn, useTehranDay } from './timeline';
import { AmountField, ArmedButton, ChipChoice, Panel, PillButton, Screen, SegmentedChoice, TextField } from './ui';
import { wantedName } from './wishlist';
import './analysis.css';

const figure = (n: number | null): string => n == null ? 'نامشخص' : `${faCompact(tomanOf(n), 2)} ${moneyUnit()}`;
const save = (next: AnalysisSettings) => setPref('analysisSettings', JSON.stringify(next));
function Hint({ children, warn }: { children: ComponentChildren; warn?: boolean }) {
  return <p class="rp-note" style={warn ? { color: 'var(--error)' } : undefined}>{children}</p>;
}
function Group({ title, children }: { title: string; children: ComponentChildren }) {
  return <Panel class="analysis-group"><h2>{title}</h2>{children}</Panel>;
}
function FigureRow({ name, rial }: { name: string; rial: number | null }) {
  return <p class="analysis-row"><span>{name}</span><b class="figure">{figure(rial)}</b></p>;
}
function PriceField({ label, text, change }: { label: string; text: string; change: (s: string) => void }) {
  return <AmountField label={`${label} (${moneyUnit()})`} raw={text} onRaw={change} decimals={showRial() ? 0 : 1} />;
}

function RateWarning() {
  const rates = pref('rates');
  return Date.now() - (rates?.updatedAt ?? 0) > DAY_MS || rates?.staleIds?.length
    ? <Hint warn>بعضی نرخ‌ها ممکنه قدیمی باشن. مبلغ‌های وابسته به نرخ رو بررسی کن.</Hint> : null;
}

function AnalysisPage({ assets }: { assets: boolean }) {
  useData();
  const today = useTehranDay();
  const raw = pref('analysisSettings');
  const settings = useMemo(() => analysisSettings(raw, today), [raw, today]);
  const pages = ['۳۰ روز بعد', 'قدرت خرید', 'خرج‌ها'];
  const [tab, select] = useState(assets ? 1 : 0);
  return (
    <Screen title="بررسی پولم" back tabs={false}>
      <div class="analysis-page">
        <SegmentedChoice options={[0, 1, 2]} selected={tab} label={(i) => pages[i]} onSelect={select} />
        {tab !== 2 && <RateWarning />}
        {tab === 0 ? <Forecast today={today} settings={settings} /> : tab === 1 ? <WealthDetails settings={settings} /> : <Signals today={today} />}
      </div>
    </Screen>
  );
}

function useProjection(today: number, settings: AnalysisSettings) {
  const { view, plans } = usePlans();
  const accounts = view.bankAccounts.filter((a) => !a.disabled);
  const cash = availableCash(currentList(), accounts.some((a) => a.anchored));
  const events = forecastEvents(today, plans.installments, plans.cheques, settings.income);
  const checkBanks = accounts.some((a) => !a.trusted || bankStaleDays(a, Date.now()) != null);
  return { cash, events, checkBanks, plans };
}

function ProjectionNotes({ cash, events, checkBanks }: ReturnType<typeof useProjection>) {
  const missing = events.filter((e) => e.rial == null).map((e) => e.name).join('، ');
  return (
    <>
      {cash == null && <Hint>اول پول نقد یا موجودی حسابت رو توی دارایی ثبت کن.</Hint>}
      {checkBanks && <Hint warn>موجودی بعضی حساب‌ها نیاز به بررسی داره. حساب بدون موجودی اولیه توی جمع نیومده.</Hint>}
      {missing && <Hint warn>{`نرخ ${missing} رو نداریم. مانده از سررسیدش به بعد مشخص نیست.`}</Hint>}
      <Hint>ماندهٔ آخر هر روز، فقط با قسط‌ها، خرج‌های ثابت، چک‌ها و درآمدی که اینجا می‌نویسی. عقب‌افتاده‌ها برای امروز حساب شدن. خرج روزمره حساب نشده.</Hint>
      <Hint>جمع نقد و حساب‌هاست. موجودی حساب هر چک رو جدا چک کن. قسط ارزی یا طلا با نرخ فعلی حساب شده.</Hint>
    </>
  );
}

function Forecast({ today, settings }: { today: number; settings: AnalysisSettings }) {
  const projection = useProjection(today, settings);
  const { cash, events, plans } = projection;
  const days = cashForecast(today, cash, events);
  const first = days.find((d) => (d.balance ?? 0) < 0);
  const [all, showAll] = useState(false);
  const points = days.flatMap((d): Array<[number, number]> => d.balance == null ? [] : [[d.day, d.balance]]);
  return (
    <>
      <Group title={`تا ${faDayMonth(today + 29, today)} چقدر می‌مونه؟`}>
        <p class="analysis-main figure">{figure(days[29].balance)}</p>
        <FigureRow name="نقد و حساب‌ها" rial={cash} />
        {first && <Hint warn>{`اولین کسری در ${faDayMonth(first.day, today)}، ${figure(-first.balance!)}`}</Hint>}
        {points.length > 1 && <HistoryChart points={points} tone="var(--primary)" height={108} fill="forecast-fill" />}
        <ProjectionNotes {...projection} />
      </Group>
      <IncomeForm today={today} settings={settings} key={today} />
      <Purchase today={today} cash={cash} plans={plans} events={events} />
      <Group title="ماندهٔ روزانه">
        {!events.length && <Hint>برای این ۳۰ روز هنوز پرداخت یا درآمدی ثبت نشده.</Hint>}
        <PillButton label={all ? 'فقط روزهای تراکنش' : 'هر ۳۰ روز'} onClick={() => showAll(!all)} />
        {days.filter((day) => all || day.events.length).map((day) => (
          <div key={day.day}>
            <FigureRow name={faDayMonth(day.day, today)} rial={day.balance} />
            {day.events.map((e) => <Hint>{`${e.name}، ${figure(e.rial)}`}</Hint>)}
          </div>
        ))}
      </Group>
    </>
  );
}

function IncomeForm({ today, settings }: { today: number; settings: AnalysisSettings }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [day, choose] = useState(today);
  const [error, setError] = useState(false);
  const add = () => {
    const rial = tomanFieldToRial(text);
    if (!name.trim() || rial == null) { setError(true); return; }
    save({ ...settings, income: [...settings.income, { name: name.trim(), day, rial }] });
    setName(''); setText(''); choose(today); setError(false);
  };
  return (
    <Group title="چه پولی قراره برسه؟">
      {settings.income.map((item, i) => <div key={`${item.name}:${item.day}:${i}`}>
        <FigureRow name={`${item.name}، ${faDayMonth(item.day, today)}`} rial={item.rial} />
        <ArmedButton label="حذف" armedLabel="برای حذف دوباره بزن"
          onConfirmed={() => save({ ...settings, income: settings.income.filter((_, j) => i !== j) })} />
      </div>)}
      <Hint>فقط برای پیش‌بینیه و توی دفتر نمیاد. وقتی پول رسید از این فهرست حذفش کن.</Hint>
      <TextField label="اسم درآمد" value={name} onInput={setName} maxLength={32} />
      <PriceField label="مبلغ" text={text} change={setText} />
      <ChipChoice options={Array.from({ length: 30 }, (_, i) => today + i)} selected={day}
        label={(d) => d === today ? 'امروز' : faDayMonth(d, today)} onSelect={choose} scroll />
      {error && <Hint warn>اسم و مبلغ درست رو بنویس.</Hint>}
      <PillButton label="افزودن درآمد" voice="primary" onClick={add} />
    </Group>
  );
}

function Purchase({ today, cash, plans, events }: { today: number; cash: number | null; plans: Plans; events: CashEvent[] }) {
  const [chosen, choose] = useState('');
  const wanted = pref('wanted');
  const title = 'اگه امروز بخرمش چی؟';
  if (!wanted.length) return <Group title={title}><Hint>اول توی آینده، چیزی به «می‌خوام بخرم» اضافه کن.</Hint></Group>;
  const pick = wanted.find((item) => item.id === chosen) ?? wanted[0];
  return (
    <Group title={title}>
      <ChipChoice options={wanted} selected={pick} label={(item) => wantedName(item, resolveType(item.typeId, pref('rates')?.coins ?? []).fa)}
        onSelect={(item) => choose(item.id)} scroll />
      <PurchaseImpact pick={pick} today={today} cash={cash} plans={plans} events={events} />
    </Group>
  );
}

export function PurchasePreview({ draft }: { draft: Wanted }) {
  const today = useTehranDay();
  const raw = pref('analysisSettings');
  const settings = useMemo(() => analysisSettings(raw, today), [raw, today]);
  const projection = useProjection(today, settings);
  return (
    <Group title="اثر خرید روی پولم">
      <RateWarning />
      <PurchaseImpact pick={draft} today={today} {...projection} />
      <ProjectionNotes {...projection} />
    </Group>
  );
}

function PurchaseImpact({ pick, today, cash, plans, events }: {
  pick: Wanted; today: number; cash: number | null; plans: Plans; events: CashEvent[];
}) {
  const toman = pick.amount * currentEffective()[pick.typeId];
  if (!Number.isFinite(toman) || toman * 10 < 1 || toman * 10 > MAX_PLAUSIBLE_RIAL) {
    return <Hint warn>قیمت معتبر نداریم. خرید رو حساب نکردیم.</Hint>;
  }
  const cost = csvRial(toman);
  const left = cash == null ? null : cash - cost;
  const days = cashForecast(today, left, events);
  const first = days.find((d) => (d.balance ?? 0) < 0);
  return (
    <>
      <FigureRow name="قیمت خرید" rial={cost} />
      <FigureRow name="نقد بعد از خرید" rial={left} />
      <FigureRow name="ماندهٔ روز سی‌ام" rial={days[29].balance} />
      {left != null && left < 0 ? <Hint warn>{`برای خرید ${figure(-left)} کم داری.`}</Hint>
        : first ? <Hint warn>{`اولین کسری در ${faDayMonth(first.day, today)}، ${figure(-first.balance!)}`}</Hint>
          : days[29].balance != null && <Hint>با همین برنامه، آخر هیچ روزی کسری نداری.</Hint>}
      {plans.goals.map((g) => <FigureRow key={g.goal.id} name={`تا هدف ${g.goal.nameFa} بعد از خرید`}
        rial={simulatedGap(g.currentRial, g.targetRial, cost)} />)}
      <Hint>فقط یه فرضه. اگه خرید رو خرج حساب کنی، از پس‌انداز هر هدف جدا کم می‌شه. چیزی توی دفتر یا دارایی عوض نمی‌شه.</Hint>
    </>
  );
}

function WealthDetails({ settings }: { settings: AnalysisSettings }) {
  const view = useLedger();
  const today = Math.trunc(Date.now() / DAY_MS);
  const wealth = Object.fromEntries(Object.entries(pref('history')).filter(([d]) => Number(d) >= today - 30 && Number(d) < today));
  const from = Object.keys(wealth).map(Number).sort((a, b) => a - b)[0] ?? today - 30;
  const past: AssetRates = { ...pref('assetRates'), usd: pref('rateHistory') };
  const effective = currentEffective();
  const totals = currentTotals();
  const change = wealth[from] == null ? null : explainPortfolio(from, today, wealth[from], totals, currentList(), effective, past, view.entries);
  const series = Object.fromEntries(settings.units.map((id) => [id, { ...past[id], [today]: effective[id] }]));
  const points = change?.change == null ? [] : purchasingPower({ ...wealth, [today]: totals.toman }, series, settings.units, settings.goods);
  const real = points.at(-1)?.[1] ?? 0;
  return (
    <>
      {!change ? <Group title="تغییر دارایی"><Hint>برای مقایسه، دست‌کم دو روز دارایی با نرخ کامل لازمه.</Hint></Group>
      : <Group title={`از ${faDate(from)} تا امروز`}>
        <FigureRow name="تغییر کل دارایی" rial={change.change} />
        <FigureRow name="اثر تقریبی نرخ‌ها" rial={change.market} />
        <FigureRow name="واریزهای ثبت‌شده" rial={change.deposits} />
        <FigureRow name="برداشت‌های ثبت‌شده" rial={change.withdrawals} />
        <FigureRow name="باقی تغییرات" rial={change.difference} />
        <Hint>فقط ردیف‌های خودت توی دفتر، بدون انتقال بین حساب‌ها و تکراری‌ها. تغییر مقدار دارایی و تراکنش ثبت‌نشده می‌تونه باعث اختلاف بشه.</Hint>
        <Hint>برای اثر نرخ، مقدار امروز هر دارایی رو با نرخ اول بازه مقایسه کردیم. مقدار گذشته رو نداریم، پس این سود و زیان قطعی نیست.</Hint>
        {change.market == null && <Hint warn>برای بعضی دارایی‌ها نرخ اول یا آخر بازه رو نداریم.</Hint>}
      </Group>}
      <Group title="قدرت خرید من">
        <Hint>هر مورد توی سبد سهم برابر داره. نمودار می‌گه نسبت به اول بازه چقدر بیشتر یا کمتر از همین سبد می‌تونی بخری.</Hint>
        <div class="chips scroll">
          {Object.entries(basketChoices).map(([id, title]) => {
            const on = settings.units.includes(id);
            return <button key={id} type="button" class="chip" role="checkbox" aria-checked={on}
              onClick={() => save({ ...settings, units: on ? settings.units.filter((u) => u !== id) : [...settings.units, id] })}>{title}</button>;
          })}
        </div>
        {!settings.units.length && !settings.goods.length ? <Hint>دست‌کم یه مورد انتخاب کن.</Hint>
          : points.length < 2 || points.at(-1)?.[0] !== today ? <Hint>نرخ سبد یا ارزش دارایی برای مقایسه کامل نیست.</Hint> : (
            <>
              <p class="analysis-main figure">{real > 0 ? `${faHeld(real, 1)}٪ بیشتر` : real < 0 ? `${faHeld(-real, 1)}٪ کمتر` : 'بدون تغییر'}</p>
              <HistoryChart points={points} tone="var(--primary)" height={108} fill="power-fill" />
              <Hint>{`از ${faDayMonth(from, today)} تا امروز، فقط روزهایی که نرخ سبد کامل بوده.`}</Hint>
            </>
          )}
      </Group>
      <GoodsForm settings={settings} from={from} today={today} />
    </>
  );
}

function GoodsForm({ settings, from, today }: { settings: AnalysisSettings; from: number; today: number }) {
  const [name, setName] = useState('');
  const [before, setBefore] = useState('');
  const [now, setNow] = useState('');
  const [error, setError] = useState(false);
  const add = () => {
    const start = tomanFieldToRial(before);
    const end = tomanFieldToRial(now);
    if (!name.trim() || start == null || end == null) { setError(true); return; }
    save(withPrice(settings, name.trim(), from, start, today, end));
    setName(''); setBefore(''); setNow(''); setError(false);
  };
  return (
    <Group title="کالای روزمره">
      <Hint>قیمت یه مقدار ثابت، مثلاً یه کیلو برنج رو بنویس. تا وقتی قیمت تازه ندی، آخرین قیمت ثبت‌شده رو حساب می‌کنیم.</Hint>
      {settings.goods.map((item) => {
        const start = price(item, from);
        const end = price(item, today);
        return <div key={item.name}>
          <FigureRow name={item.name} rial={end} />
          <div class="analysis-actions">
            <PillButton label="ویرایش" onClick={() => {
              setName(item.name); setBefore(start == null ? '' : rialToField(start)); setNow(end == null ? '' : rialToField(end));
            }} />
            <ArmedButton label="حذف" armedLabel="برای حذف دوباره بزن"
              onConfirmed={() => save({ ...settings, goods: settings.goods.filter((g) => g !== item) })} />
          </div>
        </div>;
      })}
      <TextField label="اسم کالا" value={name} onInput={setName} maxLength={32} />
      <PriceField label={`قیمت ${faDate(from)}`} text={before} change={setBefore} />
      <PriceField label="قیمت امروز" text={now} change={setNow} />
      {error && <Hint warn>اسم کالا و هر دو قیمت رو بنویس.</Hint>}
      <PillButton label="ثبت قیمت" voice="primary" onClick={add} />
    </Group>
  );
}

function Signals({ today }: { today: number }) {
  const view = useLedger();
  const excluded = pref('reportExcluded');
  const { jumps, repeats } = useMemo(() => spendingSignals(view.entries, today, new Set(excluded)), [view, today, excluded]);
  return (
    <>
      <Group title="کدوم خرج بیشتر شده؟">
        <Hint>۳۰ روز اخیر در برابر ۳۰ روز قبلش، فقط خرج‌های خودت توی گزارش. دست‌کم دو خرید و ۵۰٪ افزایش.</Hint>
        {!jumps.length && <Hint>با داده‌های فعلی افزایشی با این شرایط پیدا نکردیم.</Hint>}
        {jumps.map((jump) => <div>
          <FigureRow name={jump.name} rial={jump.now} />
          <Hint>{`دورهٔ قبل ${figure(jump.before)}، افزایش ${figure(jump.now - jump.before)}`}</Hint>
        </div>)}
      </Group>
      <Group title="پرداخت‌های تکراری">
        <Hint>سه پرداخت آخر به یه فروشنده، تقریباً هر هفته یا هر ماه. اگه مبلغ‌ها تا ۲۰٪ فرق داشته باشن، شاید اشتراک باشه.</Hint>
        {!repeats.length && <Hint>هنوز الگوی تکراری پیدا نکردیم.</Hint>}
        {repeats.map((r) => <div class="analysis-repeat">
          <b>{r.name}</b>
          <Hint>{[r.weekly ? 'هفتگی' : 'ماهانه', r.steady ? 'اشتراک احتمالی' : null].filter(Boolean).join('، ')}</Hint>
          {r.entries.map((e) => <PillButton key={e.txn.ref} label={`${faDayMonth(e.txn.day, today)}، ${figure(e.txn.amountRial)}`}
            onClick={() => openTxn(e.txn.ref)} />)}
        </div>)}
      </Group>
    </>
  );
}

registerPage('analysis', AnalysisPage);
