// Environment for launching the Firebase emulators.
// JDK 21+ on Windows cannot open its internal pipe when the temp path is long or
// contains "~"; the Firestore emulator then dies with "failed to create a child
// event loop". Pointing it at a short folder fixes that.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

module.exports = function javaEnv() {
  const env = { ...process.env };
  if (process.platform === "win32") {
    const dir = path.join(os.homedir().slice(0, 3), "tmp");
    fs.mkdirSync(dir, { recursive: true });
    env.JAVA_TOOL_OPTIONS = `-Djdk.net.unixdomain.tmpdir=${dir} ${env.JAVA_TOOL_OPTIONS || ""}`;
  }
  return env;
};
