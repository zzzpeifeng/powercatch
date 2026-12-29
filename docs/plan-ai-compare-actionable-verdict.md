# AI 对比可执行结论 - 技术方案 Plan v1.0

> **功能**: 把「AI 对比」从一份差异说明，改成抓包场景里能直接用的判断：两次调用在业务上是否一致、差在哪、下一步做什么
> **状态**: Plan v1.0（阶段 1 已实现，阶段 2 未开工）
> **分支**: `cursor/ai-compare-actionable-verdict`
> **工作量评估**: 中（约 4–5 人天，分四段，每段可单独上线）
> **依赖**: 现有 `diff-engine.ts`、`ai-service.ts`、`CompareResult.vue`。不依赖 AI 代码分析
> **优先级**: P1
> **日期**: 2026-11-11

---

## 1. 背景与问题

当前链路已经把 `computeDiff()` 的结果注入 Prompt（见 `docs/plan-ai-compare-diff-integration.md`），并有忽略规则、智能忽略弹窗、流式输出和失败降级。对照实际抓包，仍然答非所问。

| 场景 | 用户要的判断 | 现在的结果 |
|---|---|---|
| 双端对照 | 同一订单，iOS / Android 业务结果是否一致 | traceId、deviceId、cookie 占满差异；列表换序后每一行都像改过 |
| 版本回归 | 预发对线上，有没有不该出现的业务变化 | host、签名一变，概览把整条 URL 标成不同；没有「仅噪声 / 有业务差异」 |
| 失败定位 | 200 对 400，是请求带错了还是服务端算错了 | 报告按金额、状态来写，不先看 `code` / `msg` 和请求体 |
| 列表与结算 | 购物车、优惠行有没有漏行、错价 | 数组按下标比；`"14.03"` 和 `14.03` 被当成类型变化 |

代码上对应四处：

1. `diffJsonRecursive` 对数组只按下标对齐（`src/services/diff-engine.ts`）。
2. `serializeDiffForPrompt` 按文档顺序截断 200 条，噪声会挤掉金额。
3. `CompareResult.analysis` 是自由 Markdown。没配 API、或解析失败时，降级文案只有「N 处差异维度」。
4. `cacheKey` 只用 body 前 200 字符加长度。后半段不同会命中旧结论。
5. 忽略规则是全局一份。`stripJsonPath` 不进入数组，点「忽略」对 `list[0].price` 这类路径实际删不掉。

本计划不重写对比。每一段都叠在现有 `executeCompare()` 上。

---

## 2. 目标与非目标

### 2.1 目标

1. 有稳定业务键的数组先配对再比较。换序不再变成整行删除再整行新增。
2. 差异在进模型之前分成噪声、可疑、业务。200 条预算只留给后两类，状态码、错误码、金额不被截掉。
3. 界面先给出四档结论和条目。模型只解释引擎已经列出的条目，不另找差异。
4. 方法、路径或 GraphQL operation 不同时先警告。忽略规则按接口保存。
5. 响应有业务差异时，单列请求侧可能原因。同一路径可以批量配对并汇总。

### 2.2 非目标

- 不改 AI 代码分析，不从结论跳进仓库。
- 不删除用户自定义 Prompt。`{diff_result}` 继续可用，新增 `{classified_diff}`。
- 不做 WebSocket 帧对比。
- 不把 body 字段自动写进忽略规则。header / query 的确定性噪声可以建议，body 仍由人确认。
- 不在本计划里改大响应体截断（功能清单 #4）。超过 1MB 仍走现有原始报文回退。

---

## 3. 总流程

```
两条 CaptureRequest
  │
  ├─ 配对检查（阶段 3）：method / path / GraphQL operationName
  │
  ├─ applyIgnoreRules（全局规则 + 该 host+path 的规则）
  │
  ├─ computeDiff
  │     数组按业务键对齐
  │     URL 拆成 host / path / query
  │     每条 delta 标注 noise | suspect | business
  │
  ├─ 引擎结论（不调用模型）
  │     verdict + findings + noiseCount
  │
  ├─ 模型只解释 findings（阶段 2）
  │     失败则直接用引擎结论
  │
  └─ CompareResult
        verdict 立即展示
        analysis 作为补充说明
```

阶段 1 交付引擎和缓存。阶段 2 交付结论 UI。阶段 3、4 互不阻塞，都依赖阶段 1 的分级。

---

## 4. 阶段 1：差异事实

只改引擎和缓存，不改模型调用方式。做完后现有 Markdown 报告的输入已经变干净。

### 4.1 数组按业务键对齐

**文件**: `src/services/diff-engine.ts` 的数组分支。

元素是对象，且双方都具备同一个键、键值为字符串或数字、键值在各自数组内唯一时，按该键配对。键的尝试顺序：

`sku` → `lineId` → `lineItemId` → `variantId` → `productId` → `code` → `id`

任一条件不满足（缺键、重复键、非对象元素）时，该数组仍按下标比，行为与现在一致。

配对结果：

- 两边都有的键：递归比较字段，路径写成 `list[sku=ABC].price`。
- 只在一侧的键：整行 `added` 或 `removed`，路径写成 `list[sku=ABC]`。

`stripJsonPath` 今天遇到数组段会放弃。阶段 1 同时改「一键忽略」：路径里含 `[` 时，写入的规则用 `*.<叶子字段名>`，而不是 `list[0].price`。通配删除已由 `deleteByLeafKey` 支持。精确路径忽略的行为不变。

### 4.2 差异分级

新增纯函数 `classifyDelta(delta, dimension)`，返回 `noise | suspect | business`。规则放在 `diff-engine.ts`，供序列化和阶段 2 的引擎结论共用。

**噪声**

- Header 名（大小写不敏感）：`date`、`expires`、`etag`、`last-modified`、`x-request-id`、`x-trace-id`、`x-b3-traceid`、`x-b3-spanid`、`traceparent`、`cf-ray`、`server-timing`
- Query 名：`timestamp`、`t`、`nonce`、`signature`、`sign`、`_t`
- Body 叶子名：`traceId`、`requestId`、`spanId`、`createdAt`、`updatedAt`、`timestamp`，以及以 `At`、`Time`、`Url` 结尾的字段

不以「凡是 `*Id` 都是噪声」处理。`id` 在这里是对齐键，字段值不同应表现为不同的行，而不是被藏起来。

**业务**（叶子名或维度命中即业务，优先于噪声）

- 维度本身：状态码
- 叶子名：`code`、`msg`、`message`、`errorCode`、`status`、`financialStatus`、`fulfillmentStatus`、`payStatus`
- 金额：`price`、`amount`、`payAmount`、`refundAmount`、`total`、`totalTax`、`totalDiscounts`、`finalPrice`
- 数量：`quantity`、`count`、`fulfillableQuantity`
- 对齐之后的数组长度变化（整行 added / removed）

**可疑**：以上都不是。

数字与数字字符串在数值相等时（`14.03` 与 `14.030`）不产生 delta。类型仍然不同、但数值不等时，标为业务，并在 delta 上注明「精度或类型」。

### 4.3 送给模型的文本

`serializeDiffForPrompt` 改为三段，预算 200 只计业务和可疑：

```text
[结论草稿] 有业务差异 | 业务 2 | 可疑 1 | 噪声 37（已省略）
[业务差异]
~ 响应体 list[sku=ABC].price: "14.03" → 14.05
[可疑差异]
~ 响应体 data.currency: "USD" → "HKD"
[噪声] 37 处已省略（traceId、createdAt、x-request-id 等）
```

先写完所有业务条，再写可疑条。噪声只留计数和最多 8 个字段名样例。

新增模板变量 `{classified_diff}`，内容就是这段文本。默认模板 V1/V2 从 `{diff_result}` 改为 `{classified_diff}`。自定义模板未使用新变量时，`{diff_result}` 仍得到同一段分级文本，避免旧模板继续吃未分级的长列表。

### 4.4 缓存键

**文件**: `electron/services/ai-service.ts` 的 `cacheKey`。

body 参与哈希时使用全文的 sha256 前 16 位，不再使用「长度 + 前 200 字符」。模型、模板、忽略规则仍纳入 key。

### 4.5 阶段 1 完成标准

- 同一 `sku` 交换位置后，delta 里没有整行 removed + added，只保留真正变化的字段。
- 无稳定键的字符串数组仍按下标比，现有 diff 测试保持通过。
- 构造 200 条 `traceId` 差异再加 1 条 `price`，序列化结果里一定有 `price`，且噪声显示为计数。
- `14.03` 与 `14.030` 不出现在 delta 里。
- body 前 200 字符相同、后面不同的两次对比，缓存不命中。

### 4.6 阶段 1 测试

放在 `src/services/__tests__/diff-engine-qa-extra.test.ts` 旁，新增 `diff-engine-classify.test.ts`。缓存键用 `electron/services/__tests__/ai-compare-tier3.test.ts` 补一条。

---

## 5. 阶段 2：可执行结论

### 5.1 数据结构

加在 `src/services/types.ts`，主进程和渲染进程共用。

```typescript
export type CompareVerdict = 'match' | 'noise-only' | 'business-diff' | 'incomparable'

export interface CompareFinding {
  severity: 'business' | 'suspect'
  dimension: 'status' | 'host' | 'path' | 'query' | 'request-header' | 'response-header' | 'request-body' | 'response-body'
  path: string
  valueA: string
  valueB: string
  action: 'investigate' | 'ignore' | 'check-request'
}

export interface CompareVerdictResult {
  verdict: CompareVerdict
  findings: CompareFinding[]
  noiseCount: number
  /** 模型对 findings 的简短说明；引擎兜底时用固定句式 */
  summary: string
}
```

`CompareResult` 增加可选字段 `verdictResult`。`analysis` 保留，作为补充说明。

引擎结论规则（`buildEngineVerdict`，放在 `diff-engine.ts` 或 `ai-service.ts`，必须是纯函数）：

| 条件 | verdict |
|---|---|
| 方法不同，或 path 不同 | `incomparable` |
| 至少一条业务 | `business-diff` |
| 没有业务、没有可疑，噪声为 0 | `match` |
| 没有业务，且存在可疑或噪声 | `noise-only` |

没有业务、但有可疑时仍用 `noise-only`，不新增第五档。findings 照常列出可疑条，summary 写明「没有明确业务字段变化，有 N 条待人工确认」。界面用 findings 的 `suspect` 行展示这些待确认项。

`action`：业务条为 `investigate`；可疑条为 `ignore`；维度是请求体或 query 时为 `check-request`。

findings 最多 30 条，业务在前。

### 5.2 模型只解释，不发现

System Prompt 改为：

- 输入是已经分级的差异和引擎结论。
- 禁止补充输入里没有的字段。
- 输出一个 JSON 对象：`summary`（中文，不超过 120 字）和 `notes`（与 findings 顺序对应的一句说明）。
- 不要求模型复述全部差异。

`executeCompare` 的顺序：

1. 计算分级 diff 和 `verdictResult`（summary 先用引擎句式）。
2. 立刻通过现有完成前的进度把 verdict 推到渲染进程。用户不等模型就能看到结论。
3. 再请求模型。流式内容进 `analysis`，结束时尝试解析 JSON，成功则替换 `summary`。
4. 模型失败、超时、或 JSON 解析失败：保留引擎 summary，`degraded: true`，`analysis` 里写明 AI 说明不可用。结论条不消失。

智能忽略：

- header / query 的噪声条目直接作为 `IgnoreSuggestion`，不再为它们调用模型。
- body 不自动建议。用户仍可在结构化差异里点「忽略」，数组路径按 4.1 落成 `*.叶子`。

### 5.3 界面

**文件**: `src/components/CompareResult.vue`

标题栏下方、现有概览条之上，增加结论条：

- `match`：一致
- `noise-only`：仅噪声，并写出噪声数量；若有可疑 findings，在同一条下列出
- `business-diff`：有业务差异，列出 findings 的路径和两边的值
- `incomparable`：不是同一接口

AI 分析 Tab 仍渲染 `analysis`。默认先看到结论，不需要读完 Markdown。

没有 API Key 时，`doCompare` 仍计算并展示 `verdictResult`，不弹「对比失败」。

### 5.4 阶段 2 完成标准

- 不配置 API Key，双端只差 `x-request-id` 时，结论是「仅噪声」。
- 同一对请求里有 `price` 变化时，结论是「有业务差异」，第一条是该价格路径。
- 模型返回无法解析的文本时，结论条仍在，并带降级标记。
- 结论条中的业务条数与结构化差异里标为业务的条数一致。
- header 噪声不再触发第二次模型请求。

---

## 6. 阶段 3：对比意图

依赖阶段 1 的分级，不依赖阶段 2 的模型。可以和阶段 2 并行，但界面文案一起改更省事，建议排在阶段 2 之后。

### 6.1 配对警告

**文件**: `src/views/MainView.vue`、`src/stores/request-store.ts`

点击对比时：

- `method` 不同，或 pathname 不同：对话框写明两边的方法与路径，提供「仍要对比」和「取消」。
- 两边都是 GraphQL（已有 `isGraphQLRequest` / `parseOperationName`）且 operationName 不同：同样警告。路径都是 `/graphql` 时不能只看 pathname。

取消则不调用 `executeCompare`。

### 6.2 交换基准

`checkedRequests[0]` 仍是基准 A。结论条提供「交换 A/B」。交换只反转展示和重新对比的入参顺序，不改列表勾选语义以外的存储。交换后重新跑阶段 1 的引擎结论；若已有模型说明，跟着重跑一次对比。

### 6.3 忽略规则按接口

现有全局 `compare_ignore_rules` 保留，作为兜底。

新增设置 `compare_ignore_rules_by_endpoint`：`Record<string, string[]>`，key 为 `host + pathname`（不含 query）。对比时 effective rules = 全局规则 + 当前接口规则。

结构化差异里点「忽略」，默认写入当前接口，不写入全局。设置页分两栏：全局、当前接口。设置页没有「当前请求」时，只编辑全局，并列出已保存的接口 key。

### 6.4 URL 拆开

`computeDiff` 的概览不再使用单一的 `URL`。改为 `Host`、`Path`、`Query` 三项。Query 里命中噪声名单的参数不进入业务差异；host 不同标为可疑，不单独把整条 URL 打成业务差异。

### 6.5 阶段 3 完成标准

- 两个 `/graphql`、operation 不同，点击对比会看到警告；取消后没有新的对比结果。
- 订单接口忽略 `id` 之后，商品接口的对比仍显示 `id` 差异。
- 只有 `signature`、`timestamp` 不同的两条 URL，概览里 Path 相同，Query 记在噪声计数里。

---

## 7. 阶段 4：原因与批量

### 7.1 请求侧可能原因

在阶段 2 的 `CompareVerdictResult` 上增加 `causeHints: CompareFinding[]`。

当响应体或状态码存在业务差异时，把本次请求体、query 里的业务差异放进 `causeHints`，`action` 固定为 `check-request`。它们不再和第二十条响应字段混在同一张列表的末尾。

结论条在业务差异下面加一组「先看请求」。200 对 400 时，错误码 findings 在前，`causeHints` 紧跟。

### 7.2 同一路径批量配对

入口放在对比结果标题栏：「对比此路径的全部配对」。范围是当前会话里、与所选请求 method + pathname 相同的请求。

配对：

- 两台设备都有：按 `clientIp` 分成两侧，按时间就近配对，多出来的不配。
- 只有一台设备：按时间相邻两两配对，作为发版前后的近似。

每一对只跑阶段 1 的引擎结论，不批量调用模型。汇总一行：`10 对中 3 对有业务差异，7 对仅噪声`。展开后是每对的 verdict 和第一条业务 finding。用户点某一对，再按现有按钮要模型说明。

批量超过 20 对时只取最近 20 对，并在汇总里写明已截断。

### 7.3 阶段 4 完成标准

- 状态码 200 对 400，且请求体 `sku` 不同：结论第一条是状态码或错误码，其下能看到请求体 `sku`。
- 同一路径 10 对里 3 对价格不同：汇总为「3 对有业务差异」，且这 3 对没有发起模型请求。

---

## 8. 改动文件

| 文件 | 阶段 | 改动 |
|---|---|---|
| `src/services/diff-engine.ts` | 1、3 | 业务键对齐、分级、序列化顺序、URL 拆分 |
| `src/services/types.ts` | 2、4 | `CompareVerdictResult`、`CompareResult.verdictResult`、模板变量 |
| `src/services/__tests__/diff-engine-classify.test.ts` | 1 | 对齐、分级、预算、数值相等 |
| `electron/services/ai-service.ts` | 1、2 | 缓存键、引擎结论先行、模型 JSON、忽略建议不再二次请求 header |
| `electron/services/__tests__/ai-compare-tier3.test.ts` | 1、2 | 缓存与降级仍返回 verdict |
| `src/components/CompareResult.vue` | 2、3、4 | 结论条、交换基准、批量入口 |
| `src/views/MainView.vue` | 3 | 配对警告 |
| `src/stores/request-store.ts` | 2、3 | 无 Key 也展示结论、交换、批量配对 |
| `src/stores/settings-store.ts` | 3 | 按接口保存忽略规则 |
| `src/views/SettingsView.vue` | 3 | 全局 / 接口两栏 |

不改 `electron/ipc.ts` 的通道名。`verdictResult` 跟在现有 `CompareResult` 里返回。

---

## 9. 实施顺序

1. 阶段 1 合并进本分支后再开始阶段 2。阶段 2 的 Prompt 依赖分级文本。
2. 阶段 2 上线后，阶段 3、4 可以分两个提交，互不依赖。
3. 每段都跑对应单测。阶段 2 结束时在界面上走通：仅噪声、有价格差异、模型失败三件事。本仓库没有浏览器自动化依赖时，用组件测试覆盖结论条文案，并在 PR 里写明手工点过的三条路径。

---

## 10. 风险

| 风险 | 处理 |
|---|---|
| 业务键猜错，把不该配对的行配在一起 | 键值必须唯一；不唯一就退回下标。键顺序里不把宽泛的 `name` 算进去 |
| `*.price` 忽略过宽 | 只在用户点击数组路径的「忽略」时写入，并在提示里写明「此接口所有 price」 |
| 模型仍输出 Markdown，解析失败 | 结论不依赖解析。失败只影响 summary 的措辞 |
| 流式输出与 JSON 结论抢同一个文本框 | 结论条看 `verdictResult`。流式文本只进分析 Tab |
| 批量对比把主进程打满 | 批量不调用模型，上限 20 对 |
