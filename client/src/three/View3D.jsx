import React, { Component, lazy, Suspense, useState } from 'react';
import { LuBox, LuChevronDown, LuChevronUp } from 'react-icons/lu';
import { webglAvailable } from './theme';

// Three.js is fetched only when a 3D view is first shown.
const Scene3D = lazy(() => import('./Scene3D'));

/** A 3D view that fails must never take the page's working controls with it. */
class Safe extends Component {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  render() {
    return this.state.broken
      ? <p className="text-sm text-dusk py-6">The 3D view could not load. The rest of the page works as usual.</p>
      : this.props.children;
  }
}

/** Remembered per view. Open to begin with on a wide screen, closed on a phone so the page's own work comes first. */
const startOpen = (name) => {
  const saved = localStorage.getItem(`view3d.${name}`);
  if (saved) return saved === 'open';
  return window.matchMedia('(min-width: 768px)').matches;
};

// `always`: the view is the screen's content (the calendar's year), so it cannot be hidden.
const View3D = ({ name, title, hint, scene, children, always = false, ...rest }) => {
  const [open, setOpen] = useState(() => always || startOpen(name));
  if (!webglAvailable.cached) webglAvailable.cached = { ok: webglAvailable() };
  if (!scene.items.length) return null;
  if (!webglAvailable.cached.ok) return always ? <p className="panel p-5 text-sm text-dusk">This device cannot draw 3D. Use the Month, Week or Day view.</p> : null;

  const toggle = () => setOpen((o) => {
    localStorage.setItem(`view3d.${name}`, o ? 'closed' : 'open');
    return !o;
  });

  return (
    <section className="panel p-5 view3d" aria-label={title}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 font-display text-base text-beam"><LuBox className="text-signal shrink-0" /> {title}</h3>
          {open && hint && <p className="text-xs text-dusk mt-1">{hint}</p>}
        </div>
        {!always && (
          <button type="button" className="btn btn-sm shrink-0" aria-expanded={open} onClick={toggle}>
            {open ? <><LuChevronUp /> Hide 3D</> : <><LuChevronDown /> Show 3D</>}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-3">
          <Safe>
            <Suspense fallback={<div className="skeleton h-72" />}>
              <Scene3D scene={scene} label={`${title}. ${hint || ''}`} {...rest} />
            </Suspense>
          </Safe>
          {children}
        </div>
      )}
    </section>
  );
};

export default View3D;
