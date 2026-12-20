# Comment Attachments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let people attach photos, PDFs and other files to task comments on web and mobile.

**Architecture:** Files go through the existing `POST /api/tasks/upload`; `POST /api/tasks/:id/comments` accepts `attachments: [url]`, validates ownership and stores `{url,name,mimeType,size}` on the comment. File read access extends to comment references. Web `TaskComments` and mobile `TaskDetailScreen` gain a picker and a renderer.

**Tech Stack:** Express + Mongoose, React 19 + Tailwind, Expo / React Native.

**Spec:** docs/superpowers/specs/2026-12-20-comment-attachments-design.md

## Global Constraints
- Up to 5 files per comment; types and 15 MB limit = existing `fileUpload` (`server/middleware/uploadMiddleware.js`).
- Only `kind: 'attachment'` files uploaded by the poster (admins: any).
- Error copy: "Comment text or a file is required", "A comment can hold up to 5 files", "You can only attach files you uploaded".

## Review Focus
- Someone who can't open the task fetches a comment file by URL -> 404 (e2e).
- Posting someone else's upload -> 400 (e2e).
- Comment deleted -> its file is gone (404) (e2e).
- Files-only comment -> watcher notification says "shared 1 file" (e2e).
- Old comments without `attachments` still render (web/mobile default to `[]`).

---

### Task 1: Server - comment attachments
**Files:** Modify `server/model/task.model.js`, `server/controller/task.controller.js`, `server/controller/file.controller.js`; Test `server/test.integration.js` (new "Comment attachments" group).
**Produces:** `comment.attachments: [{ url, name, mimeType, size }]`; `resolveOwnUploads(user, urls) -> File[] | { error }` exported from file.controller.js.
- [ ] Write the e2e group: upload png+pdf as member, post comment with text "" + both urls -> 201 and two attachments with server-side names/types; outsider GET of url -> 404; watcher reads it -> 200; another user posting those urls -> 400; 6 urls -> 400; empty text and no files -> 400; watcher notification "shared 2 files"; delete comment -> file 404 for owner.
- [ ] Run `npm run test:e2e`, see it fail.
- [ ] Implement; run again, green.
- [ ] Commit.

### Task 2: Web UI
**Files:** Modify `client/src/components/TaskComments.jsx`.
- [ ] Paperclip button + hidden `<input type=file multiple accept=...>`; chosen files listed as removable chips; on Post upload then comment; Post enabled with text or files.
- [ ] Render attachments: images as 80px thumbnails linking to the url (new tab), others as chip with name + size.
- [ ] `npm run lint --prefix client && npm run build --prefix client`; check in browser.
- [ ] Commit.

### Task 3: Mobile
**Files:** Modify `mobile/src/api.js` (add `uploadFiles(assets) -> urls`), `mobile/src/screens/TaskDetailScreen.js`.
- [ ] Camera / Photo / File chips by the comment box add to a pending list (max 5); Post uploads then comments.
- [ ] Render comment attachments using the existing `Attachment` component.
- [ ] `npm test` (mobile logic) passes; commit.

### Task 4: Docs
- [ ] Tick TODO.md items, CHANGELOG entry, `graphify update .` if available; commit; PR.
