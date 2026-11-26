// Live checks of firestore.rules against the Firestore emulator.  npm run test:rules
// No real Firebase project and no credentials are involved.
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-bluediamond",
    firestore: { rules: fs.readFileSync("firestore.rules", "utf8") }, // host/port: FIRESTORE_EMULATOR_HOST
  });
});
after(async () => env && env.cleanup());

// people
const ADMIN = { uid: "adm", email: "admin@gmail.com" };
const ANNA = { uid: "ann", email: "anna@gmail.com" };
const BOB = { uid: "bob", email: "bob@gmail.com" };
const GONE = { uid: "gone", email: "gone@gmail.com" }; // deactivated
const NOBODY = { uid: "nob", email: "nobody@gmail.com" }; // signed in, but no profile

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const prof = (p, role, active = true) =>
      db.collection("users").doc(p.uid).set({ email: p.email, role, active, mustChangePassword: false, createdBy: "adm" });
    await prof(ADMIN, "admin");
    await prof(ANNA, "user");
    await prof(BOB, "user");
    await prof(GONE, "user", false);
  });
});

const db = (p) => env.authenticatedContext(p.uid, { email: p.email }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = (fn) => env.withSecurityRulesDisabled(async (c) => fn(c.firestore()));

const job = (p, jobNo, extra = {}) => ({
  JobNo: jobNo,
  jobKey: jobNo.toLowerCase(),
  Consignor: "ACME",
  Consignee: "GLOBEX",
  typeText: "",
  templateId: "standard",
  sign: "false",
  ownerUid: p.uid,
  ownerEmail: p.email,
  lastEdited: p.email,
  ...extra,
});
const jobId = (p, jobNo) => `${p.uid}__${jobNo}`;
const putJob = (p, jobNo, extra) => seed((d) => d.collection("bldraft").doc(jobId(p, jobNo)).set(job(p, jobNo, extra)));

// ----------------------------------------------------------------- access
test("signed-out visitors get nothing", async () => {
  await putJob(ANNA, "J1");
  await assertFails(anon().collection("bldraft").get());
  await assertFails(anon().collection("bldraft").doc(jobId(ANNA, "J1")).get());
  await assertFails(anon().collection("users").doc("ann").get());
  await assertFails(anon().collection("bltemplates").get());
  await assertFails(anon().collection("secure").doc("signature").get());
});

test("a signed-in account with no profile gets nothing", async () => {
  await putJob(ANNA, "J1");
  await assertFails(db(NOBODY).collection("bldraft").where("ownerUid", "==", NOBODY.uid).get());
  await assertFails(db(NOBODY).collection("bldraft").doc(jobId(ANNA, "J1")).get());
  await assertFails(db(NOBODY).collection("bldraft").doc(jobId(NOBODY, "X")).set(job(NOBODY, "X")));
  await assertFails(db(NOBODY).collection("bltemplates").get());
});

test("a deactivated person gets no data but can still read their own profile", async () => {
  await putJob(GONE, "J1");
  await assertFails(db(GONE).collection("bldraft").where("ownerUid", "==", GONE.uid).get());
  await assertFails(db(GONE).collection("bldraft").doc(jobId(GONE, "J2")).set(job(GONE, "J2")));
  await assertFails(db(GONE).collection("bltemplates").get());
  await assertSucceeds(db(GONE).collection("users").doc("gone").get());
});

// --------------------------------------------------------------- profiles
test("nobody can promote themselves or change their own role/active flag", async () => {
  await assertFails(db(ANNA).collection("users").doc("ann").update({ role: "admin" }));
  await assertFails(db(ANNA).collection("users").doc("ann").update({ active: false, role: "user" }));
  await assertFails(db(ANNA).collection("users").doc("zzz").set({ email: "z@gmail.com", role: "admin", active: true, mustChangePassword: false, createdBy: "ann" }));
  await assertFails(db(ADMIN).collection("users").doc("adm").update({ active: false })); // admin cannot lock themselves out
});

test("staff cannot read other people's profiles or list the team", async () => {
  await assertFails(db(ANNA).collection("users").doc("bob").get());
  await assertFails(db(ANNA).collection("users").get());
  await assertSucceeds(db(ANNA).collection("users").doc("ann").get());
});

test("admin can list the team, add a person, change a role, deactivate and re-activate", async () => {
  await assertSucceeds(db(ADMIN).collection("users").get());
  await assertSucceeds(
    db(ADMIN).collection("users").doc("new").set({ email: "new@gmail.com", role: "user", active: true, mustChangePassword: true, createdBy: "adm" })
  );
  await assertSucceeds(db(ADMIN).collection("users").doc("bob").update({ active: false }));
  await assertSucceeds(db(ADMIN).collection("users").doc("bob").update({ active: true, role: "admin" }));
  // ...and a deactivated Bob really is locked out straight away
  await assertSucceeds(db(ADMIN).collection("users").doc("bob").update({ active: false }));
  await assertFails(db(BOB).collection("bldraft").where("ownerUid", "==", "bob").get());
});

test("admin cannot create a profile with a made-up shape", async () => {
  const users = db(ADMIN).collection("users");
  await assertFails(users.doc("x1").set({ email: "x@gmail.com", role: "superuser", active: true, mustChangePassword: true, createdBy: "adm" }));
  await assertFails(users.doc("x2").set({ email: "x@gmail.com", role: "user", active: true, mustChangePassword: true, createdBy: "someone-else" }));
  await assertFails(users.doc("x3").set({ email: "x@gmail.com", role: "user", active: true, mustChangePassword: true, createdBy: "adm", isOwner: true }));
});

test("a person can clear only their own must-change-password flag", async () => {
  await seed((d) => d.collection("users").doc("ann").update({ mustChangePassword: true }));
  await assertFails(db(ANNA).collection("users").doc("ann").update({ mustChangePassword: false, role: "admin" }));
  await assertSucceeds(db(ANNA).collection("users").doc("ann").update({ mustChangePassword: false }));
  await assertFails(db(ANNA).collection("users").doc("bob").update({ mustChangePassword: false }));
});

// ------------------------------------------------------------------ B/Ls
test("staff see only their own B/Ls; a query must say so", async () => {
  await putJob(ANNA, "J1");
  await putJob(BOB, "J2");
  await assertSucceeds(db(ANNA).collection("bldraft").where("ownerUid", "==", "ann").get());
  await assertFails(db(ANNA).collection("bldraft").get()); // would include Bob's
  await assertFails(db(ANNA).collection("bldraft").where("ownerUid", "==", "bob").get());
  await assertFails(db(ANNA).collection("bldraft").doc(jobId(BOB, "J2")).get());
  const mine = await db(ANNA).collection("bldraft").where("ownerUid", "==", "ann").get();
  if (mine.size !== 1) throw new Error("expected exactly Anna's own B/L, got " + mine.size);
});

test("asking about a missing B/L: fine in your own id space, refused in anybody else's (no probing)", async () => {
  await putJob(BOB, "EXISTS");
  await assertSucceeds(db(ANNA).collection("bldraft").doc(jobId(ANNA, "NOT-YET")).get());
  await assertFails(db(ANNA).collection("bldraft").doc(jobId(BOB, "NOT-YET")).get()); // missing
  await assertFails(db(ANNA).collection("bldraft").doc(jobId(BOB, "EXISTS")).get()); // exists: same answer
  await assertSucceeds(db(ADMIN).collection("bldraft").doc(jobId(BOB, "NOT-YET")).get());
});

test("the same Job No for two staff members never collides or leaks", async () => {
  await putJob(ANNA, "J1");
  await assertSucceeds(db(BOB).collection("bldraft").doc(jobId(BOB, "J1")).set(job(BOB, "J1")));
  // Bob cannot write into Anna's document id, nor claim to be its owner
  await assertFails(db(BOB).collection("bldraft").doc(jobId(ANNA, "J1")).set(job(BOB, "J1")));
  await assertFails(db(BOB).collection("bldraft").doc(jobId(ANNA, "J1")).set(job(ANNA, "J1")));
});

test("staff create unsigned B/Ls with their own id and e-mail only", async () => {
  const col = db(ANNA).collection("bldraft");
  await assertSucceeds(col.doc(jobId(ANNA, "A1")).set(job(ANNA, "A1")));
  await assertFails(col.doc(jobId(ANNA, "A2")).set(job(ANNA, "A2", { sign: "true" })));
  await assertFails(col.doc(jobId(ANNA, "A3")).set(job(ANNA, "A3", { lastEdited: "someone@else.com" })));
  await assertFails(col.doc(jobId(ANNA, "A4")).set(job(ANNA, "A4", { ownerUid: "bob" })));
  await assertFails(col.doc("A5").set(job(ANNA, "A5"))); // id must carry the owner
  await assertFails(col.doc(jobId(ANNA, "A6")).set(job(ANNA, "A6", { secretNote: "x" }))); // unknown field
  await assertFails(col.doc(jobId(ANNA, "A7")).set(job(ANNA, "A7", { typeText: "hacked" })));
  await assertFails(col.doc(jobId(ANNA, "A8")).set(job(ANNA, "A8", { Description: "x".repeat(6001) })));
  await assertFails(col.doc(jobId(ANNA, "A9")).set(job(ANNA, "A9", { jobKey: "different" })));
});

test("staff can edit their own unsigned B/L but never sign, re-assign or delete it", async () => {
  await putJob(ANNA, "J1");
  const ref = db(ANNA).collection("bldraft").doc(jobId(ANNA, "J1"));
  await assertSucceeds(ref.set(job(ANNA, "J1", { Consignor: "EDITED" })));
  await assertFails(ref.update({ sign: "true" }));
  await assertFails(ref.update({ ownerUid: "bob" }));
  await assertFails(ref.delete());
});

test("staff cannot touch another person's B/L", async () => {
  await putJob(ANNA, "J1");
  const ref = db(BOB).collection("bldraft").doc(jobId(ANNA, "J1"));
  await assertFails(ref.update({ Consignor: "x" }));
  await assertFails(ref.delete());
});

test("a signed B/L is locked for its owner", async () => {
  await putJob(ANNA, "J1", { sign: "true", signedBy: "admin@gmail.com", signedAt: "x" });
  await assertFails(db(ANNA).collection("bldraft").doc(jobId(ANNA, "J1")).set(job(ANNA, "J1", { Consignor: "late edit" })));
  await putJob(ANNA, "J2", { sign: true }); // legacy boolean form is locked too
  await assertFails(db(ANNA).collection("bldraft").doc(jobId(ANNA, "J2")).update({ Consignor: "late edit", lastEdited: ANNA.email }));
});

test("admin reads every B/L and the unsigned queue", async () => {
  await putJob(ANNA, "J1");
  await putJob(BOB, "J2");
  await assertSucceeds(db(ADMIN).collection("bldraft").where("sign", "in", ["false", false]).get());
  const all = await db(ADMIN).collection("bldraft").get();
  if (all.size !== 2) throw new Error("admin should see both, saw " + all.size);
});

test("admin can sign and revoke but cannot change content, impersonate or delete", async () => {
  await putJob(ANNA, "J1");
  const ref = db(ADMIN).collection("bldraft").doc(jobId(ANNA, "J1"));
  await assertSucceeds(ref.update({ sign: "true", signedBy: "admin@gmail.com", signedAt: "now" }));
  await assertSucceeds(ref.update({ sign: "false", signedBy: null, signedAt: null }));
  await assertFails(ref.update({ sign: "true", signedBy: "someone@else.com", signedAt: "now" }));
  await assertFails(ref.update({ Consignor: "tampered" }));
  await assertFails(ref.update({ ownerUid: "adm" }));
  await assertFails(ref.delete());
  await assertFails(db(ADMIN).collection("bldraft").doc(jobId(ADMIN, "N1")).set(job(ADMIN, "N1"))); // admin is not staff
});

// ------------------------------------------- private suggestion history
test("suggestion history is private to its owner, even from the admin", async () => {
  await seed((d) => d.collection("users").doc("ann").collection("lanes").doc("L1").set({ fields: { PortOfLoading: {} } }));
  await seed((d) => d.collection("users").doc("ann").collection("parties").doc("P1").set({ key: "acme", name: "ACME", text: "ACME", n: 1, j: "x" }));
  await assertSucceeds(db(ANNA).collection("users").doc("ann").collection("lanes").doc("L1").get());
  await assertSucceeds(db(ANNA).collection("users").doc("ann").collection("parties").get());
  await assertFails(db(BOB).collection("users").doc("ann").collection("lanes").doc("L1").get());
  await assertFails(db(BOB).collection("users").doc("ann").collection("parties").get());
  await assertFails(db(ADMIN).collection("users").doc("ann").collection("lanes").doc("L1").get());
  await assertFails(db(ADMIN).collection("users").doc("ann").collection("parties").get());
  await assertFails(db(BOB).collection("users").doc("ann").collection("lanes").doc("L2").set({ fields: {} }));
  await assertSucceeds(db(ANNA).collection("users").doc("ann").collection("lanes").doc("L2").set({ fields: {} }));
  await assertFails(db(GONE).collection("users").doc("gone").collection("lanes").doc("L1").get());
});

// ------------------------------------------- layouts and the signature
test("layouts: everyone active reads, only the admin writes", async () => {
  const t = { name: "L", pages: {}, updatedBy: "admin@gmail.com", updatedAt: "x" };
  await assertSucceeds(db(ADMIN).collection("bltemplates").doc("t1").set(t));
  await assertSucceeds(db(ANNA).collection("bltemplates").get());
  await assertFails(db(ANNA).collection("bltemplates").doc("t2").set(t));
  await assertFails(db(ANNA).collection("bltemplates").doc("t1").delete());
  await assertFails(db(ADMIN).collection("bltemplates").doc("t3").set({ ...t, evil: 1 }));
  await assertSucceeds(db(ADMIN).collection("bltemplates").doc("t1").delete());
});

test("signature image: everyone active reads, only the admin writes, size limited", async () => {
  const sig = { dataUrl: "data:image/jpeg;base64,AAAA", updatedBy: "admin@gmail.com", updatedAt: "x" };
  await assertSucceeds(db(ADMIN).collection("secure").doc("signature").set(sig));
  await assertSucceeds(db(ANNA).collection("secure").doc("signature").get());
  await assertFails(anon().collection("secure").doc("signature").get());
  await assertFails(db(ANNA).collection("secure").doc("signature").set(sig));
  await assertFails(db(ADMIN).collection("secure").doc("signature").set({ ...sig, dataUrl: "x".repeat(130000) }));
});

test("any other path is closed", async () => {
  await assertFails(db(ADMIN).collection("anything").doc("x").set({ a: 1 }));
  await assertFails(db(ADMIN).collection("secure").doc("other").set({ a: 1 }));
});
