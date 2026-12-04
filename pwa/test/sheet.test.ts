import { describe, expect, it } from 'vitest';
import { sheetAsks } from '../src/ui';
import type { SheetExit } from '../src/ui';

/** SheetGuard (Ui.kt) as the PWA's Sheet decides it: every way out, clean and with unsaved input. */
describe('a sheet on its way out', () => {
  const gestures: SheetExit[] = ['scrim', 'escape', 'handle', 'back'];

  it('asks before a gesture takes what she typed', () => {
    for (const exit of gestures) expect(sheetAsks(exit, true), exit).toBe(true);
  });

  it('closes on its own answer — save, delete, «انصراف» — as it always did', () => {
    expect(sheetAsks('answer', true)).toBe(false);
  });

  it('closes every way at once while nothing was typed or changed', () => {
    for (const exit of [...gestures, 'answer'] as SheetExit[]) expect(sheetAsks(exit, false), exit).toBe(false);
  });
});
