import React, { useState } from 'react';
import { LuContact, LuPlus } from 'react-icons/lu';
import { useData, send, day } from './shared';
import { Page, Table, Cell, FormModal } from './ui';

export const CUSTOMER_FIELDS = [
  ['name', 'Name'], ['phone', 'Mobile number', 'tel'], ['birthday', 'Birthday', 'date'], ['anniversary', 'Anniversary', 'date'],
  ['ringSize', 'Ring size'], ['bangleSize', 'Bangle size'], ['gstin', 'GSTIN (if a business)'], ['address', 'Address'], ['notes', 'Notes', 'textarea'],
];

const Customers = () => {
  const [q, setQ] = useState('');
  const [data, reload] = useData('/customers', { q });
  const [editing, setEditing] = useState(null);
  const save = async (form) => {
    const ok = await send(form._id ? 'put' : 'post', form._id ? `/customers/${form._id}` : '/customers', form, 'Customer saved');
    if (ok) reload();
    return ok;
  };

  return (
    <Page menu="Customers" title="Customers" icon={<LuContact />}
      action={<button type="button" className="btn btn-primary" onClick={() => setEditing({})}><LuPlus /> New customer</button>}>
      <input className="field !w-72 mt-4" placeholder="Search name or mobile" aria-label="Search customers" value={q} onChange={(e) => setQ(e.target.value)} />
      <Table head={['Name', 'Mobile', 'Birthday', 'Anniversary', 'Ring / bangle', '']} empty={data && !data.customers.length ? 'No customers match.' : ''}>
        {data?.customers.map((c) => (
          <tr key={c._id}>
            <Cell className="text-beam">{c.name}</Cell><Cell>{c.phone}</Cell><Cell>{day(c.birthday)}</Cell><Cell>{day(c.anniversary)}</Cell>
            <Cell>{[c.ringSize, c.bangleSize].filter(Boolean).join(' / ')}</Cell>
            <Cell className="text-right"><button type="button" className="btn btn-sm" onClick={() => setEditing(c)}>Edit</button></Cell>
          </tr>
        ))}
      </Table>
      <FormModal open={editing} title={editing?._id ? 'Edit customer' : 'New customer'} fields={CUSTOMER_FIELDS} onClose={() => setEditing(null)} onSave={save} />
    </Page>
  );
};

export default Customers;
