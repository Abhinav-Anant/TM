# Leads: dashboard by department, wider assignment, proposals, follow-up times

Approved 2026-12-07.

## Why
Managers want to see each department's sales pipeline per person over a chosen
period, reps need to hand leads to the right colleague, proposals should live with
the lead, and follow-ups need a time so reps know when to call.

## Design
1. **Who has what** (Admin dashboard): one tab per department (admins: all; heads:
   the ones they head). Columns: Employee | New … Lost (8 stages) | Open tasks |
   Overdue tasks. From–To date range (default last 30 days) counts leads *created*
   in range, grouped by current stage, per owner. Task columns ignore the range.
   Served by extending `GET /api/tasks/manager-dashboard`.
2. **Assignment**: everyone with the Leads screen can set an owner on create and on
   the lead page. Allowed targets: admin -> anyone; others -> active people in a
   department whose `modules` include `leads`, plus (heads) their own departments.
   `GET /api/leads/assignees` serves the picker. Lead leaves the giver's scope after
   handover; history records it.
3. **Proposals**: `Lead.proposals: [File ids]`. Upload section on lead detail, shown
   at stage Proposal and whenever files exist. Types: images, PDF, DOCX, TXT.
   Reuses the task upload storage and size limit. Anyone who can open the lead may
   download.
4. **Follow-up time**: "Next follow-up" becomes `datetime-local` (IST); dates shown
   with time where the follow-up is displayed. Overdue stays day-based.

## Approaches considered
- Separate leads dashboard endpoint vs extending manager-dashboard: extended, one
  fetch, task columns already there.
- Date range on stage-change history vs creation date: creation date (user's pick).
- Creator keeps access after reassign: rejected (user's pick), would need a new field
  and scope change.

## Non-goals
Task due dates elsewhere stay date-only; no in-browser preview of proposal files.
