/** The customer's past, walk-in enquiries with their follow-ups, and messages a person chooses to send. */
const { Customer, Bill, Return, Job, Estimate, Scheme, OldGold, Enquiry } = require("./models.js");
const { money } = require("./calc.js");
const { Invalid, text, number, oneOf, date, id, found, today } = require("./input.js");
const { normalizePhone } = require("../../utils/phone.js");
const messages = require("./messages.js");

const STAGES = ["New", "Visited", "Follow up", "Won", "Lost"];
const OCCASIONS = ["Wedding", "Engagement", "Birthday", "Anniversary", "Festival", "Other"];
const MAX_RECIPIENTS = 50;

const history = async (customerId, user) => {
    const customer = found(await Customer.findById(id(customerId, "Customer")).lean(), "Customer");
    const of = (model, more) => model.find({ customer: customer._id, ...more }).sort({ createdAt: -1 }).limit(100).lean();
    // Counter staff see the bills and estimates they made; credit notes and sellers' IDs are for management.
    const staff = user?.role === "member";
    const mine = staff ? { createdBy: user._id } : {};
    const none = Promise.resolve([]);
    const [bills, returns, jobs, estimates, schemes, oldGold] = await Promise.all(
        [of(Bill, mine), staff ? none : of(Return), of(Job), of(Estimate, mine), of(Scheme), staff ? none : of(OldGold)]);
    const out = { customer, bills, returns, jobs, estimates, schemes, oldGold };
    if (user?.role !== "member") {
        out.spent = money(bills.filter((b) => b.status === "Active").reduce((n, b) => n + b.total - (b.returned || 0), 0));
    }
    return out;
};

const saveEnquiry = async (enquiryId, body = {}, user) => {
    const old = enquiryId ? found(await Enquiry.findById(id(enquiryId, "Enquiry")), "Enquiry") : null;
    const merged = { ...old?.toObject(), ...body };
    const phone = normalizePhone(merged.phone);
    if (!phone) throw new Invalid("Enter a valid mobile number");
    const fields = {
        name: text(merged.name, "Name", { required: true, max: 80 }), phone,
        interest: text(merged.interest, "Interest", { max: 300 }), budget: number(merged.budget, "Budget", { fallback: 0 }),
        occasion: merged.occasion ? oneOf(merged.occasion, OCCASIONS, "Occasion") : "",
        stage: oneOf(merged.stage || "New", STAGES, "Stage"), followUp: date(merged.followUp, "Follow-up date") || "",
        notes: text(merged.notes, "Notes"),
    };
    if (!old) return Enquiry.create({ ...fields, createdBy: user?._id });
    old.set(fields);
    return old.save();
};
const enquiries = () => Enquiry.find().sort({ updatedAt: -1 }).limit(300).populate("createdBy", "name").lean();
/** Open enquiries whose follow-up day has come; counter staff see their own. */
const dueFollowUps = (user) => Enquiry.find({ stage: { $nin: ["Won", "Lost"] }, followUp: { $gt: "", $lte: today() },
    ...(user?.role === "member" && { createdBy: user._id }) }).sort({ followUp: 1 }).limit(100).lean();

/** Past buyers to invite when a season starts: the biggest of the last year first. */
const seasonList = async () => {
    const rows = await Bill.aggregate([
        { $match: { status: "Active", date: { $gte: today(-365) } } },
        { $group: { _id: "$customer", spent: { $sum: { $subtract: ["$total", { $ifNull: ["$returned", 0] }] } }, last: { $max: "$date" } } },
        { $sort: { spent: -1 } }, { $limit: MAX_RECIPIENTS },
    ]);
    const people = await Customer.find({ _id: { $in: rows.map((r) => r._id) } }).select("name phone").lean();
    return rows.map((r) => ({ ...people.find((p) => String(p._id) === String(r._id)), spent: money(r.spent), last: r.last })).filter((r) => r.phone);
};

/**
 * Sends the text a person wrote to the customers they picked: at most fifty, and one message a day to each, so the
 * shop's WhatsApp number is not used for blasting.
 */
const message = async (body = {}, user) => {
    const picked = Array.isArray(body.customers) ? body.customers : [];
    if (!picked.length) throw new Invalid("Choose who to send to");
    if (picked.length > MAX_RECIPIENTS) throw new Invalid(`Send to at most ${MAX_RECIPIENTS} customers at a time`);
    const words = text(body.text, "Message", { required: true, max: 1000 });
    const result = { sent: 0, skipped: 0, failed: 0 };
    for (const customerId of new Set(picked.map((v) => id(v, "Customer")))) {
        const customer = await Customer.findOneAndUpdate({ _id: customerId, messagedOn: { $ne: today() } }, { messagedOn: today() }, { new: true }).lean();
        if (!customer) { result.skipped += 1; continue; }
        const outcome = await messages.send(customer.phone, words.replaceAll("{name}", customer.name), user?._id);
        if (outcome === "sent") result.sent += 1;
        else {
            result.failed += 1;
            await Customer.updateOne({ _id: customerId }, { messagedOn: "" });
        }
    }
    return result;
};

module.exports = { STAGES, OCCASIONS, history, saveEnquiry, enquiries, dueFollowUps, seasonList, message };
