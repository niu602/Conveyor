# M5 录屏 · 彩排检查清单

> 备料文档，建于 2026-12-04，HEAD `6272459`。供正式录屏前彩排使用：
> 每个镜头过一遍「入口 → 话术 → 画面判据 → 时长预算 → 失败重试」，全过才开录。
> 口径与 `docs/m5-recording-runbook.md`、`docs/m5-script.md` 一致：默认 flash、
> 询价与派单分两条消息、每条消息只联系跑腿站一次、"Authorize this fee" 由人点。

## 全局前提（开录前逐项确认）

- [ ] 制前检查 7 项全过（uptime-probe / gateway-probe / 余量 / 营业时段 / 1920×1080@100% / 无个人信息 / 模型档位）
- [ ] 模型档位为默认 flash（`glm-5.3-flash`，站方付费无需 key），未按降级预案切模型
- [ ] 若切过模型：确认是**修改 `deploy/courier/wrangler.toml` 后重新部署**，未直接改控制台变量，且已切回 flash
- [ ] 浏览器无书签栏、无账号头像等个人信息；无第三方商标/未授权素材入画
- [ ] 截图包目录 `docs/m5-screens/` 已按 `docs/m5-screenshot-package.md` 建好

## 镜头 ① · 披萨站下单

- [ ] **入口**：https://conveyor-pizza.pages.dev ，进 `#assistant`
- [ ] **话术**："place the demo delivery order now: customer Sam Lee, delivery to 12 Ropewalk, Marrow Point, one Margherita."（一句话一回合）
- [ ] **画面判据**：助手确认落单，回带订单号（`DEMO-…`）的话
- [ ] **时长预算**：30–45 秒
- [ ] **失败重试**：助手反问姓名/地址是 schema 必填的正常行为，重发同句补全即可；**必须下 delivery 单并给地址**，pickup 会被正确拒绝（重下即可）；跑偏则 New chat 重来

## 镜头 ② · consent 卡

- [ ] **入口**：披萨站 `#assistant`，紧接镜头 ①
- [ ] **话术**："ask the courier for a delivery quote for this order."
- [ ] **画面判据**：consent 卡**先出现**，指名 `conveyor-courier.pages.dev` 与请求前 140 字符；**拍到人点 allow**
- [ ] **时长预算**：20–40 秒
- [ ] **失败重试**：卡片未出现或直接发请求，重发同句；文案对不上查披萨 manifest 的 `allowed_peers`

## 镜头 ③ · 只读报价

- [ ] **入口**：点 allow 后自动进入，无需新输入
- [ ] **话术**：无需新输入（与镜头 ② 是**同一条消息**的延续，不另发派单）
- [ ] **画面判据**：只读报价——zone / parcel size / item count / fee（如 `$4.50`）/ ETA，数字来自工具
- [ ] **时长预算**：20–40 秒
- [ ] **失败重试**：等待判据用**金额**不用报价号正则；没等到再问 "what was the quote?"

## 镜头 ④ · 跑腿站写窗口（最敏感，≤30 秒）

- [ ] **入口**：consent 通过后写窗口在**跑腿站自己的 origin** 打开；未弹出时**在披萨站的 action-window 点 Open**，不手动另开跑腿站页面
- [ ] **话术**："open the dispatch window, fill the three fields, and submit."（**与镜头 ② 分两条消息**，间隔不足 90 秒会被预算拒绝，等满再发）
- [ ] **画面判据**：写窗口表单，**三个 PII 字段由人亲手填**（Sam Lee / 555-0142 / 12 Ropewalk），提交后 `Your delivery is booked`；拍到人填与提交动作
- [ ] **时长预算**：≤30 秒（90 秒单轮预算含人在弹窗上的时间）
- [ ] **失败重试**：超时/未提交成功，第二轮只说一句 "send the dispatch request again."，不换措辞

## 镜头 ⑤ · 回披萨站看收据 verified

- [ ] **入口**：披萨站 `#receipts`
- [ ] **话术**：无需输入，点 **Check the receipts again** 刷新
- [ ] **画面判据**：刚落单工单收据显示 **verified**（本地 WebCrypto 验签，不烧额度，可任意重录）
- [ ] **时长预算**：15–30 秒
- [ ] **失败重试**：not signed / not matching 先刷新再等；连续两次不对回镜头 ④ 确认工单落库

## 镜头 ⑥ · 对账页

- [ ] **入口**：披萨站（或跑腿站）`#receipts`，同一共享账本
- [ ] **话术**：无需输入，观察账本
- [ ] **画面判据**：账本列出已签收据，verified / not signed 分列；收据与页面**无 PII**
- [ ] **时长预算**：15–30 秒
- [ ] **失败重试**：账本为空回镜头 ④ 补一单；全 not signed 检查签名 key 是否发布

## 镜头 ⑦ · 掐网 unknown

- [ ] **入口**：**披萨站 `#assistant`**（跑腿站 `#assistant` 无法触发写窗口：`confirm_dispatch` 仅 bridge 注册、
  网关不下发；须走 披萨站 → `courier_dispatch` → bridge → 写窗口 popup 拓扑，实证见 `docs/raw-m5-seg7-diag3.txt`）
- [ ] **话术**："place the dispatch request."（触发一次会走写链路的请求，掐网时机落在表单已显示且已填、尚未提交之间）
- [ ] **画面判据**：掐断跑腿 desk 网络后页面**诚实报告 unknown**——不编造、不假装成功、未扣费；**unknown 面板入帧 ≥2 秒**
- [ ] **时长预算**：30–60 秒
- [ ] **失败重试**：停在 "Confirming with the desk" 或未到 unknown，**重掐重录**；掐网早于写窗口打开会直接 refusal、表单不显示
- [x] **前置确认**：末帧冻结问题的补录口径（8.1）**已完成（2026-12-05，HEAD 80477ef）**——headless 判真伪成功，
  末帧冻结只影响有头录制，直接用 headless 素材补录，源码零改动、未加开发旗标。证据：
  `docs/m5-seg7-panel-80477ef-{1,2,3}.png`（面板入帧 ≥2 秒，panel DOM 与 `docs/m2-unknown.md`
  §6.3 演练 C unknown 终态面板逐字一致）、`docs/m5-seg7-report-80477ef.png`、
  原始证据 `docs/raw-m5-seg7-live.txt`

## 录完自检（交片前）

- [ ] 七镜头齐全，总长 <2 分钟，与 `docs/m5-script.md` 时间码对得上
- [ ] 镜头 ④ 后跑腿站 `#jobs` 可见工单；披萨站 `#receipts` 收据 verified
- [ ] 镜头 ⑦ unknown 面板入帧 ≥2 秒
- [ ] 无第三方商标、无未授权素材、无浏览器个人信息
- [ ] 中途若切过模型：切换方式合规（wrangler.toml + 重新部署）、消耗已记 `docs/usage-log.md`、已切回 flash
