// Uptime probe: the six public agentic files on each site, plus the desk's health endpoint.
//
//   node tools/uptime-probe.mjs                     probe the local sites
//   node tools/uptime-probe.mjs --base pizza=https://... --base courier=https://...
//   node tools/uptime-probe.mjs --json              one machine-readable line per target
//
// This exists so the hourly check is a script that was run BEFORE the deploy, not a promise
// made after it. Exit code is non-zero when any target fails, which is what a scheduled job
// needs to decide whether to notify.
//
// It reads only public files. No key, no visitor data, no write.
const args = process.argv.slice(2);
const asJson = args.includes("--json");

/**
 * Read a --base name=origin pair.
 *
 * :param name: The site name.
 * :param fallback: The origin to use when the flag is absent.
 * :return: The origin, without a trailing slash.
 */
function base(name, fallback) {
  const index = args.indexOf("--base");
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--base" && args[i + 1] && args[i + 1].startsWith(`${name}=`)) {
      return args[i + 1].slice(name.length + 1).replace(/\/+$/, "");
    }
  }
  return fallback;
}

const SITES = [
  { name: "pizza", origin: base("pizza", "http://127.0.0.1:8084"), network: "little_oven_pizza.network.json" },
  { name: "courier", origin: base("courier", "http://localhost:8085"), network: "courier_dispatch.network.json" },
];

/** The six files another agent must be able to read to use the site at all. */
const PUBLIC_FILES = (site) => [
  "/agent-manifest.json",
  `/${site.network}`,
  "/links.json",
  "/agent-mcp.json",
  "/.well-known/nsdeploy.json",
  "/.well-known/nsdeploy-agent.json",
];

/**
 * Fetch one target and say whether it is usable.
 *
 * :param url: The full URL.
 * :param label: A short name for the log.
 * :return: A promise of {label, url, ok, status, ms, note}.
 */
async function probe(url, label) {
  const started = Date.now();
  try {
    const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15000) });
    const ms = Date.now() - started;
    const text = await response.text();
    let note = "";
    let ok = response.status === 200;
    if (ok) {
      try {
        const body = JSON.parse(text);
        if (label === "health") ok = body.ok === true;
        else if (body && typeof body === "object" && Object.keys(body).length === 0) { ok = false; note = "empty JSON"; }
      } catch {
        ok = false;
        note = "not JSON";
      }
    }
    return { label, url, ok, status: response.status, ms, note };
  } catch (error) {
    return { label, url, ok: false, status: 0, ms: Date.now() - started, note: String(error && error.message || error).slice(0, 120) };
  }
}

const results = [];
for (const site of SITES) {
  for (const path of PUBLIC_FILES(site)) {
    results.push(await probe(`${site.origin}${path}`, `${site.name}${path}`));
  }
}
// The desk answers on the courier origin once it is a Pages Function; locally it is 8086.
const deskOrigin = base("desk", SITES[1].origin.includes("pages.dev") ? SITES[1].origin : "http://127.0.0.1:8086");
results.push(await probe(`${deskOrigin}/api/health`, "health"));

const failed = results.filter((entry) => !entry.ok);
if (asJson) {
  for (const entry of results) console.log(JSON.stringify(entry));
} else {
  for (const entry of results) {
    console.log(`${entry.ok ? "ok  " : "FAIL"} ${String(entry.status).padStart(3)} ${String(entry.ms).padStart(5)}ms ${entry.label}${entry.note ? ` — ${entry.note}` : ""}`);
  }
}
console.log(JSON.stringify({ checked: results.length, failed: failed.length, at: new Date().toISOString() }));
process.exit(failed.length === 0 ? 0 : 1);