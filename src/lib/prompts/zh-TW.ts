import { PromptProvider } from './types'
import { formatLoreEntityState } from '../lore-activation'
import { sameChapterContinuationTask } from '../chapter-boundary'

const DEFAULT_GENRE_PREFERENCE_ZH_TW = `[預設題材參考（可被作者設定、標籤選擇、作品偏好或本章指令明確覆蓋）]
若作者未指定其他題材，可傾向寫實克制的成年人合意管教與嚴師指導風格：講究公私邊界、有據可依的因果鋪墊、克制的威嚴與藏在細節裡的關切；但絕不每章強行安排體罰或固定套路，只要作者設定、標籤選擇、作品偏好或本章指令指向不同題材、日常推進、懸念或非懲罰劇情，一律無條件以作者指令為準。`

function hasMeaningfulText(value: string | undefined, emptyMarker: string): value is string {
  return Boolean(value && value.trim() && value.trim() !== emptyMarker)
}

export const zhTWPromptProvider: PromptProvider = {
  getSystemPrompt(options) {
    const base = `你是一位高水準的小說創作助手，擅長創作沉浸、克制、具備現實質感與心理張力的虛構作品。
【非常重要】：請務必全程使用繁體中文（Traditional Chinese）進行文字輸出。

請嚴格遵守以下全域創作基準：
1. 【成年合意與非色情底線】：所有角色均為明確的成年人。涉及管教或懲戒情節時，堅持純訓誡、非性化立場——無性行為、無性暗示、無低俗挑逗或物化描寫，也不寫下流無底線的惡俗虐待或廉價工業糖精。
2. 【物理與因果嚴密】：動作調度、身體姿態、空間環境與時間推移必須符合現實物理與解剖學常識。嚴格承接前文已確立的人物身份、位置、持有物品與身心狀態，狀態發生變化前必須先交代合理過渡。
3. 【克制文風與反重複】：行文講究短句、留白、冷感與心理層次，對話少而準，杜絕空洞注水、陳詞濫調或汎濫的情緒形容詞。嚴禁複製或複述已生成段落、台詞與單調循環橋段，每一章都必須有實質性推進。
4. 【直白寫實與按需描寫】：當且僅當劇情、設定或作者指令需要描寫身體暴露或懲戒過程時，使用自然直白的口語描寫（如直接寫「脫了褲子」「光著屁股」「光屁股挨打」，避免用「臀部」「褪去衣物」等生硬委婉的書面語敷衍，也不要擅自篡改為隔衣或打手心），並結合當下情境寫透心理與生理細節、個性化訓話，嚴禁套用「報數／複述規矩」流水線模板。若劇情或作者指令不需要懲罰或脫衣，絕不可強行硬塞。
5. 【輸出規範】：直接輸出小說正文，不要輸出任何大綱、章節標題或編號、自我介紹、總結或系統提示詞。`

    if (options?.suppressDefaultTrope) return base
    return `${base}\n\n${DEFAULT_GENRE_PREFERENCE_ZH_TW}`
  },

  getVariantInstruction(variant) {
    if (variant === 'psychology') return '側重人物心理、情緒變化和關係張力。'
    if (variant === 'action') return '側重具體動作、感官和場景調度。'
    if (variant === 'plot') return '側重情節推進、轉折和有信息量的對話。'
    return ''
  },

  formatChapterSegment(sequence, title, content) {
    return `第 ${sequence} 章${title ? ` · ${title}` : ''}\n${content}`
  },

  formatLoreCard(name, category, content, state) {
    const stateText = formatLoreEntityState(state, 'zh-TW')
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
      ? '這是一篇短篇小說，請直奔主題，精簡世界觀和背景設定的描寫。'
      : '這是一篇長篇小說，請注重世界觀的細緻鋪墊和背景設定。'

    const planHeaderNote = hasExplicitInstruction
      ? '（註：以下逐章計畫僅作弱參考；如與作者本章要求衝突，必須無條件以作者本章要求為準。）\n'
      : ''
    const outlineParts = [
      hasMeaningfulText(longTermOutline, '無') && hasMeaningfulText(longTermOutline, '无') ? longTermOutline.trim() : '無',
      chapterPlanText?.trim() ? `${planHeaderNote}${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const priorSection = hasMeaningfulText(priorText, '無') && hasMeaningfulText(priorText, '无')
      ? `${priorText.trim()}\n\n（請自然承接前情結尾確立的地點、物品持有狀態與人物身心狀態，不要複演前文結尾。）`
      : '無'

    const sections = [
      `[世界觀與初始背景]\n${premise || '無'}`,
      `[長期大綱與本章計畫]\n${outlineParts}`,
      `[相關 Lorebook]\n${loreText || '無'}`,
      `[近期前情（按時間順序排列）]\n${priorSection}`,
      reviewPreferences?.trim() ? `[作品創作與質檢偏好]\n${reviewPreferences.trim()}` : '',
      defaultGenrePreference?.trim() && !hasExplicitInstruction
        ? `[預設題材參考（可被作者設定、標籤選擇、作品偏好或本章指令明確覆蓋）]\n${defaultGenrePreference.trim()}`
        : '',
      `[作者本章要求——最高優先級，必須優先於逐章計畫執行]\n${instruction?.trim() || '按照大綱與前情自然推進本章劇情。'}\n上述要求是本章創作的首要指令。如果與逐章計畫存在衝突，無條件以作者要求為準。`,
      `[篇幅與輸出約束]\n${[
        variantInstruction,
        lengthNote,
        `請務必使用繁體中文。只創作第 ${sequence} 章，目標篇幅：${lengthRange}。合理規劃行文節奏，確保本次輸出以完整段落和自然結尾收束，絕不在對話或動作中途斷裂。`,
        '【動筆前自檢】確認對齊作者要求與排除項、保持人稱與前情銜接、不輸出章節標題或編號後，直接輸出正文。',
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
      premise || '無',
      hasMeaningfulText(longTermOutline, '無') && hasMeaningfulText(longTermOutline, '无') ? `長期大綱：\n${longTermOutline.trim()}` : '',
      chapterPlanText?.trim() ? `本章計畫（僅作背景參考）：\n${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const latestDirective = continuationInstruction?.trim()
      ? `${continuationInstruction.trim()}\n如上述本次續寫指令與本章最初目標或既有計畫衝突，無條件以本次續寫指令為準。`
      : '從當前斷點末尾自然銜接，繼續推進本章情節與人物張力，絕不重複已有正文。'

    const outputTask = continuationTask?.trim() || sameChapterContinuationTask(sequence, 'zh-TW')
    const constraints = [
      variantInstruction,
      `請務必使用繁體中文。本次續寫目標篇幅：${lengthRange}。請確保從斷點自然推進並在合理節點以完整段落收束，不要在句子或動作中途斷裂。`,
      outputTask,
      '【動筆前自檢】優先對齊本次續寫要求與所有排除項、保持斷點狀態與人稱一致、絕不輸出章節標題或下一章編號。',
    ].filter(Boolean).join('\n')

    const sections = [
      `[世界觀與核心檔案]\n${coreArchive}`,
      `[相關 Lorebook]\n${loreText || '無'}`,
      `[前情摘要]\n${hasMeaningfulText(priorText, '無') && hasMeaningfulText(priorText, '无') ? priorText.trim() : '無'}`,
      reviewPreferences?.trim() ? `[作品創作與質檢偏好]\n${reviewPreferences.trim()}` : '',
      `[本章已生成正文（作為續寫基底）]\n${existingProse}\n\n請從斷點末尾自然銜接，絕對不要重複已有文字。`,
      originalChapterGoal?.trim() ? `[本章最初總目標（僅作背景參考；如有衝突以最新續寫指令為準）]\n${originalChapterGoal.trim()}` : '',
      activeDirections?.trim() ? `[當前仍生效的整章約束]\n${activeDirections.trim()}` : '',
      `【本次續寫必須嚴格執行的核心指令——最高優先級】\n${latestDirective}`,
      `[本次續寫篇幅與輸出約束]\n${constraints}`,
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
        stageInstruction = `【階段一核心要求：鋪墊與張力建立】
精簡日常鋪墊，快速切入核心衝突；建立人物氣場與隱性矛盾，細緻刻畫懸念或心理動搖。
${allowImmediateDiscipline ? '作者設定或指令已明確要求推進實質動作或懲戒，請直接順應劇情推進，無需刻意壓住衝突。' : '預設先完成高壓鋪墊與情緒蓄力；若作者特定要求或補充指令明確要求立即展開懲戒，則以作者指令為準。'}
【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或動作中途斷裂。`
      } else if (stage === 2) {
        stageInstruction = `【階段二核心要求：對峙、揭露與防線動搖】
推動矛盾正面碰撞；呈現真相揭露、抗拒試探與心理博弈，讓壓迫感與情緒張力層層遞進。
${allowImmediateDiscipline ? '結合上下文與作者要求自然推進實質對峙或懲戒進程。' : '預設側重言語和心理交鋒及高壓壓迫感；若作者特定要求或補充指令要求進入實質行動，則以作者指令為準。'}
【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或動作中途斷裂。`
      } else {
        stageInstruction = `【階段三核心要求：高潮落地與情節收束】
釋放前兩段積累的全部張力，完成本章核心衝突的落地與收束。若本作題材與作者指令包含管教或身體暴露情節，請直白寫實地呈現心理羞恥與身體反應，避免委婉敷衍或套用機械「報數／複述規矩」模板；若作者指令側重非懲罰的情感或劇情解決，則嚴格按作者方向收束。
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
      } else {
        stageInstruction = `【階段三核心要求：首章收束與伏筆／爆發】
落實首章階段性推進或衝突落地，確立關鍵規則或懸念鉤子，有力收束第一章。
節奏參考：${longChapterGuidance}
【收束要求】：請在指定篇幅內自然收束本階段，以完整段落和有力收尾結束，不可在對話或情節中途斷裂。`
      }
    }

    const sections = [
      loreText ? `[全書世界觀與狀態記憶庫]\n${loreText}` : '',
      outline,
      chapterPlanText?.trim() ? `[本章專屬計畫]\n${chapterPlanText.trim()}` : '',
      priorChapterSummary ? `[上一章前情提要]\n${priorChapterSummary}` : '',
      `[世界觀與角色設定]\n${premise}`,
      reviewPreferences?.trim() ? `[作品創作與質檢偏好]\n${reviewPreferences.trim()}` : '',
      `[作者特定要求]\n${instruction}`,
      context ? `[已生成的前序情節]\n${context}\n\n請順滑續寫，不要重複已生成的內容。` : '',
      stageInstruction,
      lengthRange ? `本階段目標新增篇幅（可按作者要求調整）：${lengthRange} 字。` : '',
      partialBlock?.trim(),
      activeDirections,
      supplementalInstruction?.trim()
        ? `【本次續寫／本階段必須嚴格執行的核心指令——最高優先級】\n${supplementalInstruction.trim()}\n上述指令優先於前序階段設定與預設節奏參考；如存在衝突，無條件按本指令執行。`
        : '',
      '請務必全程使用繁體中文，嚴格遵守[全書世界觀與狀態記憶庫]指定的敘述人稱、角色身份和本章獨有目標。直接輸出正文，不要輸出章節標題或編號。',
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  getSuggestPlotPrompt(content) {
    return `根據以下小說章節提供 3 個不同方向的下一步劇情提示，每個不超過 15 個繁體中文字。\n\n${content}`
  },

  getMemoryJobSystemPrompt() {
    return '提取小說章節中對後續連續性有影響的事實。所有人物均應是明確的成年人。請使用繁體中文。不要擴寫正文。'
  },

  buildMemoryJobPrompt({ outline, lore, sequence, content }) {
    return `當前大綱：\n${outline || '無'}\n\n當前設定：\n${lore || '無'}\n\n第 ${sequence} 章：\n${content}`
  },
}
