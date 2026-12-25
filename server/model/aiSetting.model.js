const mongoose = require('mongoose');

/**
 * The admin's AI switches. One document (_id "ai"); missing fields fall back to the defaults below,
 * so a fresh install works without anyone saving the settings page first.
 * Which model runs, and the API key, live in the server .env only: never stored here or shown in the app.
 */
const aiSettingSchema = new mongoose.Schema({
    _id: { type: String, default: 'ai' },
    enabled: { type: Boolean, default: true },
    // Per feature: the dashboard briefing, department / project health, "Explain this report".
    briefing: { type: Boolean, default: true },
    health: { type: Boolean, default: true },
    reports: { type: Boolean, default: true },
    // "Ask your AI": the manager chat on every page.
    chat: { type: Boolean, default: true },
    // Drafting and changing process designs from a plain-words description (admins).
    processes: { type: Boolean, default: true },
    // Jewellery edition: shop briefing, questions, message drafts, reading bills and orders.
    shop: { type: Boolean, default: true },
    // The morning briefing as a WhatsApp / email / push message to every manager (each person's
    // notification preferences still decide which channels). Off until an admin turns it on.
    briefingMessage: { type: Boolean, default: false },
    briefingTime: { type: String, default: '09:00', match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    // The IST day the morning message last went out: the claim that stops a second send.
    briefingSentDay: { type: String, default: null },
    // Hard stop for the month, in US dollars. 0 = no AI calls at all.
    monthlyLimitUsd: { type: Number, default: 5, min: 0, max: 1000 },
}, { timestamps: true });

module.exports = mongoose.models.AiSetting || mongoose.model('AiSetting', aiSettingSchema);
