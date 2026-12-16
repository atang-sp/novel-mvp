import { PromptProvider } from './types'
import { formatLoreEntityState } from '../lore-activation'
import { sameChapterContinuationTask } from '../chapter-boundary'
import {
  buildFinalChecklist,
  getDisciplineCraftGuidance,
  getGlobalWritingBaseline,
  getVariantDirective,
} from './shared'

function hasMeaningfulText(value: string | undefined, emptyMarkers: string[]): value is string {
  const trimmed = value?.trim()
  return Boolean(trimmed && !emptyMarkers.includes(trimmed))
}

export const enPromptProvider: PromptProvider = {
  getSystemPrompt(options) {
    const base = getGlobalWritingBaseline('en', { mode: 'standard' })
    if (options?.suppressDefaultTrope) return base
    return `${base}\n\n${getDisciplineCraftGuidance('en', {
      recentDisciplineLog: options?.recentDisciplineLog,
      sequence: options?.sequence,
      requireExecution: options?.requireExecution,
    })}`
  },

  getVariantInstruction(variant) {
    return getVariantDirective(variant, 'en')
  },

  formatLoreCard(name, category, content, state, aliases) {
    const stateText = formatLoreEntityState(state, 'en', aliases)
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
    activeDirections,
    disciplineSpec,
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
        activeDirections,
        disciplineSpec,
        variantInstruction,
        sequence,
        lengthRange,
        storyLength,
      })
    }

    const lengthNote = storyLength === 'short'
      ? 'This is a short story; get straight to the point and keep world-building concise.'
      : sequence > 1
        ? `This is Chapter ${sequence} of an ongoing serial; dive straight into the chapter’s core conflict, interaction, and state changes without re-explaining already established world-building.`
        : 'This is a long novel; develop the setting, atmosphere, and character setup carefully.'

    const outlineParts = [
      hasMeaningfulText(longTermOutline, ['None', '无', '無']) ? longTermOutline.trim() : 'None',
      chapterPlanText?.trim() ? chapterPlanText.trim() : '',
    ].filter(Boolean).join('\n\n')

    const finalChecklist = buildFinalChecklist('en', {
      chapterGoal: instruction,
      activeDirections,
      variantInstruction,
      isContinuation: false,
      disciplineSpec,
    })

    const sections = [
      `[Author's Instructions for This Chapter]\n${instruction?.trim() || 'Advance the story naturally from the outline and recent context.'}\nThe author's current instructions govern what happens next.`,
      `[Worldview & Initial Premise]\n${premise || 'None'}`,
      `[Long-term Outline & Chapter Plan]\n${outlineParts}`,
      `[Relevant Lorebook]\n${loreText || 'None'}`,
      priorText.trim() && `[Story Progress and Established Facts]\n${priorText.trim()}`,
      reviewPreferences?.trim() ? `[Story Creative & Review Preferences]\n${reviewPreferences.trim()}` : '',
      defaultGenrePreference?.trim() && !hasExplicitInstruction
        ? `[Default Genre Reference (Overridable by author premise, tags, preferences, or chapter directions)]\n${defaultGenrePreference.trim()}`
        : '',
      activeDirections?.trim() || '',
      `[Length & Output Constraints]\n${[
        variantInstruction,
        lengthNote,
        `Write only Chapter ${sequence}. Target length: ${lengthRange}. Pace the prose smoothly so the output concludes with a complete paragraph and a natural stopping point — never cut off mid-dialogue or mid-action.`,
      ].filter(Boolean).join('\n')}`,
      finalChecklist,
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  buildContinuationPrompt({
    premise,
    longTermOutline,
    chapterPlanText,
    planOverriddenByLatest,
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
    disciplineSpec,
  }) {
    const latest = continuationInstruction?.trim()
    const goal = originalChapterGoal?.trim()
    const planLabel = planOverriddenByLatest
      ? 'Original Chapter Plan (superseded by latest continuation directions — background reference only; follow the latest directions on any conflict):'
      : 'Chapter Plan (background reference only):'

    const coreArchive = [
      premise || 'None',
      hasMeaningfulText(longTermOutline, ['None', '无', '無']) ? `Long-term Outline:\n${longTermOutline.trim()}` : '',
      chapterPlanText?.trim() ? `${planLabel}\n${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const latestDirective = latest
      ? `${latest}\nFollow the latest directions while preserving established facts and respecting any active constraints and exclusions.`
      : goal
        ? `Continue fulfilling this chapter's goal (advance naturally from the breakpoint without repeating completed parts, preserving established facts and active constraints):\n${goal}`
        : 'Continue naturally from the end of the supplied prose, advancing the chapter without repeating any existing text.'

    const outputTask = continuationTask?.trim() || sameChapterContinuationTask(sequence, 'en')
    const constraints = [
      variantInstruction,
      `Target length for this continuation segment: ${lengthRange}. Advance naturally from the breakpoint and end cleanly on a complete paragraph without cutting off mid-sentence or mid-action.`,
      outputTask,
    ].filter(Boolean).join('\n')

    const goalSection = goal
      ? latest
        ? `[Original Chapter Goal (Background Reference Only; overridden by latest continuation directions if conflicting)]\n${goal}`
        : `[Active Chapter Goal to Continue Fulfilling (Do Not Repeat Completed Parts; latest continuation directions prevail on conflict)]\n${goal}`
      : ''

    const finalChecklist = buildFinalChecklist('en', {
      latestDirective: latest,
      chapterGoal: goal,
      activeDirections,
      variantInstruction,
      isContinuation: true,
      disciplineSpec,
    })

    const sections = [
      `[Core Directions for This Continuation — HIGHEST PRIORITY]\n${latestDirective}`,
      `[Worldview & Core Dossier]\n${coreArchive}`,
      `[Relevant Lorebook]\n${loreText || 'None'}`,
      priorText.trim() && `[Story Progress and Established Facts]\n${priorText.trim()}`,
      reviewPreferences?.trim() ? `[Story Creative & Review Preferences]\n${reviewPreferences.trim()}` : '',
      `[Prose Already Written in This Chapter (Continuation Base)]\n${existingProse}\n\nContinue seamlessly from the end of this breakpoint without repeating existing text.`,
      goalSection,
      activeDirections?.trim() ? `[Currently Active Chapter-Wide Constraints]\n${activeDirections.trim()}` : '',
      `[Continuation Length & Output Constraints]\n${constraints}`,
      finalChecklist,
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
    writingMemory,
    storyLength,
    reviewPreferences,
    supplementalInstruction,
    lengthRange,
    hasExplicitPunishmentIntent,
    negatesPunishment,
    hasChapterOverride,
    chapterPlanText,
    disciplineSpec,
  }) {
    let stageInstruction = ''
    const isShort = storyLength === 'short'
    const allowImmediateDiscipline = Boolean(hasExplicitPunishmentIntent) && !negatesPunishment
    const nonPunishment = Boolean(negatesPunishment)
    const redirected = nonPunishment || (hasChapterOverride !== undefined
      ? hasChapterOverride
      : Boolean(supplementalInstruction?.trim() || activeDirections?.trim()))

    if (nonPunishment) {
      if (stage === 1) {
        stageInstruction = `[Stage 1: Grounded Opening & Non-Punishment Buildup]
Establish the setting and character dynamics faithfully per the author's premise, notes, and chapter instructions, advancing everyday interaction, dialogue, or plot setup naturally. Do NOT force corporal punishment or disrobing.
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-dialogue or mid-action.`
      } else if (stage === 2) {
        stageInstruction = `[Stage 2: Character Interaction & Plot Movement]
Advance dialogue, investigation, relationship shifts, or calm transition per the author's directions. Punishment is excluded for this scope — never insert physical discipline or exposure.
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-dialogue or mid-action.`
      } else {
        stageInstruction = `[Stage 3: Non-Punishment Continuation & Chapter Resolution]
Strictly follow the author's premise, notes, and active directions (including deferring or canceling punishment) to conclude Chapter 1 through dialogue, care, emotional resolution, or suspense — never revert to a hardcoded punishment or climax template.
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-action or mid-dialogue.`
      }
    } else if (isShort) {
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
      } else if (redirected) {
        stageInstruction = `[Stage 3: Follow Redirected Direction & Chapter Resolution]
Follow the author's latest supplemental/redirected directions and active chapter-wide constraints unconditionally; never fall back to a superseded escalation template. If the active direction still involves discipline or disrobing, write directly in plain vernacular ("pulling down pants," "bare bottom," "spanked on the bare bottom") with full physical/psychological realism and individualized dialogue—no euphemisms, no summarizing away, and no formulaic counting/rule-reciting checklists. If redirected toward dialogue, reassurance, or non-punishment closure, conclude strictly as directed.
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-action or mid-dialogue.`
      } else {
        stageInstruction = `[Stage 3: Climax & Resolution]
Release the built-up tension and bring the chapter's core conflict to resolution. If the story premise and instructions involve discipline or disrobing, write directly in plain vernacular ("pulling down pants," "bare bottom," "spanked on the bare bottom") with full physical/psychological realism and individualized dialogue—no euphemisms ("buttocks," "removing garments"), no summarizing away, and no formulaic counting or rule-reciting checklists. If the author asks for a non-punishment resolution, follow the author unconditionally.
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
      } else if (redirected) {
        stageInstruction = `[Stage 3: Follow Redirected Direction & Conclude Chapter 1]
Follow the author's latest continuation/redirect directions and active constraints cleanly to conclude Chapter 1, without reverting to a hardcoded escalation or punishment template if redirected away. When discipline or exposure applies, depict it in plain vernacular ("pulling down pants," "bare bottom") without euphemisms or summarizing away.
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-dialogue or mid-scene.`
      } else {
        stageInstruction = `[Stage 3: Chapter Resolution & Hook]
Deliver a meaningful step forward or climax for Chapter 1, establishing key stakes or rules and ending with strong momentum. When discipline or exposure applies, depict it directly in plain vernacular ("pulling down pants," "bare bottom," "spanked on the bare bottom") without euphemisms, summarizing away, or formulaic counting.
Pacing note: ${longChapterGuidance}
[PACING] Wrap up this stage naturally within the word budget with a complete paragraph — never cut off mid-dialogue or mid-scene.`
      }
    }

    const finalChecklist = buildFinalChecklist('en', {
      latestDirective: supplementalInstruction,
      chapterGoal: instruction,
      activeDirections,
      isContinuation: Boolean(context?.trim() || partialBlock?.trim()),
      disciplineSpec,
    })

    const sections = [
      supplementalInstruction?.trim()
        ? `[Core Directions for This Continuation / Stage — HIGHEST PRIORITY]\n${supplementalInstruction.trim()}\nThese directions override prior stage defaults and pacing guidance whenever they conflict.`
        : '',
      instruction?.trim() ? `[Author Request]\n${instruction.trim()}` : '',
      loreText ? `[Story Worldview & Continuity Lore]\n${loreText}` : '',
      outline,
      chapterPlanText?.trim() ? `[Chapter Plan]\n${chapterPlanText.trim()}` : '',
      writingMemory ? `[Story Progress and Established Facts]\n${writingMemory}` : '',
      `[World & Characters]\n${premise}`,
      reviewPreferences?.trim() ? `[Story Creative & Review Preferences]\n${reviewPreferences.trim()}` : '',
      context ? `[Already Generated Preceding Prose]\n${context}\n\nContinue smoothly from the end of this text without repeating existing prose.` : '',
      stageInstruction,
      lengthRange ? `Target new prose for this stage (unless the author specifies another length): ${lengthRange} characters.` : '',
      partialBlock?.trim(),
      activeDirections,
      finalChecklist,
      'Strictly preserve the POV, character identities, and established continuity from the lorebook. Output only the body prose without chapter titles or numbers.',
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  getSuggestPlotPrompt(content) {
    return `Based on the following chapter excerpt, provide 3 different plot suggestions for the next step. Each suggestion must be within 10 words in English.\n\n${content}`
  },

  getEnhanceInstructionPrompt({ instruction, premise, draftTail, writingMemory }) {
    const sections = [
      'You are an expert fiction writing consultant. Your task is to enhance the author\'s writing direction, making it more specific and aligned with the story context while strictly preserving the author\'s original intent.',
      'Requirements:',
      '- Preserve the core intent and direction from the author\'s original instruction',
      '- Incorporate specific character names, scene details, and emotional arcs from the story context',
      '- If the story involves discipline/spanking themes, include relevant thematic hints where appropriate',
      '- Output should remain a direction for an AI writer (instructional tone), not prose',
      '- Enhanced instruction should not exceed 300 words',
      '- Output only the enhanced instruction text, with no preamble or explanation',
      '',
      `[Author's original instruction]\n${instruction}`,
      premise ? `\n[Story premise]\n${premise.slice(0, 2000)}` : '',
      draftTail ? `\n[Recent plot]\n${draftTail.slice(0, 2000)}` : '',
      writingMemory ? `\n[Character & world state]\n${writingMemory.slice(0, 2000)}` : '',
    ]
    return sections.filter(Boolean).join('\n')
  },

  getMemoryJobSystemPrompt() {
    return 'Extract facts from the novel chapter that affect subsequent continuity. All characters should be explicitly adult. Do not expand the text itself.'
  },

  buildMemoryJobPrompt({ outline, lore, sequence, content }) {
    return `Current Outline:\n${outline || 'None'}\n\nCurrent Setting:\n${lore || 'None'}\n\nChapter ${sequence}:\n${content}`
  },
}
