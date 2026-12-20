// Run the community validators over our two live sites and record what each says.
//
// The five desks take a site address and check it: Agent Customs (safety checks),
// Agent Atlas (spec conformance and origins), Rayo (a search engine that checks
// sites too), TrustDesk (18 deterministic checks and a receipt) and Gatehouse
// (14 checks plus an instruction scan). Each is somebody else's site: the check
// reaches our pages, so the gateway's daily allowance is what it costs.
//
// Usage:
//   node tools/visibility-check.mjs --site conveyor-pizza --url https://conveyor-pizza.pages.dev/little_oven_pizza
//   node tools/visibility-check.mjs --site conveyor-courier --url https://conveyor-courier.pages.dev/courier_dispatch
// The output (a text report and a screenshot per desk) lands in
// F:/Conveyor/footage/visibility-2026-12-20/<site>/<desk>/
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : def;
};
const SITE = opt("site", "conveyor-pizza");
const URL_TO_CHECK = opt("url", "");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const OUT = join("F:/Conveyor/footage/visibility-2026-12-20", SITE);
mkdirSync(OUT, { recursive: true });

// Each desk: where the address goes, what the button says, and what to wait for.
// tab: a link to open first, for a desk that keeps the form behind a tab.
// expand: a summary to open after the check, to get the per-check list.
const DESKS = [
  { name: "agent-customs", url: "https://montbaga.github.io/agent-customs/", field: "#inspect-url", button: "Inspect a network", settle: 45000 },
  { name: "agent-atlas", url: "https://agent-atlas-phi.vercel.app/", field: "#check-url", button: "Check site", settle: 60000 },
  { name: "rayo", url: "https://akshit9162.github.io/rayo/", field: "input[type=search]:not(#job)", button: "Check", settle: 60000, expand: "Every check for" },
  { name: "trustdesk", url: "https://ghea12.github.io/trustdesk/", field: "#check-url", button: "Run the checks", settle: 45000 },
  { name: "gatehouse", url: "https://zuhairhalawa.github.io/gatehouse/", field: "#check-url", button: "Check", settle: 45000, tab: "Check a site" },
];

const browser = await chromium.launch({ headless: true, executablePath: CHROME, args: ["--no-first-run", "--no-default-browser-check"] });
const report = [];
for (const desk of DESKS) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-US" });
  const page = await ctx.newPage();
  const line = { desk: desk.name, url: desk.url, checked: URL_TO_CHECK };
  try {
    await page.goto(desk.url, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(7000);
    // Some desks keep the form behind a tab.
    if (desk.tab) {
      const tab = page.getByRole("link", { name: desk.tab, exact: false }).first();
      if (await tab.count()) {
        await tab.click({ timeout: 10000 }).catch(() => {});
        await page.waitForTimeout(2500);
      }
    }
    // The address field may sit behind a tab ("Check yours" on Rayo).
    const field = page.locator(desk.field).first();
    if (await field.count()) {
      await field.scrollIntoViewIfNeeded().catch(() => {});
      await field.fill(URL_TO_CHECK);
    } else {
      line.error = `no field ${desk.field}`;
    }
    const button = page.getByRole("button", { name: desk.button, exact: false }).first();
    if (await button.count()) {
      await button.scrollIntoViewIfNeeded().catch(() => {});
      await button.click({ timeout: 15000 });
      line.started = true;
    } else {
      line.error = `no button "${desk.button}"`;
    }
    await page.waitForTimeout(desk.settle);
    // A summary that lists the checks, opened so the per-check lines are in the text.
    if (desk.expand) {
      const summary = page.locator("summary", { hasText: desk.expand }).first();
      if (await summary.count()) {
        await summary.click({ timeout: 10000 }).catch(() => {});
        await page.waitForTimeout(2000);
      }
    }
    const text = await page.evaluate(() => document.body.innerText.replace(/[ \t]+/g, " "));
    line.text = text;
    await page.screenshot({ path: join(OUT, `${desk.name}.png`), fullPage: false });
    line.shot = `${desk.name}.png`;
    console.log(`=== ${desk.name}: ${line.error || "ran"}`);
    console.log(text.slice(0, 1500));
  } catch (error) {
    line.error = String(error).slice(0, 300);
    console.log(`=== ${desk.name}: FAILED ${line.error}`);
  }
  report.push(line);
  writeFileSync(join(OUT, `${desk.name}.txt`), `${line.checked}\n${desk.url}\n\n${line.text || line.error || ""}`, "utf8");
  await ctx.close();
}
writeFileSync(join(OUT, "summary.json"), JSON.stringify(report.map(({ text, ...rest }) => rest), null, 2), "utf8");
await browser.close();
console.log(`\nwritten to ${OUT}`);
