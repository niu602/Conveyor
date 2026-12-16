// Signed receipts, on WebCrypto only.
//
// The same code signs in the desk's Worker (or local Node) and verifies in any
// browser: no Node-only and no Worker-only API is used, so the bytes a page verifies
// are the bytes the desk signed. A receipt attests the booking, not the delivery — the
// job number, the parcel, the fee and the moment it was recorded. Status and updatedAt
// move as the run proceeds, so they are deliberately outside the signed payload, and
// visitor details are never in it.
//
// Keys: ECDSA on P-256 with SHA-256. The private half lives only in the desk's
// environment and is never committed. Every signature carries the kid of the key that
// made it, and retired public keys stay published, so rotating the signing key does not
// invalidate receipts already issued.
//
// Ported from the Conveyor courier site's receipt-crypto.js and worker/receipt-signer.mjs
// (docs/m2-receipts.md): same signed fields, same kid derivation, same rotation rule.

const ALG = "ECDSA-P256-SHA256";
const HASH = "SHA-256";
const CURVE = "P-256";

// Fixed order, fixed set. Both sides build the payload through receiptPayload(), so the
// canonical bytes cannot drift between signing and verifying.
const SIGNED_FIELDS = [
  "jobId",
  "pizzaOrderRef",
  "dropZone",
  "parcelSize",
  "itemCount",
  "feeCents",
  "etaMinutes",
  "createdAt",
];

// Completion fields: what the desk signs when the job reaches delivered.
// Fixed order, fixed set. Same key and same kid scheme as the booking receipt, but the
// payload is specifically the delivery step (job, amount, status, deliveredAt).
const COMPLETION_FIELDS = ["jobId", "pizzaOrderRef", "feeCents", "status", "deliveredAt"];

/**
 * The exact bytes a receipt is signed over.
 *
 * Only the booking facts, never the visitor's name, phone, address or note, and never
 * the mutable status. Numbers stay numbers so a fee cannot be re-read as a string.
 *
 * :param receipt: A job or a receipt carrying the signed fields.
 * :return: The canonical JSON string.
 */
export function receiptPayload(receipt) {
  const out = {};
  for (const field of SIGNED_FIELDS) {
    const value = receipt[field];
    if (field === "itemCount" || field === "feeCents" || field === "etaMinutes") {
      out[field] = Number(value);
    } else {
      out[field] = String(value ?? "");
    }
  }
  return JSON.stringify(out);
}

/**
 * The exact bytes a completion receipt is signed over.
 *
 * This is the delivery step: jobId, pizzaOrderRef, feeCents, status (always "delivered"),
 * and deliveredAt. Same pattern as receiptPayload: fixed order, fixed set, and the only
 * numeric field is feeCents so an amount cannot be re-read as a string.
 *
 * :param completion: The completion object carrying the completion fields.
 * :return: The canonical JSON string.
 */
export function completionPayload(completion) {
  const out = {};
  for (const field of COMPLETION_FIELDS) {
    const value = completion[field];
    if (field === "feeCents") {
      out[field] = Number(value);
    } else {
      out[field] = String(value ?? "");
    }
  }
  return JSON.stringify(out);
}

/**
 * Bytes as base64url, the form JWK and the wire both use.
 *
 * :param bytes: The bytes.
 * :return: The base64url string, unpadded.
 */
export function toBase64Url(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * base64url back to bytes.
 *
 * :param text: The base64url string, padded or not.
 * :return: The bytes.
 */
export function fromBase64Url(text) {
  const normal = String(text).replace(/-/g, "+").replace(/_/g, "/");
  const padded = normal + "=".repeat((4 - (normal.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * The public half of a key, in the exact shape that is published and hashed.
 *
 * Keeping only these four members, in this order, is what makes the kid stable: an
 * exported JWK may carry extra fields (ext, key_ops) that differ between runtimes.
 *
 * :param jwk: An exported public JWK.
 * :return: {kty, crv, x, y}.
 */
export function publicJwkShape(jwk) {
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
}

/**
 * Name a key by its own public material, so the id cannot be mistyped or reused.
 *
 * :param jwk: The public JWK.
 * :return: A promise of the kid, 16 lowercase alphanumeric characters.
 */
export async function kidOf(jwk) {
  const shape = publicJwkShape(jwk);
  const bytes = new TextEncoder().encode(JSON.stringify(shape));
  const digest = await crypto.subtle.digest(HASH, bytes);
  return toBase64Url(digest).replace(/[^a-zA-Z0-9]/g, "").slice(0, 16).toLowerCase();
}

/**
 * Import a private signing key from its JWK.
 *
 * :param jwk: The private JWK, with d.
 * :return: A promise of the CryptoKey.
 */
export function importPrivateKey(jwk) {
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: CURVE }, false, ["sign"]);
}

/**
 * Import a published public key for verification.
 *
 * :param jwk: The public JWK.
 * :return: A promise of the CryptoKey.
 */
export function importPublicKey(jwk) {
  return crypto.subtle.importKey("jwk", publicJwkShape(jwk), { name: "ECDSA", namedCurve: CURVE }, true, ["verify"]);
}

/**
 * Make a fresh key pair. Used to seed an environment and by the tests, never to sign
 * production receipts by accident.
 *
 * :return: A promise of {privateJwk, publicJwk}.
 */
export async function generateKeyPair() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: CURVE }, true, ["sign", "verify"]);
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const publicJwk = publicJwkShape(await crypto.subtle.exportKey("jwk", pair.publicKey));
  return { privateJwk, publicJwk };
}

/**
 * Sign one receipt's canonical payload.
 *
 * :param key: The imported private CryptoKey.
 * :param receipt: The job or receipt.
 * :return: A promise of the signature, base64url.
 */
export async function signReceipt(key, receipt) {
  const bytes = new TextEncoder().encode(receiptPayload(receipt));
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: HASH }, key, bytes);
  return toBase64Url(signature);
}

/**
 * Verify one receipt against a published key.
 *
 * A malformed signature is a false, not a throw: the page shows "not verified" rather
 * than breaking the whole list because one row is damaged.
 *
 * :param jwk: The published public JWK for the receipt's kid.
 * :param receipt: The receipt as served, with its signature.
 * :return: A promise of true when the signature covers these exact booking facts.
 */
export async function verifyReceipt(jwk, receipt) {
  try {
    if (!receipt || !receipt.signature) return false;
    const key = await importPublicKey(jwk);
    const bytes = new TextEncoder().encode(receiptPayload(receipt));
    return await crypto.subtle.verify({ name: "ECDSA", hash: HASH }, key, fromBase64Url(receipt.signature), bytes);
  } catch {
    return false;
  }
}

/**
 * Verify one completion receipt against a published key.
 *
 * Malformed or wrong signature is a false, not a throw: the page shows a warning rather
 * than breaking because one row is damaged.
 *
 * :param jwk: The published public JWK for the completion's kid.
 * :param completion: The completion as served, with its signature.
 * :return: A promise of true when the signature covers these exact delivery facts.
 */
export async function verifyCompletion(jwk, completion) {
  try {
    if (!completion || !completion.signature) return false;
    const key = await importPublicKey(jwk);
    const bytes = new TextEncoder().encode(completionPayload(completion));
    return await crypto.subtle.verify({ name: "ECDSA", hash: HASH }, key, fromBase64Url(completion.signature), bytes);
  } catch {
    return false;
  }
}

/**
 * Build a signer from key material.
 *
 * The active key signs new receipts; retired public keys stay published so receipts
 * signed before a rotation still verify. Each receipt carries its own kid, so a
 * verifier picks the right key per row rather than assuming the newest one.
 *
 * :param options: privateJwk (the active private key) and retiredPublicJwks (older
 *   public JWKs, from earlier rotations).
 * :return: A promise of the signer, or null when no private key is configured.
 */
export async function createSigner({ privateJwk, retiredPublicJwks = [] } = {}) {
  if (!privateJwk || !privateJwk.d) return null;
  const key = await importPrivateKey(privateJwk);
  const publicJwk = publicJwkShape(privateJwk);
  const kid = await kidOf(publicJwk);
  const published = [{ kid, alg: ALG, ...publicJwk }];
  for (const old of retiredPublicJwks) {
    if (!old || !old.x || !old.y) continue;
    const shape = publicJwkShape(old);
    const oldKid = await kidOf(shape);
    if (oldKid === kid) continue;
    published.push({ kid: oldKid, alg: ALG, ...shape });
  }
  return {
    kid,
    alg: ALG,
    /**
     * :param receipt: The job being recorded.
     * :return: A promise of {kid, alg, signature}.
     */
    async sign(receipt) {
      return { kid, alg: ALG, signature: await signReceipt(key, receipt) };
    },
    /**
     * Sign the delivery step. The same key and kid as booking receipts, over the
     * completion payload instead of the booking payload.
     *
     * :param completion: The completion object for the delivered step.
     * :return: A promise of {kid, alg, signature}.
     */
    async signCompletion(completion) {
      const bytes = new TextEncoder().encode(completionPayload(completion));
      const signature = await crypto.subtle.sign({ name: "ECDSA", hash: HASH }, key, bytes);
      return { kid, alg: ALG, signature: toBase64Url(signature) };
    },
    /**
     * :return: The published keys, active first. Never contains d.
     */
    publicKeys() {
      return published.map((entry) => ({ ...entry }));
    },
  };
}

/**
 * Read the signing material from an environment object.
 *
 * A malformed value is treated as "no key": the desk then serves unsigned receipts
 * rather than refusing to take deliveries. The reason is logged without echoing the
 * value.
 *
 * :param env: process.env locally, the Worker bindings in production.
 * :return: A promise of the signer, or null.
 */
export async function signerFromEnv(env = {}) {
  const raw = String(env.RECEIPT_PRIVATE_KEY || "").trim();
  if (!raw) return null;
  let privateJwk;
  try {
    privateJwk = JSON.parse(raw);
  } catch {
    console.log("Receipt signing is off: RECEIPT_PRIVATE_KEY is not JSON.");
    return null;
  }
  let retired = [];
  try {
    const parsed = JSON.parse(String(env.RECEIPT_RETIRED_PUBLIC_KEYS || "[]"));
    if (Array.isArray(parsed)) retired = parsed;
  } catch {
    console.log("Ignoring RECEIPT_RETIRED_PUBLIC_KEYS: not a JSON array.");
  }
  try {
    return await createSigner({ privateJwk, retiredPublicJwks: retired });
  } catch {
    console.log("Receipt signing is off: RECEIPT_PRIVATE_KEY is not a P-256 private JWK.");
    return null;
  }
}

export const RECEIPT_ALG = ALG;
export const RECEIPT_SIGNED_FIELDS = SIGNED_FIELDS;
export const RECEIPT_COMPLETION_FIELDS = COMPLETION_FIELDS;
export { COMPLETION_FIELDS };
