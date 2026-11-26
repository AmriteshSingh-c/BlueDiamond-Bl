// Checks the emulator after `run.js --emulator` against the ORIGINAL backup (independent of plan.js
// where it matters: owners, sign, lanes and content are recomputed here from the source documents).
// Talks to the emulator 127.0.0.1:8183 only. Exit code 1 if any check fails.
const { buildPlan, decodeFields, jobIdFor } = require("./plan");
const { loadInputs, EMU } = require("./lib");
const { laneIdFor, partyIdFor, partyKey, valueKey, SUGGEST_KEYS } = require("../../src/utils/laneKeys.js");

const ROOT = `projects/${EMU.project}/databases/(default)/documents`;
const ORIGIN = `http://${EMU.host}:${EMU.port}`;
const H = { "Content-Type": "application/json", Authorization: "Bearer owner" };

let failures = 0;
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  -- " + detail : ""}`);
}

async function post(parent, body) {
  const r = await fetch(`${ORIGIN}/v1/${ROOT}${parent}:runQuery`, { method: "POST", headers: H, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`runQuery ${parent} -> ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j.filter((x) => x.document).map((x) => x.document);
}
const docsOf = (parent, col, where) =>
  post(parent, { structuredQuery: { from: [{ collectionId: col }], ...(where ? { where } : {}) } });
const eq = (field, value) => ({ fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: { stringValue: value } } });
const idOf = (doc, prefix) => {
  const full = `${ROOT}/${prefix}/`;
  return doc.name.startsWith(full) ? doc.name.slice(full.length) : doc.name;
};
const lc = (s) => String(s == null ? "" : s).trim().toLowerCase();
const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

(async () => {
  const { backup, authUsers } = loadInputs();
  const accounts = authUsers.map((a) => ({ ...a, emailLc: lc(a.email) }));
  const byEmail = new Map(accounts.map((a) => [a.emailLc, a]));
  const byUid = new Map(accounts.map((a) => [a.uid, a]));
  const admin = byEmail.get("admin@gmail.com");
  const { report } = buildPlan(backup, authUsers); // only used for the source->new id mapping

  // ---- expected, recomputed independently from the source docs ----
  const src = backup.bldraft.map((d) => {
    const f = decodeFields(d.fields);
    const acct = byEmail.get(lc(f.lastEdited));
    const orphan = !acct || !!acct.disabled;
    return { id: d.id, f, orphan, ownerUid: (orphan ? admin : acct).uid };
  });
  const mapBySource = new Map(report.map.map((m) => [m.sourceId, m]));

  // 1. one-to-one mapping
  const newIds = report.map.map((m) => m.newId);
  check("every source doc has exactly one distinct new id", mapBySource.size === src.length && new Set(newIds).size === src.length,
    `${src.length} source, ${new Set(newIds).size} distinct new ids`);

  // ---- read the emulator ----
  const all = await docsOf("", "bldraft");
  const got = new Map(all.map((d) => [idOf(d, "bldraft"), { ...decodeFields(d.fields), __raw: d }]));
  check("bldraft count matches (no more, no fewer)", got.size === src.length, `emulator ${got.size}, source ${src.length}`);
  check("emulator ids == planned new ids", same(new Set(got.keys()), new Set(newIds)),
    [...got.keys()].filter((k) => !newIds.includes(k)).slice(0, 3).join(" | "));

  // 2. content, owner, sign per document
  let contentBad = 0, ownerBad = 0, signBad = 0, prefixBad = 0, keyBad = 0, sample = "";
  for (const s of src) {
    const m = mapBySource.get(s.id);
    const g = got.get(m.newId);
    if (!g) { contentBad++; continue; }
    for (const [k, v] of Object.entries(s.f)) {
      if (["shipped", "shipDate", "sign", "lastEdited", "attachedSheets", "showSignature", "showStamp", "JobNo"].includes(k)) continue;
      if (g[k] !== v) { contentBad++; sample = `${s.id}.${k}`; break; }
    }
    // a colliding Job No gets " (2)", " (3)" added; otherwise it must be unchanged
    const srcNo = String(s.f.JobNo).trim();
    const renamed = new RegExp("^" + srcNo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " \\(\\d+\\)$").test(g.JobNo);
    if (g.JobNo !== srcNo && !renamed) { contentBad++; sample = `${s.id}.JobNo`; }
    if (g.jobKey !== String(g.JobNo).trim().toLowerCase()) keyBad++;
    if (g.ownerUid !== s.ownerUid || g.ownerEmail !== byUid.get(s.ownerUid).emailLc) ownerBad++;
    if (!m.newId.startsWith(s.ownerUid + "__") || !m.newId.startsWith(`${s.ownerUid}__${jobIdFor(s.f.JobNo)}`)) prefixBad++;
    if (s.orphan && g.ownerUid !== admin.uid) ownerBad++;
    const wantSign = s.f.sign === true || String(s.f.sign).trim().toLowerCase() === "true" ? "true" : "false";
    if (g.sign !== wantSign) signBad++;
  }
  check("content of every kept field identical to the source (no data loss)", contentBad === 0, `${contentBad} bad ${sample}`);
  check("owner = account of lastEdited; inactive/unknown editors -> admin", ownerBad === 0, `${ownerBad} bad`);
  check("id = ownerUid__jobId (Job No gets (n) only on collisions)", prefixBad === 0, `${prefixBad} bad`);
  check("jobKey = JobNo.trim().lower()", keyBad === 0, `${keyBad} bad`);
  check("sign is a string 'true'/'false' in every doc and matches the source", signBad === 0 &&
    [...got.values()].every((g) => g.sign === "true" || g.sign === "false"), `${signBad} bad`);
  check("signed count unchanged", [...got.values()].filter((g) => g.sign === "true").length ===
    src.filter((s) => s.f.sign === true || String(s.f.sign).trim().toLowerCase() === "true").length);
  const droppedLeft = [...got.values()].filter((g) => "shipped" in g || "shipDate" in g).length;
  check("legacy fields dropped (shipped/shipDate)", droppedLeft === 0, `${droppedLeft} left`);
  check("every doc has attachedSheets list, showSignature/showStamp bool, typeText string",
    [...got.values()].every((g) => Array.isArray(g.attachedSheets) && typeof g.showSignature === "boolean" && typeof g.showStamp === "boolean" && typeof g.typeText === "string"));

  // 3. visibility: a query "ownerUid == X" (what the rules force) returns exactly the mapped docs
  let visBad = 0;
  const seen = new Map();
  for (const a of accounts) {
    const rows = await docsOf("", "bldraft", eq("ownerUid", a.uid));
    const ids = new Set(rows.map((d) => idOf(d, "bldraft")));
    const want = new Set(report.map.filter((m) => m.ownerUid === a.uid).map((m) => m.newId));
    if (!same(ids, want)) visBad++;
    for (const id of ids) seen.set(id, (seen.get(id) || 0) + 1);
  }
  check("each owner's query returns exactly their mapped docs; no doc under two owners",
    visBad === 0 && seen.size === src.length && [...seen.values()].every((n) => n === 1), `${visBad} owners differ`);
  const orphanIds = report.map.filter((m) => m.orphan).map((m) => m.newId);
  check("orphans visible only under the admin", orphanIds.every((id) => got.get(id).ownerUid === admin.uid) &&
    (await docsOf("", "bldraft", eq("ownerUid", admin.uid))).filter((d) => orphanIds.includes(idOf(d, "bldraft"))).length === orphanIds.length,
    `${orphanIds.length} orphans`);

  // 4. profiles
  const prof = await docsOf("", "users");
  const profById = new Map(prof.map((d) => [idOf(d, "users"), decodeFields(d.fields)]));
  let profBad = 0;
  for (const a of accounts) {
    const p = profById.get(a.uid);
    if (!p || p.email !== a.emailLc || p.role !== (a.emailLc === "admin@gmail.com" ? "admin" : "user") || p.active !== !a.disabled ||
      p.mustChangePassword !== false || p.createdBy !== "migration") profBad++;
  }
  check("profiles match the 8 Auth accounts (role, active, mustChangePassword, createdBy)", profBad === 0 && profById.size === accounts.length && accounts.length === 8,
    `${profBad} bad, ${profById.size} profiles`);
  check("normal@gmail.com stays inactive", profById.get(byEmail.get("normal@gmail.com").uid).active === false);

  // 5. lanes + parties: only values from that owner's own B/Ls (and nobody else's)
  const own = new Map(); // uid -> expected lane keys and parties from independent recomputation
  for (const a of accounts) own.set(a.uid, { lanes: new Map(), parties: new Map() });
  for (const s of src) {
    if (s.orphan) continue;
    const bag = own.get(s.ownerUid);
    const f = s.f;
    const lid = laneIdFor(f.Consignor, f.Consignee);
    if (lid) {
      const lane = bag.lanes.get(lid) || new Map();
      bag.lanes.set(lid, lane);
      for (const k of SUGGEST_KEYS) {
        const v = String(f[k] == null ? "" : f[k]).trim();
        if (!v) continue;
        const key = k + "\u0000" + valueKey(v);
        (lane.get(key) || lane.set(key, new Set()).get(key)).add(mapBySource.get(s.id).newId.slice(s.ownerUid.length + 2));
      }
    }
    for (const t of [f.Consignor, f.Consignee]) {
      const pid = partyIdFor(t);
      if (pid) (bag.parties.get(pid) || bag.parties.set(pid, new Set()).get(pid)).add(mapBySource.get(s.id).newId.slice(s.ownerUid.length + 2));
    }
  }
  let leak = 0, wrongN = 0, tooMany = 0, laneDocs = 0, partyDocs = 0, partyBad = 0, missingLane = 0;
  let sample2 = "";
  for (const a of accounts) {
    const bag = own.get(a.uid);
    const lanes = await post(`/users/${a.uid}`, { structuredQuery: { from: [{ collectionId: "lanes" }] } });
    const parties = await post(`/users/${a.uid}`, { structuredQuery: { from: [{ collectionId: "parties" }] } });
    laneDocs += lanes.length; partyDocs += parties.length;
    const gotLanes = new Set();
    for (const d of lanes) {
      const lid = idOf(d, `users/${a.uid}/lanes`);
      gotLanes.add(lid);
      const lane = bag.lanes.get(lid);
      const data = decodeFields(d.fields);
      if (!lane) { leak++; sample2 = `${a.email} has lane not from own B/Ls`; continue; }
      if (Object.keys(data.fields).length > 20) tooMany++;
      for (const [fld, vals] of Object.entries(data.fields)) {
        if (Object.keys(vals).length > 12) tooMany++;
        for (const [vk, e] of Object.entries(vals)) {
          const jobs = lane.get(fld + "\u0000" + vk);
          if (!jobs) { leak++; sample2 = `${a.email}: ${fld}/${vk} not in own B/Ls`; continue; }
          if (e.n !== jobs.size) wrongN++;
          if (valueKey(e.v) !== vk) leak++;
          if (!jobs.has(e.j)) leak++;
        }
      }
    }
    for (const lid of bag.lanes.keys()) if (!gotLanes.has(lid)) missingLane++;
    for (const d of parties) {
      const pid = idOf(d, `users/${a.uid}/parties`);
      const jobs = bag.parties.get(pid);
      const p = decodeFields(d.fields);
      if (!jobs || p.n !== jobs.size || p.key !== partyKey(p.text) || partyIdFor(p.name) !== pid) partyBad++;
    }
    if (parties.length !== bag.parties.size) partyBad++;
  }
  check("lanes: every value comes from that owner's own B/Ls (cross-owner leak check)", leak === 0, `${leak} leaks ${sample2}`);
  check("lanes: n = distinct own jobs, <=12 values/field, <=20 fields", wrongN === 0 && tooMany === 0, `wrongN ${wrongN}, tooMany ${tooMany}`);
  check("lanes: one doc per own (consignor, consignee) pair", missingLane === 0, `${missingLane} missing, ${laneDocs} lane docs`);
  check("parties: one per own party, n/key/id consistent", partyBad === 0, `${partyBad} bad, ${partyDocs} party docs`);
  const adminNone = (await post(`/users/${admin.uid}`, { structuredQuery: { from: [{ collectionId: "lanes" }] } })).length === 0 &&
    (await post(`/users/${admin.uid}`, { structuredQuery: { from: [{ collectionId: "parties" }] } })).length === 0;
  check("admin (owner of orphans only) has no lanes/parties (orphans feed nobody)", adminNone);

  // 6. nothing else was created
  const other = [];
  for (const col of ["notifications", "secure", "systemSettings", "consignorProfiles", "user", "appUsers"]) {
    if ((await docsOf("", col)).length) other.push(col);
  }
  check("no signature/template/notification or other collections touched", other.length === 0, other.join(","));

  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error("VERIFY FAILED:", String(e.message || e).split("\n")[0]);
  process.exit(1);
});
