/** Sales register, GST summary, stock value and the Tally import file. Every figure comes from the saved records. */
const { Bill, Return, Item, Lot, Rate } = require("./models.js");
const { ratePerGram, money, grams } = require("./calc.js");
const { date, today } = require("./input.js");

const range = (query = {}) => {
    const to = date(query.to, "To") || today();
    const from = date(query.from, "From") || `${to.slice(0, 7)}-01`;
    return { from, to };
};
const load = async (query) => {
    const { from, to } = range(query);
    const between = { date: { $gte: from, $lte: to } };
    const [bills, returns] = await Promise.all([
        Bill.find(between).sort({ date: 1, createdAt: 1 }).populate("customer", "name gstin").lean(),
        Return.find(between).sort({ date: 1, createdAt: 1 }).populate("customer", "name gstin").lean(),
    ]);
    return { from, to, bills: bills.filter((b) => b.status === "Active"), cancelled: bills.filter((b) => b.status !== "Active"), returns };
};

/** One row per bill, and one negative row per credit note. */
const salesRegister = async (query) => {
    const { bills, cancelled, returns } = await load(query);
    const row = (d, sign, type) => ({
        date: d.date, type, number: d.number, customer: d.customer?.name || "", gstin: d.customer?.gstin || "",
        taxable: sign * d.taxable, cgst: sign * (d.cgst || 0), sgst: sign * (d.sgst || 0), igst: sign * (d.igst || 0),
        oldGold: sign * (d.oldGoldValue || 0), total: sign * d.total,
    });
    // A cancelled bill keeps its line, at zero, so the invoice numbers have no unexplained gaps.
    const sales = [...bills.map((b) => row(b, 1, "Sale")), ...cancelled.map((b) => row(b, 0, "Cancelled"))].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
    return [...sales, ...returns.map((r) => row(r, -1, "Credit note"))];
};

/** Tax by rate, net of credit notes, for the accountant's return. */
const gstSummary = async (query) => {
    const { from, to, bills, returns } = await load(query);
    const byRate = new Map();
    for (const [list, sign] of [[bills, 1], [returns, -1]]) {
        for (const d of list) {
            const row = byRate.get(d.gstRate) || { rate: d.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
            for (const key of ["taxable", "cgst", "sgst", "igst"]) row[key] = money(row[key] + sign * (d[key] || 0));
            byRate.set(d.gstRate, row);
        }
    }
    return { from, to, rows: [...byRate.values()].sort((a, b) => a.rate - b.rate) };
};

/** Metal value of everything in the shop at today's rate, with how long pieces have been waiting. */
const stockValue = async () => {
    const [rate, items, lots] = await Promise.all([
        Rate.findOne({ date: { $lte: today() } }).sort({ date: -1 }).lean(),
        Item.find({ status: { $ne: "Sold" } }).select("metal purity netWt stoneCharge createdAt tag name").lean(),
        Lot.find({ kind: "Metal", qty: { $gt: 0 } }).select("name qty unit purity").lean(),
    ]);
    const valueOf = (i) => (rate ? money(i.netWt * (ratePerGram(rate, i.metal, i.purity) || 0)) : 0);
    const old = Date.now() - 180 * 86400000;
    return {
        rateDate: rate?.date || null, pieces: items.length, netWt: grams(items.reduce((n, i) => n + i.netWt, 0)),
        total: money(items.reduce((n, i) => n + valueOf(i), 0)), lots,
        ageing: items.filter((i) => i.createdAt < old).map((i) => ({ tag: i.tag, name: i.name, netWt: i.netWt, value: valueOf(i) })),
    };
};

const xml = (s) => String(s ?? "").replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);
/** Tally's convention: a debit is "deemed positive" with a negative amount, a credit the opposite. */
const entry = (ledger, amount) => (Math.abs(amount) < 0.005 ? "" :
    `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xml(ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${amount < 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${amount.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`);
const voucher = (d, type, sign) => {
    const party = d.customer?.name || "Cash sales";
    const tax = (d.cgst || 0) + (d.sgst || 0) + (d.igst || 0);
    const roundOff = money(d.total - (d.taxable + tax - (d.oldGoldValue || 0)));
    return `<TALLYMESSAGE><VOUCHER VCHTYPE="${type}" ACTION="Create"><DATE>${d.date.replaceAll("-", "")}</DATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME>`
        + `<VOUCHERNUMBER>${xml(d.number)}</VOUCHERNUMBER><PARTYLEDGERNAME>${xml(party)}</PARTYLEDGERNAME>`
        + entry(party, -sign * d.total) + entry("Jewellery Sales", sign * d.taxable) + entry("Output CGST", sign * (d.cgst || 0))
        + entry("Output SGST", sign * (d.sgst || 0)) + entry("Output IGST", sign * (d.igst || 0))
        + entry("Old Gold Purchase", -sign * (d.oldGoldValue || 0)) + entry("Round Off", sign * roundOff)
        + "</VOUCHER></TALLYMESSAGE>";
};
/** Vouchers for Tally's XML import. The ledgers named here must exist in Tally, or the accountant maps them. */
const tallyXml = async (query) => {
    const { bills, returns } = await load(query);
    return '<?xml version="1.0" encoding="UTF-8"?><ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>'
        + "<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>"
        + bills.map((b) => voucher(b, "Sales", 1)).join("") + returns.map((r) => voucher(r, "Credit Note", -1)).join("")
        + "</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>";
};

module.exports = { range, salesRegister, gstSummary, stockValue, tallyXml };
