// Feedback from mangit.app and the extension: one text to Mangit's server. The reader's words come before the technical details, so
// only the details are cut when it gets too long.
import { sendFeedback } from "./mangitApi.js";

export async function saveFeedback({ kind, rating, message, email, context }) {
  const head = [kind, rating !== "none" && rating, email && `reply to ${email}`].filter(Boolean).join(", ");
  await sendFeedback([`[${head}]`, message, context].filter(Boolean).join("\n").slice(0, 2000));
}
