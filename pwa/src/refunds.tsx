import { useMemo, useState } from 'preact/hooks';
import { editable } from './edits';
import { faDate, faNumber, moneyUnit, shownOf, tomanOf } from './format';
import type { LedgerEntry } from './model';
import { pref, setPref } from './state';
import { PillButton } from './ui';

export const isPurchase = (entry: LedgerEntry) => editable(entry) && !entry.duplicate && !entry.transfer &&
  entry.txn.direction === 'out' && (entry.txn.amountRial ?? 0) > 0;

export function refundsFor(purchase: LedgerEntry, entries: LedgerEntry[], links: Record<string, string>) {
  const txn = purchase.txn;
  let netRial = txn.amountRial!;
  const linked: LedgerEntry[] = [], available: LedgerEntry[] = [];
  for (const entry of entries) {
    const row = entry.txn;
    if (!editable(entry) || entry.transfer || entry.duplicate || row.direction !== 'in' || !row.amountRial ||
      row.amountRial < 0 || row.day < txn.day || entry.ownerMemberId !== purchase.ownerMemberId) continue;
    if (links[row.ref] === txn.ref) {
      linked.push(entry);
      netRial = Math.max(0, netRial - row.amountRial);
    } else if (!links[row.ref]) available.push(entry);
  }
  return { netRial, linked, available: available.filter((e) => e.txn.amountRial! <= netRial) };
}

const amount = (rial: number) => `${faNumber(shownOf(tomanOf(rial)))} ${moneyUnit()}`;

export function RefundPanel({ purchase, entries }: { purchase: LedgerEntry; entries: LedgerEntry[] }) {
  const [limit, setLimit] = useState(0);
  const saved = pref('refundLinks');
  const links = useMemo((): Record<string, string> => {
    try { return JSON.parse(saved) ?? {}; } catch { return {}; }
  }, [saved]);
  const view = useMemo(() => refundsFor(purchase, entries, links), [purchase, entries, links]);
  const change = (ref: string) => {
    const next = { ...links };
    if (next[ref]) delete next[ref]; else next[ref] = purchase.txn.ref;
    setPref('refundLinks', JSON.stringify(next));
  };
  return <div class="stack" style={{ marginTop: 'var(--m)' }}>
    {view.linked.length > 0 && <>
      <p>خرج خالص این خرید {amount(view.netRial)}</p>
      <p class="muted">فقط همین‌جا حساب می‌شه. گزارش‌ها و موجودی تغییر نمی‌کنن.</p>
    </>}
    {[...view.linked, ...view.available.slice(0, limit)].map(({ txn, note, categoryFa }) =>
      <div key={txn.ref}>
        <p>{faDate(txn.day)} {txn.merchant || note || categoryFa} {amount(txn.amountRial!)}</p>
        <PillButton label={links[txn.ref] ? 'برداشتن ارتباط' : 'برای این خرید بود'} onClick={() => change(txn.ref)} />
      </div>)}
    {view.netRial > 0 && (limit === 0
      ? <PillButton label="انتخاب واریزی برگشتی" onClick={() => setLimit(5)} />
      : !view.available.length ? <p>واریزی مناسب پیدا نشد.</p>
        : limit < view.available.length && <PillButton label="بیشتر" onClick={() => setLimit(limit + 5)} />)}
  </div>;
}
