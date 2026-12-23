/**
 * The jewellery operations that change several records. The HTTP routes and the demo data both go through these, so
 * demo figures are produced by exactly the code a shop runs.
 */
const mongoose = require("mongoose");
const schemes = require("./schemes.js");
const { OldGold, Scheme, Shop, Estimate, Return, Rate, Item, Bill, Customer, GoldEntry, Karigar, Job, nextNumber, PAY_MODES, ENTRY_TYPES } = require("./models.js");
const { PURITIES, ratePerGram, priceItem, totals, fineWeight, grams, money } = require("./calc.js");
const rules = require("./invoicing.js");
const { CASH_LIMIT } = rules;
const { cashOf, takeCash, giveBackCash, underLimit, refuse } = require("./cash.js");
const appSettings = require("../../utils/appSettings.js");
const { Invalid, text, number, oneOf, date, id, found, escapeRegex, today } = require("./input.js");

/** The most recent rate card on or before `day`. */
const rateOn = (day = today()) => Rate.findOne({ date: { $lte: day } }).sort({ date: -1 }).lean();

/** The shop as printed on invoices; the app's company name until one is saved. */
const getShop = async () => {
    const saved = await Shop.findById("shop").lean();
    return { name: saved?.name || appSettings.current().companyName, address: saved?.address || "", phone: saved?.phone || "", gstin: saved?.gstin || "" };
};
const saveShop = async (body = {}) => {
    const gstin = text(body.gstin, "GSTIN", { max: 15 }).toUpperCase();
    if (gstin && !rules.GSTIN_PATTERN.test(gstin)) throw new Invalid("That GSTIN is not valid");
    await Shop.updateOne({ _id: "shop" }, {
        name: text(body.name, "Shop name", { max: 100 }), address: text(body.address, "Address", { max: 300 }),
        phone: text(body.phone, "Phone", { max: 20 }), gstin,
    }, { upsert: true });
    return getShop();
};

/** Prices the chosen pieces and applies discount, old gold and payments. Reads only: the preview and the bill share it. */
const quoteBill = async (body = {}, user) => {
    const ids = (Array.isArray(body.items) ? body.items : []).map((v) => id(v, "Item"));
    if (!ids.length) throw new Invalid("Add at least one piece to the bill");
    if (new Set(ids).size !== ids.length) throw new Invalid("The same piece is on the bill twice");
    const day = date(body.date, "Date") || today();
    if (day > today()) throw new Invalid("A bill cannot be dated in the future");
    // An earlier date means an earlier rate, so that is the admin's call.
    if (day < today() && user && user.role !== "admin") throw new Invalid("Only an admin can date a bill in the past", 403);
    const rate = await rateOn(day);
    if (!rate) throw new Invalid("Set the gold and silver rate first");

    const items = await Item.find({ _id: { $in: ids } }).lean();
    if (items.length !== ids.length) throw new Invalid("Item not found", 404);
    const lines = items.map((item) => {
        if (item.status !== "In stock") throw new Invalid(`${item.tag} is not in stock (${item.status.toLowerCase()})`, 409);
        return { item: item._id, tag: item.tag, name: item.name, huid: item.huid, hsn: rules.HSN_JEWELLERY, purity: item.purity, netWt: item.netWt,
            ...priceItem(item, ratePerGram(rate, item.metal, item.purity)) };
    });

    const discount = number(body.discount, "Discount", { fallback: 0 });
    // A recorded old-gold purchase (kept for exchange) sets the value; it can also be typed in.
    const exchange = body.oldGoldId ? found(await OldGold.findById(id(body.oldGoldId, "Old gold")).lean(), "Old gold") : null;
    if (exchange && exchange.settlement !== "Exchange") throw new Invalid("That old gold was paid for in money", 409);
    if (exchange && exchange.bill) throw new Invalid(`${exchange.number} is already used on a bill`, 409);
    if (exchange && body.customer && String(exchange.customer) !== String(body.customer)) throw new Invalid("That old gold belongs to another customer");
    // Counter staff cannot type a value: the old gold has to be weighed, identified and recorded first.
    if (!exchange && user?.role === "member" && Number(body.oldGoldValue) > 0) throw new Invalid("Record the old gold under Buying first, then choose it on the bill", 403);
    const oldGoldValue = exchange ? exchange.value : number(body.oldGoldValue, "Old gold value", { fallback: 0 });
    const payments = (Array.isArray(body.payments) ? body.payments : [])
        .map((p) => ({ mode: oneOf(p?.mode, PAY_MODES, "Payment mode"), amount: number(p?.amount, "Payment amount") }))
        .filter((p) => p.amount > 0).map((p) => ({ ...p, date: day }));
    // A savings scheme pays towards the bill; it is spent whole, so the bill must be at least its value.
    const scheme = body.schemeId ? await schemes.get(body.schemeId) : null;
    if (scheme && scheme.status !== "Active") throw new Invalid(`That scheme is already ${scheme.status.toLowerCase()}`, 409);
    if (scheme && body.customer && String(scheme.customer) !== String(body.customer)) throw new Invalid("That scheme belongs to another customer");
    if (scheme && !(schemes.value(scheme) > 0)) throw new Invalid("That scheme has nothing paid in to use", 409);
    if (scheme) payments.unshift({ mode: "Scheme", amount: schemes.value(scheme), date: day });
    const used = scheme ? { instalments: scheme.instalments.length, bonus: money(schemes.value(scheme) - schemes.paidIn(scheme)) } : undefined;
    const figures = totals(lines, { discount, oldGoldValue, paid: payments.reduce((sum, p) => sum + p.amount, 0) });
    if (figures.taxable < 0) throw new Invalid("The discount is more than the bill");
    if (figures.total < 0) throw new Invalid("The old gold is worth more than the bill");
    if (figures.balance < 0) throw new Invalid("The payments are more than the amount due");
    const oldGold = exchange ? { weight: exchange.netWt, purity: `${exchange.purityPct}%`, record: exchange._id } : oldGoldValue > 0 ? { weight: number(body.oldGold?.weight, "Old gold weight", { fallback: 0 }), purity: text(body.oldGold?.purity, "Purity", { max: 4 }) } : undefined;
    return { date: day, rateDate: rate.date, lines, ...figures, oldGold, payments, scheme: used };
};

/** PAN and address, which the law asks of the buyer on larger bills. */
const buyerChecks = (customer, quote, body) => {
    const pan = text(body.pan, "PAN", { max: 10 }).toUpperCase();
    const form97 = body.form97 === true;
    if (pan && !rules.PAN_PATTERN.test(pan)) throw new Invalid("That PAN is not valid");
    if (quote.taxable + quote.gst > rules.PAN_ABOVE && !pan && !form97) {
        throw new Invalid("A sale above ₹2,00,000 needs the buyer's PAN, or a Form 97 declaration");
    }
    if (quote.taxable >= rules.ADDRESS_FROM && !customer.address) throw new Invalid("Add the buyer's address: it must be on a bill of ₹50,000 or more");
    return { pan: pan || undefined, form97: form97 || undefined };
};

const numbered = async (prefix, date) => {
    const fy = rules.fiscalYear(date);
    return nextNumber(`${prefix}:${fy}`, `${prefix}/${fy}/`);
};

/**
 * The one way a bill is written, for a sale off the shelf or for a job: checks the buyer, splits the tax, reserves the
 * cash, takes what it must (`claim`) and saves. If anything fails, `undo` and the cash reservation put it all back.
 */
const issueBill = async ({ customer, body, user, date: day, lines, figures, payments, cash, claim, undo, extra = {} }) => {
    underLimit((extra.cashBefore || 0) + cash);
    const buyer = buyerChecks(customer, figures, body);
    const shop = await getShop();
    const tax = rules.splitTax(figures.gst, rules.isInterState(shop.gstin, customer.gstin));
    await takeCash(customer._id, day, cash);
    const billId = new mongoose.Types.ObjectId();
    let claimed = false;
    try {
        await claim(billId);
        claimed = true;
        return await Bill.create({ _id: billId, ...extra, date: day, lines, ...figures, ...tax, ...buyer, payments,
            number: await numbered("INV", day), customer: customer._id, createdBy: user?._id });
    } catch (error) {
        if (claimed) await undo();
        await giveBackCash(customer._id, day, cash);
        throw error;
    }
};

/**
 * Sells tagged pieces. Each is claimed with a conditional update, so two counters can never sell the same one.
 */
const createBill = async (body, user) => {
    const customer = found(await Customer.findById(id(body?.customer, "Customer")).lean(), "Customer");
    const { rateDate, date: day, lines, payments, oldGold, scheme: used, ...figures } = await quoteBill(body, user);
    const taken = [];
    // Everything a bill uses up (pieces, old gold, a scheme) is claimed one by one and can all be released.
    const release = async (billId) => {
        if (taken.length) await Item.updateMany({ _id: { $in: taken } }, { status: "In stock" });
        await OldGold.updateOne({ bill: billId }, { bill: null });
        await Scheme.updateOne({ bill: billId }, { bill: null, status: "Active" });
    };
    let billNo;
    return issueBill({
        customer, body, user, date: day, lines, figures, payments, cash: cashOf(payments), extra: { oldGold, schemeBonus: used?.bonus },
        claim: async (billId) => {
            billNo = billId;
            const lose = async (message) => { await release(billId); throw new Invalid(message, 409); };
            for (const line of lines) {
                const { modifiedCount } = await Item.updateOne({ _id: line.item, status: "In stock" }, { status: "Sold" });
                if (!modifiedCount) await lose(`${line.tag} was just sold on another bill`);
                taken.push(line.item);
            }
            if (body.oldGoldId && !(await OldGold.updateOne({ _id: body.oldGoldId, bill: null }, { bill: billId })).modifiedCount) await lose("That old gold is already used on a bill");
            if (body.schemeId && !(await Scheme.updateOne({ _id: body.schemeId, status: "Active", instalments: { $size: used.instalments } }, { bill: billId, status: "Redeemed" })).modifiedCount) await lose("That scheme was just changed; price the bill again");
        },
        undo: () => release(billNo),
    });
};

/** Cancels a bill once and puts its pieces back in stock. The bill itself stays, numbered, as cancelled. */
const cancelBill = async (billId) => {
    const bill = await Bill.findOneAndUpdate({ _id: id(billId, "Bill"), status: "Active", "lines.returned": { $ne: true } }, { status: "Cancelled" }, { new: true });
    if (!bill) {
        const current = found(await Bill.findById(billId).lean(), "Bill");
        throw new Invalid(current.status === "Cancelled" ? "This bill is already cancelled" : "This bill has a return against it, so it cannot be cancelled", 409);
    }
    await Item.updateMany({ _id: { $in: bill.lines.map((l) => l.item).filter(Boolean) }, status: "Sold" }, { status: "In stock" });
    await Job.updateOne({ bill: bill._id }, { bill: null, status: "Ready" });
    await OldGold.updateOne({ bill: bill._id }, { bill: null });
    await Scheme.updateOne({ bill: bill._id }, { bill: null, status: "Active" });
    for (const p of bill.payments) if (p.mode === "Cash") await giveBackCash(bill.customer, p.date || bill.date, p.amount);
    return bill;
};

const createEstimate = async (body, user) => {
    const customer = found(await Customer.findById(id(body?.customer, "Customer")).lean(), "Customer");
    const { rateDate, payments, oldGold, scheme, ...quote } = await quoteBill({ ...body, payments: [], schemeId: undefined, oldGoldId: undefined }, user);
    return Estimate.create({ ...quote, number: await nextNumber("estimate", "EST-"), customer: customer._id, createdBy: user?._id });
};

/**
 * Takes pieces back against a bill. The credit is each piece's share of what was charged (after discount, with tax);
 * it clears anything still owed first and the rest is refunded.
 */
const returnItems = async (billId, body = {}, user) => {
    const bill = found(await Bill.findById(id(billId, "Bill")).lean(), "Bill");
    if (bill.status !== "Active") throw new Invalid("This bill is cancelled", 409);
    const ids = [...new Set((Array.isArray(body.items) ? body.items : []).map((v) => id(v, "Item")))];
    const lines = bill.lines.filter((l) => l.item && ids.includes(String(l.item)));
    if (!ids.length || lines.length !== ids.length) throw new Invalid("Choose pieces that are on this bill");
    const refundMode = oneOf(body.refundMode || "Bank transfer", PAY_MODES, "Refund mode");

    // Claim all the lines in one update, so a piece is only ever returned once.
    const claim = await Bill.updateOne(
        { _id: bill._id, status: "Active", $and: lines.map((l) => ({ lines: { $elemMatch: { item: l.item, returned: { $ne: true } } } })) },
        { $set: { "lines.$[line].returned": true } },
        { arrayFilters: [{ "line.item": { $in: lines.map((l) => l.item) } }] },
    );
    if (!claim.modifiedCount) throw new Invalid("That piece has already been returned", 409);

    const share = bill.subtotal ? bill.taxable / bill.subtotal : 1;
    const taxable = money(lines.reduce((n, l) => n + l.amount, 0) * share);
    const gst = money(taxable * bill.gstRate / 100);
    // The last piece back takes whatever is left, so the credit notes add up to the sale exactly.
    const sold = Math.round(bill.taxable + bill.gst);
    const last = bill.lines.every((l) => !l.item || l.returned || ids.includes(String(l.item)));
    const total = last ? sold - (bill.returned || 0) : Math.round(taxable + gst);
    const tax = rules.splitTax(gst, bill.igst > 0);
    // What is still owed is cleared first; the update is atomic against a payment landing at the same moment.
    const before = await Bill.findOneAndUpdate({ _id: bill._id }, [{ $set: {
        returned: { $add: [{ $ifNull: ["$returned", 0] }, total] },
        balance: { $round: [{ $max: [{ $subtract: ["$balance", total] }, 0] }, 2] },
    } }]).lean();
    const owedBack = money(Math.max(0, total - before.balance));
    // A scheme's bonus was never paid in, so it is not paid out: the returned share of it is held back.
    const bonusKept = bill.schemeBonus && sold ? money(Math.min(owedBack, bill.schemeBonus * total / sold)) : 0;
    const refund = money(owedBack - bonusKept);
    await Item.updateMany({ _id: { $in: lines.map((l) => l.item) }, status: "Sold" }, { status: "In stock" });
    const day = today();
    return Return.create({ number: await numbered("CN", day), date: day, bill: bill._id, billNumber: bill.number, customer: bill.customer,
        lines, gstRate: bill.gstRate, taxable, gst, ...tax, total, refund, bonusKept, refundMode, reason: text(body.reason, "Reason", { max: 300 }), createdBy: user?._id });
};

/** Money taken later against a balance. One conditional update, so a bill is never collected twice. */
const addPayment = async (billId, body = {}) => {
    const payment = { mode: oneOf(body.mode, PAY_MODES, "Payment mode"), amount: money(number(body.amount, "Payment amount", { min: 0.01 })), date: today() };
    const known = found(await Bill.findById(id(billId, "Bill")).lean(), "Bill");
    const cash = cashOf([payment]);
    await takeCash(known.customer, payment.date, cash);
    // Cash already taken on this sale, so the whole of it stays under the limit too.
    const cashSoFar = { $add: [{ $ifNull: ["$cashBefore", 0] }, { $sum: { $map: {
        input: { $filter: { input: "$payments", cond: { $eq: ["$$this.mode", "Cash"] } } }, in: "$$this.amount" } } }] };
    const bill = await Bill.findOneAndUpdate(
        { _id: billId, status: "Active", balance: { $gte: payment.amount }, ...(cash && { $expr: { $lt: [cashSoFar, CASH_LIMIT - cash] } }) },
        [{ $set: {
            payments: { $concatArrays: ["$payments", [{ $literal: payment }]] },
            paid: { $round: [{ $add: ["$paid", payment.amount] }, 2] },
            balance: { $round: [{ $subtract: ["$balance", payment.amount] }, 2] },
        } }],
        { new: true },
    );
    if (bill) return bill;
    await giveBackCash(known.customer, payment.date, cash);
    const current = await Bill.findById(billId).lean();
    if (current.status !== "Active") throw new Invalid("This bill is cancelled", 409);
    if (current.balance >= payment.amount) throw refuse();
    throw new Invalid(`Only ${current.balance} is due on this bill`, 409);
};

/**
 * The latest 300 bills, or those whose number matches `q`. Counter staff get the bills they made themselves, plus any
 * one bill asked for by its full number (to take a balance or reprint): never a list that adds up to the shop's sales.
 */
const listBills = (user, q = "") => {
    const wanted = String(q).trim().toUpperCase();
    const match = wanted ? { number: new RegExp(escapeRegex(wanted), "i") } : {};
    const filter = user?.role !== "member" ? match : { $or: [{ ...match, createdBy: user._id }, ...(wanted ? [{ number: wanted }] : [])] };
    return Bill.find(filter).sort({ date: -1, createdAt: -1 }).limit(300).populate("customer", "name phone").lean();
};

const createGoldEntry = async (body = {}, user) => {
    const karigar = found(await Karigar.findById(id(body.karigar, "Karigar")).lean(), "Karigar");
    const purity = oneOf(body.purity, PURITIES.gold, "Purity");
    const weight = grams(number(body.weight, "Weight", { min: 0.001 }));
    const job = body.job ? found(await Job.findById(id(body.job, "Job card")).lean(), "Job card")._id : undefined;
    return GoldEntry.create({ karigar: karigar._id, job, type: oneOf(body.type, ENTRY_TYPES, "Entry"), purity, weight,
        fine: fineWeight(weight, purity), date: date(body.date, "Date") || today(), note: text(body.note, "Note", { max: 300 }), createdBy: user?._id });
};

/** Every karigar with the fine gold still in their hands: issued, less received, less wastage. */
const karigarBalances = async () => {
    const [karigars, sums] = await Promise.all([
        Karigar.find().sort({ name: 1 }).lean(),
        GoldEntry.aggregate([{ $group: { _id: { karigar: "$karigar", type: "$type" }, fine: { $sum: "$fine" } } }]),
    ]);
    return karigars.map((k) => {
        const of = (type) => sums.find((s) => String(s._id.karigar) === String(k._id) && s._id.type === type)?.fine || 0;
        const issued = grams(of("Issue")), received = grams(of("Receive")), wastage = grams(of("Wastage"));
        return { ...k, issued, received, wastage, balance: grams(issued - received - wastage) };
    });
};

/** The shop at a glance. Every figure is computed here, from the records. */
const dashboard = async () => {
    const day = today();
    const [rate, sales, stock, jobsDue, openJobs, karigars, customers, dues, returned] = await Promise.all([
        rateOn(day),
        Bill.aggregate([{ $match: { status: "Active", date: { $gte: today(-29) } } }, { $group: { _id: "$date", total: { $sum: "$total" }, bills: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
        Item.aggregate([{ $match: { status: "In stock" } }, { $group: { _id: { metal: "$metal", purity: "$purity" }, pieces: { $sum: 1 }, netWt: { $sum: "$netWt" } } }]),
        Job.find({ status: { $nin: ["Delivered", "Cancelled"] }, dueDate: { $lte: today(3) } }).sort({ dueDate: 1 }).limit(20).populate("customer", "name phone").populate("karigar", "name").lean(),
        Job.countDocuments({ status: { $nin: ["Delivered", "Cancelled"] } }),
        karigarBalances(),
        Customer.find({ $or: [{ birthday: { $exists: true } }, { anniversary: { $exists: true } }] }).select("name phone birthday anniversary").limit(5000).lean(),
        Bill.aggregate([{ $match: { status: "Active", balance: { $gt: 0 } } }, { $group: { _id: null, amount: { $sum: "$balance" }, bills: { $sum: 1 } } }]),
        Return.aggregate([{ $match: { date: { $gte: today(-29) } } }, { $group: { _id: "$date", total: { $sum: "$total" } } }]),
    ]);
    // Sales are net of what came back that day.
    for (const r of returned) {
        const row = sales.find((s) => s._id === r._id);
        if (row) row.total = money(row.total - r.total);
        else sales.push({ _id: r._id, total: -r.total, bills: 0 });
    }
    sales.sort((a, b) => a._id.localeCompare(b._id));

    const week = new Map(Array.from({ length: 8 }, (_, i) => [today(i).slice(5), today(i)]));
    const occasions = customers.flatMap((c) => ["birthday", "anniversary"]
        .filter((kind) => c[kind] && week.has(c[kind].slice(5)))
        .map((kind) => ({ customer: c._id, name: c.name, phone: c.phone, kind, date: week.get(c[kind].slice(5)) })))
        .sort((a, b) => a.date.localeCompare(b.date));
    const sum = (rows) => ({ total: money(rows.reduce((n, r) => n + r.total, 0)), bills: rows.reduce((n, r) => n + r.bills, 0) });

    return {
        date: day,
        rate,
        sales: { today: sum(sales.filter((s) => s._id === day)), month: sum(sales), days: sales.map((s) => ({ date: s._id, total: s.total })) },
        stock: stock.map((s) => ({ ...s._id, pieces: s.pieces, netWt: grams(s.netWt), value: rate ? money(s.netWt * ratePerGram(rate, s._id.metal, s._id.purity)) : null }))
            .sort((a, b) => a.metal.localeCompare(b.metal) || b.purity.localeCompare(a.purity)),
        jobs: { open: openJobs, due: jobsDue },
        karigars: { balance: grams(karigars.reduce((n, k) => n + k.balance, 0)), holding: karigars.filter((k) => k.balance > 0).map((k) => ({ name: k.name, balance: k.balance })) },
        dues: { amount: money(dues[0]?.amount || 0), bills: dues[0]?.bills || 0 },
        occasions: occasions.slice(0, 30),
    };
};

module.exports = { issueBill, getShop, saveShop, createEstimate, returnItems, today, rateOn, quoteBill, createBill, cancelBill, addPayment, listBills, createGoldEntry, karigarBalances, dashboard };
