# Usage log — 模型通道与额度

四栏制：**日期与场景 / 通道与档位 / 实测事实（证据出处）/ 对额度与排期的影响**。
（栏位口径可按需要调整；本文件只记可复核的事实，不记推测的账单数字。）

**计量口径先说清**：反代日志记的是**请求字节数**，不是 token 数，更不是金额。
下面的字节数只能证明"发了多少次、发了多大"，**不能据此折算扣费**。真实消耗以智谱控制台账单为准。
日志按设计不记 key 值，只记 `key: server` / `key: visitor`。

---

## 1. 已发生的事实

| 日期与场景 | 通道与档位 | 实测事实（证据出处） | 对额度与排期的影响 |
| --- | --- | --- | --- |
| 2026-11-28 · 1305 限流定性 | 智谱免费档（`glm-4.7-flash` 等），经本地反代 | 三组对照推翻两个直觉：**不是体积**——858B 成功 / 1968B 失败 / 3818B 成功 / 6038B 成功，真实 11–18KB 大量成功；**不单纯是并发**——加串行队列错开后仍被拒；**是连发过密**——加 8 秒最小间隔后连续 6 次全 200。详见 `m2-unknown.md` §9.3 | 免费档的闸门是**请求密度**，与请求体积无关。反代据此落 `MIN_GAP_MS`（env `LLM_PROXY_MIN_GAP_MS`，默认 8000），性质是节奏控制，不是重试。此结论已入 `m2-unknown.md`，不需再重复试错烧额度 |
| 2026-11-28 · 套 B 首链路 + 模型选型 | **`glm-4-plus`（付费档）**，server key 经反代 | `docs/raw-m2-route-b-proxy.txt`：上游 **8 次**请求，**6×200**、1×429（219ms）、1×500（34612ms）；请求体合计 **120,351 B** | 付费档已实际发生计费调用。选型硬门槛同批确立：四层快检全过 ≠ 能跑两跳工具编排；`glm-4-flash` / `glm-4-air` 不合格，`glm-4-plus` 合格（`m2-unknown.md` §9.5） |
| 2026-11-28 · B（absent）/ C（unknown）故障注入演练 | **`glm-4-plus`（付费档）**，server key 经反代 | `docs/raw-m2-drill-absent.txt`：上游 **20 次**请求，**20×200**，请求体合计 **291,066 B** | 两次完整跨站演练共 20 次上游调用，即**每次演练约 10 次**。这是估算 12-8 屏录调用量的唯一实测基数 |
| 2026-11-28 · M2-③④ 签名收据与对账页 | **无模型调用** | 签名/验签全部走 WebCrypto，页面本地完成；`docs/raw-m2-receipt-sign.txt` 为纯 HTTP 链路 | 验签段屏录**不烧额度**，可任意次数重录 |
| 2026-12-01 · 硬门槛重跑 + 第四段前置演练 | `glm-4-plus` / `glm-5.3-flash`，server key 经反代 8086 | `desk-m2acc.log` **51 次**（50×200，1 upstream error），829,963 B；`desk-rec.log` **13 次**（13×200），187,633 B；`desk-rec2.log` **42 次**（41×200，1 upstream error），634,038 B | 反代队列卡死 bug 在此暴露并修复（`df21292`）；两次 upstream error 即 `ECONNRESET`，修复后队列继续推进不再 hang |
| 2026-12-01 · 四段屏录（rec1b–rec17） | 同上，经 **LLM 专用实例 8087** | `llm-8087.log` **149 次**（149×200，0 error），2,378,751 B | 为把写链路与模型链路解耦，另起 8087 专供 LLM，掐 8086 只断写链路。第四段共试十余轮，是调用量的主要来源 |
| 2026-12-01 · 段 3 第 0 步 e：flash 硬门槛补跑（rec18–rec20） | `glm-5.3-flash`，server key 经 **8087** | `llm-rec18-1201-2128.log` **57 次**（57×200，0 error） | 补跑抓到 `POST /api/dispatch => 201`，工单 `J-88e22f18-…`；期间多轮撞 90 秒单轮预算作废，调用量含这些废轮 |
| 2026-12-01 · 段 3 步骤 1–5：两站上线 + 线上网关自检与跨站演练 | **`glm-5.3-flash`，经生产网关 `https://conveyor-courier.pages.dev/llm-gateway`**（不再经本地反代） | D1 `gateway_usage` 当日实测：**TOTAL calls=35 / refusals=2**；两个访客桶 `f660de1f35ae27da` 31/0（真浏览器）、`7ab5297169c87938` 4/2（`tools/gateway-probe.mjs`，2 次拒绝是故意送的坏模型名与越权路径）。原始输出 `raw-m3-gateway-live-final.txt`、`raw-m3-deploy.txt` | **计量口径从此改变**：线上不再数反代日志字节，改数 D1 计数行（calls / refusals 分列，拒绝不吃配额）。当日 35 次里 31 次来自一轮未完成的跨站演练——模型在 `render_cruse` 上报 `Invalid info component` 后改走聊天表单要 PII，废轮见 `raw-m3-deploy.txt` §5 |
| 2026-12-02 · 主 agent CORS 探测（无跨站演练、无模型调用） | **经生产网关 `https://conveyor-courier.pages.dev/llm-gateway`** | D1 `gateway_usage` 当日实测：**TOTAL calls=0 / refusals=1**；该 1 次 refusal 是一次 `GET /llm-gateway/chat/completions` → 405（方法不允许）的 CORS 探测，非模型调用，不吃配额 | 无模型消耗；仅一次拒绝计数，如实记录 |
| 2026-12-04 · M3 步骤 7.1 线上派单 201 补录（方案 A 两轮，glm-4-plus 临时档） | **`glm-4-plus`，经生产网关**（courier 站 Worker 直连上游） | `docs/raw-m3-dispatch-live.txt`（f532f2d 轮）：网关 **12 次**（12×200）；`0818c6d` 提交所存 4ac7f95 轮：网关 **14 次**（14×200）。**两轮合计 26 次、26×200**。f532f2d 轮取得 `POST /api/dispatch => 201`（07:28:57Z），工单 `J-ff309eac-7de0-4c3f-bb68-b99f8e13c718`，pizzaOrderRef 非空、跑腿站 jobs 页可见、披萨站 receipts 页 verified（截图 `docs/m3-live-dispatch-f532f2d.png` / `docs/m3-jobs-page-f532f2d.png` / `docs/m3-receipts-verified-f532f2d.png`） | 方案 A 收尾：捕获成功后 `UPSTREAM_MODEL` 已切回 `glm-5.3-flash` 并重新部署（`e4136d5e` 为 glm-4-plus 轮，切回后再部署一次）；26 次调用为补录 M3 唯一验收缺口的成本，其中 4ac7f95 轮因 courier agent 未实际调工具作废 |
| 2026-12-04 · 主 agent 复核后默认档验证与修复轮（7.1 续） | 先 **`glm-5.3-flash`**（默认档），后 **`glm-4-plus`**（方案 A），均经生产网关 | 默认 flash 一轮（HEAD 7e41757，该轮脚本与测试提交为 **`0b1a180`**）：网关 **12 次**（12×200），`outcome=no-window`——披萨 agent 完成授权后不调 `courier_dispatch`，**默认档此轮不可用**。方案 A 两轮：HEAD 7cc1a3d 轮 **12 次**（12×200，`no-window`：预算窗口未过期被拒）；HEAD bdb76ca 轮 **11 次**（11×200），取得 `POST /api/dispatch => 201`（09:13:36Z），工单 `J-c66758fa-2b29-4efb-8286-d0cfdb095b4e`，验收四项全过（截图 `docs/m3-live-dispatch-bdb76ca.png` / `docs/m3-jobs-page-bdb76ca.png` / `docs/m3-receipts-verified-bdb76ca.png`） | 复核轮共 35 次调用（12+12+11，全 200）。修复链：请求文本携带分币值消除换算失败；脚本等待 90 秒 peer 预算窗口过期后再发派单消息。切回 flash 前此轮 glm-4-plus 为临时档，收尾部署后切回 |
| 2026-12-04 · 最终默认 flash 线上完整回归（HEAD **7503f2e**，最终版捕获脚本） | **`glm-5.3-flash`**（默认档），经生产网关（线上部署 `733fb9db-29fb-4f35-960c-bf37379dc599`） | 成功轮：**网关 10 次（10×200）**（`docs/raw-m3-dispatch-live.txt` 逐条可数）。取得 `POST /api/dispatch => 201`（10:22:28Z），工单 `J-7bcef323-782f-413e-836a-5f50e377d80b`（assigned/$4.50/north），派单请求体七字段全对，jobs 页可见、收据独立验签 VERIFIED（截图 `docs/m3-live-dispatch-7503f2e.png` / `docs/m3-jobs-page-7503f2e.png` / `docs/m3-receipts-verified-7503f2e.png`）。**结论：默认 flash 路径验证可用** | 本轮为 M3 收口的最终验收轮，**未触发方案 A、无 glm-4-plus 消耗**。另有一次同 HEAD 的试跑：201 已发生、工单 `J-83fe8f69-b265-4186-9459-63edfe86dbb0` 已建，但脚本写证据时崩溃（已修复，`46d612e`），该轮 raw 日志未落盘，其消耗计入当日 D1 总计数，不单列、不编造 |
| 2026-12-04 · D1 当日总计数（含上述各轮） | 经生产网关 | D1 `gateway_usage` 实查：**TOTAL calls=269 / refusals=8**（桶 `106dbe5e8f60e8af` 225/0、`e802ead69c0591fc` 27/0、`06f667c5372dcc73` 15/7、`5b381eca2dd3c819` 2/1）。refusals 为坏模型名/越权路径/CORS 探测等故意与调试流量，不吃配额 | 269 为当日全量计数；单轮细分以各轮 raw 日志与上表行为准，token 数不从字节数折算，以智谱控制台账单为准 |
| 2026-12-05 · M3 步骤 8.1 headless 判真伪（掐网 unknown，HEAD **80477ef**） | **`glm-5.3-flash`**（默认档），经生产网关（线上站点，不碰本地端口） | `tools/m5-seg7-probe.mjs` 两轮，原始证据 `docs/raw-m5-seg7-live.txt`：网关**请求 28 次，响应落盘 27×200**（1 次响应事件未捕获，疑为收尾时在飞请求，如实标注）。Round 1 `panel-on-screen`：写窗口 `POST /api/dispatch/check` 200 → 提交后写与 5 次读回全掐（6×ERR_FAILED，两轮共 12 次）→ **45 秒读回耗尽** → unknown 面板渲染。三帧口径：三张截图为同一静态终态面板连续拍摄（MD5 相同 `7626e093020893a0ecbcd122c2869346`），入帧 ≥2 秒以 `raw-m5-seg7-live.txt` 时间戳为准（panel 渲染 00:40:50.140 → 第三帧 00:40:53.423，跨 3.283 秒），不以图片差异为准；panel DOM 与 `docs/m2-unknown.md` §6.3 演练 C unknown 终态面板逐字一致（rec11 在 `m2-acceptance.md` §3.3 的引用措辞是"double-book the run / nothing was charged"，属主页面报告口径，与新面板 DOM 不同）。**Round 2 结论更正（审查 F-03）**：`raw-m5-seg7-live.txt` 与 probe-run.log 落盘的 `outcome round 2: report-missing` 是探针初版窄正则的判定；放宽后正则（`tools/m5-seg7-probe.mjs` L444/L451）已验证 `report-chat` 文本（"nothing was accepted" / "Stayed unsettled" / "No job under the dispatch number"）为诚实报告，**结论应为 report-captured**；不重跑（避免额外额度消耗）。另有诊断轮实证跑腿站页面网关不下发 `confirm_dispatch`（`docs/raw-m5-seg7-diag3.txt`） | 8.1 收口：末帧冻结只影响有头录制，补录直接用 headless 素材，**源码零改动、无开发旗标、无 glm-4-plus 消耗**；28 次为判真伪成本，其中含 flash 派单阶段开窗抖动的提醒重试消耗 |
| 2026-12-07 · M4 段 4 第 6 条：签名钥真旋转 + 第 1/8/9 条发包 | **无模型调用**（纯打包与配置操作，未触发网关） | 签名钥旋转：取线上旧钥（kid `e9tenikxahzfu45m`）→ 生成新钥（kid `a2ojpdxvnryk8cvh`）→ 旧公钥入 `deploy/courier/wrangler.toml` 的 `RECEIPT_RETIRED_PUBLIC_KEYS`、新私钥经 `wrangler pages secret put` 入生产 secret → 重新部署。线上 `/api/pubkey` 返回两代并存（新 kid 在前、旧 kid 在后），6 张旋转前旧 kid 收据全部仍判 Verified（证据 `docs/raw-m4-rotation.txt`、`docs/m4-rotation-pubkey.png`、`docs/m4-rotation-ledger.png`，脚本 `tools/m4-rotation-shot.mjs`）。发包：`@niuzisen/counter-kit@1.0.0` 以 `--access public` 发布成功（scoped 包默认走私有流程，免费个人账号须显式 `--access public`，首轮裸发 402 为预期口径、非故障）；registry 经 staged publishing 暂存窗口后 `latest` 切至 1.0.0；全新目录 `npm install @niuzisen/counter-kit` 验证可安装，mandate/idempotency/receipt 冒烟全绿。令牌从 `.local/secrets/npm-publish-token.txt` 读取使用，发包后本地 `.npmrc` 已删除、`.npmrc` 已补入 .gitignore | **模型零消耗**。旋转属配置与部署动作，两代并存截图为只读取证、未新建工单；令牌纪律按约执行，npm Access Tokens 页面的令牌删除为用户侧手动动作（本机侧文件已清） |
| 2026-12-20 · M5 镜头重录（正式 p100 与镜头⑦在 HEAD **81578f0** 下录制；彩排 p98 在 `9c9780a` 下录制） | **`glm-5.3-flash`**（默认档，页面徽标 `real LLM (glm-5.3-flash)`），经生产网关 | 彩排 `docs/raw-m5-shots-rec-9c9780a-p98.txt`：网关**请求 9 次，响应 9×200**，派单 1 次成功，工单 `J-3bd6e901-1fcc-460f-a41e-cb20fe6d78c9`。正式 `docs/raw-m5-shots-rec-81578f0-p100.txt`：网关**请求 10 次，响应 10×200**，派单阶段两次停滞、工具补发两句提醒后成功，工单 `J-57b6fe70-2dc6-4f63-94a0-821a5c742906`。镜头⑦ `docs/raw-m5-seg7-rec-81578f0.txt`：网关**请求 19 次，响应 19×200**，`ERR_FAILED` 记录 24 行，未落单。开录前 `gateway-probe` 自检的调用次数未单独统计 | 三段合计 **38 次、38×200**；当日新增工单 2 张，均来自镜头①–⑥。镜头清单见 `docs/m5-shot-list-2026-12-20.md` |

| 2027-01-01 · 免费通道换供应商 + 迁移与重部署（HEAD **990602c** 之上，提交见本行所在提交） | **`deepseek-v4.1-flash-1214`，经生产网关 `https://conveyor-courier.pages.dev/llm-gateway`**；上游由智谱 `open.bigmodel.cn`（`glm-5.3-flash`）换为书生 `discovery-api.intern-ai.org.cn/v1` | 换前实测：不带密钥的调用返回 **429**，上游正文「余额不足或无可用资源包,请充值。」（智谱错误码 1113），即站点对所有访客不可用。换后：`node tools/gateway-probe.mjs` **9 项全过、0 失败**，流式首块 +2186 ms，正文模型名 `deepseek-v4.1-flash-1214`（`docs/raw-gateway-switch-2027-01-01.txt`）；内置浏览器不带密钥实测：问营业时间回答正确，「Add one Margherita to my cart」后购物车 1 份、合计 $12.00。同批执行：D1 迁移 `0002_delivery_receipt.sql`（12-13 加入，此前未在线上执行）与 `0003_confirmed_in_window.sql`，执行后「No migrations to apply」；跑腿站部署 `37d7a8d9`（加入重试后的最终部署 `a23518b2`，正式地址自检同为 9 项全过）、披萨站部署 `71bfa74f`；`/.well-known/jwks.json` 与 `/api/pubkey` 返回相同的两把公钥。另：书生边缘节点在 5 次页面调用中 2 次返回它自己的 520 / 525，重试即成功，网关据此加入「上游 5xx 且尚未回包时重试一次」（`llm-gateway.test.mjs` 新增 3 条） | 旧密钥余额已尽，不再产生费用；新通道按书生账号额度计。浏览器端模型名不变（网络文件声明的 `alibaba/qwen3.8-flash`），由网关替换为上游模型，网络文件未改。密钥只存在 Cloudflare Secret，经标准输入写入，未进入仓库与日志。换模型后**线上派单 201 尚未用新模型重跑**，下一次线上验收须补 |
| 2027-01-02 · 免费通道线上跨站派单复核（HEAD **643ebd1**，线上部署跑腿站 `a23518b2` / 披萨站 `71bfa74f`） | **`deepseek-v4.1-flash-1214`，经生产网关，浏览器不带访客密钥** | 内置浏览器真实点击走完整链路：下单 `LO-270102-0001` → 询价 `Q-72ad9caa-…`（$4.50，约 18 分钟，north / small / 1 件）→ 运费授权 → 同意联系跑腿站 → 跑腿站窗口填写并提交 → 工单 `J-bd1e2199-adb9-4357-8cf8-cd2a959bddd2`（status assigned，`confirmedInWindow: true`，createdAt 2027-01-02T03:27:25.586Z）。披萨站对账页 `20 verified of 20`；`node tools/verify-public-receipts.mjs` 在 HEAD 643ebd1 下 `PASS: 20/20`（`docs/raw-free-channel-dispatch-2027-01-02.txt`、`docs/verifiable-claims.md` 声明 h）。模型文本瑕疵：报价表把 north 写成 "nouth"（已据此在助手指令里加"按结果原样抄写"一句，提交 46d4c96，披萨站重新部署 `efa42a6e`，复测订单 LO-270102-0002 的报价表拼写正确、婉拒后无新增工单）；此前疑为编造的 "shared kitchen" 一句经核对是披萨站页面自己的事实，不算问题 | 本次页面回合的模型调用次数未统计（内置浏览器读不到网关日志）；未记录窗口内 `POST /api/dispatch` 的状态码 |

**11-28 两段留证合计：上游 28 次请求，请求体 411,417 B。**

**12-01 段 2 收口实测合计（遍历 `courier-site/.local/*.log`）：上游 255 次，253×200，2 次 upstream error，请求体 4,030,385 B。**
**12-01 段 3 第 0 步 e 补跑另计 57 次（57×200，0 error），当日两段合计 312 次。**
明细与复核命令见 `m2-acceptance.md` §4。

> **限额与资源包对齐决策（12-04，步骤 7.4）**：当前 `GATEWAY_DAILY_TOTAL=4000` / `GATEWAY_DAILY_VISITOR=400`，
> 而通用包 1.8M tokens 按实测每次往返约 4~6K 只够约 300~450 次——**当前上限远超包内余量，实际瓶颈是包而非限额**。
> **flash 阶段（到 12-28）不动限额**；12-28 切 `glm-4-plus` 的同一提交把 `GATEWAY_DAILY_TOTAL` 压到 **150**、
> `GATEWAY_DAILY_VISITOR` 压到 **100**，并在此记一行。**评审期（1-9 前）放宽值单列一行**，按当时包内余量定；
> 书生备用上游须先经网关验一轮再定值。本轮仅记录决策，未改代码。

> **日期口径更正（12-01 主 agent 审查 F-08）**：本表原把这两行标为 `11-30`，**与日志不符**。
> 四个日志里 `LLM proxy <ISO>` 行的日期**全部是 `2026-12-01`**（实测：`desk-m2acc.log` / `desk-rec.log` / `desk-rec2.log` / `llm-8087.log` 各自去重后均只有 12-01），
> 已按日志改正。11-30 那天的调用若存在，已随同名日志重启被覆盖，不作追认。

> **计数缺口，如实标注**：`Start-Process -RedirectStandardOutput` 会**截断**同名日志。
> 8087 在 rec5 / rec6 / rec7 期间的调用历史已被后续重启覆盖丢失，**真实总量高于 255，且现已不可测**。
> **255 是下限，不是全量**；312 同理仍是下限。上表是**可证据的下限**。

---

## 2. 屏录调用量：估算 vs 实测（已收口，保留对照）

`glm-4-plus` 是付费档，**余额必须由用户在智谱控制台核对**——本地无从代码读余额的通道，
本文件不代填任何余额数字。

屏录已于 12-01 完成（三段合格，第四段部分缺口，见 `m2-acceptance.md` §3）。
下表左侧是事前估算，右侧是**实测结果**，保留对照以便下次估得更准。

| 屏录段 | 是否需要模型 | 事前估算 | 实测 |
| --- | --- | --- | --- |
| consent 卡 | 需要 | ~4–6 次 | 合格，1 次重录（PII 收紧后网络已变） |
| 写窗口确认 | 需要 | ~10 次 | 合格，**共试 6 轮**（rec2/2b/2c/2d/2e/2f） |
| 收据验签 | **不需要**（页面本地 WebCrypto） | 0 | 0，与估算一致 |
| 掐网 unknown 三态 | 需要 | ~10 次 | **共试十余轮（rec4→rec17），仍缺 unknown 入帧** |

**估算严重偏低的真因**：估算只算了"成功一轮"的调用数，没算 NG 重录。
实际 NG 主要来自四类，且都不是额度问题：反代队列卡死（已修）、厨房 12:00 才开门 / 时间话术过期、
我的等待判据写错（用报价号而非金额）、以及**后台页面录像冻结**这一 Chrome 行为。

**下次屏录的额度口径修正**：单段成功约 10 次，但**按每段 5–10 轮 NG 预留**更现实。
本次可证据下限 255 次（真实更高），远超原估的 25–30 次。

**下次屏录 checklist**
1. 控制台核对可用余额，按"每段 5–10 轮"预留，不要按单轮估。
2. 确认 `.env` 里 `ZHIPU_API_KEY` 仍有效（desk 启动日志会打印 `server key present`）。
3. `LLM_PROXY_MIN_GAP_MS` 日常保持 **8000**；**仅在录像期**可降到 3000，否则 8 秒间隔会拖爆 runtime 90 秒单轮预算。录完改回。
4. 顺序：**先配模型 → 再下演示单 → 再询价授权**（`#ns-apply` 切模型会清空演示订单）。
5. **勿在回合在飞时重启 8086**。
6. 等待判据用金额（如 `/\$4\.50/`），**不要用报价号正则**——模型常不把报价号写进回复，已两次栽。
7. 厨房 12:00–21:00：12:00 前用「at 12:00 today」，之后用「as soon as possible」；下单话术须明写 **place the demo order now**。
8. 失败后必须 **New chat**，模型会复述上一轮的失败结论。
9. **日志不要同名重启**，否则调用历史被截断、用量不可追溯。按轮次命名（如 `desk-rec18.log`）。
10. 录像前先解决前后台产帧问题：Chrome 对被遮挡页面停止产帧，`bringToFront()` 不足。

---

## 3. 记账约定

- 每完成一次烧额度的演练或屏录，把**上游次数、200/非 200 分布、请求字节数、raw 日志文件名**追加到第 1 节。
- 余额与账单数字只从控制台读，读到后单独记一行并注明读取时间。
- 任何 key 值一律不入本文件、不入 commit；只存 git-ignored 的 `.env`。

---

## 4. 2026-12-06 · M5 参赛视频全镜头重录（线上网关，publisher_funded）

全部镜头从线上站重新录制，无头 1920×1080、真实时钟、全自动无人值守。
脚本 `tools/m5-seg7-rec.mjs --auto` 与 `tools/m5-shots-rec.mjs --auto`。清单见 `docs/m5-shot-list.md`。

| 轮次 | 网关请求 | 200 | 掐网拦截 | raw 日志 |
| --- | --- | --- | --- | --- |
| ⑦ take1（typing 超时失败） | 4 | 4 | 0 | `takes/raw-seg7-take1.txt` |
| ⑦ take2（round2 报告抓取过早） | 22 | 22 | 12 | `takes/raw-seg7-take2.txt` |
| ⑦ take3（consent 未续驱动卡死） | 13 | 13 | 6 | `takes/raw-seg7-take3.txt` |
| ⑦ **最终连贯轮（合格）** | **26** | **26** | **12** | `docs/raw-m5-seg7-rec-6d9fac5.txt` |
| ①~⑥ pass1（④成功面板未留屏） | 20 | 20 | — | `takes/raw-shots-p1.txt` |
| ①~⑥ **pass2（合格）** | **11** | **11** | — | `docs/raw-m5-shots-rec-6d9fac5-p2.txt` |
| 可证据小计 | 96 | 96 | 30 | — |

**D1 当日权威计数（`gateway_usage`，读取于 2026-12-06 18:4x 北京）：`TOTAL calls = 114, refusals = 1`**，
访客桶 `8874914536c1f089` 同为 114/1。差额 18 次为中途手动停止的那一轮与 `gateway-probe` 探针所耗；
**该停止轮的逐次计数未落盘，不可追溯，以 D1 总数为准**。

**当日新落工单 2 张，均来自镜头①~⑥**（镜头⑦三张演示单均未落单，已按 `pizzaOrderRef` 逐条核对）：

- `J-9fd73234-7414-45f5-90a6-cd3a3cd048e5` ← DEMO-1796551037898（pass1）
- `J-d4322270-d7a4-481b-b9d3-bf44bf4a111b` ← DEMO-1796552127153（pass2，成片用）

**本轮新增的三条屏录 checklist**（补第 2 节）：

11. **逐键输入的超时要放开**：370 字符 × 75ms ≈ 28s，会撞 Playwright 默认 30s 动作超时，`pressSequentially` 须传 `timeout: 0`。
12. **终态面板会随窗口关闭消失**：`finishUnknown()` 与成功分支都是渲染后立刻 `state.resolve(...)`。
    要让面板入帧，必须**只置空 popup 的 `window.opener`** 切断回传通道（M2 手法），源码不动。
13. **写窗口关闭后还会再弹 consent**：agent 读回工单是又一次跨站调用。
    等报告的循环里必须继续驱动 consent/review，否则回合永久卡住、报告永不生成。
    判"回合结束"用 `#ns-newchat.disabled === false`，且诚实性正则**只比对窗口关闭后新增的文本**，
    扫全量历史会把旧消息误判成报告。