// Service worker: the toolbar icon and Alt+T open the side panel and translate
// the page in one go. That click is also what gives Mangit access to the page
// (activeTab), so it's the only step needed on a new site.
import { BALANCE_KEY, PASS_KEY, whichBalance } from "./lib/link.js";

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: false })
  .catch((err) => console.warn("sidePanel behavior", err));

function openAndTranslate(tab) {
  if (!tab?.id) return;
  // open() must run straight from the click; don't await anything before it.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch((err) => console.warn("sidePanel open", err));
  // A panel that is just opening picks this up when it starts; an open one
  // gets the message.
  chrome.storage.session.set({ translateRequest: { tabId: tab.id, at: Date.now() } }).catch(() => {});
  chrome.runtime.sendMessage({ type: "lens/translate-shortcut" }).catch(() => {});
}

chrome.action.onClicked.addListener(openAndTranslate);

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "translate-page") openAndTranslate(tab);
});

const SITE = "https://mangit.app/translate/";
// Language codes from before 0.3.0.
const OLD_LANGUAGES = {
  en: "English", es: "Spanish", ja: "Japanese", fr: "French", de: "German", pt: "Portuguese", it: "Italian", id: "Indonesian",
  vi: "Vietnamese", tr: "Turkish", ar: "Arabic", ru: "Russian", ko: "Korean", zh: "Chinese (Simplified)",
};

chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion = "" }) => {
  // First install: open the demo reader with a short "how to start" note, so the first translation happens
  // on a page that is known to work. Updates don't open anything.
  if (reason === chrome.runtime.OnInstalledReason.INSTALL) {
    chrome.tabs
      .create({ url: `${SITE}reader?c=ja_school&welcome=1&utm_source=extension&utm_medium=welcome` })
      .catch((err) => console.warn("welcome tab", err));
  }
  // Before 0.3.0 there were three ways and pages weren't counted. On-device stays as it was; the other two are now
  // Mangit, and the panel says so before anything is translated by itself (notice).
  if (reason === chrome.runtime.OnInstalledReason.UPDATE && /^0\.[0-2]\./.test(previousVersion)) {
    const { route, target } = await chrome.storage.local.get(["route", "target"]);
    const way = route === "device" ? "device" : "mangit";
    await chrome.storage.local.set({ way, notice: way === "mangit", target: OLD_LANGUAGES[target] ?? "English" });
    await chrome.storage.local.remove(["route", "shareNames", "setupDismissed"]);
  }
});

// mangit.app/translate asks which page balance to use (linkSite.js). Only that page can: externally_connectable.
chrome.runtime.onMessageExternal.addListener((msg, sender, reply) => {
  if (msg?.type !== "mangit/link") return false;
  joinBalance(msg).then(reply, () => reply({}));
  return true;
});

async function joinBalance({ pass, balance, chosen }) {
  const saved = await chrome.storage.local.get([PASS_KEY, BALANCE_KEY]);
  const mine = { pass: saved[PASS_KEY], balance: saved[BALANCE_KEY] };
  const use = whichBalance({ pass, balance }, mine, chosen);
  if (use === "apart") return {};
  if (use === "extension") return mine;
  await chrome.storage.local.set({ [PASS_KEY]: pass, [BALANCE_KEY]: balance ?? null });
  return { pass, balance };
}

// Removed: ask in one short form what made the reader leave (nothing is sent unless they write something).
chrome.runtime
  .setUninstallURL(`${SITE}?feedback=uninstall&v=${chrome.runtime.getManifest().version}&utm_source=extension`)
  .catch((err) => console.warn("uninstall url", err));
