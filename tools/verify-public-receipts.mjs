// Verify every receipt on the courier desk's public list with @niuzisen/counter-kit.
//
// This is the same data the pizza site's reconciliation page reads (pizza-site/receipt-ledger.js):
// the public key list at /api/pubkey and the signed receipts at /api/jobs?limit=20. The page
// verifies them in the visitor's browser; this script does the same check offline of the page,
// from a terminal, using the kit that signs and verifies them. It prints only counts, status
// codes, job numbers, key ids and timestamps — never a visitor's details, which the receipts
// do not carry anyway.
//
// Run:
//   node tools/verify-public-receipts.mjs
//   node tools/verify-public-receipts.mjs --base https://conveyor-courier.pages.dev --limit 20
//
// Exit code 0 only when every receipt read verifies against a key the desk publishes.

import { execFileSync } from "node:child_process";
import { verifyReceipt } from "../counter-kit/index.js";

const DEFAULT_BASE = "https://conveyor-courier.pages.dev";
const DEFAULT_LIMIT = 20;

/**
 * Parse the command-line options.
 *
 * :param argv: The arguments after the script name.
 * :return: {base, limit}.
 */
function parseArgs(argv) {
  let base = DEFAULT_BASE;
  let limit = DEFAULT_LIMIT;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--base" && argv[i + 1]) {
      base = argv[i + 1];
      i += 1;
    } else if (argv[i] === "--limit" && argv[i + 1]) {
      limit = Number(argv[i + 1]);
      i += 1;
    }
  }
  return { base: base.replace(/\/+$/, ""), limit };
}

/**
 * The commit the script was run from, and whether the tree was clean.
 *
 * :return: A one-line stamp for the first line of the evidence.
 */
function headStamp() {
  let head = "unknown";
  let dirty = "";
  try {
    head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
    const status = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim();
    dirty = status ? " (dirty)" : " (clean)";
  } catch {
    // Not in a git checkout; keep the stamp honest.
  }
  return `git HEAD ${head}${dirty}`;
}

/**
 * Judge one receipt the way the ledger page does.
 *
 * :param receipt: The job/receipt as the desk served it.
 * :param keys: Map from kid to the published public JWK.
 * :return: {verdict, kid}.
 */
async function checkReceipt(receipt, keys) {
  if (!receipt || !receipt.signature) return { verdict: "unsigned", kid: receipt?.kid || "" };
  const key = keys.get(receipt.kid);
  if (!key) return { verdict: "no-key", kid: receipt.kid || "" };
  let ok = false;
  try {
    ok = await verifyReceipt(key, receipt);
  } catch {
    ok = false;
  }
  return { verdict: ok ? "verified" : "changed", kid: receipt.kid || "" };
}

/**
 * Read the desk and verify every receipt, printing the evidence.
 *
 * :return: 0 when every receipt verified, 1 otherwise.
 */
async function main() {
  const { base, limit } = parseArgs(process.argv.slice(2));
  console.log(headStamp());
  console.log(`verify-public-receipts ${new Date().toISOString()}`);
  console.log(`desk ${base}`);
  console.log(`kit @niuzisen/counter-kit (this repository's counter-kit/)`);

  const keyResponse = await fetch(`${base}/api/pubkey`, { headers: { Accept: "application/json" } });
  console.log(`GET /api/pubkey -> ${keyResponse.status}`);
  if (!keyResponse.ok) {
    console.log("FAILED: the public key channel could not be read.");
    return 1;
  }
  const keyBody = await keyResponse.json();
  const keys = new Map();
  for (const entry of keyBody.keys || []) keys.set(entry.kid, entry);
  console.log(`keys published: ${keys.size} [${[...keys.keys()].join(", ")}]`);

  const jobsResponse = await fetch(`${base}/api/jobs?limit=${encodeURIComponent(limit)}`, { headers: { Accept: "application/json" } });
  console.log(`GET /api/jobs?limit=${limit} -> ${jobsResponse.status}`);
  if (!jobsResponse.ok) {
    console.log("FAILED: the receipt list could not be read.");
    return 1;
  }
  const jobsBody = await jobsResponse.json();
  const jobs = Array.isArray(jobsBody.jobs) ? jobsBody.jobs : [];
  console.log(`receipts read: ${jobs.length}`);

  const counts = { verified: 0, changed: 0, "no-key": 0, unsigned: 0 };
  for (const receipt of jobs) {
    const checked = await checkReceipt(receipt, keys);
    counts[checked.verdict] += 1;
    console.log(`${receipt.jobId || "(no job id)"} kid=${checked.kid || "-"} createdAt=${receipt.createdAt || "-"} verdict=${checked.verdict}`);
  }
  console.log(`counts: verified=${counts.verified} changed=${counts.changed} no-key=${counts["no-key"]} unsigned=${counts.unsigned}`);
  if (jobs.length === 0) {
    console.log("FAILED: the desk listed no receipts to verify.");
    return 1;
  }
  if (counts.verified !== jobs.length) {
    console.log("FAILED: not every receipt verified.");
    return 1;
  }
  console.log(`PASS: ${counts.verified}/${jobs.length} receipts verified against the published key(s).`);
  return 0;
}

process.exitCode = await main();
