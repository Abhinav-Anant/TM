const mongoose = require('mongoose');

// The pipeline, in order. Everything past Negotiation is closed.
const STAGES = ['New', 'Contacted', 'Qualified', 'Demo', 'Proposal', 'Negotiation', 'Won', 'Lost'];

const SOURCES = [
    'Website', 'WhatsApp', 'Inbound Call', 'Existing Customer', 'Referral',
    'Google', 'Facebook', 'Partner', 'Salesperson', 'Other',
];

// The starting catalogue, seeded into the Product collection on first boot. Admins add the rest.
const PRODUCTS = [
    'Internet', 'Firewall', 'LeoPrime', 'SD-WAN', 'Hotspot',
    'VPS', 'CCTV', 'Cloud', 'Other',
];

const CLOSED_STAGES = ['Won', 'Lost'];

// Append-only. Stored rather than derived: rebuilding the history panel from
// stage diffs plus task records is more code than writing one line per change.
const historySchema = new mongoose.Schema({
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    text: { type: String, required: true },
    at: { type: Date, default: Date.now },
}, { _id: false });

// A proposal file on the lead. `url` is the /api/files link; access follows the lead.
const proposalSchema = new mongoose.Schema({
    name: { type: String, required: true },
    size: { type: Number, default: 0 },
    url: { type: String, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    at: { type: Date, default: Date.now },
}, { _id: false });

const leadSchema = new mongoose.Schema({
    company: { type: String, required: true, trim: true },
    contactName: { type: String, trim: true, default: "" },
    // Bare international form, digits only - the same shape User.phone holds,
    // normalised on the way in by utils/phone.js.
    phone: { type: String, default: null },
    email: { type: String, trim: true, lowercase: true, default: "" },
    source: { type: String, enum: SOURCES, default: 'Other' },
    // Display label: the full path, "Internet › Fibre › 100 Mbps".
    product: { type: String, default: 'Other' },
    // The chosen product and its ancestors, root first. Filtering by any level is { productIds: id }.
    productIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
    // Plain rupees. The client is the only thing that formats this as lakhs.
    value: { type: Number, default: 0 },
    // Free text, not enums: the form offers lists but "Other" lets a rep type
    // anything, so the server stores whatever was picked or written.
    state: { type: String, trim: true, default: "" },
    city: { type: String, trim: true, default: "" },
    industry: { type: String, trim: true, default: "" },
    notes: { type: String, trim: true, default: "" },
    stage: { type: String, enum: STAGES, default: 'New' },
    // One owner, not an array - a lead belongs to exactly one salesperson.
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    lostReason: { type: String, default: null },
    closedAt: { type: Date, default: null },
    history: [historySchema],
    proposals: [proposalSchema],
},
{
    timestamps: true
});

// Serves both the scoped list and the pipeline aggregation.
leadSchema.index({ owner: 1, stage: 1 });
leadSchema.index({ createdAt: -1 });
leadSchema.index({ productIds: 1 });

const Lead = mongoose.model("Lead", leadSchema);
Lead.PRODUCTS = PRODUCTS;
Lead.CLOSED_STAGES = CLOSED_STAGES;

module.exports = Lead;
