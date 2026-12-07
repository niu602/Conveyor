// M4 段 4 第 6 条取证：签名钥真旋转后两代并存的活证据。
//
//   1. 线上 /api/pubkey 返回两代签名钥（新 kid 在前、旧 kid 在后）；
//   2. 跑腿站收据页在两代并存下逐张验签——旋转前签发的旧 kid 收据仍判 Verified。
//
// 只截图与读数，不改任何站点代码、不新建工单。证据落盘 docs/。
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";

const COURIER = "https://conveyor-courier.pages.dev";
const NEW_KID = "a2ojpdxvnryk8cvh";
const OLD_KID = "e9tenikxahzfu45m";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

const log = (...a) => console.log(`[${new Date().toISOString()}] ${a.join(" ")}`);
const lines = [`M4 rotation forensics - ${new Date().toISOString()}`, "Harness tools/m4-rotation-shot.mjs. Headless, live site only, no source change, no new jobs.", ""];

// ---- 1. key channel, straight from the wire ----
const pubkeyResp = await fetch(`${COURIER}/api/pubkey`);
const pubkey = await pubkeyResp.json();
const kids = (pubkey.keys || []).map((k) => k.kid);
log(`pubkey channel: ${kids.length} keys -> ${kids.join(", ")}`);
lines.push(`=== /api/pubkey (${COURIER}) ===`);
lines.push(JSON.stringify(pubkey, null, 2));
lines.push("");
if (kids[0] !== NEW_KID || !kids.includes(OLD_KID)) {
  log(`FAIL: expected ${NEW_KID} first and ${OLD_KID} present, got ${kids.join(", ")}`);
  lines.push(`FAIL: key channel is ${kids.join(", ")}`);
  writeFileSync("docs/raw-m4-rotation.txt", lines.join("\n"));
  process.exit(1);
}

const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ["--no-first-run", "--no-default-browser-check", "--window-size=1920,1080", "--hide-crash-restore-bubble", "--force-device-scale-factor=1"],
});
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });

try {
  // ---- 2. the key channel as a page renders it (two generations side by side) ----
  const keyPage = await context.newPage();
  await keyPage.goto(`${COURIER}/api/pubkey`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await keyPage.waitForTimeout(1500);
  await keyPage.screenshot({ path: "docs/m4-rotation-pubkey.png", fullPage: true });
  const renderedKeys = await keyPage.evaluate(() => document.body.innerText);
  log("pubkey page rendered, two kids on screen:", /a2ojpdxvnryk8cvh/.test(renderedKeys) && /e9tenikxahzfu45m/.test(renderedKeys));
  await keyPage.close();

  // ---- 3. the courier ledger: every pre-rotation receipt still verified ----
  const ledgerPage = await context.newPage();
  await ledgerPage.goto(`${COURIER}/#receipts`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await ledgerPage.waitForTimeout(2000);
  await ledgerPage.locator("#receipts").scrollIntoViewIfNeeded().catch(() => {});
  await ledgerPage.locator("#refresh-receipts").click().catch(() => {});
  await ledgerPage.waitForTimeout(3000);
  await ledgerPage.locator("#receipts-ledger").scrollIntoViewIfNeeded().catch(() => {});
  await ledgerPage.waitForTimeout(4500);
  const ledgerText = await ledgerPage.evaluate(() => (document.querySelector("#receipts-ledger") || {}).innerText || "");
  lines.push("=== courier ledger (#receipts-ledger innerText) ===");
  lines.push(ledgerText);
  lines.push("");
  log("ledger rendered:");
  for (const l of ledgerText.split("\n")) if (l.trim()) log(`  | ${l.trim()}`);
  await ledgerPage.screenshot({ path: "docs/m4-rotation-ledger.png", fullPage: true });

  // ---- 4. verdicts, read from the DOM rows ----
  // dataset.jobId serializes to the data-job-id attribute
  const rows = await ledgerPage.evaluate(() =>
    [...document.querySelectorAll("#receipts-ledger tr[data-job-id]")].map((tr) => ({
      jobId: tr.dataset.jobId,
      verdict: tr.dataset.verdict,
      text: tr.innerText.replace(/\s+/g, " "),
    })));
  const keyLine = await ledgerPage.evaluate(() => (document.querySelector(".ledger-keys") || {}).innerText || "");
  lines.push("=== per-row verdicts ===");
  for (const r of rows) lines.push(`${r.jobId} | ${r.verdict} | ${r.text}`);
  lines.push("");
  log(`published-keys line: ${keyLine.trim()}`);
  lines.push(`published-keys line: ${keyLine.trim()}`);

  const oldRows = rows.filter((r) => r.text.includes(OLD_KID));
  const oldVerified = oldRows.every((r) => r.verdict === "verified");
  const summary = (ledgerText.match(/^\d+ verified of \d+.*$/m) || [""])[0];
  log(`pre-rotation receipts (kid ${OLD_KID}): ${oldRows.length} rows, all verified = ${oldVerified}`);
  log(`summary line: ${summary}`);
  lines.push(`pre-rotation receipts with kid ${OLD_KID}: ${oldRows.length} row(s), all verified = ${oldVerified}`);
  lines.push(`ledger summary: ${summary}`);
  if (!oldRows.length) { log("FAIL: no pre-rotation receipts on the desk to judge"); lines.push("FAIL: no pre-rotation receipts on the desk"); }
  if (!oldVerified) { log("FAIL: a pre-rotation receipt did not verify after rotation"); lines.push("FAIL: pre-rotation receipts did not all verify"); }
  if (!/a2ojpdxvnryk8cvh/.test(keyLine) || !/e9tenikxahzfu45m/.test(keyLine)) { log("FAIL: ledger key line does not show both generations"); lines.push("FAIL: ledger key line missing a generation"); }
} catch (err) {
  log(`FATAL: ${err.message}`);
  lines.push(`FATAL: ${err.message}`);
} finally {
  await context.close();
  await browser.close();
}

writeFileSync("docs/raw-m4-rotation.txt", lines.join("\n"));
console.log("done. evidence: docs/raw-m4-rotation.txt, docs/m4-rotation-pubkey.png, docs/m4-rotation-ledger.png");
