# Expense claims with approval — design

Requested by Abhinav, 2026-12-20 (item 11 of the "what next" list: expense / petty-cash claims that reuse the booking approval flow).

## Why

Staff spend their own money on fuel, travel, client lunches and office supplies and today ask for it back over WhatsApp or paper.
The app already routes approvals (tasks: member → head → admin; bookings: approver, approve/reject once, notifications, reminders).
Claims put the money side through the same path so nothing is lost and admins can see what is owed and what was paid.

## Decided (Abhinav)

- **Approver:** the claimant's department head. A head's claim goes to the admins. Admins can decide any claim.
- Accepted as proposed: receipt required above ₹500; statuses Pending → Approved / Rejected → Paid; only admins mark paid
  (method + reference); **no auto-reject** — the approver is reminded after 24 h and the claim is escalated to admins after 72 h;
  an Expenses page (My claims / To approve / All claims) and an Expenses report with CSV/Excel export.
- **Not now:** per-person spending limits, petty-cash float tracking, mileage rates, mobile screens.

## Approaches considered

1. **Generalise Booking into an "approval request" model** shared by bookings and claims. Rejected: bookings have slot locking,
   auto-reject and calendar rules that claims don't; a shared model couples two features for little gain.
2. **Separate `Expense` model + controller that copies the booking pattern** (decide-once with a conditional update, notify(),
   scan in reminders.js, Reports kind). **Picked:** small, isolated, matches what's there, and keeps this branch clear of the
   parallel threads (digest, comment attachments, Settings, recurrence).
3. Claims as a special kind of Task. Rejected: tasks carry statuses, assignees and scoping that don't fit money.

## Rules

- **Claim fields:** spent on (date, not in the future, not over 1 year old), amount in ₹ (> 0, ≤ 10,00,000, 2 decimals), category
  (Travel, Fuel, Food, Office supplies, Client entertainment, Other), description (≤ 300 chars), department (one of the
  claimant's departments; defaults to the first), optional project, receipts (images / PDF, up to 5, uploaded by the claimant).
- **Receipt** required when amount > `EXPENSE_RECEIPT_ABOVE` (default 500).
- **Route** fixed at filing time:
  - claimant heads the chosen department, has role admin/head, or has no department → `admin` route;
  - otherwise `head` route: approvers are the active heads of the claim's department (not the claimant). If that department
    has no active head, the claim falls to the admins.
  - An admin's claim goes to the other active admins; if they are the only admin it is approved at once (self-decided, like an
    admin's own booking).
- **Who decides:** any admin except the claimant; on the head route, any head of the claim's department except the claimant.
  Decide once (conditional update on `status: pending`); a reject needs a note.
- **Who sees a claim:** the claimant, admins, and heads of the claim's department.
- **Withdraw:** the claimant, while pending.
- **Paid:** admins only, on an approved claim: method (Cash, UPI, Bank transfer, Other), reference, paid on date.
- **Reminders** (scan in reminders.js, each sent once per claim): pending for `EXPENSE_REMIND_HOURS` (24) → reminder to the
  approvers; pending for `EXPENSE_ESCALATE_HOURS` (72) → escalation to admins.
- **Notifications:** expense_submitted, expense_approved, expense_rejected, expense_paid, expense_reminder, expense_escalated,
  expense_withdrawn; the bell / email link opens `/expenses`.
- **Receipt files** are readable by whoever can see the claim (extends `canReadFile`).
- **Report** `GET /api/reports/expenses` (admin/head; heads see their departments' claims only): one row per person with
  claimed / approved / paid / pending / rejected totals over the spent-on range; CSV and Excel through the existing export.

## Left to the builder

UI layout follows Bookings.jsx; menu item "Expenses" for everyone with a badge for claims waiting on me.
