import React, { useCallback, useContext, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { LuPencil, LuPlay, LuPlus, LuTrash2, LuWorkflow } from 'react-icons/lu';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import Modal from '../../components/layouts/Modal';
import DeleteAlert from '../../customcomponent/DeleteAlert';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { UserContext } from '../../context/userContext';
import { RUN_CHIP, dateTime } from '../../utils/processes';

const TABS = [['running', 'In progress'], ['completed', 'Finished'], ['cancelled', 'Cancelled'], ['templates', 'Process designs']];

/** Admins design processes and start them; heads start them and follow their department's. */
const Processes = () => {
  const { user } = useContext(UserContext);
  const navigate = useNavigate();
  const isAdmin = user?.role === 'admin';
  const [tab, setTab] = useState('running');
  const [runs, setRuns] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(null); // { template, title, department }
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [t, r] = await Promise.all([
        axiosInstance.get(API_PATHS.PROCESSES.TEMPLATES),
        tab === 'templates' ? null : axiosInstance.get(API_PATHS.PROCESSES.RUNS, { params: { status: tab } }),
      ]);
      setTemplates(t.data.templates);
      setRuns(r ? r.data.runs : []);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not load processes');
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    axiosInstance.get(API_PATHS.DEPARTMENTS.GET_ALL)
      .then(({ data }) => setDepartments(data.departments || data || []))
      .catch(() => {});
  }, []);

  const open = (template) => setStarting({ template, title: '', department: isAdmin ? '' : departments[0]?._id || '' });

  const start = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const { data } = await axiosInstance.post(API_PATHS.PROCESSES.START(starting.template), { title: starting.title, department: starting.department || null });
      toast.success('Process started');
      navigate(`/processes/runs/${data._id}`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not start the process');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    try {
      await axiosInstance.delete(API_PATHS.PROCESSES.TEMPLATE(deleting._id));
      toast.success('Process design deleted');
      load();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not delete it');
    } finally {
      setDeleting(null);
    }
  };

  const startable = templates.filter((t) => t.active);

  return (
    <DashboardLayout activeMenu="Processes">
      <div className="py-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2.5 font-display text-2xl text-beam"><LuWorkflow className="text-ice" /> Processes</h2>
            <p className="text-sm text-mist mt-1.5">Repeatable jobs made of steps. Finishing one step hands the work to the next person.</p>
          </div>
          <div className="flex gap-2">
            {startable.length > 0 && <button type="button" className="btn btn-primary" onClick={() => open(startable[0]._id)}><LuPlay /> Start a process</button>}
            {isAdmin && <Link to="/processes/design/new" className="btn"><LuPlus /> New design</Link>}
          </div>
        </div>

        <div className="flex p-1 rounded-xl panel-sunken w-fit max-w-full overflow-x-auto mt-5" role="tablist" aria-label="Processes">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${tab === id ? 'bg-signal text-ink' : 'text-mist hover:text-beam'}`}>
              {label}
            </button>
          ))}
        </div>

        {loading ? <div className="skeleton h-40 mt-4" /> : tab === 'templates' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 mt-4">
            {templates.map((t) => (
              <article key={t._id} className={`panel p-5 ${t.active ? '' : 'opacity-60'}`}>
                <h3 className="font-display text-base text-beam">{t.name}</h3>
                <p className="text-xs text-dusk mt-0.5">{t.steps.length} steps{t.active ? '' : ' · switched off'}</p>
                {t.description && <p className="text-[13px] text-mist mt-2 line-clamp-2">{t.description}</p>}
                <p className="text-xs text-dusk mt-2 line-clamp-2">{t.steps.map((s) => s.name).join(', ')}</p>
                <div className="flex gap-2 mt-4">
                  {t.active && <button type="button" className="btn btn-sm btn-primary" onClick={() => open(t._id)}><LuPlay /> Start</button>}
                  {isAdmin && <Link to={`/processes/design/${t._id}`} className="btn btn-sm"><LuPencil /> Edit</Link>}
                  {isAdmin && <button type="button" className="btn btn-sm px-2.5" aria-label={`Delete ${t.name}`} onClick={() => setDeleting(t)}><LuTrash2 /></button>}
                </div>
              </article>
            ))}
            {templates.length === 0 && <p className="text-sm text-dusk">{isAdmin ? 'No process designs yet. Use New design to make the first one.' : 'No processes have been set up yet. An admin designs them.'}</p>}
          </div>
        ) : (
          <ul className="mt-4 space-y-2.5">
            {runs.map((run) => (
              <li key={run._id}>
                <Link to={`/processes/runs/${run._id}`} className="panel block p-4 hover:bg-white/5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[15px] font-medium text-beam">{run.title} <span className="text-dusk font-normal">· {run.templateName}</span></p>
                    <div className="flex items-center gap-2">
                      {run.overdue && <span className="chip chip-alert">Late</span>}
                      <span className={`chip ${RUN_CHIP[run.status][0]}`}>{RUN_CHIP[run.status][1]}</span>
                      <span className="text-xs text-dusk num">{run.done} of {run.total} steps</span>
                    </div>
                  </div>
                  <div className="h-1 rounded-full bg-white/8 mt-3 overflow-hidden"><div className="h-full bg-done" style={{ width: `${run.total ? (run.done / run.total) * 100 : 0}%` }} /></div>
                  {run.open.map((s) => (
                    <p key={String(s.task)} className="text-xs text-mist mt-2">
                      {run.status === 'running' ? 'Now: ' : 'Stopped at: '}<span className="text-beam">{s.name}</span> with {s.assignees.join(', ') || 'nobody'}, due {dateTime(s.dueAt)}
                    </p>
                  ))}
                </Link>
              </li>
            ))}
            {runs.length === 0 && <li className="panel p-6 text-sm text-dusk">{tab === 'running' ? 'Nothing is in progress.' : 'Nothing here yet.'}</li>}
          </ul>
        )}
      </div>

      <Modal isOpen={Boolean(starting)} onClose={() => setStarting(null)} title="Start a process">
        {starting && (
          <form onSubmit={start} className="space-y-4">
            <div>
              <label className="field-label" htmlFor="run-template">Process</label>
              <select id="run-template" className="field w-full" value={starting.template} onChange={(e) => setStarting({ ...starting, template: e.target.value })}>
                {startable.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="run-title">What is it for?</label>
              <input id="run-title" className="field w-full" required maxLength={160} value={starting.title} placeholder="e.g. Sharma Traders, Baner" onChange={(e) => setStarting({ ...starting, title: e.target.value })} />
            </div>
            <div>
              <label className="field-label" htmlFor="run-department">Department</label>
              <select id="run-department" className="field w-full" value={starting.department} onChange={(e) => setStarting({ ...starting, department: e.target.value })}>
                <option value="">No department</option>
                {departments.map((d) => <option key={d._id} value={d._id}>{d.name}</option>)}
              </select>
              <p className="text-[11px] text-dusk mt-1.5">Steps given to "the department head" go to this department's head, or to the admins if there is none.</p>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="btn" onClick={() => setStarting(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Starting' : 'Start'}</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal isOpen={Boolean(deleting)} onClose={() => setDeleting(null)} title="Delete process design">
        <DeleteAlert content={`Delete "${deleting?.name}"? Processes already started keep going.`} onDelete={remove} />
      </Modal>
    </DashboardLayout>
  );
};

export default Processes;
