// Runs the rules tests against the local Firestore emulator (no real project
// and no credentials needed):  npm run test:rules
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const javaEnv = require("../scripts/javaEnv");

const bin = path.join("node_modules", ".bin", process.platform === "win32" ? "firebase.cmd" : "firebase");
const cmd = `"${bin}" emulators:exec --config firebase.test.json --only firestore --project demo-bluediamond "node --test rules-tests"`;
const r = spawnSync(cmd, { stdio: "inherit", env: javaEnv(), shell: true });
process.exit(r.status === null ? 1 : r.status);
