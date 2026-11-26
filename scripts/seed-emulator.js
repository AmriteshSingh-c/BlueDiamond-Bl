// Fills the RUNNING local emulators with a first admin, a staff member and the
// signature image, so the app can be tried end to end:  npm run seed
//
// Sign-ins it creates (emulator only, never a real project):
//   admin@gmail.com  / Admin#12345    (administrator)
//   normal@gmail.com / Staff#12345    (staff)
//
// For a REAL project the first administrator is created by hand once:
//   1. Firebase console > Authentication > add the admin's e-mail + password
//   2. Firestore > users > document id = that user's UID, with fields
//      email (string), role = "admin", active = true, mustChangePassword = false
// From then on the admin adds everybody else from the app's Team page.
const fs = require("node:fs");
const path = require("node:path");

const PROJECT = "demo-bluediamond";
const AUTH = "http://127.0.0.1:9199";
const FS = `http://127.0.0.1:8181/v1/projects/${PROJECT}/databases/(default)/documents`;
const HEAD = { "Content-Type": "application/json", Authorization: "Bearer owner" }; // owner = skips rules in the emulator

async function signUp(email, password) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const body = await r.json();
  if (body.localId) return body.localId;
  if (body.error && body.error.message === "EMAIL_EXISTS") {
    const s = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    return (await s.json()).localId;
  }
  throw new Error("Could not create " + email + ": " + JSON.stringify(body));
}

const str = (v) => ({ stringValue: v });
async function put(docPath, fields) {
  const r = await fetch(`${FS}/${docPath}`, { method: "PATCH", headers: HEAD, body: JSON.stringify({ fields }) });
  if (!r.ok) throw new Error(`Could not write ${docPath}: ${await r.text()}`);
}

(async () => {
  const people = [
    ["admin@gmail.com", "Admin#12345", "admin"],
    ["normal@gmail.com", "Staff#12345", "user"],
  ];
  for (const [email, pw, role] of people) {
    const uid = await signUp(email, pw);
    await put(`users/${uid}`, {
      email: str(email),
      role: str(role),
      active: { booleanValue: true },
      mustChangePassword: { booleanValue: false },
      createdBy: str("seed"),
    });
    console.log(`ok  ${role.padEnd(5)} ${email}  (uid ${uid})`);
  }
  const sig = fs.readFileSync(path.join(__dirname, "signature.jpg")).toString("base64");
  await put("secure/signature", {
    dataUrl: str("data:image/jpeg;base64," + sig),
    updatedBy: str("seed"),
  });
  console.log("ok  signature image stored in Firestore (secure/signature)");
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
