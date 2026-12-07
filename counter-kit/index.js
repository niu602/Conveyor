// @niuzisen/counter-kit — cross-site transaction primitives for the agentic web.
//
// Three pure modules, no dependencies, WebCrypto only:
//   mandate.js       policy-bound delivery mandates and the request they produce
//   idempotency.js   idempotent writes with an unknown-outcome state machine
//   receipt.js       auditable signed receipts, with key rotation that never breaks
//                    receipt verification
//
// Interface discipline: sites import this kit; the kit never imports site modules.
// Idempotency keys are derived on the site side and reach the kit as opaque strings.
export * from "./mandate.js";
export * from "./idempotency.js";
export * from "./receipt.js";
