import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { UserContext } from '../../context/userContext';
import Drill, { DrillCount } from '../../components/Drill';
import { tasksUrl, leadsUrl, dayStart, dayEnd } from '../../utils/drill';
import { addDays, addMonths, dayKey, endOfMonth, formatDate, startOfIsoWeek, startOfMonth, timeAgo, DATE, DAY_MONTH, LONG_DATE } from '../../utils/dates';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import CustomTooltip from '../../components/Charts/CustomTooltip';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { CHART_INK } from '../../utils/data';
import { formatRupees } from '../../utils/leadFormat';
import View3D from '../../three/View3D';
import { teamGrid } from '../../three/layouts';

const PRESETS = {
  yesterday: ['Yesterday', () => { const d = dayKey(addDays(new Date(), -1)); return { from: d, to: d }; }],
  today: ['Today', () => { const d = dayKey(); return { from: d, to: d }; }],
  week: ['This week', () => ({ from: dayKey(startOfIsoWeek()), to: dayKey() })],
  last7: ['Last 7 days', () => ({ from: dayKey(addDays(new Date(), -6)), to: dayKey() })],
  month: ['This month', () => ({ from: dayKey(startOfMonth()), to: dayKey() })],
  lastmonth: ['Last month', () => { const m = addMonths(new Date(), -1); return { from: dayKey(startOfMonth(m)), to: dayKey(endOfMonth(m)) }; }],
};
// Same two hues the app's status charts already use (validated: CVD-safe, legend + table carry identity).
const CREATED = '#0369a1';
const COMPLETED = '#059669';

const COLUMNS = [
  ['name', 'Employee'], ['newTasks', 'New tasks'], ['completed', 'Completed'], ['onTime', 'On time'], ['late', 'Late'],
  ['missed', 'Missed'], ['overdue', 'Overdue now'], ['actions', 'Updates'], ['comments', 'Comments'],
  ['leadsNew', 'New leads'], ['won', 'Won'], ['lost', 'Lost'], ['wonValue', 'Won ₹'], ['lastAt', 'Last active'],
];

const Tile = ({ label, value, sub, tone = 'text-beam', to }) => (
  <Drill to={value ? to : undefined} title={to ? `Open: ${label}` : undefined} className="panel p-5">
    <p className="text-[11px] uppercase tracking-wide text-dusk">{label}</p>
    <p className={`font-display text-3xl num mt-1 ${tone}`}>{value ?? '–'}</p>
    {sub && <p className="text-xs text-mist mt-1 num">{sub}</p>}
  </Drill>
);

const TeamPerformance = () => {
  const [preset, setPreset] = useState('yesterday');
  const [range, setRange] = useState(PRESETS.yesterday[1]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sort, setSort] = useState({ key: 'completed', dir: -1 });
  const [feedPerson, setFeedPerson] = useState('');
  const { user } = useContext(UserContext);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data: body } = await axiosInstance.get(API_PATHS.REPORTS.PERFORMANCE, {
        params: { ...range, tzOffset: new Date().getTimezoneOffset() },
      });
      setData(body);
    } catch (err) {
      setData(null);
      setError(err.response?.data?.message || 'Could not load team performance.');
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => { load(); }, [load]);

  const choosePreset = (key) => { setPreset(key); setRange(PRESETS[key][1]()); };
  const setDay = (field) => (e) => { if (e.target.value) { setPreset('custom'); setRange((r) => ({ ...r, [field]: e.target.value })); } };

  const employees = useMemo(() => {
    const rows = [...(data?.employees || [])];
    const { key, dir } = sort;
    return rows.sort((a, b) => {
      const x = a[key] ?? '', y = b[key] ?? '';
      return (typeof x === 'string' ? String(x).localeCompare(String(y)) : x - y) * dir || a.name.localeCompare(b.name);
    });
  }, [data, sort]);

  const idle = (e) => !e.actions && !e.comments && !e.completed;
  const attention = employees.filter((e) => e.missed || idle(e));
  const performers = [...(data?.employees || [])].filter((e) => e.completed).sort((a, b) => b.completed - a.completed).slice(0, 5);
  const feed = (data?.feed || []).filter((f) => !feedPerson || String(f.user) === feedPerson);
  const t = data?.totals;
  const rangeText = range.from === range.to ? formatDate(range.from, LONG_DATE) : `${formatDate(range.from, DAY_MONTH)} – ${formatDate(range.to, DATE)}`;
  // Each number opens its rows for the chosen period. "Missed" and "on time" have no list filter, so they stay plain.
  const created = { createdAfter: dayStart(range.from), createdBefore: dayEnd(range.to) };
  const done = { status: 'Completed', completedAfter: dayStart(range.from), completedBefore: dayEnd(range.to) };
  const closed = (stage) => ({ stage, from: range.from, to: range.to, by: 'closed' });
  const cellLink = (e, key) => {
    const who = { assignee: e._id, name: e.name };
    const owner = { owner: e._id, name: e.name };
    switch (key) {
      case 'newTasks': return tasksUrl(user, { ...who, ...created, label: `new tasks for ${e.name}` });
      case 'completed': return tasksUrl(user, { ...who, ...done, label: `tasks ${e.name} completed` });
      case 'overdue': return tasksUrl(user, { ...who, due: 'overdue', label: `overdue tasks for ${e.name}` });
      case 'leadsNew': return leadsUrl({ ...owner, from: range.from, to: range.to, label: `${e.name}'s new leads` });
      case 'won': case 'wonValue': return leadsUrl({ ...owner, ...closed('Won'), label: `${e.name}'s won leads` });
      case 'lost': return leadsUrl({ ...owner, ...closed('Lost'), label: `${e.name}'s lost leads` });
      default: return null;
    }
  };
  const openDay = (bar, kind) => {
    const day = bar?.payload?.date || bar?.date;
    if (!day) return;
    navigate(tasksUrl(user, kind === 'created'
      ? { createdAfter: dayStart(day), createdBefore: dayEnd(day), label: `tasks added on ${formatDate(day)}` }
      : { status: 'Completed', completedAfter: dayStart(day), completedBefore: dayEnd(day), label: `tasks completed on ${formatDate(day)}` }), { viewTransition: true });
  };
  const grid3d = useMemo(
    () => teamGrid(data?.employees || [], data?.daily || [], (data?.trend || []).map((d) => d.date)),
    [data],
  );
  const trend = (data?.trend || []).map((d) => ({ ...d, day: formatDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' }) }));

  return (
    <DashboardLayout activeMenu="Team Performance">
      <div className="py-6 space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl text-beam">Team performance</h2>
            <p className="text-sm text-mist mt-1">{rangeText}</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-mist">
              Period
              <select className="field py-2 mt-1 cursor-pointer" value={preset} onChange={(e) => e.target.value !== 'custom' && choosePreset(e.target.value)}>
                {Object.entries(PRESETS).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
                <option value="custom">Custom</option>
              </select>
            </label>
            <label className="text-xs text-mist">
              From
              <input type="date" className="field py-2 mt-1" value={range.from} max={range.to} onChange={setDay('from')} />
            </label>
            <label className="text-xs text-mist">
              To
              <input type="date" className="field py-2 mt-1" value={range.to} min={range.from} max={dayKey()} onChange={setDay('to')} />
            </label>
          </div>
        </header>

        {error && <p role="alert" className="chip chip-alert w-full justify-start">{error}</p>}

        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <div key={i} className="skeleton h-24" />)}</div>
        ) : t && (
          <>
            <section aria-label="Headline numbers" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <Tile label="Tasks added" value={t.created} to={tasksUrl(user, { ...created, label: 'tasks added in this period' })} />
              <Tile label="Tasks completed" value={t.completed} sub={`${t.onTime} on time · ${t.late} late`} tone="text-done" to={tasksUrl(user, { ...done, label: 'tasks completed in this period' })} />
              <Tile label="Missed deadlines" value={t.missed} sub="due in this period, not done on time" tone={t.missed ? 'text-alert' : 'text-beam'} />
              <Tile label="Overdue right now" value={t.overdueNow} tone={t.overdueNow ? 'text-alert' : 'text-beam'} to={tasksUrl(user, { due: 'overdue', label: 'overdue tasks' })} />
              <Tile label="People active" value={`${t.active} / ${t.people}`} sub={`${t.actions} updates · ${t.comments} comments`} to="/admin/users" />
              <Tile label="New leads" value={t.leadsNew} to={leadsUrl({ from: range.from, to: range.to, label: 'new leads' })} />
              <Tile label="Leads won" value={t.won} sub={`₹${formatRupees(t.wonValue)}`} tone="text-done" to={leadsUrl({ ...closed('Won'), label: 'leads won' })} />
              <Tile label="Leads lost" value={t.lost} to={leadsUrl({ ...closed('Lost'), label: 'leads lost' })} />
            </section>

            {trend.length > 1 && (
              <section className="panel p-6">
                <h3 className="font-display text-base text-beam">Tasks added and completed per day</h3>
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={trend} margin={{ top: 16, right: 8, left: -24, bottom: 0 }} barGap={2}>
                    <CartesianGrid vertical={false} stroke={CHART_INK.grid} />
                    <XAxis dataKey="day" tick={{ fontSize: 11, fill: CHART_INK.label }} tickLine={false} axisLine={{ stroke: CHART_INK.grid }} minTickGap={16} />
                    <YAxis tick={{ fontSize: 11, fill: CHART_INK.label }} tickLine={false} axisLine={false} allowDecimals={false} width={44} />
                    <Tooltip content={<CustomTooltip />} cursor={{ fill: 'var(--chart-grid)' }} />
                    <Legend wrapperStyle={{ fontSize: 12, color: 'var(--color-mist)' }} iconType="circle" iconSize={8} />
                    <Bar dataKey="created" name="Added" fill={CREATED} radius={[4, 4, 0, 0]} maxBarSize={28} className="drillable" onClick={(bar) => openDay(bar, 'created')} />
                    <Bar dataKey="completed" name="Completed" fill={COMPLETED} radius={[4, 4, 0, 0]} maxBarSize={28} className="drillable" onClick={(bar) => openDay(bar, 'completed')} />
                  </BarChart>
                </ResponsiveContainer>
              </section>
            )}

            <View3D
              name="team" title="Person by day" scene={grid3d} height={440} view={[0.2, 0.9, 1]}
              hint="One row per person, one column per day; height is tasks completed. Choose a longer period to see more days. Click a block to open them."
              onPick={({ person, day }) => navigate(tasksUrl(user, { assignee: person._id, name: person.name, status: 'Completed', completedAfter: dayStart(day), completedBefore: dayEnd(day), label: `tasks ${person.name} completed on ${formatDate(day)}` }), { viewTransition: true })}
            />

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <section className="panel p-6">
                <h3 className="font-display text-base text-beam">Did the most</h3>
                {performers.length ? (
                  <ol className="mt-3 space-y-2 text-sm">
                    {performers.map((e) => (
                      <li key={e._id} className="flex justify-between gap-3">
                        <span className="text-beam">{e.name}</span>
                        <span className="text-mist"><DrillCount value={e.completed} to={cellLink(e, 'completed')} /> completed{e.won ? <> · <DrillCount value={e.won} to={cellLink(e, 'won')} /> won</> : ''}</span>
                      </li>
                    ))}
                  </ol>
                ) : <p className="text-sm text-dusk mt-3">Nobody completed a task in this period.</p>}
              </section>
              <section className="panel p-6">
                <h3 className="font-display text-base text-beam">Needs attention</h3>
                {attention.length ? (
                  <ul className="mt-3 space-y-2 text-sm">
                    {attention.slice(0, 8).map((e) => (
                      <li key={e._id} className="flex justify-between gap-3">
                        <span className="text-beam">{e.name}</span>
                        <span className="flex gap-2">
                          {e.missed > 0 && <span className="chip chip-alert num">{e.missed} missed</span>}
                          {idle(e) && <span className="chip chip-mist">No activity</span>}
                        </span>
                      </li>
                    ))}
                    {attention.length > 8 && <li className="text-xs text-dusk">…and {attention.length - 8} more in the table below</li>}
                  </ul>
                ) : <p className="text-sm text-dusk mt-3">Everyone was active and nothing was missed.</p>}
              </section>
            </div>

            <section className="panel p-6">
              <h3 className="font-display text-base text-beam">Who did what</h3>
              <p className="text-xs text-dusk mt-1">Missed = due in this period but not finished by the end of its due day. A lead follow-up counts as completed once its lead is won or lost. Click a heading to sort.</p>
              <div className="overflow-x-auto mt-3">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-dusk">
                      {COLUMNS.map(([key, label], i) => (
                        <th key={key} scope="col" aria-sort={sort.key === key ? (sort.dir > 0 ? 'ascending' : 'descending') : undefined} className={`py-2 font-medium whitespace-nowrap ${i === 0 ? 'pr-4' : 'px-3 text-right'}`}>
                          <button type="button" className="cursor-pointer hover:text-beam" onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : key === 'name' ? 1 : -1 }))}>
                            {label}{sort.key === key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {employees.map((e) => (
                      <tr key={e._id} className="border-t border-white/8">
                        <td className="py-2.5 pr-4">
                          <Link to={tasksUrl(user, { assignee: e._id, name: e.name })} className="text-beam hover:text-signal whitespace-nowrap">{e.name}</Link>
                          {e.departments.length > 0 && <span className="block text-xs text-dusk">{e.departments.join(', ')}</span>}
                        </td>
                        {COLUMNS.slice(1).map(([key]) => (
                          <td key={key} className={`py-2.5 px-3 text-right num whitespace-nowrap ${
                            (key === 'missed' || key === 'overdue') && e[key] ? 'text-alert font-medium' : key === 'completed' && e[key] ? 'text-done' : e[key] ? 'text-beam' : 'text-dusk'}`}>
                            {key === 'lastAt' ? (e.lastAt ? timeAgo(e.lastAt) : '–')
                              : <DrillCount value={key === 'wonValue' ? (e[key] ? formatRupees(e[key]) : 0) : e[key]} to={cellLink(e, key)} />}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {employees.length === 0 && <p className="text-sm text-dusk py-4">No team members yet.</p>}
              </div>
            </section>

            <section className="panel p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-base text-beam">What happened</h3>
                <div className="select-wrap">
                  <select className="field py-2 cursor-pointer" value={feedPerson} onChange={(e) => setFeedPerson(e.target.value)} aria-label="Show activity for">
                    <option value="">Everyone</option>
                    {(data.employees || []).map((e) => <option key={e._id} value={e._id}>{e.name}</option>)}
                  </select>
                </div>
              </div>
              {feed.length ? (
                <ul className="mt-3 divide-y divide-white/8 max-h-[28rem] overflow-y-auto text-sm">
                  {feed.map((f, i) => (
                    <li key={`${f.at}-${i}`} className="py-2 flex gap-3">
                      <span className="text-xs text-dusk num w-28 shrink-0">{formatDate(f.at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}</span>
                      <span className="text-mist">
                        {!f.text.includes(f.name) && <span className="text-beam">{f.name} </span>}
                        {f.text}
                        {' · '}
                        <Link to={f.lead ? `/sales/leads/${f.lead}` : `/user/task-details/${f.task}`} className="text-signal hover:underline">{f.title}</Link>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-dusk mt-3">Nothing happened in this period.</p>}
              {data.feed.length >= 200 && <p className="text-xs text-dusk mt-2">Showing the latest 200 events. Pick a shorter period to see everything.</p>}
            </section>
          </>
        )}
      </div>
    </DashboardLayout>
  );
};

export default TeamPerformance;
