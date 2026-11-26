// Rehearsal on a throw-away local Firestore emulator (port 8183, project demo-bluediamond):
// runs the migration against the real backup, then verify.js. Never touches a real project.
//   node scripts/migrate/rehearse.js
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const javaEnv = require("../javaEnv");

const root = path.resolve(__dirname, "..", "..");
const bin = path.join("node_modules", ".bin", process.platform === "win32" ? "firebase.cmd" : "firebase");
// the second run proves idempotence: it must skip every existing document and write nothing
const inner = "node scripts/migrate/run.js --emulator && node scripts/migrate/run.js --emulator --json && node scripts/migrate/verify.js";
const cmd = `"${bin}" emulators:exec --config firebase.migrate.json --only firestore --project demo-bluediamond "${inner}"`;
const r = spawnSync(cmd, { stdio: "inherit", env: javaEnv(), shell: true, cwd: root });
process.exit(r.status === null ? 1 : r.status);
