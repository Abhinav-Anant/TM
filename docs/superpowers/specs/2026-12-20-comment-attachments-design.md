# Comment attachments (spec item 9)

## Why
People share photos of work done, signed PDFs and scans while talking about a task. Today a comment holds text only, so files go to the task's Attachments list, cut off from the conversation that explains them.

## Goals
- Attach up to 5 files to a task comment, on web and in the phone app.
- A comment can be files with no text.
- Photos show as thumbnails that open full size; other files show as a named chip with the size that downloads.
- Same rules as task attachments: same types and 15 MB limit (photos, PDF, Word, Excel, PowerPoint, CSV, text, zip), readable by anyone who can open the task, and you can only attach files you uploaded yourself.
- Deleting a comment deletes its files.
- A files-only comment notifies watchers as "shared N files".

## Non-goals
- Comment files do not appear in the task's Attachments list.
- No editing a comment's files after posting (delete and re-post).
- No in-browser PDF viewer: non-image files keep downloading (the file route forces download for anything but images, which is a deliberate safety rule).

## Approaches
1. **Reuse the existing upload endpoint, store references on the comment (chosen).** Client uploads through `POST /api/tasks/upload`, then posts the comment with `attachments: [url]`. The server checks each url is an `attachment` File uploaded by the poster, and stores `{ url, name, mimeType, size }` taken from the File row. `canReadFile` also looks at `comments.attachments.url`. Smallest change, same security model as `POST /api/tasks/:id/attachments`.
2. Multipart comment endpoint that takes files and text in one request. One round-trip, but a second upload path to keep safe and a different shape from every other place in the app.
3. Store comment files in `task.attachments` and point the comment at them. Mixes the two lists, which is what we don't want.

## Decisions (Claude's calls, Abhinav can change)
- Max 5 files per comment (matches the upload limit per request).
- File details (name, type, size) come from the server's File row, never from the client.
- Admins may attach any attachment file, as in `attachFiles`.
- Files of a deleted comment are removed from storage unless something else (a task's attachments) still points at them.
