// M5 shot 7 - unattended recording harness. Real clock, business-hours guard, no source change.
//
//   node tools/m5-seg7-rec.mjs --sample          ~10s readability sample, no model call, no order
//   node tools/m5-seg7-rec.mjs --auto            both rounds, fully driven, headless 1920x1080
//   node tools/m5-seg7-rec.mjs --auto --headed   only if headless frames prove unusable
//   node tools/m5-seg7-rec.mjs --auto --rounds 1 panel round only
//   node tools/m5-seg7-rec.mjs --dry             pre-flight only
//
// Everything is driven by the script: the consent card, the "Authorize this fee" review
// dialog, the write window's three fields and the submit click. Nobody is asked to do
// anything, and nothing waits on a human answer.
//
// Two rounds, for a reason read out of the source: dispatch-window.js finishUnknown() renders
// the panel and then immediately state.resolve(...)s, so with the return channel intact the
// popup closes at once and the panel cannot stay in frame. Round 1 nulls the popup's opener
// so the panel lingers; round 2 keeps the channel so the pizza page reports the unknown
// outcome in chat. Playwright records one video PER PAGE, so main / window1 / window2.
//
// Footage goes to F:/Conveyor/footage/<date>/ and is NOT committed. Only logs, key frames and
// the shot list go into the repo.
import { chromium } from "playwright-core";
import { writeFileSync, mkdirSync, copyFileSync, existsSync, statSync } from "node:fs";

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith("--") ? argv[at + 1] : fallback;
};
const DRY = argv.includes("--dry");
const SAMPLE = argv.includes("--sample");
const AUTO = argv.includes("--auto");
const HEADED = argv.includes("--headed");
const ROUNDS = Number(flag("rounds", "2"));
const START_ROUND = Number(flag("start", "1"));
const MAX_TRIES = Number(flag("tries", "3"));
const MODEL_OVERRIDE = flag("model", "");
const HEAD = process.env.EVIDENCE_HEAD || "unknown";
const PIZZA = "https://conveyor-pizza.pages.dev/";
const COURIER = "https://conveyor-courier.pages.dev";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
const FOOTAGE = flag("out", `F:/Conveyor/footage/${today}`);
const TAKES = `${FOOTAGE}/takes`;
const SCRATCH = ".local/m5-rec-video";
const PROGRESS = ".local/m5-seg7-progress.json";

for (const d of [FOOTAGE, TAKES, SCRATCH, "docs"]) mkdirSync(d, { recursive: true });

const recorder = [];
let quoteBaseline = 0;
const progress = { head: HEAD, phase: "starting", done: false, error: null, at: null };
const mark = (phase) => {
  progress.phase = phase;
  progress.at = new Date().toISOString();
  writeFileSync(PROGRESS, JSON.stringify(progress, null, 2));
};
const log = (...a) => {
  const line = `[${new Date().toISOString()}] ${a.join(" ")}`;
  console.log(line);
  recorder.push({ kind: "log", line });
};

/** Read the desk's job list outside the browser context, so it stays out of the wire log. */
async function jobCount() {
  try {
    const r = await fetch(`${COURIER}/api/jobs`);
    const b = await r.json();
    return Array.isArray(b.jobs) ? b.jobs.length : -1;
  } catch { return -1; }
}
const jobsBefore = await jobCount();

const browser = await chromium.launch({
  headless: !HEADED,
  executablePath: CHROME,
  args: ["--no-first-run", "--no-default-browser-check", "--disable-popup-blocking",
    "--window-size=1920,1080", "--hide-crash-restore-bubble", "--force-device-scale-factor=1"],
});
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
  acceptPopups: true,
  recordVideo: { dir: SCRATCH, size: { width: 1920, height: 1080 } },
});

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
context.on("requestfailed", (r) => {
  const url = r.url();
  if (!url.includes("/api/dispatch")) return;
  recorder.push({ kind: "requestfailed", url, failure: r.failure()?.errorText, at: new Date().toISOString() });
  log(`CUT aborted ${r.failure()?.errorText} ${url}`);
});

// The cut. Off while the window runs its own /api/dispatch/check, so the form is shown.
// Flipped only after all three fields hold text and before submit - the one workable point.
let networkCut = false;
await context.route("**/api/dispatch**", (route) => (networkCut ? route.abort("failed") : route.continue()));

const page = await context.newPage();
const videoStartAt = Date.now();
// Every popup is archived with the round it belongs to. Clearing this list between rounds
// would drop round 1's page and with it the only footage of the panel.
const allPopups = [];
let currentRound = "r0";
context.on("page", (p) => {
  if (p === page) return;
  allPopups.push({ page: p, round: currentRound, openedAt: Date.now() });
  p.on("pageerror", (err) => log(`[popup] PAGEERROR: ${err.message}`));
});
const livePopups = () => allPopups.filter((x) => x.round === currentRound);

await page.goto(PIZZA, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#ns-input", { timeout: 20000 });

/** Hold the frame so the content is actually readable in the footage. */
const dwell = async (ms = 3200) => { await page.waitForTimeout(ms); };

/** Bring the assistant into view and scroll the transcript to its newest line. */
async function chatInView(target = page) {
  await target.evaluate(() => {
    const sec = document.querySelector("#assistant");
    if (sec) sec.scrollIntoView({ block: "start" });
    const msgs = document.querySelector("#ns-msgs");
    if (msgs) msgs.scrollTop = msgs.scrollHeight;
  }).catch(() => {});
}

/** Type like a person: one key at a time, 60-90ms apart. Never an instant fill. */
async function typeInto(target, selector, text) {
  const loc = target.locator(selector);
  await loc.click();
  await loc.fill("");
  // A 370-character prompt at 75ms a key takes ~28s, which overruns Playwright's 30s
  // default action timeout. Human-paced typing must not be capped by that default.
  await loc.pressSequentially(text, { delay: 75, timeout: 0 });
}

// ---- Business hours, enforced in code. The clock is never pinned. ----
const hours = await page.evaluate(() => {
  const d = new Date();
  const mins = d.getHours() * 60 + d.getMinutes();
  return {
    local: d.toString(),
    hhmm: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
    weekday: d.getDay(),
    pizzaOpen: d.getDay() !== 1 && mins >= 12 * 60 && mins < 21 * 60,
    courierOpen: mins >= 10 * 60 && mins < 22 * 60,
  };
});
log(`real page clock: ${hours.local} (${hours.hhmm}) pizzaOpen=${hours.pizzaOpen} courierOpen=${hours.courierOpen}`);
log(`mode: ${HEADED ? "HEADED" : "HEADLESS"} 1920x1080, auto=${AUTO}, jobs before=${jobsBefore}`);

// ---- Model tier, read from the panel itself ----
await page.locator("summary", { hasText: "AI model settings" }).first().click();
await page.waitForTimeout(900);
const tier = await page.evaluate(() => {
  const s = [...document.querySelectorAll("summary")].find((e) => e.innerText.includes("AI model settings"));
  const d = s ? s.closest("details") : null;
  return { first: d ? d.innerText.split("\n").slice(0, 2).join(" | ") : "", funded: /paid for by this site, no key needed/i.test(d ? d.innerText : "") };
});
log(`model tier line: ${tier.first}`);
await page.screenshot({ path: `docs/m5-seg7-rec-${HEAD}-preflight.png` });
await page.locator("summary", { hasText: "AI model settings" }).first().click();
await page.waitForTimeout(400);

async function shutdown(code, note) {
  mark("closing");
  await context.close();
  await browser.close();
  progress.done = true;
  progress.error = note || null;
  writeFileSync(PROGRESS, JSON.stringify(progress, null, 2));
  if (code) process.exit(code);
}

if (!tier.funded) { log("ERROR: publisher_funded line missing"); await shutdown(1, "model tier line missing"); }

// ---- Sample: prove the headless frame is readable before spending any quota ----
if (SAMPLE) {
  await chatInView();
  await typeInto(page, "#ns-input", "Readability sample - not sent");
  await dwell(4000);
  await page.screenshot({ path: `docs/m5-seg7-rec-${HEAD}-sample.png` });
  await page.locator("#ns-input").fill("");
  await dwell(3000);
  const v = page.video();
  await context.close();
  await browser.close();
  const src = await v.path();
  const dest = `${FOOTAGE}/seg7-sample.webm`;
  copyFileSync(src, dest);
  log(`sample -> ${dest} (${statSync(dest).size} bytes)`);
  progress.done = true;
  progress.sample = dest;
  writeFileSync(PROGRESS, JSON.stringify(progress, null, 2));
  process.exit(0);
}

if (DRY) { log("dry run: no model call, no order"); await shutdown(hours.pizzaOpen && hours.courierOpen ? 0 : 2); }
if (!hours.pizzaOpen || !hours.courierOpen) {
  log(`ERROR: outside business hours at ${hours.hhmm}; the guard is not bypassed and the clock is not pinned`);
  await shutdown(2, "outside business hours");
}
if (!AUTO) { log("ERROR: this harness is unattended; pass --auto"); await shutdown(1, "--auto required"); }

if (MODEL_OVERRIDE) {
  await page.locator("summary", { hasText: "AI model settings" }).first().click();
  await page.waitForTimeout(500);
  await typeInto(page, "#ns-model", MODEL_OVERRIDE);
  await page.locator("#ns-apply").click().catch(() => {});
  await page.waitForTimeout(800);
  await page.locator("summary", { hasText: "AI model settings" }).first().click();
  log(`model override requested through the page UI: ${MODEL_OVERRIDE} (no redeploy, no source change)`);
}

// ---- The demo order, through the page's own form: deterministic, no model call ----
await page.locator('button[aria-label="Add Margherita to cart"]').click();
await page.waitForTimeout(500);
await typeInto(page, "#customer-name", "Sam Lee");
await page.selectOption("#fulfillment", "delivery");
// The zone dropdown is filled asynchronously from the courier's zone table the first
// time delivery is picked, so wait for the options before choosing the one the dispatch
// message names (North town = "north").
await page.waitForFunction(() => document.querySelector("#zone")?.options.length > 1, null, { timeout: 15000 }).catch(() => {});
await page.selectOption("#zone", "north").catch(() => {});
await typeInto(page, "#address", "12 Ropewalk, Marrow Point");
await page.locator("#place-order").click();
await page.waitForTimeout(1000);
const summaryText = await page.textContent("#order-summary");
const orderMatch = summaryText.match(/[A-Z]{2,}-\d{6}-\d+/);
const orderId = orderMatch ? orderMatch[0] : null;
log(`order placed: ${orderId} | "${summaryText.trim()}"`);
await page.locator("#order-summary").scrollIntoViewIfNeeded().catch(() => {});
await dwell(3400);

// ---- helpers ----
async function clickConsents(label) {
  for (const card of await page.$$(".ns-consent")) {
    let visible = false;
    try { visible = await card.isVisible(); } catch { continue; }
    if (!visible) continue;
    // The runtime's partner-consent card carries data-d="allow". The page's own cards
    // (9d0129d) do not: the quote consent's button reads "Ask for the price" and the
    // bring-your-own-key card's reads "Keep this site's model". Match those by text.
    // Never click "Use my own key" — recording runs on the site-paid default model.
    let allow = await card.$('button[data-d="allow"]');
    let kind = "partner-allow";
    if (!allow) {
      for (const b of await card.$$("button")) {
        const t = await b.evaluate((el) => el.textContent.trim()).catch(() => "");
        if (t === "Ask for the price") { allow = b; kind = "quote"; break; }
        if (t === "Keep this site's model") { allow = b; kind = "keep-site-model"; break; }
      }
    }
    if (!allow) continue;
    await chatInView();
    await dwell(3200); // the card must be readable in frame before it is accepted
    try { await allow.click({ timeout: 4000 }); } catch { try { await allow.evaluate((b) => b.click()); } catch { /* ignore */ } }
    log(`${label}: consent ${kind} clicked`);
    await page.waitForTimeout(1200);
  }
}

/** Confirm the page's own assistant-review dialog ("Authorize this fee"). Same shape as m3-live-dispatch.mjs. */
async function clickReviewDialogs(label) {
  let clicked = 0;
  for (const d of await page.$$("dialog.assistant-review")) {
    let open = false;
    try { open = await d.evaluate((el) => el.open); } catch { continue; }
    if (!open) continue;
    const confirm = await d.$("button:not(.assistant-decline)");
    if (!confirm) continue;
    await dwell(3200); // let the fee confirmation read in frame before it is accepted
    try { await confirm.click({ timeout: 5000 }); } catch { try { await confirm.evaluate((b) => b.click()); } catch { continue; } }
    clicked++;
    log(`${label}: confirmed assistant-review dialog`);
    await page.waitForTimeout(1200);
  }
  return clicked;
}

async function clickActionWindowOpen(label) {
  const btn = await page.$('button[data-d="open"]');
  if (!btn) return false;
  try {
    await btn.click({ timeout: 8000 }); // a real click: window.open needs user activation
    log(`${label}: action-window Open clicked`);
    return true;
  } catch (err) {
    log(`${label}: Open click blocked (${String(err.message).split("\n")[0]})`);
    return false;
  }
}
async function sendChat(text) {
  await chatInView();
  await typeInto(page, "#ns-input", text);
  await page.waitForTimeout(400);
  await page.click("#ns-send", { timeout: 10000 });
  log(`sent: "${text}"`);
}
const quoteRecorded = () => recorder.slice(quoteBaseline).some((r) => r.kind === "response" && r.url.includes("/api/quote") && r.status === 200);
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
async function driveUntilWindow(deadlineMs, label) {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    await clickConsents(label);
    await clickReviewDialogs(label);
    if (await clickActionWindowOpen(label)) return "window-opened";
    if (livePopups().some((x) => !x.page.isClosed())) return "popup-arrived";
    await page.waitForTimeout(1200);
  }
  return "stalled";
}
async function waitForPopup(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const x of livePopups()) {
      try { if (!x.page.isClosed() && x.page.url().includes("conveyor-courier.pages.dev")) return x.page; } catch { continue; }
    }
    await page.waitForTimeout(800);
  }
  return null;
}
async function probeQuote() {
  try {
    const r = await fetch(`${COURIER}/api/quote`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dropZone: "north", parcelSize: "small", itemCount: 1 }),
    });
    const b = await r.json();
    if (b && b.quoteId) { log(`quote probed from the desk: ${b.quoteId} (${b.feeCents} cents)`); return b; }
  } catch (err) { log(`quote probe failed: ${err.message}`); }
  return null;
}

const results = [];

/**
 * One round: quote, dispatch, fill, cut, submit.
 *
 * :param label: The round label.
 * :param nullOpener: Whether to cut the return channel so the panel stays in frame.
 * :return: A promise of the round's outcome record.
 */
async function runRound(label, { nullOpener }) {
  networkCut = false;
  quoteBaseline = recorder.length;
  for (const x of livePopups()) await x.page.close().catch(() => {});
  mark(`${label}-quote`);

  await sendChat(`Request a courier delivery quote for order ${orderId}: small bag parcel, drop zone North town, 1 item. Just request the quote.`);
  let drove = await driveForQuote(90000, label);
  if (!quoteRecorded()) {
    await sendChat("Request the courier quote now: small bag parcel, drop zone North town, 1 item.");
    drove = await driveForQuote(60000, label);
  }
  log(`${label} quote phase: ${drove}, recorded=${quoteRecorded()}`);
  await chatInView();
  await dwell(3400);

  // No peer-budget wait: the quote is the page's own read of the desk, not a partner call,
  // so the hand-over follows straight away (tools/judge-path-walk.mjs --peer-wait-ms 0,
  // ten of ten on the first message).
  const q = await probeQuote();
  const qId = q?.quoteId || ((await page.evaluate(() => document.querySelector("#ns-msgs").innerText)).match(/Q-[A-Za-z0-9-]+/) || [])[0] || null;
  const qFee = q?.feeCents ?? 450;
  log(`${label}: dispatch will name quote ${qId} at ${qFee} cents`);

  mark(`${label}-dispatch`);
  await sendChat(`Now complete the delivery hand-over for order ${orderId}. First call website_get_restaurant_state to read the current cart version, then call website_authorize_delivery with orderId=${orderId}, quoteId=${qId}, dropZone="north", parcelSize="small", itemCount=1, feeCents=${qFee} and that version. Then send the mandate's request to courier_dispatch verbatim. Do NOT request a new quote.`);
  const nudges = [
    `Send the mandate's dispatch request to courier_dispatch now for order ${orderId}, using quote ${qId}. Do not request a new quote.`,
    `Call courier_dispatch now with orderId=${orderId}, quoteId=${qId}, dropZone="north", parcelSize="small", itemCount=1, feeCents=${qFee}. No new quote is needed.`,
  ];
  let wp = null;
  for (let phase = 1; phase <= 3 && !wp; phase++) {
    drove = await driveUntilWindow(phase === 1 ? 120000 : 90000, label);
    log(`${label} dispatch phase ${phase}: ${drove}`);
    wp = await waitForPopup(8000);
    if (!wp && phase < 3) await sendChat(nudges[phase - 1]);
  }
  if (!wp) { log(`${label}: no write window`); return { label, outcome: "no-window" }; }

  await wp.waitForSelector("#write-customerName", { timeout: 30000 });
  log(`${label}: write window ready at ${wp.url()}`);
  await wp.waitForTimeout(1200);

  await typeInto(wp, "#write-customerName", "Sam Lee");
  await typeInto(wp, "#write-phone", "555-0142");
  await typeInto(wp, "#write-address", "12 Ropewalk, Marrow Point");
  log(`${label}: three fields typed key by key`);
  await wp.waitForTimeout(3400); // the filled form must read in frame before the cut

  if (nullOpener) {
    await wp.evaluate(() => { window.opener = null; });
    log(`${label}: opener nulled - return channel cut so the panel stays in frame`);
  }
  networkCut = true;
  const cutAt = new Date().toISOString();
  log(`${label}: NETWORK CUT ON at ${cutAt}`);
  mark(`${label}-submit`);
  await wp.locator('button[type="submit"]').click();
  log(`${label}: submitted with the desk's network cut`);

  if (nullOpener) {
    let panelSeen = false;
    let panelDom = "";
    let renderedAt = null;
    try {
      await wp.waitForFunction(() => document.body.innerText.includes("We could not confirm it"), null, { timeout: 90000 });
      panelSeen = true;
      renderedAt = new Date().toISOString();
      log(`${label}: UNKNOWN PANEL RENDERED at ${renderedAt} (video offset ${((Date.now() - videoStartAt) / 1000).toFixed(2)}s)`);
      mark(`${label}-panel`);
      for (let i = 1; i <= 3; i++) {
        await wp.screenshot({ path: `docs/m5-seg7-rec-${HEAD}-panel-${i}.png`, fullPage: true });
        log(`${label}: panel key frame ${i} at ${new Date().toISOString()}`);
        await wp.waitForTimeout(2000);
      }
      await wp.waitForTimeout(1500); // hold the panel well past the 2-second floor
      panelDom = await wp.evaluate(() => document.body.innerText);
      recorder.push({ kind: "panel-dom", label, text: panelDom });
      log(`${label}: panel held until ${new Date().toISOString()}`);
    } catch (err) {
      log(`${label}: panel wait failed: ${String(err.message).split("\n")[0]}`);
    } finally {
      await wp.close().catch(() => {});
    }
    return { label, outcome: panelSeen ? "panel-on-screen" : "panel-timeout", panelDom, renderedAt };
  }

  await wp.waitForEvent("close", { timeout: 90000 }).catch(() => {});
  log(`${label}: window closed, return channel intact`);
  mark(`${label}-report`);
  // The pizza agent still has to read the job back and write its answer. Waiting a fixed
  // 18s captured a transcript that ended at "Opened Conveyor Courier" - the report had not
  // been written yet, and a regex over the whole history then matched older text and passed
  // a round that had no report at all. Wait for the turn to end, then judge only the new tail.
  const chatBefore = await page.evaluate(() => document.querySelector("#ns-msgs").innerText);
  const reportDeadline = Date.now() + 150000;
  let turnDone = false;
  while (Date.now() < reportDeadline) {
    // Reading the job back is another cross-site call, so the runtime raises a FRESH consent
    // card after the window closes. If nothing accepts it the turn waits forever and no
    // report is ever written - keep driving consents and reviews until the turn ends.
    await clickConsents(`${label}-report`);
    await clickReviewDialogs(`${label}-report`);
    await page.waitForTimeout(2000);
    const busy = await page.evaluate(() => {
      const b = document.querySelector("#ns-newchat");
      return b ? b.disabled : false;
    }).catch(() => true);
    if (!busy) { turnDone = true; break; }
  }
  log(`${label}: pizza turn finished=${turnDone}`);
  await chatInView();
  await dwell(4000);
  const chat = await page.evaluate(() => document.querySelector("#ns-msgs").innerText);
  const tail = chat.startsWith(chatBefore) ? chat.slice(chatBefore.length) : chat;
  recorder.push({ kind: "chat", label, text: chat });
  recorder.push({ kind: "report-tail", label, text: tail });
  await page.screenshot({ path: `docs/m5-seg7-rec-${HEAD}-report.png`, fullPage: true });
  // Wording-tolerant, and applied ONLY to what the agent wrote after the window closed.
  const honest = /nothing was accepted|stay(ed)? unsettled|no job|could not|unknown|did not settle|not confirm|may or may not/i.test(tail);
  log(`${label}: report tail ${tail.length} chars, honest match=${honest} at ${new Date().toISOString()} (video offset ${((Date.now() - videoStartAt) / 1000).toFixed(2)}s)`);
  await dwell(4000);
  return { label, outcome: honest && tail.trim().length > 40 ? "report-captured" : "report-missing", chatTail: tail.slice(-1400) };
}

try {
  for (let r = START_ROUND; r <= ROUNDS; r++) {
    currentRound = `r${r}`;
    const label = `round${r}`;
    let outcome = null;
    for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
      outcome = await runRound(label, { nullOpener: r === 1 });
      outcome.attempt = attempt;
      log(`${label} attempt ${attempt} outcome: ${outcome.outcome}`);
      const good = r === 1 ? outcome.outcome === "panel-on-screen" : outcome.outcome === "report-captured";
      if (good) break;
      if (attempt < MAX_TRIES) {
        log(`${label}: retaking (attempt ${attempt + 1} of ${MAX_TRIES})`);
        await page.click("#ns-newchat").catch(() => {});
        await page.waitForTimeout(2000);
      }
    }
    results.push(outcome);
    if (r < ROUNDS) {
      await page.click("#ns-newchat").catch(() => {});
      await page.waitForTimeout(2000);
    }
  }
} catch (err) {
  progress.error = String((err && err.message) || err);
  log(`FATAL: ${progress.error}`);
}

const jobsAfter = await jobCount();
log(`jobs before=${jobsBefore} after=${jobsAfter} (shot 7 must not record a job)`);

mark("closing");
await context.close();
await browser.close();

// Video files only exist once the context has closed. One file per page.
const videos = [];
const mainSrc = await page.video()?.path().catch(() => null);
if (mainSrc && existsSync(mainSrc)) {
  const dest = `${FOOTAGE}/seg7-main.webm`;
  copyFileSync(mainSrc, dest);
  videos.push({ role: "main", file: dest, bytes: statSync(dest).size, startedAt: new Date(videoStartAt).toISOString() });
}
for (const x of allPopups) {
  const src = await x.page.video()?.path().catch(() => null);
  if (!src || !existsSync(src)) { log(`no video for ${x.round} popup`); continue; }
  const n = x.round.replace("r", "");
  const dest = `${FOOTAGE}/seg7-window${n}.webm`;
  if (existsSync(dest)) {
    const take = `${TAKES}/seg7-window${n}-take${videos.filter((v) => v.role.startsWith("window")).length + 1}.webm`;
    copyFileSync(src, take);
    videos.push({ role: `window${n}-retake`, file: take, bytes: statSync(take).size, startedAt: new Date(x.openedAt).toISOString() });
  } else {
    copyFileSync(src, dest);
    videos.push({ role: `window${n}`, file: dest, bytes: statSync(dest).size, startedAt: new Date(x.openedAt).toISOString() });
  }
}
for (const v of videos) log(`video ${v.role} -> ${v.file} (${v.bytes} bytes)`);

const gatewayCalls = recorder.filter((r) => r.kind === "request" && r.url.includes("/llm-gateway/chat/completions")).length;
const gatewayOk = recorder.filter((r) => r.kind === "response" && r.url.includes("/llm-gateway/chat/completions") && r.status === 200).length;
const cutFailures = recorder.filter((r) => r.kind === "requestfailed").length;

const lines = [
  `M5 shot 7 - unattended ${HEADED ? "HEADED" : "HEADLESS"} recording, real clock - ${new Date().toISOString()}`,
  `git HEAD ${HEAD}. Harness tools/m5-seg7-rec.mjs --auto. Live sites only, no local ports, no source change, no redeploy.`,
  `Clock NOT pinned: ${hours.local}. pizzaOpen=${hours.pizzaOpen} courierOpen=${hours.courierOpen}.`,
  `Model tier line: ${tier.first}${MODEL_OVERRIDE ? ` | UI override requested: ${MODEL_OVERRIDE}` : " | site default, no override"}`,
  `Every action driven by the script: consent Allow, the Authorize this fee review dialog, the three fields (key by key, 75ms), and the submit click. No human waits.`,
  `Round 1 nulls the popup's opener to cut ONLY the return channel, so the rendered panel stays in frame. The three-outcome logic is untouched.`,
  `Video clock origin (main page): ${new Date(videoStartAt).toISOString()}`,
  ``,
  `=== outcomes ===`,
  ...results.map((r) => `${r.label}: ${r.outcome} (attempt ${r.attempt})${r.renderedAt ? ` panel rendered ${r.renderedAt}` : ""}`),
  ``,
  `=== jobs ===`,
  `before ${jobsBefore}, after ${jobsAfter} - shot 7 records no job`,
  ``,
  `=== counts ===`,
  `gateway requests ${gatewayCalls}, 200 responses ${gatewayOk}, aborted /api/dispatch* ${cutFailures}`,
  ``,
  `=== footage (not committed) ===`,
  ...videos.map((v) => `${v.role}: ${v.file} (${v.bytes} bytes, page opened ${v.startedAt})`),
  ``,
  `=== wire and phase log ===`,
  ...recorder.map((r) => (r.kind === "log" ? r.line : JSON.stringify(r))),
];
writeFileSync(`docs/raw-m5-seg7-rec-${HEAD}.txt`, lines.join("\n"));
progress.done = true;
progress.results = results;
progress.videos = videos;
progress.counts = { gatewayCalls, gatewayOk, cutFailures, jobsBefore, jobsAfter };
writeFileSync(PROGRESS, JSON.stringify(progress, null, 2));
console.log(`done. evidence: docs/raw-m5-seg7-rec-${HEAD}.txt`);