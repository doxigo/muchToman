/**
 * The shared kit — Ui.kt's ScreenTitle, SheetTitle, SheetLabel, Panel, PillButton, ArmedButton,
 * ChipChoice, SegmentedChoice, AmountField, HomeUi.kt's HeroPanel and ActionCircle, the band, the
 * switch row and the text fields — so every screen speaks in the same shapes the app does. A
 * surface's act rows and its delete (Acts, BinPair) are editsUi.tsx's. Styles live in app.css under the same names; a screen that needs a one-off
 * reaches for the tokens there, not a new colour.
 */
import type { ComponentChildren, HTMLAttributes } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ARMED_MS, armedConfirms } from './armed';
import { closePage, closeSheet, guardSheetBack } from './nav';
import { pref, textSize } from './state';
import { faWordsToman, groupDigits, parseAmount, spokenFa, tomanOfShown } from './format';
import { PlusMark } from './icons';

export function ScreenTitle({ children }: { children: ComponentChildren }) {
  return <h1 class="screen-title">{children}</h1>;
}
export function SheetTitle({ children }: { children: ComponentChildren }) {
  return <h2 class="sheet-title">{children}</h2>;
}
export function SheetLabel({ children, act }: { children: ComponentChildren; act?: ComponentChildren }) {
  // `act` works on what the label heads («اضافه یا کم کردن» on the amount's question), so it ends the
  // label's line as «تغییر نرخ» ends the rate's (SheetLabel in Ui.kt).
  if (act) return <div class="sheet-label-line"><h3 class="sheet-label">{children}</h3>{act}</div>;
  return <h3 class="sheet-label">{children}</h3>;
}

/**
 * The door to writing something down, beside a root page's title (Ui.kt TitleAddButton) — دفتر's
 * «تراکنش» and دارایی's «دارایی». It says the word: a bare «+» is a guess she spends a tap to check.
 * The chips' neutral well, the mark alone carrying the interactive colour. `label` is its name.
 */
export function TitleAddButton({ word, label, onClick }: { word: string; label: string; onClick: () => void }) {
  return (
    <button type="button" class="pill ledger-pill add" aria-label={label} onClick={onClick}>
      <PlusMark color="var(--primary)" />
      <span class="word">{word}</span>
    </button>
  );
}

/** A root page's frame: the title row (with an optional «برگشت» or trailing control) and the body. */
export function Screen({ title, back, trailing, tabs = true, children }: {
  title?: ComponentChildren; back?: boolean | (() => void); trailing?: ComponentChildren; tabs?: boolean; children: ComponentChildren;
}) {
  return (
    <div class={`screen${tabs ? '' : ' no-tabs'}`}>
      {title != null && (
        <div class="screen-head">
          <ScreenTitle>{title}</ScreenTitle>
          {trailing}
          {back && <PillButton label="برگشت" onClick={typeof back === 'function' ? back : closePage} />}
        </div>
      )}
      {children}
    </div>
  );
}

export function Panel({ children, class: cls = '' }: { children: ComponentChildren; class?: string }) {
  return <div class={`panel ${cls}`}>{children}</div>;
}
export function HeroPanel({ children, class: cls = '' }: { children: ComponentChildren; class?: string }) {
  return <div class={`hero ${cls}`}>{children}</div>;
}

/**
 * A signed figure with its word a step down (Theme.kt `signedFigure`): faSignedParts' halves, or an
 * asset's digits and unit. Set the same size as the digits, the word turns the sign into a dash
 * joining two words («میلیون −۱»), so `.figure .magnitude` steps it down at every size.
 */
export function SignedFigure({ parts: [digits, word] }: { parts: [string, string | null] }) {
  return <>{digits}{word && <>{' '}<span class="magnitude">{word}</span></>}</>;
}

/** Match Theme.kt: allow full amounts to shrink below the compact minimum before clipping digits. */
export const amountMin = (compact: number): number =>
  pref('fullAmounts') ? Math.min(compact, 10 / (textSize() / 100)) : compact;

/** Pixel rounding can leave the first estimate a few pixels too wide. Check the rendered line again. */
export function fitSingleLine(el: HTMLElement, min: number, max: number, step = 1) {
  let size = max;
  el.style.fontSize = `calc(${size}px * var(--text))`;
  const width = el.clientWidth;
  if (!width) return;
  while (size > min && el.scrollWidth > width) {
    const estimate = Math.floor((size * width) / el.scrollWidth / step) * step;
    size = Math.max(min, Math.min(size - step, estimate));
    el.style.fontSize = `calc(${size}px * var(--text))`;
  }
}

/** How loudly a pill speaks — Ui.kt's ButtonVoice. `armed` is only ever set by ArmedButton. */
export type Voice = 'primary' | 'tonal' | 'hero' | 'danger' | 'armed';
const VOICE_CLASS: Record<Voice, string> = { primary: ' primary', tonal: '', hero: ' hero-voice', danger: ' danger', armed: ' armed' };
export function PillButton({ label, onClick, voice = 'tonal', block, disabled, children, type = 'button' }: {
  label?: ComponentChildren; onClick?: () => void; voice?: Voice; block?: boolean; disabled?: boolean; children?: ComponentChildren;
  type?: 'button' | 'submit';
}) {
  return <button type={type} class={`pill${VOICE_CLASS[voice]}${block ? ' block' : ''}`} onClick={onClick} disabled={disabled}>{children}{label}</button>;
}

/**
 * The two-tap for everything that cannot be taken back: the first tap turns the label into the
 * consequence and the pill red, so the armed state is seen and not only read — and announced, or the
 * safeguard is invisible to a screen reader.
 */
export function ArmedButton({ label, armedLabel, onConfirmed, voice = 'danger', block, disabled }: {
  label: string; armedLabel: string; onConfirmed: () => void; voice?: Voice; block?: boolean; disabled?: boolean;
}) {
  const two = useArmed();
  return (
    <button type="button" ref={two.ref} class={`pill${VOICE_CLASS[two.armed ? 'armed' : voice]}${block ? ' block' : ''}`} disabled={disabled}
      onBlur={two.disarm} onClick={() => two.tap(onConfirmed)}>
      <span aria-live="polite">{two.armed ? armedLabel : label}</span>
    </button>
  );
}

/**
 * The two-tap's state, for the pill above and the bin (editsUi.tsx BinButton): `tap` arms, then
 * confirms (armed.ts). The way out is doing anything else: a tap anywhere but the armed button, focus
 * moving off it, or ARMED_MS going by. `id` is what the delete is of, so a control reused for another
 * thing never arrives armed.
 */
export function useArmed(id: unknown = null) {
  const [at, setAt] = useState<number | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  const disarm = () => setAt(null);
  useEffect(disarm, [id]);
  useEffect(() => {
    if (at == null) return;
    const timer = setTimeout(disarm, ARMED_MS);
    const down = (e: Event) => { if (!ref.current?.contains(e.target as Node)) disarm(); };
    document.addEventListener('pointerdown', down, true);
    return () => { clearTimeout(timer); document.removeEventListener('pointerdown', down, true); };
  }, [at]);
  const tap = (onConfirmed: () => void) => {
    const now = Date.now();
    if (armedConfirms(at, now)) { disarm(); onConfirmed(); } else setAt(now);
  };
  return { armed: at != null, tap, disarm, ref };
}

/** One track, one filled pill: the app's only shape for "pick exactly one of a few". */
export function SegmentedChoice<T>({ options, selected, label, onSelect, enabled = () => true, fontSize }: {
  options: T[]; selected: T; label: (t: T) => string; onSelect: (t: T) => void; enabled?: (t: T) => boolean; fontSize?: number;
}) {
  return (
    <div class="segmented" role="radiogroup">
      {options.map((o) => (
        <button type="button" role="radio" aria-checked={o === selected} disabled={!enabled(o)}
          style={fontSize ? { fontSize: `calc(${fontSize}px * var(--text))` } : undefined} onClick={() => onSelect(o)}>{label(o)}</button>
      ))}
    </div>
  );
}

/** The quieter sibling: loose chips that slice the data below them. */
export function ChipChoice<T>({ options, selected, label, onSelect, enabled = () => true, scroll }: {
  options: T[]; selected: T; label: (t: T) => string; onSelect: (t: T) => void; enabled?: (t: T) => boolean; scroll?: boolean;
}) {
  return (
    <div class={`chips${scroll ? ' scroll' : ''}`} role="radiogroup">
      {options.map((o) => (
        <button type="button" class="chip" role="radio" aria-checked={o === selected} disabled={!enabled(o)} onClick={() => onSelect(o)}>{label(o)}</button>
      ))}
    </div>
  );
}

/**
 * The smallest of the three (Ui.kt PillToggle): the chosen word on a small pill, the rest bare.
 * It re-reads one figure — whose total, which unit — so it sits on that figure's own line. On
 * paper the pill is `primary`; the hero overrides the colours with its field's (home.css).
 */
export function PillToggle<T>({ options, selected, label, onSelect }: {
  options: T[]; selected: T; label: (t: T) => string; onSelect: (t: T) => void;
}) {
  return (
    <div class="pill-toggle" role="radiogroup">
      {options.map((o) => (
        <button type="button" role="radio" aria-checked={o === selected} onClick={() => onSelect(o)}>{label(o)}</button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return <button type="button" class="switch" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />;
}
/** A label around the switch, as LearnSimilarToggle is, so the whole row is the target and not only the 52×32 switch. */
export function SwitchRow({ title, sub, checked, onChange, disabled }: {
  title: string; sub?: ComponentChildren; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean;
}) {
  return (
    <label class="switch-row">
      <div class="grow"><div>{title}</div>{sub && <div>{sub}</div>}</div>
      <Switch checked={checked} onChange={onChange} label={title} disabled={disabled} />
    </label>
  );
}

/**
 * A live region that is always mounted, so whatever appears inside it is announced: one inserted with
 * its words already in is read unreliably, VoiceOver above all. Empty, it takes no room.
 */
export function Live({ children }: { children?: ComponentChildren }) {
  return <div aria-live="polite">{children}</div>;
}

/**
 * Text as shown, with its «<۱٪» figures (faShare, faChange) said in words to a screen reader —
 * Report.kt's `semantics { contentDescription = spokenFa(text) }`. Plain text where there is none.
 */
export function Said({ text }: { text: string }) {
  if (!/\u2066[<>]/.test(text)) return <>{text}</>;
  return <><span aria-hidden="true">{text}</span><span class="sr-only">{spokenFa(text)}</span></>;
}

/**
 * A list of answers' last row, the way to one that is not there yet (Ui.kt ListAddRow): the pen's «+»
 * in the radio's own slot and the words in `primary`, so it reads as one more answer and not as a
 * button under the list. Never a typed «+» on a pill.
 */
export function ListAdd({ label, onClick, underDiscs = false }: { label: string; onClick: () => void; underDiscs?: boolean }) {
  return (
    <button type="button" class={`link-row list-add${underDiscs ? ' under-discs' : ''}`} onClick={onClick}>
      <span class="slot" aria-hidden="true"><PlusMark size={18} /></span>
      <span class="grow">{label}</span>
    </button>
  );
}

export function ActionCircle({ label, onClick, icon }: { label: string; onClick: () => void; icon: ComponentChildren }) {
  return (
    <button type="button" class="action-circle" onClick={onClick} aria-label={label}>
      <span class="disc">{icon}</span>
      <span>{label}</span>
    </button>
  );
}

export function Disc({ size = 44, bg, color, children, class: cls = '' }: {
  size?: number; bg?: string; color?: string; children?: ComponentChildren; class?: string;
}) {
  return <span class={`disc ${cls}`} style={{ width: `${size}px`, height: `${size}px`, background: bg, color }}>{children}</span>;
}

export function EmptyState({ icon, title, body, children }: { icon: ComponentChildren; title: string; body?: ComponentChildren; children?: ComponentChildren }) {
  return (
    <div class="empty">
      <span class="disc">{icon}</span>
      <p style={{ fontWeight: 800, fontSize: 'calc(17px * var(--text))' }}>{title}</p>
      {body && <p class="muted">{body}</p>}
      {children}
    </div>
  );
}

/** What opened each sheet, so a sheet that replaces another hands focus back to what opened the first. */
const openers = new WeakMap<Element, HTMLElement | null>();
/**
 * Where focus should go back to when what is opening now closes: what has it, unless that is inside
 * a sheet on its way out — a sheet replaced, or one that leads to a page — then what opened that sheet.
 */
export function focusOrigin(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  const sheet = active?.closest('.sheet');
  return sheet ? openers.get(sheet) ?? null : active;
}
/** Focus back to that, if it is still there — but never into a text field, where it would raise the keyboard unasked. */
export function refocus(origin: HTMLElement | null): void {
  if (origin?.isConnected && !origin.matches('input, textarea')) origin.focus({ preventScroll: true });
}

/**
 * How a sheet is asked to go: by a gesture — the scrim, Escape, the handle, the browser's back — or
 * by one of its own answers (save, delete, «انصراف»), which call `onClose` themselves.
 */
export type SheetExit = 'scrim' | 'escape' | 'handle' | 'back' | 'answer';
/** Over unsaved input a gesture asks first; an answer never does (SheetGuard, Ui.kt). */
export const sheetAsks = (exit: SheetExit, dirty: boolean): boolean => dirty && exit !== 'answer';

// The app's SheetGuard asks in the same words (Ui.kt).
const UNSAVED_TITLE = 'بدون ذخیره ببندیم؟';

/**
 * Whether any of `now` — a sheet's fields — differs from what it held when the sheet opened: a
 * Sheet's `dirty` (changedSinceOpen, Ui.kt). Call it before any early return, like any hook.
 */
export function useChangedSinceOpen(...now: unknown[]): boolean {
  const said = JSON.stringify(now);
  const [opened] = useState(said);
  return said !== opened;
}

/**
 * A bottom sheet's body: the handle, then whatever the sheet says. Registered sheets wrap in it.
 * The handle is a button: on an iPhone there is no Escape, and the scrim is outside the dialog, so a
 * read-only sheet otherwise has no way out a screen reader can reach. Focus moves in on opening —
 * unless a field already took it — and goes back to what opened it on closing.
 *
 * A sheet she fills in says whether it is `dirty` — anything differs from what it opened with — and
 * then every gesture asks first, the handle too: a tap on it is as easy to make by accident as one
 * on the scrim, and the question still holds «بستن بدون ذخیره», so a screen reader is never left
 * without a way out. However the question is put away, the answer is «بمونه».
 */
export function Sheet({ children, onClose = closeSheet, label, dirty = false }: {
  children: ComponentChildren; onClose?: () => void; label?: string; dirty?: boolean;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const [opener] = useState(focusOrigin);
  const [asking, setAsking] = useState(false);
  const leave = (exit: SheetExit) => { if (sheetAsks(exit, dirty)) setAsking(true); else onClose(); };
  const stay = () => setAsking(false);
  // Escape and back read this render's answers when they happen, not the last effect's: an answer
  // and a back press can land in the same frame, before the effects have caught up.
  const now = useRef({ escape: () => {}, back: (): boolean => false });
  now.current = {
    escape: () => (asking ? stay() : leave('escape')),
    back: () => {
      if (asking) stay();
      else if (sheetAsks('back', dirty)) setAsking(true);
      else return false;
      return true;
    },
  };
  // Return focus before the next sheet can accept input. A later cleanup can steal its first keystrokes.
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    openers.set(el, opener);
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') now.current.escape(); };
    addEventListener('keydown', key);
    guardSheetBack(() => now.current.back());
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { removeEventListener('keydown', key); guardSheetBack(null); document.body.style.overflow = prev; refocus(opener); };
  }, []);
  // Into the question on «بمونه» first; back into the sheet once it is answered (it was inert meanwhile).
  const asked = useRef(false);
  useEffect(() => {
    if (asking) question.current?.querySelector<HTMLElement>('.pill')?.focus({ preventScroll: true });
    else if (asked.current) dialog.current?.focus({ preventScroll: true });
    asked.current ||= asking;
  }, [asking]);
  return (
    <>
      <div class="scrim" onClick={() => leave('scrim')} />
      <div ref={dialog} class="sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} inert={asking}>
        <button type="button" class="handle" aria-label="بستن" onClick={() => leave('handle')} />
        {children}
      </div>
      {asking && (
        <>
          <div class="scrim" onClick={stay} />
          <div ref={question} class="sheet" role="dialog" aria-modal="true" aria-label={UNSAVED_TITLE}>
            {/* Only drawn: «بمونه» below is the one a screen reader needs, said once. */}
            <div class="handle" aria-hidden="true" onClick={stay} />
            <SheetTitle>{UNSAVED_TITLE}</SheetTitle>
            <p class="muted sheet-line">هرچی اینجا نوشتی یا عوض کردی پاک می‌شه.</p>
            <div class="sheet-actions">
              <PillButton block voice="primary" label="بمونه" onClick={stay} />
              <PillButton block voice="danger" label="بستن بدون ذخیره" onClick={onClose} />
            </div>
          </div>
        </>
      )}
    </>
  );
}

/**
 * Words offered to a field, on one line that scrolls (DESIGN.md «Suggestions are not pills»). Pressing
 * one keeps the field focused (no blur keeping half a word first); the pick decides.
 */
export function SuggestionStrip({ offered, onPick }: { offered: string[]; onPick: (text: string) => void }) {
  if (!offered.length) return null;
  return (
    <div class="suggestions">
      {offered.map((text) => (
        <button type="button" key={text} class="suggestion" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(text)}>
          <span>{text}</span>
        </button>
      ))}
    </div>
  );
}

// ---- fields -------------------------------------------------------------------------------------

type FieldProps = {
  label?: string; value: string; onInput: (v: string) => void; placeholder?: string; maxLength?: number;
  ltr?: boolean; error?: string | null; support?: ComponentChildren; inputMode?: HTMLAttributes['inputMode'];
  multiline?: boolean; autoFocus?: boolean; onEnter?: () => void; id?: string; type?: 'text' | 'password';
  /** What a screen reader hears when it differs from the visible label, or there is none. */
  ariaLabel?: string;
};
export function TextField({ label, value, onInput, placeholder, maxLength, ltr, error, support, inputMode, multiline, autoFocus, onEnter, id, type, ariaLabel }: FieldProps) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, []);
  const common = {
    ref, id, value, placeholder, maxLength, inputMode, 'aria-invalid': !!error, 'aria-label': ariaLabel ?? label,
    onInput: (e: Event) => onInput((e.currentTarget as HTMLInputElement).value),
    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' && !multiline && onEnter) { e.preventDefault(); onEnter(); } },
  };
  return (
    <div>
      <label class={`field${error ? ' error' : ''}${ltr ? ' ltr' : ''}`}>
        {/* Preact 11 types an input by its literal `type`, so the two kinds are written out. */}
        {multiline ? <textarea {...common} />
          : type === 'password' ? <input {...common} type="password" dir={ltr ? 'ltr' : undefined} />
          : <input {...common} type="text" dir={ltr ? 'ltr' : undefined} />}
        {label && <span class="label">{label}</span>}
      </label>
      {/* The error's status is always mounted and only its words change: a status inserted with its
          words already in is read unreliably. The support line is its own quiet node. */}
      <div role="status" class={error ? 'field-support error' : undefined}>{error}</div>
      {!error && support && <div class="field-support">{support}</div>}
    </div>
  );
}

/**
 * A number she types with the thousands grouped as she types (Ui.kt AmountField, GroupedNumber): the raw
 * state stays ASCII digits so it always round-trips through `parseAmount`; the field shows Persian
 * digits and ٬, and the caret keeps its place among the digits across the separators.
 */
export function AmountField({ label, raw, onRaw, decimals = 0, error, words = true, support, placeholder, autoFocus, onEnter, ariaLabel }: {
  label?: string; raw: string; onRaw: (raw: string) => void; decimals?: number; error?: string | null;
  /** The line under the field when there are no words to spell and nothing wrong: Ui.kt's `support`. */
  words?: boolean; support?: string | null; placeholder?: string; autoFocus?: boolean; onEnter?: () => void; ariaLabel?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const shown = groupDigits(raw);
  useLayoutEffect(() => {
    const el = ref.current; const want = caret.current;
    if (!el || want == null) return;
    // Put the caret after the same number of digits it was after, whatever separators moved.
    let seen = 0; let at = 0;
    for (; at < shown.length && seen < want; at++) if (/[0-9۰-۹٫]/.test(shown[at])) seen++;
    el.setSelectionRange(at, at);
    caret.current = null;
  });
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, []);
  const onInput = (e: Event) => {
    const el = e.currentTarget as HTMLInputElement;
    const before = el.value.slice(0, el.selectionStart ?? el.value.length);
    const norm = (s: string) => s.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[٫]/g, '.').replace(/[^0-9.]/g, '');
    let next = norm(el.value);
    if (decimals === 0) next = next.replace(/\./g, '');
    else {
      const [i, ...f] = next.split('.');
      next = f.length ? `${i}.${f.join('').slice(0, decimals)}` : i;
    }
    caret.current = norm(before).replace(decimals === 0 ? /\./g : /$^/, '').length;
    onRaw(next);
    if (next !== raw) return;
    el.value = groupDigits(next);
  };
  const value = parseAmount(raw);
  const spelled = words && value != null && Number.isInteger(value) && value >= 1000 ? faWordsToman(tomanOfShown(value)) : null;
  return (
    <div>
      <label class={`field${error ? ' error' : ''}`}>
        <input ref={ref} value={shown} inputMode={decimals ? 'decimal' : 'numeric'} placeholder={placeholder} aria-label={ariaLabel ?? label}
          aria-invalid={!!error} class="figure" onInput={onInput}
          onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(); } }} />
        {label && <span class="label">{label}</span>}
      </label>
      {/* The words change with every keystroke and stay quiet; the error's status stays mounted, as in TextField. */}
      <div role="status" class={error ? 'field-support error' : undefined}>{error}</div>
      {!error && <div class="field-support">{spelled || support || ''}</div>}
    </div>
  );
}

/** Section heading over a band: `SectionHead` (AssetsUi.kt) without the subtotal, which callers add. */
export function Section({ title, trailing }: { title: ComponentChildren; trailing?: ComponentChildren }) {
  return <div class="section"><h2>{title}</h2>{trailing}</div>;
}
