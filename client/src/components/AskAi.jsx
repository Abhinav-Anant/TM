import React, { useContext, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LuSparkles, LuX } from 'react-icons/lu';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { UserContext } from '../context/userContext';
import { useAiFeature } from '../hooks/useAi';
import { AiText } from './AiSummary';

/**
 * "Ask your AI a question", on every page, for managers: a short brief of the page, then questions answered only
 * from the company's records. The records behind each answer are shown with what was searched for.
 */

// The conversation outlives moving between pages; it is dropped on reload, "New chat" or another sign-in.
let saved = { user: null, turns: [] };

const Records = ({ result, onFollow }) => (
  <div className="space-y-1">
    <div className="overflow-x-auto rounded-xl border border-white/10">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-mist">
            {result.columns.map((c) => <th key={c.key} className="px-3 py-2 font-medium whitespace-nowrap">{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, i) => (
            <tr key={row._link ? `${row._link}-${i}` : i} className="border-t border-white/8 align-top">
              {result.columns.map((c, col) => (
                <td key={c.key} className="px-3 py-2 text-beam min-w-20">
                  {col === 0 && row._link
                    ? <Link to={row._link} onClick={onFollow} className="hover:text-signal underline-offset-4 hover:underline">{row[c.key]}</Link>
                    : row[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <p className="text-xs text-dusk">
      Searched: {result.searched.join(' · ')} · {result.total > result.rows.length ? `showing ${result.rows.length} of ${result.total}` : `${result.total} records`}
      {result.link && <> · <Link to={result.link} onClick={onFollow} className="text-ice hover:underline">Open the page</Link></>}
    </p>
  </div>
);

const Bubble = ({ turn, onAsk, onFollow }) => {
  if (turn.role === 'user') {
    return <p className="self-end max-w-[85%] rounded-2xl rounded-br-sm bg-signal text-ink text-sm font-medium px-4 py-2.5">{turn.text}</p>;
  }
  return (
    <div className="panel-sunken rounded-2xl rounded-bl-sm p-4 space-y-3">
      <AiText text={turn.text} />
      {turn.results?.map((r) => <Records key={r.id} result={r} onFollow={onFollow} />)}
      {turn.results?.length > 0 && (turn.grounded
        ? <span className="chip chip-done">Figures checked</span>
        : <span className="chip chip-signal">Showing the records only</span>)}
      {turn.suggestions?.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {turn.suggestions.map((s) => <button key={s} type="button" className="btn btn-sm" onClick={() => onAsk(s)}>{s}</button>)}
        </div>
      )}
    </div>
  );
};

const Panel = ({ onClose }) => {
  const { user } = useContext(UserContext);
  const { pathname } = useLocation();
  if (saved.user !== user._id) saved = { user: user._id, turns: [] };
  const [turns, setTurns] = useState(saved.turns);
  const [brief, setBrief] = useState(null);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  const input = useRef(null);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const close = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);
  useEffect(() => {
    let live = true;
    setBrief(null);
    axiosInstance.post(API_PATHS.AI.BRIEF, { path: pathname })
      .then(({ data }) => { if (live) setBrief(data); })
      .catch(() => { if (live) setBrief({ text: 'Could not read this page just now.' }); });
    return () => { live = false; };
  }, [pathname]);
  useEffect(() => { if (turns.length) end.current?.scrollIntoView({ block: 'end' }); }, [turns, busy]);

  const keep = (next) => { saved.turns = next; setTurns(next); };
  const ask = async (text) => {
    const words = text.trim();
    if (!words || busy) return;
    const history = saved.turns.slice(-6).map((t) => ({ role: t.role, text: t.text }));
    keep([...saved.turns, { role: 'user', text: words }]);
    setQuestion('');
    setBusy(true);
    let answer;
    try {
      const { data } = await axiosInstance.post(API_PATHS.AI.CHAT, { question: words, history, path: pathname }, { timeout: 120000 });
      answer = data.unavailable ? { text: data.unavailable.message } : { ...data, text: data.answer };
    } catch (error) {
      answer = { text: error.response?.data?.message || "Couldn't answer just now. Try again in a minute." };
    }
    keep([...saved.turns, { ...answer, role: 'assistant' }]);
    setBusy(false);
  };

  return (
    <aside role="dialog" aria-label="Ask your AI" className="fixed inset-y-0 right-0 z-50 w-full sm:w-[30rem] flex flex-col bg-hull border-l border-white/10 shadow-2xl">
      <div className="flex items-center gap-3 px-5 py-4 border-b border-white/8">
        <h2 className="font-display text-base text-beam grow">Ask your AI</h2>
        {turns.length > 0 && <button type="button" className="btn btn-sm" onClick={() => keep([])} disabled={busy}>New chat</button>}
        <button type="button" onClick={onClose} aria-label="Close" className="btn btn-sm"><LuX aria-hidden="true" /></button>
      </div>
      <div className="grow overflow-y-auto px-5 py-4 flex flex-col gap-3" aria-live="polite">
        <h3 className="text-[11px] uppercase tracking-wide text-mist">About this page</h3>
        {brief ? (
          <div className="panel-sunken rounded-2xl p-4">
            <AiText text={brief.unavailable ? brief.unavailable.message : brief.text} />
          </div>
        ) : <div className="skeleton h-20 shrink-0" />}
        {!turns.length && brief?.suggestions?.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {brief.suggestions.map((s) => <button key={s} type="button" className="btn btn-sm" onClick={() => ask(s)}>{s}</button>)}
          </div>
        )}
        {turns.map((turn, i) => <Bubble key={i} turn={turn} onAsk={ask} onFollow={onClose} />)}
        {busy && <div className="skeleton h-14 shrink-0" />}
        <div ref={end} />
      </div>
      <form className="flex gap-2 p-4 border-t border-white/8" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
        <input ref={input} className="field grow min-w-0" aria-label="Your question" placeholder="Ask a question" maxLength={500}
          value={question} onChange={(e) => setQuestion(e.target.value)} />
        <button type="submit" className="btn btn-primary" disabled={busy || !question.trim()}>Ask</button>
      </form>
    </aside>
  );
};

/** The button on every page, and the panel it opens. */
const AskAi = () => {
  const on = useAiFeature('chat');
  const [open, setOpen] = useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  if (!on) return null;
  if (open) return <Panel onClose={close} />;
  return (
    <button type="button" onClick={() => setOpen(true)}
      className="btn btn-primary fixed right-5 bottom-5 z-40 !rounded-full shadow-xl inline-flex items-center gap-2 min-h-12">
      <LuSparkles aria-hidden="true" /> Ask your AI a question
    </button>
  );
};

export default AskAi;
