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

3. **访客在报价后立刻同意交接时，第一次会卡住。** 12-14 傍晚在线上复现。报价后 6 秒回复“可以，交给跑腿站”：授权弹窗 13 秒内出现并确认，之后约 80 秒没有打开跑腿站的窗口。助手最后的回复是：派单“得到一个‘已跳过’的回复，没有结果”，所以没有记录工单，并请访客再说一次。补发一句后 28 秒内完成，整个交接环节用了 120 秒。这一轮里有一条模型请求被中途取消（`POST /llm-gateway/chat/completions net::ERR_ABORTED`），其余模型请求都返回 200。对照：报价后等待 98 秒再交接的两轮，都是一句话完成，交接环节约 27 秒。原因还没有定位，已知不是网关限流；需要用运行时的调用记录确认，是一次模型响应过慢被 90 秒时限取消，还是伙伴调用被预算跳过。走查脚本的 `--peer-wait-ms 0` 可以复现这种情况。

4. **营业时间之外没有测试。** 四次运行时访客本地时间都在晚上 9 点前后，在营业时间内（10:00–22:00）。10 点前或 22 点后的流程是否走得通，还不知道。

5. **披萨站 “Find us” 里的两个邻居链接无法访问。** `tidewhistle.example.com` 和 `harbortours.example.com` 是官方示例自带的占位地址。

6. **订单号形如 `DEMO-1797214946744`。** 适合在重录视频前换成更像真实订单的编号。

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
