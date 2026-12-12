import { expect, it } from 'vitest';
import { ledgerView, refreshCategoryPins } from '../src/derived';
import type { DeriveInput } from '../src/derived';
import { BUILTIN_CATEGORIES, BUILTIN_RULES, DecisionKind } from '../src/rules';
import { LedgerSearch, timelinePages } from '../src/timeline';

// LEDGER_BENCH=1 pnpm exec vitest run test/ledgerPerformance.test.ts --reporter=verbose --silent=false --disableConsoleIntercept
it.runIf(process.env.LEDGER_BENCH === '1')('profiles synthetic bank histories', { timeout: 120_000 }, () => {
  const now = 1_780_000_000_000;
  for (const size of [1_000, 10_000, 50_000]) {
    const sources = Array.from({ length: size }, (_, i) => ({
      id: String(i).padStart(64, '0'), at: now - (size - i) * 3_600_000, ingestedAt: now, bank: 'SAMAN',
      body: `بانک سامان\nواریز 1,000,000 ریال\nمانده ${(i + 1) * 1_000_000} ریال`,
    }));
    const input: DeriveInput = {
      sources, manual: [], familyTxns: [], familyMembers: [], decisions: [], links: [],
      categories: BUILTIN_CATEGORIES, rules: BUILTIN_RULES, anchors: [],
      mineId: '', sharesSms: false, excludedBanks: [], disabledBanks: [], now,
    };
    const start = performance.now();
    const view = ledgerView(input);
    const derived = performance.now();
    const index = new LedgerSearch(view.entries);
    const found = index.rows('ALL', [], 'سامان');
    const indexed = performance.now();
    for (const query of ['س', 'سا', 'سام', 'ساما', 'سامان']) index.rows('ALL', [], query);
    const searched = performance.now();
    const pages = timelinePages(found);
    const grouped = performance.now();
    const ref = view.entries[0].txn.ref;
    const updated = refreshCategoryPins(view, new Map(), [{
      id: `category:${ref}`, ref, kind: DecisionKind.CATEGORY, value: 'cat_health',
      createdAt: now, updatedAt: now, deleted: false, memberId: '', familyRef: '',
    }], [], now)!;
    const filed = performance.now();
    expect(found).toHaveLength(size);
    expect(pages[0].flatMap((p) => p.rows).length).toBe(48);
    expect(updated.entries[0].categoryId).toBe('cat_health');
    console.log({
      size, coldDeriveMs: Math.round(derived - start), initialSearchMs: Math.round(indexed - derived),
      meanSearchMs: Math.round((searched - indexed) / 5), groupPagesMs: Math.round(grouped - searched),
      categoryRefreshMs: Math.round(filed - grouped),
    });
  }
});
