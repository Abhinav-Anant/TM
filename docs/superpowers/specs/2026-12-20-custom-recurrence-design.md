# Custom task recurrence — design

**Why:** TODO.md / spec item 21 lists Daily, Weekly, Monthly and Custom repeats; only the first three exist. Teams need "every 3 days", "every 2 weeks on Mon and Thu", "weekdays only", "15th of every month" and "2nd Monday of every month".

## Goals
- A `custom` recurrence with a structured rule:
  - every N days
  - every N weeks on a set of weekdays
  - every N months on day D, or on the nth (1st–4th, last) weekday
- Same behaviour as existing repeats: next copy spawns on completion, never already overdue; calendar projects future occurrences.
- One plain-English description ("Repeats on the 2nd Monday of every month") used on the task page, calendar, notifications and mobile badge.

## Non-goals
- End date / occurrence count (easy follow-up).
- A recurrence picker in the mobile app (mobile has none today; it only shows the badge).
- Changing daily/weekly/monthly behaviour.

## Approaches
1. **Structured rule fields next to `recurrence` (chosen).** `recurrence: "custom"` plus `recurrenceRule {every, unit, weekdays, monthMode, monthDay, nth, weekday}`. No new dependency, easy to validate, maps 1:1 to the form, old data untouched.
2. iCal RRULE string + `rrule` library. Covers everything, but adds a dependency, the form still needs its own model, and validation/description of arbitrary RRULEs is harder than the needs above.
3. More fixed presets ("2nd Monday", "every 3 days"). Simplest UI but can never cover the real variety (any N, any weekday set).

## Rules (builder notes)
- Dates are reasoned about as **IST calendar days** (server forces Asia/Kolkata; due dates may be UTC midnight or IST midnight). The time of day of the due date is preserved.
- Next occurrence = first date matching the rule strictly after the current due date (and after "now" when completing late).
- Weeks are Monday-start blocks; "every 2 weeks" counts blocks from the due date's week.
- Month day past month end clamps (31 → 28/29/30); the rule stores the day, so later months return to the 31st.
- Validation: every 1–99; weekdays non-empty for weeks; monthDay 1–31; nth ∈ {1,2,3,4,-1}; weekday 0–6 (0 = Sunday, like JS).
- `recurrenceRule` is null unless `recurrence === "custom"`.
