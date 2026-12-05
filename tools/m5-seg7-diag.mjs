// Diagnostic: read what the courier assistant actually says for "place the dispatch
// request." on the live site, so the seg7 probe's trigger wording can be fixed with
// evidence instead of guessing.
import { chromium } from "playwright-core";

const COURIER = "https://conveyor-courier.pages.dev";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ["--no-first-run", "--no-default-browser-check", "--disable-popup-blocking"],
});
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, acceptPopups: true });
const page = await context.newPage();
context.on("request", (r) => {
  const u = r.url();
  if (u.includes("conveyor-courier.pages.dev") && !u.includes("llm-gateway")) {
    console.log(`[req] ${r.method()} ${new URL(u).pathname}`);
  }
});
context.on("response", (r) => {
  const u = r.url();
  if (u.includes("conveyor-courier.pages.dev") && !u.includes("llm-gateway") && r.status() >= 400) {
    console.log(`[resp] ${r.status()} ${r.method()} ${new URL(u).pathname}`);
  }
});

await page.goto(`${COURIER}/#assistant`, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector("#ns-input", { timeout: 20000 });
console.log("loaded; local time now:", new Date().toString());

await page.fill("#ns-input", "place the dispatch request.");
await page.click("#ns-send");
console.log("sent: place the dispatch request.");

// Let it run a few rounds, clicking consents if they appear.
for (let i = 0; i < 20; i++) {
  await page.waitForTimeout(3000);
  const cards = await page.$$(".ns-consent");
  for (const card of cards) {
    const allow = await card.$('button[data-d="allow"]');
    if (allow) { await allow.click(); console.log("clicked consent"); }
  }
}

const chat = await page.evaluate(() => {
  const el = document.querySelector("#ns-msgs");
  return el ? el.innerText : "";
});
console.log("=== CHAT ===");
console.log(chat);
await page.screenshot({ path: "docs/m5-seg7-diag-chat.png", fullPage: true });
await browser.close();
