const mongoose = require('mongoose');

const RETENTION_DAYS = 30;

// One line per change a non-admin makes (see utils/audit.js). MongoDB deletes lines older than
// RETENTION_DAYS on its own via the TTL index, so nothing has to prune it.
const auditLogSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Kept as text so the line still reads right after the account is renamed or deleted.
    name: { type: String, default: "" },
    email: { type: String, default: "" },
    role: { type: String, default: "" },
    action: { type: String, required: true },
    method: String,
    path: String,
    // The record acted on, when the URL names one: { kind: "tasks", id }.
    target: { kind: String, id: mongoose.Schema.Types.ObjectId },
    status: Number,
    ip: String,
    at: { type: Date, default: Date.now },
}, { versionKey: false });

auditLogSchema.index({ at: 1 }, { expireAfterSeconds: RETENTION_DAYS * 24 * 60 * 60 });
auditLogSchema.index({ user: 1, at: -1 });

const AuditLog = mongoose.model("AuditLog", auditLogSchema);
AuditLog.RETENTION_DAYS = RETENTION_DAYS;

module.exports = AuditLog;
