/**
 * Single source of truth for the writing rules the model reads at the head of the system prompt (and, in
 * one line, again at the tail of the user prompt).
 *
 * Layout: one file per language (`zh.ts`, `zh-TW.ts`, `en.ts`, `ja.ts`). Each language authors every rule once,
 * in its own idiom - they are not translations of one another and may differ in wording, not in intent.
 * Everything else in `prompts/` (baseline, craft guidance, stage prompts, checklist) pulls from here instead
 * of restating a rule inline.
 *
 * House style: rules state what the chapter *should have* ("write X, with Y"). A prohibition is kept only
 * where there is no positive equivalent (the consent / non-sexual boundary, "never refuse authorised plot").
 * Euphemism swaps are enforced deterministically by `prose-rules.ts`, not by repeating bans in the prompt.
 */
export const CORE_RULE_ORDER = ['boundary', 'continuity', 'progress', 'plain-words', 'output'] as const
export type CoreRuleId = (typeof CORE_RULE_ORDER)[number]

export interface LocaleRules {
  headerStandard: string
  headerAdvanced: (languageName: string) => string
  /** Renders "1. 【标题】：正文" in this language's punctuation. */
  formatRule: (index: number, title: string, body: string) => string
  /** At most five rules. Order is fixed by CORE_RULE_ORDER. */
  rules: Record<CoreRuleId, { title: string; body: string }>
  craft: {
    headingExecute: string
    headingOptional: string
    /** The suggested structure line; `advisory` is true when the chapter is not required to execute a punishment. */
    structure: (label: string, outline: string, advisory: boolean) => string
    /** What a punishment scene must contain. Defined once, reused by both headings. */
    sceneGoals: string
    /** Appended in the optional variant only. */
    optionalNote: string
  }
  /** One line repeated at the tail of the user prompt; derived from the same rules, never new ones. */
  echoLine: string
  /** Short clause reused by every stage prompt instead of re-deriving the vernacular rule. */
  stagePlain: string
  /** Rule block for revision / rewrite tasks (preserve existing plain wording). */
  editorial: string
}
