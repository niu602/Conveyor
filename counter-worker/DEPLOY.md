# counter-worker — one-click deploy

The desk intake worker, in two forms. **Pages Functions (`_worker.js/`) is the primary
form** — that is the shape the Conveyor courier desk runs on in production. **Workers
(`wrangler.toml`) is the alternative** for a standalone Worker project. The desk code
(`worker/`) is identical in both; only the entry wiring differs.

## 0. Before either form

```shell
npm install            # installs @niuzisen/counter-kit
```

Set the signing secret once. The private key never goes in a repository:

```shell
# locally, for a dev desk:
#   RECEIPT_PRIVATE_KEY='{"kty":"EC","crv":"P-256","x":"…","y":"…","d":"…"}'
# generate a pair with the kit, e.g.:
node -e "import('@niuzisen/counter-kit').then(async m => console.log(JSON.stringify(await m.generateKeyPair())))"
```

`RECEIPT_RETIRED_PUBLIC_KEYS` is a **var** (public material, safe to commit): a JSON
array of retired public JWKs. After the first rotation it holds the previous key's
public half, so receipts signed before the rotation still verify.

## 1. Primary form: Pages Functions

Requires the site's static bundle to exist (the desk serves `/api/*` from code and
everything else from `ASSETS`).

```shell
# one-click: build the static bundle, then deploy the Pages project
npx --yes wrangler@4 pages deploy --cwd . --project-name <your-pages-project> --branch main
```

The `_worker.js/` directory is picked up as the project's Functions automatically. The
deployed desk answers at:

- `POST /api/quote` — price a run
- `POST /api/dispatch/check` — check a dispatch against its quote
- `POST /api/dispatch` — record a job, once per idempotency key
- `GET  /api/dispatch/outcome?key=…` — settle a lost answer (reads only)
- `GET  /api/jobs/<jobId>` — one job's public receipt
- `POST /api/jobs/<jobId>/delivered` — mark a job delivered, signing the completion receipt
- `GET  /api/pubkey` — the published receipt keys (active first, retired after)

Set the secret on the Pages project once (console or CLI):

```shell
npx --yes wrangler@4 pages secret put RECEIPT_PRIVATE_KEY --project-name <your-pages-project>
```

## 2. Alternative form: Workers

```shell
# one-click: deploy the same worker code as a standalone Worker
npx --yes wrangler@4 deploy
```

`wrangler.toml` is the project config. Set the secret the same way:

```shell
npx --yes wrangler@4 secret put RECEIPT_PRIVATE_KEY
```

## 3. After deploy — smoke test

```shell
# price
curl -s -X POST https://<your-worker>/api/quote \
  -H "Content-Type: application/json" \
  -d '{"dropZone":"north","parcelSize":"small","itemCount":1}'

# the published keys carry the active kid (and any retired ones)
curl -s https://<your-worker>/api/pubkey
```

A dispatch needs an idempotency key; replay the same key with the same transaction and
the desk returns the same job, unchanged.
