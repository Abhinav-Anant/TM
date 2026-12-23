import React, { useContext, useState } from 'react';
import toast from 'react-hot-toast';
import { LuScale, LuPlus } from 'react-icons/lu';
import { UserContext } from '../../context/userContext';
import { useData, send, rupees, grams, day, todayKey } from './shared';
import { Page, Table, Cell, Tabs, FormModal } from './ui';
import SupplierBill from './SupplierBill';

/** Old gold bought from customers, suppliers, and what was bought from them. */
const Buying = () => {
  const { user } = useContext(UserContext);
  const manager = user?.role !== 'member';
  const isAdmin = user?.role === 'admin';
  const [tab, setTab] = useState('Old gold');
  const [customers] = useData('/customers');
  const [options] = useData('/options');
  const [dashboard] = useData('/dashboard');
  const [oldGold, reloadOldGold] = useData(manager ? '/old-gold' : null);
  const [suppliers, reloadSuppliers] = useData(manager ? '/suppliers' : null);
  const [purchases, reloadPurchases] = useData(isAdmin ? '/purchases' : null);
  const [buying, setBuying] = useState(null);
  const [supplier, setSupplier] = useState(null);
  const [purchase, setPurchase] = useState(null);
  const [paying, setPaying] = useState(null);
  const done = async (promise, reload) => { const ok = await promise; if (ok) reload(); return ok; };
  const buy = async (form) => {
    const ok = await send('post', '/old-gold', form);
    if (ok) {
      toast.success(`${ok.purchase.number}: ${rupees(ok.purchase.value)}`);
      reloadOldGold();
    }
    return ok;
  };

  return (
    <Page menu="Buying" title="Buying" icon={<LuScale />}
      action={<button type="button" className="btn btn-primary" onClick={() => setBuying({ rate: dashboard?.rate?.gold24, settlement: 'Exchange', deductionPct: 0 })}><LuPlus /> Buy old gold</button>}>
      <Tabs tabs={['Old gold', manager && 'Suppliers', isAdmin && 'Purchases', manager && 'Supplier bill photo']} value={tab} onChange={setTab} />
      {tab === 'Old gold' && (manager
        ? (
          <Table head={['No.', 'Date', 'Seller', 'Net weight', 'Purity', 'Value', 'Settled', 'ID']} empty={oldGold && !oldGold.purchases.length ? 'No old gold bought yet.' : ''}>
            {oldGold?.purchases.map((p) => (
              <tr key={p._id}><Cell className="num text-beam">{p.number}</Cell><Cell>{day(p.date)}</Cell><Cell>{p.customer?.name}</Cell><Cell>{grams(p.netWt)}</Cell><Cell>{p.purityPct}%</Cell>
                <Cell className="num">{rupees(p.value)}</Cell><Cell>{p.settlement}</Cell><Cell>{p.idType} {p.idNumber}</Cell></tr>
            ))}
          </Table>
        )
        : <p className="text-sm text-dusk mt-4">Record old gold with the button above. The list is for management.</p>)}
      {tab === 'Suppliers' && <>
        <button type="button" className="btn btn-sm btn-primary mt-4" onClick={() => setSupplier({})}>Add supplier</button>
        <Table head={['Name', 'Phone', 'GSTIN', 'Address', '']}>
          {suppliers?.suppliers.map((s) => (
            <tr key={s._id}><Cell className="text-beam">{s.name}</Cell><Cell>{s.phone}</Cell><Cell>{s.gstin}</Cell><Cell>{s.address}</Cell>
              <Cell className="text-right"><button type="button" className="btn btn-sm" onClick={() => setSupplier(s)}>Edit</button></Cell></tr>
          ))}
        </Table>
      </>}
      {tab === 'Purchases' && <>
        <button type="button" className="btn btn-sm btn-primary mt-4" onClick={() => setPurchase({ date: todayKey() })}>Record purchase</button>
        <Table head={['Date', 'Supplier', 'Bill no.', 'What', 'Total', 'Due', '']} empty={purchases && !purchases.purchases.length ? 'No purchases yet.' : ''}>
          {purchases?.purchases.map((p) => (
            <tr key={p._id}><Cell>{day(p.date)}</Cell><Cell>{p.supplier?.name}</Cell><Cell>{p.billNo}</Cell><Cell>{p.description}{p.weight ? ` · ${grams(p.weight)}` : ''}</Cell>
              <Cell className="num">{rupees(p.total)}</Cell><Cell className="num">{rupees(p.balance)}</Cell>
              <Cell className="text-right">{p.balance > 0 && <button type="button" className="btn btn-sm" onClick={() => setPaying(p)}>Pay</button>}</Cell></tr>
          ))}
        </Table>
      </>}
      {tab === 'Supplier bill photo' && <SupplierBill onAdded={(n) => toast.success(`${n} pieces added to stock`)} />}

      <FormModal open={buying} title="Buy old gold" onClose={() => setBuying(null)} onSave={buy}
        fields={[['customer', 'Seller', 'select', (customers?.customers || []).map((c) => [c._id, `${c.name} · ${c.phone}`])], ['description', 'What it is'],
          ['grossWt', 'Gross weight (g)', 'number'], ['netWt', 'Net weight (g)', 'number'], ['purityPct', 'Tested purity (%)', 'number'], ['deductionPct', 'Deduction (%)', 'number'],
          ...(manager ? [['rate', '24K rate (₹ per gram)', 'number']] : []), ['settlement', 'Settled as', 'select', options?.settlements || []], ['idType', 'ID seen', 'select', options?.idTypes || []], ['idNumber', 'ID number']]} />
      <FormModal open={supplier} title="Supplier" onClose={() => setSupplier(null)}
        onSave={(form) => done(send(form._id ? 'put' : 'post', form._id ? `/suppliers/${form._id}` : '/suppliers', form, 'Supplier saved'), reloadSuppliers)}
        fields={[['name', 'Name'], ['phone', 'Phone', 'tel'], ['gstin', 'GSTIN'], ['address', 'Address', 'textarea']]} />
      <FormModal open={purchase} title="Record purchase" onClose={() => setPurchase(null)} onSave={(form) => done(send('post', '/purchases', form, 'Purchase recorded'), reloadPurchases)}
        fields={[['supplier', 'Supplier', 'select', (suppliers?.suppliers || []).map((s) => [s._id, s.name])], ['billNo', 'Their bill number'], ['date', 'Date', 'date'], ['description', 'What was bought'],
          ['weight', 'Weight (g)', 'number'], ['amount', 'Amount before GST (₹)', 'number'], ['gst', 'GST (₹)', 'number'], ['paid', 'Paid now (₹)', 'number']]} />
      <FormModal open={paying && { amount: paying.balance }} title={`Pay ${paying?.supplier?.name}`} saveLabel="Record payment" onClose={() => setPaying(null)}
        onSave={(form) => done(send('post', `/purchases/${paying._id}/pay`, form, 'Payment recorded'), reloadPurchases)} fields={[['amount', 'Amount (₹)', 'number']]} />
    </Page>
  );
};

export default Buying;
