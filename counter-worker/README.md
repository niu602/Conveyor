# counter-worker

A clone template for a **counter desk intake worker**: quote, idempotent dispatch,
outcome read-back and signed receipts — built on
[`@niuzisen/counter-kit`](../counter-kit/) and nothing else.

## What it demonstrates

- **Pages Functions as the primary form.** `_worker.js/index.js` is the advanced-mode
  entry: `/api/*` is answered by code, everything else falls through to `ASSETS`. This
  is the exact shape the Conveyor courier desk runs on in production.
- **Workers as the alternative.** `wrangler.toml` deploys the same `worker/` code as a
  standalone Worker. One-click deploy for both forms: [`DEPLOY.md`](DEPLOY.md).
- **Interface discipline, in working code.** The worker imports the kit; the kit imports
  nothing from here. Idempotency keys are derived on the desk side and reach the kit as
  opaque strings. Signing is the kit's WebCrypto code; the private key lives only in the
  environment.

## Layout

```text
_worker.js/index.js   Pages Functions entry (primary form)
worker/index.js       the fetch router
worker/desk.js        quote / dispatch / outcome / jobs / delivered / pubkey
worker/store.js       in-memory store (swap in D1 for production)
wrangler.toml         Workers alternative form
DEPLOY.md            one-click deploy for both forms
```

## API

| Route | What it does |
| --- | --- |
| `POST /api/quote` | Price a run; returns a quote id the desk holds. |
| `POST /api/dispatch/check` | Check a dispatch against the quote it names. |
| `POST /api/dispatch` | Record a job, **once per idempotency key**; replays return the same job. |
| `GET /api/dispatch/outcome?key=…` | Settle a lost answer by key — reads only, never resends. |
| `GET /api/jobs/<jobId>` | One job's public receipt (no visitor details). |
| `POST /api/jobs/<jobId>/delivered` | Move a job from assigned to delivered and sign the completion receipt; replayed on an already delivered job without re-signing. |
| `GET /api/pubkey` | Published receipt keys: active first, retired ones after. |

## Running locally

The template has no dev server of its own; the fastest local check is to import
`worker/desk.js` in a script or drive the functions with a Pages local harness. The
[reproduction walkthrough](../docs/m4-repro-m1.md) shows the full chain end to end.
