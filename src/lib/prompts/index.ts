import { zhPromptProvider } from './zh'
import { enPromptProvider } from './en'
import { zhTWPromptProvider } from './zh-TW'
import { jaPromptProvider } from './ja'
import type { Locale, PromptProvider } from './types'

export function getPromptProvider(locale: string = 'zh'): PromptProvider {
  if (locale === 'en') return enPromptProvider;
  if (locale === 'zh-TW') return zhTWPromptProvider;
  if (locale === 'ja') return jaPromptProvider;
  return zhPromptProvider;
}

export type { Locale, PromptProvider };
