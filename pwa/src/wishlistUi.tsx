/**
 * One «می‌خوام بخرم» item's sheet (WishlistUi.kt WantedSheet): how much, her name for it, what it costs
 * today and its chart. «خریدمش» turns the sheet to purchase price's two fields, filled with today's
 * price and today, and the commit moves it into her holdings (wishlist.ts moveWanted).
 */
import { useState } from 'preact/hooks';
import { PurchasePreview } from './analysisUi';
import type { AssetType } from './catalog';
import { CAR_ID } from './cars';
import { CarPicker, CarSection } from './carsUi';
import { resolveType, valuedInToman } from './catalog';
import { currentEffective, rateSeries } from './data';
import { bidi, faCompact, faWords, fieldNumber, moneyUnit, parseAmount, shownOf, showRial, today, tomanOfShown } from './format';
import { AssetIcon, FitLine, rateIn } from './homeSheets';
import { DAY_MS } from './jalali';
import type { CarLink, Wanted } from './model';
import { closeSheet, registerSheet, showNotice } from './nav';
import { PaidSection, usePaidDraft } from './paidUi';
import { RateTrend } from './rateTrend';
import { MAX_PLAUSIBLE_RIAL } from './sms';
import { pref, useData } from './state';
import { AmountField, PillButton, Sheet, SheetLabel, TextField, useChangedSinceOpen } from './ui';
import { SheetActs } from './editsUi';
import { buyWanted, removeWanted, setWanted, wantedMovedFa, wantedMovesFa, wantedName } from './wishlist';

const blur = () => (document.activeElement as HTMLElement | null)?.blur();

function WantedSheet({ typeId, id }: { typeId: string; id: string }) {
  useData();
  const item = pref('wanted').find((w) => w.id === id);
  const type = resolveType(typeId, pref('rates')?.coins ?? []);
  const rate = rateIn(currentEffective(), typeId);
  // A car or a house is wanted at a price she gives, in her unit, as a holding of one is.
  const inMoney = valuedInToman(type);
  const [text, setText] = useState(() => (item ? fieldNumber(inMoney ? shownOf(item.amount) : item.amount) : ''));
  const [labelText, setLabelText] = useState(() => item?.label ?? '');
  const [submitted, setSubmitted] = useState(false);
  const [buying, setBuying] = useState(false);
  const [preview, setPreview] = useState(false);
  // A car she picked from the market's list: its price is then the amount — see cars.ts.
  const [car, setCar] = useState<CarLink | null>(() => item?.car ?? null);
  const [carToman, setCarToman] = useState<number | null>(() => (item?.car ? item.amount : null));
  const [pickingCar, setPickingCar] = useState(false);
  const dirty = useChangedSinceOpen(text, labelText, buying, car, carToman);
  const typed = parseAmount(text);
  const amount = car ? carToman : typed == null ? null : inMoney ? tomanOfShown(typed) : typed;
  const draft: Wanted | null = amount == null ? null
    : { typeId, amount, label: labelText.trim().slice(0, 32), id, ...(car ? { car } : {}) };
  const name = draft ? wantedName(draft, type.fa) : item ? wantedName(item, type.fa) : type.fa;
  const prompt = inMoney ? `قیمتش چند ${showRial() ? 'ریال' : 'تومن'}ه؟` : `چند ${bidi(type.unitFa)} می‌خوای؟`;

  // Never greyed out: a tap on an unfinished form says why, under the field.
  const ready = (then: (w: Wanted) => void) => {
    blur();
    setSubmitted(true);
    if (draft) then(draft);
  };
  const save = () => ready((w) => { setWanted(w); closeSheet(); });
  const remove = () => {
    if (item) {
      removeWanted(id);
      showNotice('از فهرست پاک شد', { label: 'برگردون', run: () => setWanted(item) });
    }
    closeSheet();
  };

  return (
    <Sheet dirty={dirty} label={name}>
      <div class="home-sheet">
        <div class="edit-head">
          <AssetIcon type={type} size={42} />
          <div class="grow">
            <span>{name}</span>
            {name !== type.fa && <span>{type.fa}</span>}
          </div>
        </div>

        {buying && draft ? <BuyStep item={draft} type={type} rate={rate} name={name} onBack={() => setBuying(false)} />
          : pickingCar ? (
            <CarPicker onPick={(picked, toman) => { setCar(picked); setCarToman(toman); setPickingCar(false); }}
              onClose={() => setPickingCar(false)} />
          ) : (
          <>
            {typeId === CAR_ID && (
              <CarSection car={car} toman={carToman} onPick={() => { blur(); setPickingCar(true); }}
                onTypeOwn={() => { if (carToman != null) setText(fieldNumber(shownOf(carToman))); setCar(null); setCarToman(null); }} />
            )}
            {!car && (
              <>
                <SheetLabel>{prompt}</SheetLabel>
                <div class="bare-label big-amount">
                  <AmountField label={prompt} raw={text} decimals={9} words={false} autoFocus={item == null}
                    onRaw={(v) => { setText(v); setSubmitted(false); }} onEnter={save}
                    error={typed != null || (!text.trim() && !submitted) ? null
                      : !text.trim() ? 'مقدارش رو بنویس.' : 'این عدد قابل خوندن نیست. فقط عدد وارد کن.'} />
                </div>
                {/* The figure she just typed, in words — the guard against an extra zero. */}
                {typed != null && Number.isInteger(typed) && typed >= 1000 && (
                  <p class="edit-words">{`${faWords(typed)} ${bidi(inMoney ? moneyUnit() : type.unitFa)}`}</p>
                )}
              </>
            )}

            {!inMoney && (
              <>
                {rate == null ? <p class="wish-no-rate">نرخش پیدا نشد</p> : amount != null && (
                  <div class="edit-card"><FitLine text={`یعنی ${faCompact(amount * rate, 2, true)} ${moneyUnit()}`} max={18} min={14} weight={700} /></div>
                )}
                {item && (
                  <RateTrend assetFa={name}
                    series={rateSeries(typeId, pref('assetRates'), pref('rateHistory'), rateIn(pref('rates')?.toman ?? {}, typeId), Math.trunc(Date.now() / DAY_MS))} />
                )}
              </>
            )}

            <SheetLabel>اسم دلخواه</SheetLabel>
            <div class="bare-label">
              <TextField label="اسم دلخواه" value={labelText} maxLength={32} placeholder="اختیاری"
                onInput={(v) => setLabelText(v.slice(0, 32))} onEnter={save} />
            </div>

            {draft && draft.amount > 0 && (
              <div class="analysis-page rp-m">
                <PillButton label={preview ? 'بستن پیش‌بینی' : 'اگه امروز بخرمش چی؟'}
                  onClick={() => { blur(); setPreview(!preview); }} />
                {preview && <PurchasePreview draft={draft} />}
              </div>
            )}

            <div class="sheet-actions">
              <PillButton voice="primary" block label="ذخیره" onClick={save} />
            </div>
            {item && (
              <SheetActs acts={[{ title: 'خریدمش', glyph: 'CHECK', onClick: () => ready(() => setBuying(true)) }]}
                deleteLabel="حذف از فهرست" onDelete={remove} />
            )}
          </>
        )}
        <div style={{ height: 'var(--l)' }} />
      </div>
    </Sheet>
  );
}

/** Its own component so the purchase fields are seeded the moment she taps «خریدمش», not when the sheet opened. */
function BuyStep({ item, type, rate, name, onBack }: { item: Wanted; type: AssetType; rate: number | null; name: string; onBack: () => void }) {
  const day = today();
  // Seeded with what it costs today, and today: true for most, and one edit away otherwise.
  const seed = rate != null ? item.amount * rate * 10 : null;
  const paidRial = seed != null && Number.isFinite(seed) && seed >= 1 && seed <= MAX_PLAUSIBLE_RIAL ? Math.trunc(seed) : null;
  const paid = usePaidDraft({ typeId: type.id, amount: item.amount, excluded: false, wallet: null, label: '', id: '', paidRial, boughtOn: day });
  const buy = () => {
    blur();
    // Otherwise the purchase fields say why, under themselves.
    if (!paid.ok(day)) return;
    buyWanted(item, paid.paidRial, paid.boughtOn);
    closeSheet();
    showNotice(wantedMovedFa(name));
  };
  return (
    <>
      <p class="wish-moves">{wantedMovesFa(name)}</p>
      <PaidSection draft={paid} type={type} holding={undefined} amount={item.amount} rate={rate}
        rateHistory={pref('rateHistory')} usdNow={rateIn(currentEffective(), 'usd')} today={day} />
      <div class="sheet-actions">
        <PillButton voice="primary" block label="بذارش توی دارایی‌هام" onClick={buy} />
        <PillButton block label="برگرد" onClick={onBack} />
      </div>
    </>
  );
}

registerSheet('wanted', WantedSheet);
