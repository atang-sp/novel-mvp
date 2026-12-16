import type { DisciplineLogEntry } from '../serial-continuity-schema'
import type { Locale } from './types'

function toLocale(locale?: string): Locale {
  return locale === 'zh-TW' || locale === 'en' || locale === 'ja' ? locale : 'zh'
}

export type DisciplineStructureId =
  | 'cold-burst'
  | 'interrupted'
  | 'punish-then-question'
  | 'deferred-settlement'
  | 'misjudgment-reversal'
  | 'self-requested'
  | 'lecture-only'
  | 'public-execution'

export interface DisciplineStructureDef {
  id: DisciplineStructureId
  completesExecution: boolean
  labels: Record<Locale, string>
  outlines: Record<Locale, string>
}

export const DISCIPLINE_STRUCTURES: readonly DisciplineStructureDef[] = [
  {
    id: 'cold-burst',
    completesExecution: true,
    labels: {
      zh: '冷处理后爆发',
      'zh-TW': '冷處理後爆發',
      en: 'Cold Silence to Sudden Rupture',
      ja: '静かな冷遇からの急転',
    },
    outlines: {
      zh: '前半段压住情绪、公事公办甚至刻意冷落，让受罚者在揣测与不安中自我煎熬，直到某个微小的违逆或破绽触发干脆利落的爆发与惩戒。',
      'zh-TW': '前半段壓住情緒、公事公辦甚至刻意冷落，讓受罰者在揣測與不安中自我煎熬，直到某個微小的違逆或破綻觸發乾脆俐落的爆發與懲戒。',
      en: 'Hold the authority figure in icy, businesslike detachment while the subject stews in dread, then let one small slip trigger a sharp, decisive confrontation and punishment.',
      ja: '序盤は感情を抑えた冷淡な態度で相手を不安にさせ、小さな綻びや逆らいを契機に一気に厳格な対峙と処罰へ踏み切る構成。',
    },
  },
  {
    id: 'interrupted',
    completesExecution: false,
    labels: {
      zh: '被意外闯入打断',
      'zh-TW': '被意外闖入打斷',
      en: 'Interrupted Mid-Scene',
      ja: '予期せぬ来訪による中断',
    },
    outlines: {
      zh: '惩罚刚起势或正进行到最难堪处，突然被敲门声、来电或第三方闯入打断；两人不得不仓促遮掩衣物、压低喘息维持体面，把未竟的余痛与悬念转入暗处或记账。',
      'zh-TW': '懲罰剛起勢或正進行到最難堪處，突然被敲門聲、來電或第三方闖入打斷；兩人不得不倉促遮掩衣物、壓低喘息維持體面，把未竟的餘痛與懸念轉入暗處或記帳。',
      en: 'Interrupt the scene at peak vulnerability with a knock, phone call, or third party; force a frantic cover-up and suppressed reactions while deferring the remaining consequence.',
      ja: '最も恥ずかしい局面でノックや電話・第三者の侵入が入り、慌てて身繕いし息を殺してやり過ごし、残りの罰を保留・借りに回す構成。',
    },
  },
  {
    id: 'punish-then-question',
    completesExecution: true,
    labels: {
      zh: '先罚后审',
      'zh-TW': '先罰後審',
      en: 'Punish First, Interrogate After',
      ja: '先に罰を与えてから問い質す',
    },
    outlines: {
      zh: '省去冗长的前置训话，确认底线失守后直接勒令脱裤就位落刑，让疼痛与羞耻先击穿侥幸心理，再在余痛震颤中逐句追问隐情与动机。',
      'zh-TW': '省去冗長的前置訓話，確認底線失守後直接勒令脫褲就位落刑，讓疼痛與羞恥先擊穿僥倖心理，再在餘痛震顫中逐句追問隱情與動機。',
      en: 'Skip the long preamble once the boundary breach is clear: enforce physical discipline first to strip away excuses, then interrogate motives through the lingering sting.',
      ja: '長い説教を省き、一線を越えた確認だけで先に厳しく罰を下し、痛みと羞恥で言い訳を封じた後に真意を問い質す構成。',
    },
  },
  {
    id: 'deferred-settlement',
    completesExecution: true,
    labels: {
      zh: '延迟执行/记账清算',
      'zh-TW': '延遲執行／記帳清算',
      en: 'Deferred Reckoning & Ledger Settlement',
      ja: '保留されたツケの精算',
    },
    outlines: {
      zh: '先将此前欠账或新罪一并摊在台面核对数目与条件，或因外务暂缓、由受罚者亲自带着惶恐等待时限到来，再逐笔清算旧账。',
      'zh-TW': '先將此前欠帳或新罪一併攤在檯面核對數目與條件，或因外務暫緩、由受罰者親自帶著惶恐等待時限到來，再逐筆清算舊帳。',
      en: 'Lay out prior unpaid tallies alongside fresh offenses—forcing the subject to wait in dread until the set trigger arrives, then settle the ledger line by line.',
      ja: 'これまでの借りと新たな過失を突き合わせて期限や条件を突きつけ、待つ間の重圧を経てから未精算の罰を順番に実行する構成。',
    },
  },
  {
    id: 'misjudgment-reversal',
    completesExecution: true,
    labels: {
      zh: '错罚与反转',
      'zh-TW': '錯罰與反轉',
      en: 'Misjudgment & Mid-Course Reversal',
      ja: '誤解による処罰と真実の反転',
    },
    outlines: {
      zh: '基于误解、隐瞒或替人背锅而施以严厉惩戒，在受罚者咬牙硬扛或破防吐露关键信息后真相反转，施罚者面对已落下的伤痕陷入震动、自省与补偿博弈。',
      'zh-TW': '基於誤解、隱瞞或替人背鍋而施以嚴厲懲戒，在受罰者咬牙硬扛或破防吐露關鍵資訊後真相反轉，施罰者面對已落下的傷痕陷入震動、自省與補償博弈。',
      en: 'Administer harsh discipline under a false assumption or concealed sacrifice; once the truth surfaces mid-scene or after, shift into shock, reckoning, and tense repair.',
      ja: '誤解や身代わりによって厳しく罰した直後（または途中で）真実が判明し、残った傷跡を前に立場が逆転して関係が揺らぐ構成。',
    },
  },
  {
    id: 'self-requested',
    completesExecution: true,
    labels: {
      zh: '自请受罚',
      'zh-TW': '自請受罰',
      en: 'Voluntary Submission / Self-Requested Penance',
      ja: '自ら罰を請う',
    },
    outlines: {
      zh: '并非被捉现行，而是受罚者因愧疚、试探或挽回信任主动交代过失并自请家法；重点刻画“自己脱下裤子伏好等待第一记落下”的主动屈辱与双方权力拉扯。',
      'zh-TW': '並非被捉現行，而是受罰者因愧疚、試探或挽回信任主動交代過失並自請家法；重點刻畫「自己脫下褲子伏好等待第一記落下」的主動屈辱與雙方權力拉扯。',
      en: 'Instead of being caught, the subject confesses out of guilt or to salvage trust and asks for discipline—highlighting the humbling act of preparing oneself and waiting for the first strike.',
      ja: '発覚ではなく罪悪感や信頼回復のために自ら過ちを申告して罰を請い、自ら衣を脱いで第一撃を待つ屈辱と駆け引きを描く構成。',
    },
  },
  {
    id: 'lecture-only',
    completesExecution: false,
    labels: {
      zh: '只训不打',
      'zh-TW': '只訓不打',
      en: 'High-Pressure Interrogation Without Strikes',
      ja: '手を下さずに言葉と威圧で追い詰める',
    },
    outlines: {
      zh: '刑具就在手边甚至已完成部分暴露/罚站准备，却刻意不落一板，专靠精准拆解动机、沉默施压与克制追问击溃防线，最后以宽免、记账或口头定规收束。',
      'zh-TW': '刑具就在手邊甚至已完成部分暴露／罰站準備，卻刻意不落一板，專靠精準拆解動機、沉默施壓與克制追問擊潰防線，最後以寬免、記帳或口頭定規收束。',
      en: 'Keep the implement within reach or hold the subject in exposed readiness, yet withhold every strike—breaking defenses solely through silence, surgical questioning, and deferred terms.',
      ja: '道具を眼前に置き露出や直立を命じながら一発も叩かず、沈黙と鋭い追及だけで心理的防壁を崩して規律を刻む構成。',
    },
  },
  {
    id: 'public-execution',
    completesExecution: true,
    labels: {
      zh: '当众执行',
      'zh-TW': '當眾執行',
      en: 'Witnessed Discipline',
      ja: '第三者の眼前での執行',
    },
    outlines: {
      zh: '在特定第三人（同门、长辈、搭档或契约见证人）在场或半公开门缝外的情况下立威执行；把“被旁观注视的极致难堪”与强撑体面的心理搏斗放到前景。',
      'zh-TW': '在特定第三人（同門、長輩、搭檔或契約見證人）在場或半公開門縫外的情況下立威執行；把「被旁觀注視的極致難堪」與強撐體面的心理搏鬥放到前景。',
      en: 'Enforce discipline with a witness present or within earshot of others, putting the acute humiliation of being observed and fighting to keep composure at center stage.',
      ja: '同僚や身内・立会人の視線や気配がある中で規律を示し、「見られている」という極度の羞恥と体面の葛藤を前景化する構成。',
    },
  },
] as const

export function selectNextDisciplineStructure(
  recentLog: Pick<DisciplineLogEntry, 'structure' | 'chapter'>[] = [],
  sequence = 1,
  previousSuggestedId?: string,
  options?: { requireExecution?: boolean },
): DisciplineStructureDef {
  const pool = options?.requireExecution
    ? DISCIPLINE_STRUCTURES.filter(s => s.completesExecution)
    : [...DISCIPLINE_STRUCTURES]
  const sorted = [...recentLog].sort((a, b) => a.chapter - b.chapter)
  const lastUsed = [...sorted].reverse().find(entry => entry.structure)?.structure
  const recentWindow = new Set(sorted.slice(-5).map(entry => entry.structure).filter(Boolean))

  let candidates = pool.filter(s => !recentWindow.has(s.id) && s.id !== lastUsed)
  if (candidates.length === 0) {
    candidates = pool.filter(s => s.id !== lastUsed)
  }
  if (candidates.length === 0) {
    candidates = [...pool]
  }
  if (previousSuggestedId && candidates.length > 1) {
    candidates = candidates.filter(s => s.id !== previousSuggestedId)
  }
  const index = Math.abs(Math.max(1, sequence) - 1) % candidates.length
  return candidates[index]
}

export function formatRecentDisciplineSummary(
  recentLog: DisciplineLogEntry[],
  sequence: number,
  localeInput?: string,
  maxChars = 900,
  options?: { requireExecution?: boolean },
): string {
  if (!recentLog || recentLog.length === 0) return ''
  const locale = toLocale(localeInput)
  const sorted = [...recentLog].sort((a, b) => a.chapter - b.chapter).slice(-5)
  const nextStructure = selectNextDisciplineStructure(sorted, sequence, undefined, options)

  const usedImplements = [...new Set(sorted.map(d => d.implement).filter(Boolean))] as string[]
  const usedPositions = [...new Set(sorted.map(d => d.position).filter(Boolean))] as string[]
  const usedLocations = [...new Set(sorted.map(d => d.location).filter(Boolean))] as string[]
  const usedAngles = [...new Set(sorted.map(d => d.lectureAngle).filter(Boolean))] as string[]
  const usedStructures = [...new Set(sorted.map(d => d.structure).filter(Boolean))] as string[]

  const lines: string[] = []
  if (locale === 'zh-TW') {
    lines.push('[近期懲罰摘要與本章避重建議（僅作創作參考，作者指令優先）]')
    for (const item of sorted) {
      const parts = [
        `第${item.chapter}章`,
        item.implement && `刑具:${item.implement}`,
        item.position && `姿勢:${item.position}`,
        item.location && `地點:${item.location}`,
        item.lectureAngle && `訓話:${item.lectureAngle}`,
        item.structure && `結構:${item.structure}`,
      ].filter(Boolean)
      lines.push(`- ${parts.join('｜')}`)
    }
    const avoid = [
      usedImplements.length && `刑具(${usedImplements.join('、')})`,
      usedPositions.length && `姿勢(${usedPositions.join('、')})`,
      usedLocations.length && `地點(${usedLocations.join('、')})`,
      usedAngles.length && `訓話角度(${usedAngles.join('、')})`,
      usedStructures.length && `結構(${usedStructures.join('、')})`,
    ].filter(Boolean)
    lines.push(`- 本章若有懲罰，建議換用不同於近期的維度${avoid.length ? `，避免重複：${avoid.join('；')}` : ''}。`)
    lines.push(`- 本章建議結構：${nextStructure.labels['zh-TW']}（禁止連續沿用上一次結構）。`)
  } else if (locale === 'en') {
    lines.push('[Recent Discipline Summary & Anti-Repetition Suggestions (advisory; author directions take priority)]')
    for (const item of sorted) {
      const parts = [
        `Ch ${item.chapter}`,
        item.implement && `implement:${item.implement}`,
        item.position && `position:${item.position}`,
        item.location && `location:${item.location}`,
        item.lectureAngle && `angle:${item.lectureAngle}`,
        item.structure && `structure:${item.structure}`,
      ].filter(Boolean)
      lines.push(`- ${parts.join(' | ')}`)
    }
    const avoid = [
      usedImplements.length && `implements(${usedImplements.join(', ')})`,
      usedPositions.length && `positions(${usedPositions.join(', ')})`,
      usedLocations.length && `locations(${usedLocations.join(', ')})`,
      usedAngles.length && `lecture angles(${usedAngles.join(', ')})`,
      usedStructures.length && `structures(${usedStructures.join(', ')})`,
    ].filter(Boolean)
    lines.push(`- If this chapter includes discipline, vary dimensions away from recent entries${avoid.length ? `: ${avoid.join('; ')}` : ''}.`)
    lines.push(`- Recommended structure: ${nextStructure.labels.en} (do not repeat the immediately preceding structure).`)
  } else if (locale === 'ja') {
    lines.push('【直近のお仕置き要約と重複回避の提案（参考ガイド・作者の指示を最優先）】')
    for (const item of sorted) {
      const parts = [
        `第${item.chapter}章`,
        item.implement && `道具:${item.implement}`,
        item.position && `体勢:${item.position}`,
        item.location && `場所:${item.location}`,
        item.lectureAngle && `説諭:${item.lectureAngle}`,
        item.structure && `構成:${item.structure}`,
      ].filter(Boolean)
      lines.push(`- ${parts.join('｜')}`)
    }
    const avoid = [
      usedImplements.length && `道具(${usedImplements.join('・')})`,
      usedPositions.length && `体勢(${usedPositions.join('・')})`,
      usedLocations.length && `場所(${usedLocations.join('・')})`,
      usedAngles.length && `説諭の切り口(${usedAngles.join('・')})`,
      usedStructures.length && `構成(${usedStructures.join('・')})`,
    ].filter(Boolean)
    lines.push(`- 本章でお仕置きを描く場合は直近と異なる要素へ切り替え${avoid.length ? `（重複回避：${avoid.join('；')}）` : ''}。`)
    lines.push(`- 本章の推奨構成：${nextStructure.labels.ja}（直前の構成の連続使用は禁止）。`)
  } else {
    lines.push('[近期惩罚摘要与本章避重建议（仅作创作参考，作者指令始终优先）]')
    for (const item of sorted) {
      const parts = [
        `第${item.chapter}章`,
        item.implement && `刑具:${item.implement}`,
        item.position && `姿势:${item.position}`,
        item.location && `地点:${item.location}`,
        item.lectureAngle && `训话:${item.lectureAngle}`,
        item.structure && `结构:${item.structure}`,
      ].filter(Boolean)
      lines.push(`- ${parts.join('｜')}`)
    }
    const avoid = [
      usedImplements.length && `刑具(${usedImplements.join('、')})`,
      usedPositions.length && `姿势(${usedPositions.join('、')})`,
      usedLocations.length && `地点(${usedLocations.join('、')})`,
      usedAngles.length && `训话角度(${usedAngles.join('、')})`,
      usedStructures.length && `结构(${usedStructures.join('、')})`,
    ].filter(Boolean)
    lines.push(`- 本章若有惩罚，建议换用不同于近期的维度${avoid.length ? `，避开重复：${avoid.join('；')}` : ''}。`)
    lines.push(`- 本章建议结构：${nextStructure.labels.zh}（禁止连续沿用上一次结构）。`)
  }

  const text = lines.join('\n')
  return text.length <= maxChars ? text : `${text.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`
}
