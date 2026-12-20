import React, { useCallback, useContext, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { LuReceiptIndianRupee, LuPlus, LuCheck, LuX, LuUndo2, LuBanknote, LuPaperclip } from 'react-icons/lu';
import DashboardLayout from '../components/layouts/DashboardLayout';
import ExpenseForm from '../components/ExpenseForm';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { formatDate } from '../utils/dates';
import { UserContext } from '../context/userContext';
import { NotificationContext } from '../context/notificationContext';

const STATUS_CHIP = {
  pending: ['chip-pending', 'Awaiting approval'],
  approved: ['chip-signal', 'Approved, to be paid'],
  paid: ['chip-done', 'Paid'],
  rejected: ['chip-alert', 'Rejected'],
  withdrawn: ['chip-mist', 'Withdrawn'],
};
const STATUSES = ['pending', 'approved', 'paid', 'rejected', 'withdrawn'];
const PAY_METHODS = ['Cash', 'UPI', 'Bank transfer', 'Other'];

const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const day = (key) => (key ? formatDate(`${key}T00:00:00+05:30`, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const todayKey = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const fileName = (url) => decodeURIComponent(url.split('/').pop() || 'receipt');

/**
 * Everyone's expense claims page: file a claim, follow your own, and for heads and admins decide what is waiting.
 * Admins also mark approved claims paid. Heads see their departments' claims under "All claims".
 */
const Expenses = () => {
  const { user } = useContext(UserContext);
  const { notifications } = useContext(NotificationContext) || {};
  const isManager = user?.role === 'admin' || (user?.memberships || []).some((m) => m.head);
  // Only heads and admins ever decide a claim, so members just see their own.
  const tabs = [['mine', 'My claims'], ...(isManager ? [['approvals', 'To approve'], ['all', 'All claims']] : [])];

  const [tab, setTab] = useState('mine');
  const [month, setMonth] = useState('');
  const [status, setStatus] = useState('');
  const [expenses, setExpenses] = useState([]);
  const [approvalCount, setApprovalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [filing, setFiling] = useState(false);
  const [open, setOpen] = useState(null); // { id, kind: 'reject' | 'approve' | 'pay' }
  const [note, setNote] = useState('');
  const [pay, setPay] = useState({ method: 'UPI', reference: '', paidOn: todayKey() });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, count] = await Promise.all([
        axiosInstance.get(API_PATHS.EXPENSES.BASE, { params: { view: tab, ...(month ? { month } : {}), ...(status ? { status } : {}) } }),
        axiosInstance.get(API_PATHS.EXPENSES.APPROVAL_COUNT),
      ]);
      setExpenses(list.data.expenses || []);
      setApprovalCount(count.data.count || 0);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not load claims');
    } finally {
      setLoading(false);
    }
  }, [tab, month, status]);

  // Reload on a new alert too: a decision or a payment lands while the page is open.
  const latest = notifications?.[0]?._id;
  useEffect(() => { load(); }, [load, latest]);

  const close = () => { setOpen(null); setNote(''); };
  const act = async (url, body, done) => {
    try {
      await axiosInstance.post(url, body);
      toast.success(done);
      close();
      load();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not update the claim');
      load();
    }
  };

  const sum = (pick) => expenses.filter(pick).reduce((n, e) => n + e.amount, 0);
  const totals = [
    ['Waiting for approval', sum((e) => e.status === 'pending'), 'text-pending'],
    ['Approved, to be paid', sum((e) => e.status === 'approved'), 'text-signal'],
    ['Paid', sum((e) => e.status === 'paid'), 'text-done'],
  ];

  return (
    <DashboardLayout activeMenu="Expenses">
      <div className="py-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2.5 font-display text-2xl text-beam"><LuReceiptIndianRupee className="text-ice" /> Expenses</h2>
            <p className="text-sm text-mist mt-1.5">Claim back money you spent for work. Your department head approves it, then an admin pays it.</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setFiling(true)}><LuPlus /> New claim</button>
        </div>

        <div className="flex flex-wrap items-center gap-3 mt-5">
          <div className="flex p-1 rounded-xl panel-sunken w-fit" role="tablist" aria-label="Expense claims">
            {tabs.map(([id, label]) => (
              <button
                key={id} type="button" role="tab" aria-selected={tab === id}
                onClick={() => { setTab(id); close(); }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${tab === id ? 'bg-signal text-ink' : 'text-mist hover:text-beam'}`}
              >
                {label}{id === 'approvals' && approvalCount > 0 && <span className="ml-1.5 num">({approvalCount})</span>}
              </button>
            ))}
          </div>
          {tab !== 'approvals' && (
            <>
              <label className="sr-only" htmlFor="ex-month">Month spent</label>
              <input id="ex-month" type="month" className="field !w-44 py-1.5 text-xs" value={month} onChange={(e) => setMonth(e.target.value)} />
              <label className="sr-only" htmlFor="ex-status">Status</label>
              <select id="ex-status" className="field !w-48 py-1.5 text-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">Any status</option>
                {STATUSES.map((s) => <option key={s} value={s}>{STATUS_CHIP[s][1]}</option>)}
              </select>
              {(month || status) && <button type="button" className="btn btn-sm" onClick={() => { setMonth(''); setStatus(''); }}>Clear</button>}
            </>
          )}
        </div>

        {tab !== 'approvals' && expenses.length > 0 && (
          <dl className="grid grid-cols-3 gap-2 sm:gap-3 mt-4">
            {totals.map(([label, value, tone]) => (
              <div key={label} className="panel p-3 sm:p-4">
                <dt className="text-[10px] sm:text-[11px] uppercase tracking-wide text-dusk">{label}</dt>
                <dd className={`num text-base sm:text-xl mt-1 ${tone}`}>{rupees(value)}</dd>
              </div>
            ))}
          </dl>
        )}

        <ul className="mt-4 space-y-2.5">
          {!loading && expenses.length === 0 && (
            <li className="panel p-6 text-sm text-dusk">
              {tab === 'approvals' ? 'Nothing waiting for your approval.' : tab === 'mine' && !month && !status ? 'You have not filed any claims yet. Use New claim to get money back for something you paid for.' : 'No claims match.'}
            </li>
          )}
          {expenses.map((e) => {
            const [chip, chipLabel] = STATUS_CHIP[e.status] || STATUS_CHIP.withdrawn;
            const mine = e.claimant?._id === user?._id;
            return (
              <li key={e._id} className={`panel p-4 ${e.status === 'pending' ? 'border-dashed' : ''}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[15px] font-medium text-beam">
                      <span className="num">{rupees(e.amount)}</span>
                      <span className="text-dusk font-normal"> · {e.category} · {day(e.spentOn)}</span>
                    </p>
                    <p className="text-[13px] text-mist mt-1">{e.description}</p>
                    <p className="text-[11px] text-dusk mt-1.5">
                      {mine ? 'Your claim' : `Claimed by ${e.claimant?.name || 'someone'}`}
                      {e.department?.name ? ` · ${e.department.name}` : ''}
                      {e.project?.name ? ` · ${e.project.name}` : ''}
                      {e.status === 'pending' ? ` · waiting for ${e.route === 'head' ? 'the department head' : 'an admin'}` : ''}
                      {e.decidedBy && ['approved', 'rejected', 'paid'].includes(e.status) ? ` · ${e.status === 'rejected' ? 'rejected' : 'approved'} by ${e.decidedBy.name}` : ''}
                      {e.decisionNote ? ` · "${e.decisionNote}"` : ''}
                      {e.payment ? ` · paid by ${e.payment.method} on ${day(e.payment.paidOn)}${e.payment.reference ? ` (ref ${e.payment.reference})` : ''}` : ''}
                    </p>
                    {e.receipts?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {e.receipts.map((url) => (
                          <a key={url} href={url} target="_blank" rel="noreferrer" className="chip chip-ice hover:brightness-125 max-w-56"><LuPaperclip /><span className="truncate">{fileName(url)}</span></a>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`chip ${chip}`}>{chipLabel}</span>
                    {e.canDecide && (
                      <>
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => act(API_PATHS.EXPENSES.APPROVE(e._id), {}, 'Claim approved')}><LuCheck /> Approve</button>
                        <button type="button" className="btn btn-sm" onClick={() => { setOpen({ id: e._id, kind: 'reject' }); setNote(''); }}><LuX /> Reject</button>
                      </>
                    )}
                    {e.canPay && (
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => { setOpen({ id: e._id, kind: 'pay' }); setPay({ method: 'UPI', reference: '', paidOn: todayKey() }); }}><LuBanknote /> Mark paid</button>
                    )}
                    {e.canWithdraw && (
                      <button type="button" className="btn btn-sm" onClick={() => act(API_PATHS.EXPENSES.WITHDRAW(e._id), {}, 'Claim withdrawn')}><LuUndo2 /> Withdraw</button>
                    )}
                  </div>
                </div>
                {open?.id === e._id && open.kind === 'reject' && (
                  <form className="flex flex-wrap gap-2 mt-3" onSubmit={(ev) => { ev.preventDefault(); act(API_PATHS.EXPENSES.REJECT(e._id), { note }, 'Claim rejected'); }}>
                    <input className="field !w-auto flex-1 min-w-48" value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Reason, e.g. Petty cash covers this" maxLength={300} aria-label="Reason for rejecting" required autoFocus />
                    <button type="submit" className="btn btn-sm btn-danger">Reject</button>
                    <button type="button" className="btn btn-sm" onClick={close}>Back</button>
                  </form>
                )}
                {open?.id === e._id && open.kind === 'pay' && (
                  <form className="flex flex-wrap items-center gap-2 mt-3" onSubmit={(ev) => { ev.preventDefault(); act(API_PATHS.EXPENSES.PAY(e._id), pay, `Marked paid: ${rupees(e.amount)}`); }}>
                    <select className="field !w-40" value={pay.method} onChange={(ev) => setPay((p) => ({ ...p, method: ev.target.value }))} aria-label="Paid by">
                      {PAY_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <input className="field !w-auto flex-1 min-w-40" value={pay.reference} onChange={(ev) => setPay((p) => ({ ...p, reference: ev.target.value }))} placeholder="Reference, e.g. UPI transaction ID" maxLength={100} aria-label="Payment reference" />
                    <input type="date" className="field !w-44" value={pay.paidOn} max={todayKey()} onChange={(ev) => setPay((p) => ({ ...p, paidOn: ev.target.value }))} aria-label="Paid on" required />
                    <button type="submit" className="btn btn-sm btn-primary">Mark paid</button>
                    <button type="button" className="btn btn-sm" onClick={close}>Back</button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <ExpenseForm isOpen={filing} onClose={() => setFiling(false)} onFiled={() => { setTab('mine'); load(); }} />
    </DashboardLayout>
  );
};

export default Expenses;
