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

export const jaPromptProvider: PromptProvider = {
  getSystemPrompt(options) {
    const base = getGlobalWritingBaseline('ja', { mode: 'standard' })
    if (options?.suppressDefaultTrope) return base
    return `${base}\n\n${getDisciplineCraftGuidance('ja', {
      recentDisciplineLog: options?.recentDisciplineLog,
      sequence: options?.sequence,
      requireExecution: options?.requireExecution,
    })}`
  },

  getVariantInstruction(variant) {
    return getVariantDirective(variant, 'ja')
  },

  formatLoreCard(name, category, content, state, aliases) {
    const stateText = formatLoreEntityState(state, 'ja', aliases)
    return `【${name}】(${category})：${content}${stateText ? `\n現在の状態：${stateText}` : ''}`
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
      ? 'これは短編小説です。世界観や背景設定の描写は簡潔にし、すぐに本題に入ってください。'
      : sequence > 1
        ? `これは長編連載の第${sequence}章です。すでに説明済みの世界観や背景を繰り返さず、本章の核心となる葛藤・やり取り・状態変化を直接進めてください。`
        : 'これは長編小説です。世界観の緻密な伏線と背景設定に重点を置いてください。'

    const outlineParts = [
      hasMeaningfulText(longTermOutline, ['なし', '无', '無', 'None']) ? longTermOutline.trim() : 'なし',
      chapterPlanText?.trim() ? chapterPlanText.trim() : '',
    ].filter(Boolean).join('\n\n')

    const finalChecklist = buildFinalChecklist('ja', {
      chapterGoal: instruction,
      activeDirections,
      variantInstruction,
      isContinuation: false,
      disciplineSpec,
    })

    const sections = [
      `[著者のこの章への要望]\n${instruction?.trim() || 'アウトラインと直近の展開に沿って自然に章を進めてください。'}\n著者の今回の要望に沿って今後の展開を決めてください。`,
      `[世界観と初期設定]\n${premise || 'なし'}`,
      `[長期アウトラインと本章計画]\n${outlineParts}`,
      `[関連 Lorebook]\n${loreText || 'なし'}`,
      priorText.trim() && `[物語の進行と確定事項]\n${priorText.trim()}`,
      reviewPreferences?.trim() ? `[作品の執筆・品質方針]\n${reviewPreferences.trim()}` : '',
      defaultGenrePreference?.trim() && !hasExplicitInstruction
        ? `[デフォルトジャンル参考（作者の設定・タグ・作品方針・本章の指示によって明確に上書き可能）]\n${defaultGenrePreference.trim()}`
        : '',
      activeDirections?.trim() || '',
      `[文字数と出力制約]\n${[
        variantInstruction,
        lengthNote,
        `第 ${sequence} 章のみを作成してください。文字数の目安：${lengthRange}。ペース配分を整え、会話や動作の途中で途切れず、完結した段落と自然な区切りで終えてください。`,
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
      ? '本章の当初計画（最新の続筆指示により上書き済み——背景参考のみ；矛盾する場合は最新の続筆指示を優先）：'
      : '本章計画（背景参考のみ）：'

    const coreArchive = [
      premise || 'なし',
      hasMeaningfulText(longTermOutline, ['なし', '无', '無', 'None']) ? `長期アウトライン：\n${longTermOutline.trim()}` : '',
      chapterPlanText?.trim() ? `${planLabel}\n${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const latestDirective = latest
      ? `${latest}\n今回の指示に沿って進め、確定事項、適用中の制約と除外事項を守ってください。`
      : goal
        ? `本章の推進目標を継続して達成してください（現在のブレークポイントから自然に書き継ぎ、既出部分を繰り返さず、確定事項と有効な制約を守ること）：\n${goal}`
        : '現在のブレークポイントの末尾から自然に書き継ぎ、既出の本文を繰り返さずに物語を進めてください。'

    const outputTask = continuationTask?.trim() || sameChapterContinuationTask(sequence, 'ja')
    const constraints = [
      variantInstruction,
      `今回の続筆の文字数目安：${lengthRange}。ブレークポイントから自然に展開を進め、文や動作の途中で途切れず完結した段落で収束させてください。`,
      outputTask,
    ].filter(Boolean).join('\n')

    const goalSection = goal
      ? latest
        ? `[本章の当初目標（背景参考のみ；矛盾する場合は最新の続筆指示を優先）]\n${goal}`
        : `[現在も継続して達成すべき本章の推進目標（既出部分を繰り返さないこと；矛盾する場合は最新の続筆指示を優先）]\n${goal}`
      : ''

    const finalChecklist = buildFinalChecklist('ja', {
      latestDirective: latest,
      chapterGoal: goal,
      activeDirections,
      variantInstruction,
      isContinuation: true,
      disciplineSpec,
    })

    const sections = [
      `【今回の続筆で厳守すべき核心指示——最優先事項】\n${latestDirective}`,
      `[世界観とコア資料]\n${coreArchive}`,
      `[関連 Lorebook]\n${loreText || 'なし'}`,
      priorText.trim() && `[物語の進行と確定事項]\n${priorText.trim()}`,
      reviewPreferences?.trim() ? `[作品の執筆・品質方針]\n${reviewPreferences.trim()}` : '',
      `[本章の既出本文（続筆のベース）]\n${existingProse}\n\n末尾のブレークポイントから自然に書き継ぎ、既出の文章を絶対に繰り返さないでください。`,
      goalSection,
      activeDirections?.trim() ? `[現在も有効な章全体の制約]\n${activeDirections.trim()}` : '',
      `[今回の続筆文字数と出力制約]\n${constraints}`,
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
        stageInstruction = `【第1段階の核心要求：場面の導入と関係性の構築】
- 目標：作者の設定・備考・章の指示に従い、場面と人物同士のやり取り、日常や対話の流れを丁寧に描いてください。無理に体罰や脱衣を仕込むことは厳禁です。
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話や動作の途中で途切れることは絶対に許されません。`
      } else if (stage === 2) {
        stageInstruction = `【第2段階の核心要求：対話と状況の進展】
- 目標：作者の要望に沿って対話・調査・関係調整や穏やかな移行を進め、状況を実質的に動かしてください。本段階では罰や露出が除外されているため、決して挿入しないでください。
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話や動作の途中で途切れることは絶対に許されません。`
      } else {
        stageInstruction = `【第3段階の核心要求：非処罰方針を引き継いだ収束】
- 目標：作者の設定・備考・有効な制約（罰の先送りや中止を含む）を厳守し、日常の交流・気遣い・修復や余韻で第1章を締めくくってください。固定の体罰クライマックス・テンプレートには絶対に戻さないでください。
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話や動作の途中で途切れることは絶対に許されません。`
      }
    } else if (isShort) {
      if (stage === 1) {
        stageInstruction = `【第1段階の核心要求：伏線と緊張感の構築】
- 目標：日常の導入を簡潔にし、素早く中心的な対立に入ります。権威や隠れた緊張・後ろめたさ・サスペンスを丁寧に描写してください。
- ペース参考：${allowImmediateDiscipline ? '作者の設定・タグ・指示が直接的な行動や罰を求めているため、そのまま展開を進めて構いません。' : '通常は緊張感の醸成を優先しますが、作者の特定要求や補足指示が即座の罰を求めている場合は作者の指示を最優先してください。'}
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話や動作の途中で途切れることは絶対に許されません。`
      } else if (stage === 2) {
        stageInstruction = `【第2段階の核心要求：対峙・露見・揺らぎ】
- 目標：対立を正面から衝突させ、事実の露見・抗弁・心理的駆け引きを通じて圧迫感と緊張を高めます。
- ペース参考：${allowImmediateDiscipline ? '文脈と作者の要望に沿って自然に対峙や処罰の展開を進めてください。' : '通常は言葉と心理の攻防・圧迫感を重視しますが、作者の指示が実質的な行動を求める場合はそちらを優先してください。'}
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話や動作の途中で途切れることは絶対に許されません。`
      } else if (redirected) {
        stageInstruction = `【第3段階の核心要求：最新の方向転換を引き継いだ収束】
- 目標：作者の最新の補足・方向転換指示および有効な章全体の制約を最優先とし、前文の流れを受け継いで自然に本章を収束させてください。上書きされた旧来の爆発テンプレートへ戻すことは厳禁です。現在の展開がお仕置きや肌の露出を含む場合は「ズボンを脱ぐ」「素肌のお尻」「お尻を叩かれる」などの直截な口語で省略せず丁寧に描き（婉曲表現や機械的な「回数カウント／規則復唱」テンプレートは禁止）、非処罰・和解の方向へ転換された場合は最新指示に従って収束させてください。
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。動作や対話の途中で途切れることは絶対に許されません。`
      } else {
        stageInstruction = `【第3段階の核心要求：クライマックスと収束】
- 目標：前2段階で蓄積した緊張を解放し、本章の中心的な葛藤を着地・収束させます。物語のテーマや作者の指示がお仕置きや肌の露出を含む場合は、婉曲表現を避け直接的な口語（「ズボンを脱ぐ」「素肌のお尻を出す」「お尻を叩かれる」など）で物理・生理描写と状況に応じたやり取りを丁寧に描き（省略や機械的な「回数を数える／規則復唱」テンプレートは禁止）、非処罰の解決を求める場合は作者の指示に従って収束させてください。
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。罰の動作や対話の途中で途切れることは絶対に許されません。`
      }
    } else {
      const longChapterGuidance = allowImmediateDiscipline
        ? '作者のタグ・設定・指示により第1章での露出や指導・お仕置きが明示されているため、人為的に制限せず無条件で作者の要求通り展開してください。'
        : 'デフォルトのペース参考：長編の第1章では通常、世界観・人間関係・規律の緊張感を先に構築しますが、作者のタグ・設定・章の指示・補足指示が第1章での露出や懲戒を求めている場合は、無条件で作者の指示に従ってください。'

      if (stage === 1) {
        stageInstruction = `【第1段階の核心要求：世界観と導入】
- 目標：現実味のある舞台背景・登場人物の立場・中心的な葛藤の種を丁寧に描写します。
- ペース参考：${longChapterGuidance}
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話やシーンの途中で途切れることは絶対に許されません。`
      } else if (stage === 2) {
        stageInstruction = `【第2段階の核心要求：関係性と緊張の上昇】
- 目標：主要人物同士のやり取り・規律の摩擦・探り合いを描き、状況を実質的に進展させます。
- ペース参考：${longChapterGuidance}
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話や動作の途中で途切れることは絶対に許されません。`
      } else if (redirected) {
        stageInstruction = `【第3段階の核心要求：最新の方向転換を引き継いだ第1章の収束】
- 目標：作者の最新の続筆・転換指示と有効な制約を引き継ぎ、第1章を自然に収束させます。非処罰や別展開へ切り替えられた場合は固定の爆発・体罰テンプレートに戻さないでください。お仕置きや露出を描く場合は直截な口語表現（「ズボンを脱ぐ」「素肌のお尻」等）で省略せず描写してください。
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話やシーンの途中で途切れることは絶対に許されません。`
      } else {
        stageInstruction = `【第3段階の核心要求：第1章の収束と伏線／山場】
- 目標：第1章としての確かな進展または山場を描き、重要な規律やサスペンスを残して力強く締めくくります。お仕置きや露出を描く場合は直截な口語表現（「ズボンを脱ぐ」「素肌のお尻」「お尻を叩かれる」等）で省略やテンプレートを避けて描写してください。
- ペース参考：${longChapterGuidance}
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話やシーンの途中で途切れることは絶対に許されません。`
      }
    }

    const finalChecklist = buildFinalChecklist('ja', {
      latestDirective: supplementalInstruction,
      chapterGoal: instruction,
      activeDirections,
      isContinuation: Boolean(context?.trim() || partialBlock?.trim()),
      disciplineSpec,
    })

    const sections = [
      supplementalInstruction?.trim()
        ? `【今回の続筆／本段階で厳守すべき核心指示——最優先事項】\n${supplementalInstruction.trim()}\n上記の指示は前段階の設定やデフォルトのペース参考より優先されます。矛盾する場合は無条件で本指示に従ってください。`
        : '',
      instruction?.trim() ? `[著者の特定要求]\n${instruction.trim()}` : '',
      loreText ? `[全巻の世界観と状態記憶ライブラリ]\n${loreText}` : '',
      outline,
      chapterPlanText?.trim() ? `[本章の専用計画]\n${chapterPlanText.trim()}` : '',
      writingMemory ? `[物語の進行と確定事項]\n${writingMemory}` : '',
      `[世界観とキャラクター設定]\n${premise}`,
      reviewPreferences?.trim() ? `[作品の執筆・品質方針]\n${reviewPreferences.trim()}` : '',
      context ? `[すでに生成された前段のプロット]\n${context}\n\n上記の前段のプロットを踏まえ、スムーズに続きを書いてください。すでに生成された内容は繰り返さないでください。` : '',
      stageInstruction,
      lengthRange ? `この段階で追加する本文の目安（著者の指定を優先）：${lengthRange}字。` : '',
      partialBlock?.trim(),
      activeDirections,
      finalChecklist,
      '[全巻の世界観と状態記憶ライブラリ]で指定された視点、キャラクターの身分、この章独自の目標を厳格に遵守してください。章タイトルや章番号を出力せず本文のみを出力してください。',
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  getSuggestPlotPrompt(content) {
    return `以下の小説の章に基づき、次のプロットの方向性について3つの異なる提案を提供してください。各提案は日本語で25文字以内としてください。\n\n${content}`
  },

  getEnhanceInstructionPrompt({ instruction, premise, draftTail, writingMemory }) {
    const sections = [
      'あなたはプロの小説執筆コンサルタントです。作者が提示した執筆方向の指示を、物語の文脈に沿ってより具体的に強化してください。作者の元の意図は厳守すること。',
      '要件：',
      '- 作者の元の指示に含まれる核心的な意図と方向性を保持する',
      '- 物語の背景と既存のプロットから、具体的なキャラクター名、場面の詳細、感情の流れを補足する',
      '- 物語がお仕置き／しつけ（spanking/discipline）テーマを含む場合、適切に関連するヒントを加える',
      '- 出力はAIライターへの指示（指示調）のままにし、散文にしない',
      '- 強化後の指示は500文字以内とする',
      '- 強化後の指示テキストのみを出力し、前置きや説明は不要',
      '',
      `[作者の元の指示]\n${instruction}`,
      premise ? `\n[物語の前提]\n${premise.slice(0, 2000)}` : '',
      draftTail ? `\n[最近のプロット]\n${draftTail.slice(0, 2000)}` : '',
      writingMemory ? `\n[キャラクターと世界の状態]\n${writingMemory.slice(0, 2000)}` : '',
    ]
    return sections.filter(Boolean).join('\n')
  },

  getMemoryJobSystemPrompt() {
    return `あなたは極めて厳格な小説の連続性編集者（Continuity Editor）です。小説の最新章を注意深く読み、その後のプロット展開に影響を与える事実を抽出する必要があります。
必ず合法的な JSON オブジェクトを出力し、フィールド構造を絶対に変更しないでください。フォーマットは以下の通りです：
{
  "world_rules": ["新しく確立されたルール1", "ルール2"],
  "characters": {
    "キャラクター名（例：林晩）": {
      "role": "キャラクターの身分",
      "physical_state": "負傷または身体状態（如：お尻が赤く腫れ、痛みがひどい）",
      "mental_state": "心理状態（如：震え、屈服、安堵）"
    }
  },
  "unresolved_plot_points": ["未解決のプロットの手がかりやタスク1", "手がかり2"],
  "latest_summary": "この章のプロットの極めて簡潔な要約"
}`
  },

  buildMemoryJobPrompt({ outline, lore, sequence, content }) {
    return `現在の連載は第 ${sequence} 章まで進んでいます。先ず既存のアウトラインと記憶を読み、次にこの章の本文に基づいて追加の事実を抽出してください。古い事実は、本文で明確に覆されていない限り保持しなければなりません。身分、日付、約束の変更には本文の元の文を添付し、空想で書き足してはいけません。本文を膨らませず、JSONのみを返してください。\n\n[既存のアウトライン]\n${outline || 'なし'}\n\n[既存の記憶]\n${lore || 'なし'}\n\n[第 ${sequence} 章本文]：\n${content}`
  },
}
