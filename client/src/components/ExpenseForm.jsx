import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { LuPaperclip, LuX } from 'react-icons/lu';
import Modal from './layouts/Modal';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';

const EMPTY = { spentOn: '', amount: '', category: '', description: '', department: '', project: '' };
const WHO = { head: 'your department head', admin: 'an admin', self: 'nobody else (approved at once)' };

/**
 * File an expense claim: when, how much, what for, and a photo or PDF of the receipt.
 * Says up front who will decide it and when a receipt is required, so nobody learns it from an error.
 */
const ExpenseForm = ({ isOpen, onClose, onFiled }) => {
  const [options, setOptions] = useState(null);
  const [projects, setProjects] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [receipts, setReceipts] = useState([]); // [{ name, url }]
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setReceipts([]);
    axiosInstance.get(API_PATHS.EXPENSES.OPTIONS)
      .then(({ data }) => {
        setOptions(data);
        setForm({ ...EMPTY, spentOn: data.today, category: data.categories[0], department: data.departments[0]?._id || '' });
      })
      .catch(() => toast.error('Could not open the claim form'));
    axiosInstance.get(API_PATHS.PROJECTS.GET_ALL)
      .then(({ data }) => setProjects((data.projects || []).filter((p) => !['Completed', 'Cancelled'].includes(p.status))))
      .catch(() => setProjects([]));
  }, [isOpen]);

  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }));

  const addFiles = async (event) => {
    const files = [...event.target.files];
    event.target.value = '';
    if (!files.length) return;
    if (receipts.length + files.length > 5) return toast.error('Attach at most 5 receipts');
    const body = new FormData();
    files.forEach((f) => body.append('files', f));
    setUploading(true);
    try {
      const { data } = await axiosInstance.post(API_PATHS.EXPENSES.UPLOAD, body, { headers: { 'Content-Type': 'multipart/form-data' } });
      setReceipts((r) => [...r, ...data.files]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not upload the receipt');
    } finally {
      setUploading(false);
    }
  };

  const department = options?.departments.find((d) => d._id === form.department);
  const decidedBy = WHO[department ? department.approvedBy : options?.noDepartment] || WHO.admin;
  const needsReceipt = options && Number(form.amount) > options.receiptAbove;

  const submit = async (event) => {
    event.preventDefault();
    if (needsReceipt && receipts.length === 0) return toast.error(`Attach a receipt for claims over ₹${options.receiptAbove}`);
    setSaving(true);
    try {
      const { data } = await axiosInstance.post(API_PATHS.EXPENSES.BASE, {
        ...form, amount: Number(form.amount), receipts: receipts.map((r) => r.url),
        department: form.department || undefined, project: form.project || undefined,
      });
      toast.success(data.expense.status === 'approved' ? 'Claim filed and approved' : `Claim sent to ${decidedBy}`);
      onFiled?.(data.expense);
      onClose();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not file the claim');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="New expense claim">
      {!options ? <p className="text-sm text-dusk">Loading…</p> : (
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="field-label" htmlFor="ex-amount">Amount (₹)</label>
              <input id="ex-amount" type="number" inputMode="decimal" min="0.01" max="1000000" step="0.01" className="field w-full num" value={form.amount} onChange={set('amount')} placeholder="0.00" required autoFocus />
            </div>
            <div>
              <label className="field-label" htmlFor="ex-date">Spent on</label>
              <input id="ex-date" type="date" className="field w-full" value={form.spentOn} max={options.today} onChange={set('spentOn')} required />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="field-label" htmlFor="ex-category">Category</label>
              <select id="ex-category" className="field w-full" value={form.category} onChange={set('category')}>
                {options.categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="ex-project">Project (optional)</label>
              <select id="ex-project" className="field w-full" value={form.project} onChange={set('project')}>
                <option value="">None</option>
                {projects.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="field-label" htmlFor="ex-description">What was it for?</label>
            <input id="ex-description" className="field w-full" value={form.description} onChange={set('description')} placeholder="e.g. Petrol for the Pune site visit" required maxLength={300} />
          </div>
          {options.departments.length > 1 && (
            <div>
              <label className="field-label" htmlFor="ex-department">Department</label>
              <select id="ex-department" className="field w-full" value={form.department} onChange={set('department')}>
                {options.departments.map((d) => <option key={d._id} value={d._id}>{d.name}</option>)}
              </select>
            </div>
          )}

          <div>
            <span className="field-label">Receipts{needsReceipt ? ' (required)' : ''}</span>
            <div className="flex flex-wrap items-center gap-2">
              {receipts.map((r) => (
                <span key={r.url} className="chip chip-mist max-w-56">
                  <span className="truncate">{r.name}</span>
                  <button type="button" className="cursor-pointer hover:text-beam" aria-label={`Remove ${r.name}`} onClick={() => setReceipts((list) => list.filter((x) => x.url !== r.url))}><LuX /></button>
                </span>
              ))}
              {receipts.length < 5 && (
                <label className="btn btn-sm cursor-pointer">
                  <LuPaperclip /> {uploading ? 'Uploading…' : 'Add photo or PDF'}
                  <input type="file" accept="image/*,application/pdf" multiple className="sr-only" onChange={addFiles} disabled={uploading} />
                </label>
              )}
            </div>
            <p className="text-[11px] text-dusk mt-1.5">A receipt is required for claims over ₹{options.receiptAbove.toLocaleString('en-IN')}.</p>
          </div>

          <p className="panel-sunken rounded-lg p-3 text-xs text-mist">This claim will be decided by {decidedBy}. Once approved, an admin pays it and you're told.</p>

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving || uploading}>{saving ? 'Filing…' : 'File claim'}</button>
          </div>
        </form>
      )}
    </Modal>
  );
};

export default ExpenseForm;
