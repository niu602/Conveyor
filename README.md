# Conveyor

Cross-site transaction primitives for the open agentic web, plus two self-hosted agentic
sites that complete one real cross-site transaction inside a visitor's browser.

**Status: M1–M3 done (2026-12-11).** The repository is public from day one. One
cross-site transaction now runs end to end in a real browser — quoted, confirmed in the
callee's own window, recorded once, and receipted without personal details. See
[`docs/m1-acceptance.md`](docs/m1-acceptance.md). Both sites are hosted and free to
test (M3); the reusable primitives library is published on npm as
[`@niuzisen/counter-kit`](https://www.npmjs.com/package/@niuzisen/counter-kit)
(`npm install @niuzisen/counter-kit`).

## The gap this closes

An agent can already browse an agentic site and answer questions about it. It could not
**transact across two independent agentic sites**: nothing bound the terms the visitor
agreed to, nothing deduplicated a write that the network retried, and nothing produced a
receipt that both sides could audit afterwards. The Worldwide Agentic Web MVP spec
lists these as the first extension (`§7`): policy-bound mandates, sealed bids,
deterministic negotiation, settlement controls and auditable receipts. The reference
implementation ships none of them, and the community sites listed in the spec stop at
read-only Q&A.

**Conveyor closes that gap.** The transaction layer is implemented as a reusable
component and proven with two real sites rather than a mock — mandates bind the terms
the visitor confirms, a write the network retried is recorded once, and every
transaction leaves a receipt both sides can audit. It runs end to end in a real
browser and is hosted, free to test:

- **Pizza site (caller).** A working storefront — menu, cart, checkout, demo orders.
  When a visitor orders delivery, its agent hands the dispatch to the courier site.
- **Courier site (callee).** A working dispatch desk — quote, job intake, job list,
  status lookup, cancellation rules. It publishes a network plus bridge actions: a
  read-only quote any listed caller may run, and one write — `confirm_dispatch` — that
  opens **in the courier site's own window**, where the visitor confirms the job and the
  site's same-origin Worker records it idempotently.

Flow is one-way: pizza calls courier, the courier never writes back. Return information
travels only through the read-only `lookup_job` query. Cancellation stays on the
courier's own page — the bridge does not share it.

## Built on the official reference implementation

| Item | Value |
| --- | --- |
| Base repository | [`cognizant-ai-labs/agentic-web`](https://github.com/cognizant-ai-labs/agentic-web) |
| Pinned commit | `f154be8f43fb6152be221279cada7da6a1e931ea` (2026-11-20) for the example site and the spec; `588a6b150af31d513a3a8df1be2349d51eabeb58` (2026-12-19) for the runtime |
| License of the base | Apache-2.0 |
| Spec | Worldwide Agentic Web MVP spec, in `docs/` of the base |
| Prompt/asset source for the sites | `skills/agentify-website/` (SKILL.md, `runtime/`, `templates/`, `references/`) |

The base repository is rewritten upstream from time to time. This repository pins the
commit above for development and re-aligns with the latest spec before submission.

## Increment disclosure

Everything below is stated in the same shape the challenge asks for: what came from the
open-source base, and what is new work here. Nothing from the base is claimed as original.

| Component | Origin | License | What changed |
| --- | --- | --- | --- |
| `runtime/` in each site | Official `skills/agentify-website/runtime/` | Apache-2.0 | Copied from the official skill runtime, one copy per site. Since 2026-12-20 both copies are upstream `588a6b1` (2026-12-19) byte for byte, with one exception: `pizza-site/runtime/in-use-line.js` keeps this project's model-transparency edit, so the settings line says whether the chat runs a real model instead of naming it. The publisher-funded model gateway, the Enter-key confirm and the Otari panel are upstream's own, not local edits. See [`docs/runtime-upgrade-eval.md`](docs/runtime-upgrade-eval.md). |
| `build_network.mjs`, `serve_site.mjs`, `check_partner.mjs` | Official skill scripts | Apache-2.0 | Used as-is from the pinned base; not vendored into this repository. |
| `pizza-site/` | Derived from official `examples/marrow_point_pizza_agentified` | Apache-2.0 | M1: courier partner added — `courier_dispatch` partner tool, its `link_labels` entry and `allowed_peers` origin, a "How to work" line, the `#courier-note` paragraph and its page fact, greeting and sample query, and a third entry in the partner tests. Everything else is the official example. Full list at the top of `pizza-site/README.md`. |
| `courier-site/` | New site in this repository | Apache-2.0 | Built on the skill's templates and runtime. Real dispatch business (quote, intake, jobs, status, cancellation), three bridge reads sharing the page's own action names, one bridge write confirmed in the site's own window, and a same-origin Worker intake with quote-keyed idempotency. |
| `counter-kit/` | New library in this repository, also published to npm as `@niuzisen/counter-kit@1.1.0` | Apache-2.0 | Mandates (confirmation binding), idempotency with unknown-outcome state machine, signed receipts, settlement records. Independent tests and docs. Install with `npm install @niuzisen/counter-kit`. |
| `concierge-site/` (optional, M6) | New site in this repository | Apache-2.0 | Third site: discovers peers and convenes them for one multi-party demo. Reuses `counter-kit` unchanged. |

Secrets policy: no API keys, tokens, personal data or customer records are committed.
The assistants run on a publisher-funded model gateway by default, so no key is needed.
A visitor may still bring their own key (BYOK) from the browser's AI model settings;
that key stays in the browser and is never stored here or on any server.

## Layout

```text
docs/            baseline records, milestone notes, Stage 1 self-check
pizza-site/      M1: agentified storefront (caller)
courier-site/    M1: agentified dispatch desk (callee)
counter-kit/     M4: reusable cross-site transaction primitives
concierge-site/  M6 (optional): third site that convenes peers
```

## Milestones

| Milestone | Dates | Deliverable |
| --- | --- | --- |
| M0 Foundation | 11-22 → 11-24 | **Done.** Public repo, pinned base commit, baseline runs recorded — [`docs/m0-baseline.md`](docs/m0-baseline.md) |
| M1 One needle | 11-25 → 11-29 | **Done.** Courier bridge write + Worker intake, pizza handoff, full flow in a real browser — [`docs/m1-acceptance.md`](docs/m1-acceptance.md) |
| M2 Transaction | 11-30 → 12-8 | **Done.** Business surfaces, mandates, idempotency, unknown outcome, signed receipts, reconciliation page — [`docs/m2-acceptance.md`](docs/m2-acceptance.md) |
| M3 Hosting | 12-9 → 12-13 | **Done.** Cloudflare Pages + Workers/D1, community listing PR, Stage 1 self-check on the live URLs — [`docs/stage1-checklist.md`](docs/stage1-checklist.md) |
| M4 Extraction | 12-7 | **Done.** `counter-kit` extracted and published as `@niuzisen/counter-kit@1.1.0` on npm — `npm install @niuzisen/counter-kit` |
| M5 Materials | 12-21 → 1-3 | English README, screenshots, demo video script and recording, Devpost draft |
| M6 Optional | 1-4 → 1-8 | `concierge-site` multi-party demo, only if the schedule holds |

## Run it

The two sites are live and free to test:

- **Pizza (caller):** https://conveyor-pizza.pages.dev
- **Courier (callee):** https://conveyor-courier.pages.dev

Open either URL in a browser. The pizza site's assistant places demo orders and hands a
delivery to the courier; the courier's desk prices runs, records jobs, and verifies
receipts on its own origin. Both assistants run on the site's paid model gateway, so no
key is needed.

## Develop

Local URLs below are a development convention only; the deployed sites use the Pages
origins above. Requires Node.js 22 or newer. The base repository must be checked out at
the pinned commit; the build script is run from there rather than copied here.

```shell
git clone https://github.com/cognizant-ai-labs/agentic-web
git -C agentic-web checkout f154be8f43fb6152be221279cada7da6a1e931ea
```

Then serve the two sites and the courier's desk, each in its own terminal. Set
`SKILL_DIR` to `agentic-web/skills/agentify-website` in your checkout.

```shell
node "$SKILL_DIR/scripts/serve_site.mjs" pizza-site   --port 8084 --open-as 127.0.0.1
node courier-site/worker/local-server.mjs             --port 8086
node "$SKILL_DIR/scripts/serve_site.mjs" courier-site --port 8085 --open-as localhost
```

Open http://127.0.0.1:8084/ and http://localhost:8085/. The two sites use different host
names on purpose: on loopback the runtime keeps the visitor's saved key in a cookie for
the host name on every port, so a partner sharing that host name would receive the key.

Build and test:

```shell
node "$SKILL_DIR/scripts/build_network.mjs" courier-site/courier_dispatch.hocon --manifest courier-site/agent-manifest.json
node --test "pizza-site/tests/*.test.mjs"     # 67 tests
node --test "courier-site/tests/*.test.mjs"   # 124 tests
node "$SKILL_DIR/scripts/check_partner.mjs" http://localhost:8085/courier_dispatch --origin http://127.0.0.1:8084
```

On a Windows checkout the pizza build prints one `partner_rules differs` warning. That is
an upstream CRLF bug, not this site — see [`docs/upstream-issues.md`](docs/upstream-issues.md).

By default both assistants run on the site's paid model gateway, so no key is needed.
A visitor may still bring their own: open **AI model settings** on either page and paste
a provider key. That key stays in the browser only — nothing is stored in this
repository or on any server.

## License

Apache-2.0. See [`LICENSE`](LICENSE). The base repository and its `runtime/` are
Apache-2.0 by Cognizant AI Labs; this repository's new components keep the same license
so they can be reused by any agentic site.
