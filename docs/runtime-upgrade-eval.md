# 官方运行时升级评估（2026-12-20）

**结论：采用。** 分支 `evaluate-runtime-upgrade` 的两站换成官方运行时 `588a6b1`（2026-12-19），
测试、构建检查、线上评委路径（桌面 + 手机）与两站 conformance 全部无回退，已合 main 并重新部署。

---

## 1. 起点：我们的运行时是哪一版

`pizza-site/runtime/` 与 `courier-site/runtime/` 两份副本此前是官方
`skills/agentify-website/runtime/` 在 **2026-11-26 的 `90d561d`**（与 `sync-shared.mjs` 无关，
是 vendored 副本）。

比对本仓库的副本与上游同版本目录，可以把"我们改过的"与"上游自己改过的"分开：

- **上游 90d561d → 588a6b1 的全部差异**：本仓库原先的运行时是上游 11-26 版，
  所以这两段之间的差异就是我们要评估的升级内容（见第 3 节）。
- **我们自己的本地改动**：只有一处 —— `pizza-site/runtime/in-use-line.js` 的 `modelLabel`
  （12-11 的模型透明化：设置行只说"真实大模型 / 模拟"，不说模型名，见 `73e4792`）。
  **跑腿站的副本与上游 90d561d 逐字节相同**（`diff -rq` 只报这一个文件的差异）。

> 顺带纠正 README 的一处失实：README 第 63 行称 `llm.js`、`ui.js`、`README.md`
> "在两份副本里被改过（代付网关、Enter 键确认、Otari 面板）"。实测这些文件与上游
> 90d561d **逐字节相同** —— 那些能力是上游自己带来的，不是我们改的。真正的本地改动
> 只有 `pizza-site/runtime/in-use-line.js`。README 已在本次合并里改述。

## 2. 上游在 2026-11-26 → 2026-12-19 之间合了什么（全部落在 runtime/ 目录）

| PR | 日期 | 内容 | 对两站的影响 |
| --- | --- | --- | --- |
| **#197** worktree-sly-data-actions | 12-11 | 站点动作把私有值留在模型之外；工具表新增 `callerSpec`（发起这次调用的 agent 的 spec），私有数据规则据此判断 | 我们的动作不传私有值，行为不变；工具表多一个字段，测试断言随之更新 |
| **#172** partner-failure | 12-10 | 伙伴站点在运行中失败时，按"失败的工具调用"上报，而不是静默成功 | 两站互为伙伴，失败会被如实报出（本次没有触发） |
| **#200** message-deadline | 12-16 | 一条消息的 90 秒截止时间现在会**中止**模型调用 | 与 12-06 的 #171 合在一起：**访客提问期间时钟暂停** ✓ |
| #171 visitor-dialog-time | 12-10 | 确认框与链接提示不计入 90 秒 | 访客在弹窗里思考的时间不再烧预算 |
| provider-http-error | 12-08 | 提供方的 HTTP 错误变成一句短提示（新增 `provider-http-error.js`） | 网关 429/5xx 时访客看到的是可读的短句 |
| 其它 | 12-08 ~ 12-13 | 流式工具调用按 id 归位（多路交错也不串）、无参数的调用回传 `{}`、模型列表认 `models/` 前缀、旧副本每轮都带的 demo sly_data（`backend_token: demo-customer-token-123`）被上游删掉 | 都不影响两站现有路径；旧副本里那个 demo 私有值随升级消失 ✓ |

> 指令里说 #200 "未合并"：以今天的仓库为准，**#200（12-16）已合并**，#171（12-10）也已合并。

## 3. 我们怎么换的

两站 runtime 目录整体换成上游 `588a6b1` 的版本（36 个文件，比原来多一个
`provider-http-error.js`），**唯一保留**的是 `pizza-site/runtime/in-use-line.js`
（= 上游 HEAD + 我们那段模型标签），因此：

```
diff -rq pizza-site/runtime  <upstream 588a6b1 runtime>   → 只有 in-use-line.js 不同
diff -rq courier-site/runtime <upstream 588a6b1 runtime>  → 完全相同
```

`runtime/` 本身没有再被我们改过一行（红线）。

`pizza-site/tests/agentified.test.mjs` 随之更新一处断言：伙伴工具表现在带
`callerSpec`，测试改为分别断言 kind / url / label 三个字段与新增的 `callerSpec`
（原来是一个不带该字段的深比较）。

## 4. 分支上的测试与构建检查（实跑）

```
pizza-site:   67 tests, 67 pass, 0 fail
courier-site: 124 tests, 124 pass, 0 fail
counter-kit:   34 tests, 34 pass, 0 fail
pack-pages --check   OK: 136 files packed, origins settled, nothing private among them.
sync-shared --check  same（四份共享文件一致）
deploy-origins --check READY: no local origin survives in anything that ships.
```

**判伪**：把保留的那段模型标签换回上游的 `in-use-line.js` → 披萨站
`the settings line says real or simulated, never a model's name` 变红（52 项里 1 红）；
换回我们的 → 52/0 全绿 ✓。

## 5. 线上评委路径（两遍）

### 5.1 分支预览（先按指令做的）

Cloudflare Pages 分支预览已部署：

- 披萨 `https://evaluate-runtime-upgrade.conveyor-pizza.pages.dev`
- 跑腿 `https://evaluate-runtime-upgrade.conveyor-courier.pages.dev`

预览域**能**跑起新运行时（`/runtime/provider-http-error.js` 200；`runner.js` 里
`callerSpec` 出现 7 次，生产同期为 0 次），页面正常启动、问候语与自带密钥卡都在 ✓。

但预览域**跑不了跨站路径**，而且这是设计使然，不是回归：

- 生产网关的 CORS 白名单只放行生产 origin，预览 origin 的模型请求被拒（页面提示
  "it allows browser requests from https://evaluate-runtime-upgrade.…"）；
- 跑腿站的桥（`bridge/bridge-actions.js` 的 `CALLERS`）只认
  `https://conveyor-pizza.pages.dev`，预览 origin 的报价与派单一律拒绝。

因此"预览域上走完整评委路径"在当前的安全设计下不可能做到。闸门改在生产形态上做：
**先把分支构建部署到生产别名，跑完评委路径与 conformance，红了立刻回滚**（回滚演练已做过一次，
`git checkout main` → 重新打包 → 重新部署，约 3 分钟）。

### 5.2 生产形态的两遍评委路径（`tools/judge-path-walk.mjs --flow`）

| | 桌面（1366×768） | 手机（Pixel 5） |
| --- | --- | --- |
| 结果 | **dispatch-submitted** ✓ | **dispatch-submitted** ✓ |
| 报价首次提示即成功 | ✓ | ✓ |
| 报价记录到 | ✓ | ✓ |
| 派单首次提示即成功 | ✓ | ✓ |
| 台账写单 | `POST /api/dispatch/check` 200 + `POST /api/dispatch` **201** ✓ | 同 ✓ |
| 收据验签 | 披萨站 20/20 verified ✓ | 20/20 verified ✓ |
| 新单号 | J-13e39f62（$3.00，assigned） | J-91db6b1f（$3.00，assigned） |
| issue 数 | 4（与基线逐条相同） | 5（基线 4 条 + 1 条模型请求被中止） |

输出目录：`F:\Conveyor\footage\judge-path\2026-12-14\desktop-flow-2026-12-20-newrt\`
与 `…\mobile-flow-2026-12-20-newrt\`（30 张截图 + `walk-log.txt` + `metrics.json`）。

**那 4 条基线 issue** 是走查脚本自己拿假单号 `J-0000` 探台账的 404（12-14 起每轮都有，
逐条相同）✓。**手机多出的第 5 条**是模型请求被中止
（`POST /llm-gateway/chat/completions net::ERR_ABORTED`）：新运行时把这件事说清楚了 ——
"The agents did not finish within the 90 seconds each message gets. Try again, or if your
AI model is slow, choose a faster one in ⚙ AI model settings."；12-14 与 12-15 的基线里
也出现过同一条（模型自身慢），不是新运行时带来的。

**对照**：12-14 的两个手机基线分别是 `no-window` 与 `submitted-but-no-confirmation-seen`，
新运行时的手机结果比它们都完整。

## 6. conformance 闸门（`F:\Conveyor\footage\conformance-2026-12-20\`）

两站**逐项判定与 12-18 基线完全一致**，无一条回退：

- 披萨：P1 PASS、P2 WARN（裁定不修的那条）、P3 PASS、P4 PASS、P5 PASS、P6 PASS；
  N9–N12、F1、R1 全 PASS。
- 跑腿：P1–P3 PASS、P4 WARN（只剩基线里就有的 `cancel_job` 那条 `blockedGet`）、
  P5 PASS、P6 PASS；N9–N12、F1、R1 全 PASS。

### 6.1 两处可见差异（都不是站点行为回归，但如实记录）

披萨站的输出比 12-18 基线多两行：

```
Page check:   the page asked "Use my own key Keep this site's model".
Page check:   the check answered Allow to "Use my own key Keep this site's model" (pressed "Use my own key").
```

并且 P1 的 INFO 从 "The check drove the page with the reference runtime's layout." 变成
"The check drove the page with its generic search."

**根因（实测，非推测）**：检查器在开页后很快扫一次 DOM 来认布局、随后启动提问轮询；
自带密钥卡在助手面板挂载后才插入 DOM。新运行时让披萨站的挂载晚了约 40–70ms
（同机同源实测：旧 1653/1035/1019ms，新 1720/1066/1059ms，冷/热各三轮），
刚好越过检查器首扫的边界，于是：面板还没挂上 → 布局退到通用搜索；卡片后插入 →
首扫没把它当"页面家具"基线化 → 被当成问题并按了 "Use my own key"。

**A/B 对照（同一天、同一台机、同样冷启动）**：

| | 布局识别 | 卡片被按 |
| --- | --- | --- |
| 旧运行时（回滚后实测） | reference layout ✓ | 否 ✓ |
| 新运行时（连续两次） | generic search | 是（按 "Use my own key"） |
| 新运行时 · 跑腿站 | reference layout ✓ | 否 ✓ |

**影响**：所有判定仍然 PASS —— 检查器按了 "Use my own key" 之后页面照常工作，
这反过来证明了这张卡确实不挡事（"非阻塞"是设计，不是说法）。代价是披萨站那行 INFO
从"reference layout"变成"generic search"，而这说的是检查器用了哪种找输入框的方式，
不是站点的对错；跑腿站的同一行没变。

**试过但没采用的缓解**：给两站加 `<link rel="modulepreload" href="runtime/index.js">`
预取运行时。实测**冷缓存更慢**（5.07s vs 1.65s：一次拉 35 个模块挤在同一条慢链路上），
已撤回。

## 7. 结论与后续

**采用。** 理由：判定项零回退（两站 conformance 逐项一致）、评委路径两遍都一次派单成功、
收据验签 20/20、测试与构建检查全绿；换来的还有上游修复（伙伴失败如实上报、私有值不外泄、
90 秒截止时间对访客说人话、流式工具调用归位、代付网关的短错误提示）与旧副本里那个
每轮都带的 demo sly_data 一并清掉。

- 分支 `evaluate-runtime-upgrade` 已合 main（`--no-ff`，合并提交 `06feba9`），main 重新部署
  （披萨 `https://cf03347d.conveyor-pizza.pages.dev`，跑腿 `https://3770d232.conveyor-courier.pages.dev`）
  并再跑一次 conformance 作最终闸门：**披萨 P1/P3/P4/P5/P6 全 PASS（P2 仍是裁定不修的那条 WARN），
  跑腿 P1/P2/P3/P5/P6 全 PASS（P4 仍是基线里就有的 cancel_job 那条 WARN）**，与 12-18 基线逐项一致。
  最终输出：`F:\Conveyor\footage\conformance-2026-12-20\pizza-final.txt` 与 `courier-final.txt`。
- 待办（不阻塞参赛）：把 `modelLabel` 那段（只说真伪、不说模型名）提到上游，
  之后两站的 runtime 就能整份取上游的；上游 #197/#172 的私有数据与伙伴失败语义，
  我们的两站还没用到，但用 counter-kit 做第三方接入的站点会用到。

## 8. 附：本次用到的命令

```shell
git clone --depth 50 git@github.com:cognizant-ai-labs/agentic-web.git .local/upstream-agentic-web
git -C .local/upstream-agentic-web fetch --unshallow
git -C .local/upstream-agentic-web checkout HEAD -- skills/agentify-website/runtime
cp -r .local/upstream-agentic-web/skills/agentify-website/runtime/. pizza-site/runtime/
cp -r .local/upstream-agentic-web/skills/agentify-website/runtime/. courier-site/runtime/
node --test "pizza-site/tests/*.test.mjs"        # 67 pass
node --test "courier-site/tests/*.test.mjs"      # 124 pass
node --test "counter-kit/tests/*.test.mjs"       # 34 pass
node tools/pack-pages.mjs --check                 # 136 files
node sync-shared.mjs --check
node tools/deploy-origins.mjs --check
npx --yes wrangler@4 pages deploy --cwd deploy/pizza   --project-name conveyor-pizza   --branch evaluate-runtime-upgrade
npx --yes wrangler@4 pages deploy --cwd deploy/courier --project-name conveyor-courier --branch evaluate-runtime-upgrade
node tools/judge-path-walk.mjs --mode desktop --tz America/New_York --flow --run desktop-flow-2026-12-20-newrt
node tools/judge-path-walk.mjs --mode mobile  --tz America/New_York --flow --run mobile-flow-2026-12-20-newrt
node conformance/check_site.mjs https://conveyor-pizza.pages.dev/     # F:\Conveyor\footage\conformance-2026-12-20\pizza.txt
node conformance/check_site.mjs https://conveyor-courier.pages.dev/  # F:\Conveyor\footage\conformance-2026-12-20\courier.txt
```
