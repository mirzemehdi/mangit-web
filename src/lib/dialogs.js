// Shared by the website and the extension's side panel: the languages Mangit writes, one small dialog, and what to
// tell the reader when translation stops.
export const LANGUAGES = [
  "English", "Spanish", "French", "German", "Portuguese", "Portuguese (Brazil)", "Italian", "Indonesian", "Vietnamese",
  "Turkish", "Arabic", "Russian", "Polish", "Dutch", "Thai", "Hindi", "Filipino (Tagalog)", "Malay", "Romanian",
  "Ukrainian", "Czech", "Hungarian", "Greek", "Swedish", "Danish", "Norwegian", "Finnish", "Japanese", "Korean",
  "Chinese (Simplified)", "Chinese (Traditional)",
];
export const PLAN_NAMES = { monthly: "Monthly plan", yearly: "Yearly plan", lifetime: "Lifetime plan" };
export const STARTING_PAGES = 40;
// Reasons that stop everything, not only one page.
export const STOPS = new Set(["out_of_pages", "day_limit", "month_limit", "paused", "sign_in", "app_check", "origin", "offline", "network", "busy", "pass"]);

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const dateOf = (ms) => new Date(ms).toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" });

/** The line under the page count. */
export function balanceLine(b) {
  const bought = b.bought_pages ? `${b.bought_pages.toLocaleString("en")} bought` : "";
  if (!b.plan) return `${bought ? `${bought}. ` : ""}${b.weekly_pages} new pages on ${dateOf(b.next_refill_at)}`;
  const name = PLAN_NAMES[b.plan.name];
  const next = b.plan.ends_at
    ? `${name}, ends on ${dateOf(b.plan.ends_at)}`
    : `${name}. Back to ${b.plan.weekly_pages.toLocaleString("en")} pages on ${dateOf(b.plan.next_refill_at)}`;
  return bought ? `${next}. ${bought}, used last` : next;
}

/** Resolves with the id of the tapped action, or null. */
export function ask({ title, body, actions, cancel, stores = false }) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "lens-dialog";
    dlg.setAttribute("aria-labelledby", "lens-dialog-title");
    dlg.innerHTML = `
      <h2 id="lens-dialog-title"></h2>
      <p></p>
      ${stores ? `<div class="lens-dialog-stores">
        <a target="_blank" rel="noopener" href="https://apps.apple.com/app/mangit/id6756326988?pt=126724485&amp;ct=web_limit&amp;mt=8"><img src="icons/store-apple.svg" alt="Download Mangit on the App Store" /></a>
        <a target="_blank" rel="noopener" href="https://play.google.com/store/apps/details?id=com.measify.mangit&amp;referrer=utm_source%3Dweb_limit%26utm_medium%3Dweb%26utm_campaign%3Dmangit_web"><img src="icons/store-google.png" alt="Get Mangit on Google Play" /></a>
      </div>` : ""}
      <div class="lens-dialog-actions"></div>`;
    dlg.querySelector("h2").textContent = title;
    dlg.querySelector("p").textContent = body;
    const finish = (id) => {
      dlg.remove();
      resolve(id);
    };
    for (const a of [...actions, { id: null, label: cancel }]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = a.label;
      b.className = a.primary ? "lens-dialog-primary" : "lens-dialog-secondary";
      b.addEventListener("click", () => finish(a.id));
      dlg.querySelector(".lens-dialog-actions").append(b);
    }
    dlg.addEventListener("cancel", () => finish(null));
    document.body.append(dlg);
    dlg.showModal();
  });
}

/**
 * Tells the reader why translation stopped. [b]: the last balance. [device]: On-device works in this browser.
 * [quiet]: only the status line, no dialog. Resolves with "buy" or "device" when the reader picks that.
 */
export async function explainStop(reason, { b, device, say, quiet = false }) {
  const firstOfMonth = new Date();
  firstOfMonth.setUTCMonth(firstOfMonth.getUTCMonth() + 1, 1);
  const texts = {
    out_of_pages: ["You used all your pages", b ? `You get ${b.weekly_pages} more on ${dateOf(b.next_refill_at)}.` : "You get more every week."],
    day_limit: ["That's all for today", "Many people are reading today, and Mangit on the web reached its daily limit. It opens again tomorrow."],
    month_limit: ["Closed until next month", `Mangit on the web reached its limit for this month. It opens again on ${dateOf(firstOfMonth.getTime())}.`],
    paused: ["Taking a short break", "Mangit translation on the web is off right now. Please try again later."],
    sign_in: ["Too many new readers here", "Several people on your network started today. You can start tomorrow."],
  };
  const says = {
    app_check: "We couldn't check your browser. Turn off your ad blocker for this page, reload and try again.",
    offline: "You're offline. Connect to the internet and try again.",
    network: "The connection was lost. Try again.",
    busy: "Many people are translating right now. Try again in a minute.",
  };
  if (!texts[reason]) return void say(says[reason] ?? "Something went wrong. Reload the page and try again.");
  const [title, body] = texts[reason];
  say(`${title}. ${body}`);
  if (quiet) return;
  const buy = b?.can_buy && ["out_of_pages", "day_limit", "month_limit"].includes(reason); // bought pages still work then
  const now = [buy && "get more pages", device && "use On-device in this browser"].filter(Boolean);
  const keepReading = [...now, "get the Mangit app on your phone"].join(", ").replace(/, ([^,]*)$/, now.length > 1 ? ", or $1" : " or $1");
  return ask({
    title,
    body: `${body} Want to keep reading now? ${keepReading[0].toUpperCase()}${keepReading.slice(1)}.`,
    stores: true,
    actions: [
      ...(device ? [{ id: "device", label: "Use On-device", primary: !buy }] : []),
      ...(buy ? [{ id: "buy", label: "Get more pages", primary: true }] : []),
    ],
    cancel: "I'll wait",
  });
}
