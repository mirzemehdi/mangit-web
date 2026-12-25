// What mangitApi.js remembers on mangit.app: localStorage, and App Check to prove to the server that this is
// mangit.app in a real browser. The extension has storeExtension.js in its place (build.mjs picks one).
import { initializeApp } from "firebase/app";
import { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";

export const VERSION = "web";

export function get(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
export function set(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {} // private window: the pass lives as long as the page
}
/** Another tab changed something. */
export const onChange = (fn) => addEventListener("storage", (e) => fn(e.key));

// Loaded only when a pass is needed.
let appCheck;
/** Headers for the requests that open an account. Throws when the browser can't be checked. */
export async function proof() {
  if (!process.env.MANGIT_RECAPTCHA_SITE_KEY) return { "X-Firebase-AppCheck": "local" }; // a local build; the real server refuses it
  appCheck ??= initializeAppCheck(
    initializeApp(
      {
        apiKey: process.env.MANGIT_FIREBASE_API_KEY,
        projectId: process.env.MANGIT_FIREBASE_PROJECT_ID,
        appId: process.env.MANGIT_FIREBASE_APP_ID,
      },
      "mangit",
    ),
    { provider: new ReCaptchaEnterpriseProvider(process.env.MANGIT_RECAPTCHA_SITE_KEY), isTokenAutoRefreshEnabled: false },
  );
  return { "X-Firebase-AppCheck": (await getToken(appCheck)).token };
}
