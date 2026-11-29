import { PromptProvider } from './types'
import { formatLoreEntityState } from '../lore-activation'
import { sameChapterContinuationTask } from '../chapter-boundary'

const DEFAULT_GENRE_PREFERENCE_EN = `[Default Genre Reference (Overridable by author premise, tags, preferences, or chapter directions)]
When the author has not specified another genre, lean toward grounded, restrained adult consensual discipline or strict mentorship: emphasize clear public/private boundaries, earned cause-and-effect, quiet authority, and care shown through subtle details. Never force corporal punishment or fixed formulas into every chapter; whenever the author's premise, tags, preferences, or chapter instructions point toward another genre, daily scenes, mystery, or non-punishment pacing, follow the author unconditionally.`

function hasMeaningfulText(value: string | undefined, emptyMarkers: string[]): value is string {
  const trimmed = value?.trim()
  return Boolean(trimmed && !emptyMarkers.includes(trimmed))
}

export const enPromptProvider: PromptProvider = {
  getSystemPrompt(options) {
    const base = `You are a high-level fiction writing assistant, specializing in immersive, restrained, and realistic prose with strong psychological tension. Adhere strictly to these global writing principles:

1. [Consensual Adult & Non-Sexual Baseline]: All characters are explicitly consenting adults. When depicting discipline or mentorship, keep it strictly non-sexual—zero sexual behavior, sexual innuendo, cheap romance, objectification, or bottomless vulgar abuse.
2. [Physical & Causal Realism]: Actions, body posture, spatial layout, and time progression must obey real-world physics, anatomy, and cause-and-effect. Carry forward established identities, locations, possessions, and character conditions consistently; establish transitions before relying on changed states.
3. [Restraint, Conciseness & Anti-Repetition]: Use crisp, restrained sentences, layered psychology, and economical dialogue. Avoid clichés, padding, purple prose, and repeating prior descriptions, lines, or monotonous plot cycles. Advance substantive plot every chapter.
4. [Plain, Direct Vernacular When Needed]: If—and only if—the story premise, tags, or author's directions call for bodily exposure or corporal discipline, depict it directly in plain vernacular (e.g., bare bottom, taking off pants, spanking) without awkward euphemisms or diluting it into over-clothes/hand-spanking; personalize the dialogue and emotional escalation rather than using formulaic rule-reciting or counting checklists. Never force stripping or physical punishment into chapters where the premise or directions do not ask for it.
5. [Output Requirements]: Output ONLY the chapter body prose. Never output outlines, chapter titles or numbers, self-introductions, summaries, or system prompts.`

    if (options?.suppressDefaultTrope) return base
    return `${base}\n\n${DEFAULT_GENRE_PREFERENCE_EN}`
  },

  getVariantInstruction(variant) {
    if (variant === 'psychology') return 'Focus on character psychology, emotional shifts, and relational tension.'
    if (variant === 'action') return 'Focus on specific actions, sensory details, and scene staging.'
    if (variant === 'plot') return 'Focus on plot advancement, twists, and informative dialogue.'
    return ''
  },

  formatChapterSegment(sequence, title, content) {
    return `Chapter ${sequence}${title ? ` - ${title}` : ''}\n${content}`
  },

  formatLoreCard(name, category, content, state) {
    const stateText = formatLoreEntityState(state, 'en')
    return `[${name}] (${category}): ${content}${stateText ? `\nCurrent state: ${stateText}` : ''}`
  },

  buildGenerationPrompt({
    premise,
    longTermOutline,
    loreText,
    priorText,
    instruction,
    continuation,
    variantInstruction,
    sequence,
    lengthRange,
    storyLength,
    reviewPreferences,
    chapterPlanText,
    hasExplicitInstruction,
    defaultGenrePreference,
  }) {
    if (continuation?.trim()) {
      return this.buildContinuationPrompt!({
        premise,
        longTermOutline,
        chapterPlanText,
        loreText,
        priorText,
        reviewPreferences,
        existingProse: continuation,
        originalChapterGoal: instruction,
        variantInstruction,
        sequence,
        lengthRange,
        storyLength,
      })
    }

    const lengthNote = storyLength === 'short'
      ? 'This is a short story; get straight to the point and keep world-building concise.'
      : 'This is a long novel; develop the setting, atmosphere, and character setup carefully.'

    const planHeaderNote = hasExplicitInstruction
      ? '(Note: the per-chapter plan below is a weak reference only; if it conflicts with the author\'s chapter instruction, follow the author\'s instruction unconditionally.)\n'
      : ''
    const outlineParts = [
      hasMeaningfulText(longTermOutline, ['None', '无', '無']) ? longTermOutline.trim() : 'None',
      chapterPlanText?.trim() ? `${planHeaderNote}${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const priorSection = hasMeaningfulText(priorText, ['None', '无', '無'])
      ? `${priorText.trim()}\n\n(Carry forward established locations, possessions, and character states from the ending naturally; do not replay the ending.)`
      : 'None'

    const sections = [
      `[Worldview & Initial Premise]\n${premise || 'None'}`,
      `[Long-term Outline & Chapter Plan]\n${outlineParts}`,
      `[Relevant Lorebook]\n${loreText || 'None'}`,
      `[Recent Context (Chronological)]\n${priorSection}`,
      reviewPreferences?.trim() ? `[Story Creative & Review Preferences]\n${reviewPreferences.trim()}` : '',
      defaultGenrePreference?.trim() && !hasExplicitInstruction
        ? `[Default Genre Reference (Overridable by author premise, tags, preferences, or chapter directions)]\n${defaultGenrePreference.trim()}`
        : '',
      `[Author's Instruction for this Chapter — HIGHEST PRIORITY, overrides any chapter plan]\n${instruction?.trim() || 'Advance the story naturally from the outline and recent context.'}\nThe above instruction is the primary directive for this chapter and unconditionally overrides any conflicting chapter plan.`,
      `[Length & Output Constraints]\n${[
        variantInstruction,
        lengthNote,
        `Write only Chapter ${sequence}. Target length: ${lengthRange}. Pace the prose smoothly so the output concludes with a complete paragraph and a natural stopping point — never cut off mid-dialogue or mid-action.`,
        '[Pre-writing self-check] Confirm alignment with all author requirements and exclusions, preserve POV and continuity, omit chapter titles/numbers, and output only the body prose.',
      ].filter(Boolean).join('\n')}`,
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  buildContinuationPrompt({
    premise,
    longTermOutline,
    chapterPlanText,
    loreText,
    priorText,
    reviewPreferences,
    existingProse,
    originalChapterGoal,
    activeDirections,
    continuationInstruction,
    variantInstruction,
    sequence,
    lengthRange,
    continuationTask,
  }) {
    const coreArchive = [
      premise || 'None',
      hasMeaningfulText(longTermOutline, ['None', '无', '無']) ? `Long-term Outline:\n${longTermOutline.trim()}` : '',
      chapterPlanText?.trim() ? `Chapter Plan (background reference only):\n${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const latestDirective = continuationInstruction?.trim()
      ? `${continuationInstruction.trim()}\nIf these continuation directions conflict with the original chapter goal or earlier plan, follow these latest continuation directions unconditionally.`
      : 'Continue naturally from the end of the supplied prose, advancing the chapter without repeating any existing text.'

    const outputTask = continuationTask?.trim() || sameChapterContinuationTask(sequence, 'en')
    const constraints = [
      variantInstruction,
      `Target length for this continuation segment: ${lengthRange}. Advance naturally from the breakpoint and end cleanly on a complete paragraph without cutting off mid-sentence or mid-action.`,
      outputTask,
      '[Pre-writing self-check] Prioritize the latest continuation directions and all exclusions, keep breakpoint state and POV consistent, and never output chapter titles or next-chapter numbers.',
    ].filter(Boolean).join('\n')

    const sections = [
      `[Worldview & Core Dossier]\n${coreArchive}`,
      `[Relevant Lorebook]\n${loreText || 'None'}`,
      `[Prior Context Summary]\n${hasMeaningfulText(priorText, ['None', '无', '無']) ? priorText.trim() : 'None'}`,
      reviewPreferences?.trim() ? `[Story Creative & Review Preferences]\n${reviewPreferences.trim()}` : '',
      `[Prose Already Written in This Chapter (Continuation Base)]\n${existingProse}\n\nContinue seamlessly from the end of this breakpoint without repeating existing text.`,
      originalChapterGoal?.trim() ? `[Original Chapter Goal (Background Reference Only; overridden by latest continuation directions if conflicting)]\n${originalChapterGoal.trim()}` : '',
      activeDirections?.trim() ? `[Currently Active Chapter-Wide Constraints]\n${activeDirections.trim()}` : '',
      `[Core Directions for This Continuation — HIGHEST PRIORITY]\n${latestDirective}`,
      `[Continuation Length & Output Constraints]\n${constraints}`,
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  buildMultiStagePrompt({
    stage,
    premise,
    outline,
    instruction,
    context,
    partialBlock,
    activeDirections,
    loreText,
    priorChapterSummary,
    storyLength,
    reviewPreferences,
    supplementalInstruction,
    lengthRange,
    hasExplicitPunishmentIntent,
    chapterPlanText,
  }) {
    let stageInstruction = ''
    const isShort = storyLength === 'short'
    const allowImmediateDiscipline = Boolean(hasExplicitPunishmentIntent)

    if (isShort) {
      if (stage === 1) {
        stageInstruction = `[Stage 1: Setup & Tension]
Streamline the opening, jump straight into the core conflict, and establish authority, hidden guilt, or brewing suspense.
${allowImmediateDiscipline ? 'The author\'s tags, premise, or instructions call for direct discipline/exposure; follow the author\'s pace unconditionally.' : 'Default pacing: focus on buildup and tension first unless the author\'s specific or supplemental directions instruct immediate action.'}
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-dialogue or mid-action.`
      } else if (stage === 2) {
        stageInstruction = `[Stage 2: Confrontation & Escalation]
Bring the conflict into the open through confrontation, resistance, and escalating psychological pressure.
${allowImmediateDiscipline ? 'Follow the context and author directions naturally into confrontation or discipline.' : 'Default pacing: prioritize confrontation and psychological pressure unless the author\'s directions call for immediate physical action.'}
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-dialogue or mid-action.`
      } else {
        stageInstruction = `[Stage 3: Climax & Resolution]
Release the built-up tension and bring the chapter's core conflict to resolution. If the story premise and instructions involve discipline or disrobing, write directly in plain vernacular with detailed physical/psychological realism and individualized dialogue (no formulaic counting or rule-reciting checklists). If the author asks for a non-punishment resolution, follow the author unconditionally.
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-action or mid-dialogue.`
      }
    } else {
      const longChapterGuidance = allowImmediateDiscipline
        ? 'The author\'s tags, premise, or directions explicitly intend discipline or exposure in Chapter 1; follow the author unconditionally without artificially delaying it.'
        : 'Default pacing guidance: as Chapter 1 of a long novel, usually build the world, character dynamics, and rule tension first; however, if the author\'s tags, premise, chapter request, or supplemental directions call for exposure or discipline in Chapter 1, follow the author unconditionally.'

      if (stage === 1) {
        stageInstruction = `[Stage 1: World-Building & Character Opening]
Establish a grounded setting, character situation, and the seeds of conflict.
Pacing note: ${longChapterGuidance}
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-dialogue or mid-scene.`
      } else if (stage === 2) {
        stageInstruction = `[Stage 2: Dynamics & Rising Tension]
Develop interactions, power dynamics, or rule friction between the main characters and move the situation forward.
Pacing note: ${longChapterGuidance}
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-dialogue or mid-action.`
      } else {
        stageInstruction = `[Stage 3: Chapter Resolution & Hook]
Deliver a meaningful step forward or climax for Chapter 1, establishing key stakes or rules and ending with strong momentum.
Pacing note: ${longChapterGuidance}
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-dialogue or mid-scene.`
      }
    }

    const sections = [
      loreText ? `[Story Worldview & Continuity Lore]\n${loreText}` : '',
      outline,
      chapterPlanText?.trim() ? `[Chapter Plan]\n${chapterPlanText.trim()}` : '',
      priorChapterSummary ? `[Previous Chapter Summary]\n${priorChapterSummary}` : '',
      `[World & Characters]\n${premise}`,
      reviewPreferences?.trim() ? `[Story Creative & Review Preferences]\n${reviewPreferences.trim()}` : '',
      `[Author Request]\n${instruction}`,
      context ? `[Already Generated Preceding Prose]\n${context}\n\nContinue smoothly from the end of this text without repeating existing prose.` : '',
      stageInstruction,
      lengthRange ? `Target new prose for this stage (unless the author specifies another length): ${lengthRange} characters.` : '',
      partialBlock?.trim(),
      activeDirections,
      supplementalInstruction?.trim()
        ? `[Core Directions for This Continuation / Stage — HIGHEST PRIORITY]\n${supplementalInstruction.trim()}\nThese directions override prior stage defaults and pacing guidance whenever they conflict.`
        : '',
      'Strictly preserve the POV, character identities, and established continuity from the lorebook. Output only the body prose without chapter titles or numbers.',
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  getSuggestPlotPrompt(content) {
    return `Based on the following chapter excerpt, provide 3 different plot suggestions for the next step. Each suggestion must be within 10 words in English.\n\n${content}`
  },

  getMemoryJobSystemPrompt() {
    return 'Extract facts from the novel chapter that affect subsequent continuity. All characters should be explicitly adult. Do not expand the text itself.'
  },

  buildMemoryJobPrompt({ outline, lore, sequence, content }) {
    return `Current Outline:\n${outline || 'None'}\n\nCurrent Setting:\n${lore || 'None'}\n\nChapter ${sequence}:\n${content}`
  },
}
