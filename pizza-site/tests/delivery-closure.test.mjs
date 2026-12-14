// Checks the pizza page's delivery closure: the job number the courier reports is
// recorded on the page, its status converges from the desk's own reads, and a
// cancellation on the desk leaves both sites showing the same state.
//
// Run: node --test "pizza-site/tests/delivery-closure.test.mjs"
// No LLM provider is called: the desk's reads and cancel are stubbed at fetch.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { StubDocument } from "./stub_document.mjs";
import { StubElement } from "./stub_element.mjs";
import { StubParser } from "./stub_parser.mjs";

const BASE = "http://[::1]:8083";
const NETWORK_NAME = "little_oven_pizza";
const RECORD_ACTION = "record_delivery";
const MANDATE_ACTION = "authorize_delivery";
const IRREVERSIBLE_ACTION = "place_demo_order";

// Page scripts touch the DOM when they load, so give them a stand-in first.
const PAGE_HTML = await readFile(new URL("../index.html", import.meta.url), "utf8");
globalThis.document = StubDocument.fromHtml(PAGE_HTML, `${BASE}/`);
const { registerActions } = await import("../site-actions.js");
const { App } = await import("../script.js");
App.fixedNow = "2026-11-13T18:30:00";
// The stand-in reads no values from the HTML, so give the checkout form its fields,
// as a browser would.
const form = document.getElementById("checkout-form");
const nameField = document.getElementById("customer-name");
const fulfillmentField = document.getElementById("fulfillment");
const addressField = document.getElementById("address");
const timeField = document.getElementById("order-time");
fulfillmentField.value = "pickup";
fulfillmentField.defaultValue = "pickup";
form.elements = {
  customerName: nameField,
  fulfillment: fulfillmentField,
  address: addressField,
  orderTime: timeField,
};

/**
 * Stub the desk's HTTP surface: status reads and cancellations.
 *
 * :param status: The status the desk reports for the job.
 * :param cancelResult: What the cancel endpoint answers, defaulting to success.
 */
function stubDesk(status, cancelResult = { ok: true, jobId: "J-test1", status: "cancelled" }) {
  globalThis.fetch = async (url, options) => {
    const path = new URL(url, "http://x").pathname;
    const method = (options && options.method) || "GET";
    if (method === "GET" && path.startsWith("/api/jobs/")) {
      // Real desk returns flat structure: { ok: true, jobId, status, ... }
      return { ok: true, status: 200, json: async () => ({ ok: true, jobId: "J-test1", status }) };
    }
    if (method === "POST" && path.endsWith("/cancel")) {
      return { ok: true, status: 200, json: async () => cancelResult };
    }
    return { ok: false, status: 404, json: async () => ({ ok: false, reason: "no such endpoint" }) };
  };
}

/**
 * The text a visitor reads in a panel: the text of every element the page put in it.
 * The stub element keeps children without aggregating their text, so the test joins it.
 *
 * :param panel: The stub element.
 * :return: The panel's text.
 */
function panelText(panel) {
  return panel.children.map((child) => child.textContent).join(" ");
}

/**
 * Restore the real fetch when a test is done.
 */
function restoreFetch() {
  delete globalThis.fetch;
}

class DeliveryClosureTest {
  /**
   * Create a registry with the site's actions registered.
   *
   * :return: A promise of the registry.
   */
  static async registry() {
    const registry = new ActionRegistry();
    await registerActions({
      register: registry.register.bind(registry, { base: BASE, network: NETWORK_NAME }),
    });
    return registry;
  }

  /**
   * Get one registered action by name.
   *
   * :param registry: The site's action registry.
   * :param name: The action's name.
   * :return: The action entry.
   */
  static action(registry, name) {
    for (const entry of registry.catalog({ base: BASE, network: NETWORK_NAME })) {
      if (entry.name === name) return entry;
    }
    throw new Error(`Action ${name} is not registered.`);
  }

  /**
   * Place a delivery order and authorize a delivery on it, as the page's own buttons
   * would. The order is a delivery, so a courier hand-over is possible.
   *
   * :param registry: The site's action registry.
   * :return: A promise of the page state.
   */
  static async arrangeDelivery(registry) {
    // The checkout form is on delivery with an address, as a visitor would leave it.
    fulfillmentField.value = "delivery";
    addressField.value = "12 Ropewalk";
    // A cart with pizzas, as the page's own buttons would leave it.
    App.page.addItem("margherita", 2);
    // The order itself is placed through the page operation the form calls.
    App.page.placeOrder({
      customerName: "Sam Lee",
      fulfillment: "delivery",
      address: "12 Ropewalk",
      orderTime: "",
      expectedVersion: App.page.version,
    });
    const state = JSON.parse(JSON.stringify(App.page.getState()));
    const mandateReceipt = App.page.authorizeDelivery({
      orderId: state.latestOrder.orderId,
      quoteId: "Q-test-quote",
      dropZone: "north",
      parcelSize: "small",
      itemCount: state.latestOrder.items.reduce((total, line) => total + line.quantity, 0),
      feeCents: 450,
      expectedVersion: state.cart.version,
    });
    assert.equal(mandateReceipt.ok, true, mandateReceipt.reason);
    return App.page.getState();
  }

  /**
   * The record_delivery action is registered, offered as a write, and describes what
   * it does without sending anything.
   */
  static async testRecordDeliveryActionIsRegistered() {
    const registry = await DeliveryClosureTest.registry();
    const entry = DeliveryClosureTest.action(registry, RECORD_ACTION);
    assert.ok(entry, "website_record_delivery is not registered.");
    assert.equal(entry.effect, "write");
    const description = entry.description;
    assert.ok(description.includes("job number"), "The description does not name the job number.");
    assert.ok(description.includes("sends nothing"), "The description does not say it sends nothing to the courier.");
    assert.ok(description.includes("cancel"), "The description does not mention the cancel the page offers.");
  }

  /**
   * Recording a job without an authorized delivery, or with no number, is refused and
   * changes nothing.
   */
  static async testRecordDeliveryRefusesWithoutAuthorizationOrNumber() {
    const registry = await DeliveryClosureTest.registry();
    App.page.clearDeliveryJob();
    App.page.deliveryMandate = null;
    const noAuthorization = await App.page.recordDelivery("J-test1");
    assert.equal(noAuthorization.ok, false);
    assert.equal(noAuthorization.field, "orderId");
    const noNumber = await App.page.recordDelivery("  ");
    assert.equal(noNumber.ok, false);
    assert.equal(noNumber.field, "jobId");
    assert.equal(App.page.deliveryJob, null);
  }

  /**
   * The recorded job's status converges from the desk's own reads: each read updates
   * the page, and a terminal status stops the polling.
   */
  static async testJobStatusConvergesFromTheDesk() {
    const registry = await DeliveryClosureTest.registry();
    await DeliveryClosureTest.arrangeDelivery(registry);
    stubDesk("assigned");
    try {
      const recorded = await App.page.recordDelivery("J-test1");
      assert.equal(recorded.ok, true, recorded.reason);
      assert.equal(recorded.job.status, "unknown", "The first status is unknown before the desk is read.");
      await App.page.refreshJobStatus();
      assert.equal(App.page.deliveryJob.status, "assigned");
      assert.equal(App.page.deliveryJob.jobId, "J-test1");
      assert.equal(App.page.deliveryJob.orderId, App.page.deliveryMandate.orderId);
      // Still moving: the poll is scheduled.
      assert.notEqual(App.page.jobPollTimer, null, "A moving job should schedule the next read.");
      // The desk advances the job to delivered: the next read settles it and stops.
      stubDesk("delivered");
      await App.page.refreshJobStatus();
      assert.equal(App.page.deliveryJob.status, "delivered");
      assert.equal(App.page.jobPollTimer, null, "A terminal status should stop the polling.");
      // The mandate panel shows the job and its status.
      assert.ok(panelText(App.page.mandatePanel).includes("J-test1"));
      assert.ok(panelText(App.page.mandatePanel).includes("delivered"));
    } finally {
      App.page.stopJobPoll();
      restoreFetch();
    }
  }

  /**
   * A failed read keeps the last status and keeps polling; it never invents a verdict.
   */
  static async testFailedReadKeepsStatusAndPolling() {
    const registry = await DeliveryClosureTest.registry();
    await DeliveryClosureTest.arrangeDelivery(registry);
    stubDesk("assigned");
    try {
      await App.page.recordDelivery("J-test1");
      await App.page.refreshJobStatus();
      assert.equal(App.page.deliveryJob.status, "assigned");
      App.page.stopJobPoll();
      // The desk goes away: the read fails, the status and the poll survive.
      globalThis.fetch = async () => {
        throw new Error("the network dropped");
      };
      await App.page.refreshJobStatus();
      assert.equal(App.page.deliveryJob.status, "assigned", "A failed read must not overwrite the last status.");
      assert.ok(App.page.deliveryJob.error, "The failed read should be recorded.");
      assert.notEqual(App.page.jobPollTimer, null, "A failed read on a moving job should keep polling.");
    } finally {
      App.page.stopJobPoll();
      restoreFetch();
    }
  }

  /**
   * Cancelling on the desk leaves both sites in the same state: the page records the
   * desk's answer and shows cancelled, with no poll left.
   */
  static async testCancelDeliveryConvergesBothSites() {
    const registry = await DeliveryClosureTest.registry();
    await DeliveryClosureTest.arrangeDelivery(registry);
    stubDesk("assigned");
    try {
      await App.page.recordDelivery("J-test1");
      await App.page.refreshJobStatus();
      assert.equal(App.page.deliveryJob.status, "assigned");
      // The desk accepts the cancel and answers with its own cancelled job.
      const cancelled = await App.page.cancelDelivery();
      assert.equal(cancelled.ok, true, cancelled.reason);
      assert.equal(App.page.deliveryJob.status, "cancelled");
      assert.equal(App.page.deliveryJob.jobId, "J-test1");
      assert.equal(App.page.jobPollTimer, null, "A cancelled job should stop the polling.");
      assert.ok(panelText(App.page.mandatePanel).includes("cancelled"));
      // The cancel is refused once the job is no longer assigned.
      const refused = await App.page.cancelDelivery();
      assert.equal(refused.ok, false);
      assert.equal(refused.field, "status");
    } finally {
      App.page.stopJobPoll();
      restoreFetch();
    }
  }

  /**
   * The desk's own rule is enforced: a cancel the desk refuses leaves the page's
   * status untouched and shows why.
   */
  static async testDeskRefusedCancelKeepsStatus() {
    const registry = await DeliveryClosureTest.registry();
    await DeliveryClosureTest.arrangeDelivery(registry);
    stubDesk("assigned", { ok: false, reason: "That job is now picked_up, not assigned." });
    try {
      await App.page.recordDelivery("J-test1");
      await App.page.refreshJobStatus();
      const refused = await App.page.cancelDelivery();
      assert.equal(refused.ok, false);
      assert.equal(refused.field, "status");
      assert.equal(App.page.deliveryJob.status, "assigned", "A refused cancel must not change the page's status.");
      assert.ok(App.page.deliveryJob.error, "The desk's reason should be shown.");
    } finally {
      App.page.stopJobPoll();
      restoreFetch();
    }
  }

  /**
   * A new order voids the recorded job along with the authorization, so a stale job
   * never shows on the new order's page.
   */
  static async testNewOrderClearsTheRecordedJob() {
    const registry = await DeliveryClosureTest.registry();
    await DeliveryClosureTest.arrangeDelivery(registry);
    stubDesk("assigned");
    try {
      await App.page.recordDelivery("J-test1");
      await App.page.refreshJobStatus();
      assert.notEqual(App.page.deliveryJob, null);
      // The visitor places another order: the earlier delivery is void.
      // The first order cleared the cart, so the new one starts with its own items.
      App.page.addItem("margherita", 1);
      App.page.placeOrder({
        customerName: "Ana Silva",
        fulfillment: "delivery",
        address: "3 Fish Quay",
        orderTime: "",
        expectedVersion: App.page.version,
      });
      assert.equal(App.page.deliveryJob, null, "A new order must clear the recorded job.");
      assert.equal(App.page.jobPollTimer, null);
    } finally {
      restoreFetch();
    }
  }
}

test("the record_delivery action is registered and describes itself", DeliveryClosureTest.testRecordDeliveryActionIsRegistered);
test("recording a job refuses without an authorization or a number", DeliveryClosureTest.testRecordDeliveryRefusesWithoutAuthorizationOrNumber);
test("the job's status converges from the desk's reads", DeliveryClosureTest.testJobStatusConvergesFromTheDesk);
test("a failed read keeps the status and keeps polling", DeliveryClosureTest.testFailedReadKeepsStatusAndPolling);
test("cancelling on the desk leaves both sites cancelled", DeliveryClosureTest.testCancelDeliveryConvergesBothSites);
test("a desk-refused cancel keeps the page's status", DeliveryClosureTest.testDeskRefusedCancelKeepsStatus);
test("a new order clears the recorded job", DeliveryClosureTest.testNewOrderClearsTheRecordedJob);
