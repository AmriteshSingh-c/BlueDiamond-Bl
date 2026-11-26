# Cut-over runbook (live project `bluediamond-21728`, free Spark plan)

Nothing below has been run against the live project yet. Every step that writes needs
`--yes-i-have-approval`, and the owner runs or approves each one.

## Why the order matters
Netlify only builds when you press Deploy, so you control the moment the new app goes
live. The new app needs the new data (profiles, owner ids) and the new rules; the OLD
app cannot work with the new rules. So the data goes first (additive, nothing is
deleted), then the rules and the new app go live **together, within a few minutes**.
Do it when nobody is working (about 10 minutes).

## Before the cut-over (no effect on the live app)
1. Everything green: `npm test` (285), `npm run test:rules` (105), `node --test scripts/migrate` (20), `CI=true npm run build`.
2. Fresh backup (read-only): `node scripts/ops/backup-live.js`
   and the sign-in list: `npx firebase auth:export backups/<date>/auth-users-raw.json --project bluediamond-21728`
   (keep only uid, e-mail, disabled; the raw file contains password hashes, delete it afterwards).
3. Rehearse on the emulator: `node scripts/migrate/rehearse.js`.

## Cut-over
1. **Migrate the data** (creates new documents next to the old ones, deletes nothing, safe to repeat):
   `node scripts/migrate/run.js --live --project bluediamond-21728 --yes-i-have-approval`
2. **Store the signature image privately:**
   `node scripts/ops/upload-signature.js --yes-i-have-approval`
   (Afterwards the admin can replace the signature, and upload an own stamp picture, on the **Sign & stamp** tab. Until then the built-in red Approved stamp prints.)
3. **Push the code** to the branch Netlify builds: `git push origin secure/netlify:netlify-deploy`
   (nothing changes for users until you press Deploy in Netlify).
4. **Deploy the rules** (the old app stops working from this moment):
   `npx firebase deploy --only firestore --project bluediamond-21728`
5. **Netlify > Deploys > Trigger deploy** (about 2 to 3 minutes).
6. Smoke test: sign in as the admin; sign in as a staff member and check their B/L count
   (ram.bdl 158, preethi.bdl 207, prajyot.bdl 252); approve one B/L; request a revision; add a person on the
   User management screen and check they must choose a new password.
7. When everything is confirmed (a few days is sensible): remove the legacy data
   `node scripts/ops/delete-legacy.js` (shows what would go), then add `--yes-i-have-approval`.
   The old un-migrated B/L documents can be removed later in the same way once nobody needs them.

## Roll back (anything goes wrong)
- Rules: `backups/<date>/firestore.rules.live` holds the previous open rules. Save them as `firestore.rules`
  and run the deploy command from step 4 (takes seconds).
- App: Netlify > Deploys > pick the previous deploy > **Publish deploy**.
- Data: the migration only added documents; the original ones are untouched.

## After
- **Change the two passwords that were stored in the `user` collection.** They were readable by anyone.
- Optional hardening (free): restrict the web API key to your Netlify domain (Google Cloud console >
  APIs & Services > Credentials). Do NOT turn sign-up off: the admin creates accounts from the app with
  the normal sign-up call. Strangers who create an account anyway get no profile, so the rules give them nothing.
