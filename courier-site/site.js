// Mounts the assistant inside Conveyor Courier's page. Load it with:
//   <script type="module" src="site.js"></script>
// The page needs the mount markup from assistant-section.html.
// reviewDetails() below uses App, the class the page script exports, and CourierData,
// the desk's own table. This is the URL index.html loads them from, so all three share
// one page object.
import { App } from "./script.js";
import { CourierData } from "./courier-data.js";

/**
 * Boots the browser runtime in the page's assistant section.
 */
export class AssistantMount {
  /**
   * The first chat message once the visitor has a key: what the assistant can do here.
   */
  static GREETING = "I can price a run across Marrow Point, tell you our zones, parcel sizes and cancellation rule, look up a job by its number, and cancel one that has not been picked up. Little Oven Pizza's assistant can also hand a delivery to this desk.";

  /**
   * The confirmation dialog's words for each irreversible action. Name each button after
   * what it does, so that "Cancel" never has two meanings.
   */
  static DIALOGS = {
    "cancel_job": {
      title: "Cancel this job?",
      sentence: "We will cancel this job on the desk. Nothing is charged, but the run stops and a new one would need a new dispatch.",
      confirm: "Cancel the job",
      decline: "Keep the job",
    },
    "request_quote": {
      title: "Ask the desk for a price?",
      sentence: "We will ask the desk to price this run. The desk holds the quote for 15 minutes. Nothing is booked, nothing is charged and no job is created.",
      confirm: "Ask for the price",
      decline: "Don't ask",
    },
  };

  /**
   * The site's own marker that the visitor has answered the key question.
   *
   * It is not the runtime's store key: this is the site's own card with the site's own
   * answer, and the marker only says that the card has been seen in this browser.
   */
  static KEY_CARD_MARKER = "conveyor-courier-key-card-v1";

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
      status.textContent = "The assistant could not load. You can still use the page directly."
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Replace the runtime's general first chat message with GREETING.
   */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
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
   * Ask the visitor to confirm actions before they run.
   *
   * :param items: The actions waiting for confirmation.
   * :return: True when the visitor confirms.
   * :raises Error: The site's reason, when its own check refuses the action, or when a
   *   chat form bundles one of this page's DIALOGS actions with other actions.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = await AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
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
   *
   * :param info: What the card shows.
   * :return: The card's answer, unchanged.
   */
  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /**
   * Name the newest consent card after its title, for screen readers.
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
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Work out what the dialog says for one action: its words, the readable details and the
   * exact call. This is plain data, so tests can check it.
   *
   * :param item: An action waiting for confirmation.
   * :return: A promise of the dialog's content.
   */
  static async dialogContent(item) {
    let details = {};
    try {
      details = await AssistantMount.reviewDetails(item.action, item.arguments) || {};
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
   * Give the readable details of one irreversible action, from the page's own read-only
   * check, so no rule is copied here.
   *
   * :param action: The action name.
   * :param args: The action's arguments.
   * :return: A promise of details by label, or {refusal: reason}.
   */
  static async reviewDetails(action, args) {
    if (action === "request_quote") {
      return AssistantMount.quoteDetails(args);
    }
    if (action !== "cancel_job") {
      return {};
    }
    return await App.page.checkCancel(args.jobId, args.expectedStatus);
  }

  /**
   * The readable details of a price request: what the desk would be asked to price,
   * in the desk's own words for the zone and the parcel.
   *
   * :param args: The action's arguments.
   * :return: Details by label.
   */
  static quoteDetails(args) {
    const request = args || {};
    const zone = CourierData.zone(request.dropZone);
    const size = CourierData.size(request.parcelSize);
    return {
      "Delivery zone": zone ? zone.name : String(request.dropZone || ""),
      "Parcel size": size ? size.name : String(request.parcelSize || ""),
      "Items": String(request.itemCount ?? ""),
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
      exact.open = true;
    }
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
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
   * page body.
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
