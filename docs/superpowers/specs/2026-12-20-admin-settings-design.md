# Admin Settings area (spec item 31)

## Intent
Admins manage the company's setup from one screen instead of asking someone to edit the server's `.env`
and restart. Abhinav picked this (item 6 of the 2026-12-20 list): "manage notification channels, AI and
branding from one screen instead of env files".

## Goals
- One admin page, **Settings** (`/admin/settings`), with three tabs: Company & branding, Notifications, AI.
- Saved values take effect without a restart. Anything not saved falls back to today's `.env` value, then
  to the built-in default, so an existing deployment behaves exactly as before until an admin saves something.
- Company name replaces the hard-coded "Task Manager" in the header, sign-in page, browser tab and the
  company mailbox's email subjects.
- Company email (SMTP): host, port, TLS, login, from-address, password (write-only, sealed with secretBox
  like personal mailboxes), "Send test email" to the admin.
- WhatsApp company sender: pick a person from a list (replaces `WHATSAPP_COMPANY_EMAIL`).
- Reminder timing: due-soon window (hours), escalate after (days overdue), acknowledgement reminder (hours).
- Company-wide alert defaults: event x channel table. Each person's own overrides on My Profile still win.
- AI tab: the existing AI settings screen, moved. It also shows whether the server has an AI key.

## Non-goals
- No editing of server plumbing: Mongo URI, JWT/WhatsApp secrets, gateway URL (`BLASTUP_URL`), storage
  driver, CORS, ports, reminder scan interval, job polling.
- The AI key and model stay in `.env` only. Never accepted, stored or shown by the app.
- Anything the parallel threads add (daily digest, comment attachments, custom recurrence, expense claims).
- Mobile app screens (admins use the web app for setup).

## Anti-goals
- A secret ever coming back to the browser (SMTP password, gateway keys, AI key).
- A fresh install, or production right after deploy, behaving differently before anyone saves.

## Approaches
1. **DB settings document with `.env` fallback, cached in memory (chosen).** One `AppSetting` document;
   a small module resolves effective values (saved > env > default), keeps them in memory, reloads after
   every save and every 30 s (so a second server instance catches up). Senders read the cache synchronously.
2. Rewrite the `.env` file from the app and restart. Rejected: the app would need write access to its own
   config and a restart hook; a typo could stop the server.
3. Read-only status page that shows what `.env` holds. Rejected: does not remove the need to edit files.

## Decisions
- Password: write-only and encrypted (recommended on the decision card; switchable to `.env`-only by
  dropping the password field).
- AI settings keep their own document and API (`/api/ai/settings`); the AI tab just hosts that screen.
- `/admin/ai-settings` redirects to `/admin/settings?tab=ai`. The menu entry "AI Settings" becomes "Settings".
- The logo uploader moves from My Profile to the branding tab.
- Saves are recorded in the security log as "settings changed" with the section names, never values.

## Left to the builder
- Exact layout within each tab, field hints, validation limits (window 1-168 h, escalate 1-30 days,
  ack reminder 1-168 h, company name up to 60 characters).
