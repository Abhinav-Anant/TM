import React, { useState } from 'react';
import { LuSparkles, LuUndo2 } from 'react-icons/lu';
import axiosInstance from '../../utils/axiosInstance';
import { API_PATHS } from '../../utils/apiPaths';
import { diffSteps } from '../../utils/processCheck';

/**
 * Describe a process (or a change) in words and the designer is filled in for checking. Nothing is saved
 * until the admin presses Save, and the last change can be undone.
 */
const AiDraft = ({ template, blank, onDraft, onUndo }) => {
  const [request, setRequest] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { before, notes, diff } or { error }

  const send = async (event) => {
    event.preventDefault();
    setBusy(true);
    setResult(null);
    const before = template;
    try {
      const { data } = await axiosInstance.post(API_PATHS.PROCESSES.DRAFT,
        { description: request, current: blank ? undefined : before }, { timeout: 200000 });
      if (data.unavailable) return setResult({ error: data.unavailable.message });
      const draft = data.template;
      // A name or description the admin already typed stays.
      onDraft(blank ? { ...draft, name: before.name || draft.name, description: before.description || draft.description } : draft);
      setResult({ before, notes: data.notes, diff: blank ? null : diffSteps(before.steps, draft.steps), off: blank });
      setRequest('');
    } catch (error) {
      setResult({ error: error.response?.data?.message || 'Could not draft it. Try again in a minute.' });
    } finally {
      setBusy(false);
    }
  };

  const changes = result?.diff && [['Added', result.diff.added], ['Removed', result.diff.removed], ['Changed', result.diff.changed]].filter(([, names]) => names.length);

  return (
    <form onSubmit={send} className="panel p-4 mt-4" aria-busy={busy}>
      <label htmlFor="ai-process" className="flex items-center gap-2 text-sm font-medium text-beam">
        <LuSparkles className="text-signal" /> {blank ? 'Describe the process and AI drafts it' : 'Ask AI for a change'}
      </label>
      <div className="flex flex-col sm:flex-row gap-2 mt-2">
        <textarea id="ai-process" rows={blank ? 3 : 1} maxLength={4000} className="field grow" value={request} disabled={busy} onChange={(e) => setRequest(e.target.value)}
          placeholder={blank
            ? 'e.g. New fibre connection: site survey, approval by an admin if the cost is above ₹10,000, cabling, router setup, activation, then billing'
            : 'e.g. Add a department head approval before billing, and give cabling 3 days'} />
        <button type="submit" className="btn btn-primary self-start whitespace-nowrap" disabled={busy || !request.trim()}>{busy ? 'Working' : blank ? 'Draft it' : 'Change it'}</button>
      </div>
      <p className="text-[11px] text-dusk mt-1.5">It only fills in this screen. Check it, then save.</p>

      <div aria-live="polite">
        {result?.error && <p role="alert" className="text-[13px] text-signal mt-2">{result.error}</p>}
        {result && !result.error && (
          <div className="panel-sunken rounded-lg p-3 mt-3 text-[13px] space-y-1">
            {result.off && <p className="text-beam">Draft ready. Tick "Can be started" when you are happy with it, then save.</p>}
            {changes && changes.length === 0 && <p className="text-beam">No steps changed. Try saying it another way.</p>}
            {changes?.map(([label, names]) => <p key={label} className="text-beam"><span className="text-mist">{label}:</span> {names.join(', ')}</p>)}
            {result.notes.map((note) => <p key={note} className="text-mist">- {note}</p>)}
            <button type="button" className="btn btn-sm mt-1" onClick={() => { onUndo(result.before); setResult(null); }}><LuUndo2 /> Undo</button>
          </div>
        )}
      </div>
    </form>
  );
};

export default AiDraft;
