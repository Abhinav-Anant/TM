import React, { useContext, useState } from 'react';
import { LuPackage, LuPlus } from 'react-icons/lu';
import { UserContext } from '../../context/userContext';
import { useData, send, rupees, grams } from './shared';
import { Page, Table, Cell, FormModal } from './ui';

const MAKING = [['perGram', '₹ per gram'], ['percent', '% of metal value'], ['flat', 'Fixed ₹']];
const makingText = (i) => (i.makingType === 'percent' ? `${i.making}%` : i.makingType === 'perGram' ? `${rupees(i.making)}/g` : rupees(i.making));

const Stock = () => {
  const { user } = useContext(UserContext);
  const manager = user?.role !== 'member';
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('In stock');
  const [data, reload] = useData('/items', { q, status });
  const [options] = useData('/options');
  const [editing, setEditing] = useState(null);

  const fields = [
    ['name', 'Name'], ['category', 'Category'], ['metal', 'Metal', 'select', ['gold', 'silver']],
    ['purity', 'Purity', 'select', (form) => options?.purities[form.metal] || []], ['grossWt', 'Gross weight (g)', 'number'], ['stoneWt', 'Stone weight (g)', 'number'],
    ['stoneCharge', 'Stone charge (₹)', 'number'], ['makingType', 'Making charged as', 'select', MAKING], ['making', 'Making charge', 'number'],
    ['huid', 'HUID (hallmark ID)'], ['tray', 'Tray'],
    ...(editing?._id ? [['status', 'Status', 'select', ['In stock', 'With karigar', 'On approval']]] : []),
  ];
  const save = async (form) => {
    const ok = await send(form._id ? 'put' : 'post', form._id ? `/items/${form._id}` : '/items', form, 'Piece saved');
    if (ok) reload();
    return ok;
  };

  return (
    <Page menu="Stock" title="Stock" icon={<LuPackage />} note={data && `${data.count} pieces`}
      action={manager && <button type="button" className="btn btn-primary" onClick={() => setEditing({ metal: 'gold', purity: '22K', makingType: 'perGram' })}><LuPlus /> New piece</button>}>
      <div className="flex flex-wrap gap-2 mt-4">
        <input className="field !w-72" placeholder="Search tag, name, category or HUID" aria-label="Search stock" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="field !w-44" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          {options?.itemStatuses.map((s) => <option key={s}>{s}</option>)}
        </select>
      </div>
      <Table head={['Tag', 'Piece', 'Net weight', 'Stone', 'Making', 'HUID', 'Tray', 'Status', '']} empty={data && !data.items.length ? 'No pieces match.' : ''}>
        {data?.items.map((i) => (
          <tr key={i._id}>
            <Cell className="num text-beam">{i.tag}</Cell><Cell>{i.name}</Cell><Cell>{grams(i.netWt)}</Cell><Cell>{i.stoneCharge ? rupees(i.stoneCharge) : ''}</Cell>
            <Cell>{makingText(i)}</Cell><Cell>{i.huid}</Cell><Cell>{i.tray}</Cell><Cell><span className={`chip ${i.status === 'In stock' ? 'chip-done' : 'chip-mist'}`}>{i.status}</span></Cell>
            <Cell className="text-right">{manager && i.status !== 'Sold' && <button type="button" className="btn btn-sm" onClick={() => setEditing(i)}>Edit</button>}</Cell>
          </tr>
        ))}
      </Table>
      <FormModal open={editing} title={editing?._id ? `Piece ${editing.tag}` : 'New piece'} fields={fields} onClose={() => setEditing(null)} onSave={save} />
    </Page>
  );
};

export default Stock;
