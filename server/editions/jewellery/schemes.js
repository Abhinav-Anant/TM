/**
 * Monthly gold savings schemes. At most eleven instalments, so the money is never held a year or more (longer schemes
 * are deposits under company law). The bonus is earned only when every instalment is paid; it is used on a purchase.
 */
const { Customer, Scheme, nextNumber, PAY_MODES } = require("./models.js");
const { money } = require("./calc.js");
const { takeCash, giveBackCash } = require("./cash.js");
const { Invalid, number, oneOf, id, found, today } = require("./input.js");

const MAX_MONTHS = 11;
const paidIn = (s) => money(s.instalments.reduce((n, i) => n + i.amount, 0));
/** What the member can spend: the money paid, plus the bonus once every month is in. */
const value = (s) => money(paidIn(s) + (s.instalments.length >= s.months ? s.bonus : 0));

const get = async (schemeId) => found(await Scheme.findById(id(schemeId, "Scheme")).lean(), "Scheme");

const join = async (body = {}, user) => {
    const customer = found(await Customer.exists({ _id: id(body.customer, "Customer") }), "Customer")._id;
    const months = number(body.months, "Months", { min: 1 });
    if (!Number.isInteger(months) || months > MAX_MONTHS) throw new Invalid(`A scheme runs for at most ${MAX_MONTHS} months`);
    const monthly = money(number(body.monthly, "Monthly amount", { min: 1 }));
    const bonus = money(number(body.bonus, "Bonus", { fallback: 0 }));
    if (bonus > monthly) throw new Invalid("The bonus cannot be more than one instalment");
    return Scheme.create({ number: await nextNumber("scheme", "SCH-"), customer, monthly, months, bonus, startDate: today(), instalments: [], createdBy: user?._id });
};

const pay = async (schemeId, body = {}) => {
    const scheme = await get(schemeId);
    if (scheme.status !== "Active") throw new Invalid(`This scheme is ${scheme.status.toLowerCase()}`, 409);
    if (scheme.instalments.length >= scheme.months) throw new Invalid("Every instalment is already paid", 409);
    const mode = oneOf(body.mode, PAY_MODES, "Payment mode");
    const cash = mode === "Cash" ? scheme.monthly : 0;
    await takeCash(scheme.customer, today(), cash);
    // Only if nobody else took this instalment meanwhile.
    const updated = await Scheme.findOneAndUpdate({ _id: scheme._id, status: "Active", instalments: { $size: scheme.instalments.length } },
        { $push: { instalments: { date: today(), amount: scheme.monthly, mode } } }, { new: true });
    if (updated) return updated;
    await giveBackCash(scheme.customer, today(), cash);
    throw new Invalid("This instalment was just recorded", 409);
};

/** Ends a scheme early: what was paid goes back, without the bonus. */
const close = async (schemeId, body = {}) => {
    const scheme = await get(schemeId);
    const refundMode = oneOf(body.refundMode || "Bank transfer", PAY_MODES, "Refund mode");
    return found(await Scheme.findOneAndUpdate({ _id: scheme._id, status: "Active", instalments: { $size: scheme.instalments.length } },
        { status: "Closed", refunded: paidIn(scheme), refundMode }, { new: true }), "Active scheme");
};

module.exports = { MAX_MONTHS, paidIn, value, get, join, pay, close };
