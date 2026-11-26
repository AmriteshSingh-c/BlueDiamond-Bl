/*
 * UI tests for the staff screen (Profiles/User.jsx + EditComponent): saving and
 * finding B/Ls, isolation between staff members, attached sheets, the revision
 * flow, the Revision-center notifications, suggestions per consignor/consignee
 * pair, and printing. The real <App/> runs in a MemoryRouter; Firebase is replaced
 * by the in-memory fake. The fake enforces NO security rules: what the SERVER lets
 * a person read or write is tested against the emulator (npm run test:rules). What
 * is tested here is what the app ASKS for and what it shows.
 */
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { screen, waitFor, fireEvent, configure, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";

jest.mock("firebase/firestore", () => require("../../testHelpers/fakeFirebase").firestore);
jest.mock("firebase/auth", () => require("../../testHelpers/fakeFirebase").auth);
jest.mock("../../services/firebase", () => require("../../testHelpers/fakeFirebase").services);
// Printing goes through react-to-print. The mock records what the editor hands to the printer
// (opts.content() is the element that would be printed) instead of opening a print dialog.
jest.mock("react-to-print", () => ({
  useReactToPrint: (opts) => () => {
    global.__printed.push({ element: opts.content(), pageStyle: opts.pageStyle });
  },
}));

const fake = require("../../testHelpers/fakeFirebase");
const { state, uidOf } = fake;
const App = require("../../App").default;
const { docIdFor } = require("../../utils/jobs");
const { laneIdFor, valueKey } = require("../../utils/laneKeys");

// See auth.test.js: mount with createRoot like src/index.js does, and keep RTL's
// async helpers from wrapping their polling in act().

// user-event 13 uses its own copy of @testing-library/dom, so RTL's act() wrapper does
// not apply to it. With React 18's createRoot the re-render after a click would then
// happen in a later microtask; wrapping makes every interaction fully flushed.
const click = (el) => act(() => { userEvent.click(el); });
const type = (el, text) => act(() => { userEvent.type(el, text); });
const clear = (el) => act(() => { userEvent.clear(el); });

global.IS_REACT_ACT_ENVIRONMENT = true;
configure({ asyncWrapper: async (cb) => cb() });

// jsdom (Jest 27) has no window.crypto; the admin screen (not used here) needs it.
if (!window.crypto || !window.crypto.getRandomValues) {
  Object.defineProperty(window, "crypto", { value: require("crypto").webcrypto, configurable: true });
}

// ------------------------------------------------------------------ rendering
const Probe = () => <div data-testid="path">{useLocation().pathname}</div>;
const mounted = [];
const renderApp = (path = "/user") => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  act(() => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <App />
        <Probe />
      </MemoryRouter>
    );
  });
};
const unmountAll = () =>
  mounted.splice(0).forEach(({ root, container }) => {
    act(() => root.unmount());
    container.remove();
  });
afterEach(unmountAll);

// ------------------------------------------------------------------ people / data
const PASSWORD = "secret-pw-1";
const ANNA = "anna@gmail.com";
const BOB = "bob@gmail.com";
const BOSS = "boss@gmail.com";
const UANNA = uidOf(ANNA);
const UBOB = uidOf(BOB);
const addPerson = (email, role = "user") => {
  state.users[email] = { password: PASSWORD, uid: uidOf(email) };
  state.data[`users/${uidOf(email)}`] = { email, role, active: true, mustChangePassword: false };
};
const preSignIn = (email) => {
  state.currentUser = { uid: uidOf(email), email };
};
const ownerOf = (email) => ({ uid: uidOf(email), email });

const seedJob = (ownerEmail, jobNo, extra = {}, idPrefixUid = uidOf(ownerEmail)) => {
  const id = `${idPrefixUid}__${docIdFor(jobNo)}`;
  state.data[`bldraft/${id}`] = {
    JobNo: jobNo,
    jobKey: jobNo.trim().toLowerCase(),
    ownerUid: uidOf(ownerEmail),
    ownerEmail,
    lastEdited: ownerEmail,
    sign: "false",
    status: "pending",
    Consignor: `CONSIGNOR OF ${jobNo}`,
    ...extra,
  };
  return id;
};
const jobDocs = () =>
  Object.entries(state.data)
    .filter(([p]) => /^bldraft\/[^/]+$/.test(p))
    .map(([p, d]) => ({ id: p.slice("bldraft/".length), ...d }));
const bldraftWrites = () => state.writes.filter((w) => w.path.startsWith("bldraft/"));

const seedNote = (n, uid, email, o = {}) => {
  state.data[`notifications/${n}`] = {
    userUid: uid,
    userEmail: email,
    type: "revision",
    title: "Changes requested",
    message: `Please review job ${o.jobNo || "J1"} and update it.`,
    jobNo: "J1",
    jobId: `${uid}__J1`,
    comment: "",
    targetRoute: "/user",
    read: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    adminEmail: BOSS,
    ...o,
  };
};

// ------------------------------------------------------------------ form helpers
// The form inputs are addressed by their id: `field-<FieldName>` (see EditComponent).
const KEYS = [
  "JobNo", "Consignor", "Consignee", "NotifyParty", "MTDNo", "ShipmentRef", "PlaceOfAcceptance",
  "DateOfAcceptance", "PortOfLoading", "PortOfDischarge", "VesselVoyage", "PlaceOfDelivery",
  "DateOfDelivery", "ModeOfTransport", "Route", "ContainerNo", "Marks", "Description", "GrossWeight",
  "Measurement", "DeliveryAgent", "FreightAmount", "NumberOfBl", "PlaceAndDate", "FreightPayable",
];
const FULL = {
  JobNo: "BD/2024/001",
  Consignor: "ACME EXPORTS",
  Consignee: "GLOBEX LLC\nDubai, UAE",
  NotifyParty: "NOTIFY INC\nSame address",
  MTDNo: "MTD-77",
  ShipmentRef: "REF-123",
  PlaceOfAcceptance: "Mumbai",
  DateOfAcceptance: "01-Jan-2024",
  PortOfLoading: "Nhava Sheva",
  PortOfDischarge: "Jebel Ali",
  VesselVoyage: "MSC ROSE V.22",
  PlaceOfDelivery: "Dubai",
  DateOfDelivery: "20-Jan-2024",
  ModeOfTransport: "Sea",
  Route: "Via Colombo",
  ContainerNo: "MSCU1234567\nMSCU7654321",
  Marks: "ACME / DUBAI\nNO 1-20",
  Description: "20 PKGS of cotton\nHS 5201",
  GrossWeight: "12000.500 KGS",
  Measurement: "33.2 CBM",
  DeliveryAgent: "AGENT LLC\nDubai",
  FreightAmount: "USD 1500",
  NumberOfBl: "THREE (3)",
  PlaceAndDate: "Mumbai 02-Jan-2024",
  FreightPayable: "AT DESTINATION",
};
const fieldEl = (key) => {
  const el = document.getElementById(`field-${key}`);
  if (!el) throw new Error(`no input field-${key}`);
  return el;
};
const val = (key) => fieldEl(key).value;
const fill = (values) =>
  Object.entries(values).forEach(([k, v]) => fireEvent.change(fieldEl(k), { target: { value: v } }));
const clearForm = () => fill(Object.fromEntries(KEYS.map((k) => [k, ""])));
const clickSave = () => click(screen.getByRole("button", { name: "Save" }));
const searchBox = () => screen.getByLabelText("Search JOB NO");
const search = (text) => {
  fireEvent.change(searchBox(), { target: { value: text } });
  click(screen.getByRole("button", { name: "Search" }));
};
// Every attached sheet has its own pair of textareas: sheet-<id>-marks and sheet-<id>-description.
const sheetBoxes = () => ({
  marks: Array.from(document.querySelectorAll('textarea[id^="sheet-"][id$="-marks"]')),
  desc: Array.from(document.querySelectorAll('textarea[id^="sheet-"][id$="-description"]')),
});
// "Attached sheets (N)" is the heading of the form card AND the label of the preview tab.
const expectSheetCount = (n) => {
  expect(screen.getByRole("tab", { name: `Attached sheets (${n})` })).toBeTruthy();
  expect(screen.getAllByText(`Attached sheets (${n})`).length).toBe(2);
};
// Clicks "Add sheet" and types into the new (last) sheet, so the blank sheet is not
// thrown away by the next "Add sheet" (see the test "Add sheet clicked twice ...").
const addSheet = (marks = "", description = "") => {
  click(screen.getByRole("button", { name: "Add sheet" }));
  const b = sheetBoxes();
  if (marks) fireEvent.change(b.marks[b.marks.length - 1], { target: { value: marks } });
  if (description) fireEvent.change(b.desc[b.desc.length - 1], { target: { value: description } });
};
const toastCount = (text) => screen.queryAllByText(text).length;
// runs `fn` and waits until a NEW toast with this text appears (old ones are not removed in jsdom)
const expectToast = async (text, fn) => {
  const before = toastCount(text);
  await fn();
  await waitFor(() => expect(toastCount(text)).toBeGreaterThan(before));
};
const SAVED = "Saved SuccessFully";
const FETCHED = "Fetched Sucessfully";
const NO_MATCH = "No matching draft found for this job number.";
const EXISTS = "A B/L with this Job No already exists. Search for it to edit it.";
const LOCKED = "This B/L is signed and locked. It cannot be changed.";

const openStaff = async (email = ANNA) => {
  if (!state.users[email]) addPerson(email);
  preSignIn(email);
  renderApp("/user");
  await screen.findByRole("button", { name: "Draft workspace" });
  await screen.findByText("HOUSE B/L");
};
const remountStaff = async () => {
  unmountAll();
  renderApp("/user");
  await screen.findByText("HOUSE B/L");
};
const logoutAndSignInAs = async (email) => {
  click(screen.getByRole("button", { name: "Logout" }));
  await screen.findByRole("button", { name: "Sign In" });
  type(screen.getByLabelText("Email Address"), email);
  type(screen.getByLabelText("Password"), PASSWORD);
  click(screen.getByRole("button", { name: "Sign In" }));
  await screen.findByText("HOUSE B/L");
};

beforeEach(() => {
  fake.reset();
  global.__printed = [];
  const realError = console.error;
  jest.spyOn(console, "error").mockImplementation((...args) => {
    if (/not wrapped in act|ReactDOM.render is no longer supported/.test(String(args[0]))) return;
    realError(...args);
  });
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

// ===================================================================== saving
describe("creating a B/L", () => {
  beforeEach(() => {
    addPerson(ANNA);
    addPerson(BOB);
  });

  test("a new B/L is stored under the person's own id with owner, sign false and status pending", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "J-100", Consignor: "ACME EXPORTS" });
    await expectToast(SAVED, () => clickSave());
    const id = `${UANNA}__J-100`;
    expect(state.data[`bldraft/${id}`]).toMatchObject({
      JobNo: "J-100",
      jobKey: "j-100",
      Consignor: "ACME EXPORTS",
      ownerUid: UANNA,
      ownerEmail: ANNA,
      lastEdited: ANNA,
      sign: "false",
      status: "pending",
    });
    // the sign flag is a STRING, never a boolean
    expect(state.data[`bldraft/${id}`].sign).toBe("false");
    expect(state.data[`bldraft/${id}`].createdAt).toBeTruthy();
    expect(state.data[`bldraft/${id}`].updatedAt).toBeTruthy();
    expect(jobDocs().map((d) => d.id)).toEqual([id]);
    // the heading switches to "Edit B/L"
    expect(screen.getByText("Edit B/L")).toBeTruthy();
  });

  test("the form never writes system fields it must not control (approval, revision, signature)", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "J-101" });
    await expectToast(SAVED, () => clickSave());
    const d = state.data[`bldraft/${UANNA}__J-101`];
    ["approvedBy", "approvedAt", "revisionComment", "revisionAssignedTo", "signedBy", "signedAt"].forEach((k) =>
      expect(d).not.toHaveProperty(k)
    );
  });

  test("an empty Job No is refused and nothing is written", async () => {
    await openStaff(ANNA);
    fill({ Consignor: "ACME" });
    await expectToast("Job No is required", () => clickSave());
    expect(bldraftWrites()).toEqual([]);
  });

  test("a whitespace-only Job No is refused", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "    " });
    await expectToast("Job No is required", () => clickSave());
    expect(bldraftWrites()).toEqual([]);
  });

  test.each([".", "..", "__x__"])("the reserved Job No %p is refused with a clear message", async (bad) => {
    await openStaff(ANNA);
    fill({ JobNo: bad });
    await expectToast("This Job No is not valid", () => clickSave());
    expect(bldraftWrites()).toEqual([]);
  });

  test("a Job No with surrounding spaces is stored trimmed", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "   J-102   " });
    await expectToast(SAVED, () => clickSave());
    expect(state.data[`bldraft/${UANNA}__J-102`]).toMatchObject({ JobNo: "J-102", jobKey: "j-102" });
  });

  test("a Job No containing '/' is stored under an escaped id and found again", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "BD/2024/001", Consignor: "SLASH CO" });
    await expectToast(SAVED, () => clickSave());
    expect(jobDocs().map((d) => d.id)).toEqual([`${UANNA}__BD%2F2024%2F001`]);
    expect(state.data[`bldraft/${UANNA}__BD%2F2024%2F001`].JobNo).toBe("BD/2024/001");
    await remountStaff();
    await expectToast(FETCHED, () => search("BD/2024/001"));
    expect(val("Consignor")).toBe("SLASH CO");
    expect(val("JobNo")).toBe("BD/2024/001");
  });

  test("two Job Nos that differ only by '/' versus '%2F' never overwrite each other", async () => {
    // docIdFor("A/B") === docIdFor("A%2FB"): both map to the same document id.
    await openStaff(ANNA);
    fill({ JobNo: "A%2FB", Consignor: "FIRST CO" });
    await expectToast(SAVED, () => clickSave());
    await remountStaff();
    fill({ JobNo: "A/B", Consignor: "SECOND CO" });
    clickSave();
    await waitFor(() => expect(screen.queryAllByRole("alert").length).toBeGreaterThan(0));
    // whatever the app says, the first B/L must still hold the first person's data
    const first = jobDocs().find((d) => d.JobNo === "A%2FB");
    expect(first).toBeTruthy();
    expect(first.Consignor).toBe("FIRST CO");
  });

  test("a failing write is reported and records no suggestions", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "J-103", Consignor: "ACME", Consignee: "GLOBEX", PortOfLoading: "Pune" });
    state.failWrites = true;
    await expectToast("Could not save: Missing or insufficient permissions.", () => clickSave());
    expect(jobDocs()).toEqual([]);
    expect(Object.keys(state.data).filter((p) => p.includes("/lanes/") || p.includes("/parties/"))).toEqual([]);
    expect(screen.queryByText("Edit B/L")).toBeNull();
    // and once writes work again, the same form saves
    state.failWrites = false;
    await expectToast(SAVED, () => clickSave());
    expect(jobDocs().length).toBe(1);
  });

  test("saving never writes an undefined value (the SDK would reject it)", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "J-104" });
    await expectToast(SAVED, () => clickSave());
    const doc = state.data[`bldraft/${UANNA}__J-104`];
    Object.values(doc).forEach((v) => expect(v).not.toBeUndefined());
  });
});

// ===================================================================== search
describe("finding a B/L again", () => {
  beforeEach(() => {
    addPerson(ANNA);
    addPerson(BOB);
  });

  test("a full B/L round-trips: save, reload the screen, search by exact Job No (case-insensitive), every field is filled", async () => {
    await openStaff(ANNA);
    fill(FULL);
    click(screen.getByRole("button", { name: "Original" }));
    click(screen.getByRole("button", { name: "Hide sign" })); // showSignature -> false
    click(screen.getByRole("button", { name: "Hide stamp" })); // showStamp -> false
    fireEvent.change(sheetBoxes().marks[0], { target: { value: "SHEET1 MARKS" } });
    fireEvent.change(sheetBoxes().desc[0], { target: { value: "SHEET1 DESC" } });
    addSheet("SHEET2 MARKS", "SHEET2 DESC");
    await expectToast(SAVED, () => clickSave());

    const saved = state.data[`bldraft/${UANNA}__BD%2F2024%2F001`];
    Object.entries(FULL).forEach(([k, v]) => expect(saved[k]).toBe(v));
    expect(saved).toMatchObject({ typeText: "original", showSignature: false, showStamp: false });
    expect(saved.attachedSheets.map((s) => [s.marks, s.description])).toEqual([
      ["SHEET1 MARKS", "SHEET1 DESC"],
      ["SHEET2 MARKS", "SHEET2 DESC"],
    ]);
    expect(saved.attachedSheetMarks).toBe("SHEET1 MARKS");
    expect(saved.attachedSheetDescription).toBe("SHEET1 DESC");

    await remountStaff();
    expect(val("JobNo")).toBe("");
    await expectToast(FETCHED, () => search("bd/2024/001")); // lower case on purpose
    Object.entries(FULL).forEach(([k, v]) => expect(val(k)).toBe(v));
    expect(screen.getByText("Edit B/L")).toBeTruthy();
    // switches reflect the stored booleans
    expect(screen.getByRole("button", { name: "Show sign" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show stamp" })).toBeTruthy();
    // type text "original" shows in the live preview
    expect(screen.getByText("ORIGINAL")).toBeTruthy();
    // both attached sheets are back
    const again = sheetBoxes();
    expect(again.marks.map((t) => t.value)).toEqual(["SHEET1 MARKS", "SHEET2 MARKS"]);
    expect(again.desc.map((t) => t.value)).toEqual(["SHEET1 DESC", "SHEET2 DESC"]);
    expectSheetCount(2);
  });

  test.each([
    ["bl", "Bl Draft", "BL DRAFT"],
    ["original", "Original", "ORIGINAL"],
    ["", "As printed", null],
  ])("typeText %p is saved and restored", async (stored, button, preview) => {
    await openStaff(ANNA);
    fill({ JobNo: "J-T" });
    click(screen.getByRole("button", { name: "Original" })); // start from something else
    click(screen.getByRole("button", { name: button }));
    await expectToast(SAVED, () => clickSave());
    expect(state.data[`bldraft/${UANNA}__J-T`].typeText).toBe(stored);
    await remountStaff();
    await expectToast(FETCHED, () => search("J-T"));
    ["BL DRAFT", "ORIGINAL"].forEach((t) => {
      if (t === preview) expect(screen.getByText(t)).toBeTruthy();
      else expect(screen.queryByText(t)).toBeNull();
    });
  });

  test("showSignature / showStamp true are saved and restored", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "J-S" });
    await expectToast(SAVED, () => clickSave());
    expect(state.data[`bldraft/${UANNA}__J-S`]).toMatchObject({ showSignature: true, showStamp: true });
    await remountStaff();
    await expectToast(FETCHED, () => search("J-S"));
    expect(screen.getByRole("button", { name: "Hide sign" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hide stamp" })).toBeTruthy();
  });

  test("an older document without showSignature/showStamp opens with both switched on", async () => {
    seedJob(ANNA, "OLD-1", { Description: "legacy" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("OLD-1"));
    expect(screen.getByRole("button", { name: "Hide sign" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hide stamp" })).toBeTruthy();
    expect(val("Description")).toBe("legacy");
  });

  test("an unknown Job No says 'No matching draft' and leaves the form alone", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "TYPED", Consignor: "KEEP ME" });
    await expectToast(NO_MATCH, () => search("NOPE-1"));
    expect(val("JobNo")).toBe("TYPED");
    expect(val("Consignor")).toBe("KEEP ME");
    expect(screen.getByText("New B/L")).toBeTruthy();
  });

  test("search is an EXACT Job No match, not a prefix match", async () => {
    seedJob(ANNA, "BD-12345");
    await openStaff(ANNA);
    await expectToast(NO_MATCH, () => search("BD-1234"));
    await expectToast(FETCHED, () => search("BD-12345"));
  });

  test("searching with spaces around the Job No works", async () => {
    seedJob(ANNA, "SP-1");
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("   sp-1  "));
    expect(val("JobNo")).toBe("SP-1");
  });

  test("searching an empty box does nothing (no query, no message)", async () => {
    await openStaff(ANNA);
    const jobQueries = () => state.queries.filter((q) => q.path === "bldraft").length;
    const before = jobQueries();
    click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(searchBox(), { target: { value: "   " } });
    click(screen.getByRole("button", { name: "Search" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(jobQueries()).toBe(before);
    expect(screen.queryByText(NO_MATCH)).toBeNull();
    expect(screen.queryByText(FETCHED)).toBeNull();
  });

  test("a search that fails (network/permission) is reported", async () => {
    await openStaff(ANNA);
    // the editor reads the person's address book when it opens: let that finish first, so the
    // single failure below hits the search and not that read
    await waitFor(() => expect(state.queries.some((q) => q.path === `users/${UANNA}/parties`)).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    jest.spyOn(fake.firestore, "getDocs").mockRejectedValueOnce(new Error("offline"));
    await expectToast("Could not search: offline", () => search("J-1"));
  });

  test("every search is a query narrowed to the signed-in person's uid", async () => {
    seedJob(ANNA, "Q-1");
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("Q-1"));
    const jobQueries = state.queries.filter((q) => q.path === "bldraft");
    expect(jobQueries.length).toBeGreaterThan(0);
    jobQueries.forEach((q) => {
      expect(q.live).toBeFalsy(); // never a live listener on all B/Ls for staff
      expect(q.constraints).toContainEqual({ kind: "where", field: "ownerUid", op: "==", value: UANNA });
    });
  });

  test("loading a B/L replaces everything in the form (nothing from the previous content leaks in)", async () => {
    seedJob(ANNA, "R-1", { Consignor: "FIRST", Marks: "ONLY ON FIRST" });
    seedJob(ANNA, "R-2", { Consignor: "SECOND" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("R-1"));
    expect(val("Marks")).toBe("ONLY ON FIRST");
    await expectToast(FETCHED, () => search("R-2"));
    expect(val("Consignor")).toBe("SECOND");
    expect(val("Marks")).toBe("");
    expect(val("JobNo")).toBe("R-2");
  });

  test("a B/L can be edited after loading and the changes are saved to the same document", async () => {
    const id = seedJob(ANNA, "E-1", { Consignor: "BEFORE", GrossWeight: "1 KG" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("E-1"));
    fill({ Consignor: "AFTER" });
    await expectToast(SAVED, () => clickSave());
    expect(jobDocs().map((d) => d.id)).toEqual([id]);
    expect(state.data[`bldraft/${id}`]).toMatchObject({ Consignor: "AFTER", GrossWeight: "1 KG", ownerUid: UANNA, sign: "false" });
  });

  test("re-saving keeps ownership, creation data and does not touch approval fields", async () => {
    const id = seedJob(ANNA, "E-2", { createdAt: "2026-01-01T00:00:00.000Z", approvedBy: "x@y.com" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("E-2"));
    await expectToast(SAVED, () => clickSave());
    expect(state.data[`bldraft/${id}`]).toMatchObject({
      ownerUid: UANNA,
      ownerEmail: ANNA,
      createdAt: "2026-01-01T00:00:00.000Z",
      approvedBy: "x@y.com",
      sign: "false",
    });
  });
});

// ============================================================ duplicates & locks
describe("duplicates and signed B/Ls", () => {
  beforeEach(() => {
    addPerson(ANNA);
    addPerson(BOB);
  });

  test("saving the same Job No twice from a fresh form is refused and the original is untouched", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "D-1", Consignor: "ORIGINAL" });
    await expectToast(SAVED, () => clickSave());
    await remountStaff(); // a new, empty form: nothing is loaded
    fill({ JobNo: "D-1", Consignor: "IMPOSTOR" });
    await expectToast(EXISTS, () => clickSave());
    expect(state.data[`bldraft/${UANNA}__D-1`].Consignor).toBe("ORIGINAL");
    expect(jobDocs().length).toBe(1);
  });

  test("the Job No match for 'already exists' is case-insensitive", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "Dup-1", Consignor: "ORIGINAL" });
    await expectToast(SAVED, () => clickSave());
    await remountStaff();
    fill({ JobNo: "DUP-1", Consignor: "IMPOSTOR" });
    await expectToast(EXISTS, () => clickSave());
    expect(jobDocs().length).toBe(1);
    expect(jobDocs()[0].Consignor).toBe("ORIGINAL");
  });

  test("saving twice in the same session (after the first save) updates the same document", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "D-2", Consignor: "ONE" });
    await expectToast(SAVED, () => clickSave());
    fill({ Consignor: "TWO" });
    await expectToast(SAVED, () => clickSave());
    expect(jobDocs().length).toBe(1);
    expect(jobDocs()[0].Consignor).toBe("TWO");
  });

  test("with B/L A open, changing the Job No to the number of an existing B/L B does not overwrite B", async () => {
    seedJob(ANNA, "A-1", { Consignor: "AAA" });
    seedJob(ANNA, "B-1", { Consignor: "BBB" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("A-1"));
    fill({ JobNo: "B-1" });
    await expectToast(EXISTS, () => clickSave());
    expect(state.data[`bldraft/${UANNA}__B-1`].Consignor).toBe("BBB");
    expect(state.data[`bldraft/${UANNA}__A-1`].Consignor).toBe("AAA");
  });

  test("with B/L A open, changing the Job No to a new number creates a separate B/L and keeps A", async () => {
    seedJob(ANNA, "A-2", { Consignor: "AAA" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("A-2"));
    fill({ JobNo: "A-2-COPY" });
    await expectToast(SAVED, () => clickSave());
    expect(jobDocs().map((d) => d.JobNo).sort()).toEqual(["A-2", "A-2-COPY"]);
    expect(state.data[`bldraft/${UANNA}__A-2`].Consignor).toBe("AAA");
    expect(state.data[`bldraft/${UANNA}__A-2-COPY`]).toMatchObject({ ownerUid: UANNA, sign: "false", status: "pending" });
  });

  test.each([
    ["sign 'true' (string)", "true"],
    ["sign true (old boolean data)", true],
  ])("a signed B/L (%s) cannot be saved: locked message, document unchanged", async (_n, signValue) => {
    const id = seedJob(ANNA, "S-1", { sign: signValue, status: "approved", Consignor: "SIGNED CO" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("S-1"));
    fill({ Consignor: "TAMPERED" });
    await expectToast(LOCKED, () => clickSave());
    expect(state.data[`bldraft/${id}`]).toMatchObject({ Consignor: "SIGNED CO", sign: signValue, status: "approved" });
    expect(bldraftWrites()).toEqual([]);
  });

  test("a signed B/L cannot be overwritten by typing its Job No into a fresh form either", async () => {
    const id = seedJob(ANNA, "S-2", { sign: "true", status: "approved", Consignor: "SIGNED CO" });
    await openStaff(ANNA);
    fill({ JobNo: "S-2", Consignor: "TAMPERED" });
    await expectToast(LOCKED, () => clickSave());
    expect(state.data[`bldraft/${id}`].Consignor).toBe("SIGNED CO");
  });

  test("the signed lock also applies when the Job No is typed in another case", async () => {
    const id = seedJob(ANNA, "S-3", { sign: "true", Consignor: "SIGNED CO" });
    await openStaff(ANNA);
    fill({ JobNo: "s-3", Consignor: "TAMPERED" });
    await expectToast(LOCKED, () => clickSave());
    expect(state.data[`bldraft/${id}`].Consignor).toBe("SIGNED CO");
    expect(jobDocs().length).toBe(1);
  });

  test("a locked save records no suggestions", async () => {
    seedJob(ANNA, "S-4", { sign: "true" });
    await openStaff(ANNA);
    fill({ JobNo: "S-4", Consignor: "ACME", Consignee: "GLOBEX", PortOfLoading: "Pune" });
    await expectToast(LOCKED, () => clickSave());
    await new Promise((r) => setTimeout(r, 50));
    expect(Object.keys(state.data).filter((p) => p.includes("/lanes/"))).toEqual([]);
  });
});

// =============================================================== isolation
describe("staff members never see each other's B/Ls", () => {
  beforeEach(() => {
    addPerson(ANNA);
    addPerson(BOB);
  });

  test("two staff with the same Job No keep separate documents (logging in as each)", async () => {
    renderApp("/");
    type(screen.getByLabelText("Email Address"), ANNA);
    type(screen.getByLabelText("Password"), PASSWORD);
    click(screen.getByRole("button", { name: "Sign In" }));
    await screen.findByText("HOUSE B/L");

    fill({ JobNo: "SAME-1", Consignor: "ANNA CO", Description: "anna goods" });
    await expectToast(SAVED, () => clickSave());

    await logoutAndSignInAs(BOB);
    // Bob does not find Anna's B/L
    await expectToast(NO_MATCH, () => search("SAME-1"));
    expect(document.body.textContent).not.toMatch(/ANNA CO/);
    expect(val("Consignor")).toBe("");
    // Bob creates his own with the SAME number: no "already exists"
    fill({ JobNo: "SAME-1", Consignor: "BOB CO", Description: "bob goods" });
    await expectToast(SAVED, () => clickSave());
    expect(toastCount(EXISTS)).toBe(0);
    expect(state.data[`bldraft/${UANNA}__SAME-1`]).toMatchObject({ Consignor: "ANNA CO", ownerUid: UANNA, ownerEmail: ANNA });
    expect(state.data[`bldraft/${UBOB}__SAME-1`]).toMatchObject({ Consignor: "BOB CO", ownerUid: UBOB, ownerEmail: BOB });

    await logoutAndSignInAs(ANNA);
    await expectToast(FETCHED, () => search("same-1"));
    expect(val("Consignor")).toBe("ANNA CO");
    expect(val("Description")).toBe("anna goods");
    expect(document.body.textContent).not.toMatch(/BOB CO|bob goods/);
    // Anna edits hers; Bob's is untouched
    fill({ Consignor: "ANNA CO 2" });
    await expectToast(SAVED, () => clickSave());
    expect(state.data[`bldraft/${UBOB}__SAME-1`].Consignor).toBe("BOB CO");

    // every B/L query of the whole session was narrowed to the person asking
    const owners = state.queries
      .filter((q) => q.path === "bldraft")
      .map((q) => q.constraints.find((c) => c.kind === "where" && c.field === "ownerUid").value);
    expect(owners.length).toBeGreaterThan(0);
    owners.forEach((o) => expect([UANNA, UBOB]).toContain(o));
    expect(state.queries.filter((q) => q.path === "bldraft" && !q.constraints.some((c) => c.field === "ownerUid"))).toEqual([]);
  });

  test("a B/L owned by someone else is never found by search (exact, case variants and partial)", async () => {
    seedJob(BOB, "BOBS-1", { Consignor: "BOB SECRET" });
    await openStaff(ANNA);
    for (const q of ["BOBS-1", "bobs-1", "BOBS-", "BOBS-1 "]) {
      await expectToast(NO_MATCH, () => search(q));
    }
    expect(document.body.textContent).not.toMatch(/BOB SECRET/);
    expect(val("Consignor")).toBe("");
  });

  test("a document whose id says Anna but whose current owner is Bob (transferred) is Bob's, not Anna's", async () => {
    seedJob(BOB, "TR-1", { Consignor: "NOW BOBS" }, UANNA);
    await openStaff(ANNA);
    await expectToast(NO_MATCH, () => search("TR-1"));
    expect(document.body.textContent).not.toMatch(/NOW BOBS/);
  });

  test("a document created by Bob (id prefix bob) now owned by Anna (revision) is found and re-saved in place", async () => {
    const id = seedJob(ANNA, "TR-2", { Consignor: "SENT TO ANNA", status: "revision_requested" }, UBOB);
    expect(id.startsWith(`${UBOB}__`)).toBe(true);
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("TR-2"));
    expect(val("Consignor")).toBe("SENT TO ANNA");
    fill({ Consignor: "FIXED BY ANNA" });
    await expectToast(SAVED, () => clickSave());
    expect(jobDocs().map((d) => d.id)).toEqual([id]); // no second document under Anna's prefix
    expect(state.data[`bldraft/${id}`]).toMatchObject({ Consignor: "FIXED BY ANNA", ownerUid: UANNA, ownerEmail: ANNA, status: "pending" });
  });

  test("Anna creating a B/L whose number Bob already uses never touches Bob's document", async () => {
    const bobsId = seedJob(BOB, "X-9", { Consignor: "BOBS ORIGINAL" });
    await openStaff(ANNA);
    fill({ JobNo: "X-9", Consignor: "ANNAS" });
    await expectToast(SAVED, () => clickSave());
    expect(state.data[`bldraft/${bobsId}`].Consignor).toBe("BOBS ORIGINAL");
    expect(state.data[`bldraft/${UANNA}__X-9`].Consignor).toBe("ANNAS");
  });

  test("the staff screen never opens a live listener on the B/L collection", async () => {
    seedJob(BOB, "BOBS-2");
    seedJob(ANNA, "ANNAS-2");
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("ANNAS-2"));
    expect(state.queries.filter((q) => q.live && q.path === "bldraft")).toEqual([]);
  });
});

// ============================================================ attached sheets
describe("attached sheets", () => {
  beforeEach(() => addPerson(ANNA));

  test("starts with one sheet and no Remove button; Add sheet adds one and shows Remove buttons", async () => {
    await openStaff(ANNA);
    expect(screen.getByText("Sheet 1")).toBeTruthy();
    expect(screen.queryByText("Sheet 2")).toBeNull();
    expect(screen.queryAllByRole("button", { name: "Remove" }).length).toBe(0);
    expectSheetCount(1);
    click(screen.getByRole("button", { name: "Add sheet" }));
    expect(screen.getByText("Sheet 2")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Remove" }).length).toBe(2);
    expectSheetCount(2);
  });

  test("a removed sheet is gone, the right one is removed, and the last sheet cannot be removed", async () => {
    await openStaff(ANNA);
    fireEvent.change(sheetBoxes().marks[0], { target: { value: "M1" } });
    addSheet("M2");
    addSheet("M3");
    expect(sheetBoxes().marks.map((m) => m.value)).toEqual(["M1", "M2", "M3"]);
    click(screen.getAllByRole("button", { name: "Remove" })[1]); // remove sheet 2
    expect(sheetBoxes().marks.map((m) => m.value)).toEqual(["M1", "M3"]);
    expectSheetCount(2);
    click(screen.getAllByRole("button", { name: "Remove" })[0]);
    expect(sheetBoxes().marks.map((m) => m.value)).toEqual(["M3"]);
    expect(screen.queryAllByRole("button", { name: "Remove" }).length).toBe(0);
    expectSheetCount(1);
  });

  test("Add sheet clicked twice in a row gives three sheets (an empty sheet is not silently dropped)", async () => {
    await openStaff(ANNA);
    click(screen.getByRole("button", { name: "Add sheet" }));
    click(screen.getByRole("button", { name: "Add sheet" }));
    expectSheetCount(3);
    expect(sheetBoxes().marks.length).toBe(3);
  });

  test("the saved list holds only the sheets that have content (the first is always kept)", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "AS-1" });
    addSheet("", "ONLY SECOND");
    addSheet("TEMP");
    addSheet("FOURTH MARKS");
    fireEvent.change(sheetBoxes().marks[2], { target: { value: "" } }); // sheet 3 is blank again
    expect(sheetBoxes().marks.length).toBe(4);
    await expectToast(SAVED, () => clickSave());
    const saved = state.data[`bldraft/${UANNA}__AS-1`];
    expect(saved.attachedSheets.map((s) => [s.marks, s.description])).toEqual([
      ["", ""],
      ["", "ONLY SECOND"],
      ["FOURTH MARKS", ""],
    ]);
    saved.attachedSheets.forEach((s) => {
      expect(typeof s.marks).toBe("string");
      expect(typeof s.description).toBe("string");
      expect(s.id).toBeDefined();
    });
    // legacy mirrors are those of sheet 1
    expect(saved.attachedSheetMarks).toBe("");
    expect(saved.attachedSheetDescription).toBe("");
  });

  test("the mirrors attachedSheetMarks/Description always follow sheet 1", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "AS-2" });
    const { marks, desc } = sheetBoxes();
    fireEvent.change(marks[0], { target: { value: "FIRST MARKS" } });
    fireEvent.change(desc[0], { target: { value: "FIRST DESC" } });
    await expectToast(SAVED, () => clickSave());
    expect(state.data[`bldraft/${UANNA}__AS-2`]).toMatchObject({
      attachedSheetMarks: "FIRST MARKS",
      attachedSheetDescription: "FIRST DESC",
    });
  });

  test("the saved sheets list is shown again after a reload, in the same order", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "AS-3" });
    fireEvent.change(sheetBoxes().marks[0], { target: { value: "MARKS-1" } });
    addSheet("MARKS-2");
    addSheet("MARKS-3");
    await expectToast(SAVED, () => clickSave());
    await remountStaff();
    await expectToast(FETCHED, () => search("AS-3"));
    expect(sheetBoxes().marks.map((m) => m.value)).toEqual(["MARKS-1", "MARKS-2", "MARKS-3"]);
    expectSheetCount(3);
    // Removing one then saving persists the shorter list
    click(screen.getAllByRole("button", { name: "Remove" })[1]);
    await expectToast(SAVED, () => clickSave());
    expect(state.data[`bldraft/${UANNA}__AS-3`].attachedSheets.map((s) => s.marks)).toEqual(["MARKS-1", "MARKS-3"]);
  });

  test("a document with only the legacy single-sheet fields opens with that one sheet", async () => {
    seedJob(ANNA, "LEG-1", { attachedSheetMarks: "OLD MARKS", attachedSheetDescription: "OLD DESC" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("LEG-1"));
    expect(sheetBoxes().marks.map((m) => m.value)).toEqual(["OLD MARKS"]);
    expect(sheetBoxes().desc.map((m) => m.value)).toEqual(["OLD DESC"]);
    expectSheetCount(1);
  });

  test("a document whose sheets list holds only marks/description opens in the stored order", async () => {
    seedJob(ANNA, "LEG-2", {
      attachedSheets: [
        { id: 1, marks: "LM1", description: "LD1" },
        { id: 2, marks: "M2", description: "D2" },
      ],
    });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("LEG-2"));
    expect(sheetBoxes().marks.map((m) => m.value)).toEqual(["LM1", "M2"]);
    expect(sheetBoxes().desc.map((m) => m.value)).toEqual(["LD1", "D2"]);
    // each sheet has its own pair of inputs named after the sheet id
    expect(sheetBoxes().marks.map((m) => m.id)).toEqual(["sheet-1-marks", "sheet-2-marks"]);
    expect(sheetBoxes().desc.map((m) => m.id)).toEqual(["sheet-1-description", "sheet-2-description"]);
  });

  test("a document without any sheets data opens with one empty sheet", async () => {
    seedJob(ANNA, "LEG-3");
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("LEG-3"));
    expect(sheetBoxes().marks.map((m) => m.value)).toEqual([""]);
  });

  test("string sheet ids work; a stale empty sheet in the middle is shown, and dropped again on the next save", async () => {
    seedJob(ANNA, "LEG-4", {
      attachedSheets: [
        { id: "a", marks: "A", description: "" },
        { id: "b", marks: "", description: "" },
        { id: "c", marks: "C", description: "" },
      ],
    });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("LEG-4"));
    expect(sheetBoxes().marks.map((m) => m.id)).toEqual(["sheet-a-marks", "sheet-b-marks", "sheet-c-marks"]);
    expect(sheetBoxes().marks.map((m) => m.value)).toEqual(["A", "", "C"]);
    await expectToast(SAVED, () => clickSave());
    expect(state.data[`bldraft/${UANNA}__LEG-4`].attachedSheets.map((x) => x.marks)).toEqual(["A", "C"]);
  });

  test("two sheets added in the same instant get distinct ids (editing one never edits the other)", async () => {
    await openStaff(ANNA);
    jest.spyOn(Date, "now").mockReturnValue(1700000000000);
    addSheet("ONLY-2");
    addSheet();
    fireEvent.change(sheetBoxes().marks[2], { target: { value: "ONLY-3" } });
    expect(sheetBoxes().marks.map((m) => m.value)).toEqual(["", "ONLY-2", "ONLY-3"]);
  });

  test("the attached-sheet preview shows the sheet text and the sheet numbers", async () => {
    await openStaff(ANNA);
    addSheet("PREVIEW MARKS");
    expect(screen.getByText("PREVIEW MARKS", { selector: "div[data-field]" })).toBeTruthy();
  });

  test("focusing a sheet's textarea switches the preview to the attached sheets", async () => {
    await openStaff(ANNA);
    expect(screen.getByRole("tab", { name: "B/L page" }).getAttribute("aria-selected")).toBe("true");
    click(sheetBoxes().marks[0]);
    expect(screen.getByRole("tab", { name: /Attached sheets/ }).getAttribute("aria-selected")).toBe("true");
  });
});

// ================================================================ revision
describe("revision requested by the admin", () => {
  beforeEach(() => addPerson(ANNA));

  test("the amber banner shows the admin comment when the B/L is opened", async () => {
    seedJob(ANNA, "REV-1", { status: "revision_requested", revisionComment: "Gross weight is wrong" });
    await openStaff(ANNA);
    expect(screen.queryByText("Changes requested by the admin")).toBeNull();
    await expectToast(FETCHED, () => search("REV-1"));
    const banner = screen.getByText("Changes requested by the admin").closest("[role=status]");
    expect(banner.className).toMatch(/amber/);
    expect(within(banner).getByText("Gross weight is wrong")).toBeTruthy();
    expect(within(banner).getByText(/Save the B\/L again to send it back for approval/)).toBeTruthy();
  });

  test("the banner is shown without a comment when the admin gave none", async () => {
    seedJob(ANNA, "REV-2", { status: "revision_requested", revisionComment: "" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("REV-2"));
    expect(screen.getByText("Changes requested by the admin")).toBeTruthy();
  });

  test("a normal pending B/L shows no banner", async () => {
    seedJob(ANNA, "REV-3", { status: "pending" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("REV-3"));
    expect(screen.queryByText("Changes requested by the admin")).toBeNull();
  });

  test("opening another (normal) B/L afterwards removes the banner", async () => {
    seedJob(ANNA, "REV-4", { status: "revision_requested", revisionComment: "fix" });
    seedJob(ANNA, "REV-5", { status: "pending" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("REV-4"));
    expect(screen.getByText("Changes requested by the admin")).toBeTruthy();
    await expectToast(FETCHED, () => search("REV-5"));
    expect(screen.queryByText("Changes requested by the admin")).toBeNull();
  });

  test("re-saving a revision-requested B/L makes it pending again", async () => {
    const id = seedJob(ANNA, "REV-6", { status: "revision_requested", revisionComment: "Fix weights", GrossWeight: "1" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("REV-6"));
    fill({ GrossWeight: "2 KGS" });
    await expectToast(SAVED, () => clickSave());
    expect(state.data[`bldraft/${id}`]).toMatchObject({ status: "pending", GrossWeight: "2 KGS", sign: "false", ownerUid: UANNA });
  });

  test("after re-saving, the 'changes requested' banner disappears from the screen", async () => {
    seedJob(ANNA, "REV-7", { status: "revision_requested", revisionComment: "Fix weights" });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("REV-7"));
    await expectToast(SAVED, () => clickSave());
    // The B/L is pending again; telling the person it still needs to be saved is wrong.
    await waitFor(() => expect(screen.queryByText("Changes requested by the admin")).toBeNull());
  });

  test("re-saving a revision does not let staff set approval/revision fields (status is the only workflow field written)", async () => {
    const id = seedJob(ANNA, "REV-8", { status: "revision_requested", revisionComment: "Fix", revisionAssignedTo: UANNA });
    await openStaff(ANNA);
    await expectToast(FETCHED, () => search("REV-8"));
    await expectToast(SAVED, () => clickSave());
    const write = bldraftWrites().find((w) => w.path === `bldraft/${id}`);
    ["sign", "ownerUid", "ownerEmail", "approvedBy", "approvedAt", "revisionComment", "revisionAssignedTo", "signedBy", "signedAt", "createdAt"].forEach((k) =>
      expect(write.data).not.toHaveProperty(k)
    );
    expect(write.data.status).toBe("pending");
  });
});

// ============================================================ notifications
describe("Revision center (notifications)", () => {
  beforeEach(() => {
    addPerson(ANNA);
    addPerson(BOB);
  });
  const openCenter = async (email = ANNA) => {
    await openStaff(email);
    click(screen.getByRole("button", { name: "Revision center" }));
    await screen.findByText("Notifications");
  };
  const listedJobs = () => Array.from(document.querySelectorAll("h4")).filter((h) => !h.closest(".hidden")).map((h) => h.textContent);

  test("with no alerts it shows the empty message and 0 unread", async () => {
    await openCenter();
    expect(screen.getByText("No revision alerts yet.")).toBeTruthy();
    expect(screen.getAllByText("0 unread").length).toBe(2);
  });

  test("shows the unread count (header pill and panel) and the alerts, newest first", async () => {
    seedNote("n1", UANNA, ANNA, { jobNo: "OLD-JOB", createdAt: "2026-01-01T08:00:00.000Z", read: true, message: "old one" });
    seedNote("n2", UANNA, ANNA, { jobNo: "NEWEST-JOB", createdAt: "2026-03-01T08:00:00.000Z", message: "newest one" });
    seedNote("n3", UANNA, ANNA, { jobNo: "MIDDLE-JOB", createdAt: "2026-02-01T08:00:00.000Z", comment: "Please fix marks", message: "middle one" });
    await openStaff(ANNA);
    // the header pill is visible on every section
    await waitFor(() => expect(screen.getAllByText("2 unread").length).toBe(1));
    click(screen.getByRole("button", { name: "Revision center" }));
    await screen.findByText("Notifications");
    expect(screen.getAllByText("2 unread").length).toBe(2);
    expect(listedJobs()).toEqual(["Job NEWEST-JOB", "Job MIDDLE-JOB", "Job OLD-JOB"]);
    expect(screen.getAllByText("New").length).toBe(2); // only unread alerts carry the badge
    expect(screen.getByText("Admin note")).toBeTruthy();
    expect(screen.getByText("Please fix marks")).toBeTruthy();
    expect(screen.getAllByText("Revision requested").length).toBe(3);
  });

  test("only the signed-in person's own alerts are shown (and only they were asked for)", async () => {
    seedNote("a1", UANNA, ANNA, { jobNo: "ANNA-ONLY", message: "for anna" });
    seedNote("b1", UBOB, BOB, { jobNo: "BOB-ONLY", message: "for bob", comment: "bob secret note" });
    seedNote("b2", UBOB, BOB, { jobNo: "BOB-TWO", message: "for bob again" });
    await openCenter(ANNA);
    expect(listedJobs()).toEqual(["Job ANNA-ONLY"]);
    expect(document.body.textContent).not.toMatch(/BOB-ONLY|bob secret note|BOB-TWO/);
    expect(screen.getAllByText("1 unread").length).toBe(2);
    const noteQueries = state.queries.filter((q) => q.path === "notifications");
    expect(noteQueries.length).toBeGreaterThan(0);
    noteQueries.forEach((q) => expect(q.constraints).toContainEqual({ kind: "where", field: "userUid", op: "==", value: UANNA }));
  });

  test("each person sees only their own alerts when they sign in one after the other", async () => {
    seedNote("a1", UANNA, ANNA, { jobNo: "ANNA-ONLY" });
    seedNote("b1", UBOB, BOB, { jobNo: "BOB-ONLY" });
    await openCenter(ANNA);
    expect(listedJobs()).toEqual(["Job ANNA-ONLY"]);
    await logoutAndSignInAs(BOB);
    click(screen.getByRole("button", { name: "Revision center" }));
    await screen.findByText("Notifications");
    await waitFor(() => expect(listedJobs()).toEqual(["Job BOB-ONLY"]));
    expect(document.body.textContent).not.toMatch(/ANNA-ONLY/);
  });

  test("a new alert arriving while the screen is open updates the count and the list at once", async () => {
    await openCenter(ANNA);
    expect(screen.getAllByText("0 unread").length).toBe(2);
    seedNote("live1", UANNA, ANNA, { jobNo: "LIVE-JOB" });
    act(() => {
      fake.notify();
    });
    await waitFor(() => expect(listedJobs()).toEqual(["Job LIVE-JOB"]));
    expect(screen.getAllByText("1 unread").length).toBe(2);
  });

  test("clicking an unread alert marks it read and opens that job in the workspace", async () => {
    const id = seedJob(ANNA, "J-REV", { Consignor: "REVISION CO", status: "revision_requested", revisionComment: "Please fix" });
    seedNote("n1", UANNA, ANNA, { jobNo: "J-REV", jobId: id, comment: "Please fix" });
    await openCenter(ANNA);
    expect(screen.getAllByText("1 unread").length).toBe(2);
    await expectToast(FETCHED, async () => {
      click(screen.getByRole("button", { name: /Job J-REV/ }));
    });
    // it was marked read (only the read flag changed)
    expect(state.data["notifications/n1"].read).toBe(true);
    expect(state.writes.filter((w) => w.path === "notifications/n1")).toEqual([{ path: "notifications/n1", data: { read: true } }]);
    // we are back in the workspace with the job loaded
    expect(screen.getByText("HOUSE B/L")).toBeTruthy();
    expect(val("JobNo")).toBe("J-REV");
    expect(val("Consignor")).toBe("REVISION CO");
    expect(screen.getByText("Changes requested by the admin")).toBeTruthy();
    expect(screen.getByText("0 unread")).toBeTruthy(); // header pill only (panel is not on screen)
    // and the Search box shows what was opened
    expect(searchBox().value).toBe("J-REV");
  });

  test("clicking an already-read alert opens the job but writes nothing", async () => {
    seedJob(ANNA, "J-READ", { Consignor: "READ CO" });
    seedNote("n1", UANNA, ANNA, { jobNo: "J-READ", read: true });
    await openCenter(ANNA);
    await expectToast(FETCHED, async () => {
      click(screen.getByRole("button", { name: /Job J-READ/ }));
    });
    expect(val("Consignor")).toBe("READ CO");
    expect(state.writes.filter((w) => w.path.startsWith("notifications/"))).toEqual([]);
  });

  test("clicking an alert for a B/L that is not (or no longer) the person's own says no matching draft", async () => {
    seedJob(BOB, "J-GONE", { Consignor: "NOT ANNAS" });
    seedNote("n1", UANNA, ANNA, { jobNo: "J-GONE" });
    await openCenter(ANNA);
    await expectToast(NO_MATCH, async () => {
      click(screen.getByRole("button", { name: /Job J-GONE/ }));
    });
    expect(document.body.textContent).not.toMatch(/NOT ANNAS/);
  });

  test("an alert without a job number does nothing when clicked", async () => {
    seedNote("n1", UANNA, ANNA, { jobNo: "", title: "General notice", type: "info", message: "Hello" });
    await openCenter(ANNA);
    click(screen.getByRole("button", { name: /General notice/ }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText("Notifications")).toBeTruthy(); // still in the Revision center
    expect(state.data["notifications/n1"].read).toBe(false);
  });

  test("'Mark all read' marks only this person's alerts", async () => {
    seedNote("a1", UANNA, ANNA, { jobNo: "A1" });
    seedNote("a2", UANNA, ANNA, { jobNo: "A2", createdAt: "2026-02-01T00:00:00.000Z" });
    seedNote("a3", UANNA, ANNA, { jobNo: "A3", read: true, createdAt: "2026-03-01T00:00:00.000Z" });
    seedNote("b1", UBOB, BOB, { jobNo: "B1" });
    await openCenter(ANNA);
    expect(screen.getAllByText("2 unread").length).toBe(2);
    click(screen.getByRole("button", { name: "Mark all read" }));
    await waitFor(() => expect(screen.getAllByText("0 unread").length).toBe(2));
    expect(state.data["notifications/a1"].read).toBe(true);
    expect(state.data["notifications/a2"].read).toBe(true);
    expect(state.data["notifications/a3"].read).toBe(true);
    expect(state.data["notifications/b1"].read).toBe(false); // someone else's alert is untouched
    // already-read alerts are not written again
    expect(state.writes.filter((w) => w.path === "notifications/a3")).toEqual([]);
    expect(screen.queryAllByText("New").length).toBe(0);
  });

  test("'Mark all read' with nothing unread is harmless", async () => {
    seedNote("a1", UANNA, ANNA, { read: true });
    await openCenter(ANNA);
    click(screen.getByRole("button", { name: "Mark all read" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(state.writes.filter((w) => w.path.startsWith("notifications/"))).toEqual([]);
  });

  test("switching between Draft workspace and Revision center keeps the typed form", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "KEEP-1" });
    click(screen.getByRole("button", { name: "Revision center" }));
    await screen.findByText("Notifications");
    click(screen.getByRole("button", { name: "Draft workspace" }));
    await screen.findByText("HOUSE B/L");
    // The editor stays mounted (only hidden) while the alerts are shown, so nothing typed is lost.
    expect(val("JobNo")).toBe("KEEP-1");
  });
});

// ================================================================ suggestions
describe("suggestions (lane = this person + consignor + consignee)", () => {
  const ACME = "ACME EXPORTS";
  const GLOBEX = "GLOBEX LLC";
  beforeEach(() => {
    addPerson(ANNA);
    addPerson(BOB);
  });

  const laneDoc = (uid, consignor, consignee, fields) => {
    const id = laneIdFor(consignor, consignee);
    state.data[`users/${uid}/lanes/${id}`] = {
      fields: Object.fromEntries(
        Object.entries(fields).map(([name, vals]) => [
          name,
          Object.fromEntries(vals.map((v, i) => [valueKey(v), { v, n: 10 - i, j: "seed", at: "2026-01-01T00:00:00.000Z" }])),
        ])
      ),
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    return id;
  };
  // A field's suggestions are a listbox "Suggestions for <label>" that exists only while that field has
  // focus and has something to offer. options() = the first line of each option, or null (no listbox).
  const options = (label) => {
    const lb = screen.queryByRole("listbox", { name: `Suggestions for ${label}` });
    return lb ? within(lb).getAllByRole("option").map((o) => o.querySelector("span").textContent) : null;
  };
  const focusOn = (key) => click(fieldEl(key));
  const PORTS = "Port of Loading";
  const laneReads = (spy) => spy.mock.calls.map((c) => c[0].path).filter((p) => p.includes("/lanes/"));

  test("with Consignor + Consignee filled and a lane for that exact pair, the Port of Loading options appear", async () => {
    laneDoc(UANNA, ACME, GLOBEX, { PortOfLoading: ["Jebel Ali", "Nhava Sheva"], VesselVoyage: ["MSC ROSE V.22"] });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    expect(options(PORTS)).toBeNull();
    fill({ Consignor: ACME, Consignee: GLOBEX });
    await waitFor(() => expect(options(PORTS)).toEqual(["Jebel Ali", "Nhava Sheva"]), { timeout: 2000 });
    // the list belongs to the focused field: it is gone when another field has the focus
    focusOn("VesselVoyage");
    expect(options(PORTS)).toBeNull();
    expect(options("Vessel & Voyage No.")).toEqual(["MSC ROSE V.22"]);
    // fields with nothing stored get no list
    focusOn("Route");
    expect(options("Route/place of transhipment")).toBeNull();
    // tabbing out of the form hides every list
    act(() => fieldEl("Route").blur());
    expect(screen.queryAllByRole("listbox", { name: /Suggestions for/ })).toEqual([]);
  });

  test("choosing a suggestion (mousedown on the option) fills the field and closes the list", async () => {
    laneDoc(UANNA, ACME, GLOBEX, { PortOfLoading: ["Jebel Ali", "Nhava Sheva"] });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    fill({ Consignor: ACME, Consignee: GLOBEX });
    await waitFor(() => expect(options(PORTS)).toEqual(["Jebel Ali", "Nhava Sheva"]), { timeout: 2000 });
    const lb = screen.getByRole("listbox", { name: "Suggestions for Port of Loading" });
    fireEvent.mouseDown(within(lb).getByRole("option", { name: /Nhava Sheva/ }));
    expect(val("PortOfLoading")).toBe("Nhava Sheva");
    // nothing left that contains what is now typed: the list closes
    expect(options(PORTS)).toBeNull();
  });

  test("typing narrows the offered values to the ones containing the typed text", async () => {
    laneDoc(UANNA, ACME, GLOBEX, { PortOfLoading: ["Jebel Ali", "Nhava Sheva", "Mundra"] });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    fill({ Consignor: ACME, Consignee: GLOBEX });
    await waitFor(() => expect(options(PORTS)).toHaveLength(3), { timeout: 2000 });
    fill({ PortOfLoading: "sheva" });
    expect(options(PORTS)).toEqual(["Nhava Sheva"]);
    fill({ PortOfLoading: "zzz" });
    expect(options(PORTS)).toBeNull();
  });

  test("Consignor and Consignee are suggested from the person's own address book (and nobody else's)", async () => {
    state.data[`users/${UANNA}/parties/p1`] = { key: "acme exports", name: "ACME EXPORTS", text: "ACME EXPORTS\nMarine Drive\nMumbai", n: 3, j: "x" };
    state.data[`users/${UBOB}/parties/p2`] = { key: "acme secret", name: "ACME SECRET", text: "ACME SECRET\nBob street", n: 9, j: "y" };
    await openStaff(ANNA);
    focusOn("Consignor");
    fill({ Consignor: "ac" });
    await waitFor(() => expect(options("Consignor")).toEqual(["ACME EXPORTS"]));
    expect(document.body.textContent).not.toMatch(/ACME SECRET/);
    fireEvent.mouseDown(screen.getByRole("option", { name: /ACME EXPORTS/ }));
    expect(val("Consignor")).toBe("ACME EXPORTS\nMarine Drive\nMumbai");
  });

  test("suggestions are ordered most-used first", async () => {
    const id = laneIdFor(ACME, GLOBEX);
    state.data[`users/${UANNA}/lanes/${id}`] = {
      fields: {
        PortOfLoading: {
          rare: { v: "Rare Port", n: 1, j: "a", at: "2026-01-01T00:00:00.000Z" },
          often: { v: "Often Port", n: 9, j: "b", at: "2026-01-01T00:00:00.000Z" },
        },
      },
    };
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    fill({ Consignor: ACME, Consignee: GLOBEX });
    await waitFor(() => expect(options(PORTS)).toEqual(["Often Port", "Rare Port"]), { timeout: 2000 });
  });

  test("the pair matches on the party NAME (first line), ignoring case, punctuation and the address lines", async () => {
    laneDoc(UANNA, ACME, GLOBEX, { PortOfLoading: ["Jebel Ali"] });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    fill({ Consignor: "  acme   exports. ", Consignee: "Globex LLC\n12 Some Street\nDubai" });
    await waitFor(() => expect(options(PORTS)).toEqual(["Jebel Ali"]), { timeout: 2000 });
  });

  test("changing the Consignee to a different customer removes the suggestions at once", async () => {
    laneDoc(UANNA, ACME, GLOBEX, { PortOfLoading: ["Jebel Ali"] });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    fill({ Consignor: ACME, Consignee: GLOBEX });
    await waitFor(() => expect(options(PORTS)).toEqual(["Jebel Ali"]), { timeout: 2000 });
    fill({ Consignee: "INITECH CORP" });
    expect(options(PORTS)).toBeNull(); // synchronously: not after a delay
    await new Promise((r) => setTimeout(r, 600));
    expect(options(PORTS)).toBeNull();
  });

  test("changing the Consignor to a different customer removes the suggestions at once", async () => {
    laneDoc(UANNA, ACME, GLOBEX, { PortOfLoading: ["Jebel Ali"] });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    fill({ Consignor: ACME, Consignee: GLOBEX });
    await waitFor(() => expect(options(PORTS)).toEqual(["Jebel Ali"]), { timeout: 2000 });
    fill({ Consignor: "OTHER EXPORTS" });
    expect(options(PORTS)).toBeNull();
  });

  test("changing to a pair that has its own lane shows THAT lane only", async () => {
    laneDoc(UANNA, ACME, GLOBEX, { PortOfLoading: ["Jebel Ali"] });
    laneDoc(UANNA, ACME, "INITECH CORP", { PortOfLoading: ["Singapore"] });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    fill({ Consignor: ACME, Consignee: GLOBEX });
    await waitFor(() => expect(options(PORTS)).toEqual(["Jebel Ali"]), { timeout: 2000 });
    fill({ Consignee: "INITECH CORP" });
    expect(options(PORTS)).toBeNull();
    await waitFor(() => expect(options(PORTS)).toEqual(["Singapore"]), { timeout: 2000 });
    expect(options(PORTS)).not.toContain("Jebel Ali");
  });

  test("clearing the Consignee removes the suggestions", async () => {
    laneDoc(UANNA, ACME, GLOBEX, { PortOfLoading: ["Jebel Ali"] });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    fill({ Consignor: ACME, Consignee: GLOBEX });
    await waitFor(() => expect(options(PORTS)).toEqual(["Jebel Ali"]), { timeout: 2000 });
    fill({ Consignee: "" });
    expect(options(PORTS)).toBeNull();
  });

  test("another staff member's lane for the same pair never appears", async () => {
    laneDoc(UBOB, ACME, GLOBEX, { PortOfLoading: ["BOBS SECRET PORT"], DeliveryAgent: ["BOB AGENT"] });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    const getDocSpy = jest.spyOn(fake.firestore, "getDoc");
    fill({ Consignor: ACME, Consignee: GLOBEX });
    await new Promise((r) => setTimeout(r, 700));
    expect(options(PORTS)).toBeNull();
    expect(document.body.innerHTML).not.toMatch(/BOBS SECRET PORT|BOB AGENT/);
    // the app only ever asked for ITS OWN lane path
    const reads = laneReads(getDocSpy);
    expect(reads.length).toBe(1);
    reads.forEach((p) => expect(p.startsWith(`users/${UANNA}/lanes/`)).toBe(true));
    expect(reads.some((p) => p.includes(UBOB))).toBe(false);
  });

  test("a lane of the same person for ANOTHER pair never appears", async () => {
    laneDoc(UANNA, ACME, "INITECH CORP", { PortOfLoading: ["WRONG PAIR PORT"] });
    laneDoc(UANNA, "OTHER EXPORTS", GLOBEX, { PortOfLoading: ["WRONG PAIR 2"] });
    laneDoc(UANNA, GLOBEX, ACME, { PortOfLoading: ["REVERSED PAIR PORT"] }); // consignor/consignee swapped
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    fill({ Consignor: ACME, Consignee: GLOBEX });
    await new Promise((r) => setTimeout(r, 700));
    expect(options(PORTS)).toBeNull();
    expect(document.body.innerHTML).not.toMatch(/WRONG PAIR|REVERSED PAIR/);
  });

  test("no suggestion with only the Consignor, only the Consignee, or a blank party, and nothing is read", async () => {
    laneDoc(UANNA, ACME, GLOBEX, { PortOfLoading: ["Jebel Ali"] });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    const getDocSpy = jest.spyOn(fake.firestore, "getDoc");
    fill({ Consignor: ACME });
    await new Promise((r) => setTimeout(r, 600));
    expect(options(PORTS)).toBeNull();
    fill({ Consignor: "", Consignee: GLOBEX });
    await new Promise((r) => setTimeout(r, 600));
    expect(options(PORTS)).toBeNull();
    fill({ Consignor: "***", Consignee: GLOBEX }); // no letters or digits: not a party
    await new Promise((r) => setTimeout(r, 600));
    expect(options(PORTS)).toBeNull();
    expect(laneReads(getDocSpy)).toEqual([]);
  });

  test("while typing, lane lookups are debounced (one read for the final pair)", async () => {
    laneDoc(UANNA, ACME, GLOBEX, { PortOfLoading: ["Jebel Ali"] });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    const getDocSpy = jest.spyOn(fake.firestore, "getDoc");
    fill({ Consignor: "A" });
    fill({ Consignee: "G" });
    fill({ Consignor: "AC" });
    fill({ Consignee: "GL" });
    fill({ Consignor: ACME, Consignee: GLOBEX });
    await waitFor(() => expect(options(PORTS)).toEqual(["Jebel Ali"]), { timeout: 2000 });
    expect(laneReads(getDocSpy).length).toBe(1);
  });

  test("suggestions come back after loading a saved B/L of that pair", async () => {
    laneDoc(UANNA, ACME, GLOBEX, { PortOfLoading: ["Jebel Ali"] });
    seedJob(ANNA, "SG-1", { Consignor: ACME, Consignee: GLOBEX });
    await openStaff(ANNA);
    focusOn("PortOfLoading");
    await expectToast(FETCHED, () => search("SG-1"));
    focusOn("PortOfLoading"); // clicking Search moved the focus away
    await waitFor(() => expect(options(PORTS)).toEqual(["Jebel Ali"]), { timeout: 2000 });
    // loading a B/L of an unrelated pair drops them
    seedJob(ANNA, "SG-2", { Consignor: "ZETA", Consignee: "OMEGA" });
    await expectToast(FETCHED, () => search("SG-2"));
    focusOn("PortOfLoading");
    expect(options(PORTS)).toBeNull();
  });

  test("saving records the lane for the owner only (and the address book entries)", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "L-1", Consignor: ACME, Consignee: GLOBEX, PortOfLoading: "Jebel Ali", VesselVoyage: "MSC ROSE", NotifyParty: "NOTIFY INC" });
    await expectToast(SAVED, () => clickSave());
    const laneId = laneIdFor(ACME, GLOBEX);
    const path = `users/${UANNA}/lanes/${laneId}`;
    await waitFor(() => expect(state.data[path]).toBeTruthy());
    const lane = state.data[path];
    expect(lane.fields.PortOfLoading[valueKey("Jebel Ali")]).toMatchObject({ v: "Jebel Ali", n: 1, j: `${UANNA}__L-1` });
    expect(lane.fields.VesselVoyage[valueKey("MSC ROSE")]).toMatchObject({ v: "MSC ROSE", n: 1 });
    expect(lane.fields.NotifyParty[valueKey("NOTIFY INC")].v).toBe("NOTIFY INC");
    // no lane or party document anywhere else
    const lanePaths = Object.keys(state.data).filter((p) => p.includes("/lanes/"));
    expect(lanePaths).toEqual([path]);
    Object.keys(state.data)
      .filter((p) => p.includes("/lanes/") || p.includes("/parties/"))
      .forEach((p) => expect(p.startsWith(`users/${UANNA}/`)).toBe(true));
    await waitFor(() => expect(Object.keys(state.data).filter((p) => p.startsWith(`users/${UANNA}/parties/`)).length).toBe(2));
    expect(Object.keys(state.data).filter((p) => p.startsWith(`users/${UBOB}/`))).toEqual([]);
  });

  test("after saving, the person's new values are offered for the same pair straight away", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "L-2", Consignor: ACME, Consignee: GLOBEX, PortOfLoading: "Jebel Ali" });
    await expectToast(SAVED, () => clickSave());
    // a value that is exactly what is typed is not offered again, so empty the box to see the history
    fill({ PortOfLoading: "" });
    focusOn("PortOfLoading");
    await waitFor(() => expect(options(PORTS)).toEqual(["Jebel Ali"]), { timeout: 2000 });
  });

  test("a value is counted once per job, and once more for a second job", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "L-3", Consignor: ACME, Consignee: GLOBEX, PortOfLoading: "Jebel Ali" });
    await expectToast(SAVED, () => clickSave());
    const path = `users/${UANNA}/lanes/${laneIdFor(ACME, GLOBEX)}`;
    const n = () => state.data[path].fields.PortOfLoading[valueKey("Jebel Ali")].n;
    await waitFor(() => expect(state.data[path]).toBeTruthy());
    expect(n()).toBe(1);
    await expectToast(SAVED, () => clickSave()); // same job saved again
    await waitFor(() => expect(state.writes.filter((w) => w.path === path).length).toBe(2));
    expect(n()).toBe(1);
    fill({ JobNo: "L-4" }); // a second job
    await expectToast(SAVED, () => clickSave());
    await waitFor(() => expect(n()).toBe(2));
  });

  test("two staff members saving the same pair keep separate lanes", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "L-5", Consignor: ACME, Consignee: GLOBEX, PortOfLoading: "ANNAS PORT" });
    await expectToast(SAVED, () => clickSave());
    await waitFor(() => expect(state.data[`users/${UANNA}/lanes/${laneIdFor(ACME, GLOBEX)}`]).toBeTruthy());
    await logoutAndSignInAs(BOB);
    fill({ JobNo: "L-5", Consignor: ACME, Consignee: GLOBEX });
    focusOn("PortOfLoading");
    // Bob sees nothing of Anna's history
    await new Promise((r) => setTimeout(r, 600));
    expect(options(PORTS)).toBeNull();
    fill({ PortOfLoading: "BOBS PORT" });
    await expectToast(SAVED, () => clickSave());
    await waitFor(() => expect(state.data[`users/${UBOB}/lanes/${laneIdFor(ACME, GLOBEX)}`]).toBeTruthy());
    expect(Object.keys(state.data[`users/${UANNA}/lanes/${laneIdFor(ACME, GLOBEX)}`].fields.PortOfLoading)).toEqual([valueKey("ANNAS PORT")]);
    expect(Object.keys(state.data[`users/${UBOB}/lanes/${laneIdFor(ACME, GLOBEX)}`].fields.PortOfLoading)).toEqual([valueKey("BOBS PORT")]);
  });

  test("a B/L without both parties saves fine and records no lane", async () => {
    await openStaff(ANNA);
    fill({ JobNo: "L-6", Consignor: ACME, PortOfLoading: "Pune" });
    await expectToast(SAVED, () => clickSave());
    await new Promise((r) => setTimeout(r, 100));
    expect(Object.keys(state.data).filter((p) => p.includes("/lanes/"))).toEqual([]);
    expect(jobDocs().length).toBe(1);
  });
});

// ================================================================== printing
// Printing is react-to-print (mocked at the top: it records opts.content() and opts.pageStyle).
describe("printing", () => {
  beforeEach(() => addPerson(ANNA));
  const printButton = () => screen.getByRole("button", { name: "Print" });

  test("Print on the B/L page hands only the B/L page (with the typed text) to the printer", async () => {
    await openStaff(ANNA);
    fill({ Consignor: "PRINT ME CO", Marks: "PRINT MARKS", MTDNo: "MTD-P" });
    click(printButton());
    expect(global.__printed.length).toBe(1);
    const { element, pageStyle } = global.__printed[0];
    expect(element.querySelector('[data-field="Consignor"]').textContent).toBe("PRINT ME CO");
    expect(element.querySelector('[data-field="Marks"]').textContent).toBe("PRINT MARKS");
    // nothing of the attached sheets, nothing interactive
    expect(element.querySelector('[data-field="attachedSheetMarks"]')).toBeNull();
    expect(element.querySelector("[data-overlay]")).toBeNull();
    expect(pageStyle).toMatch(/size: A4/);
    // the page that is printed is the one on screen
    expect(document.querySelector('[data-page="bl"]').contains(element)).toBe(true);
    // the screen is still alive
    expect(screen.getByText("HOUSE B/L")).toBeTruthy();
  });

  test("with the attached sheets showing, Print prints the attached sheets, not the B/L", async () => {
    await openStaff(ANNA);
    fill({ Consignor: "NOT IN SHEETS CO" });
    fireEvent.change(sheetBoxes().marks[0], { target: { value: "SHEET PRINT MARKS" } }); // also shows that tab
    click(screen.getByRole("tab", { name: /Attached sheets/ }));
    click(printButton());
    expect(global.__printed.length).toBe(1);
    const { element } = global.__printed[0];
    expect(element.querySelector('[data-field="attachedSheetMarks"]').textContent).toBe("SHEET PRINT MARKS");
    expect(element.textContent).not.toMatch(/NOT IN SHEETS CO/);
    expect(element.querySelector("[data-overlay]")).toBeNull();
    expect(document.querySelector('[data-page="attached"]').contains(element)).toBe(true);
  });

  test("switching back to the B/L page prints the B/L again", async () => {
    await openStaff(ANNA);
    click(screen.getByRole("tab", { name: /Attached sheets/ }));
    click(screen.getByRole("tab", { name: "B/L page" }));
    click(printButton());
    expect(document.querySelector('[data-page="bl"]').contains(global.__printed[0].element)).toBe(true);
  });

  test("printing an empty form does not crash", async () => {
    await openStaff(ANNA);
    click(printButton());
    expect(global.__printed.length).toBe(1);
    expect(screen.getByText("HOUSE B/L")).toBeTruthy();
  });

  test("Hide/Show toggles the form background and the preview keeps the typed text", async () => {
    await openStaff(ANNA);
    fill({ Consignor: "VISIBLE CO" });
    const bg = () => document.querySelector('[data-page="bl"] img[alt="Form background"]');
    expect(bg().hidden).toBe(false);
    click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.getByRole("button", { name: "Show" })).toBeTruthy();
    expect(bg().hidden).toBe(true);
    expect(document.querySelector('[data-page="bl"] [data-field="Consignor"]').textContent).toBe("VISIBLE CO");
    click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByRole("button", { name: "Hide" })).toBeTruthy();
    expect(bg().hidden).toBe(false);
  });
});
