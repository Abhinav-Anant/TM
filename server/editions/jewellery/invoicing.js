/**
 * Indian invoice rules, kept pure. They must be confirmed by the firm's accountant before live billing:
 * jewellery is HSN 7113 (3%), repair and job work 5%; PAN is required for a sale above two lakh (Income-tax Rules 2026,
 * r.159) and under two lakh may be taken in cash from one person in a day (Income-tax Act 2025, s.186).
 */
const HSN_JEWELLERY = "7113";
const SAC_JOBWORK = "9988";
const CASH_LIMIT = 200000;
const PAN_ABOVE = 200000;
const ADDRESS_FROM = 50000;
const PAN_PATTERN = /^[A-Z]{5}\d{4}[A-Z]$/;
const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/;

/** "26-27" for any day from 1 April 2026 to 31 March 2027. */
const fiscalYear = (day) => {
    const [year, month] = day.split("-").map(Number);
    const start = month >= 4 ? year : year - 1;
    return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
};

const paise = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
/** The tax on a bill as CGST + SGST inside the shop's state, IGST outside it. An odd paisa goes to CGST. */
const splitTax = (gst, interState) => {
    if (interState) return { cgst: 0, sgst: 0, igst: paise(gst) };
    const cgst = Math.ceil(Math.round(gst * 100) / 2) / 100;
    return { cgst, sgst: paise(gst - cgst), igst: 0 };
};

/** A sale is between states only when both state codes are known and differ. */
const isInterState = (shopGstin, buyerGstin) => Boolean(shopGstin && buyerGstin && shopGstin.slice(0, 2) !== buyerGstin.slice(0, 2));

module.exports = { HSN_JEWELLERY, SAC_JOBWORK, CASH_LIMIT, PAN_ABOVE, ADDRESS_FROM, PAN_PATTERN, GSTIN_PATTERN, fiscalYear, splitTax, isInterState };
