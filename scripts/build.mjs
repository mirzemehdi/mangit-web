// Builds three things from the same source:
//   dist/        the Chrome extension (load unpacked, or zip for the store)
//   web-dist/    the hosted web demo (Firebase Hosting)
//   bench-dist/  the benchmark page (served from localhost)
//
// Firebase config comes from .env.local (never committed); see .env.example.
//   node scripts/build.mjs            development build
//   node scripts/build.mjs --prod     web demo without the App Check debug token
//   node scripts/build.mjs --watch
import * as esbuild from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const watch = process.argv.includes("--watch");
const prod = process.argv.includes("--prod");
// --store: the package for the Chrome Web Store. It only knows the live server.
// --store=edge | --store=whale: the same package for Microsoft Edge Add-ons / Naver Whale Store. LENS_STORE tells
// the extension which store it came from (the rating ask only links to the Chrome Web Store).
const storeArg = process.argv.find((a) => a.startsWith("--store"));
const store = !!storeArg;
const storeName = storeArg ? (storeArg.split("=")[1] || "chrome") : "";

function loadEnv() {
  const env = {};
  for (const file of [".env", ".env.local"]) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
  return env;
}

const env = loadEnv();
const required = ["FIREBASE_API_KEY", "FIREBASE_PROJECT_ID", "FIREBASE_APP_ID"];
const missing = required.filter((k) => !env[k]);
if (missing.length) {
  console.error(`Missing ${missing.join(", ")} in .env.local (copy .env.example).`);
  process.exit(1);
}

const KEYS = [
  "FIREBASE_API_KEY",
  "FIREBASE_AUTH_DOMAIN",
  "FIREBASE_PROJECT_ID",
  "FIREBASE_STORAGE_BUCKET",
  "FIREBASE_MESSAGING_SENDER_ID",
  "FIREBASE_APP_ID",
  "APP_CHECK_DEBUG_TOKEN",
  "RECAPTCHA_SITE_KEY",
  "AI_BACKEND",
  "MANGIT_FIREBASE_API_KEY",
  "MANGIT_FIREBASE_PROJECT_ID",
  "MANGIT_FIREBASE_APP_ID",
  "MANGIT_RECAPTCHA_SITE_KEY",
  "MANGIT_API_BASE",
  "MANGIT_EXTENSION_IDS",
  "MANGIT_SITE",
];
function defines(overrides = {}) {
  const all = { ...env, ...overrides };
  const out = {};
  for (const key of [...KEYS, "LENS_TARGET", "LENS_STORE"]) out[`process.env.${key}`] = JSON.stringify(all[key] ?? "");
  return out;
}

const common = {
  bundle: true,
  alias: { fs: "./src/shims/empty.js", path: "./src/shims/empty.js" },
  target: "chrome139",
  minify: !watch,
  sourcemap: watch ? "inline" : false,
  logLevel: "info",
};

// ---- extension
const DIST = process.env.OUT ?? "dist";
rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
cpSync("public", DIST, { recursive: true });
for (const f of ["sidepanel.html", "sidepanel.css", "overlay.css"]) cpSync(`src/${f}`, `${DIST}/${f}`);
// The store package asks for page access only when needed (activeTab, or the
// optional grant for one site). Local builds get all sites at install, because automated runs can't click Chrome's
// permission prompt; ASK_ACCESS=1 builds one that has to ask, like the store package.
{
  const manifest = JSON.parse(readFileSync("src/manifest.json", "utf8"));
  if (!store) {
    if (!process.env.ASK_ACCESS) manifest.host_permissions = ["<all_urls>"];
    manifest.externally_connectable.matches.push("http://localhost/*");
  }
  writeFileSync(DIST + "/manifest.json", JSON.stringify(manifest, null, 2));
  // Edge / Whale: the store name and summary come from _locales and must not say "for Chrome" or promise
  // Chrome's on-device AI, so those builds take browser-neutral names from store/names-other-browsers.json.
  if (storeName && storeName !== "chrome") {
    const names = JSON.parse(readFileSync("store/names-other-browsers.json", "utf8"));
    for (const [loc, msgs] of Object.entries(names)) {
      const file = `${DIST}/_locales/${loc}/messages.json`;
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), ...msgs }, null, 2));
    }
  }
}
// Talks to Mangit's server only; no Firebase inside.
const LOCAL = { MANGIT_API_BASE: process.env.MANGIT_API_BASE, MANGIT_SITE: process.env.MANGIT_SITE, MANGIT_EXTENSION_IDS: process.env.MANGIT_EXTENSION_IDS };
const LIVE = { MANGIT_API_BASE: "", MANGIT_SITE: "", MANGIT_EXTENSION_IDS: "" };
const NO_FIREBASE = Object.fromEntries(KEYS.map((k) => [k, ""]));
const extDefine = defines({ ...NO_FIREBASE, LENS_TARGET: "extension", LENS_STORE: storeName, ...(store ? LIVE : LOCAL) });
const mangitAlias = (where) => ({ ...common.alias, "mangit-store": `./src/lib/store${where}.js` });
const builds = [
  {
    ...common,
    entryPoints: { background: "src/background.js", sidepanel: "src/sidepanel.js" },
    outdir: DIST,
    alias: mangitAlias("Extension"),
    format: "esm",
    splitting: true,
    chunkNames: "chunks/[name]-[hash]",
    define: extDefine,
  },
  // Injected with chrome.scripting as a classic script, possibly more than
  // once per page: an IIFE keeps its top-level names private.
  { ...common, entryPoints: { content: "src/content.js" }, outdir: DIST, format: "iife", define: extDefine, external: ["pinyin-pro"] },
  // pinyin for the hover card, imported by the content script only on Chinese pages (web_accessible_resources).
  { ...common, entryPoints: { pinyin: "src/pinyin.js" }, outdir: DIST, format: "esm" },
];

// ---- mangit.app/translate: Mangit's own server and Firebase project, App Check via reCAPTCHA Enterprise.
if (prod && !env.MANGIT_RECAPTCHA_SITE_KEY) throw new Error("MANGIT_RECAPTCHA_SITE_KEY missing in .env.local: the website could not open an account");
rmSync("web-dist", { recursive: true, force: true });
cpSync("web", "web-dist", { recursive: true });
// Hosted under a sub-path (mangit.app/translate/): relative URLs need a base.
{
  const base = process.env.WEB_BASE;
  for (const f of ["index.html", "privacy.html"]) {
    const page = join("web-dist", f);
    // A build stamp on app.css / app.js so browsers never mix a new page with
    // an old cached stylesheet or script.
    const v = Date.now().toString(36);
    writeFileSync(
      page,
      readFileSync(page, "utf8")
        .replace("<!--BASE-->", base ? `<base href="${base}" />` : "")
        .replace('href="app.css"', `href="app.css?v=${v}"`)
        .replace('src="app.js"', `src="app.js?v=${v}"`),
    );
  }
}
cpSync("src/overlay.css", "web-dist/overlay.css");
cpSync("bench/data", "web-dist/data", { recursive: true });
cpSync("bench/reader.html", "web-dist/reader.html");
cpSync("public/icons", "web-dist/icons", { recursive: true });
cpSync("public/fonts", "web-dist/fonts", { recursive: true });
// Readers for PDF and CBR load their workers/wasm from next to the page.
cpSync("node_modules/pdfjs-dist/build/pdf.worker.min.mjs", "web-dist/pdf.worker.min.mjs");
cpSync("node_modules/node-unrar-js/esm/js/unrar.wasm", "web-dist/unrar.wasm");
builds.push({
  ...common,
  entryPoints: { app: "src/site.js" },
  outdir: "web-dist",
  format: "esm",
  splitting: true, // PDF/RAR/EPUB/export code loads only when used
  chunkNames: "chunks/[name]-[hash]",
  alias: mangitAlias("Web"),
  define: defines({ LENS_TARGET: "web", ...(prod ? LIVE : { ...LOCAL, MANGIT_RECAPTCHA_SITE_KEY: "" }) }),
});

// ---- benchmark
rmSync("bench-dist", { recursive: true, force: true });
cpSync("bench", "bench-dist", { recursive: true });
builds.push({
  ...common,
  entryPoints: { bench: "src/bench.js" },
  outdir: "bench-dist",
  format: "esm",
  alias: { ...common.alias, "firebase/auth/web-extension": "firebase/auth" },
  define: defines({ LENS_TARGET: "bench" }),
});

if (watch) {
  for (const b of builds) await (await esbuild.context(b)).watch();
} else {
  await Promise.all(builds.map((b) => esbuild.build(b)));
}
