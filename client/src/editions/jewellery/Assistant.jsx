import React, { useState } from 'react';
import { LuSparkles, LuRefreshCw } from 'react-icons/lu';
import axiosInstance from '../../utils/axiosInstance';
import { api, useData, send, day } from './shared';
import { Page } from './ui';

const EXAMPLES = ['What sold best in the last 90 days?', 'Which jobs need attention this week?', 'What should I follow up today?'];

/** AI for management: today's briefing and questions about the shop. Figures come from the app's own records. */
const Assistant = () => {
  const [briefing, reload] = useData('/ai/briefing');
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState([]);
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    await axiosInstance.get(api('/ai/briefing'), { params: { refresh: 1 } }).catch(() => {});
    reload();
    setBusy(false);
  };
  const ask = async (words) => {
    if (!words.trim() || busy) return;
    setBusy(true);
    const data = await send('post', '/ai/ask', { question: words });
    if (data) {
      setAnswers((a) => [{ question: words, text: data.summary?.text || data.unavailable?.message }, ...a]);
      setQuestion('');
    }
    setBusy(false);
  };

  return (
    <Page menu="Assistant" title="Assistant" icon={<LuSparkles />} note={briefing && `Today, ${day(briefing.facts.date)}`}>
      <div className="panel p-4 mt-5">
        <div className="flex justify-between gap-3">
          <p className="font-display text-lg text-beam">This morning</p>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={refresh}><LuRefreshCw /> Write again</button>
        </div>
        <p className="text-[13px] whitespace-pre-line mt-2">{briefing ? briefing.summary?.text || briefing.unavailable?.message : 'Writing…'}</p>
      </div>
      <form className="flex gap-2 mt-5" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
        <input className="field" maxLength={300} placeholder="Ask about sales, stock, jobs or customers" aria-label="Your question" value={question} onChange={(e) => setQuestion(e.target.value)} />
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Working…' : 'Ask'}</button>
      </form>
      <div className="flex flex-wrap gap-2 mt-2">{EXAMPLES.map((q) => <button key={q} type="button" className="btn btn-sm" onClick={() => ask(q)}>{q}</button>)}</div>
      {answers.map((a, i) => (
        <div key={answers.length - i} className="panel p-4 mt-3">
          <p className="text-beam text-[13px]">{a.question}</p>
          <p className="text-[13px] whitespace-pre-line mt-2">{a.text}</p>
        </div>
      ))}
    </Page>
  );
};

export default Assistant;
