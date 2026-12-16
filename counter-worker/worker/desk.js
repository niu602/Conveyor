// The desk's business surface, built on @niuzisen/counter-kit.
//
// Quote -> dispatch (once per idempotency key) -> outcome read-back -> jobs -> published
// receipt keys. The kit owns the pure decisions (digest, three-outcome settle, signing);
// this file owns the transport and the store. The store here is an in-memory Map so the
// template runs with zero setup; swapping in D1 means replacing store.js, not this file.
import {
  requestDigest,
  settleOutcome,
  createSigner,
} from "@niuzisen/counter-kit";
import { DeskStore } from "./store.js";

/** The desk's quote table: deterministic pricing, no model involved. */
const QUOTES = {
  "north/small": { quoteId: null, feeCents: 450, etaMinutes: 18 },
};

/**
 * Build a quote id from the parcel facts, the way the live desk does.
 *
 * :param dropZone: The drop zone.
 * :param parcelSize: The parcel size.
 * :return: The quote id.
 */
function quoteIdFor(dropZone, parcelSize) {
  return `Q-${dropZone}-${parcelSize}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * The desk's fetch router.
 *
 * :param request: The incoming request.
 * :param env: The bindings: RECEIPT_PRIVATE_KEY (secret), RECEIPT_RETIRED_PUBLIC_KEYS
 *   (var), and anything the store needs.
 * :param ctx: The execution context.
 * :return: A promise of the response.
 */
export async function deskFetch(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method || "GET";
  const json = (status, body) => Response.json(body, { status });
  const text = (message, status = 400) => Response.json({ ok: false, reason: message }, { status });

  let body = {};
  if (method === "POST" || method === "PUT") {
    try {
      body = await request.json();
    } catch {
      return text("The body is not JSON.");
    }
  }

  if (path === "/api/quote" && method === "POST") {
    return handleQuote(body, url);
  }
  if (path === "/api/dispatch/check" && method === "POST") {
    return handleCheck(body, env);
  }
  if (path === "/api/dispatch" && method === "POST") {
    return handleDispatch(body, env);
  }
  if (path === "/api/dispatch/outcome" && method === "GET") {
    return handleOutcome(url, env);
  }
  const deliveredMatch = /^\/api\/jobs\/([^/]+)\/delivered$/.exec(path);
  if (deliveredMatch && method === "POST") {
    return handleDelivered(decodeURIComponent(deliveredMatch[1]), env);
  }
  if (path.startsWith("/api/jobs/") && method === "GET") {
    return handleJob(path.slice("/api/jobs/".length), env);
  }
  if (path === "/api/pubkey" && method === "GET") {
    return handlePubkey(env);
  }
  return text("Not found.", 404);

  /**
   * Price a run. A quote is held by its id and re-usable for one dispatch.
   */
  function handleQuote(body, url) {
    const dropZone = String(body.dropZone || "").toLowerCase();
    const parcelSize = String(body.parcelSize || "").toLowerCase();
    const itemCount = Number(body.itemCount || 1);
    const base = QUOTES[`${dropZone}/${parcelSize}`];
    if (!base) {
      return text("The desk does not price that zone and parcel size.", 404);
    }
    const quoteId = quoteIdFor(dropZone, parcelSize);
    const quote = {
      quoteId,
      dropZone,
      parcelSize,
      itemCount,
      feeCents: base.feeCents + (itemCount - 1) * 50,
      etaMinutes: base.etaMinutes,
      heldForMinutes: 15,
    };
    env.store.putQuote(quote);
    return json(200, quote);
  }

  /**
   * Check a dispatch against the quote it names, before any window opens.
   */
  function handleCheck(body, env) {
    const quote = env.store.getQuote(String(body.quoteId || ""));
    if (!quote) {
      return json(200, { ok: false, reason: "That quote is not on the desk. Ask for a new quote.", field: "quoteId", code: "quote_missing" });
    }
    if (body.expectedFeeCents !== undefined && Number(body.expectedFeeCents) !== quote.feeCents) {
      return json(200, { ok: false, reason: "The fee changed since the quote. Ask for a new quote.", field: "expectedFeeCents", code: "quote_changed" });
    }
    return json(200, { ok: true, quote });
  }

  /**
   * Record a dispatch, once per idempotency key.
   *
   * The key is derived here, on the desk side, and handed to the kit's digest as the
   * opaque transaction reference it is. A replay of a landed key returns that job; the
   * same key carrying a different transaction is an idempotency_conflict, never a
   * silent second run.
   */
  async function handleDispatch(body, env) {
    const key = String(body.idempotencyKey || "").trim();
    if (!key) {
      return json(200, { ok: false, reason: "A dispatch needs an idempotency key.", field: "idempotencyKey" });
    }
    const digest = requestDigest(body);
    const existing = env.store.getJobByKey(key);
    if (existing) {
      const held = existing.requestDigest || requestDigest(existing);
      if (held !== digest) {
        return json(200, {
          ok: false,
          code: "idempotency_conflict",
          field: "idempotencyKey",
          jobId: existing.jobId,
          recordedFeeCents: existing.feeCents,
          reason: `That reference already names job ${existing.jobId}. A reference stands for one run.`,
        });
      }
      return json(200, { ok: true, replayed: true, ...env.store.receipt(existing) });
    }
    const check = handleCheck(body, env);
    const checkBody = await check.json();
    if (!checkBody.ok) {
      return json(200, checkBody);
    }
    const at = new Date().toISOString();
    const job = {
      jobId: `J-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`,
      quoteId: checkBody.quote.quoteId,
      idempotencyKey: key,
      requestDigest: digest,
      pizzaOrderRef: String(body.pizzaOrderRef || ""),
      itemSummary: String(body.itemSummary || ""),
      dropZone: checkBody.quote.dropZone,
      parcelSize: checkBody.quote.parcelSize,
      itemCount: checkBody.quote.itemCount,
      feeCents: checkBody.quote.feeCents,
      etaMinutes: checkBody.quote.etaMinutes,
      createdAt: at,
      status: "assigned",
      updatedAt: at,
    };
    const signer = await createSigner({
      privateJwk: parsePrivate(env),
      retiredPublicJwks: parseRetired(env),
    });
    const signed = signer
      ? { ...job, ...(await signer.sign(job)) }
      : job;
    env.store.putJob(signed);
    return json(200, { ok: true, replayed: false, ...env.store.receipt(signed) });
  }

  /**
   * Settle a lost answer by its key. Reads only — the kit's three-outcome rule decides.
   */
  async function handleOutcome(url, env) {
    const key = String(url.searchParams.get("key") || "").trim();
    if (!key) {
      return json(200, { ok: false, reason: "Reading an outcome needs the idempotency key.", field: "idempotencyKey" });
    }
    const job = env.store.getJobByKey(key);
    const answer = job
      ? { ok: true, recorded: true, ...env.store.receipt(job) }
      : { ok: true, recorded: false };
    const settled = settleOutcome(answer);
    if (settled.outcome === "unknown") {
      return json(200, { ok: false, reason: "The desk could not settle this read." });
    }
    return json(200, answer);
  }

  /**
   * One job's public state — never the visitor's details.
   */
  function handleJob(jobId, env) {
    const job = env.store.getJob(jobId);
    if (!job) return text("No such job.", 404);
    return json(200, env.store.receipt(job));
  }

  /**
   * Move a job from assigned to delivered and sign the delivery step.
   *
   * Idempotent: a job already delivered is returned as it stands, never re-signed. A job
   * in any other status, or no job at all, is refused in the desk's usual
   * {ok: false, reason, field} shape.
   */
  async function handleDelivered(jobId, env) {
    const job = env.store.getJob(jobId);
    if (!job) {
      return json(200, { ok: false, reason: "No job with that number is on the desk.", field: "jobId" });
    }
    if (job.status === "delivered") {
      return json(200, { ok: true, replayed: true, ...env.store.receipt(job) });
    }
    if (job.status !== "assigned") {
      return json(200, { ok: false, reason: `A job that is ${job.status} cannot go to delivered.`, field: "status" });
    }
    const at = new Date().toISOString();
    const completion = {
      jobId: job.jobId,
      pizzaOrderRef: job.pizzaOrderRef,
      feeCents: job.feeCents,
      status: "delivered",
      deliveredAt: at,
    };
    const signer = await createSigner({
      privateJwk: parsePrivate(env),
      retiredPublicJwks: parseRetired(env),
    });
    const signed = signer ? await signer.signCompletion(completion) : null;
    const updated = env.store.markDelivered(job.jobId, at, signed);
    return json(200, { ok: true, ...env.store.receipt(updated) });
  }

  /**
   * The published receipt keys: active first, retired ones still verifiable.
   */
  async function handlePubkey(env) {
    const signer = await createSigner({
      privateJwk: parsePrivate(env),
      retiredPublicJwks: parseRetired(env),
    });
    if (!signer) return json(200, { keys: [], alg: "none" });
    return json(200, { keys: signer.publicKeys(), alg: signer.alg });
  }
}

/**
 * Read the active private key from the environment. A secret, never committed.
 */
function parsePrivate(env) {
  const raw = String(env.RECEIPT_PRIVATE_KEY || "").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Read the retired public keys from the environment. Public material, safe as a var.
 */
function parseRetired(env) {
  try {
    const parsed = JSON.parse(String(env.RECEIPT_RETIRED_PUBLIC_KEYS || "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
