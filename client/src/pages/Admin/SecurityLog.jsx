import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { addDays, dayKey, formatDate } from '../../utils/dates';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';

const LIVE_EVERY_MS = 5000;
const TARGET_LINKS = { tasks: (id) => `/user/task-details/${id}`, leads: (id) => `/sales/leads/${id}`, projects: (id) => `/projects/${id}` };

/**
 * Who did what on the portal. Admins are never logged. With no dates it is the live tail
 * (the latest 100 lines, refreshed every few seconds); with dates it pages back through
 * the last 30 days, 100 lines at a time.
 */
const SecurityLog = () => {
  const [entries, setEntries] = useState([]);
  const [users, setUsers] = useState([]);
  const [filters, setFilters] = useState({ user: '', from: '', to: '' });
  const [paused, setPaused] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [retention, setRetention] = useState(30);
  const live = !filters.from && !filters.to && !paused;
  const inFlight = useRef(false);

  const fetchPage = useCallback(async (before) => {
    const params = { tzOffset: new Date().getTimezoneOffset() };
    if (filters.user) params.user = filters.user;
    if (filters.from) params.from = filters.from;
    if (filters.to) params.to = filters.to;
    if (filters.from && !filters.to) params.to = dayKey();
    if (filters.to && !filters.from) params.from = dayKey(addDays(new Date(), -retention));
    if (before) params.before = before;
    const { data } = await axiosInstance.get(API_PATHS.AUDIT, { params });
    setRetention(data.retentionDays);
    return data.entries;
  }, [filters, retention]);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const page = await fetchPage();
      setEntries(page);
      setMore(page.length === 100);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the security log.');
    } finally {
      inFlight.current = false;
    }
  }, [fetchPage]);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, LIVE_EVERY_MS);
    return () => clearInterval(timer);
  }, [live, refresh]);

  useEffect(() => {
    axiosInstance.get(API_PATHS.USERS.GET_ALL_USERS).then(({ data }) => setUsers(Array.isArray(data) ? data : [])).catch(() => {});
  }, []);

  const loadOlder = async () => {
    setPaused(true); // paging back while the tail refreshes would yank the list away
    const page = await fetchPage(entries[entries.length - 1]?.at);
    setEntries((list) => [...list, ...page]);
    setMore(page.length === 100);
  };

  const set = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));
  const minDay = dayKey(addDays(new Date(), -retention));
  const today = dayKey();

  return (
    <DashboardLayout activeMenu="Security Log">
      <div className="py-6 space-y-4">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl text-beam">Security log</h2>
            <p className="text-sm text-mist mt-1">Everything your team does on the portal, kept for {retention} days. Admin activity is not recorded.</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-mist">
              Person
              <select className="field py-2 mt-1 cursor-pointer" value={filters.user} onChange={set('user')}>
                <option value="">Everyone</option>
                {users.filter((u) => u.role !== 'admin').map((u) => <option key={u._id} value={u._id}>{u.name}</option>)}
              </select>
            </label>
            <label className="text-xs text-mist">
              From
              <input type="date" className="field py-2 mt-1" value={filters.from} min={minDay} max={filters.to || today} onChange={set('from')} />
            </label>
            <label className="text-xs text-mist">
              To
              <input type="date" className="field py-2 mt-1" value={filters.to} min={filters.from || minDay} max={today} onChange={set('to')} />
            </label>
            {(filters.from || filters.to) ? (
              <button type="button" className="btn btn-sm" onClick={() => { setFilters((f) => ({ ...f, from: '', to: '' })); setPaused(false); }}>Back to live</button>
            ) : (
              <button type="button" className="btn btn-sm" onClick={() => setPaused((p) => !p)} aria-pressed={!paused}>
                <span className={`w-2 h-2 rounded-full ${live ? 'bg-done animate-pulse' : 'bg-dusk'}`} />
                {live ? 'Live' : 'Paused'}
              </button>
            )}
          </div>
        </header>

        {error && <p role="alert" className="chip chip-alert w-full justify-start">{error}</p>}

        <section className="panel p-5">
          <p className="text-xs text-dusk mb-2">
            {live ? `Latest ${Math.min(entries.length, 100)} actions, updating every ${LIVE_EVERY_MS / 1000} seconds.` : `${entries.length} action${entries.length === 1 ? '' : 's'} shown.`}
          </p>
          {entries.length === 0 ? (
            <p className="text-sm text-dusk py-6 text-center">Nothing recorded for this view.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-dusk">
                    <th scope="col" className="py-2 pr-4 font-medium">When</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Who</th>
                    <th scope="col" className="py-2 pr-4 font-medium">What</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Result</th>
                    <th scope="col" className="py-2 font-medium">IP address</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => {
                    const link = e.target?.id && TARGET_LINKS[e.target.kind]?.(e.target.id);
                    return (
                      <tr key={e._id} className="border-t border-white/8 align-top">
                        <td className="py-2 pr-4 num text-mist whitespace-nowrap" title={formatDate(e.at, { dateStyle: 'full', timeStyle: 'medium' })}>{formatDate(e.at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}</td>
                        <td className="py-2 pr-4 text-beam whitespace-nowrap">{e.name || e.email || 'Unknown'}{e.role && <span className="block text-xs text-dusk">{e.role}</span>}</td>
                        <td className="py-2 pr-4 text-mist">
                          {e.action}
                          {e.targetTitle && <> · {link ? <Link to={link} className="text-signal hover:underline">{e.targetTitle}</Link> : <span className="text-beam">{e.targetTitle}</span>}</>}
                          <span className="block text-xs text-dusk font-mono">{e.method} {e.path}</span>
                        </td>
                        <td className="py-2 pr-4">
                          {e.status >= 400 ? <span className="chip chip-alert num">Failed {e.status}</span> : <span className="chip chip-done">OK</span>}
                        </td>
                        <td className="py-2 num text-dusk whitespace-nowrap">{e.ip}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {more && !live && <button type="button" className="btn btn-sm mt-4" onClick={loadOlder}>Load older</button>}
          {more && live && <button type="button" className="btn btn-sm mt-4" onClick={loadOlder}>Pause and load older</button>}
        </section>
      </div>
    </DashboardLayout>
  );
};

export default SecurityLog;
