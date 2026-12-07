// Receipts: what a signature covers, what it survives, and key rotation.
// Run: node --test "D:/Conveyor/counter-kit/tests/*.test.mjs"
//
// Every key here is generated in-process and thrown away. No real key is read, and no
// environment is touched by a test.
import assert from "node:assert/strict";
import test from "node:test";
import {
  receiptPayload,
  toBase64Url,
  fromBase64Url,
  publicJwkShape,
  kidOf,
  generateKeyPair,
  verifyReceipt,
  createSigner,
  signerFromEnv,
  RECEIPT_ALG,
  RECEIPT_SIGNED_FIELDS,
} from "../receipt.js";

/**
 * A receipt as the desk serves it, with visitor details attached.
 *
 * :return: The receipt.
 */
function sampleReceipt() {
  return {
    jobId: "J-1a2b3c",
    pizzaOrderRef: "DEMO-1796387400000",
    dropZone: "north",
    parcelSize: "small",
    itemCount: 2,
    feeCents: 450,
    etaMinutes: 18,
    createdAt: "2026-12-05T09:00:00.000Z",
    status: "assigned",
    updatedAt: "2026-12-05T09:00:00.000Z",
    customerName: "Sam Lee",
    phone: "+1 555 0100",
    address: "12 Ropewalk",
  };
}

test("a signature covers the booking and verifies against the published key", async () => {
  const pair = await generateKeyPair();
  const signer = await createSigner({ privateJwk: pair.privateJwk });
  const receipt = { ...sampleReceipt(), ...(await signer.sign(sampleReceipt())) };
  assert.equal(receipt.alg, RECEIPT_ALG);
  assert.equal(receipt.kid, signer.kid);
  assert.equal(await verifyReceipt(pair.publicJwk, receipt), true);
});

test("changing any signed fact breaks the signature", async () => {
  const pair = await generateKeyPair();
  const signer = await createSigner({ privateJwk: pair.privateJwk });
  const base = sampleReceipt();
  const signed = { ...base, ...(await signer.sign(base)) };
  for (const field of RECEIPT_SIGNED_FIELDS) {
    const tampered = { ...signed };
    tampered[field] = field === "feeCents" ? 460 : `${signed[field]}!`;
    assert.equal(await verifyReceipt(pair.publicJwk, tampered), false, `${field} must be covered`);
  }
});

test("visitor details and mutable status are outside the signed payload", async () => {
  const pair = await generateKeyPair();
  const signer = await createSigner({ privateJwk: pair.privateJwk });
  const base = sampleReceipt();
  const signed = { ...base, ...(await signer.sign(base)) };
  // Changing what is not signed must not break verification.
  const moved = { ...signed, status: "delivered", customerName: "Ann", updatedAt: "2026-12-05T10:00:00.000Z" };
  assert.equal(await verifyReceipt(pair.publicJwk, moved), true);
  // And the payload really excludes them.
  const payload = JSON.parse(receiptPayload(base));
  assert.equal(Object.hasOwn(payload, "customerName"), false);
  assert.equal(Object.hasOwn(payload, "status"), false);
  assert.equal(Object.hasOwn(payload, "updatedAt"), false);
});

test("a malformed signature is a false, not a throw", async () => {
  const pair = await generateKeyPair();
  assert.equal(await verifyReceipt(pair.publicJwk, {}), false);
  assert.equal(await verifyReceipt(pair.publicJwk, { ...sampleReceipt(), signature: "!!!not-base64!!!" }), false);
});

test("base64url round-trips without padding", () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
  const text = toBase64Url(bytes);
  assert.equal(text.includes("="), false);
  assert.deepEqual([...fromBase64Url(text)], [...bytes]);
});

test("the kid is derived from the key's own public material", async () => {
  const pair = await generateKeyPair();
  const kid = await kidOf(pair.publicJwk);
  assert.match(kid, /^[a-z0-9]{16}$/);
  // A different key is a different kid; the same key is the same kid.
  const other = await generateKeyPair();
  assert.notEqual(kid, await kidOf(other.publicJwk));
  assert.equal(kid, await kidOf(publicJwkShape(pair.publicJwk)));
});

test("rotation: receipts signed before the rotation still verify, and the kids differ", async () => {
  // The old generation, signing before a rotation.
  const oldPair = await generateKeyPair();
  const oldSigner = await createSigner({ privateJwk: oldPair.privateJwk });
  const oldReceipt = { ...sampleReceipt(), ...(await oldSigner.sign(sampleReceipt())) };

  // The rotation: a new active key, the old public key retired but still published.
  const newPair = await generateKeyPair();
  const newSigner = await createSigner({
    privateJwk: newPair.privateJwk,
    retiredPublicJwks: [oldPair.publicJwk],
  });
  assert.notEqual(newSigner.kid, oldSigner.kid);

  // The published set carries both generations, active first.
  const published = newSigner.publicKeys();
  assert.equal(published.length, 2);
  assert.equal(published[0].kid, newSigner.kid);
  assert.equal(published[1].kid, oldSigner.kid);
  assert.equal(JSON.stringify(published).includes('"d"'), false, "the private half is never published");

  // The old receipt still verifies against the old key — rotation does not break it.
  const oldEntry = published.find((entry) => entry.kid === oldSigner.kid);
  assert.equal(await verifyReceipt(oldEntry, oldReceipt), true);

  // A receipt signed after the rotation verifies against the new key and carries its kid.
  const newBase = { ...sampleReceipt(), jobId: "J-rotated" };
  const newReceipt = { ...newBase, ...(await newSigner.sign(newBase)) };
  assert.equal(newReceipt.kid, newSigner.kid);
  const newEntry = published.find((entry) => entry.kid === newSigner.kid);
  assert.equal(await verifyReceipt(newEntry, newReceipt), true);

  // And the two generations do not verify each other's receipts.
  assert.equal(await verifyReceipt(newEntry, oldReceipt), false);
  assert.equal(await verifyReceipt(oldEntry, newReceipt), false);
});

test("signerFromEnv reads the active key and retired keys from the environment", async () => {
  const oldPair = await generateKeyPair();
  const newPair = await generateKeyPair();
  const signer = await signerFromEnv({
    RECEIPT_PRIVATE_KEY: JSON.stringify(newPair.privateJwk),
    RECEIPT_RETIRED_PUBLIC_KEYS: JSON.stringify([oldPair.publicJwk]),
  });
  assert.equal(signer.kid, await kidOf(newPair.publicJwk));
  assert.equal(signer.publicKeys().length, 2);
  // A missing or malformed key is "no signer", never a throw.
  assert.equal(await signerFromEnv({}), null);
  assert.equal(await signerFromEnv({ RECEIPT_PRIVATE_KEY: "not json" }), null);
});
