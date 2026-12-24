/**
 * Small helpers for writing chat lookups (see chat.js). Each lookup is read-only, runs with the asking
 * manager's own access, and returns { columns, rows, total, searched, link, summary }.
 */
const MAX_ROWS = 25;   // shown and sent to the AI; `total` is always the full count
const MAX_SCAN = 3000; // most records read for totals by group

/** A problem the AI should hear about ("no person matching X"). */
const stop = (message) => Object.assign(new Error(message), { lookupMessage: message });

const escape = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const like = (text) => new RegExp(escape(String(text).trim().slice(0, 80)), "i");

const day = (value) => (value ? new Date(value).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : "");
const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** "2026-12-01" as the start (or end) of that India day; null when not given. */
const bound = (text, end = false) => {
    if (!text) return null;
    const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T${end ? "23:59:59.999" : "00:00:00"}+05:30`) : null;
    if (!at || Number.isNaN(at.getTime())) throw stop("Dates must be YYYY-MM-DD.");
    return at;
};
const range = (from, to) => {
    const at = { ...(from && { $gte: bound(from) }), ...(to && { $lte: bound(to, true) }) };
    return from || to ? at : null;
};
const spanWords = (label, from, to) => (from || to ? `${label} ${from ? `from ${day(bound(from))}` : ""}${to ? ` to ${day(bound(to))}` : ""}`.replace(/\s+/g, " ") : null);

const oneOf = (value, list, what) => {
    if (value === undefined || value === null || value === "") return null;
    const hit = list.find((v) => v.toLowerCase() === String(value).toLowerCase());
    if (!hit) throw stop(`${what} must be one of: ${list.join(", ")}.`);
    return hit;
};

/** The JSON schema of a lookup's inputs: every one optional. `props` maps name → description or [values]. */
const inputs = (props) => ({
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(Object.entries(props).map(([name, spec]) => [name,
        Array.isArray(spec) ? { type: "string", enum: spec } : { type: "string", description: spec }])),
});

const columns = (...pairs) => pairs.map(([key, label, isPrivate]) => ({ key, label, ...(isPrivate && { private: true }) }));

/**
 * Records counted by group: `keys(record)` names the groups it belongs to, `amount(record)` is summed when given.
 * Returns a ready lookup result.
 */
const grouped = ({ records, label, keys, amount, searched, link, noun }) => {
    const groups = new Map();
    for (const record of records) {
        for (const key of [keys(record)].flat()) {
            const g = groups.get(key) || { group: key, count: 0, sum: 0 };
            g.count += 1;
            g.sum += amount ? Number(amount(record)) || 0 : 0;
            groups.set(key, g);
        }
    }
    const all = [...groups.values()].sort((a, b) => (amount ? b.sum - a.sum : 0) || b.count - a.count);
    const rows = all.slice(0, MAX_ROWS).map((g) => ({ group: g.group, count: g.count, ...(amount && { sum: rupees(g.sum) }) }));
    const total = records.length;
    const sum = amount && records.reduce((n, r) => n + (Number(amount(r)) || 0), 0);
    return {
        columns: columns(["group", label], ["count", noun], ...(amount ? [["sum", "Amount"]] : [])),
        rows,
        total,
        searched: [...searched, `by ${label.toLowerCase()}`],
        link,
        summary: [`${total} ${noun.toLowerCase()} in all${amount ? `, worth ${rupees(sum)}` : ""}.`],
    };
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

module.exports = { MAX_ROWS, MAX_SCAN, stop, like, day, rupees, bound, range, spanWords, oneOf, inputs, columns, grouped, plural };
