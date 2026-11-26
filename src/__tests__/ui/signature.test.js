/*
 * The admin's "Signature" tab: upload a new signature picture, fit it in the signature box on a
 * live preview of the B/L page (drag, size, up/down, rotate, paper clean-up) and save it into
 * secure/signature { dataUrl, updatedBy, updatedAt }. Canvas work needs a real browser, so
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
  fireEvent.click(screen.getByRole("button", { name: "Signature" }));
  await screen.findByRole("heading", { name: "Approval signature" });
};
const file = (name = "sig.png", type = "image/png") => new File(["x"], name, { type });
const upload = async (f = file()) => {
  const input = screen.getByLabelText("Signature picture");
  await act(async () => {
    fireEvent.change(input, { target: { files: [f] } });
  });
};
const sigImgs = () => Array.from(document.querySelectorAll('img[alt="approval signature"]'));
const slider = (id) => document.getElementById(`sig-${id}`);
const lastOpts = () => mockRender.mock.calls[mockRender.mock.calls.length - 1][1];
const STORED = { dataUrl: "data:image/png;base64,STORED", updatedBy: ADMIN };

describe("Signature tab", () => {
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
    expect(screen.getByText("Preview (not saved yet)")).toBeTruthy();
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
    expect(lastOpts().dx).toBe(0.6);
    expect(lastOpts().dy).toBe(-0.6);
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
    expect(screen.getByLabelText("Signature picture").value).toBe("");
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
