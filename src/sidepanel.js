// The extension's side panel. Two ways to translate, picked by the reader, the same as on mangit.app/translate:
//   Mangit     our server redraws the whole page; each finished page uses one of the reader's pages
//   On-device  Chrome's own model reads the bubbles on this computer; costs nothing and sends nothing
// On-device never turns into Mangit without a tap. content.js finds the pictures on the website and draws the
// finished pages; this file decides what to translate, asks for it once and remembers the answers.
import { ask, balanceLine, explainStop, LANGUAGES, plural, STARTING_PAGES, STOPS } from "./lib/dialogs.js";
import { prepareDevice, readOnDevice } from "./lib/device.js";
import { DEVICE_LANGUAGES, NanoTranslator, whyNoDevice } from "./lib/nano.js";
import { current, fetchBalance, lastBalance, MangitError, quickRead, translatePage, watchBalance } from "./lib/mangitApi.js";
import { bubblesOn, pagesInView } from "./lib/pages.js";
import { seriesFromTitle, seriesKey } from "./lib/series.js";
import { maybeAskForFeedback, maybeAskForRating, noteRun, openFeedback } from "./lib/feedback.js";

const SITE = process.env.MANGIT_SITE || "https://mangit.app/translate/";
const AT_ONCE = { mangit: 2, device: 1 };
const MAX_PAGES_PER_LOOK = 6;
const AUTO_MIN_WIDTH = 400; // px on screen; by itself Mangit only translates big pictures
const CAPTURE_GAP_MS = 550; // Chrome allows two photos of the screen per second
const KEEP_PICTURES = 40;
const KEEP_ANSWERS = 30;
const MAX_NAMES = 60;

const local = {
  get: async (k) => (await chrome.storage.local.get(k))[k],
  set: (k, v) => chrome.storage.local.set({ [k]: v }),
};
const $ = (id) => document.getElementById(id);
const nano = new NanoTranslator();
const ways = [...document.querySelectorAll("input[name=way]")];
const way = () => ways.find((w) => w.checked).value;
const say = (text) => ($("status").textContent = text);

let deviceState = "checking";
let names = {}; // the reader's own, for the series in the open tab
let series = "";
let halted = null; // why nothing more is translated by itself until the reader asks again
const autoSites = new Set(); // sites the reader translated by hand
const originByTab = new Map(); // last site seen in each tab, to ask for just that site

class ReaderError extends Error {} // the message is for the reader
class AccessError extends Error {}
class GoneError extends Error {} // the picture or the tab changed meanwhile

for (const b of document.querySelectorAll("[data-feedback]")) b.addEventListener("click", () => openFeedback({ storage: local }));

// ---------------------------------------------------------------- the tab

// Automated tests open the panel as a page and pass the tab with ?tab=<id>.
const pinnedTab = Number(new URLSearchParams(location.search).get("tab")) || null;
async function activeTab() {
  if (pinnedTab) return chrome.tabs.get(pinnedTab);
  return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}

const send = (tabId, type, data = {}) =>
  chrome.tabs.sendMessage(tabId, { type, ...data }).catch(() => {
    throw new GoneError(type);
  });

const noAccess = (err) => /cannot access|permission|activeTab|host|<all_urls>|not allowed/i.test(String(err?.message ?? err));

async function inject(tabId) {
  try {
    await chrome.scripting.insertCSS({ target: { tabId }, files: ["overlay.css"] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  } catch (err) {
    throw noAccess(err) ? new AccessError() : err;
  }
}

/** A Map that forgets what was used longest ago. */
function remember(map, key, value, max) {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value);
  return value;
}

const pictures = new Map(); // address -> Promise of { blob, bmp, width, height } (no blob: it can only be seen)
/** [whole]: if it can only be seen, photograph all of it. */
async function readPicture(tab, image, whole) {
  const picture = await openPicture(tab, image);
  if (picture.bmp || !whole) return picture;
  const seen = photograph(tab, image, 0, picture.height).then(async (blob) => ({ blob, bmp: await createImageBitmap(blob) }));
  seen.catch(() => pictures.delete(image.key));
  return remember(pictures, image.key, seen, KEEP_PICTURES);
}
function openPicture(tab, { id, key }) {
  if (pictures.has(key)) return remember(pictures, key, pictures.get(key), KEEP_PICTURES);
  const reading = (async () => {
    const got = await send(tab.id, "lens/read", { id, key });
    if (!got || got.gone) throw new GoneError("picture");
    const { width, height, data } = got;
    if (!data) return { width, height };
    const blob = await (await fetch(data)).blob();
    const bmp = await createImageBitmap(blob).catch(() => null);
    return bmp ? { blob, bmp, width: bmp.width, height: bmp.height } : { width, height };
  })();
  reading.catch(() => pictures.delete(key));
  return remember(pictures, key, reading, KEEP_PICTURES);
}

// Some sites don't let their pictures be read. Then the picture is shown alone on the screen for a moment and
// photographed, one photo at a time.
let camera = Promise.resolve();
let lastPhoto = 0;
function photograph(tab, image, y0, y1) {
  const photo = camera.then(async () => {
    let canvas;
    try {
      for (let y = y0; y < y1; ) {
        const s = await send(tab.id, "lens/stage", { id: image.id, key: image.key, y0: y, y1 });
        if (!s || s.gone || !s.rows) throw new GoneError("picture");
        await new Promise((r) => setTimeout(r, Math.max(0, lastPhoto + CAPTURE_GAP_MS - Date.now())));
        const shot = await screenshot(tab);
        const k = shot.width / s.screenW;
        canvas ??= new OffscreenCanvas(s.w, Math.round((y1 - y0) * s.scale));
        canvas.getContext("2d").drawImage(shot, 0, 0, s.w * k, s.h * k, 0, Math.round((y - y0) * s.scale), s.w, s.h);
        shot.close();
        y += s.rows;
      }
    } finally {
      await send(tab.id, "lens/unstage").catch(() => {});
    }
    return canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
  });
  camera = photo.catch(() => {});
  return photo;
}

async function screenshot(tab) {
  const inFront = async () => (await chrome.tabs.get(tab.id)).active;
  if (!(await inFront())) throw new GoneError("tab");
  const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" }).catch((err) => {
    throw noAccess(err) ? new AccessError("photo") : err;
  });
  lastPhoto = Date.now();
  if (!(await inFront())) throw new GoneError("tab"); // never a picture of another tab
  return createImageBitmap(await (await fetch(url)).blob());
}

// ---------------------------------------------------------------- what to translate

// key -> { key, id, tab, page, way, target, auto, quick, state: "waiting" | "working" | "done" | "empty" | "failed", missed }
const jobs = new Map();
const answers = new Map(); // way + id -> { image, bubbles, missed }: turning back costs nothing
let queue = [];
let batch = []; // the pages the status line talks about
let working = 0;
let startedAt = 0;

let looking = false;
let next = null;
/** Finds the pages in view and translates the new ones. [auto]: the reader only scrolled or turned the page. */
async function look({ auto = false } = {}) {
  if (looking) {
    if (!next || next.auto) next = { auto };
    return;
  }
  looking = auto ? "auto" : "asked";
  showWork();
  try {
    await findPages(auto);
  } catch (err) {
    lookFailed(err, auto);
  } finally {
    looking = false;
    showWork();
    if (next) {
      const again = next;
      next = null;
      look(again);
    }
  }
}

async function findPages(auto) {
  await settings;
  const chosen = way();
  const target = $("target").value;
  if (auto && (!$("auto").checked || halted || !$("notice").hidden)) return;
  if (!auto) halted = null;
  $("access").hidden = true;

  const tab = await activeTab();
  // Without page access Chrome hides the tab's address, so only refuse what we can see is not a website.
  if (!tab?.id || (tab.url && !/^https?:|^file:/.test(tab.url))) {
    if (auto) return;
    throw new ReaderError("Open a manga page in this tab first.");
  }
  if (chosen === "device") {
    if (auto && deviceState !== "available") return;
    const state = await prepareDevice(nano, DEVICE_LANGUAGES[target], { ask, say });
    refreshDevice();
    if (state !== "ready") return;
  }
  if (!auto && !working) say("Looking for manga pages…");
  await inject(tab.id);
  if (!auto) showOriginal(await send(tab.id, "lens/toggle", { original: false }));
  const { images } = await send(tab.id, "lens/scan", { minWidth: auto ? AUTO_MIN_WIDTH : 0 });
  if (!images.length) {
    if (auto) return;
    throw new ReaderError("No manga page in view. Scroll until the page fills the screen.");
  }
  rememberSite(tab, auto);

  const pages = await pagesInView(images, (i, whole) => readPicture(tab, i, whole), (i, y0, y1) => photograph(tab, i, y0, y1));
  const idOf = (page) => `${target}|${page.key}`;
  const drawn = await send(tab.id, "lens/drawn", { pages: pages.map(idOf) });
  const found = [];
  let busy = 0;
  for (const page of pages) {
    const id = idOf(page);
    const made = drawn[id];
    if (made && (auto || chosen === "device" || made === "mangit")) continue;
    const key = `${tab.id}|${id}`;
    const before = jobs.get(key);
    if (["waiting", "working"].includes(before?.state)) {
      busy++;
      if (!auto) before.auto = false;
      continue;
    }
    if (auto && before?.state === "failed") continue; // tried again only when the reader asks
    found.push({ key, id, tab, page, way: chosen, target, auto, quick: !auto && chosen === "mangit" && !made && !found.length, state: "waiting" });
  }
  if (!found.length) {
    if (!auto && !busy) say("Everything on the screen is translated.");
    return;
  }
  add(found.slice(0, MAX_PAGES_PER_LOOK));
}

function lookFailed(err, auto) {
  if (err instanceof AccessError) return askForAccess(err.message === "photo");
  if (err instanceof GoneError) return auto ? undefined : say("The page changed. Press the button again.");
  console.error(err);
  if (!auto) say(err instanceof ReaderError ? err.message : "Something went wrong. Try again.");
}

function add(list) {
  if (!working && !queue.length) {
    batch = [];
    startedAt = performance.now();
  }
  for (const job of list) {
    jobs.set(job.key, job);
    queue.push(job);
    batch.push(job);
  }
  work();
}

function work() {
  while (queue.length && working < AT_ONCE[queue[0].way]) {
    const job = queue.shift();
    working++;
    translate(job).finally(() => {
      working--;
      work();
      if (!working && !queue.length) finished();
    });
  }
  showWork();
}

/** The reader is somewhere else now: this page is not translated, and not counted. */
function leave(job) {
  jobs.delete(job.key);
  batch = batch.filter((j) => j !== job);
}

async function translate(job) {
  const { tab, page, id, target } = job;
  job.state = "working";
  let partly = false;
  const show = (bubbles, image, final) => {
    partly = !final;
    return send(tab.id, "lens/show", { page: id, pieces: page.pieces, image, bubbles: bubblesOn(page.pieces, bubbles), final });
  };
  try {
    if (!(await send(tab.id, "lens/here", { pieces: page.pieces }))) return leave(job);
    const known = `${job.way}|${id}`;
    const answer = answers.get(known) ?? (job.way === "mangit" ? await withMangit(job, show) : await onDevice(job, show));
    remember(answers, known, answer, KEEP_ANSWERS);
    job.missed = answer.missed;
    job.bubbles = answer.bubbles.length;
    job.state = answer.image || answer.bubbles.length || answer.missed ? "done" : "empty";
    await show(answer.bubbles, answer.image, job.way);
  } catch (err) {
    if (err instanceof GoneError) return leave(job);
    console.warn("page", err);
    if (partly) send(tab.id, "lens/drop", { page: id }).catch(() => {});
    job.state = "failed";
    if (err instanceof AccessError) askForAccess(true);
    else if (err instanceof MangitError && STOPS.has(err.reason)) stop(err.reason, job);
  }
}

async function withMangit({ page, target, quick }, show) {
  const blob = await page.blob();
  let done = false;
  if (quick) {
    quickRead(blob, target)
      .then(async (bubbles) => {
        if (done || !bubbles.length) return;
        await show(bubbles, null, "");
        say("Here is a quick first reading. The finished page is on its way.");
      })
      .catch((err) => console.info("quick reading skipped", err.reason ?? err.message));
  }
  try {
    const made = await translatePage(blob, target, sentNames());
    return { image: made.blob && (await dataUrl(made.blob)), bubbles: made.bubbles, missed: 0 };
  } finally {
    done = true;
  }
}

async function onDevice({ page, target }, show) {
  const { bubbles, missed } = await readOnDevice(nano, await page.blob(), DEVICE_LANGUAGES[target], {
    names: sentNames(),
    onProgress: (text) => batch.length < 2 && say(text),
    onBubble: (all) => show(all, null, "").catch(() => {}),
  });
  return { image: null, bubbles, missed };
}

const sentNames = () => Object.fromEntries(Object.entries(names).slice(-MAX_NAMES).map(([a, b]) => [a.slice(0, 80), b.slice(0, 80)]));

const dataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

function forgetWaiting(which = () => true) {
  for (const job of queue.filter(which)) leave(job);
  queue = queue.filter((job) => !which(job));
}

/** Out of pages, offline and so on: one page's trouble that every other page would have too. */
async function stop(reason, job) {
  forgetWaiting();
  if (halted) return; // two pages at once stop for the same reason
  halted = reason;
  const choice = await explainStop(reason, { b: lastBalance(), device: deviceOffered(), say, quiet: job.auto });
  if (choice === "buy") return openSite("#get-more");
  if (choice !== "device") return;
  ways.find((w) => w.value === "device").checked = true;
  local.set("way", "device");
  showWay();
  say("On-device is on. Press Translate this page.");
}

function showWork() {
  const busy = looking === "asked" || working > 0 || queue.length > 0;
  $("working").hidden = !busy;
  $("translate").setAttribute("aria-busy", String(busy || Boolean(looking)));
  if (working && !halted) {
    const done = batch.filter((j) => !["waiting", "working"].includes(j.state)).length;
    if (batch.length > 1) say(`Translating: ${done} of ${batch.length} pages done.`);
    else if (batch[0]?.way === "mangit" && !done) say("Translating. This can take up to a minute.");
  }
  const missed = missedJobs().length;
  $("missed").hidden = busy || !missed;
  $("missed").textContent = missed === 1 ? "Read this page with Mangit (1 page)" : `Read ${plural(missed, "page")} with Mangit (${plural(missed, "page")})`;
}

const missedJobs = () => batch.filter((j) => j.missed && j.way === "device" && j.state === "done");

function finished() {
  showWork();
  if (halted) return; // the status line says why
  const count = (state) => batch.filter((j) => j.state === state).length;
  const [done, empty, failed] = [count("done"), count("empty"), count("failed")];
  const parts = [];
  if (batch.length === 1) {
    if (done) parts.push(missedJobs().length ? "Chrome couldn't read everything on this page." : "Done. Point at a bubble to see the original.");
    if (empty) parts.push(batch[0].way === "mangit" ? "There is no text on this page. No page was used." : "There is no text on this page.");
    if (failed) parts.push("That didn't work, and no page was used. Press the button to try again.");
  } else {
    if (done) parts.push(`${plural(done, "page")} translated.`);
    if (empty) parts.push(`${plural(empty, "page")} had no text.`);
    if (failed) parts.push(`${plural(failed, "page")} didn't work. Press the button to try again.`);
  }
  if ($("access").hidden) say(parts.join(" "));
  if (!done) return;
  const made = batch.filter((j) => j.state === "done");
  noteRun({
    mode: made[0].way, target: made[0].target, pages: made.length, seconds: Math.round((performance.now() - startedAt) / 1000),
    bubbles: made.reduce((n, j) => n + j.bubbles, 0), missed: made.reduce((n, j) => n + j.missed, 0),
  });
  if (!failed) {
    maybeAskForFeedback({ host: $("ask"), storage: local })
      .then(() => maybeAskForRating({ host: $("ask"), storage: local }))
      .catch(() => {});
  }
  const byHand = made.find((j) => !j.auto);
  if (byHand && $("auto").checked) offerAccess(byHand.tab).catch(() => {});
}

$("translate").addEventListener("click", () => look());
$("missed").addEventListener("click", () => {
  halted = null;
  add(missedJobs().map((job) => ({ ...job, way: "mangit", auto: false, quick: false, missed: 0, state: "waiting" })));
});
$("toggle").addEventListener("click", async () => {
  const tab = await activeTab();
  await send(tab.id, "lens/toggle").then(showOriginal, () => say("Nothing is translated on this page yet."));
});
$("clear").addEventListener("click", async () => {
  const tab = await activeTab();
  forgetWaiting((job) => job.tab.id === tab.id);
  await send(tab.id, "lens/clear").catch(() => {});
  if (!working) batch = [];
  showOriginal(false);
  say("");
  showWork();
});
function showOriginal(on) {
  $("toggle").textContent = on ? "Show translation" : "Show original";
}

// ---------------------------------------------------------------- translate as I read

function rememberSite(tab, auto) {
  if (!tab.url) return;
  const { origin, hostname } = new URL(tab.url);
  originByTab.set(tab.id, origin);
  chrome.storage.session.set({ originByTab: Object.fromEntries(originByTab) }).catch(() => {});
  if (auto || autoSites.has(hostname)) return;
  autoSites.add(hostname);
  local.set("autoSites", [...autoSites].slice(-50));
}

$("auto").addEventListener("change", async () => {
  const on = $("auto").checked;
  local.set("autoTranslate", on);
  if (!on) {
    forgetWaiting((job) => job.auto);
    showWork();
  }
  say(on ? "Scroll or turn the page, and Mangit translates it." : "Pages are translated only when you press the button.");
});

// ---------------------------------------------------------------- access to the site

// Shown when Chrome doesn't let us see the page yet ("needed"), or after a first translation ("offer"): with access
// to this one site, the next chapters work without a click on the icon.
function showAccess(mode, origin) {
  const host = origin ? new URL(origin).hostname : "";
  Object.assign($("access").dataset, { mode, origin });
  $("access-allow").hidden = !origin;
  $("access-close").textContent = origin ? "Not now" : "OK";
  if (!origin) {
    $("access-title").textContent = "Click the Mangit icon to translate";
    $("access-text").textContent = "Chrome lets Mangit see a page only after you click the Mangit icon in the toolbar or press Alt+T. One click translates the page.";
  } else {
    $("access-title").textContent = mode === "needed" ? `Let Mangit read ${host}` : `Keep translating on ${host}?`;
    $("access-text").textContent = "Then the next chapters on this site work without a click on the icon. Mangit gets no access to other sites.";
    $("access-allow").textContent = `Allow on ${host}`;
  }
  $("access").hidden = false;
}

async function askForAccess(photo) {
  const tab = await activeTab().catch(() => null);
  const origin = photo ? "" : (originByTab.get(tab?.id) ?? ""); // a photo of the screen always needs the icon
  showAccess("needed", origin);
  say(origin ? "Mangit needs your OK to read this page." : "Click the Mangit icon in the toolbar to translate.");
}

async function offerAccess(tab) {
  if (!tab.url || !/^https?:/.test(tab.url)) return;
  const { origin } = new URL(tab.url);
  if (await chrome.permissions.contains({ origins: [`${origin}/*`] })) return;
  if (await local.get(`accessDeclined:${origin}`)) return;
  showAccess("offer", origin);
}

$("access-allow").addEventListener("click", () => {
  const { origin, mode } = $("access").dataset;
  // Must be asked straight from the click.
  chrome.permissions.request({ origins: [`${origin}/*`] }).then((yes) => {
    if (!yes) return say("No problem. Click the Mangit icon or press Alt+T on a page to translate it.");
    $("access").hidden = true;
    if (mode === "needed") look();
    else say("Done. The next chapters on this site are translated as you read.");
  });
});
$("access-close").addEventListener("click", () => {
  const { origin, mode } = $("access").dataset;
  if (mode === "offer") local.set(`accessDeclined:${origin}`, true);
  $("access").hidden = true;
});

// ---------------------------------------------------------------- pages left, way, language

const openSite = (hash) => chrome.tabs.create({ url: `${SITE}?utm_source=extension${hash}` });
$("get-more").addEventListener("click", () => openSite("#get-more"));
$("paid-already").addEventListener("click", () => openSite("#restore"));
$("manage").addEventListener("click", () => openSite(""));

function showBalance(b) {
  $("pages-left").textContent = b ? b.pages_left.toLocaleString("en") : STARTING_PAGES;
  $("pages-word").textContent = b?.pages_left === 1 ? "page left" : "pages left";
  $("refill").textContent = b ? balanceLine(b) : "Then 20 new pages every week";
  $("get-more").hidden = $("paid-already").hidden = !b?.can_buy;
  $("manage").hidden = !b?.can_buy || !b.plan || b.plan.name === "lifetime";
  if (halted === "out_of_pages" && b?.pages_left) halted = null; // bought on the website, or a new week
}

function showWay() {
  const device = way() === "device";
  const list = device ? Object.keys(DEVICE_LANGUAGES) : LANGUAGES;
  $("target").replaceChildren(...list.map((n) => new Option(n, n)));
  $("target").value = list.includes(wanted) ? wanted : "English";
  $("balance").hidden = device;
  $("auto-note").textContent = device ? "On sites you translated before" : "On sites you translated before. Each new page uses 1 page.";
}
let wanted = "English";

const deviceOffered = () => !["unavailable", "checking"].includes(deviceState);
async function refreshDevice() {
  deviceState = await nano.state();
  const input = ways.find((w) => w.value === "device");
  const off = deviceState === "unavailable";
  input.disabled = off;
  $("device-note").textContent = off
    ? `Not available here. ${whyNoDevice()}`
    : `${deviceState === "available" ? "Costs nothing." : "Costs nothing after one big download."} Pages stay on this computer. Makes more mistakes.`;
  if (off && input.checked) {
    // Not Mangit by itself: the reader chose to keep pages on this computer.
    say("On-device isn't available in this browser right now. Pick Mangit to translate.");
  }
}

for (const w of ways) {
  w.addEventListener("change", () => {
    local.set("way", way());
    halted = null;
    showWay();
  });
}
$("target").addEventListener("change", () => local.set("target", (wanted = $("target").value)));
$("notice-ok").addEventListener("click", () => {
  $("notice").hidden = true;
  chrome.storage.local.remove("notice");
});
$("pinyin").addEventListener("change", () => local.set("showPinyin", $("pinyin").checked));

// ---------------------------------------------------------------- character names, kept on this computer

// A series is remembered per part of a site, so all its chapters use the same names.
function seriesPlace(tab) {
  try {
    const u = new URL(tab.url);
    return `seriesFor:${u.hostname}${u.pathname.split("/").slice(0, 3).join("/")}`;
  } catch {
    return "seriesFor:";
  }
}

async function loadNames(typed) {
  const tab = await activeTab().catch(() => null);
  const place = seriesPlace(tab);
  if (typed) await local.set(place, typed);
  series = typed || ((await local.get(place)) ?? seriesFromTitle(tab?.title ?? ""));
  $("series").value = series;
  names = (await local.get(`glossary:${seriesKey(series)}`)) ?? {};
  showNames();
}

function showNames() {
  $("names-list").replaceChildren(
    ...Object.entries(names).map(([from, to]) => {
      const li = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = `${from} = ${to}`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove ${from}`);
      remove.addEventListener("click", () => {
        delete names[from];
        saveNames();
      });
      li.append(label, remove);
      return li;
    }),
  );
}

function saveNames() {
  local.set(`glossary:${seriesKey(series)}`, names);
  answers.clear(); // made with other names
  showNames();
}

$("series").addEventListener("change", () => loadNames($("series").value.trim()));
$("names-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const [from, to] = [$("name-from").value.trim(), $("name-to").value.trim()];
  if (!from || !to) return;
  names[from] = to;
  $("names-form").reset();
  saveNames();
  $("name-from").focus();
});

// ---------------------------------------------------------------- start

let settled;
const settings = new Promise((r) => (settled = r)); // never translate before we know which way the reader picked

async function start() {
  const kept = await chrome.storage.local.get(["way", "target", "autoTranslate", "autoSites", "showPinyin", "notice"]);
  wanted = LANGUAGES.includes(kept.target) ? kept.target : "English";
  ways.find((w) => w.value === (kept.way === "device" ? "device" : "mangit")).checked = true;
  $("auto").checked = kept.autoTranslate !== false;
  $("pinyin").checked = kept.showPinyin !== false;
  $("notice").hidden = !kept.notice;
  for (const h of kept.autoSites ?? []) autoSites.add(h);
  const { originByTab: seen } = await chrome.storage.session.get("originByTab");
  for (const [id, origin] of Object.entries(seen ?? {})) originByTab.set(Number(id), origin);

  watchBalance(showBalance);
  showBalance(lastBalance());
  showWay();
  settled();
  if (current().pass) fetchBalance().catch(() => {}); // the website may have used the same pages
  await refreshDevice();
  await loadNames().catch(() => {});

  chrome.runtime.onMessage.addListener(async (msg, sender) => {
    if (msg?.type === "lens/translate-shortcut") {
      chrome.storage.session.remove("translateRequest").catch(() => {});
      look();
    }
    if (msg?.type === "lens/moved" && sender.tab?.id === (await activeTab().catch(() => null))?.id) look({ auto: true });
  });
  chrome.tabs.onActivated.addListener(async () => {
    loadNames().catch(() => {});
    const tab = await activeTab().catch(() => null);
    showOriginal(tab ? await send(tab.id, "lens/original").catch(() => false) : false);
  });
  chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
    if (tabId !== (await activeTab().catch(() => null))?.id) return;
    if (info.url || info.title) loadNames().catch(() => {});
    if (info.status !== "complete" || !tab.url) return;
    showOriginal(false);
    if (autoSites.has(new URL(tab.url).hostname)) setTimeout(() => look({ auto: true }), 1200); // let the pictures load
  });
  // The toolbar icon or Alt+T opened this panel: translate right away.
  const { translateRequest: asked } = await chrome.storage.session.get("translateRequest");
  if (asked && Date.now() - asked.at < 10_000) {
    chrome.storage.session.remove("translateRequest").catch(() => {});
    look();
  }
}
start();
