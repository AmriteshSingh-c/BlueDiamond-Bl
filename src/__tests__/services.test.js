/*
 * The data layer (src/services): who is asked for what, and that suggestions can
 * never cross between customers or staff members. Firebase is replaced by the
 * in-memory fake; the SERVER-side permissions are tested against the real emulator
 * in rules-tests/ (npm run test:rules).
 */
import fs from "fs";
import path from "path";

jest.mock("firebase/firestore", () => require("../testHelpers/fakeFirebase").firestore);
jest.mock("firebase/auth", () => require("../testHelpers/fakeFirebase").auth);
jest.mock("../services/firebase", () => require("../testHelpers/fakeFirebase").services);

const fake = require("../testHelpers/fakeFirebase");
const { state } = fake;
const jobs = require("../services/jobs");
const lanes = require("../services/suggestions");
const notifications = require("../services/notifications");

const ANNA = { uid: "ann", email: "anna@gmail.com" };
const BOB = { uid: "bob", email: "bob@gmail.com" };
beforeEach(() => fake.reset());

const form = (o) => ({ JobNo: "J1", Consignor: "ACME EXPORTS\n1 Road", Consignee: "GLOBEX LLC\nDubai", ...o });

describe("architecture", () => {
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      return e.isDirectory() ? walk(p) : [p];
    });

  test("only src/services talks to Firebase", () => {
    const offenders = walk("src")
      .filter((f) => /\.(js|jsx)$/.test(f))
      .filter((f) => !/[\\/](services|__tests__|testHelpers)[\\/]/.test(f))
      .filter((f) => /from\s+["']firebase\//.test(fs.readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  test("nothing stores passwords or roles in the browser", () => {
    const offenders = walk("src")
      .filter((f) => /\.(js|jsx)$/.test(f) && !/__tests__/.test(f))
      .filter((f) => /localStorage|sessionStorage|passwordHash/.test(fs.readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("jobs: staff are only ever asked for their own B/Ls", () => {
  test("every search query is filtered by the owner", async () => {
    await jobs.searchOwnJobs(ANNA.uid, "bd/");
    await jobs.findOwnJob(ANNA.uid, "BD/1");
    state.queries.forEach((q) => {
      expect(q.path).toBe("bldraft");
      expect(q.constraints).toContainEqual({ kind: "where", field: "ownerUid", op: "==", value: ANNA.uid });
    });
    expect(state.queries.length).toBe(2);
  });

  test("search is case-insensitive and returns only the owner's documents", async () => {
    await jobs.saveJob(ANNA, form({ JobNo: "BD/1" }), {});
    await jobs.saveJob(BOB, form({ JobNo: "BD/2" }), {});
    const mine = await jobs.searchOwnJobs(ANNA.uid, "bd/");
    expect(mine.map((j) => j.JobNo)).toEqual(["BD/1"]);
  });

  test("a new B/L is stored under the owner's id, unsigned, pending, with a search key", async () => {
    const { id } = await jobs.saveJob(ANNA, form({ JobNo: "BD/2024/001" }), {});
    expect(id).toBe("ann__BD%2F2024%2F001");
    expect(state.data[`bldraft/${id}`]).toMatchObject({
      ownerUid: "ann",
      ownerEmail: ANNA.email,
      jobKey: "bd/2024/001",
      sign: "false",
      status: "pending",
      lastEdited: ANNA.email,
    });
  });

  test("two people can use the same Job No without touching each other", async () => {
    await jobs.saveJob(ANNA, form({ Consignor: "ANNA CO" }), {});
    await jobs.saveJob(BOB, form({ Consignor: "BOB CO" }), {});
    expect(state.data["bldraft/ann__J1"].Consignor).toBe("ANNA CO");
    expect(state.data["bldraft/bob__J1"].Consignor).toBe("BOB CO");
  });

  test("saving the same Job No again needs the loaded document (no silent overwrite)", async () => {
    await jobs.saveJob(ANNA, form(), {});
    await expect(jobs.saveJob(ANNA, form({ Consignor: "X" }), {})).rejects.toThrow(/already exists/);
    await expect(jobs.saveJob(ANNA, form({ Consignor: "X" }), { loadedId: "ann__J1" })).resolves.toBeDefined();
  });

  test("a signed B/L cannot be saved over (also when the old data holds a boolean)", async () => {
    state.data["bldraft/ann__J1"] = { ...form(), ownerUid: "ann", jobKey: "j1", sign: "true" };
    await expect(jobs.saveJob(ANNA, form(), { loadedId: "ann__J1" })).rejects.toThrow(/signed and locked/);
    state.data["bldraft/ann__J1"].sign = true;
    await expect(jobs.saveJob(ANNA, form(), { loadedId: "ann__J1" })).rejects.toThrow(/signed and locked/);
  });

  test("an empty or invalid Job No is refused before anything is written", async () => {
    await expect(jobs.saveJob(ANNA, form({ JobNo: "  " }), {})).rejects.toThrow(/required/);
    await expect(jobs.saveJob(ANNA, form({ JobNo: ".." }), {})).rejects.toThrow(/not valid/);
    expect(state.writes).toHaveLength(0);
  });

  test("re-saving after a revision request sends it back as pending and keeps the admin fields", async () => {
    state.data["bldraft/ann__J1"] = {
      ...form(),
      ownerUid: "ann",
      jobKey: "j1",
      sign: "false",
      status: "revision_requested",
      revisionComment: "fix the port",
    };
    await jobs.saveJob(ANNA, form(), { loadedId: "ann__J1" });
    expect(state.data["bldraft/ann__J1"]).toMatchObject({ status: "pending", revisionComment: "fix the port" });
  });
});

describe("jobs: what the admin can change", () => {
  beforeEach(() => {
    state.data["bldraft/ann__J1"] = { ...form(), ownerUid: "ann", ownerEmail: ANNA.email, jobKey: "j1", sign: "false", status: "pending" };
  });

  test("approving writes only the workflow fields and never the content", async () => {
    await jobs.approveJob("ann__J1", "admin@gmail.com");
    const w = state.writes[state.writes.length - 1].data;
    expect(Object.keys(w).sort()).toEqual(
      ["approvedAt", "approvedBy", "revisionComment", "sign", "signedAt", "signedBy", "status", "updatedAt"]
    );
    expect(state.data["bldraft/ann__J1"]).toMatchObject({ sign: "true", status: "approved", Consignor: "ACME EXPORTS\n1 Road" });
  });

  test("revoking an approval returns it to pending", async () => {
    await jobs.approveJob("ann__J1", "admin@gmail.com");
    await jobs.revokeApproval("ann__J1");
    expect(state.data["bldraft/ann__J1"]).toMatchObject({ sign: "false", status: "pending", approvedBy: null });
  });

  test("a revision moves the B/L to the chosen person and flags it", async () => {
    await jobs.requestRevision("ann__J1", { toUid: "bob", toEmail: BOB.email, comment: "please fix" });
    expect(state.data["bldraft/ann__J1"]).toMatchObject({
      ownerUid: "bob",
      ownerEmail: BOB.email,
      status: "revision_requested",
      revisionComment: "please fix",
      sign: "false",
    });
    // Anna can no longer find it, Bob can
    expect(await jobs.searchOwnJobs("ann", "j")).toHaveLength(0);
    expect(await jobs.searchOwnJobs("bob", "j")).toHaveLength(1);
  });
});

describe("notifications: only the addressee's own", () => {
  test("the listener is always filtered by the person", async () => {
    notifications.subscribeMyNotifications(ANNA.uid, () => {}, () => {})();
    expect(state.queries[0].constraints).toContainEqual({ kind: "where", field: "userUid", op: "==", value: "ann" });
  });

  test("a revision notice is addressed to one person and starts unread", async () => {
    await notifications.sendRevisionNotice({
      job: { _id: "ann__J1", JobNo: "J1" },
      to: { uid: "bob", email: BOB.email },
      comment: "fix",
      adminEmail: "admin@gmail.com",
    });
    const n = Object.values(state.data).find((d) => d.type === "revision");
    expect(n).toMatchObject({ userUid: "bob", read: false, jobNo: "J1", comment: "fix" });
  });
});

describe("suggestions never cross customers or people", () => {
  const acmeGlobex = form({ PortOfLoading: "NHAVA SHEVA", VesselVoyage: "MSC AURORA" });
  const zenithOmega = form({ Consignor: "ZENITH TRADERS", Consignee: "OMEGA INC", PortOfLoading: "CHENNAI" });
  const laneOf = (c1, c2) => lanes.laneIdFor(c1, c2);

  test("a lane exists only when BOTH parties are filled in", () => {
    expect(laneOf("ACME", "GLOBEX")).toBeTruthy();
    expect(laneOf("ACME", "")).toBeNull();
    expect(laneOf("", "GLOBEX")).toBeNull();
    expect(laneOf("ACME\nstreet 1", "acme")).toBe(laneOf("Acme", "ACME")); // same name => same lane, address ignored
  });

  test("each pair sees only its own history", async () => {
    await lanes.recordLane("ann", acmeGlobex, "J1");
    await lanes.recordLane("ann", zenithOmega, "J2");
    const a = await lanes.loadLane("ann", laneOf("ACME EXPORTS", "GLOBEX LLC"));
    const z = await lanes.loadLane("ann", laneOf("ZENITH TRADERS", "OMEGA INC"));
    expect(lanes.suggestFromLane(a, "PortOfLoading")).toEqual(["NHAVA SHEVA"]);
    expect(lanes.suggestFromLane(z, "PortOfLoading")).toEqual(["CHENNAI"]);
    expect(lanes.suggestFromLane(a, "VesselVoyage")).toEqual(["MSC AURORA"]);
    expect(lanes.suggestFromLane(z, "VesselVoyage")).toEqual([]);
  });

  test("a mixed pair (consignor of one, consignee of the other) gets nothing", async () => {
    await lanes.recordLane("ann", acmeGlobex, "J1");
    await lanes.recordLane("ann", zenithOmega, "J2");
    const mixed = await lanes.loadLane("ann", laneOf("ACME EXPORTS", "OMEGA INC"));
    expect(mixed).toEqual({});
  });

  test("another staff member's history is not reachable", async () => {
    await lanes.recordLane("ann", acmeGlobex, "J1");
    expect(await lanes.loadLane("bob", laneOf("ACME EXPORTS", "GLOBEX LLC"))).toEqual({});
    expect(Object.keys(state.data).every((p) => p.startsWith("users/ann/"))).toBe(true);
  });

  test("nothing is recorded or read without a complete pair", async () => {
    await lanes.recordLane("ann", form({ Consignee: "", PortOfLoading: "X" }), "J1");
    expect(Object.keys(state.data)).toHaveLength(0);
  });

  test("editing the same B/L repeatedly does not inflate how popular a value looks", async () => {
    for (let i = 0; i < 5; i++) await lanes.recordLane("ann", acmeGlobex, "J1");
    await lanes.recordLane("ann", form({ JobNo: "J9", PortOfLoading: "NHAVA SHEVA" }), "J9");
    const doc = state.data[`users/ann/lanes/${laneOf("ACME EXPORTS", "GLOBEX LLC")}`];
    expect(Object.values(doc.fields.PortOfLoading)[0].n).toBe(2);
  });

  test("reference numbers, dates and weights are never suggested", async () => {
    await lanes.recordLane("ann", form({ MTDNo: "MTD-1", GrossWeight: "5 KG", DateOfAcceptance: "1 JAN" }), "J1");
    const doc = state.data[`users/ann/lanes/${laneOf("ACME EXPORTS", "GLOBEX LLC")}`];
    expect(Object.keys(doc.fields)).toEqual([]);
  });

  test("the address book suggests the person's own parties by name", async () => {
    await lanes.recordParties("ann", acmeGlobex, "J1");
    const book = await lanes.loadParties("ann");
    expect(lanes.suggestParties(book, "ac").map((p) => p.name)).toEqual(["ACME EXPORTS"]);
    expect(lanes.suggestParties(book, "a")).toEqual([]); // needs 2 letters
    expect(await lanes.loadParties("bob")).toEqual([]);
  });
});
