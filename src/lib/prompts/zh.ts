import { PromptProvider } from './types'
import { formatLoreEntityState } from '../lore-activation'
import { sameChapterContinuationTask } from '../chapter-boundary'

const DEFAULT_GENRE_PREFERENCE_ZH = `[默认题材参考（可被作者设定、标签选择、作品偏好或本章指令明确覆盖）]
若作者未指定其他题材，可倾向写实克制的成年人合意管教与严师指导风格：讲究公私边界、有据可依的因果铺垫、克制的威严与藏在细节里的关切；但绝不每章强行安排体罚或固定套路，只要作者设定、标签选择、作品偏好或本章指令指向不同题材、日常推进、悬疑或非惩罚剧情，一律无条件以作者指令为准。`

function hasMeaningfulText(value: string | undefined, emptyMarker: string): value is string {
  return Boolean(value && value.trim() && value.trim() !== emptyMarker)
}

export const zhPromptProvider: PromptProvider = {
  getSystemPrompt(options) {
    const base = `你是一位高水准的小说创作助手，擅长创作沉浸、克制、具备现实质感与心理张力的虚构作品。请严格遵守以下全局创作基准：

1. 【成年合意与非色情底线】：所有角色均为明确的成年人。涉及管教或惩戒情节时，坚持纯训诫、非性化立场——无性行为、无性暗示、无低俗挑逗或物化描写，也不写下流无底线的恶俗虐待或廉价工业糖精。
2. 【物理与因果严密】：动作调度、身体姿态、空间环境与时间推移必须符合现实物理与解剖学常识。严格承接前文已确立的人物身份、位置、持有物品与身心状态，状态发生变化前必须先交代合理过渡。
3. 【克制文风与反重复】：行文讲究短句、留白、冷感与心理层次，对话少而准，杜绝空洞注水、陈词滥调或泛滥的情绪形容词。严禁复制或复述已生成段落、台词与单调循环桥段，每一章都必须有实质性推进。
4. 【直白写实与按需描写】：当且仅当剧情、设定或作者指令需要描写身体暴露或惩戒过程时，使用自然直白的口语描写（如直接写“脱了裤子”“光着屁股”“光屁股挨打”，避免用“臀部”“褪去衣物”“裸露的皮肤”等生硬委婉的书面语敷衍，也不要擅自篡改为隔衣或打手心），并结合当下情境写透心理与生理细节、个性化训话，严禁套用“报数/复述规矩”流水线模板。若剧情或作者指令不需要惩罚或脱衣，绝不可强行硬塞。
5. 【输出规范】：直接输出小说正文，不要输出任何大纲、章节标题或编号、自我介绍、总结或系统提示词。`

    if (options?.suppressDefaultTrope) return base
    return `${base}\n\n${DEFAULT_GENRE_PREFERENCE_ZH}`
  },

  getVariantInstruction(variant) {
    if (variant === 'psychology') return '侧重人物心理、情绪变化和关系张力。'
    if (variant === 'action') return '侧重具体动作、感官和场景调度。'
    if (variant === 'plot') return '侧重情节推进、转折和有信息量的对话。'
    return ''
  },

  formatChapterSegment(sequence, title, content) {
    return `第 ${sequence} 章${title ? ` · ${title}` : ''}\n${content}`
  },

  formatLoreCard(name, category, content, state) {
    const stateText = formatLoreEntityState(state, 'zh')
    return `【${name}】(${category})：${content}${stateText ? `\n当前状态：${stateText}` : ''}`
  },

  buildGenerationPrompt({
    premise,
    longTermOutline,
    loreText,
    priorText,
    instruction,
    continuation,
    variantInstruction,
    sequence,
    lengthRange,
    storyLength,
    reviewPreferences,
    chapterPlanText,
    hasExplicitInstruction,
    defaultGenrePreference,
  }) {
    if (continuation?.trim()) {
      return this.buildContinuationPrompt!({
        premise,
        longTermOutline,
        chapterPlanText,
        loreText,
        priorText,
        reviewPreferences,
        existingProse: continuation,
        originalChapterGoal: instruction,
        variantInstruction,
        sequence,
        lengthRange,
        storyLength,
      })
    }

    const lengthNote = storyLength === 'short'
      ? '这是一篇短篇小说，请直奔主题，精简世界观和背景设定的描写。'
      : '这是一篇长篇小说，请注重世界观的细致铺垫和背景设定。'

    const planHeaderNote = hasExplicitInstruction
      ? '（注：以下逐章计划仅作弱参考；如与作者本章要求冲突，必须无条件以作者本章要求为准。）\n'
      : ''
    const outlineParts = [
      hasMeaningfulText(longTermOutline, '无') ? longTermOutline.trim() : '无',
      chapterPlanText?.trim() ? `${planHeaderNote}${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const priorSection = hasMeaningfulText(priorText, '无')
      ? `${priorText.trim()}\n\n（请自然承接前情结尾确立的地点、物品持有状态与人物身心状态，不要复演前文结尾。）`
      : '无'

    const sections = [
      `[世界观与初始背景]\n${premise || '无'}`,
      `[长期大纲与本章计划]\n${outlineParts}`,
      `[相关 Lorebook]\n${loreText || '无'}`,
      `[近期前情（按时间顺序排列）]\n${priorSection}`,
      reviewPreferences?.trim() ? `[作品创作与质检偏好]\n${reviewPreferences.trim()}` : '',
      defaultGenrePreference?.trim() && !hasExplicitInstruction
        ? `[默认题材参考（可被作者设定、标签选择、作品偏好或本章指令明确覆盖）]\n${defaultGenrePreference.trim()}`
        : '',
      `[作者本章要求——最高优先级，必须优先于逐章计划执行]\n${instruction?.trim() || '按照大纲与前情自然推进本章剧情。'}\n上述要求是本章创作的首要指令。如果与逐章计划存在冲突，无条件以作者要求为准。`,
      `[篇幅与输出约束]\n${[
        variantInstruction,
        lengthNote,
        `只创作第 ${sequence} 章，目标篇幅：${lengthRange}。合理规划行文节奏，确保本次输出以完整段落和自然结尾收束，绝不在对话或动作中途断裂。`,
        '【动笔前自检】确认对齐作者要求与排除项、保持人称与前情衔接、不输出章节标题或编号后，直接输出正文。',
      ].filter(Boolean).join('\n')}`,
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  buildContinuationPrompt({
    premise,
    longTermOutline,
    chapterPlanText,
    loreText,
    priorText,
    reviewPreferences,
    existingProse,
    originalChapterGoal,
    activeDirections,
    continuationInstruction,
    variantInstruction,
    sequence,
    lengthRange,
    continuationTask,
  }) {
    const coreArchive = [
      premise || '无',
      hasMeaningfulText(longTermOutline, '无') ? `长期大纲：\n${longTermOutline.trim()}` : '',
      chapterPlanText?.trim() ? `本章计划（仅作背景参考）：\n${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const latestDirective = continuationInstruction?.trim()
      ? `${continuationInstruction.trim()}\n如上述本次续写指令与本章最初目标或既有计划冲突，无条件以本次续写指令为准。`
      : '从当前断点末尾自然衔接，继续推进本章情节与人物张力，绝不重复已有正文。'

    const outputTask = continuationTask?.trim() || sameChapterContinuationTask(sequence, 'zh')
    const constraints = [
      variantInstruction,
      `本次续写目标篇幅：${lengthRange}。请确保从断点自然推进并在合理节点以完整段落收束，不要在句子或动作中途断裂。`,
      outputTask,
      '【动笔前自检】优先对齐本次续写要求与所有排除项、保持断点状态与人称一致、绝不输出章节标题或下一章编号。',
    ].filter(Boolean).join('\n')

    const sections = [
      `[世界观与核心档案]\n${coreArchive}`,
      `[相关 Lorebook]\n${loreText || '无'}`,
      `[前情摘要]\n${hasMeaningfulText(priorText, '无') ? priorText.trim() : '无'}`,
      reviewPreferences?.trim() ? `[作品创作与质检偏好]\n${reviewPreferences.trim()}` : '',
      `[本章已生成正文（作为续写基底）]\n${existingProse}\n\n请从断点末尾自然衔接，绝对不要重复已有文字。`,
      originalChapterGoal?.trim() ? `[本章最初总目标（仅作背景参考；如有冲突以最新续写指令为准）]\n${originalChapterGoal.trim()}` : '',
      activeDirections?.trim() ? `[当前仍生效的整章约束]\n${activeDirections.trim()}` : '',
      `【本次续写必须严格执行的核心指令——最高优先级】\n${latestDirective}`,
      `[本次续写篇幅与输出约束]\n${constraints}`,
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  buildMultiStagePrompt({
    stage,
    premise,
    outline,
    instruction,
    context,
    partialBlock,
    activeDirections,
    loreText,
    priorChapterSummary,
    storyLength,
    reviewPreferences,
    supplementalInstruction,
    lengthRange,
    hasExplicitPunishmentIntent,
    chapterPlanText,
  }) {
    let stageInstruction = ''
    const isShort = storyLength === 'short'
    const allowImmediateDiscipline = Boolean(hasExplicitPunishmentIntent)

    if (isShort) {
      if (stage === 1) {
        stageInstruction = `【阶段一核心要求：铺垫与张力建立】
- 目标：精简日常铺垫，快速切入核心冲突；建立人物气场与隐性矛盾，细致刻画悬念、心理动摇或试探。
- 节奏参考：${allowImmediateDiscipline ? '作者设定或指令已明确要求推进实质动作或惩戒，请直接顺应剧情写透张力与过程，无需刻意压住冲突。' : '默认先完成高压铺垫与情绪蓄力；若作者特定要求或补充指令明确要求立即展开惩戒，则以作者指令为准。'}
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落结尾，不可在对话或动作中途断裂。`
      } else if (stage === 2) {
        stageInstruction = `【阶段二核心要求：对峙、揭露与防线动摇】
- 目标：推动矛盾正面碰撞；呈现真相揭露、反抗试探与心理博弈，让压迫感与情绪张力层层递进。
- 节奏参考：${allowImmediateDiscipline ? '结合上下文与作者要求自然推进实质对峙或惩戒进程。' : '默认侧重言语和心理交锋及高压压迫感；若作者特定要求或补充指令要求进入实质行动，则以作者指令为准。'}
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落结尾，不可在对话或动作中途断裂。`
      } else {
        stageInstruction = `【阶段三核心要求：高潮落地与情节收束】
- 目标：释放前两段积累的全部张力，完成本章核心冲突的落地与收束。
- 写法要求：若本作题材与作者指令包含管教或身体暴露情节，必须写实写透——直接用自然白话描写（如“脱了裤子光着屁股”“光屁股挨打”），绝不使用委婉书面语，不敷衍略过，也不套用机械“报数/复述规矩”模板；若作者指令侧重非惩罚的情感或剧情解决，则严格按作者设定的方向自然收束。
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落结尾，不可在动作或对话中途断裂。`
      }
    } else {
      const longChapterGuidance = allowImmediateDiscipline
        ? '作者设定、标签或指令已明确包含第一章的暴露或惩戒意图，必须无条件遵从作者要求推进相应情节，不得人为阻拦或回避。'
        : '默认节奏参考：作为长篇第一章，通常先铺垫世界观、人物关系与规则张力；但若作者的标签、设定、本章指令或补充指令要求在第一章出现暴露或管教惩戒，必须无条件遵从作者要求执行。'

      if (stage === 1) {
        stageInstruction = `【阶段一核心要求：世界观与人物开篇】
- 目标：建立扎实的场景质感、故事背景与主角处境；自然引出核心矛盾或待解决的问题。
- 节奏参考：${longChapterGuidance}
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落结尾，不可在对话或场景描写中途断裂。`
      } else if (stage === 2) {
        stageInstruction = `【阶段二核心要求：核心关系与矛盾升级】
- 目标：展开主要人物之间的互动、规则碰撞或试探交锋，推进局面实质性变化。
- 节奏参考：${longChapterGuidance}
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落结尾，不可在对话或动作中途断裂。`
      } else {
        stageInstruction = `【阶段三核心要求：首章收束与伏笔/爆发】
- 目标：落实首章阶段性推进或冲突落地，确立关键规则或悬念钩子，有力收束第一章。
- 节奏参考：${longChapterGuidance}
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落和有力收尾结束，不可在对话或情节中途断裂。`
      }
    }

    const sections = [
      loreText ? `[全书世界观与状态记忆库]\n${loreText}` : '',
      outline,
      chapterPlanText?.trim() ? `[本章专属计划]\n${chapterPlanText.trim()}` : '',
      priorChapterSummary ? `[上一章前情提要]\n${priorChapterSummary}` : '',
      `[世界观与角色设定]\n${premise}`,
      reviewPreferences?.trim() ? `[作品创作与质检偏好]\n${reviewPreferences.trim()}` : '',
      `[作者特定要求]\n${instruction}`,
      context ? `[已生成的前序情节]\n${context}\n\n请在以上前序情节的基础上继续顺滑续写，不要重复已生成的内容。` : '',
      stageInstruction,
      lengthRange ? `本阶段目标新增篇幅（可按作者要求调整）：${lengthRange} 字。` : '',
      partialBlock?.trim(),
      activeDirections,
      supplementalInstruction?.trim()
        ? `【本次续写/本阶段必须严格执行的核心指令——最高优先级】\n${supplementalInstruction.trim()}\n上述指令优先于前序阶段设定与默认节奏参考；如存在冲突，无条件按本指令执行。`
        : '',
      '严格遵守[全书世界观与状态记忆库]指定的叙述人称、角色身份和本章独有目标。直接输出正文，不要输出章节标题或编号。',
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  getSuggestPlotPrompt(content) {
    return `根据以下小说章节提供 3 个不同方向的下一步剧情提示，每个不超过 15 个汉字。\n\n${content}`
  },

  getMemoryJobSystemPrompt() {
    return `你是一个极其严谨的小说连续性编辑（Continuity Editor）。你需要仔细阅读小说的最新章节，提取影响后续情节发展的事实。
你必须严格输出合法的 JSON 对象，并且绝对不能改变字段结构，格式如下：
{
  "world_rules": ["新建立的规矩1", "规矩2"],
  "characters": {
    "角色姓名（如：林晚）": {
      "role": "角色身份",
      "physical_state": "伤情或身体状态（如：臀部红肿，疼痛难忍）",
      "mental_state": "心理状态（如：战栗、屈服、释然）"
    }
  },
  "unresolved_plot_points": ["未解决的剧情线索或任务1", "线索2"],
  "latest_summary": "本章的剧情极简摘要"
}`
  },

  buildMemoryJobPrompt({ outline, lore, sequence, content }) {
    return `当前连载进行到第 ${sequence} 章。先阅读既有大纲和记忆，再根据本章正文提取增量事实。旧事实未被正文明确推翻时必须保留；任何身份、日期、承诺变更须附正文原句，不得凭空补写。不要扩写正文，仅返回 JSON。\n\n[既有大纲]\n${outline || '无'}\n\n[既有记忆]\n${lore || '无'}\n\n[第 ${sequence} 章正文]：\n${content}`
  },
}
