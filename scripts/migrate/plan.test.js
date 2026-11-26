const test = require("node:test");
const assert = require("node:assert/strict");
const { buildPlan, jobIdFor } = require("./plan");
const { encode, encodeFields } = require("./lib");
const { laneIdFor } = require("../../src/utils/laneKeys.js");

const AUTH = [
  { uid: "uADMIN", email: "Admin@gmail.com", disabled: false, created: "2023-12-03" },
  { uid: "uRAM", email: "ram.bdl@gmail.com", disabled: false, created: "2023-12-14" },
  { uid: "uPRE", email: "preethi.bdl@gmail.com", disabled: false, created: "2023-12-14" },
  { uid: "uNORM", email: "normal@gmail.com", disabled: true, created: "2023-12-03" },
];

// build a REST-format document from a plain object
const rest = (v) => {
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return { integerValue: String(v) };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(rest) } };
  if (v && typeof v === "object") return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rest(x)])) } };
  return { stringValue: String(v) };
};
const doc = (id, f, t = "2024-01-01T00:00:00Z") => ({
  id, createTime: t, updateTime: t,
  fields: Object.fromEntries(Object.entries({ sign: "false", ...f }).map(([k, v]) => [k, rest(v)])),
});
const base = (over) => ({ JobNo: "100", lastEdited: "ram.bdl@gmail.com", Consignor: "ACME LTD\nStreet 1", Consignee: "BETA GMBH\nWeg 2", ...over });
const plan = (docs) => buildPlan({ bldraft: docs }, AUTH, { now: new Date("2026-11-26T00:00:00Z") });
const bl = (p) => p.docs.filter((d) => d.kind === "bldraft");
const byPath = (p, path) => p.docs.find((d) => d.path === path);

test("leading/trailing spaces are trimmed in id, jobKey and JobNo", () => {
  const p = plan([doc(" 0627", base({ JobNo: " 0627 " }))]);
  const d = bl(p)[0];
  assert.equal(d.path, "bldraft/uRAM__0627");
  assert.equal(d.data.JobNo, "0627");
  assert.equal(d.data.jobKey, "0627");
});

test("jobKey is lower-cased, slash in Job No becomes %2F in the id only", () => {
  const p = plan([doc("x", base({ JobNo: "AB/12/C" }))]);
  const d = bl(p)[0];
  assert.equal(d.path, "bldraft/uRAM__AB%2F12%2FC");
  assert.equal(d.data.JobNo, "AB/12/C");
  assert.equal(d.data.jobKey, "ab/12/c");
  assert.ok(!d.path.slice("bldraft/".length).includes("/"));
});

test("jobId never becomes '.', '..' or __x__", () => {
  assert.equal(jobIdFor("."), "%2E");
  assert.equal(jobIdFor(".."), "%2E%2E");
  assert.ok(!/^__.*__$/.test(jobIdFor("__x__")));
  assert.equal(jobIdFor("  "), "_blank");
});

test("collisions keep every document: the newest keeps the Job No, the others become \"(2)\", \"(3)\"", () => {
  const p = plan([
    doc("0627", base({ JobNo: "0627", Description: "old" }), "2024-01-01T00:00:00Z"),
    doc(" 0627", base({ JobNo: "0627", Description: "newer" }), "2024-03-01T00:00:00Z"),
    doc("0", base({ JobNo: "0627", Description: "oldest" }), "2023-01-01T00:00:00Z"),
  ]);
  const ids = bl(p).map((d) => d.path).sort();
  assert.deepEqual(ids, ["bldraft/uRAM__0627", "bldraft/uRAM__0627 (2)", "bldraft/uRAM__0627 (3)"]);
  assert.equal(byPath(p, "bldraft/uRAM__0627 (2)").data.JobNo, "0627 (2)");
  assert.equal(byPath(p, "bldraft/uRAM__0627 (2)").data.jobKey, "0627 (2)");
  assert.equal(byPath(p, "bldraft/uRAM__0627").data.Description, "newer");
  assert.equal(p.report.collisions.length, 1);
  assert.equal(p.report.collisions[0].sources.length, 3);
});

test("same Job No under different owners does not collide", () => {
  const p = plan([doc("a", base({ JobNo: "7" })), doc("b", base({ JobNo: "7", lastEdited: "preethi.bdl@gmail.com" }))]);
  assert.equal(p.report.collisions.length, 0);
  assert.deepEqual(bl(p).map((d) => d.path).sort(), ["bldraft/uPRE__7", "bldraft/uRAM__7"]);
});

test("sign: boolean true/false and strings all become 'true'/'false'", () => {
  const p = plan([
    doc("a", base({ JobNo: "1", sign: true })),
    doc("b", base({ JobNo: "2", sign: false })),
    doc("c", base({ JobNo: "3", sign: "true" })),
    doc("d", base({ JobNo: "4", sign: "false" })),
  ]);
  const s = (id) => byPath(p, `bldraft/uRAM__${id}`).data.sign;
  assert.deepEqual([s(1), s(2), s(3), s(4)], ["true", "false", "true", "false"]);
  assert.ok(bl(p).every((d) => typeof d.data.sign === "string"));
  assert.deepEqual([p.report.sign.boolTrue, p.report.sign.boolFalse, p.report.sign.stringTrue, p.report.sign.stringFalse], [1, 1, 1, 1]);
});

test("owner is matched on lastEdited case-insensitively", () => {
  const p = plan([doc("a", base({ lastEdited: " RAM.BDL@Gmail.com " }))]);
  assert.equal(bl(p)[0].data.ownerUid, "uRAM");
  assert.equal(bl(p)[0].data.ownerEmail, "ram.bdl@gmail.com");
});

test("unknown, missing and inactive editors go to the admin as orphans", () => {
  const p = plan([
    doc("a", base({ JobNo: "1", lastEdited: "stranger@x.com" })),
    doc("b", base({ JobNo: "2", lastEdited: "" })),
    doc("c", base({ JobNo: "3", lastEdited: "normal@gmail.com" })),
    doc("d", { JobNo: "4", Consignor: "A", Consignee: "B" }), // no lastEdited field at all
  ]);
  assert.equal(p.report.orphans.count, 4);
  for (const d of bl(p)) {
    assert.equal(d.data.ownerUid, "uADMIN");
    assert.equal(d.data.ownerEmail, "admin@gmail.com");
    assert.ok(d.path.startsWith("bldraft/uADMIN__"));
    assert.equal(d.orphan, true);
  }
  assert.deepEqual(p.report.orphans.items.map((i) => i.reason).sort(),
    ["editor account inactive", "editor not an account", "no lastEdited", "no lastEdited"]);
});

test("orphans never feed lanes or parties", () => {
  const p = plan([doc("a", base({ lastEdited: "normal@gmail.com", PortOfLoading: "SECRET PORT" }))]);
  assert.equal(p.docs.filter((d) => d.kind === "lane" || d.kind === "party").length, 0);
});

test("profiles: admin role, others user, active = !disabled", () => {
  const p = plan([]);
  const u = (id) => byPath(p, `users/${id}`).data;
  assert.equal(u("uADMIN").role, "admin");
  assert.equal(u("uRAM").role, "user");
  assert.equal(u("uNORM").active, false);
  assert.equal(u("uRAM").active, true);
  for (const id of ["uADMIN", "uRAM", "uPRE", "uNORM"]) {
    assert.equal(u(id).mustChangePassword, false);
    assert.equal(u(id).createdBy, "migration");
  }
  assert.equal(u("uADMIN").email, "admin@gmail.com");
});

test("attachedSheets are built from the mirrors only when non-empty", () => {
  const p = plan([
    doc("a", base({ JobNo: "1", attachedSheetMarks: "M1", attachedSheetDescription: "D1" })),
    doc("b", base({ JobNo: "2", attachedSheetMarks: "", attachedSheetDescription: "" })),
    doc("c", base({ JobNo: "3", attachedSheetMarks: " ", attachedSheetDescription: "\n" })),
    doc("d", base({ JobNo: "4", attachedSheetDescription: "only desc" })),
  ]);
  const g = (n) => byPath(p, `bldraft/uRAM__${n}`).data;
  assert.deepEqual(g(1).attachedSheets, [{ id: 1, marks: "M1", description: "D1" }]);
  assert.deepEqual(g(2).attachedSheets, []);
  assert.deepEqual(g(3).attachedSheets, []);
  assert.deepEqual(g(4).attachedSheets, [{ id: 1, marks: "", description: "only desc" }]);
  assert.equal(p.report.sheetsBuilt, 2);
});

test("existing attachedSheets are kept and the legacy mirrors follow sheet 1", () => {
  const sheets = [{ id: 1, marks: "S1", description: "SD1" }, { id: 2, marks: "S2", description: "SD2" }];
  const p = plan([doc("a", base({ JobNo: "1", attachedSheets: sheets, attachedSheetMarks: "old", attachedSheetDescription: "old" }))]);
  const d = bl(p)[0].data;
  assert.deepEqual(d.attachedSheets, sheets);
  assert.equal(d.attachedSheetMarks, "S1");
  assert.equal(d.attachedSheetDescription, "SD1");
});

test("defaults, kept status fields, revisionAssignedTo e-mail -> uid, dropped fields", () => {
  const p = plan([doc("a", base({
    JobNo: "1", shipped: "remove", shipDate: "x", createdBy: "someone", showStamp: false,
    status: "revision_requested", approvedBy: "admin@gmail.com", approvedAt: "2025-01-01T00:00:00Z",
    revisionComment: "fix", revisionAssignedTo: "Preethi.bdl@gmail.com",
  }))]);
  const d = bl(p)[0].data;
  assert.equal(d.showSignature, true);
  assert.equal(d.showStamp, false);
  assert.equal(d.typeText, "");
  assert.equal(d.status, "revision_requested");
  assert.equal(d.approvedBy, "admin@gmail.com");
  assert.equal(d.revisionComment, "fix");
  assert.equal(d.revisionAssignedTo, "uPRE");
  for (const k of ["shipped", "shipDate", "createdBy"]) assert.ok(!(k in d), k);
  assert.deepEqual(p.report.droppedFields, { shipped: 1, shipDate: 1, createdBy: 1 });
});

test("createdAt/updatedAt come from the document createTime unless updatedAt exists", () => {
  const p = plan([
    doc("a", base({ JobNo: "1" }), "2024-05-05T10:00:00Z"),
    doc("b", base({ JobNo: "2", updatedAt: "2025-02-02T00:00:00.000Z" }), "2024-05-05T10:00:00Z"),
  ]);
  const a = byPath(p, "bldraft/uRAM__1").data;
  const b = byPath(p, "bldraft/uRAM__2").data;
  assert.equal(a.createdAt.toISOString(), "2024-05-05T10:00:00.000Z");
  assert.equal(a.updatedAt.toISOString(), "2024-05-05T10:00:00.000Z");
  assert.equal(b.updatedAt.toISOString(), "2025-02-02T00:00:00.000Z");
  assert.equal(b.createdAt.toISOString(), "2024-05-05T10:00:00.000Z");
});

test("lanes are isolated per owner: one person's values never appear for another", () => {
  const same = { Consignor: "ACME LTD", Consignee: "BETA GMBH" };
  const p = plan([
    doc("a", base({ ...same, JobNo: "1", PortOfLoading: "MUMBAI" })),
    doc("b", base({ ...same, JobNo: "2", lastEdited: "preethi.bdl@gmail.com", PortOfLoading: "CHENNAI PRIVATE" })),
  ]);
  const lane = laneIdFor("ACME LTD", "BETA GMBH");
  const ram = byPath(p, `users/uRAM/lanes/${lane}`).data;
  const pre = byPath(p, `users/uPRE/lanes/${lane}`).data;
  assert.deepEqual(Object.keys(ram.fields.PortOfLoading), ["mumbai"]);
  assert.deepEqual(Object.keys(pre.fields.PortOfLoading), ["chennai_private"]);
  assert.ok(!JSON.stringify(ram).includes("CHENNAI"));
  assert.ok(!JSON.stringify(pre).includes("MUMBAI"));
  assert.equal(p.docs.filter((d) => d.kind === "lane" && d.ownerUid === "uADMIN").length, 0);
});

test("lane values: n = distinct jobs, j = last job, at = ISO, max 12 most used per field", () => {
  const docs = [];
  for (let i = 1; i <= 15; i++) docs.push(doc("d" + i, base({ JobNo: "J" + i, VesselVoyage: "VESSEL " + i }), `2024-01-${String(i).padStart(2, "0")}T00:00:00Z`));
  // VESSEL 5 used by two more jobs -> most used
  docs.push(doc("e1", base({ JobNo: "K1", VesselVoyage: "vessel 5" }), "2024-02-01T00:00:00Z"));
  docs.push(doc("e2", base({ JobNo: "K2", VesselVoyage: "Vessel 5" }), "2024-02-02T00:00:00Z"));
  const p = plan(docs);
  const lane = byPath(p, `users/uRAM/lanes/${laneIdFor("ACME LTD", "BETA GMBH")}`).data;
  const v = lane.fields.VesselVoyage;
  assert.equal(Object.keys(v).length, 12);
  assert.equal(v.vessel_5.n, 3);
  assert.equal(v.vessel_5.j, "K2");
  assert.equal(v.vessel_5.at, "2024-02-02T00:00:00.000Z");
  assert.equal(v.vessel_5.v, "Vessel 5"); // latest spelling
  assert.ok(lane.updatedAt instanceof Date);
});

test("two documents with the same Job No are two jobs (the second becomes \"1 (2)\"); empty values are skipped", () => {
  const p = plan([
    doc("a", base({ JobNo: "1", Route: "R1", Marks: "" })),
    doc(" a", base({ JobNo: "1", Route: "R1" })),
  ]);
  const lane = byPath(p, `users/uRAM/lanes/${laneIdFor("ACME LTD", "BETA GMBH")}`).data;
  assert.equal(lane.fields.Route.r1.n, 2);
  assert.ok(!("Marks" in lane.fields));
});

test("no lane without both parties; parties still collected from the one that exists", () => {
  const p = plan([doc("a", base({ Consignee: "", Route: "R" }))]);
  assert.equal(p.docs.filter((d) => d.kind === "lane").length, 0);
  const parties = p.docs.filter((d) => d.kind === "party");
  assert.equal(parties.length, 1);
  assert.equal(parties[0].data.name, "ACME LTD");
  assert.equal(parties[0].data.text, "ACME LTD\nStreet 1");
  assert.equal(parties[0].data.n, 1);
});

test("parties are per owner and merge by normalised name", () => {
  const p = plan([
    doc("a", base({ JobNo: "1", Consignor: "Acme Ltd.\nA" })),
    doc("b", base({ JobNo: "2", Consignor: "ACME LTD\nB" })),
    doc("c", base({ JobNo: "3", Consignor: "ACME LTD", lastEdited: "preethi.bdl@gmail.com" })),
  ]);
  const ram = p.docs.filter((d) => d.kind === "party" && d.ownerUid === "uRAM" && d.data.key === "acme ltd");
  const pre = p.docs.filter((d) => d.kind === "party" && d.ownerUid === "uPRE" && d.data.key === "acme ltd");
  assert.equal(ram.length, 1);
  assert.equal(ram[0].data.n, 2);
  assert.equal(pre[0].data.n, 1);
});

test("encode: Date -> timestampValue, integers, nested maps, empty list", () => {
  assert.deepEqual(encode(new Date("2024-01-01T00:00:00Z")), { timestampValue: "2024-01-01T00:00:00.000Z" });
  assert.deepEqual(encode(3), { integerValue: "3" });
  assert.deepEqual(encode([]), { arrayValue: {} });
  assert.deepEqual(encodeFields({ a: { b: true }, c: undefined }), { a: { mapValue: { fields: { b: { booleanValue: true } } } } });
});
