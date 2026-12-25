// What happens when Chrome installs the extension, and when it updates one from before 0.3 with a reader's old
// settings. It changes the version in the build while it runs, so give it a build of its own:
//
//   OUT=dist-up node scripts/build.mjs && OUT=dist-up node scripts/e2e-install.mjs
import { chromium } from "playwright-core";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const EXT = resolve(process.env.OUT ?? "dist-up");
const cft = join(homedir(), ".cache", "cft", "chrome");
const dir = readdirSync(cft).filter((d) => !d.startsWith(".")).sort().pop();
const file = join(EXT, "manifest.json");
const manifest = JSON.parse(readFileSync(file, "utf8"));
const save = (version) => writeFileSync(file, JSON.stringify({ ...manifest, version }, null, 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const check = (what, ok, got) => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` -> ${JSON.stringify(got)}`}`);
};

const profile = mkdtempSync(join(tmpdir(), "mangit-install-"));
const context = await chromium.launchPersistentContext(profile, {
  executablePath: join(cft, dir, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
  ignoreDefaultArgs: true,
  args: [`--user-data-dir=${profile}`, "--remote-debugging-pipe", "--headless=new", "--no-first-run", "--no-default-browser-check", "--enable-unsafe-extension-debugging"],
});
const browser = await context.browser().newBrowserCDPSession();
/** Installs the build, or updates to it when its version changed; answers the extension's running worker. */
async function load(version) {
  save(version);
  await browser.send("Extensions.loadUnpacked", { path: EXT });
  for (let i = 0; i < 40; i++, await sleep(250)) {
    for (const w of context.serviceWorkers()) if ((await w.evaluate(() => chrome.runtime.getManifest().version).catch(() => "")) === version) return w;
  }
  throw new Error(`version ${version} did not start`);
}
const until = async (test) => {
  for (let i = 0; i < 24; i++, await sleep(250)) if (await test()) return true;
  return false;
};

try {
  let worker = await load("0.2.7");
  const tabs = () => context.pages().map((p) => p.url());
  check("installed: the first page to try is open", await until(() => tabs().some((u) => /\/translate\/reader.*welcome=1/.test(u))), tabs());
  for (const [route, target, way, notice, language] of [["auto", "es", "mangit", true, "Spanish"], ["device", "ja", "device", false, "Japanese"]]) {
    worker = await load("0.2.7");
    await worker.evaluate((s) => chrome.storage.local.clear().then(() => chrome.storage.local.set(s)), { route, target, shareNames: true, "glossary:x": [{ from: "a", to: "b" }] });
    const open = tabs().length;
    worker = await load(manifest.version);
    let got;
    const ok = await until(async () => {
      got = await worker.evaluate(() => chrome.storage.local.get());
      return got.way === way && got.notice === notice && got.target === language && !("route" in got) && got["glossary:x"];
    });
    check(`updated from 0.2.7 (${route}, ${target})`, ok, got);
    check("and no tab opened", tabs().length === open, tabs());
  }
} finally {
  save(manifest.version);
  await context.close();
  rmSync(profile, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
