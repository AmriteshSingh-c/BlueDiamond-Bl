// Fills the RUNNING local emulators (npm run emulators) with a copy of the real data
// from the git-ignored backup, so the app can be tried end to end on your own
// computer. Nothing here touches the real Firebase project.
//
//   1. creates Auth emulator accounts with the SAME uids as the real accounts
//      (every account gets the throw-away password  Test#12345  - emulator only)
//   2. runs the migration into the emulator (profiles, B/Ls, suggestion history)
//   3. stores the signature image in secure/signature
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const DAY = process.argv[2] || fs.readdirSync("backups").sort().pop();
const AUTH = "http://127.0.0.1:9199";
const FS = "http://127.0.0.1:8181/v1/projects/demo-bluediamond/databases/(default)/documents";
const PASSWORD = "Test#12345";

(async () => {
  const users = JSON.parse(fs.readFileSync(path.join("backups", DAY, "auth-users.json"), "utf8"));
  for (const u of users) {
    const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
      method: "POST",
      // "owner" is the emulator's admin token: it is what allows choosing the uid
      headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
      body: JSON.stringify({ localId: u.uid, email: u.email, password: PASSWORD, returnSecureToken: false }),
    });
    const body = await r.json();
    if (body.error && body.error.message !== "EMAIL_EXISTS" && body.error.message !== "DUPLICATE_LOCAL_ID") {
      throw new Error(`Could not create ${u.email}: ${JSON.stringify(body.error)}`);
    }
    console.log(`ok  auth ${u.email}`);
  }

  const m = spawnSync(process.execPath, ["scripts/migrate/run.js", "--emulator"], {
    stdio: "inherit",
    env: { ...process.env, MIGRATE_EMU_PORT: "8181" },
  });
  if (m.status !== 0) throw new Error("migration failed");

  const img = fs.readFileSync(path.join(__dirname, "signature-live.jpg")).toString("base64");
  const r = await fetch(`${FS}/secure/signature`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({
      fields: {
        dataUrl: { stringValue: "data:image/jpeg;base64," + img },
        updatedBy: { stringValue: "seed" },
      },
    }),
  });
  if (!r.ok) throw new Error("signature: " + (await r.text()));
  console.log("ok  signature image stored in Firestore (secure/signature)");
  console.log(`\nSign in with any of the e-mails above and the password ${PASSWORD} (emulator only).`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
