/*
 * UI tests for the ADMIN screen (/admin), driven through the real <App/> with the
 * in-memory Firebase fake (src/testHelpers/fakeFirebase.js). Server-side permissions
 * are NOT what is tested here (see rules-tests/); this checks what the screen shows,
 * what it asks for and, above all, what it writes: the admin screen must never write
 * B/L content, only the workflow keys.
 */
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "react-toastify";

jest.mock("firebase/firestore", () => require("../../testHelpers/fakeFirebase").firestore);
jest.mock("firebase/auth", () => require("../../testHelpers/fakeFirebase").auth);
jest.mock("../../services/firebase", () => require("../../testHelpers/fakeFirebase").services);
jest.mock("../../utils/image", () => ({ compressImage: jest.fn() }));
// No printing happens on the admin screen; keep any print/iframe path inert.
jest.mock("react-to-print", () => ({
  __esModule: true,
  useReactToPrint: () => jest.fn(),
  default: () => null,
}));

const fake = require("../../testHelpers/fakeFirebase");
const { state, uidOf } = fake;
const { compressImage } = require("../../utils/image");
const jobsService = require("../../services/jobs");
const App = require("../../App").default;
const { ComponentToPrint } = require("../../components/ComponentToPrint/ComponentToPrint");
const { AttachedSheet } = require("../../components/AttachedSheet/AttachedSheet");

// jsdom (Jest 27) has no window.crypto; the temporary-password generator needs it.
if (!window.crypto || !window.crypto.getRandomValues) {
  Object.defineProperty(window, "crypto", { value: require("crypto").webcrypto, configurable: true });
}

// ------------------------------------------------------------------ fixtures
const ADMIN_EMAIL = "admin@bd.test";
const ADMIN_UID = uidOf(ADMIN_EMAIL);
const ALLOWED_ADMIN_KEYS = [
  "sign",
  "signedBy",
  "signedAt",
  "status",
  "approvedBy",
  "approvedAt",
  "revisionComment",
  "revisionAssignedTo",
  "ownerUid",
  "ownerEmail",
  "updatedAt",
];
const clone = (o) => JSON.parse(JSON.stringify(o));
const sorted = (a) => [...a].sort();

const person = (email, o = {}) => {
  const uid = uidOf(email);
  state.users[email] = { password: "Secret#123", uid };
  state.data[`users/${uid}`] = {
    email,
    role: "user",
    active: true,
    mustChangePassword: false,
    createdBy: ADMIN_UID,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...o,
  };
  return uid;
};

const job = (ownerEmail, jobNo, o = {}) => {
  const ownerUid = uidOf(ownerEmail);
  const id = `${ownerUid}__${String(jobNo).replace(/\//g, "%2F")}`;
  state.data[`bldraft/${id}`] = {
    JobNo: jobNo,
    jobKey: String(jobNo).trim().toLowerCase(),
    Consignor: `Consignor of ${jobNo}`,
    Consignee: `Consignee of ${jobNo}`,
    NotifyParty: `Notify of ${jobNo}`,
    MTDNo: `MTD-${jobNo}`,
    ShipmentRef: `SHIP-${jobNo}`,
    PlaceOfAcceptance: "Mumbai",
    PortOfLoading: "Nhava Sheva",
    PortOfDischarge: "Hamburg",
    VesselVoyage: "MV Horizon 09",
    ContainerNo: "CMAU 612345-7",
    Marks: "MARKS",
    Description: "Machinery",
    GrossWeight: "100 KG",
    attachedSheets: [{ id: 1, marks: "M", description: "D" }],
    typeText: "bl",
    showSignature: true,
    showStamp: true,
    sign: "false",
    status: "pending",
    ownerUid,
    ownerEmail,
    lastEdited: ownerEmail,
    createdAt: "2026-02-01T00:00:00.000Z",
    updatedAt: "2026-02-02T00:00:00.000Z",
    ...o,
  };
  return id;
};

const TEMPLATE = "data:image/jpeg;base64,TEMPLATEIMAGE";
const SIGNATURE = "data:image/png;base64,SIGNATUREIMAGE";

async function openAdmin(path = "/admin") {
  state.currentUser = { uid: ADMIN_UID, email: ADMIN_EMAIL };
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );
  await screen.findByText("BlueDiamond Control Center");
}

const goTo = (label) => userEvent.click(screen.getByRole("button", { name: label }));
const openQueue = async () => {
  await openAdmin();
  goTo("Approval queue");
};

const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

const tables = () => screen.getAllByRole("table");
const dataRows = (i) =>
  Array.from(tables()[i].querySelectorAll("tbody tr")).filter((r) => r.children.length > 1);
const jobNos = (i) => dataRows(i).map((r) => r.children[0].textContent);
const rowFor = (jobNo, i = 0) => dataRows(i).find((r) => r.children[0].textContent === jobNo);
const tile = (label) => Number(screen.getByText(label, { selector: "p" }).nextElementSibling.textContent);
const pageLabels = () => screen.getAllByText(/^Page \d+ of \d+$/).map((e) => e.textContent);
const pagerButton = (name, which) => screen.getAllByRole("button", { name })[which];
const rowsSelects = () =>
  screen
    .getAllByRole("combobox")
    .filter((s) => Array.from(s.options).map((o) => o.value).join() === "10,20,30,50");
const searchBox = () => screen.getByPlaceholderText("Enter job number");
const optionTexts = (select) => Array.from(select.options).map((o) => o.textContent);
const modalOf = (heading) => screen.getByText(heading).closest("div.fixed");
const revisionSelect = () => screen.getByRole("combobox", { name: /Select active user/ });
const bldWrites = () => state.writes.filter((w) => w.path.startsWith("bldraft/"));
const notificationDocs = () =>
  Object.entries(state.data).filter(([p]) => p.startsWith("notifications/")).map(([p, d]) => ({ path: p, ...d }));
const userRow = (email) => screen.getByText(email, { selector: "td" }).closest("tr");

let realConsoleError;
beforeEach(() => {
  fake.reset();
  compressImage.mockReset();
  realConsoleError = console.error;
  jest.spyOn(console, "error").mockImplementation((...args) => {
    const msg = String(args[0]);
    if (/not wrapped in act|ReactDOM.render is no longer|not configured to support act/.test(msg)) return;
    realConsoleError(...args);
  });
  person(ADMIN_EMAIL, { role: "admin" });
});

afterEach(() => {
  // Universal invariant: whatever a test did, the admin screen never wrote B/L content.
  const offending = bldWrites().flatMap((w) =>
    Object.keys(w.data)
      .filter((k) => !ALLOWED_ADMIN_KEYS.includes(k))
      .map((k) => `${w.path}:${k}`)
  );
  expect(offending).toEqual([]);
  toast.dismiss();
  jest.restoreAllMocks();
});

// ======================================================================= access
describe("access to /admin", () => {
  test("an admin sees the dashboard with the three sections", async () => {
    await openAdmin();
    expect(screen.getByRole("heading", { name: "Document setup" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approval queue" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "User management" })).toBeTruthy();
    expect(screen.getByText(`${ADMIN_EMAIL}`, { exact: false })).toBeTruthy();
  });

  test("a staff member who opens /admin is told they are not authorised", async () => {
    person("anna@bd.test");
    job("bob@bd.test", "J1");
    state.currentUser = { uid: uidOf("anna@bd.test"), email: "anna@bd.test" };
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <App />
      </MemoryRouter>
    );
    await screen.findByText(/not authorized/i);
    expect(screen.queryByText("BlueDiamond Control Center")).toBeNull();
    expect(screen.queryByText("J1")).toBeNull();
  });

  test("a staff member who opens /admin does not start the admin-only listeners (all B/Ls, all users)", async () => {
    person("anna@bd.test");
    job("bob@bd.test", "J1");
    state.currentUser = { uid: uidOf("anna@bd.test"), email: "anna@bd.test" };
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <App />
      </MemoryRouter>
    );
    await screen.findByText(/not authorized/i);
    await settle();
    const targets = Array.from(state.listeners.values()).map((l) => l.target);
    // Not allowed by the rules for staff, so asking is pointless noise and leaks intent.
    expect(targets.filter((t) => t.path === "bldraft")).toEqual([]);
    expect(targets.filter((t) => t.type === "collection" && t.path === "users")).toEqual([]);
  });

  test("while the profile is still loading the admin does not see 'not authorized'", async () => {
    state.holdSnapshots = true; // the profile snapshot is delayed
    state.currentUser = { uid: ADMIN_UID, email: ADMIN_EMAIL };
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <App />
      </MemoryRouter>
    );
    await settle(40);
    expect(screen.queryByText(/not authorized/i)).toBeNull();
    act(() => fake.releaseSnapshots());
    await screen.findByText("BlueDiamond Control Center");
  });

  test("Logout signs the admin out and returns to the sign-in page", async () => {
    await openAdmin();
    userEvent.click(screen.getByRole("button", { name: "Logout" }));
    await screen.findByRole("heading", { name: "Sign in" });
    expect(state.currentUser).toBeNull();
  });
});

// ============================================================ sections / menu
describe("sections and navigation", () => {
  test("starts on Document setup and switches between the three sections", async () => {
    await openAdmin();
    expect(screen.getByRole("heading", { name: "Document setup" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Approval queue" })).toBeNull();

    goTo("Approval queue");
    expect(screen.getByRole("heading", { name: "Approval queue" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Approved jobs" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Document setup" })).toBeNull();

    goTo("User management");
    expect(screen.getByRole("heading", { name: "User management" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Add user" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Approved jobs" })).toBeNull();

    goTo("Document setup");
    expect(screen.getByRole("heading", { name: "Document setup" })).toBeTruthy();
  });

  test("the active section's button is highlighted, the others are not", async () => {
    await openAdmin();
    const setup = screen.getByRole("button", { name: "Document setup" });
    const queue = screen.getByRole("button", { name: "Approval queue" });
    expect(setup.className).toMatch(/bg-blue-600/);
    expect(queue.className).not.toMatch(/bg-amber-500/);
    goTo("Approval queue");
    expect(queue.className).toMatch(/bg-amber-500/);
    expect(setup.className).not.toMatch(/bg-blue-600/);
  });

  test("the mobile menu toggle collapses and expands the navigation", async () => {
    await openAdmin();
    const nav = screen.getByRole("navigation");
    expect(nav.classList.contains("flex")).toBe(true);
    userEvent.click(screen.getByRole("button", { name: "Collapse menu" }));
    expect(nav.classList.contains("hidden")).toBe(true);
    expect(nav.classList.contains("flex")).toBe(false);
    expect(screen.getByText("Menu")).toBeTruthy();
    userEvent.click(screen.getByRole("button", { name: "Expand menu" }));
    expect(nav.classList.contains("flex")).toBe(true);
    expect(nav.classList.contains("hidden")).toBe(false);
    expect(screen.getByText("Close")).toBeTruthy();
  });

  test("the header counts every pending B/L (not only the filtered ones)", async () => {
    job("anna@bd.test", "J1");
    job("bob@bd.test", "J2");
    job("bob@bd.test", "J3", { sign: "true", status: "approved" });
    await openAdmin();
    await screen.findByText("2 pending");
  });
});

// ============================================================ approval queue
describe("approval queue: listing", () => {
  beforeEach(() => {
    person("anna@bd.test");
    person("bob@bd.test");
    person("carl@bd.test");
  });

  test("lists pending and approved B/Ls of several staff owners in the right tables", async () => {
    job("anna@bd.test", "J-100", { Consignor: "ACME EXPORTS" });
    job("bob@bd.test", "J-200", { Consignor: "GLOBEX" });
    job("carl@bd.test", "J-300", { sign: false }); // legacy boolean
    job("anna@bd.test", "J-400", { sign: "true", status: "approved", approvedBy: "admin@bd.test", approvedAt: "2026-03-01T10:00:00.000Z" });
    job("bob@bd.test", "J-500", { sign: true, status: "approved", approvedBy: "admin@bd.test", approvedAt: "2026-03-02T10:00:00.000Z" }); // legacy boolean
    await openQueue();
    await screen.findByText("J-100");
    expect(sorted(jobNos(0))).toEqual(["J-100", "J-200", "J-300"]);
    expect(sorted(jobNos(1))).toEqual(["J-400", "J-500"]);
    // Updated-by column shows who last edited
    expect(within(rowFor("J-200")).getByText("bob@bd.test")).toBeTruthy();
    expect(within(rowFor("J-100")).getByText("ACME EXPORTS")).toBeTruthy();
    // Approved table: who approved
    expect(within(rowFor("J-400", 1)).getByText("admin@bd.test")).toBeTruthy();
  });

  test("a B/L that is neither pending nor approved never appears and an approved legacy one without approval data still lists", async () => {
    job("anna@bd.test", "J-OLD", { sign: true, status: undefined, approvedBy: undefined, approvedAt: undefined });
    delete state.data[`bldraft/${uidOf("anna@bd.test")}__J-OLD`].status;
    delete state.data[`bldraft/${uidOf("anna@bd.test")}__J-OLD`].approvedBy;
    delete state.data[`bldraft/${uidOf("anna@bd.test")}__J-OLD`].approvedAt;
    await openQueue();
    await screen.findByText("J-OLD");
    expect(jobNos(1)).toEqual(["J-OLD"]);
    // falls back to the last editor, and a dash when there is no approval date
    expect(within(rowFor("J-OLD", 1)).getByText("anna@bd.test")).toBeTruthy();
    expect(within(rowFor("J-OLD", 1)).getByText("—")).toBeTruthy();
  });

  test("stat tiles show Pending / Approved / Visible", async () => {
    job("anna@bd.test", "J1");
    job("bob@bd.test", "J2");
    job("carl@bd.test", "J3", { sign: "true", status: "approved" });
    await openQueue();
    await screen.findByText("J1");
    expect(tile("Pending")).toBe(2);
    expect(tile("Approved")).toBe(1);
    expect(tile("Visible")).toBe(3);
  });

  test("status chips: Pending for pending or legacy (no status), Revision for revision_requested", async () => {
    job("anna@bd.test", "J-P", { status: "pending" });
    job("bob@bd.test", "J-R", { status: "revision_requested", revisionComment: "fix it" });
    job("carl@bd.test", "J-L");
    delete state.data[`bldraft/${uidOf("carl@bd.test")}__J-L`].status;
    await openQueue();
    await screen.findByText("J-P");
    expect(within(rowFor("J-P")).getByText("Pending")).toBeTruthy();
    expect(within(rowFor("J-R")).getByText("Revision")).toBeTruthy();
    expect(within(rowFor("J-L")).getByText("Pending")).toBeTruthy();
  });

  test("empty states", async () => {
    await openQueue();
    expect(await screen.findByText("No jobs waiting for review")).toBeTruthy();
    expect(screen.getByText("No approved jobs yet")).toBeTruthy();
    expect(tile("Pending")).toBe(0);
  });

  test("two staff members with the same Job No both get a row and nothing is dropped (unique React keys)", async () => {
    job("anna@bd.test", "J1", { Consignor: "ANNA CO" });
    job("bob@bd.test", "J1", { Consignor: "BOB CO" });
    await openQueue();
    await screen.findAllByText("J1");
    const keyWarnings = console.error.mock.calls.filter((c) => /same key/.test(String(c[0])));
    expect(keyWarnings).toEqual([]); // rows are keyed by JobNo, not by the unique document id
    expect(dataRows(0).length).toBe(2);
    userEvent.click(within(dataRows(0)[0]).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(dataRows(1).length).toBe(1));
    expect(dataRows(0).length).toBe(1);
    expect(tile("Pending")).toBe(1);
    expect(tile("Approved")).toBe(1);
  });
});

describe("approval queue: paging", () => {
  const seed = (n, prefix = "P", extra = {}) =>
    Array.from({ length: n }, (_, i) => job("anna@bd.test", `${prefix}${String(i + 1).padStart(2, "0")}`, extra));
  beforeEach(() => person("anna@bd.test"));

  test("10 rows per page by default with Previous / Next and a page indicator", async () => {
    seed(25);
    await openQueue();
    await screen.findByText("P01");
    expect(jobNos(0)).toHaveLength(10);
    expect(jobNos(0)[0]).toBe("P01");
    expect(pageLabels()[0]).toBe("Page 1 of 3");
    expect(pagerButton("Previous", 0).disabled).toBe(true);
    expect(pagerButton("Next", 0).disabled).toBe(false);

    userEvent.click(pagerButton("Next", 0));
    expect(jobNos(0)[0]).toBe("P11");
    expect(pageLabels()[0]).toBe("Page 2 of 3");
    userEvent.click(pagerButton("Next", 0));
    expect(jobNos(0)).toEqual(["P21", "P22", "P23", "P24", "P25"]);
    expect(pageLabels()[0]).toBe("Page 3 of 3");
    expect(pagerButton("Next", 0).disabled).toBe(true);
    userEvent.click(pagerButton("Previous", 0));
    expect(pageLabels()[0]).toBe("Page 2 of 3");
    expect(tile("Visible")).toBe(10);
  });

  test("the Rows selector offers 10/20/30/50, resets to page 1 and changes the page count", async () => {
    seed(25);
    await openQueue();
    await screen.findByText("P01");
    expect(rowsSelects()).toHaveLength(2); // one in the queue, one above the approved table
    userEvent.click(pagerButton("Next", 0));
    userEvent.click(pagerButton("Next", 0));
    expect(pageLabels()[0]).toBe("Page 3 of 3");

    userEvent.selectOptions(rowsSelects()[0], "20");
    expect(pageLabels()[0]).toBe("Page 1 of 2");
    expect(jobNos(0)).toHaveLength(20);
    expect(rowsSelects()[1].value).toBe("20"); // both selectors share the value
    userEvent.selectOptions(rowsSelects()[1], "30");
    expect(pageLabels()[0]).toBe("Page 1 of 1");
    expect(jobNos(0)).toHaveLength(25);
    userEvent.selectOptions(rowsSelects()[0], "50");
    expect(jobNos(0)).toHaveLength(25);
    expect(pagerButton("Next", 0).disabled).toBe(true);
  });

  test("the approved table pages independently of the pending one", async () => {
    seed(12, "A", { sign: "true", status: "approved" });
    seed(3, "P");
    await openQueue();
    await screen.findByText("P01");
    expect(pageLabels()).toEqual(["Page 1 of 1", "Page 1 of 2"]);
    expect(jobNos(1)).toHaveLength(10);
    userEvent.click(pagerButton("Next", 1));
    expect(jobNos(1)).toEqual(["A11", "A12"]);
    expect(pageLabels()).toEqual(["Page 1 of 1", "Page 2 of 2"]);
    expect(jobNos(0)).toEqual(["P01", "P02", "P03"]);
    expect(pagerButton("Next", 1).disabled).toBe(true);
  });

  test("after approving the only row on the last page the view falls back to a page that exists", async () => {
    seed(11);
    await openQueue();
    await screen.findByText("P01");
    userEvent.click(pagerButton("Next", 0));
    expect(jobNos(0)).toEqual(["P11"]);
    userEvent.click(within(rowFor("P11")).getByRole("button", { name: "Approve" }));
    await screen.findByText("Job P11 approved successfully");
    // 10 jobs are still pending: the table must not claim there are none
    expect(tile("Pending")).toBe(10);
    expect(pageLabels()[0]).toBe("Page 1 of 1");
    expect(jobNos(0)).toHaveLength(10);
  });

  test("typing a filter while on a later page jumps back to page 1 so matches are visible", async () => {
    seed(25);
    await openQueue();
    await screen.findByText("P01");
    userEvent.click(pagerButton("Next", 0));
    userEvent.click(pagerButton("Next", 0));
    userEvent.type(searchBox(), "P01");
    expect(tile("Pending")).toBe(1);
    expect(jobNos(0)).toEqual(["P01"]);
    expect(pageLabels()[0]).toBe("Page 1 of 1");
  });
});

describe("approval queue: search and filter", () => {
  beforeEach(() => {
    person("anna@bd.test");
    person("bob@bd.test");
    job("anna@bd.test", "J-100", { Consignor: "ACME EXPORTS" });
    job("bob@bd.test", "J-200", { Consignor: "Globex LLC" });
    job("bob@bd.test", "J-300", { Consignor: "acme trading" });
    job("anna@bd.test", "J-150", { Consignor: "ACME EXPORTS", sign: "true", status: "approved" });
    job("anna@bd.test", "K-900", { Consignor: "Initech", sign: "true", status: "approved" });
  });

  test("typing filters both tables live by Job No (case-insensitive, substring)", async () => {
    await openQueue();
    await screen.findByText("J-100");
    userEvent.type(searchBox(), "j-2");
    expect(jobNos(0)).toEqual(["J-200"]);
    expect(jobNos(1)).toEqual([]);
    expect(tile("Pending")).toBe(1);
    expect(tile("Approved")).toBe(0);
    expect(tile("Visible")).toBe(1);
    expect(screen.getByText("No approved jobs yet")).toBeTruthy();
  });

  test("typing filters by Consignor too", async () => {
    await openQueue();
    await screen.findByText("J-100");
    userEvent.type(searchBox(), "ACME");
    expect(sorted(jobNos(0))).toEqual(["J-100", "J-300"]);
    expect(jobNos(1)).toEqual(["J-150"]);
    expect(tile("Pending")).toBe(2);
    expect(tile("Approved")).toBe(1);
  });

  test("the header chip keeps counting every pending job while a filter is active", async () => {
    await openQueue();
    await screen.findByText("3 pending");
    userEvent.type(searchBox(), "J-2");
    expect(screen.getByText("3 pending")).toBeTruthy();
    expect(tile("Pending")).toBe(1);
  });

  test("Clear empties the box and shows everything again", async () => {
    await openQueue();
    await screen.findByText("J-100");
    userEvent.type(searchBox(), "nothing matches this");
    expect(jobNos(0)).toEqual([]);
    expect(screen.getByText("No jobs waiting for review")).toBeTruthy();
    userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(searchBox().value).toBe("");
    expect(jobNos(0)).toHaveLength(3);
    expect(jobNos(1)).toHaveLength(2);
  });

  test("Search tells which job matched", async () => {
    await openQueue();
    await screen.findByText("J-100");
    userEvent.type(searchBox(), "J-200");
    userEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Showing results for J-200")).toBeTruthy();
  });

  test("Search with no match says so", async () => {
    await openQueue();
    await screen.findByText("J-100");
    userEvent.type(searchBox(), "ZZZ");
    userEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("No matching job found in the approval queue")).toBeTruthy();
  });

  test("Search for a text that only matches a Consignor (rows are listed) does not claim nothing was found", async () => {
    await openQueue();
    await screen.findByText("J-100");
    userEvent.type(searchBox(), "Globex");
    expect(jobNos(0)).toEqual(["J-200"]); // the table does match on consignor
    userEvent.click(screen.getByRole("button", { name: "Search" }));
    await settle(60);
    expect(screen.queryByText("No matching job found in the approval queue")).toBeNull();
  });

  test("Search with an empty box does nothing", async () => {
    await openQueue();
    await screen.findByText("J-100");
    userEvent.click(screen.getByRole("button", { name: "Search" }));
    await settle(60);
    expect(screen.queryByText(/Showing results|No matching job/)).toBeNull();
  });
});

// ================================================================= approve
describe("approving", () => {
  beforeEach(() => {
    person("anna@bd.test");
    person("bob@bd.test");
  });

  test("Approve in the row writes ONLY the workflow fields and leaves the content untouched", async () => {
    const id = job("anna@bd.test", "BD/2024/001", { Consignor: "ACME\n1 Road", status: "revision_requested", revisionAssignedTo: uidOf("anna@bd.test") });
    job("bob@bd.test", "J2");
    const before = clone(state.data[`bldraft/${id}`]);
    await openQueue();
    await screen.findByText("BD/2024/001");
    userEvent.click(within(rowFor("BD/2024/001")).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Job BD/2024/001 approved successfully")).toBeTruthy();

    const writes = bldWrites();
    expect(writes).toHaveLength(1);
    expect(writes[0].path).toBe(`bldraft/${id}`);
    expect(sorted(Object.keys(writes[0].data))).toEqual(
      sorted(["sign", "signedBy", "signedAt", "status", "approvedBy", "approvedAt", "revisionComment", "updatedAt"])
    );
    const after = state.data[`bldraft/${id}`];
    expect(after).toMatchObject({ sign: "true", signedBy: ADMIN_EMAIL, status: "approved", approvedBy: ADMIN_EMAIL, revisionComment: "" });
    expect(typeof after.sign).toBe("string"); // writers write strings
    expect(Number.isNaN(Date.parse(after.approvedAt))).toBe(false);
    expect(Number.isNaN(Date.parse(after.signedAt))).toBe(false);
    // every other field, content and system, is exactly as it was
    const changed = Object.keys({ ...before, ...after }).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    expect(sorted(changed)).toEqual(
      sorted(["sign", "signedBy", "signedAt", "status", "approvedBy", "approvedAt", "revisionComment", "updatedAt"])
    );
    expect(after.Consignor).toBe("ACME\n1 Road");
    expect(after.ownerUid).toBe(before.ownerUid);
    expect(after.lastEdited).toBe(before.lastEdited);
  });

  test("the approved row moves from Pending to Approved and the counters follow", async () => {
    job("anna@bd.test", "J1");
    job("bob@bd.test", "J2");
    await openQueue();
    await screen.findByText("J1");
    userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Approve" }));
    await screen.findByText("Job J1 approved successfully");
    await waitFor(() => expect(jobNos(1)).toEqual(["J1"]));
    expect(jobNos(0)).toEqual(["J2"]);
    expect(within(rowFor("J1", 1)).getByText(ADMIN_EMAIL)).toBeTruthy();
    expect(tile("Pending")).toBe(1);
    expect(tile("Approved")).toBe(1);
    expect(screen.getByText("1 pending")).toBeTruthy();
  });

  test("a failed approval keeps the row pending and says why", async () => {
    job("anna@bd.test", "J1");
    await openQueue();
    await screen.findByText("J1");
    state.failWrites = true;
    userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText(/Could not approve: Missing or insufficient permissions/)).toBeTruthy();
    expect(jobNos(0)).toEqual(["J1"]);
    expect(jobNos(1)).toEqual([]);
    expect(state.data[`bldraft/${uidOf("anna@bd.test")}__J1`].sign).toBe("false");
  });

  test("Review opens a modal with a summary, a print preview and Approve job (no 'Save edits')", async () => {
    state.data["systemSettings/billTemplate"] = { image: TEMPLATE, layout: {}, updatedBy: ADMIN_EMAIL };
    job("anna@bd.test", "J1", { Consignor: "ACME EXPORTS", Consignee: "GLOBEX LLC", MTDNo: "MTD-77", ShipmentRef: "SH-9", NotifyParty: "OCEANOPS" });
    await openQueue();
    await screen.findByText("J1");
    userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Review" }));
    const modal = modalOf("Job approval");
    expect(within(modal).getByRole("heading", { name: "J1" })).toBeTruthy();
    expect(within(modal).getByRole("button", { name: "Approve job" })).toBeTruthy();
    expect(within(modal).getByRole("button", { name: "Close" })).toBeTruthy();
    expect(within(modal).queryByText(/save edits/i)).toBeNull();
    expect(within(modal).getAllByText("ACME EXPORTS").length).toBeGreaterThan(0);
    expect(within(modal).getAllByText("GLOBEX LLC").length).toBeGreaterThan(0);
    expect(within(modal).getAllByText("MTD-77").length).toBeGreaterThan(0);
    expect(within(modal).getAllByText("SH-9").length).toBeGreaterThan(0);
    expect(within(modal).getAllByText("OCEANOPS").length).toBeGreaterThan(0);
    // the print preview (alt "unable" is the template picture inside ComponentToPrint) uses the saved template
    await waitFor(() => expect(within(modal).getByAltText("unable").getAttribute("src")).toBe(TEMPLATE));
    userEvent.click(within(modal).getByRole("button", { name: "Close" }));
    expect(screen.queryByText("Job approval")).toBeNull();
    expect(state.writes).toEqual([]);
  });

  test("Approve job in the modal approves with workflow fields only, closes the modal and moves the row", async () => {
    const id = job("anna@bd.test", "J1");
    const before = clone(state.data[`bldraft/${id}`]);
    await openQueue();
    await screen.findByText("J1");
    userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Review" }));
    userEvent.click(within(modalOf("Job approval")).getByRole("button", { name: "Approve job" }));
    await screen.findByText("Job J1 approved successfully");
    await waitFor(() => expect(screen.queryByText("Job approval")).toBeNull());
    await waitFor(() => expect(jobNos(1)).toEqual(["J1"]));
    expect(jobNos(0)).toEqual([]);
    const w = bldWrites();
    expect(w).toHaveLength(1);
    expect(Object.keys(w[0].data).every((k) => ALLOWED_ADMIN_KEYS.includes(k))).toBe(true);
    expect(state.data[`bldraft/${id}`].Consignor).toBe(before.Consignor);
  });

  test("approving from the modal never overwrites content the owner saved after the modal was opened", async () => {
    const id = job("anna@bd.test", "J1", { Consignor: "OLD CONSIGNOR" });
    await openQueue();
    await screen.findByText("J1");
    userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Review" }));
    // meanwhile the owner saves a change
    act(() => {
      state.data[`bldraft/${id}`] = { ...state.data[`bldraft/${id}`], Consignor: "NEW CONSIGNOR" };
      fake.notify();
    });
    userEvent.click(within(modalOf("Job approval")).getByRole("button", { name: "Approve job" }));
    await screen.findByText("Job J1 approved successfully");
    expect(state.data[`bldraft/${id}`].Consignor).toBe("NEW CONSIGNOR");
  });

  test("the review modal follows live changes to the job, so the admin approves what is stored", async () => {
    const id = job("anna@bd.test", "J1", { Consignor: "OLD CONSIGNOR" });
    await openQueue();
    await screen.findByText("J1");
    userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Review" }));
    expect(within(modalOf("Job approval")).getAllByText("OLD CONSIGNOR").length).toBeGreaterThan(0);
    act(() => {
      state.data[`bldraft/${id}`] = { ...state.data[`bldraft/${id}`], Consignor: "NEW CONSIGNOR" };
      fake.notify();
    });
    await waitFor(() => expect(within(modalOf("Job approval")).queryAllByText("NEW CONSIGNOR").length).toBeGreaterThan(0));
    expect(within(modalOf("Job approval")).queryAllByText("OLD CONSIGNOR")).toHaveLength(0);
  });

  test("the review modal of a job sent back for revision does not say 'Pending'", async () => {
    job("anna@bd.test", "J1", { status: "revision_requested", revisionComment: "fix" });
    await openQueue();
    await screen.findByText("J1");
    userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Review" }));
    expect(within(modalOf("Job approval")).queryByText("Pending")).toBeNull();
    expect(within(modalOf("Job approval")).getByText("Revision")).toBeTruthy();
  });
});

// ================================================================= revision
describe("revision flow", () => {
  beforeEach(() => {
    person("anna@bd.test");
    person("bob@bd.test");
    person("carl@bd.test", { active: false }); // deactivated staff
    person("boss2@bd.test", { role: "admin" }); // another admin
  });

  const openRevise = async (jobNo) => {
    await openQueue();
    await screen.findByText(jobNo);
    userEvent.click(within(rowFor(jobNo)).getByRole("button", { name: "Revise" }));
    await screen.findByText("Revision request");
  };

  test("the recipient list holds only ACTIVE staff: no admins, no deactivated people", async () => {
    job("bob@bd.test", "J1");
    await openRevise("J1");
    expect(optionTexts(revisionSelect())).toEqual(["Choose a recipient", "anna@bd.test", "bob@bd.test"]);
    expect(within(modalOf("Revision request")).getByRole("heading", { name: "J1" })).toBeTruthy();
    expect(within(modalOf("Revision request")).getByText("Consignor of J1")).toBeTruthy();
  });

  test("the owner (last editor) is preselected when they are active", async () => {
    job("bob@bd.test", "J1");
    await openRevise("J1");
    expect(revisionSelect().value).toBe("bob@bd.test");
  });

  test("a deactivated owner is not preselected: falls back to the first active person", async () => {
    job("carl@bd.test", "J1");
    await openRevise("J1");
    expect(revisionSelect().value).toBe("anna@bd.test");
  });

  test("the Send button is disabled until a valid recipient is chosen", async () => {
    job("carl@bd.test", "J1");
    await openRevise("J1");
    const send = screen.getByRole("button", { name: "Send for revise" });
    expect(send.disabled).toBe(false);
    userEvent.selectOptions(revisionSelect(), "");
    expect(send.disabled).toBe(true);
    userEvent.selectOptions(revisionSelect(), "bob@bd.test");
    expect(send.disabled).toBe(false);
  });

  test("if the chosen person is deactivated while the modal is open, sending is blocked", async () => {
    job("bob@bd.test", "J1");
    await openRevise("J1");
    userEvent.selectOptions(revisionSelect(), "anna@bd.test");
    act(() => {
      state.data[`users/${uidOf("anna@bd.test")}`].active = false;
      fake.notify();
    });
    await waitFor(() => expect(optionTexts(revisionSelect())).not.toContain("anna@bd.test"));
    expect(screen.getByRole("button", { name: "Send for revise" }).disabled).toBe(true);
    expect(bldWrites()).toEqual([]);
  });

  test("empty state when there is no active staff member", async () => {
    state.data[`users/${uidOf("anna@bd.test")}`].active = false;
    state.data[`users/${uidOf("bob@bd.test")}`].active = false;
    job("bob@bd.test", "J1");
    await openRevise("J1");
    expect(optionTexts(revisionSelect())).toEqual(["No active users available"]);
    expect(revisionSelect().disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Send for revise" }).disabled).toBe(true);
  });

  test("sending transfers the B/L to the chosen person and notifies exactly that person", async () => {
    const id = job("bob@bd.test", "J-1/2", { status: "pending", Consignor: "ACME" });
    const before = clone(state.data[`bldraft/${id}`]);
    await openRevise("J-1/2");
    userEvent.selectOptions(revisionSelect(), "anna@bd.test");
    userEvent.type(screen.getByPlaceholderText(/Add reasons/), "Consignee is wrong");
    userEvent.click(screen.getByRole("button", { name: "Send for revise" }));
    expect(await screen.findByText("Revision requested for J-1/2")).toBeTruthy();

    const doc = state.data[`bldraft/${id}`];
    expect(doc).toMatchObject({
      ownerUid: uidOf("anna@bd.test"),
      ownerEmail: "anna@bd.test",
      status: "revision_requested",
      revisionComment: "Consignee is wrong",
      revisionAssignedTo: uidOf("anna@bd.test"),
      sign: "false",
    });
    // content untouched
    expect(doc.Consignor).toBe(before.Consignor);
    expect(doc.JobNo).toBe(before.JobNo);
    expect(doc.lastEdited).toBe(before.lastEdited);
    expect(bldWrites().every((w) => Object.keys(w.data).every((k) => ALLOWED_ADMIN_KEYS.includes(k)))).toBe(true);

    const notes = notificationDocs();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      userUid: uidOf("anna@bd.test"),
      userEmail: "anna@bd.test",
      type: "revision",
      jobId: id,
      jobNo: "J-1/2",
      comment: "Consignee is wrong",
      read: false,
      adminEmail: ADMIN_EMAIL,
      targetRoute: "/user",
    });
    expect(sorted(Object.keys(notes[0]).filter((k) => k !== "path"))).toEqual(
      sorted(["userUid", "userEmail", "type", "title", "message", "jobNo", "jobId", "comment", "targetRoute", "read", "createdAt", "adminEmail"])
    );

    // the modal closes; the job stays in the queue flagged "Revision"
    expect(screen.queryByText("Revision request")).toBeNull();
    await waitFor(() => expect(within(rowFor("J-1/2")).getByText("Revision")).toBeTruthy());

    // and the new owner can find it with an owner-scoped query, the old owner cannot
    expect((await jobsService.searchOwnJobs(uidOf("anna@bd.test"), "j-1")).map((j) => j._id)).toEqual([id]);
    expect(await jobsService.searchOwnJobs(uidOf("bob@bd.test"), "j-1")).toEqual([]);
  });

  test("a B/L revised with an empty comment keeps an empty revisionComment string (no undefined)", async () => {
    const id = job("bob@bd.test", "J1");
    await openRevise("J1");
    userEvent.click(screen.getByRole("button", { name: "Send for revise" }));
    await screen.findByText("Revision requested for J1");
    expect(state.data[`bldraft/${id}`].revisionComment).toBe("");
    expect(state.data[`bldraft/${id}`].ownerUid).toBe(uidOf("bob@bd.test"));
  });

  test("Cancel / Close leave everything unchanged", async () => {
    job("bob@bd.test", "J1");
    await openRevise("J1");
    userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Revision request")).toBeNull();
    userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Revise" }));
    userEvent.click(within(modalOf("Revision request")).getByRole("button", { name: "Close" }));
    expect(screen.queryByText("Revision request")).toBeNull();
    expect(state.writes).toEqual([]);
  });

  test("an earlier comment is shown again and the typed comment is not leaked into the next job's modal", async () => {
    job("bob@bd.test", "J1", { status: "revision_requested", revisionComment: "old remark" });
    job("bob@bd.test", "J2");
    await openRevise("J1");
    expect(screen.getByPlaceholderText(/Add reasons/).value).toBe("old remark");
    userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    userEvent.click(within(rowFor("J2")).getByRole("button", { name: "Revise" }));
    expect(screen.getByPlaceholderText(/Add reasons/).value).toBe("");
  });

  test("when the transfer fails nothing is notified and the modal stays open", async () => {
    job("bob@bd.test", "J1");
    await openRevise("J1");
    state.failWrites = true;
    userEvent.click(screen.getByRole("button", { name: "Send for revise" }));
    expect(await screen.findByText(/Could not request the revision/)).toBeTruthy();
    expect(screen.getByText("Revision request")).toBeTruthy();
    expect(notificationDocs()).toEqual([]);
    expect(state.data[`bldraft/${uidOf("bob@bd.test")}__J1`].ownerUid).toBe(uidOf("bob@bd.test"));
  });

  test("a newly added staff member immediately shows up as a possible recipient", async () => {
    job("bob@bd.test", "J1");
    await openAdmin();
    goTo("User management");
    userEvent.type(screen.getByPlaceholderText("user@company.com"), "dina@bd.test");
    userEvent.click(screen.getByRole("button", { name: "Add user" }));
    await screen.findByText("dina@bd.test", { selector: "td" });
    goTo("Approval queue");
    userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Revise" }));
    expect(optionTexts(revisionSelect())).toContain("dina@bd.test");
  });
});

// ========================================================== user management
describe("user management", () => {
  beforeEach(() => {
    person("anna@bd.test");
    person("carl@bd.test", { active: false });
    person("boss2@bd.test", { role: "admin" });
  });

  const openUsers = async () => {
    await openAdmin();
    goTo("User management");
    await screen.findByText("anna@bd.test", { selector: "td" });
  };
  const addRoleSelect = () => screen.getAllByRole("combobox")[0];
  const resetSelect = () => screen.getAllByRole("combobox")[1];
  const addEmail = () => screen.getByPlaceholderText("user@company.com");
  const tempPassword = () => screen.getByLabelText("Temporary password");

  test("lists everybody with role and status", async () => {
    await openUsers();
    expect(within(userRow("anna@bd.test")).getByRole("combobox").value).toBe("user");
    expect(within(userRow("anna@bd.test")).getByText("Active")).toBeTruthy();
    expect(within(userRow("carl@bd.test")).getByText("Deactivated")).toBeTruthy();
    expect(within(userRow("boss2@bd.test")).getByRole("combobox").value).toBe("admin");
    expect(within(userRow(ADMIN_EMAIL)).getByRole("combobox").value).toBe("admin");
  });

  describe("adding a person", () => {
    test("creates the account through the secondary auth instance and the profile document; the admin stays signed in", async () => {
      const secondary = jest.spyOn(fake.services, "withSecondaryAuth");
      const create = jest.spyOn(fake.auth, "createUserWithEmailAndPassword");
      await openUsers();
      userEvent.type(addEmail(), "  Dina@BD.test ");
      const pw = tempPassword().value;
      userEvent.click(screen.getByRole("button", { name: "Add user" }));
      expect(await screen.findByText(new RegExp(`temporary password: ${pw}`))).toBeTruthy();

      expect(secondary).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0][0]).toEqual({ secondary: true }); // never the admin's own auth instance
      expect(create.mock.calls[0][1]).toBe("dina@bd.test");
      expect(state.users["dina@bd.test"].password).toBe(pw);

      const profile = state.data[`users/${uidOf("dina@bd.test")}`];
      expect(profile).toMatchObject({
        email: "dina@bd.test",
        role: "user",
        active: true,
        mustChangePassword: true,
        createdBy: ADMIN_UID,
      });
      expect(typeof profile.createdAt).toBe("string");
      expect(sorted(Object.keys(profile))).toEqual(sorted(["email", "role", "active", "mustChangePassword", "createdBy", "createdAt"]));

      // admin stays signed in and on the screen
      expect(state.currentUser).toEqual({ uid: ADMIN_UID, email: ADMIN_EMAIL });
      expect(screen.getByRole("heading", { name: "User management" })).toBeTruthy();
      // the new person appears in the list as Active, and the form is ready for the next one
      const row = await waitFor(() => userRow("dina@bd.test"));
      expect(within(row).getByText("Active")).toBeTruthy();
      expect(addEmail().value).toBe("");
      expect(tempPassword().value).not.toBe(pw);
      expect(addRoleSelect().value).toBe("user");
    });

    test("an Admin role can be chosen when adding", async () => {
      await openUsers();
      userEvent.type(addEmail(), "newadmin@bd.test");
      userEvent.selectOptions(addRoleSelect(), "admin");
      userEvent.click(screen.getByRole("button", { name: "Add user" }));
      await screen.findByText(/User added/);
      expect(state.data[`users/${uidOf("newadmin@bd.test")}`]).toMatchObject({ role: "admin", active: true, mustChangePassword: true });
    });

    test("the generated temporary password is 12 readable characters and different each time", async () => {
      await openUsers();
      const first = tempPassword().value;
      expect(first).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789]{12}$/); // no 0 O 1 l I
      userEvent.type(addEmail(), "x1@bd.test");
      userEvent.click(screen.getByRole("button", { name: "Add user" }));
      await screen.findByText(/User added/);
      expect(tempPassword().value).toMatch(/^[A-Za-z2-9]{12}$/);
      expect(tempPassword().value).not.toBe(first);
    });

    test("the admin can type their own temporary password", async () => {
      await openUsers();
      userEvent.type(addEmail(), "own@bd.test");
      userEvent.clear(tempPassword());
      userEvent.type(tempPassword(), "Hand-picked-1");
      userEvent.click(screen.getByRole("button", { name: "Add user" }));
      await screen.findByText(/User added/);
      expect(state.users["own@bd.test"].password).toBe("Hand-picked-1");
    });

    test("a duplicate e-mail is refused with a clear message and creates no profile", async () => {
      await openUsers();
      userEvent.type(addEmail(), "ANNA@bd.test"); // same person, different case
      userEvent.click(screen.getByRole("button", { name: "Add user" }));
      expect(await screen.findByText("That e-mail already has an account.")).toBeTruthy();
      expect(state.writes.filter((w) => w.path.startsWith("users/"))).toEqual([]);
      expect(Object.keys(state.users)).toHaveLength(4);
      expect(addEmail().value).toBe("ANNA@bd.test"); // kept so it can be corrected
    });

    test("a weak password (under 8 characters) is refused and nothing is created", async () => {
      await openUsers();
      userEvent.type(addEmail(), "weak@bd.test");
      userEvent.clear(tempPassword());
      userEvent.type(tempPassword(), "abc1234"); // 7
      userEvent.click(screen.getByRole("button", { name: "Add user" }));
      expect(await screen.findByText("The password must be at least 8 characters.")).toBeTruthy();
      expect(state.users["weak@bd.test"]).toBeUndefined();
      expect(state.writes).toEqual([]);
    });

    test("an invalid e-mail address is refused", async () => {
      await openUsers();
      userEvent.type(addEmail(), "not-an-email");
      userEvent.click(screen.getByRole("button", { name: "Add user" }));
      expect(await screen.findByText("Please enter a valid e-mail address.")).toBeTruthy();
      expect(state.writes).toEqual([]);
    });

    test("an empty e-mail or password is refused before anything is sent", async () => {
      const create = jest.spyOn(fake.auth, "createUserWithEmailAndPassword");
      await openUsers();
      userEvent.click(screen.getByRole("button", { name: "Add user" }));
      expect(await screen.findByText("Email and password are required.")).toBeTruthy();
      userEvent.type(addEmail(), "a@bd.test");
      userEvent.clear(tempPassword());
      userEvent.click(screen.getByRole("button", { name: "Add user" }));
      await settle();
      expect(create).not.toHaveBeenCalled();
    });

    test("if the profile cannot be saved after the account was created, the admin is not left unable to retry", async () => {
      await openUsers();
      userEvent.type(addEmail(), "orphan@bd.test");
      const pw = tempPassword().value;
      // the Auth account is created but the profile write is rejected
      const realSetDoc = fake.firestore.setDoc;
      jest.spyOn(fake.firestore, "setDoc").mockImplementation((ref, data, opts) => {
        if (ref.path.startsWith("users/")) return Promise.reject(new Error("Missing or insufficient permissions."));
        return realSetDoc(ref, data, opts);
      });
      userEvent.click(screen.getByRole("button", { name: "Add user" }));
      await screen.findByText(/access record could not be saved/);
      jest.restoreAllMocks();
      jest.spyOn(console, "error").mockImplementation(() => {});
      // retry with the same e-mail now that writes work: the account must not be a dead end
      userEvent.clear(tempPassword());
      userEvent.type(tempPassword(), pw);
      userEvent.click(screen.getByRole("button", { name: "Add user" }));
      await settle(60);
      expect(state.data[`users/${uidOf("orphan@bd.test")}`]).toBeDefined();
    });
  });

  describe("changing a person", () => {
    test("the role select updates the profile (and only the role)", async () => {
      await openUsers();
      userEvent.selectOptions(screen.getByLabelText("Role for anna@bd.test"), "admin");
      expect(await screen.findByText("Role updated")).toBeTruthy();
      expect(state.data[`users/${uidOf("anna@bd.test")}`].role).toBe("admin");
      expect(state.writes).toEqual([{ path: `users/${uidOf("anna@bd.test")}`, data: { role: "admin" } }]);
      expect(state.data[`users/${uidOf("anna@bd.test")}`]).toMatchObject({ active: true, email: "anna@bd.test" });
    });

    test("another admin can be demoted to staff", async () => {
      await openUsers();
      userEvent.selectOptions(screen.getByLabelText("Role for boss2@bd.test"), "user");
      await screen.findByText("Role updated");
      expect(state.data[`users/${uidOf("boss2@bd.test")}`].role).toBe("user");
    });

    test("Deactivate / Activate toggle the profile and the status text", async () => {
      await openUsers();
      userEvent.click(within(userRow("anna@bd.test")).getByRole("button", { name: "Deactivate" }));
      expect(await screen.findByText("User deactivated. They no longer have access.")).toBeTruthy();
      expect(state.data[`users/${uidOf("anna@bd.test")}`].active).toBe(false);
      await waitFor(() => expect(within(userRow("anna@bd.test")).getByText("Deactivated")).toBeTruthy());
      expect(within(userRow("anna@bd.test")).getByRole("button", { name: "Activate" })).toBeTruthy();
      expect(within(userRow("anna@bd.test")).queryByRole("button", { name: "Deactivate" })).toBeNull();

      userEvent.click(within(userRow("anna@bd.test")).getByRole("button", { name: "Activate" }));
      expect(await screen.findByText("User activated")).toBeTruthy();
      expect(state.data[`users/${uidOf("anna@bd.test")}`].active).toBe(true);
      await waitFor(() => expect(within(userRow("anna@bd.test")).getByText("Active")).toBeTruthy());
      expect(state.writes.map((w) => w.data)).toEqual([{ active: false }, { active: true }]);
    });

    test("a deactivated person drops out of the revision recipient list and a re-activated one comes back", async () => {
      job("anna@bd.test", "J1");
      await openUsers();
      userEvent.click(within(userRow("anna@bd.test")).getByRole("button", { name: "Deactivate" }));
      await waitFor(() => expect(within(userRow("anna@bd.test")).getByText("Deactivated")).toBeTruthy());
      goTo("Approval queue");
      userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Revise" }));
      expect(optionTexts(revisionSelect())).toEqual(["No active users available"]);
      userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      goTo("User management");
      userEvent.click(within(userRow("anna@bd.test")).getByRole("button", { name: "Activate" }));
      await waitFor(() => expect(within(userRow("anna@bd.test")).getByText("Active")).toBeTruthy());
      goTo("Approval queue");
      userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Revise" }));
      expect(optionTexts(revisionSelect())).toEqual(["Choose a recipient", "anna@bd.test"]);
    });

    test("the admin cannot deactivate or demote themselves: the controls are disabled and do nothing", async () => {
      await openUsers();
      const me = userRow(ADMIN_EMAIL);
      const select = within(me).getByRole("combobox");
      const deactivate = within(me).getByRole("button", { name: "Deactivate" });
      expect(select.disabled).toBe(true);
      expect(deactivate.disabled).toBe(true);
      expect(deactivate.title).toMatch(/cannot deactivate yourself/i);
      userEvent.click(deactivate);
      userEvent.selectOptions(select, "user");
      await settle();
      expect(state.writes).toEqual([]);
      expect(state.data[`users/${ADMIN_UID}`]).toMatchObject({ role: "admin", active: true });
    });

    test("other admins' controls are enabled", async () => {
      await openUsers();
      const row = userRow("boss2@bd.test");
      expect(within(row).getByRole("combobox").disabled).toBe(false);
      expect(within(row).getByRole("button", { name: "Deactivate" }).disabled).toBe(false);
    });

    test("a rejected change shows the error and does not change the row", async () => {
      await openUsers();
      state.failWrites = true;
      userEvent.click(within(userRow("anna@bd.test")).getByRole("button", { name: "Deactivate" }));
      expect(await screen.findByText("Missing or insufficient permissions.")).toBeTruthy();
      expect(within(userRow("anna@bd.test")).getByText("Active")).toBeTruthy();
    });
  });

  describe("password reset e-mail", () => {
    test("Send reset e-mail calls the reset path for the chosen person and clears the choice", async () => {
      await openUsers();
      expect(optionTexts(resetSelect())).toEqual(["Select user", "anna@bd.test", "boss2@bd.test", "carl@bd.test", ADMIN_EMAIL].sort((a, b) => (a === "Select user" ? -1 : b === "Select user" ? 1 : a.localeCompare(b))));
      userEvent.selectOptions(resetSelect(), "anna@bd.test");
      userEvent.click(screen.getByRole("button", { name: "Send reset e-mail" }));
      expect(await screen.findByText("Password reset e-mail sent")).toBeTruthy();
      expect(state.resets).toEqual(["anna@bd.test"]);
      expect(resetSelect().value).toBe("");
      expect(state.writes).toEqual([]); // nothing in Firestore changes
    });

    test("without choosing anyone nothing is sent", async () => {
      await openUsers();
      userEvent.click(screen.getByRole("button", { name: "Send reset e-mail" }));
      expect(await screen.findByText("Select a user first.")).toBeTruthy();
      expect(state.resets).toEqual([]);
    });

    test("a failing reset shows the error", async () => {
      await openUsers();
      jest.spyOn(fake.auth, "sendPasswordResetEmail").mockRejectedValue(new Error("Firebase: Error (auth/network-request-failed)."));
      userEvent.selectOptions(resetSelect(), "anna@bd.test");
      userEvent.click(screen.getByRole("button", { name: "Send reset e-mail" }));
      expect(await screen.findByText(/network-request-failed/)).toBeTruthy();
      expect(state.resets).toEqual([]);
    });
  });
});

// ============================================================= document setup
describe("document setup", () => {
  const imageFile = () => new File(["x"], "bill.png", { type: "image/png" });
  const topInputs = () => screen.getAllByLabelText("Top");
  // Order of fields in the layout grid: MTDNo, ShipmentRef, Consignor, Consignee, NotifyParty, ...
  const CONSIGNOR = 2;
  const NOTIFY = 4;

  test("with no saved template it asks for an upload", async () => {
    await openAdmin();
    expect(await screen.findByText("Upload a template image to begin.")).toBeTruthy();
    expect(screen.queryAllByAltText("Bill template preview")).toHaveLength(0);
  });

  test("shows the saved template and layout", async () => {
    state.data["systemSettings/billTemplate"] = {
      image: TEMPLATE,
      layout: { Consignor: { top: 100, left: 11, width: 300, height: 30 } },
      updatedBy: ADMIN_EMAIL,
    };
    await openAdmin();
    await waitFor(() => expect(screen.getAllByAltText("Bill template preview")[0].getAttribute("src")).toBe(TEMPLATE));
    expect(topInputs()[CONSIGNOR].value).toBe("100");
    expect(screen.getAllByLabelText("Left")[CONSIGNOR].value).toBe("11");
    // fields the saved layout does not mention keep their defaults
    expect(topInputs()[0].value).toBe("48");
  });

  test("uploading a template compresses it, shows it and saves it to systemSettings/billTemplate", async () => {
    compressImage.mockResolvedValue({ dataUrl: "data:image/jpeg;base64,COMPRESSED", width: 1240, height: 1754, notA4: false });
    await openAdmin();
    const file = imageFile();
    userEvent.upload(screen.getByLabelText("Upload image"), file);
    expect(await screen.findByText("New template image saved for the next user session")).toBeTruthy();
    expect(compressImage).toHaveBeenCalledTimes(1);
    expect(compressImage.mock.calls[0][0]).toBe(file);
    expect(compressImage.mock.calls[0][1].maxChars).toBeLessThanOrEqual(900000); // Firestore rule limit
    const saved = state.data["systemSettings/billTemplate"];
    expect(saved.image).toBe("data:image/jpeg;base64,COMPRESSED");
    expect(saved.updatedBy).toBe(ADMIN_EMAIL);
    expect(saved.layout.Consignor).toEqual({ top: 72, left: 20, width: 390, height: 26 });
    expect(screen.getAllByAltText("Bill template preview")[0].getAttribute("src")).toBe("data:image/jpeg;base64,COMPRESSED");
    expect(state.writes.map((w) => w.path)).toEqual(["systemSettings/billTemplate"]);
  });

  test("an image that cannot be compressed shows the reason and saves nothing", async () => {
    compressImage.mockRejectedValue(new Error("Please choose a JPG, PNG or WebP image."));
    await openAdmin();
    userEvent.upload(screen.getByLabelText("Upload image"), new File(["x"], "doc.pdf", { type: "application/pdf" }));
    expect(await screen.findByText("Please choose a JPG, PNG or WebP image.")).toBeTruthy();
    expect(state.writes).toEqual([]);
    expect(screen.queryAllByAltText("Bill template preview")).toHaveLength(0);
  });

  test("a rejected template save is reported", async () => {
    compressImage.mockResolvedValue({ dataUrl: "data:image/jpeg;base64,X" });
    await openAdmin();
    state.failWrites = true;
    userEvent.upload(screen.getByLabelText("Upload image"), imageFile());
    expect(await screen.findByText("Missing or insufficient permissions.")).toBeTruthy();
    expect(state.data["systemSettings/billTemplate"]).toBeUndefined();
  });

  test("nudge buttons move the selected field; Save alignment writes the layout, keeping the image", async () => {
    state.data["systemSettings/billTemplate"] = { image: TEMPLATE, layout: {}, updatedBy: ADMIN_EMAIL };
    await openAdmin();
    await waitFor(() => expect(screen.getAllByAltText("Bill template preview").length).toBeGreaterThan(0));
    userEvent.click(screen.getByRole("button", { name: "NotifyParty" })); // select a field
    expect(screen.getByRole("heading", { name: "NotifyParty" })).toBeTruthy();
    userEvent.click(screen.getByRole("button", { name: "↓" })); // top +5
    userEvent.click(screen.getByRole("button", { name: "↓" }));
    userEvent.click(screen.getByRole("button", { name: "→" })); // left +5
    userEvent.click(screen.getByRole("button", { name: "↑" })); // top -5
    userEvent.click(screen.getByRole("button", { name: "←" })); // left -5
    userEvent.click(screen.getByRole("button", { name: "→" }));
    expect(topInputs()[NOTIFY].value).toBe("244"); // 239 + 5
    expect(screen.getAllByLabelText("Left")[NOTIFY].value).toBe("25"); // 20 + 5
    expect(topInputs()[CONSIGNOR].value).toBe("72"); // others untouched

    userEvent.click(screen.getByRole("button", { name: "Save alignment" }));
    expect(await screen.findByText("Template alignment saved successfully")).toBeTruthy();
    const saved = state.data["systemSettings/billTemplate"];
    expect(saved.layout.NotifyParty).toEqual({ top: 244, left: 25, width: 390, height: 28 });
    expect(saved.layout.Consignor).toEqual({ top: 72, left: 20, width: 390, height: 26 });
    expect(saved.image).toBe(TEMPLATE);
    expect(saved.updatedBy).toBe(ADMIN_EMAIL);
    expect(Object.keys(saved.layout)).toHaveLength(24);
  });

  test("typing coordinates, Reset this field and Reset all", async () => {
    state.data["systemSettings/billTemplate"] = { image: TEMPLATE, layout: {}, updatedBy: ADMIN_EMAIL };
    await openAdmin();
    await waitFor(() => expect(screen.getAllByAltText("Bill template preview").length).toBeGreaterThan(0));
    fireEvent.change(topInputs()[CONSIGNOR], { target: { value: "123" } });
    fireEvent.change(screen.getAllByLabelText("Width")[CONSIGNOR], { target: { value: "333" } });
    fireEvent.change(topInputs()[0], { target: { value: "9" } });
    expect(topInputs()[CONSIGNOR].value).toBe("123");
    expect(screen.getAllByLabelText("Width")[CONSIGNOR].value).toBe("333");

    userEvent.click(screen.getByRole("button", { name: "Reset this field" })); // selected field is Consignor
    expect(topInputs()[CONSIGNOR].value).toBe("72");
    expect(screen.getAllByLabelText("Width")[CONSIGNOR].value).toBe("390");
    expect(topInputs()[0].value).toBe("9"); // another field is not reset

    userEvent.click(screen.getByRole("button", { name: "Reset all" }));
    expect(topInputs()[0].value).toBe("48");
  });

  test("non-numeric input in a coordinate box becomes 0 rather than NaN", async () => {
    await openAdmin();
    fireEvent.change(topInputs()[CONSIGNOR], { target: { value: "" } });
    expect(topInputs()[CONSIGNOR].value).toBe("0");
  });

  test("a rejected layout save is reported", async () => {
    await openAdmin();
    state.failWrites = true;
    userEvent.click(screen.getByRole("button", { name: "Save alignment" }));
    expect(await screen.findByText("Missing or insufficient permissions.")).toBeTruthy();
  });
});

// ====================================================================== signature
describe("signature image", () => {
  const SIG = "approval signature";
  const withSignature = () => (state.data["secure/signature"] = { dataUrl: SIGNATURE, updatedBy: ADMIN_EMAIL });
  const printable = (props) =>
    render(<ComponentToPrint templateImage="t.png" layout={{}} {...props} />);

  test("an approved B/L shows the signature stored at secure/signature (string 'true')", async () => {
    withSignature();
    printable({ sign: "true", Consignor: "ACME" });
    const img = await screen.findByAltText(SIG);
    expect(img.getAttribute("src")).toBe(SIGNATURE);
    expect(screen.getByText("Approved")).toBeTruthy();
  });

  test("an approved B/L with a legacy boolean sign shows it too", async () => {
    withSignature();
    printable({ sign: true });
    expect((await screen.findByAltText(SIG)).getAttribute("src")).toBe(SIGNATURE);
  });

  test.each([
    ["string 'false'", { sign: "false" }],
    ["boolean false", { sign: false }],
    ["no sign at all", {}],
  ])("a B/L that is not approved (%s) never shows the signature or the stamp", async (_n, props) => {
    withSignature();
    printable(props);
    await settle();
    expect(screen.queryByAltText(SIG)).toBeNull();
    expect(screen.queryByText("Approved")).toBeNull();
  });

  test("showSignature off hides the signature even for an approved B/L", async () => {
    withSignature();
    printable({ sign: "true", showSignature: false });
    await settle();
    expect(screen.queryByAltText(SIG)).toBeNull();
    expect(screen.getByText("Approved")).toBeTruthy(); // the stamp has its own switch
  });

  test("with no signature document nothing is drawn: there is no signature in the bundle to fall back on", async () => {
    printable({ sign: "true" });
    await settle();
    expect(screen.queryByAltText(SIG)).toBeNull();
    const fs = require("fs");
    const path = require("path");
    const walk = (dir) =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    const offenders = [...walk("src"), ...walk("public")].filter((f) => /sign(ature)?[^\\/]*\.(png|jpe?g|gif|svg|webp)$/i.test(f));
    expect(offenders).toEqual([]);
  });

  test("the signature follows a change of the stored image", async () => {
    withSignature();
    printable({ sign: "true" });
    await screen.findByAltText(SIG);
    act(() => {
      state.data["secure/signature"] = { dataUrl: "data:image/png;base64,NEWSIG" };
      fake.notify();
    });
    await waitFor(() => expect(screen.getByAltText(SIG).getAttribute("src")).toBe("data:image/png;base64,NEWSIG"));
  });

  test("the attached sheet follows the same rule", async () => {
    withSignature();
    const { unmount } = render(<AttachedSheet sign="true" />);
    expect((await screen.findByAltText(SIG)).getAttribute("src")).toBe(SIGNATURE);
    unmount();
    render(<AttachedSheet sign="false" />);
    await settle();
    expect(screen.queryByAltText(SIG)).toBeNull();
    expect(screen.queryByText("Approved")).toBeNull();
  });

  test("in the admin review modal a pending job has no signature or stamp even though a signature exists", async () => {
    withSignature();
    person("anna@bd.test");
    job("anna@bd.test", "J1");
    await openQueue();
    await screen.findByText("J1");
    userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Review" }));
    await settle();
    const modal = modalOf("Job approval");
    expect(within(modal).queryByAltText(SIG)).toBeNull();
    expect(within(modal).queryByText("Approved")).toBeNull();
  });
});

// ============================================================ write discipline
describe("the admin never writes B/L content", () => {
  test("a full admin session only touches workflow keys of bldraft and nothing outside the allowed collections", async () => {
    person("anna@bd.test");
    person("bob@bd.test");
    const a = job("anna@bd.test", "J1");
    const b = job("bob@bd.test", "J2");
    const c = job("bob@bd.test", "J3");
    const originals = { a: clone(state.data[`bldraft/${a}`]), b: clone(state.data[`bldraft/${b}`]), c: clone(state.data[`bldraft/${c}`]) };
    const CONTENT_KEYS = Object.keys(originals.a).filter((k) => !ALLOWED_ADMIN_KEYS.includes(k));

    await openQueue();
    await screen.findByText("J1");
    // approve J1 from the row
    userEvent.click(within(rowFor("J1")).getByRole("button", { name: "Approve" }));
    await screen.findByText("Job J1 approved successfully");
    // review + approve J2 from the modal
    userEvent.click(within(rowFor("J2")).getByRole("button", { name: "Review" }));
    userEvent.click(within(modalOf("Job approval")).getByRole("button", { name: "Approve job" }));
    await screen.findByText("Job J2 approved successfully");
    await waitFor(() => expect(screen.queryByText("Job approval")).toBeNull());
    // revise J3
    userEvent.click(within(rowFor("J3")).getByRole("button", { name: "Revise" }));
    userEvent.selectOptions(revisionSelect(), "anna@bd.test");
    userEvent.click(screen.getByRole("button", { name: "Send for revise" }));
    await screen.findByText("Revision requested for J3");
    // user management and template
    goTo("User management");
    userEvent.selectOptions(screen.getByLabelText("Role for bob@bd.test"), "admin");
    await screen.findByText("Role updated");
    goTo("Document setup");
    userEvent.click(screen.getByRole("button", { name: "Save alignment" }));
    await screen.findByText("Template alignment saved successfully");

    // content never changed
    for (const [k, id] of [["a", a], ["b", b], ["c", c]]) {
      CONTENT_KEYS.forEach((key) => expect(state.data[`bldraft/${id}`][key]).toEqual(originals[k][key]));
    }
    // every write is to a path the admin screen may touch, and bldraft writes are workflow keys only
    const paths = state.writes.map((w) => w.path);
    paths.forEach((p) => expect(p).toMatch(/^(bldraft\/|notifications\/|users\/uid_[a-z0-9]+$|systemSettings\/billTemplate$)/));
    expect(paths.some((p) => /\/lanes\/|\/parties\/|^secure\//.test(p))).toBe(false);
    const bld = bldWrites();
    expect(bld).toHaveLength(3);
    bld.forEach((w) => expect(Object.keys(w.data).filter((k) => !ALLOWED_ADMIN_KEYS.includes(k))).toEqual([]));
    // the document ids are untouched: no create, no delete
    expect(Object.keys(state.data).filter((p) => p.startsWith("bldraft/")).sort()).toEqual([a, b, c].map((i) => `bldraft/${i}`).sort());
  });
});
