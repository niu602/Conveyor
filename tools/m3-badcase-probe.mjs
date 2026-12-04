// M3 Stage 1 §6 item 7 - live bad-case evidence: invalid network & composition cycle.
//
// Dependencies: playwright-core (not the full playwright package) driving the system
// Chrome at CHROME below. Install with: npm install playwright-core
// (no browser download is needed; the executablePath below points at the installed
// Chrome, so this script never fetches a bundled Chromium).
//
// Read-only / rejection-only probes against the LIVE deployed runtime, driven through
// the runtime's own debugging handle window.__nsweb.engine (exposed by runtime/index.js
// "for debugging / e2e tests"). No production file is modified and no write action is
// triggered on either site.
//
//  (a1) invalid network reference: resolve a network name that does not exist at the
//       allowed live peer origin -> the fail-closed guard refuses with a visible error.
//  (a2) damaged network: the live runtime fetch-and-compiles a deliberately broken
//       network served by a local HTTPS fixture (self-signed cert, CORS-open) -> the
//       compile-time validation gate refuses it with "failed validation". The local
//       fixture is test scaffolding; the fetch/compile/validate guard is the live
//       deployed code. A synthetic sourceManifest with peer_policy mode "open" is passed
//       to the per-hop policy gate so the probe can reach the validation gate (the
//       policy gate itself is a separate guard, already evidenced as "denied origin").
//  (b) composition cycle: a call chain that already contains the target peer -> the
//       cycle guard refuses with COMPOSITION_CYCLE before any fetch or model call.
//
// Afterwards a usability probe confirms the page is still intact. None of these paths
// reach the LLM client, so no model calls are made; the run records the gateway usage
// counters before/after to show that (done by the caller, see docs/m3-badcase-evidence.md).
import { chromium } from "playwright-core";
import { createServer } from "node:https";
import { readFileSync, writeFileSync } from "node:fs";

const HEAD = process.env.EVIDENCE_HEAD || "unknown";
const PIZZA = "https://conveyor-pizza.pages.dev/";
const COURIER = "https://conveyor-courier.pages.dev";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const CERT = process.env.BADCASE_CERT || "C:/Users/lenovo/AppData/Local/Temp/badcase-cert.pem";
const KEY = process.env.BADCASE_KEY || "C:/Users/lenovo/AppData/Local/Temp/badcase-key.pem";
const RAW_LOG = "docs/raw-m3-badcase-live.txt";

const recorder = [];
const log = (...a) => {
  const line = `[${new Date().toISOString()}] ${a.join(" ")}`;
  console.log(line);
  recorder.push(line);
};

// ---- local fixture: a deliberately broken published network (test scaffolding) ----
const fixture = createServer(
  { cert: readFileSync(CERT), key: readFileSync(KEY) },
  (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (req.url === "/agent-manifest.json") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({
        brand: "broken-fixture",
        networks: [{ name: "broken_net", hocon: "broken.hocon" }],
      }));
    } else if (req.url === "/broken.hocon") {
      res.setHeader("Content-Type", "text/plain");
      // Structurally invalid: no tools array, no front-man agent.
      res.end('name = "broken_net"\n');
    } else {
      res.statusCode = 404;
      res.end("not found");
    }
  },
);
const port = await new Promise((resolve) =>
  fixture.listen(0, "127.0.0.1", () => resolve(fixture.address().port)));
const FIXTURE = `https://127.0.0.1:${port}`;
log(`broken-network fixture listening on ${FIXTURE} (self-signed, CORS-open)`);

const browser = await chromium.launch({
  headless: true,
  executablePath: CHROME,
  args: ["--no-first-run", "--no-default-browser-check", "--disable-popup-blocking"],
});
const context = await browser.newContext({
  viewport: { width: 1920, height: 1080 },
  acceptPopups: true,
  ignoreHTTPSErrors: true, // the fixture uses a self-signed cert
});

const page = await context.newPage();
log(`opening live pizza site ${PIZZA} (HEAD ${HEAD})`);
await page.goto(PIZZA, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => !!window.__nsweb?.engine, null, { timeout: 30000 });
log("runtime booted; window.__nsweb.engine available");

const results = {};

// ---- (a1) invalid network reference at the allowed live peer origin ----
log("probe (a1): resolve a network name that does not exist at the live courier origin");
results.a1 = await page.evaluate(async (courier) => {
  const engine = window.__nsweb.engine;
  try {
    await engine.resolveRemote(`${courier}/no_such_network`, [], null, engine.top.manifest);
    return { fired: false, note: "guard did NOT fire" };
  } catch (err) {
    return { fired: true, code: err.code || null, message: err.message };
  }
}, COURIER);
log(`(a1) result: ${JSON.stringify(results.a1)}`);

// ---- (a2) damaged network: live validation gate against the broken fixture ----
log("probe (a2): live runtime compiles a deliberately broken network from the local fixture");
results.a2 = await page.evaluate(async (fixtureUrl) => {
  const engine = window.__nsweb.engine;
  const syntheticManifest = { peer_policy: { mode: "open" } }; // test scaffolding for the per-hop policy gate
  try {
    await engine.resolveRemote(`${fixtureUrl}/broken_net`, [], null, syntheticManifest);
    return { fired: false, note: "validation gate did NOT fire" };
  } catch (err) {
    return { fired: true, code: err.code || null, message: err.message };
  }
}, FIXTURE);
log(`(a2) result: ${JSON.stringify(results.a2)}`);

// Render (a) results into the page DOM for screenshot evidence, then capture.
await page.evaluate((text) => {
  const old = document.getElementById("badcase-results");
  if (old) old.remove();
  const pre = document.createElement("pre");
  pre.id = "badcase-results";
  pre.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:99999;background:#fff;border:3px solid #b00;padding:12px;font-size:14px;max-width:820px;white-space:pre-wrap;box-shadow:0 2px 10px rgba(0,0,0,.3)";
  pre.textContent = text;
  document.body.append(pre);
}, [
  "PROBE RESULTS (a) invalid network",
  JSON.stringify({ a1: results.a1, a2: results.a2 }, null, 2),
].join("\n"));
await page.screenshot({ path: "docs/m3-badcase-invalid-network.png" });
log("screenshot saved: docs/m3-badcase-invalid-network.png");

// ---- (b) composition cycle ----
log("probe (b): resolve the courier network with a chain that already contains it");
results.b = await page.evaluate(async (courier) => {
  const engine = window.__nsweb.engine;
  // The chain a real pizza -> courier -> pizza loop would carry.
  const chain = [
    "https://conveyor-pizza.pages.dev::little_oven_pizza",
    `${courier}::courier_dispatch`,
  ];
  try {
    await engine.resolveRemote(`${courier}/courier_dispatch`, chain, null, engine.top.manifest);
    return { fired: false, note: "cycle guard did NOT fire" };
  } catch (err) {
    return { fired: true, code: err.code || null, message: err.message };
  }
}, COURIER);
log(`(b) result: ${JSON.stringify(results.b)}`);

await page.evaluate((text) => {
  const pre = document.getElementById("badcase-results");
  pre.textContent = text;
}, [
  "PROBE RESULT (b) composition cycle",
  JSON.stringify({ b: results.b }, null, 2),
].join("\n"));
await page.screenshot({ path: "docs/m3-badcase-composition-cycle.png" });
log("screenshot saved: docs/m3-badcase-composition-cycle.png");

// ---- page usability after the refusals ----
log("probe: page still usable after the refusals (no model call involved)");
results.usable = await page.evaluate(() => {
  const engine = window.__nsweb.engine;
  const actions = engine.actions.catalog({ base: engine.top.base, network: engine.top.network.name });
  return {
    topNetwork: engine.top.network.name,
    actionCount: actions.length,
    chatMounted: !!document.querySelector(".ns-chat, input, textarea"),
    actionStatusMounted: !!document.querySelector(".ns-action-status"),
  };
});
log(`usability: ${JSON.stringify(results.usable)}`);
await page.evaluate(() => { document.getElementById("badcase-results")?.remove(); });
await page.screenshot({ path: "docs/m3-badcase-page-usable.png" });
log("screenshot saved: docs/m3-badcase-page-usable.png");

await browser.close();
fixture.close();

writeFileSync(RAW_LOG, [
  `# M3 bad-case live evidence run`,
  `# HEAD: ${HEAD}`,
  `# Runtime: live conveyor-pizza.pages.dev, driven via window.__nsweb.engine`,
  `# Fixture: ${FIXTURE} (local, self-signed, CORS-open; broken hocon: no tools array, no front-man)`,
  ...recorder,
  "",
  `# RESULTS`,
  JSON.stringify(results, null, 2),
  "",
].join("\n"), "utf8");
log(`raw log saved: ${RAW_LOG}`);

// Verdict: every guard must have fired with the expected shape.
const ok =
  results.a1.fired && /No published network named 'no_such_network'/.test(results.a1.message || "") &&
  results.a2.fired && /failed validation/.test(results.a2.message || "") &&
  results.b.fired && results.b.code === "COMPOSITION_CYCLE" &&
  /composition cycle detected/.test(results.b.message || "") &&
  results.usable.actionCount > 0 && results.usable.chatMounted;
log(ok ? "VERDICT: all three guards fired as expected; page remains usable" : "VERDICT: FAIL - see results above");
process.exit(ok ? 0 : 1);
