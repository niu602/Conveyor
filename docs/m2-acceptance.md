# M2 验收记录 · 段 2

本文件只记**可复核的实测事实**。每条结论后面给出证据出处（提交号、文件、日志行、命令）。
凡未做到的，写在第 6 节「未收口」，不用推测补齐。

验收基准提交：**`c8c0731`**（其后仅追加本文件与屏录，无源码改动）。
仓库 `https://github.com/niu602/Conveyor.git`，branch `main`。

---

## 1. 执行顺序与四步结果

12-01 审计 F-11 定的顺序不得颠倒：**① 砍 partner → ② rebuild + 两站零回归 → ③ 硬门槛重跑 → ④ 再录屏录**。
①②③ 已按序完成并 push；④ 在本段收口，结果见第 3 节。

| 步 | 内容 | 结果 | 证据 |
| --- | --- | --- | --- |
| ① | 砍 partner（两站最小契约） | 完成 | `1b55d78`；`deploy.json` 的 `partners.guesthouse` / `partners.harborTours` 置 `"removed"`；`pizza-site/agent-manifest.json` 的 `allowed_peers` 只剩 courier |
| ② | rebuild + 两站测试零回归 | 全绿 | 两站 `build_network.mjs --check` 均 `OK: these files are up to date`；披萨 **43/43**、跑腿 **82/82**；`sync-shared.mjs --check` 四个共享文件全 `same` |

> **一次偶发失败，如实记录（12-01 已定根因，见段 3 第 0 步 g / `ecd87af`）**：本段某一轮全量跑出现 `not ok 14 - no personal detail leaves the desk`（跑腿 81/82）。
> 随后**单独跑该用例通过**，再**连跑 9 轮全量，9 轮均 82/82**，当时未能复现。
> 当时写的"该用例经 `App.page.refreshJobs()` 读真实 desk"**是错的**：该测试文件在 import `script.js` 之前就把
> `globalThis.fetch` 桩成抛错，`callDesk` 必然回落到本地 store，**从来没读过真实 desk**。
> 真因是 **id 生成器**：`crypto.randomUUID()` 是十六进制，而用例里的假门牌 `4417`、假电话片段 `8877` 也是十六进制串，
> 随机 id 里可能恰好含其中之一，逐词断言就把 **id 片段**当成泄漏。
> 已用强制 id（含 `4417`）复现，断言原文正是 `A result carried "4417".`；改为确定性 id 后连跑 6 轮 90/90。
| ③ | 硬门槛重跑 | 两档各一次通过 | `d9580f6`；`docs/raw-m2-hardgate.txt`、`docs/m2-acc-glm4plus-dispatch.png`、`docs/m2-acc-flash-quote.png` |

> **③ 的证据口径更正（12-01 主 agent 审查 F-06）**：`docs/raw-m2-hardgate.txt` 里 **glm-5.3-flash 那一档只跑到 `POST /api/quote`**，
> 没有 `POST /api/dispatch`——它证明的是"flash 能完成跨站报价"，**不是"flash 能完成跨站派单"**。
> 真正跑完整链路并落库的是**段 2 录像那一轮**，工单 `J-089bc699-f38b-42fb-b413-c3d63a4fa253`（`pizzaOrderRef=DEMO-1796097335528`，已签名）。
> 另按用户要求，已在 `c8c0731` 之后**补跑一次 flash 硬门槛**并抓到 `POST /api/dispatch => 201`：
> 见 `docs/raw-m3-flash-hardgate.txt` 与 `docs/m3-flash-hardgate.png`，工单 `J-88e22f18-36ca-4784-912f-54199ec3d396`。
| ④ | 四段原始屏录 | 三段合格，第四段部分缺口 | 第 3 节 |

**当前守卫状态（实跑，非记忆）**

```
node tools\deploy-origins.mjs --check
  cut   partners.guesthouse — dropped from the production network
  cut   partners.harborTours — dropped from the production network
NOT READY: 11 local or undecided item(s), 3 unset origin(s).
```

`NOT READY` 是**预期状态**：11 项本地 origin 与 3 个未定域名要等 M3 上线才有值，不是回归。
两个 `cut` 是 ① 的正常产物。

---

## 2. 本段发现并修复的两个真 bug

### 2.1 dev LLM 反代队列永久卡死（`df21292`）

`courier-site/worker/llm-proxy.mjs` 的 `send()` 里，`done()` 只挂在 `res.on("close")` 上。
上游 error 分支不调 `done()`，而浏览器仍挂着 socket 等 SSE，于是串行队列的 `queue` 永不推进——
**之后所有模型请求全部无限 hang**，表象是"模型不回话"，很难归因到反代。

修法：加 `settled` 守卫 + 统一 `finish()`，error 与 close 两个分支都调；
`requestImpl` 提为可注入参数，便于无网络下构造用例。

- 用例：`courier-site/tests/llm-proxy.test.mjs` 两条，故意不关 response 逼出原 bug。
- 变异验证：把修复退回原状 → **0 pass / 2 fail**，证明用例真的锁住了这个缺陷。
- 真实故障复验：本段多次出现上游 `ECONNRESET`，日志 `LLM proxy upstream error: ECONNRESET` 之后队列**继续推进**并返回 502，不再永久 hang。

### 2.2 模型把街道地址写进 partner 请求（PII 红线）

rec2d 的 consent 卡原文含 `Little Oven Pizza to 12 Harbor Rd, Marrow Point, today 12:00`。
原 `partner_rules` 只禁 names / emails / phone numbers / booking codes，**没禁 address**。
官方 SKILL.md 该条原文同样未列 address，所以这是规范侧的空隙，不是我们抄漏。

**第一次修法踩坑并推过红灯，如实记录**：直接改共享 `commondefs.partner_rules`（`3b88cc8`），
build 报两条 WARNING（`partner_rules` 偏离 `templates/network.hocon`；instructions 5163 字符超 5000 预算），
`testNetworkIsValid` 失败——该用例逐字断言模板原文。

**改正 `c8c0731`**：共享 `partner_rules` **逐字还原模板**；禁地址规则改写进本站「How to work」两行：

```
- For rooms or trips, give the neighbors from website_get_restaurant_state; you have no partner to ask.
- A courier request carries only the drop zone, parcel size and item count, never the visitor's name, phone or street address.
```

（同时压缩原邻居指引行以抵字数。）新增用例 `testPartnerRulesForbidVisitorDetails` 锁这两句。

结果：instructions **4977 字符**、**零 WARNING**、披萨 **43/43**。
收紧后实测生效，rec2f 的 consent 卡请求原文为：

> Dispatch DEMO-1796097335528, quote Q-16fd9824…: North town, Small bag, 2 items, fee $4.50.

无姓名、无电话、无街道地址。

**由此确立的红线**：`commondefs.partner_rules` 必须与 `templates/network.hocon` 逐字一致；
站点自定义规则只能写进本站「How to work」；instructions ≤ 5000 字符。

---

## 3. 四段屏录

全部为**原始录像、未剪辑**。Playwright `recordVideo` 直出 webm，一个 page 一个文件；
所以"写窗口"和"掐网"两段各有主页面 + 弹窗两个文件，这是浏览器结构决定的，不是剪出来的。

文件在 `docs/m2-acceptance/`，合计 **79.53 MB**。

| 段 | 文件 | 时长 | 体积 | 画面核验 |
| --- | --- | --- | --- | --- |
| 1 · consent 卡 | `seg1-consent.webm` | 23.20s | 2.62 MB | 已抽帧；收紧 PII 后重录 |
| 2 · 写窗口 · 主页面 | `seg2-write-window-chat.webm` | 3:31.80 | 32.26 MB | 已抽帧逐字核验通过 |
| 2 · 写窗口 · 弹窗 | `seg2-write-window-popup.webm` | 5.04s | 0.58 MB | 已抽帧逐字核验通过 |
| 3 · 收据验签 | `seg3-receipt-verify.webm` | 11.60s | 1.64 MB | 已抽帧核验（当时 3 verified of 7） |
| 4 · 掐网 · 主页面 | `seg4-cut-network-chat.webm` | 4:20.24 | 40.25 MB | **末帧冻结，见下** |
| 4 · 掐网 · 弹窗 | `seg4-cut-network-popup.webm` | 1:02.84 | 2.18 MB | **末帧冻结，见下** |

### 3.1 第二段：写窗口确认（合格）

工单落库 **`J-089bc699-f38b-42fb-b413-c3d63a4fa253`**，`status=assigned`、`feeCents=450`、
`etaMinutes=18`、`kid=e9tenikxahzfu45m`。

抽帧读到的弹窗字段：North town / Small bag 2 items / $4.50 / 18 min / quote held until 04:12:58 /
In the parcel 2 items / Their order number `DEMO-1796097335528`；三个 PII 字段由**人在弹窗里手填**
（Sam Lee / 555-0170 / 12 Harbor Rd），不经 agent 通道。
主页面末帧：consent 卡无 PII → Opened Conveyor Courier → Your delivery is booked 表，real LLM `glm-5.3-flash`。

**更正一条旧结论**：先前记的"新工单 `pizzaOrderRef` / `itemSummary` 为空"**不是代码缺陷**。
本轮两项都正常落值（`DEMO-1796097335528` / `2 items`），此前为空是模型当轮没传参。
另记一个易错点：`/api/jobs` 的金额字段名是 **`feeCents`**，不是 `amountCents`（用错名会探到 null）。

### 3.2 第三段：收据验签（合格，且已复核到最新）

该段**零模型调用**（页面本地 WebCrypto），可任意次数重录。录像时为 3 verified of 7。
新增第二段的签名工单后，本段收口时实读对账页：

```
4 verified of 8 · 4 not signed · 0 not matching · 0 with an unpublished key
```

`/api/jobs` 实读 8 张，4 张 `kid=e9tenikxahzfu45m`（已签），4 张 `kid` 为空（未签）。
录像与当前计数差一张，属录像后新增，**不是验签失败**；`0 not matching` / `0 unpublished key` 是关键判据。

### 3.3 第四段：掐网 unknown（**部分缺口，如实标注**）

**状态机本身已实证到达 unknown**。rec11 与 rec13 两轮的 DOM 均已核验，主页面诚实报告了 unknown，
原文含「…since that could double-book the run… Check the courier's own jobs page… nothing was charged」。

**但两个 webm 都没拍到 unknown 面板**：
- 弹窗末帧停在 `Confirming with the desk / Check 4 of 5`（50/54/58/62s 多点抽帧一致）。
- 主页面末帧停在 consent 卡区域，没滚到最终 unknown 报告。

**冻结真因（多次抽帧证实，不是猜测）**：Chrome 对**被遮挡 / 后台的页面停止产帧**，
Playwright 录像随之冻结。而 `finishUnknown` resolve 后 runtime **约 1 秒内关闭弹窗**，
unknown 面板的可见窗口极短，正好落在停止产帧的区间里。

已试过并证明不足的手段：`bringToFront()` 单独无效；提交前置前会节流主页面、反而拖过 90 秒预算；
定时 screenshot 泵（160 张）仍未捕到 unknown。

**共尝试 rec4 → rec17 十余轮**，每轮都定位到具体原因，不是盲试。主要死路：

1. **人工往返吃光预算**：runtime 单轮 90 秒 deadline **含人在弹窗上的时间**，每次 30–80 秒的手动掐网必然超时。
2. **接单口与 LLM 反代同进程**：掐 8086 会连带掐死模型。解法是**另起 8087 专供 LLM**，披萨 `#ns-router` 指向 `http://127.0.0.1:8087/llm-proxy`，此后掐 8086 只断写链路。
3. **掐网不能早于写窗口打开**：`DispatchWindow.start()` 先 `await desk.checkDispatch(args)`，desk 不可达就直接 refusal、**表单根本不显示**。掐网必须落在"表单已显示且已填、尚未提交"之间。
4. **VM 沙箱限制**：`browser_run_code_unsafe` 内 `process` / `require` 均 undefined，`await import('node:fs')` 报 `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING` → 文件信号方案不可行。改用本地 HTTP 信号（PowerShell `HttpListener` 监听 8088，页面内 `fetch(..., {mode:'no-cors'})` 发信号）可行且已验证；`ctx.request.get(...)` 会 aborted，只有页面内 no-cors fetch 稳。
5. **等待判据两次写错**：用 `/Q-[0-9a-f]{8}/` 等报价号会栽——模型有时不把报价号写进回复。**改用 `/\$4\.50/` 才稳**（rec2e、rec15 两次实证）。

**当前交付口径（降级，待用户裁定）**：第四段以「主页面 unknown 报告（DOM 已核验）+ 弹窗确认中过程 + 段 1 已入库静态截图 `docs/m2-unknown-unknown.png`」共同留证，
**视频本身未拍到 unknown 面板这一事实不作掩饰**。用户原话要求四段原始屏录且不剪辑，此项是否接受降级**尚未表态**。

### 3.4 本段发现、尚未修的模型保真度问题（12-01 审查后只剩一条）

- rec14 模型**编造报价号 `Q-CC-88215`**（非真实 `Q-<uuid>` 格式），该轮已判污染、素材作废。

**原第二条已撤回**（12-01 主 agent 审查 F-03）：rec11 里模型把 `555-0170` 说成"desk 的电话"**是对的**。
`555-0170` 是跑腿站自己公示的联系电话，写在披萨站 `index.html` 的邻居链接里
（`<a href="http://localhost:8085/">Conveyor Courier</a> (555-0170)`），不是访客电话。
原判"话术错误"属误判，此处更正并撤回，不再计入问题清单。

---

## 4. 本段实测调用量

遍历 `courier-site/.local/*.log`，数 `LLM proxy … POST <n>B -> bigmodel` 行：

| 日志 | 上游调用 | 200 | upstream error | 请求字节 |
| --- | --- | --- | --- | --- |
| `desk-m2acc.log` | 51 | 50 | 1 | 829,963 |
| `desk-rec.log` | 13 | 13 | 0 | 187,633 |
| `desk-rec2.log` | 42 | 41 | 1 | 634,038 |
| `llm-8087.log` | 149 | 149 | 0 | 2,378,751 |
| **合计** | **255** | **253** | **2** | **4,030,385** |

**缺口必须说清**：`Start-Process -RedirectStandardOutput` 会**截断**同名日志。
8087 在 rec5 / rec6 / rec7 期间的调用历史已被后续重启覆盖丢失，
**真实总量高于 255，且现已不可测**。上表是可证据的下限，不是全量。

字节数只证明"发了多少次、发了多大"，**不能折算 token 或金额**；真实消耗以智谱控制台账单为准。

---

## 5. 复核命令

```powershell
# 两站构建产物一致性（应均输出 OK: these files are up to date）
cd D:\Conveyor\pizza-site
node D:\OpenAgenticWeb\skills\agentify-website\scripts\build_network.mjs little_oven_pizza.hocon --manifest agent-manifest.json --check
cd D:\Conveyor\courier-site
node D:\OpenAgenticWeb\skills\agentify-website\scripts\build_network.mjs courier_dispatch.hocon --manifest agent-manifest.json --check

# 全量测试（披萨 43、跑腿 82，fail 均为 0）
cd D:\Conveyor\pizza-site  ; node --test "tests/*.test.mjs"
cd D:\Conveyor\courier-site ; node --test "tests/*.test.mjs"

# 共享文件逐字节一致 + 部署预检
cd D:\Conveyor
node sync-shared.mjs --check
node tools\deploy-origins.mjs --check

# 签名与工单（需 desk 在 8086）
Invoke-WebRequest http://127.0.0.1:8086/api/pubkey -UseBasicParsing | % Content
Invoke-WebRequest "http://127.0.0.1:8086/api/jobs?limit=30" -UseBasicParsing | % Content

# 屏录时长与体积
& "C:\Users\lenovo\AppData\Local\ms-playwright\ffmpeg-1013\ffmpeg-win64.exe" -i docs\m2-acceptance\seg2-write-window-chat.webm
```

本地起服务（两站必须**不同 host 名**，否则同源）：

```powershell
$skill = "D:\OpenAgenticWeb\skills\agentify-website"
node "$skill\scripts\serve_site.mjs" D:\Conveyor\pizza-site   --port 8084 --open-as 127.0.0.1
node "$skill\scripts\serve_site.mjs" D:\Conveyor\courier-site --port 8085 --open-as localhost
node D:\Conveyor\courier-site\worker\local-server.mjs --port 8086
```

desk 启动前须把 `.env` 的键赋给 `$env:`。
录像期间 `LLM_PROXY_MIN_GAP_MS` 设 **3000**（默认 8000 会拖爆 90 秒单轮预算）；
**日常演练仍应保持 8000**，密度限流结论见 `usage-log.md` §1。

---

## 6. 未收口（不做掩饰）

1. **第四段 unknown 面板未入帧**，降级交付是否接受**用户未表态**（§3.3）。
   → 12-01 用户已裁定：**临时收口**（DOM 核验 + 静态补证），补录挪到段 3 第 0 步 d，**M5 剧本成稿前必成**。
2. ~~两站 manifest 的 `llm_router` 仍指 Otari~~ → **已改**，段 3 第 0 步 a / `9a2fbca`：
   `base_url` 指本地 dev 反代（上线换 Pages Function 网关）、`publisher_funded: true`、
   `byok_router` 指书生直连端点，两 URL 不同，两站各加一条用例断言非 Otari。
3. `docs/stage1-checklist.md` 前置 B 的"两端点"表述未按 Discussions #54 改为单端点。
4. `tools/deploy-origins.mjs` 未覆盖 `wrangler.toml` 的 `database_id`（真实 D1 id 已存在可填）；`wrangler.toml` 仍是占位。
5. `deploy.json` 三个 origin 键仍占位；`routers.publisher_base_url` 亦占位（网关放同项目还是独立项目未选定）。
6. 顶层 README 与两站 README 的本地口径未随 M3 更新（守卫 DOCS 组：根 2 处、courier 6 处、pizza **3** 处——原写 5 有误，pizza 的 Otari 段已在 0a 改掉）。
7. ~~`.local/cf-dryrun/raw-m3-*.txt` 未复制进 `docs/` 提交~~ → **已复制**（段 3 第 0 步 f）：
   六个文件 `docs/raw-m3-{d1-remote,health,pages,probe-deploy,reach,sse}.txt`，
   其中 dashboard URL 里的 Cloudflare account id 已替换为 `<cf-account-id-redacted>`。
8. Stage 1 §6 第 7 条的 invalid network 与 composition cycle 两个子情况仍无证据。
9. ~~8087 这个"LLM 专用第二实例"是临时引入的，是否保留进正式文档口径未定~~ → **已定为正式录制口径**（段 3 第 0 步 f）：
   `local-server.mjs` 新增 `--llm-only` 旗标，desk 端点一律 404，用例覆盖；见 `docs/evidence-rules.md`。
   它仍**不是生产结构**——生产只有一个 Pages Function。
10. 官方清单 PR 与 Devpost 草稿未开始（用户定在上线当天）。

## 7. 环境插曲（影响证据完整性，记录备查）

本机 LAPTOP-TKPLGKPV 中途两次离线。`rec7` 那步结果无法核实，**未在任何其他机器重放**。
恢复后只读核对：四端口全停（进程随机器重启消失）；`rec7` 唯一 webm 127.3 MB 但 **Duration N/A**（context 未 close，未收尾，**不可用**）；
git HEAD `c8c0731`、工作区干净。随后按官方 SKILL.md 重读全文再重启四服务。

**由此得到的录像硬规则**：`await ctx.close()` 之后才能 `await video.path()`；
未 close 的 context 其 webm 为 0 KB 或 Duration N/A，一律不可用。