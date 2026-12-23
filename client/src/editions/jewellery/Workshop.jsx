import React, { useContext, useState } from 'react';
import { LuHammer, LuPlus } from 'react-icons/lu';
import { UserContext } from '../../context/userContext';
import { useData, send, rupees, grams, day, todayKey } from './shared';
import { Page, Table, Cell, FormModal } from './ui';

/** Job cards for orders and repairs, and the gold each karigar is holding. */
const Workshop = () => {
  const { user } = useContext(UserContext);
  const manager = user?.role !== 'member';
  const [jobs, reloadJobs] = useData('/jobs');
  const [people, reloadKarigars] = useData('/karigars');
  const [customers] = useData('/customers');
  const [options] = useData('/options');
  const [job, setJob] = useState(null);
  const [gold, setGold] = useState(null);
  const [karigar, setKarigar] = useState(null);
  const [ledger, setLedger] = useState('');
  const [entries, reloadEntries] = useData(ledger ? `/karigars/${ledger}/entries` : null);

  const karigarOptions = (people?.karigars || []).map((k) => [k._id, k.name]);
  const jobFields = [
    ['type', 'Type', 'select', options?.jobTypes || []], ['customer', 'Customer', 'select', (customers?.customers || []).map((c) => [c._id, `${c.name} · ${c.phone}`])],
    ['purity', 'Purity', 'select', options ? [...options.purities.gold, ...options.purities.silver] : []], ['estWeight', 'Estimated weight (g)', 'number'],
    ['estimate', 'Estimate (₹)', 'number'], ['advance', 'Advance taken (₹)', 'number'], ['dueDate', 'Promised date', 'date'], ['karigar', 'Karigar', 'select', karigarOptions],
    ['description', 'What is to be done', 'textarea'],
  ];
  const saveJob = async (form) => {
    const ok = await send(form._id ? 'put' : 'post', form._id ? `/jobs/${form._id}` : '/jobs', form, 'Job card saved');
    if (ok) reloadJobs();
    return ok;
  };
  const move = async (id, status) => { if (await send('put', `/jobs/${id}`, { status }, `Marked ${status.toLowerCase()}`)) reloadJobs(); };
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

  return (
    <Page menu="Workshop" title="Workshop" icon={<LuHammer />}
      action={<button type="button" className="btn btn-primary" onClick={() => setJob({ type: 'Custom order', purity: '22K' })}><LuPlus /> New job card</button>}>
      <Table head={['Job', 'Customer', 'Work', 'Estimate / advance', 'Karigar', 'Promised', 'Status', '']} empty={jobs && !jobs.jobs.length ? 'No job cards yet.' : ''}>
        {jobs?.jobs.map((j) => (
          <tr key={j._id}>
            <Cell className="num text-beam">{j.number}<br /><span className="text-dusk text-[11px]">{j.type}</span></Cell><Cell>{j.customer?.name}</Cell>
            <Cell>{j.description}<br /><span className="text-dusk text-[11px]">{j.purity} {j.estWeight ? grams(j.estWeight) : ''}</span></Cell>
            <Cell className="num">{rupees(j.estimate)} / {rupees(j.advance)}</Cell><Cell>{j.karigar?.name}</Cell>
            <Cell className={j.dueDate < todayKey() && !['Delivered', 'Cancelled'].includes(j.status) ? 'text-alert' : ''}>{day(j.dueDate)}</Cell>
            <Cell><select className="field !w-36 py-1 text-xs" aria-label={`Status of ${j.number}`} value={j.status} onChange={(e) => move(j._id, e.target.value)}>{(options?.jobStatuses || [j.status]).map((s) => <option key={s}>{s}</option>)}</select></Cell>
            <Cell><button type="button" className="btn btn-sm" onClick={() => setJob({ ...j, customer: j.customer?._id, karigar: j.karigar?._id })}>Edit</button></Cell>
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
      <FormModal open={gold} title="Record gold" onClose={() => setGold(null)} onSave={saveGold}
        fields={[['karigar', 'Karigar', 'select', karigarOptions], ['type', 'Entry', 'select', [['Issue', 'Issued to karigar'], ['Receive', 'Received back'], ['Wastage', 'Wastage']]], ['weight', 'Weight (g)', 'number'], ['purity', 'Purity', 'select', options?.purities.gold || []], ['date', 'Date', 'date'], ['note', 'Note']]} />
      <FormModal open={karigar} title="Add karigar" fields={[['name', 'Name'], ['phone', 'Mobile number', 'tel']]} onClose={() => setKarigar(null)} onSave={saveKarigar} />
    </Page>
  );
};

export default Workshop;
