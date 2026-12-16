const mongoose = require('mongoose');

/**
 * One reservation of one resource for a time span. Pending and approved bookings hold the slot;
 * rejected and cancelled ones are kept for history and the utilisation report.
 */
const STATUSES = ["pending", "approved", "rejected", "cancelled"];
const HOLDS_SLOT = ["pending", "approved"];

const bookingSchema = new mongoose.Schema({
    resource: { type: mongoose.Schema.Types.ObjectId, ref: "Resource", required: true },
    bookedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    start: { type: Date, required: true },
    end: { type: Date, required: true },
    purpose: { type: String, required: true, trim: true, maxlength: 300 },
    status: { type: String, enum: STATUSES, default: "pending" },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, trim: true, maxlength: 300, default: "" },
    // Rejected by the system because nobody decided in time.
    autoRejected: { type: Boolean, default: false },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    cancelledAt: { type: Date, default: null },
    reminderSentAt: { type: Date, default: null },
},
{
    timestamps: true
});

// clash check and calendar range: bookings of a resource that overlap [start, end)
bookingSchema.index({ resource: 1, status: 1, start: 1, end: 1 });
bookingSchema.index({ start: 1, end: 1 });
bookingSchema.index({ bookedBy: 1, start: -1 });
// auto-reject / reminder scans
bookingSchema.index({ status: 1, createdAt: 1 });

const Booking = mongoose.model("Booking", bookingSchema);
Booking.STATUSES = STATUSES;
Booking.HOLDS_SLOT = HOLDS_SLOT;
module.exports = Booking;
