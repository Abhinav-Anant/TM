/**
 * Runs processes. A step is an ordinary task: finishing it (afterStatusChange) calls `advance`, which marks the
 * step done, decides where it leads and creates the next tasks. `advance` works from what the tasks say, so calling
 * it again is harmless, and the reminder scan calls it to repair a run whose hand-off was interrupted.
 */
const mongoose = require('mongoose');
const Task = require('../model/task.model.js');
const User = require('../model/user.model.js');
const ProcessRun = require('../model/processRun.model.js');
const { notify } = require('./notify.js');
const { departmentHeadsOf } = require('./scope.js');
const { formatDateTime } = require('./workTime.js');
const flow = require('./processFlow.js');

const HOUR = 60 * 60 * 1000;
const ACTIVE = { active: { $ne: false } };
const ids = (users) => users.map((u) => String(u._id));

const admins = async () => ids(await User.find({ ...ACTIVE, role: "admin" }).select("_id").lean());
const headsOf = async (department) => (department
    ? ids(await User.find({ ...ACTIVE, memberships: { $elemMatch: { department, head: true } } }).select("_id").lean())
    : []);

/** Active user ids for a { type, user, department } choice; empty when nobody fits. */
const peopleFor = async (person, run) => {
    if (person.type === 'admin') return admins();
    if (person.type === 'departmentHead') return headsOf(person.department || run.department);
    const id = person.type === 'starter' ? run.startedBy : person.user;
    return ids(await User.find({ _id: id, ...ACTIVE }).select("_id").setOptions({ withSuperadmin: true }).lean());
};

/** Who gets the step's task: the chosen people, else the run's department head, else the admins. Never nobody. */
const assigneesFor = async (def, run) => {
    for (const find of [() => peopleFor(def.assignee, run), () => headsOf(run.department), admins]) {
        const found = await find();
        if (found.length) return found;
    }
    return [String(run.startedBy)];
};

/** Who must approve this submission, or [] for nobody. Nobody approves their own work, so admins stand in. */
const approversFor = async (run, step, assignees) => {
    const rule = flow.approvalRule(step.def, flow.allValues(run.steps), run.department);
    if (!rule) return [];
    const mine = new Set((assignees || []).map(String));
    const chosen = (await peopleFor(rule.approver, run)).filter((id) => !mine.has(id));
    return chosen.length ? chosen : (await admins()).filter((id) => !mine.has(id));
};

/** Creates the task for a step that has just become active. Safe to repeat: the id was chosen when it did. */
const createStepTask = async (run, step) => {
    const { def } = step;
    const assignedTo = await assigneesFor(def, run);
    const predecessors = run.steps.filter((s) => s.task && s.state === 'done' && s.taken.includes(step.key)).map((s) => s.task);
    try {
        await Task.create({
            _id: step.task,
            title: `${def.name}: ${run.title}`,
            description: def.description,
            category: 'Process',
            priority: def.priority,
            department: run.department,
            dueDate: step.dueAt,
            assignedTo,
            createdBy: [run.startedBy],
            blockedBy: predecessors,
            todoChecklist: (def.checklist || []).map((text) => ({ text })),
            flow: { run: run._id, step: step.key, approvers: [] },
            activity: [{ type: "created", text: `started this step of ${run.templateName}` }],
        });
    } catch (error) {
        if (error.code === 11000) return;
        throw error;
    }
    // No actor: whoever finished the step before still needs to hear that this one is theirs.
    await notify({
        userIds: assignedTo,
        type: "assigned",
        task: step.task,
        title: `Your step: ${def.name}: ${run.title}`,
        message: `"${def.name}" in ${run.templateName} (${run.title}) is ready for you. Finish it by ${formatDateTime(step.dueAt)}.`,
    });
};

const advanceOnce = async (runId) => {
    const run = await ProcessRun.findById(runId);
    if (!run || run.status !== 'running') return run;

    const activeTasks = run.steps.filter((s) => s.state === 'active' && s.task).map((s) => s.task);
    const tasks = new Map((await Task.find({ _id: { $in: activeTasks } }).select("status completedAt").lean())
        .map((t) => [String(t._id), t]));

    for (const step of run.steps) {
        const task = step.state === 'active' ? tasks.get(String(step.task)) : null;
        if (task?.status !== 'Completed') continue;
        step.state = 'done';
        step.completedAt = task.completedAt || new Date();
        step.taken = flow.chooseNext(step, flow.allValues(run.steps));
    }

    const now = new Date();
    for (const step of flow.settle(run.steps)) {
        step.task = new mongoose.Types.ObjectId();
        step.activatedAt = now;
        step.dueAt = new Date(now.getTime() + step.def.dueHours * HOUR);
    }
    const justFinished = flow.finished(run.steps);
    if (justFinished) {
        run.status = 'completed';
        run.completedAt = now;
    }
    if (run.isModified()) await run.save();

    for (const step of run.steps) {
        if (step.state === 'active' && !(await Task.exists({ _id: step.task }))) await createStepTask(run, step);
    }
    if (justFinished) {
        await notify({
            userIds: [run.startedBy],
            type: "completed",
            title: `Process finished: ${run.title}`,
            message: `Every step of ${run.templateName} for "${run.title}" is done.`,
        });
    }
    return run;
};

/** Two parallel steps can finish at the same moment; the loser of the save reads again and carries on. */
const advance = async (runId) => {
    for (let attempt = 0; ; attempt += 1) {
        try {
            return await advanceOnce(runId);
        } catch (error) {
            if (error.name !== 'VersionError' || attempt >= 4) throw error;
        }
    }
};

const startRun = async (template, user, { title, department }) => {
    const run = await ProcessRun.create({
        template: template._id,
        templateName: template.name,
        title,
        department: department || null,
        startedBy: user._id,
        steps: template.steps.map(({ next, ...def }) => ({ key: def.key, def, next })),
    });
    return advance(run._id);
};

const cancelRun = async (run, user) => {
    const claim = await ProcessRun.updateOne({ _id: run._id, status: 'running' }, { $set: { status: 'cancelled', completedAt: new Date() }, $inc: { __v: 1 } });
    if (!claim.modifiedCount) return false;
    const open = await Task.find({ 'flow.run': run._id, status: { $nin: ['Completed', 'Cancelled'] } });
    for (const task of open) {
        task.status = 'Cancelled';
        task.activity.push({ user: user._id, type: "status", text: "cancelled the process" });
        await task.save();
        await notify({
            userIds: task.assignedTo,
            actor: user,
            type: "status",
            task: task._id,
            title: `Cancelled: ${task.title}`,
            message: `${user.name} cancelled the process "${run.title}".`,
        });
    }
    return true;
};

/**
 * Time limits. A step still open past its due time tells the heads of the people on it; still open
 * `escalateHours` later, the admins. Each level is claimed once, whatever the number of app instances.
 * Also repairs any run whose hand-off did not finish.
 */
const scanProcesses = async (now = new Date()) => {
    let sent = 0;
    for (const { _id } of await ProcessRun.find({ status: 'running' }).select("_id").lean()) {
        try {
            const run = await advance(_id);
            const active = run.steps.filter((s) => s.state === 'active');
            const tasks = new Map((await Task.find({ _id: { $in: active.map((s) => s.task) }, status: { $nin: ['Completed', 'Cancelled'] }, dueDate: { $lt: now } })
                .select("title dueDate assignedTo").lean()).map((t) => [String(t._id), t]));
            for (const step of active) {
                const task = tasks.get(String(step.task));
                if (!task) continue;
                const level = step.escalation === 0 ? 1
                    : step.escalation === 1 && now - task.dueDate >= step.def.escalateHours * HOUR ? 2 : 0;
                if (!level) continue;
                const claim = await ProcessRun.updateOne(
                    { _id, steps: { $elemMatch: { key: step.key, escalation: step.escalation } } },
                    { $set: { "steps.$.escalation": level } },
                );
                if (!claim.modifiedCount) continue;
                const assignees = new Set(task.assignedTo.map(String));
                let targets = level === 1 ? (await departmentHeadsOf(task.assignedTo)).map(String).filter((id) => !assignees.has(id)) : [];
                if (!targets.length) targets = await admins();
                await notify({
                    userIds: targets,
                    type: "escalation",
                    task: task._id,
                    title: `Late step: ${task.title}`,
                    message: `"${task.title}" was due ${formatDateTime(task.dueDate)} and is still open.`,
                });
                sent += targets.length;
            }
        } catch (error) {
            console.error(`Process ${_id}:`, error.message);
        }
    }
    return sent;
};

module.exports = { advance, startRun, cancelRun, scanProcesses, approversFor };
