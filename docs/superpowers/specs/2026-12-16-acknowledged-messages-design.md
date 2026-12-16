# Acknowledged messages on tasks and leads

Approved by Abhinav in the project thread, 2026-12-16.

## Why
Members, heads and admins need to send one person a message about a specific task or lead,
optionally require them to acknowledge it, and know when they did. The conversation must stay
on the task / lead so anyone opening it later can see what was said and acknowledged while the
work was done. Today only task comments with @mentions exist: no acknowledgement, no pending
list, nothing on leads.

## Rules
- A message belongs to exactly one task or one lead, has one sender and one recipient.
- **Recipient must already be able to open that task / lead** (same rule as @mentions:
  a message must never leak a record to someone outside its scope). Sending never widens access.
- Sender must be able to open it too. Any role (member, head, admin) can send.
- "Ask them to acknowledge" is per message, on by default.
- Messages are visible to everyone who can open the task / lead, read-only, never edited or deleted.
- Only the recipient can acknowledge, once, with an optional short reply (<= 500 chars).
- Recipient is notified on send (new event `message`, all channels on by default except email).
- Sender is notified on acknowledgement (event `acknowledged`).
- 24 hours after sending, an unacknowledged message re-notifies the recipient once (event `ack_reminder`).

## Approaches considered
1. **Separate `Message` collection (chosen).** One document per message with task or lead ref.
   Cheap cross-record queries for "needs your acknowledgement" / "waiting on others", one code
   path for tasks and leads, reminder scan is one indexed query.
2. Embed messages in Task and Lead documents (like comments). Pending lists would have to scan
   every task and lead; two copies of the logic.
3. Extend task comments with an ack flag. Leads have no comments, and comments are deletable,
   which breaks the "honest history" requirement.

## Shape
- `Message { task?, lead?, from, to, text (<=2000), requireAck, ackAt, ackNote, remindedAt, timestamps }`.
- API `/api/messages`: `POST /` send; `GET /?task=|lead=` thread; `GET /recipients?task=|lead=`
  people who can be messaged; `GET /pending` my unacknowledged; `GET /waiting` my sent and unacknowledged;
  `GET /counts`; `POST /:id/ack`.
- Notifications gain an optional `lead` ref so lead messages deep-link to `/sales/leads/:id`.
- UI: Messages panel on task details and lead details; "Acknowledgements" panel on My Work with
  "Needs your acknowledgement" and "Waiting on others" tabs; a badge in the top bar.
- Web first; the mobile app follows later (non-goal here).

## Non-goals
Group messages, attachments, editing / deleting, giving access by messaging, mobile UI.
