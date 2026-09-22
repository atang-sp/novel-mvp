import { zhPromptProvider } from './zh'
import { enPromptProvider } from './en'
import type { Locale, PromptProvider } from './types'

export function getPromptProvider(locale: string = 'zh'): PromptProvider {
  return locale === 'en' ? enPromptProvider : zhPromptProvider;
}

export type { Locale, PromptProvider };
