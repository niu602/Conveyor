// M3 step 8.1 - diagnostic 3: what tools does the courier page's model actually get?
// Intercepts the llm-gateway request bodies (the tools array is sent with them) and
// reads the model's full reply to a confirm-style request.
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";

const COURIER = "https://conveyor-courier.pages.dev";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PINNED_CLOCK = "2026-12-04T20:30:00+08:00";

const gatewayBodies = [];
const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ["--no-first-run", "--no-default-browser-check", "--disable-popup-blocking"],
});
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  acceptPopups: true,
});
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

context.on("request", (r) => {
  const url = r.url();
  if (!url.includes("/llm-gateway")) return;
  try {
    const data = r.postData();
    if (data) gatewayBodies.push({ at: new Date().toISOString(), data });
  } catch { /* ignore */ }
});

const page = await context.newPage();
await page.goto(`${COURIER}/#assistant`, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#ns-input", { timeout: 20000 });
console.log(`page clock now: ${await page.evaluate(() => new Date().toISOString())}`);

const probe = await fetch(`${COURIER}/api/quote`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ dropZone: "north", parcelSize: "small", itemCount: 1 }),
});
const q = await probe.json();
console.log(`probed quote: ${q.quoteId} fee ${q.feeCents}`);

await page.fill("#ns-input", `Place the dispatch request. The desk already holds quote ${q.quoteId} at ${q.feeCents} cents. Order ref DEMO-8100000000001, drop zone north, parcel size small, 1 item, item summary "1 items". Call website_confirm_dispatch with quoteId="${q.quoteId}", expectedFeeCents=${q.feeCents}, dropZone="north", parcelSize="small", itemCount=1, pizzaOrderRef="DEMO-8100000000001", itemSummary="1 items". Do not request a new quote.`);
await page.click("#ns-send");
console.log("sent the confirm request");

// Wait long enough for the model to finish its turns (flash can be slow).
await page.waitForTimeout(120000);

const chat = await page.evaluate(() => document.querySelector("#ns-msgs")?.innerText || "");
console.log("=== CHAT ===");
console.log(chat);

// Extract the tool names from each gateway request body.
const toolLists = [];
for (const b of gatewayBodies) {
  try {
    const body = JSON.parse(b.data);
    const tools = body.tools || [];
    toolLists.push({ at: b.at, tools: tools.map((t) => t.function?.name || t.name) });
  } catch {
    toolLists.push({ at: b.at, tools: ["(unparseable)"] });
  }
}
console.log("=== GATEWAY TOOL LISTS ===");
for (const t of toolLists) console.log(`${t.at}: ${JSON.stringify(t.tools)}`);

writeFileSync("docs/raw-m5-seg7-diag3.txt", [
  `M3 8.1 diag3 - tool visibility on the courier page - ${new Date().toISOString()}`,
  `Quote probed: ${q.quoteId} fee ${q.feeCents}`,
  "",
  "=== gateway request tool lists ===",
  ...toolLists.map((t) => `${t.at}: ${JSON.stringify(t.tools)}`),
  "",
  "=== chat transcript ===",
  chat,
  "",
].join("\n"), "utf8");
console.log("raw: docs/raw-m5-seg7-diag3.txt");
await browser.close();
