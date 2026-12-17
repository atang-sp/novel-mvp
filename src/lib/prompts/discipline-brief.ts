import type { DisciplineSpec } from '../serial-continuity-schema'
import { selectDisciplineExemplar } from './discipline-exemplars'
import type { Locale } from './types'

/**
 * The "punishment segment brief": extra lines for the pre-writing checklist (the last thing the model reads)
 * that turn a chapter's disciplineSpec into concrete scene requirements - the punisher's register, where it
 * happens, the one turn that must really occur, how much of the chapter belongs to the scene - plus a short
 * exemplar in the matching register when the locale has one.
 *
 * Each locale is written on its own rather than translated line by line.
 */
export function punishmentBriefLines(spec: DisciplineSpec | undefined, locale: Locale): string[] {
  if (!spec) return []
  const lines: string[] = []

  if (locale === 'zh') {
    const scene = [
      spec.tone && `施罚者基调「${spec.tone}」，从头到尾贯彻，不要中途滑成通用说教`,
      spec.location && `地点「${spec.location}」`,
      spec.turningPoint && `转折「${spec.turningPoint}」必须在正文里真实发生，不得写成“叫进来→质问→挨打”的直线流程`,
    ].filter(Boolean)
    if (scene.length) lines.push(`- 本场设定：${scene.join('；')}。`)
    lines.push('- 篇幅分配：落刑与训话是本章主体，约占全章四成以上，铺垫点到为止，不要把篇幅耗在寒暄和重复渲染气氛上。')
    const exemplar = selectDisciplineExemplar('zh', spec)
    if (exemplar) {
      lines.push(`- 范文锚点（只学节奏、留白与训话压迫感；严禁照搬或微调其中任何一句台词、动作句或比喻；人物、性别、称谓、人称一律以本作为准）：\n${exemplar.text}`)
    }
    return lines
  }

  if (locale === 'zh-TW') {
    const scene = [
      spec.tone && `施罰者基調「${spec.tone}」，從頭貫徹，不要中途滑成通用說教`,
      spec.location && `地點「${spec.location}」`,
      spec.turningPoint && `轉折「${spec.turningPoint}」必須在正文裡真實發生，不得寫成「叫進來→質問→挨打」的直線流程`,
    ].filter(Boolean)
    if (scene.length) lines.push(`- 本場設定：${scene.join('；')}。`)
    lines.push('- 篇幅分配：落刑與訓話是本章主體，約佔全章四成以上，鋪墊點到為止，不要把篇幅耗在寒暄和重複渲染氣氛上。')
    return lines
  }

  if (locale === 'en') {
    const scene = [
      spec.tone && `hold the punisher's register of "${spec.tone}" from first line to last, never drifting into generic moralizing`,
      spec.location && `set it in "${spec.location}"`,
      spec.turningPoint && `the turn "${spec.turningPoint}" must actually happen on the page rather than a straight line of summoned → questioned → punished`,
    ].filter(Boolean)
    if (scene.length) lines.push(`- Scene card: ${scene.join('; ')}.`)
    lines.push('- Space: the punishment and the talk around it are the body of the chapter (roughly 40% or more); keep setup brief and do not spend length on small talk or re-describing the mood.')
    return lines
  }

  const scene = [
    spec.tone && `罰する側の感情の基調「${spec.tone}」を最後まで貫き、途中で一般的な説教に流れない`,
    spec.location && `場所は「${spec.location}」`,
    spec.turningPoint && `転機「${spec.turningPoint}」を本文で実際に起こす（呼び出し→問い詰め→処罰の一本道にしない）`,
  ].filter(Boolean)
  if (scene.length) lines.push(`- 本場の設定：${scene.join('；')}。`)
  lines.push('- 分量配分：処罰と説諭が本章の主体（全体の約4割以上）。導入は簡潔にし、雑談や雰囲気の重複描写で字数を使わない。')
  return lines
}
