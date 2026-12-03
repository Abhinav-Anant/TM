// Local-time date helpers on Intl + Date (replacing moment). Labels follow the
// browser's locale. A bare 'YYYY-MM-DD' is a local day, as moment read it:
// new Date('2026-12-02') alone would be UTC midnight, a day early west of UTC.
export const toDate = (v = Date.now()) =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00`) : new Date(v);

export const DATE = { day: 'numeric', month: 'short', year: 'numeric' }; // 2 Dec 2026
export const DAY_MONTH = { day: 'numeric', month: 'short' }; // 2 Dec
export const LONG_DATE = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
export const DATE_TIME = { dateStyle: 'medium', timeStyle: 'short' };

export const formatDate = (v, opts = DATE) => toDate(v).toLocaleString(undefined, opts);

const pad = (n) => String(n).padStart(2, '0');
/** 'YYYY-MM-DD' in local time: date-input values and calendar keys. */
export const dayKey = (v) => {
  const d = toDate(v);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const startOfDay = (v) => { const d = toDate(v); d.setHours(0, 0, 0, 0); return d; };
export const addDays = (v, n) => { const d = toDate(v); d.setDate(d.getDate() + n); return d; };
export const startOfIsoWeek = (v) => { const d = startOfDay(v); return addDays(d, -((d.getDay() + 6) % 7)); };
export const startOfMonth = (v) => { const d = toDate(v); return new Date(d.getFullYear(), d.getMonth(), 1); };
export const endOfMonth = (v) => { const d = toDate(v); return new Date(d.getFullYear(), d.getMonth() + 1, 0); };
/** Clamps like moment: 31 Jan + 1 month is 28/29 Feb, not 3 Mar. */
export const addMonths = (v, n) => {
  const d = toDate(v);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, endOfMonth(d).getDate()));
  return d;
};

/** Due on a day before today (moment's isBefore(now, 'day')). */
export const isPastDay = (v) => startOfDay(v) < startOfDay();

const UNITS = [['year', 31536e6], ['month', 2592e6], ['day', 864e5], ['hour', 36e5], ['minute', 6e4]];
const pickUnit = (v) => {
  const ms = toDate(v) - Date.now();
  for (const [unit, size] of UNITS) if (Math.abs(ms) >= size) return [unit, Math.round(ms / size)];
  return ['second', 0];
};

/** "3 days ago", "in 2 hours", "yesterday", "now". */
export const timeAgo = (v) => {
  const [unit, n] = pickUnit(v);
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(n, unit);
};

/** "3 days" - the distance without "ago"/"in". */
export const durationText = (v) => {
  const [unit, n] = pickUnit(v);
  return new Intl.NumberFormat(undefined, { style: 'unit', unit, unitDisplay: 'long' }).format(Math.abs(n));
};
