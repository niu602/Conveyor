// M5 shot 7 - HEADED recording harness, real clock, human in the loop.
//
// Difference from tools/m5-seg7-probe.mjs (the 8.1 headless evidence probe), and why this
// file exists instead of a flag on that one:
//   * headed + recordVideo, so the deliverable is a video segment, not stills;
//   * NO clock pinning. The runbook's pre-flight item 4 requires recording inside business
//     hours, so this harness REFUSES to start outside them rather than faking the time;
//   * the two actions the runbook reserves for a person are NOT driven here: the
//     "Authorize this fee" review dialog and the write window's three fields + submit.
//     The harness waits for the human and says so; it never clicks or types them.
//
// Two rounds, for a reason found in the source: dispatch-window.js finishUnknown() renders
// the panel and then immediately state.resolve(...)s, so with the return channel intact the
// popup closes at once and the panel cannot stay in frame. Round 1 nulls the popup's opener
// (the M2 evidence technique) so the panel lingers; round 2 keeps it so the pizza page
// reports the unknown outcome in chat. Playwright records one video PER PAGE, so the window
// and the main page are separate files either way - the edit joins them.
//
//   node tools/m5-seg7-rec.mjs --dry            pre-flight only: no model call, no order
//   node tools/m5-seg7-rec.mjs                  both rounds, human fills and clicks
//   node tools/m5-seg7-rec.mjs --rounds 1       panel round only
//
// The human is told what to do through .local/m5-rec-state.json (polled by the agent) and
// through the console. Nothing is written into the page, so nothing artificial is in frame.
import { chromium } from "playwright-core";
import { writeFileSync, mkdirSync, copyFileSync, existsSync } from "node:fs";

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] ? argv[at + 1] : fallback;
};
const DRY = argv.includes("--dry");
const ROUNDS = Number(flag("rounds", "2"));
const HEAD = process.env.EVIDENCE_HEAD || "unknown";
const PIZZA = "https://conveyor-pizza.pages.dev/";
const COURIER = "https://conveyor-courier.pages.dev";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const VIDEO_DIR = ".local/m5-rec-video";
const STATE_FILE = ".local/m5-rec-state.json";

mkdirSync(VIDEO_DIR, { recursive: true });
mkdirSync("docs", { recursive: true });

const recorder = [];
let quoteBaseline = 0;
const state = { head: HEAD, phase: "starting", ask: null, round: 0, done: false, error: null, at: null };

/**
 * Publish what the harness is waiting for, so the agent can relay it to the person.
 *
 * :param phase: The current phase name.
 * :param ask: What the person must do now, or null.
 * :return: Nothing.
 */
function publish(phase, ask) {
  state.phase = phase;
  state.ask = ask || null;
  state.at = new Date().toISOString();
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(`[${state.at}] PHASE ${phase}${ask ? ` | ASK: ${ask}` : ""}`);
}

const log = (...a) => {
  const line = `[${new Date().toISOString()}] ${a.join(" ")}`;
  console.log(line);
  recorder.push({ kind: "log", line });
};

const browser = await chromium.launch({
  headless: false,
  executablePath: CHROME,
  args: [
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-popup-blocking",
    "--window-position=0,0",
    "--window-size=1920,1080",
    "--hide-crash-restore-bubble",
  ],
});
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  acceptPopups: true,
  recordVideo: { dir: VIDEO_DIR, size: { width: 1920, height: 1080 } },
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
});

// The cut. Before the switch is on, requests pass, so the window's own /api/dispatch/check
// succeeds and the form is shown. The switch is flipped only after the person has filled
// all three fields and before they submit - the one workable cut point.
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
  p.on("pageerror", (err) => log(`[popup] PAGEERROR: ${err.message}`));
});

await page.goto(PIZZA, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#ns-input", { timeout: 20000 });
await page.bringToFront();

// ---- Pre-flight item 4, enforced in code: real business hours, no pinned clock ----
const hours = await page.evaluate(() => {
  const d = new Date();
  const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const mins = d.getHours() * 60 + d.getMinutes();
  return {
    local: d.toString(),
    hhmm,
    weekday: d.getDay(),
    pizzaOpen: d.getDay() !== 1 && mins >= 12 * 60 && mins < 21 * 60,
    courierOpen: mins >= 10 * 60 && mins < 22 * 60,
  };
});
log(`real page clock: ${hours.local} (${hours.hhmm}), pizzaOpen=${hours.pizzaOpen}, courierOpen=${hours.courierOpen}`);

// ---- Pre-flight item 7: the model tier line, read from the panel itself ----
await page.locator("summary", { hasText: "AI model settings" }).first().click();
await page.waitForTimeout(900);
const tier = await page.evaluate(() => {
  const s = [...document.querySelectorAll("summary")].find((e) => e.innerText.includes("AI model settings"));
  const d = s ? s.closest("details") : null;
  const first = d ? d.innerText.split("\n").slice(0, 2).join(" | ") : "";
  return { first, funded: /paid for by this site, no key needed/i.test(d ? d.innerText : "") };
});
log(`model tier line: ${tier.first}`);
await page.screenshot({ path: `docs/m5-seg7-rec-${HEAD}-preflight.png` });
await page.locator("summary", { hasText: "AI model settings" }).first().click();
await page.waitForTimeout(400);

if (!tier.funded) {
  publish("aborted", null);
  state.error = "publisher_funded line missing - pre-flight item 7 failed";
  state.done = true;
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  log(`ERROR: ${state.error}`);
  await context.close();
  await browser.close();
  process.exit(1);
}

if (DRY) {
  publish("dry-done", null);
  state.done = true;
  state.hours = hours;
  state.tier = tier;
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  log("dry run: no model call, no order placed");
  await context.close();
  await browser.close();
  process.exit(hours.pizzaOpen && hours.courierOpen ? 0 : 2);
}

if (!hours.pizzaOpen || !hours.courierOpen) {
  state.error = `outside business hours: pizzaOpen=${hours.pizzaOpen} courierOpen=${hours.courierOpen} at ${hours.hhmm}`;
  state.done = true;
  publish("aborted", null);
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  log(`ERROR: ${state.error}. The runbook requires recording inside business hours; this harness does not pin the clock.`);
  await context.close();
  await browser.close();
  process.exit(2);
}

// ---- Phase 0: the demo order, through the page's own form (no model call) ----
await page.click('button[aria-label="Add Margherita to cart"]');
await page.waitForTimeout(400);
await page.fill("#customer-name", "Sam Lee");
await page.selectOption("#fulfillment", "delivery");
await page.fill("#address", "12 Ropewalk, Marrow Point");
await page.click("#place-order");
await page.waitForTimeout(900);
const summaryText = await page.textContent("#order-summary");
const orderId = (summaryText.match(/DEMO-\d+/) || [])[0] || null;
log(`order placed: ${orderId} | "${summaryText.trim()}"`);
if (!orderId) log("ERROR: no order id in the confirmation");

// ---- helpers ----
async function clickConsents(label) {
  for (const card of await page.$$(".ns-consent")) {
    let visible = false;
    try { visible = await card.isVisible(); } catch { continue; }
    if (!visible) continue;
    const allow = await card.$('button[data-d="allow"]');
    if (!allow) continue;
    try { await allow.click({ timeout: 4000 }); } catch { try { await allow.evaluate((b) => b.click()); } catch { /* ignore */ } }
    log(`${label}: clicked consent Allow`);
    await page.waitForTimeout(1200);
  }
}

/**
 * Wait for the PERSON to confirm an assistant-review dialog. Never clicks it.
 *
 * :param label: The round label, for the log.
 * :param timeoutMs: How long to wait for the person.
 * :return: A promise of true when a dialog was seen and then closed by the person.
 */
async function waitForHumanReview(label, timeoutMs) {
  const isOpen = () => page.evaluate(() => [...document.querySelectorAll("dialog.assistant-review")].some((d) => d.open));
  // Nothing open right now: return at once. The drive loop calls this every ~1.2s, so a
  // dialog that appears later is still caught. Blocking here for the full timeout when no
  // dialog exists would stall every drive iteration for a minute.
  if (!(await isOpen())) return false;
  publish(`${label}-authorize`, "请在披萨站页面亲手点 Authorize this fee（脚本不会代点）");
  log(`${label}: review dialog open, waiting for the person`);
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (!(await isOpen())) {
      log(`${label}: review dialog confirmed by the person`);
      publish(`${label}-authorized`, null);
      return true;
    }
    await page.waitForTimeout(700);
  }
  log(`${label}: review dialog still open after ${timeoutMs}ms`);
  return false;
}

async function clickActionWindowOpen(label) {
  const btn = await page.$('button[data-d="open"]');
  if (!btn) return false;
  try {
    await btn.click({ timeout: 8000 });
    log(`${label}: clicked action-window Open (real click, for user activation)`);
    return true;
  } catch (err) {
    log(`${label}: Open click blocked (${String(err.message).split("\n")[0]})`);
    return false;
  }
}
async function sendChat(text) {
  await page.fill("#ns-input", text);
  await page.click("#ns-send", { timeout: 10000 });
  log(`sent: "${text}"`);
}
function quoteRecorded() {
  return recorder.slice(quoteBaseline).some((r) => r.kind === "response" && r.url.includes("/api/quote") && r.status === 200);
}
async function driveForQuote(deadlineMs, label) {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    await clickConsents(label);
    if (quoteRecorded()) return "quote-done";
    await page.waitForTimeout(1500);
  }
  return quoteRecorded() ? "quote-done" : "stalled";
}
async function driveUntilWindow(deadlineMs, label) {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    await clickConsents(label);
    // The review dialog is the person's; wait for it rather than clicking it.
    await waitForHumanReview(label, 60000);
    if (await clickActionWindowOpen(label)) return "window-opened";
    if (popups.some((p) => !p.isClosed())) return "popup-arrived";
    await page.waitForTimeout(1200);
  }
  return "stalled";
}
async function waitForPopup(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const p of popups) {
      try { if (!p.isClosed() && p.url().includes("conveyor-courier.pages.dev")) return p; } catch { continue; }
    }
    await page.waitForTimeout(800);
  }
  return null;
}
async function probeQuote() {
  try {
    const r = await fetch(`${COURIER}/api/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dropZone: "north", parcelSize: "small", itemCount: 1 }),
    });
    const b = await r.json();
    if (b && b.quoteId) { log(`quote probed from the desk: ${b.quoteId} (${b.feeCents} cents)`); return b; }
  } catch (err) { log(`quote probe failed: ${err.message}`); }
  return null;
}

/**
 * Wait for the person to fill all three fields, then arm the cut. Never types them.
 *
 * :param wp: The write-window page.
 * :param label: The round label.
 * :param timeoutMs: How long to wait for the person.
 * :return: A promise of true when all three fields hold text.
 */
async function waitForHumanFields(wp, label, timeoutMs) {
  const end = Date.now() + timeoutMs;
  publish(`${label}-fill`, "请在跑腿站写窗口亲手填 Sam Lee / 555-0142 / 12 Ropewalk，填完先别提交，脚本会自动掐网");
  while (Date.now() < end) {
    let filled = false;
    try {
      filled = await wp.evaluate(() => ["#write-customerName", "#write-phone", "#write-address"]
        .every((sel) => (document.querySelector(sel) || {}).value && document.querySelector(sel).value.trim().length > 0));
    } catch { return false; }
    if (filled) { log(`${label}: all three fields filled by the person`); return true; }
    await wp.waitForTimeout(600);
  }
  return false;
}

const results = [];

/**
 * One round: quote, wait out the peer budget, dispatch, human fills, cut, human submits.
 *
 * :param label: The round label.
 * :param nullOpener: Whether to cut the return channel so the panel stays in frame.
 * :return: A promise of the round's outcome record.
 */
async function runRound(label, { nullOpener }) {
  networkCut = false;
  quoteBaseline = recorder.length;
  for (const p of [...popups]) await p.close().catch(() => {});
  popups.length = 0;
  state.round = label;
  publish(`${label}-quote`, null);

  await sendChat(`Request a courier delivery quote for order ${orderId}: small bag parcel, drop zone North town, 1 item. Just request the quote.`);
  let drove = await driveForQuote(90000, label);
  if (!quoteRecorded()) {
    await sendChat("Request the courier quote now: small bag parcel, drop zone North town, 1 item.");
    drove = await driveForQuote(60000, label);
  }
  log(`${label} quote phase: ${drove}, recorded=${quoteRecorded()}`);
  const quotedAt = Date.now();

  const budgetWait = 95000 - (Date.now() - quotedAt);
  if (budgetWait > 0) {
    publish(`${label}-budget`, null);
    log(`${label}: waiting ${budgetWait}ms for the 90-second peer budget`);
    await page.waitForTimeout(budgetWait);
  }

  const q = await probeQuote();
  const qId = q?.quoteId || ((await page.evaluate(() => document.querySelector("#ns-msgs").innerText)).match(/Q-[A-Za-z0-9-]+/) || [])[0] || null;
  const qFee = q?.feeCents ?? 450;
  log(`${label}: dispatch will name quote ${qId} at ${qFee} cents`);

  publish(`${label}-dispatch`, null);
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

  await wp.bringToFront().catch(() => {});
  await wp.waitForSelector("#write-customerName", { timeout: 30000 });
  log(`${label}: write window ready at ${wp.url()}`);

  const filled = await waitForHumanFields(wp, label, 60000);
  if (!filled) {
    log(`${label}: the person did not fill the fields in time`);
    await wp.close().catch(() => {});
    return { label, outcome: "no-human-fill" };
  }
  if (nullOpener) {
    await wp.evaluate(() => { window.opener = null; });
    log(`${label}: opener nulled (return channel cut, panel will stay in frame)`);
  }
  networkCut = true;
  log(`${label}: NETWORK CUT ON`);
  publish(`${label}-submit`, "网络已掐断，请现在亲手点 Send this parcel 提交（此后写与 5 次读回都会失败）");

  if (nullOpener) {
    let panelSeen = false;
    let panelDom = "";
    try {
      await wp.waitForFunction(() => document.body.innerText.includes("We could not confirm it"), null, { timeout: 90000 });
      panelSeen = true;
      const renderedAt = new Date().toISOString();
      log(`${label}: UNKNOWN PANEL RENDERED at ${renderedAt}`);
      publish(`${label}-panel`, "unknown 面板已出，请保持窗口不动至少 4 秒");
      for (let i = 1; i <= 3; i++) {
        await wp.screenshot({ path: `docs/m5-seg7-rec-${HEAD}-panel-${i}.png`, fullPage: true });
        log(`${label}: panel screenshot ${i} at ${new Date().toISOString()}`);
        await wp.waitForTimeout(1600);
      }
      panelDom = await wp.evaluate(() => document.body.innerText);
      recorder.push({ kind: "panel-dom", label, text: panelDom });
    } catch (err) {
      log(`${label}: panel wait failed: ${String(err.message).split("\n")[0]}`);
    } finally {
      await wp.close().catch(() => {});
      await page.bringToFront().catch(() => {});
    }
    return { label, outcome: panelSeen ? "panel-on-screen" : "panel-timeout", panelDom };
  }

  await wp.waitForEvent("close", { timeout: 90000 }).catch(() => {});
  log(`${label}: window closed, return channel intact`);
  await page.bringToFront().catch(() => {});
  publish(`${label}-report`, null);
  await page.waitForTimeout(20000);
  const chat = await page.evaluate(() => document.querySelector("#ns-msgs").innerText);
  recorder.push({ kind: "chat", label, text: chat });
  await page.screenshot({ path: `docs/m5-seg7-rec-${HEAD}-report.png`, fullPage: true });
  const honest = /nothing was accepted|stay(ed)? unsettled|no job|could not|unknown|did not settle/i.test(chat);
  log(`${label}: main-page report honest-wording match = ${honest}`);
  return { label, outcome: honest ? "report-captured" : "report-missing", chatTail: chat.slice(-1200) };
}

try {
  for (let r = 1; r <= ROUNDS; r++) {
    const label = `round${r}`;
    const outcome = await runRound(label, { nullOpener: r === 1 });
    results.push(outcome);
    log(`${label} outcome: ${outcome.outcome}`);
    if (r < ROUNDS) {
      await page.click("#ns-newchat").catch(() => {});
      await page.waitForTimeout(1500);
    }
  }
} catch (err) {
  state.error = String(err && err.message || err);
  log(`FATAL: ${state.error}`);
}

publish("closing", null);
await context.close();
await browser.close();

// Videos only exist once the context is closed. One file per page.
const videos = [];
try {
  for (const p of [page, ...popups]) {
    const v = p.video();
    if (!v) continue;
    const src = await v.path().catch(() => null);
    if (!src || !existsSync(src)) continue;
    const role = p === page ? "main" : `window${videos.filter((x) => x.role.startsWith("window")).length + 1}`;
    const dest = `docs/m5-seg7-rec-${HEAD}-${role}.webm`;
    copyFileSync(src, dest);
    videos.push({ role, dest });
    log(`video ${role} -> ${dest}`);
  }
} catch (err) { log(`video copy failed: ${err.message}`); }

const gatewayCalls = recorder.filter((r) => r.kind === "request" && r.url.includes("/llm-gateway/chat/completions")).length;
const gatewayOk = recorder.filter((r) => r.kind === "response" && r.url.includes("/llm-gateway/chat/completions") && r.status === 200).length;
const cutFailures = recorder.filter((r) => r.kind === "requestfailed").length;

const lines = [
  `M5 shot 7 - HEADED recording, real clock, human in the loop - ${new Date().toISOString()}`,
  `git HEAD ${HEAD}. Harness tools/m5-seg7-rec.mjs. Live sites only, no local ports, no source change.`,
  `Clock NOT pinned: ${hours.local}. pizzaOpen=${hours.pizzaOpen} courierOpen=${hours.courierOpen}.`,
  `Model tier line: ${tier.first}`,
  `Human-performed actions: the Authorize this fee review dialog, the write window's three fields, and the submit click. The harness waits and never drives them.`,
  `Harness-performed actions: cart and checkout form, consent Allow, action-window Open (real click), the network cut.`,
  ``,
  `=== outcomes ===`,
  ...results.map((r) => `${r.label}: ${r.outcome}`),
  ``,
  `=== counts ===`,
  `gateway requests ${gatewayCalls}, 200 responses ${gatewayOk}, aborted /api/dispatch* ${cutFailures}`,
  ``,
  `=== videos (one file per page; the edit joins them) ===`,
  ...videos.map((v) => `${v.role}: ${v.dest}`),
  ``,
  `=== wire and phase log ===`,
  ...recorder.map((r) => (r.kind === "log" ? r.line : JSON.stringify(r))),
];
writeFileSync(`docs/raw-m5-seg7-rec-${HEAD}.txt`, lines.join("\n"));
state.done = true;
state.results = results;
state.videos = videos;
state.counts = { gatewayCalls, gatewayOk, cutFailures };
writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
console.log(`done. evidence: docs/raw-m5-seg7-rec-${HEAD}.txt`);