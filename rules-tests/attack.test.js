// RED-TEAM checks of firestore.rules against the Firestore emulator.  npm run test:rules
// Every test here is an attack (or a positive control proving the harness is valid).
// A test named "FINDING ..." asserts the SECURE behaviour; if it fails, the rules have a real gap.
// A test named "RISK ..." documents something the spec allows but that is worth a second look.
// Uses its own emulator project id so it can run in parallel with rules.test.js without clobbering it.
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");
const firebase = require("firebase/compat/app");
require("firebase/compat/firestore");
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");

const FieldValue = firebase.firestore.FieldValue;

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-bluediamond-attack",
    firestore: { rules: fs.readFileSync("firestore.rules", "utf8") },
  });
});
after(async () => env && env.cleanup());

// people
const ADMIN = { uid: "adm", email: "admin@gmail.com" };
const ADMIN2 = { uid: "adm2", email: "admin2@gmail.com" };
const ANNA = { uid: "ann", email: "anna@gmail.com" };
const BOB = { uid: "bob", email: "bob@gmail.com" };
const GONE = { uid: "gone", email: "gone@gmail.com" }; // deactivated
const NOBODY = { uid: "nob", email: "nobody@gmail.com" }; // signed in, no profile

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    const prof = (p, role, active = true) =>
      d.collection("users").doc(p.uid).set({ email: p.email, role, active, mustChangePassword: false, createdBy: "adm" });
    await prof(ADMIN, "admin");
    await prof(ADMIN2, "admin");
    await prof(ANNA, "user");
    await prof(BOB, "user");
    await prof(GONE, "user", false);
  });
});

const db = (p) => env.authenticatedContext(p.uid, { email: p.email }).firestore();
const dbTok = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = (fn) => env.withSecurityRulesDisabled(async (c) => fn(c.firestore()));

const job = (p, jobNo, extra = {}) => ({
  JobNo: jobNo,
  jobKey: jobNo.trim().toLowerCase(),
  Consignor: "ACME",
  Consignee: "GLOBEX",
  typeText: "",
  sign: "false",
  ownerUid: p.uid,
  ownerEmail: p.email,
  lastEdited: p.email,
  ...extra,
});
const jobId = (p, jobNo) => `${p.uid}__${jobNo}`;
const putJob = (p, jobNo, extra) => seed((d) => d.collection("bldraft").doc(jobId(p, jobNo)).set(job(p, jobNo, extra)));
const bl = (as, owner, jobNo) => db(as).collection("bldraft").doc(jobId(owner, jobNo));
const T = "2026-11-26T10:00:00Z";

const note = (to, extra = {}) => ({
  userUid: to.uid, userEmail: to.email, type: "revision", title: "Revision requested", message: "Please revise J1",
  jobNo: "J1", jobId: `${to.uid}__J1`, comment: "fix the weight", targetRoute: "/bl/J1", read: false,
  createdAt: T, adminEmail: ADMIN.email, ...extra,
});
const putNote = (id, to, extra) => seed((d) => d.collection("notifications").doc(id).set(note(to, extra)));
const transfer = (to, extra = {}) => ({ ownerUid: to.uid, ownerEmail: to.email, updatedAt: T, ...extra });
const signNow = (p) => ({ sign: "true", signedBy: p.email, signedAt: T });

// Runs every attack and reports ALL that were not refused (not just the first).
async function allRefused(cases) {
  const bad = [];
  for (const [label, fn] of Object.entries(cases)) {
    try {
      await assertFails(Promise.resolve().then(fn));
    } catch (e) {
      bad.push(label);
    }
  }
  if (bad.length) throw new Error("NOT REFUSED (rule gap):\n  - " + bad.join("\n  - "));
}
async function allAllowed(cases) {
  const bad = [];
  for (const [label, fn] of Object.entries(cases)) {
    try {
      await assertSucceeds(Promise.resolve().then(fn));
    } catch (e) {
      bad.push(label + " :: " + String(e.message).slice(0, 90));
    }
  }
  if (bad.length) throw new Error("WRONGLY REFUSED:\n  - " + bad.join("\n  - "));
}

// ===================================================================== (a) signed-out visitor
test("a) signed-out visitor: nothing readable or writable anywhere, including collection-group queries", async () => {
  await putJob(ANNA, "J1");
  await putNote("n1", ANNA);
  await seed((d) => d.collection("users").doc("ann").collection("lanes").doc("L").set({ fields: {} }));
  await seed((d) => d.collection("users").doc("ann").collection("parties").doc("P").set({ key: "k", name: "n", text: "t", n: 1, j: "j" }));
  const a = anon();
  await allRefused({
    "list bldraft": () => a.collection("bldraft").get(),
    "list bldraft where ownerUid": () => a.collection("bldraft").where("ownerUid", "==", "ann").get(),
    "get bldraft": () => a.collection("bldraft").doc(jobId(ANNA, "J1")).get(),
    "get missing bldraft": () => a.collection("bldraft").doc("ann__none").get(),
    "cg bldraft": () => a.collectionGroup("bldraft").get(),
    "cg lanes": () => a.collectionGroup("lanes").get(),
    "cg parties": () => a.collectionGroup("parties").get(),
    "cg notifications": () => a.collectionGroup("notifications").get(),
    "cg users": () => a.collectionGroup("users").get(),
    "list users": () => a.collection("users").get(),
    "get users": () => a.collection("users").doc("adm").get(),
    "create admin profile": () => a.collection("users").doc("evil").set({ email: "e@e.com", role: "admin", active: true, mustChangePassword: true, createdBy: "evil" }),
    "get note": () => a.collection("notifications").doc("n1").get(),
    "list note": () => a.collection("notifications").where("userUid", "==", "ann").get(),
    "create note": () => a.collection("notifications").doc("x").set(note(ANNA)),
    "get lane": () => a.collection("users").doc("ann").collection("lanes").doc("L").get(),
    "get party": () => a.collection("users").doc("ann").collection("parties").doc("P").get(),
    "write lane": () => a.collection("users").doc("ann").collection("lanes").doc("L").set({ fields: {} }),
    "get layout": () => a.collection("bltemplates").doc("t1").get(),
    "list layouts": () => a.collection("bltemplates").get(),
    "write layout": () => a.collection("bltemplates").doc("t1").set({ name: "x", pages: {} }),
    "get signature": () => a.collection("secure").doc("signature").get(),
    "write signature": () => a.collection("secure").doc("signature").set({ dataUrl: "x" }),
    "create job": () => a.collection("bldraft").doc("ann__X").set(job(ANNA, "X")),
    "update job": () => a.collection("bldraft").doc(jobId(ANNA, "J1")).update({ Consignor: "x" }),
    "delete job": () => a.collection("bldraft").doc(jobId(ANNA, "J1")).delete(),
  });
});

// ===================================================================== (b) signed-in stranger without profile
test("b) stranger with no profile: cannot create a profile for themselves or anyone, cannot read or write anything", async () => {
  await putJob(ANNA, "J1");
  await putNote("n1", NOBODY);
  const s = db(NOBODY);
  const users = s.collection("users");
  const prof = (role) => ({ email: NOBODY.email, role, active: true, mustChangePassword: false, createdBy: NOBODY.uid });
  await allRefused({
    "self-create admin": () => users.doc("nob").set(prof("admin")),
    "self-create user": () => users.doc("nob").set(prof("user")),
    "self-create admin, createdBy adm": () => users.doc("nob").set({ ...prof("admin"), createdBy: "adm" }),
    "self-create via merge": () => users.doc("nob").set(prof("admin"), { merge: true }),
    "create profile for another uid": () => users.doc("evil2").set(prof("admin")),
    "update own (missing) profile": () => users.doc("nob").update({ role: "admin" }),
    "read another profile": () => users.doc("adm").get(),
    "list profiles": () => users.get(),
    "own job in own namespace": () => s.collection("bldraft").doc(jobId(NOBODY, "X")).set(job(NOBODY, "X")),
    "own job list": () => s.collection("bldraft").where("ownerUid", "==", "nob").get(),
    "get missing job in own namespace": () => s.collection("bldraft").doc(jobId(NOBODY, "X")).get(),
    "get Anna's job": () => s.collection("bldraft").doc(jobId(ANNA, "J1")).get(),
    "own notification": () => s.collection("notifications").doc("n1").get(),
    "own notification mark read": () => s.collection("notifications").doc("n1").update({ read: true }),
    "own lanes": () => users.doc("nob").collection("lanes").doc("L").set({ fields: {} }),
    "own parties": () => users.doc("nob").collection("parties").doc("P").set({ key: "k", name: "n", text: "t", n: 1, j: "j" }),
    "layout": () => s.collection("bltemplates").doc("t1").get(),
    "layouts list": () => s.collection("bltemplates").get(),
    "signature": () => s.collection("secure").doc("signature").get(),
    "cg bldraft": () => s.collectionGroup("bldraft").get(),
  });
});

test("b) stranger cannot bootstrap in ONE batch (profile + job, profile + note, profile + template)", async () => {
  const d = db(NOBODY);
  const b = d.batch();
  b.set(d.collection("users").doc("nob"), { email: NOBODY.email, role: "user", active: true, mustChangePassword: false, createdBy: "nob" });
  b.set(d.collection("bldraft").doc(jobId(NOBODY, "X")), job(NOBODY, "X"));
  await assertFails(b.commit());
  const b2 = d.batch();
  b2.set(d.collection("users").doc("nob"), { email: NOBODY.email, role: "admin", active: true, mustChangePassword: false, createdBy: "adm" });
  b2.set(d.collection("bltemplates").doc("t1"), { name: "x", pages: {}, updatedBy: NOBODY.email, updatedAt: "x" });
  await assertFails(b2.commit());
  await seed(async (x) => {
    const s = await x.collection("bldraft").doc(jobId(NOBODY, "X")).get();
    if (s.exists) throw new Error("job was written by a failed batch");
  });
});

test("b) a sign-in whose token has no e-mail (anonymous-style) cannot write a B/L even with a profile", async () => {
  await seed((x) => x.collection("users").doc("noemail").set({ email: "ne@gmail.com", role: "user", active: true, mustChangePassword: false, createdBy: "adm" }));
  const d = dbTok("noemail", {});
  const p = { uid: "noemail", email: "ne@gmail.com" };
  await assertFails(d.collection("bldraft").doc(jobId(p, "X")).set(job(p, "X")));
});

// ===================================================================== (c)/(d)/(e) staff on profiles
test("c) staff privilege escalation on users/{uid}: every route refused", async () => {
  const u = db(ANNA).collection("users");
  const full = { email: ANNA.email, role: "admin", active: true, mustChangePassword: false, createdBy: "ann" };
  await allRefused({
    "update role": () => u.doc("ann").update({ role: "admin" }),
    "update role + clear flag": () => u.doc("ann").update({ role: "admin", mustChangePassword: false }),
    "set replace with role admin": () => u.doc("ann").set(full),
    "set merge role admin": () => u.doc("ann").set({ role: "admin" }, { merge: true }),
    "set merge nested map role": () => u.doc("ann").set({ role: { value: "admin" } }, { merge: true }),
    "dotted path role": () => u.doc("ann").update({ "role.x": "admin" }),
    "mass-assign extra field": () => u.doc("ann").update({ mustChangePassword: false, isOwner: true }),
    "change own email": () => u.doc("ann").update({ email: "other@gmail.com" }),
    "change own email + clear flag": () => u.doc("ann").update({ email: "other@gmail.com", mustChangePassword: false }),
    "change createdBy": () => u.doc("ann").update({ createdBy: "ann" }),
    "set active false (self lock)": () => u.doc("ann").update({ active: false }),
    "set mustChangePassword to string": () => u.doc("ann").update({ mustChangePassword: "false" }),
    "delete own profile": () => u.doc("ann").delete(),
    "create profile for new uid as user": () => u.doc("friend").set({ ...full, role: "user", createdBy: "ann" }),
    "create profile for new uid as admin": () => u.doc("friend").set(full),
    "promote Bob": () => u.doc("bob").update({ role: "admin" }),
    "deactivate Bob": () => u.doc("bob").update({ active: false }),
    "clear Bob's flag": () => u.doc("bob").update({ mustChangePassword: false }),
    "delete Bob": () => u.doc("bob").delete(),
    "read Bob": () => u.doc("bob").get(),
    "list team": () => u.get(),
    "list team where role==admin": () => u.where("role", "==", "admin").get(),
    "cg users": () => db(ANNA).collectionGroup("users").get(),
  });
});

test("d) deactivated staff cannot re-activate themselves, change profile, or reach any data", async () => {
  await putJob(GONE, "J1");
  await seed((x) => x.collection("users").doc("gone").update({ mustChangePassword: true }));
  const g = db(GONE);
  await allRefused({
    "update active true": () => g.collection("users").doc("gone").update({ active: true }),
    "update active true + role": () => g.collection("users").doc("gone").update({ active: true, role: "admin" }),
    "set merge active true": () => g.collection("users").doc("gone").set({ active: true }, { merge: true }),
    "clear mustChangePassword": () => g.collection("users").doc("gone").update({ mustChangePassword: false }),
    "list own jobs": () => g.collection("bldraft").where("ownerUid", "==", "gone").get(),
    "get own job": () => g.collection("bldraft").doc(jobId(GONE, "J1")).get(),
    "get missing job (own namespace)": () => g.collection("bldraft").doc(jobId(GONE, "NEW")).get(),
    "edit own job": () => g.collection("bldraft").doc(jobId(GONE, "J1")).update({ Consignor: "x", lastEdited: GONE.email }),
    "create job": () => g.collection("bldraft").doc(jobId(GONE, "J2")).set(job(GONE, "J2")),
    "lanes write": () => g.collection("users").doc("gone").collection("lanes").doc("L").set({ fields: {} }),
    "parties write": () => g.collection("users").doc("gone").collection("parties").doc("P").set({ key: "k", name: "n", text: "t", n: 1, j: "j" }),
    "layout": () => g.collection("bltemplates").doc("t1").get(),
    "layouts list": () => g.collection("bltemplates").get(),
    "signature": () => g.collection("secure").doc("signature").get(),
  });
  await assertSucceeds(g.collection("users").doc("gone").get()); // spec: can read own profile
});

test("d) deactivate then immediately write: the very next request is refused; re-activation restores access", async () => {
  await putJob(ANNA, "J1");
  const ref = bl(ANNA, ANNA, "J1");
  await assertSucceeds(ref.update({ Consignor: "one", lastEdited: ANNA.email }));
  await assertSucceeds(db(ADMIN).collection("users").doc("ann").update({ active: false }));
  await assertFails(ref.update({ Consignor: "two", lastEdited: ANNA.email }));
  await assertFails(db(ANNA).collection("bldraft").doc(jobId(ANNA, "J2")).set(job(ANNA, "J2")));
  await assertSucceeds(db(ADMIN).collection("users").doc("ann").update({ active: true }));
  await assertSucceeds(ref.update({ Consignor: "three", lastEdited: ANNA.email }));
});

test("d) a staff member demoted/promoted mid-flight: role is checked live on every write", async () => {
  await putJob(ANNA, "J1");
  await assertSucceeds(db(ADMIN).collection("users").doc("ann").update({ role: "admin" }));
  await assertFails(bl(ANNA, ANNA, "J1").update({ Consignor: "x", lastEdited: ANNA.email })); // an admin is not staff
  await assertFails(db(ANNA).collection("bldraft").doc(jobId(ANNA, "J9")).set(job(ANNA, "J9")));
  await assertSucceeds(db(ANNA).collection("bldraft").doc(jobId(BOB, "J9")).get()); // she IS admin now (spec)
});

test("admin profile management: bad shapes and abuse refused, valid ones allowed", async () => {
  const u = db(ADMIN).collection("users");
  const ok = { email: "new@gmail.com", role: "user", active: true, mustChangePassword: true, createdBy: "adm" };
  await allRefused({
    "create for self uid": () => u.doc("adm").set(ok),
    "role junk": () => u.doc("n1").set({ ...ok, role: "owner" }),
    "role null": () => u.doc("n2").set({ ...ok, role: null }),
    "active false": () => u.doc("n3").set({ ...ok, active: false }),
    "active string": () => u.doc("n4").set({ ...ok, active: "true" }),
    "mustChange false": () => u.doc("n5").set({ ...ok, mustChangePassword: false }),
    "email number": () => u.doc("n6").set({ ...ok, email: 5 }),
    "extra key": () => u.doc("n7").set({ ...ok, isSuper: true }),
    "missing email": () => u.doc("n8").set({ role: "user", active: true, mustChangePassword: true, createdBy: "adm" }),
    "createdBy other admin": () => u.doc("n9").set({ ...ok, createdBy: "adm2" }),
    "update role junk": () => u.doc("bob").update({ role: "root" }),
    "update active string": () => u.doc("bob").update({ active: "false" }),
    "update email": () => u.doc("bob").update({ email: "x@y.com" }),
    "update createdBy": () => u.doc("bob").update({ createdBy: "someone-else" }),
    "update mustChangePassword (admin on others)": () => u.doc("bob").update({ mustChangePassword: true }),
    "update unknown field": () => u.doc("bob").update({ isSuper: true }),
    "set-replace Bob profile": () => u.doc("bob").set({ ...ok, email: BOB.email }),
    "delete profile": () => u.doc("bob").delete(),
    "self demote": () => u.doc("adm").update({ role: "user" }),
    "self deactivate": () => u.doc("adm").update({ active: false }),
  });
  await allAllowed({
    "create valid": () => u.doc("fresh").set(ok),
    "deactivate Bob": () => u.doc("bob").update({ active: false }),
  });
});

// ===================================================================== (e) forging ownership
test("e) staff cannot create a B/L for anyone else or in anyone else's id space", async () => {
  const col = db(ANNA).collection("bldraft");
  await allRefused({
    "ownerUid bob": () => col.doc(jobId(ANNA, "O1")).set(job(ANNA, "O1", { ownerUid: "bob" })),
    "ownerUid bob + ownerEmail bob": () => col.doc(jobId(ANNA, "O2")).set(job(ANNA, "O2", { ownerUid: "bob", ownerEmail: BOB.email })),
    "id prefix bob": () => col.doc(jobId(BOB, "O3")).set(job(ANNA, "O3")),
    "id prefix bob, all bob": () => col.doc(jobId(BOB, "O4")).set(job(BOB, "O4")),
    "ownerEmail bob": () => col.doc(jobId(ANNA, "O5")).set(job(ANNA, "O5", { ownerEmail: BOB.email })),
    "lastEdited bob": () => col.doc(jobId(ANNA, "O6")).set(job(ANNA, "O6", { lastEdited: BOB.email })),
    "lastEdited admin": () => col.doc(jobId(ANNA, "O7")).set(job(ANNA, "O7", { lastEdited: ADMIN.email })),
    "lastEdited missing": () => col.doc(jobId(ANNA, "O8")).set((({ lastEdited, ...r }) => r)(job(ANNA, "O8"))),
    "ownerUid missing": () => col.doc(jobId(ANNA, "O9")).set((({ ownerUid, ...r }) => r)(job(ANNA, "O9"))),
    "ownerEmail missing": () => col.doc(jobId(ANNA, "O10")).set((({ ownerEmail, ...r }) => r)(job(ANNA, "O10"))),
    "ownerUid array": () => col.doc(jobId(ANNA, "O11")).set(job(ANNA, "O11", { ownerUid: ["ann", "bob"] })),
    "ownerUid number": () => col.doc(jobId(ANNA, "O12")).set(job(ANNA, "O12", { ownerUid: 1 })),
    "id without prefix": () => col.doc("O13").set(job(ANNA, "O13")),
    "id with empty suffix": () => col.doc("ann__").set(job(ANNA, "O14")),
    "id prefix wrong case": () => col.doc("Ann__O15").set(job(ANNA, "O15")),
    "id single underscore": () => col.doc("ann_O16").set(job(ANNA, "O16")),
    "id prefix of a longer uid": () => col.doc("annabel__O17").set(job(ANNA, "O17")),
    "id nested in bob's namespace": () => col.doc("bob__ann__O18").set(job(ANNA, "O18")),
    "id is admin's": () => col.doc("adm__O19").set(job(ANNA, "O19")),
    "id leading slash-like": () => col.doc("%2Fann__O20").set(job(ANNA, "O20")),
  });
});

test("e) staff cannot steal, overwrite, merge into or delete another person's B/L (existing or transferred)", async () => {
  await putJob(BOB, "J1");
  await putJob(ANNA, "J2");
  await assertSucceeds(bl(ADMIN, ANNA, "J2").update(transfer(BOB))); // ann__J2 now belongs to Bob
  const a = db(ANNA).collection("bldraft");
  const steal = { ownerUid: "ann", ownerEmail: ANNA.email, lastEdited: ANNA.email };
  await allRefused({
    "update Bob's doc": () => a.doc(jobId(BOB, "J1")).update({ Consignor: "mine", lastEdited: ANNA.email }),
    "steal ownerUid": () => a.doc(jobId(BOB, "J1")).update(steal),
    "set replace with ann ownership": () => a.doc(jobId(BOB, "J1")).set(job(ANNA, "J1")),
    "set replace as bob (forged)": () => a.doc(jobId(BOB, "J1")).set(job(BOB, "J1", { lastEdited: ANNA.email })),
    "set merge steal": () => a.doc(jobId(BOB, "J1")).set(steal, { merge: true }),
    "delete Bob's doc": () => a.doc(jobId(BOB, "J1")).delete(),
    "take back transferred doc (update)": () => a.doc(jobId(ANNA, "J2")).update(steal),
    "take back transferred doc (set)": () => a.doc(jobId(ANNA, "J2")).set(job(ANNA, "J2")),
    "edit transferred doc content": () => a.doc(jobId(ANNA, "J2")).update({ Consignor: "late", lastEdited: ANNA.email }),
    "merge into transferred doc": () => a.doc(jobId(ANNA, "J2")).set({ Consignor: "late", lastEdited: ANNA.email }, { merge: true }),
    "read transferred doc": () => a.doc(jobId(ANNA, "J2")).get(),
    "dotted ownerUid path": () => a.doc(jobId(BOB, "J1")).update({ "ownerUid": "ann", lastEdited: ANNA.email }),
  });
});

test("e) staff cannot hand their own B/L to someone else, nor via merge or replace", async () => {
  await putJob(ANNA, "J1");
  const ref = bl(ANNA, ANNA, "J1");
  await allRefused({
    "update ownerUid": () => ref.update({ ownerUid: "bob", ownerEmail: BOB.email, lastEdited: ANNA.email }),
    "merge ownerUid": () => ref.set({ ownerUid: "bob", ownerEmail: BOB.email, lastEdited: ANNA.email }, { merge: true }),
    "replace with ownerUid bob": () => ref.set(job(ANNA, "J1", { ownerUid: "bob", ownerEmail: BOB.email })),
    "replace lastEdited other": () => ref.set(job(ANNA, "J1", { lastEdited: BOB.email })),
    "ownerEmail only": () => ref.update({ ownerEmail: BOB.email, lastEdited: ANNA.email }),
    "unset ownerUid": () => ref.update({ ownerUid: FieldValue.delete(), lastEdited: ANNA.email }),
    "unset ownerEmail": () => ref.update({ ownerEmail: FieldValue.delete(), lastEdited: ANNA.email }),
    "rename JobNo": () => ref.update({ JobNo: "OTHER", jobKey: "other", lastEdited: ANNA.email }),
    "unset jobKey": () => ref.update({ jobKey: FieldValue.delete(), lastEdited: ANNA.email }),
    "unset lastEdited": () => ref.update({ lastEdited: FieldValue.delete() }),
  });
});

// ===================================================================== reading other people's data
test("e) list-query tricks: every shape that could include somebody else's B/L is refused", async () => {
  await putJob(ANNA, "J1");
  await putJob(BOB, "J2");
  await putJob(BOB, "J3", { jobKey: "j3" });
  const c = () => db(ANNA).collection("bldraft");
  await allRefused({
    "no filter": () => c().get(),
    "limit 1 no filter": () => c().limit(1).get(),
    "orderBy jobKey limit": () => c().orderBy("jobKey").limit(5).get(),
    "orderBy documentId": () => c().orderBy(firebase.firestore.FieldPath.documentId()).get(),
    "ownerUid == bob": () => c().where("ownerUid", "==", "bob").get(),
    "ownerUid != ann": () => c().where("ownerUid", "!=", "ann").get(),
    "ownerUid in [ann,bob]": () => c().where("ownerUid", "in", ["ann", "bob"]).get(),
    "ownerUid in [bob]": () => c().where("ownerUid", "in", ["bob"]).get(),
    "ownerUid not-in [ann]": () => c().where("ownerUid", "not-in", ["ann"]).get(),
    "ownerUid >= ann (range)": () => c().where("ownerUid", ">=", "ann").get(),
    "ownerUid range ann..ann~": () => c().where("ownerUid", ">=", "ann").where("ownerUid", "<=", "ann~").get(),
    "ownerUid >= '' ": () => c().where("ownerUid", ">=", "").get(),
    "jobKey only": () => c().where("jobKey", "==", "j2").get(),
    "jobKey range": () => c().where("jobKey", ">=", "j").where("jobKey", "<", "k").get(),
    "ownerEmail == own": () => c().where("ownerEmail", "==", ANNA.email).get(),
    "lastEdited == own": () => c().where("lastEdited", "==", ANNA.email).get(),
    "sign == false": () => c().where("sign", "==", "false").get(),
    "sign in [false,false]": () => c().where("sign", "in", ["false", false]).get(),
    "ownerEmail == bob": () => c().where("ownerEmail", "==", BOB.email).get(),
    "status == pending": () => c().where("status", "==", "pending").get(),
    "cg bldraft": () => db(ANNA).collectionGroup("bldraft").get(),
    "cg bldraft where ownerUid==ann": () => db(ANNA).collectionGroup("bldraft").where("ownerUid", "==", "ann").get(),
    "cg lanes": () => db(ANNA).collectionGroup("lanes").get(),
    "cg parties": () => db(ANNA).collectionGroup("parties").get(),
    "cg notifications": () => db(ANNA).collectionGroup("notifications").where("userUid", "==", "ann").get(),
  });
  // positive controls: own-scoped queries work and return only Anna's document
  const mine = await assertSucceeds(c().where("ownerUid", "==", "ann").get());
  if (mine.size !== 1) throw new Error("expected 1 own doc, got " + mine.size);
  await assertSucceeds(c().where("ownerUid", "==", "ann").orderBy("jobKey").limit(10).get());
  await assertSucceeds(c().where("ownerUid", "==", "ann").where("jobKey", "==", "j1").get());
});

test("e) admin collection-group queries are refused too (no wildcard rules exist)", async () => {
  await putJob(ANNA, "J1");
  const a = db(ADMIN);
  await allRefused({
    "cg bldraft": () => a.collectionGroup("bldraft").get(),
    "cg lanes": () => a.collectionGroup("lanes").get(),
    "cg parties": () => a.collectionGroup("parties").get(),
    "cg notifications": () => a.collectionGroup("notifications").get(),
    "cg users": () => a.collectionGroup("users").get(),
  });
});

test("e) probing other people's ids: existing, missing, transferred, nested - all refused identically", async () => {
  await putJob(BOB, "REAL");
  await putJob(ANNA, "MINE");
  await assertSucceeds(bl(ADMIN, ANNA, "MINE").update(transfer(BOB)));
  const c = db(ANNA).collection("bldraft");
  await allRefused({
    "Bob's real": () => c.doc("bob__REAL").get(),
    "Bob's missing": () => c.doc("bob__MISSING").get(),
    "admin's missing": () => c.doc("adm__X").get(),
    "no-prefix missing": () => c.doc("X").get(),
    "bare 'ann' (no suffix)": () => c.doc("ann").get(),
    "'ann__' with nothing after": () => c.doc("ann__").get(),
    "wrong-case prefix": () => c.doc("ANN__X").get(),
    "bob's id nested in mine": () => c.doc("bob__ann__REAL").get(),
    "transferred-away id": () => c.doc("ann__MINE").get(),
  });
  // Documented: the own-namespace id is answerable even if it does not exist (needed by the app).
  await assertSucceeds(c.doc("ann__NEVER-CREATED").get());
});

test("e) admin cannot read other people's private data (lanes, parties, notifications)", async () => {
  await seed((x) => x.collection("users").doc("ann").collection("lanes").doc("L").set({ fields: {} }));
  await seed((x) => x.collection("users").doc("ann").collection("parties").doc("P").set({ key: "k", name: "n", text: "t", n: 1, j: "j" }));
  await putNote("n1", ANNA);
  const a = db(ADMIN);
  await allRefused({
    "lane get": () => a.collection("users").doc("ann").collection("lanes").doc("L").get(),
    "lane list": () => a.collection("users").doc("ann").collection("lanes").get(),
    "party get": () => a.collection("users").doc("ann").collection("parties").doc("P").get(),
    "party list": () => a.collection("users").doc("ann").collection("parties").get(),
    "lane write": () => a.collection("users").doc("ann").collection("lanes").doc("L").set({ fields: {} }),
    "lane delete": () => a.collection("users").doc("ann").collection("lanes").doc("L").delete(),
    "note get": () => a.collection("notifications").doc("n1").get(),
    "note list": () => a.collection("notifications").where("userUid", "==", "ann").get(),
    "note list all": () => a.collection("notifications").get(),
    "note mark read": () => a.collection("notifications").doc("n1").update({ read: true }),
  });
});

// ===================================================================== tampering with signed documents
const signedVariants = {
  "string true": { sign: "true", signedBy: ADMIN.email, signedAt: T },
  "legacy boolean true": { sign: true },
  "legacy boolean true + status approved": { sign: true, status: "approved", approvedBy: ADMIN.email, approvedAt: T },
};
for (const [name, extra] of Object.entries(signedVariants)) {
  test(`e) staff cannot touch a signed B/L (${name}) by any route`, async () => {
    await putJob(ANNA, "J1", extra);
    const ref = bl(ANNA, ANNA, "J1");
    const e = ANNA.email;
    await allRefused({
      "update content": () => ref.update({ Consignor: "late", lastEdited: e }),
      "merge content": () => ref.set({ Consignor: "late", lastEdited: e }, { merge: true }),
      "replace, sign false": () => ref.set(job(ANNA, "J1", { sign: "false" })),
      "replace, sign true, content changed": () => ref.set(job(ANNA, "J1", { ...extra, Consignor: "late" })),
      "replace dropping signedBy": () => ref.set(job(ANNA, "J1", { sign: "true" })),
      "update sign false": () => ref.update({ sign: "false", lastEdited: e }),
      "update sign boolean false": () => ref.update({ sign: false, lastEdited: e }),
      "unset sign": () => ref.update({ sign: FieldValue.delete(), lastEdited: e }),
      "merge unset sign": () => ref.set({ sign: FieldValue.delete(), lastEdited: e }, { merge: true }),
      "unset signedBy": () => ref.update({ signedBy: FieldValue.delete(), lastEdited: e }),
      "unset signedAt": () => ref.update({ signedAt: FieldValue.delete(), lastEdited: e }),
      "unset status": () => ref.update({ status: FieldValue.delete(), lastEdited: e }),
      "status pending": () => ref.update({ status: "pending", lastEdited: e }),
      "status approved": () => ref.update({ status: "approved", lastEdited: e }),
      "attachedSheets": () => ref.update({ attachedSheets: [], lastEdited: e }),
      "only lastEdited": () => ref.update({ lastEdited: e }),
      "delete": () => ref.delete(),
      "transfer": () => ref.update({ ownerUid: "bob", ownerEmail: BOB.email, lastEdited: e }),
    });
  });
}

test("e) staff cannot forge approval / revision / signature fields on update, via update, merge, replace or unset", async () => {
  await putJob(ANNA, "J1", { status: "pending" });
  const ref = bl(ANNA, ANNA, "J1");
  const e = ANNA.email;
  const forged = {
    approvedBy: ADMIN.email, approvedAt: T, revisionComment: "ok", revisionAssignedTo: "ann",
    signedBy: ADMIN.email, signedAt: T, sign: "true",
  };
  const cases = {};
  for (const [k, v] of Object.entries(forged)) {
    cases["update " + k] = () => ref.update({ [k]: v, lastEdited: e });
    cases["merge " + k] = () => ref.set({ [k]: v, lastEdited: e }, { merge: true });
    cases["replace with " + k] = () => ref.set(job(ANNA, "J1", { status: "pending", [k]: v }));
  }
  cases["status approved + approvedBy"] = () => ref.update({ status: "approved", approvedBy: ADMIN.email, approvedAt: T, lastEdited: e });
  cases["merge status approved + approvedBy"] = () => ref.set({ status: "approved", approvedBy: ADMIN.email, approvedAt: T, lastEdited: e }, { merge: true });
  cases["everything at once"] = () => ref.update({ ...forged, status: "approved", lastEdited: e });
  cases["status revision_requested"] = () => ref.update({ status: "revision_requested", lastEdited: e });
  cases["status Pending (case)"] = () => ref.update({ status: "Pending", lastEdited: e });
  cases["status ' pending'"] = () => ref.update({ status: " pending", lastEdited: e });
  cases["status array"] = () => ref.update({ status: ["pending"], lastEdited: e });
  await allRefused(cases);
});

test("e) staff cannot erase or overwrite an admin's approval / revision fields on an approved, unsigned B/L", async () => {
  await putJob(ANNA, "J1", { status: "approved", approvedBy: ADMIN.email, approvedAt: "2026-11-01T00:00:00Z", revisionComment: "c", revisionAssignedTo: "ann" });
  const ref = bl(ANNA, ANNA, "J1");
  const e = ANNA.email;
  await allRefused({
    "unset approvedBy": () => ref.update({ approvedBy: FieldValue.delete(), lastEdited: e }),
    "unset approvedAt": () => ref.update({ approvedAt: FieldValue.delete(), lastEdited: e }),
    "unset revisionComment": () => ref.update({ revisionComment: FieldValue.delete(), lastEdited: e }),
    "unset revisionAssignedTo": () => ref.update({ revisionAssignedTo: FieldValue.delete(), lastEdited: e }),
    "approvedBy self": () => ref.update({ approvedBy: e, lastEdited: e }),
    "replace dropping approvals": () => ref.set(job(ANNA, "J1", { status: "approved" })),
    "replace with status pending dropping approvals": () => ref.set(job(ANNA, "J1", { status: "pending" })),
    "status approved to null": () => ref.update({ status: null, lastEdited: e }),
  });
});

test("FINDING staff can silently change the CONTENT of a B/L the admin already approved (status stays 'approved')", async () => {
  // The admin approves; before signing, the owner edits consignor/amounts. approvedBy/approvedAt/status are untouched,
  // so the admin sees "approved" and signs different content than he approved.
  await putJob(ANNA, "J1", { status: "approved", approvedBy: ADMIN.email, approvedAt: "2026-11-01T00:00:00Z" });
  await assertFails(bl(ANNA, ANNA, "J1").update({ Consignee: "ATTACKER LTD", FreightAmount: "0", lastEdited: ANNA.email }));
});

// ===================================================================== (f) malicious admin
test("f) admin cannot edit content, add fields, delete fields, touch immutable fields, create or delete a B/L", async () => {
  await putJob(ANNA, "J1", { Description: "goods" });
  const ref = bl(ADMIN, ANNA, "J1");
  await allRefused({
    "content Consignor": () => ref.update({ Consignor: "x" }),
    "content Description via merge": () => ref.set({ Description: "x" }, { merge: true }),
    "content + sign": () => ref.update({ Consignor: "x", ...signNow(ADMIN) }),
    "JobNo": () => ref.update({ JobNo: "J9", jobKey: "j9" }),
    "jobKey only": () => ref.update({ jobKey: "j9" }),
    "lastEdited": () => ref.update({ lastEdited: "evil@else.com" }),
    "createdAt": () => ref.update({ createdAt: T }),
    "typeText": () => ref.update({ typeText: "original" }),
    "showStamp": () => ref.update({ showStamp: true }),
    "unknown field": () => ref.update({ backdoor: 1 }),
    "unknown field + valid sign": () => ref.update({ backdoor: 1, ...signNow(ADMIN) }),
    "dotted nested field": () => ref.update({ "attachedSheets.0": {} }),
    "unset lastEdited": () => ref.update({ lastEdited: FieldValue.delete() }),
    "unset ownerUid": () => ref.update({ ownerUid: FieldValue.delete() }),
    "unset jobKey": () => ref.update({ jobKey: FieldValue.delete() }),
    "unset content": () => ref.update({ Description: FieldValue.delete() }),
    "replace whole doc (content changed)": () => ref.set(job(ANNA, "J1", { Description: "other" })),
    "replace whole doc, other ownerEmail": () => ref.set(job(ANNA, "J1", { Description: "goods", ownerEmail: "x@y.com" })),
    "delete": () => ref.delete(),
    "create new as admin": () => db(ADMIN).collection("bldraft").doc(jobId(ADMIN, "N1")).set(job(ADMIN, "N1")),
    "create in staff namespace": () => db(ADMIN).collection("bldraft").doc(jobId(ANNA, "N2")).set(job(ANNA, "N2")),
    "take ownership": () => ref.update({ ownerUid: "adm", ownerEmail: ADMIN.email }),
  });
});

test("f) admin signature rules: own e-mail only, exact string values, no impersonation of other admins", async () => {
  await putJob(ANNA, "J1");
  const ref = bl(ADMIN, ANNA, "J1");
  await allRefused({
    "sign as admin2": () => ref.update({ sign: "true", signedBy: ADMIN2.email, signedAt: T }),
    "sign as staff": () => ref.update({ sign: "true", signedBy: ANNA.email, signedAt: T }),
    "sign, signedBy upper-case": () => ref.update({ sign: "true", signedBy: "ADMIN@gmail.com", signedAt: T }),
    "sign, signedBy null": () => ref.update({ sign: "true", signedBy: null, signedAt: T }),
    "sign, signedBy number": () => ref.update({ sign: "true", signedBy: 5, signedAt: T }),
    "sign, signedBy missing": () => ref.update({ sign: "true", signedAt: T }),
    "sign boolean true": () => ref.update({ sign: true, signedBy: ADMIN.email, signedAt: T }),
    "sign TRUE": () => ref.update({ sign: "TRUE", signedBy: ADMIN.email, signedAt: T }),
    "sign 'yes'": () => ref.update({ sign: "yes", signedBy: ADMIN.email, signedAt: T }),
    "sign 1": () => ref.update({ sign: 1, signedBy: ADMIN.email, signedAt: T }),
    "sign null": () => ref.update({ sign: null }),
    "sign map": () => ref.update({ sign: { a: 1 } }),
    "sign unset": () => ref.update({ sign: FieldValue.delete() }),
    "sign long string": () => ref.update({ sign: "x".repeat(5000) }),
    "signedBy 201 chars": () => ref.update({ sign: "true", signedBy: ADMIN.email.padEnd(201, "x"), signedAt: T }),
    "signedAt 101 chars": () => ref.update({ sign: "true", signedBy: ADMIN.email, signedAt: "x".repeat(101) }),
    "signedAt number": () => ref.update({ sign: "true", signedBy: ADMIN.email, signedAt: 7 }),
  });
  await assertSucceeds(ref.update(signNow(ADMIN))); // positive control
  // Now it is signed by ADMIN: ADMIN2 cannot re-attribute the signature
  const r2 = bl(ADMIN2, ANNA, "J1");
  await allRefused({
    "admin2 forges signedBy admin": () => r2.update({ signedBy: ADMIN.email, signedAt: "2020" }),
    "admin2 signedAt only": () => r2.update({ signedAt: "2020" }),
    "admin2 signedBy null": () => r2.update({ signedBy: null }),
    "admin2 signedBy staff": () => r2.update({ signedBy: ANNA.email }),
  });
});

test("FINDING a second admin can silently take over an existing signature (re-write signedBy to his own e-mail on an already signed B/L)", async () => {
  await putJob(ANNA, "J1", { sign: "true", signedBy: ADMIN.email, signedAt: T });
  await assertFails(bl(ADMIN2, ANNA, "J1").update({ signedBy: ADMIN2.email }));
});

test("f) admin status/approval fields: values and sizes bounded", async () => {
  await putJob(ANNA, "J1", { status: "pending", approvedBy: null });
  const ref = bl(ADMIN, ANNA, "J1");
  await allRefused({
    "status APPROVED": () => ref.update({ status: "APPROVED" }),
    "status number": () => ref.update({ status: 1 }),
    "status array": () => ref.update({ status: ["approved"] }),
    "status unset": () => ref.update({ status: FieldValue.delete() }),
    "approvedBy map": () => ref.update({ approvedBy: { a: 1 } }),
    "approvedBy 201": () => ref.update({ approvedBy: "x".repeat(201) }),
    "approvedAt 101": () => ref.update({ approvedAt: "x".repeat(101) }),
    "approvedAt number": () => ref.update({ approvedAt: 1 }),
    "revisionComment 5001": () => ref.update({ revisionComment: "x".repeat(5001) }),
    "revisionComment list": () => ref.update({ revisionComment: ["a"] }),
    "revisionAssignedTo 129": () => ref.update({ revisionAssignedTo: "x".repeat(129) }),
    "revisionAssignedTo number": () => ref.update({ revisionAssignedTo: 5 }),
    "updatedAt number": () => ref.update({ updatedAt: 1 }),
    "updatedAt map": () => ref.update({ updatedAt: { a: 1 } }),
    "updatedAt null": () => ref.update({ updatedAt: null }),
  });
  await assertSucceeds(ref.update({ status: "approved", approvedBy: ADMIN.email, approvedAt: T, updatedAt: new Date() }));
});

test("f) admin transfers: only to an active 'user' profile with the matching lower-case e-mail; no path tricks", async () => {
  await putJob(ANNA, "J1");
  await seed((x) => x.collection("users").doc("ann").collection("parties").doc("p1").set({ key: "k", name: "n", text: "t", n: 1, j: "j" }));
  const ref = bl(ADMIN, ANNA, "J1");
  await allRefused({
    "to deactivated": () => ref.update(transfer(GONE)),
    "to admin": () => ref.update(transfer(ADMIN2)),
    "to self": () => ref.update(transfer(ADMIN)),
    "to non-existent profile": () => ref.update(transfer({ uid: "ghost", email: "ghost@gmail.com" })),
    "to stranger without profile": () => ref.update(transfer(NOBODY)),
    "bob uid, wrong e-mail": () => ref.update(transfer(BOB, { ownerEmail: "evil@gmail.com" })),
    "bob uid, admin e-mail": () => ref.update(transfer(BOB, { ownerEmail: ADMIN.email })),
    "bob uid, upper-case e-mail": () => ref.update(transfer(BOB, { ownerEmail: "Bob@gmail.com" })),
    "bob uid, padded e-mail": () => ref.update(transfer(BOB, { ownerEmail: " bob@gmail.com" })),
    "uid only": () => ref.update({ ownerUid: "bob", updatedAt: T }),
    "email only": () => ref.update({ ownerEmail: BOB.email, updatedAt: T }),
    "uid null": () => ref.update({ ownerUid: null, ownerEmail: BOB.email }),
    "uid number": () => ref.update({ ownerUid: 7, ownerEmail: BOB.email }),
    "uid list": () => ref.update({ ownerUid: ["bob"], ownerEmail: BOB.email }),
    "uid map": () => ref.update({ ownerUid: { a: 1 }, ownerEmail: BOB.email }),
    "uid empty string": () => ref.update({ ownerUid: "", ownerEmail: "" }),
    "email null": () => ref.update({ ownerUid: "bob", ownerEmail: null }),
    "uid path to a subcollection doc": () => ref.update(transfer({ uid: "ann/parties/p1", email: "x" })),
    "uid path into profile subtree": () => ref.update(transfer({ uid: "bob/lanes/L", email: BOB.email })),
    "uid with trailing slash": () => ref.update(transfer({ uid: "bob/", email: BOB.email })),
    "uid dotted": () => ref.update(transfer({ uid: "..", email: BOB.email })),
  });
  await assertSucceeds(ref.update(transfer(BOB)));
});

test("f) admin cannot transfer to a profile created in the SAME batch (rules see the state before the batch)", async () => {
  await putJob(ANNA, "J1");
  const d = db(ADMIN);
  const b = d.batch();
  b.set(d.collection("users").doc("carl"), { email: "carl@gmail.com", role: "user", active: true, mustChangePassword: true, createdBy: "adm" });
  b.update(d.collection("bldraft").doc(jobId(ANNA, "J1")), transfer({ uid: "carl", email: "carl@gmail.com" }));
  await assertFails(b.commit());
});

test("f) notifications created by the admin: shape, size and addressing", async () => {
  const col = db(ADMIN).collection("notifications");
  await allRefused({
    "read true": () => col.doc("a1").set(note(ANNA, { read: true })),
    "read missing": () => col.doc("a2").set((({ read, ...r }) => r)(note(ANNA))),
    "read null": () => col.doc("a3").set(note(ANNA, { read: null })),
    "type other": () => col.doc("a4").set(note(ANNA, { type: "message" })),
    "unknown key": () => col.doc("a5").set(note(ANNA, { link: "http://evil" })),
    "userUid empty": () => col.doc("a6").set(note(ANNA, { userUid: "" })),
    "userUid number": () => col.doc("a7").set(note(ANNA, { userUid: 5 })),
    "userUid list": () => col.doc("a8").set(note(ANNA, { userUid: ["ann", "bob"] })),
    "message 2001": () => col.doc("a9").set(note(ANNA, { message: "x".repeat(2001) })),
    "title 301": () => col.doc("a10").set(note(ANNA, { title: "x".repeat(301) })),
    "comment 5001": () => col.doc("a11").set(note(ANNA, { comment: "x".repeat(5001) })),
    "jobId 401": () => col.doc("a12").set(note(ANNA, { jobId: "x".repeat(401) })),
    "targetRoute 401": () => col.doc("a13").set(note(ANNA, { targetRoute: "/" + "x".repeat(400) })),
    "message number": () => col.doc("a14").set(note(ANNA, { message: 1 })),
    "message map": () => col.doc("a15").set(note(ANNA, { message: { a: 1 } })),
    "createdAt number": () => col.doc("a16").set(note(ANNA, { createdAt: 5 })),
    "createdAt map": () => col.doc("a17").set(note(ANNA, { createdAt: { a: 1 } })),
    "overwrite existing note (admin as non-addressee)": async () => {
      await putNote("exists", ANNA);
      await col.doc("exists").set(note(ANNA, { message: "changed" }));
    },
    "delete": async () => {
      await putNote("d1", ANNA);
      await col.doc("d1").delete();
    },
  });
  await assertSucceeds(col.doc("ok").set(note(ANNA)));
});

test("FINDING admin can forge approvedBy: approve a B/L in the name of another administrator", async () => {
  await putJob(ANNA, "J1");
  await assertFails(bl(ADMIN, ANNA, "J1").update({ status: "approved", approvedBy: ADMIN2.email, approvedAt: T }));
});

test("FINDING admin can forge approvedBy with an arbitrary e-mail / a staff member's e-mail", async () => {
  await putJob(ANNA, "J1");
  await assertFails(bl(ADMIN, ANNA, "J1").update({ status: "approved", approvedBy: "ceo@bigcorp.com", approvedAt: T }));
});

test("FINDING admin can forge the sender (adminEmail) of a revision notification", async () => {
  await assertFails(db(ADMIN).collection("notifications").doc("f1").set(note(ANNA, { adminEmail: ADMIN2.email })));
});

test("FINDING admin can write a notification whose userEmail does not belong to userUid", async () => {
  await assertFails(db(ADMIN).collection("notifications").doc("f2").set(note(ANNA, { userEmail: BOB.email })));
});

test("FINDING admin can write 'updatedBy' of a print layout / signature as somebody else", async () => {
  await assertFails(db(ADMIN).collection("bltemplates").doc("t1").set({ name: "L", pages: {}, updatedBy: ADMIN2.email, updatedAt: T }));
  await assertFails(db(ADMIN).collection("secure").doc("signature").set({ dataUrl: "data:x", updatedBy: ADMIN2.email, updatedAt: T }));
});

test("RISK admin can still change approval/revision/status/owner fields of a SIGNED B/L (signed documents are only locked for staff)", async () => {
  await putJob(ANNA, "J1", { sign: "true", signedBy: ADMIN.email, signedAt: T, status: "approved", approvedBy: ADMIN.email, approvedAt: T });
  const ref = bl(ADMIN2, ANNA, "J1");
  await allAllowed({
    "re-open signed doc as revision_requested": () => ref.update({ status: "revision_requested", revisionComment: "c", revisionAssignedTo: "ann" }),
    "revoke somebody else's signature": () => ref.update({ sign: "false", signedBy: null, signedAt: null }),
  });
});

test("FINDING (fixed) admin cannot address a notification to a uid with no profile, to a mismatching e-mail, as someone else, or with an external targetRoute", async () => {
  await allRefused({
    "ghost uid": () => db(ADMIN).collection("notifications").doc("g1").set(note({ uid: "ghost-uid", email: "g@g.com" })),
    "javascript: targetRoute": () => db(ADMIN).collection("notifications").doc("g2").set(note(ANNA, { targetRoute: "javascript:alert(1)" })),
    "external URL targetRoute": () => db(ADMIN).collection("notifications").doc("g3").set(note(ANNA, { targetRoute: "https://evil.example/login" })),
    "userEmail that is not the profile's": () => db(ADMIN).collection("notifications").doc("g4").set(note(ANNA, { userEmail: "someone@else.com" })),
    "adminEmail that is not the sender": () => db(ADMIN).collection("notifications").doc("g5").set(note(ANNA, { adminEmail: "other-admin@gmail.com" })),
  });
  await assertSucceeds(db(ADMIN).collection("notifications").doc("ok").set(note(ANNA, { targetRoute: "/user" })));
});

// ===================================================================== notifications (staff side)
test("e) notifications: staff cannot read, list, count-probe, create, alter or delete anyone else's", async () => {
  await putNote("n1", ANNA);
  await putNote("n2", BOB);
  const c = () => db(ANNA).collection("notifications");
  await allRefused({
    "get Bob's": () => c().doc("n2").get(),
    "get missing id": () => c().doc("does-not-exist").get(),
    "list all": () => c().get(),
    "list userUid == bob": () => c().where("userUid", "==", "bob").get(),
    "list userUid in [ann,bob]": () => c().where("userUid", "in", ["ann", "bob"]).get(),
    "list userUid != ann": () => c().where("userUid", "!=", "ann").get(),
    "list userUid range": () => c().where("userUid", ">=", "a").get(),
    "list by userEmail == own": () => c().where("userEmail", "==", ANNA.email).get(),
    "list read == false": () => c().where("read", "==", false).get(),
    "list orderBy createdAt limit": () => c().orderBy("createdAt").limit(3).get(),
    "cg notifications": () => db(ANNA).collectionGroup("notifications").get(),
    "create for self": () => c().doc("x1").set(note(ANNA)),
    "create for Bob": () => c().doc("x2").set(note(BOB)),
    "create read:true": () => c().doc("x3").set(note(ANNA, { read: true })),
    "create for ghost uid": () => c().doc("x4").set(note({ uid: "ghost", email: "g@g.com" })),
    "mark Bob's read": () => c().doc("n2").update({ read: true }),
    "update own with message": () => c().doc("n1").update({ message: "ok" }),
    "update own userUid -> bob": () => c().doc("n1").update({ userUid: "bob" }),
    "update own read + userUid": () => c().doc("n1").update({ read: true, userUid: "bob" }),
    "replace own with different data": () => c().doc("n1").set(note(ANNA, { message: "changed", read: true })),
    "replace own, drop required field": () => c().doc("n1").set((({ message, ...r }) => ({ ...r, read: true }))(note(ANNA))),
    "update read to string": () => c().doc("n1").update({ read: "true" }),
    "update read to 1": () => c().doc("n1").update({ read: 1 }),
    "update unset read": () => c().doc("n1").update({ read: FieldValue.delete() }),
    "delete own": () => c().doc("n1").delete(),
    "delete Bob's": () => c().doc("n2").delete(),
  });
  // controls
  await assertSucceeds(c().doc("n1").get());
  await assertSucceeds(c().where("userUid", "==", "ann").get());
  await assertSucceeds(c().doc("n1").update({ read: true }));
  await assertFails(c().doc("n1").update({ read: false })); // cannot flip back
  await assertSucceeds(c().doc("n1").set(note(ANNA, { read: true }))); // identical data except read -> allowed replace
});

// ===================================================================== lanes / parties / unlisted paths
test("e) lanes and parties: strictly per-person, shape and size limited", async () => {
  const me = db(ANNA).collection("users").doc("ann");
  const bobs = db(ANNA).collection("users").doc("bob");
  const many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => ["F" + i, { v: "x" }]));
  const party = { key: "k", name: "N", text: "T", n: 1, j: "J" };
  await allRefused({
    "write Bob's lane": () => bobs.collection("lanes").doc("L").set({ fields: {} }),
    "write Bob's party": () => bobs.collection("parties").doc("P").set(party),
    "read Bob's lanes": () => bobs.collection("lanes").get(),
    "read Bob's parties": () => bobs.collection("parties").get(),
    "lane 21 fields": () => me.collection("lanes").doc("a").set({ fields: many(21) }),
    "lane 500 fields": () => me.collection("lanes").doc("b").set({ fields: many(500) }),
    "lane fields list": () => me.collection("lanes").doc("c").set({ fields: [1, 2] }),
    "lane fields string": () => me.collection("lanes").doc("d").set({ fields: "x" }),
    "lane fields null": () => me.collection("lanes").doc("e").set({ fields: null }),
    "lane fields missing": () => me.collection("lanes").doc("f").set({ updatedAt: T }),
    "lane extra key": () => me.collection("lanes").doc("g").set({ fields: {}, owner: "bob" }),
    "lane empty doc": () => me.collection("lanes").doc("h").set({}),
    "lane merge adds key": () => me.collection("lanes").doc("i").set({ fields: {}, x: 1 }, { merge: true }),
    "party name 201": () => me.collection("parties").doc("a").set({ ...party, name: "N".repeat(201) }),
    "party text 1001": () => me.collection("parties").doc("b").set({ ...party, text: "T".repeat(1001) }),
    "party name number": () => me.collection("parties").doc("c").set({ ...party, name: 5 }),
    "party text null": () => me.collection("parties").doc("d").set({ ...party, text: null }),
    "party name missing": () => me.collection("parties").doc("e").set({ key: "k", text: "T" }),
    "party extra key": () => me.collection("parties").doc("f").set({ ...party, role: "admin" }),
    "party owner key": () => me.collection("parties").doc("g").set({ ...party, userUid: "bob" }),
    "unlisted subcollection under me": () => me.collection("other").doc("x").set({ a: 1 }),
    "unlisted subcollection get": () => me.collection("other").doc("x").get(),
    "unlisted sub-subcollection": () => me.collection("lanes").doc("L").collection("deep").doc("x").set({ a: 1 }),
    "unlisted sub-sub read": () => me.collection("lanes").doc("L").collection("deep").doc("x").get(),
    "unlisted under bldraft": () => db(ANNA).collection("bldraft").doc("ann__X").collection("sub").doc("y").set({ a: 1 }),
    "unlisted under bldraft (admin)": () => db(ADMIN).collection("bldraft").doc("ann__X").collection("sub").doc("y").set({ a: 1 }),
    "unlisted under notifications": () => db(ADMIN).collection("notifications").doc("n").collection("sub").doc("y").set({ a: 1 }),
  });
  // controls
  await allAllowed({
    "own lane": () => me.collection("lanes").doc("ok").set({ fields: many(20), updatedAt: T }),
    "own party": () => me.collection("parties").doc("ok").set(party),
    "own lane delete": () => me.collection("lanes").doc("ok").delete(),
  });
});

test("RISK (accepted) lane documents: values nested inside 'fields' are not size-checked (rules cannot loop); only the owner's own 1 MiB document limit applies", async () => {
  // Harmless to anyone else: the document is private to its owner, it can only fill their own quota.
  await assertSucceeds(db(ANNA).collection("users").doc("ann").collection("lanes").doc("big").set({ fields: { F: { v: "x".repeat(100000) } } }));
});

test("FINDING address-book entry fields key, n, j are unbounded and untyped (500 KB 'key')", async () => {
  await assertFails(db(ANNA).collection("users").doc("ann").collection("parties").doc("big").set({ key: "k".repeat(500000), name: "N", text: "T", n: 1, j: "j" }));
});

test("FINDING B/L createdAt / updatedAt accept a 500 KB string (timeOk has no size cap), bypassing every other size limit", async () => {
  const col = db(ANNA).collection("bldraft");
  await assertFails(col.doc(jobId(ANNA, "BIG1")).set(job(ANNA, "BIG1", { createdAt: "x".repeat(500000) })));
});

test("RISK attachedSheets items are not inspected: one 800 KB item and a nested map are accepted (known trade-off in the rules comment)", async () => {
  const col = db(ANNA).collection("bldraft");
  let deep = { v: "x" };
  for (let i = 0; i < 3; i++) deep = { n: deep };
  await allAllowed({
    "800 KB item": () => col.doc(jobId(ANNA, "SH1")).set(job(ANNA, "SH1", { attachedSheets: [{ id: 1, marks: "x".repeat(800000), description: "" }] })),
    "deep nesting": () => col.doc(jobId(ANNA, "SH2")).set(job(ANNA, "SH2", { attachedSheets: [{ id: 1, marks: "", description: "", deep }] })),
    "extra keys in item": () => col.doc(jobId(ANNA, "SH3")).set(job(ANNA, "SH3", { attachedSheets: [{ id: 1, marks: "", description: "", evil: [1, 2, 3] }] })),
  });
});

test("any path that is not listed is closed to everybody (admin, staff, stranger, deactivated, anonymous)", async () => {
  const people = { admin: db(ADMIN), staff: db(ANNA), stranger: db(NOBODY), gone: db(GONE), anon: anon() };
  const cases = {};
  const paths = [
    ["config", "x"], ["settings", "x"], ["systemSettings", "other"], ["systemSettings", "billTemplate"], ["secure", "other"],
    ["secure", "signature2"], ["bldraft2", "x"], ["notification", "x"], ["user", "x"], ["appUsers", "x"], ["consignorProfiles", "x"],
    ["bltemplate", "x"], ["bltemplates2", "x"], ["public", "x"], ["admin", "x"], ["roles", "adm"],
  ];
  for (const [who, d] of Object.entries(people)) {
    for (const [c, id] of paths) {
      cases[`${who} write ${c}/${id}`] = () => d.collection(c).doc(id).set({ a: 1 });
      cases[`${who} read ${c}/${id}`] = () => d.collection(c).doc(id).get();
    }
    cases[`${who} list systemSettings`] = () => d.collection("systemSettings").get();
    cases[`${who} list secure`] = () => d.collection("secure").get();
    cases[`${who} nested bltemplates/t1/sub/x`] = () => d.collection("bltemplates").doc("t1").collection("sub").doc("x").set({ a: 1 });
    cases[`${who} nested bltemplates/t1/sub/x get`] = () => d.collection("bltemplates").doc("t1").collection("sub").doc("x").get();
    cases[`${who} nested secure/signature/sub/x`] = () => d.collection("secure").doc("signature").collection("sub").doc("x").get();
    cases[`${who} nested users/ann/other/y`] = () => d.collection("users").doc("ann").collection("other").doc("y").set({ a: 1 });
    cases[`${who} nested bldraft/x/sub/y`] = () => d.collection("bldraft").doc("x").collection("sub").doc("y").get();
    cases[`${who} cg anything`] = () => d.collectionGroup("anything").get();
  }
  await allRefused(cases);
});

// ===================================================================== print template / signature image
test("f) print layouts and signature image: staff/stranger/deactivated/anon never write; admin limited in shape", async () => {
  await seed((x) => x.collection("bltemplates").doc("t1").set({ name: "L", pages: {}, updatedBy: "a", updatedAt: "x" }));
  await seed((x) => x.collection("secure").doc("signature").set({ dataUrl: "data:x", updatedBy: "a", updatedAt: "x" }));
  await seed((x) => x.collection("secure").doc("stamp").set({ dataUrl: "data:x", updatedBy: "a", updatedAt: "x" }));
  const tpl = { name: "Layout", pages: { bl: { fields: {} } }, updatedBy: ADMIN.email, updatedAt: T };
  const sig = { dataUrl: "data:i", updatedBy: ADMIN.email, updatedAt: T };
  const L = (p, id = "t1") => p.collection("bltemplates").doc(id);
  const cases = {};
  for (const [n, [p, who]] of Object.entries({ staff: [db(ANNA), ANNA], gone: [db(GONE), GONE], stranger: [db(NOBODY), NOBODY], anon: [anon(), { email: "anon@x.com" }] })) {
    const mine = { ...tpl, updatedBy: who.email }; // a perfectly valid layout under their own e-mail: only the role gate stops it
    cases[n + " overwrite layout"] = () => L(p).set(mine);
    cases[n + " create layout"] = () => L(p, "new").set(mine);
    cases[n + " merge layout"] = () => L(p).set({ name: "x" }, { merge: true });
    cases[n + " update layout"] = () => L(p).update({ name: "evil", updatedBy: who.email });
    cases[n + " delete layout"] = () => L(p).delete();
    cases[n + " overwrite signature"] = () => p.collection("secure").doc("signature").set(sig);
    cases[n + " update signature"] = () => p.collection("secure").doc("signature").update({ dataUrl: "data:evil" });
    cases[n + " delete signature"] = () => p.collection("secure").doc("signature").delete();
    cases[n + " overwrite stamp"] = () => p.collection("secure").doc("stamp").set(sig);
    cases[n + " update stamp"] = () => p.collection("secure").doc("stamp").update({ dataUrl: "data:evil" });
    cases[n + " delete stamp"] = () => p.collection("secure").doc("stamp").delete();
  }
  const A = db(ADMIN);
  Object.assign(cases, {
    "stranger read layout": () => L(db(NOBODY)).get(),
    "stranger read signature": () => db(NOBODY).collection("secure").doc("signature").get(),
    "deactivated read signature": () => db(GONE).collection("secure").doc("signature").get(),
    "anon read layout": () => L(anon()).get(),
    "admin layout name 81": () => L(A).set({ ...tpl, name: "x".repeat(81) }),
    "admin layout name empty": () => L(A).set({ ...tpl, name: "" }),
    "admin layout name null": () => L(A).set({ ...tpl, name: null }),
    "admin layout name list": () => L(A).set({ ...tpl, name: ["x"] }),
    "admin layout pages string": () => L(A).set({ ...tpl, pages: "x" }),
    "admin layout pages list": () => L(A).set({ ...tpl, pages: [{}] }),
    "admin layout pages null": () => L(A).set({ ...tpl, pages: null }),
    "admin layout extra key": () => L(A).set({ ...tpl, hook: "http://evil" }),
    "admin layout old image key": () => L(A).set({ ...tpl, image: "data:x" }),
    "admin layout forged updatedBy": () => L(A).set({ ...tpl, updatedBy: ADMIN2.email }),
    "admin layout missing updatedBy": () => L(A).set({ name: "x", pages: {}, updatedAt: T }),
    "admin signature 120001": () => A.collection("secure").doc("signature").set({ ...sig, dataUrl: "x".repeat(120001) }),
    "admin signature dataUrl number": () => A.collection("secure").doc("signature").set({ ...sig, dataUrl: 1 }),
    "admin signature dataUrl missing": () => A.collection("secure").doc("signature").set({ updatedBy: "a" }),
    "admin signature extra key": () => A.collection("secure").doc("signature").set({ ...sig, extra: 1 }),
    "admin stamp 120001": () => A.collection("secure").doc("stamp").set({ ...sig, dataUrl: "x".repeat(120001) }),
    "admin stamp dataUrl number": () => A.collection("secure").doc("stamp").set({ ...sig, dataUrl: 1 }),
    "admin stamp dataUrl missing": () => A.collection("secure").doc("stamp").set({ updatedBy: "a" }),
    "admin stamp extra key": () => A.collection("secure").doc("stamp").set({ ...sig, extra: 1 }),
    "admin stamp forged updatedBy": () => A.collection("secure").doc("stamp").set({ ...sig, updatedBy: ADMIN2.email }),
    "stranger read stamp": () => db(NOBODY).collection("secure").doc("stamp").get(),
    "deactivated read stamp": () => db(GONE).collection("secure").doc("stamp").get(),
    "anon read stamp": () => anon().collection("secure").doc("stamp").get(),
    "admin writes an unlisted secure document": () => A.collection("secure").doc("other").set(sig),
    "staff reads an unlisted secure document": () => db(ANNA).collection("secure").doc("other").get(),
  });
  await allRefused(cases);
  await allAllowed({
    "admin writes layout": () => L(A).set(tpl),
    "admin updates layout": () => L(A).update({ name: "Renamed", updatedAt: T }),
    "admin deletes layout": () => L(A).delete(),
    "admin writes signature": () => A.collection("secure").doc("signature").set(sig),
    "admin writes stamp": () => A.collection("secure").doc("stamp").set(sig),
    "staff reads stamp": () => db(ANNA).collection("secure").doc("stamp").get(),
    "admin deletes the stamp (back to the built-in one)": () => A.collection("secure").doc("stamp").delete(),
    "admin deletes the signature": () => A.collection("secure").doc("signature").delete(),
    "staff reads layout": () => L(db(ANNA)).get(),
    "staff lists layouts": () => db(ANNA).collection("bltemplates").get(),
  });
});

test("RISK every active staff member can read the admin's signature image (and could paste it onto forged paperwork offline)", async () => {
  await seed((x) => x.collection("secure").doc("signature").set({ dataUrl: "data:image/png;base64,AAAA", updatedBy: "a", updatedAt: "x" }));
  await assertSucceeds(db(ANNA).collection("secure").doc("signature").get());
});

// ===================================================================== data-shape attacks on B/L create
test("data shape: wrong types in every string field of a B/L (number, bool, null, map, list)", async () => {
  const col = db(ANNA).collection("bldraft");
  const FIELDS = ["Consignor", "Consignee", "NotifyParty", "DeliveryAgent", "ContainerNo", "Marks", "Description", "GrossWeight", "Measurement",
    "MTDNo", "ShipmentRef", "PlaceOfAcceptance", "DateOfAcceptance", "PortOfLoading", "PortOfDischarge", "VesselVoyage", "PlaceOfDelivery",
    "DateOfDelivery", "ModeOfTransport", "Route", "FreightAmount", "NumberOfBl", "PlaceAndDate", "FreightPayable", "attachedSheetMarks", "attachedSheetDescription"];
  const bad = { number: 7, bool: true, null: null, map: { a: 1 }, list: ["a"] };
  const cases = {};
  let i = 0;
  for (const f of FIELDS) {
    for (const [bn, bv] of Object.entries(bad)) {
      const id = "T" + i++;
      cases[`${f} = ${bn}`] = () => col.doc(jobId(ANNA, id)).set(job(ANNA, id, { [f]: bv }));
    }
  }
  await allRefused(cases);
});

test("data shape: JobNo / jobKey / typeText / status / flags / timestamps", async () => {
  const col = db(ANNA).collection("bldraft");
  const mk = (id, extra, jobNo = id) => col.doc(jobId(ANNA, id)).set(job(ANNA, jobNo, extra));
  await allRefused({
    "JobNo number": () => col.doc(jobId(ANNA, "a1")).set({ ...job(ANNA, "a1"), JobNo: 5, jobKey: "5" }),
    "JobNo null": () => col.doc(jobId(ANNA, "a2")).set({ ...job(ANNA, "a2"), JobNo: null }),
    "JobNo map": () => col.doc(jobId(ANNA, "a3")).set({ ...job(ANNA, "a3"), JobNo: { a: 1 } }),
    "JobNo missing": () => col.doc(jobId(ANNA, "a4")).set((({ JobNo, ...r }) => r)(job(ANNA, "a4"))),
    "JobNo empty": () => col.doc(jobId(ANNA, "a5")).set({ ...job(ANNA, "a5"), JobNo: "", jobKey: "" }),
    "JobNo 61 chars": () => mk("a6", {}, "J".repeat(61)),
    "jobKey missing": () => col.doc(jobId(ANNA, "a7")).set((({ jobKey, ...r }) => r)(job(ANNA, "a7"))),
    "jobKey not lower": () => mk("a8", { jobKey: "A8" }),
    "jobKey untrimmed": () => col.doc(jobId(ANNA, "a9")).set({ ...job(ANNA, " a9 "), jobKey: " a9 " }),
    "jobKey someone else's": () => mk("a10", { jobKey: "j1" }),
    "jobKey number": () => mk("a11", { jobKey: 11 }),
    "typeText missing": () => col.doc(jobId(ANNA, "b1")).set((({ typeText, ...r }) => r)(job(ANNA, "b1"))),
    "typeText null": () => mk("b2", { typeText: null }),
    "typeText number": () => mk("b3", { typeText: 1 }),
    "typeText Original": () => mk("b4", { typeText: "Original" }),
    "typeText list": () => mk("b5", { typeText: ["bl"] }),
    "status Approved": () => mk("c1", { status: "Approved" }),
    "status null": () => mk("c2", { status: null }),
    "status number": () => mk("c3", { status: 1 }),
    "status done": () => mk("c4", { status: "done" }),
    "status revision_requested": () => mk("c5", { status: "revision_requested" }),
    "sign missing": () => col.doc(jobId(ANNA, "d1")).set((({ sign, ...r }) => r)(job(ANNA, "d1"))),
    "sign null": () => mk("d2", { sign: null }),
    "sign boolean false": () => mk("d3", { sign: false }),
    "sign False": () => mk("d4", { sign: "False" }),
    "sign true": () => mk("d5", { sign: "true" }),
    "showSignature null": () => mk("e1", { showSignature: null }),
    "showStamp string": () => mk("e2", { showStamp: "true" }),
    "createdAt null": () => mk("f1", { createdAt: null }),
    "createdAt map": () => mk("f2", { createdAt: { seconds: 1 } }),
    "updatedAt bool": () => mk("f3", { updatedAt: true }),
    "attachedSheets 31": () => mk("g1", { attachedSheets: Array.from({ length: 31 }, (_, i) => ({ id: i })) }),
    "attachedSheets 100": () => mk("g2", { attachedSheets: Array.from({ length: 100 }, (_, i) => ({ id: i })) }),
    "attachedSheets 1000": () => mk("g3", { attachedSheets: Array.from({ length: 1000 }, (_, i) => ({ id: i })) }),
    "attachedSheets null item": () => mk("g4", { attachedSheets: [null] }),
    "attachedSheets number": () => mk("g6", { attachedSheets: 3 }),
    "attachedSheets null": () => mk("g7", { attachedSheets: null }),
    "attachedSheets 30 + bad last": () => mk("g8", { attachedSheets: [...Array.from({ length: 29 }, (_, i) => ({ id: i })), null] }),
    "field with a dot": () => mk("h1", { "a.b": 1 }),
    "field with a slash": () => mk("h2", { "a/b": 1 }),
    "empty-ish extra field": () => mk("h4", { x: null }),
    "case-variant of a field (consignor)": () => mk("h5", { consignor: "x" }),
    "case-variant of ownerUid (owneruid)": () => mk("h6", { owneruid: "bob" }),
    "Description 30001": () => mk("i1", { Description: "x".repeat(30001) }),
    "5 cargo fields 6001 each": () => mk("i2", { ContainerNo: "x".repeat(6001), Marks: "x".repeat(6001), Description: "x".repeat(6001), GrossWeight: "x".repeat(6001), Measurement: "x".repeat(6001) }),
    "party fields 4001 total": () => mk("i3", { Consignor: "x".repeat(2000), Consignee: "x".repeat(2001) }),
    "short fields 3001 total": () => mk("i4", { MTDNo: "x".repeat(1500), PlaceAndDate: "x".repeat(1501) }),
    "sheet mirrors 24001 total": () => mk("i5", { attachedSheetMarks: "x".repeat(12000), attachedSheetDescription: "x".repeat(12001) }),
    "unicode inflation (4001 emoji chars)": () => mk("i6", { Consignor: "😀".repeat(4001) }),
  });
  await allAllowed({
    "valid, status pending": () => mk("ok1", { status: "pending" }),
    "valid, typeText bl": () => mk("ok2", { typeText: "bl", showSignature: false, showStamp: true }),
    "valid at limits": () => mk("ok3", { Consignor: "x".repeat(1000), Consignee: "x".repeat(1000), NotifyParty: "x".repeat(1000), DeliveryAgent: "x".repeat(1000) }),
  });
});

test("FINDING a whitespace-only JobNo is accepted (jobKey becomes the empty string)", async () => {
  // JobNo.size() > 0 passes for "   ", and jobKey == JobNo.trim().lower() == "" matches. Such a B/L can never be found by its Job No.
  await assertFails(db(ANNA).collection("bldraft").doc(jobId(ANNA, "   ")).set(job(ANNA, "   ")));
});

test("FINDING the document id is not tied to the Job No (one owner can hold many documents with the same JobNo, ids unrelated to JobNo)", async () => {
  const col = db(ANNA).collection("bldraft");
  await assertSucceeds(col.doc(jobId(ANNA, "J1")).set(job(ANNA, "J1")));
  // second document, same owner, same Job No, different id
  await assertFails(col.doc(jobId(ANNA, "J1-copy")).set(job(ANNA, "J1")));
});

test("RISK two staff members can hold the same Job No (spec: 'never collides'); an admin searching jobKey sees both", async () => {
  await putJob(ANNA, "SAME");
  await assertSucceeds(db(BOB).collection("bldraft").doc(jobId(BOB, "SAME")).set(job(BOB, "SAME")));
  const s = await db(ADMIN).collection("bldraft").where("jobKey", "==", "same").get();
  if (s.size !== 2) throw new Error("expected 2, got " + s.size);
});

test("RISK staff can create unlimited documents (no quota in rules): a compromised account can burn the free-plan write/storage quota", async () => {
  const col = db(ANNA).collection("bldraft");
  for (let i = 0; i < 25; i++) await assertSucceeds(col.doc(jobId(ANNA, "SPAM" + i)).set(job(ANNA, "SPAM" + i)));
});

// ===================================================================== token e-mail vs profile e-mail
test("FINDING identity e-mail is taken from the (user-changeable) Auth token, not from the profile: staff can stamp ownerEmail/lastEdited with an e-mail that is not theirs", async () => {
  // Anna changes her Auth e-mail (client updateEmail, allowed unless 'verify before update' is enforced). Her profile still says anna@gmail.com.
  const d = dbTok("ann", { email: "ceo@bigcorp.com" });
  await assertFails(d.collection("bldraft").doc("ann__IMP1").set(job({ uid: "ann", email: "ceo@bigcorp.com" }, "IMP1")));
});

test("FINDING identity e-mail from the token: an admin whose Auth e-mail was changed can sign as someone else", async () => {
  await putJob(ANNA, "J1");
  const d = dbTok("adm", { email: "ceo@bigcorp.com" });
  await assertFails(d.collection("bldraft").doc(jobId(ANNA, "J1")).update({ sign: "true", signedBy: "ceo@bigcorp.com", signedAt: T }));
});

// ===================================================================== batched writes and transactions
test("timing) a batch containing one forbidden write fails as a whole (no partial effect)", async () => {
  await putJob(BOB, "BJ");
  const d = db(ANNA);
  const b = d.batch();
  b.set(d.collection("bldraft").doc(jobId(ANNA, "NEW")), job(ANNA, "NEW"));
  b.update(d.collection("bldraft").doc(jobId(BOB, "BJ")), { Consignor: "x", lastEdited: ANNA.email });
  await assertFails(b.commit());
  let exists = false;
  await seed(async (x) => { exists = (await x.collection("bldraft").doc(jobId(ANNA, "NEW")).get()).exists; });
  if (exists) throw new Error("the valid half of a rejected batch was written");
});

test("timing) batch: valid job + self-promotion, valid job + forged sign, valid job + notification: all refused", async () => {
  const d = db(ANNA);
  const mk = () => { const b = d.batch(); b.set(d.collection("bldraft").doc(jobId(ANNA, "OKJ")), job(ANNA, "OKJ")); return b; };
  let b = mk(); b.update(d.collection("users").doc("ann"), { role: "admin" });
  await assertFails(b.commit());
  b = mk(); b.update(d.collection("bldraft").doc(jobId(ANNA, "OKJ")), { sign: "true" });
  await assertFails(b.commit());
  b = mk(); b.set(d.collection("notifications").doc("zz"), note(ANNA));
  await assertFails(b.commit());
  b = mk(); b.set(d.collection("users").doc("ann2"), { email: "a2@gmail.com", role: "admin", active: true, mustChangePassword: true, createdBy: "ann" });
  await assertFails(b.commit());
});

test("timing) two writes to the SAME B/L in one batch: create then forge on top of it is refused", async () => {
  const d = db(ANNA);
  const ref = d.collection("bldraft").doc(jobId(ANNA, "TWO"));
  const b = d.batch();
  b.set(ref, job(ANNA, "TWO"));
  b.update(ref, { approvedBy: ADMIN.email, status: "approved", lastEdited: ANNA.email });
  await assertFails(b.commit());
  const b2 = d.batch();
  b2.set(ref, job(ANNA, "TWO"));
  b2.update(ref, { ownerUid: "bob", ownerEmail: BOB.email, lastEdited: ANNA.email });
  await assertFails(b2.commit());
});

test("timing) transactions give no way around the rules (read others, forge sign, steal) but legitimate ones work", async () => {
  await putJob(BOB, "BJ");
  await putJob(ANNA, "AJ");
  const d = db(ANNA);
  await assertFails(d.runTransaction(async (t) => { await t.get(d.collection("bldraft").doc(jobId(BOB, "BJ"))); }));
  await assertFails(d.runTransaction(async (t) => { t.update(d.collection("bldraft").doc(jobId(BOB, "BJ")), { Consignor: "x", lastEdited: ANNA.email }); }));
  await assertFails(d.runTransaction(async (t) => {
    const r = d.collection("bldraft").doc(jobId(ANNA, "AJ"));
    await t.get(r);
    t.update(r, { sign: "true", lastEdited: ANNA.email });
  }));
  await assertFails(d.runTransaction(async (t) => { t.update(d.collection("users").doc("ann"), { role: "admin" }); }));
  await assertSucceeds(d.runTransaction(async (t) => {
    const r = d.collection("bldraft").doc(jobId(ANNA, "AJ"));
    const s = await t.get(r);
    t.update(r, { Consignor: s.data().Consignor + "!", lastEdited: ANNA.email });
  }));
});

test("timing) deactivated person inside a transaction / batch is refused as well", async () => {
  await putJob(GONE, "GJ");
  const d = db(GONE);
  await assertFails(d.runTransaction(async (t) => { await t.get(d.collection("bldraft").doc(jobId(GONE, "GJ"))); }));
  const b = d.batch();
  b.update(d.collection("bldraft").doc(jobId(GONE, "GJ")), { Consignor: "x", lastEdited: GONE.email });
  await assertFails(b.commit());
});

// ===================================================================== positive controls (harness validity)
test("control) legitimate staff flow: create, read, list, edit, resubmit; mixed-case token e-mail is fine", async () => {
  const d = db(ANNA);
  const ref = d.collection("bldraft").doc(jobId(ANNA, "OK1"));
  await assertSucceeds(ref.set(job(ANNA, "OK1")));
  await assertSucceeds(ref.get());
  const l = await assertSucceeds(d.collection("bldraft").where("ownerUid", "==", "ann").get());
  if (l.size !== 1) throw new Error("expected 1");
  await assertSucceeds(ref.update({ Consignor: "NEW", status: "pending", lastEdited: ANNA.email }));
  const mixed = dbTok("ann", { email: "Anna@Gmail.com" }); // token e-mail casing differs from the lower-case profile
  await assertSucceeds(mixed.collection("bldraft").doc(jobId(ANNA, "OK2")).set(job(ANNA, "OK2")));
});

test("control) legitimate admin flow: read all, approve, request revision with notification, transfer, sign; owner is then locked out", async () => {
  await putJob(ANNA, "J1");
  const a = db(ADMIN);
  const all = await assertSucceeds(a.collection("bldraft").get());
  if (all.size !== 1) throw new Error("admin should see 1");
  const ref = bl(ADMIN, ANNA, "J1");
  await assertSucceeds(ref.update({ status: "revision_requested", revisionComment: "fix", revisionAssignedTo: "bob", ...transfer(BOB) }));
  await assertSucceeds(a.collection("notifications").doc("n1").set(note(BOB)));
  await assertSucceeds(db(BOB).collection("notifications").doc("n1").update({ read: true }));
  await assertSucceeds(bl(BOB, ANNA, "J1").update({ GrossWeight: "5", status: "pending", lastEdited: BOB.email }));
  await assertSucceeds(ref.update({ status: "approved", approvedBy: ADMIN.email, approvedAt: T }));
  await assertSucceeds(ref.update(signNow(ADMIN)));
  await assertFails(bl(BOB, ANNA, "J1").update({ GrossWeight: "6", lastEdited: BOB.email }));
});

test("control) own lanes, parties, profile flag, template read all work for the right person", async () => {
  await seed((x) => x.collection("users").doc("ann").update({ mustChangePassword: true }));
  await allAllowed({
    "own lane": () => db(ANNA).collection("users").doc("ann").collection("lanes").doc("L").set({ fields: { PortOfLoading: {} }, updatedAt: T }),
    "own party": () => db(ANNA).collection("users").doc("ann").collection("parties").doc("P").set({ key: "k", name: "N", text: "T", n: 1, j: "J" }),
    "own party read": () => db(ANNA).collection("users").doc("ann").collection("parties").doc("P").get(),
    "clear own flag": () => db(ANNA).collection("users").doc("ann").update({ mustChangePassword: false }),
    "own profile": () => db(ANNA).collection("users").doc("ann").get(),
    "admin lists team": () => db(ADMIN).collection("users").get(),
    "admin reads Anna's profile": () => db(ADMIN).collection("users").doc("ann").get(),
    "admin2 acts after admin1 (both active)": () => db(ADMIN2).collection("bldraft").get(),
  });
});
