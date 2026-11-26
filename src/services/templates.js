// Print layouts (scan + field boxes) designed by the admin: bltemplates/{id}.
// Any active person may read them (the editor needs them); only the admin writes.
// A B/L stores the chosen layout id in its field templateId.
import { collection, deleteDoc, doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "./firebase";

export const subscribeTemplates = (cb, onError) =>
  onSnapshot(
    collection(db, "bltemplates"),
    (snap) => cb(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
    onError
  );

// payload = { name, pages, updatedBy, updatedAt } (updatedBy must be the admin's own e-mail).
export const saveTemplate = (id, payload) => setDoc(doc(db, "bltemplates", id), payload);

export const deleteTemplate = (id) => deleteDoc(doc(db, "bltemplates", id));
