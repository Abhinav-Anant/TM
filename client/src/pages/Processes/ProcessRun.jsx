import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { LuArrowLeft } from 'react-icons/lu';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import FlowCanvas, { autoLayout } from '../../components/FlowCanvas';
import View3D from '../../three/View3D';
import { processFlow } from '../../three/layouts';
import Modal from '../../components/layouts/Modal';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { NotificationContext } from '../../context/notificationContext';
import { UserContext } from '../../context/userContext';
import { RUN_CHIP, STATE_LABEL, dateTime, showValue } from '../../utils/processes';

/** Where one process has got to: the picture, then each step with who has it and what they recorded. */
const ProcessRun = () => {
  const { id } = useParams();
  const { user } = useContext(UserContext);
  const { notifications } = useContext(NotificationContext) || {};
  const [run, setRun] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(() => axiosInstance.get(API_PATHS.PROCESSES.RUN(id))
    .then(({ data }) => setRun(data))
    .catch((e) => setError(e.response?.data?.message || 'Could not load this process')), [id]);

  // A new alert usually means a step moved.
  const latest = notifications?.[0]?._id;
  useEffect(() => { load(); }, [load, latest]);

  const cancel = async () => {
    try {
      await axiosInstance.post(API_PATHS.PROCESSES.CANCEL(id));
      toast.success('Process cancelled');
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not cancel it');
    } finally {
      setConfirming(false);
      load();
    }
  };

  const drawn = useMemo(
    () => run && (run.steps.every((s) => !s.position?.x && !s.position?.y) ? autoLayout(run.steps) : run.steps),
    [run],
  );
  const flow3d = useMemo(() => processFlow(drawn || []), [drawn]);
  const [chip, chipLabel] = RUN_CHIP[run?.status] || RUN_CHIP.running;

  return (
    <DashboardLayout activeMenu="Processes">
      <div className="py-6">
        {user?.role !== 'member' && <Link to="/processes" className="btn btn-sm"><LuArrowLeft /> All processes</Link>}
        {error && <p role="alert" className="chip chip-alert mt-4">{error}</p>}
        {!run && !error && <div className="skeleton h-72 mt-4" />}
        {run && (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3 mt-4">
              <div>
                <h2 className="font-display text-2xl text-beam">{run.title}</h2>
                <p className="text-sm text-mist mt-1">{run.templateName} · started by {run.startedBy} on {dateTime(run.createdAt)}{run.department && ` · ${run.department}`}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`chip ${chip}`}>{chipLabel}</span>
                {run.canCancel && <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirming(true)}>Cancel process</button>}
              </div>
            </div>

            <div className="mt-4">
              <View3D
                name="process" title="Progress in 3D" scene={flow3d} height={340} view={[0.15, 0.85, 1]}
                hint="The glowing block is waiting now; red means it is late. Click a block to see that step."
                onPick={(key) => setSelected(key)}
              />
            </div>

            <div className="mt-4">
              <FlowCanvas
                steps={drawn} selected={selected} onSelect={setSelected}
                subtitle={(s) => (s.state === 'active' ? `${s.taskStatus === 'In Review' ? 'Waiting for approval' : 'With ' + s.assignees.join(', ')}` : STATE_LABEL[s.state])}
              />
            </div>

            <ol className="mt-4 space-y-2.5">
              {run.steps.filter((s) => !selected || s.key === selected).map((s) => (
                <li key={s.key} className={`panel p-4 ${s.state === 'skipped' || s.state === 'waiting' ? 'opacity-60' : ''}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[15px] font-medium text-beam">
                      {s.task ? <Link to={`/user/task-details/${s.task}`} className="hover:text-signal">{s.name}</Link> : s.name}
                    </p>
                    <div className="flex items-center gap-2">
                      {s.state === 'active' && new Date(s.dueAt) < new Date() && <span className="chip chip-alert">Late</span>}
                      <span className={`chip ${s.state === 'done' ? 'chip-done' : s.state === 'active' ? 'chip-signal' : 'chip-mist'}`}>{s.taskStatus === 'Cancelled' ? 'Cancelled' : STATE_LABEL[s.state]}</span>
                    </div>
                  </div>
                  {s.task && (
                    <p className="text-xs text-dusk mt-1.5">
                      {s.assignees.join(', ')} · {s.state === 'done' ? `finished ${dateTime(s.completedAt)}` : `due ${dateTime(s.dueAt)}`}
                    </p>
                  )}
                  {s.fields.some((f) => s.values[f.key] !== undefined && s.values[f.key] !== '') && (
                    <dl className="mt-2 text-[13px] grid sm:grid-cols-2 gap-x-6 gap-y-1">
                      {s.fields.filter((f) => s.values[f.key] !== undefined && s.values[f.key] !== '').map((f) => (
                        <div key={f.key} className="flex gap-2">
                          <dt className="text-mist">{f.label}:</dt>
                          <dd className="text-beam">
                            {f.type === 'file'
                              ? s.values[f.key].map((file) => <a key={file.url} href={file.url} target="_blank" rel="noopener noreferrer" className="text-signal hover:underline mr-2">{file.name}</a>)
                              : showValue(f, s.values[f.key])}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </li>
              ))}
            </ol>
            {selected && <button type="button" className="btn btn-sm mt-3" onClick={() => setSelected(null)}>Show all steps</button>}
          </>
        )}
      </div>

      <Modal isOpen={confirming} onClose={() => setConfirming(false)} title="Cancel process">
        <p className="text-sm text-mist">Cancel "{run?.title}"? Its unfinished tasks are cancelled too. This cannot be undone.</p>
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" className="btn" onClick={() => setConfirming(false)}>Keep it</button>
          <button type="button" className="btn btn-danger" onClick={cancel}>Cancel process</button>
        </div>
      </Modal>
    </DashboardLayout>
  );
};

export default ProcessRun;
