import React, { useState } from 'react';
import { LuSparkles } from 'react-icons/lu';
import { send, sendImage } from './shared';
import { Table, Cell } from './ui';

const BLANK = { makingType: 'perGram', making: '', stoneCharge: '' };

/**
 * Reads a photo of a supplier's bill into a list to check. Only the lines a person ticks and saves become stock.
 */
const SupplierBill = ({ onAdded }) => {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const read = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    const data = await sendImage('/ai/read-bill', file);
    setBusy(false);
    if (data) setDraft({ ...data.draft, lines: data.draft.lines.map((l, i) => ({ ...BLANK, ...l, stoneWt: Math.max(0, Number((l.grossWt - l.netWt).toFixed(3))) || '', key: i, add: true })) });
  };
  const change = (key, field, value) => setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, [field]: value } : l)) }));
  // One piece of stock per quantity, so each gets its own tag.
  const save = async () => {
    setBusy(true);
    let added = 0;
    const left = [];
    for (const line of draft.lines) {
      if (!line.add) { left.push(line); continue; }
      let remaining = Number(line.quantity) || 1;
      while (remaining > 0 && await send('post', '/items', line)) { remaining -= 1; added += 1; }
      if (remaining > 0) left.push({ ...line, quantity: remaining });
    }
    setBusy(false);
    setDraft(left.some((l) => l.add) ? { ...draft, lines: left } : null);
    if (added) onAdded(added);
  };
  const input = (line, field, type = 'text', width = '!w-24') => (
    <input className={`field ${width} py-1 text-xs`} type={type} step="any" aria-label={field} value={line[field]} onChange={(e) => change(line.key, field, e.target.value)} />
  );

  return (
    <div className="panel p-4 mt-4">
      <label className="btn cursor-pointer"><LuSparkles /> {busy ? 'Working…' : 'Read a supplier bill photo'}
        <input type="file" accept="image/*" className="sr-only" onChange={read} disabled={busy} />
      </label>
      <p className="text-[11px] text-dusk mt-1.5">Check every line against the bill. The reading can be wrong.</p>
      {draft && <>
        <p className="text-[13px] mt-3 text-beam">{draft.supplier} · {draft.billNo} · {draft.date}</p>
        <Table head={['Add', 'Name', 'Category', 'Metal', 'Purity', 'Gross g', 'Stone g', 'Qty', 'Making ₹/g']}>
          {draft.lines.map((l) => (
            <tr key={l.key}>
              <Cell><input type="checkbox" aria-label="Add this line" checked={l.add} onChange={(e) => change(l.key, 'add', e.target.checked)} /></Cell>
              <Cell>{input(l, 'name', 'text', '!w-32')}</Cell><Cell>{input(l, 'category')}</Cell><Cell>{l.metal}</Cell><Cell>{input(l, 'purity', 'text', '!w-16')}</Cell>
              <Cell>{input(l, 'grossWt', 'number', '!w-20')}</Cell><Cell>{input(l, 'stoneWt', 'number', '!w-20')}</Cell>
              <Cell>{input(l, 'quantity', 'number', '!w-16')}</Cell><Cell>{input(l, 'making', 'number', '!w-20')}</Cell>
            </tr>
          ))}
        </Table>
        <div className="flex justify-end gap-2 mt-3">
          <button type="button" className="btn" onClick={() => setDraft(null)}>Discard</button>
          <button type="button" className="btn btn-primary" disabled={busy || !draft.lines.some((l) => l.add)} onClick={save}>Add ticked lines to stock</button>
        </div>
      </>}
    </div>
  );
};

export default SupplierBill;
