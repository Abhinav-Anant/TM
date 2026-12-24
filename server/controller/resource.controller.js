const mongoose = require('mongoose');
const Resource = require('../model/resource.model.js');
const Booking = require('../model/booking.model.js');
const User = require('../model/user.model.js');

const fail = (res, error) => res.status(500).json({ message: "Server error", error: error.message });
const APPROVER_FIELDS = "name email profileImageUrl active";

/** First boot (or an emptied list) gets one "Meeting Room". Idempotent, runs on every boot. */
const ensureResources = async () => {
    if (await Resource.estimatedDocumentCount()) return;
    await Resource.create({ name: "Meeting Room", type: "Room" }).catch((error) => {
        if (error.code !== 11000) throw error; // another instance seeded it first
    });
};

/**
 * Validates an admin's create / update body. Returns { fields } or { error }.
 * `partial` (update) only checks what was sent.
 */
const readFields = async (body = {}, partial = false, keptApprover = null) => {
    const fields = {};
    const has = (key) => body[key] !== undefined;
    if (!partial || has("name")) {
        const name = String(body.name ?? "").trim();
        if (!name) return { error: "Give the resource a name" };
        if (name.length > 80) return { error: "Keep the name under 80 characters" };
        fields.name = name;
    }
    if (has("type")) {
        if (!Resource.TYPES.includes(body.type)) return { error: `Type must be one of: ${Resource.TYPES.join(", ")}` };
        fields.type = body.type;
    }
    for (const [key, max] of [["location", 120], ["notes", 500]]) {
        if (!has(key)) continue;
        const value = String(body[key] ?? "").trim();
        if (value.length > max) return { error: `Keep ${key} under ${max} characters` };
        fields[key] = value;
    }
    if (has("capacity")) {
        if (body.capacity === null || body.capacity === "") fields.capacity = null;
        else {
            const capacity = Number(body.capacity);
            if (!Number.isInteger(capacity) || capacity < 0 || capacity > 10000) return { error: "Capacity must be a whole number" };
            fields.capacity = capacity;
        }
    }
    if (has("active")) {
        if (typeof body.active !== "boolean") return { error: "active must be true or false" };
        fields.active = body.active;
    }
    if (has("requiresApproval")) {
        if (typeof body.requiresApproval !== "boolean") return { error: "requiresApproval must be true or false" };
        fields.requiresApproval = body.requiresApproval;
    }
    if (has("approver")) {
        if (!body.approver) fields.approver = null;
        // Unchanged: it may be the hidden superadmin, which no lookup finds.
        else if (keptApprover && String(body.approver) === String(keptApprover)) fields.approver = keptApprover;
        else {
            if (!mongoose.isValidObjectId(body.approver)) return { error: "Choose the approver from the list" };
            const approver = await User.findOne({ _id: body.approver, active: { $ne: false } }).select("_id").lean();
            if (!approver) return { error: "Choose the approver from the list" };
            fields.approver = approver._id;
        }
    }
    return { fields };
};

const populated = (query) => query.populate("approver", APPROVER_FIELDS);

// GET /api/resources  - everyone sees the active ones; an admin with ?all=1 sees every resource.
const listResources = async (req, res) => {
    try {
        const all = req.user.role === "admin" && (req.query.all === "1" || req.query.all === "true");
        const resources = await populated(Resource.find(all ? {} : { active: true }).sort({ active: -1, name: 1 })).lean();
        res.json({ resources, types: Resource.TYPES });
    } catch (error) {
        fail(res, error);
    }
};

// POST /api/resources  (admin)
const createResource = async (req, res) => {
    try {
        const { fields, error } = await readFields(req.body);
        if (error) return res.status(400).json({ message: error });
        if (fields.requiresApproval && !fields.approver) return res.status(400).json({ message: "Choose who approves bookings for this resource" });
        if (!fields.requiresApproval) fields.approver = null;
        const resource = await Resource.create({ ...fields, createdBy: req.user._id });
        res.status(201).json({ resource: await populated(Resource.findById(resource._id)).lean() });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ message: "A resource with that name already exists" });
        fail(res, error);
    }
};

// PUT /api/resources/:id  (admin)
const updateResource = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Resource not found" });
        const current = await Resource.findById(req.params.id).lean();
        if (!current) return res.status(404).json({ message: "Resource not found" });
        const { fields, error } = await readFields(req.body, true, current.approver);
        if (error) return res.status(400).json({ message: error });

        const requiresApproval = fields.requiresApproval ?? current.requiresApproval;
        const approver = fields.approver !== undefined ? fields.approver : current.approver;
        if (requiresApproval && !approver) return res.status(400).json({ message: "Choose who approves bookings for this resource" });
        if (!requiresApproval) fields.approver = null;

        await Resource.updateOne({ _id: current._id }, { $set: fields });
        // No approval needed any more: whatever was waiting is simply confirmed.
        if (current.requiresApproval && !requiresApproval) {
            await Booking.updateMany(
                { resource: current._id, status: "pending" },
                { $set: { status: "approved", decidedBy: req.user._id, decidedAt: new Date(), decisionNote: "Approval no longer required" } },
            );
        }
        res.json({ resource: await populated(Resource.findById(current._id)).lean() });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ message: "A resource with that name already exists" });
        fail(res, error);
    }
};

// DELETE /api/resources/:id  (admin) - only a resource nobody ever booked; otherwise deactivate it.
const deleteResource = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Resource not found" });
        if (await Booking.exists({ resource: req.params.id })) {
            return res.status(409).json({ message: "This resource has bookings. Switch it off instead, so its history stays." });
        }
        const deleted = await Resource.findByIdAndDelete(req.params.id);
        if (!deleted) return res.status(404).json({ message: "Resource not found" });
        res.json({ message: "Resource deleted" });
    } catch (error) {
        fail(res, error);
    }
};

module.exports = { ensureResources, listResources, createResource, updateResource, deleteResource };
