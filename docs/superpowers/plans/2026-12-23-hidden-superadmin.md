# Hidden superadmin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans.

**Goal:** A hidden superadmin who alone manages admins.
**Architecture:** A `superadmin` flag on User, excluded by Mongoose query middleware unless a query opts in with
`.setOptions({ withSuperadmin: true })`. `find` by `_id` (populate, name lookups) still returns it; its name is "System".
**Spec:** ../specs/2026-12-23-industry-editions-design.md

## Global Constraints
- The hard-coded default admin in server/index.js is intentional; keep it.
- A password changed in the app is never overwritten at boot.

## Review Focus
- Signing in, profile, own settings and file links still work for the superadmin.
- A record referencing the superadmin still renders (name "System", never null).
- A by-id request for the superadmin answers 404.
- A portal admin cannot promote, demote, deactivate or reset an admin.
- A second boot does not create a second account or reset the password.

### Task 1: model and boot
Files: `server/model/user.model.js`, `server/utils/superadmin.js`, `server/index.js`, test `server/test.superadmin.js`.
Produces: `ensureSuperadmin(User, { email, hash }): Promise<void>`; query option `withSuperadmin`.
- [ ] Failing test, implement, pass, commit

### Task 2: API rules
Files: auth, user, notification, email, whatsapp, file controllers; `server/routes/user.route.js`; e2e.
Produces: `PUT /api/users/:id/role { role }` (superadmin only); `superadmin` on login and profile replies.
- [ ] Failing e2e, implement, pass, commit

### Task 3: web, install, docs
Files: `ManageUsers.jsx`, `AddUserModal.jsx`, `UserCard.jsx`, `deploy/server/install.sh`, `.env.example`, CHANGELOG.
- [ ] Implement, lint, build, check in a browser, commit
