const excelJS = require('exceljs');
const mongoose = require('mongoose');
const Lead = require('../model/lead.model.js');
const Product = require('../model/product.model.js');
const Task = require('../model/task.model.js');
const User = require('../model/user.model.js');
const Project = require('../model/project.model.js');
const Department = require('../model/department.model.js');
const { OPEN, CLOSED } = require('../utils/taskStatus.js');
const { scopeFor, departmentMemberIds, headedDepartmentIds } = require('../utils/scope.js');
const { projectScopeFor } = require('../utils/projectScope.js');
const { parseRange, dayBounds, DAY, IST_OFFSET, formatDate } = require('../utils/workTime.js');
const { sendReport } = require('../utils/reportFormats.js');
const { statsFor } = require('./project.controller.js');
const Resource = require('../model/resource.model.js');
const Booking = require('../model/booking.model.js');
const { officeHours, clippedMs, HOUR } = require('../utils/booking.js');
const Expense = require('../model/expense.model.js');
const ProcessRun = require('../model/processRun.model.js');
const { istDayKey } = require('../utils/workTime.js');

// Export Task Report as an Excel file
const exportTasksReport = async (req, res) => {
    try {
        // Fetch tasks and populate assignedTo field with user details
        // Same scope as the task list: a head exports their department, an admin everything.
        const tasks = await Task.find(await scopeFor(req.user)).sort({ createdAt: 1 }).populate("assignedTo", "name email");

        // Create a new Excel workbook and worksheet
        const workbook = new excelJS.Workbook();
        const worksheet = workbook.addWorksheet('Task Report');

        // Define columns for the task report
        worksheet.columns = [
            { header: "Task ID", key: "_id", width: 25 },
            { header: "Title", key: "title", width: 30 },
            { header: "Description", key: "description", width: 50 },
            { header: "Priority", key: "priority", width: 15 },
            { header: "Status", key: "status", width: 20 },
            { header: "Due Date", key: "dueDate", width: 20 },
            { header: "Assigned To", key: "assignedTo", width: 30 }
        ];

        // Loop through tasks and add rows to the worksheet
        tasks.forEach((task) => {
            const assignedTo = task.assignedTo
                // No email on the hidden superadmin's references.
                .map((user) => (user.email ? `${user.name} (${user.email})` : user.name))
                .join(", ");

            worksheet.addRow({
                _id: task._id,
                title: task.title,
                description: task.description,
                priority: task.priority,
                status: task.status,
                dueDate: task.dueDate ? formatDate(task.dueDate) : "",
                assignedTo: assignedTo || "Unassigned"
            });
        });

        // Set the response headers for downloading the Excel file
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename=tasks_report.xlsx');

        // Write the workbook to the response
        // Awaited so a write failure lands in the catch below instead of an unhandled rejection.
        await workbook.xlsx.write(res);
        res.end();

    } catch (error) {
        if (res.headersSent) return res.end(); // failed mid-download: can't switch to JSON now
        res.status(500).json({
            message: "Error exporting tasks",
            error: error.message
        });
    }
};

// Export User Report as an Excel file
const exportUsersReport = async (req, res) => {
    try {
        // Fetch users from the database
        const users = await User.find().select("name email _id role createdAt").lean();

        const userTask = await Task.find().populate("assignedTo", "name email _id");

        const userTaskMap = {};
        users.forEach((user) => {
            userTaskMap[user._id] = {
                name: user.name,
                email: user.email,
                taskCount: 0,
                pendingTasks: 0,
                inProgressTasks: 0,
                inReviewTasks: 0,
                completedTasks: 0,
            };
        });

        userTask.forEach((task) => {
            if (task.assignedTo) {
                task.assignedTo.forEach((assignedUser) => {
                    if (userTaskMap[assignedUser._id]) {
                        userTaskMap[assignedUser._id].taskCount += 1;
                        if (task.status === "To Do") {
                            userTaskMap[assignedUser._id].pendingTasks += 1;
                        } else if (task.status === "In Progress") {
                            userTaskMap[assignedUser._id].inProgressTasks += 1;
                        } else if (task.status === "In Review") {
                            userTaskMap[assignedUser._id].inReviewTasks += 1;
                        } else if (task.status === "Completed") {
                            userTaskMap[assignedUser._id].completedTasks += 1;
                        }
                    }
                });
            }
        });

        // Create a new Excel workbook and worksheet
        const workbook = new excelJS.Workbook();
        const worksheet = workbook.addWorksheet('User Task Report');

        // Define columns for the user report
        worksheet.columns = [
            { header: "Name", key: "name", width: 30 },
            { header: "Email", key: "email", width: 40 },
            { header: "Total Assigned Task", key: "taskCount", width: 20 },
            { header: "Pending Tasks", key: "pendingTasks", width: 20 },
            { header: "In Progress Tasks", key: "inProgressTasks", width: 20 },
            { header: "In Review Tasks", key: "inReviewTasks", width: 20 },
            { header: "Completed Tasks", key: "completedTasks", width: 20 },
        ];

        // Loop through users and add rows to the worksheet
        users.forEach((user) => {
            worksheet.addRow({
                name: user.name,
                email: user.email,
                taskCount: userTaskMap[user._id].taskCount,
                pendingTasks: userTaskMap[user._id].pendingTasks,
                inProgressTasks: userTaskMap[user._id].inProgressTasks,
                inReviewTasks: userTaskMap[user._id].inReviewTasks,
                completedTasks: userTaskMap[user._id].completedTasks,
            });
        });

        // Set the response headers for downloading the Excel file
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename=users_report.xlsx');

        // Write the workbook to the response
        await workbook.xlsx.write(res);
        res.end();

    } catch (error) {
        if (res.headersSent) return res.end();
        res.status(500).json({
            message: "Error exporting users",
            error: error.message
        });
    }
};

// ---------------------------------------------------------------------------------------------
// Reports. Four small ones, each a table: Task, Employee, Department, Project.
// Admin sees everything; a head sees their own department. Each returns
//   { kind, title, range, columns, rows, totals }
// and the same object becomes the screen, the CSV and the Excel file (?format=csv|xlsx).
// ---------------------------------------------------------------------------------------------
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
const inRange = (date, range) => date && date >= range.from && date <= range.to;
// A task due on a given day is on time if it finished any time that day (due dates are day-granular).
const onTime = (task) => task.dueDate && task.completedAt && task.completedAt.getTime() <= task.dueDate.getTime() + DAY;

const taskReport = async (user, range, today) => {
    const scope = await scopeFor(user);
    const [created, completed, open, overdue, blocked, createdRows, completedRows] = await Promise.all([
        Task.countDocuments({ ...scope, createdAt: { $gte: range.from, $lte: range.to } }),
        Task.countDocuments({ ...scope, status: "Completed", completedAt: { $gte: range.from, $lte: range.to } }),
        Task.countDocuments({ ...scope, status: OPEN }),
        Task.countDocuments({ ...scope, status: OPEN, dueDate: { $lt: today.start } }),
        Task.countDocuments({ ...scope, status: "Blocked" }),
        Task.find({ ...scope, createdAt: { $gte: range.from, $lte: range.to } }).select("createdAt").lean(),
        Task.find({ ...scope, status: "Completed", completedAt: { $gte: range.from, $lte: range.to } }).select("completedAt").lean(),
    ]);

    // One row per day, in the caller's timezone, so "created today" matches their calendar.
    const dayKey = (date) => new Date(date.getTime() - range.tzOffset * 60000).toISOString().slice(0, 10);
    const perDay = new Map();
    for (let t = range.from.getTime(); t <= range.to.getTime(); t += DAY) perDay.set(dayKey(new Date(t)), { date: dayKey(new Date(t)), created: 0, completed: 0 });
    createdRows.forEach((r) => { const row = perDay.get(dayKey(r.createdAt)); if (row) row.created += 1; });
    completedRows.forEach((r) => { const row = perDay.get(dayKey(r.completedAt)); if (row) row.completed += 1; });

    return {
        title: "Task report",
        // The five numbers the spec asks for are the table (and so the CSV / Excel file);
        // the per-day trend is extra detail for the screen.
        columns: [
            { key: "metric", header: "Metric", width: 18 },
            { key: "count", header: "Count", width: 10 },
        ],
        rows: [
            { metric: "Created", count: created },
            { metric: "Completed", count: completed },
            { metric: "Open", count: open },
            { metric: "Overdue", count: overdue },
            { metric: "Blocked", count: blocked },
        ],
        trend: [...perDay.values()],
    };
};

const employeeReport = async (user, range, today) => {
    const scope = await scopeFor(user);
    const led = headedDepartmentIds(user);
    const userFilter = user.role === "admin" ? {} : { _id: { $in: await departmentMemberIds(led) } };

    const cond = (c) => ({ $sum: { $cond: [c, 1, 0] } });
    const open = { $not: [{ $in: ["$status", ["Completed", "Cancelled"]] }] };
    const doneInRange = { $and: [{ $eq: ["$status", "Completed"] }, { $gte: ["$completedAt", range.from] }, { $lte: ["$completedAt", range.to] }] };
    const hasDue = { $ne: ["$dueDate", null] };

    const [people, groups] = await Promise.all([
        User.find(userFilter).select("name email memberships").populate("memberships.department", "name").sort({ name: 1 }).limit(500).lean(),
        Task.aggregate([
            { $match: scope },
            { $unwind: "$assignedTo" },
            { $group: {
                _id: "$assignedTo",
                assigned: cond({ $and: [{ $gte: ["$createdAt", range.from] }, { $lte: ["$createdAt", range.to] }] }),
                completed: cond(doneInRange),
                completedWithDue: cond({ $and: [doneInRange, hasDue] }),
                onTime: cond({ $and: [doneInRange, hasDue, { $lte: ["$completedAt", { $add: ["$dueDate", DAY] }] }] }),
                overdue: cond({ $and: [open, hasDue, { $lt: ["$dueDate", today.start] }] }),
                open: cond(open),
            } },
        ]),
    ]);

    const numbers = new Map(groups.map((g) => [String(g._id), g]));
    const rows = people.map((p) => {
        const g = numbers.get(String(p._id)) || {};
        return {
            id: p._id, // not a column: lets the screen link each count to its tasks
            name: p.name,
            email: p.email,
            departments: (p.memberships || []).map((m) => m.department?.name).filter(Boolean).join(", "),
            assigned: g.assigned || 0,
            completed: g.completed || 0,
            onTime: g.onTime || 0,
            onTimeRate: pct(g.onTime || 0, g.completedWithDue || 0),
            open: g.open || 0,
            overdue: g.overdue || 0,
        };
    });

    const sum = (key) => rows.reduce((n, r) => n + r[key], 0);
    return {
        title: "Employee report",
        columns: [
            { key: "name", header: "Employee", width: 26 },
            { key: "email", header: "Email", width: 30 },
            { key: "departments", header: "Departments", width: 24 },
            { key: "assigned", header: "Assigned", width: 11 },
            { key: "completed", header: "Completed", width: 12 },
            { key: "onTime", header: "On time", width: 10 },
            { key: "onTimeRate", header: "On-time %", width: 11 },
            { key: "open", header: "Open", width: 8 },
            { key: "overdue", header: "Overdue", width: 10 },
        ],
        rows,
        totals: { name: "Total", assigned: sum("assigned"), completed: sum("completed"), onTime: sum("onTime"), open: sum("open"), overdue: sum("overdue") },
    };
};

/**
 * A task counts toward its own department when it has one, otherwise toward the department(s) of the people
 * it is assigned to. Tasks nobody in a department is on land in "No department" (admin only).
 * ponytail: tasks are read into memory (open + finished in range). Fine for thousands; use an aggregation if it ever isn't.
 */
const departmentReport = async (user, range, today) => {
    const led = headedDepartmentIds(user).map(String);
    const [departments, tasks] = await Promise.all([
        Department.find(user.role === "admin" ? {} : { _id: { $in: led } }).select("name").sort({ name: 1 }).lean(),
        Task.find({ ...(await scopeFor(user)), $or: [{ status: OPEN }, { status: "Completed", completedAt: { $gte: range.from, $lte: range.to } }] })
            .select("status dueDate department assignedTo").lean(),
    ]);
    const assignees = [...new Set(tasks.flatMap((t) => t.assignedTo.map(String)))];
    const memberships = new Map((await User.find({ _id: { $in: assignees } }).select("memberships").lean())
        .map((u) => [String(u._id), (u.memberships || []).map((m) => String(m.department))]));

    const empty = () => ({ open: 0, completed: 0, overdue: 0, blocked: 0 });
    const buckets = new Map(departments.map((d) => [String(d._id), { id: d._id, name: d.name, ...empty() }]));
    if (user.role === "admin") buckets.set("none", { name: "No department", ...empty() });

    for (const task of tasks) {
        const owners = task.department ? [String(task.department)] : [...new Set(task.assignedTo.flatMap((id) => memberships.get(String(id)) || []))];
        const targets = (owners.length ? owners : ["none"]).filter((id) => buckets.has(id));
        for (const id of targets) {
            const b = buckets.get(id);
            if (task.status === "Completed") b.completed += 1;
            else {
                b.open += 1;
                if (task.status === "Blocked") b.blocked += 1;
                if (task.dueDate && task.dueDate < today.start) b.overdue += 1;
            }
        }
    }

    const rows = [...buckets.values()];
    const sum = (key) => rows.reduce((n, r) => n + r[key], 0);
    return {
        title: "Department report",
        columns: [
            { key: "name", header: "Department", width: 28 },
            { key: "open", header: "Open", width: 10 },
            { key: "completed", header: "Completed", width: 12 },
            { key: "overdue", header: "Overdue", width: 10 },
            { key: "blocked", header: "Blocked", width: 10 },
        ],
        rows,
        totals: { name: "Total", open: sum("open"), completed: sum("completed"), overdue: sum("overdue"), blocked: sum("blocked") },
    };
};

// Projects are a current-state report (their numbers are the project dashboard's), so the date range does not apply.
const projectReport = async (user) => {
    const projects = await Project.find(projectScopeFor(user)).sort({ name: 1 }).limit(500)
        .populate("manager", "name").populate("department", "name").lean();
    const stats = await statsFor(projects.map((p) => p._id));
    const rows = projects.map((p) => {
        const s = stats.get(String(p._id)) || { total: 0, completed: 0, overdue: 0, progress: 0 };
        return {
            id: p._id,
            name: p.name,
            status: p.status,
            manager: p.manager?.name || "",
            department: p.department?.name || "",
            dueDate: p.dueDate ? formatDate(p.dueDate) : "",
            open: s.total - s.completed,
            completed: s.completed,
            overdue: s.overdue,
            progress: s.progress,
        };
    });
    return {
        title: "Project report",
        columns: [
            { key: "name", header: "Project", width: 30 },
            { key: "status", header: "Status", width: 12 },
            { key: "manager", header: "Manager", width: 22 },
            { key: "department", header: "Department", width: 20 },
            { key: "dueDate", header: "Due", width: 12 },
            { key: "open", header: "Open", width: 8 },
            { key: "completed", header: "Completed", width: 12 },
            { key: "overdue", header: "Overdue", width: 10 },
            { key: "progress", header: "Progress %", width: 12 },
        ],
        rows,
    };
};

/**
 * Sales performance per owner over the range: leads created, won and lost (by close date), value won,
 * and the open pipeline as it stands now. ?productId= narrows to one product and everything under it.
 */
const salesReport = async (user, range, today, query = {}) => {
    const match = { ...(await scopeFor(user, 'owner')) };
    let product = null;
    if (query.productId) {
        product = mongoose.isValidObjectId(query.productId) && await Product.findById(query.productId).lean();
        if (!product) return { error: "Product not found" };
        match.productIds = product._id;
    }
    const inR = (field) => ({ $and: [{ $gte: [field, range.from] }, { $lte: [field, range.to] }] });
    const closedAs = (stage) => ({ $and: [{ $eq: ["$stage", stage] }, inR("$closedAt")] });
    const groups = await Lead.aggregate([
        { $match: match },
        { $group: {
            _id: "$owner",
            created: { $sum: { $cond: [inR("$createdAt"), 1, 0] } },
            won: { $sum: { $cond: [closedAs("Won"), 1, 0] } },
            lost: { $sum: { $cond: [closedAs("Lost"), 1, 0] } },
            wonValue: { $sum: { $cond: [closedAs("Won"), "$value", 0] } },
            pipelineValue: { $sum: { $cond: [{ $in: ["$stage", Lead.CLOSED_STAGES] }, 0, "$value"] } },
        } },
    ]);
    const names = new Map((await User.find({ _id: { $in: groups.map((g) => g._id) } }).select("name").lean()).map((u) => [String(u._id), u.name]));
    const rows = groups
        .map((g) => ({ id: g._id, name: names.get(String(g._id)) || "(deleted user)", created: g.created, won: g.won, lost: g.lost, winRate: pct(g.won, g.won + g.lost), wonValue: g.wonValue, pipelineValue: g.pipelineValue }))
        .sort((a, b) => b.wonValue - a.wonValue || b.won - a.won || a.name.localeCompare(b.name));
    const sum = (key) => rows.reduce((n, r) => n + r[key], 0);
    return {
        title: product ? `Sales report: ${product.name}` : "Sales report",
        columns: [
            { key: "name", header: "Owner", width: 26 },
            { key: "created", header: "New leads", width: 11 },
            { key: "won", header: "Won", width: 8 },
            { key: "lost", header: "Lost", width: 8 },
            { key: "winRate", header: "Win %", width: 9 },
            { key: "wonValue", header: "Won value (₹)", width: 15 },
            { key: "pipelineValue", header: "Open pipeline (₹)", width: 17 },
        ],
        rows,
        totals: { name: "Total", created: sum("created"), won: sum("won"), lost: sum("lost"), winRate: pct(sum("won"), sum("won") + sum("lost")), wonValue: sum("wonValue"), pipelineValue: sum("pipelineValue") },
    };
};

/**
 * Resource utilisation over the range: confirmed bookings and hours (clipped to the range), the share of
 * office hours that is, and how requests went. Company-wide, so a head sees the same table as an admin.
 */
const resourceReport = async (user, range) => {
    const resources = await Resource.find().sort({ active: -1, name: 1 }).lean();
    const bookings = await Booking.find({ start: { $lte: range.to }, end: { $gte: range.from } })
        .select("resource start end status autoRejected").lean();
    const available = officeHours(range.from, range.to);
    const rows = resources.map((r) => {
        const mine = bookings.filter((b) => String(b.resource) === String(r._id));
        const approved = mine.filter((b) => b.status === "approved");
        const hours = Math.round(approved.reduce((n, b) => n + clippedMs(b.start, b.end, range.from, range.to), 0) / HOUR * 10) / 10;
        return {
            id: r._id,
            name: r.name + (r.active ? "" : " (off)"),
            type: r.type,
            location: r.location || "",
            bookings: approved.length,
            hours,
            utilisation: available ? Math.round((hours / available) * 100) : null,
            pending: mine.filter((b) => b.status === "pending").length,
            rejected: mine.filter((b) => b.status === "rejected").length,
            autoRejected: mine.filter((b) => b.autoRejected).length,
            cancelled: mine.filter((b) => b.status === "cancelled").length,
        };
    });
    const sum = (key) => rows.reduce((n, r) => n + r[key], 0);
    const totalHours = Math.round(sum("hours") * 10) / 10;
    return {
        title: "Resource utilisation",
        note: `Utilisation = confirmed hours ÷ ${available} office hours in the period`,
        columns: [
            { key: "name", header: "Resource", width: 26 },
            { key: "type", header: "Type", width: 12 },
            { key: "location", header: "Location", width: 18 },
            { key: "bookings", header: "Bookings", width: 10 },
            { key: "hours", header: "Hours booked", width: 13 },
            { key: "utilisation", header: "Utilisation %", width: 13 },
            { key: "pending", header: "Pending", width: 9 },
            { key: "rejected", header: "Rejected", width: 10 },
            { key: "autoRejected", header: "Not approved in time", width: 20 },
            { key: "cancelled", header: "Cancelled", width: 10 },
        ],
        rows,
        totals: {
            name: "Total", type: "", location: "", bookings: sum("bookings"), hours: totalHours,
            utilisation: available && rows.length ? Math.round((totalHours / (available * rows.length)) * 100) : null,
            pending: sum("pending"), rejected: sum("rejected"), autoRejected: sum("autoRejected"), cancelled: sum("cancelled"),
        },
    };
};

/**
 * Expense claims by person over the range of days the money was spent. Amounts in rupees; withdrawn claims
 * are left out. "Approved" includes claims since paid. Admins see everyone, heads their own departments' claims.
 */
const expenseReport = async (user, range) => {
    const filter = { spentOn: { $gte: istDayKey(range.from), $lte: istDayKey(range.to) }, status: { $ne: "withdrawn" } };
    if (user.role !== "admin") filter.department = { $in: headedDepartmentIds(user) };
    const claims = await Expense.find(filter).populate("claimant", "name").populate("department", "name").lean();
    const money = (n) => Math.round(n * 100) / 100;
    const byPerson = new Map();
    for (const c of claims) {
        const key = String(c.claimant?._id || c.claimant);
        const row = byPerson.get(key) || { id: key, name: c.claimant?.name || "Unknown", departments: new Set(), claims: 0, claimed: 0, pending: 0, approved: 0, paid: 0, rejected: 0, owed: 0 };
        row.claims += 1;
        row.claimed += c.amount;
        if (c.department?.name) row.departments.add(c.department.name);
        if (c.status === "pending") row.pending += c.amount;
        if (c.status === "rejected") row.rejected += c.amount;
        if (c.status === "approved" || c.status === "paid") row.approved += c.amount;
        if (c.status === "paid") row.paid += c.amount;
        if (c.status === "approved") row.owed += c.amount;
        byPerson.set(key, row);
    }
    const KEYS = ["claimed", "pending", "approved", "paid", "owed", "rejected"];
    const rows = [...byPerson.values()]
        .map((r) => ({ ...r, departments: [...r.departments].join(", "), ...Object.fromEntries(KEYS.map((k) => [k, money(r[k])])) }))
        .sort((a, b) => b.claimed - a.claimed || a.name.localeCompare(b.name));
    const sum = (key) => money(rows.reduce((n, r) => n + r[key], 0));
    return {
        title: "Expense claims",
        note: "By the day the money was spent. Approved includes paid; Owed = approved but not yet paid. Withdrawn claims are left out.",
        columns: [
            { key: "name", header: "Person", width: 24 },
            { key: "departments", header: "Department", width: 20 },
            { key: "claims", header: "Claims", width: 8 },
            { key: "claimed", header: "Claimed (₹)", width: 13 },
            { key: "pending", header: "Pending (₹)", width: 13 },
            { key: "approved", header: "Approved (₹)", width: 13 },
            { key: "paid", header: "Paid (₹)", width: 12 },
            { key: "owed", header: "Owed (₹)", width: 12 },
            { key: "rejected", header: "Rejected (₹)", width: 13 },
        ],
        rows,
        totals: { name: "Total", departments: "", claims: rows.reduce((n, r) => n + r.claims, 0), ...Object.fromEntries(KEYS.map((k) => [k, sum(k)])) },
    };
};

// Where work gets stuck: per step, how often it ran, how long it took against its limit, and what is waiting now.
const processReport = async (user, range) => {
    const scope = user.role === "admin" ? {} : { $or: [{ department: { $in: headedDepartmentIds(user) } }, { startedBy: user._id }] };
    const runs = await ProcessRun.find({ ...scope, $and: [{ $or: [{ status: "running" }, { createdAt: { $lte: range.to }, completedAt: { $gte: range.from } }, { createdAt: { $gte: range.from, $lte: range.to } }] }] })
        .select("templateName status steps.key steps.def.name steps.def.dueHours steps.state steps.activatedAt steps.completedAt steps.dueAt").lean();
    const now = new Date();
    const buckets = new Map();
    for (const run of runs) {
        for (const step of run.steps) {
            if (!step.activatedAt) continue;
            const key = `${run.templateName}\u0000${step.key}`;
            const b = buckets.get(key) || { name: run.templateName, step: step.def.name, limitHours: step.def.dueHours, done: 0, late: 0, hours: 0, openNow: 0, overdueNow: 0 };
            buckets.set(key, b);
            if (step.state === "done" && inRange(step.completedAt, range)) {
                b.done += 1;
                b.hours += (step.completedAt - step.activatedAt) / HOUR;
                if (step.completedAt > step.dueAt) b.late += 1;
            } else if (step.state === "active" && run.status === "running") {
                b.openNow += 1;
                if (step.dueAt < now) b.overdueNow += 1;
            }
        }
    }
    const round = (n) => Math.round(n * 10) / 10;
    const rows = [...buckets.values()].sort((a, b) => a.name.localeCompare(b.name))
        .map(({ hours, ...b }) => ({ ...b, avgHours: b.done ? round(hours / b.done) : null }));
    const sum = (key) => rows.reduce((n, r) => n + r[key], 0);
    return {
        title: "Process report",
        columns: [
            { key: "name", header: "Process", width: 28 },
            { key: "step", header: "Step", width: 28 },
            { key: "done", header: "Finished", width: 10 },
            { key: "avgHours", header: "Average hours", width: 14 },
            { key: "limitHours", header: "Time limit (hours)", width: 18 },
            { key: "late", header: "Finished late", width: 14 },
            { key: "openNow", header: "Waiting now", width: 12 },
            { key: "overdueNow", header: "Overdue now", width: 12 },
        ],
        rows,
        totals: { name: "Total", done: sum("done"), late: sum("late"), openNow: sum("openNow"), overdueNow: sum("overdueNow") },
    };
};

const REPORTS = { processes: processReport, tasks: taskReport, employees: employeeReport, departments: departmentReport, projects: projectReport, sales: salesReport, resources: resourceReport, expenses: expenseReport };

// GET /api/reports/:kind?from=&to=&tzOffset=&format=csv|xlsx   (admin / head; route-gated)
const getReport = async (req, res) => {
    try {
        const build = REPORTS[req.params.kind];
        if (!build) return res.status(404).json({ message: `Unknown report. Choose one of: ${Object.keys(REPORTS).join(", ")}` });

        const tzOffset = IST_OFFSET; // always IST, whatever the browser says
        const range = parseRange(req.query, tzOffset);
        if (range.error) return res.status(400).json({ message: range.error });
        range.tzOffset = tzOffset;

        const report = await build(req.user, range, dayBounds(tzOffset), req.query);
        if (report.error) return res.status(400).json({ message: report.error });
        if (req.query.format === "xlsx") {
            // If the manager had "Explain this report" written for this view today, the file carries the same words.
            const { cachedText } = require('../utils/ai.js');
            const { reportKey } = require('./ai.controller.js');
            report.summary = await cachedText(reportKey(req.user, req.params.kind, range));
        }
        if (req.query.format === "csv" || req.query.format === "xlsx") return sendReport(res, report, req.query.format);

        res.json({
            kind: req.params.kind,
            range: { from: range.from, to: range.to },
            ...report,
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// ---------------------------------------------------------------------------------------------
// Team performance: the admin's one-screen view of what the office did over a range of days.
// ---------------------------------------------------------------------------------------------
const FEED_LIMIT = 200;

/**
 * GET /api/reports/performance?from=&to=&tzOffset=  (admin only; route-gated)
 * "Missed" = due inside the range (and before today) but not finished by the end of its due day.
 * A completed lead follow-up only counts as completed once its lead is Won or Lost, as on the dashboard.
 * ponytail: activity and comments are unwound from every task touched in the range - fine for an office's
 * volume; move to a separate events collection if this page ever gets slow.
 */
const getPerformance = async (req, res) => {
    try {
        const tzOffset = parseInt(req.query.tzOffset, 10) || 0;
        const range = parseRange(req.query, tzOffset);
        if (range.error) return res.status(400).json({ message: range.error });
        range.tzOffset = tzOffset;
        const today = dayBounds(tzOffset);
        const { from, to } = range;

        const openLeads = await Lead.find({ stage: { $nin: Lead.CLOSED_STAGES } }).distinct("_id");
        const missedBefore = new Date(Math.min(to.getTime() + 1, today.start.getTime()));
        const inR = (field) => ({ $and: [{ $gte: [field, from] }, { $lte: [field, to] }] });
        const cond = (c) => ({ $sum: { $cond: [c, 1, 0] } });
        const hasDue = { $ne: ["$dueDate", null] };
        const counts = { $not: [{ $in: ["$lead", openLeads] }] };
        const doneInR = { $and: [{ $eq: ["$status", "Completed"] }, inR("$completedAt"), counts] };
        const finishedOnTime = { $and: [{ $eq: ["$status", "Completed"] }, { $lte: ["$completedAt", { $add: ["$dueDate", DAY] }] }] };
        const missed = { $and: [hasDue, { $gte: ["$dueDate", from] }, { $lt: ["$dueDate", missedBefore] }, { $ne: ["$status", "Cancelled"] }, { $not: [finishedOnTime] }] };
        const closedAs = (stage) => ({ $and: [{ $eq: ["$stage", stage] }, inR("$closedAt")] });

        const [people, perTask, perActivity, perComment, perLead, trendReport, created, completed, missedTotal, overdueNow, taskFeed, leadFeed, daily] = await Promise.all([
            User.find({ role: { $ne: "admin" } }).select("name email role memberships").populate("memberships.department", "name").sort({ name: 1 }).limit(500).lean(),
            Task.aggregate([
                { $unwind: "$assignedTo" },
                { $group: {
                    _id: "$assignedTo",
                    newTasks: cond(inR("$createdAt")),
                    completed: cond(doneInR),
                    onTime: cond({ $and: [doneInR, hasDue, { $lte: ["$completedAt", { $add: ["$dueDate", DAY] }] }] }),
                    late: cond({ $and: [doneInR, hasDue, { $gt: ["$completedAt", { $add: ["$dueDate", DAY] }] }] }),
                    missed: cond(missed),
                    overdue: cond({ $and: [{ $not: [{ $in: ["$status", CLOSED] }] }, hasDue, { $lt: ["$dueDate", today.start] }] }),
                } },
            ]),
            Task.aggregate([
                { $match: { "activity.at": { $gte: from, $lte: to } } },
                { $unwind: "$activity" },
                { $match: { "activity.at": { $gte: from, $lte: to } } },
                { $group: { _id: "$activity.user", actions: { $sum: 1 }, lastAt: { $max: "$activity.at" } } },
            ]),
            Task.aggregate([
                { $match: { "comments.createdAt": { $gte: from, $lte: to } } },
                { $unwind: "$comments" },
                { $match: { "comments.createdAt": { $gte: from, $lte: to } } },
                { $group: { _id: "$comments.user", comments: { $sum: 1 }, lastAt: { $max: "$comments.createdAt" } } },
            ]),
            Lead.aggregate([
                { $group: {
                    _id: "$owner",
                    leadsNew: cond(inR("$createdAt")),
                    won: cond(closedAs("Won")),
                    lost: cond(closedAs("Lost")),
                    wonValue: { $sum: { $cond: [closedAs("Won"), "$value", 0] } },
                } },
            ]),
            taskReport(req.user, range, today),
            Task.countDocuments({ createdAt: { $gte: from, $lte: to } }),
            Task.countDocuments({ status: "Completed", completedAt: { $gte: from, $lte: to }, lead: { $nin: openLeads } }),
            Task.countDocuments({ $expr: missed }),
            Task.countDocuments({ status: OPEN, dueDate: { $lt: today.start } }),
            Task.aggregate([
                { $match: { "activity.at": { $gte: from, $lte: to } } },
                { $unwind: "$activity" },
                { $match: { "activity.at": { $gte: from, $lte: to } } },
                { $sort: { "activity.at": -1 } },
                { $limit: FEED_LIMIT },
                { $project: { _id: 0, task: "$_id", title: 1, user: "$activity.user", type: "$activity.type", text: "$activity.text", at: "$activity.at" } },
            ]),
            Lead.aggregate([
                { $match: { "history.at": { $gte: from, $lte: to } } },
                { $unwind: "$history" },
                { $match: { "history.at": { $gte: from, $lte: to } } },
                { $sort: { "history.at": -1 } },
                { $limit: FEED_LIMIT },
                { $project: { _id: 0, lead: "$_id", title: "$company", user: "$history.by", type: "lead", text: "$history.text", at: "$history.at" } },
            ]),
            // Completed per person per IST day, for the person-by-day view.
            Task.aggregate([
                { $match: { status: "Completed", completedAt: { $gte: from, $lte: to }, lead: { $nin: openLeads } } },
                { $unwind: "$assignedTo" },
                { $group: { _id: { user: "$assignedTo", date: { $dateToString: { format: "%Y-%m-%d", date: "$completedAt", timezone: "Asia/Kolkata" } } }, completed: { $sum: 1 } } },
            ]),
        ]);

        const byId = (list) => new Map(list.map((r) => [String(r._id), r]));
        const tasks = byId(perTask), acts = byId(perActivity), comments = byId(perComment), leads = byId(perLead);
        const employees = people.map((p) => {
            const id = String(p._id);
            const t = tasks.get(id) || {}, a = acts.get(id) || {}, c = comments.get(id) || {}, l = leads.get(id) || {};
            const lastAt = [a.lastAt, c.lastAt].filter(Boolean).sort((x, y) => y - x)[0] || null;
            return {
                _id: p._id, name: p.name, email: p.email, role: p.role,
                departments: (p.memberships || []).map((m) => m.department?.name).filter(Boolean),
                newTasks: t.newTasks || 0, completed: t.completed || 0, onTime: t.onTime || 0, late: t.late || 0,
                missed: t.missed || 0, overdue: t.overdue || 0,
                actions: a.actions || 0, comments: c.comments || 0, lastAt,
                leadsNew: l.leadsNew || 0, won: l.won || 0, lost: l.lost || 0, wonValue: l.wonValue || 0,
            };
        });

        // Both feeds share one shape; the page adds the actor's name unless the line already carries it ("Lead created by Ravi").
        const names = new Map((await User.find({ _id: { $in: [...taskFeed, ...leadFeed].map((e) => e.user).filter(Boolean) } }).select("name").lean()).map((u) => [String(u._id), u.name]));
        const feed = [...taskFeed, ...leadFeed]
            .sort((a, b) => b.at - a.at).slice(0, FEED_LIMIT)
            .map((e) => ({ ...e, name: names.get(String(e.user)) || "Someone" }));

        const sum = (key) => employees.reduce((n, e) => n + e[key], 0);
        res.json({
            range: { from, to },
            totals: {
                created, completed, missed: missedTotal, overdueNow,
                onTime: sum("onTime"), late: sum("late"),
                actions: sum("actions"), comments: sum("comments"),
                leadsNew: sum("leadsNew"), won: sum("won"), lost: sum("lost"), wonValue: sum("wonValue"),
                people: employees.length,
                active: employees.filter((e) => e.actions || e.comments || e.completed).length,
            },
            trend: trendReport.trend,
            daily: daily.map((d) => ({ user: d._id.user, date: d._id.date, completed: d.completed })),
            employees,
            feed,
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

module.exports = { exportTasksReport, exportUsersReport, getReport, getPerformance, REPORTS };
