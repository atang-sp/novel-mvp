export type Locale = 'zh' | 'en' | 'zh-TW';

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
  }): string;
  
  buildMultiStagePrompt(params: {
    stage: 1 | 2 | 3;
    premise: string;
    instruction: string; // original custom prompt
    context?: string;    // accumulated text from previous stages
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
