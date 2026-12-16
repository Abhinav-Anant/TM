const mongoose = require('mongoose');
const Booking = require('../model/booking.model.js');
const Resource = require('../model/resource.model.js');
const User = require('../model/user.model.js');
const { notify } = require('../utils/notify.js');
const { formatDateTime } = require('../utils/workTime.js');
const { clashFilter, parseSpan } = require('../utils/booking.js');

const fail = (res, error) => res.status(500).json({ message: "Server error", error: error.message });
const idStr = (v) => String(v?._id || v || "");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const LOCK_MS = 5000;
const LOCK_TRIES = 40; // x 50ms: a clash check is a few ms, so a 2s wait means something is badly wrong

/**
 * Runs `fn` while holding a short lock on one resource, so two people booking the same slot at the
 * same moment can't both pass the clash check. Production runs a standalone MongoDB (no transactions),
 * hence the lock field rather than a transaction. The lock expires on its own if an instance dies holding it.
 * Returns fn's result, or { busy: true } if the lock could not be taken.
 */
const withResourceLock = async (resourceId, fn) => {
    for (let attempt = 0; attempt < LOCK_TRIES; attempt += 1) {
        const now = new Date();
        const until = new Date(now.getTime() + LOCK_MS);
        const taken = await Resource.updateOne(
            { _id: resourceId, $or: [{ lockedUntil: null }, { lockedUntil: { $exists: false } }, { lockedUntil: { $lte: now } }] },
            { $set: { lockedUntil: until } },
        );
        if (taken.modifiedCount === 1) {
            try {
                return await fn();
            } finally {
                await Resource.updateOne({ _id: resourceId, lockedUntil: until }, { $set: { lockedUntil: null } });
            }
        }
        await sleep(50);
    }
    return { busy: true };
};

/** Who decides a booking of this resource: its approver while they are active, otherwise the admins. */
const approversFor = async (resource) => {
    if (resource.approver) {
        const approver = await User.findOne({ _id: idStr(resource.approver), active: { $ne: false } }).select("_id").lean();
        if (approver) return [approver._id];
    }
    return (await User.find({ role: "admin", active: { $ne: false } }).select("_id").lean()).map((u) => u._id);
};

const canDecide = (user, resource) => user.role === "admin" || (resource?.approver && idStr(resource.approver) === idStr(user._id));
const canCancel = (user, booking) => user.role === "admin" || idStr(booking.bookedBy) === idStr(user._id);

const when = (booking) => `${formatDateTime(booking.start)} to ${formatDateTime(booking.end)}`;

const POPULATE = [
    { path: "resource", select: "name type location capacity requiresApproval approver active" },
    { path: "bookedBy", select: "name email profileImageUrl" },
    { path: "decidedBy", select: "name" },
    { path: "cancelledBy", select: "name" },
];

/** What the client needs on each row, including what this viewer may do with it. */
const present = (user, booking, now = new Date()) => {
    const open = Booking.HOLDS_SLOT.includes(booking.status) && booking.end > now;
    return {
        ...booking,
        canDecide: booking.status === "pending" && booking.start > now && canDecide(user, booking.resource),
        canCancel: open && canCancel(user, booking),
    };
};

/**
 * GET /api/bookings
 *   ?view=mine       my bookings, newest first
 *   ?view=approvals  pending requests I can decide (an admin sees all of them)
 *   ?view=upcoming   every confirmed or pending booking that hasn't ended
 *   ?resource=&start=&end=   what already holds that resource in a span (the booking form's "already booked")
 */
const listBookings = async (req, res) => {
    try {
        const now = new Date();
        const view = req.query.view || "upcoming";
        let filter;
        let sort = { start: 1 };
        if (req.query.resource) {
            if (!mongoose.isValidObjectId(req.query.resource)) return res.status(400).json({ message: "Unknown resource" });
            const start = new Date(req.query.start);
            const end = new Date(req.query.end);
            if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
                return res.status(400).json({ message: "start and end must be valid dates, start first" });
            }
            filter = clashFilter(req.query.resource, start, end, Booking.HOLDS_SLOT);
        } else if (view === "mine") {
            filter = { bookedBy: req.user._id };
            sort = { start: -1 };
        } else if (view === "approvals") {
            filter = { status: "pending", start: { $gt: now } };
            if (req.user.role !== "admin") {
                const mine = await Resource.find({ approver: req.user._id }).distinct("_id");
                filter.resource = { $in: mine };
            }
        } else if (view === "upcoming") {
            filter = { status: { $in: Booking.HOLDS_SLOT }, end: { $gt: now } };
        } else {
            return res.status(400).json({ message: "view must be mine, approvals or upcoming" });
        }
        const bookings = await Booking.find(filter).sort(sort).limit(300).populate(POPULATE).lean();
        res.json({ bookings: bookings.map((b) => present(req.user, b, now)) });
    } catch (error) {
        fail(res, error);
    }
};

// GET /api/bookings/approval-count - for the badge on the Bookings menu item
const approvalCount = async (req, res) => {
    try {
        const filter = { status: "pending", start: { $gt: new Date() } };
        if (req.user.role !== "admin") filter.resource = { $in: await Resource.find({ approver: req.user._id }).distinct("_id") };
        res.json({ count: await Booking.countDocuments(filter) });
    } catch (error) {
        fail(res, error);
    }
};

// POST /api/bookings { resource, start, end, purpose }
const createBooking = async (req, res) => {
    try {
        const { resource: resourceId } = req.body || {};
        if (!mongoose.isValidObjectId(resourceId)) return res.status(400).json({ message: "Choose a resource" });
        const span = parseSpan(req.body);
        if (span.error) return res.status(400).json({ message: span.error });
        const purpose = String(req.body.purpose ?? "").trim();
        if (!purpose) return res.status(400).json({ message: "Say what the booking is for" });
        if (purpose.length > 300) return res.status(400).json({ message: "Keep the purpose under 300 characters" });

        const resource = await Resource.findById(resourceId).lean();
        if (!resource || !resource.active) return res.status(400).json({ message: "That resource is not available for booking" });

        // The booker approves it themselves when they are the approver or an admin.
        const needsApproval = resource.requiresApproval && !canDecide(req.user, resource);
        const outcome = await withResourceLock(resource._id, async () => {
            const clash = await Booking.findOne(clashFilter(resource._id, span.start, span.end, Booking.HOLDS_SLOT))
                .populate("bookedBy", "name").lean();
            if (clash) return { clash };
            const booking = await Booking.create({
                resource: resource._id,
                bookedBy: req.user._id,
                start: span.start,
                end: span.end,
                purpose,
                status: needsApproval ? "pending" : "approved",
                ...(resource.requiresApproval && !needsApproval ? { decidedBy: req.user._id, decidedAt: new Date() } : {}),
            });
            return { booking };
        });
        if (outcome.busy) return res.status(503).json({ message: "Lots of people are booking right now. Try again in a moment." });
        if (outcome.clash) {
            const c = outcome.clash;
            return res.status(409).json({
                message: `${resource.name} is already ${c.status === "pending" ? "requested" : "booked"} by ${c.bookedBy?.name || "someone"} from ${formatDateTime(c.start)} to ${formatDateTime(c.end)}`,
                clash: { _id: c._id, start: c.start, end: c.end, status: c.status, bookedBy: c.bookedBy },
            });
        }

        const booking = outcome.booking;
        if (needsApproval) {
            await notify({
                userIds: await approversFor(resource),
                actor: req.user,
                type: "booking_request",
                booking: booking._id,
                title: `Booking request: ${resource.name}`,
                message: `${req.user.name} wants ${resource.name} ${when(booking)} for "${purpose}". Approve or reject it within 24 hours, or it is rejected automatically.`,
            });
        }
        const saved = await Booking.findById(booking._id).populate(POPULATE).lean();
        res.status(201).json({ booking: present(req.user, saved) });
    } catch (error) {
        fail(res, error);
    }
};

/** Loads a booking with its resource for a decision or a cancel. */
const load = async (id) => (mongoose.isValidObjectId(id) ? Booking.findById(id).populate(POPULATE).lean() : null);

const decide = (status) => async (req, res) => {
    try {
        const booking = await load(req.params.id);
        if (!booking) return res.status(404).json({ message: "Booking not found" });
        if (!canDecide(req.user, booking.resource)) return res.status(403).json({ message: "Only this resource's approver or an admin can decide" });
        const note = String(req.body?.note ?? "").trim();
        if (note.length > 300) return res.status(400).json({ message: "Keep the note under 300 characters" });
        if (booking.status === "pending" && booking.start <= new Date()) return res.status(409).json({ message: "This booking's start time has passed" });

        // Only a still-pending request can be decided, once: the second click (or the auto-reject) loses.
        const updated = await Booking.findOneAndUpdate(
            { _id: booking._id, status: "pending" },
            { $set: { status, decidedBy: req.user._id, decidedAt: new Date(), decisionNote: note } },
            { new: true },
        );
        if (!updated) return res.status(409).json({ message: `This request was already ${booking.status}` });

        const name = booking.resource?.name || "the resource";
        await notify({
            userIds: [booking.bookedBy._id],
            actor: req.user,
            type: status === "approved" ? "booking_approved" : "booking_rejected",
            booking: booking._id,
            title: `Booking ${status}: ${name}`,
            message: `${req.user.name} ${status} your booking of ${name} ${when(booking)}.` + (note ? ` Note: "${note}"` : ""),
        });
        const saved = await Booking.findById(booking._id).populate(POPULATE).lean();
        res.json({ booking: present(req.user, saved) });
    } catch (error) {
        fail(res, error);
    }
};

// POST /api/bookings/:id/cancel { note? } - the booker or an admin
const cancelBooking = async (req, res) => {
    try {
        const booking = await load(req.params.id);
        if (!booking) return res.status(404).json({ message: "Booking not found" });
        if (!canCancel(req.user, booking)) return res.status(403).json({ message: "Only the person who booked it or an admin can cancel" });
        if (booking.end <= new Date()) return res.status(409).json({ message: "This booking has already ended" });
        const note = String(req.body?.note ?? "").trim().slice(0, 300);

        const updated = await Booking.findOneAndUpdate(
            { _id: booking._id, status: { $in: Booking.HOLDS_SLOT } },
            { $set: { status: "cancelled", cancelledBy: req.user._id, cancelledAt: new Date(), ...(note ? { decisionNote: note } : {}) } },
            { new: true },
        );
        if (!updated) return res.status(409).json({ message: `This booking is already ${booking.status}` });

        const name = booking.resource?.name || "the resource";
        // Someone else's booking: tell the booker. A pending request withdrawn: tell whoever was going to decide.
        const told = idStr(booking.bookedBy) !== idStr(req.user._id) ? [booking.bookedBy._id]
            : booking.status === "pending" && booking.resource ? await approversFor(booking.resource) : [];
        if (told.length) {
            await notify({
                userIds: told,
                actor: req.user,
                type: "booking_cancelled",
                booking: booking._id,
                title: `Booking cancelled: ${name}`,
                message: `${req.user.name} cancelled ${idStr(booking.bookedBy) === idStr(req.user._id) ? "their" : `${booking.bookedBy.name}'s`} booking of ${name} ${when(booking)}.` + (note ? ` Note: "${note}"` : ""),
            });
        }
        const saved = await Booking.findById(booking._id).populate(POPULATE).lean();
        res.json({ booking: present(req.user, saved) });
    } catch (error) {
        fail(res, error);
    }
};

module.exports = {
    listBookings, approvalCount, createBooking, cancelBooking,
    approveBooking: decide("approved"), rejectBooking: decide("rejected"),
    withResourceLock, approversFor,
};
