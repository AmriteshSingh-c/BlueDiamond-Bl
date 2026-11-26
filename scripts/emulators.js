// Starts the local Auth + Firestore emulators (npm run emulators).
// Nothing here touches a real Firebase project.
const { spawn } = require("node:child_process");
const path = require("node:path");
const javaEnv = require("./javaEnv");

const bin = path.join("node_modules", ".bin", process.platform === "win32" ? "firebase.cmd" : "firebase");
const child = spawn(
  `"${bin}" emulators:start --only auth,firestore --project demo-bluediamond`,
  { stdio: "inherit", env: javaEnv(), shell: true }
);
child.on("exit", (code) => process.exit(code === null ? 1 : code));
