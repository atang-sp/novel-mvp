export type FlavorPreset = {
  id: string
  emoji: string
  labels: Record<string, string>
  instruction: string
}

export const flavorPresets: FlavorPreset[] = [
  {
    id: 'pressure',
    emoji: '😈',
    labels: { zh: '加压', en: 'Pressure', 'zh-TW': '加壓', ja: '圧力' },
    instruction: '加重心理压迫感：用克制的动作、停顿、视线和空间关系增强威压，不改变人物身份、事件事实或对话意图。',
  },
  {
    id: 'sensory',
    emoji: '🫧',
    labels: { zh: '感官', en: 'Sensory', 'zh-TW': '感官', ja: '感覚' },
    instruction: '补充感官：在现有动作中加入贴切的听觉、触觉、痛觉或温度细节，遵守人体与场景逻辑，避免堆砌。',
  },
  {
    id: 'tension',
    emoji: '🔥',
    labels: { zh: '紧张', en: 'Tension', 'zh-TW': '緊張', ja: '緊迫' },
    instruction: '加强紧张感：缩短句子节奏，加入倒计时式的时间压力、环境声响、身体紧绷或不安的细节，制造读者无法放下的悬念。',
  },
  {
    id: 'tender',
    emoji: '💗',
    labels: { zh: '柔情', en: 'Tender', 'zh-TW': '柔情', ja: '優しさ' },
    instruction: '增添柔情：用细腻的肢体语言（指尖触碰、低头靠近、呼吸放轻）和微小环境细节（光线、温度）传递情感温度，不直说情绪。',
  },
  {
    id: 'show',
    emoji: '🎬',
    labels: { zh: '画面感', en: 'Show', 'zh-TW': '畫面感', ja: '映像' },
    instruction: 'Show Not Tell：把直接说明情绪的句子改成具体可观察的生理反应、动作和对话细节，保留原有情绪与因果。',
  },
  {
    id: 'discipline',
    emoji: '📏',
    labels: { zh: '训诫感', en: 'Discipline', 'zh-TW': '訓誡感', ja: 'お仕置き' },
    instruction: '强化训诫氛围：突出管教者的权威语气、规矩宣布、姿势调整与执行过程的仪式感，用直白白话写实呈现训诫的具体步骤和身体反应，不概括略过也不刻意淡化。',
  },
  {
    id: 'shame',
    emoji: '🫣',
    labels: { zh: '羞耻感', en: 'Shame', 'zh-TW': '羞恥感', ja: '羞恥' },
    instruction: '加重羞耻感：细腻刻画被罚者在暴露、等候、被注视下的难堪与羞耻心理——脸颊发烫、想躲又不敢动、自尊与服从的拉扯，让读者感同身受地体验那份无处遁逃的窘迫。',
  },
]

export function getFlavorLabel(preset: FlavorPreset, locale: string): string {
  return preset.labels[locale] || preset.labels['en'] || preset.id
}
