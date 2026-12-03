# Mobile app: catch up with the web app

## Why

Some people, admins included, sometimes have only a phone. They are stuck today because the Android app
(`mobile/`, Expo / React Native) lacks screens the web app (`client/`) has. Admins in particular need to
**monitor** from the phone. Goal: everything a signed-in user can do on the web, they can do in the app.

## Goals

- Every web feature listed below exists in the app, for the same roles, in this order of need.
- Each step ships on its own (a new APK after each), so step 1 is on phones before step 8 is started.
- No server changes unless a step finds one is unavoidable; the API already does all of this.

## Non-goals

- The live notification stream (`/api/notifications/stream`): push already does that job on a phone.
- Editing or deleting users, and changing a profile photo: the web does not offer these either
  (the server routes are commented out; the photo is only picked at sign-up, and the app has no sign-up).
- Editing lead fields (`PUT /api/leads/:id`) and deleting leads: the web has no UI for them.
- Tablet layouts, iOS polish, dark mode.

## Anti-goals (a failure even if it works)

- A screen shown to someone the server will refuse: hide anything the role or module does not allow.
- Breaking what the app already does (My Work, task detail, push).
- A different-looking "admin corner" bolted onto the app: new screens use the existing kit in `mobile/src/ui.js`
  and `theme.js`.

## Approaches considered

- **A. Native screens (chosen by the user).** New React Native screens calling the existing API. Same look and
  speed as the rest of the app; each step ships separately. Most work (~10-12 screens).
- B. Web pages in a WebView. Fastest, but the pages are desktop layouts, sign-in has to be handed from the app
  (Bearer token) to the web (HttpOnly cookie), and admin screens would feel foreign.
- C. Native for daily work, WebView for rare admin screens. Saves a little; those screens stay awkward on a phone.

## Constraints and facts the builder needs

- Auth: the app sends `Authorization: Bearer <token>`; the server accepts it everywhere (`authMiddleware.js`).
- Roles: `admin`, `head`, `member` (`user.role`). Heads get department-scoped data from the same endpoints.
- Modules: the profile carries `user.modules`; `sales` gates the sales dashboard, `leads` gates the lead
  endpoints (`requireModule`). Mirror the web's `hasModule(user, name)` (`client/src/utils/roles.js`) in the app.
- Navigation: bottom tabs Home / My Work / Projects / Alerts / Profile stay as they are. New screens are stack
  screens in `App.js`, reached from links on Home and Profile (see each step). No sixth tab.
- Web pages are the reference for fields, labels, validation and wording; copy their behaviour, not their layout.
- Pure logic (date ranges, grouping, filters to query params) goes in `mobile/src/lib/logic.js` with asserts in
  `mobile/test/logic.test.js` (`npm test`, plain Node), like the existing code.
- New dependencies: `expo-file-system` and `expo-sharing` (step 1, for exports). Nothing else.

## The steps, in order

Each step lists its screens, the endpoints (all already exist), who sees it, and the web page to copy.

### 1. Admin monitoring: reports and team table
- **Reports** screen (admin, head). Pick kind (tasks / employees / departments / projects) and a date range
  (presets like this week / this month / custom). Shows `GET /api/reports/:kind?from&to&tzOffset` as a list of
  rows plus totals. Buttons **CSV** and **Excel** fetch the same URL with `format=csv|xlsx`, save with
  `expo-file-system`, open the share sheet with `expo-sharing`. Copy: `client/src/pages/Reports.jsx`.
- **Team** table on Home (admin, head): the per-employee list in `manager-dashboard` (`employees[]`) that the web
  dashboard shows and the app currently ignores. Tap a person → My Work-style list of their tasks if the task
  list endpoint supports an assignee filter; otherwise just the numbers. Copy: `client/src/pages/Admin/Dashboard.jsx`.
- Entry: "Reports" link on Home for admin/head.

### 2. Search
- **Search** screen (everyone): one box, `GET /api/search?q=`, results grouped as tasks / projects / people /
  departments; tapping a task or project opens its existing screen. Debounce typing.
  Copy: `client/src/components/CommandPalette.jsx`.
- Entry: a search icon in the header of Home and My Work.

### 3. Sales
- **Sales dashboard** (module `sales`): `GET /api/leads/pipeline`, counts and value per stage.
  Copy: `client/src/pages/Sales/SalesDashboard.jsx`.
- **Leads** list (module `leads`): `GET /api/leads` with the web's filters; **New lead** form → `POST /api/leads`.
  Copy: `client/src/pages/Sales/Leads.jsx`.
- **Lead detail** (module `leads`): `GET /api/leads/:id` (lead, its tasks, history); move stage
  `PUT /api/leads/:id/stage` `{ stage, note, lostReason }`; log a call outcome
  `POST /api/leads/:id/outcome` `{ taskId, outcome, note, nextFollowUp, nextTitle }`.
  Copy: `client/src/pages/Sales/LeadDetail.jsx`, `client/src/utils/leadFormat.js`.
- Entry: a "Sales" section on Home when the user has either module.

### 4. People (manage users)
- **People** screen (admin, head see the list; admin alone gets the actions): `GET /api/users`.
  **Add person** → `POST /api/users` (form as `client/src/components/AddUserModal.jsx`, departments from
  `GET /api/departments`). **Import CSV** → pick a file with `expo-document-picker`, `POST /api/users/import`
  (multipart, field `file`). **Export** users → `GET /api/reports/export/users`, share like step 1.
  WhatsApp linked/not-linked per person from `GET /api/whatsapp/accounts` (admin).
  Copy: `client/src/pages/Admin/ManageUsers.jsx`.
- Entry: "People" link on Home for admin/head.

### 5. Projects: create, edit, delete
- **Project form** (create: admin/head; edit: whoever the project's `canManage` says): `POST /api/projects`,
  `PUT /api/projects/:id`. Delete (admin): `DELETE /api/projects/:id`, with a confirm that says tasks are kept.
  Copy: `client/src/components/ProjectForm.jsx`, `client/src/pages/Projects/ProjectDetail.jsx`.
- Entry: "New project" on the Projects tab; "Edit" / "Delete" on the project screen.

### 6. Departments
- **Departments** screen (admin all; head sees own, read-only): list, create, rename/update (including its
  modules), delete; members list, add member (with head flag), remove member — the `DEPARTMENTS.*` endpoints.
  Copy: `client/src/pages/Admin/ManageDepartments.jsx`.
- Entry: "Departments" link on Home for admin/head.

### 7. Task gaps
- **Board** view: columns per status, move a task by a status picker (no drag on phone), `PUT /api/tasks/:id/status`.
  Copy: `client/src/pages/Board.jsx`. Entry: a List / Board switch on My Work.
- **Saved filters** on My Work: list / save current / delete, `/api/saved-filters`. Copy: `TaskFilters.jsx`.
- **Delete task** (admin) on task detail, confirm first: `DELETE /api/tasks/:id`.
- **Delete comment** (as the web allows) : `DELETE /api/tasks/:id/comments/:commentId`. Copy: `TaskComments.jsx`.
- **Edit blocked-by**: pick tasks, `PUT /api/tasks/:id/blocked-by` `{ blockedBy: [ids] }`. Copy: `TaskExtras.jsx`.

### 8. Smaller items
- **WhatsApp broadcast** (admin): text + recipients (people / a department / everyone), `POST /api/whatsapp/send`.
  Copy: `client/src/components/SendWhatsAppModal.jsx`. Entry: People screen.
- **WhatsApp link by QR**: `POST /api/whatsapp/me/link`, then poll `GET /api/whatsapp/me` and render its `qr`.
  Note: the QR must be scanned by WhatsApp on *another* phone, so the existing pairing-code flow stays the
  default on the phone and QR is the secondary option. Copy: `client/src/components/WhatsAppLink.jsx`.
- **Delete a notification**: swipe or long-press on Alerts, `DELETE /api/notifications/:id`.

## Left to the builder

- Exact screen layouts within the existing kit, empty/error states, which list rows are tappable.
- Whether the Team list in step 1 can open a person's tasks (depends on the task list's filters).
- How a QR string is drawn (prefer an image if the server already sends a data URL; otherwise one small QR lib).
- Version bump in `app.json` per shipped step, and updating `mobile/README.md`'s screen table.

## Testing (builder's call)

There is no production server right now. Each step is tested against a local server seeded with
`server/scripts/seed-demo.js`, with admin, head and member accounts and a department with and one without the
`sales`/`leads` modules, using the app in the browser (`react-native-web`) and on a device on the LAN.

## Building the APK

The user builds APKs locally with Gradle (`npx expo prebuild` then `android/gradlew assembleRelease`); no EAS.
The server address goes in at build time through `EXPO_PUBLIC_API_URL`. There is no production server yet, so
the builder asks the user for the address before each release build rather than guessing one. Write these build
steps into `mobile/README.md` as part of step 1.

## Done means

For each step: the screens work against the real API for admin, head and member (and with/without the sales
modules), forbidden actions are hidden, `npm test` passes, the README table lists the new screens, and an APK
builds.
