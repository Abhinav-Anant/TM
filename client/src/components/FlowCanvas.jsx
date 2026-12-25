import React, { useMemo, useRef, useState } from 'react';

const W = 200;
const H = 68;
const GAP_X = 72;
const GAP_Y = 28;

/** Columns by how far a step is from the start: used when nobody has arranged the steps by hand. */
// eslint-disable-next-line react-refresh/only-export-components
export const autoLayout = (steps) => {
  const depth = new Map(steps.map((s) => [s.key, 0]));
  for (let pass = 0; pass < steps.length; pass += 1) {
    for (const s of steps) for (const e of s.next || []) {
      if (depth.has(e.to) && depth.get(e.to) < depth.get(s.key) + 1 && depth.get(s.key) < steps.length) depth.set(e.to, depth.get(s.key) + 1);
    }
  }
  const used = {};
  return steps.map((s) => {
    const column = depth.get(s.key);
    used[column] = (used[column] ?? -1) + 1;
    return { ...s, position: { x: 16 + column * (W + GAP_X), y: 16 + used[column] * (H + GAP_Y) } };
  });
};

const curve = (from, to) => {
  const bend = Math.max(36, Math.abs(to.x - from.x) / 2);
  return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
};

const TONE = {
  waiting: 'border-white/12',
  active: 'border-signal shadow-[0_0_18px_-4px_rgba(255,176,32,0.7)]',
  done: 'border-done/60',
  skipped: 'border-white/10 border-dashed opacity-45',
};

/**
 * The picture of a process: a box per step and a line per path. With `onMove` / `onConnect` it is the designer:
 * drag a box to move it, drag from its right-hand dot onto another box to join them. Every path can also be
 * edited from the step's own panel, so nothing needs a mouse.
 */
const FlowCanvas = ({ steps, selected, onSelect, onMove, onConnect, edgeLabel, subtitle }) => {
  const box = useRef(null);
  const moved = useRef(false);
  const [drag, setDrag] = useState(null); // { key, dx, dy } while moving, { from, x, y } while connecting
  const byKey = useMemo(() => new Map(steps.map((s) => [s.key, s])), [steps]);
  const width = Math.max(320, ...steps.map((s) => s.position.x + W + 40));
  const height = Math.max(220, ...steps.map((s) => s.position.y + H + 40));

  const point = (event) => {
    const rect = box.current.getBoundingClientRect();
    return { x: event.clientX - rect.left + box.current.scrollLeft, y: event.clientY - rect.top + box.current.scrollTop };
  };

  const move = (event) => {
    if (!drag) return;
    const p = point(event);
    if (drag.from) return setDrag({ ...drag, ...p });
    moved.current = true;
    onMove(drag.key, { x: Math.max(0, Math.round((p.x - drag.dx) / 8) * 8), y: Math.max(0, Math.round((p.y - drag.dy) / 8) * 8) });
  };

  const up = (event) => {
    if (drag?.from) {
      const p = point(event);
      const target = steps.find((s) => p.x >= s.position.x && p.x <= s.position.x + W && p.y >= s.position.y && p.y <= s.position.y + H);
      if (target && target.key !== drag.from) onConnect(drag.from, target.key);
    }
    setDrag(null);
  };

  return (
    <div
      ref={box} onPointerMove={move} onPointerUp={up} onPointerLeave={() => setDrag(null)}
      className="panel-sunken rounded-xl overflow-auto max-h-[70dvh]"
    >
      <div className="relative" style={{ width, height }}>
        <svg width={width} height={height} className="absolute inset-0 text-mist" aria-hidden="true">
          <defs>
            <marker id="flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0 L8 4 L0 8 z" fill="currentColor" />
            </marker>
          </defs>
          {steps.flatMap((s) => (s.next || []).filter((e) => byKey.has(e.to)).map((e) => {
            const from = { x: s.position.x + W, y: s.position.y + H / 2 };
            const target = byKey.get(e.to).position;
            const to = { x: target.x, y: target.y + H / 2 };
            const dead = s.state === 'skipped' || (s.state === 'done' && !(s.taken || []).includes(e.to));
            const label = edgeLabel?.(e, s);
            return (
              <g key={`${s.key}-${e.to}`} opacity={dead ? 0.25 : 1}>
                <path d={curve(from, to)} fill="none" stroke="currentColor" strokeWidth={selected === s.key ? 2.2 : 1.3} strokeDasharray={e.when || e.otherwise ? '5 4' : undefined} markerEnd="url(#flow-arrow)" />
                {label && <text x={to.x - 10} y={to.y - 8} textAnchor="end" className="fill-current text-[10px]">{label}</text>}
              </g>
            );
          }))}
          {drag?.from && byKey.has(drag.from) && (
            <path d={curve({ x: byKey.get(drag.from).position.x + W, y: byKey.get(drag.from).position.y + H / 2 }, drag)} fill="none" stroke="currentColor" strokeWidth="1.5" />
          )}
        </svg>
        {steps.map((s) => (
          <div key={s.key} className="absolute" style={{ left: s.position.x, top: s.position.y, width: W, height: H }}>
            <button
              type="button"
              aria-pressed={selected === s.key}
              onClick={() => { if (!moved.current) onSelect?.(s.key); moved.current = false; }}
              onPointerDown={onMove ? (event) => {
                const p = point(event);
                moved.current = false;
                setDrag({ key: s.key, dx: p.x - s.position.x, dy: p.y - s.position.y });
              } : undefined}
              className={`panel w-full h-full px-3 text-left border ${TONE[s.state] || 'border-white/15'} ${selected === s.key ? '!border-ice' : ''} ${onMove ? 'cursor-grab touch-none select-none' : 'cursor-pointer'}`}
            >
              <span className="block text-[13px] font-medium text-beam truncate">{s.name || 'Unnamed step'}</span>
              <span className="block text-[11px] text-dusk truncate">{subtitle?.(s)}</span>
            </button>
            {onConnect && (
              <span
                onPointerDown={(event) => { event.stopPropagation(); setDrag({ from: s.key, ...point(event) }); }}
                title="Drag onto another step to join them"
                className="absolute -right-2 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-signal border-2 border-void cursor-crosshair touch-none"
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export default FlowCanvas;
