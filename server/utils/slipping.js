/**
 * "Which tasks are likely to slip, and why" - worked out by the app from the task data, never by AI.
 * The AI only puts these facts into words, so every number a manager reads was counted here.
 *
 * `reasonsFor` is pure (a task plus some context in, plain-English reasons out) so it is unit-tested;
 * `slippingTasks` loads the candidates for a scope and ranks them.
 */
const Task = require('../model/task.model.js');
const { OPEN, CLOSED } = require('./taskStatus.js');

const DAY = 24 * 60 * 60 * 1000;
const QUIET_DAYS = 5;          // no update for this long counts as "gone quiet"
const REVIEW_WAIT_DAYS = 2;    // waiting for sign-off longer than this is worth a nudge
const SOON_DAYS = 3;           // "due soon" for the low-progress check
const LOW_PROGRESS = 50;       // % done below which a task due soon looks at risk
const OVERLOAD_OPEN = 10;      // an assignee with this many open tasks...
const OVERLOAD_OVERDUE = 3;    // ...or this many overdue ones is stretched
const OVER_ESTIMATE = 1.25;    // time spent past 125% of the estimate

const days = (ms) => Math.floor(ms / DAY);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const hours = (minutes) => {
    const h = Math.round((minutes / 60) * 10) / 10;
    return `${h}h`;
};
const PRIORITY_WEIGHT = { Urgent: 4, High: 3, Medium: 1, Low: 0 };

/** Last time a person did something on the task (activity or a comment), else when it was created. */
const lastTouched = (task) => {
    const times = [
        ...(task.activity || []).map((a) => a.at),
        ...(task.comments || []).map((c) => c.updatedAt || c.createdAt),
        task.createdAt,
    ].filter(Boolean).map((d) => new Date(d).getTime());
    return times.length ? Math.max(...times) : null;
};

/** When the task last moved into `status`, from its timeline. Falls back to null when it can't tell. */
const enteredStatusAt = (task, status) => {
    const entries = (task.activity || []).filter((a) => (status === 'In Review'
        ? a.type === 'review'
        : a.type === 'status' && String(a.text).endsWith(`→ ${status}`)));
    const last = entries[entries.length - 1];
    return last ? new Date(last.at).getTime() : null;
};

/**
 * Why this open task might slip. Returns { reasons: [string], score } - an empty list means "looks fine".
 *   ctx.now                 Date
 *   ctx.today               start of today (IST), for "overdue" (a task due today is not overdue)
 *   ctx.load                Map<userId, { name, open, overdue }> for the assignees
 *   ctx.openBlockers        Map<taskId, title> of unfinished tasks that block others
 */
const reasonsFor = (task, ctx) => {
    const now = ctx.now.getTime();
    const reasons = [];
    let score = 0;

    const due = task.dueDate ? new Date(task.dueDate).getTime() : null;
    if (due !== null && due < ctx.today.getTime()) {
        const late = Math.max(1, days(ctx.today.getTime() - due) + 1);
        reasons.push(`${plural(late, 'day')} overdue`);
        score += 10 + Math.min(late, 30);
    }

    if (task.status === 'Blocked') {
        const since = enteredStatusAt(task, 'Blocked');
        const blockedDays = since ? days(now - since) : null;
        reasons.push(blockedDays === null ? 'marked as blocked' : blockedDays === 0 ? 'blocked since today' : `blocked for ${plural(blockedDays, 'day')}`);
        score += 8 + Math.min(blockedDays || 0, 20);
    }

    const waitingOn = (task.blockedBy || []).map((id) => ctx.openBlockers.get(String(id))).filter(Boolean);
    if (waitingOn.length) {
        reasons.push(`waiting on ${waitingOn.slice(0, 2).map((t) => `"${t}"`).join(' and ')}${waitingOn.length > 2 ? ` and ${waitingOn.length - 2} more` : ''}, still open`);
        score += 6;
    }

    if (task.status === 'In Review') {
        const since = enteredStatusAt(task, 'In Review');
        const waited = since ? days(now - since) : 0;
        if (waited >= REVIEW_WAIT_DAYS) {
            reasons.push(`waiting for review for ${plural(waited, 'day')}`);
            score += 4 + Math.min(waited, 10);
        }
    }

    const touched = lastTouched(task);
    const quiet = touched ? days(now - touched) : 0;
    const dueSoonOrLate = due !== null && due < now + 7 * DAY;
    if (quiet >= QUIET_DAYS && dueSoonOrLate && task.status !== 'In Review') {
        reasons.push(`no update for ${plural(quiet, 'day')}`);
        score += 5;
    }

    if (due !== null && due >= ctx.today.getTime() && due < now + SOON_DAYS * DAY
        && (task.progress || 0) < LOW_PROGRESS && task.status !== 'In Review') {
        const left = Math.max(0, days(due - ctx.today.getTime()));
        reasons.push(`${left === 0 ? 'due today' : `due in ${plural(left, 'day')}`} and only ${task.progress || 0}% done`);
        score += 7;
    }

    if (task.estimatedMinutes && task.actualMinutes > task.estimatedMinutes * OVER_ESTIMATE) {
        reasons.push(`${hours(task.actualMinutes)} spent against a ${hours(task.estimatedMinutes)} estimate`);
        score += 3;
    }

    if (!(task.assignedTo || []).length) {
        reasons.push('nobody is assigned');
        score += 6;
    }

    const stretched = (task.assignedTo || [])
        .map((id) => ctx.load.get(String(id?._id || id)))
        .filter((p) => p && (p.open >= OVERLOAD_OPEN || p.overdue >= OVERLOAD_OVERDUE));
    if (stretched.length && reasons.length) {
        const p = stretched[0];
        reasons.push(`${p.name} has ${plural(p.open, 'open task')}${p.overdue ? ` (${p.overdue} overdue)` : ''}`);
        score += 2;
    }

    if (!reasons.length) return { reasons, score: 0 };
    return { reasons, score: score + (PRIORITY_WEIGHT[task.priority] || 0) };
};

/**
 * Open tasks in `filter` (a Mongo filter already narrowed to what the manager may see), ranked by risk.
 * Returns [{ id, title, status, priority, dueDate, assignees: [name], project, reasons, score }].
 */
const slippingTasks = async (filter, { now = new Date(), today, load, limit = 8 }) => {
    const soon = new Date(now.getTime() + 7 * DAY);
    // $and, not a spread: the caller's filter may carry its own $or.
    const tasks = await Task.find({ $and: [filter, {
        status: OPEN,
        $or: [
            { dueDate: { $lt: soon } },
            { status: { $in: ['Blocked', 'In Review'] } },
            { 'blockedBy.0': { $exists: true } },
        ],
    }] })
        .select('title status priority dueDate progress assignedTo blockedBy estimatedMinutes actualMinutes activity comments.createdAt comments.updatedAt createdAt project')
        .populate('assignedTo', 'name')
        .populate('project', 'name')
        .sort({ dueDate: 1 })
        .limit(400)
        .lean();

    const blockerIds = [...new Set(tasks.flatMap((t) => (t.blockedBy || []).map(String)))];
    const blockers = blockerIds.length
        ? await Task.find({ _id: { $in: blockerIds }, status: { $nin: CLOSED } }).select('title').lean()
        : [];
    const ctx = { now, today, load: load || new Map(), openBlockers: new Map(blockers.map((b) => [String(b._id), b.title])) };

    return tasks
        .map((task) => ({ task, ...reasonsFor(task, ctx) }))
        .filter((row) => row.reasons.length)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map(({ task, reasons, score }) => ({
            id: String(task._id),
            title: task.title,
            status: task.status,
            priority: task.priority,
            dueDate: task.dueDate,
            assignees: (task.assignedTo || []).map((u) => u?.name).filter(Boolean),
            project: task.project?.name || null,
            reasons,
            score,
        }));
};

module.exports = { reasonsFor, slippingTasks, lastTouched, enteredStatusAt, OVERLOAD_OPEN, OVERLOAD_OVERDUE };
