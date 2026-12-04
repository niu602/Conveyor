# M3 Stage 1 §6 第 7 条 · 坏情况线上证据（invalid network / composition cycle）

验证时间：2026-12-04（UTC 12:26Z）。验证对象：**线上部署的运行时**
（`https://conveyor-pizza.pages.dev`，HEAD `6ca4796`，部署 `5c0c1532`）。

触发方式：`tools/m3-badcase-probe.mjs`（playwright-core + 系统 Chrome，headless）。
驱动入口是 runtime 自带的调试句柄 `window.__nsweb.engine`
（`runtime/index.js:113` "expose for debugging / e2e tests"）——**未修改任何生产文件**，
全部为**只读 / 拒绝类操作**，未触发任何真实写操作。

## (a) invalid network

### (a1) 指向不存在的网络引用（线上允许源，零夹具）

**触发**：`engine.resolveRemote("https://conveyor-courier.pages.dev/no_such_network", ...)`
——向线上跑腿站解析一个不存在的网络名。

**观察**（runtime 的 fail-closed 守卫，`engine.js:443-446`）：

```
No published network named 'no_such_network' at conveyor-courier.pages.dev; refusing to run a different network.
```

页面其余部分不受影响（见下方可用性结论）。

### (a2) 指向损坏的网络（本地坏网络夹具，线上 runtime 真实执行校验守卫）

**触发**：本地 HTTPS 夹具（自签名证书、CORS-open）发布一个**结构损坏**的网络
（`broken.hocon` 仅 `name = "broken_net"`：无 tools 数组、无 front-man），
由**线上 runtime** 走完整的 fetch → compile → 校验链路
（`engine.js:_compile` → `kernel.js:validateNetwork`）。

注：per-hop 准入（allowed_peers）是另一道守卫（已按"denied origin"取证），
本探针用合成 `sourceManifest`（`peer_policy.mode = "open"`）通过该准入关以触达
校验关；**校验守卫本身是线上部署代码的真实行为**。夹具仅为测试脚手架。

**观察**（编译期校验守卫，`engine.js:221`）：

```
Network 'broken_net' (127.0.0.1:55637) failed validation: Network must have a 'tools' array.; No front-man agent found.
```

加载失败、显示原因；页面其余部分仍可用。

## (b) composition cycle

**触发**：构造两站互指成环的调用链，再解析环上节点：

```js
chain = [
  "https://conveyor-pizza.pages.dev::little_oven_pizza",
  "https://conveyor-courier.pages.dev::courier_dispatch",
]
engine.resolveRemote("https://conveyor-courier.pages.dev/courier_dispatch", chain, ...)
```

**观察**（环守卫在**任何抓取之前**触发，`engine.js:427` → `remote.js:47-53`）：

```
composition cycle detected: https://conveyor-pizza.pages.dev::little_oven_pizza
  -> https://conveyor-courier.pages.dev::courier_dispatch
  -> https://conveyor-courier.pages.dev::courier_dispatch
code: COMPOSITION_CYCLE
```

守卫先于 fetch 触发，**无无限递归**。runner 层对该错误的渲染口径
（`runner.js:468-470`，代码确认）：
`Skipped <label>: that network is already in this request's call chain. Continue with available results and do not retry it.`

## 页面可用性（拒绝之后）

拒绝发生后页面未受影响：

```
topNetwork: little_oven_pizza
actionCount: 5
chatMounted: true
actionStatusMounted: true
```

聊天容器、action 状态栏、动作目录均完好。

## 是否产生模型调用：无

三个探针的守卫全部在**抓取/编译/校验阶段**触发，均未抵达 LLM 客户端。
以 D1 `gateway_usage` 当日计数前后实测佐证：

| 时点 | calls | refusals |
| --- | --- | --- |
| 探针运行前 | 538 | 16 |
| 探针运行后 | 538 | 16 |

差值为零，无模型调用、无配额消耗。

## 证据文件

| 文件 | 内容 |
| --- | --- |
| `docs/raw-m3-badcase-live.txt` | 探针原始日志（含逐条时间戳与全部结果 JSON） |
| `docs/m3-badcase-invalid-network.png` | (a1)+(a2) 拒绝文案在页面上的截图 |
| `docs/m3-badcase-composition-cycle.png` | (b) COMPOSITION_CYCLE 文案截图 |
| `docs/m3-badcase-page-usable.png` | 拒绝后页面完好的截图 |
| `tools/m3-badcase-probe.mjs` | 可复跑的触发脚本（依赖 playwright-core + 系统 Chrome） |

复跑：`node tools/m3-badcase-probe.mjs`（需先生成自签名证书并经
`BADCASE_CERT` / `BADCASE_KEY` 指定，脚本内有默认路径）。
