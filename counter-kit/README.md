# @niuzisen/counter-kit

Cross-site transaction primitives for the agentic web. Three pure modules, zero
dependencies, WebCrypto only (a platform API — no bundler, no polyfill, no Node-only or
Worker-only code):

| Module | What it does |
| --- | --- |
| `mandate.js` | Policy-bound delivery mandates: checks a hand-over against the order facts the site locked, and builds the one request the agent should send — from code, not from a model's words. |
| `idempotency.js` | Idempotent writes with an unknown-outcome state machine: settles one read into recorded / absent / unknown, and reads back until the outcome is settled or the budget runs out. |
| `receipt.js` | Auditable signed receipts: ECDSA-P256 over the booking facts, with per-receipt `kid` and retired-key support so rotating the signing key never invalidates receipts already issued. |

## Install

```shell
npm install @niuzisen/counter-kit
```

## Interface discipline

- **Sites import the kit; the kit never imports site modules.** The kit has no
  dependency on any site's code, state, DOM or network layer.
- **Keys are computed on the site side.** The integrating site derives each idempotency
  key (a key names exactly one transaction); the kit receives keys as opaque strings
  and never parses or interprets them. The network read is injected by the caller.
- **Pure functions.** Mandates and outcome decisions are deterministic functions of
  their inputs — no clocks, no I/O, no globals beyond the platform WebCrypto.

## Quick use

### A delivery mandate (caller side)

```js
import { checkMandate } from "@niuzisen/counter-kit";

// The order facts the page locked when the visitor placed it.
const order = { orderId: "DEMO-1796387400000", fulfillment: "delivery", version: 3,
  items: [{ name: "Margherita", quantity: 2 }], total: 2400 };

// What the hand-over asks for.
const details = { orderId: "DEMO-1796387400000", expectedVersion: 3, itemCount: 2,
  quoteId: "Q-bdac4ad5-…", dropZone: "North town", parcelSize: "Small bag", feeCents: 450 };

const mandate = checkMandate({ order, details });
if (!mandate.ok) {
  // mandate.field names the field to point at; mandate.reason is plain language.
} else {
  // mandate.request is the exact text to send — 140 characters or less, by construction.
}
```

### An idempotent write and its read-back (callee side)

```js
import { confirmOutcome, requestDigest } from "@niuzisen/counter-kit";

// The site computes the key; the kit only carries it.
const key = `dispatch:${pizzaOrderRef}:${quoteId}`;

// Send once (with this key), then read back after a lost answer:
const outcome = await confirmOutcome(
  (k) => desk.outcome(k),   // the caller's read; the kit never touches the network
  key,
  { onTick: (attempt, total) => showProgress(attempt, total) },
);
// outcome.outcome: "recorded" (job on the desk), "absent" (desk said twice, nothing
// recorded), or "unknown" (budget ran out) — the three are never conflated.
```

### A signed receipt

```js
import { generateKeyPair, createSigner, verifyReceipt } from "@niuzisen/counter-kit";

const { privateJwk, publicJwk } = await generateKeyPair();          // seed the desk env
const signer = await createSigner({ privateJwk, retiredPublicJwks: [] });
const signed = { ...job, ...(await signer.sign(job)) };             // {kid, alg, signature}

// Any browser, later, after any number of rotations:
const ok = await verifyReceipt(publicJwk, signed);                  // true
```

Rotation: give `createSigner` the previous public JWKs as `retiredPublicJwks`. New
receipts carry the new `kid`; old receipts still verify against their own `kid`.

## Tests

```shell
node --test "counter-kit/tests/*.test.mjs"
```

Every key in the tests is generated in-process and thrown away; no real key is read.

## License

Apache-2.0.
