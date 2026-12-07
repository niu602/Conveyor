// Idempotency: the three-outcome state machine, the read-back loop, and the digest.
// Run: node --test "D:/Conveyor/counter-kit/tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import {
  settleOutcome,
  confirmOutcome,
  requestDigest,
  ABSENT_READS,
} from "../idempotency.js";

/** A desk read answer that says the job landed. */
function recordedAnswer(jobId = "J-1") {
  return { ok: true, recorded: true, jobId, feeCents: 450 };
}

/** A desk read answer that says nothing landed under this key. */
function absentAnswer() {
  return { ok: true, recorded: false };
}

test("a read that says recorded settles to recorded with the job", () => {
  const out = settleOutcome(recordedAnswer());
  assert.equal(out.outcome, "recorded");
  assert.equal(out.job.jobId, "J-1");
});

test("a read that says absent settles to absent", () => {
  assert.equal(settleOutcome(absentAnswer()).outcome, "absent");
});

test("a refusal, a lost read and a missing boolean all stay unknown", () => {
  assert.equal(settleOutcome(null).outcome, "unknown");
  assert.equal(settleOutcome({ ok: false, reason: "no key" }).outcome, "unknown");
  assert.equal(settleOutcome({ ok: true }).outcome, "unknown");              // recorded missing
  assert.equal(settleOutcome({ ok: true, recorded: "yes" }).outcome, "unknown"); // not a boolean
  assert.equal(settleOutcome({}).outcome, "unknown");
});

test("a recorded read ends the read-back on the first attempt", async () => {
  let reads = 0;
  const out = await confirmOutcome(
    () => { reads += 1; return recordedAnswer(); },
    "opaque-key",
    { pollDelays: [1, 1], wait: () => Promise.resolve(), onTick: () => assert.fail("no tick after settle") },
  );
  assert.equal(out.outcome, "recorded");
  assert.equal(reads, 1);
});

test("two consecutive absent reads confirm the absence and stop", async () => {
  let reads = 0;
  const out = await confirmOutcome(
    () => { reads += 1; return absentAnswer(); },
    "opaque-key",
    { pollDelays: [1, 1], wait: () => Promise.resolve() },
  );
  assert.equal(out.outcome, "absent");
  assert.equal(reads, ABSENT_READS);
});

test("an absent read interrupted by an error resets the streak", async () => {
  const answers = [absentAnswer(), { ok: false }, absentAnswer(), absentAnswer()];
  let i = 0;
  const out = await confirmOutcome(
    () => answers[i++],
    "opaque-key",
    { pollDelays: [1, 1, 1], wait: () => Promise.resolve() },
  );
  assert.equal(out.outcome, "absent");
  assert.equal(i, 4, "the streak restarted after the error, so a fourth read was needed");
});

test("an all-unknown budget runs out as unknown, with the full read count", async () => {
  const delays = [1, 1];
  let reads = 0;
  const ticks = [];
  const out = await confirmOutcome(
    () => { reads += 1; return { ok: false }; },
    "opaque-key",
    { pollDelays: delays, wait: () => Promise.resolve(), onTick: (attempt, total) => ticks.push([attempt, total]) },
  );
  assert.equal(out.outcome, "unknown");
  assert.equal(reads, delays.length + 1);
  // onTick fires after every unsettled read, including the last one before the budget
  // runs out — the window's "Check 3 of 3" then gives way to the unknown panel.
  assert.deepEqual(ticks, [[1, 3], [2, 3], [3, 3]]);
});

test("the key reaches the caller's read unchanged, and is never parsed", async () => {
  const seen = [];
  await confirmOutcome(
    (key) => { seen.push(key); return recordedAnswer(); },
    "dispatch:DEMO-1:Q-xyz",
    { pollDelays: [], wait: () => Promise.resolve() },
  );
  assert.deepEqual(seen, ["dispatch:DEMO-1:Q-xyz"]);
});

test("requestDigest fingerprints the transaction, not the visitor", () => {
  const a = requestDigest({ quoteId: "Q-1", pizzaOrderRef: "DEMO-1", dropZone: "north", parcelSize: "small", itemCount: 2, expectedFeeCents: 450 });
  const b = requestDigest({ quoteId: "Q-1", pizzaOrderRef: "DEMO-1", dropZone: "north", parcelSize: "small", itemCount: 2, feeCents: 450 });
  const c = requestDigest({ quoteId: "Q-1", pizzaOrderRef: "DEMO-1", dropZone: "north", parcelSize: "small", itemCount: 2, expectedFeeCents: 460 });
  assert.equal(a, b, "expectedFeeCents and feeCents name the same fee");
  assert.notEqual(a, c, "a different fee is a different transaction");
  assert.equal(requestDigest({}).split("|").filter(Boolean).length, 0);
});
