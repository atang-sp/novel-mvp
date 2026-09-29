export type Locale = 'zh' | 'en' | 'zh-TW' | 'ja';

export interface PromptProvider {
  getSystemPrompt(): string;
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
  }): string;
  
  buildMultiStagePrompt(params: {
    stage: 1 | 2 | 3;
    premise: string;
    instruction: string;
    context?: string;
    loreText?: string;
    priorChapterSummary?: string;
    storyLength?: 'long' | 'short';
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
