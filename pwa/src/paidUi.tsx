/**
 * «چند خریدی؟» on the holding's sheet (PaidUi.kt): the two fields, and what they say about the holding
 * since. Its own file so the sheet only hosts it — the sheet's one ذخیره writes it, through the draft.
 */
import { useState } from 'preact/hooks';
import type { AssetType } from './catalog';
import { valuedInToman } from './catalog';
import { chequeDateDigits, parseChequeDate } from './cheques';
import { faWeekdayDate, moneyUnit, tomanOf } from './format';
import { rialToField, tomanFieldToRial } from './installments';
import { DigitsField } from './manualTxn';
import type { Holding } from './model';
import {
  PAID_NO_RATE_FA, PAID_NO_USD_FA, boughtOnProblemFa, paidCoversFa, paidForOnSave, paidGain, paidGainFa, paidHintFa,
  paidProblemFa, paidSinceFa, paidUsdFa,
} from './paid';
import { AmountField, PillButton, Said, SheetLabel } from './ui';

export interface PaidDraft {
  text: string; setText: (v: string) => void;
  digits: string; setDigits: (v: string) => void;
  /** Behind a pill until she asks, as «اسم دلخواه» is — or open from the start once there is a figure. */
  open: boolean; setOpen: (v: boolean) => void;
  /** «برای همه‌ش همین‌قدر دادم»: the figure she left alone covers the amount on screen after all. */
  coverAll: boolean; setCoverAll: (v: boolean) => void;
  paidRial: number | null;
  boughtOn: number | null;
  /** Retyped, or confirmed to cover it all: a field still holding the stored figure was not. */
  edited: boolean;
  ok: (today: number) => boolean;
}

export function usePaidDraft(holding: Holding | undefined): PaidDraft {
  const seed = holding?.paidRial != null ? rialToField(holding.paidRial) : '';
  const [text, setText] = useState(seed);
  const [digits, setDigits] = useState(() => (holding?.boughtOn != null ? chequeDateDigits(holding.boughtOn) : ''));
  const [open, setOpen] = useState(() => holding?.paidRial != null || holding?.boughtOn != null);
  const [coverAll, setCoverAll] = useState(false);
  return {
    text, setText, digits, setDigits, open, setOpen, coverAll, setCoverAll,
    paidRial: tomanFieldToRial(text),
    boughtOn: parseChequeDate(digits),
    edited: text !== seed || coverAll,
    ok: (today) => paidProblemFa(text) == null && boughtOnProblemFa(digits, today) == null,
  };
}

/** Gain is `tertiary` and only gain (DESIGN.md); a loss is `error`; nothing either way is ink. */
const tone = (delta: number): string => (Math.abs(delta) < 1 ? '' : delta > 0 ? 'gain' : 'loss');

/**
 * `amount` is what is on screen in the holding's own unit (Toman for one valued in Toman), null while
 * a wallet is still unread; `rate` the price the sheet is showing.
 */
export function PaidSection({ draft, type, holding, amount, rate, rateHistory, usdNow, today }: {
  draft: PaidDraft; type: AssetType; holding: Holding | undefined; amount: number | null; rate: number | null;
  rateHistory: Record<string, number>; usdNow: number | null; today: number;
}) {
  if (!draft.open) {
    // The section closed, not a pill hanging off the rate line above it: it stands where «چند خریدی؟»
    // will open, with a section's air over it (the sheet label's).
    return <div style={{ marginTop: 'var(--xxl)' }}><PillButton label="قیمت خریدش رو بنویس" onClick={() => draft.setOpen(true)} /></div>;
  }
  const inMoney = valuedInToman(type);
  // The amount moved under a figure she did not retype: say what it now counts as, and offer the
  // other answer. Typing a new figure is the third.
  const stated = holding?.paidRial != null && !draft.edited && !inMoney ? holding.paidRial : null;
  const covered = holding ? holding.paidFor ?? holding.amount : null;
  const moved = stated != null && covered != null && covered > 0 && amount != null && amount !== covered;
  const day = draft.boughtOn != null && draft.boughtOn <= today ? draft.boughtOn : null;
  const dayProblem = boughtOnProblemFa(draft.digits, today);
  const paid = draft.paidRial;
  const live: Holding | null = paid != null && amount != null && amount > 0
    ? { typeId: type.id, amount, excluded: false, wallet: null, label: '', id: '', paidRial: paid, boughtOn: day,
      paidFor: paidForOnSave(paid, draft.edited, amount, holding, inMoney) }
    : null;
  const gain = live && rate != null ? paidGain(live, rate, rateHistory, usdNow) : null;
  return (
    <>
      <SheetLabel>چند خریدی؟</SheetLabel>
      <AmountField label={`چند خریدی؟ به ${moneyUnit()}`} raw={draft.text} onRaw={draft.setText} decimals={1}
        error={paidProblemFa(draft.text)} />
      {moved && (
        <>
          <p class="note" style={{ paddingTop: 'var(--s)' }}>
            {paidCoversFa(covered!, amount!, type.dec, type.unitFa, tomanOf(stated!) * amount! / covered!)}
          </p>
          <div style={{ marginTop: 'var(--s)' }}><PillButton label="برای همه‌ش همین‌قدر دادم" onClick={() => draft.setCoverAll(true)} /></div>
        </>
      )}
      <SheetLabel>کِی خریدی؟</SheetLabel>
      <DigitsField digits={draft.digits} onDigits={draft.setDigits} length={8} sep="/" at={[4, 6]} label="مثلاً ۱۴۰۳/۰۵/۲۰"
        ariaLabel="کِی خریدی؟" hint={dayProblem} />
      {/* The date written out, so a slipped digit is caught before it is saved. */}
      {day != null && dayProblem == null && <p class="note">{faWeekdayDate(day)}</p>}
      <p class="note" style={{ marginTop: 'var(--xs)' }}>{paidHintFa()}</p>
      {/* Live, like «یعنی …» above: what is on screen, before it is saved. */}
      {live && (
        <div style={{ padding: 'var(--l) var(--xs) 0' }}>
          <p class="muted small">{paidSinceFa(day)}</p>
          {rate == null ? <p>{PAID_NO_RATE_FA}</p> : gain && (
            <>
              <p class={`figure ${tone(gain.toman)}`} style={{ fontSize: 'calc(17px * var(--text))', fontWeight: 700 }}>
                <Said text={paidGainFa(gain.toman, gain.percent)} />
              </p>
              {gain.usd != null && gain.usdPercent != null ? (
                <p class={`figure ${tone(gain.usd)}`} style={{ fontSize: 'calc(14px * var(--text))', fontWeight: 600 }}>
                  <Said text={paidUsdFa(gain.usd, gain.usdPercent)} />
                </p>
              ) : day != null && <p class="muted" style={{ fontSize: 'calc(12px * var(--text))' }}>{PAID_NO_USD_FA}</p>}
            </>
          )}
        </div>
      )}
    </>
  );
}
