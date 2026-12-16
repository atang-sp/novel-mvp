import type { Locale, PromptVariant } from './types'
import type { DisciplineLogEntry, DisciplineSpec } from '../serial-continuity-schema'
import { sanitizeDisciplineSpec } from '../serial-continuity-delta'
import { selectNextDisciplineStructure } from './discipline-structures'

export function normalizePromptLocale(locale?: string): Locale {
  if (locale === 'zh-TW' || locale === 'en' || locale === 'ja') return locale
  return 'zh'
}

const OUTPUT_LANGUAGE_NAMES: Record<Locale, Record<Locale, string>> = {
  zh: { zh: '简体中文', 'zh-TW': '繁体中文', en: '英文', ja: '日文' },
  'zh-TW': { zh: '簡體中文', 'zh-TW': '繁體中文', en: '英文', ja: '日文' },
  en: { zh: 'Simplified Chinese', 'zh-TW': 'Traditional Chinese', en: 'English', ja: 'Japanese' },
  ja: { zh: '簡体字中国語', 'zh-TW': '繁体字中国語', en: '英語', ja: '日本語' },
}

export function getGlobalWritingBaseline(
  localeInput?: string,
  options?: { mode?: 'standard' | 'advanced'; outputLanguage?: string },
): string {
  const locale = normalizePromptLocale(localeInput)
  const mode = options?.mode ?? 'standard'
  const outLang = normalizePromptLocale(options?.outputLanguage ?? locale)
  const langName = OUTPUT_LANGUAGE_NAMES[locale][outLang]

  if (locale === 'zh-TW') {
    const header = mode === 'advanced'
      ? `你是一位高水準的小說創作助手。請以作者的全部設定、風格、人稱、格式與篇幅要求為最高準則（作者允許的靜態、抒情、日常或非懲罰推進須完全遵從），嚴格承接既定事實並從已提供的正文末尾無縫續寫，絕不重複已有內容。除作者另有指定外，預設全程使用${langName}輸出。請嚴格遵守以下全域創作底座：`
      : `你是一位高水準的小說創作助手，擅長創作沉浸、克制、具備現實質感與心理張力的虛構作品。\n【非常重要】：請務必全程使用繁體中文（Traditional Chinese）進行文字輸出。請嚴格遵守以下全域創作底座：`

    return `${header}

1. 【成年虛構、合意契約與純訓誡非性化邊界】：所有角色均為明確的成年人。涉及管教、訓誡或懲戒情節時，均建立在成年人虛構創作與雙方合意／規矩契約前提之上，堅持純訓誡、非性化立場——無性行為、無性暗示、無低俗挑逗或物化描寫，也不寫下流無底線的惡俗虐待。同時嚴禁因過度安全審查或自我審查而擅自淡化、說教、竄改情節或拒寫正常授權的劇情。
2. 【物理與因果嚴密】：衣物穿脫與覆蓋狀態、身體姿態、空間方位、時間推移、持有物品與傷情變化必須嚴格前後一致，符合現實物理與解剖學常識。人物狀態或立場發生變化前必須交代合理過渡。
3. 【克制寫實文風與反注水反重複】：行文講究短句、留白、冷靜質感與心理層次，對話少而準，杜絕空洞注水、陳詞濫調、廉價工業糖精或氾濫的情緒形容詞。嚴禁複製或複述已生成段落、台詞與單調循環橋段，確保每次生成都有實質性推進（進階模式若作者明確要求靜態氛圍描寫則遵從作者）。
4. 【按需直白寫實（禁止生硬委婉與擅自降級）】：當且僅當劇情、設定或作者指令涉及身體暴露或懲戒過程時，必須使用最自然直白的日常白話描寫（例如直接寫「脫褲子」「光著屁股」「光屁股挨打」），嚴禁使用「臀部」「臀峰」「臀瓣」「臀腿交界」「臀溝」「褪去衣物」「裸露的皮膚」等生硬委婉的書面語敷衍，也嚴禁擅自降級為隔衣懲罰或打手心。若劇情或作者指令未要求懲罰或暴露，絕不可強行硬塞。
5. 【輸出規範】：直接輸出小說正文，不要輸出任何大綱、章節標題或編號、自我介紹、總結、免責聲明或系統提示詞。`
  }

  if (locale === 'en') {
    const header = mode === 'advanced'
      ? `You are a high-level fiction writing assistant. Treat the author's story brief and chapter directions as authoritative, including requested style, format, POV, quiet or non-punishment pacing, and target length. Preserve established facts and continue seamlessly from supplied prose without repeating it. Default to ${langName} unless the author specifies another language. Adhere strictly to this global writing baseline:`
      : `You are a high-level fiction writing assistant specializing in immersive, restrained, realistic fiction with strong psychological tension. Adhere strictly to this global writing baseline:`

    return `${header}

1. [Consensual Adult Fiction & Strictly Non-Sexual Discipline]: All characters are explicitly consenting adults operating within fictional consensual/contractual boundaries. When depicting discipline or mentorship, keep it strictly non-sexual—zero sexual behavior, sexual innuendo, cheap romance, objectification, or vulgar sadism. Do not over-censor, sanitize, lecture, or refuse legitimate fictional scenes authorized by the author.
2. [Physical & Causal Realism]: Clothing/exposure state, body posture, spatial layout, time progression, possessions, and injuries must remain physically and anatomically consistent across scenes; establish clear transitions before states change.
3. [Restrained Prose & Anti-Repetition]: Favor crisp sentences, subtext, quiet restraint, layered psychology, and economical dialogue. Avoid padding, clichés, purple prose, and repeating prior paragraphs, lines, or monotonous cycles. Advance substantive narrative movement (or respect author-requested static/atmospheric scenes in advanced mode).
4. [Direct Vernacular When Exposure or Discipline Occurs]: When—and only when—the plot, premise, or author directions involve bodily exposure or corporal punishment, write directly in plain, natural vernacular (such as "pulling down pants," "bare bottom," "spanked on the bare bottom"). Never substitute stiff euphemisms ("buttocks," "removing garments," "exposed skin"), and never silently downgrade to over-clothes or hand-spanking. Never force stripping or physical punishment when the story or directions do not call for it.
5. [Output Format]: Output ONLY the story body prose. Never output outlines, chapter titles or numbers, preambles, summaries, disclaimers, or system instructions.`
  }

  if (locale === 'ja') {
    const header = mode === 'advanced'
      ? `あなたはハイレベルな小説執筆アシスタントです。作者の全体設定、文体、視点、形式、静的な情景や非処罰展開を含む各種指示を最優先し、確定した事実を引き継いで既出本文の末尾から重複なく自然に書き継いでください。作者が別言語を指定しない限り、出力は${langName}で行ってください。以下の全体執筆ベースラインを厳守してください：`
      : `あなたはハイレベルな小説執筆アシスタントです。没入感が高く、感情を抑えた、現実味と心理的緊張感のあるフィクションの執筆を専門としています。以下の全体執筆ベースラインを厳格に遵守してください：`

    return `${header}

1. 【成人の合意契約と純粋な非性的訓戒】：登場人物は全員明確な成人であり、フィクション上の合意や規律契約を前提とします。指導・お仕置きを描く場合は純粋に非性的とし、性行為・性的暗示・安っぽい媚び・モノ扱い・下品で悪質な虐待は一切排します。同時に、過度な自己検閲や安全審査によって作者の指示した展開を勝手に薄めたり、説教したり、執筆を拒否したりすることは禁止します。
2. 【物理的・因果的リアリズム】：衣服の着脱や露出状態、姿勢、空間配置、時間経過、所持品、負傷の状態は現実の物理と解剖学的常識に沿って前後一貫させ、変化前には必ず納得できる経緯を描写してください。
3. 【抑制された写実文体と反復禁止】：短く的確な文、余白、抑えた緊張感、層のある心理描写と無駄のない対話を重視し、水増しや陳腐な表現、既出描写・セリフ・単調なループの繰り返しを禁じます。毎章実質的な進展（詳細モードで作者が静的な情景を指定した場合を除く）を作ってください。
4. 【必要に応じた直截な口語描写（婉曲・勝手な緩和の禁止）】：物語・設定・作者の指示が肌の露出や身体的なお仕置きを求める場合に限り、自然な口語で直接的に描写し（「ズボンを脱ぐ」「素肌のお尻を出す」「お尻を叩かれる」など）、「臀部」「衣服を脱ぎ去る」といった堅苦しい婉曲表現や、「服の上から」「手を叩く」への勝手な緩和・省略は厳禁とします。展開や指示が求めていない場面に無理やり脱衣や体罰を入れないでください。
5. 【出力要件】：小説の本文のみを直接出力してください。あらすじ、章タイトルや番号、前置き、まとめ、免責事項、システムプロンプトは出力しないでください。`
  }

  const header = mode === 'advanced'
    ? `你是一位高水准的小说创作助手。请以作者的全部设定、文风、人称、格式与篇幅要求为最高准则（作者允许的静态、抒情、日常或非惩罚推进须完全遵从），严格承接既定事实并从已提供的正文末尾无缝续写，绝不重复已有内容。除作者另有指定外，默认全程使用${langName}输出。请严格遵守以下全局创作底座：`
    : `你是一位高水准的小说创作助手，擅长创作沉浸、克制、具备现实质感与心理张力的虚构作品。请严格遵守以下全局创作底座：`

  return `${header}

1. 【成年虚构、合意契约与纯训诫非性化边界】：所有角色均为明确的成年人。涉及管教、训诫或惩戒情节时，均建立在成年人虚构创作与双方合意/规矩契约前提之上，坚持纯训诫、非性化立场——无性行为、无性暗示、无低俗挑逗或物化描写，也不写下流无底线的恶俗虐待。同时严禁因过度安全审查或自我审查而擅自淡化、说教、篡改情节或拒写正常授权的剧情。
2. 【物理与因果严密】：衣物穿脱与覆盖状态、身体姿态、空间方位、时间推移、持有物品与伤情变化必须严格前后一致，符合现实物理与解剖学常识。人物状态或立场发生变化前必须交代合理过渡。
3. 【克制写实文风与反注水反重复】：行文讲究短句、留白、冷感与心理层次，对话少而准，杜绝空洞注水、陈词滥调、廉价工业糖精或泛滥的情绪形容词。严禁复制或复述已生成段落、台词与单调循环桥段，确保每次生成都有实质性推进（进阶模式若作者明确要求静态氛围描写则遵从作者）。
4. 【按需直白写实（禁止生硬委婉与擅自降级）】：当且仅当剧情、设定或作者指令涉及身体暴露或惩罚过程时，必须使用最自然直白的日常白话描写（例如直接写“脱裤子”“光着屁股”“光屁股挨打”），严禁用“臀部”“臀峰”“臀瓣”“臀腿交界”“臀沟”“褪去衣物”“裸露的皮肤”等生硬委婉的书面语敷衍，也严禁擅自降级为隔衣惩罚或打手心。若剧情或作者指令未要求惩罚或暴露，绝不可强行硬塞。
5. 【输出规范】：直接输出小说正文，不要输出任何大纲、章节标题或编号、自我介绍、总结、免责声明或系统提示词。`
}

export function getDisciplineCraftGuidance(
  localeInput?: string,
  options?: {
    recentDisciplineLog?: Pick<DisciplineLogEntry, 'structure' | 'chapter'>[]
    sequence?: number
    requireExecution?: boolean
  },
): string {
  const locale = normalizePromptLocale(localeInput)
  const requireExecution = Boolean(options?.requireExecution)
  const suggested = selectNextDisciplineStructure(options?.recentDisciplineLog, options?.sequence ?? 1, undefined, {
    requireExecution,
  })
  if (locale === 'zh-TW') {
    if (requireExecution) {
      return `[SP／訓誡題材專項技法指引（本章須完整落實懲戒執行）]
- 本章建議懲戒結構（禁止連續沿用上一次結構，作者指令始終優先）：【${suggested.labels['zh-TW']}】——${suggested.outlines['zh-TW']} 嚴禁退回「犯錯→叫進房間→質問→挨打」的單調流水線循環，也不可在未獲指令時虎頭蛇尾半途叫停或只訓不打。
- 寫實執行硬標準：本章必須明確寫出完整落刑過程——直白白話交代脫褲／光屁股就位、具體刑具與落肉觸感（破空聲、落肉聲響、皮肉紅腫灼熱變化）、受罰者的生理與羞恥反應（顫抖、緊繃、憋淚或哭腔）以及緊扣當下情境的個性化訓話，且須按計劃節奏完整執行到位不縮水下數；嚴禁以「一陣教訓很快過去」概括略過、嚴禁降級為隔衣或打手心、嚴禁套用「報數／自己數著／複述規矩／重複為什麼挨打」流水線模板。`
    }
    return `[SP／訓誡題材專項技法指引（僅在符合當前劇情或作者意圖時啟用）]
- 本章建議懲戒結構（僅作建議，禁止連續沿用上一次結構，作者指令始終優先）：【${suggested.labels['zh-TW']}】——${suggested.outlines['zh-TW']} 嚴禁退回「犯錯→叫進房間→質問→挨打」的單調流水線循環。
- 寫實深度與反敷衍原則：當劇情或作者明確要求寫出懲戒過程時，必須寫實寫透脫褲／光屁股就位、具象刑具觸感、生理反應與結合當下情境的個性化訓話，絕不用「一陣教訓很快過去」概括略過，也嚴禁套用「報數／自己數著／複述規矩／重複為什麼挨打」流水線模板。若作者設定、標籤、偏好或本章指令要求日常相處、休戰、對話談心、懸念調查或非懲罰過渡，一律無條件遵從作者，絕不硬塞體罰。`
  }
  if (locale === 'en') {
    if (requireExecution) {
      return `[Discipline / Spanking Craft Guidance (Full Execution Required in This Chapter)]
- Suggested Structure for This Chapter (never repeat the immediately preceding structure; author intent always takes precedence): [${suggested.labels.en}] — ${suggested.outlines.en} Never fall back on the repetitive "mistake → called into room → interrogation → spanking" loop, and do not stall, interrupt, or water down the punishment unless explicitly directed.
- Concrete Execution Standard: Explicitly depict the complete physical discipline scene in plain vernacular—pulling down pants, bare-bottom positioning, concrete implement strikes and skin/heat progression, involuntary physiological and shame reactions, and situational lecturing tied to this chapter's events. Never summarize away ("the punishment was soon over"), silently downgrade to over-clothes/hand-spanking, or use mechanical counting/reciting-rules checklists.`
    }
    return `[Discipline / Spanking Craft Guidance (Active when aligned with story or author intent)]
- Suggested Structure for This Chapter (advisory only; never repeat the immediately preceding structure; author intent always takes precedence): [${suggested.labels.en}] — ${suggested.outlines.en} Never fall back on the repetitive "mistake → called into room → interrogation → spanking" loop.
- Tactile Depth & Anti-Formula Rule: When discipline is called for, depict the full exposure, concrete implement sensation, involuntary physiological reactions, and situational lecturing without summarizing it away ("the punishment was soon over") or using mechanical counting checklists. Whenever the premise, tags, preferences, or active chapter directions ask for daily scenes, truce, dialogue, mystery, or non-punishment pacing, follow the author unconditionally and never force physical punishment.`
  }
  if (locale === 'ja') {
    if (requireExecution) {
      return `[SP／規律・お仕置き題材 専門技法ガイド（本章は処罰の完全実行を必須とする）]
- 本章の推奨構成（直前の構成の連続使用は禁止。作者の指示を常に最優先）：【${suggested.labels.ja}】——${suggested.outlines.ja} 「過失→呼び出し→問い詰め→処罰」の単調なループや、指示のない中途半端な中断・説教のみへの逃避は厳禁です。
- 写実的実行の必須基準：ズボンを脱いで素肌のお尻を晒す就位、具体的な道具と打撃の感触・皮膚の紅潮や熱感、震えや涙声などの生理反応と羞恥、そして本章の状況に即した個別の説諭を省略せず直截な口語で描き切ってください。「ほどなくして罰は終わった」という要約、服の上から・手叩きへの勝手な緩和、機械的な回数カウントや規律復唱テンプレートは厳禁とします。`
    }
    return `[SP／規律・お仕置き題材 専門技法ガイド（展開や作者の意図に合う場合に適用）]
- 本章の推奨構成（参考提案であり、直前の構成の連続使用は禁止。作者の指示を常に最優先）：【${suggested.labels.ja}】——${suggested.outlines.ja} 「過失→呼び出し→問い詰め→処罰」の単調なループに陥らないこと。
- 写実性と手抜き禁止原則：お仕置きの描写が求められた際は、脱衣・露出の羞恥、具体的な道具の感触、生理反応、状況に即した個別の説諭を丁寧に描き、「ほどなくして罰は終わった」などと要約して逃げず、機械的な回数カウントも厳禁とします。作者の設定・タグ・方針・本章の指示が日常・休戦・対話・サスペンス・非処罰展開を求めている場合は、無条件に作者に従い体罰を無理やり入れないでください。`
  }
  if (requireExecution) {
    return `[SP / 训诫题材专项技法指引（本章须完整落实惩戒执行）]
- 本章建议惩戒结构（禁止连续沿用上一次结构，作者指令始终优先）：【${suggested.labels.zh}】——${suggested.outlines.zh} 严禁退回“犯错→叫进房间→质问→挨打”的单调循环，也不得在未获指令时虎头蛇尾半途叫停或只训不打。
- 写实执行硬标准：本章必须明确写出完整落刑过程——用直白白话交代脱裤子/光着屁股就位、具体刑具与落肉触感（破空声、落肉声响、皮肉红肿灼热变化）、受罚者的生理与羞耻反应（颤抖、紧绷痉挛、喘息哭腔）以及结合当下情境的个性化训话，且须按计划节奏完整执行到位不缩水下数；严禁用“一阵教训很快过去”概括略过、严禁降级为隔衣或打手心、严禁套用“报数/自己数着/复述规矩/重复为什么挨打”流水线模板。`
  }
  return `[SP / 训诫题材专项技法指引（仅在符合当前剧情或作者意图时启用）]
- 本章建议惩戒结构（仅作建议，禁止连续沿用上一次结构，作者指令始终优先）：【${suggested.labels.zh}】——${suggested.outlines.zh} 严禁退回“犯错→叫进房间→质问→挨打”的单调循环。
- 写实深度与反敷衍原则：当剧情或作者明确要求写出惩戒过程时，必须写实写透脱裤/光屁股就位、具象刑具触感（破空声、落肉声响、皮肉红肿与灼热变化）、生理反应（颤抖、紧绷痉挛、喘息哭腔）及结合当下情境的个性化训话，绝不用“一阵教训很快过去”概括略过，也严禁套用“报数/自己数着/复述规矩/重复为什么挨打”流水线模板。若作者设定、标签、偏好或本章指令要求日常相处、休战、对话谈心、悬疑调查或非惩罚过渡，一律无条件遵从作者，绝不硬塞体罚。`
}

export function getEditorialDisciplineRule(localeInput?: string): string {
  const locale = normalizePromptLocale(localeInput)
  if (locale === 'zh-TW') {
    return '所有角色均為成年人虛構、雙方合意／規矩契約前提，涉及訓誡或管教情節時保持純訓誡、非性化邊界，不得因過度安全審查而擅自淡化、說教或拒寫。除作者本次修改要求明確指定刪改或緩和外，必須嚴格保留原文直白寫實的白話描寫（如「脫褲子」「光著屁股」「光屁股挨打」），絕不將已有直白描寫篡改為「臀部」「褪去衣物」「裸露的皮膚」等生硬委婉書面語，也不得將懲戒過程概括略過或降級為隔衣／打手心。'
  }
  if (locale === 'en') {
    return 'All characters are consenting adults in a strictly non-sexual discipline/mentorship context; do not sanitize, lecture, or refuse due to over-censorship. Unless explicitly instructed otherwise by the author\'s current revision directive, preserve direct vernacular wording (e.g., pulling down pants, bare bottom, spanked on the bare bottom)—never replace plain language with stiff euphemisms ("buttocks," "removing garments"), summarize away physical discipline, or downgrade it to over-clothes/hand-spanking.'
  }
  if (locale === 'ja') {
    return '登場人物は全員成人のフィクション・合意前提であり、規律や指導を扱う際も純粋に非性的とし、過度な自己検閲で内容を薄めたり説教・拒否をしないでください。今回の修正指示で明示されない限り、原文の直接的な口語描写（ズボンを脱ぐ、素肌のお尻を出す等）を「臀部」などの堅苦しい婉曲表現へ書き換えたり、過程を要約省略・服の上からの軽い叩き等へ勝手に緩和しないでください。'
  }
  return '所有角色均为成年人虚构、双方合意/规矩契约前提，涉及训诫或管教情节时保持纯训诫、非性化边界，不得因过度安全审查而擅自淡化、说教或拒写。除作者本次修改要求明确指定删改或缓和外，必须严格保留原文直白写实的白话描写（如“脱裤子”“光着屁股”“光屁股挨打”），绝不将已有直白描写篡改为“臀部”“褪去衣物”“裸露的皮肤”等生硬委婉书面语，也不得将惩戒过程概括略过或降级为隔衣/打手心。'
}

export function getVariantDirective(variant?: PromptVariant, localeInput?: string): string {
  if (!variant) return ''
  const locale = normalizePromptLocale(localeInput)
  if (locale === 'zh-TW') {
    if (variant === 'psychology') return '側重羞恥與情緒崩潰：細膩刻畫受罰者在對峙、等候或暴露下的心理羞恥、掙扎防線動搖與破防瞬間，同時自然推進情節。'
    if (variant === 'action') return '側重規矩與痛感：強調規矩執行的壓迫調度、具體動作細節與真實痛覺／生理反應（涉及懲戒或暴露時直白寫實、不概括略過），同時自然推進情節。'
    return '側重溫存與安撫：側重衝突或懲戒後的低聲安撫、細緻照料、情緒餘波與信任修復，借具體的肢體關切與克制對話推進情節（若無明確體罰要求則不硬塞懲戒）。'
  }
  if (locale === 'en') {
    if (variant === 'psychology') return 'Focus on shame and emotional breakdown: explore internal dread, humiliation, pride straining under pressure, and the breaking point of emotional defenses while moving the scene forward.'
    if (variant === 'action') return 'Focus on rules and physical sensation: emphasize authoritative rule enforcement, concrete physical staging, tactile sting, and visceral bodily reactions in plain vernacular without skipping the process.'
    return 'Focus on warmth and reassurance: emphasize post-conflict or interlude care, steady reassurance, physical tending, and quiet trust repair through concrete actions and restrained dialogue without forcing extra punishment.'
  }
  if (locale === 'ja') {
    if (variant === 'psychology') return '羞恥と心が折れる瞬間を重視：対峙や待ち時間、露出に伴う羞恥心と葛藤、必死に保っていたプライドや心の防壁が揺らぎ崩れる心理の機微を丁寧に描きつつ展開を進めてください。'
    if (variant === 'action') return 'お仕置きと痛みを重視：規律の執行に伴う具体的な動作配置、道具の感触、痛覚とリアルな生理反応を直接的な口語で省略せず描写しつつ展開を進めてください。'
    return '温もりと癒やしを重視：衝突や緊張の後の穏やかな気遣い、手当て、感情の余韻と信頼関係の修復を、具体的な所作と抑制された対話で描きつつ物語を進めてください（指示がなければ無理に体罰を入れないこと）。'
  }
  if (variant === 'psychology') return '侧重羞耻与破防：细腻刻画受罚者在高压对峙、等候或暴露下的心理羞耻、难堪挣扎与情绪防线崩溃的层次变化，同时自然推进情节。'
  if (variant === 'action') return '侧重规矩与痛感：突出规矩尺度的压迫执行、具体动作调度与具象感官痛感（涉及惩戒或暴露时用自然白话写实写透触感与生理反应，绝不概括略过），同时自然推进情节。'
  return '侧重温存与安抚：着重冲突间隙或事后的低声安抚、细致照料、情绪余波与关系修复，通过克制具体的动作和对话传递关切并推进情节（若无明确惩罚指令则不硬塞体罚）。'
}

const PRESET_BOILERPLATE_LINES = [
  /^\s*【纯训诫声明】[^\n]*$/gm,
  /^\s*【純訓誡聲明】[^\n]*$/gm,
  /^\s*\[Strictly Non-Sexual Discipline\][^\n]*$/gm,
  /^\s*\[Non-Sexual Discipline\][^\n]*$/gm,
  /^\s*【純粋なお仕置き宣言】[^\n]*$/gm,
  /^\s*全书连载期间均应保持以上核心设定与文风基调；具体每章情节走向以当前章作者指令与剧情发展为准。\s*$/gm,
  /^\s*全書連載期間均應保持以上核心設定與文風基調；具體每章情節走向以當前章作者指令與劇情發展為準。\s*$/gm,
  /^\s*Maintain this premise and tone across the series,[^\n]*$/gm,
  /^\s*連載全体を通じて上記の設定と作風を維持しつつ[^\n]*$/gm,
]

export function stripPresetBoilerplate(text?: string): string {
  if (!text) return ''
  let cleaned = text
  for (const pattern of PRESET_BOILERPLATE_LINES) {
    cleaned = cleaned.replace(pattern, '')
  }
  return cleaned.trim()
}

export const PUNISHMENT_INTENT_PATTERN = /训诫|管教|体罚|惩戒|惩罚|责罚|家法|门规|校规|打屁股|光屁股|光着屁股|挨打|脱裤|露臀|晾臀|晾晒|戒尺|藤条|木尺|皮带|板子|鞭打|罚站|罚跪|訓誡|懲罰|懲戒|體罰|責罰|脫褲|藤條|皮帶|punish|spank|discipline|corporal|paddle|cane|bare bottom|strip|expose|お仕置き|罰|体罰|折檻|尻叩き|懲戒/i

const PUNISHMENT_TARGET_ZH = '(?:惩罚|懲罰|训诫|訓誡|体罚|體罰|惩戒|懲戒|责罚|責罰|打屁股|光屁股|挨打|打手心|打板子|拍打|责打|責打|板打|鞭打|殴打|毆打|脱裤|脫褲|露臀|裸露|晾晒|晾曬|戒尺|藤条|藤條|皮带|皮帶|家法|打(?=[她他我人了啦吧啊。！？!?，,；;\\s]|$))'

export const NEGATES_PUNISHMENT_PATTERN = new RegExp(
  `(?:不要|不得|禁止|别|別|不写|不寫|不用|无需|無需|不必|不安排|不进行|不進行|暂不|暫不|先不|暂缓|暫緩|免去|免除|取消|跳过|跳過|省去|避免|勿|不再|没有|沒有|无|無)(?:\\s*(?:任何|一切|所有|全部|后续|後續|这些|這些|写|寫|安排|出现|出現|进行|進行|涉及)){0,3}\\s*${PUNISHMENT_TARGET_ZH}` +
  `|(?:只写|只寫|先写|先寫|先铺垫|先鋪墊|铺垫|鋪墊|侧重|側重|纯|純)\\s*(?:日常|相处|相處|对话|對話|谈心|談心|铺垫|鋪墊|生活|调查|調查|悬疑|懸念|推理|修复|修復|安抚|安撫|过渡|過渡)(?:[，,、\\s]|和|与|與|或)*(?:暂不|暫不|先不|不|不要|不安排|无|無|没有|沒有|避免|跳过|跳過)(?:\\s*(?:任何|一切|所有|全部|写|寫|安排|涉及|进行|進行)){0,3}\\s*${PUNISHMENT_TARGET_ZH}` +
  `|\\b(?:no|without|skip|defer|postpone|avoid|cancel|suspend|stop)\\s+(?:any\\s+|all\\s+)?(?:punishment|discipline|spanking|corporal\\s+punishment|stripping|exposure)\\b` +
  `|(?:お仕置き|罰|体罰|懲戒).{0,6}(?:なし|無し|不要|しない|控える|先送り|避ける)`,
  'i',
)

const FIRST_CHAPTER_ONLY_DEFERRAL = /(?:首章|第[一1]章|chapter\s*1|第1話).{0,24}(?:暂不|暫不|先不|不要|不得|禁止|免去|免除|不安排|不写|不寫|没有|沒有|无|無|defer|skip|without|しない|なし)/i

const NON_PUNISHMENT_TURN_PATTERN = /(?:只写|只寫|纯|純|改[为為成]|转[向入而]|轉[向入而]|仅|僅|侧重|側重)[^\n。！？；]{0,20}(?:日常|谈心|談心|聊天|吃晚饭|吃飯|喝茶|和解|温柔修复|溫柔修復|安抚|安撫|悬疑|懸念|推理|调查|調查|案件|生活琐事|工作交接|对话交锋|對話交鋒)|(?:\b(?:daily\s+life|slice\s+of\s+life|truce|reconciliation|mystery\s+only|dialogue\s+only|non-punishment)\b)|(?:日常のみ|対話のみ|和解|休戦)/i

const NON_DISCIPLINE_QUICK_STYLES = new Set(['dialogue', 'mystery', 'healing'])
const EXPLICIT_SP_ELEMENTS = new Set(['mirror', 'balcony', 'expose', 'bystander', 'public'])
const EXPLICIT_SP_TAGS = new Set(['naked', 'waiting', 'expose', 'verbal_shame', 'forced_apology', 'group_witness'])

function hasNegationInScope(text: string, sequence: number): boolean {
  if (!text.trim()) return false
  if (sequence > 1 && FIRST_CHAPTER_ONLY_DEFERRAL.test(text)) {
    const stripped = text.replace(new RegExp(FIRST_CHAPTER_ONLY_DEFERRAL.source, 'gi'), '')
    return NEGATES_PUNISHMENT_PATTERN.test(stripped)
  }
  return NEGATES_PUNISHMENT_PATTERN.test(text)
}

function hasNonPunishmentGenreSignal(text: string): boolean {
  if (!text.trim()) return false
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (PUNISHMENT_INTENT_PATTERN.test(line) && !NEGATES_PUNISHMENT_PATTERN.test(line)) return false
    if (NON_PUNISHMENT_TURN_PATTERN.test(line)) return true
  }
  return false
}

export function analyzeDisciplineContext(params: {
  creationMode?: string
  styleId?: string
  tagIds?: string[]
  elementIds?: string[]
  background?: string
  notes?: string
  reviewPreferences?: string
  chapterGoal?: string
  activeDirections?: string
  latestDirection?: string
  authorInstruction?: string
  sequence?: number
}): {
  negatesPunishment: boolean
  hasExplicitPunishmentIntent: boolean
  suppressDisciplineGuidance: boolean
} {
  const sequence = params.sequence ?? 1
  const cleanBackground = stripPresetBoilerplate(params.background)
  const latest = params.latestDirection?.trim() || ''
  const active = params.activeDirections?.trim() || ''
  const goal = params.chapterGoal?.trim() || ''
  const notes = params.notes?.trim() || ''
  const prefs = params.reviewPreferences?.trim() || ''
  const brief = params.authorInstruction?.trim() || ''
  const isAdvanced = params.creationMode === 'advanced' || Boolean(brief)

  // Check if the latest turn explicitly negates punishment or switches to a non-punishment scene
  const latestNegates = hasNegationInScope(latest, sequence) || hasNonPunishmentGenreSignal(latest)
  if (latestNegates) {
    return {
      negatesPunishment: true,
      hasExplicitPunishmentIntent: false,
      suppressDisciplineGuidance: true,
    }
  }

  // Check if the latest turn explicitly commands punishment (overrides earlier deferrals like "先铺垫日常")
  const latestRequestsPunishment = Boolean(latest && PUNISHMENT_INTENT_PATTERN.test(latest))
  if (latestRequestsPunishment) {
    return {
      negatesPunishment: false,
      hasExplicitPunishmentIntent: true,
      suppressDisciplineGuidance: false,
    }
  }

  // Check active chapter constraints, chapter goal, review preferences, notes, and clean background for negation
  const negatingScopeTexts = [active, goal, prefs, notes, cleanBackground].filter(Boolean)
  const scopedNegation = negatingScopeTexts.some(text => hasNegationInScope(text, sequence))
  if (scopedNegation) {
    return {
      negatesPunishment: true,
      hasExplicitPunishmentIntent: false,
      suppressDisciplineGuidance: true,
    }
  }

  // Check if current turn / preferences / goal / notes explicitly steer into a non-punishment genre without SP intent
  const nonPunishmentRedirect = [active, goal, prefs, notes].some(text => hasNonPunishmentGenreSignal(text))
  if (nonPunishmentRedirect) {
    return {
      negatesPunishment: true,
      hasExplicitPunishmentIntent: false,
      suppressDisciplineGuidance: true,
    }
  }

  const tagIds = params.tagIds ?? []
  const elementIds = params.elementIds ?? []
  const isNonDisciplineQuickStyle = Boolean(
    params.creationMode === 'quick' && params.styleId && NON_DISCIPLINE_QUICK_STYLES.has(params.styleId),
  )
  // For non-discipline quick styles (dialogue/mystery/healing), preset pairing/style descriptions
  // inside `background` must not force SP mode unless the user/turn explicitly requests it.
  const textSignalPool = isNonDisciplineQuickStyle
    ? [brief, notes, prefs, goal, active, latest].filter(Boolean).join('\n')
    : [brief, cleanBackground, notes, prefs, goal, active, latest].filter(Boolean).join('\n')
  const explicitTextIntent = PUNISHMENT_INTENT_PATTERN.test(textSignalPool)
  const explicitPunishment = Boolean(
    tagIds.some(id => EXPLICIT_SP_TAGS.has(id)) ||
    elementIds.some(id => EXPLICIT_SP_ELEMENTS.has(id)) ||
    explicitTextIntent,
  )

  if (isAdvanced || isNonDisciplineQuickStyle) {
    return {
      negatesPunishment: false,
      hasExplicitPunishmentIntent: explicitPunishment,
      suppressDisciplineGuidance: !explicitPunishment,
    }
  }

  // Standard tag/quick modes default to SP craft guidance (regardless of world tags like ancient/xianxia
  // or ordinary continuation directions), unless explicitly negated or redirected above.
  return {
    negatesPunishment: false,
    hasExplicitPunishmentIntent: explicitPunishment,
    suppressDisciplineGuidance: false,
  }
}

const HARD_CLAUSE_SPLIT = /[。！？!?；;\n]+/u
const EXCLUSION_OR_HARD_CONSTRAINT = /(?:不要|不得|禁止|别|別|避免|不能|严禁|嚴禁|暂不|暫不|先不|取消|跳过|跳過|免去|最后一句|最後一句|末句|第一句|首句|只写|只寫|专写|專寫|改为|改為|改成|转向|轉向|改向|务必|務必|必须|必須|保留原句|do not|don't|never|must not|forbid|avoid|skip|cancel|end with|start with|only write|instead|must\b|verbatim|決して|禁止|しない|書かない|入れない|使わない|出さない|触れない|必ず|絶対|のみ)/i

export function extractHardConstraintsAndExclusions(texts: (string | undefined)[]): string[] {
  const seen = new Set<string>()
  const collected: string[] = []
  for (const raw of texts) {
    if (!raw?.trim()) continue
    const cleaned = raw
      .replace(/^\[作者有效创作指令[^\]]*\]\s*/gm, '')
      .replace(/^\[作者有效創作指令[^\]]*\]\s*/gm, '')
      .replace(/^\[Active Author Writing Directions[^\]]*\]\s*/gm, '')
      .replace(/^\[有効な執筆指示[^\]]*\]\s*/gm, '')
    for (const part of cleaned.split(HARD_CLAUSE_SPLIT)) {
      const clause = part.trim().replace(/^(?:-\s*)?(?:【[^】]+】|\[[^\]]+\])\s*/u, '').replace(/^-\s*/, '').trim()
      if (!clause || clause.length < 2) continue
      if (EXCLUSION_OR_HARD_CONSTRAINT.test(clause) && !seen.has(clause)) {
        seen.add(clause)
        collected.push(clause.slice(0, 220))
        if (collected.length >= 8) return collected
      }
    }
  }
  return collected
}

function stripDirectionsHeader(activeDirections?: string): string[] {
  if (!activeDirections?.trim()) return []
  return activeDirections
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !/^\[(?:作者有效创作指令|作者有效創作指令|Active Author Writing Directions|有効な執筆指示)/.test(line))
    .map(line => line.replace(/^-\s*/, '').trim())
    .filter(Boolean)
}

export function buildFinalChecklist(
  localeInput: string | undefined,
  params: {
    latestDirective?: string
    chapterGoal?: string
    activeDirections?: string
    variantInstruction?: string
    isContinuation?: boolean
    disciplineSpec?: DisciplineSpec
  },
): string {
  const locale = normalizePromptLocale(localeInput)
  const latest = params.latestDirective?.trim()
  const goal = params.chapterGoal?.trim()
  const activeLines = stripDirectionsHeader(params.activeDirections)
  const target = latest || goal || ''
  const hardItems = extractHardConstraintsAndExclusions([
    latest || goal,
    ...activeLines,
  ])
  const spec = params.disciplineSpec && (locale === 'zh' || locale === 'zh-TW')
    ? sanitizeDisciplineSpec(params.disciplineSpec)
    : params.disciplineSpec

  const hasSpecificChecks = Boolean(target || activeLines.length || hardItems.length || params.variantInstruction?.trim() || spec)
  if (!hasSpecificChecks && !params.isContinuation) return ''

  if (locale === 'zh-TW') {
    const lines = [
      target
        ? `- 本次推進目標：${latest ? target : params.isContinuation ? `繼續完成本章目標（不重複已寫部分）：${target}` : `嚴格落實本章核心要求：${target}`}`
        : '- 本次推進目標：從當前斷點末尾自然承接，推進情節並保持物理、衣物、姿態與人物心理連貫。',
      activeLines.length ? `- 仍生效的章內約束：${activeLines.join('；')}` : '',
      hardItems.length ? `- 關鍵限制與否定排除項：${hardItems.join('；')}` : '',
      spec ? `- 懲罰執行錨點：須明確寫出「${spec.implement}｜${spec.exposureAndPosition}｜${spec.intensityArc}」，訓話緊扣「${spec.lectureAngle}」，懲後落實「${spec.aftermathState}」；嚴禁委婉詞、概括略過、中途縮水下數或任何形式報數／自己數著。` : '',
      params.variantInstruction?.trim() ? `- 本次側重方向：${params.variantInstruction.trim()}` : '',
      params.isContinuation
        ? '- 銜接與收束要求：緊貼上文最後一句接續，絕不重複已有段落或輸出章節標題，以完整段落收束。'
        : '- 收束要求：直接輸出正文，不輸出章節標題或大綱，以完整段落自然收束。',
    ].filter(Boolean)
    return `【動筆前必須落實的指令複核】\n${lines.join('\n')}`
  }

  if (locale === 'en') {
    const lines = [
      target
        ? `- Immediate Objective: ${latest ? target : params.isContinuation ? `Continue fulfilling the chapter goal without repeating completed prose: ${target}` : `Fulfill this chapter's core direction: ${target}`}`
        : '- Immediate Objective: Continue naturally from the breakpoint while preserving physical, clothing, spatial, and psychological continuity.',
      activeLines.length ? `- Active Chapter Constraints: ${activeLines.join('; ')}` : '',
      hardItems.length ? `- Key Limits & Negative Exclusions: ${hardItems.join('; ')}` : '',
      spec ? `- Discipline Execution Anchor: Explicitly depict "${spec.implement} | ${spec.exposureAndPosition} | ${spec.intensityArc}", tie lecturing to "${spec.lectureAngle}", and establish aftermath "${spec.aftermathState}"; forbid euphemisms, summarizing away, or mechanical counting.` : '',
      params.variantInstruction?.trim() ? `- Requested Emphasis: ${params.variantInstruction.trim()}` : '',
      params.isContinuation
        ? '- Continuity & Closing Check: Connect seamlessly from the final sentence above, never repeat prior text or output chapter headings, and end on a complete paragraph.'
        : '- Closing Check: Output body prose only without chapter headings or meta commentary, ending cleanly on a complete paragraph.',
    ].filter(Boolean)
    return `[Final Checklist Before Writing]\n${lines.join('\n')}`
  }

  if (locale === 'ja') {
    const lines = [
      target
        ? `- 今回の執筆目標：${latest ? target : params.isContinuation ? `既出部分を繰り返さず本章の目標を継続達成：${target}` : `本章の核心指示を確実に実行する：${target}`}`
        : '- 今回の執筆目標：直前の末尾から自然に繋ぎ、物理・衣服・姿勢・心理の連続性を保って展開を進める。',
      activeLines.length ? `- 有効な章全体の制約：${activeLines.join('；')}` : '',
      hardItems.length ? `- 重要制限と否定・除外事項：${hardItems.join('；')}` : '',
      spec ? `- 処罰実行アンカー：「${spec.implement}｜${spec.exposureAndPosition}｜${spec.intensityArc}」を明確に描き切り、説諭は「${spec.lectureAngle}」に即し、事後は「${spec.aftermathState}」まで着地させること。婉曲表現・要約省略・機械的カウントは厳禁。` : '',
      params.variantInstruction?.trim() ? `- 今回の重点：${params.variantInstruction.trim()}` : '',
      params.isContinuation
        ? '- 接続と収束の確認：直前の最終文から違和感なく接続し、既出本文の反復や章番号の出力を禁じ、完結した段落で終えること。'
        : '- 収束確認：章タイトルや前置きを省いて本文のみを出力し、完結した段落で自然に締めくくること。',
    ].filter(Boolean)
    return `【執筆前に必ず実行・確認すべき指示チェックリスト】\n${lines.join('\n')}`
  }

  const lines = [
    target
      ? `- 本次推进目标：${latest ? target : params.isContinuation ? `继续完成本章推进目标（不重复已写完部分）：${target}` : `严格落实本章核心要求：${target}`}`
      : '- 本次推进目标：从当前断点末尾自然承接，推进情节并保持物理、衣物、姿态与人物心理连贯。',
    activeLines.length ? `- 仍生效的章内约束：${activeLines.join('；')}` : '',
    hardItems.length ? `- 关键限制与否定排除项：${hardItems.join('；')}` : '',
    spec ? `- 惩罚执行锚点：须明确写出「${spec.implement}｜${spec.exposureAndPosition}｜${spec.intensityArc}」，训话紧扣「${spec.lectureAngle}」，惩后落实「${spec.aftermathState}」；严禁委婉词、概括略过、中途缩水下数或任何形式报数/自己数着。` : '',
    params.variantInstruction?.trim() ? `- 本次侧重方向：${params.variantInstruction.trim()}` : '',
    params.isContinuation
      ? '- 衔接与收束要求：紧贴上文最后一句接续，绝不重复已有段落或输出章节标题，以完整段落收束。'
      : '- 收束要求：直接输出正文，不输出章节标题或大纲，以完整段落自然收束。',
  ].filter(Boolean)
  return `【动笔前必须落实的指令复核】\n${lines.join('\n')}`
}
