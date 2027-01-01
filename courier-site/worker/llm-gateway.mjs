// The publisher-funded model gateway: one endpoint, default inference only.
//
// The site pays for its visitors' model calls, so the browser calls this with NO key and the
// gateway holds the provider key as a server secret. Per Discussions #54 there is exactly one
// endpoint here; a visitor who brings their own key goes to the manifest's separate
// `byok_router`, never through this path. There is deliberately no /byok/* forwarding.
//
//   POST /llm-gateway/chat/completions   OpenAI format, streamed back unchanged
//   OPTIONS /llm-gateway/chat/completions  the browser's preflight
//   GET  /llm-gateway/models             optional, lists what this gateway will accept
//
// Three variables decide the upstream, so switching provider is a settings change and not a
// rebuild: UPSTREAM_BASE_URL, UPSTREAM_MODEL, UPSTREAM_API_KEY (secret).
//
// The URL is public in agent-manifest.json, so anyone can call it. Checking Origin stops
// other web pages but not scripts, which is why the limits below are enforced here rather
// than trusted to the browser: a per-visitor rate, a per-visitor daily cap, a site-wide daily
// cap, an allow-list of this network's model names, a request size limit, and a max_tokens
// the gateway sets because the runtime sends none.
//
// Counters live in D1 so they survive across isolates. Only a hash of the caller's address is
// stored, never the address itself, and no prompt or reply is ever written down.
//
// The allowed origins are passed in rather than imported: worker/index.js owns that list and
// also routes here, so importing it back would make the two modules circular.

export const GATEWAY_PREFIX = "/llm-gateway";

/**
 * The model names this network actually uses. A test reads both sites' published networks
 * and asserts every agent's model is in this list, so the allow-list cannot drift from the
 * network file it is supposed to mirror.
 */
export const ALLOWED_MODELS = ["alibaba/qwen3.8-flash"];

/** Bytes. Observed requests on this demo run 11-22 KB; this leaves an order of magnitude. */
export const MAX_BODY_BYTES = 262144;

/** Output tokens the gateway sets. Large enough that tool-call arguments are not cut off. */
export const DEFAULT_MAX_TOKENS = 4096;

const DEFAULT_PER_MINUTE = 40;
const DEFAULT_VISITOR_DAILY = 400;
const DEFAULT_SITE_DAILY = 4000;

/**
 * Whether a path belongs to this gateway.
 *
 * :param path: The request path, with no query and no trailing slash.
 * :return: True when the gateway should answer.
 */
export function isGatewayPath(path) {
  return path === GATEWAY_PREFIX || path.startsWith(`${GATEWAY_PREFIX}/`);
}

/**
 * Read a positive integer setting, falling back when it is absent or unusable.
 *
 * :param env: The bindings.
 * :param name: The variable name.
 * :param fallback: The value to use when it is not set.
 * :return: The number to enforce.
 */
function limit(env, name, fallback) {
  const raw = Number(env && env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

/**
 * A short pseudonym for the caller, so a counter row never holds an address.
 *
 * :param request: The incoming request.
 * :return: A promise of a 16-character hex string.
 */
async function visitorKey(request) {
  const address = request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "unknown";
  const bytes = new TextEncoder().encode(String(address).split(",")[0].trim());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).slice(0, 8).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * CORS headers for a reply. Errors carry them too, or the chat only says it could not connect.
 *
 * :param origins: The origins this deployment serves.
 * :param origin: The request's Origin header.
 * :return: The headers to send.
 */
function corsHeaders(origins, origin) {
  const headers = { Vary: "Origin" };
  if (origins.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "POST, GET, OPTIONS";
    // Authorization is deliberately NOT allowed: this endpoint takes no key from a browser.
    headers["Access-Control-Allow-Headers"] = "Content-Type";
    headers["Access-Control-Max-Age"] = "600";
  }
  return headers;
}

/**
 * A refusal the chat shows as written.
 *
 * :param status: The HTTP status.
 * :param message: The short text the visitor sees.
 * :param origins: The origins this deployment serves.
 * :param origin: The request's Origin header.
 * :return: The response.
 */
function refuse(status, message, origins, origin) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", ...corsHeaders(origins, origin) },
  });
}

/**
 * Count one call, or one refusal, against the visitor and the site.
 *
 * :param db: The D1 binding.
 * :param day: The UTC day, YYYY-MM-DD.
 * :param visitor: The caller's pseudonym.
 * :param refused: Whether this call was refused.
 * :return: A promise of nothing. Never throws: a counter must not break the chat.
 */
async function count(db, day, visitor, refused) {
  if (!db) return;
  // A refusal is a guardrail signal, not a quota: one row per visitor per isolate per
  // minute, so a caller that trips refusals repeatedly cannot amplify D1 writes. A call
  // is real spend and is always counted in full.
  if (refused && !refusalAllowed(visitor, Date.now())) return;
  const column = refused ? "refusals" : "calls";
  const other = refused ? "calls" : "refusals";
  try {
    for (const bucket of [visitor, "TOTAL"]) {
      await db
        .prepare(`INSERT INTO gateway_usage (day, bucket, ${column}, ${other}) VALUES (?, ?, 1, 0)
                  ON CONFLICT(day, bucket) DO UPDATE SET ${column} = ${column} + 1`)
        .bind(day, bucket)
        .run();
    }
  } catch (error) {
    console.log(`gateway counter unavailable: ${String(error && error.message || error).slice(0, 120)}`);
  }
}

/**
 * Read today's counts for one bucket.
 *
 * :param db: The D1 binding.
 * :param day: The UTC day.
 * :param bucket: The visitor pseudonym, or "TOTAL".
 * :return: A promise of {calls, refusals}.
 */
async function readCount(db, day, bucket) {
  if (!db) return { calls: 0, refusals: 0 };
  try {
    const row = await db.prepare("SELECT calls, refusals FROM gateway_usage WHERE day = ? AND bucket = ?").bind(day, bucket).first();
    return { calls: Number(row && row.calls) || 0, refusals: Number(row && row.refusals) || 0 };
  } catch {
    return { calls: 0, refusals: 0 };
  }
}

// A coarse per-isolate minute window. D1 holds the durable daily caps; this only smooths
// bursts, so it does not need to be shared between isolates.
const minuteWindow = new Map();

// A refusal throttle, so a caller that trips a refusal repeatedly cannot write to D1 on
// every one. A refusal row is a guardrail signal, not a quota, so one per visitor per
// isolate per minute is enough; the durable call count is never throttled.
const refusalThrottle = new Map();

/**
 * Whether this visitor may write a refusal counter row this minute.
 *
 * :param visitor: The caller's pseudonym.
 * :param now: The current time in milliseconds.
 * :return: True when the refusal may be counted in D1.
 */
function refusalAllowed(visitor, now) {
  const minute = Math.floor(now / 60000);
  const seen = refusalThrottle.get(visitor);
  if (seen && seen.minute === minute) return false;
  refusalThrottle.set(visitor, { minute });
  if (refusalThrottle.size > 5000) refusalThrottle.clear();
  return true;
}

/**
 * Whether this caller is over the per-minute rate.
 *
 * :param visitor: The caller's pseudonym.
 * :param perMinute: The allowed calls per minute.
 * :param now: The current time in milliseconds.
 * :return: True when the call should be refused.
 */
function overMinuteRate(visitor, perMinute, now) {
  const minute = Math.floor(now / 60000);
  const seen = minuteWindow.get(visitor);
  if (!seen || seen.minute !== minute) {
    minuteWindow.set(visitor, { minute, calls: 1 });
    if (minuteWindow.size > 5000) minuteWindow.clear();
    return false;
  }
  seen.calls += 1;
  return seen.calls > perMinute;
}

/**
 * Answer one gateway request.
 *
 * :param request: The incoming request.
 * :param env: The bindings: DB, UPSTREAM_BASE_URL, UPSTREAM_MODEL, UPSTREAM_API_KEY, limits.
 * :param origins: The origins this deployment serves, owned by worker/index.js.
 * :return: A promise of the response.
 */
export async function handleGateway(request, env, origins) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const origin = request.headers.get("Origin") || "";
  const day = new Date().toISOString().slice(0, 10);
  const visitor = await visitorKey(request);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origins, origin) });
  }

  if (path === `${GATEWAY_PREFIX}/models` && request.method === "GET") {
    return new Response(JSON.stringify({ object: "list", data: ALLOWED_MODELS.map((id) => ({ id, object: "model" })) }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(origins, origin) },
    });
  }

  if (path !== `${GATEWAY_PREFIX}/chat/completions`) {
    await count(env.DB, day, visitor, true);
    console.log(`gateway refusal: unknown-path ${path}`);
    return refuse(404, "This gateway serves only /llm-gateway/chat/completions.", origins, origin);
  }
  if (request.method !== "POST") {
    await count(env.DB, day, visitor, true);
    console.log("gateway refusal: method");
    return refuse(405, "Use POST.", origins, origin);
  }

  const perMinute = limit(env, "GATEWAY_PER_MINUTE", DEFAULT_PER_MINUTE);
  const visitorDaily = limit(env, "GATEWAY_DAILY_VISITOR", DEFAULT_VISITOR_DAILY);
  const siteDaily = limit(env, "GATEWAY_DAILY_TOTAL", DEFAULT_SITE_DAILY);

  if (overMinuteRate(visitor, perMinute, Date.now())) {
    await count(env.DB, day, visitor, true);
    console.log("gateway refusal: per-minute");
    return refuse(429, "You are sending messages faster than this demo site allows. Wait a few seconds and try again, or add your own key in the AI model settings.", origins, origin);
  }

  const mine = await readCount(env.DB, day, visitor);
  if (mine.calls >= visitorDaily) {
    await count(env.DB, day, visitor, true);
    console.log("gateway refusal: visitor-daily");
    return refuse(429, "Today's free allowance for one visitor on this site is used up. To keep going, add your own key in the AI model settings.", origins, origin);
  }
  const total = await readCount(env.DB, day, "TOTAL");
  if (total.calls >= siteDaily) {
    await count(env.DB, day, visitor, true);
    console.log("gateway refusal: site-daily");
    return refuse(429, "Today's free allowance on this site is used up. To keep going, add your own key in the AI model settings.", origins, origin);
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    await count(env.DB, day, visitor, true);
    console.log(`gateway refusal: body-size ${raw.length}`);
    return refuse(413, "That message is too large for this demo site.", origins, origin);
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    await count(env.DB, day, visitor, true);
    console.log("gateway refusal: bad-json");
    return refuse(400, "The request body must be JSON in the OpenAI chat format.", origins, origin);
  }
  if (!ALLOWED_MODELS.includes(String(body.model))) {
    await count(env.DB, day, visitor, true);
    console.log(`gateway refusal: model ${String(body.model).slice(0, 60)}`);
    return refuse(400, `This site pays only for its own model, ${ALLOWED_MODELS.join(", ")}. Pick that model, or add your own key in the AI model settings to use another.`, origins, origin);
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    await count(env.DB, day, visitor, true);
    console.log("gateway refusal: no-messages");
    return refuse(400, "The request must carry messages.", origins, origin);
  }

  const base = String(env.UPSTREAM_BASE_URL || "").replace(/\/+$/, "");
  const model = String(env.UPSTREAM_MODEL || "");
  const key = String(env.UPSTREAM_API_KEY || "");
  if (!base || !model || !key) {
    await count(env.DB, day, visitor, true);
    // Names only. A value is never logged, and the key is never echoed anywhere.
    console.log("gateway refusal: upstream-unconfigured");
    return refuse(503, "This site's model gateway is not configured yet. Please try again later.", origins, origin);
  }

  // The browser's Authorization is dropped, not forwarded: this endpoint takes no visitor key.
  // Whatever the caller sent, the only credential that leaves here is the site's own secret.
  const outbound = {
    ...body,
    model,
    max_tokens: limit(env, "UPSTREAM_MAX_TOKENS", DEFAULT_MAX_TOKENS),
  };
  // One attempt, then one more only when the provider's own edge answers with a 5xx before
  // any text has arrived: on 2027-01-01 the provider's edge answered 520 and 525 to two of
  // five ordinary turns, and a second attempt landed each time. Nothing is retried once a
  // reply has started, and a 4xx (the model's own refusal) is passed on as it is.
  const send = () => fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify(outbound),
    // A streamed call is bounded here: 120 seconds is far above any normal turn, and a
    // provider that hangs past it is reported as unreachable rather than left open. The
    // abort lands in the catch below on the same upstream-unreachable path.
    signal: AbortSignal.timeout(120000),
  });
  let upstream;
  try {
    upstream = await send();
    if (upstream.status >= 500) {
      try { await upstream.body?.cancel(); } catch { /* the body is discarded either way */ }
      console.log(`gateway retry: upstream ${upstream.status}`);
      upstream = await send();
    }
  } catch (error) {
    await count(env.DB, day, visitor, true);
    console.log(`gateway refusal: upstream-unreachable ${String(error && error.message || error).slice(0, 80)}`);
    return refuse(502, "This site could not reach its model provider. Please try again in a moment.", origins, origin);
  }

  await count(env.DB, day, visitor, false);
  console.log(`gateway call: model ${model} -> ${upstream.status}${body.stream ? " stream" : ""}`);

  if (!upstream.ok) {
    // The provider's own status and text, with CORS so the chat can show it.
    const text = await upstream.text();
    return new Response(text.slice(0, 2000), {
      status: upstream.status,
      headers: { "Content-Type": upstream.headers.get("Content-Type") || "text/plain; charset=utf-8", ...corsHeaders(origins, origin) },
    });
  }

  // Streamed back unchanged: no buffering, so the chat shows tokens as they arrive.
  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": upstream.headers.get("Content-Type") || "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      ...corsHeaders(origins, origin),
    },
  });
}