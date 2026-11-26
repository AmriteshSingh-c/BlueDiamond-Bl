// The ONLY place the Firebase app is created. Every other file reaches Firebase
// through the modules in src/services (auth, jobs, users, lanes, ...), so access
// to the data stays in one reviewable layer.
import { initializeApp, deleteApp } from "firebase/app";
import {
  browserSessionPersistence,
  connectAuthEmulator,
  getAuth,
  setPersistence,
} from "firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";

// REACT_APP_USE_EMULATOR=true runs the app against the local Firebase emulators
// (see README "Run against the emulators"): nothing touches a real project.
export const USE_EMULATOR = process.env.REACT_APP_USE_EMULATOR === "true";
const EMULATOR_HOST = "127.0.0.1";

const realConfig = {
  apiKey: process.env.REACT_APP_apiKey,
  authDomain: process.env.REACT_APP_authDomain,
  projectId: process.env.REACT_APP_projectId,
  storageBucket: process.env.REACT_APP_storageBucket,
  messagingSenderId: process.env.REACT_APP_messagingSenderId,
  appId: process.env.REACT_APP_appId,
};
const config = USE_EMULATOR
  ? { apiKey: "demo-key", projectId: "demo-bluediamond", appId: "demo" }
  : realConfig;

const app = initializeApp(config);
export const auth = getAuth(app);
export const db = getFirestore(app);

if (USE_EMULATOR) {
  connectAuthEmulator(auth, `http://${EMULATOR_HOST}:9199`, { disableWarnings: true });
  connectFirestoreEmulator(db, EMULATOR_HOST, 8181);
}
// A session ends when the browser tab is closed (shared office computers).
setPersistence(auth, browserSessionPersistence).catch(() => {});

// A second, throw-away app instance used only by the admin to create another
// person's account: creating a user signs that user in on the instance used,
// so doing it on the main one would sign the admin out.
export async function withSecondaryAuth(fn) {
  const second = initializeApp(config, `secondary-${Date.now()}`);
  const secondAuth = getAuth(second);
  if (USE_EMULATOR) {
    connectAuthEmulator(secondAuth, `http://${EMULATOR_HOST}:9199`, { disableWarnings: true });
  }
  try {
    return await fn(secondAuth);
  } finally {
    await deleteApp(second).catch(() => {});
  }
}

export default app;
