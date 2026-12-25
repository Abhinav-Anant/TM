// node client/test/three.test.mjs - what each 3D view draws from the data.
import assert from 'node:assert/strict';
import { workload, departments, processFlow, blockerMap, funnel, floorPlan, yearGrid, teamGrid, leadMap, STATE_AT } from '../src/three/layouts.js';
import { INDIA_LOCATIONS } from '../src/utils/indiaLocations.js';

const find = (scene, id) => scene.items.find((i) => i.id === id);
const money = (n) => `₹${n}`;
const NOW = new Date('2026-12-25T06:00:00Z').getTime();

// Workload: height follows open tasks, the overdue ones are a red top; nobody's tower vanishes.
let s = workload([{ _id: 'a', name: 'A', open: 4, overdue: 1 }, { _id: 'b', name: 'B', open: 0, overdue: 0 }, { _id: 'c', name: 'C', open: 2, overdue: 2 }]);
assert.equal(find(s, 'a').size[1] + find(s, 'a-late').size[1], 5);
assert.equal(find(s, 'a-late').color, 'alert');
assert.equal(find(s, 'c').color, 'alert', 'all late: the stub under it is red too');
assert.ok(find(s, 'b').size[1] > 0);
assert.equal(s.items.filter((i) => i.label === 'A').length, 1, 'one label per person');

s = departments([{ _id: 'x', name: 'X', open: 8, overdue: 4 }, { _id: 'y', name: 'Y', open: 2, overdue: 0 }]);
assert.equal(find(s, 'x').color, 'alert');
assert.equal(find(s, 'y').color, 'done');
assert.ok(find(s, 'x').size[0] > find(s, 'y').size[0]);

// Process: a waiting step past its time is red and pulses; skipped is faded.
s = processFlow([
  { key: '1', name: 'Survey', state: 'done', taken: ['2'], position: { x: 0, y: 0 }, next: [{ to: '2' }, { to: '3', otherwise: true }] },
  { key: '2', name: 'Fibre', state: 'active', dueAt: '2026-12-24T00:00:00Z', position: { x: 300, y: 0 } },
  { key: '3', name: 'Tell', state: 'skipped', position: { x: 300, y: 100 } },
], NOW);
assert.equal(find(s, '2').color, 'alert');
assert.equal(find(s, '2').pulse, true);
assert.equal(find(s, '3').faded, true);
assert.deepEqual(s.links.map((l) => [l.color, l.dashed]), [['done', false], ['mist', true]]);

// Blockers: the task holding up two others is tallest and leftmost; a loop does not hang.
s = blockerMap([
  { _id: 'a', title: 'A', status: 'To Do' },
  { _id: 'b', title: 'B', status: 'Blocked', blockedBy: ['a'] },
  { _id: 'c', title: 'C', status: 'To Do', blockedBy: ['b'] },
  { _id: 'd', title: 'D', status: 'Cancelled', blockedBy: ['a'] },
], NOW);
assert.equal(s.items.length, 3);
assert.equal(find(s, 'a').sub, 'holds up 2');
assert.ok(find(s, 'a').size[1] > find(s, 'b').size[1]);
assert.ok(find(s, 'a').at[0] < find(s, 'b').at[0] && find(s, 'b').at[0] < find(s, 'c').at[0]);
assert.equal(s.links.length, 2);
assert.equal(blockerMap([{ _id: 'a', status: 'To Do', blockedBy: ['b'] }, { _id: 'b', status: 'To Do', blockedBy: ['a'] }]).items.length, 2);

s = funnel([{ stage: 'New', count: 1, value: 100 }, { stage: 'Proposal', count: 2, value: 400 }, { stage: 'Won', count: 1, value: 50 }], money);
assert.ok(find(s, 'New').at[1] > find(s, 'Proposal').at[1], 'first stage on top');
assert.ok(find(s, 'Proposal').size[0] > find(s, 'New').size[0]);
assert.ok(find(s, 'Won').at[0] > 0);

s = floorPlan(
  [{ _id: 'r1', name: 'Board', location: '3rd floor', type: 'Room' }, { _id: 'r2', name: 'Car', location: 'Basement', type: 'Vehicle' }],
  [{ resource: { _id: 'r1' }, status: 'approved', start: '2026-12-25T05:00:00Z', end: '2026-12-25T07:00:00Z' },
    { resource: { _id: 'r2' }, status: 'approved', start: '2026-12-25T08:00:00Z', end: '2026-12-25T09:00:00Z' }],
  () => 'T', NOW,
);
assert.deepEqual([find(s, 'r1').color, find(s, 'r1').sub], ['alert', 'In use until T']);
assert.deepEqual([find(s, 'r2').color, find(s, 'r2').sub], ['done', 'Free until T']);

// Year: 2026 starts on a Thursday, so 1 Jan sits in the fourth row and 5 Jan starts the next column.
s = yearGrid(['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05'], { '2026-01-02': 3 }, '2026-01-05');
assert.equal(find(s, '2026-01-01').at[2], 0);
assert.ok(find(s, '2026-01-05').at[0] > find(s, '2026-01-04').at[0]);
assert.equal(find(s, '2026-01-02').size[1], 4.08);
assert.equal(find(s, '2026-01-05').color, 'signal');

s = teamGrid([{ _id: 'a', name: 'A', completed: 1 }], [{ user: 'a', date: '2026-12-02', completed: 1 }], ['2026-12-01', '2026-12-02']);
assert.equal(s.items.length, 2);
assert.equal(find(s, 'a|2026-12-02').color, 'done');
assert.equal(find(s, 'a|2026-12-01').color, 'seam');

// Every state the lead form offers has a place on the map.
assert.deepEqual(Object.keys(INDIA_LOCATIONS).filter((n) => !STATE_AT[n]), []);
s = leadMap([
  { state: 'Maharashtra', city: 'Pune', value: 100, stage: 'New' },
  { state: 'Maharashtra', city: 'Pune', value: 100, stage: 'Won' },
  { state: 'Maharashtra', city: 'Mumbai', value: 50, stage: 'Lost' },
  { state: '', value: 10, stage: 'New' },
], money);
assert.equal(s.unplaced, 1);
assert.equal(find(s, 'Maharashtra|Pune').sub, '₹200 · 2');
assert.equal(find(s, 'Maharashtra|Pune').color, 'signal');
assert.equal(find(s, 'Maharashtra|Mumbai').color, 'alert');
assert.notDeepEqual(find(s, 'Maharashtra|Pune').at, find(s, 'Maharashtra|Mumbai').at);

console.log('three layouts: ok');
