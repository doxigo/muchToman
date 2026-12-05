/**
 * «ویرایش تراکنش» and «تقسیم بین دسته‌ها» (EditsUi.kt) — which way the money went, the figure, the
 * day and whose it was on one of her own rows, and one payment broken into the things it bought.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import './settings.css';
import { ActIcon, CategoryIcon, glyphOf, hueCss } from './categoryIcon';
import type { ActGlyph } from './categoryIcon';
import { CategoryGrid } from './categoryGrid';
import { ledger, useLedger } from './derived';
import { MAX_SPLIT_PARTS } from './edits';
import type { SplitSpec } from './edits';
import { useFamily } from './family';
import { bidi, faCompact, faNumber, tomanOf, moneyUnit, shownOf } from './format';
import { rialToField, tomanFieldToRial } from './installments';
import { editTxn, revertTxnEdits, splitTxn } from './ledger';
import { CAT_TRANSFER, CAT_UNCATEGORISED, categoryChoices } from './rules';
import { closeSheet, registerSheet } from './nav';
import { DayStepper } from './manualTxn';
import { CategoryDisc, MemberFace, glyphsOf, useTehranDay } from './timeline';
import { AmountField, PillButton, SegmentedChoice, Sheet, SheetLabel, SheetTitle, useArmed, useChangedSinceOpen } from './ui';
import { Chevron, PlusMark } from './icons';
import type { LedgerEntry, SplitPart } from './model';

/**
 * Nothing is saved until she says so, and what she leaves alone is not written: a sheet opened to
 * fix the day must not pin the figure it happened to show. On a pasted message's row the line under
 * the fields says what the correction does not touch — the account's balance is the bank's مانده.
 */
function EditTxnSheet({ txnRef }: { txnRef: string }) {
  const view = useLedger();
  const family = useFamily();
  const today = useTehranDay();
  const entry = view.allEntries.find((e) => e.txn.ref === txnRef);
  const txn = entry?.txn;
  const [amount, setAmount] = useState(txn?.amountRial != null ? rialToField(txn.amountRial) : '');
  const [day, setDay] = useState(txn?.day ?? today);
  const [member, setMember] = useState(entry?.ownerMemberId ?? '');
  // Null on a row whose message named no direction: neither side is lit until she picks one.
  const [outgoing, setOutgoing] = useState<boolean | null>(txn?.direction == null ? null : txn.direction === 'out');
  const dirty = useChangedSinceOpen(amount, day, member, outgoing);
  if (!entry || !txn) return null;
  const rial = tomanFieldToRial(amount);
  const members = family.members;

  const save = (): void => {
    // Never greyed: the field already says what is wrong with the figure, and the tap takes the
    // keyboard off those words.
    (document.activeElement as HTMLElement | null)?.blur();
    if (rial == null) return;
    const direction = outgoing == null ? null : outgoing ? 'out' : 'in';
    editTxn(entry, rial !== txn.amountRial ? rial : null, day !== txn.day ? day : null,
      member !== entry.ownerMemberId && members.length > 1 ? member : null,
      direction !== txn.direction ? direction : null);
    closeSheet();
  };

  return (
    <Sheet label="ویرایش تراکنش" dirty={dirty}>
      <SheetTitle>ویرایش تراکنش</SheetTitle>

      {/* Where a deposit read as a spend is put right — in the words «نوع» shows on the transaction page. */}
      <SheetLabel>برداشت بود یا واریز؟</SheetLabel>
      <SegmentedChoice<boolean | null> options={[true, false]} selected={outgoing} label={(it) => (it ? 'برداشت' : 'واریز')} onSelect={setOutgoing} />

      <SheetLabel>چقدر، به {moneyUnit()}</SheetLabel>
      <AmountField ariaLabel={`مبلغ به ${moneyUnit()}`} raw={amount} onRaw={setAmount} decimals={1}
        error={rial != null ? null
          // The row the message named no figure for: empty because the bank left it out.
          : amount.trim() === '' && txn.amountRial == null ? 'پیامک مبلغ رو نگفته؛ خودت بنویسش.'
          : 'مبلغ رو فقط با عدد بنویس.'} />

      <SheetLabel>کِی؟</SheetLabel>
      <DayStepper day={day} today={today} onDay={setDay} />

      {members.length > 1 && (
        <>
          <SheetLabel>خرج کی بود؟</SheetLabel>
          <div class="filter-chips" role="radiogroup" style={{ marginTop: 0 }}>
            {members.map((m) => (
              <button key={m.id} type="button" class="filter-chip" role="radio" aria-checked={m.id === member} onClick={() => setMember(m.id)}>
                <MemberFace name={m.name} avatar={m.avatar} size={24} />
                {m.name}
              </button>
            ))}
          </div>
        </>
      )}

      {txn.ref.startsWith('s:') && (
        <p class="txn-caption" style={{ marginTop: 'var(--l)' }}>
          گزارش‌ها و بودجه‌ها با عدد تو حساب می‌شن؛ موجودی حساب همون مانده‌ای می‌مونه که بانک گفته.
        </p>
      )}

      <div class="sheet-actions">
        <PillButton label="ذخیره" voice="primary" block onClick={save} />
        <PillButton label="انصراف" block onClick={closeSheet} />
      </div>
      <Acts acts={[entry.edited && {
        title: txn.ref.startsWith('s:') ? 'برگردون به همونی که پیامک گفته' : 'برگردون به همونی که اول نوشتی', glyph: 'REFRESH', door: false,
        onClick: () => { revertTxnEdits(entry); closeSheet(); },
      }]} />
    </Sheet>
  );
}

/**
 * The first part takes whatever the others leave, so the parts always add up to the row: she types
 * what the شیرینی cost and the rest stays خواربار. It starts as the row's own category.
 */
function SplitSheet({ txnRef }: { txnRef: string }) {
  const view = useLedger();
  const entry = view.allEntries.find((e) => e.txn.ref === txnRef);
  const [ids, setIds] = useState<Array<string | null>>(() =>
    entry?.split?.length ? entry.split.map((p) => p.categoryId)
      : [entry && entry.categoryId !== CAT_UNCATEGORISED ? entry.categoryId : null, null]);
  const [amounts, setAmounts] = useState<string[]>(() =>
    entry?.split?.length ? entry.split.map((p) => rialToField(p.rial)) : ['', '']);
  const [picking, setPicking] = useState<number | null>(null);
  // Raised by a save tap: a part with no category or no figure is only wrong once she has asked for
  // the split to be saved — until then it is just not filled in yet.
  const [missing, setMissing] = useState(false);
  const dirty = useChangedSinceOpen(ids, amounts);
  if (!entry) return null;

  const total = entry.txn.amountRial ?? 0;
  const choices = categoryChoices(view.categories, entry.txn.direction, view.categoryUse).filter((c) => c.id !== CAT_TRANSFER);
  const names = new Map(view.managedCategories.map((c) => [c.id, c.nameFa]));
  const rest = amounts.slice(1).map(tomanFieldToRial);
  const firstRial = total - rest.reduce<number>((sum, r) => sum + (r ?? 0), 0);
  const chosen = ids.filter((id): id is string => id != null);
  const complete = ids.every((id) => id != null) && new Set(chosen).size === chosen.length &&
    rest.every((r) => r != null) && firstRial > 0;
  const setAt = <T,>(list: T[], i: number, v: T): T[] => list.map((x, j) => (j === i ? v : x));

  const save = (): void => {
    // Never greyed: a tap that cannot save marks every part still missing something, with the
    // keyboard out of the way of the words.
    (document.activeElement as HTMLElement | null)?.blur();
    setMissing(true);
    if (!complete) return;
    const parts: SplitSpec = ids.map((id, i) => [id!, i === 0 ? firstRial : rest[i - 1]!]);
    splitTxn(entry, parts);
    closeSheet();
  };

  return (
    <Sheet label="تقسیم بین دسته‌ها" dirty={dirty}>
      <SheetTitle>تقسیم بین دسته‌ها</SheetTitle>
      {/* Exact, not compact: she is reconciling a receipt, and «۶ میلیون» over parts that add to
          ۶٬۰۱۲٬۰۰۰ would read as a split that does not add up. */}
      <p class="muted" style={{ marginTop: 'var(--xs)' }}>{bidi(`کل تراکنش ${faNumber(shownOf(tomanOf(total)))} ${moneyUnit()}`)}</p>

      {/* Each part in the anatomy دفتر gives the row it becomes — the category's disc, its name —
          so the sheet already shows the rows a save will list. Unchosen, it is the grey dots of a
          row still waiting. Disc and name are one target that opens the grid under it. */}
      <div class="split-parts">
        {ids.map((id, i) => {
          const name = id ? names.get(id) ?? 'دسته‌بندی نشده' : null;
          const over = i === 0 && firstRial <= 0;
          const sub = over ? 'بخش‌های دیگه از کل تراکنش بیشتر شدن.'
            : missing && id == null ? 'دسته‌اش رو انتخاب کن.'
              : i === 0 ? 'باقی مبلغ' : null;
          return (
            <div class="split-part" key={i}>
              <div class="split-head">
                <button type="button" class="split-pick" aria-expanded={picking === i}
                  onClick={() => setPicking(picking === i ? null : i)}>
                  <CategoryDisc markFa={name ?? 'دسته‌بندی نشده'} />
                  <span class="split-text">
                    <span class="split-name-line">
                      <span class={`split-name ellipsis${name ? '' : ' unchosen'}`}>{name ?? 'انتخاب دسته'}</span>
                      <span class={`split-chev${picking === i ? ' open' : ''}`}><Chevron size={20} /></span>
                    </span>
                    {sub && <span class={`split-sub${over || id == null ? ' error' : ''}`} role="status">{sub}</span>}
                  </span>
                </button>
                {i === 0 && !over && <span class="figure split-figure">{faNumber(shownOf(tomanOf(firstRial)))}</span>}
                {i > 0 && ids.length > 2 && (
                  <PillButton label="حذف" voice="danger" onClick={() => {
                    setIds(ids.filter((_, j) => j !== i)); setAmounts(amounts.filter((_, j) => j !== i)); setPicking(null);
                  }} />
                )}
              </div>
              {picking === i && (
                <div class="split-grid">
                  <CategoryGrid categories={choices.filter((c) => c.id === id || !chosen.includes(c.id))} selected={id}
                    selectedLabel="انتخاب‌شده" onSelect={(c) => { setIds(setAt(ids, i, c.id)); setPicking(null); }} />
                </div>
              )}
              {i > 0 && (
                <div class="split-amount">
                  <AmountField label={`چقدر، به ${moneyUnit()}`} ariaLabel={`مبلغ ${name ?? `بخش ${faNumber(i + 1)}`}`} raw={amounts[i]}
                    decimals={1} onRaw={(v) => setAmounts(setAt(amounts, i, v))}
                    error={!amounts[i].trim() ? (missing ? 'مبلغش رو بنویس.' : null)
                      : rest[i - 1] == null ? 'مبلغ رو فقط با عدد بنویس.' : null} />
                </div>
              )}
            </div>
          );
        })}
        {ids.length < MAX_SPLIT_PARTS && (
          // The grid opens with the part: a category is the first thing a new part needs.
          <div>
            <button type="button" class="split-add" onClick={() => {
              setIds([...ids, null]); setAmounts([...amounts, '']); setPicking(ids.length);
            }}>
              <span class="split-add-disc"><PlusMark size={18} /></span>
              یه بخش دیگه
            </button>
          </div>
        )}
      </div>

      <div class="sheet-actions">
        <PillButton label="ذخیره تقسیم" voice="primary" block onClick={save} />
        <PillButton label="انصراف" block onClick={closeSheet} />
      </div>
      <Acts acts={[!!entry.split?.length && { title: 'یکی‌اش کن', glyph: 'MERGE', door: false, onClick: () => { splitTxn(entry, []); closeSheet(); } }]} />
    </Sheet>
  );
}

/** The parts of a split row, as the transaction page lists them under its category. */
export function SplitPanel({ split }: { split: SplitPart[] }) {
  const custom = glyphsOf(ledger());
  return (
    <div class="details">
      {split.map((p) => {
        const glyph = glyphOf(p.categoryFa, custom);
        return (
          <div class="detail-row split-panel-row" key={p.categoryId}>
            <span><CategoryIcon glyph={glyph} size={18} color={hueCss(glyph)} />{p.categoryFa}</span>
            <span class="figure">{bidi(`${faCompact(tomanOf(p.rial))} ${moneyUnit()}`)}</span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The foot of a transaction's page (EditsUi.kt `TxnActs`): what can be done to the row, in the
 * band تنظیمات speaks in — grey discs, because each acts on this row rather than leading anywhere.
 * Delete is a button of its own, the bin beside the last row (BinPair), never a row among them; its
 * first tap fills it red and puts what the second will do in the row's place, in words and aloud.
 */
export function TxnActs({ entry, onEdit, onSplit, onDelete }: {
  entry: LedgerEntry; onEdit?: () => void; onSplit?: () => void; onDelete?: () => void;
}) {
  const parts = entry.split?.length ?? 0;
  return (
    <Acts id={entry.txn.ref} onDelete={onDelete} acts={[
      onEdit && { title: 'ویرایش تراکنش', glyph: 'PENCIL', value: entry.edited ? 'اصلاح‌شده' : null, onClick: onEdit },
      onSplit && { title: 'تقسیم بین دسته‌ها', glyph: 'SPLIT', value: parts ? `${faNumber(parts)} دسته` : null, onClick: onSplit },
    ]} />
  );
}

/**
 * One thing that can be done with what a surface is about (EditsUi.kt `Act`). A `door` opens a sheet
 * or a step and wears the chevron; an act that happens here and now («یکی‌اش کن») does not.
 */
export interface Act { title: string; glyph: ActGlyph; onClick: () => void; value?: string | null; door?: boolean }

const ARMED_FA = 'مطمئنی؟ برای حذف دوباره بزن';

/**
 * What else can be done with the thing a page or a sheet is about, after its answer (EditsUi.kt
 * `Acts`, DESIGN.md § Actions): the acts as rows of one band, and the delete as the bin beside the
 * last of them (BinPair), which stands out of the band to make the pair. With a delete and no act
 * to stand beside, the bin says its own name (BinButton); a sheet pairs it with its save instead.
 */
export function Acts({ acts = [], onDelete, deleteLabel = 'حذف این تراکنش', armedLabel = ARMED_FA, id = '' }: {
  acts?: Array<Act | false | null | undefined>; onDelete?: () => void; deleteLabel?: string; armedLabel?: string;
  /** What the delete is of, so a bin reused for another thing never arrives armed. */
  id?: string;
}) {
  const live = acts.filter((a): a is Act => !!a);
  if (!live.length && !onDelete) return null;
  const band = (rows: Act[]) => rows.length > 0 && <div class="set-band">{rows.map((a) => <ActRow key={a.title} {...a} />)}</div>;
  return (
    <div class="acts">
      {!onDelete ? band(live)
        : !live.length ? <BinButton id={id} label={deleteLabel} armedLabel={armedLabel} onConfirmed={onDelete} />
        : (
          <>
            {band(live.slice(0, -1))}
            <BinPair id={id} label={deleteLabel} armedLabel={armedLabel} onDelete={onDelete}>{band(live.slice(-1))}</BinPair>
          </>
        )}
    </div>
  );
}

/**
 * The delete, the same pair on every surface (EditsUi.kt `BinPair`): something wide — the last act
 * row, or a sheet's last pill — and beside it, across a gap of ground, the bin: a button of its own
 * on the delete's wash, the mark alone, named for a screen reader. The first tap fills the bin with
 * `error` and puts the question, in words, where its companion stood. Only the bin confirms, in the
 * place the first tap found it; a tap on the words, like a tap anywhere else, stands it down
 * (useArmed), so reaching back for the save a slip missed never deletes. Without `onDelete` it is
 * just its companion.
 */
export function BinPair({ id = '', label, armedLabel = ARMED_FA, onDelete, children }: {
  id?: string; label: string; armedLabel?: string; onDelete?: () => void; children: ComponentChildren;
}) {
  const two = useArmed(id);
  if (!onDelete) return <>{children}</>;
  return (
    <div class={`pair${two.armed ? ' armed' : ''}`}>
      <div class="pair-wide">{children}</div>
      <p class="bin-ask" aria-live="polite">{two.armed ? armedLabel : ''}</p>
      <button type="button" ref={two.ref} class="bin" aria-label={two.armed ? armedLabel : label}
        onBlur={two.disarm} onClick={() => two.tap(onDelete)}>
        <ActIcon glyph="TRASH" size={20} />
      </button>
    </div>
  );
}

/**
 * The bin with nothing to stand beside (EditsUi.kt `BinButton`) — a bank's page while its balance is
 * being corrected: at the far end, saying its own name, and armed, the question.
 */
export function BinButton({ id = '', label, armedLabel = ARMED_FA, onConfirmed }: {
  id?: string; label: string; armedLabel?: string; onConfirmed: () => void;
}) {
  const two = useArmed(id);
  return (
    <button type="button" ref={two.ref} class={`bin alone${two.armed ? ' armed' : ''}`} onBlur={two.disarm} onClick={() => two.tap(onConfirmed)}>
      <ActIcon glyph="TRASH" size={20} />
      <span aria-live="polite">{two.armed ? armedLabel : label}</span>
    </button>
  );
}

/** A sheet's acts: `Acts` after its commit, on the sheet's ground (settings.css `.sheet .acts`). */
export const SheetActs = Acts;

/**
 * One act in the band, the height of the pill above it. Its name wraps: a sentence cut off at
 * «برگردون به همونی که…» says nothing.
 */
export function ActRow({ title, glyph, value = null, onClick, door = true }: Act) {
  return (
    <button type="button" class="set-row act" onClick={onClick}>
      <span class="set-disc"><ActIcon glyph={glyph} size={20} /></span>
      <span class="set-text"><span class="set-title" style={{ display: 'block' }}>{title}</span></span>
      {value != null && <span class="set-value">{value}</span>}
      {door && <span class="chev"><Chevron size={20} /></span>}
    </button>
  );
}

registerSheet('editTxn', EditTxnSheet);
registerSheet('splitTxn', SplitSheet);
