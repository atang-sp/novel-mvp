# 创作闭环验收

首轮校准使用 `v1.7.40`（`f6452a0`）。工作树中的采集工具可通过 `WRITING_APPLICATION_DIR` 重放另一个提交的应用代码。生产命令核对 GitHub Production deployment 的 SHA 和本地应用代码，避免把不同版本的请求混入同一轮验收。

## 固定夹具

```sh
npx playwright install chromium
npm run test:writing:fixture
```

浏览器操作实际的阅读器组件，生成、计划、质检、修订和提示词接口运行应用处理器。数据库边界使用内存存储，模型响应使用固定正文。采集点位于 AI SDK 发出 OpenAI-compatible 请求的位置，保存完整的 system 和 user 消息、模型参数、计划、检查清单、正文范围和回读证据。CI 执行这一入口与语料验证。数据库迁移和保存凭据由现有数据库测试覆盖。

## 章节提示词回归

```sh
npx playwright install chromium
node scripts/writing/chapter-prompt-history.cjs
node scripts/writing/chapter-prompt-history.cjs --tag
```

隔离用例从阅读器生成第 1 章和第 8 章，再普通续写和覆盖旧目标续写各一次。通过请求 ID 核对 SDK 消息、真实迁移后的本地数据库快照、草稿和已保存章节的回读，以及面板逐条展开的原文。用例覆盖未同步草稿、刷新、从云草稿恢复和正式保存。合成标记、提示词哈希和截图写入 `.test-artifacts/writing/chapter-prompt-history/`。

第 8 章的实际生成请求包含第 7 章持久化的物品归属，已保存的章末原句和事实证据原句均不进入生成快照。

在第 8 章草稿打开提示词面板后，用例切换到第 1 章查阅原文，再切回第 8 章核对本章的生成和续写。长篇阅读器测试同时覆盖按章号访问尚未加载到目录的章节。

`--tag` 使用标签创作的首章三阶段入口和自动章节计划。第 8 章允许读取作为既有大纲的第 1 章摘要，同时校验开篇要求、第 1 章指令和首章计划的标记均未进入第 8 章请求。该模式的证据写入 `.test-artifacts/writing/chapter-prompt-history-tag/`。

进阶创作用例在本地数据库实际删除云草稿后丢弃删除响应，复现已保存章节刷新后仍被当作草稿的情况。用例验证请求 ID 不同或云端查询失败时保留本机副本。云端查询恢复且已保存版本与草稿一致时，刷新后通过正式章节入口回读第 8 章的三条记录。

用例最后从隔离数据库移除中间一条提示词快照。面板显示缺失状态，保留另外两条记录的原始位置，并可展开核对第三条的实际模型消息。

## 生产浏览器

在专用账号上使用一份 Playwright storage state。请将登录态保存在工作树外，限制文件权限，并为专用账号保留至少七点额度。通过 `WRITING_PROD_ACCOUNT_EMAIL` 提供账号邮箱供运行前核对。若生产 SHA 已更新，先准备其独立 checkout 并保留已安装的 Node 依赖，然后指向它。

```sh
WRITING_APPLICATION_DIR=/path/to/production-checkout \
WRITING_PROD_STORAGE_STATE=/path/to/dedicated-storage-state.json \
WRITING_PROD_ACCOUNT_EMAIL=qa@example.com \
npm run test:writing:prod
```

每次运行创建一部私有合成作品。换浏览器上下文时只带登录 Cookie。脚本保存真实正文流、应用和边缘请求 ID、质检响应、提示词快照和重开后的章节信息。遇到失败时保留生产证据并跑同提交的隔离夹具，生产仍返回失败状态。已完成阶段生成的私有草稿或已保存章节可以用 `WRITING_PROD_RESUME_EVIDENCE` 指向已有生产证据继续。重开验收通过专用账号的只读权限直接比对已保存指令和原质检范围。证据目录为 `.test-artifacts/writing/`。已有浏览器可通过 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 复用。

## 真实模型 A/B

把 OpenCode Go 凭据提供给执行环境。发布后的应用代码可能已经超过首轮基线。此时由 `WRITING_APPLICATION_DIR` 指向安装了依赖的 `v1.7.40` 独立工作树，校准工具继续使用当前分支的版本。两例必须先确认正文和思考模式。探针遇到空正文等失败时，可用 `--retry-probe` 原样重试，并保留失败记录。

```sh
git worktree add --detach ../novel-mvp-writing-baseline v1.7.40
npm ci --prefix ../novel-mvp-writing-baseline
export WRITING_APPLICATION_DIR="$PWD/../novel-mvp-writing-baseline"
npm run test:writing:ab -- --probe --live
npm run test:writing:ab -- --live
npm run test:writing:ab -- --report
```

A/B 从同一份作者简报和固定断点进入实际续写、修订与普通保存前置检查。所用的进阶创作场景以固定的作者简报取代自动计划，普通创作的自动计划由上述闭环单独验收。两组共用相同的确认清单，只有被测 SDK 请求的思考参数切换。网关需返回预期模型，以及和请求模式一致的 reasoning 信号。响应可区分是否进行了思考，强度档位记录为请求参数。无法确认信号的配对不计入有效配对。每个样本三轮，同一环节和正文版本逐轮交换 off/low 的先后顺序。鉴权或额度失败会暂停，修复后可用相同命令续跑。进程异常退出时，确认 `run.lock` 记录的进程已结束后再移除锁文件。默认顺序执行，也可用 `--parallel 2` 等值减少总运行时间。比较延迟时记录所用并发度。

报告内有逐次输入、正文、保存前置决定、凭据、耗时和分母。误拦与漏放只统计完整质检，另外给出合规正文在所有实际质检尝试中的放行率。暂无法确认模式、超时、限流、空正文、未完成质检各自计数。

用报告生成的 `blind.json` 核对语义要求。按每条提供的规则看正文，记录 `passed`、正文中的逐字 `quote` 和简短 `reason`。写入同目录下的 `blind-labels.json`，以盲判 ID 为键，再运行 `--report`。报告会按环节和场景计算有效配对、重复改善、安全门禁和延迟预算。只给报告中满足全部门槛的环节与场景启用建议。

```json
{
  "盲判ID": {
    "passed": true,
    "quote": "正文中的逐字证据",
    "reason": "按该样本的盲判规则给出的理由"
  }
}
```

## 章间上下文配对

使用相同合成语料分别验证三种输入，凭据沿用本地 OpenCode Go 执行环境。

```sh
git worktree add --detach ../novel-mvp-lean-context-baseline a68abd7
npm ci --prefix ../novel-mvp-lean-context-baseline
WRITING_APPLICATION_DIR=../novel-mvp-lean-context-baseline node scripts/writing/serial-context.cjs --live
node scripts/writing/serial-context.cjs --final --live
node scripts/writing/serial-context.cjs --window --live
node --test tests/serial-context.test.cjs
```

基线配对在 AI SDK 的传输出口移除最近三章的正文和章末原文，逐条比对实际发送的消息，确认本章断点、指令顺序、模型、思考参数和输出预算相同。普通创作的正文对照使用冻结的计划响应，另跑真实规划对照。最终版运行实际应用模板。窗口对照使用最终版模板和两个未持久化的本章前段线索，对比现行窗口和末三段。去掉 `--live` 可以运行确定性替身。

521 tokens 是该批短合成正文样本的实测中位数。输入随所选设定卡、作者大纲、章节摘要、连续性事实、本章断点和每轮指令的长度变化。有效设定卡会传入名称、别名、正文和状态，章末持续指令会随尚在作用范围内的续写请求一并送达。

各轮 `captures.json` 位于 `.test-artifacts/writing/serial-context-*/`，含完整合成消息、正文、模型状态、provider token 用量、首个非空正文和响应结束时间。规划使用非流式请求，记录总耗时。生成与分段生成按请求 ID 对照 system、user 和原有提示词快照，规划消息在 SDK 采证中独立记录。对照失败或未完成的轮次会保留响应证据并返回非零退出状态。

## 2026-11-29 验收结论

生产闭环与隔离回放使用 `6fa1d8d`。专用账号在私有合成作品中完成暂停、换浏览器恢复云草稿、局部改向和章末持续改向。近义末句触发普通保存前置检查，提交返回 `REVIEW_REQUIRED`。显式修订与复评通过后正常保存，重开核对通过状态、正文哈希、章节 ID、7 条实际提示词和持久化指令范围。早期阶段生成曾用尽输出预算，过程质检也曾缺少可验证证据。验收从私有草稿检查点继续，最终用专用账号只读回查已存范围。

A/B 使用 `v1.7.40`（`f6452a0`）和实际模型 `deepseek-v4.1-flash`。24 个冻结样本完成 228 对、456 次正式尝试和语义盲判。因第二轮的先后顺序修正重跑了 52 次，原始记录随本地证据归档。冻结样本 SHA-256 为 `c90debd424ac33c527427fb7f5695d7c2877264045f810f487dc41e67a6b42d3`。响应里的思考信号用于核对开关，强度档位记录发送的参数。

| 环节 | 思考 | 遵循率 | 误拦 | 漏放 | 合规稿实际放行 | 质检未完成 | 首字 P50 / P95（秒） | 总时长 P50 / P95（秒） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 续写 | off | 62/72 | — | — | — | — | 1.15 / 1.68（n=72） | 8.92 / 12.37（n=72） |
| 续写 | low | 57/70 | — | — | — | — | 3.16 / 13.14（n=70） | 11.47 / 18.76（n=70） |
| 显式修订 | off | 7/12 | — | — | — | — | — | 2.13 / 5.52（n=12） |
| 显式修订 | low | 8/11 | — | — | — | — | — | 6.51 / 31.03（n=11） |
| 保存质检 | off | — | 2/63 | 4/70 | 61/72 | 11/144 | — | 11.26 / 15.44（n=133） |
| 保存质检 | low | — | 0/65 | 6/63 | 65/72 | 16/144 | — | 31.99 / 53.42（n=128） |

**维持现行思考策略。** 续写、修订和质检的有效配对分别为 70/72、11/12、121/144，延迟均超过预算。续写和修订各只有一个样本出现可复现净改善，质检为零。六个召回样本的必要事实在 36 次实际续写请求中均进入提示词。本轮失败主要表现为模型没有正确使用已提供的事实，未触发召回改造或提示词面板扩展。
