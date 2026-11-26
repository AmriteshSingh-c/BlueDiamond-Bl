/*
 * The admin's "Sign & stamp" tab: upload a signature and a stamp picture, fit each on a live
 * preview of the B/L page (drag, size, up/down, rotate, paper clean-up; they may overlap) and save
 * them into secure/signature and secure/stamp { dataUrl, updatedBy, updatedAt }. Canvas work needs a real browser, so
 * loadSource / renderSignature / encodeSignature are faked; the maths itself is tested in
 * signatureImage.test.js.
 */
import React from "react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "react-toastify";

jest.mock("firebase/firestore", () => require("../../testHelpers/fakeFirebase").firestore);
jest.mock("firebase/auth", () => require("../../testHelpers/fakeFirebase").auth);
jest.mock("../../services/firebase", () => require("../../testHelpers/fakeFirebase").services);
jest.mock("react-to-print", () => ({ __esModule: true, useReactToPrint: () => () => {}, default: () => null }));
jest.mock("../../utils/image", () => ({
  loadLineMasks: () => Promise.resolve(null),
  compressImage: async () => ({ dataUrl: "data:image/jpeg;base64,X" }),
}));

const mockRender = jest.fn();
let mockEncode = () => "";
jest.mock("../../utils/signatureImage", () => {
  const actual = jest.requireActual("../../utils/signatureImage");
  return {
    ...actual,
    loadSource: async (file) => {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Please choose a JPG, PNG or WebP image.");
      return { width: 300, height: 100, name: file.name };
    },
    renderSignature: (...args) => {
      mockRender(...args);
      return { toDataURL: () => `data:image/png;base64,PREVIEW${mockRender.mock.calls.length}` };
    },
    encodeSignature: (...args) => mockEncode(...args),
  };
});

const fake = require("../../testHelpers/fakeFirebase");
const { state, uidOf } = fake;
const App = require("../../App").default;

if (!window.crypto || !window.crypto.getRandomValues) {
  Object.defineProperty(window, "crypto", { value: require("crypto").webcrypto, configurable: true });
}

// jsdom has no PointerEvent: a MouseEvent subclass carries clientX / clientY like the real one.
if (!window.PointerEvent) {
  window.PointerEvent = class PointerEvent extends MouseEvent {
    constructor(type, init = {}) {
      super(type, init);
      this.pointerId = init.pointerId;
    }
  };
}

const ADMIN = "admin@bd.test";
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
  fake.reset();
  mockRender.mockClear();
  mockEncode = jest.fn(() => "data:image/png;base64,FINAL");
  profile(ADMIN, "admin");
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

const open = async () => {
  state.currentUser = { uid: uidOf(ADMIN), email: ADMIN };
  render(
    <MemoryRouter initialEntries={["/admin"]}>
      <App />
    </MemoryRouter>
  );
  await screen.findByRole("heading", { name: "B/L layouts" });
  fireEvent.click(screen.getByRole("button", { name: "Sign & stamp" }));
  await screen.findByRole("heading", { name: "Approval signature and stamp" });
};
const file = (name = "sig.png", type = "image/png") => new File(["x"], name, { type });
const upload = async (f = file()) => {
  const input = screen.getByLabelText(/(Signature|Stamp) picture/);
  await act(async () => {
    fireEvent.change(input, { target: { files: [f] } });
  });
};
const sigImgs = () => Array.from(document.querySelectorAll('img[alt="approval signature"]'));
const slider = (id) => document.getElementById(`sig-${id}`);
const lastOpts = () => mockRender.mock.calls[mockRender.mock.calls.length - 1][1];
const STORED = { dataUrl: "data:image/png;base64,STORED", updatedBy: ADMIN };
const STAMP = { dataUrl: "data:image/png;base64,STAMPED", updatedBy: ADMIN };
const stampImgs = () => Array.from(document.querySelectorAll('img[alt="approval stamp"]'));
const showStampTab = () => fireEvent.click(screen.getByRole("button", { name: /^Stamp/ }));
const showSignatureTab = () => fireEvent.click(screen.getByRole("button", { name: /^Signature/ }));
const slotArg = () => mockRender.mock.calls[mockRender.mock.calls.length - 1][3];

describe("Signature (Sign & stamp tab)", () => {
  test("is one of the admin's tabs and starts empty", async () => {
    await open();
    expect(screen.getByText("No signature saved yet")).toBeTruthy();
    expect(screen.getByText("Upload signature")).toBeTruthy();
    expect(sigImgs()).toHaveLength(0);
    expect(slider("zoom")).toBeNull();
  });

  test("shows the stored signature on the page with its Approved stamp", async () => {
    state.data["secure/signature"] = STORED;
    await open();
    expect(screen.getByText("Current signature")).toBeTruthy();
    await waitFor(() => expect(sigImgs()).toHaveLength(1));
    expect(sigImgs()[0].getAttribute("src")).toBe(STORED.dataUrl);
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.getByText("Upload a new signature")).toBeTruthy();
  });

  test("uploading shows a live preview and the adjustment sliders; nothing is saved yet", async () => {
    state.data["secure/signature"] = STORED;
    await open();
    await upload();
    expect(screen.getByText("Signature preview (not saved yet)")).toBeTruthy();
    await waitFor(() => expect(sigImgs()[0].getAttribute("src")).toMatch(/PREVIEW/));
    ["zoom", "dx", "dy", "rotate", "clean"].forEach((k) => expect(slider(k)).toBeTruthy());
    expect(state.data["secure/signature"].dataUrl).toBe(STORED.dataUrl);
    // a scan on white paper starts with the paper cleared
    expect(lastOpts()).toMatchObject({ zoom: 1, dx: 0, dy: 0, rotate: 0, clean: 40 });
  });

  test("each slider redraws the preview with that adjustment", async () => {
    await open();
    await upload();
    fireEvent.change(slider("zoom"), { target: { value: "1.5" } });
    expect(lastOpts().zoom).toBe(1.5);
    fireEvent.change(slider("dx"), { target: { value: "0.2" } });
    expect(lastOpts().dx).toBe(0.2);
    fireEvent.change(slider("dy"), { target: { value: "-0.1" } });
    expect(lastOpts().dy).toBe(-0.1);
    fireEvent.change(slider("rotate"), { target: { value: "-10" } });
    expect(lastOpts().rotate).toBe(-10);
    fireEvent.change(slider("clean"), { target: { value: "75" } });
    expect(lastOpts()).toMatchObject({ zoom: 1.5, dx: 0.2, dy: -0.1, rotate: -10, clean: 75 });
  });

  test("dragging the box on the page moves the signature, within bounds, until released", async () => {
    await open();
    await upload();
    const slot = screen.getByTestId("signature-slot");
    fireEvent.pointerDown(slot, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(slot, { clientX: 100 + 160 * 1.6 * 0.25, clientY: 100 + 85 * 1.6 * 0.5, pointerId: 1 });
    expect(lastOpts().dx).toBeCloseTo(0.25);
    expect(lastOpts().dy).toBeCloseTo(0.5);
    fireEvent.pointerMove(slot, { clientX: 100000, clientY: -100000, pointerId: 1 });
    expect(lastOpts().dx).toBe(1);
    expect(lastOpts().dy).toBe(-1);
    fireEvent.pointerUp(slot, { pointerId: 1 });
    mockRender.mockClear();
    fireEvent.pointerMove(slot, { clientX: 0, clientY: 0, pointerId: 1 });
    expect(mockRender).not.toHaveBeenCalled(); // no longer dragging
  });

  test("with no picture chosen, dragging does nothing", async () => {
    await open();
    const slot = screen.getByTestId("signature-slot");
    fireEvent.pointerDown(slot, { clientX: 1, clientY: 1 });
    fireEvent.pointerMove(slot, { clientX: 50, clientY: 50 });
    expect(mockRender).not.toHaveBeenCalled();
  });

  test("Reset puts every adjustment back; Cancel drops the upload and shows the stored signature again", async () => {
    state.data["secure/signature"] = STORED;
    await open();
    await upload();
    fireEvent.change(slider("zoom"), { target: { value: "2" } });
    fireEvent.change(slider("rotate"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(lastOpts()).toMatchObject({ zoom: 1, dx: 0, dy: 0, rotate: 0, clean: 40 });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Current signature")).toBeTruthy();
    await waitFor(() => expect(sigImgs()[0].getAttribute("src")).toBe(STORED.dataUrl));
    expect(slider("zoom")).toBeNull();
  });

  test("Save writes the adjusted picture to secure/signature as the admin", async () => {
    state.data["secure/signature"] = STORED;
    await open();
    await upload();
    fireEvent.change(slider("zoom"), { target: { value: "1.2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save signature" }));
    await waitFor(() => expect(state.data["secure/signature"].dataUrl).toBe("data:image/png;base64,FINAL"));
    expect(state.data["secure/signature"].updatedBy).toBe(ADMIN);
    expect(mockEncode.mock.calls[0][1]).toMatchObject({ zoom: 1.2, clean: 40 });
    await waitFor(() => expect(screen.getByText("Current signature")).toBeTruthy());
    await waitFor(() => expect(sigImgs()[0].getAttribute("src")).toBe("data:image/png;base64,FINAL"));
  });

  test("the first signature can be saved when none exists, with exactly the keys the rules allow", async () => {
    await open();
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "Save signature" }));
    await waitFor(() => expect(state.data["secure/signature"]).toBeTruthy());
    expect(Object.keys(state.data["secure/signature"]).sort()).toEqual(["dataUrl", "updatedAt", "updatedBy"]);
  });

  test("a picture that is too detailed is reported and nothing is written", async () => {
    mockEncode = jest.fn(() => {
      throw new Error("This signature is too detailed to store. Use a cleaner, simpler picture.");
    });
    state.data["secure/signature"] = STORED;
    await open();
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "Save signature" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/too detailed/);
    expect(state.data["secure/signature"].dataUrl).toBe(STORED.dataUrl);
    expect(screen.getByRole("button", { name: "Save signature" })).not.toBeDisabled();
  });

  test("a file that is not a picture is refused with a message", async () => {
    await open();
    await upload(file("notes.pdf", "application/pdf"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/JPG, PNG or WebP/);
    expect(screen.getByText("No signature saved yet")).toBeTruthy();
    expect(slider("zoom")).toBeNull();
  });

  test("the file input is reset so the same file can be chosen again", async () => {
    await open();
    await upload();
    expect(screen.getByLabelText(/(Signature|Stamp) picture/).value).toBe("");
  });

  test("a rejected write (e.g. denied by the rules) shows the error and keeps the preview", async () => {
    await open();
    await upload();
    state.failWrites = true;
    fireEvent.click(screen.getByRole("button", { name: "Save signature" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/insufficient permissions/i);
    expect(state.data["secure/signature"]).toBeUndefined();
    expect(slider("zoom")).toBeTruthy();
    state.failWrites = false;
  });
});

// ================================================================== stamp, and the two together
describe("Stamp (Sign & stamp tab)", () => {
  const { STAMP_SLOT } = require("../../utils/signatureImage");

  test("with no stamp saved the built-in red Approved stamp is what prints", async () => {
    await open();
    showStampTab();
    expect(screen.getByText("Using the built-in Approved stamp")).toBeTruthy();
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(stampImgs()).toHaveLength(0);
    expect(screen.getByText("Upload stamp")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use the built-in Approved stamp" })).toBeNull();
  });

  test("a saved stamp picture replaces the built-in one on the page", async () => {
    state.data["secure/stamp"] = STAMP;
    await open();
    showStampTab();
    await waitFor(() => expect(stampImgs()).toHaveLength(1));
    expect(stampImgs()[0].getAttribute("src")).toBe(STAMP.dataUrl);
    expect(screen.queryByText("Approved")).toBeNull();
    expect(screen.getByText("Current stamp")).toBeTruthy();
    expect(screen.getByText("Upload a new stamp")).toBeTruthy();
  });

  test("uploading a stamp previews it, drawn for the STAMP slot, with its own sliders", async () => {
    await open();
    showStampTab();
    await upload(file("seal.png"));
    expect(screen.getByText("Stamp preview (not saved yet)")).toBeTruthy();
    await waitFor(() => expect(stampImgs()[0].getAttribute("src")).toMatch(/PREVIEW/));
    expect(screen.queryByText("Approved")).toBeNull();
    expect(slotArg()).toEqual(STAMP_SLOT);
    fireEvent.change(slider("zoom"), { target: { value: "0.8" } });
    fireEvent.change(slider("rotate"), { target: { value: "-12" } });
    expect(lastOpts()).toMatchObject({ zoom: 0.8, rotate: -12, clean: 40 });
    expect(slotArg()).toEqual(STAMP_SLOT);
  });

  test("Save stamp writes secure/stamp as the admin and leaves the signature alone", async () => {
    state.data["secure/signature"] = STORED;
    await open();
    showStampTab();
    await upload(file("seal.png"));
    fireEvent.click(screen.getByRole("button", { name: "Save stamp" }));
    await waitFor(() => expect(state.data["secure/stamp"]).toBeTruthy());
    expect(state.data["secure/stamp"].dataUrl).toBe("data:image/png;base64,FINAL");
    expect(state.data["secure/stamp"].updatedBy).toBe(ADMIN);
    expect(Object.keys(state.data["secure/stamp"]).sort()).toEqual(["dataUrl", "updatedAt", "updatedBy"]);
    expect(mockEncode.mock.calls[0][2]).toEqual(STAMP_SLOT);
    expect(state.data["secure/signature"].dataUrl).toBe(STORED.dataUrl);
    await waitFor(() => expect(screen.getByText("Current stamp")).toBeTruthy());
  });

  test("the signature and the stamp can be edited together: both previews are on the page at once (overlap)", async () => {
    await open();
    await upload(file("sig.png"));
    showStampTab();
    await upload(file("seal.png"));
    await waitFor(() => expect(sigImgs()).toHaveLength(1));
    expect(sigImgs()[0].getAttribute("src")).toMatch(/PREVIEW/);
    expect(stampImgs()[0].getAttribute("src")).toMatch(/PREVIEW/);
    // each keeps its own adjustments
    fireEvent.change(slider("dx"), { target: { value: "0.3" } });
    expect(lastOpts().dx).toBe(0.3);
    showSignatureTab();
    expect(slider("dx").value).toBe("0");
    fireEvent.change(slider("zoom"), { target: { value: "1.4" } });
    showStampTab();
    expect(slider("dx").value).toBe("0.3");
    expect(slider("zoom").value).toBe("1");
    // the tabs mark which one has an unsaved picture
    expect(screen.getByRole("button", { name: /^Signature/ }).textContent).toMatch(/•/);
    expect(screen.getByRole("button", { name: /^Stamp/ }).textContent).toMatch(/•/);
  });

  test("the stamp can be dragged over the signature; only the picture being adjusted moves", async () => {
    await open();
    await upload(file("sig.png"));
    showStampTab();
    await upload(file("seal.png"));
    const slot = screen.getByTestId("stamp-slot");
    fireEvent.pointerDown(slot, { clientX: 50, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(slot, { clientX: 50 - STAMP_SLOT.w * 1.6 * 0.5, clientY: 50 - STAMP_SLOT.h * 1.6 * 0.5, pointerId: 1 });
    expect(lastOpts().dx).toBeCloseTo(-0.5);
    expect(lastOpts().dy).toBeCloseTo(-0.5);
    expect(slotArg()).toEqual(STAMP_SLOT);
    fireEvent.pointerUp(slot, { pointerId: 1 });
    // the signature's drag area is inert while the stamp is selected
    mockRender.mockClear();
    const sigSlot = screen.getByTestId("signature-slot");
    fireEvent.pointerDown(sigSlot, { clientX: 1, clientY: 1, pointerId: 1 });
    fireEvent.pointerMove(sigSlot, { clientX: 99, clientY: 99, pointerId: 1 });
    expect(mockRender).not.toHaveBeenCalled();
    showSignatureTab();
    expect(slider("dx").value).toBe("0");
  });

  test("Cancel on the stamp keeps an unsaved signature draft", async () => {
    await open();
    await upload(file("sig.png"));
    showStampTab();
    await upload(file("seal.png"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(stampImgs()).toHaveLength(0);
    showSignatureTab();
    expect(slider("zoom")).toBeTruthy();
  });

  test("a stamp that cannot be stored is reported on the stamp, nothing written", async () => {
    mockEncode = jest.fn(() => {
      throw new Error("This signature is too detailed to store. Use a cleaner, simpler picture.");
    });
    await open();
    showStampTab();
    await upload(file("seal.png"));
    fireEvent.click(screen.getByRole("button", { name: "Save stamp" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/too detailed/);
    expect(state.data["secure/stamp"]).toBeUndefined();
    showSignatureTab();
    expect(screen.queryAllByRole("alert").filter((el) => !el.closest(".Toastify"))).toHaveLength(0); // the error belongs to the stamp tab
  });

  test("a rejected stamp write shows the error and keeps the preview", async () => {
    await open();
    showStampTab();
    await upload(file("seal.png"));
    state.failWrites = true;
    fireEvent.click(screen.getByRole("button", { name: "Save stamp" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/insufficient permissions/i);
    expect(slider("zoom")).toBeTruthy();
    state.failWrites = false;
  });

  describe("removing a saved picture", () => {
    test("Use the built-in Approved stamp deletes secure/stamp after a confirmation", async () => {
      state.data["secure/stamp"] = STAMP;
      jest.spyOn(window, "confirm").mockReturnValue(true);
      await open();
      showStampTab();
      fireEvent.click(await screen.findByRole("button", { name: "Use the built-in Approved stamp" }));
      await waitFor(() => expect(state.data["secure/stamp"]).toBeUndefined());
      await waitFor(() => expect(screen.getByText("Approved")).toBeTruthy());
      expect(stampImgs()).toHaveLength(0);
      expect(window.confirm).toHaveBeenCalled();
    });

    test("declining the confirmation removes nothing", async () => {
      state.data["secure/stamp"] = STAMP;
      jest.spyOn(window, "confirm").mockReturnValue(false);
      await open();
      showStampTab();
      fireEvent.click(await screen.findByRole("button", { name: "Use the built-in Approved stamp" }));
      expect(state.data["secure/stamp"]).toEqual(expect.objectContaining({ dataUrl: STAMP.dataUrl }));
    });

    test("Remove saved signature deletes secure/signature (and not the stamp)", async () => {
      state.data["secure/signature"] = STORED;
      state.data["secure/stamp"] = STAMP;
      jest.spyOn(window, "confirm").mockReturnValue(true);
      await open();
      fireEvent.click(await screen.findByRole("button", { name: "Remove saved signature" }));
      await waitFor(() => expect(state.data["secure/signature"]).toBeUndefined());
      expect(state.data["secure/stamp"]).toBeTruthy();
      await waitFor(() => expect(sigImgs()).toHaveLength(0));
    });

    test("there is nothing to remove while a new picture is being edited, or when none is saved", async () => {
      state.data["secure/signature"] = STORED;
      await open();
      expect(await screen.findByRole("button", { name: "Remove saved signature" })).toBeTruthy();
      await upload();
      expect(screen.queryByRole("button", { name: "Remove saved signature" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      showStampTab();
      expect(screen.queryByRole("button", { name: "Use the built-in Approved stamp" })).toBeNull();
    });

    test("a rejected delete shows the error and the picture stays", async () => {
      state.data["secure/stamp"] = STAMP;
      jest.spyOn(window, "confirm").mockReturnValue(true);
      await open();
      showStampTab();
      const remove = await screen.findByRole("button", { name: "Use the built-in Approved stamp" });
      state.failWrites = true;
      fireEvent.click(remove);
      expect((await screen.findByRole("alert")).textContent).toMatch(/insufficient permissions/i);
      expect(state.data["secure/stamp"]).toBeTruthy();
      state.failWrites = false;
    });
  });
});
