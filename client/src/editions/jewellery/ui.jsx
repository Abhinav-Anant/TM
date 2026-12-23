import React, { useState } from 'react';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import Modal from '../../components/layouts/Modal';
import Photos from './Photos';

export const Page = ({ menu, title, icon, note, action, children }) => (
  <DashboardLayout activeMenu={menu}>
    <div className="py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2.5 font-display text-2xl text-beam"><span className="text-ice">{icon}</span> {title}</h2>
          {note && <p className="text-sm text-mist mt-1.5">{note}</p>}
        </div>
        <div className="flex flex-wrap gap-2">{action}</div>
      </div>
      {children}
    </div>
  </DashboardLayout>
);

export const Table = ({ head, children, empty }) => (
  <div className="panel mt-4 overflow-x-auto">
    <table className="w-full text-[13px]">
      <thead><tr className="text-left text-[11px] uppercase tracking-wide text-dusk">{head.map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
    {empty && <p className="p-6 text-sm text-dusk">{empty}</p>}
  </div>
);

export const Cell = ({ children, className = '' }) => <td className={`px-3 py-2.5 border-t border-white/5 align-top ${className}`}>{children}</td>;

/**
 * A modal form from a list of fields: [key, label, type, options]. type is an input type, 'select' (options are
 * strings or [value, label]) or 'textarea'. `open` holds the starting values, null = closed.
 */
export const FormModal = ({ open, title, fields, onClose, onSave, saveLabel = 'Save' }) => (
  <Modal isOpen={Boolean(open)} onClose={onClose} title={title}>
    {open && <Fields initial={open} fields={fields} onSave={onSave} onClose={onClose} saveLabel={saveLabel} />}
  </Modal>
);

const Fields = ({ initial, fields, onSave, onClose, saveLabel }) => {
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    const ok = await onSave(form);
    setSaving(false);
    if (ok) onClose();
  };
  return (
    <form onSubmit={submit} className="grid sm:grid-cols-2 gap-3">
      {fields.map(([key, label, type = 'text', options]) => {
        const props = { id: `jw-${key}`, className: 'field', value: form[key] ?? '', onChange: (e) => setForm((f) => ({ ...f, [key]: e.target.value })) };
        return (
          <div key={key} className={['textarea', 'photos'].includes(type) ? 'sm:col-span-2' : ''}>
            <label htmlFor={props.id} className="field-label">{label}</label>
            {type === 'select' ? (
              <select {...props}>
                <option value="">Choose…</option>
                {(typeof options === 'function' ? options(form) : options).map((o) => {
                  const [value, text] = Array.isArray(o) ? o : [o, o];
                  return <option key={value} value={value}>{text}</option>;
                })}
              </select>
            ) : type === 'photos' ? <Photos value={form[key]} onChange={(list) => setForm((f) => ({ ...f, [key]: list }))} />
              : type === 'textarea' ? <textarea rows={3} {...props} /> : <input type={type} step={type === 'number' ? 'any' : undefined} {...props} />}
          </div>
        );
      })}
      <div className="sm:col-span-2 flex justify-end gap-2 mt-2">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={saving}>{saveLabel}</button>
      </div>
    </form>
  );
};

export const Tabs = ({ tabs, value, onChange }) => (
  <div className="flex flex-wrap gap-2 mt-4" role="tablist">
    {tabs.filter(Boolean).map((t) => (
      <button key={t} type="button" role="tab" aria-selected={value === t} className={`btn btn-sm ${value === t ? 'btn-primary' : ''}`} onClick={() => onChange(t)}>{t}</button>
    ))}
  </div>
);
