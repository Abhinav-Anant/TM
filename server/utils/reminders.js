const Task = require('../model/task.model.js');
const { OPEN } = require('./taskStatus.js');
const Notification = require('../model/notification.model.js');
const { notify } = require('./notify.js');
const { departmentHeadsOf } = require('./scope.js');
const { MINUTE: MS_PER_MINUTE, formatDate, istDayKey } = require('./workTime.js');
const { acquireLock } = require('./jobs.js');
const Message = require('../model/message.model.js');
const User = require('../model/user.model.js');
const { refsFor } = require('../controller/message.controller.js');
const Booking = require('../model/booking.model.js');
const { envNumber } = require('./booking.js');
const { formatDateTime } = require('./workTime.js');
const { scanBriefings } = require('./briefing.js');
const Expense = require('../model/expense.model.js');
const { scanDigests } = require('./digest.js');
const { scanProcesses } = require('./processEngine.js');

const MINUTE = 60 * 1000;
const appSettings = require('./appSettings.js');
// Reminder timing is set on the admin Settings page, falling back to the .env (see appSettings.js).
const reminderSettings = () => appSettings.current().reminders;
const INTERVAL_MINUTES = Number(process.env.REMINDER_INTERVAL_MINUTES) || 15;
const DAY = 24 * 60 * MINUTE;

// Bounds each scan to a window rather than "overdue by at least N days forever":
// stops the first scan after deploy from alerting on every long-abandoned task,
// and keeps each scan bounded.
const ESCALATION_WINDOW_DAYS = 7;


/** "due_today" or "due_tomorrow" for a not-yet-overdue task, by IST calendar day. */
const dueEvent = (due, now = new Date()) => {
    return istDayKey(due) <= istDayKey(now) ? "due_today" : "due_tomorrow";
};

/** Finds open tasks that are due soon or already overdue and alerts their assignees once each. */
const scanDeadlines = async () => {
    const now = new Date();
    const soon = new Date(now.getTime() + reminderSettings().windowHours * 60 * MINUTE);

    const tasks = await Task.find({
        status: OPEN,
        dueDate: { $lte: soon },
    }).select("title dueDate assignedTo");

    let sentCount = 0;

    for (const task of tasks) {
        const overdue = task.dueDate < now;
        const type = overdue ? "overdue" : "deadline";

        // One alert of each kind per task per user - no repeat spam on every scan.
        const alreadyAlerted = new Set(
            (await Notification.find({ task: task._id, type }).distinct("user")).map(String)
        );
        const targets = (task.assignedTo || []).filter((id) => !alreadyAlerted.has(String(id)));
        if (targets.length === 0) continue;

        await notify({
            userIds: targets,
            type,
            event: overdue ? "overdue" : dueEvent(task.dueDate, now),
            task: task._id,
            title: overdue ? `Overdue: ${task.title}` : `Due soon: ${task.title}`,
            message: overdue
                ? `"${task.title}" was due on ${formatDate(task.dueDate)} and is still open.`
                : `"${task.title}" is due on ${formatDate(task.dueDate)}.`,
        });
        sentCount += targets.length;
    }

    return sentCount;
};

/**
 * Tasks still open the escalation days (Settings) past their due date go over the
 * assignees' heads: the department heads and the task's creator hear about it,
 * once each per task. The assignees already had their own overdue alert.
 */
const scanEscalations = async (now = new Date()) => {
    const escalateAfterDays = reminderSettings().escalateAfterDays;
    const cutoff = new Date(now.getTime() - escalateAfterDays * DAY);
    const windowStart = new Date(now.getTime() - (escalateAfterDays + ESCALATION_WINDOW_DAYS) * DAY);
    // Process steps escalate on their own time limits (utils/processEngine.js).
    const tasks = await Task.find({ status: OPEN, "flow.run": null, dueDate: { $lt: cutoff, $gte: windowStart } })
        .select("title dueDate assignedTo createdBy");

    let sentCount = 0;

    for (const task of tasks) {
        const alreadyAlerted = new Set(
            (await Notification.find({ task: task._id, type: "escalation" }).distinct("user")).map(String)
        );
        const recipients = [...await departmentHeadsOf(task.assignedTo), ...(task.createdBy || [])].map(String);
        const targets = [...new Set(recipients)].filter((id) => !alreadyAlerted.has(id));
        if (targets.length === 0) continue;

        const days = Math.floor((now - task.dueDate) / DAY);
        await notify({
            userIds: targets,
            type: "escalation",
            task: task._id,
            title: `Escalation: ${task.title}`,
            message: `"${task.title}" is ${days} days overdue (due ${formatDate(task.dueDate)}) and still open.`,
        });
        sentCount += targets.length;
    }

    return sentCount;
};

/**
 * Per-task reminders ("1 hour before" etc). Safe with several app instances running:
 * each task is claimed with a conditional update, and only the instance that wins
 * the claim sends - everyone else sees modifiedCount 0 and skips it.
 */
const scanReminders = async (now = new Date()) => {
    const due = await Task.find({ remindAt: { $lte: now }, reminderSentAt: null, status: OPEN })
        .select("title dueDate assignedTo").limit(500);

    let sent = 0;
    for (const task of due) {
        const claim = await Task.updateOne({ _id: task._id, reminderSentAt: null }, { $set: { reminderSentAt: now } });
        if (!claim.modifiedCount) continue;

        const minutes = Math.round((task.dueDate - now) / MS_PER_MINUTE);
        const when = minutes > 0 ? `is due ${formatDate(task.dueDate)}` : "is due now";
        await notify({
            userIds: task.assignedTo,
            type: "deadline",
            event: dueEvent(task.dueDate, now),
            task: task._id,
            title: `Reminder: ${task.title}`,
            message: `"${task.title}" ${when}.`,
        });
        sent += 1;
    }
    return sent;
};

// How long a message may wait for its acknowledgement before the recipient is nudged, once.

/** Nudge recipients of messages still unacknowledged after the acknowledgement reminder hours (Settings). One reminder per message. */
const scanAckReminders = async (now = new Date()) => {
    const cutoff = new Date(now.getTime() - reminderSettings().ackRemindHours * 60 * MINUTE);
    const due = await Message.find({ requireAck: true, ackAt: null, remindedAt: null, createdAt: { $lte: cutoff } })
        .populate("from", "name").populate("task", "title").populate("lead", "company")
        .limit(500);
    let sent = 0;
    for (const message of due) {
        // Claim first, so two instances (or a slow tick) can never both remind.
        const claim = await Message.updateOne({ _id: message._id, remindedAt: null }, { $set: { remindedAt: now } });
        if (claim.modifiedCount !== 1) continue;
        // The record may have been deleted under it; the message still stands on its own.
        const recipient = await User.findById(message.to).select("role memberships").setOptions({ withSuperadmin: true });
        const where = message.task ? ` on task "${message.task.title}"` : message.lead ? ` on lead ${message.lead.company}` : "";
        await notify({
            userIds: [message.to],
            type: "ack_reminder",
            // Only link the record for someone who can open it; anyone else gets the message alone.
            ...(recipient ? await refsFor(recipient, message) : {}),
            title: `Still waiting: ${message.from?.name || "a colleague"} asked you to acknowledge a message${where}`,
            message: `"${message.text.slice(0, 300)}"`,
        });
        sent += 1;
    }
    return sent;
};

/**
 * Resource bookings, two jobs per scan, each claimed per booking so it happens once:
 *   - a request still pending BOOKING_APPROVAL_HOURS (24) after it was made, or when its start time arrives,
 *     is rejected automatically and the booker told;
 *   - a confirmed booking gets one reminder BOOKING_REMIND_MINUTES (30) before it starts.
 * Read at call time so the e2e suite can shorten them.
 */
const scanBookings = async (now = new Date()) => {
    const approvalHours = envNumber("BOOKING_APPROVAL_HOURS", 24);
    const remindMinutes = envNumber("BOOKING_REMIND_MINUTES", 30);
    const lapsed = await Booking.find({
        status: "pending",
        $or: [{ createdAt: { $lte: new Date(now.getTime() - approvalHours * 60 * MINUTE) } }, { start: { $lte: now } }],
    }).populate("resource", "name").limit(500);
    let rejected = 0;
    for (const booking of lapsed) {
        const late = booking.start <= now ? "its start time arrived" : `${approvalHours} hours passed`;
        const claim = await Booking.updateOne({ _id: booking._id, status: "pending" }, {
            $set: { status: "rejected", autoRejected: true, decidedAt: now, decisionNote: `Not approved in time (${late})` },
        });
        if (claim.modifiedCount !== 1) continue;
        const name = booking.resource?.name || "a resource";
        await notify({
            userIds: [booking.bookedBy],
            type: "booking_rejected",
            booking: booking._id,
            title: `Booking not approved: ${name}`,
            message: `Your request for ${name} ${formatDateTime(booking.start)} to ${formatDateTime(booking.end)} was not approved before ${late}, so it was rejected and the slot is free again.`,
        });
        rejected += 1;
    }

    const soon = await Booking.find({
        status: "approved", reminderSentAt: null, end: { $gt: now },
        start: { $lte: new Date(now.getTime() + remindMinutes * MINUTE) },
    }).populate("resource", "name location").limit(500);
    let reminded = 0;
    for (const booking of soon) {
        const claim = await Booking.updateOne({ _id: booking._id, reminderSentAt: null }, { $set: { reminderSentAt: now } });
        if (claim.modifiedCount !== 1) continue;
        // Already under way (booked on the spot): no point in a "starts soon" alert.
        if (booking.start <= now) continue;
        const name = booking.resource?.name || "your resource";
        const where = booking.resource?.location ? ` (${booking.resource.location})` : "";
        const minutes = Math.max(1, Math.round((booking.start - now) / MINUTE));
        await notify({
            userIds: [booking.bookedBy],
            type: "booking_reminder",
            booking: booking._id,
            title: `Starts in ${minutes} min: ${name}`,
            message: `Your booking of ${name}${where} starts at ${formatDateTime(booking.start)} and runs to ${formatDateTime(booking.end)}. Purpose: "${booking.purpose}".`,
        });
        reminded += 1;
    }
    return { rejected, reminded };
};

/**
 * Expense claims are never rejected for waiting. A claim still pending EXPENSE_REMIND_HOURS (24) after it was filed
 * reminds whoever decides it; one still pending EXPENSE_ESCALATE_HOURS (72) is escalated to the admins, and from then
 * on shows in their "To approve" list. Each is claimed per claim, so it is sent once.
 */
const scanExpenses = async (now = new Date()) => {
    const { approversOf, adminsExcept } = require('../controller/expense.controller.js');
    const remindHours = envNumber("EXPENSE_REMIND_HOURS", 24);
    const escalateHours = envNumber("EXPENSE_ESCALATE_HOURS", 72);
    const amount = (e) => `₹${Number(e.amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
    const what = (e) => `${e.claimant?.name || "Someone"}'s ${amount(e)} ${e.category.toLowerCase()} claim for "${e.description}"`;

    let reminded = 0;
    const due = await Expense.find({ status: "pending", remindedAt: null, createdAt: { $lte: new Date(now.getTime() - remindHours * 60 * MINUTE) } })
        .populate("claimant", "name").limit(500);
    for (const e of due) {
        const claim = await Expense.updateOne({ _id: e._id, status: "pending", remindedAt: null }, { $set: { remindedAt: now } });
        if (claim.modifiedCount !== 1) continue;
        await notify({
            userIds: await approversOf(e),
            type: "expense_reminder",
            expense: e._id,
            title: `Waiting for you: ${amount(e)} expense claim`,
            message: `${what(e)} has been waiting since ${formatDateTime(e.createdAt)}. Please approve or reject it.`,
        });
        reminded += 1;
    }

    let escalated = 0;
    const late = await Expense.find({ status: "pending", escalatedAt: null, createdAt: { $lte: new Date(now.getTime() - escalateHours * 60 * MINUTE) } })
        .populate("claimant", "name").limit(500);
    for (const e of late) {
        const claim = await Expense.updateOne({ _id: e._id, status: "pending", escalatedAt: null }, { $set: { escalatedAt: now } });
        if (claim.modifiedCount !== 1) continue;
        await notify({
            userIds: await adminsExcept(e.claimant?._id || e.claimant),
            type: "expense_escalated",
            expense: e._id,
            title: `Expense claim not decided in ${escalateHours >= 1 ? Math.round(escalateHours) : escalateHours} hours`,
            message: `${what(e)} is still waiting for a decision. You can approve or reject it from Expenses.`,
        });
        escalated += 1;
    }
    return { reminded, escalated };
};

// Every instance ticks, but only the one that wins the shared lock scans. The scans also dedupe on their own
// (notification lookup / per-task claim), so a missed or doubled tick can never double-send.
const startReminders = () => {
    const run = async () => {
        try {
            const lock = await acquireLock("scan", Math.max(1000, INTERVAL_MINUTES * MINUTE * 0.8));
            if (!lock.ok) return;
            await scanDeadlines();
            await scanEscalations();
            await scanProcesses();
            await scanReminders();
            await scanAckReminders();
            await scanBookings();
            await scanExpenses();
            await scanBriefings();
            await scanDigests();
            await require('../editions').current().scan?.();
        } catch (err) {
            console.error("Reminder scan failed:", err.message);
        }
    };
    run();
    const timer = setInterval(run, INTERVAL_MINUTES * MINUTE);
    timer.unref?.();
    console.log(`Deadline reminders active (every ${INTERVAL_MINUTES}m, ${reminderSettings().windowHours}h window)`);
    return timer;
};

module.exports = { startReminders, scanDeadlines, scanEscalations, scanReminders, scanAckReminders, scanBookings, scanExpenses, dueEvent };
