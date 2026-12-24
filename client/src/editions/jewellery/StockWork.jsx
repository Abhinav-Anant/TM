import React, { useState } from 'react';
import { useData, send, day, todayKey } from './shared';
import { Table, Cell, FormModal } from './ui';

/** Loose metal and stones, kept by weight or count. */
export const Lots = ({ manager }) => {
  const [data, reload] = useData('/lots');
  const [lot, setLot] = useState(null);
  const [move, setMove] = useState(null);
  const saveLot = async (form) => {
    const ok = await send('post', '/lots', form, 'Lot added');
    if (ok) reload();
    return ok;
  };
  const saveMove = async (form) => {
    const ok = await send('post', `/lots/${move.lot}/moves`, form, 'Recorded');
    if (ok) reload();
    return ok;
  };
  return (
    <>
      {manager && <button type="button" className="btn btn-sm btn-primary mt-4" onClick={() => setLot({ kind: 'Metal', unit: 'g' })}>New lot</button>}
      <Table head={['Lot', 'Kind', 'Purity', 'In hand', '']} empty={data && !data.lots.length ? 'No loose metal or stones recorded.' : ''}>
        {data?.lots.map((l) => (
          <tr key={l._id}><Cell className="text-beam">{l.name}</Cell><Cell>{l.kind}</Cell><Cell>{l.purity}</Cell><Cell className="num">{l.qty} {l.unit}</Cell>
            <Cell className="text-right">{manager && <button type="button" className="btn btn-sm" onClick={() => setMove({ lot: l._id, type: 'In' })}>In / out</button>}</Cell></tr>
        ))}
      </Table>
      <FormModal open={lot} title="New lot" onClose={() => setLot(null)} onSave={saveLot}
        fields={[['name', 'Name'], ['kind', 'Kind', 'select', ['Metal', 'Stone']], ['unit', 'Counted in', 'select', [['g', 'grams'], ['ct', 'carats'], ['pc', 'pieces']]], ['purity', 'Purity', 'select', ['24K', '22K', '18K', '999', '925']]]} />
      <FormModal open={move} title="Stock in or out" onClose={() => setMove(null)} onSave={saveMove}
        fields={[['type', 'Entry', 'select', ['In', 'Out']], ['qty', 'Quantity', 'number'], ['note', 'Note']]} />
    </>
  );
};

/** Tray counts: scan what is there; the app says what is missing; someone else checks it. */
export const Counts = () => {
  const [data, reload] = useData('/counts');
  const [tray, setTray] = useState('');
  const [tag, setTag] = useState('');
  const open = data?.counts.find((c) => !c.finishedAt);
  const act = async (path, body, done) => { const ok = await send('post', path, body, done); if (ok) reload(); return ok; };
  return (
    <>
      {open ? (
        <form className="panel p-4 mt-4 space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await act(`/counts/${open._id}/scan`, { tag })) setTag(''); }}>
          <p className="text-beam">Counting {open.tray ? `tray ${open.tray}` : 'the whole shop'}: {open.scanned.length} of {open.expected} scanned</p>
          <div className="flex flex-wrap gap-2">
            <input autoFocus className="field !w-56" placeholder="Scan or type a tag" aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)} />
            <button type="submit" className="btn">Add</button>
            <button type="button" className="btn btn-primary" onClick={() => act(`/counts/${open._id}/finish`, {}, 'Count finished')}>Finish count</button>
          </div>
          <p className="text-[11px] text-dusk">{open.scanned.join(', ')}</p>
        </form>
      ) : (
        <form className="flex flex-wrap gap-2 mt-4" onSubmit={(e) => { e.preventDefault(); act('/counts', { tray }, 'Count started'); }}>
          <input className="field !w-56" placeholder="Tray (empty = whole shop)" aria-label="Tray" value={tray} onChange={(e) => setTray(e.target.value)} />
          <button type="submit" className="btn btn-primary">Start a count</button>
        </form>
      )}
      <Table head={['Date', 'Tray', 'Counted by', 'Missing', 'Not expected', 'Checked by']} empty={data && !data.counts.length ? 'No counts yet.' : ''}>
        {data?.counts.filter((c) => c.finishedAt).map((c) => (
          <tr key={c._id}><Cell>{day(c.date)}</Cell><Cell>{c.tray || 'All'}</Cell><Cell>{c.startedBy?.name}</Cell>
            <Cell className={c.missing.length ? 'text-alert' : ''}>{c.missing.join(', ') || 'None'}</Cell><Cell>{c.unexpected.join(', ')}</Cell>
            <Cell>{c.verifiedBy?.name || <button type="button" className="btn btn-sm" onClick={() => act(`/counts/${c._id}/verify`, {}, 'Count checked')}>Check</button>}</Cell></tr>
        ))}
      </Table>
    </>
  );
};

const Checklist = ({ type }) => {
  const [data, reload] = useData(`/checklists/${type}`);
  const list = data?.checklist;
  const act = async (path, body) => { if (await send('post', path, body)) reload(); };
  return (
    <div className="panel p-4">
      <p className="font-display text-lg text-beam">{type} · {day(todayKey())}</p>
      {list?.lines.map((l, i) => (
        <label key={l.label} className="flex items-center gap-2 py-1.5 text-[13px]">
          <input type="checkbox" checked={l.done} disabled={Boolean(list.checkedAt)} onChange={(e) => act(`/checklists/${list._id}/tick`, { line: i, done: e.target.checked })} /> {l.label}
        </label>
      ))}
      {list && (list.checkedAt ? <span className="chip chip-done mt-2">Checked</span>
        : <button type="button" className="btn btn-sm mt-2" disabled={list.lines.some((l) => !l.done)} onClick={() => act(`/checklists/${list._id}/sign`, {})}>Sign off (a second person)</button>)}
    </div>
  );
};
export const Checklists = () => <div className="grid md:grid-cols-2 gap-4 mt-4"><Checklist type="Opening" /><Checklist type="Closing" /></div>;

/** Pieces sent to the hallmarking centre, and their HUIDs when they return. */
export const Hallmarking = () => {
  const [data, reload] = useData('/hallmarking');
  const [stock, reloadStock] = useData('/items', { status: 'In stock' });
  const [picked, setPicked] = useState([]);
  const [centre, setCentre] = useState('');
  const [receiving, setReceiving] = useState(null);
  const waiting = (stock?.items || []).filter((i) => !i.huid && i.metal === 'gold');
  const sendOut = async (e) => {
    e.preventDefault();
    if (await send('post', '/hallmarking', { items: picked, centre }, 'Sent for hallmarking')) { setPicked([]); reload(); reloadStock(); }
  };
  const receive = async (form) => {
    const results = receiving.items.map((i) => ({ item: i._id, huid: form[i._id] }));
    const ok = await send('post', `/hallmarking/${receiving._id}/receive`, { charges: form.charges, results }, 'Received back');
    if (ok) { reload(); reloadStock(); }
    return ok;
  };
  return (
    <>
      <form className="panel p-4 mt-4 space-y-2" onSubmit={sendOut}>
        <p className="text-beam">Gold pieces without a HUID</p>
        {!waiting.length && <p className="text-[13px] text-dusk">All pieces in stock have a HUID.</p>}
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {waiting.map((i) => (
            <label key={i._id} className="flex items-center gap-1.5 text-[13px]"><input type="checkbox" checked={picked.includes(i._id)}
              onChange={(e) => setPicked((p) => (e.target.checked ? [...p, i._id] : p.filter((x) => x !== i._id)))} /> {i.tag} {i.name}</label>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <input className="field !w-64" placeholder="Hallmarking centre" aria-label="Hallmarking centre" value={centre} onChange={(e) => setCentre(e.target.value)} />
          <button type="submit" className="btn btn-primary" disabled={!picked.length || !centre}>Send {picked.length || ''}</button>
        </div>
      </form>
      <Table head={['Batch', 'Centre', 'Sent', 'Pieces', 'Received', 'Charges', '']}>
        {data?.batches.map((b) => (
          <tr key={b._id}><Cell className="num text-beam">{b.number}</Cell><Cell>{b.centre}</Cell><Cell>{day(b.sentOn)}</Cell><Cell>{b.items.map((i) => i.tag).join(', ')}</Cell>
            <Cell>{day(b.receivedOn)}</Cell><Cell>{b.charges}</Cell>
            <Cell>{!b.receivedOn && <button type="button" className="btn btn-sm" onClick={() => setReceiving(b)}>Receive</button>}</Cell></tr>
        ))}
      </Table>
      <FormModal open={receiving && {}} title={`Receive ${receiving?.number}`} onClose={() => setReceiving(null)} onSave={receive}
        fields={[...(receiving?.items || []).map((i) => [i._id, `HUID for ${i.tag} ${i.name}`]), ['charges', 'Charges (₹)', 'number']]} />
    </>
  );
};
