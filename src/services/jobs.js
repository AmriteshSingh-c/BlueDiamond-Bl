// B/L documents (see docs/DATA-MODEL.md).
//   bldraft/{createdByUid}__{jobId}   ownerUid (a field) is the CURRENT owner
// Staff can only ever read documents they own (the Firestore rules enforce it and
// every query here is already narrowed to the owner). The admin reads all, and may
// only change the approval / revision / ownership fields, never the content.
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from "firebase/firestore";
import { db } from "./firebase";
import { AppError } from "./errors";
import { docIdFor, isSigned, normJob } from "../utils/jobs";

const COL = "bldraft";
const END = "";
const withId = (snap) => ({ ...snap.data(), _id: snap.id });

export const jobDocId = (uid, jobNo) => {
  const key = docIdFor(jobNo);
  return key ? `${uid}__${key}` : null;
};

const prefixQuery = (prefix, extra, max) => {
  const p = normJob(prefix);
  return query(
    collection(db, COL),
    ...extra,
    where("jobKey", ">=", p),
    where("jobKey", "<=", p + END),
    orderBy("jobKey"),
    limit(max)
  );
};

// ---------------------------------------------------------------- staff

// Search / type-ahead: this person's own B/Ls whose Job No starts with `prefix`
// (case-insensitive). Never returns anybody else's documents.
export async function searchOwnJobs(uid, prefix, max = 8) {
  if (!normJob(prefix)) return [];
  const snap = await getDocs(prefixQuery(prefix, [where("ownerUid", "==", uid)], max));
  return snap.docs.map(withId);
}

// The one B/L of this person with exactly this Job No (or null).
export async function findOwnJob(uid, jobNo) {
  const key = normJob(jobNo);
  if (!key) return null;
  const snap = await getDocs(
    query(collection(db, COL), where("ownerUid", "==", uid), where("jobKey", "==", key), limit(1))
  );
  return snap.empty ? null : withId(snap.docs[0]);
}

// Saves a B/L for its owner. `content` is the form (content fields only);
// `loadedId` is the id of the document currently open in the editor, if any.
export async function saveJob(user, content, { loadedId } = {}) {
  const jobNo = String(content.JobNo || "").trim();
  if (!jobNo) throw new AppError("job-required", "Job No is required");
  const newId = jobDocId(user.uid, jobNo);
  if (!newId) throw new AppError("job-invalid", "This Job No is not valid");

  const existing = await findOwnJob(user.uid, jobNo); // owner-scoped: never sees other people's
  if (existing && isSigned(existing)) {
    throw new AppError("locked", "This B/L is signed and locked. It cannot be changed.");
  }
  if (existing && loadedId !== existing._id) {
    throw new AppError(
      "exists",
      "A B/L with this Job No already exists. Search for it to edit it."
    );
  }

  const id = existing ? existing._id : newId;
  const payload = {
    ...content,
    JobNo: jobNo,
    jobKey: normJob(jobNo),
    lastEdited: user.email,
    updatedAt: serverTimestamp(),
  };
  if (existing) {
    // Re-saving after a revision request sends it back to the admin as "pending".
    if (existing.status === "revision_requested") payload.status = "pending";
    await setDoc(doc(db, COL, id), payload, { merge: true });
  } else {
    await setDoc(doc(db, COL, id), {
      ...payload,
      sign: "false",
      ownerUid: user.uid,
      ownerEmail: user.email,
      status: "pending",
      createdAt: serverTimestamp(),
    });
  }
  return { id };
}

// Live copy of one document (the editor and the admin preview stay current).
export const subscribeJob = (id, cb, onError) =>
  onSnapshot(
    doc(db, COL, id),
    (snap) => cb(snap.exists() ? withId(snap) : null),
    onError
  );

// ---------------------------------------------------------------- admin

// Every B/L (live). The admin screen needs both the queue and the approved list.
export const subscribeAllJobs = (cb, onError) =>
  onSnapshot(
    query(collection(db, COL), limit(1000)),
    (snap) => cb(snap.docs.map(withId)),
    onError
  );

export async function adminSearchJobs(prefix, max = 10) {
  if (!normJob(prefix)) return [];
  const snap = await getDocs(prefixQuery(prefix, [], max));
  return snap.docs.map(withId);
}

// Only the workflow fields are written (merge), so anything the owner saved after
// the admin opened the preview can never be overwritten.
export const approveJob = (id, adminEmail) =>
  setDoc(
    doc(db, COL, id),
    {
      sign: "true",
      signedBy: adminEmail,
      signedAt: new Date().toISOString(),
      status: "approved",
      approvedBy: adminEmail,
      approvedAt: new Date().toISOString(),
      revisionComment: "",
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

export const revokeApproval = (id) =>
  setDoc(
    doc(db, COL, id),
    {
      sign: "false",
      signedBy: null,
      signedAt: null,
      status: "pending",
      approvedBy: null,
      approvedAt: null,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

// Sends a B/L back: it moves to the chosen staff member (so they can see and edit
// it) and is flagged for revision. The caller then notifies them.
export async function requestRevision(id, { toUid, toEmail, comment, jobKey }) {
  if (jobKey) {
    const same = await getDocs(
      query(collection(db, COL), where("ownerUid", "==", toUid), where("jobKey", "==", jobKey), limit(3))
    );
    if (same.docs.some((d) => d.id !== id)) {
      throw new AppError(
        "duplicate",
        `${toEmail} already has a B/L with this Job No. Choose someone else, or ask them to rename theirs.`
      );
    }
  }
  return setDoc(
    doc(db, COL, id),
    {
      sign: "false",
      status: "revision_requested",
      revisionComment: comment || "",
      revisionAssignedTo: toUid,
      ownerUid: toUid,
      ownerEmail: toEmail,
      approvedBy: null,
      approvedAt: null,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}
