# M3 变异验证记录（可复核）

验证时间：2026-12-04。验证对象：任务 2 新增/强化的两项回归测试。
验证方法：对源文件注入变异 → 跑对应测试确认**失败** → 还原 → 跑全量确认**全绿**。

## 变异 (a)：产物与源文件必须携带单次受理句

**守护测试**：`courier-site/tests/agentified.test.mjs` →
`the network and its source both carry the one-call accept instruction`
（`CourierSiteTest.testPublishedNetworkAndSourceCarryTheOneCallAcceptInstruction`）

**变异操作**（遵守「不手改 .network.json，改源后重建」约束）：

1. 篡改源文件 `courier-site/courier_dispatch.hocon`：
   `Call website_confirm_dispatch once, copying each value` → `Call website_confirm_dispatch twice, copying each value`
2. 从源重建产物：
   `node "D:/OpenAgenticWeb/skills/agentify-website/scripts/build_network.mjs" courier-site/courier_dispatch.hocon --manifest courier-site/agent-manifest.json`
   重建后 `courier_dispatch.network.json` 含变异句（`grep -c "Call website_confirm_dispatch twice"` 得 1）。

**观察（变异态）**：

```
node --test --test-name-pattern="the network and its source both carry the one-call accept instruction" "courier-site/tests/agentified.test.mjs"
not ok 1 - the network and its source both carry the one-call accept instruction
  error: 'The published network lost the one-call accept instruction.'
# fail 1
```

**还原**：从备份还原 `courier_dispatch.hocon`，重新构建，产物恢复含
`Call website_confirm_dispatch once`（`grep -c` 得 1）。

## 变异 (b)：partner 派单缺 pizzaOrderRef 须在校验阶段被拒

**守护测试**：同文件 →
`the bridge write refuses a missing partner field at validation`
（`CourierSiteTest.testBridgeWriteRejectsAMissingPartnerFieldAtValidation`）

**变异操作**：篡改 `courier-site/bridge/dispatch-window.js` 的
`confirm_dispatch` schema 必填清单，移除 `"pizzaOrderRef"`：

```js
// 变异态
required: ["quoteId", "expectedFeeCents", "dropZone", "parcelSize", "itemCount", "itemSummary"],
// 还原态（现行）
required: ["quoteId", "expectedFeeCents", "dropZone", "parcelSize", "itemCount", "pizzaOrderRef", "itemSummary"],
```

**观察（变异态）**：

```
node --test --test-name-pattern="the bridge write refuses a missing partner field at validation" "courier-site/tests/agentified.test.mjs"
not ok 1 - the bridge write refuses a missing partner field at validation
  name: 'AssertionError'
# fail 1
```

**还原**：从备份还原 `dispatch-window.js`，必填清单恢复含 `pizzaOrderRef`。

## 还原后全量确认

```
node --test "courier-site/tests/*.test.mjs"
# tests 116
# pass 116
# fail 0
```

`git status` 确认两个被变异文件均已还原（工作区仅剩文档改动），无变异残留入库。

## 结论

两项守护测试均**真实拒绝**变异（非构造性通过）：(a) 单次受理句被篡改即失败；
(b) 必填字段被移除即失败。还原后 116/116 全绿。

---

## 独立复核（审查 F-01，2026-12-04 第二轮新鲜证据）

主 agent 审查 F-01 要求：**不得沿用旧记录，本轮实际重跑**。以下为 2026-12-04
（UTC 12:05–12:1x）独立复核的全部命令与观察，与上一轮记录相互独立、结论一致。

### 三组测试复跑

```
$ node --test "courier-site/tests/*.test.mjs"
# tests 116 / # pass 116 / # fail 0          （UTC 12:05:46Z）

$ node --test "pizza-site/tests/*.test.mjs"
# tests 46  / # pass 46  / # fail 0

$ node --test tools/m3-live-dispatch.test.mjs
# tests 3   / # pass 3   / # fail 0
```

### 变异 (a) 重做：篡改 hocon 单次受理句

操作与上轮相同、逐命令重做：

1. 备份 `courier-site/courier_dispatch.hocon`（/tmp/hocon-backup-r2.hocon）。
2. 篡改源文件：`Call website_confirm_dispatch once, copying each value`
   → `Call website_confirm_dispatch twice, copying each value`。
3. 从源重建产物，变异句确认进入 `courier_dispatch.network.json`
   （`grep -c "Call website_confirm_dispatch twice"` → **1**）。
4. 跑目标测试：

```
$ node --test --test-name-pattern="the network and its source both carry the one-call accept instruction" "courier-site/tests/agentified.test.mjs"
not ok 1 - the network and its source both carry the one-call accept instruction
  error: 'The published network lost the one-call accept instruction.'
  name: 'AssertionError'
# pass 0 / # fail 1
```

→ **变异 (a) 被真实拒绝**。

5. 还原：从备份恢复 hocon，重新构建，产物恢复含
   `Call website_confirm_dispatch once`（grep 计数 **1**），`git status` 无残留。

### 变异 (b) 重做：移除 pizzaOrderRef 必填

1. 备份 `courier-site/bridge/dispatch-window.js`（/tmp/dw-backup-r2.js）。
2. 篡改 `confirm_dispatch` 的 schema 必填清单，移除 `"pizzaOrderRef"`。
3. 跑目标测试：

```
$ node --test --test-name-pattern="the bridge write refuses a missing partner field at validation" "courier-site/tests/agentified.test.mjs"
not ok 1 - the bridge write refuses a missing partner field at validation
  name: 'AssertionError'
# pass 0 / # fail 1
```

→ **变异 (b) 被真实拒绝**。

4. 还原：从备份恢复 `dispatch-window.js`，`required` 行确认完整含
   `pizzaOrderRef`，`git status` 无残留。

### 还原后全量确认

```
$ node --test "courier-site/tests/*.test.mjs"
# tests 116 / # pass 116 / # fail 0
```

### 本轮门禁

```
$ node build_network.mjs courier-site/courier_dispatch.hocon --manifest courier-site/agent-manifest.json --check
exit=0，grep -icE "warn|out of date|error" 计数 0（零 warning）

$ node tools/pack-pages.mjs --check
OK: 132 files packed, origins settled, nothing private among them.  exit=0
```

### 复核结论

本轮独立复核与首轮结论一致：两项守护测试对各自变异**真实失败**、还原后全绿；
三组测试、build 与 pack 门禁全部通过。无旧记录冒充、无构造性通过。
