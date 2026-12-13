# 90 天路线图（W1–W13）

> 前提：2 人仓库，近 90 天 426 次提交里 384 次来自 `atang-sp`。**按 1 FTE 排期**。
> 13 周 ≈ 3 个可交付物。任何超过 3 件的计划都是假的。
> 排序原则：**只做"能砍成本"和"能带来陌生人"的事**，其余进 backlog。

---

## 第 0 天：一个必须先修的东西

```ts
// src/app/api/generate/route.ts:52
length: z.enum(['initial', 'standard', 'short']).transform(() => 'initial' as const),

// src/app/api/generate/stage/route.ts:44
length: z.enum(['initial', 'standard', 'short']).transform(() => 'initial' as const).optional(),
```

`continuationLength` 只在 schema 里出现一次，**从未被读取**。`chapterLengths` 只剩 `initial: { 4000–5000 字, 12288 tokens }`（`src/lib/chapter-lengths.ts:4`）。

后果：**每一次续写——包括"接着写两段"——都按 4000–5000 字、12288 输出 tokens 起算。**

这是同一行代码导致的三个症状：
1. **成本**：每次续写都在为一个整章付钱。
2. **延迟**：`docs/WRITING_FLOW_GOAL.md` 自己记录了 short 档首字 3–5 秒、standard 11–73 秒。你现在的所有请求都在 standard 以上。
3. **"篇幅不听话"**：`1128_roadmap.md` 通篇的问题。作者根本没法要求短续写，系统永远在瞄准整章。

而 `prompts/types.ts` 里 `storyLength?: 'long' | 'short'` 和 `prompts/zh.ts:65` 的 `lengthNote = storyLength === 'short'` **仍然存在**——提示词层支持短档，但预算层已经单档化。两条链路是断开的。

> 所以 W1 第一件事不是加功能，是**把断掉的档位接回去**。

---

## 第 1 月（W1–W4）：把成本压到能开门

**月度目标**：单次续写成本降 60–70%，且"读"完全不需要账号。

### W1 成本可见 + 长度修复

**W1.1 接回档位（1–2 天，最高优先级）**
- `chapter-lengths.ts` 恢复三档：`short`（600–900 字 / 2048 tok）、`standard`（1200–2000 字 / 6144 tok）、`long`（4000–5000 字 / 12288 tok）。
- 删掉两处 `.transform(() => 'initial')`，让 `length` 真正生效；`continuationLength` 要么接上要么删掉。
- `stageLengthTarget` / `generationTarget` 现在硬引用 `chapterLengths.initial`，改成按 key 取。
- 默认策略：**首章 `long`（充值体验），第 2 章起 `standard`，"接着写一段"= `short`**。
- 顺带一个必须先定的设计题：现在 `generation_requests.cost` 是整数默认 1（`20260920000000_security_baseline.sql:102`）。**档位恢复后成本必须分档**（short=1 / standard=2 / long=3），否则短档没人在意、长档被滥用。

**W1.2 成本归因（1–2 天）**
现在**没有任何 token 记账**。`cost` 字段是点数，不是 token；`latency_metrics` 只有延迟。
- `generation_diagnostics` 加 `model`、`prompt_tokens`、`completion_tokens`、`cached_tokens`。
- 管理后台加一列"按故事汇总的 token 成本"。
- **验收：能回答"昨天最贵的 10 篇故事，各花了多少 token"。**

**W1.3 模型分档（1 天）**
`src/lib/ai-provider.ts` 现在只有单一全局 `ACTIVE_AI_PROVIDER`，`getAiModel()` 的 `modelName` 覆盖在 opencode 分支还会抛错（L18）。
- 新增三个 config key：`AI_MODEL_GENERATE` / `AI_MODEL_JUDGE` / `AI_MODEL_SUMMARIZE`，回落到现有全局值。
- 摘要、质检、事实核查走 judge/summarize 档。

### W2 质检出主路径 + 抽卡改造

**W2.1 质检异步化（3–4 天）**
这是这批改造里唯一有架构风险的一项。
- 质检从 `/api/generate` 的同步路径移出，只在**「设为公开」和「正式保存章节」**两处触发。
- 草稿、预览、匿名阅读续写**一律不跑**质检。
- 复用现有的段落级 repair + `story_segment_versions`：读者看 v1，后台跑完出 v2 替换。读者永远不等。
- 质检分数转为数据：写进 `generation_diagnostics`，将来做标签页排序信号。
- ⚠️ 风险：`chapter_receipt` 的"凭据签发"语义会变。先在 `docs/` 写清楚新语义再动手。

**W2.2 抽卡按需生成（S2.2）**

先生成一版，十分钟内可点「换一个」免费重抽两次，也可以回选之前的完整版本。整轮最多扣 1 点，规则见[注册与额度](PRODUCT_ARCHITECTURE.md#注册与额度)。发布前先应用 `20261213030000_on_demand_gacha.sql`，再更新 Web。回滚 Web 时保留迁移供在途批次结算。

每轮实际生成 1–3 次。只抽一次时比原来少两次调用。上线后按 `generation_batches.on_demand` 分组统计启动过的子请求数和实际 token 用量，排除从未启动的整轮取消。不能按预留行数估算模型调用，也不能将三分之二作为实际节省比例。

**验收**：一个匿名读者读完 3 段的总成本 ≤ ¥0.15（用你实际的模型单价算，W1.2 的数据支撑这个判断）。

**S2.3 成本与试读转化后台**

管理后台 → 数据分析 → 创作成本与试读转化。先安装 S2.2 迁移及 `20261213040000_admin_writing_metrics.sql`。按 UTC 昨天、近 7 天或近 14 天（含今天）查看。生成诊断保留 14 天，旧数据缺失无法追溯。原 CSV 和 30 天点数报表范围不变。

- 正文生成按 `model_end` 入库时间统计。仅汇总输入和输出同时已知的请求，缓存不重复加总。展示完整记录数、模型分布和前十作品 ID。不能据此推算所有 AI 费用。
- 抽卡按批次创建时间统计已结算且启动过的轮次。版本启动次数来自 `started_at`，可能包含调用模型前失败的请求。每轮平均 Token 只包含已启动版本全部有用量的轮次。
- 试读按时段内的事件，沿用 [S2.1 统计口径](s2/funnel.sql)，跨作品累计分子分母后计算比例。跨时间边界的会话可能只有部分事件。零分母显示 —。

### W3 匿名阅读路由

**W3.1 匿名沉浸式试读**

2026-12-13，S2.1 已完成本地验收，PR #125 对应生产部署成功，生产事件表已收到数据。作者可复制 `/{locale}/read/[id]`，读者确认成年后分段跨章阅读，也可进入注册或新建作品。四个合成会话已核对八类事件，统计查询与截图见 [S2.1 验收](S2_TRIAL_READER_ACCEPTANCE.md)。真实转化率待积累更多有效样本后验证。

**后续设想（原 token 方案，未纳入 S2.1）**
- token = HMAC(story_id + exp + 随机盐)，服务端签发，可撤销、可限时（默认 7 天）。
- **不需要账号**，18+ cookie 确认即可。
- 竖屏、单屏一段、底部整条热区"继续"。
- 只暴露三个动作：**继续 / 换个方向 / 我也想写**（第三个才引导注册）。
- **不复用 `ReaderClient.tsx`**（4880 行）。共享已抽好的 `chapter-client.ts` / `chapter-generation-client.ts`。

**W3.2 移动端壳改指向**
`mobile/src/components/WebViewScreen.tsx`（209 行）改为加载 `/read/` 而不是工作台。

### W4 闸门后移

**W4.1 邀请码从 signUp 解绑（2–3 天）**
- `20260920000000_security_baseline.sql` 里 `auth.users` 触发器锁邀请码、建钱包、写账本、建兑换记录——**这套逻辑保留，但触发时机改到首次 generate**。
- 注册门槛降到"邮箱 + 成年确认"。
- ⚠️ 顺序依赖：必须在 W2 降本**之后**做，否则开放注册会直接烧穿额度。

**W4.2 端到端验收**
- 陌生人拿到 X 链接 → 打开 → 读 3 段 → 点"我也想写" → 此时才要邀请码。
- 记录每一跳的转化。

> **第 1 月结束时你应该有的东西**：一条不需要账号就能走完的阅读链，一次续写的成本降到现在的三分之一以下，并且第一次知道自己每篇故事花了多少钱。

---

## 第 2 月（W5–W8）：让内容变成可传播的资产

### W5–W6 卡片落库（本月最大工程量）

这是唯一能同时解决"多语言"和"可传播"的重构。

- 新表 `character_cards` / `scenario_cards`，**带 `locale` 列**。
- 从 `src/lib/quick-story-presets.ts`（470 行，配对 + 名字池）和 `src/lib/tag-story-presets.ts`（358 行，世界观/风格/元素/工具/强度/场景）迁出。
- `stories.used_card_ids`，卡片页显示"用这张卡开的 N 篇"。
- **三套语言（zh / en / ja）各自一套，互不翻译**——工具、关系结构、羞耻来源都不同，见策略文档 §2。
- 保留 TS 里的静态兜底，避免迁移期中断。

**验收**：新建故事时能按 locale 拉到该语言自己的卡片；卡片能单独用一个链接打开。

### W7 标签落地页

- `/t/[tag]`：**只出标题、字数、kudos、更新时间**。不显示正文，不显示摘要。
- 这是唯一既能被搜索引擎吃到、又不暴露正文的形态（AO3 验证过）。
- `sitemap.xml` **只收 `/t/*`**；`robots.txt` 允许 `/t/*`，禁止 `/read/*`、`/stories/*`。
- 每个标签页带一句"用这个标签开一篇"。

**验收**：站外发一条只含标签页链接的帖子，能在不暴露正文的前提下被索引。

### W8 一图一发

- 现在 `package.json` **没有任何图像生成依赖**（只有 `@ai-sdk/openai` / `openai-compatible`）。这是净新增。
- 产出：每 **story** 一张（不是每章）SFW 向封面 + 标题/标签条/金句排版卡。
- 一键导出三种尺寸：X 横图 / 竖图 / Reddit。
- 成本：一故事一次，可缓存，可重生成。
- ⚠️ 新风险面：图像审核。封面必须走比正文更严的过滤。

> **第 2 月结束时你应该有的东西**：一个陌生人在 X 上看到一张正文截图或一张卡片，点进来能读到东西，读完知道自己该点哪个标签。

---

## 第 3 月（W9–W13）：从"一个 App"变成"一台引擎"

### W9–W10 隐私红线（风险项，但它是生死项）

AI Dungeon 2021 就是死在这条上：加过滤 + 允许员工审阅私人故事 → 一夜出走 → 直接催生 NovelAI。

现状里的隐患：
- 管理后台可以 `select` 任意用户的 `stories`（`admin/users/[userId]/page.tsx:45`）。
- `generation_prompt_snapshots` 存完整提示词（含正文）。
- 你已经踩过一次同类问题：`1977fce fix: suggest route — stop logging draft text`。

要做：
1. 管理员端点**禁止**读取 `is_public = false` 的正文，加一条测试锁住。
2. `generation_prompt_snapshots` 结算后正文区段脱敏。
3. `app_error_logs` 正文自动擦除（正则 + 长度启发）。
4. 写进 `docs/PRODUCT_ARCHITECTURE.md` 并对外可见。

### W11 逻辑租户

- `community_id`（哪怕只做逻辑隔离，不做物理隔离）。
- 每租户自己的卡片库、额度池、豁免名单、审核口径。
- 这是"给既有的私密社群装引擎"这个定位的最小落地。

### W12–W13 支付（这两周的唯一任务）

**成人 AI 的死亡原因第一名是支付通道，不是产品。** NovelAI 活着是因为找到了愿意承接的通道。
- 国际订阅：调研能承接的 PSP。这两周不写代码，只做这件事。
- 中文：邀请码 + 群主分销——**你已经具备，不需要新工程**。
- 灰度：只对已有邀请码池开放，观察 2 周成本曲线再决定放量。

---

## 明确不做（这张表比上面所有内容都重要）

| 不做 | 理由 |
|---|---|
| 广场 / 热门 feed | 这个品类没有可公开传播的场；标签页才是正收益形态 |
| `story_branches` | 用 fork（新 story）+ 一句话方向，比同 story 分叉便宜一个数量级 |
| 继续给 en / ja 加功能 | 冻结 UI 功能，只保留并按社区重建 taxonomy |
| 更多质检规则 | `1128_roadmap.md` 那条线要**停**。质量已达标（95/100），继续投入边际收益接近零 |
| 原生 App | WebView 壳够用，先把路由和成本做对 |

---

## 三根仪表（W1.2 就位后就开始采）

1. **匿名读完首屏率** — 落地页 → 读完第一屏。目标 > 60%。
2. **读完 → 点"继续"** — 目标 > 30%。
3. **每篇故事 token 成本** — 这是唯一能判断"能不能免费"的数。

---

## 如果只有两周

只做 **W1（接回档位 + 成本归因）** 和 **W3（`/read/[token]`）**。

这两件事合起来就能回答那个真正的问题：**陌生人会不会读，读了会不会继续。** 在此之前，所有关于广场、卡片、租户的设计都是在猜。
