# Industry editions and a hidden superadmin

Approved direction (2026-12-23). Full plan with reasoning: https://claude.ai/artifact/1hStAwbdSjd5oEj2PkeK22

## Intent
TaskManager will be sold to many firms. ISP is today's app; jewellery is next; garment manufacturing later.

## Decisions
- One repository for development with demo data. A shared core plus a folder per industry; a build packages the core
  and one industry. (Assumed: the owner did not object when this reading was put to them.)
- Every firm is deployed separately, on a dedicated VPS or a machine on its premises, with its own database.
- One mobile app per portal.
- `abhinav@spiderlink.in` is the superadmin in every installation: sees everything, hidden from member lists and logs.
  `sachin@spiderlink.in` is the visible ISP admin.
- AI is for management only (admins and heads). Jewellery counter staff get none.
- Code computes numbers, AI only reads, finds and words; a person confirms before anything is saved or sent.

## Approaches considered
One shared multi-tenant app (leak risk on every query), one copy per firm (chosen), a repository per industry
(every core fix copied by hand).

## Superadmin rules (step 1)
- `superadmin: true` on an ordinary admin account, so existing permission checks keep working.
- Listings, counts and by-id lookups leave the account out unless a query opts in. Names on old records read "System".
- Gets no alerts that go to all admins.
- Only the superadmin creates an admin, changes anyone to or from admin, deactivates an admin or resets an admin's password.
- A firm may have its own superadmin password, fixed when the account is first created (`SUPERADMIN_PASSWORD_HASH`).
- Limit: hiding works inside the app only; someone with access to the server can read the database.

## Order
1 superadmin, 2 editions and installation, 3 customers and gold rate, 4 tagged stock, 5 GST billing (an accountant
signs off before live use), 6 job cards and karigar ledger, 7 jewellery mobile app, 8 remaining AI, 9 garment.
Each step gets its own plan.
