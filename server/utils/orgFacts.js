/**
 * The facts behind each AI summary for managers, counted by the app. Everything here is plain data
 * that the screen also shows; the AI only puts it into words (see utils/ai.js).
 *
 * Scope is always the manager's own: an admin sees the whole company, a head the people in the
 * departments they lead (utils/scope.js). Nothing here widens that.
 */
const Task = require('../model/task.model.js');
const User = require('../model/user.model.js');
const Department = require('../model/department.model.js');
const Message = require('../model/message.model.js');
const Booking = require('../model/booking.model.js');
const Resource = require('../model/resource.model.js');
const Project = require('../model/project.model.js');
const { OPEN } = require('./taskStatus.js');
const { scopeFor, departmentMemberIds, headedDepartmentIds } = require('./scope.js');
const { projectScopeFor } = require('./projectScope.js');
const { dayBounds, IST_OFFSET, DAY, formatDate } = require('./workTime.js');
const { slippingTasks, OVERLOAD_OPEN, OVERLOAD_OVERDUE } = require('./slipping.js');
const { headlineCounts } = require('../controller/taskWork.controller.js');

const isManager = (user) => user?.role === 'admin' || user?.role === 'head';

const longDay = (date) => new Date(date).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** Open / overdue counts per assignee inside `filter`, with names. Map<userId, { name, open, overdue }>. */
const loadFor = async (filter, today) => {
    const rows = await Task.aggregate([
        { $match: { $and: [filter, { status: OPEN }] } },
        { $unwind: '$assignedTo' },
        { $group: {
            _id: '$assignedTo',
            open: { $sum: 1 },
            overdue: { $sum: { $cond: [{ $and: [{ $ne: ['$dueDate', null] }, { $lt: ['$dueDate', today.start] }] }, 1, 0] } },
        } },
    ]);
    const people = await User.find({ _id: { $in: rows.map((r) => r._id) } }).select('name active').lean();
    const names = new Map(people.map((p) => [String(p._id), p]));
    return new Map(rows
        .filter((r) => names.get(String(r._id))?.active !== false)
        .map((r) => [String(r._id), { name: names.get(String(r._id))?.name || 'Someone', open: r.open, overdue: r.overdue }]));
};

const stretchedPeople = (load, limit = 5) => [...load.values()]
    .filter((p) => p.open >= OVERLOAD_OPEN || p.overdue >= OVERLOAD_OVERDUE)
    .sort((a, b) => b.overdue - a.overdue || b.open - a.open)
    .slice(0, limit);

/**
 * Completed and missed deadlines over the last 7 days and the 7 before, so the summary can say "up" or "down".
 * "Missed" = due in the window (before today) and not finished by the end of its due day; cancelled tasks don't count.
 */
const weekCompare = async (filter, today) => {
    const windows = [
        { from: new Date(today.start.getTime() - 7 * DAY), to: today.start },
        { from: new Date(today.start.getTime() - 14 * DAY), to: new Date(today.start.getTime() - 7 * DAY) },
    ];
    const [thisWeek, weekBefore] = await Promise.all(windows.map(async ({ from, to }) => {
        const [completed, due] = await Promise.all([
            Task.countDocuments({ $and: [filter, { status: 'Completed', completedAt: { $gte: from, $lt: to } }] }),
            Task.find({ $and: [filter, { dueDate: { $gte: from, $lt: to }, status: { $ne: 'Cancelled' } }] })
                .select('status dueDate completedAt').limit(5000).lean(),
        ]);
        const missed = due.filter((t) => !(t.status === 'Completed' && t.completedAt
            && t.completedAt.getTime() <= t.dueDate.getTime() + DAY)).length;
        return { completed, missed };
    }));
    return {
        completedLast7Days: thisWeek.completed,
        completedThe7DaysBefore: weekBefore.completed,
        missedDeadlinesLast7Days: thisWeek.missed,
        missedDeadlinesThe7DaysBefore: weekBefore.missed,
    };
};

/** Slipping-task rows as the AI and the screen get them (dates printed, ids kept for links). */
const printable = (rows) => rows.map((r) => ({
    ...r,
    due: r.dueDate ? formatDate(r.dueDate) : null,
}));

// ---- 1 + 2. The briefing: what needs a manager's attention today ----------------------------------
const briefingFacts = async (user, now = new Date()) => {
    const today = dayBounds(IST_OFFSET, now);
    const scope = await scopeFor(user);
    const isAdmin = user.role === 'admin';
    const led = headedDepartmentIds(user);
    const [departments, people] = await Promise.all([
        Department.find(isAdmin ? {} : { _id: { $in: led } }).select('name').sort({ name: 1 }).lean(),
        isAdmin ? null : departmentMemberIds(led),
    ]);

    const load = await loadFor(scope, today);
    const dayAgo = new Date(now.getTime() - DAY);
    const [counts, week, slipping, unacknowledged, bookingsToday, myResources] = await Promise.all([
        headlineCounts(scope, today),
        weekCompare(scope, today),
        slippingTasks(scope, { now, today: today.start, load, limit: 8 }),
        Message.countDocuments({
            requireAck: true, ackAt: null, createdAt: { $lt: dayAgo },
            ...(isAdmin ? {} : { to: { $in: [user._id, ...(people || [])] } }),
        }),
        Booking.countDocuments({ status: { $in: ['approved', 'pending'] }, start: { $gte: today.start, $lt: today.end } }),
        Resource.find(isAdmin ? { requiresApproval: true } : { requiresApproval: true, approver: user._id }).distinct('_id'),
    ]);
    const bookingsToApprove = myResources.length
        ? await Booking.countDocuments({ status: 'pending', resource: { $in: myResources }, end: { $gt: now } })
        : 0;

    return {
        today: longDay(now),
        viewer: isAdmin ? 'the owner (sees the whole company)' : `head of ${departments.map((d) => d.name).join(', ') || 'their department'}`,
        counts,
        lastWeek: week,
        slipping: printable(slipping),
        stretched: stretchedPeople(load),
        messagesNotAcknowledgedFor24h: unacknowledged,
        bookingsToday,
        bookingsWaitingForYourApproval: bookingsToApprove,
    };
};

// ---- 3a. Department health -------------------------------------------------------------------------
/** null when `user` may not see this department's health (404 to the caller). */
const departmentFacts = async (user, departmentId, now = new Date()) => {
    if (!isManager(user)) return null;
    const department = await Department.findById(departmentId).select('name').lean().catch(() => null);
    if (!department) return null;
    if (user.role !== 'admin' && !headedDepartmentIds(user).map(String).includes(String(department._id))) return null;

    const today = dayBounds(IST_OFFSET, now);
    const members = await departmentMemberIds([department._id]);
    const filter = { $and: [await scopeFor(user), { $or: [{ department: department._id }, { assignedTo: { $in: members } }] }] };
    const load = await loadFor({ assignedTo: { $in: members } }, today);

    const [counts, week, slipping, projects] = await Promise.all([
        headlineCounts(filter, today),
        weekCompare(filter, today),
        slippingTasks(filter, { now, today: today.start, load, limit: 5 }),
        Project.find({ department: department._id, status: { $in: ['Planning', 'Active', 'On Hold'] } })
            .select('name status dueDate').sort({ dueDate: 1 }).limit(15).lean(),
    ]);
    const { statsFor } = require('../controller/project.controller.js');
    const stats = await statsFor(projects.map((p) => p._id));

    return {
        department: department.name,
        people: members.length,
        counts,
        lastWeek: week,
        slipping: printable(slipping),
        workload: [...load.values()].sort((a, b) => b.open - a.open).slice(0, 15),
        projects: projects.map((p) => {
            const s = stats.get(String(p._id)) || {};
            return { name: p.name, status: p.status, due: p.dueDate ? formatDate(p.dueDate) : null, progress: s.progress || 0, overdueTasks: s.overdue || 0, blockedTasks: s.blocked || 0 };
        }),
    };
};

// ---- 3b. Project health ----------------------------------------------------------------------------
/** null when `user` may not see this project's health. */
const projectFacts = async (user, projectId, now = new Date()) => {
    if (!isManager(user)) return null;
    const project = await Project.findOne({ _id: projectId, ...projectScopeFor(user) })
        .populate('manager', 'name').populate('department', 'name').lean().catch(() => null);
    if (!project) return null;

    const today = dayBounds(IST_OFFSET, now);
    const filter = { project: project._id };
    const { statsFor } = require('../controller/project.controller.js');
    const load = await loadFor(filter, today);
    const [stats, week, slipping] = await Promise.all([
        statsFor([project._id]),
        weekCompare(filter, today),
        slippingTasks(filter, { now, today: today.start, load, limit: 5 }),
    ]);
    const s = stats.get(String(project._id)) || { total: 0, completed: 0, overdue: 0, blocked: 0, dueSoon: 0, progress: 0 };
    const daysLeft = project.dueDate ? Math.ceil((new Date(project.dueDate).getTime() - today.start.getTime()) / DAY) : null;

    return {
        project: project.name,
        status: project.status,
        manager: project.manager?.name || null,
        department: project.department?.name || null,
        due: project.dueDate ? formatDate(project.dueDate) : null,
        daysLeft,
        tasks: { total: s.total, completed: s.completed, open: s.total - s.completed, overdue: s.overdue, blocked: s.blocked, dueInNext7Days: s.dueSoon },
        progressPercent: s.progress,
        lastWeek: week,
        slipping: printable(slipping),
        workload: [...load.values()].sort((a, b) => b.open - a.open).slice(0, 10),
    };
};

// ---- 4. Explain this report --------------------------------------------------------------------------
// Sales stays out: AI is for viewing the organisation, not the leads pipeline.
const EXPLAINABLE = ['tasks', 'employees', 'departments', 'projects', 'resources'];
const RANGED = ['tasks', 'employees', 'departments', 'resources'];
const MAX_ROWS = 40;

/** The report the manager is looking at, plus the same report for the period just before it. */
const reportFacts = async (user, kind, range) => {
    const { REPORTS } = require('../controller/reports.controller.js');
    const today = dayBounds(IST_OFFSET);
    const build = REPORTS[kind];
    const current = await build(user, range, today, {});
    if (current.error) return { error: current.error };

    const pick = (report) => {
        const keys = report.columns.map((c) => c.key);
        const slim = (row) => Object.fromEntries(keys.map((k) => [report.columns.find((c) => c.key === k).header, row[k]]));
        return {
            rows: report.rows.slice(0, MAX_ROWS).map(slim),
            ...(report.rows.length > MAX_ROWS && { rowsLeftOut: report.rows.length - MAX_ROWS }),
            ...(report.totals && { totals: slim(report.totals) }),
        };
    };

    let previous = null;
    if (RANGED.includes(kind)) {
        const length = range.to.getTime() - range.from.getTime() + 1;
        const before = { from: new Date(range.from.getTime() - length), to: new Date(range.from.getTime() - 1), tzOffset: range.tzOffset };
        const report = await build(user, before, today, {});
        if (!report.error) previous = { period: `${formatDate(before.from)} to ${formatDate(before.to)}`, ...pick(report) };
    }

    return {
        report: current.title,
        ...(current.note && { note: current.note }),
        period: RANGED.includes(kind) ? `${formatDate(range.from)} to ${formatDate(range.to)}` : 'as of today',
        ...pick(current),
        ...(previous && { previousPeriod: previous }),
    };
};

module.exports = { isManager, briefingFacts, departmentFacts, projectFacts, reportFacts, EXPLAINABLE, weekCompare, loadFor };
