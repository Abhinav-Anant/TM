const mongoose = require('mongoose');

// One step of a running process: a copy of the template's step (so editing a template never changes work already
// under way) plus where it has got to.
const runStepSchema = new mongoose.Schema({
    key: { type: String, required: true },
    def: { type: mongoose.Schema.Types.Mixed, required: true },
    next: { type: [mongoose.Schema.Types.Mixed], default: [] },
    state: { type: String, enum: ['waiting', 'active', 'done', 'skipped'], default: 'waiting' },
    task: { type: mongoose.Schema.Types.ObjectId, ref: "Task", default: null },
    activatedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    dueAt: { type: Date, default: null },
    // Which of `next` this step led to, once done.
    taken: { type: [String], default: [] },
    values: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Urls of files in `values`, so file access can be checked without knowing the field names.
    files: { type: [String], default: [] },
    // 0 on time, 1 department head told it is late, 2 admins told.
    escalation: { type: Number, default: 0 },
}, { _id: false, minimize: false });

const processRunSchema = new mongoose.Schema({
    template: { type: mongoose.Schema.Types.ObjectId, ref: "ProcessTemplate" },
    templateName: { type: String, required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    department: { type: mongoose.Schema.Types.ObjectId, ref: "Department", default: null },
    startedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    status: { type: String, enum: ['running', 'completed', 'cancelled'], default: 'running' },
    completedAt: { type: Date, default: null },
    steps: { type: [runStepSchema], default: [] },
}, { timestamps: true, minimize: false, optimisticConcurrency: true });

processRunSchema.index({ status: 1, createdAt: -1 });
processRunSchema.index({ 'steps.task': 1 });
processRunSchema.index({ 'steps.files': 1 }, { sparse: true });

module.exports = mongoose.model("ProcessRun", processRunSchema);
