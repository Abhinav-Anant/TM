import React, { useContext, useState } from 'react';
import { Link } from 'react-router-dom';
import { LuGem } from 'react-icons/lu';
import { UserContext } from '../../context/userContext';
import { useData, send, rupees, grams, day, todayKey } from './shared';
import { Page, Table, Cell, FormModal } from './ui';

const RATE_FIELDS = [['gold24', '24K gold, ₹ per gram', 'number'], ['gold22', '22K gold, ₹ per gram', 'number'], ['gold18', '18K gold, ₹ per gram', 'number'], ['silver', 'Silver 999, ₹ per gram', 'number']];

const Card = ({ label, value, sub }) => (
  <div className="panel p-4">
    <p className="text-[11px] uppercase tracking-wide text-dusk">{label}</p>
    <p className="num text-xl text-beam mt-1">{value}</p>
    {sub && <p className="text-[11px] text-dusk mt-1">{sub}</p>}
  </div>
);

/** The shop at a glance: rate, sales, what is due, and who to greet this week. */
const Showroom = () => {
  const { user } = useContext(UserContext);
  const [data, reload] = useData('/dashboard');
  const [setting, setSetting] = useState(null);
  const rate = data?.rate;
  const save = async (form) => {
    const ok = await send('put', '/rates', form, "Today's rate saved");
    if (ok) reload();
    return ok;
  };

  return (
    <Page menu="Showroom" title="Showroom" icon={<LuGem />} note={data && `Today, ${day(data.date)}`}
      action={user?.role === 'admin' && <button type="button" className="btn btn-primary" onClick={() => setSetting(rate ? { gold24: rate.gold24, gold22: rate.gold22, gold18: rate.gold18, silver: rate.silver } : {})}>Set today&apos;s rate</button>}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
        <Card label="24K gold" value={rate ? rupees(rate.gold24) : 'Not set'} sub={rate && `per gram · ${day(rate.date)}`} />
        <Card label="22K gold" value={rate ? rupees(rate.gold22) : 'Not set'} sub="per gram" />
        <Card label="18K gold" value={rate ? rupees(rate.gold18) : 'Not set'} sub="per gram" />
        <Card label="Silver" value={rate ? rupees(rate.silver) : 'Not set'} sub="per gram" />
        {data?.sales && <>
          <Card label="Sales today" value={rupees(data.sales.today.total)} sub={`${data.sales.today.bills} bills`} />
          <Card label="Sales, last 30 days" value={rupees(data.sales.month.total)} sub={`${data.sales.month.bills} bills`} />
          <Card label="Payments pending" value={rupees(data.dues.amount)} sub={`${data.dues.bills} bills`} />
          <Card label="Gold with karigars" value={grams(data.karigars.balance)} sub={data.karigars.holding.map((k) => `${k.name} ${grams(k.balance)}`).join(' · ')} />
        </>}
      </div>

      <h3 className="font-display text-lg text-beam mt-6">Jobs due in three days</h3>
      <Table head={['Job', 'Customer', 'Work', 'Karigar', 'Promised', 'Status']} empty={data && !data.jobs.due.length ? 'Nothing due.' : ''}>
        {data?.jobs.due.map((j) => (
          <tr key={j._id}>
            <Cell><Link className="text-ice hover:underline" to="/jewellery/workshop">{j.number}</Link></Cell>
            <Cell>{j.customer?.name}</Cell><Cell>{j.description}</Cell><Cell>{j.karigar?.name || 'Not given out'}</Cell>
            <Cell className={j.dueDate < todayKey() ? 'text-alert' : ''}>{day(j.dueDate)}</Cell><Cell><span className="chip chip-ice">{j.status}</span></Cell>
          </tr>
        ))}
      </Table>

      <div className="grid lg:grid-cols-2 gap-4 mt-6">
        <div>
          <h3 className="font-display text-lg text-beam">Stock in the shop</h3>
          <Table head={['Metal', 'Pieces', 'Net weight', 'Metal value today']}>
            {data?.stock.map((s) => (
              <tr key={`${s.metal}${s.purity}`}><Cell className="capitalize">{s.metal} {s.purity}</Cell><Cell>{s.pieces}</Cell><Cell>{grams(s.netWt)}</Cell><Cell>{s.value == null ? '—' : rupees(s.value)}</Cell></tr>
            ))}
          </Table>
        </div>
        <div>
          <h3 className="font-display text-lg text-beam">Birthdays and anniversaries this week</h3>
          <Table head={['Customer', 'Occasion', 'On', 'Mobile']} empty={data && !data.occasions.length ? 'None this week.' : ''}>
            {data?.occasions.map((o) => (
              <tr key={`${o.customer}${o.kind}`}><Cell>{o.name}</Cell><Cell className="capitalize">{o.kind}</Cell><Cell>{day(o.date)}</Cell><Cell>{o.phone}</Cell></tr>
            ))}
          </Table>
        </div>
      </div>

      <FormModal open={setting} title="Today's rate" fields={RATE_FIELDS} onClose={() => setSetting(null)} onSave={save} />
    </Page>
  );
};

export default Showroom;
