// The Pages artifact must be deployable and must not carry anything private.
//
// This packs the real sites into a temporary directory and then RUNS the generated Pages
// entry, so the routing claim ("/api/* to the desk, everything else to the assets") is
// tested rather than asserted in a comment. Nothing is deployed and no network is reached.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import { pack, assertPublishable, assertOriginsSettled, assertNoLocalOrigins } from "../../tools/pack-pages.mjs";

const LOCAL = fileURLToPath(new URL("../.local/", import.meta.url));

/**
 * Pack both sites into a fresh temporary directory.
 *
 * :return: A promise of the directory and a cleanup function.
 */
async function packed() {
  await mkdir(LOCAL, { recursive: true });
  const dir = await mkdtemp(join(LOCAL, "pack-"));
  const pizza = await pack("pizza-site", false, dir);
  const courier = await pack("courier-site", true, dir);
  return { dir, pizza, courier, done: () => rm(dir, { recursive: true, force: true }) };
}

test("the packed bundle carries no local data, tests or development-only server", { timeout: 60000 }, async () => {
  const p = await packed();
  try {
    for (const site of [p.pizza, p.courier]) {
      assertPublishable(site.copied);
      assert.equal(site.copied.some((f) => f.startsWith(".local/")), false);
      assert.equal(site.copied.some((f) => f.startsWith("tests/")), false);
      assert.equal(site.copied.some((f) => /\.(log|err)$/.test(f)), false);
    }
    // The public agentic files are there, or the site is not discoverable.
    for (const file of ["agent-manifest.json", "links.json", "agent-mcp.json", ".well-known/nsdeploy.json", ".well-known/agent-card.json", "_headers"]) {
      assert.ok(p.courier.copied.includes(file), `Missing ${file}`);
      assert.ok(p.pizza.copied.includes(file), `Missing ${file}`);
    }
    // The desk's development server and its LLM proxy must not be published.
    assert.equal(p.courier.copied.some((f) => /local-server\.mjs|llm-proxy\.mjs|file-store\.mjs|wrangler\.toml/.test(f)), false);
  } finally {
    await p.done();
  }
});

test("the guard actually refuses a private path", async () => {
  // Mutation check: if assertPublishable were a no-op, this would not throw.
  for (const bad of [".local/desk.json", "tests/agentified.test.mjs", "desk-rec18.log", ".env", "worker/local-server.mjs"]) {
    assert.throws(() => assertPublishable([bad]), /Refusing to publish/, bad);
  }
  assert.doesNotThrow(() => assertPublishable(["index.html", "_worker.js/worker/index.js"]));
});

test("the generated Pages entry sends /api/* to the desk and the rest to the assets", { timeout: 60000 }, async () => {
  const p = await packed();
  try {
    const entryPath = join(p.courier.to, "_worker.js", "index.js");
    const source = await readFile(entryPath, "utf8");
    assert.match(source, /export default/);
    const entry = (await import(pathToFileURL(entryPath).href)).default;

    const asked = [];
    const env = {
      ASSETS: {
        fetch: async (request) => {
          asked.push(new URL(request.url).pathname);
          return new Response("asset", { status: 200 });
        },
      },
    };
    const ctx = { waitUntil() {} };

    // A desk endpoint: answered by the desk, not by the asset server. /api/health and
    // /api/pubkey need no D1 binding, so this runs without a database.
    const health = await entry.fetch(new Request("https://example.pages.dev/api/health"), env, ctx);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);
    const pubkey = await entry.fetch(new Request("https://example.pages.dev/api/pubkey"), env, ctx);
    assert.equal(pubkey.status, 200);
    assert.equal(pubkey.headers.get("Access-Control-Allow-Origin"), "*", "The public key stays readable from any origin.");
    const jwks = await entry.fetch(new Request("https://example.pages.dev/.well-known/jwks.json"), env, ctx);
    assert.equal(jwks.status, 200, "the well-known JWK Set fell through to the static bundle");
    assert.equal(jwks.headers.get("Access-Control-Allow-Origin"), "*");
    assert.deepEqual(await jwks.json(), { keys: [] });

    // The gateway shares this deployment on its own prefix. It must reach the worker, not
    // the asset server: falling through to assets answers 405 with an HTML page.
    const gateway = await entry.fetch(new Request("https://example.pages.dev/llm-gateway/models"), env, ctx);
    assert.equal(gateway.status, 200, "the gateway prefix fell through to the static bundle");
    assert.ok((await gateway.json()).data.length > 0);

    // Everything else falls through to the static bundle.
    for (const path of ["/", "/index.html", "/styles.css", "/agent-manifest.json", "/bridge/action-bridge.html"]) {
      const answered = await entry.fetch(new Request(`https://example.pages.dev${path}`), env, ctx);
      assert.equal(await answered.text(), "asset", path);
    }
    assert.deepEqual(asked, ["/", "/index.html", "/styles.css", "/agent-manifest.json", "/bridge/action-bridge.html"]);
  } finally {
    await p.done();
  }
});

test("the packed desk modules are byte-for-byte the ones the tests cover", { timeout: 60000 }, async () => {
  const p = await packed();
  try {
    const site = fileURLToPath(new URL("..", import.meta.url));
    for (const file of ["courier-desk.js", "courier-data.js", "receipt-crypto.js"]) {
      const a = await readFile(join(site, file), "utf8");
      const b = await readFile(join(p.courier.to, "_worker.js", file), "utf8");
      assert.equal(a, b, `${file} drifted in the bundle`);
    }
    for (const file of ["index.js", "d1-store.js", "receipt-signer.mjs", "llm-gateway.mjs"]) {
      const a = await readFile(join(site, "worker", file), "utf8");
      const b = await readFile(join(p.courier.to, "_worker.js", "worker", file), "utf8");
      assert.equal(a, b, `worker/${file} drifted in the bundle`);
    }
  } finally {
    await p.done();
  }
});

test("packing is refused while deploy.json still has a placeholder origin or router", async () => {
  const settled = {
    origins: { pizza: "https://a.pages.dev", courier: "https://b.pages.dev", desk: "https://b.pages.dev" },
    routers: { publisher_base_url: "https://b.pages.dev/llm-gateway", byok_router: "https://elsewhere/v1" },
  };
  assert.doesNotThrow(() => assertOriginsSettled(settled));
  for (const group of ["origins", "routers"]) {
    for (const key of Object.keys(settled[group])) {
      const broken = JSON.parse(JSON.stringify(settled));
      broken[group][key] = "REPLACE_WITH_SOMETHING";
      assert.throws(() => assertOriginsSettled(broken), new RegExp(`${group}\\.${key}`), `${group}.${key}`);
      const empty = JSON.parse(JSON.stringify(settled));
      empty[group][key] = "";
      assert.throws(() => assertOriginsSettled(empty), /Refusing to pack/, `${group}.${key} empty`);
    }
  }
});

test("a bundle that still points at this machine is refused, but runtime prose is not", { timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(LOCAL, "origins-"));
  try {
    await mkdir(join(dir, "runtime"), { recursive: true });
    await writeFile(join(dir, "desk-client.js"), 'static LOCAL_BASE = "http://127.0.0.1:8086";\n');
    // Official runtime code and prose legitimately mention localhost in error text.
    await writeFile(join(dir, "runtime", "provider-error.js"), 'the base URL is usually http://localhost:11434/v1\n');
    await writeFile(join(dir, "README.md"), "run it on http://localhost:8085\n");
    await writeFile(join(dir, "site.hocon"), '"http://localhost:8085/courier_dispatch"\n');
    await assert.rejects(
      () => assertNoLocalOrigins(["desk-client.js", "runtime/provider-error.js", "README.md", "site.hocon"], dir),
      /desk-client\.js:1/,
    );
    // Without the offending file the same set passes: the exclusions really are excluded.
    await assertNoLocalOrigins(["runtime/provider-error.js", "README.md", "site.hocon"], dir);
    await writeFile(join(dir, "desk-client.js"), 'static LOCAL_BASE = "https://conveyor-courier.pages.dev";\n');
    await assertNoLocalOrigins(["desk-client.js"], dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});