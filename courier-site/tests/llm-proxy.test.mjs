// The development LLM proxy's queue. Not the Worker: the Worker has no such route.
//
// One upstream call runs at a time, so the queue must advance when a call ends for ANY
// reason. An upstream ECONNRESET used to leave it pending whenever the browser kept the
// socket open waiting for SSE bytes that never came: every later call on the port then
// hung with no log line at all. These tests hold the response open on purpose, so the
// only thing that can free the queue is the proxy itself.
import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough, Writable } from "node:stream";
import { EventEmitter } from "node:events";

// Read at module load, so it is set before the import below.
process.env.LLM_PROXY_MIN_GAP_MS = "0";
const { handleLlmProxy } = await import("../worker/llm-proxy.mjs");

const ORIGIN = "http://127.0.0.1:8084";

/**
 * A request the proxy can pipe, with the headers it reads.
 *
 * @returns {PassThrough} The request stream.
 */
function fakeRequest() {
  const req = new PassThrough();
  req.method = "POST";
  req.url = "/llm-proxy/chat/completions";
  req.headers = { origin: ORIGIN, authorization: "Bearer env", "content-type": "application/json" };
  req.end("{}");
  return req;
}

/**
 * A response that records what the proxy wrote and never closes on its own, as a browser
 * waiting for a stream does not.
 *
 * @returns {object} The response stand-in, with its status, body and close emitter.
 */
function fakeResponse() {
  const events = new EventEmitter();
  return {
    headersSent: false,
    status: 0,
    body: "",
    ended: false,
    writeHead(status) { this.status = status; this.headersSent = true; },
    end(body) { this.body = body || ""; this.ended = true; },
    flushHeaders() {},
    on(name, fn) { events.on(name, fn); return this; },
    emitClose() { events.emit("close"); },
  };
}

/**
 * An upstream request that fails the way a reset connection does.
 *
 * @returns {Function} A requestImpl for handleLlmProxy.
 */
function resettingUpstream() {
  return () => {
    const up = new Writable({ write(chunk, enc, cb) { cb(); } });
    setImmediate(() => up.emit("error", { code: "ECONNRESET" }));
    return up;
  };
}

/**
 * Wait for a condition, so the test does not depend on a fixed delay.
 *
 * @param {Function} ready: Returns true once the thing under test has happened.
 * @param {string} what: What to say when it never happens.
 * @returns {Promise<void>} Resolves when ready() is true.
 */
async function until(ready, what) {
  for (let i = 0; i < 200; i += 1) {
    if (ready()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(what);
}

test("an upstream reset answers 502 and frees the queue for the next call", async () => {
  const first = fakeResponse();
  handleLlmProxy(fakeRequest(), first, { serverKey: "test-key", requestImpl: resettingUpstream() });
  await until(() => first.ended, "The proxy never answered the failed call.");
  assert.equal(first.status, 502);
  assert.match(first.body, /ECONNRESET/);
  assert.equal(first.body.includes("test-key"), false, "The answer must not carry the key.");

  // The response is still open, as a browser waiting for SSE leaves it. Only the proxy
  // can free the queue now.
  let secondStarted = false;
  const second = fakeResponse();
  const watching = () => {
    secondStarted = true;
    const up = new Writable({ write(chunk, enc, cb) { cb(); } });
    setImmediate(() => up.emit("error", { code: "ECONNRESET" }));
    return up;
  };
  handleLlmProxy(fakeRequest(), second, { serverKey: "test-key", requestImpl: watching });
  await until(() => secondStarted, "The queue stayed wedged after an upstream reset: the next call never reached the upstream.");
  await until(() => second.ended, "The second call was never answered.");
});

test("a visitor who leaves also frees the queue", async () => {
  const hanging = () => new Writable({ write(chunk, enc, cb) { cb(); } });
  const first = fakeResponse();
  handleLlmProxy(fakeRequest(), first, { serverKey: "test-key", requestImpl: hanging });
  await new Promise((r) => setTimeout(r, 30));
  first.emitClose();

  let secondStarted = false;
  const second = fakeResponse();
  handleLlmProxy(fakeRequest(), second, {
    serverKey: "test-key",
    requestImpl: () => {
      secondStarted = true;
      return new Writable({ write(chunk, enc, cb) { cb(); } });
    },
  });
  await until(() => secondStarted, "The queue stayed wedged after the visitor left.");
  second.emitClose();
});