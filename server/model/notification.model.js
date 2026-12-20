const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    task: { type: mongoose.Schema.Types.ObjectId, ref: "Task" },
    // Set instead of `task` for alerts about a lead (acknowledged messages on a lead).
    lead: { type: mongoose.Schema.Types.ObjectId, ref: "Lead" },
    // Set for resource-booking alerts; the bell opens the Bookings page.
    booking: { type: mongoose.Schema.Types.ObjectId, ref: "Booking" },
    // Set for expense-claim alerts; the bell opens the Expenses page.
    expense: { type: mongoose.Schema.Types.ObjectId, ref: "Expense" },
    type: {
        type: String,
        enum: ['assigned', 'reassigned', 'mention', 'updated', 'status', 'comment', 'deadline', 'overdue', 'review', 'approved', 'completed', 'blocked', 'escalation', 'message', 'acknowledged', 'ack_reminder', 'booking_request', 'booking_approved', 'booking_rejected', 'booking_cancelled', 'booking_reminder', 'expense_submitted', 'expense_approved', 'expense_rejected', 'expense_paid', 'expense_withdrawn', 'expense_reminder', 'expense_escalated', 'briefing', 'digest'],
        required: true,
    },
    // The preference key this was sent under (a 'deadline' is due_today or due_tomorrow).
    event: { type: String, default: null },
    title: { type: String, required: true },
    message: { type: String, default: "" },
    read: { type: Boolean, default: false },
},
{
    timestamps: true
});

notificationSchema.index({ user: 1, createdAt: -1 });
notificationSchema.index({ task: 1, type: 1 });

const Notification = mongoose.model("Notification", notificationSchema);

module.exports = Notification;
