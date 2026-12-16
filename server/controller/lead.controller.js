const mongoose = require('mongoose');
const Lead = require('../model/lead.model.js');
const { OPEN } = require('../utils/taskStatus.js');
const Task = require('../model/task.model.js');
const Message = require('../model/message.model.js');
const { scopeFor, canAssignLeadTo, leadAssigneeFilter } = require('../utils/scope.js');
const { normalizePhone } = require('../utils/phone.js');
const { notify } = require('../utils/notify.js');
const { escapeRegex } = require('./task.controller.js');
const User = require('../model/user.model.js');
const { resolveProduct } = require('./product.controller.js');
const { formatDateTime, parseRange, IST_OFFSET } = require('../utils/workTime.js');
const { saveFiles, fileUrl } = require('./file.controller.js');

const CLOSED_STAGES = ['Won', 'Lost'];
const ASSIGN_DENIED = "Leads can only be assigned to active people in a department with Leads";
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Every lead owns a next action. Creating one here is what lets lead alerts
 * reuse notify() untouched: the notification hangs off a real task, so the
 * deep link (/user/task-details/:id) already resolves and no new
 * Notification.type value is needed.
 */
const createFollowUp = async ({ lead, actor, dueDate, title }) => {
    // A chosen follow-up is a time to call: remind the owner at that moment.
    const due = dueDate ? new Date(dueDate) : new Date(Date.now() + DAY_MS);
    const task = await Task.create({
        title: title || `Follow up — ${lead.company}`,
        description: `${lead.product} · ${lead.stage}`,
        category: "Sales",
        priority: "Medium",
        dueDate: due,
        ...(dueDate && { reminder: { type: "at_due" }, remindAt: due }),
        assignedTo: [lead.owner],
        createdBy: actor._id,
        lead: lead._id,
    });

    // notify() drops the actor, so a rep logging their own lead is not alerted
    // about their own action.
    await notify({
        userIds: [lead.owner],
        actor,
        type: "assigned",
        task: task._id,
        title: `New lead: ${lead.company}`,
        message: `${actor.name} assigned you ${lead.company} (${lead.product}), next action due ${formatDateTime(task.dueDate)}.`,
    });

    return task;
};

/**
 * Keeps a lead's open work in step with its stage, in both directions.
 *
 * Closing: a Won or Lost deal must stop nagging. Left alone, its outstanding
 * follow-up sits in the owner's Overdue list forever - the same dead work
 * logOutcome already refuses to create.
 *
 * Reopening: a lead coming back off Won or Lost has no live task, so it would
 * go quiet. A fresh follow-up restores the invariant that an owned lead always
 * has a next action.
 */
const syncFollowUps = async ({ lead, actor, wasClosed }) => {
    const isClosed = CLOSED_STAGES.includes(lead.stage);

    if (isClosed) {
        await Task.updateMany(
            { lead: lead._id, status: OPEN },
            { $set: { status: "Completed", completedAt: new Date(), progress: 100 } }
        );
        return null;
    }

    if (wasClosed) return createFollowUp({ lead, actor });
    return null;
};

const createLead = async (req, res) => {
    try {
        const {
            company, contactName, phone, email, source, product, productId, value,
            state, city, industry, notes,
            owner, firstFollowUp, firstTitle,
        } = req.body;

        if (!company || !String(company).trim()) {
            return res.status(400).json({ message: "Company is required" });
        }

        const ownerId = owner || req.user._id;
        if (String(ownerId) !== String(req.user._id)) {
            if (!await canAssignLeadTo(req.user, ownerId)) {
                return res.status(403).json({ message: ASSIGN_DENIED });
            }
        }

        const chosen = await resolveProduct({ productId, product });
        if (!chosen) return res.status(400).json({ message: "Product not found" });

        const lead = await Lead.create({
            company: String(company).trim(),
            contactName, email,
            // An unparseable number degrades reach rather than rejecting the lead,
            // exactly as a user profile behaves.
            phone: normalizePhone(phone),
            source, ...chosen,
            value: Number(value) || 0,
            state, city, industry, notes,
            owner: ownerId,
            history: [{ by: req.user._id, text: `Lead created by ${req.user.name}` }],
        });

        const task = await createFollowUp({ lead, actor: req.user, dueDate: firstFollowUp, title: firstTitle });

        res.status(201).json({ message: "Lead created successfully", lead, task });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * Mongo filter for a lead list. Pure and synchronous so the smoke suite can
 * cover it without a database, matching buildFilters in task.controller.js.
 *
 * `scope` is spread into an $and rather than merged, so a query parameter can
 * never overwrite it. Merging would let a member widen their own scope with
 * ?owner=<someone else>, which is a privilege escalation, and would also stop a
 * head narrowing to one rep. $and is correct for both.
 */
const buildLeadFilters = (scope, query = {}) => {
    const filter = {};
    const { stage, owner, product, productId, source, q } = query;

    const set = (key, value) => {
        if (value && value !== "All" && String(value).trim()) filter[key] = value;
    };
    set("stage", stage);
    set("product", product);
    set("source", source);
    set("owner", owner);
    // ?open=1: still in the pipeline (not Won / Lost), as the pipeline value counts them.
    if (query.open === "1" && !filter.stage) filter.stage = { $nin: CLOSED_STAGES };
    // Any level of the product tree: a lead under Internet › Fibre matches both.
    if (productId && /^[a-f\d]{24}$/i.test(String(productId))) filter.productIds = productId;

    if (q && String(q).trim()) {
        const rx = new RegExp(escapeRegex(String(q).trim()), "i");
        filter.$or = [{ company: rx }, { contactName: rx }];
    }

    if (!Object.keys(scope).length) return filter;
    if (!Object.keys(filter).length) return { ...scope };
    return { $and: [filter, scope] };
};

const listLeads = async (req, res) => {
    try {
        const scope = await scopeFor(req.user, 'owner');
        let filter = buildLeadFilters(scope, req.query);
        // ?from=&to= (IST calendar days): leads CREATED in that range, as the dashboard's who-has-what counts them.
        // &by=closed counts them by the day they were won or lost instead, as the sales report does.
        if (req.query.from || req.query.to) {
            const range = parseRange(req.query, IST_OFFSET);
            if (range.error) return res.status(400).json({ message: range.error });
            const field = req.query.by === "closed" ? "closedAt" : "createdAt";
            filter = { $and: [filter, { [field]: { $gte: range.from, $lte: range.to } }] };
        }

        const leads = await Lead.find(filter)
            .populate("owner", "name email")
            .sort({ createdAt: -1 })
            .lean();

        res.json({ leads, total: leads.length });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * The scope filter is the authorization check. A lead outside the caller's
 * scope returns null and the route answers 404, so an out-of-scope lead is
 * indistinguishable from a missing one.
 */
const findScopedLead = async (req) => {
    const scope = await scopeFor(req.user, 'owner');
    return Lead.findOne({ _id: req.params.id, ...scope });
};

const getLeadById = async (req, res) => {
    try {
        const lead = await Lead.findOne({ _id: req.params.id, ...await scopeFor(req.user, 'owner') })
            .populate("owner", "name email")
            .populate("history.by", "name");
        if (!lead) return res.status(404).json({ message: "Lead not found" });

        const tasks = await Task.find({ lead: lead._id })
            .populate("assignedTo", "name email")
            .sort({ dueDate: 1 })
            .lean();

        res.json({ lead, tasks });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const updateLead = async (req, res) => {
    try {
        const lead = await findScopedLead(req);
        if (!lead) return res.status(404).json({ message: "Lead not found" });

        const {
            company, contactName, phone, email, source, product, productId, value,
            state, city, industry, notes, owner,
        } = req.body;

        let reassignedTo = null;
        if (owner && String(owner) !== String(lead.owner)) {
            const target = mongoose.isValidObjectId(owner) && await User.findOne({ _id: owner, active: { $ne: false } }).select("name");
            if (!target) return res.status(400).json({ message: "That person does not exist or has been deactivated" });
            if (!await canAssignLeadTo(req.user, owner)) {
                return res.status(403).json({ message: ASSIGN_DENIED });
            }
            lead.owner = owner;
            lead.history.push({ by: req.user._id, text: `Reassigned to ${target.name} by ${req.user.name}` });
            reassignedTo = owner;
        }

        if (company !== undefined) lead.company = String(company).trim();
        if (contactName !== undefined) lead.contactName = contactName;
        if (phone !== undefined) lead.phone = normalizePhone(phone);
        if (email !== undefined) lead.email = email;
        if (source !== undefined) lead.source = source;
        if (product !== undefined || productId !== undefined) {
            const chosen = await resolveProduct({ productId, product });
            if (!chosen) return res.status(400).json({ message: "Product not found" });
            Object.assign(lead, chosen);
        }
        if (value !== undefined) lead.value = Number(value) || 0;
        if (state !== undefined) lead.state = state;
        if (city !== undefined) lead.city = city;
        if (industry !== undefined) lead.industry = industry;
        if (notes !== undefined) lead.notes = notes;
        const FIELDS = ["company", "contactName", "phone", "email", "source", "product", "value", "state", "city", "industry", "notes"];
        if (FIELDS.some((field) => req.body[field] !== undefined)) {
            lead.history.push({ by: req.user._id, text: `Edited by ${req.user.name}` });
        }
        // `stage` is deliberately absent: it moves only through PUT /:id/stage,
        // which is what guarantees every stage change appends history.

        await lead.save();

        if (reassignedTo) {
            // The open follow-ups travel with the lead - left on the old owner,
            // the new one would have a lead with no next action in their list.
            const open = await Task.find({ lead: lead._id, status: OPEN });
            await Task.updateMany({ lead: lead._id, status: OPEN }, { $set: { assignedTo: [reassignedTo] } });
            await notify({
                userIds: [reassignedTo],
                actor: req.user,
                type: "assigned",
                task: open[0]?._id,
                title: `Lead assigned: ${lead.company}`,
                message: `${req.user.name} assigned you ${lead.company} (${lead.product}).`,
            });
        }

        res.json({ message: "Lead updated successfully", lead });
    } catch (error) {
        // Blank company, unknown source/product: the schema refuses it, and that is the caller's mistake.
        if (error.name === "ValidationError") {
            return res.status(400).json({ message: Object.values(error.errors).map((e) => e.message).join(", ") });
        }
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const updateLeadStage = async (req, res) => {
    try {
        const { stage, note, lostReason } = req.body;

        const allowed = Lead.schema.path('stage').enumValues;
        if (!allowed.includes(stage)) {
            return res.status(400).json({ message: `stage must be one of: ${allowed.join(", ")}` });
        }

        const lead = await findScopedLead(req);
        if (!lead) return res.status(404).json({ message: "Lead not found" });

        const from = lead.stage;
        const wasClosed = CLOSED_STAGES.includes(from);
        lead.stage = stage;
        // Any stage may move to any other: the pipeline is a label, not a state
        // machine. Reps skip Demo, and a deal legitimately comes back from Lost.
        lead.closedAt = CLOSED_STAGES.includes(stage) ? new Date() : null;
        if (stage === "Lost" && lostReason !== undefined) lead.lostReason = lostReason;

        lead.history.push({
            by: req.user._id,
            text: note ? `${from} → ${stage} — ${note}` : `${from} → ${stage}`,
        });

        await lead.save();
        const nextTask = await syncFollowUps({ lead, actor: req.user, wasClosed });

        res.json({ message: "Stage updated successfully", lead, nextTask });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const getPipeline = async (req, res) => {
    try {
        const scope = await scopeFor(req.user, 'owner');
        const stageNames = Lead.schema.path('stage').enumValues;
        const openStages = stageNames.filter((s) => !CLOSED_STAGES.includes(s));

        const grouped = await Lead.aggregate([
            { $match: scope },
            { $group: { _id: "$stage", count: { $sum: 1 }, value: { $sum: "$value" } } },
        ]);
        const byStage = Object.fromEntries(grouped.map((g) => [g._id, g]));

        // Every stage, always, in pipeline order - a funnel that drops its empty
        // columns reshuffles itself as data changes and is unreadable.
        const stages = stageNames.map((stage) => ({
            stage,
            count: byStage[stage]?.count || 0,
            value: byStage[stage]?.value || 0,
        }));

        const totals = {
            leads: stages.reduce((n, s) => n + s.count, 0),
            pipelineValue: stages
                .filter((s) => openStages.includes(s.stage))
                .reduce((n, s) => n + s.value, 0),
            wonValue: byStage.Won?.value || 0,
            wonCount: byStage.Won?.count || 0,
        };

        const payload = { stages, totals };

        // The management table. A member has nobody to compare against.
        if (req.user.role !== "member") {
            const perOwner = await Lead.aggregate([
                { $match: scope },
                {
                    $group: {
                        _id: "$owner",
                        leads: { $sum: 1 },
                        pipelineValue: { $sum: { $cond: [{ $in: ["$stage", openStages] }, "$value", 0] } },
                        wonValue: { $sum: { $cond: [{ $eq: ["$stage", "Won"] }, "$value", 0] } },
                    },
                },
                { $sort: { pipelineValue: -1 } },
            ]);

            const owners = await User.find({ _id: { $in: perOwner.map((o) => o._id) } })
                .select("name email").lean();
            const byId = Object.fromEntries(owners.map((u) => [String(u._id), u]));

            payload.owners = perOwner.map((o) => ({
                owner: byId[String(o._id)] || null,
                leads: o.leads,
                pipelineValue: o.pipelineValue,
                wonValue: o.wonValue,
            }));
        }

        res.json(payload);
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const OUTCOMES = ["Interested", "Follow-up required", "Proposal requested", "Not interested", "Wrong number"];

// Only the unambiguous outcomes move the stage. "Interested" and "Follow-up
// required" say nothing about where the deal actually is, so they leave it be.
const OUTCOME_STAGE = {
    "Not interested": "Lost",
    "Wrong number": "Lost",
    "Proposal requested": "Proposal",
};

/** The stage a lead lands on after `outcome` is logged against it. Pure. */
const stageForOutcome = (stage, outcome) => {
    // Logging any touch at all means contact happened.
    const base = stage === "New" ? "Contacted" : stage;
    return OUTCOME_STAGE[outcome] || base;
};

const logOutcome = async (req, res) => {
    try {
        const { taskId, outcome, note, nextFollowUp, nextTitle } = req.body;

        if (!OUTCOMES.includes(outcome)) {
            return res.status(400).json({ message: `outcome must be one of: ${OUTCOMES.join(", ")}` });
        }

        const lead = await findScopedLead(req);
        if (!lead) return res.status(404).json({ message: "Lead not found" });

        let completedTask = null;
        if (taskId) {
            const task = await Task.findById(taskId);
            // A task from a different lead would let one lead close another's work.
            if (!task || String(task.lead) !== String(lead._id)) {
                return res.status(400).json({ message: "Task does not belong to this lead" });
            }
            task.status = "Completed";
            task.completedAt = new Date();
            task.progress = 100;
            (task.todoChecklist || []).forEach((item) => { item.completed = true; });
            await task.save();
            completedTask = task;
        }

        const wasClosed = CLOSED_STAGES.includes(lead.stage);
        lead.stage = stageForOutcome(lead.stage, outcome);
        lead.closedAt = CLOSED_STAGES.includes(lead.stage) ? new Date() : null;
        // One line, whatever the stage path was: a New lead closed as "Not
        // interested" passes through Contacted without logging it separately.
        lead.history.push({ by: req.user._id, text: note ? `${outcome} — ${note}` : outcome });
        await lead.save();

        // Closing here must also clear any follow-up the caller did not name.
        await syncFollowUps({ lead, actor: req.user, wasClosed });

        // A closed lead gets no successor - dead work does not belong in
        // anyone's Today list. The response says so rather than staying silent.
        let nextTask = null;
        if (!CLOSED_STAGES.includes(lead.stage)) {
            // Closing the last open task without naming a successor would leave an
            // open lead with no next action; fall back to createFollowUp's default date.
            const needsOne = nextFollowUp
                || !(await Task.exists({ lead: lead._id, status: OPEN }));
            if (needsOne) {
                nextTask = await createFollowUp({ lead, actor: req.user, dueDate: nextFollowUp, title: nextTitle });
            }
        }

        res.json({
            message: "Outcome logged",
            lead,
            completedTask,
            nextTask,
            nextSkipped: Boolean(nextFollowUp && !nextTask),
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const deleteLead = async (req, res) => {
    try {
        const lead = await Lead.findByIdAndDelete(req.params.id);
        if (!lead) return res.status(404).json({ message: "Lead not found" });

        // The follow-ups, and the messages on the lead or its follow-ups, have no meaning without it.
        const followUps = await Task.find({ lead: lead._id }).distinct("_id");
        await Message.deleteMany({ $or: [{ lead: lead._id }, { task: { $in: followUps } }] });
        await Task.deleteMany({ lead: lead._id });
        res.json({ message: "Lead deleted successfully" });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// POST /api/leads/:id/proposals (multipart "files") - anyone who can see the lead.
const uploadProposals = async (req, res) => {
    try {
        const lead = await findScopedLead(req);
        if (!lead) return res.status(404).json({ message: "Lead not found" });
        if (!req.files?.length) return res.status(400).json({ message: "No files uploaded" });
        const saved = await saveFiles(req.files, req.user, 'attachment');
        lead.proposals.push(...saved.map((f) => ({ name: f.name, size: f.size, url: fileUrl(f), by: req.user._id })));
        lead.history.push({ by: req.user._id, text: `Proposal uploaded by ${req.user.name}: ${saved.map((f) => f.name).join(", ")}` });
        await lead.save();
        res.json({ lead });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

// GET /api/leads/assignees - the owner picker: everyone the caller may hand a lead to.
const listAssignees = async (req, res) => {
    try {
        const people = await User.find(await leadAssigneeFilter(req.user)).select("name email").sort({ name: 1 }).limit(500).lean();
        res.json(people);
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

module.exports = {
    listAssignees, uploadProposals, createLead, listLeads, getPipeline, getLeadById, updateLead, updateLeadStage, logOutcome, deleteLead,
    createFollowUp, findScopedLead, buildLeadFilters, stageForOutcome,
    OUTCOMES, CLOSED_STAGES,
};
