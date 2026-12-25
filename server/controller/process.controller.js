const mongoose = require('mongoose');
const Task = require('../model/task.model.js');
const User = require('../model/user.model.js');
const Department = require('../model/department.model.js');
const ProcessTemplate = require('../model/processTemplate.model.js');
const ProcessRun = require('../model/processRun.model.js');
const engine = require('../utils/processEngine.js');
const flow = require('../utils/processFlow.js');
const draft = require('../utils/processDraft.js');
const ai = require('../utils/ai.js');
const { canAccessTask, headedDepartmentIds } = require('../utils/scope.js');
const { resolveOwnUploads, fileUrl } = require('./file.controller.js');
const { logActivity } = require('../utils/activity.js');

const fail = (res, error) => res.status(500).json({ message: "Server error", error: error.message });
const idStr = (v) => String(v?._id || v || "");
const PEOPLE = "name profileImageUrl";

const findTemplate = (id) => (mongoose.isValidObjectId(id) ? ProcessTemplate.findById(id) : null);

/** Every person and department a template names must exist. */
const checkReferences = async (template) => {
    const people = template.steps.flatMap((s) => [s.assignee, ...s.approvals.map((a) => a.approver)]);
    const users = [...new Set(people.map((p) => p.user).filter(Boolean))];
    const departments = [...new Set([...people.map((p) => p.department), ...template.steps.flatMap((s) => s.approvals.map((a) => a.department))].filter(Boolean))];
    if (await User.countDocuments({ _id: { $in: users } }) !== users.length) return "A person named in a step no longer exists";
    if (await Department.countDocuments({ _id: { $in: departments } }) !== departments.length) return "A department named in a step no longer exists";
    return null;
};

// GET /api/processes/templates - admins see them all, heads the ones they can start.
const listTemplates = async (req, res) => {
    try {
        const filter = req.user.role === "admin" ? {} : { active: true };
        res.json({ templates: await ProcessTemplate.find(filter).sort({ name: 1 }).lean() });
    } catch (error) { fail(res, error); }
};

const getTemplate = async (req, res) => {
    try {
        const template = await findTemplate(req.params.id)?.lean();
        if (!template) return res.status(404).json({ message: "Process not found" });
        res.json(template);
    } catch (error) { fail(res, error); }
};

// POST /templates and PUT /templates/:id (admin)
const saveTemplate = async (req, res) => {
    try {
        const existing = req.params.id ? await findTemplate(req.params.id) : null;
        if (req.params.id && !existing) return res.status(404).json({ message: "Process not found" });
        const { template, error } = flow.cleanTemplate(req.body);
        if (error) return res.status(400).json({ message: error });
        const unknown = await checkReferences(template);
        if (unknown) return res.status(400).json({ message: unknown });
        const saved = existing
            ? await existing.set(template).save()
            : await ProcessTemplate.create({ ...template, createdBy: req.user._id });
        res.status(existing ? 200 : 201).json(saved);
    } catch (error) { fail(res, error); }
};

// POST /draft { description, current? } (admin) - AI writes or changes a design. Nothing is saved here.
const draftTemplate = async (req, res) => {
    try {
        const request = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
        if (!request) return res.status(400).json({ message: "Describe the process first" });
        if (request.length > draft.MAX_DESCRIPTION) return res.status(400).json({ message: `Keep it under ${draft.MAX_DESCRIPTION} characters` });
        const current = Array.isArray(req.body.current?.steps) && req.body.current.steps.some((s) => String(s?.name || '').trim())
            ? req.body.current : null;

        const [people, departments] = await Promise.all([
            User.find({ active: { $ne: false } }).select("name role").sort({ name: 1 }).lean(),
            Department.find().select("name").sort({ name: 1 }).lean(),
        ]);
        const content = [
            `People (name, role): ${JSON.stringify(people.map((p) => [p.name, p.role]))}`,
            `Departments: ${JSON.stringify(departments.map((d) => d.name))}`,
            current
                ? `Current process: ${JSON.stringify(draft.toShape(current, { people, departments }))}\n\nChange wanted:\n${request}`
                : `Process wanted:\n${request}`,
        ].join('\n');

        const answer = await ai.extract({ feature: 'processes', user: req.user, system: draft.SYSTEM, content, schema: draft.SCHEMA, maxTokens: 16000 });
        const { template, notes, error } = draft.fromDraft(answer, { people, departments, current });
        if (error) return res.status(422).json({ message: error });
        res.json({ template, notes });
    } catch (error) {
        if (error instanceof ai.AiUnavailable) return res.json({ unavailable: { reason: error.reason, message: error.message } });
        fail(res, error);
    }
};

// DELETE /templates/:id (admin). Runs keep their own copy of the steps, so they carry on.
const deleteTemplate = async (req, res) => {
    try {
        const template = await findTemplate(req.params.id);
        if (!template) return res.status(404).json({ message: "Process not found" });
        await template.deleteOne();
        res.json({ message: "Process deleted" });
    } catch (error) { fail(res, error); }
};

// POST /templates/:id/start { title, department } (admin, head)
const start = async (req, res) => {
    try {
        const template = await findTemplate(req.params.id)?.lean();
        if (!template || !template.active) return res.status(404).json({ message: "Process not found" });
        const title = String(req.body.title || "").trim().slice(0, 160);
        if (!title) return res.status(400).json({ message: "Say what this is for, such as the customer's name" });
        const department = req.body.department || null;
        if (department && (!mongoose.isValidObjectId(department) || !(await Department.exists({ _id: department })))) {
            return res.status(404).json({ message: "Department not found" });
        }
        if (department && req.user.role !== "admin" && !headedDepartmentIds(req.user).map(idStr).includes(idStr(department))) {
            return res.status(403).json({ message: "You can only start it for a department you head" });
        }
        const run = await engine.startRun(template, req.user, { title, department });
        res.status(201).json({ _id: run._id, message: "Process started" });
    } catch (error) { fail(res, error); }
};

/** Admins, the person who started it, and anyone who can open one of its tasks. */
const canViewRun = async (user, run) => {
    if (user.role === "admin" || idStr(run.startedBy) === idStr(user._id)) return true;
    const tasks = await Task.find({ 'flow.run': run._id }).select("assignedTo flow").lean();
    for (const task of tasks) if (await canAccessTask(user, task)) return true;
    return false;
};

const loadRun = async (req, res) => {
    const run = mongoose.isValidObjectId(req.params.id) ? await ProcessRun.findById(req.params.id) : null;
    if (!run || !(await canViewRun(req.user, run))) {
        res.status(404).json({ message: "Process not found" });
        return null;
    }
    return run;
};

const summary = (run, tasks) => {
    const open = run.steps.filter((s) => s.state === 'active').map((s) => {
        const task = tasks.get(idStr(s.task));
        return {
            name: s.def.name, task: s.task, status: task?.status, dueAt: task?.dueDate || s.dueAt,
            assignees: (task?.assignedTo || []).map((u) => u.name),
        };
    });
    return {
        _id: run._id, title: run.title, templateName: run.templateName, status: run.status,
        createdAt: run.createdAt, completedAt: run.completedAt,
        done: run.steps.filter((s) => s.state === 'done').length,
        total: run.steps.filter((s) => s.state !== 'skipped').length,
        open,
        overdue: open.some((s) => new Date(s.dueAt) < new Date()),
    };
};

const tasksOf = async (runs) => new Map((await Task.find({ 'flow.run': { $in: runs.map((r) => r._id) } })
    .select("status dueDate assignedTo").populate("assignedTo", PEOPLE).lean()).map((t) => [String(t._id), t]));

// GET /api/processes/runs?status=running (admin, head)
const listRuns = async (req, res) => {
    try {
        const filter = {};
        if (req.query.status) {
            if (!['running', 'completed', 'cancelled'].includes(req.query.status)) return res.status(400).json({ message: "Unknown status" });
            filter.status = req.query.status;
        }
        if (req.user.role !== "admin") {
            const departments = headedDepartmentIds(req.user);
            const members = await User.find({ 'memberships.department': { $in: departments } }).distinct("_id");
            const runIds = await Task.find({ 'flow.run': { $exists: true }, assignedTo: { $in: [req.user._id, ...members] } }).distinct("flow.run");
            filter.$or = [{ startedBy: req.user._id }, { department: { $in: departments } }, { _id: { $in: runIds } }];
        }
        const runs = await ProcessRun.find(filter).sort({ createdAt: -1 }).limit(200);
        const tasks = await tasksOf(runs);
        res.json({ runs: runs.map((r) => summary(r, tasks)) });
    } catch (error) { fail(res, error); }
};

const stepView = (step, tasks) => {
    const task = tasks.get(idStr(step.task));
    return {
        key: step.key, name: step.def.name, position: step.def.position, next: step.next, state: step.state,
        fields: step.def.fields || [], values: step.values || {}, taken: step.taken,
        task: task ? step.task : null, taskStatus: task?.status || null,
        assignees: (task?.assignedTo || []).map((u) => u.name),
        activatedAt: step.activatedAt, completedAt: step.completedAt, dueAt: task?.dueDate || step.dueAt,
    };
};

// GET /api/processes/runs/:id - anyone taking part.
const getRun = async (req, res) => {
    try {
        const run = await loadRun(req, res);
        if (!run) return;
        await run.populate([{ path: "startedBy", select: "name" }, { path: "department", select: "name" }]);
        const tasks = await tasksOf([run]);
        res.json({
            ...summary(run, tasks),
            startedBy: run.startedBy?.name || "",
            department: run.department?.name || "",
            canCancel: run.status === 'running' && (req.user.role === "admin" || idStr(run.startedBy) === idStr(req.user._id)),
            steps: run.steps.map((s) => stepView(s, tasks)),
        });
    } catch (error) { fail(res, error); }
};

// POST /api/processes/runs/:id/cancel - admin or whoever started it.
const cancel = async (req, res) => {
    try {
        const run = await loadRun(req, res);
        if (!run) return;
        if (req.user.role !== "admin" && idStr(run.startedBy) !== idStr(req.user._id)) {
            return res.status(403).json({ message: "Only an admin or the person who started it can cancel a process" });
        }
        if (!await engine.cancelRun(run, req.user)) return res.status(409).json({ message: "This process is not running" });
        res.json({ message: "Process cancelled" });
    } catch (error) { fail(res, error); }
};

const loadStep = async (req, res) => {
    const task = mongoose.isValidObjectId(req.params.taskId) ? await Task.findById(req.params.taskId) : null;
    if (!task || !task.flow?.run || !(await canAccessTask(req.user, task))) {
        res.status(404).json({ message: "Step not found" });
        return null;
    }
    const run = await ProcessRun.findById(task.flow.run);
    const step = run?.steps.find((s) => s.key === task.flow.step);
    if (!step) {
        res.status(404).json({ message: "Step not found" });
        return null;
    }
    // Approvers look; the people on the task (and whoever manages them) fill in.
    const approverOnly = req.user.role !== "admin" && (task.flow.approvers || []).map(idStr).includes(idStr(req.user._id))
        && !(await canAccessTask(req.user, { assignedTo: task.assignedTo }));
    const canEdit = run.status === 'running' && !approverOnly && !["Completed", "Cancelled", "In Review"].includes(task.status);
    return { task, run, step, canEdit };
};

const stepForm = async ({ run, step, task, canEdit }) => {
    const approvers = task.status === "In Review"
        ? (await User.find({ _id: { $in: task.flow.approvers } }).select("name").lean()).map((u) => u.name)
        : [];
    return {
        run: { _id: run._id, title: run.title, templateName: run.templateName, status: run.status },
        fields: step.def.fields || [],
        values: step.values || {},
        canEdit,
        approvers,
        // What the steps before this one recorded, so nobody has to ask again.
        earlier: run.steps.filter((s) => s.state === 'done' && s.key !== step.key)
            .map((s) => ({ name: s.def.name, fields: s.def.fields || [], values: s.values || {} }))
            .filter((s) => s.fields.some((f) => s.values[f.key] !== undefined && s.values[f.key] !== "")),
    };
};

// GET /api/processes/steps/:taskId
const getStep = async (req, res) => {
    try {
        const found = await loadStep(req, res);
        if (found) res.json(await stepForm(found));
    } catch (error) { fail(res, error); }
};

// PUT /api/processes/steps/:taskId { values } - file fields take [url] of files already uploaded.
const saveStep = async (req, res) => {
    try {
        const found = await loadStep(req, res);
        if (!found) return;
        const { task, run, step, canEdit } = found;
        if (!canEdit) return res.status(409).json({ message: "This step can no longer be changed" });
        const input = req.body.values && typeof req.body.values === 'object' ? req.body.values : {};
        const { values, error } = flow.cleanValues(step.def, input);
        if (error) return res.status(400).json({ message: error });

        for (const field of (step.def.fields || []).filter((f) => f.type === 'file' && f.key in input)) {
            const wanted = [...new Set((Array.isArray(input[field.key]) ? input[field.key] : []).map((v) => String(v?.url || v)))];
            if (wanted.length > flow.MAX_FILES) return res.status(400).json({ message: `${field.label}: up to ${flow.MAX_FILES} files` });
            const kept = new Map((step.values?.[field.key] || []).map((f) => [f.url, f]));
            const added = wanted.filter((url) => !kept.has(url));
            if (added.length) {
                const uploads = await resolveOwnUploads(req.user, added);
                if (uploads.error) return res.status(400).json({ message: uploads.error });
                uploads.files.forEach((f) => kept.set(fileUrl(f), { url: fileUrl(f), name: f.name }));
            }
            values[field.key] = wanted.map((url) => kept.get(url));
        }

        step.values = { ...step.values, ...values };
        step.files = (step.def.fields || []).filter((f) => f.type === 'file').flatMap((f) => (step.values[f.key] || []).map((v) => v.url));
        await run.save();
        logActivity(task, req.user, "updated", "filled in the step form");
        await task.save();
        res.json(await stepForm(found));
    } catch (error) {
        if (error.name === 'VersionError') return res.status(409).json({ message: "The process moved on while you were saving. Reload and try again." });
        fail(res, error);
    }
};

module.exports = { draftTemplate, listTemplates, getTemplate, saveTemplate, deleteTemplate, start, listRuns, getRun, cancel, getStep, saveStep, canViewRun };
