import React, { useState } from 'react';
import { LuChartPie, LuDownload } from 'react-icons/lu';
import { useData, download, rupees, grams, day, todayKey } from './shared';
import { Page, Table, Cell, Tabs } from './ui';

const monthStart = () => `${todayKey().slice(0, 7)}-01`;

/** Sales register, GST summary and stock value, with the files an accountant takes. */
const Reports = () => {
  const [tab, setTab] = useState('Sales');
  const [range, setRange] = useState({ from: monthStart(), to: todayKey() });
  const [sales] = useData(tab === 'Sales' ? '/reports/sales' : null, range);
  const [gst] = useData(tab === 'GST' ? '/reports/gst' : null, range);
  const [stock] = useData(tab === 'Stock' ? '/reports/stock' : null);
  const set = (key) => (e) => e.target.value && setRange((r) => ({ ...r, [key]: e.target.value }));
  const file = (ext) => `sales-${range.from}-to-${range.to}.${ext}`;

  return (
    <Page menu="Shop reports" title="Shop reports" icon={<LuChartPie />}>
      <Tabs tabs={['Sales', 'GST', 'Stock']} value={tab} onChange={setTab} />
      {tab !== 'Stock' && (
        <div className="flex flex-wrap items-center gap-2 mt-4">
          <input type="date" className="field !w-44" aria-label="From" value={range.from} onChange={set('from')} />
          <input type="date" className="field !w-44" aria-label="To" value={range.to} onChange={set('to')} />
          <button type="button" className="btn btn-sm" onClick={() => download('/reports/sales', { ...range, format: 'xlsx' }, file('xlsx'))}><LuDownload /> Excel</button>
          <button type="button" className="btn btn-sm" onClick={() => download('/reports/sales', { ...range, format: 'csv' }, file('csv'))}><LuDownload /> CSV</button>
          <button type="button" className="btn btn-sm" onClick={() => download('/reports/tally', range, `tally-${range.from}-to-${range.to}.xml`)}><LuDownload /> Tally</button>
        </div>
      )}
      {tab === 'Sales' && (
        <Table head={['Date', 'Type', 'Number', 'Customer', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total']} empty={sales && !sales.rows.length ? 'No sales in these dates.' : ''}>
          {sales?.rows.map((r) => (
            <tr key={r.number}><Cell>{day(r.date)}</Cell><Cell>{r.type}</Cell><Cell className="num text-beam">{r.number}</Cell><Cell>{r.customer}</Cell>
              <Cell className="num">{rupees(r.taxable)}</Cell><Cell className="num">{rupees(r.cgst)}</Cell><Cell className="num">{rupees(r.sgst)}</Cell><Cell className="num">{rupees(r.igst)}</Cell><Cell className="num">{rupees(r.total)}</Cell></tr>
          ))}
        </Table>
      )}
      {tab === 'GST' && (
        <Table head={['GST rate', 'Taxable', 'CGST', 'SGST', 'IGST']} empty={gst && !gst.rows.length ? 'Nothing to report.' : ''}>
          {gst?.rows.map((r) => (
            <tr key={r.rate}><Cell className="text-beam">{r.rate}%</Cell><Cell className="num">{rupees(r.taxable)}</Cell><Cell className="num">{rupees(r.cgst)}</Cell><Cell className="num">{rupees(r.sgst)}</Cell><Cell className="num">{rupees(r.igst)}</Cell></tr>
          ))}
        </Table>
      )}
      {tab === 'Stock' && stock && <>
        <p className="text-[13px] mt-4"><span className="text-beam">{stock.pieces} pieces · {grams(stock.netWt)} · {rupees(stock.total)}</span> metal value at the rate of {day(stock.rateDate)}.</p>
        <h3 className="font-display text-lg text-beam mt-5">In the shop more than 180 days</h3>
        <Table head={['Tag', 'Piece', 'Net weight', 'Value']} empty={!stock.ageing.length ? 'Nothing that old.' : ''}>
          {stock.ageing.map((i) => <tr key={i.tag}><Cell className="num text-beam">{i.tag}</Cell><Cell>{i.name}</Cell><Cell>{grams(i.netWt)}</Cell><Cell className="num">{rupees(i.value)}</Cell></tr>)}
        </Table>
      </>}
    </Page>
  );
};

export default Reports;
