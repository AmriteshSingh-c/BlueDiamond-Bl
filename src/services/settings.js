// Print template + layout (systemSettings/billTemplate) and the admin's signature
// image (secure/signature). Any active person reads them; only the admin writes.
// The signature is stored here, NOT in the app bundle: a file inside the bundle
// can be downloaded by anyone who opens the website.
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "./firebase";

const TEMPLATE = ["systemSettings", "billTemplate"];

export async function loadTemplate() {
  const snap = await getDoc(doc(db, ...TEMPLATE));
  return snap.exists() ? snap.data() : null;
}

export const saveTemplate = (payload, adminEmail) =>
  setDoc(
    doc(db, ...TEMPLATE),
    { ...payload, updatedBy: adminEmail, updatedAt: serverTimestamp() },
    { merge: true }
  );

export const subscribeSignature = (cb, onError) =>
  onSnapshot(
    doc(db, "secure", "signature"),
    (snap) => cb(snap.exists() ? snap.data().dataUrl || null : null),
    onError
  );

export const saveSignature = (dataUrl, adminEmail) =>
  setDoc(doc(db, "secure", "signature"), {
    dataUrl,
    updatedBy: adminEmail,
    updatedAt: serverTimestamp(),
  });
