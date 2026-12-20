// node client/test/recurrence.test.mjs - the form's preview and wording must match the server's rules.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describeRecurrence, nextOccurrence, defaultRule, RECURRENCE_WEEKDAYS } from '../src/utils/recurrence.js';

const server = createRequire(import.meta.url)('../../server/utils/recurrence.js');

const rules = [
  { every: 1, unit: 'day' },
  { every: 3, unit: 'day' },
  { every: 1, unit: 'week', weekdays: [1, 4] },
  { every: 1, unit: 'week', weekdays: [1, 2, 3, 4, 5] },
  { every: 2, unit: 'week', weekdays: [0, 6] },
  { every: 1, unit: 'month', monthMode: 'day', monthDay: 31 },
  { every: 3, unit: 'month', monthMode: 'day', monthDay: 15 },
  { every: 1, unit: 'month', monthMode: 'weekday', nth: 2, weekday: 1 },
  { every: 2, unit: 'month', monthMode: 'weekday', nth: -1, weekday: 5 },
];
const dues = ['2026-01-01T00:00:00.000Z', '2026-01-31T00:00:00.000Z', '2026-02-28T00:00:00.000Z', '2026-01-06T18:30:00.000Z', '2026-12-27T00:00:00.000Z'];
const early = new Date('2025-01-01T00:00:00Z');

for (const rule of rules) {
  assert.equal(describeRecurrence('custom', rule), server.describeRecurrence('custom', rule), JSON.stringify(rule));
  for (const due of dues) {
    let a = due, b = due;
    for (let i = 0; i < 4; i += 1) { // walk a few copies down the chain
      a = nextOccurrence(a, rule).toISOString();
      b = server.nextDueDate(b, 'custom', early, rule).toISOString();
      assert.equal(a, b, `${JSON.stringify(rule)} from ${due}, step ${i + 1}`);
    }
  }
}
for (const r of ['none', 'daily', 'weekly', 'monthly']) assert.equal(describeRecurrence(r), server.describeRecurrence(r));
assert.equal(describeRecurrence('custom', { every: 0, unit: 'day' }), '', 'an unfinished rule has no wording yet');
assert.equal(nextOccurrence('2026-01-01T00:00:00Z', { every: 1, unit: 'week', weekdays: [] }), null, 'nor a preview');

// A fresh rule starts from the due date: its weekday, its day of month, its week of the month.
assert.deepEqual(defaultRule('2026-01-12'), { every: 1, unit: 'week', weekdays: [1], monthMode: 'day', monthDay: 12, nth: 2, weekday: 1 });
assert.deepEqual(defaultRule('2026-01-30'), { every: 1, unit: 'week', weekdays: [5], monthMode: 'day', monthDay: 30, nth: -1, weekday: 5 }, 'the 5th Friday is "last"');
assert.equal(defaultRule(null).weekdays.length, 1);
assert.deepEqual(RECURRENCE_WEEKDAYS.map((d) => d.value), [1, 2, 3, 4, 5, 6, 0], 'pickers list Monday first');

console.log('Recurrence helper checks passed.');
