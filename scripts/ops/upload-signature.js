// Stores the admin's signature image in Firestore (secure/signature) so it is no
// longer part of the public website files. It only creates the document if it does
// not exist yet (the admin can replace it later on the Sign & stamp tab).
//   node scripts/ops/upload-signature.js --yes-i-have-approval [--file scripts/signature-live.jpg]
const fs = require("node:fs");
const { connect, requireApproval } = require("./lib");

requireApproval("write the signature image");
const file = process.argv.includes("--file") ? process.argv[process.argv.indexOf("--file") + 1] : "scripts/signature-live.jpg";

(async () => {
  const c = await connect();
  // The app draws the signature on an area as big as its slot plus 50% on every side (so it
  // can overlap the stamp). A plain scan is therefore wrapped in an SVG of that size, with the
  // scan centred at the slot size (160 x 85), which is exactly what the Sign & stamp tab makes.
  const mime = /\.png$/i.test(file) ? "image/png" : "image/jpeg";
  const scan = `data:${mime};base64,` + fs.readFileSync(file).toString("base64");
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="170" viewBox="0 0 320 170">' +
    `<image x="80" y="42.5" width="160" height="85" preserveAspectRatio="xMidYMid meet" href="${scan}"/></svg>`;
  const dataUrl = "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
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
