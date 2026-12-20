import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import LogoSettings from '../../components/LogoSettings';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { announceCompanyName } from '../../hooks/useCompanyName';
import AiSettings from './AiSettings';

const TABS = [
  ['branding', 'Company & branding'],
  ['notifications', 'Notifications'],
  ['ai', 'AI'],
];
const CHANNELS = [['inApp', 'In-app'], ['whatsapp', 'WhatsApp'], ['email', 'Email'], ['push', 'Push']];
const errorOf = (error, fallback) => error?.response?.data?.message || fallback;

const Field = ({ id, label, hint, children }) => (
  <div>
    <label htmlFor={id} className="block text-sm text-beam">{label}</label>
    {hint && <p className="text-xs text-mist mt-0.5">{hint}</p>}
    <div className="mt-2">{children}</div>
  </div>
);

const Source = ({ from }) => (
  <span className="text-xs text-dusk">
    {from === 'app' ? 'Saved here' : from === 'env' ? "Using the server's settings file" : 'Not set up'}
  </span>
);

// ---- Company & branding ------------------------------------------------------------------------
const BrandingTab = ({ data, save }) => {
  const [name, setName] = useState(data.settings.sources.companyName === 'app' ? data.settings.companyName : '');
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    const saved = await save({ companyName: name }, 'Company name saved');
    if (saved) announceCompanyName(saved.settings.companyName);
    setBusy(false);
  };
  return (
    <>
      <form onSubmit={submit} className="panel p-6 space-y-4">
        <h3 className="font-display text-lg text-beam">Company name</h3>
        <Field id="set-name" label="Name" hint="Shown in the header, on the sign-in page, in the browser tab and in test emails. Leave empty for “Task Manager”.">
          <input id="set-name" className="field max-w-md" maxLength={60} value={name} placeholder="Task Manager"
            onChange={(e) => setName(e.target.value)} />
        </Field>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
      <LogoSettings />
    </>
  );
};

// ---- Notifications -----------------------------------------------------------------------------
const EmailPanel = ({ data, save }) => {
  const { smtp, sources } = data.settings;
  const [form, setForm] = useState({ host: smtp.host, port: String(smtp.port), secure: smtp.secure, user: smtp.user, from: smtp.from, pass: '' });
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    const { pass, ...rest } = form;
    const saved = await save({ smtp: { ...rest, port: Number(form.port), ...(pass ? { pass } : {}) } }, 'Email settings saved');
    if (saved) setForm((f) => ({ ...f, pass: '' }));
    setBusy(false);
  };
  const sendTest = async () => {
    setBusy(true);
    try {
      const { data: d } = await axiosInstance.post(API_PATHS.SETTINGS.TEST_EMAIL);
      toast.success(d.message);
    } catch (error) {
      toast.error(errorOf(error, 'The test email was not sent'));
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    setBusy(true);
    const saved = await save({ smtp: { reset: true } }, "Back to the server's settings file");
    if (saved) {
      const s = saved.settings.smtp;
      setForm({ host: s.host, port: String(s.port), secure: s.secure, user: s.user, from: s.from, pass: '' });
    }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} className="panel p-6 space-y-4" aria-labelledby="set-email">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="set-email" className="font-display text-lg text-beam">Company email</h3>
        <Source from={sources.smtp} />
      </div>
      <p className="text-sm text-mist">
        Alerts and reminders go from this mailbox when the person who caused them has not connected their own.
      </p>
      <div className="grid sm:grid-cols-[1fr_8rem] gap-4">
        <Field id="set-host" label="Mail server"><input id="set-host" className="field" value={form.host} onChange={set('host')} placeholder="smtp.example.com" /></Field>
        <Field id="set-port" label="Port"><input id="set-port" className="field" inputMode="numeric" value={form.port} onChange={set('port')} /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-beam cursor-pointer">
        <input type="checkbox" checked={form.secure} onChange={set('secure')} className="accent-[#ffb020]" />
        Encrypted from the start (usually port 465)
      </label>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field id="set-user" label="Login"><input id="set-user" className="field" value={form.user} onChange={set('user')} autoComplete="off" /></Field>
        <Field id="set-pass" label="Password" hint={smtp.passwordSet ? 'A password is saved. Leave empty to keep it.' : 'No password saved.'}>
          <input id="set-pass" type="password" className="field" value={form.pass} onChange={set('pass')} autoComplete="new-password"
            placeholder={smtp.passwordSet ? '••••••••' : ''} />
        </Field>
      </div>
      <Field id="set-from" label="Send as" hint="The name and address people see, like Leo Prime <tasks@leoprime.in>.">
        <input id="set-from" className="field" value={form.from} onChange={set('from')} placeholder="Tasks <tasks@example.com>" />
      </Field>
      <div className="flex flex-wrap gap-2 pt-2">
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn" disabled={busy || !data.settings.emailReady} onClick={sendTest}>Send me a test email</button>
        {sources.smtp === 'app' && (
          <button type="button" className="btn" disabled={busy} onClick={reset}>Use the server's settings file</button>
        )}
      </div>
    </form>
  );
};

const WhatsAppPanel = ({ data, save }) => {
  const { gateway, people } = data.whatsapp;
  const chosen = data.settings.whatsapp.companyUser || '';
  const pick = (e) => save({ whatsapp: { companyUser: e.target.value || null } }, 'Company WhatsApp sender saved');
  const person = people.find((p) => p._id === chosen);
  return (
    <section className="panel p-6 space-y-3" aria-labelledby="set-wa">
      <h3 id="set-wa" className="font-display text-lg text-beam">Company WhatsApp</h3>
      {!gateway && <p role="status" className="text-sm text-signal">WhatsApp is not set up on the server, so nothing is sent by WhatsApp yet.</p>}
      <Field id="set-wa-user" label="Send company messages from"
        hint="Reminders and alerts from people who have not linked their own phone go from this person's linked WhatsApp.">
        <select id="set-wa-user" className="field max-w-md" value={chosen} onChange={pick}>
          <option value="">{data.settings.whatsapp.companyEmail ? `As set in the server's settings file (${data.settings.whatsapp.companyEmail})` : 'Nobody (those alerts stay in the app)'}</option>
          {people.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.email}){p.linked ? '' : ' - phone not linked'}</option>)}
        </select>
      </Field>
      {person && !person.linked && (
        <p className="text-xs text-signal">{person.name} has not linked a phone yet. They can do it on My Profile.</p>
      )}
    </section>
  );
};

const RemindersPanel = ({ data, save }) => {
  const r = data.settings.reminders;
  const [form, setForm] = useState({ windowHours: String(r.windowHours), escalateAfterDays: String(r.escalateAfterDays), ackRemindHours: String(r.ackRemindHours) });
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    await save({ reminders: Object.fromEntries(Object.entries(form).map(([k, v]) => [k, Number(v)])) }, 'Reminder timing saved');
    setBusy(false);
  };
  return (
    <form onSubmit={submit} className="panel p-6 space-y-4" aria-labelledby="set-rem">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="set-rem" className="font-display text-lg text-beam">Reminders</h3>
        <Source from={data.settings.sources.reminders} />
      </div>
      <div className="grid sm:grid-cols-3 gap-4">
        <Field id="set-window" label="“Due soon” starts" hint="Hours before the due time (1 to 168).">
          <input id="set-window" type="number" min="1" max="168" className="field" value={form.windowHours} onChange={set('windowHours')} />
        </Field>
        <Field id="set-escalate" label="Escalate overdue tasks" hint="Days overdue before heads are told (1 to 30).">
          <input id="set-escalate" type="number" min="1" max="30" className="field" value={form.escalateAfterDays} onChange={set('escalateAfterDays')} />
        </Field>
        <Field id="set-ack" label="Remind to acknowledge" hint="Hours after a message is sent (1 to 168).">
          <input id="set-ack" type="number" min="1" max="168" className="field" value={form.ackRemindHours} onChange={set('ackRemindHours')} />
        </Field>
      </div>
      <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
    </form>
  );
};

/** Only the cells that differ from the built-in defaults are saved, so later built-in changes still reach the rest. */
const differences = (rows) => {
  const out = {};
  for (const row of rows) for (const [id] of CHANNELS) if (row[id] !== row.builtIn[id]) (out[row.key] ||= {})[id] = row[id];
  return out;
};

const AlertDefaultsPanel = ({ data, save }) => {
  const [rows, setRows] = useState(data.alerts);
  const [showMore, setShowMore] = useState(false);
  useEffect(() => setRows(data.alerts), [data.alerts]);
  const toggle = async (key, channel, value) => {
    const next = rows.map((r) => (r.key === key ? { ...r, [channel]: value } : r));
    setRows(next);
    const saved = await save({ notificationDefaults: differences(next) });
    if (!saved) setRows(rows);
  };
  const changed = Object.keys(differences(rows)).length > 0;
  const shown = rows.filter((r) => r.group === 'main' || showMore);
  return (
    <section className="panel p-6" aria-labelledby="set-alerts">
      <h3 id="set-alerts" className="font-display text-lg text-beam">Company-wide alert defaults</h3>
      <p className="text-sm text-mist mt-1 mb-4">
        What everyone gets until they choose for themselves on My Profile. A person's own choices always win. Changes save straight away.
      </p>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <caption className="sr-only">Default channels for each alert</caption>
          <thead>
            <tr className="text-left text-xs text-dusk">
              <th scope="col" className="py-2 pr-4 font-medium">Alert</th>
              {CHANNELS.map(([id, label]) => <th key={id} scope="col" className="py-2 px-3 font-medium text-center">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.key} className="border-t border-white/8">
                <th scope="row" className="py-2.5 pr-4 text-left font-normal text-beam">
                  {row.label}{row.managerOnly && <span className="text-xs text-dusk"> (managers)</span>}
                </th>
                {CHANNELS.map(([id, label]) => (
                  <td key={id} className="py-2.5 px-3 text-center">
                    <input type="checkbox" aria-label={`${row.label} by ${label}`} checked={row[id]}
                      onChange={(e) => toggle(row.key, id, e.target.checked)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-4 mt-3">
        <button type="button" className="text-xs text-signal hover:underline cursor-pointer" onClick={() => setShowMore((v) => !v)}>
          {showMore ? 'Show fewer alerts' : 'Show more alerts'}
        </button>
        {changed && (
          <button type="button" className="text-xs text-signal hover:underline cursor-pointer"
            onClick={() => save({ notificationDefaults: {} }, 'Alert defaults reset')}>
            Reset to the app's defaults
          </button>
        )}
      </div>
    </section>
  );
};

/**
 * Admin: the company's setup in one place. Anything not saved here falls back to the server's settings
 * file, so nothing changes until an admin saves. Passwords and the AI key are never shown.
 */
const Settings = () => {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([id]) => id === params.get('tab')) ? params.get('tab') : 'branding';
  const [data, setData] = useState(null);

  useEffect(() => {
    axiosInstance.get(API_PATHS.SETTINGS.ALL)
      .then(({ data: d }) => setData(d))
      .catch((error) => toast.error(errorOf(error, 'Could not load settings')));
  }, []);

  /** Saves part of the settings. Returns the new reply, or null (and shows why) on failure. */
  const save = async (body, success) => {
    try {
      const { data: d } = await axiosInstance.put(API_PATHS.SETTINGS.ALL, body);
      setData(d);
      if (success) toast.success(success);
      return d;
    } catch (error) {
      toast.error(errorOf(error, 'That did not save'));
      return null;
    }
  };

  return (
    <DashboardLayout activeMenu="Settings">
      <div className="py-6 space-y-5 max-w-3xl">
        <header className="panel p-6">
          <h2 className="font-display text-2xl text-beam">Settings</h2>
          <p className="text-sm text-mist mt-1.5">
            Your company's setup. Anything you leave alone keeps using the server's settings file.
          </p>
          <div role="tablist" aria-label="Settings sections" className="flex flex-wrap gap-2 mt-5">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id}
                className={`btn ${tab === id ? 'btn-primary' : ''}`} onClick={() => setParams({ tab: id }, { replace: true })}>
                {label}
              </button>
            ))}
          </div>
        </header>

        <div role="tabpanel" className="space-y-5">
          {tab === 'ai' ? <AiSettings embedded /> : !data ? <div className="skeleton h-64" /> : tab === 'branding' ? (
            <BrandingTab data={data} save={save} />
          ) : (
            <>
              <EmailPanel data={data} save={save} />
              <WhatsAppPanel data={data} save={save} />
              <RemindersPanel data={data} save={save} />
              <AlertDefaultsPanel data={data} save={save} />
            </>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
};

export default Settings;
