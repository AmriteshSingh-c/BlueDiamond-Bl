// Shared helpers for run.js / verify.js: input loading, Firestore REST encoding, transports.
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const DEFAULT_BACKUP = path.join(ROOT, "backups", "2026-11-26");
const EMU = { host: "127.0.0.1", port: Number(process.env.MIGRATE_EMU_PORT) || 8183, project: "demo-bluediamond" };
const LIVE_PROJECT = "bluediamond-21728";
const BATCH = 400;

function loadInputs(dir = DEFAULT_BACKUP) {
  const rd = (n) => JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"));
  return { backup: { bldraft: rd("bldraft.json") }, authUsers: rd("auth-users.json") };
}

// ---- encode plain JS -> Firestore REST value (Date = timestamp) ----
function encode(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: v.length ? { values: v.map(encode) } : {} };
  if (typeof v === "object") return { mapValue: { fields: encodeFields(v) } };
  throw new Error("cannot encode " + typeof v);
}
function encodeFields(o) {
  const f = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) f[k] = encode(v);
  return f;
}

// ---- transports: post(relativePathAfterDocumentsRoot, body) -> parsed JSON body ----
function emulatorTransport() {
  const root = `projects/${EMU.project}/databases/(default)/documents`;
  const origin = `http://${EMU.host}:${EMU.port}`; // the emulator is the ONLY host this transport can reach
  return {
    root,
    async post(suffix, body) {
      const r = await fetch(`${origin}/v1/${root}${suffix}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer owner" }, // owner = skips rules in the emulator
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(`emulator ${suffix} -> ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
      return j;
    },
  };
}

// Firebase CLI stored login (same approach as the backup/inspect scripts); tokens never printed.
async function liveTransport() {
  const froot = path.join(ROOT, "node_modules", "firebase-tools", "lib") + "/";
  const { Client } = require(froot + "apiv2");
  const api = require(froot + "api");
  const { requireAuth } = require(froot + "requireAuth");
  const auth = require(froot + "auth");
  const acct = auth.getProjectDefaultAccount(process.cwd()) || auth.getGlobalDefaultAccount();
  await requireAuth({ project: LIVE_PROJECT, user: acct.user, tokens: acct.tokens });
  const client = new Client({ urlPrefix: api.firestoreOrigin(), apiVersion: "v1" });
  const root = `projects/${LIVE_PROJECT}/databases/(default)/documents`;
  return {
    root,
    async post(suffix, body) {
      const r = await client.post(`/${root}${suffix}`, body);
      return r.body;
    },
  };
}

// Writes docs create-only (never overwrites an existing document unless overwrite=true), 400 per commit.
// Never deletes. Returns {written, skippedExisting}.
async function writePlan(tx, docs, { overwrite = false, log = () => {} } = {}) {
  const name = (p) => `${tx.root}/${p}`;
  let existing = new Set();
  if (!overwrite) {
    for (let i = 0; i < docs.length; i += BATCH) {
      const chunk = docs.slice(i, i + BATCH);
      const res = await tx.post(":batchGet", { documents: chunk.map((d) => name(d.path)), mask: { fieldPaths: ["__name__"] } });
      for (const row of Array.isArray(res) ? res : []) if (row.found) existing.add(row.found.name);
    }
  }
  const todo = docs.filter((d) => !existing.has(name(d.path)));
  let written = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    const chunk = todo.slice(i, i + BATCH);
    const writes = chunk.map((d) => {
      const w = { update: { name: name(d.path), fields: encodeFields(d.data) } };
      if (!overwrite) w.currentDocument = { exists: false };
      return w;
    });
    await tx.post(":commit", { writes });
    written += chunk.length;
    log(`  committed ${written}/${todo.length}`);
  }
  return { written, skippedExisting: docs.length - todo.length };
}

module.exports = { ROOT, DEFAULT_BACKUP, EMU, LIVE_PROJECT, BATCH, loadInputs, encode, encodeFields, emulatorTransport, liveTransport, writePlan };
