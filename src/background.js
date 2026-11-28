// Service worker: the toolbar icon and Alt+T open the side panel and translate
// the page in one go. That click is also what gives Mangit access to the page
// (activeTab), so it's the only step needed on a new site.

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

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "lens/capture") {
    chrome.tabs
      .captureVisibleTab(msg.windowId, { format: "png" })
      .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true; // async response
  }
  return false;
});

// First install: open the demo reader with a short "how to start" note, so the first translation happens
// on a page that is known to work. Updates don't open anything.
const SITE = "https://mangit.app/translate/";
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason !== chrome.runtime.OnInstalledReason.INSTALL) return;
  chrome.tabs
    .create({ url: `${SITE}reader?c=ja_school&welcome=1&utm_source=extension&utm_medium=welcome` })
    .catch((err) => console.warn("welcome tab", err));
});

// Removed: ask in one short form what made the reader leave (nothing is sent unless they write something).
chrome.runtime
  .setUninstallURL(`${SITE}?feedback=uninstall&v=${chrome.runtime.getManifest().version}&utm_source=extension`)
  .catch((err) => console.warn("uninstall url", err));
