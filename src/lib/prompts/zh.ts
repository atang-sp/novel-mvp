import { PromptProvider } from './types'
import { formatLoreEntityState } from '../lore-activation'
import { sameChapterContinuationTask } from '../chapter-boundary'
import {
  buildFinalChecklist,
  getDisciplineCraftGuidance,
  getGlobalWritingBaseline,
  getVariantDirective,
} from './shared'

function hasMeaningfulText(value: string | undefined, emptyMarker: string): value is string {
  return Boolean(value && value.trim() && value.trim() !== emptyMarker)
}

export const zhPromptProvider: PromptProvider = {
  getSystemPrompt(options) {
    const base = getGlobalWritingBaseline('zh', { mode: 'standard' })
    if (options?.suppressDefaultTrope) return base
    return `${base}\n\n${getDisciplineCraftGuidance('zh', {
      recentDisciplineLog: options?.recentDisciplineLog,
      sequence: options?.sequence,
      requireExecution: options?.requireExecution,
    })}`
  },

  getVariantInstruction(variant) {
    return getVariantDirective(variant, 'zh')
  },

  formatLoreCard(name, category, content, state, aliases) {
    const stateText = formatLoreEntityState(state, 'zh', aliases)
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
    activeDirections,
    disciplineSpec,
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
        activeDirections,
        disciplineSpec,
        variantInstruction,
        sequence,
        lengthRange,
        storyLength,
      })
    }

    const lengthNote = storyLength === 'short'
      ? '这是一篇短篇小说，请直奔主题，精简世界观和背景设定的描写。'
      : sequence > 1
        ? `这是长篇连载的第 ${sequence} 章，直接推进本章核心冲突、互动与人物状态变化，避免重复铺垫已交代的世界观和背景。`
        : '这是一篇长篇小说，请注重世界观的细致铺垫和背景设定。'

    const outlineParts = [
      hasMeaningfulText(longTermOutline, '无') ? longTermOutline.trim() : '无',
      chapterPlanText?.trim() ? chapterPlanText.trim() : '',
    ].filter(Boolean).join('\n\n')

    const finalChecklist = buildFinalChecklist('zh', {
      chapterGoal: instruction,
      activeDirections,
      variantInstruction,
      isContinuation: false,
      disciplineSpec,
    })

    const sections = [
      `[作者本章要求]\n${instruction?.trim() || '按照大纲与前情自然推进本章剧情。'}\n作者本章要求决定后续剧情。`,
      `[世界观与初始背景]\n${premise || '无'}`,
      `[长期大纲与本章计划]\n${outlineParts}`,
      `[相关 Lorebook]\n${loreText || '无'}`,
      priorText.trim() && `[剧情进度与既定事实]\n${priorText.trim()}`,
      reviewPreferences?.trim() ? `[作品创作与质检偏好]\n${reviewPreferences.trim()}` : '',
      defaultGenrePreference?.trim() && !hasExplicitInstruction
        ? `[默认题材参考（可被作者设定、标签选择、作品偏好或本章指令明确覆盖）]\n${defaultGenrePreference.trim()}`
        : '',
      activeDirections?.trim() || '',
      `[篇幅与输出约束]\n${[
        variantInstruction,
        lengthNote,
        `只创作第 ${sequence} 章，目标篇幅：${lengthRange}。合理规划行文节奏，确保本次输出以完整段落和自然结尾收束，绝不在对话或动作中途断裂。`,
      ].filter(Boolean).join('\n')}`,
      finalChecklist,
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  buildContinuationPrompt({
    premise,
    longTermOutline,
    chapterPlanText,
    planOverriddenByLatest,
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
    disciplineSpec,
  }) {
    const latest = continuationInstruction?.trim()
    const goal = originalChapterGoal?.trim()
    const planLabel = planOverriddenByLatest
      ? '本章原计划（已被最新续写指示覆盖——仅作背景参考，若有冲突一律以最新续写指示为准）：'
      : '本章计划（仅作背景参考）：'

    const coreArchive = [
      premise || '无',
      hasMeaningfulText(longTermOutline, '无') ? `长期大纲：\n${longTermOutline.trim()}` : '',
      chapterPlanText?.trim() ? `${planLabel}\n${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const latestDirective = latest
      ? `${latest}\n以本次指令推进，遵守既定事实、仍生效的约束和排除项。`
      : goal
        ? `继续完成本章推进目标（从当前断点自然衔接，不重复已写完部分，并遵守既定事实与仍生效的约束）：\n${goal}`
        : '从当前断点末尾自然衔接，继续推进本章情节与人物张力，绝不重复已有正文。'

    const outputTask = continuationTask?.trim() || sameChapterContinuationTask(sequence, 'zh')
    const constraints = [
      variantInstruction,
      `本次续写目标篇幅：${lengthRange}。请确保从断点自然推进并在合理节点以完整段落收束，不要在句子或动作中途断裂。`,
      outputTask,
    ].filter(Boolean).join('\n')

    const goalSection = goal
      ? latest
        ? `[本章最初总目标（仅作背景参考；如有冲突以最新续写指令为准）]\n${goal}`
        : `[当前仍需继续完成的本章推进目标（不重复已写完部分；如有冲突以最新续写指令为准）]\n${goal}`
      : ''

    const finalChecklist = buildFinalChecklist('zh', {
      latestDirective: latest,
      chapterGoal: goal,
      activeDirections,
      variantInstruction,
      isContinuation: true,
      disciplineSpec,
    })

    const sections = [
      `【本次续写必须严格执行的核心指令——最高优先级】\n${latestDirective}`,
      `[世界观与核心档案]\n${coreArchive}`,
      `[相关 Lorebook]\n${loreText || '无'}`,
      priorText.trim() && `[剧情进度与既定事实]\n${priorText.trim()}`,
      reviewPreferences?.trim() ? `[作品创作与质检偏好]\n${reviewPreferences.trim()}` : '',
      `[本章已生成正文（作为续写基底）]\n${existingProse}\n\n请从断点末尾自然衔接，绝对不要重复已有文字。`,
      goalSection,
      activeDirections?.trim() ? `[当前仍生效的整章约束]\n${activeDirections.trim()}` : '',
      `[本次续写篇幅与输出约束]\n${constraints}`,
      finalChecklist,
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
    writingMemory,
    storyLength,
    reviewPreferences,
    supplementalInstruction,
    lengthRange,
    hasExplicitPunishmentIntent,
    negatesPunishment,
    hasChapterOverride,
    chapterPlanText,
    disciplineSpec,
  }) {
    let stageInstruction = ''
    const isShort = storyLength === 'short'
    const allowImmediateDiscipline = Boolean(hasExplicitPunishmentIntent) && !negatesPunishment
    const nonPunishment = Boolean(negatesPunishment)
    const redirected = nonPunishment || (hasChapterOverride !== undefined
      ? hasChapterOverride
      : Boolean(supplementalInstruction?.trim() || activeDirections?.trim()))

    if (nonPunishment) {
      if (stage === 1) {
        stageInstruction = `【阶段一核心要求：场景开篇与关系铺垫】
- 目标：按照作者设定、备注或本章指令扎实建立场景与人物互动，自然推进日常相处、对话或局面变化；严禁强行铺垫或插入体罚、脱衣情节。
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落结尾，不可在对话或动作中途断裂。`
      } else if (stage === 2) {
        stageInstruction = `【阶段二核心要求：主线互动与情绪推进】
- 目标：围绕作者要求展开对话交锋、事件调查、关系调适或温和过渡，推进局势实质性变化；当前指令已排除惩罚，绝不硬塞身体惩戒或暴露桥段。
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落结尾，不可在对话或动作中途断裂。`
      } else {
        stageInstruction = `【阶段三核心要求：承接非惩罚方向并完成本章收束】
- 目标：严格遵从作者设定、备注与当前生效指令（包含暂缓或取消惩罚的约定），用日常互动、情感沟通、修复或悬念余韵完成第 1 章收束，绝不退回硬编码的爆发或体罚模板。
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落结尾，不可在动作或对话中途断裂。`
      }
    } else if (isShort) {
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
      } else if (redirected) {
        stageInstruction = `【阶段三核心要求：承接最新转向并完成本章收束】
- 目标：严格以作者最新的补充/转向指令和当前生效的整章约束为主导，顺承前文完成本章收束，绝不退回被覆盖的旧有爆发模板。
- 写法要求：若当前生效剧情与作者指令仍包含管教或身体暴露，必须用自然白话写实写透（如直接写“脱了裤子光着屁股”“光屁股挨打”），绝不使用委婉书面语，不敷衍略过，也不套用机械“报数/复述规矩”模板；若最新指令转向对话、安抚或非惩罚结局，则严格按最新方向自然收束。
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落结尾，不可在动作或对话中途断裂。`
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
      } else if (redirected) {
        stageInstruction = `【阶段三核心要求：承接最新转向并收束第一章】
- 目标：严格承接作者最新的续写/转向指令与当前生效约束，顺畅推进并收束第一章；若当前剧情已转向非惩罚或特定安排，绝不退回硬编码的爆发或体罚模板。若剧情涉及管教或暴露，须使用直白白话写透物理与心理细节，不委婉、不敷衍略过。
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落和有力收尾结束，不可在对话或情节中途断裂。`
      } else {
        stageInstruction = `【阶段三核心要求：首章收束与伏笔/爆发】
- 目标：落实首章阶段性推进或冲突落地，确立关键规则或悬念钩子，有力收束第一章。若剧情涉及管教或暴露，须使用自然直白的口语写透过程与触感（如“脱了裤子光着屁股”“光屁股挨打”），绝不委婉敷衍或套用报数模板。
- 节奏参考：${longChapterGuidance}
- 【收束要求】：请在指定篇幅内自然收束本阶段，以完整段落和有力收尾结束，不可在对话或情节中途断裂。`
      }
    }

    const finalChecklist = buildFinalChecklist('zh', {
      latestDirective: supplementalInstruction,
      chapterGoal: instruction,
      activeDirections,
      isContinuation: Boolean(context?.trim() || partialBlock?.trim()),
      disciplineSpec,
    })

    const sections = [
      supplementalInstruction?.trim()
        ? `【本次续写/本阶段必须严格执行的核心指令——最高优先级】\n${supplementalInstruction.trim()}\n上述指令优先于前序阶段设定与默认节奏参考；如存在冲突，无条件按本指令执行。`
        : '',
      instruction?.trim() ? `[作者特定要求]\n${instruction.trim()}` : '',
      loreText ? `[全书世界观与状态记忆库]\n${loreText}` : '',
      outline,
      chapterPlanText?.trim() ? `[本章专属计划]\n${chapterPlanText.trim()}` : '',
      writingMemory ? `[剧情进度与既定事实]\n${writingMemory}` : '',
      `[世界观与角色设定]\n${premise}`,
      reviewPreferences?.trim() ? `[作品创作与质检偏好]\n${reviewPreferences.trim()}` : '',
      context ? `[已生成的前序情节]\n${context}\n\n请在以上前序情节的基础上继续顺滑续写，不要重复已生成的内容。` : '',
      stageInstruction,
      lengthRange ? `本阶段目标新增篇幅（可按作者要求调整）：${lengthRange} 字。` : '',
      partialBlock?.trim(),
      activeDirections,
      finalChecklist,
      '严格遵守[全书世界观与状态记忆库]指定的叙述人称、角色身份和本章独有目标。直接输出正文，不要输出章节标题或编号。',
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  getSuggestPlotPrompt(content) {
    return `根据以下小说章节提供 3 个不同方向的下一步剧情提示，每个不超过 15 个汉字。\n\n${content}`
  },

  getEnhanceInstructionPrompt({ instruction, premise, draftTail, writingMemory }) {
    const sections = [
      '你是一位专业的小说写作顾问。你的任务是增强作者给出的写作方向指令，使其更加具体、贴合故事上下文，同时严格保留作者的原始意图。',
      '要求：',
      '- 保留作者原始指令中的核心意图和方向，不要偏离',
      '- 结合故事背景和已有情节，补充具体的角色名、场景细节、情绪走向',
      '- 如果故事涉及管教/训诫（spanking/discipline）主题，可适当补充相关情节暗示',
      '- 输出仍然是给 AI 写手的方向描述（指令语气），不是散文',
      '- 增强后的指令不超过 500 字',
      '- 直接输出增强后的指令文本，不要加任何前缀说明',
      '',
      `[作者原始指令]\n${instruction}`,
      premise ? `\n[故事前提]\n${premise.slice(0, 2000)}` : '',
      draftTail ? `\n[最近情节]\n${draftTail.slice(0, 2000)}` : '',
      writingMemory ? `\n[角色与世界状态]\n${writingMemory.slice(0, 2000)}` : '',
    ]
    return sections.filter(Boolean).join('\n')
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
