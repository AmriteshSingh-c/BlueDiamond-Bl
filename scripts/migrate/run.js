// Data migration: live shape -> data model v2.
//   node scripts/migrate/run.js --dry-run                      report only, no writes
//   node scripts/migrate/run.js --emulator                     writes to the local emulator 127.0.0.1:8183 (demo-bluediamond)
//   node scripts/migrate/run.js --live --project bluediamond-21728 --yes-i-have-approval
// Options: --backup <dir> (default backups/2026-11-26), --overwrite (replace existing docs; default is create-only
// so a re-run never clobbers edits made after the first run), --json (print the report as JSON).
// This script never deletes anything.
const { buildPlan } = require("./plan");
const { loadInputs, emulatorTransport, liveTransport, writePlan, LIVE_PROJECT, DEFAULT_BACKUP } = require("./lib");

function printReport(r, plan) {
  const L = (s = "") => console.log(s);
  L("== Migration report ==");
  L(`source bldraft docs : ${r.sourceDocs}`);
  L(`new bldraft docs    : ${r.newBldraftDocs}`);
  L(`profiles (users/)   : ${r.profiles}`);
  L(`lane docs           : ${r.lanes.docs}   (largest ${r.lanes.maxDocBytes} bytes)`);
  L(`party docs          : ${r.parties.docs}`);
  L(`total docs to write : ${plan.docs.length}`);
  L("\nB/Ls per owner (orphans are counted under the admin):");
  for (const [k, v] of Object.entries(r.perOwner)) L(`  ${k.padEnd(28)} ${v}  (own: ${r.perOwnerNonOrphan[k] || 0})`);
  L(`\nOrphans (admin only): ${r.orphans.count}`);
  for (const o of r.orphans.items) L(`  ${JSON.stringify(o.sourceId)} -> ${o.newId}  lastEdited=${o.lastEdited}  (${o.reason})`);
  L(`\nId collisions: ${r.collisions.length}`);
  for (const c of r.collisions) {
    L(`  ${c.newId}  [${c.owner}]`);
    for (const s of c.sources) L(`     source ${JSON.stringify(s.sourceId)} (JobNo ${JSON.stringify(s.JobNo)}) -> ${s.newId}`);
  }
  L("\nDropped fields (not in the model): " + (Object.entries(r.droppedFields).map(([k, v]) => `${k}=${v}`).join(", ") || "none"));
  L("sign normalisation: " + JSON.stringify(r.sign));
  L("defaults applied  : " + JSON.stringify(r.defaults));
  L(`attachedSheets built from mirrors: ${r.sheetsBuilt}`);
  L(`revisionAssignedTo mapped: ${r.revisionAssignedMapped}, unresolved: ${r.revisionAssignedUnresolved}`);
  L("lanes per owner  : " + JSON.stringify(r.lanes.perOwner));
  L("parties per owner: " + JSON.stringify(r.parties.perOwner));
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
}
const has = (n) => process.argv.includes(n);

(async () => {
  const modes = ["--dry-run", "--emulator", "--live"].filter(has);
  if (modes.length !== 1) throw new Error("choose exactly one of --dry-run | --emulator | --live");
  const mode = modes[0];

  if (mode === "--live") {
    if (arg("--project") !== LIVE_PROJECT || !has("--yes-i-have-approval")) {
      console.error(`REFUSED: --live needs BOTH "--project ${LIVE_PROJECT}" and "--yes-i-have-approval". Nothing was done.`);
      process.exit(2);
    }
  }

  const { backup, authUsers } = loadInputs(arg("--backup") || DEFAULT_BACKUP);
  const plan = buildPlan(backup, authUsers, { now: new Date() });
  if (has("--json")) console.log(JSON.stringify({ ...plan.report, map: undefined }, null, 1));
  else printReport(plan.report, plan);
  if (mode === "--dry-run") return;

  const tx = mode === "--emulator" ? emulatorTransport() : await liveTransport();
  console.log(`\nWriting ${plan.docs.length} docs to ${mode === "--emulator" ? "EMULATOR 127.0.0.1:8183" : "LIVE project " + LIVE_PROJECT} ...`);
  const res = await writePlan(tx, plan.docs, { overwrite: has("--overwrite"), log: console.log });
  console.log(`Done: wrote ${res.written}, skipped ${res.skippedExisting} already existing. Nothing was deleted.`);
})().catch((e) => {
  console.error("FAILED:", String(e.message || e).split("\n")[0]);
  process.exit(1);
});
