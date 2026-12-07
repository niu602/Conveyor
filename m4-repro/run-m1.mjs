// M4 段 4 第 4 条：在全新站点复现 M1 链路。
//
// 第三方视角的复现：只用 counter-kit（被测组件）与 counter-worker（接单口模板），
// 不 import pizza-site / courier-site 的任何代码。链路与 M1 一致：
//   下单 -> 询价 -> mandate 校验与请求构造 -> 派单（站点侧算幂等键）-> 收据验签
//   -> 同键重放（幂等）-> 同键异交易（冲突）-> outcome 只读结算（含 confirmOutcome）
//
// 接单口在进程内以 counter-worker 的 desk.js 驱动（Pages Functions 的同一代码），
// 通过 fetch(Request) 走真实 HTTP 语义。签名钥为进程内临时生成，不读任何环境。
//
// 运行：node m4-repro/run-m1.mjs
// 输出：docs/raw-m4-repro-m1.txt（原始证据）+ stdout 摘要；任一步不符即 exit 1。
import { writeFileSync, appendFileSync } from "node:fs";
import {
  checkMandate,
  verifyReceipt,
  confirmOutcome,
  generateKeyPair,
  kidOf,
} from "@niuzisen/counter-kit";
import { fetch as deskFetch } from "../counter-worker/worker/index.js";
import { DeskStore } from "../counter-worker/worker/store.js";

const RAW = new URL("../docs/raw-m4-repro-m1.txt", import.meta.url);
writeFileSync(RAW, "M4 段 4 · 全新站点 M1 链路复现，原始证据\n", "utf8");

const lines = [];
const record = (step, detail) => {
  const line = `${step}: ${detail}`;
  lines.push(line);
  appendFileSync(RAW, line + "\n", "utf8");
};

let failures = 0;
/**
 * Assert a step's outcome.
 *
 * :param ok: Whether the step passed.
 * :param step: The step name.
 * :param detail: What was observed.
 */
function step(ok, step, detail) {
  record(step, `${ok ? "PASS" : "FAIL"} - ${detail}`);
  if (!ok) failures += 1;
}

/** Call the in-process desk with a real Request, the way a browser or Pages would. */
async function call(method, path, body) {
  const request = new Request(`http://desk.local${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await deskFetch(request, env, {});
  return { status: response.status, body: await response.json() };
}

// ---- 环境：进程内临时签名钥 + 内存 store，模拟接单口部署 ----
const pair = await generateKeyPair();
const env = {
  store: new DeskStore(),
  RECEIPT_PRIVATE_KEY: JSON.stringify(pair.privateJwk),
  RECEIPT_RETIRED_PUBLIC_KEYS: "[]",
};
record("env", `desk booted in-process; signing kid ${await kidOf(pair.publicJwk)}; no site code imported`);

// ---- Step 1: 下单（调用方站点页面锁定的订单事实）----
const order = {
  orderId: "DEMO-1796387400000",
  fulfillment: "delivery",
  version: 3,
  items: [{ name: "Margherita", quantity: 2 }],
  total: 2400,
};
step(true, "1 下单", `order ${order.orderId} locked by the caller page (2x Margherita, delivery, version 3)`);

// ---- Step 2: 询价（接单口 /api/quote）----
const quote = await call("POST", "/api/quote", { dropZone: "north", parcelSize: "small", itemCount: 2 });
step(
  quote.body.quoteId && quote.body.feeCents === 500,
  "2 询价",
  `POST /api/quote -> quote ${quote.body.quoteId}, fee ${quote.body.feeCents} cents, eta ${quote.body.etaMinutes} min`,
);

// ---- Step 3: mandate 校验与请求构造（kit 纯函数）----
const details = {
  orderId: "DEMO-1796387400000",
  expectedVersion: 3,
  itemCount: 2,
  quoteId: quote.body.quoteId,
  dropZone: "North town",
  parcelSize: "Small bag",
  feeCents: quote.body.feeCents,
};
const mandate = checkMandate({ order, details });
step(
  mandate.ok && mandate.request.length <= 140,
  "3 mandate",
  `bound ${mandate.feeText} for ${mandate.itemCount} item(s); request (${mandate.request.length} chars): "${mandate.request}"`,
);

// ---- Step 4: 派单（幂等键在站点侧算，kit 只收不透明键）----
const idempotencyKey = `dispatch:${order.orderId}:${quote.body.quoteId}`;
const dispatch = await call("POST", "/api/dispatch", {
  idempotencyKey,
  quoteId: quote.body.quoteId,
  dropZone: "north",
  parcelSize: "small",
  itemCount: 2,
  expectedFeeCents: quote.body.feeCents,
  pizzaOrderRef: order.orderId,
  itemSummary: mandate.itemSummary,
});
step(
  dispatch.body.ok && dispatch.body.jobId && dispatch.body.signature,
  "4 派单",
  `POST /api/dispatch with key ${idempotencyKey} -> job ${dispatch.body.jobId}, signed kid ${dispatch.body.kid}, fee ${dispatch.body.feeText}`,
);

// ---- Step 5: 收据验签（kit verifyReceipt，用 /api/pubkey 按 kid 选键）----
const pubkey = await call("GET", "/api/pubkey");
const entry = pubkey.body.keys.find((k) => k.kid === dispatch.body.kid);
const verified = entry ? await verifyReceipt(entry, dispatch.body) : false;
step(
  verified === true && pubkey.body.keys.length === 1,
  "5 验签",
  `GET /api/pubkey -> ${pubkey.body.keys.length} key(s); receipt ${dispatch.body.jobId} verifies against its own kid: ${verified}`,
);

// ---- Step 6: 同键重放（幂等：同一交易返回同一工单）----
const replay = await call("POST", "/api/dispatch", {
  idempotencyKey,
  quoteId: quote.body.quoteId,
  dropZone: "north",
  parcelSize: "small",
  itemCount: 2,
  expectedFeeCents: quote.body.feeCents,
  pizzaOrderRef: order.orderId,
  itemSummary: mandate.itemSummary,
});
step(
  replay.body.ok && replay.body.replayed === true && replay.body.jobId === dispatch.body.jobId,
  "6 幂等重放",
  `same key, same transaction -> replayed: ${replay.body.replayed}, same job ${replay.body.jobId} (no second run)`,
);

// ---- Step 7: 同键异交易（冲突拒绝，绝不静默第二笔）----
const conflict = await call("POST", "/api/dispatch", {
  idempotencyKey,
  quoteId: quote.body.quoteId,
  dropZone: "north",
  parcelSize: "small",
  itemCount: 2,
  expectedFeeCents: quote.body.feeCents + 100,
  pizzaOrderRef: order.orderId,
  itemSummary: mandate.itemSummary,
});
step(
  conflict.body.ok === false && conflict.body.code === "idempotency_conflict",
  "7 幂等冲突",
  `same key, different fee -> refused: ${conflict.body.code}, names job ${conflict.body.jobId}`,
);

// ---- Step 8: outcome 只读结算（kit confirmOutcome，网络读由调用方注入）----
const read = (key) => call("GET", `/api/dispatch/outcome?key=${encodeURIComponent(key)}`).then((r) => r.body);
const settled = await confirmOutcome(read, idempotencyKey, {
  pollDelays: [1, 1],
  wait: () => Promise.resolve(),
});
step(
  settled.outcome === "recorded" && settled.job.jobId === dispatch.body.jobId,
  "8a outcome 结算",
  `confirmOutcome over the desk's reads -> ${settled.outcome}, job ${settled.job.jobId} (reads only, never resends)`,
);
const absentSettled = await confirmOutcome(read, "dispatch:DEMO-none:Q-none", {
  pollDelays: [1],
  wait: () => Promise.resolve(),
});
step(
  absentSettled.outcome === "absent",
  "8b 结算-未落单",
  `confirmOutcome over a key with nothing recorded -> ${absentSettled.outcome} after ${absentSettled.job === undefined ? 2 : 1} consecutive reads`,
);

// ---- 汇总 ----
record("summary", `${8 - failures} steps, ${failures} failure(s); kit: @niuzisen/counter-kit (local path), desk: counter-worker desk.js in-process`);
console.log(lines.join("\n"));
console.log(`\nraw: ${RAW}`);
process.exit(failures === 0 ? 0 : 1);
