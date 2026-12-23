/** Request values are read through these, so a body can never smuggle in a query operator or a NaN. */
const mongoose = require("mongoose");
const { istDayKey } = require("../../utils/workTime.js");
const { AiUnavailable } = require("../../utils/ai.js");

class Invalid extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
}
const text = (v, label, { required = false, max = 1000 } = {}) => {
    const s = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
    if (required && !s) throw new Invalid(`${label} is required`);
    return s.slice(0, max);
};
const number = (v, label, { min = 0, fallback } = {}) => {
    if ((v === undefined || v === null || v === "") && fallback !== undefined) return fallback;
    const n = typeof v === "number" || typeof v === "string" ? Number(v) : NaN;
    if (!Number.isFinite(n) || n < min || v === "") throw new Invalid(`${label} must be a number of at least ${min}`);
    return n;
};
const oneOf = (v, list, label) => {
    if (!list.includes(v)) throw new Invalid(`${label} must be one of ${list.join(", ")}`);
    return v;
};
const date = (v, label, { required = false } = {}) => {
    if (!v && !required) return undefined;
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) throw new Invalid(`${label} must be a date`);
    return v;
};
const id = (v, label) => {
    if (typeof v !== "string" || !mongoose.isValidObjectId(v)) throw new Invalid(`${label} not found`, 404);
    return v;
};
const found = (doc, label) => {
    if (!doc) throw new Invalid(`${label} not found`, 404);
    return doc;
};
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Today (or `offset` days from it) as the India calendar has it. */
const today = (offset = 0) => istDayKey(Date.now() + offset * 86400000);

/** Wraps a handler: a bad request answers 4xx with its reason, anything else 500. */
const handle = (fn) => async (req, res) => {
    try {
        await fn(req, res);
    } catch (error) {
        if (error instanceof Invalid) return res.status(error.status).json({ message: error.message });
        if (error instanceof AiUnavailable) return res.status(503).json({ message: error.message, reason: error.reason });
        if (error.code === 11000) return res.status(409).json({ message: "That already exists" });
        if (error.name === "ValidationError") return res.status(400).json({ message: error.message });
        console.error("jewellery:", error);
        res.status(500).json({ message: "Server error" });
    }
};

/** Up to six pictures, each one this app stored itself. */
const photos = (list) => (Array.isArray(list) ? list : []).slice(0, 6).map((url) => {
    if (typeof url !== "string" || !/^\/api\/files\/[a-f0-9]{24}\/[^\s?#]+$/.test(url)) throw new Invalid("That photo was not uploaded here");
    return url;
});

module.exports = { photos, Invalid, text, number, oneOf, date, id, found, escapeRegex, today, handle };
