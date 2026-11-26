// Deletes the legacy collections that are replaced by the new design:
//   user               (held plain-text passwords)
//   appUsers           (write-only copy of the old browser user list)
//   consignorProfiles  (shared suggestions, replaced by per-person history)
// ONLY run this after the new app has been confirmed working. The old B/L documents
// (the ones that are not under  <uid>__<jobId>) are deliberately NOT touched here.
//   node scripts/ops/delete-legacy.js                       (shows what would be deleted)
//   node scripts/ops/delete-legacy.js --yes-i-have-approval (deletes)
const { connect, flag, requireApproval } = require("./lib");

const COLLECTIONS = ["user", "appUsers", "consignorProfiles"];

(async () => {
  const c = await connect();
  const go = flag("--yes-i-have-approval");
  if (go) requireApproval("delete legacy collections");
  for (const col of COLLECTIONS) {
    let token;
    let n = 0;
    do {
      const r = await c.fs.get(`${c.base}/${col}`, { queryParams: { pageSize: 300, ...(token ? { pageToken: token } : {}) } });
      for (const d of r.body.documents || []) {
        n++;
        if (go) await c.fs.delete("/" + d.name);
      }
      token = r.body.nextPageToken;
    } while (token);
    console.log(`${go ? "deleted" : "would delete"} ${n} document(s) in ${col}`);
  }
})().catch((e) => {
  console.error("FAILED:", e.status || "", String(e.message || e).split("\n")[0]);
  process.exit(1);
});
