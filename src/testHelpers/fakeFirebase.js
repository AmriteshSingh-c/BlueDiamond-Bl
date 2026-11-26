// In-memory stand-in for firebase/auth and firebase/firestore, used by the UI
// tests. It is NOT a security model: who may read what is enforced by
// firestore.rules and is tested against the real emulator (npm run test:rules).
// What it does copy from the real SDK:
//  - doc() throws for an odd number of path segments (e.g. an id containing "/")
//  - setDoc() rejects documents containing undefined values
//  - snapshots are delivered asynchronously
//  - Firebase Auth lowercases e-mail addresses
// It also records every query (state.queries) so tests can check that the app
// only ever asks for data it is allowed to see.
const state = {
  users: {}, // email -> { password, uid }
  currentUser: null, // { uid, email }
  authListeners: new Set(),
  data: {}, // "collection/id/sub/id" -> document
  snapListeners: new Set(), // callbacks (tests invoke them directly in places)
  listeners: new Map(), // cb -> { target }
  holdSnapshots: false,
  failWrites: false,
  signInDelay: 0,
  writes: [],
  queries: [],
  resets: [],
  subscriptions: 0,
};

const clone = (o) => JSON.parse(JSON.stringify(o));
const TS = "__serverTimestamp__";

// ---- views used by the older tests: state.docs (bldraft) and state.extra.<collection>
const collectionView = (col) =>
  new Proxy(
    {},
    {
      get: (_, id) => (typeof id === "string" ? state.data[`${col}/${id}`] : undefined),
      set: (_, id, value) => {
        state.data[`${col}/${id}`] = clone(value);
        return true;
      },
      deleteProperty: (_, id) => {
        delete state.data[`${col}/${id}`];
        return true;
      },
      ownKeys: () => idsIn(col),
      has: (_, id) => `${col}/${id}` in state.data,
      getOwnPropertyDescriptor: (_, id) =>
        `${col}/${id}` in state.data ? { enumerable: true, configurable: true, value: state.data[`${col}/${id}`] } : undefined,
    }
  );
const idsIn = (col) =>
  Object.keys(state.data)
    .filter((p) => p.startsWith(col + "/") && !p.slice(col.length + 1).includes("/"))
    .map((p) => p.slice(col.length + 1))
    .sort();
Object.defineProperty(state, "docs", { get: () => collectionView("bldraft"), set: (v) => { clearCol("bldraft"); Object.entries(v || {}).forEach(([k, d]) => (state.data[`bldraft/${k}`] = clone(d))); } });
const clearCol = (col) => idsIn(col).forEach((id) => delete state.data[`${col}/${id}`]);
Object.defineProperty(state, "extra", {
  get: () =>
    new Proxy(
      {},
      {
        get: (_, col) => (typeof col === "string" && idsIn(col).length ? collectionView(col) : undefined),
        set: (_, col, v) => {
          clearCol(col);
          Object.entries(v || {}).forEach(([k, d]) => (state.data[`${col}/${k}`] = clone(d)));
          return true;
        },
      }
    ),
  set: () => {},
});

function reset() {
  state.users = {};
  state.currentUser = null;
  state.authListeners.clear();
  state.data = {};
  state.snapListeners.clear();
  state.listeners.clear();
  state.holdSnapshots = false;
  state.failWrites = false;
  state.signInDelay = 0;
  state.writes = [];
  state.queries = [];
  state.resets = [];
  state.subscriptions = 0;
}

// ------------------------------------------------------------------ helpers
const resolveTs = (v) => {
  if (v && typeof v === "object") {
    if (v[TS]) return new Date().toISOString();
    return Array.isArray(v) ? v.map(resolveTs) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveTs(x)]));
  }
  return v;
};
function hasUndefined(v, path = "") {
  if (v === undefined) return path || "(root)";
  if (v && typeof v === "object") {
    for (const k of Object.keys(v)) {
      const r = hasUndefined(v[k], path ? `${path}.${k}` : k);
      if (r) return r;
    }
  }
  return null;
}
const docSnap = (path, data) => ({
  id: path.split("/").pop(),
  ref: { type: "doc", path },
  exists: () => data !== undefined,
  data: () => (data === undefined ? undefined : clone(data)),
});

function runQuery(target) {
  const col = target.type === "query" ? target.path : target.path;
  let ids = idsIn(col);
  let docs = ids.map((id) => ({ id, data: state.data[`${col}/${id}`] }));
  const cons = target.type === "query" ? target.constraints : [];
  const get = (d, f) => d[f];
  cons.filter((c) => c.kind === "where").forEach(({ field, op, value }) => {
    docs = docs.filter(({ data }) => {
      const v = get(data, field);
      if (op === "==") return v === value;
      if (op === ">=") return v !== undefined && v >= value;
      if (op === "<=") return v !== undefined && v <= value;
      if (op === "in") return value.includes(v);
      throw new Error("fake: unsupported operator " + op);
    });
  });
  cons.filter((c) => c.kind === "orderBy").forEach(({ field }) => {
    docs = docs.filter(({ data }) => data[field] !== undefined);
    docs.sort((a, b) => (a.data[field] > b.data[field] ? 1 : a.data[field] < b.data[field] ? -1 : 0));
  });
  const lim = cons.find((c) => c.kind === "limit");
  if (lim) docs = docs.slice(0, lim.n);
  return {
    size: docs.length,
    empty: docs.length === 0,
    docs: docs.map(({ id }) => docSnap(`${col}/${id}`, state.data[`${col}/${id}`])),
  };
}
const snapshotFor = (target) =>
  target.type === "doc" ? docSnap(target.path, state.data[target.path]) : runQuery(target);

function notifySnap() {
  if (state.holdSnapshots) return;
  state.listeners.forEach(({ target }, cb) => cb(snapshotFor(target)));
}
function releaseSnapshots() {
  state.holdSnapshots = false;
  notifySnap();
}
function notifyAuth() {
  state.authListeners.forEach((cb) => cb(state.currentUser));
}

const authErr = (code) => Object.assign(new Error(`Firebase: Error (${code}).`), { code });
const uidOf = (email) => `uid_${email.split("@")[0]}`;

// ---------------------------------------------------------------- auth fake
const authObj = {
  get currentUser() {
    return state.currentUser;
  },
};
const auth = {
  getAuth: () => authObj,
  signInWithEmailAndPassword: async (a, email, password) => {
    if (state.signInDelay) await new Promise((r) => setTimeout(r, state.signInDelay));
    if (!email) throw authErr("auth/invalid-email");
    const key = email.toLowerCase();
    const u = state.users[key];
    if (!u || u.password !== password) throw authErr("auth/invalid-credential");
    const user = { uid: u.uid || uidOf(key), email: key };
    if (a && a.secondary) return { user }; // a secondary instance never changes who is signed in
    state.currentUser = user;
    notifyAuth();
    return { user: state.currentUser };
  },
  createUserWithEmailAndPassword: async (a, email, password) => {
    const key = email.toLowerCase();
    if (state.users[key]) throw authErr("auth/email-already-in-use");
    if (!password || password.length < 6) throw authErr("auth/weak-password");
    state.users[key] = { password, uid: uidOf(key) };
    const user = { uid: uidOf(key), email: key };
    // creating a user on a secondary instance must not sign anybody in on the main one
    if (!(a && a.secondary)) {
      state.currentUser = user;
      notifyAuth();
    }
    return { user };
  },
  updatePassword: async (user, password) => {
    if (!user) throw authErr("auth/requires-recent-login");
    if (!password || password.length < 6) throw authErr("auth/weak-password");
    state.users[user.email].password = password;
  },
  sendPasswordResetEmail: async (_a, email) => {
    state.resets.push(email.toLowerCase());
  },
  signOut: async () => {
    state.currentUser = null;
    notifyAuth();
  },
  onAuthStateChanged: (_a, cb) => {
    state.authListeners.add(cb);
    Promise.resolve().then(() => {
      if (state.authListeners.has(cb)) cb(state.currentUser);
    });
    return () => state.authListeners.delete(cb);
  },
};

// ------------------------------------------------------------ firestore fake
const segs = (parts) => parts.filter((p) => p !== undefined);
const firestore = {
  getFirestore: () => ({}),
  collection: (_base, ...parts) => {
    const s = segs(parts);
    if (!s.length || s.length % 2 === 0 || s.some((p) => !p || String(p).includes("/"))) {
      throw new Error("Invalid collection reference: " + s.join("/"));
    }
    return { type: "collection", path: s.join("/"), name: s[s.length - 1] };
  },
  doc: (base, ...parts) => {
    const all = base && base.type === "collection" ? [base.path, ...parts] : parts;
    // like the real SDK, every part is split on "/" (so an id with "/" makes an odd path)
    const flat = all.flatMap((p) => String(p).split("/"));
    if (flat.some((p) => !p) || flat.length % 2 !== 0) {
      throw new Error(
        `Invalid document reference. Document references must have an even number of segments, but ${flat.join("/")} has an invalid id.`
      );
    }
    return { type: "doc", path: flat.join("/"), id: flat[flat.length - 1], col: flat.slice(0, -1).join("/") };
  },
  query: (col, ...constraints) => ({ type: "query", path: col.path, constraints }),
  where: (field, op, value) => ({ kind: "where", field, op, value }),
  orderBy: (field) => ({ kind: "orderBy", field }),
  limit: (n) => ({ kind: "limit", n }),
  serverTimestamp: () => ({ [TS]: true }),
  getDoc: async (ref) => docSnap(ref.path, state.data[ref.path]),
  getDocs: async (target) => {
    if (target.type === "query") state.queries.push({ path: target.path, constraints: clone(target.constraints) });
    else state.queries.push({ path: target.path, constraints: [] });
    return runQuery(target);
  },
  setDoc: async (ref, data, options) => {
    if (state.failWrites) throw new Error("Missing or insufficient permissions.");
    const bad = hasUndefined(data);
    if (bad) {
      throw new Error(`Function setDoc() called with invalid data. Unsupported field value: undefined (found in field ${bad})`);
    }
    const value = resolveTs(clone(data));
    state.data[ref.path] = options && options.merge ? { ...(state.data[ref.path] || {}), ...value } : value;
    state.writes.push({ path: ref.path, data: clone(value) });
    notifySnap();
  },
  updateDoc: async (ref, data) => {
    if (state.failWrites) throw new Error("Missing or insufficient permissions.");
    if (!(ref.path in state.data)) throw new Error("No document to update: " + ref.path);
    state.data[ref.path] = { ...state.data[ref.path], ...resolveTs(clone(data)) };
    state.writes.push({ path: ref.path, data: clone(data) });
    notifySnap();
  },
  deleteDoc: async (ref) => {
    if (state.failWrites) throw new Error("Missing or insufficient permissions.");
    delete state.data[ref.path];
    notifySnap();
  },
  runTransaction: async (_db, fn) => {
    if (state.failWrites) throw new Error("Missing or insufficient permissions.");
    const pending = [];
    const tx = {
      get: async (ref) => docSnap(ref.path, state.data[ref.path]),
      set: (ref, data) => pending.push([ref, data]),
    };
    const result = await fn(tx);
    for (const [ref, data] of pending) {
      const bad = hasUndefined(data);
      if (bad) throw new Error("Unsupported field value: undefined (found in field " + bad + ")");
      state.data[ref.path] = resolveTs(clone(data));
      state.writes.push({ path: ref.path, data: clone(data) });
    }
    notifySnap();
    return result;
  },
  onSnapshot: (target, cb, errCb) => {
    state.subscriptions += 1;
    if (target.type === "query") state.queries.push({ path: target.path, constraints: clone(target.constraints), live: true });
    state.snapListeners.add(cb);
    state.listeners.set(cb, { target });
    Promise.resolve().then(() => {
      if (state.listeners.has(cb) && !state.holdSnapshots) cb(snapshotFor(target));
    });
    return () => {
      state.snapListeners.delete(cb);
      state.listeners.delete(cb);
    };
  },
};

// The mocked ../services/firebase module: a shared secondary-auth runner.
const services = {
  auth: authObj,
  db: {},
  USE_EMULATOR: false,
  withSecondaryAuth: async (fn) => fn({ secondary: true }),
};

module.exports = { state, reset, releaseSnapshots, notify: notifySnap, auth, firestore, services, uidOf };
