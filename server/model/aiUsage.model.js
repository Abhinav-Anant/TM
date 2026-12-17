const mongoose = require('mongoose');

/** One AI call: who asked, for which feature, and what it cost. Feeds the spend limit and the usage table. */
const aiUsageSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // null = the scheduled briefing run
    feature: { type: String, required: true },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    costUsd: { type: Number, default: 0 },
    ok: { type: Boolean, default: true },
}, { timestamps: true });

aiUsageSchema.index({ createdAt: -1 });
aiUsageSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.models.AiUsage || mongoose.model('AiUsage', aiUsageSchema);
