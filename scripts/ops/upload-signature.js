// Stores the admin's signature image in Firestore (secure/signature) so it is no
// longer part of the public website files. It only creates the document if it does
// not exist yet (the admin can replace it later on the Document setup screen).
//   node scripts/ops/upload-signature.js --yes-i-have-approval [--file scripts/signature-live.jpg]
const fs = require("node:fs");
const { connect, requireApproval } = require("./lib");

requireApproval("write the signature image");
const file = process.argv.includes("--file") ? process.argv[process.argv.indexOf("--file") + 1] : "scripts/signature-live.jpg";

(async () => {
  const c = await connect();
  const dataUrl = "data:image/jpeg;base64," + fs.readFileSync(file).toString("base64");
  if (dataUrl.length > 120000) throw new Error("The image is too large for the rules (limit 120000 characters).");
  try {
    await c.fs.get(`${c.base}/secure/signature`);
    console.log("secure/signature already exists: left untouched.");
    return;
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  await c.fs.patch(
    `${c.base}/secure/signature`,
    { fields: { dataUrl: { stringValue: dataUrl }, updatedBy: { stringValue: "migration" } } },
    { queryParams: { "currentDocument.exists": false } }
  );
  console.log("signature image stored (" + dataUrl.length + " characters).");
})().catch((e) => {
  console.error("FAILED:", e.status || "", String(e.message || e).split("\n")[0]);
  process.exit(1);
});
