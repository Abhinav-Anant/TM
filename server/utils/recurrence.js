const RECURRENCES = ["none", "daily", "weekly", "monthly", "custom"];

const DAY = 24 * 60 * 60 * 1000;

// UTC throughout: the client stores due dates as UTC midnight ("2026-01-31T00:00:00Z"),
// so local-time maths on an IST server would land on the wrong calendar day.
const addMonths = (date, n) => {
    const d = new Date(date);
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + n);
    const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, lastDay));
    return d;
};

// The nth occurrence after `date`, always measured from `date` itself so a
// clamped month (31 Jan -> 28 Feb) does not drag later ones to the 28th.
const STEPS = {
    daily: (date, n) => new Date(new Date(date).getTime() + n * DAY),
    weekly: (date, n) => new Date(new Date(date).getTime() + 7 * n * DAY),
    monthly: addMonths,
};

// --- custom rules -----------------------------------------------------------
// A custom rule is { every, unit: "day" | "week" | "month", ... }:
//   week:  weekdays [0-6] (0 = Sunday, like Date#getDay)
//   month: monthMode "day" + monthDay 1-31, or monthMode "weekday" + nth (1-4, -1 = last) + weekday
// Maths is on IST calendar days (the server runs in Asia/Kolkata and due dates arrive as
// UTC or IST midnight); the due date's time of day carries over to every occurrence.

const IST = 330 * 60 * 1000;
const UNITS = ["day", "week", "month"];
const NTHS = [1, 2, 3, 4, -1];
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/** Validates a client-supplied rule. Returns { rule } (only the fields its unit uses) or { error }. */
const normalizeRule = (input) => {
    if (!input || typeof input !== "object") return { error: "A custom repeat needs a rule" };
    const every = Number(input.every);
    if (!isInt(every, 1, 99)) return { error: "Repeat every must be a whole number from 1 to 99" };
    if (!UNITS.includes(input.unit)) return { error: `Repeat unit must be one of ${UNITS.join(", ")}` };
    if (input.unit === "day") return { rule: { every, unit: "day" } };
    if (input.unit === "week") {
        const days = Array.isArray(input.weekdays) ? input.weekdays.map(Number) : [];
        if (!days.length || !days.every((d) => isInt(d, 0, 6))) return { error: "Pick at least one weekday" };
        return { rule: { every, unit: "week", weekdays: [...new Set(days)].sort((a, b) => a - b) } };
    }
    if (input.monthMode === "day") {
        const monthDay = Number(input.monthDay);
        if (!isInt(monthDay, 1, 31)) return { error: "Day of the month must be from 1 to 31" };
        return { rule: { every, unit: "month", monthMode: "day", monthDay } };
    }
    if (input.monthMode === "weekday") {
        const nth = Number(input.nth);
        const weekday = Number(input.weekday);
        if (!NTHS.includes(nth)) return { error: "Week of the month must be 1st to 4th, or last" };
        if (!isInt(weekday, 0, 6)) return { error: "Pick a weekday" };
        return { rule: { every, unit: "month", monthMode: "weekday", nth, weekday } };
    }
    return { error: "A monthly repeat is either on a day of the month or on a weekday" };
};

// Days since the epoch, counted on IST calendar days.
const dayOf = (y, m, d) => Math.floor(Date.UTC(y, m, d) / DAY);
const weekdayOf = (day) => (day + 4) % 7; // 1 Jan 1970 was a Thursday

const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

const monthOccurrence = (rule, y, m) => {
    if (rule.monthMode === "day") return dayOf(y, m, Math.min(rule.monthDay, daysInMonth(y, m)));
    const first = dayOf(y, m, 1);
    if (rule.nth === -1) {
        const last = dayOf(y, m, daysInMonth(y, m));
        return last - ((weekdayOf(last) - rule.weekday + 7) % 7);
    }
    return first + ((rule.weekday - weekdayOf(first) + 7) % 7) + 7 * (rule.nth - 1);
};

/** Occurrence days of `rule` strictly after day `base`, in order (endless). */
function* customDays(rule, base) {
    if (rule.unit === "day") {
        for (let k = 1; ; k += 1) yield base + k * rule.every;
    }
    if (rule.unit === "week") {
        const weekStart = base - ((weekdayOf(base) + 6) % 7); // Monday
        const offsets = rule.weekdays.map((d) => (d + 6) % 7).sort((a, b) => a - b);
        for (let b = 0; ; b += rule.every) {
            for (const off of offsets) {
                const day = weekStart + b * 7 + off;
                if (day > base) yield day;
            }
        }
    }
    const start = new Date(base * DAY);
    for (let k = 0; ; k += rule.every) {
        const day = monthOccurrence(rule, start.getUTCFullYear(), start.getUTCMonth() + k);
        if (day > base) yield day;
    }
}

/** Occurrence dates of a custom rule after `dueDate`, as Dates with its time of day. */
function* customDates(dueDate, rule) {
    const shifted = new Date(dueDate).getTime() + IST;
    const base = Math.floor(shifted / DAY);
    const timeOfDay = shifted - base * DAY;
    for (const day of customDays(rule, base)) yield new Date(day * DAY + timeOfDay - IST);
}

// One sequence of occurrences after `dueDate`, whatever the kind of repeat.
function* occurrences(dueDate, recurrence, rule) {
    if (recurrence === "custom") {
        if (rule) yield* customDates(dueDate, rule);
        return;
    }
    const step = STEPS[recurrence];
    if (!step) return;
    for (let n = 1; ; n += 1) yield step(dueDate, n);
}

const MAX_STEPS = 50000; // daily from years back still finishes in a few ms

/**
 * Due date for the next copy of a recurring task: the first occurrence after
 * `now`, so completing late never spawns a copy that is already overdue.
 * Returns null when the task does not recur.
 *
 * ponytail: daily/weekly/monthly are anchored to this task's due date only. A series
 * that clamped once (31 Jan -> 28 Feb) continues from the 28th. Custom monthly rules
 * store the day, so they return to the 31st.
 */
const nextDueDate = (dueDate, recurrence, now = new Date(), rule = null) => {
    let steps = 0;
    for (const date of occurrences(dueDate, recurrence, rule)) {
        if (date > now) return date;
        if (++steps > MAX_STEPS) return null;
    }
    return null;
};

/**
 * Every occurrence of the rule that falls in [from, to], after `dueDate` itself.
 * Used to draw future repeats on the calendar before the copies exist.
 * Bounded: at most `cap` results and 800 steps (daily over a 62-day window needs ~62).
 */
const occurrencesBetween = (dueDate, recurrence, from, to, cap = 60, rule = null) => {
    if (!dueDate) return [];
    const out = [];
    let steps = 0;
    for (const date of occurrences(dueDate, recurrence, rule)) {
        if (date > to || ++steps > 800 || out.length >= cap) break;
        if (date >= from) out.push(date);
    }
    return out;
};

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ORDINALS = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th", "-1": "last" };
const every = (n, unit) => (n === 1 ? unit : `${n} ${unit}s`);

/** "Repeats every 2 weeks on Mon, Thu". Empty string when the task does not repeat. */
const describeRecurrence = (recurrence, rule) => {
    if (!recurrence || recurrence === "none") return "";
    if (recurrence !== "custom") return `Repeats ${recurrence}`;
    if (!rule) return "Repeats on a custom schedule";
    if (rule.unit === "day") return `Repeats every ${every(rule.every, "day")}`;
    if (rule.unit === "week") {
        const days = rule.weekdays || [];
        if (rule.every === 1 && days.join() === "1,2,3,4,5") return "Repeats every weekday (Mon to Fri)";
        const names = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAY_NAMES[d].slice(0, 3));
        return `Repeats every ${every(rule.every, "week")} on ${names.join(", ")}`;
    }
    if (rule.monthMode === "day") return `Repeats every ${every(rule.every, "month")} on day ${rule.monthDay}`;
    return `Repeats on the ${ORDINALS[rule.nth]} ${WEEKDAY_NAMES[rule.weekday]} of every ${every(rule.every, "month")}`;
};

module.exports = { RECURRENCES, nextDueDate, occurrencesBetween, normalizeRule, describeRecurrence };
