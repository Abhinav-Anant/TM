/**
 * What the manager chat can look up: tasks, projects, people, departments, leads, bookings, expense claims and
 * acknowledged messages. Scope is the same as on the screens: an admin sees the company, a head the departments
 * they lead. Nothing here writes.
 */
const Task = require("../model/task.model.js");
const User = require("../model/user.model.js");
const Department = require("../model/department.model.js");
const Project = require("../model/project.model.js");
const Lead = require("../model/lead.model.js");
const Booking = require("../model/booking.model.js");
const Resource = require("../model/resource.model.js");
const Expense = require("../model/expense.model.js");
const Message = require("../model/message.model.js");
const { STATUSES, PRIORITIES, OPEN } = require("./taskStatus.js");
const { scopeFor, modulesFor, headedDepartmentIds, departmentMemberIds, idStr } = require("./scope.js");
const { projectScopeFor } = require("./projectScope.js");
const { CATEGORIES } = require("./expense.js");
const { dayBounds, IST_OFFSET, DAY, istDayKey } = require("./workTime.js");
const K = require("./chatKit.js");

const context = async (user) => ({ user, modules: await modulesFor(user), today: dayBounds(IST_OFFSET) });
const home = (user) => (user.role === "admin" ? "/admin" : "/head");
const has = (module) => ({ modules }) => modules.includes(module);
const names = (list) => (list || []).map((p) => p?.name).filter(Boolean).join(", ");

/** People this manager may name: everyone for an admin, their departments' people for a head. */
const peopleFilter = async (user) => (user.role === "admin"
    ? {}
    : { _id: { $in: [user._id, ...await departmentMemberIds(headedDepartmentIds(user))] } });

const findPeople = async (user, name) => {
    const ids = await User.find({ $and: [await peopleFilter(user), { name: K.like(name) }] }).distinct("_id");
    if (!ids.length) throw K.stop(`No person matching "${name}" that this manager can see.`);
    return ids;
};
const findDepartment = async (user, name) => {
    const mine = user.role === "admin" ? {} : { _id: { $in: headedDepartmentIds(user) } };
    const department = await Department.findOne({ ...mine, name: K.like(name) }).lean();
    if (!department) throw K.stop(`No department matching "${name}" that this manager leads or can see.`);
    return department;
};

// ---- tasks ------------------------------------------------------------------------------------------
const TASK_STATUS = ["open", "overdue", "completed", "blocked", "in review", "to do", "in progress", "cancelled", "all"];
const tasks = {
    name: "tasks",
    title: "Tasks",
    description: "Tasks and work items: who is doing what, what is late, blocked or done. Can count by person, status, department, project or priority.",
    input_schema: K.inputs({
        status: TASK_STATUS, assignee: "person's name", department: "department name", project: "project name",
        priority: PRIORITIES, text: "words in the title or description",
        due_from: "YYYY-MM-DD", due_to: "YYYY-MM-DD", completed_from: "YYYY-MM-DD", completed_to: "YYYY-MM-DD",
        created_from: "YYYY-MM-DD", created_to: "YYYY-MM-DD", group_by: ["person", "status", "department", "project", "priority"],
    }),
    run: async (a, { user, today }) => {
        const and = [await scopeFor(user)];
        const searched = [];
        const status = K.oneOf(a.status, TASK_STATUS, "status") || (a.completed_from || a.completed_to ? "completed" : "open");
        if (status === "open") and.push({ status: OPEN });
        else if (status === "overdue") and.push({ status: OPEN, dueDate: { $ne: null, $lt: today.start } });
        else if (status !== "all") and.push({ status: STATUSES.find((s) => s.toLowerCase() === status) });
        searched.push(status === "all" ? "all tasks" : `${status} tasks`);

        const priority = K.oneOf(a.priority, PRIORITIES, "priority");
        if (priority) { and.push({ priority }); searched.push(`${priority.toLowerCase()} priority`); }
        if (a.assignee) { and.push({ assignedTo: { $in: await findPeople(user, a.assignee) } }); searched.push(`assigned to ${a.assignee}`); }
        if (a.department) {
            const department = await findDepartment(user, a.department);
            and.push({ $or: [{ department: department._id }, { assignedTo: { $in: await departmentMemberIds([department._id]) } }] });
            searched.push(department.name);
        }
        if (a.project) {
            const ids = await Project.find({ $and: [projectScopeFor(user), { name: K.like(a.project) }] }).distinct("_id");
            if (!ids.length) throw K.stop(`No project matching "${a.project}".`);
            and.push({ project: { $in: ids } });
            searched.push(`project ${a.project}`);
        }
        if (a.project_id) and.push({ project: a.project_id });
        if (a.text) { and.push({ $or: [{ title: K.like(a.text) }, { description: K.like(a.text) }] }); searched.push(`"${a.text}"`); }
        for (const [field, from, to, words] of [["dueDate", a.due_from, a.due_to, "due"], ["completedAt", a.completed_from, a.completed_to, "completed"], ["createdAt", a.created_from, a.created_to, "created"]]) {
            const at = K.range(from, to);
            if (at) { and.push({ [field]: at }); searched.push(K.spanWords(words, from, to)); }
        }

        const filter = { $and: and };
        const link = `${home(user)}/tasks`;
        const late = (t) => t.dueDate && t.dueDate < today.start && !["Completed", "Cancelled"].includes(t.status);
        if (a.group_by) {
            const by = K.oneOf(a.group_by, ["person", "status", "department", "project", "priority"], "group_by");
            const records = await Task.find(filter).select("status priority assignedTo department project")
                .populate("assignedTo", "name").populate("department", "name").populate("project", "name").limit(K.MAX_SCAN).lean();
            const keys = {
                person: (t) => (t.assignedTo.length ? t.assignedTo.map((p) => p.name) : "Unassigned"),
                status: (t) => t.status,
                priority: (t) => t.priority,
                department: (t) => t.department?.name || "No department",
                project: (t) => t.project?.name || "No project",
            }[by];
            return K.grouped({ records, label: by[0].toUpperCase() + by.slice(1), keys, searched, link, noun: "Tasks" });
        }

        const [total, found, overdue, blocked, review] = await Promise.all([
            Task.countDocuments(filter),
            Task.find(filter).sort({ dueDate: 1, createdAt: 1 }).limit(500).select("title status priority dueDate completedAt assignedTo project")
                .populate("assignedTo", "name").populate("project", "name").lean(),
            Task.countDocuments({ $and: [...and, { status: OPEN, dueDate: { $ne: null, $lt: today.start } }] }),
            Task.countDocuments({ $and: [...and, { status: "Blocked" }] }),
            Task.countDocuments({ $and: [...and, { status: "In Review" }] }),
        ]);
        // Dated tasks first, oldest due date at the top.
        const sorted = [...found.filter((t) => t.dueDate), ...found.filter((t) => !t.dueDate)];
        const rows = sorted.slice(0, K.MAX_ROWS).map((t) => ({
            title: t.title, who: names(t.assignedTo) || "Unassigned", status: t.status, priority: t.priority,
            due: K.day(t.dueDate), done: K.day(t.completedAt), project: t.project?.name || "",
            late: late(t) ? K.plural(Math.ceil((today.start - t.dueDate) / DAY), "day") : "", _link: `/user/task-details/${t._id}`,
        }));
        const oldest = sorted.find(late);
        const summary = [`${K.plural(total, `${status === "all" ? "" : `${status} `}task`)}.`];
        if (overdue && status !== "completed") summary.push(`${overdue} ${overdue === 1 ? "is" : "are"} overdue.${oldest ? ` The oldest is "${oldest.title}", due ${K.day(oldest.dueDate)}.` : ""}`);
        if ((blocked || review) && status === "open") summary.push(`${blocked} blocked and ${review} waiting for review.`);
        return {
            columns: K.columns(["title", "Task"], ["who", "Assigned to"], ["status", "Status"], ["priority", "Priority"], ["due", "Due"],
                ...(status === "completed" ? [["done", "Completed"]] : [["late", "Late by"]]), ["project", "Project"]),
            rows, total, searched, link, summary,
        };
    },
};

const taskDetail = {
    name: "task_detail",
    title: "Task details",
    description: "Everything about particular tasks found by title: description, progress, checklist and latest comments.",
    input_schema: K.inputs({ title: "words from the task title" }),
    run: async (a, { user }) => {
        if (!a.title && !a.id) throw K.stop("Give words from the task title.");
        const filter = { $and: [await scopeFor(user), a.id ? { _id: a.id } : { title: K.like(a.title) }] };
        const found = await Task.find(filter).limit(3).populate("assignedTo", "name").populate("createdBy", "name")
            .populate("comments.user", "name").populate("project", "name").lean();
        const rows = found.map((t) => ({
            title: t.title, status: t.status, who: names(t.assignedTo) || "Unassigned", by: names(t.createdBy), due: K.day(t.dueDate),
            project: t.project?.name || "", progress: `${t.progress || 0}%`,
            checklist: t.todoChecklist?.length ? `${t.todoChecklist.filter((i) => i.completed).length} of ${t.todoChecklist.length} done` : "",
            about: (t.description || "").slice(0, 600),
            comments: (t.comments || []).slice(-3).map((c) => `${c.user?.name || "Someone"} on ${K.day(c.createdAt)}: ${(c.text || "").slice(0, 200)}`).join(" | "),
            _link: `/user/task-details/${t._id}`,
        }));
        const summary = found.slice(0, 1).map((t) => `"${t.title}" is ${t.status}${t.dueDate ? `, due ${K.day(t.dueDate)}` : ""}, assigned to ${names(t.assignedTo) || "nobody"}.`);
        return {
            columns: K.columns(["title", "Task"], ["status", "Status"], ["who", "Assigned to"], ["by", "Created by"], ["due", "Due"], ["project", "Project"],
                ["progress", "Progress"], ["checklist", "Checklist"], ["about", "Description"], ["comments", "Latest comments"]),
            rows, total: rows.length, searched: [`task "${a.title || "on this page"}"`], link: `${home(user)}/tasks`, summary,
        };
    },
};

// ---- projects, people, departments ------------------------------------------------------------------
const projects = {
    name: "projects",
    title: "Projects",
    description: "Projects with status, due date, progress, overdue and blocked task counts.",
    allowed: has("projects"),
    input_schema: K.inputs({ name: "words in the project name", status: Project.PROJECT_STATUSES, department: "department name" }),
    run: async (a, { user }) => {
        const and = [projectScopeFor(user)];
        const searched = ["projects"];
        const status = K.oneOf(a.status, Project.PROJECT_STATUSES, "status");
        if (status) { and.push({ status }); searched.push(status); }
        if (a.name) { and.push({ name: K.like(a.name) }); searched.push(`"${a.name}"`); }
        if (a.id) and.push({ _id: a.id });
        if (a.department) {
            const department = await findDepartment(user, a.department);
            and.push({ department: department._id });
            searched.push(department.name);
        }
        const [total, found] = await Promise.all([
            Project.countDocuments({ $and: and }),
            Project.find({ $and: and }).sort({ dueDate: 1 }).limit(K.MAX_ROWS).populate("manager", "name").populate("department", "name").lean(),
        ]);
        const stats = await require("../controller/project.controller.js").statsFor(found.map((p) => p._id));
        const rows = found.map((p) => {
            const s = stats.get(String(p._id)) || {};
            return {
                name: p.name, status: p.status, due: K.day(p.dueDate), manager: p.manager?.name || "", department: p.department?.name || "",
                progress: `${s.progress || 0}%`, tasks: s.total || 0, overdue: s.overdue || 0, blocked: s.blocked || 0, _link: `/projects/${p._id}`,
            };
        });
        const summary = a.id && rows[0]
            ? [`"${rows[0].name}" is ${rows[0].status}, ${rows[0].progress} done${rows[0].due ? `, due ${rows[0].due}` : ""}.`, `${rows[0].tasks} tasks: ${rows[0].overdue} overdue, ${rows[0].blocked} blocked.`]
            : [`${K.plural(total, `${status ? `${status.toLowerCase()} ` : ""}project`)}.`];
        return {
            columns: K.columns(["name", "Project"], ["status", "Status"], ["due", "Due"], ["manager", "Manager"], ["department", "Department"],
                ["progress", "Progress"], ["tasks", "Tasks"], ["overdue", "Overdue"], ["blocked", "Blocked"]),
            rows, total, searched, link: "/projects", summary,
        };
    },
};

const people = {
    name: "people",
    title: "People",
    description: "Team members: role, departments, phone, email, and how many open and overdue tasks each has.",
    input_schema: K.inputs({ name: "person's name", department: "department name", role: ["admin", "head", "member"] }),
    run: async (a, { user, today }) => {
        const and = [await peopleFilter(user), { active: { $ne: false } }];
        const searched = ["people"];
        if (a.name) { and.push({ name: K.like(a.name) }); searched.push(`"${a.name}"`); }
        if (a.role) { and.push({ role: K.oneOf(a.role, ["admin", "head", "member"], "role") }); searched.push(a.role); }
        if (a.department) {
            const department = await findDepartment(user, a.department);
            and.push({ "memberships.department": department._id });
            searched.push(department.name);
        }
        const found = await User.find({ $and: and }).sort({ name: 1 }).limit(300).select("name role phone email memberships")
            .populate("memberships.department", "name").lean();
        const load = await require("./orgFacts.js").loadFor({ assignedTo: { $in: found.map((p) => p._id) } }, today);
        const all = found.map((p) => ({
            name: p.name, role: p.role, departments: names(p.memberships.map((m) => m.department)),
            open: load.get(idStr(p._id))?.open || 0, overdue: load.get(idStr(p._id))?.overdue || 0, phone: p.phone || "", email: p.email,
        }));
        // Busiest first, so "who has the most work" is answered by the first rows.
        const rows = all.sort((x, y) => y.overdue - x.overdue || y.open - x.open).slice(0, K.MAX_ROWS);
        return {
            columns: K.columns(["name", "Name"], ["role", "Role"], ["departments", "Departments"], ["open", "Open tasks"], ["overdue", "Overdue"],
                ["phone", "Phone", true], ["email", "Email", true]),
            rows, total: all.length, searched, link: `${home(user)}/users`, summary: [`${K.plural(all.length, "person", "people")}.`],
        };
    },
};

const departments = {
    name: "departments",
    title: "Departments",
    description: "Departments, who heads them and how many people are in each.",
    input_schema: K.inputs({}),
    run: async (a, { user }) => {
        const found = await Department.find(user.role === "admin" ? {} : { _id: { $in: headedDepartmentIds(user) } }).sort({ name: 1 }).lean();
        const members = await User.find({ active: { $ne: false }, "memberships.department": { $in: found.map((d) => d._id) } }).select("name memberships").lean();
        const rows = found.map((d) => {
            const inIt = members.filter((p) => p.memberships.some((m) => idStr(m.department) === idStr(d._id)));
            return { name: d.name, heads: names(inIt.filter((p) => p.memberships.some((m) => m.head && idStr(m.department) === idStr(d._id)))), people: inIt.length };
        });
        return {
            columns: K.columns(["name", "Department"], ["heads", "Head"], ["people", "People"]),
            rows: rows.slice(0, K.MAX_ROWS), total: rows.length, searched: ["departments"],
            link: user.role === "admin" ? "/admin/departments" : "/head/users", summary: [`${K.plural(rows.length, "department")}.`],
        };
    },
};

// ---- leads ------------------------------------------------------------------------------------------
const STAGES = Lead.schema.path("stage").enumValues;
const leads = {
    name: "leads",
    title: "Leads",
    description: "Sales leads and customers: stage, owner, value, source, product, last update, won and lost. Can count by stage, owner, source or product.",
    allowed: has("leads"),
    input_schema: K.inputs({
        stage: STAGES, state: ["open", "closed", "all"], owner: "owner's name", source: "lead source", product: "product", text: "company or contact name",
        quiet_days: "number: no update for at least this many days", created_from: "YYYY-MM-DD", created_to: "YYYY-MM-DD",
        closed_from: "YYYY-MM-DD", closed_to: "YYYY-MM-DD", group_by: ["stage", "owner", "source", "product"],
    }),
    run: async (a, { user }) => {
        const and = [await scopeFor(user, "owner")];
        const searched = [];
        const stage = K.oneOf(a.stage, STAGES, "stage");
        const state = K.oneOf(a.state, ["open", "closed", "all"], "state") || (stage || a.closed_from || a.closed_to || a.text || a.id ? "all" : "open");
        if (state !== "all") and.push({ stage: state === "open" ? { $nin: Lead.CLOSED_STAGES } : { $in: Lead.CLOSED_STAGES } });
        searched.push(`${state === "all" ? "all" : state} leads`);
        if (stage) { and.push({ stage }); searched.push(`stage ${stage}`); }
        if (a.owner) { and.push({ owner: { $in: await findPeople(user, a.owner) } }); searched.push(`owned by ${a.owner}`); }
        if (a.source) { and.push({ source: K.like(a.source) }); searched.push(`from ${a.source}`); }
        if (a.product) { and.push({ product: K.like(a.product) }); searched.push(a.product); }
        if (a.text) { and.push({ $or: [{ company: K.like(a.text) }, { contactName: K.like(a.text) }] }); searched.push(`"${a.text}"`); }
        if (a.id) and.push({ _id: a.id });
        const quiet = Math.floor(Number(a.quiet_days));
        if (quiet > 0) { and.push({ updatedAt: { $lt: new Date(Date.now() - quiet * DAY) } }); searched.push(`no update in ${quiet} days`); }
        for (const [field, from, to, words] of [["createdAt", a.created_from, a.created_to, "created"], ["closedAt", a.closed_from, a.closed_to, "closed"]]) {
            const at = K.range(from, to);
            if (at) { and.push({ [field]: at }); searched.push(K.spanWords(words, from, to)); }
        }

        const filter = { $and: and };
        if (a.group_by) {
            const by = K.oneOf(a.group_by, ["stage", "owner", "source", "product"], "group_by");
            const records = await Lead.find(filter).select("stage owner source product value").populate("owner", "name").limit(K.MAX_SCAN).lean();
            const keys = by === "owner" ? (l) => l.owner?.name || "Nobody" : (l) => l[by] || "Not set";
            return K.grouped({ records, label: by[0].toUpperCase() + by.slice(1), keys, amount: (l) => l.value, searched, link: "/sales/leads", noun: "Leads" });
        }
        const [total, found, sums] = await Promise.all([
            Lead.countDocuments(filter),
            Lead.find(filter).sort({ updatedAt: 1 }).limit(K.MAX_ROWS).populate("owner", "name").lean(),
            Lead.find(filter).select("value").limit(K.MAX_SCAN).lean(),
        ]);
        const value = sums.reduce((n, l) => n + (l.value || 0), 0);
        const rows = found.map((l) => ({
            company: l.company, stage: l.stage, owner: l.owner?.name || "", value: l.value ? K.rupees(l.value) : "", source: l.source,
            product: l.product, city: l.city, updated: K.day(l.updatedAt), contact: l.contactName, phone: l.phone || "", email: l.email,
            lost: l.lostReason || "", notes: (l.notes || "").slice(0, 300), _link: `/sales/leads/${l._id}`,
        }));
        return {
            columns: K.columns(["company", "Lead"], ["stage", "Stage"], ["owner", "Owner"], ["value", "Value"], ["updated", "Last update"],
                ["source", "Source"], ["product", "Product"], ["city", "City"], ["contact", "Contact"], ["phone", "Phone", true], ["email", "Email", true],
                ["lost", "Lost because"], ["notes", "Notes"]),
            rows, total, searched, link: "/sales/leads",
            summary: [`${K.plural(total, `${state === "all" ? "" : `${state} `}lead`)}${value ? `, worth ${K.rupees(value)}` : ""}.`],
        };
    },
};

// ---- bookings, expenses, messages ---------------------------------------------------------------------
const bookings = {
    name: "bookings",
    title: "Bookings",
    description: "Bookings of rooms, vehicles and equipment: what is booked, by whom, when, and what is waiting for approval. Defaults to today onwards.",
    input_schema: K.inputs({ from: "YYYY-MM-DD", to: "YYYY-MM-DD", resource: "room, vehicle or equipment name", status: Booking.STATUSES }),
    run: async (a, { today }) => {
        const status = K.oneOf(a.status, Booking.STATUSES, "status");
        const filter = { status: status || { $in: Booking.HOLDS_SLOT } };
        const searched = [status ? `${status} bookings` : "bookings"];
        const from = K.bound(a.from) || today.start;
        filter.end = { $gte: from };
        if (a.to) filter.start = { $lte: K.bound(a.to, true) };
        searched.push(`from ${K.day(from)}${a.to ? ` to ${K.day(K.bound(a.to))}` : ""}`);
        if (a.resource) {
            filter.resource = { $in: await Resource.find({ name: K.like(a.resource) }).distinct("_id") };
            searched.push(a.resource);
        }
        const [total, found] = await Promise.all([
            Booking.countDocuments(filter),
            Booking.find(filter).sort({ start: 1 }).limit(K.MAX_ROWS).populate("resource", "name").populate("bookedBy", "name").lean(),
        ]);
        const time = (d) => d.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
        const rows = found.map((b) => ({
            resource: b.resource?.name || "", who: b.bookedBy?.name || "", date: K.day(b.start), time: `${time(b.start)} to ${time(b.end)}`,
            status: b.status, purpose: b.purpose, _link: "/bookings",
        }));
        return {
            columns: K.columns(["resource", "Booked"], ["who", "By"], ["date", "Date"], ["time", "Time"], ["status", "Status"], ["purpose", "Purpose"]),
            rows, total, searched, link: "/bookings", summary: [`${K.plural(total, "booking")} ${searched[1]}.`],
        };
    },
};

const EXPENSE_GROUPS = ["category", "person", "status", "department"];
const expenses = {
    name: "expenses",
    title: "Expense claims",
    description: "Staff expense claims: amount, category (including fuel and travel), who claimed, approval and payment. Can total by category, person, status or department.",
    input_schema: K.inputs({ status: Expense.STATUSES, category: CATEGORIES, person: "claimant's name", from: "YYYY-MM-DD spent on or after", to: "YYYY-MM-DD spent on or before", group_by: EXPENSE_GROUPS }),
    run: async (a, { user }) => {
        const and = [user.role === "admin" ? {} : { $or: [{ claimant: user._id }, { department: { $in: headedDepartmentIds(user) } }] }];
        const searched = ["expense claims"];
        const status = K.oneOf(a.status, Expense.STATUSES, "status");
        if (status) { and.push({ status }); searched.push(status); }
        const category = K.oneOf(a.category, CATEGORIES, "category");
        if (category) { and.push({ category }); searched.push(category); }
        if (a.person) { and.push({ claimant: { $in: await findPeople(user, a.person) } }); searched.push(`by ${a.person}`); }
        if (a.from || a.to) {
            K.range(a.from, a.to); // validates the dates
            and.push({ spentOn: { ...(a.from && { $gte: a.from }), ...(a.to && { $lte: a.to }) } });
            searched.push(K.spanWords("spent", a.from, a.to));
        }
        const found = await Expense.find({ $and: and }).sort({ spentOn: -1 }).limit(K.MAX_SCAN)
            .populate("claimant", "name").populate("department", "name").lean();
        // Rejected and withdrawn claims are not money spent, unless asked for.
        const records = status ? found : found.filter((e) => !["rejected", "withdrawn"].includes(e.status));
        if (a.group_by) {
            const by = K.oneOf(a.group_by, EXPENSE_GROUPS, "group_by");
            const keys = { category: (e) => e.category, person: (e) => e.claimant?.name || "Someone", status: (e) => e.status, department: (e) => e.department?.name || "No department" }[by];
            return K.grouped({ records, label: by[0].toUpperCase() + by.slice(1), keys, amount: (e) => e.amount, searched, link: "/expenses", noun: "Claims" });
        }
        const sum = records.reduce((n, e) => n + e.amount, 0);
        const rows = records.slice(0, K.MAX_ROWS).map((e) => ({
            date: K.day(`${e.spentOn}T12:00:00+05:30`), who: e.claimant?.name || "", category: e.category, amount: K.rupees(e.amount),
            status: e.status, about: e.description, _link: "/expenses",
        }));
        return {
            columns: K.columns(["date", "Spent on"], ["who", "Claimed by"], ["category", "Category"], ["amount", "Amount"], ["status", "Status"], ["about", "For"]),
            rows, total: records.length, searched, link: "/expenses",
            summary: [`${K.plural(records.length, "claim")}, ${K.rupees(sum)} in all.`],
        };
    },
};

const messages = {
    name: "messages",
    title: "Messages to acknowledge",
    description: "Messages sent to staff that ask for acknowledgement: who has not acknowledged.",
    input_schema: K.inputs({ state: ["waiting", "acknowledged", "all"], person: "recipient's name" }),
    run: async (a, { user }) => {
        const and = [{ requireAck: true }];
        if (user.role !== "admin") {
            const mine = [user._id, ...await departmentMemberIds(headedDepartmentIds(user))];
            and.push({ $or: [{ from: user._id }, { to: { $in: mine } }] });
        }
        const state = K.oneOf(a.state, ["waiting", "acknowledged", "all"], "state") || "waiting";
        if (state !== "all") and.push({ ackAt: state === "waiting" ? null : { $ne: null } });
        if (a.person) and.push({ to: { $in: await findPeople(user, a.person) } });
        const [total, found] = await Promise.all([
            Message.countDocuments({ $and: and }),
            Message.find({ $and: and }).sort({ createdAt: 1 }).limit(K.MAX_ROWS).populate("from", "name").populate("to", "name").lean(),
        ]);
        const rows = found.map((m) => ({ to: m.to?.name || "", from: m.from?.name || "", sent: K.day(m.createdAt), acked: K.day(m.ackAt) }));
        return {
            columns: K.columns(["to", "To"], ["from", "From"], ["sent", "Sent"], ["acked", "Acknowledged"]),
            rows, total, searched: [state === "all" ? "messages" : `messages ${state}`, ...(a.person ? [`to ${a.person}`] : [])],
            link: "/my-work", summary: [`${K.plural(total, "message")}${state === "waiting" ? " waiting to be acknowledged" : ""}.`],
        };
    },
};

const lookups = [tasks, taskDetail, projects, people, departments, leads, bookings, expenses, messages];

// ---- the brief for each page --------------------------------------------------------------------------
const page = (match, title, wanted, suggestions = [], about) => ({ match, title, lookups: wanted, suggestions, about });
const TASK_ASKS = ["Who has the most overdue work?", "What is blocked?", "What was completed this week?"];
const nextWeek = () => istDayKey(new Date(Date.now() + 7 * DAY));
const pages = [
    page(/^\/(admin|head)\/dashboard$/, "Dashboard", () => [["tasks", {}], ["projects", { status: "Active" }]], TASK_ASKS),
    page(/^\/((admin|head)\/tasks|board)$/, "Tasks", () => [["tasks", {}]], TASK_ASKS),
    page(/^\/my-work$/, "My Work", (m, { user }) => [["tasks", { assignee: user.name }], ["messages", {}]], TASK_ASKS),
    page(/^\/user\/task-details\/([a-f0-9]{24})$/, "This task", (m) => [["task_detail", { id: m[1] }]], ["Who else is working on this project?"]),
    page(/^\/projects$/, "Projects", () => [["projects", {}]], ["Which project is most behind?", "Which projects have blocked tasks?"]),
    page(/^\/projects\/([a-f0-9]{24})$/, "This project", (m) => [["projects", { id: m[1] }], ["tasks", { project_id: m[1] }]], ["What is overdue in this project?"]),
    page(/^\/sales$/, "Sales", () => [["leads", {}]], ["Open leads by stage", "Which leads have gone quiet for 10 days?"]),
    page(/^\/sales\/leads$/, "Leads", () => [["leads", {}]], ["Which leads have gone quiet for 10 days?", "Open leads by owner"]),
    page(/^\/sales\/leads\/([a-f0-9]{24})$/, "This lead", (m) => [["leads", { id: m[1] }]], ["What else is this owner working on?"]),
    page(/^\/(bookings|calendar)$/, "Bookings", () => [["bookings", { to: nextWeek() }]], ["What is waiting for approval?"]),
    page(/^\/expenses$/, "Expenses", () => [["expenses", { status: "pending" }]], ["How much was claimed for fuel this month?", "Claims by person"]),
    page(/^\/(reports|analytics)$/, "Reports", () => [["tasks", {}]], TASK_ASKS),
    page(/^\/(admin|head)\/(users|performance)$/, "Team", () => [["people", {}]], ["Who has no open tasks?", "Who has the most overdue work?"]),
    page(/^\/admin\/departments$/, "Departments", () => [["departments", {}]], ["Who heads each department?"]),
];

const appNote = "This company is an internet service provider. Records: tasks, projects, people, departments, sales leads, bookings of rooms and vehicles, expense claims and messages awaiting acknowledgement. It does not record network outages, billing, payments from customers, attendance or leave.";

module.exports = { lookups, pages, context, appNote, findPeople, peopleFilter };
