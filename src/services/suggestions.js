// Field suggestions that can never leak between customers.
//
// A "lane" is one pair of parties: (this staff member, consignor, consignee).
// Everything a person typed on earlier B/Ls for that exact pair is kept in ONE
// small document that only they can read:  users/{uid}/lanes/{laneId}
// Suggestions for ports, vessel, notify party, ... are offered only when the
// Consignor and the Consignee on the form both match a lane that person has used
// before. Another consignor's or consignee's history is never read or mixed in,
// and another staff member's history is not reachable at all.
// Consignor / Consignee names come from the person's own address book
// (users/{uid}/parties).
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "./firebase";
import { SUGGEST_KEYS, laneIdFor, partyIdFor, partyKey, partyName, valueKey } from "../utils/laneKeys";

export { SUGGEST_KEYS, laneIdFor, partyKey, partyName };

const MAX_PER_FIELD = 12;
const MAX_VALUE_CHARS = 600;
const byUse = (a, b) => b.n - a.n || String(b.at).localeCompare(String(a.at));

export async function loadLane(uid, laneId) {
  if (!uid || !laneId) return {};
  const snap = await getDoc(doc(db, "users", uid, "lanes", laneId));
  return snap.exists() ? snap.data().fields || {} : {};
}

// Values (most used first) for one field, optionally narrowed by what is typed.
export function suggestFromLane(fields, name, typed = "", max = 6) {
  const t = String(typed || "").trim().toLowerCase();
  return Object.values((fields && fields[name]) || {})
    .filter((e) => e.v.toLowerCase() !== t && (!t || e.v.toLowerCase().includes(t)))
    .sort(byUse)
    .slice(0, max)
    .map((e) => e.v);
}

// Called after a B/L is saved. A value is counted once per job, so editing the
// same B/L ten times does not make its values look ten times as popular.
export async function recordLane(uid, form, jobId) {
  const laneId = laneIdFor(form.Consignor, form.Consignee);
  if (!uid || !laneId) return;
  const ref = doc(db, "users", uid, "lanes", laneId);
  const now = new Date().toISOString();
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const fields = snap.exists() ? { ...(snap.data().fields || {}) } : {};
    SUGGEST_KEYS.forEach((name) => {
      const v = String(form[name] || "").trim().slice(0, MAX_VALUE_CHARS);
      if (!v) return;
      const bucket = { ...(fields[name] || {}) };
      const k = valueKey(v);
      const prev = bucket[k];
      bucket[k] = prev
        ? { v, n: prev.j === jobId ? prev.n : prev.n + 1, j: jobId, at: now }
        : { v, n: 1, j: jobId, at: now };
      fields[name] = Object.fromEntries(
        Object.entries(bucket)
          .sort((a, b) => byUse(a[1], b[1]))
          .slice(0, MAX_PER_FIELD)
      );
    });
    tx.set(ref, { fields, updatedAt: serverTimestamp() });
  });
}

// ---- address book (Consignor / Consignee suggestions) ----

export async function loadParties(uid) {
  if (!uid) return [];
  const snap = await getDocs(query(collection(db, "users", uid, "parties"), limit(500)));
  return snap.docs.map((d) => d.data());
}

export function suggestParties(parties, typed, max = 6) {
  const t = partyKey(typed);
  if (t.length < 2) return [];
  return parties
    .filter((p) => p.key.startsWith(t) && p.key !== t)
    .sort((a, b) => b.n - a.n)
    .slice(0, max);
}

export async function recordParties(uid, form, jobId) {
  if (!uid) return;
  const seen = new Set();
  for (const text of [form.Consignor, form.Consignee]) {
    const id = partyIdFor(text);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const ref = doc(db, "users", uid, "parties", id);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const prev = snap.exists() ? snap.data() : null;
      tx.set(ref, {
        key: partyKey(text),
        name: partyName(text),
        text: String(text).trim().slice(0, 1000),
        n: prev ? (prev.j === jobId ? prev.n : prev.n + 1) : 1,
        j: jobId,
      });
    });
  }
}
