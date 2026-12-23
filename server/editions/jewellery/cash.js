/**
 * Cash taken per person per day, so the shop never receives two lakh or more from one buyer. Every place that takes
 * cash reserves it here first; the conditional update means two counters cannot slip past the limit together.
 */
const { CashDay } = require("./models.js");
const { CASH_LIMIT } = require("./invoicing.js");
const { Invalid } = require("./input.js");

const cashOf = (payments = []) => payments.reduce((sum, p) => sum + (p.mode === "Cash" ? p.amount : 0), 0);
const refuse = () => new Invalid(`Cash from one customer must stay under ₹${CASH_LIMIT.toLocaleString("en-IN")} a day. Take the rest by UPI, card or bank.`, 409);

const takeCash = async (customer, date, amount) => {
    if (!(amount > 0)) return;
    if (amount >= CASH_LIMIT) throw refuse();
    const _id = `${customer}:${date}`;
    try {
        await CashDay.updateOne({ _id, total: { $lt: CASH_LIMIT - amount } }, { $inc: { total: amount } }, { upsert: true });
    } catch (error) {
        // The day's row exists and the filter did not match it: the upsert collides, which means "over the limit".
        if (error.code !== 11000) throw error;
        const { modifiedCount } = await CashDay.updateOne({ _id, total: { $lt: CASH_LIMIT - amount } }, { $inc: { total: amount } });
        if (!modifiedCount) throw refuse();
    }
};
/** Undoes a `giveBackCash`: the money was already counted, so no limit applies. */
const putBackCash = async (customer, date, amount) => {
    if (amount > 0) await CashDay.updateOne({ _id: `${customer}:${date}` }, { $inc: { total: amount } }, { upsert: true });
};
const giveBackCash = async (customer, date, amount) => {
    if (amount > 0) await CashDay.updateOne({ _id: `${customer}:${date}` }, { $inc: { total: -amount } });
};

/** The limit also applies to one sale, job or scheme as a whole, however many days it is paid over. */
const underLimit = (total) => { if (total >= CASH_LIMIT) throw refuse(); };

module.exports = { cashOf, takeCash, giveBackCash, putBackCash, underLimit, refuse };
