const mongoose = require('mongoose');

/**
 * A one-to-one message about one task or one lead (never both), optionally
 * asking the recipient to acknowledge it. Kept in its own collection rather
 * than embedded like task comments so "needs your acknowledgement" and
 * "waiting on others" are single indexed queries across every record.
 *
 * Append-only: never edited or deleted (except with the task / lead it belongs to),
 * so the record's history stays honest.
 */
const messageSchema = new mongoose.Schema({
    task: { type: mongoose.Schema.Types.ObjectId, ref: "Task", default: null },
    lead: { type: mongoose.Schema.Types.ObjectId, ref: "Lead", default: null },
    from: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    to: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    text: { type: String, required: true, trim: true, maxlength: 2000 },
    requireAck: { type: Boolean, default: true },
    ackAt: { type: Date, default: null },
    ackNote: { type: String, trim: true, maxlength: 500, default: "" },
    // Set when the one "still waiting" reminder went out.
    remindedAt: { type: Date, default: null },
},
{
    timestamps: true
});

messageSchema.index({ task: 1, createdAt: 1 });
messageSchema.index({ lead: 1, createdAt: 1 });
// pending (to) / waiting (from) / reminder scan
messageSchema.index({ to: 1, requireAck: 1, ackAt: 1 });
messageSchema.index({ from: 1, requireAck: 1, ackAt: 1 });

module.exports = mongoose.model("Message", messageSchema);
