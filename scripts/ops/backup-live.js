// READ-ONLY: copies the live Firestore data and rules into backups/<date>/ (git-ignored).
// The `pass` field of the legacy `user` collection is NOT copied.
//   node scripts/ops/backup-live.js
const fs = require("node:fs");
const path = require("node:path");
const { connect } = require("./lib");

(async () => {
  const c = await connect();
  const out = path.join("backups", new Date().toISOString().slice(0, 10));
  fs.mkdirSync(out, { recursive: true });

  const ids = (await c.fs.post(`${c.base}:listCollectionIds`, { pageSize: 100 })).body.collectionIds || [];
  const summary = {};
  for (const col of ids) {
    const docs = [];
    let token;
    do {
      const r = await c.fs.get(`${c.base}/${col}`, {
        queryParams: { pageSize: 300, ...(token ? { pageToken: token } : {}) },
      });
      for (const d of r.body.documents || []) {
        const id = decodeURIComponent(d.name.split("/documents/")[1].slice(col.length + 1));
        const fields = { ...(d.fields || {}) };
        if (col === "user" && fields.pass) fields.pass = { stringValue: "<<not backed up>>" };
        docs.push({ id, fields, createTime: d.createTime, updateTime: d.updateTime });
      }
      token = r.body.nextPageToken;
    } while (token);
    fs.writeFileSync(path.join(out, `${col}.json`), JSON.stringify(docs, null, 1));
    summary[col] = docs.length;
  }

  const rel = (await c.rules.get(`/projects/${c.PROJECT}/releases`, { queryParams: { pageSize: 50 } })).body.releases || [];
  const cur = rel.find((r) => r.name.includes("cloud.firestore"));
  if (cur) {
    const rs = (await c.rules.get("/" + cur.rulesetName)).body;
    fs.writeFileSync(path.join(out, "firestore.rules.live"), rs.source.files.map((f) => f.content).join("\n"));
  }
  console.log("backup written to", out, JSON.stringify(summary));
  console.log("(auth-users.json is made separately: npx firebase auth:export ... see docs/CUTOVER.md)");
})().catch((e) => {
  console.error("FAILED:", e.status || "", String(e.message || e).split("\n")[0]);
  process.exit(1);
});
