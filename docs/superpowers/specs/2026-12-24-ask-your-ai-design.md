# "Ask your AI a question": design (approved 2026-12-24)

## Intent
Managers (admins and heads) can ask anything about company data from any page, and get answers only from that data.
When the data is not there, the assistant says so and says how it can help. Applies to the ISP, jewellery and real
estate apps, web and phone. Screens: the "Manager chat screens" mockups approved by Abhinav.

## Approaches
- **Read-only lookups (picked).** The AI picks from lookups the app provides; the app runs them with the manager's own
  access, counts, and shows the records. Grounded and permission-safe; only answers what a lookup covers.
- Send all data with each question: simple, but does not fit as data grows and the AI miscounts.
- AI writes database queries: flexible, but can get round who may see what.

## How it works
- A button on every page opens a panel (sheet on the phone): a short brief of that page, then a chat.
- Server: `utils/chat.js` (engine, the same file in all three apps), lookups per app, `ai.run()` for the tool loop.
- Grounding: the AI must answer through `give_answer`; every number, quoted string and name in the answer must be in
  the lookup results or the question. One retry, then the records are shown with a plain line written by the app.
  An "answered" reply with no lookup becomes "I don't have that data". This check cannot tell whether a real figure
  was attached to the wrong name, so the records are always shown under the answer.
- Privacy: phone numbers, emails and ID numbers are never sent to the AI; the app may show them in its own tables.
- Read-only. Same model, per-person rate limit and monthly spending limit; new admin switch `chat`.
- Page brief: facts counted by the app, worded by the AI, checked the same way, cached 10 minutes per facts.

## Non-goals
Changing data, AI for members, history saved on the server.
