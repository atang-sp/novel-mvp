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

## 7. 隐私红线与已知限制

- **隐私红线**：`src/lib/error-classify.ts` 的 `SENSITIVE_DETAIL_KEYS` 新增擦除 `disciplineLog`、`injuries`、`houseRules`、`pendingPunishments`、`relationships`、`serialState`、`spContinuity`，防止私有剧情账本进入 `app_error_logs`；管理后台不读取任何作品私有 `serialState` / `lore_cards`。
- **已知限制**：
  1. 跨章相似度与敷衍词规则目前以确定性规则 + 评审大模型引证结合判定，不依赖外部向量检索。
  2. 多卷跨卷编辑 UI 目前仍通过 `settings` / 规划接口管理，暂无独立的分卷拖拽编辑器。
