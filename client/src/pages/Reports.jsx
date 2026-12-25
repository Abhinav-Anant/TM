import React, { useCallback, useContext, useEffect, useState } from 'react';
import { addDays, addMonths, dayKey, endOfMonth, formatDate, startOfMonth } from '../utils/dates';
import toast from 'react-hot-toast';
import { LuFileSpreadsheet, LuFileText } from 'react-icons/lu';
import DashboardLayout from '../components/layouts/DashboardLayout';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { useProducts, ProductFilter } from '../components/ProductPicker';
import { UserContext } from '../context/userContext';
import Drill, { DrillCount } from '../components/Drill';
import { tasksUrl, leadsUrl, dayStart, dayEnd } from '../utils/drill';
import { ExplainReport } from '../components/AiSummary';

const KINDS = [
  ['tasks', 'Tasks'],
  ['employees', 'Employees'],
  ['departments', 'Departments'],
  ['projects', 'Projects'],
  ['sales', 'Sales'],
  ['resources', 'Resources'],
  ['expenses', 'Expenses'],
  ['processes', 'Processes'],
];

const PRESETS = [
  ['7', 'Last 7 days'],
  ['30', 'Last 30 days'],
  ['90', 'Last 90 days'],
  ['month', 'This month'],
  ['lastmonth', 'Last month'],
];

const TEXT_COLUMNS = ['name', 'email', 'departments', 'department', 'status', 'manager', 'dueDate', 'type', 'location', 'step']; // the rest are numbers
/**
 * Where each report number leads: the tasks or leads it counts. Returns a URL, or nothing
 * for a number with no list behind it (rates, on-time, the "No department" bucket).
 */
const drillFor = (user, kind, column, row, range) => {
  const created = { createdAfter: dayStart(range.from), createdBefore: dayEnd(range.to) };
  const done = { status: 'Completed', completedAfter: dayStart(range.from), completedBefore: dayEnd(range.to) };
  const now = { open: { open: '1' }, overdue: { due: 'overdue' }, blocked: { status: 'Blocked' }, completed: done };
  const what = { open: 'open tasks', overdue: 'overdue tasks', blocked: 'blocked tasks', completed: 'tasks completed', assigned: 'tasks assigned' };
  if (!row.id) return null;
  if (kind === 'employees') {
    const who = { assignee: row.id, name: row.name };
    if (column === 'name') return tasksUrl(user, who);
    if (column === 'assigned') return tasksUrl(user, { ...who, ...created, label: `tasks assigned to ${row.name} in this period` });
    if (now[column]) return tasksUrl(user, { ...who, ...now[column], label: `${what[column]} for ${row.name}` });
  }
  if (kind === 'departments') {
    if (column === 'name') return tasksUrl(user, { department: row.id, label: `${row.name} tasks` });
    if (now[column]) return tasksUrl(user, { department: row.id, ...now[column], label: `${what[column]} in ${row.name}` });
  }
  if (kind === 'projects') {
    if (column === 'name') return `/projects/${row.id}`;
    const projectNow = { ...now, completed: { status: 'Completed' } }; // a project report is a snapshot, not a period
    if (projectNow[column]) return tasksUrl(user, { project: row.id, ...projectNow[column], label: `${what[column]} in ${row.name}` });
  }
  if (kind === 'sales') {
    const who = { owner: row.id, name: row.name };
    if (column === 'name') return leadsUrl(who);
    if (column === 'created') return leadsUrl({ ...who, from: range.from, to: range.to, label: `${row.name}'s new leads` });
    if (column === 'won' || column === 'lost') return leadsUrl({ ...who, stage: column === 'won' ? 'Won' : 'Lost', from: range.from, to: range.to, by: 'closed', label: `${row.name}'s ${column} leads` });
    if (column === 'wonValue') return leadsUrl({ ...who, stage: 'Won', from: range.from, to: range.to, by: 'closed', label: `${row.name}'s won leads` });
    if (column === 'pipelineValue') return leadsUrl({ ...who, open: '1', label: `${row.name}'s open pipeline` });
  }
  return null;
};

/** The five task totals: what each tile opens. */
const taskTileParams = (metric, range) => ({
  Created: { createdAfter: dayStart(range.from), createdBefore: dayEnd(range.to), label: 'tasks created in this period' },
  Completed: { status: 'Completed', completedAfter: dayStart(range.from), completedBefore: dayEnd(range.to), label: 'tasks completed in this period' },
  Open: { open: '1', label: 'open tasks' },
  Overdue: { due: 'overdue', label: 'overdue tasks' },
  Blocked: { status: 'Blocked', label: 'blocked tasks' },
}[metric]);

const rangeFor = (preset) => {
  const today = new Date();
  if (preset === 'month') return { from: dayKey(startOfMonth(today)), to: dayKey(today) };
  if (preset === 'lastmonth') {
    const last = addMonths(today, -1);
    return { from: dayKey(startOfMonth(last)), to: dayKey(endOfMonth(last)) };
  }
  return { from: dayKey(addDays(today, -(Number(preset) - 1))), to: dayKey(today) };
};

const Reports = () => {
  const { user } = useContext(UserContext);
  const [kind, setKind] = useState('tasks');
  const [range, setRange] = useState(() => rangeFor('30'));
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [productId, setProductId] = useState('');
  const { products } = useProducts();

  // The product filter only means something for the sales report.
  const product = kind === 'sales' && productId ? { productId } : {};
  const params = { ...range, ...product, tzOffset: new Date().getTimezoneOffset() };
  const usesRange = kind !== 'projects'; // projects are a snapshot of now

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await axiosInstance.get(`${API_PATHS.REPORTS.BASE}/${kind}`, {
        params: { from: range.from, to: range.to, tzOffset: new Date().getTimezoneOffset(), ...(kind === 'sales' && productId ? { productId } : {}) },
      });
      setReport(data);
    } catch (err) {
      setReport(null);
      setError(err.response?.data?.message || 'Could not build this report.');
    } finally {
      setLoading(false);
    }
  }, [kind, range.from, range.to, productId]);

  useEffect(() => { load(); }, [load]);

  const download = async (format) => {
    try {
      const response = await axiosInstance.get(`${API_PATHS.REPORTS.BASE}/${kind}`, { params: { ...params, format }, responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${kind}-report.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      toast.error('Could not download the report. Try again in a moment.');
    }
  };

  const cell = (value, column) => {
    if (value === null || value === undefined) return '–';
    if (column.key === 'onTimeRate' || column.key === 'progress' || column.key === 'winRate') return `${value}%`;
    if (column.key === 'wonValue' || column.key === 'pipelineValue') return `₹${Number(value).toLocaleString('en-IN')}`;
    return value;
  };

  return (
    <DashboardLayout activeMenu="Reports">
      <div className="py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl text-beam">Reports</h2>
          <div className="flex gap-2">
            <button className="btn btn-sm" onClick={() => download('csv')} disabled={!report}><LuFileText /> CSV</button>
            <button className="btn btn-sm" onClick={() => download('xlsx')} disabled={!report}><LuFileSpreadsheet /> Excel</button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 mt-4">
          <div className="max-w-full overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1 p-1 rounded-xl panel-sunken w-max" role="tablist">
              {KINDS.map(([id, label]) => (
                <button
                  key={id} role="tab" aria-selected={kind === id} onClick={() => setKind(id)}
                  className={`relative px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer transition-colors ${kind === id ? 'text-ink' : 'text-mist hover:text-beam'}`}
                >
                  {kind === id && <span className="absolute inset-0 rounded-lg bg-signal" />}
                  <span className="relative">{label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className={`flex flex-wrap items-end gap-2 ${usesRange ? '' : 'opacity-50'}`}>
            {kind === 'sales' && (
              <label className="text-xs text-mist">
                Product
                <div className="mt-1"><ProductFilter products={products} value={productId} onChange={setProductId} className="field py-2 cursor-pointer" /></div>
              </label>
            )}
            <label className="text-xs text-mist">
              Quick range
              <select className="field py-2 mt-1" disabled={!usesRange} defaultValue="30" onChange={(e) => setRange(rangeFor(e.target.value))}>
                {PRESETS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="text-xs text-mist">
              From
              <input type="date" className="field py-2 mt-1" disabled={!usesRange} value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} />
            </label>
            <label className="text-xs text-mist">
              To
              <input type="date" className="field py-2 mt-1" disabled={!usesRange} value={range.to} min={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} />
            </label>
          </div>
        </div>

        {!usesRange && <p className="text-xs text-dusk mt-2">Projects show where things stand right now, so the date range does not apply.</p>}
        {kind === 'sales' && <p className="text-xs text-dusk mt-2">New leads follow their created date; won and lost follow the date they closed. Choosing a product includes all of its sub-products. Open pipeline is the position right now.</p>}
        {usesRange && kind === 'tasks' && <p className="text-xs text-dusk mt-2">Created and completed follow the dates above. Open, overdue and blocked are the position right now.</p>}

        {error && <p role="alert" className="chip chip-alert mt-4 w-full justify-start">{error}</p>}

        {/* AI is for viewing the organisation, so the sales pipeline report has no summary. */}
        {report && !loading && kind !== 'sales' && (
          <div className="mt-4 flex">
            <ExplainReport kind={kind} from={range.from} to={range.to} enabled={kind !== 'expenses' && kind !== 'processes'} />
          </div>
        )}

        {loading ? (
          <div className="skeleton h-64 mt-4" />
        ) : report && (
          <>
            {kind === 'tasks' && (
              <section aria-label="Task totals" className="grid grid-cols-2 lg:grid-cols-5 gap-4 mt-4">
                {report.rows.map((row) => (
                  <Drill key={row.metric} to={taskTileParams(row.metric, range) && tasksUrl(user, taskTileParams(row.metric, range))} title={`Open ${row.metric.toLowerCase()} tasks`} className="panel p-5">
                    <p className="text-[11px] uppercase tracking-wide text-dusk">{row.metric}</p>
                    <p className={`font-display text-3xl num mt-1 ${row.metric === 'Overdue' && row.count ? 'text-alert' : row.metric === 'Blocked' && row.count ? 'text-signal' : 'text-beam'}`}>{row.count}</p>
                  </Drill>
                ))}
              </section>
            )}

            {kind === 'tasks' ? (
              <section className="panel p-5 mt-4">
                <h3 className="font-display text-base text-beam">Per day</h3>
                <div className="overflow-auto max-h-96 mt-3">
                  <table className="min-w-full text-sm">
                    <thead className="sticky top-0 bg-hull text-left text-xs text-dusk">
                      <tr><th className="py-2 pr-4 font-medium">Date</th><th className="py-2 px-4 font-medium text-right">Created</th><th className="py-2 pl-4 font-medium text-right">Completed</th></tr>
                    </thead>
                    <tbody>
                      {report.trend.map((d) => (
                        <tr key={d.date} className="border-t border-white/8">
                          <td className="py-2 pr-4 text-beam num">{formatDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                          <td className={`py-2 px-4 text-right ${d.created ? 'text-beam' : 'text-dusk'}`}>
                            <DrillCount value={d.created} to={tasksUrl(user, { createdAfter: dayStart(d.date), createdBefore: dayEnd(d.date), label: `tasks created on ${formatDate(d.date)}` })} />
                          </td>
                          <td className={`py-2 pl-4 text-right ${d.completed ? 'text-done' : 'text-dusk'}`}>
                            <DrillCount value={d.completed} to={tasksUrl(user, { status: 'Completed', completedAfter: dayStart(d.date), completedBefore: dayEnd(d.date), label: `tasks completed on ${formatDate(d.date)}` })} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : (
              <section className="panel p-5 mt-4">
                {report.note && <p className="text-xs text-dusk mb-3">{report.note}</p>}
                {report.rows.length === 0 ? (
                  <p className="text-sm text-dusk py-6 text-center">Nothing to report yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs text-dusk">
                          {report.columns.map((c) => (
                            <th key={c.key} scope="col" className={`py-2 font-medium ${TEXT_COLUMNS.includes(c.key) ? 'pr-4' : 'px-3 text-right'}`}>{c.header}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {report.rows.map((row, r) => (
                          <tr key={`${row.name}-${r}`} className="border-t border-white/8">
                            {report.columns.map((c, i) => (
                              <td key={c.key} className={`py-2.5 ${i === 0 ? 'pr-4 text-beam' : TEXT_COLUMNS.includes(c.key) ? 'pr-4 text-mist' : 'px-3 text-right num text-mist'} ${c.key === 'overdue' && row[c.key] ? 'text-alert font-medium' : ''}`}>
                                {(() => {
                                  const to = drillFor(user, kind, c.key, row, range);
                                  if (!to || !row[c.key]) return cell(row[c.key], c);
                                  return c.key === 'name'
                                    ? <Drill to={to} className="hover:text-signal">{cell(row[c.key], c)}</Drill>
                                    : <DrillCount value={cell(row[c.key], c)} to={to} />;
                                })()}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                      {report.totals && (
                        <tfoot>
                          <tr className="border-t border-white/20 font-medium">
                            {report.columns.map((c) => (
                              <td key={c.key} className={`py-2.5 ${TEXT_COLUMNS.includes(c.key) ? 'pr-4 text-beam' : 'px-3 text-right num text-beam'}`}>{report.totals[c.key] ?? ''}</td>
                            ))}
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  );
};

export default Reports;
