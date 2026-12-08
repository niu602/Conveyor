// 代付提示修复的本地双模式行为验证。
//
//   场景 A · 代付模式：真实 manifest（publisher_funded: true）——状态栏应显示
//     "Assistant connected to this page."（不是 needs-key），隐私说明切换为
//     站点付费文案。
//   场景 B · BYOK 模式：路由拦截把 manifest 的 publisher_funded 改为 false——
//     无 key 时状态栏应显示 "Assistant needs your AI provider key..."，隐私说明
//     保留页面原文。
//
// 只读验证，不改站点代码、不发请求到线上网关之外。结果写 docs/raw-m5-funded-byok-check.txt。
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const SITES = [
  { dir: "pizza-site", name: "pizza", url: (port) => `http://127.0.0.1:${port}/pizza/` },
  { dir: "courier-site", name: "courier", url: (port) => `http://127.0.0.1:${port}/courier/` },
];

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml" };

const lines = [];
const log = (...a) => {
  const line = `[${new Date().toISOString()}] ${a.join(" ")}`;
  lines.push(line);
  console.log(line);
};

// ---- tiny static file server: /pizza/* -> pizza-site, /courier/* -> courier-site ----
const server = createServer(async (req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const seg = urlPath.split("/").filter(Boolean)[0];
  const siteDir = seg === "courier" ? "courier-site" : seg === "pizza" ? "pizza-site" : null;
  let rel = urlPath.replace(/^\/(pizza|courier)(\/|$)/, "/");
  if (rel === "/" || rel === "\\") rel = "/index.html";
  if (!siteDir) { res.writeHead(404).end("no site at this path"); return; }
  const file = join(ROOT, siteDir, ...rel.split(/[/\\]/).filter(Boolean));
  if (!file.startsWith(join(ROOT, siteDir))) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const PORT = server.address().port;
log(`static server on 127.0.0.1:${PORT}, serving ${ROOT}`);

const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ["--no-first-run", "--no-default-browser-check", "--window-size=1280,900", "--hide-crash-restore-bubble", "--force-device-scale-factor=1"],
});

let failures = 0;
const fail = (msg) => { failures++; log(`FAIL: ${msg}`); };

try {
  for (const site of SITES) {
    for (const mode of ["funded", "byok"]) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      if (mode === "byok") {
        // Flip the manifest before the page loads it: publisher_funded true -> false.
        await context.route("**/agent-manifest.json", async (route) => {
          const body = JSON.parse(await (await route.fetch()).text());
          body.llm_router.publisher_funded = false;
          await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
        });
      }
      log(`--- ${site.name} / ${mode} mode ---`);
      try {
        await page.goto(site.url(PORT), { waitUntil: "domcontentloaded", timeout: 30000 });
        // Wait for the boot result to land in the status line.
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

        const connectedText = "Assistant connected to this page.";
        const needsKeyText = "Assistant needs your AI provider key. Add it in AI model settings below.";
        const fundedNote = "This site pays for its own LLM, so no key is needed.";
        const byokNote = "Your messages and this page's data go to the LLM provider you choose in the settings below.";

        if (mode === "funded") {
          if (status !== connectedText) fail(`${site.name}/funded: expected status "${connectedText}", got "${status}"`);
          else log(`${site.name}/funded: status shows connected (publisherFundedLLM counted) - PASS`);
          if (!note.startsWith(fundedNote)) fail(`${site.name}/funded: expected funded note, got "${note}"`);
          else log(`${site.name}/funded: privacy note switched to site-pays wording - PASS`);
        } else {
          if (status !== needsKeyText) fail(`${site.name}/byok: expected needs-key status, got "${status}"`);
          else log(`${site.name}/byok: status shows needs-key (publisherFunded false, no key) - PASS`);
          if (!note.startsWith(byokNote)) fail(`${site.name}/byok: expected original note, got "${note}"`);
          else log(`${site.name}/byok: privacy note kept the page's own words - PASS`);
        }
      } catch (err) {
        fail(`${site.name}/${mode}: ${err.message}`);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  server.close();
}

log(`result: ${failures === 0 ? "ALL CHECKS PASS" : `${failures} FAILURE(S)`}`);
writeFileSync(join(ROOT, "docs/raw-m5-funded-byok-check.txt"), lines.join("\n") + "\n");
process.exit(failures === 0 ? 0 : 1);
