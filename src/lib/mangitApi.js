// Mangit's own server (mangit.app only): the finished page, the quick first read, the page balance and feedback.
// The server decides every balance; this file only remembers the reader's pass and the last balance it was told.
import { initializeApp } from "firebase/app";
import { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";

const BASE = process.env.MANGIT_API_BASE || "https://us-central1-mangit-app.cloudfunctions.net/";
const PASS_KEY = "mangit.pass";
const BALANCE_KEY = "mangit.balance";
const PAGE_TIMEOUT_MS = 170_000;
const MAX_UPLOAD_BYTES = 8_000_000;
const QUICK_MAX_SIDE = 1280;

export class MangitError extends Error {
  constructor(reason) {
    super(reason);
    this.name = "MangitError";
    this.reason = reason;
  }
}

const store = {
  get(key) {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null");
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {} // private window: the pass lives as long as the page
  },
};

let pass = store.get(PASS_KEY);
let balance = store.get(BALANCE_KEY);
let onBalance = () => {};

/** The last known { pages_left, next_refill_at, weekly_pages, plan?, bought_pages?, can_buy }, or null for a new reader. */
export const lastBalance = () => balance;
export function watchBalance(fn) {
  onBalance = fn;
}
function setBalance(next) {
  if (!next) return;
  balance = next;
  store.set(BALANCE_KEY, next);
  onBalance(next);
}
// Another tab paid, opened a link or translated: take over its pass and balance.
addEventListener("storage", (e) => {
  if (e.key === PASS_KEY) pass = store.get(PASS_KEY);
  if (e.key === BALANCE_KEY && (balance = store.get(BALANCE_KEY))) onBalance(balance);
});

// App Check: proves to the server that this is mangit.app in a real browser. Loaded only when a pass is needed.
let appCheck;
async function appCheckToken() {
  if (!process.env.MANGIT_RECAPTCHA_SITE_KEY) return "local"; // a local build; the real server refuses it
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
  try {
    return (await getToken(appCheck)).token;
  } catch (err) {
    console.info("App Check failed", err?.code ?? err?.message);
    throw new MangitError("app_check");
  }
}

async function post(name, body, headers = {}, timeoutMs = 30_000) {
  let res;
  try {
    res = await fetch(BASE + name, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new MangitError(navigator.onLine ? "network" : "offline");
  }
  const data = (await res.json().catch(() => null))?.data ?? {};
  setBalance(data.balance);
  if (!res.ok) throw new MangitError(data.reason ?? "failed");
  return data;
}

// Pages asked for together share one request, so a new reader opens one account and not two.
let opening;
function openSession() {
  opening ??= (async () => {
    const data = await post("webSession", pass ? { pass } : {}, { "X-Firebase-AppCheck": await appCheckToken() });
    pass = data.pass;
    store.set(PASS_KEY, pass);
  })().finally(() => (opening = null));
  return opening;
}

async function call(name, body, timeoutMs) {
  if (!pass) await openSession();
  const used = pass;
  try {
    return await post(name, body, { Authorization: `Bearer ${used}` }, timeoutMs);
  } catch (err) {
    if (err.reason !== "pass") throw err;
    if (pass === used) await openSession(); // the pass ended: swap it for a new one, same balance
    return post(name, body, { Authorization: `Bearer ${pass}` }, timeoutMs);
  }
}

/** Asks the server for the balance when a new week started since the last visit, or when there is a plan (it may have
 * been renewed or cancelled). Does nothing for a new reader. */
export async function refreshBalance() {
  if (pass && balance && (balance.plan || Date.now() >= balance.next_refill_at)) await openSession();
}
export const fetchBalance = openSession;

// ---- buying (lib/shop.js)

/** The payment page for [item]: monthly, yearly, lifetime, pack10, pack30 or pack80. */
export const buy = async (item) => (await call("webBuy", { item })).url;
/** Stripe's page to cancel the plan or change the card. */
export const manage = async () => (await call("webManage", {})).url;
/** Emails a link to what this address bought. The answer is the same when it bought nothing. */
export const sendLink = async (email) => void (await post("webRestore", { email }, { "X-Firebase-AppCheck": await appCheckToken() }));
/** Switches this browser to the balance behind an emailed link. */
export async function openLink(link) {
  const data = await post("webRestore", { link }, { "X-Firebase-AppCheck": await appCheckToken() });
  pass = data.pass;
  store.set(PASS_KEY, pass);
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** The finished page: { blob, bubbles }, or { blob: null, bubbles: [] } for a page without text (costs nothing). */
export async function translatePage(blob, language) {
  const image = await toBase64(await uploadable(blob));
  for (let attempt = 1; ; attempt++) {
    try {
      const data = await call("webTranslate", { image_base64: image, target_language: language }, PAGE_TIMEOUT_MS);
      if (data.no_text) return { blob: null, bubbles: [] };
      return {
        blob: await (await fetch(`data:${data.mime};base64,${data.image_base64}`)).blob(),
        bubbles: (data.bubbles ?? []).map(({ box, original, translation }) => ({
          box: { x: box[0], y: box[1], w: box[2], h: box[3] },
          original,
          translation,
          source: "mangit",
          hoverOnly: true,
        })),
      };
    } catch (err) {
      // Many readers at once, or this page is still on its way from before a reload.
      // A page that failed gets one more try: a short hiccup of the page engine looks the same.
      const tries = { busy: 8, running: 8, failed: 2 }[err.reason] ?? 1;
      if (attempt >= tries) throw err;
      await pause(3000 + attempt * 2000);
    }
  }
}

/** A quick first reading of the page, to show while the finished one is made. */
export async function quickRead(blob, language) {
  const bmp = await createImageBitmap(blob);
  const small = await draw(bmp, QUICK_MAX_SIDE).convertToBlob({ type: "image/jpeg", quality: 0.8 });
  const data = await call("webQuick", { image_base64: await toBase64(small), target_language: language });
  return data.regions.map((r) => ({
    box: { x: r.box[0], y: r.box[1], w: r.box[2] - r.box[0], h: r.box[3] - r.box[1] },
    original: r.text,
    translation: r.translation,
    shape: "rect",
    source: "mangit",
    bg: r.bg,
    fg: r.fg,
  }));
}

export const sendFeedback = (text) => call("webFeedback", { text, version: "web" });

// ---- images

async function uploadable(blob) {
  if (/^image\/(png|jpeg|webp)$/.test(blob.type) && blob.size <= MAX_UPLOAD_BYTES) return blob;
  return draw(await createImageBitmap(blob), 4096).convertToBlob({ type: "image/jpeg", quality: 0.92 });
}

function draw(bmp, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // JPEG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas;
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
