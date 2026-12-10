# Personal email: updates sent from each person's own mailbox

Approved 2026-12-01. Small change; short design.

## Why

Updates between team members, heads and admins should come from the person who caused them, the same way
WhatsApp already does (each employee links their own phone, `deploy/whatsapp/README.md`). The company's mail
is on Stackmail (`leoprime.in` MX = `mx.stackmail.com`), an ordinary SMTP mailbox, so each person can send
with their own mailbox address and password. The production server reaches `smtp.stackmail.com` on 465 and 587.

## Goals

- A **Your email** card on My Profile (every role), next to **Your WhatsApp**: mailbox address (defaults to
  their login email), mailbox password, **Save & test**. Server fields pre-filled for Stackmail
  (`smtp.stackmail.com`, 465, TLS) with an "Other server" option for host / port / secure.
- Save & test sends the person a test email from that mailbox; settings are stored only if it goes through.
  Connected = green card with **Disconnect**.
- Password stored encrypted (same AES-GCM box as `waKey`, keyed from `WHATSAPP_SECRET` / `JWT_SECRET`),
  `select: false`, never returned to the browser.
- Sending: an alert emails a recipient from the actor's own mailbox when the actor could reach that recipient
  on WhatsApp (`whatsappReach` in `server/utils/notify.js`: member -> their heads; head -> admins and their
  departments; admin -> anyone). Everyone else, and actorless alerts (reminders, escalations), go from the
  company SMTP in `.env` if set, else in-app only.
- If a personal mailbox's login fails at send time: that email goes from the company SMTP instead (if set),
  and the person's card shows "needs reconnecting" until they save again.
- Team page shows who has email connected, alongside WhatsApp.

## Non-goals

- Reading replies or any inbound mail.
- An admin "Send email" broadcast like Send WhatsApp (possible later).
- OAuth / Gmail / Microsoft sign-in.
- Changing which events email by default (stays: due today, overdue, escalations; each person can opt in more).

## Anti-goals

- A mailbox password reaching the browser, logs or an API response.
- An email silently lost because a personal mailbox broke while a company mailbox was available.
- Making email depend on WhatsApp being installed (the reach rule is shared, the gateway is not).

## Approaches considered

- **A. Each person connects their own mailbox (picked).** Truly from their account, lands in their Sent
  folder; matches the WhatsApp design. Costs: the server keeps decryptable passwords; a password change
  breaks sending until they update it.
- **B. One company mailbox "on behalf of" the person** (Reply-To = them). No per-person setup, but not from
  their account. Kept as the fallback for A.
- **C. A, with every person typing their own server details.** Only needed for non-Stackmail staff; folded
  into A as the optional "Other server" fields.

## Left to the builder

- Field names on the user model, endpoint paths, and the shape of the email job payload (it must carry the
  sender's user id, never the password, so queued jobs hold no secrets).
- Moving the seal/open helpers out of `whatsapp.js` into a shared util if that is the smallest diff.
- How "needs reconnecting" is recorded (e.g. a flag set by the email job on an auth error).
- Tests: extend `server/test.integration.js` (it already runs a fake SMTP server) to prove an alert from a
  connected member reaches their head from the member's mailbox, and falls back to the company SMTP on an
  auth failure.
