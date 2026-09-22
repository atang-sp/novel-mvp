export type Locale = 'zh' | 'en';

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
  
  getSuggestPlotPrompt(content: string): string;
  
  getMemoryJobSystemPrompt(): string;
  buildMemoryJobPrompt(params: {
    outline: string;
    lore: string;
    sequence: number;
    content: string;
  }): string;
}
