// The translator on mangit.app/translate. Two ways to translate, picked by the reader:
//   Mangit     our server redraws the whole page; each finished page uses one of the reader's pages
//   On-device  Chrome's own model reads the bubbles on this computer; costs nothing and sends nothing
// On-device never turns into Mangit without a tap. The extension's "Open a file" page still uses web.js.

import { newTally, translateCanvas } from "./lib/pipeline.js";
import { refitLayer, renderBubbles, setShowPinyin, whenLetteringReady } from "./lib/overlay.js";
import { ACCEPT, ChapterError, openChapter } from "./lib/chapter.js";
import { cutTallPages } from "./lib/strips.js";
import { DEVICE_LANGUAGES, NanoTranslator, whyNoDevice } from "./lib/nano.js";
import { lastBalance, MangitError, quickRead, refreshBalance, translatePage, watchBalance } from "./lib/mangitApi.js";
import { balanceLine, initShop, openShop, showShopRow } from "./lib/shop.js";
import { maybeAskForFeedback, noteRun, openFeedback } from "./lib/feedback.js";

const LANGUAGES = [
  "English", "Spanish", "French", "German", "Portuguese", "Portuguese (Brazil)", "Italian", "Indonesian", "Vietnamese",
  "Turkish", "Arabic", "Russian", "Polish", "Dutch", "Thai", "Hindi", "Filipino (Tagalog)", "Malay", "Romanian",
  "Ukrainian", "Czech", "Hungarian", "Greek", "Swedish", "Danish", "Norwegian", "Finnish", "Japanese", "Korean",
  "Chinese (Simplified)", "Chinese (Traditional)",
];
// Our own drawings, one chapter per source language.
const DEMO = {
  ja_school: "Japanese demo: Sakuragaoka Kendo Club",
  ko_office: "Korean demo: Monday Team Lead",
  zh_sect: "Chinese demo: Qingyun Sect",
};
const STARTING_PAGES = 40;
const PAGES_AT_ONCE = 2;
// The pipeline's settings that matter without a cloud.
const DEVICE_CONFIG = { min_bubbles_for_device_path: 1 };
// Reasons that stop a whole chapter, not only one page.
const STOPS = new Set(["out_of_pages", "day_limit", "month_limit", "paused", "sign_in", "app_check", "origin", "offline", "network", "busy", "pass"]);

const storage = {
  get: async (k) => JSON.parse(localStorage.getItem(k) ?? "null"),
  set: async (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
const saved = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? "null");
  } catch {
    return null;
  }
};
const save = (k, v) => storage.set(k, v).catch(() => {});

const $ = (id) => document.getElementById(id);
const nano = new NanoTranslator();
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

let deviceState = "checking";
let chapter = null; // { name, kind, pages }
let index = 0;
let results = new Map(); // page index -> { way, target, bubbles, blob?, missed, seconds }
let blobs = new Map(); // page index -> Promise<Blob>, the original
let shownUrl = null;
let busy = false;
let stopAll = false;
let showingOriginal = false;
let loadToken = 0;

// ------------------------------------------------------------ setup

for (const b of document.querySelectorAll("[data-feedback]")) b.addEventListener("click", () => openFeedback({ storage }));
// Chrome opens ?feedback=uninstall after someone removes the extension (setUninstallURL in background.js).
{
  const q = new URLSearchParams(location.search);
  if (q.get("feedback") === "uninstall") {
    openFeedback({
      kind: "other",
      storage,
      title: "Sorry to see you go",
      intro: "What made you remove Mangit for Chrome? One line is enough, and we read every message.",
      context: `uninstalled extension ${(q.get("v") ?? "").replace(/[^\d.]/g, "").slice(0, 12)}`,
    });
  }
}

const ways = [...document.querySelectorAll("input[name=way]")];
const way = () => ways.find((w) => w.checked).value;
for (const w of ways) {
  w.checked = w.value === (saved("mangit.way") ?? "mangit");
  w.addEventListener("change", () => {
    save("mangit.way", way());
    showWay();
  });
}
$("target").addEventListener("change", () => {
  save("mangit.target", $("target").value);
  updateButtons();
});
$("file").accept = ACCEPT;
for (const b of document.querySelectorAll("[data-chapter]")) {
  b.addEventListener("click", () => {
    if (busy) return say(WAIT);
    press(b);
    setChapter(demoChapter(b.dataset.chapter));
  });
}
$("file").addEventListener("change", () => $("file").files[0] && openFile($("file").files[0]));
$("prev").addEventListener("click", () => go(index - 1));
$("next").addEventListener("click", () => go(index + 1));
document.addEventListener("keydown", (e) => {
  if (e.target.closest?.("input, select, textarea, dialog")) return;
  if (e.key === "ArrowLeft") go(index - 1);
  if (e.key === "ArrowRight") go(index + 1);
});
$("go").addEventListener("click", () => run([index]));
$("all").addEventListener("click", () => {
  if (!busy) return run(remaining());
  stopAll = true;
  say("Stopping after the page in progress…");
});
$("missed").addEventListener("click", () => run(missedPages(), "mangit"));
$("notice-ok").addEventListener("click", () => {
  $("notice").hidden = true;
  save("mangit.noticeSeen", true);
});
$("pinyin").checked = saved("showPinyin") !== false;
setShowPinyin($("pinyin").checked);
$("pinyin").addEventListener("change", () => {
  setShowPinyin($("pinyin").checked);
  save("showPinyin", $("pinyin").checked);
});
$("toggle").addEventListener("click", () => {
  showingOriginal = !showingOriginal;
  drawPage();
});
$("dl-page").addEventListener("click", downloadPage);
$("dl-cbz").addEventListener("click", () => downloadChapter("cbz"));
$("dl-pdf").addEventListener("click", () => downloadChapter("pdf"));
for (const ev of ["dragenter", "dragover", "dragleave", "drop"]) {
  $("stage").addEventListener(ev, (e) => {
    e.preventDefault();
    const over = ev === "dragenter" || ev === "dragover";
    $("stage").classList.toggle("dragging", over);
    $("drop-hint").hidden = !over;
    if (ev === "drop" && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
  });
}
document.addEventListener("paste", (e) => {
  const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
  if (item) openFile(item.getAsFile());
});
new ResizeObserver(() => refitLayer($("layer"))).observe($("stage"));
whenLetteringReady(() => refitLayer($("layer")));

const WAIT = "Wait for the current translation to finish, or stop it.";

// Readers from before pages were counted see once what changed.
function showNotice() {
  if (saved("mangit.noticeSeen")) return;
  const cameBefore = Object.keys(localStorage).some((k) => k.startsWith("lens."));
  $("notice").hidden = !cameBefore;
  if (!cameBefore) save("mangit.noticeSeen", true); // a new reader; feedback adds "lens." keys later
}

// ------------------------------------------------------------ the two ways

function showWay() {
  const device = way() === "device";
  const names = device ? Object.keys(DEVICE_LANGUAGES) : LANGUAGES;
  const want = saved("mangit.target") ?? "English";
  $("target").replaceChildren(...names.map((n) => new Option(n, n)));
  $("target").value = names.includes(want) ? want : "English";
  $("balance").hidden = device;
  showShopRow(lastBalance(), !device);
  updateButtons();
}

async function refreshDevice() {
  deviceState = await nano.state();
  const input = ways.find((w) => w.value === "device");
  const off = deviceState === "unavailable";
  input.disabled = off;
  $("device-note").textContent = off
    ? `Not available here. ${whyNoDevice()}`
    : deviceState === "available"
      ? "Free. Pages stay on this computer. Makes more mistakes."
      : "Free after one big download. Pages stay on this computer. Makes more mistakes.";
  if (off && input.checked) {
    ways.find((w) => w.value === "mangit").checked = true; // not saved: the choice returns with the model
    showWay();
  }
}

const deviceOffered = () => deviceState !== "unavailable" && deviceState !== "checking";

/** Gets Chrome's model ready. False when the reader said no or it isn't ready yet. */
async function prepareDevice(code) {
  deviceState = await nano.state(code);
  if (deviceState === "unavailable") {
    await refreshDevice();
    say("On-device translation isn't available in this browser right now.");
    return false;
  }
  if (deviceState !== "available") {
    const ok = await ask({
      title: "Download Chrome's translator?",
      body: "Chrome downloads its AI model once. It is a big file and needs about 22 GB of free disk space. After that, on-device translation works without the internet.",
      actions: [{ id: "yes", label: "Download", primary: true }],
      cancel: "Not now",
    });
    if (!ok) return false;
  }
  try {
    say("Getting Chrome's translator ready…");
    await nano.prepare(code, (p) => p < 1 && say(`Downloading Chrome's translator: ${Math.round(p * 100)}%`));
  } catch (err) {
    console.warn(err);
    say("Chrome's translator isn't ready yet. Try again in a few minutes.");
    return false;
  } finally {
    refreshDevice();
  }
  return true;
}

// ------------------------------------------------------------ chapters

function demoChapter(id) {
  return {
    name: DEMO[id],
    kind: "demo",
    pages: [1, 2, 3, 4, 5].map((n) => ({ name: `p${n}.png`, load: async () => (await fetch(`data/${id}/p${n}.png`)).blob() })),
  };
}

function press(active) {
  for (const b of document.querySelectorAll("[data-chapter]")) b.setAttribute("aria-pressed", String(b === active));
}

async function openFile(file) {
  if (busy) return say(WAIT);
  setBusy(true);
  say(`Opening ${file.name}…`);
  try {
    const opened = await cutTallPages(await openChapter(file));
    press(null);
    setChapter(opened);
    say(opened.pages.length > 1 ? `Opened ${opened.pages.length} pages.` : "Opened. Press Translate page.");
  } catch (err) {
    console.error(err);
    say(err instanceof ChapterError ? err.message : "Couldn't open that file.");
  } finally {
    $("file").value = "";
    setBusy(false);
  }
}

function setChapter(next) {
  chapter = next;
  results = new Map();
  blobs = new Map();
  go(0, true);
}

function pageBlob(i) {
  if (!blobs.has(i)) {
    const loading = chapter.pages[i].load();
    loading.catch(() => blobs.delete(i));
    blobs.set(i, loading);
  }
  return blobs.get(i);
}

async function go(i, force = false) {
  if (!chapter || i < 0 || i >= chapter.pages.length || (i === index && !force)) return;
  index = i;
  showingOriginal = false;
  $("prev").disabled = i === 0;
  $("next").disabled = i === chapter.pages.length - 1;
  $("pos").textContent = `Page ${i + 1} of ${chapter.pages.length} · ${chapter.name}`;
  await drawPage();
  if (i + 1 < chapter.pages.length) pageBlob(i + 1).catch(() => {}); // read ahead, so turning is quick
}

/** Shows the current page: the finished image, or the original with bubbles over it. */
async function drawPage() {
  const token = ++loadToken;
  updateButtons();
  const r = results.get(index);
  const finished = !showingOriginal && r?.blob;
  $("layer").replaceChildren();
  let blob;
  try {
    blob = finished || (await pageBlob(index));
  } catch (err) {
    console.error(err);
    if (token === loadToken) say("Couldn't open this page.");
    return;
  }
  if (token !== loadToken) return; // the reader moved on
  const url = URL.createObjectURL(blob);
  $("page").src = url;
  if (shownUrl) URL.revokeObjectURL(shownUrl);
  shownUrl = url;
  $("page").alt = finished ? `Page ${index + 1}, translated to ${r.target}` : `Page ${index + 1}`;
  await $("page").decode().catch(() => {});
  if (token === loadToken && r && !showingOriginal) renderBubbles($("layer"), r.bubbles);
}

// ------------------------------------------------------------ translate

const remaining = () => {
  const total = chapter.pages.length;
  const target = $("target").value;
  // From the page being read to the end, then the ones before it.
  return [...Array(total).keys()].map((n) => (n + index) % total).filter((i) => results.get(i)?.target !== target);
};
const missedPages = () => [...results].filter(([, r]) => r.missed).map(([i]) => i).sort((a, b) => a - b);

/** Translates [pages] (indexes). [chosen]: "mangit" or "device", the picked way when left out. */
async function run(pages, chosen = way()) {
  if (busy || !pages.length) return;
  setBusy(true, pages.length > 1);
  stopAll = false;
  const target = $("target").value;
  const many = pages.length > 1;
  const started = performance.now();
  const queue = [...pages];
  const finished = [];
  let failed = 0;
  let stop = null;
  try {
    if (chosen === "device" && !(await prepareDevice(DEVICE_LANGUAGES[target]))) return;
    const progress = () =>
      say(many ? `Translating: ${finished.length} of ${pages.length} pages done.` : chosen === "mangit" ? "Translating. This can take up to half a minute." : "Reading the page…");
    progress();
    // On a phone the page is below the buttons: bring it into view.
    if ($("stage").getBoundingClientRect().top > innerHeight * 0.8) $("stage").scrollIntoView({ block: "start" });
    const worker = async () => {
      while (queue.length && !stopAll && !stop) {
        const i = queue.shift();
        try {
          const r =
            chosen === "mangit"
              ? await withMangit(i, target, i === pages[0])
              : await onDevice(i, target, (text) => say(many ? `Page ${finished.length + 1} of ${pages.length}: ${text}` : text));
          results.set(i, r);
          finished.push(r);
          if (i === index) {
            showingOriginal = false;
            await drawPage();
          }
          if (chosen === "mangit") progress();
        } catch (err) {
          console.warn(`page ${i + 1}`, err);
          if (i === index) drawPage(); // clear a quick first reading
          if (err instanceof MangitError && STOPS.has(err.reason)) stop ??= err.reason;
          else failed++;
        }
      }
    };
    await Promise.all(Array.from({ length: chosen === "mangit" ? PAGES_AT_ONCE : 1 }, worker));
    const seconds = Math.round((performance.now() - started) / 1000);
    if (finished.length) {
      noteRun({ mode: chosen, target, pages: finished.length, bubbles: finished.reduce((n, r) => n + r.bubbles.length, 0), missed: finished.reduce((n, r) => n + r.missed, 0), seconds });
      if (!stop && !stopAll && !failed) maybeAskForFeedback({ host: $("ask"), storage }).catch(() => {});
    }
    say(summary({ finished, failed, many, chosen }));
  } finally {
    setBusy(false);
  }
  if (stop) await explain(stop);
}

function summary({ finished, failed, many, chosen }) {
  if (many) {
    const left = failed ? ` ${plural(failed, "page")} didn't work. Press the button again to retry.` : "";
    return `${plural(finished.length, "page")} translated.${left}`;
  }
  const r = finished[0];
  if (!r) return failed ? "That didn't work, and no page was used. Try again." : "";
  if (r.missed) return "Chrome couldn't read everything on this page.";
  if (!r.bubbles.length) return chosen === "mangit" ? "There is no text on this page. No page was used." : "There is no text on this page.";
  return "Done. Point at a bubble to see the original.";
}

async function withMangit(i, target, quickFirst) {
  const started = performance.now();
  const blob = await pageBlob(i);
  let done = false;
  if (quickFirst) {
    quickRead(blob, target)
      .then((bubbles) => {
        if (done || i !== index || !bubbles.length) return;
        renderBubbles($("layer"), bubbles);
        say("Here is a quick first reading. The finished page is on its way.");
      })
      .catch((err) => console.info("quick reading skipped", err.reason ?? err.message));
  }
  try {
    const page = await translatePage(blob, target);
    return { way: "mangit", target, ...page, missed: 0, seconds: (performance.now() - started) / 1000 };
  } finally {
    done = true;
  }
}

async function onDevice(i, target, onProgress) {
  const started = performance.now();
  const bmp = await createImageBitmap(await pageBlob(i));
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  canvas.getContext("2d").drawImage(bmp, 0, 0);
  bmp.close();
  nano.missed = 0;
  let bubbles = [];
  let missed = 0;
  try {
    bubbles = await translateCanvas(canvas, {
      translator: nano,
      config: DEVICE_CONFIG,
      target: DEVICE_LANGUAGES[target],
      route: "device",
      deviceReady: true,
      tally: newTally(),
      onProgress: (text) => onProgress(text.replace(" on-device", "")),
      onBubble: (_b, all) => i === index && renderBubbles($("layer"), all),
    });
    missed = nano.missed;
  } catch (err) {
    if (!/No speech bubbles/.test(err?.message)) throw err;
    missed = 1; // the page may well have text the bubble finder can't see
  }
  return { way: "device", target, bubbles, missed, seconds: (performance.now() - started) / 1000 };
}

// ------------------------------------------------------------ pages used up, and other stops

const dateOf = (ms) => new Date(ms).toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" });

async function explain(reason) {
  const b = lastBalance();
  const firstOfMonth = new Date();
  firstOfMonth.setUTCMonth(firstOfMonth.getUTCMonth() + 1, 1);
  const texts = {
    out_of_pages: ["You used all your pages", b ? `You get ${b.weekly_pages} more on ${dateOf(b.next_refill_at)}.` : "You get more every week."],
    day_limit: ["That's all for today", "Many people are reading today, and the website reached its daily limit. It opens again tomorrow."],
    month_limit: ["Closed until next month", `The website reached its limit for this month. It opens again on ${dateOf(firstOfMonth.getTime())}.`],
    paused: ["Taking a short break", "Mangit translation on the website is off right now. Please try again later."],
    sign_in: ["Too many new readers here", "Several people on your network started today. You can start tomorrow."],
  };
  const says = {
    app_check: "We couldn't check your browser. Turn off your ad blocker for this page, reload and try again.",
    offline: "You're offline. Connect to the internet and try again.",
    network: "The connection was lost. Try again.",
    busy: "Many people are translating right now. Try again in a minute.",
  };
  if (!texts[reason]) return say(says[reason] ?? "Something went wrong. Reload the page and try again.");
  const [title, body] = texts[reason];
  say(`${title}. ${body}`);
  const device = deviceOffered();
  const buy = b?.can_buy && ["out_of_pages", "day_limit", "month_limit"].includes(reason); // bought pages still work then
  const now = [buy && "get more pages", device && "use On-device in this browser"].filter(Boolean);
  const keepReading = [...now, "get the Mangit app on your phone"].join(", ").replace(/, ([^,]*)$/, now.length > 1 ? ", or $1" : " or $1");
  const choice = await ask({
    title,
    body: `${body} Want to keep reading now? ${keepReading[0].toUpperCase()}${keepReading.slice(1)}.`,
    stores: true,
    actions: [
      ...(device ? [{ id: "device", label: "Use On-device", primary: !buy }] : []),
      ...(buy ? [{ id: "buy", label: "Get more pages", primary: true }] : []),
    ],
    cancel: "I'll wait",
  });
  if (choice === "buy") return openShop();
  if (choice !== "device") return;
  ways.find((w) => w.value === "device").checked = true;
  save("mangit.way", "device");
  showWay();
  say("On-device is on. Press Translate page.");
}

function ask({ title, body, actions, cancel, stores = false }) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "lens-dialog";
    dlg.setAttribute("aria-labelledby", "lens-dialog-title");
    dlg.innerHTML = `
      <h2 id="lens-dialog-title"></h2>
      <p></p>
      ${stores ? `<div class="lens-dialog-stores">
        <a target="_blank" rel="noopener" href="https://apps.apple.com/app/mangit/id6756326988?pt=126724485&amp;ct=web_limit&amp;mt=8"><img src="icons/store-apple.svg" alt="Download Mangit on the App Store" /></a>
        <a target="_blank" rel="noopener" href="https://play.google.com/store/apps/details?id=com.measify.mangit&amp;referrer=utm_source%3Dweb_limit%26utm_medium%3Dweb%26utm_campaign%3Dmangit_web"><img src="icons/store-google.png" alt="Get Mangit on Google Play" /></a>
      </div>` : ""}
      <div class="lens-dialog-actions"></div>`;
    dlg.querySelector("h2").textContent = title;
    dlg.querySelector("p").textContent = body;
    const finish = (id) => {
      dlg.remove();
      resolve(id);
    };
    for (const a of [...actions, { id: null, label: cancel }]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = a.label;
      b.className = a.primary ? "lens-dialog-primary" : "lens-dialog-secondary";
      b.addEventListener("click", () => finish(a.id));
      dlg.querySelector(".lens-dialog-actions").append(b);
    }
    dlg.addEventListener("cancel", () => finish(null));
    document.body.append(dlg);
    dlg.showModal();
  });
}

// ------------------------------------------------------------ download

const baseName = () => chapter.name.replace(/\.[a-z0-9]+$/i, "").replace(/[\\/:*?"<>|]+/g, "") || "chapter";

// The finished page as it is; on-device bubbles are written into the picture; an untranslated page stays as it was.
async function pageForDownload(i, letterPage) {
  const r = results.get(i);
  return r?.blob ?? letterPage(await pageBlob(i), r?.bubbles ?? []);
}

async function downloadPage() {
  const r = results.get(index);
  if (!r || busy) return;
  const { letterPage, download } = await import("./lib/exporter.js");
  download(await pageForDownload(index, letterPage), `${baseName()} p${index + 1} (${r.target}).jpg`);
}

async function downloadChapter(kind) {
  if (busy) return say(WAIT);
  setBusy(true);
  try {
    const { letterPage, exportCbz, exportPdf, download } = await import("./lib/exporter.js");
    const pages = [];
    for (let i = 0; i < chapter.pages.length; i++) {
      say(`Packing page ${i + 1} of ${chapter.pages.length}…`);
      pages.push(await pageForDownload(i, letterPage));
    }
    download(kind === "pdf" ? await exportPdf(pages) : await exportCbz(pages, baseName()), `${baseName()} (${$("target").value}).${kind}`);
    say("Downloaded.");
  } catch (err) {
    console.error(err);
    say("Couldn't make the file. Try again.");
  } finally {
    setBusy(false);
  }
}

// ------------------------------------------------------------ UI bits

function showBalance(b) {
  $("pages-left").textContent = b ? b.pages_left.toLocaleString("en") : STARTING_PAGES;
  $("pages-word").textContent = b?.pages_left === 1 ? "page left" : "pages left";
  $("refill").textContent = b ? balanceLine(b, dateOf) : "Then 20 new pages every week";
  showShopRow(b, way() === "mangit");
}

function setBusy(on, stoppable = false) {
  busy = on;
  $("stage").classList.toggle("working", on);
  $("stage").setAttribute("aria-busy", String(on));
  $("all").dataset.stop = on && stoppable ? "1" : "";
  updateButtons();
}

function updateButtons() {
  if (!chapter) return;
  const total = chapter.pages.length;
  const mangit = way() === "mangit";
  const left = remaining().length;
  const stop = $("all").dataset.stop === "1";
  for (const w of ways) w.disabled = busy || (w.value === "device" && deviceState === "unavailable");
  $("target").disabled = busy;
  const shown = results.get(index);
  const done = shown?.target === $("target").value && shown.way === way();
  $("go").disabled = busy || done;
  $("go").textContent = done ? "Page translated" : mangit ? "Translate page (1 page)" : "Translate page";
  $("all").hidden = total < 2;
  $("all").disabled = stop ? false : busy || !left;
  $("all").textContent = stop ? "Stop" : !left ? "Whole chapter translated" : mangit ? `Translate chapter (${plural(left, "page")})` : `Translate chapter`;

  const missed = missedPages().length;
  $("missed").hidden = busy || !missed;
  $("missed").textContent = missed === 1 && total === 1 ? "Read this page with Mangit (1 page)" : `Read ${plural(missed, "missed page")} with Mangit (${plural(missed, "page")})`;

  const r = shown;
  $("toggle").disabled = !r?.bubbles.length;
  $("toggle").textContent = showingOriginal ? "Show translation" : "Show original";
  $("dl-page").disabled = busy || !r;
  $("dl-cbz").disabled = $("dl-pdf").disabled = busy || !results.size;
  $("dl-note").textContent = !results.size ? "Translate a page first." : results.size < total ? `${results.size} of ${total} pages translated. The rest keep the original text.` : "";
  $("dl-note").hidden = !$("dl-note").textContent;
}

function say(text) {
  $("status").textContent = text;
}

// ------------------------------------------------------------ start (last, when everything above exists)

watchBalance(showBalance);
showBalance(lastBalance());
refreshBalance().catch(() => {});
showNotice();
showWay();
refreshDevice();
setChapter(demoChapter("ja_school"));
initShop({ ask, say, keepOpen: () => chapter.kind !== "demo" });
