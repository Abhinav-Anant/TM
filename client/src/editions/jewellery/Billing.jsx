import React, { useContext, useEffect, useState } from 'react';
import { LuReceiptIndianRupee, LuPlus, LuPrinter, LuX } from 'react-icons/lu';
import { UserContext } from '../../context/userContext';
import Modal from '../../components/layouts/Modal';
import axiosInstance from '../../utils/axiosInstance';
import useCompanyName from '../../hooks/useCompanyName';
import { api, useData, send, rupees, grams, day, MODES } from './shared';
import { Page, Table, Cell, Tabs, FormModal } from './ui';

const num = (v) => Number(v) || 0;

/** A new bill: pick a customer and tags; the server prices it, so the screen never does its own arithmetic. */
const NewBill = ({ onClose, onSaved }) => {
  // Counter staff use a recorded old-gold purchase; only management may type a value.
  const staff = useContext(UserContext).user?.role === 'member';
  const [customers] = useData('/customers');
  const [tag, setTag] = useState('');
  const [stock] = useData('/items', { status: 'In stock', q: tag });
  const [picked, setPicked] = useState({}); // pieces on the bill, kept even when the search moves on
  const [form, setForm] = useState({ customer: '', items: [], discount: '', oldWeight: '', oldPurity: '22K', oldGoldValue: '', oldGoldId: '', schemeId: '', paid: '', mode: 'UPI', pan: '', form97: false });
  const [quote, setQuote] = useState(null);
  const [problem, setProblem] = useState('');
  const [openGold] = useData(form.customer ? `/old-gold/open/${form.customer}` : null);
  const [schemes] = useData(form.customer ? '/schemes' : null, { customer: form.customer });
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const body = {
    customer: form.customer, items: form.items, discount: num(form.discount),
    ...(form.oldGoldId ? { oldGoldId: form.oldGoldId } : { oldGoldValue: num(form.oldGoldValue), oldGold: { weight: num(form.oldWeight), purity: form.oldPurity } }),
    schemeId: form.schemeId || undefined, pan: form.pan.trim() || undefined, form97: form.form97 || undefined,
    payments: num(form.paid) ? [{ mode: form.mode, amount: num(form.paid) }] : [],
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
  const estimate = async () => {
    const data = await send('post', '/estimates', body, 'Estimate saved');
    if (data) onClose();
  };
  const activeSchemes = (schemes?.schemes || []).filter((s) => s.status === 'Active' && s.value > 0);
  const large = quote && quote.taxable + quote.gst > 200000;

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="field-label" htmlFor="b-customer">Customer</label>
          <select id="b-customer" className="field" value={form.customer} onChange={(e) => setForm((f) => ({ ...f, customer: e.target.value, oldGoldId: '', schemeId: '' }))}>
            <option value="">Choose…</option>
            {customers?.customers.map((c) => <option key={c._id} value={c._id}>{c.name} · {c.phone}</option>)}
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="b-item">Add a piece by tag</label>
          <input className="field mb-2" placeholder="Scan a tag, or search name or HUID" aria-label="Find a piece" value={tag} onChange={(e) => setTag(e.target.value)} />
          <select id="b-item" className="field" value="" onChange={(e) => {
            const piece = stock?.items.find((i) => i._id === e.target.value);
            if (!piece) return;
            setPicked((p) => ({ ...p, [piece._id]: piece }));
            setForm((f) => ({ ...f, items: [...f.items, piece._id] }));
            setTag('');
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
              <span>{picked[idOf]?.tag} · {picked[idOf]?.name} · {grams(picked[idOf]?.netWt)}{line && <span className="text-dusk"> · metal {rupees(line.metalValue)}, making {rupees(line.making)}{line.stoneCharge ? `, stones ${rupees(line.stoneCharge)}` : ''}</span>}</span>
              <span className="flex items-center gap-2">{line && <span className="num">{rupees(line.amount)}</span>}
                <button type="button" aria-label="Remove piece" className="cursor-pointer" onClick={() => setForm((f) => ({ ...f, items: f.items.filter((i) => i !== idOf) }))}><LuX /></button></span>
            </li>
          );
        })}
      </ul>
      <div className="grid sm:grid-cols-3 gap-3">
        <div><label className="field-label" htmlFor="b-discount">Discount (₹)</label><input id="b-discount" type="number" min="0" step="any" className="field" value={form.discount} onChange={set('discount')} /></div>
        {openGold?.purchases.length > 0 && (
          <div><label className="field-label" htmlFor="b-og">Old gold already recorded</label>
            <select id="b-og" className="field" value={form.oldGoldId} onChange={set('oldGoldId')}>
              <option value="">None</option>
              {openGold.purchases.map((p) => <option key={p._id} value={p._id}>{p.number} · {rupees(p.value)}</option>)}
            </select></div>
        )}
        {!form.oldGoldId && !staff && <>
          <div><label className="field-label" htmlFor="b-ow">Old gold weight (g)</label><input id="b-ow" type="number" min="0" step="any" className="field" value={form.oldWeight} onChange={set('oldWeight')} /></div>
          <div><label className="field-label" htmlFor="b-purity">Old gold purity</label><select id="b-purity" className="field" value={form.oldPurity} onChange={set('oldPurity')}>{['24K', '22K', '18K'].map((p) => <option key={p}>{p}</option>)}</select></div>
          <div><label className="field-label" htmlFor="b-ov">Old gold value (₹)</label><input id="b-ov" type="number" min="0" step="any" className="field" value={form.oldGoldValue} onChange={set('oldGoldValue')} /></div>
        </>}
        {activeSchemes.length > 0 && (
          <div><label className="field-label" htmlFor="b-scheme">Savings scheme</label>
            <select id="b-scheme" className="field" value={form.schemeId} onChange={set('schemeId')}>
              <option value="">Not used</option>
              {activeSchemes.map((s) => <option key={s._id} value={s._id}>{s.number} · {rupees(s.value)}</option>)}
            </select></div>
        )}
        <div><label className="field-label" htmlFor="b-paid">Amount paid now (₹)</label><input id="b-paid" type="number" min="0" step="any" className="field" value={form.paid} onChange={set('paid')} /></div>
        <div><label className="field-label" htmlFor="b-mode">Paid by</label><select id="b-mode" className="field" value={form.mode} onChange={set('mode')}>{MODES.map((m) => <option key={m}>{m}</option>)}</select></div>
        {(large || form.pan || /PAN/.test(problem)) && <>
          <div><label className="field-label" htmlFor="b-pan">Buyer&apos;s PAN</label><input id="b-pan" className="field uppercase" maxLength={10} value={form.pan} onChange={set('pan')} /></div>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={form.form97} onChange={(e) => setForm((f) => ({ ...f, form97: e.target.checked }))} /> Form 97 taken (no PAN)</label>
        </>}
      </div>
      {staff && !form.oldGoldId && <p className="text-[11px] text-dusk">Taking old gold in exchange? Record it under Buying first, then choose it here.</p>}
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
        <button type="button" className="btn" disabled={!quote || !form.customer} onClick={estimate}>Save as estimate</button>
        <button type="button" className="btn btn-primary" disabled={!quote || !form.customer} onClick={save}>Save bill</button>
      </div>
    </div>
  );
};

/** Name, address and GSTIN of the shop, printed on every invoice and estimate. */
const ShopHeader = ({ shop, title }) => {
  const company = useCompanyName();
  return (
    <div className="text-center">
      <p className="font-display text-lg text-beam">{shop?.name || company}</p>
      {shop?.address && <p className="text-dusk">{shop.address}</p>}
      <p className="text-dusk">{[shop?.phone, shop?.gstin && `GSTIN ${shop.gstin}`].filter(Boolean).join(' · ')}</p>
      <p className="uppercase tracking-wide text-[11px] mt-1">{title}</p>
    </div>
  );
};

const Lines = ({ lines }) => (
  <table className="w-full">
    <thead><tr className="text-left text-dusk"><th>Piece</th><th>HSN</th><th>Net wt</th><th>Rate</th><th>Making</th><th>Stones</th><th className="text-right">Amount</th></tr></thead>
    <tbody>{lines.map((l, i) => (
      <tr key={l.tag || i} className="border-t border-white/10">
        <td className="py-1.5">{l.tag} {l.name}{l.purity && ` · ${l.purity}`}{l.huid && <span className="text-dusk"> · HUID {l.huid}</span>}{l.returned && <span className="text-alert"> · returned</span>}</td>
        <td>{l.hsn}</td><td>{l.netWt ? grams(l.netWt) : ''}</td><td>{l.rate ? rupees(l.rate) : ''}</td><td>{l.making ? rupees(l.making) : ''}</td><td>{l.stoneCharge ? rupees(l.stoneCharge) : ''}</td><td className="text-right">{rupees(l.amount)}</td>
      </tr>
    ))}</tbody>
  </table>
);

const Tax = ({ doc }) => (doc.igst > 0 ? <><dt>IGST {doc.gstRate}%</dt><dd className="text-right">{rupees(doc.igst)}</dd></>
  : doc.cgst > 0 ? <><dt>CGST {doc.gstRate / 2}%</dt><dd className="text-right">{rupees(doc.cgst)}</dd><dt>SGST {doc.gstRate / 2}%</dt><dd className="text-right">{rupees(doc.sgst)}</dd></>
    : <><dt>GST {doc.gstRate}%</dt><dd className="text-right">{rupees(doc.gst)}</dd></>);

/** The printable invoice, with payments and returns. */
const Invoice = ({ id, isAdmin, onClose, onCancelled, onChanged }) => {
  const [data, reload] = useData(`/bills/${id}`);
  const [shop] = useData('/shop');
  const [pay, setPay] = useState({ amount: '', mode: 'UPI' });
  const [back, setBack] = useState(null);
  const bill = data?.bill;
  if (!bill) return <p className="text-sm text-dusk">Loading…</p>;
  const cancel = async () => {
    if (!window.confirm(`Cancel ${bill.number}? Its pieces go back into stock.`)) return;
    if (await send('post', `/bills/${id}/cancel`, {}, 'Bill cancelled')) onCancelled();
  };
  const returnable = bill.lines.filter((l) => l.item && !l.returned);
  const takeBack = async (e) => {
    e.preventDefault();
    if (!back.items.length) return;
    if (await send('post', `/bills/${id}/return`, back, 'Return recorded')) { setBack(null); reload(); onChanged(); }
  };
  return (
    <div className="text-[13px]">
      <div id="invoice" className="space-y-3">
        <ShopHeader shop={shop?.shop} title="Tax invoice" />
        <div className="flex justify-between gap-3">
          <div><p className="text-beam text-base">{bill.number}{bill.status === 'Cancelled' && ' · CANCELLED'}</p><p className="text-dusk">{day(bill.date)}</p></div>
          <div className="text-right">
            <p className="text-beam">{bill.customer?.name}</p><p className="text-dusk">{bill.customer?.phone}</p>
            {bill.customer?.address && <p className="text-dusk">{bill.customer.address}</p>}
            {bill.customer?.gstin && <p className="text-dusk">GSTIN {bill.customer.gstin}</p>}
            {bill.pan && <p className="text-dusk">PAN {bill.pan}</p>}
          </div>
        </div>
        <Lines lines={bill.lines} />
        <dl className="grid grid-cols-2 gap-y-1 ml-auto max-w-xs num">
          <dt>Subtotal</dt><dd className="text-right">{rupees(bill.subtotal)}</dd>
          {bill.discount > 0 && <><dt>Discount</dt><dd className="text-right">−{rupees(bill.discount)}</dd></>}
          <dt>Taxable value</dt><dd className="text-right">{rupees(bill.taxable)}</dd>
          <Tax doc={bill} />
          {bill.oldGoldValue > 0 && <><dt>Old gold {bill.oldGold?.weight ? grams(bill.oldGold.weight) : ''}</dt><dd className="text-right">−{rupees(bill.oldGoldValue)}</dd></>}
          <dt className="text-beam">Total</dt><dd className="text-right text-beam">{rupees(bill.total)}</dd>
          <dt>Paid {[...new Set(bill.payments.map((p) => p.mode))].join(', ')}</dt><dd className="text-right">{rupees(bill.paid)}</dd>
          {bill.returned > 0 && <><dt>Returned</dt><dd className="text-right">{rupees(bill.returned)}</dd></>}
          <dt>Balance</dt><dd className="text-right">{rupees(bill.balance)}</dd>
        </dl>
      </div>
      {bill.status === 'Active' && bill.balance > 0 && (
        <form className="flex flex-wrap justify-end gap-2 mt-4 no-print" onSubmit={async (e) => {
          e.preventDefault();
          if (await send('post', `/bills/${id}/payments`, pay, 'Payment recorded')) { setPay((p) => ({ ...p, amount: '' })); reload(); onChanged(); }
        }}>
          <input type="number" min="0.01" step="any" required className="field !w-40" placeholder="Amount received" aria-label="Amount received" value={pay.amount} onChange={(e) => setPay((p) => ({ ...p, amount: e.target.value }))} />
          <select className="field !w-36" aria-label="Paid by" value={pay.mode} onChange={(e) => setPay((p) => ({ ...p, mode: e.target.value }))}>{MODES.map((m) => <option key={m}>{m}</option>)}</select>
          <button type="submit" className="btn">Take payment</button>
        </form>
      )}
      {back && (
        <form className="panel-sunken rounded-lg p-3 mt-4 space-y-2 no-print" onSubmit={takeBack}>
          <p className="text-beam">Which pieces came back?</p>
          {returnable.map((l) => (
            <label key={l.tag} className="flex items-center gap-2"><input type="checkbox" checked={back.items.includes(l.item)}
              onChange={(e) => setBack((b) => ({ ...b, items: e.target.checked ? [...b.items, l.item] : b.items.filter((i) => i !== l.item) }))} /> {l.tag} {l.name}</label>
          ))}
          <div className="flex flex-wrap gap-2">
            <select className="field !w-40" aria-label="Refund by" value={back.refundMode} onChange={(e) => setBack((b) => ({ ...b, refundMode: e.target.value }))}>{MODES.map((m) => <option key={m}>{m}</option>)}</select>
            <input className="field !w-64" placeholder="Reason" aria-label="Reason" value={back.reason} onChange={(e) => setBack((b) => ({ ...b, reason: e.target.value }))} />
            <button type="submit" className="btn btn-danger" disabled={!back.items.length}>Record return</button>
          </div>
        </form>
      )}
      <div className="flex flex-wrap justify-end gap-2 mt-4 no-print">
        {isAdmin && bill.status === 'Active' && returnable.length > 0 && !back && <button type="button" className="btn" onClick={() => setBack({ items: [], refundMode: 'Bank transfer', reason: '' })}>Return pieces</button>}
        {isAdmin && bill.status === 'Active' && !bill.returned && <button type="button" className="btn btn-danger" onClick={cancel}>Cancel bill</button>}
        <button type="button" className="btn" onClick={onClose}>Close</button>
        <button type="button" className="btn btn-primary" onClick={() => window.print()}><LuPrinter /> Print</button>
      </div>
    </div>
  );
};

const Estimate = ({ estimate, onClose }) => {
  const [shop] = useData('/shop');
  return (
    <div className="text-[13px]">
      <div id="invoice" className="space-y-3">
        <ShopHeader shop={shop?.shop} title="Estimate, not a bill" />
        <div className="flex justify-between gap-3">
          <div><p className="text-beam text-base">{estimate.number}</p><p className="text-dusk">{day(estimate.date)}</p></div>
          <div className="text-right"><p className="text-beam">{estimate.customer?.name}</p><p className="text-dusk">{estimate.customer?.phone}</p></div>
        </div>
        <Lines lines={estimate.lines} />
        <dl className="grid grid-cols-2 gap-y-1 ml-auto max-w-xs num">
          <dt>Subtotal</dt><dd className="text-right">{rupees(estimate.subtotal)}</dd>
          {estimate.discount > 0 && <><dt>Discount</dt><dd className="text-right">−{rupees(estimate.discount)}</dd></>}
          <dt>GST {estimate.gstRate}%</dt><dd className="text-right">{rupees(estimate.gst)}</dd>
          <dt className="text-beam">Total</dt><dd className="text-right text-beam">{rupees(estimate.total)}</dd>
        </dl>
        <p className="text-dusk">Prices follow the metal rate of the day of purchase.</p>
      </div>
      <div className="flex justify-end gap-2 mt-4 no-print">
        <button type="button" className="btn" onClick={onClose}>Close</button>
        <button type="button" className="btn btn-primary" onClick={() => window.print()}><LuPrinter /> Print</button>
      </div>
    </div>
  );
};

const CreditNote = ({ note, onClose }) => {
  const [shop] = useData('/shop');
  return (
    <div className="text-[13px]">
      <div id="invoice" className="space-y-3">
        <ShopHeader shop={shop?.shop} title="Credit note" />
        <div className="flex justify-between gap-3">
          <div><p className="text-beam text-base">{note.number}</p><p className="text-dusk">{day(note.date)}</p><p className="text-dusk">Against {note.billNumber}</p></div>
          <div className="text-right"><p className="text-beam">{note.customer?.name}</p><p className="text-dusk">{note.customer?.phone}</p></div>
        </div>
        <Lines lines={note.lines.map((l) => ({ ...l, returned: false }))} />
        <dl className="grid grid-cols-2 gap-y-1 ml-auto max-w-xs num">
          <dt>Taxable value</dt><dd className="text-right">{rupees(note.taxable)}</dd>
          <Tax doc={note} />
          <dt className="text-beam">Credit</dt><dd className="text-right text-beam">{rupees(note.total)}</dd>
          {note.bonusKept > 0 && <><dt>Scheme bonus held back</dt><dd className="text-right">−{rupees(note.bonusKept)}</dd></>}
          <dt>Refunded{note.refund > 0 && ` by ${note.refundMode}`}</dt><dd className="text-right">{rupees(note.refund)}</dd>
        </dl>
        {note.reason && <p className="text-dusk">Reason: {note.reason}</p>}
      </div>
      <div className="flex justify-end gap-2 mt-4 no-print">
        <button type="button" className="btn" onClick={onClose}>Close</button>
        <button type="button" className="btn btn-primary" onClick={() => window.print()}><LuPrinter /> Print</button>
      </div>
    </div>
  );
};

const SHOP_FIELDS = [['name', 'Shop name'], ['phone', 'Phone'], ['gstin', 'GSTIN'], ['address', 'Address', 'textarea']];

const Billing = () => {
  const { user } = useContext(UserContext);
  const isAdmin = user?.role === 'admin';
  const manager = user?.role !== 'member';
  const [tab, setTab] = useState('Bills');
  const [q, setQ] = useState('');
  const [data, reload] = useData('/bills', { q });
  const [estimates, reloadEstimates] = useData(tab === 'Estimates' ? '/estimates' : null);
  const [returns] = useData(tab === 'Returns' ? '/returns' : null);
  const [shop, reloadShop] = useData('/shop');
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState(null);
  const [offer, setOffer] = useState(null);
  const [note, setNote] = useState(null);
  const [editingShop, setEditingShop] = useState(null);
  const saveShop = async (form) => {
    const ok = await send('put', '/shop', form, 'Shop details saved');
    if (ok) reloadShop();
    return ok;
  };

  return (
    <Page menu="Billing" title="Billing" icon={<LuReceiptIndianRupee />}
      action={<>
        {isAdmin && <button type="button" className="btn" onClick={() => setEditingShop(shop?.shop || {})}>Shop details</button>}
        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}><LuPlus /> New bill</button>
      </>}>
      <Tabs tabs={['Bills', 'Estimates', manager && 'Returns']} value={tab} onChange={setTab} />
      {tab === 'Bills' && <>
        <input className="field !w-72 mt-4" placeholder="Find by bill number, e.g. INV/26-27/00012" aria-label="Find a bill" value={q} onChange={(e) => setQ(e.target.value)} />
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
      </>}
      {tab === 'Estimates' && (
        <Table head={['Estimate', 'Date', 'Customer', 'Total', '']} empty={estimates && !estimates.estimates.length ? 'No estimates yet.' : ''}>
          {estimates?.estimates.map((e) => (
            <tr key={e._id}><Cell className="num text-beam">{e.number}</Cell><Cell>{day(e.date)}</Cell><Cell>{e.customer?.name}</Cell><Cell className="num">{rupees(e.total)}</Cell>
              <Cell className="text-right"><button type="button" className="btn btn-sm" onClick={() => setOffer(e)}>Open</button></Cell></tr>
          ))}
        </Table>
      )}
      {tab === 'Returns' && (
        <Table head={['Credit note', 'Date', 'Against', 'Customer', 'Value', 'Refunded', 'Reason', '']} empty={returns && !returns.returns.length ? 'No returns.' : ''}>
          {returns?.returns.map((r) => (
            <tr key={r._id}><Cell className="num text-beam">{r.number}</Cell><Cell>{day(r.date)}</Cell><Cell>{r.billNumber}</Cell><Cell>{r.customer?.name}</Cell>
              <Cell className="num">{rupees(r.total)}</Cell><Cell className="num">{rupees(r.refund)}{r.refund > 0 && ` · ${r.refundMode}`}</Cell><Cell>{r.reason}</Cell>
              <Cell className="text-right"><button type="button" className="btn btn-sm" onClick={() => setNote(r)}>Open</button></Cell></tr>
          ))}
        </Table>
      )}
      <Modal isOpen={creating} onClose={() => setCreating(false)} title="New bill">
        {creating && <NewBill onClose={() => { setCreating(false); reloadEstimates(); }} onSaved={(bill) => { setCreating(false); setOpen(bill._id); reload(); }} />}
      </Modal>
      <Modal isOpen={Boolean(open)} onClose={() => setOpen(null)} title="Invoice">
        {open && <Invoice id={open} isAdmin={isAdmin} onClose={() => setOpen(null)} onCancelled={() => { setOpen(null); reload(); }} onChanged={reload} />}
      </Modal>
      <Modal isOpen={Boolean(offer)} onClose={() => setOffer(null)} title="Estimate">
        {offer && <Estimate estimate={offer} onClose={() => setOffer(null)} />}
      </Modal>
      <Modal isOpen={Boolean(note)} onClose={() => setNote(null)} title="Credit note">
        {note && <CreditNote note={note} onClose={() => setNote(null)} />}
      </Modal>
      <FormModal open={editingShop} title="Shop details" fields={SHOP_FIELDS} onClose={() => setEditingShop(null)} onSave={saveShop} />
    </Page>
  );
};

export default Billing;
