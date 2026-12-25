import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { LuPaperclip, LuWorkflow, LuX } from 'react-icons/lu';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { showValue } from '../utils/processes';

const FileLinks = ({ files, onRemove }) => (
  <ul className="flex flex-wrap gap-2 mt-1">
    {(files || []).map((f) => (
      <li key={f.url} className="chip chip-mist">
        <a href={f.url} target="_blank" rel="noopener noreferrer" className="hover:text-signal">{f.name}</a>
        {onRemove && <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f.url)} className="cursor-pointer"><LuX /></button>}
      </li>
    ))}
  </ul>
);

/**
 * On a task that is a step of a process: which process, the form to fill in before it can be handed in, and what
 * earlier steps recorded. `saveRef` gets a function the page calls before "Mark as done".
 */
const ProcessStepPanel = ({ taskId, saveRef }) => {
  const [data, setData] = useState(null);
  const [values, setValues] = useState({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    axiosInstance.get(API_PATHS.PROCESSES.STEP(taskId))
      .then(({ data: d }) => { if (!cancelled) { setData(d); setValues(d.values); } })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [taskId]);

  const set = (key, value) => { setValues((v) => ({ ...v, [key]: value })); setDirty(true); };

  const save = async () => {
    if (!data?.canEdit || !dirty) return true;
    setBusy(true);
    try {
      const { data: d } = await axiosInstance.put(API_PATHS.PROCESSES.STEP(taskId), { values });
      setData(d);
      setValues(d.values);
      setDirty(false);
      return true;
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not save the form');
      return false;
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (saveRef) saveRef.current = save;
    return () => { if (saveRef) saveRef.current = null; };
  });

  const upload = async (key, event) => {
    const files = [...(event.target.files || [])];
    event.target.value = '';
    if (!files.length) return;
    setBusy(true);
    try {
      const form = new FormData();
      files.forEach((file) => form.append('files', file));
      const { data: d } = await axiosInstance.post(API_PATHS.TASKS.UPLOAD_ATTACHMENTS, form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120000 });
      set(key, [...(values[key] || []), ...d.files]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not add the file');
    } finally {
      setBusy(false);
    }
  };

  if (!data) return null;
  const { run, fields, canEdit, earlier, approvers } = data;

  const input = (field) => {
    const id = `step-${field.key}`;
    const value = values[field.key] ?? '';
    const common = { id, className: 'field w-full', value, onChange: (e) => set(field.key, e.target.value) };
    if (field.type === 'file') {
      return (
        <div>
          <FileLinks files={values[field.key]} onRemove={(url) => set(field.key, values[field.key].filter((f) => f.url !== url))} />
          <label className={`btn btn-sm mt-1.5 cursor-pointer ${busy ? 'opacity-60 pointer-events-none' : ''}`}>
            <LuPaperclip /> Add
            <input id={id} type="file" multiple className="sr-only" onChange={(e) => upload(field.key, e)} />
          </label>
        </div>
      );
    }
    if (field.type === 'longtext') return <textarea rows={3} {...common} />;
    if (field.type === 'yesno' || field.type === 'choice') {
      const options = field.type === 'yesno' ? [['yes', 'Yes'], ['no', 'No']] : field.options.map((o) => [o, o]);
      return (
        <select {...common}>
          <option value="">Choose</option>
          {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      );
    }
    return <input type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'} step="any" {...common} />;
  };

  return (
    <section className="mt-6 panel-sunken rounded-xl p-4" aria-label="Process step">
      <p className="flex flex-wrap items-center gap-2 text-sm text-mist">
        <LuWorkflow className="text-ice" /> Step of {run.templateName}:
        <Link to={`/processes/runs/${run._id}`} className="text-signal hover:underline">{run.title}</Link>
      </p>
      {approvers.length > 0 && <p className="text-xs text-dusk mt-2">Waiting for approval from {approvers.join(' or ')}.</p>}

      {earlier.map((step) => (
        <dl key={step.name} className="mt-3 text-[13px]">
          <p className="text-[11px] uppercase tracking-wide text-dusk">From {step.name}</p>
          {step.fields.filter((f) => step.values[f.key] !== undefined && step.values[f.key] !== '').map((f) => (
            <div key={f.key} className="flex gap-2">
              <dt className="text-mist">{f.label}:</dt>
              <dd className="text-beam">{f.type === 'file' ? <FileLinks files={step.values[f.key]} /> : showValue(f, step.values[f.key])}</dd>
            </div>
          ))}
        </dl>
      ))}

      {fields.length > 0 && (
        <form className="mt-4 space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await save()) toast.success('Saved'); }}>
          {fields.map((field) => (
            <div key={field.key}>
              <label className="field-label" htmlFor={`step-${field.key}`}>{field.label}{field.required ? ' (required)' : ''}</label>
              {canEdit ? input(field) : (
                field.type === 'file' ? <FileLinks files={values[field.key]} /> : <p className="text-sm text-beam whitespace-pre-wrap">{showValue(field, values[field.key])}</p>
              )}
            </div>
          ))}
          {canEdit && <button type="submit" className="btn btn-sm" disabled={busy || !dirty}>Save answers</button>}
        </form>
      )}
    </section>
  );
};

export default ProcessStepPanel;
