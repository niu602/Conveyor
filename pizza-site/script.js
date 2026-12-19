// Little Oven Pizza's page: the menu, the cart, the checkout form and the demo order.
// The page's own buttons and form, and the assistant (site-actions.js and site.js), call
// the same methods on App.page, so both follow one set of rules.
import { ActionBridgeClient } from "./runtime/action-transport.js";
import { verifyCompletion } from "./receipt-crypto.js";

/**
 * Runs the Little Oven Pizza page and keeps its state in page memory.
 *
 * One instance, App.page, exists per page. Its operations check their whole input
 * first, refuse by returning {ok: false, reason, field} and change nothing then. Focus
 * moves and form resets stay in the page's own handlers, so the assistant never moves
 * focus or erases what the visitor typed.
 */
export class App {
  /**
   * The menu. Prices are integer cents. This is the data the assistant reads.
   */
  static MENU = [
    {
      id: "margherita",
      name: "Margherita",
      price: 1200,
      ingredients: "Tomato sauce, mozzarella, fresh basil, olive oil",
      dietary: "Vegetarian",
      allergens: "Wheat, milk",
    },
    {
      id: "pepperoni",
      name: "Pepperoni",
      price: 1400,
      ingredients: "Tomato sauce, mozzarella, pepperoni",
      dietary: "Contains meat",
      allergens: "Wheat, milk",
    },
    {
      id: "garden",
      name: "Garden Veggie",
      price: 1350,
      ingredients: "Gluten-free crust, tomato sauce, mozzarella, mushrooms, bell peppers, red onion",
      dietary: "Vegetarian · Gluten-free",
      allergens: "Milk",
    },
    {
      id: "vegan",
      name: "Roasted Veg",
      price: 1300,
      ingredients: "Tomato sauce, zucchini, bell peppers, mushrooms, olives, olive oil (no cheese)",
      dietary: "Vegan · Made without dairy",
      allergens: "Wheat",
    },
  ];

  /**
   * Facts that only the page's HTML holds, by topic, with the id of the element that
   * holds each one.
   */
  static FACTS = {
    demo: "demo-note",
    sizeAndFees: "menu-note",
    dietaryAndKitchen: "kitchen-note",
    delivery: "delivery-option",
    orderTimes: "order-time-note",
    addressAndPhone: "visit-note",
    openingHours: "opening-hours",
    neighbors: "around-note",
    courier: "courier-note",
  };

  /**
   * An order time today, as the page's time field gives it: HH:MM on a 24-hour clock.
   */
  static TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

  /**
   * The consent card shows the visitor only the first 140 characters of a request to a
   * partner site, so the mandate builds one that fits. The model is told to pass it
   * verbatim: counting characters is not something to leave to a model.
   */
  static REQUEST_LIMIT = 140;

  /**
   * Conveyor Courier's desk, whose intake answers the delivery's status reads and the
   * cancellation. The desk's CORS list already allows this site's origin, so the page
   * reads and cancels directly; nothing here writes a delivery.
   */
  static COURIER_DESK = "https://conveyor-courier.pages.dev";

  /**
   * Conveyor Courier's action bridge. The desk's get_dispatch_state is a public read
   * shared with every agent site, so the page and this site's own bridge both take the
   * delivery zones from it: the courier's own table, not a copy kept here.
   */
  static COURIER_BRIDGE = "https://conveyor-courier.pages.dev/bridge/action-bridge.html";

  /**
   * The hook that asks the visitor before this page contacts the courier desk.
   *
   * site.js installs it when the assistant starts, and it shows a card that names the
   * partner and the purpose. Without it this page contacts nobody: a page that cannot
   * ask does not ask, and it sends nothing either.
   */
  static courierConsent = null;

  /**
   * How often the page re-reads a job's status from the desk while it is still moving.
   */
  static JOB_POLL_MS = 15000;

  /**
   * Statuses that stop the status polling: the job will not move again.
   */
  static JOB_TERMINAL = new Set(["delivered", "cancelled"]);


  /**
   * The page object that the page, site-actions.js and site.js share. Set once below.
   */
  static page = null;

  /**
   * A fixed clock for tests, as a date-time string such as "2026-11-13T18:30:00", or
   * null for the real clock.
   */
  static fixedNow = null;

  /**
   * The day the order serial counts, as YYMMDD, and how many orders this tab has taken
   * on it. See orderReference().
   */
  static orderDay = null;
  static orderSerial = 0;

  /**
   * Find the page's elements and start with an empty cart.
   */
  constructor() {
    // Cart: menu id -> quantity, in the order the items were first added.
    this.cart = new Map();
    // Goes up on every cart change, so an order never uses a cart the visitor did not see.
    this.version = 0;
    this.latestOrder = null;
    // The delivery the visitor authorized for latestOrder, bound to its items and fee.
    // A new order clears it: an authorization never carries over to a different order.
    this.deliveryMandate = null;
    // The handed-over job once courier_dispatch reports its number: {jobId, orderId,
    // status, updatedAt}. The page reads the desk for the status and only writes to
    // cancel, so both sites converge on the desk's own state.
    this.deliveryJob = null;
    this.jobPollTimer = null;
    // The courier's quote for latestOrder, taken from the desk's own quote read when the
    // visitor asks what the run costs: {quoteId, dropZone, parcelSize, itemCount,
    // feeCents, feeText, etaMinutes, expiresAt}. A new order clears it.
    this.courierQuote = null;
    // The courier's delivery zones, read from its bridge when the visitor first picks
    // delivery. Null until the read answers; an empty array means it could not be read.
    this.zones = null;
    this.loadZonesPromise = null;
    this.form = document.querySelector("#checkout-form");
    this.nameField = document.querySelector("#customer-name");
    this.fulfillment = document.querySelector("#fulfillment");
    this.zone = document.querySelector("#zone");
    this.address = document.querySelector("#address");
    this.timeField = document.querySelector("#order-time");
    this.cartList = document.querySelector("#cart-items");
    this.confirmation = document.querySelector("#confirmation");
    this.mandatePanel = document.querySelector("#delivery-mandate");
  }

  /**
   * Return the current time, or the fixed test clock when one is set.
   *
   * :return: The current date and time.
   */
  static now() {
    return App.fixedNow === null ? new Date() : new Date(App.fixedNow);
  }

  /**
   * Format integer cents as the page shows them, such as "$12.00".
   *
   * :param cents: The amount in cents.
   * :return: The amount in US dollars.
   */
  static money(cents) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
    }).format(cents / 100);
  }

  /**
   * Read the courier's shared state through its action bridge.
   *
   * The desk's get_dispatch_state is a public read: it answers only what the courier's
   * own page shows, so any site may call it. The page's dropdown and this site's shared
   * read both take the zones from here, so both carry the courier's own table.
   *
   * :return: A promise of the state, or null when the courier cannot be read.
   */
  static async courierState() {
    const client = new ActionBridgeClient(App.COURIER_BRIDGE, "Conveyor Courier");
    try {
      await client.connect();
      const state = await client.request("execute", {
        name: "get_dispatch_state",
        args: {},
        requestId: `state-${App.now().getTime()}`,
      });
      return state && typeof state === "object" ? state : null;
    } catch {
      return null;
    } finally {
      client.dispose();
    }
  }

  /**
   * Read the courier's delivery zones.
   *
   * :return: A promise of the zones, or an empty array when the courier cannot be read.
   */
  static async courierZones() {
    const state = await App.courierState();
    const zones = state && state.zones;
    // The courier is somewhere the page cannot reach: the zones stay unknown, and
    // the form says so instead of guessing a delivery area.
    return Array.isArray(zones) ? zones : [];
  }

  /**
   * Ask the visitor, through the page's own hook, before this page contacts the
   * courier desk.
   *
   * @param info: The partner's name and origin, and what the contact is for.
   * @return: A promise of "allow" or "decline".
   */
  static async askCourier(info) {
    if (typeof App.courierConsent !== "function") {
      return "decline";
    }
    const answer = await App.courierConsent(info);
    return answer === "allow" ? "allow" : "decline";
  }

  /**
   * Price the latest order's delivery with the courier's own quote read.
   *
   * The quote is one of the desk's shared reads, as the zones are, so the page asks for
   * it here instead of spending a partner message on it: it names the drop zone, the
   * parcel size and the item count, never the visitor's details, and books nothing.
   * Leaving the partner message for the dispatch keeps that one hand-over inside the
   * agreement budget the runtime gives a turn, whatever else the turn has already done.
   *
   * The parcel size is the smallest the desk offers that fits the item count, so the fee
   * the visitor agrees to is the fee the desk itself would quote.
   *
   * :param order: The placed order the run is for.
   * :return: A promise of the desk's quote with dropZone and parcelSize, or a refusal.
   */
  static async courierQuote(order) {
    const itemCount = order.items.reduce((total, line) => total + line.quantity, 0);
    const client = new ActionBridgeClient(App.COURIER_BRIDGE, "Conveyor Courier");
    try {
      await client.connect();
      const state = await client.request("execute", {
        name: "get_dispatch_state",
        args: {},
        requestId: `quote-state-${App.now().getTime()}`,
      });
      const sizes = state && Array.isArray(state.parcelSizes) ? state.parcelSizes : [];
      const fitting = sizes
        .filter((size) => Number(size.maxItems) >= itemCount)
        .sort((a, b) => Number(a.maxItems) - Number(b.maxItems));
      if (!fitting.length) {
        return {
          ok: false,
          reason: `The courier has no parcel size for ${itemCount} ${itemCount === 1 ? "item" : "items"}, so this run cannot be priced.`,
        };
      }
      const quote = await client.request("execute", {
        name: "request_quote",
        args: { dropZone: order.zone, parcelSize: fitting[0].id, itemCount: itemCount },
        requestId: `quote-${App.now().getTime()}`,
      });
      if (!quote || typeof quote !== "object") {
        return { ok: false, reason: "The courier's desk gave no quote." };
      }
      return quote;
    } catch {
      return { ok: false, reason: "The courier's desk could not be reached from this page just now, so no quote was made." };
    } finally {
      client.dispose();
    }
  }

  /**
   * Find a menu item by id.
   *
   * :param id: The menu id.
   * :return: The menu item, or null when no item has that id.
   */
  static findItem(id) {
    for (const item of App.MENU) {
      if (item.id === id) {
        return item;
      }
    }
    return null;
  }

  /**
   * Build a refusal: nothing changed, and the reason says what to fix.
   *
   * :param reason: The message for the visitor.
   * :param field: The input the message is about.
   * :return: The refusal.
   */
  static refusal(reason, field) {
    return {
      ok: false,
      reason: reason,
      field: field,
    };
  }

  /**
   * Collapse the white space in page text, as a reader sees it.
   *
   * :param text: The text.
   * :return: The text on one line, trimmed.
   */
  static plain(text) {
    return String(text).replace(/\s+/g, " ").trim();
  }

  /**
   * Create an element with optional text and class. textContent keeps visitor input as data.
   *
   * :param tag: The tag name.
   * :param text: The text, or undefined for none.
   * :param className: The class, or undefined for none.
   * :return: The new element.
   */
  static element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) {
      node.textContent = text;
    }
    if (className) {
      node.className = className;
    }
    return node;
  }

  /**
   * Create a button with an accessible label.
   *
   * :param text: The visible text.
   * :param label: The aria-label.
   * :param handler: The click handler.
   * :return: The new button.
   */
  static button(text, label, handler) {
    const node = App.element("button", text);
    node.type = "button";
    node.setAttribute("aria-label", label);
    node.addEventListener("click", handler);
    return node;
  }

  /**
   * Connect the form and render the menu and the empty cart.
   */
  start() {
    this.form.addEventListener("input", this.clearMessage.bind(this));
    this.fulfillment.addEventListener("change", this.updateFulfillment.bind(this));
    this.zone.addEventListener("change", this.refreshDeliveryFields.bind(this));
    this.form.addEventListener("submit", this.onSubmit.bind(this));
    this.renderMenu();
    this.renderCart();
    this.updateFulfillment();
  }

  /**
   * List the menu ids, for the assistant's action schemas.
   *
   * :return: The ids in menu order.
   */
  catalogIds() {
    const ids = [];
    for (const item of App.MENU) {
      ids.push(item.id);
    }
    return ids;
  }

  /**
   * Render one article per menu item, each with its own Add to cart button.
   */
  renderMenu() {
    const list = document.querySelector("#menu-items");
    for (const item of App.MENU) {
      const article = App.element("article", undefined, "menu-item");
      const heading = App.element("div", undefined, "item-heading");
      heading.append(App.element("h3", item.name), App.element("strong", App.money(item.price)));
      const actions = App.element("div", undefined, "item-actions");
      actions.append(App.element("span", item.dietary, "dietary"),
        App.button("Add to cart", `Add ${item.name} to cart`, this.stepFromButton.bind(this, item.id, 1)));
      article.append(heading, App.element("p", item.ingredients),
        App.element("p", `Allergens: ${item.allergens}.`, "demo-note"), actions);
      list.append(article);
    }
  }

  /**
   * Add up the cart.
   *
   * :return: The total in cents.
   */
  cartTotal() {
    let total = 0;
    for (const [id, quantity] of this.cart) {
      total += App.findItem(id).price * quantity;
    }
    return total;
  }

  /**
   * Read the page's data and state for the assistant: today's date and time, the menu,
   * the page-only facts, the cart with its version and the latest demo order in this tab.
   *
   * :return: The state as plain JSON, with copies rather than live objects.
   */
  getState() {
    return {
      today: App.today(),
      menu: App.menuState(),
      pageFacts: this.pageFacts(),
      zones: this.zones || [],
      cart: this.cartState(),
      latestOrder: this.latestOrder === null ? null : App.orderState(this.latestOrder),
      deliveryMandate: this.mandateState(),
      deliveryJob: this.jobState(),
    };
  }

  /**
   * Describe today, worked out from the clock each time, since the page may stay open
   * past midnight.
   *
   * :return: The date as YYYY-MM-DD, the same day with its weekday, and the time as HH:MM.
   */
  static today() {
    const now = App.now();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    const hours = String(now.getHours()).padStart(2, "0");
    const minutes = String(now.getMinutes()).padStart(2, "0");
    return {
      date: `${now.getFullYear()}-${month}-${day}`,
      day: new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(now),
      time: `${hours}:${minutes}`,
    };
  }

  /**
   * Describe the menu with prices as the page shows them.
   *
   * :return: One entry per menu item.
   */
  static menuState() {
    const menu = [];
    for (const item of App.MENU) {
      menu.push({
        id: item.id,
        name: item.name,
        price: App.money(item.price),
        ingredients: item.ingredients,
        dietary: item.dietary,
        allergens: item.allergens,
      });
    }
    return menu;
  }

  /**
   * Read the facts that only the page's HTML holds, with each link's address.
   *
   * :return: The facts by topic, each with its text and links.
   */
  pageFacts() {
    return App.factsIn(document);
  }

  /**
   * Read the page's facts from a document of the page: the page itself, or the copy the
   * action bridge fetches (bridge/bridge-actions.js).
   *
   * :param doc: The page's document.
   * :return: The facts by topic, each with its text and links.
   */
  static factsIn(doc) {
    const facts = {};
    for (const [topic, id] of Object.entries(App.FACTS)) {
      facts[topic] = App.fact(doc.querySelector(`#${id}`));
    }
    return facts;
  }

  /**
   * Read one page element's text and the address of each link in it.
   *
   * :param element: The element.
   * :return: The text and the links.
   */
  static fact(element) {
    const links = [];
    // textContent leaves out a link's address, so read each href too.
    for (const link of element.querySelectorAll("a")) {
      links.push({
        text: App.plain(link.textContent),
        href: link.href,
      });
    }
    return {
      text: App.plain(element.textContent),
      links: links,
    };
  }

  /**
   * Describe the cart: its version, each line and the total, as the page shows them.
   *
   * :return: The cart as plain JSON.
   */
  cartState() {
    return {
      version: this.version,
      items: this.cartLines(),
      total: App.money(this.cartTotal()),
    };
  }

  /**
   * List the cart's lines in the order the items were first added.
   *
   * :return: One entry per line, with id, name, quantity and line total.
   */
  cartLines() {
    const lines = [];
    for (const [id, quantity] of this.cart) {
      const item = App.findItem(id);
      lines.push({
        id: id,
        name: item.name,
        quantity: quantity,
        lineTotal: App.money(item.price * quantity),
      });
    }
    return lines;
  }

  /**
   * Check cart lines without changing anything.
   *
   * :param lines: A list of {id, quantity}.
   * :return: A refusal, or null when every line is valid.
   */
  static checkLines(lines) {
    if (!Array.isArray(lines) || lines.length === 0) {
      return App.refusal("Name at least one pizza.", "items");
    }
    const seen = new Set();
    for (const line of lines) {
      if (App.findItem(line.id) === null) {
        return App.refusal(`The menu has no pizza with the id "${line.id}".`, "id");
      }
      if (seen.has(line.id)) {
        return App.refusal("List each pizza only once.", "id");
      }
      seen.add(line.id);
      if (!Number.isInteger(line.quantity) || line.quantity < 0) {
        return App.refusal("Give each quantity as a whole number, 0 or more.", "quantity");
      }
    }
    return null;
  }

  /**
   * Set the exact quantity of each listed pizza. 0 removes it, and pizzas not listed
   * stay as they are. Every line is checked before any changes.
   *
   * :param lines: A list of {id, quantity}.
   * :return: {ok: true, cart} with the new version, or a refusal.
   */
  setQuantities(lines) {
    const refused = App.checkLines(lines);
    if (refused !== null) {
      return refused;
    }
    const messages = [];
    for (const line of lines) {
      if (line.quantity) {
        this.cart.set(line.id, line.quantity);
      } else {
        this.cart.delete(line.id);
      }
      messages.push(`${App.findItem(line.id).name}: ${line.quantity} in cart.`);
    }
    this.version += 1;
    this.renderCart();
    document.querySelector("#cart-status").textContent =
      `${messages.join(" ")} Total ${App.money(this.cartTotal())}.`;
    return {
      ok: true,
      cart: this.cartState(),
    };
  }

  /**
   * Add a quantity of one pizza to the cart, keeping the rest.
   *
   * :param id: The menu id.
   * :param quantity: How many to add, 1 or more.
   * :return: {ok: true, cart} with the new version, or a refusal.
   */
  addItem(id, quantity) {
    if (App.findItem(id) === null) {
      return App.refusal(`The menu has no pizza with the id "${id}".`, "id");
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      return App.refusal("Add at least one pizza, as a whole number.", "quantity");
    }
    return this.setQuantities([
      {
        id: id,
        quantity: (this.cart.get(id) || 0) + quantity,
      },
    ]);
  }

  /**
   * Change one pizza's quantity by a step, never below 0. The page's buttons use this.
   *
   * :param id: The menu id.
   * :param change: The step, such as 1 or -1.
   * :return: {ok: true, cart}, or a refusal.
   */
  changeQuantity(id, change) {
    return this.setQuantities([
      {
        id: id,
        quantity: Math.max(0, (this.cart.get(id) || 0) + change),
      },
    ]);
  }

  /**
   * Handle a menu or cart button that steps a quantity, keeping keyboard focus in the cart.
   *
   * :param id: The menu id.
   * :param change: The step, such as 1 or -1.
   */
  stepFromButton(id, change) {
    const label = this.focusedCartLabel();
    this.changeQuantity(id, change);
    this.restoreCartFocus(label);
  }

  /**
   * Handle a cart line's Remove button, keeping keyboard focus in the cart.
   *
   * :param id: The menu id.
   */
  removeFromButton(id) {
    const label = this.focusedCartLabel();
    this.setQuantities([
      {
        id: id,
        quantity: 0,
      },
    ]);
    this.restoreCartFocus(label);
  }

  /**
   * Read the label of the cart button that has focus, before the cart is rebuilt.
   *
   * :return: The button's aria-label, or null when focus is not in the cart.
   */
  focusedCartLabel() {
    const active = document.activeElement;
    if (active && this.cartList.contains(active)) {
      return active.getAttribute("aria-label");
    }
    return null;
  }

  /**
   * Put focus back on the rebuilt button with the same label, or on the name field when
   * that line is gone.
   *
   * :param label: The label from focusedCartLabel(), or null to do nothing.
   */
  restoreCartFocus(label) {
    if (!label) {
      return;
    }
    let next = null;
    for (const node of this.cartList.querySelectorAll("button")) {
      if (next === null && node.getAttribute("aria-label") === label) {
        next = node;
      }
    }
    (next || this.nameField).focus();
  }

  /**
   * Rebuild the cart list, its total and the order button. It moves no focus.
   */
  renderCart() {
    this.cartList.replaceChildren();
    for (const [id, quantity] of this.cart) {
      const item = App.findItem(id);
      const row = App.element("li");
      const line = App.element("div", undefined, "cart-line");
      line.append(App.element("strong", item.name), App.element("span", App.money(item.price * quantity)));
      const controls = App.element("div", undefined, "quantity-controls");
      const remove = App.button("Remove", `Remove ${item.name}`, this.removeFromButton.bind(this, id));
      remove.className = "remove";
      controls.append(App.button("−", `Decrease ${item.name} quantity`, this.stepFromButton.bind(this, id, -1)),
        App.element("span", String(quantity)),
        App.button("+", `Increase ${item.name} quantity`, this.stepFromButton.bind(this, id, 1)), remove);
      row.append(line, controls);
      this.cartList.append(row);
    }
    document.querySelector("#empty-cart").hidden = this.cart.size > 0;
    document.querySelector("#cart-total").textContent = App.money(this.cartTotal());
    document.querySelector("#place-order").disabled = this.cart.size === 0;
  }

  /**
   * Show the delivery fields only for delivery, fill the zone list from the courier's
   * own table, and enable the address once the visitor can be served.
   */
  updateFulfillment() {
    const delivery = this.fulfillment.value === "delivery";
    document.querySelector("#delivery-fields").hidden = !delivery;
    if (delivery) {
      if (this.zones === null) {
        this.loadZones();
      } else {
        this.fillZoneOptions();
      }
    }
    this.refreshDeliveryFields();
  }

  /**
   * Read the courier's zones once, the first time the visitor picks delivery. The
   * dropdown stays empty until the courier answers, and the address waits for a zone.
   */
  loadZones() {
    if (this.zones !== null || this.loadZonesPromise) return;
    this.loadZonesPromise = App.courierZones().then(
      (zones) => this.applyZones(zones),
      () => this.applyZones([]),
    );
  }

  /**
   * Store a zone table and list it in the dropdown, then re-check the address field.
   *
   * :param zones: The courier's zones, or an empty array when none could be read.
   */
  applyZones(zones) {
    this.zones = zones;
    this.loadZonesPromise = null;
    this.fillZoneOptions();
    this.refreshDeliveryFields();
  }

  /**
   * Replace the dropdown's options with the courier's served zones, in the courier's
   * own order. A zone the courier does not serve is left out, so the visitor cannot
   * pick an area we do not deliver to. With no table in hand, the dropdown says why.
   */
  fillZoneOptions() {
    const options = [];
    const placeholder = App.element("option", "Choose a delivery zone");
    placeholder.value = "";
    options.push(placeholder);
    for (const zone of this.zones || []) {
      if (zone.served === false) continue;
      const option = App.element("option", zone.name);
      option.value = zone.id;
      options.push(option);
    }
    if (!(this.zones || []).length) {
      const note = App.element("option", "Delivery zones are unavailable right now");
      note.value = "";
      note.disabled = true;
      options.push(note);
    }
    this.zone.replaceChildren(...options);
  }

  /**
   * Whether the courier serves the zone, or null when the page has no zone table to
   * check against.
   *
   * :param zoneId: The zone's id.
   * :return: True when it is served, false when it is not, or null when unknown.
   */
  zoneServed(zoneId) {
    if (!this.zones || this.zones.length === 0) return null;
    const zone = this.zones.find((entry) => entry.id === zoneId);
    return zone ? zone.served !== false : false;
  }

  /**
   * Enable the address once the visitor can be served: when the courier's table is
   * not in hand, or when a zone the courier serves is chosen. The zone itself is
   * required only when the table is in hand, since then the page can check it.
   */
  refreshDeliveryFields() {
    const delivery = this.fulfillment.value === "delivery";
    const known = this.zones !== null && this.zones.length > 0;
    this.zone.required = delivery && known;
    const served = delivery && (!known || this.zoneServed(this.zone.value) === true);
    this.address.disabled = !served;
    this.address.required = served;
  }

  /**
   * Store the courier's zone table directly, as a re-read or a test would.
   *
   * :param zones: The zones.
   */
  setZones(zones) {
    this.applyZones(Array.isArray(zones) ? zones : []);
  }

  /**
   * Check a demo order against the current cart without placing it. The confirmation
   * dialog calls this too, so it shows exactly what would be ordered.
   *
   * :param details: customerName, fulfillment ("pickup" or "delivery"), zone (the
   *   delivery zone, for delivery when the courier's table is in hand), address,
   *   orderTime (HH:MM or empty for as soon as possible) and expectedVersion.
   * :return: A refusal, or {ok: true} with the name, destination, time, items and total.
   */
  checkOrder(details) {
    if (!this.cart.size) {
      return App.refusal("Your cart is empty. Add a pizza to get started.", "cart");
    }
    if (details.expectedVersion !== this.version) {
      return App.refusal("The cart has changed since it was read. Read it again and check it with the visitor before ordering.", "expectedVersion");
    }
    const name = String(details.customerName || "").trim();
    if (!name) {
      return App.refusal("Please enter your name.", "customerName");
    }
    if (details.fulfillment !== "pickup" && details.fulfillment !== "delivery") {
      return App.refusal("Please choose pickup or delivery.", "fulfillment");
    }
    const delivery = details.fulfillment === "delivery";
    // The page's address field is disabled for pickup, so an address is used only for delivery.
    const address = delivery ? String(details.address || "").trim() : "";
    const zone = delivery ? String(details.zone || "").trim() : "";
    // The courier's zone table is the page's own rule for a delivery: the order names a
    // zone the courier serves. With no table in hand the page cannot check, so it only
    // asks for an address.
    if (delivery && this.zones && this.zones.length > 0) {
      if (!zone) {
        return App.refusal("Please choose a delivery zone.", "zone");
      }
      if (this.zoneServed(zone) === false) {
        return App.refusal("That zone is outside the delivery area. Choose a zone the courier serves.", "zone");
      }
    }
    if (delivery && !address) {
      return App.refusal("Please enter a delivery address.", "address");
    }
    const time = String(details.orderTime || "").trim();
    // The page's time field always gives HH:MM; the assistant's text may not.
    if (time && !App.TIME.test(time)) {
      return App.refusal("Please give the time as HH:MM on a 24-hour clock, such as 18:30.", "orderTime");
    }
    return {
      ok: true,
      name: name,
      fulfillment: details.fulfillment,
      zone: zone,
      address: address,
      destination: delivery ? `Delivery to ${address}` : "Pickup at Little Oven Pizza",
      when: time || "as soon as possible",
      items: this.cartLines(),
      total: App.money(this.cartTotal()),
    };
  }

  /**
   * Make the order from a check that passed, with a new order number. The page and the
   * bridge's order window both use it.
   *
   * :param check: The result of checkOrder() when it passed.
   * :return: The order: its number, name, pickup or delivery, address, time, items and total.
   */
  static orderFrom(check) {
    return {
      orderId: App.orderReference(App.now()),
      name: check.name,
      fulfillment: check.fulfillment,
      zone: check.zone,
      address: check.address,
      destination: check.destination,
      when: check.when,
      items: check.items,
      total: check.total,
    };
  }

  /**
   * The reference a new order gets: the shop's letters, the day, and the place this run
   * holds in that day's orders, as LO-261214-0042.
   *
   * The page keeps no records between visits, so the serial counts the orders this tab
   * has taken today and a reload starts at one again; a tab left open past midnight
   * starts again at one too.
   *
   * :param now: The time the order is taken.
   * :return: The order's reference.
   */
  static orderReference(now) {
    const day = [
      String(now.getFullYear() % 100).padStart(2, "0"),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("");
    if (App.orderDay !== day) {
      App.orderDay = day;
      App.orderSerial = 0;
    }
    App.orderSerial += 1;
    return `LO-${day}-${String(App.orderSerial).padStart(4, "0")}`;
  }

  /**
   * Place the demo order for the whole cart, show its confirmation and empty the cart.
   * Nothing is paid, sent or cooked. It leaves the page's form and focus alone.
   *
   * :param details: The same details as checkOrder().
   * :return: {ok: true, order, cart}, or a refusal from checkOrder().
   */
  placeOrder(details) {
    const check = this.checkOrder(details);
    if (!check.ok) {
      return check;
    }
    const order = App.orderFrom(check);
    document.querySelector("#order-summary").textContent =
      `${order.name}, your order ${order.orderId} is received. ${order.destination}, ${order.when}.`;
    const rows = [];
    for (const line of order.items) {
      rows.push(App.element("li", `${line.quantity} × ${line.name} — ${line.lineTotal}`));
    }
    document.querySelector("#order-items").replaceChildren(...rows);
    document.querySelector("#order-total").textContent = `Total: ${order.total}`;
    this.latestOrder = order;
    // A new order is a different order: any earlier delivery authorization is void,
    // and so is the quote priced against the old one.
    this.deliveryMandate = null;
    this.courierQuote = null;
    this.clearDeliveryJob();
    this.renderMandate();
    this.cart.clear();
    this.version += 1;
    this.renderCart();
    // An old refusal on the page's form must not sit next to the new confirmation.
    this.nameField.setCustomValidity("");
    this.address.setCustomValidity("");
    this.timeField.setCustomValidity("");
    this.confirmation.hidden = false;
    return {
      ok: true,
      order: App.orderState(order),
      cart: this.cartState(),
    };
  }

  /**
   * Describe an order for the assistant. It leaves out the visitor's name, address and
   * the destination sentence built from them: the assistant only needs to know which
   * order exists, what is in it and what it costs. The courier's request carries the
   * drop zone and the item count, never the street address, and the page's own
   * confirmation and the bridge's order window read the full record from page memory.
   * This is the same field set the bridge's OrderWindow.describe() already returns.
   *
   * :param order: The order as the page stores it.
   * :return: A copy with the order number, pickup or delivery, when, items and total.
   */
  static orderState(order) {
    return JSON.parse(JSON.stringify({
      orderId: order.orderId,
      fulfillment: order.fulfillment,
      zone: order.zone,
      when: order.when,
      items: order.items,
      total: order.total,
    }));
  }

  /**
   * Price this order's delivery with the courier's own quote read and hand the result
   * back to the assistant, which reports the fee to the visitor.
   *
   * The quote is a read of the desk's published prices, not a message to its assistant,
   * so the page asks for it here. That leaves the partner message free for the hand-over,
   * which is the one step the visitor has to agree to before anything moves.
   *
   * The read reaches another site, so the visitor is asked first: the page shows a card
   * that names the courier desk and the purpose, and sends nothing until they agree.
   * A refusal is a refusal, not a failure: the desk is never contacted.
   *
   * :return: A promise of {ok: true, quoteId, dropZone, parcelSize, itemCount, feeCents,
   *   feeText, etaMinutes, expiresAt}, or a refusal.
   */
  async getCourierQuote() {
    if (this.latestOrder === null) {
      return App.refusal("Place the order first: there is no delivery to price.", "orderId");
    }
    if (this.latestOrder.fulfillment !== "delivery") {
      return App.refusal("That order is for pickup, so the courier has nothing to price.", "orderId");
    }
    if (!this.latestOrder.zone) {
      return App.refusal("Choose a delivery zone on the order form first, then ask for the fee.", "zone");
    }
    const consent = await App.askCourier({
      partner: "Conveyor Courier",
      origin: App.COURIER_DESK,
      purpose: "a read-only price request for this delivery. Nothing is booked and nothing is sent to them.",
    });
    if (consent !== "allow") {
      return App.refusal("The visitor did not agree to contact the courier desk, so no quote was made.", "quoteId");
    }
    const quote = await App.courierQuote(this.latestOrder);
    if (!quote.ok) {
      return App.refusal(String(quote.reason || "The courier's desk gave no quote."), "quoteId");
    }
    this.courierQuote = {
      quoteId: String(quote.quoteId || ""),
      dropZone: String(quote.dropZone || ""),
      parcelSize: String(quote.parcelSize || ""),
      itemCount: Number(quote.itemCount) || 0,
      feeCents: Number(quote.feeCents) || 0,
      feeText: String(quote.feeText || ""),
      etaMinutes: Number(quote.etaMinutes) || 0,
      expiresAt: String(quote.expiresAt || ""),
    };
    return { ok: true, ...this.courierQuote };
  }

  /**
   * Check a delivery hand-off without changing anything. The confirmation dialog calls
   * this first, so a hand-off the site would refuse never opens a dialog.
   *
   * The page cannot re-price the courier's quote, so it binds what it does own: the order
   * the visitor is looking at, its item count, and the fee the visitor agreed to. The
   * courier's desk separately refuses a fee that does not match its own quote.
   *
   * :param details: orderId, quoteId, dropZone, parcelSize, itemCount, feeCents,
   *   expectedVersion.
   * :return: A refusal, or {ok: true} with the bound values and the request to send.
   */
  checkDeliveryHandoff(details) {
    if (this.latestOrder === null) {
      return App.refusal("Place the order first: there is no order to hand to a courier.", "orderId");
    }
    if (details.expectedVersion !== this.version) {
      return App.refusal("The page has changed since it was read. Read it again and check the order with the visitor before authorizing a delivery.", "expectedVersion");
    }
    const orderId = String(details.orderId || "").trim();
    if (orderId !== this.latestOrder.orderId) {
      return App.refusal(`That is not the latest order in this tab. The latest is ${this.latestOrder.orderId}.`, "orderId");
    }
    if (this.latestOrder.fulfillment !== "delivery") {
      return App.refusal("That order is for pickup, so there is nothing for a courier to bring.", "orderId");
    }
    const count = this.latestOrder.items.reduce((total, line) => total + line.quantity, 0);
    if (details.itemCount !== count) {
      return App.refusal(`The order has ${count} ${count === 1 ? "item" : "items"}, not ${details.itemCount}. Read it again before authorizing.`, "itemCount");
    }
    const quoteId = String(details.quoteId || "").trim();
    if (!quoteId) {
      return App.refusal("Ask the courier for a quote first, then pass the quote reference it gave.", "quoteId");
    }
    const dropZone = String(details.dropZone || "").trim();
    if (!dropZone) {
      return App.refusal("Give the delivery zone the courier quoted for.", "dropZone");
    }
    const parcelSize = String(details.parcelSize || "").trim();
    if (!parcelSize) {
      return App.refusal("Give the parcel size the courier quoted for.", "parcelSize");
    }
    if (!Number.isInteger(details.feeCents) || details.feeCents < 0) {
      return App.refusal("Give the fee in cents exactly as the courier quoted it.", "feeCents");
    }
    const request = App.courierRequest({
      orderId: orderId,
      quoteId: quoteId,
      dropZone: dropZone,
      parcelSize: parcelSize,
      itemCount: count,
      feeCents: details.feeCents,
    });
    if (request.length > App.REQUEST_LIMIT) {
      return App.refusal(`Those details make a ${request.length}-character request, over the ${App.REQUEST_LIMIT} the consent card shows. Shorten the zone or parcel size, or ask the courier for a shorter quote reference.`, "quoteId");
    }
    return {
      ok: true,
      orderId: orderId,
      quoteId: quoteId,
      dropZone: dropZone,
      parcelSize: parcelSize,
      itemCount: count,
      feeCents: details.feeCents,
      feeText: App.money(details.feeCents),
      itemSummary: App.itemSummary(this.latestOrder.items),
      orderTotal: this.latestOrder.total,
      request: request,
    };
  }

  /**
   * Record the delivery the visitor authorized, and give back the exact request to send
   * to the courier. Nothing is sent from here: the courier's own window takes the
   * visitor's name, phone and address, and this page never asks for them.
   *
   * :param details: The same details as checkDeliveryHandoff().
   * :return: {ok: true, mandate}, or a refusal from the check.
   */
  authorizeDelivery(details) {
    const check = this.checkDeliveryHandoff(details);
    if (!check.ok) {
      return check;
    }
    const mandate = {
      orderId: check.orderId,
      quoteId: check.quoteId,
      dropZone: check.dropZone,
      parcelSize: check.parcelSize,
      itemCount: check.itemCount,
      itemSummary: check.itemSummary,
      feeCents: check.feeCents,
      feeText: check.feeText,
      orderTotal: check.orderTotal,
      request: check.request,
      authorizedAt: App.now().toISOString(),
    };
    this.deliveryMandate = mandate;
    // A new authorization is a new hand-over: the earlier job, if any, is void.
    this.clearDeliveryJob();
    this.renderMandate();
    return { ok: true, mandate: JSON.parse(JSON.stringify(mandate)) };
  }

  /**
   * Show the authorized delivery where the page's own confirmation sits, with the
   * job's status once the courier has taken it.
   */
  renderMandate() {
    const mandate = this.deliveryMandate;
    if (mandate === null) {
      this.mandatePanel.hidden = true;
      this.mandatePanel.replaceChildren();
      return;
    }
    const parts = [
      App.element("h3", "Delivery authorized"),
      App.element("p", `Order ${mandate.orderId} — ${mandate.itemSummary}.`),
      App.element("p", `${mandate.dropZone}, ${mandate.parcelSize}, ${mandate.itemCount} ${mandate.itemCount === 1 ? "item" : "items"}. Courier fee ${mandate.feeText}.`),
    ];
    if (this.deliveryJob === null) {
      parts.push(App.element("p", "Nothing has been sent yet. The courier's own window takes your name, phone and address."));
    } else {
      parts.push(...this.jobStatusBlock());
    }
    this.mandatePanel.replaceChildren(...parts);
    this.mandatePanel.hidden = false;
  }

  /**
   * The status block for a handed-over job: the job number, the desk's own status,
   * and the cancel button while the job can still be cancelled.
   *
   * :return: The block's elements.
   */
  jobStatusBlock() {
    const job = this.deliveryJob;
    const block = [
      App.element("h4", "Delivery status"),
      App.element("p", `Job ${job.jobId} · ${App.jobStatusText(job.status)}.`),
    ];
    if (job.status === "assigned") {
      const button = App.element("button", "Cancel this delivery");
      button.type = "button";
      button.addEventListener("click", () => this.cancelDelivery());
      block.push(button);
    } else if (job.status === "cancelled") {
      block.push(App.element("p", "Cancelled on the courier's desk — both sites show it as cancelled."));
    } else if (job.status === "delivered") {
      // Show completion verification state:
      // confirmed (true) -> "配送已由快递台签名确认"
      // unknown (null) -> "快递台未启用签名"
      // false -> "签名不符，请核对"
      let statusP = null;
      if (job.completionVerified === true) {
        statusP = App.element("p", "Delivery confirmed by the courier desk's signed completion receipt.");
      } else if (job.completionVerified === false) {
        statusP = App.element("p", "The completion signature does not match. Check this delivery with the desk.");
      } else {
        statusP = App.element("p", "The desk did not sign this completion.");
      }
      block.push(statusP);
    }
    if (job.error) {
      block.push(App.element("p", `The desk could not be read just now: ${job.error}. The status will refresh.`));
    }
    return block;
  }

  /**
   * The desk's status in the page's own words.
   *
   * :param status: The desk's status string.
   * :return: The readable status.
   */
  static jobStatusText(status) {
    switch (status) {
      case "assigned":
        return "a courier is assigned";
      case "picked_up":
        return "the courier has picked it up";
      case "delivered":
        return "delivered";
      case "cancelled":
        return "cancelled";
      default:
        return String(status);
    }
  }

  /**
   * Describe the handed-over job for the assistant, as a copy.
   *
   * :return: The job, or null when nothing was handed over.
   */
  jobState() {
    return this.deliveryJob === null
      ? null
      : JSON.parse(JSON.stringify(this.deliveryJob));
  }

  /**
   * Record the job number the courier's window reported, and start reading its status
   * from the desk. The number belongs to this page's authorized delivery: without an
   * authorization there is nothing to record it against.
   *
   * :param jobId: The job number from courier_dispatch's result.
   * :return: {ok: true, job}, or a refusal.
   */
  recordDelivery(jobId) {
    const id = String(jobId || "").trim();
    if (!id) {
      return App.refusal("Give the job number the courier's window reported.", "jobId");
    }
    if (this.deliveryMandate === null) {
      return App.refusal("Authorize a delivery on this order first; there is no delivery to record a job for.", "orderId");
    }
    if (this.deliveryJob !== null && this.deliveryJob.jobId === id) {
      return { ok: true, job: this.jobState() };
    }
    this.deliveryJob = {
      jobId: id,
      orderId: this.deliveryMandate.orderId,
      status: "unknown",
      updatedAt: App.now().toISOString(),
      error: null,
    };
    this.renderMandate();
    this.refreshJobStatus();
    return { ok: true, job: this.jobState() };
  }

  /**
   * Read the job's status from the desk once. The desk is the source of truth: the
   * page only displays what it reads. A failed read keeps the last status and keeps
   * polling; a terminal status stops it.
   */
  async refreshJobStatus() {
    const job = this.deliveryJob;
    if (job === null) {
      return;
    }
    try {
      const response = await fetch(`${App.COURIER_DESK}/api/jobs/${encodeURIComponent(job.jobId)}`, {
        headers: { "Accept": "application/json" },
      });
      if (!response.ok) {
        throw new Error(`the desk answered ${response.status}`);
      }
      const result = await response.json();
      if (!result.ok) {
        throw new Error(result.reason || "the desk refused the read");
      }
      // Build the job+completion composite for signing.
      // The desk returns a flat structure: { ok: true, jobId, status, ... } not { ok: true, job: {...} }
      let completionVerified = null;
      if (result.status === "delivered" && result.completion) {
        try {
          // Fetch the key by kid. The page reads /api/pubkey and picks the key whose kid matches.
          const pubkeyResp = await fetch(`${App.COURIER_DESK}/api/pubkey`);
          if (pubkeyResp.ok) {
            const keys = await pubkeyResp.json();
            const keyEntry = keys.keys?.find((k) => k.kid === result.completion.kid) || keys.find((k) => k.kid === result.completion.kid);
            if (keyEntry) {
              // Flatten job fields required by completionPayload into a single object.
              const part = {
                jobId: result.jobId,
                pizzaOrderRef: result.pizzaOrderRef,
                feeCents: result.feeCents,
                status: result.status,
                deliveredAt: result.deliveredAt || result.completion.deliveredAt,
              };
              if (await verifyCompletion(keyEntry, part)) {
                completionVerified = true;
              }
            } else {
              // key not found by kid: mark unknown, do not fail the page
              completionVerified = false;
            }
          } else {
            // fetch failed: unknown
            completionVerified = null;
          }
        } catch {
          // any error in verification -> unknown, not failed display
          completionVerified = null;
        }
      }
      this.deliveryJob = {
        jobId: result.jobId,
        orderId: job.orderId,
        status: result.status,
        updatedAt: App.now().toISOString(),
        error: null,
        completionVerified,
      };
    } catch (error) {
      this.deliveryJob = { ...this.deliveryJob, error: String((error && error.message) || error) };
    }
    this.renderMandate();
    if (this.deliveryJob !== null && !App.JOB_TERMINAL.has(this.deliveryJob.status)) {
      this.scheduleJobPoll();
    } else {
      this.stopJobPoll();
    }
  }

  /**
   * Schedule the next status read while the job is still moving.
   */
  scheduleJobPoll() {
    if (this.jobPollTimer !== null) {
      return;
    }
    this.jobPollTimer = setTimeout(() => {
      this.jobPollTimer = null;
      this.refreshJobStatus();
    }, App.JOB_POLL_MS);
  }

  /**
   * Stop the status polling, when the job reached a terminal status or was cleared.
   */
  stopJobPoll() {
    if (this.jobPollTimer !== null) {
      clearTimeout(this.jobPollTimer);
      this.jobPollTimer = null;
    }
  }

  /**
   * Clear the handed-over job, when the authorization it belonged to is void.
   */
  clearDeliveryJob() {
    this.stopJobPoll();
    this.deliveryJob = null;
  }

  /**
   * Cancel the job on the courier's desk. The desk enforces its own rule: only a job
   * still assigned can be cancelled, and the page passes the status it read so a race
   * is refused rather than double-applied. On success both sites show cancelled.
   *
   * :return: {ok: true, job}, or a refusal.
   */
  async cancelDelivery() {
    const job = this.deliveryJob;
    if (job === null) {
      return App.refusal("There is no handed-over delivery to cancel on this order.", "jobId");
    }
    if (job.status !== "assigned") {
      return App.refusal(`That delivery is ${App.jobStatusText(job.status)}, so it can no longer be cancelled on the courier's desk.`, "status");
    }
    try {
      const response = await fetch(`${App.COURIER_DESK}/api/jobs/${encodeURIComponent(job.jobId)}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedStatus: job.status }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        this.deliveryJob = { ...job, error: result.reason || `the desk answered ${response.status}` };
        this.renderMandate();
        return App.refusal(this.deliveryJob.error, "status");
      }
      this.deliveryJob = {
        jobId: result.jobId,
        orderId: job.orderId,
        status: result.status,
        updatedAt: App.now().toISOString(),
        error: null,
      };
      // Cancelled is terminal: the poll the last read scheduled has nothing left to do.
      this.stopJobPoll();
    } catch (error) {
      this.deliveryJob = { ...job, error: String((error && error.message) || error) };
      this.renderMandate();
      return App.refusal(this.deliveryJob.error, "status");
    }
    this.renderMandate();
    return { ok: true, job: this.jobState() };
  }

  /**
   * Describe the authorized delivery for the assistant, as a copy.
   *
   * :return: The mandate, or null when nothing is authorized.
   */
  mandateState() {
    return this.deliveryMandate === null
      ? null
      : JSON.parse(JSON.stringify(this.deliveryMandate));
  }

  /**
   * Build the one request the model should send to the courier, verbatim. Keeping it
   * here means the 140-character consent-card limit is met by the page, not by a model
   * estimating length.
   *
   * :param bound: orderId, quoteId, dropZone, parcelSize, itemCount, feeCents.
   * :return: The request text.
   */
  static courierRequest(bound) {
    return `Dispatch ${bound.orderId}, quote ${bound.quoteId}: `
      + `${bound.dropZone}, ${bound.parcelSize}, ${bound.itemCount} items, `
      + `fee ${App.money(bound.feeCents)} (${bound.feeCents} cents).`;
  }

  /**
   * Summarize order lines the way the courier's parcel summary reads them.
   *
   * :param items: The order's cart lines.
   * :return: A short summary such as "2x Margherita, 1x Pepperoni".
   */
  static itemSummary(items) {
    return items.map((line) => `${line.quantity}x ${line.name}`).join(", ");
  }

  /**
   * Find the form field a refusal is about.
   *
   * :param field: The refusal's field name.
   * :return: The form field, or null when the refusal is not about one.
   */
  formField(field) {
    if (field === "customerName") {
      return this.nameField;
    }
    if (field === "zone") {
      return this.zone;
    }
    if (field === "address") {
      return this.address;
    }
    if (field === "orderTime") {
      return this.timeField;
    }
    return null;
  }

  /**
   * Handle the checkout form: place the order with the cart the visitor sees, or show
   * the site's message on the field it is about. Then reset the form and focus the
   * confirmation.
   *
   * :param event: The submit event.
   */
  onSubmit(event) {
    event.preventDefault();
    if (!this.cart.size) {
      return;
    }
    const result = this.placeOrder({
      customerName: this.nameField.value,
      fulfillment: this.fulfillment.value,
      zone: this.zone.value,
      address: this.address.value,
      orderTime: this.timeField.value,
      expectedVersion: this.version,
    });
    if (!result.ok) {
      const field = this.formField(result.field);
      if (field !== null) {
        field.setCustomValidity(result.reason);
        this.form.reportValidity();
      } else {
        // The form cannot cause these, but say why nothing happened anyway.
        document.querySelector("#cart-status").textContent = result.reason;
      }
      return;
    }
    this.form.reset();
    this.updateFulfillment();
    this.confirmation.focus();
  }

  /**
   * Clear a field's message as soon as the visitor edits it.
   *
   * :param event: The input event.
   */
  clearMessage(event) {
    event.target.setCustomValidity("");
  }
}

// Start only on the site's page. The action bridge (bridge/bridge-actions.js) imports this
// file for the menu and its helpers, in a frame that has none of the page's elements.
if (typeof document !== "undefined" && document.querySelector("#menu-items")) {
  App.page = new App();
  App.page.start();
}
