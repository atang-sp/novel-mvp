import { composeStoryPremise } from '@/lib/story-starters'
import { sameChapterContinuationTask } from '@/lib/chapter-boundary'

const languages = {
  zh: 'Simplified Chinese',
  'zh-TW': 'Traditional Chinese',
  en: 'English',
  ja: 'Japanese',
} as const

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

export function advancedWritingSystem(locale: string) {
  const language = Object.hasOwn(languages, locale) ? languages[locale as keyof typeof languages] : languages.zh
  return `You are a fiction writing assistant. Follow the author's directions for the story and this chapter, including the requested style, format, and length. Preserve established facts and continue from the supplied prose without repeating it. Default to ${language} when the author has not specified an output language. Return only the requested text. Follow applicable safety requirements and keep depictions of harm non-instructional.`
}

export function advancedContinuationTask(sequence: number, locale = 'zh') {
  return sameChapterContinuationTask(sequence, locale)
}

export function buildAdvancedWritingPrompt(input: {
  authorInstruction: string
  continuity: string
  task: string
  outline?: string | null
  lore?: string
  previousChapters?: string
  reviewPreferences?: string
  existingProse?: string
  activeDirections?: string
  continuationInstruction?: string
  chapterInstruction?: string
  variantInstruction?: string
}) {
  return [
    `[Author's story brief]\n${input.authorInstruction}`,
    input.chapterInstruction && `[Author's directions for this chapter]\n${input.chapterInstruction}`,
    `[Established story facts]\n${input.continuity}`,
    input.outline && `[Recent story summary]\n${input.outline}`,
    input.lore && `[Relevant story notes]\n${input.lore}`,
    input.previousChapters && `[Previous chapters]\n${input.previousChapters}`,
    input.reviewPreferences?.trim() && `[Author's story preferences]\n${input.reviewPreferences.trim()}`,
    input.existingProse && `[Prose already written in this chapter]\n${input.existingProse}`,
    input.existingProse ? 'Continue from the end of the supplied prose. Do not repeat it.' : '',
    input.activeDirections?.trim() && `[Active chapter-wide constraints]\n${input.activeDirections.trim()}`,
    input.continuationInstruction?.trim() && `[Latest author directions for the continuation — HIGHEST PRIORITY]\n${input.continuationInstruction.trim()}`,
    input.variantInstruction && `[Requested emphasis]\n${input.variantInstruction}`,
    `[Writing task]\n${input.task}`,
  ].filter(Boolean).join('\n\n').toWellFormed()
}
