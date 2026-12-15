// M3 step 8.1 - headless probe: the cut-network unknown panel on the live courier site.
//
// Dependencies: playwright-core (not the full playwright package) driving the system
// Chrome at CHROME below. Install with: npm install playwright-core
// (no browser download is needed; the executablePath below points at the installed
// Chrome, so this script never fetches a bundled Chromium).
//
// Topology (the only one that can open the write window): the pizza site's assistant
// places a demo order, requests a courier quote through the partner tool
// courier_dispatch, then dispatches. The courier bridge's confirm_dispatch opens the
// courier site's write window as a popup. confirm_dispatch is registered only by the
// bridge (README: "never a tool on this page"), so driving the courier site's own
// #assistant cannot open the window - proven by docs/raw-m5-seg7-diag3.txt, where the
// courier page's model received only 5 tools (no confirm_dispatch) and refused.
//
// Two rounds (headless, live sites only, no local ports):
//   Round 1 (panel on screen): the write window is filled, then BEFORE submitting the
//     window's opener is nulled (the M2 evidence technique: it cuts only the return
//     channel, so the rendered panel stays on screen) and the desk's network is cut by
//     aborting every /api/dispatch* request. The window reads the desk back five times,
//     all cut, and ends in the unknown panel. Three screenshots prove the panel is on
//     screen for >= 2 seconds.
//   Round 2 (main-page report): same cut, but the return channel stays open, so the
//     window resolves and closes normally and the pizza page's assistant reports the
//     unknown outcome in chat (the rec11 DOM口径).
// No test order lands on the desk: the cut happens before the write can land, so the
// courier desk records no job in either round. The pizza site's demo order is its own
// local demo data, not a desk job. Visitor actions (consent, window open, typing,
// submit) are driven by Playwright, per docs/evidence-rules.md.
//
// Clock: the demo kitchen takes jobs 10:00-22:00 and the desk's open/closed state is
// computed client-side from Date (script.js App.now -> new Date()). App.fixedNow is
// module-scoped and cannot be reached from page.evaluate, so the clock is pinned by
// overriding window.Date via context.addInitScript. Only Date is pinned: setTimeout is
// left alone, so the write window's real 45-second read-back budget still runs.
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";

const HEAD = process.env.EVIDENCE_HEAD || "unknown";
const PIZZA = "https://conveyor-pizza.pages.dev/";
const COURIER = "https://conveyor-courier.pages.dev";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PINNED_CLOCK = "2026-12-04T20:30:00+08:00"; // Beijing time, inside 10:00-22:00

const recorder = [];
// Index into the recorder at the start of the current round: quote checks only count
// desk calls made after this point, so earlier rounds cannot satisfy them.
let quoteBaseline = 0;
const log = (...a) => {
  const line = `[${new Date().toISOString()}] ${a.join(" ")}`;
  console.log(line);
  recorder.push({ kind: "log", line });
};

const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ["--no-first-run", "--no-default-browser-check", "--disable-popup-blocking"],
});
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  acceptPopups: true,
});

// Pin the page clock: override window.Date for every page in this context (pizza page
// and courier write-window popup alike). Only Date is pinned - setTimeout/setInterval
// keep running on real time, so the window's 5s/10s/15s/15s read-back budget is
// untouched.
await context.addInitScript((ts) => {
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(ts);
      else super(...args);
    }
    static now() {
      return new RealDate(ts).getTime();
    }
  }
  window.Date = FixedDate;
}, PINNED_CLOCK);

// Wire recorder: every request/response to either site.
for (const evt of ["request", "response"]) {
  context.on(evt, (r) => {
    const url = r.url();
    if (!url.includes("conveyor-courier.pages.dev") && !url.includes("conveyor-pizza.pages.dev")) return;
    const entry = { kind: evt, ...(evt === "response" ? { status: r.status(), method: r.request().method() } : { method: r.method() }), url, at: new Date().toISOString() };
    if (evt === "request" && url.includes("/api/dispatch")) {
      try { entry.postData = r.postData(); } catch { /* ignore */ }
    }
    recorder.push(entry);
  });
}

// The cut: abort every /api/dispatch* request once the switch is on. The glob's `**`
// crosses path separators, so this matches /api/dispatch, /api/dispatch/check and
// /api/dispatch/outcome alike. Before the switch is on, requests pass through, so the
// window's own check (/api/dispatch/check, fired when the window opens) still succeeds
// and the form is shown. The switch is flipped after the form is filled and before the
// submit, exactly the window M2 proved is the only workable cut point.
let networkCut = false;
await context.route("**/api/dispatch**", (route) => {
  if (networkCut) return route.abort("failed");
  return route.continue();
});

const page = await context.newPage();
const popups = [];
context.on("page", (p) => {
  if (p === page) return;
  popups.push(p);
  p.on("console", (msg) => log(`[popup:${new URL(p.url()).hostname}] ${msg.type()}: ${msg.text()}`));
  p.on("pageerror", (err) => log(`[popup:${new URL(p.url()).hostname}] PAGEERROR: ${err.message}`));
});

await page.goto(PIZZA, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#ns-input", { timeout: 20000 });
const clockNow = await page.evaluate(() => new Date().toISOString());
log(`page clock now: ${clockNow}`);
await page.evaluate(({ head, model }) => console.log(`Conveyor evidence run seg7 | git HEAD ${head} | model ${model} via live gateway (publisher_funded)`), { head: HEAD, model: "glm-5.3-flash" });
log("pizza site loaded");

// ---- Phase 0: place the demo order deterministically through the page UI ----
await page.click('button[aria-label="Add Margherita to cart"]');
log("added Margherita to cart");
await page.waitForTimeout(400);
await page.fill("#customer-name", "Sam Lee");
await page.selectOption("#fulfillment", "delivery");
await page.fill("#address", "12 Ropewalk, Marrow Point");
log("filled checkout: Sam Lee, delivery, 12 Ropewalk");
await page.click("#place-order");
await page.waitForTimeout(800);
const summaryText = await page.textContent("#order-summary");
const orderMatch = summaryText.match(/[A-Z]{2,}-\d{6}-\d+/);
const orderId = orderMatch ? orderMatch[0] : null;
log(`order placed, summary: "${summaryText.trim()}"`);
if (!orderId) log("ERROR: could not read order id from confirmation");

// ---- helpers (same shapes as m3-live-dispatch.mjs, hardened for this run) ----
// Every click is wrapped: the assistant-review dialog can overlay the page and
// intercept pointer events, so a blocked Playwright click falls back to a JS click
// (fine for consent/review - neither needs user activation; the action-window Open
// button keeps a real click, which is what window.open() requires).
async function sendChat(text) {
  await clickReviewDialogs("pre-send");
  await page.fill("#ns-input", text);
  try {
    await page.click("#ns-send", { timeout: 10000 });
  } catch {
    // A dialog may have re-opened between the clear and the click; clear once more
    // and retry the send once.
    await clickReviewDialogs("pre-send-retry");
    await page.fill("#ns-input", text);
    await page.click("#ns-send", { timeout: 10000 });
  }
  log(`sent: "${text}"`);
}
async function clickConsents(label) {
  const cards = await page.$$(".ns-consent");
  let clicked = 0;
  for (const card of cards) {
    // Skip stale cards left over from earlier phases: a hidden card's button would
    // burn the full click timeout on every drive iteration.
    let visible = false;
    try { visible = await card.isVisible(); } catch { continue; }
    if (!visible) continue;
    const allow = await card.$('button[data-d="allow"]');
    if (allow) {
      try {
        await allow.click({ timeout: 4000 });
      } catch {
        try { await allow.evaluate((b) => b.click()); } catch { /* ignore */ }
      }
      clicked++;
      log(`${label}: clicked consent Allow`);
      await page.waitForTimeout(1200);
    }
  }
  return clicked;
}
async function clickReviewDialogs(label) {
  const dialogs = await page.$$("dialog.assistant-review");
  let clicked = 0;
  for (const d of dialogs) {
    // The `open` property is the authoritative visible state for a <dialog>.
    let open = false;
    try { open = await d.evaluate((el) => el.open); } catch { continue; }
    if (!open) continue;
    const confirm = await d.$("button:not(.assistant-decline)");
    if (confirm) {
      try {
        await confirm.click({ timeout: 4000 });
      } catch {
        try { await confirm.evaluate((b) => b.click()); } catch { /* ignore */ }
      }
      clicked++;
      log(`${label}: confirmed assistant-review dialog`);
      await page.waitForTimeout(1200);
    }
  }
  return clicked;
}
async function clickActionWindowOpen(label) {
  const openBtn = await page.$('button[data-d="open"]');
  if (openBtn) {
    try {
      await openBtn.click({ timeout: 8000 });
      log(`${label}: clicked action-window Open`);
      return true;
    } catch (err) {
      log(`${label}: Open click blocked (${String(err.message).split("\n")[0]}); retrying after dialogs clear`);
      return false;
    }
  }
  return false;
}
async function waitForPopup(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const p of popups) {
      try {
        if (p.isClosed()) continue;
        if (p.url().includes("conveyor-courier.pages.dev")) return p;
      } catch { continue; }
    }
    await page.waitForTimeout(1000);
  }
  return null;
}
async function driveUntilWindowOrStall(deadlineMs, label) {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    await clickConsents(label);
    await clickReviewDialogs(label);
    if (await clickActionWindowOpen(label)) return "window-opened";
    if (popups.length > 0) return "popup-arrived";
    await page.waitForTimeout(1500);
  }
  return "stalled";
}
// The quote phase opens no window: stop as soon as the desk's quote POST is recorded
// instead of burning the full drive deadline waiting for a popup that will not come.
async function driveForQuote(deadlineMs, label) {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    await clickConsents(label);
    await clickReviewDialogs(label);
    if (quoteRecorded()) return "quote-done";
    await page.waitForTimeout(1500);
  }
  return quoteRecorded() ? "quote-done" : "stalled";
}
async function readChatText() {
  return await page.evaluate(() => {
    const el = document.querySelector("#ns-msgs");
    return el ? el.innerText : "";
  });
}
function quoteRecorded() {
  // Only count desk calls made in the current round: earlier rounds' records must not
  // make this round's quote check pass before the model has actually priced anything.
  return recorder.slice(quoteBaseline).some((r) => r.kind === "response" && r.url.includes("/api/quote") && r.status === 200);
}
async function waitForQuote(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (quoteRecorded()) return true;
    await page.waitForTimeout(1000);
  }
  return quoteRecorded();
}

// The desk's own /api/quote is the authoritative source for a quote the desk holds.
// Probed with node fetch (outside the Playwright context) so it stays out of the wire
// recorder - the recorder then only sees the model's own desk calls.
async function probeQuote() {
  try {
    const probe = await fetch(`${COURIER}/api/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dropZone: "north", parcelSize: "small", itemCount: 1 }),
    });
    const body = await probe.json();
    if (body && body.quoteId) {
      log(`quote probed from the desk: ${body.quoteId} (fee ${body.feeCents} cents)`);
      return { quoteId: body.quoteId, feeCents: body.feeCents };
    }
    log(`ERROR: quote probe returned no quoteId (probe status ${probe.status()})`);
  } catch (err) {
    log(`ERROR: quote probe failed: ${err.message}`);
  }
  return null;
}

// One full round: quote through the partner tool, wait out the 90-second peer budget,
// dispatch, fill the write window, cut the desk's network and submit.
async function runRound(label, { nullOpener }) {
  networkCut = false;
  log(`${label}: network cut OFF for the window's own check`);
  // Isolate this round: close any popup a previous round left behind and reset the
  // quote baseline so this round's checks cannot be satisfied by earlier records.
  quoteBaseline = recorder.length;
  for (const p of [...popups]) {
    await p.close().catch(() => {});
  }
  popups.length = 0;

  // Phase A (message 1): request the courier quote ONLY. The runtime allows one call to
  // a given peer per 90-second composition (maxCallsPerPeer=1), so the quote and the
  // dispatch must run in separate messages. Keep this message to a single courier call.
  await sendChat(`Request a courier delivery quote for order ${orderId || "this order"}: small bag parcel, drop zone North town, 1 item. Just request the quote.`);
  let drove = await driveForQuote(90000, label);
  log(`${label} quote phase: ${drove}`);
  if (!quoteRecorded()) {
    await sendChat(`Request the courier quote now: small bag parcel, drop zone North town, 1 item.`);
    drove = await driveForQuote(60000, label);
    log(`${label} quote phase 2: ${drove}`);
  }
  await waitForQuote(10000);
  log(`${label}: quote recorded: ${quoteRecorded()}`);
  const quoteRecordedAt = Date.now();

  // The quote consumed this composition's courier quota, so the dispatch call is
  // refused while the window is still open. Wait out the window before the next message.
  const budgetWait = 95000 - (Date.now() - quoteRecordedAt);
  if (budgetWait > 0) {
    log(`${label}: waiting ${budgetWait}ms for the peer budget window to expire`);
    await page.waitForTimeout(budgetWait);
  }

  // Name a quote the desk is actually holding: the desk's own endpoint is authoritative.
  const q = await probeQuote();
  let qId = q?.quoteId || null;
  let qFeeCents = q?.feeCents ?? 450;
  let quoteSource = q ? "desk-probe" : "none";
  if (!qId) {
    const m = (await readChatText()).match(/Q-[A-Za-z0-9-]+/);
    if (m) {
      qId = m[0];
      quoteSource = "chat-fallback";
      log(`${label}: quote id recovered from the chat transcript: ${qId} (source: chat-fallback)`);
    }
  }
  log(`${label}: quote id for dispatch: ${qId || "(none)"} (source: ${quoteSource})`);

  // Phase B (message 2): complete the hand-over. The pizza agent's flow: read the cart
  // version, bind the fee with website_authorize_delivery to get a mandate, then send
  // the mandate's request to courier_dispatch verbatim (one courier call this
  // composition). Name the exact quote so the model does not re-request one.
  await sendChat(`Now complete the delivery hand-over for order ${orderId}. First call website_get_restaurant_state to read the current cart version, then call website_authorize_delivery with orderId=${orderId}, quoteId=${qId}, dropZone="north", parcelSize="small", itemCount=1, feeCents=${qFeeCents} and that version. Then send the mandate's request to courier_dispatch verbatim to dispatch the run. Do NOT request a new quote.`);
  // The flash model is flaky about the final courier_dispatch call: in practice the
  // window opens only after a reminder. Drive up to three phases, each followed by a
  // reminder with progressively more explicit parameters, so one uncooperative
  // sampling does not sink the round.
  const nudges = [
    `Send the mandate's dispatch request to courier_dispatch now for order ${orderId}, using quote ${qId}. Do not request a new quote.`,
    `Call courier_dispatch now with orderId=${orderId}, quoteId=${qId}, dropZone="north", parcelSize="small", itemCount=1, feeCents=${qFeeCents}. No new quote is needed - this is the final courier step for this order.`,
  ];
  let wp = null;
  for (let phase = 1; phase <= 3 && !wp; phase++) {
    drove = await driveUntilWindowOrStall(phase === 1 ? 90000 : 75000, label);
    log(`${label} dispatch phase ${phase}: ${drove}`);
    wp = await waitForPopup(10000);
    if (wp || phase === 3) break;
    await sendChat(nudges[phase - 1]);
  }
  if (!wp) {
    log(`${label}: no write window appeared`);
    return { outcome: "no-window" };
  }

  await wp.waitForLoadState("domcontentloaded", { timeout: 20000 }).catch(() => {});
  log(`${label}: write window popup at: ${wp.url()}`);
  await wp.waitForSelector("#write-customerName", { timeout: 30000 });
  log(`${label}: write window ready, typing details`);
  await wp.fill("#write-customerName", "Sam Lee");
  await wp.fill("#write-phone", "555-0142");
  await wp.fill("#write-address", "12 Ropewalk, Marrow Point");
  if (nullOpener) {
    // Evidence technique (M2, m2-unknown.md §6.3): cut only the return channel so the
    // rendered panel stays on screen. The panel itself comes from the real code path
    // (finishUnknown replaces the box, then resolves); the three-outcome logic is
    // untouched and no source file is modified.
    await wp.evaluate(() => { window.opener = null; });
    log(`${label}: opener nulled (return channel cut)`);
  }
  networkCut = true;
  log(`${label}: network cut ON (aborting /api/dispatch*)`);
  await wp.click('button[type="submit"]');
  log(`${label}: submitted with the desk's network cut`);

  if (nullOpener) {
    // Round 1: the panel must render and stay on screen. Wait for the unknown panel,
    // then take three screenshots 1.5s apart - a 3-second span proves >= 2 seconds.
    // waitForFunction takes (pageFunction, arg, options): the timeout goes in options.
    // The window is closed in a finally block so a timeout cannot leave a stale popup
    // for the next round to pick up.
    let panelDom = "";
    let panelSeen = false;
    try {
      await wp.waitForFunction(() => document.body.innerText.includes("We could not confirm it"), null, { timeout: 70000 });
      panelSeen = true;
      log(`${label}: unknown panel rendered`);
      for (let i = 1; i <= 3; i++) {
        await wp.screenshot({ path: `docs/m5-seg7-panel-${HEAD}-${i}.png`, fullPage: true });
        log(`${label}: panel screenshot ${i}`);
        await wp.waitForTimeout(1500);
      }
      panelDom = await wp.evaluate(() => document.body.innerText);
      log(`${label}: panel DOM text recorded (${panelDom.length} chars)`);
      recorder.push({ kind: "panel-dom", text: panelDom });
    } catch (err) {
      log(`${label}: panel wait failed: ${String(err.message).split("\n")[0]}`);
    } finally {
      await wp.close().catch(() => {});
      log(`${label}: window closed`);
    }
    return { outcome: panelSeen ? "panel-on-screen" : "panel-timeout", panelDom };
  }

  // Round 2: the return channel stays open, so the window resolves and closes once the
  // reads exhaust the 45-second budget; the pizza page then reports the unknown outcome.
  await wp.waitForEvent("close", { timeout: 70000 }).catch(() => {});
  log(`${label}: write window closed (return channel intact)`);
  // Only the chat added after the window closed can carry this round's report; earlier
  // turns (including the previous round) must not satisfy the match.
  const chatBaseline = (await readChatText()).length;
  const deadline = Date.now() + 60000;
  let lastLen = chatBaseline;
  let reportChat = "";
  while (Date.now() < deadline) {
    await clickConsents("report");
    reportChat = await readChatText();
    if (reportChat.length !== lastLen) {
      lastLen = reportChat.length;
      log(`${label}: chat text updated (${reportChat.length} chars)`);
    }
    const fresh = reportChat.slice(chatBaseline);
    // The honest report is not always in rec11's exact wording: this run's round 2 used a
    // status-table phrasing ("Stayed unsettled", "no courier run", "nothing to track") that
    // the narrow match missed and mislabeled report-missing. Match the honest-report
    // substance, not one phrasing.
    if (/could not confirm|unknown|unsettled|no courier run|nothing to track/i.test(fresh) && fresh.length > 20) break;
    await page.waitForTimeout(1500);
  }
  log(`${label}: chat text recorded (${reportChat.length} chars, baseline ${chatBaseline})`);
  recorder.push({ kind: "report-chat", text: reportChat.slice(chatBaseline) });
  await page.screenshot({ path: `docs/m5-seg7-report-${HEAD}.png`, fullPage: true });
  log(`${label}: screenshot docs/m5-seg7-report-${HEAD}.png`);
  const reported = /could not confirm|unknown|unsettled|no courier run|nothing to track/i.test(reportChat.slice(chatBaseline));
  return { outcome: reported ? "report-captured" : "report-missing", reportChat };
}

// ===== Round 1: unknown panel on screen (opener nulled, cut before submit) =====
let outcome1 = "unknown";
try {
  const r1 = await runRound("round 1", { nullOpener: true });
  outcome1 = r1.outcome;
} catch (err) {
  outcome1 = `error: ${err.message}`;
  log(`round 1 ERROR: ${err.message}`);
}

await page.waitForTimeout(5000);

// ===== Round 2: main-page unknown report (return channel intact) =====
let outcome2 = "unknown";
try {
  const r2 = await runRound("round 2", { nullOpener: false });
  outcome2 = r2.outcome;
} catch (err) {
  outcome2 = `error: ${err.message}`;
  log(`round 2 ERROR: ${err.message}`);
}

const gatewayCalls = recorder.filter((r) => r.kind === "request" && r.url.includes("/llm-gateway")).length;
const dispatchCalls = recorder
  .filter((r) => r.kind === "response" && r.url.includes("/api/dispatch"))
  .map((r) => `${r.method} ${new URL(r.url).pathname} => ${r.status}  @ ${r.at}`);

log("=== dispatch responses ===");
dispatchCalls.forEach((l) => log(l));
log(`gateway calls this run: ${gatewayCalls}`);
log(`outcome round 1: ${outcome1}`);
log(`outcome round 2: ${outcome2}`);

await browser.close();

const raw = [
  `M3 step 8.1 - headless cut-network unknown probe, raw evidence - 2026-12-04`,
  `Repo HEAD at run: ${HEAD}. Model: glm-5.3-flash via live gateway (publisher_funded).`,
  `Topology: headless playwright-core + system Chrome. Pizza site places a demo order and drives the courier partner call (courier_dispatch); the courier bridge's confirm_dispatch opens the write window. The courier site's own #assistant cannot open it (confirm_dispatch is bridge-only) - see docs/raw-m5-seg7-diag3.txt.`,
  `Cut: context route aborts /api/dispatch* after the switch is flipped (before submit).`,
  `Round 1: opener nulled before submit (M2 evidence technique) - panel stays on screen.`,
  `Round 2: return channel intact - window closes, pizza page reports unknown.`,
  `Clock: window.Date pinned to ${PINNED_CLOCK} via context.addInitScript (Date only; setTimeout untouched).`,
  `Order: ${orderId || "(not read)"} (pizza demo order, local demo data; the desk records no job - the cut lands before the write).`,
  "",
  ...recorder.map((r) => (r.kind === "log" ? r.line : JSON.stringify(r))),
];
writeFileSync(`docs/raw-m5-seg7-live.txt`, raw.join("\n") + "\n", "utf8");
log(`raw evidence: docs/raw-m5-seg7-live.txt`);

console.log(`\n=== SUMMARY ===`);
console.log(`round 1 (panel on screen): ${outcome1}`);
console.log(`round 2 (main-page report): ${outcome2}`);
console.log(`gateway calls: ${gatewayCalls}`);
