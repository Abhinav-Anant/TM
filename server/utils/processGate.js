/**
 * What a task that is a process step may and may not do. Used by the task controller wherever a status changes;
 * every function is a no-op for an ordinary task.
 */
const ProcessRun = require('../model/processRun.model.js');
const flow = require('./processFlow.js');

const DONE = ['Completed', 'In Review'];
const isStep = (task) => Boolean(task.flow?.run);

/**
 * Before a step is handed in: the required answers and checklist must be there, and the approval rules decide
 * whether it needs sign-off (set on the task). Returns a message to refuse with, or null.
 */
const submitStep = async (task) => {
    if (!isStep(task)) return null;
    const run = await ProcessRun.findById(task.flow.run);
    const step = run?.steps.find((s) => s.key === task.flow.step);
    if (!step) return null;
    const missing = flow.missingFields(step.def, step.values);
    if (missing.length) return `Fill in the step form first: ${missing.join(", ")}`;
    if (task.todoChecklist.some((item) => !item.completed)) return "Tick every checklist item first";
    const { approversFor } = require('./processEngine.js');
    task.flow.approvers = await approversFor(run, step, task.assignedTo);
    task.requiresReview = task.flow.approvers.length > 0;
    return null;
};

/** Why a hand-set status is refused on a step, or null. */
const refuseStatus = (task, wanted) => {
    if (!isStep(task) || wanted === task.status) return null;
    if (task.status === "Completed") return "This step is finished and the process has moved on, so it cannot be reopened";
    if (wanted === "Cancelled") return "This task is a step of a process. Cancel the whole process instead.";
    return null;
};

/** Ticking boxes never finishes a step or reopens a finished one; that takes "Mark as done". */
const holdStatus = (task, previous) => {
    if (!isStep(task) || task.status === previous) return;
    if (DONE.includes(previous)) task.status = previous;
    else if (DONE.includes(task.status)) task.status = "In Progress";
    task.completedAt = task.status === "Completed" ? task.completedAt || new Date() : null;
};

/** A step of a process still under way cannot be deleted from under it. */
const refuseDelete = async (task) => (isStep(task) && await ProcessRun.exists({ _id: task.flow.run, status: 'running' })
    ? "This task is a step of a running process. Cancel the process first."
    : null);

module.exports = { isStep, submitStep, refuseStatus, holdStatus, refuseDelete };
