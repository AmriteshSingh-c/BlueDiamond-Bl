import {
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
} from "firebase/auth";
import { doc, onSnapshot, updateDoc } from "firebase/firestore";
import { auth, db } from "./firebase";

export const signIn = (email, password) =>
  signInWithEmailAndPassword(auth, email, password);

export const logout = () => signOut(auth);

export const onAuth = (cb) => onAuthStateChanged(auth, cb);

// The profile (role / active / mustChangePassword) lives in Firestore at
// users/{uid}. Roles are never taken from the e-mail address or from the token
// the browser holds, so changing them is an admin action with server-side rules.
export const subscribeProfile = (uid, cb, onError) =>
  onSnapshot(
    doc(db, "users", uid),
    (snap) => cb(snap.exists() ? { uid, ...snap.data() } : null),
    onError
  );

export const sendReset = (email) => sendPasswordResetEmail(auth, email);

// Forced password change after an admin created the account.
export async function changeOwnPassword(uid, newPassword) {
  await updatePassword(auth.currentUser, newPassword);
  await updateDoc(doc(db, "users", uid), { mustChangePassword: false });
}
