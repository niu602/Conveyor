# #164 官方仓库查证记录（段 5 第 5 步前置查证）

查证时间：2026-12-10。查证对象：`cognizant-ai-labs/agentic-web`（官方参考实现仓库）。

## 查证结论

**官方已先修 #164，本 agent 不再提交修复 PR。**

指令第 5 步的前置条件是「提交前先查官方仓库无人先修 #164，完成标准 = PR 已提交 +
fork 上测试通过」。查证结果为官方已于 2026-12-09 完成修复并关闭该 issue，前置条件
不成立，提交重复修复的 PR 无价值（会与官方修复冲突或被拒绝）。按「没做到的如实写」
的纪律，记录本查证，不提 PR。

## 证据

### 1. Issue #164 状态（GitHub API 直查）

- 标题：`agentify-website: template site.js says "needs your AI provider key" on a
  publisher-funded site`
- 提出者：`G-ojies`（2026-12-07 提出）
- **状态：`closed`，`state_reason: completed`**
- 关闭时间：**2026-12-09T02:24:28Z**
- 关闭者：**`ofrancon`**（官方维护者）
- 评论数：0

### 2. 官方模板 `site.js` 当前代码（main 分支）

`skills/agentify-website/templates/site.js` 的 `needsKey` 已重构为静态方法，且
**已包含** `!engine.publisherFundedLLM`：

```js
/**
 * Tell whether the chat needs the visitor's key before it can answer. This is the same
 * test as the runtime's "API key required" badge in runtime/ui.js.
 *
 * :param engine: The runtime's engine.
 * :return: True when the site uses a real model, does not pay for it, and has no key.
 */
static needsKey(engine) {
  return !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
}
```

与本仓库 12-07 的修复（提交 `87a52e5`，pizza-site/courier-site `site.js` 补
`!booted.engine.publisherFundedLLM`）口径一致——本仓库的修复与官方建议的修复是同一
处改动。

### 3. 官方模板回归测试（main 分支）

`skills/agentify-website/templates/tests/agentified.test.mjs` 已有
`testNeedsKey`（"the chat asks for a key only when the site needs one from the visitor"），
对五种引擎配置断言，其中明确覆盖：

- `{ publisherFundedLLM: true }` → `needsKey` 返回 `false`（站点付费，不索要访客 key）

即 #164 建议的两部分（代码条件 + 模板回归测试）官方均已落地。

## 关联说明

- 本仓库自身的修复（`87a52e5`）不受影响，仍为线上两站的实际代码。
- 本仓库 fork 自官方仓库，fork 点之后的官方更新不自动进入本仓库；本仓库的修复与
  官方修复独立存在、口径一致。
- 官方 PR #55（publisher_funded 功能，2026-11-23 合并）是 `publisherFundedLLM`
  标志的来源，#164 是模板侧遗漏的配套修复。
