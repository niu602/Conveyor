# 证据规范（段 3 第 0 步 f 定稿，12-01）

适用于此后所有屏录、硬门槛重跑与线上验收。目的只有一个：**别人拿着仓库就能复核，不必信我的转述**。

## 1. 每次运行都要戳哈希

- 运行前取 `git rev-parse --short HEAD`，写进三处：
  1. **页面控制台**：`console.log('Conveyor evidence run <recN> | git HEAD <sha> | model <name> via <router>')`；
  2. **原始证据文件**首行（`docs/raw-*.txt`）；
  3. **验收表**对应行。
- 工作区不干净时，证据里必须写明"dirty"，并说清改了哪些文件。否则读者无法把现象对应到代码。

## 2. 日志按轮命名，不按进程命名

- 格式：`desk-rec<N>-<MMdd-HHmm>.log`、`llm-rec<N>-<MMdd-HHmm>.log`（`.err` 同名）。
- **理由**：`Start-Process -RedirectStandardOutput` 会**截断**同名文件。按进程命名（`desk.log`）时，
  每次重启都抹掉上一轮历史——段 2 的 255 次调用量因此只能是下限，真实总量已不可测。
- 日志一律落 `courier-site/.local/`（gitignored，desk 存访客详情）。
  入库的是**摘录**（`docs/raw-*.txt`），摘录里只留计数、状态码、字节数、时间戳，不留密钥、不留访客详情。

## 3. 录制拓扑：两个实例，`--llm-only` 是正式口径

段 2 为掐网演练临时起的"8087 第二实例"，现已定为**正式录制口径**，并给了显式旗标：

```powershell
# desk（写链路）
node courier-site/worker/local-server.mjs --port 8086
# LLM 专用（模型链路），desk 端点一律 404
node courier-site/worker/local-server.mjs --port 8087 --llm-only --data D:/Conveyor/courier-site/.local/desk-llm-only.json
```

- **为什么要两个**：掐 8086 演示 unknown 分支时，不能连模型一起掐断，否则拿到的是 LLM ERROR 而不是 unknown。
- `--llm-only` 下 desk 端点回 404 + `This instance runs the LLM proxy only.`，
  防止第二实例被误当成第二个 desk 写错库。用例：`courier-site/tests/restart.test.mjs`
  「an --llm-only instance refuses every desk endpoint」。
- 与 `--drill` 一样，**仅开发用，Worker 没有这两个旗标**。生产只有一个 Pages Function。
- 两站页面必须用**不同 host 名**（`127.0.0.1:8084` / `localhost:8085`），否则 same-origin 判定会串。

## 4. 运行条件必须写明，不能默认读者知道

段 3 flash 硬门槛补跑（`docs/raw-m3-flash-hardgate.txt`）就带了三个条件，缺一不可复现：

- **页面时钟被钉住**（`App.fixedNow`，页面自带的测试钩子）——本机 21:29 跑，demo 厨房 21:00 关门，
  不钉住模型会正确拒单。desk 全程走真实时钟。
- **访客动作由 Playwright 驱动**（consent、mandate、开窗口、填三字段、提交），不是手点。
- **key 模式**：浏览器不带 Authorization，dev 反代用 server key，即站方付费路径；
  runtime 执行日志把它标成 `key: local BYOK (not shown)`，那是 runtime 对 env 模式的措辞，不是访客 key。

## 5. 已踩过的坑，写下来省下一轮

- `page.evaluate()` 里点"Open Conveyor Courier"**打不开窗口**——没有 user activation，弹窗被拦。
  必须用 Playwright 真实 click。
- 写窗口要在 context 的 `page` 事件里**立刻填**（等 `#write-customerName` 出现即填）。
  轮询循环里填太慢，runtime 到 90 秒 deadline 就把窗口关了。
- 单轮 90 秒预算**含人在弹窗上的时间**。一轮跑不完就分轮：mandate 会留存，
  下一轮只说"send the dispatch request again"，26 秒就能跑完派单腿。
- 时钟钉住后"新订单"会复用同一个订单号（订单号由页面时钟推导），模型会正确拒绝重复派单。
  要新订单就把钉住的时钟往后挪。
- 录像：`await ctx.close()` 之后才能 `await video.path()`；未 close 的 context 其 webm 为 0 KB 或 Duration N/A，一律不可用。
- 后台/被遮挡页面 Chrome 停止产帧，末帧会冻结——这是第四段 unknown 未入帧的真因（见 `m2-acceptance.md` §3.3）。