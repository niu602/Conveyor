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
