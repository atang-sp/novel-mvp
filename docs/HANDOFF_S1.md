你是这个仓库的执行工程师。本次只做 S1 的三件事，做完就停。不要顺手加功能、不要重构无关模块、不要引入任何新产品面。

## 项目背景（最小必要）

Next.js 15 / React 18 / Supabase / Vercel AI SDK 的 AI 长篇小说生成应用（成人虚构、SP／训诫题材）。一次生成请求对应作品的一"章"。有两个生成入口：

- `/api/generate`（续写 / 生成一章）
- `/api/generate/stage`（首章多阶段分段生成）

单人主力开发，**每个改动必须能独立上线、独立回滚**。

CI 门禁：`npm test`（`node --test tests/*.test.cjs`）、`npx tsc --noEmit`、`npm run lint`、`npm run build`；涉及迁移再加 `supabase db reset && npm run test:db`。

---

## 要解决的三个问题

### 问题 1：长度档位在 API 边界被静默丢弃（核心）

```ts
// src/app/api/generate/route.ts:52
length: z.enum(['initial', 'standard', 'short']).transform(() => 'initial' as const),
// src/app/api/generate/stage/route.ts:44
length: z.enum(['initial', 'standard', 'short']).transform(() => 'initial' as const).optional(),
```

而 `src/lib/chapter-lengths.ts:3` 只剩一档：

```ts
export const chapterLengths = {
  initial: { label: '长章', range: '4000–5000 字', min: 4000, max: 5000, tokens: 12288 },
} as const
```

后果：**每一次续写，包括"接着写两段"，都按 4000–5000 字 / 12288 tokens 起算。** 这是成本、首字延迟、以及作者抱怨"篇幅不听话"三个问题的共同根因。

`route.ts:54` 的 `continuationLength` 只出现在 schema 定义处，**全仓库无任何读取或发送方**。

### 问题 2：没有任何 token 记账

`generation_requests.cost` 是点数（`cost integer not null default 1`），不是 token。`generation_diagnostics` 只有 `elapsed_ms` / `http_status` / `code` / `outcome`，没有 token 用量、没有模型名。**目前无法回答"这篇故事花了多少成本"。**

### 问题 3：没有模型分档

`src/lib/ai-provider.ts:9` 只有单一全局 `ACTIVE_AI_PROVIDER`，`getAiModel()` 的 14 个调用点全部拿同一个模型——生成、质检、评审、记忆摘要、大纲规划共用。

---

## 任务

### S1.1 接回长度档位

**目标档位**（保留 `initial` 这个 key 名，避免破坏 `ChapterLength` 类型与 stage 分支）：

| key | 语义 | 字数 | tokens |
|---|---|---|---|
| `initial` | 首章长章 | 4000–5000 | 12288 |
| `standard` | 常规续写 | 1200–2000 | 6144 |
| `short` | 补段 / 接着写一段 | 600–900 | 2048 |

**默认策略**（这条决定了成本）：首章 `initial`；第 2 章起默认 `standard`；"接着写一段 / 补段"用 `short`。

**改动点与陷阱：**

1. `chapter-lengths.ts` 加两个 key。`ChapterLength = keyof typeof chapterLengths` 自动扩展。
2. ⚠️ `requestedLength()`（L25-31）的兜底返回是**硬编码的 `chapterLengths.initial`**，`generationTarget` 的 `useDefaultLength`（L43）还用 `target === chapterLengths.initial` 做**对象身份比较**。加档位后必须把兜底改成"传入的档位对象"，否则永远判成默认长章。
3. ⚠️ `generationTarget(direction, existing, locale)`（L33）**根本没有 length 参数**——它只能从 `direction` 文本正则里猜字数。必须加第 4 个参数 `length: ChapterLength`，优先级：**direction 里显式写的字数 > 档位 > 默认**。
4. ⚠️ `generationTarget` 的 tokens 计算（L41-42）用 `max === chapterLengths.initial.max` 判等来区分默认/显式。改成按档位取 tokens，再保留 `clamp(ceil(max * 2.6), 1024, 32768)` 作兜底。
5. `stageLengthTarget`（L16-22）已按 `chapterLengths[length].tokens` 取上限，加档位后行为自然正确；确认 `short` 档下 `(chapter.min - existingLength) / remainingStages` 变负时 `Math.max(80, …)` 兜底仍生效。
6. 两处 route 删掉 `.transform(() => 'initial' as const)`，改为 `z.enum([...]).default('initial')`（stage 那处保持 `.optional()`）。把档位真正传进 `generationTarget`（`route.ts:265`）和 `stageLengthTarget`（`stage/route.ts:192`）。
7. `route.ts:54` 的 `continuationLength`：**无发送方，直接删除**，并在 commit message 里注明"accepted for older clients，已确认无客户端发送"。
8. `src/app/[locale]/stories/[id]/ReaderClient.tsx:128` 的 `const length: ChapterLength = 'initial'` 是硬编码，改成由"续写档位"选择驱动（默认按第 1 条的策略）。该文件 4880 行，**只做最小改动，不要重构它**。
9. ⚠️ **不要碰** `stories.settings.storyLength`（`'long' | 'short'`，见 `src/app/[locale]/stories/new/actions.ts:39`）。它喂给提示词层（`src/lib/prompts/zh.ts:65`），语义是"整本书的篇幅风味"，与"本次生成用哪档预算"是两个概念。
10. ⚠️ `outputTokenBudget(prose, 'low')` 会加 4096 tokens 的 reasoning 预留（L12-14）。`short` 档的 proseTokens 不得低于 ~2048，否则低推理档会把正文空间挤没。

### S1.2 token 成本归因

1. 新迁移：给 `generation_diagnostics` 加可空列 `model text`、`prompt_tokens int`、`completion_tokens int`、`cached_tokens int`。该表 PK 是 `(request_id, event)`，是**事件流不是一请求一行**，这些列只在 `model_end` / `settlement` 那一行填。
2. ⚠️ **不要用 `create or replace` 改 `record_generation_diagnostic` 的签名**（会创建函数重载、导致 RPC 调用歧义）。**新增**一个 RPC，例如 `record_generation_usage(p_request_id uuid, p_model text, p_prompt_tokens int, p_completion_tokens int, p_cached_tokens int)`。
3. 数据来源：AI SDK 的 `usage`（`promptTokens` / `completionTokens` / `cachedInputTokens`）。先看 `src/lib/chapter-stream.ts` 在哪个分支拿到 finish/usage 事件，再接。
4. 汇总视图：加一个 `story_token_usage` 视图（story_id, 总 prompt/completion tokens, 模型分布）。**先只做视图 + SQL，不要改管理后台 UI**（省时间，也避免和别的分支冲突）。

### S1.3 模型分档（只建管道，不换模型）

1. 新增三个 `system_configs` key：`AI_MODEL_GENERATE` / `AI_MODEL_JUDGE` / `AI_MODEL_SUMMARIZE`，**全部默认回落到现有全局值**。本次不改变默认行为，只让后续能用一行配置切换。
2. `getAiModel(options)` 增加 `purpose?: 'generate' | 'judge' | 'summarize'`。
3. ⚠️ 最大陷阱：`ai-provider.ts:18` 的 opencode 分支会 `throw new Error(\`OpenCode Go model is restricted to ${aiModel}\`)`。如果只加 config key 不处理这里，模型分档在 opencode 环境下**直接 500**。改为：purpose 解析出的模型 ≠ provider 锁定的 model 时，**回落到锁定模型并记一条 warn，不要抛错**。
4. 归位：`generate/route.ts`、`generate/stage/route.ts`、`refine/route.ts` → `generate`；`evaluate/route.ts`、`chapter-planning.ts`、`story-revision/*`、`revision-impact`、`rewrite-selection`、`suggest-plot` → `judge`；`internal/memory-jobs/route.ts`、`world-rules-extraction.ts` → `summarize`。

---

## 明确不做

| 不做 | 原因 |
|---|---|
| **分级扣点**（`generation_requests.cost` 恒为 1，改成 1/2/3） | 牵动 `reserve_generation` / `reserve_cancellable_generation` / `reserve_generation_batch` / `refund_reserved_generation` 与 `credit_transactions`，是独立的一次改动（S1.5）。**缓解措施**：在点数分级落地前，把新增续写的默认档设为 `standard`（不要设 `initial`），把"1 点换 12288 tokens"的漏洞收窄。 |
| `refine/route.ts:518` 的 `outputTokenBudget(5000, …)` | 与本次无关，别动 |
| `src/lib/prompts/*` | 提示词层已支持 `storyLength`，那是书的风味，不是本次预算 |
| 质检异步化 | S1.5，有架构风险，单独排 |
| `/read/[token]`、标签页、卡片表 | S2 |
| 重构 `ReaderClient.tsx` | 只做第 8 条的最小改动 |

---

## 验收（逐条给证据，不接受"应该没问题"）

1. `npx tsc --noEmit`、`npm run lint`、`npm test`、`npm run build` 全绿。
2. 新增 `tests/chapter-length-tiers.test.cjs`，至少断言：
   - `generationTarget('', 0, 'zh', 'short' | 'standard' | 'initial')` 返回三组不同 `tokens`；
   - direction 里显式写"写 300 字"时**优先于档位**；
   - `stageLengthTarget('short', 4, 0).tokens <= 2048`；
   - `requestedLength` 的兜底返回的是**传入档位**而不是 `initial`。
3. 断言 `/api/generate` 的 schema 不再把 `length` 强制成 `initial`（直接 import schema 做 zod 解析测试，或新增 `tests/generate-length-schema.test.cjs`）。
4. 真实调用一次 `length:'short'` 的续写，贴出：`maxOutputTokens`、首字延迟、`completion_tokens`、`model`。**并给出与改动前的对比**（改前可以从 `generation_diagnostics` 历史数据取）。
5. `supabase db reset && npm run test:db` 通过；`select * from generation_diagnostics where completion_tokens is not null limit 5;` 能出数。
6. 给出 `story_token_usage` 的一条真实查询结果。

---

## 硬约束

- 每个任务独立 commit（S1.1 / S1.2 / S1.3 分开），每个都必须能单独 revert。
- 不新增产品面，不改任何现有 UI 视觉。
- 不改 `reserve_*` 系列 RPC 与 `generation_requests.cost`。
- 修改数据库函数只允许**新增**，不允许 `create or replace` 已存在的函数签名。
- 中文注释与文档一律 UTF-8。
- 如果 S1.1 的改动会改变 `docs/` 里任何已声明的验收语义（尤其 `docs/WRITING_FLOW_GOAL.md` 与 `docs/CREATION_ENGINE_P0_ACCEPTANCE.md`），**先写清差异再动手**。

---

## 交付报告格式

1. 三条 commit hash + 各自一句话结论。
2. S1.1 改前 / 改后实测对比表：一次"接着写一段"的 `maxOutputTokens`、首字延迟、`completion_tokens`。
3. 新增迁移文件清单。
4. **你发现但按规矩没做的问题**（列进 backlog，不要顺手做）。
