import React, { useContext, useState } from 'react';
import { LuContact, LuPlus, LuSparkles } from 'react-icons/lu';
import { UserContext } from '../../context/userContext';
import toast from 'react-hot-toast';
import Modal from '../../components/layouts/Modal';
import { useData, send, rupees, day, todayKey } from './shared';
import { Page, Table, Cell, Tabs, FormModal } from './ui';

export const CUSTOMER_FIELDS = [
  ['name', 'Name'], ['phone', 'Mobile number', 'tel'], ['birthday', 'Birthday', 'date'], ['anniversary', 'Anniversary', 'date'],
  ['ringSize', 'Ring size'], ['bangleSize', 'Bangle size'], ['gstin', 'GSTIN (if a business)'], ['address', 'Address'], ['notes', 'Notes', 'textarea'],
];

/** A message a person writes (or drafts with the assistant), reads and sends. */
const Compose = ({ people, manager, onClose }) => {
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const draft = async () => {
    setBusy(true);
    const data = await send('post', '/ai/message', { customer: people[0]._id, note: words });
    if (data) setWords(data.text);
    setBusy(false);
  };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    const data = await send('post', '/messages', { customers: people.map((p) => p._id), text: words });
    setBusy(false);
    if (!data) return;
    const summary = `${data.sent} sent${data.skipped ? `, ${data.skipped} already messaged today` : ''}${data.failed ? `, ${data.failed} could not be sent` : ''}`;
    toast.success(summary);
    onClose();
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-[13px] text-dusk">To {people.map((p) => p.name).join(', ')}. {people.length > 1 && 'Write {name} where each name should go.'}</p>
      <textarea rows={5} className="field" aria-label="Message" required maxLength={1000} value={words} onChange={(e) => setWords(e.target.value)} />
      <div className="flex justify-end gap-2">
        {manager && people.length === 1 && <button type="button" className="btn" disabled={busy} onClick={draft}><LuSparkles /> Draft it</button>}
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy || !words.trim()}>Send on WhatsApp</button>
      </div>
    </form>
  );
};

const History = ({ id }) => {
  const [data] = useData(`/customers/${id}/history`);
  if (!data) return <p className="text-sm text-dusk">Loading…</p>;
  const rows = [
    ...data.bills.map((b) => [b.date, 'Bill', b.number, rupees(b.total), b.status === 'Cancelled' ? 'Cancelled' : b.balance ? `${rupees(b.balance)} due` : 'Paid']),
    ...data.returns.map((r) => [r.date, 'Return', r.number, rupees(r.total), r.billNumber]),
    ...data.jobs.map((j) => [j.dueDate, j.type, j.number, rupees(j.estimate), j.status]),
    ...data.estimates.map((e) => [e.date, 'Estimate', e.number, rupees(e.total), '']),
    ...data.schemes.map((s) => [s.startDate, 'Scheme', s.number, rupees(s.monthly), s.status]),
    ...data.oldGold.map((o) => [o.date, 'Old gold', o.number, rupees(o.value), o.settlement]),
  ].sort((a, b) => b[0].localeCompare(a[0]));
  return (
    <div>
      {data.spent !== undefined && <p className="text-[13px] text-beam">Bought {rupees(data.spent)} in all.</p>}
      <Table head={['Date', 'What', 'Number', 'Amount', '']} empty={!rows.length ? 'Nothing yet.' : ''}>
        {rows.map((r) => <tr key={r[2]}><Cell>{day(r[0])}</Cell><Cell>{r[1]}</Cell><Cell>{r[2]}</Cell><Cell className="num">{r[3]}</Cell><Cell>{r[4]}</Cell></tr>)}
      </Table>
    </div>
  );
};

const Customers = () => {
  const { user } = useContext(UserContext);
  const manager = user?.role !== 'member';
  const [tab, setTab] = useState('Customers');
  const [q, setQ] = useState('');
  const [data, reload] = useData('/customers', { q });
  const [enquiries, reloadEnquiries] = useData(tab === 'Enquiries' ? '/enquiries' : null);
  const [season] = useData(tab === 'Season invites' ? '/messages/season' : null);
  const [options] = useData('/options');
  const [editing, setEditing] = useState(null);
  const [enquiry, setEnquiry] = useState(null);
  const [history, setHistory] = useState(null);
  const [writing, setWriting] = useState(null);
  const [picked, setPicked] = useState([]);
  const save = async (form) => {
    const ok = await send(form._id ? 'put' : 'post', form._id ? `/customers/${form._id}` : '/customers', form, 'Customer saved');
    if (ok) reload();
    return ok;
  };
  const saveEnquiry = async (form) => {
    const ok = await send(form._id ? 'put' : 'post', form._id ? `/enquiries/${form._id}` : '/enquiries', form, 'Enquiry saved');
    if (ok) reloadEnquiries();
    return ok;
  };
  const due = (e) => e.followUp && e.followUp <= todayKey() && !['Won', 'Lost'].includes(e.stage);

  return (
    <Page menu="Customers" title="Customers" icon={<LuContact />}
      action={tab === 'Enquiries'
        ? <button type="button" className="btn btn-primary" onClick={() => setEnquiry({ stage: 'New' })}><LuPlus /> New enquiry</button>
        : <button type="button" className="btn btn-primary" onClick={() => setEditing({})}><LuPlus /> New customer</button>}>
      <Tabs tabs={['Customers', 'Enquiries', manager && 'Season invites']} value={tab} onChange={setTab} />
      {tab === 'Customers' && <>
        <input className="field !w-72 mt-4" placeholder="Search name or mobile" aria-label="Search customers" value={q} onChange={(e) => setQ(e.target.value)} />
        <Table head={['Name', 'Mobile', 'Birthday', 'Anniversary', 'Ring / bangle', '']} empty={data && !data.customers.length ? 'No customers match.' : ''}>
          {data?.customers.map((c) => (
            <tr key={c._id}>
              <Cell className="text-beam">{c.name}</Cell><Cell>{c.phone}</Cell><Cell>{day(c.birthday)}</Cell><Cell>{day(c.anniversary)}</Cell>
              <Cell>{[c.ringSize, c.bangleSize].filter(Boolean).join(' / ')}</Cell>
              <Cell className="text-right whitespace-nowrap">
                <button type="button" className="btn btn-sm" onClick={() => setHistory(c)}>History</button>{' '}
                {manager && <><button type="button" className="btn btn-sm" onClick={() => setWriting([c])}>Message</button>{' '}</>}
                <button type="button" className="btn btn-sm" onClick={() => setEditing(c)}>Edit</button>
              </Cell>
            </tr>
          ))}
        </Table>
      </>}
      {tab === 'Enquiries' && (
        <Table head={['Who', 'Looking for', 'Budget', 'Occasion', 'Stage', 'Follow up', '']} empty={enquiries && !enquiries.enquiries.length ? 'No enquiries yet.' : ''}>
          {enquiries?.enquiries.map((e) => (
            <tr key={e._id}>
              <Cell className="text-beam">{e.name}<br /><span className="text-dusk text-[11px]">{e.phone}</span></Cell><Cell>{e.interest}</Cell><Cell className="num">{e.budget ? rupees(e.budget) : ''}</Cell>
              <Cell>{e.occasion}</Cell><Cell>{e.stage}</Cell><Cell className={due(e) ? 'text-alert' : ''}>{day(e.followUp)}</Cell>
              <Cell className="text-right"><button type="button" className="btn btn-sm" onClick={() => setEnquiry(e)}>Edit</button></Cell>
            </tr>
          ))}
        </Table>
      )}
      {tab === 'Season invites' && <>
        <p className="text-[13px] text-dusk mt-4">The biggest buyers of the last year. Tick who to invite; each gets at most one message a day.</p>
        <button type="button" className="btn btn-sm btn-primary mt-2" disabled={!picked.length} onClick={() => setWriting(picked)}>Write to {picked.length || ''}</button>
        <Table head={['', 'Customer', 'Mobile', 'Bought in a year', 'Last visit']} empty={season && !season.customers.length ? 'No buyers yet.' : ''}>
          {season?.customers.map((c) => (
            <tr key={c._id}>
              <Cell><input type="checkbox" aria-label={`Invite ${c.name}`} checked={picked.some((p) => p._id === c._id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, c] : p.filter((x) => x._id !== c._id)))} /></Cell>
              <Cell className="text-beam">{c.name}</Cell><Cell>{c.phone}</Cell><Cell className="num">{rupees(c.spent)}</Cell><Cell>{day(c.last)}</Cell>
            </tr>
          ))}
        </Table>
      </>}
      <FormModal open={editing} title={editing?._id ? 'Edit customer' : 'New customer'} fields={CUSTOMER_FIELDS} onClose={() => setEditing(null)} onSave={save} />
      <FormModal open={enquiry} title="Enquiry" onClose={() => setEnquiry(null)} onSave={saveEnquiry}
        fields={[['name', 'Name'], ['phone', 'Mobile number', 'tel'], ['interest', 'Looking for'], ['budget', 'Budget (₹)', 'number'], ['occasion', 'Occasion', 'select', options?.occasions || []],
          ['stage', 'Stage', 'select', options?.stages || []], ['followUp', 'Follow up on', 'date'], ['notes', 'Notes', 'textarea']]} />
      <Modal isOpen={Boolean(history)} onClose={() => setHistory(null)} title={history?.name || ''}>{history && <History id={history._id} />}</Modal>
      <Modal isOpen={Boolean(writing)} onClose={() => setWriting(null)} title="Message">{writing && <Compose people={writing} manager={manager} onClose={() => setWriting(null)} />}</Modal>
    </Page>
  );
};

export default Customers;
