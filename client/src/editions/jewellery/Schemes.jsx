import React, { useContext, useState } from 'react';
import { LuPiggyBank, LuPlus } from 'react-icons/lu';
import { UserContext } from '../../context/userContext';
import { useData, send, rupees, day, MODES } from './shared';
import { Page, Table, Cell, FormModal } from './ui';

/** Monthly gold savings schemes, spent on a bill at the end. */
const Schemes = () => {
  const { user } = useContext(UserContext);
  const [data, reload] = useData('/schemes');
  const [customers] = useData('/customers');
  const [joining, setJoining] = useState(null);
  const [paying, setPaying] = useState(null);
  const [closing, setClosing] = useState(null);
  const done = async (promise) => { const ok = await promise; if (ok) reload(); return ok; };

  return (
    <Page menu="Schemes" title="Savings schemes" icon={<LuPiggyBank />} note="Up to 11 monthly instalments. The bonus is earned when all are paid, and the total is used on a bill."
      action={<button type="button" className="btn btn-primary" onClick={() => setJoining({ months: 11 })}><LuPlus /> Join a customer</button>}>
      <Table head={['Scheme', 'Customer', 'Monthly', 'Paid', 'Can spend', 'Since', 'Status', '']} empty={data && !data.schemes.length ? 'No schemes yet.' : ''}>
        {data?.schemes.map((s) => (
          <tr key={s._id}>
            <Cell className="num text-beam">{s.number}</Cell><Cell>{s.customer?.name}<br /><span className="text-dusk text-[11px]">{s.customer?.phone}</span></Cell>
            <Cell className="num">{rupees(s.monthly)}</Cell><Cell className="num">{s.instalments.length} of {s.months}</Cell><Cell className="num">{rupees(s.value)}</Cell>
            <Cell>{day(s.startDate)}</Cell><Cell>{s.status}</Cell>
            <Cell className="text-right whitespace-nowrap">
              {s.status === 'Active' && s.instalments.length < s.months && <button type="button" className="btn btn-sm" onClick={() => setPaying(s)}>Take instalment</button>}{' '}
              {s.status === 'Active' && user?.role === 'admin' && <button type="button" className="btn btn-sm" onClick={() => setClosing(s)}>Close early</button>}
            </Cell>
          </tr>
        ))}
      </Table>
      <FormModal open={joining} title="Join a scheme" onClose={() => setJoining(null)} onSave={(form) => done(send('post', '/schemes', form, 'Scheme started'))}
        fields={[['customer', 'Customer', 'select', (customers?.customers || []).map((c) => [c._id, `${c.name} · ${c.phone}`])], ['monthly', 'Monthly amount (₹)', 'number'], ['months', 'Months (up to 11)', 'number'], ['bonus', 'Bonus at the end (₹)', 'number']]} />
      <FormModal open={paying && { mode: 'UPI' }} title={`Instalment of ${rupees(paying?.monthly)}`} saveLabel="Record" onClose={() => setPaying(null)}
        onSave={(form) => done(send('post', `/schemes/${paying._id}/pay`, form, 'Instalment recorded'))} fields={[['mode', 'Paid by', 'select', MODES]]} />
      <FormModal open={closing && { refundMode: 'Bank transfer' }} title={`Refund ${rupees(closing?.paid)} and close`} saveLabel="Close scheme" onClose={() => setClosing(null)}
        onSave={(form) => done(send('post', `/schemes/${closing._id}/close`, form, 'Scheme closed'))} fields={[['refundMode', 'Refund by', 'select', MODES]]} />
    </Page>
  );
};

export default Schemes;
