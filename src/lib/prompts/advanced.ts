import type { DisciplineLogEntry } from '@/lib/serial-continuity-schema'
import { composeStoryPremise } from '@/lib/story-starters'
import { sameChapterContinuationTask } from '@/lib/chapter-boundary'
import { buildFinalChecklist, getDisciplineCraftGuidance, getGlobalWritingBaseline, normalizePromptLocale } from './shared'
import type { Locale } from './types'

export function isAdvancedStory(settings: Record<string, unknown> | null | undefined) {
  return settings?.creationMode === 'advanced'
}

export function advancedStoryInstruction(settings: Record<string, unknown>, premise: string): string | undefined {
  if (!isAdvancedStory(settings)) return undefined
  const background = typeof settings.background === 'string' ? settings.background : ''
  const locale = typeof settings.language === 'string' ? settings.language : 'zh'
  // Older releases wrapped a single brief in two section headings. The story premise is authoritative.
  const brief = background.trim() && premise === composeStoryPremise(background, '', '', locale) ? background.trim() : premise
  return brief.toWellFormed()
}

export function advancedWritingSystem(
  locale: string,
  options?: {
    suppressDefaultTrope?: boolean
    recentDisciplineLog?: Pick<DisciplineLogEntry, 'structure' | 'chapter'>[]
    sequence?: number
    requireExecution?: boolean
  },
) {
  const normalized = normalizePromptLocale(locale)
  const base = getGlobalWritingBaseline(normalized, { mode: 'advanced', outputLanguage: normalized })
  if (options?.suppressDefaultTrope) return base
  return `${base}\n\n${getDisciplineCraftGuidance(normalized, {
    recentDisciplineLog: options?.recentDisciplineLog,
    sequence: options?.sequence,
    requireExecution: options?.requireExecution,
  })}`
}

export function advancedContinuationTask(sequence: number, locale = 'zh') {
  return sameChapterContinuationTask(sequence, locale)
}

export function localizedAdvancedTask(options: {
  locale?: string
  sequence?: number
  hasProse?: boolean
  continuationTask?: string
  lengthRange?: string
  stageMode?: boolean
}): string {
  const locale = normalizePromptLocale(options.locale)
  const seq = options.sequence ?? 1
  const length = options.lengthRange
  const cont = options.continuationTask?.trim()

  if (options.stageMode) {
    if (locale === 'zh-TW') {
      return [
        '請嚴格按照作者設定與當前指示推進第一章。',
        cont,
        length && `除非作者另有指定，本次目標新增篇幅約為 ${length} 字。`,
      ].filter(Boolean).join('\n')
    }
    if (locale === 'en') {
      return [
        'Complete the opening chapter according to the author’s directions.',
        cont,
        length && `Aim for ${length} additional characters unless the author specifies a different length.`,
      ].filter(Boolean).join('\n')
    }
    if (locale === 'ja') {
      return [
        '著者の設定と現在の指示に従って第一章を進めてください。',
        cont,
        length && `著者が別指定しない限り、今回追加する分量は ${length} 文字前後を目安にしてください。`,
      ].filter(Boolean).join('\n')
    }
    return [
      '请严格按照作者设定与当前指示推进第一章。',
      cont,
      length && `除非作者另有指定，本次目标新增篇幅约为 ${length} 字。`,
    ].filter(Boolean).join('\n')
  }

  if (options.hasProse) {
    if (locale === 'zh-TW') {
      return [cont, length && `除非作者另有指定，本次新增篇幅請控制在這段區間節奏內：${length}。`].filter(Boolean).join('\n')
    }
    if (locale === 'en') {
      return [cont, length && `Use ${length} as the amount of new prose unless the author specifies a different length.`].filter(Boolean).join('\n')
    }
    if (locale === 'ja') {
      return [cont, length && `著者が別の分量を指定しない限り、今回書き足す本文の目安は ${length} としてください。`].filter(Boolean).join('\n')
    }
    return [cont, length && `除非作者另有指定，本次新增篇幅请控制在这段区间节奏内：${length}。`].filter(Boolean).join('\n')
  }

  if (locale === 'zh-TW') {
    return `僅撰寫第 ${seq} 章正文。${length ? `除非作者另有指定，請參考目標篇幅：${length}，` : ''}並在自然收束處以完整段落結束。`
  }
  if (locale === 'en') {
    return `Write only chapter ${seq}. ${length ? `Use ${length} as a pacing target unless the author specifies a different length. ` : ''}End at a natural break with a complete paragraph.`
  }
  if (locale === 'ja') {
    return `第${seq}章の本文のみを執筆してください。${length ? `著者が別指定しない限り、目標分量は ${length} を目安とし、` : ''}自然な区切りで完結した段落にしてください。`
  }
  return `仅撰写第 ${seq} 章正文。${length ? `除非作者另有指定，请参考目标篇幅：${length}，` : ''}并在自然收束处以完整段落结束。`
}

const ADVANCED_LABELS: Record<Locale, {
  latestContinuation: string
  activeGoalContinuation: string
  chapterInstruction: string
  chapterGoalWithOverride: string
  storyBrief: string
  continuity: string
  outline: string
  lore: string
  reviewPreferences: string
  existingProse: string
  existingProseNote: string
  activeDirections: string
  variant: string
  task: string
}> = {
  zh: {
    latestContinuation: '【本次续写必须严格执行的核心指令——最高优先级】',
    activeGoalContinuation: '【当前仍需继续完成的本章推进目标——最高优先级（请从断点衔接推进，不重复已写完部分）】',
    chapterInstruction: '[作者本章要求]',
    chapterGoalWithOverride: '[本章原定目标（如有冲突以最新续写指令为准）]',
    storyBrief: '[作者全书设定与创作简报]',
    continuity: '[剧情进度与既定事实]',
    outline: '[近期剧情大纲]',
    lore: '[相关设定卡与参考笔记]',
    reviewPreferences: '[作品创作与质检偏好]',
    existingProse: '[本章已生成正文（作为续写基底）]',
    existingProseNote: '请从断点末尾自然衔接，绝对不要重复已有文字。',
    activeDirections: '[当前仍生效的整章约束]',
    variant: '[本次重点侧重]',
    task: '[本次写作任务]',
  },
  'zh-TW': {
    latestContinuation: '【本次續寫必須嚴格執行的核心指令——最高優先級】',
    activeGoalContinuation: '【當前仍需繼續完成的本章推進目標——最高優先級（請從斷點銜接推進，不重複已寫完部分）】',
    chapterInstruction: '[作者本章要求]',
    chapterGoalWithOverride: '[本章原定目標（如有衝突以最新續寫指令為準）]',
    storyBrief: '[作者全書設定與創作簡報]',
    continuity: '[劇情進度與既定事實]',
    outline: '[近期劇情大綱]',
    lore: '[相關設定卡與參考筆記]',
    reviewPreferences: '[作品創作與質檢偏好]',
    existingProse: '[本章已生成正文（作為續寫基底）]',
    existingProseNote: '請從斷點末尾自然銜接，絕對不要重複已有文字。',
    activeDirections: '[當前仍生效的整章約束]',
    variant: '[本次重點側重]',
    task: '[本次寫作任務]',
  },
  en: {
    latestContinuation: '[Latest Author Directions for This Continuation — HIGHEST PRIORITY]',
    activeGoalContinuation: '[Active Chapter Goal to Continue Fulfilling — HIGHEST PRIORITY (Advance from breakpoint without repeating completed parts)]',
    chapterInstruction: '[Author Directions for This Chapter]',
    chapterGoalWithOverride: '[Original Chapter Goal (overridden by latest continuation directions if conflicting)]',
    storyBrief: '[Author Story Brief & Premise]',
    continuity: '[Story Progress & Established Facts]',
    outline: '[Recent Story Outline]',
    lore: '[Relevant Lore & Reference Notes]',
    reviewPreferences: '[Story Creative & Review Preferences]',
    existingProse: '[Prose Already Written in This Chapter (Continuation Base)]',
    existingProseNote: 'Continue seamlessly from the end of this breakpoint without repeating existing prose.',
    activeDirections: '[Active Chapter-Wide Constraints]',
    variant: '[Requested Emphasis]',
    task: '[Writing Task]',
  },
  ja: {
    latestContinuation: '【今回の続筆で厳守すべき核心指示——最優先事項】',
    activeGoalContinuation: '【現在も継続して達成すべき本章の推進目標——最優先事項（既出部分を繰り返さずブレークポイントから自然に書き継ぐ）】',
    chapterInstruction: '[著者の本章への要望]',
    chapterGoalWithOverride: '[本章の当初目標（矛盾する場合は最新の続筆指示を優先）]',
    storyBrief: '[著者の作品全体設定・創作ブリーフ]',
    continuity: '[物語の進行と確定事項]',
    outline: '[直近のアウトライン]',
    lore: '[関連設定カード・参考メモ]',
    reviewPreferences: '[作品の執筆・品質方針]',
    existingProse: '[本章の既出本文（続筆のベース）]',
    existingProseNote: '末尾のブレークポイントから自然に書き継ぎ、既出の文章を絶対に繰り返さないでください。',
    activeDirections: '[現在も有効な章全体の制約]',
    variant: '[今回の重点]',
    task: '[今回の執筆タスク]',
  },
}

export function buildAdvancedWritingPrompt(input: {
  authorInstruction: string
  continuity: string
  task: string
  locale?: string
  outline?: string | null
  lore?: string
  reviewPreferences?: string
  existingProse?: string
  activeDirections?: string
  continuationInstruction?: string
  chapterInstruction?: string
  variantInstruction?: string
}) {
  const locale = normalizePromptLocale(input.locale)
  const labels = ADVANCED_LABELS[locale]
  const hasProse = Boolean(input.existingProse?.trim())
  const latest = input.continuationInstruction?.trim()
  const chapterGoal = input.chapterInstruction?.trim()

  const topDirectionBlock = latest
    ? `${labels.latestContinuation}\n${latest}`
    : hasProse && chapterGoal
      ? `${labels.activeGoalContinuation}\n${chapterGoal}`
      : ''

  const chapterInstructionBlock = chapterGoal
    ? latest
      ? `${labels.chapterGoalWithOverride}\n${chapterGoal}`
      : !hasProse
        ? `${labels.chapterInstruction}\n${chapterGoal}`
        : `${labels.activeGoalContinuation}\n${chapterGoal}`
    : ''

  const outlineBlock = input.outline?.trim()
    ? /^[\[【]/.test(input.outline.trim())
      ? input.outline.trim()
      : `${labels.outline}\n${input.outline.trim()}`
    : ''

  const activeDirText = input.activeDirections?.trim()
  const activeDirectionsBlock = activeDirText
    ? /^[\[【]/.test(activeDirText)
      ? activeDirText
      : `${labels.activeDirections}\n${activeDirText}`
    : ''

  const checklist = buildFinalChecklist(locale, {
    latestDirective: latest,
    chapterGoal,
    activeDirections: activeDirText,
    variantInstruction: input.variantInstruction,
    isContinuation: hasProse,
  })

  return [
    topDirectionBlock,
    !hasProse && chapterInstructionBlock,
    `${labels.storyBrief}\n${input.authorInstruction}`,
    input.continuity?.trim() && `${labels.continuity}\n${input.continuity.trim()}`,
    outlineBlock,
    input.lore?.trim() && `${labels.lore}\n${input.lore.trim()}`,
    input.reviewPreferences?.trim() && `${labels.reviewPreferences}\n${input.reviewPreferences.trim()}`,
    hasProse && `${labels.existingProse}\n${input.existingProse}\n\n${labels.existingProseNote}`,
    hasProse && latest && chapterInstructionBlock,
    activeDirectionsBlock,
    input.variantInstruction?.trim() && `${labels.variant}\n${input.variantInstruction.trim()}`,
    `${labels.task}\n${input.task}`,
    checklist,
  ].filter(Boolean).join('\n\n').toWellFormed()
}
