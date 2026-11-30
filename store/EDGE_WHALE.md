# Microsoft Edge Add-ons and Naver Whale Store: Mangit

## Status (2026-11-28)
- **Whale:** item `nbjigllfooamghggkkgeelcnklijfohi`, 0.2.6 **under review**, Public, Productivity, developer Measify Kft
  (Naver account "mea"). Listing: English (default) + Korean descriptions, icon, 3 common screenshots, keywords.
  Store name in Whale/Edge builds is browser-neutral ("Mangit: Manga Translator", from `store/names-other-browsers.json`).
- **Next Whale update:** 0.2.7 (pinyin for Chinese pages), package `store/mangit-whale-0.2.7.zip`. Upload once 0.2.6
  is approved (the item can't be edited while in review). Chrome gets the same 0.2.7.
- **Edge:** dropped by the owner (2026-11-28). Microsoft's trust check blocked the Partner Center enrollment twice
  (error 715-123225). Don't retry unless the owner asks; the edge build still works if it comes back.

Same code as the Chrome Web Store package, built with `node scripts/build.mjs --store=edge` / `--store=whale`
(the store App Check token; the Chrome-only "Rate Mangit" ask is switched off in these builds).

Packages: `store/mangit-edge-0.2.6.zip`, `store/mangit-whale-0.2.6.zip`

Gemini Nano is Chrome-only, so in Edge and Whale the extension runs in Cloud mode (Hybrid / On-device
ask before using the cloud, as in Chrome without Nano). Say so in the description (line below).

## Microsoft Edge Add-ons

1. **Account (owner, once, free):** Partner Center, https://partner.microsoft.com/dashboard/microsoftedge/overview
   → sign in with a Microsoft account → register as a developer (company: Measify Kft, same contact as the
   Chrome Web Store). Individual or company, no fee.
2. **Create new extension** → upload `store/mangit-edge-0.2.6.zip`.
3. **Availability:** Public, all markets.
4. **Properties:**
   - Category: Productivity (Edge has no "Tools")
   - Privacy policy URL: https://mangit.app/translate/privacy
   - Website: https://mangit.app/translate/
   - Support: https://github.com/mirzemehdi/mangit-web/issues
   - Mature content: no
5. **Store listings:** English description = the Chrome one (`store/LISTING.md`) with this line added after the
   first paragraph:
   `In Microsoft Edge, Mangit translates with Gemini in the cloud (Gemini Nano is only built into Chrome).`
   Add the other languages from `store/listings/*.txt` (ja, ko, zh-CN, zh-TW, es, pt-BR, id, vi).
   - Logo 300×300: scale `public/icons/icon128.png` up, or export the 512 source
   - Screenshots 1280×800: `store/1-translate-japanese.png`, `store/2-hover-original.png`, `store/3-open-chapters.png`
   - Small promo tile 440×280: `store/promo-small-440x280.png`
   - Search terms (7 max): manga translator, manhwa translator, manhua, webtoon translator, translate manga,
     comic translator, image translator
6. **Notes for certification:** same text as "Test instructions" in `store/LISTING.md`.
7. Submit. Review is usually a few business days.

## Naver Whale Store (Korea)

1. **Account (owner, once, free):** https://store.whale.naver.com/developer → sign in with a Naver account →
   accept the developer terms.
2. **New item** → upload `store/mangit-whale-0.2.6.zip`.
3. Listing: Korean description from `store/listings/ko.txt` (main), English from `store/LISTING.md`.
   Add one line in Korean: `웨일에서는 클라우드의 Gemini로 번역합니다 (Gemini Nano는 Chrome에만 내장되어 있습니다).`
4. Category: 생산성 (productivity). Same screenshots, icon, privacy policy URL and homepage.
5. Submit. Review usually takes a few days.

## After approval

- Add the store links to README, the /translate page (next to "Add to Chrome") and Devpost if still editable.
- Tell Claude the item URLs: an Edge / Whale rating ask can then point to the right store
  (`LENS_STORE` in `src/lib/feedback.js`).
