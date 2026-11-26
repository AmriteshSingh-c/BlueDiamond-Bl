# Securing and modularising the live app (branch `secure/netlify`)

Status: **plan only. Nothing in the Firebase project has been changed.**
Project: `bluediamond-21728`, free **Spark** plan (no billing account linked, so nothing can be charged).
Everything below uses only Firestore and e-mail/password sign-in, which are free on Spark. No Cloud Functions, no Storage, no paid add-ons.

## What the live project looks like today (read-only inspection, 2026-11-26)

| Finding | Detail |
| --- | --- |
| Rules | `allow read, write: if request.time < 2027-12-31` on every document: **anyone on the internet can read, change or delete all data** |
| `bldraft` | 619 B/Ls (423 signed). Document id = the raw Job No typed by the user, global and overwritable. `sign` is a string in most documents and a boolean in 12 |
| `user` | 2 documents holding an e-mail and a **plain-text password** (not used by the code; readable by anyone today) |
| `appUsers` | 3 documents, write-only (never read). The real role list lives in each person's browser `localStorage` |
| `consignorProfiles`, `notifications`, `systemSettings` | Present in code; suggestions are global per consignor (shared by all staff), notifications are filtered in the browser, the print-template image is stored as a base64 document |
| Auth | 8 accounts; the app also has a hard-coded local login (SHA-256 hashes in the source) that bypasses Firebase, and keeps plain-text passwords in the browser's `localStorage` |
| Hosting | Netlify (settings live in the Netlify dashboard; no `netlify.toml`) |
| `.env` | Committed to the live branch (it holds only public web config, but it should not be tracked) |

## Target design

All Firebase access goes through `src/services/*` (one module per concern). Components never import `firebase/*`.
A test fails the build if any other file does.

```
src/services/
  firebase.js      the only place the app is created; emulator switch for local testing
  auth.js          Firebase Auth only (no local fallback, no stored passwords)
  profiles.js      users/{uid}: role, active, mustChangePassword
  users.js         admin: add person (secondary auth instance), role, deactivate, reset e-mail
  jobs.js          B/L queries and saves (owner-scoped), admin approve / revise / transfer
  notifications.js revision alerts, owner-scoped
  suggestions.js   private per-staff, per-consignor+consignee history (no cross-customer leak)
  settings.js      print template + layout (admin write), signature image (private)
```

### Collections

| Path | Who can read | Who can write |
| --- | --- | --- |
| `users/{uid}` | that person; the admin (list) | admin only (add, role, active). A person may only clear their own `mustChangePassword` |
| `bldraft/{ownerUid}__{jobId}` | the owner; the admin | owner while unsigned. Admin: only `sign, status, approvedBy, approvedAt, revisionComment, revisionAssignedTo, ownerUid, ownerEmail, updatedAt` |
| `notifications/{id}` | the addressed person only | admin creates; the addressee may only set `read` |
| `users/{uid}/lanes/{laneId}` | that person only (not even the admin) | that person |
| `users/{uid}/parties/{id}` | that person only | that person |
| `systemSettings/billTemplate` | any active person | admin |
| `secure/signature` | any active person | admin |
| anything else | nobody | nobody |

A person with no profile, or `active == false`, gets nothing at all. Rules are enforced on the server and tested live against the Firestore emulator (`npm run test:rules`).

### Suggestions without leaks

Suggestions for ports, vessel, notify party, delivery agent and the other repeat fields come from **one document per (staff member, consignor, consignee) pair**, readable only by that staff member. They appear only when both parties on the form match a pair that person used before, so one customer's history can never show up for another. Consignor / Consignee names are suggested from the person's own address book.

### Search

Staff: type-ahead on their **own** Job Nos only (a prefix query that also filters by owner). The whole collection is never downloaded.
Admin: the approval queue is a query for unsigned jobs; "search" is a prefix query on Job No.

## Migration of the live data (needs your approval before it runs)

1. Local backup (done: `backups/`, git-ignored, passwords left out).
2. Rehearse on the emulator with a copy of the backup.
3. Create `users/{uid}` profiles for the 8 existing accounts (roles taken from the current app: `admin@gmail.com` admin, everyone else staff; `normal@gmail.com` is disabled in Auth and stays inactive).
4. Rewrite each `bldraft` document to `{ownerUid}__{jobId}`: owner = the account matching `lastEdited` (unmatched ones stay admin-only), `sign` normalised to `"true"`/`"false"`, add `jobKey`, `ownerEmail`. Old documents are kept until you confirm the new ones look right.
5. Rebuild each person's suggestion history from their own B/Ls; drop the shared `consignorProfiles`.
6. Move the signature image into `secure/signature`.
7. Deploy the new rules (the previous open rules are saved so they can be restored in seconds).
8. After you confirm: delete the `user` collection (plain-text passwords) and `appUsers`. **Please change those two passwords regardless**, they have been readable by anyone.

## Decisions I made (tell me if you want any of them different)

- **Staff see only their own B/Ls** (your choice). The live app let any staff open and overwrite any job.
- **"Revise"** sends a B/L back to a chosen staff member by transferring ownership to them and notifying them. Admin cannot edit B/L content (the live "Save edits" button changed nothing anyway).
- **No hard delete of people** (that needs Cloud Functions, which Spark cannot run): an admin deactivates a person, which cuts all their access immediately. The Auth account remains but is useless.
- **Password reset** sends a real reset e-mail. The live "Update password" box only changed a local hash, not the real password.
- Plain-text passwords in `localStorage`, hard-coded hashes and the offline login mode are removed.
- The print-template image stays in Firestore (admin only); the signature image moves out of the public website files.
