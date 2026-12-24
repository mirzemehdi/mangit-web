// Feedback from the extension: the Firestore `feedback` collection (create-only, see firestore.rules).
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { db, ensureSignedIn } from "./session.js";

export async function saveFeedback(entry) {
  const user = await ensureSignedIn();
  await addDoc(collection(db, "feedback"), { ...entry, uid: user.uid, createdAt: serverTimestamp() });
}
