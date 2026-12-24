import React, { useContext, useState } from 'react';
import { LuHammer, LuPlus, LuSparkles } from 'react-icons/lu';
import { UserContext } from '../../context/userContext';
import { useData, send, rupees, grams, day, todayKey, MODES } from './shared';
import { Page, Table, Cell, FormModal } from './ui';

// Stones are typed one per line: name, count, carat.
const stonesText = (list = []) => list.map((s) => [s.name, s.count, s.carat].join(', ')).join('\n');
const stonesList = (words = '') => words.split('\n').map((l) => l.split(',').map((p) => p.trim())).filter((p) => p[0])
  .map(([name, count, carat]) => ({ name, count: Number(count) || 0, carat: Number(carat) || 0 }));

/** Job cards for orders and repairs, and the gold each karigar is holding. */
const Workshop = () => {
  const { user } = useContext(UserContext);
  const manager = user?.role !== 'member';
  const [jobs, reloadJobs] = useData('/jobs');
  const [people, reloadKarigars] = useData('/karigars');
  const [customers, reloadCustomers] = useData('/customers');
  const [options] = useData('/options');
  const [job, setJob] = useState(null);
  const [billing, setBilling] = useState(null);
  const [asking, setAsking] = useState(null);
  const [gold, setGold] = useState(null);
  const [karigar, setKarigar] = useState(null);
  const [ledger, setLedger] = useState('');
  const [entries, reloadEntries] = useData(ledger ? `/karigars/${ledger}/entries` : null);

  const karigarOptions = (people?.karigars || []).map((k) => [k._id, k.name]);
  const jobFields = [
    ['type', 'Type', 'select', options?.jobTypes || []], ['customer', 'Customer', 'select', (customers?.customers || []).map((c) => [c._id, `${c.name} · ${c.phone}`])],
    ['purity', 'Purity', 'select', options ? [...options.purities.gold, ...options.purities.silver] : []], ['estWeight', 'Estimated weight (g)', 'number'],
    ['estimate', 'Estimate (₹)', 'number'], ['advance', 'Advance taken (₹)', 'number'], ['advanceMode', 'Advance paid by', 'select', MODES],
    ['dueDate', 'Promised date', 'date'], ['karigar', 'Karigar', 'select', karigarOptions],
    ['description', 'What is to be done', 'textarea'], ['stonesText', 'Stones given (one per line: name, count, carat)', 'textarea'], ['photos', 'Photos', 'photos'],
  ];
  const saveJob = async (form) => {
    const body = { ...form, stones: stonesList(form.stonesText) };
    const ok = await send(form._id ? 'put' : 'post', form._id ? `/jobs/${form._id}` : '/jobs', body, 'Job card saved');
    if (ok) reloadJobs();
    return ok;
  };
  const move = async (job, status) => {
    const held = (job.advance || 0) - (job.refund?.amount || 0);
    if (status === 'Cancelled' && !window.confirm(`Cancel ${job.number}?${held > 0 ? ` Pay the advance of ${rupees(held)} back to the customer (${job.advanceMode || 'UPI'}).` : ''}`)) return;
    if (await send('put', `/jobs/${job._id}`, { status }, `Marked ${status.toLowerCase()}`)) reloadJobs();
  };
  const saveGold = async (form) => {
    const ok = await send('post', '/gold-entries', form, 'Gold recorded');
    if (ok) { reloadKarigars(); reloadEntries(); }
    return ok;
  };
  const saveKarigar = async (form) => {
    const ok = await send('post', '/karigars', form, 'Karigar added');
    if (ok) reloadKarigars();
    return ok;
  };
  const saveBill = async (form) => {
    const paid = Number(form.paid) || 0;
    const ok = await send('post', `/jobs/${billing._id}/bill`, { ...form, payments: paid ? [{ mode: form.mode, amount: paid }] : [] }, 'Bill made. Open it under Billing.');
    if (ok) {
      reloadJobs();
      if (ok.bill?.refundDue > 0) window.alert(`The advance is more than the bill. Pay ${rupees(ok.bill.refundDue)} back to the customer.`);
    }
    return ok;
  };
  /** The assistant turns a typed or dictated order into a card for checking; an unknown customer is added first. */
  const readOrder = async (form) => {
    const data = await send('post', '/ai/job-draft', { text: form.text });
    if (!data) return false;
    const { customerName, phone, ...draft } = data.draft;
    let customer = customers?.customers.find((c) => phone && c.phone === phone)?._id;
    if (!customer && customerName && phone && window.confirm(`Add ${customerName} (${phone}) as a new customer?`)) {
      customer = (await send('post', '/customers', { name: customerName, phone }, 'Customer added'))?.customer._id;
      reloadCustomers();
    }
    setJob({ ...draft, customer, advance: draft.advance || '', estWeight: draft.estWeight || '' });
    return true;
  };

  const billFields = billing?.type === 'Repair'
    ? [['amount', 'Labour charge (₹), before GST', 'number'], ['paid', 'Paid now (₹)', 'number'], ['mode', 'Paid by', 'select', MODES]]
    : [['netWt', 'Finished net weight (g)', 'number'], ['making', 'Making charge (₹)', 'number'], ['stoneCharge', 'Stone charge (₹)', 'number'],
      ['paid', 'Paid now (₹)', 'number'], ['mode', 'Paid by', 'select', MODES], ['pan', 'Buyer PAN (above ₹2,00,000)']];

  return (
    <Page menu="Workshop" title="Workshop" icon={<LuHammer />}
      action={<>
        {manager && <button type="button" className="btn" onClick={() => setAsking({})}><LuSparkles /> Order from words</button>}
        <button type="button" className="btn btn-primary" onClick={() => setJob({ type: 'Custom order', purity: '22K', advanceMode: 'UPI' })}><LuPlus /> New job card</button>
      </>}>
      <Table head={['Job', 'Customer', 'Work', 'Estimate / advance', 'Karigar', 'Promised', 'Status', '']} empty={jobs && !jobs.jobs.length ? 'No job cards yet.' : ''}>
        {jobs?.jobs.map((j) => (
          <tr key={j._id}>
            <Cell className="num text-beam">{j.number}<br /><span className="text-dusk text-[11px]">{j.type}</span></Cell><Cell>{j.customer?.name}</Cell>
            <Cell>{j.description}<br /><span className="text-dusk text-[11px]">{j.purity} {j.estWeight ? grams(j.estWeight) : ''}</span>
              {j.photos?.length > 0 && <span className="flex gap-1 mt-1">{j.photos.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer"><img src={url} alt="Job" className="size-10 rounded object-cover" /></a>)}</span>}
            </Cell>
            <Cell className="num">{rupees(j.estimate)} / {rupees(j.advance)}{j.refund?.amount > 0 && <p className="text-[11px] text-dusk">{rupees(j.refund.amount)} paid back ({j.refund.mode})</p>}</Cell><Cell>{j.karigar?.name}</Cell>
            <Cell className={j.dueDate < todayKey() && !['Delivered', 'Cancelled'].includes(j.status) ? 'text-alert' : ''}>{day(j.dueDate)}</Cell>
            <Cell>
              <select className="field !w-36 py-1 text-xs" aria-label={`Status of ${j.number}`} value={j.status} disabled={Boolean(j.bill) || j.status === 'Cancelled'} onChange={(e) => move(j, e.target.value)}>{(options?.jobStatuses || [j.status]).map((s) => <option key={s}>{s}</option>)}</select>
              {j.readyToldAt && <p className="text-[11px] text-dusk mt-1">Customer told it is ready</p>}
            </Cell>
            <Cell className="whitespace-nowrap text-right">
              {j.bill ? <span className="chip chip-done">Billed</span> : j.status !== 'Cancelled' && <>
                <button type="button" className="btn btn-sm" onClick={() => setJob({ ...j, customer: j.customer?._id, karigar: j.karigar?._id, stonesText: stonesText(j.stones) })}>Edit</button>{' '}
                <button type="button" className="btn btn-sm" onClick={() => setBilling(j)}>Make bill</button>
              </>}
            </Cell>
          </tr>
        ))}
      </Table>

      {manager && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 mt-7">
            <h3 className="font-display text-lg text-beam">Karigar gold account (fine gold)</h3>
            <div className="flex gap-2">
              <button type="button" className="btn btn-sm" onClick={() => setKarigar({})}>Add karigar</button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setGold({ type: 'Issue', purity: '22K', date: todayKey(), karigar: ledger })}>Record gold</button>
            </div>
          </div>
          <Table head={['Karigar', 'Issued', 'Received', 'Wastage', 'Still with them', '']}>
            {people?.karigars.map((k) => (
              <tr key={k._id}>
                <Cell className="text-beam">{k.name}</Cell><Cell>{grams(k.issued)}</Cell><Cell>{grams(k.received)}</Cell><Cell>{grams(k.wastage)}</Cell><Cell className="num text-pending">{grams(k.balance)}</Cell>
                <Cell className="text-right"><button type="button" className="btn btn-sm" onClick={() => setLedger(ledger === k._id ? '' : k._id)}>{ledger === k._id ? 'Hide' : 'History'}</button></Cell>
              </tr>
            ))}
          </Table>
          {ledger && (
            <Table head={['Date', 'Entry', 'Weight', 'Fine gold', 'Job', 'Note']}>
              {entries?.entries.map((e) => <tr key={e._id}><Cell>{day(e.date)}</Cell><Cell>{e.type}</Cell><Cell>{grams(e.weight)} {e.purity}</Cell><Cell>{grams(e.fine)}</Cell><Cell>{e.job?.number}</Cell><Cell>{e.note}</Cell></tr>)}
            </Table>
          )}
        </>
      )}

      <FormModal open={job} title={job?._id ? `Job card ${job.number}` : 'New job card'} fields={jobFields} onClose={() => setJob(null)} onSave={saveJob} />
      <FormModal open={billing && { mode: 'UPI' }} title={`Bill for ${billing?.number}`} fields={billFields} onClose={() => setBilling(null)} onSave={saveBill} saveLabel="Make bill" />
      <FormModal open={asking} title="Order from words" saveLabel="Read it" onClose={() => setAsking(null)} onSave={readOrder}
        fields={[['text', 'Type it, or use your keyboard’s microphone: who, mobile, what, by when, advance', 'textarea']]} />
      <FormModal open={gold} title="Record gold" onClose={() => setGold(null)} onSave={saveGold}
        fields={[['karigar', 'Karigar', 'select', karigarOptions], ['type', 'Entry', 'select', [['Issue', 'Issued to karigar'], ['Receive', 'Received back'], ['Wastage', 'Wastage']]], ['weight', 'Weight (g)', 'number'], ['purity', 'Purity', 'select', options?.purities.gold || []], ['date', 'Date', 'date'], ['note', 'Note']]} />
      <FormModal open={karigar} title="Add karigar" fields={[['name', 'Name'], ['phone', 'Mobile number', 'tel']]} onClose={() => setKarigar(null)} onSave={saveKarigar} />
    </Page>
  );
};

export default Workshop;
