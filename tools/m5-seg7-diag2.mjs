// M3 step 8.1 - diagnostic: what does the model say when asked to confirm a dispatch
// with a desk-probed quote on the live courier site (clock pinned, headless).
import { chromium } from "playwright-core";

const COURIER = "https://conveyor-courier.pages.dev";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PINNED_CLOCK = "2026-12-04T20:30:00+08:00";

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

const page = await context.newPage();
await page.goto(`${COURIER}/#assistant`, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#ns-input", { timeout: 20000 });
console.log(`page clock now: ${await page.evaluate(() => new Date().toISOString())}`);

// Probe a quote straight from the desk (node fetch, outside the browser).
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

// Give the model a couple of turns, clicking anything that appears.
const end = Date.now() + 90000;
while (Date.now() < end) {
  const cards = await page.$$(".ns-consent");
  for (const card of cards) {
    const allow = await card.$('button[data-d="allow"]');
    if (allow) { await allow.click(); console.log("clicked consent"); await page.waitForTimeout(1500); }
  }
  const openBtn = await page.$('button[data-d="open"]');
  if (openBtn) { await openBtn.click(); console.log("clicked Open"); }
  await page.waitForTimeout(3000);
}

const chat = await page.evaluate(() => document.querySelector("#ns-msgs")?.innerText || "");
console.log("=== CHAT ===");
console.log(chat);
await page.screenshot({ path: "docs/m5-seg7-diag2-chat.png", fullPage: true });
await browser.close();
