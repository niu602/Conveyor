// Contract tests: the kit as published and the counter-worker desk template, talking
// over a real local HTTP server — real DeskStore, real signer generated in-process.
// Nothing here is mocked: a change in the desk's response shape must turn these red.
// Run: node --test "D:/Conveyor/counter-kit/tests/*.test.mjs"
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer } from "node:http";
import {
  verifyReceipt,
  verifyCompletion,
  confirmOutcome,
  generateKeyPair,
} from "../index.js";
import { fetch as deskFetch } from "../../counter-worker/worker/index.js";
import { DeskStore } from "../../counter-worker/worker/store.js";

// ---- The desk over real HTTP: counter-worker's router, an in-memory store, a fresh key ----
const pair = await generateKeyPair();
const env = {
  store: new DeskStore(),
  RECEIPT_PRIVATE_KEY: JSON.stringify(pair.privateJwk),
  RECEIPT_RETIRED_PUBLIC_KEYS: "[]",
};
const deskServer = createServer(async (req, res) => {
  const body =
    req.method === "POST"
      ? await new Promise((resolve) => {
          let raw = "";
          req.on("data", (chunk) => (raw += chunk));
          req.on("end", () => resolve(raw));
        })
      : undefined;
  const request = new Request(`http://desk.local${req.url}`, {
    method: req.method,
    headers: { "Content-Type": "application/json" },
    body,
  });
  const response = await deskFetch(request, env, {});
  res.writeHead(response.status, { "Content-Type": "application/json" });
  res.end(await response.text());
});
await new Promise((resolve) => deskServer.listen(8792, "127.0.0.1", resolve));
after(() => {
  deskServer.close();
});
const DESK = "http://127.0.0.1:8792";

/** Real HTTP call against the desk, the way a browser or another site would. */
async function call(method, path, body) {
  const response = await fetch(`${DESK}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

/** One quote, cached for the whole file. */
let quoted = null;
async function getQuote() {
  if (!quoted) {
    const response = await call("POST", "/api/quote", { dropZone: "north", parcelSize: "small", itemCount: 1 });
    quoted = response.body;
  }
  return quoted;
}

/** The dispatch body for a key, priced from a quote. */
function dispatchBody(key, quote) {
  return {
    idempotencyKey: key,
    quoteId: quote.quoteId,
    dropZone: "north",
    parcelSize: "small",
    itemCount: 1,
    expectedFeeCents: quote.feeCents,
    pizzaOrderRef: "TW-CONTRACT-1",
    itemSummary: "Luggage transfer",
  };
}

/** The job's public fields flattened with its completion signature, as the kit expects. */
function completionFor(job) {
  return {
    jobId: job.jobId,
    pizzaOrderRef: job.pizzaOrderRef,
    feeCents: job.feeCents,
    status: job.status,
    deliveredAt: job.completion.deliveredAt,
    signature: job.completion.signature,
  };
}

/** The public key entry for a kid from /api/pubkey. */
async function keyFor(kid) {
  const pubkey = await call("GET", "/api/pubkey");
  return pubkey.body.keys.find((entry) => entry.kid === kid);
}

// State carried between the ordered assertions (the file is one real transaction flow).
const state = {};

// ---- 1. Same-key replay: same job, replayed: true, never a second run ----
test("contract 1: same-key replay returns the same job and never a second run", async () => {
  const quote = await getQuote();
  const body = dispatchBody("dispatch:contract:1", quote);
  const first = await call("POST", "/api/dispatch", body);
  assert.equal(first.body.ok, true);
  assert.equal(Boolean(first.body.jobId), true, "desk answers with jobId");
  assert.equal(Boolean(first.body.signature), true, "desk answers with a signing receipt");
  const replay = await call("POST", "/api/dispatch", body);
  assert.equal(replay.body.ok, true);
  assert.equal(replay.body.replayed, true, "a replay is marked replayed");
  assert.equal(replay.body.jobId, first.body.jobId, "the same key names the same job");
  assert.equal(env.store.jobs.size, 1, "no second job is created");
  state.jobId = first.body.jobId;
  state.dispatch = first.body;
  state.quote = quote;
});

// ---- 2. Same key, different transaction: refused, never a silent second run ----
test("contract 2: same key with a different transaction is refused as idempotency_conflict", async () => {
  const conflict = await call("POST", "/api/dispatch", {
    ...dispatchBody("dispatch:contract:1", state.quote),
    expectedFeeCents: state.quote.feeCents + 100,
  });
  assert.equal(conflict.body.ok, false);
  assert.equal(conflict.body.code, "idempotency_conflict");
  assert.equal(conflict.body.jobId, state.dispatch.jobId, "the refusal names the job that holds the key");
  assert.equal(Boolean(conflict.body.reason), true, "the refusal carries a reason");
  assert.equal(env.store.jobs.size, 1, "the conflict never creates a second job");
});

// ---- 3. Tampering: kit verifyReceipt and verifyCompletion judge a tampered shape false ----
test("contract 3: a tampered receipt or completion fails kit verification", async () => {
  // Booking receipt: the served receipt verifies, a tampered one does not.
  const receiptKey = await keyFor(state.dispatch.kid);
  assert.equal(Boolean(receiptKey), true, "the receipt's kid is among the published keys");
  assert.equal(await verifyReceipt(receiptKey, state.dispatch), true);
  assert.equal(await verifyReceipt(receiptKey, { ...state.dispatch, feeCents: state.dispatch.feeCents + 1 }), false);

  // A second job, taken all the way to delivered over real HTTP.
  const quote = await getQuote();
  const second = await call("POST", "/api/dispatch", dispatchBody("dispatch:contract:2", quote));
  assert.equal(second.body.ok, true);
  const delivered = await call("POST", `/api/jobs/${encodeURIComponent(second.body.jobId)}/delivered`, {});
  assert.equal(delivered.body.ok, true);
  assert.equal(Boolean(delivered.body.completion && delivered.body.completion.signature), true);
  const completionKey = await keyFor(delivered.body.completion.kid);
  const completion = completionFor(delivered.body);
  assert.equal(await verifyCompletion(completionKey, completion), true);
  // Tamper feeCents — the amount is covered.
  assert.equal(await verifyCompletion(completionKey, { ...completion, feeCents: completion.feeCents + 1 }), false);
  // Tamper the signature bytes.
  assert.equal(await verifyCompletion(completionKey, { ...completion, signature: `${completion.signature}AA` }), false);
  state.secondJobId = second.body.jobId;
});

// ---- 4. confirmOutcome settles by the idempotency key: recorded vs absent ----
test("contract 4: confirmOutcome settles recorded for a landed key and absent for an empty one", async () => {
  const read = (key) =>
    call("GET", `/api/dispatch/outcome?key=${encodeURIComponent(key)}`).then((response) => response.body);
  const settled = await confirmOutcome(read, "dispatch:contract:1", {
    pollDelays: [10, 10],
    wait: () => Promise.resolve(),
  });
  assert.equal(settled.outcome, "recorded");
  assert.equal(settled.job.jobId, state.dispatch.jobId);
  const absentSettled = await confirmOutcome(read, "dispatch:contract:nothing", {
    pollDelays: [10, 10],
    wait: () => Promise.resolve(),
  });
  assert.equal(absentSettled.outcome, "absent");
});

// ---- 5. The delivered endpoint's completion verifies with the kit, and redelivery is idempotent ----
test("contract 5: the delivered endpoint signs a completion the kit verifies", async () => {
  const delivered = await call("POST", `/api/jobs/${encodeURIComponent(state.jobId)}/delivered`, {});
  assert.equal(delivered.body.ok, true);
  assert.equal(delivered.body.status, "delivered");
  assert.equal(Boolean(delivered.body.completion), true, "the response carries a completion block");
  const block = delivered.body.completion;
  assert.deepEqual(Object.keys(block), ["kid", "alg", "signature", "deliveredAt"]);
  const key = await keyFor(block.kid);
  assert.equal(await verifyCompletion(key, completionFor(delivered.body)), true);

  // Idempotent: a second POST returns the same job and the same signature, never re-signs.
  const again = await call("POST", `/api/jobs/${encodeURIComponent(state.jobId)}/delivered`, {});
  assert.equal(again.body.ok, true);
  assert.equal(again.body.status, "delivered");
  assert.equal(again.body.completion.signature, block.signature, "the completion is never re-signed");
  assert.equal(again.body.completion.deliveredAt, block.deliveredAt);

  // An unknown job is refused in the desk's usual shape.
  const missing = await call("POST", "/api/jobs/J-nosuchjob/delivered", {});
  assert.equal(missing.body.ok, false);
  assert.equal(missing.body.field, "jobId");
  assert.equal(Boolean(missing.body.reason), true);
});
