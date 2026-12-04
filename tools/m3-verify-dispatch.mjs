// M3 step 7.1 - post-dispatch acceptance checks in a real browser.
//
// Dependencies: playwright-core (not the full playwright package) driving the system
// Chrome at CHROME below. Install with: npm install playwright-core
// (no browser download is needed; the executablePath below points at the installed
// Chrome, so this script never fetches a bundled Chromium).
// After a live dispatch returned 201, verify the two remaining acceptance items:
//   1. the job is visible on the courier's own jobs page (#jobs-list),
//   2. the pizza site's receipts ledger verifies that job's signature in-browser
//      (#receipts-ledger row data-verdict="verified").
// Read-only: no visitor actions, no writes. Screenshots are written to docs/.
import { chromium } from "playwright-core";

const HEAD = process.env.EVIDENCE_HEAD || "unknown";
const JOB_ID = process.env.EVIDENCE_JOB || "";
const COURIER = "https://conveyor-courier.pages.dev/";
const PIZZA = "https://conveyor-pizza.pages.dev/";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

if (!JOB_ID) {
  console.log("ERROR: set EVIDENCE_JOB to the dispatched job id");
  process.exit(2);
}

const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ["--no-first-run", "--no-default-browser-check", "--disable-popup-blocking"],
});
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const page = await context.newPage();

let jobsOk = false;
let receiptsOk = false;
try {
  // ---- 1. The courier's jobs page lists the job ----
  await page.goto(`${COURIER}#jobs`, { waitUntil: "domcontentloaded", timeout: 30000 });
  // The page loads the desk's jobs only when its own refresh button is pressed.
  const refresh = await page.$("#refresh-jobs");
  if (refresh) {
    await refresh.click();
    console.log("clicked #refresh-jobs");
  }
  const jobsDeadline = Date.now() + 30000;
  let jobsText = "";
  while (Date.now() < jobsDeadline) {
    jobsText = await page.textContent("#jobs-list").catch(() => "");
    if (jobsText.includes(JOB_ID)) break;
    await page.waitForTimeout(2000);
  }
  jobsOk = jobsText.includes(JOB_ID);
  console.log(`jobs page: ${jobsOk ? "VISIBLE" : "MISSING"} (${JOB_ID})`);
  if (jobsText) console.log(`  jobs-list text: ${jobsText.trim().slice(0, 200).replace(/\s+/g, " ")}`);
  await page.screenshot({ path: `docs/m3-jobs-page-${HEAD}.png`, fullPage: true });
  console.log(`screenshot: docs/m3-jobs-page-${HEAD}.png`);

  // ---- 2. The pizza receipts ledger verifies the job's signature ----
  await page.goto(`${PIZZA}#receipts`, { waitUntil: "domcontentloaded", timeout: 30000 });
  const ledgerDeadline = Date.now() + 30000;
  let rowVerdict = null;
  let summary = "";
  while (Date.now() < ledgerDeadline) {
    summary = await page.textContent(".ledger-summary").catch(() => "");
    rowVerdict = await page
      .getAttribute(`#receipts-ledger tr[data-job-id="${JOB_ID}"]`, "data-verdict")
      .catch(() => null);
    if (rowVerdict) break;
    await page.waitForTimeout(2000);
  }
  receiptsOk = rowVerdict === "verified";
  console.log(`receipts ledger: ${receiptsOk ? "VERIFIED" : `verdict=${rowVerdict || "no row"}`} for ${JOB_ID}`);
  if (summary) console.log(`  ledger summary: ${summary}`);
  await page.screenshot({ path: `docs/m3-receipts-verified-${HEAD}.png`, fullPage: true });
  console.log(`screenshot: docs/m3-receipts-verified-${HEAD}.png`);
} catch (err) {
  console.log(`ERROR: ${err.message}`);
} finally {
  await browser.close();
}

console.log(`DONE jobs=${jobsOk} receipts=${receiptsOk}`);
process.exit(jobsOk && receiptsOk ? 0 : 1);
