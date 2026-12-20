# Expense Claims Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff file expense claims with receipts; their department head (or admins) approves; admins mark them paid; reminders and escalation; Expenses page and report.

**Architecture:** New `Expense` model + `expense.controller.js` + `/api/expenses` route, copying the booking pattern (decide-once via conditional update, `notify()`, scan in `utils/reminders.js`, a Reports kind). Pure rules (route, validation) live in `server/utils/expense.js` so they are unit-tested without Mongo; the HTTP flow is covered in the e2e suite.

**Tech Stack:** Node 22, Express 4, Mongoose 8, React 19 + Vite + Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-20-expense-claims-design.md`

## Global Constraints

- Amount in ₹, > 0, ≤ 1000000, rounded to 2 decimals. Receipt required when amount > `EXPENSE_RECEIPT_ABOVE` (default 500).
- Categories: Travel, Fuel, Food, Office supplies, Client entertainment, Other. Pay methods: Cash, UPI, Bank transfer, Other.
- Statuses: pending, approved, rejected, paid, withdrawn.
- `EXPENSE_REMIND_HOURS` 24, `EXPENSE_ESCALATE_HOURS` 72; read at call time.
- Dates are IST (server TZ=Asia/Kolkata); `spentOn` is a `YYYY-MM-DD` day, not in the future, not more than 366 days back.
- Keep changes out of task/comment/recurrence/settings code: other threads are editing those.

## Review Focus

- A head filing a claim in a department they head: must go to admins, never to themselves → e2e asserts `route: "admin"` and head can't approve own.
- A member in a department with no head: must reach admins, not vanish → unit test `approvalRoute` returns `admin` fallback.
- Approve and reject clicked at once / twice: second loses with 409 → e2e.
- Receipt URL of someone else's upload: must be refused (it would leak the file) → e2e 400.
- Heads seeing other departments' claims via list or report → e2e asserts not listed.

---

### Task 1: Rules module

**Files:** Create `server/utils/expense.js`; Test `server/test.expense.js` (added to `npm test`).

**Produces:**
- `CATEGORIES`, `PAY_METHODS` arrays.
- `parseClaim(body, { today: "YYYY-MM-DD", receiptAbove: number }) -> { error } | { spentOn, amount, category, description, receipts: string[], department, project }`.
- `approvalRoute({ claimant: {_id, role, memberships}, departmentId, headIds: string[], otherAdminIds: string[] }) -> { route: "head"|"admin"|"self", approverIds: string[] }`.

- [ ] Tests: amount "0" / -1 / 1000001 / "abc" → error; 123.456 → 123.46; category unknown → error; future day / 400 days back → error; amount 501 with no receipts → error mentioning "receipt"; 500 with none → ok; description blank → error. Route: member with heads → head route, heads minus claimant; member, no heads → admin route, otherAdminIds; claimant heads that dept → admin; role admin with other admins → admin; sole admin → `self`, approverIds [].
- [ ] Run `node server/test.expense.js` → fails; implement; passes; commit.

### Task 2: Model, controller, routes, notifications

**Files:** Create `server/model/expense.model.js`, `server/controller/expense.controller.js`, `server/routes/expense.route.js`; Modify `server/index.js`, `server/model/notification.model.js` (`expense` ref + 7 types), `server/utils/notify.js` (`expense` param → link `/expenses`), `server/utils/notificationPrefs.js`, `server/controller/file.controller.js` (`canReadFile`: claim receipts), `server/test.integration.js`.

**Endpoints:**
- `POST /api/expenses/upload` (multipart `files`, images + PDF, ≤5) → `{ files: [{name,size,url}] }` (reuse `saveFiles`, kind `attachment`).
- `GET /api/expenses?view=mine|approvals|all&status=&month=YYYY-MM` → `{ expenses: [...with canDecide, canWithdraw, canPay] }`; `all` = admin everything, head their departments.
- `GET /api/expenses/approval-count` → `{ count }`.
- `POST /api/expenses` → 201 `{ expense }`; `POST /:id/approve {note?}`, `/:id/reject {note}` (note required), `/:id/withdraw`, `/:id/pay {method, reference, paidOn}`.

- [ ] E2E block "EXPENSE CLAIMS" after the resource-booking block, using CRM actors (CH head, R, RV members, A admin): file with no receipt above 500 → 400; upload a PNG then file → 201 pending, route head; CH notified `expense_submitted`; RV can't approve (403); R can't approve own; CH approves → R notified; second decide 409; reject without note 400; CH's own claim → route admin, CH can't approve, A can; R withdraws a pending one; RV sees R's receipt → 404, CH → 200; A pays approved → R notified `expense_paid`; pay on pending → 409; CH `view=all` doesn't include claims of other departments.
- [ ] Implement; run `npm run test:e2e` → pass; commit.

### Task 3: Reminder + escalation scan

**Files:** Modify `server/utils/reminders.js` (`scanExpenses(now)`), `server/model/expense.model.js` (`remindedAt`, `escalatedAt`), e2e env `EXPENSE_REMIND_HOURS: "0.002"`, `EXPENSE_ESCALATE_HOURS: "0.004"`.

- [ ] E2E: a claim left pending → approver gets one `expense_reminder`, admins get one `expense_escalated`; each sent once.
- [ ] Implement with per-claim claims on `remindedAt: null` / `escalatedAt: null`; pass; commit.

### Task 4: Report

**Files:** Modify `server/controller/reports.controller.js` (`expenses: expenseReport`).

- [ ] E2E: `/api/reports/expenses?from=&to=` as A has a row for Ravi Rep with claimed/approved/paid sums; CSV works for CH; member 403.
- [ ] Rows per claimant: claims, claimed, approved (approved+paid), paid, pending, rejected (₹); heads see their departments only. Commit.

### Task 5: Web UI

**Files:** Create `client/src/pages/Expenses.jsx`, `client/src/components/ExpenseForm.jsx`; Modify `client/src/App.jsx` (route `/expenses`), side menu data (menu item + badge from `/api/expenses/approval-count`), `client/src/utils/apiPaths.js`, `NotificationBell.jsx` (`notification.expense` → `/expenses`), Reports page kind list.

- [ ] Tabs My claims / To approve / All claims (admin/head), filters month + status, row actions approve / reject (note) / withdraw / mark paid (method, ref, date). Form uploads receipts then posts.
- [ ] `npm run lint --prefix client` and `npm run build --prefix client` clean; drive the page in Playwright against a local server and screenshot; commit.

### Task 6: Docs and finish

- [ ] CHANGELOG entry, TODO "Expenses, later" line, `.env.example` vars, `graphify update .` if available. Full `npm test` + `npm run test:e2e`. Push, draft PR.
