/**
 * دفتر's selection on screen (Timeline.kt `SelectionBar`, `BulkCategorySheet`): the picks, held where
 * the screen, its bar and the sheet the bar opens can all read them; the bar that stands on the tab
 * bar's floor while anything is picked; and the one category for all of them.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CategoryGrid } from './categoryGrid';
import { useLedger } from './derived';
import { Acts } from './editsUi';
import { faSignedParts, moneyUnit, tomanOf } from './format';
import { categoriseMany, deleteTxns, restoreTxns } from './ledger';
import { closeSheet, holdBack, openSheet, registerSheet, releaseBack, showNotice } from './nav';
import { categoryChoices } from './rules';
import {
  BULK_NO_RULE_FA, PICK_NOT_MINE_FA, bulkCategorisedFa, bulkCategoryCommitFa, bulkCategoryNotesFa, bulkCategoryTitleFa,
  bulkDeleteAskFa, bulkDeleteFa, bulkDeletedFa, chosenRows, pickCountFa, pickHiddenFa, pickSummary,
} from './selection';
import type { PickSummary, Picked } from './selection';
import { PillButton, Sheet, SheetTitle, SignedFigure } from './ui';

// ---- the picks ----------------------------------------------------------------------------------

/**
 * Session state, like the filter beside it in timeline.tsx, and held here for the same reason: the
 * sheet that files the picks lives in the sheet slot. Selection is a mode, so it holds one step of
 * back from the first pick to the last one let go.
 */
let picked: Picked = new Set();
const listeners = new Set<() => void>();
export function setPicked(next: Picked): void {
  const was = picked.size > 0;
  picked = next;
  if (!was && next.size) holdBack(clearPicked);
  else if (was && !next.size) releaseBack();
  for (const l of listeners) l();
}
export function clearPicked(): void { if (picked.size) setPicked(new Set()); }
/** The picks as they stand, for whoever is not a component. */
export const pickedNow = (): Picked => picked;
export function usePicked(): Picked {
  const [, set] = useState(0);
  useEffect(() => {
    const l = (): void => set((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return picked;
}

// ---- holding a row --------------------------------------------------------------------------------

const HOLD_MS = 500;
/** A finger that travels this far is scrolling, not holding. */
const HOLD_SLOP = 10;

/**
 * Touch-and-hold on one element. The press is a timer from pointer-down, called off by the pointer
 * moving, lifting or being taken for a scroll; once it fires, the click the lift would make is
 * swallowed, and so is the browser's own long-press menu.
 */
export function useHold(onHold?: () => void) {
  const state = useRef<{ timer?: ReturnType<typeof setTimeout>; x: number; y: number; held: boolean }>({ x: 0, y: 0, held: false });
  const fire = useRef(onHold);
  fire.current = onHold;
  const cancel = (): void => { clearTimeout(state.current.timer); state.current.timer = undefined; };
  useEffect(() => cancel, []);
  if (!onHold) return null;
  return {
    onPointerDown: (e: PointerEvent): void => {
      state.current.held = false;
      if (e.button !== 0) return;
      cancel();
      state.current.x = e.clientX; state.current.y = e.clientY;
      state.current.timer = setTimeout(() => {
        state.current.timer = undefined;
        state.current.held = true;
        navigator.vibrate?.(8);
        fire.current?.();
      }, HOLD_MS);
    },
    onPointerMove: (e: PointerEvent): void => {
      if (state.current.timer && Math.hypot(e.clientX - state.current.x, e.clientY - state.current.y) > HOLD_SLOP) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (e: Event): void => { if (state.current.timer || state.current.held) e.preventDefault(); },
    /** True once for the click that ends a hold. */
    swallow: (): boolean => { const held = state.current.held; state.current.held = false; return held; },
  };
}

// ---- the bar --------------------------------------------------------------------------------------

/**
 * The selection bar, on the tab bar's floor for as long as anything is picked (app.css hides the
 * tabs under it): how many and what they add up to, the way out, then the foot every other surface
 * ends in — the one act as a row and the bin beside it (Acts), armed in words that count.
 */
export function SelectBar({ summary }: { summary: PickSummary }) {
  const { count, netRial, hidden, mine, kept, linked } = summary;
  return (
    <div class="select-bar" role="region" aria-label="تراکنش‌های انتخاب‌شده">
      <div class="select-head">
        <div class="grow">
          <p class="select-count" role="status">{pickCountFa(count)}<span class="sr"> انتخاب شده</span></p>
          {netRial != null && (
            <p class="select-line">
              جمع{' '}
              <span class={`figure${netRial > 0 ? ' gain' : ''}`}><SignedFigure parts={faSignedParts(tomanOf(netRial), netRial > 0)} /></span>
              {' '}{moneyUnit()}
            </p>
          )}
          {hidden > 0 && <p class="select-line">{pickHiddenFa(hidden, count)}</p>}
          {!mine.length && <p class="select-line">{PICK_NOT_MINE_FA}</p>}
        </div>
        <PillButton label="انصراف" onClick={clearPicked} />
      </div>
      <Acts id={mine.map((e) => e.txn.ref).join(',')}
        acts={[{ title: 'تغییر دسته', glyph: 'TAG', onClick: () => openSheet('bulkCategory') }]}
        deleteLabel={bulkDeleteFa(mine.length)} armedLabel={bulkDeleteAskFa(mine.length, kept, linked)}
        onDelete={mine.length ? () => {
          const refs = deleteTxns(mine);
          clearPicked();
          // The undo is a second net under the two-tap arming, as on one row's page.
          showNotice(bulkDeletedFa(refs.length, kept), { label: 'برگردون', run: () => restoreTxns(refs) });
        } : undefined} />
    </div>
  );
}

// ---- one category for all of them -----------------------------------------------------------------

/**
 * The transaction page's grid over every pick. A tap only chooses and the pill files: one tap over
 * twenty rows has no undo, so it is asked for by a commit that says how many. No «برای موارد مشابه»
 * here — that switch teaches a rule from one row she is looking at, and the page it lives on already
 * re-files everything like that row.
 */
function BulkCategorySheet() {
  const view = useLedger();
  const picks = usePicked();
  const chosen = useMemo(() => chosenRows(view.entries.filter((e) => !e.duplicate), picks), [view.entries, picks]);
  const { count, split, transfers, direction, categoryId } = pickSummary(chosen, new Set(), () => false);
  const [id, setId] = useState(categoryId);
  // Raised by a tap on the commit with nothing chosen: until then it is just not chosen yet.
  const [missing, setMissing] = useState(false);
  // Held while the sheet is up: a grid that reshuffles between two taps is one she reads again.
  const choices = useMemo(() => categoryChoices(view.categories, direction, view.categoryUse), [direction]);
  if (!count) return null;

  const save = (): void => {
    const category = choices.find((c) => c.id === id);
    if (!category) { setMissing(true); return; }
    categoriseMany(chosen, category.id);
    // Leaving the mode closes the sheet over it, in one step of back.
    clearPicked();
    showNotice(bulkCategorisedFa(count, category.nameFa));
  };

  const title = bulkCategoryTitleFa(count);
  return (
    <Sheet label={title}>
      <SheetTitle>{title}</SheetTitle>
      <div class="bulk-notes">
        {[BULK_NO_RULE_FA, ...bulkCategoryNotesFa(split, transfers)].map((note) => <p key={note}>{note}</p>)}
      </div>
      <CategoryGrid categories={choices} selected={id} selectedLabel="انتخاب‌شده" onSelect={(c) => { setId(c.id); setMissing(false); }} />
      {/* The commit stays under the thumb: the grid is longer than the sheet, and the tile only chooses. */}
      <div class="bulk-foot">
        <p role="status" class={missing ? 'grid-error' : undefined}>{missing && 'دسته‌اش رو انتخاب کن.'}</p>
        <div class="bulk-foot-acts">
          <PillButton label={bulkCategoryCommitFa(count)} voice="primary" block onClick={save} />
          <PillButton label="انصراف" onClick={closeSheet} />
        </div>
      </div>
    </Sheet>
  );
}

registerSheet('bulkCategory', BulkCategorySheet);
