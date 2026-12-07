// node client/test/dates.test.mjs - run under a few TZ values; day math must stay IST whatever the browser's zone.
import assert from 'node:assert/strict';
import { toDate, dayKey, addMonths, startOfIsoWeek, isPastDay, addDays, startOfDay, timeAgo, durationText, formatDate, ist, istInputToIso, isoToIstInput, DATE_TIME } from '../src/utils/dates.js';

// A bare day is IST midnight, not UTC or browser-local.
assert.equal(toDate('2026-12-02').toISOString(), '2026-12-01T18:30:00.000Z');
assert.equal(dayKey('2026-12-02'), '2026-12-02');
// 20:00Z on the 3rd is 01:30 on the 4th in India, even in a browser west of it.
assert.equal(dayKey('2026-12-03T20:00:00Z'), '2026-12-04');
assert.equal(startOfDay('2026-12-03T20:00:00Z').toISOString(), '2026-12-03T18:30:00.000Z');
assert.equal(ist('2026-12-03T20:00:00Z').hours, 1);
assert.equal(formatDate('2026-12-03T20:00:00Z'), '4 Dec 2026', 'day first, IST day');

// Month steps clamp instead of overflowing.
assert.equal(dayKey(addMonths('2026-01-31', 1)), '2026-02-28');
assert.equal(dayKey(addMonths('2024-01-31', 1)), '2024-02-29');
assert.equal(dayKey(addMonths('2026-03-31', -1)), '2026-02-28');
assert.equal(dayKey(addMonths('2026-12-15', 1)), '2027-01-15');

// ISO weeks start on Monday; Sunday belongs to the week before.
assert.equal(dayKey(startOfIsoWeek('2026-12-02')), '2026-11-30'); // Wed
assert.equal(dayKey(startOfIsoWeek('2026-12-06')), '2026-11-30'); // Sun
assert.equal(dayKey(startOfIsoWeek('2026-11-30')), '2026-11-30'); // Mon

// Overdue means a day before today, not a time earlier today.
assert.equal(isPastDay(addDays(startOfDay(), -1)), true);
assert.equal(isPastDay(new Date(startOfDay().getTime() + 1)), false);

assert.match(timeAgo(Date.now() - 3 * 864e5), /3 days ago/);
assert.equal(durationText(Date.now() - 2 * 36e5), '2 hours');

// A datetime-local value is an IST wall clock, whatever the browser's zone.
assert.equal(istInputToIso('2030-03-14T15:30'), '2030-03-14T10:00:00.000Z');
assert.equal(isoToIstInput('2030-03-14T10:00:00.000Z'), '2030-03-14T15:30');
assert.equal(istInputToIso(''), '');
assert.match(formatDate('2030-03-14T10:00:00.000Z', DATE_TIME), /3:30\s?pm/i);

console.log(`Date helper checks passed (TZ=${process.env.TZ || 'system'}).`);
