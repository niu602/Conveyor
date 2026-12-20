// M5 shots 1-6 - unattended recording harness. Real clock, business-hours guard, no source change.
//
//   node tools/m5-shots-rec.mjs --auto            headless 1920x1080, one continuous pass
//   node tools/m5-shots-rec.mjs --auto --headed   only if headless frames prove unusable
//
// Shot order follows docs/m5-script.md:
//   1 order through the pizza page's own form      4 dispatch, write window, job recorded
//   2 quote message + consent card                 5 pizza receipts page reads verified
//   3 read-only quote returns                      6 courier ledger checks every signature
//
// Playwright records one continuous video PER PAGE, so per-shot files are produced by
// splitting that raw recording at the logged timestamps with a stream copy (-c copy).
// Nothing is re-authored: no titles, no captions, no audio, no speed changes.
//
// This pass DOES record one demo job on the desk - that is the point of shot 4. The job
// number is logged. Footage goes to F:/Conveyor/footage/<date>/ and is not committed.
import { chromium } from "playwright-core";
import { writeFileSync, mkdirSync, copyFileSync, existsSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith("--") ? argv[at + 1] : fallback;
};
const HEADED = argv.includes("--headed");
const AUTO = argv.includes("--auto");
const MAX_TRIES = Number(flag("tries", "3"));
// Each pass writes its own filenames so a retake never overwrites a segment that already
// passed. The shot list then names whichever pass is best for each shot.
const PASS = Number(flag("pass", "1"));
const SUFFIX = PASS > 1 ? `-p${PASS}` : "";
const HEAD = process.env.EVIDENCE_HEAD || "unknown";
const PIZZA = "https://conveyor-pizza.pages.dev/";
const COURIER = "https://conveyor-courier.pages.dev";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const FFMPEG = "C:/Users/lenovo/AppData/Local/ms-playwright/ffmpeg-1013/ffmpeg-win64.exe";

const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
const FOOTAGE = flag("out", `F:/Conveyor/footage/${today}`);
const TAKES = `${FOOTAGE}/takes`;
const SCRATCH = `.local/m5-shots-video${SUFFIX}`;
const PROGRESS = `.local/m5-shots-progress${SUFFIX}.json`;
for (const d of [FOOTAGE, TAKES, SCRATCH, "docs"]) mkdirSync(d, { recursive: true });

const recorder = [];
const progress = { head: HEAD, phase: "starting", done: false, error: null };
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

async function jobs() {
  try {
    const r = await fetch(`${COURIER}/api/jobs`);
    const b = await r.json();
    return Array.isArray(b.jobs) ? b.jobs : [];
  } catch { return []; }
}
const jobsBefore = await jobs();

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
    recorder.push({ kind: evt, ...(evt === "response" ? { status: r.status() } : { method: r.method() }), url, at: new Date().toISOString() });
  });
}

const page = await context.newPage();
const videoStartAt = Date.now();
const allPopups = [];
context.on("page", (p) => {
  if (p === page) return;
  allPopups.push({ page: p, openedAt: Date.now(), tag: `take${allPopups.length + 1}` });
  p.on("pageerror", (err) => log(`[popup] PAGEERROR: ${err.message}`));
});

const off = () => (Date.now() - videoStartAt) / 1000;
const shots = [];
let openShot = null;
/** Open a shot's timing window on the main recording. */
function shotStart(n, what) {
  openShot = { shot: n, what, start: off(), startAt: new Date().toISOString() };
  mark(`shot${n}`);
  log(`SHOT ${n} START ${openShot.start.toFixed(2)}s - ${what}`);
}
/** Close it. Any gap between shots (typing, waiting on the site) belongs to no shot. */
function shotEnd() {
  if (!openShot) return;
  openShot.end = off();
  openShot.endAt = new Date().toISOString();
  shots.push(openShot);
  log(`SHOT ${openShot.shot} END ${openShot.end.toFixed(2)}s (${(openShot.end - openShot.start).toFixed(2)}s)`);
  openShot = null;
}

const dwell = async (ms = 3200, target = page) => { await target.waitForTimeout(ms); };
async function chatInView() {
  await page.evaluate(() => {
    const sec = document.querySelector("#assistant");
    if (sec) sec.scrollIntoView({ block: "start" });
    const msgs = document.querySelector("#ns-msgs");
    if (msgs) msgs.scrollTop = msgs.scrollHeight;
  }).catch(() => {});
}
async function typeInto(target, selector, text) {
  const loc = target.locator(selector);
  await loc.click();
  await loc.fill("");
  // Human-paced typing of a long prompt overruns Playwright's 30s default action timeout.
  await loc.pressSequentially(text, { delay: 75, timeout: 0 });
}

await page.goto(PIZZA, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#ns-input", { timeout: 20000 });

const hours = await page.evaluate(() => {
  const d = new Date();
  const mins = d.getHours() * 60 + d.getMinutes();
  return {
    local: d.toString(),
    hhmm: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
    pizzaOpen: d.getDay() !== 1 && mins >= 12 * 60 && mins < 21 * 60,
    courierOpen: mins >= 10 * 60 && mins < 22 * 60,
  };
});
log(`real page clock: ${hours.local} (${hours.hhmm}) pizzaOpen=${hours.pizzaOpen} courierOpen=${hours.courierOpen}`);
log(`mode: ${HEADED ? "HEADED" : "HEADLESS"} 1920x1080, jobs before=${jobsBefore.length}`);

await page.locator("summary", { hasText: "AI model settings" }).first().click();
await page.waitForTimeout(900);
const tier = await page.evaluate(() => {
  const s = [...document.querySelectorAll("summary")].find((e) => e.innerText.includes("AI model settings"));
  const d = s ? s.closest("details") : null;
  return { first: d ? d.innerText.split("\n").slice(0, 2).join(" | ") : "", funded: /paid for by this site, no key needed/i.test(d ? d.innerText : "") };
});
log(`model tier line: ${tier.first}`);
await page.locator("summary", { hasText: "AI model settings" }).first().click();
await page.waitForTimeout(500);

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
if (!hours.pizzaOpen || !hours.courierOpen) { log(`ERROR: outside business hours at ${hours.hhmm}; guard not bypassed`); await shutdown(2, "outside business hours"); }
if (!AUTO) { log("ERROR: unattended harness; pass --auto"); await shutdown(1, "--auto required"); }

// ---- helpers ----
let consentSeen = false;
async function clickConsents(label, holdMs = 3200) {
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
    await dwell(holdMs); // the consent card must read in frame before it is accepted
    consentSeen = true;
    try { await allow.click({ timeout: 4000 }); } catch { try { await allow.evaluate((b) => b.click()); } catch { /* ignore */ } }
    log(`${label}: consent ${kind} clicked`);
    await page.waitForTimeout(1000);
  }
}
async function clickReviewDialogs(label) {
  let clicked = 0;
  for (const d of await page.$$("dialog.assistant-review")) {
    let open = false;
    try { open = await d.evaluate((el) => el.open); } catch { continue; }
    if (!open) continue;
    const confirm = await d.$("button:not(.assistant-decline)");
    if (!confirm) continue;
    await dwell(3200);
    try { await confirm.click({ timeout: 5000 }); } catch { try { await confirm.evaluate((b) => b.click()); } catch { continue; } }
    clicked++;
    log(`${label}: confirmed assistant-review dialog (Authorize this fee)`);
    await page.waitForTimeout(1200);
  }
  return clicked;
}
async function clickActionWindowOpen(label) {
  const btn = await page.$('button[data-d="open"]');
  if (!btn) return false;
  try { await btn.click({ timeout: 8000 }); log(`${label}: action-window Open clicked`); return true; }
  catch (err) { log(`${label}: Open blocked (${String(err.message).split("\n")[0]})`); return false; }
}
async function sendChat(text) {
  await chatInView();
  await typeInto(page, "#ns-input", text);
  await page.waitForTimeout(400);
  await page.click("#ns-send", { timeout: 10000 });
  log(`sent: "${text}"`);
}
let quoteBaseline = 0;
const quoteRecorded = () => recorder.slice(quoteBaseline).some((r) => r.kind === "response" && r.url.includes("/api/quote") && r.status === 200);
async function drive(deadlineMs, label, stopWhen) {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    await clickConsents(label);
    await clickReviewDialogs(label);
    if (stopWhen && await stopWhen()) return "done";
    if (await clickActionWindowOpen(label)) return "window-opened";
    if (allPopups.some((x) => !x.page.isClosed())) return "popup-arrived";
    await page.waitForTimeout(1200);
  }
  return "stalled";
}
async function waitForPopup(timeoutMs, fromIndex) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const x of allPopups.slice(fromIndex)) {
      try { if (!x.page.isClosed() && x.page.url().includes("conveyor-courier.pages.dev")) return x; } catch { continue; }
    }
    await page.waitForTimeout(700);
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

let orderId = null;
let jobId = null;
let dispatchAttempts = 0;

try {
  // ---- SHOT 1: the demo delivery order, through the page's own form ----
  shotStart(1, "pizza page form places a demo delivery order with the drop address");
  await page.locator("#menu").scrollIntoViewIfNeeded().catch(() => {});
  await dwell(1500);
  await page.locator('button[aria-label="Add Margherita to cart"]').click();
  await page.waitForTimeout(600);
  await page.locator("#cart").scrollIntoViewIfNeeded().catch(() => {});
  await typeInto(page, "#customer-name", "Sam Lee");
  await page.selectOption("#fulfillment", "delivery");
  // The zone dropdown is filled asynchronously from the courier's zone table the first
  // time delivery is picked, so wait for the options before choosing the one the quote
  // and dispatch messages name (North town = "north").
  await page.waitForFunction(() => document.querySelector("#zone")?.options.length > 1, null, { timeout: 15000 }).catch(() => {});
  await page.selectOption("#zone", "north").catch(() => {});
  await page.waitForTimeout(400);
  await typeInto(page, "#address", "12 Ropewalk, Marrow Point");
  await dwell(2000);
  await page.locator("#place-order").click();
  await page.waitForTimeout(1200);
  const summaryText = await page.textContent("#order-summary");
  const orderMatch = summaryText.match(/[A-Z]{2,}-\d{6}-\d+/);
  orderId = orderMatch ? orderMatch[0] : null;
  log(`order placed: ${orderId} | "${summaryText.trim()}"`);
  await page.locator("#order-summary").scrollIntoViewIfNeeded().catch(() => {});
  await dwell(3600);
  await page.screenshot({ path: `docs/m5-shots-${HEAD}${SUFFIX}-shot1.png` });
  shotEnd();

  // ---- SHOT 2: the quote message and the consent card ----
  quoteBaseline = recorder.length;
  shotStart(2, "quote message in the assistant, consent card names the courier, Allow");
  await sendChat(`Request a courier delivery quote for order ${orderId}: small bag parcel, drop zone North town, 1 item. Just request the quote.`);
  const droveQuote = await drive(90000, "shot2", async () => quoteRecorded());
  log(`shot2/3 drive: ${droveQuote}, consent seen=${consentSeen}, quote recorded=${quoteRecorded()}`);
  shotEnd();

  // ---- SHOT 3: the read-only quote comes back ----
  shotStart(3, "read-only quote returned from the courier's pricing");
  await chatInView();
  await dwell(4200);
  await page.screenshot({ path: `docs/m5-shots-${HEAD}${SUFFIX}-shot3.png` });
  const chatAfterQuote = await page.evaluate(() => document.querySelector("#ns-msgs").innerText);
  recorder.push({ kind: "chat", shot: 3, text: chatAfterQuote });
  shotEnd();

  // The quote is the page's own read of the desk, not a partner call, so the dispatch shot
  // can start as soon as the reply lands; there is no peer budget left to wait out.
  const q = await probeQuote();
  const qId = q?.quoteId || ((await page.evaluate(() => document.querySelector("#ns-msgs").innerText)).match(/Q-[A-Za-z0-9-]+/) || [])[0] || null;
  const qFee = q?.feeCents ?? 450;

  // ---- SHOT 4: dispatch, the write window on the courier's own site, the job lands ----
  shotStart(4, "dispatch, Authorize this fee, write window typed and submitted, job recorded");
  const nudges = [
    `Send the mandate's dispatch request to courier_dispatch now for order ${orderId}, using quote ${qId}. Do not request a new quote.`,
    `Call courier_dispatch now with orderId=${orderId}, quoteId=${qId}, dropZone="north", parcelSize="small", itemCount=1, feeCents=${qFee}. No new quote is needed.`,
  ];
  let success = false;
  for (let attempt = 1; attempt <= MAX_TRIES && !success; attempt++) {
    dispatchAttempts = attempt;
    const fromIndex = allPopups.length;
    if (attempt === 1) {
      await sendChat(`Now complete the delivery hand-over for order ${orderId}. First call website_get_restaurant_state to read the current cart version, then call website_authorize_delivery with orderId=${orderId}, quoteId=${qId}, dropZone="north", parcelSize="small", itemCount=1, feeCents=${qFee} and that version. Then send the mandate's request to courier_dispatch verbatim. Do NOT request a new quote.`);
    } else {
      await sendChat(nudges[Math.min(attempt - 2, nudges.length - 1)]);
    }
    let wpRec = null;
    for (let phase = 1; phase <= 3 && !wpRec; phase++) {
      const drove = await drive(phase === 1 ? 120000 : 90000, `shot4-a${attempt}`, null);
      log(`shot4 attempt ${attempt} phase ${phase}: ${drove}`);
      wpRec = await waitForPopup(8000, fromIndex);
      if (!wpRec && phase < 3) await sendChat(nudges[phase - 1]);
    }
    if (!wpRec) { log(`shot4 attempt ${attempt}: no write window`); continue; }

    const wp = wpRec.page;
    await wp.waitForSelector("#write-customerName", { timeout: 30000 });
    wpRec.shot = 4;
    log(`shot4: write window ready at ${wp.url()}`);
    await wp.waitForTimeout(1500);
    await typeInto(wp, "#write-customerName", "Sam Lee");
    await typeInto(wp, "#write-phone", "555-0142");
    await typeInto(wp, "#write-address", "12 Ropewalk, Marrow Point");
    await wp.waitForTimeout(3400);
    await wp.screenshot({ path: `docs/m5-shots-${HEAD}${SUFFIX}-shot4-form.png` });
    // The success confirmation resolves the bridge call and the runtime closes the popup
    // about a second later, so the panel would never be readable in frame. Cut only the
    // return channel - the same technique shot 7 round 1 uses. The write itself is untouched
    // and the job still lands on the desk; the pizza receipts page reads it independently.
    await wp.evaluate(() => { window.opener = null; });
    log("shot4: opener nulled - return channel cut so the success panel stays in frame");
    await wp.locator('button[type="submit"]').click();
    log("shot4: submitted");
    try {
      await wp.waitForFunction(() => /accepted|recorded|on the desk|J-/i.test(document.body.innerText), null, { timeout: 45000 });
      await wp.waitForTimeout(4500);
      const panel = await wp.evaluate(() => document.body.innerText);
      recorder.push({ kind: "window-panel", shot: 4, text: panel });
      jobId = (panel.match(/J-[0-9a-f-]{8,}/) || [])[0] || null;
      await wp.screenshot({ path: `docs/m5-shots-${HEAD}${SUFFIX}-shot4-success.png` });
      log(`shot4: success panel held, job ${jobId}`);
      success = true;
      wpRec.success = true;
      await wp.waitForTimeout(2500);
    } catch (err) {
      log(`shot4 attempt ${attempt}: no success panel (${String(err.message).split("\n")[0]})`);
    }
    await wp.close().catch(() => {});
    if (!success && attempt < MAX_TRIES) { await page.waitForTimeout(3000); }
  }
  await chatInView();
  await dwell(4000);
  await page.screenshot({ path: `docs/m5-shots-${HEAD}${SUFFIX}-shot4-chat.png` });
  const chatAfterDispatch = await page.evaluate(() => document.querySelector("#ns-msgs").innerText);
  recorder.push({ kind: "chat", shot: 4, text: chatAfterDispatch });
  if (!jobId) jobId = (chatAfterDispatch.match(/J-[0-9a-f-]{8,}/) || [])[0] || null;
  shotEnd();

  // ---- SHOT 5: back on the pizza site, the receipt reads verified ----
  shotStart(5, "pizza receipts page verifies the signed receipt");
  await page.locator('nav a[href="#receipts"]').click();
  await page.waitForTimeout(1500);
  await page.locator("#receipts").scrollIntoViewIfNeeded().catch(() => {});
  await page.locator("#refresh-receipts").click().catch(() => {});
  await page.waitForTimeout(3000);
  await page.locator("#receipts-ledger").scrollIntoViewIfNeeded().catch(() => {});
  await dwell(4500);
  const ledgerPizza = await page.evaluate(() => (document.querySelector("#receipts-ledger") || {}).innerText || "");
  recorder.push({ kind: "ledger", site: "pizza", shot: 5, text: ledgerPizza });
  const verified = /verified/i.test(ledgerPizza);
  log(`shot5: pizza ledger verified=${verified}`);
  await page.screenshot({ path: `docs/m5-shots-${HEAD}${SUFFIX}-shot5.png` });
  await dwell(2000);
  shotEnd();

  // ---- SHOT 6: the courier's own ledger checks every signature ----
  shotStart(6, "courier receipts ledger checks each signature in the browser");
  const ledgerPage = await context.newPage();
  const ledgerStart = Date.now();
  await ledgerPage.goto(`${COURIER}/#receipts`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await ledgerPage.waitForTimeout(2000);
  await ledgerPage.locator("#receipts").scrollIntoViewIfNeeded().catch(() => {});
  await ledgerPage.locator("#refresh-receipts").click().catch(() => {});
  await ledgerPage.waitForTimeout(3000);
  await ledgerPage.locator("#receipts-ledger").scrollIntoViewIfNeeded().catch(() => {});
  await ledgerPage.waitForTimeout(4500);
  const ledgerCourier = await ledgerPage.evaluate(() => (document.querySelector("#receipts-ledger") || {}).innerText || "");
  recorder.push({ kind: "ledger", site: "courier", shot: 6, text: ledgerCourier });
  log(`shot6: courier ledger verified=${/verified/i.test(ledgerCourier)}`);
  await ledgerPage.screenshot({ path: `docs/m5-shots-${HEAD}${SUFFIX}-shot6.png` });
  await ledgerPage.waitForTimeout(2500);
  shotEnd();
  await ledgerPage.close();
  // The context's "page" handler already archived this page. Tag that entry instead of
  // pushing a second one, which would archive the same recording twice under two names.
  const ledgerRec = allPopups.find((x) => x.page === ledgerPage);
  if (ledgerRec) { ledgerRec.isLedger = true; ledgerRec.openedAt = ledgerStart; }
  else allPopups.push({ page: ledgerPage, openedAt: ledgerStart, tag: "shot6", isLedger: true });
} catch (err) {
  progress.error = String((err && err.message) || err);
  log(`FATAL: ${progress.error}`);
  shotEnd();
}

const jobsAfter = await jobs();
const newJobs = jobsAfter.filter((j) => !jobsBefore.some((b) => b.jobId === j.jobId));
log(`jobs before=${jobsBefore.length} after=${jobsAfter.length}; new: ${newJobs.map((j) => j.jobId).join(", ") || "(none)"}`);
if (!jobId && newJobs.length) jobId = newJobs[0].jobId;

mark("closing");
await context.close();
await browser.close();

// ---- archive the raw recordings, then split per shot with a stream copy ----
const rawMain = await page.video()?.path().catch(() => null);
const files = [];
if (rawMain && existsSync(rawMain)) {
  const dest = `${FOOTAGE}/shots-main-raw${SUFFIX}.webm`;
  copyFileSync(rawMain, dest);
  files.push({ role: "main-raw", file: dest, bytes: statSync(dest).size });
}
for (const x of allPopups) {
  const src = await x.page.video()?.path().catch(() => null);
  if (!src || !existsSync(src)) continue;
  const name = x.isLedger ? `shot6-courier-ledger${SUFFIX}` : (x.success ? `shot4-window${SUFFIX}` : `takes/shot4-window${SUFFIX}-take-${x.tag}`);
  const dest = `${FOOTAGE}/${name}.webm`;
  copyFileSync(src, dest);
  files.push({ role: name, file: dest, bytes: statSync(dest).size, openedAt: new Date(x.openedAt).toISOString() });
}

/** Lossless split of the raw recording. No re-authoring of any kind. */
function cut(src, start, end, dest) {
  try {
    execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-ss", start.toFixed(3), "-to", end.toFixed(3),
      "-i", src, "-c", "copy", "-y", dest], { stdio: "pipe" });
    return existsSync(dest) ? statSync(dest).size : 0;
  } catch (err) { log(`cut failed for ${dest}: ${String(err.message).split("\n")[0]}`); return 0; }
}
const segments = [];
if (rawMain && existsSync(rawMain)) {
  const dest = `${FOOTAGE}/shots-main-raw${SUFFIX}.webm`;
  for (const s of shots) {
    const out = `${FOOTAGE}/shot${s.shot}-main${SUFFIX}.webm`;
    const bytes = cut(dest, s.start, s.end, out);
    segments.push({ shot: s.shot, file: out, bytes, start: s.start, end: s.end, what: s.what, startAt: s.startAt, endAt: s.endAt });
    log(`shot${s.shot} segment -> ${out} (${bytes} bytes, ${s.start.toFixed(2)}-${s.end.toFixed(2)}s)`);
  }
}

const gatewayCalls = recorder.filter((r) => r.kind === "request" && r.url.includes("/llm-gateway/chat/completions")).length;
const gatewayOk = recorder.filter((r) => r.kind === "response" && r.url.includes("/llm-gateway/chat/completions") && r.status === 200).length;

const lines = [
  `M5 shots 1-6 - unattended ${HEADED ? "HEADED" : "HEADLESS"} recording, real clock - ${new Date().toISOString()}`,
  `git HEAD ${HEAD}. Harness tools/m5-shots-rec.mjs --auto. Live sites only, no source change, no redeploy.`,
  `Clock NOT pinned: ${hours.local}. pizzaOpen=${hours.pizzaOpen} courierOpen=${hours.courierOpen}.`,
  `Model tier line: ${tier.first} (site default, no override)`,
  `Every action driven by the script. Typing is key by key at 75ms. Key content holds >= 3s.`,
  `Video clock origin (main page): ${new Date(videoStartAt).toISOString()}`,
  `Order ${orderId}. Job recorded: ${jobId || "(none)"}. Dispatch attempts: ${dispatchAttempts}.`,
  `Jobs before ${jobsBefore.length}, after ${jobsAfter.length}. New: ${newJobs.map((j) => `${j.jobId} (${j.status}, ${j.feeText})`).join(", ") || "(none)"}`,
  ``,
  `=== shot timings on the main recording ===`,
  ...shots.map((s) => `shot ${s.shot}: ${s.start.toFixed(2)}s - ${s.end.toFixed(2)}s (${(s.end - s.start).toFixed(2)}s) | ${s.startAt} .. ${s.endAt} | ${s.what}`),
  ``,
  `=== counts ===`,
  `gateway requests ${gatewayCalls}, 200 responses ${gatewayOk}`,
  ``,
  `=== footage (not committed) ===`,
  ...files.map((f) => `${f.role}: ${f.file} (${f.bytes} bytes)`),
  ...segments.map((s) => `shot${s.shot}-main: ${s.file} (${s.bytes} bytes)`),
  ``,
  `=== wire, chat and phase log ===`,
  ...recorder.map((r) => (r.kind === "log" ? r.line : JSON.stringify(r))),
];
writeFileSync(`docs/raw-m5-shots-rec-${HEAD}${SUFFIX}.txt`, lines.join("\n"));
progress.done = true;
progress.shots = shots;
progress.segments = segments;
progress.jobId = jobId;
progress.orderId = orderId;
progress.counts = { gatewayCalls, gatewayOk, jobsBefore: jobsBefore.length, jobsAfter: jobsAfter.length };
writeFileSync(PROGRESS, JSON.stringify(progress, null, 2));
console.log(`done. evidence: docs/raw-m5-shots-rec-${HEAD}${SUFFIX}.txt`);