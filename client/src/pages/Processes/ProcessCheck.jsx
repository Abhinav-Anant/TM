import React from 'react';

/** What to sort out before saving; choosing a line opens that step. */
const ProcessCheck = ({ found, onPick }) => {
  const fixes = found.filter((f) => f.level === 'fix').length;
  if (!found.length) return <p role="status" className="chip chip-done mt-4">Checked: nothing to fix</p>;
  return (
    <section className="panel p-4 mt-4" aria-label="Check before saving">
      <p className="text-[11px] uppercase tracking-wide text-dusk">
        Check before saving: {fixes > 0 && `${fixes} to fix`}{fixes > 0 && found.length > fixes && ', '}{found.length > fixes && `${found.length - fixes} to look at`}
      </p>
      <ul className="mt-2 space-y-1 max-h-40 overflow-y-auto">
        {[...found].sort((a, b) => (a.level === 'fix' ? 0 : 1) - (b.level === 'fix' ? 0 : 1)).map((f, i) => (
          <li key={i} className="flex items-start gap-2 text-[13px]">
            <span className={`chip shrink-0 ${f.level === 'fix' ? 'chip-alert' : 'chip-signal'}`}>{f.level === 'fix' ? 'Fix' : 'Look'}</span>
            {f.step
              ? <button type="button" className="text-left text-beam hover:text-signal cursor-pointer" onClick={() => onPick(f.step)}>{f.text}</button>
              : <span className="text-beam">{f.text}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
};

export default ProcessCheck;
