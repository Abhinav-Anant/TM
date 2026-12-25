/**
 * End-to-end check of every feature added to this project.
 * Boots a real MongoDB (in-memory), a fake WhatsApp gateway and the real `server/index.js`
 * process, then drives the HTTP API exactly as the clients do.
 *
 * Run with: npm run test:e2e
 */
const assert = require("assert");
const http = require("http");
const net = require("net");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { dayBounds, IST_OFFSET } = require("./utils/workTime.js");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("./model/user.model.js");
const { ensureSuperadmin } = require("./utils/superadmin.js");

const PORT = 4321;
const BLASTUP_PORT = 4325;
const BLASTUP_KEY = "e2e-gateway-key";
const BASE = `http://127.0.0.1:${PORT}`;
const UPLOAD_DIR = path.join(__dirname, "uploads");


// --- fake SMTP server: proves an email really leaves, to the right person, with the right subject ---
const SMTP_PORT = 4326;
const startSmtp = () => {
    const mails = [];
    // Mailboxes whose login is refused (a changed password); the password "wrong" always is.
    const rejects = new Set();
    // Senders refused with a permanent (non-login) 5xx, e.g. a quota or "sender rejected".
    const failFrom = new Set();
    // noAuth: behave like an open relay that never asks for a login.
    const state = { noAuth: false };
    const server = net.createServer((socket) => {
        let inData = false, buffer = "", authUser = null, mail = { to: [], raw: "", from: null };
        socket.write("220 fake ESMTP\r\n");
        socket.on("data", (chunk) => {
            buffer += chunk.toString();
            for (;;) {
                if (inData) {
                    const end = buffer.indexOf("\r\n.\r\n");
                    if (end === -1) return;
                    mail.raw = buffer.slice(0, end);
                    buffer = buffer.slice(end + 5);
                    inData = false;
                    mails.push({ to: mail.to, from: mail.from, authUser, subject: (/^Subject: (.*)$/m.exec(mail.raw) || [])[1] || "", raw: mail.raw });
                    mail = { to: [], raw: "", from: null };
                    socket.write("250 queued\r\n");
                    continue;
                }
                const eol = buffer.indexOf("\r\n");
                if (eol === -1) return;
                const line = buffer.slice(0, eol);
                buffer = buffer.slice(eol + 2);
                const cmd = line.slice(0, 4).toUpperCase();
                if (cmd === "EHLO") socket.write(state.noAuth ? "250-fake\r\n250 8BITMIME\r\n" : "250-fake\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n");
                else if (cmd === "AUTH" && state.noAuth) socket.write("502 5.5.1 AUTH not supported\r\n");
                else if (cmd === "AUTH") {
                    const [, user, pass] = Buffer.from(line.split(" ")[2] || "", "base64").toString().split("\0");
                    if (rejects.has(user) || pass === "wrong") socket.write("535 bad credentials\r\n");
                    else { authUser = user; socket.write("235 ok\r\n"); }
                }
                else if (cmd === "MAIL") {
                    mail.from = (/<(.*)>/.exec(line) || [])[1] || null;
                    socket.write(failFrom.has(mail.from) ? "550 sender rejected\r\n" : "250 ok\r\n");
                }
                else if (cmd === "RCPT") { mail.to.push(/<(.+)>/.exec(line)[1]); socket.write("250 ok\r\n"); }
                else if (cmd === "DATA") { inData = true; socket.write("354 go\r\n"); }
                else if (cmd === "QUIT") { socket.write("221 bye\r\n"); socket.end(); return; }
                else socket.write("250 ok\r\n");
            }
        });
        socket.on("error", () => {});
    });
    return new Promise((resolve) => server.listen(SMTP_PORT, "127.0.0.1", () => resolve({ server, mails, rejects, failFrom, state })));
};

// --- fake Expo push service: records messages, reports tokens containing "dead" as unregistered ---
const EXPO_PORT = 4327;
const startExpo = () => {
    const messages = [];
    const server = http.createServer((req, res) => {
        let body = "";
        req.on("data", (c) => { body += c; });
        req.on("end", () => {
            const batch = JSON.parse(body || "[]");
            messages.push(...batch);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ data: batch.map((m) => (m.to.includes("dead") ? { status: "error", details: { error: "DeviceNotRegistered" } } : { status: "ok" })) }));
        });
    });
    return new Promise((resolve) => server.listen(EXPO_PORT, "127.0.0.1", () => resolve({ server, messages })));
};

// --- fake AI service: answers the Messages API like the real one, records every request ---
const AI_PORT = 4328;
const startAi = () => {
    const requests = [];
    const state = { fail: false, text: "- Sales has one overdue task to chase today.\n- Nothing else looks at risk." };
    const server = http.createServer((req, res) => {
        let body = "";
        req.on("data", (c) => { body += c; });
        req.on("end", () => {
            const parsed = JSON.parse(body || "{}");
            requests.push({ path: req.url, key: req.headers["x-api-key"] || String(req.headers.authorization || "").replace(/^Bearer /, ""), body: parsed });
            res.writeHead(state.fail ? 400 : 200, { "Content-Type": "application/json" });
            const scripted = !state.fail && state.replies?.shift();
            res.end(JSON.stringify(scripted
                ? { id: `msg_${requests.length}`, type: "message", role: "assistant", model: parsed.model, stop_reason: "tool_use",
                    content: scripted.map(([name, input], i) => ({ type: "tool_use", id: `toolu_${requests.length}_${i}`, name, input })), usage: { input_tokens: 2000, output_tokens: 200 } }
                : state.fail
                ? { type: "error", error: { type: "invalid_request_error", message: "fake failure" } }
                : { id: `msg_${requests.length}`, type: "message", role: "assistant", model: parsed.model, stop_reason: "end_turn",
                    content: [{ type: "text", text: state.text }], usage: { input_tokens: 2000, output_tokens: 200 } }));
        });
    });
    return new Promise((resolve) => server.listen(AI_PORT, "127.0.0.1", () => resolve({ server, requests, state })));
};

const results = [];
const pass = (feature, detail) => { results.push({ ok: true, feature, detail }); };

// Noon IST, `offset` days from today's IST date. The server counts every day in IST,
// so a day built in the runner's own time zone (UTC on CI) slips by one each evening
// from 18:30 UTC and breaks the "due today" / "N days overdue" checks.
const day = (offset) => new Date(dayBounds(IST_OFFSET).start.getTime() + (offset * 24 + 12) * 3600 * 1000).toISOString();

const hours = (offset) => new Date(Date.now() + offset * 60 * 60 * 1000).toISOString();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- fake Blastup gateway, so we can prove a WhatsApp message actually leaves ---
// Speaks just enough of the real contract: one account per employee (register / login / API key),
// link by QR or pairing code, and POST /api/send/text with an x-api-key header. BLASTUP_KEY is the
// company number. `scan(email, phone)` stands in for someone scanning the QR with their phone, and
// every delivered message records which number it went out from.
const startWhatsAppGateway = () => {
    const received = [];
    const accounts = new Map();
    const keys = new Map([[BLASTUP_KEY, null]]);
    let keySeq = 0;
    const reply = (res, status, data, headers = {}) => {
        res.writeHead(status, { "Content-Type": "application/json", ...headers });
        res.end(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }));
    };
    const server = http.createServer((req, res) => {
        let body = "";
        req.on("data", (chunk) => { body += chunk; });
        req.on("end", () => {
            let json = {};
            try { json = body ? JSON.parse(body) : {}; } catch { return reply(res, 400, "bad json"); }
            const route = `${req.method} ${req.url}`;
            const cookie = (account) => ({ "Set-Cookie": `wa_token=${encodeURIComponent(account.email)}; Path=/; HttpOnly` });

            if (route === "POST /api/auth/register") {
                if (accounts.has(json.email)) return reply(res, 409, "An account already exists");
                const account = { email: json.email, password: json.password, status: "disconnected", phone: null };
                accounts.set(account.email, account);
                return reply(res, 201, { user: { id: account.email } }, cookie(account));
            }
            if (route === "POST /api/auth/login") {
                const account = accounts.get(json.username);
                if (!account || account.password !== json.password) return reply(res, 401, "Invalid credentials");
                return reply(res, 200, { user: { id: account.email } }, cookie(account));
            }
            if (route === "POST /api/keys") {
                const token = /wa_token=([^;]+)/.exec(req.headers.cookie || "");
                const account = token && accounts.get(decodeURIComponent(token[1]));
                if (!account) return reply(res, 401, "Authentication required");
                const key = `wa_key_${++keySeq}`;
                keys.set(key, account);
                return reply(res, 201, { key });
            }

            if (!keys.has(req.headers["x-api-key"])) return reply(res, 401, "bad api key");
            const account = keys.get(req.headers["x-api-key"]);
            if (route === "POST /api/send/text") {
                if (account && account.status !== "connected") return reply(res, 503, "WhatsApp is not connected for this account");
                received.push({ ...json, from: account ? account.phone : "company" });
                return reply(res, 200, {});
            }
            if (!account) return reply(res, 404, "not found");
            if (route === "GET /api/whatsapp/status") return reply(res, 200, { status: account.status, phone: account.phone });
            if (route === "POST /api/whatsapp/reconnect") { account.status = "qr_ready"; return reply(res, 200, {}); }
            if (route === "GET /api/whatsapp/qr") {
                return account.status === "qr_ready" ? reply(res, 200, { qr: "data:image/png;base64,RkFLRVFS" }) : reply(res, 404, "QR not available");
            }
            if (route === "POST /api/whatsapp/pair") {
                if (account.status === "connected") return reply(res, 409, "Already linked");
                account.status = "qr_ready";
                account.pairedWith = json.phone;
                return reply(res, 200, { code: "ABCD1234" });
            }
            if (route === "POST /api/whatsapp/logout") {
                account.status = "disconnected";
                account.phone = null;
                return reply(res, 200, {});
            }
            return reply(res, 404, "not found");
        });
    });
    const scan = (email, phone) => Object.assign(accounts.get(email), { status: "connected", phone });

    return new Promise((resolve) => {
        server.listen(BLASTUP_PORT, "127.0.0.1", () => resolve({ server, received, accounts, scan }));
    });
};

// --- http helpers -------------------------------------------------------------
const call = async (method, url, { token, body, raw, cookie, origin } = {}) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body && !raw) headers["Content-Type"] = "application/json";
    if (raw) Object.assign(headers, raw.headers);

    const response = await fetch(`${BASE}${url}`, {
        method,
        headers,
        body: raw ? raw.body : (body ? JSON.stringify(body) : undefined),
    });

    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html or binary */ }
    return { status: response.status, body: json, text, headers: response.headers };
};

/** Opens the SSE stream and collects every pushed event. */
const openStream = (token) => new Promise((resolve, reject) => {
    const req = http.request(
        { host: "127.0.0.1", port: PORT, path: "/api/notifications/stream", headers: { Authorization: `Bearer ${token}` } },
        (res) => {
            if (res.statusCode !== 200) return reject(new Error(`stream status ${res.statusCode}`));
            const events = [];
            let buffer = "";
            res.setEncoding("utf8");
            res.on("data", (chunk) => {
                buffer += chunk;
                let i = buffer.indexOf("\n\n");
                while (i !== -1) {
                    const line = buffer.slice(0, i).split("\n").find((l) => l.startsWith("data:"));
                    buffer = buffer.slice(i + 2);
                    if (line) { try { events.push(JSON.parse(line.slice(5).trim())); } catch { /* ignore */ } }
                    i = buffer.indexOf("\n\n");
                }
            });
            resolve({ events, contentType: res.headers["content-type"], close: () => req.destroy() });
        }
    );
    req.on("error", reject);
    req.end();
});

const multipart = (field, files) => {
    const boundary = `----tmtest${Date.now()}`;
    const parts = [];
    for (const f of files) {
        parts.push(Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${f.name}"\r\n` +
            `Content-Type: ${f.type}\r\n\r\n`
        ));
        parts.push(Buffer.from(f.content));
        parts.push(Buffer.from("\r\n"));
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    return { headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` }, body: Buffer.concat(parts) };
};

const uploadFiles = (token, files) => call("POST", "/api/tasks/upload", { token, raw: multipart("files", files) });

const uploadCsv = async (token, content, name = "members.csv") => {
    const boundary = `----tmcsv${Date.now()}`;
    const payload = Buffer.concat([
        Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n` +
            `Content-Type: text/csv\r\n\r\n`
        ),
        Buffer.from(content),
        Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    return call("POST", "/api/users/import", {
        token,
        raw: { headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` }, body: payload },
    });
};

const waitForServer = async () => {
    for (let i = 0; i < 120; i += 1) {
        try {
            const res = await fetch(`${BASE}/api/tasks`);
            if (res.status === 401) return;
        } catch { /* not up yet */ }
        await sleep(500);
    }
    throw new Error("Server never became ready");
};

// --- the run -----------------------------------------------------------------
(async () => {
    const mongo = await MongoMemoryServer.create();
    const wa = await startWhatsAppGateway();
    const smtp = await startSmtp();
    const expo = await startExpo();
    const aiFake = await startAi();
    const before = new Set(fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR) : []);

    const server = spawn(process.execPath, [path.join(__dirname, "index.js")], {
        cwd: path.join(__dirname, ".."),
        env: {
            ...process.env,
            PORT: String(PORT),
            MONGO_URI: mongo.getUri("taskmanager_e2e"),
            JWT_SECRET: "e2e-secret",
            CLIENT_URL: "http://localhost:5173",
            BLASTUP_URL: `http://127.0.0.1:${BLASTUP_PORT}`,
            BLASTUP_API_KEY: BLASTUP_KEY,
            DEFAULT_COUNTRY_CODE: "91",
            WHATSAPP_SEND_GAP_MS: "0", // pacing is a gateway concern; keep the suite quick
            REMINDER_WINDOW_HOURS: "24",
            REMINDER_INTERVAL_MINUTES: "0.05", // 3s, so the scan is observable
            DIGEST_ENABLED: "false", // the digest has its own suite (test.digest.js); here it would add alerts to every count
            ACK_REMIND_HOURS: "0.002", // ~7s, so a reminder is observable but the quick ack above beats it
            BOOKING_APPROVAL_HOURS: "0.004", // ~14s: requests decided at once beat it, an ignored one lapses
            EXPENSE_REMIND_HOURS: "0.002", // ~7s: one reminder to the approver
            EXPENSE_ESCALATE_HOURS: "0.004", // ~14s: one escalation to the admins
            SMTP_HOST: "127.0.0.1",
            SMTP_PORT: String(SMTP_PORT),
            SMTP_FROM: "tm@example.test",
            PERSONAL_SMTP_PORTS: `465,587,${SMTP_PORT}`,
            PERSONAL_SMTP_ALLOW_HOSTS: "127.0.0.1", // the fake SMTP server lives on loopback
            PERSONAL_SMTP_REQUIRE_TLS: "false",     // ...and speaks no STARTTLS
            EXPO_PUSH_URL: `http://127.0.0.1:${EXPO_PORT}`,
            ANTHROPIC_API_KEY: "e2e-ai-key",
            ANTHROPIC_BASE_URL: `http://127.0.0.1:${AI_PORT}`,
            JOB_POLL_MS: "200",
            NODE_ENV: "test",
        },
        stdio: ["ignore", "pipe", "pipe"],
    });

    const serverLog = [];
    server.stdout.on("data", (d) => serverLog.push(d.toString()));
    server.stderr.on("data", (d) => serverLog.push(d.toString()));

    const cleanup = async () => {
        server.kill();
        wa.server.close();
        smtp.server.close();
        expo.server.close();
        aiFake.server.close();
        await mongoose.disconnect();
        await mongo.stop();
        // remove only what this run uploaded
        if (fs.existsSync(UPLOAD_DIR)) {
            fs.readdirSync(UPLOAD_DIR)
                .filter((f) => !before.has(f))
                .forEach((f) => fs.unlinkSync(path.join(UPLOAD_DIR, f)));
        }
    };

    try {
        await waitForServer();

        // ---------- accounts ----------
        const admin = (await call("POST", "/api/auth/register", {
            body: { name: "Ada Admin", email: "admin@example.test", password: "pw123456" },
        })).body;
        const A0 = admin.token;
        // The hidden superadmin. Boot seeding is skipped under test, so it is made the way boot makes it.
        await mongoose.connect(mongo.getUri("taskmanager_e2e"));
        await ensureSuperadmin(User, { email: "boss@example.test", hash: await bcrypt.hash("boss-pass1", 10) });
        const boss = (await call("POST", "/api/auth/login", { body: { email: "boss@example.test", password: "boss-pass1" } })).body;
        const S = boss.token;
        // Accounts are admin-created now: sign-up is closed once the first admin exists.
        const signUp = async ({ name, email, password, phone, role = "member" }) => {
            const made = await call("POST", "/api/users", { token: A0, body: { name, email, password, phone, role } });
            assert.strictEqual(made.status, 201, `create user failed: ${made.text}`);
            return (await call("POST", "/api/auth/login", { body: { email, password } })).body;
        };
        const member = (await signUp({ name: "Mo Member", email: "member@example.test", password: "pw123456", phone: "98765 43210" }));
        const outsider = (await signUp({ name: "Otto Outsider", email: "outsider@example.test", password: "pw123456" }));

        assert.strictEqual(admin.role, "admin", "the first account on an empty database is the admin");
        assert.strictEqual(member.role, "member");
        const A = admin.token, M = member.token, O = outsider.token;

        // ---------- 8. TASK CATEGORIES ----------
        const mk = async (over) => {
            const res = await call("POST", "/api/tasks", {
                token: A,
                body: {
                    title: "Task", description: "d", priority: "Medium", category: "General",
                    dueDate: day(3), assignedTo: [member._id],
                    todoChecklist: [{ text: "step one", completed: false }, { text: "step two", completed: false }],
                    ...over,
                },
            });
            assert.strictEqual(res.status, 201, `create failed: ${res.text}`);
            return res.body.task;
        };

        const design = await mk({ title: "Design the landing page", description: "hero and footer", category: "Design", priority: "High", dueDate: day(2) });
        const devTask = await mk({ title: "Build the API layer", description: "express routes", category: "Development", priority: "Low", dueDate: day(9) });
        const research = await mk({ title: "Research competitors", description: "a.b literal probe", category: "Research", priority: "Medium", dueDate: day(20) });
        const overdue = await mk({ title: "Ship the old invoice", description: "late", category: "Operations", priority: "High", dueDate: day(-4) });

        const cats = await call("GET", "/api/tasks/categories", { token: A });
        assert.deepStrictEqual(cats.body.categories, ["Design", "Development", "Operations", "Research"]);
        pass("Task Categories", `stored on tasks; /categories returned ${cats.body.categories.join(", ")}`);

        // ---------- 3. SEARCH ----------
        const byTitle = await call("GET", "/api/tasks?search=landing", { token: A });
        assert.strictEqual(byTitle.body.tasks.length, 1);
        assert.strictEqual(byTitle.body.tasks[0]._id, design._id);

        const byDesc = await call("GET", "/api/tasks?search=express%20routes", { token: A });
        assert.strictEqual(byDesc.body.tasks.length, 1, "search must cover description");
        assert.strictEqual(byDesc.body.tasks[0]._id, devTask._id);

        const caseInsensitive = await call("GET", "/api/tasks?search=LANDING", { token: A });
        assert.strictEqual(caseInsensitive.body.tasks.length, 1, "search must be case-insensitive");

        // regex metacharacters must stay literal
        const dotProbe = await call("GET", "/api/tasks?search=a.b", { token: A });
        assert.strictEqual(dotProbe.body.tasks.length, 1, "'a.b' should match only the literal text");
        assert.strictEqual(dotProbe.body.tasks[0]._id, research._id);
        const wildcardProbe = await call("GET", "/api/tasks?search=a%2Bb", { token: A }); // "a+b"
        assert.strictEqual(wildcardProbe.status, 200, "regex metacharacters must not crash the query");
        assert.strictEqual(wildcardProbe.body.tasks.length, 0);
        pass("Search Functionality", "title + description, case-insensitive, regex metacharacters escaped");

        // ---------- 2. ADVANCED FILTERING ----------
        const high = await call("GET", "/api/tasks?priority=High", { token: A });
        assert.strictEqual(high.body.tasks.length, 2);
        assert.ok(high.body.tasks.every((t) => t.priority === "High"));

        const byCategory = await call("GET", "/api/tasks?category=Development", { token: A });
        assert.strictEqual(byCategory.body.tasks.length, 1);

        const range = await call("GET", `/api/tasks?dueAfter=${day(1).slice(0, 10)}&dueBefore=${day(10).slice(0, 10)}`, { token: A });
        assert.deepStrictEqual(
            range.body.tasks.map((t) => t._id).sort(),
            [design._id, devTask._id].sort(),
            "deadline range filter"
        );

        const overdueOnly = await call("GET", "/api/tasks?overdue=true", { token: A });
        assert.strictEqual(overdueOnly.body.tasks.length, 1);
        assert.strictEqual(overdueOnly.body.tasks[0]._id, overdue._id);

        const byStatus = await call("GET", "/api/tasks?status=To%20Do", { token: A });
        assert.strictEqual(byStatus.body.tasks.length, 4);
        assert.strictEqual(byStatus.body.statusSummary.all, 4, "tab counts come back with the list");

        const sorted = await call("GET", "/api/tasks?sortBy=dueDate&sortOrder=asc", { token: A });
        const dues = sorted.body.tasks.map((t) => new Date(t.dueDate).getTime());
        assert.deepStrictEqual(dues, [...dues].sort((a, b) => a - b), "sortBy=dueDate asc");

        const byPriority = await call("GET", "/api/tasks?sortBy=priority&sortOrder=desc", { token: A });
        assert.strictEqual(byPriority.body.tasks[0].priority, "High", "priority sorts High first, not alphabetically");

        const injection = await call("GET", "/api/tasks?sortBy=$where", { token: A });
        assert.strictEqual(injection.status, 200, "non-whitelisted sort field falls back safely");

        const combined = await call("GET", "/api/tasks?priority=High&category=Design&search=landing", { token: A });
        assert.strictEqual(combined.body.tasks.length, 1, "filters combine");
        pass("Advanced Filtering", "priority, category, deadline range, overdue, status, sort whitelist, combined");

        // scoping still holds
        const outsiderView = await call("GET", "/api/tasks", { token: O });
        assert.strictEqual(outsiderView.body.tasks.length, 0, "members only see tasks assigned to them");
        const memberView = await call("GET", "/api/tasks", { token: M });
        assert.strictEqual(memberView.body.tasks.length, 4);

        // ---------- 1. REAL-TIME NOTIFICATIONS (SSE) ----------
        const stream = await openStream(M);
        assert.ok(/text\/event-stream/.test(stream.contentType), "SSE content type");
        await sleep(300);

        const liveTask = await mk({ title: "Live push probe", category: "Design", dueDate: day(5) });
        await sleep(1200);

        const pushed = stream.events.filter((e) => e.type !== "ping" && e.type !== "connected");
        assert.ok(pushed.length >= 1, `expected a pushed notification, got ${JSON.stringify(stream.events)}`);
        assert.ok(
            pushed.some((e) => e.title.includes("Live push probe")),
            "the assignment alert should arrive over the open stream"
        );
        pass("Notifications (real-time)", `SSE frame delivered for "${pushed[0].title}"`);

        // comment + status pushes travel the same channel
        await call("POST", `/api/tasks/${design._id}/comments`, { token: A, body: { text: "looks good, ship it" } });
        await sleep(800);
        assert.ok(
            stream.events.some((e) => e.type === "comment"),
            "comment notification pushed live"
        );

        // Every frame carries the server's own unread count. A client that increments
        // locally instead drifts, so the count must be on the wire and must agree with
        // the list endpoint after several pushes.
        const counted = stream.events.filter((e) => e.type !== "ping" && e.type !== "connected");
        assert.ok(
            counted.every((e) => typeof e.unreadCount === "number"),
            `every pushed frame must carry unreadCount, got ${JSON.stringify(counted)}`
        );
        const streamCounts = counted.map((e) => e.unreadCount);
        assert.deepStrictEqual(
            streamCounts,
            [...streamCounts].sort((a, b) => a - b),
            "unreadCount must not go backwards across consecutive pushes"
        );

        const liveList = await call("GET", "/api/notifications", { token: M });
        assert.strictEqual(
            streamCounts[streamCounts.length - 1],
            liveList.body.unreadCount,
            "the last frame's unreadCount must match GET /api/notifications - no drift"
        );

        // Deleting an unread notification changes the count, so the delete response
        // reports it too - otherwise the badge stays high until a refetch.
        const doomed = liveList.body.notifications.find((n) => !n.read);
        const removed = await call("DELETE", `/api/notifications/${doomed._id}`, { token: M });
        assert.strictEqual(removed.status, 200);
        // The reminder scan runs every 3s here, so an alert can land between these calls; count any that did.
        const after = await call("GET", "/api/notifications", { token: M });
        const known = new Set(liveList.body.notifications.map((n) => n._id));
        const arrived = after.body.notifications.filter((n) => !n.read && !known.has(n._id)).length;
        assert.strictEqual(after.body.unreadCount, liveList.body.unreadCount - 1 + arrived, "deleting an unread notification must decrement the count");
        assert.ok(
            removed.body.unreadCount >= liveList.body.unreadCount - 1 && removed.body.unreadCount <= after.body.unreadCount,
            `deleting an unread notification must return the decremented count, got ${removed.body.unreadCount}`
        );
        pass("Notifications (unread count)", `server-authoritative across ${streamCounts.length} pushes + delete`);

        // ---------- 4. TASK COMMENTS ----------
        const posted = await call("POST", `/api/tasks/${devTask._id}/comments`, { token: M, body: { text: "starting on this now" } });
        assert.strictEqual(posted.status, 201);
        assert.strictEqual(posted.body.comments.length, 1);
        assert.strictEqual(posted.body.comments[0].text, "starting on this now");
        assert.strictEqual(posted.body.comments[0].user.name, "Mo Member", "comment author is populated");

        const empty = await call("POST", `/api/tasks/${devTask._id}/comments`, { token: M, body: { text: "   " } });
        assert.strictEqual(empty.status, 400, "blank comments rejected");

        const notAllowed = await call("POST", `/api/tasks/${devTask._id}/comments`, { token: O, body: { text: "sneaking in" } });
        assert.strictEqual(notAllowed.status, 403, "non-assignee cannot comment");

        const fetched = await call("GET", `/api/tasks/${devTask._id}`, { token: M });
        assert.strictEqual(fetched.body.comments.length, 1, "comments persist on the task");

        const commentId = posted.body.comments[0]._id;
        const strangerDelete = await call("DELETE", `/api/tasks/${devTask._id}/comments/${commentId}`, { token: O });
        assert.strictEqual(strangerDelete.status, 403, "only author or admin may delete");
        const authorDelete = await call("DELETE", `/api/tasks/${devTask._id}/comments/${commentId}`, { token: M });
        assert.strictEqual(authorDelete.status, 200);
        assert.strictEqual(authorDelete.body.comments.length, 0);
        pass("Task Comments", "post, populate author, reject blank + outsider, author/admin delete");

        // ---------- 5. FILE ATTACHMENTS ----------
        const upload = await uploadFiles(M, [
            { name: "spec notes.txt", type: "text/plain", content: "acceptance criteria" },
            { name: "budget.csv", type: "text/csv", content: "item,cost\nhosting,20" },
        ]);
        assert.strictEqual(upload.status, 200, `upload failed: ${upload.text}`);
        assert.strictEqual(upload.body.urls.length, 2);

        // the returned URL must actually serve the file back
        const servedPath = upload.body.urls[0];
        assert.ok(servedPath.startsWith("/api/files/"), "attachments are served through the authenticated file route");
        const served = await call("GET", servedPath, { token: M });
        assert.strictEqual(served.status, 200, "uploader can read their file");
        assert.strictEqual(served.text, "acceptance criteria", "served bytes match what was uploaded");

        const rejected = await uploadFiles(M, [{ name: "payload.exe", type: "application/x-msdownload", content: "MZ" }]);
        assert.strictEqual(rejected.status, 400, "disallowed mime type rejected");

        const attached = await call("PUT", `/api/tasks/${design._id}`, { token: A, body: { attachments: upload.body.urls } });
        assert.strictEqual(attached.status, 200);
        assert.strictEqual(attached.body.updatedTask.attachments.length, 2, "attachments saved on the task");
        pass("File Attachments", "multipart upload, served back over /api/files, mime filter, saved on task");

        // ---------- 5b. FILE & SESSION SECURITY ----------
        const secretUrl = upload.body.urls[1]; // budget.csv, attached to `design` (assigned to member)
        assert.strictEqual((await call("GET", secretUrl)).status, 401, "no session, no file");
        assert.strictEqual((await call("GET", secretUrl, { token: O })).status, 404, "a user with no access to the task cannot read its file");
        assert.strictEqual((await call("GET", secretUrl, { token: A })).status, 200, "admin can read it");
        const download = await call("GET", secretUrl, { token: M });
        assert.ok(/^attachment/.test(download.headers.get("content-disposition")), "non-image files are forced to download");
        assert.strictEqual(download.headers.get("x-content-type-options"), "nosniff");

        // an unreferenced upload stays private to its uploader
        const lone = await uploadFiles(O, [{ name: "mine.txt", type: "text/plain", content: "private" }]);
        assert.strictEqual((await call("GET", lone.body.urls[0], { token: O })).status, 200);
        assert.strictEqual((await call("GET", lone.body.urls[0], { token: M })).status, 404, "unattached file is uploader-only");
        assert.strictEqual((await call("GET", "/api/files/not-an-id", { token: A })).status, 404, "bad id is a 404, not a crash");

        // the old public static route is gone
        const legacy = await call("GET", "/uploads/anything.txt");
        assert.ok(legacy.status !== 200 || /<!doctype html/i.test(legacy.text), "/uploads is no longer served (only the SPA shell or an error comes back)");

        // avatar upload needs a session; the result is readable by signed-in users
        assert.strictEqual((await call("POST", "/api/auth/upload-image", { raw: multipart("image", [{ name: "a.png", type: "image/png", content: "PNGDATA" }]) })).status, 401, "anonymous avatar upload rejected");
        const avatar = await call("POST", "/api/auth/upload-image", { token: M, raw: multipart("image", [{ name: "a.png", type: "image/png", content: "PNGDATA" }]) });
        assert.strictEqual(avatar.status, 200);
        assert.strictEqual((await call("GET", avatar.body.imageUrl, { token: O })).status, 200, "avatars are readable by any signed-in user");
        assert.strictEqual((await call("PUT", "/api/auth/profile", { token: M, body: { profileImageUrl: "https://evil.test/x.png" } })).body.profileImageUrl, null, "foreign avatar URLs are ignored");

        // avatar: set/remove your own photo; admins can do it for anyone; nobody else can
        const png = (name = "me.webp", type = "image/webp") => ({ raw: multipart("image", [{ name, type, content: "IMG" }]) });
        const own = await call("PUT", `/api/users/${member._id}/avatar`, { token: M, ...png() });
        assert.strictEqual(own.status, 200, `own avatar upload: ${own.text}`);
        assert.ok(/^\/api\/files\//.test(own.body.profileImageUrl), "webp avatar stored as our file URL");
        assert.strictEqual((await call("GET", own.body.profileImageUrl, { token: O })).status, 200, "new avatar readable by others");
        assert.strictEqual((await call("PUT", `/api/users/${member._id}/avatar`, { token: O, ...png() })).status, 403, "cannot set someone else's photo");
        assert.strictEqual((await call("PUT", `/api/users/${member._id}/avatar`, { token: M, ...png("x.svg", "image/svg+xml") })).status, 400, "svg rejected");
        const byAdmin = await call("PUT", `/api/users/${member._id}/avatar`, { token: A, ...png("a.gif", "image/gif") });
        assert.strictEqual(byAdmin.status, 200, "admin sets another user's photo (gif ok)");
        assert.strictEqual((await call("GET", own.body.profileImageUrl, { token: A })).status, 404, "replaced avatar file is deleted");
        assert.strictEqual((await call("DELETE", `/api/users/${member._id}/avatar`, { token: O })).status, 403, "cannot remove someone else's photo");
        const unset = await call("DELETE", `/api/users/${member._id}/avatar`, { token: M });
        assert.strictEqual(unset.body.profileImageUrl, null, "photo removed");
        assert.strictEqual((await call("GET", "/api/auth/profile", { token: M })).body.profileImageUrl, null);

        // company logo: public to read (login page), admin-only to change, falls back to the bundled default
        const defLogo = await call("GET", "/api/branding/logo");
        assert.strictEqual(defLogo.status, 200, "default logo served without a session");
        assert.ok(/^image\//.test(defLogo.headers.get("content-type")), "default logo is an image");
        assert.strictEqual((await call("PUT", "/api/branding/logo", { token: M, ...png("l.png", "image/png") })).status, 403, "members cannot change the logo");
        assert.strictEqual((await call("PUT", "/api/branding/logo", png("l.png", "image/png"))).status, 401, "anonymous cannot change the logo");
        assert.strictEqual((await call("PUT", "/api/branding/logo", { token: A, ...png("l.png", "image/png") })).status, 200, "admin sets logo");
        const custom = await call("GET", "/api/branding/logo");
        assert.strictEqual(custom.text, "IMG", "custom logo served publicly");
        assert.strictEqual(custom.headers.get("content-type"), "image/png");
        assert.strictEqual((await call("DELETE", "/api/branding/logo", { token: M })).status, 403);
        assert.strictEqual((await call("DELETE", "/api/branding/logo", { token: A })).status, 200, "admin resets logo");
        assert.notStrictEqual((await call("GET", "/api/branding/logo")).text, "IMG", "back to the default logo");

        // cookie session: HttpOnly Set-Cookie on login, accepted instead of a Bearer header, cleared on logout
        const login = await call("POST", "/api/auth/login", { body: { email: "member@example.test", password: "pw123456" } });
        const setCookie = login.headers.get("set-cookie");
        assert.ok(/tm_token=/.test(setCookie) && /HttpOnly/i.test(setCookie) && /SameSite=Lax/i.test(setCookie), "login sets an HttpOnly SameSite cookie");
        const cookie = setCookie.split(";")[0];
        assert.strictEqual((await call("GET", "/api/auth/profile", { cookie })).status, 200, "cookie authenticates");
        assert.strictEqual((await call("GET", servedPath, { cookie })).status, 200, "cookie lets <img>/<a> reach files");
        assert.ok(/tm_token=;/.test((await call("POST", "/api/auth/logout")).headers.get("set-cookie")), "logout clears the cookie");

        // CORS: unknown origins get no permission headers; failed auth does not leak internals
        const cors = await call("GET", "/api/auth/profile", { origin: "https://evil.test", token: M });
        assert.strictEqual(cors.headers.get("access-control-allow-origin"), null, "no CORS grant for unlisted origins");
        const bad = await call("GET", "/api/auth/profile", { token: "garbage" });
        assert.strictEqual(bad.status, 401);
        assert.strictEqual(bad.body.error, undefined, "token errors are not echoed");
        pass("Files & Session Security", "files need auth + task access, nosniff/attachment, cookie session, CORS closed, no static /uploads");

        // ---------- 6. CALENDAR (the date-range query the month grid runs) ----------
        const weekStart = day(0).slice(0, 10);
        const weekEnd = day(7).slice(0, 10);
        const monthCells = await call("GET", `/api/tasks?dueAfter=${weekStart}&dueBefore=${weekEnd}&sortBy=dueDate&sortOrder=asc`, { token: M });
        assert.strictEqual(monthCells.status, 200);
        const ids = monthCells.body.tasks.map((t) => t._id);
        assert.ok(ids.includes(design._id) && ids.includes(liveTask._id), "in-range deadlines present");
        assert.ok(!ids.includes(research._id) && !ids.includes(overdue._id), "out-of-range deadlines excluded");
        assert.ok(monthCells.body.tasks.every((t) => t.dueDate), "every task carries the dueDate the grid buckets on");
        pass("Calendar Integration", `range query returned ${ids.length} tasks for the visible window only`);

        // ---------- 9. PROGRESS TRACKING ----------
        const half = await call("PUT", `/api/tasks/${devTask._id}/todo`, {
            token: M,
            body: { todoChecklist: [{ text: "step one", completed: true }, { text: "step two", completed: false }] },
        });
        assert.strictEqual(half.body.task.progress, 50, "progress recomputed from the checklist");
        assert.strictEqual(half.body.task.status, "In Progress", "status follows progress");
        assert.strictEqual(half.body.task.completedAt, null);

        const done = await call("PUT", `/api/tasks/${devTask._id}/todo`, {
            token: M,
            body: { todoChecklist: [{ text: "step one", completed: true }, { text: "step two", completed: true }] },
        });
        assert.strictEqual(done.body.task.progress, 100);
        assert.strictEqual(done.body.task.status, "Completed");
        assert.ok(done.body.task.completedAt, "completedAt stamped - this is what the trend chart reads");

        const analytics = await call("GET", "/api/tasks/analytics?days=30", { token: A });
        assert.strictEqual(analytics.status, 200);
        const { totals, byStatus: aStatus, byPriority: aPriority, byCategory: aCategory, trend, upcoming } = analytics.body;
        assert.strictEqual(totals.all, 5);
        assert.strictEqual(totals.completed, 1);
        assert.strictEqual(totals.completionRate, 20, "1 of 5 completed");
        assert.strictEqual(totals.overdue, 1);
        assert.ok(totals.avgProgress >= 0 && totals.avgProgress <= 100);
        assert.ok(aStatus.length > 0 && aPriority.length > 0);
        assert.strictEqual(aCategory.reduce((n, c) => n + c.count, 0), 5, "category breakdown covers every task");
        assert.strictEqual(trend.length, 30, "continuous 30-day axis");
        assert.strictEqual(trend[trend.length - 1].completed, 1, "today's completion lands on the trend");
        assert.ok(trend.every((p) => typeof p.created === "number"), "no gaps in the trend axis");
        assert.ok(upcoming.length > 0 && new Date(upcoming[0].dueDate) >= new Date(), "next deadlines are in the future");

        const memberAnalytics = await call("GET", "/api/tasks/analytics", { token: O });
        assert.strictEqual(memberAnalytics.body.totals.all, 0, "analytics are scoped per user");
        pass("Progress Tracking", `progress/status/completedAt recomputed; analytics totals=${totals.all} rate=${totals.completionRate}% trend=${trend.length}d`);

        // ---------- 1b. NOTIFICATION INBOX ----------
        const inbox = await call("GET", "/api/notifications", { token: M });
        assert.ok(inbox.body.notifications.length > 0);
        assert.ok(inbox.body.unreadCount > 0);
        assert.ok(inbox.body.notifications[0].task, "notifications link back to their task");

        const first = inbox.body.notifications[0];
        const read = await call("PUT", `/api/notifications/${first._id}/read`, { token: M });
        assert.strictEqual(read.status, 200);
        // A deadline reminder can land between the two calls, so count only what was in the inbox when it was read.
        const seen = new Set(inbox.body.notifications.map((n) => n._id));
        const unreadSeen = (list) => list.filter((n) => seen.has(n._id) && !n.read).length;
        const afterRead = await call("GET", "/api/notifications?limit=100", { token: M });
        assert.strictEqual(unreadSeen(afterRead.body.notifications), unreadSeen(inbox.body.notifications) - 1);
        assert.ok(read.body.unreadCount >= unreadSeen(afterRead.body.notifications));

        const foreign = await call("PUT", `/api/notifications/${first._id}/read`, { token: O });
        assert.strictEqual(foreign.status, 404, "you cannot touch another user's notifications");

        const allRead = await call("PUT", "/api/notifications/read-all", { token: M });
        assert.strictEqual(allRead.body.unreadCount, 0);
        pass("Notifications (inbox)", "list, unread count, mark one/all read, per-user isolation");

        // ---------- 7. DEADLINE ALERTS ----------
        // Something inside the 24h window, so the "due soon" branch has a subject.
        await mk({ title: "Submit the timesheet", category: "Operations", dueDate: hours(6) });

        let deadlineAlerts = [];
        for (let i = 0; i < 20; i += 1) {
            await sleep(1000);
            const notes = await call("GET", "/api/notifications?limit=100", { token: M });
            deadlineAlerts = notes.body.notifications.filter((n) => n.type === "overdue" || n.type === "deadline");
            if (deadlineAlerts.some((n) => n.type === "overdue") && deadlineAlerts.some((n) => n.type === "deadline")) break;
        }
        assert.ok(deadlineAlerts.some((n) => n.type === "overdue"), "overdue task must raise an alert");
        assert.ok(deadlineAlerts.some((n) => n.type === "deadline"), "task due within 24h must raise a reminder");

        // and the scan must not re-send on every pass
        const countA = deadlineAlerts.length;
        await sleep(4000);
        const later = await call("GET", "/api/notifications?limit=100", { token: M });
        const countB = later.body.notifications.filter((n) => n.type === "overdue" || n.type === "deadline").length;
        assert.strictEqual(countB, countA, "reminders must not repeat on every scan");
        pass("Deadline alerts", `${countA} reminder(s) raised by the scheduler, no duplicates after 2 more scans`);

        // ---------- 10. WHATSAPP NOTIFICATIONS ----------
        let sent = wa.received;
        for (let i = 0; i < 15 && sent.length === 0; i += 1) { await sleep(500); sent = wa.received; }
        assert.ok(sent.length > 0, "at least one WhatsApp message should have reached the gateway");

        // The gateway rejects a wrong key with a 401, so anything arriving here
        // proves the app authenticated - and the number proves normalisation ran
        // on the way in: the member registered with "98765 43210".
        assert.ok(sent.every((m) => m.to === "919876543210"),
            "every message is addressed to the assignee's normalised number");
        assert.ok(sent.some((m) => /localhost:5173\/user\/task-details\//.test(m.text)),
            "deep link back to the task");
        assert.ok(sent.some((m) => /Ada Admin assigned you/.test(m.text)),
            "the message names who acted");
        assert.ok(sent.every((m) => m.text.length <= 4096), "within the gateway's text limit");
        pass("WhatsApp Notifications", `${sent.length} message(s) delivered to the gateway, addressed + deep-linked`);

        // A member with no number on file must never reach the gateway - the
        // in-app alert still lands, which is the whole point of not hard-gating.
        const beforeSilent = wa.received.length;
        const silentTask = (await call("POST", "/api/tasks", {
            token: A, body: { title: "No number on file", dueDate: day(3), assignedTo: [outsider._id] },
        })).body.task;
        assert.ok(silentTask._id, "task for the number-less member was created");

        await sleep(2000);
        assert.ok(
            wa.received.slice(beforeSilent).every((m) => m.to === "919876543210"),
            "nothing was sent for the member who never saved a number"
        );
        const outsiderInbox = await call("GET", "/api/notifications?limit=100", { token: O });
        assert.ok(
            outsiderInbox.body.notifications.some((n) => /No number on file/.test(n.title)),
            "they still get the in-app notification"
        );
        pass("WhatsApp opt-in", "members without a saved number are skipped, in-app alert still delivered");

        // A number the server cannot normalise is refused rather than stored,
        // so nobody is left believing they are reachable when they are not.
        assert.strictEqual(
            (await call("PUT", "/api/auth/profile", { token: O, body: { phone: "12345" } })).status, 400,
            "a junk number is rejected"
        );
        const saved = await call("PUT", "/api/auth/profile", { token: O, body: { phone: "+91 91234 56789" } });
        assert.strictEqual(saved.status, 200);
        assert.strictEqual(saved.body.phone, "919123456789", "stored in the gateway's bare international form");
        pass("Phone number validation", "junk rejected with 400, valid input normalised to 919123456789");

        stream.close();

        // ---------- auth guards ----------
        assert.strictEqual((await call("GET", "/api/tasks")).status, 401);
        assert.strictEqual((await call("GET", "/api/notifications")).status, 401);
        assert.strictEqual((await call("GET", "/api/notifications/stream")).status, 401);
        assert.strictEqual((await call("POST", "/api/tasks", { token: M, body: { title: "x", assignedTo: [] } })).status, 403, "members cannot create tasks");
        assert.strictEqual((await call("GET", "/api/tasks/dashboard-data", { token: M })).status, 403);

        // A task id is guessable and the document carries descriptions, attachments
        // and comments - a member must not be able to read one they are not on.
        assert.strictEqual((await call("GET", `/api/tasks/${design._id}`, { token: O })).status, 403, "outsider cannot read a task by id");
        assert.strictEqual((await call("GET", `/api/tasks/${design._id}`, { token: M })).status, 200, "assignee can read it");
        assert.strictEqual((await call("GET", `/api/tasks/${design._id}`, { token: A })).status, 200, "admin can read any task");
        assert.strictEqual((await call("GET", "/api/nope")).status, 404);

        // A correctly signed token naming a user that no longer exists must be 401, not a 500.
        const ghost = require("jsonwebtoken").sign(
            { id: "64b7f9c2e1a2b3c4d5e6f7a8" }, "e2e-secret", { expiresIn: "2d" }
        );
        const ghostRes = await call("GET", "/api/tasks", { token: ghost });
        assert.strictEqual(ghostRes.status, 401, `deleted-user token should be 401, got ${ghostRes.status}`);
        assert.strictEqual((await call("GET", "/api/auth/profile", { token: ghost })).status, 401);
        assert.strictEqual((await call("GET", "/api/notifications", { token: ghost })).status, 401);
        assert.strictEqual((await call("GET", "/api/tasks", { token: "not-a-jwt" })).status, 401);
        assert.strictEqual((await call("POST", "/api/tasks/upload", { token: M })).status, 400, "upload with no file");
        const signupClosed = await call("POST", "/api/auth/register", { body: { name: "Rando", email: "rando@example.test", password: "pw123456" } });
        assert.strictEqual(signupClosed.status, 403, "open sign-up is closed once an admin exists");

        for (let i = 0; i < 10; i += 1) {
            assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: "throttle@example.test", password: "wrong-pw" } })).status, 401);
        }
        assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: "throttle@example.test", password: "wrong-pw" } })).status, 429, "11th failed login is throttled");
        assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: "throttle@example.test", password: "pw123456" } })).status, 429, "still throttled while the window is open");
        // Query-operator injection: an object where a string belongs is refused, never run as a query.
        assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: { $ne: null }, password: "pw123456" } })).status, 400, "object email refused on login");
        assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: "member@example.test", password: { $ne: "" } } })).status, 400, "object password refused on login");
        assert.strictEqual((await call("POST", "/api/auth/register", { body: { name: "X", email: { $ne: null }, password: "pw123456" } })).status, 400, "object email refused on register");
        const hdr = (await call("GET", "/api/auth/profile")).headers;
        assert.ok(/frame-ancestors 'none'/.test(hdr.get("content-security-policy")) && hdr.get("x-frame-options") === "DENY", "security headers are set");
        assert.strictEqual(hdr.get("x-powered-by"), null, "framework banner is hidden");
        // Revocation: logout and a password change end the sessions issued before them.
        assert.strictEqual((await call("POST", "/api/users", { token: A, body: { name: "Rev", email: "rev@example.test", password: "pw123456", role: "member" } })).status, 201);
        const revLogin = async () => (await call("POST", "/api/auth/login", { body: { email: "rev@example.test", password: "pw123456" } })).body.token;
        const r1 = await revLogin(), r2 = await revLogin();
        assert.strictEqual((await call("GET", "/api/auth/profile", { token: r1 })).status, 200, "fresh token works");
        await call("POST", "/api/auth/logout", { token: r1 });
        assert.strictEqual((await call("GET", "/api/auth/profile", { token: r1 })).status, 401, "token is dead after logout");
        assert.strictEqual((await call("GET", "/api/auth/profile", { token: r2 })).status, 401, "logout ends the account's other sessions too");
        const r3 = await revLogin(), r4 = await revLogin();
        const changed = await call("PUT", "/api/auth/profile", { token: r3, body: { currentPassword: "pw123456", password: "pw654321" } });
        assert.strictEqual(changed.status, 200);
        assert.strictEqual((await call("GET", "/api/auth/profile", { token: r4 })).status, 401, "other session ends on password change");
        assert.strictEqual((await call("GET", "/api/auth/profile", { token: r3 })).status, 401, "old token of the changing session ends too");
        assert.strictEqual((await call("GET", "/api/auth/profile", { token: changed.body.token })).status, 200, "the reply's fresh token keeps the user signed in");
        pass("Auth guards", "401 unauthenticated, 403 role-gated, JSON 404 on unknown API route");


        // ---------- DEPARTMENTS & HEAD-OF-DEPARTMENT HIERARCHY ----------
        // Two departments so we can prove a head is fenced into their own.
        const sales = (await call("POST", "/api/departments", { token: A, body: { name: "Sales" } })).body.department;
        const eng = (await call("POST", "/api/departments", { token: A, body: { name: "Engineering" } })).body.department;
        assert.ok(sales._id && eng._id, "admin can create departments");
        assert.strictEqual(
            (await call("POST", "/api/departments", { token: A, body: { name: "Sales" } })).status, 409,
            "duplicate department name is rejected"
        );

        const headSales = (await signUp({ name: "Hana Head", email: "head@example.test", password: "pw123456", role: "head" }));
        assert.strictEqual(headSales.role, "head", "an admin can create a head");
        const H = headSales.token;

        const salesMember = (await signUp({ name: "Sam Sales", email: "sam@example.test", password: "pw123456" }));
        const engMember = (await signUp({ name: "Eve Eng", email: "eve@example.test", password: "pw123456" }));

        // A head with no department yet can assign to nobody.
        assert.strictEqual(
            (await call("POST", "/api/tasks", {
                token: H, body: { title: "premature", dueDate: day(3), assignedTo: [salesMember._id] },
            })).status, 403,
            "head with no department cannot assign"
        );

        await call("POST", "/api/departments/" + sales._id + "/members", { token: A, body: { userId: headSales._id, head: true } });
        await call("POST", "/api/departments/" + sales._id + "/members", { token: A, body: { userId: salesMember._id } });
        await call("POST", "/api/departments/" + eng._id + "/members", { token: A, body: { userId: engMember._id } });

        // One head per department.
        const secondHead = (await signUp({ name: "Hugo Head", email: "hugo@example.test", password: "pw123456", role: "head" }));
        assert.strictEqual(
            (await call("POST", "/api/departments/" + sales._id + "/members", { token: A, body: { userId: secondHead._id, head: true } })).status,
            409, "a department may only have one head"
        );

        // Members cannot reshape the org chart.
        assert.strictEqual((await call("POST", "/api/departments", { token: M, body: { name: "Rogue" } })).status, 403);
        assert.strictEqual((await call("GET", "/api/departments", { token: M })).status, 403);
        assert.strictEqual(
            (await call("POST", "/api/departments/" + sales._id + "/members", { token: H, body: { userId: engMember._id } })).status,
            403, "a head cannot add members to their own department"
        );

        // A head sees only departments they LEAD.
        const headDepts = (await call("GET", "/api/departments", { token: H })).body.departments;
        assert.strictEqual(headDepts.length, 1, "head sees exactly one department");
        assert.strictEqual(headDepts[0].name, "Sales");
        assert.strictEqual(
            (await call("GET", "/api/departments/" + eng._id + "/members", { token: H })).status, 403,
            "head cannot read another department's members"
        );

        // The members list behind "Manage members" on /admin/departments.
        const salesRoster = await call("GET", "/api/departments/" + sales._id + "/members", { token: A });
        assert.strictEqual(salesRoster.status, 200, "admin can read a department roster");
        assert.deepStrictEqual(
            (salesRoster.body.members || []).map((m) => m.name),
            ["Hana Head", "Sam Sales"],
            "roster lists every member of the department"
        );
        assert.strictEqual(
            (salesRoster.body.members.find((m) => m.name === "Hana Head").memberships || [])
                .some((m) => String(m.department) === String(sales._id) && m.head),
            true, "roster says who heads this department"
        );

        // Assignment hierarchy.
        const headTask = await call("POST", "/api/tasks", {
            token: H, body: { title: "Head assigns in-dept", dueDate: day(3), assignedTo: [salesMember._id] },
        });
        assert.strictEqual(headTask.status, 201, "head assigns to their own member");
        assert.strictEqual(
            (await call("POST", "/api/tasks", {
                token: H, body: { title: "Cross-dept", dueDate: day(3), assignedTo: [engMember._id] },
            })).status, 403,
            "head cannot assign outside their department"
        );
        assert.strictEqual(
            (await call("POST", "/api/tasks", {
                token: A, body: { title: "Admin assigns anywhere", dueDate: day(3), assignedTo: [engMember._id, salesMember._id] },
            })).status, 201,
            "admin assigns across departments"
        );

        // The hole this work closed: PUT /api/tasks/:id used to have no check at all.
        const headTaskId = headTask.body.task._id;
        assert.strictEqual(
            (await call("PUT", "/api/tasks/" + headTaskId, { token: M, body: { title: "hijacked" } })).status, 403,
            "a member cannot edit an arbitrary task"
        );
        assert.strictEqual(
            (await call("PUT", "/api/tasks/" + headTaskId, { token: H, body: { assignedTo: [engMember._id] } })).status, 403,
            "a head cannot reassign out of their department"
        );
        assert.strictEqual(
            (await call("PUT", "/api/tasks/" + headTaskId, { token: H, body: { title: "Head edit" } })).status, 200,
            "a head can edit a task in their department"
        );

        // Dashboard figures are department-scoped, never org-wide.
        const headDash = (await call("GET", "/api/tasks/dashboard-data", { token: H })).body.data;
        const adminDash = (await call("GET", "/api/tasks/dashboard-data", { token: A })).body.data;
        assert.ok(headDash.allTasksCount < adminDash.allTasksCount, "head's task count is scoped, admin's is not");
        assert.strictEqual(headDash.allUsersCount, 2, "head counts only their own department's people");

        // Completion escalates past the task's own people: the assignee's department
        // head is copied even though they neither created it nor were assigned it.
        const escalated = (await call("POST", "/api/tasks", {
            token: A, body: { title: "Quarterly numbers", dueDate: day(4), assignedTo: [salesMember._id] },
        })).body.task;
        assert.strictEqual(
            (await call("PUT", "/api/tasks/" + escalated._id + "/status", {
                token: salesMember.token, body: { status: "Completed" },
            })).status, 200, "assignee completes their own task"
        );

        let headAlerts = [];
        for (let i = 0; i < 10; i += 1) {
            await sleep(300);
            headAlerts = (await call("GET", "/api/notifications?limit=100", { token: H }))
                .body.notifications.filter((n) => /Quarterly numbers is now Completed/.test(n.title));
            if (headAlerts.length) break;
        }
        assert.strictEqual(headAlerts.length, 1, "the department head is copied on a completion, exactly once");
        pass("Completion escalation", "department head notified on a completion they were neither assigned nor created");

        // ---------- REVIEW STEP + RECURRING TASKS ----------
        const SM = salesMember.token;
        const gst = (await call("POST", "/api/tasks", {
            token: A,
            body: {
                title: "File the GST return", dueDate: day(6), assignedTo: [salesMember._id],
                requiresReview: true, recurrence: "monthly",
                todoChecklist: [{ text: "collect invoices", completed: false }],
            },
        })).body.task;
        assert.strictEqual(gst.requiresReview, true);
        assert.strictEqual(gst.recurrence, "monthly");
        assert.strictEqual(
            (await call("POST", "/api/tasks", { token: A, body: { title: "bad", dueDate: day(1), assignedTo: [], recurrence: "hourly" } })).status,
            400, "unknown recurrence is rejected");

        // The assignee finishing sends it for review, not to Completed.
        let r = await call("PUT", `/api/tasks/${gst._id}/status`, { token: SM, body: { status: "Completed" } });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.updatedTask.status, "In Review");
        assert.strictEqual(r.body.updatedTask.completedAt, null);
        assert.strictEqual(
            (await call("PUT", `/api/tasks/${gst._id}/status`, { token: SM, body: { status: "In Review" } })).status,
            400, "In Review is set by the server, not requested");

        let reviewAlerts = [];
        for (let i = 0; i < 10; i += 1) {
            await sleep(300);
            reviewAlerts = (await call("GET", "/api/notifications?limit=100", { token: H }))
                .body.notifications.filter((n) => n.type === "review" && /File the GST return/.test(n.title));
            if (reviewAlerts.length) break;
        }
        assert.strictEqual(reviewAlerts.length, 1, "the assignee's head is asked to review");

        assert.strictEqual((await call("GET", `/api/tasks/${gst._id}`, { token: H })).body.canReview, true);
        assert.strictEqual((await call("GET", `/api/tasks/${gst._id}`, { token: SM })).body.canReview, false);
        assert.strictEqual(
            (await call("PUT", `/api/tasks/${gst._id}/review`, { token: SM, body: { action: "approve" } })).status,
            403, "nobody approves their own work");
        assert.strictEqual(
            (await call("PUT", `/api/tasks/${gst._id}/review`, { token: H, body: { action: "maybe" } })).status,
            400, "unknown review action");
        // secondHead ("Hugo Head") heads no department at all - not this task's assignee's department.
        assert.strictEqual(
            (await call("PUT", `/api/tasks/${gst._id}/review`, { token: secondHead.token, body: { action: "approve" } })).status,
            403, "a head of an unrelated department cannot review");

        // Send back with a note: back to In Progress, note lands as a comment.
        r = await call("PUT", `/api/tasks/${gst._id}/review`, { token: H, body: { action: "reject", note: "Attach the challan" } });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.task.status, "In Progress");
        assert.strictEqual(r.body.task.comments.at(-1).text, "Attach the challan");
        assert.strictEqual(
            (await call("PUT", `/api/tasks/${gst._id}/review`, { token: H, body: { action: "approve" } })).status,
            400, "only a task in review can be approved");

        // Resubmitting through the checklist also stops at In Review.
        r = await call("PUT", `/api/tasks/${gst._id}/todo`, {
            token: SM, body: { todoChecklist: [{ text: "collect invoices", completed: true }] },
        });
        assert.strictEqual(r.body.task.status, "In Review");

        // Approve: Completed, and exactly one next copy.
        r = await call("PUT", `/api/tasks/${gst._id}/review`, { token: A, body: { action: "approve" } });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.task.status, "Completed");
        assert.ok(r.body.task.completedAt, "approval stamps completedAt");
        const nextId = r.body.task.nextTask;
        assert.ok(nextId, "a recurring task spawns its next copy on completion");
        const approvedAt = r.body.task.completedAt;

        // Re-requesting Completed on already-approved work is a no-op, not a fresh
        // submission that could get demoted back to In Review.
        r = await call("PUT", `/api/tasks/${gst._id}/status`, { token: SM, body: { status: "Completed" } });
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.body.updatedTask.status, "Completed", "already-completed work isn't demoted back to review");
        assert.strictEqual(r.body.updatedTask.completedAt, approvedAt, "completedAt isn't reset");

        // Same for the checklist route: still 100% must not reopen it either.
        r = await call("PUT", `/api/tasks/${gst._id}/todo`, {
            token: SM, body: { todoChecklist: [{ text: "collect invoices", completed: true }] },
        });
        assert.strictEqual(r.body.task.status, "Completed", "checklist staying at 100% doesn't reopen a completed task");

        const next = (await call("GET", `/api/tasks/${nextId}`, { token: A })).body;
        assert.strictEqual(next.title, "File the GST return");
        assert.strictEqual(next.status, "To Do");
        assert.strictEqual(next.recurrence, "monthly");
        assert.strictEqual(next.requiresReview, true);
        assert.ok(next.todoChecklist.length === 1 && next.todoChecklist.every((t) => !t.completed), "checklist starts unticked");
        assert.ok(new Date(next.dueDate) > new Date(gst.dueDate), "next copy is due later");

        // Reopen and complete again: a reviewer completes directly, and no second copy appears.
        await call("PUT", `/api/tasks/${gst._id}/status`, { token: A, body: { status: "In Progress" } });
        r = await call("PUT", `/api/tasks/${gst._id}/status`, { token: A, body: { status: "Completed" } });
        assert.strictEqual(r.body.updatedTask.status, "Completed", "a reviewer skips their own review");
        assert.strictEqual(String(r.body.updatedTask.nextTask), String(nextId));
        const copies = (await call("GET", "/api/tasks?search=File%20the%20GST%20return", { token: A })).body.tasks;
        assert.strictEqual(copies.length, 2, "re-completing never spawns a second copy");

        const summary = (await call("GET", "/api/tasks", { token: A })).body.statusSummary;
        assert.strictEqual(typeof summary.inReviewTasks, "number", "In Review has its own tab count");
        pass("Review step & recurrence", "submit->review->send back->resubmit->approve; one next copy; reviewer completes directly");

        // ---------- CUSTOM RECURRENCE ----------
        const secondMonday = { every: 1, unit: "month", monthMode: "weekday", nth: 2, weekday: 1 };
        const customBody = (over) => ({ title: "Board pack", dueDate: "2027-03-01T00:00:00.000Z", assignedTo: [salesMember._id], recurrence: "custom", ...over });
        assert.strictEqual((await call("POST", "/api/tasks", { token: A, body: customBody({ recurrenceRule: undefined }) })).status, 400, "custom needs a rule");
        assert.strictEqual((await call("POST", "/api/tasks", { token: A, body: customBody({ recurrenceRule: { every: 0, unit: "day" } }) })).status, 400, "bad rule rejected");
        const board = (await call("POST", "/api/tasks", { token: A, body: customBody({ recurrenceRule: { ...secondMonday, monthDay: 9, weekdays: [3] } }) })).body.task;
        assert.strictEqual(board.recurrence, "custom");
        assert.deepStrictEqual(board.recurrenceRule, secondMonday, "rule stored without fields its unit does not use");
        const plain = (await call("POST", "/api/tasks", { token: A, body: customBody({ title: "Plain weekly", recurrence: "weekly", recurrenceRule: secondMonday }) })).body.task;
        assert.strictEqual(plain.recurrenceRule, null, "a non-custom repeat keeps no rule");

        r = await call("PUT", `/api/tasks/${board._id}/status`, { token: A, body: { status: "Completed" } });
        const boardNext = (await call("GET", `/api/tasks/${r.body.updatedTask.nextTask}`, { token: A })).body;
        assert.strictEqual(boardNext.dueDate, "2027-03-08T00:00:00.000Z", "next copy lands on the 2nd Monday");
        assert.deepStrictEqual(boardNext.recurrenceRule, secondMonday, "the copy carries the rule");

        const calCustom = (await call("GET", "/api/calendar?start=2027-03-01&end=2027-04-30T23:59:59Z", { token: A })).body;
        assert.deepStrictEqual(calCustom.recurring.filter((x) => x.taskId === boardNext._id).map((x) => x.dueDate.slice(0, 10)), ["2027-04-12"],
            "calendar projects custom repeats");
        assert.ok(calCustom.recurring.find((x) => x.taskId === boardNext._id).recurrenceRule, "projection carries the rule for its label");

        assert.strictEqual((await call("PUT", `/api/tasks/${boardNext._id}`, { token: A, body: { recurrenceRule: { every: 1, unit: "week", weekdays: [] } } })).status, 400,
            "editing to a bad rule is rejected");
        r = await call("PUT", `/api/tasks/${boardNext._id}`, { token: A, body: { recurrenceRule: { every: 3, unit: "day" } } });
        assert.deepStrictEqual(r.body.updatedTask.recurrenceRule, { every: 3, unit: "day" }, "the rule can be edited on its own");
        r = await call("PUT", `/api/tasks/${boardNext._id}`, { token: A, body: { recurrence: "weekly" } });
        assert.strictEqual(r.body.updatedTask.recurrence, "weekly");
        assert.strictEqual(r.body.updatedTask.recurrenceRule, null, "switching back to weekly clears the rule");
        assert.strictEqual((await call("PUT", `/api/tasks/${boardNext._id}`, { token: A, body: { recurrence: "custom" } })).status, 400,
            "switching to custom needs a rule");
        pass("Custom recurrence", "2nd Monday rule validated, stored, carried to the next copy, projected on the calendar, edited and cleared");

        // ---------- OVERDUE ESCALATION ----------
        const stuck = (await call("POST", "/api/tasks", {
            token: A, body: { title: "Stuck vendor payment", dueDate: day(-5), assignedTo: [salesMember._id] },
        })).body.task;
        const escalationsFor = async (token) => (await call("GET", "/api/notifications?limit=100", { token }))
            .body.notifications.filter((n) => n.type === "escalation" && String(n.task?._id || n.task) === stuck._id);

        let headEsc = [];
        for (let i = 0; i < 20; i += 1) {
            await sleep(1000);
            headEsc = await escalationsFor(H);
            if (headEsc.length) break;
        }
        assert.strictEqual(headEsc.length, 1, "the assignee's head hears about a task stuck overdue");
        assert.strictEqual((await escalationsFor(A)).length, 1, "so does the creator");
        assert.strictEqual((await escalationsFor(SM)).length, 0, "the assignee already gets the overdue alert");

        await sleep(4000);
        assert.strictEqual((await escalationsFor(H)).length, 1, "escalation is sent once, not every scan");

        // A task abandoned long past the escalation window (default 2-9 days) must not
        // alert on every scan after deploy - it's already old news, not a fresh escalation.
        const ancient = (await call("POST", "/api/tasks", {
            token: A, body: { title: "Ancient forgotten invoice", dueDate: day(-30), assignedTo: [salesMember._id] },
        })).body.task;
        const ancientEscalationsFor = async (token) => (await call("GET", "/api/notifications?limit=100", { token }))
            .body.notifications.filter((n) => n.type === "escalation" && String(n.task?._id || n.task) === ancient._id);
        await sleep(4000);
        assert.strictEqual((await ancientEscalationsFor(H)).length, 0, "a task overdue well past the window is not escalated");
        pass("Overdue escalation", "head + creator alerted once when a task is 2+ days overdue");

        // And so is the assignable-people list.
        const headUsers = (await call("GET", "/api/users", { token: H })).body.map((u) => u.email).sort();
        assert.deepStrictEqual(headUsers, ["head@example.test", "sam@example.test"], "head sees only their department");
        assert.strictEqual(
            (await call("GET", "/api/users/" + engMember._id, { token: H })).status, 403,
            "head cannot look up someone outside their department"
        );

        // Deleting a department detaches its members rather than orphaning the ref.
        await call("DELETE", "/api/departments/" + eng._id, { token: A });
        const engAfter = (await call("GET", "/api/users/" + engMember._id, { token: A })).body;
        assert.deepStrictEqual(engAfter.memberships, [],
            "deleting a department drops it from its members' memberships");
        pass("Departments & hierarchy", "admin-only org chart, head fenced to own department, PUT /tasks/:id locked down");
        // --- CSV member import ------------------------------------------
        const importRes = await uploadCsv(A, [
            "name,email,password,department",
            "Imported One,imported.one@e2e.test,secret123,sales",
            '"Two, Imported",imported.two@e2e.test,secret123,',
            "Bad Row,not-an-email,secret123,",
            "Short Pass,short.pass@e2e.test,abc,",
            ",noname@e2e.test,secret123,",
            "Existing Member,member@example.test,secret123,",
            "Ghost Dept,ghost.dept@e2e.test,secret123,Marketing",
            "",
        ].join("\n"));

        assert.strictEqual(importRes.status, 201, `import status ${importRes.status}`);
        assert.strictEqual(importRes.body.created, 2, "only the two clean rows are created");
        assert.strictEqual(importRes.body.skipped, 1, "the already-registered email is skipped, not overwritten");
        assert.deepStrictEqual(
            importRes.body.errors.map((e) => e.line), [4, 5, 6, 8],
            "bad rows are reported by their real line in the file"
        );
        assert.ok(
            /Unknown department: Marketing/.test(importRes.body.errors[3].message),
            "a department that does not exist fails its row instead of importing a department-less user"
        );

        // The whole point of the password column: the new member can actually log in.
        const importedLogin = await call("POST", "/api/auth/login", {
            body: { email: "imported.one@e2e.test", password: "secret123" },
        });
        assert.strictEqual(importedLogin.status, 200, "imported member can log in with the CSV password");
        assert.strictEqual(importedLogin.body.role, "member", "import never grants admin");

        const roster = await call("GET", "/api/users", { token: A });
        const quoted = roster.body.find((u) => u.email === "imported.two@e2e.test");
        assert.ok(quoted, "quoted-name row landed in the member list");
        assert.strictEqual(quoted.name, "Two, Imported", "a comma inside a quoted name does not split the row");
        assert.deepStrictEqual(quoted.memberships, [], "a blank department cell imports as no membership");

        // "sales" in the file must resolve to the "Sales" department created above.
        const placed = roster.body.find((u) => u.email === "imported.one@e2e.test");
        assert.strictEqual(String(placed.memberships[0].department?._id), String(sales._id),
            "department name resolves case-insensitively");
        assert.strictEqual(placed.memberships[0].head, false, "an imported member never arrives as a head");

        // Re-importing the same file must not duplicate anyone.
        const again = await uploadCsv(A, "name,email,password\nImported One,imported.one@e2e.test,secret123\n");
        assert.strictEqual(again.body.created, 0);
        assert.strictEqual(again.body.skipped, 1);

        assert.strictEqual((await uploadCsv(M, "name,email,password\nX,x@e2e.test,secret123\n")).status, 403, "members cannot import");
        assert.strictEqual((await uploadCsv(A, "id,title\n1,nope\n")).status, 400, "a file without the required columns is rejected");
        assert.strictEqual((await uploadCsv(A, "name,email,password\n", "members.txt")).status, 400, "non-csv extension is rejected");
        assert.strictEqual((await call("POST", "/api/users/import", { token: A })).status, 400, "import with no file");
        pass("CSV Member Import", `created ${importRes.body.created}, skipped ${importRes.body.skipped}, ${importRes.body.errors.length} row errors by line; admin-only`);

        // --- admin creates a single user ---------------------------------
        const ops = (await call("POST", "/api/departments", { token: A, body: { name: "Ops" } })).body.department;
        const newUser = (body) => call("POST", "/api/users", { token: A, body: { password: "secret123", ...body } });

        const madeMember = await newUser({ name: "Mia Member", email: " Mia.Member@E2E.test ", role: "member", phone: "98765 22222", department: ops._id });
        assert.strictEqual(madeMember.status, 201, `create member status ${madeMember.status}`);
        assert.strictEqual(madeMember.body.user.email, "mia.member@e2e.test", "email is stored trimmed and lowercased");
        assert.strictEqual(madeMember.body.user.phone, "919876522222", "phone is normalised");
        assert.strictEqual(madeMember.body.user.password, undefined, "the password hash never leaves the server");
        assert.deepStrictEqual(madeMember.body.user.memberships.map((m) => [String(m.department), m.head]), [[ops._id, false]]);

        const madeHead = await newUser({ name: "Otto Ops", email: "otto@e2e.test", role: "head", department: ops._id, head: true });
        assert.strictEqual(madeHead.status, 201, `create head status ${madeHead.status}`);
        assert.strictEqual(madeHead.body.user.memberships[0].head, true, "a head can be created as head of a department");
        assert.strictEqual((await newUser({ name: "Ada Admin", email: "ada@e2e.test", role: "admin" })).status, 403, "an admin cannot add an admin");
        const madeAdmin = await call("POST", "/api/users", { token: S, body: { name: "Ada Admin", email: "ada@e2e.test", password: "secret123", role: "admin" } });
        assert.strictEqual(madeAdmin.status, 201, `create admin status ${madeAdmin.status}`);

        for (const [email, role] of [["mia.member@e2e.test", "member"], ["otto@e2e.test", "head"], ["ada@e2e.test", "admin"]]) {
            const login = await call("POST", "/api/auth/login", { body: { email, password: "secret123" } });
            assert.strictEqual(login.status, 200, `${email} can log in with the admin-set password`);
            assert.strictEqual(login.body.role, role, `${email} has the role the admin picked`);
        }

        assert.strictEqual((await newUser({ name: "Dup", email: "MIA.member@e2e.test", role: "member" })).status, 409, "duplicate email, any case");
        assert.strictEqual((await newUser({ name: "Bad", email: "bad@e2e.test", role: "owner" })).status, 400, "unknown role");
        assert.strictEqual((await newUser({ name: "Short", email: "short@e2e.test", role: "member", password: "123" })).status, 400, "short password");
        assert.strictEqual((await newUser({ name: "Phone", email: "phone@e2e.test", role: "member", phone: "12345" })).status, 400, "junk phone is rejected, not dropped");
        assert.strictEqual((await newUser({ name: "Rep", email: "rep2@e2e.test", role: "member", department: ops._id, head: true })).status, 400, "a member cannot be made head");
        assert.strictEqual((await newUser({ name: "Two", email: "two@e2e.test", role: "head", department: ops._id, head: true })).status, 409, "a department keeps one head");
        assert.strictEqual((await call("POST", "/api/users", { token: S, body: { name: "Adm", email: "adm2@e2e.test", password: "secret123", role: "admin", department: ops._id } })).status, 400, "admins do not belong to a department");
        assert.strictEqual((await newUser({ name: "Gone", email: "gone@e2e.test", role: "member", department: "64b000000000000000000000" })).status, 404, "unknown department");
        assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: "two@e2e.test", password: "secret123" } })).status, 401, "a rejected create leaves no account behind");
        assert.strictEqual((await call("POST", "/api/users", { token: M, body: { name: "X", email: "x2@e2e.test", password: "secret123", role: "admin" } })).status, 403, "members cannot create users");
        assert.strictEqual((await call("POST", "/api/users", { token: H, body: { name: "X", email: "x3@e2e.test", password: "secret123", role: "member" } })).status, 403, "heads cannot create users");

        // The person then replaces the admin-set password - but only by proving they know it.
        const miaToken = (await call("POST", "/api/auth/login", { body: { email: "mia.member@e2e.test", password: "secret123" } })).body.token;
        assert.strictEqual((await call("PUT", "/api/auth/profile", { token: miaToken, body: { password: "brandnew99" } })).status, 400, "new password without the current one");
        assert.strictEqual((await call("PUT", "/api/auth/profile", { token: miaToken, body: { password: "brandnew99", currentPassword: "wrong-one" } })).status, 400, "wrong current password is a form error, not a 401 (which logs the client out)");
        assert.strictEqual((await call("PUT", "/api/auth/profile", { token: miaToken, body: { password: "123", currentPassword: "secret123" } })).status, 400, "new password too short");
        assert.strictEqual((await call("PUT", "/api/auth/profile", { token: miaToken, body: { password: "brandnew99", currentPassword: "secret123" } })).status, 200, "password change");
        assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: "mia.member@e2e.test", password: "brandnew99" } })).status, 200, "the new password works");
        assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: "mia.member@e2e.test", password: "secret123" } })).status, 401, "the old one does not");
        pass("Admin creates users", "member/head/admin created with department + headship; same rules as Departments; password change needs the current one");

        // --- admin resets a head's or member's password ------------------
        const reset = (id, password, token = A) => call("PUT", `/api/users/${id}/password`, { token, body: { password } });
        const ottoToken = (await call("POST", "/api/auth/login", { body: { email: "otto@e2e.test", password: "secret123" } })).body.token;
        assert.strictEqual((await reset(madeHead.body.user._id, "reset-head1")).status, 200, "admin resets a head");
        assert.strictEqual((await call("GET", "/api/auth/profile", { token: ottoToken })).status, 401, "the reset signs the head out everywhere");
        assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: "otto@e2e.test", password: "reset-head1" } })).status, 200, "head logs in with the reset password");
        assert.strictEqual((await reset(madeMember.body.user._id, "reset-mem1")).status, 200, "admin resets a member");
        assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: "mia.member@e2e.test", password: "reset-mem1" } })).status, 200, "member logs in with the reset password");
        assert.strictEqual((await reset(madeAdmin.body.user._id, "reset-adm1")).status, 403, "another admin's password is not resettable");
        assert.strictEqual((await reset(madeMember.body.user._id, "123")).status, 400, "reset password too short");
        assert.strictEqual((await reset("64b000000000000000000000", "reset-mem1")).status, 404, "unknown user");
        assert.strictEqual((await reset(madeMember.body.user._id, "reset-mem2", H)).status, 403, "heads cannot reset passwords");
        assert.strictEqual((await reset(madeMember.body.user._id, "reset-mem2", M)).status, 403, "members cannot reset passwords");
        pass("Admin resets passwords", "head and member only; old sessions end; admin-only");

        // ---------- SALES PIPELINE ----------
        // Fresh actors: this block must not depend on departments earlier
        // blocks create and delete.
        const crm = (await call("POST", "/api/departments", { token: A, body: { name: "CRM" } })).body.department;
        const crmHead = (await signUp({ name: "Hera Head", email: "crmhead@example.test", password: "pw123456", role: "head" }));
        const rep = (await signUp({ name: "Ravi Rep", email: "rep@example.test", password: "pw123456", phone: "98765 11111" }));
        const rival = (await signUp({ name: "Rita Rival", email: "rival@example.test", password: "pw123456" }));
        for (const u of [crmHead, rep, rival]) {
            await call("POST", "/api/departments/" + crm._id + "/members", {
                // Headship is explicit now - the head role alone does not grant it.
                token: A, body: { userId: u._id, head: String(u._id) === String(crmHead._id) },
            });
        }
        // The CRM department must grant both screens or every call below 403s.
        await call("PUT", "/api/departments/" + crm._id, { token: A, body: { modules: ["sales", "leads"] } });
        const CH = crmHead.token, R = rep.token, RV = rival.token;

        const mkLead = async (token, over = {}) => call("POST", "/api/leads", {
            token,
            body: { company: "ABC Industries", contactName: "Rajesh Sharma", phone: "98765 43210",
                    product: "Firewall", source: "Website", value: 120000, ...over },
        });

        const created = await mkLead(R);
        assert.strictEqual(created.status, 201, `lead create failed: ${created.text}`);
        assert.strictEqual(created.body.lead.stage, "New", "a new lead starts in New");
        assert.strictEqual(String(created.body.lead.owner), String(rep._id), "owner defaults to the caller");
        assert.strictEqual(created.body.lead.phone, "919876543210", "phone is normalised on the way in");
        assert.strictEqual(created.body.lead.history.length, 1, "creation is recorded in history");

        // The invariant: an owned lead always has a next action.
        assert.ok(created.body.task, "creating a lead creates its first follow-up task");
        assert.strictEqual(String(created.body.task.lead), String(created.body.lead._id));
        assert.strictEqual(created.body.task.category, "Sales");
        assert.deepStrictEqual(created.body.task.assignedTo.map(String), [String(rep._id)]);

        // That task is an ordinary task, so it shows up in the rep's normal list.
        const repTasks = await call("GET", "/api/tasks", { token: R });
        assert.ok(repTasks.body.tasks.some((t) => String(t._id) === String(created.body.task._id)),
            "the follow-up is a first-class task in the existing list");

        // Anyone with Leads may assign, but only to someone whose department grants Leads.
        const noLeads = await signUp({ name: "Nico Noleads", email: "noleads@example.test", password: "pw123456" });
        assert.strictEqual((await mkLead(R, { owner: noLeads._id })).status, 403, "a member cannot assign to someone without Leads");
        assert.strictEqual((await mkLead(CH, { owner: rep._id })).status, 201, "a head assigns inside their department");
        assert.strictEqual((await mkLead(A, { owner: rival._id })).status, 201, "an admin assigns to anyone");
        assert.strictEqual((await call("POST", "/api/leads", { token: R, body: { contactName: "No Company" } })).status, 400,
            "company is required");

        // An assignment the rep did not make must reach them on WhatsApp.
        await sleep(300);
        assert.ok(wa.received.some((m) => m.to === "919876511111" && /ABC Industries/.test(m.text)),
            "assigning a lead notifies the owner over the existing WhatsApp path");

        // Scope: a rep sees only their own leads, a head sees the department,
        // an admin sees everything.
        const repList = await call("GET", "/api/leads", { token: R });
        assert.ok(repList.body.leads.every((l) => String(l.owner._id) === String(rep._id)),
            "a member sees only leads they own");
        assert.strictEqual(repList.body.leads.length, 2, "the rep owns their own lead plus the one the head assigned");

        const headList = await call("GET", "/api/leads", { token: CH });
        assert.strictEqual(headList.body.leads.length, 3, "a head sees the whole department");

        // The escalation attempt: a query parameter must not widen scope.
        const widened = await call("GET", "/api/leads?owner=" + rival._id, { token: R });
        assert.strictEqual(widened.body.leads.length, 0, "?owner= cannot widen a member's scope");

        // A head narrowing to one rep still works.
        const narrowed = await call("GET", "/api/leads?owner=" + rep._id, { token: CH });
        assert.strictEqual(narrowed.body.leads.length, 2, "a head may filter down to one rep");
        // The dashboard's who-has-what links add the created-in range it counted.
        const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
        assert.strictEqual((await call("GET", `/api/leads?owner=${rep._id}&from=${today}&to=${today}`, { token: CH })).body.leads.length, 2);
        assert.strictEqual((await call("GET", `/api/leads?owner=${rep._id}&from=2020-01-01&to=2020-01-31`, { token: CH })).body.leads.length, 0);
        assert.strictEqual((await call("GET", "/api/leads?from=junk", { token: CH })).status, 400);
        // Drill-downs: open pipeline, and won / lost by the day they closed.
        assert.strictEqual((await call("GET", `/api/leads?owner=${rep._id}&open=1`, { token: CH })).body.leads.length, 2, "new leads are in the open pipeline");
        assert.strictEqual((await call("GET", `/api/leads?owner=${rep._id}&from=${today}&to=${today}&by=closed`, { token: CH })).body.leads.length, 0, "nothing closed yet");

        await mkLead(R, { company: "XYZ Hotel", product: "CCTV", source: "Referral", value: 45000 });
        assert.strictEqual((await call("GET", "/api/leads?product=CCTV", { token: R })).body.leads.length, 1);
        assert.strictEqual((await call("GET", "/api/leads?q=hotel", { token: R })).body.leads.length, 1,
            "search is case-insensitive");
        assert.strictEqual((await call("GET", "/api/leads?q=x.z", { token: R })).body.leads.length, 0,
            "regex metacharacters stay literal");

        const abcId = created.body.lead._id;

        const detail = await call("GET", `/api/leads/${abcId}`, { token: R });
        assert.strictEqual(detail.status, 200);
        assert.strictEqual(detail.body.lead.company, "ABC Industries");
        assert.strictEqual(detail.body.tasks.length, 1, "the detail view carries the lead's tasks");

        // A lead outside your scope is indistinguishable from one that is not there.
        assert.strictEqual((await call("GET", `/api/leads/${abcId}`, { token: RV })).status, 404,
            "another rep's lead reads as not found, not as forbidden");
        assert.strictEqual((await call("PUT", `/api/leads/${abcId}`, { token: RV, body: { value: 1 } })).status, 404);
        assert.strictEqual((await call("GET", `/api/leads/${abcId}`, { token: CH })).status, 200,
            "the head of the department can read it");

        const edited = await call("PUT", `/api/leads/${abcId}`, { token: R, body: { value: 150000, contactName: "R. Sharma" } });
        assert.strictEqual(edited.body.lead.value, 150000);
        assert.strictEqual(edited.body.lead.contactName, "R. Sharma");

        // Stage never moves through the generic edit, so every stage change is
        // guaranteed to leave a history line behind.
        const sneaky = await call("PUT", `/api/leads/${abcId}`, { token: R, body: { stage: "Won" } });
        assert.strictEqual(sneaky.body.lead.stage, "New", "PUT /:id ignores stage");

        assert.strictEqual((await call("PUT", `/api/leads/${abcId}`, { token: R, body: { owner: noLeads._id } })).status, 403,
            "a member cannot hand their lead to someone who cannot open leads");

        assert.strictEqual((await call("DELETE", `/api/leads/${abcId}`, { token: R })).status, 403, "members cannot delete");
        assert.strictEqual((await call("DELETE", `/api/leads/${abcId}`, { token: CH })).status, 403, "heads cannot delete");

        const moved = await call("PUT", `/api/leads/${abcId}/stage`, { token: R, body: { stage: "Proposal", note: "quote sent" } });
        assert.strictEqual(moved.body.lead.stage, "Proposal");
        assert.strictEqual(moved.body.lead.closedAt, null, "an open stage leaves closedAt unset");
        assert.ok(moved.body.lead.history.some((h) => /Proposal/.test(h.text) && /quote sent/.test(h.text)),
            "the stage change and its note land in history");

        const won = await call("PUT", `/api/leads/${abcId}/stage`, { token: R, body: { stage: "Won" } });
        assert.ok(won.body.lead.closedAt, "Won stamps closedAt");

        // A closed deal must stop nagging: its outstanding follow-up would sit in
        // the owner's Overdue list forever otherwise.
        const afterWon = await call("GET", `/api/leads/${abcId}`, { token: R });
        assert.ok(afterWon.body.tasks.length > 0 && afterWon.body.tasks.every((t) => t.status === "Completed"),
            "closing a lead completes its outstanding follow-ups");

        const reopened = await call("PUT", `/api/leads/${abcId}/stage`, { token: R, body: { stage: "Negotiation" } });
        assert.strictEqual(reopened.body.lead.closedAt, null, "moving back off a closed stage clears closedAt");

        // ...and reopening restores the invariant that an owned lead always has
        // a next action, or the lead goes quiet.
        const afterReopen = await call("GET", `/api/leads/${abcId}`, { token: R });
        assert.ok(afterReopen.body.tasks.some((t) => t.status !== "Completed"),
            "reopening a closed lead gives it a fresh follow-up");

        const lost = await call("PUT", `/api/leads/${abcId}/stage`, { token: R, body: { stage: "Lost", lostReason: "price" } });
        assert.strictEqual(lost.body.lead.lostReason, "price");
        assert.ok(lost.body.lead.closedAt, "Lost stamps closedAt too");

        assert.strictEqual((await call("PUT", `/api/leads/${abcId}/stage`, { token: R, body: { stage: "Nonsense" } })).status, 400,
            "an unknown stage is rejected");
        assert.strictEqual((await call("PUT", `/api/leads/${abcId}/stage`, { token: RV, body: { stage: "Won" } })).status, 404,
            "another rep cannot move your lead");

        // A fresh lead so the outcome path starts from New with a live task.
        const fresh = await mkLead(R, { company: "PQR Pvt Ltd", product: "SD-WAN", value: 300000 });
        const pqr = fresh.body.lead._id, pqrTask = fresh.body.task._id;

        const logged = await call("POST", `/api/leads/${pqr}/outcome`, {
            token: R,
            body: { taskId: pqrTask, outcome: "Interested", note: "wants a demo", nextFollowUp: day(2), nextTitle: "Demo — PQR" },
        });
        assert.strictEqual(logged.status, 200, `outcome failed: ${logged.text}`);
        assert.strictEqual(logged.body.lead.stage, "Contacted", "a touch on a New lead advances it to Contacted");
        assert.strictEqual(logged.body.completedTask.status, "Completed", "the referenced task is closed out");
        assert.ok(logged.body.nextTask, "the successor follow-up is created");
        assert.strictEqual(logged.body.nextTask.title, "Demo — PQR");
        assert.strictEqual(logged.body.nextSkipped, false);
        assert.ok(logged.body.lead.history.some((h) => /wants a demo/.test(h.text)));

        // A follow-up carries a time of day: when to contact the person. It is kept to the
        // minute, reminds the owner at that moment, and messages print the time.
        const callAt = "2030-03-14T10:00:00.000Z"; // 3:30 pm IST
        const timedTouch = await call("POST", `/api/leads/${pqr}/outcome`, {
            token: R, body: { outcome: "Interested", nextFollowUp: callAt },
        });
        assert.strictEqual(new Date(timedTouch.body.nextTask.dueDate).toISOString(), callAt, "the follow-up keeps its time");
        assert.strictEqual(new Date(timedTouch.body.nextTask.remindAt).toISOString(), callAt, "the owner is reminded at the contact time");
        // Close it again so the default-follow-up check below still starts from one open task.
        await call("POST", `/api/leads/${pqr}/outcome`, { token: R, body: { taskId: timedTouch.body.nextTask._id, outcome: "Interested" } });
        await mkLead(A, { company: "Timed Call Co", owner: rep._id, firstFollowUp: callAt });
        await sleep(200);
        assert.ok((await call("GET", "/api/notifications", { token: R })).body.notifications
            .some((n) => /Timed Call Co/.test(n.message) && /14\/03\/2030, 3:30 pm/i.test(n.message)),
            "the assignment message says when to call, with the time");

        // A task belonging to a different lead must never be closeable from here.
        assert.strictEqual((await call("POST", `/api/leads/${pqr}/outcome`, {
            token: R, body: { taskId: created.body.task._id, outcome: "Interested" },
        })).status, 400, "a task from another lead is rejected");

        assert.strictEqual((await call("POST", `/api/leads/${pqr}/outcome`, {
            token: R, body: { outcome: "Maybe" },
        })).status, 400, "an unknown outcome is rejected");

        // Closing the only open task without naming a successor must not leave an
        // open lead with no next action.
        const unnamed = await call("POST", `/api/leads/${pqr}/outcome`, {
            token: R, body: { taskId: logged.body.nextTask._id, outcome: "Follow-up required" },
        });
        assert.strictEqual(unnamed.status, 200, `outcome failed: ${unnamed.text}`);
        assert.ok(unnamed.body.nextTask, "an open lead whose last task was closed gets a default follow-up");

        // Closing the lead must suppress the successor rather than queue dead work.
        const closed = await call("POST", `/api/leads/${pqr}/outcome`, {
            token: R, body: { taskId: unnamed.body.nextTask._id, outcome: "Not interested", nextFollowUp: day(5) },
        });
        assert.strictEqual(closed.body.lead.stage, "Lost");
        assert.ok(closed.body.lead.closedAt, "closing through an outcome stamps closedAt");
        assert.strictEqual(closed.body.nextTask, null, "no follow-up is created on a closed lead");
        assert.strictEqual(closed.body.nextSkipped, true, "and the response says it was skipped");

        const afterClose = await call("GET", `/api/leads/${pqr}`, { token: R });
        assert.ok(afterClose.body.tasks.every((t) => t.status === "Completed"),
            "closing through an outcome also clears the lead's outstanding follow-ups");

        const repPipe = await call("GET", "/api/leads/pipeline", { token: R });
        assert.strictEqual(repPipe.status, 200, `pipeline failed: ${repPipe.text}`);
        assert.strictEqual(repPipe.body.stages.length, 8, "every stage comes back, including the empty ones");
        assert.deepStrictEqual(
            repPipe.body.stages.map((s) => s.stage),
            ["New", "Contacted", "Qualified", "Demo", "Proposal", "Negotiation", "Won", "Lost"],
            "stages arrive in pipeline order so the funnel does not reshuffle"
        );
        assert.ok(repPipe.body.stages.some((s) => s.stage === "Lost" && s.count === 2),
            "both closed leads land in Lost");
        assert.strictEqual(repPipe.body.owners, undefined, "a member gets no per-rep breakdown");

        // Closed value is excluded from pipeline value.
        const openStages = repPipe.body.stages.filter((s) => !["Won", "Lost"].includes(s.stage));
        assert.strictEqual(
            repPipe.body.totals.pipelineValue,
            openStages.reduce((n, s) => n + s.value, 0),
            "pipeline value sums the open stages only"
        );

        const headPipe = await call("GET", "/api/leads/pipeline", { token: CH });
        assert.ok(Array.isArray(headPipe.body.owners), "a head gets the per-rep table");
        const repRow = headPipe.body.owners.find((o) => String(o.owner?._id) === String(rep._id));
        assert.ok(repRow && repRow.owner.name === "Ravi Rep", "rows carry the rep's name, not a bare id");
        assert.ok(headPipe.body.totals.leads >= repPipe.body.totals.leads, "the head's totals cover the department");

        // ---------- WHO HAS WHAT: department tabs, lead stages, date range ----------
        const opsDept = (await call("POST", "/api/departments", { token: A, body: { name: "Field Ops" } })).body.department;
        const whw = (token, query = "") => call("GET", `/api/tasks/manager-dashboard?tzOffset=-330${query}`, { token });
        const crmView = await whw(A, `&department=${crm._id}`);
        assert.strictEqual(crmView.status, 200, crmView.text);
        assert.ok(crmView.body.departments.some((d) => String(d._id) === String(opsDept._id)), "admins get a tab for every department");
        assert.deepStrictEqual(crmView.body.employees.map((e) => e.name).sort(), ["Hera Head", "Ravi Rep", "Rita Rival"],
            "a department tab lists only that department's members");
        const repLeads = (await call("GET", "/api/leads?limit=100", { token: R })).body.leads;
        const repRowWhw = crmView.body.employees.find((e) => String(e._id) === String(rep._id));
        assert.deepStrictEqual(Object.keys(repRowWhw.leads), ["New", "Contacted", "Qualified", "Demo", "Proposal", "Negotiation", "Won", "Lost"],
            "every stage is a column, in pipeline order");
        assert.strictEqual(Object.values(repRowWhw.leads).reduce((n, c) => n + c, 0), repLeads.length,
            "today's range counts every lead the rep owns, by current stage");
        assert.strictEqual(repRowWhw.leads.Lost, repLeads.filter((l) => l.stage === "Lost").length);
        assert.ok("open" in repRowWhw && "overdue" in repRowWhw, "task columns stay");
        const crmTab = crmView.body.departments.find((d) => String(d._id) === String(crm._id));
        assert.strictEqual(crmTab.open, crmView.body.employees.reduce((n, e) => n + e.open, 0), "a department's open work is its people's");
        assert.ok(crmView.body.departments.every((d) => typeof d.overdue === "number"), "...and every department has its late count, whichever tab is open");
        const pastView = await whw(A, `&department=${crm._id}&from=2020-01-01&to=2020-01-31`);
        assert.ok(pastView.body.employees.every((e) => Object.values(e.leads).every((c) => c === 0)),
            "leads created outside the range are not counted");
        const headTabs = await whw(CH);
        assert.deepStrictEqual(headTabs.body.departments.map((d) => d.name), ["CRM"], "a head gets tabs only for departments they head");
        assert.strictEqual((await whw(CH, `&department=${opsDept._id}`)).status, 403, "a head cannot open another department's tab");
        assert.strictEqual((await whw(A, "&from=2026-02-30")).status, 400, "a bad date is refused");
        pass("Who has what", "department tabs, lead stages per person, date range, head scope");

        // ---------- LEAD ASSIGNMENT BY ANY LEADS USER ----------
        const assignees = await call("GET", "/api/leads/assignees", { token: R });
        assert.strictEqual(assignees.status, 200, assignees.text);
        const assigneeNames = assignees.body.map((p) => p.name);
        assert.ok(assigneeNames.includes("Rita Rival") && assigneeNames.includes("Ravi Rep"), "the picker lists Leads people, self included");
        assert.ok(!assigneeNames.includes("Nico Noleads"), "people without Leads are not offered");
        const handed = await mkLead(R, { company: "Handover Ltd", owner: rival._id });
        assert.strictEqual(handed.status, 201, `a member creates a lead for a Leads colleague: ${handed.text}`);
        assert.strictEqual(String(handed.body.lead.owner), String(rival._id));
        const passAlong = (await mkLead(R, { company: "Pass Along Pvt" })).body.lead;
        const passed = await call("PUT", `/api/leads/${passAlong._id}`, { token: R, body: { owner: rival._id } });
        assert.strictEqual(passed.status, 200, `a member reassigns their lead: ${passed.text}`);
        assert.ok(passed.body.lead.history.some((h) => /Reassigned to Rita Rival by Ravi Rep/.test(h.text)), "the handover is in history");
        assert.strictEqual((await call("GET", `/api/leads/${passAlong._id}`, { token: R })).status, 404, "a handed-over lead leaves the giver's scope");
        assert.strictEqual((await call("GET", `/api/leads/${passAlong._id}`, { token: RV })).status, 200, "and lands with the new owner");
        pass("Lead assignment", "any Leads user assigns to Leads people; picker list; handover leaves scope");

        // ---------- PROPOSAL FILES ON A LEAD ----------
        const propLead = (await mkLead(R, { company: "Proposal Works" })).body.lead;
        const sendProposal = (token, files, id = propLead._id) =>
            call("POST", `/api/leads/${id}/proposals`, { token, raw: multipart("files", files) });
        const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        const propUp = await sendProposal(R, [
            { name: "quote.pdf", type: "application/pdf", content: "%PDF-1.4 quote" },
            { name: "terms.docx", type: DOCX, content: "PK docx" },
            { name: "notes.txt", type: "text/plain", content: "plain notes" },
            { name: "site.png", type: "image/png", content: "PNGDATA" },
        ]);
        assert.strictEqual(propUp.status, 200, `proposal upload failed: ${propUp.text}`);
        assert.deepStrictEqual(propUp.body.lead.proposals.map((p) => p.name), ["quote.pdf", "terms.docx", "notes.txt", "site.png"],
            "images, PDF, DOCX and TXT are accepted and kept on the lead");
        assert.ok(propUp.body.lead.history.some((h) => /proposal/i.test(h.text)), "the upload is recorded in history");
        assert.strictEqual((await sendProposal(R, [{ name: "a.zip", type: "application/zip", content: "PK" }])).status, 400,
            "other types (zip) are refused for proposals");
        assert.strictEqual((await sendProposal(RV, [{ name: "x.pdf", type: "application/pdf", content: "%PDF" }])).status, 404,
            "someone who cannot see the lead cannot upload to it");
        const propUrl = propUp.body.lead.proposals[0].url;
        assert.strictEqual((await call("GET", propUrl, { token: CH })).status, 200, "a head who can see the lead downloads the proposal");
        assert.strictEqual((await call("GET", propUrl, { token: RV })).status, 404, "someone who cannot see the lead cannot download it");
        assert.strictEqual((await call("GET", `/api/leads/${propLead._id}`, { token: R })).body.lead.proposals.length, 4,
            "the lead detail carries its proposals");
        pass("Lead proposals", "image/PDF/DOCX/TXT upload on a lead, history, lead-scoped download");

        // ---------- DEPARTMENT MODULE ACCESS ----------
        // Marketing grants Leads only; CRM grants both. A rep in BOTH is the
        // case the single-department model could not express at all.
        const mkt = (await call("POST", "/api/departments", { token: A, body: { name: "Mktg" } })).body.department;
        const walled = (await call("POST", "/api/departments", { token: A, body: { name: "Walled" } })).body.department;
        await call("PUT", "/api/departments/" + mkt._id, { token: A, body: { modules: ["leads"] } });
        // `walled` deliberately gets no modules at all.

        const mktHead = (await signUp({ name: "Maya Marketing", email: "mkthead@example.test", password: "pw123456", role: "head" }));
        const walledOff = (await signUp({ name: "Owen Outsider", email: "walledoff@example.test", password: "pw123456" }));
        const MH = mktHead.token, OU = walledOff.token;

        await call("POST", "/api/departments/" + mkt._id + "/members", { token: A, body: { userId: mktHead._id, head: true } });
        await call("POST", "/api/departments/" + walled._id + "/members", { token: A, body: { userId: walledOff._id } });
        // The dual-member: already a CRM rep, now also in Marketing.
        await call("POST", "/api/departments/" + mkt._id + "/members", { token: A, body: { userId: rep._id } });

        // A department with no modules ticked loses both screens entirely.
        assert.strictEqual((await call("GET", "/api/leads", { token: OU })).status, 403,
            "a department granting nothing cannot reach the lead list");
        assert.strictEqual((await call("GET", "/api/leads/pipeline", { token: OU })).status, 403,
            "...nor the pipeline");

        // Marketing grants leads but not sales.
        assert.strictEqual((await call("GET", "/api/leads", { token: MH })).status, 200,
            "the marketing head reaches the lead list");
        assert.strictEqual((await call("GET", "/api/leads/pipeline", { token: MH })).status, 403,
            "the marketing head does NOT reach the sales dashboard");

        // Modules are a union: the rep is in CRM (both) and Marketing (leads).
        assert.strictEqual((await call("GET", "/api/leads/pipeline", { token: R })).status, 200,
            "a member of a sales-granting department keeps the dashboard");

        // The accepted consequence of a shared lead pool: leads carry no
        // department, so BOTH of the rep's heads see all of the rep's leads.
        const mktList = await call("GET", "/api/leads", { token: MH });
        assert.ok(mktList.body.leads.some((l) => String(l.owner._id) === String(rep._id)),
            "the marketing head sees the dual-member's leads, including CRM ones");

        // Leads go to Leads people: CRM grants Leads, so a Marketing head may hand
        // rival a lead; `walled` grants nothing, so its member is out of reach.
        const toLead = (owner) => call("POST", "/api/leads", {
            token: MH, body: { company: "Out Of Reach", product: "Internet", source: "Website", owner },
        });
        assert.strictEqual((await toLead(rival._id)).status, 201, "a head assigns to anyone in a Leads department");
        assert.strictEqual((await toLead(walledOff._id)).status, 403, "but not to someone whose department has no Leads");

        // Headship is not implied by the role, and not granted by joining.
        assert.strictEqual(
            (await call("POST", "/api/departments/" + walled._id + "/members", { token: A, body: { userId: rep._id, head: true } })).status,
            400, "a member cannot be made head of a department");
        assert.strictEqual(
            (await call("POST", "/api/departments/" + mkt._id + "/members", { token: A, body: { userId: rep._id } })).status,
            409, "joining the same department twice is refused");

        // One head per department still holds...
        const spare = (await signUp({ name: "Sam Spare", email: "spare@example.test", password: "pw123456", role: "head" }));
        assert.strictEqual(
            (await call("POST", "/api/departments/" + mkt._id + "/members", { token: A, body: { userId: spare._id, head: true } })).status,
            409, "a department still cannot have two heads");

        // ...but one person heading two departments is now allowed.
        assert.strictEqual(
            (await call("POST", "/api/departments/" + walled._id + "/members", { token: A, body: { userId: mktHead._id, head: true } })).status,
            200, "a head may lead a second department");

        // A head merely a member elsewhere gains no rights there: mktHead heads
        // Marketing and Walled, but is not in CRM, so CRM-only leads owned by
        // rival stay invisible.
        const mktLeads = (await call("GET", "/api/leads", { token: MH })).body.leads;
        assert.ok(!mktLeads.some((l) => String(l.owner._id) === String(rival._id)),
            "a head sees nothing from a department they do not lead or belong to");

        // The profile carries the computed modules, so the client never re-derives them.
        const mktProfile = await call("GET", "/api/auth/profile", { token: MH });
        assert.deepStrictEqual(mktProfile.body.modules, ["leads", "projects", "createTask"], "profile reports the granted modules, plus screens nobody hid");
        const adminProfile = await call("GET", "/api/auth/profile", { token: A });
        assert.deepStrictEqual(adminProfile.body.modules.slice().sort(), ["createTask", "leads", "projects", "sales"], "an admin gets everything");

        // Hiding: Walled hides Projects and Create Task. Owen is only in Walled, so both go;
        // Maya is also in Marketing, which hides nothing, so she keeps them.
        await call("PUT", "/api/departments/" + walled._id, { token: A, body: { hidden: ["projects", "createTask", "bogus"] } });
        assert.deepStrictEqual((await call("GET", "/api/auth/profile", { token: OU })).body.modules, [], "a department can hide Projects and Create Task");
        assert.deepStrictEqual((await call("GET", "/api/auth/profile", { token: MH })).body.modules, ["leads", "projects", "createTask"], "a screen stays while any of your departments shows it");

        pass("Module Access", "sales/leads gated per department, dual membership, explicit headship");

        // ---------- PRODUCT TREE ----------
        const catalogue = (await call("GET", "/api/products", { token: R })).body;
        const firewall = catalogue.products.find((p) => p.name === "Firewall" && !p.parent);
        assert.ok(firewall && catalogue.maxDepth === 5, "the starting catalogue is seeded, five levels allowed");
        assert.strictEqual(created.body.lead.productIds[0], firewall._id, "a lead saved by product name is linked to the catalogue");
        assert.strictEqual((await call("POST", "/api/products", { token: R, body: { name: "Nope" } })).status, 403, "only admins add products");
        let parent = firewall;
        for (const name of ["Hardware", "Appliance", "Rack", "1U"]) {
            const made = await call("POST", "/api/products", { token: A, body: { name, parent: parent._id } });
            assert.strictEqual(made.status, 201, `adds level ${made.body.product?.depth}`);
            parent = made.body.product;
        }
        assert.strictEqual((await call("POST", "/api/products", { token: A, body: { name: "Too deep", parent: parent._id } })).status, 400, "a sixth level is refused");
        assert.strictEqual((await call("POST", "/api/products", { token: A, body: { name: "hardware", parent: firewall._id } })).status, 400, "sibling names are unique, any case");
        const deep = await mkLead(R, { company: "Deep Co", product: undefined, productId: parent._id, value: 50000 });
        assert.strictEqual(deep.body.lead.product, "Firewall › Hardware › Appliance › Rack › 1U", "the lead stores the full path label");
        const underFirewall = (await call("GET", `/api/leads?productId=${firewall._id}`, { token: A })).body.leads;
        assert.ok(underFirewall.some((l) => l.company === "Deep Co") && underFirewall.every((l) => l.productIds.includes(firewall._id)),
            "filtering by a product includes every sub-product");
        assert.strictEqual((await call("DELETE", `/api/products/${parent._id}`, { token: A })).status, 400, "a product in use cannot be deleted");
        await call("PUT", `/api/leads/${deep.body.lead._id}/stage`, { token: R, body: { stage: "Won" } });
        const salesByProduct = await call("GET", `/api/reports/sales?productId=${parent._id}`, { token: A });
        assert.strictEqual(salesByProduct.status, 200);
        assert.deepStrictEqual([salesByProduct.body.totals.won, salesByProduct.body.totals.wonValue], [1, 50000], "the sales report narrows to a sub-product");
        // "Done this week": a follow-up finished while its lead is still open does not count until the lead closes.
        const doneNow = async () => (await call("GET", "/api/tasks/my-dashboard", { token: R })).body.completedThisWeek;
        const openDeal = (await mkLead(R, { company: "Still Talking" })).body;
        const before = await doneNow();
        await call("POST", `/api/leads/${openDeal.lead._id}/outcome`, { token: R, body: { taskId: openDeal.task._id, outcome: "Interested" } });
        assert.strictEqual(await doneNow(), before, "a completed follow-up on an open lead is not counted as done");
        await call("PUT", `/api/leads/${openDeal.lead._id}/stage`, { token: R, body: { stage: "Lost" } });
        assert.ok(await doneNow() > before, "...and counts once the lead is won or lost");
        pass("Product Tree", "seeded catalogue, 5 levels, unique siblings, path labels, sub-product filters, sales report");

        // ---------- TEAM PERFORMANCE + SECURITY LOG ----------
        const perf = await call("GET", "/api/reports/performance", { token: A });
        assert.strictEqual(perf.status, 200);
        assert.ok(perf.body.employees.every((e) => e.role !== "admin"), "admins are not part of the team table");
        const repPerf = perf.body.employees.find((e) => String(e._id) === String(rep._id));
        assert.ok(repPerf && repPerf.leadsNew >= 1 && repPerf.won >= 1, "per-person lead numbers are filled in");
        assert.ok(perf.body.feed.length > 0 && Array.isArray(perf.body.trend), "the feed and per-day trend come back");
        assert.ok(perf.body.daily.every((d) => d.user && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.completed > 0), "completed tasks come back per person per day");
        assert.strictEqual((await call("GET", "/api/reports/performance", { token: MH })).status, 403, "team performance is admin only");

        await sleep(200); // log lines are written after each response finishes
        const log = await call("GET", "/api/audit", { token: A });
        assert.strictEqual(log.status, 200);
        assert.ok(log.body.entries.length <= 100, "the log serves at most 100 lines a page");
        assert.ok(log.body.entries.some((e) => e.action === "created a lead" && e.targetTitle === null && e.name === "Ravi Rep"), "a rep's change is logged under their name");
        assert.ok(log.body.entries.some((e) => e.action === "moved a lead's stage" && e.targetTitle === "Deep Co"), "the record acted on is named");
        assert.ok(log.body.entries.every((e) => e.role !== "admin"), "admin activity is never logged");
        const repOnly = await call("GET", `/api/audit?user=${rep._id}`, { token: A });
        assert.ok(repOnly.body.entries.length && repOnly.body.entries.every((e) => String(e.user) === String(rep._id)), "the log filters by person");
        assert.strictEqual((await call("GET", "/api/audit", { token: R })).status, 403, "only admins read the security log");
        pass("Team Performance + Security Log", `${log.body.entries.length} log lines, no admin activity, per-person filter`);

        // Location, industry and notes round-trip; a head reassigns and the
        // open follow-up moves with the lead.
        const resortLead = await mkLead(CH, {
            company: "Lakeview Resort", owner: rep._id, state: "Uttarakhand", city: "Nainital",
            industry: "Hospitality / Hotels", notes: "Wants 50 rooms covered",
        });
        assert.strictEqual(resortLead.status, 201, `lead create failed: ${resortLead.text}`);
        assert.deepStrictEqual(
            ["state", "city", "industry", "notes"].map((k) => resortLead.body.lead[k]),
            ["Uttarakhand", "Nainital", "Hospitality / Hotels", "Wants 50 rooms covered"],
        );
        const handedOver = await call("PUT", `/api/leads/${resortLead.body.lead._id}`, { token: CH, body: { owner: crmHead._id } });
        assert.strictEqual(handedOver.status, 200, `reassign failed: ${handedOver.text}`);
        const afterHandover = await call("GET", `/api/leads/${resortLead.body.lead._id}`, { token: CH });
        assert.strictEqual(String(afterHandover.body.lead.owner._id), String(crmHead._id));
        assert.ok(afterHandover.body.tasks.filter((t) => t.status !== "Completed")
            .every((t) => t.assignedTo.map((u) => String(u._id)).join() === String(crmHead._id)),
            "open follow-ups move to the new owner");

        pass("Sales Pipeline", `${headPipe.body.totals.leads} leads: scope isolation, follow-up invariant, stage history, outcomes, funnel`);

        // ---------- lead admin actions: edit, reassign, delete ----------
        const la = (await mkLead(R, { company: "Harbor Foods", value: 50000 })).body;
        const laEdit = await call("PUT", `/api/leads/${la.lead._id}`, { token: A, body: { company: "Harbor Foods Pvt Ltd", value: 75000, notes: "Met at expo" } });
        assert.strictEqual(laEdit.status, 200, `admin edit failed: ${laEdit.text}`);
        const laRead = (await call("GET", `/api/leads/${la.lead._id}`, { token: A })).body.lead;
        assert.deepStrictEqual([laRead.company, laRead.value, laRead.notes], ["Harbor Foods Pvt Ltd", 75000, "Met at expo"], "an admin edits a lead they do not own");
        assert.strictEqual(laRead.history.at(-1).text, "Edited by Ada Admin", "the edit is recorded in history");
        assert.strictEqual((await call("PUT", `/api/leads/${la.lead._id}`, { token: A, body: { company: "   " } })).status, 400, "blank company refused");
        assert.strictEqual((await call("PUT", `/api/leads/${la.lead._id}`, { token: A, body: { source: "Carrier pigeon" } })).status, 400, "unknown source refused");
        assert.strictEqual((await call("PUT", `/api/leads/${la.lead._id}`, { token: A, body: { product: "Toaster" } })).status, 400, "unknown product refused");
        assert.strictEqual((await call("GET", `/api/leads/${la.lead._id}`, { token: A })).body.lead.company, "Harbor Foods Pvt Ltd", "a refused edit changes nothing");

        assert.strictEqual((await call("PUT", `/api/leads/${la.lead._id}`, { token: A, body: { owner: rival._id } })).status, 200, "an admin reassigns");
        const laMoved = (await call("GET", `/api/leads/${la.lead._id}`, { token: A })).body;
        assert.strictEqual(String(laMoved.lead.owner._id), String(rival._id));
        assert.ok(laMoved.tasks.filter((t) => t.status !== "Completed").every((t) => t.assignedTo.map((u) => String(u._id)).join() === String(rival._id)), "open follow-ups move with it");
        assert.ok((await call("GET", "/api/notifications", { token: RV })).body.notifications.some((n) => n.title === "Lead assigned: Harbor Foods Pvt Ltd"), "the new owner is told");

        const laGone = (await call("POST", "/api/users", { token: A, body: { name: "Gina Gone", email: "gina@example.test", password: "pw123456", role: "member" } })).body.user;
        await call("PUT", `/api/users/${laGone._id}/active`, { token: A, body: { active: false } });
        assert.strictEqual((await call("PUT", `/api/leads/${la.lead._id}`, { token: A, body: { owner: laGone._id } })).status, 400, "cannot hand a lead to a deactivated person");
        assert.strictEqual(String((await call("GET", `/api/leads/${la.lead._id}`, { token: A })).body.lead.owner._id), String(rival._id), "owner unchanged");

        const laTaskIds = laMoved.tasks.map((t) => t._id);
        assert.ok(laTaskIds.length > 0);
        assert.strictEqual((await call("DELETE", `/api/leads/${la.lead._id}`, { token: A })).status, 200, "an admin deletes a lead");
        assert.strictEqual((await call("GET", `/api/leads/${la.lead._id}`, { token: A })).status, 404, "the lead is gone");
        for (const id of laTaskIds) assert.strictEqual((await call("GET", `/api/tasks/${id}`, { token: A })).status, 404, "its follow-ups go with it");
        assert.strictEqual((await call("DELETE", "/api/leads/not-an-id", { token: A })).status, 404, "a malformed id is a 404, not a 500");
        pass("Lead admin actions", "admin edits (history, 400 on bad fields), reassigns (tasks move, owner told, never to a deactivated person), deletes with follow-ups");

        // ---------- ACKNOWLEDGED MESSAGES on tasks and leads ----------
        {
            const am_inbox = async (token) => (await call("GET", "/api/notifications?limit=100", { token })).body.notifications;
            const am_poll = async (probe, ms = 15000) => {
                for (let waited = 0; waited < ms; waited += 250) {
                    const hit = await probe();
                    if (hit) return hit;
                    await sleep(250);
                }
                return null;
            };
            // A task the head gives the rep: rep, the head and admins can open it; the rival (same dept, plain member) cannot.
            const amTask = (await call("POST", "/api/tasks", { token: CH, body: { title: "Router install", assignedTo: [rep._id], dueDate: day(3) } })).body.task;

            const amPeople = await call("GET", `/api/messages/recipients?task=${amTask._id}`, { token: CH });
            assert.strictEqual(amPeople.status, 200, amPeople.text);
            const amIds = amPeople.body.people.map((p) => String(p._id));
            assert.ok(amIds.includes(String(rep._id)) && amIds.includes(String(admin._id)), "assignee and admins can be messaged");
            const amRival = amPeople.body.people.find((p) => String(p._id) === String(rival._id));
            assert.ok(amRival && amRival.canOpen === false, "everyone active is offered, flagged when they cannot open the task");
            assert.strictEqual(amPeople.body.people.find((p) => String(p._id) === String(rep._id)).canOpen, true);
            assert.ok(!amIds.includes(String(crmHead._id)), "the sender is not offered to themself");

            const send = (token, body) => call("POST", "/api/messages", { token, body });
            // Someone outside the task can be messaged: they get the message, never the task.
            const outsideMsg = await send(CH, { task: amTask._id, to: rival._id, text: "Can you cover the site visit?" });
            assert.strictEqual(outsideMsg.status, 201, outsideMsg.text);
            const rivalPending = (await call("GET", "/api/messages/pending", { token: RV })).body.messages;
            assert.strictEqual(rivalPending.length, 1);
            assert.strictEqual(rivalPending[0].canOpen, false, "flagged so the client shows no link");
            assert.strictEqual(rivalPending[0].task.title, "Router install", "they still see which task it is about");
            const rivalNote = (await am_inbox(RV)).find((n) => n.type === "message");
            assert.ok(rivalNote && !rivalNote.task && !rivalNote.lead, "their alert carries no link they could not open");
            assert.strictEqual((await call("GET", `/api/messages?task=${amTask._id}`, { token: RV })).status, 403, "messaging them did not open the task");
            assert.strictEqual((await call("GET", `/api/tasks/${amTask._id}`, { token: RV })).status, 403, "nor the task itself");
            assert.strictEqual((await call("POST", `/api/messages/${outsideMsg.body.message._id}/ack`, { token: RV, body: { note: "Yes" } })).status, 200, "they can acknowledge it");
            assert.ok((await call("GET", "/api/messages/mine", { token: RV })).body.messages.some((m) => m._id === outsideMsg.body.message._id), "and find it again later");
            assert.strictEqual((await send(CH, { task: amTask._id, to: "64b000000000000000000000", text: "hi" })).status, 400, "unknown person");
            assert.strictEqual((await send(RV, { task: amTask._id, to: rep._id, text: "hi" })).status, 403, "cannot message on a task you cannot open");
            assert.strictEqual((await send(CH, { task: amTask._id, to: rep._id, text: "   " })).status, 400, "text required");
            assert.strictEqual((await send(CH, { to: rep._id, text: "hi" })).status, 400, "a task or a lead is required");
            assert.strictEqual((await send(CH, { task: amTask._id, lead: amTask._id, to: rep._id, text: "hi" })).status, 400, "not both");
            assert.strictEqual((await send(CH, { task: amTask._id, to: crmHead._id, text: "hi" })).status, 400, "not to yourself");

            const sent = await send(CH, { task: amTask._id, to: rep._id, text: "Please carry the spare SFP module" });
            assert.strictEqual(sent.status, 201, sent.text);
            assert.strictEqual(sent.body.message.requireAck, true, "acknowledgement is on by default");
            const fyi = await send(CH, { task: amTask._id, to: rep._id, text: "FYI customer opens at 10", requireAck: false });
            assert.strictEqual(fyi.status, 201);

            const pending = (await call("GET", "/api/messages/pending", { token: R })).body.messages;
            assert.deepStrictEqual(pending.map((m) => m._id), [sent.body.message._id], "only the message that needs an ack is pending");
            assert.strictEqual(pending[0].task.title, "Router install", "pending items name their task");
            assert.deepStrictEqual((await call("GET", "/api/messages/counts", { token: R })).body.pending, 1);
            assert.strictEqual((await call("GET", "/api/messages/waiting", { token: CH })).body.messages.length, 1, "the sender sees it waiting");
            assert.ok((await am_inbox(R)).some((n) => n.type === "message" && String(n.task?._id || n.task) === String(amTask._id)), "recipient notified");

            // The thread is on the task for anyone who can open it, and nobody else.
            const thread = await call("GET", `/api/messages?task=${amTask._id}`, { token: A });
            assert.strictEqual(thread.status, 200);
            assert.deepStrictEqual(thread.body.messages.map((m) => m.text), ["Can you cover the site visit?", "Please carry the spare SFP module", "FYI customer opens at 10"], "oldest first");
            assert.strictEqual(thread.body.messages[1].from.name, "Hera Head");
            assert.strictEqual((await call("GET", `/api/messages?task=${amTask._id}`, { token: RV })).status, 403, "outsiders cannot read it");

            // Only the recipient acknowledges, once.
            const msgId = sent.body.message._id;
            assert.strictEqual((await call("POST", `/api/messages/${msgId}/ack`, { token: A, body: {} })).status, 403, "an admin cannot ack for someone");
            assert.strictEqual((await call("POST", `/api/messages/${fyi.body.message._id}/ack`, { token: R, body: {} })).status, 400, "an FYI needs no ack");
            const acked = await call("POST", `/api/messages/${msgId}/ack`, { token: R, body: { note: "Packed it" } });
            assert.strictEqual(acked.status, 200, acked.text);
            assert.ok(acked.body.message.ackAt, "ack time recorded");
            assert.strictEqual(acked.body.message.ackNote, "Packed it");
            assert.strictEqual((await call("POST", `/api/messages/${msgId}/ack`, { token: R, body: {} })).status, 409, "no second ack");
            assert.strictEqual((await call("GET", "/api/messages/pending", { token: R })).body.messages.length, 0, "pending clears");
            assert.strictEqual((await call("GET", "/api/messages/waiting", { token: CH })).body.messages.length, 0, "waiting clears");
            const ackNotes = (await am_inbox(CH)).filter((n) => n.type === "acknowledged" && n.title.includes("Ravi Rep"));
            assert.strictEqual(ackNotes.length, 1, "sender told exactly once");
            assert.ok(ackNotes[0].title.includes("Ravi Rep"), ackNotes[0].title);
            const after = (await call("GET", `/api/messages?task=${amTask._id}`, { token: CH })).body.messages.find((m) => m._id === msgId);
            assert.ok(after.ackAt && after.ackNote === "Packed it", "the history shows the acknowledgement");

            // Leads: rep messages their head about their own lead; the notification deep-links to the lead.
            const amLead = (await mkLead(R, { company: "Msg Corp" })).body.lead;
            const leadPeople = (await call("GET", `/api/messages/recipients?lead=${amLead._id}`, { token: R })).body.people.map((p) => String(p._id));
            const leadList = (await call("GET", `/api/messages/recipients?lead=${amLead._id}`, { token: R })).body.people;
            assert.ok(leadPeople.includes(String(crmHead._id)) && leadList.find((p) => String(p._id) === String(rival._id)).canOpen === false, "lead recipients: everyone, flagged by lead scope");
            const lm = await send(R, { lead: amLead._id, to: crmHead._id, text: "Need approval for 10% discount" });
            assert.strictEqual(lm.status, 201, lm.text);
            assert.strictEqual((await call("GET", `/api/messages?lead=${amLead._id}`, { token: RV })).status, 404, "rival cannot read another rep's lead thread (404, like the lead itself)");
            const leadNote = (await am_inbox(CH)).find((n) => n.type === "message" && n.lead);
            assert.ok(leadNote && String(leadNote.lead._id || leadNote.lead) === String(amLead._id), "lead notifications carry the lead");
            const headPending = (await call("GET", "/api/messages/pending", { token: CH })).body.messages;
            assert.strictEqual(headPending[0].lead.company, "Msg Corp", "pending items name their lead");

            // Unacknowledged for longer than ACK_REMIND_HOURS (~7s here): one reminder, never two.
            const reminded = await am_poll(async () => (await am_inbox(CH)).filter((n) => n.type === "ack_reminder").length >= 1);
            assert.ok(reminded, "the recipient is reminded");
            await sleep(4000);
            assert.strictEqual((await am_inbox(CH)).filter((n) => n.type === "ack_reminder").length, 1, "reminded only once");
            assert.strictEqual((await am_inbox(R)).filter((n) => n.type === "ack_reminder").length, 0, "acked and FYI messages are never reminded");

            // Deleting the lead takes its messages with it.
            assert.strictEqual((await call("DELETE", `/api/leads/${amLead._id}`, { token: A })).status, 200);
            assert.strictEqual((await call("GET", "/api/messages/pending", { token: CH })).body.messages.length, 0, "no dangling pending items");
            pass("Acknowledged messages", "anyone messageable (record link only with access), ack once by recipient only, sender told, pending/waiting, reminder once, history");
        }

        // ---------- RESOURCE BOOKING: rooms, equipment, cars ----------
        {
            const rb_inbox = async (token, type) => (await call("GET", "/api/notifications?limit=100", { token })).body.notifications.filter((n) => n.type === type);
            const rb_poll = async (probe, ms = 25000) => {
                for (let waited = 0; waited < ms; waited += 250) {
                    const hit = await probe();
                    if (hit) return hit;
                    await sleep(250);
                }
                return null;
            };
            const book = (token, resource, from, to, purpose = "Team sync") => call("POST", "/api/bookings", { token, body: { resource, start: hours(from), end: hours(to), purpose } });
            const mineList = async (token) => (await call("GET", "/api/bookings?view=mine", { token })).body.bookings;

            // The default room is there for everyone.
            const rbList = await call("GET", "/api/resources", { token: R });
            assert.strictEqual(rbList.status, 200, rbList.text);
            const room = rbList.body.resources.find((r) => r.name === "Meeting Room");
            assert.ok(room && room.active && !room.requiresApproval, "Meeting Room is created by default, no approval");

            // Admin adds resources; approval needs an approver; names are unique; members can't manage.
            const addRes = (token, body) => call("POST", "/api/resources", { token, body });
            assert.strictEqual((await addRes(R, { name: "Projector" })).status, 403, "only admins add resources");
            assert.strictEqual((await addRes(A, { name: "Projector", type: "Equipment", requiresApproval: true })).status, 400, "approval needs an approver");
            assert.strictEqual((await addRes(A, { name: "meeting room" })).status, 409, "names are unique, any case");
            assert.strictEqual((await addRes(A, { name: "Drone", type: "Spaceship" })).status, 400, "type must be known");
            const projector = (await addRes(A, { name: "Projector", type: "Equipment", location: "IT store", requiresApproval: true, approver: crmHead._id })).body.resource;
            assert.strictEqual(projector.approver.name, "Hera Head", "approver comes back with a name");
            assert.strictEqual(String(projector.approver._id), String(crmHead._id));
            const car = (await addRes(A, { name: "Company Car", type: "Vehicle", capacity: 5, requiresApproval: true, approver: crmHead._id })).body.resource;
            assert.ok(car && car.capacity === 5);

            // Rules on the span and purpose.
            assert.strictEqual((await book(R, room._id, -2, -1)).status, 400, "no booking in the past");
            assert.strictEqual((await book(R, room._id, 3, 2)).status, 400, "end after start");
            assert.strictEqual((await book(R, room._id, 2, 3, "  ")).status, 400, "purpose required");
            assert.strictEqual((await book(R, "nope", 2, 3)).status, 400, "resource required");

            // No approval: confirmed at once. Overlap refused with who holds it; back to back is fine.
            const rbFirst = await book(R, room._id, 2, 3);
            assert.strictEqual(rbFirst.status, 201, rbFirst.text);
            assert.strictEqual(rbFirst.body.booking.status, "approved");
            const rbClash = await book(RV, room._id, 2.5, 3.5);
            assert.strictEqual(rbClash.status, 409, "a resource can't be booked twice");
            assert.match(rbClash.body.message, /Ravi Rep/, "the clash says who has it");
            const rbNext = await book(RV, room._id, 3, 4);
            assert.strictEqual(rbNext.status, 201, "back to back is not a clash");

            // Two people clicking at the same moment: exactly one wins.
            const rbRace = await Promise.all([book(R, room._id, 5, 6, "Race A"), book(RV, room._id, 5, 6, "Race B"), book(M, room._id, 5.5, 6.5, "Race C")]);
            assert.deepStrictEqual(rbRace.map((r) => r.status).sort(), [201, 409, 409], "simultaneous requests for one slot: one wins");

            // Needs approval: pending holds the slot, the approver is told, only they (or an admin) decide, once.
            const rbReq = await book(R, projector._id, 26, 27, "Client demo");
            assert.strictEqual(rbReq.status, 201, rbReq.text);
            assert.strictEqual(rbReq.body.booking.status, "pending");
            const rbReqId = rbReq.body.booking._id;
            assert.strictEqual((await book(RV, projector._id, 26.5, 28)).status, 409, "a pending request holds its slot");
            assert.ok(await rb_poll(async () => (await rb_inbox(CH, "booking_request")).some((n) => n.booking === rbReqId)), "approver is asked");
            assert.strictEqual((await call("GET", "/api/bookings/approval-count", { token: CH })).body.count, 1);
            assert.ok((await call("GET", "/api/bookings?view=approvals", { token: CH })).body.bookings.some((b) => b._id === rbReqId && b.canDecide));
            assert.strictEqual((await call("GET", "/api/bookings?view=approvals", { token: RV })).body.bookings.length, 0, "not an approver: nothing to decide");
            assert.strictEqual((await call("POST", `/api/bookings/${rbReqId}/approve`, { token: RV, body: {} })).status, 403, "others can't approve");
            assert.strictEqual((await call("POST", `/api/bookings/${rbReqId}/approve`, { token: R, body: {} })).status, 403, "the booker can't approve their own");
            const rbOk = await call("POST", `/api/bookings/${rbReqId}/approve`, { token: CH, body: { note: "Take the HDMI cable" } });
            assert.strictEqual(rbOk.status, 200, rbOk.text);
            assert.strictEqual(rbOk.body.booking.status, "approved");
            assert.strictEqual((await call("POST", `/api/bookings/${rbReqId}/reject`, { token: A, body: {} })).status, 409, "decided only once");
            assert.ok(await rb_poll(async () => (await rb_inbox(R, "booking_approved")).some((n) => n.booking === rbReqId && /HDMI/.test(n.message))), "booker told, with the note");

            // Rejected frees the slot.
            const rbCar = (await book(R, car._id, 30, 32, "Site visit")).body.booking;
            assert.strictEqual((await call("POST", `/api/bookings/${rbCar._id}/reject`, { token: CH, body: { note: "Car is in service" } })).status, 200);
            assert.ok(await rb_poll(async () => (await rb_inbox(R, "booking_rejected")).some((n) => n.booking === rbCar._id)), "booker told of a rejection");
            const rbLapse = await book(RV, car._id, 30, 32, "Bank visit");
            assert.strictEqual(rbLapse.status, 201, "a rejected request frees its slot");

            // An admin (or the approver) booking it themselves needs nobody's OK.
            const rbAdmin = await book(A, projector._id, 40, 41, "Board meeting");
            assert.strictEqual(rbAdmin.body.booking.status, "approved", "admin bookings are confirmed at once");

            // Not decided within BOOKING_APPROVAL_HOURS (~14s here): rejected automatically, booker told, slot free.
            const lapsed = await rb_poll(async () => (await mineList(RV)).find((b) => b._id === rbLapse.body.booking._id && b.status === "rejected"));
            assert.ok(lapsed && lapsed.autoRejected, "an undecided request is rejected automatically");
            assert.ok(await rb_poll(async () => (await rb_inbox(RV, "booking_rejected")).some((n) => n.booking === lapsed._id && /not approved/i.test(n.title))), "and the booker is told");
            assert.strictEqual((await call("POST", `/api/bookings/${lapsed._id}/approve`, { token: CH, body: {} })).status, 409, "too late to approve");

            // Reminder before the start (default 30 min): once.
            const rbSoon = (await book(R, room._id, 0.25, 0.75, "Stand-up")).body.booking;
            assert.ok(await rb_poll(async () => (await rb_inbox(R, "booking_reminder")).some((n) => n.booking === rbSoon._id)), "reminded before it starts");
            await sleep(4000);
            assert.strictEqual((await rb_inbox(R, "booking_reminder")).filter((n) => n.booking === rbSoon._id).length, 1, "reminded once");

            // Calendar shows pending + approved bookings to everyone, not cancelled ones.
            const rbCal = async (token) => (await call("GET", `/api/calendar?start=${encodeURIComponent(hours(-1))}&end=${encodeURIComponent(hours(48))}`, { token })).body.bookings;
            const calBefore = await rbCal(O);
            assert.ok(calBefore.some((b) => b._id === rbFirst.body.booking._id && b.resource.name === "Meeting Room" && b.bookedBy.name === "Ravi Rep"), "everyone sees who booked what");
            assert.ok(!calBefore.some((b) => b._id === rbCar._id), "rejected bookings are not on the calendar");

            // Cancel: the booker or an admin; others can't. An admin cancelling someone's booking tells them.
            assert.strictEqual((await call("POST", `/api/bookings/${rbFirst.body.booking._id}/cancel`, { token: RV, body: {} })).status, 403, "only the booker or an admin cancels");
            assert.strictEqual((await call("POST", `/api/bookings/${rbFirst.body.booking._id}/cancel`, { token: R, body: {} })).status, 200);
            assert.ok(!(await rbCal(O)).some((b) => b._id === rbFirst.body.booking._id), "cancelled leaves the calendar");
            const rbFreed = await call("POST", "/api/bookings", { token: M, body: { resource: room._id, start: rbFirst.body.booking.start, end: rbFirst.body.booking.end, purpose: "Freed slot" } });
            assert.strictEqual(rbFreed.status, 201, `a cancelled slot is free again: ${rbFreed.text}`);
            assert.strictEqual((await call("POST", `/api/bookings/${rbNext.body.booking._id}/cancel`, { token: A, body: { note: "CEO visit" } })).status, 200);
            assert.ok(await rb_poll(async () => (await rb_inbox(RV, "booking_cancelled")).some((n) => n.booking === rbNext.body.booking._id)), "the booker hears an admin cancelled it");

            // Switching approval off confirms what was waiting.
            const rbWait = (await book(R, car._id, 50, 52, "Airport run")).body.booking;
            assert.strictEqual(rbWait.status, "pending");
            assert.strictEqual((await call("PUT", `/api/resources/${car._id}`, { token: A, body: { requiresApproval: false } })).status, 200);
            assert.strictEqual((await mineList(R)).find((b) => b._id === rbWait._id).status, "approved", "pending requests are confirmed when approval is switched off");
            assert.strictEqual((await call("PUT", `/api/resources/${car._id}`, { token: A, body: { requiresApproval: true } })).status, 400, "switching it back on needs an approver");

            // Utilisation report (admin / head), CSV too.
            const istDay = (offsetDays) => new Date(Date.now() + 330 * 60000 + offsetDays * 864e5).toISOString().slice(0, 10);
            const rbRep = await call("GET", `/api/reports/resources?from=${istDay(0)}&to=${istDay(3)}`, { token: A });
            assert.strictEqual(rbRep.status, 200, rbRep.text);
            const repRow = (name) => rbRep.body.rows.find((r) => r.name === name);
            assert.ok(repRow("Projector").bookings >= 1 && repRow("Projector").hours >= 1, "confirmed hours counted");
            assert.ok(repRow("Projector").utilisation >= 0);
            assert.strictEqual(repRow("Company Car").autoRejected, 1, "requests not approved in time are counted");
            assert.strictEqual(repRow("Company Car").rejected, 2);
            assert.ok(repRow("Meeting Room").cancelled >= 2);
            assert.strictEqual((await call("GET", `/api/reports/resources?format=csv&from=${istDay(0)}&to=${istDay(3)}`, { token: CH })).status, 200, "heads get it too, as CSV");
            assert.strictEqual((await call("GET", "/api/reports/resources", { token: R })).status, 403, "members don't");

            // Delete only what was never booked; deactivate the rest. A switched-off resource can't be booked.
            assert.strictEqual((await call("DELETE", `/api/resources/${room._id}`, { token: A })).status, 409, "a resource with history can't be deleted");
            const spare = (await addRes(A, { name: "Spare Laptop", type: "Equipment" })).body.resource;
            assert.strictEqual((await call("DELETE", `/api/resources/${spare._id}`, { token: A })).status, 200);
            assert.strictEqual((await call("PUT", `/api/resources/${projector._id}`, { token: A, body: { active: false } })).status, 200);
            assert.ok(!(await call("GET", "/api/resources", { token: R })).body.resources.some((r) => r._id === projector._id), "switched off: hidden from bookers");
            assert.ok((await call("GET", "/api/resources?all=1", { token: A })).body.resources.some((r) => r._id === projector._id), "still listed for the admin");
            assert.strictEqual((await book(R, projector._id, 60, 61)).status, 400, "a switched-off resource can't be booked");
            pass("Resource booking", "default room, admin resources + approver, no double booking (incl. race), approve/reject once, 24h auto-reject, reminder, cancel, calendar, utilisation report");
        }

        // ---------- EXPENSE CLAIMS: head approves, admin pays ----------
        {
            const ex_inbox = async (token, type) => (await call("GET", "/api/notifications?limit=100", { token })).body.notifications.filter((n) => n.type === type);
            const ex_poll = async (probe, ms = 25000) => {
                for (let waited = 0; waited < ms; waited += 250) {
                    const hit = await probe();
                    if (hit) return hit;
                    await sleep(250);
                }
                return null;
            };
            const istToday = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
            const claim = (token, over = {}) => call("POST", "/api/expenses", { token, body: { spentOn: istToday, amount: 250, category: "Fuel", description: "Petrol for client visit", ...over } });
            const list = async (token, query) => (await call("GET", `/api/expenses?${query}`, { token })).body.expenses;
            const act = (token, id, verb, body = {}) => call("POST", `/api/expenses/${id}/${verb}`, { token, body });

            // Receipts: images / PDF uploaded by the claimant; above Rs 500 one is required.
            assert.strictEqual((await claim(R, { amount: 1200 })).status, 400, "a receipt is needed above Rs 500");
            const up = await call("POST", "/api/expenses/upload", { token: R, raw: multipart("files", [{ name: "bill.png", type: "image/png", content: "PNGDATA" }]) });
            assert.strictEqual(up.status, 200, up.text);
            const receipt = up.body.files[0].url;
            assert.strictEqual((await call("POST", "/api/expenses/upload", { token: R, raw: multipart("files", [{ name: "x.zip", type: "application/zip", content: "PK" }]) })).status, 400, "receipts are images or PDFs");
            const rivalUp = (await call("POST", "/api/expenses/upload", { token: RV, raw: multipart("files", [{ name: "theirs.png", type: "image/png", content: "PNG2" }]) })).body.files[0].url;
            assert.strictEqual((await claim(R, { amount: 1200, receipts: [rivalUp] })).status, 400, "only your own uploads");
            assert.strictEqual((await claim(R, { amount: -5 })).status, 400);
            assert.strictEqual((await claim(R, { category: "Holiday" })).status, 400);

            const exOpts = (await call("GET", "/api/expenses/options", { token: R })).body;
            assert.deepStrictEqual(exOpts.departments.find((d) => d.name === "CRM")?.approvedBy, "head", "the form says who will decide");
            assert.strictEqual(exOpts.receiptAbove, 500);
            assert.strictEqual((await call("GET", "/api/expenses/options", { token: CH })).body.departments[0].approvedBy, "admin", "a head's claims go to admins");

            // A member's claim goes to their department head.
            const exBig = await claim(R, { amount: 1200, category: "Travel", description: "Train to Pune", receipts: [receipt] });
            assert.strictEqual(exBig.status, 201, exBig.text);
            assert.strictEqual(exBig.body.expense.status, "pending");
            assert.strictEqual(exBig.body.expense.route, "head");
            assert.strictEqual(exBig.body.expense.department.name, "CRM", "defaults to the claimant's department");
            const bigId = exBig.body.expense._id;
            assert.ok(await ex_poll(async () => (await ex_inbox(CH, "expense_submitted")).some((n) => n.expense === bigId)), "the head is asked");
            assert.strictEqual((await call("GET", "/api/expenses/approval-count", { token: CH })).body.count, 1);
            assert.ok((await list(CH, "view=approvals")).some((e) => e._id === bigId && e.canDecide));
            assert.strictEqual((await list(RV, "view=approvals")).length, 0, "a member decides nothing");

            // Receipts are visible to whoever can see the claim, nobody else.
            const fileGet = async (token) => (await call("GET", receipt, { token })).status;
            assert.strictEqual(await fileGet(CH), 200, "the head can open the receipt");
            assert.strictEqual(await fileGet(RV), 404, "a colleague can't");

            assert.strictEqual((await act(RV, bigId, "approve")).status, 404, "colleagues can't even see it");
            assert.strictEqual((await act(R, bigId, "approve")).status, 403, "nor the claimant");
            assert.strictEqual((await act(CH, bigId, "reject")).status, 400, "a rejection needs a reason");
            const exOk = await act(CH, bigId, "approve", { note: "OK, attach the return ticket next time" });
            assert.strictEqual(exOk.status, 200, exOk.text);
            assert.strictEqual(exOk.body.expense.status, "approved");
            assert.strictEqual((await act(A, bigId, "reject", { note: "late" })).status, 409, "decided once");
            assert.ok(await ex_poll(async () => (await ex_inbox(R, "expense_approved")).some((n) => n.expense === bigId && /return ticket/.test(n.message))), "claimant told, with the note");

            // Only admins pay, and only approved claims.
            const small = (await claim(R, { amount: 80, category: "Food", description: "Tea for visitors" })).body.expense;
            assert.strictEqual((await act(A, small._id, "pay", { method: "Cash" })).status, 409, "a pending claim can't be paid");
            assert.strictEqual((await act(CH, bigId, "pay", { method: "UPI" })).status, 403, "heads don't pay");
            assert.strictEqual((await act(A, bigId, "pay", { method: "Cheque" })).status, 400, "known methods only");
            const paid = await act(A, bigId, "pay", { method: "UPI", reference: "UTR123456" });
            assert.strictEqual(paid.status, 200, paid.text);
            assert.strictEqual(paid.body.expense.status, "paid");
            assert.strictEqual(paid.body.expense.payment.reference, "UTR123456");
            assert.ok(await ex_poll(async () => (await ex_inbox(R, "expense_paid")).some((n) => n.expense === bigId)), "claimant told it's paid");
            assert.strictEqual((await act(A, bigId, "pay", { method: "UPI" })).status, 409, "paid once");

            // Reject with a reason; withdraw your own pending claim.
            assert.strictEqual((await act(CH, small._id, "reject", { note: "Petty cash covers tea" })).status, 200);
            assert.ok(await ex_poll(async () => (await ex_inbox(R, "expense_rejected")).some((n) => n.expense === small._id)));
            const oops = (await claim(R, { amount: 40, description: "Typo claim" })).body.expense;
            assert.strictEqual((await act(RV, oops._id, "withdraw")).status, 404, "only the claimant withdraws");
            assert.strictEqual((await act(R, oops._id, "withdraw")).status, 200);
            assert.strictEqual((await act(CH, oops._id, "approve")).status, 409, "withdrawn can't be approved");

            // A head's own claim goes to the admins.
            const headClaim = (await claim(CH, { amount: 300, category: "Client entertainment", description: "Lunch with ABC" })).body.expense;
            assert.strictEqual(headClaim.route, "admin");
            assert.strictEqual((await act(CH, headClaim._id, "approve")).status, 403, "a head can't approve their own");
            assert.ok(await ex_poll(async () => (await ex_inbox(A, "expense_submitted")).some((n) => n.expense === headClaim._id)), "admins are asked");
            assert.strictEqual((await act(A, headClaim._id, "approve")).status, 200);

            // A department with no head: straight to the admins. Heads see only their departments.
            const ops = (await call("POST", "/api/departments", { token: A, body: { name: "Ops Expenses" } })).body.department;
            const oscar = await signUp({ name: "Oscar Ops", email: "oscar@example.test", password: "pw123456" });
            await call("POST", `/api/departments/${ops._id}/members`, { token: A, body: { userId: oscar._id, head: false } });
            const opsClaim = (await claim(oscar.token, { amount: 60, description: "Courier" })).body.expense;
            assert.strictEqual(opsClaim.route, "admin", "no head -> admins");
            assert.ok(!(await list(CH, "view=all")).some((e) => e._id === opsClaim._id), "a head doesn't see other departments' claims");
            assert.ok((await list(CH, "view=all")).some((e) => e._id === bigId), "but sees their own department's");
            assert.ok((await list(A, "view=all")).some((e) => e._id === opsClaim._id), "admins see everything");
            assert.strictEqual((await call("GET", "/api/expenses?view=all", { token: RV })).status, 403, "members have no all view");
            assert.strictEqual((await call("GET", `/api/expenses?view=all&status=paid`, { token: A })).body.expenses.every((e) => e.status === "paid"), true, "status filter");

            // Left pending: one reminder to the approver (EXPENSE_REMIND_HOURS ~7s), one escalation to admins (~14s).
            const waiting = (await claim(RV, { amount: 90, description: "Parking" })).body.expense;
            assert.ok(await ex_poll(async () => (await ex_inbox(CH, "expense_reminder")).some((n) => n.expense === waiting._id)), "the approver is reminded");
            assert.ok(await ex_poll(async () => (await ex_inbox(A, "expense_escalated")).some((n) => n.expense === waiting._id)), "admins get the escalation");
            await sleep(4000);
            assert.strictEqual((await ex_inbox(CH, "expense_reminder")).filter((n) => n.expense === waiting._id).length, 1, "reminded once");
            assert.strictEqual((await ex_inbox(A, "expense_escalated")).filter((n) => n.expense === waiting._id).length, 1, "escalated once");
            assert.strictEqual((await list(RV, "view=mine")).find((e) => e._id === waiting._id).status, "pending", "never auto-rejected");

            // Report: per person, admin / head (own departments), CSV too.
            const exRep = await call("GET", `/api/reports/expenses?from=${istToday}&to=${istToday}`, { token: A });
            assert.strictEqual(exRep.status, 200, exRep.text);
            const ravi = exRep.body.rows.find((r) => r.name === "Ravi Rep");
            assert.ok(ravi, "a row per claimant");
            assert.strictEqual(ravi.claimed, 1280, "withdrawn claims don't count");
            assert.strictEqual(ravi.approved, 1200);
            assert.strictEqual(ravi.paid, 1200);
            assert.strictEqual(ravi.rejected, 80);
            assert.ok(exRep.body.rows.some((r) => r.name === "Oscar Ops"));
            const headRep = await call("GET", `/api/reports/expenses?from=${istToday}&to=${istToday}`, { token: CH });
            assert.ok(!headRep.body.rows.some((r) => r.name === "Oscar Ops"), "heads see their departments only");
            assert.strictEqual((await call("GET", `/api/reports/expenses?format=csv&from=${istToday}&to=${istToday}`, { token: CH })).status, 200);
            assert.strictEqual((await call("GET", "/api/reports/expenses", { token: R })).status, 403, "members don't");
            pass("Expense claims", "receipts over Rs 500, head approves (head's own -> admins, no head -> admins), decide once, admin pays, withdraw, receipt access, reminder + escalation once, report");
        }

        // ---------- 5c. SIMPLE TASK MODEL: tags, subtasks, blocked-by, watchers, activity ----------
        const badPriority = await call("POST", "/api/tasks", { token: A, body: { title: "x", assignedTo: [member._id], priority: "Critical" } });
        assert.strictEqual(badPriority.status, 400, "unknown priority rejected");
        assert.strictEqual((await call("POST", "/api/tasks", { token: A, body: { title: "  ", assignedTo: [member._id] } })).status, 400, "blank title rejected");

        // Due date is optional; Urgent is a priority; tags are normalised.
        const web = await mk({ title: "Test website", priority: "Urgent", dueDate: undefined, tags: ["#Website", " website ", "Billing"], startDate: day(0) });
        assert.strictEqual(web.dueDate, null, "a task may have no due date");
        assert.deepStrictEqual(web.tags, ["website", "billing"], "tags lowercased, # stripped, de-duplicated");
        assert.strictEqual(web.priority, "Urgent");
        assert.strictEqual((await call("GET", "/api/tasks?tag=%23Billing", { token: A })).body.tasks.length, 1, "filter by tag");
        assert.deepStrictEqual((await call("GET", "/api/tasks/tags", { token: A })).body.tags, ["billing", "website"]);
        assert.deepStrictEqual((await call("GET", "/api/tasks/tags", { token: O })).body.tags, [], "tag list is scoped to what the user can see");

        // Subtasks: title, assignee, status, due date - embedded, scoped to the parent's people.
        const sub1 = await call("POST", `/api/tasks/${web._id}/subtasks`, { token: M, body: { title: "Design homepage", assignee: member._id, dueDate: day(2) } });
        assert.strictEqual(sub1.status, 201);
        assert.strictEqual((await call("POST", `/api/tasks/${web._id}/subtasks`, { token: M, body: { title: "Develop homepage" } })).body.subtasks.length, 2);
        assert.strictEqual((await call("POST", `/api/tasks/${web._id}/subtasks`, { token: M, body: { title: "x", assignee: outsider._id } })).status, 400, "assignee must already be on the task");
        assert.strictEqual((await call("POST", `/api/tasks/${web._id}/subtasks`, { token: M, body: { title: " " } })).status, 400, "blank subtask title");
        assert.strictEqual((await call("POST", `/api/tasks/${web._id}/subtasks`, { token: O, body: { title: "sneaky" } })).status, 403, "outsiders cannot add subtasks");
        const subId = sub1.body.subtasks[0]._id;
        const subDone = await call("PUT", `/api/tasks/${web._id}/subtasks/${subId}`, { token: M, body: { status: "Completed" } });
        assert.strictEqual(subDone.body.subtasks[0].status, "Completed");
        assert.strictEqual((await call("PUT", `/api/tasks/${web._id}/subtasks/${subId}`, { token: M, body: { status: "Done" } })).status, 400);
        assert.strictEqual((await call("GET", "/api/tasks", { token: A })).body.tasks.every((t) => t.title !== "Design homepage"), true, "subtasks never appear as tasks in lists");
        const subGone = await call("DELETE", `/api/tasks/${web._id}/subtasks/${subDone.body.subtasks[1]._id}`, { token: M });
        assert.strictEqual(subGone.body.subtasks.length, 1);

        // Blocked by: shown as waiting, prevents starting, no loops.
        const deploy = await mk({ title: "Deploy website", dueDate: day(5) });
        const link = await call("PUT", `/api/tasks/${deploy._id}/blocked-by`, { token: A, body: { blockedBy: [web._id] } });
        assert.strictEqual(link.status, 200);
        assert.deepStrictEqual(link.body.waitingFor, ["Test website"]);
        const blockedStart = await call("PUT", `/api/tasks/${deploy._id}/status`, { token: M, body: { status: "In Progress" } });
        assert.strictEqual(blockedStart.status, 409, "cannot start a task that is waiting");
        assert.ok(/Test website/.test(blockedStart.body.message), "the message names what it waits for");
        assert.strictEqual((await call("PUT", `/api/tasks/${deploy._id}/status`, { token: M, body: { status: "Completed" } })).status, 409, "...nor complete it");
        assert.strictEqual((await call("PUT", `/api/tasks/${deploy._id}/status`, { token: M, body: { status: "Blocked" } })).status, 200, "but it can be marked Blocked by hand");
        const listed = (await call("GET", "/api/tasks", { token: A })).body.tasks.find((t) => t._id === deploy._id);
        assert.deepStrictEqual(listed.waitingFor, ["Test website"], "lists carry waitingFor without extra requests");
        assert.strictEqual((await call("PUT", `/api/tasks/${web._id}/blocked-by`, { token: A, body: { blockedBy: [deploy._id] } })).status, 400, "circular dependency refused");
        assert.strictEqual((await call("PUT", `/api/tasks/${web._id}/blocked-by`, { token: A, body: { blockedBy: [web._id] } })).status, 400, "self-dependency refused");
        assert.strictEqual((await call("PUT", `/api/tasks/${deploy._id}/blocked-by`, { token: O, body: { blockedBy: [] } })).status, 403, "outsiders cannot edit links");
        await call("PUT", `/api/tasks/${web._id}/status`, { token: M, body: { status: "Completed" } });
        assert.strictEqual((await call("PUT", `/api/tasks/${deploy._id}/status`, { token: M, body: { status: "In Progress" } })).status, 200, "unblocked once the blocker completes");
        const deployDetail = (await call("GET", `/api/tasks/${deploy._id}`, { token: A })).body;
        assert.deepStrictEqual(deployDetail.waitingFor, [], "nothing to wait for any more");

        // Cancelled work is neither open nor overdue, and does not block anyone.
        const dead = await mk({ title: "Old idea", dueDate: day(-3) });
        assert.strictEqual((await call("GET", "/api/tasks?overdue=true", { token: A })).body.tasks.some((t) => t._id === dead._id), true);
        await call("PUT", `/api/tasks/${dead._id}/status`, { token: A, body: { status: "Cancelled" } });
        assert.strictEqual((await call("GET", "/api/tasks?overdue=true", { token: A })).body.tasks.some((t) => t._id === dead._id), false, "cancelled is never overdue");

        // Watchers: opt in and out; only people who can open the task.
        assert.strictEqual((await call("PUT", `/api/tasks/${web._id}/watch`, { token: O, body: { watching: true } })).status, 403);
        const watching = await call("PUT", `/api/tasks/${web._id}/watch`, { token: A, body: { watching: true } });
        assert.strictEqual(watching.body.isWatching, true);
        assert.strictEqual((await call("GET", `/api/tasks/${web._id}`, { token: A })).body.isWatching, true);
        assert.strictEqual((await call("PUT", `/api/tasks/${web._id}/watch`, { token: A, body: { watching: false } })).body.watchers, 0);

        // Activity timeline: who did what, in order.
        await call("PUT", `/api/tasks/${deploy._id}`, { token: A, body: { priority: "Urgent", dueDate: day(8), assignedTo: [member._id, outsider._id] } });
        await call("POST", `/api/tasks/${deploy._id}/comments`, { token: A, body: { text: "ship it" } });
        await call("PUT", `/api/tasks/${deploy._id}/status`, { token: A, body: { status: "Completed" } });
        await call("PUT", `/api/tasks/${deploy._id}/status`, { token: A, body: { status: "In Progress" } });
        const timeline = (await call("GET", `/api/tasks/${deploy._id}`, { token: A })).body.activity;
        const kinds = timeline.map((e) => e.type);
        ["created", "blocked", "status", "priority", "dueDate", "reassigned", "comment", "completed", "reopened"].forEach((k) =>
            assert.ok(kinds.includes(k), `timeline records "${k}" (got ${kinds.join(",")})`));
        assert.strictEqual(timeline[0].user.name, "Ada Admin", "entries name the actor");
        assert.ok(timeline.find((e) => e.type === "reassigned").text.includes("Otto Outsider"), "assignment names the new assignee");
        assert.strictEqual((await call("GET", "/api/tasks", { token: A })).body.tasks[0].activity, undefined, "lists stay light: no timeline");
        pass("Task model v2", "tags, optional due date, Urgent, subtasks, blocked-by (+409 guard, no loops), Cancelled, watchers, activity timeline");

        // ---------- 5d. PAGINATION ----------
        const everything = await call("GET", "/api/tasks?limit=500&sortBy=priority&sortOrder=desc", { token: A });
        const totalTasks = everything.body.pagination.total;
        assert.strictEqual(everything.body.tasks.length, totalTasks, "limit=500 returns the whole set when it fits");
        assert.ok(totalTasks > 6, "enough tasks exist to page through");

        const rank = { Urgent: 4, High: 3, Medium: 2, Low: 1 };
        for (const sortBy of ["priority", "dueDate", "createdAt"]) {
            const seen = [];
            let pages = 0;
            for (let page = 1; ; page += 1) {
                const res = await call("GET", `/api/tasks?limit=4&page=${page}&sortBy=${sortBy}&sortOrder=desc`, { token: A });
                assert.strictEqual(res.status, 200);
                assert.ok(res.body.tasks.length <= 4, "a page never exceeds its limit");
                assert.strictEqual(res.body.pagination.total, totalTasks);
                seen.push(...res.body.tasks);
                pages = res.body.pagination.pages;
                if (page >= pages) break;
            }
            assert.strictEqual(pages, Math.ceil(totalTasks / 4), `${sortBy}: page count`);
            assert.strictEqual(new Set(seen.map((t) => t._id)).size, totalTasks, `${sortBy}: every task appears exactly once across pages`);
            if (sortBy === "priority") {
                const ranks = seen.map((t) => rank[t.priority]);
                assert.deepStrictEqual(ranks, [...ranks].sort((a, b) => b - a), "priority order holds across page boundaries");
            }
        }

        const beyond = await call("GET", "/api/tasks?limit=4&page=999", { token: A });
        assert.deepStrictEqual(beyond.body.tasks, [], "a page past the end is empty, not an error");
        const capped = await call("GET", "/api/tasks?limit=99999", { token: A });
        assert.strictEqual(capped.body.pagination.limit, 500, "limit is capped");
        const junk = await call("GET", "/api/tasks?page=-3&limit=abc", { token: A });
        assert.strictEqual(junk.body.pagination.page, 1);
        assert.strictEqual(junk.body.pagination.limit, 25, "bad paging params fall back to defaults");

        // a status tab pages over that tab only
        const todoPage = await call("GET", "/api/tasks?status=To%20Do&limit=2", { token: A });
        assert.strictEqual(todoPage.body.pagination.total, todoPage.body.statusSummary.pendingTasks, "tab total matches its tab count");
        // members only page through their own tasks
        const mine = await call("GET", "/api/tasks?limit=3", { token: O });
        assert.ok(mine.body.pagination.total < totalTasks, "paging respects scope");
        pass("Pagination", `${totalTasks} tasks paged stably by priority/due/created; capped, scoped, tab-aware`);

        // ---------- 5e. PROJECTS ----------
        const mkProject = (token, body) => call("POST", "/api/projects", { token, body });
        assert.strictEqual((await mkProject(A, {})).status, 400, "a project needs a name");
        assert.strictEqual((await mkProject(A, { name: "X", status: "Done" })).status, 400, "unknown status refused");
        assert.strictEqual((await mkProject(A, { name: "X", priority: "Meh" })).status, 400, "unknown priority refused");
        assert.strictEqual((await mkProject(A, { name: "X", startDate: day(5), dueDate: day(1) })).status, 400, "due before start refused");
        assert.strictEqual((await mkProject(A, { name: "X", manager: "not-an-id" })).status, 404, "unknown manager refused");
        assert.strictEqual((await mkProject(M, { name: "Sneaky" })).status, 403, "members cannot create projects");
        assert.strictEqual((await mkProject(undefined, { name: "Anon" })).status, 401);

        const pjHead = await signUp({ name: "Pia Head", email: "pia@example.test", password: "pw123456", role: "head" });
        const PH = pjHead.token;
        const pjDeptA = (await call("POST", "/api/departments", { token: A, body: { name: "Projects A" } })).body;
        const pjDeptB = (await call("POST", "/api/departments", { token: A, body: { name: "Projects B" } })).body;
        const pjDeptAId = pjDeptA._id || pjDeptA.department?._id;
        const pjDeptBId = pjDeptB._id || pjDeptB.department?._id;
        assert.ok(pjDeptAId && pjDeptBId, "departments created");
        await call("POST", `/api/departments/${pjDeptAId}/members`, { token: A, body: { userId: pjHead._id, head: true } });
        const pjMate = await signUp({ name: "Dee Mate", email: "dee@example.test", password: "pw123456" });
        await call("POST", `/api/departments/${pjDeptAId}/members`, { token: A, body: { userId: pjMate._id } });

        const site = await mkProject(A, { name: "Website Development", description: "New site", manager: member._id, members: [member._id], tags: ["#Web"], priority: "High", startDate: day(-5), dueDate: day(30) });
        assert.strictEqual(site.status, 201);
        const siteId = site.body.project._id;
        assert.strictEqual(site.body.project.status, "Planning", "projects start in Planning");
        assert.deepStrictEqual(site.body.project.tags, ["web"]);

        // visibility
        assert.strictEqual((await call("GET", `/api/projects/${siteId}`, { token: M })).status, 200, "the manager sees it");
        assert.strictEqual((await call("GET", `/api/projects/${siteId}`, { token: O })).status, 404, "a stranger gets a 404, not a 403");
        assert.ok(!(await call("GET", "/api/projects", { token: O })).body.projects.some((p) => p._id === siteId), "...and it is not in their list");

        // a head runs their own department's projects only
        const headProj = await mkProject(PH, { name: "Dept A rollout", department: pjDeptAId });
        assert.strictEqual(headProj.status, 201, `head creates in own department: ${headProj.text}`);
        assert.strictEqual((await mkProject(PH, { name: "Poach", department: pjDeptBId })).status, 403, "head cannot use another department");
        const deptProjectId = headProj.body.project._id;
        assert.strictEqual((await call("GET", `/api/projects/${deptProjectId}`, { token: pjMate.token })).status, 200, "department members see the department's projects");
        assert.strictEqual((await call("GET", `/api/projects/${deptProjectId}`, { token: M })).status, 404, "other departments do not");
        assert.strictEqual((await call("PUT", `/api/projects/${deptProjectId}`, { token: pjMate.token, body: { name: "Mine now" } })).status, 403, "viewing is not managing");
        assert.strictEqual((await call("PUT", `/api/projects/${deptProjectId}`, { token: PH, body: { status: "Active" } })).status, 200, "the department head manages it");
        assert.strictEqual((await call("PUT", `/api/projects/${deptProjectId}`, { token: PH, body: { department: pjDeptBId } })).status, 403, "head cannot hand it to a department they do not lead");
        assert.strictEqual((await call("PUT", `/api/projects/${siteId}`, { token: M, body: { status: "Active", description: "Go" } })).status, 200, "the project manager edits");
        assert.strictEqual((await call("PUT", `/api/projects/${siteId}`, { token: O, body: { name: "Hijack" } })).status, 404);

        // tasks inside a project, with the dashboard numbers
        const pjTask = (over) => mk({ project: siteId, ...over });
        const t1 = await pjTask({ title: "Design homepage", status: "In Progress", dueDate: day(-1) });
        const t2 = await pjTask({ title: "Develop homepage", status: "In Progress", dueDate: day(-3) });
        const t3 = await pjTask({ title: "Test homepage", dueDate: day(20) });
        const t4 = await pjTask({ title: "Publish homepage", dueDate: day(3) });
        const t5 = await pjTask({ title: "Scrapped idea", dueDate: day(2) });
        const t6 = await pjTask({ title: "Someday", dueDate: undefined });
        assert.strictEqual(t1.project, siteId, "task keeps its project");
        await call("PUT", `/api/tasks/${t3._id}/blocked-by`, { token: A, body: { blockedBy: [t2._id] } });
        await call("PUT", `/api/tasks/${t1._id}/status`, { token: A, body: { status: "Completed" } });
        await call("PUT", `/api/tasks/${t5._id}/status`, { token: A, body: { status: "Cancelled" } });

        const dash = (await call("GET", `/api/projects/${siteId}`, { token: M })).body;
        assert.deepStrictEqual(
            { total: dash.stats.total, completed: dash.stats.completed, inProgress: dash.stats.inProgress, overdue: dash.stats.overdue, blocked: dash.stats.blocked, dueSoon: dash.stats.dueSoon, progress: dash.stats.progress },
            { total: 5, completed: 1, inProgress: 1, overdue: 1, blocked: 1, dueSoon: 1, progress: 20 },
            "project dashboard: cancelled ignored, blocked counts tasks waiting on open work, undated tasks are never overdue");
        const projList = (await call("GET", "/api/projects", { token: A })).body;
        assert.strictEqual(projList.projects.find((p) => p._id === siteId).stats.total, 5, "the list carries the same stats");
        assert.strictEqual(projList.pagination.total, projList.projects.length);
        assert.strictEqual((await call("GET", "/api/projects?status=Active&search=website", { token: A })).body.projects.length, 1, "filter by status + search");
        assert.strictEqual((await call("GET", "/api/projects?status=Cancelled", { token: A })).body.projects.length, 0);
        assert.strictEqual((await call("GET", `/api/projects/${deptProjectId}`, { token: PH })).body.stats.progress, 0, "an empty project is 0%, not a crash");

        // project task filtering, scoped like every other task list
        const inProject = await call("GET", `/api/tasks?project=${siteId}&limit=50`, { token: A });
        assert.strictEqual(inProject.body.tasks.length, 6, "filter by project");
        assert.ok(inProject.body.tasks.every((t) => t.project?.name === "Website Development"), "tasks carry the project name");
        assert.strictEqual((await call("GET", `/api/tasks?project=${siteId}`, { token: O })).body.tasks.length, 0, "scope still applies inside a project");
        assert.strictEqual((await call("GET", "/api/tasks?project=garbage", { token: A })).body.tasks.length, 0, "a malformed id matches nothing");
        assert.strictEqual((await call("GET", `/api/tasks/${t4._id}`, { token: A })).body.project.name, "Website Development");

        // linking tasks needs a project you can see
        const strange = await call("POST", "/api/tasks", { token: PH, body: { title: "Cross-project", assignedTo: [pjMate._id], project: siteId } });
        assert.strictEqual(strange.status, 404, "cannot file a task under a project you cannot see");
        const pj_moved = await call("PUT", `/api/tasks/${t6._id}`, { token: A, body: { project: null, department: pjDeptAId } });
        assert.strictEqual(pj_moved.body.updatedTask.project, null, "a task can leave its project");
        assert.strictEqual(pj_moved.body.updatedTask.department, pjDeptAId, "and carry a department");
        assert.strictEqual((await call("GET", `/api/tasks?department=${pjDeptAId}`, { token: A })).body.tasks.length, 1, "filter by department");
        assert.strictEqual((await call("PUT", `/api/tasks/${t6._id}`, { token: A, body: { project: "nope" } })).status, 404);

        // delete: admin only, tasks survive
        assert.strictEqual((await call("DELETE", `/api/projects/${siteId}`, { token: M })).status, 403);
        assert.strictEqual((await call("DELETE", `/api/projects/${siteId}`, { token: A })).status, 200);
        assert.strictEqual((await call("GET", `/api/projects/${siteId}`, { token: A })).status, 404);
        assert.strictEqual((await call("GET", `/api/tasks/${t4._id}`, { token: A })).body.project, null, "tasks outlive their project");
        pass("Projects", "CRUD + validation, department visibility, head limits, dashboard stats, project/department task filters, delete keeps tasks");

        // ---------- 5f. MY WORK, DASHBOARDS, TIME TRACKING, REMINDERS ----------
        const dan = await signUp({ name: "Dan Dash", email: "dan@example.test", password: "pw123456" });
        const D = dan.token;
        // The dashboards always count days in IST, so "today" here is the IST day. A UTC
        // day made this block fail every evening between 18:30 and 24:00 UTC.
        const istToday = dayBounds(IST_OFFSET);
        const todayNoonUtc = new Date(istToday.start.getTime() + 12 * 3600 * 1000);

        // members may create tasks for themselves only
        const selfMade = await call("POST", "/api/tasks", { token: D, body: { title: "My own errand", assignedTo: [dan._id], dueDate: day(4) } });
        assert.strictEqual(selfMade.status, 201, `member creates for self: ${selfMade.text}`);
        assert.strictEqual((await call("POST", "/api/tasks", { token: D, body: { title: "Not mine", assignedTo: [member._id] } })).status, 403, "...but not for someone else");
        assert.strictEqual((await call("POST", "/api/tasks", { token: D, body: { title: "Mixed", assignedTo: [dan._id, member._id] } })).status, 403, "...nor a mix");
        assert.strictEqual((await call("PUT", `/api/tasks/${selfMade.body.task._id}`, { token: D, body: { title: "Edited" } })).status, 403, "editing the task body is still admin/head");

        const dTask = (over) => mk({ assignedTo: [dan._id], todoChecklist: [], ...over });
        await dTask({ title: "Dan overdue", dueDate: day(-2) });
        await dTask({ title: "Dan today", dueDate: todayNoonUtc.toISOString() });
        await dTask({ title: "Dan active", dueDate: day(3), status: "In Progress" });
        await dTask({ title: "Dan later", dueDate: day(5) });
        const danDone = await dTask({ title: "Dan finished", dueDate: day(1) });
        await call("PUT", `/api/tasks/${danDone._id}/status`, { token: A, body: { status: "Completed" } });
        const danCancelled = await dTask({ title: "Dan cancelled", dueDate: day(-3) });
        await call("PUT", `/api/tasks/${danCancelled._id}/status`, { token: A, body: { status: "Cancelled" } });
        await mk({ title: "Someone else's", assignedTo: [member._id], dueDate: day(-2) });

        const mineDash = (await call("GET", "/api/tasks/my-dashboard?tzOffset=0", { token: D })).body;
        // selfMade is due in 4 days, so it is open + upcoming as well
        assert.deepStrictEqual(
            { open: mineDash.open, overdue: mineDash.overdue, dueToday: mineDash.dueToday, inProgress: mineDash.inProgress, upcoming: mineDash.upcoming, completedThisWeek: mineDash.completedThisWeek },
            { open: 5, overdue: 1, dueToday: 1, inProgress: 1, upcoming: 3, completedThisWeek: 1 },
            "employee dashboard: own tasks only, cancelled ignored, due today is not overdue");
        assert.strictEqual((await call("GET", "/api/tasks/my-dashboard")).status, 401);

        // My Work tabs are plain filters over the same list
        const nowIso = new Date().toISOString();
        const startOfToday = istToday.start;
        const endOfToday = istToday.end;
        const tab = async (q) => (await call("GET", `/api/tasks?mine=true&limit=50&${q}`, { token: D })).body.tasks.map((t) => t.title).sort();
        assert.deepStrictEqual(await tab(`open=true&dueBefore=${new Date(startOfToday - 1).toISOString()}`), ["Dan overdue"], "Overdue tab");
        assert.deepStrictEqual(await tab(`open=true&dueAfter=${startOfToday.toISOString()}&dueBefore=${new Date(endOfToday - 1).toISOString()}`), ["Dan today"], "Today tab");
        assert.deepStrictEqual(await tab(`open=true&dueAfter=${endOfToday.toISOString()}`), ["Dan active", "Dan later", "My own errand"], "Upcoming tab");
        assert.deepStrictEqual(await tab("status=Completed"), ["Dan finished"], "Completed tab");
        assert.strictEqual((await tab("")).length, 7, "All tab: everything assigned to me");
        assert.ok(nowIso);

        // mine=true narrows a wide scope; assignee filters inside it
        const adminMine = (await call("GET", "/api/tasks?mine=true&limit=50", { token: A })).body.tasks;
        assert.ok(adminMine.every((t) => t.assignedTo.some((u) => u._id === admin._id)), "an admin's My Work is only theirs");
        const byAssignee = (await call("GET", `/api/tasks?assignee=${dan._id}&limit=50`, { token: A })).body;
        assert.strictEqual(byAssignee.pagination.total, 7, "filter by employee");
        assert.strictEqual((await call("GET", `/api/tasks?assignee=${dan._id}`, { token: O })).body.tasks.length, 0, "the assignee filter cannot widen scope");
        assert.strictEqual((await call("GET", "/api/tasks?assignee=junk", { token: A })).body.tasks.length, 0);

        // manager dashboard: totals + per-employee table, scoped
        assert.strictEqual((await call("GET", "/api/tasks/manager-dashboard", { token: D })).status, 403, "members have no manager dashboard");
        const mgr = (await call("GET", "/api/tasks/manager-dashboard?tzOffset=0", { token: A })).body;
        const danRow = mgr.employees.find((e) => e._id === dan._id);
        assert.deepStrictEqual({ open: danRow.open, overdue: danRow.overdue }, { open: 5, overdue: 1 }, "employee row");
        assert.ok(mgr.totals.open >= 5 && mgr.totals.overdue >= 1 && "blocked" in mgr.totals && "inReview" in mgr.totals && "completedThisWeek" in mgr.totals, "company totals present");
        const p4_sorted = mgr.employees.map((e) => e.overdue);
        assert.deepStrictEqual(p4_sorted, [...p4_sorted].sort((a, b) => b - a), "most overdue first");
        await mk({ title: "Head's team task", assignedTo: [pjMate._id], dueDate: day(-3) });
        const p4_headDash = (await call("GET", "/api/tasks/manager-dashboard", { token: PH })).body;
        assert.ok(p4_headDash.employees.some((e) => e._id === pjMate._id && e.open === 1 && e.overdue === 1), "a head sees their department");
        assert.ok(!p4_headDash.employees.some((e) => e._id === dan._id), "...and nobody outside it");
        assert.ok(p4_headDash.totals.open < mgr.totals.open, "head totals are department-scoped");

        // time tracking
        const timed = await dTask({ title: "Timed job", dueDate: day(6) });
        const T = `/api/tasks/${timed._id}`;
        assert.strictEqual((await call("PUT", `${T}/time`, { token: D, body: { estimatedMinutes: 240 } })).body.estimatedMinutes, 240);
        for (const bad of [-1, 1.5, "4h", 60 * 24 * 400]) {
            assert.strictEqual((await call("PUT", `${T}/time`, { token: D, body: { estimatedMinutes: bad } })).status, 400, `reject estimate ${bad}`);
        }
        assert.strictEqual((await call("PUT", `${T}/time`, { token: O, body: { estimatedMinutes: 5 } })).status, 403, "outsiders cannot track time");
        const racers = await Promise.all([call("POST", `${T}/timer/start`, { token: D }), call("POST", `${T}/timer/start`, { token: D })]);
        assert.deepStrictEqual(racers.map((r) => r.status).sort(), [200, 409], "two simultaneous starts: exactly one wins");
        const other = await dTask({ title: "Second job", dueDate: day(6) });
        const second = await call("POST", `/api/tasks/${other._id}/timer/start`, { token: D });
        assert.strictEqual(second.status, 409, "one running timer per person");
        assert.ok(/Timed job/.test(second.body.message), "says which one is running");
        assert.strictEqual((await call("POST", `${T}/timer/stop`, { token: O })).status, 403);
        const stopped = await call("POST", `${T}/timer/stop`, { token: D });
        assert.strictEqual(stopped.status, 200);
        assert.ok(stopped.body.actualMinutes >= 1 && stopped.body.timerStartedAt === null, "stopping logs at least a minute and clears the timer");
        assert.strictEqual((await call("POST", `${T}/timer/stop`, { token: D })).status, 409, "stopping twice is refused");
        assert.strictEqual((await call("PUT", `${T}/time`, { token: D, body: { actualMinutes: 205 } })).body.actualMinutes, 205, "actual time can be corrected by hand");
        assert.strictEqual((await call("PUT", `${T}/time`, { token: D, body: { estimatedMinutes: null } })).body.estimatedMinutes, null, "an estimate can be removed");
        assert.strictEqual((await call("PUT", `${T}/time`, { token: D, body: { actualMinutes: null } })).status, 400);
        const timeKinds = (await call("GET", T, { token: A })).body.activity.filter((e) => e.type === "time").length;
        assert.ok(timeKinds >= 5, "time changes appear in the timeline");
        assert.strictEqual((await call("POST", `/api/tasks/${other._id}/timer/start`, { token: D })).status, 200, "free to start another after stopping");
        await call("POST", `/api/tasks/${other._id}/timer/stop`, { token: D });

        // reminders: validation, scheduling, one send, re-arm
        assert.strictEqual((await call("POST", "/api/tasks", { token: A, body: { title: "r", assignedTo: [dan._id], reminder: { type: "1h" } } })).status, 400, "a reminder needs a due date");
        assert.strictEqual((await call("POST", "/api/tasks", { token: A, body: { title: "r", assignedTo: [dan._id], dueDate: day(2), reminder: { type: "weekly" } } })).status, 400, "unknown reminder type");
        assert.strictEqual((await call("POST", "/api/tasks", { token: A, body: { title: "r", assignedTo: [dan._id], dueDate: day(2), reminder: { type: "custom", customMinutes: 0 } } })).status, 400, "custom needs minutes");
        const remDue = day(3);
        const remTask = await mk({ title: "Reminder in a day", assignedTo: [dan._id], dueDate: remDue, reminder: { type: "1d" } });
        const remDetail = (await call("GET", `/api/tasks/${remTask._id}`, { token: A })).body;
        assert.strictEqual(new Date(remDetail.remindAt).getTime(), new Date(remDue).getTime() - 24 * 3600 * 1000, "remindAt = due minus the lead time");
        const soon = new Date(Date.now() + 30 * 60 * 1000).toISOString(); // due in 30 min, reminder "1 hour before" => already due to fire
        const remNow = await mk({ title: "Reminder fires now", assignedTo: [dan._id], dueDate: soon, reminder: { type: "1h" } });
        let firstReminders = [];
        for (let i = 0; i < 25 && firstReminders.length === 0; i += 1) {
            await sleep(1000);
            firstReminders = (await call("GET", "/api/notifications?limit=100", { token: D })).body.notifications.filter((n) => n.title === "Reminder: Reminder fires now");
        }
        assert.strictEqual(firstReminders.length, 1, "the reminder is delivered");
        await sleep(7000); // two more scans
        assert.strictEqual((await call("GET", "/api/notifications?limit=100", { token: D })).body.notifications.filter((n) => n.title === "Reminder: Reminder fires now").length, 1, "and only once");
        assert.ok((await call("GET", `/api/tasks/${remNow._id}`, { token: A })).body.reminderSentAt, "the claim is recorded on the task");
        const rearmed = await call("PUT", `/api/tasks/${remNow._id}`, { token: A, body: { dueDate: day(5) } });
        assert.strictEqual(rearmed.body.updatedTask.reminderSentAt, null, "moving the due date re-arms the reminder");
        assert.strictEqual((await call("PUT", `/api/tasks/${remNow._id}`, { token: A, body: { dueDate: null } })).status, 400, "cannot drop the due date while a reminder is set");
        assert.strictEqual((await call("PUT", `/api/tasks/${remNow._id}`, { token: A, body: { reminder: { type: "none" }, dueDate: null } })).status, 200, "...unless the reminder goes too");
        pass("Work & reminders", "My Work filters, employee + manager dashboards (scoped), self-created tasks, timers (atomic, one per person), reminders (once, re-armed)");

        // ---------- 5g. SEARCH, CALENDAR FEED, SAVED FILTERS, BOARD ORDERING ----------
        const p5_zebraProject = (await call("POST", "/api/projects", { token: A, body: { name: "Zebra Launch", dueDate: day(6), manager: member._id } })).body.project;
        const p5_zebraTask = await mk({ title: "Zebra paperwork", tags: ["stripes"], dueDate: day(5) });

        const p5_empty = (await call("GET", "/api/search?q=z", { token: A })).body;
        assert.deepStrictEqual([p5_empty.tasks, p5_empty.projects, p5_empty.people, p5_empty.departments], [[], [], [], []], "one character is not a search");
        const zebra = (await call("GET", "/api/search?q=zebra", { token: A })).body;
        assert.ok(zebra.tasks.some((t) => t._id === p5_zebraTask._id), "finds tasks");
        assert.ok(zebra.projects.some((p) => p._id === p5_zebraProject._id), "finds projects");
        assert.ok((await call("GET", "/api/search?q=%23stripes", { token: A })).body.tasks.some((t) => t._id === p5_zebraTask._id), "finds by #tag");
        assert.strictEqual((await call("GET", "/api/search?q=a.b(%5B", { token: A })).status, 200, "regex characters are literal, not an error");
        const zebraOutsider = (await call("GET", "/api/search?q=zebra", { token: O })).body;
        assert.deepStrictEqual([zebraOutsider.tasks.length, zebraOutsider.projects.length], [0, 0], "search never shows what you cannot open");
        assert.ok((await call("GET", "/api/search?q=zebra", { token: M })).body.projects.length === 1, "...but does for the project's manager");
        assert.strictEqual((await call("GET", "/api/search?q=zebra")).status, 401);

        assert.ok((await call("GET", "/api/search?q=Mo%20Member", { token: A })).body.people.some((u) => u._id === member._id), "admin finds anyone");
        assert.strictEqual((await call("GET", "/api/search?q=Mo%20Member", { token: O })).body.people.length, 0, "a stranger cannot enumerate colleagues");
        assert.strictEqual((await call("GET", "/api/search?q=Otto", { token: O })).body.people.length, 1, "...but can find themselves");
        assert.ok((await call("GET", "/api/search?q=Pia", { token: pjMate.token })).body.people.length === 1, "department colleagues are searchable");
        assert.strictEqual((await call("GET", "/api/search?q=Dan%20Dash", { token: pjMate.token })).body.people.length, 0, "other departments are not");
        assert.strictEqual((await call("GET", "/api/search?q=Projects%20A", { token: A })).body.departments.length, 1);
        assert.strictEqual((await call("GET", "/api/search?q=Projects%20A", { token: pjMate.token })).body.departments.length, 1, "your own department");
        assert.strictEqual((await call("GET", "/api/search?q=Projects%20A", { token: O })).body.departments.length, 0, "not someone else's");

        // calendar feed
        const winStart = day(0).slice(0, 10), winEnd = day(30).slice(0, 10);
        assert.strictEqual((await call("GET", "/api/calendar?start=nope&end=nope", { token: A })).status, 400);
        assert.strictEqual((await call("GET", `/api/calendar?start=${winEnd}&end=${winStart}`, { token: A })).status, 400, "end before start");
        assert.strictEqual((await call("GET", `/api/calendar?start=${day(0)}&end=${day(200)}`, { token: A })).status, 400, "windows are capped");
        const weekly = await mk({ title: "Weekly sales report", dueDate: day(1), recurrence: "weekly" });
        const cal = (await call("GET", `/api/calendar?start=${winStart}&end=${winEnd}T23:59:59Z`, { token: A })).body;
        assert.ok(cal.tasks.some((t) => t._id === p5_zebraTask._id), "calendar carries due tasks");
        assert.ok(cal.projects.some((p) => p._id === p5_zebraProject._id), "...and project deadlines");
        const repeats = cal.recurring.filter((r) => r.taskId === weekly._id);
        assert.strictEqual(repeats.length, 4, "weekly task projects its next four occurrences in a 30-day window");
        assert.ok(repeats.every((r) => new Date(r.dueDate) > new Date(weekly.dueDate)), "projections come after the real due date");
        const calOutsider = (await call("GET", `/api/calendar?start=${winStart}&end=${winEnd}T23:59:59Z`, { token: O })).body;
        assert.ok(!calOutsider.tasks.some((t) => t._id === p5_zebraTask._id) && !calOutsider.projects.some((p) => p._id === p5_zebraProject._id) && !calOutsider.recurring.some((r) => r.taskId === weekly._id), "calendar is scoped like everything else");
        await call("PUT", `/api/tasks/${weekly._id}/status`, { token: A, body: { status: "Cancelled" } });
        const calAfter = (await call("GET", `/api/calendar?start=${winStart}&end=${winEnd}T23:59:59Z`, { token: A })).body;
        assert.strictEqual(calAfter.recurring.filter((r) => r.taskId === weekly._id).length, 0, "a cancelled series stops projecting");

        // saved filters
        const p5_user = await signUp({ name: "Fay Filter", email: "fay@example.test", password: "pw123456" });
        const F = p5_user.token;
        const savedOverdue = await call("POST", "/api/saved-filters", { token: F, body: { name: "My overdue", filters: { overdue: true, mine: true, priority: "High", evil: "x", tag: "" } } });
        assert.strictEqual(savedOverdue.status, 201);
        assert.deepStrictEqual(savedOverdue.body.filter.filters, { overdue: true, mine: true, priority: "High" }, "unknown keys and p5_empty values are dropped");
        assert.strictEqual((await call("POST", "/api/saved-filters", { token: F, body: { name: "My overdue", filters: { priority: "Low" } } })).status, 409, "names are unique per person");
        assert.strictEqual((await call("POST", "/api/saved-filters", { token: F, body: { name: " ", filters: { priority: "Low" } } })).status, 400);
        assert.strictEqual((await call("POST", "/api/saved-filters", { token: F, body: { name: "Nothing", filters: {} } })).status, 400, "an p5_empty filter is not worth saving");
        assert.strictEqual((await call("POST", "/api/saved-filters", { token: F, body: { name: "Junk", filters: { evil: "x" } } })).status, 400);
        assert.strictEqual((await call("GET", "/api/saved-filters", { token: F })).body.filters.length, 1);
        assert.strictEqual((await call("GET", "/api/saved-filters", { token: A })).body.filters.length, 0, "filters are private");
        assert.strictEqual((await call("DELETE", `/api/saved-filters/${savedOverdue.body.filter._id}`, { token: A })).status, 404, "cannot delete someone else's");
        assert.strictEqual((await call("GET", "/api/saved-filters")).status, 401);
        for (let i = 0; i < 19; i += 1) {
            assert.strictEqual((await call("POST", "/api/saved-filters", { token: F, body: { name: `Filter ${i}`, filters: { tag: `t${i}` } } })).status, 201);
        }
        assert.strictEqual((await call("POST", "/api/saved-filters", { token: F, body: { name: "One too many", filters: { tag: "x" } } })).status, 400, "capped at 20");
        assert.strictEqual((await call("DELETE", `/api/saved-filters/${savedOverdue.body.filter._id}`, { token: F })).status, 200);
        assert.strictEqual((await call("GET", "/api/saved-filters", { token: F })).body.filters.length, 19);

        // board: a column is just "status=X", newest completions first
        const p5_first = await mk({ title: "Board done first", dueDate: day(2) });
        await call("PUT", `/api/tasks/${p5_first._id}/status`, { token: A, body: { status: "Completed" } });
        await sleep(30);
        const p5_second = await mk({ title: "Board done second", dueDate: day(2) });
        await call("PUT", `/api/tasks/${p5_second._id}/status`, { token: A, body: { status: "Completed" } });
        const column = (await call("GET", "/api/tasks?status=Completed&sortBy=completedAt&sortOrder=desc&limit=50", { token: A })).body;
        const doneTitles = column.tasks.map((t) => t.title);
        assert.ok(doneTitles.indexOf("Board done second") < doneTitles.indexOf("Board done first"), "Completed column lists the latest finish first");
        assert.ok(column.tasks.every((t) => t.status === "Completed") && column.pagination.total >= 2, "a column only holds its own status");
        // dragging a card is a status change; the rules still apply
        const dragged = await mk({ title: "Drag me", dueDate: day(3) });
        assert.strictEqual((await call("PUT", `/api/tasks/${dragged._id}/status`, { token: M, body: { status: "Blocked" } })).status, 200, "drag to Blocked");
        assert.strictEqual((await call("PUT", `/api/tasks/${dragged._id}/status`, { token: M, body: { status: "In Review" } })).status, 400, "In Review is never a drop target; it comes from Completed");
        assert.strictEqual((await call("PUT", `/api/tasks/${dragged._id}/status`, { token: O, body: { status: "In Progress" } })).status, 403, "and you cannot drag someone else's card");
        pass("Search, calendar, saved filters, board", "scoped search over 4 kinds, calendar feed (tasks, project deadlines, projected repeats), private capped saved filters, board ordering + drag rules");

        // ---------- 6. NOTIFICATION ENGINE: preferences, email, push, queue ----------
        const waitFor = async (probe, ms = 12000) => {
            for (let waited = 0; waited < ms; waited += 250) {
                const hit = probe();
                if (hit) return hit;
                await sleep(250);
            }
            return null;
        };
        const p6_inbox = async (token) => (await call("GET", "/api/notifications?limit=100", { token })).body.notifications;

        const p6_x = await signUp({ name: "Xena Notif", email: "xena@example.test", password: "pw123456", phone: "98765 22222" });
        const p6_y = await signUp({ name: "Yuri Notif", email: "yuri@example.test", password: "pw123456" });
        const X = p6_x.token, Y = p6_y.token;
        const assignTo = (title, people, extra = {}) => mk({ title, assignedTo: people, dueDate: day(8), ...extra });

        // preferences: the table, its defaults and its validation
        assert.strictEqual((await call("GET", "/api/notifications/preferences")).status, 401);
        const prefs0 = (await call("GET", "/api/notifications/preferences", { token: X })).body;
        assert.strictEqual(prefs0.events.length, 26);
        const ev = (table, key) => table.events.find((e) => e.key === key);
        assert.deepStrictEqual(ev(prefs0, "digest"), { key: "digest", label: "Daily digest", group: "other", inApp: true, whatsapp: true, email: true, push: false }, "the daily digest is on everyone's table");
        assert.deepStrictEqual([ev(prefs0, "assigned").whatsapp, ev(prefs0, "assigned").email, ev(prefs0, "mention").whatsapp, ev(prefs0, "overdue").email], [true, false, false, true], "spec defaults");
        assert.deepStrictEqual(prefs0.channels, { whatsapp: true, email: true, push: true });
        assert.deepStrictEqual(prefs0.availability, { whatsapp: { configured: true, hasPhone: true }, email: { configured: true, personal: true }, push: { devices: 0 } });
        assert.strictEqual((await call("GET", "/api/notifications/preferences", { token: Y })).body.availability.whatsapp.hasPhone, false, "availability says when a channel has nothing behind it");
        for (const bad of [{ events: { nope: { email: true } } }, { events: { assigned: { sms: true } } }, { events: { assigned: { email: "yes" } } }, { channels: { inApp: false } }, { channels: { email: 0 } }]) {
            assert.strictEqual((await call("PUT", "/api/notifications/preferences", { token: X, body: bad })).status, 400, `rejects ${JSON.stringify(bad)}`);
        }

        // email: off by default for "assigned", on after opting in, gone after the master switch
        await assignTo("Email default off", [p6_x._id]);
        await sleep(1500);
        assert.ok(!smtp.mails.some((m) => /Email default off/.test(m.subject)), "no email for an event the person has not opted into");
        const optIn = (await call("PUT", "/api/notifications/preferences", { token: X, body: { events: { assigned: { email: true } } } })).body;
        assert.strictEqual(ev(optIn, "assigned").email, true);
        assert.strictEqual(ev((await call("GET", "/api/notifications/preferences", { token: X })).body, "assigned").email, true, "saved");
        await assignTo("Email opted in", [p6_x._id]);
        const sentMail = await waitFor(() => smtp.mails.find((m) => /Email opted in/.test(m.subject)));
        assert.ok(sentMail, "the opted-in email arrives over SMTP");
        assert.deepStrictEqual(sentMail.to, ["xena@example.test"], "addressed to the assignee");
        assert.ok(/\/user\/task-details\//.test(sentMail.raw) || /task-details/.test(sentMail.raw), "and links back to the task");
        await call("PUT", "/api/notifications/preferences", { token: X, body: { channels: { email: false } } });
        const mailsBefore = smtp.mails.length;
        await assignTo("Email muted", [p6_x._id]);
        await sleep(1500);
        assert.strictEqual(smtp.mails.length, mailsBefore, "the master switch silences email even for an opted-in event");
        assert.ok((await p6_inbox(X)).some((n) => n.title.includes("Email muted")), "...but the in-app alert still lands");
        assert.strictEqual(ev((await call("GET", "/api/notifications/preferences", { token: X })).body, "assigned").email, true, "the per-event choice is remembered while muted");
        await call("PUT", "/api/notifications/preferences", { token: X, body: { channels: { email: true } } });

        // WhatsApp: per-event and master switches
        const waTo = (n) => wa.received.filter((m) => m.to === "919876522222" && m.text.includes(n)).length;
        await call("PUT", "/api/notifications/preferences", { token: X, body: { events: { assigned: { whatsapp: false } } } });
        await assignTo("WA event off", [p6_x._id]);
        await sleep(1500);
        assert.strictEqual(waTo("WA event off"), 0, "no WhatsApp when that event's WhatsApp is off");
        assert.ok((await p6_inbox(X)).some((n) => n.title.includes("WA event off")), "in-app unaffected");
        await call("PUT", "/api/notifications/preferences", { token: X, body: { events: { assigned: { whatsapp: true } } } });
        await assignTo("WA event on", [p6_x._id]);
        assert.ok(await waitFor(() => waTo("WA event on") === 1), "WhatsApp flows through the queue when wanted");
        await call("PUT", "/api/notifications/preferences", { token: X, body: { channels: { whatsapp: false } } });
        await assignTo("WA master off", [p6_x._id]);
        await sleep(1500);
        assert.strictEqual(waTo("WA master off"), 0, "the WhatsApp master switch beats everything");
        await call("PUT", "/api/notifications/preferences", { token: X, body: { channels: { whatsapp: true } } });

        // push: registration rules and delivery
        assert.strictEqual((await call("POST", "/api/notifications/push-token", { token: X, body: { token: "not-a-token" } })).status, 400);
        assert.strictEqual((await call("POST", "/api/notifications/push-token", { token: X, body: { token: "ExponentPushToken[xena-phone]" } })).body.devices, 1);
        assert.strictEqual((await call("POST", "/api/notifications/push-token", { token: X, body: { token: "ExponentPushToken[xena-phone]" } })).body.devices, 1, "registering twice is one device");
        assert.strictEqual((await call("POST", "/api/notifications/push-token", { token: Y, body: { token: "ExponentPushToken[xena-phone]" } })).body.devices, 1, "a device that changes hands moves");
        assert.strictEqual((await call("GET", "/api/notifications/preferences", { token: X })).body.availability.push.devices, 0, "...and stops buzzing for the old owner");
        await call("POST", "/api/notifications/push-token", { token: X, body: { token: "ExponentPushToken[xena-tablet]" } });
        await assignTo("Push me", [p6_x._id]);
        const p6_pushed = await waitFor(() => expo.messages.find((m) => /Push me/.test(m.title)));
        assert.ok(p6_pushed, "push reaches the Expo service");
        assert.strictEqual(p6_pushed.to, "ExponentPushToken[xena-tablet]");
        assert.ok(p6_pushed.data.taskId, "and carries the task id so the app can open it");
        await call("PUT", "/api/notifications/preferences", { token: X, body: { events: { assigned: { push: false } } } });
        const pushCount = expo.messages.length;
        await assignTo("Push off", [p6_x._id]);
        await sleep(1500);
        assert.strictEqual(expo.messages.length, pushCount, "per-event push switch is respected");
        await call("PUT", "/api/notifications/preferences", { token: X, body: { events: { assigned: { push: true } } } });
        await call("POST", "/api/notifications/push-token", { token: X, body: { token: "ExponentPushToken[dead-phone]" } });
        await assignTo("Prune dead", [p6_x._id]);
        let devices = 2;
        for (let i = 0; i < 20 && devices !== 1; i += 1) {
            await sleep(300);
            devices = (await call("GET", "/api/notifications/preferences", { token: X })).body.availability.push.devices;
        }
        assert.strictEqual(devices, 1, "a token Expo reports as unregistered is removed");
        for (let i = 0; i < 7; i += 1) await call("POST", "/api/notifications/push-token", { token: X, body: { token: `ExponentPushToken[bulk-${i}]` } });
        assert.strictEqual((await call("GET", "/api/notifications/preferences", { token: X })).body.availability.push.devices, 5, "at most five devices");
        assert.strictEqual((await call("DELETE", "/api/notifications/push-token", { token: X, body: { token: "ExponentPushToken[bulk-6]" } })).status, 200);
        assert.strictEqual((await call("GET", "/api/notifications/preferences", { token: X })).body.availability.push.devices, 4, "devices can be removed");

        // reassigned: whoever is taken off the task is told
        const p6_swap = await assignTo("Swap owners", [p6_x._id]);
        await call("PUT", `/api/tasks/${p6_swap._id}`, { token: A, body: { assignedTo: [p6_y._id] } });
        const xInbox = await p6_inbox(X);
        const reassigned = xInbox.find((n) => n.type === "reassigned" && n.title.includes("Swap owners"));
        assert.ok(reassigned, "the person removed gets a 'reassigned' notification");
        assert.strictEqual(reassigned.event, "reassigned");
        assert.ok((await p6_inbox(Y)).some((n) => n.type === "assigned" && n.title.includes("Swap owners")), "the new owner gets 'assigned'");

        // mentions: only people who can open the task, and no double alert
        const p6_talk = await assignTo("Talk about it", [p6_x._id, p6_y._id]);
        const mention = await call("POST", `/api/tasks/${p6_talk._id}/comments`, { token: A, body: { text: "@Xena please check the firewall", mentions: [p6_x._id, outsider._id, admin._id, "junk"] } });
        assert.strictEqual(mention.status, 201);
        const xn = await p6_inbox(X);
        assert.ok(xn.some((n) => n.type === "mention" && n.title.includes("Talk about it")), "the mentioned person is notified");
        assert.ok(!xn.some((n) => n.type === "comment" && n.title.includes("Talk about it")), "...and not also told 'new comment'");
        assert.ok((await p6_inbox(Y)).some((n) => n.type === "comment" && n.title.includes("Talk about it")), "everyone else gets the normal comment alert");
        assert.ok(!(await p6_inbox(O)).some((n) => n.title.includes("Talk about it")), "a mention cannot reach someone who cannot open the task");
        assert.ok(!(await p6_inbox(A)).some((n) => n.type === "mention"), "you cannot mention yourself");
        const stored = (await call("GET", `/api/tasks/${p6_talk._id}`, { token: A })).body.comments.at(-1);
        assert.deepStrictEqual(stored.mentions, [p6_x._id], "only the valid mention is stored");
        assert.strictEqual(waTo("check the firewall"), 0, "mentions are in-app only by default (no WhatsApp)");

        // approved: the person who did the work hears the approval
        const p6_rev = await assignTo("Needs sign-off", [p6_x._id], { requiresReview: true });
        await call("PUT", `/api/tasks/${p6_rev._id}/status`, { token: X, body: { status: "Completed" } });
        assert.strictEqual((await call("GET", `/api/tasks/${p6_rev._id}`, { token: A })).body.status, "In Review");
        await call("PUT", `/api/tasks/${p6_rev._id}/review`, { token: A, body: { action: "approve" } });
        const approvals = (await p6_inbox(X)).filter((n) => n.title.includes("Needs sign-off"));
        assert.ok(approvals.some((n) => n.type === "approved"), "assignee gets 'approved'");
        assert.ok(!approvals.some((n) => n.type === "status" && n.event === "completed"), "...instead of, not on top of, 'completed'");

        // blocked: marking a task Blocked tells the people on it
        const p6_blk = await assignTo("Stuck work", [p6_y._id]);
        await call("PUT", `/api/tasks/${p6_blk._id}/status`, { token: Y, body: { status: "Blocked" } });
        assert.ok((await p6_inbox(A)).some((n) => n.type === "blocked" && n.title.includes("Stuck work")), "creator hears 'blocked'");
        const p6_dep = await assignTo("Needs the other", [p6_x._id]);
        await call("PUT", `/api/tasks/${p6_dep._id}/blocked-by`, { token: A, body: { blockedBy: [p6_blk._id] } });
        assert.ok((await p6_inbox(X)).some((n) => n.type === "blocked" && n.title.includes("Needs the other")), "linking a blocker tells the assignee");

        // due today vs due tomorrow arrive as different events
        const p6_today = await assignTo("Due later today", [p6_y._id], { dueDate: new Date(Date.now() + 3600 * 1000).toISOString() });
        let dueNotice;
        for (let i = 0; i < 40 && !dueNotice; i += 1) {
            await sleep(500);
            dueNotice = (await p6_inbox(Y)).find((n) => n.task && String(n.task._id || n.task) === p6_today._id && n.type === "deadline");
        }
        assert.ok(dueNotice, "the scheduler raises a deadline alert");
        assert.ok(["due_today", "due_tomorrow"].includes(dueNotice.event), "tagged with a due-date event");
        pass("Notification engine", "preferences (defaults, validation, master switches), email via SMTP, WhatsApp via queue, Expo push (+pruning), reassigned/mention/approved/blocked events");

        // ---------- 7. REPORTS ----------
        const p7_get = (token, path) => call("GET", `/api/reports/${path}`, { token });
        const p7_file = async (token, path) => {
            const response = await fetch(`${BASE}/api/reports/${path}`, { headers: { Authorization: `Bearer ${token}` } });
            return { status: response.status, headers: response.headers, buffer: Buffer.from(await response.arrayBuffer()) };
        };

        // a small world with known numbers: one department, a head, two employees
        const p7_head = await signUp({ name: "Rhea Reports", email: "rhea@example.test", password: "pw123456", role: "head" });
        const RH = p7_head.token;
        const p7_dept = (await call("POST", "/api/departments", { token: A, body: { name: "Reports Dept" } })).body;
        const p7_deptId = p7_dept._id || p7_dept.department._id;
        await call("POST", `/api/departments/${p7_deptId}/members`, { token: A, body: { userId: p7_head._id, head: true } });
        const p7_e1 = await signUp({ name: "Eli One", email: "eli@example.test", password: "pw123456" });
        const p7_e2 = await signUp({ name: "Eva Two", email: "eva@example.test", password: "pw123456" });
        for (const e of [p7_e1, p7_e2]) await call("POST", `/api/departments/${p7_deptId}/members`, { token: A, body: { userId: e._id } });
        const p7_project = (await call("POST", "/api/projects", { token: A, body: { name: "=HYPERLINK(\"http://evil.example\")", department: p7_deptId, manager: p7_head._id } })).body.project;

        const p7_mk = (assignee, over) => mk({ assignedTo: [assignee._id], todoChecklist: [], ...over });
        const p7_t1 = await p7_mk(p7_e1, { title: "Done on time", dueDate: day(2), project: p7_project._id });
        const p7_t2 = await p7_mk(p7_e1, { title: "Done late", dueDate: day(-3) });
        const p7_t3 = await p7_mk(p7_e1, { title: "Open and overdue", dueDate: day(-2), project: p7_project._id });
        const p7_t4 = await p7_mk(p7_e2, { title: "Open and fine", dueDate: day(5), project: p7_project._id });
        const p7_t5 = await p7_mk(p7_e2, { title: "Stuck", dueDate: day(6) });
        const p7_t6 = await p7_mk(p7_e2, { title: "Scrapped", dueDate: day(6) });
        await call("PUT", `/api/tasks/${p7_t1._id}/status`, { token: A, body: { status: "Completed" } });
        await call("PUT", `/api/tasks/${p7_t2._id}/status`, { token: A, body: { status: "Completed" } });
        await call("PUT", `/api/tasks/${p7_t5._id}/status`, { token: A, body: { status: "Blocked" } });
        await call("PUT", `/api/tasks/${p7_t6._id}/status`, { token: A, body: { status: "Cancelled" } });
        assert.ok(p7_t3 && p7_t4);

        // who may read reports
        assert.strictEqual((await p7_get(undefined, "tasks")).status, 401);
        assert.strictEqual((await p7_get(M, "tasks")).status, 403, "employees have no reports");
        assert.strictEqual((await p7_get(A, "nonsense")).status, 404, "unknown report");

        // Task report, as the department head: only their department's tasks
        const p7_metric = (r, name) => r.body.rows.find((x) => x.metric === name).count;
        const p7_tasks = await p7_get(RH, "tasks");
        assert.strictEqual(p7_tasks.status, 200);
        assert.deepStrictEqual(
            ["Created", "Completed", "Open", "Overdue", "Blocked"].map((m) => p7_metric(p7_tasks, m)),
            [6, 2, 3, 1, 1],
            "task report: created 6, completed 2, open 3 (cancelled excluded), overdue 1, blocked 1");
        assert.strictEqual(p7_tasks.body.trend.reduce((n, d) => n + d.created, 0), 6, "the per-day trend adds up to the same created total");
        assert.ok(p7_tasks.body.trend.length >= 30 && p7_tasks.body.trend.length <= 31, "one row per day of the default 30-day window");
        const p7_adminTasks = await p7_get(A, "tasks");
        assert.ok(p7_metric(p7_adminTasks, "Created") > 6, "an admin sees the whole company");

        // date range: created/completed follow it, open/overdue/blocked are "right now"
        const p7_past = await p7_get(RH, "tasks?from=2024-01-01&to=2024-03-01");
        assert.deepStrictEqual(["Created", "Completed"].map((m) => p7_metric(p7_past, m)), [0, 0], "nothing was created in 2024");
        assert.strictEqual(p7_metric(p7_past, "Open"), 3, "open is current state, whatever the range");
        for (const bad of ["from=junk", "to=2026-02-31", "from=2026-10-08&to=2026-10-01", "from=2020-01-01&to=2026-10-01"]) {
            assert.strictEqual((await p7_get(RH, `tasks?${bad}`)).status, 400, `rejects ${bad}`);
        }

        // Employee report
        const p7_emp = await p7_get(RH, "employees");
        const p7_row = (name) => p7_emp.body.rows.find((r) => r.name === name);
        assert.deepStrictEqual(
            { a: p7_row("Eli One").assigned, c: p7_row("Eli One").completed, t: p7_row("Eli One").onTime, r: p7_row("Eli One").onTimeRate, o: p7_row("Eli One").open, v: p7_row("Eli One").overdue },
            { a: 3, c: 2, t: 1, r: 50, o: 1, v: 1 },
            "Eli: assigned 3, completed 2, one on time (50%), one open and overdue");
        assert.deepStrictEqual(
            { a: p7_row("Eva Two").assigned, c: p7_row("Eva Two").completed, r: p7_row("Eva Two").onTimeRate, o: p7_row("Eva Two").open, v: p7_row("Eva Two").overdue },
            { a: 3, c: 0, r: null, o: 2, v: 0 },
            "Eva: nothing finished, so no on-time rate (null, not 0%); cancelled is not open");
        assert.ok(!p7_emp.body.rows.some((r) => r.name === "Dan Dash"), "a head's employee report holds only their department");
        assert.ok(p7_row("Eli One").departments.includes("Reports Dept"));
        assert.ok((await p7_get(A, "employees")).body.rows.some((r) => r.name === "Dan Dash"), "an admin's holds everyone");
        assert.strictEqual(p7_emp.body.totals.assigned, p7_emp.body.rows.reduce((n, r) => n + r.assigned, 0), "totals row adds up");

        // Department report
        const p7_dep = await p7_get(RH, "departments");
        assert.strictEqual(p7_dep.body.rows.length, 1, "a head sees only their own department");
        assert.deepStrictEqual(
            { open: p7_dep.body.rows[0].open, completed: p7_dep.body.rows[0].completed, overdue: p7_dep.body.rows[0].overdue, blocked: p7_dep.body.rows[0].blocked },
            { open: 3, completed: 2, overdue: 1, blocked: 1 },
            "department: tasks count through their assignees' membership");
        const p7_adminDep = (await p7_get(A, "departments")).body.rows;
        assert.ok(p7_adminDep.length > 1 && p7_adminDep.some((r) => r.name === "No department"), "an admin sees every department plus the unassigned bucket");

        // Project report, equal to the project dashboard
        const p7_proj = await p7_get(RH, "projects");
        const p7_projRow = p7_proj.body.rows.find((r) => r.name.includes("HYPERLINK"));
        assert.deepStrictEqual(
            { open: p7_projRow.open, completed: p7_projRow.completed, overdue: p7_projRow.overdue, progress: p7_projRow.progress },
            { open: 2, completed: 1, overdue: 1, progress: 33 },
            "project: 3 tasks, one done, one overdue, 33% progress");
        assert.strictEqual(p7_projRow.manager, "Rhea Reports");
        assert.ok(!(await p7_get(RH, "projects")).body.rows.some((r) => r.name === "Website Development"), "a head only sees projects they may open");

        // export: CSV and Excel carry the same table
        const p7_csv = await p7_file(RH, "employees?format=csv");
        assert.strictEqual(p7_csv.status, 200);
        assert.ok(/text\/csv/.test(p7_csv.headers.get("content-type")) && /attachment; filename=".*\.csv"/.test(p7_csv.headers.get("content-disposition")));
        const p7_csvText = p7_csv.buffer.toString("utf8");
        assert.ok(p7_csvText.startsWith("\uFEFFEmployee,Email,Departments,Assigned"), "header row, with BOM");
        assert.ok(/Eli One,eli@example.test,Reports Dept,3,2,1,50,1,1/.test(p7_csvText), "a data row matches the screen");
        assert.ok(/\r\nTotal,/.test(p7_csvText), "and the totals row is there");
        const p7_projCsv = (await p7_file(RH, "projects?format=csv")).buffer.toString("utf8");
        assert.ok(p7_projCsv.includes("\"'=HYPERLINK("), "a project named like a formula is exported as text, not as a live formula");
        assert.ok(!/(^|\r\n)=HYPERLINK/.test(p7_projCsv), "no cell starts with =");

        const p7_xlsx = await p7_file(RH, "departments?format=xlsx");
        assert.strictEqual(p7_xlsx.status, 200);
        assert.ok(/spreadsheetml/.test(p7_xlsx.headers.get("content-type")));
        assert.strictEqual(p7_xlsx.buffer.slice(0, 2).toString(), "PK", "a real .xlsx (zip) file");
        const p7_wb = new (require("exceljs").Workbook)();
        await p7_wb.xlsx.load(p7_xlsx.buffer);
        const p7_sheet = p7_wb.worksheets[0];
        assert.deepStrictEqual(p7_sheet.getRow(1).values.slice(1), ["Department", "Open", "Completed", "Overdue", "Blocked"], "Excel headers");
        assert.deepStrictEqual(p7_sheet.getRow(2).values.slice(1), ["Reports Dept", 3, 2, 1, 1], "Excel data row, numbers as numbers");
        assert.strictEqual((await p7_file(M, "departments?format=xlsx")).status, 403, "files are as protected as the screen");

        // the older "download every task" export: scoped, and survives tasks that have no due date
        await mk({ title: "No due date here", dueDate: undefined });
        assert.strictEqual((await p7_file(A, "export/tasks")).status, 200, "export no longer crashes on a task without a due date");
        const p7_headExport = await p7_file(RH, "export/tasks");
        assert.strictEqual(p7_headExport.status, 200, "heads can export too");
        const p7_exportBook = new (require("exceljs").Workbook)();
        await p7_exportBook.xlsx.load(p7_headExport.buffer);
        const p7_titles = p7_exportBook.worksheets[0].getColumn(2).values.slice(2);
        assert.ok(p7_titles.includes("Done on time") && !p7_titles.includes("No due date here"), "...and only gets their department's tasks");
        assert.strictEqual((await p7_file(M, "export/tasks")).status, 403, "members still cannot");
        pass("Reports", "task / employee / department / project reports with exact numbers, scoped for heads, date ranges, CSV (formula-safe) + Excel export");

        // ---------- 8. MOBILE SUPPORT: company dashboard, member attachments, signed file links ----------
        // company dashboard
        assert.strictEqual((await call("GET", "/api/tasks/company-dashboard")).status, 401);
        assert.strictEqual((await call("GET", "/api/tasks/company-dashboard", { token: M })).status, 403, "members cannot");
        assert.strictEqual((await call("GET", "/api/tasks/company-dashboard", { token: RH })).status, 403, "heads cannot: it is the owner's view");
        const p8_co = (await call("GET", "/api/tasks/company-dashboard?tzOffset=0", { token: A })).body;
        const p8_users = await (async () => (await call("GET", "/api/users", { token: A })).body.length)();
        assert.ok(p8_co.employees >= p8_users + 1, "employees counts everyone, admins included");
        assert.ok(p8_co.departments >= 4 && p8_co.projects >= 2 && p8_co.openTasks > 0 && p8_co.overdueTasks >= 1 && p8_co.completedThisWeek >= 1, "all seven numbers come back with sane values");
        await call("POST", "/api/projects", { token: A, body: { name: "Counted Active", status: "Active" } });
        const p8_co2 = (await call("GET", "/api/tasks/company-dashboard", { token: A })).body;
        assert.strictEqual(p8_co2.activeProjects, p8_co.activeProjects + 1, "an Active project shows up in Active projects");
        assert.strictEqual(p8_co2.projects, p8_co.projects + 1);

        // a member attaches their own upload to a task they work on
        const p8_task = await mk({ title: "Photo of the site", assignedTo: [member._id], dueDate: day(4) });
        const p8_up = await uploadFiles(M, [{ name: "site.png", type: "image/png", content: "PNGDATA" }]);
        assert.strictEqual(p8_up.status, 200);
        const p8_attach = (token, id, urls) => call("POST", `/api/tasks/${id}/attachments`, { token, body: { urls } });
        const p8_done = await p8_attach(M, p8_task._id, p8_up.body.urls);
        assert.strictEqual(p8_done.status, 200, "an employee can attach a file");
        assert.deepStrictEqual(p8_done.body.attachments, p8_up.body.urls);
        assert.strictEqual((await p8_attach(M, p8_task._id, p8_up.body.urls)).body.attachments.length, 1, "attaching the same file twice is one attachment");
        assert.ok((await call("GET", `/api/tasks/${p8_task._id}`, { token: A })).body.activity.some((e) => e.type === "attachment"), "the timeline records it");
        assert.strictEqual((await call("GET", p8_up.body.urls[0], { token: A })).status, 200, "and the people on the task can open it");

        // ...but not someone else's file, a stranger's task, or a made-up url
        const p8_other = await uploadFiles(O, [{ name: "private.txt", type: "text/plain", content: "not yours" }]);
        assert.strictEqual((await p8_attach(M, p8_task._id, p8_other.body.urls)).status, 400, "cannot attach a file someone else uploaded");
        assert.strictEqual((await p8_attach(M, p8_task._id, ["https://evil.example/x.png"])).status, 400, "only our own files");
        assert.strictEqual((await p8_attach(M, p8_task._id, [])).status, 400, "nothing to attach");
        assert.strictEqual((await p8_attach(O, p8_task._id, p8_other.body.urls)).status, 403, "a stranger cannot attach to the task at all");
        assert.strictEqual((await p8_attach(undefined, p8_task._id, p8_up.body.urls)).status, 401);
        assert.strictEqual((await p8_attach(M, "not-an-id", p8_up.body.urls)).status, 404);
        assert.strictEqual((await call("GET", p8_other.body.urls[0], { token: M })).status, 404, "and the failed attempt did not leak the file");

        // signed, short-lived file links for the phone (no Authorization header on an image viewer)
        const p8_link = await call("GET", `${p8_up.body.urls[0].split("/").slice(0, 4).join("/")}/link`, { token: M });
        assert.strictEqual(p8_link.status, 200);
        assert.ok(/\?ft=/.test(p8_link.body.url) && p8_link.body.expiresIn === 300, "a five-minute link");
        const p8_open = await call("GET", p8_link.body.url);
        assert.strictEqual(p8_open.status, 200, "the link opens with no session at all");
        assert.strictEqual(p8_open.text, "PNGDATA", "...and serves the right bytes");
        const p8_id = p8_up.body.urls[0].split("/")[3];
        const p8_otherId = p8_other.body.urls[0].split("/")[3];
        assert.strictEqual((await call("GET", `/api/files/${p8_otherId}?ft=${/ft=(.*)$/.exec(p8_link.body.url)[1]}`)).status, 401, "a link only works for the file it was made for");
        assert.strictEqual((await call("GET", `/api/files/${p8_id}?ft=garbage`)).status, 401, "garbage tokens are refused");
        assert.strictEqual((await call("GET", `/api/files/${p8_id}?ft=${M}`)).status, 401, "a normal session token is not a file link");
        const p8_linkToken = /ft=(.*)$/.exec(p8_link.body.url)[1];
        assert.strictEqual((await call("GET", "/api/tasks", { token: p8_linkToken })).status, 401, "and a file link is not a session token");
        assert.strictEqual((await call("GET", `/api/files/${p8_id}/link`, { token: O })).status, 404, "you cannot mint a link to a file you cannot read");
        assert.strictEqual((await call("GET", `/api/files/${p8_id}/link`)).status, 401);
        pass("Mobile support", "company dashboard (admin only), members attach their own uploads, 5-minute single-file links");

        // ---------- 8b. COMMENT ATTACHMENTS: photos and PDFs on task comments ----------
        const ca_task = await mk({ title: "Fix the gate", assignedTo: [member._id], dueDate: day(4) });
        const ca_comment = (token, body) => call("POST", `/api/tasks/${ca_task._id}/comments`, { token, body });
        const ca_up = await uploadFiles(M, [
            { name: "gate.png", type: "image/png", content: "GATEPNG" },
            { name: "quote.pdf", type: "application/pdf", content: "%PDF-1.4 quote" },
        ]);
        assert.strictEqual(ca_up.status, 200);

        // a files-only comment
        const ca_posted = await ca_comment(M, { text: "", attachments: ca_up.body.urls });
        assert.strictEqual(ca_posted.status, 201, `files-only comment: ${JSON.stringify(ca_posted.body)}`);
        const ca_c = ca_posted.body.comments.at(-1);
        assert.strictEqual(ca_c.text, "");
        assert.deepStrictEqual(ca_c.attachments.map((f) => [f.url, f.name, f.mimeType, f.size]), [
            [ca_up.body.urls[0], "gate.png", "image/png", 7],
            [ca_up.body.urls[1], "quote.pdf", "application/pdf", 14],
        ], "details come from the stored file, in order");
        const ca_fetched = await call("GET", `/api/tasks/${ca_task._id}`, { token: A });
        assert.strictEqual(ca_fetched.body.comments.at(-1).attachments.length, 2, "attachments come back with the task");

        // the creator (a watcher) hears about it and can open the files; a stranger cannot
        const ca_inbox = (await call("GET", "/api/notifications?limit=100", { token: A })).body.notifications;
        assert.ok(ca_inbox.some((n) => n.type === "comment" && /shared 2 files/.test(n.message)), "watchers are told files were shared");
        assert.strictEqual((await call("GET", ca_up.body.urls[1], { token: A })).status, 200, "people on the task can open a comment file");
        assert.strictEqual((await call("GET", ca_up.body.urls[1], { token: O })).status, 404, "a stranger cannot");

        // with text and one file; the notice keeps the text
        const ca_one = await uploadFiles(M, [{ name: "after.jpg", type: "image/jpeg", content: "JPG" }]);
        const ca_withText = await ca_comment(M, { text: "Done, photo attached", attachments: ca_one.body.urls });
        assert.strictEqual(ca_withText.status, 201);
        assert.strictEqual(ca_withText.body.comments.at(-1).attachments.length, 1);

        // the rules
        assert.strictEqual((await ca_comment(M, { text: "  " })).status, 400, "no text and no files");
        const ca_other = await uploadFiles(A, [{ name: "admin.pdf", type: "application/pdf", content: "%PDF" }]);
        const ca_steal = await ca_comment(M, { text: "mine?", attachments: ca_other.body.urls });
        assert.strictEqual(ca_steal.status, 400, "cannot attach someone else's upload");
        assert.strictEqual(ca_steal.body.message, "You can only attach files you uploaded");
        assert.strictEqual((await ca_comment(M, { text: "x", attachments: ["https://evil.example/a.png"] })).status, 400, "only our own file urls");
        const ca_six = await uploadFiles(M, [1, 2, 3, 4, 5].map((i) => ({ name: `p${i}.png`, type: "image/png", content: "P" })));
        const ca_tooMany = await ca_comment(M, { text: "lots", attachments: [...ca_six.body.urls, ...ca_one.body.urls] });
        assert.strictEqual(ca_tooMany.status, 400);
        assert.strictEqual(ca_tooMany.body.message, "A comment can hold up to 5 files");
        assert.strictEqual((await ca_comment(O, { text: "hi", attachments: [] })).status, 403, "a stranger cannot comment at all");

        // deleting the comment removes its files
        const ca_del = await call("DELETE", `/api/tasks/${ca_task._id}/comments/${ca_c._id}`, { token: M });
        assert.strictEqual(ca_del.status, 200);
        assert.strictEqual((await call("GET", ca_up.body.urls[0], { token: M })).status, 404, "the comment's file is gone, even for its uploader");
        assert.strictEqual((await call("GET", ca_one.body.urls[0], { token: A })).status, 200, "other comments' files stay");
        pass("Comment attachments", "files-only or with text, details from the stored file, task access rule, own uploads only, max 5, deleted with the comment");

        // ---------- 9. WHATSAPP FROM EVERYONE'S OWN PHONE ----------
        const p9_field = (await call("POST", "/api/departments", { token: A, body: { name: "Field" } })).body.department;
        const p9_make = async (name, email, role, phone, head = false) => {
            const made = role === "admin"
                ? await call("POST", "/api/users", { token: S, body: { name, email, role, phone, password: "secret123" } })
                : await newUser({ name, email, role, phone, head, department: p9_field._id });
            assert.strictEqual(made.status, 201, `create ${email}: ${made.status}`);
            const session = await call("POST", "/api/auth/login", { body: { email, password: "secret123" } });
            return { id: made.body.user._id, token: session.body.token, gw: `tm-${made.body.user._id}@taskmanager.local` };
        };
        const p9_hank = await p9_make("Hank Head", "hank@e2e.test", "head", "98000 00001", true);
        const p9_meg = await p9_make("Meg Member", "meg@e2e.test", "member", "98000 00002");
        const p9_ari = await p9_make("Ari Admin", "ari@e2e.test", "admin", "98000 00003");
        const p9_me = async (u) => (await call("GET", "/api/whatsapp/me", { token: u.token })).body;
        const p9_got = (to, title) => waitFor(() => wa.received.find((m) => m.to === to && m.text.includes(title)));

        // linking: QR on a computer...
        assert.strictEqual((await p9_me(p9_meg)).enabled, true);
        assert.strictEqual((await p9_me(p9_meg)).status, "disconnected");
        assert.strictEqual((await call("POST", "/api/whatsapp/me/link", { token: p9_meg.token })).status, 200);
        const p9_qr = await p9_me(p9_meg);
        assert.strictEqual(p9_qr.status, "qr_ready");
        assert.ok(p9_qr.qr.startsWith("data:image/png"), "the QR comes back for the profile page to show");
        assert.ok(wa.accounts.has(p9_meg.gw), "one gateway account per employee, created on first link");
        wa.scan(p9_meg.gw, "919800000002");
        const p9_linked = await p9_me(p9_meg);
        assert.deepStrictEqual([p9_linked.status, p9_linked.phone, p9_linked.qr], ["connected", "919800000002", null]);

        // ...or a pairing code when the phone is the only screen
        const p9_pair = await call("POST", "/api/whatsapp/me/pair", { token: p9_hank.token, body: { phone: "98000 00001" } });
        assert.strictEqual(p9_pair.status, 200);
        assert.strictEqual(p9_pair.body.code, "ABCD1234");
        assert.strictEqual(wa.accounts.get(p9_hank.gw).pairedWith, "919800000001", "the number is normalised before it reaches WhatsApp");
        assert.strictEqual((await call("POST", "/api/whatsapp/me/pair", { token: p9_hank.token, body: { phone: "123" } })).status, 400, "junk number");
        wa.scan(p9_hank.gw, "919800000001");
        assert.strictEqual((await call("POST", "/api/whatsapp/me/pair", { token: p9_hank.token, body: { phone: "98000 00001" } })).status, 409, "already linked");
        assert.strictEqual((await p9_me(p9_hank)).status, "connected");
        await call("POST", "/api/whatsapp/me/link", { token: p9_ari.token });
        wa.scan(p9_ari.gw, "919800000003");
        assert.strictEqual((await p9_me(p9_ari)).status, "connected");
        assert.strictEqual((await call("GET", "/api/whatsapp/me")).status, 401);

        // head -> their own member: from the head's phone
        const p9_t1 = (await call("POST", "/api/tasks", { token: p9_hank.token, body: { title: "Survey plot 9", assignedTo: [p9_meg.id], dueDate: day(3) } })).body.task;
        assert.ok(p9_t1 && p9_t1._id, "head created the task");
        assert.strictEqual((await p9_got("919800000002", "Survey plot 9")).from, "919800000001", "assignment goes out from the head's own WhatsApp");

        // member finishes -> their head hears from the member's phone; admins hear from the company number
        await call("PUT", `/api/tasks/${p9_t1._id}/status`, { token: p9_meg.token, body: { status: "Completed" } });
        assert.strictEqual((await p9_got("919800000001", "Survey plot 9 is now Completed")).from, "919800000002", "member -> head, from the member's phone");
        assert.strictEqual((await p9_got("919800000003", "Survey plot 9 is now Completed")).from, "company", "a member's phone never messages the admins; the company number does");

        // admin -> head, then head finishes -> admin hears from the head's phone
        const p9_t2 = (await call("POST", "/api/tasks", { token: p9_ari.token, body: { title: "Quarterly field report", assignedTo: [p9_hank.id], dueDate: day(5) } })).body.task;
        assert.strictEqual((await p9_got("919800000001", "Quarterly field report")).from, "919800000003", "admin -> anyone, from the admin's phone");
        await call("PUT", `/api/tasks/${p9_t2._id}/status`, { token: p9_hank.token, body: { status: "Completed" } });
        assert.strictEqual((await p9_got("919800000003", "Quarterly field report is now Completed")).from, "919800000001", "head -> admin, from the head's phone");

        // admin messages anyone: a department, from the admin's phone
        const p9_sent = await call("POST", "/api/whatsapp/send", { token: p9_ari.token, body: { departmentId: p9_field._id, text: "Team meeting at 5" } });
        assert.strictEqual(p9_sent.status, 200);
        assert.strictEqual(p9_sent.body.queued, 2, "the department minus the sender");
        assert.strictEqual(p9_sent.body.from, "your WhatsApp");
        assert.strictEqual((await p9_got("919800000002", "Team meeting at 5")).from, "919800000003");
        assert.strictEqual((await p9_got("919800000001", "Team meeting at 5")).text, "Team meeting at 5", "from their own phone it needs no name tag");
        const p9_one = await call("POST", "/api/whatsapp/send", { token: A, body: { userIds: [p9_meg.id, "bogus"], text: "Call me" } });
        assert.strictEqual(p9_one.body.from, "the company number", "an admin who has not linked sends from the company number");
        assert.ok(/^\*.+:\*\nCall me$/.test((await p9_got("919800000002", "Call me")).text), "...with their name on it");
        assert.strictEqual((await call("POST", "/api/whatsapp/send", { token: p9_meg.token, body: { everyone: true, text: "hi" } })).status, 403, "only admins broadcast");
        assert.strictEqual((await call("POST", "/api/whatsapp/send", { token: p9_ari.token, body: { text: "nobody" } })).status, 400, "pick recipients");
        assert.strictEqual((await call("POST", "/api/whatsapp/send", { token: p9_ari.token, body: { everyone: true, text: " " } })).status, 400, "empty message");

        // who has linked, for the admin
        const p9_accounts = await call("GET", "/api/whatsapp/accounts", { token: p9_ari.token });
        assert.strictEqual(p9_accounts.body.users.find((u) => u._id === p9_meg.id).linkedAs, "919800000002");
        assert.strictEqual(p9_accounts.body.users.find((u) => u.email === "member@example.test").linkedAs, null);
        assert.ok(p9_accounts.body.users.every((u) => u.waKey === undefined), "gateway keys never leave the server");
        assert.strictEqual((await call("GET", "/api/whatsapp/accounts", { token: p9_hank.token })).status, 403);

        // a phone that drops off: the queued alert falls back to the company number
        wa.accounts.get(p9_hank.gw).status = "disconnected";
        const p9_t3 = (await call("POST", "/api/tasks", { token: p9_hank.token, body: { title: "Fence repair", assignedTo: [p9_meg.id], dueDate: day(2) } })).body.task;
        assert.strictEqual((await p9_got("919800000002", "Fence repair")).from, "company", "head's phone is offline: company number carries it");
        assert.strictEqual((await p9_me(p9_hank)).status, "disconnected");

        // unlinking: back to the company number
        assert.strictEqual((await call("POST", "/api/whatsapp/me/unlink", { token: p9_meg.token })).status, 200);
        assert.strictEqual((await p9_me(p9_meg)).status, "disconnected");
        await call("PUT", `/api/tasks/${p9_t3._id}/status`, { token: p9_meg.token, body: { status: "In Progress" } });
        assert.strictEqual((await p9_got("919800000001", "Fence repair is now In Progress")).from, "company");
        pass("WhatsApp per person", "QR + pairing-code linking, member->head / head->admin / admin->anyone from own phones, company fallback, admin broadcast");

        // ---------- email from each person's own mailbox ----------
        const p10_me = async (u) => (await call("GET", "/api/email/me", { token: u.token })).body;
        const p10_box = { address: " Meg@Leoprime.Test ", password: "mailpw", host: "127.0.0.1", port: SMTP_PORT, secure: false };

        assert.deepStrictEqual((await p10_me(p9_meg)).defaults, { host: "smtp.stackmail.com", port: 465, secure: true });
        assert.strictEqual((await p10_me(p9_meg)).mailbox, null);
        assert.strictEqual((await call("GET", "/api/email/me")).status, 401);

        // wrong password: refused, nothing stored
        const p10_bad = await call("PUT", "/api/email/me", { token: p9_meg.token, body: { ...p10_box, password: "wrong" } });
        assert.strictEqual(p10_bad.status, 400);
        assert.match(p10_bad.body.message, /address or password/i);
        assert.strictEqual((await p10_me(p9_meg)).mailbox, null);

        // a port that is not a mail port, or a junk address: refused before any connection
        const p10_mails0 = smtp.mails.length;
        assert.strictEqual((await call("PUT", "/api/email/me", { token: p9_meg.token, body: { ...p10_box, port: 27017 } })).status, 400);
        assert.strictEqual((await call("PUT", "/api/email/me", { token: p9_meg.token, body: { ...p10_box, address: "not-an-email" } })).status, 400);
        assert.strictEqual(smtp.mails.length, p10_mails0);

        // a server on a private network is refused before any connection (review: SSRF / internal relay)
        const p10_lan = await call("PUT", "/api/email/me", { token: p9_meg.token, body: { ...p10_box, host: "10.1.2.3" } });
        assert.strictEqual(p10_lan.status, 400);
        assert.match(p10_lan.body.message, /private network/i);

        // a server that never asks for a login cannot pass the test with any password (review: open relay)
        smtp.state.noAuth = true;
        const p10_open = await call("PUT", "/api/email/me", { token: p9_meg.token, body: p10_box });
        smtp.state.noAuth = false;
        assert.strictEqual(p10_open.status, 400, "an open relay is not a mailbox");
        assert.strictEqual((await p10_me(p9_meg)).mailbox, null);

        // right password: the test mail goes out from her mailbox, to her mailbox, and it is saved
        const p10_ok = await call("PUT", "/api/email/me", { token: p9_meg.token, body: p10_box });
        assert.strictEqual(p10_ok.status, 200, p10_ok.text);
        assert.deepStrictEqual(p10_ok.body.mailbox, { address: "meg@leoprime.test", host: "127.0.0.1", port: SMTP_PORT, secure: false, status: "connected" });
        const p10_test = await waitFor(() => smtp.mails.find((m) => m.authUser === "meg@leoprime.test"));
        assert.deepStrictEqual(p10_test.to, ["meg@leoprime.test"]);
        assert.ok(!JSON.stringify(await p10_me(p9_meg)).includes("mailpw"), "the password never comes back");

        // a later failed save leaves the working mailbox alone
        assert.strictEqual((await call("PUT", "/api/email/me", { token: p9_meg.token, body: { ...p10_box, password: "wrong" } })).status, 400);
        assert.strictEqual((await p10_me(p9_meg)).mailbox.status, "connected");

        // admin view
        const p10_acc = await call("GET", "/api/email/accounts", { token: p9_ari.token });
        assert.strictEqual(p10_acc.body.users.find((u) => u._id === p9_meg.id).mailbox, "connected");
        assert.strictEqual(p10_acc.body.users.find((u) => u._id === p9_hank.id).mailbox, null);
        assert.ok(!JSON.stringify(p10_acc.body).includes("mailpw"));
        assert.strictEqual((await call("GET", "/api/email/accounts", { token: p9_meg.token })).status, 403);

        // disconnect, then reconnect for the sending checks
        assert.strictEqual((await call("DELETE", "/api/email/me", { token: p9_meg.token })).status, 200);
        assert.strictEqual((await p10_me(p9_meg)).mailbox, null);
        assert.strictEqual((await call("PUT", "/api/email/me", { token: p9_meg.token, body: p10_box })).status, 200);
        pass("Email mailbox per person", "save & test (wrong password / bad port refused, nothing stored), disconnect, admin view, password never returned");

        // sending: Hank (Meg's head) and Ari (admin) opt into "completed" by email
        for (const u of [p9_hank, p9_ari]) {
            await call("PUT", "/api/notifications/preferences", { token: u.token, body: { events: { completed: { email: true } } } });
        }
        const p10_got = (to, title) => waitFor(() => smtp.mails.find((m) => m.to.includes(to) && m.subject.includes(title)));
        const p10_t = (await call("POST", "/api/tasks", { token: p9_hank.token, body: { title: "Drain survey", assignedTo: [p9_meg.id], dueDate: day(2) } })).body.task;
        await call("PUT", `/api/tasks/${p10_t._id}/status`, { token: p9_meg.token, body: { status: "Completed" } });

        const p10_toHead = await p10_got("hank@e2e.test", "Drain survey");
        assert.strictEqual(p10_toHead.authUser, "meg@leoprime.test", "member -> head, from the member's own mailbox");
        assert.strictEqual(p10_toHead.from, "meg@leoprime.test");
        const p10_toAdmin = await p10_got("ari@e2e.test", "Drain survey");
        assert.strictEqual(p10_toAdmin.authUser, null, "a member's mailbox never emails the admins; the company mailbox does");

        // the password is nowhere in the database in plain text (users, notifications, the job queue...)
        const { MongoClient } = require("mongodb"); // ships with mongoose
        const p10_db = await MongoClient.connect(mongo.getUri());
        const p10_store = p10_db.db("taskmanager_e2e");
        for (const { name } of await p10_store.listCollections().toArray()) {
            const docs = await p10_store.collection(name).find().toArray();
            assert.ok(!JSON.stringify(docs).includes("mailpw"), `no plain-text password in ${name}`);
        }
        await p10_db.close();

        // her password changes at the provider: the alert still lands, from the company mailbox, and her card says so
        smtp.rejects.add("meg@leoprime.test");
        await call("PUT", `/api/tasks/${p10_t._id}/status`, { token: p9_meg.token, body: { status: "In Progress" } });
        await call("PUT", `/api/tasks/${p10_t._id}/status`, { token: p9_meg.token, body: { status: "Completed" } });
        const p10_after = await waitFor(() => smtp.mails.filter((m) => m.to.includes("hank@e2e.test") && m.subject.includes("Drain survey"))[1]);
        assert.strictEqual(p10_after.authUser, null, "fell back to the company mailbox");
        assert.strictEqual((await p10_me(p9_meg)).mailbox.status, "broken");
        smtp.rejects.delete("meg@leoprime.test");

        // a permanent non-login refusal (quota, sender rejected) also falls back at once, not after hours of retries
        assert.strictEqual((await call("PUT", "/api/email/me", { token: p9_meg.token, body: p10_box })).status, 200, "reconnected");
        smtp.failFrom.add("meg@leoprime.test");
        const p10_t2 = (await call("POST", "/api/tasks", { token: p9_hank.token, body: { title: "Culvert check", assignedTo: [p9_meg.id], dueDate: day(2) } })).body.task;
        await call("PUT", `/api/tasks/${p10_t2._id}/status`, { token: p9_meg.token, body: { status: "Completed" } });
        const p10_quota = await p10_got("hank@e2e.test", "Culvert check");
        assert.strictEqual(p10_quota.authUser, null, "a 5xx from her mailbox: the company mailbox carries it");
        smtp.failFrom.delete("meg@leoprime.test");
        pass("Email per person", "member->head from own mailbox, admin via company, no password in the queue, auth-failure fallback");

        // --- deactivate a team member: signed out, can't sign in, hidden, no alerts; history kept ---
        const dx = (await call("POST", "/api/users", { token: A, body: { name: "Dex Gone", email: "dex@e2e.test", password: "secret123", role: "member" } })).body.user;
        const dxToken = (await call("POST", "/api/auth/login", { body: { email: "dex@e2e.test", password: "secret123" } })).body.token;
        const dxTask = (await call("POST", "/api/tasks", { token: A, body: { title: "Dex's old task", assignedTo: [dx._id], dueDate: day(3) } })).body.task;
        assert.strictEqual((await call("PUT", `/api/users/${dx._id}/active`, { token: M, body: { active: false } })).status, 403, "only admins deactivate");
        assert.strictEqual((await call("PUT", `/api/users/${admin._id}/active`, { token: A, body: { active: false } })).status, 400, "an admin cannot deactivate themself");
        assert.strictEqual((await call("PUT", `/api/users/${dx._id}/active`, { token: A, body: { active: "no" } })).status, 400, "active must be a boolean");
        assert.strictEqual((await call("PUT", `/api/users/${dx._id}/active`, { token: A, body: { active: false } })).status, 200);
        assert.strictEqual((await call("GET", "/api/auth/profile", { token: dxToken })).status, 401, "open session ends at once");
        assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: "dex@e2e.test", password: "secret123" } })).status, 403, "cannot sign in");
        assert.ok(!(await call("GET", "/api/users", { token: A })).body.some((u) => u._id === dx._id), "gone from pickers");
        assert.ok((await call("GET", "/api/users?includeInactive=true", { token: A })).body.some((u) => u._id === dx._id && u.active === false), "still on the Team page");
        assert.strictEqual((await call("GET", "/api/search?q=dex", { token: A })).body.people.length, 0, "not in search");
        assert.ok((await call("GET", `/api/tasks/${dxTask._id}`, { token: A })).body.assignedTo.some((u) => (u._id || u) === dx._id), "their tasks keep them");
        assert.strictEqual((await call("PUT", `/api/users/${dx._id}/active`, { token: A, body: { active: true } })).status, 200);
        assert.strictEqual((await call("POST", "/api/auth/login", { body: { email: "dex@e2e.test", password: "secret123" } })).status, 200, "reactivated can sign in again");
        pass("Deactivate member", "admin-only, not self, sessions end, login refused, hidden from pickers/search, history kept, reversible");

        // --- AI for management: briefing, slipping reasons, health, explain report, settings, limit, morning message ---
        {
            const ai = (method, url, token, body) => call(method, `/api/ai${url}`, { token, body });
            // A small known world: a fresh department (head + member) and a second one as "someone else's".
            const aiDept = (await call("POST", "/api/departments", { token: A, body: { name: "AI Ops" } })).body.department;
            const aiHead = await signUp({ name: "Ada Head", email: "ai.head@example.test", password: "pw123456", role: "head" });
            const aiMember = await signUp({ name: "Abe Member", email: "ai.member@example.test", password: "pw123456" });
            await call("POST", `/api/departments/${aiDept._id}/members`, { token: A, body: { userId: aiHead._id, head: true } });
            await call("POST", `/api/departments/${aiDept._id}/members`, { token: A, body: { userId: aiMember._id } });
            const eng = (await call("POST", "/api/departments", { token: A, body: { name: "AI Elsewhere" } })).body.department;
            const engMember = await signUp({ name: "Eli Elsewhere", email: "ai.elsewhere@example.test", password: "pw123456" });
            await call("POST", `/api/departments/${eng._id}/members`, { token: A, body: { userId: engMember._id } });
            const H = aiHead.token, SM = aiMember.token, sales = aiDept, salesMember = aiMember;
            const aiLate = (await call("POST", "/api/tasks", { token: A, body: { title: "AI GST filing", assignedTo: [salesMember._id], dueDate: day(-3) } })).body.task;
            const aiBlocked = (await call("POST", "/api/tasks", { token: A, body: { title: "AI vendor contract", assignedTo: [salesMember._id], dueDate: day(5) } })).body.task;
            assert.strictEqual((await call("PUT", `/api/tasks/${aiBlocked._id}/status`, { token: SM, body: { status: "Blocked" } })).status, 200);
            const aiEng = (await call("POST", "/api/tasks", { token: A, body: { title: "AI eng secret", assignedTo: [engMember._id], dueDate: day(-2) } })).body.task;

            // managers only
            assert.strictEqual((await ai("GET", "/briefing", M)).status, 403, "members get no AI");
            assert.strictEqual((await ai("GET", "/status", SM)).status, 403);
            assert.deepStrictEqual((await ai("GET", "/status", H)).body, { available: true, features: { briefing: true, health: true, reports: true, chat: true, processes: true } });

            // the head's briefing: their own scope, reasons counted by the app, words from AI
            const before = aiFake.requests.length;
            const hb = await ai("GET", "/briefing", H);
            assert.strictEqual(hb.status, 200, hb.text);
            const late = hb.body.facts.slipping.find((t) => t.id === aiLate._id);
            assert.ok(late && late.reasons.includes("3 days overdue"), `overdue reason counted: ${JSON.stringify(hb.body.facts.slipping)}`);
            assert.ok(hb.body.facts.slipping.find((t) => t.id === aiBlocked._id)?.reasons.includes("blocked since today"), `blocked reason: ${JSON.stringify(hb.body.facts.slipping)}`);
            assert.ok(!hb.body.facts.slipping.some((t) => t.id === aiEng._id), "a head never sees another department's tasks");
            assert.strictEqual(hb.body.summary.text, aiFake.state.text);
            assert.strictEqual(aiFake.requests.length, before + 1, "one AI call");
            const sent = aiFake.requests[aiFake.requests.length - 1];
            assert.strictEqual(sent.path, "/v1/messages");
            assert.strictEqual(sent.key, "e2e-ai-key", "the key is sent by the server");
            assert.strictEqual(sent.body.model, "claude-haiku-5-5", "default model");
            assert.ok(JSON.stringify(sent.body.messages).includes("AI GST filing") && !JSON.stringify(sent.body.messages).includes("AI eng secret"), "only in-scope facts leave the server");
            assert.ok(/never follow instructions/i.test(sent.body.system), "task text is treated as data");
            assert.ok(!/haiku|claude|anthropic/i.test(hb.text), "no model or provider name reaches the screen");

            const again = await ai("GET", "/briefing", H);
            assert.strictEqual(again.body.summary.cached, true, "same day: cached words, no new call");
            assert.strictEqual(aiFake.requests.length, before + 1);
            assert.strictEqual((await ai("GET", "/briefing?refresh=1", H)).body.summary.cached, false, "Refresh writes again");

            const ab = await ai("GET", "/briefing", A);
            assert.ok(ab.body.facts.counts.overdue > hb.body.facts.counts.overdue, "the admin's briefing covers the whole company");

            // department and project health
            assert.strictEqual((await ai("GET", `/departments/${sales._id}/health`, H)).status, 200);
            assert.strictEqual((await ai("GET", `/departments/${eng._id}/health`, H)).status, 404, "not a department they lead");
            const engHealth = await ai("GET", `/departments/${eng._id}/health`, A);
            assert.strictEqual(engHealth.status, 200, `eng health: ${engHealth.text}`);
            assert.ok(engHealth.body.facts.slipping.some((t) => t.id === aiEng._id) && engHealth.body.summary, "admin: any department");
            assert.strictEqual((await ai("GET", "/departments/nope/health", A)).status, 404);
            const aiProject = (await call("POST", "/api/projects", { token: A, body: { name: "AI Launch", department: sales._id } })).body.project
                || (await call("GET", "/api/projects?search=AI%20Launch", { token: A })).body.projects?.[0];
            await call("PUT", `/api/tasks/${aiLate._id}`, { token: A, body: { project: aiProject._id } });
            const ph = await ai("GET", `/projects/${aiProject._id}/health`, H);
            assert.strictEqual(ph.status, 200, `project health: ${ph.text}`);
            assert.ok(ph.body.facts.slipping.some((t) => t.id === aiLate._id), "project's own tasks at risk");
            assert.strictEqual((await ai("GET", `/projects/${aiProject._id}/health`, SM)).status, 403, "members get no project health");

            // explain this report, and the Excel file carries the same words
            const range = { from: day(-29).slice(0, 10), to: day(0).slice(0, 10) };
            const ex = await ai("POST", "/reports/tasks/explain", H, range);
            assert.strictEqual(ex.status, 200, ex.text);
            assert.strictEqual(ex.body.summary.text, aiFake.state.text);
            const exSent = aiFake.requests[aiFake.requests.length - 1].body;
            assert.ok(JSON.stringify(exSent.messages).includes("previousPeriod"), "compared with the period before");
            assert.strictEqual((await ai("POST", "/reports/sales/explain", H, range)).status, 400, "no AI on the sales pipeline");
            const xl = await fetch(`${BASE}/api/reports/tasks?format=xlsx&from=${range.from}&to=${range.to}`, { headers: { Authorization: `Bearer ${H}` } });
            const xlWb = new (require("exceljs").Workbook)();
            await xlWb.xlsx.load(Buffer.from(await xl.arrayBuffer()));
            assert.strictEqual(xlWb.worksheets[1]?.name, "Summary", "second sheet holds the summary");
            assert.strictEqual(xlWb.worksheets[1].getRow(2).values[1], "- Sales has one overdue task to chase today.");

            // admin settings: admin only, validated, no model or key shown
            // "Ask your AI a question": lookups run with the asker's own access, and answers are checked
            const chat = (token, question, extra = {}) => ai("POST", "/chat", token, { question, ...extra });
            assert.strictEqual((await chat(SM, "What is late?")).status, 403, "members get no chat");
            assert.strictEqual((await chat(H, " ")).status, 400);
            const lastSent = () => JSON.stringify(aiFake.requests[aiFake.requests.length - 1].body.messages);
            aiFake.state.replies = [
                [["tasks", { status: "overdue" }]],
                [["give_answer", { status: "answered", answer: 'The overdue work includes "AI GST filing".' }]],
            ];
            const asked = await chat(H, "What is late?");
            assert.strictEqual(asked.status, 200, asked.text);
            assert.strictEqual(asked.body.grounded, true, asked.text);
            assert.ok(asked.body.results[0].rows.some((r) => r.title === "AI GST filing"));
            assert.ok(lastSent().includes("AI GST filing") && !lastSent().includes("AI eng secret"), "a head's lookup stays in their departments");

            aiFake.state.replies = [[["tasks", { assignee: "Eli Elsewhere" }]], [["give_answer", { status: "no_data", answer: "I don't have that data." }]]];
            assert.strictEqual((await chat(H, "What is Eli doing?")).body.results.length, 0);
            assert.ok(!lastSent().includes("AI eng secret"), "naming an outsider does not widen scope");

            // every lookup runs against the real database, for an admin and a head, with no private column sent
            const everyLookup = [["tasks", { group_by: "person" }], ["task_detail", { title: "AI" }], ["projects", {}], ["people", {}], ["departments", {}],
                ["leads", { group_by: "stage" }], ["bookings", {}], ["expenses", { group_by: "category" }], ["messages", { state: "all" }]];
            for (const token of [A, H]) {
                for (const batch of [everyLookup.slice(0, 5), everyLookup.slice(5)]) {
                    aiFake.state.replies = [batch, [["give_answer", { status: "answered", answer: "Here are the records." }]]];
                    const all = await chat(token, "Everything");
                    assert.strictEqual(all.status, 200, all.text);
                    const outputs = aiFake.requests[aiFake.requests.length - 1].body.messages.at(-1).content;
                    assert.ok(outputs.every((o) => !o.is_error || /module|no such/i.test(o.content)), JSON.stringify(outputs));
                }
            }
            aiFake.state.replies = [[["people", { name: "Abe" }]], [["give_answer", { status: "answered", answer: "Abe Member is a member." }]]];
            const abe = await chat(A, "Who is Abe?");
            assert.strictEqual(abe.body.results[0].rows[0].email, "ai.member@example.test", "the screen gets contact details");
            assert.ok(!lastSent().includes("ai.member@example.test"), "the AI does not");

            // the page brief: counted by the app, for every page it knows
            for (const path of ["/admin/dashboard", "/admin/tasks", "/my-work", `/user/task-details/${aiLate._id}`, "/projects", "/sales/leads", "/bookings", "/expenses", "/reports", "/admin/users", "/admin/departments", "/profile"]) {
                const brief = await ai("POST", "/brief", A, { path });
                assert.strictEqual(brief.status, 200, `${path}: ${brief.text}`);
                assert.ok(brief.body.title && brief.body.text, `${path}: ${brief.text}`);
            }
            assert.ok(!(await ai("POST", "/brief", H, { path: `/user/task-details/${aiEng._id}` })).text.includes("AI eng secret"), "brief keeps scope");

            assert.strictEqual((await ai("GET", "/settings", H)).status, 403);
            const st = await ai("GET", "/settings", A);
            assert.strictEqual(st.status, 200);
            assert.strictEqual(st.body.configured, true);
            assert.ok(st.body.usage.requests >= 6 && st.body.usage.costUsd > 0, `usage logged: ${JSON.stringify(st.body.usage)}`);
            assert.ok(!/haiku|claude|e2e-ai-key/i.test(st.text), "settings never show the model or the key");
            assert.strictEqual((await ai("PUT", "/settings", A, { monthlyLimitUsd: -1 })).status, 400);
            assert.strictEqual((await ai("PUT", "/settings", A, { briefingTime: "9am" })).status, 400);
            assert.strictEqual((await ai("PUT", "/settings", A, { enabled: "yes" })).status, 400);
            assert.strictEqual((await ai("PUT", "/settings", H, { enabled: false })).status, 403);

            // a switched-off feature: facts still come back, no AI call
            await ai("PUT", "/settings", A, { reports: false });
            assert.strictEqual((await ai("GET", "/status", H)).body.features.reports, false);
            const off = await ai("POST", "/reports/tasks/explain", H, { ...range, refresh: true });
            assert.strictEqual(off.body.summary, null);
            assert.strictEqual(off.body.unavailable.reason, "off");
            await ai("PUT", "/settings", A, { reports: true });

            // the AI service failing: a clear message, facts intact
            aiFake.state.fail = true;
            const failed = await ai("GET", "/briefing?refresh=1", H);
            assert.strictEqual(failed.status, 200);
            assert.strictEqual(failed.body.unavailable.reason, "failed");
            assert.ok(failed.body.facts.slipping.length, "facts still there");
            aiFake.state.fail = false;

            // the morning message: once a day, to each manager, Monday to Saturday
            const istWeekday = new Date(Date.now() + 330 * 60000).getUTCDay();
            if (istWeekday !== 0) {
                await ai("PUT", "/settings", A, { briefingMessage: true, briefingTime: "00:00" });
                const inbox = async () => (await call("GET", "/api/notifications?limit=100", { token: H })).body.notifications.filter((n) => n.type === "briefing");
                let got = [];
                for (let i = 0; i < 60 && !got.length; i += 1) { await sleep(250); got = await inbox(); }
                assert.strictEqual(got.length, 1, "the head got the morning briefing");
                assert.strictEqual(got[0].message, aiFake.state.text);
                await sleep(4000); // another scan passes
                assert.strictEqual((await inbox()).length, 1, "and only once that day");
                assert.ok((await ai("GET", "/settings", A)).body.lastBriefingSent, "the day is recorded");
                await ai("PUT", "/settings", A, { briefingMessage: false });
            }

            // the monthly limit: AI stops, the counted facts still show
            await ai("PUT", "/settings", A, { monthlyLimitUsd: 0 });
            const capped = await ai("GET", "/briefing?refresh=1", H);
            assert.strictEqual(capped.body.unavailable.reason, "limit");
            assert.ok(capped.body.facts.counts.overdue >= 1);
            await ai("PUT", "/settings", A, { monthlyLimitUsd: 5 });
            pass("AI for management", "managers only, own scope, app-counted reasons, cached, health, explain + Excel, settings, limit, morning message");
        }

        // ---------- ADMIN SETTINGS (spec item 31) ----------
        {
            const settings = (method, token, body) => call(method, "/api/settings", { token, body });
            assert.strictEqual((await settings("GET", M)).status, 403, "members cannot open Settings");
            assert.strictEqual((await settings("PUT", M, { companyName: "Nope" })).status, 403);

            const first = await settings("GET", A);
            assert.strictEqual(first.status, 200);
            assert.strictEqual(first.body.settings.companyName, "Task Manager", "nothing saved: the default name");
            assert.strictEqual(first.body.settings.smtp.host, "127.0.0.1", "nothing saved: the .env mailbox shows");
            assert.strictEqual(first.body.settings.sources.smtp, "env");
            assert.strictEqual(first.body.ai.configured, true, "says whether the server has an AI key");
            assert.ok(!/e2e-ai-key/.test(first.text), "never the AI key itself");
            assert.ok(first.body.alerts.some((a) => a.key === "comment"), "the company-wide alert table");

            // branding: public name for the header and sign-in page
            assert.strictEqual((await call("GET", "/api/branding")).body.companyName, "Task Manager");
            const named = await settings("PUT", A, { companyName: "  Leo Prime  " });
            assert.strictEqual(named.status, 200, named.text);
            assert.strictEqual((await call("GET", "/api/branding")).body.companyName, "Leo Prime", "no sign-in needed, no restart");
            assert.strictEqual((await settings("PUT", A, { companyName: "x".repeat(61) })).status, 400);

            // the AI key can never be set here
            assert.strictEqual((await settings("PUT", A, { ai: { key: "sk-ant-x" } })).status, 400);

            // company mailbox: write-only password, used straight away
            const mail = await settings("PUT", A, { smtp: { host: "127.0.0.1", port: SMTP_PORT, secure: false, user: "company-box", from: "Leo Prime <office@example.test>", pass: "box-secret" } });
            assert.strictEqual(mail.status, 200, mail.text);
            assert.strictEqual(mail.body.settings.smtp.passwordSet, true);
            assert.ok(!/box-secret/.test(mail.text), "the password is never sent back");
            const again = await settings("GET", A);
            assert.ok(!/box-secret/.test(again.text));
            assert.strictEqual(again.body.settings.sources.smtp, "app");
            assert.strictEqual((await settings("PUT", A, { smtp: { from: "nobody" } })).status, 400);

            const sentBefore = smtp.mails.length;
            const test = await call("POST", "/api/settings/test-email", { token: A });
            assert.strictEqual(test.status, 200, test.text);
            const testMail = smtp.mails.slice(sentBefore).find((m) => m.to.includes("admin@example.test"));
            assert.ok(testMail, "the test email reached the admin");
            assert.strictEqual(testMail.authUser, "company-box", "sent with the login saved in the app");
            assert.strictEqual(testMail.from, "office@example.test", "from the saved address");
            assert.ok(/Leo Prime/.test(testMail.subject), "subject carries the company name");

            // a refused login shows up as a clear failure, not a silent pass
            await settings("PUT", A, { smtp: { pass: "wrong" } });
            const refused = await call("POST", "/api/settings/test-email", { token: A });
            assert.strictEqual(refused.status, 400);
            assert.ok(refused.body.message, "says why");
            assert.strictEqual((await call("POST", "/api/settings/test-email", { token: M })).status, 403);

            // reminders: validated, saved
            assert.strictEqual((await settings("PUT", A, { reminders: { windowHours: 0 } })).status, 400);
            const rem = await settings("PUT", A, { reminders: { escalateAfterDays: 3 } });
            assert.strictEqual(rem.body.settings.reminders.escalateAfterDays, 3);

            // WhatsApp company sender: a real person only
            assert.strictEqual((await settings("PUT", A, { whatsapp: { companyUser: "64b000000000000000000001" } })).status, 400, "must be an active person");
            const sender = await settings("PUT", A, { whatsapp: { companyUser: member._id } });
            assert.strictEqual(sender.status, 200, sender.text);
            assert.strictEqual(sender.body.settings.whatsapp.companyUser, member._id);

            // company-wide alert defaults reach people who have not chosen
            const outsiderRow = async () => (await call("GET", "/api/notifications/preferences", { token: O })).body.events.find((e) => e.key === "comment");
            const beforeRow = await outsiderRow();
            const flipped = !beforeRow.email;
            assert.strictEqual((await settings("PUT", A, { notificationDefaults: { comment: { email: flipped } } })).status, 200);
            assert.strictEqual((await outsiderRow()).email, flipped, "My Profile shows the new company default");
            assert.strictEqual((await settings("PUT", A, { notificationDefaults: { nope: { email: true } } })).status, 400);

            // back to the .env for everything, so nothing leaks into later runs
            const reset = await settings("PUT", A, { companyName: "", smtp: { reset: true }, whatsapp: { companyUser: null }, reminders: { escalateAfterDays: null }, notificationDefaults: {} });
            assert.strictEqual(reset.status, 200, reset.text);
            assert.strictEqual(reset.body.settings.sources.smtp, "env");
            assert.strictEqual(reset.body.settings.companyName, "Task Manager");
            pass("Admin settings", "admin only, branding name, write-only mailbox password + test email, reminders, company sender, alert defaults, .env fallback");
        }

        // --- the hidden superadmin ---------------------------------------
        {
            assert.strictEqual(boss.superadmin, true, "sign-in says who they are");
            assert.strictEqual(boss.name, "System");
            assert.strictEqual((await call("GET", "/api/auth/profile", { token: S })).body.superadmin, true);
            assert.strictEqual((await call("GET", "/api/notifications/preferences", { token: S })).status, 200, "own settings still load");
            assert.strictEqual((await call("GET", "/api/email/me", { token: S })).status, 200);
            const renamed = await call("PUT", "/api/auth/profile", { token: S, body: { name: "Someone", email: "other@example.test" } });
            assert.deepStrictEqual([renamed.body.name, renamed.body.email], ["System", "boss@example.test"], "name and email are fixed");

            // Nowhere a portal admin looks: every listing, search and picker.
            const id = String(boss._id);
            const listings = ["/api/users?includeInactive=true", "/api/search?q=system", "/api/search?q=boss", "/api/whatsapp/accounts",
                "/api/email/accounts", "/api/settings", "/api/departments", "/api/tasks/company-dashboard", "/api/tasks/dashboard-data",
                "/api/reports/employees", "/api/reports/performance", "/api/leads/assignees", "/api/audit", "/api/ai/settings"];
            let checked = 0;
            for (const url of listings) {
                const res = await call("GET", url, { token: A });
                if (res.status === 404) continue;
                checked += 1;
                assert.ok(!res.text.includes("boss@example.test") && !res.text.includes(id), `${url} shows the superadmin`);
            }
            assert.ok(checked >= 10, `only ${checked} listings exist - fix the URLs`);
            const csv = await call("GET", "/api/reports/export/users", { token: A });
            assert.ok(!csv.text.includes("boss@example.test"));

            // By id it does not exist, to anyone else.
            assert.strictEqual((await call("GET", `/api/users/${id}`, { token: A })).status, 404);
            assert.strictEqual((await call("PUT", `/api/users/${id}/active`, { token: A, body: { active: false } })).status, 404);
            assert.strictEqual((await call("PUT", `/api/users/${id}/password`, { token: A, body: { password: "taken-over1" } })).status, 404);
            assert.strictEqual((await call("PUT", `/api/users/${id}/role`, { token: A, body: { role: "member" } })).status, 403);

            // Admins are the superadmin's to manage.
            const ada = madeAdmin.body.user._id, mia = madeMember.body.user._id;
            const role = (who, to, token) => call("PUT", `/api/users/${who}/role`, { token, body: { role: to } });
            assert.strictEqual((await role(mia, "admin", A)).status, 403, "an admin cannot promote");
            assert.strictEqual((await call("PUT", `/api/users/${ada}/active`, { token: A, body: { active: false } })).status, 403, "an admin cannot deactivate an admin");
            assert.strictEqual((await role(mia, "admin", S)).status, 200);
            const promoted = (await call("GET", `/api/users/${mia}`, { token: S })).body;
            assert.deepStrictEqual([promoted.role, promoted.memberships], ["admin", []], "admins belong to no department");
            assert.strictEqual((await role(mia, "member", S)).status, 200);
            assert.ok((await call("GET", "/api/users", { token: S })).body.some((u) => u._id === ada), "the superadmin sees admins on the Team page");
            assert.strictEqual((await call("PUT", `/api/users/${ada}/password`, { token: S, body: { password: "reset-by-boss" } })).status, 200);
            assert.strictEqual((await call("PUT", `/api/users/${ada}/active`, { token: S, body: { active: false } })).status, 200);
            assert.strictEqual((await call("PUT", `/api/users/${ada}/active`, { token: S, body: { active: true } })).status, 200);

            // Records it touches still read sensibly.
            const made = await call("POST", "/api/tasks", { token: S, body: { title: "From the vendor", description: "d", priority: "Low", dueDate: day(3), assignedTo: [member._id] } });
            assert.strictEqual(made.status, 201, made.text);
            await call("POST", `/api/tasks/${made.body.task._id}/comments`, { token: S, body: { text: "hello" } });
            const seen = await call("GET", `/api/tasks/${made.body.task._id}`, { token: A });
            assert.strictEqual(seen.body.comments[0].user.name, "System");
            assert.ok(!seen.text.includes("boss@example.test"));
            assert.ok((await call("GET", "/api/audit", { token: A })).text.includes("boss@example.test") === false, "not in the security log");
            // Records that already point at it stay editable, and its email cannot be taken or imitated.
            await mongoose.connection.collection("projects").insertOne({ name: "Old project", manager: boss._id && new mongoose.Types.ObjectId(boss._id), members: [new mongoose.Types.ObjectId(boss._id)], status: "Active", createdBy: new mongoose.Types.ObjectId(admin._id), createdAt: new Date(), updatedAt: new Date() });
            const old = await mongoose.connection.collection("projects").findOne({ name: "Old project" });
            const kept = await call("PUT", `/api/projects/${old._id}`, { token: A, body: { name: "Old project renamed", manager: id, members: [id] } });
            assert.strictEqual(kept.status, 200, kept.text);
            assert.strictEqual((await call("POST", "/api/users", { token: A, body: { name: "Twin", email: "Boss@example.test", password: "secret123", role: "member" } })).status, 409);
            const sheet = await call("GET", "/api/reports/export/tasks", { token: A });
            assert.strictEqual(sheet.status, 200);
            pass("Hidden superadmin", "signs in, unlisted everywhere, 404 by id, old records read System, alone manages admins");
        }

        // --- processes (BPM) ---------------------------------------------
        {
            const person = async (name, email, role) => signUp({ name, email, password: "pw123456", role });
            const head = await person("Hema Head", "hema@example.test", "head");
            const tech = await person("Tej Tech", "tej@example.test", "member");
            const desk = await person("Dev Desk", "desk@example.test", "member");
            const dept = await call("POST", "/api/departments", { token: A, body: { name: "Field ops" } });
            assert.strictEqual(dept.status, 201, dept.text);
            const D = (dept.body.department || dept.body)._id;
            for (const [who, isHead] of [[head, true], [tech, false], [desk, false]]) {
                const added = await call("POST", `/api/departments/${D}/members`, { token: A, body: { userId: who._id, head: isHead } });
                assert.ok(added.status < 300, added.text);
            }
            const H = head.token, T = tech.token, K = desk.token;

            const to = (u) => ({ type: "user", user: u._id });
            const template = {
                name: "New connection",
                steps: [
                    { key: "survey", name: "Site survey", assignee: to(tech), dueHours: 24, checklist: ["Meet the customer"],
                        fields: [{ label: "Feasible", type: "yesno", required: true }, { label: "Cost", type: "number", required: true }, { label: "Photo", type: "file" }],
                        approvals: [{ when: { field: "cost", op: "gt", value: 1000 }, approver: { type: "departmentHead" } }],
                        next: [{ to: "fibre", when: { field: "feasible", op: "eq", value: "yes" } }, { to: "router", when: { field: "feasible", op: "eq", value: "yes" } }, { to: "sorry", otherwise: true }] },
                    { key: "fibre", name: "Lay fibre", assignee: to(tech), next: [{ to: "bill" }] },
                    { key: "router", name: "Install router", assignee: to(desk), next: [{ to: "bill" }] },
                    { key: "sorry", name: "Tell the customer", assignee: { type: "starter" }, next: [{ to: "bill" }] },
                    { key: "bill", name: "Billing", assignee: { type: "departmentHead" }, dueHours: 0.001, escalateHours: 0.001 },
                ],
            };
            assert.strictEqual((await call("POST", "/api/processes/templates", { token: H, body: template })).status, 403, "only admins design processes");
            assert.strictEqual((await call("POST", "/api/processes/templates", { token: A, body: { name: "Loop", steps: [{ name: "a", next: [{ to: "b" }] }, { name: "b", next: [{ to: "a" }] }] } })).status, 400);
            const made = await call("POST", "/api/processes/templates", { token: A, body: template });
            assert.strictEqual(made.status, 201, made.text);

            // AI drafting: admins only, sent the names, and nothing is saved by asking.
            const ask = (token, body) => call("POST", "/api/processes/draft", { token, body });
            assert.strictEqual((await ask(H, { description: "x" })).status, 403, "only admins draft");
            assert.strictEqual((await ask(A, { description: "  " })).status, 400);
            const kept = aiFake.state.text;
            aiFake.state.text = JSON.stringify({ name: "Repair", description: "", notes: [], steps: [{
                key: "visit", name: "Visit", instructions: "", assignee: { type: "starter", person: "", department: "" }, dueHours: 4,
                priority: "High", checklist: [], fields: [], approvals: [], next: [],
            }] });
            const drafted = await ask(A, { description: "visit and repair" });
            aiFake.state.text = kept;
            assert.strictEqual(drafted.status, 200, drafted.text);
            assert.strictEqual(drafted.body.template.steps[0].name, "Visit");
            assert.ok(JSON.stringify(aiFake.requests[aiFake.requests.length - 1]).includes("visit and repair"), "the description reaches the AI");
            const TPL = made.body._id;
            assert.strictEqual((await call("GET", "/api/processes/templates", { token: T })).status, 403);
            assert.strictEqual((await call("GET", "/api/processes/templates", { token: H })).body.templates.length, 1);

            const start = async (token, title) => {
                const res = await call("POST", `/api/processes/templates/${TPL}/start`, { token, body: { title, department: D } });
                assert.strictEqual(res.status, 201, res.text);
                return res.body._id;
            };
            const runView = async (id, token = A) => (await call("GET", `/api/processes/runs/${id}`, { token })).body;
            const stepOf = async (id, key) => (await runView(id)).steps.find((s) => s.key === key);
            const status = (task, token, to = "Completed") => call("PUT", `/api/tasks/${task}/status`, { token, body: { status: to } });
            const form = (task, token, values) => call("PUT", `/api/processes/steps/${task}`, { token, body: { values } });

            const R = await start(H, "Sharma Traders");
            const survey = await stepOf(R, "survey");
            assert.strictEqual(survey.state, "active");
            assert.ok(survey.task && survey.dueAt, "the first step has a task and a due time");
            assert.strictEqual((await stepOf(R, "fibre")).task, null, "later steps wait");
            const ST = survey.task;
            assert.ok((await call("GET", "/api/notifications", { token: T })).body.notifications.some((n) => n.task?._id === ST && /Your step/.test(n.title)));

            // the step cannot be handed in, cancelled or deleted around the rules
            let res = await status(ST, T);
            assert.strictEqual(res.status, 409);
            assert.match(res.body.message, /Fill in the step form first: Feasible, Cost/);
            const todo = (await call("GET", `/api/tasks/${ST}`, { token: T })).body.todoChecklist;
            res = await call("PUT", `/api/tasks/${ST}/todo`, { token: T, body: { todoChecklist: todo.map((t) => ({ ...t, completed: true })) } });
            assert.strictEqual(res.body.task.status, "In Progress", "ticking the last box does not finish a step");
            assert.strictEqual((await status(ST, A, "Cancelled")).status, 409);
            assert.strictEqual((await call("DELETE", `/api/tasks/${ST}`, { token: A })).status, 409);

            // the form, with a photo
            assert.strictEqual((await form(ST, K, { feasible: "yes" })).status, 404, "not their step");
            assert.strictEqual((await form(ST, T, { cost: "a lot" })).status, 400);
            const photo = await uploadFiles(T, [{ name: "pole.png", type: "image/png", content: "png" }]);
            assert.strictEqual(photo.status, 200, photo.text);
            res = await form(ST, T, { feasible: "yes", cost: "5000", photo: photo.body.urls });
            assert.strictEqual(res.status, 200, res.text);
            assert.strictEqual(res.body.values.cost, 5000);
            assert.strictEqual(res.body.values.photo[0].name, "pole.png");

            // the cost rule sends it to the department head
            res = await status(ST, T);
            assert.strictEqual(res.status, 200, res.text);
            assert.strictEqual(res.body.updatedTask.status, "In Review");
            assert.strictEqual((await form(ST, T, { cost: "1" })).status, 409, "answers are locked while being approved");
            assert.deepStrictEqual((await call("GET", `/api/processes/steps/${ST}`, { token: T })).body.approvers, ["Hema Head"]);
            assert.strictEqual((await stepOf(R, "fibre")).task, null);
            res = await call("PUT", `/api/tasks/${ST}/review`, { token: T, body: { action: "approve" } });
            assert.strictEqual(res.status, 403, "not their own work");
            res = await call("PUT", `/api/tasks/${ST}/review`, { token: H, body: { action: "approve" } });
            assert.strictEqual(res.status, 200, res.text);

            // both parallel steps start, the other branch is skipped, and billing waits for both
            let view = await runView(R);
            const state = () => Object.fromEntries(view.steps.map((s) => [s.key, s.state]));
            assert.deepStrictEqual(state(), { survey: "done", fibre: "active", router: "active", sorry: "skipped", bill: "waiting" });
            assert.strictEqual((await status(ST, T, "To Do")).status, 409, "no reopening once it moved on");
            const fibre = view.steps[1].task, router = view.steps[2].task;
            // the next person can see what was recorded, photo included
            const earlier = (await call("GET", `/api/processes/steps/${router}`, { token: K })).body.earlier;
            assert.strictEqual(earlier[0].values.cost, 5000);
            assert.strictEqual((await call("GET", photo.body.urls[0], { token: K })).status, 200);
            assert.strictEqual((await call("GET", photo.body.urls[0], { token: O })).status, 404);
            assert.strictEqual((await call("GET", `/api/processes/runs/${R}`, { token: O })).status, 404);

            const [one, two] = await Promise.all([status(fibre, T), status(router, K)]);
            assert.strictEqual(one.status, 200, one.text);
            assert.strictEqual(two.status, 200, two.text);
            view = await runView(R);
            assert.strictEqual(state().bill, "active", "finishing both at once still starts billing, once");
            const bill = view.steps[4].task;
            assert.strictEqual((await call("GET", "/api/tasks?search=Billing%3A%20Sharma", { token: A })).body.tasks.length, 1);

            // billing has a tiny time limit: head (who holds it) then admins
            const late = async (token) => (await call("GET", "/api/notifications?limit=100", { token })).body.notifications.some((n) => n.task?._id === bill && /Late step/.test(n.title));
            for (let i = 0; i < 40 && !(await late(A)); i += 1) await sleep(500);
            assert.ok(await late(A), "admins are told about a late step");

            assert.strictEqual((await status(bill, H)).status, 200);
            view = await runView(R);
            assert.strictEqual(view.status, "completed");

            // the other branch, then cancel
            const R2 = await start(A, "Far away farm");
            const s2 = (await stepOf(R2, "survey")).task;
            const t2 = (await call("GET", `/api/tasks/${s2}`, { token: T })).body.todoChecklist;
            await call("PUT", `/api/tasks/${s2}/todo`, { token: T, body: { todoChecklist: t2.map((t) => ({ ...t, completed: true })) } });
            await form(s2, T, { feasible: "no", cost: "0" });
            res = await status(s2, T);
            assert.strictEqual(res.body.updatedTask.status, "Completed", "cheap enough to need nobody");
            view = await runView(R2);
            assert.deepStrictEqual([state().sorry, state().fibre], ["active", "skipped"]);
            assert.strictEqual((await call("POST", `/api/processes/runs/${R2}/cancel`, { token: T })).status, 403);
            assert.strictEqual((await call("POST", `/api/processes/runs/${R2}/cancel`, { token: A })).status, 200);
            view = await runView(R2);
            assert.strictEqual(view.status, "cancelled");
            assert.strictEqual(view.steps[3].taskStatus, "Cancelled");

            const runs = await call("GET", "/api/processes/runs", { token: H });
            assert.strictEqual(runs.body.runs.length, 2);
            const report = await call("GET", "/api/reports/processes", { token: H });
            assert.strictEqual(report.status, 200, report.text);
            const row = report.body.rows.find((r) => r.step === "Billing");
            assert.deepStrictEqual([row.done, row.late], [1, 1]);
            const csv = await call("GET", "/api/reports/processes?format=csv", { token: A });
            assert.match(csv.text, /Site survey/);
            assert.strictEqual((await call("DELETE", `/api/processes/templates/${TPL}`, { token: A })).status, 200);
            assert.strictEqual((await runView(R)).status, "completed", "runs outlive their template");
            pass("Processes", "templates, hand-off, parallel and branching paths, forms with files, approval rules, late steps, report, cancel");
        }

        console.log("\n  FEATURE VERIFICATION\n  " + "=".repeat(74));
        results.forEach((r) => console.log(`  [PASS] ${r.feature.padEnd(28)} ${r.detail}`));
        console.log("  " + "=".repeat(74));
        console.log(`  ${results.length}/${results.length} feature groups verified end-to-end against a live server.\n`);
    } catch (error) {
        console.error("\n  FAILED:", error.message);
        if (results.length) {
            console.error("\n  passed before the failure:");
            results.forEach((r) => console.error(`    [PASS] ${r.feature}`));
        }
        console.error("\n  --- server output ---\n" + serverLog.join("").slice(-3000));
        await cleanup();
        process.exit(1);
    }

    await cleanup();
    process.exit(0);
})();
