// Pure migration planner: live shape -> data model v2 (docs/DATA-MODEL.md).
// No I/O, no Firebase: takes the parsed backup + Auth accounts, returns the documents
// to write and a report. Plain JS values; a Date means "Firestore timestamp".
const { laneIdFor, partyKey, partyName, partyIdFor, valueKey, SUGGEST_KEYS } = require("../../src/utils/laneKeys.js");

const MAX_VALUES_PER_FIELD = 12;

const STRING_CONTENT = [
  "JobNo", "Consignor", "Consignee", "NotifyParty", "MTDNo", "ShipmentRef", "PlaceOfAcceptance",
  "DateOfAcceptance", "PortOfLoading", "PortOfDischarge", "VesselVoyage", "PlaceOfDelivery",
  "DateOfDelivery", "ModeOfTransport", "Route", "ContainerNo", "Marks", "Description", "GrossWeight",
  "Measurement", "DeliveryAgent", "FreightAmount", "NumberOfBl", "PlaceAndDate", "FreightPayable",
  "attachedSheetMarks", "attachedSheetDescription",
];
const SPECIAL = [
  "attachedSheets", "typeText", "showSignature", "showStamp", "sign", "lastEdited", "createdAt", "updatedAt",
  "status", "approvedBy", "approvedAt", "revisionComment", "revisionAssignedTo", "signedBy", "signedAt",
  // written by the planner itself (never copied from the source)
  "jobKey", "ownerUid", "ownerEmail",
];
const ALLOWED = new Set([...STRING_CONTENT, ...SPECIAL]);

// ---- Firestore REST value decoding (input side) ----
function decodeValue(v) {
  if (v == null) return null;
  const k = Object.keys(v)[0];
  const x = v[k];
  switch (k) {
    case "stringValue": return x;
    case "booleanValue": return x;
    case "integerValue": return Number(x);
    case "doubleValue": return Number(x);
    case "timestampValue": return x;
    case "nullValue": return null;
    case "arrayValue": return (x.values || []).map(decodeValue);
    case "mapValue": return decodeFields(x.fields || {});
    default: return x;
  }
}
function decodeFields(f) {
  const o = {};
  for (const [k, v] of Object.entries(f || {})) o[k] = decodeValue(v);
  return o;
}

const lc = (s) => String(s == null ? "" : s).trim().toLowerCase();
const toDate = (v) => {
  if (v == null || v === "") return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const str = (v) => (v == null ? "" : typeof v === "string" ? v : String(v));
const nonEmpty = (v) => str(v).trim() !== "";
const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

// Firestore ids: no "/", not "." / "..", not "__x__". Job No "/" -> "%2F".
function jobIdFor(jobNo) {
  let id = String(jobNo).trim().replace(/%/g, "%25").replace(/\//g, "%2F");
  if (id === "") id = "_blank";
  if (id === ".") id = "%2E";
  else if (id === "..") id = "%2E%2E";
  else if (/^__.*__$/.test(id)) id = "%5F" + id.slice(1);
  return id;
}

function buildSheets(src, stats) {
  let sheets = Array.isArray(src.attachedSheets) ? src.attachedSheets : [];
  sheets = sheets
    .filter((s) => s && typeof s === "object")
    .map((s, i) => ({ id: s.id != null ? s.id : i + 1, marks: str(s.marks), description: str(s.description) }));
  const hasContent = sheets.some((s) => nonEmpty(s.marks) || nonEmpty(s.description));
  if (!hasContent) {
    sheets = [];
    if (nonEmpty(src.attachedSheetMarks) || nonEmpty(src.attachedSheetDescription)) {
      sheets = [{ id: 1, marks: str(src.attachedSheetMarks), description: str(src.attachedSheetDescription) }];
      stats.sheetsBuilt++;
    }
  }
  return sheets;
}

/**
 * @param backup   { bldraft: [{id, fields, createTime, updateTime}] } (Firestore REST format)
 * @param authUsers [{uid, email, disabled, created}]
 * @param opts     { now?: Date, adminEmail?: string }
 * @returns {{docs: Array<{path, kind, data}>, report: object}}
 */
function buildPlan(backup, authUsers, opts = {}) {
  const now = opts.now || new Date();
  const adminEmail = lc(opts.adminEmail || "admin@gmail.com");
  const accounts = authUsers.map((a) => ({ ...a, emailLc: lc(a.email) }));
  const byEmail = new Map(accounts.map((a) => [a.emailLc, a]));
  const admin = byEmail.get(adminEmail);
  if (!admin) throw new Error("admin account " + adminEmail + " not found in auth users");

  const docs = [];
  const report = {
    sourceDocs: 0, newBldraftDocs: 0, profiles: 0,
    perOwner: {}, perOwnerNonOrphan: {}, orphans: { count: 0, items: [] }, collisions: [],
    droppedFields: {},
    sign: { boolTrue: 0, boolFalse: 0, stringTrue: 0, stringFalse: 0, otherToFalse: 0, missingToFalse: 0 },
    defaults: { showSignature: 0, showStamp: 0, typeText: 0 },
    sheetsBuilt: 0, revisionAssignedMapped: 0, revisionAssignedUnresolved: 0, emptyJobNo: 0,
    lanes: { docs: 0, perOwner: {}, maxDocBytes: 0 }, parties: { docs: 0, perOwner: {} },
  };

  // 1. profiles
  for (const a of accounts) {
    docs.push({
      path: `users/${a.uid}`, kind: "profile",
      data: {
        email: a.emailLc, role: a.emailLc === adminEmail ? "admin" : "user", active: !a.disabled,
        mustChangePassword: false, createdBy: "migration", createdAt: toDate(a.created) || now,
      },
    });
  }
  report.profiles = accounts.length;

  // 2. owner resolution + ids
  const src = (backup.bldraft || []).map((d) => {
    const f = decodeFields(d.fields);
    const jobNo = nonEmpty(f.JobNo) ? str(f.JobNo).trim() : str(d.id).trim();
    if (!nonEmpty(f.JobNo)) report.emptyJobNo++;
    const editor = lc(f.lastEdited);
    const acct = editor ? byEmail.get(editor) : null;
    const orphan = !acct || !!acct.disabled;
    const owner = orphan ? admin : acct;
    const ct = toDate(d.createTime);
    const createdAt = toDate(f.createdAt) || ct || now;
    const updatedAt = toDate(f.updatedAt) || ct || now;
    return { d, f, jobNo, jobId: jobIdFor(jobNo), orphan, owner, createdAt, updatedAt, updateTime: toDate(d.updateTime) || updatedAt };
  });
  report.sourceDocs = src.length;

  // collisions: same new id -> the most recently updated keeps the plain id, the rest get ~2, ~3
  const groups = new Map();
  for (const s of src) {
    const base = `${s.owner.uid}__${s.jobId}`;
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push(s);
  }
  for (const [base, list] of groups) {
    list.sort((a, b) => b.updateTime - a.updateTime || (a.d.id < b.d.id ? -1 : a.d.id > b.d.id ? 1 : 0));
    // The newest keeps the Job No. The others get "(2)", "(3)" added to the Job No itself, so
    // every B/L stays reachable by search and the rules (jobKey == Job No in lower case) hold.
    list.forEach((s, i) => {
      if (i > 0) {
        s.jobNo = `${s.jobNo} (${i + 1})`;
        s.jobId = jobIdFor(s.jobNo);
      }
      s.newId = `${s.owner.uid}__${s.jobId}`;
    });
    if (list.length > 1) {
      report.collisions.push({
        newId: base, owner: list[0].owner.email,
        sources: list.map((s) => ({ sourceId: s.d.id, JobNo: s.jobNo, newId: s.newId })),
      });
    }
  }

  // 3. normalise
  const stats = { sheetsBuilt: 0 };
  for (const s of src) {
    const f = s.f;
    const out = {};
    for (const k of STRING_CONTENT) if (k in f && k !== "JobNo") out[k] = f[k] == null ? "" : f[k];
    out.JobNo = s.jobNo;
    out.jobKey = s.jobNo.toLowerCase();

    // sign -> "true" | "false"
    if (f.sign === true) { out.sign = "true"; report.sign.boolTrue++; }
    else if (f.sign === false) { out.sign = "false"; report.sign.boolFalse++; }
    else if (typeof f.sign === "string" && f.sign.trim().toLowerCase() === "true") { out.sign = "true"; report.sign.stringTrue++; }
    else if (typeof f.sign === "string" && f.sign.trim().toLowerCase() === "false") { out.sign = "false"; report.sign.stringFalse++; }
    else if (f.sign == null) { out.sign = "false"; report.sign.missingToFalse++; }
    else { out.sign = "false"; report.sign.otherToFalse++; }

    // defaults
    const flag = (k) => {
      if (typeof f[k] === "boolean") return f[k];
      if (typeof f[k] === "string" && /^(true|false)$/i.test(f[k].trim())) return f[k].trim().toLowerCase() === "true";
      report.defaults[k]++;
      return true;
    };
    out.showSignature = flag("showSignature");
    out.showStamp = flag("showStamp");
    if (typeof f.typeText === "string") out.typeText = f.typeText;
    else { out.typeText = ""; report.defaults.typeText++; }

    // attached sheets (+ legacy mirrors of sheet 1)
    const sheets = buildSheets(f, stats);
    out.attachedSheets = sheets;
    out.attachedSheetMarks = sheets.length ? sheets[0].marks : str(f.attachedSheetMarks);
    out.attachedSheetDescription = sheets.length ? sheets[0].description : str(f.attachedSheetDescription);

    // approval / revision
    for (const k of ["status", "approvedBy", "approvedAt", "revisionComment", "signedBy", "signedAt"]) {
      if (f[k] != null && f[k] !== "") out[k] = f[k];
    }
    if (f.revisionAssignedTo != null && f.revisionAssignedTo !== "") {
      const v = str(f.revisionAssignedTo);
      if (v.includes("@")) {
        const a = byEmail.get(lc(v));
        if (a) { out.revisionAssignedTo = a.uid; report.revisionAssignedMapped++; } else report.revisionAssignedUnresolved++;
      } else out.revisionAssignedTo = v;
    }

    out.lastEdited = f.lastEdited == null ? "" : str(f.lastEdited).trim();
    out.ownerUid = s.owner.uid;
    out.ownerEmail = s.owner.emailLc;
    out.createdAt = s.createdAt;
    out.updatedAt = s.updatedAt;

    for (const k of Object.keys(f)) if (!ALLOWED.has(k)) bump(report.droppedFields, k);

    s.out = out;
    docs.push({ path: `bldraft/${s.newId}`, kind: "bldraft", sourceId: s.d.id, ownerUid: s.owner.uid, orphan: s.orphan, data: out });
    bump(report.perOwner, s.owner.email);
    if (!s.orphan) bump(report.perOwnerNonOrphan, s.owner.email);
    if (s.orphan) {
      report.orphans.count++;
      report.orphans.items.push({
        sourceId: s.d.id, newId: s.newId, lastEdited: out.lastEdited || null,
        reason: !out.lastEdited ? "no lastEdited" : byEmail.get(lc(out.lastEdited)) ? "editor account inactive" : "editor not an account",
      });
    }
  }
  report.sheetsBuilt = stats.sheetsBuilt;
  report.newBldraftDocs = src.length;

  // 4. suggestion history, strictly per owner (orphans never feed anyone)
  const perOwner = new Map();
  const sorted = src.filter((s) => !s.orphan).sort((a, b) => a.updatedAt - b.updatedAt || (a.newId < b.newId ? -1 : 1));
  for (const s of sorted) {
    const uid = s.owner.uid;
    if (!perOwner.has(uid)) perOwner.set(uid, { lanes: new Map(), parties: new Map() });
    const bag = perOwner.get(uid);
    const f = s.out;
    const laneId = laneIdFor(f.Consignor, f.Consignee);
    if (laneId) {
      if (!bag.lanes.has(laneId)) bag.lanes.set(laneId, { fields: {}, updatedAt: s.updatedAt });
      const lane = bag.lanes.get(laneId);
      lane.updatedAt = s.updatedAt;
      for (const k of SUGGEST_KEYS) {
        if (!nonEmpty(f[k])) continue;
        const v = str(f[k]).trim();
        const vk = valueKey(v);
        const fld = lane.fields[k] || (lane.fields[k] = {});
        const e = fld[vk] || (fld[vk] = { v, jobs: new Set(), j: s.jobId, at: s.updatedAt });
        e.v = v; e.j = s.jobId; e.at = s.updatedAt; e.jobs.add(s.jobId);
      }
    }
    for (const text of [f.Consignor, f.Consignee]) {
      const pid = partyIdFor(text);
      if (!pid) continue;
      const p = bag.parties.get(pid) || { key: partyKey(text), jobs: new Set() };
      p.name = partyName(text); p.text = str(text).trim(); p.j = s.jobId; p.jobs.add(s.jobId);
      bag.parties.set(pid, p);
    }
  }
  const emailOf = new Map(accounts.map((a) => [a.uid, a.email]));
  for (const [uid, bag] of perOwner) {
    for (const [laneId, lane] of bag.lanes) {
      const fields = {};
      for (const [k, vals] of Object.entries(lane.fields)) {
        const top = Object.entries(vals)
          .sort((a, b) => b[1].jobs.size - a[1].jobs.size || b[1].at - a[1].at || (a[0] < b[0] ? -1 : 1))
          .slice(0, MAX_VALUES_PER_FIELD);
        fields[k] = {};
        for (const [vk, e] of top) fields[k][vk] = { v: e.v, n: e.jobs.size, j: e.j, at: e.at.toISOString() };
      }
      if (!Object.keys(fields).length) continue;
      const data = { fields, updatedAt: lane.updatedAt };
      docs.push({ path: `users/${uid}/lanes/${laneId}`, kind: "lane", ownerUid: uid, data });
      bump(report.lanes.perOwner, emailOf.get(uid));
      report.lanes.docs++;
      report.lanes.maxDocBytes = Math.max(report.lanes.maxDocBytes, Buffer.byteLength(JSON.stringify(data)));
    }
    for (const [pid, p] of bag.parties) {
      docs.push({
        path: `users/${uid}/parties/${pid}`, kind: "party", ownerUid: uid,
        data: { key: p.key, name: p.name, text: p.text, n: p.jobs.size, j: p.j },
      });
      bump(report.parties.perOwner, emailOf.get(uid));
      report.parties.docs++;
    }
  }

  report.map = src.map((s) => ({ sourceId: s.d.id, newId: s.newId, ownerUid: s.owner.uid, orphan: s.orphan }));
  return { docs, report };
}

module.exports = { buildPlan, jobIdFor, decodeFields, decodeValue, MAX_VALUES_PER_FIELD };
