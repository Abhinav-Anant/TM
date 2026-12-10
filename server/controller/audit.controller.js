const mongoose = require('mongoose');
const AuditLog = require('../model/auditLog.model.js');
const Task = require('../model/task.model.js');
const Lead = require('../model/lead.model.js');
const Project = require('../model/project.model.js');
const User = require('../model/user.model.js');
const Department = require('../model/department.model.js');
const { parseRange } = require('../utils/workTime.js');

// What to show for a target id, per URL segment.
const TARGETS = {
    tasks: [Task, "title"],
    leads: [Lead, "company"],
    projects: [Project, "name"],
    users: [User, "name"],
    departments: [Department, "name"],
};

/**
 * GET /api/audit?user=&from=&to=&before=&tzOffset=  - admin only (route-gated).
 * Newest first, 100 lines a page. No dates = the live tail; `before` (an ISO time) pages back.
 */
const getAuditLog = async (req, res) => {
    try {
        const filter = {};
        if (req.query.user) {
            if (!mongoose.isValidObjectId(req.query.user)) return res.status(400).json({ message: "Unknown user" });
            filter.user = req.query.user;
        }
        if (req.query.from || req.query.to) {
            const range = parseRange(req.query, parseInt(req.query.tzOffset, 10) || 0);
            if (range.error) return res.status(400).json({ message: range.error });
            filter.at = { $gte: range.from, $lte: range.to };
        }
        if (req.query.before) {
            const before = new Date(req.query.before);
            if (Number.isNaN(before.getTime())) return res.status(400).json({ message: "before must be a date" });
            filter.at = { ...filter.at, $lt: before };
        }

        const entries = await AuditLog.find(filter).sort({ at: -1, _id: -1 }).limit(100).lean();

        // Name what was acted on, one query per kind.
        const titles = new Map();
        await Promise.all(Object.entries(TARGETS).map(async ([kind, [Model, field]]) => {
            const ids = entries.filter((e) => e.target?.kind === kind).map((e) => e.target.id);
            if (!ids.length) return;
            (await Model.find({ _id: { $in: ids } }).select(field).lean()).forEach((doc) => titles.set(String(doc._id), doc[field]));
        }));

        res.json({
            retentionDays: AuditLog.RETENTION_DAYS,
            entries: entries.map((e) => ({ ...e, targetTitle: e.target?.id ? titles.get(String(e.target.id)) || null : null })),
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

module.exports = { getAuditLog };
