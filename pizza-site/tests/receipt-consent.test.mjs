// The pizza page reads the courier desk's receipts, and that read reaches another site.
// The visitor asks for it: the page must not contact the desk on its own.
// Run: node --test "D:/Conveyor/pizza-site/tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { StubDocument } from "./stub_document.mjs";

const PAGE_HTML = await readFile(new URL("../index.html", import.meta.url), "utf8");
globalThis.document = StubDocument.fromHtml(PAGE_HTML, "https://conveyor-pizza.pages.dev/");
// The page's own address. The desk is another site, so its read needs the visitor's yes.
globalThis.location = { origin: "https://conveyor-pizza.pages.dev" };
const asked = [];
globalThis.fetch = async (url) => {
  asked.push(String(url));
  return { ok: true, status: 200, json: async () => ({ ok: true, keys: [], jobs: [] }) };
};

// The shared page script runs on import, as it does in the browser.
await import("../receipt-page.js");

/**
 * Wait until the page has asked the desk for something, or the wait is over.
 *
 * @param count: How many reads to wait for.
 * @return: A promise of nothing.
 */
async function waitForReads(count) {
  for (let tries = 0; tries < 50 && asked.length < count; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("the pizza page does not read the courier desk until the visitor asks", async () => {
  await waitForReads(1);
  assert.equal(asked.length, 0, "The page read the courier desk without being asked.");
  const panel = JSON.stringify(document.querySelector("#receipts-ledger"));
  assert.match(panel, /Not read yet/);
  assert.match(panel, /conveyor-courier\.pages\.dev/);
  // The page says which address it would reach, in the section the visitor reads.
  const html = PAGE_HTML;
  assert.match(html, /conveyor-courier\.pages\.dev/);
  assert.match(html, /Read the courier desk's receipts/);
});

test("the button is the visitor's yes, and only then does the page read the desk", async () => {
  document.querySelector("#refresh-receipts").dispatch("click");
  await waitForReads(2);
  assert.equal(asked.length, 2, "The page did not read the desk when asked.");
  assert.ok(asked[0].endsWith("/api/pubkey"), asked[0]);
  assert.ok(asked[1].includes("/api/jobs"), asked[1]);
});
