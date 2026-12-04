# M5 录屏配套 · 截图包目录结构与证据链接清单

> 备料文档，供录屏与 Devpost 提交时使用。开发 agent 不代替主 agent 录制、不代替用户提交。
> 建于 2026-12-04，HEAD `6272459`。

## 一、截图包目录结构

录屏产出的截图按镜头归档，**一个镜头一个目录**，命名统一
`shot<N>-<slug>-<HHMMSS>.png`（N=镜头号，slug 见下表）。Devpost 提交时按此结构打包。

```
docs/m5-screens/
  01-order/        # 镜头① 下单：助手确认 + 订单号 DEMO-…
  02-consent/      # 镜头② consent 卡：指名跑腿 host + 140 字符请求 + allow 点击
  03-quote/        # 镜头③ 只读报价：zone/parcel/items/fee/ETA
  04-write/        # 镜头④ 写窗口：跑腿站 origin 弹窗、人填三字段、提交成功
  05-receipt/      # 镜头⑤ 收据 verified：披萨站 #receipts 刷新后 verified
  06-ledger/       # 镜头⑥ 对账页：verified / not signed 分列、无 PII
  07-unknown/      # 镜头⑦ 掐网：unknown 面板入帧 ≥2 秒
```

每镜头至少留 **2 张**：过程帧 + 结果帧；镜头 ② 需拍到**人点 allow** 的动作，
镜头 ④ 需拍到**人填字段与提交**的动作（验收要求，见 runbook）。

## 二、证据链接清单

### 线上演示入口（录屏全程用生产别名，不用 hash 预览域）

| 用途 | URL |
| --- | --- |
| 披萨站（调用方）助手 | https://conveyor-pizza.pages.dev/#assistant |
| 披萨站收据/对账 | https://conveyor-pizza.pages.dev/#receipts |
| 跑腿站（被调方）助手 | https://conveyor-courier.pages.dev/#assistant |
| 跑腿站工单页 | https://conveyor-courier.pages.dev/#jobs |
| 跑腿站收据/对账 | https://conveyor-courier.pages.dev/#receipts |

### 线上公开工件（可作演示与核对引用）

| 工件 | URL |
| --- | --- |
| 披萨站 manifest | https://conveyor-pizza.pages.dev/agent-manifest.json |
| 披萨站 network | https://conveyor-pizza.pages.dev/little_oven_pizza.network.json |
| 跑腿站 manifest | https://conveyor-courier.pages.dev/agent-manifest.json |
| 跑腿站 network | https://conveyor-courier.pages.dev/courier_dispatch.network.json |
| 跑腿 desk 计价接口 | https://conveyor-courier.pages.dev/api/quote |

### 仓库内证据文件（docs/，提交 Devpost 时可作附件/引用）

| 证据 | 文件 |
| --- | --- |
| 默认 flash 线上回归原始日志（201、七字段、quote 来源 desk-probe） | `docs/raw-m3-dispatch-live.txt` |
| flash 回归截图（派单 / jobs 页 / 收据验签） | `docs/m3-live-dispatch-7503f2e.png`、`docs/m3-jobs-page-7503f2e.png`、`docs/m3-receipts-verified-7503f2e.png` |
| 崩溃轮截图（201 已发生、仅日志崩溃） | `docs/m3-live-dispatch-7503f2e-crashed-run.png` |
| 上一轮 raw 日志备份 | `docs/raw-m3-dispatch-live-bdb76ca-prev.txt` |
| 验收脚本本轮实测截图（HEAD 6272459） | `docs/m3-jobs-page-6272459.png`、`docs/m3-receipts-verified-6272459.png` |
| 坏情况线上证据（invalid network / composition cycle） | `docs/m3-badcase-evidence.md` 及 `docs/m3-badcase-*.png`、`docs/raw-m3-badcase-live.txt` |
| 变异验证记录 | `docs/m3-mutation-evidence.md` |
| 用量记账 | `docs/usage-log.md` |

## 三、备注

- 线上测试工单 `J-83fe8f69-b265-4186-9459-63edfe86dbb0`（崩溃轮）与
  `J-7bcef323-782f-413e-836a-5f50e377d80b`（验收轮）当前在跑腿站 `#jobs` 可见，
  可作演示数据背景；是否清理或保留由主 agent 裁定（见任务 6 汇报）。
- 截图包目录当前**尚未创建**（`docs/m5-screens/`），录屏开始时按上文结构建立。
