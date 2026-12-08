// 代付提示修复的线上取证：部署后重截含状态栏的截图。
//
//   线上两站均为 publisher_funded 模式（manifest 声明），修复后应观察到：
//     - 状态栏显示 "Assistant connected to this page."（不再误报需要 key）
//     - 隐私说明切换为站点付费文案（"This site pays for its own LLM..."）
//
// 只读截图与读数，不新建订单、不改线上内容。证据落盘 docs/。
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";

const SITES = [
  { name: "pizza", url: "https://conveyor-pizza.pages.dev/" },
  { name: "courier", url: "https://conveyor-courier.pages.dev/" },
];
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const CONNECTED = "Assistant connected to this page.";
const FUNDED_NOTE = "This site pays for its own LLM, so no key is needed.";

const lines = [`post-fix live forensics - ${new Date().toISOString()}`, "Headless, alias domains, read-only, no new orders.", ""];
const log = (...a) => {
  const line = `[${new Date().toISOString()}] ${a.join(" ")}`;
  lines.push(line);
  console.log(line);
};

const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ["--no-first-run", "--no-default-browser-check", "--window-size=1920,1080", "--hide-crash-restore-bubble", "--force-device-scale-factor=1"],
});
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });

let failures = 0;
const fail = (msg) => { failures++; log(`FAIL: ${msg}`); };

try {
  for (const site of SITES) {
    log(`--- ${site.name} (${site.url}) ---`);
    const page = await context.newPage();
    try {
      await page.goto(site.url, { waitUntil: "domcontentloaded", timeout: 30000 });
      const status = await page.waitForFunction(() => {
        const el = document.querySelector("#assistant-status");
        if (!el) return null;
        const t = el.textContent.trim();
        return t && !t.startsWith("Connecting the assistant") ? t : null;
      }, null, { timeout: 60000 }).then(() => page.evaluate(() => document.querySelector("#assistant-status").textContent.trim()))
        .catch(() => null);
      const note = await page.evaluate(() => (document.querySelector("#assistant-privacy-note") || {}).textContent?.trim() || "");
      log(`status: "${status}"`);
      log(`note: "${note}"`);
      lines.push(`=== ${site.name} ===`);
      lines.push(`status: ${status}`);
      lines.push(`note: ${note}`);
      lines.push("");

      if (status !== CONNECTED) fail(`${site.name}: expected status "${CONNECTED}", got "${status}"`);
      else log(`${site.name}: live status shows connected - PASS`);
      if (!note.startsWith(FUNDED_NOTE)) fail(`${site.name}: expected funded note, got "${note}"`);
      else log(`${site.name}: live privacy note is site-pays wording - PASS`);

      // Screenshot with the assistant section (status line + privacy note) in frame.
      await page.locator("#assistant").scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(800);
      await page.screenshot({ path: `docs/m5-funded-status-${site.name}.png`, fullPage: true });
      log(`${site.name}: full-page screenshot saved to docs/m5-funded-status-${site.name}.png`);
    } catch (err) {
      fail(`${site.name}: ${err.message}`);
    } finally {
      await page.close();
    }
  }
} finally {
  await context.close();
  await browser.close();
}

log(`result: ${failures === 0 ? "ALL CHECKS PASS" : `${failures} FAILURE(S)`}`);
writeFileSync("docs/raw-m5-funded-shot.txt", lines.join("\n") + "\n");
process.exit(failures === 0 ? 0 : 1);
