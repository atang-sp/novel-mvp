import type { DisciplineLogEntry, DisciplineSpec } from '../serial-continuity-schema';

export type Locale = 'zh' | 'en' | 'zh-TW' | 'ja';
export type PromptVariant = 'psychology' | 'action' | 'plot';

export interface PromptProvider {
  getSystemPrompt(options?: {
    suppressDefaultTrope?: boolean;
    recentDisciplineLog?: Pick<DisciplineLogEntry, 'structure' | 'chapter'>[];
    sequence?: number;
    requireExecution?: boolean;
  }): string;
  getVariantInstruction(variant?: PromptVariant): string;
  formatLoreCard(name: string, category: string, content: string, state: unknown, aliases?: string[] | null): string;
  buildGenerationPrompt(params: {
    premise: string;
    longTermOutline: string;
    loreText: string;
    priorText: string;
    instruction: string;
    continuation?: string;
    variantInstruction: string;
    sequence: number;
    lengthRange: string;
    storyLength?: 'long' | 'short';
    reviewPreferences?: string;
    chapterPlanText?: string;
    activeDirections?: string;
    disciplineSpec?: DisciplineSpec;
    hasExplicitInstruction?: boolean;
    defaultGenrePreference?: string;
  }): string;

  buildContinuationPrompt?(params: {
    premise: string;
    longTermOutline: string;
    chapterPlanText?: string;
    planOverriddenByLatest?: boolean;
    loreText: string;
    priorText: string;
    reviewPreferences?: string;
    existingProse: string;
    originalChapterGoal?: string;
    activeDirections?: string;
    continuationInstruction?: string;
    variantInstruction: string;
    sequence: number;
    lengthRange: string;
    storyLength?: 'long' | 'short';
    continuationTask?: string;
    disciplineSpec?: DisciplineSpec;
  }): string;

  buildMultiStagePrompt(params: {
    stage: 1 | 2 | 3;
    premise: string;
    instruction: string;
    context?: string;
    partialBlock?: string;
    activeDirections?: string;
    loreText?: string;
    writingMemory?: string;
    outline?: string;
    storyLength?: 'long' | 'short';
    reviewPreferences?: string;
    supplementalInstruction?: string;
    lengthRange?: string;
    hasExplicitPunishmentIntent?: boolean;
    negatesPunishment?: boolean;
    hasChapterOverride?: boolean;
    chapterPlanText?: string;
    disciplineSpec?: DisciplineSpec;
  }): string;

  getSuggestPlotPrompt(content: string): string;

  getEnhanceInstructionPrompt(params: {
    instruction: string;
    premise: string;
    draftTail?: string;
    writingMemory?: string;
  }): string;

  getMemoryJobSystemPrompt(): string;
  buildMemoryJobPrompt(params: {
    outline: string;
    lore: string;
    sequence: number;
    content: string;
  }): string;
}
