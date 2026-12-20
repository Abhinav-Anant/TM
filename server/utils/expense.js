/**
 * Expense claim rules with no database: what a valid claim is, and who approves it.
 * The controller loads the people; these functions decide.
 */
const CATEGORIES = ["Travel", "Fuel", "Food", "Office supplies", "Client entertainment", "Other"];
const PAY_METHODS = ["Cash", "UPI", "Bank transfer", "Other"];
const MAX_AMOUNT = 1000000;
const MAX_RECEIPTS = 5;
const MAX_AGE_DAYS = 366;
const FILE_URL_RE = /^\/api\/files\/([0-9a-f]{24})(\/[^/]*)?$/;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
const validDay = (s) => DAY_RE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/**
 * Checks a claim as the client sends it. `today` is the IST day ("YYYY-MM-DD"); a receipt is needed above `receiptAbove` rupees.
 * Returns { error } or the cleaned fields.
 */
const parseClaim = (body = {}, { today, receiptAbove }) => {
    const spentOn = String(body.spentOn ?? "").trim();
    if (!validDay(spentOn)) return { error: "Give the date you spent it (YYYY-MM-DD)" };
    if (spentOn > today) return { error: "The date can't be in the future" };
    if (dayNumber(today) - dayNumber(spentOn) > MAX_AGE_DAYS) return { error: "Claims must be filed within a year of spending" };

    const raw = body.amount;
    const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
    if (!Number.isFinite(n) || n <= 0) return { error: "Enter the amount in rupees" };
    const amount = Math.round(n * 100) / 100;
    if (amount <= 0) return { error: "Enter the amount in rupees" };
    if (amount > MAX_AMOUNT) return { error: "Amounts over ₹10,00,000 can't be claimed here" };

    const category = String(body.category ?? "");
    if (!CATEGORIES.includes(category)) return { error: `Category must be one of: ${CATEGORIES.join(", ")}` };

    const description = String(body.description ?? "").trim();
    if (!description) return { error: "Say what the money was spent on" };
    if (description.length > 300) return { error: "Keep the description under 300 characters" };

    const list = Array.isArray(body.receipts) ? body.receipts.map(String) : [];
    if (list.some((u) => !FILE_URL_RE.test(u))) return { error: "Receipts must be files uploaded here" };
    const receipts = [...new Set(list)];
    if (receipts.length > MAX_RECEIPTS) return { error: `Attach at most ${MAX_RECEIPTS} receipts` };
    if (amount > receiptAbove && receipts.length === 0) return { error: `Attach a receipt for claims over ₹${receiptAbove}` };

    return {
        spentOn, amount, category, description, receipts,
        department: body.department ? String(body.department) : null,
        project: body.project ? String(body.project) : null,
    };
};

/**
 * Who decides a claim, fixed when it is filed.
 *   head  - a member's claim: the active heads of the claim's department (never the claimant)
 *   admin - a head's or admin's claim, or a department with no head: the other active admins
 *   self  - the only admin's own claim: nobody else could approve it, so it is approved at once
 * headIds: active heads of `departmentId`; otherAdminIds: active admins other than the claimant.
 */
const approvalRoute = ({ claimant, departmentId, headIds = [], otherAdminIds = [] }) => {
    const me = String(claimant._id);
    const headsHere = (claimant.memberships || []).some((m) => m.head && String(m.department?._id || m.department) === String(departmentId));
    const isManager = claimant.role === "admin" || claimant.role === "head" || headsHere;
    const heads = headIds.map(String).filter((id) => id !== me);
    if (!isManager && departmentId && heads.length) return { route: "head", approverIds: heads };
    const admins = otherAdminIds.map(String).filter((id) => id !== me);
    if (admins.length) return { route: "admin", approverIds: admins };
    return { route: "self", approverIds: [] };
};

module.exports = { CATEGORIES, PAY_METHODS, FILE_URL_RE, parseClaim, approvalRoute };
