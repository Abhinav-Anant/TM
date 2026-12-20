const mongoose = require('mongoose');

/**
 * The admin's company settings (Settings page). One document (_id "app"). Every field is optional: a missing
 * one falls back to the server .env, then to the built-in default (see utils/appSettings.js), so a deployment
 * behaves exactly as before until an admin saves something.
 * The AI key and model are never stored here; AI switches have their own document (aiSetting.model.js).
 */
const appSettingSchema = new mongoose.Schema({
    _id: { type: String, default: 'app' },
    companyName: { type: String, trim: true, maxlength: 60 },
    // The company mailbox. The password is sealed with secretBox and never read back to the browser.
    smtp: {
        host: String,
        port: Number,
        secure: Boolean,
        user: String,
        from: String,
        passSealed: { type: String, select: false },
    },
    whatsapp: {
        // The person whose linked phone sends alerts that have no sender of their own.
        companyUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    },
    reminders: {
        windowHours: Number,
        escalateAfterDays: Number,
        ackRemindHours: Number,
    },
    // { <event>: { inApp, whatsapp, email, push } } company-wide defaults; each person's own choices still win.
    notificationDefaults: { type: mongoose.Schema.Types.Mixed },
}, { timestamps: true, minimize: true });

module.exports = mongoose.models.AppSetting || mongoose.model('AppSetting', appSettingSchema);
