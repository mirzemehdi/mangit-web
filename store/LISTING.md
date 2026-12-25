# Chrome Web Store listing: Mangit

Upload: `store/mangit-chrome-0.3.0.zip` (`node scripts/build.mjs --store`)

The server refuses the extension until `config/web_translate` has `extension_open: true`. Turn it on **before** sending
the package for review, and put the new privacy page online the same day.

## Store listing tab

**Name** (from the package): Mangit: Manga Translator for Chrome

**Summary** (from the package, `public/_locales`, 132 characters at most):
Translate manga, manhwa and manhua on any website. Mangit redraws the page in your language. No account needed.

**Category:** Tools
**Language:** English. The 8 other languages are in `store/listings/*.txt`.

**Description:**

```
Read manga, manhwa and manhua in your language, right on the page you have open. Click the Mangit icon. It takes the original text out of the art and writes the translation in its place.

HOW MANY PAGES YOU GET
You start with 40 pages, then get 20 every week. No account needed. Want more? There are page packs and plans. Translating on your own computer does not use up pages.

TWO WAYS TO TRANSLATE
• Mangit: redraws the whole page on our server, in 31 languages. A page usually takes less than a minute.
• On-device: the AI built into Chrome reads the bubbles. The page stays on your computer, and it costs nothing. It writes English, Spanish and Japanese, makes more mistakes, and needs a strong computer with about 22 GB of free disk space.
With On-device, no page goes to our server unless you press a button.

MADE FOR READING
• Japanese, Korean and Chinese pages, and long webtoon strips
• New pages are translated while you read. You can turn this off.
• Point at a bubble to see the original text, with pinyin for Chinese
• Write a character's name once, and Mangit uses it on every page of the series
• See the original page with one click
• Shortcut: Alt+T

WHAT MANGIT SEES
Mangit looks at a page only when you click its icon or press Alt+T, or on websites you allowed. It asks for one website at a time. In Mangit mode, the page goes to our server to be translated. We don't keep the page or its text.

HAVE A FILE?
Open PDF, CBZ, CBR or EPUB chapters at mangit.app/translate. The website and the extension share the pages you have left.

ALSO ON YOUR PHONE
Mangit app for iPhone and Android: mangit.app

Questions or bugs? Use "Send us feedback" in the side panel. We read every message.
The code of the extension is public: github.com/mirzemehdi/mangit-web
```

**Graphic assets:**
- Store icon 128×128: `dist/icons/icon128.png`
- Screenshots 1280×800: `store/1-translate-page.png`, `store/2-see-original.png`, `store/3-webtoons.png`
- Small promo tile 440×280: `store/promo-small-440x280.png`
- Marquee 1400×560: `store/promo-marquee-1400x560.png`

**Official URL:** mangit.app (pick it if the domain is verified in Search Console for this Google account; otherwise leave empty)
**Homepage URL:** https://mangit.app/translate/
**Support URL:** https://github.com/mirzemehdi/mangit-web/issues

## Privacy practices tab

**Single purpose:**
Translate the text on the manga or comic page the user is reading and show the translated page in its place.

**Permission justifications:**
- `sidePanel`: The translator's controls (Translate button, pages left, language, character names) live in the browser's side panel next to the page.
- `activeTab`: When the user clicks the icon or presses Alt+T, the extension finds the comic pictures on that tab and reads them. If a website does not let a picture be read, the extension takes a picture of the visible tab instead.
- `scripting`: Adds the script and styles that find the comic pictures and draw the translated page over them, only on a page where the user started a translation or a website the user allowed.
- `storage`: Saves the user's settings, the character names they add and the number that keeps their page count, on their device.
- Host permission: none at install. `<all_urls>` is optional and is never asked for as a whole: when the user agrees, the extension asks for the one website they are reading, so the next chapters work without clicking the icon again.

**Remote code:** No, I am not using remote code. (All JavaScript is in the package. Calls to our server return pictures and data, not code.)

**Data usage (tick these):**
- **Website content**: yes. In Mangit mode the picture of the comic page is sent to our server, which finds the text and has it read and translated by AI companies we use. Not stored. In On-device mode nothing is sent.
- **Personally identifiable information**: yes. Only the email a user may type into the feedback form.
- **Location**: yes, because the form counts internet addresses as location. The server sees the address of each request, uses a code made from it to limit how many new page counts one address can start in a day, and keeps short technical logs.
- Everything else (health, financial, authentication, personal communications, web history, user activity): **no**. Payments happen on mangit.app through Stripe, not in the extension.

**Certify (tick all three):**
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://mangit.app/translate/privacy

## Distribution tab

- Visibility: Public
- Regions: All regions
- Contains in-app purchases: **yes** (page packs and plans, bought on mangit.app)

## Test instructions (for the reviewer)

```
No login needed. Open https://mangit.app/translate/reader?c=ja_school and click the Mangit icon in the toolbar. The side panel opens and the page on the screen is translated, usually in less than a minute. Point at a bubble to see the original text. "Show original" switches back. The first 40 pages cost nothing. On-device mode needs Chrome's built-in AI model and a strong computer; the panel says so when it is not available.
```
