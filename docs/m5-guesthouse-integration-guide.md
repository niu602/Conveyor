# 接入指南：第三方站点复用 counter-worker 接单口

> 依据：2026-12-10 在官方示例 **Tidewhistle Guesthouse** 上的真实接入实证
> （证据：[`raw-m5-guesthouse-integration.txt`](raw-m5-guesthouse-integration.txt)，8/8 通过，
> 复现脚本：[`../m5-guesthouse-integration/run-integration.mjs`](../m5-guesthouse-integration/run-integration.mjs)）。
> 本指南的每一步都来自那次实证的真实执行，不是推测。

## 接入的是什么

`counter-worker` 是接单口（callee）的服务端模板，实现跨站交易的写入侧：

- `POST /api/quote` 询价（确定性定价，无模型）
- `POST /api/dispatch` 派单（幂等键去重，同键重放返回同一工单，同键异交易拒绝）
- `GET /api/dispatch/outcome` 只读结算读回
- `GET /api/pubkey` 已发布的收据验签公钥
- `GET /api/jobs/:id` 工单状态
- `POST /api/jobs/:id/delivered` 送达完成转移（幂等）并签发 completion 收据（1.1.0 起）

调用方（第三方站点）不需要自己的接单口，只需要：**用 `@niuzisen/counter-kit` 做条款绑定与收据验签，站点侧算幂等键，向接单口发 HTTP**。

## 接入六步（前五步为实证中真实执行的步骤，第六步为 1.1.0 新增）

### 1. 部署接单口

```bash
cd counter-worker
npm install                 # 依赖 @niuzisen/counter-kit
# Pages Functions 形态（主形态，与线上跑腿站一致）：把 _worker.js/ 放到 Pages 项目根
wrangler pages deploy --project-name <your-desk>
# 环境变量：RECEIPT_PRIVATE_KEY（secret，私钥 JWK JSON）；RECEIPT_RETIRED_PUBLIC_KEYS（vars，公开）
```

实证中为本地验证，用 `node:http` 起真实 HTTP 服务包装 `worker/index.js` 的 `fetch`
（见复现脚本 `run-integration.mjs`），请求走真实 HTTP 语义。

### 2. 锁定订单事实（调用方站点侧）

第三方站点用自己的业务数据构造一笔订单事实。实证中 guesthouse 的订单事实全部来自
官方示例的真实业务数据（只读导入，未修改官方仓库）：

```js
const { GuesthouseData } = await import(".../guesthouse-data.js");
const room = GuesthouseData.findById(GuesthouseData.ROOMS, "garden");
const order = {
  orderId: "TW-GUEST5",          // 站点自己的预订代码
  fulfillment: "delivery",
  version: 1,                    // 页面锁定的版本号
  items: [{ name: "Luggage transfer", quantity: 1 }],
  total: room.nightlyRate * 2 + GuesthouseData.CLEANING_FEE + GuesthouseData.TOURIST_TAX * 2,
};
```

### 3. 询价 → 条款绑定（kit 纯函数，站点侧）

```js
import { checkMandate } from "@niuzisen/counter-kit";

const quote = await fetch(`${DESK}/api/quote`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ dropZone: "north", parcelSize: "small", itemCount: 1 }),
}).then((r) => r.json());

const mandate = checkMandate({
  order,
  details: {
    orderId: order.orderId,
    expectedVersion: order.version,
    itemCount: 1,
    quoteId: quote.quoteId,
    dropZone: "North ferry pier",
    parcelSize: "Small suitcase",
    feeCents: quote.feeCents,
  },
});
// mandate.ok 为 false 时按 mandate.field / mandate.reason 提示访客，不派单
```

实证输出（115 字符，在 140 上限内）：

```
Dispatch TW-GUEST5, quote Q-north-small-1w4ci6mq: North ferry pier, Small suitcase, 1 items, fee $4.50 (450 cents).
```

### 4. 派单（幂等键在站点侧算，接单口只收不透明键）

```js
const idempotencyKey = `dispatch:${order.orderId}:${quote.quoteId}`;
const dispatch = await fetch(`${DESK}/api/dispatch`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    idempotencyKey,
    quoteId: quote.quoteId,
    dropZone: "north",
    parcelSize: "small",
    itemCount: 1,
    expectedFeeCents: quote.feeCents,
    pizzaOrderRef: order.orderId,
    itemSummary: mandate.itemSummary,
  }),
}).then((r) => r.json());
// dispatch.ok 且 dispatch.jobId / dispatch.signature 存在即落单成功
```

实证验证了两条幂等语义：

- **同键重放**：同一网络重试返回 `replayed: true` 与同一 `jobId`，不产生第二笔；
- **同键异交易**：fee 不同被 `idempotency_conflict` 拒绝，绝不静默第二笔。

### 5. 收据验签与结算读回（kit，只读）

```js
import { verifyReceipt, confirmOutcome } from "@niuzisen/counter-kit";

const pubkey = await fetch(`${DESK}/api/pubkey`).then((r) => r.json());
const entry = pubkey.keys.find((k) => k.kid === dispatch.kid);
const ok = await verifyReceipt(entry, dispatch);   // true = 收据完整可信

// 结算读回：网络读由调用方注入，kit 只做三态判定（recorded/absent/unknown）
const settled = await confirmOutcome(
  (key) => fetch(`${DESK}/api/dispatch/outcome?key=${encodeURIComponent(key)}`).then((r) => r.json()),
  idempotencyKey,
  { pollDelays: [5000, 10000, 15000, 15000], onTick: (read) => console.log(read) },
);
```

实证输出：已落单键结算为 `recorded`；无记录的键结算为 `absent`——全部只读，不重发。

### 6. 送达完成：调 delivered 端点 → completion 验签（1.1.0 起）

工单送到后，接单口对送达这一步单独签一张 completion 收据（与 booking 收据同钥同 kid 体系，载荷是 `jobId, pizzaOrderRef, feeCents, status, deliveredAt` 五个字段）：

```js
import { verifyCompletion } from "@niuzisen/counter-kit";

const delivered = await fetch(`${DESK}/api/jobs/${encodeURIComponent(dispatch.jobId)}/delivered`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({}),
}).then((r) => r.json());
// delivered.ok、delivered.status === "delivered"
// delivered.completion: { kid, alg, signature, deliveredAt }

const completion = {
  jobId: delivered.jobId,
  pizzaOrderRef: delivered.pizzaOrderRef,
  feeCents: delivered.feeCents,
  status: delivered.status,
  deliveredAt: delivered.completion.deliveredAt,
  signature: delivered.completion.signature,
};
const key = pubkey.keys.find((k) => k.kid === delivered.completion.kid);
const ok = await verifyCompletion(key, completion);   // true = 送达完成可信
```

- **幂等**：已是 `delivered` 的工单再调返回当前工单（`replayed: true`），不重签、不报错；
  未知工单或非 `assigned` 状态按现有 `{ok: false, reason, field}` 形态拒绝。
- completion 签名覆盖 `RECEIPT_COMPLETION_FIELDS` 的五个字段（数字字段只有 `feeCents`）；
  篡改 `feeCents` / `deliveredAt` / `signature` 任一或签名缺失，`verifyCompletion` 判假不抛。

## 接入成本（实证实测）

| 项 | 实测值 |
|---|---|
| 站点侧代码 | 6 步、约 70 行（询价、mandate、派单、验签、结算、送达 completion；前五步实证实测约 60 行） |
| 接单口部署 | 1 个 Pages Functions 项目 + 2 个环境变量 |
| 模型调用 | **0**（询价定价与幂等去重均为确定性逻辑；模型只在调用方站点自己的 agent 里） |
| 第三方站点改动 | 只加一段调用代码，不改其 runtime、不做适配层 |

## 接口纪律（复用时必须遵守）

1. **站点 import kit，kit 永不 import 站内模块**——kit 是纯函数库，零项目依赖。
2. **幂等键在站点侧派生**（如 `dispatch:<站点订单号>:<询价号>`），kit 与接单口只收不透明串。
3. **收据私钥只在接单口环境**（`RECEIPT_PRIVATE_KEY`），站点侧只有 `/api/pubkey` 的公钥。
4. **不做适配层**——调用侧接缝是各站自己的业务数据（订单、房型、费用），没有通用接口可做；
   实证已证明每个站点按本指南五步直连即可。
5. **`courier-site/receipt-crypto.js` 变更必须回填 `counter-kit`**——`sync-shared.mjs` 只同步
   `courier-site → pizza-site` 的四个文件，不覆盖 kit；站点加签名字段而 kit 静默落后就是这么发生的
   （12-14 的 completion 收据直到 1.1.0 才回填）。

## 已知边界

- desk 定价表当前只有 `north/small` 一档（模板业务参数，实证未改动）；
  第三方站点按自己场景选档，或按 `counter-worker/DEPLOY.md` 说明调整定价表。
- desk 的工单状态机只有 `assigned → delivered` 两步（`POST /api/jobs/:id/delivered`）；
  1.1.0 起该端点同时签发 completion 收据。未配置签名私钥的 desk 仍可接单，但响应里没有
  `completion` 块（与 booking 收据的行为一致）。
- `confirmOutcome` 的读回预算与站点窗口一致（45 秒、5 次读），超时判 `unknown` 由站点处置。
