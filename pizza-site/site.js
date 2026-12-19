// Mounts the assistant inside the existing page. Load it with:
//   <script type="module" src="site.js"></script>
// The page needs the mount markup from assistant-section.html.
// reviewDetails() below uses App, the class the page script exports. This is the URL
// index.html loads it from, so both share the one page object.
import { App } from "./script.js";

/**
 * Boots the browser runtime in the page's assistant section.
 *
 * It points the runtime at this folder, so the manifest, network and actions load from
 * the same place as the page. Before each irreversible action, it shows its own
 * confirmation dialog, written for the visitor.
 */
export class AssistantMount {
  /**
   * The first chat message once the visitor has a key: what the assistant can do here.
   */
  static GREETING = "I can tell you about our pizzas, allergens, address and opening hours, fill your cart and place a demo order for you. I can also ask Conveyor Courier what a delivery costs and hand it to their desk once you agree to the fee. For rooms or boat trips I can only point you at the neighbors on this page.";

  /**
   * The confirmation dialog's words for each irreversible action. Name each button after
   * what it does, so that "Cancel" never has two meanings.
   */
  static DIALOGS = {
    "place_demo_order": {
      title: "Place this demo order?",
      sentence: "We will place this demo order for the pizzas below. It is simulated: nothing is paid, cooked or delivered.",
      confirm: "Place the demo order",
      decline: "Don't order",
    },
    "authorize_delivery": {
      title: "Authorize this delivery fee?",
      sentence: "We will record that you agreed to this courier fee for this order, and give the assistant the exact request to send. Nothing is sent yet: the courier's own window opens next, where you type your name, phone and address.",
      confirm: "Authorize this fee",
      decline: "Don't authorize",
    },
  };

  /**
   * The site's own marker that the visitor has answered the key question.
   *
   * It is not the runtime's store key: this is the site's own card with the site's own
   * answer, and the marker only says that the card has been seen in this browser.
   */
  static KEY_CARD_MARKER = "little-oven-key-card-v1";

  /**
   * The card's words: the choice the visitor gets, in this site's own English.
   */
  static KEY_CARD = {
    title: "Bring your own key?",
    text: "You are chatting on this site's model, which runs on a China-based AI provider. You can also run this assistant on your own key — OpenAI, Anthropic, Otari, OpenRouter, or any OpenAI-compatible endpoint. Open ⚙ AI model settings and paste it (choose your provider or its URL there, so the key goes to the right place). Nothing is required either way.",
    use: "Use my own key",
    keep: "Keep this site's model",
  };

  /**
   * What the privacy note says once the visitor keeps this site's model.
   */
  static PUBLISHER_NOTE = "This site pays for its own LLM, so no key is needed. It runs on a China-based provider, so your messages and this page's data go there. You confirm anything that cannot be undone before it happens.";

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      // Load the runtime here, so a missing or broken runtime is reported too.
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      // The page asks the visitor before it reaches the courier desk. The quote read is
      // the one path that gets there, and it goes through this card.
      AssistantMount.installCourierConsent();
      // Without a key the chat cannot answer yet. This is the same test as the
      // runtime's "API key required" badge in runtime/ui.js: a publisher-funded
      // router also answers without a key, so it counts as connected.
      const needsKey = !booted.engine.mockLLM
        && !booted.engine.publisherFundedLLM
        && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
      // The privacy note follows the LLM mode: with a publisher-funded router the
      // site pays for the LLM, so the note says so. In BYOK the page's own words,
      // already in the markup, stand untouched.
      const note = document.querySelector("#assistant-privacy-note");
      if (note && booted.engine.publisherFundedLLM) {
        note.textContent = "This site pays for its own LLM, so no key is needed. Your messages and this page's data go to the provider this site runs. You confirm anything that cannot be undone before it happens.";
      }
      status.textContent = needsKey
        ? "Assistant needs your AI provider key. Add it in AI model settings below."
        : "Assistant connected to this page.";
      if (!needsKey) {
        AssistantMount.greet();
      }
      if (booted.engine.publisherFundedLLM) {
        // This site pays for the model, so nobody needs a key. The card says the visitor
        // may still bring one; it is not a question and it blocks nothing.
        AssistantMount.showKeyCard();
      }
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Replace the runtime's general first chat message with GREETING. "New chat" keeps the
   * first message, so the greeting stays for the whole visit.
   */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  /**
   * Give the page its way of asking the visitor before it contacts the courier desk.
   *
   * The page asks through this card, so the visitor sees which site is about to be
   * contacted and what for, and nothing is sent until they agree.
   */
  static installCourierConsent() {
    App.courierConsent = (info) => AssistantMount.askCourier(info);
  }

  /**
   * Ask the visitor, in the chat, before this page contacts the courier desk.
   *
   * The card names the partner site and what the contact is for, and the visitor's
   * answer decides: nothing reaches the courier desk until they agree. The card is the
   * same shape as the one the runtime shows before a partner message.
   *
   * :param info: The partner's name and origin, and the purpose of the contact.
   * :return: A promise of "allow" or "decline".
   */
  static askCourier(info) {
    const messages = document.querySelector("#ns-msgs");
    if (!messages) {
      return Promise.resolve("decline");
    }
    return new Promise((resolve) => {
      const card = document.createElement("div");
      card.className = "ns-msg bot ns-consent";
      const title = document.createElement("div");
      title.className = "ns-consent-title";
      title.textContent = `Ask ${info.partner} for a price?`;
      title.tabIndex = -1;
      const origin = document.createElement("div");
      origin.className = "ns-consent-sub";
      origin.textContent = info.origin;
      const purpose = document.createElement("div");
      purpose.className = "ns-consent-req";
      purpose.textContent = `“${info.purpose}”`;
      const actions = document.createElement("div");
      actions.className = "ns-consent-actions";
      const allow = document.createElement("button");
      allow.textContent = "Ask for the price";
      const decline = document.createElement("button");
      decline.className = "ghost";
      decline.textContent = "Don't contact them";
      actions.append(allow, decline);
      card.append(title, origin, purpose, actions);
      messages.append(card);
      title.focus();
      const answer = (decision) => {
        const done = document.createElement("div");
        done.className = "ns-consent-done";
        done.textContent = decision === "allow" ? "✓ Asked for a price" : "✕ Not asked";
        actions.replaceChildren(done);
        resolve(decision);
      };
      allow.addEventListener("click", () => answer("allow"));
      decline.addEventListener("click", () => answer("decline"));
    });
  }

  /**
   * Say whether this browser has already answered the key question.
   *
   * :return: True when it has.
   */
  static keyCardAnswered() {
    try {
      return globalThis.localStorage?.getItem(AssistantMount.KEY_CARD_MARKER) === "done";
    } catch {
      return false;
    }
  }

  /**
   * Remember that this browser has answered the key question, so the card shows once.
   */
  static markKeyCardAnswered() {
    try {
      globalThis.localStorage?.setItem(AssistantMount.KEY_CARD_MARKER, "done");
    } catch {
      // A browser that keeps no storage shows the card again. That is all it costs.
    }
  }

  /**
   * Say whether the visitor has already chosen a key of their own.
   *
   * The runtime keeps those profiles under its own store key; the site only reads it to
   * know that the visitor is already running on their own key.
   *
   * :return: True when a profile is selected.
   */
  static hasOwnKey() {
    try {
      const raw = globalThis.localStorage?.getItem("nsweb-byok-profiles-v1");
      if (!raw) {
        return false;
      }
      const store = JSON.parse(raw);
      return Boolean(store && store.selectedId);
    } catch {
      return false;
    }
  }

  /**
   * Open the runtime's settings and put the cursor in the key field.
   */
  static openKeySettings() {
    const app = document.querySelector("#agent-app");
    const panel = app ? app.querySelector("details") : null;
    if (panel) {
      panel.open = true;
    }
    const key = document.querySelector("#ns-key");
    if (key) {
      key.focus();
    }
  }

  /**
   * Show the visitor, once per browser, that they may bring their own key.
   *
   * The card blocks nothing: the chat works with or without it, and it answers no
   * question the assistant asked. It only appears when this site pays for the model and
   * the visitor has no key of their own, so nobody has to think one is needed.
   *
   * :return: The card, or null when there is nothing to show.
   */
  static showKeyCard() {
    if (AssistantMount.keyCardAnswered() || AssistantMount.hasOwnKey()) {
      return null;
    }
    const messages = document.querySelector("#ns-msgs");
    if (!messages) {
      return null;
    }
    const card = document.createElement("div");
    card.className = "ns-msg bot ns-consent ns-keycard";
    const title = document.createElement("div");
    title.className = "ns-consent-title";
    title.textContent = AssistantMount.KEY_CARD.title;
    const text = document.createElement("div");
    text.className = "ns-consent-req";
    text.textContent = AssistantMount.KEY_CARD.text;
    const actions = document.createElement("div");
    actions.className = "ns-consent-actions";
    const use = document.createElement("button");
    use.textContent = AssistantMount.KEY_CARD.use;
    const keep = document.createElement("button");
    keep.className = "ghost";
    keep.textContent = AssistantMount.KEY_CARD.keep;
    actions.append(use, keep);
    card.append(title, text, actions);
    // The greeting is the only message at this point, so the card lands under it.
    messages.append(card);
    use.addEventListener("click", () => {
      AssistantMount.markKeyCardAnswered();
      card.remove();
      AssistantMount.openKeySettings();
    });
    keep.addEventListener("click", () => {
      AssistantMount.markKeyCardAnswered();
      card.remove();
      const note = document.querySelector("#assistant-privacy-note");
      if (note) {
        note.textContent = AssistantMount.PUBLISHER_NOTE;
      }
    });
    return card;
  }

  /**
   * Ask the visitor to confirm actions before they run. One of this page's actions listed
   * in DIALOGS gets this page's dialog. Anything else, such as a partner site's action,
   * gets the runtime's own dialog.
   *
   * :param items: The actions waiting for confirmation, each with action, origin, effect
   *   and arguments.
   * :return: True when the visitor confirms.
   * :raises Error: The site's reason, when its own check refuses the action, or when a
   *   chat form bundles one of this page's DIALOGS actions with other actions.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    // This page's dialog shows one action with its details and runs the site's own check.
    // A chat form that bundles such an action with others would skip both, so nothing
    // runs.
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    // A partner's action can have the same name as one of this page's. It gets the
    // runtime's dialog, which names the partner's origin, and this page's check never runs.
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        // A dialog would offer a button that cannot work. The runtime runs nothing
        // and gives the agent this reason as an "Error from tool" message.
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a partner site.
   * Focus the card while it waits, then put focus back in the chat.
   *
   * :param info: What the card shows, such as the partner's label and host and the request.
   * :return: The card's answer, unchanged: "allow", "always" or "decline". The runtime
   *   allows the call when this returns nothing.
   */
  static async consent(info) {
    // defaultConsent() adds the card at once. The card has no role, and the stylesheet
    // hides the status line while it waits, so name the card and focus its title.
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    // Answering the card removes its buttons, so focus may fall to the page body.
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /**
   * Name the newest consent card after its title, for screen readers. Move focus to that
   * title when focus is in the chat or on the page body, not from the page's own form.
   */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    // A visitor typing in the page's own form keeps focus, and their keystrokes.
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    // tabIndex -1 lets the title take focus. Enter cannot activate a title, so a stray
    // Enter answers nothing.
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Work out what the dialog says for one action: its words from DIALOGS, the readable
   * details and the exact call. This is plain data, so tests can check it.
   *
   * :param item: An action waiting for confirmation, with action, origin, effect and
   *   arguments.
   * :return: The title, sentence, button labels, details, exact call text and the
   *   site's refusal, if any.
   */
  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      // The dialog then opens the exact call, and the visitor decides.
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details: details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * Give the readable details of one irreversible action, such as items, total, name,
   * email and what undoing it would cost, from the page's own read-only operations, so
   * no rule is copied here. When the operation's own check refuses the call, return
   * {refusal: reason}, and review() opens no dialog.
   *
   * :param action: The action name.
   * :param args: The action's arguments.
   * :return: Details by label, {refusal: reason}, or {} when the action has none.
   */
  static reviewDetails(action, args) {
    if (action === "authorize_delivery") {
      return AssistantMount.deliveryDetails(args);
    }
    if (action !== "place_demo_order") {
      return {};
    }
    // The same read-only check the order runs first, so the dialog shows what it would do.
    const check = App.page.checkOrder(args);
    if (!check.ok) {
      return {refusal: check.reason};
    }
    const lines = [];
    for (const line of check.items) {
      lines.push(`${line.quantity} × ${line.name} (${line.lineTotal})`);
    }
    return {
      "Pizzas": lines.join(", "),
      "Total": check.total,
      "Name": check.name,
      "Pickup or delivery": check.destination,
      "When": `Today, ${check.when}`,
    };
  }

  /**
   * The readable details for a delivery authorization, from the same read-only check the
   * operation runs first. The fee shown here is the fee the mandate binds.
   *
   * :param args: The action's arguments.
   * :return: Details by label, or {refusal: reason}.
   */
  static deliveryDetails(args) {
    const check = App.page.checkDeliveryHandoff(args);
    if (!check.ok) {
      return {refusal: check.reason};
    }
    return {
      "Order": check.orderId,
      "In the parcel": `${check.itemSummary} — ${check.itemCount} ${check.itemCount === 1 ? "item" : "items"}`,
      "Delivery zone": check.dropZone,
      "Parcel size": check.parcelSize,
      "Courier fee": check.feeText,
      "Pizza total": check.orderTotal,
      "Your details": "The courier's own window asks for your name, phone and address. Nothing here is sent to them.",
    };
  }

  /**
   * Open the confirmation dialog: a question, a plain sentence, the readable details,
   * the exact call under "Technical details", and two buttons.
   *
   * :param content: What the dialog says, from dialogContent().
   * :param resolve: Receives true when the visitor confirms, and false otherwise.
   */
  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    // Start on the heading, which Enter cannot activate, so a stray Enter confirms nothing.
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);
    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    } else {
      // Without readable details, open the exact call, so the visitor still sees it.
      exact.open = true;
    }
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    // Escape also closes the dialog, without "confirm".
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }

  /**
   * Remove the closed dialog and report the visitor's choice.
   *
   * :param dialog: The dialog that just closed.
   * :param resolve: Receives true when the visitor pressed the confirm button.
   */
  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  /**
   * Put focus back in the chat input when a dialog or the consent card left it on the
   * page body. A chat form disables its controls when it is sent, so focus can fall to
   * the body, and the next Tab would start at the top of the page.
   */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
