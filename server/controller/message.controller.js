const mongoose = require('mongoose');
const Message = require('../model/message.model.js');
const Task = require('../model/task.model.js');
const Lead = require('../model/lead.model.js');
const User = require('../model/user.model.js');
const { canAccessTask, scopeFor, modulesFor, departmentHeadsOf, idStr } = require('../utils/scope.js');
const { notify } = require('../utils/notify.js');

const PERSON = "name email role profileImageUrl";
const MAX_NOTE = 500;

/**
 * The task or lead a request names, and whether `req.user` may open it.
 * Exactly one of `task` / `lead` must be given. Returns { record, kind } or { status, message }.
 * Out-of-scope leads are a 404 (like GET /api/leads/:id); tasks keep their 403.
 */
const resolveRecord = async (user, { task, lead }) => {
    if (Boolean(task) === Boolean(lead)) return { status: 400, message: "Name exactly one task or lead" };
    const id = String(task || lead);
    if (!mongoose.isValidObjectId(id)) return { status: 404, message: task ? "Task not found" : "Lead not found" };

    if (task) {
        const record = await Task.findById(id).select("title assignedTo lead");
        if (!record) return { status: 404, message: "Task not found" };
        if (!await canAccessTask(user, record)) return { status: 403, message: "Not authorized to open this task" };
        return { record, kind: "task" };
    }
    const record = await mayOpenLead(user, id);
    if (!record) return { status: 404, message: "Lead not found" };
    return { record, kind: "lead" };
};

/** The lead, if `user` may open it: Leads module plus owner scope (the same gates as GET /api/leads/:id). */
const mayOpenLead = async (user, leadId) => {
    if (!(await modulesFor(user)).includes("leads")) return null;
    return Lead.findOne({ _id: leadId, ...await scopeFor(user, "owner") }).select("company owner");
};

/** May `person` open the record a message hangs off? Decides whether they get a link to it or only the message. */
const canOpenRecord = async (person, { task, lead }) => {
    if (task) {
        const record = task.assignedTo ? task : await Task.findById(task._id || task).select("assignedTo");
        return Boolean(record) && canAccessTask(person, record);
    }
    if (lead) return Boolean(await mayOpenLead(person, lead._id || lead));
    return false;
};

/**
 * Everyone active, other than `user`, who can be messaged about the record. Anyone may be messaged;
 * `canOpen` says whether they can also open the record. Those who cannot see only the message itself
 * (with the task's title or the lead's company), never the record or its other messages.
 */
const recipientsFor = async (user, { record, kind }) => {
    const people = await User.find({ _id: { $ne: user._id }, active: { $ne: false } })
        .select("name role memberships profileImageUrl").sort({ name: 1 });
    return Promise.all(people.map(async (person) => ({
        _id: person._id, name: person.name, role: person.role, profileImageUrl: person.profileImageUrl,
        canOpen: kind === "task" ? await canAccessTask(person, record) : Boolean(await mayOpenLead(person, record._id)),
    })));
};

/** Adds `canOpen` (may the caller open the message's task / lead?) to each message, for links. */
const withAccess = async (user, messages) => Promise.all(messages.map(async (message) => ({
    ...message.toObject(),
    canOpen: await canOpenRecord(user, { task: message.task?._id, lead: message.lead?._id }),
})));

/** The record refs a notification to `person` may carry: none if they cannot open it (the link would only 403). */
const refsFor = async (person, message) => {
    if (!await canOpenRecord(person, { task: message.task, lead: message.lead })) return {};
    return message.task ? { task: message.task._id || message.task } : message.lead ? { lead: message.lead._id || message.lead } : {};
};

const populateAll = (query) => query
    .populate("from", PERSON).populate("to", PERSON)
    .populate("task", "title status").populate("lead", "company stage");

const aboutLine = (record, kind) =>
    kind === "task" ? `on task "${record.title}"` : `on lead ${record.company}`;

const recordRef = (kind, record) => (kind === "task" ? { task: record._id } : { lead: record._id });

// GET /api/messages?task=|lead=
const listThread = async (req, res) => {
    try {
        const found = await resolveRecord(req.user, req.query);
        if (found.status) return res.status(found.status).json({ message: found.message });
        const messages = await populateAll(Message.find(recordRef(found.kind, found.record)).sort({ createdAt: 1 }));
        res.json({ messages });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// GET /api/messages/recipients?task=|lead=
const listRecipients = async (req, res) => {
    try {
        const found = await resolveRecord(req.user, req.query);
        if (found.status) return res.status(found.status).json({ message: found.message });
        res.json({ people: await recipientsFor(req.user, found) });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// POST /api/messages { task|lead, to, text, requireAck }
const sendMessage = async (req, res) => {
    try {
        const { task, lead, to } = req.body || {};
        const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
        if (!text) return res.status(400).json({ message: "Message text is required" });
        if (text.length > 2000) return res.status(400).json({ message: "Message is too long (2000 characters max)" });
        if (req.body.requireAck !== undefined && typeof req.body.requireAck !== "boolean") {
            return res.status(400).json({ message: "requireAck must be true or false" });
        }

        const found = await resolveRecord(req.user, { task, lead });
        if (found.status) return res.status(found.status).json({ message: found.message });

        if (!mongoose.isValidObjectId(to) || idStr(to) === idStr(req.user._id)) {
            return res.status(400).json({ message: "Choose someone else to send this to" });
        }
        const recipient = await User.findOne({ _id: to, active: { $ne: false } }).select("role memberships");
        if (!recipient) return res.status(400).json({ message: "Choose an active person to send this to" });

        const requireAck = req.body.requireAck !== false;
        const created = await Message.create({
            ...recordRef(found.kind, found.record), from: req.user._id, to, text, requireAck,
        });

        await notify({
            userIds: [to],
            actor: req.user,
            type: "message",
            ...await refsFor(recipient, created),
            title: requireAck
                ? `${req.user.name} needs your acknowledgement ${aboutLine(found.record, found.kind)}`
                : `Message from ${req.user.name} ${aboutLine(found.record, found.kind)}`,
            message: `${req.user.name}: ${text.slice(0, 300)}`,
        });

        res.status(201).json({ message: await populateAll(Message.findById(created._id)) });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// GET /api/messages/pending - sent to me, waiting for my acknowledgement
const listPending = async (req, res) => {
    try {
        const messages = await populateAll(Message.find({ to: req.user._id, requireAck: true, ackAt: null }).sort({ createdAt: 1 }));
        res.json({ messages: await withAccess(req.user, messages) });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// GET /api/messages/waiting - sent by me, not yet acknowledged
const listWaiting = async (req, res) => {
    try {
        const messages = await populateAll(Message.find({ from: req.user._id, requireAck: true, ackAt: null }).sort({ createdAt: 1 }));
        res.json({ messages: await withAccess(req.user, messages) });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// GET /api/messages/mine?limit= - the latest messages sent to or by me, on any record. The only place someone
// who cannot open a record finds a message about it again once it no longer needs their acknowledgement.
const listMine = async (req, res) => {
    try {
        const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
        const messages = await populateAll(Message.find({ $or: [{ to: req.user._id }, { from: req.user._id }] })
            .sort({ createdAt: -1 }).limit(limit));
        res.json({ messages: await withAccess(req.user, messages) });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// GET /api/messages/counts
const counts = async (req, res) => {
    try {
        const [pending, waiting] = await Promise.all([
            Message.countDocuments({ to: req.user._id, requireAck: true, ackAt: null }),
            Message.countDocuments({ from: req.user._id, requireAck: true, ackAt: null }),
        ]);
        res.json({ pending, waiting });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// POST /api/messages/:id/ack { note }
const acknowledge = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Message not found" });
        const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
        if (note.length > MAX_NOTE) return res.status(400).json({ message: `Reply is too long (${MAX_NOTE} characters max)` });

        const message = await Message.findById(req.params.id);
        if (!message) return res.status(404).json({ message: "Message not found" });
        // Only the recipient - deliberately not re-checking record access, so someone moved off a task
        // can still clear what was asked of them while they were on it.
        if (idStr(message.to) !== idStr(req.user._id)) {
            return res.status(403).json({ message: "Only the person it was sent to can acknowledge it" });
        }
        if (!message.requireAck) return res.status(400).json({ message: "This message does not ask for an acknowledgement" });

        // Claim atomically: two clicks (or two devices) must not both notify the sender.
        const updated = await Message.findOneAndUpdate(
            { _id: message._id, ackAt: null },
            { $set: { ackAt: new Date(), ackNote: note } },
            { new: true }
        );
        if (!updated) return res.status(409).json({ message: "Already acknowledged" });

        const populated = await populateAll(Message.findById(updated._id));
        const where = populated.task ? `on task "${populated.task.title}"` : populated.lead ? `on lead ${populated.lead.company}` : "";
        const sender = await User.findById(updated.from).select("role memberships").setOptions({ withSuperadmin: true });
        await notify({
            userIds: [updated.from],
            actor: req.user,
            type: "acknowledged",
            ...(sender ? await refsFor(sender, populated) : {}),
            title: `${req.user.name} acknowledged your message ${where}`.trim(),
            message: note ? `${req.user.name}: ${note}` : `"${updated.text.slice(0, 200)}"`,
        });

        res.json({ message: (await withAccess(req.user, [populated]))[0] });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

module.exports = { listThread, listRecipients, sendMessage, listPending, listWaiting, listMine, counts, acknowledge, refsFor };
