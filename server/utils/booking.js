/**
 * Pure helpers for resource booking: no database, so they are unit-tested in test.smoke.js.
 */
const { DAY, MINUTE, IST_OFFSET } = require('./workTime.js');

const HOUR = 60 * MINUTE;
const MAX_BOOKING_DAYS = 30;
const PAST_GRACE_MS = 5 * MINUTE;

const envNumber = (name, fallback) => {
    const raw = String(process.env[name] ?? "").trim();
    const parsed = Number(raw);
    return raw !== "" && Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

/** Half-open spans: 10:00-11:00 and 11:00-12:00 do not clash. */
const overlaps = (a, b) => a.start < b.end && b.start < a.end;

/** Mongo filter for bookings of `resource` that hold a slot overlapping [start, end). */
const clashFilter = (resource, start, end, HOLDS_SLOT) => ({
    resource, status: { $in: HOLDS_SLOT }, start: { $lt: end }, end: { $gt: start },
});

/** Validates a requested span. Returns { start, end } or { error }. */
const parseSpan = (body = {}, now = new Date()) => {
    const start = new Date(body.start);
    const end = new Date(body.end);
    if (!body.start || !body.end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        return { error: "Choose a start and an end time" };
    }
    if (end <= start) return { error: "The end time must be after the start time" };
    if (start.getTime() < now.getTime() - PAST_GRACE_MS) return { error: "That start time has already passed" };
    if (end - start > MAX_BOOKING_DAYS * DAY) return { error: `A booking can be at most ${MAX_BOOKING_DAYS} days long` };
    return { start, end };
};

/** Milliseconds of [start, end) that fall inside [from, to]. */
const clippedMs = (start, end, from, to) => Math.max(0, Math.min(end.getTime(), to.getTime() + 1) - Math.max(start.getTime(), from.getTime()));

/**
 * Office hours available in [from, to] (IST days), for the utilisation %.
 * Work days are 0 (Sun) .. 6 (Sat); default Mon-Sat, 9 hours a day.
 */
const officeHours = (from, to, { hoursPerDay = envNumber("BOOKING_OFFICE_HOURS", 9), workDays = workDaysFromEnv() } = {}) => {
    let days = 0;
    const shift = -IST_OFFSET * MINUTE;
    for (let t = from.getTime(); t <= to.getTime(); t += DAY) {
        if (workDays.includes(new Date(t + shift).getUTCDay())) days += 1;
    }
    return days * hoursPerDay;
};

function workDaysFromEnv() {
    const raw = String(process.env.BOOKING_WORK_DAYS || "").trim();
    // Skip blanks: Number("") is 0 (Sunday), which would turn an unset variable into "Sundays only".
    const parsed = raw.split(",").map((d) => d.trim()).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
    return parsed.length ? parsed : [1, 2, 3, 4, 5, 6];
}

module.exports = { HOUR, MAX_BOOKING_DAYS, envNumber, overlaps, clashFilter, parseSpan, clippedMs, officeHours };
