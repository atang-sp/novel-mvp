import { PromptProvider } from './types'
import { formatLoreEntityState } from '../lore-activation'
import { sameChapterContinuationTask } from '../chapter-boundary'
import {
  buildFinalChecklist,
  getDisciplineCraftGuidance,
  getGlobalWritingBaseline,
  getVariantDirective,
} from './shared'

function hasMeaningfulText(value: string | undefined, emptyMarker: string): value is string {
  return Boolean(value && value.trim() && value.trim() !== emptyMarker)
}

export const zhTWPromptProvider: PromptProvider = {
  getSystemPrompt(options) {
    const base = getGlobalWritingBaseline('zh-TW', { mode: 'standard' })
    if (options?.suppressDefaultTrope) return base
    return `${base}\n\n${getDisciplineCraftGuidance('zh-TW', {
      recentDisciplineLog: options?.recentDisciplineLog,
      sequence: options?.sequence,
      requireExecution: options?.requireExecution,
    })}`
  },

  getVariantInstruction(variant) {
    return getVariantDirective(variant, 'zh-TW')
  },

  formatLoreCard(name, category, content, state, aliases) {
    const stateText = formatLoreEntityState(state, 'zh-TW', aliases)
    return `【${name}】(${category})：${content}${stateText ? `\n當前狀態：${stateText}` : ''}`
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
      ? '這是一篇短篇小說，請直奔主題，精簡世界觀和背景設定的描寫。'
      : sequence > 1
        ? `這是長篇連載的第 ${sequence} 章，直接推進本章核心衝突、互動與人物狀態變化，避免重複鋪墊已交代的世界觀和背景。`
        : '這是一篇長篇小說，請注重世界觀的細緻鋪墊和背景設定。'

    const outlineParts = [
      hasMeaningfulText(longTermOutline, '無') && hasMeaningfulText(longTermOutline, '无') ? longTermOutline.trim() : '無',
      chapterPlanText?.trim() ? chapterPlanText.trim() : '',
    ].filter(Boolean).join('\n\n')

    const finalChecklist = buildFinalChecklist('zh-TW', {
      chapterGoal: instruction,
      activeDirections,
      variantInstruction,
      isContinuation: false,
      disciplineSpec,
    })

    const sections = [
      `[作者本章要求]\n${instruction?.trim() || '按照大綱與前情自然推進本章劇情。'}\n作者本章要求決定後續劇情。`,
      `[世界觀與初始背景]\n${premise || '無'}`,
      `[長期大綱與本章計畫]\n${outlineParts}`,
      `[相關 Lorebook]\n${loreText || '無'}`,
      priorText.trim() && `[劇情進度與既定事實]\n${priorText.trim()}`,
      reviewPreferences?.trim() ? `[作品創作與質檢偏好]\n${reviewPreferences.trim()}` : '',
      defaultGenrePreference?.trim() && !hasExplicitInstruction
        ? `[預設題材參考（可被作者設定、標籤選擇、作品偏好或本章指令明確覆蓋）]\n${defaultGenrePreference.trim()}`
        : '',
      activeDirections?.trim() || '',
      `[篇幅與輸出約束]\n${[
        variantInstruction,
        lengthNote,
        `請務必使用繁體中文。只創作第 ${sequence} 章，目標篇幅：${lengthRange}。合理規劃行文節奏，確保本次輸出以完整段落和自然結尾收束，絕不在對話或動作中途斷裂。`,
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
      ? '本章原計畫（已被最新續寫指示覆蓋——僅作背景參考，若有衝突一律以最新續寫指示為準）：'
      : '本章計畫（僅作背景參考）：'

    const coreArchive = [
      premise || '無',
      hasMeaningfulText(longTermOutline, '無') && hasMeaningfulText(longTermOutline, '无') ? `長期大綱：\n${longTermOutline.trim()}` : '',
      chapterPlanText?.trim() ? `${planLabel}\n${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const latestDirective = latest
      ? `${latest}\n以本次指令推進，遵守既定事實、仍生效的約束和排除項。`
      : goal
        ? `繼續完成本章推進目標（從當前斷點自然銜接，不重複已寫完部分，並遵守既定事實與仍生效的約束）：\n${goal}`
        : '從當前斷點末尾自然銜接，繼續推進本章情節與人物張力，絕不重複已有正文。'

    const outputTask = continuationTask?.trim() || sameChapterContinuationTask(sequence, 'zh-TW')
    const constraints = [
      variantInstruction,
      `請務必使用繁體中文。本次續寫目標篇幅：${lengthRange}。請確保從斷點自然推進並在合理節點以完整段落收束，不要在句子或動作中途斷裂。`,
      outputTask,
    ].filter(Boolean).join('\n')

    const goalSection = goal
      ? latest
        ? `[本章最初總目標（僅作背景參考；如有衝突以最新續寫指令為準）]\n${goal}`
        : `[當前仍需繼續完成的本章推進目標（不重複已寫完部分；如有衝突以最新續寫指令為準）]\n${goal}`
      : ''

    const finalChecklist = buildFinalChecklist('zh-TW', {
      latestDirective: latest,
      chapterGoal: goal,
      activeDirections,
      variantInstruction,
      isContinuation: true,
      disciplineSpec,
    })

    const sections = [
      `【本次續寫必須嚴格執行的核心指令——最高優先級】\n${latestDirective}`,
      `[世界觀與核心檔案]\n${coreArchive}`,
      `[相關 Lorebook]\n${loreText || '無'}`,
      priorText.trim() && `[劇情進度與既定事實]\n${priorText.trim()}`,
      reviewPreferences?.trim() ? `[作品創作與質檢偏好]\n${reviewPreferences.trim()}` : '',
      `[本章已生成正文（作為續寫基底）]\n${existingProse}\n\n請從斷點末尾自然銜接，絕對不要重複已有文字。`,
      goalSection,
      activeDirections?.trim() ? `[當前仍生效的整章約束]\n${activeDirections.trim()}` : '',
      `[本次續寫篇幅與輸出約束]\n${constraints}`,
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
        stageInstruction = `【階段一核心要求：場景開篇與關係鋪墊】
- 目標：按照作者設定、備註或本章指令紮實建立場景與人物互動，自然推進日常相處、對話或局面變化；嚴禁強行鋪墊或插入體罰、脫衣情節。
- 【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或動作中途斷裂。`
      } else if (stage === 2) {
        stageInstruction = `【階段二核心要求：主線互動與情緒推進】
- 目標：圍繞作者要求展開對話交鋒、事件調查、關係調適或溫和過渡，推進局勢實質性變化；當前指令已排除懲罰，絕不硬塞身體懲戒或暴露橋段。
- 【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或動作中途斷裂。`
      } else {
        stageInstruction = `【階段三核心要求：承接非懲罰方向並完成本章收束】
- 目標：嚴格遵從作者設定、備註與當前生效指令（包含暫緩或取消懲罰的約定），用日常互動、情感溝通、修復或懸念餘韻完成第 1 章收束，絕不退回硬編碼的爆發或體罰模板。
- 【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在動作或對話中途斷裂。`
      }
    } else if (isShort) {
      if (stage === 1) {
        stageInstruction = `【階段一核心要求：鋪墊與張力建立】
精簡日常鋪墊，快速切入核心衝突；建立人物氣場與隱性矛盾，細緻刻畫懸念或心理動搖。
${allowImmediateDiscipline ? '作者設定或指令已明確要求推進實質動作或懲戒，請直接順應劇情寫透張力與過程，無需刻意壓住衝突。' : '預設先完成高壓鋪墊與情緒蓄力；若作者特定要求或補充指令明確要求立即展開懲戒，則以作者指令為準。'}
【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或動作中途斷裂。`
      } else if (stage === 2) {
        stageInstruction = `【階段二核心要求：對峙、揭露與防線動搖】
推動矛盾正面碰撞；呈現真相揭露、抗拒試探與心理博弈，讓壓迫感與情緒張力層層遞進。
${allowImmediateDiscipline ? '結合上下文與作者要求自然推進實質對峙或懲戒進程。' : '預設側重言語和心理交鋒及高壓壓迫感；若作者特定要求或補充指令要求進入實質行動，則以作者指令為準。'}
【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或動作中途斷裂。`
      } else if (redirected) {
        stageInstruction = `【階段三核心要求：承接最新轉向並完成本章收束】
嚴格以作者最新的補充／轉向指令和當前生效的整章約束為主導，順承前文完成本章收束，絕不退回被覆蓋的舊有爆發模板。若當前生效劇情與作者指令仍包含管教或身體暴露情節，必須寫實寫透——直接用自然白話描寫（如「脫了褲子光著屁股」「光屁股挨打」），絕不使用委婉書面語，不敷衍略過，也不套用機械「報數／複述規矩」模板；若最新指令轉向對話、安撫或非懲罰結局，則嚴格按最新方向自然收束。
【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在動作或對話中途斷裂。`
      } else {
        stageInstruction = `【階段三核心要求：高潮落地與情節收束】
釋放前兩段積累的全部張力，完成本章核心衝突的落地與收束。若本作題材與作者指令包含管教或身體暴露情節，必須寫實寫透——直接用自然白話描寫（如「脫了褲子光著屁股」「光屁股挨打」），絕不使用委婉書面語，不敷衍略過，也不套用機械「報數／複述規矩」模板；若作者指令側重非懲罰的情感或劇情解決，則嚴格按作者方向收束。
【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在動作或對話中途斷裂。`
      }
    } else {
      const longChapterGuidance = allowImmediateDiscipline
        ? '作者設定、標籤或指令已明確包含第一章的暴露或懲戒意圖，必須無條件遵從作者要求推進相應情節，不得人為阻攔或迴避。'
        : '預設節奏參考：作為長篇第一章，通常先鋪墊世界觀、人物關係與規則張力；但若作者的標籤、設定、本章指令或補充指令要求在第一章出現暴露或管教懲戒，必須無條件遵從作者要求執行。'

      if (stage === 1) {
        stageInstruction = `【階段一核心要求：世界觀與人物開篇】
建立紮實的場景質感、故事背景與主角處境；自然引出核心矛盾或待解決的問題。
節奏參考：${longChapterGuidance}
【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或場景描寫中途斷裂。`
      } else if (stage === 2) {
        stageInstruction = `【階段二核心要求：核心關係與矛盾升級】
展開主要人物之間的互動、規則碰撞或試探交鋒，推進局面實質性變化。
節奏參考：${longChapterGuidance}
【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或動作中途斷裂。`
      } else if (redirected) {
        stageInstruction = `【階段三核心要求：承接最新轉向並收束第一章】
嚴格承接作者最新的續寫／轉向指令與當前生效約束，順暢推進並收束第一章；若當前劇情已轉向非懲罰或特定安排，絕不退回硬編碼的爆發或體罰模板。若劇情涉及管教或暴露，須使用直白白話寫透物理與心理細節（如「脫了褲子光著屁股」「光屁股挨打」），不委婉、不敷衍略過。
【收束要求】：請在指定篇幅內自然收束本階段，以完整段落和有力收尾結束，不可在對話或情節中途斷裂。`
      } else {
        stageInstruction = `【階段三核心要求：首章收束與伏筆／爆發】
落實首章階段性推進或衝突落地，確立關鍵規則或懸念鉤子，有力收束第一章。若劇情涉及管教或暴露，須使用自然直白的口語寫透過程與觸感（如「脫了褲子光著屁股」「光屁股挨打」），絕不委婉敷衍或套用報數模板。
節奏參考：${longChapterGuidance}
【收束要求】：請在指定篇幅內自然收束本階段，以完整段落和有力收尾結束，不可在對話或情節中途斷裂。`
      }
    }

    const finalChecklist = buildFinalChecklist('zh-TW', {
      latestDirective: supplementalInstruction,
      chapterGoal: instruction,
      activeDirections,
      isContinuation: Boolean(context?.trim() || partialBlock?.trim()),
      disciplineSpec,
    })

    const sections = [
      supplementalInstruction?.trim()
        ? `【本次續寫／本階段必須嚴格執行的核心指令——最高優先級】\n${supplementalInstruction.trim()}\n上述指令優先於前序階段設定與預設節奏參考；如存在衝突，無條件按本指令執行。`
        : '',
      instruction?.trim() ? `[作者特定要求]\n${instruction.trim()}` : '',
      loreText ? `[全書世界觀與狀態記憶庫]\n${loreText}` : '',
      outline,
      chapterPlanText?.trim() ? `[本章專屬計畫]\n${chapterPlanText.trim()}` : '',
      writingMemory ? `[劇情進度與既定事實]\n${writingMemory}` : '',
      `[世界觀與角色設定]\n${premise}`,
      reviewPreferences?.trim() ? `[作品創作與質檢偏好]\n${reviewPreferences.trim()}` : '',
      context ? `[已生成的前序情節]\n${context}\n\n請順滑續寫，不要重複已生成的內容。` : '',
      stageInstruction,
      lengthRange ? `本階段目標新增篇幅（可按作者要求調整）：${lengthRange} 字。` : '',
      partialBlock?.trim(),
      activeDirections,
      finalChecklist,
      '請務必全程使用繁體中文，嚴格遵守[全書世界觀與狀態記憶庫]指定的敘述人稱、角色身份和本章獨有目標。直接輸出正文，不要輸出章節標題或編號。',
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  getSuggestPlotPrompt(content) {
    return `根據以下小說章節提供 3 個不同方向的下一步劇情提示，每個不超過 15 個繁體中文字。\n\n${content}`
  },

  getEnhanceInstructionPrompt({ instruction, premise, draftTail, writingMemory }) {
    const sections = [
      '你是一位專業的小說寫作顧問。你的任務是增強作者給出的寫作方向指令，使其更加具體、貼合故事上下文，同時嚴格保留作者的原始意圖。',
      '要求：',
      '- 保留作者原始指令中的核心意圖和方向，不要偏離',
      '- 結合故事背景和已有情節，補充具體的角色名、場景細節、情緒走向',
      '- 如果故事涉及管教/訓誡（spanking/discipline）主題，可適當補充相關情節暗示',
      '- 輸出仍然是給 AI 寫手的方向描述（指令語氣），不是散文',
      '- 增強後的指令不超過 500 字',
      '- 直接輸出增強後的指令文本，不要加任何前綴說明',
      '',
      `[作者原始指令]\n${instruction}`,
      premise ? `\n[故事前提]\n${premise.slice(0, 2000)}` : '',
      draftTail ? `\n[最近情節]\n${draftTail.slice(0, 2000)}` : '',
      writingMemory ? `\n[角色與世界狀態]\n${writingMemory.slice(0, 2000)}` : '',
    ]
    return sections.filter(Boolean).join('\n')
  },

  getMemoryJobSystemPrompt() {
    return '提取小說章節中對後續連續性有影響的事實。所有人物均應是明確的成年人。請使用繁體中文。不要擴寫正文。'
  },

  buildMemoryJobPrompt({ outline, lore, sequence, content }) {
    return `當前大綱：\n${outline || '無'}\n\n當前設定：\n${lore || '無'}\n\n第 ${sequence} 章：\n${content}`
  },
}
