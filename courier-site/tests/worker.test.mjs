// Checks the desk's intake: the one place a cross-site dispatch lands.
// Run: node --test "D:/Conveyor/courier-site/tests/*.test.mjs"
//
// These call the Worker's own handler with Request objects, on an in-memory store with
// the same shape as D1. No server and no network are involved.
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { handle, ALLOWED_ORIGINS } from "../worker/index.js";
import { MemoryStore, CourierDesk } from "../courier-desk.js";
import { D1Store } from "../worker/d1-store.js";
import { CourierData } from "../courier-data.js";
import { generateKeyPair, verifyReceipt, kidOf } from "../receipt-crypto.js";
import { createSigner } from "../worker/receipt-signer.mjs";
import { ORIGINS } from "../../tools/deployed-origins.mjs";

const CALLER = ORIGINS.pizza;
const DESK = ORIGINS.courier;
const NOW = "2026-11-25T18:30:00.000Z";

/**
 * Send one call to the desk's handler.
 *
 * :param store: The store the desk uses.
 * :param method: The HTTP method.
 * :param path: The endpoint's path.
 * :param body: The JSON body, or null.
 * :param origin: The calling page's origin.
 * :param clock: A fixed clock, as an ISO string.
 * :param signer: An optional receipt signer, as the desk gets it.
 * :return: A promise of the status, the body and the CORS header.
 */
async function send(store, method, path, body, origin = CALLER, clock = NOW, signer = null) {
  const request = new Request(`http://localhost:8086${path}`, {
    method,
    headers: origin === null ? { "Content-Type": "application/json" } : { "Content-Type": "application/json", Origin: origin },
    body: body === null ? undefined : JSON.stringify(body),
  });
  const response = await handle(request, store, () => new Date(clock), signer);
  const text = await response.text();
  return {
    status: response.status,
    body: text ? JSON.parse(text) : null,
    acao: response.headers.get("Access-Control-Allow-Origin"),
  };
}

/**
 * Make a quote on the desk.
 *
 * :param store: The store.
 * :param request: The parcel to quote.
 * :param clock: A fixed clock.
 * :return: A promise of the quote.
 */
async function quote(store, request, clock = NOW) {
  const answer = await send(store, "POST", "/api/quote", request, CALLER, clock);
  assert.equal(answer.body.ok, true, answer.body.reason);
  return answer.body;
}

/**
 * The dispatch facts for a quote.
 *
 * :param held: The quote.
 * :param key: The idempotency key.
 * :return: The body a caller sends.
 */
function dispatchBody(held, key) {
  return {
    quoteId: held.quoteId,
    expectedFeeCents: held.feeCents,
    dropZone: held.dropZone,
    parcelSize: held.parcelSize,
    itemCount: held.itemCount,
    itemSummary: "2x Margherita",
    pizzaOrderRef: "LO-77",
    idempotencyKey: key,
    customerName: "  Sam Lee  ",
    phone: "+1 555 0100",
    address: "  12 Harbor Rd  ",
    note: "Ring twice",
  };
}

test("the intake answers only the origins it serves", async () => {
  const store = new MemoryStore();
  assert.deepEqual(ALLOWED_ORIGINS, [DESK, CALLER]);
  for (const origin of ALLOWED_ORIGINS) {
    const answer = await send(store, "POST", "/api/quote", { dropZone: "harbor", parcelSize: "small", itemCount: 1 }, origin);
    assert.equal(answer.status, 200);
    assert.equal(answer.acao, origin, "An allowed origin must get its own origin back, never *.");
  }
  const stranger = await send(store, "POST", "/api/quote", { dropZone: "harbor", parcelSize: "small", itemCount: 1 }, "http://evil.example");
  assert.equal(stranger.status, 403);
  assert.equal(stranger.acao, null, "A refused origin must get no CORS header.");
  const preflight = await send(store, "OPTIONS", "/api/dispatch", null, "http://evil.example");
  assert.equal(preflight.status, 403);
  assert.equal(preflight.acao, null);
  const allowedPreflight = await send(store, "OPTIONS", "/api/dispatch", null, CALLER);
  assert.equal(allowedPreflight.status, 204);
  assert.equal(allowedPreflight.acao, CALLER);
});

test("a quote prices the parcel and holds it for fifteen minutes", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "north", parcelSize: "medium", itemCount: 3 });
  assert.equal(held.feeCents, 700);
  assert.equal(held.feeText, "$7.00");
  assert.equal(held.etaMinutes, 22);
  assert.equal(held.expiresAt, "2026-11-25T18:45:00.000Z");
  const refused = await send(store, "POST", "/api/quote", { dropZone: "outside", parcelSize: "small", itemCount: 1 });
  assert.equal(refused.status, 422);
  assert.equal(refused.body.ok, false);
});

test("the same idempotency key lands one job, however often it is sent", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "north", parcelSize: "medium", itemCount: 3 });
  const body = dispatchBody(held, "key-once");
  const first = await send(store, "POST", "/api/dispatch", body);
  assert.equal(first.status, 201);
  assert.equal(first.body.replayed, false);
  // A retry, and a retry with different details, must both return the first job.
  for (const attempt of [body, { ...body, customerName: "Someone Else", address: "9 Other Road" }]) {
    const again = await send(store, "POST", "/api/dispatch", attempt);
    assert.equal(again.status, 200);
    assert.equal(again.body.replayed, true);
    assert.equal(again.body.jobId, first.body.jobId);
    assert.equal(again.body.feeCents, first.body.feeCents);
  }
  const jobs = await store.listJobs(50);
  assert.equal(jobs.length, 1, "A replay made a second job.");
  assert.equal(jobs[0].customerName, "Sam Lee", "A replay overwrote the first visitor's details.");
  // A different key is a different run, even on the same quote.
  const other = await send(store, "POST", "/api/dispatch", { ...body, idempotencyKey: "key-twice" });
  assert.equal(other.status, 201);
  assert.notEqual(other.body.jobId, first.body.jobId);
});

test("the same key with a different amount is refused, not answered with the first job", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "north", parcelSize: "medium", itemCount: 3 });
  const body = dispatchBody(held, "key-amount");
  const first = await send(store, "POST", "/api/dispatch", body);
  assert.equal(first.status, 201);

  // The fee is not in the key, so this reaches the same row. It must be an explicit error:
  // silently returning the first job would hide that the caller asked for another amount.
  const conflict = await send(store, "POST", "/api/dispatch", { ...body, expectedFeeCents: held.feeCents + 200 });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.ok, false);
  assert.equal(conflict.body.code, "idempotency_conflict");
  assert.equal(conflict.body.jobId, first.body.jobId);
  assert.equal(conflict.body.recordedFeeCents, held.feeCents);
  assert.match(conflict.body.reason, /\$7\.00/);

  const jobs = await store.listJobs(50);
  assert.equal(jobs.length, 1, "A conflicting replay made a second job.");
  assert.equal(jobs[0].feeCents, held.feeCents, "A conflicting replay changed what was accepted.");
  // The original transaction is still replayable, unchanged.
  const again = await send(store, "POST", "/api/dispatch", body);
  assert.equal(again.status, 200);
  assert.equal(again.body.replayed, true);
  assert.equal(again.body.jobId, first.body.jobId);
});

test("the same key with a different parcel is refused, and a different recipient is not", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "north", parcelSize: "medium", itemCount: 3 });
  const body = dispatchBody(held, "key-parcel");
  const first = await send(store, "POST", "/api/dispatch", body);

  for (const change of [{ itemCount: 4 }, { dropZone: "harbor" }, { parcelSize: "small" }, { pizzaOrderRef: "LO-88" }]) {
    const answer = await send(store, "POST", "/api/dispatch", { ...body, ...change });
    assert.equal(answer.status, 409, JSON.stringify(change));
    assert.equal(answer.body.code, "idempotency_conflict");
  }
  // Who receives the parcel is not what was bought: a corrected name or address replays.
  const corrected = await send(store, "POST", "/api/dispatch", { ...body, customerName: "Other Person", phone: "+1 555 0199", address: "9 Other Road", note: "" });
  assert.equal(corrected.status, 200);
  assert.equal(corrected.body.replayed, true);
  assert.equal((await store.getJob(first.body.jobId)).customerName, "Sam Lee", "A replay overwrote the first recipient.");
  assert.equal((await store.listJobs(50)).length, 1);
});

test("the job keeps the digest of the transaction it accepted", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "harbor", parcelSize: "small", itemCount: 2 });
  const body = dispatchBody(held, "key-digest");
  const answer = await send(store, "POST", "/api/dispatch", body);
  const stored = await store.getJob(answer.body.jobId);
  assert.equal(stored.requestDigest, [held.quoteId, "LO-77", "harbor", "small", "2", String(held.feeCents)].join("|"));
  // The digest is the desk's own bookkeeping: it is not in the receipt the chat gets.
  assert.equal(Object.hasOwn(answer.body, "requestDigest"), false);
  assert.equal(JSON.stringify(answer.body).includes("LO-77|"), false);

  // A row written before the digest existed is still compared, from the fields it holds.
  const legacy = { ...stored, requestDigest: "" };
  store.jobs.set(legacy.jobId, legacy);
  const conflict = await send(store, "POST", "/api/dispatch", { ...body, expectedFeeCents: 1 });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, "idempotency_conflict");
});

test("an unknown dispatch is settled by reading its key, and the read records nothing", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "north", parcelSize: "small", itemCount: 2 });
  const body = dispatchBody(held, "key-settle");

  // Before the write: the key names nothing, and asking does not create it.
  const before = await send(store, "GET", "/api/dispatch/outcome?key=key-settle", null);
  assert.equal(before.status, 200);
  assert.deepEqual(before.body, { ok: true, recorded: false });
  assert.equal((await store.listJobs(50)).length, 0, "The outcome read created a job.");

  const written = await send(store, "POST", "/api/dispatch", body);
  assert.equal(written.status, 201);
  const jobsAfterWrite = await store.listJobs(50);
  const eventsAfterWrite = await store.listEvents(written.body.jobId);

  // After the write: the same read settles it as recorded, with the same receipt.
  const after = await send(store, "GET", "/api/dispatch/outcome?key=key-settle", null);
  assert.equal(after.status, 200);
  assert.equal(after.body.ok, true);
  assert.equal(after.body.recorded, true);
  assert.equal(after.body.jobId, written.body.jobId);
  assert.equal(after.body.feeCents, held.feeCents);
  assert.equal(after.body.status, "assigned");
  assert.deepEqual(after.body.events, eventsAfterWrite);

  // Reading it again, and reading it many times, changes nothing at all.
  for (let i = 0; i < 3; i += 1) {
    await send(store, "GET", "/api/dispatch/outcome?key=key-settle", null);
  }
  assert.deepEqual(await store.listJobs(50), jobsAfterWrite, "The outcome read changed the jobs.");
  assert.deepEqual(await store.listEvents(written.body.jobId), eventsAfterWrite, "The outcome read added an event.");
});

test("settling by key leaves one job, and a replay after it still returns that job", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "harbor", parcelSize: "small", itemCount: 1 });
  const body = dispatchBody(held, "key-replay-after-read");
  const first = await send(store, "POST", "/api/dispatch", body);
  const settled = await send(store, "GET", "/api/dispatch/outcome?key=key-replay-after-read", null);
  assert.equal(settled.body.jobId, first.body.jobId);

  // A caller that lost the answer and then sends again anyway must not get a second run.
  const again = await send(store, "POST", "/api/dispatch", body);
  assert.equal(again.status, 200);
  assert.equal(again.body.replayed, true);
  assert.equal(again.body.jobId, first.body.jobId);
  assert.equal((await store.listJobs(50)).length, 1, "A replay after the read made a second job.");
});

test("the outcome read needs a key, serves only its callers and carries no details", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "north", parcelSize: "small", itemCount: 2 });
  const written = await send(store, "POST", "/api/dispatch", dispatchBody(held, "key-private"));

  for (const path of ["/api/dispatch/outcome", "/api/dispatch/outcome?key=", "/api/dispatch/outcome?key=%20%20"]) {
    const missing = await send(store, "GET", path, null);
    assert.equal(missing.status, 422, `${path} should refuse a missing key.`);
    assert.equal(missing.body.field, "idempotencyKey");
  }

  const stranger = await send(store, "GET", "/api/dispatch/outcome?key=key-private", null, "http://evil.example");
  assert.equal(stranger.status, 403);
  assert.equal(stranger.acao, null);

  const answer = await send(store, "GET", "/api/dispatch/outcome?key=key-private", null);
  const text = JSON.stringify(answer.body);
  for (const value of ["Sam", "Lee", "555 0100", "Harbor Rd", "Ring twice"]) {
    assert.equal(text.includes(value), false, `The outcome read leaked "${value}".`);
  }
  assert.equal(answer.body.jobId, written.body.jobId);

  // A key nothing was sent with is an answer, not an error: nothing was recorded.
  const unused = await send(store, "GET", "/api/dispatch/outcome?key=never-sent", null);
  assert.equal(unused.status, 200);
  assert.deepEqual(unused.body, { ok: true, recorded: false });
});

test("two writers racing on one key still leave one job", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "harbor", parcelSize: "small", itemCount: 2 });
  const body = dispatchBody(held, "key-race");
  const [a, b] = await Promise.all([
    send(store, "POST", "/api/dispatch", body),
    send(store, "POST", "/api/dispatch", body),
  ]);
  assert.equal(a.body.jobId, b.body.jobId);
  assert.equal((await store.listJobs(50)).length, 1);
  assert.equal([a, b].filter((answer) => answer.status === 201).length, 1, "Both writers claimed a new job.");
});

test("the read-only check refuses what the dispatch would refuse, and records nothing", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "north", parcelSize: "medium", itemCount: 3 });
  const body = dispatchBody(held, "key-check");
  const good = await send(store, "POST", "/api/dispatch/check", body);
  assert.equal(good.status, 200);
  assert.equal(good.body.feeCents, 700);
  assert.equal(good.body.expiresAt, held.expiresAt);
  // The check must not accept the run.
  assert.deepEqual(await store.listJobs(50), []);

  const wrongFee = await send(store, "POST", "/api/dispatch/check", { ...body, expectedFeeCents: 100 });
  assert.equal(wrongFee.status, 409);
  assert.equal(wrongFee.body.code, "quote_changed");
  assert.equal(wrongFee.body.currentFeeCents, 700);

  const wrongParcel = await send(store, "POST", "/api/dispatch/check", { ...body, itemCount: 4 });
  assert.equal(wrongParcel.status, 409);
  assert.equal(wrongParcel.body.code, "quote_mismatch");

  const missing = await send(store, "POST", "/api/dispatch/check", { ...body, quoteId: "Q-NOPE" });
  assert.equal(missing.status, 422);
  assert.equal(missing.body.code, "quote_missing");

  // One minute past the quote's life.
  const late = await send(store, "POST", "/api/dispatch/check", body, CALLER, "2026-11-25T18:45:00.000Z");
  assert.equal(late.status, 410);
  assert.equal(late.body.code, "quote_expired");
  assert.deepEqual(await store.listJobs(50), []);
});

test("the dispatch refuses a changed fee, an expired quote and bad details", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "north", parcelSize: "medium", itemCount: 3 });
  const body = dispatchBody(held, "key-refusals");
  const cases = [
    [{ ...body, expectedFeeCents: 1 }, 409, "quote_changed"],
    [{ ...body, parcelSize: "large" }, 409, "quote_mismatch"],
    [{ ...body, quoteId: "Q-NOPE" }, 422, "quote_missing"],
    [{ ...body, idempotencyKey: "" }, 422, undefined],
    [{ ...body, phone: "555" }, 422, undefined],
    [{ ...body, customerName: "   " }, 422, undefined],
    [{ ...body, address: "" }, 422, undefined],
  ];
  for (const [attempt, status, code] of cases) {
    const answer = await send(store, "POST", "/api/dispatch", attempt);
    assert.equal(answer.status, status, JSON.stringify(attempt));
    assert.equal(answer.body.ok, false);
    if (code) {
      assert.equal(answer.body.code, code);
    }
  }
  const late = await send(store, "POST", "/api/dispatch", body, CALLER, "2026-11-25T18:46:00.000Z");
  assert.equal(late.status, 410);
  assert.equal(late.body.code, "quote_expired");
  assert.deepEqual(await store.listJobs(50), [], "A refused dispatch left a job behind.");
});

test("a job receipt carries no name, phone, address or note", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "old_town", parcelSize: "large", itemCount: 5 });
  const answer = await send(store, "POST", "/api/dispatch", dispatchBody(held, "key-private"));
  const read = await send(store, "GET", `/api/jobs/${answer.body.jobId}`, null);
  const list = await send(store, "GET", "/api/jobs?limit=20", null);
  const haystack = JSON.stringify([answer.body, read.body, list.body]);
  for (const secret of ["Sam Lee", "555 0100", "12 Harbor Rd", "Ring twice"]) {
    assert.ok(!haystack.includes(secret), `The intake returned "${secret}".`);
  }
  // The desk itself keeps them, trimmed, so the courier can make the run.
  const stored = await store.getJob(answer.body.jobId);
  assert.equal(stored.customerName, "Sam Lee");
  assert.equal(stored.address, "12 Harbor Rd");
  assert.equal(stored.note, "Ring twice");
  assert.equal(read.body.events[0].type, "assigned");
});

test("a job moves forward one step and cancels only before pickup", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "harbor", parcelSize: "small", itemCount: 2 });
  const job = (await send(store, "POST", "/api/dispatch", dispatchBody(held, "key-steps"))).body;
  const skip = await send(store, "POST", `/api/jobs/${job.jobId}/advance`, { status: "delivered" });
  assert.equal(skip.status, 409);
  const picked = await send(store, "POST", `/api/jobs/${job.jobId}/advance`, { status: "picked_up" });
  assert.equal(picked.status, 200);
  assert.equal(picked.body.status, "picked_up");
  const tooLate = await send(store, "POST", `/api/jobs/${job.jobId}/cancel`, { expectedStatus: "picked_up" });
  assert.equal(tooLate.status, 409);
  assert.match(tooLate.body.reason, /can no longer be cancelled/);
  const stale = await send(store, "POST", `/api/jobs/${job.jobId}/cancel`, { expectedStatus: "assigned" });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.field, "expectedStatus");
  const delivered = await send(store, "POST", `/api/jobs/${job.jobId}/advance`, { status: "delivered" });
  assert.equal(delivered.body.status, "delivered");
  const unknown = await send(store, "GET", "/api/jobs/J-NOPE", null);
  assert.equal(unknown.status, 404);
});

test("the D1 store enforces the key with the same shape as the memory store", async () => {
  // A stand-in for D1 that keeps rows and honours the UNIQUE index on idempotency_key.
  const rows = new Map();
  const db = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              return D1Fake.first(sql, values, rows);
            },
            async all() {
              return { results: D1Fake.all(sql, values, rows) };
            },
            async run() {
              D1Fake.run(sql, values, rows);
              return { success: true };
            },
          };
        },
      };
    },
    async batch(statements) {
      for (const statement of statements) {
        await statement.run();
      }
      return [];
    },
  };
  const store = new D1Store(db);
  const job = {
    jobId: "J-1", quoteId: "Q-1", idempotencyKey: "same", pizzaOrderRef: "", itemSummary: "",
    dropZone: "harbor", parcelSize: "small", itemCount: 2, customerName: "A", phone: "555-0100",
    address: "1 Road", note: "", feeCents: 300, etaMinutes: 14, status: "assigned",
    createdAt: NOW, updatedAt: NOW,
  };
  const first = await store.putJob(job);
  const second = await store.putJob({ ...job, jobId: "J-2", customerName: "B" });
  assert.equal(first.jobId, "J-1");
  assert.equal(second.jobId, "J-1", "The D1 store let a second job through on the same key.");
  assert.equal((await store.getJobByKey("same")).customerName, "A");
  assert.equal(await store.getJob("J-2"), null);
});

/**
 * A tiny stand-in for the D1 statements the store uses, so the SQL's intent is checked
 * without a Cloudflare account. It is not a SQL engine: it answers the exact statements
 * d1-store.js makes.
 */
class D1Fake {
  /**
   * A binding-shaped stand-in over a fresh row set.
   *
   * :return: An object with prepare and batch, as the D1 binding has.
   */
  static db() {
    const rows = new Map();
    return {
      prepare(sql) {
        return {
          bind(...values) {
            return {
              async first() {
                return D1Fake.first(sql, values, rows);
              },
              async all() {
                return { results: D1Fake.all(sql, values, rows) };
              },
              async run() {
                D1Fake.run(sql, values, rows);
                return { success: true };
              },
            };
          },
        };
      },
    };
  }

  /**
   * Read one row.
   *
   * :param sql: The statement.
   * :param values: The bound values.
   * :param rows: The kept jobs, by id.
   * :return: The row, or null.
   */
  static first(sql, values, rows) {
    if (/FROM jobs WHERE idempotency_key/.test(sql)) {
      return [...rows.values()].find((row) => row.idempotency_key === values[0]) || null;
    }
    if (/FROM jobs WHERE id =/.test(sql)) {
      return rows.get(values[0]) || null;
    }
    return null;
  }

  /**
   * Read many rows.
   *
   * :param sql: The statement.
   * :param values: The bound values.
   * :param rows: The kept jobs, by id.
   * :return: The rows.
   */
  static all(sql, values, rows) {
    return [...rows.values()];
  }

  /**
   * Write one row, honouring the unique key.
   *
   * :param sql: The statement.
   * :param values: The bound values.
   * :param rows: The kept jobs, by id.
   */
  static run(sql, values, rows) {
    if (/INSERT INTO jobs/.test(sql)) {
      const existing = [...rows.values()].find((row) => row.idempotency_key === values[2]);
      if (existing && /ON CONFLICT\(idempotency_key\) DO NOTHING/.test(sql)) {
        return;
      }
      rows.set(values[0], D1Fake.row(values));
      return;
    }
    if (/UPDATE jobs SET/.test(sql)) {
      const id = values.at(-1);
      rows.set(id, { ...rows.get(id), status: values[0], updated_at: values[1] });
    }
  }

  /**
   * Name the columns the store's INSERT binds, in order.
   *
   * :param values: The bound values.
   * :return: The row.
   */
  static row(values) {
    const columns = ["id", "quote_id", "idempotency_key", "request_digest", "pizza_order_ref", "item_summary",
      "drop_zone", "parcel_size", "item_count", "customer_name", "phone", "address", "note",
      "fee_cents", "eta_minutes", "status", "created_at", "updated_at",
      "receipt_kid", "receipt_alg", "receipt_sig", "confirmed_in_window"];
    const row = {};
    columns.forEach((column, index) => {
      row[column] = values[index];
    });
    return row;
  }
}

test("the D1 migration set and the readable schema agree on the jobs table", async () => {
  // Two files, one schema. Any column added to migrations but not schema (or vice versa)
  // would deploy a desk whose store binds a column the database does not have.
  const schema = await readFile(new URL("../worker/schema.sql", import.meta.url), "utf8");
  const migration1 = await readFile(new URL("../worker/migrations/0001_init.sql", import.meta.url), "utf8");
  const migration2 = await readFile(new URL("../worker/migrations/0002_delivery_receipt.sql", import.meta.url), "utf8");
  const migration3 = await readFile(new URL("../worker/migrations/0003_confirmed_in_window.sql", import.meta.url), "utf8");
  // All migrations together must cover all columns in schema. For each ALTER TABLE ADD COLUMN line
  // in the migration set, assert there is a matching definition in schema.sql.
  const columns = [];
  [migration1, migration2, migration3].forEach((m) => {
    const matches = m.matchAll(/ALTER TABLE jobs ADD COLUMN (\w+) ([^;]+);/g);
    for (const m of matches) {
      columns.push({ name: m[1], def: m[2] });
    }
  });
  // The three receipt columns, the four completion columns and the visitor-confirmed flag.
  const expected = Array.from(new Set(
    columns.map((c) => c.name)
  ));
  assert.ok(expected.includes("confirmed_in_window"), "migration 0003 must add confirmed_in_window.");
  for (const col of expected) {
    // The text columns default to '', the integer flag defaults to 0.
    const def = col === "confirmed_in_window" ? "INTEGER NOT NULL DEFAULT 0" : "NOT NULL DEFAULT ''";
    assert.match(schema, new RegExp(`${col} [^;]*${def}`),
      `Column ${col} must be in schema with ${def}.`);
  }
});

test("the fee table's boundaries are the ones the desk publishes", () => {
  // The largest parcel the desk takes, priced by hand.
  const priced = CourierData.priceOf({ dropZone: "old_town", parcelSize: "large", itemCount: 12 });
  assert.equal(priced.feeCents, 550 + 450 + 10 * 50);
  assert.equal(priced.etaMinutes, 22 + 9);
  // The first item beyond the small bag's allowance is the first charged one.
  assert.equal(CourierData.priceOf({ dropZone: "harbor", parcelSize: "medium", itemCount: 2 }).feeCents, 500);
  assert.equal(CourierData.priceOf({ dropZone: "harbor", parcelSize: "medium", itemCount: 3 }).feeCents, 550);
});

test("the public key endpoint is open to anyone and publishes no private half", async () => {
  const store = new MemoryStore();
  // A stranger's page may fetch the key: verification must not require being a customer.
  const anonymous = await send(store, "GET", "/api/pubkey", null, "http://evil.example");
  assert.equal(anonymous.status, 200);
  assert.equal(anonymous.acao, "*", "The one endpoint that answers with *, because a public key is public.");
  assert.deepEqual(anonymous.body.keys, [], "Without a signing key the desk publishes none.");
  const noOrigin = await send(store, "GET", "/api/pubkey", null, null);
  assert.equal(noOrigin.status, 200);
  assert.equal(noOrigin.acao, "*");
  const preflight = await send(store, "OPTIONS", "/api/pubkey", null, "http://evil.example");
  assert.equal(preflight.status, 204);
  const wrongMethod = await send(store, "POST", "/api/pubkey", {}, CALLER);
  assert.equal(wrongMethod.status, 405);

  const pair = await generateKeyPair();
  const signer = await createSigner({ privateJwk: pair.privateJwk });
  const served = await send(store, "GET", "/api/pubkey", null, CALLER, NOW, signer);
  assert.equal(served.body.keys.length, 1);
  assert.equal(served.body.keys[0].kid, await kidOf(pair.publicJwk));
  assert.equal("d" in served.body.keys[0], false);
  // The business endpoints stay closed even when the key endpoint is open.
  const stillClosed = await send(store, "POST", "/api/quote", { dropZone: "harbor", parcelSize: "small", itemCount: 1 }, "http://evil.example", NOW, signer);
  assert.equal(stillClosed.status, 403);
  assert.equal(stillClosed.acao, null);
});

test("the well-known JWK Set publishes the same kids and key material as /api/pubkey", async () => {
  const store = new MemoryStore();
  // Without a signing key both paths answer 200 with an empty set, from any origin.
  for (const path of ["/api/pubkey", "/.well-known/jwks.json"]) {
    const empty = await send(store, "GET", path, null, "http://evil.example");
    assert.equal(empty.status, 200, path);
    assert.equal(empty.acao, "*", path);
  }
  assert.deepEqual((await send(store, "GET", "/.well-known/jwks.json", null, null)).body, { keys: [] });
  const preflight = await send(store, "OPTIONS", "/.well-known/jwks.json", null, "http://evil.example");
  assert.equal(preflight.status, 204);
  assert.equal((await send(store, "POST", "/.well-known/jwks.json", {}, CALLER)).status, 405);

  const active = await generateKeyPair();
  const retired = await generateKeyPair();
  const signer = await createSigner({ privateJwk: active.privateJwk, retiredPublicJwks: [retired.publicJwk] });
  const pubkey = (await send(store, "GET", "/api/pubkey", null, CALLER, NOW, signer)).body;
  const jwks = (await send(store, "GET", "/.well-known/jwks.json", null, CALLER, NOW, signer)).body;
  assert.equal(jwks.keys.length, pubkey.keys.length);
  assert.equal(jwks.keys.length, 2, "Both the active and the retired key are published.");
  assert.deepEqual(jwks.keys.map((entry) => entry.kid), pubkey.keys.map((entry) => entry.kid));
  for (let i = 0; i < pubkey.keys.length; i += 1) {
    for (const field of ["kty", "crv", "x", "y"]) {
      assert.equal(jwks.keys[i][field], pubkey.keys[i][field], `${field} differs for ${pubkey.keys[i].kid}`);
    }
    assert.equal(jwks.keys[i].kid, pubkey.keys[i].kid);
    assert.equal(jwks.keys[i].use, "sig");
    assert.equal(jwks.keys[i].alg, "ES256");
    assert.equal("d" in jwks.keys[i], false, "A published key must never carry its private half.");
  }
  // A receipt signed by the active key verifies against the JWK Set entry itself.
  const held = await quote(store, { dropZone: "harbor", parcelSize: "small", itemCount: 1 });
  const signed = await send(store, "POST", "/api/dispatch", dispatchBody(held, `dispatch:LO-77:${held.quoteId}`), CALLER, NOW, signer);
  assert.equal(signed.status, 201);
  const entry = jwks.keys.find((key) => key.kid === signed.body.kid);
  assert.ok(entry, "The signing key is listed in the JWK Set.");
  assert.equal(await verifyReceipt(entry, signed.body), true);
});

test("a partner-window dispatch records the visitor-confirmed mark, and a direct one does not", async () => {
  const store = new MemoryStore();
  const pair = await generateKeyPair();
  const signer = await createSigner({ privateJwk: pair.privateJwk });
  const held = await quote(store, { dropZone: "harbor", parcelSize: "small", itemCount: 1 });
  const key = `dispatch:LO-77:${held.quoteId}`;
  const partnerBody = { ...dispatchBody(held, key), source: "partner" };
  const first = await send(store, "POST", "/api/dispatch", partnerBody, CALLER, NOW, signer);
  assert.equal(first.status, 201);
  assert.equal(first.body.confirmedInWindow, true);
  const published = (await send(store, "GET", "/api/pubkey", null, CALLER, NOW, signer)).body.keys[0];
  assert.equal(await verifyReceipt(published, first.body), true, "The extra read field must not break the receipt.");

  // Every read of the job carries the mark, and a replay keeps the first write's mark.
  for (const path of [`/api/jobs/${first.body.jobId}`, "/api/jobs", `/api/dispatch/outcome?key=${encodeURIComponent(key)}`]) {
    const answer = await send(store, "GET", path, null, DESK, NOW, signer);
    assert.equal(answer.status, 200, path);
    const job = path === "/api/jobs" ? answer.body.jobs.find((entry) => entry.jobId === first.body.jobId) : answer.body;
    assert.equal(job.confirmedInWindow, true, path);
  }
  const replay = await send(store, "POST", "/api/dispatch", partnerBody, CALLER, NOW, signer);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.confirmedInWindow, true);
  // The flag is not in the digest: a different amount is still an explicit conflict.
  const conflict = await send(store, "POST", "/api/dispatch", { ...partnerBody, expectedFeeCents: held.feeCents + 100 }, CALLER, NOW, signer);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, "idempotency_conflict");

  // A dispatch that did not come from the partner window is recorded as not marked.
  const held2 = await quote(store, { dropZone: "north", parcelSize: "small", itemCount: 1 });
  const direct = await send(store, "POST", "/api/dispatch", dispatchBody(held2, `dispatch:LO-78:${held2.quoteId}`), CALLER, NOW, signer);
  assert.equal(direct.status, 201);
  assert.equal(direct.body.confirmedInWindow, false);

  // D1 keeps the mark across a read-back.
  const d1 = new D1Store(D1Fake.db());
  const stored = await d1.putJob({
    jobId: "J-flag", quoteId: held.quoteId, idempotencyKey: "flag-key", pizzaOrderRef: "LO-77", itemSummary: "1 items",
    dropZone: "harbor", parcelSize: "small", itemCount: 1, customerName: "Sam Lee", phone: "555-0100",
    address: "12 Harbor Rd", note: "", feeCents: 300, etaMinutes: 14, status: "assigned",
    createdAt: NOW, updatedAt: NOW, confirmedInWindow: true,
  });
  assert.equal(stored.confirmedInWindow, true);
  assert.equal((await d1.getJob("J-flag")).confirmedInWindow, true);
});

test("a recorded dispatch carries a verifiable receipt that a replay does not re-sign", async () => {
  const store = new MemoryStore();
  const pair = await generateKeyPair();
  const signer = await createSigner({ privateJwk: pair.privateJwk });
  const held = await quote(store, { dropZone: "north", parcelSize: "small", itemCount: 2 });
  const body = dispatchBody(held, `dispatch:LO-77:${held.quoteId}`);
  const first = await send(store, "POST", "/api/dispatch", body, CALLER, NOW, signer);
  assert.equal(first.status, 201);
  const receipt = first.body;
  assert.equal(receipt.kid, signer.kid);
  assert.equal(receipt.alg, "ECDSA-P256-SHA256");
  assert.ok(receipt.signature);
  // Verified with exactly what /api/pubkey serves, not with the private JWK.
  const published = (await send(store, "GET", "/api/pubkey", null, CALLER, NOW, signer)).body.keys[0];
  assert.equal(await verifyReceipt(published, receipt), true);
  // No visitor detail travels in the receipt at all.
  for (const field of ["customerName", "phone", "address", "note"]) {
    assert.equal(field in receipt, false, `${field} must not be in a receipt.`);
  }

  // The same key replayed: the first job comes back with the very same signature.
  const replay = await send(store, "POST", "/api/dispatch", body, CALLER, "2026-11-25T18:31:00.000Z", signer);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.signature, receipt.signature);
  assert.equal(replay.body.jobId, receipt.jobId);
  assert.equal(await verifyReceipt(published, replay.body), true);

  // The run proceeds and the receipt stays verifiable: status is outside the signature.
  const advanced = await send(store, "POST", `/api/jobs/${receipt.jobId}/advance`, { status: "picked_up" }, DESK, "2026-11-25T18:40:00.000Z", signer);
  assert.equal(advanced.status, 200);
  assert.notEqual(advanced.body.updatedAt, receipt.updatedAt);
  assert.equal(await verifyReceipt(published, advanced.body), true);
  // The list serves the same signed receipts.
  const listed = await send(store, "GET", "/api/jobs", null, DESK, NOW, signer);
  const row = listed.body.jobs.find((entry) => entry.jobId === receipt.jobId);
  assert.equal(row.signature, receipt.signature);
  assert.equal(await verifyReceipt(published, row), true);
});

test("a desk without a signing key still takes deliveries, with unsigned receipts", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "harbor", parcelSize: "small", itemCount: 1 });
  const answer = await send(store, "POST", "/api/dispatch", dispatchBody(held, `dispatch:LO-77:${held.quoteId}`));
  assert.equal(answer.status, 201);
  assert.equal("signature" in answer.body, false);
  assert.equal("kid" in answer.body, false);
  assert.equal(await verifyReceipt({}, answer.body), false);
});

test("D1 keeps the receipt signature across a read-back", async () => {
  const store = new D1Store(D1Fake.db());
  const pair = await generateKeyPair();
  const signer = await createSigner({ privateJwk: pair.privateJwk });
  const job = {
    jobId: "J-signed", quoteId: "Q-1", idempotencyKey: "dispatch:LO-77:Q-1", pizzaOrderRef: "LO-77",
    itemSummary: "2x Margherita", dropZone: "north", parcelSize: "small", itemCount: 2,
    customerName: "Sam Lee", phone: "555-0100", address: "12 Harbor Rd", note: "",
    feeCents: 450, etaMinutes: 18, status: "assigned", createdAt: NOW, updatedAt: NOW,
  };
  const signed = await signer.sign(job);
  await store.putJob({ ...job, receiptKid: signed.kid, receiptAlg: signed.alg, receiptSig: signed.signature });
  // Every read path must return the columns, or a restart would silently drop the proof.
  for (const stored of [await store.getJob("J-signed"), await store.getJobByKey(job.idempotencyKey), (await store.listJobs(5))[0]]) {
    assert.equal(stored.receiptSig, signed.signature);
    assert.equal(stored.receiptKid, signer.kid);
    assert.equal(stored.receiptAlg, "ECDSA-P256-SHA256");
    const receipt = CourierDesk.receipt(stored);
    assert.equal(receipt.signature, signed.signature);
    assert.equal(await verifyReceipt(pair.publicJwk, receipt), true);
  }
  // An unsigned job reads back with empty strings, and its receipt carries no signature.
  await store.putJob({ ...job, jobId: "J-plain", idempotencyKey: "dispatch:LO-88:Q-1" });
  const plain = await store.getJob("J-plain");
  assert.equal(plain.receiptSig, "");
  assert.equal("signature" in CourierDesk.receipt(plain), false);
});

test("a partner dispatch must name its order and its parcel, and nothing is recorded or signed", async () => {
  const store = new MemoryStore();
  const pair = await generateKeyPair();
  const signer = await createSigner({ privateJwk: pair.privateJwk });
  const held = await quote(store, { dropZone: "north", parcelSize: "small", itemCount: 2 });
  const body = { ...dispatchBody(held, "key-partner-fields"), source: "partner" };

  // The real counter-example: job J-682520e5-9a14-489c-90b2-db7f52a8f7cc landed, and was
  // signed, with both of these empty. Neither may reach the store again.
  const cases = [
    [{ ...body, pizzaOrderRef: "" }, "pizzaOrderRef"],
    [{ ...body, pizzaOrderRef: "   " }, "pizzaOrderRef"],
    [{ ...body, itemSummary: "" }, "itemSummary"],
    [{ ...body, itemSummary: "  " }, "itemSummary"],
    [{ ...body, pizzaOrderRef: "", itemSummary: "" }, "pizzaOrderRef"],
  ];
  for (const [attempt, field] of cases) {
    // Sent empty, and omitted altogether: a model that simply leaves the field out must
    // be refused just the same.
    const omitted = { ...attempt };
    delete omitted[field];
    for (const sent of [attempt, omitted]) {
      const answer = await send(store, "POST", "/api/dispatch", sent, CALLER, NOW, signer);
      assert.equal(answer.status, 422, JSON.stringify(sent));
      assert.equal(answer.body.ok, false);
      assert.equal(answer.body.code, "invalid_request");
      assert.equal(answer.body.field, field);
      // The read-only check refuses it too, so the window never shows a form.
      const checked = await send(store, "POST", "/api/dispatch/check", sent, CALLER, NOW, signer);
      assert.equal(checked.status, 422);
      assert.equal(checked.body.code, "invalid_request");
    }
  }
  assert.deepEqual(await store.listJobs(50), [], "A refused partner dispatch was recorded.");
  // Nothing was signed either: no job exists to carry a signature.
  const good = await send(store, "POST", "/api/dispatch", body, CALLER, NOW, signer);
  assert.equal(good.status, 201, good.body.reason);
  assert.ok(good.body.signature, "A well-formed partner dispatch must still be signed.");
  assert.equal((await store.listJobs(50)).length, 1);
});

test("a parcel summary carrying a street address or a phone number is refused", async () => {
  const store = new MemoryStore();
  const pair = await generateKeyPair();
  const signer = await createSigner({ privateJwk: pair.privateJwk });
  const held = await quote(store, { dropZone: "north", parcelSize: "small", itemCount: 2 });
  const body = { ...dispatchBody(held, "key-summary-pii"), source: "partner" };
  const bad = [
    "2x Margherita to 12 Harbor Rd",
    "2 items to 9 Private Lane",
    "2 items on Main Street",
    "2 items, call 555-0170",
    "2 items 5550170",
    "2 items +1 (555) 019-8877",
  ];
  for (const itemSummary of bad) {
    const answer = await send(store, "POST", "/api/dispatch", { ...body, itemSummary }, CALLER, NOW, signer);
    assert.equal(answer.status, 422, itemSummary);
    assert.equal(answer.body.code, "invalid_request");
    assert.equal(answer.body.field, "itemSummary");
  }
  assert.deepEqual(await store.listJobs(50), [], "A summary carrying PII was recorded.");
  // Ordinary parcel descriptions still pass, including one with a count and a name.
  for (const itemSummary of ["2 items", "2x Margherita", "1x Roasted Veg, 2x Margherita"]) {
    const answer = await send(store, "POST", "/api/dispatch", { ...body, itemSummary, idempotencyKey: `key-ok-${itemSummary.length}-${itemSummary[0]}` }, CALLER, NOW, signer);
    assert.equal(answer.status, 201, `${itemSummary}: ${answer.body.reason}`);
  }
});

test("a job recorded before the parcel rules existed still replays unchanged", async () => {
  const store = new MemoryStore();
  const held = await quote(store, { dropZone: "north", parcelSize: "small", itemCount: 2 });
  // The shape of J-682520e5: signed, with an empty order reference and summary.
  const legacy = {
    jobId: "J-682520e5-9a14-489c-90b2-db7f52a8f7cc",
    quoteId: held.quoteId,
    idempotencyKey: "dispatch::legacy",
    requestDigest: [held.quoteId, "", "north", "small", "2", String(held.feeCents)].join("|"),
    pizzaOrderRef: "",
    itemSummary: "",
    dropZone: "north",
    parcelSize: "small",
    itemCount: 2,
    customerName: "Sam Lee",
    phone: "+1 555 0100",
    address: "12 Harbor Rd",
    note: "",
    feeCents: held.feeCents,
    etaMinutes: held.etaMinutes,
    status: "assigned",
    createdAt: NOW,
    updatedAt: NOW,
  };
  await store.putJob(legacy);
  const replay = await send(store, "POST", "/api/dispatch", {
    quoteId: held.quoteId,
    expectedFeeCents: held.feeCents,
    dropZone: "north",
    parcelSize: "small",
    itemCount: 2,
    source: "partner",
    idempotencyKey: "dispatch::legacy",
    customerName: "Sam Lee",
    phone: "+1 555 0100",
    address: "12 Harbor Rd",
  });
  // Idempotency comes first: a key that already landed returns its job, not a new refusal.
  assert.equal(replay.status, 200, replay.body.reason);
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.jobId, legacy.jobId);
  assert.equal((await store.listJobs(50)).length, 1);
});
