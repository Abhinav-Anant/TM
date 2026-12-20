/**
 * Smoke checks for the logic that is easy to get wrong and hard to see fail:
 * query filter building, sort whitelisting, progress recalculation and the SSE registry.
 * Run with: npm test   (no DB, no network, no framework)
 */
const assert = require("assert");

const { buildFilters, buildSort, syncProgress, escapeRegex, applyTicks } = require("./controller/task.controller.js");
const { addClient, push, connectionCount } = require("./utils/sse.js");
const { normalizePhone } = require("./utils/phone.js");
const { parseMembersCsv } = require("./utils/csv.js");
const { nextDueDate, RECURRENCES } = require("./utils/recurrence.js");

// --- projected occurrences for the calendar --------------------------------
{
    const { occurrencesBetween } = require("./utils/recurrence.js");
    const iso = (list) => list.map((d) => d.toISOString().slice(0, 10));
    const from = new Date("2026-10-01T00:00:00Z");
    const to = new Date("2026-10-31T00:00:00Z");

    assert.deepStrictEqual(
        iso(occurrencesBetween(new Date("2026-10-01T00:00:00Z"), "weekly", from, to)),
        ["2026-10-08", "2026-10-15", "2026-10-22", "2026-10-29"],
        "weekly repeats after the due date, inside the window");
    assert.deepStrictEqual(
        iso(occurrencesBetween(new Date("2026-01-31T00:00:00Z"), "monthly", new Date("2026-02-01T00:00:00Z"), new Date("2026-04-30T00:00:00Z"))),
        ["2026-02-28", "2026-03-31", "2026-04-30"],
        "monthly clamps to month end but does not drift (28 Feb, then 31 Mar)");
    assert.strictEqual(occurrencesBetween(new Date("2026-10-01T00:00:00Z"), "daily", from, to).length, 30, "daily fills the window");
    assert.strictEqual(occurrencesBetween(new Date("2026-10-01T00:00:00Z"), "daily", from, to, 5).length, 5, "capped");
    assert.deepStrictEqual(occurrencesBetween(new Date("2026-10-01T00:00:00Z"), "none", from, to), [], "no rule, no repeats");
    assert.deepStrictEqual(occurrencesBetween(null, "weekly", from, to), [], "no due date, no repeats");
    assert.deepStrictEqual(occurrencesBetween(new Date("2026-12-01T00:00:00Z"), "weekly", from, to), [], "a series that starts after the window shows nothing");
}

// --- report ranges and CSV export ------------------------------------------------
{
    const { parseRange } = require("./utils/workTime.js");
    const { neutralise, toCsv } = require("./utils/reportFormats.js");
    const now = new Date("2026-10-07T10:00:00Z");

    const def = parseRange({}, 0, now);
    assert.strictEqual(def.to.toISOString(), "2026-10-07T23:59:59.999Z", "defaults to the end of today");
    assert.strictEqual(def.from.toISOString(), "2026-09-08T00:00:00.000Z", "...and the 30 days before it");

    const r = parseRange({ from: "2026-10-01", to: "2026-10-07" }, -330, now);
    assert.strictEqual(r.from.toISOString(), "2026-09-30T18:30:00.000Z", "from is local midnight (IST)");
    assert.strictEqual(r.to.toISOString(), "2026-10-07T18:29:59.999Z", "to is inclusive: the end of that local day");
    assert.strictEqual(parseRange({ from: "2026-10-07", to: "2026-10-07" }, 0, now).error, undefined, "a single day is a valid range");

    assert.ok(parseRange({ from: "nope" }, 0, now).error, "junk from");
    assert.ok(parseRange({ to: "2026-13-40" }, 0, now).error, "impossible date");
    assert.ok(parseRange({ to: "2026-02-31" }, 0, now).error, "a date JS would roll over is refused");
    assert.ok(parseRange({ from: "2026-10-08", to: "2026-10-01" }, 0, now).error, "from after to");
    assert.ok(parseRange({ from: "2024-01-01", to: "2026-10-01" }, 0, now).error, "longer than a year");
    assert.ok(parseRange({ from: "2025-10-01", to: "2026-09-30" }, 0, now).error === undefined, "exactly a year is allowed");

    // spreadsheet formulas typed into names must not run when the CSV is opened
    for (const evil of ["=HYPERLINK(\"http://x\")", "+1+1", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd"]) {
        assert.strictEqual(neutralise(evil), `'${evil}`, `neutralises ${JSON.stringify(evil)}`);
    }
    assert.strictEqual(neutralise("Normal"), "Normal");
    assert.strictEqual(neutralise("5 - 3"), "5 - 3", "only a LEADING operator is dangerous");
    assert.strictEqual(neutralise(42), 42, "numbers pass through");

    const csv = toCsv({
        columns: [{ key: "name", header: "Name" }, { key: "n", header: "Count" }],
        rows: [{ name: "Doe, Jane", n: 2 }, { name: 'Say "hi"', n: 0 }, { name: "=EVIL()", n: null }],
        totals: { name: "Total", n: 2 },
    });
    assert.ok(csv.startsWith("\uFEFF"), "BOM so Excel reads UTF-8");
    assert.deepStrictEqual(csv.slice(1).trim().split("\r\n"), ["Name,Count", '"Doe, Jane",2', '"Say ""hi""",0', "'=EVIL(),", "Total,2"], "quotes, commas, formulas, null and totals");
}

// --- notification preferences ---------------------------------------------------
{
    const { EVENTS, eventFor, wants, describe, mergePrefs } = require("./utils/notificationPrefs.js");
    const { dueEvent } = require("./utils/reminders.js");

    assert.strictEqual(Object.values(EVENTS).filter((e) => e.group === "main").length, 10, "the ten events the spec names");
    assert.strictEqual(eventFor("deadline"), "due_tomorrow");
    assert.strictEqual(eventFor("deadline", "due_today"), "due_today", "an explicit event wins");
    assert.strictEqual(eventFor("deadline", "made_up"), "due_tomorrow", "an unknown event falls back to the type");
    assert.strictEqual(eventFor("nonsense"), null);

    // defaults: the spec's examples
    const fresh = {};
    assert.deepStrictEqual([wants(fresh, "assigned", "inApp"), wants(fresh, "assigned", "whatsapp"), wants(fresh, "assigned", "email")], [true, true, false], "Task Assigned: in-app + WhatsApp, no email");
    assert.deepStrictEqual([wants(fresh, "overdue", "inApp"), wants(fresh, "overdue", "whatsapp"), wants(fresh, "overdue", "email")], [true, true, true], "Task Overdue: all three");
    assert.deepStrictEqual([wants(fresh, "mention", "inApp"), wants(fresh, "mention", "whatsapp")], [true, false], "Mention: in-app only");
    assert.strictEqual(wants(fresh, "never_heard_of_it", "email"), true, "an unknown event is on rather than silently dropped");
    assert.strictEqual(wants(undefined, "assigned", "inApp"), true, "a missing user gets defaults");

    // overrides and master switches
    const picky = { notificationPrefs: { events: { assigned: { email: true, whatsapp: false } } } };
    assert.deepStrictEqual([wants(picky, "assigned", "email"), wants(picky, "assigned", "whatsapp"), wants(picky, "assigned", "inApp")], [true, false, true]);
    const mute = { notificationPrefs: { channels: { email: false }, events: { assigned: { email: true } } } };
    assert.strictEqual(wants(mute, "assigned", "email"), false, "the email master switch beats a per-event yes");
    assert.strictEqual(wants({ notificationPrefs: { channels: { whatsapp: false } } }, "overdue", "whatsapp"), false);
    assert.strictEqual(wants({ notificationPrefs: { channels: { whatsapp: false } } }, "overdue", "inApp"), true, "in-app has no master switch");

    // the settings table reports raw choices, separate from the master switches
    const table = describe(mute);
    assert.strictEqual(table.channels.email, false);
    assert.strictEqual(table.events.find((e) => e.key === "assigned").email, true, "the per-event choice survives the master switch");
    assert.strictEqual(table.events.length, Object.keys(EVENTS).length - 1, "a member's table leaves out the managers' morning briefing");
    assert.ok(describe({ role: "head" }).events.some((e) => e.key === "briefing"), "a head can switch the morning briefing's channels");

    // validation
    assert.ok(mergePrefs({}, { events: { bogus: { email: true } } }).error, "unknown event");
    assert.ok(mergePrefs({}, { events: { assigned: { sms: true } } }).error, "unknown channel");
    assert.ok(mergePrefs({}, { events: { assigned: { email: "yes" } } }).error, "non-boolean");
    assert.ok(mergePrefs({}, { channels: { inApp: false } }).error, "in-app is not switchable");
    assert.ok(mergePrefs({}, { channels: "off" }).error);
    const merged = mergePrefs({ events: { assigned: { email: true } } }, { events: { assigned: { push: false } }, channels: { push: false } }).prefs;
    assert.deepStrictEqual(merged.events.assigned, { email: true, push: false }, "updates merge, they do not replace");
    assert.strictEqual(merged.channels.push, false);

    // due today vs tomorrow, by calendar day in IST (12:00Z is 17:30 IST on the 7th)
    const noon = new Date("2026-10-07T12:00:00Z");
    assert.strictEqual(dueEvent(new Date("2026-10-07T18:00:00Z"), noon), "due_today", "23:30 IST is still today");
    assert.strictEqual(dueEvent(new Date("2026-10-07T01:00:00Z"), noon), "due_today", "earlier today but not overdue-flagged here still reads as today");
    assert.strictEqual(dueEvent(new Date("2026-10-07T19:00:00Z"), noon), "due_tomorrow", "00:30 IST on the 8th is tomorrow, though still the 7th in UTC");

    // Dates in messages are DD/MM/YYYY, in IST
    const { formatDate } = require("./utils/workTime.js");
    assert.strictEqual(formatDate(new Date("2026-10-07T19:00:00Z")), "08/10/2026", "day first, and the IST day");
    assert.strictEqual(formatDate("2026-12-04T05:00:00Z"), "04/12/2026");
}

// --- "today" in the caller's timezone, and reminders ----------------------
{
    const { dayBounds, computeRemindAt, reminderError } = require("./utils/workTime.js");
    const wed = new Date("2026-10-07T10:00:00Z"); // a Wednesday

    const utc = dayBounds(0, wed);
    assert.strictEqual(utc.start.toISOString(), "2026-10-07T00:00:00.000Z");
    assert.strictEqual(utc.end.toISOString(), "2026-10-08T00:00:00.000Z");
    assert.strictEqual(utc.weekStart.toISOString(), "2026-10-05T00:00:00.000Z", "weeks start on Monday");

    // India is UTC+5:30, so getTimezoneOffset() is -330: 20:00Z is already the 8th there.
    const ist = dayBounds(-330, new Date("2026-10-07T20:00:00Z"));
    assert.strictEqual(ist.start.toISOString(), "2026-10-07T18:30:00.000Z", "midnight in IST");
    assert.strictEqual(dayBounds(0, new Date("2026-10-11T23:59:00Z")).weekStart.toISOString(), "2026-10-05T00:00:00.000Z", "Sunday belongs to the week that began Monday");
    assert.strictEqual(dayBounds(0, new Date("2026-10-12T00:00:00Z")).weekStart.toISOString(), "2026-10-12T00:00:00.000Z", "Monday starts a new week");
    assert.strictEqual(dayBounds(NaN, wed).start.toISOString(), utc.start.toISOString(), "a junk offset falls back to UTC");

    const due = "2026-10-10T09:00:00Z";
    assert.strictEqual(computeRemindAt(due, { type: "none" }), null);
    assert.strictEqual(computeRemindAt(null, { type: "1h" }), null, "no due date, no reminder");
    assert.strictEqual(computeRemindAt(due, { type: "at_due" }).toISOString(), "2026-10-10T09:00:00.000Z");
    assert.strictEqual(computeRemindAt(due, { type: "1h" }).toISOString(), "2026-10-10T08:00:00.000Z");
    assert.strictEqual(computeRemindAt(due, { type: "1d" }).toISOString(), "2026-10-09T09:00:00.000Z");
    assert.strictEqual(computeRemindAt(due, { type: "custom", customMinutes: 90 }).toISOString(), "2026-10-10T07:30:00.000Z");
    assert.ok(reminderError({ type: "weekly" }), "unknown type");
    assert.ok(reminderError({ type: "custom", customMinutes: 0 }), "custom needs minutes");
    assert.ok(reminderError({ type: "custom", customMinutes: 1.5 }), "whole minutes only");
    assert.strictEqual(reminderError({ type: "custom", customMinutes: 15 }), null);
    assert.strictEqual(reminderError({ type: "none" }), null);
}


// buildFilters now takes an already-resolved scope (see server/utils/scope.js)
// rather than a user, which keeps it pure and synchronous.
const admin = {};
const member = { assignedTo: "member1" };
const head = { assignedTo: { $in: ["member1", "member2"] } };

// --- scoping -------------------------------------------------------------
assert.deepStrictEqual(buildFilters(admin, {}).filter, {}, "admin sees everything");
assert.deepStrictEqual(buildFilters(member, {}).filter, { assignedTo: "member1" }, "member is scoped to own tasks");
assert.deepStrictEqual(
    buildFilters(head, {}).filter,
    { assignedTo: { $in: ["member1", "member2"] } },
    "head is scoped to their department"
);

// --- status is excluded from the count base so tab counts stay meaningful --
{
    const { base, filter } = buildFilters(member, { status: "To Do", priority: "High" });
    assert.strictEqual(filter.status, "To Do");
    assert.strictEqual(base.status, undefined, "base must not carry status");
    assert.strictEqual(base.priority, "High", "base keeps the other filters");
}

// "All" is the UI's no-filter sentinel, not a real status value.
assert.strictEqual(buildFilters(member, { status: "All" }).filter.status, undefined);
assert.strictEqual(buildFilters(member, { status: "  " }).filter.status, undefined);

// --- search ---------------------------------------------------------------
{
    const { filter } = buildFilters(admin, { search: "report" });
    assert.ok(filter.$or[0].title instanceof RegExp);
    assert.ok(filter.$or[0].title.test("Quarterly REPORT"), "search is case-insensitive");
    assert.ok(filter.$or[1].description instanceof RegExp);
}

// A user typing regex metacharacters must not build a wildcard (or a ReDoS bomb).
assert.strictEqual(escapeRegex("a+b(c)"), "a\\+b\\(c\\)");
{
    const { filter } = buildFilters(admin, { search: "a.b" });
    assert.ok(!filter.$or[0].title.test("axb"), "'.' must be literal");
    assert.ok(filter.$or[0].title.test("a.b"));
}

// --- drill-down windows, department rule, General category ----------------
{
    const { filter } = buildFilters(admin, { createdAfter: "2026-01-01T00:00:00Z", completedBefore: "2026-02-01T00:00:00Z", createdBefore: "junk" });
    assert.strictEqual(filter.createdAt.$gte.toISOString(), "2026-01-01T00:00:00.000Z");
    assert.strictEqual(filter.createdAt.$lte, undefined, "an unparseable bound is ignored, not an Invalid Date");
    assert.strictEqual(filter.completedAt.$lte.toISOString(), "2026-02-01T00:00:00.000Z");
    const dept = "64b000000000000000000001";
    const withMembers = buildFilters(admin, { department: dept }, ["u1"]).filter;
    assert.deepStrictEqual(withMembers.$and, [{ $or: [{ department: dept }, { department: null, assignedTo: { $in: ["u1"] } }] }],
        "a task without a department counts toward its assignees' departments");
    assert.deepStrictEqual(buildFilters(admin, { category: "General" }).filter.category, { $in: ["General", null, ""] });
}

// --- date range + overdue -------------------------------------------------
{
    const { filter } = buildFilters(admin, { dueAfter: "2026-01-01", dueBefore: "2026-02-01" });
    assert.strictEqual(filter.dueDate.$gte.toISOString().slice(0, 10), "2026-01-01");
    assert.strictEqual(filter.dueDate.$lte.toISOString().slice(0, 10), "2026-02-01");
}
{
    const { filter } = buildFilters(admin, { overdue: "true" });
    assert.ok(filter.dueDate.$lt instanceof Date);
    assert.deepStrictEqual(filter.status, { $nin: ["Completed", "Cancelled"] });
}
{
    // "Overdue" means not-yet-done. Clicking the Completed tab must not silently
    // drop that exclusion - it has to return nothing instead.
    const { filter } = buildFilters(admin, { overdue: "true", status: "Completed" });
    assert.deepStrictEqual(filter.status, { $in: [] }, "contradictory status must match nothing");

    const stillWorks = buildFilters(admin, { overdue: "true", status: "To Do" });
    assert.strictEqual(stillWorks.filter.status, "To Do", "a compatible status still filters normally");
}

// --- sorting: only whitelisted fields reach Mongo -------------------------
assert.deepStrictEqual(buildSort({ sortBy: "dueDate", sortOrder: "asc" }), { dueDate: 1 });
assert.deepStrictEqual(buildSort({ sortBy: "$where" }), { createdAt: -1 }, "unknown sort falls back");
assert.deepStrictEqual(buildSort({}), { createdAt: -1 });

// --- checklist ticks: assignees flip `completed`, never rewrite the list ---
{
    const list = [{ _id: "a", text: "Draft", completed: false }, { _id: "b", text: "Send", completed: true }];
    applyTicks(list, [
        { _id: "a", text: "RENAMED", completed: true },
        { _id: "b", completed: "yes" },          // anything but true is unticked
        { _id: "zzz", text: "injected", completed: true },
        { text: "no id", completed: true },
        null,
    ]);
    assert.deepStrictEqual(list, [
        { _id: "a", text: "Draft", completed: true },
        { _id: "b", text: "Send", completed: false },
    ], "only completed changes; text, extra and id-less items are ignored");

    // Id-less items (older clients, e2e) apply by position - still only `completed`.
    const positional = [{ _id: "a", text: "One", completed: false }, { _id: "b", text: "Two", completed: true }];
    applyTicks(positional, [{ text: "x", completed: true }, { text: "y", completed: false }, { text: "extra", completed: true }]);
    assert.deepStrictEqual(positional, [
        { _id: "a", text: "One", completed: true },
        { _id: "b", text: "Two", completed: false },
    ], "positional ticks, no renames, no additions");

    const untouched = [{ _id: "a", text: "Keep", completed: true }];
    applyTicks(untouched, []);
    assert.deepStrictEqual(untouched, [{ _id: "a", text: "Keep", completed: true }], "omitted items keep their state");
}

// --- progress -------------------------------------------------------------
{
    const task = { todoChecklist: [{ completed: true }, { completed: false }, { completed: false }] };
    syncProgress(task);
    assert.strictEqual(task.progress, 33);
    assert.strictEqual(task.status, "In Progress");
    assert.strictEqual(task.completedAt, null);
}
{
    const task = { todoChecklist: [{ completed: true }, { completed: true }] };
    syncProgress(task);
    assert.strictEqual(task.progress, 100);
    assert.strictEqual(task.status, "Completed");
    assert.ok(task.completedAt instanceof Date, "completedAt drives the analytics trend");
}
{
    // Re-completing must not move the original completion date.
    const first = new Date("2026-01-01");
    const task = { todoChecklist: [{ completed: true }], completedAt: first };
    syncProgress(task);
    assert.strictEqual(task.completedAt, first);
}
{
    // Un-ticking a completed task clears completedAt again.
    const task = { todoChecklist: [{ completed: false }], completedAt: new Date() };
    syncProgress(task);
    assert.strictEqual(task.status, "To Do");
    assert.strictEqual(task.completedAt, null);
}
{
    // An empty checklist is 0%, never NaN, and never auto-completes.
    const task = { todoChecklist: [] };
    syncProgress(task);
    assert.strictEqual(task.progress, 0);
    assert.strictEqual(task.status, "To Do");
}
{
    // A task that needs sign-off stops at In Review, and is not stamped completed.
    const task = { todoChecklist: [{ completed: true }] };
    syncProgress(task, { needsReview: true });
    assert.strictEqual(task.status, "In Review");
    assert.strictEqual(task.progress, 100);
    assert.strictEqual(task.completedAt, null);
}

// --- custom recurrence ----------------------------------------------------
{
    const { normalizeRule, describeRecurrence, occurrencesBetween: between } = require("./utils/recurrence.js");
    const at = (s) => new Date(s);
    const iso = (d) => d.toISOString().slice(0, 10);
    const early = at("2025-12-01T00:00:00Z");
    const next = (due, rule, now = early) => nextDueDate(at(due), "custom", now, rule);
    const MON = 1, THU = 4, FRI = 5;

    // every N days
    assert.strictEqual(iso(next("2026-01-10T00:00:00Z", { every: 3, unit: "day" })), "2026-01-13");

    // weekly on several weekdays: from Wed 7 Jan, Mon+Thu -> Thu 8, then Mon 12
    const monThu = { every: 1, unit: "week", weekdays: [MON, THU] };
    assert.strictEqual(iso(next("2026-01-07T00:00:00Z", monThu)), "2026-01-08", "due date off-rule -> first match after it");
    assert.strictEqual(iso(next("2026-01-08T00:00:00Z", monThu)), "2026-01-12");
    // every 2 weeks on Monday counts week blocks from the due date's week
    assert.strictEqual(iso(next("2026-01-05T00:00:00Z", { every: 2, unit: "week", weekdays: [MON] })), "2026-01-19");
    // every 2 weeks Mon+Thu: Thu in the same block, then Mon two weeks on
    const fortnight = { every: 2, unit: "week", weekdays: [MON, THU] };
    assert.strictEqual(iso(next("2026-01-05T00:00:00Z", fortnight)), "2026-01-08");
    assert.strictEqual(iso(next("2026-01-08T00:00:00Z", fortnight)), "2026-01-19");

    // An IST-midnight due date (18:30Z the day before) is reasoned about as its IST day
    // and keeps its time of day: Wed 7 Jan IST -> Thu 8 Jan IST.
    assert.strictEqual(nextDueDate(at("2026-01-06T18:30:00Z"), "custom", early, monThu).toISOString(), "2026-01-07T18:30:00.000Z");

    // monthly on a day: clamps in short months, then returns to the 31st
    const on31 = { every: 1, unit: "month", monthMode: "day", monthDay: 31 };
    assert.strictEqual(iso(next("2026-01-31T00:00:00Z", on31)), "2026-02-28");
    assert.strictEqual(iso(next("2026-02-28T00:00:00Z", on31)), "2026-03-31");
    assert.strictEqual(iso(next("2026-01-15T00:00:00Z", { every: 3, unit: "month", monthMode: "day", monthDay: 15 })), "2026-04-15");
    // day later in the same month than the due date -> this month
    assert.strictEqual(iso(next("2026-01-05T00:00:00Z", { every: 1, unit: "month", monthMode: "day", monthDay: 20 })), "2026-01-20");

    // nth weekday
    const secondMon = { every: 1, unit: "month", monthMode: "weekday", nth: 2, weekday: MON };
    assert.strictEqual(iso(next("2026-01-01T00:00:00Z", secondMon)), "2026-01-12");
    assert.strictEqual(iso(next("2026-01-12T00:00:00Z", secondMon)), "2026-02-09");
    assert.strictEqual(iso(next("2026-01-01T00:00:00Z", { every: 1, unit: "month", monthMode: "weekday", nth: -1, weekday: FRI })), "2026-01-30", "last Friday");

    // completed very late: skips ahead to the first match after now, and terminates
    assert.strictEqual(iso(next("2026-01-12T00:00:00Z", secondMon, at("2026-06-20T00:00:00Z"))), "2026-07-13");
    assert.strictEqual(iso(next("2020-01-01T00:00:00Z", { every: 1, unit: "day" }, at("2026-06-20T10:00:00Z"))), "2026-06-21");

    // calendar projection
    assert.deepStrictEqual(
        between(at("2026-01-07T00:00:00Z"), "custom", at("2026-01-01T00:00:00Z"), at("2026-01-20T00:00:00Z"), 60, monThu).map(iso),
        ["2026-01-08", "2026-01-12", "2026-01-15", "2026-01-19"]);
    assert.deepStrictEqual(between(at("2026-01-07T00:00:00Z"), "custom", early, at("2026-03-01T00:00:00Z"), 60, null), [], "custom without a rule projects nothing");
    assert.strictEqual(nextDueDate(at("2026-01-07T00:00:00Z"), "custom", early, null), null);

    // validation / normalisation
    assert.deepStrictEqual(normalizeRule({ every: "3", unit: "day", weekdays: [1] }).rule, { every: 3, unit: "day" });
    assert.deepStrictEqual(normalizeRule({ every: 1, unit: "week", weekdays: [4, 1, 1] }).rule, { every: 1, unit: "week", weekdays: [1, 4] });
    assert.deepStrictEqual(normalizeRule({ every: 1, unit: "month", monthMode: "weekday", nth: -1, weekday: 5 }).rule,
        { every: 1, unit: "month", monthMode: "weekday", nth: -1, weekday: 5 });
    for (const bad of [null, {}, { every: 0, unit: "day" }, { every: 100, unit: "day" }, { every: 1.5, unit: "day" },
        { every: 1, unit: "year" }, { every: 1, unit: "week", weekdays: [] }, { every: 1, unit: "week", weekdays: [7] },
        { every: 1, unit: "month", monthMode: "day", monthDay: 32 }, { every: 1, unit: "month", monthMode: "weekday", nth: 5, weekday: 1 },
        { every: 1, unit: "month", monthMode: "weekday", nth: 1, weekday: 9 }, { every: 1, unit: "month" }]) {
        assert.ok(normalizeRule(bad).error, `rejects ${JSON.stringify(bad)}`);
    }

    // wording
    assert.strictEqual(describeRecurrence("weekly"), "Repeats weekly");
    assert.strictEqual(describeRecurrence("none"), "");
    assert.strictEqual(describeRecurrence("custom", { every: 1, unit: "day" }), "Repeats every day");
    assert.strictEqual(describeRecurrence("custom", { every: 3, unit: "day" }), "Repeats every 3 days");
    assert.strictEqual(describeRecurrence("custom", monThu), "Repeats every week on Mon, Thu");
    assert.strictEqual(describeRecurrence("custom", { every: 1, unit: "week", weekdays: [1, 2, 3, 4, 5] }), "Repeats every weekday (Mon to Fri)");
    assert.strictEqual(describeRecurrence("custom", fortnight), "Repeats every 2 weeks on Mon, Thu");
    assert.strictEqual(describeRecurrence("custom", on31), "Repeats every month on day 31");
    assert.strictEqual(describeRecurrence("custom", secondMon), "Repeats on the 2nd Monday of every month");
    assert.strictEqual(describeRecurrence("custom", { every: 3, unit: "month", monthMode: "weekday", nth: -1, weekday: FRI }), "Repeats on the last Friday of every 3 months");
}

// --- recurrence -----------------------------------------------------------
{
    const at = (s) => new Date(s);
    const before = at("2026-01-05T00:00:00Z");
    const iso = (d) => d.toISOString().slice(0, 10);

    assert.deepStrictEqual(RECURRENCES, ["none", "daily", "weekly", "monthly", "custom"]);
    assert.strictEqual(nextDueDate(at("2026-01-10T00:00:00Z"), "none", before), null);
    assert.strictEqual(nextDueDate(at("2026-01-10T00:00:00Z"), "bogus", before), null);

    assert.strictEqual(iso(nextDueDate(at("2026-01-10T00:00:00Z"), "daily", before)), "2026-01-11");
    assert.strictEqual(iso(nextDueDate(at("2026-01-10T00:00:00Z"), "weekly", before)), "2026-01-17");
    assert.strictEqual(iso(nextDueDate(at("2026-01-10T00:00:00Z"), "monthly", before)), "2026-02-10");

    // Month end clamps instead of spilling into the next month.
    assert.strictEqual(iso(nextDueDate(at("2026-01-31T00:00:00Z"), "monthly", before)), "2026-02-28");
    assert.strictEqual(iso(nextDueDate(at("2028-01-31T00:00:00Z"), "monthly", at("2028-01-01"))), "2028-02-29", "leap year");

    // Completed late: skip ahead until the date is in the future, never spawn an overdue copy.
    assert.strictEqual(
        iso(nextDueDate(at("2026-01-10T00:00:00Z"), "daily", at("2026-01-15T10:00:00Z"))), "2026-01-16");
    // Skipping stays anchored to the original day: 31 Jan -> 31 Mar, not 28 Mar.
    assert.strictEqual(
        iso(nextDueDate(at("2026-01-31T00:00:00Z"), "monthly", at("2026-03-05T00:00:00Z"))), "2026-03-31");
    // String input (as stored JSON) works too.
    assert.strictEqual(iso(nextDueDate("2026-01-10T00:00:00.000Z", "weekly", before)), "2026-01-17");
}

// --- SSE registry ---------------------------------------------------------
{
    const frames = [];
    const fakeRes = { write: (f) => frames.push(f) };
    const remove = addClient("u1", fakeRes);

    push("u1", { type: "assigned", title: "hi" });
    push("u2", { type: "assigned", title: "not for u1" });

    assert.strictEqual(frames.length, 1, "only the addressed user receives the frame");
    assert.ok(frames[0].startsWith("data: ") && frames[0].endsWith("\n\n"), "valid SSE framing");
    assert.strictEqual(JSON.parse(frames[0].slice(6)).title, "hi");

    remove();
    push("u1", { type: "assigned" });
    assert.strictEqual(frames.length, 1, "disconnected client stops receiving");
    assert.strictEqual(connectionCount(), 0, "registry does not leak entries");
}

// --- phone normalisation --------------------------------------------------
// A number that survives this is what gets stored, so a mistake here is a
// member who silently never receives a WhatsApp alert.
{
    const valid = {
        "9876543210": "919876543210",        // bare local, gets the default code
        "98765 43210": "919876543210",       // separators are noise
        "+91 98765 43210": "919876543210",   // explicit code, "+" dropped
        "0091-9876543210": "919876543210",   // 00 is the same as "+"
        "09876543210": "919876543210",       // leading 0 is a trunk prefix
        "919876543210": "919876543210",      // already normalised, unchanged
        "+1 415 555 0123": "14155550123",    // not everyone is in India
    };
    for (const [input, expected] of Object.entries(valid)) {
        assert.strictEqual(normalizePhone(input), expected, `${input} should normalise to ${expected}`);
    }

    // Anything we cannot turn into a real number must be refused, never guessed at.
    for (const bad of ["", "   ", "12345", "abc", "+", "0", null, undefined, "12345678901234567"]) {
        assert.strictEqual(normalizePhone(bad), null, `${JSON.stringify(bad)} is not a usable number`);
    }
}
// --- member CSV import ----------------------------------------------------
{
    const BOM = String.fromCharCode(0xFEFF);
    // Template literal so the fixture reads like a real file: BOM, reordered and
    // capitalised header, a quoted comma, an escaped quote, then one of each bad row.
    const { rows, errors } = parseMembersCsv(BOM + `Email,Name,Password
a@x.com,"Doe, Jane",secret1

b@x.com,Bob,"pa""ss1"
A@X.com,Dup,secret1
not-an-email,Carl,secret1
d@x.com,,secret1
e@x.com,Eve,short
`);

    assert.deepStrictEqual(rows, [
        { name: "Doe, Jane", email: "a@x.com", password: "secret1", department: "", line: 2 },
        { name: "Bob", email: "b@x.com", password: 'pa"ss1', department: "", line: 4 },
    ], "valid rows survive quoting, BOM and column order; emails are lowercased");

    assert.deepStrictEqual(errors.map((e) => e.line), [5, 6, 7, 8], "every bad row is reported by file line");
    assert.ok(/Duplicate/.test(errors[0].message), "same email twice in one file");
    assert.ok(/Invalid email/.test(errors[1].message));
    assert.ok(/Name is required/.test(errors[2].message));
    assert.ok(/at least 6/.test(errors[3].message));
}
{
    // A file missing a column must fail loudly instead of importing blank passwords.
    const { rows, errors } = parseMembersCsv("name,email\nBob,b@x.com\n");
    assert.strictEqual(rows.length, 0);
    assert.ok(/Missing required column/.test(errors[0].message));
}
{
    // department is optional: absent column and blank cell both mean "no department",
    // and the name is passed through untouched for the controller to resolve to an id.
    const withDept = parseMembersCsv("name,email,password,department\nA,a@x.com,secret1,Sales\nB,b@x.com,secret1,\n");
    assert.deepStrictEqual(withDept.errors, []);
    assert.strictEqual(withDept.rows[0].department, "Sales");
    assert.strictEqual(withDept.rows[1].department, "", "blank cell is no department, not an error");

    const without = parseMembersCsv("name,email,password\nA,a@x.com,secret1\n");
    assert.strictEqual(without.rows[0].department, "", "missing column is no department, not an error");
}

// --- lead filters ------------------------------------------------------------
{
    const { buildLeadFilters } = require("./controller/lead.controller.js");

    assert.deepStrictEqual(buildLeadFilters({}, {}), {}, "admin, no filters, matches everything");
    assert.deepStrictEqual(
        buildLeadFilters({}, { stage: "Proposal", product: "Firewall" }),
        { stage: "Proposal", product: "Firewall" },
        "filters pass straight through for an admin"
    );
    assert.strictEqual(buildLeadFilters({}, { stage: "All" }).stage, undefined, "'All' is the UI's no-filter sentinel");
    assert.deepStrictEqual(buildLeadFilters({}, { productId: "64b7f0c2a1b2c3d4e5f60718" }), { productIds: "64b7f0c2a1b2c3d4e5f60718" }, "a product matches at any level of the tree");
    assert.deepStrictEqual(buildLeadFilters({}, { productId: "{$ne:1}" }), {}, "a junk product id is ignored, never passed to Mongo");

    // The security property: a query parameter must never widen the scope. A
    // member passing ?owner=<someone else> still only matches their own leads.
    assert.deepStrictEqual(
        buildLeadFilters({ owner: "me" }, { owner: "someone-else" }),
        { $and: [{ owner: "someone-else" }, { owner: "me" }] },
        "scope is ANDed with the query, never overwritten by it"
    );

    // A head filtering by one rep still narrows rather than replacing their scope.
    assert.deepStrictEqual(
        buildLeadFilters({ owner: { $in: ["r1", "r2"] } }, { owner: "r1" }),
        { $and: [{ owner: "r1" }, { owner: { $in: ["r1", "r2"] } }] }
    );

    // Regex metacharacters in the search box stay literal.
    const search = buildLeadFilters({}, { q: "a.b" });
    assert.ok(search.$or[0].company instanceof RegExp);
    assert.strictEqual(search.$or[0].company.source, "a\\.b", "metacharacters are escaped");
    assert.strictEqual(search.$or.length, 2, "search covers company and contactName");
}

// --- outcome to stage --------------------------------------------------------
{
    const { stageForOutcome, OUTCOMES } = require("./controller/lead.controller.js");

    // Logging any touch means contact happened, so New always advances first.
    assert.strictEqual(stageForOutcome("New", "Interested"), "Contacted");
    assert.strictEqual(stageForOutcome("New", "Follow-up required"), "Contacted");

    // The unambiguous outcomes drive the stage; the vague ones leave it alone.
    assert.strictEqual(stageForOutcome("New", "Not interested"), "Lost");
    assert.strictEqual(stageForOutcome("Qualified", "Wrong number"), "Lost");
    assert.strictEqual(stageForOutcome("Qualified", "Proposal requested"), "Proposal");
    assert.strictEqual(stageForOutcome("Negotiation", "Follow-up required"), "Negotiation",
        "a vague outcome never drags a late-stage deal backwards");

    assert.strictEqual(OUTCOMES.length, 5);
}

// --- scope and module access ------------------------------------------------
// Async, so it runs last and owns the success line: printing "passed" before
// awaiting these would report a green run for a failing assertion.
(async () => {
    const { scopeFor, headedDepartmentIds, modulesFor, MODULES, HIDEABLE } = require("./utils/scope.js");

    // Only the branches that never touch the database belong here; anything
    // needing a User lookup is covered by the e2e suite.
    assert.deepStrictEqual(await scopeFor({ role: "admin" }, "owner"), {}, "admin sees every lead");

    // A member heads nothing, so the union collapses to just themselves.
    assert.deepStrictEqual(
        await scopeFor({ role: "member", _id: "u1", memberships: [{ department: "d1", head: false }] }, "owner"),
        { owner: { $in: ["u1"] } },
        "a member is scoped to records they own"
    );
    assert.deepStrictEqual(
        await scopeFor({ role: "member", _id: "u1", memberships: [] }),
        { assignedTo: { $in: ["u1"] } },
        "the default field is still assignedTo"
    );

    // Headship comes from the membership, never from the role. This is the
    // guard that stops a head who is merely a REP in another department from
    // gaining that department's records.
    assert.deepStrictEqual(
        headedDepartmentIds({ memberships: [{ department: "d1", head: true }, { department: "d2", head: false }] }),
        ["d1"],
        "only memberships flagged head count as headships"
    );
    assert.deepStrictEqual(
        headedDepartmentIds({ role: "head", memberships: [{ department: "d1", head: false }] }),
        [],
        "role alone never confers headship"
    );
    assert.deepStrictEqual(headedDepartmentIds({}), [], "a user with no memberships heads nothing");

    // Modules: admin is special-cased because admins hold no memberships.
    assert.deepStrictEqual(await modulesFor({ role: "admin" }), [...MODULES, ...HIDEABLE], "an admin gets every module");
    assert.deepStrictEqual(await modulesFor({ role: "member", memberships: [] }), HIDEABLE,
        "no department means no granted modules, and nothing hidden");

    assert.deepStrictEqual(MODULES, ["sales", "leads"]);

    // --- personal mailbox transports: TLS, login and timeouts are not optional ---
    {
        const { personalTransport } = require("./utils/email.js");
        const t = await personalTransport({ host: "93.184.216.34", port: 587, secure: false }, "pw");
        assert.strictEqual(t.options.requireTLS, true, "587 never sends the password without STARTTLS");
        assert.strictEqual(t.options.forceAuth, true, "a server that asks for no login cannot pass the test");
        assert.ok(t.options.greetingTimeout <= 10000 && t.options.connectionTimeout <= 10000, "a dead mailbox cannot hold the queue long");
        for (const host of ["127.0.0.1", "10.1.2.3", "172.16.0.9", "192.168.1.5", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "::ffff:10.0.0.1", "localhost"]) {
            await assert.rejects(personalTransport({ host, port: 587, secure: false }, "pw"), (e) => e.code === "EPRIVATE", `${host} is refused`);
        }
    }

    console.log("All smoke checks passed.");
})();

// --- security log descriptions ---------------------------------------------------
{
    const { describe } = require("./utils/audit.js");
    const id = "64b7f0c2a1b2c3d4e5f60718";
    assert.deepStrictEqual(describe("PUT", `tasks/${id}/status`), { action: "changed a task's status", target: { kind: "tasks", id } });
    assert.deepStrictEqual(describe("DELETE", `tasks/${id}/comments/${id}`).action, "deleted a comment", "every id segment is generalised");
    assert.deepStrictEqual(describe("POST", "auth/login?x=1"), { action: "signed in", target: undefined }, "query strings are ignored");
    assert.strictEqual(describe("POST", `widgets/${id}/spin`).action, "created widgets spin", "unknown routes still get a readable line");
}

// --- resource booking: clashes, span rules, utilisation maths ------------------------
{
    const { overlaps, parseSpan, clippedMs, officeHours, MAX_BOOKING_DAYS } = require("./utils/booking.js");
    const t = (hhmm, d = "2026-12-17") => new Date(`${d}T${hhmm}:00+05:30`);
    const span = (a, b) => ({ start: t(a), end: t(b) });
    assert.ok(overlaps(span("10:00", "11:00"), span("10:30", "11:30")), "partial overlap clashes");
    assert.ok(overlaps(span("10:00", "12:00"), span("10:30", "11:00")), "inside clashes");
    assert.ok(overlaps(span("10:30", "11:00"), span("10:00", "12:00")), "around clashes");
    assert.ok(!overlaps(span("10:00", "11:00"), span("11:00", "12:00")), "back to back is fine");
    assert.ok(!overlaps(span("11:00", "12:00"), span("10:00", "11:00")), "back to back the other way is fine");

    const now = t("09:00");
    assert.ok(parseSpan({ start: t("10:00"), end: t("11:00") }, now).start, "a normal booking passes");
    assert.ok(parseSpan({ start: t("08:57"), end: t("10:00") }, now).start, "a few minutes late is fine");
    assert.match(parseSpan({ start: t("08:00"), end: t("10:00") }, now).error, /passed/);
    assert.match(parseSpan({ start: t("11:00"), end: t("10:00") }, now).error, /after/);
    assert.match(parseSpan({ start: t("11:00"), end: t("11:00") }, now).error, /after/);
    assert.match(parseSpan({ start: "nope", end: t("11:00") }, now).error, /start/);
    assert.match(parseSpan({}, now).error, /start/);
    assert.match(parseSpan({ start: t("10:00"), end: new Date(t("10:00").getTime() + (MAX_BOOKING_DAYS + 1) * 864e5) }, now).error, /at most/);

    const from = t("00:00", "2026-12-14"), to = new Date(t("00:00", "2026-12-21").getTime() - 1); // Mon 14 .. Sun 20 Dec
    assert.strictEqual(clippedMs(t("10:00"), t("12:00"), from, to), 2 * 3600e3, "inside the range counts whole");
    assert.strictEqual(clippedMs(t("22:00", "2026-12-13"), t("02:00", "2026-12-14"), from, to), 2 * 3600e3, "clipped at the start");
    assert.strictEqual(clippedMs(t("10:00", "2026-12-22"), t("11:00", "2026-12-22"), from, to), 0, "outside counts nothing");
    assert.strictEqual(officeHours(from, to, { hoursPerDay: 9, workDays: [1, 2, 3, 4, 5, 6] }), 54, "Mon-Sat x 9h");
    assert.strictEqual(officeHours(from, to, { hoursPerDay: 8, workDays: [1, 2, 3, 4, 5] }), 40, "Mon-Fri x 8h");
    delete process.env.BOOKING_WORK_DAYS;
    delete process.env.BOOKING_OFFICE_HOURS;
    assert.strictEqual(officeHours(from, to), 54, "unset env: Mon-Sat x 9h (not Sundays only)");
    process.env.BOOKING_WORK_DAYS = "1, 2,3,4,5";
    assert.strictEqual(officeHours(from, to), 45, "env work days are read, spaces allowed");
    delete process.env.BOOKING_WORK_DAYS;
}

// --- AI for managers: slipping reasons are counted by the app, not guessed ----------------------------
{
    const { reasonsFor } = require("./utils/slipping.js");
    const DAY = 864e5;
    const now = new Date("2026-12-17T06:00:00Z");           // Thu 17 Dec, 11:30 IST
    const today = new Date("2026-12-16T18:30:00Z");         // IST midnight
    const ago = (d) => new Date(now.getTime() - d * DAY);
    const ctx = (extra = {}) => ({ now, today, load: new Map(), openBlockers: new Map(), ...extra });
    const base = { title: "T", status: "In Progress", priority: "Medium", assignedTo: ["u1"], progress: 0, createdAt: ago(1), activity: [{ type: "created", text: "x", at: ago(1) }] };

    assert.deepStrictEqual(reasonsFor({ ...base, dueDate: new Date(now.getTime() + 20 * DAY) }, ctx()).reasons, [], "a task due later with no trouble looks fine");

    const late = reasonsFor({ ...base, dueDate: new Date(today.getTime() - 3 * DAY) }, ctx());
    assert.ok(late.reasons.includes("4 days overdue"), `overdue counts calendar days late: ${late.reasons}`);
    assert.deepStrictEqual(reasonsFor({ ...base, dueDate: new Date(today.getTime() + 10 * 3600e3), progress: 80 }, ctx()).reasons, [], "due today is not overdue");

    const blocked = reasonsFor({ ...base, status: "Blocked", activity: [{ type: "status", text: "changed status: In Progress → Blocked", at: ago(4) }] }, ctx());
    assert.ok(blocked.reasons.includes("blocked for 4 days"), `blocked since its status change: ${blocked.reasons}`);

    const waiting = reasonsFor({ ...base, blockedBy: ["b1", "b2"], dueDate: new Date(now.getTime() + 10 * DAY) }, ctx({ openBlockers: new Map([["b1", "Bank statements"]]) }));
    assert.ok(waiting.reasons.some((r) => r.includes('"Bank statements"')), "names the unfinished task it waits on; finished ones are ignored");

    const quiet = reasonsFor({ ...base, dueDate: new Date(now.getTime() + 2 * DAY), progress: 70, createdAt: ago(9), activity: [{ type: "created", text: "x", at: ago(9) }], comments: [{ createdAt: ago(6) }] }, ctx());
    assert.ok(quiet.reasons.includes("no update for 6 days"), `the latest comment counts as an update: ${quiet.reasons}`);

    const lowProgress = reasonsFor({ ...base, dueDate: new Date(today.getTime() + DAY + 3600e3), progress: 20 }, ctx());
    assert.ok(lowProgress.reasons.includes("due in 1 day and only 20% done"), `${lowProgress.reasons}`);

    const review = reasonsFor({ ...base, status: "In Review", activity: [{ type: "review", text: "submitted for review", at: ago(3) }] }, ctx());
    assert.ok(review.reasons.includes("waiting for review for 3 days"), `${review.reasons}`);
    assert.deepStrictEqual(reasonsFor({ ...base, status: "In Review", activity: [{ type: "review", text: "submitted", at: ago(1) }] }, ctx()).reasons, [], "a day in review is normal");

    const over = reasonsFor({ ...base, estimatedMinutes: 120, actualMinutes: 300 }, ctx());
    assert.ok(over.reasons.includes("5h spent against a 2h estimate"), `${over.reasons}`);

    assert.ok(reasonsFor({ ...base, assignedTo: [], dueDate: new Date(now.getTime() + 2 * DAY), progress: 90 }, ctx()).reasons.includes("nobody is assigned"));

    const load = new Map([["u1", { name: "Priya", open: 14, overdue: 4 }]]);
    const stretched = reasonsFor({ ...base, dueDate: new Date(today.getTime() - DAY) }, ctx({ load }));
    assert.ok(stretched.reasons.includes("Priya has 14 open tasks (4 overdue)"), `${stretched.reasons}`);
    assert.deepStrictEqual(reasonsFor({ ...base, dueDate: new Date(now.getTime() + 20 * DAY) }, ctx({ load })).reasons, [], "a busy assignee alone is not a reason");

    const urgent = reasonsFor({ ...base, priority: "Urgent", dueDate: new Date(today.getTime() - DAY) }, ctx());
    const low = reasonsFor({ ...base, priority: "Low", dueDate: new Date(today.getTime() - DAY) }, ctx());
    assert.ok(urgent.score > low.score, "priority breaks ties");
    assert.ok(late.score > low.score, "later is riskier");
}

// --- AI for managers: cost, the month boundary, settings validation, the morning clock -------------------
{
    const { costOf, monthStart } = require("./utils/ai.js");
    const { istClock, factsText } = require("./utils/briefing.js");
    const { costUsd, input, output } = costOf({ input_tokens: 3000, cache_read_input_tokens: 1000, output_tokens: 400 });
    assert.strictEqual(input, 4000);
    assert.strictEqual(output, 400);
    assert.ok(Math.abs(costUsd - (4000 * 0.10 + 400 * 0.50) / 1e6) < 1e-12, "priced per million tokens");
    assert.strictEqual(monthStart(new Date("2026-12-31T19:00:00Z")).toISOString(), "2026-12-31T18:30:00.000Z", "00:30 IST on 1 Jan is already January");
    assert.strictEqual(monthStart(new Date("2026-12-17T06:00:00Z")).toISOString(), "2026-11-30T18:30:00.000Z", "the month starts at IST midnight");
    assert.deepStrictEqual(istClock(new Date("2026-12-17T03:30:00Z")), { time: "09:00", weekday: 4 }, "09:00 IST on a Thursday");
    assert.strictEqual(istClock(new Date("2026-12-19T19:00:00Z")).weekday, 0, "00:30 IST Sunday");
    const text = factsText({ counts: { overdue: 2, dueToday: 1, blocked: 1, inReview: 0 }, slipping: [{ title: "GST filing", reasons: ["blocked for 4 days"] }] });
    assert.ok(text.includes("2 overdue") && text.includes("- GST filing: blocked for 4 days"), "the message still says something useful without AI");
}
