// Custom repeat rules, for the task form's preview and the wording shown around the app.
// Mirrors server/utils/recurrence.js (the server decides the real dates);
// client/test/recurrence.test.mjs checks the two agree.

const DAY = 864e5;
const IST = 330 * 60 * 1000;

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDINALS = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th', '-1': 'last' };

/** Weekday choices, Monday first. value follows Date#getDay (0 = Sunday). */
export const RECURRENCE_WEEKDAYS = [1, 2, 3, 4, 5, 6, 0].map((value) => ({ value, label: WEEKDAY_NAMES[value].slice(0, 3), name: WEEKDAY_NAMES[value] }));
export const RECURRENCE_NTHS = [1, 2, 3, 4, -1].map((value) => ({ value, label: ORDINALS[value] }));
export const RECURRENCE_UNITS = [
  { value: 'day', label: 'days' },
  { value: 'week', label: 'weeks' },
  { value: 'month', label: 'months' },
];

const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

const isValid = (rule) => {
  if (!rule || !isInt(Number(rule.every), 1, 99)) return false;
  if (rule.unit === 'day') return true;
  if (rule.unit === 'week') return Array.isArray(rule.weekdays) && rule.weekdays.length > 0;
  if (rule.unit !== 'month') return false;
  if (rule.monthMode === 'day') return isInt(Number(rule.monthDay), 1, 31);
  return rule.monthMode === 'weekday' && [1, 2, 3, 4, -1].includes(Number(rule.nth)) && isInt(Number(rule.weekday), 0, 6);
};

const dayOf = (y, m, d) => Math.floor(Date.UTC(y, m, d) / DAY);
const weekdayOf = (day) => (day + 4) % 7;
const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

const monthOccurrence = (rule, y, m) => {
  if (rule.monthMode === 'day') return dayOf(y, m, Math.min(Number(rule.monthDay), daysInMonth(y, m)));
  const weekday = Number(rule.weekday);
  if (Number(rule.nth) === -1) {
    const last = dayOf(y, m, daysInMonth(y, m));
    return last - ((weekdayOf(last) - weekday + 7) % 7);
  }
  const first = dayOf(y, m, 1);
  return first + ((weekday - weekdayOf(first) + 7) % 7) + 7 * (Number(rule.nth) - 1);
};

// First occurrence day strictly after `base` (IST day number).
const nextDay = (rule, base) => {
  const every = Number(rule.every);
  if (rule.unit === 'day') return base + every;
  if (rule.unit === 'week') {
    const weekStart = base - ((weekdayOf(base) + 6) % 7);
    const offsets = rule.weekdays.map((d) => (Number(d) + 6) % 7).sort((a, b) => a - b);
    for (let b = 0; ; b += every) {
      for (const off of offsets) {
        const day = weekStart + b * 7 + off;
        if (day > base) return day;
      }
    }
  }
  const start = new Date(base * DAY);
  for (let k = 0; ; k += every) {
    const day = monthOccurrence(rule, start.getUTCFullYear(), start.getUTCMonth() + k);
    if (day > base) return day;
  }
};

/** The first date after `dueDate` that the rule lands on (same time of day), or null for an unfinished rule. */
export const nextOccurrence = (dueDate, rule) => {
  if (!dueDate || !isValid(rule)) return null;
  const shifted = new Date(dueDate).getTime() + IST;
  const base = Math.floor(shifted / DAY);
  return new Date(nextDay(rule, base) * DAY + (shifted - base * DAY) - IST);
};

const every = (n, unit) => (n === 1 ? unit : `${n} ${unit}s`);

/** "Repeats every 2 weeks on Mon, Thu". Empty when the task does not repeat or the rule is unfinished. */
export const describeRecurrence = (recurrence, rule) => {
  if (!recurrence || recurrence === 'none') return '';
  if (recurrence !== 'custom') return `Repeats ${recurrence}`;
  if (!rule) return 'Repeats on a custom schedule';
  if (!isValid(rule)) return '';
  const n = Number(rule.every);
  if (rule.unit === 'day') return `Repeats every ${every(n, 'day')}`;
  if (rule.unit === 'week') {
    const days = rule.weekdays.map(Number);
    if (n === 1 && [...days].sort().join() === '1,2,3,4,5') return 'Repeats every weekday (Mon to Fri)';
    const names = RECURRENCE_WEEKDAYS.filter((d) => days.includes(d.value)).map((d) => d.label);
    return `Repeats every ${every(n, 'week')} on ${names.join(', ')}`;
  }
  if (rule.monthMode === 'day') return `Repeats every ${every(n, 'month')} on day ${Number(rule.monthDay)}`;
  return `Repeats on the ${ORDINALS[Number(rule.nth)]} ${WEEKDAY_NAMES[Number(rule.weekday)]} of every ${every(n, 'month')}`;
};

/**
 * A starting rule shaped by the due date ("2026-01-12", or today when empty), so picking
 * Custom offers "every week on Monday", "day 12" and "the 2nd Monday" for a Monday the 12th.
 */
export const defaultRule = (dayKey) => {
  const [y, m, d] = (dayKey || new Date(Date.now() + IST).toISOString().slice(0, 10)).split('-').map(Number);
  const weekday = weekdayOf(dayOf(y, m - 1, d));
  return {
    every: 1,
    unit: 'week',
    weekdays: [weekday],
    monthMode: 'day',
    monthDay: d,
    nth: d > 28 ? -1 : Math.ceil(d / 7), // a 5th weekday only exists as "last"
    weekday,
  };
};
