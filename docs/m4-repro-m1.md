# M4 段 4 第 4 条 · 全新站点 M1 链路复现记录

日期：2026-12-07
被测组件：`@niuzisen/counter-kit`（本地路径，发布前状态）
接单口：`counter-worker` 模板的 `worker/desk.js`（Pages Functions 主形态的同一代码，进程内驱动）
原始证据：`docs/raw-m4-repro-m1.txt`

## 复现口径

第三方视角：复现环境**只依赖 counter-kit 与 counter-worker 两个组件**，不 import
`pizza-site/` 或 `courier-site/` 的任何代码。接单口以 `desk.fetch(Request)` 在进程内驱动，
走真实 HTTP 语义（Request/Response），签名钥为进程内临时生成，不读任何环境。
复现脚本：`m4-repro/run-m1.mjs`（`node m4-repro/run-m1.mjs` 可重跑）。

## 复现步骤与结果（8/8 通过）

| # | 步骤 | 做法 | 结果 |
| --- | --- | --- | --- |
| 1 | 下单 | 调用方页面锁定订单事实：`DEMO-1796387400000`，delivery，2× Margherita，version 3 | ✅ |
| 2 | 询价 | `POST /api/quote`（north / small / 2 件）→ 接单口返回 `Q-north-small-…`，fee 500 分，eta 18 分钟 | ✅ |
| 3 | mandate | `checkMandate({order, details})` 绑定 $5.00 / 2 件；构造请求 113 字符（≤140）：`Dispatch DEMO-1796387400000, quote Q-…: North town, Small bag, 2 items, fee $5.00 (500 cents).` | ✅ |
| 4 | 派单 | 幂等键在站点侧算（`dispatch:DEMO-…:Q-…`），`POST /api/dispatch` 携带不透明键 → 工单 `J-…`，收据带 kid 签名 | ✅ |
| 5 | 验签 | `GET /api/pubkey` 取发布键，按收据自身 kid 选键，`verifyReceipt` → true | ✅ |
| 6 | 幂等重放 | 同键同交易再发 → `replayed: true`，同一工单，无第二笔 | ✅ |
| 7 | 幂等冲突 | 同键异金额（fee+100）→ 拒绝 `idempotency_conflict`，点名已有工单，绝不静默第二笔 | ✅ |
| 8 | outcome 结算 | `confirmOutcome` 注入接单口只读读回：已落单键 → `recorded`（读回同一工单，绝不重发）；无记录键 → 连续两读 `absent` | ✅ |

## 结论

M1 链路（下单 → 询价 → mandate → 派单 → 收据验签）在**全新站点**上仅凭
counter-kit + counter-worker 完整走通；幂等的三条性质（重放同单、冲突拒绝、
只读结算）全部由 kit 纯函数 + 模板接单口共同实证。组件抽取不改变链路行为。

## 复现环境搭建（第三方按此操作）

```shell
# 1. 取组件（发布后为 npm install；本记录用本地路径）
cd counter-worker && npm install ../counter-kit --no-save
cd ../m4-repro && npm install

# 2. 跑链路（8 步，任一步不符 exit 1）
node run-m1.mjs
```
