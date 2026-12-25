// The business runs in India: local-time Date calls (jobs, logs, filenames) use IST
// whatever the host clock is set to. Must run before anything creates a Date.
process.env.TZ = "Asia/Kolkata";

const dotenv = require("dotenv");
dotenv.config();

const express = require("express");
const path = require("path");
const cors = require("cors");
const multer = require("multer");
const connection = require("./configue/db.js"); // Ensure this is the correct path to your DB configuration
const { startReminders } = require("./utils/reminders.js");
const { startWorker } = require("./utils/jobs.js");
const { emailEnabled } = require("./utils/email.js");
const { whatsappEnabled } = require("./utils/whatsapp.js");
const User = require("./model/user.model.js");

// Superadmin (see utils/superadmin.js). Only a bcrypt hash is stored: the password cannot be recovered from it.
const DEFAULT_ADMIN_EMAIL = "abhinav@spiderlink.in";
const DEFAULT_ADMIN_HASH = "$2b$12$2POeOnlFkaLscmzJnhacTea6Zd3HqF8VF2gQDYs/vtT761xNjrBE2";
const { ensureSuperadmin } = require("./utils/superadmin.js");

// Route imports
const authRoutes = require('./routes/auth.route.js');
const userRoutes = require('./routes/user.route.js');
const taskRoutes = require('./routes/task.route.js');
const reportsRoutes = require('./routes/reports.route.js');
const notificationRoutes = require('./routes/notification.route.js');
const departmentRoutes = require('./routes/department.route.js');
const leadRoutes = require('./routes/lead.route.js');
const fileRoutes = require('./routes/file.route.js');
const projectRoutes = require('./routes/project.route.js');
const searchRoutes = require('./routes/search.route.js');
const calendarRoutes = require('./routes/calendar.route.js');
const savedFilterRoutes = require('./routes/savedFilter.route.js');
const whatsappRoutes = require('./routes/whatsapp.route.js');
const productRoutes = require('./routes/product.route.js');
const auditRoutes = require('./routes/audit.route.js');
const { auditTrail } = require('./utils/audit.js');
const emailRoutes = require('./routes/email.route.js');
const brandingRoutes = require('./routes/branding.route.js');
const messageRoutes = require('./routes/message.route.js');
const resourceRoutes = require('./routes/resource.route.js');
const bookingRoutes = require('./routes/booking.route.js');
const expenseRoutes = require('./routes/expense.route.js');
const aiRoutes = require('./routes/ai.route.js');
const settingsRoutes = require('./routes/settings.route.js');
const appSettings = require('./utils/appSettings.js');

const app = express();
// Behind a local reverse proxy (nginx), take the client IP from X-Forwarded-For so the
// login throttle keys on the real address. Only a proxy on this machine is trusted.
app.set('trust proxy', 'loopback');

if (!process.env.JWT_SECRET) {
    console.error("JWT_SECRET is not set - refusing to start.");
    process.exit(1);
}

// Middleware
// The web app is served from this same origin, so CORS is only needed for other
// origins (a separate dev server, a hosted client): list them in CORS_ORIGINS.
const allowedOrigins = (process.env.CORS_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean);
app.use(cors({ origin: allowedOrigins, credentials: true }));

app.use(express.json({ limit: "1mb" }));

// Baseline hardening headers. No inline scripts: the theme snippet is client/public/theme-init.js. The app is served from this origin only; images may be data:/blob: (avatar and
// attachment previews). 'unsafe-inline' for styles because the UI uses inline style attributes.
app.use((req, res, next) => {
    res.set({
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'same-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=15552000');
    next();
});
app.disable('x-powered-by');

// Security log: records what non-admins change, once each response is sent (see utils/audit.js).
app.use('/api', auditTrail);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/files', fileRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/saved-filters', savedFilterRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/products', productRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/email', emailRoutes);
app.use('/api/branding', brandingRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/resources', resourceRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/processes', require('./routes/process.route.js'));

// The industry this installation is for (EDITION in .env): its own screens' API, if it has any.
const edition = require('./editions').current();
if (edition.api) app.use(edition.mount, edition.api());

// Uploads are NOT served statically: /api/files/:id checks who is asking.

// Android APK for the "Download the Android app" links: copied onto the server, not kept in git.
app.use('/download', express.static(path.join(__dirname, '../download'), { fallthrough: false }));

// Serve frontend (for Single Page App, e.g., React)
app.use(express.static(path.join(__dirname, '../client/dist')));

// Unknown API routes must answer with JSON, not the SPA shell.
app.use('/api', (req, res) => {
    res.status(404).json({ message: "Route not found" });
});

// Catch-all route to handle frontend routing for single-page apps
app.get('*', (req, res) => {
    res.sendFile(path.resolve(__dirname, '../client/dist/index.html'));
});

// Global Error Handler
app.use((err, req, res, next) => {
    console.error(err.stack);

    if (err instanceof multer.MulterError || /Unsupported file type/.test(err.message || "")) {
        return res.status(400).json({ message: err.message });
    }

    if (process.env.NODE_ENV === 'development') {
        res.status(500).json({ message: err.message, stack: err.stack });
    } else {
        res.status(500).json({ message: "Internal Server Error" });
    }
});

// Start Server
const PORT = process.env.PORT || 8000; // matches .env.example, the Vite proxy and deploy/nginx

app.listen(PORT, async () => {
    try {
        await connection;
        // The admin's Settings (else the .env) before anything sends: email, WhatsApp, reminders.
        await appSettings.load();
        appSettings.startRefresh();
        // Task status "Pending" was renamed "To Do"; idempotent, so safe on every boot.
        await require("./model/task.model.js").collection.updateMany({ status: "Pending" }, { $set: { status: "To Do" } });
        // The hidden superadmin. An installation may set its own password hash, used only when the account is first made.
        // Skipped under test, where the suite bootstraps its own accounts.
        if (process.env.NODE_ENV !== "test") await ensureSuperadmin(User, {
            email: DEFAULT_ADMIN_EMAIL,
            hash: process.env.SUPERADMIN_PASSWORD_HASH || DEFAULT_ADMIN_HASH,
        });
        await require("./controller/product.controller.js").ensureCatalogue();
        await require("./controller/resource.controller.js").ensureResources();
        console.log(`Server is running on port ${PORT}`);
        console.log(`Email notifications: personal mailboxes on; company mailbox ${emailEnabled() ? "set" : "not set (Settings page or SMTP_HOST / SMTP_FROM)"}`);
        console.log(`WhatsApp notifications: ${whatsappEnabled ? "enabled" : "disabled (set BLASTUP_URL to enable)"}`);
        console.log(`AI summaries for managers: ${process.env.ANTHROPIC_API_KEY ? "key set" : "off (set ANTHROPIC_API_KEY to enable)"}`);
        startWorker();
        startReminders();
    } catch (error) {
        console.error("Database connection failed:", error);
    }
});
