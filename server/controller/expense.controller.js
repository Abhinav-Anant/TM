const mongoose = require('mongoose');
const Expense = require('../model/expense.model.js');
const User = require('../model/user.model.js');
const File = require('../model/file.model.js');
const Project = require('../model/project.model.js');
const Department = require('../model/department.model.js');
const { notify } = require('../utils/notify.js');
const { istDayKey } = require('../utils/workTime.js');
const { parseClaim, approvalRoute, CATEGORIES, PAY_METHODS, FILE_URL_RE } = require('../utils/expense.js');
const { saveFiles, fileUrl } = require('./file.controller.js');

const fail = (res, error) => res.status(500).json({ message: "Server error", error: error.message });
const idStr = (v) => String(v?._id || v || "");
const rupees = (n) => `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const receiptAbove = () => {
    const n = Number(process.env.EXPENSE_RECEIPT_ABOVE);
    return Number.isFinite(n) && n >= 0 ? n : 500;
};

const ACTIVE = { active: { $ne: false } };

/** Departments `user` heads, as id strings. */
const headedDepartments = (user) => (user.memberships || []).filter((m) => m.head).map((m) => idStr(m.department));

/** Active heads of a department, as id strings. */
const headsOf = async (departmentId) => (departmentId
    ? (await User.find({ ...ACTIVE, memberships: { $elemMatch: { department: departmentId, head: true } } }).select("_id").lean()).map((u) => String(u._id))
    : []);

const adminsExcept = async (userId) => (await User.find({ ...ACTIVE, role: "admin", _id: { $ne: userId } }).select("_id").lean()).map((u) => String(u._id));

/** Who is asked to decide this claim now: its department's heads on the head route, else the admins. */
const approversOf = async (expense) => {
    const claimant = idStr(expense.claimant);
    if (expense.route === "head") {
        const heads = (await headsOf(idStr(expense.department))).filter((id) => id !== claimant);
        if (heads.length) return heads;
    }
    return adminsExcept(claimant);
};

const isClaimant = (user, e) => idStr(e.claimant) === idStr(user._id);
const headsIt = (user, e) => Boolean(e.department) && headedDepartments(user).includes(idStr(e.department));
const canView = (user, e) => user.role === "admin" || isClaimant(user, e) || headsIt(user, e);
const canDecide = (user, e) => e.status === "pending" && !isClaimant(user, e)
    && (user.role === "admin" || (e.route === "head" && headsIt(user, e)));

const POPULATE = [
    { path: "claimant", select: "name email profileImageUrl" },
    { path: "department", select: "name" },
    { path: "project", select: "name" },
    { path: "decidedBy", select: "name" },
    { path: "payment.paidBy", select: "name" },
];

const present = (user, e) => ({
    ...e,
    canDecide: canDecide(user, e),
    canWithdraw: e.status === "pending" && isClaimant(user, e),
    canPay: e.status === "approved" && user.role === "admin",
});

/** Claims waiting on `user`: admins get the admin route plus anything escalated; heads their departments' head-route claims. */
const approvalsFilter = (user) => {
    const base = { status: "pending", claimant: { $ne: user._id } };
    if (user.role === "admin") return { ...base, $or: [{ route: "admin" }, { escalatedAt: { $ne: null } }] };
    const depts = headedDepartments(user);
    return depts.length ? { ...base, route: "head", department: { $in: depts } } : null;
};

/** What `user` may list under "All claims": everything for admins, their departments for heads. */
const allFilter = (user) => {
    if (user.role === "admin") return {};
    const depts = headedDepartments(user);
    return depts.length ? { department: { $in: depts } } : null;
};

/**
 * GET /api/expenses?view=mine|approvals|all&status=&month=YYYY-MM
 */
const listExpenses = async (req, res) => {
    try {
        const view = req.query.view || "mine";
        let filter;
        if (view === "mine") filter = { claimant: req.user._id };
        else if (view === "approvals") filter = approvalsFilter(req.user) || { _id: null };
        else if (view === "all") {
            filter = allFilter(req.user);
            if (!filter) return res.status(403).json({ message: "Only admins and department heads can see everyone's claims" });
        } else return res.status(400).json({ message: "view must be mine, approvals or all" });

        if (req.query.status) {
            if (!Expense.STATUSES.includes(req.query.status)) return res.status(400).json({ message: `status must be one of ${Expense.STATUSES.join(", ")}` });
            filter = { ...filter, status: req.query.status };
        }
        if (req.query.month) {
            if (!/^\d{4}-\d{2}$/.test(req.query.month)) return res.status(400).json({ message: "month must be YYYY-MM" });
            filter = { ...filter, spentOn: { $regex: `^${req.query.month}-` } };
        }
        const expenses = await Expense.find(filter).sort({ createdAt: -1 }).limit(500).populate(POPULATE).lean();
        res.json({ expenses: expenses.map((e) => present(req.user, e)) });
    } catch (error) {
        fail(res, error);
    }
};

// GET /api/expenses/approval-count - the badge on the Expenses menu item
const approvalCount = async (req, res) => {
    try {
        const filter = approvalsFilter(req.user);
        res.json({ count: filter ? await Expense.countDocuments(filter) : 0 });
    } catch (error) {
        fail(res, error);
    }
};

// GET /api/expenses/options - what the claim form offers: my departments (and who decides there), categories, the receipt rule
const getOptions = async (req, res) => {
    try {
        const memberships = req.user.memberships || [];
        const departments = await Department.find({ _id: { $in: memberships.map((m) => m.department) } }).select("name").lean();
        const others = await adminsExcept(req.user._id);
        const options = [];
        for (const d of departments) {
            const heads = await headsOf(d._id);
            const { route } = approvalRoute({ claimant: req.user, departmentId: d._id, headIds: heads, otherAdminIds: others });
            options.push({ _id: d._id, name: d.name, approvedBy: route === "head" ? "head" : route === "self" ? "self" : "admin" });
        }
        const fallback = approvalRoute({ claimant: req.user, departmentId: null, otherAdminIds: others }).route;
        const preferred = idStr((memberships.find((m) => !m.head) || memberships[0])?.department);
        options.sort((a, b) => (idStr(a._id) === preferred ? -1 : idStr(b._id) === preferred ? 1 : a.name.localeCompare(b.name)));
        res.json({
            departments: options,
            noDepartment: fallback === "self" ? "self" : "admin",
            categories: CATEGORIES,
            payMethods: PAY_METHODS,
            receiptAbove: receiptAbove(),
            today: istDayKey(new Date()),
        });
    } catch (error) {
        fail(res, error);
    }
};

// POST /api/expenses/upload (multipart "files": images / PDF) - the claim form attaches the returned URLs
const uploadReceipts = async (req, res) => {
    try {
        if (!req.files?.length) return res.status(400).json({ message: "No files uploaded" });
        const saved = await saveFiles(req.files, req.user, 'attachment');
        res.json({ files: saved.map((f) => ({ name: f.name, size: f.size, url: fileUrl(f) })) });
    } catch (error) {
        fail(res, error);
    }
};

// POST /api/expenses { spentOn, amount, category, description, receipts?, department?, project? }
const createExpense = async (req, res) => {
    try {
        const claim = parseClaim(req.body, { today: istDayKey(new Date()), receiptAbove: receiptAbove() });
        if (claim.error) return res.status(400).json({ message: claim.error });

        // Only files the claimant uploaded: attaching someone else's would hand it to the approvers.
        if (claim.receipts.length) {
            const ids = claim.receipts.map((u) => FILE_URL_RE.exec(u)[1]);
            const mine = await File.countDocuments({ _id: { $in: ids }, kind: "attachment", uploadedBy: req.user._id });
            if (mine !== ids.length) return res.status(400).json({ message: "Attach only receipts you uploaded" });
        }

        const memberships = req.user.memberships || [];
        let department = null;
        if (claim.department) {
            if (!memberships.some((m) => idStr(m.department) === claim.department)) return res.status(400).json({ message: "Choose one of your own departments" });
            department = claim.department;
        } else if (memberships.length) {
            department = idStr((memberships.find((m) => !m.head) || memberships[0]).department);
        }
        if (claim.project && !(mongoose.isValidObjectId(claim.project) && await Project.exists({ _id: claim.project }))) {
            return res.status(400).json({ message: "Unknown project" });
        }

        const { route, approverIds } = approvalRoute({
            claimant: req.user,
            departmentId: department,
            headIds: await headsOf(department),
            otherAdminIds: await adminsExcept(req.user._id),
        });
        const now = new Date();
        const expense = await Expense.create({
            claimant: req.user._id, department, project: claim.project,
            spentOn: claim.spentOn, amount: claim.amount, category: claim.category,
            description: claim.description, receipts: claim.receipts, route,
            ...(route === "self" ? { status: "approved", decidedBy: req.user._id, decidedAt: now, decisionNote: "Approved automatically: no other admin" } : {}),
        });
        if (approverIds.length) {
            await notify({
                userIds: approverIds,
                actor: req.user,
                type: "expense_submitted",
                expense: expense._id,
                title: `Expense claim: ${rupees(claim.amount)} from ${req.user.name}`,
                message: `${req.user.name} claimed ${rupees(claim.amount)} (${claim.category}) spent on ${claim.spentOn} for "${claim.description}". Please approve or reject it.`,
            });
        }
        const saved = await Expense.findById(expense._id).populate(POPULATE).lean();
        res.status(201).json({ expense: present(req.user, saved) });
    } catch (error) {
        fail(res, error);
    }
};

const load = async (id) => (mongoose.isValidObjectId(id) ? Expense.findById(id).lean() : null);
const reply = async (res, user, id) => res.json({ expense: present(user, await Expense.findById(id).populate(POPULATE).lean()) });
const titleOf = (e) => `${rupees(e.amount)} ${e.category.toLowerCase()} claim`;

const decide = (status) => async (req, res) => {
    try {
        const expense = await load(req.params.id);
        if (!expense || !canView(req.user, expense)) return res.status(404).json({ message: "Claim not found" });
        if (expense.status !== "pending") return res.status(409).json({ message: `This claim is already ${expense.status}` });
        if (!canDecide(req.user, expense)) {
            return res.status(403).json({ message: isClaimant(req.user, expense) ? "You can't decide your own claim" : "Only the department head or an admin can decide this claim" });
        }
        const note = String(req.body?.note ?? "").trim();
        if (note.length > 300) return res.status(400).json({ message: "Keep the note under 300 characters" });
        if (status === "rejected" && !note) return res.status(400).json({ message: "Say why the claim is rejected" });

        // Decided once: a second click, or a second approver at the same moment, loses.
        const updated = await Expense.findOneAndUpdate(
            { _id: expense._id, status: "pending" },
            { $set: { status, decidedBy: req.user._id, decidedAt: new Date(), decisionNote: note } },
            { new: true },
        );
        if (!updated) return res.status(409).json({ message: "This claim was just decided by someone else" });

        await notify({
            userIds: [expense.claimant],
            actor: req.user,
            type: status === "approved" ? "expense_approved" : "expense_rejected",
            expense: expense._id,
            title: `Expense claim ${status}: ${rupees(expense.amount)}`,
            message: `${req.user.name} ${status} your ${titleOf(expense)} for "${expense.description}".`
                + (status === "approved" ? " It will be paid by an admin." : "") + (note ? ` Note: "${note}"` : ""),
        });
        await reply(res, req.user, expense._id);
    } catch (error) {
        fail(res, error);
    }
};

// POST /api/expenses/:id/withdraw - the claimant, while it is pending
const withdrawExpense = async (req, res) => {
    try {
        const expense = await load(req.params.id);
        if (!expense || !canView(req.user, expense)) return res.status(404).json({ message: "Claim not found" });
        if (!isClaimant(req.user, expense)) return res.status(403).json({ message: "Only the person who filed it can withdraw a claim" });
        const updated = await Expense.findOneAndUpdate({ _id: expense._id, status: "pending" }, { $set: { status: "withdrawn", withdrawnAt: new Date() } }, { new: true });
        if (!updated) return res.status(409).json({ message: `This claim is already ${expense.status}` });
        await notify({
            userIds: await approversOf(expense),
            actor: req.user,
            type: "expense_withdrawn",
            expense: expense._id,
            title: `Expense claim withdrawn: ${rupees(expense.amount)}`,
            message: `${req.user.name} withdrew their ${titleOf(expense)} for "${expense.description}". Nothing to decide.`,
        });
        await reply(res, req.user, expense._id);
    } catch (error) {
        fail(res, error);
    }
};

// POST /api/expenses/:id/pay { method, reference?, paidOn? } - admins, approved claims only
const payExpense = async (req, res) => {
    try {
        const expense = await load(req.params.id);
        if (!expense) return res.status(404).json({ message: "Claim not found" });
        if (req.user.role !== "admin") return res.status(403).json({ message: "Only admins mark claims paid" });
        const method = String(req.body?.method ?? "");
        if (!PAY_METHODS.includes(method)) return res.status(400).json({ message: `Payment method must be one of: ${PAY_METHODS.join(", ")}` });
        const reference = String(req.body?.reference ?? "").trim();
        if (reference.length > 100) return res.status(400).json({ message: "Keep the reference under 100 characters" });
        const today = istDayKey(new Date());
        const paidOn = req.body?.paidOn ? String(req.body.paidOn) : today;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > today) return res.status(400).json({ message: "Paid on must be a date, not in the future" });
        if (expense.status !== "approved") return res.status(409).json({ message: expense.status === "paid" ? "This claim is already paid" : `Only approved claims can be paid; this one is ${expense.status}` });

        const updated = await Expense.findOneAndUpdate(
            { _id: expense._id, status: "approved" },
            { $set: { status: "paid", payment: { method, reference, paidOn, paidBy: req.user._id, paidAt: new Date() } } },
            { new: true },
        );
        if (!updated) return res.status(409).json({ message: "This claim was just paid by someone else" });
        await notify({
            userIds: [expense.claimant],
            actor: req.user,
            type: "expense_paid",
            expense: expense._id,
            title: `Expense claim paid: ${rupees(expense.amount)}`,
            message: `Your ${titleOf(expense)} for "${expense.description}" was paid by ${method} on ${paidOn}` + (reference ? ` (ref ${reference})` : "") + ".",
        });
        await reply(res, req.user, expense._id);
    } catch (error) {
        fail(res, error);
    }
};

module.exports = {
    listExpenses, approvalCount, getOptions, uploadReceipts, createExpense, withdrawExpense, payExpense,
    approveExpense: decide("approved"), rejectExpense: decide("rejected"),
    approversOf, adminsExcept, canView,
};
