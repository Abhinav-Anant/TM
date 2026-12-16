# Resource booking: design

## Why
Staff share meeting rooms, projectors and company cars. Today nobody can see who has what, so the same room gets double-booked and approvals happen over chat. Abhinav wants admins to list bookable resources, some of which need a named person's approval, and everyone to see bookings on the Calendar.

## Decided (Abhinav, 2026-12-16)
- Admins add, edit and deactivate resources. "Meeting Room" exists by default.
- Each resource has "Needs approval" and, when on, an approver picked from a dropdown of users (any active user).
- Everyone can book. A resource can never have two overlapping bookings. A pending request holds its slot.
- Bookings show on the Calendar (pending looks different from approved). Everyone sees who booked what.
- Requests not decided within 24 hours are rejected automatically.
- Reminder to the booker before the booking starts.
- Utilisation report.
- Not now: recurring bookings, buffer time, backup approver, link to task/project, booking rules, mobile app.

## Approaches
1. **Own collections + server-side lock per resource (chosen).** `Resource` and `Booking` collections; creating a booking takes a short per-resource lock (`lockedUntil` on the resource, claimed with a conditional update), checks overlap, inserts, releases. Works on the single standalone MongoDB in production (no replica set, so no transactions).
2. Bookings as Tasks with a category. Reuses the calendar for free but drags task statuses, assignees and reports along with it, and gives no clean overlap check.
3. Overlap check without a lock. Two people clicking at the same moment could both win, which is exactly what "can not be booked twice" rules out.

## Rules
- Resource: name (unique, case-insensitive), type (Room, Equipment, Vehicle, Other), location, capacity, notes, active, requiresApproval, approver.
- Booking: resource, bookedBy, start, end, purpose (required, up to 300 chars), status pending | approved | rejected | cancelled, decision by/at/note, autoRejected, reminderSentAt.
- Start before end, start not in the past (5 min grace), at most 30 days long, resource active.
- Pending and approved block the slot; touching end/start (10:00-11:00 then 11:00-12:00) is allowed.
- No approval needed, or the booker is the approver or an admin: approved at once.
- Otherwise pending; the approver is notified (admins if the approver is missing or deactivated). The approver or any admin approves or rejects with an optional note. The booker hears either way.
- Pending for 24h (env `BOOKING_APPROVAL_HOURS`), or still pending when its start time arrives: rejected automatically, booker told.
- Reminder `BOOKING_REMIND_MINUTES` (default 30) before start, approved bookings only, once.
- Booker or admin can cancel a pending or approved booking that hasn't ended. If an admin cancels someone else's booking, the booker is told.
- Turning approval off approves that resource's pending requests. Changing the approver moves pending requests to the new one.
- A resource with bookings can only be deactivated, not deleted.

## Utilisation report
New "Resources" kind on Reports (admin/head; CSV and Excel like the others). Per resource over the range: approved bookings, hours booked (clipped to the range), utilisation % of office hours (Mon-Sat, 9 hours a day, env `BOOKING_OFFICE_HOURS`, `BOOKING_WORK_DAYS`), pending, rejected (of which automatic), cancelled.

## Screens
- Admin menu: **Resources** (list, add/edit modal, approver dropdown, active switch).
- Everyone: **Bookings** page (Book button, tabs My bookings / Needs my approval / All upcoming, approve/reject/cancel) and a Book button on Calendar.
- Booking form shows the chosen resource's bookings that day, so people pick a free time; a clash returns who holds the slot.
- Calendar: bookings on each day they span, own colour, pending dashed, a show/hide toggle.
