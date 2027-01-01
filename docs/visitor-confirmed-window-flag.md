# 工单标记「由访客在跑腿站窗口确认」方案（2027-01-01）

## 目标

在跑腿 desk 的工单上记录一个标记：这单是否来自「访客在跑腿站窗口确认」的派单路径
（即披萨站调用伙伴网络 → 跑腿站 bridge 的 `confirm_dispatch` → 在跑腿站窗口里显示费用、
由访客亲自填写姓名/电话/地址并点击确认 → 窗口把工单写到 desk）。

## 判定依据与信任边界

- 跑腿站 bridge 的 `DispatchWindow.start`（`courier-site/bridge/dispatch-window.js`，红线文件，
  本项不改）已经给 desk 的请求带上 `source: "partner"`；窗口的提交只会走这条路径。
  desk 现有的伙伴校验（`CourierData.parcelProblem`）也正是用这个字段判定 partner 派单。
- 因此 desk 在**首次写入**工单时按同一依据落标记：
  - `source === "partner"` → `confirmed_in_window = 1`（`confirmedInWindow: true`）
  - 其他（例如页面自带的 `J-DEMO-1` 示例工单、未来不经过窗口的本站调用）→ `0`
- 这是 desk 对调用方声明的**记录**，与现有 partner 规则处于同一信任层：它证明「这单是以
  伙伴窗口路径提交的」，不是对「弹窗真的打开过」的密码学证明。不新增请求字段、不改 bridge，
  以免扩大红线改动面。
- 重放（同一幂等键）返回首次写入的工单，因此也保留首次的标记；`requestDigest` 不包含
  `source`，原有幂等/冲突语义不变。

## 存储变更

- 新增迁移 `courier-site/worker/migrations/0003_confirmed_in_window.sql`：
  `ALTER TABLE jobs ADD COLUMN confirmed_in_window INTEGER NOT NULL DEFAULT 0;`
- `courier-site/worker/schema.sql` 同步该列（可读参考），保持迁移与 schema 一致。
- `courier-site/worker/d1-store.js`：`putJob` 写入该列（true→1，否则 0），`jobOf` 读回为
  `confirmedInWindow` 布尔值。`MemoryStore` 直接保存 job 对象，无需改结构。
- 旧数据（迁移前已存在的工单，包括线上当前 20 条）该列为 `0`，读回 `false`。页面文案把
  `false` 写作 **Not recorded（未记录）**，而不是「没有经过窗口」的断言。

## 对外字段变化（非破坏性）

- `CourierDesk.receipt(job)` 增加 `confirmedInWindow: boolean`。因此下列对外响应都会带上它：
  `POST /api/dispatch`（201/200）、`GET /api/dispatch/outcome`、`GET /api/jobs`、
  `GET /api/jobs/:id`、取消/推进接口的返回，以及两个站点页面与 bridge 读到的 job 对象。
- **不进入签名载荷**：`counter-kit/receipt.js` 的 `receiptPayload` 仍只覆盖固定 8 个预订字段；
  旧收据继续验签通过，新收据签名不受该标记影响。收据里的标记是 desk 的读取字段，不是签名内容
  （方案选择：不改签名格式，避免旧收据与 counter-kit 兼容性风险）。

## 页面展示（对账页 + 取消页）

- 对账页（两站共享 `receipt-ledger.js`，经 `sync-shared.mjs` 同步）：收据表在 `Key` 与
  `Signature` 之间新增 **Confirmed in window** 列，值 `In the courier window`（true）或
  `Not recorded`（false）。两站副本保持逐字节一致。
- 跑腿站工单台/取消查询（`courier-site/script.js`）：工单列表项与按号查询行追加
  `· In the courier window` 或 `· Not recorded`，访客在取消前能看到该单是否经窗口确认。

## 测试计划

- `courier-site/tests/worker.test.mjs`：
  - 迁移一致性测试纳入 `0003`，并校验 `confirmed_in_window` 的 `INTEGER NOT NULL DEFAULT 0`
    在 schema 中存在；`D1Fake` 的 INSERT 列顺序同步。
  - 新测试：`source: "partner"` 的派单返回 `confirmedInWindow: true`，列表/按号查询结果一致，
    重放仍为 true 且收据验签通过；不带 `source` 的派单为 `false`；D1 存取往返保留标记；
    同一幂等键/同金额重放不会把标记改写。
- `courier-site/tests/receipt-ledger.test.mjs`：表头包含新列，true/false 两行分别画出对应文案。
- `courier-site/tests/agentified.test.mjs`：工单列表与按号查询文本含该文案（partner 单为
  `In the courier window`，示例工单为 `Not recorded`）。
- `pizza-site/tests/receipt-ledger.test.mjs` + `node sync-shared.mjs --check`：共享文件逐字节一致，
  披萨站对账页可画出该列。

## 明确不做

- 不手改 `runtime/`、`bridge/`、`*.network.json`、`links.json`。
- 不改线上部署；迁移文件随提交入库，由主 agent 部署时执行 `wrangler d1 migrations apply`。
- 不把该标记写入签名收据载荷；不改既有幂等键与请求摘要规则。
