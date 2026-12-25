// Makes web/og.jpg, the preview picture of mangit.app/translate and the README.
//   node scripts/og-image.mjs <redrawn page 1 of the Japanese demo, saved from the live site as PNG>
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const b64 = (path) => readFileSync(path).toString("base64");
const panel = (path) => `<div style="background-image:url(data:image/png;base64,${b64(path)})"></div>`;
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(`<style>
  @font-face { font-family: Sora; font-weight: 700; src: url(data:font/woff2;base64,${b64("public/fonts/sora-latin-700-normal.woff2")}); }
  body { margin: 0; width: 1200px; height: 630px; display: grid; grid-template-columns: 1fr 640px; background: #0b0c0f; color: #eef0f3; }
  main { padding: 0 48px 0 64px; align-self: center; }
  h1 { margin: 0; font: 700 50px/1.14 Sora; letter-spacing: -0.015em; }
  h1 em { font-style: normal; color: #3fe0ff; }
  p { margin: 24px 0 0; font: 25px/1.45 -apple-system, sans-serif; color: #a0a6b1; }
  section { display: grid; grid-template-rows: 1fr 1fr; gap: 10px; }
  section div { background-size: 666px auto; background-position: -14px -13px; }
</style><main><h1>Manga pages, <em>redrawn in your language</em></h1><p>Open a page or a whole chapter in your browser.</p></main>
<section>${panel("bench/data/ja_school/p1.png")}${panel(process.argv[2])}</section>`);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: "web/og.jpg", type: "jpeg", quality: 90 });
await browser.close();
