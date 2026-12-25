const mongoose = require('mongoose');
const Task = require('../model/task.model.js');
const User = require('../model/user.model.js');
const { OPEN } = require('../utils/taskStatus.js');
const { scopeFor, canAccessTask, departmentMemberIds, headedDepartmentIds } = require('../utils/scope.js');
const Project = require('../model/project.model.js');
const Department = require('../model/department.model.js');
const Lead = require('../model/lead.model.js');
const { logActivity } = require('../utils/activity.js');
const { dayBounds, parseRange, MINUTE, IST_OFFSET } = require('../utils/workTime.js');

const STAGES = Lead.schema.path('stage').enumValues;

const fail = (res, error) => res.status(500).json({ message: "Server error", error: error.message });

const tzOffsetOf = () => IST_OFFSET; // always IST, whatever the browser says

const formatMinutes = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);

// ---- dashboards -------------------------------------------------------------
/**
 * Headline numbers for a set of tasks. "Overdue" means due before today (a task due
 * today is Due Today, not overdue), matching how the cards on screen are drawn.
 */
const headlineCounts = async (scope, bounds) => {
    const { start, end, weekStart } = bounds;
    // A completed follow-up is not "done" while its lead is still open: a lead counts once it is Won or Lost.
    const openLeads = await Lead.find({ stage: { $nin: Lead.CLOSED_STAGES } }).distinct("_id");
    const [open, overdue, dueToday, inProgress, upcoming, blocked, inReview, completedThisWeek] = await Promise.all([
        Task.countDocuments({ ...scope, status: OPEN }),
        Task.countDocuments({ ...scope, status: OPEN, dueDate: { $lt: start } }),
        Task.countDocuments({ ...scope, status: OPEN, dueDate: { $gte: start, $lt: end } }),
        Task.countDocuments({ ...scope, status: "In Progress" }),
        Task.countDocuments({ ...scope, status: OPEN, dueDate: { $gte: end } }),
        Task.countDocuments({ ...scope, status: "Blocked" }),
        Task.countDocuments({ ...scope, status: "In Review" }),
        Task.countDocuments({ ...scope, status: "Completed", completedAt: { $gte: weekStart }, lead: { $nin: openLeads } }),
    ]);
    return { open, overdue, dueToday, inProgress, upcoming, blocked, inReview, completedThisWeek };
};

// GET /api/tasks/my-dashboard - the signed-in person's own work.
const getMyDashboard = async (req, res) => {
    try {
        const counts = await headlineCounts({ assignedTo: req.user._id }, dayBounds(tzOffsetOf(req)));
        res.json(counts);
    } catch (error) { fail(res, error); }
};

// GET /api/tasks/manager-dashboard - admin: everyone; head: their department. Route-gated.
// ?department=<id> narrows the people to one department (a tab); ?from=&to= (calendar
// days) is the range for the lead-stage counts, which count leads CREATED in it.
const getManagerDashboard = async (req, res) => {
    try {
        const bounds = dayBounds(tzOffsetOf(req));
        const range = parseRange(req.query, tzOffsetOf(req));
        if (range.error) return res.status(400).json({ message: range.error });
        const scope = await scopeFor(req.user);
        const isAdmin = req.user.role === "admin";
        const led = headedDepartmentIds(req.user).map(String);
        const departments = await Department.find(isAdmin ? {} : { _id: { $in: led } }).select("name").sort({ name: 1 }).lean();

        const { department } = req.query;
        let userFilter = isAdmin ? {} : { _id: { $in: await departmentMemberIds(led) } };
        if (department) {
            if (!departments.some((d) => String(d._id) === String(department))) {
                return res.status(403).json({ message: "Not your department" });
            }
            userFilter = { "memberships.department": department };
        }

        const [totals, perUser, users] = await Promise.all([
            headlineCounts(scope, bounds),
            Task.aggregate([
                { $match: { ...scope, status: OPEN } },
                { $unwind: "$assignedTo" },
                { $group: {
                    _id: "$assignedTo",
                    open: { $sum: 1 },
                    overdue: { $sum: { $cond: [{ $and: [{ $ne: ["$dueDate", null] }, { $lt: ["$dueDate", bounds.start] }] }, 1, 0] } },
                } },
            ]),
            User.find(userFilter).select("name email profileImageUrl role").limit(200).lean(),
        ]);

        const leadRows = await Lead.aggregate([
            { $match: { owner: { $in: users.map((u) => u._id) }, createdAt: { $gte: range.from, $lte: range.to } } },
            { $group: { _id: { owner: "$owner", stage: "$stage" }, count: { $sum: 1 } } },
        ]);
        const leadsOf = (id) => Object.fromEntries(STAGES.map((stage) => [stage,
            leadRows.find((r) => String(r._id.owner) === String(id) && r._id.stage === stage)?.count || 0]));

        const numbers = new Map(perUser.map((r) => [String(r._id), r]));
        const employees = users
            .map((u) => ({ ...u, open: numbers.get(String(u._id))?.open || 0, overdue: numbers.get(String(u._id))?.overdue || 0, leads: leadsOf(u._id) }))
            .sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.name.localeCompare(b.name));

        // Open and late work per department (a task shared by two of its people counts for both).
        const members = await User.find({ "memberships.department": { $in: departments.map((d) => d._id) } }).select("memberships.department").lean();
        for (const d of departments) {
            const rows = members.filter((u) => u.memberships.some((m) => String(m.department) === String(d._id))).map((u) => numbers.get(String(u._id)));
            d.open = rows.reduce((n, r) => n + (r?.open || 0), 0);
            d.overdue = rows.reduce((n, r) => n + (r?.overdue || 0), 0);
        }

        res.json({ totals, employees, departments });
    } catch (error) { fail(res, error); }
};

// GET /api/tasks/company-dashboard - the owner's one-glance numbers. Admin only (route-gated).
const getCompanyDashboard = async (req, res) => {
    try {
        const [counts, employees, departments, projects, activeProjects] = await Promise.all([
            headlineCounts({}, dayBounds(tzOffsetOf(req))),
            User.countDocuments({ active: { $ne: false } }),
            Department.countDocuments({}),
            Project.countDocuments({}),
            Project.countDocuments({ status: "Active" }),
        ]);
        res.json({
            employees, departments, projects, activeProjects,
            openTasks: counts.open, overdueTasks: counts.overdue, completedThisWeek: counts.completedThisWeek,
        });
    } catch (error) { fail(res, error); }
};

// ---- simple time tracking -----------------------------------------------------
const MAX_MINUTES = 60 * 24 * 365;
const validMinutes = (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= MAX_MINUTES);

const loadAccessible = async (req, res) => {
    const task = mongoose.isValidObjectId(req.params.id) ? await Task.findById(req.params.id) : null;
    if (!task) { res.status(404).json({ message: "Task not found" }); return null; }
    if (!await canAccessTask(req.user, task)) { res.status(403).json({ message: "Not authorized" }); return null; }
    return task;
};

const timeReply = (task) => ({
    estimatedMinutes: task.estimatedMinutes,
    actualMinutes: task.actualMinutes,
    timerStartedAt: task.timerStartedAt,
    timerBy: task.timerBy,
});

// PUT /api/tasks/:id/time { estimatedMinutes?, actualMinutes? } - null clears the estimate.
const setTime = async (req, res) => {
    try {
        const task = await loadAccessible(req, res);
        if (!task) return;
        const { estimatedMinutes, actualMinutes } = req.body;
        for (const [name, value] of [["estimatedMinutes", estimatedMinutes], ["actualMinutes", actualMinutes]]) {
            if (value !== undefined && !validMinutes(value)) {
                return res.status(400).json({ message: `${name} must be a whole number of minutes (0 or more)` });
            }
        }
        if (actualMinutes === null) return res.status(400).json({ message: "actualMinutes cannot be cleared; set 0" });

        if (estimatedMinutes !== undefined && estimatedMinutes !== task.estimatedMinutes) {
            task.estimatedMinutes = estimatedMinutes;
            logActivity(task, req.user, "time", estimatedMinutes === null ? "removed the estimate" : `estimated ${formatMinutes(estimatedMinutes)}`);
        }
        if (actualMinutes !== undefined && actualMinutes !== task.actualMinutes) {
            task.actualMinutes = actualMinutes;
            logActivity(task, req.user, "time", `set time spent to ${formatMinutes(actualMinutes)}`);
        }
        await task.save();
        res.json(timeReply(task));
    } catch (error) { fail(res, error); }
};

// POST /api/tasks/:id/timer/start - one running timer per person, one per task.
const startTimer = async (req, res) => {
    try {
        const task = await loadAccessible(req, res);
        if (!task) return;
        if (task.timerStartedAt) return res.status(409).json({ message: "A timer is already running on this task" });
        const other = await Task.findOne({ timerBy: req.user._id }).select("title");
        if (other) return res.status(409).json({ message: `You already have a timer running on "${other.title}"` });

        // Claim atomically so two clicks (or two tabs) cannot both start it.
        const claim = await Task.updateOne({ _id: task._id, timerStartedAt: null }, { $set: { timerStartedAt: new Date(), timerBy: req.user._id } });
        if (!claim.modifiedCount) return res.status(409).json({ message: "A timer is already running on this task" });

        const fresh = await Task.findById(task._id);
        logActivity(fresh, req.user, "time", "started the timer");
        await fresh.save();
        res.json(timeReply(fresh));
    } catch (error) { fail(res, error); }
};

const MAX_TIMER_MINUTES = 24 * 60; // a forgotten timer must not log a week of work

// POST /api/tasks/:id/timer/stop - adds the elapsed time to actualMinutes.
const stopTimer = async (req, res) => {
    try {
        const task = await loadAccessible(req, res);
        if (!task) return;
        if (!task.timerStartedAt) return res.status(409).json({ message: "No timer is running on this task" });
        if (String(task.timerBy) !== String(req.user._id) && req.user.role !== "admin") {
            return res.status(403).json({ message: "Only the person who started the timer can stop it" });
        }

        const minutes = Math.min(MAX_TIMER_MINUTES, Math.max(1, Math.round((Date.now() - task.timerStartedAt.getTime()) / MINUTE)));
        const startedAt = task.timerStartedAt;
        // Same claim trick: only one stop request gets to add the time.
        const claim = await Task.updateOne(
            { _id: task._id, timerStartedAt: startedAt },
            { $set: { timerStartedAt: null, timerBy: null }, $inc: { actualMinutes: minutes } },
        );
        if (!claim.modifiedCount) return res.status(409).json({ message: "No timer is running on this task" });

        const fresh = await Task.findById(task._id);
        logActivity(fresh, req.user, "time", `stopped the timer (+${formatMinutes(minutes)})`);
        await fresh.save();
        res.json(timeReply(fresh));
    } catch (error) { fail(res, error); }
};

module.exports = { getMyDashboard, getManagerDashboard, getCompanyDashboard, setTime, startTimer, stopTimer, headlineCounts };
