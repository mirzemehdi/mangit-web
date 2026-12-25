// Checks the built extension in Chrome for Testing, against a stand-in for Mangit's server (nothing is paid for).
// The stand-in answers with the picture it got and one bubble, and counts pages like the real one.
//
//   npx @puppeteer/browsers install chrome@stable --path ~/.cache/cft
//   MANGIT_API_BASE=http://127.0.0.1:5098/ node scripts/build.mjs && node scripts/e2e-extension.mjs [scene...]
//
// The scene "icon" clicks the toolbar icon like a reader does. It needs a build that has to ask for access:
//   ASK_ACCESS=1 OUT=dist-ask MANGIT_API_BASE=... node scripts/build.mjs && OUT=dist-ask node scripts/e2e-extension.mjs icon
// REAL_API=1 uses the server that listens on port 5098 instead of the stand-in. "look" and "shots" (store pictures,
// followed by store-compose.mjs) are for that.
//
// What the server got and what the reader saw is saved to bench/e2e/ (not in git).
import { chromium } from "playwright-core";
import { PNG } from "pngjs";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const only = process.argv.slice(2);
const OUT = "bench/e2e";
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the stand-in server
const DAY = 86_400_000;
const server = { calls: [], left: 40, fail: null, delay: 0, sessions: 0 };
const balance = () => ({ pages_left: server.left, weekly_pages: 20, next_refill_at: Date.now() + 5 * DAY, can_buy: true });
const passFor = (account) => `${Buffer.from(JSON.stringify({ a: account })).toString("base64url")}.mac`;
const api = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type,authorization,x-firebase-appcheck");
  if (req.method === "OPTIONS") return res.end();
  const parts = [];
  for await (const p of req) parts.push(p);
  const body = JSON.parse(Buffer.concat(parts) || "{}");
  const answer = (status, data) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data }));
  };
  if (req.url === "/webSession") {
    server.sessions++;
    return answer(200, { pass: body.pass ?? passFor("ext"), balance: balance() });
  }
  if (req.url === "/webQuick") return answer(200, { regions: [] });
  if (req.url === "/webTranslate") {
    const file = `${OUT}/${scene}-${server.calls.length + 1}`;
    server.calls.push({ language: body.target_language, names: body.names });
    const image = Buffer.from(body.image_base64, "base64");
    const png = image[0] === 0x89;
    writeFileSync(`${file}.${png ? "png" : "jpg"}`, image);
    await sleep(server.delay);
    if (server.fail) return answer(server.fail === "out_of_pages" ? 402 : 500, { reason: server.fail, balance: balance() });
    server.left--;
    return answer(200, {
      image_base64: body.image_base64, mime: png ? "image/png" : "image/jpeg", balance: balance(),
      bubbles: [{ box: [0.1, 0.1, 0.3, 0.1], original: "原文", translation: "Hello" }],
    });
  }
  answer(404, {});
});

// ---- websites with manga. Port 5179 has the same pictures on another address that doesn't let them be read.
const pic = (id, n) => readFileSync(`bench/data/${id}/p${n}.png`);
// A webtoon: five pages in one strip, cut every 500 rows wherever that falls.
const SLICE = 500;
const slices = (() => {
  const pages = [1, 2, 3, 4, 5].map((n) => PNG.sync.read(pic("ko_office", n)));
  const { width } = pages[0];
  const strip = Buffer.concat(pages.map((p) => p.data));
  const height = strip.length / 4 / width;
  const out = [];
  for (let y = 0; y < height; y += SLICE) {
    const h = Math.min(SLICE, height - y);
    const png = new PNG({ width, height: h });
    strip.copy(png.data, 0, y * width * 4, (y + h) * width * 4);
    out.push(PNG.sync.write(png));
  }
  return out;
})();
const OTHER = "http://127.0.0.1:5179";
const page = (body, style = "") => `<!doctype html><title>One Piece - Chapter 3 - Site</title><style>body{margin:0;background:#ccc}img,canvas{display:block;margin:0 auto}${style}</style>${body}`;
const turning = (src) => `<img id="p" width="700"><script>let n=1;const go=(m)=>{n=m;p.src=\`${src}\`};go(1)</script>`;
const PAGES = {
  "/turn": page(turning("/pic/ja_school/${n}")),
  "/strip": page(slices.map((_, i) => `<img src="/slice/${i}" width="700">`).join("")),
  "/blocked": page([1, 2].map((n) => `<img src="${OTHER}/pic/ja_school/${n}" width="700">`).join("<br>")),
  "/blockedstrip": page(slices.map((_, i) => `<img src="${OTHER}/slice/${i}" width="700">`).join("")),
  "/csp": page('<img src="/pic/ja_school/1" width="700">'),
  "/canvas": page('<canvas id="c" width="1000" height="1500" style="width:700px"></canvas><script>const go=(n)=>{const i=new Image();i.onload=()=>c.getContext("2d").drawImage(i,0,0,c.width,c.height);i.src="/pic/ja_school/"+n};go(1)</script>'),
  "/contain": page('<img src="/pic/ja_school/1" style="width:100vw;height:100vh;object-fit:contain">'),
  // The real address is next to a stand-in until the reader scrolls there; "next" swaps everything without a page load.
  "/lazy": page('<div id="r"></div><script>const show=(c)=>{r.innerHTML=[1,2].map((n)=>`<img width="700" style="height:1050px" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="/pic/${c}/${n}">`).join("");const io=new IntersectionObserver((s)=>s.forEach((e)=>{if(e.isIntersecting)setTimeout(()=>e.target.src=e.target.dataset.src,300)}));document.querySelectorAll("img").forEach((i)=>io.observe(i))};show("ja_school");const next=()=>{history.pushState(0,"","/lazy?next");scrollTo(0,0);show("ko_office")}</script>'),
  "/small": page('<img src="/pic/ja_school/1" width="700"><img src="/pic/ja_school/2" width="200" style="position:fixed;top:0;left:0">'),
};
const site = (readable) => (req, res) => {
  const [, kind, a, b] = req.url.split("?")[0].split("/");
  if (kind === "pic" || kind === "slice") {
    res.setHeader("Content-Type", "image/png");
    return res.end(kind === "pic" ? pic(a, b) : slices[a]);
  }
  if (!readable || !PAGES[`/${kind}`]) return res.writeHead(404).end();
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (kind === "csp") res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
  res.end(PAGES[`/${kind}`]);
};
// Several runs can go at once: each listens on its own free ports, and its browser is told where those are.
const at = async (address, s) => {
  await new Promise((r) => s.listen(0, r));
  return `MAP ${address} 127.0.0.1:${s.address().port}`;
};
const addresses = [
  ...(process.env.REAL_API ? [] : [await at("127.0.0.1:5098", api)]),
  await at("localhost:5177", createServer(site(true))),
  await at("127.0.0.1:5179", createServer(site(false))),
];

// ---- the browser
const cft = join(homedir(), ".cache", "cft", "chrome");
const dir = existsSync(cft) && readdirSync(cft).filter((d) => !d.startsWith(".")).sort().at(-1);
if (!dir) throw new Error("Chrome for Testing not found; see the top of this file.");
const EXT = resolve(process.env.OUT ?? "dist");
const profile = mkdtempSync(join(tmpdir(), "mangit-e2e-"));
const context = await chromium.launchPersistentContext(profile, {
  executablePath: join(cft, dir, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
  viewport: null,
  ignoreDefaultArgs: true,
  args: [`--user-data-dir=${profile}`, "--remote-debugging-pipe", "--headless=new", "--no-first-run", "--enable-unsafe-extension-debugging", "--window-size=1200,900",
    `--host-resolver-rules=${addresses.join(",")}`,
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
let worker;
for (let i = 0; i < 40 && !worker; i++) {
  for (const w of context.serviceWorkers()) if ((await w.evaluate(() => chrome.runtime.getManifest().short_name).catch(() => "")) === "Mangit") worker = w;
  if (!worker) await sleep(250);
}
const extension = new URL(worker.url()).host;

// ---- helpers for the scenes
let scene = "";
let reader;
let panel;
async function open(path, storage = {}) {
  Object.assign(server, { calls: [], left: 40, fail: null, delay: 0, sessions: 0 });
  await worker.evaluate(async (s) => {
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
    await chrome.storage.local.set(s);
  }, storage);
  reader = await context.newPage();
  await reader.goto(`http://localhost:5177${path}`);
  await reader.waitForLoadState("networkidle");
  const tab = await worker.evaluate(async () => (await chrome.tabs.query({})).filter((t) => t.url?.startsWith("http://localhost:5177")).at(-1).id);
  // The panel in its own window, so the website's tab stays in front.
  const opened = context.waitForEvent("page");
  await worker.evaluate((url) => chrome.windows.create({ url, width: 360, height: 900, focused: false }), `chrome-extension://${extension}/sidepanel.html?tab=${tab}`);
  panel = await opened;
  await (await context.newCDPSession(panel)).send("Emulation.setDeviceMetricsOverride", { width: 360, height: 900, deviceScaleFactor: 1, mobile: false });
  panel.on("pageerror", (e) => check("no errors in the panel", false, e.message));
  await panel.waitForFunction(() => document.getElementById("refill")?.textContent && document.getElementById("target").value, null, { polling: 100 });
  await sleep(400);
}
const press = (id) => panel.$eval(`#${id}`, (b) => b.click());
const status = () => panel.textContent("#status");
async function idle(timeout = 60_000) {
  await sleep(300);
  for (let quiet = 0; quiet < 4; ) {
    await panel.waitForFunction(() => document.getElementById("translate").ariaBusy !== "true", null, { timeout, polling: 100 });
    await sleep(100);
    quiet = (await panel.$eval("#translate", (b) => b.ariaBusy !== "true")) ? quiet + 1 : 0;
  }
}
async function translate() {
  await press("translate");
  await idle();
}
const settle = async () => (await sleep(1300), idle()); // scrolling stops, then Mangit looks
/** Finished pages on the website now: where they are, and where the picture under each one is. */
const drawn = () =>
  reader.$$eval(".mangit-lens-layer", (layers) =>
    layers.filter((l) => l.querySelector(".mangit-lens-picture")).map((l) => {
      const near = l.previousElementSibling.getBoundingClientRect();
      const r = l.getBoundingClientRect();
      return { off: Math.max(Math.abs(r.x - near.x), Math.abs(r.y - near.y), Math.abs(r.width - near.width), Math.abs(r.height - near.height)), w: r.width, h: r.height, x: r.x, parts: l.children.length };
    }));
let bad = 0;
function check(what, ok, got = "") {
  if (!ok) bad++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` -> ${typeof got === "string" ? got : JSON.stringify(got)}`}`);
}
const calls = (n, what) => check(`${what}: ${n} page${n === 1 ? "" : "s"} asked for`, server.calls.length === n, server.calls.length);

const SCENES = {
  async turn() {
    await open("/turn");
    await translate();
    calls(1, "first page");
    check("done", /^Done/.test(await status()), await status());
    let d = await drawn();
    check("drawn right on the picture", d.length === 1 && d[0].off < 1, d);
    check("39 pages left", (await panel.textContent("#pages-left")) === "39");
    await reader.evaluate("go(2)");
    await settle();
    calls(2, "turned the page");
    await reader.evaluate("go(1)");
    await sleep(500);
    check("the first page is back at once", (await drawn()).length === 1);
    await settle();
    calls(2, "turned back");
    await panel.selectOption("#target", "Spanish");
    await translate();
    check("another language asks again", server.calls.at(-1).language === "Spanish" && server.calls.length === 3, server.calls);
    d = await reader.$$eval(".mangit-lens-part", (x) => x.length);
    check("and takes the old one's place", d === 1, d);
    await press("toggle");
    await sleep(200);
    check("show original", await reader.$eval(".mangit-lens-layer", (l) => getComputedStyle(l).display === "none"));
    await press("clear");
    await sleep(200);
    check("clear", !(await drawn()).length);
    await reader.reload();
    await translate();
    calls(3, "after a reload");
  },
  async late() {
    await open("/turn");
    server.delay = 2500;
    await press("translate");
    await sleep(1200);
    await panel.$eval("#auto", (b) => b.click());
    await reader.evaluate("go(2)");
    await idle();
    check("a late answer is not drawn on the next page", !(await drawn()).length);
    await reader.evaluate("go(1)");
    await sleep(500);
    check("but on its own page", (await drawn()).length === 1);
    calls(1, "in all");
  },
  async strip() {
    await open("/strip");
    await translate();
    const first = server.calls.length;
    check("a screen of a strip is 1 to 3 pages", first >= 1 && first <= 3, first);
    let d = await drawn();
    check("drawn on every piece", d.length >= 2 && d.every((x) => x.off < 1), d);
    for (let i = 0; i < 14; i++) {
      await reader.mouse.wheel(0, 700);
      await settle();
    }
    const all = server.calls.length;
    console.log(`       ${slices.length} pieces, ${all} pages asked for`);
    check("the whole strip is about one page per drawing", all <= 9, all);
    await reader.evaluate("scrollTo(0, 0)");
    await settle();
    await reader.evaluate("scrollTo(0, 1700)");
    await settle();
    calls(all, "scrolled back");
    d = await drawn();
    check("every piece is covered", d.length === slices.length, d.length);
    await reader.screenshot({ path: `${OUT}/strip-page.png` });
  },
  async blocked() {
    await open("/blocked");
    await translate();
    check("done", /^Done|translated/.test(await status()), await status());
    check("photographed", server.calls.length >= 1, server.calls.length);
    check("no cover left behind", !(await reader.$(".mangit-lens-cover")));
    const d = await drawn();
    check("drawn right on the picture", d.length >= 1 && d.every((x) => x.off < 1), d);
  },
  async blockedstrip() {
    await open("/blockedstrip");
    await translate();
    check("done", /^Done|translated/.test(await status()), await status());
    const first = server.calls.length;
    check("pieces are joined", first <= 3, first);
    await settle();
    calls(first, "nothing twice");
    for (let i = 0; i < 14; i++) {
      await reader.mouse.wheel(0, 700);
      await settle();
    }
    check("the whole strip is about one page per drawing", server.calls.length <= 9, server.calls.length);
    const d = await drawn();
    check("every piece is covered", d.length === slices.length, d.length);
  },
  async csp() {
    await open("/csp");
    await translate();
    calls(1, "strict website");
    const d = await reader.evaluate(() => document.querySelectorAll(".mangit-lens-picture").length);
    check("drawn", d === 1, d);
    await reader.screenshot({ path: `${OUT}/csp-page.png` });
  },
  async canvas() {
    await open("/canvas");
    await translate();
    calls(1, "canvas");
    await reader.evaluate("go(2)");
    await settle();
    calls(2, "redrawn canvas");
    await reader.evaluate("go(1)");
    await settle();
    calls(2, "back");
    check("drawn", (await drawn()).length === 1);
  },
  async contain() {
    await open("/contain");
    await translate();
    const [d] = await drawn();
    check("as big as the picture, not the screen", d && Math.abs(d.w / d.h - 1000 / 1500) < 0.02, d);
  },
  async small() {
    await open("/small");
    await translate();
    calls(1, "small pictures are not pages");
  },
  async outofpages() {
    await open("/strip");
    server.fail = "out_of_pages";
    server.left = 0;
    await press("translate");
    await panel.waitForSelector("dialog[open]");
    check("says so", /used all your pages/.test(await panel.textContent("dialog[open]")), await panel.textContent("dialog[open]"));
    await panel.screenshot({ path: `${OUT}/out-of-pages.png` });
    await panel.$eval("dialog[open] .lens-dialog-actions button:last-child", (b) => b.click());
    const before = server.calls.length;
    await reader.mouse.wheel(0, 1500);
    await settle();
    calls(before, "scrolling asks no more");
    check("one line about it", /used all your pages/.test(await status()), await status());
  },
  async failed() {
    await open("/turn");
    server.fail = "failed";
    await press("translate");
    await idle(90_000);
    check("says so", /no page was used/.test(await status()), await status());
    const before = server.calls.length;
    await reader.mouse.wheel(0, 200);
    await settle();
    calls(before, "scrolling doesn't retry");
    server.fail = null;
    await translate();
    check("works again", /^Done/.test(await status()), await status());
  },
  async notice() {
    await open("/turn", { notice: true, way: "mangit", target: "French", autoSites: ["localhost"] });
    check("shown", !(await panel.$eval("#notice", (n) => n.hidden)));
    check("language kept", (await panel.$eval("#target", (t) => t.value)) === "French");
    await reader.reload();
    await sleep(2500);
    calls(0, "nothing by itself before the tap");
    await press("notice-ok");
    await reader.reload();
    await sleep(1500);
    await idle();
    calls(1, "after the tap");
  },
  async device() {
    // A stand-in for Chrome's model: it can't read every second bubble.
    await context.addInitScript(() => {
      let n = 0;
      const session = { destroy() {}, clone: async () => session, prompt: async () => JSON.stringify({ original: "글", translation: n++ % 2 ? "" : "Text", confident: true }) };
      Object.defineProperty(globalThis, "LanguageModel", { value: { availability: async () => "available", create: async () => session }, configurable: true });
    });
    await open("/turn", { way: "device", target: "French" });
    check("a language it can't write becomes English", (await panel.inputValue("#target")) === "English");
    await reader.evaluate("p.src='/pic/ko_office/1'");
    await sleep(500);
    await translate();
    calls(0, "nothing sent");
    check("says what is missing", /couldn't read everything/.test(await status()), await status());
    check("bubbles drawn", (await reader.$$(".mangit-lens-bubble")).length > 0);
    check("offers Mangit", (await panel.isVisible("#missed")) && /\(1 page\)/.test(await panel.textContent("#missed")));
    await press("missed");
    await idle();
    calls(1, "after the tap");
    check("finished page", (await drawn()).length === 1 && /^Done/.test(await status()), await status());
    await translate();
    calls(1, "going back to On-device keeps the finished page");
  },
  async lazy() {
    await open("/lazy");
    await translate();
    calls(1, "first page");
    await reader.evaluate("scrollTo(0, 1060)");
    await settle();
    calls(2, "a page that loads when the reader gets there");
    await reader.evaluate("next()");
    await sleep(600);
    check("next chapter without a page load: old pages are gone", !(await drawn()).length);
    await settle();
    calls(3, "next chapter");
    const d = await drawn();
    check("drawn right on the picture", d.length === 1 && d[0].off < 1, d);
  },
  async card() {
    await open("/turn");
    await translate();
    // A bubble at the right edge, with a long text.
    await reader.setViewportSize({ width: 760, height: 700 });
    await sleep(300);
    await reader.$eval(".mangit-lens-bubble", (b) => {
      b.style.left = "85%";
      b.dataset.original = "回长老，弟子三日前刚刚突破。".repeat(3);
      b.dataset.translation = "Reporting to the Elder, this disciple broke through three days ago.";
    });
    await reader.hover(".mangit-lens-bubble");
    await sleep(300);
    const c = await reader.$eval(".mangit-lens-card-on", (e) => (({ left, right }) => ({ left, right, wide: innerWidth }))(e.getBoundingClientRect()));
    check("the card stays on the screen", c.left >= 0 && c.right <= c.wide, c);
  },
  async tabs() {
    await open("/turn");
    server.delay = 2500;
    await press("translate");
    await sleep(1000);
    const second = await context.newPage(); // the reader goes on to another tab while the page is being made
    await second.goto("http://localhost:5177/small");
    await second.bringToFront();
    await idle();
    check("nothing is drawn in the other tab", !(await second.$(".mangit-lens-layer")));
    check("the page is in its own tab", (await drawn()).length === 1);
    calls(1, "the other tab");
    await second.close();
  },
  async buttons() {
    await open("/turn");
    server.left = 40;
    await translate(); // the first answer says that buying is open
    for (const [id, hash] of [["get-more", "#get-more"], ["paid-already", "#restore"]]) {
      check(`${id} is there`, await panel.isVisible(`#${id}`));
      const opened = context.waitForEvent("page");
      await press(id);
      const page = await opened;
      await sleep(700);
      const url = await worker.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.pendingUrl || t.url || "").filter((u) => u.includes("utm_source=extension")).at(-1));
      check(`${id} opens the website there`, url?.endsWith(hash), url);
      await page.close();
    }
  },
  async names() {
    await open("/turn");
    await panel.$eval(".names", (d) => (d.open = true));
    await panel.fill("#name-from", "ルフィ");
    await panel.fill("#name-to", "Luffy");
    await panel.$eval("#names-form button", (b) => b.click());
    await translate();
    check("sent with the page", JSON.stringify(server.calls[0]?.names) === '[{"source":"ルフィ","target":"Luffy"}]', server.calls);
    check("series from the title", (await panel.inputValue("#series")) === "One Piece", await panel.inputValue("#series"));
  },
  async link() {
    await open("/turn");
    const ask = (m) => reader.evaluate(([id, msg]) => chrome.runtime.sendMessage(id, { type: "mangit/link", ...msg }), [extension, m]);
    check("nothing here yet", !(await ask({})).pass);
    const site = { pass: passFor("site"), balance: { pages_left: 12, weekly_pages: 20, next_refill_at: Date.now() + DAY, can_buy: true } };
    check("a new extension takes the website's pages", (await ask(site)).pass === site.pass);
    await sleep(300);
    check("the panel shows them", (await panel.textContent("#pages-left")) === "12", await panel.textContent("#pages-left"));
    const other = { pass: passFor("other"), balance: { ...site.balance, pages_left: 3 } };
    check("the bigger one stays", (await ask(other)).pass === site.pass);
    const paid = { pass: passFor("paid"), balance: { ...site.balance, pages_left: 1, bought_pages: 10 } };
    check("bought pages win", (await ask(paid)).pass === paid.pass);
    const paid2 = { pass: passFor("paid2"), balance: { ...paid.balance } };
    check("two bought ones stay apart", !(await ask(paid2)).pass);
    check("unless the reader chose", (await ask({ ...paid2, chosen: true })).pass === paid2.pass);
  },
};

// How finished pages look; for REAL_API.
SCENES.look = async () => {
  await open("/strip");
  await translate();
  console.log(`       ${await status()} ${await panel.textContent("#pages-left")} pages left`);
  await reader.screenshot({ path: `${OUT}/look-strip.png` });
  await reader.goto("http://localhost:5177/turn");
  await translate();
  console.log(`       ${await status()} ${await panel.textContent("#pages-left")} pages left`);
  const bubble = await reader.$(".mangit-lens-bubble");
  await bubble?.hover();
  await sleep(400);
  await reader.screenshot({ path: `${OUT}/look-turn.png` });
};
// Raw pictures for the store listings; store-compose.mjs lays them out. With REAL_API.
SCENES.shots = async () => {
  mkdirSync("store/raw", { recursive: true });
  // The panel as readers see it whose Chrome has the on-device model; this Chrome has none. Nothing is translated with it.
  await context.addInitScript(() => Object.defineProperty(globalThis, "LanguageModel", { value: { availability: async () => "available" }, configurable: true }));
  const shots = [
    ["1-page", "/turn", () => {}],
    ["2-original", "/turn", () => (p.src = "/pic/zh_sect/2")],
    ["3-webtoon", "/strip", () => {}],
  ];
  for (const [name, path, prepare] of shots) {
    await open(path);
    await reader.evaluate(() => document.body.style.setProperty("background", "#1b1b1f"));
    await (await context.newCDPSession(reader)).send("Emulation.setDeviceMetricsOverride", { width: 760, height: 760, deviceScaleFactor: 2, mobile: false });
    await (await context.newCDPSession(panel)).send("Emulation.setDeviceMetricsOverride", { width: 400, height: 800, deviceScaleFactor: 2, mobile: false });
    await reader.evaluate(prepare);
    await sleep(1000);
    await translate();
    console.log(`       ${name}: ${await status()}`);
    if (name === "2-original") await (await reader.$(".mangit-lens-bubble")).hover();
    await panel.evaluate(() => document.querySelector("#ask").replaceChildren());
    await sleep(500);
    await reader.screenshot({ path: `store/raw/${name}.png` });
    await panel.screenshot({ path: `store/raw/${name}-panel.png` });
    if (name !== "3-webtoon") await Promise.all([panel.close(), reader.close()]);
  }
};
// A real website: SITE=https://... node scripts/e2e-extension.mjs site. The stand-in answers, so nothing leaves this
// computer. Scrolls four screens and shows how many pages that would have been.
SCENES.site = async () => {
  await open("/turn");
  await reader.goto(process.env.SITE, { waitUntil: "domcontentloaded" });
  await sleep(4000);
  await reader.getByRole("button", { name: "Reject all" }).click({ timeout: 1500 }).catch(() => {}); // cookies
  await reader.evaluate(() => [...document.images].find((i) => i.getBoundingClientRect().width >= 400 && i.getBoundingClientRect().height >= 400)?.scrollIntoView());
  await sleep(2500);
  await translate();
  console.log(`       ${await status()}`);
  for (let i = 0; i < 4; i++) {
    await reader.mouse.wheel(0, 800);
    await settle();
  }
  const d = await drawn();
  check("drawn", d.length > 0, await status());
  check("right on the pictures", d.every((x) => x.off < 1), d);
  console.log(`       ${server.calls.length} pages asked for, ${d.length} pictures covered`);
  await reader.screenshot({ path: `${OUT}/site-${new URL(process.env.SITE).host}.png` });
};
SCENES.icon = async () => {
  const browser = await context.browser().newBrowserCDPSession();
  Object.assign(server, { calls: [], left: 40 });
  reader = await context.newPage();
  await reader.goto("http://localhost:5177/blocked");
  await reader.waitForLoadState("networkidle");
  await reader.bringToFront();
  const { targetInfos } = await browser.send("Target.getTargets", { filter: [{ type: "tab" }] });
  const tab = targetInfos.find((t) => t.url.includes("/blocked"));
  await browser.send("Extensions.triggerAction", { id: extension, targetId: tab.targetId });
  for (let i = 0; i < 60 && !(await drawn()).length; i++) await sleep(500);
  check("the click translates, photo included", server.calls.length >= 1 && (await drawn()).length >= 1, server.calls.length);
  await reader.screenshot({ path: `${OUT}/icon-page.png` });
};

try {
  for (scene of only.length ? only : Object.keys(SCENES).filter((s) => !["icon", "look", "shots", "site"].includes(s))) {
    console.log(scene);
    await SCENES[scene]().catch((err) => check("finished", false, err.message.split("\n")[0]));
    await panel?.screenshot({ path: `${OUT}/${scene}-panel.png`, fullPage: true }).catch(() => {});
    await panel?.close().catch(() => {});
    await reader.close().catch(() => {});
  }
} finally {
  await context.close();
  rmSync(profile, { recursive: true, force: true });
}
console.log(bad ? `${bad} FAILED` : "all passed");
process.exit(bad ? 1 : 0);
