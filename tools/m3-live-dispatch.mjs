// M3 step 7.1 - live dispatch 201 capture (v2).
//
// Dependencies: playwright-core (not the full playwright package) driving the system
// Chrome at CHROME below. Install with: npm install playwright-core
// (no browser download is needed; the executablePath below points at the installed
// Chrome, so this script never fetches a bundled Chromium).
// The order is placed deterministically through the page's own checkout UI (verified
// live by the main agent: DEMO-1796169849032). The model is then given that order number
// and drives only the cross-site dispatch leg - the actual M3 gate. Visitor actions
// (consent, window open, typing, submit) are driven by Playwright, per docs/evidence-rules.md.
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";

const HEAD = process.env.EVIDENCE_HEAD || "unknown";
const MODEL = process.env.EVIDENCE_MODEL || "glm-5.3-flash";
const PIZZA = "https://conveyor-pizza.pages.dev/";
const COURIER = "https://conveyor-courier.pages.dev";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

const recorder = [];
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

// Wire recorder: every request/response to either site. Capture the request body for
// dispatch-related calls and the quote response body, so we can name the exact quote in
// the dispatch prompt and see what the courier bridge received.
const dispatchBodies = [];
let quoteResult = null;
for (const evt of ["request", "response"]) {
  context.on(evt, (r) => {
    const url = r.url();
    if (url.includes("conveyor-courier.pages.dev") || url.includes("conveyor-pizza.pages.dev")) {
      const entry = { kind: evt, ...(evt === "response" ? { status: r.status(), method: r.request().method() } : { method: r.method() }), url, at: new Date().toISOString() };
      if (evt === "request" && url.includes("/api/dispatch")) {
        try { entry.postData = r.postData(); dispatchBodies.push(entry); } catch { /* ignore */ }
      }
      if (evt === "response" && url.includes("/api/quote") && r.status() === 200) {
        // Take the text and parse it: the body may not survive a direct json() read.
        r.text().then((text) => { try { const body = JSON.parse(text); if (body && typeof body === "object") quoteResult = body; } catch { /* ignore */ } }).catch(() => {});
      }
      recorder.push(entry);
    }
  });
}

const page = await context.newPage();
const popups = [];
context.on("page", (p) => {
  if (p === page) return;
  popups.push(p);
  // Capture what the courier bridge logs, to diagnose why the write window closes.
  p.on("console", (msg) => log(`[popup:${new URL(p.url()).hostname}] ${msg.type()}: ${msg.text()}`));
  p.on("pageerror", (err) => log(`[popup:${new URL(p.url()).hostname}] PAGEERROR: ${err.message}`));
});

await page.goto(PIZZA, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#ns-input", { timeout: 20000 });
await page.evaluate(({ head, model }) => console.log(`Conveyor evidence run rec20 | git HEAD ${head} | model ${model} via live gateway (publisher_funded)`), { head: HEAD, model: MODEL });
log("pizza site loaded");

// ---- Phase 0: place the order deterministically through the page UI ----
// Add one Margherita to the cart.
await page.click('button[aria-label="Add Margherita to cart"]');
log("added Margherita to cart");
await page.waitForTimeout(400);
// Fill the checkout form: name + delivery (courier needs a delivery order, not pickup).
await page.fill("#customer-name", "Sam Lee");
await page.selectOption("#fulfillment", "delivery");
await page.fill("#address", "12 Ropewalk, Marrow Point");
log("filled checkout: Sam Lee, delivery, 12 Ropewalk");
// Submit the demo order.
await page.click("#place-order");
await page.waitForTimeout(800);
const summaryText = await page.textContent("#order-summary");
const orderMatch = summaryText.match(/[A-Z]{2,}-\d{6}-\d+/);
const orderId = orderMatch ? orderMatch[0] : null;
log(`order placed, summary: "${summaryText.trim()}"`);
if (!orderId) {
  log("ERROR: could not read order id from confirmation");
} else {
  log(`order id: ${orderId}`);
}

async function sendChat(text) {
  await page.fill("#ns-input", text);
  await page.click("#ns-send");
  log(`sent: "${text}"`);
}

async function clickConsents(label) {
  const cards = await page.$$(".ns-consent");
  let clicked = 0;
  for (const card of cards) {
    const allow = await card.$('button[data-d="allow"]');
    if (allow) {
      await allow.click();
      clicked++;
      log(`${label}: clicked consent Allow`);
      await page.waitForTimeout(1500);
    }
  }
  return clicked;
}

// Confirm the page's own assistant-review dialog (e.g. "Authorize this fee" for the
// delivery hand-off). The decline button carries .assistant-decline; confirm is the other.
async function clickReviewDialogs(label) {
  const dialogs = await page.$$("dialog.assistant-review");
  let clicked = 0;
  for (const d of dialogs) {
    // isOpen() is unavailable in this playwright-core version; use visibility instead.
    let visible = false;
    try { visible = await d.isVisible(); } catch { continue; }
    if (!visible) continue;
    const confirm = await d.$("button:not(.assistant-decline)");
    if (confirm) {
      try { await confirm.click({ timeout: 5000 }); } catch { continue; }
      clicked++;
      log(`${label}: confirmed assistant-review dialog`);
      await page.waitForTimeout(1500);
    }
  }
  return clicked;
}

async function clickActionWindowOpen(label) {
  const openBtn = await page.$('button[data-d="open"]');
  if (openBtn) {
    await openBtn.click();
    log(`${label}: clicked action-window Open`);
    return true;
  }
  return false;
}

// window.open() is async: the courier popup fires context 'page' a moment after the
// Open click. Poll until a live courier popup registers so the write-window fill doesn't
// race it. Skip popups that already closed (a rejected dispatch closes its window).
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

// The runtime allows only ONE call to a given peer per 90-second composition, so the
// quote and the dispatch must run in separate messages. Wait until the quote POST has
// been recorded before sending the dispatch message.
function quoteRecorded() {
  return recorder.some((r) => r.kind === "response" && r.url.includes("/api/quote") && r.status === 200);
}
async function waitForQuote(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (quoteRecorded()) return true;
    await page.waitForTimeout(1000);
  }
  return quoteRecorded();
}

// Read the chat transcript and pull the quote reference out of it. The quote response
// body is not reliably readable from the wire recorder, but the model's own reply names
// the quote id, so we read it back from the rendered chat.
async function readChatText() {
  return await page.evaluate(() => {
    const el = document.querySelector("#ns-msgs");
    return el ? el.innerText : "";
  });
}
function extractQuoteId(text) {
  const m = text.match(/Q-[A-Za-z0-9-]+/);
  return m ? m[0] : null;
}

async function driveUntilWindowOrStall(deadlineMs) {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    await clickConsents("drive");
    await clickReviewDialogs("drive");
    if (await clickActionWindowOpen("drive")) return "window-opened";
    if (popups.length > 0) return "popup-arrived";
    await page.waitForTimeout(1500);
  }
  return "stalled";
}

// Phase A driver: click consents and confirm dialogs until the quote POST is recorded.
// No action-window is expected here; the quote is the only courier call in this message.
async function driveForQuote(deadlineMs) {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    await clickConsents("quote");
    await clickReviewDialogs("quote");
    if (quoteRecorded()) return "quote-done";
    await page.waitForTimeout(1500);
  }
  return quoteRecorded() ? "quote-done" : "stalled";
}

async function fillWriteWindow(p, label) {
  await p.waitForSelector("#write-customerName", { timeout: 30000 });
  log(`${label}: write window ready, typing details`);
  await p.fill("#write-customerName", "Sam Lee");
  await p.fill("#write-phone", "555-0142");
  await p.fill("#write-address", "12 Ropewalk, Marrow Point");
  await p.click('button[type="submit"]');
  log(`${label}: submitted the parcel`);
}

let outcome = "unknown";
// Scope the quote reference outside the try block: the raw evidence written after the
// try/catch reports which source supplied it.
let qId = null;
let qFeeCents = 450;
let quoteSource = "none";
try {
  // Phase A (message 1): request the courier quote ONLY. The runtime allows one call to
  // a peer per 90-second composition (maxCallsPerPeer=1), so the quote and the dispatch
  // must run in separate messages. Keep this message to a single courier call.
  await sendChat(`Request a courier delivery quote for order ${orderId || "this order"}: small bag parcel, drop zone North town, 1 item. Just request the quote.`);
  let drove = await driveForQuote(90000);
  log(`quote phase result: ${drove}`);
  if (!quoteRecorded()) {
    await sendChat(`Request the courier quote now: small bag parcel, drop zone North town, 1 item.`);
    drove = await driveForQuote(60000);
    log(`quote phase 2 result: ${drove}`);
  }
  await waitForQuote(10000);
  log(`quote recorded: ${quoteRecorded()}`);
  const quoteRecordedAt = Date.now();

  // The runtime allows ONE call to a given peer per 90-second composition, and a new
  // composition starts only with the next user message. The quote in Phase A consumed
  // this composition's courier quota, so the dispatch call in Phase B is refused while
  // the window is still open. Wait out the window before sending the hand-over message.
  const budgetWait = 95000 - (Date.now() - quoteRecordedAt);
  if (budgetWait > 0) {
    log(`waiting ${budgetWait}ms for the peer budget window to expire`);
    await page.waitForTimeout(budgetWait);
  }

  // The dispatch prompt must name a quote the desk is actually holding. The desk's own
  // /api/quote endpoint is the AUTHORITATIVE source: probe it with the same run and use
  // the quote it returns. The chat transcript is only a fallback for when the probe
  // fails (the model's reply may or may not name the id). Whichever source supplied the
  // id is logged here and recorded in the raw evidence.
  try {
    const probe = await context.request.post(`${COURIER}/api/quote`, {
      data: { dropZone: "north", parcelSize: "small", itemCount: 1 },
    });
    const body = await probe.json();
    if (body && body.quoteId) {
      qId = body.quoteId;
      qFeeCents = body.feeCents;
      quoteSource = "desk-probe";
      log(`quote probed from the desk: ${qId} (fee ${qFeeCents} cents)`);
    } else {
      log(`ERROR: desk probe returned no quoteId (probe status ${probe.status()})`);
    }
  } catch (err) {
    log(`ERROR: quote probe failed: ${err.message}`);
  }
  if (!qId) {
    // Fallback only: the chat transcript. Record that this weaker source was used.
    qId = extractQuoteId(await readChatText()) || quoteResult?.quoteId;
    if (qId) {
      quoteSource = "chat-fallback";
      log(`quote id recovered from the chat transcript: ${qId} (source: chat-fallback)`);
    }
  }
  log(`quote id for dispatch: ${qId || "(none)"} (source: ${quoteSource})`);

  // Phase B (message 2): complete the hand-over. The pizza agent's own flow is: read the
  // current cart version, bind the fee with website_authorize_delivery to get a mandate,
  // then send the mandate's request to courier_dispatch verbatim. courier_dispatch is the
  // partner tool (one courier call this composition); website_* calls are local. Name the
  // exact quote so the model does not re-request one.
  await sendChat(`Now complete the delivery hand-over for order ${orderId}. First call website_get_restaurant_state to read the current cart version, then call website_authorize_delivery with orderId=${orderId}, quoteId=${qId}, dropZone="north", parcelSize="small", itemCount=1, feeCents=${qFeeCents} and that version. Then send the mandate's request to courier_dispatch verbatim to dispatch the run. Do NOT request a new quote.`);
  drove = await driveUntilWindowOrStall(90000);
  log(`dispatch phase result: ${drove}`);
  let wp = await waitForPopup(10000);
  if (!wp) {
    await sendChat(`Send the mandate's dispatch request to courier_dispatch now for order ${orderId}, using quote ${qId}. Do not request a new quote.`);
    drove = await driveUntilWindowOrStall(90000);
    log(`dispatch phase 2 result: ${drove}`);
    wp = await waitForPopup(10000);
  }

  if (wp) {
    await wp.waitForLoadState("domcontentloaded", { timeout: 20000 }).catch(() => {});
    log(`write window popup at: ${wp.url()}`);
    try {
      await fillWriteWindow(wp, "write-window");
      outcome = "dispatch-submitted";
    } catch (err) {
      // A refused check (e.g. a fee or zone that does not match the quote) closes the
      // window at once, before the visitor details can be typed. Record it as its own
      // outcome instead of failing the run with a selector timeout.
      log(`ERROR: the write window closed before it could be filled: ${err.message}`);
      outcome = "window-closed";
    }
  } else {
    outcome = "no-window";
  }
} catch (err) {
  outcome = `error: ${err.message}`;
  log(`ERROR: ${err.message}`);
}

await page.waitForTimeout(8000);
await clickConsents("settle");

const chatText = await page.evaluate(() => {
  const el = document.querySelector("#ns-msgs");
  return el ? el.innerText : "";
});

const dispatchLines = recorder
  .filter((r) => r.kind === "response" && r.url.includes("/api/dispatch"))
  .map((r) => `${r.method} ${r.url} => ${r.status}  @ ${r.at}`);
const allResponses = recorder
  .filter((r) => r.kind === "response")
  .map((r) => `${r.method} ${new URL(r.url).pathname} => ${r.status}  @ ${r.at}`);

log("=== dispatch responses ===");
dispatchLines.forEach((l) => log(l));

await page.screenshot({ path: `docs/m3-live-dispatch-${HEAD}.png`, fullPage: true });
log(`screenshot: docs/m3-live-dispatch-${HEAD}.png`);

const raw = [
  `M3 step 7.1 - live dispatch 201 capture (v2), raw evidence - 2026-12-04`,
  `Repo HEAD at run: ${HEAD}. Model: ${MODEL} via live gateway (publisher_funded).`,
  `Browser: Playwright + system Chrome, headless. Order placed via the page checkout UI (DEMO-...); model drove the cross-site dispatch leg.`,
  `Visitor actions (consent, window open, typing, submit) driven by Playwright.`,
  `Order id: ${orderId || "(not read)"}. Outcome: ${outcome}`,
  `Quote for dispatch: ${qId || "(none)"} | fee: ${qFeeCents} cents | source: ${quoteSource}`,
  "",
  "=== dispatch responses (recorder) ===",
  ...dispatchLines,
  "",
  "=== all desk/gateway responses (path only) ===",
  ...allResponses,
  "",
  "=== dispatch request bodies (what the courier bridge received) ===",
  ...dispatchBodies.map((b) => `${b.method} ${b.url} @ ${b.at}\n  postData: ${b.postData || "(none)"}`),
  "",
  `=== quote result (captured from /api/quote) ===`,
  JSON.stringify(quoteResult, null, 2),
  "",
  "=== chat transcript (verbatim, tail) ===",
  chatText.slice(-3000),
  "",
];
writeFileSync("docs/raw-m3-dispatch-live.txt", raw.join("\n"));
log(`raw log: docs/raw-m3-dispatch-live.txt`);

await browser.close();
const got201 = dispatchLines.some((l) => l.includes("=> 201"));
log(`DONE outcome=${outcome} got201=${got201}`);
process.exit(outcome === "dispatch-submitted" && got201 ? 0 : 1);
