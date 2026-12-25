// One page balance for the website and the extension on the same computer. mangit.app/translate asks the extension
// which balance to use; no permission is needed for that (externally_connectable in the manifest).
export const PASS_KEY = "mangit.pass";
export const BALANCE_KEY = "mangit.balance";

/** The account inside a pass. The server signs passes; here it only tells whether two passes share a balance. */
export function accountOf(pass) {
  try {
    return JSON.parse(atob(pass.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"))).a ?? null;
  } catch {
    return null;
  }
}

const bought = (b) => Boolean(b?.plan || b?.bought_pages);

/**
 * Balances are never added up: one of the two is used by both sides. Each side is { pass, balance }.
 * [chosen]: the reader just paid or opened a bought balance on the website, so that one wins.
 * Returns "site", "extension" or "apart" (both hold something bought: nobody loses pages).
 */
export function whichBalance(site, extension, chosen = false) {
  if (!site?.pass) return "extension";
  if (!extension?.pass || chosen) return "site";
  if (accountOf(site.pass) === accountOf(extension.pass)) return "extension";
  if (bought(site.balance) !== bought(extension.balance)) return bought(site.balance) ? "site" : "extension";
  if (bought(site.balance)) return "apart";
  return (extension.balance?.pages_left ?? 0) > (site.balance?.pages_left ?? 0) ? "extension" : "site";
}
