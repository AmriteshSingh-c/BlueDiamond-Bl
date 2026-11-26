// Shared helper for the operations scripts that talk to the REAL Firebase project.
// They reuse the login you made with `npx firebase login` (nothing is stored here).
// Every script that WRITES refuses to run without --yes-i-have-approval.
const path = require("node:path");

const PROJECT = "bluediamond-21728";
const root = path.join(__dirname, "..", "..", "node_modules", "firebase-tools", "lib") + path.sep;

async function connect() {
  const { Client } = require(root + "apiv2");
  const api = require(root + "api");
  const { requireAuth } = require(root + "requireAuth");
  const authMod = require(root + "auth");
  const account = authMod.getProjectDefaultAccount(process.cwd()) || authMod.getGlobalDefaultAccount();
  if (!account) throw new Error("Not logged in. Run: npx firebase login");
  await requireAuth({ project: PROJECT, user: account.user, tokens: account.tokens }); // stays in memory
  return {
    PROJECT,
    email: account.user.email,
    fs: new Client({ urlPrefix: api.firestoreOrigin(), apiVersion: "v1" }),
    rules: new Client({ urlPrefix: api.rulesOrigin(), apiVersion: "v1" }),
    base: `/projects/${PROJECT}/databases/(default)/documents`,
  };
}

const flag = (name) => process.argv.includes(name);
function requireApproval(what) {
  if (!flag("--yes-i-have-approval")) {
    console.error(`Refusing to ${what} on the LIVE project ${PROJECT} without --yes-i-have-approval`);
    process.exit(2);
  }
}

module.exports = { PROJECT, connect, flag, requireApproval };
