// The admin's signature image (secure/signature). Any active person reads it; only
// the admin writes. (Print layouts live in bltemplates, see templates.js.)
// The signature is stored here, NOT in the app bundle: a file inside the bundle
// can be downloaded by anyone who opens the website.
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "./firebase";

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
