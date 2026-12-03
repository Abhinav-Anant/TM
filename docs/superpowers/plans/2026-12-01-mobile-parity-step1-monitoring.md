# Mobile parity, step 1: admin monitoring — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins and heads can read the four reports, export them as CSV/Excel from the phone, and see who on
their team is behind, with each person's open tasks one tap away; the APK build is documented.

**Architecture:** Two new stack screens in the existing Expo app (`Reports`, `PersonTasks`) plus a Team section
on Home, all calling endpoints that already exist. Date-range and table helpers are pure functions in
`mobile/src/lib/logic.js`, tested in plain Node. Exports download the server's CSV/XLSX with
`expo-file-system` and hand it to the share sheet with `expo-sharing`.

**Tech Stack:** Expo SDK 52, React Native 0.76, React Navigation 7, axios; tests are `node test/logic.test.js`.

**Spec:** `docs/superpowers/specs/2026-12-01-mobile-web-parity-design.md` (section "1. Admin monitoring").
Steps 2–8 get their own plans after this ships.

## Global Constraints

- No server changes. Endpoints used: `GET /api/reports/:kind?from&to&tzOffset[&format=csv|xlsx]`,
  `GET /api/tasks/manager-dashboard` (`{ totals, employees: [{ _id, name, open, overdue, ... }] }`),
  `GET /api/tasks?assignee=<id>&open=true`.
- Report kinds and labels, exactly: `tasks` Tasks, `employees` Employees, `departments` Departments, `projects` Projects.
- Range presets, exactly as the web: `7` Last 7 days, `30` Last 30 days, `90` Last 90 days, `month` This month,
  `lastmonth` Last month. Default `30`. Dates sent as `YYYY-MM-DD`; `tzOffset = new Date().getTimezoneOffset()`.
- `projects` ignores the range (snapshot of now): hide the range picker for it.
- Only `admin` and `head` see Reports and Team (`canManage(user)` in `mobile/src/auth.js`).
- Use the existing kit in `mobile/src/ui.js` (`Section`, `ChipRow`, `Card`, `Button`, `Tile`, `Empty`, `Loading`,
  `ErrorNote`, `notify`) and `colors` from `theme.js`. New dependencies: `expo-file-system`, `expo-sharing` only,
  installed with `npx expo install` so the versions match SDK 52.
- Error copy follows the web: `err.response?.data?.message || 'Could not build this report.'`

## Review Focus

1. **Empty report** (no rows in range) — show `Empty` "Nothing in this range.", not a blank table. (Task 2)
2. **Last month in January** — the range must be December of the previous year. (Task 1 test)
3. **Wide tables** (employees report has ~7 columns) — the table scrolls sideways; text never truncates to "...".
   (Task 2, manual check)
4. **Export where sharing is unavailable** (the browser build) — `notify` "Sharing is not available on this device."
   instead of throwing. (Task 2)
5. **Session expiry during export** — a 401 on the download is a failed export with the server's message, and the
   existing 401 handler still signs the user out. Check the download's `status`, never share an HTML/JSON error
   body as a `.csv`. (Task 2)

---

### Task 1: Range and table helpers

**Files:**
- Modify: `mobile/src/lib/logic.js` (append)
- Test: `mobile/test/logic.test.js` (append)

**Interfaces:**
- Produces:
  - `REPORT_KINDS: [string, string][]` — `[['tasks','Tasks'], ['employees','Employees'], ['departments','Departments'], ['projects','Projects']]`
  - `RANGE_PRESETS: [string, string][]` — the five presets above, in that order.
  - `reportRange(preset: string, now?: Date) => { from: string, to: string }` — `YYYY-MM-DD` via `toDayText`.
  - `cellText(value: any) => string` — `null`/`undefined` → `'—'`, numbers as-is, everything else `String(value)`.
  - `reportFileName(kind: string, format: 'csv'|'xlsx', range: {from,to}) => string` — `${kind}-report-${from}-to-${to}.${format}`.

- [ ] **Step 1: Write the failing tests** (append to `logic.test.js`, add the names to its import)

```js
const now = new Date(2026, 11, 1); // 1 Dec 2026
assert.deepStrictEqual(reportRange('7', now), { from: '2026-11-25', to: '2026-12-01' });
assert.deepStrictEqual(reportRange('30', now), { from: '2026-11-02', to: '2026-12-01' });
assert.deepStrictEqual(reportRange('month', now), { from: '2026-12-01', to: '2026-12-01' });
assert.deepStrictEqual(reportRange('lastmonth', now), { from: '2026-11-01', to: '2026-11-30' });
assert.deepStrictEqual(reportRange('lastmonth', new Date(2027, 0, 15)), { from: '2026-12-01', to: '2026-12-31' }, 'January -> last December');
assert.deepStrictEqual(reportRange('lastmonth', new Date(2026, 2, 31)), { from: '2026-02-01', to: '2026-02-28' }, 'no month rollover');
assert.strictEqual(cellText(null), '—');
assert.strictEqual(cellText(0), '0');
assert.strictEqual(cellText('Sales'), 'Sales');
assert.strictEqual(reportFileName('tasks', 'csv', { from: '2026-11-02', to: '2026-12-01' }), 'tasks-report-2026-11-02-to-2026-12-01.csv');
assert.strictEqual(REPORT_KINDS.length, 4);
assert.strictEqual(RANGE_PRESETS[1][0], '30');
```

- [ ] **Step 2: Run** `cd mobile && npm test` — Expected: FAIL (`reportRange` is not exported).
- [ ] **Step 3: Implement the five exports** in `logic.js`. Build dates with `new Date(y, m, d)` (day 0 of a month
  is the last day of the previous one) so months never roll over; format with the existing `toDayText`.
- [ ] **Step 4: Run** `cd mobile && npm test` — Expected: exits 0, no assertion errors.
- [ ] **Step 5: Commit** `git add mobile/src/lib/logic.js mobile/test/logic.test.js && git commit -m "mobile: report range and table helpers"`

### Task 2: Reports screen with CSV/Excel export

**Files:**
- Create: `mobile/src/screens/ReportsScreen.js`
- Modify: `mobile/src/api.js` (add to `API_PATHS`, add `downloadAndShare`)
- Modify: `mobile/App.js` (register stack screen `Reports`, title "Reports")
- Modify: `mobile/src/screens/HomeScreen.js` (a "Reports" secondary button in `actions` when `canManage(user)`)
- Modify: `mobile/package.json` (via `npx expo install expo-file-system expo-sharing`)

**Interfaces:**
- Consumes: Task 1's `REPORT_KINDS`, `RANGE_PRESETS`, `reportRange`, `cellText`, `reportFileName`.
- Produces:
  - `API_PATHS.REPORT: (kind) => \`/api/reports/${kind}\``
  - `downloadAndShare(path: string, params: object, fileName: string) => Promise<void>` in `api.js` — builds the
    URL from `BASE_URL` + path + query string, downloads with `FileSystem.downloadAsync` into
    `FileSystem.cacheDirectory` with the `Authorization: Bearer <token>` header (token from `AsyncStorage` /
    `TOKEN_KEY`), throws `Error(message)` if `status !== 200` (call `onSessionExpired()` first when 401;
    read the message from the JSON body if parseable, else "Could not download the report."), throws
    `Error('Sharing is not available on this device.')` when `!(await Sharing.isAvailableAsync())`, then
    `Sharing.shareAsync(uri)`. Step 4 (People export) reuses it.

- [ ] **Step 1: Install** `cd mobile && npx expo install expo-file-system expo-sharing` — Expected: both appear in `dependencies`.
- [ ] **Step 2: Add `API_PATHS.REPORT` and `downloadAndShare`** in `api.js` as specified above.
- [ ] **Step 3: Build `ReportsScreen`**: `ChipRow` of kinds; `ChipRow` of presets (hidden for `projects`); loads
  `GET API_PATHS.REPORT(kind)` with `{ ...range, tzOffset }` on every kind/range change; shows `Loading`, `ErrorNote`,
  or, when `rows.length === 0`, `Empty` "Nothing in this range."; otherwise a table: horizontal `ScrollView`,
  header row from `columns[].header`, one row per `rows[]` keyed by `columns[].key`, a bold `totals` row if present,
  each cell `cellText(...)`, column width `columns[].width * 8` px. Two buttons "CSV" and "Excel" (disabled while
  loading or with no report) call `downloadAndShare(API_PATHS.REPORT(kind), { ...range, tzOffset, format }, reportFileName(kind, format, range))`;
  failures go to `notify('Export failed', err.message)`.
- [ ] **Step 4: Register and link**: stack screen `Reports` in `App.js`; Home shows `<Button title="Reports" kind="secondary" …/>` only when `canManage(user)`.
- [ ] **Step 5: Verify against a seeded local server** (`node server/scripts/seed-demo.js`, server on 8000, app via
  `npx expo start` on a LAN device): as admin each of the four reports loads; Last month and Projects (no range
  chips) look right; CSV and Excel open the share sheet and the file opens in a spreadsheet app; as a head the
  numbers are only their department; as a member there is no Reports button. In the browser build, Export shows
  "Sharing is not available on this device."
- [ ] **Step 6: Run** `cd mobile && npm test` — Expected: exits 0.
- [ ] **Step 7: Commit** `git add mobile && git commit -m "mobile: Reports screen with CSV/Excel export"`

### Task 3: Team section on Home and a person's open tasks

**Files:**
- Create: `mobile/src/screens/PersonTasksScreen.js`
- Modify: `mobile/src/screens/HomeScreen.js`
- Modify: `mobile/App.js` (register stack screen `PersonTasks`)

**Interfaces:**
- Consumes: `manager-dashboard` already fetched on Home (`t.data`) — keep `setTeam(t?.data.totals)` and add
  `setPeople(t?.data.employees || [])`.
- Produces: stack route `PersonTasks` with params `{ id: string, name: string }`.

- [ ] **Step 1: Home Team list**: under the team tiles, a `Section` "People" listing each employee as a `Card`
  row: name, "`open` open · `overdue` overdue" (overdue in `colors.danger` when > 0). Keep the server's order
  (most overdue first). Show the first 10 with a "Show all (N)" toggle when there are more. Tap → `navigate('PersonTasks', { id, name })`.
- [ ] **Step 2: `PersonTasksScreen`**: header title = `name`; paginated `FlatList` of `TaskRow`, same paging pattern
  as `ProjectDetailScreen.js:35`, params `{ assignee: id, open: 'true', sortBy: 'dueDate', sortOrder: 'asc', page, limit: PAGE }`;
  `Empty` "No open tasks." when none; tap → `TaskDetail`.
- [ ] **Step 3: Verify (seeded server)**: as admin, People shows everyone sorted by overdue; tapping a person
  lists only their open tasks; a person with no open tasks shows "No open tasks."; as head only their department;
  as member no People section.
- [ ] **Step 4: Run** `cd mobile && npm test` — Expected: exits 0.
- [ ] **Step 5: Commit** `git add mobile && git commit -m "mobile: team list on Home and a person's open tasks"`

### Task 4: Release build docs and version

**Files:**
- Modify: `mobile/README.md` (new section "Build a release APK"; add Reports and People rows to the Screens table)
- Modify: `mobile/app.json` (`expo.version` `1.1.0`, `expo.android.versionCode` `2`)
- Modify: `mobile/.gitignore` (add `android/` and `ios/` — they are generated by prebuild)

- [ ] **Step 1: Write the README section**: prerequisites (JDK 17, Android SDK, `mobile/google-services.json`
  copied in — it is not in git), then:

```powershell
cd mobile
$env:EXPO_PUBLIC_API_URL = "https://<server-address>"
npx expo prebuild --platform android --clean
cd android; .\gradlew assembleRelease
# APK: mobile/android/app/build/outputs/apk/release/app-release.apk
```

  plus one line: bump `version` and `android.versionCode` in `app.json` for every release, or phones refuse the update.
  Note the signing key is the user's own and is not in git.
- [ ] **Step 2: Bump the version and gitignore** as listed above.
- [ ] **Step 3: Verify**: `cd mobile && npx expo config --type public` prints `version: '1.1.0'` and `versionCode: 2`.
- [ ] **Step 4: Commit** `git add mobile && git commit -m "mobile: document the release APK build; v1.1.0"`
- [ ] **Step 5: Release build** — ask the user for the server address (none exists since 2026-11-30), then run the
  README steps. Do not guess an address.
