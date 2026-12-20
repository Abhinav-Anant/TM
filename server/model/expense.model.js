const mongoose = require('mongoose');
const { CATEGORIES, PAY_METHODS } = require('../utils/expense.js');

/**
 * One expense claim: money someone spent for the company and wants back.
 * pending -> approved | rejected | withdrawn; approved -> paid. Nothing is deleted; it is the money trail.
 * `route` is fixed when the claim is filed: "head" (the department's heads decide), "admin" (admins decide)
 * or "self" (the only admin's own claim, approved at once). Admins can decide any claim but their own.
 */
const STATUSES = ["pending", "approved", "rejected", "paid", "withdrawn"];
const ROUTES = ["head", "admin", "self"];

const paymentSchema = new mongoose.Schema({
    method: { type: String, enum: PAY_METHODS, required: true },
    reference: { type: String, trim: true, maxlength: 100, default: "" },
    paidOn: { type: String, required: true }, // IST day, YYYY-MM-DD
    paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    paidAt: { type: Date, required: true },
}, { _id: false });

const expenseSchema = new mongoose.Schema({
    claimant: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    department: { type: mongoose.Schema.Types.ObjectId, ref: "Department", default: null },
    project: { type: mongoose.Schema.Types.ObjectId, ref: "Project", default: null },
    spentOn: { type: String, required: true }, // IST day, YYYY-MM-DD
    amount: { type: Number, required: true, min: 0.01, max: 1000000 },
    category: { type: String, enum: CATEGORIES, required: true },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    receipts: { type: [String], default: [] }, // /api/files/<id>/<name> URLs uploaded by the claimant
    status: { type: String, enum: STATUSES, default: "pending" },
    route: { type: String, enum: ROUTES, required: true },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, trim: true, maxlength: 300, default: "" },
    withdrawnAt: { type: Date, default: null },
    payment: { type: paymentSchema, default: null },
    // Each sent once by the reminder scan (see utils/reminders.js scanExpenses).
    remindedAt: { type: Date, default: null },
    escalatedAt: { type: Date, default: null },
},
{
    timestamps: true
});

expenseSchema.index({ claimant: 1, createdAt: -1 });
expenseSchema.index({ status: 1, department: 1, route: 1 });
expenseSchema.index({ spentOn: 1 });
expenseSchema.index({ receipts: 1 });

const Expense = mongoose.model("Expense", expenseSchema);
Expense.STATUSES = STATUSES;
module.exports = Expense;
