// What each 3D view draws, as plain data: items (boxes, discs, balls) and links. No Three.js here,
// so `node client/test/three.test.mjs` can check the numbers.
//   item: { id, shape: 'box'|'disc'|'ball', at: [x, y, z] (y is the bottom), size: [w, h, d], color, label, sub, pulse, faded, click }
//   color: a theme colour name from index.css ('alert' is --color-alert)

const CLOSED = ['Completed', 'Cancelled'];
const byName = (a, b) => String(a.name).localeCompare(String(b.name));
const scaleTo = (values, tallest) => tallest / Math.max(1, ...values);

/** Rows and columns centred on the origin. */
const grid = (i, count, gap) => {
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  return [((i % columns) - (columns - 1) / 2) * gap, (Math.floor(i / columns) - (rows - 1) / 2) * gap];
};

export const WORKLOAD_LIMIT = 36;

/** One tower per person: height is open tasks, the red top is the overdue ones. */
export const workload = (employees) => {
  const shown = [...employees].sort((a, b) => b.open - a.open || byName(a, b)).slice(0, WORKLOAD_LIMIT);
  const unit = scaleTo(shown.map((e) => e.open), 5);
  const items = shown.flatMap((e, i) => {
    const [x, z] = grid(i, shown.length, 3.8);
    const onTime = e.open - e.overdue;
    const base = Math.max(0.12, onTime * unit);
    const sub = e.overdue ? `${e.open} open · ${e.overdue} late` : `${e.open} open`;
    // A crowd of two-line tags hides the towers, so a bigger team shows names and keeps the numbers for hover.
    const common = { label: e.name, sub: shown.length > 6 ? undefined : sub, hover: `${e.name}: ${sub}`, click: e };
    const tower = { id: e._id, shape: 'box', at: [x, 0, z], size: [1.1, base, 1.1], color: e.open ? 'active' : 'dusk', ...common };
    if (!e.overdue) return [tower];
    return [{ ...tower, label: undefined, color: onTime ? 'active' : 'alert' },
      { id: `${e._id}-late`, shape: 'box', at: [x, base, z], size: [1.1, e.overdue * unit, 1.1], color: 'alert', ...common }];
  });
  return { items, links: [] };
};

/** One ball per department: size is open work, colour is how much of it is late. */
export const departments = (rows) => {
  const unit = scaleTo(rows.map((d) => d.open || 0), 1);
  const items = rows.map((d, i) => {
    const size = 1 + 2 * Math.sqrt((d.open || 0) * unit);
    const share = d.open ? (d.overdue || 0) / d.open : 0;
    return {
      id: d._id, shape: 'ball', at: [(i - (rows.length - 1) / 2) * 4, 0, 0], size: [size, size, size],
      color: share > 0.25 ? 'alert' : share > 0 ? 'signal' : 'done',
      label: d.name, sub: `${d.open || 0} open · ${d.overdue || 0} late`, click: d,
    };
  });
  return { items, links: [] };
};

/** The process as blocks joined by paths, laid out as in the flat picture (steps carry `position`). */
export const processFlow = (steps, now = Date.now()) => {
  const spots = new Map(steps.map((s) => [s.key, [(s.position?.x || 0) / 70, (s.position?.y || 0) / 32]]));
  const xs = [...spots.values()].map((p) => p[0]);
  const zs = [...spots.values()].map((p) => p[1]);
  const mid = (v) => (Math.min(...v) + Math.max(...v)) / 2;
  const centre = [mid(xs), mid(zs)];
  const place = (key) => { const [x, z] = spots.get(key); return [x - centre[0], z - centre[1]]; };
  const items = steps.map((s) => {
    const [x, z] = place(s.key);
    const late = s.state === 'active' && s.dueAt && new Date(s.dueAt).getTime() < now;
    return {
      id: s.key, shape: 'box', at: [x, 0, z], size: [2.2, s.state === 'active' ? 1 : s.state === 'done' ? 0.7 : 0.35, 1.3],
      color: late ? 'alert' : { done: 'done', active: 'signal' }[s.state] || 'dusk',
      pulse: s.state === 'active', faded: s.state === 'skipped', click: s.key,
      label: s.name, sub: late ? 'Late' : { done: 'Done', active: 'In progress', skipped: 'Not needed' }[s.state] || 'Not started',
    };
  });
  const links = steps.flatMap((s) => (s.next || []).filter((e) => spots.has(e.to)).map((e) => {
    const [x1, z1] = place(s.key);
    const [x2, z2] = place(e.to);
    const taken = s.state === 'done' && (s.taken || []).includes(e.to);
    return { from: [x1, 0.2, z1], to: [x2, 0.2, z2], color: taken ? 'done' : 'mist', dashed: Boolean(e.when || e.otherwise), arrow: true };
  }));
  return { items, links };
};

const TASK_COLOR = { 'To Do': 'pending', 'In Progress': 'active', Blocked: 'alert', 'In Review': 'signal', Completed: 'done' };

/**
 * A project's tasks, what waits on what. Columns go from "waits on nothing" rightwards; a block is taller
 * the more unfinished tasks it is holding up, directly or through others.
 */
export const blockerMap = (tasks, now = Date.now()) => {
  const live = tasks.filter((t) => t.status !== 'Cancelled');
  const byId = new Map(live.map((t) => [String(t._id), t]));
  const before = (t) => (t.blockedBy || []).map((b) => String(b?._id || b)).filter((id) => byId.has(id));
  const depth = new Map();
  const depthOf = (id, seen = new Set()) => {
    if (depth.has(id)) return depth.get(id);
    if (seen.has(id)) return 0; // a loop cannot be saved by the app; do not hang if one exists anyway
    seen.add(id);
    const d = Math.max(0, ...before(byId.get(id)).map((b) => depthOf(b, seen) + 1));
    depth.set(id, d);
    return d;
  };
  const after = new Map(live.map((t) => [String(t._id), []]));
  for (const t of live) for (const b of before(t)) after.get(b).push(String(t._id));
  const holding = (id) => {
    const seen = new Set();
    const queue = [...after.get(id)];
    while (queue.length) {
      const next = queue.pop();
      if (next === id || seen.has(next)) continue;
      seen.add(next);
      queue.push(...after.get(next));
    }
    return [...seen].filter((x) => !CLOSED.includes(byId.get(x).status)).length;
  };

  const due = (t) => (t.dueDate ? new Date(t.dueDate).getTime() : Infinity);
  const columns = [];
  [...live].sort((a, b) => due(a) - due(b)).forEach((t) => {
    const d = depthOf(String(t._id));
    (columns[d] ||= []).push(t);
  });
  // A project with few links would be one endless column, so a long column wraps.
  const WRAP = 6;
  const spots = new Map();
  let x = 0;
  for (const column of columns) {
    const list = column || [];
    list.forEach((t, i) => {
      const rows = Math.min(list.length, WRAP);
      spots.set(String(t._id), [x + Math.floor(i / WRAP) * 3, ((i % WRAP) - (rows - 1) / 2) * 2.4]);
    });
    x += Math.max(1, Math.ceil(list.length / WRAP)) * 3 + 2;
  }
  const shift = (x - 5) / 2;

  const items = live.map((t) => {
    const id = String(t._id);
    const [px, z] = spots.get(id);
    const held = CLOSED.includes(t.status) ? 0 : holding(id);
    const late = !CLOSED.includes(t.status) && due(t) < now;
    return {
      id, shape: 'box', at: [px - shift, 0, z], size: [2, 0.5 + Math.min(held, 8) * 0.45, 1.2],
      color: late ? 'alert' : TASK_COLOR[t.status] || 'mist', click: id,
      label: t.title, sub: held ? `holds up ${held}` : late ? 'Late' : t.status,
    };
  });
  const links = live.flatMap((t) => before(t).map((b) => {
    const [x1, z1] = spots.get(b);
    const [x2, z2] = spots.get(String(t._id));
    const open = !CLOSED.includes(byId.get(b).status);
    return { from: [x1 - shift, 0.3, z1], to: [x2 - shift, 0.3, z2], color: open ? 'alert' : 'done', arrow: true };
  }));
  return { items, links };
};

/** Open stages stacked as a funnel, each as wide as its rupee value; Won and Lost stand to the sides. */
export const funnel = (stages, money) => {
  const open = stages.filter((s) => !['Won', 'Lost'].includes(s.stage));
  const widest = Math.max(1, ...stages.map((s) => s.value));
  const width = (s) => 1 + 6 * Math.sqrt(s.value / widest);
  const describe = (s) => ({ id: s.stage, label: s.stage, sub: `${money(s.value)} · ${s.count}`, click: s.stage, faded: !s.count });
  const colors = ['mist', 'ice', 'active', 'active', 'signal', 'pending'];
  const items = open.map((s, i) => ({
    ...describe(s), shape: 'disc', at: [0, (open.length - 1 - i) * 1.1, 0], size: [width(s), 0.9, width(s)], color: colors[i % colors.length],
  }));
  stages.filter((s) => ['Won', 'Lost'].includes(s.stage)).forEach((s) => {
    items.push({ ...describe(s), shape: 'disc', at: [s.stage === 'Won' ? 7 : -7, 0, 0], size: [width(s), 0.9, width(s)], color: s.stage === 'Won' ? 'done' : 'alert' });
  });
  return { items, links: [] };
};

/**
 * One floor per location, one room per resource: red is in use now, purple is awaiting approval, green is free.
 * `bookings` are the upcoming ones the Bookings page already loads.
 */
export const floorPlan = (resources, bookings, clock, now = Date.now()) => {
  const floors = [...new Set(resources.map((r) => r.location || 'No location'))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  // Floors stand side by side as strips, rooms running front to back, so no room hides another.
  const deepest = Math.max(1, ...floors.map((f) => resources.filter((r) => (r.location || 'No location') === f).length));
  const items = floors.flatMap((floor, f) => {
    const rooms = resources.filter((r) => (r.location || 'No location') === floor).sort(byName);
    const x = (f - (floors.length - 1) / 2) * 4.6;
    const depth = deepest * 3.4;
    return [
      { id: `floor-${floor}`, shape: 'box', at: [x, -0.15, 0], size: [3.8, 0.12, depth + 0.4], color: 'seam', label: floor, labelAt: [0, depth / 2 + 0.6] },
      ...rooms.map((r, i) => {
        const mine = bookings.filter((b) => b.resource?._id === r._id && ['approved', 'pending'].includes(b.status))
          .sort((a, b) => new Date(a.start) - new Date(b.start));
        const current = mine.find((b) => new Date(b.start) <= now && now < new Date(b.end));
        const next = mine.find((b) => new Date(b.start) > now);
        const sub = current ? `${current.status === 'pending' ? 'Requested' : 'In use'} until ${clock(current.end)}`
          : next ? `Free until ${clock(next.start)}` : 'Free';
        return {
          id: r._id, shape: r.type === 'Equipment' ? 'disc' : 'box', at: [x, 0, (i - (rooms.length - 1) / 2) * 3.4],
          size: r.type === 'Vehicle' ? [2.6, 0.6, 1.4] : r.type === 'Equipment' ? [1.4, 0.8, 1.4] : [2.8, 1.2, 2.4],
          color: !current ? 'done' : current.status === 'pending' ? 'pending' : 'alert', label: r.name, sub, click: r._id,
        };
      }),
    ];
  });
  return { items, links: [] };
};

/** A year of days, a column per week (Monday first): height is how much falls on that day. `days` are 'YYYY-MM-DD'. */
export const yearGrid = (days, counts, today) => {
  if (!days.length) return { items: [], links: [] };
  const weekday = (key) => (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7;
  const lead = weekday(days[0]);
  const weeks = Math.ceil((lead + days.length) / 7);
  const unit = scaleTo(days.map((d) => counts[d] || 0), 4);
  const items = days.map((key, i) => {
    const n = counts[key] || 0;
    const month = key.endsWith('-01') ? new Date(`${key}T00:00:00Z`).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }) : undefined;
    return {
      id: key, shape: 'box', at: [(Math.floor((lead + i) / 7) - (weeks - 1) / 2) * 0.62, 0, (((lead + i) % 7) - 3) * 0.62],
      size: [0.5, 0.08 + n * unit, 0.5], color: key === today ? 'signal' : n ? 'active' : 'seam',
      label: month, labelAt: month ? [0, 3] : undefined, hover: `${key}: ${n}`, click: key,
    };
  });
  return { items, links: [] };
};

export const TEAM_LIMIT = 30;

/** Person against day: height is tasks completed that day. `days` are 'YYYY-MM-DD' (at most 31 are drawn). */
export const teamGrid = (employees, daily, days) => {
  const people = [...employees].sort((a, b) => b.completed - a.completed || byName(a, b)).slice(0, TEAM_LIMIT);
  const shown = days.slice(-31);
  const done = new Map(daily.map((d) => [`${d.user}|${d.date}`, d.completed]));
  const unit = scaleTo(daily.map((d) => d.completed), 2);
  const items = people.flatMap((person, row) => shown.map((day, column) => {
    const n = done.get(`${person._id}|${day}`) || 0;
    return {
      id: `${person._id}|${day}`, shape: 'box',
      at: [(column - (shown.length - 1) / 2) * 0.9, 0, (row - (people.length - 1) / 2) * 0.9], size: [0.7, 0.08 + n * unit, 0.7],
      color: n ? 'done' : 'seam', hover: `${person.name}, ${day}: ${n} completed`,
      label: column === 0 ? person.name : undefined, labelAt: column === 0 ? [-1.6, 0] : undefined,
      click: { person, day },
    };
  }));
  return { items, links: [] };
};

/** Rough centre of each state and union territory: [latitude, longitude]. Enough to put a pin in the right place. */
export const STATE_AT = {
  'Andhra Pradesh': [15.9, 79.7], 'Arunachal Pradesh': [28.2, 94.7], Assam: [26.2, 92.9], Bihar: [25.6, 85.6], Chhattisgarh: [21.3, 81.9],
  Goa: [15.3, 74.0], Gujarat: [22.7, 71.6], Haryana: [29.2, 76.3], 'Himachal Pradesh': [31.9, 77.2], Jharkhand: [23.6, 85.3],
  Karnataka: [14.7, 75.9], Kerala: [10.4, 76.4], 'Madhya Pradesh': [23.5, 78.4], Maharashtra: [19.4, 76.0], Manipur: [24.7, 93.9],
  Meghalaya: [25.5, 91.3], Mizoram: [23.3, 92.8], Nagaland: [26.1, 94.5], Odisha: [20.5, 84.4], Punjab: [31.0, 75.4],
  Rajasthan: [26.6, 73.8], Sikkim: [27.6, 88.5], 'Tamil Nadu': [11.1, 78.4], Telangana: [17.9, 79.3], Tripura: [23.7, 91.7],
  'Uttar Pradesh': [27.0, 80.9], Uttarakhand: [30.1, 79.2], 'West Bengal': [23.6, 87.9], 'Andaman and Nicobar Islands': [11.7, 92.7],
  Chandigarh: [30.7, 76.8], 'Dadra and Nagar Haveli and Daman and Diu': [20.3, 73.0], Delhi: [28.6, 77.2], 'Jammu and Kashmir': [33.8, 75.0],
  Ladakh: [34.2, 77.6], Lakshadweep: [10.6, 72.6], Puducherry: [11.9, 79.8],
};

/** Leads pinned by state (cities of a state fan out around it): height is deal value. */
export const leadMap = (leads, money) => {
  const places = new Map();
  let unplaced = 0;
  for (const lead of leads) {
    if (!STATE_AT[lead.state]) { unplaced += 1; continue; }
    const key = `${lead.state}|${lead.city || ''}`;
    if (!places.has(key)) places.set(key, { key, state: lead.state, city: lead.city, leads: [] });
    places.get(key).leads.push(lead);
  }
  const value = (p) => p.leads.reduce((n, l) => n + (l.value || 0), 0);
  const list = [...places.values()].sort((a, b) => a.key.localeCompare(b.key));
  const unit = scaleTo(list.map(value), 4);
  const xz = ([lat, lon]) => [(lon - 82) * 0.9, -(lat - 22) * 1];
  const used = {};
  const items = list.map((p) => {
    const i = used[p.state] = (used[p.state] ?? -1) + 1;
    const [x, z] = xz(STATE_AT[p.state]);
    const angle = i * 2.4;
    const spread = i ? 0.9 + i * 0.25 : 0;
    const open = p.leads.some((l) => !['Won', 'Lost'].includes(l.stage));
    return {
      id: p.key, shape: 'disc', at: [x + Math.cos(angle) * spread, 0, z + Math.sin(angle) * spread], size: [0.55, 0.3 + value(p) * unit, 0.55],
      color: open ? 'signal' : p.leads.some((l) => l.stage === 'Won') ? 'done' : 'alert',
      label: p.city || p.state, sub: `${money(value(p))} · ${p.leads.length}`, click: p,
    };
  });
  // Faint dots for every state, so the pins sit on a recognisable country.
  const ground = Object.entries(STATE_AT).map(([state, at]) => {
    const [x, z] = xz(at);
    return { id: `g-${state}`, shape: 'disc', at: [x, -0.1, z], size: [0.9, 0.05, 0.9], color: 'seam', hover: state };
  });
  return { items: [...ground, ...items], links: [], unplaced };
};
