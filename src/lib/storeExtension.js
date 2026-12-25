// What mangitApi.js remembers in the extension: chrome.storage, shared by the side panel and background.js, which
// swaps the pass when mangit.app and the extension join their page balances (link.js).
import { BALANCE_KEY, PASS_KEY } from "./link.js";

const KEYS = [PASS_KEY, BALANCE_KEY];
const cache = await chrome.storage.local.get(KEYS);

export const VERSION = chrome.runtime.getManifest().version;
export const get = (key) => cache[key] ?? null;
export function set(key, value) {
  cache[key] = value;
  chrome.storage.local.set({ [key]: value }).catch(() => {});
}
export const onChange = (fn) =>
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const key of KEYS) {
      if (!(key in changes) || JSON.stringify(changes[key].newValue) === JSON.stringify(cache[key])) continue;
      cache[key] = changes[key].newValue ?? null;
      fn(key);
    }
  });
/** An extension has no App Check. The server knows it by its origin and limits what a new account can cost. */
export const proof = async () => ({});
