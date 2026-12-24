/**
 * Jewellery arithmetic. Pure, so the figures on a bill can be tested without a database. Money is rupees, weights are
 * grams. The GST treatment (3% on metal + making + stones, old gold taken off after tax) must be confirmed by the
 * firm's accountant before live billing; GST_RATE changes the percentage.
 */
const PURITIES = { gold: ["24K", "22K", "18K"], silver: ["999", "925"] };
const MAKING_TYPES = ["perGram", "percent", "flat"];
const gstRate = () => {
    const rate = Number(process.env.GST_RATE || 3);
    if (!Number.isFinite(rate) || rate < 0) throw new Error("GST_RATE must be a number");
    return rate;
};

const money = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const grams = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;

/** Rupees per gram for this metal and purity from a day's rate. 925 silver is priced off the 999 rate. */
const ratePerGram = (rate, metal, purity) => {
    if (!rate) return null;
    if (metal === "silver") return money(rate.silver * (purity === "925" ? 0.925 : 1));
    return { "24K": rate.gold24, "22K": rate.gold22, "18K": rate.gold18 }[purity] ?? null;
};

/** One bill line for a tagged piece at `rate` rupees per gram. */
const priceItem = (item, rate) => {
    const metalValue = money(item.netWt * rate);
    const making = money(item.makingType === "perGram" ? item.netWt * item.making
        : item.makingType === "percent" ? metalValue * item.making / 100 : item.making);
    const stoneCharge = money(item.stoneCharge || 0);
    return { rate, metalValue, making, stoneCharge, amount: money(metalValue + making + stoneCharge) };
};

/** Totals for priced lines. The payable amount is rounded to the rupee. */
const totals = (lines, { discount = 0, oldGoldValue = 0, paid = 0, gst = gstRate() } = {}) => {
    const subtotal = money(lines.reduce((sum, l) => sum + l.amount, 0));
    const taxable = money(subtotal - discount);
    const tax = money(taxable * gst / 100);
    const total = Math.round(taxable + tax - oldGoldValue);
    return { subtotal, discount: money(discount), taxable, gstRate: gst, gst: tax, oldGoldValue: money(oldGoldValue), total, paid: money(paid), balance: money(total - paid) };
};

/** Pure gold in a weight of a given karat, the unit a karigar's account is kept in. */
const fineWeight = (weight, purity) => grams(weight * Number.parseInt(purity, 10) / 24);

module.exports = { PURITIES, MAKING_TYPES, money, grams, ratePerGram, priceItem, totals, fineWeight };
