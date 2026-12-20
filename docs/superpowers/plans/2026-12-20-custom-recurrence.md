# Custom Recurrence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `custom` repeat (every N days / N weeks on weekdays / N months on day D or nth weekday) to tasks.

**Architecture:** Pure rule maths lives in `server/utils/recurrence.js` (server) and a mirrored `client/src/utils/recurrence.js` (form preview + wording). The task model gets `recurrenceRule`; spawn/calendar pass it through. Mobile gets the wording helper only.

**Tech Stack:** Node 22, Express, Mongoose 8, React 19, plain `node:assert` tests.

**Spec:** `docs/superpowers/specs/2026-12-20-custom-recurrence-design.md`

## Global Constraints
- No new dependencies.
- daily/weekly/monthly behaviour and existing tests unchanged.
- Day maths on IST calendar days; due date's time of day preserved.
- weekday numbers 0 = Sunday … 6 = Saturday; nth ∈ {1,2,3,4,-1}; every 1–99; monthDay 1–31.

## Review Focus
- Due date stored as IST midnight (18:30Z the day before) must still pick the right weekday — test in Task 1.
- Due date not itself matching the rule (due Wed, rule Mon/Thu) → first matching date after it — Task 1.
- Completing very late (months) on a sparse rule must terminate and land in the future — Task 1.
- Switching a task from custom back to weekly clears the rule; invalid rule → 400 — Task 2.
- 31st-of-month rule returns to the 31st after a short month — Task 1.

---

### Task 1: Rule maths (server)
**Files:** Modify `server/utils/recurrence.js`, `server/test.smoke.js`
**Produces:** `RECURRENCES` now includes `"custom"`; `normalizeRule(rule) -> {rule} | {error}`; `nextDueDate(dueDate, recurrence, now?, rule?)`; `occurrencesBetween(dueDate, recurrence, from, to, cap?, rule?)`; `describeRecurrence(recurrence, rule) -> string`.
- [ ] Tests: every 3 days from 10 Jan → 13 Jan; weekly Mon+Thu from Wed 7 Jan 2026 → Thu 8 Jan, then Mon 12 Jan; every 2 weeks Mon from Mon 5 Jan → 19 Jan; IST-midnight due (2026-01-06T18:30Z = Wed 7 Jan IST) → Thu 8 Jan IST (2026-01-07T18:30Z); monthly day 31 from 31 Jan → 28 Feb, from 28 Feb → 31 Mar; 2nd Monday from 1 Jan 2026 → 12 Jan, from 12 Jan → 9 Feb; last Friday from 1 Jan → 30 Jan; every 3 months on day 15 from 15 Jan → 15 Apr; late completion skip; occurrencesBetween with rule; normalizeRule rejects bad input; describeRecurrence wording.
- [ ] Run `node server/test.smoke.js` → fails. Implement. Run → passes. Commit.

### Task 2: API + model + spawn + calendar
**Files:** `server/model/task.model.js`, `server/controller/task.controller.js`, `server/controller/calendar.controller.js`, `server/test.integration.js`
- [ ] Integration test: create custom task (2nd Monday), 400 on bad rule and custom w/o rule; complete → next copy has the rule and due date; update to weekly → rule null; calendar projects custom occurrences.
- [ ] Implement; run `npm run test:e2e`; commit.

### Task 3: Web form, task page, calendar wording
**Files:** `client/src/utils/recurrence.js` (+ `client/test/recurrence.test.mjs`, add to `npm test`), `client/src/utils/data.js`, `client/src/pages/Admin/CreateTask.jsx`, `client/src/components/RecurrencePicker.jsx`, `client/src/pages/User/ViewTaskDetails.jsx`
- [ ] Test describe + next-preview helpers; implement; picker UI; lint + build; commit.

### Task 4: Mobile badge
**Files:** `mobile/src/lib/logic.js`, `mobile/test/logic.test.js`, `mobile/src/screens/TaskDetailScreen.js`
- [ ] Test `describeRecurrence` port; use it in the badge; commit.
