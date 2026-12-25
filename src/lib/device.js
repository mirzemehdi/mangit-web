// Translating a page with Chrome's own model, for the website and the extension. Nothing here can reach a server.
import { newTally, translateCanvas } from "./pipeline.js";

// The pipeline's settings that matter without a cloud.
const CONFIG = { min_bubbles_for_device_path: 1 };

/** Gets the model ready. [ask], [say]: the page's dialog and status line. "ready", "no" (not now) or "unavailable". */
export async function prepareDevice(nano, code, { ask, say }) {
  const state = await nano.state(code);
  if (state === "unavailable") {
    say("On-device translation isn't available in this browser right now.");
    return "unavailable";
  }
  if (state !== "available") {
    const ok = await ask({
      title: "Download Chrome's translator?",
      body: "Chrome downloads its AI model once. It is a big file and needs about 22 GB of free disk space. After that, on-device translation works without the internet.",
      actions: [{ id: "yes", label: "Download", primary: true }],
      cancel: "Not now",
    });
    if (!ok) return "no";
  }
  try {
    say("Getting Chrome's translator ready…");
    await nano.prepare(code, (p) => p < 1 && say(`Downloading Chrome's translator: ${Math.round(p * 100)}%`));
    return "ready";
  } catch (err) {
    console.warn(err);
    say("Chrome's translator isn't ready yet. Try again in a few minutes.");
    return "no";
  }
}

/** { bubbles, missed }. [onBubble]: all bubbles so far, after each one. [names]: { original: translation }. */
export async function readOnDevice(nano, blob, code, { onProgress = () => {}, onBubble = () => {}, names = {} } = {}) {
  const bmp = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  canvas.getContext("2d").drawImage(bmp, 0, 0);
  bmp.close();
  nano.missed = 0;
  try {
    const bubbles = await translateCanvas(canvas, {
      translator: nano,
      config: CONFIG,
      target: code,
      route: "device",
      deviceReady: true,
      glossary: names,
      tally: newTally(),
      onProgress: (text) => onProgress(text.replace(" on-device", "")),
      onBubble: (_b, all) => onBubble(all),
    });
    return { bubbles, missed: nano.missed };
  } catch (err) {
    if (!/No speech bubbles/.test(err?.message)) throw err;
    return { bubbles: [], missed: 1 }; // the page may well have text the bubble finder can't see
  }
}
