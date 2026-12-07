# Leads dashboard, assignment, proposals, follow-up times — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Department-tabbed "Who has what" with lead-stage counts and a date range; Leads people can assign leads; proposal files on leads; follow-ups with a time.

**Architecture:** Extend existing endpoints (manager-dashboard, leads, file access) rather than add screens. Reuse `parseRange`, `saveFiles`, multer `fileUpload` pattern, `scopeFor`.

**Tech Stack:** Express + Mongoose, React (Vite) + Tailwind, node `assert` e2e suite.

**Spec:** `docs/superpowers/specs/2026-12-07-leads-dashboard-assign-proposals-design.md`

## Global Constraints
- All day boundaries IST; client dates via `client/src/utils/dates.js`.
- Stages, in order: New, Contacted, Qualified, Demo, Proposal, Negotiation, Won, Lost.
- Proposal types: images (jpeg/png/gif/webp), PDF, DOCX, TXT.
- No new dependencies.

## Review Focus
- Head who is also a member elsewhere: tabs only for headed departments; server rejects `?department=` outside scope (403).
- Person in two departments appears under both tabs; counts are the same leads.
- Member assigning to someone in a non-leads department -> 403; to an inactive person -> 400/403.
- Proposal file of a lead the caller cannot see -> 404 on download.
- Follow-up `datetime-local` value has no zone: client converts to an ISO instant before sending.

---

### Task 1: Who has what — server
**Files:** Modify `server/controller/taskWork.controller.js` (getManagerDashboard); Test `server/test.integration.js` (sales block)
**Produces:** `GET /api/tasks/manager-dashboard?department=<id>&from=YYYY-MM-DD&to=YYYY-MM-DD&tzOffset=` → `{ totals, employees:[{_id,name,…,open,overdue,leads:{New..Lost}}], departments:[{_id,name}] }`
- [ ] Test: in the sales block, admin call with `department=crm._id` returns only CRM members; `rep.leads.New >= 1`; a `from`/`to` range in the past gives all-zero `leads`; head CH call with another department id → 403.
- [ ] Implement: departments = all (admin) or headed; `department` filters `User.find({'memberships.department': id})`; lead counts via `Lead.aggregate` match `{owner:{$in:ids}, createdAt:{$gte,$lte}}` group by owner+stage; range from `parseRange(req.query, tzOffset)`.
- [ ] Run `npm run test:e2e`; commit.

### Task 2: Who has what — client
**Files:** Modify `client/src/pages/Admin/Dashboard.jsx`
- [ ] Department tabs (buttons, `aria-pressed`), From/To `<input type="date">` (default last 30 days), table columns Employee | 8 stages (stage colours via `stageChip` from `utils/leadFormat.js`) | Open | Overdue. Refetch on tab/range change.
- [ ] `npm run build --prefix client`; commit.

### Task 3: Assignment by Leads people
**Files:** Modify `server/utils/scope.js` (add `canAssignLeadTo`), `server/controller/lead.controller.js` (create/update + `listAssignees`), `server/routes/lead.route.js`, `client/src/pages/Sales/Leads.jsx`, `client/src/pages/Sales/LeadDetail.jsx`, `client/src/utils/apiPaths.js`; Test e2e sales block
**Produces:** `canAssignLeadTo(user, targetId): Promise<boolean>` — admin: any active; else target active and (in a dept with `leads` module, or in a dept the user heads). `GET /api/leads/assignees` → `[{_id,name,email}]` same rule.
- [ ] Test: replace "a member cannot assign a lead away" assertions: rep → rival (CRM has leads) = 201; rep → user in a non-leads department = 403; rep reassigns via PUT to rival = 200 and then GET as rep = 404; `/api/leads/assignees` as rep includes rival.
- [ ] Implement; client shows picker for everyone with leads, fed by `/api/leads/assignees`.
- [ ] Run e2e; commit.

### Task 4: Proposal uploads
**Files:** Modify `server/model/lead.model.js` (`proposals:[{name,size,url,by,at}]`), `server/middleware/uploadMiddleware.js` (`proposalUpload`), `server/controller/file.controller.js` (export `saveFiles`, `fileUrl`; `canReadFile` also allows a lead in `scopeFor(user,'owner')` whose `proposals.url` matches), `server/controller/lead.controller.js` (`uploadProposals`), `server/routes/lead.route.js` (`POST /:id/proposals`), `client/src/pages/Sales/LeadDetail.jsx`
- [ ] Test: rep uploads a PDF to own lead → 200 and lead.proposals length 1; `.zip` → 400; rival uploads to rep's lead → 404; head CH downloads file → 200; rival downloads → 404.
- [ ] Implement; UI section shown when stage is Proposal or proposals exist; `accept="image/*,.pdf,.docx,.txt"`.
- [ ] Run e2e; commit.

### Task 5: Follow-up date + time
**Files:** Modify `client/src/pages/Sales/LeadDetail.jsx`, `server/controller/lead.controller.js` (notification text), `server/utils/workTime.js` (`formatDateTime`)
- [ ] Test: logOutcome with `nextFollowUp` = ISO with 15:30 IST keeps that instant on the new task's `dueDate`.
- [ ] Implement: `datetime-local` input, send `new Date(value).toISOString()`; show task due with `DATE_TIME`; server messages use `formatDateTime` (DD/MM/YYYY, h:mm am).
- [ ] Run `npm test` and e2e; commit.
