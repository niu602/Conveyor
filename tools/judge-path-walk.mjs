// Judge-path walkthrough - 2026-12-14.
//
// Walks the path a judge takes, in a fresh browser profile (no login, no key):
//   pizza site (order a delivery, ask for a courier quote, allow, authorize, confirm in the
//   courier's own window, read the receipt) and the courier site on its own (quote, job desk,
//   track, cancel, receipts). Desktop and mobile widths. Writes screenshots, a log and metrics.
//
// Usage (playwright-core resolves from the repo's node_modules):
//   node tools/judge-path-walk.mjs --mode desktop --tz America/New_York --flow --run desktop-flow
//   node tools/judge-path-walk.mjs --mode mobile  --tz America/New_York --flow --run mobile-flow
// --flow runs the model-driven cross-site flow (uses the site-paid gateway). Without it only
// the deterministic page checks run, which make no model calls.
// --tz sets the browser's time zone, so the run can emulate a judge anywhere.
import { chromium, devices } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : def;
};
const MODE = opt("mode", "desktop");
const TZ = opt("tz", "America/New_York");
const RUN = opt("run", `${MODE}-${Date.now()}`);
const WITH_FLOW = argv.includes("--flow");
const OUT = join("F:/Conveyor/footage/judge-path/2026-12-14", RUN);
const PIZZA = "https://conveyor-pizza.pages.dev/";
const COURIER = "https://conveyor-courier.pages.dev/";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

mkdirSync(OUT, { recursive: true });
const started = Date.now();
const lines = [];
const issues = [];
const texts = {};
const timings = {};
const log = (...a) => {
  const line = `[+${((Date.now() - started) / 1000).toFixed(1)}s] ${a.join(" ")}`;
  lines.push(line);
  console.log(line);
};
const keep = (bucket, key, value) => {
  texts[bucket] = texts[bucket] || {};
  texts[bucket][key] = value;
};

const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ["--no-first-run", "--no-default-browser-check", "--disable-popup-blocking", "--hide-crash-restore-bubble"],
});
const base = MODE === "mobile" ? { ...devices["Pixel 5"] } : { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 };
const context = await browser.newContext({ ...base, locale: "en-US", timezoneId: TZ, acceptPopups: true });
log(`mode=${MODE} tz=${TZ} flow=${WITH_FLOW} viewport=${base.viewport.width}x${base.viewport.height} out=${OUT}`);

// Request start times, so a response carries how long it took. Without the duration a
// stalled hand-over and a fast one look the same in the log.
const requestStarted = new Map();
context.on("request", (r) => {
  if (!/conveyor-(pizza|courier)\.pages\.dev/.test(r.url())) return;
  requestStarted.set(r, Date.now());
});
const responses = [];
context.on("response", (r) => {
  const url = r.url();
  if (!/conveyor-(pizza|courier)\.pages\.dev/.test(url)) return;
  const began = requestStarted.get(r.request());
  const entry = {
    method: r.request().method(),
    path: new URL(url).pathname,
    status: r.status(),
    at: new Date().toISOString(),
    ms: typeof began === "number" ? Date.now() - began : null,
  };
  responses.push(entry);
  if (r.status() >= 400) issues.push({ page: "network", kind: "http", text: `${entry.method} ${entry.path} => ${entry.status}` });
});

function watch(page, label) {
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") issues.push({ page: label, kind: `console.${msg.type()}`, text: msg.text().slice(0, 300) });
  });
  page.on("pageerror", (err) => issues.push({ page: label, kind: "pageerror", text: String(err.message).slice(0, 300) }));
  page.on("requestfailed", (r) => issues.push({ page: label, kind: "requestfailed", text: `${r.method()} ${new URL(r.url()).pathname} ${r.failure()?.errorText || ""}`.slice(0, 300) }));
}

let shotNo = 0;
async function shot(page, name, opts = {}) {
  shotNo += 1;
  const file = join(OUT, `${String(shotNo).padStart(2, "0")}-${name}.png`);
  try {
    await page.screenshot({ path: file, ...opts });
    log(`shot ${name}`);
  } catch (err) {
    log(`shot ${name} FAILED: ${err.message}`);
  }
  return file;
}

// The runtime publishes window.__nsweb = { engine, trace }. Dumping the bus at the
// moments that matter turns "the hand-over stalled" into a timeline: which model call
// carried which tool, when consent was answered, and what the composition said.
const TRACE_KINDS = new Set([
  "run", "model_call", "tool", "agent", "remote_call", "remote_fetch", "rest_call", "consent", "composition_limit",
  "composition_skip", "steering", "presentation_proposal", "error", "retry",
]);
async function dumpTrace(label) {
  let events;
  try {
    events = await page.evaluate(() => (window.__nsweb?.trace?.events || []).map((e) => ({ ...e })));
  } catch (err) {
    log(`trace ${label}: could not be read (${err.message})`);
    return null;
  }
  const kept = events.filter((e) => TRACE_KINDS.has(e.kind));
  const base = kept.length ? kept[0].wall : Date.now();
  const t0 = events.length ? events[0].wall : base;
  const at = (wall) => `+${((wall - t0) / 1000).toFixed(2)}s`;
  const lines = [];
  for (const e of kept) {
    const bits = [];
    if (e.kind === "model_call") {
      bits.push(`model_call ${e.phase === "start" ? "start" : `end ${Math.round(e.durationMs ?? 0)}ms`}`);
      if (e.phase !== "start") {
        bits.push(`tools=${JSON.stringify(e.toolCalls || [])}`);
        if (e.finishReason) bits.push(`finish=${e.finishReason}`);
        if (e.status && e.status !== "ok") bits.push(`status=${e.status} ${e.error || ""}`);
      }
    } else if (e.kind === "tool") {
      bits.push(`tool ${e.name || ""} ${e.phase === "start" ? "start" : `end ${Math.round(e.durationMs ?? 0)}ms`}`);
      if (e.phase !== "start" && e.resultPreview) bits.push(`result="${String(e.resultPreview).replace(/\s+/g, " ").slice(0, 200)}"`);
    } else if (e.kind === "run") {
      bits.push(`run ${e.phase === "start" ? `start "${String(e.input || "").slice(0, 80)}"` : `end ${Math.round(e.durationMs ?? 0)}ms`}`);
    } else if (e.kind === "consent") {
      bits.push(`consent ${e.phase || ""} ${e.peerOrigin || ""} decision=${e.decision || ""}`);
    } else if (e.kind === "composition_limit") {
      bits.push(`composition_limit reason="${e.reason}" remoteCalls=${e.remoteCalls} target=${e.target || ""}`);
    } else if (e.kind === "composition_skip") {
      bits.push(`composition_skip reason="${e.reason}" target=${e.target || ""}`);
    } else if (e.kind === "steering") {
      bits.push(`steering state=${e.state || ""} count=${e.count} input="${String(e.input || "").slice(0, 80)}"`);
    } else if (e.kind === "remote_fetch" || e.kind === "remote_call" || e.kind === "agent") {
      bits.push(`${e.kind} ${e.phase === "start" ? "start" : `end ${Math.round(e.durationMs ?? 0)}ms`}`);
      if (e.url) bits.push(e.url);
      if (e.phase !== "start" && e.responsePreview) bits.push(`preview="${String(e.responsePreview).replace(/\s+/g, " ").slice(0, 160)}"`);
    } else {
      bits.push(`${e.kind} ${e.phase}`);
    }
    lines.push(`${at(e.wall)} ${bits.join(" · ")}`);
  }
  const file = join(OUT, `trace-${label}.json`);
  writeFileSync(file, JSON.stringify({ label, capturedAt: new Date().toISOString(), events: kept }, null, 1));
  keep("traces", label, lines);
  log(`trace ${label}: ${kept.length} events -> trace-${label}.json`);
  for (const line of lines) log(`  ${line}`);
  return lines;
}

async function settleAssistant(page, label, timeoutMs = 60000) {  const status = await page
    .waitForFunction(() => {
      const el = document.querySelector("#assistant-status");
      const t = el ? el.textContent.trim() : "";
      return t && !t.startsWith("Connecting the assistant") ? t : null;
    }, null, { timeout: timeoutMs })
    .then(() => page.evaluate(() => document.querySelector("#assistant-status").textContent.trim()))
    .catch(() => "(status never settled)");
  const note = await page.evaluate(() => (document.querySelector("#assistant-privacy-note") || {}).textContent?.trim() || "");
  keep(label, "assistantStatus", status);
  keep(label, "assistantPrivacyNote", note);
  log(`${label}: status="${status}"`);
  log(`${label}: note="${note}"`);
}

async function layoutAudit(page, label) {
  const audit = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out = {
      clientWidth: vw,
      scrollWidth: document.documentElement.scrollWidth,
      pageHeight: document.documentElement.scrollHeight,
      offscreen: [],
      smallTargets: [],
      tinyText: [],
    };
    const seen = new Set();
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      const own = (el.innerText || el.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 60);
      const key = `${el.tagName}#${el.id}.${el.className}`;
      if (r.right > vw + 2 && r.width < vw * 0.9 && out.offscreen.length < 15 && !seen.has(`o${key}`)) {
        seen.add(`o${key}`);
        out.offscreen.push({ el: key.slice(0, 60), right: Math.round(r.right), text: own });
      }
      if (/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && r.height < 44 && out.smallTargets.length < 25 && !seen.has(`s${key}:${own}`)) {
        seen.add(`s${key}:${own}`);
        out.smallTargets.push({ el: el.tagName, id: el.id, h: Math.round(r.height), w: Math.round(r.width), text: own.slice(0, 40) });
      }
      if (el.children.length === 0 && own && parseFloat(cs.fontSize) < 12 && out.tinyText.length < 15 && !seen.has(`t${key}:${own}`)) {
        seen.add(`t${key}:${own}`);
        out.tinyText.push({ el: el.tagName, id: el.id, size: cs.fontSize, text: own.slice(0, 50) });
      }
    }
    return out;
  });
  timings[`${label}.layoutAudit`] = audit;
  log(`${label} layout: clientWidth=${audit.clientWidth} scrollWidth=${audit.scrollWidth} pageHeight=${audit.pageHeight} offscreen=${audit.offscreen.length} smallTargets=${audit.smallTargets.length} tinyText=${audit.tinyText.length}`);
  return audit;
}

const textOf = async (page, sel) => page.evaluate((s) => (document.querySelector(s)?.innerText || "").trim(), sel).catch(() => null);

// ---------------------------------------------------------------- pizza: deterministic checks
const page = await context.newPage();
watch(page, "pizza");
const t0 = Date.now();
await page.goto(PIZZA, { waitUntil: "domcontentloaded", timeout: 45000 });
timings.pizzaLoadMs = Date.now() - t0;
await page.waitForSelector("#ns-input", { timeout: 30000 }).catch((err) => log(`pizza: #ns-input not found: ${err.message}`));
await settleAssistant(page, "pizza");
keep("pizza", "localTime", await page.evaluate(() => new Date().toString()));
log(`pizza: local time ${texts.pizza.localTime}`);
await page.waitForTimeout(1500);
await shot(page, "pizza-first-screen");
await shot(page, "pizza-full", { fullPage: true });
await layoutAudit(page, "pizza");
keep("pizza", "greeting", await textOf(page, "#ns-msgs"));
keep("pizza", "assistantHeader", await textOf(page, '[data-ns-slot="header"]'));
keep("pizza", "assistantSettings", await textOf(page, '[data-ns-slot="settings"]'));
log(`pizza: greeting="${(texts.pizza.greeting || "").slice(0, 300)}"`);
log(`pizza: assistantHeader="${(texts.pizza.assistantHeader || "").slice(0, 300)}"`);
log(`pizza: assistantSettings="${(texts.pizza.assistantSettings || "").slice(0, 300)}"`);

// Links that leave the two sites: a judge may click them. The assistant's own key-settings
// links belong to the official runtime, so they are left out.
const links = await page.evaluate(() => [...document.querySelectorAll("a[href]")].filter((a) => !a.closest("#agent-app")).map((a) => ({ text: a.innerText.trim(), href: a.href })));
const offsite = links.filter((l) => !/conveyor-(pizza|courier)\.pages\.dev/.test(l.href) && !l.href.startsWith(PIZZA) && !/^#$/.test(l.href) && !l.href.startsWith("tel:") && !l.href.startsWith("mailto:"));
const linkResults = [];
for (const l of offsite) {
  let outcome = "";
  try {
    const r = await context.request.get(l.href, { timeout: 12000, maxRedirects: 3 });
    outcome = `HTTP ${r.status()}`;
  } catch (err) {
    outcome = `FAILED: ${String(err.message).split("\n")[0].slice(0, 120)}`;
  }
  linkResults.push({ ...l, outcome });
  log(`pizza: offsite link "${l.text}" -> ${l.href} => ${outcome}`);
}
keep("pizza", "offsiteLinks", linkResults);

// Cart and checkout.
await page.locator("#menu").scrollIntoViewIfNeeded().catch(() => {});
await page.waitForTimeout(400);
await shot(page, "pizza-menu");
await page.click('button[aria-label="Add Margherita to cart"]').catch((err) => log(`pizza: add to cart failed: ${err.message}`));
await page.waitForTimeout(500);
await page.locator("#cart").scrollIntoViewIfNeeded().catch(() => {});
await page.waitForTimeout(300);
keep("pizza", "cartAfterAdd", await textOf(page, "#cart"));
await shot(page, "pizza-cart");
await page.fill("#customer-name", "Sam Lee");
await page.selectOption("#fulfillment", "delivery");
const zoneOptions = await page
  .waitForFunction(() => document.querySelectorAll("#zone option").length > 1, null, { timeout: 15000 })
  .then(() => page.evaluate(() => [...document.querySelectorAll("#zone option")].map((o) => ({ value: o.value, text: o.textContent.trim() }))))
  .catch((err) => {
    log(`pizza: zone options did not load: ${err.message}`);
    return [];
  });
keep("pizza", "zoneOptions", zoneOptions);
log(`pizza: zone options ${JSON.stringify(zoneOptions)}`);
await page.waitForTimeout(400);
await shot(page, "pizza-checkout-delivery");
// No zone chosen yet: what does the visitor see? (The address box stays disabled until a zone is picked.)
await page.click("#place-order");
await page.waitForTimeout(1200);
keep("pizza", "checkoutNoZone", { summary: await textOf(page, "#order-summary"), status: await textOf(page, "#cart-status"), zoneValidation: await page.evaluate(() => document.querySelector("#zone").validationMessage), addressDisabled: await page.evaluate(() => document.querySelector("#address").disabled) });
log(`pizza: checkout without a zone => ${JSON.stringify(texts.pizza.checkoutNoZone)}`);
await shot(page, "pizza-checkout-no-zone");
const firstZone = zoneOptions.find((o) => o.value)?.value;
if (firstZone) await page.selectOption("#zone", firstZone);
await page.fill("#address", "12 Ropewalk, Marrow Point");
await page.waitForTimeout(300);
await shot(page, "pizza-checkout-filled");
await page.click("#place-order");
await page.waitForTimeout(1500);
const summary = (await textOf(page, "#order-summary")) || "";
const orderId = (summary.match(/[A-Z]{2,}-\d{6}-\d+/) || [null])[0];
keep("pizza", "orderSummary", summary);
log(`pizza: order summary="${summary}" orderId=${orderId}`);
await page.locator("#confirmation").scrollIntoViewIfNeeded().catch(() => {});
await page.waitForTimeout(300);
await shot(page, "pizza-order-confirmation");

// Receipts before any hand-over in this run.
await page.locator("#receipts").scrollIntoViewIfNeeded().catch(() => {});
await page.click("#refresh-receipts").catch(() => {});
await page.waitForTimeout(3500);
keep("pizza", "receiptsBefore", await textOf(page, "#receipts"));
log(`pizza: receipts (before) = "${(texts.pizza.receiptsBefore || "").slice(0, 300)}"`);
await shot(page, "pizza-receipts-before");

await page.locator("#assistant").scrollIntoViewIfNeeded().catch(() => {});
await page.waitForTimeout(500);
await shot(page, "pizza-assistant");

// ---------------------------------------------------------------- courier: deterministic checks
const courier = await context.newPage();
watch(courier, "courier");
await courier.goto(COURIER, { waitUntil: "domcontentloaded", timeout: 45000 });
await courier.waitForSelector("#ns-input", { timeout: 30000 }).catch(() => {});
await settleAssistant(courier, "courier");
await courier.waitForTimeout(1200);
await shot(courier, "courier-first-screen");
await shot(courier, "courier-full", { fullPage: true });
await layoutAudit(courier, "courier");
keep("courier", "greeting", await textOf(courier, "#ns-msgs"));
keep("courier", "assistantHeader", await textOf(courier, '[data-ns-slot="header"]'));
log(`courier: greeting="${(texts.courier.greeting || "").slice(0, 300)}"`);
log(`courier: assistantHeader="${(texts.courier.assistantHeader || "").slice(0, 300)}"`);
keep("courier", "deskHours", await textOf(courier, "#desk-hours"));
keep("courier", "deskStatusInitial", await textOf(courier, "#desk-status"));

await courier.locator("#quote").scrollIntoViewIfNeeded().catch(() => {});
await courier.selectOption("#drop-zone", "outside");
await courier.click("#get-quote");
await courier.waitForTimeout(1500);
keep("courier", "quoteOutside", await textOf(courier, "#quote-result"));
log(`courier: quote outside town => "${texts.courier.quoteOutside}"`);
await shot(courier, "courier-quote-outside");
await courier.selectOption("#drop-zone", "north");
await courier.selectOption("#parcel-size", "small");
await courier.fill("#item-count", "1");
await courier.click("#get-quote");
await courier.waitForTimeout(2000);
keep("courier", "quoteNorth", await textOf(courier, "#quote-result"));
log(`courier: quote north/small/1 => "${texts.courier.quoteNorth}"`);

await courier.locator("#jobs").scrollIntoViewIfNeeded().catch(() => {});
await courier.click("#refresh-jobs");
await courier.waitForTimeout(3000);
keep("courier", "deskStatusAfterRefresh", await textOf(courier, "#desk-status"));
keep("courier", "jobsList", (await textOf(courier, "#jobs-list"))?.slice(0, 900));
log(`courier: desk status="${texts.courier.deskStatusAfterRefresh}" jobs="${(texts.courier.jobsList || "").slice(0, 200)}"`);
await shot(courier, "courier-job-desk");

await courier.locator("#lookup").scrollIntoViewIfNeeded().catch(() => {});
await courier.fill("#lookup-job-id", "J-0000");
await courier.click("#lookup-job");
await courier.waitForTimeout(3500);
keep("courier", "trackUnknown", { result: await textOf(courier, "#job-result"), error: await textOf(courier, "#desk-error") });
log(`courier: track unknown job => ${JSON.stringify(texts.courier.trackUnknown)}`);
await shot(courier, "courier-track-unknown");

await courier.locator("#jobs").scrollIntoViewIfNeeded().catch(() => {});
await courier.fill("#cancel-job-id", "J-0000");
await courier.click("#cancel-job");
await courier.waitForTimeout(3500);
keep("courier", "cancelUnknown", { status: await textOf(courier, "#cancel-note"), error: await textOf(courier, "#desk-error"), statusOptions: await courier.locator("#cancel-status option").count() });
log(`courier: cancel unknown job => ${JSON.stringify(texts.courier.cancelUnknown)}`);
await shot(courier, "courier-cancel-unknown");

await courier.locator("#receipts").scrollIntoViewIfNeeded().catch(() => {});
await courier.click("#refresh-receipts").catch(() => {});
await courier.waitForTimeout(3500);
keep("courier", "receipts", (await textOf(courier, "#receipts"))?.slice(0, 1500));
log(`courier: receipts = "${(texts.courier.receipts || "").slice(0, 300)}"`);
await shot(courier, "courier-receipts");
await courier.locator("#assistant").scrollIntoViewIfNeeded().catch(() => {});
await courier.waitForTimeout(400);
await shot(courier, "courier-assistant");
await courier.close();

// ---------------------------------------------------------------- model-driven cross-site flow
const flow = { ran: false, outcome: "not-run" };
if (WITH_FLOW && orderId) {
  flow.ran = true;
  const popups = [];
  context.on("page", (p) => {
    if (p === page) return;
    popups.push(p);
    watch(p, "courier-window");
  });

  const sendChat = async (text) => {
    await page.locator("#assistant").scrollIntoViewIfNeeded().catch(() => {});
    await page.fill("#ns-input", text);
    try {
      await page.click("#ns-send", { timeout: 8000 });
    } catch (err) {
      // A visitor on this viewport taps where the button is drawn. Record what sits under
      // that point, then send by a direct click so the rest of the path can still be walked.
      const probe = await page.evaluate(() => {
        const box = (sel) => {
          const r = document.querySelector(sel)?.getBoundingClientRect();
          return r ? { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } : null;
        };
        const send = box("#ns-send");
        const hit = send ? document.elementFromPoint(send.x + send.w / 2, send.y + send.h / 2) : null;
        return { send, input: box("#ns-input"), msgs: box("#ns-msgs"), hit: hit ? `${hit.tagName}.${hit.className}#${hit.id}` : null, viewport: `${innerWidth}x${innerHeight}` };
      });
      issues.push({ page: "pizza", kind: "send-button-covered", text: JSON.stringify(probe) });
      log(`send button not clickable at this viewport: ${JSON.stringify(probe)}`);
      await shot(page, "pizza-send-button-covered");
      await page.evaluate(() => document.querySelector("#ns-send").click());
    }
    log(`pizza chat sent: "${text}"`);
  };
  const chatText = () => textOf(page, "#ns-msgs");
  const clickConsents = async (label) => {
    let clicked = 0;
    for (const card of await page.$$(".ns-consent")) {
      let visible = false;
      try { visible = await card.isVisible(); } catch { continue; }
      if (!visible) continue;
      // The runtime's partner-consent card carries data-d="allow". The page's own cards
      // (9d0129d) do not: the quote consent's button reads "Ask for the price" and the
      // bring-your-own-key card's reads "Keep this site's model". Match those by text.
      // Never click "Use my own key" — the walk runs on the site-paid default model.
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
      if (label === "quote" && clicked === 0 && !flow.consentCardShot) {
        flow.consentCardShot = true;
        keep("flow", "consentCardText", (await card.innerText().catch(() => "")) || "");
        log(`consent card text: "${(texts.flow.consentCardText || "").replace(/\s+/g, " ").slice(0, 400)}"`);
        await shot(page, "pizza-consent-card");
      }
      await allow.click();
      clicked++;
      log(`${label}: clicked consent ${kind}`);
      await page.waitForTimeout(1200);
    }
    return clicked;
  };
  const clickReviewDialogs = async (label) => {
    let clicked = 0;
    for (const d of await page.$$("dialog.assistant-review")) {
      let visible = false;
      try { visible = await d.isVisible(); } catch { continue; }
      if (!visible) continue;
      if (!flow.reviewDialogShot) {
        flow.reviewDialogShot = true;
        keep("flow", "reviewDialogText", (await d.innerText().catch(() => "")) || "");
        log(`review dialog text: "${(texts.flow.reviewDialogText || "").replace(/\s+/g, " ").slice(0, 400)}"`);
        await shot(page, "pizza-authorize-dialog");
      }
      const confirm = await d.$("button:not(.assistant-decline)");
      if (!confirm) continue;
      try { await confirm.click({ timeout: 5000 }); } catch { continue; }
      clicked++;
      log(`${label}: confirmed review dialog`);
      await page.waitForTimeout(1200);
    }
    return clicked;
  };
  const livePopup = () => popups.find((p) => { try { return !p.isClosed() && p.url().includes("conveyor-courier.pages.dev"); } catch { return false; } });

  // Step 1 - ask for a quote, in the words a visitor would use after reading the page.
  // Only responses made after the message was sent count, so the page checks above
  // (which also call /api/quote) cannot be mistaken for the assistant's quote.
  const tQuote = Date.now();
  const mark = responses.length;
  const quoteRecorded = () => responses.slice(mark).some((r) => r.path === "/api/quote" && r.status === 200);
  await sendChat("Please ask Conveyor Courier for a quote to deliver this order.");
  flow.quoteFirstPromptWorked = false;
  for (const attempt of ["first", "second"]) {
    const end = Date.now() + 80000;
    while (Date.now() < end) {
      await clickConsents("quote");
      await clickReviewDialogs("quote");
      if (quoteRecorded()) break;
      await page.waitForTimeout(1500);
    }
    if (quoteRecorded()) { flow.quoteFirstPromptWorked = attempt === "first"; break; }
    keep("flow", `chatAfterQuoteAttempt_${attempt}`, (await chatText())?.slice(-900));
    if (attempt === "first") await sendChat("ask the courier for a delivery quote for this order.");
  }
  timings.quoteStepMs = Date.now() - tQuote;
  flow.quoteRecorded = quoteRecorded();
  log(`flow: quote recorded=${flow.quoteRecorded} firstPromptWorked=${flow.quoteFirstPromptWorked} in ${timings.quoteStepMs}ms`);
  await dumpTrace("quote");
  await page.waitForTimeout(6000);
  keep("flow", "chatAfterQuote", (await chatText())?.slice(-1500));
  await page.locator("#assistant").scrollIntoViewIfNeeded().catch(() => {});
  await shot(page, "pizza-quote");

  if (flow.quoteRecorded) {
    // The default waits 98 seconds after the quote, as the earlier runs did.
    // --peer-wait-ms 0 sends the hand-over request as soon as a visitor who answers
    // at once would, which is the case a judge is most likely to try.
    const quoteAt = Date.parse(responses.slice(mark).find((r) => r.path === "/api/quote" && r.status === 200).at);
    const remaining = Number(opt("peer-wait-ms", "98000")) - (Date.now() - quoteAt);
    if (remaining > 0) { log(`flow: waiting ${remaining}ms for the per-peer turn budget`); await page.waitForTimeout(remaining); }

    // Step 2 - agree to the fee and hand the delivery over.
    const tDispatch = Date.now();
    await sendChat("Yes, please go ahead and hand the delivery to the courier.");
    flow.dispatchFirstPromptWorked = false;
    const prompts = [
      "send the dispatch request again.",
      `Now complete the delivery hand-over for order ${orderId}. First call website_get_restaurant_state to read the current cart version, then call website_authorize_delivery with the quote this order already has, and then send the mandate's request to courier_dispatch verbatim. Do not request a new quote.`,
    ];
    for (let i = 0; i < prompts.length + 1 && !livePopup(); i++) {
      if (i > 0) {
        await dumpTrace(`dispatch-attempt-${i}`);
        keep("flow", `chatAfterDispatchAttempt_${i}`, (await chatText())?.slice(-900));
        await sendChat(prompts[i - 1]);
        await page.waitForTimeout(2000);
      }
      const end = Date.now() + 95000;
      while (Date.now() < end && !livePopup()) {
        await clickConsents("dispatch");
        await clickReviewDialogs("dispatch");
        const open = await page.$('button[data-d="open"]');
        if (open) {
          if (!flow.actionWindowShot) { flow.actionWindowShot = true; await shot(page, "pizza-action-window"); }
          await open.click().catch(() => {});
          log("dispatch: clicked action-window Open");
          await page.waitForTimeout(2500);
        }
        await page.waitForTimeout(1200);
      }
      if (livePopup()) { flow.dispatchFirstPromptWorked = i === 0; break; }
    }
    timings.dispatchStepMs = Date.now() - tDispatch;
    const wp = livePopup();
    log(`flow: write window ${wp ? "open" : "NOT opened"} firstPromptWorked=${flow.dispatchFirstPromptWorked} in ${timings.dispatchStepMs}ms`);

    if (wp) {
      flow.outcome = "window-opened";
      try {
        await wp.waitForLoadState("domcontentloaded", { timeout: 20000 }).catch(() => {});
        await wp.waitForSelector("#write-customerName", { timeout: 30000 });
        keep("flow", "windowUrl", wp.url());
        keep("flow", "windowTextBefore", (await wp.evaluate(() => document.body.innerText))?.slice(0, 1500));
        log(`write window text: "${(texts.flow.windowTextBefore || "").replace(/\s+/g, " ").slice(0, 600)}"`);
        await shot(wp, "courier-write-window");
        const tFill = Date.now();
        await wp.fill("#write-customerName", "Sam Lee");
        await wp.fill("#write-phone", "555-0142");
        await wp.fill("#write-address", "12 Ropewalk, Marrow Point");
        await shot(wp, "courier-write-window-filled");
        await wp.click('button[type="submit"]');
        log("write window: submitted");
        let done = false;
        const end = Date.now() + 50000;
        // Poll quickly: the window closes itself once the job is accepted, so the
        // confirmation panel is on screen for only a moment.
        while (Date.now() < end) {
          await page.waitForTimeout(400);
          let body = "";
          try { body = await wp.evaluate(() => document.body.innerText); } catch { body = "(closed)"; }
          if (/On the desk/i.test(body)) {
            done = true;
            timings.submitToConfirmationMs = Date.now() - tFill;
            keep("flow", "windowTextAfter", body.slice(0, 1200));
            log(`write window: confirmation seen after ${timings.submitToConfirmationMs}ms`);
            await shot(wp, "courier-write-window-done").catch(() => {});
            break;
          }
        }
        timings.fillAndSubmitMs = Date.now() - tFill;
        if (!done) keep("flow", "windowTextAfter", bodyAfter(wp));
        flow.outcome = done ? "dispatch-submitted" : "submitted-but-no-confirmation-seen";
        await shot(wp, "courier-write-window-done").catch(() => {});
      } catch (err) {
        flow.outcome = `window-error: ${err.message}`;
        log(`flow: write window error: ${err.message}`);
      }
      flow.dispatchResponses = responses.filter((r) => r.path.startsWith("/api/dispatch"));
      log(`flow: dispatch responses ${JSON.stringify(flow.dispatchResponses)}`);
    } else {
      flow.outcome = "no-window";
    }
    keep("flow", "chatAfterDispatch", (await chatText())?.slice(-2000));
    // --settle-ms N: the window stays open so the visitor can read its confirmation,
    // and the assistant records the job number in a later turn. Wait for the status
    // panel to show the desk's own status before reading it.
    const settleMs = Number(opt("settle-ms", "0")) || 0;
    const settleEnd = Date.now() + settleMs;
    let mandateText = "";
    while (Date.now() < settleEnd) {
      await page.waitForTimeout(3000);
      mandateText = (await textOf(page, "#delivery-mandate")) || "";
      if (/Delivery status/.test(mandateText)) break;
    }
    keep("pizza", "deliveryMandate", await textOf(page, "#delivery-mandate"));
    log(`pizza: delivery mandate text = "${(texts.pizza.deliveryMandate || "").slice(0, 400)}"`);
    const settleState = {
      waitedMs: settleMs ? Date.now() - (settleEnd - settleMs) : 0,
      statusShown: /Delivery status/.test(texts.pizza.deliveryMandate || ""),
      statusUnknown: /\bunknown\b/.test(texts.pizza.deliveryMandate || ""),
      cancelButtons: await page.locator("#delivery-mandate button", { hasText: "Cancel this delivery" }).count().catch(() => 0),
    };
    keep("flow", "settle", settleState);
    log(`pizza: delivery status after settling ${JSON.stringify(settleState)}`);
    await dumpTrace("dispatch-done");
    await page.locator("#assistant").scrollIntoViewIfNeeded().catch(() => {});
    await shot(page, "pizza-chat-after-dispatch");
    await page.locator("#receipts").scrollIntoViewIfNeeded().catch(() => {});
    await page.click("#refresh-receipts").catch(() => {});
    await page.waitForTimeout(4000);
    keep("pizza", "receiptsAfter", await textOf(page, "#receipts"));
    log(`pizza: receipts (after) = "${(texts.pizza.receiptsAfter || "").slice(0, 500)}"`);
    await shot(page, "pizza-receipts-after");
  }

  // The courier side after the hand-over.
  if (flow.outcome === "dispatch-submitted") {
    const after = await context.newPage();
    watch(after, "courier-after");
    await after.goto(COURIER, { waitUntil: "domcontentloaded", timeout: 45000 });
    await after.locator("#jobs").scrollIntoViewIfNeeded().catch(() => {});
    await after.click("#refresh-jobs");
    await after.waitForTimeout(3500);
    keep("courierAfter", "jobsList", (await textOf(after, "#jobs-list"))?.slice(0, 900));
    log(`courier after: jobs = "${(texts.courierAfter.jobsList || "").slice(0, 300)}"`);
    await shot(after, "courier-job-desk-after");
    await after.locator("#receipts").scrollIntoViewIfNeeded().catch(() => {});
    await after.click("#refresh-receipts").catch(() => {});
    await after.waitForTimeout(3500);
    keep("courierAfter", "receipts", (await textOf(after, "#receipts"))?.slice(0, 700));
    log(`courier after: receipts = "${(texts.courierAfter.receipts || "").slice(0, 300)}"`);
    await shot(after, "courier-receipts-after");
    await after.close();
  }
} else if (WITH_FLOW) {
  flow.outcome = "no-order-id";
  log("flow: skipped because the page order did not produce an order number");
}

async function bodyAfter(p) {
  try { return (await p.evaluate(() => document.body.innerText)).slice(0, 1200); } catch { return "(window closed)"; }
}

// Written once, whether the run finished or stopped on an error, so a run that stops
// early still leaves the log that belongs to its screenshots.
let flushed = false;
function flush() {
  if (flushed) {
    return;
  }
  flushed = true;
  writeFileSync(join(OUT, "walk-log.txt"), lines.join("\n") + "\n");
  writeFileSync(join(OUT, "metrics.json"), JSON.stringify({ mode: MODE, tz: TZ, run: RUN, flow, timings, texts, issues, responses }, null, 2));
  const counted = {};
  for (const i of issues) {
    const key = `${i.page}:${i.kind}`;
    counted[key] = (counted[key] || 0) + 1;
  }
  console.log(`issues: ${issues.length}`);
  console.log(`issue summary: ${JSON.stringify(counted)}`);
  console.log(`DONE flow outcome=${flow.outcome}`);
}
process.on("exit", flush);
flush();
await browser.close();
