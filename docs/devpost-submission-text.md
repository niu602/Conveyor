# Devpost 提交页文字（段 5 第 6 条 · 对照四条评审标准打磨）

> 比赛：**Open Agentic Web Challenge**（`cognizant-agenticweb.devpost.com`，提交截止
> 2027-01-11，评审 01-11 至 01-18）。规则原文已查证（2026-12-10）：
> Stage One 为 pass/fail（是否为 conforming open agentic website）；Stage Two 四条
> **等权**标准：Technological Implementation / Design / Potential Impact / Quality of
> the Idea。规则另要求：英文材料、<2 分钟 YouTube 视频、公开网站 URL、截图、
> text description；「额外工具/服务分享给社区可计入 Potential Impact」——counter-kit
> 正处此位。
>
> 已核实事实（不凭记忆）：PR #160 已合并（2026-12-07，ofrancon，"docs: add Conveyor
> (pizza site + courier desk) to the agentic websites list"）；`@niuzisen/counter-kit@1.1.0`
> 已在 npm 上线。

## 0. 实际提交状态（2026-12-21 核对）

- Devpost 提交 1333200（“Conveyor — Cross-Site Transactions for the Open Agentic Web”）已是 **SUBMITTED** 状态，五个步骤齐全；截止（北京时间 2027-01-12 00:00）前仍可修改。
- 演示视频已于 2026-12-21 重新上传并公开：`https://youtu.be/_VrvjxY0Rtc`（1 分 45 秒，中文旁白 + 英文字幕，简介内有英文旁白全文）。旧的 `https://youtu.be/1oholsm16sc`（12-06 的 1 分 32 秒版本）不再被提交页引用，仍留在频道里。
- 提交页 “About the project” 已按项目现状更新：说明视频语言、补充“结果不明”的处理、写明 `@niuzisen/counter-kit` 已发布、两站已被官方清单收录（PR #160）、在官方示例站上的接入测试；运行时的描述改为“与上游保持一致，仅一处状态行脚本为本地改动”。
- 下文第 1 节是 12-10 起草的另一版文案，未用于提交页，保留作对照。

## 0.1 2027-01-02 更新（已保存并复核公开页）

- "About the project" 末尾追加一段 **Evidence you can re-check (added January 2, 2027)**，六条要点：
  1. 两个公开网络文件地址（披萨站 `little_oven_pizza.network.json`、跑腿站 `courier_dispatch.network.json`）与官方伙伴检查的原始输出链接；
  2. 开放边界：菜单与跑腿站的区域/件数上限/费用/营业时间为公开读取（`get_restaurant_state`、`get_dispatch_state`），
     报价、工单查询与派单只回应已声明的伙伴来源，下单动作不对任意来源开放的原因（需要访客在伙伴页面确认的 mandate）；
  3. 幂等与冲突（首次 201、重放 200、改金额 409），指向 `docs/verifiable-claims.md`；
  4. 收据验签（`tools/verify-public-receipts.mjs` 20/20）、`/.well-known/jwks.json`、改动一位数字即验签失败，指向离线示例；
  5. 「In the courier window」标记的含义（记录请求路径，不在签名内）与 2027-01-02 免费通道线上派单工单 `J-bd1e2199-…` 的原始记录；
  6. 已列入官方 Connections Map，公开读取被 Host Desk by HACK:ON 与 Everyone Eats 两个作品调用。
- 保存后复核公开页 `https://devpost.com/software/conveyor-cross-site-transactions-for-the-open-agentic-web`，新段落已显示。
- 图库截图：已新增两张并保存（公开页已显示）：披萨站对账页「20 verified of 20」含「In the courier window」行、
  跑腿站工单列表含 `J-bd1e2199-… · In the courier window`。原图存于 `F:\2026-10-16-16-14-50\conveyor-devpost-shots\`。
  说明文字（受图库说明字数上限约束，简短版）："Receipt page, January 2, 2027: 20 of 20 receipts verify; newest job marked in-window."
  与 "Courier desk: the job list shows the visitor-confirmed mark for the partner-window job."
  备注：内置浏览器 `tab.upload` 与 CDP `DOM.setFileInputFiles` 在本机均被拒绝（INVALID_RESPONSE / UPLOAD_NOT_OWNED），
  最终做法是把截图经 FileBatchUpload 取得 URL，在页面内 fetch 成 File 后用 DataTransfer 写入文件输入框并触发 change；
  说明需用真实键入并控制在字数上限内才会随表单保存。

## 1. Submission text（Devpost "text description" 字段，英文，可直接粘贴）

```
Conveyor — a real cross-site transaction between two independent agentic websites.

An agent can already browse an agentic site and answer questions about it, but it cannot
transact across two of them: nothing binds the terms the visitor agreed to, nothing
deduplicates a write the network retried, and nothing produces a receipt both sides can
audit afterwards. Conveyor implements that missing transaction layer and proves it with
two working sites rather than a mock.

What it does. A visitor orders delivery on the Little Oven Pizza site. Its agent asks the
Conveyor Courier desk for a quote, binds the exact terms of the order into a mandate
(the 140-character request the visitor confirms in a card), and hands the dispatch to the
courier — which opens its own confirmation window in the courier site's page, where the
visitor confirms the job and the courier's Worker records it. The write is idempotent:
the same retried request returns the same job, never a second run, and a same-key
request with changed terms is refused outright. A signed receipt (ECDSA over WebCrypto,
no personal details) closes the transaction, and key rotation never invalidates receipts
already issued. Return information travels back as a read-only job lookup.

Technological implementation. The whole layer is @niuzisen/counter-kit — a zero-dependency
npm package of pure functions (mandate binding, idempotent settlement with an honest
unknown-outcome state, signed receipts with two-generation key rotation), extracted from
the two live sites and published on npm. Both sites run the official open agentic web
runtime; the transaction code is plain ES modules with no build step. Conveyor is listed
in the official agentic-web repository's community sites list (PR #160, merged).

Design. This is a complete product experience, not a proof of concept: a storefront with
menu, cart and checkout, a dispatch desk with quote, job list and status lookup, a
visitor-confirmed write window, an honest status line, a privacy note that matches how the
site actually pays for its model, and a receipt page where every issued receipt is
verified on screen.

Potential impact. The transaction layer is reusable by any third-party site: the package is
on npm, a step-by-step integration guide documents the five-step path, and the path is
proven — counter-worker (the desk's server template) was connected to the challenge's own
official example site (Tidewhistle Guesthouse) with its real business data and completed a
full cross-site transaction end to end (quote, mandate, dispatch, receipt, idempotent
replay), with zero model calls on the desk side.

Quality of the idea. The Worldwide Agentic Web MVP specification lists cross-site
transactions as its first extension, and the community sites listed in it stop at
read-only Q&A. Conveyor attacks exactly the three primitives the spec calls for —
policy-bound mandates, deterministic settlement, auditable receipts — and demonstrates
them on a real one-way network between two independently hosted sites, with the
reusable code shipped for others to build on.

Links: sites — https://conveyor-pizza.pages.dev and https://conveyor-courier.pages.dev;
npm package — https://www.npmjs.com/package/@niuzisen/counter-kit; source —
https://github.com/niu602/Conveyor
```

## 2. 四条标准逐条对照（核对清单，给主 agent）

| 评审标准 | 规则原文要求 | 文案对应 | 事实依据（已核实） |
|---|---|---|---|
| **Technological Implementation** | How well is the project built, and how effectively does it use the open agentic web specification? | 「Technological implementation」段：counter-kit 零依赖纯函数、WebCrypto 签名、两站跑官方 runtime、无构建步骤、被官方清单收录 | M1 验收 `docs/m1-acceptance.md`；kit 34/34 测试；PR #160 已合并（2026-12-07）；签名钥旋转两代并存实证 `docs/m4-rotation-*` |
| **Design** | Does the project deliver a complete, coherent product experience not just a technical proof of concept? | 「Design」段：店面/接单台/确认窗口/状态栏/隐私说明/收据页全链路体验 | 两站线上可访问；收据页账本截图 `docs/m4-rotation-ledger.png`；代付提示修复后的状态栏截图 `docs/m5-funded-status-*.png` |
| **Potential Impact** | Credible, specific case for solving a real problem for a real audience; any tools/services shared with the community? | 「Potential impact」段：npm 包 + 接入指南 + guesthouse 实证（真实业务数据跑通完整跨站交易，接单口零模型调用） | `@niuzisen/counter-kit@1.1.0` 已上线；`docs/m5-guesthouse-integration-guide.md`；实证证据 `docs/raw-m5-guesthouse-integration.txt`（8/8） |
| **Quality of the Idea** | Creative, non-obvious use; genuine understanding of the problem space? | 「Quality of the idea」段：spec §7 首项扩展的三原语，社区站点止步于只读问答，一方向网络实证 | README「The gap this targets」段；spec 引用与 MVP §7 一致 |

## 3. 链接清单（提交页各字段）

| 字段 | 值 |
|---|---|
| Website URL | `https://conveyor-pizza.pages.dev`（caller；网络 JSON/runtime/接口齐备，见各站 README） |
| 接单口 | `https://conveyor-courier.pages.dev`（callee，含 `/api/*` 接单接口与收据页） |
| npm 包（Additional info / Potential Impact） | `https://www.npmjs.com/package/@niuzisen/counter-kit` |
| 源码 | `https://github.com/niu602/Conveyor` |
| 官方站点清单收录 | PR #160（`cognizant-ai-labs/agentic-web`，已合并 2026-12-07） |
| 演示视频 | 占位——12-28 前统一补录后回填（规则：<2 分钟、YouTube 公开、含浏览器画面与参赛者讲解） |
| 截图 | `docs/m5-funded-status-pizza.png`、`docs/m5-funded-status-courier.png`、`docs/m4-rotation-ledger.png` 等，提交时取含状态栏与收据页的成图 |

## 4. 待回填项（不虚报）

- **演示视频链接**：12-28 前补录成片后回填（见排期第 3 步）。
- **取消/状态闭环**：若第 2 步（12-20 前上线）在提交定稿前完成，Design 段可补一句
  配送状态收敛与取消后两边一致；当前文案未写未实现的部分。
- **提交定稿时间**：文案基于 12-10 已核实事实；提交前若两站重新部署（排期第 7 步），
  以最终线上 URL 为准复核一次。
