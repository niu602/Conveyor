# M3 步骤 7.6 · 兼容日期核对（compatibility_date）

核对时间：2026-12-04。核对对象：两站 Cloudflare Pages 部署配置里的 `compatibility_date`。

## 核对结论

| 站点 | 配置文件 | compatibility_date | 核对前 | 核对后 |
| --- | --- | --- | --- | --- |
| 跑腿站 | `deploy/courier/wrangler.toml` | `2026-11-01` | 已钉住 ✓ | 未动 |
| 跑腿站本地 desk | `courier-site/worker/wrangler.toml` | `2026-11-01` | 已钉住 ✓（仅本地 `wrangler dev`，不随部署发布） | 未动 |
| 披萨站 | **原无配置文件** | 未钉住 ✗（跑在 Cloudflare 项目自动推进的默认日期上） | 缺失 | **已补 `deploy/pizza/wrangler.toml`，钉为 `2026-11-01`** |

**问题**：披萨站此前没有 `wrangler.toml`，部署命令直接指向构建产物目录
（`wrangler pages deploy ".local/pages/pizza-site"`），兼容日期由 Cloudflare 项目默认值
自动推进，与跑腿站钉住的 `2026-11-01` 不一致——两站可能跑在不同运行时上，且干净检出
无法复现同一部署。

**修复**：按跑腿站的同一形态补 `deploy/pizza/wrangler.toml`（`name` / `pages_build_output_dir` /
`compatibility_date` 三键，披萨站为纯静态资产，无 `[vars]`、无 secret、无 D1），
部署命令改为与跑腿站同形态：

```
npx --yes wrangler@4 pages deploy --cwd deploy/pizza --project-name conveyor-pizza --branch main
```

## 部署与探活证据

- 部署输出：`Uploading... (59/59)` → `Deployment complete!` → `https://5c0c1532.conveyor-pizza.pages.dev`
  （新部署 hash `5c0c1532`，生产别名 `conveyor-pizza.pages.dev`）。
- 探活（生产别名，2026-12-04）：
  - `https://conveyor-pizza.pages.dev/` → 200
  - `https://conveyor-pizza.pages.dev/agent-manifest.json` → 200
  - `https://conveyor-pizza.pages.dev/little_oven_pizza.network.json` → 200
  - `https://conveyor-courier.pages.dev/courier_dispatch.network.json` → 200（未受影响）

## 备注

- `compatibility_date` 是部署期钉住的运行时基线，不出现在静态资产的响应头里，
  核对以部署配置与部署成功为准，不以响应头为准。
- 部署时 wrangler 提示 working directory 有未提交改动（`--commit-dirty` 警告），
  属正常提醒，不影响部署内容。
