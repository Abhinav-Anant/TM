const mongoose = require("mongoose");
const { PURITIES, MAKING_TYPES } = require("./calc.js");

const { Schema, model } = mongoose;
const ref = (name, required = false) => ({ type: Schema.Types.ObjectId, ref: name, required });
const amount = { type: Number, default: 0, min: 0 };
const ALL_PURITIES = [...PURITIES.gold, ...PURITIES.silver];
const ITEM_STATUSES = ["In stock", "Sold", "With karigar", "On approval", "At hallmarking"];
const JOB_STATUSES = ["Received", "With karigar", "Quality check", "Ready", "Delivered", "Cancelled"];
const JOB_TYPES = ["Custom order", "Repair"];
const ENTRY_TYPES = ["Issue", "Receive", "Wastage"];
const PAY_MODES = ["Cash", "UPI", "Card", "Bank transfer"];

// Running numbers for tags, bills, estimates, credit notes and job cards.
const Counter = model("JwCounter", new Schema({ _id: String, seq: { type: Number, default: 0 } }));
const nextNumber = async (key, prefix) => {
    const { seq } = await Counter.findOneAndUpdate({ _id: key }, { $inc: { seq: 1 } }, { upsert: true, new: true }).lean();
    return `${prefix}${String(seq).padStart(5, "0")}`;
};

const Customer = model("JwCustomer", new Schema({
    name: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, required: true, unique: true },
    address: { type: String, trim: true, maxlength: 300 },
    birthday: String,     // YYYY-MM-DD
    anniversary: String,  // YYYY-MM-DD
    ringSize: { type: String, maxlength: 10 },
    bangleSize: { type: String, maxlength: 10 },
    gstin: { type: String, maxlength: 15 },
    notes: { type: String, maxlength: 1000 },
    messagedOn: String,
}, { timestamps: true }));

// One rate card a day, rupees per gram.
const Rate = model("JwRate", new Schema({
    date: { type: String, required: true, unique: true },
    gold24: { type: Number, required: true, min: 1 },
    gold22: { type: Number, required: true, min: 1 },
    gold18: { type: Number, required: true, min: 1 },
    silver: { type: Number, required: true, min: 1 },
    setBy: ref("User"),
}, { timestamps: true }));

// One tagged piece.
const Item = model("JwItem", new Schema({
    tag: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    category: { type: String, required: true, trim: true, maxlength: 40 },
    metal: { type: String, enum: ["gold", "silver"], required: true },
    purity: { type: String, enum: ALL_PURITIES, required: true },
    grossWt: { type: Number, required: true, min: 0.001 },
    stoneWt: amount,
    netWt: { type: Number, required: true, min: 0.001 },
    stoneCharge: amount,
    makingType: { type: String, enum: MAKING_TYPES, default: "perGram" },
    making: amount,
    huid: { type: String, trim: true, maxlength: 20 },
    tray: { type: String, trim: true, maxlength: 30 },
    photos: [String],
    status: { type: String, enum: ITEM_STATUSES, default: "In stock" },
}, { timestamps: true }).index({ status: 1, category: 1 }));

// One row per buyer per day: how much cash has been taken from them.
const CashDay = model("JwCashDay", new Schema({ _id: String, total: { type: Number, default: 0 } }));

// The shop as it appears on invoices. A single row, _id "shop".
const Shop = model("JwShop", new Schema({
    _id: String,
    name: { type: String, trim: true, maxlength: 100 },
    address: { type: String, trim: true, maxlength: 300 },
    phone: { type: String, trim: true, maxlength: 20 },
    gstin: { type: String, maxlength: 15 },
}));

const lineShape = { _id: false, item: ref("JwItem"), tag: String, name: String, huid: String, hsn: String, purity: String, netWt: Number, rate: Number,
    metalValue: Number, making: Number, stoneCharge: Number, amount: Number };

// A priced offer: nothing leaves stock and no money moves.
const Estimate = model("JwEstimate", new Schema({
    number: { type: String, required: true, unique: true },
    date: { type: String, required: true },
    customer: ref("JwCustomer", true),
    lines: [lineShape],
    subtotal: Number, discount: Number, taxable: Number, gstRate: Number, gst: Number, total: Number,
    createdBy: ref("User"),
}, { timestamps: true }));

// A credit note: pieces taken back against a bill.
const Return = model("JwReturn", new Schema({
    number: { type: String, required: true, unique: true },
    date: { type: String, required: true },
    bill: ref("JwBill", true),
    billNumber: String,
    customer: ref("JwCustomer", true),
    lines: [lineShape],
    gstRate: Number, taxable: Number, gst: Number, cgst: Number, sgst: Number, igst: Number, total: Number,
    refund: Number, refundMode: { type: String, enum: PAY_MODES },
    bonusKept: Number, // scheme bonus taken out of the money paid back
    reason: { type: String, maxlength: 300 },
    createdBy: ref("User"),
}, { timestamps: true }).index({ date: -1 }));

const Bill = model("JwBill", new Schema({
    number: { type: String, required: true, unique: true },
    date: { type: String, required: true },
    customer: ref("JwCustomer", true),
    // What was sold is copied onto the bill: a bill never changes when stock or rates do.
    lines: [{ ...lineShape, returned: { type: Boolean, default: false } }],
    subtotal: Number, discount: Number, taxable: Number, gstRate: Number, gst: Number,
    cgst: Number, sgst: Number, igst: Number,
    pan: String, form97: Boolean,
    returned: { type: Number, default: 0 }, // value of credit notes against this bill
    oldGold: { weight: Number, purity: String, record: ref("JwOldGold") },
    oldGoldValue: Number,
    total: Number,
    payments: [{ _id: false, mode: { type: String, enum: [...PAY_MODES, "Advance", "Scheme"] }, amount: Number, date: String }],
    job: ref("JwJob"),
    schemeBonus: Number,
    cashBefore: Number, // cash taken for this sale before the bill: a job's advance
    paid: Number, balance: Number,
    status: { type: String, enum: ["Active", "Cancelled"], default: "Active" },
    createdBy: ref("User"),
}, { timestamps: true }).index({ date: -1 }));

const Karigar = model("JwKarigar", new Schema({
    name: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
    phone: String,
    active: { type: Boolean, default: true },
}, { timestamps: true }));

const Job = model("JwJob", new Schema({
    number: { type: String, required: true, unique: true },
    type: { type: String, enum: JOB_TYPES, required: true },
    customer: ref("JwCustomer", true),
    description: { type: String, required: true, trim: true, maxlength: 1000 },
    purity: { type: String, enum: ALL_PURITIES },
    estWeight: amount,
    estimate: amount,
    advance: amount,
    dueDate: { type: String, required: true },
    karigar: ref("JwKarigar"),
    advanceMode: { type: String, enum: PAY_MODES },
    advanceDate: String,
    refund: { amount: Number, mode: String, date: String }, // advance paid back
    photos: [String],
    stones: [{ _id: false, name: String, count: Number, carat: Number }],
    readyToldAt: { type: Date, default: null },
    bill: { ...ref("JwBill"), default: null },
    status: { type: String, enum: JOB_STATUSES, default: "Received" },
    createdBy: ref("User"),
}, { timestamps: true }).index({ status: 1, dueDate: 1 }));

// A karigar's gold account: what was handed over, what came back, what was written off as wastage.
const GoldEntry = model("JwGoldEntry", new Schema({
    karigar: ref("JwKarigar", true),
    job: ref("JwJob"),
    type: { type: String, enum: ENTRY_TYPES, required: true },
    weight: { type: Number, required: true, min: 0.001 },
    purity: { type: String, enum: PURITIES.gold, required: true },
    fine: { type: Number, required: true },
    date: { type: String, required: true },
    note: { type: String, maxlength: 300 },
    createdBy: ref("User"),
}, { timestamps: true }).index({ karigar: 1, date: -1 }));

const models = module.exports = { CashDay, Shop, Estimate, Return, Customer, Rate, Item, Bill, Karigar, Job, GoldEntry, Counter, nextNumber,
    ITEM_STATUSES, JOB_STATUSES, JOB_TYPES, ENTRY_TYPES, PAY_MODES };

// Loose metal and stones, by weight or count, with the last 200 movements.
models.Lot = model("JwLot", new Schema({
    name: { type: String, required: true, unique: true, maxlength: 80 }, kind: String, unit: String, purity: String,
    qty: { type: Number, default: 0 }, moves: [{ _id: false, type: { type: String }, qty: Number, note: String, date: String, by: ref("User") }],
}, { timestamps: true }));
// A stock count: what should be there, what was scanned, and who checked it.
models.Count = model("JwCount", new Schema({
    date: String, tray: String, expected: [String], scanned: [String], scanners: [ref("User")], missing: [String], unexpected: [String],
    startedBy: ref("User"), finishedAt: { type: Date, default: null }, verifiedBy: ref("User"), verifiedAt: Date,
}, { timestamps: true }));
models.Checklist = model("JwChecklist", new Schema({
    date: String, type: { type: String }, lines: [{ _id: false, label: String, done: Boolean, by: ref("User") }], checkedBy: ref("User"), checkedAt: Date,
}).index({ date: 1, type: 1 }, { unique: true }));
models.Batch = model("JwHallmarkBatch", new Schema({
    number: { type: String, unique: true }, centre: String, items: [ref("JwItem")], sentOn: String,
    receivedOn: { type: String, default: null }, charges: Number, createdBy: ref("User"),
}, { timestamps: true }));
models.OldGold = model("JwOldGold", new Schema({
    number: { type: String, unique: true }, date: String, customer: ref("JwCustomer", true), description: String,
    grossWt: Number, netWt: Number, purityPct: Number, deductionPct: Number, rate: Number, value: Number,
    settlement: String, idType: String, idNumber: String, bill: { ...ref("JwBill"), default: null }, createdBy: ref("User"),
}, { timestamps: true }));
models.Supplier = model("JwSupplier", new Schema({
    name: { type: String, required: true, unique: true }, phone: String, address: String, gstin: String,
}, { timestamps: true }));
models.Purchase = model("JwPurchase", new Schema({
    supplier: ref("JwSupplier", true), billNo: String, date: String, description: String, weight: Number,
    amount: Number, gst: Number, total: Number, paid: Number, balance: Number, createdBy: ref("User"),
}, { timestamps: true }).index({ supplier: 1, billNo: 1 }, { unique: true }));
models.Scheme = model("JwScheme", new Schema({
    number: { type: String, unique: true }, customer: ref("JwCustomer", true), monthly: Number, months: Number, bonus: Number,
    startDate: String, instalments: [{ _id: false, date: String, amount: Number, mode: String }],
    status: { type: String, enum: ["Active", "Redeemed", "Closed"], default: "Active" },
    bill: { ...ref("JwBill"), default: null }, refunded: Number, refundMode: String, createdBy: ref("User"),
}, { timestamps: true }));
models.Enquiry = model("JwEnquiry", new Schema({
    name: String, phone: String, interest: String, budget: Number, occasion: String, stage: String, followUp: String, notes: String,
    createdBy: ref("User"),
}, { timestamps: true }).index({ stage: 1, followUp: 1 }));
