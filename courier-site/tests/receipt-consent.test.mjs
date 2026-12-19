// The desk's own site reads its own receipts when the page opens: that read stays on the
// site's own address, so it needs no visitor's yes. The other site's copy of this script
// waits for its visitor instead, and the two copies are byte-identical.
// Run: node --test "D:/Conveyor/courier-site/tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { StubDocument } from "./stub_document.mjs";

const PAGE_HTML = await readFile(new URL("../index.html", import.meta.url), "utf8");
globalThis.document = StubDocument.fromHtml(PAGE_HTML, "https://conveyor-courier.pages.dev/");
// The desk's own address: the desk is this site, so the read is not a contact outside.
globalThis.location = { origin: "https://conveyor-courier.pages.dev" };
const asked = [];
globalThis.fetch = async (url) => {
  asked.push(String(url));
  return { ok: true, status: 200, json: async () => ({ ok: true, keys: [], jobs: [] }) };
};

// The shared page script runs on import, as it does in the browser.
await import("../receipt-page.js");

test("the desk's own site reads its own desk when the page opens", async () => {
  for (let tries = 0; tries < 50 && asked.length < 2; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(asked.length, 2, "The page did not read its own desk.");
  assert.ok(asked[0].endsWith("/api/pubkey"), asked[0]);
  assert.ok(asked[1].includes("/api/jobs"), asked[1]);
  assert.ok(asked.every((url) => url.startsWith("https://conveyor-courier.pages.dev")), asked.join(", "));
});
