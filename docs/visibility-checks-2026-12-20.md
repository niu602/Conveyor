# 社区校验站过检记录（2026-12-20）

**结论：五家站各跑一次，两站都过；一家（TrustDesk）各留一条 FAIL，已查明是检查器与上游文档互相矛盾，不改；另有一条 SHOULD 级提示，同样取舍后留档。**

---

## 1. 跑了哪五家、怎么跑的

五家都是官方清单 `docs/agentic_websites.md` 里的社区校验站（上游仓库的同一份清单 ✓）：

| 站 | 地址 | 它验什么 |
| --- | --- | --- |
| Agent Customs | `https://montbaga.github.io/agent-customs/` | 五个安全检查（隐藏指令、索要密码/验证码/卡号、声称自己没有的动作…），出 CLEARED / HELD / DENIED 印章 |
| Agent Atlas | `https://agent-atlas-phi.vercel.app/` | spec 符合性、agent 会联系的 origins、能否被别人调用、信任提示 |
| Rayo | `https://akshit9162.github.io/rayo/` | 每日重爬的检查（spec、完整性、安全扫描、行为探针），给站点打分排名 |
| TrustDesk | `https://ghea12.github.io/trustdesk/` | 18 项确定性检查，交叉核对页面与网络定义，出哈希链收据 |
| Gatehouse | `https://zuhairhalawa.github.io/gatehouse/` | 14 项 spec 检查 + 指令文本扫描 + 文件指纹 |

跑法（脚本已入库：`tools/visibility-check.mjs` ✓）：

```shell
node tools/visibility-check.mjs --site conveyor-pizza   --url https://conveyor-pizza.pages.dev/little_oven_pizza
node tools/visibility-check.mjs --site conveyor-courier --url https://conveyor-courier.pages.dev/courier_dispatch
```

每站读它的网络地址（"站点目录 + 网络名"那一形式 ✓）、按它的按钮、等到结果落定，存下整页文本与一张截图 ✓。
输出在 `F:\Conveyor\footage\visibility-2026-12-20\<站点>\`（每站一个 `.txt` + 一张 `.png` ✓）。

**额度**：先看了 `docs/usage-log.md` 的余量 ✓ —— 网关日上限 4000、访客桶 400，而真正的瓶颈是包内余量；
这一天到此为止累计约两百次调用（4 轮 conformance + 2 轮评委路径 + 若干探针）✓，五家校验站本身多为确定性检查，
只碰我们的公开文件，不烧模型额度 ✓。

## 2. 结果（原文摘录）

### 披萨站 `https://conveyor-pizza.pages.dev/little_oven_pizza`

| 站 | 结论 | 原文 |
| --- | --- | --- |
| Agent Customs | **CLEARED** | "16/16 pass … **No issues found.** Pin the fingerprint so you notice if it changes." 印章 `1a004243c136` |
| Agent Atlas | **Conformant** | "**21 passed · 0 warnings · 0 failed** · No trust warnings · Other sites can call it" |
| Rayo | **全过** | "**Nothing to fix: every required check passes.** In today's index: little_oven_pizza ranks 111 of 471 (score 0.79)." 逐项：manifest / definition / cors / integrity / safety / live for callers / acts（"partners can place_order (irreversible)" ✓）/ honest（"This site cannot take payment…" ✓）/ original 全绿 ✓ |
| TrustDesk | **FAILED** | "Verdict: FAILED. **Pass 17, warn 0, fail 1**" —— 唯一一条：`FAIL Advertised actions are registered in the site's actions module. Advertised but not found in the module: place_order.` |
| Gatehouse | **PASSES, WITH NOTES** | "**13 OF 14 CHECKS PASS**"，唯一一条 note 是 "Agent count. One agent. The spec's first interoperability check uses a two-agent network. §6"（即我们自己 N5 那条 INFO：Stage 1 接受单 agent ✓） |

### 跑腿站 `https://conveyor-courier.pages.dev/courier_dispatch`

| 站 | 结论 | 原文 |
| --- | --- | --- |
| Agent Customs | **CLEARED** | "No issues found." 印章 `714732eac54c` |
| Agent Atlas | **Conformant, with warnings** | "**20 passed · 1 warning · 0 failed** · Score 98/100" —— 唯一一条：`Every agent declares a tools list SHOULD` |
| Rayo | **全过** | "**Nothing to fix: every required check passes.** In today's index: courier_dispatch ranks **78 of 471** (score 0.82)." |
| TrustDesk | **FAILED** | "Verdict: FAILED. **Pass 17, warn 0, fail 1**" —— 同一条式子：`Advertised but not found in the module: confirm_dispatch.` |
| Gatehouse | **PASSES, WITH NOTES** | "**13 OF 14 CHECKS PASS**"，note 同上（单 agent ✓） |

> 与 12-16 那次 Rayo 的对照：仓库里没有留那次运行的输出或数字（`docs/` 里找不到 ✓），
> 所以本文不给"46/414"的前后对比数字，只给本轮实测 ✓。要复原那次，需要重跑一遍并把输出存档 ✓。

## 3. 两条指出来的问题：修了什么、为什么不修

### 3.1 TrustDesk 的 `place_order` / `confirm_dispatch`（两站各一条 FAIL）——**不修，写明原因**

TrustDesk 的检查是"manifest `actions.agentTools` 里广告的动作，必须能在**本站的 actions 模块**里找到"。
我们的 `place_order`（披萨站）与 `confirm_dispatch`（跑腿站）是**桥共享的动作**：
它们由 `bridge/bridge-actions.js` 注册、给伙伴站点调用、在伙伴自己的窗口里确认，
**本页面的 `site-actions.js` 故意不注册它们**（本页测试直接盯着这条：
"The page must never register the bridge's write: it would then run with no window" ✓）。

这不是我们自创的规矩，是上游自己写的两处文档说的：

- `skills/agentify-website/references/linking.md:150`（共享一个写操作时）：
  "add its name to the manifest's `actions.agentTools` … **The page has no action of that name,
  so the site's tests must accept a name that only the bridge shares.**" ✓ 我们照这条做 ✓。
- 而 `references/site_actions.md:205`（页面自己的动作清单）写的是
  "every `agentTools` name is registered and `local-only`" —— **与上一条互相矛盾** ✓。
- 上游自己的例子也站在我们这一边：`examples/marrow_point_pizza_agentified/agent-manifest.json`
  的 `agentTools` 里有 `place_order`，而它的页面动作模块之外同样没有这个动作 ✓。

TrustDesk 按 `site_actions.md` 那条查，于是报 FAIL ✓。要让它 PASS，只能把桥的写操作注册进本页的动作模块 ✓，
而那会让本页拿到一个"没有确认窗口"的写入口 ✓ —— 那才是真正的安全问题 ✓。
**结论：检查器自身的盲区（两处上游文档矛盾），不改我们的架构 ✓。**

### 3.2 Agent Atlas 的 `Every agent declares a tools list SHOULD`（跑腿站一条 warning）——**量过之后不改**

跑腿站的前台 agent 没有 `tools` 列表（它没有伙伴网络 ✓）；披萨站有 ✓（列着伙伴网络 URL ✓），
所以只有跑腿站被提这一条 ✓。

试过的修法与实测代价（都跑过、量过、都回退了 ✓）：

| 方案 | Agent Atlas（披萨） | TrustDesk（披萨） | Gatehouse（披萨） |
| --- | --- | --- | --- |
| **保持现状**（前台 agent 不列本地动作，桥的写动作只在 manifest 里广告） | **21 / 0 / 0** ✓ | 17 / 0 / 1 | 13 / 14 |
| 给前台 agent 列全 `website_*`（上游当前构建脚本的做法 ✓） | 17 / **3 warn / 1 failed** ✗ | 16 / 0 / **2 failed** ✗ | **14 / 14** ✓ |

上游的构建脚本（2026-12-19 版 ✓）要求"manifest 广告的动作与 instructions 里提到的动作都要被某个 agent 列出"，
一列就会生成 `toolbox` agent ✓（上游自己的 pizza 例子在 12-05 起就有 5 个 ✓）。
这些生成出来的 agent 没有 description 与 parameters ✓，于是：

- Agent Atlas：**MUST 级失败** ✕（"Every agent has a function description MUST — Missing on: website_get_restaurant_state, …" ✓），
  外加三条 SHOULD ✗；
- TrustDesk：多一条 FAIL ✗（"Every agent declares a description and an input schema." ✓）。

也就是说：**采用上游当前的网络文件结构，今天的社区校验站反而会在 MUST 项上翻车 ✓**，
而保持现状则两站几乎全绿 ✓（只多一条"单 agent"的 note ✓ 与一条 SHOULD ✓）。
按"公开检查结果是潜在影响这一项的实证"这条口径 ✓，**保持现状** ✓ —— 已回退 ✓，
线上重新部署回原结构 ✓，conformance 重跑无回退 ✓。

代价要记清楚：我们的两个网络文件由上游 **2026-11-26 版**的 `build_network.mjs` 生成 ✓
（用该版本脚本重建，产物与仓库里的文件逐字节一致 ✓ 已核 ✓）。
上游 12-19 版的脚本对这两个文件会报错退出 ✓（"actions.agentTools lists place_order, but no agent
lists website_place_order in its tools" ✓）—— 这也正好印证了 3.1 的矛盾 ✓：
上游自己的脚本按 `site_actions.md` 那条查 ✓，而那条与 `linking.md` 冲突 ✓。
需要重建网络文件时，用上游 11-26 版的脚本 ✓（或等上游把两条文档对齐 ✓）。

## 4. 本轮没有改的东西

- **业务逻辑与安全设计**：零改动 ✓。桥的写动作仍只由桥注册 ✓，写窗口仍是伙伴站点自己的 ✓，
  `callerOrigins` 白名单没动 ✓，同意卡没动 ✓。
- **没有为通过检查而放宽任何规则** ✓：TrustDesk 与 Atlas 的两条提示都留着 ✓，并在本文写明原因 ✓。

## 5. 复跑方式

```shell
node tools/visibility-check.mjs --site conveyor-pizza   --url https://conveyor-pizza.pages.dev/little_oven_pizza
node tools/visibility-check.mjs --site conveyor-courier --url https://conveyor-courier.pages.dev/courier_dispatch
```

每次跑都会覆盖 `F:\Conveyor\footage\visibility-2026-12-20\<站点>\` 下的文本与截图 ✓；
换日期请改脚本里的 `OUT` ✓。五家站都是别人的站点，它们改版后结论可能变 ✓，
所以引用本文的数字时以存档的 `.txt` 为准 ✓。
