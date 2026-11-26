/*
 * The layout designer. It is the admin screen's "Document setup" tab (the first one): upload a scan,
 * place each field by clicking its cell, drag / resize / type numbers, name the layout and save it
 * into the Firestore collection bltemplates { name, pages, updatedBy, updatedAt }.
 * Only the admin sees it, because the whole /admin screen is admin-only.
 *
 * Image decoding needs a real browser canvas, so utils/image is replaced by fakes that behave the
 * same way (a fake line mask with one ruled cell; a fake "compression").
 */
import React from "react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "react-toastify";

jest.mock("firebase/firestore", () => require("../../testHelpers/fakeFirebase").firestore);
jest.mock("firebase/auth", () => require("../../testHelpers/fakeFirebase").auth);
jest.mock("../../services/firebase", () => require("../../testHelpers/fakeFirebase").services);
jest.mock("react-to-print", () => ({
  __esModule: true,
  useReactToPrint: () => () => {},
  default: () => null,
}));

// 1 mask pixel == 1 page pixel. One ruled cell spans (50,100)-(350,200).
let mockNoMask = false;
jest.mock("../../utils/image", () => {
  const mockMask = () => {
    const w = 794;
    const h = 1123;
    const H = new Uint8Array(w * h);
    const V = new Uint8Array(w * h);
    for (let x = 50; x <= 350; x++) {
      H[100 * w + x] = 1;
      H[200 * w + x] = 1;
    }
    for (let y = 100; y <= 200; y++) {
      V[y * w + 50] = 1;
      V[y * w + 350] = 1;
    }
    return { H, V, w, h };
  };
  return {
    loadLineMasks: () => Promise.resolve(mockNoMask ? null : mockMask()),
    compressImage: async (file) => {
      if (!/^image\//.test(file.type)) throw new Error("Please choose a JPG, PNG or WebP image.");
      return { dataUrl: "data:image/jpeg;base64,NEWSCAN", notA4: file.name === "wide.png" };
    },
  };
});

const fake = require("../../testHelpers/fakeFirebase");
const { state, uidOf } = fake;
const App = require("../../App").default;
const { PAGE_H, PAGE_W, STANDARD_TEMPLATE } = require("../../templates/standard");

if (!window.crypto || !window.crypto.getRandomValues) {
  Object.defineProperty(window, "crypto", { value: require("crypto").webcrypto, configurable: true });
}

const ADMIN = "admin@bd.test";
const STAFF = "anna@bd.test";
const std = STANDARD_TEMPLATE.pages;

const profile = (email, role) => {
  state.users[email] = { password: "Secret#123", uid: uidOf(email) };
  state.data[`users/${uidOf(email)}`] = {
    email,
    role,
    active: true,
    mustChangePassword: false,
    createdBy: uidOf(ADMIN),
    createdAt: "2026-01-01T00:00:00.000Z",
  };
};

let realConsoleError;
beforeEach(() => {
  mockNoMask = false;
  fake.reset();
  profile(ADMIN, "admin");
  profile(STAFF, "user");
  // every element reports a page-sized box at (0,0), so a client coordinate == a page coordinate
  jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => ({
    left: 0,
    top: 0,
    right: PAGE_W,
    bottom: PAGE_H,
    width: PAGE_W,
    height: PAGE_H,
  }));
  realConsoleError = console.error;
  jest.spyOn(console, "error").mockImplementation((...args) => {
    if (/not wrapped in act|ReactDOM.render is no longer|not configured to support act/.test(String(args[0]))) return;
    realConsoleError(...args);
  });
});
afterEach(() => {
  toast.dismiss();
  jest.restoreAllMocks();
});

// ------------------------------------------------------------------ helpers
const open = async (email = ADMIN) => {
  state.currentUser = { uid: uidOf(email), email };
  render(
    <MemoryRouter initialEntries={["/admin"]}>
      <App />
    </MemoryRouter>
  );
  await screen.findByRole("heading", { name: "B/L layouts" });
  await act(async () => {}); // let the first scan's line mask load
};
const canvas = () => screen.getByTestId("designer-canvas");
const box = (name) => document.querySelector(`[data-box="${name}"]`);
const px = (el, prop) => parseFloat(el.style[prop]);
const bg = () => document.querySelector('img[alt="Form background"]');
const upload = async (name = "scan.png") => {
  const file = new File(["x"], name, { type: "image/png" });
  fireEvent.change(screen.getByTestId("scan-input"), { target: { files: [file] } });
  await waitFor(() => expect(bg().getAttribute("src")).toContain("NEWSCAN"));
  await act(async () => {}); // the new scan's line mask
};
const clickAt = (x, y) => {
  fireEvent.mouseDown(canvas(), { clientX: x, clientY: y });
  fireEvent.mouseUp(window, { clientX: x, clientY: y });
};
const clearBoxes = () => userEvent.click(screen.getByRole("button", { name: "Clear all boxes" }));
const pick = (label) => userEvent.click(screen.getByRole("button", { name: new RegExp(`${label}$`) }));
const setName = (v) => fireEvent.change(screen.getByLabelText("Name"), { target: { value: v } });
const save = () => userEvent.click(screen.getByRole("button", { name: "Save layout" }));
const saved = () => Object.entries(state.extra.bltemplates || {});
const tab = (name) => userEvent.click(screen.getByRole("tab", { name }));
const optionTexts = (select) => Array.from(select.options).map((o) => o.textContent);
const armedHint = () => screen.getByText(/Click inside the cell where/);

// ======================================================================= access
describe("access", () => {
  test("the admin gets the designer as the first tab of the admin screen", async () => {
    await open();
    expect(screen.getByRole("button", { name: "Document setup" }).className).toMatch(/bg-blue-600/);
    expect(screen.getByLabelText("Layout")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Upload a scan" })).toBeTruthy();
    expect(screen.getByText("Using the built-in scan.")).toBeTruthy();
    expect(canvas()).toBeTruthy();
  });

  test("a staff member who opens /admin gets no designer and cannot write layouts", async () => {
    state.currentUser = { uid: uidOf(STAFF), email: STAFF };
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <App />
      </MemoryRouter>
    );
    await screen.findByText(/not authorized/i);
    expect(screen.queryByText("B/L layouts")).toBeNull();
    expect(screen.queryByTestId("designer-canvas")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save layout" })).toBeNull();
    expect(state.writes).toEqual([]);
  });

  test("it is only reachable through the admin screen: the staff screen has no layout editor", async () => {
    state.currentUser = { uid: uidOf(STAFF), email: STAFF };
    render(
      <MemoryRouter initialEntries={["/user"]}>
        <App />
      </MemoryRouter>
    );
    await screen.findByText("Logout");
    expect(screen.queryByText("B/L layouts")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save layout" })).toBeNull();
    expect(screen.queryByTestId("scan-input")).toBeNull();
  });

  test("it starts as a copy of the Standard boxes with the built-in scan and sample text", async () => {
    await open();
    expect(bg().getAttribute("src")).toBe(std.bl.image);
    Object.entries(std.bl.fields).forEach(([name, b]) => {
      expect([px(box(name), "left"), px(box(name), "top"), px(box(name), "width"), px(box(name), "height")]).toEqual([b.x, b.y, b.w, b.h]);
    });
    expect(document.querySelector('[data-field="Consignor"]').textContent).toContain("ACME EXPORTS");
    expect(screen.getByText(`(${Object.keys(std.bl.fields).length}/${Object.keys(std.bl.fields).length})`, { exact: false })).toBeTruthy();
  });
});

// ============================================================== uploading a scan
describe("uploading a scan", () => {
  test("the uploaded image replaces the built-in scan on that page only", async () => {
    await open();
    await upload();
    expect(screen.getByText("Using your uploaded scan.")).toBeTruthy();
    tab("Attached sheet");
    expect(screen.getByText("Using the built-in scan.")).toBeTruthy();
    expect(bg().getAttribute("src")).toBe(std.attached.image);
    tab("B/L page");
    expect(bg().getAttribute("src")).toContain("NEWSCAN");
  });

  test("the attached sheet can have a scan of its own", async () => {
    await open();
    tab("Attached sheet");
    await upload();
    expect(screen.getByText("Using your uploaded scan.")).toBeTruthy();
    tab("B/L page");
    expect(screen.getByText("Using the built-in scan.")).toBeTruthy();
  });

  test("a file that is not an image is rejected with a message and the scan stays", async () => {
    await open();
    fireEvent.change(screen.getByTestId("scan-input"), {
      target: { files: [new File(["x"], "a.pdf", { type: "application/pdf" })] },
    });
    expect(await screen.findByText(/choose a JPG, PNG or WebP/)).toBeTruthy();
    expect(screen.getByText("Using the built-in scan.")).toBeTruthy();
  });

  test("a scan that is not A4-shaped is accepted with a warning that it will be stretched", async () => {
    await open();
    await upload("wide.png");
    expect(await screen.findByText(/not A4-shaped/)).toBeTruthy();
  });

  test("a dropped file is taken like a chosen one", async () => {
    await open();
    const file = new File(["x"], "drop.png", { type: "image/png" });
    fireEvent.drop(screen.getByText("Using the built-in scan."), { dataTransfer: { files: [file] } });
    await waitFor(() => expect(bg().getAttribute("src")).toContain("NEWSCAN"));
  });

  test("'Use built-in' goes back to the standard scan", async () => {
    await open();
    await upload();
    userEvent.click(screen.getByRole("button", { name: "Use built-in" }));
    expect(screen.getByText("Using the built-in scan.")).toBeTruthy();
    expect(bg().getAttribute("src")).toBe(std.bl.image);
    expect(screen.queryByRole("button", { name: "Use built-in" })).toBeNull();
  });

  test("uploading writes nothing until the layout is saved", async () => {
    await open();
    await upload();
    expect(state.writes).toEqual([]);
  });
});

// ==================================================== placing fields by clicking
describe("placing fields by clicking their cell", () => {
  test("a click inside a cell makes a box that starts at the click and stops at the cell edges", async () => {
    await open();
    await upload();
    clearBoxes();
    expect(box("Consignor")).toBeNull();
    // the first field is already picked, ready to place
    expect(armedHint()).toBeTruthy();
    clickAt(80, 130);
    const b = box("Consignor"); // first field in the guided order
    expect(px(b, "left")).toBeCloseTo(80, 0);
    expect(px(b, "top")).toBeCloseTo(130, 0);
    expect(px(b, "width")).toBeCloseTo(350 - 3 - 80, 0);
    expect(px(b, "height")).toBeCloseTo(200 - 2 - 130, 0);
  });

  test("after placing one field the next unplaced one is picked automatically", async () => {
    await open();
    await upload();
    clearBoxes();
    expect(armedHint()).toHaveTextContent("Consignor");
    clickAt(80, 130);
    expect(armedHint()).toHaveTextContent("Consignee");
    clickAt(90, 140);
    expect(box("Consignee")).not.toBeNull();
    expect(armedHint()).toHaveTextContent("Notify party");
  });

  test("dragging draws a custom box instead of snapping", async () => {
    await open();
    await upload();
    clearBoxes();
    fireEvent.mouseDown(canvas(), { clientX: 400, clientY: 400 });
    fireEvent.mouseMove(window, { clientX: 500, clientY: 450 });
    fireEvent.mouseUp(window, { clientX: 500, clientY: 450 });
    const b = box("Consignor");
    expect([px(b, "left"), px(b, "top"), px(b, "width"), px(b, "height")]).toEqual([400, 400, 100, 50]);
  });

  test("a box can be drawn from the bottom right to the top left", async () => {
    await open();
    clearBoxes();
    fireEvent.mouseDown(canvas(), { clientX: 500, clientY: 450 });
    fireEvent.mouseMove(window, { clientX: 400, clientY: 400 });
    fireEvent.mouseUp(window, { clientX: 400, clientY: 400 });
    const b = box("Consignor");
    expect([px(b, "left"), px(b, "top"), px(b, "width"), px(b, "height")]).toEqual([400, 400, 100, 50]);
  });

  test("without line detection a click still places a usable default box", async () => {
    mockNoMask = true;
    await open();
    await upload();
    clearBoxes();
    clickAt(80, 130);
    expect(px(box("Consignor"), "width")).toBeGreaterThan(50);
  });

  test("a box is never placed outside the page", async () => {
    mockNoMask = true;
    await open();
    clearBoxes();
    clickAt(PAGE_W - 5, PAGE_H - 5);
    const b = box("Consignor");
    expect(px(b, "left") + px(b, "width")).toBeLessThanOrEqual(PAGE_W);
    expect(px(b, "top") + px(b, "height")).toBeLessThanOrEqual(PAGE_H);
  });

  test("clicking the page with no field picked just deselects", async () => {
    await open();
    pick("Consignor");
    expect(screen.getByLabelText("Left")).toBeTruthy();
    clickAt(5, 5);
    expect(screen.queryByLabelText("Left")).toBeNull();
    expect(Object.keys(std.bl.fields).every((n) => box(n))).toBe(true); // nothing was added or removed
  });

  test("a field that is already placed is not 'armed': picking it shows its numbers, not the click hint", async () => {
    await open();
    pick("Consignor");
    expect(screen.queryByText(/Click inside the cell where/)).toBeNull();
    expect(screen.getByLabelText("Left")).toHaveValue(std.bl.fields.Consignor.x);
  });

  test("a field from 'More fields' can be placed on the page too", async () => {
    await open();
    clearBoxes();
    userEvent.click(screen.getByText("More fields"));
    userEvent.click(screen.getByRole("button", { name: /Attached Marks$/ }));
    clickAt(80, 130);
    expect(box("attachedSheetMarks")).not.toBeNull();
  });

  test("the placed counter follows what is placed", async () => {
    await open();
    clearBoxes();
    expect(screen.getByText(/^\(0\//)).toBeTruthy();
    clickAt(80, 130);
    expect(screen.getByText(/^\(1\//)).toBeTruthy();
  });
});

// ============================================================== adjusting a box
describe("adjusting a box", () => {
  test("drag moves it, the corner handle resizes it, both stay on the page", async () => {
    await open();
    pick("Consignor");
    const start = { x: px(box("Consignor"), "left"), y: px(box("Consignor"), "top"), w: px(box("Consignor"), "width") };
    fireEvent.mouseDown(box("Consignor"), { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 130, clientY: 90 });
    fireEvent.mouseUp(window, { clientX: 130, clientY: 90 });
    expect(px(box("Consignor"), "left")).toBe(start.x + 30);
    expect(px(box("Consignor"), "top")).toBe(start.y - 10);

    const h = document.querySelector('[data-handle="Consignor"]');
    fireEvent.mouseDown(h, { clientX: 200, clientY: 200 });
    fireEvent.mouseMove(window, { clientX: 220, clientY: 200 });
    fireEvent.mouseUp(window, { clientX: 220, clientY: 200 });
    expect(px(box("Consignor"), "width")).toBe(start.w + 20);

    fireEvent.mouseDown(box("Consignor"), { clientX: 0, clientY: 0 });
    fireEvent.mouseMove(window, { clientX: -5000, clientY: -5000 });
    fireEvent.mouseUp(window, { clientX: -5000, clientY: -5000 });
    expect(px(box("Consignor"), "left")).toBe(0);
    expect(px(box("Consignor"), "top")).toBe(0);

    fireEvent.mouseDown(box("Consignor"), { clientX: 0, clientY: 0 });
    fireEvent.mouseMove(window, { clientX: 99999, clientY: 99999 });
    fireEvent.mouseUp(window, { clientX: 99999, clientY: 99999 });
    expect(px(box("Consignor"), "left") + px(box("Consignor"), "width")).toBeLessThanOrEqual(PAGE_W);
    expect(px(box("Consignor"), "top") + px(box("Consignor"), "height")).toBeLessThanOrEqual(PAGE_H);
  });

  test("a box cannot be resized smaller than a minimum", async () => {
    await open();
    pick("Consignor");
    const h = document.querySelector('[data-handle="Consignor"]');
    fireEvent.mouseDown(h, { clientX: 200, clientY: 200 });
    fireEvent.mouseMove(window, { clientX: -5000, clientY: -5000 });
    fireEvent.mouseUp(window, { clientX: -5000, clientY: -5000 });
    expect(px(box("Consignor"), "width")).toBeGreaterThanOrEqual(10);
    expect(px(box("Consignor"), "height")).toBeGreaterThanOrEqual(8);
  });

  test("numbers can be typed (clamped to the page) and arrow keys nudge", async () => {
    await open();
    pick("Consignor");
    fireEvent.change(screen.getByLabelText("Left"), { target: { value: "150" } });
    expect(px(box("Consignor"), "left")).toBe(150);
    fireEvent.keyDown(canvas(), { key: "ArrowRight" });
    expect(px(box("Consignor"), "left")).toBe(151);
    fireEvent.keyDown(canvas(), { key: "ArrowRight", shiftKey: true });
    expect(px(box("Consignor"), "left")).toBe(161);
    fireEvent.keyDown(canvas(), { key: "ArrowLeft" });
    expect(px(box("Consignor"), "left")).toBe(160);
    const top = px(box("Consignor"), "top");
    fireEvent.keyDown(canvas(), { key: "ArrowDown", shiftKey: true });
    expect(px(box("Consignor"), "top")).toBe(top + 10);
    fireEvent.keyDown(canvas(), { key: "ArrowUp" });
    expect(px(box("Consignor"), "top")).toBe(top + 9);
    fireEvent.change(screen.getByLabelText("Width"), { target: { value: "99999" } });
    expect(px(box("Consignor"), "width")).toBeLessThanOrEqual(PAGE_W);
    expect(px(box("Consignor"), "left") + px(box("Consignor"), "width")).toBeLessThanOrEqual(PAGE_W);
  });

  test("Delete removes the box; Reset to standard brings the standard ones back", async () => {
    await open();
    pick("Consignor");
    fireEvent.keyDown(canvas(), { key: "Delete" });
    expect(box("Consignor")).toBeNull();
    userEvent.click(screen.getByRole("button", { name: "Reset to standard" }));
    expect(box("Consignor")).not.toBeNull();
    expect(px(box("Consignor"), "left")).toBe(std.bl.fields.Consignor.x);
  });

  test("'Remove from this page' removes the picked box", async () => {
    await open();
    pick("Consignee");
    userEvent.click(screen.getByRole("button", { name: "Remove from this page" }));
    expect(box("Consignee")).toBeNull();
    expect(box("Consignor")).not.toBeNull();
  });

  test("the boxes of the two pages are independent", async () => {
    await open();
    tab("Attached sheet");
    expect(Object.keys(std.attached.fields).every((n) => box(n))).toBe(true);
    expect(box("Consignor")).toBeNull();
    pick("Attached Marks");
    fireEvent.change(screen.getByLabelText("Left"), { target: { value: "77" } });
    tab("B/L page");
    expect(box("attachedSheetMarks")).toBeNull();
    expect(px(box("Consignor"), "left")).toBe(std.bl.fields.Consignor.x);
    tab("Attached sheet");
    expect(px(box("attachedSheetMarks"), "left")).toBe(77);
  });

  test("sample text is shown in the boxes and can be switched off", async () => {
    await open();
    expect(document.querySelector('[data-field="Consignee"]').textContent).toContain("GLOBAL IMPORTS");
    userEvent.click(screen.getByLabelText("Show sample text in the boxes"));
    expect(document.querySelector('[data-field="Consignee"]').textContent).toBe("");
  });

  describe("boxes too small for the sample text", () => {
    // jsdom has no layout: give the text elements a measurable size (12px per line at a 10px font).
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

    test("a warning appears while a box is too small and goes away when it is made taller", async () => {
      await open();
      expect(screen.queryByRole("alert")).toBeNull();
      pick("Consignor"); // sample text has 3 lines
      fireEvent.change(screen.getByLabelText("Height"), { target: { value: "8" } });
      expect(await screen.findByRole("alert")).toHaveTextContent(/too small/i);
      fireEvent.change(screen.getByLabelText("Height"), { target: { value: "80" } });
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    });
  });
});

// ======================================================= saving / reusing / deleting
describe("saving, reusing and deleting", () => {
  test("a layout needs a name", async () => {
    await open();
    save();
    expect(await screen.findByText("Give this layout a name")).toBeTruthy();
    expect(saved()).toEqual([]);
    expect(state.writes).toEqual([]);
  });

  test("a name of only spaces is no name", async () => {
    await open();
    setName("    ");
    save();
    expect(await screen.findByText("Give this layout a name")).toBeTruthy();
    expect(saved()).toEqual([]);
  });

  test("saving stores {name, pages, updatedBy, updatedAt} in bltemplates; it then appears in the picker", async () => {
    await open();
    await upload();
    setName("2026 letterhead");
    save();
    await screen.findByText("Layout saved");
    expect(saved()).toHaveLength(1);
    const [id, doc] = saved()[0];
    expect(id).toMatch(/^2026-letterhead-/);
    expect(Object.keys(doc).sort()).toEqual(["name", "pages", "updatedAt", "updatedBy"]);
    expect(doc.name).toBe("2026 letterhead");
    expect(doc.updatedBy).toBe(ADMIN);
    expect(Number.isNaN(Date.parse(doc.updatedAt))).toBe(false);
    expect(Object.keys(doc.pages).sort()).toEqual(["attached", "bl"]);
    expect(doc.pages.bl.image).toContain("NEWSCAN");
    expect(Object.keys(doc.pages.bl.fields).length).toBe(Object.keys(std.bl.fields).length);
    expect(doc.pages.bl.fields.Consignor).toEqual(std.bl.fields.Consignor);
    expect(doc.pages.attached.image).toBeUndefined(); // untouched page keeps the built-in scan
    expect(doc.pages.attached.statics).toEqual(std.attached.statics); // "PAGE {n} OF {total}" is kept
    expect(state.writes.map((w) => w.path)).toEqual([`bltemplates/${id}`]);
    expect(screen.getByRole("option", { name: "2026 letterhead" })).toBeTruthy();
    expect(screen.getByLabelText("Layout")).toHaveValue(id);
    expect(screen.getByRole("button", { name: "Delete layout" })).toBeTruthy();
  });

  test("the layout name is trimmed", async () => {
    await open();
    setName("  Spaced out  ");
    save();
    await screen.findByText("Layout saved");
    expect(saved()[0][1].name).toBe("Spaced out");
  });

  test("a name with no letters or digits still gets a usable id", async () => {
    await open();
    setName("???");
    save();
    await screen.findByText("Layout saved");
    expect(saved()[0][0]).toMatch(/^layout-[a-z0-9]+$/);
  });

  test("the attached-sheet page can be saved with a scan of its own", async () => {
    await open();
    tab("Attached sheet");
    await upload();
    setName("Two scans");
    save();
    await screen.findByText("Layout saved");
    const doc = saved()[0][1];
    expect(doc.pages.attached.image).toContain("NEWSCAN");
    expect(doc.pages.bl.image).toBeUndefined();
  });

  test("moved boxes are saved with their new numbers", async () => {
    await open();
    pick("Consignee");
    fireEvent.change(screen.getByLabelText("Top"), { target: { value: "170" } });
    setName("Moved");
    save();
    await screen.findByText("Layout saved");
    expect(saved()[0][1].pages.bl.fields.Consignee.y).toBe(170);
  });

  test("saving twice updates the same layout instead of making a copy", async () => {
    await open();
    setName("L");
    save();
    await screen.findByText("Layout saved");
    pick("Consignor");
    fireEvent.change(screen.getByLabelText("Left"), { target: { value: "99" } });
    save();
    await waitFor(() => expect(saved()[0][1].pages.bl.fields.Consignor.x).toBe(99));
    expect(saved()).toHaveLength(1);
    expect(state.writes).toHaveLength(2);
    expect(state.writes[0].path).toBe(state.writes[1].path);
  });

  test("a page with a scan of its own and no fields placed cannot be saved", async () => {
    await open();
    await upload();
    setName("Empty");
    clearBoxes();
    save();
    expect(await screen.findByText(/Place at least one field/)).toBeTruthy();
    expect(saved()).toEqual([]);
  });

  test("clearing every box of a page that keeps the built-in scan is allowed (it prints no values)", async () => {
    await open();
    setName("Blank");
    clearBoxes();
    save();
    await screen.findByText("Layout saved");
    expect(saved()[0][1].pages.bl.fields).toEqual({});
  });

  test("a layout too big for one Firestore document is refused before sending", async () => {
    await open();
    const huge = "data:image/jpeg;base64," + "A".repeat(1000000);
    // a layout that already holds a huge scan (the upload path compresses, so load it from the store)
    act(() => {
      state.data["bltemplates/big"] = {
        name: "Big",
        pages: { bl: { image: huge, fields: std.bl.fields, statics: [] } },
        updatedBy: ADMIN,
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
      fake.notify();
    });
    await waitFor(() => expect(optionTexts(screen.getByLabelText("Layout"))).toContain("Big"));
    fireEvent.change(screen.getByLabelText("Layout"), { target: { value: "big" } });
    const before = state.writes.length;
    save();
    expect(await screen.findByText(/too large to store together/)).toBeTruthy();
    expect(state.writes.length).toBe(before);
  });

  test("a failed save is reported and the layout is not listed", async () => {
    await open();
    setName("X");
    state.failWrites = true;
    save();
    expect(await screen.findByText(/Could not save: Missing or insufficient permissions/)).toBeTruthy();
    expect(saved()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Delete layout" })).toBeNull();
  });

  test("the Save button works again after a failed save", async () => {
    await open();
    setName("X");
    state.failWrites = true;
    save();
    await screen.findByText(/Could not save/);
    state.failWrites = false;
    save();
    await screen.findByText("Layout saved");
    expect(saved()).toHaveLength(1);
  });

  test("an existing layout can be loaded, edited and deleted", async () => {
    state.extra.bltemplates = {
      abc: { name: "Old one", pages: { bl: { fields: { Consignor: { x: 10, y: 20, w: 100, h: 30 } }, statics: [] } }, updatedBy: ADMIN },
    };
    await open();
    await waitFor(() => expect(optionTexts(screen.getByLabelText("Layout"))).toContain("Old one"));
    fireEvent.change(screen.getByLabelText("Layout"), { target: { value: "abc" } });
    expect(screen.getByLabelText("Name")).toHaveValue("Old one");
    expect(px(box("Consignor"), "left")).toBe(10);
    expect(box("Consignee")).toBeNull(); // only what the layout places
    jest.spyOn(window, "confirm").mockReturnValue(true);
    userEvent.click(screen.getByRole("button", { name: "Delete layout" }));
    await screen.findByText("Layout deleted");
    expect(state.extra.bltemplates).toBeUndefined();
    // back to a fresh draft
    expect(screen.getByLabelText("Layout")).toHaveValue("");
    expect(screen.getByLabelText("Name")).toHaveValue("");
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("Old one"));
  });

  test("loading a layout restores its scan; its other page keeps the standard one", async () => {
    state.extra.bltemplates = {
      abc: { name: "With scan", pages: { bl: { image: "data:image/jpeg;base64,STORED", fields: { Consignor: { x: 1, y: 2, w: 30, h: 20 } }, statics: [] } }, updatedBy: ADMIN },
    };
    await open();
    await waitFor(() => expect(optionTexts(screen.getByLabelText("Layout"))).toContain("With scan"));
    fireEvent.change(screen.getByLabelText("Layout"), { target: { value: "abc" } });
    expect(bg().getAttribute("src")).toBe("data:image/jpeg;base64,STORED");
    expect(screen.getByText("Using your uploaded scan.")).toBeTruthy();
    tab("Attached sheet");
    expect(bg().getAttribute("src")).toBe(std.attached.image);
    expect(box("attachedSheetMarks")).not.toBeNull(); // the standard boxes of that page
  });

  test("a loaded layout is saved back to the same document", async () => {
    state.extra.bltemplates = {
      abc: { name: "Old one", pages: { bl: { fields: { Consignor: { x: 10, y: 20, w: 100, h: 30 } }, statics: [] } }, updatedBy: "someone@else" },
    };
    await open();
    await waitFor(() => expect(optionTexts(screen.getByLabelText("Layout"))).toContain("Old one"));
    fireEvent.change(screen.getByLabelText("Layout"), { target: { value: "abc" } });
    pick("Consignor");
    fireEvent.change(screen.getByLabelText("Left"), { target: { value: "40" } });
    save();
    await screen.findByText("Layout saved");
    expect(Object.keys(state.extra.bltemplates)).toEqual(["abc"]);
    expect(state.extra.bltemplates.abc.pages.bl.fields.Consignor.x).toBe(40);
    expect(state.extra.bltemplates.abc.updatedBy).toBe(ADMIN); // the last admin who saved it
  });

  test("choosing 'New layout…' starts again from the standard boxes and an empty name", async () => {
    state.extra.bltemplates = {
      abc: { name: "Old one", pages: { bl: { fields: { Consignor: { x: 10, y: 20, w: 100, h: 30 } }, statics: [] } }, updatedBy: ADMIN },
    };
    await open();
    await waitFor(() => expect(optionTexts(screen.getByLabelText("Layout"))).toContain("Old one"));
    fireEvent.change(screen.getByLabelText("Layout"), { target: { value: "abc" } });
    fireEvent.change(screen.getByLabelText("Layout"), { target: { value: "" } });
    expect(screen.getByLabelText("Name")).toHaveValue("");
    expect(px(box("Consignee"), "left")).toBe(std.bl.fields.Consignee.x);
    expect(screen.queryByRole("button", { name: "Delete layout" })).toBeNull();
  });

  test("a new draft has no Delete button", async () => {
    await open();
    expect(screen.queryByRole("button", { name: "Delete layout" })).toBeNull();
  });

  test("declining the delete confirmation keeps the layout", async () => {
    state.extra.bltemplates = {
      abc: { name: "Keep me", pages: { bl: { fields: { Consignor: { x: 10, y: 20, w: 100, h: 30 } }, statics: [] } }, updatedBy: ADMIN },
    };
    await open();
    await waitFor(() => expect(optionTexts(screen.getByLabelText("Layout"))).toContain("Keep me"));
    fireEvent.change(screen.getByLabelText("Layout"), { target: { value: "abc" } });
    jest.spyOn(window, "confirm").mockReturnValue(false);
    userEvent.click(screen.getByRole("button", { name: "Delete layout" }));
    expect(state.extra.bltemplates.abc).toBeDefined();
    expect(screen.getByLabelText("Name")).toHaveValue("Keep me");
  });

  test("a failed delete is reported and the layout stays", async () => {
    state.extra.bltemplates = {
      abc: { name: "Stuck", pages: { bl: { fields: { Consignor: { x: 10, y: 20, w: 100, h: 30 } }, statics: [] } }, updatedBy: ADMIN },
    };
    await open();
    await waitFor(() => expect(optionTexts(screen.getByLabelText("Layout"))).toContain("Stuck"));
    fireEvent.change(screen.getByLabelText("Layout"), { target: { value: "abc" } });
    jest.spyOn(window, "confirm").mockReturnValue(true);
    state.failWrites = true;
    userEvent.click(screen.getByRole("button", { name: "Delete layout" }));
    expect(await screen.findByText(/Could not delete/)).toBeTruthy();
    expect(state.extra.bltemplates.abc).toBeDefined();
  });

  test("layouts (and nothing else) are the only thing the designer writes: B/Ls, users and the signature are untouched", async () => {
    state.data["secure/signature"] = { dataUrl: "data:image/png;base64,SIG", updatedBy: ADMIN };
    await open();
    await upload();
    setName("Only layouts");
    save();
    await screen.findByText("Layout saved");
    expect(state.writes.every((w) => w.path.startsWith("bltemplates/"))).toBe(true);
    expect(state.data["secure/signature"].dataUrl).toBe("data:image/png;base64,SIG");
  });

  test("a saved layout is picked up by the B/L review of the approval queue", async () => {
    state.data[`bldraft/${uidOf(STAFF)}__J1`] = {
      JobNo: "J1", jobKey: "j1", Consignor: "ACME", sign: "false", status: "pending",
      ownerUid: uidOf(STAFF), ownerEmail: STAFF, lastEdited: STAFF, attachedSheets: [{ id: 1, marks: "", description: "" }],
    };
    await open();
    await upload();
    setName("Review me");
    save();
    await screen.findByText("Layout saved");
    const id = saved()[0][0];
    // the staff member chooses it for the B/L (templateId is B/L content)
    act(() => {
      state.data[`bldraft/${uidOf(STAFF)}__J1`].templateId = id;
      fake.notify();
    });
    userEvent.click(screen.getByRole("button", { name: "Approval queue" }));
    await screen.findByText("J1");
    userEvent.click(screen.getByRole("button", { name: "Review" }));
    await waitFor(() =>
      expect(within(screen.getByText("Job approval").closest("div.fixed")).getAllByAltText("Form background")[0].getAttribute("src")).toContain("NEWSCAN")
    );
  });
});
