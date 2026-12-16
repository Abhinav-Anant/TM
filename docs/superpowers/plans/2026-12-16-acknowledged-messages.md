# Acknowledged Messages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One-to-one messages attached to a task or lead, with optional acknowledgement, pending lists and notifications.

**Architecture:** New `Message` collection + `/api/messages` router; access reuses `canAccessTask` and lead `scopeFor`; alerts go through `notify()` (gains an optional `lead` ref); the 24h reminder joins the existing reminder scan.

**Tech Stack:** Express 4, Mongoose 8, React 19 + Tailwind 4.

**Spec:** docs/superpowers/specs/2026-12-16-acknowledged-messages-design.md

## Global Constraints
- text 1..2000 chars, ackNote <= 500 chars.
- Recipient and sender must be able to open the record; recipient != sender; recipient active.
- Messages are never edited or deleted. Only the recipient acknowledges, once; only when `requireAck`.
- Events: `message` (in-app, WhatsApp, push on; email off), `acknowledged` (in-app, push on), `ack_reminder` (in-app, WhatsApp, push on). Reminder after 24h (env `ACK_REMIND_HOURS`), once.

## Review Focus
- Recipient who loses access later (reassigned task): their pending item must still show and ack still work (ack checks only `to`).
- Lead id passed as task id (or both / neither): 400.
- Double-acknowledge: second call 409, sender notified once.
- A deactivated recipient: refused at send (not in recipients list).
- Viewer of a task who is neither sender nor recipient sees the thread but cannot ack (403).

---

### Task 1: Model + API + notifications (server)
**Files:** Create `server/model/message.model.js`, `server/controller/message.controller.js`, `server/routes/message.route.js`; Modify `server/index.js`, `server/model/notification.model.js` (types `message`, `acknowledged`, `ack_reminder`; optional `lead` ref), `server/utils/notify.js` (accept `lead`, link `/sales/leads/:id`, push data `leadId`), `server/utils/notificationPrefs.js` (3 events), `server/utils/reminders.js` (`scanAckReminders(now)`), `server/test.integration.js`.

**Interfaces (Produces):** `POST /api/messages {task|lead, to, text, requireAck=true}` -> 201 `{message}`; `GET /api/messages?task=|lead=` -> `{messages}` (populated from/to name, profileImageUrl, oldest first); `GET /api/messages/recipients?task=|lead=` -> `{people:[{_id,name,role,profileImageUrl}]}`; `GET /api/messages/pending` / `GET /api/messages/waiting` -> `{messages}` (populated task title / lead company); `GET /api/messages/counts` -> `{pending, waiting}`; `POST /api/messages/:id/ack {note}` -> `{message}`.

- [ ] Write e2e block "Acknowledged messages": head sends to member on a task -> member's pending has it, notification `message` stored; outsider member gets 403 on thread and is refused as recipient (400); third party in scope sees thread but ack 403; member acks with note -> sender gets `acknowledged` notification, waiting empties, second ack 409; lead message from rep to their head deep-links (`notification.lead`); requireAck false never appears in pending; reminder scan (set `ACK_REMIND_HOURS=0` in e2e env) sends `ack_reminder` once.
- [ ] Run, expect fail. Implement. Run e2e, expect 44/44. Commit.

### Task 2: Web UI
**Files:** Create `client/src/components/RecordMessages.jsx` (thread + composer, props `{kind:'task'|'lead', id}`), `client/src/components/AckInbox.jsx` (tabs Needs your acknowledgement / Waiting on others, Acknowledge button with optional reply); Modify `client/src/utils/apiPaths.js`, `pages/User/ViewTaskDetails.jsx`, `pages/Sales/LeadDetail.jsx`, `pages/MyWork.jsx`, `components/layouts/NotificationBell.jsx` (lead deep link) and the top bar (badge with pending count linking to My Work).
- [ ] Build client (`npm run build --prefix client`), lint (`npm run lint --prefix client`), click through in a browser. Commit.
