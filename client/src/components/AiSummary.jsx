import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LuRefreshCw, LuSparkles } from 'react-icons/lu';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { formatDate } from '../utils/dates';
import { useAiEndpoint, useAiFeature } from '../hooks/useAi';

/**
 * AI summaries for managers (admins and heads). The numbers and the "likely to slip" reasons are worked out
 * by the server; the written lines come from AI. Which AI service or model runs is never shown here.
 */

/** Summary text: lines starting with "- " become a list, anything else a paragraph. */
export const AiText = ({ text }) => {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const bullets = lines.filter((l) => /^[-•*]\s/.test(l));
  const prose = lines.filter((l) => !/^[-•*]\s/.test(l));
  return (
    <div className="space-y-2 text-sm text-beam leading-relaxed">
      {prose.map((line, i) => <p key={`p${i}`}>{line}</p>)}
      {bullets.length > 0 && (
        <ul className="list-disc pl-5 space-y-1.5 marker:text-signal">
          {bullets.map((line, i) => <li key={`b${i}`}>{line.replace(/^[-•*]\s+/, '')}</li>)}
        </ul>
      )}
    </div>
  );
};

/** Small label that marks text as written by AI, so nobody mistakes it for a counted figure. */
export const AiLabel = () => (
  <span className="chip chip-signal inline-flex items-center gap-1"><LuSparkles aria-hidden="true" /> AI summary</span>
);

const TIME = { hour: 'numeric', minute: '2-digit' };

/** "Written 9:02 am" plus a Refresh button. */
const Freshness = ({ at, cached, onRefresh, busy }) => (
  <div className="flex flex-wrap items-center gap-3 text-xs text-mist">
    {at && <span>Written {formatDate(at, TIME)}{cached ? '' : ' just now'}</span>}
    <button type="button" className="btn btn-sm" onClick={onRefresh} disabled={busy} aria-label="Write the summary again">
      <LuRefreshCw className={busy ? 'animate-spin' : ''} aria-hidden="true" /> Refresh
    </button>
  </div>
);

/** The written part of a card: the summary, a reason it is missing, or a loading shimmer. */
export const SummaryBlock = ({ loading, data, error, onRefresh }) => {
  if (loading && !data) return <div className="skeleton h-20" />;
  if (error) return <p className="text-sm text-alert">{error}</p>;
  if (!data) return null;
  if (data.summary) {
    return (
      <div className="space-y-3">
        <AiText text={data.summary.text} />
        <Freshness at={data.summary.at} cached={data.summary.cached} onRefresh={onRefresh} busy={loading} />
      </div>
    );
  }
  return data.unavailable ? <p className="text-sm text-mist">{data.unavailable.message}</p> : null;
};

/** One task likely to slip: title (links to the task), who and when, and the reasons the app found. */
export const SlippingList = ({ items }) => {
  if (!items?.length) return <p className="text-sm text-mist">Nothing looks at risk right now.</p>;
  return (
    <ul className="divide-y divide-white/8">
      {items.map((t) => (
        <li key={t.id} className="py-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <Link to={`/user/task-details/${t.id}`} className="text-sm text-beam hover:text-signal font-medium">{t.title}</Link>
            <span className="text-xs text-mist num">
              {[t.assignees.join(', ') || 'Unassigned', t.project, t.dueDate && `due ${formatDate(t.dueDate)}`].filter(Boolean).join(' · ')}
            </span>
          </div>
          <p className="text-xs text-signal mt-1">{t.reasons.join(' · ')}</p>
        </li>
      ))}
    </ul>
  );
};

/** The Dashboard's morning briefing card. Managers only. */
export const BriefingCard = () => {
  const on = useAiFeature('briefing');
  const briefing = useAiEndpoint(API_PATHS.AI.BRIEFING, { enabled: Boolean(on) });
  if (!on) return null;
  const facts = briefing.data?.facts;
  return (
    <section className="panel p-6 space-y-4" aria-labelledby="briefing-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="briefing-title" className="font-display text-base text-beam">Today's briefing</h3>
        <AiLabel />
      </div>
      <SummaryBlock {...briefing} onRefresh={briefing.refresh} />
      {facts && (
        <div className="pt-4 border-t border-white/8">
          <h4 className="text-[11px] uppercase tracking-wide text-mist mb-1">Likely to slip</h4>
          <SlippingList items={facts.slipping} />
          {facts.stretched?.length > 0 && (
            <p className="text-xs text-mist mt-3">
              <span className="text-beam">Stretched: </span>
              {facts.stretched.map((p) => `${p.name} (${p.open} open${p.overdue ? `, ${p.overdue} overdue` : ''})`).join(' · ')}
            </p>
          )}
        </div>
      )}
    </section>
  );
};

/** Department or project health: a short written check plus the tasks at risk. Managers only. */
export const HealthCard = ({ url, title = 'How it is doing', showSlipping = true }) => {
  const on = useAiFeature('health');
  const health = useAiEndpoint(url, { enabled: Boolean(on && url) });
  if (!on || !url) return null;
  if (health.error && /not found/i.test(health.error)) return null;
  const facts = health.data?.facts;
  return (
    <section className="panel-sunken rounded-2xl p-5 space-y-3" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-display text-sm text-beam">{title}</h4>
        <AiLabel />
      </div>
      <SummaryBlock {...health} onRefresh={health.refresh} />
      {showSlipping && facts?.slipping?.length > 0 && (
        <div className="pt-3 border-t border-white/8">
          <h5 className="text-[11px] uppercase tracking-wide text-mist mb-1">At risk</h5>
          <SlippingList items={facts.slipping} />
        </div>
      )}
    </section>
  );
};

/** "Explain this report": written on request, for the report and dates on screen. Managers only. */
export const ExplainReport = ({ kind, from, to, enabled = true }) => {
  const on = useAiFeature('reports');
  const [state, setState] = useState({ loading: false, data: null, error: '' });
  // A new report or new dates make the old words wrong: clear them.
  useEffect(() => { setState({ loading: false, data: null, error: '' }); }, [kind, from, to]);
  if (!on || !enabled) return null;

  const explain = async (refresh = false) => {
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const { data } = await axiosInstance.post(API_PATHS.AI.EXPLAIN_REPORT(kind), { from, to, refresh });
      setState({ loading: false, data, error: '' });
    } catch (error) {
      setState({ loading: false, data: null, error: error.response?.data?.message || 'Could not explain this report.' });
    }
  };

  if (!state.data && !state.loading && !state.error) {
    return (
      <button type="button" className="btn btn-sm" onClick={() => explain(false)}>
        <LuSparkles aria-hidden="true" /> Explain this report
      </button>
    );
  }
  return (
    <section className="panel-sunken rounded-2xl p-5 space-y-3 w-full" aria-label="Report explained">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-display text-sm text-beam">What this report says</h4>
        <AiLabel />
      </div>
      <SummaryBlock {...state} onRefresh={() => explain(true)} />
      {state.data?.summary && <p className="text-xs text-dusk">The Excel download includes this summary on a second sheet.</p>}
    </section>
  );
};
