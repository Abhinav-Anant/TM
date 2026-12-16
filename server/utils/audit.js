/**
 * The security log. Every non-GET API call by a non-admin is written down once its response
 * has been sent, so the line records the real outcome (a refused change shows as failed).
 * Admin activity is never logged. Sign-in and sign-out set req.auditUser themselves, since
 * those routes run without `protect`.
 */
const AuditLog = require('../model/auditLog.model.js');

const ID = /^[a-f\d]{24}$/i;

// "METHOD pattern" -> what the person did. Anything not listed falls back to a generic line.
const ACTIONS = {
    "POST auth/login": "signed in",
    "POST auth/logout": "signed out",
    "POST auth/register": "signed up",
    "PUT auth/profile": "updated their profile",
    "POST auth/upload-image": "changed their profile photo",
    "POST tasks": "created a task",
    "PUT tasks/:id": "edited a task",
    "DELETE tasks/:id": "deleted a task",
    "PUT tasks/:id/status": "changed a task's status",
    "PUT tasks/:id/todo": "updated a task checklist",
    "PUT tasks/:id/review": "reviewed a task",
    "POST tasks/:id/comments": "commented on a task",
    "DELETE tasks/:id/comments/:id": "deleted a comment",
    "POST tasks/upload": "uploaded files",
    "POST tasks/:id/attachments": "attached files to a task",
    "PUT tasks/:id/watch": "changed watching on a task",
    "PUT tasks/:id/time": "logged time on a task",
    "POST tasks/:id/timer/start": "started a timer",
    "POST tasks/:id/timer/stop": "stopped a timer",
    "PUT tasks/:id/blocked-by": "changed a task's blockers",
    "POST tasks/:id/subtasks": "added a subtask",
    "PUT tasks/:id/subtasks/:id": "updated a subtask",
    "DELETE tasks/:id/subtasks/:id": "deleted a subtask",
    "POST leads": "created a lead",
    "PUT leads/:id": "edited a lead",
    "PUT leads/:id/stage": "moved a lead's stage",
    "POST leads/:id/outcome": "logged a lead outcome",
    "POST resources": "added a bookable resource",
    "PUT resources/:id": "edited a bookable resource",
    "DELETE resources/:id": "deleted a bookable resource",
    "POST bookings": "booked a resource",
    "POST bookings/:id/approve": "approved a booking",
    "POST bookings/:id/reject": "rejected a booking",
    "POST bookings/:id/cancel": "cancelled a booking",
    "POST projects": "created a project",
    "PUT projects/:id": "edited a project",
    "PUT notifications/:id/read": "read a notification",
    "PUT notifications/read-all": "marked all notifications read",
    "DELETE notifications/:id": "deleted a notification",
    "PUT notifications/preferences": "changed notification settings",
    "POST saved-filters": "saved a filter",
    "DELETE saved-filters/:id": "deleted a saved filter",
    "POST whatsapp/me/link": "started linking WhatsApp",
    "POST whatsapp/me/pair": "requested a WhatsApp pairing code",
    "POST whatsapp/me/unlink": "unlinked WhatsApp",
};
const VERB = { POST: "created", PUT: "updated", PATCH: "updated", DELETE: "deleted" };

/** { action, target } for a request. Pure, so the smoke suite covers it. `path` is after /api/. */
const describe = (method, path) => {
    const parts = path.split("?")[0].split("/").filter(Boolean);
    const pattern = parts.map((p) => (ID.test(p) ? ":id" : p)).join("/");
    const idAt = parts.findIndex((p) => ID.test(p));
    const target = idAt > 0 ? { kind: parts[idAt - 1], id: parts[idAt] } : undefined;
    const action = ACTIONS[`${method} ${pattern}`] || `${VERB[method] || method.toLowerCase()} ${pattern.replace(/\/:id/g, "").replace(/\//g, " ")}`;
    return { action, target };
};

const auditTrail = (req, res, next) => {
    if (!VERB[req.method]) return next();
    res.on("finish", () => {
        const who = req.user || req.auditUser;
        // No identity (a bad or missing token) means there is no one to attribute the line to.
        if (!who || who.role === "admin") return;
        const path = req.originalUrl.split("?")[0];
        const { action, target } = describe(req.method, path.replace(/^\/api\//, ""));
        AuditLog.create({
            user: who._id || null,
            name: who.name || "",
            email: who.email || "",
            role: who.role || "",
            action: res.statusCode >= 400 && action === "signed in" ? "failed to sign in" : action,
            method: req.method,
            path,
            target,
            status: res.statusCode,
            ip: req.ip,
        }).catch((error) => console.error("security log write failed:", error.message));
    });
    next();
};

module.exports = { auditTrail, describe };
