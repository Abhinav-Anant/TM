const mongoose = require('mongoose');

/**
 * Something people book: a meeting room, a projector, a company car. Admins manage the list.
 * When `requiresApproval` is on, a booking waits for `approver` (or any admin) before it counts as confirmed;
 * a pending request still holds its slot so two people can't ask for the same hour.
 */
const TYPES = ["Room", "Equipment", "Vehicle", "Other"];

const resourceSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 80 },
    type: { type: String, enum: TYPES, default: "Room" },
    location: { type: String, trim: true, maxlength: 120, default: "" },
    capacity: { type: Number, min: 0, max: 10000, default: null },
    notes: { type: String, trim: true, maxlength: 500, default: "" },
    active: { type: Boolean, default: true },
    requiresApproval: { type: Boolean, default: false },
    approver: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Short per-resource lock taken while a booking is checked for clashes and saved (see booking.controller).
    lockedUntil: { type: Date, default: null, select: false },
},
{
    timestamps: true
});

// One "Meeting Room", however it is capitalised.
resourceSchema.index({ name: 1 }, { unique: true, collation: { locale: "en", strength: 2 } });

const Resource = mongoose.model("Resource", resourceSchema);
Resource.TYPES = TYPES;
module.exports = Resource;
