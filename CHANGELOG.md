# Changelog

## Unreleased — SOHO redesign

### Easier process design (web)
- Describe a process in plain words and AI drafts it on the designer; ask for a change and it is applied, with what
  was added, removed or altered listed and an Undo. Nothing is saved until an admin presses Save, and a new draft is
  not startable until they tick "Can be started". Admins can switch this off in AI settings; it counts towards the
  monthly AI limit. The description, the current design and the names of active people and departments are sent.
- A check before saving points out missing owners or time limits, paths that can stop half way and unconnected steps.
- Ready-made internet-provider designs: new connection, fault repair, disconnection and purchase request.

### 3D look (web)
- A moving 3D network behind every screen and a larger one on sign-in; raised cards, press-down buttons, and page
  blocks that swing into place. Follows the light and dark themes, stops for people who turn motion off, and is left
  out of print.
- 3D views you can turn and click: team workload and departments (Dashboard), process progress, a project's task
  blockers, the sales pipeline funnel, an office plan for bookings, a lead map, person-by-day on Team performance, and
  a Year view on the Calendar. Each can be hidden, and starts hidden on a phone.
- Uses Three.js. The Android app is unchanged.

### Processes (BPM)
- A **Processes** page: admins design repeatable jobs as steps joined by paths, on a drag-and-drop canvas; admins and
  department heads start them and follow them.
- Each step is an ordinary task with an owner, a time limit, a checklist and a form (text, numbers, dates, choices,
  yes/no, photos). Finishing it creates the next step's task and tells its owner. Paths can depend on the answers, and
  paths that apply together run side by side.
- Approval rules per step (by department and by an answer such as an amount) choose who signs it off.
- A late step alerts the department head, then the admins.
- **Reports → Processes**: time per step against its limit, late finishes and what is waiting now.
- The step form is in the web app (it works in a phone's browser); the Android app does not show it yet.

### Ask your AI a question
- A button on every page (web and phone) for admins and heads. It opens a short brief of the page, then a chat that
  answers only from the company's records, shows those records and what was searched, and says when the app does not
  have the data. Heads see only their departments. Phone numbers, emails and ID numbers are never sent to the AI.
- Read-only. Uses the existing AI key, hourly limit and monthly spending limit; admins can switch it off in AI settings.

### Jewellery edition
- An installation set to `EDITION=jewellery` gets five screens: **Showroom** (today's rate, sales, dues, gold with
  karigars, jobs due, birthdays and anniversaries), **Billing** (bills from tagged pieces with making charge, GST,
  old gold and part payment; print and cancel), **Stock**, **Customers** and **Workshop** (job cards and each karigar's
  gold account). ISP installations (the default) are unchanged.
- Demo data for showing customers, on an empty database only:
  `EDITION=jewellery node server/editions/jewellery/seed-demo.js`, then sign in as `owner@demo.example` / `demo1234`.
- A balance can be collected later from the invoice. Counter staff see the bills they made, and open any other by its
  number; only an admin can date a bill in the past.
- GST is charged at `GST_RATE` (default 3%) on the bill. Have an accountant confirm it before real billing.
- A new server is installed as a jewellery one with `EDITION=jewellery` passed to the install script.
- **Billing:** GST tax invoice (shop GSTIN, HSN, CGST/SGST or IGST), estimates, returns with printable credit notes,
  5% job work on repairs, PAN or Form 97 above ₹2,00,000. Cash stays under ₹2,00,000 per buyer per day, and per bill,
  job or scheme.
- **Stock and workshop:** photos, barcode tags, loose metal and stones, tray counts checked by a second person, opening
  and closing checklists, hallmarking batches; job cards with photos and stones, a WhatsApp message when ready, billing
  from the card, and any advance paid back recorded.
- **Buying and schemes:** old gold with seller ID, suppliers and purchases, savings schemes of up to eleven months.
- **Customers and reports:** past orders, enquiries with follow-ups, season invites; sales register and GST summary
  (Excel/CSV), Tally file, stock value and ageing.
- **AI for management only:** morning briefing, questions about the shop, message drafts, reading a supplier bill photo,
  turning a spoken order into a job card. Needs the firm's own API key.
- **Phone app** (`EDITION=jewellery` build): tag scanning, billing, job cards, customers, stock count, assistant.
- **Per-firm installs:** nightly backup, restore, install from a package or on a machine at the shop.
- Counter staff now record old gold under Buying before using it on a bill, and see only their own bills and estimates
  in a customer's history. A repeating task that was missed gets its next copy, and the digest also goes on Sundays.

### Superadmin
- The vendor account is now a hidden **superadmin**. It sees everything, is left out of member lists, pickers, search,
  member reports and the security log, gets none of the alerts sent to all admins, and shows as "System" on old records
  (tasks and leads it already owns are still counted, under that name).
- **Only the superadmin appoints admins**: adding one, changing someone to or from admin (a role picker on the Team
  page), deactivating an admin or resetting an admin's password. Other admins can no longer do these.
- After updating an existing install, sign in as the superadmin and check there is a visible admin on the Team page
  (add one, or change someone's role to Admin).
- A new install can have its own superadmin password: pass `SUPERADMIN_PASSWORD=...` to the install script.

### Daily digest
- Every morning, Monday to Saturday at 8:00 AM India time, each active person gets one message with their day:
  **Due today** (their open tasks due today), **Overdue** (their open tasks past due, with the date) and
  **Waiting for you** (tasks in review they can sign off, booking requests they can decide, messages they still have
  to acknowledge). Up to five items per section, then "+N more". Work they submitted for review is left off their own
  lists. Nobody gets an empty digest.
- Goes out in the app, on WhatsApp and by email (push off by default) under a new **Daily digest** row in notification
  settings, so each person can switch channels off. Tapping it opens My Work. Sent once a day even with several servers.
- Company-wide: `DIGEST_ENABLED=false` turns it off, `DIGEST_TIME=HH:MM` (India time) moves it.

### Admin Settings
- One **Settings** page for admins (replaces *AI Settings* in the menu; the old link opens its AI tab), with three tabs.
  Anything saved there works straight away, no restart. Anything left alone keeps using the server's `.env`, so an
  existing install behaves exactly as before until an admin saves something.
- **Company & branding**: the company name, shown in the header, sign-in page, browser tab and test emails instead of
  "Task Manager". The logo upload moved here from My Profile.
- **Notifications**: the company mailbox (server, port, encryption, login, send-as) with a **Send me a test email**
  button; its password is write-only, stored encrypted like personal mailboxes and never sent back to the browser.
  **Use the server's settings file** goes back to the `.env`. The company WhatsApp sender is picked from a list of
  people (shows who has not linked a phone). Reminder timing: when "due soon" starts, days overdue before escalation,
  hours before an acknowledgement reminder. **Company-wide alert defaults**: which alerts go to which channel for
  everyone who has not chosen for themselves; each person's own choices on My Profile still win.
- **AI**: the AI settings, unchanged. The AI key and model stay in the server `.env` only.
- New endpoints: `GET/PUT /api/settings`, `POST /api/settings/test-email` (admin), `GET /api/branding` (public name).

### Custom repeats
- **Repeat → Custom…** on the task form: every N days (e.g. every 3 days), every N weeks on chosen days (e.g. every 2
  weeks on Mon and Thu, or Mon to Fri for weekdays only), or every N months on a day (e.g. the 15th) or on the
  1st/2nd/3rd/4th/last weekday (e.g. the 2nd Monday). A live line shows the wording and the next date.
- Works like the other repeats: the next copy is created when one is completed, never already overdue, and the calendar
  shows upcoming repeats. A rule on the 31st falls on the last day of shorter months and goes back to the 31st after.
- The task page, calendar, notifications and the mobile badge say the repeat in words ("Repeats on the 2nd Monday of
  every month"). Daily, weekly and monthly tasks are unchanged.

### Comment attachments
- Task comments can carry up to 5 files: photos, PDF, Word, Excel, PowerPoint, CSV, text and zip, 15 MB each (the
  same types and limit as task attachments). A comment can be files only.
- Web: a paperclip beside the comment box; photos show as thumbnails that open full size, other files as a chip with
  the name and size that downloads. Phone app: Camera, Photos and File buttons by the comment box.
- Anyone who can open the task can open its comment files; you can only attach files you uploaded yourself. Name,
  type and size come from the stored file, never from the browser.
- Deleting a comment deletes its files. A files-only comment notifies watchers as "shared 2 files".
- Comment files stay with the comment and are not added to the task's Attachments list.

### Expense claims
- New **Expenses** page for everyone: file a claim with the date, amount (₹), category (Travel, Fuel, Food, Office
  supplies, Client entertainment, Other), what it was for, an optional project, and photos or PDFs of the receipts.
  A receipt is required above ₹500 (`EXPENSE_RECEIPT_ABOVE`). The form says who will decide it.
- **Who approves:** the claimant's department head. A head's own claim, or a claim from a department with no head, goes
  to the admins; the only admin's own claim is approved at once. Admins can decide any claim except their own.
  Decided once; a rejection needs a reason. The claimant can withdraw a claim while it is pending.
- **Paid:** admins mark approved claims paid (Cash, UPI, Bank transfer or Other, a reference and the date). The claimant
  is told at each step (in-app, WhatsApp, email, push; three new rows in notification settings).
- **Never auto-rejected:** the approver is reminded once after 24 hours (`EXPENSE_REMIND_HOURS`) and the admins get it
  after 72 hours (`EXPENSE_ESCALATE_HOURS`), after which it also shows in their *To approve* list.
- **To approve** and **All claims** tabs for heads (their departments) and admins (everyone), with month and status
  filters, and a count badge on the Expenses menu item. Receipts open for whoever can see the claim.
- **Expenses report** in Reports: claimed, pending, approved, paid, owed and rejected per person, by the day the money
  was spent. CSV / Excel too. Heads see their departments only.

### AI summaries for managers
- For admins and heads only, each within their own scope (an admin sees the whole company, a head their departments).
  Members see nothing new. The app counts every number and works out every reason itself; AI only writes the sentences,
  so it can't invent a figure. Task titles and names are sent as data, never as instructions.
- **Today's briefing** on the Dashboard: a few lines on what needs attention, plus **Likely to slip**, the riskiest open
  tasks with the reasons the app found (overdue by N days, blocked for N days, waiting on an unfinished task, no update
  for N days, due soon and barely started, waiting for review, time spent past the estimate, nobody assigned, an
  assignee who is stretched) and who is stretched. Each task links to its page.
- **Department health** on the Dashboard when a department tab is picked in *Who has what*, and **project health** on
  each project page: a short written check plus the tasks at risk.
- **Explain this report** on Reports (not Sales): what stands out, compared with the period just before. The Excel
  download then carries the same summary on a second sheet.
- **Morning message** (off until an admin turns it on): Monday to Saturday at a chosen time (India time), each manager
  gets their own briefing in the app, on WhatsApp and push (email if they switch it on). Sent once a day even with
  several servers. A new **Morning briefing** row in notification settings (managers only).
- **AI Settings** (admin): AI on/off, each feature on/off, the morning message and its time, a monthly spending limit in
  US dollars (AI stops for the rest of the month once reached; the counted facts still show), and this month's usage
  by feature. The AI service and model are never named in the app.
- Server only: `ANTHROPIC_API_KEY` in `.env` turns it on; `AI_MODEL` (default `claude-haiku-5-5`), prices for the limit,
  and `AI_REQUESTS_PER_HOUR` (30) per person. Written summaries are cached for the day (Refresh writes a new one).
- New endpoints under `/api/ai`.

### Resource booking (meeting rooms, equipment, vehicles)
- Admins manage bookable things under **Resources**: name, type (Room, Equipment, Vehicle, Other), location, capacity,
  notes, open for booking on/off, and **Bookings need approval** with the approver picked from a list of people.
  A **Meeting Room** is created on first start.
- Everyone books from **Bookings** or the **Book** button on the Calendar: resource, from/to (any length, up to 30 days),
  purpose. The form lists what already holds that resource on those days and blocks an overlapping choice.
- A resource can never be booked twice: the server checks for overlaps under a short per-resource lock, so two people
  clicking at the same moment can't both win. A request awaiting approval holds its slot; back-to-back slots are fine.
- Needs approval: the approver (or the admins, if the approver is deactivated) is alerted and approves or rejects with
  an optional note; any admin can decide too. Admins and the approver themselves are confirmed at once. The booker
  hears the result. Requests not decided within 24 hours (`BOOKING_APPROVAL_HOURS`), or still pending when their start
  time comes, are rejected automatically and the booker told. Switching approval off confirms what was waiting.
- One reminder to the booker about 30 minutes before the start (`BOOKING_REMIND_MINUTES`).
- The booker or an admin can cancel; an admin cancelling someone's booking tells them.
- Bookings show on the Calendar on every day they span (dashed = awaiting approval) with a show/hide switch.
- **Reports → Resources**: per resource, confirmed bookings, hours, utilisation % of office hours (Mon-Sat, 9 h a day;
  `BOOKING_WORK_DAYS`, `BOOKING_OFFICE_HOURS`), pending, rejected, not approved in time, cancelled. CSV / Excel too.
- New endpoints under `/api/resources` and `/api/bookings`; five new notification events (each switchable per person).

### Acknowledged messages on tasks and leads
- Anyone on a task or lead (member, head or admin) can send one person a **message** about it from the task or lead page,
  with **Ask them to acknowledge** on by default. Anyone active can be messaged; someone who cannot open that task or lead
  sees only the message and the record's name (no link, no access granted), under **My Work → Acknowledgements**, where
  an **All messages** tab keeps every message sent to or by you.
- The recipient is alerted (in-app, WhatsApp, push) and sees it under **My Work → Acknowledgements** and a badge in the top
  bar until they press **Acknowledge** (with an optional short reply). The sender is told when it is acknowledged.
- Unacknowledged after 24 hours (`ACK_REMIND_HOURS`), the recipient is reminded once.
- Every message, with who acknowledged it and when, stays on the task or lead for anyone who opens it later. Messages
  cannot be edited or deleted; they go only with their task or lead.
- New endpoints under `/api/messages` (thread, `recipients`, `pending`, `waiting`, `counts`, `:id/ack`).

### WhatsApp from everyone's own phone
- Each employee links their own WhatsApp from **My Profile → Your WhatsApp**: a QR code on a computer, or WhatsApp's
  pairing code on the phone itself (also in the mobile app's Profile tab). TaskManager creates one gateway account per
  person behind the scenes and keeps its key encrypted (`WHATSAPP_SECRET`).
- Alerts go out from the phone of whoever acted: an employee's own phone messages their department heads, a head's
  messages the admins and the departments they lead, an admin's messages anyone. Everyone else on an alert, and alerts with
  no actor (reminders, escalations), use the optional company number (`WHATSAPP_COMPANY_EMAIL` or `BLASTUP_API_KEY`), else
  stay in-app. A phone that drops off falls back to the company number automatically.
- Admins: **Team → Send WhatsApp** to everyone, a department or chosen people; the Team page shows who has linked.
- New endpoints under `/api/whatsapp` (`me`, `me/link`, `me/pair`, `me/unlink`, `accounts`, `send`).
- `deploy/whatsapp/install-blastup.sh` installs the gateway on the app server; `patch-blastup.py` makes it safe for personal
  phones (no history sync, no stored chats or contacts, no auto-replies, phone keeps its notifications), adds pairing codes,
  Safe Mode tier 5 and an IST sending window, and binds it to 127.0.0.1. Replaces `safemode-ist.sh` and `bind-loopback.sh`.
- `BLASTUP_API_KEY` is no longer required; `BLASTUP_URL` alone turns WhatsApp on.

### Deployment
- Optional plain-http access by server IP (`IP_ACCESS=true` in `deploy/server/install.sh`) for when DNS misbehaves. With
  `COOKIE_SECURE=true` the session cookie is now Secure only on HTTPS requests, so logging in works on both.
- `deploy/server/`: one-command install for a single Ubuntu 24.04 box (firewall, swap, Node 22, local MongoDB 8,
  nginx, Let's Encrypt, systemd service). See `deploy/server/README.md`.
- The server trusts `X-Forwarded-For` from a proxy on the same machine only, so the login throttle sees real client IPs behind nginx.

### Phase 1 — Foundation (security)
- Uploaded files are no longer public. `/uploads` static serving removed; files are stored through a
  storage driver (`local` or `s3`/MinIO/R2) and served by `GET /api/files/:id`, which requires a session
  and the same access as the task that references the file (uploader, admin, assignee, or head of an
  assignee's department). Non-image files download as attachments, with `nosniff`.
- `POST /api/auth/upload-image` now requires authentication; sign-up uploads the photo after the account exists.
- Web sessions use an HttpOnly, SameSite=Lax cookie (`COOKIE_SECURE=true` to add Secure); mobile keeps Bearer tokens.
  Added `POST /api/auth/logout`. The web app no longer keeps the JWT in `localStorage`.
- CORS is closed by default; allowed origins come from `CORS_ORIGINS`.
- Server refuses to start without `JWT_SECRET`; auth failures no longer echo internal error text.
- Profile avatars may only point at our own `/api/files/...` URLs.
- `server/scripts/migrate-uploads.js` converts legacy `/uploads/` URLs on users and tasks (run once on existing data).
- Sign-up is closed by default (`ALLOW_SIGNUP=true` to reopen). The first account on an empty database becomes admin; invite tokens still work.
- Login throttle: 10 failed attempts per IP+email per 15 minutes returns 429 (in-memory, per process).
- Decision: one deployment per company (no `organization` field); tenant isolation = separate database.

### Phase 2 — Core tasks
- Statuses are now To Do, In Progress, Blocked, In Review, Completed, Cancelled. The old "Pending" is renamed
  "To Do"; existing rows are converted automatically on server start (idempotent). Cancelled counts as closed:
  never open, overdue or blocking. Added the Urgent priority. Due date is now optional (recurring tasks still need one).
- Tags (`#website`): normalised, filterable (`?tag=`), `GET /api/tasks/tags`.
- Subtasks (title, assignee, status, due date) embedded on the task: `POST/PUT/DELETE /api/tasks/:id/subtasks`.
  Deliberate deviation from the spec's `parentTask`: embedded subtasks never pollute task lists, counts or scoping.
  A subtask's assignee must already be on the parent task.
- Blocked by: `PUT /api/tasks/:id/blocked-by`. Refuses self/circular links and tasks the caller cannot open.
  A task waiting on unfinished work cannot be started or completed (409 naming what it waits for); lists and
  the detail view carry `waitingFor`.
- Watchers: `PUT /api/tasks/:id/watch`; followers are included in status/comment/update notifications.
- Activity timeline on each task (created, assigned, reassigned, status, priority, due date, comment, attachment,
  completed, reopened, review, blocked, subtask). Lists omit it to stay light.
- UI: tags, subtasks, blocked banner + picker, follow button, status select and timeline on the task page;
  tag filter and Blocked/Cancelled tabs on task lists; relaxed task form (only title + assignee required).

### Pagination
- `GET /api/tasks` pages in the database: `page`, `limit` (default 25, max 500) and a `pagination` block
  `{page, limit, total, pages}`. Priority sorting is now done in the database too, with a stable `_id` tiebreak.
  Added indexes for the common assignee/status/due and newest-first queries.
- Task lists show 24 per page with a pager; the calendar asks for a whole month grid (limit 500); mobile asks for 100
  until it gets infinite scroll.

### Phase 3 — Projects
- New `Project` (name, description, manager, department, members, start/due date, status Planning/Active/On Hold/Completed/Cancelled,
  priority, tags, creator). `GET/POST /api/projects`, `GET/PUT/DELETE /api/projects/:id`.
- Visibility: admins see all; everyone else sees projects they manage, belong to or created, plus every project of a department they
  sit in (404 for the rest). Create: admin or head (a head only inside a department they lead). Edit: admin, manager, creator or the
  department head. Delete: admin only; tasks are kept and simply leave the project.
- Project dashboard numbers (total, completed, in progress, overdue, blocked, due soon, progress %) come from one aggregation shared by
  the list and the detail view. Cancelled tasks are ignored; "blocked" is a Blocked status or an unfinished blocker; undated tasks are never overdue.
- Tasks gain `project` and `department` (validated: a task can only join a project the caller can see). `GET /api/tasks?project=` and
  `?department=` filter, scoped like every task list.
- UI: Projects list (search, status filter, pager, progress cards), project page (stats, members, tasks with pager, edit, delete),
  project/department pickers on the task form, project filter on task lists, project link on the task page, "Projects" in every menu.

### Phase 4 — Productivity
- **My Work** (`/my-work`, every role): tabs All / Today / Upcoming / Overdue / Completed, filters by project, priority and tag, and a
  Quick Add bar (task, assignee, due date, priority). `GET /api/tasks?mine=true` narrows even an admin's wide scope to their own tasks;
  new `open=true` and `assignee=` filters. "Today" uses the browser's day (`tzOffset`), and a task due today is *Due Today*, not overdue.
- Members may now create tasks **for themselves only** (`POST /api/tasks`); assigning to anyone else is still admin/head.
- **Employee dashboard**: Overdue / Due today / In progress / Upcoming / Done this week (`GET /api/tasks/my-dashboard`), each linking into My Work.
  The old dashboard endpoint now uses aggregation instead of loading every task.
- **Manager dashboard** (admin = company, head = department): Open / Overdue / Due today / Blocked / In review / Done this week plus a
  per-employee Open/Overdue table; clicking a name opens that person's tasks (`GET /api/tasks/manager-dashboard`). "Blocked" here is the
  Blocked status.
- **Time tracking** (optional): estimate, actual time, start/stop timer. One running timer per person and per task, claimed atomically
  (two clicks cannot both win); a forgotten timer logs at most 24h; time changes appear in the timeline.
- **Reminders**: none / at due time / 1 hour before / 1 day before / custom, per task. Sent once, from any number of app instances
  (claim by conditional update); changing the due date or reminder re-arms it. Recurring copies inherit the reminder.

### Phase 5 — Views
- **Board** (`/board`): To Do / In Progress / Blocked / In Review / Completed, drag and drop (native HTML5, plus a "Move to" select on every
  card for keyboard and touch). A drop is the normal status change, so the same rules apply (blocked tasks refuse to start, only the
  assigned/permitted can move a card). In Review is never a drop target: drop on Completed and the server routes a task that needs sign-off
  to In Review. Cards snap back with the server's message when a move is refused. Per-column "Show more"; Completed lists the latest finish first.
- **Calendar**: Month / Week / Day views over one feed, `GET /api/calendar?start=&end=` (max 62 days): due tasks, project deadlines and
  *projected* future occurrences of open recurring tasks (they do not exist as rows until the current one completes). Scoped like task lists.
- **Global search** (Ctrl/Cmd+K or the navbar button): tasks, projects, people, departments (`GET /api/search?q=`), keyboard navigable.
  Every kind is scoped: you only find what you could already open; members find only colleagues in their own departments.
- **Saved filters**: name and keep any task-list filter (`/api/saved-filters`, private, max 20, only whitelisted keys stored).
- Task filters grew Employee, Department, "Assigned to me" and due-date presets (overdue / today / this week / next 7 days) for admins and heads;
  the board reuses the same filter bar.

### Phase 6 — Notifications
- **One engine** (`utils/notify.js`): every alert is stored in-app and pushed live, then WhatsApp / email / mobile push are queued per the
  recipient's preferences. Slow or fallible channels never run inside a request.
- **Events** (`utils/notificationPrefs.js`): task assigned, reassigned (whoever is taken off the task), mentioned, due tomorrow, due today,
  overdue, completed, sent for review, approved (to the people who did the work, instead of "completed"), blocked (status Blocked, or a blocker
  link), plus the existing updated / status / comment / escalation alerts.
- **Preferences** (`GET/PUT /api/notifications/preferences`, Profile page): a per-event grid (in-app, WhatsApp, email, push) and a master switch
  for WhatsApp, email and push. Stored as overrides, so new events and changed defaults reach everyone who never touched them. Defaults follow the
  spec (Assigned: in-app + WhatsApp; Overdue: all; Mention: in-app only). Each switch says when nothing is behind it (no number, no SMTP, no device).
- **Email**: plain SMTP through nodemailer (`SMTP_HOST`, `SMTP_FROM`, ...); off when unset.
- **Push**: Expo push for the mobile app. `POST/DELETE /api/notifications/push-token`; devices that change hands move, dead tokens are pruned,
  max five per person. The mobile app does not register tokens yet (Phase 8).
- **@mentions** in comments: the picker sends ids; only people who can open the task are notified (so a mention cannot leak a task), and a
  mentioned person is not also told "new comment".
- **Background jobs** (`utils/jobs.js`): a MongoDB-backed queue with atomic claims, retry with backoff (5 attempts, then parked for a week),
  deferral, and crash recovery (an abandoned job's lock expires). WhatsApp sends share one pacing slot across all instances. The deadline,
  escalation and reminder scans now run under a shared lock, so several instances scan once, not once each. Decision: no Redis; the queue is the
  same shape as BullMQ's, confined to one file, if you ever want to swap it.
- Tests: new `server/test.jobs.js` (queue, concurrent claimers, retries, lock races) runs as part of `npm test`; end-to-end tests use a fake SMTP server
  and a fake Expo service.

### Phase 7 — Reports
- **Reports** (`/reports`, admin and head; `GET /api/reports/:kind`): Tasks, Employees, Departments, Projects. Admin sees the company, a head sees their
  own department. Date range (quick presets or from/to, up to a year) in the caller's timezone.
  - *Tasks*: Created, Completed, Open, Overdue, Blocked, plus a per-day trend on screen.
  - *Employees*: Assigned, Completed, On time, On-time %, Open, Overdue, with each person's departments. On-time % is blank (not 0%) when nothing was finished.
  - *Departments*: Open, Completed, Overdue, Blocked. A task counts for its own department, else the departments of the people it is assigned to;
    an admin also sees a "No department" row.
  - *Projects*: Open, Completed, Overdue, Progress % - the same numbers as the project dashboard (a snapshot of now, so no date range).
  Created/completed follow the range; open, overdue and blocked are always the position right now. Cancelled tasks are never open.
- **Export**: every report downloads as CSV or Excel (`?format=csv|xlsx`) and is the same table as the screen. CSV is UTF-8 with a BOM, and any cell that
  starts with = + - @ is written as text, so a project named like a spreadsheet formula cannot run when the file is opened.
- Fixed: the older "download all tasks" Excel export crashed (500) on a task without a due date, and ignored department scope. It is now scoped and heads may use it.

### Phase 8 — Mobile
- **App rebuilt around the spec's navigation**: Home, My Work, Projects, Alerts, Profile. Also: New/Edit task, Task, Project, Calendar,
  Notification settings, Progress (the old analytics screen). Light theme and the existing login are kept.
- **Home**: the five numbers, tappable into My Work; managers see team numbers, admins company totals.
- **My Work**: All / Today / Upcoming / Overdue / Completed, priority and project filters, Quick Add, infinite scroll (the old `limit=100`
  stopgap is gone), pull to refresh.
- **Task**: status change, done / review / approve / send back, checklist, subtasks, time tracking with timer, blocked banner, follow,
  comments with @mentions, attachments from **camera, photo library or any file**, activity timeline. Admin/head can edit.
- **Create / edit**: only title and an assignee are required; members create for themselves, admin/head assign anyone.
- **Calendar**: month grid with tasks, project deadlines and projected repeats. **Projects**: list and detail with the same dashboard numbers as the web.
- **Push**: the phone registers its Expo token after sign-in and removes it on sign-out; tapping a push opens the task. Needs an EAS project
  id in `app.json` (see `mobile/README.md`). Alerts also poll every 30s and drive the tab badge.
- **Notification settings** on the phone: master switches and a switch per event and channel.
- Runs in a browser too (`react-native-web`) for quick checks; `mobile/test/logic.test.js` covers the pure logic and runs in `npm test`.
- **Server additions for mobile and web**: `POST /api/tasks/:id/attachments` (anyone on the task can attach files *they uploaded*; employees
  could not attach before), `GET /api/files/:id/link` (5-minute, single-file link so a phone can open a protected file without putting its real
  token in a URL), and `GET /api/tasks/company-dashboard` (admin: employees, departments, projects, active projects), now on the admin dashboard.
  The web task page got an **Add files** button.
