// 段 5 · 接入实证（Potential Impact）：counter-worker 在官方示例 guesthouse 上真接一遍。
//
// 实证目标：第三方站点（guesthouse，官方示例，只读使用不修改）能以最低成本复用
// counter-worker 接单口跑通一次跨站交易。
//
// 与 m4-repro 的区别（升级点）：
//   - 订单事实来自第三方站点的真实业务数据：从官方示例
//     D:/OpenAgenticWeb/examples/guesthouse/js/guesthouse-data.js 导入房型价、清洁费、
//     旅游税、预订（只读引用，不修改官方仓库）；
//   - 接单口走真实 HTTP：本地 http 服务包装 counter-worker 的 desk.fetch，
//     而非 m4-repro 的进程内直调；
//   - 业务语义衔接：客人预订房间后需行李运送，调用 counter-worker 询价并派单。
//
// 纪律：模型调用为零（脚本直驱，不经网关，与主线录制预算隔离）；不改 runtime/；
// 不做适配层——接缝就是各站自己的业务数据 + kit 纯函数 + 站点侧算的幂等键。
//
// 运行：node m5-guesthouse-integration/run-integration.mjs
// 输出：docs/raw-m5-guesthouse-integration.txt（原始证据）+ stdout 摘要；任一步不符即 exit 1。
import { createServer } from "node:http";
import { writeFileSync, appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  checkMandate,
  verifyReceipt,
  confirmOutcome,
  generateKeyPair,
  kidOf,
} from "@niuzisen/counter-kit";
import { fetch as deskFetch } from "../counter-worker/worker/index.js";
import { DeskStore } from "../counter-worker/worker/store.js";

// ---- 第三方站点业务数据：官方示例 guesthouse（只读）----
const { GuesthouseData } = await import(
  pathToFileURL("D:/OpenAgenticWeb/examples/guesthouse/js/guesthouse-data.js").href
);

const RAW = new URL("../docs/raw-m5-guesthouse-integration.txt", import.meta.url);
writeFileSync(
  RAW,
  "段 5 · 接入实证：counter-worker 在官方示例 guesthouse 上跑通跨站交易，原始证据\n",
  "utf8",
);

const lines = [];
const record = (step, detail) => {
  const line = `${step}: ${detail}`;
  lines.push(line);
  appendFileSync(RAW, line + "\n", "utf8");
};

let failures = 0;
function step(ok, step, detail) {
  record(step, `${ok ? "PASS" : "FAIL"} - ${detail}`);
  if (!ok) failures += 1;
}

// ---- 接单口：本地真实 HTTP 服务包装 counter-worker desk ----
const pair = await generateKeyPair();
const env = {
  store: new DeskStore(),
  RECEIPT_PRIVATE_KEY: JSON.stringify(pair.privateJwk),
  RECEIPT_RETIRED_PUBLIC_KEYS: "[]",
};
const deskServer = createServer(async (req, res) => {
  const body =
    req.method === "POST"
      ? await new Promise((resolve) => {
          let raw = "";
          req.on("data", (c) => (raw += c));
          req.on("end", () => resolve(raw));
        })
      : undefined;
  const request = new Request(`http://desk.local${req.url}`, {
    method: req.method,
    headers: { "Content-Type": "application/json" },
    body,
  });
  const response = await deskFetch(request, env, {});
  res.writeHead(response.status, { "Content-Type": "application/json" });
  res.end(await response.text());
});
await new Promise((resolve) => deskServer.listen(8791, "127.0.0.1", resolve));
const DESK = "http://127.0.0.1:8791";
record("env", `desk on real HTTP ${DESK}; signing kid ${await kidOf(pair.publicJwk)}; guesthouse data imported read-only from official example`);

/** Real HTTP call against the desk, the way a browser or another site would. */
async function call(method, path, body) {
  const response = await fetch(`${DESK}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

// ---- Step 1: guesthouse 站点侧锁定订单事实（真实业务数据）----
const room = GuesthouseData.findById(GuesthouseData.ROOMS, "garden");
const nights = 2;
const guests = 2;
const stayTotal =
  room.nightlyRate * nights +
  GuesthouseData.CLEANING_FEE +
  GuesthouseData.TOURIST_TAX * nights;
const bookingCode = "TW-GUEST5"; // 新预订，格式与 EXISTING_BOOKINGS 一致
const order = {
  orderId: bookingCode,
  fulfillment: "delivery",
  version: 1,
  items: [{ name: `Luggage transfer for ${room.name} stay`, quantity: 1 }],
  total: stayTotal,
};
step(
  room && stayTotal === 13500 * 2 + 3000 + 250 * 2,
  "1 订单事实",
  `guesthouse booking ${bookingCode}: ${room.name}, ${nights} night(s), ${guests} guests; stay ${stayTotal} cents (room ${room.nightlyRate}x${nights} + cleaning ${GuesthouseData.CLEANING_FEE} + tax ${GuesthouseData.TOURIST_TAX}x${nights}); needs a luggage transfer`,
);

// ---- Step 2: 询价（接单口 /api/quote，真实 HTTP）----
// desk 定价表已定价档位为 north/small（模板业务参数，不做适配层，实证不改它）；
// 订单事实（房型、费用、预订代码）仍全部来自 guesthouse 真实业务数据。
const quote = await call("POST", "/api/quote", {
  dropZone: "north",
  parcelSize: "small",
  itemCount: 1,
});
step(
  quote.body.quoteId && quote.body.feeCents === 450,
  "2 询价",
  `POST /api/quote -> quote ${quote.body.quoteId}, fee ${quote.body.feeCents} cents, eta ${quote.body.etaMinutes} min (real HTTP to the desk)`,
);

// ---- Step 3: mandate 校验与请求构造（kit 纯函数，第三方站点侧调用）----
const details = {
  orderId: bookingCode,
  expectedVersion: 1,
  itemCount: 1,
  quoteId: quote.body.quoteId,
  dropZone: "North ferry pier",
  parcelSize: "Small suitcase",
  feeCents: quote.body.feeCents,
};
const mandate = checkMandate({ order, details });
step(
  mandate.ok && mandate.request.length <= 140,
  "3 mandate",
  `bound ${mandate.feeText} for ${mandate.itemCount} item(s); request (${mandate.request.length} chars): "${mandate.request}"`,
);

// ---- Step 4: 派单（幂等键在 guesthouse 站点侧算，kit 只收不透明键）----
const idempotencyKey = `dispatch:${bookingCode}:${quote.body.quoteId}`;
const dispatch = await call("POST", "/api/dispatch", {
  idempotencyKey,
  quoteId: quote.body.quoteId,
  dropZone: "north",
  parcelSize: "small",
  itemCount: 1,
  expectedFeeCents: quote.body.feeCents,
  pizzaOrderRef: bookingCode,
  itemSummary: mandate.itemSummary,
});
step(
  dispatch.body.ok && dispatch.body.jobId && dispatch.body.signature,
  "4 派单",
  `POST /api/dispatch with key ${idempotencyKey} -> job ${dispatch.body.jobId}, signed kid ${dispatch.body.kid}, fee ${dispatch.body.feeText}`,
);

// ---- Step 5: 收据验签（GET /api/pubkey 按 kid 选键，kit verifyReceipt）----
const pubkey = await call("GET", "/api/pubkey");
const entry = pubkey.body.keys.find((k) => k.kid === dispatch.body.kid);
const verified = entry ? await verifyReceipt(entry, dispatch.body) : false;
step(
  verified === true && pubkey.body.keys.length === 1,
  "5 验签",
  `GET /api/pubkey -> ${pubkey.body.keys.length} key(s); receipt ${dispatch.body.jobId} verifies against its own kid: ${verified}`,
);

// ---- Step 6: 同键重放（幂等：真实网络重试返回同一工单）----
const replay = await call("POST", "/api/dispatch", {
  idempotencyKey,
  quoteId: quote.body.quoteId,
  dropZone: "north",
  parcelSize: "small",
  itemCount: 1,
  expectedFeeCents: quote.body.feeCents,
  pizzaOrderRef: bookingCode,
  itemSummary: mandate.itemSummary,
});
step(
  replay.body.ok && replay.body.replayed === true && replay.body.jobId === dispatch.body.jobId,
  "6 幂等重放",
  `same key over real HTTP -> replayed: ${replay.body.replayed}, same job ${replay.body.jobId} (no second run)`,
);

// ---- Step 7: 同键异交易（冲突拒绝，绝不静默第二笔）----
const conflict = await call("POST", "/api/dispatch", {
  idempotencyKey,
  quoteId: quote.body.quoteId,
  dropZone: "north",
  parcelSize: "small",
  itemCount: 1,
  expectedFeeCents: quote.body.feeCents + 100,
  pizzaOrderRef: bookingCode,
  itemSummary: mandate.itemSummary,
});
step(
  conflict.body.ok === false && conflict.body.code === "idempotency_conflict",
  "7 幂等冲突",
  `same key, different fee -> refused: ${conflict.body.code}, names job ${conflict.body.jobId}`,
);

// ---- Step 8: outcome 只读结算（kit confirmOutcome，网络读由调用方注入）----
const read = (key) =>
  call("GET", `/api/dispatch/outcome?key=${encodeURIComponent(key)}`).then((r) => r.body);
const settled = await confirmOutcome(read, idempotencyKey, {
  pollDelays: [1, 1],
  wait: () => Promise.resolve(),
});
step(
  settled.outcome === "recorded" && settled.job.jobId === dispatch.body.jobId,
  "8a outcome 结算",
  `confirmOutcome over real HTTP reads -> ${settled.outcome}, job ${settled.job.jobId} (reads only, never resends)`,
);
const absentSettled = await confirmOutcome(read, "dispatch:TW-none:Q-none", {
  pollDelays: [1],
  wait: () => Promise.resolve(),
});
step(
  absentSettled.outcome === "absent",
  "8b 结算-未落单",
  `confirmOutcome over a key with nothing recorded -> ${absentSettled.outcome} (reads only)`,
);

// ---- 汇总 ----
record(
  "summary",
  `${8 - failures} steps, ${failures} failure(s); guesthouse order facts from official example data; desk: counter-worker over real HTTP; model calls: 0`,
);
console.log(lines.join("\n"));
console.log(`\nraw: ${RAW}`);
deskServer.close();
process.exit(failures === 0 ? 0 : 1);
