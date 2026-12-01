// The deployed gateway, checked from outside with no key.
//
// This is the publisher-funded self-check the skill asks for, done on the wire rather than
// in a unit test: a caller with no Authorization must get a streamed answer, a stranger
// origin must get no CORS header, and a refusal must be short text that still carries CORS.
//
//   node tools/gateway-probe.mjs
//   node tools/gateway-probe.mjs --base https://conveyor-courier.pages.dev --origin https://conveyor-pizza.pages.dev
//
// Every line it prints is evidence: status, the CORS header, and for the streamed call the
// arrival time of each chunk, which is what shows the reply was not buffered.
const args = process.argv.slice(2);

/**
 * Read a --flag value.
 *
 * :param name: The flag name.
 * :param fallback: The value when the flag is absent.
 * :return: The value.
 */
function flag(name, fallback) {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
}

const BASE = flag("base", "https://conveyor-courier.pages.dev").replace(/\/+$/, "");
const ORIGIN = flag("origin", "https://conveyor-pizza.pages.dev");
const GATEWAY = `${BASE}/llm-gateway`;
const MODEL = flag("model", "alibaba/qwen3.8-flash");
const STRANGER = "https://not-one-of-our-sites.example";

let failed = 0;

/**
 * Print one check.
 *
 * :param ok: Whether it passed.
 * :param label: What was checked.
 * :param detail: The evidence.
 * :return: Nothing.
 */
function report(ok, label, detail) {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
}

/**
 * The CORS header a reply carries, as a printable string.
 *
 * :param response: The reply.
 * :return: The header value or "(none)".
 */
function acao(response) {
  return response.headers.get("access-control-allow-origin") || "(none)";
}

console.log(`gateway ${GATEWAY}\ncaller origin ${ORIGIN}\nat ${new Date().toISOString()}\n`);

// 1. The preflight the browser sends before the real call.
const preflight = await fetch(`${GATEWAY}/chat/completions`, {
  method: "OPTIONS",
  headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
});
report(preflight.status === 204 && acao(preflight) === ORIGIN, "preflight from the pizza site", `${preflight.status}, ACAO ${acao(preflight)}, allow-headers ${preflight.headers.get("access-control-allow-headers")}`);

const strangerPreflight = await fetch(`${GATEWAY}/chat/completions`, { method: "OPTIONS", headers: { Origin: STRANGER, "Access-Control-Request-Method": "POST" } });
report(acao(strangerPreflight) === "(none)", "preflight from a stranger origin gets no CORS", `${strangerPreflight.status}, ACAO ${acao(strangerPreflight)}`);

// 2. The optional model list.
const models = await fetch(`${GATEWAY}/models`, { headers: { Origin: ORIGIN } });
const listed = models.ok ? (await models.json()).data.map((entry) => entry.id) : [];
report(models.status === 200 && listed.includes(MODEL), "GET /models", `${models.status}, ${JSON.stringify(listed)}`);

// 3. A refusal: short text, correct status, and CORS even though it failed.
const wrongModel = await fetch(`${GATEWAY}/chat/completions`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: ORIGIN },
  body: JSON.stringify({ model: "some-other-model", messages: [{ role: "user", content: "hi" }], stream: true }),
});
const refusalText = await wrongModel.text();
report(wrongModel.status === 400 && acao(wrongModel) === ORIGIN && /text\/plain/.test(wrongModel.headers.get("content-type") || ""),
  "a model outside the network is refused as text with CORS", `${wrongModel.status}, ACAO ${acao(wrongModel)}, "${refusalText.slice(0, 120)}"`);

// 4. The real call: no Authorization at all, streamed, with chunk arrival times.
const started = Date.now();
const call = await fetch(`${GATEWAY}/chat/completions`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: ORIGIN },
  body: JSON.stringify({
    model: MODEL,
    messages: [{ role: "user", content: "Reply with the single word: ready" }],
    stream: true,
  }),
});
console.log(`\nstreamed call: ${call.status}, content-type ${call.headers.get("content-type")}, ACAO ${acao(call)}`);
let chunks = 0;
let bytes = 0;
let firstAt = null;
let text = "";
if (call.body) {
  const reader = call.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks += 1;
    bytes += value.length;
    if (firstAt === null) firstAt = Date.now() - started;
    const piece = decoder.decode(value, { stream: true });
    text += piece;
    if (chunks <= 6) console.log(`  chunk ${chunks} at +${Date.now() - started}ms, ${value.length}B: ${JSON.stringify(piece.slice(0, 90))}`);
  }
}
const elapsed = Date.now() - started;
console.log(`  total ${chunks} chunks, ${bytes}B, first at +${firstAt}ms, done at +${elapsed}ms`);
console.log(`  tail: ${JSON.stringify(text.slice(-160))}`);
report(call.status === 200 && acao(call) === ORIGIN, "a call with no Authorization is answered", `${call.status}, ACAO ${acao(call)}`);
report(chunks > 1 && firstAt !== null && firstAt < elapsed, "the reply arrived in pieces, not one buffered block", `${chunks} chunks, first +${firstAt}ms of ${elapsed}ms`);
report(text.includes("data:"), "the body is the provider's own SSE", `${bytes}B`);

// 5. A visitor's own Authorization must not change anything: the site key is the only one used.
const withHeader = await fetch(`${GATEWAY}/chat/completions`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: ORIGIN, Authorization: "Bearer not-a-real-visitor-key" },
  body: JSON.stringify({ model: MODEL, messages: [{ role: "user", content: "Reply with the single word: ok" }], stream: false }),
});
const withHeaderBody = await withHeader.text();
report(withHeader.status === 200, "a stray Authorization header is ignored, not forwarded", `${withHeader.status}, ${withHeaderBody.length}B`);

// 6. The desk on the same project, to show one deployment serves both.
const pubkey = await fetch(`${BASE}/api/pubkey`);
const published = pubkey.ok ? await pubkey.json() : {};
const signing = (published.keys || [])[0] || {};
report(pubkey.status === 200 && !!signing.kid, "the desk's public key on the same project", `${pubkey.status}, kid ${signing.kid}, alg ${signing.alg}`);

console.log(`\n${failed === 0 ? "OK" : "FAILED"}: ${failed} failing check(s).`);
process.exit(failed === 0 ? 0 : 1);