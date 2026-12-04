// Source-level regression tests for the M3 live dispatch capture script
// (tools/m3-live-dispatch.mjs). The script itself needs a live two-site deployment and a
// real browser, so it cannot run inside the unit suite. What can — and must — be locked in
// here is the structure that the capture rounds proved to matter:
//
//   1. the dispatch prompt's quote reference is taken from the AUTHORITATIVE desk probe
//      (context.request.post against /api/quote), with the chat transcript only as a
//      fallback for when the probe fails;
//   2. the 90-second peer budget-window wait between the quote message and the dispatch
//      message is present — without it the dispatch call is refused with
//      "the network was already consulted for this query".
//
// Run: node --test tools/m3-live-dispatch.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const SOURCE = await readFile(new URL("./m3-live-dispatch.mjs", import.meta.url), "utf8");

test("the desk probe is the authoritative quote source, before any chat fallback", () => {
  // The probe (context.request.post to /api/quote) must exist and must be assigned to
  // qId directly: quoteId and feeCents come from the probe's own response body.
  assert.match(SOURCE, /context\.request\.post\(\s*`\$\{COURIER\}\/api\/quote`/,
    "The dispatch prompt no longer probes the desk's /api/quote endpoint.");
  assert.match(SOURCE, /qId = body\.quoteId/,
    "The probe's quoteId is no longer assigned to qId: the probe is not authoritative.");
  assert.match(SOURCE, /qFeeCents = body\.feeCents/,
    "The probe's feeCents is no longer assigned to qFeeCents.");

  // The probe must be attempted FIRST, and the chat-transcript extraction only as a
  // fallback inside a guard that runs only when the probe yielded nothing.
  const probeAt = SOURCE.indexOf("context.request.post(`${COURIER}/api/quote`");
  const fallbackAt = SOURCE.indexOf("extractQuoteId(await readChatText())");
  assert.ok(probeAt >= 0, "The desk probe call is missing from the script.");
  assert.ok(fallbackAt > probeAt,
    "The chat-transcript fallback must come after the desk probe (probe first, chat only as fallback).");
  assert.match(SOURCE, /if \(!qId\) \{\s*\/\/ Fallback only: the chat transcript/,
    "The chat fallback is no longer guarded by an if (!qId) block marked as fallback.");
  assert.match(SOURCE, /quoteSource = "desk-probe"/,
    "The log no longer records the desk probe as the quote source.");
  assert.match(SOURCE, /quoteSource = "chat-fallback"/,
    "The log no longer records when the weaker chat-fallback source was used.");
});

test("the 90-second peer budget-window wait between quote and dispatch is intact", () => {
  // The runtime allows one courier call per 90-second composition. The script must
  // record when the quote response arrived and then wait out the window before sending
  // the dispatch message. All three pieces are required: the record, the 95000ms window
  // arithmetic, and the wait itself.
  assert.match(SOURCE, /const quoteRecordedAt = Date\.now\(\)/,
    "The quote record time is missing: the budget window cannot be computed.");
  assert.match(SOURCE, /const budgetWait = 95000 - \(Date\.now\(\) - quoteRecordedAt\)/,
    "The 95000ms budget-window arithmetic was removed or altered.");
  assert.match(SOURCE, /if \(budgetWait > 0\) \{[\s\S]*?await page\.waitForTimeout\(budgetWait\)/,
    "The script no longer waits out the peer budget window before the dispatch message.");
  assert.match(SOURCE, /maxCallsPerPeer=1/,
    "The comment stating the one-call-per-peer budget rule was dropped.");
});

test("the run records which quote source was actually used", () => {
  // The raw evidence must carry the source so a reviewer can tell an authoritative
  // probe from a weaker chat extraction without reading the console.
  assert.match(SOURCE, /source: \$\{quoteSource\}/,
    "The raw log no longer records the quote source used for the dispatch.");
});
