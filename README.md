<div align="center">

<a href="https://mangit.app/?utm_source=github&utm_medium=readme"><img src="https://mangit.app/images/logo-512.webp" alt="Mangit" width="96" height="96" /></a>

# Mangit Web: online manga translator

**Translate manga, manhwa and manhua pages in your browser.**
Mangit takes the original text out of the art and writes the translation in. Or let Chrome translate on your own computer, at no cost.

### [→ Translate a page now at mangit.app/translate](https://mangit.app/translate/?utm_source=github&utm_medium=readme)

<a href="https://mangit.app/translate/?utm_source=github&utm_medium=readme"><img src="https://mangit.app/translate/og.jpg" alt="Mangit Web translating a Japanese manga page into English in the browser" width="720" /></a>

**Also on your phone:** the Mangit app for iPhone and Android.

<a href="https://apps.apple.com/app/mangit/id6756326988?pt=126724485&ct=github&mt=8"><img src="https://mangit.app/images/download_appstore.svg" alt="Download Mangit on the App Store" height="50" /></a>&nbsp;&nbsp;<a href="https://play.google.com/store/apps/details?id=com.measify.mangit&referrer=utm_source%3Dgithub%26utm_medium%3Dreadme%26utm_campaign%3Dmangit_web"><img src="https://mangit.app/images/download_playstore.png" alt="Get Mangit on Google Play" height="50" /></a>

[Website](https://mangit.app/?utm_source=github&utm_medium=readme) · [Web translator](https://mangit.app/translate/?utm_source=github&utm_medium=readme) · [Chrome extension](https://chromewebstore.google.com/detail/hkopgifmbicjelgckjbnkgjhlmdgopnm?utm_source=github&utm_medium=readme) · [Privacy](https://mangit.app/translate/privacy) · [Build from source](#build-from-source)

</div>

## Two ways to translate

| | Mangit | On-device |
|---|---|---|
| What you get | The whole page, redrawn: the original text is taken out and the translation is written in | The translation written over each speech bubble |
| Where it runs | On our server | On your computer, with the AI model built into Chrome. Works without the internet |
| Browsers | Any modern browser, phones too | Chrome on a computer with about 22 GB of free disk space and a strong graphics card, or 16 GB of memory |
| Reads | Japanese, Korean and Chinese | Japanese, Korean and Chinese |
| Writes | 31 languages | English, Spanish and Japanese |
| Price | You start with 40 pages, then get 20 every week. No account | Free |
| Your page | Goes to our server, and AI companies we use read and translate its text. We don't keep the page or its text | Stays on your computer |

- **Whole chapters:** open a PDF, CBZ, CBR or EPUB, translate every page, and download it as CBZ or PDF. Pages you only open are never sent.
- **Accuracy:** on our 15 test pages Mangit read 99% of the text right and On-device 77%. On-device has the most trouble with Japanese written from top to bottom.

## Chrome extension

[Mangit for Chrome](https://chromewebstore.google.com/detail/hkopgifmbicjelgckjbnkgjhlmdgopnm?utm_source=github&utm_medium=readme) translates the manga page you're reading on any website, from a side panel. Open a manga page, click the Mangit icon and press **Translate this page** (Alt+T). You can try it on the [demo reader](https://mangit.app/translate/reader.html).

The extension is separate from the website for now. It has its own older engine, which writes the translation over each bubble, and pages are not counted there. It has three modes:

- **On-device:** every bubble is read on your computer. Nothing is sent.
- **Hybrid:** your computer reads the easy bubbles. The hard ones, such as Japanese written from top to bottom, go to the cloud.
- **Cloud:** every bubble goes to the cloud. All readers share a monthly limit; when it is used up, On-device keeps working.

On-device needs Chrome 139 or newer on a computer. The side panel offers the one-time model download and says what to turn on if Chrome asks for it.

## What's in this repository

The website's page (`mangit.app/translate`) and the Chrome extension. The server that redraws pages, counts them and takes payments is not in this repository.

```
web/, src/site.js          the website
src/lib/mangitApi.js       talks to Mangit's server: pages, balance, feedback
src/lib/shop.js            plans, page packs, "Already paid?"
src/lib/nano.js            On-device on the website: Chrome's built-in model
src/lib/strips.js          cuts long webtoon pages into parts

src/sidepanel.*            the extension's side panel      src/content.js  text over the page
src/web.js                 the extension's chapter page
src/lib/pipeline.js        which bubble is read where
src/lib/translator.js      the extension's models and prompts
src/lib/sharedGlossary.js  character names shared per series
functions/                 the extension's monthly spending limit

src/lib/bubbles.js         finds speech bubbles, their shape and text direction (no AI model)
src/lib/overlay.js         writes the translation over a bubble
src/lib/chapter.js         opens PDF, CBZ, CBR and EPUB
src/lib/exporter.js        saves translated CBZ and PDF
bench/, src/bench.js       benchmark for the extension's engine
```

## Build from source

```bash
npm install
cp .env.example .env.local   # your own Firebase web app config
npm run build                # dist/ (extension), web-dist/ (website), bench-dist/ (benchmark)
```

To run the extension, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `dist/`. The build needs your own Firebase project, and `.env.example` says which values. The Cloud and Hybrid modes also need AI Logic, App Check, anonymous sign-in and Firestore turned on in it. Mangit's server only accepts requests from mangit.app, so a copy of the website can use On-device only.

| Command | What it does |
|---|---|
| `npm run test:detector` | Bubble finder against pages with known answers |
| `npm run bench` | Opens the benchmark page on localhost |
| `node scripts/bench-chrome.mjs device,auto,cloud 5` | Runs the benchmark in Chrome and saves the results |
| `node scripts/e2e-extension.mjs auto ja_school` | Loads the extension, translates the demo reader, saves screenshots |

## Extension benchmark

The extension's engine on 15 test pages (5 Japanese, 5 Korean, 5 Chinese) translated to English, November 2026, Chrome 158 on a MacBook Pro M1 Pro. This is not the engine the website's Mangit mode uses.

| Mode | Bubbles found | Text read right | Names right | Bubbles on your computer | First bubble | Whole page |
|---|---|---|---|---|---|---|
| On-device | 99% | 77% | 63% | 100% | 3.2 s | 13.3 s |
| **Hybrid** | 99% | **94%** | 83% | **62%** | **2.0 s** | **9.1 s** |
| **Hybrid + shared names** | 99% | 94% | **94%** | 63% | 1.9 s | 8.4 s |
| Cloud | 99% | 100% | 92% | 0% | 1.7 s | 14.1 s* |

- "Text read right" compares what the model read with the real text, letter by letter. "Names right" checks that character names come out recognisably.
- "Shared names" uses names other readers of the same series already saved.
- *The benchmark sends a whole chapter at once and hits the speed limit. One page in normal use takes 2 to 4 seconds in Cloud mode.
- Results are in [`bench/results/`](bench/results). The test pages are our own drawings, in [`bench/data/`](bench/data).

Please use Mangit on content you have the right to read.

## License

[Apache 2.0](LICENSE). The license covers this code, not the Mangit name or logo. Fonts: Sora and Baloo 2, SIL Open Font License 1.1 (`public/fonts/`).
