// Team management (admin only). Profiles live at users/{uid}:
//   { email, role: "admin" | "user", active, mustChangePassword, createdBy, createdAt }
// The admin can add anybody (any e-mail address, no e-mail verification is
// needed), give them a role, deactivate or re-activate them, and send a
// password-reset e-mail. A deactivated person can still authenticate with
// Firebase, but the security rules give them no data at all and the app signs
// them out.
import { createUserWithEmailAndPassword, signInWithEmailAndPassword } from "firebase/auth";
import { collection, doc, getDoc, onSnapshot, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { db, withSecondaryAuth } from "./firebase";
import { AppError } from "./errors";
import { sendReset } from "./auth";

export const ROLES = ["user", "admin"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const subscribeUsers = (cb, onError) =>
  onSnapshot(
    collection(db, "users"),
    (snap) =>
      cb(
        snap.docs
          .map((d) => ({ uid: d.id, ...d.data() }))
          .sort((a, b) => String(a.email).localeCompare(String(b.email)))
      ),
    onError
  );

// A readable one-time password (no look-alike characters).
export function generatePassword(length = 12) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = new Uint32Array(length);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

const authMessage = (e) => {
  switch (e && e.code) {
    case "auth/email-already-in-use":
      return "That e-mail already has an account.";
    case "auth/invalid-email":
      return "Please enter a valid e-mail address.";
    case "auth/weak-password":
      return "The password is too weak (use at least 8 characters).";
    default:
      return (e && e.message) || "Could not create the account.";
  }
};

export async function inviteUser(admin, { email, role, password }) {
  const clean = String(email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(clean)) throw new AppError("invalid-email", "Please enter a valid e-mail address.");
  if (!ROLES.includes(role)) throw new AppError("invalid-role", "Choose a role.");
  if (!password || password.length < 8) {
    throw new AppError("weak-password", "The password must be at least 8 characters.");
  }
  // 1. create the sign-in account on a throw-away instance (so the admin stays signed in)
  let uid;
  try {
    uid = await withSecondaryAuth(async (secondAuth) => {
      try {
        const cred = await createUserWithEmailAndPassword(secondAuth, clean, password);
        return cred.user.uid;
      } catch (e) {
        if (!e || e.code !== "auth/email-already-in-use") throw e;
        // The account may exist from an earlier attempt that failed before its profile
        // was saved. With the same temporary password we can find it and finish the job.
        let cred;
        try {
          cred = await signInWithEmailAndPassword(secondAuth, clean, password);
        } catch (signInError) {
          throw e; // a different password: it is somebody else's complete account
        }
        const existing = await getDoc(doc(db, "users", cred.user.uid));
        if (existing.exists()) throw e; // a complete account: really a duplicate
        return cred.user.uid;
      }
    });
  } catch (e) {
    throw new AppError(e.code || "create-failed", authMessage(e));
  }
  // 2. the profile (role, active flag). If this fails the account exists without one;
  // adding the same e-mail and temporary password again repairs it.
  try {
    await setDoc(doc(db, "users", uid), {
      email: clean,
      role,
      active: true,
      mustChangePassword: true,
      createdBy: admin.uid,
      createdAt: serverTimestamp(),
    });
  } catch (e) {
    throw new AppError(
      "profile-failed",
      "The sign-in account was created but its access record could not be saved. " +
        "Add the same e-mail with the same temporary password again to finish."
    );
  }
  return { uid, email: clean };
}

export const setActive = (uid, active) => updateDoc(doc(db, "users", uid), { active: !!active });

export const setRole = (uid, role) => {
  if (!ROLES.includes(role)) throw new AppError("invalid-role", "Choose a role.");
  return updateDoc(doc(db, "users", uid), { role });
};

export const sendPasswordReset = (email) => sendReset(email);
