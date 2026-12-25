import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import DashboardLayout from '../../components/layouts/DashboardLayout';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { formatDate } from '../../utils/dates';
import { resetAiStatus } from '../../hooks/useAi';

const FEATURES = [
  ['briefing', "Today's briefing", 'A written summary on the Dashboard of what needs attention, with the tasks likely to slip and why.'],
  ['health', 'Department and project health', 'A short check of how a department (Dashboard, when you pick its tab) or a project is doing.'],
  ['reports', 'Explain this report', 'A button on Reports that writes what stands out, compared with the period before. It goes into the Excel file too.'],
  ['chat', 'Ask your AI a question', 'A button on every page for managers: a brief of the page, then questions answered only from your records.'],
  ['processes', 'Draft processes', 'On the process design screen, admins describe a process in words and get a draft to check, or ask for a change.'],
  ['shop', 'Shop assistant', 'For management: the shop briefing, questions, message drafts, and reading supplier bills and orders.'],
];
const FEATURE_NAMES = { shop: 'Shop assistant', briefing: "Today's briefing", health: 'Department and project health', reports: 'Explain this report', chat: 'Ask your AI', processes: 'Draft processes' };

const usd = (n) => `$${(n || 0).toFixed(n >= 1 ? 2 : 3)}`;

const Toggle = ({ id, checked, onChange, label, hint, disabled }) => (
  <div className="flex items-start gap-3 py-3">
    <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled}
      className="accent-[#ffb020] w-5 h-5 mt-0.5 cursor-pointer" />
    <label htmlFor={id} className="cursor-pointer">
      <span className="block text-sm text-beam">{label}</span>
      {hint && <span className="block text-xs text-mist mt-0.5">{hint}</span>}
    </label>
  </div>
);

/**
 * Admin: switch AI summaries for managers on or off, choose the morning message, cap the month's spend,
 * and see what has been used. The AI service, model and key are set on the server and never shown here.
 */
const AiSettings = ({ embedded = false }) => {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const { data: d } = await axiosInstance.get(API_PATHS.AI.SETTINGS);
      setData(d);
      setForm({ ...d.settings, monthlyLimitUsd: String(d.settings.monthlyLimitUsd) });
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not load AI settings');
    }
  };
  useEffect(() => { load(); }, []);

  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));

  const save = async (event) => {
    event.preventDefault();
    const limit = Number(form.monthlyLimitUsd);
    if (!Number.isFinite(limit) || limit < 0 || limit > 1000) return toast.error('The monthly limit must be between $0 and $1000');
    setSaving(true);
    try {
      const { enabled, briefing, health, reports, processes, shop, briefingMessage, briefingTime } = form;
      await axiosInstance.put(API_PATHS.AI.SETTINGS, { enabled, briefing, health, reports, processes, shop, briefingMessage, briefingTime, monthlyLimitUsd: limit });
      resetAiStatus();
      toast.success('AI settings saved');
      load();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not save AI settings');
    } finally {
      setSaving(false);
    }
  };

  const usage = data?.usage;
  const spentShare = usage && form ? Math.min(100, Math.round((usage.costUsd / Math.max(Number(form.monthlyLimitUsd) || 0, 0.0001)) * 100)) : 0;

  const body = (
      <div className={embedded ? 'space-y-5' : 'py-6 space-y-5 max-w-3xl'}>
        <header className="panel p-6">
          <h2 className="font-display text-2xl text-beam">AI settings</h2>
          <p className="text-sm text-mist mt-1.5">
            AI writes short summaries for managers (you and the heads of department). The app counts every number itself;
            AI only puts them into words. Each head only sees their own departments.
          </p>
        </header>

        {!data || !form ? <div className="skeleton h-64" /> : (
          <>
            {!data.configured && (
              <p role="status" className="panel p-5 text-sm text-signal">
                AI is not set up on the server yet, so nothing will be written. Ask whoever runs the server to add the AI key to its settings file.
              </p>
            )}

            <form onSubmit={save} className="panel p-6 space-y-2">
              <Toggle id="ai-enabled" checked={form.enabled} onChange={set('enabled')} label="Use AI summaries"
                hint="Turn this off to stop every AI summary straight away." />
              <fieldset className="pl-8 border-l border-white/10 ml-2.5" disabled={!form.enabled}>
                <legend className="sr-only">Features</legend>
                {FEATURES.filter(([key]) => form[key] !== undefined).map(([key, label, hint]) => (
                  <Toggle key={key} id={`ai-${key}`} checked={form[key]} onChange={set(key)} label={label} hint={hint} />
                ))}
              </fieldset>

              <div className="pt-4 border-t border-white/8">
                <Toggle id="ai-message" checked={form.briefingMessage} onChange={set('briefingMessage')} disabled={!form.enabled || !form.briefing}
                  label="Send each manager their briefing every morning"
                  hint="Monday to Saturday, by WhatsApp, push and in the app (and email if they turn it on). Each person can switch channels off in their notification settings." />
                <div className="pl-8 flex flex-wrap items-center gap-3">
                  <label htmlFor="ai-time" className="text-sm text-mist">Send at (India time)</label>
                  <input id="ai-time" type="time" className="field w-auto py-2" value={form.briefingTime}
                    onChange={(e) => e.target.value && set('briefingTime')(e.target.value)}
                    disabled={!form.enabled || !form.briefing || !form.briefingMessage} />
                  {data.lastBriefingSent && <span className="text-xs text-mist">Last sent {formatDate(data.lastBriefingSent)}</span>}
                </div>
              </div>

              <div className="pt-4 border-t border-white/8">
                <label htmlFor="ai-limit" className="block text-sm text-beam">Monthly spending limit (US dollars)</label>
                <p className="text-xs text-mist mt-0.5">AI stops for the rest of the month once this is reached. Counted from the 1st, India time.</p>
                <input id="ai-limit" type="number" min="0" max="1000" step="0.5" inputMode="decimal" className="field w-40 mt-2"
                  value={form.monthlyLimitUsd} onChange={(e) => set('monthlyLimitUsd')(e.target.value)} />
              </div>

              <div className="pt-4">
                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
              </div>
            </form>

            {usage && (
              <section className="panel p-6" aria-labelledby="ai-usage">
                <h3 id="ai-usage" className="font-display text-base text-beam">This month</h3>
                <p className="text-sm text-mist mt-1 num">
                  {usage.requests} summaries written, {usd(usage.costUsd)} of {usd(Number(form.monthlyLimitUsd) || 0)} used
                  {usage.failed ? ` (${usage.failed} could not be written)` : ''}.
                </p>
                <div className="w-full h-1.5 rounded-full bg-white/8 overflow-hidden mt-3" aria-hidden="true">
                  <div className={`h-full rounded-full ${spentShare >= 100 ? 'bg-alert' : 'bg-signal'}`} style={{ width: `${spentShare}%` }} />
                </div>
                <div className="overflow-x-auto mt-4">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-mist">
                        <th className="py-2 pr-4 font-medium">Feature</th>
                        <th className="py-2 px-4 font-medium text-right">Summaries</th>
                        <th className="py-2 pl-4 font-medium text-right">Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(usage.byFeature).map(([key, row]) => (
                        <tr key={key} className="border-t border-white/8">
                          <td className="py-2.5 pr-4 text-beam">{FEATURE_NAMES[key] || key}</td>
                          <td className="py-2.5 px-4 text-right num">{row.requests}</td>
                          <td className="py-2.5 pl-4 text-right num">{usd(row.costUsd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </div>
  );
  // On its own (old link) or as the AI tab of the Settings page.
  return embedded ? body : <DashboardLayout activeMenu="Settings">{body}</DashboardLayout>;
};

export default AiSettings;
