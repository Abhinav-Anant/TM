import React, { useContext, useEffect, useState } from 'react';
import { LuReceiptIndianRupee, LuPlus, LuPrinter, LuX } from 'react-icons/lu';
import { UserContext } from '../../context/userContext';
import Modal from '../../components/layouts/Modal';
import axiosInstance from '../../utils/axiosInstance';
import useCompanyName from '../../hooks/useCompanyName';
import { api, useData, send, rupees, grams, day } from './shared';
import { Page, Table, Cell } from './ui';

const MODES = ['Cash', 'UPI', 'Card', 'Bank transfer'];
const num = (v) => Number(v) || 0;

/** A new bill: pick a customer and tags; the server prices it, so the screen never does its own arithmetic. */
const NewBill = ({ onClose, onSaved }) => {
  const [customers] = useData('/customers');
  const [tag, setTag] = useState('');
  const [stock] = useData('/items', { status: 'In stock', q: tag });
  const [picked, setPicked] = useState({}); // pieces on the bill, kept even when the search moves on
  const [form, setForm] = useState({ customer: '', items: [], discount: '', oldWeight: '', oldPurity: '22K', oldGoldValue: '', paid: '', mode: 'UPI' });
  const [quote, setQuote] = useState(null);
  const [problem, setProblem] = useState('');
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const body = {
    customer: form.customer, items: form.items, discount: num(form.discount), oldGoldValue: num(form.oldGoldValue),
    oldGold: { weight: num(form.oldWeight), purity: form.oldPurity }, payments: num(form.paid) ? [{ mode: form.mode, amount: num(form.paid) }] : [],
  };
  const key = JSON.stringify(body);

  useEffect(() => {
    if (!form.items.length) { setQuote(null); setProblem(''); return undefined; }
    let stale = false;
    axiosInstance.post(api('/bills/quote'), JSON.parse(key))
      .then(({ data }) => { if (!stale) { setQuote(data.quote); setProblem(''); } })
      .catch((error) => { if (!stale) { setQuote(null); setProblem(error.response?.data?.message || 'Could not price this bill'); } });
    return () => { stale = true; };
  }, [key, form.items.length]);

  const save = async () => {
    const data = await send('post', '/bills', body, 'Bill saved');
    if (data) onSaved(data.bill);
  };
  const tagOf = (idOf) => picked[idOf];

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="field-label" htmlFor="b-customer">Customer</label>
          <select id="b-customer" className="field" value={form.customer} onChange={set('customer')}>
            <option value="">Choose…</option>
            {customers?.customers.map((c) => <option key={c._id} value={c._id}>{c.name} · {c.phone}</option>)}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="b-item">Add a piece by tag</label>
          <input className="field mb-2" placeholder="Find by tag, name or HUID" aria-label="Find a piece" value={tag} onChange={(e) => setTag(e.target.value)} />
          <select id="b-item" className="field" value="" onChange={(e) => {
            const piece = stock?.items.find((i) => i._id === e.target.value);
            if (!piece) return;
            setPicked((p) => ({ ...p, [piece._id]: piece }));
            setForm((f) => ({ ...f, items: [...f.items, piece._id] }));
          }}>
            <option value="">{stock && !stock.items.length ? 'No piece matches' : 'Choose a piece…'}</option>
            {stock?.items.filter((i) => !form.items.includes(i._id)).map((i) => <option key={i._id} value={i._id}>{i.tag} · {i.name} · {grams(i.netWt)}</option>)}
          </select>
        </div>
      </div>
      <ul className="space-y-1.5">
        {form.items.map((idOf) => {
          const line = quote?.lines.find((l) => l.item === idOf);
          return (
            <li key={idOf} className="panel-sunken rounded-lg px-3 py-2 flex justify-between gap-3 text-[13px]">
              <span>{tagOf(idOf)?.tag} · {tagOf(idOf)?.name} · {grams(tagOf(idOf)?.netWt)}{line && <span className="text-dusk"> · metal {rupees(line.metalValue)}, making {rupees(line.making)}{line.stoneCharge ? `, stones ${rupees(line.stoneCharge)}` : ''}</span>}</span>
              <span className="flex items-center gap-2">{line && <span className="num">{rupees(line.amount)}</span>}
                <button type="button" aria-label="Remove piece" className="cursor-pointer" onClick={() => setForm((f) => ({ ...f, items: f.items.filter((i) => i !== idOf) }))}><LuX /></button></span>
            </li>
          );
        })}
      </ul>
      <div className="grid sm:grid-cols-3 gap-3">
        {[['discount', 'Discount (₹)'], ['oldWeight', 'Old gold weight (g)'], ['oldGoldValue', 'Old gold value (₹)'], ['paid', 'Amount paid (₹)']].map(([k, label]) => (
          <div key={k}><label className="field-label" htmlFor={`b-${k}`}>{label}</label><input id={`b-${k}`} type="number" min="0" step="any" className="field" value={form[k]} onChange={set(k)} /></div>
        ))}
        <div><label className="field-label" htmlFor="b-purity">Old gold purity</label><select id="b-purity" className="field" value={form.oldPurity} onChange={set('oldPurity')}>{['24K', '22K', '18K'].map((p) => <option key={p}>{p}</option>)}</select></div>
        <div><label className="field-label" htmlFor="b-mode">Paid by</label><select id="b-mode" className="field" value={form.mode} onChange={set('mode')}>{MODES.map((m) => <option key={m}>{m}</option>)}</select></div>
      </div>
      {problem && <p className="text-sm text-alert" role="alert">{problem}</p>}
      {quote && quote.rateDate !== quote.date && <p className="text-sm text-alert" role="alert">No rate has been set for {day(quote.date)}. This bill uses the rate of {day(quote.rateDate)}.</p>}
      {quote && (
        <dl className="panel p-3 grid grid-cols-2 gap-y-1 text-[13px] num">
          <dt>Subtotal</dt><dd className="text-right">{rupees(quote.subtotal)}</dd>
          <dt>GST {quote.gstRate}%</dt><dd className="text-right">{rupees(quote.gst)}</dd>
          {quote.oldGoldValue > 0 && <><dt>Less old gold</dt><dd className="text-right">−{rupees(quote.oldGoldValue)}</dd></>}
          <dt className="text-beam text-base">To pay</dt><dd className="text-right text-beam text-base">{rupees(quote.total)}</dd>
          <dt>Balance</dt><dd className="text-right">{rupees(quote.balance)}</dd>
        </dl>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={!quote || !form.customer} onClick={save}>Save bill</button>
      </div>
    </div>
  );
};

/** The printable invoice. */
const Invoice = ({ id, canCancel, onClose, onCancelled, onPaid }) => {
  const [data, reload] = useData(`/bills/${id}`);
  const [pay, setPay] = useState({ amount: '', mode: 'UPI' });
  const bill = data?.bill;
  const shop = useCompanyName();
  if (!bill) return <p className="text-sm text-dusk">Loading…</p>;
  const cancel = async () => {
    if (!window.confirm(`Cancel ${bill.number}? Its pieces go back into stock.`)) return;
    if (await send('post', `/bills/${id}/cancel`, {}, 'Bill cancelled')) onCancelled();
  };
  return (
    <div className="text-[13px]">
      <div id="invoice" className="space-y-3">
        <p className="font-display text-lg text-beam text-center">{shop}</p>
        <div className="flex justify-between gap-3">
          <div><p className="text-beam text-base">{bill.number}{bill.status === 'Cancelled' && ' · CANCELLED'}</p><p className="text-dusk">{day(bill.date)}</p></div>
          <div className="text-right"><p className="text-beam">{bill.customer?.name}</p><p className="text-dusk">{bill.customer?.phone}</p>{bill.customer?.gstin && <p className="text-dusk">GSTIN {bill.customer.gstin}</p>}</div>
        </div>
        <table className="w-full">
          <thead><tr className="text-left text-dusk"><th>Piece</th><th>Net wt</th><th>Rate</th><th>Making</th><th>Stones</th><th className="text-right">Amount</th></tr></thead>
          <tbody>{bill.lines.map((l) => (
            <tr key={l.tag} className="border-t border-white/10"><td className="py-1.5">{l.tag} {l.name}{l.huid && <span className="text-dusk"> · HUID {l.huid}</span>}</td><td>{grams(l.netWt)}</td><td>{rupees(l.rate)}</td><td>{rupees(l.making)}</td><td>{rupees(l.stoneCharge)}</td><td className="text-right">{rupees(l.amount)}</td></tr>
          ))}</tbody>
        </table>
        <dl className="grid grid-cols-2 gap-y-1 ml-auto max-w-xs num">
          <dt>Subtotal</dt><dd className="text-right">{rupees(bill.subtotal)}</dd>
          {bill.discount > 0 && <><dt>Discount</dt><dd className="text-right">−{rupees(bill.discount)}</dd></>}
          <dt>GST {bill.gstRate}%</dt><dd className="text-right">{rupees(bill.gst)}</dd>
          {bill.oldGoldValue > 0 && <><dt>Old gold {bill.oldGold?.weight ? grams(bill.oldGold.weight) : ''}</dt><dd className="text-right">−{rupees(bill.oldGoldValue)}</dd></>}
          <dt className="text-beam">Total</dt><dd className="text-right text-beam">{rupees(bill.total)}</dd>
          <dt>Paid {bill.payments.map((p) => p.mode).join(', ')}</dt><dd className="text-right">{rupees(bill.paid)}</dd>
          <dt>Balance</dt><dd className="text-right">{rupees(bill.balance)}</dd>
        </dl>
      </div>
      {bill.status === 'Active' && bill.balance > 0 && (
        <form className="flex flex-wrap justify-end gap-2 mt-4 no-print" onSubmit={async (e) => {
          e.preventDefault();
          if (await send('post', `/bills/${id}/payments`, pay, 'Payment recorded')) { setPay((p) => ({ ...p, amount: '' })); reload(); onPaid(); }
        }}>
          <input type="number" min="0.01" step="any" required className="field !w-40" placeholder="Amount received" aria-label="Amount received" value={pay.amount} onChange={(e) => setPay((p) => ({ ...p, amount: e.target.value }))} />
          <select className="field !w-36" aria-label="Paid by" value={pay.mode} onChange={(e) => setPay((p) => ({ ...p, mode: e.target.value }))}>{MODES.map((m) => <option key={m}>{m}</option>)}</select>
          <button type="submit" className="btn">Take payment</button>
        </form>
      )}
      <div className="flex justify-end gap-2 mt-4 no-print">
        {canCancel && bill.status === 'Active' && <button type="button" className="btn btn-danger" onClick={cancel}>Cancel bill</button>}
        <button type="button" className="btn" onClick={onClose}>Close</button>
        <button type="button" className="btn btn-primary" onClick={() => window.print()}><LuPrinter /> Print</button>
      </div>
    </div>
  );
};

const Billing = () => {
  const { user } = useContext(UserContext);
  const [q, setQ] = useState('');
  const [data, reload] = useData('/bills', { q });
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState(null);

  return (
    <Page menu="Billing" title="Billing" icon={<LuReceiptIndianRupee />}
      action={<button type="button" className="btn btn-primary" onClick={() => setCreating(true)}><LuPlus /> New bill</button>}>
      <input className="field !w-72 mt-4" placeholder="Find by bill number, e.g. INV-00012" aria-label="Find a bill" value={q} onChange={(e) => setQ(e.target.value)} />
      {user?.role === 'member' && <p className="text-[11px] text-dusk mt-1.5">Your bills are listed. Type a full bill number to open any other.</p>}
      <Table head={['Bill', 'Date', 'Customer', 'Total', 'Balance', '']} empty={data && !data.bills.length ? 'No bills yet.' : ''}>
        {data?.bills.map((b) => (
          <tr key={b._id} className={b.status === 'Cancelled' ? 'opacity-50' : ''}>
            <Cell className="num text-beam">{b.number}</Cell><Cell>{day(b.date)}</Cell><Cell>{b.customer?.name}</Cell><Cell className="num">{rupees(b.total)}</Cell>
            <Cell className="num">{b.status === 'Cancelled' ? 'Cancelled' : b.balance ? <span className="text-pending">{rupees(b.balance)}</span> : 'Paid'}</Cell>
            <Cell className="text-right"><button type="button" className="btn btn-sm" onClick={() => setOpen(b._id)}>Open</button></Cell>
          </tr>
        ))}
      </Table>
      <Modal isOpen={creating} onClose={() => setCreating(false)} title="New bill">
        {creating && <NewBill onClose={() => setCreating(false)} onSaved={(bill) => { setCreating(false); setOpen(bill._id); reload(); }} />}
      </Modal>
      <Modal isOpen={Boolean(open)} onClose={() => setOpen(null)} title="Invoice">
        {open && <Invoice id={open} canCancel={user?.role === 'admin'} onClose={() => setOpen(null)} onCancelled={() => { setOpen(null); reload(); }} onPaid={reload} />}
      </Modal>
    </Page>
  );
};

export default Billing;
