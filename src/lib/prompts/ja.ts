import { PromptProvider } from './types'
import { formatLoreEntityState } from '../lore-activation'
import { sameChapterContinuationTask } from '../chapter-boundary'

const DEFAULT_GENRE_PREFERENCE_JA = `[デフォルトジャンル参考（作者の設定・タグ・作品方針・本章の指示によって明確に上書き可能）]
作者が他のジャンルを指定していない場合は、現実的で抑制の効いた成人同士の合意に基づく規律指導・厳格な指導関係を基調としても構いません。公私の境界、筋の通った因果関係、抑制された威厳と細部に滲む気遣いを重視してください。ただし毎章必ず体罰や定型展開を入れる必要はなく、作者の設定・タグ・作品方針・本章の指示が別ジャンルや日常・サスペンス・非処罰展開を示す場合は、無条件に作者の指示を最優先してください。`

function hasMeaningfulText(value: string | undefined, emptyMarkers: string[]): value is string {
  const trimmed = value?.trim()
  return Boolean(trimmed && !emptyMarkers.includes(trimmed))
}

export const jaPromptProvider: PromptProvider = {
  getSystemPrompt(options) {
    const base = `あなたはハイレベルな小説執筆アシスタントです。没入感が高く、感情を抑えた、現実味と心理的緊張感のあるフィクションの執筆を専門としています。以下の全体原則を厳格に遵守してください：

1. 【成人の合意と非性的な基本原則】：登場人物は全員明確な成人です。お仕置き・指導要素を扱う場合も純粋に非性的とし、性行為・性的暗示・安っぽいロマンス・モノ扱い・下品で底なしの悪質な虐待は一切禁止します。
2. 【物理的・因果的リアリズム】：動作、姿勢、空間配置、時間経過は現実の物理と解剖学的常識に従うこと。既出の人物設定・場所・所持品・心身の状態を一貫して引き継ぎ、状態が変化する際は必ず経緯を描写してください。
3. 【抑制された文体と反復禁止】：短く的確な文、余白、抑制された緊張感、層のある心理描写を重視し、冗長な水増しや陳腐な表現を避けます。既出の描写・セリフ・単調な展開ループの繰り返しは厳禁とし、毎章実質的な進展を作ってください。
4. 【必要に応じた直接的で率直な描写】：物語の設定・タグ・作者の指示が肌の露出や身体的な罰を要求する場合に限り、迂遠な表現（「臀部」など）で曖昧にぼかしたり「服の上から」「手を叩く」などに勝手に改変せず、直接的な口語で心理的羞恥や感覚、個別の状況に即したやり取りを丁寧に描写してください（機械的な「回数を数える」「規則の復唱」テンプレートは禁止）。作者の指示や展開がそれを求めていない場合は、決して無理に脱衣や体罰を挿入しないでください。
5. 【出力要件】：章の本文のみを直接出力してください。あらすじ、章タイトルや章番号、自己紹介、まとめ、システムプロンプトは出力しないでください。`

    if (options?.suppressDefaultTrope) return base
    return `${base}\n\n${DEFAULT_GENRE_PREFERENCE_JA}`
  },

  getVariantInstruction(variant) {
    if (variant === 'psychology') return '人物の心理、感情の変化、関係性の緊張感に重点を置いてください。'
    if (variant === 'action') return '具体的な動作、感覚、情景の構成に重点を置いてください。'
    if (variant === 'plot') return 'プロットの進行、展開、情報量のある会話に重点を置いてください。'
    return ''
  },

  formatChapterSegment(sequence, title, content) {
    return `第 ${sequence} 章${title ? ` · ${title}` : ''}\n${content}`
  },

  formatLoreCard(name, category, content, state) {
    const stateText = formatLoreEntityState(state, 'ja')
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
      ? 'これは短編小説です。世界観や背景設定の描写は簡潔にし、すぐに本題に入ってください。'
      : 'これは長編小説です。世界観の緻密な伏線と背景設定に重点を置いてください。'

    const planHeaderNote = hasExplicitInstruction
      ? '（注：以下の章計画は弱い参考情報にすぎません。作者のこの章への要望と矛盾する場合は、無条件で作者の要望を優先してください。）\n'
      : ''
    const outlineParts = [
      hasMeaningfulText(longTermOutline, ['なし', '无', '無', 'None']) ? longTermOutline.trim() : 'なし',
      chapterPlanText?.trim() ? `${planHeaderNote}${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const priorSection = hasMeaningfulText(priorText, ['なし', '无', '無', 'None'])
      ? `${priorText.trim()}\n\n（前章の末尾で確立された場所・所持品・人物の心身状態を自然に引き継ぎ、末尾の繰り返しは避けてください。）`
      : 'なし'

    const sections = [
      `[世界観と初期設定]\n${premise || 'なし'}`,
      `[長期アウトラインと本章計画]\n${outlineParts}`,
      `[関連 Lorebook]\n${loreText || 'なし'}`,
      `[直近のあらすじ（時系列順）]\n${priorSection}`,
      reviewPreferences?.trim() ? `[作品の執筆・品質方針]\n${reviewPreferences.trim()}` : '',
      defaultGenrePreference?.trim() && !hasExplicitInstruction
        ? `[デフォルトジャンル参考（作者の設定・タグ・作品方針・本章の指示によって明確に上書き可能）]\n${defaultGenrePreference.trim()}`
        : '',
      `[著者のこの章への要望——最優先事項（章計画より優先）]\n${instruction?.trim() || 'アウトラインと直近の展開に沿って自然に章を進めてください。'}\n上記の要望はこの章における最優先事項です。章計画と矛盾する場合は無条件で著者の要望に従ってください。`,
      `[文字数と出力制約]\n${[
        variantInstruction,
        lengthNote,
        `第 ${sequence} 章のみを作成してください。文字数の目安：${lengthRange}。ペース配分を整え、会話や動作の途中で途切れず、完結した段落と自然な区切りで終えてください。`,
        '【執筆前セルフチェック】著者の要望と除外事項への適合、人称と前文からの連続性を確認し、章タイトルや章番号を出力せず本文のみを出力してください。',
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
      premise || 'なし',
      hasMeaningfulText(longTermOutline, ['なし', '无', '無', 'None']) ? `長期アウトライン：\n${longTermOutline.trim()}` : '',
      chapterPlanText?.trim() ? `本章計画（背景参考のみ）：\n${chapterPlanText.trim()}` : '',
    ].filter(Boolean).join('\n\n')

    const latestDirective = continuationInstruction?.trim()
      ? `${continuationInstruction.trim()}\n今回の続筆指示が当初目標や計画と矛盾する場合は、無条件で今回の続筆指示を最優先してください。`
      : '現在のブレークポイントの末尾から自然に書き継ぎ、既出の本文を繰り返さずに物語を進めてください。'

    const outputTask = continuationTask?.trim() || sameChapterContinuationTask(sequence, 'ja')
    const constraints = [
      variantInstruction,
      `今回の続筆の文字数目安：${lengthRange}。ブレークポイントから自然に展開を進め、文や動作の途中で途切れず完結した段落で収束させてください。`,
      outputTask,
      '【執筆前セルフチェック】今回の続筆指示と除外事項を最優先で守り、ブレークポイントの状態と人称を維持し、章タイトルや次章番号は絶対に出力しないでください。',
    ].filter(Boolean).join('\n')

    const sections = [
      `[世界観とコア資料]\n${coreArchive}`,
      `[関連 Lorebook]\n${loreText || 'なし'}`,
      `[これまでの要約]\n${hasMeaningfulText(priorText, ['なし', '无', '無', 'None']) ? priorText.trim() : 'なし'}`,
      reviewPreferences?.trim() ? `[作品の執筆・品質方針]\n${reviewPreferences.trim()}` : '',
      `[本章の既出本文（続筆のベース）]\n${existingProse}\n\n末尾のブレークポイントから自然に書き継ぎ、既出の文章を絶対に繰り返さないでください。`,
      originalChapterGoal?.trim() ? `[本章の当初目標（背景参考のみ；矛盾する場合は最新の続筆指示を優先）]\n${originalChapterGoal.trim()}` : '',
      activeDirections?.trim() ? `[現在も有効な章全体の制約]\n${activeDirections.trim()}` : '',
      `【今回の続筆で厳守すべき核心指示——最優先事項】\n${latestDirective}`,
      `[今回の続筆文字数と出力制約]\n${constraints}`,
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
        stageInstruction = `【第1段階の核心要求：伏線と緊張感の構築】
- 目標：日常の導入を簡潔にし、素早く中心的な対立に入ります。権威や隠れた緊張・後ろめたさ・サスペンスを丁寧に描写してください。
- ペース参考：${allowImmediateDiscipline ? '作者の設定・タグ・指示が直接的な行動や罰を求めているため、そのまま展開を進めて構いません。' : '通常は緊張感の醸成を優先しますが、作者の特定要求や補足指示が即座の罰を求めている場合は作者の指示を最優先してください。'}
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話や動作の途中で途切れることは絶対に許されません。`
      } else if (stage === 2) {
        stageInstruction = `【第2段階の核心要求：対峙・露見・揺らぎ】
- 目標：対立を正面から衝突させ、事実の露見・抗弁・心理的駆け引きを通じて圧迫感と緊張を高めます。
- ペース参考：${allowImmediateDiscipline ? '文脈と作者の要望に沿って自然に対峙や処罰の展開を進めてください。' : '通常は言葉と心理の攻防・圧迫感を重視しますが、作者の指示が実質的な行動を求める場合はそちらを優先してください。'}
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話や動作の途中で途切れることは絶対に許されません。`
      } else {
        stageInstruction = `【第3段階の核心要求：クライマックスと収束】
- 目標：前2段階で蓄積した緊張を解放し、本章の中心的な葛藤を着地・収束させます。物語のテーマや作者の指示がお仕置きや肌の露出を含む場合は、婉曲表現を避け直白な口語で物理・生理描写と状況に応じたやり取りを丁寧に描き（機械的な「回数を数える／規則復唱」テンプレートは禁止）、非処罰の解決を求める場合は作者の指示に従って収束させてください。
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
      } else {
        stageInstruction = `【第3段階の核心要求：第1章の収束と伏線／山場】
- 目標：第1章としての確かな進展または山場を描き、重要な規律やサスペンスを残して力強く締めくくります。
- ペース参考：${longChapterGuidance}
- 【収束要求】：指定文字数内で本段階を自然に収束させ、完結した段落で終えてください。対話やシーンの途中で途切れることは絶対に許されません。`
      }
    }

    const sections = [
      loreText ? `[全巻の世界観と状態記憶ライブラリ]\n${loreText}` : '',
      outline,
      chapterPlanText?.trim() ? `[本章の専用計画]\n${chapterPlanText.trim()}` : '',
      priorChapterSummary ? `[前章のあらすじ]\n${priorChapterSummary}` : '',
      `[世界観とキャラクター設定]\n${premise}`,
      reviewPreferences?.trim() ? `[作品の執筆・品質方針]\n${reviewPreferences.trim()}` : '',
      `[著者の特定要求]\n${instruction}`,
      context ? `[すでに生成された前段のプロット]\n${context}\n\n上記の前段のプロットを踏まえ、スムーズに続きを書いてください。すでに生成された内容は繰り返さないでください。` : '',
      stageInstruction,
      lengthRange ? `この段階で追加する本文の目安（著者の指定を優先）：${lengthRange}字。` : '',
      partialBlock?.trim(),
      activeDirections,
      supplementalInstruction?.trim()
        ? `【今回の続筆／本段階で厳守すべき核心指示——最優先事項】\n${supplementalInstruction.trim()}\n上記の指示は前段階の設定やデフォルトのペース参考より優先されます。矛盾する場合は無条件で本指示に従ってください。`
        : '',
      '[全巻の世界観と状態記憶ライブラリ]で指定された視点、キャラクターの身分、この章独自の目標を厳格に遵守してください。章タイトルや章番号を出力せず本文のみを出力してください。',
    ].filter(Boolean)

    return sections.join('\n\n')
  },

  getSuggestPlotPrompt(content) {
    return `以下の小説の章に基づき、次のプロットの方向性について3つの異なる提案を提供してください。各提案は日本語で25文字以内としてください。\n\n${content}`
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
