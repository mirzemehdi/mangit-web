// Get more pages (mangit.app/translate only): plans and page packs through Stripe Checkout, without sign-in.
// A purchase belongs to this browser's page balance. "Already paid?" emails a link that opens it in another browser.
import { buy, fetchBalance, lastBalance, manage, openLink, sendLink } from "./mangitApi.js";

const PLAN_NAMES = { monthly: "Monthly plan", yearly: "Yearly plan", lifetime: "Lifetime plan" };
const PACK_PAGES = { pack10: 10, pack30: 30, pack80: 80 };
// The prices are set in Stripe (stripe_catalog.sh in the main repo). Change them there and in index.html together.
const BILLING = {
  yearly: "$29.99 today, then $29.99 every year until you cancel.",
  monthly: "$4.99 today, then $4.99 every month until you cancel.",
  lifetime: "$39.99 once. It never renews.",
  pack10: "$0.99 once.",
  pack30: "$1.99 once.",
  pack80: "$3.99 once.",
};
const PROBLEMS = {
  has_plan: "You already have a plan. Reload the page to see it.",
  no_plan: "We couldn't find a plan to change.",
  paused: "Buying is closed right now. Please try again later.",
  too_many: "You asked for many links today. Try again tomorrow.",
  bad_email: "Check the email address and try again.",
  app_check: "We couldn't check your browser. Turn off your ad blocker for this page, reload and try again.",
  offline: "You're offline. Connect to the internet and try again.",
  network: "The connection was lost. Try again.",
};
const problem = (err) => PROBLEMS[err.reason] ?? "That didn't work. Try again.";

const BUYING_KEY = "mangit.buying"; // what the reader went to pay for: { item, bought, tab, at }
const WAIT_MS = 60_000;
const DAY_MS = 86_400_000;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);

const buying = {
  get() {
    try {
      const b = JSON.parse(localStorage.getItem(BUYING_KEY) ?? "null");
      return b && Date.now() - b.at < DAY_MS ? b : null;
    } catch {
      return null;
    }
  },
  set(value) {
    try {
      if (value) localStorage.setItem(BUYING_KEY, JSON.stringify(value));
      else localStorage.removeItem(BUYING_KEY);
    } catch {}
  },
};
const arrived = ({ item, bought }, b) => (PLAN_NAMES[item] ? !!b?.plan : (b?.bought_pages ?? 0) > bought);

/** The line under the page count. [dateOf] writes a date. */
export function balanceLine(b, dateOf) {
  const bought = b.bought_pages ? `${b.bought_pages.toLocaleString("en")} bought` : "";
  if (!b.plan) return `${bought ? `${bought}. ` : ""}${b.weekly_pages} new pages on ${dateOf(b.next_refill_at)}`;
  const name = PLAN_NAMES[b.plan.name];
  const next = b.plan.ends_at
    ? `${name}, ends on ${dateOf(b.plan.ends_at)}`
    : `${name}. Back to ${b.plan.weekly_pages.toLocaleString("en")} pages on ${dateOf(b.plan.next_refill_at)}`;
  return bought ? `${next}. ${bought}, used last` : next;
}

/** The buttons under the page count. */
export function showShopRow(b, shown = true) {
  $("shop-row").hidden = !shown || !b?.can_buy;
  $("manage").hidden = !b?.plan || b.plan.name === "lifetime";
}

const picked = () => document.querySelector("#shop input[name=item]:checked")?.value;
const showBilling = () => ($("shop-billing").textContent = BILLING[picked()]);

export function openShop() {
  const hasPlan = !!lastBalance()?.plan;
  $("shop-plans").hidden = $("shop-plans").disabled = hasPlan;
  document.querySelector(`#shop input[value=${hasPlan ? "pack30" : "yearly"}]`).checked = true;
  $("shop-error").textContent = "";
  showBilling();
  $("shop").showModal();
}

function openRestore(note = "") {
  $("restore-form").hidden = false;
  $("restore-sent").hidden = true;
  $("restore-error").textContent = note;
  if (!$("restore").open) $("restore").showModal();
}

/**
 * Wires everything up. [ask]: the page's own dialog. [say]: its status line. [keepOpen]: true while the reader has
 * their own file open; paying then happens in a new tab, because leaving the page would lose the file.
 */
export function initShop({ ask, say, keepOpen }) {
  /** Goes to a page of Stripe. The tab must open in the click itself, or the browser blocks it. */
  async function leave(button, getUrl, errorTo, onTab = () => {}) {
    const label = button.textContent;
    const tab = keepOpen() ? window.open("", "_blank") : null;
    if (tab) tab.document.body.textContent = "Opening the payment page…";
    button.disabled = true;
    button.textContent = "One moment…";
    try {
      const url = await getUrl(!!tab);
      if (!tab) return location.assign(url);
      tab.opener = null;
      tab.location.replace(url);
      onTab();
    } catch (err) {
      console.info("payment page", err.reason ?? err.message);
      tab?.close();
      errorTo(problem(err));
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }

  $("get-more").addEventListener("click", openShop);
  $("shop").addEventListener("change", showBilling);
  $("shop-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const item = picked();
    leave(
      $("shop-go"),
      async (tab) => {
        const url = await buy(item);
        buying.set({ item, bought: lastBalance()?.bought_pages ?? 0, tab, at: Date.now() });
        return url;
      },
      (text) => ($("shop-error").textContent = text),
      () => {
        $("shop").close();
        say("Pay in the new tab. Your chapter stays open here.");
      },
    );
  });
  $("manage").addEventListener("click", () => leave($("manage"), manage, say));

  for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());
  for (const id of ["paid-already", "shop-restore"]) {
    $(id).addEventListener("click", () => {
      $("shop").close();
      openRestore();
    });
  }
  $("restore-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("restore-go").disabled = true;
    $("restore-error").textContent = "";
    try {
      await sendLink($("restore-email").value);
      $("restore-form").hidden = true;
      $("restore-sent").hidden = false;
      $("restore-sent").focus();
    } catch (err) {
      $("restore-error").textContent = problem(err);
    } finally {
      $("restore-go").disabled = false;
    }
  });

  /** An emailed link. It needs a tap, so a mail program that only looks at links can't use it up. */
  async function useLink(token) {
    const left = lastBalance()?.pages_left ?? 0;
    const ok = await ask({
      title: "Use your bought pages here?",
      body: `This browser will show the pages from your purchase.${left ? ` They take the place of the ${left.toLocaleString("en")} left here now.` : ""}`,
      actions: [{ id: "yes", label: "Use them here", primary: true }],
      cancel: "Not now",
    });
    if (!ok) return;
    try {
      await openLink(token);
      say("Your pages are here.");
    } catch (err) {
      openRestore(err.reason === "bad_link" ? "This link was used already or is too old. Get a new one." : problem(err));
    }
  }

  /** Back from paying. Stripe tells our server first, which can take some seconds. */
  async function afterPaying(item) {
    const bought = buying.get() ?? { item, bought: 0 };
    say("Payment received. Adding your pages…");
    for (const until = Date.now() + WAIT_MS; Date.now() < until; await pause(2000)) {
      const b = await fetchBalance().then(lastBalance, () => null);
      if (!arrived(bought, b)) continue;
      buying.set(null);
      say("");
      return ask({
        title: PLAN_NAMES[item] ? `Your ${PLAN_NAMES[item].toLowerCase()} is on` : `Your ${PACK_PAGES[item]} pages are here`,
        body: `${bought.tab ? "You can close this tab and go back to your chapter." : "You can start reading."} We also sent you an email. It says how to use your pages in another browser.`,
        actions: [],
        cancel: "OK",
      });
    }
    say("Your payment is still being checked. Your pages will show up here. Reload in a few minutes.");
  }

  function readHash() {
    const token = /^#open=([\w-]+)$/.exec(location.hash)?.[1];
    if (!token && location.hash !== "#restore") return;
    history.replaceState(null, "", location.pathname + location.search);
    if (token) useLink(token);
    else openRestore();
  }
  addEventListener("hashchange", readHash);
  // Paid in the other tab: that tab clears the note when the pages arrive.
  addEventListener("storage", (e) => e.key === BUYING_KEY && !e.newValue && say("Your pages are here."));
  // Back from the payment page with the browser's Back button: the old page can come back as it was left.
  addEventListener("pageshow", (e) => e.persisted && $("shop").close());

  const paid = new URLSearchParams(location.search).get("paid");
  if (PLAN_NAMES[paid] || PACK_PAGES[paid]) {
    history.replaceState(null, "", location.pathname);
    afterPaying(paid);
  } else {
    readHash();
    const waiting = buying.get();
    if (waiting) fetchBalance().then(() => arrived(waiting, lastBalance()) && buying.set(null), () => {});
  }
}
