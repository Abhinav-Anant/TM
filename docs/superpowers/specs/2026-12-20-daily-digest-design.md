# Daily digest — design

## Why
Staff and managers live on WhatsApp and their phones. One morning message that says "here is your day" (what is due, what slipped, what is waiting on you) replaces opening the app to find out, and catches things before they become escalations. The notification engine (in-app, WhatsApp, email, push, per-person preferences, Mongo job queue, once-a-day claim pattern from the morning briefing) already does the delivery.

## What each person gets
Once a day, Monday to Saturday, at `DIGEST_TIME` (IST, default `08:00`), every active user with something to report gets one alert:

- **Title:** `Your day: 3 due today, 2 overdue, 1 waiting for you` (zero parts left out).
- **Due today:** their open tasks (assigned to them) due on today's IST calendar day.
- **Overdue:** their open tasks due before today, each with its due date (DD/MM/YYYY).
- Work they submitted for review (In Review) is left off their own lists: it is waiting on the reviewer.
- **Waiting for you:**
  - tasks *In Review* they can sign off (`canReview`: admin, task creator, head of an assignee's department, never work only they were assigned);
  - pending booking requests they can decide (resource approver, or any admin), whose start is still ahead;
  - messages sent to them that still need acknowledging.
- Up to 5 items per section, then `+N more`. Link goes to My Work.
- Nothing in any section: no message.

## Controls
- New preference event `digest` ("Daily digest") on everyone's Profile notification table. Defaults: in-app on, WhatsApp on, email on, push off.
- Company-wide: `DIGEST_ENABLED` (default on; `false` turns it off) and `DIGEST_TIME` (`HH:MM` IST). Admin Settings (separate thread) may surface these later.

## Approaches considered
1. **Reuse the reminder scan + a once-a-day claim, queue one job per user (chosen).** Same shape as the morning briefing: safe with several instances and restarts, work is off the scan.
2. Per-user send time stored on the user. More flexible, but adds UI and a time picker nobody asked for; can come later.
3. A cron library. New dependency, and still needs the multi-instance claim we already have.

## Non-goals
Expense claims in "Waiting for you" (another thread; add a section when it lands). HTML email. Per-person send time. AI wording.

## Builder's calls
- The day is claimed with the shared Lock collection (`digest:<YYYY-MM-DD>`, held for 2 days), so the scan sends at most once per day.
- e2e runs with `DIGEST_ENABLED=false` so the digest does not add alerts to other features' counts; the digest has its own test file against in-memory Mongo.
