// mangit.app's side of the shared page balance (link.js): asks Mangit's extension, if this browser has it, which
// balance to use, and takes it over when it is the extension's.
import { accountOf } from "./link.js";
import { adopt, current, fetchBalance } from "./mangitApi.js";

// Chrome Web Store, Whale Store. A local build can name its own unpacked extension.
const IDS = (process.env.MANGIT_EXTENSION_IDS || "hkopgifmbicjelgckjbnkgjhlmdgopnm,nbjigllfooamghggkkgeelcnklijfohi").split(",");

const send = (id, message) =>
  Promise.race([chrome.runtime.sendMessage(id, message), new Promise((r) => setTimeout(r, 1500))]).catch(() => null);

/** [chosen]: the reader just paid or opened a bought balance here, so the extension should use it too. */
export async function linkExtension(chosen = false) {
  if (!globalThis.chrome?.runtime?.sendMessage) return; // no extension that talks to this site
  const answers = await Promise.all(IDS.map((id) => send(id, { type: "mangit/link", ...current(), chosen })));
  const theirs = answers.find((a) => a?.pass);
  if (!theirs || chosen) return;
  const mine = current();
  if (accountOf(theirs.pass) !== accountOf(mine.pass)) adopt(theirs);
  else if (theirs.balance?.pages_left !== mine.balance?.pages_left) await fetchBalance();
}
