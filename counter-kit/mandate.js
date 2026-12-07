// Delivery mandates: bind the exact terms a visitor agreed to, and build the one
// request the caller's agent should send — from code, not from a model's words.
//
// Pure functions, zero dependencies, no site state. The integrating site supplies the
// order facts it locked in its own state; this module compares the requested hand-over
// against those facts and constructs the request text. Nothing here reads the network,
// the DOM, or any module outside this package.
//
// Ported from the Conveyor pizza site's checkDeliveryHandoff / courierRequest (docs/
// m2-mandate.md §1): same refusal fields, same request template, same 140-character
// consent-card limit. The length caps of the mandate contract are enforced here too.

/** The consent card's request-length limit, enforced by the page, not by a model. */
export const REQUEST_LIMIT = 140;

/** The mandate contract's per-field length caps. */
export const FIELD_LIMITS = { orderId: 40, quoteId: 60, dropZone: 40, parcelSize: 24 };

/** The mandate contract's fee bounds, in cents. */
export const FEE_CENTS_MAX = 99999;
export const ITEM_COUNT_MIN = 1;
export const ITEM_COUNT_MAX = 99;

/**
 * Format cents as the en-US dollar string the request and the mandate panel show.
 *
 * :param cents: The amount in cents.
 * :return: The formatted amount, e.g. 450 -> "$4.50".
 */
export function money(cents) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

/**
 * Summarize order lines the way the courier's parcel summary reads them.
 *
 * :param items: The order's lines, each {name, quantity}.
 * :return: A short summary such as "2x Margherita, 1x Pepperoni".
 */
export function itemSummary(items) {
  return items.map((line) => `${line.quantity}x ${line.name}`).join(", ");
}

/**
 * Build the one request the agent should send to the courier, verbatim. Keeping the
 * construction here means the consent-card length limit is met by code, not by a model
 * estimating length.
 *
 * :param bound: orderId, quoteId, dropZone, parcelSize, itemCount, feeCents.
 * :return: The request text.
 */
export function buildCourierRequest(bound) {
  return `Dispatch ${bound.orderId}, quote ${bound.quoteId}: `
    + `${bound.dropZone}, ${bound.parcelSize}, ${bound.itemCount} items, `
    + `fee ${money(bound.feeCents)} (${bound.feeCents} cents).`;
}

/**
 * Make a refusal, the shape the integrating site renders and returns to its agent.
 *
 * :param field: The field the refusal is about.
 * :param reason: The plain-language reason.
 * :return: {ok: false, field, reason}.
 */
export function refusal(field, reason) {
  return { ok: false, field, reason };
}

/**
 * Check a delivery hand-over against the order facts the site locked.
 *
 * Every refusal names the field it is about, so the site can point at it. The order is
 * the page-locked snapshot ({orderId, fulfillment, items, total, version}); the
 * details are what the hand-over asks for.
 *
 * :param options: {order, details}.
 * :return: {ok: false, field, reason} on any refusal, or the bound mandate:
 *   {ok, orderId, quoteId, dropZone, parcelSize, itemCount, feeCents, feeText,
 *   itemSummary, orderTotal, request}.
 */
export function checkMandate({ order, details } = {}) {
  if (!order) {
    return refusal("orderId", "Place the order first: there is no order to hand to a courier.");
  }
  if (details?.expectedVersion !== order.version) {
    return refusal("expectedVersion", "The page has changed since it was read. Read it again and check the order with the visitor before authorizing a delivery.");
  }
  const orderId = String(details?.orderId || "").trim();
  if (orderId !== order.orderId) {
    return refusal("orderId", `That is not the latest order in this tab. The latest is ${order.orderId}.`);
  }
  if (order.fulfillment !== "delivery") {
    return refusal("orderId", "That order is for pickup, so there is nothing for a courier to bring.");
  }
  const count = order.items.reduce((total, line) => total + line.quantity, 0);
  if (details.itemCount !== count) {
    return refusal("itemCount", `The order has ${count} item(s), not ${details.itemCount}. Read it again before authorizing.`);
  }
  const quoteId = String(details?.quoteId || "").trim();
  if (!quoteId || quoteId.length > FIELD_LIMITS.quoteId) {
    return refusal("quoteId", "Ask the courier for a quote first, then pass the quote reference it gave.");
  }
  const dropZone = String(details?.dropZone || "").trim();
  if (!dropZone || dropZone.length > FIELD_LIMITS.dropZone) {
    return refusal("dropZone", "Give the delivery zone the courier quoted for.");
  }
  const parcelSize = String(details?.parcelSize || "").trim();
  if (!parcelSize || parcelSize.length > FIELD_LIMITS.parcelSize) {
    return refusal("parcelSize", "Give the parcel size the courier quoted for.");
  }
  if (!Number.isInteger(details.feeCents) || details.feeCents < 0 || details.feeCents > FEE_CENTS_MAX) {
    return refusal("feeCents", "Give the fee in cents exactly as the courier quoted it.");
  }
  const request = buildCourierRequest({
    orderId,
    quoteId,
    dropZone,
    parcelSize,
    itemCount: count,
    feeCents: details.feeCents,
  });
  if (request.length > REQUEST_LIMIT) {
    return refusal("quoteId", `Those details make a ${request.length}-character request, over the ${REQUEST_LIMIT} the consent card shows. Shorten the zone or parcel size, or ask the courier for a shorter quote reference.`);
  }
  return {
    ok: true,
    orderId,
    quoteId,
    dropZone,
    parcelSize,
    itemCount: count,
    feeCents: details.feeCents,
    feeText: money(details.feeCents),
    itemSummary: itemSummary(order.items),
    orderTotal: order.total,
    request,
  };
}
