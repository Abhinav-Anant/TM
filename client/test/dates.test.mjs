// node client/test/dates.test.mjs - run under a few TZ values; day math must stay local.
import assert from 'node:assert/strict';
import { toDate, dayKey, addMonths, startOfIsoWeek, isPastDay, addDays, startOfDay, timeAgo, durationText } from '../src/utils/dates.js';

// A bare day is local midnight, not UTC (would be the previous day west of UTC).
assert.equal(toDate('2026-12-02').getDate(), 2);
assert.equal(dayKey('2026-12-02'), '2026-12-02');
assert.equal(dayKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');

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

console.log(`Date helper checks passed (TZ=${process.env.TZ || 'system'}).`);
