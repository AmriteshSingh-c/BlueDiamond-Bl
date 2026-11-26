/*
 * The staff editor's live preview (EditComponent + PagePreview): what is typed shows up in its box
 * on the page, the field being edited is highlighted, clicking the page jumps to the input, every
 * attached sheet is its own numbered page, the approval stamp / signature follow the STORED B/L,
 * the stamp and hide buttons work, a chosen layout moves the text and is saved with the B/L, text
 * that does not fit shrinks and then warns, and printing hands only the page itself to the printer.
 * The real <App/> runs in a MemoryRouter; Firebase is the in-memory fake (see staff.test.js).
 */
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { screen, waitFor, fireEvent, configure, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

jest.mock("firebase/firestore", () => require("../../testHelpers/fakeFirebase").firestore);
jest.mock("firebase/auth", () => require("../../testHelpers/fakeFirebase").auth);
jest.mock("../../services/firebase", () => require("../../testHelpers/fakeFirebase").services);
// react-to-print: record the element the editor would print instead of opening a print dialog.
jest.mock("react-to-print", () => ({
  useReactToPrint: (opts) => () => {
    global.__printed.push({ element: opts.content(), pageStyle: opts.pageStyle });
  },
}));

const fake = require("../../testHelpers/fakeFirebase");
const { state, uidOf } = fake;
const App = require("../../App").default;
const { docIdFor } = require("../../utils/jobs");
const { STANDARD_TEMPLATE } = require("../../templates/standard");

const std = STANDARD_TEMPLATE.pages;

// RTL 12 + React 18: mount with createRoot like src/index.js and wrap interactions in act (see staff.test.js).
const click = (el) => act(() => { userEvent.click(el); });
global.IS_REACT_ACT_ENVIRONMENT = true;
configure({ asyncWrapper: async (cb) => cb() });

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

const PASSWORD = "secret-pw-1";
const ANNA = "anna@gmail.com";
const UANNA = uidOf(ANNA);
const SIGNATURE = "data:image/png;base64,SIGNATURE";
const SCAN = "data:image/jpeg;base64,AAAA";

beforeEach(() => {
  fake.reset();
  global.__printed = [];
  state.users[ANNA] = { password: PASSWORD, uid: UANNA };
  state.data[`users/${UANNA}`] = { email: ANNA, role: "user", active: true, mustChangePassword: false };
  const realError = console.error;
  jest.spyOn(console, "error").mockImplementation((...args) => {
    if (/not wrapped in act|ReactDOM.render is no longer supported/.test(String(args[0]))) return;
    realError(...args);
  });
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const seedJob = (jobNo, extra = {}) => {
  const id = `${UANNA}__${docIdFor(jobNo)}`;
  state.data[`bldraft/${id}`] = {
    JobNo: jobNo,
    jobKey: jobNo.trim().toLowerCase(),
    ownerUid: UANNA,
    ownerEmail: ANNA,
    lastEdited: ANNA,
    sign: "false",
    status: "pending",
    Consignor: `CONSIGNOR OF ${jobNo}`,
    ...extra,
  };
  return id;
};

const openEditor = async () => {
  state.currentUser = { uid: UANNA, email: ANNA };
  renderApp("/user");
  await screen.findByText("HOUSE B/L");
};

// ------------------------------------------------------------------ helpers
const input = (name) => document.getElementById(`field-${name}`);
const typeIn = (name, value) => fireEvent.change(input(name), { target: { value } });
const sheetBox = (i, kind) => document.querySelectorAll(`textarea[id^="sheet-"][id$="-${kind}"]`)[i];
const typeSheet = (i, kind, value) => fireEvent.change(sheetBox(i, kind), { target: { value } });
const addSheet = () => click(screen.getByRole("button", { name: "Add sheet" }));
const blPage = () => document.querySelector('[data-page="bl"]');
const attachedPage = () => document.querySelector('[data-page="attached"]');
const sheetOverlays = () => Array.from(attachedPage().querySelectorAll("[data-sheet-overlay]"));
const sheetPages = () => Array.from(attachedPage().querySelectorAll("[data-sheet]"));
const printed = (name) => blPage().querySelector(`[data-field="${name}"]`);
const printedOnSheet = (i, name) => sheetPages()[i].querySelector(`[data-field="${name}"]`);
const overlay = (name) => blPage().querySelector(`[data-overlay="${name}"]`);
const tab = (name) => screen.getByRole("tab", { name });
const layoutSelect = () => screen.getByLabelText("Layout");
const search = (text) => {
  fireEvent.change(screen.getByLabelText("Search JOB NO"), { target: { value: text } });
  click(screen.getByRole("button", { name: "Search" }));
};
const FETCHED = "Fetched Sucessfully";
const SAVED = "Saved SuccessFully";
const toastCount = (text) => screen.queryAllByText(text).length;
const expectToast = async (text, fn) => {
  const before = toastCount(text);
  await fn();
  await waitFor(() => expect(toastCount(text)).toBeGreaterThan(before));
};
const bgImage = (page) => page.querySelector('img[alt="Form background"]');

// ===================================================================== typing
describe("typing shows up in the right place", () => {
  test("every field's text is rendered in its own box on the page, at the layout's position", async () => {
    await openEditor();
    const names = [...new Set([...Object.keys(std.bl.fields), ...Object.keys(std.attached.fields)])];
    names
      .filter((n) => input(n))
      .forEach((n) => typeIn(n, `TXT-${n}`));
    typeSheet(0, "marks", "TXT-attachedSheetMarks");
    typeSheet(0, "description", "TXT-attachedSheetDescription");

    Object.keys(std.bl.fields).forEach((f) => {
      const el = printed(f);
      expect(el).not.toBeNull();
      expect(el.textContent).toBe(`TXT-${f}`);
      const b = std.bl.fields[f];
      expect([el.style.left, el.style.top, el.style.width, el.style.height]).toEqual([`${b.x}px`, `${b.y}px`, `${b.w}px`, `${b.h}px`]);
    });
    Object.keys(std.attached.fields).forEach((f) => {
      const el = printedOnSheet(0, f);
      expect(el).not.toBeNull();
      expect(el.textContent).toBe(`TXT-${f}`);
      const b = std.attached.fields[f];
      expect([el.style.left, el.style.top]).toEqual([`${b.x}px`, `${b.y}px`]);
    });
  });

  test("an empty form prints empty boxes", async () => {
    await openEditor();
    Object.keys(std.bl.fields).forEach((f) => expect(printed(f).textContent).toBe(""));
  });

  test("values shared by both pages (MTD NO, Port of Loading, Port of Discharge) print on the B/L and on every attached sheet", async () => {
    await openEditor();
    addSheet();
    addSheet();
    expect(sheetPages().length).toBe(3);
    typeIn("MTDNo", "MTD-77");
    typeIn("PortOfLoading", "NHAVA SHEVA");
    typeIn("PortOfDischarge", "JEBEL ALI");
    ["MTDNo", "PortOfLoading", "PortOfDischarge"].forEach((f) => {
      const expected = { MTDNo: "MTD-77", PortOfLoading: "NHAVA SHEVA", PortOfDischarge: "JEBEL ALI" }[f];
      expect(printed(f).textContent).toBe(expected);
      [0, 1, 2].forEach((i) => expect(printedOnSheet(i, f).textContent).toBe(expected));
    });
  });

  test("values that belong to the B/L page only do not show on the attached sheets", async () => {
    await openEditor();
    typeIn("Consignor", "ONLY ON BL");
    typeIn("Description", "ALSO ONLY ON BL");
    expect(printed("Consignor").textContent).toBe("ONLY ON BL");
    expect(attachedPage().textContent).not.toMatch(/ONLY ON BL/);
    expect(printedOnSheet(0, "Consignor")).toBeNull();
  });

  test("Job No is for filing only and is not printed anywhere", async () => {
    await openEditor();
    typeIn("JobNo", "SECRET-JOB");
    expect(blPage().textContent).not.toContain("SECRET-JOB");
    expect(attachedPage().textContent).not.toContain("SECRET-JOB");
  });

  test("line breaks typed in a text area are kept on the page", async () => {
    await openEditor();
    typeIn("Consignor", "LINE1\nLINE2\nLINE3");
    expect(printed("Consignor").textContent).toBe("LINE1\nLINE2\nLINE3");
    expect(printed("Consignor").style.whiteSpace).toBe("pre-wrap");
    // a one-line field never wraps
    typeIn("MTDNo", "A B");
    expect(printed("MTDNo").style.whiteSpace).toBe("pre");
    typeSheet(0, "marks", "M1\nM2");
    expect(printedOnSheet(0, "attachedSheetMarks").textContent).toBe("M1\nM2");
  });

  test("the preview follows every keystroke and shows the stored text after a B/L is searched", async () => {
    seedJob("P-1", { Marks: "STORED MARKS\nLINE 2", MTDNo: "MTD-STORED", attachedSheets: [{ id: 1, marks: "SHEET M", description: "SHEET D" }] });
    await openEditor();
    await expectToast(FETCHED, () => search("P-1"));
    expect(printed("Marks").textContent).toBe("STORED MARKS\nLINE 2");
    expect(printed("MTDNo").textContent).toBe("MTD-STORED");
    expect(printedOnSheet(0, "MTDNo").textContent).toBe("MTD-STORED");
    expect(printedOnSheet(0, "attachedSheetMarks").textContent).toBe("SHEET M");
    expect(printedOnSheet(0, "attachedSheetDescription").textContent).toBe("SHEET D");
  });
});

// ============================================================ highlight / click
describe("highlight and click-to-edit", () => {
  test("focusing a field highlights its box on the page and says what is being edited", async () => {
    await openEditor();
    expect(screen.getByText(/Click a spot on the page to edit what prints there/)).toBeTruthy();
    click(input("Consignee"));
    expect(overlay("Consignee").getAttribute("data-active")).toBe("true");
    expect(overlay("Consignor").hasAttribute("data-active")).toBe(false);
    expect(screen.getByText(/Editing “Consignee”/)).toBeTruthy();
    // moving to another field moves the highlight
    click(input("Description"));
    expect(overlay("Consignee").hasAttribute("data-active")).toBe(false);
    expect(overlay("Description").getAttribute("data-active")).toBe("true");
    expect(screen.getByText(/Editing “Description of goods”/)).toBeTruthy();
  });

  test("only one box is highlighted at a time", async () => {
    await openEditor();
    click(input("PortOfLoading"));
    expect(document.querySelectorAll("[data-active]").length).toBe(1);
  });

  test("clicking a box on the page focuses the matching input", async () => {
    await openEditor();
    click(within(blPage()).getByRole("button", { name: "Edit Port of Discharge" }));
    expect(document.activeElement).toBe(input("PortOfDischarge"));
    expect(overlay("PortOfDischarge").getAttribute("data-active")).toBe("true");
    click(overlay("Marks"));
    expect(document.activeElement).toBe(input("Marks"));
  });

  test("every box on the page offers an 'Edit <label>' button", async () => {
    await openEditor();
    expect(within(blPage()).getByRole("button", { name: "Edit Vessel & Voyage No." })).toBeTruthy();
    expect(within(blPage()).getByRole("button", { name: "Edit Description of goods" })).toBeTruthy();
    expect(within(blPage()).getAllByRole("button").length).toBe(Object.keys(std.bl.fields).length);
  });

  test("focusing an attached-sheet textarea switches the preview to the attached sheets and highlights that sheet's box", async () => {
    await openEditor();
    addSheet();
    expect(tab("B/L page").getAttribute("aria-selected")).toBe("true");
    click(sheetBox(1, "description"));
    expect(tab(/Attached sheets/).getAttribute("aria-selected")).toBe("true");
    expect(tab("B/L page").getAttribute("aria-selected")).toBe("false");
    // only the focused sheet's box is highlighted
    const hit = (i) => sheetOverlays()[i].querySelector('[data-overlay="attachedSheetDescription"]');
    expect(hit(1).getAttribute("data-active")).toBe("true");
    expect(hit(0).hasAttribute("data-active")).toBe(false);
    expect(screen.getByText(/Editing “Attached Description”/)).toBeTruthy();
    // and the B/L page is hidden from view
    expect(blPage().style.visibility).toBe("hidden");
    expect(attachedPage().style.visibility).not.toBe("hidden");
  });

  test("focusing a field of the B/L page switches back to the B/L tab", async () => {
    await openEditor();
    click(sheetBox(0, "marks"));
    expect(tab(/Attached sheets/).getAttribute("aria-selected")).toBe("true");
    click(input("Consignor"));
    expect(tab("B/L page").getAttribute("aria-selected")).toBe("true");
  });

  test("clicking a box on an attached sheet focuses that sheet's own textarea", async () => {
    await openEditor();
    addSheet();
    click(tab(/Attached sheets/));
    const box = sheetOverlays()[1].querySelector('[data-overlay="attachedSheetMarks"]');
    click(box);
    expect(document.activeElement).toBe(sheetBox(1, "marks"));
    expect(sheetOverlays()[1].querySelector('[data-overlay="attachedSheetMarks"]').getAttribute("data-active")).toBe("true");
    // a shared box (MTD NO) on the attached page focuses the form's MTD NO input
    click(sheetOverlays()[0].querySelector('[data-overlay="MTDNo"]'));
    expect(document.activeElement).toBe(input("MTDNo"));
  });

  test("the preview tabs switch the visible page", async () => {
    await openEditor();
    click(tab(/Attached sheets/));
    expect(blPage().style.visibility).toBe("hidden");
    expect(attachedPage().style.visibility).not.toBe("hidden");
    click(tab("B/L page"));
    expect(attachedPage().style.visibility).toBe("hidden");
    expect(blPage().style.visibility).not.toBe("hidden");
  });
});

// ================================================================ attached sheets
describe("attached sheets in the preview", () => {
  test("starts with one sheet page; each added sheet is one more page", async () => {
    await openEditor();
    expect(sheetPages().length).toBe(1);
    expect(tab("Attached sheets (1)")).toBeTruthy();
    addSheet();
    addSheet();
    expect(sheetPages().length).toBe(3);
    expect(tab("Attached sheets (3)")).toBeTruthy();
  });

  test("the pages are numbered 'PAGE n OF N' (the n and N text boxes) and renumbered when a sheet is removed", async () => {
    await openEditor();
    addSheet();
    addSheet();
    const nums = () => sheetPages().map((p) => Array.from(p.querySelectorAll("div:not([data-field])")).filter((d) => d.style.left && !d.hasAttribute("data-overlay")).map((d) => [d.textContent, d.style.left]));
    expect(nums()).toEqual([
      [["1", "663px"], ["3", "690px"]],
      [["2", "663px"], ["3", "690px"]],
      [["3", "663px"], ["3", "690px"]],
    ]);
    click(screen.getAllByRole("button", { name: "Remove" })[1]);
    expect(sheetPages().length).toBe(2);
    expect(nums().map((p) => p.map(([t]) => t))).toEqual([["1", "2"], ["2", "2"]]);
    // the B/L page itself carries no page numbers
    expect(blPage().textContent).not.toMatch(/\{n\}|\{total\}/);
  });

  test("each sheet's marks and description print on that sheet's own page", async () => {
    await openEditor();
    addSheet();
    addSheet();
    typeSheet(0, "marks", "MARKS-1");
    typeSheet(1, "marks", "MARKS-2");
    typeSheet(1, "description", "DESC-2");
    typeSheet(2, "description", "DESC-3");
    expect(printedOnSheet(0, "attachedSheetMarks").textContent).toBe("MARKS-1");
    expect(printedOnSheet(1, "attachedSheetMarks").textContent).toBe("MARKS-2");
    expect(printedOnSheet(2, "attachedSheetMarks").textContent).toBe("");
    expect(printedOnSheet(0, "attachedSheetDescription").textContent).toBe("");
    expect(printedOnSheet(1, "attachedSheetDescription").textContent).toBe("DESC-2");
    expect(printedOnSheet(2, "attachedSheetDescription").textContent).toBe("DESC-3");
    // the B/L page never shows the sheets' text
    expect(blPage().textContent).not.toMatch(/MARKS-|DESC-/);
  });

  test("every sheet page has a page break after it except the last", async () => {
    await openEditor();
    addSheet();
    const pages = sheetPages();
    expect(pages[0].style.pageBreakAfter).toBe("always");
    expect(pages[1].style.pageBreakAfter).toBe("auto");
  });
});

// ========================================================= approval stamp / signature
describe("the Approved stamp and the signature", () => {
  const approvedIn = (page) => within(page).queryAllByText("Approved");
  const sigIn = (page) => page.querySelectorAll('img[alt="approval signature"]');
  const signedJob = (jobNo, extra = {}) => seedJob(jobNo, { sign: "true", status: "approved", approvedBy: "boss@gmail.com", ...extra });
  const open = async (jobNo) => {
    await openEditor();
    await expectToast(FETCHED, () => search(jobNo));
  };

  test("a new, unsaved B/L never shows the stamp or the signature, whatever the buttons say", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    await openEditor();
    typeIn("JobNo", "NEW-1");
    expect(approvedIn(blPage()).length + approvedIn(attachedPage()).length).toBe(0);
    expect(sigIn(blPage()).length + sigIn(attachedPage()).length).toBe(0);
  });

  test("an unsigned stored B/L (sign 'false') shows neither", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    seedJob("U-1");
    await open("U-1");
    expect(approvedIn(blPage()).length + approvedIn(attachedPage()).length).toBe(0);
    expect(sigIn(blPage()).length + sigIn(attachedPage()).length).toBe(0);
    expect(screen.queryByText(/Signed · locked/)).toBeNull();
  });

  test.each([["the string 'true'", "true"], ["the old boolean true", true]])(
    "a signed B/L (sign %s) shows the Approved stamp and the signature on the B/L page and on every attached sheet",
    async (_n, sign) => {
      state.data["secure/signature"] = { dataUrl: SIGNATURE };
      signedJob("S-1", { sign, attachedSheets: [{ id: 1, marks: "a", description: "" }, { id: 2, marks: "b", description: "" }] });
      await open("S-1");
      await waitFor(() => expect(sigIn(blPage()).length).toBe(1));
      expect(approvedIn(blPage()).length).toBe(1);
      expect(approvedIn(attachedPage()).length).toBe(2);
      expect(sigIn(attachedPage()).length).toBe(2);
      expect(sigIn(blPage())[0].getAttribute("src")).toBe(SIGNATURE);
      expect(screen.getByText(/Signed · locked/)).toBeTruthy();
    }
  );

  test("Hide stamp hides the Approved stamp only; Hide sign hides the signature only; the buttons toggle back", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    signedJob("S-2");
    await open("S-2");
    await waitFor(() => expect(sigIn(blPage()).length).toBe(1));
    expect(approvedIn(blPage()).length).toBe(1);

    click(screen.getByRole("button", { name: "Hide stamp" }));
    expect(approvedIn(blPage()).length).toBe(0);
    expect(approvedIn(attachedPage()).length).toBe(0);
    expect(sigIn(blPage()).length).toBe(1);
    expect(screen.getByRole("button", { name: "Show stamp" })).toBeTruthy();

    click(screen.getByRole("button", { name: "Hide sign" }));
    expect(sigIn(blPage()).length).toBe(0);
    expect(sigIn(attachedPage()).length).toBe(0);

    click(screen.getByRole("button", { name: "Show stamp" }));
    click(screen.getByRole("button", { name: "Show sign" }));
    expect(approvedIn(blPage()).length).toBe(1);
    expect(sigIn(blPage()).length).toBe(1);
  });

  test("a stored showSignature/showStamp false opens with the stamp and signature off", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    signedJob("S-3", { showSignature: false, showStamp: false });
    await open("S-3");
    await new Promise((r) => setTimeout(r, 30));
    expect(approvedIn(blPage()).length).toBe(0);
    expect(sigIn(blPage()).length).toBe(0);
    expect(screen.getByRole("button", { name: "Show sign" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show stamp" })).toBeTruthy();
  });

  test("without a signature document the stamp shows but there is no signature image", async () => {
    signedJob("S-4");
    await open("S-4");
    expect(approvedIn(blPage()).length).toBe(1);
    expect(sigIn(blPage()).length).toBe(0);
    expect(sigIn(attachedPage()).length).toBe(0);
  });

  test("the signature appears when the admin's signature image arrives later", async () => {
    signedJob("S-5");
    await open("S-5");
    expect(sigIn(blPage()).length).toBe(0);
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    act(() => fake.notify());
    await waitFor(() => expect(sigIn(blPage()).length).toBe(1));
  });

  test("the approval follows the STORED document: typing another Job No into a signed B/L's form removes it", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    signedJob("S-6");
    await open("S-6");
    await waitFor(() => expect(sigIn(blPage()).length).toBe(1));
    typeIn("JobNo", "S-6-COPY");
    expect(approvedIn(blPage()).length).toBe(0);
    expect(sigIn(blPage()).length).toBe(0);
    typeIn("JobNo", "s-6"); // the same Job No in another case is still that B/L
    expect(approvedIn(blPage()).length).toBe(1);
  });

  test("opening an unsigned B/L after a signed one removes the stamp and the signature", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    signedJob("S-7");
    seedJob("U-7");
    await open("S-7");
    await waitFor(() => expect(sigIn(blPage()).length).toBe(1));
    await expectToast(FETCHED, () => search("U-7"));
    expect(approvedIn(blPage()).length).toBe(0);
    expect(sigIn(blPage()).length).toBe(0);
  });

  test("a B/L that is approved while it is open gets the stamp at once (the document is watched live)", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    const id = seedJob("L-1");
    await open("L-1");
    expect(approvedIn(blPage()).length).toBe(0);
    state.data[`bldraft/${id}`] = { ...state.data[`bldraft/${id}`], sign: "true", status: "approved" };
    act(() => fake.notify());
    await waitFor(() => expect(approvedIn(blPage()).length).toBe(1));
    await waitFor(() => expect(sigIn(blPage()).length).toBe(1));
  });

  test("a signed B/L printed from the editor carries the stamp and the signature", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    signedJob("S-8");
    await open("S-8");
    await waitFor(() => expect(sigIn(blPage()).length).toBe(1));
    click(screen.getByRole("button", { name: "Print" }));
    const el = global.__printed[0].element;
    expect(within(el).getAllByText("Approved").length).toBe(1);
    expect(el.querySelectorAll('img[alt="approval signature"]').length).toBe(1);
  });
});

// ========================================================= the admin's stamp picture in the editor
describe("the admin's stamp picture and signature, together", () => {
  const STAMP_IMG = "data:image/png;base64,STAMPPIC";
  const approvedIn = (page) => within(page).queryAllByText("Approved");
  const sigIn = (page) => page.querySelectorAll('img[alt="approval signature"]');
  const stampIn = (page) => page.querySelectorAll('img[alt="approval stamp"]');
  const signedJob = (jobNo, extra = {}) => seedJob(jobNo, { sign: "true", status: "approved", approvedBy: "boss@gmail.com", ...extra });
  const open = async (jobNo) => {
    await openEditor();
    await expectToast(FETCHED, () => search(jobNo));
  };

  test("a stored stamp picture is shown instead of the built-in Approved box, next to the signature", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    state.data["secure/stamp"] = { dataUrl: STAMP_IMG };
    signedJob("ST-1");
    await open("ST-1");
    await waitFor(() => expect(stampIn(blPage()).length).toBe(1));
    expect(stampIn(blPage())[0].getAttribute("src")).toBe(STAMP_IMG);
    expect(approvedIn(blPage()).length).toBe(0);
    expect(sigIn(blPage()).length).toBe(1);
    // the attached page too
    expect(stampIn(attachedPage()).length).toBe(1);
  });

  test("without a stored stamp picture the built-in Approved box shows", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    signedJob("ST-2");
    await open("ST-2");
    await waitFor(() => expect(sigIn(blPage()).length).toBe(1));
    expect(stampIn(blPage()).length).toBe(0);
    expect(approvedIn(blPage()).length).toBe(1);
  });

  test("Hide stamp hides the stamp picture, Hide sign the signature; each independently", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    state.data["secure/stamp"] = { dataUrl: STAMP_IMG };
    signedJob("ST-3");
    await open("ST-3");
    await waitFor(() => expect(stampIn(blPage()).length).toBe(1));
    click(screen.getByRole("button", { name: "Hide stamp" }));
    expect(stampIn(blPage()).length).toBe(0);
    expect(approvedIn(blPage()).length).toBe(0); // hidden means hidden, not "fall back to the built-in one"
    expect(sigIn(blPage()).length).toBe(1);
    click(screen.getByRole("button", { name: "Show stamp" }));
    click(screen.getByRole("button", { name: "Hide sign" }));
    expect(sigIn(blPage()).length).toBe(0);
    expect(stampIn(blPage()).length).toBe(1);
  });

  test("an unsaved or unapproved B/L shows neither picture", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    state.data["secure/stamp"] = { dataUrl: STAMP_IMG };
    await openEditor();
    expect(stampIn(blPage()).length).toBe(0);
    expect(sigIn(blPage()).length).toBe(0);
  });

  test("the stamp picture appears when it arrives later, and goes back to the built-in one when removed", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    signedJob("ST-4");
    await open("ST-4");
    await waitFor(() => expect(approvedIn(blPage()).length).toBe(1));
    await act(async () => {
      state.data["secure/stamp"] = { dataUrl: STAMP_IMG };
      fake.notify && fake.notify();
    });
    await waitFor(() => expect(stampIn(blPage()).length).toBe(1));
    await act(async () => {
      delete state.data["secure/stamp"];
      fake.notify && fake.notify();
    });
    await waitFor(() => expect(approvedIn(blPage()).length).toBe(1));
    expect(stampIn(blPage()).length).toBe(0);
  });

  test("printing sends the stamp picture and the signature (and no overlay) to the printer", async () => {
    state.data["secure/signature"] = { dataUrl: SIGNATURE };
    state.data["secure/stamp"] = { dataUrl: STAMP_IMG };
    signedJob("ST-5");
    await open("ST-5");
    await waitFor(() => expect(stampIn(blPage()).length).toBe(1));
    click(screen.getByRole("button", { name: "Print" }));
    const el = global.__printed[0].element;
    expect(el.querySelectorAll('img[alt="approval stamp"]').length).toBe(1);
    expect(el.querySelectorAll('img[alt="approval signature"]').length).toBe(1);
    expect(within(el).queryAllByText("Approved").length).toBe(0);
    expect(el.querySelector("[data-overlay]")).toBeNull();
  });
});

// ========================================================== stamp / hide buttons
describe("the stamp buttons and Hide / Show", () => {
  const stampButton = (name) => screen.getByRole("button", { name });
  const pressed = () => ["As printed", "Bl Draft", "Original"].filter((n) => stampButton(n).getAttribute("aria-pressed") === "true");
  const stampBox = () => Array.from(blPage().querySelectorAll("div.absolute")).find((d) => d.style.left === `${std.bl.stamp.x}px` && d.style.top === `${std.bl.stamp.y}px`);

  test("starts on 'As printed': no stamp text and no cover box", async () => {
    await openEditor();
    expect(pressed()).toEqual(["As printed"]);
    expect(blPage().textContent).not.toMatch(/BL DRAFT|ORIGINAL/);
    expect(stampBox()).toBeUndefined();
  });

  test("'Bl Draft' prints BL DRAFT over NON-NEGOTIABLE, 'Original' prints ORIGINAL, 'As printed' clears it", async () => {
    await openEditor();
    click(stampButton("Bl Draft"));
    expect(pressed()).toEqual(["Bl Draft"]);
    expect(within(blPage()).getByText("BL DRAFT")).toBeTruthy();
    expect(blPage().textContent).not.toContain("ORIGINAL");
    expect(stampBox().style.background).toMatch(/#fff|rgb\(255, 255, 255\)/); // covers the pre-printed words

    click(stampButton("Original"));
    expect(pressed()).toEqual(["Original"]);
    expect(within(blPage()).getByText("ORIGINAL")).toBeTruthy();
    expect(blPage().textContent).not.toContain("BL DRAFT");

    click(stampButton("As printed"));
    expect(pressed()).toEqual(["As printed"]);
    expect(blPage().textContent).not.toMatch(/BL DRAFT|ORIGINAL/);
    expect(stampBox()).toBeUndefined();
  });

  test("the stamp is on the B/L page only, never on the attached sheets", async () => {
    await openEditor();
    click(stampButton("Original"));
    expect(attachedPage().textContent).not.toMatch(/ORIGINAL|BL DRAFT/);
  });

  test("Hide removes the form background on both pages and keeps the typed text; Show brings it back", async () => {
    await openEditor();
    typeIn("Consignor", "VISIBLE CO");
    typeSheet(0, "marks", "VISIBLE MARKS");
    expect(bgImage(blPage()).hidden).toBe(false);
    expect(bgImage(attachedPage()).hidden).toBe(false);
    click(screen.getByRole("button", { name: "Hide" }));
    expect(bgImage(blPage()).hidden).toBe(true);
    expect(bgImage(attachedPage()).hidden).toBe(true);
    expect(printed("Consignor").textContent).toBe("VISIBLE CO");
    expect(printedOnSheet(0, "attachedSheetMarks").textContent).toBe("VISIBLE MARKS");
    click(screen.getByRole("button", { name: "Show" }));
    expect(bgImage(blPage()).hidden).toBe(false);
    expect(bgImage(attachedPage()).hidden).toBe(false);
  });

  test("with the form hidden a white box covers the pre-printed NON-NEGOTIABLE and no stamp text is drawn", async () => {
    await openEditor();
    click(stampButton("Original"));
    click(screen.getByRole("button", { name: "Hide" }));
    expect(stampBox()).toBeDefined();
    expect(blPage().textContent).not.toContain("ORIGINAL");
    click(screen.getByRole("button", { name: "Show" }));
    expect(within(blPage()).getByText("ORIGINAL")).toBeTruthy();
  });

  test("the stamp choice is saved with the B/L and restored when it is searched", async () => {
    await openEditor();
    typeIn("JobNo", "ST-1");
    click(stampButton("Bl Draft"));
    await expectToast(SAVED, () => click(screen.getByRole("button", { name: "Save" })));
    expect(state.data[`bldraft/${UANNA}__ST-1`].typeText).toBe("bl");
    click(stampButton("As printed"));
    await expectToast(FETCHED, () => search("ST-1"));
    expect(pressed()).toEqual(["Bl Draft"]);
    expect(within(blPage()).getByText("BL DRAFT")).toBeTruthy();
  });
});

// ================================================================== layouts
describe("layouts", () => {
  const WIDE = {
    name: "Wide letterhead",
    pages: {
      bl: {
        image: SCAN,
        fields: { Consignor: { x: 111, y: 222, w: 300, h: 40 } },
        statics: [],
      },
    },
  };
  const SIDE = {
    name: "Side sheets",
    pages: {
      attached: {
        image: "data:image/jpeg;base64,BBBB",
        fields: { attachedSheetMarks: { x: 11, y: 22, w: 100, h: 200 }, MTDNo: { x: 5, y: 6, w: 50, h: 10 } },
        statics: [{ x: 300, y: 400, text: "{n}/{total}" }],
      },
    },
  };
  const openWith = async () => {
    state.data["bltemplates/wide"] = WIDE;
    state.data["bltemplates/side"] = SIDE;
    await openEditor();
    await screen.findByRole("option", { name: "Wide letterhead" });
  };
  const choose = (id) => act(() => { fireEvent.change(layoutSelect(), { target: { value: id } }); });

  test("the Layout select lists the built-in layout and the admin's layouts", async () => {
    await openWith();
    const names = Array.from(layoutSelect().querySelectorAll("option")).map((o) => o.textContent);
    expect(names).toEqual(["Standard MTD B/L", "Side sheets", "Wide letterhead"]);
    expect(layoutSelect().value).toBe("standard");
  });

  test("choosing a layout moves the text to that layout's box and swaps the scan", async () => {
    await openWith();
    typeIn("Consignor", "HELLO");
    const stdScan = bgImage(blPage()).getAttribute("src");
    expect(stdScan).not.toBe(SCAN);
    choose("wide");
    const el = printed("Consignor");
    expect([el.style.left, el.style.top, el.style.width, el.style.height]).toEqual(["111px", "222px", "300px", "40px"]);
    expect(el.textContent).toBe("HELLO");
    expect(bgImage(blPage()).getAttribute("src")).toBe(SCAN);
    // the overlay box moved with it
    expect(overlay("Consignor").style.left).toBe("109px");
    // the attached sheet was not customised, so it keeps the standard layout
    expect(printedOnSheet(0, "MTDNo")).not.toBeNull();
    expect(bgImage(attachedPage()).getAttribute("src")).not.toBe(SCAN);
    // and back to standard
    choose("standard");
    expect(printed("Consignor").style.left).toBe(`${std.bl.fields.Consignor.x}px`);
    expect(bgImage(blPage()).getAttribute("src")).toBe(stdScan);
  });

  test("a layout can customise the attached sheets: scan, boxes and the page-number text", async () => {
    await openWith();
    addSheet();
    typeSheet(1, "marks", "M2");
    choose("side");
    expect(bgImage(attachedPage()).getAttribute("src")).toBe("data:image/jpeg;base64,BBBB");
    const el = printedOnSheet(1, "attachedSheetMarks");
    expect([el.style.left, el.style.top, el.style.width]).toEqual(["11px", "22px", "100px"]);
    // fields the layout does not place are not drawn
    expect(printedOnSheet(1, "attachedSheetDescription")).toBeNull();
    expect(printedOnSheet(1, "PortOfLoading")).toBeNull();
    // the layout's own text for the page numbers
    const nums = sheetPages().map((p) => Array.from(p.querySelectorAll("div.absolute")).find((d) => d.style.left === "300px").textContent);
    expect(nums).toEqual(["1/2", "2/2"]);
    // the B/L page is still the standard one
    expect(printed("Consignor")).not.toBeNull();
  });

  test("values the chosen layout does not print are listed in a warning", async () => {
    await openWith();
    typeIn("GrossWeight", "5 KGS");
    expect(screen.queryByText(/This layout does not print/)).toBeNull();
    choose("wide");
    expect(screen.getByText(/This layout does not print:.*GrossWeight/)).toBeTruthy();
    expect(printed("GrossWeight")).toBeNull();
    expect(overlay("GrossWeight")).toBeNull();
    choose("standard");
    expect(screen.queryByText(/This layout does not print/)).toBeNull();
  });

  test("the chosen layout is saved with the B/L (templateId) and restored when it is searched", async () => {
    await openWith();
    typeIn("JobNo", "L1");
    typeIn("Consignor", "LAYOUT CO");
    choose("wide");
    await expectToast(SAVED, () => click(screen.getByRole("button", { name: "Save" })));
    expect(state.data[`bldraft/${UANNA}__L1`].templateId).toBe("wide");

    choose("standard");
    await expectToast(FETCHED, () => search("L1"));
    expect(layoutSelect().value).toBe("wide");
    expect(printed("Consignor").style.left).toBe("111px");
    expect(bgImage(blPage()).getAttribute("src")).toBe(SCAN);
  });

  test("a B/L saved without choosing anything uses the standard layout", async () => {
    await openWith();
    typeIn("JobNo", "L2");
    await expectToast(SAVED, () => click(screen.getByRole("button", { name: "Save" })));
    expect(state.data[`bldraft/${UANNA}__L2`].templateId).toBe("standard");
  });

  test("an older B/L without a templateId opens on the standard layout", async () => {
    await openWith();
    seedJob("L3");
    choose("wide");
    await expectToast(FETCHED, () => search("L3"));
    expect(layoutSelect().value).toBe("standard");
    expect(printed("Consignor").style.left).toBe(`${std.bl.fields.Consignor.x}px`);
  });

  test("a B/L that points at a deleted layout falls back to the standard one", async () => {
    seedJob("OLD", { templateId: "gone" });
    await openEditor();
    await expectToast(FETCHED, () => search("OLD"));
    expect(printed("Consignor").style.left).toBe(`${std.bl.fields.Consignor.x}px`);
    expect(bgImage(blPage()).getAttribute("src")).not.toBe(SCAN);
  });

  test("a layout the admin adds while the editor is open appears in the list", async () => {
    await openEditor();
    expect(Array.from(layoutSelect().querySelectorAll("option")).map((o) => o.textContent)).toEqual(["Standard MTD B/L"]);
    state.data["bltemplates/late"] = { ...WIDE, name: "Late layout" };
    act(() => fake.notify());
    await screen.findByRole("option", { name: "Late layout" });
  });

  test("a layout document without a name or pages is ignored", async () => {
    state.data["bltemplates/broken"] = { name: "", pages: {} };
    state.data["bltemplates/nopages"] = { name: "No pages" };
    await openEditor();
    await new Promise((r) => setTimeout(r, 30));
    expect(Array.from(layoutSelect().querySelectorAll("option")).map((o) => o.textContent)).toEqual(["Standard MTD B/L"]);
  });
});

// ============================================================== text that does not fit
describe("text that does not fit", () => {
  // jsdom has no layout: give the printed text boxes a measurable size. Each line is 12px tall at a
  // 10px font and scales with the font size; a box is as tall as its style.height says.
  let restore;
  beforeEach(() => {
    const proto = HTMLElement.prototype;
    const sh = Object.getOwnPropertyDescriptor(proto, "scrollHeight");
    const ch = Object.getOwnPropertyDescriptor(proto, "clientHeight");
    Object.defineProperty(proto, "scrollHeight", {
      configurable: true,
      get() {
        if (!this.dataset || !this.dataset.field) return 0;
        const lines = this.textContent ? this.textContent.split("\n").length : 0;
        return lines * 12 * ((parseFloat(this.style.fontSize) || 10) / 10);
      },
    });
    Object.defineProperty(proto, "clientHeight", {
      configurable: true,
      get() {
        return this.dataset && this.dataset.field ? parseFloat(this.style.height) : 0;
      },
    });
    restore = () => {
      if (sh) Object.defineProperty(proto, "scrollHeight", sh);
      else delete proto.scrollHeight;
      if (ch) Object.defineProperty(proto, "clientHeight", ch);
      else delete proto.clientHeight;
    };
  });
  afterEach(() => restore());

  const lines = (n) => Array.from({ length: n }, (_, i) => String(i + 1)).join("\n");
  const size = (el) => parseFloat(el.style.fontSize);
  // role=alert is also used by toasts; this is the red "Too much text" warning
  const overflowAlert = () => screen.queryAllByRole("alert").find((a) => /Too much text/.test(a.textContent));

  test("text that fits keeps the normal size and shows no warning", async () => {
    await openEditor();
    typeIn("Consignor", "1\n2\n3");
    expect(size(printed("Consignor"))).toBe(10);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("slightly too long text shrinks to fit instead of overflowing", async () => {
    await openEditor();
    // The Consignor box is 59px tall: 5 lines = 60px at a 10px font, 57px at 9.5px.
    typeIn("Consignor", lines(5));
    expect(size(printed("Consignor"))).toBeLessThan(10);
    expect(size(printed("Consignor"))).toBeGreaterThanOrEqual(7);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("text that cannot fit even at the smallest size is flagged before printing", async () => {
    await openEditor();
    typeIn("Consignor", lines(10));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Too much text to fit when printed: Consignor\./);
    expect(size(printed("Consignor"))).toBe(7);
  });

  test("the warning goes away when the text is shortened", async () => {
    await openEditor();
    typeIn("Consignor", lines(10));
    await screen.findByRole("alert");
    typeIn("Consignor", "short");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(size(printed("Consignor"))).toBe(10);
  });

  test("several overflowing boxes are all named, once each", async () => {
    await openEditor();
    typeIn("Consignor", lines(10));
    typeIn("Marks", lines(80));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Consignor/);
    expect(alert.textContent).toMatch(/Marks and Numbers/);
    expect(screen.getAllByRole("alert").length).toBe(1);
  });

  test("an attached sheet that overflows is flagged, and removing that sheet clears the warning", async () => {
    await openEditor();
    addSheet();
    typeSheet(1, "marks", lines(200));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Attached Marks/);
    expect(size(printedOnSheet(1, "attachedSheetMarks"))).toBe(7);
    expect(size(printedOnSheet(0, "attachedSheetMarks"))).toBe(10);
    click(screen.getAllByRole("button", { name: "Remove" })[1]);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  test("a stored B/L with too much text warns as soon as it is opened", async () => {
    seedJob("BIG-1", { Consignor: lines(12) });
    await openEditor();
    await expectToast(FETCHED, () => search("BIG-1"));
    await waitFor(() => expect(overflowAlert()).toBeTruthy());
    expect(overflowAlert().textContent).toMatch(/Consignor/);
  });
});

// ==================================================================== printing
describe("printing hands the printer only the page", () => {
  const printButton = () => screen.getByRole("button", { name: "Print" });

  test("the element passed to react-to-print is the B/L page itself, with no highlight or click layer inside", async () => {
    await openEditor();
    typeIn("Consignor", "PRINT ME");
    click(input("Consignee")); // highlights a box on screen
    expect(blPage().querySelector('[data-active="true"]')).not.toBeNull();
    click(printButton());
    expect(global.__printed.length).toBe(1);
    const { element, pageStyle } = global.__printed[0];
    expect(blPage().contains(element)).toBe(true);
    expect(element.querySelector('[data-field="Consignor"]').textContent).toBe("PRINT ME");
    expect(element.querySelector("[data-overlay]")).toBeNull();
    expect(element.querySelector('[data-active="true"]')).toBeNull();
    expect(element.querySelector('[role="button"]')).toBeNull();
    expect(element.querySelector("[data-sheet]")).toBeNull();
    expect(pageStyle).toMatch(/size: A4/);
    expect(pageStyle).toMatch(/margin: 0/);
  });

  test("the printed element is the A4 page (21cm x 29.7cm)", async () => {
    await openEditor();
    click(printButton());
    const { element } = global.__printed[0];
    expect([element.style.width, element.style.height]).toEqual(["21cm", "29.7cm"]);
  });

  test("with the attached tab showing, Print sends every attached sheet (and not the B/L)", async () => {
    await openEditor();
    typeIn("Consignor", "NOT ON SHEETS");
    addSheet();
    typeSheet(0, "marks", "SHEET ONE");
    typeSheet(1, "marks", "SHEET TWO");
    click(tab(/Attached sheets/));
    click(printButton());
    expect(global.__printed.length).toBe(1);
    const { element } = global.__printed[0];
    expect(attachedPage().contains(element)).toBe(true);
    expect(Array.from(element.querySelectorAll('[data-field="attachedSheetMarks"]')).map((d) => d.textContent)).toEqual(["SHEET ONE", "SHEET TWO"]);
    expect(element.querySelectorAll("[data-sheet]").length).toBe(2);
    expect(element.textContent).not.toContain("NOT ON SHEETS");
    expect(element.querySelector("[data-overlay]")).toBeNull();
    expect(element.querySelector('[role="button"]')).toBeNull();
  });

  test("the stamp and the hidden form background are part of what is printed", async () => {
    await openEditor();
    click(screen.getByRole("button", { name: "Original" }));
    click(screen.getByRole("button", { name: "Hide" }));
    click(screen.getByRole("button", { name: "Show" }));
    click(printButton());
    const { element } = global.__printed[0];
    expect(within(element).getByText("ORIGINAL")).toBeTruthy();
    expect(element.querySelector('img[alt="Form background"]').hidden).toBe(false);
    click(screen.getByRole("button", { name: "Hide" }));
    click(printButton());
    expect(global.__printed[1].element.querySelector('img[alt="Form background"]').hidden).toBe(true);
  });

  test("printing changes nothing in the form and writes nothing", async () => {
    await openEditor();
    typeIn("Consignor", "STAY");
    click(printButton());
    expect(input("Consignor").value).toBe("STAY");
    expect(state.writes.filter((w) => w.path.startsWith("bldraft/"))).toEqual([]);
  });
});
