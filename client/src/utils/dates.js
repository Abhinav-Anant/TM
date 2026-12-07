// Date helpers on Intl + Date. The business runs in India, so every day boundary,
// calendar key and label is IST (Asia/Kolkata) whatever timezone the browser is in,
// and labels are day-first (en-IN). IST is a fixed +05:30 with no DST, so "IST wall
// clock" is just the instant shifted by 330 minutes and read with getUTC*.
const IST_MS = 330 * 60000;
const DAY_MS = 864e5;
const LOCALE = 'en-IN';
const TZ = 'Asia/Kolkata';

/** A bare 'YYYY-MM-DD' is that day's IST midnight (new Date('2026-12-02') alone would be UTC). */
export const toDate = (v = Date.now()) =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00+05:30`) : new Date(v);

/** The IST wall-clock fields of an instant. */
export const ist = (v) => {
  const s = new Date(toDate(v).getTime() + IST_MS);
  return { year: s.getUTCFullYear(), month: s.getUTCMonth(), date: s.getUTCDate(), day: s.getUTCDay(), hours: s.getUTCHours() };
};
// The instant of IST midnight on year/month/date (overflow rolls over, like Date.UTC).
const fromIst = (year, month, date) => new Date(Date.UTC(year, month, date) - IST_MS);

export const DATE = { day: 'numeric', month: 'short', year: 'numeric' }; // 2 Dec 2026
export const DAY_MONTH = { day: 'numeric', month: 'short' }; // 2 Dec
export const LONG_DATE = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
export const DATE_TIME = { dateStyle: 'medium', timeStyle: 'short' };

export const formatDate = (v, opts = DATE) => toDate(v).toLocaleString(LOCALE, { timeZone: TZ, ...opts });

const pad = (n) => String(n).padStart(2, '0');
/** 'YYYY-MM-DD' of the IST day: date-input values and calendar keys. */
export const dayKey = (v) => {
  const { year, month, date } = ist(v);
  return `${year}-${pad(month + 1)}-${pad(date)}`;
};

/** A datetime-local value ('2030-03-14T15:30') read as IST -> ISO instant; '' stays ''. */
export const istInputToIso = (value) => (value ? new Date(`${value}:00+05:30`).toISOString() : '');
/** An instant -> the IST 'YYYY-MM-DDTHH:mm' a datetime-local input shows. */
export const isoToIstInput = (v) => new Date(toDate(v).getTime() + IST_MS).toISOString().slice(0, 16);

export const startOfDay = (v) => { const { year, month, date } = ist(v); return fromIst(year, month, date); };
export const addDays = (v, n) => new Date(toDate(v).getTime() + n * DAY_MS);
export const startOfIsoWeek = (v) => { const d = startOfDay(v); return addDays(d, -((ist(d).day + 6) % 7)); };
export const startOfMonth = (v) => { const { year, month } = ist(v); return fromIst(year, month, 1); };
export const endOfMonth = (v) => { const { year, month } = ist(v); return fromIst(year, month + 1, 0); };
/** Clamps like moment: 31 Jan + 1 month is 28/29 Feb, not 3 Mar. Keeps the time of day. */
export const addMonths = (v, n) => {
  const { year, month, date } = ist(v);
  const last = ist(fromIst(year, month + n + 1, 0)).date;
  const timeOfDay = toDate(v) - startOfDay(v);
  return new Date(fromIst(year, month + n, Math.min(date, last)).getTime() + timeOfDay);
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
  return new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' }).format(n, unit);
};

/** "3 days" - the distance without "ago"/"in". */
export const durationText = (v) => {
  const [unit, n] = pickUnit(v);
  return new Intl.NumberFormat(LOCALE, { style: 'unit', unit, unitDisplay: 'long' }).format(Math.abs(n));
};
