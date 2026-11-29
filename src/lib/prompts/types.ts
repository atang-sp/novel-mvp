export type Locale = 'zh' | 'en' | 'zh-TW' | 'ja';

export interface PromptProvider {
  getSystemPrompt(options?: { suppressDefaultTrope?: boolean }): string;
  getVariantInstruction(variant?: 'psychology' | 'action' | 'plot'): string;
  formatChapterSegment(sequence: number, title: string | null, content: string): string;
  formatLoreCard(name: string, category: string, content: string, state: unknown): string;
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
    hasExplicitInstruction?: boolean;
    defaultGenrePreference?: string;
  }): string;

  buildContinuationPrompt?(params: {
    premise: string;
    longTermOutline: string;
    chapterPlanText?: string;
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
  }): string;

  buildMultiStagePrompt(params: {
    stage: 1 | 2 | 3;
    premise: string;
    instruction: string;
    context?: string;
    partialBlock?: string;
    activeDirections?: string;
    loreText?: string;
    priorChapterSummary?: string;
    outline?: string;
    storyLength?: 'long' | 'short';
    reviewPreferences?: string;
    supplementalInstruction?: string;
    lengthRange?: string;
    hasExplicitPunishmentIntent?: boolean;
    chapterPlanText?: string;
  }): string;

  getSuggestPlotPrompt(content: string): string;

  getMemoryJobSystemPrompt(): string;
  buildMemoryJobPrompt(params: {
    outline: string;
    lore: string;
    sequence: number;
    content: string;
  }): string;
}
