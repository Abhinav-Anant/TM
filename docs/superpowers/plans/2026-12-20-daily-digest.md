# Daily Digest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send each active person one morning alert listing today's tasks, overdue tasks and what is waiting on them.

**Architecture:** `server/utils/digest.js` gathers (`digestFor`), words (`digestText`) and schedules (`scanDigests`, job `digest`). The reminder scan calls `scanDigests`; delivery goes through `notify()` under the new `digest` preference event.

**Tech Stack:** Node 22, Express, Mongoose 8, mongodb-memory-server for tests.

**Spec:** docs/superpowers/specs/2026-12-20-daily-digest-design.md

## Global Constraints
- IST everywhere (`istDayKey`, `formatDate`, `IST_OFFSET` from `utils/workTime.js`).
- Monday to Saturday only; default time `08:00`; `DIGEST_ENABLED=false` disables.
- Max 5 items per section, then `+N more`.
- Preference defaults for `digest`: inApp true, whatsapp true, email true, push false.

## Review Focus
- A task assigned only to a head that is In Review must not appear in that head's "waiting" (canReview rule) — test in Task 1.
- Booking requests whose start has passed are not listed — test in Task 1.
- Inactive users get nothing — test in Task 2.
- Before DIGEST_TIME and on Sunday nothing is sent; second scan the same day sends nothing — test in Task 2.
- Completed/cancelled tasks never listed — test in Task 1.

---

### Task 1: gather and word the digest
**Files:** Create `server/utils/digest.js`, `server/test.digest.js`; modify `package.json` (add `node server/test.digest.js` to `npm test`).
**Produces:** `digestFor(user, now = new Date()) -> { dueToday: Task[], overdue: Task[], reviews: Task[], bookings: Booking[], acks: Message[] }`; `digestText(user, digest) -> { title, message } | null`.
- [ ] Failing tests: member with one task due today, one overdue, one completed overdue, one due tomorrow → dueToday 1, overdue 1; head sees In Review task of their member, not one assigned only to themselves; approver sees pending future booking, not past one; acks lists unacked message only. digestText: title `Your day: 1 due today, 1 overdue, 3 waiting for you`; 7 due today → 5 lines + `+2 more`; empty digest → null.
- [ ] Implement; run `node server/test.digest.js` → passes; commit.

### Task 2: schedule, preference, delivery
**Files:** modify `server/utils/digest.js`, `server/utils/notificationPrefs.js`, `server/model/notification.model.js` (type enum `digest`), `server/utils/notify.js` (optional `link` param), `server/utils/reminders.js` (call `scanDigests`), `server/test.integration.js` (`DIGEST_ENABLED: "false"`), `.env.example`.
**Produces:** `scanDigests(now = new Date()) -> number` (users queued); job `digest` `{ userId, day }`.
- [ ] Failing tests: Sunday → 0; before time → 0; at time → queues active users only; second call same day → 0; running the job stores one `digest` notification with the title from digestText; user with nothing gets none.
- [ ] Implement; run `npm test` → passes; `npm run test:e2e` → passes; commit.
