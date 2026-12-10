# Personal Email Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each person connects their own mailbox on My Profile, and the email alerts they trigger go out from it, along the same reporting line WhatsApp uses.

**Architecture:** Mailbox settings live on the user (password sealed with the existing WhatsApp AES-GCM box, moved to its own util). `notify()` already computes who the actor may reach from their own phone; the same reach now decides whether an email job carries `from: <actorId>`. The `email` job loads the sender's mailbox at send time (so the queue never holds a password), and on an authentication failure marks the mailbox broken and falls back to the company SMTP.

**Tech Stack:** Node/Express, Mongoose, nodemailer (already installed), React + Tailwind (client). Tests: `server/test.integration.js` (real server, in-memory MongoDB, fake SMTP).

**Spec:** `docs/superpowers/specs/2026-12-01-personal-email-design.md`

## Global Constraints

- Stackmail defaults: host `smtp.stackmail.com`, port `465`, secure (TLS) `true`. Overridable by env `PERSONAL_SMTP_HOST`, `PERSONAL_SMTP_PORT`.
- Ports a person may save: env `PERSONAL_SMTP_PORTS`, default `25,465,587,2525` (blocks pointing the server at its own MongoDB / Redis / gateway).
- The mailbox password never appears in an API response, a log line, or a queued job payload.
- The sealing key derivation must stay byte-identical (`sha256("wa-box:" + (WHATSAPP_SECRET || JWT_SECRET))`) so existing `waKey`s still open.
- Email defaults per event are unchanged (`server/utils/notificationPrefs.js`).
- Personal mailboxes work without `SMTP_HOST`/`SMTP_FROM`; those env vars now mean only "the company mailbox".
- Out of scope: mobile app profile screen, reading replies, an admin "Send email" broadcast.

## Review Focus

1. A person changes their mailbox password at Stackmail: the next alert must still arrive (company SMTP if set) and their card must say "needs reconnecting". → Task 2 test.
2. Save & test with a wrong password: 400 with a plain message, nothing stored, an earlier working mailbox untouched. → Task 1 test.
3. A member with a mailbox triggers an alert an admin receives: the admin's copy must come from the company SMTP, never the member's mailbox. → Task 2 test.
4. Someone saves host `127.0.0.1` port `27017`: rejected before any connection. → Task 1 test.
5. The password leaking via `GET /api/email/me`, `GET /api/email/accounts`, or a stored `Job` document. → Task 1 and Task 2 tests.

---

### Task 1: Connect / test / disconnect a personal mailbox (API)

**Files:**
- Create: `server/utils/secretBox.js`
- Modify: `server/utils/whatsapp.js:19-41` (import `seal`/`open` from secretBox; delete local copies)
- Modify: `server/model/user.model.js` (after `waPhone`)
- Modify: `server/utils/email.js`
- Create: `server/controller/email.controller.js`, `server/routes/email.route.js`
- Modify: `server/index.js` (mount `/api/email` next to `/api/whatsapp`)
- Modify: `.env.example` (document the three `PERSONAL_SMTP_*` vars under the email section)
- Test: `server/test.integration.js`

**Interfaces:**
- Produces:
  - `secretBox.js`: `seal(text: string): string`, `open(sealed: string): string | null` (moved verbatim).
  - User fields: `mailbox: Mixed, default null` holding `{ address, host, port, secure, broken }`; `mailPass: String, default null, select: false` (sealed).
  - `email.js`: `PERSONAL_DEFAULTS = { host, port, secure }`; `PERSONAL_PORTS: number[]`; `transportFor({ host, port, secure, user, pass })` returning a nodemailer transport (same timeouts as today); `isAuthError(err): boolean` (`err.code === 'EAUTH' || err.responseCode === 535`).
  - HTTP (all `protect`):
    - `GET /api/email/me` → `{ companyMailbox: boolean, defaults: {host,port,secure}, mailbox: null | { address, host, port, secure, status: "connected" | "broken" } }`
    - `PUT /api/email/me` body `{ address, password, host?, port?, secure? }` → 200 same shape as GET; 400 `{ message }` on bad input or failed test.
    - `DELETE /api/email/me` → 200 `{ mailbox: null }`.
    - `GET /api/email/accounts` (`adminOnly`) → `{ users: [{ _id, mailbox: "connected" | "broken" | null }] }`.

- [ ] **Step 1: Teach the fake SMTP server to authenticate**

In `startSmtp()`: EHLO answers `250-fake\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n`. `AUTH PLAIN <b64>` decodes `\0user\0pass`; if `rejects.has(user) || pass === "wrong"` reply `535 bad credentials`, else `235 ok` and remember `user` for the connection. `MAIL FROM:<x>` records `x`. Each pushed mail gains `authUser` (null if no AUTH) and `from`. Return `{ server, mails, rejects }` where `rejects = new Set()`. Add `PERSONAL_SMTP_PORTS: "465,587," + SMTP_PORT` to the spawned server's env.

- [ ] **Step 2: Write the failing test** (new block after the "WhatsApp per person" block, reusing `p9_meg`, `p9_hank`, `p9_ari`)

```js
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

// a port that is not a mail port: refused before any connection
const p10_mails0 = smtp.mails.length;
assert.strictEqual((await call("PUT", "/api/email/me", { token: p9_meg.token, body: { ...p10_box, port: 27017 } })).status, 400);
assert.strictEqual((await call("PUT", "/api/email/me", { token: p9_meg.token, body: { ...p10_box, address: "not-an-email" } })).status, 400);
assert.strictEqual(smtp.mails.length, p10_mails0);

// right password: the test mail goes out from her mailbox, to her mailbox, and it is saved
const p10_ok = await call("PUT", "/api/email/me", { token: p9_meg.token, body: p10_box });
assert.strictEqual(p10_ok.status, 200);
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

// disconnect, then reconnect for Task 2
assert.strictEqual((await call("DELETE", "/api/email/me", { token: p9_meg.token })).status, 200);
assert.strictEqual((await p10_me(p9_meg)).mailbox, null);
assert.strictEqual((await call("PUT", "/api/email/me", { token: p9_meg.token, body: p10_box })).status, 200);
```

- [ ] **Step 3: Run it and see it fail**

Run: `npm run test:e2e`
Expected: FAIL at the first `/api/email/me` call (404).

- [ ] **Step 4: Implement**

- Move `seal`/`open` into `secretBox.js` unchanged; `whatsapp.js` requires them.
- `PUT /me` validation, in order: `address` trimmed + lowercased, must match `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`; `password` non-empty string ≤ 200 chars; `host` (default `PERSONAL_DEFAULTS.host`) trimmed, 1–253 chars; `port` (default `PERSONAL_DEFAULTS.port`) integer in `PERSONAL_PORTS`; `secure` boolean (default `PERSONAL_DEFAULTS.secure`). Any failure → 400.
- Then `transportFor(...).sendMail({ from: "<user.name> <address>", to: address, subject: "Task Manager: your mailbox is connected", text: "Alerts you trigger in Task Manager will now be sent from this address." })`. `isAuthError` → 400 "The mailbox rejected that address or password."; any other error → 400 `Could not reach ${host}:${port}. Check the server settings.` (log `err.message` with `console.error`, never the password). Only on success: `$set mailbox {address, host, port, secure, broken:false}, mailPass: seal(password)`.
- `DELETE /me` → `$set { mailbox: null, mailPass: null }`.

- [ ] **Step 5: Run it and see it pass**

Run: `npm run test:e2e`
Expected: every existing group still PASSES (proves the secretBox move kept WhatsApp keys working), then the new assertions pass.

- [ ] **Step 6: Commit**

```bash
git add server .env.example
git commit -m "Personal mailbox: connect, test and disconnect from the API"
```

### Task 2: Send alerts from the actor's mailbox, fall back on auth failure

**Files:**
- Modify: `server/utils/email.js` (`sendEmail`)
- Modify: `server/utils/notify.js` (sender lookup, reach, email job, `registerJob("email")`)
- Modify: `server/controller/notification.controller.js:87` (`availability.email.configured`)
- Modify: `server/index.js:131` (startup log line)
- Test: `server/test.integration.js` (continue the Task 1 block)

**Interfaces:**
- Consumes: `open`, `transportFor`, `isAuthError`, `mailbox`/`mailPass` fields from Task 1.
- Produces:
  - `sendEmail({ to, subject, text, from? })` → `true` sent; `false` nothing configured; `"not-connected"` sender has no usable mailbox; `"auth-failed"` sender's login refused (and `mailbox.broken` set `true`). Other errors still throw (queue retries).
  - Email job payload: `{ to, subject, text, from: string | null }` — `from` is a user id, never credentials.

- [ ] **Step 1: Write the failing test**

```js
// Hank (Meg's head) and Ari (admin) opt into "completed" by email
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

// queued jobs never hold the password
const { MongoClient } = require("mongodb"); // ships with mongoose
const p10_db = await MongoClient.connect(mongo.getUri());
const p10_jobs = await p10_db.db("taskmanager_e2e").collection("jobs").find({ type: "email" }).toArray();
await p10_db.close();
assert.ok(p10_jobs.length > 0 && !JSON.stringify(p10_jobs).includes("mailpw"));

// her password changes at the provider: the alert still lands, from the company mailbox, and her card says so
smtp.rejects.add("meg@leoprime.test");
await call("PUT", `/api/tasks/${p10_t._id}/status`, { token: p9_meg.token, body: { status: "In Progress" } });
await call("PUT", `/api/tasks/${p10_t._id}/status`, { token: p9_meg.token, body: { status: "Completed" } });
const p10_after = await waitFor(() => smtp.mails.filter((m) => m.to.includes("hank@e2e.test") && m.subject.includes("Drain survey"))[1]);
assert.strictEqual(p10_after.authUser, null, "fell back to the company mailbox");
assert.strictEqual((await p10_me(p9_meg)).mailbox.status, "broken");
smtp.rejects.delete("meg@leoprime.test");
pass("Email per person", "connect + test + disconnect, member->head from own mailbox, admin via company, auth-failure fallback");
```

- [ ] **Step 2: Run it and see it fail**

Run: `npm run test:e2e`
Expected: FAIL on "member -> head, from the member's own mailbox" (`authUser` is null).

- [ ] **Step 3: Implement**

- `sendEmail` with `from`: load user `+mailPass name mailbox`; no mailbox, `broken`, or `open()` returns null → `"not-connected"`. Send with `transportFor(...)`, `from: "<name> <address>"`. On `isAuthError` → `$set mailbox.broken = true`, return `"auth-failed"`. Without `from`: today's behaviour (company SMTP).
- `registerJob("email")`: `let r = await sendEmail(payload); if (payload.from && (r === "not-connected" || r === "auth-failed")) await sendEmail({ ...payload, from: null });` (mirrors the WhatsApp job).
- `notify()`: load the sender whenever `actorId` is set, selecting `role memberships waPhone mailbox`. Rename `whatsappReach` → `personalReach` (same body). Compute `reach` when `sender.waPhone` (and `whatsappEnabled`) or `sender.mailbox && !sender.mailbox.broken`. Keep the WhatsApp `from` condition exactly as today (it also needs `sender.waPhone`). Email: `mailFrom = sender?.mailbox && !sender.mailbox.broken && (reach === null || reach.has(id)) ? String(sender._id) : null`; enqueue when `(mailFrom || emailEnabled) && user.email && wants(user, ev, "email")`, payload adds `from: mailFrom`.
- `availability.email.configured`: `true` (personal mailboxes are always possible).
- Startup log: `Email notifications: personal mailboxes on; company mailbox ${emailEnabled ? "set" : "not set (SMTP_HOST / SMTP_FROM)"}`.

- [ ] **Step 4: Run it and see it pass**

Run: `npm run test:e2e` then `npm test`
Expected: all groups PASS, including "Email per person"; the earlier "Notification engine" email assertions unchanged.

- [ ] **Step 5: Commit**

```bash
git add server
git commit -m "Send email alerts from the actor's own mailbox, company mailbox as fallback"
```

### Task 3: "Your email" card on My Profile, chip on the Team page

**Files:**
- Create: `client/src/components/EmailLink.jsx`
- Modify: `client/src/pages/Profile.jsx:115` (render `<EmailLink defaultAddress={user?.email} />` right after `<WhatsAppLink …/>`)
- Modify: `client/src/utils/apiPaths.js` (add `EMAIL: { ME: "/api/email/me", ACCOUNTS: "/api/email/accounts" }`)
- Modify: `client/src/pages/Admin/ManageUsers.jsx:~107` (admins also fetch `EMAIL.ACCOUNTS`) and `client/src/components/Cards/UserCard.jsx` (new `email` prop: `"connected" | "broken" | null | undefined`)

**Interfaces:**
- Consumes: the four endpoints from Task 1.

- [ ] **Step 1: Build `EmailLink.jsx`, styled like `WhatsAppLink.jsx`** (same card shell, classes and toast use)
  - Not connected: Email address (prefilled `defaultAddress`), Mailbox password (`type="password"`, `autoComplete="new-password"`), a "Other mail server" disclosure with host / port / "Use TLS (port 465)" checkbox prefilled from `defaults`, button **Save & test** (disabled + "Testing…" while busy). Error → `toast.error(message)`.
  - Connected: green state "Sending as `<address>`", button **Disconnect**.
  - Broken: amber state "Your mailbox stopped accepting the password. Enter it again." with the form open, address prefilled.
  - Help line: "Alerts you trigger reach your head, admins or your team from this address. Others get them from the company mailbox."
- [ ] **Step 2: Team page chip** — `UserCard` shows a chip next to the WhatsApp one: `Email` (`chip-done`) / `Email: reconnect` / `No email`; hidden when the prop is `undefined` (non-admins).
- [ ] **Step 3: Verify**

Run: `npm run build --prefix client`
Expected: build succeeds with no new warnings.
Then run the app locally against the e2e-style env (or the dev server) and, in the browser pane, check: the card renders on /profile for a member, a bad password shows the toast and keeps the form, a good one turns the card green, and the Team page shows the chip for an admin. Screenshot each state.

- [ ] **Step 4: Commit**

```bash
git add client
git commit -m "Profile: connect your own mailbox; Team page shows who has"
```
