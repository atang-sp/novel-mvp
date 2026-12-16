import type { Locale } from '../types'
import { enRules } from './en'
import { jaRules } from './ja'
import { CORE_RULE_ORDER, type LocaleRules } from './types'
import { zhRules } from './zh'
import { zhTWRules } from './zh-TW'

export { CORE_RULE_ORDER } from './types'
export type { CoreRuleId, LocaleRules } from './types'

const RULES: Record<Locale, LocaleRules> = { zh: zhRules, 'zh-TW': zhTWRules, en: enRules, ja: jaRules }

export function getLocaleRules(locale: Locale): LocaleRules {
  return RULES[locale]
}

/** Head of the system prompt: role line plus the (at most five) core rules. */
export function renderCoreRules(locale: Locale, mode: 'standard' | 'advanced', languageName: string): string {
  const rules = RULES[locale]
  const header = mode === 'advanced' ? rules.headerAdvanced(languageName) : rules.headerStandard
  const body = CORE_RULE_ORDER.map((id, index) => rules.formatRule(index + 1, rules.rules[id].title, rules.rules[id].body))
  return `${header}\n\n${body.join('\n')}`
}
