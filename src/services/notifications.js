// Revision alerts, addressed to one person: notifications/{id}.
// A person can only ever read their own (queries filter by userUid and the rules
// check it); the admin creates them; the addressee may only mark them read.
import { collection, doc, onSnapshot, query, setDoc, updateDoc, where } from "firebase/firestore";
import { db } from "./firebase";

const COL = "notifications";

export const subscribeMyNotifications = (uid, cb, onError) =>
  onSnapshot(
    query(collection(db, COL), where("userUid", "==", uid)),
    (snap) =>
      cb(
        snap.docs
          .map((d) => ({ ...d.data(), id: d.id }))
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      ),
    onError
  );

export const markRead = (id) => updateDoc(doc(db, COL, id), { read: true });

export const sendRevisionNotice = ({ job, to, comment, adminEmail }) => {
  const id = `${job._id}-revision-${Date.now()}`;
  return setDoc(doc(db, COL, id), {
    userUid: to.uid,
    userEmail: to.email,
    type: "revision",
    title: "Changes requested",
    message: `Please review job ${job.JobNo} and update it.`,
    jobNo: job.JobNo,
    jobId: job._id,
    comment: comment || "",
    targetRoute: "/user",
    read: false,
    createdAt: new Date().toISOString(),
    adminEmail,
  });
};
