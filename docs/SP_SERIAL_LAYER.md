# SP / 训诫连载专属层说明（`SP_SERIAL_LAYER`）

本文档记录在 `novel-mvp` 中新增的训诫/SP 题材连载专属层设计、Schema 扩展、上下文预算、结构轮换、分卷规划、专项质检与隐私边界。

---

## 1. Schema 扩展与向后兼容（`src/lib/serial-continuity-schema.ts`）

`SerialStateSchema` 与 `SerialDeltaSchema` 新增 5 个惩罚账本数组（全部 `.default([])`），`ChapterPlanSchema` 新增可选 `disciplineBeat`，`SerialStateSchema` 新增可选 `bookArc` 与 `volumes`：

| 字段 | 用途 | 合并与关闭策略 |
|---|---|---|
| `disciplineLog` (max 200) | 惩罚场景台账：`id, chapter, reason, by, to, implement?, position?, location?, severity, witnesses, lectureAngle?, structure?, interrupted?, aftercare?, evidence` | 按 `id` 幂等 upsert，保留最近 200 条 |
| `injuries` | 伤势台账：`id, who, area, severity, sinceChapter, expectedHealChapter?, healedBy?, evidence` | 按 `id` 更新；`healedBy` 一旦写入即永久闭合 |
| `houseRules` | 家规台账：`id, rule, setBy?, violations[{chapter, evidence}], escalation?, evidence` | 按 `id` 合并；`violations` 只追加且去重 |
| `pendingPunishments` | 延后惩罚/欠账：`id, who, owedTo?, description, amount?, dueTrigger?, evidence, resolvedBy?` | 按 `id` 更新；`resolvedBy` 一旦写入即永久闭合 |
| `relationships` | 关系阶段：`id, pair[2], stage, trust?(0-10), lastShift` | 按 `id` 原地更新 |
| `bookArc` / `volumes` | 全书终局与分卷三层规划（`index, title, chapterRange, goal, relationshipStage, climax, punishmentIntensity`） | 可选字段，旧作品无需迁移即可直接解析 |
| `chapterPlans[].disciplineBeat` | 节拍密度标记：`'none' \| 'tension' \| 'scene' \| 'aftermath'` | 可选字段；连续两章 `scene` 后默认建议 `aftermath`/`none` |

- **向后兼容**：旧版 `serial_state` 缺少上述字段时由 Zod `.default([])` / `.optional()` 无损解析；已有 `supabase/migrations` 均未修改。
- **引证校验**：所有新写入及更新条目均走 `canonicalizeSerialDelta` 与 `discardUnsupportedDelta`，无法在当章正文找到逐字 `evidence.quote` 的条目直接丢弃。

---

## 2. 记忆提取与写入（`src/lib/serial-continuity.ts`）

- `serialPromptState` 在 `12000` 字符预算内带入未痊愈伤势、未结清欠账、生效家规、关系阶段及近 5 次惩罚摘要。
- `serialExtractionPrompt` 要求模型提取五个账本字段变化，并明确“非 SP 或无变化章节必须返回 `[]`，严禁编造”。
- `src/app/api/internal/memory-jobs/route.ts` 复用 `normalizeSerialDeltaShape` → `SerialDeltaSchema.parse` → `canonicalizeSerialDelta` → `discardUnsupportedDelta` → `applySerialDelta` → `mergeSerialState` 链路完成原子提交。

---

## 3. 上下文注入顺序、预算与结构轮换

### 3.1 注入与预算（`src/lib/memory-context.ts`、`src/lib/context-budget.ts`）

`writingMemory` 与 `formatWritingMemory` 按如下固定上限和优先级注入，确保不挤占 `priority: 1` 的作者指令与本章已有正文：

1. `[叙事与主线设定]` / `[全书世界规则]` / `[上一章交接状态]` / `[人物当前伤情与心理]` / `[待兑现承诺]` / `[已确立关键事实]` / `[未解线索]`（沿用既有预算）。
2. `[训诫连续性]`（上限 `SP_DISCIPLINE_CONTINUITY_BUDGET = 1600` 字符）：即使作者发出“本章不写惩罚”（`negatesPunishment: true`），未痊愈伤势（按章距推断痛感阶段）、累犯家规（违规 ≥2 次标明“累犯，应体现加重”）、未结欠账与关系阶段依然注入。
3. `[近期惩罚摘要与本章避重建议]`（上限 `SP_ANTI_REPEAT_BUDGET = 900` 字符）：概括近 3–5 次惩罚的刑具、姿势、地点、训话角度与结构并建议换用维度；**`negatesPunishment: true` 或 `advanced` 模式下不注入**。
4. `src/app/api/generate/route.ts` 将 `system`、`activeDirections`、`latestDirection`、`existingProse` 标为 `priority: 1`，记忆与大纲为 `priority: 2 / 3`。

### 3.2 8 种惩罚结构轮换库（`src/lib/prompts/discipline-structures.ts`）

替代 `shared.ts` 原有的单一五步模板，覆盖 `zh` / `zh-TW` / `en` / `ja` 四语言：

1. `cold-burst` — 冷处理后爆发
2. `interrupted` — 被意外闯入打断
3. `punish-then-question` — 先罚后审
4. `deferred-settlement` — 延迟执行/记账清算
5. `misjudgment-reversal` — 错罚与反转
6. `self-requested` — 自请受罚
7. `lecture-only` — 只训不打
8. `public-execution` — 当众执行

`selectNextDisciplineStructure(recentLog, sequence)` 确定性地避开最近 5 次已用结构，且**绝对不连续沿用上一章结构**；所有建议均注明“作者明确指令始终优先”。

---

## 4. 分卷三层规划与节奏密度（`src/lib/serial-continuity.ts`、`src/lib/chapter-planning.ts`）

- 解除 `initialSerialState` 必须恰好 5 章且 `dueChapter = 5` 的硬编码限制（保留四参数旧调用兼容）。
- 提供 SP 默认弧线模板 `defaultDisciplineChapterPlans`（立规 → 试探 → 首次破规 → 记账 → 清算与关系转折）。
- 提供 `getCurrentVolume`、`shouldPromptNextVolume`、`suggestNextDisciplineBeat` 与 `generateVolumeRollingPlans`：支持第 6–10 章及后续分卷滚动推导；连续两章 `disciplineBeat === 'scene'` 后自动建议转为 `aftermath` 或 `none`。

---

## 5. SP 题材专项质检与委婉词规则（`src/lib/eval-judge.ts`、`src/lib/prose-rules.ts`）

- 仅当 `isSpEvaluationEnabled` 为真（存在 SP 标签/元素或 `disciplineLog` 非空）时启用，非 SP 作品不触发。
- 5 个专项维度：`shameAndPressure`、`perfunctoryProcess`、`lectureFit`、`crossChapterRepetition`、`ledgerConsistency`，所有条目均须经过 `exactSourceQuote` 原文引证校验。
- `prose-rules.ts` 补充检测 `褪下衣物/裤子`、`裸露的皮肤/肌肤`、`光洁的肌肤` 等委婉词。

---

## 6. 预设、连载篇幅档位与声线卡

- `src/lib/chapter-lengths.ts` 新增 `serial` 档位（`3000–4000 字`，`tokens: 10240`），并接入请求校验及阅读器篇幅选择下拉框（默认仍为 `initial`）。
- `src/lib/tag-story-presets.ts` 新增 `relationship`（关系类型）、`implement`（常用刑具）、`intensity`（惩罚强度）、`aftercare`（事后安抚比重）四个维度及四语言词条。
- `lore_cards` 新增 `'voice'` 分类（数据库迁移 `supabase/migrations/20261215160000_lore_cards_voice_category.sql`），在 `src/lib/lore-activation.ts` 与 `LorebookPanel.tsx` 中支持称谓、口头禅、训话风格、底线字段并按角色出场激活。

---

## 6.5 多维度硬排除、场景卡与范文锚点

结构轮换（§3.2）只管场景的“形状”；读者感到重复的往往是内容层：同样的刑具、姿势、房间、施罚者情绪、诱因和收尾。这一层由代码决定“本章什么不能再用”，模型只负责表达。

- **多维度硬排除**（`src/lib/discipline-variation.ts`）：对 刑具 / 姿势 / 地点 / 施罚者情绪基调 / 诱因类型 / 惩后留痕 六个维度，从惩罚台账（缺失时回落到更早章节计划里的 `disciplineSpec`）取近 3–4 次已用选项，算出本章禁用列表；前四个维度另给一个按故事 ID 与章号确定性抽取的“优先选用”目标（不同作品轮换顺序不同）。关键词覆盖简体/繁体/英文/日文，ASCII 词按词边界匹配。
- **作者指令优先**：作者本章指令点名了某维度的选项时，只在被点名的选项内轮换；只点名一个则不视为冲突。刑具维度额外读取故事设定/备注/偏好。没有任何惩罚历史时不下发目标，只要求补充场景卡字段。
- **场景卡**：`disciplineSpec` 新增三个可选字段 `location`、`tone`、`turningPoint`（旧数据无需迁移，DB 的 plan RPC 原样存储整个对象）；阅读器 `src/app/[locale]/stories/[id]/DisciplineSpecCard.tsx` 与 `messages/{zh,zh-TW,en,ja}.json` 已同步露出并支持编辑这三个可选字段（留空自动省略，保持向后兼容）。章节规划提示词里附带上述硬约束；规划返回后由 `findSpecCollisions` 检查禁用项与字符二元组相似度（≥0.5，对比最近 4 次的诱因/训话切入点/落刑节奏），有冲突时**仅重试一次**并附明确冲突项；重试没有更好或失败则保留首次结果，不影响章节规划成功。
- **惩罚段简报与范文锚点**（`src/lib/prompts/discipline-brief.ts`、`discipline-exemplars.ts`）：写作提示词末尾的“动笔前复核”追加 本场设定（基调/地点/转折必须真实发生）、篇幅分配（落刑与训话约占四成以上）和一段与本章施罚者基调匹配的范文。各语言规则独立撰写；目前只有 `zh` 有范文，其他语言不下发范文（不做机器翻译）。**范文是起步样本，建议替换为你自己最满意的段落**，保持每条 200–350 字、一条一种基调。
- **分语言单一规则源与正向写法**（`src/lib/prompts/rules/{types,zh,zh-TW,en,ja,index}.ts`）：按 `zh` / `zh-TW` / `en` / `ja` 四语言各自独立维护规则库（不共享混写、不做逐句机翻）。核心底座收敛为 5 条以内，并把惩罚段描写从“严禁委婉/报数”负面清单改写为正向具体目标（`①` 就位难堪、`②` 落肉声响与肤色变化、`③` 生理反应、`④` 施罚者停顿转折与只对当场成立的话、`⑤` 惩后余痛与关系变化）；`shared.ts` 的底座、技法指引、润色编辑规则、阶段 3 提示词及末尾“动笔前复核”的头尾规则回呼均统一引用同一规则源。
- **未做**：把惩罚段拆成独立的第二次模型调用。该调用会改变每章扣费次数与前端流程，需要产品决策后再做。

---

## 6.6 正文层跨章去重与高频套话黑名单（`web-v1.7.99`）

- **跨近 5 章正文重合检测**（`src/lib/prose-dedup.ts` · `detectCrossChapterProseOverlap`）：不依赖外部向量库，基于去标点归一化后的字符 5-gram（章节级 `≥0.22`、段落级 `≥0.28` 且共享 `≥10` 个 5-gram）及句级 2-gram Jaccard（`≥0.65`）/ 5-gram 包含率（`≥0.55`），仅扫描当前章之前的近 5 章正文。
- **高频训诫套话黑名单**（`detectDisciplineCliches`）：覆盖 `zh` / `zh-TW` 双语，区分机械模板套话（`tier: 'hard'`，1 处即超阈值）与高频情绪/气氛陈词（`tier: 'soft'`，2 处及以上超阈值）。
- **范文防抄袭检测**（`detectExemplarCopy`）：比对 `DISCIPLINE_EXEMPLARS` 范文锚点，当连续公共子串（LCS）`≥12` 字或 5-gram 包含率 `≥0.15` 时判为疑似复写并接入局部润色重写。
- **润色链路闭环**：接入 `eval-judge.ts`（`inspectSpChapterQuality`）、`sp-chapter-polish.ts`（`inspectSpPolishDefects` / `polishSpChapterDraft`）与 `src/app/api/generate/route.ts`（命中 `shouldEvaluateSpChapterPolish` 时自动查询近 5 章正文传入局部润色重写）。

---

## 6.7 三层训诫小说评测基准（`Benchmark v2`）

- `scripts/eval-discipline-live.ts`（配合 `scripts/benchmark/discipline-scenarios.ts`、`discipline-metrics.ts`、`discipline-judge.ts`）已升级为三层评测基准，并支持 `npm run bench:discipline:dry` / `bench:discipline:live` / `bench:discipline:ab`：
  1. **L1 确定性护栏**：保留跨章 5-gram 去重、范文防抄袭（5-gram + LCS）、高频套话、委婉词、机械报数与伤势一致性的基础上，补入**篇幅区间合规率**（区分 `underflow` / `in_target` / `in_tolerance` / `overflow`）、**非执行章防误动刑检测**、**羞耻/触感/生理密度（每千净字）**、**开篇/结尾结构重合度**、**基于实际生成正文的观测台账推进**及**多轮均值±标准差**。
  2. **L2 独立裁判与双盲 Pairwise A/B**：`--judge` 支持按 5 项锚定维度评分与语义指令核查，并对裁判引用做正文逐字校验；`--compare-ab <A.json> <B.json>` 对齐章节做位置互换双盲对比（自动标出 `positionBias` 位置偏置冲突）并生成人工盲测审阅包 `blind-review-packet.md`。
  3. **L3 多场景套件与全量落盘**：涵盖 3 组差异化关系题材 × 5 章（含 `scene` 执行章、`tension` 带伤推进章、`aftermath` 善后章与中断暂记余数兑现），所有章节正文、汇总报告（`report.json` / `summary.md`）均以 UTF-8 落盘留档；`--compare` 同时向后兼容 v1 与 v2 报告格式。

---

## 7. 隐私红线与已知限制

- **隐私红线**：`src/lib/error-classify.ts` 的 `SENSITIVE_DETAIL_KEYS` 新增擦除 `disciplineLog`、`injuries`、`houseRules`、`pendingPunishments`、`relationships`、`serialState`、`spContinuity`，防止私有剧情账本进入 `app_error_logs`；管理后台不读取任何作品私有 `serialState` / `lore_cards`。
- **已知限制**：
  1. 跨章相似度与敷衍词规则目前以确定性规则 + 评审大模型引证结合判定，不依赖外部向量检索。
  2. 多卷跨卷编辑 UI 目前仍通过 `settings` / 规划接口管理，暂无独立的分卷拖拽编辑器。
