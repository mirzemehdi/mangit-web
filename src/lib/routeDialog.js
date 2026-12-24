// Asks the reader before anything goes to the cloud that they didn't choose.
// Picking On-device or Hybrid is a privacy choice, so when Gemini Nano can't
// run (not in this browser, not downloaded yet, or can't write the language)
// we stop and offer the options instead of switching silently.
//
// resolveRoute(...) -> { route: "device" | "auto" | "cloud", download: bool } or null (cancelled)

const SKIP_KEY = "lens.cloudWithoutAsking";
const NANO_HELP =
  'To turn it on: open <code>chrome://flags/#prompt-api-for-gemini-nano-multimodal-input</code>, set it to Enabled and relaunch Chrome.';

// cloudBlocked: "paused" (monthly budget used up), "limit" (this browser's daily cap) or null.
export async function resolveRoute({ route, deviceState, nanoCanWrite, languageLabel, storage, cloudBlocked = null }) {
  if (cloudBlocked) {
    if (route !== "cloud" && deviceState === "available" && nanoCanWrite) return { route, download: false };
    return showLimitDialog({ kind: cloudBlocked, deviceState, nanoCanWrite, storage });
  }
  if (route === "cloud") return { route, download: false };
  const ready = deviceState === "available";
  if (ready && nanoCanWrite) return { route, download: false };

  const skip = (await storage.get(SKIP_KEY)) === true;
  const hybrid = route === "auto";

  if (!nanoCanWrite) {
    if (skip && hybrid) return { route: "cloud", download: false };
    return ask({
      title: `Gemini Nano can't write ${languageLabel} yet`,
      body: hybrid
        ? `In Hybrid mode every bubble would go to the cloud. Translate in the cloud, or pick English, Spanish or Japanese to keep bubbles on this computer.`
        : `On-device mode only uses your computer, so nothing was sent. Translate in the cloud instead, or pick English, Spanish or Japanese.`,
      actions: [{ id: "cloud", label: `Translate in the cloud`, primary: true }],
      allowSkip: hybrid,
      storage,
    });
  }

  if (deviceState === "downloadable" || deviceState === "downloading") {
    return ask({
      title: "Gemini Nano isn't downloaded yet",
      body: "Chrome can run Gemini Nano on this computer after a one-time download (a few minutes). Until then, this page can only be read in the cloud.",
      actions: [
        { id: "download", label: "Download Gemini Nano", primary: true },
        { id: "cloud", label: "Use the cloud this time" },
      ],
      allowSkip: false,
      storage,
    });
  }

  // Not available in this browser at all.
  if (skip) return { route: "cloud", download: false };
  return ask({
    title: "Gemini Nano isn't available in this browser",
    body: `${hybrid ? "Hybrid" : "On-device"} mode needs Gemini Nano, which runs in Chrome 139 or newer on a desktop computer. Nothing has been sent. You can translate this page in the cloud instead.`,
    help: NANO_HELP,
    actions: [{ id: "cloud", label: "Translate in the cloud", primary: true }],
    allowSkip: true,
    storage,
  });
}

// When the cloud opens again: the monthly budget resets on the 1st, the daily cap tomorrow.
function limitReset(kind) {
  if (kind !== "paused") return "tomorrow";
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toLocaleDateString("en", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

export const limitText = (kind) =>
  kind === "paused"
    ? `We reached this month's limit. Translation is back on ${limitReset(kind)}.`
    : "You reached today's limit. Translation is back tomorrow.";

// The cloud limit is used up: offer the phone app, Chrome's own AI, or waiting.
// offerNano: false when Chrome's AI was already tried on this page.
export function showLimitDialog({ kind, deviceState, nanoCanWrite, storage, offerNano = true }) {
  const from = process.env.LENS_TARGET === "extension" ? "extension_limit" : "web_limit";
  const actions = [];
  let help = "";
  if (offerNano) {
    if (!nanoCanWrite) help = "Chrome's own AI is free, but it only writes English, Spanish or Japanese. Pick one of those to use it.";
    else if (deviceState === "available")
      actions.push({ id: "device", label: "Use Chrome for free", primary: true, result: { route: "device", download: false } });
    else if (deviceState === "downloadable" || deviceState === "downloading") {
      help = "Chrome can also translate for free on this computer after one download. It takes a few minutes.";
      actions.push({ id: "device", label: "Use Chrome for free", primary: true, result: { route: "device", download: true } });
    } else {
      help = "On some computers, Chrome can also translate for free with its own AI.";
      if (/Chrome\//.test(navigator.userAgent) && !/Mobile|Android/.test(navigator.userAgent)) help += ` ${NANO_HELP}`;
    }
  }
  return ask({
    title: kind === "paused" ? "We reached this month's limit" : "You reached today's limit",
    body: `Translation here is back ${kind === "paused" ? "on " : ""}${limitReset(kind)}. To keep reading now, get the Mangit app on your phone.`,
    extra: `<div class="lens-dialog-stores">
        <a target="_blank" rel="noopener" href="https://apps.apple.com/app/mangit/id6756326988?pt=126724485&amp;ct=${from}&amp;mt=8"><img src="icons/store-apple.svg" alt="Download Mangit on the App Store" /></a>
        <a target="_blank" rel="noopener" href="https://play.google.com/store/apps/details?id=com.measify.mangit&amp;referrer=utm_source%3D${from}%26utm_medium%3Dweb%26utm_campaign%3Dmangit_web"><img src="icons/store-google.png" alt="Get Mangit on Google Play" /></a>
      </div>`,
    help,
    actions,
    cancelLabel: "I'll wait",
    allowSkip: false,
    storage,
  });
}

function ask({ title, body, extra = "", help, actions, cancelLabel = "Cancel", allowSkip, storage }) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "lens-dialog";
    dlg.setAttribute("aria-labelledby", "lens-dialog-title");
    dlg.innerHTML = `
      <h2 id="lens-dialog-title"></h2>
      <p class="lens-dialog-body"></p>
      ${extra}
      ${help ? `<p class="lens-dialog-help">${help}</p>` : ""}
      ${allowSkip ? '<label class="lens-dialog-skip"><input type="checkbox" /> Use the cloud without asking next time</label>' : ""}
      <div class="lens-dialog-actions"></div>`;
    dlg.querySelector("h2").textContent = title;
    dlg.querySelector(".lens-dialog-body").textContent = body;
    const row = dlg.querySelector(".lens-dialog-actions");
    const finish = async (id, result) => {
      if (id === "cloud" && dlg.querySelector(".lens-dialog-skip input")?.checked) await storage.set(SKIP_KEY, true);
      dlg.close();
      dlg.remove();
      if (result) resolve(result);
      else if (id === "cancel") resolve(null);
      else if (id === "download") resolve({ route: null, download: true });
      else resolve({ route: "cloud", download: false });
    };
    for (const a of [...actions, { id: "cancel", label: cancelLabel }]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = a.label;
      b.className = a.primary ? "lens-dialog-primary" : "lens-dialog-secondary";
      b.addEventListener("click", () => finish(a.id, a.result));
      row.appendChild(b);
    }
    dlg.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish("cancel");
    });
    document.body.appendChild(dlg);
    dlg.showModal();
    row.querySelector(".lens-dialog-primary")?.focus();
  });
}

// Storage adapters: chrome.storage in the extension, localStorage on the web.
export const storageFor = (target) =>
  target === "extension" && globalThis.chrome?.storage
    ? {
        get: async (k) => (await chrome.storage.local.get(k))[k],
        set: (k, v) => chrome.storage.local.set({ [k]: v }),
      }
    : {
        get: async (k) => JSON.parse(localStorage.getItem(k) ?? "null"),
        set: async (k, v) => localStorage.setItem(k, JSON.stringify(v)),
      };
