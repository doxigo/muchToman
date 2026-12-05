/**
 * CarsUi.kt, one to one: which car a «خودرو» is, inside the holding's sheet and the wanted thing's —
 * cars.ts for what is stored.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  CAR_AUTO_FA, carCountFa, carFresh, carIndex, carNameFa, carStatusFa, carText, carTrimFa, fetchCarYears, searchCars, wantCarCatalog,
} from './cars';
import type { CarHit, CarYears } from './cars';
import { bidi, faCompact, faDigits, moneyUnit } from './format';
import { FitLine } from './homeSheets';
import type { CarBrand, CarLink, CarOption } from './model';
import { pref } from './state';
import { PillButton, SegmentedChoice, SheetLabel } from './ui';

/**
 * «قیمتش رو چطور وارد می‌کنی؟»: خودکار or دستی, the choice a coin's wallet already is on this sheet.
 * «خودکار» with no car yet opens CarPicker; with one, its market price stands in a card where the
 * field she would type into stands, and «عوضش کن» ends that card's own line. «دستی» hands the figure
 * back to her, starting from the price she was just shown.
 */
export function CarSection({ car, toman, onPick, onTypeOwn }: {
  car: CarLink | null; toman: number | null; onPick: () => void; onTypeOwn: () => void;
}) {
  // A car's sheet is the one place the lists are asked for, and asking here has them ready by the tap.
  useEffect(() => { void wantCarCatalog(); }, []);
  const picked = car != null && toman != null;
  const now = Date.now();
  return (
    <>
      <SheetLabel>قیمتش رو چطور وارد می‌کنی؟</SheetLabel>
      <SegmentedChoice<'AUTO' | 'MANUAL'> options={['AUTO', 'MANUAL']} selected={picked ? 'AUTO' : 'MANUAL'}
        label={(s) => (s === 'AUTO' ? 'خودکار' : 'دستی')}
        onSelect={(s) => { if (s === 'AUTO' && !picked) onPick(); else if (s === 'MANUAL' && picked) onTypeOwn(); }} />
      {!picked ? <p class="note" style={{ paddingTop: 'var(--s)' }}>{CAR_AUTO_FA}</p> : (
        <>
          <SheetLabel act={<PillButton label="عوضش کن" onClick={onPick} />}>ماشینت</SheetLabel>
          {/* The wallet's card, for the same reason: the figure is read, not typed. */}
          <div class="edit-card" style={{ marginTop: 0 }}>
            <p class="car-name">{carNameFa(car)}</p>
            <FitLine text={`${faCompact(toman, 2, true)} ${moneyUnit()}`} max={30} min={18} weight={800} />
            {/* Words first: an old price says it is old and which one is shown; red only confirms. */}
            <p class={`status${carFresh(car, now) ? '' : ' error'}`}>{carStatusFa(car, now)}</p>
          </div>
          {car.trim && <p class="note" style={{ paddingTop: 'var(--s)' }}>{carTrimFa(car.trim)}</p>}
        </>
      )}
    </>
  );
}

/**
 * One field that finds a car by any of its names, over the brands to walk instead; then that car's
 * years, each a specific year with the trim and the price it is for. The lists are the kept
 * catalogue, so they are there the moment it opens; only a model's years are fetched, because those
 * are the prices. Inline in the sheet: the sheet she is in is the thing being filled. «برگرد» ends
 * the question's line and goes up a level, and out from the top one. One height for every step
 * (`.car-pick`), so the field does not drop away under her thumb when a search narrows to one row.
 */
export function CarPicker({ onPick, onClose }: { onPick: (car: CarLink, toman: number) => void; onClose: () => void }) {
  const [catalog, setCatalog] = useState(() => pref('carCatalog'));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    // Kept and fresh, this is the same list back at once; kept and old, the new one swaps in quietly.
    void wantCarCatalog().then((got) => { if (live) { if (got) setCatalog(got); else setFailed(true); } });
    return () => { live = false; };
  }, [attempt]);
  const index = useMemo(() => carIndex(catalog?.brands ?? []), [catalog]);

  const [brand, setBrand] = useState<CarBrand | null>(null);
  const [chosen, setChosen] = useState<{ brand: CarBrand; model: CarOption } | null>(null);
  const [query, setQuery] = useState('');
  // Up a level: from the years to the list she tapped in, what she typed still there.
  const back = () => (chosen ? setChosen(null) : brand ? (setBrand(null), setQuery('')) : onClose());
  const backPill = <PillButton label="برگرد" onClick={back} />;

  if (chosen) {
    return (
      <div class="car-pick">
        <SheetLabel act={backPill}>مدل چه سالیه؟</SheetLabel>
        <p class="note">{carText(chosen.model.name)}</p>
        <CarYearRows brand={chosen.brand} model={chosen.model} onPick={onPick} />
      </div>
    );
  }

  const q = query.trim();
  const hits: CarHit[] = q ? searchCars(index, q, brand?.id)
    : brand ? brand.models.map((model) => ({ brand, model }))
    : (catalog?.brands ?? []).map((b) => ({ brand: b, model: null }));
  return (
    <div class="car-pick">
      <SheetLabel act={backPill}>کدوم ماشین؟</SheetLabel>
      {brand && <p class="note">{carText(brand.name)}</p>}
      {!catalog?.brands.length ? (failed ? (
        // The first ask, with nothing kept to fall back on. The way past it is said with the failure.
        <>
          <p class="err" aria-live="polite">لیست ماشین‌ها الان نمیاد. بعداً دوباره امتحان کن، یا برگرد و قیمت رو دستی بنویس.</p>
          <div><PillButton label="دوباره امتحان کن" onClick={() => setAttempt(attempt + 1)} /></div>
        </>
      ) : <p class="note" style={{ padding: 'var(--l) var(--xs)' }}>در حال گرفتن لیست ماشین‌ها…</p>) : (
        <>
          <label class="field" style={{ marginTop: 'var(--s)' }}>
            <input value={query} placeholder="مثلاً پژو ۲۰۶ یا ID4" aria-label={brand ? `جستجو توی ${brand.name}` : 'جستجوی ماشین یا برند'}
              type="text" enterKeyHint="search" autocomplete="off" autocapitalize="off" spellcheck={false}
              onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)} />
          </label>
          {!hits.length && <p class="pick-none" aria-live="polite">{`برای «${bidi(q)}» ماشینی پیدا نشد. اسم دیگه‌اش رو امتحان کن، یا برگرد و قیمت رو دستی بنویس.`}</p>}
          {hits.map((hit) => (hit.model ? (
            <CarRow key={`${hit.brand.id}/${hit.model.id}`} title={carText(hit.model.name)} end={null}
              // Whose it is, where the name does not say: «پراید ۱۳۱» is a سایپا.
              sub={brand || hit.model.name.includes(hit.brand.name) ? null : carText(hit.brand.name)}
              onClick={() => setChosen({ brand: hit.brand, model: hit.model! })} />
          ) : (
            <CarRow key={hit.brand.id} title={carText(hit.brand.name)} sub={carCountFa(hit.brand.models.length)} end={null}
              onClick={() => { setBrand(hit.brand); setQuery(''); }} />
          )))}
        </>
      )}
    </div>
  );
}

/** `path` is the model the answer is for: until the next one lands, the last one's must not be read as it. */
type Years = { path: string } & ({ state: 'loading' } | { state: 'failed' } | { state: 'ready'; value: CarYears });

function CarYearRows({ brand, model, onPick }: { brand: CarBrand; model: CarOption; onPick: (car: CarLink, toman: number) => void }) {
  const [attempt, setAttempt] = useState(0);
  const path = `${brand.id}/${model.id}/${attempt}`;
  const [answer, setAnswer] = useState<Years>({ path, state: 'loading' });
  const load: Years = answer.path === path ? answer : { path, state: 'loading' };
  useEffect(() => {
    let live = true;
    fetchCarYears(brand.id, model.id).then(
      // A model with no priced year has nothing to pick, which is the failure she can act on.
      (value) => { if (live) setAnswer(value.years.length ? { path, state: 'ready', value } : { path, state: 'failed' }); },
      () => { if (live) setAnswer({ path, state: 'failed' }); },
    );
    return () => { live = false; };
  }, [path]);

  if (load.state === 'loading') return <p class="note" style={{ padding: 'var(--l) var(--xs)' }}>در حال گرفتن قیمت‌ها…</p>;
  if (load.state === 'failed') {
    return (
      // A source that is one site can be down for days; the way past it is said with the failure.
      <>
        <p class="err" aria-live="polite">قیمت این ماشین الان نمیاد. بعداً دوباره امتحان کن، یا برگرد و قیمت رو دستی بنویس.</p>
        <div><PillButton label="دوباره امتحان کن" onClick={() => setAttempt(attempt + 1)} /></div>
      </>
    );
  }
  return (
    <>
      {load.value.years.map((y) => (
        <CarRow key={y.year} title={faDigits(String(y.year))} sub={y.trim ? carText(y.trim) : null}
          end={`${faCompact(y.toman, 2, true)} ${moneyUnit()}`}
          onClick={() => onPick({ brand: brand.id, model: model.id, year: y.year, name: model.name, trim: y.trim, pricedAt: load.value.updatedAt }, y.toman)} />
      ))}
    </>
  );
}

function CarRow({ title, sub, end, onClick }: { title: string; sub: string | null; end: string | null; onClick: () => void }) {
  return (
    <button type="button" class="pick-row" onClick={onClick}>
      <span class="grow">
        <span>{title}</span>
        {sub && <span>{sub}</span>}
      </span>
      {end && <span class="figure car-price">{end}</span>}
    </button>
  );
}
