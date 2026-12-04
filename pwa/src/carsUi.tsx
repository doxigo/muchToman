/**
 * CarsUi.kt, one to one: which car a «خودرو» is, inside the holding's sheet and the wanted thing's —
 * cars.ts for what is stored.
 */
import { useEffect, useState } from 'preact/hooks';
import { searchKey } from './catalog';
import { carFresh, carNameFa, carStatusFa, carText, carTrimFa, fetchCarBrands, fetchCarModels, fetchCarYears } from './cars';
import type { CarOption, CarYears } from './cars';
import { bidi, faCompact, faDigits, moneyUnit } from './format';
import { FitLine } from './homeSheets';
import type { CarLink } from './model';
import { PillButton, SheetLabel } from './ui';

/**
 * «کدوم ماشین؟»: the pill that opens CarPicker while none is picked; once one is, its market price in
 * a card that stands where the field she would type into stands, and the two ways out of it.
 */
export function CarSection({ car, toman, onPick, onTypeOwn }: {
  car: CarLink | null; toman: number | null; onPick: () => void; onTypeOwn: () => void;
}) {
  if (!car || toman == null) {
    return (
      <>
        <SheetLabel>کدوم ماشین؟</SheetLabel>
        <div><PillButton label="انتخاب از قیمت بازار" onClick={onPick} /></div>
      </>
    );
  }
  const now = Date.now();
  return (
    <>
      <SheetLabel>کدوم ماشین؟</SheetLabel>
      {/* The wallet's card, for the same reason: the figure is read, not typed. */}
      <div class="edit-card" style={{ marginTop: 0 }}>
        <p style={{ fontSize: 'calc(13px * var(--text))', fontWeight: 700 }}>{carNameFa(car)}</p>
        <FitLine text={`${faCompact(toman, 2, true)} ${moneyUnit()}`} max={30} min={18} weight={800} />
        {/* Words first: an old price says it is old and which one is shown; red only confirms. */}
        <p class={`status${carFresh(car, now) ? '' : ' error'}`}>{carStatusFa(car, now)}</p>
      </div>
      {car.trim && <p class="note" style={{ paddingTop: 'var(--s)' }}>{carTrimFa(car.trim)}</p>}
      <div class="btn-row">
        <PillButton label="عوضش کن" onClick={onPick} />
        <PillButton label="قیمت رو خودم می‌نویسم" onClick={onTypeOwn} />
      </div>
    </>
  );
}

/** `step` is the level the answer is for: until the next one lands, the last one's list must not be read as it. */
type Load = { step: string } & ({ state: 'loading' } | { state: 'failed' } | { state: 'ready'; value: CarOption[] | CarYears });

/**
 * Brand, then model, then year, each a list `/cars` sends when it is reached — three small fetches,
 * and only when she opens it. Inline in the sheet: the sheet she is in is the thing being filled.
 * «برگرد» goes up a level, and out from the top one.
 */
export function CarPicker({ onPick, onClose }: { onPick: (car: CarLink, toman: number) => void; onClose: () => void }) {
  const [brand, setBrand] = useState<CarOption | null>(null);
  const [model, setModel] = useState<CarOption | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const step = `${brand?.id ?? ''}/${model?.id ?? ''}/${attempt}`;
  const [answer, setLoad] = useState<Load>({ step, state: 'loading' });
  const load: Load = answer.step === step ? answer : { step, state: 'loading' };
  useEffect(() => {
    let live = true;
    setQuery('');
    const asked: Promise<CarOption[] | CarYears> = !brand ? fetchCarBrands() : !model ? fetchCarModels(brand.id) : fetchCarYears(brand.id, model.id);
    asked.then((value) => { if (live) setLoad({ step, state: 'ready', value }); }, () => { if (live) setLoad({ step, state: 'failed' }); });
    return () => { live = false; };
  }, [step]);

  const back = () => (model ? setModel(null) : brand ? setBrand(null) : onClose());
  const needle = searchKey(query);
  const q = query.trim();

  return (
    <>
      <SheetLabel>{!brand ? 'کدوم برند؟' : !model ? 'کدوم ماشین؟' : 'مدل چه سالیه؟'}</SheetLabel>
      {/* Where she is so far, so the year list says whose years they are. */}
      {brand && <p class="note">{[brand, model].flatMap((o) => (o ? [carText(o.name)] : [])).join('، ')}</p>}
      <div class="btn-row" style={{ marginTop: 'var(--s)' }}><PillButton label="برگرد" onClick={back} /></div>
      {load.state === 'loading' ? <p class="note" style={{ padding: 'var(--l) var(--xs)' }}>در حال گرفتن قیمت‌ها…</p>
        : load.state === 'failed' ? (
          // A source that is one site can be down for days; the way past it is said with the failure.
          <>
            <p class="err" aria-live="polite">قیمت ماشین‌ها الان نمیاد. بعداً دوباره امتحان کن، یا قیمت رو خودت بنویس.</p>
            <div><PillButton label="دوباره امتحان کن" onClick={() => setAttempt(attempt + 1)} /></div>
          </>
        ) : brand && model ? (load.value as CarYears).years.map((y) => (
          <CarRow key={y.year} title={faDigits(String(y.year))} sub={y.trim ? carText(y.trim) : null}
            end={`${faCompact(y.toman, 2, true)} ${moneyUnit()}`}
            onClick={() => onPick({ brand: brand.id, model: model.id, year: y.year, name: model.name, trim: y.trim, pricedAt: (load.value as CarYears).updatedAt }, y.toman)} />
        )) : (
          <>
            <label class="field" style={{ marginTop: 'var(--m)' }}>
              <input value={query} placeholder="جستجو..." aria-label="جستجو" type="text" enterKeyHint="search" autocomplete="off"
                onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)} />
            </label>
            {(() => {
              const shown = (load.value as CarOption[]).filter((o) =>
                !needle || searchKey(o.name).includes(needle) || o.id.toLowerCase().includes(q.toLowerCase()));
              if (!shown.length && needle) return <p class="pick-none">{`برای «${bidi(q)}» چیزی پیدا نشد.`}</p>;
              return shown.map((o) => (
                <CarRow key={o.id} title={carText(o.name)} end={null}
                  sub={o.from != null && o.to != null ? `${faDigits(String(o.from))} تا ${faDigits(String(o.to))}` : null}
                  onClick={() => (brand ? setModel(o) : setBrand(o))} />
              ));
            })()}
          </>
        )}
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
