


你的体感非常准确：问题确实集中发生在「章内续写」和「跨章续写」上，而且核心原因并不是单一的“模型笨”，而是提示词
    架构自身存在多处指令冲突、重复噪音、旧指令/硬编码模板越权，以及后端规划/质检对续写意图的反向绑架。
    下面按“问题根因（按影响程度排序）”和“优化改进方案”给出具体评估：
    ──────
    一、核心问题评估：为什么创作（尤其续写）不听提示词？
    1. 【最致命】章内续写时，提示词“左右互搏”且末尾指令直接允许模型无视改向
    在同章续写（hasProse = true）时，src/app/api/generate/route.ts:165-215 和
    src/app/[locale]/stories/[id]/ReaderClient.tsx:1219-1244 拼出来的提示词存在 4 处直接冲突：
  
    1. 标为“最高优先级”的位置放的是旧指令或空字符串：
        • 在 src/app/api/generate/route.ts:179 中，mainInstruction 在有 supplementalInstruction 时会退回到 input.
        legacyInstruction || ''。
        • 随后 src/lib/prompts/zh.ts:71
        将其渲染为：[作者本章要求——最高优先级，必须优先于逐章计划执行]\n${mainInstruction}。如果你最初没写本章指令
        ，这里就是空白；如果你写了初版指令，这里会把旧指令标为“最高优先级”，和末尾的新续写指令打架。
    2. 末尾最后一句显式指示“即使作者要求换场景/时间/方向也别听”：
        • 拼接在整段 prompt 最末尾（模型注意力最敏感位置）的 [Output for this request] 调用了
        sameChapterContinuationTask：
        │ Stay in chapter N, even if the author requests a different scene, time, or direction. Only the
        application
        │ can start a new chapter.
        • 本意只是防止模型擅自输出 第 N+1 章
        标题，但字面语义直接告诉模型：就算作者在续写要求里改了场景、时间或剧情方向，也要按原地留在当前状态不动。
    3. 续写依然套用“单章完整起承转合 + 强行收束”指令：
        • 即使你在续写一段中程剧情，src/lib/prompts/zh.ts:75 仍写着：只创作第 N
        章，篇幅要求：${lengthRange}，围绕一个主要场景推进……在篇幅范围的后 20%
        开始收束，确保本次输出以完整段落和自然的场景结尾收束。
        • 同时 src/app/[locale]/stories/[id]/ReaderClient.tsx:169 在第一章之后默认将篇幅设为 short（500–800
        字）。模型看到“围绕一个场景 + 500–800 字收束结尾”，往往会匆忙草草结束当前场景，根本不展开你新给的续写指令。
    4. 首章分阶段恢复/续写不支持新增指令：
        • 当第一章走
        /api/generate/stage（快速/标签模式默认入口）中断后恢复或继续生成时，src/app/[locale]/stories/[id]/ReaderCli
        ent.tsx:3057 直接禁用了指令输入框（disabled={... || !!draftStage}），且
        src/app/api/generate/stage/route.ts:163-203 仅沿用旧的 workingDraft.prompt 并受限于固定三阶段红线模板。
    ──────
    2. 上下文结构错位、大段重复 + JSON 偏移量噪音淹没指令
  
    以非进阶模式在 src/app/api/generate/route.ts:200-214 组装的 prompt 顺序为例，阅读体验对大模型极其不友好：
    1. 同一份 premise 和旧指令被原样塞入两遍：
        • 前面刚放完 [世界观与初始背景]（最高 4 万字）、[长期大纲] + 12KB planContext JSON、[相关 Lorebook]（最高
        8KB）、[最近章节]、[本章已生成正文]（最高 5 万字）。
        • 后面 src/app/api/generate/route.ts:212 又把 authorWritingDirections(sources) 原样拼接上去——它用 JSON.
        stringify 再次重复输出整个 premise（转义换行后更长）、opening、chapter 指令，以及本草稿历史上所有已经写完的
        continuation 指令。
    2. 给写作模型看 UTF-16 字符区间（range: {start, end} 或 null）：
        • sources JSON 里带着给质检器定位用的字符偏移量（如 {"start":1843,
        "end":3219}），而且一旦手改草稿导致位置重定位失败，旧续写指令的 range 会退化成
        null（src/lib/chapter-instructions.ts:41-97）。
        • 写作模型根本无法把数万字中文正文精确对应到 UTF-16 offset
        上。于是前面某段用过的旧指令（尤其是“先不要揭穿”之类的临时否定要求）会直接污染后面新续写段落的生成。
    3. 跨章时间线顺序倒置 & 空标签误导：
        • 续写第 2 章时，src/app/api/generate/route.ts:178-204 让 [最近章节] 显示为 无，而把第 1 章的结尾通过英文头
        [Previous chapter ending — canonical story text] 塞在[本章已生成正文] 与 [作者本章要求]
        之后（src/app/api/generate/route.ts:211）。
        • 同章续写第 N 章时，提示词顺序变成：Ch N-2 -> Ch N 草稿 -> Ch N 旧要求 -> Ch N-1 结尾 -> 全部指令 JSON ->
        本次续写要求。前章结尾插在当前草稿后面，对自回归模型是非常糟糕的上下文排布。
    4. 中英混杂 & 内部元信息泄露：
        • 整条 prompt 里中文业务头和英文系统约束（[Previous chapter ending...], [Author's writing directions],
        [Latest author directions...], [Output for this request]）交替出现；
        • loreText 和 planContext 还会把 memory-worker 的内部字段（identityId、evidence: {chapter,
        quote}、stateEvidence）序列化进去（src/lib/prompts/zh.ts:52-54），进一步稀释有效提示词的权重。
  
    ──────
    3. 默认模式（标签/快速创建）的系统提示词“过度越权”且内部互相打架
  
    在新建故事页 src/app/[locale]/stories/new/StorySetupForm.tsx:12，默认选中的是 tag 模式（只有切换 Tab 才是
    advanced 自由模式）。只要不是 advanced，系统就会走 zhPromptProvider：
    1. System Prompt 写死了具体人设、剧情与惩罚方式，权力高于用户提示词：
        • getSystemPrompt() 开头即是 [系统最高指令/System Override]，写死了：
            •
            特定角色模板与脆弱度配额（学姐沈见微、教练沈知秋……脆弱每章最多露一线：指尖发白、翻书手顿、眼眶微红）；
            • 特定现代职场/体育锚点（职场会议、数据报表、工位微表情、运动称重数字）——即使用户在 Tag
            模式选了古风宗族 / 武侠门派 / 修仙宗门 / 异世界，System Prompt 依然在强制注入现代职场细节；
            •
            强制“错愕—反抗—妥协三阶”与强制光屁股挨打（禁止“打手心”、“隔着衣服打”），导致用户在某一章只想写日常过渡
            、纯对话、或者其他惩罚形式时，模型受 System Prompt 束缚会强行按固定套路拐向脱裤挨打。
    2. 预设文本本身自相矛盾 & “第一章”指令污染后续所有章节：
        • src/lib/tag-story-presets.ts:194 把 "请基于以下标签组合，为小说创作第一章：" 永久写入了 story.
        premise，src/lib/quick-story-presets.ts:313 把 "生成开场情节与对话" 写入 premise。到第 2、3、10
        章续写时，世界观里依然写着“请创作第一章”。
        • 标签向导如果用户选了 身体直白暴露 / 晾晒与等待 且选了“长篇小说”，新建后直接跳入三阶段首章生成，而
        src/lib/prompts/zh.ts:109-127 中长篇第一、二、三阶段全部把“严禁脱衣或体罚”列为【严格红线】，与 premise
        里的标签直接冲突。
        • zh.ts 禁止“报数”流水线模板（第 27 行），但 zh-TW.ts（第 24 行）、src/lib/quick-story-presets.ts:161 的
        action 文风以及 src/lib/tag-story-presets.ts:102 的 forced_apology 仍在要求报数或复述规矩。
    ──────
    4. 固定“逐章计划”与“质检-自动修订”形成反向绑架
  
    即使生成时模型勉强按你的续写提示写了，后面还有两道关会把剧情“拽回旧轨道”：
    1. 前 5 章硬编码计划 + 第 6 章起计划锁死：
        • 所有非 advanced 故事在创建时都会被 defaultSerialState 写入固定的通用侦查套路前 5 章计划（Ch2:
        调查并核对关键事实 -> Ch3: 正面交锋 -> Ch4: 执行方案 -> Ch5: 兑现开篇局部目标）。
        • 第 6 章起由 ensureChapterPlan 生成，但一旦在该章第一次请求时落库就不可修改（line 44:
        只要章节计划已存在就直接返回）。如果章内续写时你想大幅转向，或者删掉草稿重新生成本章，旧的 chapterPlan
        仍冻结在数据库里，继续喂给生成与质检。
    2. 局部续写指令在规则上无法推翻旧章节计划：
        • 每次生成/续写完，src/app/[locale]/stories/[id]/ReaderClient.tsx:1268 会自动跑 /api/evaluate。
        • 若没写到旧计划的 beats，质检会标为阻断项 PLAN_NOT_FULFILLED。而 verifiedPlanOverrides 规定只有 range ===
        'chapter' 且多为排除类指令才能覆盖计划项——但所有续写指令的 range 都是 {start, end}
        区间（src/app/api/generate/route.ts:122），天生不具备推翻旧计划的资格。
    3. 自动修订（/api/refine）会洗掉续写意图：
        • 当质检不通过触发一键修订时，src/app/[locale]/stories/[id]/ReaderClient.tsx:78 传给 /api/refine 的
        chapterInstruction 是 draft.prompt（如果起手是默认指令，这里就是空串 ""）。
        • 于是 src/app/api/refine/route.ts:139 显示 [本章创作指令] 无，同时强行塞入 planContext 和质检抱怨，模型按
        temperature: 0.3 重写整章时，往往会把你刚才续写加进去的剧情修回“符合旧计划”的样子。
  
    ──────
    5. 长期设定同步与记忆检索断层（跨章越写越偏）
  
    1. 「我的设定」中的规则根本没进生成引擎：
        • 用户可以在「我的设定」面板（src/app/[locale]/stories/[id]/StorySettingsPanel.tsx:82-99）修改
        review_preferences（作品质检偏好，例如放宽或调整某些写法要求），但目前只有 /api/evaluate 读取了
        review_preferences，/api/generate、/api/generate/stage 和 /api/refine 完全没有查询和注入这个字段。
        • 同时，premise 和 long_term_outline 在前端只读不可修改，长篇连载中后期作者无法调整全局主线或补充长期规则。
    2. Lorebook 激活过于机械 & 检索文本有遗漏：
        • isLoreCardActive
        仅靠角色名和别名的纯子串匹配激活非固定卡片。如果续写指令只用代词/头衔（“她”、“教练”、“那份文件”）提及某设定
        ，卡就会沉默丢失。
        • src/app/api/generate/route.ts:180 构造 searchText 时漏了 input.
        legacyInstruction；src/app/api/generate/route.ts:182 又把所有 pinned 卡片（包括规则/地点/物品卡）统一标成
        [全局常驻角色：...]。
    3. 跨章记忆压缩过狠：
        • 前章正文只保留末 4000 字（src/lib/chapter-handoff.ts:1），前章大纲和事实由 memory-worker 每章最多提取 8
        条 fact（每条 <=80 字符，见 src/lib/serial-continuity.ts:189-190）。长章节前部细节、氛围要求一旦超过 4000
        字且没进 facts，下一章几乎必然遗忘。
  
    ──────
    6. 模型路由与推理配置限制了复杂指令遵循
  
    • src/lib/ai-config.ts:3 将模型锁定为 deepseek-v4.1-flash，且 src/lib/ai-provider.ts:26 强制在请求体中注入了：
    thinking: { type: 'disabled' }, reasoning_effort: 'none'。
    • 在没有思考链（CoT）的 Flash 模型上，一次性丢入上万字“中英混杂 + 多层优先级 + JSON 偏移量 + 互斥规则 +
    既有正文惯性”的上下文，模型大概率会顺着 continuation
    最近几百字的文风与剧情惯性直接往下续，而忽略掉埋在噪声里的用户控制指令。
    ──────
    二、优化与改进建议（按优先级落地）
  
    P0：立即修正续写提示词组装与冲突源（改动集中在 Prompt 拼接层，见效最快）
  
    1. 彻底重构 generate/route.ts 的 Prompt 层次与续写专用模板
        • 区分“新建章节”与“章内续写”两套结构，不要让续写继续复用带“从头写一章、围绕单场景在后 20% 收束”的整章模板：
            • 新建章节（无 continuation）：世界观设定 → 长期大纲 & 角色档案 → 近期前情（按 Ch N-3 -> N-2 -> N-1
            严格时间顺序排列，不再把第 2 章的 [最近章节] 显示成 无）→ 作品偏好 → 本章要求（最高优先级）→
            篇幅/输出约束。
            • 章内续写（有 continuation）：世界观与核心档案 → 前情摘要 → 本章已生成正文（作为续写基底） →
            本章最初总目标（仅作背景参考，标明如有冲突以最新续写指令为准）→
            【本次续写必须严格执行的核心指令】（置于末尾最后区段，统一中文指令）。
        • 移除给写作模型的 authorWritingDirections 整段 JSON 和 UTF-16 offset：
            • 字符区间 {start, end} 只留给后台 evaluate 质检使用；传给写作模型时，绝不再重复序列化整个 premise
            和已写完的历史续写指令，只提炼当前仍有效力、需要从断点起生效的规则与本次续写指令，直接减少数千至上万
            token 的无效噪音。
    2. 修正 sameChapterContinuationTask 的“禁改向”措辞
        • 把 src/lib/chapter-boundary.ts:5-7 中的 even if the author requests a different scene, time, or direction
        改为仅限制输出格式与分章边界：
            •
            例如：严格遵循作者本次续写要求（包括场景切换、时间推进或剧情转向），从已有正文末尾自然衔接继续撰写；只
            输出新增正文，不要输出任何章节标题或“第X章”字样，也不要擅自开启下一章编号。
    3. 修复 mainInstruction 的置空/错位问题
        • 有 supplementalInstruction 时，src/lib/prompts/zh.ts:71
        的“最高优先级”块必须承载当前生效的续写要求，而原来的章节初衷降级为“本章原定背景/初衷（仅供参考，与最新续写
        要求冲突时让位）”。
    4. 让 generate/route.ts / stage/route.ts / refine/route.ts 读取并注入 review_preferences
        • 确保用户在「我的设定」里写的创作/质检偏好同步进入生成、分段、修订三条链路，与 evaluate 对齐。
  
    ──────
    P1：解绑硬编码规则与规划绑架，让用户指令真正成为第一公民
    1. 拆分 System Prompt 中的“通用文风铁律”与“默认题材包”
        •
        保留真正全局性的文学原则（如非性化底线、现实感/生理逻辑、拒绝陈词滥调、直接白话），把固定角色模板（沈见微/
        沈知秋）、现代职场/称重案例、强制每章“错愕-反抗-妥协三阶”、强制每章必须脱裤挨打从硬编码的 System Override
        下沉为可被“用户本章指令 / review_preferences / 标签选择”明确覆盖的默认题材偏好。
        • 清理 src/lib/tag-story-presets.ts 和 src/lib/quick-story-presets.ts 里的“请创作第一章 /
        生成开场情节”一次性引导语——开篇引导只应放入 opening（仅第 1 章使用），不要永久污染 premise；并统一修复 zh /
        zh-TW / en / ja 和标签之间关于“报数”“长篇首章红线 vs 羞耻标签”的矛盾规则。
    2. 解决 ChapterPlan 冻结与续写覆盖问题
        • 默认不再强行注入侦查风
        defaultChapterPlans：对于新建故事（或当作者显式输入了本章指令时），要么基于用户设定动态规划，要么在用户给出
        具体 instruction 时自动将计划降级为弱参考，避免“调查证据/正面交锋”五步套路劫持用户剧情。
        •
        支持“用户指令刷新/重规划当前章”：如果用户在草稿阶段放弃重写、或通过续写指令明确改变本章走向，允许依据最新指
        令更新或作废尚未兑现的 chapterPlan 条目，且在 author-requirements.ts 中允许 continuation
        作用域声明的明确改向覆盖旧计划中尚未发生的部分（对应 docs/CREATION_ROADMAP.md 中 P1 规划项）。
        • 打通 /api/generate/stage 的续写指令：首章三阶段生成中断或恢复时，允许用户在输入框补充指令并作为
        supplementalInstruction 传入 stage 接口，明确高于阶段模板。
    3. 优化 refine 的指令上下文
        • 在 src/app/[locale]/stories/[id]/ReaderClient.tsx:77-80 和 src/app/api/refine/route.ts
        中，把整章所有生效的 chapter + continuation 指令合并为清晰的中文列表传入 [本章创作指令]，避免因 draft.
        prompt === '' 导致修订时丢失续写指令。
  
    ──────
    P2：长篇记忆精度、UI 透明化与模型策略调优
  
    1. 改进续写“指令可见性”与上下文管理（UI/产品层）
        • 在续写输入框上方增加可折叠的“当前生效约束摘要”（显示：当前章原定目标 / 生效中的局部指令 / 本章 Plan
        目标，支持一键清除或覆盖旧章节目标），避免用户以为“文本框是空的 = 没有任何旧指令在生效”。
        • 允许在 StorySettingsPanel 中编辑 premise（或追加“当前阶段主线补充”）与
        long_term_outline，让长篇中途转向有正式入口。
    2. 提升 Lorebook 与跨章记忆召回
        • searchText 补全 legacyInstruction、supplementalInstruction 以及当前章节计划文本；对 pinned 卡片按实际
        category（角色 / 规则 / 地点 / 道具）渲染前缀，不再统称为 全局常驻角色；过滤掉 entity_state 中的内部
        evidence 元数据，只输出简洁的当前状态文本。
        • 对超过 4000 字的前章或已生成草稿，由前缀压缩摘要（如段落摘要或结构化场景状态）+ 末 3000–4000
        字原文拼接，而不是硬截断丢掉前段关键动机。
    3. 为“强指令遵循”场景启用适度思考与更清晰的结构化输入
        • 如果模型仍保持 deepseek-v4.1-flash，建议对比测试开启轻量 thinking / 取消 reasoning_effort:
        'none'（尤其在带有明确续写约束、多条件排除或情节转向的请求上），或者在 Prompt
        末尾增加一个极短的约束自检提示（例如明确让模型优先对齐“本次续写要求”再动笔）；同时统一正常生成与续写请求的
        默认 temperature（避免未显式传递时依赖上游默认值波动），并将续写默认篇幅选项按场景调整（如整章续写延续
        standard 1200–2000，仅补段才用 short）。
  
    ──────
    如果你希望，我可以按 P0 -> P1 的顺序直接动手改造代码（优先修 generate/route.ts、chapter-
    boundary.ts、prompts/zh.ts、resolve-chapter-instructions.ts 和 ReaderClient.tsx
    中的续写组装逻辑，并补全对应单测验证）

