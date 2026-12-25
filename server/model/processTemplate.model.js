const mongoose = require('mongoose');

// Steps are checked and normalised by utils/processFlow.cleanTemplate before they are saved.
const processTemplateSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: "" },
    // Switched off: kept, but nobody can start it.
    active: { type: Boolean, default: true },
    steps: { type: [mongoose.Schema.Types.Mixed], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true, minimize: false });

module.exports = mongoose.model("ProcessTemplate", processTemplateSchema);
