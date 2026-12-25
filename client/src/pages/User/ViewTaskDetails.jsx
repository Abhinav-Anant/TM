import React, { useContext, useEffect, useState, useRef } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { API_PATHS } from '../../utils/apiPaths';
import axiosInstance from '../../utils/axiosInstance';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import { durationText, formatDate, isPastDay } from '../../utils/dates';
import AvatarGroup from '../../components/layouts/AvatarGroup';
import Progress from '../../components/layouts/Progress';
import TaskComments from '../../components/TaskComments';
import RecordMessages from '../../components/RecordMessages';
import { categoryColor, statusChip, priorityChip, SETTABLE_STATUS_DATA } from '../../utils/data';
import ProcessStepPanel from '../../components/ProcessStepPanel';
import { TagChips, WaitingBanner, WatchButton, Subtasks, BlockedBy, ActivityTimeline, TimeTracker } from '../../components/TaskExtras';
import { reminderLabel } from '../../utils/helper';
import { describeRecurrence } from '../../utils/recurrence';
import { LuPaperclip } from 'react-icons/lu';
import { UserContext } from '../../context/userContext';
import { LuSquareArrowUpRight, LuTriangleAlert, LuCheck, LuRepeat, LuArrowLeft } from 'react-icons/lu';
import toast from 'react-hot-toast';

// The one next step for this task, picked from its status, so there is never a
// "Mark as done" that looks ready when the task is not. The server still
// enforces blockers and review sign-off; this only decides what to offer.
const NextStep = ({ task, busy, onStart, onFinish, onReopen }) => {
  const finishLabel = task.requiresReview && !task.canReview ? "Submit for review" : "Mark as done";
  const waitingFor = task.waitingFor || [];

  if (["Completed", "Cancelled"].includes(task.status)) {
    return (
      <p className="text-sm text-mist">
        This task is {task.status.toLowerCase()}.{" "}
        <button type="button" className="text-signal hover:underline disabled:opacity-50" disabled={busy} onClick={onReopen}>
          Reopen
        </button>
      </p>
    );
  }

  if (task.status === "In Review") {
    // The reviewer gets Approve / Send back above instead.
    if (task.canReview) return null;
    const names = task.reviewerNames || [];
    return (
      <div className="space-y-2">
        <button type="button" className="btn btn-primary w-full" disabled>Waiting for approval</button>
        <p className="text-sm text-dusk">
          {names.length ? `Submitted. Waiting for ${names.join(" or ")} to approve.` : "Submitted. Waiting for approval."}
        </p>
      </div>
    );
  }

  const label = task.status === "To Do" ? "Start work" : finishLabel;
  const reason = waitingFor.length
    ? `Blocked: waiting for ${waitingFor.join(", ")}.`
    : task.status === "Blocked"
      ? "Blocked. Set the status to In Progress when you can carry on."
      : null;

  return (
    <div className="space-y-2">
      <button
        type="button"
        className="btn btn-primary w-full"
        disabled={busy || Boolean(reason)}
        onClick={task.status === "To Do" ? onStart : onFinish}
      >
        {label}
      </button>
      {reason && <p className="text-sm text-alert">{reason}</p>}
    </div>
  );
};

const ViewTaskDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useContext(UserContext);
  const [task, setTask] = useState(null);
  const [reviewNote, setReviewNote] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [attaching, setAttaching] = useState(false);
  // A process step's form saves itself before the step is handed in (ProcessStepPanel fills this).
  const saveForm = useRef(null);

  // The server re-checks permission; canReview only decides whether to show the buttons.
  const review = async (action) => {
    setReviewing(true);
    try {
      const { data } = await axiosInstance.put(API_PATHS.TASKS.REVIEW_TASK(id), { action, note: reviewNote });
      setTask({ ...data.task, canReview: task.canReview });
      setReviewNote("");
      toast.success(action === "approve" ? "Approved" : "Sent back");
    } catch (error) {
      toast.error(error.response?.data?.message || "That did not go through.");
    } finally {
      setReviewing(false);
    }
  };

  // Asking for Completed is enough: the server turns it into In Review when
  // the task needs sign-off from someone else. Refetch because the status
  // response is not populated.
  const finish = async () => {
    setReviewing(true);
    try {
      if (saveForm.current && !(await saveForm.current())) return;
      const { data } = await axiosInstance.put(API_PATHS.TASKS.UPDATE_TASK_STATUS(id), { status: "Completed" });
      await getTaskDetailsById();
      toast.success(data.updatedTask?.status === "In Review" ? "Submitted for review" : "Marked as done");
    } catch (error) {
      toast.error(error.response?.data?.message || "That did not go through.");
    } finally {
      setReviewing(false);
    }
  };

  const startWork = async () => {
    setReviewing(true);
    await setStatus("In Progress");
    setReviewing(false);
  };

  const reopen = async () => {
    setReviewing(true);
    await setStatus("To Do");
    setReviewing(false);
  };

  // Hand-set statuses (not Completed / In Review - those have their own buttons).
  const setStatus = async (status) => {
    try {
      await axiosInstance.put(API_PATHS.TASKS.UPDATE_TASK_STATUS(id), { status });
      await getTaskDetailsById();
    } catch (error) {
      toast.error(error.response?.data?.message || "That did not go through.");
    }
  };

  // Pick files -> upload them -> attach them to this task. Anyone who can open the task may.
  const addFiles = async (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = '';
    if (!files.length) return;
    setAttaching(true);
    try {
      const form = new FormData();
      files.forEach((file) => form.append('files', file));
      const { data } = await axiosInstance.post(API_PATHS.TASKS.UPLOAD_ATTACHMENTS, form, {
        headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120000,
      });
      const attached = await axiosInstance.post(API_PATHS.TASKS.ATTACH(id), { urls: data.urls });
      setTask((prev) => ({ ...prev, attachments: attached.data.attachments }));
      toast.success(files.length === 1 ? 'File added' : 'Files added');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not add the file.');
    } finally {
      setAttaching(false);
    }
  };

  const getTaskDetailsById = async () => {
    try {
      const response = await axiosInstance.get(API_PATHS.TASKS.GET_TASK_BY_ID(id));
      if (response.data) setTask(response.data)
    } catch (error) {
      console.error("Error fetching task", error)
    }
  };

  const updateTodoChecklist = async (index) => {
    const todoChecklist = [...(task?.todoChecklist || [])];
    if (!todoChecklist[index]) return;

    todoChecklist[index] = { ...todoChecklist[index], completed: !todoChecklist[index].completed };

    try {
      const response = await axiosInstance.put(
        API_PATHS.TASKS.UPDATE_TODO_CHECKLIST(id),
        { todoChecklist }
      );
      if (response.status === 200) {
        // Only what ticking changes: the reply does not carry the department, project or blockers in full.
        const { todoChecklist: items, progress, status, completedAt } = response.data.task;
        setTask((prev) => ({ ...prev, todoChecklist: items, progress, status, completedAt }));
      }
    } catch (error) {
      console.error("Error updating checklist", error);
    }
  };

  useEffect(() => {
    if (id) getTaskDetailsById()
  }, [id])

  const isOverdue = task && task.dueDate && !["Completed", "Cancelled"].includes(task.status) && isPastDay(task.dueDate);
  const doneCount = (task?.todoChecklist || []).filter((t) => t.completed).length;

  if (!task) {
    return (
      <DashboardLayout activeMenu="My Tasks">
        <div className="py-6 space-y-4">
          <div className="skeleton h-40" />
          <div className="skeleton h-72" />
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout activeMenu="My Tasks">
      <div className="pt-6">
        <button type="button" className="btn btn-sm" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/my-work"))}>
          <LuArrowLeft /> Back
        </button>
      </div>
      <div className="py-4 grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        <div className="lg:col-span-2 space-y-4">
          <div className="panel p-6 md:p-8">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h2 className="font-display text-2xl text-beam leading-snug">{task.title}</h2>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span className={`chip border ${categoryColor(task.category || 'General')}`}>
                  {task.category || 'General'}
                </span>
                <span className={`chip ${statusChip(task.status)}`}>{task.status}</span>
                {task.recurrence && task.recurrence !== "none" && (
                  <span className="chip chip-mist flex items-center gap-1"><LuRepeat /> {describeRecurrence(task.recurrence, task.recurrenceRule)}</span>
                )}
              </div>
            </div>

            {(task.project || task.department) && (
              <p className="text-xs text-dusk mt-3">
                {task.project && <>Project: <Link to={`/projects/${task.project._id}`} className="text-signal hover:underline">{task.project.name}</Link></>}
                {task.project && task.department && ' · '}
                {task.department && <>Department: {task.department.name}</>}
              </p>
            )}

            <WaitingBanner waitingFor={task.waitingFor} />

            {task.description && (
              <p className="text-sm text-mist leading-relaxed mt-4 whitespace-pre-wrap">
                {task.description}
              </p>
            )}

            <div className="mt-4"><TagChips tags={task.tags} /></div>

            {task.flow?.run && <ProcessStepPanel key={`${id}-${['In Review', 'Completed', 'Cancelled'].includes(task.status)}`} taskId={id} saveRef={saveForm} />}

            <div className="mt-8">
              <div className="flex items-baseline justify-between mb-3">
                <h3 className="font-display text-sm text-beam">Checklist</h3>
                <span className="text-xs text-dusk num">
                  {doneCount} of {task.todoChecklist?.length || 0} done
                </span>
              </div>

              <ul className="space-y-1.5">
                {task.todoChecklist?.map((item, index) => (
                  <TodoChecklist
                    key={item._id || `todo_${index}`}
                    text={item.text}
                    isChecked={item?.completed}
                    onChange={() => updateTodoChecklist(index)}
                  />
                ))}
                {(task.todoChecklist || []).length === 0 && (
                  <li className="text-sm text-dusk">No checklist on this task.</li>
                )}
              </ul>
            </div>

            <Subtasks task={task} onChange={(subtasks) => setTask((prev) => ({ ...prev, subtasks }))} />

            <div className="mt-8">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-display text-sm text-beam">Attachments</h3>
                <label className={`btn btn-sm cursor-pointer ${attaching ? 'opacity-60 pointer-events-none' : ''}`}>
                  <LuPaperclip /> {attaching ? 'Uploading' : 'Add files'}
                  <input type="file" multiple className="sr-only" onChange={addFiles} disabled={attaching} />
                </label>
              </div>
              <div className="space-y-2">
                {(task.attachments || []).map((link, index) => (
                  <Attachment key={`link_${index}`} link={link} />
                ))}
                {!task.attachments?.length && <p className="text-sm text-dusk">No files yet.</p>}
              </div>
            </div>

            <ActivityTimeline activity={task.activity} />

            <TaskComments
              taskId={id}
              people={task.assignedTo || []}
              comments={task.comments || []}
              onChange={(comments) => setTask((prev) => ({ ...prev, comments }))}
            />

            <RecordMessages kind="task" id={id} className="mt-8 pt-6 border-t border-white/8" />
          </div>
        </div>

        {/* Everything you check without reading: who, when, how far along. */}
        <aside className="panel p-6 lg:sticky lg:top-[89px] space-y-6">
          {task.status === "In Review" && task.canReview && (
            <div className="space-y-3">
              <label className="field-label" htmlFor="review-note">Waiting for your review</label>
              <textarea
                id="review-note"
                className="field"
                rows={3}
                placeholder="Note for the assignee (sent with Send back)"
                value={reviewNote}
                onChange={({ target }) => setReviewNote(target.value)}
              />
              <div className="flex gap-2">
                <button className="btn btn-primary" disabled={reviewing} onClick={() => review("approve")}>Approve</button>
                <button className="btn" disabled={reviewing} onClick={() => review("reject")}>Send back</button>
              </div>
            </div>
          )}
          <WatchButton
            taskId={id}
            isWatching={task.isWatching}
            onChange={(isWatching) => setTask((prev) => ({ ...prev, isWatching }))}
          />
          <NextStep task={task} busy={reviewing} onStart={startWork} onFinish={finish} onReopen={reopen} />

          {["To Do", "In Progress", "Blocked"].includes(task.status) && (
            <div>
              <label className="field-label mb-2 block" htmlFor="task-status">Status</label>
              <select id="task-status" className="field py-2" value={task.status} onChange={(e) => setStatus(e.target.value)}>
                {SETTABLE_STATUS_DATA.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </div>
          )}

          <BlockedBy
            task={task}
            onChange={({ blockedBy, waitingFor }) => setTask((prev) => ({ ...prev, blockedBy, waitingFor }))}
          />

          <TimeTracker
            task={task}
            userId={user?._id}
            isAdmin={user?.role === 'admin'}
            onChange={(time) => setTask((prev) => ({ ...prev, ...time }))}
          />

          <div>
            <p className="field-label mb-2">Progress</p>
            <div className="flex items-baseline justify-between mb-2">
              <span className="font-display text-2xl text-beam num">{task.progress || 0}%</span>
            </div>
            <Progress progress={task.progress || 0} status={task.status} />
          </div>

          <div>
            <p className="field-label mb-2">Priority</p>
            <span className={`chip ${priorityChip(task.priority)}`}>{task.priority}</span>
          </div>

          <div>
            <p className="field-label mb-2">Due date</p>
            <p className={`text-sm font-medium flex items-center gap-1.5 num ${isOverdue ? 'text-alert' : 'text-beam'}`}>
              {isOverdue && <LuTriangleAlert className="shrink-0" />}
              {task.dueDate ? formatDate(task.dueDate) : 'Not set'}
            </p>
            {task.dueDate && <p className="text-xs text-dusk mt-1">Reminder: {reminderLabel(task.reminder)}</p>}
            {isOverdue && (
              <p className="text-xs text-alert/80 mt-1">
                Overdue by {durationText(task.dueDate)}.
              </p>
            )}
          </div>

          <div>
            <p className="field-label mb-2">Assigned to</p>
            <AvatarGroup
              avatars={task.assignedTo?.map((item) => item?.profileImageUrl) || []}
              maxVisible={5}
            />
          </div>
        </aside>
      </div>
    </DashboardLayout>
  )
}

export default ViewTaskDetails;

const TodoChecklist = ({ text, isChecked, onChange }) => (
  <li>
    <label className="flex items-center gap-3 panel-sunken rounded-lg px-3.5 py-2.5 cursor-pointer hover:bg-white/6 transition-colors">
      <input
        type="checkbox"
        checked={isChecked}
        onChange={onChange}
        className="sr-only peer"
      />
      {/* A drawn box, so the tick lands in the app's own colours rather than
          the browser's. */}
      <span
        aria-hidden="true"
        className={`grid place-items-center w-[18px] h-[18px] shrink-0 rounded border transition-colors ${
          isChecked ? 'bg-done border-done text-ink' : 'border-white/25 text-transparent'
        } peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-signal peer-focus-visible:outline-offset-2`}
      >
        <LuCheck className="text-[13px]" />
      </span>
      <span className={`text-sm ${isChecked ? 'text-dusk line-through' : 'text-beam'}`}>{text}</span>
    </label>
  </li>
);

const Attachment = ({ link }) => {
  const name = decodeURIComponent(link.split("/").pop() || link).replace(/^\d{10,}-/, "");

  return (
    <a
      href={link}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center justify-between gap-3 panel-sunken rounded-lg px-3.5 py-2.5 hover:bg-white/6 transition-colors group"
    >
      <p className="text-sm text-beam truncate group-hover:text-signal transition-colors" title={link}>
        {name}
      </p>
      <LuSquareArrowUpRight className="text-dusk shrink-0" />
    </a>
  );
};
