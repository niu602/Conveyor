// Completion receipts: the delivery step, signed with the same key and kid scheme as
// the booking receipt, and verifiable after any number of key rotations.
// Run: node --test "D:/Conveyor/counter-kit/tests/*.test.mjs"
//
// Every key here is generated in-process and thrown away. No real key is read, and no
// environment is touched by a test.
import assert from "node:assert/strict";
import test from "node:test";
import {
  completionPayload,
  verifyCompletion,
  verifyReceipt,
  createSigner,
  generateKeyPair,
  RECEIPT_ALG,
  RECEIPT_COMPLETION_FIELDS,
} from "../receipt.js";

/**
 * A completion as the desk serves it, with visitor details attached.
 *
 * :return: The completion.
 */
function sampleCompletion() {
  return {
    jobId: "J-1a2b3c",
    pizzaOrderRef: "LO-261215-0001",
    feeCents: 450,
    status: "delivered",
    deliveredAt: "2026-12-15T10:00:00.000Z",
    customerName: "Sam Lee",
    phone: "+1 555 0100",
    address: "12 Ropewalk",
  };
}

test("completionPayload has fixed field order and only feeCents is numeric", async () => {
  const base = sampleCompletion();
  const payload1 = completionPayload(base);
  const payload2 = completionPayload(base);
  assert.equal(payload1, payload2);
  const parsed = JSON.parse(payload1);
  assert.deepEqual(Object.keys(parsed), RECEIPT_COMPLETION_FIELDS);
  assert.deepEqual(Object.keys(parsed), ["jobId", "pizzaOrderRef", "feeCents", "status", "deliveredAt"]);
  assert.equal(parsed.feeCents, 450);
  // Visitor details never enter the payload.
  assert.equal(Object.hasOwn(parsed, "customerName"), false);
  assert.equal(Object.hasOwn(parsed, "phone"), false);
  assert.equal(Object.hasOwn(parsed, "address"), false);
});

test("a signed completion round-trips and verifies against the published key", async () => {
  const pair = await generateKeyPair();
  const signer = await createSigner({ privateJwk: pair.privateJwk });
  const completion = { ...sampleCompletion(), ...(await signer.signCompletion(sampleCompletion())) };
  assert.equal(completion.alg, RECEIPT_ALG);
  assert.equal(completion.kid, signer.kid);
  assert.equal(await verifyCompletion(pair.publicJwk, completion), true);
  // A completion signature is not a booking receipt signature and vice versa.
  assert.equal(await verifyReceipt(pair.publicJwk, completion), false);
});

test("changing any signed completion fact breaks the signature", async () => {
  const pair = await generateKeyPair();
  const signer = await createSigner({ privateJwk: pair.privateJwk });
  const base = sampleCompletion();
  const signed = { ...base, ...(await signer.signCompletion(base)) };
  // Tamper feeCents — the amount is covered.
  assert.equal(await verifyCompletion(pair.publicJwk, { ...signed, feeCents: 4500 }), false);
  // Tamper deliveredAt — the moment is covered.
  assert.equal(await verifyCompletion(pair.publicJwk, { ...signed, deliveredAt: "2026-12-15T11:00:00.000Z" }), false);
  // Tamper the signature bytes themselves.
  assert.equal(await verifyCompletion(pair.publicJwk, { ...signed, signature: `${signed.signature}AA` }), false);
  // Every completion field is covered, not just the three above.
  for (const field of RECEIPT_COMPLETION_FIELDS) {
    if (field === "feeCents") continue;
    const tampered = { ...signed, [field]: `${signed[field]}!` };
    assert.equal(await verifyCompletion(pair.publicJwk, tampered), false, `${field} must be covered`);
  }
  // A different key does not verify the completion.
  const other = await generateKeyPair();
  assert.equal(await verifyCompletion(other.publicJwk, signed), false);
});

test("a malformed or missing completion signature is a false, not a throw", async () => {
  const pair = await generateKeyPair();
  assert.equal(await verifyCompletion(pair.publicJwk, null), false);
  assert.equal(await verifyCompletion(pair.publicJwk, {}), false);
  assert.equal(await verifyCompletion(pair.publicJwk, { ...sampleCompletion(), signature: "" }), false);
  assert.equal(await verifyCompletion(pair.publicJwk, { ...sampleCompletion(), signature: "!!!not-base64!!!" }), false);
});

test("rotation: completions signed before the rotation still verify with the retired key", async () => {
  // The old generation signs a completion before a rotation.
  const oldPair = await generateKeyPair();
  const oldSigner = await createSigner({ privateJwk: oldPair.privateJwk });
  const oldCompletion = { ...sampleCompletion(), ...(await oldSigner.signCompletion(sampleCompletion())) };

  // The rotation: a new active key, the old public key retired but still published.
  const newPair = await generateKeyPair();
  const newSigner = await createSigner({
    privateJwk: newPair.privateJwk,
    retiredPublicJwks: [oldPair.publicJwk],
  });
  assert.notEqual(newSigner.kid, oldSigner.kid);

  const published = newSigner.publicKeys();
  const oldEntry = published.find((entry) => entry.kid === oldSigner.kid);
  assert.equal(Boolean(oldEntry), true, "the retired key is still published");
  assert.equal(JSON.stringify(published).includes('"d"'), false, "the private half is never published");

  // The old completion still verifies against its own retired kid.
  assert.equal(await verifyCompletion(oldEntry, oldCompletion), true);

  // A completion signed after the rotation carries the new kid and verifies with it.
  const newBase = { ...sampleCompletion(), jobId: "J-rotated" };
  const newCompletion = { ...newBase, ...(await newSigner.signCompletion(newBase)) };
  assert.equal(newCompletion.kid, newSigner.kid);
  const newEntry = published.find((entry) => entry.kid === newSigner.kid);
  assert.equal(await verifyCompletion(newEntry, newCompletion), true);

  // And the two generations do not verify each other's completions.
  assert.equal(await verifyCompletion(newEntry, oldCompletion), false);
  assert.equal(await verifyCompletion(oldEntry, newCompletion), false);
});
