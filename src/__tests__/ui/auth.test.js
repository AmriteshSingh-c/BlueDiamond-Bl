/*
 * UI tests for sign-in, role gating, deactivation, forced password change and
 * logout. The real <App/> runs inside a MemoryRouter; Firebase is replaced by the
 * in-memory fake (src/testHelpers/fakeFirebase.js). Server-side permissions are
 * NOT tested here (see rules-tests/).
 */
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { screen, waitFor, fireEvent, configure } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";

jest.mock("firebase/firestore", () => require("../../testHelpers/fakeFirebase").firestore);
jest.mock("firebase/auth", () => require("../../testHelpers/fakeFirebase").auth);
jest.mock("../../services/firebase", () => require("../../testHelpers/fakeFirebase").services);

const fake = require("../../testHelpers/fakeFirebase");
const { state, uidOf } = fake;
const App = require("../../App").default;

// jsdom (Jest 27) has no window.crypto; the admin screen needs it to propose a
// one-time password. Test-environment workaround, not an app problem.
if (!window.crypto || !window.crypto.getRandomValues) {
  Object.defineProperty(window, "crypto", { value: require("crypto").webcrypto, configurable: true });
}

// React Testing Library 12 renders with the legacy ReactDOM.render (React 17
// semantics: no automatic batching), but the real app runs on createRoot
// (src/index.js) where state updates are batched. To test what really ships, the
// tests mount the app with createRoot themselves and only use RTL's queries.
// RTL's waitFor/findBy are told not to wrap their polling in act(): with React 18
// that would hold back effects (the Firestore listeners) until the wait ends.

// user-event 13 uses its own copy of @testing-library/dom, so RTL's act() wrapper does
// not apply to it. With React 18's createRoot the re-render after a click would then
// happen in a later microtask; wrapping makes every interaction fully flushed.
const click = (el) => act(() => { userEvent.click(el); });
const type = (el, text) => act(() => { userEvent.type(el, text); });
const clear = (el) => act(() => { userEvent.clear(el); });

global.IS_REACT_ACT_ENVIRONMENT = true;
configure({ asyncWrapper: async (cb) => cb() });

// ------------------------------------------------------------------ helpers
let navigate;
const Probe = () => {
  const loc = useLocation();
  navigate = useNavigate();
  return <div data-testid="path">{loc.pathname}</div>;
};
const mounted = [];
const renderApp = (path = "/") => {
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
  return { container };
};
afterEach(() => {
  mounted.splice(0).forEach(({ root, container }) => {
    act(() => root.unmount());
    container.remove();
  });
});
const pathNow = () => screen.getByTestId("path").textContent;
const expectPath = (p) => waitFor(() => expect(pathNow()).toBe(p));

const DENIED = /You are not authorized to access this page/;
// What identifies each home screen now that the old page headings are gone: the staff screen has the
// "Draft workspace" tab, the admin screen shows the "Administrator" role chip in the top bar.
const STAFF_HOME = "Draft workspace";
const ADMIN_HOME = "Administrator";

const PASSWORD = "secret-pw-1";
// profile === null => a Firebase account with NO users/{uid} document
const addPerson = (email, profile = {}, password = PASSWORD) => {
  const uid = uidOf(email);
  state.users[email.toLowerCase()] = { password, uid };
  if (profile !== null) {
    state.data[`users/${uid}`] = {
      email: email.toLowerCase(),
      role: "user",
      active: true,
      mustChangePassword: false,
      ...profile,
    };
  }
  return uid;
};
const ANNA = "anna@gmail.com";
const BOSS = "boss@gmail.com";
const addAnna = (p) => addPerson(ANNA, { role: "user", ...p });
const addBoss = (p) => addPerson(BOSS, { role: "admin", ...p });
// Pre-sign someone in (as if the tab already had a Firebase session).
const preSignIn = (email) => {
  state.currentUser = { uid: uidOf(email), email: email.toLowerCase() };
};

const typeCredentials = (email, password) => {
  if (email) type(screen.getByLabelText("Email Address"), email);
  if (password) type(screen.getByLabelText("Password"), password);
};
const clickSignIn = () => click(screen.getByRole("button", { name: /Sign In|Signing in/ }));
const signInViaUI = (email, password) => {
  typeCredentials(email, password);
  clickSignIn();
};
const profileListenerTargets = () => [...state.listeners.values()].map((l) => l.target);
const liveQueriesOn = (path) => state.queries.filter((q) => q.live && q.path === path);
// every Firestore listener ever opened on a whole collection / query of B/Ls or users
const everListenedOnBlsOrUsers = () =>
  state.queries.some((q) => q.live && q.path === "bldraft") ||
  profileListenerTargets().some((t) => t.type !== "doc" && ["bldraft", "users"].includes(t.path));
const change = (path, patch) => {
  state.data[path] = { ...state.data[path], ...patch };
  act(() => {
    fake.notify();
  });
};

let setItemSpy;
beforeEach(() => {
  fake.reset();
  window.localStorage.clear();
  window.sessionStorage.clear();
  setItemSpy = jest.spyOn(Storage.prototype, "setItem");
  const realError = console.error;
  jest.spyOn(console, "error").mockImplementation((...args) => {
    // React 18 + RTL 12 legacy-mode noise only; everything else stays visible
    if (/not wrapped in act|ReactDOM.render is no longer supported/.test(String(args[0]))) return;
    realError(...args);
  });
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

// ================================================================== sign-in
describe("sign-in", () => {
  test("an active staff member lands on /user and sees the staff screen", async () => {
    addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await expectPath("/user");
    expect(await screen.findByText(STAFF_HOME)).toBeTruthy();
    expect(screen.getByText(ANNA)).toBeTruthy();
    expect(screen.queryByText(ADMIN_HOME)).toBeNull();
    expect(screen.queryByText(DENIED)).toBeNull();
    expect(state.currentUser.email).toBe(ANNA);
  });

  test("an active admin lands on /admin and sees the admin screen", async () => {
    addBoss();
    renderApp("/");
    signInViaUI(BOSS, PASSWORD);
    await expectPath("/admin");
    expect(await screen.findByText(ADMIN_HOME)).toBeTruthy();
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    expect(screen.queryByText(DENIED)).toBeNull();
  });

  test("a wrong password shows an error, stays on the sign-in page and signs nobody in", async () => {
    addAnna();
    renderApp("/");
    signInViaUI(ANNA, "not-the-password");
    expect(await screen.findByText("Invalid email or password.")).toBeTruthy();
    expect(pathNow()).toBe("/");
    expect(state.currentUser).toBeNull();
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    // the button is usable again
    expect(screen.getByRole("button", { name: "Sign In" }).disabled).toBe(false);
  });

  test("the password is case-sensitive", async () => {
    addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD.toUpperCase());
    expect(await screen.findByText("Invalid email or password.")).toBeTruthy();
    expect(state.currentUser).toBeNull();
  });

  test("an unknown e-mail gets the same generic error (no account enumeration)", async () => {
    addAnna();
    renderApp("/");
    signInViaUI("nobody@gmail.com", PASSWORD);
    expect(await screen.findByText("Invalid email or password.")).toBeTruthy();
  });

  test("after a failed attempt the right password works", async () => {
    addAnna();
    renderApp("/");
    signInViaUI(ANNA, "wrong-wrong");
    await screen.findByText("Invalid email or password.");
    clear(screen.getByLabelText("Password"));
    type(screen.getByLabelText("Password"), PASSWORD);
    clickSignIn();
    await expectPath("/user");
    await screen.findByText(STAFF_HOME);
    // the old error is gone
    expect(screen.queryByText("Invalid email or password.")).toBeNull();
  });

  test("empty fields: the browser blocks the submit and nobody is signed in", async () => {
    addAnna();
    const spy = jest.spyOn(fake.auth, "signInWithEmailAndPassword");
    renderApp("/");
    clickSignIn();
    typeCredentials(ANNA, null);
    clickSignIn();
    expect(spy).not.toHaveBeenCalled();
    expect(state.currentUser).toBeNull();
    expect(pathNow()).toBe("/");
  });

  test("empty fields: if the form is submitted anyway the app asks for both and does not call Firebase", () => {
    addAnna();
    const spy = jest.spyOn(fake.auth, "signInWithEmailAndPassword");
    renderApp("/");
    fireEvent.submit(document.querySelector("form"));
    expect(screen.getByText("Please enter your email and password.")).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
  });

  test("e-mail with only a password typed: the app asks for the e-mail", () => {
    addAnna();
    const spy = jest.spyOn(fake.auth, "signInWithEmailAndPassword");
    renderApp("/");
    type(screen.getByLabelText("Password"), PASSWORD);
    fireEvent.submit(document.querySelector("form"));
    expect(screen.getByText("Please enter your email and password.")).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
  });

  test("e-mail is case-insensitive", async () => {
    addAnna();
    renderApp("/");
    signInViaUI("AnNa@GMAIL.com", PASSWORD);
    await expectPath("/user");
    expect(await screen.findByText(STAFF_HOME)).toBeTruthy();
    // the profile was found by uid, so the welcome line shows the canonical address
    expect(screen.getByText(ANNA)).toBeTruthy();
  });

  test("surrounding spaces in the e-mail are ignored", async () => {
    addAnna();
    const spy = jest.spyOn(fake.auth, "signInWithEmailAndPassword");
    renderApp("/");
    // fireEvent.change bypasses the <input type=email> sanitiser so the app's own trim() is exercised
    fireEvent.change(screen.getByLabelText("Email Address"), { target: { value: `  ${ANNA}  ` } });
    type(screen.getByLabelText("Password"), PASSWORD);
    fireEvent.submit(document.querySelector("form"));
    await expectPath("/user");
    expect(spy.mock.calls[0][1]).toBe(ANNA);
  });

  test.each([
    ["auth/invalid-email", "Please enter a valid email address."],
    ["auth/too-many-requests", "Too many attempts. Please wait a few minutes and try again."],
    ["auth/network-request-failed", "Network error. Check your connection and try again."],
    ["auth/user-disabled", "This account has been disabled."],
    ["auth/anything-else", "Invalid email or password."],
  ])("Firebase error %s is shown as a readable message", async (code, text) => {
    addAnna();
    jest.spyOn(fake.auth, "signInWithEmailAndPassword").mockRejectedValueOnce(Object.assign(new Error("raw " + code), { code }));
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByText(/raw auth/)).toBeNull(); // the raw SDK text is never shown
  });

  test("the sign-in button is disabled while signing in and cannot double-submit", async () => {
    addAnna();
    state.signInDelay = 50;
    const spy = jest.spyOn(fake.auth, "signInWithEmailAndPassword");
    renderApp("/");
    typeCredentials(ANNA, PASSWORD);
    clickSignIn();
    const busy = await screen.findByRole("button", { name: "Signing in…" });
    expect(busy.disabled).toBe(true);
    click(busy);
    await expectPath("/user");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test("someone already signed in who opens / is sent straight to their home", async () => {
    addAnna();
    preSignIn(ANNA);
    renderApp("/");
    await expectPath("/user");
    addBoss();
  });

  test("an already signed-in admin who opens / is sent to /admin", async () => {
    addBoss();
    preSignIn(BOSS);
    renderApp("/");
    await expectPath("/admin");
    expect(await screen.findByText(ADMIN_HOME)).toBeTruthy();
  });
});

// ======================================================= refused accounts
describe("accounts that are not let in", () => {
  test("a Firebase account with NO profile is refused with a message and signed out", async () => {
    addPerson("ghost@gmail.com", null);
    renderApp("/");
    signInViaUI("ghost@gmail.com", PASSWORD);
    expect(
      await screen.findByText("This account has no access yet. Please contact your administrator.")
    ).toBeTruthy();
    await waitFor(() => expect(state.currentUser).toBeNull());
    expect(pathNow()).toBe("/");
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    expect(screen.getByRole("button", { name: "Sign In" }).disabled).toBe(false);
  });

  test("a deactivated profile (active:false) is refused with the deactivated message and signed out", async () => {
    addAnna({ active: false });
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    expect(
      await screen.findByText("This account has been deactivated. Please contact your administrator.")
    ).toBeTruthy();
    await waitFor(() => expect(state.currentUser).toBeNull());
    expect(pathNow()).toBe("/");
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
  });

  test("a deactivated admin is refused too", async () => {
    addBoss({ active: false });
    renderApp("/");
    signInViaUI(BOSS, PASSWORD);
    await screen.findByText(/has been deactivated/);
    await waitFor(() => expect(state.currentUser).toBeNull());
    expect(screen.queryByText(ADMIN_HOME)).toBeNull();
  });

  test("a profile whose role is missing or unknown gets no access to either screen", async () => {
    addPerson("odd@gmail.com", { role: "superuser" });
    renderApp("/");
    signInViaUI("odd@gmail.com", PASSWORD);
    // the app derives the screen from the role; an unknown role must not reach the admin
    await waitFor(() => expect(screen.queryByText(ADMIN_HOME)).toBeNull());
    expect(screen.queryByText(ADMIN_HOME)).toBeNull();
    expect(liveQueriesOn("bldraft").length).toBe(0);
  });

  test("a refused person never causes a B/L (or user list) listener to be opened", async () => {
    addPerson("ghost@gmail.com", null);
    renderApp("/");
    signInViaUI("ghost@gmail.com", PASSWORD);
    await screen.findByText(/no access yet/);
    await waitFor(() => expect(state.currentUser).toBeNull());
    expect(everListenedOnBlsOrUsers()).toBe(false);
  });

  test("a deactivated person never causes a B/L (or user list) listener to be opened", async () => {
    addAnna({ active: false });
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(/deactivated/);
    await waitFor(() => expect(state.currentUser).toBeNull());
    expect(everListenedOnBlsOrUsers()).toBe(false);
  });

  test("a deactivated person who already holds a Firebase session and opens /user is refused, with no B/L listener", async () => {
    addAnna({ active: false });
    preSignIn(ANNA);
    renderApp("/user");
    await screen.findByText(DENIED);
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    expect(everListenedOnBlsOrUsers()).toBe(false);
  });

  test("a deactivated person who already holds a Firebase session and opens /admin gets no admin data listeners", async () => {
    addAnna({ active: false });
    preSignIn(ANNA);
    renderApp("/admin");
    await screen.findByText(DENIED);
    expect(everListenedOnBlsOrUsers()).toBe(false);
  });
});

// ============================================== losing access while signed in
describe("access changes while signed in", () => {
  test("a profile deactivated WHILE signed in loses the staff screen immediately", async () => {
    const uid = addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    expect(screen.getByText("HOUSE B/L")).toBeTruthy();

    change(`users/${uid}`, { active: false });

    await screen.findByText(DENIED);
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    expect(screen.queryByText("HOUSE B/L")).toBeNull();
    expect(screen.queryByText("Save")).toBeNull();
  });

  test("a deactivated person cannot save a B/L afterwards (the editor is gone)", async () => {
    const uid = addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    change(`users/${uid}`, { active: false });
    await screen.findByText(DENIED);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(state.writes.filter((w) => w.path.startsWith("bldraft/"))).toEqual([]);
  });

  test("an admin deactivated WHILE signed in loses the admin screen immediately", async () => {
    const uid = addBoss();
    renderApp("/");
    signInViaUI(BOSS, PASSWORD);
    await screen.findByText(ADMIN_HOME);
    change(`users/${uid}`, { active: false });
    await screen.findByText(DENIED);
    expect(screen.queryByText(ADMIN_HOME)).toBeNull();
  });

  test("a person deactivated while signed in is signed out at once and cannot sign back in", async () => {
    const uid = addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    change(`users/${uid}`, { active: false });
    await screen.findByText(DENIED);
    // the session itself ends (no live Firebase session is left behind)
    await waitFor(() => expect(state.currentUser).toBeNull());
    act(() => {
      navigate("/");
    });
    signInViaUI(ANNA, PASSWORD);
    // signing in again explains why they cannot continue, and signs them out again
    await screen.findByText(/has been deactivated/);
    await waitFor(() => expect(state.currentUser).toBeNull());
  });

  test("re-activating a person lets them sign in again (the old session was ended)", async () => {
    const uid = addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    change(`users/${uid}`, { active: false });
    await waitFor(() => expect(state.currentUser).toBeNull());
    change(`users/${uid}`, { active: true });
    act(() => {
      navigate("/");
    });
    signInViaUI(ANNA, PASSWORD);
    expect(await screen.findByText(STAFF_HOME)).toBeTruthy();
  });

  test("the profile document being removed while signed in removes access", async () => {
    const uid = addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    delete state.data[`users/${uid}`];
    act(() => {
      fake.notify();
    });
    await screen.findByText(DENIED);
  });

  test("role staff -> admin while signed in: the staff screen is dropped and /user refuses the admin", async () => {
    const uid = addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    change(`users/${uid}`, { role: "admin" });
    await screen.findByText(DENIED);
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    // going to the admin area now works
    act(() => {
      navigate("/admin");
    });
    expect(await screen.findByText(ADMIN_HOME)).toBeTruthy();
  });

  test("role admin -> staff while signed in: the admin screen is dropped and /admin refuses them", async () => {
    const uid = addBoss();
    renderApp("/");
    signInViaUI(BOSS, PASSWORD);
    await screen.findByText(ADMIN_HOME);
    change(`users/${uid}`, { role: "user" });
    await screen.findByText(DENIED);
    expect(screen.queryByText(ADMIN_HOME)).toBeNull();
    act(() => {
      navigate("/user");
    });
    expect(await screen.findByText(STAFF_HOME)).toBeTruthy();
  });

  test("a demoted admin stops listening to every B/L (the admin screen unmounts its listeners)", async () => {
    const uid = addBoss();
    renderApp("/");
    signInViaUI(BOSS, PASSWORD);
    await screen.findByText(ADMIN_HOME);
    await waitFor(() => expect(profileListenerTargets().some((t) => t.path === "bldraft")).toBe(true));
    change(`users/${uid}`, { role: "user" });
    await screen.findByText(DENIED);
    // The role is now "user": a B/L listener on the whole collection must not stay open.
    expect(profileListenerTargets().some((t) => t.path === "bldraft")).toBe(false);
  });
});

// ================================================================= gating
describe("route gating", () => {
  test("staff cannot open /admin", async () => {
    addAnna();
    preSignIn(ANNA);
    renderApp("/admin");
    expect(await screen.findByText(DENIED)).toBeTruthy();
    expect(screen.queryByText(ADMIN_HOME)).toBeNull();
    expect(screen.queryByText("Approval queue")).toBeNull();
    expect(screen.queryByText("User management")).toBeNull();
  });

  test("staff opening /admin does not even ask Firestore for every B/L or every person", async () => {
    addAnna();
    preSignIn(ANNA);
    renderApp("/admin");
    await screen.findByText(DENIED);
    await waitFor(() => expect(screen.queryByText(STAFF_HOME)).toBeNull());
    expect(everListenedOnBlsOrUsers()).toBe(false);
  });

  test("an admin cannot use the /user content", async () => {
    addBoss();
    preSignIn(BOSS);
    renderApp("/user");
    expect(await screen.findByText(DENIED)).toBeTruthy();
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    expect(screen.queryByText("HOUSE B/L")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(liveQueriesOn("bldraft").length).toBe(0);
  });

  test("a signed-out visitor to /user is refused", async () => {
    addAnna();
    renderApp("/user");
    expect(await screen.findByText(DENIED)).toBeTruthy();
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    expect(screen.queryByText("HOUSE B/L")).toBeNull();
  });

  test("a signed-out visitor to /admin is refused", async () => {
    addBoss();
    renderApp("/admin");
    expect(await screen.findByText(DENIED)).toBeTruthy();
    expect(screen.queryByText(ADMIN_HOME)).toBeNull();
  });

  test("a signed-out visitor to /user or /admin opens no B/L / user-list listener and reads no B/L", async () => {
    addBoss();
    addAnna();
    state.data["bldraft/x__J1"] = { JobNo: "J1", ownerUid: "x", Consignor: "SECRET CORP", sign: "false" };
    renderApp("/admin");
    await screen.findByText(DENIED);
    act(() => {
      navigate("/user");
    });
    await screen.findByText(DENIED);
    expect(everListenedOnBlsOrUsers()).toBe(false);
    expect(document.body.textContent).not.toMatch(/SECRET CORP/);
  });

  test("an unknown route shows the 404 page", async () => {
    renderApp("/no/such/page");
    expect(await screen.findByText("Page not found")).toBeTruthy();
    expect(screen.getByText("404")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Go to the home page/ })).toBeTruthy();
  });

  test("the 404 page link goes back to the sign-in page", async () => {
    renderApp("/whatever");
    click(await screen.findByRole("link", { name: /Go to the home page/ }));
    await expectPath("/");
    expect(screen.getByRole("button", { name: "Sign In" })).toBeTruthy();
  });

  test("an unknown route shows 404 even when signed in (and no app content)", async () => {
    addAnna();
    preSignIn(ANNA);
    renderApp("/userr");
    expect(await screen.findByText("Page not found")).toBeTruthy();
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
  });

  test("a signed-in staff member opening /user directly (page reload) is not shown 'not authorized' while the profile loads", async () => {
    addAnna();
    preSignIn(ANNA);
    renderApp("/user");
    // First paint, before the auth listener and the profile snapshot arrive.
    expect(screen.queryByText(DENIED)).toBeNull();
    expect(await screen.findByText(STAFF_HOME)).toBeTruthy();
  });

  test("a signed-in staff member opening /user directly ends up on the staff screen", async () => {
    addAnna();
    preSignIn(ANNA);
    renderApp("/user");
    expect(await screen.findByText(STAFF_HOME)).toBeTruthy();
    expect(pathNow()).toBe("/user");
  });
});

// ================================================================== logout
describe("logout", () => {
  test("Logout returns to the sign-in page and signs out", async () => {
    addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    click(screen.getByRole("button", { name: "Logout" }));
    await expectPath("/");
    expect(await screen.findByRole("button", { name: "Sign In" })).toBeTruthy();
    expect(state.currentUser).toBeNull();
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    expect(screen.queryByText(ANNA)).toBeNull();
  });

  test("after logout nothing stays subscribed except the auth listener", async () => {
    addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    expect(state.listeners.size).toBeGreaterThan(0);
    click(screen.getByRole("button", { name: "Logout" }));
    await screen.findByRole("button", { name: "Sign In" });
    await waitFor(() => expect(state.listeners.size).toBe(0));
    expect(state.authListeners.size).toBe(1);
  });

  test("after logout /user and /admin are refused again and show none of the previous person's data", async () => {
    addAnna();
    state.data["bldraft/uid_anna__J1"] = { JobNo: "J1", jobKey: "j1", ownerUid: uidOf(ANNA), Consignor: "PRIVATE CO", sign: "false" };
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    click(screen.getByRole("button", { name: "Logout" }));
    await screen.findByRole("button", { name: "Sign In" });
    act(() => {
      navigate("/user");
    });
    await screen.findByText(DENIED);
    act(() => {
      navigate("/admin");
    });
    await screen.findByText(DENIED);
    expect(document.body.textContent).not.toMatch(/PRIVATE CO/);
    expect(document.body.textContent).not.toMatch(ANNA);
  });

  test("the previous person's typed form content is not shown to the next person who signs in", async () => {
    addAnna();
    addPerson("carl@gmail.com", { role: "user" });
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    type(document.getElementById("field-JobNo"), "ANNA-JOB-1");
    click(screen.getByRole("button", { name: "Logout" }));
    await screen.findByRole("button", { name: "Sign In" });
    signInViaUI("carl@gmail.com", PASSWORD);
    await screen.findByText(STAFF_HOME);
    expect(document.getElementById("field-JobNo").value).toBe("");
    expect(document.body.textContent).not.toMatch(/ANNA-JOB-1/);
  });

  test("admin Logout returns to sign-in and clears the admin listeners", async () => {
    addBoss();
    renderApp("/");
    signInViaUI(BOSS, PASSWORD);
    await screen.findByText(ADMIN_HOME);
    click(screen.getByRole("button", { name: "Logout" }));
    await expectPath("/");
    await screen.findByRole("button", { name: "Sign In" });
    await waitFor(() => expect(state.listeners.size).toBe(0));
    expect(state.currentUser).toBeNull();
  });

  test("the e-mail and password typed before are not pre-filled after logout and sign-in again", async () => {
    addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    click(screen.getByRole("button", { name: "Logout" }));
    await screen.findByRole("button", { name: "Sign In" });
    expect(screen.getByLabelText("Email Address").value).toBe("");
    expect(screen.getByLabelText("Password").value).toBe("");
  });
});

// ========================================================= forced password change
describe("mustChangePassword", () => {
  const NEW_PW = "brand-new-pw-9";
  const submitBtn = () => screen.getByRole("button", { name: "Set password" });
  const fillNew = (a, b) => {
    if (a) type(screen.getByLabelText("New password"), a);
    if (b) type(screen.getByLabelText("Repeat the new password"), b);
  };

  const signInMustChange = async (overrides = {}) => {
    const uid = addAnna({ mustChangePassword: true, ...overrides });
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText("Choose a new password");
    return uid;
  };

  test("shows the 'Choose a new password' screen instead of the app", async () => {
    await signInMustChange();
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    expect(screen.queryByText("HOUSE B/L")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign In" })).toBeNull();
  });

  test("it is shown on every route, so the app cannot be reached by typing a URL", async () => {
    await signInMustChange();
    for (const p of ["/user", "/admin", "/", "/nowhere"]) {
      act(() => {
        navigate(p);
      });
      expect(await screen.findByText("Choose a new password")).toBeTruthy();
      expect(screen.queryByText(STAFF_HOME)).toBeNull();
      expect(screen.queryByText(ADMIN_HOME)).toBeNull();
      expect(screen.queryByText("Page not found")).toBeNull();
    }
  });

  test("while the password is still temporary no B/L listener or notification listener is opened", async () => {
    await signInMustChange();
    expect(state.queries.filter((q) => q.live)).toEqual([]);
  });

  test("an admin who must change the password gets the same screen and not the admin area", async () => {
    addBoss({ mustChangePassword: true });
    renderApp("/");
    signInViaUI(BOSS, PASSWORD);
    await screen.findByText("Choose a new password");
    expect(screen.queryByText(ADMIN_HOME)).toBeNull();
    expect(liveQueriesOn("bldraft").length).toBe(0);
  });

  test("a deactivated person flagged mustChangePassword is refused, not shown the password screen", async () => {
    addAnna({ mustChangePassword: true, active: false });
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(/has been deactivated/);
    expect(screen.queryByText("Choose a new password")).toBeNull();
    await waitFor(() => expect(state.currentUser).toBeNull());
  });

  test("validation: fewer than 8 characters is refused and nothing is written", async () => {
    const uid = await signInMustChange();
    fillNew("short12", "short12");
    click(submitBtn());
    expect((await screen.findByRole("alert")).textContent).toBe("Use at least 8 characters.");
    expect(state.users[ANNA].password).toBe(PASSWORD);
    expect(state.data[`users/${uid}`].mustChangePassword).toBe(true);
  });

  test("validation: exactly 8 characters is accepted", async () => {
    await signInMustChange();
    fillNew("12345678", "12345678");
    click(submitBtn());
    await screen.findByText(STAFF_HOME);
    expect(state.users[ANNA].password).toBe("12345678");
  });

  test("validation: empty fields are refused", async () => {
    await signInMustChange();
    click(submitBtn());
    expect((await screen.findByRole("alert")).textContent).toBe("Use at least 8 characters.");
  });

  test("validation: the two passwords must match", async () => {
    const uid = await signInMustChange();
    fillNew(NEW_PW, NEW_PW + "x");
    click(submitBtn());
    expect((await screen.findByRole("alert")).textContent).toBe("The two passwords do not match.");
    expect(state.users[ANNA].password).toBe(PASSWORD);
    expect(state.data[`users/${uid}`].mustChangePassword).toBe(true);
  });

  test("success: the password is changed, the flag is cleared and the app is shown", async () => {
    const uid = await signInMustChange();
    fillNew(NEW_PW, NEW_PW);
    click(submitBtn());
    await expectPath("/user");
    expect(await screen.findByText(STAFF_HOME)).toBeTruthy();
    expect(screen.queryByText("Choose a new password")).toBeNull();
    expect(state.users[ANNA].password).toBe(NEW_PW);
    expect(state.data[`users/${uid}`].mustChangePassword).toBe(false);
    // only that flag was written to the profile; role/active/email untouched
    expect(state.data[`users/${uid}`]).toMatchObject({ role: "user", active: true, email: ANNA });
    const profileWrites = state.writes.filter((w) => w.path === `users/${uid}`);
    expect(profileWrites).toEqual([{ path: `users/${uid}`, data: { mustChangePassword: false } }]);
  });

  test("success for an admin lands on /admin", async () => {
    addBoss({ mustChangePassword: true });
    renderApp("/");
    signInViaUI(BOSS, PASSWORD);
    await screen.findByText("Choose a new password");
    fillNew(NEW_PW, NEW_PW);
    click(submitBtn());
    await expectPath("/admin");
    expect(await screen.findByText(ADMIN_HOME)).toBeTruthy();
  });

  test("after the change the OLD password no longer signs in and the new one does", async () => {
    await signInMustChange();
    fillNew(NEW_PW, NEW_PW);
    click(submitBtn());
    await screen.findByText(STAFF_HOME);
    click(screen.getByRole("button", { name: "Logout" }));
    await screen.findByRole("button", { name: "Sign In" });
    signInViaUI(ANNA, PASSWORD);
    expect(await screen.findByText("Invalid email or password.")).toBeTruthy();
    clear(screen.getByLabelText("Password"));
    type(screen.getByLabelText("Password"), NEW_PW);
    clickSignIn();
    await expectPath("/user");
  });

  test("a failing updatePassword is reported with its message and the flag stays set", async () => {
    const uid = await signInMustChange();
    jest.spyOn(fake.auth, "updatePassword").mockRejectedValueOnce(Object.assign(new Error("Backend exploded"), { code: "auth/internal-error" }));
    fillNew(NEW_PW, NEW_PW);
    click(submitBtn());
    expect((await screen.findByRole("alert")).textContent).toBe("Backend exploded");
    expect(screen.getByText("Choose a new password")).toBeTruthy();
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    expect(state.data[`users/${uid}`].mustChangePassword).toBe(true);
    expect(state.users[ANNA].password).toBe(PASSWORD);
    // the button is usable again
    expect(submitBtn().disabled).toBe(false);
  });

  test("auth/requires-recent-login explains to sign out and in again", async () => {
    await signInMustChange();
    jest.spyOn(fake.auth, "updatePassword").mockRejectedValueOnce(Object.assign(new Error("x"), { code: "auth/requires-recent-login" }));
    fillNew(NEW_PW, NEW_PW);
    click(submitBtn());
    expect((await screen.findByRole("alert")).textContent).toBe("Please sign out and sign in again, then change the password.");
  });

  test("an error without a message falls back to a generic text", async () => {
    await signInMustChange();
    jest.spyOn(fake.auth, "updatePassword").mockRejectedValueOnce({});
    fillNew(NEW_PW, NEW_PW);
    click(submitBtn());
    expect((await screen.findByRole("alert")).textContent).toBe("Could not change the password.");
  });

  test("when the password changed but clearing the flag fails, the user is told (and not shown the app)", async () => {
    const uid = await signInMustChange();
    jest.spyOn(fake.firestore, "updateDoc").mockRejectedValueOnce(new Error("Missing or insufficient permissions."));
    fillNew(NEW_PW, NEW_PW);
    click(submitBtn());
    expect((await screen.findByRole("alert")).textContent).toMatch(/permissions/);
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
    expect(state.data[`users/${uid}`].mustChangePassword).toBe(true);
  });

  test("a retry after a failure works", async () => {
    await signInMustChange();
    jest.spyOn(fake.auth, "updatePassword").mockRejectedValueOnce(new Error("temporary glitch"));
    fillNew(NEW_PW, NEW_PW);
    click(submitBtn());
    await screen.findByText("temporary glitch");
    click(submitBtn());
    await screen.findByText(STAFF_HOME);
  });

  test("the Logout button on the password screen signs out and returns to sign-in", async () => {
    await signInMustChange();
    click(screen.getByRole("button", { name: "Logout" }));
    await screen.findByRole("button", { name: "Sign In" });
    expect(state.currentUser).toBeNull();
    expect(screen.queryByText("Choose a new password")).toBeNull();
  });

  test("an admin flagging a person while they are signed in forces the password screen at once", async () => {
    const uid = addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    change(`users/${uid}`, { mustChangePassword: true });
    expect(await screen.findByText("Choose a new password")).toBeTruthy();
    expect(screen.queryByText(STAFF_HOME)).toBeNull();
  });
});

// ===================================================== nothing sensitive stored
describe("browser storage", () => {
  const dump = () =>
    JSON.stringify([
      ...Object.entries(window.localStorage),
      ...Object.entries(window.sessionStorage),
    ]);

  test("no password, role or e-mail is written to localStorage/sessionStorage by sign-in, use and logout", async () => {
    addAnna();
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    expect(dump()).not.toContain(PASSWORD);
    click(screen.getByRole("button", { name: "Logout" }));
    await screen.findByRole("button", { name: "Sign In" });
    expect(window.localStorage.length).toBe(0);
    expect(dump()).not.toContain(PASSWORD);
    expect(dump()).not.toMatch(/admin|"user"|role/i);
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  test("no password or role is stored for an admin session either", async () => {
    addBoss();
    renderApp("/");
    signInViaUI(BOSS, PASSWORD);
    await screen.findByText(ADMIN_HOME);
    expect(dump()).not.toContain(PASSWORD);
    expect(dump()).not.toMatch(/role|admin/i);
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  test("a failed sign-in stores nothing", async () => {
    addAnna();
    renderApp("/");
    signInViaUI(ANNA, "wrong-wrong");
    await screen.findByText("Invalid email or password.");
    expect(window.localStorage.length).toBe(0);
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  test("the forced password change stores neither the old nor the new password", async () => {
    addAnna({ mustChangePassword: true });
    renderApp("/");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText("Choose a new password");
    type(screen.getByLabelText("New password"), "brand-new-pw-9");
    type(screen.getByLabelText("Repeat the new password"), "brand-new-pw-9");
    click(screen.getByRole("button", { name: "Set password" }));
    await screen.findByText(STAFF_HOME);
    expect(dump()).not.toContain("brand-new-pw-9");
    expect(dump()).not.toContain(PASSWORD);
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  test("planting a fake 'role: admin' / 'password' in localStorage does not grant anything", async () => {
    addAnna();
    window.localStorage.setItem("role", "admin");
    window.localStorage.setItem("user", JSON.stringify({ email: BOSS, role: "admin" }));
    window.localStorage.setItem("appUsers", JSON.stringify([{ email: BOSS, password: "x", role: "admin" }]));
    renderApp("/admin");
    expect(await screen.findByText(DENIED)).toBeTruthy();
    expect(screen.queryByText(ADMIN_HOME)).toBeNull();
    // and signing in as staff still yields staff
    act(() => {
      navigate("/");
    });
    signInViaUI(ANNA, PASSWORD);
    await expectPath("/user");
    await screen.findByText(STAFF_HOME);
  });
});

// ========================================== the page never shows secrets
describe("what is rendered", () => {
  test("the password input is of type password and the page never prints the password", async () => {
    addAnna();
    renderApp("/");
    expect(screen.getByLabelText("Password").type).toBe("password");
    signInViaUI(ANNA, PASSWORD);
    await screen.findByText(STAFF_HOME);
    expect(document.body.textContent).not.toContain(PASSWORD);
  });
});
