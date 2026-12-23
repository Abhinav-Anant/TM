/**
 * The jewellery operations that change several records. The HTTP routes and the demo data both go through these, so
 * demo figures are produced by exactly the code a shop runs.
 */
const { Rate, Item, Bill, Customer, GoldEntry, Karigar, Job, nextNumber, PAY_MODES, ENTRY_TYPES } = require("./models.js");
const { PURITIES, ratePerGram, priceItem, totals, fineWeight, grams, money } = require("./calc.js");
const { Invalid, text, number, oneOf, date, id, found, escapeRegex, today } = require("./input.js");

/** The most recent rate card on or before `day`. */
const rateOn = (day = today()) => Rate.findOne({ date: { $lte: day } }).sort({ date: -1 }).lean();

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
        return { item: item._id, tag: item.tag, name: item.name, huid: item.huid, purity: item.purity, netWt: item.netWt,
            ...priceItem(item, ratePerGram(rate, item.metal, item.purity)) };
    });

    const discount = number(body.discount, "Discount", { fallback: 0 });
    const oldGoldValue = number(body.oldGoldValue, "Old gold value", { fallback: 0 });
    const payments = (Array.isArray(body.payments) ? body.payments : [])
        .map((p) => ({ mode: oneOf(p?.mode, PAY_MODES, "Payment mode"), amount: number(p?.amount, "Payment amount") }))
        .filter((p) => p.amount > 0).map((p) => ({ ...p, date: day }));
    const figures = totals(lines, { discount, oldGoldValue, paid: payments.reduce((sum, p) => sum + p.amount, 0) });
    if (figures.taxable < 0) throw new Invalid("The discount is more than the bill");
    if (figures.total < 0) throw new Invalid("The old gold is worth more than the bill");
    if (figures.balance < 0) throw new Invalid("The payments are more than the amount due");
    const oldGold = oldGoldValue > 0 ? { weight: number(body.oldGold?.weight, "Old gold weight", { fallback: 0 }), purity: text(body.oldGold?.purity, "Purity", { max: 4 }) } : undefined;
    return { date: day, rateDate: rate.date, lines, ...figures, oldGold, payments };
};

/**
 * Saves a bill and takes its pieces out of stock. Each piece is claimed with a conditional update, so two counters
 * can never sell the same one; if any claim or the save fails, the claimed pieces go back.
 */
const createBill = async (body, user) => {
    const customer = found(await Customer.findById(id(body?.customer, "Customer")).lean(), "Customer");
    const quote = await quoteBill(body, user);
    const claimed = [];
    try {
        for (const line of quote.lines) {
            const { modifiedCount } = await Item.updateOne({ _id: line.item, status: "In stock" }, { status: "Sold" });
            if (!modifiedCount) throw new Invalid(`${line.tag} was just sold on another bill`, 409);
            claimed.push(line.item);
        }
        const { rateDate, ...fields } = quote;
        return await Bill.create({ ...fields, number: await nextNumber("bill", "INV-"), customer: customer._id, createdBy: user?._id });
    } catch (error) {
        if (claimed.length) await Item.updateMany({ _id: { $in: claimed } }, { status: "In stock" });
        throw error;
    }
};

/** Cancels a bill once and puts its pieces back in stock. The bill itself stays, numbered, as cancelled. */
const cancelBill = async (billId) => {
    const bill = await Bill.findOneAndUpdate({ _id: id(billId, "Bill"), status: "Active" }, { status: "Cancelled" }, { new: true });
    if (!bill) {
        found(await Bill.exists({ _id: billId }), "Bill");
        throw new Invalid("This bill is already cancelled", 409);
    }
    await Item.updateMany({ _id: { $in: bill.lines.map((l) => l.item) }, status: "Sold" }, { status: "In stock" });
    return bill;
};

/** Money taken later against a balance. One conditional update, so a bill is never collected twice. */
const addPayment = async (billId, body = {}) => {
    const payment = { mode: oneOf(body.mode, PAY_MODES, "Payment mode"), amount: money(number(body.amount, "Payment amount", { min: 0.01 })), date: today() };
    const bill = await Bill.findOneAndUpdate(
        { _id: id(billId, "Bill"), status: "Active", balance: { $gte: payment.amount } },
        [{ $set: {
            payments: { $concatArrays: ["$payments", [{ $literal: payment }]] },
            paid: { $round: [{ $add: ["$paid", payment.amount] }, 2] },
            balance: { $round: [{ $subtract: ["$balance", payment.amount] }, 2] },
        } }],
        { new: true },
    );
    if (bill) return bill;
    const current = found(await Bill.findById(billId).lean(), "Bill");
    if (current.status !== "Active") throw new Invalid("This bill is cancelled", 409);
    throw new Invalid(`Only ${current.balance} is due on this bill`, 409);
};

/**
 * The latest 300 bills, or those whose number matches `q`. Counter staff get the bills they made themselves, plus any
 * one bill asked for by its full number (to take a balance or reprint): never a list that adds up to the shop's sales.
 */
const listBills = (user, q = "") => {
    const number = String(q).trim().toUpperCase();
    const match = number ? { number: new RegExp(escapeRegex(number), "i") } : {};
    const filter = user?.role !== "member" ? match : { $or: [{ ...match, createdBy: user._id }, ...(number ? [{ number }] : [])] };
    return Bill.find(filter).sort({ date: -1, number: -1 }).limit(300).populate("customer", "name phone").lean();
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
    const [rate, sales, stock, jobsDue, openJobs, karigars, customers, dues] = await Promise.all([
        rateOn(day),
        Bill.aggregate([{ $match: { status: "Active", date: { $gte: today(-29) } } }, { $group: { _id: "$date", total: { $sum: "$total" }, bills: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
        Item.aggregate([{ $match: { status: "In stock" } }, { $group: { _id: { metal: "$metal", purity: "$purity" }, pieces: { $sum: 1 }, netWt: { $sum: "$netWt" } } }]),
        Job.find({ status: { $nin: ["Delivered", "Cancelled"] }, dueDate: { $lte: today(3) } }).sort({ dueDate: 1 }).limit(20).populate("customer", "name phone").populate("karigar", "name").lean(),
        Job.countDocuments({ status: { $nin: ["Delivered", "Cancelled"] } }),
        karigarBalances(),
        Customer.find({ $or: [{ birthday: { $exists: true } }, { anniversary: { $exists: true } }] }).select("name phone birthday anniversary").limit(5000).lean(),
        Bill.aggregate([{ $match: { status: "Active", balance: { $gt: 0 } } }, { $group: { _id: null, amount: { $sum: "$balance" }, bills: { $sum: 1 } } }]),
    ]);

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

module.exports = { today, rateOn, quoteBill, createBill, cancelBill, addPayment, listBills, createGoldEntry, karigarBalances, dashboard };
