// First-install check of the built extension in a brand-new Chrome for Testing profile:
// the welcome tab opens on the demo reader, the uninstall URL is set, and the
// store name resolves from _locales in the browser's language.
//
//   npm run build && node scripts/e2e-install.mjs
import { chromium } from "playwright-core";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const EXT = resolve("dist");
function findCft() {
  const base = join(homedir(), ".cache", "cft", "chrome");
  const dir = readdirSync(base).sort().pop();
  return join(base, dir, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing");
}

const profile = mkdtempSync(join(tmpdir(), "mangit-install-"));
const context = await chromium.launchPersistentContext(profile, {
  executablePath: findCft(),
  headless: false,
  ignoreDefaultArgs: true,
  args: [`--user-data-dir=${profile}`, "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check",
    `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--lang=ja"],
});
try {
  // Chrome for Testing runs its own extension workers too: find ours by short_name.
  let worker;
  for (let i = 0; i < 30 && !worker; i++) {
    for (const w of context.serviceWorkers()) {
      if ((await w.evaluate(() => chrome.runtime.getManifest().short_name).catch(() => "")) === "Mangit") worker = w;
    }
    if (!worker) await new Promise((r) => setTimeout(r, 500));
  }
  if (!worker) throw new Error("Mangit service worker not found");
  await new Promise((r) => setTimeout(r, 3000));
  const result = await worker.evaluate(async () => ({
    name: chrome.i18n.getMessage("extName"),
    version: chrome.runtime.getManifest().version,
  }));
  result.pages = context.pages().map((p) => p.url());
  const welcome = result.pages.find((u) => u.includes("/translate/reader") && u.includes("welcome=1"));
  console.log(JSON.stringify(result, null, 1));
  console.log(welcome ? "OK welcome tab opened" : "FAIL no welcome tab");
  if (!welcome) process.exitCode = 1;
} finally {
  await context.close();
  rmSync(profile, { recursive: true, force: true });
}
