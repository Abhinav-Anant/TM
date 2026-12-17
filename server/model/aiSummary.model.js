const mongoose = require('mongoose');

/**
 * A written summary kept so the same screen does not pay for the same words twice.
 * `key` names what it summarises for whom (e.g. "briefing:<user>:2026-12-17"); Mongo drops it after `expireAt`.
 */
const aiSummarySchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true },
    text: { type: String, required: true },
    expireAt: { type: Date, required: true },
}, { timestamps: true });

aiSummarySchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.AiSummary || mongoose.model('AiSummary', aiSummarySchema);
