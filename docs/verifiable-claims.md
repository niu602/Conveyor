# 可验证声明清单（2027-01-01）

每条对外声明都配一份可复核的证据：**证据文件 + 复核命令 + 实际输出**。输出均为本人
在仓库 `D:\Conveyor` 实际运行所得，未手写预期结果。原始输出遵循 `docs/evidence-rules.md`：
`docs/raw-*.txt` 首行为 `git rev-parse --short HEAD` 的结果，只保留状态码、计数、时间戳与编号。

复核环境：Windows / Git Bash，`node v22.23.4`，工作目录 `D:\Conveyor`。
若复核命令里的测试名匹配不到，先确认 `git log -1` 与本文日期一致。

---

## 声明 a：同一派单请求重放不会重复下单

**声明**：披萨站到跑腿站的派单以幂等键 `dispatch:<披萨订单号>:<报价号>` 寻址；
`jobs.idempotency_key` 在数据库层唯一；首次派单返回 `201`，同一键重放返回 `200`
并返回同一个 job（不会新建第二行）。

**实现位置**：

- `courier-site/bridge/dispatch-window.js` — `DispatchWindow.keyFor(quoteId, pizzaOrderRef)`
  返回 `dispatch:${ref}:${quoteId}`（金额不参与键）。
- `courier-site/worker/schema.sql` / `migrations/0001_init.sql` — `idempotency_key TEXT NOT NULL UNIQUE`。
- `courier-site/worker/index.js` — `result.replayed ? 200 : 201`。

**证据文件**：

- `courier-site/tests/worker.test.mjs`（`the same idempotency key lands one job, however often it is sent`）
- `courier-site/tests/dispatch-window.test.mjs`（`the key is derived from the order and the quote, and never from the amount`）
- `courier-site/tests/restart.test.mjs`（`a run recorded on the local desk is still there after the process is killed`）

**复核命令与实际输出**：

```text
$ node -e 'import("./courier-site/bridge/dispatch-window.js").then(m=>console.log(m.DispatchWindow.keyFor("Q-abc123","LO-261220-0001")))'
dispatch:LO-261220-0001:Q-abc123
```

```text
$ node --test --test-name-pattern "the same idempotency key lands one job" courier-site/tests/worker.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - the same idempotency key lands one job, however often it is sent
# tests 1
# pass 1
# fail 0
exit=0
```

该测试内断言：首次 `201 / replayed=false`；重放（含改了收件人字段的重放）`200 / replayed=true`
且 `jobId` 相同；`store.listJobs(50)` 只有 1 条；换一个幂等键才会得到新的 job（`201`）。

```text
$ node --test --test-name-pattern "the key is derived from the order and the quote" courier-site/tests/dispatch-window.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - the key is derived from the order and the quote, and never from the amount
# tests 1
# pass 1
# fail 0
exit=0
```

```text
$ node --test --test-name-pattern "a run recorded on the local desk is still there after the process is killed" courier-site/tests/restart.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - a run recorded on the local desk is still there after the process is killed
# tests 1
# pass 1
# fail 0
exit=0
```

---

## 声明 b：同一幂等键但金额不同会被拒绝

**声明**：同一幂等键带着不同的交易事实（例如 `expectedFeeCents` 改变）重放时，跑腿
desk 不会把首次的 job 当成答案返回，也不是新建一行，而是返回 `409` 且
`code: "idempotency_conflict"`；判定依据是入库的 `request_digest` 与本次请求摘要比对。
原交易本身仍可按原样重放并得到 `200`。

**实现位置**：

- `courier-site/worker/index.js` — `result.code === "idempotency_conflict"` 映射到 `409`。
- `courier-site/worker/schema.sql` / `migrations/0001_init.sql` — `request_digest TEXT NOT NULL DEFAULT ''`。
- `courier-site/courier-desk.js` — 重放时比对 `request_digest`，不一致返回 `idempotency_conflict`。

**证据文件**：

- `courier-site/tests/worker.test.mjs`（`the same key with a different amount is refused, not answered with the first job`）
- `courier-site/tests/worker.test.mjs`（`the job keeps the digest of the transaction it accepted`）

**复核命令与实际输出**：

```text
$ node --test --test-name-pattern "the same key with a different amount" courier-site/tests/worker.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - the same key with a different amount is refused, not answered with the first job
# tests 1
# pass 1
# fail 0
exit=0
```

该测试内断言：`expectedFeeCents` 加 200 后重放 → `409`、`code=idempotency_conflict`、
`jobId` 仍指向首次 job、`recordedFeeCents` 为原金额、`reason` 写明原价 `$7.00`；
`store.listJobs(50)` 仍只有 1 条且 `feeCents` 未变；再按原请求重放仍为 `200 / replayed=true`。

```text
$ node --test --test-name-pattern "the job keeps the digest" courier-site/tests/worker.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - the job keeps the digest of the transaction it accepted
# tests 1
# pass 1
# fail 0
exit=0
```

---

## 声明 c：收据被改动一个数字后验签失败

**声明**：收据签名覆盖 `jobId / pizzaOrderRef / dropZone / parcelSize / itemCount /
feeCents / etaMinutes / createdAt`（顺序与字段集固定）；对任意已签字段（例如
`feeCents` 改 1 分钱）做修改后，`verifyReceipt` 返回 `false`。收件人姓名、电话、地址、
备注与可变状态不在签名载荷内，也从不进入收据。

**实现位置**：`counter-kit/receipt.js`（`receiptPayload`、`verifyReceipt`）；
站点副本 `courier-site/receipt-crypto.js` / `pizza-site/receipt-crypto.js`。

**证据文件**：

- `counter-kit/tests/receipt.test.mjs`（`changing any signed fact breaks the signature`）
- `courier-site/tests/worker.test.mjs`（`a job receipt carries no name, phone, address or note`）
- 离线可运行示例（见下文「声明 c 补充：离线验签示例」）

**复核命令与实际输出**：

```text
$ node --test --test-name-pattern "changing any signed fact" counter-kit/tests/receipt.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - changing any signed fact breaks the signature
# tests 1
# pass 1
# fail 0
exit=0
```

该测试逐一改动每个被签字段（含 `feeCents` 加 1），断言 `verifyReceipt` 均为 `false`，
而未改动的原件为 `true`。

```text
$ node --test --test-name-pattern "a job receipt carries no name" courier-site/tests/worker.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - a job receipt carries no name, phone, address or note
# tests 1
# pass 1
# fail 0
exit=0
```

---

## 声明 c 补充：离线验签示例

**文件**：`counter-kit/examples/verify-receipt.mjs`；用法说明见
`counter-kit/README.md` 的「Offline verification (no network) — 离线验签（无需联网）」小节。
样例收据与公钥由示例自身调用 `generateKeyPair` / `createSigner` 生成（`--print-sample`
可重新生成新样例），私钥丢弃，不使用线上真实收据，也不含访客信息。

**复核命令与实际输出**：

```text
$ node counter-kit/examples/verify-receipt.mjs
offline sample receipt J-EXAMPLE-0001 (fee 450 cents, kid lhktrjcsmx5kq1y7)
verifyReceipt -> true
```

按脚本注释把 `SAMPLE_RECEIPT` 的 `feeCents` 从 `450` 改成 `451`（改一位）后重跑，
再还原：

```text
$ node counter-kit/examples/verify-receipt.mjs
offline sample receipt J-EXAMPLE-0001 (fee 451 cents, kid lhktrjcsmx5kq1y7)
verifyReceipt -> false
```

---

## 声明 d：线上对账页的收据全部验签通过

**声明**：披萨站对账页（`pizza-site/receipt-ledger.js` 的 `readLedger`）读取的同一公开
数据源——`https://conveyor-courier.pages.dev/api/pubkey` 的已发布公钥与
`/api/jobs?limit=20` 的收据列表——用 `@niuzisen/counter-kit` 逐条验证，全部通过；
没有 `changed` / `no-key` / `unsigned`。

**实现位置**：`tools/verify-public-receipts.mjs`（新增）。它按对账页同样的方式读键与
收据，逐条调用 `counter-kit/index.js` 的 `verifyReceipt`，打印 `kid`、`createdAt`、
`verdict` 与计数，仅在所有收据都验签通过且列表非空时退出码为 0。

**证据文件**：

- 脚本：`tools/verify-public-receipts.mjs`
- 原始输出：`docs/raw-verify-public-receipts-2027-01-01.txt`

**复核命令**：

```text
$ node tools/verify-public-receipts.mjs
```

**实际输出**（全文见 `docs/raw-verify-public-receipts-2027-01-01.txt`，此处保留首尾与计数行）：

```text
git HEAD 9855917 (dirty)
verify-public-receipts 2027-01-01T01:14:49.016Z
desk https://conveyor-courier.pages.dev
kit @niuzisen/counter-kit (this repository's counter-kit/)
GET /api/pubkey -> 200
keys published: 2 [a2ojpdxvnryk8cvh, e9tenikxahzfu45m]
GET /api/jobs?limit=20 -> 200
receipts read: 20
J-9cc39163-5f5c-4962-b7cf-e01cae7c8488 kid=a2ojpdxvnryk8cvh createdAt=2026-12-20T09:28:12.683Z verdict=verified
...（其余 19 条均为 verdict=verified，完整 20 条见原始输出文件）
J-f754cc04-fec1-45c1-ade0-547c393a8f84 kid=a2ojpdxvnryk8cvh createdAt=2026-12-15T02:51:14.635Z verdict=verified
counts: verified=20 changed=0 no-key=0 unsigned=0
PASS: 20/20 receipts verified against the published key(s).
```

说明：原始输出生成时，本项新增的两个文件（`tools/verify-public-receipts.mjs`、
`docs/raw-verify-public-receipts-2027-01-01.txt`）尚未提交，故首行标 `(dirty)`；
脚本内容与随后提交的版本一致。键列表中有 2 把已发布公钥（当前活动钥
`a2ojpdxvnryk8cvh` 与轮换前的 `e9tenikxahzfu45m`），本次读到的 20 条收据均由前者签名并验签通过。

---

## 声明 e：访客个人信息不进入收据与公开读接口

**声明**：派单的访客详情（姓名/电话/地址/备注）只落在 desk 的 job 行里；收据载荷、
`/api/jobs` 列表与按幂等键的结果读都不携带这些字段。收据只覆盖预订事实。

**证据文件**：

- `courier-site/tests/worker.test.mjs`（`a job receipt carries no name, phone, address or note`）
- `courier-site/tests/worker.test.mjs`（`a recorded dispatch carries a verifiable receipt that a replay does not re-sign`）

**复核命令与实际输出**：

```text
$ node --test --test-name-pattern "a recorded dispatch carries a verifiable receipt" courier-site/tests/worker.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - a recorded dispatch carries a verifiable receipt that a replay does not re-sign
# tests 1
# pass 1
# fail 0
exit=0
```

该测试断言收据里不含 `customerName / phone / address / note`；重放返回同一签名、同一
job 号，且用 `/api/pubkey` 发布的公钥可验证；状态推进后收据仍可验证（`status`/`updatedAt`
不在签名内）；`/api/jobs` 返回的是同一份已签收据。

---

## 声明 f：公钥同时以 `/.well-known/jwks.json`（JWK Set）发布，与 `/api/pubkey` 一致

**声明**：跑腿站 desk 在 `/.well-known/jwks.json` 以标准 JWK Set（RFC 7517）形式发布与
`/api/pubkey` **相同的 kid、相同的公钥材料（`kty`/`crv`/`x`/`y`）与相同顺序**，不含私钥
`d`；两条路径由同一个 worker handler 回答，均返回 `200` 且 `Access-Control-Allow-Origin: *`。
JWK Set 每项用 RFC 7518 的 `alg: "ES256"`、`use: "sig"`；`/api/pubkey` 保持原格式
（`ok: true`、`alg: "ECDSA-P256-SHA256"` 与 `keys` 数组）。

**实现位置**：

- `courier-site/worker/index.js` — `jwksFrom(published)`；`handle()` 中
  `path === "/api/pubkey" || path === "/.well-known/jwks.json"` 共用同一公开通道。
- `tools/pack-pages.mjs` — 生成的 Pages 入口把 `/.well-known/jwks.json` 路由到 desk
  handler，而不是静态资源。
- 测试：`courier-site/tests/worker.test.mjs`（`the well-known JWK Set publishes the same kids and key material as /api/pubkey`）、
  `courier-site/tests/pages-pack.test.mjs`（Pages 入口路由断言）。

**复核命令与实际输出**：

```text
$ node --test --test-name-pattern "the well-known JWK Set" courier-site/tests/worker.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - the well-known JWK Set publishes the same kids and key material as /api/pubkey
# tests 1
# pass 1
# fail 0
exit=0
```

```text
$ node --test --test-name-pattern "the generated Pages entry" courier-site/tests/pages-pack.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - the generated Pages entry sends /api/* to the desk and the rest to the assets
# tests 1
# pass 1
# fail 0
exit=0
```

两地址内容一致的实际比对（用临时生成的签名密钥直接调用 worker handler，kid 因每次
运行随机生成而异；断言为 `kid`/`kty`/`crv`/`x`/`y` 逐字段相同）：

```text
$ node --input-type=module -e '
import { handle } from "./courier-site/worker/index.js";
import { generateKeyPair } from "./courier-site/receipt-crypto.js";
import { createSigner } from "./courier-site/worker/receipt-signer.mjs";
const pair = await generateKeyPair();
const signer = await createSigner({ privateJwk: pair.privateJwk });
const req = (p) => new Request("http://localhost:8086" + p, { headers: { Origin: "http://evil.example" } });
const a = await handle(req("/api/pubkey"), null, undefined, signer);
const b = await handle(req("/.well-known/jwks.json"), null, undefined, signer);
const pa = await a.json(), pb = await b.json();
console.log("GET /api/pubkey ->", a.status, "ACAO", a.headers.get("Access-Control-Allow-Origin"));
console.log("GET /.well-known/jwks.json ->", b.status, "ACAO", b.headers.get("Access-Control-Allow-Origin"));
console.log("kids /api/pubkey:", pa.keys.map(k=>k.kid).join(","));
console.log("kids /.well-known/jwks.json:", pb.keys.map(k=>k.kid).join(","));
const same = pa.keys.every((k,i)=>["kid","kty","crv","x","y"].every(f=>k[f]===pb.keys[i][f]));
console.log("same kid+kty+crv+x+y, same order:", same, "count:", pb.keys.length);
console.log("jwks entry fields:", Object.keys(pb.keys[0]).join(","), "d present:", "d" in pb.keys[0]);
'
GET /api/pubkey -> 200 ACAO *
GET /.well-known/jwks.json -> 200 ACAO *
kids /api/pubkey: 91csrh9iyqve9bac
kids /.well-known/jwks.json: 91csrh9iyqve9bac
same kid+kty+crv+x+y, same order: true count: 1
jwks entry fields: kty,crv,x,y,kid,use,alg d present: false
```

**部署状态（重要）**：本项按约束不部署线上。截至 2027-01-01 运行 `curl` 时，
`https://conveyor-courier.pages.dev/.well-known/jwks.json` 仍由静态回退命中页面
（`status=200 content-type=text/html`），而 `/api/pubkey` 为 `200` JSON。主 agent 部署
courier 站后，该地址应返回 `application/json` 且 kid 与 `/api/pubkey` 一致，复核命令：

```text
$ curl -s https://conveyor-courier.pages.dev/.well-known/jwks.json
$ curl -s https://conveyor-courier.pages.dev/api/pubkey
```

---

## 声明 g：工单标记「由访客在跑腿站窗口确认」

**声明**：跑腿 desk 在工单首次写入时记录 `confirmedInWindow`：来自伙伴窗口路径
（请求带 `source: "partner"`，即披萨站调用伙伴网络 → 跑腿站 bridge → 访客在跑腿站窗口
核对费用并填写自己的姓名/电话/地址后确认）的工单为 `true`；不带该来源的工单（如页面自带
示例工单 `J-DEMO-1`）为 `false`（旧记录/未记录同读作 `false`，页面文案为
`Not recorded`）。标记随 `POST /api/dispatch`、`GET /api/jobs`、`GET /api/jobs/:id`、
`GET /api/dispatch/outcome` 返回，重放保留首次标记；它不进入签名收据载荷，旧收据与
新收据验签都不受影响。对账页收据表与跑腿站工单台/按号查询均显示该标记。方案文档见
`docs/visitor-confirmed-window-flag.md`。

**实现位置**：

- `courier-site/worker/migrations/0003_confirmed_in_window.sql` 与 `worker/schema.sql`
- `courier-site/worker/d1-store.js`（`putJob` / `jobOf`）
- `courier-site/courier-desk.js`（`confirmedInWindow(args)` 与 `receipt()` 的字段）
- `courier-site/receipt-ledger.js`（与 `pizza-site/receipt-ledger.js` 逐字节同步）
- `courier-site/script.js`（工单列表与按号查询文案）

**复核命令与实际输出**：

```text
$ node --test --test-name-pattern "a partner-window dispatch records the visitor-confirmed mark" courier-site/tests/worker.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - a partner-window dispatch records the visitor-confirmed mark, and a direct one does not
# tests 1
# pass 1
# fail 0
exit=0
```

```text
$ node --test --test-name-pattern "the drawn ledger shows the booking" courier-site/tests/receipt-ledger.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - the drawn ledger shows the booking and the verdict, and no visitor detail
# tests 1
# pass 1
# fail 0
exit=0
```

```text
$ node --test --test-name-pattern "the job desk and lookup draw the visitor-confirmed mark" courier-site/tests/agentified.test.mjs 2>&1 | grep -E "^(ok|not ok|# (tests|pass|fail))"; echo "exit=${PIPESTATUS[0]}"
ok 1 - the job desk and lookup draw the visitor-confirmed mark
# tests 1
# pass 1
# fail 0
exit=0
```

---

## 声明 h：站点自带通道（免费，无访客密钥）可在线上完成一次跨站派单，收据可验签

**声明**：在线上两站、不改任何代码、浏览器不带访客密钥的条件下，访客从披萨站下单、
询价、授权运费、同意联系跑腿站，到跑腿站自己的窗口里填写并确认，跑腿站落单并签发收据，
披萨站对账页与仓库脚本都能用已发布公钥验签通过；该工单带「由访客在跑腿站窗口确认」标记。

**实现位置**：无代码改动。本项是对既有链路在模型通道切换（提交 `9d664a3`，上游改为
`deepseek-v4.1-flash-1214`）之后的线上复核。

**证据文件**：`docs/raw-free-channel-dispatch-2027-01-02.txt`（HEAD `643ebd1`，工作区干净；
含运行条件、流程页面文字、公开读接口字段、对账页计数与脚本全文输出）。

**复核命令**：

```text
$ node tools/verify-public-receipts.mjs
```

浏览器复核：打开 `https://conveyor-pizza.pages.dev/#receipts`，点 "Read the courier desk's receipts"。

**实际输出**（节选，全文见证据文件）：

```text
GET /api/jobs?limit=20 -> 200
J-bd1e2199-adb9-4357-8cf8-cd2a959bddd2 kid=a2ojpdxvnryk8cvh createdAt=2027-01-02T03:27:25.586Z verdict=verified
counts: verified=20 changed=0 no-key=0 unsigned=0
PASS: 20/20 receipts verified against the published key(s).
```

披萨站对账页同一时刻显示：`20 verified of 20 · 0 not signed · 0 not matching · 0 with an unpublished key`；
工单 `J-bd1e2199-adb9-4357-8cf8-cd2a959bddd2` 一行为 "Confirmed in window: In the courier window"、
"Verified — The signature covers this job, parcel and fee."。

**边界说明**：

- 工单 `J-bd1e2199-…` 由跑腿站窗口（`bridge/dispatch-window.js`，请求带 `source: "partner"`）创建，
  公开读接口返回 `confirmedInWindow: true`；该字段表示"经伙伴窗口路径、由访客在该窗口确认"，
  不是签名内容的一部分，也不是对访客身份的证明。
- 本次没有记录到窗口内 `POST /api/dispatch` 的状态码（窗口在 90 秒回合预算到期时关闭）；
  首次 201 / 重放 200 由声明 a 的测试覆盖。
- 访客在窗口填写的姓名、电话、地址只到跑腿站，不进入披萨站、收据与公开读接口（声明 e）。

---
