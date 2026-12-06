# M5 录屏手册 · 录前必读

给**人**照着录（约半天），**全部走线上 URL**，不碰本地端口。
每个镜头写清：入口页面、要说的那句话、画面上应出现什么、时长预算、失败时的重试说法。

线上入口（生产别名，录屏全程用这两个，不要用 hash 预览域）：

- **披萨站（调用方）**：https://conveyor-pizza.pages.dev
- **跑腿站（被调方）**：https://conveyor-courier.pages.dev

模型默认 **flash**（`glm-5.3-flash`，站方付费、无需 key）。
**最终结论（2026-12-04，HEAD `7503f2e` 线上实测）**：默认 flash 路径**已验证可用**——
用最终版捕获脚本在线上完整跑通：询价 → 90 秒预算等待 → 派单，`POST /api/dispatch => 201`，
工单字段、jobs 页可见、收据独立验签四项验收全过。**录屏按 flash 默认档进行，无需切模型**。

降级预案（**仅当**录屏中模型链路出现 flash 行为缺陷——如反复触发 `render_cruse: Invalid info component`、
工具调用停滞或派单不落地——才启用）：临时切 **`glm-4-plus`**。操作步骤：
**只修改 `deploy/courier/wrangler.toml`** 的 `UPSTREAM_MODEL = "glm-4-plus"`，
**然后重新部署**（`npx --yes wrangler@4 pages deploy --cwd deploy/courier --project-name conveyor-courier --branch main`），
**不要直接改 Cloudflare 控制台的生产环境变量**（会让仓库与线上漂移）。
跑通后切回 flash（同一文件改回 `glm-5.3-flash` 再重新部署）。
两轮消耗都记 `docs/usage-log.md`。

> **消息与预算（录屏全程遵守）**：每条消息（每个回合）只能联系跑腿站**一次**——运行期对同一伙伴每 90 秒组合限一次调用。
> **询价（镜头 ②/③）与派单（镜头 ④）必须分两条消息发**，不能在同一句里既询价又派单，否则第二次调用会被预算拒绝。
> 两条消息之间若间隔不足 90 秒，派单消息会被拒（"the network was already consulted for this query"），**等满 90 秒再发下一条**。
>
> **"Authorize this fee" 确认框由人点**：派单链路中披萨站的 `Authorize this fee` 助手审查确认框，**由人亲手点击确认**，
> 不经模型、不自动通过；录屏时要拍到人点确认的动作。

---

## 0. 制前检查（开录前逐项过，全部通过才动手）

| # | 检查项 | 通过标准 | 不过怎么办 |
| --- | --- | --- | --- |
| 1 | uptime-probe | `node tools/uptime-probe.mjs --base pizza=https://conveyor-pizza.pages.dev --base courier=https://conveyor-courier.pages.dev` 全 `ok`，`failed: 0` | 任一 FAIL 先修线上再录，不带着坏站开录 |
| 2 | gateway-probe | `node tools/gateway-probe.mjs` 全 `ok`，`0 failing check(s)` | 网关不通则模型链路不可用，先修 |
| 3 | usage-log 余量 | 读 `docs/usage-log.md`，对照通用包 1.8M tokens 与每次往返约 4~6K，按"每镜头 5~10 轮 NG"预留 | 余量不足先停，别录到一半断档 |
| 4 | demo 厨房营业时段 | **21:00 前**开录（跑腿 desk 10:00–22:00 接单） | 过了 21:00 等次日，或改话术为「as soon as possible」 |
| 5 | 窗口分辨率与缩放 | 浏览器窗口 **1920×1080**、缩放 **100%** | 缩放非 100% 会让收据验签等小字难辨，也影响 Devpost 截图尺寸 |
| 6 | 隐藏书签栏与无关标签页 | 书签栏隐藏；关掉与本项目无关的标签页 | 截图里不得出现账号头像、书签栏等浏览器个人信息 |
| 7 | 模型档位 | 确认披萨站 ⚙ AI model settings 首行为 "paid for by this site, no key needed" | 若要求填 key，说明 publisher_funded 未生效，先查网关再录 |

> 镜头 ④（写窗口）与 ⑦（掐网）对时机敏感，**这两个镜头单独重录即可**，不必整段重来。

---

## 镜头 ① · 披萨站下单

- **入口页面**：https://conveyor-pizza.pages.dev ，直接进 `#assistant`（Ask us）。
- **要说的那句话**（一句话一回合，别拆）：
  > "place the demo delivery order now: customer Sam Lee, delivery to 12 Ropewalk, Marrow Point, one Margherita."
- **画面上应出现**：助手确认落单，回一句订单已下的话，带订单号（`DEMO-…` 开头）。
- **时长预算**：30–45 秒。
- **失败重试说法**：若助手反问姓名/地址，**这正是 schema 必填 customerName / address 的正常行为**，
  再发一句同样的话术补全占位值即可，不算失败。**必须下 delivery 单并给地址**——下成 pickup 会被正确拒绝
  （派单要求 delivery 与地址，pickup 单没有可派送的地址），不算失败、重下即可。若模型报错或跑偏，
  **New chat** 重来（模型会复述上轮失败结论）。

## 镜头 ② · consent 卡

- **入口页面**：同上，仍在披萨站 `#assistant`。紧接镜头 ① 或在其后再问一句派送。
- **要说的那句话**：
  > "ask the courier for a delivery quote for this order."
- **画面上应出现**：**consent 卡先出现**，指名跑腿 host（`conveyor-courier.pages.dev`）与请求前 140 字符；
  点 **allow** 后才发请求。卡片文案与 `link_labels` 一致。
- **时长预算**：20–40 秒。
- **失败重试说法**：若卡片未出现或直接发请求，重发同一句；若卡片文案对不上，检查披萨 manifest 的 `allowed_peers` 是否为线上域名。

## 镜头 ③ · 只读报价

- **入口页面**：同上，披萨站 `#assistant`。点 allow 后自动进入。
- **要说的那句话**：无需新输入，观察 allow 后的报价结果即可。
- **画面上应出现**：助手给出**只读报价**——drop zone、parcel size、item count、fee（如 `$4.50`）、ETA。
  数字来自跑腿站的 `website_request_quote`（注册本地 site action），不是模型编的。
- **时长预算**：20–40 秒。
- **失败重试说法**：等待判据用**金额**（如 `$4.50`），**不要用报价号正则**——模型常不把报价号写进回复。
  没等到就再问一句 "what was the quote?"。

## 镜头 ④ · 跑腿站自己 origin 的写窗口（**最敏感，≤30 秒**）

- **入口页面**：consent 通过后，跑腿站的**写窗口**会在**跑腿站自己的 origin**
  （`https://conveyor-courier.pages.dev`，不是披萨页内的弹窗）打开。**若未自动弹出，兜底是在披萨站的
  action-window 里点 **Open** 按钮打开**——不要手动另开跑腿站页面去触发派单。
- **要说的那句话**（打开 → 填三字段 → 提交，一气呵成）：
  > "open the dispatch window, fill the three fields, and submit."
- **画面上应出现**：写窗口表单，**三个 PII 字段由人在弹窗里手填**（如 Sam Lee / 555-0142 / 12 Ropewalk），
  不经 agent 通道；提交后落工单，显示 `Your delivery is booked`。
- **时长预算**：**≤30 秒**（runtime 单轮 90 秒预算含人在弹窗上的时间，手动久了会超时）。
- **失败重试说法**：**超时或表单没提交成功，第二轮只说一句**：
  > "send the dispatch request again."
  不要换措辞、不要补充解释，模型会按上一轮的上下文重发。

## 镜头 ⑤ · 回披萨站看收据 verified

- **入口页面**：回到 https://conveyor-pizza.pages.dev ，滚到 `#receipts`（Delivery receipts）。
- **要说的那句话**：无需输入，点 **Check the receipts again** 刷新。
- **画面上应出现**：刚才落单的工单收据显示 **verified**（页面本地 WebCrypto 验签，**不烧模型额度**，可任意次数重录）。
- **时长预算**：15–30 秒。
- **失败重试说法**：若显示 not signed / not matching，点刷新再等几秒；连续两次不对，回镜头 ④ 确认工单是否真的落库。

## 镜头 ⑥ · 对账页

- **入口页面**：仍在披萨站 `#receipts`（或跑腿站 `#receipts`，两站都有同一对账账本，逐字节一致的共享组件）。
- **要说的那句话**：无需输入，观察账本。
- **画面上应出现**：对账账本列出已签收据，`verified` / `not signed` 分列；
  **收据与页面均无 PII**（只有 quoteId / orderRef / dropZone / parcelSize / itemCount / feeCents）。
- **时长预算**：15–30 秒。
- **失败重试说法**：账本为空就回镜头 ④ 补一单；账本有但全 not signed，检查跑腿 desk 的签名 key 是否发布。

## 镜头 ⑦ · 掐网 unknown

- **入口页面**：**披萨站 `#assistant`**（**不是跑腿站**：`confirm_dispatch` 是 bridge 专用工具，网关从不下发到
  跑腿站页面，跑腿站 `#assistant` 物理上无法打开写窗口——实证见 `docs/raw-m5-seg7-diag3.txt`，其网关下发
  工具表仅 5 项、无 `confirm_dispatch`）。正确拓扑：**披萨站 `#assistant` → partner 调用 `courier_dispatch` →
  跑腿站 bridge `confirm_dispatch` → 写窗口 popup**。
- **要说的那句话**：
  > "place the dispatch request."
- **画面上应出现**：**掐断跑腿 desk 的网络后**，页面**诚实报告 unknown**——不编造、不假装成功，
  说明可能是网络问题、建议去跑腿站自己的 jobs 页核对、且未扣费。
  **unknown 面板入帧 ≥2 秒**。
- **8.1 补录口径（已做，2026-12-05，HEAD 80477ef）**：M2 的末帧冻结（Chrome 对被遮挡页面停产帧）
  **只影响有头录制**——headless 判真伪成功：写窗口 `POST /api/dispatch/check` 200 → 提交后写与 5 次读回
  全被掐（6×ERR_FAILED）→ 45 秒读回耗尽 → unknown 终态面板渲染，**源码零改动、未加开发旗标**。
  8.1 的 headless 静帧与原始证据（`docs/m5-seg7-panel-80477ef-{1,2,3}.png`、
  `docs/m5-seg7-report-80477ef.png`、`docs/raw-m5-seg7-live.txt`，探针 `tools/m5-seg7-probe.mjs`）
  **只作为历史工程证据保留，不用作参赛视频画面**。
  **参赛视频的全部镜头一律从线上站重新录制**（2026-12-06 起口径，见 `docs/devpost-rules-excerpt.md` §11）：
  镜头⑦用 `tools/m5-seg7-rec.mjs --auto`，镜头①~⑥用 `tools/m5-shots-rec.mjs --auto`，
  均为无头 1920×1080、真实时钟、营业时段内、全自动无人值守。
  **三帧口径**：三张 panel 截图为同一静态终态面板的连续拍摄（MD5 相同：
  `7626e093020893a0ecbcd122c2869346`），**入帧 ≥2 秒的判据以 `raw-m5-seg7-live.txt` 时间戳为准**
  （panel 渲染 `00:40:50.140` → 第三帧 `00:40:53.423`，跨 **3.283 秒**），不以图片差异为准。
  **面板文案口径**：panel DOM 与 `docs/m2-unknown.md` §6.3 演练 C unknown 终态面板**逐字一致**
  （rec11 在 `m2-acceptance.md` §3.3 的引用措辞是"double-book the run / nothing was charged"，
  属主页面报告口径，与新 panel DOM 不同，勿混用）。
- **时长预算**：30–60 秒。
- **失败重试说法**：若仍停在 "Confirming with the desk" 或未到 unknown，重掐重录，保证掐网时机正确；
  掐网必须落在"表单已显示且已填、尚未提交"之间，早于写窗口打开会直接 refusal、表单不显示。
  headless 重跑注意：flash 模型派单阶段可能需 1–2 次提醒才调 `courier_dispatch`（探针内置三轮驱动 +
  递进提醒，见 `tools/m5-seg7-probe.mjs`）。

---

## 录完自检（交片前）

1. 七个镜头齐全，时长总长 **<2 分钟**（与 `docs/m5-script.md` 时间码对得上）。
2. 镜头 ④ 写窗口提交后，跑腿站 `#jobs` 可见工单；披萨站 `#receipts` 收据 **verified**。
3. 镜头 ⑦ unknown 面板**入帧 ≥2 秒**，DOM 文本与 rec11 一致。
4. 画面里**无第三方商标、无未授权音乐/素材**；无浏览器个人信息（账号头像、书签栏）。
5. 若中途按降级预案切过 `glm-4-plus`：确认是通过**修改 `deploy/courier/wrangler.toml` 后重新部署**完成的、
   未直接改控制台变量，两轮消耗已记 `docs/usage-log.md`，并已切回 flash 重新部署。

**哪一步不稳就改本手册或剧本，不带着问题交片。**
