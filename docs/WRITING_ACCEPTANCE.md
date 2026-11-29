# 创作闭环验收

首轮校准使用 `v1.7.40`（`f6452a0`）。工作树中的采集工具可通过 `WRITING_APPLICATION_DIR` 重放另一个提交的应用代码。生产命令核对 GitHub Production deployment 的 SHA 和本地应用代码，避免把不同版本的请求混入同一轮验收。

## 固定夹具

```sh
npx playwright install chromium
npm run test:writing:fixture
```

浏览器操作实际的阅读器组件，生成、计划、质检、修订和提示词接口运行应用处理器。数据库边界使用内存存储，模型响应使用固定正文。采集点位于 AI SDK 发出 OpenAI-compatible 请求的位置，保存完整的 system 和 user 消息、模型参数、计划、检查清单、正文范围和回读证据。CI 执行这一入口与语料验证。数据库迁移和保存凭据由现有数据库测试覆盖。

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

把 OpenCode Go 凭据提供给执行环境。两例必须先确认正文和思考模式。探针遇到空正文等失败时，可用 `--retry-probe` 原样重试，并保留失败记录。

```sh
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
