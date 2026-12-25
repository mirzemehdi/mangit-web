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

[Mangit for Chrome](https://chromewebstore.google.com/detail/hkopgifmbicjelgckjbnkgjhlmdgopnm?utm_source=github&utm_medium=readme) translates the manga page you're reading on any website. Open a manga page and click the Mangit icon, or press Alt+T. You can try it on the [demo reader](https://mangit.app/translate/reader?c=ja_school).

It has the same two ways to translate as the website, and from version 0.3 it uses the same pages. The finished page is drawn over the website's picture; the website itself is not changed. New pages are translated as you read, long webtoon strips are put together first, and character names you write once are used on every page of the series.

## What's in this repository

The website's page (`mangit.app/translate`) and the Chrome extension. The server that redraws pages, counts them and takes payments is not in this repository.

```
web/, src/site.js          the website
src/lib/mangitApi.js       talks to Mangit's server: pages, balance, feedback
src/lib/shop.js            plans, page packs, "Already paid?"
src/lib/linkSite.js        shares one page count with the extension

src/sidepanel.*            the extension's side panel
src/content.js             finds the pictures on a website, draws the finished pages
src/lib/pages.js           joins cut webtoon pictures into pages
src/background.js          icon, shortcut, the page count shared with the website

src/lib/nano.js, device.js On-device: Chrome's built-in model
src/lib/strips.js          cuts long webtoon pages into parts
src/lib/bubbles.js         finds speech bubbles, their shape and text direction (no AI model)
src/lib/overlay.js         writes the translation over a bubble
src/lib/chapter.js         opens PDF, CBZ, CBR and EPUB
src/lib/exporter.js        saves translated CBZ and PDF
bench/, src/bench.js       benchmark of the first extension (translator.js, pipeline.js)
functions/                 spending limit for extension versions before 0.3
```

## Build from source

```bash
npm install
cp .env.example .env.local   # your own Firebase web app config
npm run build                # dist/ (extension), web-dist/ (website), bench-dist/ (benchmark)
```

To run the extension, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `dist/`. Mangit's server only accepts requests from mangit.app and the extension in the stores, so your own copy can use On-device only. The Firebase values in `.env.example` are for the website and the benchmark.

| Command | What it does |
|---|---|
| `npm run test:detector` | Bubble finder against pages with known answers |
| `npm run bench` | Opens the benchmark page on localhost |
| `node scripts/bench-chrome.mjs device,auto,cloud 5` | Runs the benchmark in Chrome and saves the results |
| `node scripts/e2e-extension.mjs` | Loads the extension in Chrome with a stand-in server and checks it on test websites |

## Extension benchmark

The engine of the first extension (before 0.3) on 15 test pages (5 Japanese, 5 Korean, 5 Chinese) translated to English, November 2026, Chrome 158 on a MacBook Pro M1 Pro. Mangit mode does not use it. On-device still reads bubbles the same way.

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
