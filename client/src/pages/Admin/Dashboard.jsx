import React, { useContext, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import { UserContext } from '../../context/userContext';
import useUserAuth from '../../hooks/useUserAuth';
import { useNavigate } from 'react-router-dom';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { LONG_DATE, addDays, dayKey, formatDate, ist, startOfIsoWeek } from '../../utils/dates';
import { stageChip } from '../../utils/leadFormat';

const STAGES = ['New', 'Contacted', 'Qualified', 'Demo', 'Proposal', 'Negotiation', 'Won', 'Lost'];
import { LuArrowRight } from 'react-icons/lu';
import CustomPieChart from '../../components/Charts/CustomPieChart';
import { basePathFor, hasModule } from '../../utils/roles';
import Drill, { DrillCount } from '../../components/Drill';
import { tasksUrl, dayStart } from '../../utils/drill';
import { BriefingCard, HealthCard } from '../../components/AiSummary';
import View3D from '../../three/View3D';
import { departments as departmentScene, workload } from '../../three/layouts';

/** "Good morning" at 11pm is a bug people notice. */
const greet = () => {
  const hour = ist().hours;
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
};

const Dashboard = () => {
  useUserAuth();
  const { user } = useContext(UserContext);
  const navigate = useNavigate();
  const [dashboardData, setDashboardData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [manager, setManager] = useState(null);
  const [company, setCompany] = useState(null);
  // Who has what: '' is everyone in scope, otherwise a department id. The range counts leads created in it.
  const [whwDept, setWhwDept] = useState('');
  const [whwRange, setWhwRange] = useState(() => ({ from: dayKey(addDays(Date.now(), -29)), to: dayKey() }));

  useEffect(() => {
    if (!whwRange.from || !whwRange.to || whwRange.from > whwRange.to) return;
    // A quick second tab click must not be overwritten by the first tab's late reply.
    let stale = false;
    axiosInstance.get(API_PATHS.TASKS.MANAGER_DASHBOARD, {
      params: { tzOffset: new Date().getTimezoneOffset(), department: whwDept || undefined, ...whwRange },
    }).then(({ data }) => { if (!stale) setManager(data); })
      .catch((error) => { if (!stale) toast.error(error.response?.data?.message || 'Could not load who has what'); });
    return () => { stale = true; };
  }, [whwDept, whwRange]);

  useEffect(() => {
    const load = async () => {
      try {
        if (user?.role === 'admin') {
          axiosInstance.get(API_PATHS.TASKS.COMPANY_DASHBOARD, { params: { tzOffset: new Date().getTimezoneOffset() } })
            .then(({ data }) => setCompany(data)).catch(() => {});
        }
        const response = await axiosInstance.get(API_PATHS.TASKS.GET_DASHBOARD_DATA);
        if (response.data) setDashboardData(response.data.data);
      } catch (error) {
        console.error('Error fetching dashboard data:', error);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [user?.role]);

  const team3d = useMemo(() => workload(manager?.employees || []), [manager]);
  const departments3d = useMemo(() => departmentScene(manager?.departments || []), [manager]);

  const d = dashboardData || {};
  const pieData = [
    { status: 'To Do', count: d.pendingTasksCount || 0 },
    { status: 'In Progress', count: d.inProgressTasksCount || 0 },
    { status: 'In Review', count: d.inReviewTasksCount || 0 },
    { status: 'Completed', count: d.completedTasksCount || 0 },
  ];

  // A non-zero count opens exactly the rows behind it: that person's leads in that stage
  // (created in the chosen range), or their open / overdue tasks. Zero stays plain text.
  const canSeeLeads = hasModule(user, 'leads');
  const go = (path) => navigate(path, { viewTransition: true });
  const leadsLink = (e, stage) => `/sales/leads?${new URLSearchParams({ owner: e._id, name: e.name, stage, ...whwRange })}`;
  const tasksLink = (e, extra) => `${basePathFor(user)}/tasks?${new URLSearchParams({ assignee: e._id, name: e.name, ...extra })}`;
  const countButton = (n, title, path, tone) => (n && path
    ? <button type="button" title={title} onClick={() => go(path)}
        className={`num cursor-pointer rounded px-1.5 underline decoration-dotted underline-offset-4 hover:text-signal focus-visible:outline-2 focus-visible:outline-signal ${tone}`}>{n}</button>
    : <span className={`num ${tone}`}>{n}</span>);

  const withTasks = d.usersWithTasksCount || 0;
  const allUsers = d.allUsersCount || 0;
  const coverage = allUsers ? Math.round((withTasks / allUsers) * 100) : 0;

  return (
    <DashboardLayout activeMenu="Dashboard">
      <div className="py-6 space-y-5">
        <header className="panel p-6">
          <h2 className="font-display text-2xl md:text-3xl text-beam">
            {greet()}, {user?.name || 'there'}
          </h2>
          <p className="text-sm text-mist mt-1.5 num">{formatDate(undefined, LONG_DATE)}</p>
        </header>

        <BriefingCard />

        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-24" />)}
          </div>
        ) : (
          <>
            {user?.role === 'admin' && (
              <section aria-label="Company" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  ['Employees', company?.employees, '/admin/users'],
                  ['Departments', company?.departments, '/admin/departments'],
                  ['Projects', company?.projects, '/projects'],
                  ['Active projects', company?.activeProjects, '/projects?status=Active'],
                ].map(([label, value, to]) => (
                  <Drill key={label} to={to} title={`Open ${label.toLowerCase()}`} className="panel p-5">
                    <p className="text-[11px] uppercase tracking-wide text-dusk">{label}</p>
                    <p className="font-display text-3xl num mt-1 text-beam">{value ?? '–'}</p>
                  </Drill>
                ))}
              </section>
            )}

            <section aria-label="Team headline numbers" className="grid grid-cols-2 lg:grid-cols-6 gap-4">
              {[
                ['Open tasks', manager?.totals.open, 'text-beam', { open: '1', label: 'open tasks' }],
                ['Overdue', manager?.totals.overdue, manager?.totals.overdue ? 'text-alert' : 'text-beam', { due: 'overdue', label: 'overdue tasks' }],
                ['Due today', manager?.totals.dueToday, manager?.totals.dueToday ? 'text-signal' : 'text-beam', { due: 'today', label: 'tasks due today' }],
                ['Blocked', manager?.totals.blocked, manager?.totals.blocked ? 'text-alert' : 'text-beam', { status: 'Blocked', label: 'blocked tasks' }],
                ['In review', manager?.totals.inReview, 'text-signal', { status: 'In Review', label: 'tasks in review' }],
                ['Done this week', manager?.totals.completedThisWeek, 'text-done', { status: 'Completed', completedAfter: dayStart(dayKey(startOfIsoWeek())), label: 'tasks completed this week' }],
              ].map(([label, value, tone, params]) => (
                <Drill key={label} to={tasksUrl(user, params)} title={`Open ${params.label}`} className="panel p-5">
                  <p className="text-[11px] uppercase tracking-wide text-dusk">{label}</p>
                  <p className={`font-display text-3xl num mt-1 ${tone}`}>{value ?? '–'}</p>
                </Drill>
              ))}
            </section>

            <View3D
              name="workload" title="Team workload" scene={team3d} height={380}
              hint="One tower per person: height is open tasks, red is overdue. Click a tower to open the tasks, drag to turn."
              onPick={(e) => go(tasksLink(e, { open: '1' }))}
            />
            {manager?.departments?.length > 1 && (
              <View3D
                name="departments" title="Departments" scene={departments3d} height={260} view={[0, 0.45, 1]}
                hint="A bigger ball is more open work. Red or amber means some of it is late. Click one to see its people."
                onPick={(dep) => setWhwDept(dep._id)}
              />
            )}

            <section className="panel p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-base text-beam">Who has what</h3>
                <div className="flex items-center gap-2 text-xs text-mist">
                  <label htmlFor="whw-from">From</label>
                  <input id="whw-from" type="date" className="field w-auto py-1.5" value={whwRange.from} max={whwRange.to}
                    onChange={(e) => setWhwRange((r) => ({ ...r, from: e.target.value }))} />
                  <label htmlFor="whw-to">to</label>
                  <input id="whw-to" type="date" className="field w-auto py-1.5" value={whwRange.to} min={whwRange.from}
                    onChange={(e) => setWhwRange((r) => ({ ...r, to: e.target.value }))} />
                </div>
              </div>
              {/* Same pill-strip look as the task status tabs; scrolls on a phone. */}
              <div className="max-w-full overflow-x-auto no-scrollbar -mx-1 px-1 mt-3">
                <div className="flex items-center gap-1 p-1 rounded-xl panel-sunken w-max" role="tablist" aria-label="Departments">
                  {[{ _id: '', name: 'Everyone' }, ...(manager?.departments || [])].map((dep) => {
                    const current = whwDept === dep._id;
                    return (
                      <button key={dep._id || 'all'} type="button" role="tab" aria-selected={current} onClick={() => setWhwDept(dep._id)}
                        className={`relative px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors duration-200 ${current ? 'text-ink' : 'text-mist hover:text-beam'}`}>
                        {current && <span className="absolute inset-0 rounded-lg bg-signal" />}
                        <span className="relative">{dep.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              {whwDept && (
                <div className="mt-3">
                  <HealthCard
                    key={whwDept}
                    url={API_PATHS.AI.DEPARTMENT_HEALTH(whwDept)}
                    title={`How ${(manager?.departments || []).find((dep) => dep._id === whwDept)?.name || 'this department'} is doing`}
                  />
                </div>
              )}
              <div className="overflow-x-auto mt-3">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-dusk">
                      <th className="py-2 pr-4 font-medium">Employee</th>
                      {STAGES.map((stage) => (
                        <th key={stage} className="py-2 px-2 font-medium text-center">
                          <span className={`chip ${stageChip(stage)}`}>{stage}</span>
                        </th>
                      ))}
                      <th className="py-2 px-4 font-medium text-right" title="Open tasks">Open</th>
                      <th className="py-2 pl-4 font-medium text-right" title="Overdue tasks">Overdue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(manager?.employees || []).map((e) => (
                      <tr key={e._id} className="border-t border-white/8">
                        <td className="py-2.5 pr-4">
                          <button
                            type="button" className="text-beam hover:text-signal cursor-pointer text-left"
                            onClick={() => navigate(`${basePathFor(user)}/tasks?assignee=${e._id}&name=${encodeURIComponent(e.name)}`, { viewTransition: true })}
                          >
                            {e.name}
                          </button>
                        </td>
                        {STAGES.map((stage) => {
                          const n = e.leads?.[stage] || 0;
                          return (
                            <td key={stage} className="py-2.5 px-2 text-center">
                              {countButton(n, `${e.name}: ${stage} leads`, canSeeLeads && leadsLink(e, stage), n ? 'text-beam' : 'text-dusk')}
                            </td>
                          );
                        })}
                        <td className="py-2.5 px-4 text-right">{countButton(e.open, `${e.name}: open tasks`, tasksLink(e, { open: '1' }), 'text-beam')}</td>
                        <td className="py-2.5 pl-4 text-right">
                          {countButton(e.overdue, `${e.name}: overdue tasks`, tasksLink(e, { due: 'overdue' }), e.overdue ? 'text-alert font-medium' : 'text-dusk')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {manager && manager.employees.length === 0 && <p className="text-sm text-dusk py-4">No people to show yet.</p>}
              </div>
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <section className="panel p-6 lg:col-span-2">
                <h3 className="font-display text-base text-beam">Where the work stands</h3>
                <CustomPieChart data={pieData} onSelect={(e) => e.count && go(tasksUrl(user, { status: e.status, label: `${e.status} tasks` }))} />
              </section>

              <section className="panel p-6 flex flex-col">
                <h3 className="font-display text-base text-beam">Team coverage</h3>
                <p className="text-sm text-mist mt-1">How much of the team currently has work assigned.</p>

                {/* Two counts where one contains the other is a part-to-whole,
                    so it reads as a meter rather than two bars side by side. */}
                <div className="mt-auto pt-8">
                  <p className="font-display text-4xl text-beam num leading-none">
                    <DrillCount value={withTasks} to={`${basePathFor(user)}/users`} title="Open the team" />
                    <span className="text-xl text-dusk"> / {allUsers}</span>
                  </p>
                  <p className="text-xs text-dusk mt-2">people have at least one task</p>

                  <div className="w-full h-1.5 rounded-full bg-white/8 overflow-hidden mt-4">
                    <div
                      className="h-full rounded-full bg-signal text-signal transition-[width] duration-700 ease-out"
                      style={{ width: `${coverage}%`, boxShadow: '0 0 12px 0 currentColor' }}
                    />
                  </div>
                  <p className="text-xs text-mist mt-2 num">{coverage}% covered</p>
                </div>

                <button
                  className="btn mt-6"
                  onClick={() => navigate(`${basePathFor(user)}/users`, { viewTransition: true })}
                >
                  View the team <LuArrowRight />
                </button>
              </section>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
};

export default Dashboard;
