/** What the shop buys: old gold from customers, and metal or goods from suppliers. */
const { Customer, Rate, OldGold, Supplier, Purchase, nextNumber, PAY_MODES } = require("./models.js");
const { grams, money } = require("./calc.js");
const rules = require("./invoicing.js");
const { takeCash } = require("./cash.js");
const { Invalid, text, number, oneOf, date, id, found, today } = require("./input.js");

const ID_TYPES = ["Aadhaar", "PAN", "Voter ID", "Passport", "Driving licence"];
const SETTLEMENTS = ["Exchange", "Cash", "UPI", "Bank transfer"];

/**
 * Buys old gold: value = net weight x tested purity x the 24K rate, less the deduction. The seller's ID is recorded
 * (of an Aadhaar number only the last four). Settled in money, or kept to be set against a bill.
 */
const buyOldGold = async (body = {}, user) => {
    const customer = found(await Customer.findById(id(body.customer, "Customer")).lean(), "Customer");
    const grossWt = grams(number(body.grossWt, "Gross weight", { min: 0.001 }));
    const netWt = grams(number(body.netWt, "Net weight", { min: 0.001 }));
    if (netWt > grossWt) throw new Invalid("Net weight cannot be more than the gross weight");
    const purityPct = number(body.purityPct, "Tested purity %", { min: 1 });
    const deductionPct = number(body.deductionPct, "Deduction %", { fallback: 0 });
    if (purityPct > 100 || deductionPct >= 100) throw new Invalid("Purity and deduction are percentages");
    // Counter staff buy at the card's rate; management can agree another one.
    let rate;
    if (user?.role === "member") {
        rate = (await Rate.findOne({ date: { $lte: today() } }).sort({ date: -1 }).lean())?.gold24;
        if (!rate) throw new Invalid("Set the gold and silver rate first");
    } else rate = number(body.rate, "24K rate", { min: 1 });
    const value = Math.round(netWt * purityPct / 100 * rate * (1 - deductionPct / 100));
    const settlement = oneOf(body.settlement, SETTLEMENTS, "Settlement");

    const idType = oneOf(body.idType, ID_TYPES, "ID type");
    let idNumber = text(body.idNumber, "ID number", { max: 30 }).toUpperCase().replace(/\s+/g, "");
    if (idNumber.length < 4) throw new Invalid("Record the seller's ID number");
    if (idType === "Aadhaar") idNumber = `XXXX${idNumber.slice(-4)}`;
    if (settlement === "Cash" && value >= rules.CASH_LIMIT) throw new Invalid("Cash of ₹2,00,000 or more cannot be paid: use a bank transfer");

    return OldGold.create({ number: await nextNumber("oldgold", "OG-"), date: today(), customer: customer._id, description: text(body.description, "Description", { max: 200 }),
        grossWt, netWt, purityPct, deductionPct, rate, value, settlement, idType, idNumber, createdBy: user?._id });
};
const oldGoldList = () => OldGold.find().sort({ createdAt: -1 }).limit(200).populate("customer", "name phone").lean();

const saveSupplier = async (supplierId, body = {}) => {
    const gstin = text(body.gstin, "GSTIN", { max: 15 }).toUpperCase();
    if (gstin && !rules.GSTIN_PATTERN.test(gstin)) throw new Invalid("That GSTIN is not valid");
    const fields = { name: text(body.name, "Name", { required: true, max: 100 }), phone: text(body.phone, "Phone", { max: 20 }),
        address: text(body.address, "Address", { max: 300 }), gstin };
    if (!supplierId) return Supplier.create(fields);
    return found(await Supplier.findByIdAndUpdate(id(supplierId, "Supplier"), fields, { new: true }), "Supplier");
};

const purchase = async (body = {}, user) => {
    const supplier = found(await Supplier.findById(id(body.supplier, "Supplier")).lean(), "Supplier");
    const amount = money(number(body.amount, "Amount", { min: 1 }));
    const gst = money(number(body.gst, "GST", { fallback: 0 }));
    const total = money(amount + gst);
    const paid = money(number(body.paid, "Paid", { fallback: 0 }));
    if (paid > total) throw new Invalid("Paid is more than the total");
    return Purchase.create({ supplier: supplier._id, billNo: text(body.billNo, "Bill number", { required: true, max: 40 }),
        date: date(body.date, "Date") || today(), description: text(body.description, "Description", { required: true, max: 300 }),
        weight: grams(number(body.weight, "Weight", { fallback: 0 })), amount, gst, total, paid, balance: money(total - paid), createdBy: user?._id });
};
const payPurchase = async (purchaseId, body = {}) => {
    const amount = money(number(body.amount, "Amount", { min: 0.01 }));
    const done = await Purchase.findOneAndUpdate({ _id: id(purchaseId, "Purchase"), balance: { $gte: amount } },
        [{ $set: { paid: { $round: [{ $add: ["$paid", amount] }, 2] }, balance: { $round: [{ $subtract: ["$balance", amount] }, 2] } } }], { new: true });
    if (done) return done;
    const current = found(await Purchase.findById(purchaseId).lean(), "Purchase");
    throw new Invalid(`Only ${current.balance} is due`, 409);
};

module.exports = { ID_TYPES, SETTLEMENTS, buyOldGold, oldGoldList, saveSupplier, purchase, payPurchase };
