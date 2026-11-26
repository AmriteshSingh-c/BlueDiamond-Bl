# Session notes (secure/netlify)

- Base: the live `netlify-deploy` code. My earlier early-main work (UI redesign, editor preview, layout designer) is saved on `wip/modular-on-main` and is NOT in this branch yet.
- Read first: `docs/SECURE-PLAN.md` (what and why), `docs/DATA-MODEL.md` (exact fields and permissions), `docs/CUTOVER.md` (how to go live and roll back).
- Local live check without touching Firebase: `npm run emulators`, then `npm run seed` (loads the backup, sign in with any real e-mail and the password Test#12345), then
  `REACT_APP_USE_EMULATOR=true npm start` (PowerShell: `$env:REACT_APP_USE_EMULATOR="true"; npm start`).
- Nothing has been run against the live project except read-only inspection and backup.
