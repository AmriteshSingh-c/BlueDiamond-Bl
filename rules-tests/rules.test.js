// Live checks of firestore.rules against the Firestore emulator.  npm run test:rules
// No real Firebase project and no credentials are involved.
// Every permission and refusal listed in docs/DATA-MODEL.md has at least one test here.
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
const ADMIN2 = { uid: "adm2", email: "admin2@gmail.com" }; // a second administrator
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
    await prof(ADMIN2, "admin");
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

const note = (to, extra = {}) => ({
  userUid: to.uid,
  userEmail: to.email,
  type: "revision",
  title: "Revision requested",
  message: "Please revise J1",
  jobNo: "J1",
  jobId: `${to.uid}__J1`,
  comment: "fix the weight",
  targetRoute: "/bl/J1",
  read: false,
  createdAt: "2026-11-26T10:00:00Z",
  adminEmail: ADMIN.email,
  ...extra,
});
const putNote = (id, to, extra) => seed((d) => d.collection("notifications").doc(id).set(note(to, extra)));

const transfer = (to, extra = {}) => ({ ownerUid: to.uid, ownerEmail: to.email, updatedAt: "2026-11-26T10:00:00Z", ...extra });

// ----------------------------------------------------------------- access
test("signed-out visitors get nothing", async () => {
  await putJob(ANNA, "J1");
  await putNote("n1", ANNA);
  await assertFails(anon().collection("bldraft").get());
  await assertFails(anon().collection("bldraft").doc(jobId(ANNA, "J1")).get());
  await assertFails(anon().collection("users").doc("ann").get());
  await assertFails(anon().collection("notifications").where("userUid", "==", "ann").get());
  await assertFails(anon().collection("bltemplates").doc("t1").get());
  await assertFails(anon().collection("bltemplates").get());
  await assertFails(anon().collection("secure").doc("signature").get());
  await assertFails(anon().collection("bldraft").doc("x__y").set(job(ANNA, "y")));
});

test("a signed-in account with no profile gets nothing", async () => {
  await putJob(ANNA, "J1");
  await putNote("n1", NOBODY);
  await assertFails(db(NOBODY).collection("bldraft").where("ownerUid", "==", NOBODY.uid).get());
  await assertFails(db(NOBODY).collection("bldraft").doc(jobId(ANNA, "J1")).get());
  await assertFails(db(NOBODY).collection("bldraft").doc(jobId(NOBODY, "X")).set(job(NOBODY, "X")));
  await assertFails(db(NOBODY).collection("notifications").where("userUid", "==", NOBODY.uid).get());
  await assertFails(db(NOBODY).collection("bltemplates").doc("t1").get());
  await assertFails(db(NOBODY).collection("bltemplates").get());
  await assertFails(db(NOBODY).collection("secure").doc("signature").get());
  await assertFails(db(NOBODY).collection("users").doc("nob").collection("parties").doc("p").set({ key: "k", name: "n", text: "t", n: 1, j: "j" }));
});

test("a deactivated person is blocked everywhere but can still read their own profile", async () => {
  await putJob(GONE, "J1");
  await putNote("n1", GONE);
  await seed((d) => d.collection("users").doc("gone").collection("lanes").doc("L1").set({ fields: {} }));
  await seed((d) => d.collection("bltemplates").doc("t1").set({ name: "L", pages: {}, updatedBy: "a", updatedAt: "x" }));
  await seed((d) => d.collection("secure").doc("signature").set({ dataUrl: "data:x", updatedBy: "a", updatedAt: "x" }));
  await assertFails(db(GONE).collection("bldraft").where("ownerUid", "==", GONE.uid).get());
  await assertFails(db(GONE).collection("bldraft").doc(jobId(GONE, "J1")).get());
  await assertFails(db(GONE).collection("bldraft").doc(jobId(GONE, "J2")).set(job(GONE, "J2")));
  await assertFails(bl(GONE, GONE, "J1").update({ Consignor: "x", lastEdited: GONE.email }));
  await assertFails(db(GONE).collection("notifications").where("userUid", "==", GONE.uid).get());
  await assertFails(db(GONE).collection("notifications").doc("n1").update({ read: true }));
  await assertFails(db(GONE).collection("users").doc("gone").collection("lanes").doc("L1").get());
  await assertFails(db(GONE).collection("bltemplates").doc("t1").get());
  await assertFails(db(GONE).collection("bltemplates").get());
  await assertFails(db(GONE).collection("secure").doc("signature").get());
  await assertSucceeds(db(GONE).collection("users").doc("gone").get());
});

test("a deactivated administrator is blocked too", async () => {
  await putJob(ANNA, "J1");
  await seed((d) => d.collection("users").doc("adm2").update({ active: false }));
  await assertFails(db(ADMIN2).collection("bldraft").get());
  await assertFails(db(ADMIN2).collection("users").get());
  await assertFails(bl(ADMIN2, ANNA, "J1").update({ sign: "true", signedBy: ADMIN2.email, signedAt: "x" }));
  await assertFails(db(ADMIN2).collection("notifications").doc("n").set(note(ANNA)));
  await assertFails(db(ADMIN2).collection("bltemplates").doc("t1").set({ name: "L", pages: {}, updatedBy: ADMIN2.email, updatedAt: "x" }));
});

// --------------------------------------------------------------- profiles
test("nobody can promote themselves or change their own role/active flag", async () => {
  await assertFails(db(ANNA).collection("users").doc("ann").update({ role: "admin" }));
  await assertFails(db(ANNA).collection("users").doc("ann").update({ active: false, role: "user" }));
  await assertFails(db(ANNA).collection("users").doc("zzz").set({ email: "z@gmail.com", role: "admin", active: true, mustChangePassword: false, createdBy: "ann" }));
  await assertFails(db(ADMIN).collection("users").doc("adm").update({ active: false })); // admin cannot lock themselves out
  await assertFails(db(ADMIN).collection("users").doc("adm").update({ role: "user" })); // nor demote themselves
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

test("admin cannot create a profile with a made-up shape, nor delete one, nor edit an e-mail", async () => {
  const users = db(ADMIN).collection("users");
  await assertFails(users.doc("x1").set({ email: "x@gmail.com", role: "superuser", active: true, mustChangePassword: true, createdBy: "adm" }));
  await assertFails(users.doc("x2").set({ email: "x@gmail.com", role: "user", active: true, mustChangePassword: true, createdBy: "someone-else" }));
  await assertFails(users.doc("x3").set({ email: "x@gmail.com", role: "user", active: true, mustChangePassword: true, createdBy: "adm", isOwner: true }));
  await assertFails(users.doc("x4").set({ email: "X@Gmail.com", role: "user", active: true, mustChangePassword: true, createdBy: "adm" })); // e-mail must be lower-case
  await assertFails(users.doc("bob").delete());
  await assertFails(users.doc("bob").update({ email: "other@gmail.com" }));
});

test("a person can clear only their own must-change-password flag", async () => {
  await seed((d) => d.collection("users").doc("ann").update({ mustChangePassword: true }));
  await assertFails(db(ANNA).collection("users").doc("ann").update({ mustChangePassword: false, role: "admin" }));
  await assertSucceeds(db(ANNA).collection("users").doc("ann").update({ mustChangePassword: false }));
  await assertFails(db(ANNA).collection("users").doc("bob").update({ mustChangePassword: false }));
  await assertFails(db(ANNA).collection("users").doc("ann").update({ mustChangePassword: true })); // cannot set it back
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
  await assertFails(col.doc(jobId(ANNA, "A2b")).set(job(ANNA, "A2b", { sign: true }))); // writers write strings
  await assertFails(col.doc(jobId(ANNA, "A3")).set(job(ANNA, "A3", { lastEdited: "someone@else.com" })));
  await assertFails(col.doc(jobId(ANNA, "A4")).set(job(ANNA, "A4", { ownerUid: "bob" })));
  await assertFails(col.doc("A5").set(job(ANNA, "A5"))); // id must carry the owner
  await assertFails(col.doc(jobId(ANNA, "A6")).set(job(ANNA, "A6", { secretNote: "x" }))); // unknown field
  await assertFails(col.doc(jobId(ANNA, "A7")).set(job(ANNA, "A7", { typeText: "hacked" })));
  await assertFails(col.doc(jobId(ANNA, "A8")).set(job(ANNA, "A8", { Description: "x".repeat(30001) })));
  await assertFails(col.doc(jobId(ANNA, "A9")).set(job(ANNA, "A9", { jobKey: "different" })));
  await assertFails(col.doc(jobId(ANNA, "A10")).set(job(ANNA, "A10", { ownerEmail: "someone@else.com" })));
  await assertFails(col.doc(jobId(ANNA, "A11")).set({ ...job(ANNA, "A11"), JobNo: "" })); // JobNo required
  await assertFails(col.doc(jobId(BOB, "A12")).set(job(ANNA, "A12"))); // Bob's namespace
});

test("jobKey is JobNo trimmed and lower-cased", async () => {
  const col = db(ANNA).collection("bldraft");
  await assertSucceeds(col.doc(jobId(ANNA, "Ab%2F1")).set(job(ANNA, "Ab/1")));
  await assertSucceeds(col.doc(jobId(ANNA, "Sp1")).set(job(ANNA, " Sp1 ")));
  await assertFails(col.doc(jobId(ANNA, "Up1")).set(job(ANNA, "Up1", { jobKey: "Up1" }))); // not lower-cased
});

test("staff cannot forge approval, revision, signature or status fields when creating", async () => {
  const col = db(ANNA).collection("bldraft");
  await assertSucceeds(col.doc(jobId(ANNA, "S0")).set(job(ANNA, "S0", { status: "pending" })));
  await assertFails(col.doc(jobId(ANNA, "S1")).set(job(ANNA, "S1", { status: "approved" })));
  await assertFails(col.doc(jobId(ANNA, "S2")).set(job(ANNA, "S2", { status: "revision_requested" })));
  await assertFails(col.doc(jobId(ANNA, "S3")).set(job(ANNA, "S3", { status: "weird" })));
  await assertFails(col.doc(jobId(ANNA, "S4")).set(job(ANNA, "S4", { approvedBy: ADMIN.email })));
  await assertFails(col.doc(jobId(ANNA, "S5")).set(job(ANNA, "S5", { approvedAt: "2026-01-01T00:00:00Z" })));
  await assertFails(col.doc(jobId(ANNA, "S6")).set(job(ANNA, "S6", { revisionComment: "c" })));
  await assertFails(col.doc(jobId(ANNA, "S7")).set(job(ANNA, "S7", { revisionAssignedTo: "ann" })));
  await assertFails(col.doc(jobId(ANNA, "S8")).set(job(ANNA, "S8", { signedBy: ADMIN.email })));
  await assertFails(col.doc(jobId(ANNA, "S9")).set(job(ANNA, "S9", { signedAt: "x" })));
});

test("B/L content: attached sheets, flags and size limits", async () => {
  const col = db(ANNA).collection("bldraft");
  const sheets = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, marks: "m" + i, description: "d" + i }));
  await assertSucceeds(col.doc(jobId(ANNA, "C1")).set(job(ANNA, "C1", { attachedSheets: sheets(3), showSignature: true, showStamp: false })));
  await assertSucceeds(col.doc(jobId(ANNA, "C2")).set(job(ANNA, "C2", { attachedSheets: [{ id: "s-1", marks: "", description: "" }] }))); // string id
  await assertSucceeds(col.doc(jobId(ANNA, "C3")).set(job(ANNA, "C3", { attachedSheets: sheets(30) })));
  await assertSucceeds(col.doc(jobId(ANNA, "C3b")).set(job(ANNA, "C3b", { attachedSheets: [] })));
  await assertSucceeds(
    col.doc(jobId(ANNA, "C3c")).set(
      job(ANNA, "C3c", { attachedSheetMarks: "x".repeat(12000), attachedSheetDescription: "y".repeat(12000), Description: "z".repeat(6000) })
    )
  );
  await assertFails(col.doc(jobId(ANNA, "C4")).set(job(ANNA, "C4", { attachedSheets: sheets(31) }))); // too many
  await assertFails(col.doc(jobId(ANNA, "C5")).set(job(ANNA, "C5", { attachedSheets: "not a list" })));
  await assertFails(col.doc(jobId(ANNA, "C5b")).set(job(ANNA, "C5b", { attachedSheets: { 0: {} } }))); // a map is not a list
  await assertFails(col.doc(jobId(ANNA, "C8")).set(job(ANNA, "C8", { attachedSheets: ["x"] }))); // items must be maps
  await assertFails(col.doc(jobId(ANNA, "C8b")).set(job(ANNA, "C8b", { attachedSheets: [...sheets(29), 7] }))); // the last slot is checked too
  await assertFails(col.doc(jobId(ANNA, "C11")).set(job(ANNA, "C11", { showSignature: "yes" })));
  await assertFails(col.doc(jobId(ANNA, "C12")).set(job(ANNA, "C12", { showStamp: 1 })));
  // size limits are per group of fields (rules budget): parties 4000, short fields 3000, cargo texts 30000, sheet mirrors 24000
  await assertSucceeds(col.doc(jobId(ANNA, "C13a")).set(job(ANNA, "C13a", { Consignor: "x".repeat(1000), Consignee: "x".repeat(1000), NotifyParty: "x".repeat(1000), DeliveryAgent: "x".repeat(1000) })));
  await assertFails(col.doc(jobId(ANNA, "C13")).set(job(ANNA, "C13", { Consignor: "x".repeat(4001) })));
  await assertFails(col.doc(jobId(ANNA, "C14")).set(job(ANNA, "C14", { PortOfLoading: "x".repeat(3001) })));
  await assertFails(col.doc(jobId(ANNA, "C15")).set(job(ANNA, "C15", { attachedSheetMarks: "x".repeat(24001) })));
  await assertFails(col.doc(jobId(ANNA, "C15b")).set(job(ANNA, "C15b", { Marks: "x".repeat(30001) })));
  await assertFails(col.doc(jobId(ANNA, "C16")).set(job(ANNA, "C16", { Consignee: 42 }))); // wrong type
  await assertFails(col.doc(jobId(ANNA, "C16b")).set(job(ANNA, "C16b", { Route: ["a"] }))); // wrong type
  await assertFails(col.doc(jobId(ANNA, "C16c")).set(job(ANNA, "C16c", { MTDNo: null })));
  await assertFails(col.doc(jobId(ANNA, "C17")).set(job(ANNA, "C17", { createdAt: 12 }))); // timestamp or ISO string only
  await assertSucceeds(col.doc(jobId(ANNA, "C18")).set(job(ANNA, "C18", { createdAt: new Date(), updatedAt: "2026-11-26T10:00:00Z" })));
});

test("templateId: staff set it on create and update of their own unsigned B/L; type and size limited", async () => {
  const col = db(ANNA).collection("bldraft");
  await assertSucceeds(col.doc(jobId(ANNA, "T1")).set(job(ANNA, "T1", { templateId: "layout-1" })));
  await assertSucceeds(col.doc(jobId(ANNA, "T1b")).set(job(ANNA, "T1b", { templateId: "" }))); // empty = standard
  await assertSucceeds(col.doc(jobId(ANNA, "T1c")).set(job(ANNA, "T1c", { templateId: "x".repeat(80) })));
  await assertFails(col.doc(jobId(ANNA, "T2")).set(job(ANNA, "T2", { templateId: "x".repeat(81) })));
  await assertFails(col.doc(jobId(ANNA, "T3")).set(job(ANNA, "T3", { templateId: 5 })));
  await assertFails(col.doc(jobId(ANNA, "T4")).set(job(ANNA, "T4", { templateId: null })));
  await assertFails(col.doc(jobId(ANNA, "T5")).set(job(ANNA, "T5", { templateId: ["a"] })));
  await assertFails(col.doc(jobId(ANNA, "T6")).set(job(ANNA, "T6", { templateId: { a: 1 } })));
  const ref = bl(ANNA, ANNA, "T1");
  await assertSucceeds(ref.update({ templateId: "layout-2", lastEdited: ANNA.email }));
  await assertFails(ref.update({ templateId: "x".repeat(81), lastEdited: ANNA.email }));
  await assertFails(ref.update({ templateId: 7, lastEdited: ANNA.email }));
  await assertFails(ref.update({ templateId: true, lastEdited: ANNA.email }));
  await assertFails(bl(BOB, ANNA, "T1").update({ templateId: "mine", lastEdited: BOB.email })); // not Bob's B/L
});

test("templateId: the admin cannot change it, and a signed or approved B/L locks it for its owner", async () => {
  await putJob(ANNA, "J1", { templateId: "layout-1" });
  await assertFails(bl(ADMIN, ANNA, "J1").update({ templateId: "other" }));
  await assertFails(bl(ADMIN, ANNA, "J1").update({ templateId: "other", status: "approved", approvedBy: ADMIN.email, approvedAt: "x" }));
  await assertFails(bl(ADMIN, ANNA, "J1").update({ templateId: null }));
  await assertSucceeds(bl(ADMIN, ANNA, "J1").update({ status: "approved", approvedBy: ADMIN.email, approvedAt: "x" })); // untouched templateId is fine
  await assertFails(bl(ANNA, ANNA, "J1").update({ templateId: "other", lastEdited: ANNA.email })); // approved: content locked
  await putJob(ANNA, "J2", { templateId: "layout-1", sign: "true", signedBy: ADMIN.email, signedAt: "x" });
  await assertFails(bl(ANNA, ANNA, "J2").update({ templateId: "other", lastEdited: ANNA.email })); // signed
  await assertFails(bl(ANNA, ANNA, "J2").set(job(ANNA, "J2", { templateId: "other" })));
  await putJob(ANNA, "J3");
  await assertSucceeds(bl(ANNA, ANNA, "J3").update({ templateId: "first", lastEdited: ANNA.email })); // added later to an old B/L
  await assertSucceeds(bl(ANNA, ANNA, "J3").update({ Consignor: "other edit", lastEdited: ANNA.email })); // and keeps working
});

// A real B/L has every field filled. Firestore lets a rule evaluate only 1000 expressions, so these
// guard against the rules growing past that budget (a refusal here would mean real saves fail).
const FIELDS = ["Consignor", "Consignee", "NotifyParty", "DeliveryAgent", "ContainerNo", "Marks", "Description", "GrossWeight", "Measurement",
  "MTDNo", "ShipmentRef", "PlaceOfAcceptance", "DateOfAcceptance", "PortOfLoading", "PortOfDischarge", "VesselVoyage", "PlaceOfDelivery",
  "DateOfDelivery", "ModeOfTransport", "Route", "FreightAmount", "NumberOfBl", "PlaceAndDate", "FreightPayable",
  "attachedSheetMarks", "attachedSheetDescription"];
const SHEETS30 = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, marks: "m", description: "d" }));
const fullJob = (p, jobNo, extra = {}) =>
  job(p, jobNo, {
    ...Object.fromEntries(FIELDS.map((k) => [k, "value of " + k])),
    typeText: "original", showSignature: true, showStamp: true, status: "pending", templateId: "x".repeat(80),
    attachedSheets: SHEETS30, createdAt: new Date(), updatedAt: "2026-11-26T10:00:00Z", ...extra,
  });

test("a completely filled-in B/L with 30 attached sheets can be created and edited", async () => {
  const ref = bl(ANNA, ANNA, "FULL");
  await assertSucceeds(ref.set(fullJob(ANNA, "FULL")));
  await assertSucceeds(ref.update({ Consignor: "changed", lastEdited: ANNA.email }));
  await assertSucceeds(ref.update({ attachedSheets: SHEETS30.slice(0, 29), lastEdited: ANNA.email }));
  await assertSucceeds(ref.set(fullJob(ANNA, "FULL", { Marks: "again" })));
});

test("the admin can approve, sign and transfer a completely filled-in B/L", async () => {
  await seed((d) => d.collection("bldraft").doc(jobId(ANNA, "FULL")).set(fullJob(ANNA, "FULL", { createdAt: "2026-11-01T00:00:00Z" })));
  const ref = bl(ADMIN, ANNA, "FULL");
  await assertSucceeds(ref.update({ status: "approved", approvedBy: ADMIN.email, approvedAt: "2026-11-26T10:00:00Z", updatedAt: "2026-11-26T10:00:00Z" }));
  await assertSucceeds(ref.update({ sign: "true", signedBy: ADMIN.email, signedAt: "2026-11-26T10:01:00Z" }));
  await assertSucceeds(ref.update(transfer(BOB, { status: "revision_requested", revisionComment: "c", revisionAssignedTo: "bob" })));
  await assertSucceeds(bl(BOB, ANNA, "FULL").get());
});

test("staff can edit their own unsigned B/L but never sign, re-assign or delete it", async () => {
  await putJob(ANNA, "J1");
  const ref = bl(ANNA, ANNA, "J1");
  await assertSucceeds(ref.set(job(ANNA, "J1", { Consignor: "EDITED" })));
  await assertSucceeds(ref.update({ Consignee: "EDITED TOO", lastEdited: ANNA.email, attachedSheets: [{ id: 1, marks: "a", description: "b" }] }));
  await assertFails(ref.update({ sign: "true" }));
  await assertFails(ref.update({ ownerUid: "bob" }));
  await assertFails(ref.delete());
});

test("staff edits must carry their own e-mail and stay valid", async () => {
  await putJob(ANNA, "J1");
  const ref = bl(ANNA, ANNA, "J1");
  await assertFails(ref.update({ Consignor: "x", lastEdited: "someone@else.com" }));
  await assertFails(ref.update({ Consignor: "x".repeat(4001), lastEdited: ANNA.email }));
  await assertFails(ref.update({ typeText: "hacked", lastEdited: ANNA.email }));
  await assertFails(ref.update({ secretNote: "x", lastEdited: ANNA.email }));
});

test("staff cannot touch the protected fields of their own unsigned B/L", async () => {
  await putJob(ANNA, "J1", { status: "pending" });
  const ref = bl(ANNA, ANNA, "J1");
  const e = ANNA.email;
  await assertFails(ref.update({ ownerUid: "bob", lastEdited: e }));
  await assertFails(ref.update({ ownerEmail: "bob@gmail.com", lastEdited: e }));
  await assertFails(ref.update({ JobNo: "J9", jobKey: "j9", lastEdited: e }));
  await assertFails(ref.update({ JobNo: "J9", lastEdited: e }));
  await assertFails(ref.update({ jobKey: "j9", lastEdited: e }));
  await assertFails(ref.update({ sign: "true", lastEdited: e }));
  await assertFails(ref.update({ signedBy: ADMIN.email, lastEdited: e }));
  await assertFails(ref.update({ signedAt: "x", lastEdited: e }));
  await assertFails(ref.update({ approvedBy: ADMIN.email, lastEdited: e }));
  await assertFails(ref.update({ approvedAt: "2026-01-01T00:00:00Z", lastEdited: e }));
  await assertFails(ref.update({ revisionComment: "forged", lastEdited: e }));
  await assertFails(ref.update({ revisionAssignedTo: "ann", lastEdited: e }));
});

test("staff cannot forge approvedBy/approvedAt on a B/L the admin approved, nor erase them", async () => {
  await putJob(ANNA, "J1", { status: "approved", approvedBy: ADMIN.email, approvedAt: "2026-11-01T00:00:00Z" });
  const ref = bl(ANNA, ANNA, "J1");
  await assertFails(ref.update({ approvedBy: ANNA.email, lastEdited: ANNA.email }));
  await assertFails(ref.update({ approvedAt: "2030-01-01T00:00:00Z", lastEdited: ANNA.email }));
  await assertFails(ref.set(job(ANNA, "J1", { status: "approved" }))); // set() without the approval fields would erase them
  // and the content of an approved B/L cannot be changed behind the admin's back either
  await assertFails(ref.set(job(ANNA, "J1", { status: "approved", approvedBy: ADMIN.email, approvedAt: "2026-11-01T00:00:00Z", Consignor: "EDITED" })));
});

test("staff may set status only to pending", async () => {
  await putJob(ANNA, "J1", { status: "revision_requested", revisionComment: "fix", revisionAssignedTo: "ann" });
  const ref = bl(ANNA, ANNA, "J1");
  await assertFails(ref.update({ status: "approved", lastEdited: ANNA.email }));
  await assertFails(ref.update({ status: "bogus", lastEdited: ANNA.email }));
  await assertFails(ref.update({ status: null, lastEdited: ANNA.email })); // cannot erase it either
  await assertSucceeds(ref.update({ status: "pending", lastEdited: ANNA.email }));
});

test("staff cannot touch another person's B/L", async () => {
  await putJob(ANNA, "J1");
  const ref = bl(BOB, ANNA, "J1");
  await assertFails(ref.update({ Consignor: "x", lastEdited: BOB.email }));
  await assertFails(ref.set(job(BOB, "J1")));
  await assertFails(ref.delete());
  // the ownerUid FIELD decides, not the id prefix: Bob cannot grab it by renaming the owner
  await assertFails(ref.update({ ownerUid: "bob", ownerEmail: BOB.email, lastEdited: BOB.email }));
});

test("a signed B/L is locked for its owner", async () => {
  await putJob(ANNA, "J1", { sign: "true", signedBy: "admin@gmail.com", signedAt: "x" });
  await assertFails(db(ANNA).collection("bldraft").doc(jobId(ANNA, "J1")).set(job(ANNA, "J1", { Consignor: "late edit" })));
  await assertFails(bl(ANNA, ANNA, "J1").update({ status: "pending", lastEdited: ANNA.email }));
  await putJob(ANNA, "J2", { sign: true }); // legacy boolean form is locked too
  await assertFails(db(ANNA).collection("bldraft").doc(jobId(ANNA, "J2")).update({ Consignor: "late edit", lastEdited: ANNA.email }));
});

test("legacy data with a boolean sign=false can still be edited while unsigned", async () => {
  await putJob(ANNA, "J1", { sign: false });
  await assertSucceeds(bl(ANNA, ANNA, "J1").update({ Consignor: "edited", lastEdited: ANNA.email }));
});

test("admin reads every B/L and the unsigned queue", async () => {
  await putJob(ANNA, "J1");
  await putJob(BOB, "J2");
  await assertSucceeds(db(ADMIN).collection("bldraft").where("sign", "in", ["false", false]).get());
  await assertSucceeds(db(ADMIN).collection("bldraft").orderBy("jobKey").startAt("j").endAt("j").get());
  const all = await db(ADMIN).collection("bldraft").get();
  if (all.size !== 2) throw new Error("admin should see both, saw " + all.size);
});

test("admin can sign and revoke but cannot change content, impersonate or delete", async () => {
  await putJob(ANNA, "J1");
  const ref = bl(ADMIN, ANNA, "J1");
  await assertSucceeds(ref.update({ sign: "true", signedBy: "admin@gmail.com", signedAt: "now" }));
  await assertSucceeds(ref.update({ sign: "false", signedBy: null, signedAt: null }));
  await assertFails(ref.update({ sign: "true", signedBy: "someone@else.com", signedAt: "now" }));
  await assertFails(ref.update({ sign: true, signedBy: "someone@else.com", signedAt: "now" })); // boolean form is no loophole
  await assertFails(ref.update({ sign: "true" })); // no signedBy at all
  await assertFails(ref.update({ sign: "maybe" }));
  await assertFails(ref.update({ Consignor: "tampered" }));
  await assertFails(ref.update({ JobNo: "J9", jobKey: "j9" }));
  await assertFails(ref.update({ lastEdited: ADMIN.email }));
  await assertFails(ref.update({ typeText: "bl" }));
  await assertFails(ref.update({ attachedSheets: [] }));
  await assertFails(ref.update({ showSignature: true }));
  await assertFails(ref.update({ ownerUid: "adm", ownerEmail: ADMIN.email })); // admin cannot take a B/L for themselves
  await assertFails(ref.delete());
  await assertFails(db(ADMIN).collection("bldraft").doc(jobId(ADMIN, "N1")).set(job(ADMIN, "N1"))); // admin is not staff
});

test("a second admin can act on a B/L already signed by the first (only own signature is checked)", async () => {
  await putJob(ANNA, "J1", { sign: "true", signedBy: ADMIN.email, signedAt: "x" });
  await assertSucceeds(bl(ADMIN2, ANNA, "J1").update({ status: "approved", approvedBy: ADMIN2.email, approvedAt: "x", updatedAt: "y" }));
  await assertFails(bl(ADMIN2, ANNA, "J1").update({ signedBy: "forged@else.com" }));
});

test("admin approval: status, approvedBy, approvedAt, updatedAt only, with valid status values", async () => {
  await putJob(ANNA, "J1");
  const ref = bl(ADMIN, ANNA, "J1");
  await assertSucceeds(ref.update({ status: "approved", approvedBy: ADMIN.email, approvedAt: "2026-11-26T10:00:00Z", updatedAt: "2026-11-26T10:00:00Z" }));
  await assertSucceeds(ref.update({ status: "pending", approvedBy: null, approvedAt: null }));
  await assertFails(ref.update({ status: "done" }));
  await assertFails(ref.update({ status: null }));
  await assertFails(ref.update({ approvedBy: 5 }));
  await assertFails(ref.update({ approvedBy: "x".repeat(201) }));
  await assertFails(ref.update({ revisionComment: "x".repeat(5001) }));
  await assertFails(ref.update({ createdAt: "2020-01-01" })); // not an admin key
  await assertFails(ref.update({ somethingNew: 1 }));
});

// ---------------------------------------------------- transfer of ownership
test("admin transfers a B/L to an active staff member; the new owner takes over, the old one loses it", async () => {
  await putJob(ANNA, "J1");
  const id = jobId(ANNA, "J1"); // the id keeps the creator's prefix
  await assertSucceeds(bl(ADMIN, ANNA, "J1").update(transfer(BOB)));

  // Bob (current owner) can read, list and edit it - under the old id
  await assertSucceeds(db(BOB).collection("bldraft").doc(id).get());
  const bobs = await db(BOB).collection("bldraft").where("ownerUid", "==", "bob").get();
  if (bobs.size !== 1) throw new Error("Bob should now own 1 B/L, has " + bobs.size);
  await assertSucceeds(db(BOB).collection("bldraft").doc(id).update({ Consignor: "BOB EDIT", lastEdited: BOB.email }));

  // Anna (previous owner) can no longer read, list, edit, or take it back
  await assertFails(db(ANNA).collection("bldraft").doc(id).get());
  const annas = await db(ANNA).collection("bldraft").where("ownerUid", "==", "ann").get();
  if (annas.size !== 0) throw new Error("Anna should own nothing now, has " + annas.size);
  await assertFails(db(ANNA).collection("bldraft").doc(id).update({ Consignor: "late", lastEdited: ANNA.email }));
  await assertFails(db(ANNA).collection("bldraft").doc(id).set(job(ANNA, "J1")));
  await assertFails(db(ANNA).collection("bldraft").doc(id).update({ ownerUid: "ann", ownerEmail: ANNA.email, lastEdited: ANNA.email }));
});

test("a transfer to an inactive person, an admin, a missing profile or with a wrong e-mail is refused", async () => {
  await putJob(ANNA, "J1");
  const ref = bl(ADMIN, ANNA, "J1");
  await assertFails(ref.update(transfer(GONE))); // deactivated
  await assertFails(ref.update(transfer(ADMIN2))); // admin role
  await assertFails(ref.update(transfer(ADMIN))); // admin to themselves
  await assertFails(ref.update(transfer(NOBODY))); // no profile at all
  await assertFails(ref.update(transfer(BOB, { ownerEmail: "someone@else.com" }))); // mismatched e-mail
  await assertFails(ref.update(transfer(BOB, { ownerEmail: "BOB@gmail.com" }))); // profile e-mail is lower-case
  await assertFails(ref.update({ ownerUid: "bob" })); // ownerEmail not updated with it
  await assertFails(ref.update({ ownerEmail: BOB.email })); // e-mail alone cannot change
  await assertFails(ref.update({ ownerUid: 5, ownerEmail: BOB.email }));
  await assertSucceeds(ref.update(transfer(BOB))); // and the valid one still works
});

test("a transfer is refused once the target has been deactivated or promoted", async () => {
  await putJob(ANNA, "J1");
  await seed((d) => d.collection("users").doc("bob").update({ active: false }));
  await assertFails(bl(ADMIN, ANNA, "J1").update(transfer(BOB)));
  await seed((d) => d.collection("users").doc("bob").update({ active: true, role: "admin" }));
  await assertFails(bl(ADMIN, ANNA, "J1").update(transfer(BOB)));
});

test("staff cannot transfer a B/L themselves, not even to an active colleague", async () => {
  await putJob(ANNA, "J1");
  await assertFails(bl(ANNA, ANNA, "J1").update(transfer(BOB, { lastEdited: ANNA.email })));
  await assertFails(bl(ANNA, ANNA, "J1").update({ ownerUid: "bob", ownerEmail: BOB.email, lastEdited: ANNA.email }));
});

// ------------------------------------------------------------ revision flow
test("revision flow: admin asks for a revision, the owner re-submits as pending, cannot approve or re-request", async () => {
  await putJob(ANNA, "J1", { status: "pending" });
  // admin sends it back (to Bob, to show the transfer in the same write) with a comment
  await assertSucceeds(
    bl(ADMIN, ANNA, "J1").update({
      status: "revision_requested",
      revisionComment: "Gross weight is wrong",
      revisionAssignedTo: "bob",
      ownerUid: "bob",
      ownerEmail: BOB.email,
      updatedAt: "2026-11-26T11:00:00Z",
    })
  );
  const ref = bl(BOB, ANNA, "J1");
  // the assignee cannot approve it, nor fake a new revision request, nor rewrite the admin's comment
  await assertFails(ref.update({ status: "approved", lastEdited: BOB.email }));
  await assertFails(ref.update({ status: "nope", lastEdited: BOB.email }));
  await assertFails(ref.update({ revisionComment: "all good", lastEdited: BOB.email }));
  await assertFails(ref.update({ revisionAssignedTo: "ann", lastEdited: BOB.email }));
  // fixing the content while keeping the status is fine ...
  await assertSucceeds(ref.update({ GrossWeight: "1200 KG", lastEdited: BOB.email }));
  // ... and re-submitting flips it to pending
  await assertSucceeds(ref.update({ GrossWeight: "1200 KG", status: "pending", lastEdited: BOB.email }));
  const snap = await ref.get();
  if (snap.data().status !== "pending") throw new Error("status should be pending");
  // the admin can then approve and sign
  await assertSucceeds(bl(ADMIN, ANNA, "J1").update({ status: "approved", approvedBy: ADMIN.email, approvedAt: "2026-11-26T12:00:00Z" }));
  await assertSucceeds(bl(ADMIN, ANNA, "J1").update({ sign: "true", signedBy: ADMIN.email, signedAt: "2026-11-26T12:01:00Z" }));
  await assertFails(ref.update({ GrossWeight: "9 KG", lastEdited: BOB.email })); // locked after signing
});

test("revision requested without a transfer (same owner) is allowed and the owner can answer it", async () => {
  await putJob(ANNA, "J1");
  await assertSucceeds(bl(ADMIN, ANNA, "J1").update({ status: "revision_requested", revisionComment: "check marks", revisionAssignedTo: "ann" }));
  await assertSucceeds(bl(ANNA, ANNA, "J1").update({ Marks: "NEW", status: "pending", lastEdited: ANNA.email }));
});

// ----------------------------------------------------------- notifications
test("notifications: only the addressee reads or lists; everybody else (even the admin) is refused", async () => {
  await putNote("n1", ANNA);
  await putNote("n2", BOB);
  await assertSucceeds(db(ANNA).collection("notifications").doc("n1").get());
  const mine = await db(ANNA).collection("notifications").where("userUid", "==", "ann").orderBy("createdAt", "desc").get();
  if (mine.size !== 1) throw new Error("Anna should see only her own notification, saw " + mine.size);
  await assertFails(db(ANNA).collection("notifications").doc("n2").get());
  await assertFails(db(ANNA).collection("notifications").where("userUid", "==", "bob").get());
  await assertFails(db(ANNA).collection("notifications").get()); // would include Bob's
  await assertFails(db(BOB).collection("notifications").doc("n1").get());
  await assertFails(db(ADMIN).collection("notifications").doc("n1").get()); // not even the admin
  await assertFails(db(ADMIN).collection("notifications").where("userUid", "==", "ann").get());
  await assertFails(db(ADMIN).collection("notifications").get());
});

test("notifications: only the admin creates them, unread and with the required fields", async () => {
  const col = (p) => db(p).collection("notifications");
  await assertSucceeds(col(ADMIN).doc("a1").set(note(ANNA)));
  await assertSucceeds(col(ADMIN).doc("a2").set(note(ANNA, { createdAt: new Date() })));
  await assertFails(col(ANNA).doc("b1").set(note(ANNA))); // staff cannot create, not even for themselves
  await assertFails(col(ANNA).doc("b2").set(note(BOB))); // nor for somebody else
  await assertFails(col(BOB).doc("b3").set(note(BOB, { read: true })));
  await assertFails(col(NOBODY).doc("b4").set(note(NOBODY)));
  await assertFails(col(ADMIN).doc("c1").set(note(ANNA, { read: true }))); // must start unread
  await assertFails(col(ADMIN).doc("c2").set(note(ANNA, { read: "false" })));
  await assertFails(col(ADMIN).doc("c3").set(note(ANNA, { evil: 1 }))); // unknown field
  await assertFails(col(ADMIN).doc("c4").set(note(ANNA, { type: "other" })));
  await assertFails(col(ADMIN).doc("c5").set(note(ANNA, { message: "x".repeat(2001) })));
  const missing = note(ANNA);
  delete missing.userUid;
  await assertFails(col(ADMIN).doc("c6").set(missing)); // required key missing
  const noRead = note(ANNA);
  delete noRead.read;
  await assertFails(col(ADMIN).doc("c7").set(noRead));
  const noCreated = note(ANNA);
  delete noCreated.createdAt;
  await assertFails(col(ADMIN).doc("c8").set(noCreated));
});

test("notifications: the addressee may only flip read to true; nothing else, nobody else, no delete", async () => {
  await putNote("n1", ANNA);
  await putNote("n2", BOB);
  const mine = db(ANNA).collection("notifications").doc("n1");
  await assertFails(mine.update({ read: true, message: "tampered" }));
  await assertFails(mine.update({ message: "tampered" }));
  await assertFails(mine.update({ userUid: "bob" })); // cannot hand it to somebody else
  await assertFails(mine.update({ read: "yes" }));
  await assertFails(mine.update({ comment: "edited", read: true }));
  await assertFails(db(ANNA).collection("notifications").doc("n2").update({ read: true })); // not hers
  await assertFails(db(ADMIN).collection("notifications").doc("n1").update({ read: true })); // not the admin's either
  await assertSucceeds(mine.update({ read: true }));
  await assertFails(mine.update({ read: false })); // cannot be un-read
  await assertFails(mine.delete());
  await assertFails(db(ADMIN).collection("notifications").doc("n1").delete());
  await assertFails(db(BOB).collection("notifications").doc("n1").delete());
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
  await assertFails(db(ADMIN).collection("users").doc("ann").collection("lanes").doc("L9").set({ fields: {} }));
  await assertFails(db(BOB).collection("users").doc("ann").collection("lanes").doc("L2").set({ fields: {} }));
  await assertSucceeds(db(ANNA).collection("users").doc("ann").collection("lanes").doc("L2").set({ fields: {} }));
  await assertFails(db(GONE).collection("users").doc("gone").collection("lanes").doc("L1").get());
});

test("suggestion history and address book: shape and size limits, owner may delete", async () => {
  const lanes = db(ANNA).collection("users").doc("ann").collection("lanes");
  const parties = db(ANNA).collection("users").doc("ann").collection("parties");
  const twenty = Object.fromEntries(Array.from({ length: 20 }, (_, i) => ["F" + i, {}]));
  const twentyOne = Object.fromEntries(Array.from({ length: 21 }, (_, i) => ["F" + i, {}]));
  await assertSucceeds(lanes.doc("L1").set({ fields: twenty, updatedAt: "x" }));
  await assertFails(lanes.doc("L2").set({ fields: twentyOne }));
  await assertFails(lanes.doc("L3").set({ fields: {}, extra: 1 }));
  await assertSucceeds(parties.doc("P1").set({ key: "k", name: "N", text: "T", n: 1, j: "J1" }));
  await assertFails(parties.doc("P2").set({ key: "k", name: "N".repeat(201), text: "T", n: 1, j: "J1" }));
  await assertFails(parties.doc("P3").set({ key: "k", name: "N", text: "T".repeat(1001), n: 1, j: "J1" }));
  await assertFails(parties.doc("P4").set({ key: "k", name: "N", text: "T", n: 1, j: "J1", extra: 1 }));
  await assertSucceeds(parties.doc("P1").delete());
  await assertSucceeds(lanes.doc("L1").delete());
});

// ------------------------------------------------------- print layouts (bltemplates)
const tpl = (extra = {}) => ({ name: "Layout A", pages: { bl: { image: "data:image/jpeg;base64,AAAA", fields: { a: { x: 1 } } }, attached: { fields: {} } }, updatedBy: ADMIN.email, updatedAt: "x", ...extra });

test("print layouts: any active person reads; only the admin creates, updates and deletes", async () => {
  const ref = (p, id = "t1") => db(p).collection("bltemplates").doc(id);
  await assertSucceeds(ref(ADMIN).set(tpl()));
  await assertSucceeds(ref(ADMIN2, "t2").set(tpl({ updatedBy: ADMIN2.email }))); // a second admin writes under their own e-mail
  for (const p of [ANNA, BOB, ADMIN, ADMIN2]) {
    await assertSucceeds(ref(p).get());
    await assertSucceeds(db(p).collection("bltemplates").get());
  }
  await assertSucceeds(ref(ANNA, "missing").get()); // an active person may ask about a missing id
  // staff cannot write in any way
  await assertFails(ref(ANNA, "t9").set(tpl({ updatedBy: ANNA.email })));
  await assertFails(ref(ANNA).update({ name: "Hacked" }));
  await assertFails(ref(ANNA).set(tpl({ updatedBy: ANNA.email })));
  await assertFails(ref(BOB).delete());
  // the admin edits and deletes
  await assertSucceeds(ref(ADMIN).update({ name: "Renamed", updatedBy: ADMIN.email, updatedAt: "y" }));
  await assertSucceeds(ref(ADMIN, "t3").set(tpl({ updatedAt: new Date() })));
  await assertSucceeds(ref(ADMIN2, "t2").delete());
  await assertSucceeds(ref(ADMIN, "t3").delete());
});

test("print layouts: the admin cannot write extra keys, a bad name, a bad pages value or somebody else's e-mail", async () => {
  const ref = db(ADMIN).collection("bltemplates").doc("t1");
  await assertFails(ref.set(tpl({ evil: 1 })));
  await assertFails(ref.set(tpl({ name: "x".repeat(81) })));
  await assertSucceeds(ref.set(tpl({ name: "x".repeat(80) }))); // exactly at the limit
  await assertSucceeds(ref.set(tpl({ name: "x" })));
  await assertFails(ref.set(tpl({ name: "" })));
  await assertFails(ref.set(tpl({ name: 12 })));
  await assertFails(ref.set(tpl({ name: ["a"] })));
  const noName = tpl();
  delete noName.name;
  await assertFails(ref.set(noName));
  await assertFails(ref.set(tpl({ pages: "not a map" })));
  await assertFails(ref.set(tpl({ pages: [1, 2] })));
  await assertFails(ref.set(tpl({ pages: null })));
  const noPages = tpl();
  delete noPages.pages;
  await assertFails(ref.set(noPages));
  await assertFails(ref.set(tpl({ updatedBy: ADMIN2.email }))); // not their own e-mail
  await assertFails(ref.set(tpl({ updatedBy: "someone@else.com" })));
  await assertFails(ref.set(tpl({ updatedBy: null })));
  const noBy = tpl();
  delete noBy.updatedBy;
  await assertFails(ref.set(noBy));
  await assertFails(ref.set(tpl({ updatedAt: 12 })));
  await assertFails(ref.update({ evil: 1 }));
  await assertSucceeds(ref.set(tpl()));
  await assertFails(ref.update({ updatedBy: ADMIN2.email }));
  await assertFails(ref.update({ name: "" }));
  await assertSucceeds(ref.update({ pages: { bl: { fields: {} } }, updatedAt: "z" }));
});

test("signature image: everyone active reads, only the admin writes, size limited", async () => {
  const sig = { dataUrl: "data:image/jpeg;base64,AAAA", updatedBy: "admin@gmail.com", updatedAt: "x" };
  await assertSucceeds(db(ADMIN).collection("secure").doc("signature").set(sig));
  await assertSucceeds(db(ANNA).collection("secure").doc("signature").get());
  await assertFails(anon().collection("secure").doc("signature").get());
  await assertFails(db(ANNA).collection("secure").doc("signature").set(sig));
  await assertFails(db(ADMIN).collection("secure").doc("signature").set({ ...sig, dataUrl: "x".repeat(130000) }));
  await assertFails(db(ADMIN).collection("secure").doc("signature").set({ ...sig, evil: 1 }));
});

test("stamp image: same rules as the signature; the admin can also remove either one", async () => {
  const pic = { dataUrl: "data:image/png;base64,AAAA", updatedBy: "admin@gmail.com", updatedAt: "x" };
  const st = (d) => d.collection("secure").doc("stamp");
  await assertSucceeds(st(db(ADMIN)).set(pic));
  await assertSucceeds(st(db(ANNA)).get());
  await assertFails(st(anon()).get());
  await assertFails(st(db(ANNA)).set(pic));
  await assertFails(st(db(ANNA)).delete());
  await assertFails(st(db(ADMIN)).set({ ...pic, dataUrl: "x".repeat(130000) }));
  await assertFails(st(db(ADMIN)).set({ ...pic, evil: 1 }));
  await assertSucceeds(st(db(ADMIN)).delete());
  await assertSucceeds(db(ADMIN).collection("secure").doc("signature").set(pic));
  await assertFails(db(ANNA).collection("secure").doc("signature").delete());
  await assertSucceeds(db(ADMIN).collection("secure").doc("signature").delete());
  await assertFails(db(ADMIN).collection("secure").doc("other").set(pic));
});

test("any other path is closed", async () => {
  await assertFails(db(ADMIN).collection("systemSettings").doc("billTemplate").set({ image: "data:x", layout: {}, updatedBy: ADMIN.email, updatedAt: "x" })); // replaced by bltemplates
  await assertFails(db(ADMIN).collection("systemSettings").doc("billTemplate").get());
  await assertFails(db(ADMIN).collection("bltemplates").doc("t1").collection("sub").doc("x").set({ a: 1 })); // no sub-collections
  await assertFails(db(ANNA).collection("bltemplates").doc("t1").collection("sub").doc("x").get());
  await assertFails(db(ADMIN).collection("anything").doc("x").set({ a: 1 }));
  await assertFails(db(ADMIN).collection("secure").doc("other").set({ a: 1 }));
  for (const c of ["user", "appUsers", "consignorProfiles"]) await assertFails(db(ADMIN).collection(c).doc("x").get()); // removed collections
  await assertFails(db(ADMIN).collection("anything").doc("x").get());
});
