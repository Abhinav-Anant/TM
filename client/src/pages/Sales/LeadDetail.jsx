import React, { useState, useEffect, useCallback, useContext } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { STAGES, CLOSED_STAGES, OUTCOMES, stageChip, formatRupees } from '../../utils/leadFormat';
import toast from 'react-hot-toast';
import { DATE_TIME, formatDate, istInputToIso, isoToIstInput } from '../../utils/dates';
import { LuArrowLeft, LuPhone, LuMail, LuMapPin, LuBuilding2, LuPencil, LuTrash2, LuPaperclip, LuSquareArrowUpRight } from 'react-icons/lu';
import Modal from '../../components/layouts/Modal';
import DeleteAlert from '../../customcomponent/DeleteAlert';
import LeadFields from '../../components/LeadFields';
import RecordMessages from '../../components/RecordMessages';
import { leadToForm, toLeadPayload, leadFormError } from '../../utils/leadForm';
import { UserContext } from '../../context/userContext';

const BLANK_OUTCOME = { taskId: '', outcome: 'Interested', note: '', nextFollowUp: '' };

const LeadDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [lead, setLead] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [outcome, setOutcome] = useState(BLANK_OUTCOME);
  const { user } = useContext(UserContext);
  const [people, setPeople] = useState([]);
  // The edit dialog's form, or null while it is closed.
  const [editForm, setEditForm] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Anyone with the Leads screen may hand a lead on; the API lists exactly to whom.
  useEffect(() => {
    axiosInstance.get(API_PATHS.LEADS.ASSIGNEES).then(({ data }) => setPeople(data || [])).catch(() => {});
  }, []);

  const loadLead = useCallback(async () => {
    try {
      const { data } = await axiosInstance.get(API_PATHS.LEADS.GET_BY_ID(id));
      setLead(data.lead);
      setTasks(data.tasks || []);
      // Preselect the open follow-up, which is what a rep is almost always
      // closing out when they log a touch.
      const open = (data.tasks || []).find((task) => task.status !== 'Completed');
      setOutcome((previous) => ({ ...previous, taskId: open?._id || '' }));
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to load the lead');
      navigate('/sales/leads');
    }
  }, [id, navigate]);

  useEffect(() => { loadLead(); }, [loadLead]);

  const reassign = async (owner) => {
    try {
      await axiosInstance.put(API_PATHS.LEADS.UPDATE(id), { owner });
      toast.success('Lead reassigned');
      loadLead();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to reassign the lead');
    }
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    const problem = leadFormError(editForm);
    if (problem) return toast.error(problem);
    try {
      // The edit form has no owner, so toLeadPayload leaves it out: reassigning has its own picker.
      await axiosInstance.put(API_PATHS.LEADS.UPDATE(id), toLeadPayload(editForm));
      toast.success('Lead updated');
      setEditForm(null);
      loadLead();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update the lead');
    }
  };

  const deleteLead = async () => {
    try {
      await axiosInstance.delete(API_PATHS.LEADS.DELETE(id));
      toast.success(`${lead.company} deleted`);
      navigate('/sales/leads', { viewTransition: true });
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to delete the lead');
    }
  };

  const uploadProposals = async (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = '';
    if (!files.length) return;
    setUploading(true);
    try {
      const form = new FormData();
      files.forEach((file) => form.append('files', file));
      await axiosInstance.post(API_PATHS.LEADS.PROPOSALS(id), form, {
        headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120000,
      });
      toast.success(files.length === 1 ? 'Proposal uploaded' : 'Proposals uploaded');
      loadLead();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to upload the proposal');
    } finally {
      setUploading(false);
    }
  };

  const moveStage = async (stage) => {
    try {
      await axiosInstance.put(API_PATHS.LEADS.UPDATE_STAGE(id), { stage });
      toast.success(`Moved to ${stage}`);
      loadLead();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to move the stage');
    }
  };

  const logOutcome = async (event) => {
    event.preventDefault();
    try {
      const { data } = await axiosInstance.post(API_PATHS.LEADS.LOG_OUTCOME(id), {
        ...outcome, nextFollowUp: istInputToIso(outcome.nextFollowUp) || undefined,
      });

      // The server suppresses a follow-up on a closed lead. Say so rather than
      // letting the rep assume one was scheduled.
      if (data.nextSkipped) toast(`Lead is ${data.lead.stage} - no follow-up scheduled`);
      else if (data.nextTask) toast.success(`Logged - next follow-up ${formatDate(data.nextTask.dueDate, DATE_TIME)}`);
      else toast.success('Outcome logged');

      setOutcome(BLANK_OUTCOME);
      loadLead();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to log the outcome');
    }
  };

  if (!lead) {
    return (
      <DashboardLayout activeMenu="Leads">
        <div className="py-6"><div className="panel skeleton h-40" /></div>
      </DashboardLayout>
    );
  }

  const closed = CLOSED_STAGES.includes(lead.stage);
  const openTasks = tasks.filter((task) => task.status !== 'Completed');

  return (
    <DashboardLayout activeMenu="Leads">
      <div className="py-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
          <button
            onClick={() => navigate('/sales/leads', { viewTransition: true })}
            className="btn btn-sm"
          >
            <LuArrowLeft /> All leads
          </button>
          <div className="flex gap-2">
            <button className="btn btn-sm" onClick={() => setEditForm(leadToForm(lead))}>
              <LuPencil /> Edit
            </button>
            {/* Deleting is admin-only on the server too. */}
            {user?.role === 'admin' && (
              <button className="btn btn-sm btn-danger" onClick={() => setConfirmDelete(true)}>
                <LuTrash2 /> Delete
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 flex flex-col gap-4">
            <div className="panel p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-2xl text-beam">{lead.company}</h2>
                  <p className="text-sm text-mist mt-1.5">
                    {lead.contactName || 'No contact name'} · {lead.product} · via {lead.source}
                  </p>
                  <div className="flex flex-wrap gap-4 mt-3 text-xs text-dusk">
                    {lead.phone && <span className="flex items-center gap-1.5"><LuPhone /> {lead.phone}</span>}
                    {lead.email && <span className="flex items-center gap-1.5"><LuMail /> {lead.email}</span>}
                    {(lead.city || lead.state) && (
                      <span className="flex items-center gap-1.5"><LuMapPin /> {[lead.city, lead.state].filter(Boolean).join(', ')}</span>
                    )}
                    {lead.industry && <span className="flex items-center gap-1.5"><LuBuilding2 /> {lead.industry}</span>}
                  </div>
                  {lead.notes && <p className="text-sm text-mist mt-3 whitespace-pre-line">{lead.notes}</p>}
                </div>
                <div className="text-right shrink-0">
                  <p className="text-2xl text-ice">
                    ₹<span className="num tabular">{formatRupees(lead.value)}</span>
                  </p>
                  <span className={`chip ${stageChip(lead.stage)} mt-2`}>{lead.stage}</span>
                </div>
              </div>

              <div className="hairline my-4" />

              <p className="field-label">Owner</p>
              {people.length ? (
                <div className="select-wrap mt-2 max-w-xs">
                  <select
                    value={lead.owner?._id || ''}
                    onChange={(event) => reassign(event.target.value)}
                    className="field cursor-pointer"
                    aria-label="Assign lead to"
                  >
                    {/* The current owner may sit outside the picker's scope - keep them selectable. */}
                    {lead.owner && !people.some((person) => person._id === lead.owner._id) && (
                      <option value={lead.owner._id}>{lead.owner.name}</option>
                    )}
                    {people.map((person) => <option key={person._id} value={person._id}>{person.name}</option>)}
                  </select>
                </div>
              ) : (
                <p className="text-sm text-ice mt-2">{lead.owner?.name || 'Unassigned'}</p>
              )}

              <p className="field-label mt-4">Move to</p>
              <div className="flex flex-wrap gap-2 mt-2">
                {STAGES.map((stage) => (
                  <button
                    key={stage}
                    onClick={() => moveStage(stage)}
                    disabled={stage === lead.stage}
                    className={`chip ${stageChip(stage)} disabled:opacity-35 disabled:cursor-default cursor-pointer`}
                  >
                    {stage}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={logOutcome} className="panel p-5 flex flex-col gap-3">
              <h3 className="font-display text-beam">Log a touch</h3>

              <div>
                <label className="field-label" htmlFor="outcome-task">Closing which task</label>
                <div className="select-wrap mt-1.5">
                  <select
                    id="outcome-task"
                    value={outcome.taskId}
                    onChange={(event) => setOutcome({ ...outcome, taskId: event.target.value })}
                    className="field cursor-pointer"
                  >
                    <option value="">Do not close a task</option>
                    {openTasks.map((task) => (
                      <option key={task._id} value={task._id}>
                        {task.title} - due {formatDate(task.dueDate, DATE_TIME)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="field-label" htmlFor="outcome-result">Result</label>
                <div className="select-wrap mt-1.5">
                  <select
                    id="outcome-result"
                    value={outcome.outcome}
                    onChange={(event) => setOutcome({ ...outcome, outcome: event.target.value })}
                    className="field cursor-pointer"
                  >
                    {OUTCOMES.map((option) => <option key={option} value={option}>{option}</option>)}
                  </select>
                </div>
              </div>

              <div>
                <label className="field-label" htmlFor="outcome-note">What happened</label>
                <textarea
                  id="outcome-note"
                  value={outcome.note}
                  onChange={(event) => setOutcome({ ...outcome, note: event.target.value })}
                  rows={2}
                  className="field mt-1.5"
                />
              </div>

              <div>
                <label className="field-label" htmlFor="outcome-next">Next follow-up (date and time to call)</label>
                <input
                  id="outcome-next"
                  type="datetime-local"
                  min={isoToIstInput(Date.now())}
                  value={outcome.nextFollowUp}
                  onChange={(event) => setOutcome({ ...outcome, nextFollowUp: event.target.value })}
                  className="field mt-1.5"
                />
                {closed && (
                  <p className="text-xs text-dusk mt-1.5">
                    This lead is {lead.stage}, so no follow-up will be scheduled.
                  </p>
                )}
              </div>

              <button type="submit" className="btn btn-primary self-start">Log outcome</button>
            </form>

            <RecordMessages kind="lead" id={lead._id} className="panel p-5" />
          </div>

          <div className="flex flex-col gap-4">
            {/* Shown once the lead reaches Proposal, and kept wherever it goes after that. */}
            {(lead.stage === 'Proposal' || lead.proposals?.length > 0) && (
              <div className="panel p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-beam">Proposals</h3>
                  <label className={`btn btn-sm cursor-pointer ${uploading ? 'opacity-60 pointer-events-none' : ''}`}>
                    <LuPaperclip /> {uploading ? 'Uploading' : 'Upload'}
                    <input
                      type="file" multiple className="sr-only" disabled={uploading} onChange={uploadProposals}
                      accept="image/jpeg,image/png,image/gif,image/webp,.pdf,.docx,.txt"
                    />
                  </label>
                </div>
                <p className="text-xs text-dusk mt-1">Image, PDF, Word (.docx) or text, up to 15 MB each.</p>
                {(lead.proposals || []).map((file) => (
                  <a
                    key={file.url} href={file.url} target="_blank" rel="noopener noreferrer"
                    className="flex items-center justify-between gap-3 panel-sunken rounded-lg px-3.5 py-2.5 mt-2 hover:bg-white/6 transition-colors group"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm text-beam truncate group-hover:text-signal">{file.name}</span>
                      <span className="block text-xs text-dusk">{formatDate(file.at)}</span>
                    </span>
                    <LuSquareArrowUpRight className="text-dusk shrink-0" />
                  </a>
                ))}
                {!lead.proposals?.length && <p className="text-sm text-dusk mt-3">No proposal uploaded yet.</p>}
              </div>
            )}

            <div className="panel p-5">
              <h3 className="font-display text-beam">Next actions</h3>
              {openTasks.length === 0 ? (
                <p className="text-sm text-dusk mt-3">Nothing scheduled.</p>
              ) : (
                openTasks.map((task) => (
                  <button
                    key={task._id}
                    onClick={() => navigate(`/user/task-details/${task._id}`, { viewTransition: true })}
                    className="block w-full text-left mt-3 cursor-pointer"
                  >
                    <span className="text-sm text-ice">{task.title}</span>
                    <span className="block text-xs text-dusk mt-0.5">
                      Due {formatDate(task.dueDate, DATE_TIME)}
                    </span>
                  </button>
                ))
              )}
            </div>

            <div className="panel p-5">
              <h3 className="font-display text-beam">History</h3>
              {(lead.history || []).toReversed().map((entry, index) => (
                <div key={index} className="mt-3">
                  <p className="text-sm text-ice">{entry.text}</p>
                  <p className="text-xs text-dusk mt-0.5">
                    {formatDate(entry.at)} · {entry.by?.name || 'System'}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <Modal isOpen={!!editForm} onClose={() => setEditForm(null)} title={`Edit ${lead.company}`}>
        {editForm && (
          <form onSubmit={saveEdit} className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <LeadFields form={editForm} setForm={setEditForm} />
            <div className="col-span-full flex justify-end gap-3 pt-2">
              <button type="button" className="btn" onClick={() => setEditForm(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save changes</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal isOpen={confirmDelete} onClose={() => setConfirmDelete(false)} title={`Delete ${lead.company}?`}>
        <DeleteAlert
          content="The lead, its history and its follow-up tasks are removed for good. This cannot be undone."
          onDelete={deleteLead}
        />
      </Modal>
    </DashboardLayout>
  );
};

export default LeadDetail;
