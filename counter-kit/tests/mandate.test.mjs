// Mandates: every refusal condition, the bound mandate, and the request construction.
// Run: node --test "D:/Conveyor/counter-kit/tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import {
  checkMandate,
  buildCourierRequest,
  itemSummary,
  money,
  refusal,
  REQUEST_LIMIT,
  FIELD_LIMITS,
} from "../mandate.js";

/** The order facts a page locked after the visitor placed a delivery order. */
function sampleOrder() {
  return {
    orderId: "DEMO-1796387400000",
    fulfillment: "delivery",
    version: 3,
    items: [{ name: "Margherita", quantity: 2 }],
    total: 2400,
  };
}

/** A hand-over that matches the order exactly. */
function sampleDetails() {
  return {
    orderId: "DEMO-1796387400000",
    expectedVersion: 3,
    itemCount: 2,
    quoteId: "Q-bdac4ad5-c1bc-42b1-95ad-a20e24b2d6c1",
    dropZone: "North town",
    parcelSize: "Small bag",
    feeCents: 450,
  };
}

test("a matching hand-over binds the order and the fee, and builds the request", () => {
  const mandate = checkMandate({ order: sampleOrder(), details: sampleDetails() });
  assert.equal(mandate.ok, true);
  assert.equal(mandate.orderId, "DEMO-1796387400000");
  assert.equal(mandate.quoteId, "Q-bdac4ad5-c1bc-42b1-95ad-a20e24b2d6c1");
  assert.equal(mandate.dropZone, "North town");
  assert.equal(mandate.parcelSize, "Small bag");
  assert.equal(mandate.itemCount, 2);
  assert.equal(mandate.feeCents, 450);
  assert.equal(mandate.feeText, "$4.50");
  assert.equal(mandate.itemSummary, "2x Margherita");
  assert.equal(mandate.orderTotal, 2400);
  assert.equal(mandate.request, "Dispatch DEMO-1796387400000, quote Q-bdac4ad5-c1bc-42b1-95ad-a20e24b2d6c1: North town, Small bag, 2 items, fee $4.50 (450 cents).");
});

test("the bound request never exceeds the consent-card limit", () => {
  const mandate = checkMandate({ order: sampleOrder(), details: sampleDetails() });
  assert.ok(mandate.request.length <= REQUEST_LIMIT);
});

test("a request over the limit is refused at the quote field, not sent", () => {
  // A quote reference at the contract's 60-character cap, plus long zone and size.
  const longQuote = "Q-" + "a".repeat(58);
  const details = { ...sampleDetails(), quoteId: longQuote, dropZone: "North town" + "x".repeat(30), parcelSize: "Small bag" + "y".repeat(15) };
  const mandate = checkMandate({ order: sampleOrder(), details });
  assert.equal(mandate.ok, false);
  assert.equal(mandate.field, "quoteId");
  assert.match(mandate.reason, /over the 140/);
});

test("each refusal condition names its own field", () => {
  const cases = [
    [{ order: null, details: sampleDetails() }, "orderId", /Place the order first/],
    [{ order: sampleOrder(), details: { ...sampleDetails(), expectedVersion: 2 } }, "expectedVersion", /page has changed/],
    [{ order: sampleOrder(), details: { ...sampleDetails(), orderId: "DEMO-0000000000000" } }, "orderId", /not the latest order/],
    [{ order: { ...sampleOrder(), fulfillment: "pickup" }, details: sampleDetails() }, "orderId", /pickup/],
    [{ order: sampleOrder(), details: { ...sampleDetails(), itemCount: 3 } }, "itemCount", /has 2 item/],
    [{ order: sampleOrder(), details: { ...sampleDetails(), quoteId: "  " } }, "quoteId", /Ask the courier for a quote/],
    [{ order: sampleOrder(), details: { ...sampleDetails(), dropZone: "" } }, "dropZone", /delivery zone/],
    [{ order: sampleOrder(), details: { ...sampleDetails(), parcelSize: "" } }, "parcelSize", /parcel size/],
    [{ order: sampleOrder(), details: { ...sampleDetails(), feeCents: 4.5 } }, "feeCents", /in cents/],
    [{ order: sampleOrder(), details: { ...sampleDetails(), feeCents: -1 } }, "feeCents", /in cents/],
    [{ order: sampleOrder(), details: { ...sampleDetails(), quoteId: "Q-" + "a".repeat(FIELD_LIMITS.quoteId) } }, "quoteId", /Ask the courier for a quote/],
    [{ order: sampleOrder(), details: { ...sampleDetails(), dropZone: "x".repeat(FIELD_LIMITS.dropZone + 1) } }, "dropZone", /delivery zone/],
    [{ order: sampleOrder(), details: { ...sampleDetails(), parcelSize: "x".repeat(FIELD_LIMITS.parcelSize + 1) } }, "parcelSize", /parcel size/],
  ];
  for (const [input, field, pattern] of cases) {
    const out = checkMandate(input);
    assert.equal(out.ok, false, `expected a refusal for ${field}`);
    assert.equal(out.field, field);
    assert.match(out.reason, pattern);
  }
});

test("refusal() has the shape the site renders", () => {
  const out = refusal("feeCents", "Give the fee in cents exactly as the courier quoted it.");
  assert.deepEqual(Object.keys(out).sort(), ["field", "ok", "reason"]);
  assert.equal(out.ok, false);
});

test("money and itemSummary format the way the pages show them", () => {
  assert.equal(money(450), "$4.50");
  assert.equal(money(0), "$0.00");
  assert.equal(money(2400), "$24.00");
  assert.equal(itemSummary([{ name: "Margherita", quantity: 2 }, { name: "Pepperoni", quantity: 1 }]), "2x Margherita, 1x Pepperoni");
});

test("buildCourierRequest keeps the exact template, cents spelled out", () => {
  const text = buildCourierRequest({
    orderId: "DEMO-1", quoteId: "Q-x", dropZone: "North town",
    parcelSize: "Small bag", itemCount: 1, feeCents: 450,
  });
  assert.equal(text, "Dispatch DEMO-1, quote Q-x: North town, Small bag, 1 items, fee $4.50 (450 cents).");
});
