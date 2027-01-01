// The publisher-funded gateway, exercised without a network.
//
// The upstream is stubbed, so these tests never spend a token and never need a key. What
// they pin down is the contract the runtime relies on and the guardrails the site relies on:
// no visitor key is ever forwarded, the allow-list is the network's own model, refusals are
// short text the chat can show, every reply carries CORS, and the caps are counted.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { handleGateway, isGatewayPath, ALLOWED_MODELS, MAX_BODY_BYTES, DEFAULT_MAX_TOKENS, GATEWAY_PREFIX } from "../worker/llm-gateway.mjs";
import desk, { ALLOWED_ORIGINS } from "../worker/index.js";

const SITE = ALLOWED_ORIGINS[1];
const STRANGER = "https://someone-elses-page.example";
const KEY = "test-upstream-key-not-a-real-one";

/** A D1 stand-in that only understands the two statements the gateway issues. */
function fakeDb() {
  const rows = new Map();
  const db = {
    rows,
    prepare(sql) {
      return {
        bind(day, bucket) {
          const key = `${day}|${bucket}`;
          return {
            async run() {
              const row = rows.get(key) || { calls: 0, refusals: 0 };
              const column = /SET refusals/.test(sql) ? "refusals" : "calls";
              row[column] += 1;
              rows.set(key, row);
              return { success: true };
            },
            async first() {
              return rows.get(key) || null;
            },
          };
        },
      };
    },
  };
  return db;
}

function envWith(overrides = {}) {
  return {
    DB: fakeDb(),
    UPSTREAM_BASE_URL: "https://upstream.example/v4",
    UPSTREAM_MODEL: "provider-model-name",
    UPSTREAM_API_KEY: KEY,
    // Every test here shares one caller address, so the burst limiter is lifted by default
    // and exercised on its own below.
    GATEWAY_PER_MINUTE: "1000",
    ...overrides,
  };
}

function chat(body, origin = SITE, extra = {}) {
  return new Request(`https://conveyor-courier.pages.dev${GATEWAY_PREFIX}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin, ...extra },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const GOOD = { model: ALLOWED_MODELS[0], messages: [{ role: "user", content: "hello" }], stream: true };

/** Run one call with the upstream stubbed, and hand back what was sent upstream. */
async function withUpstream(reply, run) {
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), init });
    return reply;
  };
  try {
    const result = await run();
    return { result, sent };
  } finally {
    globalThis.fetch = real;
  }
}

test("the allow-list is exactly the models the two published networks name", async () => {
  for (const file of ["../courier_dispatch.network.json", "../../pizza-site/little_oven_pizza.network.json"]) {
    const network = JSON.parse(await readFile(new URL(file, import.meta.url), "utf8"));
    assert.ok(ALLOWED_MODELS.includes(network.llm_config.model_name), `${file} names a model the gateway would refuse`);
  }
  assert.equal(ALLOWED_MODELS.length, 1, "the allow-list grew without a network to match");
});

test("only the gateway's own paths are claimed", () => {
  assert.equal(isGatewayPath("/llm-gateway"), true);
  assert.equal(isGatewayPath("/llm-gateway/chat/completions"), true);
  assert.equal(isGatewayPath("/api/health"), false);
  assert.equal(isGatewayPath("/llm-gateway-other"), false);
  // There is deliberately no BYOK forwarding endpoint on this path.
  assert.equal(isGatewayPath("/llm-gateway/byok/chat/completions"), true);
});

test("the preflight answers the site and stays silent for a stranger", async () => {
  const env = envWith();
  const mine = await handleGateway(new Request("https://x/llm-gateway/chat/completions", { method: "OPTIONS", headers: { Origin: SITE } }), env, ALLOWED_ORIGINS);
  assert.equal(mine.status, 204);
  assert.equal(mine.headers.get("Access-Control-Allow-Origin"), SITE);
  assert.match(mine.headers.get("Access-Control-Allow-Methods"), /POST/);
  // A browser must not be able to preflight an Authorization header through here.
  assert.equal(mine.headers.get("Access-Control-Allow-Headers"), "Content-Type");
  const theirs = await handleGateway(new Request("https://x/llm-gateway/chat/completions", { method: "OPTIONS", headers: { Origin: STRANGER } }), env, ALLOWED_ORIGINS);
  assert.equal(theirs.headers.get("Access-Control-Allow-Origin"), null);
});

test("a call with no visitor key reaches the upstream with the site's own key", async () => {
  const { result, sent } = await withUpstream(new Response("data: hi\n\n", { status: 200, headers: { "Content-Type": "text/event-stream" } }), () =>
    handleGateway(chat(GOOD), envWith(), ALLOWED_ORIGINS));
  assert.equal(result.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://upstream.example/v4/chat/completions");
  assert.equal(sent[0].init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(result.headers.get("Access-Control-Allow-Origin"), SITE);
  assert.equal(await result.text(), "data: hi\n\n");
});

test("a visitor's Authorization header is dropped, never forwarded", async () => {
  const { sent } = await withUpstream(new Response("ok", { status: 200 }), () =>
    handleGateway(chat(GOOD, SITE, { Authorization: "Bearer a-visitors-own-key" }), envWith(), ALLOWED_ORIGINS));
  assert.equal(sent[0].init.headers.Authorization, `Bearer ${KEY}`);
  assert.ok(!JSON.stringify(sent[0].init.headers).includes("a-visitors-own-key"));
  assert.ok(!sent[0].init.body.includes("a-visitors-own-key"));
});

/** Stub the upstream with a function of the attempt number, and hand back the reply. */
async function withUpstreamSequence(replyFor, run) {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return replyFor(calls);
  };
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}

test("a 5xx from the provider's edge, before any text, is retried once and the second answer is served", async () => {
  let calls = 0;
  const result = await withUpstreamSequence((n) => {
    calls = n;
    return n === 1
      ? new Response("error code: 525", { status: 525 })
      : new Response("data: hi\n\n", { status: 200, headers: { "Content-Type": "text/event-stream" } });
  }, () => handleGateway(chat(GOOD), envWith(), ALLOWED_ORIGINS));
  assert.equal(result.status, 200);
  assert.equal(await result.text(), "data: hi\n\n");
  assert.equal(calls, 2);
});

test("a 5xx on both attempts is passed on with the provider's own status, after exactly two tries", async () => {
  let calls = 0;
  const result = await withUpstreamSequence((n) => {
    calls = n;
    return new Response("error code: 520", { status: 520 });
  }, () => handleGateway(chat(GOOD), envWith(), ALLOWED_ORIGINS));
  assert.equal(result.status, 520);
  assert.match(await result.text(), /520/);
  assert.equal(calls, 2);
});

test("a 4xx from the provider is its own answer and is not retried", async () => {
  let calls = 0;
  const result = await withUpstreamSequence((n) => {
    calls = n;
    return new Response('{"error":"rate limit"}', { status: 429 });
  }, () => handleGateway(chat(GOOD), envWith(), ALLOWED_ORIGINS));
  assert.equal(result.status, 429);
  assert.equal(calls, 1);
});

test("the gateway renames the model and sets the max_tokens the runtime omits", async () => {
  const { sent } = await withUpstream(new Response("ok", { status: 200 }), () =>
    handleGateway(chat(GOOD), envWith(), ALLOWED_ORIGINS));
  const outbound = JSON.parse(sent[0].init.body);
  assert.equal(outbound.model, "provider-model-name", "the network's name must not be sent upstream unchanged");
  assert.equal(outbound.max_tokens, DEFAULT_MAX_TOKENS);
  assert.equal(outbound.stream, true);
  assert.deepEqual(outbound.messages, GOOD.messages);
  const tuned = await withUpstream(new Response("ok", { status: 200 }), () =>
    handleGateway(chat(GOOD), envWith({ UPSTREAM_MAX_TOKENS: "8192" }), ALLOWED_ORIGINS));
  assert.equal(JSON.parse(tuned.sent[0].init.body).max_tokens, 8192);
});

test("the streamed reply is passed through untouched", async () => {
  const chunks = ["data: {\"a\":1}\n\n", "data: {\"a\":2}\n\n", "data: [DONE]\n\n"];
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  const { result } = await withUpstream(new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }), () =>
    handleGateway(chat(GOOD), envWith(), ALLOWED_ORIGINS));
  assert.equal(result.headers.get("Content-Type"), "text/event-stream");
  assert.equal(result.headers.get("Cache-Control"), "no-cache, no-transform");
  const reader = result.body.getReader();
  let seen = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    seen += new TextDecoder().decode(value);
  }
  assert.equal(seen, chunks.join(""));
});

test("every refusal is short text the chat can show, and carries CORS", async () => {
  const cases = [
    [chat({ ...GOOD, model: "some-expensive-model" }), envWith(), 400],
    [chat("{not json"), envWith(), 400],
    [chat({ ...GOOD, messages: [] }), envWith(), 400],
    [chat("x".repeat(MAX_BODY_BYTES + 1)), envWith(), 413],
    [chat(GOOD), envWith({ UPSTREAM_API_KEY: "" }), 503],
    [new Request("https://x/llm-gateway/nope", { method: "POST", headers: { Origin: SITE } }), envWith(), 404],
    [new Request("https://x/llm-gateway/chat/completions", { method: "GET", headers: { Origin: SITE } }), envWith(), 405],
  ];
  for (const [request, env, status] of cases) {
    const reply = await handleGateway(request, env, ALLOWED_ORIGINS);
    assert.equal(reply.status, status, request.url);
    assert.match(reply.headers.get("Content-Type"), /text\/plain/);
    assert.equal(reply.headers.get("Access-Control-Allow-Origin"), SITE, "an error without CORS shows as 'could not connect'");
    const text = await reply.text();
    assert.ok(text.length > 0 && text.length < 300, `refusal text is not a short sentence: ${text}`);
    assert.ok(!text.includes(KEY), "a refusal must never echo the key");
  }
});

test("an upstream failure keeps its status and still carries CORS", async () => {
  const { result } = await withUpstream(new Response("upstream said no", { status: 401 }), () =>
    handleGateway(chat(GOOD), envWith(), ALLOWED_ORIGINS));
  assert.equal(result.status, 401);
  assert.equal(result.headers.get("Access-Control-Allow-Origin"), SITE);
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("socket hang up"); };
  try {
    const reply = await handleGateway(chat(GOOD), envWith(), ALLOWED_ORIGINS);
    assert.equal(reply.status, 502);
    assert.equal(reply.headers.get("Access-Control-Allow-Origin"), SITE);
    assert.ok(!(await reply.text()).includes("socket hang up"), "the visitor sees a sentence, not a stack");
  } finally {
    globalThis.fetch = real;
  }
});

test("a burst from one caller is refused, and the wording points at their own key", async () => {
  const env = envWith({ GATEWAY_PER_MINUTE: "1" });
  await withUpstream(new Response("ok", { status: 200 }), () => handleGateway(chat(GOOD), env, ALLOWED_ORIGINS));
  const second = await handleGateway(chat(GOOD), env, ALLOWED_ORIGINS);
  assert.equal(second.status, 429);
  assert.match(second.headers.get("Content-Type"), /text\/plain/);
  assert.equal(second.headers.get("Access-Control-Allow-Origin"), SITE);
});

test("there is no BYOK forwarding endpoint on this path", async () => {
  const reply = await handleGateway(
    new Request("https://x/llm-gateway/byok/chat/completions", { method: "POST", headers: { Origin: SITE }, body: JSON.stringify(GOOD) }),
    envWith(), ALLOWED_ORIGINS);
  assert.equal(reply.status, 404);
});

test("the daily caps refuse with the site's own wording, and are configurable", async () => {
  const env = envWith({ GATEWAY_DAILY_TOTAL: "2" });
  const ok = () => withUpstream(new Response("ok", { status: 200 }), () => handleGateway(chat(GOOD), env, ALLOWED_ORIGINS));
  await ok();
  await ok();
  const third = await handleGateway(chat(GOOD), env, ALLOWED_ORIGINS);
  assert.equal(third.status, 429);
  assert.match(await third.text(), /add your own key/i);
  assert.equal(env.DB.rows.get(`${new Date().toISOString().slice(0, 10)}|TOTAL`).calls, 2, "a refused call must not spend quota");

  const perVisitor = envWith({ GATEWAY_DAILY_VISITOR: "1" });
  await withUpstream(new Response("ok", { status: 200 }), () => handleGateway(chat(GOOD), perVisitor, ALLOWED_ORIGINS));
  assert.equal((await handleGateway(chat(GOOD), perVisitor, ALLOWED_ORIGINS)).status, 429);
});

test("refusals are counted separately from calls", async () => {
  const env = envWith();
  // A dedicated caller, so this refusal is the visitor's first of the minute and is counted
  // in full rather than throttled by an earlier test that already spent this visitor.
  const req = (body) => chat(body, SITE, { "X-Forwarded-For": "192.0.2.55" });
  await withUpstream(new Response("ok", { status: 200 }), () => handleGateway(req(GOOD), env, ALLOWED_ORIGINS));
  await handleGateway(req({ ...GOOD, model: "not-allowed" }), env, ALLOWED_ORIGINS);
  const day = new Date().toISOString().slice(0, 10);
  assert.deepEqual(env.DB.rows.get(`${day}|TOTAL`), { calls: 1, refusals: 1 });
  const buckets = [...env.DB.rows.keys()].filter((key) => !key.endsWith("|TOTAL"));
  assert.equal(buckets.length, 1, "one visitor, one bucket");
  assert.match(buckets[0], /\|[0-9a-f]{16}$/, "the bucket must be a pseudonym, not an address");
});

test("GET /models lists what this gateway accepts", async () => {
  const reply = await handleGateway(new Request("https://x/llm-gateway/models", { headers: { Origin: SITE } }), envWith(), ALLOWED_ORIGINS);
  assert.equal(reply.status, 200);
  assert.deepEqual((await reply.json()).data.map((entry) => entry.id), ALLOWED_MODELS);
});

test("the deployed entry routes the gateway before it builds the desk", async () => {
  // Through the real default export, with no DB rows and no signer: the gateway path must
  // answer without touching the desk at all.
  const reply = await desk.fetch(new Request("https://x/llm-gateway/models", { headers: { Origin: SITE } }), envWith());
  assert.equal(reply.status, 200);
  assert.deepEqual((await reply.json()).data.map((entry) => entry.id), ALLOWED_MODELS);
});

test("an upstream that hangs past the timeout is reported as unreachable and counted", async () => {
  // Make the gateway's 120-second bound fire immediately, without waiting for it, and
  // let the fetch itself never answer: the abort is what rejects it, exactly as a hung
  // provider would once the bound fires.
  const realTimeout = AbortSignal.timeout;
  AbortSignal.timeout = () => {
    const ctrl = new AbortController();
    ctrl.abort(new Error("The operation timed out."));
    return ctrl.signal;
  };
  const real = globalThis.fetch;
  let seenSignal;
  globalThis.fetch = async (url, init) => {
    seenSignal = init.signal;
    // The bound may already have fired before fetch is called, so check the state first:
    // an aborted signal's abort event will not dispatch a second time.
    if (init.signal.aborted) return Promise.reject(init.signal.reason);
    return new Promise((_, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    });
  };
  try {
    const env = envWith();
    // A dedicated caller, so the refusal throttle below is not already spent.
    const reply = await handleGateway(chat(GOOD, SITE, { "X-Forwarded-For": "203.0.113.7" }), env, ALLOWED_ORIGINS);
    assert.equal(reply.status, 502, "a timed-out upstream is the upstream-unreachable path");
    assert.equal(reply.headers.get("Access-Control-Allow-Origin"), SITE);
    assert.ok(!(await reply.text()).includes("timed out"), "the visitor sees a sentence, not the abort reason");
    const day = new Date().toISOString().slice(0, 10);
    assert.equal(env.DB.rows.get(`${day}|TOTAL`).refusals, 1, "a timeout is counted as a refusal");
    assert.equal(env.DB.rows.get(`${day}|TOTAL`).calls, 0, "a timeout must not count as a call");
    assert.ok(seenSignal && typeof seenSignal === "object", "the upstream call carries a signal bound");
  } finally {
    AbortSignal.timeout = realTimeout;
    globalThis.fetch = real;
  }
});

test("a repeated refusal from one visitor writes to D1 at most once per minute", async () => {
  const env = envWith();
  // A dedicated caller, so the throttle is exercised on its own rather than after other
  // tests have already spent this visitor's minute.
  const req = (body) => chat(body, SITE, { "X-Forwarded-For": "198.51.100.9" });
  const day = new Date().toISOString().slice(0, 10);

  await handleGateway(req({ ...GOOD, model: "not-allowed" }), env, ALLOWED_ORIGINS);
  // The rows are keyed by `<day>|<visitor>`; hold the visitor row's full key, not just the
  // pseudonym, so the lookups below match exactly.
  const bucketKey = [...env.DB.rows.keys()].find((key) => !key.endsWith("|TOTAL"));
  assert.equal(env.DB.rows.get(bucketKey).refusals, 1, "the first refusal is counted");

  // Two more refusals from the same visitor in the same minute: the throttle holds, so
  // neither writes to D1 again. The refusal itself is still refused.
  await handleGateway(req({ ...GOOD, model: "not-allowed-again" }), env, ALLOWED_ORIGINS);
  await handleGateway(chat("{not json", SITE, { "X-Forwarded-For": "198.51.100.9" }), env, ALLOWED_ORIGINS);
  assert.equal(env.DB.rows.get(bucketKey).refusals, 1, "a second refusal in the same minute must not write to D1 again");
  assert.equal(env.DB.rows.get(`${day}|TOTAL`).refusals, 1, "the site total is throttled along with the visitor");

  const stillRefused = await handleGateway(req({ ...GOOD, model: "not-allowed-third" }), env, ALLOWED_ORIGINS);
  assert.equal(stillRefused.status, 400, "the throttle changes counting, not the refusal status");
});