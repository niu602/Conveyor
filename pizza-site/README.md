# Little Oven Pizza, Marrow Point — Conveyor's calling site

The Little Oven Pizza website with an assistant built into the page. The site
has a menu, a cart, a demo checkout, an address, opening hours and a note on
its neighbors, Tidewhistle Guesthouse and Marrow Point Harbor Tours. The
assistant runs in the visitor's browser, uses the visitor's own LLM API key,
answers from the site's real data and calls the site's own functions to fill
the cart and place a demo order. It can also ask Conveyor Courier to quote and
take a delivery, and other agent sites can call its network
(see "Linked sites"). It uses plain HTML, CSS and JavaScript modules with no
dependencies or build step.

**This is a fork.** It started as `examples/marrow_point_pizza_agentified` from the
[agentic-web](https://github.com/cognizant-ai-labs/agentic-web) repository, made with the
agentify-website skill. Conveyor adds one partner, **Conveyor Courier**, so this site's
assistant can quote a delivery and hand it to the courier's desk. Everything else is the
official example. The additions are: the `courier_dispatch` partner tool, its
`link_labels` entry and `allowed_peers` origin, the "How to work" line for it, the
`#courier-note` paragraph under **Find us** and its `courier` page fact, the greeting and
sample query, and the third entry in the tests' `PARTNERS` table.

## Run it

The site is live at **https://conveyor-pizza.pages.dev**. Open it to browse the menu,
fill the cart, place a demo order, and ask the assistant — the site pays for the model,
so no key is needed. The public files carry the CORS header, so other agent sites can
call this one.

To develop locally, with the official repository checked out at `D:\OpenAgenticWeb`:

```powershell
$SKILL_DIR = "D:\OpenAgenticWeb\skills\agentify-website"
node "$SKILL_DIR\scripts\serve_site.mjs" D:\Conveyor\pizza-site --port 8084 --open-as 127.0.0.1
```

Open http://127.0.0.1:8084/, the address it prints (local only; the deployed site is the
Pages URL above). Use the local server rather than opening `index.html` from disk:
browsers don't run JavaScript modules from `file://` pages.

## Try it

1. Browse the four pizzas, their ingredients, dietary labels and allergens.
2. Add pizzas, increase or decrease quantities, or remove items from the cart.
3. Enter a name, choose pickup or delivery, and optionally choose a time today.
   Delivery requires an address.
4. Select **Place demo order** to see an order number, items, total and fulfillment
   details. The cart empties so you can start another order.
5. Under **Find us**, see the address, phone number and opening hours, and the
   neighbors the restaurant recommends for rooms and boat trips.
6. Under **Ask Little Oven Pizza**, just ask: the site pays for the model, so no
   key is needed. The first line of **⚙ AI model settings** says so. To use your
   own key instead, paste it there and select **Save and start**; the chat then
   moves to `https://discovery-api.intern-ai.org.cn/v1`, and your key is never
   sent to the site's own router. For another provider, select it in the panel,
   which fills in its provider URL and model. Then ask, for example, "Which
   pizzas are vegan or gluten-free, and what allergens do they have?" or "Order
   one Pepperoni for pickup as soon as possible. My name is Sam Lee." The browser
   asks you to confirm before the assistant places an order. Adding and removing
   pizzas runs without asking, because you can undo it on the page. On `[::1]` the
   runtime also keeps the key in a cookie that other pages on `[::1]` can read, on
   any port, so use a key with a low spending limit. Afterwards, select
   **Delete setup** under **Advanced settings (optional)** and close the tab:
   the tab keeps using the key until it is closed.

Prices are in USD. Delivery is free and no taxes or other fees are added in this
demo. Orders and customer details stay in page memory; refreshing clears them.
No payment is collected and no real order is placed. The assistant sends your
messages, and the page data it reads, to the LLM provider you choose. The latest
confirmation remains visible until another order replaces it or the page is
refreshed.

The site does not check the order time against the opening hours, and neither
did the original page. The assistant is told to check the time against today's
date and the opening hours before it orders.

## Linked sites

The assistant asks one partner site's assistant, at most once per message:

- **Conveyor Courier**, about parcel runs, at the network URL
  `https://conveyor-courier.pages.dev/courier_dispatch` online (`http://localhost:8085/courier_dispatch`
  locally). This one shares a write, so it can accept a delivery for this site's
  visitor, not just answer questions.

Tidewhistle Guesthouse and Marrow Point Harbor Tours were partners in the forked
example and were **cut on 2026-11-29**. They are the skill's example sites, this
project does not host them, and the official listing has no hosted copy of either,
so online those two partner tools would point at dead URLs. The page still
recommends both as neighbors, with their phone numbers, and the assistant reads
those from `website_get_restaurant_state` and says to book with them directly. It
no longer claims it can ask them.

To try the courier, serve it in its own terminal:

```powershell
$SKILL_DIR = "D:\OpenAgenticWeb\skills\agentify-website"
node D:\Conveyor\courier-site\worker\local-server.mjs --port 8086
node "$SKILL_DIR\scripts\serve_site.mjs" D:\Conveyor\courier-site --port 8085 --open-as localhost
```

The sites use different host names on purpose. On these hosts the runtime keeps
saved keys in a cookie for the host name, on every port. On a shared host name, a
partner site would get that cookie, key included, with each request.

Then ask this site's assistant, for example, "Order two Margherita pizzas and ask
the courier what it costs to run them to North town." Before anything is sent, a
card shows the partner's name, its host and
the first 140 characters of the request, and asks you to agree. Treat the
request as sent to the partner: its assistant reads it. This site's rules tell
the assistant to give exact dates and numbers of people, and never to put in
names, emails, phone numbers or booking codes. The runtime does not filter the
request, so check it on the card.
**Always allow** skips the card, and that check, for every partner on that host
until you reload the page. A partner's assistant can ask its own partners too,
each after its own card.

After you agree, the partner's network runs in this browser, on your key and
router, and costs more than the card's token estimate. It gets only the reads
the partner's site shares with this one, such as the courier's zones, parcel
sizes and fees. Each runs the partner's own code in a
hidden frame on the partner's address. Bookings stay on the partner's own page.
The assistant then gives the partner's link from this page's **Find us** note. If you decline,
nothing is sent to the partner, and the assistant should say so and give that
link. It should do the same when a partner is not running.

Other agent sites can call this network at
`https://conveyor-pizza.pages.dev/little_oven_pizza` online
(`http://127.0.0.1:8084/little_oven_pizza` locally). It then runs in their visitor's
browser.
This site defines one read in `bridge/bridge-actions.js` — the menu, the time and
the page's facts, such as opening hours and delivery — and one order,
`place_order` in `bridge/order-window.js`, which opens this site's own window
where the visitor checks the pizzas and types their name and address, so the
calling chat gets back only the order number, the pizzas, the total and when.
**Both list no callers today.** Their only callers were the two cut example
partners, so nothing is shared until a real partner is added to `CALLERS`. The
cart stays on this page. Their visitor also gets a card for each partner this
network asks.

### The courier, which accepts a delivery

Ask, for example, "Order two Margherita pizzas and ask the courier what it costs to run
them to North town." After the consent card, the courier's assistant reads its own fee
table and quotes the run. This site's assistant reports the fee and the trip time, and
only once you agree to that fee does it ask the courier to accept the delivery.

That acceptance opens **the courier's own window**, on the courier's origin
(`https://conveyor-courier.pages.dev` online, `localhost:8085` locally), not a dialog on
this page. There you see the zone, the parcel, the fee and how long the quote lasts, and
you type your name, phone number and address. Those go straight to the courier's desk.
This chat gets back only the job number, the status, the fee and the trip minutes. Press
**Keep it with them** and nothing is recorded.

The assistant is told never to ask for your details and never to put them in a request,
but the runtime does not filter what a model writes, so check the card. The courier
records one job per quote: asking twice for the same quote returns the first job rather
than a second run. To cancel, use the courier's own desk page while the job is still
assigned — this site cannot cancel it.

## Tests

From anywhere, with the paths below:

```powershell
node --test "D:\Conveyor\pizza-site\tests\*.test.mjs"
```

The tests use the real runtime and page code with a scripted model, and call no
LLM provider. One test prints how many characters of system prompt and tool
definitions each model call sends. After changing `little_oven_pizza.hocon` or
`agent-manifest.json`, rebuild the generated files with the skill's
`scripts/build_network.mjs` (see the comment at the top of the `.hocon` file).

## Files

- `index.html`: semantic page structure, cart, checkout form and the assistant section.
- `styles.css`: small responsive layout, with no external fonts or assets, and
  the assistant's styles at the end.
- `script.js`: menu data, cart state, rendering and demo checkout, as the class
  `App`, with the page object at `App.page`.
- `site.js`: boots the assistant and shows its confirmation dialog.
- `site-actions.js`: registers the operations the assistant can call.
- `little_oven_pizza.hocon`: the agent network's source.
- `little_oven_pizza.network.json`, `agent-mcp.json` and `.well-known/`:
  generated from the `.hocon` file and the manifest. Do not edit them by hand.
- `bridge/`: the page other agent sites load in a hidden frame before they run
  this network. `bridge-actions.js` holds the read it can share with them, and
  `order-window.js` the order. Both list no callers today: see "Linked sites". The build writes
  the page and its manifest. Do not edit those by hand.
- `agent-manifest.json` and `links.json`: the public files that describe the
  network.
- `runtime/`: the browser runtime, copied unchanged from the skill.
- `tests/`: Node tests with a DOM stand-in and a scripted model.

`App.MENU` in `script.js` holds stable item IDs, prices in integer cents,
ingredients, dietary labels and allergens. The page's buttons, its checkout
form and the assistant all call the same methods on `App.page`:

- `getState()` returns today's date and time, the menu, the page-only facts
  with their links, the cart with its version and the latest demo order.
- `addItem(id, quantity)` adds pizzas and keeps the rest of the cart.
- `setQuantities(lines)` sets exact quantities, where 0 removes a pizza, and
  checks every line before it changes any.
- `checkOrder(details)` checks an order without placing it.
- `placeOrder(details)` runs `checkOrder`, then shows the confirmation and
  empties the cart. It takes `customerName`, `fulfillment` (`"pickup"` or
  `"delivery"`), `address`, `orderTime` (`HH:MM`, or empty for as soon as
  possible) and `expectedVersion`, the cart version the visitor saw.

These return `{ok: false, reason, field}` when the site refuses, and change
nothing then. The cart version goes up on every cart change, so an order never
uses a cart the visitor did not see. `App.now()` is the only place the site
reads the clock. To pin it in tests, set `App.fixedNow`, such as
`"2026-11-13T18:30:00"`.

Real payment, durable order storage and order tracking are not implemented.
Replace the demo checkout with a backend before accepting real orders.
