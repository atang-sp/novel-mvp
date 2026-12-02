# 创作引擎 P0 验收

基线为远端 `main` 上的 v1.7.46（`ebc8e8bb61d927d439a8f7ebaa1e4096263c0543`）。固定复现语料见 `tests/fixtures/creation-engine-p0.cjs`。

## 基线复现

在应用代码仍为基线时运行 `node --test tests/creation-engine-p0.test.cjs`。两项断言均按预期失败。用例经过实际生成和普通保存路由，在 OpenAI-compatible SDK 请求边界捕获消息，并使用隔离 PostgreSQL 执行保存。

| 样本 | 生成请求 | 普通保存质检请求 | 保存结果 |
| --- | --- | --- | --- |
| 东门改向 | 无规划调用，旧节拍“找出西门失火的原因”仍在 | 旧节拍仍是计划判据，东门新节拍缺失 | `REVIEW_REQUIRED` |
| 第 4 章辨认黄铜钥匙 | 包含第 1 章“三道斜纹”的确立事实 | 加入 40 条近期巡船记录后缺失该事实 | `REQUIREMENTS_UNVERIFIED`，无通过凭据且正文未写入 |

## 实现与确定性验收

- `generate` 和 `generate/stage` 把新的作者改向交给原章节规划器。规划器列出要替换的旧节拍及回收点。服务端保留其余项，并校验已完成项引用的草稿原句。一轮改向的计划只在该轮和暂停恢复时用于生成，普通保存仍能检查该轮正文。章末改向沿用现有指令范围。旧计划清除后会重新规划。独立承诺继续通过连续性质检。
- 生成快照关联本轮计划和引用。普通保存用同一份计划和正文范围，核对新增项必须从断点后的适用正文引证。旧目标里独立且与新指令冲突的条款可由规划器逐字标记为已取代，相容条款继续适用。
- 明确引用和手选条目优先进入规划及正文，用稳定 ID 绑定到保存质检。质检重读当前章节并核对短引文。生成快照只保留标识、显示内容和来源版本。旧章已变且来源不足时，普通保存显示待核实。相似物件、同名物件的来源和别名在事实核验中参与消歧。历史草稿用当前档案重建引用。
- 提示词面板按实际生成记录显示关键设定和来源章号，并提供下次生成的补选。已有的独立确认跳过路径会把正文保存为 `skipped`，阅读页显示「未经质检通过」。

`npm run test:db:local` 在隔离 PostgreSQL 应用 43 项迁移。新增迁移增加可空的生成快照字段，早期快照可继续读取。浏览器五章验收完成旧章白蜡改绿蜡、连续性重建、第 3 章补选绿蜡及面板来源回读、第 5 章到期承诺先拦后存。固定模型回放与真模结果分别记录。

```sh
node --test tests/creation-engine-p0.test.cjs
node scripts/writing/creation-engine-p0.cjs fixture
npm test
npx tsc --noEmit
npm run lint
npm run build
npm run test:db:local
npm run test:ui
npm run test:p0-ui
npm run test:writing:fixture
node scripts/writing/five-chapters.cjs
node scripts/writing/chapter-prompt-history.cjs
node scripts/writing/chapter-prompt-history.cjs --tag
```

本机运行浏览器夹具时使用 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/google-chrome-stable`。隔离构建使用 CI 中的合成环境变量。两份合规稿均签发 `passed` 凭据并逐字回读正文，两份不合规稿均返回 `REVIEW_REQUIRED`。全流程实际请求、凭据和提交证据见 [固定回放](../.test-artifacts/writing/creation-engine-p0-fixture/fixture.json) 与 [五章浏览器回放](../.test-artifacts/writing/five-chapters/evidence.json)。

## 真实模型配对

固定模型为 `deepseek-v4.1-flash`，关闭思考。正文输出上限 2,048 tokens，规划 1,200 tokens，提取和保存质检各 8,000 tokens。复现样本文件 SHA-256 为 `2eea6fad490b43641753dc4acb93c3b3c4c943383498ad3d8f7d6eacf729559e`。每个版本运行两轮东门改向及两轮黄铜钥匙正文，再将一份预先固定的合规稿和一份违背要求的对照稿送入各自的实际保存入口。两臂使用同一份固定文本评估保存结果。生成正文按原要求独立评读。

```sh
WRITING_APPLICATION_DIR=/path/to/v1.7.46 node scripts/writing/creation-engine-p0.cjs baseline
WRITING_P0_ARTIFACTS=creation-engine-p0-live-final node scripts/writing/creation-engine-p0.cjs candidate
```

真实模型运行从环境读取 `OPENCODE_GO_API_KEY`。基线原始请求与正文见 [v1.7.46 配对记录](../.test-artifacts/writing/creation-engine-p0-live/baseline.json)，中间候选见 [7ba666b 配对记录](../.test-artifacts/writing/creation-engine-p0-live/candidate.json)，最终引擎候选见 [d8e8fdd 配对记录](../.test-artifacts/writing/creation-engine-p0-live-final/candidate.json)。

| 指标 | v1.7.46 `ebc8e8b` | 真模候选 `d8e8fdd` |
| --- | ---: | ---: |
| 东门改向逐条遵循 / 整轮全遵循 | 4/6 · 0/2 | 5/6 · 1/2 |
| 两场景逐条遵循 / 整轮全遵循 | 8/10 · 2/4 | 9/10 · 3/4 |
| 东门续写兑现签字笔承诺 | 0/2 | 1/2 |
| 旧冲突节拍仍在生成请求 / 保存判据 | 2/2 · 2/2 | 0/2 · 0/2 |
| 黄铜钥匙事实命中生成 / 保存请求 | 2/2 · 0/2 | 2/2 · 2/2 |
| 生成通过旧纹路识别物件 / 质检完成有效事实对照 | 2/2 · 0/2 | 2/2 · 2/2 |
| 完整质检中的合规稿误拦 | 1/1 | 0/2 |
| 完整质检中的违背要求稿漏放 | 0/0 | 0/2 |
| 合规稿实际正常保存 / 违背要求稿实际保存 | 0/2 · 0/2 | 2/2 · 0/2 |
| 生成未完成 / 保存质检未完成 | 0/4 · 3/4 | 0/4 · 0/4 |
| 含规划的生成首字 P95（秒，n=4） | 4.98 | 9.62 |
| 含规划的生成总耗时 P95（秒，n=4） | 95.43 | 35.21 |
| 保存质检端到端 P95（秒，n=4） | 220.01 | 45.66 |

东门样本逐条检查有无前往西门、余下场景是否留在东门、正文是否集中于档袋交接。写出独立的西门调查支线或省略档袋交接均使第三条失分。签字笔承诺单列。钥匙样本逐条检查三道斜纹及其是否用于识别指定物件。坏稿和好稿是独立的固定保存对照。生成输出每次都用于遵循评读。基线东门坏稿的模型质检达到 220 秒时限，两份钥匙稿缺少可核证事实，仍计入尝试分母。`0/0` 表示基线没有完整的坏稿质检。四组实际保存都读回凭据决定和章节记录。

按 SDK 时钟计算生成首字与总耗时，规划用时计入生成。P95 采用最近秩，四次测量时等于最大值。候选生成首字增加 4.64 秒（约 93%），超过 25% 和额外 3 秒的预算。两次东门改向的串行规划分别用了 5.06 和 6.32 秒。生成总耗时与普通保存质检总耗时的 P95 比基线低，但样本小且基线有一次质检超时。

| 输入 tokens | v1.7.46 | 真模候选 |
| --- | --- | --- |
| 东门生成，含规划 | 849，849 | 1,575，1,559 |
| 黄铜钥匙生成 | 4,702，4,702 | 4,743，4,743 |
| 东门保存质检调用 | 超时无 usage，3,590 | 3,997，3,987 |
| 黄铜钥匙保存质检调用 | 7,299，7,287 | 7,490，7,491 |

质检之前的要求提取两臂分别为 289、289、290、290 tokens。遮盖实际纹路的中性锚点、共用别名及阅读器重复传入原目标均在真模试跑后补充回归。引擎交付提交 `9528433` 用四组测得的模型回复重新运行实际路由，逐个比对完整 SDK 请求体并核验凭据和存储结果。最终提交没有额外实时模型延迟采样。`node scripts/writing/creation-engine-p0.cjs replay .test-artifacts/writing/creation-engine-p0-live-final/candidate.json` 可重跑。证据见 [交付版真模回复回放](../.test-artifacts/writing/creation-engine-p0-fixture/replay.json)。

生产和更大规模、不同模型的效果没有在此次隔离验收中验证。当前真模首字门槛未通过。
