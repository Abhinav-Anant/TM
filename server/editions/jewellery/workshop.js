/** Job cards for custom orders and repairs: the advance, the "ready" message and the bill. */
const { Customer, Bill, Item, Karigar, Job, nextNumber, JOB_STATUSES, JOB_TYPES, PAY_MODES } = require("./models.js");
const { PURITIES, ratePerGram, priceItem, totals, grams, money } = require("./calc.js");
const rules = require("./invoicing.js");
const { cashOf, takeCash, giveBackCash, putBackCash, underLimit } = require("./cash.js");
const { Invalid, text, number, oneOf, date, id, found, today, photos } = require("./input.js");
const service = require("./service.js");
const messages = require("./messages.js");

const stonesFrom = (list) => (Array.isArray(list) ? list : []).slice(0, 30).map((s) => ({
    name: text(s?.name, "Stone", { required: true, max: 60 }),
    count: number(s?.count, "Stone count", { fallback: 1 }),
    carat: number(s?.carat, "Carat", { fallback: 0 }),
}));

const populated = (jobId) => Job.findById(jobId).populate("customer", "name phone").populate("karigar", "name").lean();

const fields = async (body) => ({
    type: oneOf(body.type, JOB_TYPES, "Type"),
    customer: found(await Customer.exists({ _id: id(body.customer, "Customer") }), "Customer")._id,
    description: text(body.description, "Description", { required: true }),
    purity: body.purity ? oneOf(body.purity, [...PURITIES.gold, ...PURITIES.silver], "Purity") : undefined,
    estWeight: number(body.estWeight, "Estimated weight", { fallback: 0 }),
    estimate: number(body.estimate, "Estimate", { fallback: 0 }),
    advance: money(number(body.advance, "Advance", { fallback: 0 })),
    advanceMode: oneOf(body.advanceMode || "UPI", PAY_MODES, "Advance paid by"),
    dueDate: date(body.dueDate, "Promised date", { required: true }),
    karigar: body.karigar ? found(await Karigar.exists({ _id: id(body.karigar, "Karigar") }), "Karigar")._id : null,
    photos: photos(body.photos),
    stones: stonesFrom(body.stones),
});

const cashAdvance = (job) => (job?.advanceMode === "Cash" ? job.advance : 0);

/** A card that is still open: not billed and not cancelled. Every write is conditional on this. */
const OPEN = { bill: null, status: { $ne: "Cancelled" } };
const mustBeOpen = (job) => {
    if (job.bill) throw new Invalid("This job is already billed", 409);
    if (job.status === "Cancelled") throw new Invalid("A cancelled job cannot be changed; make a new card", 409);
};

/** Creates (jobId null) or edits a card. A cash advance counts against the cash limit. */
const saveJob = async (jobId, body = {}, user) => {
    const next = await fields(body);
    if (!jobId) {
        const advanceDate = today();
        await takeCash(next.customer, advanceDate, cashAdvance(next));
        const job = await Job.create({ ...next, advanceDate, number: await nextNumber("job", "JOB-"), createdBy: user?._id });
        return populated(job._id);
    }
    const old = found(await Job.findById(id(jobId, "Job card")).lean(), "Job card");
    mustBeOpen(old);
    if (next.advance < (old.refund?.amount || 0)) throw new Invalid("The advance cannot be less than what was already paid back");
    // The day the money came in: today for a new advance, unchanged while the advance is.
    const same = cashAdvance(old) === cashAdvance(next) && String(old.customer) === String(next.customer);
    const advanceDate = same ? old.advanceDate : today();
    // The old figure is released first, so raising an advance needs room only for the new one.
    const move = async (from, fromDate, to, toDate) => {
        await giveBackCash(from.customer, fromDate, cashAdvance(from));
        try {
            await takeCash(to.customer, toDate, cashAdvance(to));
        } catch (error) {
            await putBackCash(from.customer, fromDate, cashAdvance(from));
            throw error;
        }
    };
    if (!same) await move(old, old.advanceDate, next, advanceDate);
    const { matchedCount } = await Job.updateOne({ _id: old._id, ...OPEN, advance: old.advance, advanceMode: old.advanceMode }, { ...next, advanceDate });
    if (!matchedCount) {
        if (!same) { await giveBackCash(next.customer, advanceDate, cashAdvance(next)); await putBackCash(old.customer, old.advanceDate, cashAdvance(old)); }
        throw new Invalid("This job was just changed; open it again", 409);
    }
    return populated(old._id);
};

/** Moves a card along. The first time it is Ready the customer is told; cancelling pays any advance back. */
const setStatus = async (jobId, status, user, refundMode) => {
    const next = oneOf(status, JOB_STATUSES, "Status");
    const mode = refundMode ? oneOf(refundMode, PAY_MODES, "Refund mode") : undefined;
    const job = found(await Job.findById(id(jobId, "Job card")).populate("customer", "name phone").lean(), "Job card");
    mustBeOpen(job);
    const before = await Job.findOneAndUpdate({ _id: job._id, ...OPEN }, { status: next }).lean();
    if (!before) throw new Invalid("This job was just changed; open it again", 409);
    if (next === "Cancelled" && before.advance > 0) {
        await Job.updateOne({ _id: job._id }, { refund: { amount: before.advance, mode: mode || before.advanceMode || "UPI", date: today() } });
        await giveBackCash(before.customer, before.advanceDate, cashAdvance(before));
    }
    if (next === "Ready") {
        const { modifiedCount } = await Job.updateOne({ _id: job._id, readyToldAt: null }, { readyToldAt: new Date() });
        if (modifiedCount) {
            const shop = await service.getShop();
            const result = await messages.send(job.customer.phone, `Namaste ${job.customer.name}, your ${job.type.toLowerCase()} (${job.number}) is ready for collection at ${shop.name}.`, user?._id);
            // Not sent (no gateway, phone not linked): try again the next time it is marked Ready.
            if (result !== "sent") await Job.updateOne({ _id: job._id }, { readyToldAt: null });
        }
    }
    return populated(job._id);
};

/**
 * The bill that closes a job. A repair is charged as job work (`amount`, 5%); a custom order is a sale of goods (metal
 * at today's rate plus making and stones, 3%). The advance counts as paid.
 */
const billJob = async (jobId, body = {}, user) => {
    const job = found(await Job.findById(id(jobId, "Job card")).lean(), "Job card");
    mustBeOpen(job);
    const customer = found(await Customer.findById(job.customer).lean(), "Customer");
    const day = today();

    let line, gstRate;
    if (job.type === "Repair") {
        const amount = money(number(body.amount, "Charges", { min: 1 }));
        gstRate = Number(process.env.REPAIR_GST_RATE || 5);
        line = { name: `Repair: ${job.description}`.slice(0, 100), hsn: rules.SAC_JOBWORK, netWt: 0, rate: 0, metalValue: 0, making: amount, stoneCharge: 0, amount };
    } else {
        if (!job.purity) throw new Invalid("Set the purity on the job card first");
        const rate = await service.rateOn(day);
        if (!rate) throw new Invalid("Set the gold and silver rate first");
        const metal = PURITIES.gold.includes(job.purity) ? "gold" : "silver";
        const piece = { netWt: grams(number(body.netWt, "Finished net weight", { min: 0.001 })), makingType: "flat",
            making: number(body.making, "Making charge", { fallback: 0 }), stoneCharge: number(body.stoneCharge, "Stone charge", { fallback: 0 }) };
        line = { name: job.description.slice(0, 100), hsn: rules.HSN_JEWELLERY, purity: job.purity, netWt: piece.netWt, ...priceItem(piece, ratePerGram(rate, metal, job.purity)) };
    }

    const taken = (Array.isArray(body.payments) ? body.payments : [])
        .map((p) => ({ mode: oneOf(p?.mode, PAY_MODES, "Payment mode"), amount: money(number(p?.amount, "Payment amount")), date: day }))
        .filter((p) => p.amount > 0);
    const gst = gstRate === undefined ? undefined : gstRate;
    const due = totals([line], gst === undefined ? {} : { gst });
    // What is still held: an earlier bill may have paid part of the advance back.
    const paidBack = job.refund?.amount || 0;
    const held = money(Math.max(0, job.advance - paidBack));
    const advance = Math.min(held, due.total);
    const excess = money(held - advance);
    const refund = excess > 0 ? { amount: money(paidBack + excess), date: day,
        mode: oneOf(body.refundMode || job.advanceMode || "UPI", PAY_MODES, "Refund mode") } : job.refund;
    const cashBefore = job.advanceMode === "Cash" ? advance : 0;
    underLimit(cashBefore + cashOf(taken));
    const payments = [...(advance > 0 ? [{ mode: "Advance", amount: advance, date: job.advanceDate }] : []), ...taken];
    const figures = totals([line], { ...(gst === undefined ? {} : { gst }), paid: payments.reduce((n, p) => n + p.amount, 0) });
    if (figures.balance < 0) throw new Invalid("The payments are more than the amount due");

    const bill = await service.issueBill({
        customer, body, user, date: day, lines: [line], figures, payments, cash: cashOf(taken), extra: { job: job._id, cashBefore },
        // One update claims the card, so it is billed once; the bill takes the id the card now points at.
        claim: async (billId) => {
            const { modifiedCount } = await Job.updateOne({ _id: job._id, ...OPEN, advance: job.advance },
                { bill: billId, status: "Delivered", ...(refund && { refund }) });
            if (!modifiedCount) throw new Invalid("This job was just changed or billed", 409);
        },
        undo: () => Job.updateOne({ _id: job._id }, { bill: null, status: job.status, refund: job.refund || null }),
    });
    return { ...bill.toObject(), refundDue: excess };
};

module.exports = { saveJob, setStatus, billJob };
