// The admin's signature and stamp pictures (secure/signature, secure/stamp). Any active
// person reads them; only the admin writes or removes them. (Print layouts live in
// bltemplates, see templates.js.)
// They are stored here, NOT in the app bundle: a file inside the bundle can be downloaded
// by anyone who opens the website.
import { deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "./firebase";

const subscribeImage = (name) => (cb, onError) =>
  onSnapshot(
    doc(db, "secure", name),
    (snap) => cb(snap.exists() ? snap.data().dataUrl || null : null),
    onError
  );

const saveImage = (name) => (dataUrl, adminEmail) =>
  setDoc(doc(db, "secure", name), { dataUrl, updatedBy: adminEmail, updatedAt: serverTimestamp() });

const removeImage = (name) => () => deleteDoc(doc(db, "secure", name));

export const subscribeSignature = subscribeImage("signature");
export const saveSignature = saveImage("signature");
export const removeSignature = removeImage("signature");

export const subscribeStamp = subscribeImage("stamp");
export const saveStamp = saveImage("stamp");
export const removeStamp = removeImage("stamp");
