# 生成历史与跨设备恢复中心（P0-A）及首字延迟诊断与优化（P0-B）验收报告

## 1. 范围、基线与边界

- **基线版本**：主干 `main` / `origin/main` 提交 `7bb18ca8c1f880bb084350348193c9fcccaade3a`（PR #153，`web-v1.7.103`），对应 GitHub Production deployment `8661460090`（`2026-12-18 11:23:13 UTC`）。
- **历史只读基线窗口（非配对对照组）**：`2026-12-11 11:24 UTC` 至 `2026-12-18 11:24 UTC`（按 `generation_requests.reserved_at` 与 `kind='chapter'` 去重）。
  - 总预留请求：`100` 次；其中 `25` 次出现 `browser_disconnected`（`18` 次服务端 `finish:stop`、`7` 次取消；`18` 次中 `9` 次关联现存未撤回章节、`1` 次关联当前云草稿，两项存在重叠可能，其余无法直接判定是否丢稿）。
  - `first_prose` 有效样本：`91` 条，P50 `12.277 s`，P95 `113.297 s`。
  - **口径说明**：以上为跨版本混合流量，不得作为本次优化的配对基线；先前上线后首小时无新请求属于观测空白，不等同于零故障。
- **执行与脱敏边界**：
  - 全程在本地隔离环境（PGlite、合成故事夹具、模拟 provider、本地 Chromium Playwright）完成实施、修复与全量验证。
  - 严格遵守配额约束，未在额度暂停后再次发起 `--live` 付费模型调用，未动用生产库、生产作品、密钥或 Android 目录；未提交、未推送、未建 MR、未发布部署。
  - 工作区原有未跟踪文件 `docs/LONG_WRITING_ACCEPTANCE_188.md` 完整保留未动；本报告不记录密钥、用户身份、原始正文或完整提示词。

---

## 2. P0-A：生成历史与跨设备正文恢复中心

### 2.1 核心改动路径与数据库迁移

| 类别 | 文件路径 | 说明 |
|---|---|---|
| 数据库迁移 | `supabase/migrations/20261218000000_generation_history.sql` | 为 `generation_prompt_snapshots` 新增 `recovery jsonb`；新增 `generation_history_page` 索引；更新 `record_generation_prompt_snapshot`；新增 `story_generation_history`、`generation_recovery_base`、`restore_generation_draft` 受限 RPC 并仅授权 `authenticated`。 |
| 迁移注册 | `scripts/local-serial-db.cjs` | 注册 `20261218000000_generation_history.sql`，`migrationCount` 由 `+ 28` 递增至 `+ 29`。 |
| 恢复契约与校验 | `src/lib/history-recovery.ts` | 新增 `historyCandidate`，按服务端 `RecoveryBase` + 云草稿 + `generation_outputs` 验证基线 SHA-256 前缀、请求链、指令状态、分阶段指针、重复恢复、手改冲突与重叠去重，生成绑定版本与候选结果的 SHA-256 `token`。 |
| 快照写入 | `src/lib/record-generation-prompt.ts` | 为非 `variant` 请求持久化 `recovery` 元数据（`revision`、`hash`、`ids`、`state`、`prompt`、`throughEnd`、`next`、`refill`）。 |
| 请求入参校验 | `src/lib/generate-request-schema.ts`、`src/app/api/generate/route.ts`、`src/app/api/generate/stage/route.ts` | 校验并透传 `recovery`（含 `revision`、`throughEnd`、`next`、`baseState`）及基线内容/提示词用于哈希校验。 |
| 历史与恢复接口 | `src/app/api/stories/[id]/generation-history/route.ts` | `GET` 按 `(reserved_at, id)` 游标分页返回摘要（`Cache-Control: private, no-store`，不批量下发正文或系统提示词）；`POST` 同源 JSON 校验，支持预览计划（无 `token`）与确认写入（校验 `token` 并调用 `restore_generation_draft` 后回读核对）。 |
| 前端组件与入口 | `src/app/[locale]/stories/[id]/GenerationHistory.tsx`、`src/app/[locale]/stories/[id]/ReaderClient.tsx` | 独立「最近生成正文」弹窗，保留本地自动恢复；区分预览/复制/保留手改追加/恢复草稿/跳转已保存章节；安全解析 `localStorage` 并在 `401/403/5xx` 与 `409` 时区分提示。 |
| 多语言文案 | `messages/zh.json`、`messages/zh-TW.json`、`messages/en.json`、`messages/ja.json` | 补齐 4 种语言的 `GenerationHistory` 界面、状态、冲突与错误文案。 |
| 回归测试 | `tests/generation-history.test.cjs`、`tests/generation-status-browser.cjs` | 覆盖隐私隔离、游标分页、7 天过期边界、指令区间与手改重叠去重、补章隔离、SQL 直调安全及 7 个跨设备浏览器场景。 |

### 2.2 读链路、恢复语义与写入安全加固

1. **读链路与 7 天严格窗口**：
   - 以 `generation_requests (kind='chapter')` 为台账主表，按 `(reserved_at desc, id desc)` 游标分页，页长上限 `30`（RPC 查 `least(greatest(p_limit, 1), 31)` 判断 `more`）。
   - 仅返回脱敏摘要：时间、状态、是否请求取消、服务端耗时、净扣积分、请求当时章号、模式/阶段/补章标记、最多 240 字符指令摘要（仅展示真实存在的 `supplemental_instruction` / `chapter_instruction` / 非默认 `author_instruction`）、输出字符数与 `complete` 标记、是否关联当前草稿及现存未撤回章节号。
   - 正文保留严格按 `generation_outputs.updated_at > now() - interval '7 days'`（恢复基准与写入检查使用 `clock_timestamp() - interval '7 days'`），不依赖定时清理；摘要接口不返回正文，正文按需复用 `generation-status?includeOutput=1` 与 `read_story_generation_output`，`generation_outputs` 不对 `authenticated` / `anon` 开放直读。
2. **恢复语义与不可变前提**：
   - **可证明原稿（`conflict = false`）**：云草稿与快照记录的 `id`、`sequence`、`prompt`、`ids`、`baseState` 及基线前缀 `SHA-256` 完全一致时，若云端已有同请求部分草稿，则仅补齐缺失后缀并推进阶段/完结指令；若无草稿且为新章/阶段 1 首段，可新建云草稿。
   - **作者已手改冲突（`conflict = true`）**：仅对「未附着该 `requestId`、非分阶段、非补章、云端已有同 ID/章号/指令草稿且云端正文尚未包含候选正文」的普通生成，在展示原稿、新增高亮与追加后对比的前提下，由作者显式点击「保留手改并确认追加」；若作者手改内容与候选正文开头存在前缀延续或不少于 6 字符的尾首重叠，直接拒绝合并并降级为仅预览/复制，防止重复段落。
   - **重复恢复幂等与不可安全恢复场景**：已附着完整结果的请求不可再次恢复；运行中、无正文、非 `succeeded`、阶段不匹配、超 50000 字符上限、已关联已保存章节、旧记录缺少可验证元数据或云版本领先等场景均只提供完整片段预览与复制，禁止写入草稿，且恢复绝不触发模型、计费、自动存章或绕过质检（写入后调用 `invalidateDraftReview()`）。
3. **SQL 写入锁与防篡改加固（本次接续复核新增）**：
   - `restore_generation_draft` 持有 `stories` 行级 `FOR UPDATE` 锁并拦截在途批次/请求；检查 `generation_recovery_base`（含 7 天有效期、未保存入库、补章目标 `segmentId` 与 `visibilityVersion` 校验、普通生成 `sequence = last_allocated_sequence + 1`）。
   - 直接校验 `authenticated` 传入的 `p_local`：非空校验、`prompt` 必须与快照一致、`prior` 为空时 `p_revision` 必须为 `0`、禁止与 `coalesce(prior, '')` 相同的空写（重复写入）、强制校验追加后缀必须严格源自 `generation_outputs.content`（允许 `appendChapterProse` 前置 `\n\n` 与分阶段 `next` 末尾 `\n\n`）。最终委托 `save_story_draft` / `mutate_story_refill_draft` 执行 CAS 落库，API 层回读 `getCloudDraft` 并验证 `revision` 与内容一致。

### 2.3 P0-A 覆盖矩阵与红绿证据

- **红测基线（`/tmp/p0-red`）**：旧版 `7bb18ca` 上，设备 A 断流完成生成后，设备 B 虽可凭已知 `requestId` 调用状态读取，但无历史列表入口（点击「最近生成正文」超时失败：`waiting for getByRole('button', { name: '最近生成正文' })`）。
- **绿测覆盖矩阵**（`tests/generation-history.test.cjs` + `tests/generation-status-browser.cjs`）：

| 场景维度 | 验证内容与终端/数据库断言 | 视口/上下文 | 状态 |
|---|---|---|---|
| 首字前断流 + 新设备新章恢复 | 无 `localStorage`/`sessionStorage`，预览、复制、确认恢复、刷新回读、不触发布局外存章与复审、净积分 `-1` | 390×844，双独立 context | 通过 |
| 首字后部分正文 + 同章续写恢复 | 仅补齐缺失后缀，原稿片段不重复（`split(partial).length === 2`），指令范围与请求链完整 | 390×844，双独立 context | 通过 |
| 分阶段（Stage 2）断流恢复 | 保留阶段上下文，恢复后正确推进 `instruction_state.stage.number === 3` | 1280×844，双独立 context | 通过 |
| 跨设备作者手改保留与追加 | 保留手改原稿并追加候选后缀，展示对比后确认写入（`authorRevision + partial + unseen`） | 390×844，双独立 context | 通过 |
| 手改重叠防重 | 手改结尾与候选开头存在前缀或 ≥6 字重叠时拒绝合并，退回仅预览/复制 | 单元测试（`historyCandidate`） | 通过 |
| 重复恢复幂等 | 恢复成功后再次打开历史预览同一条目，仅提示「无法安全合并」，无恢复按钮 | 390×844，浏览器回归 | 通过 |
| 并发版本竞争与 7 天过期边界 | 确认前云草稿 `revision+1` 或 `generation_outputs.updated_at` 满 7 天时，服务端返回 `409` 并提示冲突/状态变化，拒绝覆盖 | 390×844 + PGlite | 通过 |
| 已保存章节跳转 | 恢复并模拟保存为第 2 章后，从第 1 章阅读态打开历史点击「查看已保存章节 2」准确跳转 | 390×844，浏览器回归 | 通过 |
| 补章隔离与可见版本绑定 | 补章不可恢复到书尾草稿；目标 `visibilityVersion` 不匹配返回 `409`；同目标重复提交返回 `409` | PGlite + route harness | 通过 |
| 权限隔离与 SQL 直调防御 | 非作者/跨作品返回 `null`；`authenticated` 直调 `generation_outputs` 或 `anon` 调 RPC 被拒；`authenticated` 直调 `restore_generation_draft` 伪造正文、篡改 `prompt`、非 0 初始版本或重复空写全部返回 `null` | PGlite（`role authenticated` / `anon`） | 通过 |

---

## 3. P0-B：首字延迟诊断与实际性能优化

### 3.1 核心改动路径

| 类别 | 文件路径 | 说明 |
|---|---|---|
| 服务端计时 | `src/lib/generation-timing.ts` | 单请求局部单调时钟（`performance.now()`），记录 `marks`、并发阶段独立 `measure`、外部 HTTP 尝试 `http[]`、每轮推理与首字增量 `rounds[]`，输出 `[generation.timing]`。 |
| 浏览器计时 | `src/lib/browser-generation-timing.ts`、`src/lib/chapter-generation-client.ts`、`src/lib/generation-events-client.ts`、`src/app/api/stories/[id]/generation-events/route.ts`、`src/app/[locale]/stories/[id]/ReaderClient.tsx` | 同标签页局部单调时钟记录 `headers`、`prose`（首个非空白正文增量）、`render`（草稿 React commit 后 effect，不保证物理绘制）、`end`；仅在终态事件上报时附带 `[generation.browser.timing]` 偏移量。 |
| 路由并行优化 | `src/app/api/generate/route.ts`、`src/app/api/generate/stage/route.ts` | 鉴权后立即解析请求标识，并行执行 `checkAiAccess` 与限定 `user_id` 的 `stories` 查询（两者均通过才进入预扣与消费）；`stage` 路由同时并行查询 `story_segments`（第 1 章存在性）与 `lore_cards`。 |
| 流与推理观测 | `src/lib/ai-provider.ts`、`src/lib/reasoning-fallback.ts`、`src/lib/chapter-stream.ts`、`src/lib/chapter-planning.ts`、`src/lib/chapter-generation-run.ts`、`src/lib/generation-diagnostics.ts` | 区分 HTTP 重试（如 `429 -> 200`）与 `low -> off` 推理降级轮次；排除心跳、推理碎片与纯空白；修复 `chapter-stream.ts:55` 显式类型注解 `const first: boolean`。 |
| 重放与测试脚本 | `scripts/writing/generation-replay.cjs`、`scripts/writing/pair-generation.cjs`、`scripts/writing/sandbox.cjs`、`tests/generation-latency.test.cjs` | 支持隔离重放、基线对比、逐阶段 100ms 延迟探针及并行预检/重试与降级分离单测。 |

### 3.2 统一口径与瓶颈选择

- **口径对齐**：服务端与客户端各自仅使用本地 `performance.now()` 计算相对偏移，严禁跨设备时间戳相减，以 `requestId` 关联。`first_prose` 仍对应服务端首次正文持久化确认路径；浏览器新增 `headers`（响应头到达）、`prose`（首个非空白增量）、`render`（草稿状态提交后 effect，极快完成或后台切换可能缺失或后置）与终态 `end`。
- **瓶颈定位与优化**：
  - 基线代码（`7bb18ca`）在 `checkAiAccess` 完成之前不读取 `stories` 表，且 `/api/generate/stage` 串行等待第 1 章检查后再查 `lore_cards`。
  - 红绿单测（`/tmp/p0-bred` -> `/tmp/p0-bgreen` & `tests/generation-latency.test.cjs`）：证明在 `ai_account_activated` 被拒绝（403）且延迟 40ms 时，两条路由均已提前并行发起 `stories` 归属读取，但绝不在门禁未全部通过前调用 `reserve_cancellable_generation`。
  - 已保持全部原有策略：推理策略、计划复用/刷新、上下文裁剪、长度上限、首段持久化确认、取消复核、并发槽位、退款及质检逻辑均未弱化。

### 3.3 最终 40 对隔离性能对照与逐阶段归因（合成负载）

运行命令：`node scripts/writing/pair-generation.cjs /tmp/p0-7bb18ca > /tmp/p0-pairs-final`（每个 DB/模拟 provider 步骤注入 `35 ms` 延迟，4 类模式各 10 对交替顺序执行，输出为固定合成负载 `4410` 字符 / `3990` 汉字）。

| 模式 | 样本对数 | 完整/净积分 `-1` | 请求哈希一致 | 基线首字中位 (ms) | 优化后首字中位 (ms) | 配对节省中位 (ms) | 配对节省区间 (ms) | 基线/优化后总耗时中位 (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `chapter`（普通新章） | 10 | 20/20 | 10/10 | 577.0 | 542.5 | **34.5** | 30 ~ 39 | 655.0 -> 620.8 |
| `long`（长稿续写） | 10 | 20/20 | 10/10 | 392.0 | 354.5 | **36.0** | 32 ~ 42 | 469.3 -> 431.9 |
| `redirect`（明确改向） | 10 | 20/20 | 10/10 | 538.0 | 502.5 | **35.5** | 30 ~ 41 | 619.1 -> 582.7 |
| `stage`（分阶段续写） | 10 | 20/20 | 10/10 | 388.0 | 313.5 | **73.5** | 71 ~ 77 | 464.7 -> 391.6 |

- **逐阶段 100ms 延迟探针归因**（`REPLAY_DELAY=100 node scripts/writing/pair-generation.cjs /tmp/p0-7bb18ca --probe > /tmp/p0-probes-final`，13/13 `chapter` 场景）：
  - `control`：76 ms（基线对比 `91 ms`）；
  - 单独注入 100ms 后：`auth` -> `marks.auth=101`（首字 135 ms）；`ai_account_activated` -> `accessMs=103`（首字 128 ms）；`stories` -> `storyMs=103`（首字 231 ms，影响前置与计划前置路径）；`story_segments` -> `contextStart=6 -> reserveStart=110`（130 ms）；`lore_cards` -> `contextStart=6 -> reserveStart=110`（129 ms）；`reserve_cancellable_generation` -> `reserveStart=11 -> reserved=115`（133 ms）；`plan` -> `planStart=13 -> planEnd=121`（128 ms）；`record_generation_prompt_snapshot` -> `snapshotStart=22 -> snapshotEnd=126`（134 ms）；`read_generation_cancellation` -> `snapshotEnd=126 -> modelStart=228`（234 ms）；`write`（首字模型输出延迟）-> `modelStart=20 -> filtered=123`（125 ms）；`confirm_generation_prose` -> `filtered=21 -> confirmed=124`（124 ms）；`settle_cancellable_generation` -> `settleStart=26 -> settled=130`（首字 25 ms，不受结算阻塞）。
  - **严格界定**：以上为本地 35ms/100ms 合成延迟验证，证明埋点归因准确且无退化，**绝不可外推为线上长尾 P95 改善幅度**。

### 3.4 既有真实模型配对记录（`deepseek-v4.1-flash`）

基于交接前已完成并落盘的 4 对授权测试记录（`/tmp/p0-live-{base,new}` 与 `/tmp/p0-live2-{base,new}`；计划阶段为固定模拟，正文阶段真实请求 `deepseek-v4.1-flash`，数据库全程本地）：

| 场景 | 版本 | 完整 & 净积分 | 请求哈希一致 | 响应头 (ms) | 首字 `first_prose` (ms) | 模型流耗时 (ms) | 总耗时 (ms) | 字符数 | 汉字数 | 段落 / 唯一段 |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| `long`（长续写） | base | `stop` / `-1` | 是 | 86 | 1802 | 1708 | 23248 | 2083 | 1670 | 46 / 46 |
| `long`（长续写） | new | `stop` / `-1` | 是 | 65 | 1673 | 1598 | 18597 | 1537 | 1226 | 40 / 39 |
| `stage`（阶段） | base | `stop` / `-1` | 是 | 36 | 2236 | 2196 | 21817 | 1556 | 1232 | 35 / 34 |
| `stage`（阶段） | new | `stop` / `-1` | 是 | 33 | 1512 | 1473 | 15059 | 1247 | 1010 | 27 / 27 |
| `chapter`（新章） | base | `stop` / `-1` | 是 | 171 | 3065 | 2882 | 38704 | 3236 | 2622 | 65 / 65 |
| `chapter`（新章） | new | `stop` / `-1` | 是 | 93 | 1711 | 1612 | 33877 | 2865 | 2389 | 42 / 42 |
| `redirect`（改向） | base | `stop` / `-1` | 是 | 56 | 13686 | 13626 | 52935 | 3559 | 2946 | 61 / 61 |
| `redirect`（改向） | new | `stop` / `-1` | 是 | 182 | 4804 | 4603 | 33371 | 2621 | 2056 | 66 / 66 |

**透明披露（重要）**：
1. 4 对请求发往模型的请求体哈希（含系统提示词、上下文与模型参数）逐对完全一致，未缩减上下文或长度策略。
2. 4 对候选运行输出字符与汉字数均低于基线，且在短合成设定下普通新章/续写两版均未达到长章期望字数；日志未留存正文原文（遵循脱敏约束），无法事后人工盲评，`checks` 仅代表关键词代理。
3. 第二轮重复 `--live`（`/tmp/p0-repeat1-new` 与 `/tmp/p0-repeat2-base`）因额度暂停中止，均为 0 行，可能有 2 次在途调用已消耗额度但未完成记录，按要求单列中止且未重启。因此**不能宣称真实模型长文输出长度或质量已通过小样本配对充分证明**。

---

## 4. 本地完整验证结果（最终版本顺序执行）

| 检查命令 | 结果 | 细节 / 计数 | 退出码 |
|---|---|---|---|
| `npx tsc --noEmit` | 通过 | 零类型错误 | `0` |
| `npm run lint` | 通过 | `eslint src --max-warnings=0`，零警告零错误 | `0` |
| `npm test` | 通过 | `733/733` 通过（10 suites，含新增历史恢复、SQL 防御与延迟单测） | `0` |
| `npm run build` | 通过 | Next.js `15.5.29` 生产构建成功（31 个静态页及全量 API 路由） | `0` |
| `npm run test:db:local` | 通过 | pgTAP `12/12`、`12/12`、`16/16`、`28/28`、`10/10`、`6/6` 及全部 `RUNTIME` 断言通过 | `0` |
| `node tests/generation-status-browser.cjs` | 通过 | 全部 21 个 Chromium 场景通过（含 7 个跨设备历史恢复场景，覆盖 390px 与 1280px） | `0` |
| `node tests/stage-browser.cjs` | 通过 | 分阶段恢复、拆章、选区操作、已保存章节替换、跨 ID 冲突全部通过 | `0` |
| `node --test tests/reasoning-fallback-ledger.test.cjs` | 通过 | `1/1` 通过（降级重试账本一致性与退款幂等） | `0` |
| `node scripts/writing/pair-generation.cjs /tmp/p0-7bb18ca` | 通过 | `40/40` 对（`80/80` 请求）全完成、哈希一致、净积分 `-1` | `0` |
| `REPLAY_DELAY=100 node scripts/writing/pair-generation.cjs /tmp/p0-7bb18ca --probe` | 通过 | `13/13` 阶段延迟探针全部通过 | `0` |
| `git diff --check` | 通过 | 无空白符或冲突标记错误 | `0` |

---

## 5. 上线后生产观察目标与只读 SQL

### 5.1 生产观察目标（待验证，非本地承诺）

- 服务端 `first_prose`：**P50 ≤ 10 秒**、**P95 ≤ 45 秒**。
- 浏览器断流占比：**`browser_disconnected` 请求占比 < 10%**。
- 比较口径：按发布版本（部署时间窗）与连续 7 天滚动窗口统计；**至少收集 100 个有效 `first_prose` 样本后才做初步 P95 对比**。

### 5.2 只读生产观察 SQL

以下查询仅读取台账与诊断表，严禁按客户端上报条数代替去重请求数（以上线 UTC 时间替换 `:deploy_utc` 与 `:end_utc`）：

```sql
-- 1. 窗口总分母、首字覆盖率、P50/P95、超时/取消/零正文及断流恢复分解
with req as (
  select
    r.id,
    r.story_id,
    r.status,
    r.error_code,
    r.cancel_requested_at is not null as cancelled,
    exists(
      select 1 from public.generation_diagnostics d
      where d.request_id = r.id and d.event = 'browser_disconnected'
    ) as disconnected,
    (
      select d.elapsed_ms from public.generation_diagnostics d
      where d.request_id = r.id and d.event = 'first_prose'
      limit 1
    ) as first_prose_ms,
    exists(
      select 1 from public.generation_outputs o
      where o.request_id = r.id and o.updated_at > now() - interval '7 days'
    ) as has_output,
    exists(
      select 1 from public.story_drafts sd
      where sd.story_id = r.story_id and r.id = any(sd.prompt_request_ids)
    ) as in_draft,
    exists(
      select 1 from public.story_segments sg
      where sg.story_id = r.story_id and sg.withdrawn_at is null and r.id = any(sg.prompt_request_ids)
    ) as saved_chapter
  from public.generation_requests r
  where r.kind = 'chapter'
    and r.reserved_at >= :deploy_utc::timestamptz
    and r.reserved_at < :end_utc::timestamptz
)
select
  count(*) as total_reserved,
  count(*) filter (where first_prose_ms is not null) as first_prose_samples,
  round(count(*) filter (where first_prose_ms is not null)::numeric / nullif(count(*), 0), 4) as first_prose_coverage,
  round(percentile_cont(0.50) within group (order by first_prose_ms) filter (where first_prose_ms is not null)::numeric / 1000.0, 3) as first_prose_p50_s,
  round(percentile_cont(0.95) within group (order by first_prose_ms) filter (where first_prose_ms is not null)::numeric / 1000.0, 3) as first_prose_p95_s,
  count(*) filter (where error_code = 'GENERATION_TIMEOUT') as timeout_count,
  count(*) filter (where cancelled) as cancelled_count,
  count(*) filter (where first_prose_ms is null and not cancelled) as zero_prose_non_cancelled,
  count(*) filter (where disconnected) as disconnected_requests,
  round(count(*) filter (where disconnected)::numeric / nullif(count(*), 0), 4) as disconnected_ratio,
  count(*) filter (where disconnected and status = 'succeeded') as disconnected_server_succeeded,
  count(*) filter (where disconnected and status = 'succeeded' and saved_chapter) as disconnected_saved_chapters,
  count(*) filter (where disconnected and status = 'succeeded' and not saved_chapter and in_draft) as disconnected_in_cloud_draft,
  count(*) filter (where disconnected and status = 'succeeded' and not saved_chapter and not in_draft and has_output) as disconnected_recoverable_via_history
from req;
```

---

## 6. 残余风险、未验证项、回滚方案与发布结论

### 6.1 残余风险与未验证项

1. **线上真实长尾与模型质量/长度**：本地 40 对隔离重放节省的是首字前服务端预检/上下文查询的串行等待（约 34–74 ms），实际生产首字大头（P50 12.277 s、P95 113.297 s）主要受外部模型首字与上游网络/排队影响，须上线后攒够 ≥100 样本验证。4 对真实模型测试样本量过小且候选正文均偏短、未留存原文盲评，无法单独证明线上模型输出长度无随机波动或差异。
2. **浏览器 `render` 时序边界**：`render` 为 React 草稿提交后的 `effect` 偏移，不代表操作系统合成器实际屏幕绘制；若极快完结或标签页切至后台，`render` 可能缺失或延后至切回前台。
3. **跨设备前端入口极限场景**：P0-A 已在双独立 Chromium context 验证主流程、手改冲突、版本竞争与过期边界；取消后部分扣费条目虽在 SQL 与单测中按 `status` + `chars` 区分处理，但「取消后重新登录失权恢复」及「超长多轮连续生成历史分页滚动」主要通过后端 API 与 PGlite 单测覆盖，未在真实线上 Vercel 环境跑端到端。
4. **数据库向后兼容部署顺序**：迁移 `20261218000000_generation_history.sql` 为向后兼容增量脚本（仅新增可空列 `recovery`、索引、新函数及扩展 `record_generation_prompt_snapshot`），但旧版应用若尚未部署则会写入 `recovery = null`（被安全降级为仅预览/复制）；生产上线前必须先执行数据库迁移，再切流量至新版应用。

### 6.2 回滚方案

- **应用层快速回滚**：直接回滚至部署 `8661460090`（`7bb18ca`）。新版迁移向后兼容：`record_generation_prompt_snapshot` 兼容不传 `recovery` 字段的旧版写入；旧版前端无历史弹窗入口，不影响现有自动恢复与草稿保存路径。
- **数据库收口（仅需禁用新 RPC 时）**：无需 `DROP COLUMN`（避免锁表），可按需对 `story_generation_history`、`generation_recovery_base`、`restore_generation_draft` 执行 `REVOKE EXECUTE ... FROM authenticated` 即可立即关闭历史恢复通道。

### 6.3 是否达到提交 MR 与发布条件

- **提交 MR 条件：已达到**。所有本地静态检查、类型检查、Lint、733 项单元测试、Next.js 生产构建、PGlite pgTAP 与运行时安全测试、21 场全量 Chromium 浏览器回归、分阶段浏览器回归、推理降级账本测试及 40 对隔离性能对照全部一次性通过；代码安全边界（Owner 校验、行级锁、CAS、直接 RPC 载荷校验、防手改重叠重复）已复核加固。
- **生产发布条件：可按「先迁移后发布 + 灰度观察」流程执行**，但须在发布后通过第 5 节只读 SQL 持续观察 7 天及 ≥100 样本的真实模型首字 P50/P95、断流恢复率与成章长度分布，确认无外部模型长尾或长度回退后再视为线上验收闭环。
