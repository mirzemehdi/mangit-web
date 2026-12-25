# Naver Whale Store and Microsoft Edge Add-ons: Mangit

Same code as the Chrome package. `node scripts/build.mjs --store=whale` (or `--store=edge`) uses the browser-neutral
name from `store/names-other-browsers.json` and leaves out the "Rate Mangit" ask, which is only for the Chrome store.

On-device needs the AI model that is built into Chrome only, so in Whale and Edge the panel offers Mangit alone.

## Naver Whale Store (Korea)

Item `nbjigllfooamghggkkgeelcnklijfohi`, Public, Productivity, developer Measify Kft (Naver account "mea").

1. https://store.whale.naver.com/developer, open the item, upload `store/mangit-whale-0.3.0.zip`.
   An item can't be edited while it is in review. Send Chrome and Whale the same day.
2. English description: `store/listings/whale-en.txt`.
3. Korean description: `store/listings/whale-ko.txt`. Both are the Chrome text without On-device, which Whale doesn't have.
4. Screenshots, icon, privacy policy and homepage: the same as Chrome (`store/LISTING.md`).

## Microsoft Edge Add-ons

Dropped by the owner on 2026-11-28: Microsoft's trust check blocked the sign-up twice (error 715-123225). Don't try
again unless the owner asks. The edge build still works.
