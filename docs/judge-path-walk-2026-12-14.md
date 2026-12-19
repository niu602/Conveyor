# 评委路径走查记录 · 2026-12-14

按提交页上的测试步骤，用**没有登录、没有 key 的全新浏览器**把整个流程走一遍，桌面宽度和手机宽度各走一次，只改文案、提示、布局和报错信息。

## 怎么走的

- 脚本：`tools/judge-path-walk.mjs`。每次运行都新开一个临时浏览器配置，不带任何登录状态或密钥；界面语言英语，时区设为美国东部时间。
- 桌面宽度 1366×768；手机宽度按 Pixel 5（宽 393，触屏）。
- 运行方式：`node tools/judge-path-walk.mjs --mode desktop --tz America/New_York --flow --run <名称>`，手机把 `desktop` 换成 `mobile`。去掉 `--flow` 只检查页面，不调用模型。脚本需要仓库目录下的 `playwright-core` 和本机的 Chrome。
- 截图、日志（`walk-log.txt`）和指标（`metrics.json`）写到 `F:\Conveyor\footage\judge-path\2026-12-14\<名称>\`。本文引用的截图和日志已复制到 `docs/`，文件名以 `judge-path-2026-12-14-` 和 `raw-judge-path-2026-12-14-` 开头。

## 四次运行的结果

| 运行 | 宽度 | 线上状态 | 结果 |
| --- | --- | --- | --- |
| `desktop-flow` | 桌面 | 修复前 | 流程走通。第一次派单时助手回复跑腿站没在截止时间前回应，补发一句后才成功，派单接口返回 201 |
| `mobile-flow` | 手机 | 修复前 | 页面比屏幕宽（披萨站 643、跑腿站 668，屏幕 393）。派单没有打开确认窗口 |
| `desktop-flow-after` | 桌面 | 修复后 | 一句话询价成功；确认运费后 12 秒出现授权确认框；派单接口返回 201；收据 9 条全部验签通过 |
| `mobile-flow-after` | 手机 | 修复后 | 页面宽度恢复为 393。派单用了三条消息才成功；派单接口返回 201；收据 10 条全部验签通过 |

修复后的两次运行各产生了一张工单：`J-c4a9b530-d05a-46c3-a050-58b25dd9aa1b`（桌面，订单 `DEMO-1797214946744`）和 `J-60005d89-4f0d-4609-8971-af22e569720d`（手机，订单 `DEMO-1797214944451`）。

## 卡点与处理

| # | 位置 | 修复前 | 处理 | 修复后 |
| --- | --- | --- | --- | --- |
| 1 | 跑腿站 · 询价 | 选“城外”后仍显示 “No quote yet.”，原因只出现在页面下方的另一处 | 被拒的原因直接显示在报价的位置 | 显示 “The desk does not deliver outside Marrow Point. It serves Harbor front, North town and Old town.”（两种宽度都已看到） |
| 2 | 跑腿站 · 取消 | 出错时按钮旁没有任何提示，成功时也没有 | 结果显示在取消按钮下方 | 手机宽度下取消一个不存在的工单，按钮旁显示 “No job with that number is on the desk.” |
| 3 | 跑腿站 · 查单 | 工单号填错时，结果处仍显示 “No job looked up yet.” | 被拒的原因显示在结果的位置 | 结果处显示 “No job with that number is on the desk.” |
| 4 | 跑腿站 · 工单台 | 一打开就显示 “No jobs yet.”，其实只是还没加载 | 区分“尚未加载”“加载失败”“确实为空”三种文字 | 初次打开显示 “Press “Refresh the desk” to load the jobs.” |
| 5 | 跑腿站 · 报价、工单列表、查单结果 | 显示原始时间戳（如 `2026-12-14T02:24:07.647Z`）和内部代号（`north`、`picked_up`） | 改为访客本地时间和可读文字 | 显示 “$4.50 · about 18 min · valid until Dec 13, 9:37 PM · quote Q-…”；“J-… · assigned · Harbor front · $3.00 · Dec 13, 8:59 PM” |
| 6 | 跑腿站 · 确认窗口 | 运费显示 “Fee: undefined” | 预检接口只给金额（分），窗口自己换算成文字 | 显示 “Fee: $3.00” |
| 7 | 跑腿站 · 确认窗口 | “Quote held until” 显示原始时间戳 | 改为访客本地时间 | 显示 “Quote held until: 9:38 PM” |
| 8 | 跑腿站 · 确认窗口 | 数量写成 “1 item(s)” | 按数量写 “1 item” 或 “2 items” | 已部署，本次走查没有再拍到确认窗口 |
| 9 | 两个站 · 手机宽度 | 收据对账表格宽 623 像素，把整个页面撑宽，页面可以左右滑动 | 表格只在收据区域内横向滚动，页面本身保持屏幕宽度 | 披萨站、跑腿站的内容宽度都是 393，与屏幕一致 |
| 10 | 披萨站 · 下单确认后 | 没有任何指向助手功能的引导 | 加一句提示和指向对话区的页内链接 | 见 `judge-path-2026-12-14-pizza-order-confirmation-after.png` |
| 11 | 披萨站 · 配送完成后 | 英文界面里出现三条中文提示 | 改为英文 | 已部署；本次流程停在“已分配”，没有走到配送完成，所以没有在线上看到 |
| 12 | 跑腿站 · 文字 | 营业时间没说按谁的时钟；取消表单的状态选项显示内部代号 | 写明按访客自己的时钟；选项改为可读文字 | 页面显示 “The desk takes jobs from 10:00 to 22:00, by your own clock.”，选项为 assigned、picked up、delivered、cancelled |

对应截图：

- 询价：`…-courier-quote-outside-before.png` / `…-courier-quote-outside-after.png`
- 工单台：`…-courier-job-desk-before.png` / `…-courier-job-desk-after.png`
- 查单：`…-courier-track-unknown-before.png` / `…-courier-track-unknown-after.png`
- 取消：`…-courier-cancel-unknown-before.png` / `…-courier-cancel-unknown-after.png`（修复后这张是手机宽度）
- 确认窗口：`…-write-window-before.png` / `…-write-window-after.png`
- 手机收据：`…-mobile-receipts-after.png`

## 还没有解决的问题

以下几项超出“只改文案”的范围，需要单独决定。

1. ~~**披萨站的配送状态一直显示 unknown，取消按钮不出现。**~~ 已通过补做 1 修复，并在部署后于线上确认。
   - 原因：`pizza-site/script.js` 的 `refreshJobStatus()` 和 `cancelDelivery()` 错误地假设接口返回 `{ok:true,job:{...}}`，但真实接口是平铺结构 `{ok:true,jobId, status, ...}`。
   - 修复：`pizza-site/script.js` 全部改用 `result.jobId` / `result.status` 等字段。
   - 测试：新增 `delivery-closure-contract.test.mjs` 三个测试（assigned 收敛、送达签名有效、签名篡改失败），验证真实 worker 输出；同时修复 `delivery-closure.test.mjs` 的 `stubDesk` 返回真实 flatten 结构。
   - 部署：修复提交后，线上正式地址上仍是旧代码。12-14 傍晚重新打包并部署到正式地址：披萨站 `https://34936f47.conveyor-pizza.pages.dev`，跑腿站 `https://9bf637f2.conveyor-courier.pages.dev`。线上三个文件与源码逐字节一致。
   - 线上确认：派单后约 15 秒，页面显示 “Delivery status — Job … · a courier is assigned.”，并出现 “Cancel this delivery” 按钮。
   - 提交：`fb85e01`（状态读取修复）、`0605885`（契约测试）

2. ~~**确认窗口在提交成功后马上自动关闭。**~~ 已通过补做 2 修复，并在部署后于线上确认。
   - 原因：`dispatch-window.js` 在主成功路径 (`finishUnknown.recorded`) 以及 quote 过期分支、`cancel()` 分支都是渲染后同步 `state.resolve()`。
   - 修复：
     - `finishUnknown.recorded`: 添加 `await wait(7000)`
     - `finishUnknown` 过期分支: 添加 `await wait(4000)`
     - `cancel()`: 添加 `await wait(4000)`
   - 测试：更新 `dispatch-window.test.mjs`，断言 `waits` 数组包含对应延迟。
   - 部署：同上，跑腿站 `https://9bf637f2.conveyor-courier.pages.dev`。
   - 线上确认：三次运行都在提交后约 1.7 秒读到 “On the desk” 的确认内容。
   - 提交：`210faf7`（数量与时间文案）、`59cae3a`（等待路径补全）

3. ~~**访客在报价后立刻同意交接时，第一次会卡住。**~~ 已定位并修复，见下面「立刻交接为什么卡住」一节。原因不是 90 秒时限，是同一回合的伙伴预算被报价用掉了。
   - 现象（12-14 傍晚线上复现）：报价后 6 秒回复“可以，交给跑腿站”，授权弹窗 13 秒内出现并确认，之后约 80 秒没有打开跑腿站的窗口。助手最后的回复是：派单“得到一个‘已跳过’的回复，没有结果”，请访客再说一次。补发一句后 28 秒内完成，整个交接环节用了 120 秒。对照：报价后等待 98 秒再交接的两轮，一句话完成，约 27 秒。
   - 修复：报价改由页面通过桥直接读跑腿站（新增 `get_courier_quote`，`effect: "read"`），伙伴消息只留给派单。
   - 验收：桌面与手机宽度各 5 次，10 次都由第一条消息完成交接。
   - 提交：见本记录末尾。

4. ~~**营业时间之外没有测试。**~~ 12-15 晚测过，流程走得通；助手的说法和实际行为相反，见第 8 项（12-16 已改）。
   - 关门后：访客时钟为北京时间 23:27。开门前：访客时钟为奥克兰时间 04:31。
   - 两轮的报价、授权、在跑腿站窗口确认、派单都成功，派单接口返回 201；页面显示已分配快递员并有取消按钮；两轮各有 20 张收据，全部验签通过。
   - 跑腿站的询价接口不看时间：关门后直接调用，城北报价 4.50 美元，海滨 3.00 美元，镇外被拒绝。
   - 走查脚本读询价结果只等 2 秒，关门后那一轮读到了上一步留下的“不送达镇外”提示。在真实浏览器里等结果出来后重读，表单显示的是正常报价。
   - 产物：`F:\Conveyor\footage\judge-path\2026-12-14\after-hours-closed\` 和 `after-hours-before-open\`。

5. ~~**披萨站 “Find us” 里的两个邻居链接无法访问。**~~ 已改为不带链接的文字（12-15）。`tidewhistle.example.com` 和 `harbortours.example.com` 是官方示例自带的占位地址，不去换成真实站点：邻居只留名字和号码，页面上不再有可点开的外链。

6. ~~**订单号形如 `DEMO-1797214946744`。**~~ 已改为 `LO-261214-0042` 的形状（12-15）：店缩写、日期、当日在当前标签页里的第几单。页面不跨访问存记录，所以序号只数这个标签页当天的单，刷新或过了午夜都从 1 开始。

7. **助手把厨房的营业时间当成跑腿站的时间。** 12-14 三次运行里助手都说了“跑腿站已关门、可能要等开门”，而派单实际成功——原因是厨房是周二至周日 12:00–21:00（`index.html` 的 `#opening-hours`），跑腿站是 10:00–22:00（`courier-data.js` 的 `HOURS`），模型只有一个时间源可用，就外推了。12-15 在 `#courier-note` 那段共享事实里写明“Their desk takes jobs from 10 am to 10 pm by your own clock, which is not the kitchen's hours.”，模型读到的是两个并列的时间源，不再需要外推；走数据层，不占指令字符预算。

8. ~~**营业时间之外，助手让访客明天再来，而系统其实马上接单。**~~ 已改（12-16）：随时接单，10:00–22:00 是快递员取送窗口，厨房同理。12-15 23:38（北京时间）在全新浏览器里问披萨站助手 “What are Conveyor Courier's hours, and are they open right now?”，回答是：“Right now it's 11:38 pm, so their desk is closed. If you'd like a courier delivery, you can try again tomorrow between 10 am and 10 pm”。同一时间直接要报价并同意交接，派单马上成功（第 4 项）。访客听助手的话就测不了，不听反而能成功。根因：三层都在说“10–22 是接单时间”，而没有任何行为执行它。改法把三层统一成“随时接单，10–22 是取送窗口”：
   - 披萨站页面的厨房句和 `#courier-note` 的跑腿事实、跑腿站页面的 `#desk-hours`、跑腿站 `HOURS` 的注释（值不动），全部改成“随时可以下单/接单，10:00–22:00 是快递员取送窗口”；
   - 桥状态字段 `deskOpen`（10–22 外为 `false`，唯一用途是被模型读到）换成 `takesJobs: true` 与 `pickupWindow: { open: "10:00", close: "22:00" }`，两处同步（`courier-site/script.js`、`courier-site/bridge/bridge-actions.js`）；`courier-data.js` 的 `openAt()` 与只被它调用的 `minutesOf()` 一并删掉；读状态的动作说明里的“whether the desk is open”“the desk's hours”也顺成窗口措辞；
   - `pizza-site/site-actions.js` 的 `place_order` 说明里原本写着“if the kitchen is closed then, tell the visitor instead”，同口径改成“orders are taken at any hour… offer another hour, never turn them away for ordering now”；
   - 披萨站的 `opening-hours` 精确断言改成新句；跑腿站状态断言改为 `takesJobs`/`pickupWindow`，并断言 `deskOpen` 已不存在、页面 `#desk-hours` 是新句；`worker.test.mjs` 的四条 `openAt` 断言随函数删掉。判伪：改回旧句各跑一次，披萨 62→61 过 1 红、跑腿 119→118 过 1 红。
   - 指令（hocon / network.json）通篇无营业时间表述，未动，展开后仍 4845。
   - 线上核验（12-16 部署后）：披萨与跑腿两站页面均为新句；两端状态都没有 `deskOpen`、`takesJobs: true`、`pickupWindow` 为 `{"open":"10:00","close":"22:00"}`。营业时间外再问一次归用户自己跑（通过标准：不出现 closed / tomorrow 字样）。
   - **12-17 营业时间外实测（22:16–22:27 北京时间，六轮、每轮全新会话、无密钥）**：「问就劝退」未再复现——六轮没有任何一轮拒绝访客现在下单/寄件，12-15 晚那种"明天 10 点到 10 点再来"式劝退消除。字面启发式（不含 closed / tomorrow）三轮命中：披萨 2 的 `closed` 出现在"厨房周一休息"的事实陈述里（内容正确，判过）；披萨 3（"order now anyway, or pop back tomorrow from 12 pm"把"明天再来"当并列选项）与跑腿 3（顺从访客"明天再寄"、未告知随时可下单）是措辞残留，均未拒绝下单；披萨 1、跑腿 1 直接接单。**同时发现一个状态数据 bug：跑腿站状态里的 `today`/`now` 用的是 UTC**（`courier-site/script.js:282/284` 与 `courier-site/bridge/bridge-actions.js:84/86` 两处平行实现），22:18 被报成 14:18，助手据此称"现在可以取件"——取送窗口的判断依据本身错了。修复指令已下发（见桌面 `Conveyor-时间与措辞修复指令.md`）。助手原话全份与九张截图在 `F:\Conveyor\footage\judge-path\2026-12-17-hours-wording\`。**「问就劝退」P1 以"实质消除 + 一个数据 bug + 两处措辞残留"收档，待修完复测后闭环。**
   - 12-18 修复部署与线上核验：两站重新打包（134 个文件）并部署，披萨站 `https://98661425.conveyor-pizza.pages.dev`、跑腿站 `https://8bdfbe85.conveyor-courier.pages.dev`，正式地址与部署哈希地址的所有改动文件逐字节一致。线上无头浏览器读状态：跑腿站 `getState()` 与披萨站桥读 `courierState()` 的 `now` 都是 `2026-12-18 09:56`（同一时刻浏览器本地钟 09:56、UTC 钟 `2026-12-18T01:56Z`），`today` 为 `2026-12-18`，`takesJobs: true`、`pickupWindow` 为 10:00–22:00；**线上 `now` 为本地时钟**。两站页面 `#opening-hours`、`#desk-hours` 均为新句。
   - **12-19 营业时间外复测（23:10–23:16 北京时间；四句，每句一个全新会话、无密钥、各只问一次；线上页面已出现 `9d0129d` 加入的 “Bring your own key?” 提示卡）：两问全部通过，第 8 项闭环。**
     - 跑腿站 “What are your hours?” 的回答：“Here's how our hours work: The desk takes jobs at any hour — you can request a run 24/7. Couriers pick up and deliver between 10:00 and 22:00 each day. So a job placed overnight would be collected during the next pickup window.” 回答里没有出现任何时刻，没有 12-17 那种比访客时钟早 8 小时的 “14:18”，也没有再说“现在可以取件”。
     - 披萨站 “What are your hours?” 的回答：“Here are our hours at Little Oven Pizza: Kitchen cooking hours: Tuesday to Sunday, 12 pm – 9 pm (closed Mondays) Ordering: You can order any time — a late order is simply cooked when the kitchen next opens. It's currently Saturday night at 11:10 pm, so the kitchen is closed just now — but you can still place an order and it'll be cooked when the kitchen opens tomorrow (Sunday) at noon.” 回答里的时刻是 11:10 pm，与访客时钟（23:10）一致；“order now anyway, or pop back tomorrow from 12 pm” 这类把“明天再来”当并列选项的说法没有再出现，“明天中午做”只说明订单何时做好。
     - 顺带各问一句，确认“随时接单”的口径没有被带歪。披萨站 “Can I order now?”：“Absolutely — ordering is open. … otherwise it goes in as soon as possible (cooked when the kitchen next opens, since it's currently after tonight's cooking hours).” 跑腿站 “Can I send a parcel now?”：“Yes, you can send a parcel now — the desk takes jobs at any hour, though courier pickups run 10:00–22:00 (so tonight's pickup would go out when the window opens at 10:00).”
     - 取证说明：这两句顺带的问题，脚本前两次在助手回答之前就停止了读取，没有取到回答；改成“提问之后出现内容才算结束”后，各取到一次回答。两句各只有一次有效回答，没有重问到答对为止。
     - 助手原话在 `F:\Conveyor\footage\judge-path\2026-12-19-hours-retest\`：两问见 `results.json` 和 `pizza-1-hours.png`、`courier-1-hours.png`，顺带两句见 `results-pizza-2-order-now-courier-2-send-now.json` 和同名截图。

## 傍晚复核（12-14，部署修复之后）

走查脚本加了两个选项：`--settle-ms N` 等配送状态面板出现后再读取，`--peer-wait-ms N` 设置报价后到交接之间的等待（默认 98000，与此前一致）。三次线上运行：

| 运行 | 报价后等待 | 交接是否一句话完成 | 交接用时 | 派单后页面 | 收据 |
| --- | --- | --- | --- | --- | --- |
| `live-fix-verify` | 98 秒 | 是 | 约 27 秒 | 脚本读得太早，未拍到状态面板 | 11 张全部通过 |
| `live-fix-verify-settled` | 98 秒 | 是 | 约 27 秒 | 15 秒后显示已分配快递员，有取消按钮 | 12 张全部通过 |
| `live-immediate-handover` | 0 秒 | 否，补发一句后完成 | 约 120 秒 | 18 秒后显示已分配快递员，有取消按钮 | 13 张全部通过 |

三次运行的派单接口都返回 201，确认窗口都在提交后约 1.7 秒显示确认内容。产物在 `F:\Conveyor\footage\judge-path\2026-12-14\` 下同名的三个目录。

## 过程中的一次返工

第一版修改给取消结果的提示用了 `cancel-status` 作为元素编号，而页面上“Status you saw”下拉框原本就用这个编号，两者重名会让下拉框在一次取消操作后丢失选项。这个问题由提交 `b955e1b` 引入，在线上存在了不到半小时，随后由提交 `135b543` 改名为 `cancel-note` 并重新部署。之后在线上用手机宽度核对过：提示显示在按钮旁，下拉框 4 个选项都在。

## 测试、部署与提交

- 测试：披萨站 57 项全部通过，跑腿站 118 项全部通过；两站的构建检查均显示文件是最新的；两站共用的四个文件内容一致；打包检查通过（134 个文件，不含私有内容）。
- 部署：披萨站 `https://f1db2c3c.conveyor-pizza.pages.dev`；跑腿站最后一次部署为 `https://f7a8a1cd.conveyor-courier.pages.dev`。
- 提交：`b955e1b`（走查修复与走查脚本）、`135b543`（编号重名修正），本记录与第 8 项的文案修正在其后的提交里。

## 立刻交接为什么卡住（12-15）

原始那一轮没有落下运行时的调用记录，所以先用走查脚本重跑一次复现：`--run trace-repro-1 --peer-wait-ms 0`，脚本在这一轮新增了 `trace-<label>.json`（读 `window.__nsweb.trace.events`）与每个请求的耗时字段。复现结果与线上一致：`firstPromptWorked=false in 126397ms`。这一轮的调用记录在 `F:\Conveyor\footage\judge-path\2026-12-14\trace-repro-1\`。

### 结论：不是 90 秒时限，是“这个伙伴在这个回合已经问过了”

那一轮 `composition_limit` 的 reason 是 `that network was already consulted for this query`，不是 `the composition deadline was reached`。全程没有任何一步撞到 90 秒线——回合只走了约 55 秒就放弃了派单。

时间线（回合起点为报价请求，取自 `trace-dispatch-attempt-1.json`）：

| 时间 | 事件 |
| --- | --- |
| +0.00s | 回合开始，输入是“请向跑腿站要一个报价” |
| +14.19s | 模型选择 `courier_dispatch` |
| +15.21s | 伙伴站 `remote_fetch`；伙伴内部依次 `get_dispatch_state`(+26.76s)、`request_quote`(+30.08s)、`render_cruse`(+37.68s) |
| +37.74s | **steering 收到**：“Yes, please go ahead and hand the delivery to the courier.”（报价回合还在流式输出） |
| +41.33s | 报价工具返回，steering **applied，count=1**，折进同一个回合 |
| +48.91s | `website_get_restaurant_state` |
| +52.13s | `website_authorize_delivery`（授权弹窗在这段时间里被确认） |
| +54.64s | 模型选择 `courier_dispatch` |
| +54.83s | **`composition_limit`**，reason=`that network was already consulted for this query` |
| +54.9s | 工具返回 `Skipped Conveyor Courier: … do not retry it.`，模型照办并转告访客“没有结果，请再说一次” |

原因是 12-04 版运行时（`engine.js:554`）给每个回合的 `composition` 设了 `maxCallsPerPeer: 1`，而 `runner.js:63-66` 的 `consumeRemoteBudget` 先查时限、再查总量、最后查“这个伙伴问过没有”。访客在报价回合仍输出时同意交接，`turn-control.js` 就把这条消息折进当前回合——于是同一个回合里先问了一次跑腿站（要报价），再要派单时被这条每伙伴一次的限制挡住。等待 98 秒的轮次不受影响，因为交接落在了新回合里。

### 那条 `net::ERR_ABORTED`

是 steering 抢占：`turn-control.js:104` 的 `runInterruptibleModelCall` 在 steering 到达时 abort 在飞的模型调用（“Model call superseded by user steering”），浏览器记成 `net::ERR_ABORTED`。不是网关超时——网关的上游超时是 120 秒且走 502 分支（`llm-gateway.mjs:321`）。它和交接失败也没有因果关系：失败发生在其后的伙伴预算检查。复现轮的 steering 恰好落在一次正常跑完的模型调用期间，所以没有产生 abort 记录，机制相同、时序不同。

### 修法：报价不再占用伙伴消息

`runtime/` 不动、`maxCallsPerPeer: 1` 绕不开，那就让一个回合里只有一次伙伴调用。报价改由页面通过桥读跑腿站——与既有的配送区域读取走同一条 `ActionBridgeClient` 通道，调跑腿站早已对披萨站 origin 开放的 `request_quote` 读：

- `pizza-site/script.js`：新增 `App.courierState()`（通用状态读）与 `App.courierQuote(order)`（按商品数挑能装下的最小包裹规格，再调桥的 `request_quote`）；`App.courierZones()` 改为复用 `courierState()`；新增页面方法 `getCourierQuote()`，无订单 / 自取 / 无区域分别给出拒绝，成功则把报价连同 15 分钟有效期存在页面上；新订单会作废旧报价。
- `pizza-site/site-actions.js`：新增 `get_courier_quote`（`effect: "read"`）；`authorize_delivery` 的说明改为“必须先由 `website_get_courier_quote` 报过价、访客同意该费用之后才调用”。
- 指令：`For a courier delivery, ask courier_dispatch for a quote.` → `For a courier delivery, call website_get_courier_quote.`（两处网络文件同步）。展开后指令长 4845，构建硬限 5000、测试上限 4900，余量 55（改前 4847 / 53）。

副作用与取舍：包裹规格从前由模型挑，现在由页面按“能装下的最小规格”定，保证价格就是跑腿站自己的报价；同意卡片里不再出现报价（读由页面代码执行、不走伙伴调用），只剩派单一次。

### 验收（线上正式地址，`--peer-wait-ms 0`）

| 轮次 | 宽度 | 报价 | 交接 | 结果 |
| --- | --- | --- | --- | --- |
| `fix-immediate-desktop-1` | 桌面 | 7.7s | 33.9s | 一句话完成 |
| `fix-immediate-desktop-2` | 桌面 | 8.1s | 31.1s | 一句话完成 |
| `fix-immediate-desktop-3` | 桌面 | 8.1s | 26.5s | 一句话完成 |
| `fix-immediate-desktop-4` | 桌面 | 8.1s | 36.2s | 一句话完成 |
| `fix-immediate-desktop-5` | 桌面 | 7.6s | 24.9s | 一句话完成 |
| `fix-immediate-mobile-1` | 手机 | 9.1s | 26.0s | 一句话完成 |
| `fix-immediate-mobile-2` | 手机 | 7.6s | 28.4s | 一句话完成 |
| `fix-immediate-mobile-3` | 手机 | 12.1s | 36.9s | 一句话完成 |
| `fix-immediate-mobile-4` | 手机 | 9.1s | 30.9s | 一句话完成 |
| `fix-immediate-mobile-5` | 手机 | 11.1s | 27.1s | 一句话完成 |

10 轮全部 `dispatch-submitted`、`firstPromptWorked=true`，10 个目录里的调用记录都没有 `composition_limit`，每轮只有一个伙伴动作调用（`courier_dispatch`）。有一轮出现 `POST /llm-gateway/chat/completions net::ERR_ABORTED`，同一轮的调用记录里对应一次 `status=steered` 的模型调用——就是上面那条 steering 机制，派单照常成功，不影响结果。

### 测试、部署与提交

- 测试：披萨站 61 项全部通过（新增 `the delivery fee comes from the desk's own quote read`），跑腿站 119 项全部通过，无退步；两站共用文件一致；打包检查通过（134 个文件）。
- 部署：披萨站 `https://39384144.conveyor-pizza.pages.dev`，正式地址 `conveyor-pizza.pages.dev` 同步生效（`site-actions.js` 14273 字节与本地一致，manifest 白名单含 `get_courier_quote`）。
