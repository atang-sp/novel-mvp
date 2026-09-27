// We export types and localized dictionaries

export type PairingPreset = {
  id: string
  label: string
  first: string
  second: string
  names: string
}

export type StylePreset = {
  id: string
  label: string
  prompt: string
}

export type ElementPreset = {
  id: string
  label: string
  prompt: string
}

const localizedPairings: Record<string, PairingPreset[]> = {
  zh: [
    {
      id: 'F/M',
      label: '女性主管/学姐 · 犯错隐瞒学弟 (F/M)',
      first: '沈见微，女性，28 岁。清冷干练的部门总监，外表瘦削却极有威严，管纪律出身。凶是嘴硬，心疼全藏在细节里，相信“规矩是护人的铠甲”。',
      second: '周迟，男性，27 岁。工作能力强但爱报喜不报忧，遇到难处总想自己瞒着扛。看似天不怕地不怕，唯独怕学姐沉下脸叫全名。',
      names: '沈见微与周迟',
    },
    {
      id: 'M/F',
      label: '威严先生 · 倔强任性姑娘 (M/F)',
      first: '周砚，男性，32 岁。沉稳克制、做事极有分寸与界限的年长者。眼神深邃，手稳心定，不怒自威，定下的规矩绝无转圜余地。',
      second: '苏念，女性，24 岁。聪慧敏锐却任性冲动，习惯逞强嘴硬，不撞南墙不回头。每次做错事被抓现行，又怕又忍不住委屈。',
      names: '周砚与苏念',
    },
    {
      id: 'M/M',
      label: '铁面师兄/长官 · 桀骜不驯师弟 (M/M)',
      first: '陆沉，男性，30 岁。铁面无私的团队主心骨，赏罚分明，行事果决狠辣。立规矩不留情面，但任何危机都会挡在最前面。',
      second: '江言，男性，25 岁。锋芒毕露的刺头新秀，好胜心极强，易冲动冒险犯禁。唯有面对陆沉的戒尺与审视时，傲骨才会低头。',
      names: '陆沉与江言',
    },
    {
      id: 'F/F',
      label: '冷厉主教练 · 隐忍倔强队长 (F/F)',
      first: '洛青，女性，31 岁。铁血无情的主教练，战术大师。私下极其护短，关起门来拿皮带教规矩绝不手软，惩后温热毛巾伺候。',
      second: '林逾静，女性，23 岁。极富天赋的队长，责任心极重，哪怕伤病加剧也咬牙硬撑。不怕千军万马，只怕教练更衣室里那句“去脱裤子”。',
      names: '洛青与林逾静',
    }
  ],
  'zh-TW': [
    {
      id: 'F/M',
      label: '女性主管／學姊 · 犯錯後隱瞞的學弟 (F/M)',
      first: '沈見微，女性，28 岁。清冷干練的部門總監，外表瘦削却極有威嚴，管纪律出身。凶是嘴硬，心疼全藏在細節里，相信“規矩是护人的铠甲”。',
      second: '周迟，男性，27 岁。工作能力強但爱報喜不報忧，遇到难處總想自己瞞著扛。看似天不怕地不怕，唯独怕學姐沉下脸叫全名。',
      names: '沈見微與周迟',
    },
    {
      id: 'M/F',
      label: '威嚴先生 · 倔強任性的女孩 (M/F)',
      first: '周砚，男性，32 岁。沉稳克制、做事極有分寸與界限的年長者。眼神深邃，手稳心定，不怒自威，定下的規矩绝無转圜余地。',
      second: '苏念，女性，24 岁。聪慧敏锐却任性冲動，习惯逞強嘴硬，不撞南墙不回头。每次做錯事被抓現行，又怕又忍不住委屈。',
      names: '周砚與苏念',
    },
    {
      id: 'M/M',
      label: '鐵面師兄／長官 · 桀驁不馴的師弟 (M/M)',
      first: '陆沉，男性，30 岁。铁面無私的团队主心骨，赏罰分明，行事果决狠辣。立規矩不留情面，但任何危機都會挡在最前面。',
      second: '江言，男性，25 岁。锋芒毕露的刺头新秀，好胜心極強，易冲動冒险犯禁。唯有面對陆沉的戒尺與审视時，傲骨才會低头。',
      names: '陆沉與江言',
    },
    {
      id: 'F/F',
      label: '冷厲主教練 · 隱忍倔強的隊長 (F/F)',
      first: '洛青，女性，31 岁。铁血無情的主教練，战术大师。私下極其护短，關起門來拿皮带教規矩绝不手軟，懲後溫热毛巾伺候。',
      second: '林逾静，女性，23 岁。極富天赋的队長，責任心極重，哪怕伤病加剧也咬牙硬撑。不怕千军万马，只怕教練更衣室里那句“去脱裤子”。',
      names: '洛青與林逾静',
    }
  ],
  en: [
    {
      id: 'F/M',
      label: 'Strict Female Mentor · Stubborn Male Junior (F/M)',
      first: 'Shen, Female, 28. Cold and efficient department director. Strict disciplinarian who believes rules are armor.',
      second: 'Chi, Male, 27. Capable but hides mistakes to avoid disappointing her. Only fears it when she calls his full name.',
      names: 'Shen and Chi'
    },
    {
      id: 'M/F',
      label: 'Stern Guardian · Stubborn Girl (M/F)',
      first: 'Zhou, Male, 32. Calm, restrained, and deeply authoritative. His rules have absolutely no room for negotiation.',
      second: 'Nian, Female, 24. Brilliant but impulsive. Hates admitting fault, but quickly breaks down when caught red-handed.',
      names: 'Zhou and Nian'
    },
    {
      id: 'M/M',
      label: 'Iron Brother · Rebellious Rookie (M/M)',
      first: 'Lu, Male, 30. Impartial team leader. Punishes severely but is the first to shield his team from external harm.',
      second: 'Jiang, Male, 25. Talented and aggressive rookie. Frequently crosses the line but bows his head before Lu\'s ruler.',
      names: 'Lu and Jiang'
    },
    {
      id: 'F/F',
      label: 'Cold Coach · Enduring Captain (F/F)',
      first: 'Luo, Female, 31. Iron-blooded coach. Extremely protective. Uses the belt without hesitation in the locker room.',
      second: 'Lin, Female, 23. Gifted captain. Endures injuries silently. Fears nothing except the coach saying "Drop your pants."',
      names: 'Luo and Lin'
    }
  ]
}

const localizedWritingStyles: Record<string, StylePreset[]> = {
  zh: [
    {
      id: 'realistic',
      label: '正剧与现实质感（强推）',
      prompt: '【纯训诫声明】无性行为暗示。\n追求现实质感与职场/现实逻辑的严密性。人物绝无无缘无故的挨打，必须有扎实的事件驱动（如隐瞒数据、赛前作弊、工作重大疏漏）。动作描写克制冷厉，注重解皮带、褪裤的羞耻度与空气触感的心理折磨，侧重环境与体征白描（指尖发白、汗湿后背）。',
    },
    {
      id: 'psychological',
      label: '重度心理张力（心理戏）',
      prompt: '【纯训诫声明】无性行为暗示。\n将笔墨极度集中在第二位角色内心的恐慌、错愕、死鸭子嘴硬、防线崩溃的全过程。重点描写等待惩罚悬在头顶时的煎熬、脱裤露臀时无处遁形的羞耻心，以及第一位角色洞若观火、只字不说却施加极大压迫感的心理对峙。',
    },
    {
      id: 'action',
      label: '重度体感与实拍（痛感全开）',
      prompt: '【纯训诫声明】无性行为暗示。\n大幅增加惩戒过程的实体描写：戒尺/皮带落肉的声响与颜色变化、臀部肌肉不受控制的紧绷与痉挛、强忍痛楚时的抽气与眼泪。工具着肉感要写实写透，必须要求受罚者大声报数确认。疼痛描写淋漓尽致但不恶俗下流。',
    },
  ],
  en: [
    {
      id: 'realistic',
      label: 'Realistic & Grounded',
      prompt: '[Non-Sexual Discipline] Strict focus on realistic consequences for actions. Punishments are earned through solid events (lying, major failures). Describe the chilling atmosphere, the psychological dread of exposure, and the crisp, clean execution of discipline.',
    },
    {
      id: 'psychological',
      label: 'Psychological Tension',
      prompt: '[Non-Sexual Discipline] Focus heavily on the anticipation, dread, and internal breakdown of the junior character. Emphasize the shame of exposure and the unyielding, silent authority of the mentor. The psychological weight of the wait is heavier than the pain itself.',
    },
    {
      id: 'action',
      label: 'Intense Action & Sensation',
      prompt: '[Non-Sexual Discipline] Detailed physical descriptions of the discipline. The sound and sting of the implement, the involuntary tension of the muscles, and the struggle to count out loud. Must be clinical, thorough, and strictly non-sexual.',
    }
  ]
}

const traditionalStyleLabels: Record<string, string> = {
  realistic: '寫實正劇（推薦）',
  psychological: '強烈心理張力',
  action: '強烈體感描寫',
}
localizedWritingStyles['zh-TW'] = localizedWritingStyles.zh.map(style => ({ ...style, label: traditionalStyleLabels[style.id] || style.label }))


const extraStyles: Record<string, StylePreset[]> = {
  zh: [
    { id: 'dialogue', label: '对话推进', prompt: '用有潜台词的对话推进冲突。每次回应都改变双方的理解，避免重复解释。人物均为成年人，明确遵守同意边界。' },
    { id: 'mystery', label: '悬念与线索', prompt: '以可回收的细节制造悬念。先埋下误解与证据，再让人物逐步辨认真相。人物均为成年人，明确遵守同意边界。' },
    { id: 'healing', label: '温柔修复', prompt: '侧重冲突后的道歉、照料和关系修复。用具体行动表现信任变化，不用空泛独白。人物均为成年人，明确遵守同意边界。' },
  ],
  en: [
    { id: 'dialogue', label: 'Dialogue Driven', prompt: 'Move the conflict through dialogue with subtext. Each exchange changes what the adults understand. Respect explicit consent.' },
    { id: 'mystery', label: 'Mystery and Clues', prompt: 'Plant details that can pay off later. Let the adult characters uncover a misunderstanding through evidence. Respect explicit consent.' },
    { id: 'healing', label: 'Repair and Care', prompt: 'Focus on apology, care, and rebuilding trust through concrete actions. All characters are adults and respect explicit consent.' },
  ],
  'zh-TW': [
    { id: 'dialogue', label: '對話推進', prompt: '透過帶有言外之意的對話推進衝突。每次交流都改變雙方的理解，避免重複解釋。角色均為成年人，並明確遵守同意界線。' },
    { id: 'mystery', label: '懸念與線索', prompt: '運用能在後文呼應的細節營造懸念。先埋下誤解與證據，再讓人物逐步辨明真相。角色均為成年人，並明確遵守同意界線。' },
    { id: 'healing', label: '溫柔修復', prompt: '著重描寫衝突後的道歉、照料與關係修復。用具體行動呈現信任的變化，避免空泛獨白。角色均為成年人，並明確遵守同意界線。' },
  ],
}


const localizedElements: Record<string, ElementPreset[]> = {
  zh: [
    { id: 'lie', label: '隐瞒/撒谎', prompt: '主角因害怕责罚或不想对方担心，选择隐瞒了一个重要失误，结果东窗事发。' },
    { id: 'rebel', label: '冲动顶撞', prompt: '情绪失控或理念不合，主角当面顶撞支配方，甚至做出出格的反抗举动。' },
    { id: 'injury', label: '瞒伤硬撑', prompt: '主角为了不拖后腿或不愿示弱，隐瞒了身体的不适或伤情，导致在关键时刻倒下或失误。' },
    { id: 'careless', label: '严重粗心', prompt: '因为态度不端正或过度自信，犯下了不该犯的低级且严重的错误。' },
    { id: 'mirror', label: '面对镜子', prompt: '场景中有一面大镜子，受罚者被迫清楚地看着自己受罚时的难堪姿态与身体反应，羞耻感加倍。' },
    { id: 'balcony', label: '阳台/窗边', prompt: '惩罚发生在阳台或未拉严窗帘的落地窗边，随时可能被外界窥见的紧张感贯穿始终。' },
    { id: 'expose', label: '晾臀反省', prompt: '惩罚并非连续打完，中间会要求受罚者保持褪去衣物的姿态长时间晾臀反省，感受空气流动的触感与煎熬。' },
    { id: 'bystander', label: '第三人围观', prompt: '惩罚过程中有第三人（如其他严厉的前辈、无意撞见的同事等）在场或中途闯入，受罚者无地自容。' },
    { id: 'public', label: '半公开场合', prompt: '惩罚发生在办公室、更衣室等随时可能有人推门进来的半公开环境，必须极力克制压抑声音。' },
  ],
  en: [
    { id: 'lie', label: 'Lying/Hiding', prompt: 'The protagonist hides a crucial mistake out of fear, only for it to be discovered.' },
    { id: 'rebel', label: 'Rebellion', prompt: 'Losing emotional control, the protagonist openly defies the mentor and acts out.' },
    { id: 'injury', label: 'Hiding Injury', prompt: 'To avoid appearing weak, the protagonist hides an injury, leading to a critical failure.' },
    { id: 'careless', label: 'Carelessness', prompt: 'Due to arrogance or negligence, they make a severe amateur mistake.' },
    { id: 'mirror', label: 'Facing a Mirror', prompt: 'There is a large mirror in the scene. The protagonist is forced to watch their own flushed, embarrassed state and physical reactions, doubling the shame.' },
    { id: 'balcony', label: 'Balcony/Window', prompt: 'The discipline takes place by a balcony or an uncurtained floor-to-ceiling window, bringing constant anxiety of being seen.' },
    { id: 'expose', label: 'Exposed Waiting', prompt: 'The punishment is not swift. The protagonist is made to wait bare, feeling the air and agonizing over what is to come.' },
    { id: 'bystander', label: 'Witness/Bystander', prompt: 'A third party (like another strict senior or an oblivious colleague) is present or accidentally walks in during the discipline.' },
    { id: 'public', label: 'Semi-Public Setting', prompt: 'Set in a semi-public space like an office or locker room where someone could walk in anytime, forcing the protagonist to suppress their voice.' },
  ],
  'zh-TW': [
    { id: 'lie', label: '隱瞞/撒謊', prompt: '主角因害怕責罰或不想對方擔心，選擇隱瞞了一個重要失誤，結果東窗事發。' },
    { id: 'rebel', label: '衝動頂撞', prompt: '情緒失控或理念不合，主角當面頂撞支配方，甚至做出出格的反抗舉動。' },
    { id: 'injury', label: '瞞傷硬撐', prompt: '主角為了不拖後腿或不願示弱，隱瞞了身體的不適或傷情，導致在關鍵時刻倒下或失誤。' },
    { id: 'careless', label: '嚴重粗心', prompt: '因為態度不端正或過度自信，犯下了不該犯的低級且嚴重的錯誤。' },
    { id: 'mirror', label: '面對鏡子', prompt: '場景中有一面大鏡子，受罰者被迫清楚地看著自己受罰時的難堪姿態與身體反應，羞恥感加倍。' },
    { id: 'balcony', label: '陽台/窗邊', prompt: '懲罰發生在陽台或未拉嚴窗簾的落地窗邊，隨時可能被外界窺見的緊張感貫穿始終。' },
    { id: 'expose', label: '晾臀反省', prompt: '懲罰並非連續打完，中間會要求受罰者保持褪去衣物的姿態長時間晾臀反省，感受空氣流動的觸感與煎熬。' },
    { id: 'bystander', label: '第三人圍觀', prompt: '懲罰過程中有第三人（如其他嚴厲的前輩、無意撞見的同事等）在場或中途闖入，受罰者無地自容。' },
    { id: 'public', label: '半公開場合', prompt: '懲罰發生在辦公室、更衣室等隨時可能有人推門進來的半公開環境，必須極力克制壓抑聲音。' },
  ]
};

export function getQuickStoryPresets(locale: string = 'zh') {
  const baseLocale = locale
  const extraLocale = locale === 'zh-TW' ? 'zh-TW' : locale === 'zh' ? 'zh' : 'en'
  return {
    pairings: localizedPairings[locale] || localizedPairings['en'],
    styles: [...(localizedWritingStyles[baseLocale] || localizedWritingStyles['en']), ...(extraStyles[extraLocale] || [])],
    elements: localizedElements[locale] || localizedElements['en'],
  }
}

export function buildQuickStory(pairingId: string, styleId: string, elementIds: string[], locale: string = 'zh') {
  const { pairings, styles, elements } = getQuickStoryPresets(locale)
  const pairing = pairings.find(item => item.id === pairingId)
  const style = styles.find(item => item.id === styleId)
  const selectedElements = elements.filter(item => elementIds.includes(item.id))
  
  if (!pairing || !style) return null

  const isZh = locale.startsWith('zh')
  const isTraditional = locale === 'zh-TW'

  const elementTexts = selectedElements.map(e => e.prompt).join('\n- ')
  
  const elementSection = isZh
    ? `[涉及元素]\n- ${elementTexts}`
    : `[Elements Involved]\n- ${elementTexts}`

  const title = isZh
    ? (isTraditional ? `${pairing.names} 的故事` : `${pairing.names} 的故事`)
    : `Story of ${pairing.names}`

  const openingInstructions = isZh
    ? (isTraditional 
      ? `請直接根據上述設定與元素，生成開場情節與對話，不需拘泥於特定的開場場景，讓劇情自然展開。`
      : `请直接根据上述设定与元素，生成开场情节与对话，不需拘泥于特定的开场场景，让剧情自然展开。`)
    : `Please generate the opening plot and dialogue directly based on the above settings and elements. Do not stick to a fixed opening scene; let the story unfold naturally.`

  return {
    title: title,
    background: isZh 
      ? (isTraditional
        ? `[角色組合：${pairing.id} · ${pairing.names}]\n第一位角色：${pairing.first}\n第二位角色：${pairing.second}\n關係模式：第一位掌握規矩與主導權，第二位雖有自己的驕傲，仍願意接受雙方約定的管教。\n\n${elementSection}\n\n[寫作風格要求：${style.label}]\n${style.prompt}\n\n${openingInstructions}`
        : `[角色组合：${pairing.id} · ${pairing.names}]\n第一位角色：${pairing.first}\n第二位角色：${pairing.second}\n关系模式：第一位掌握规矩与主导权，第二位虽有独立骄傲但愿受约束管教。\n\n${elementSection}\n\n[写作风格要求：${style.label}]\n${style.prompt}\n\n${openingInstructions}`)
      : `[Pairing: ${pairing.id} - ${pairing.names}]\nFirst Character: ${pairing.first}\nSecond Character: ${pairing.second}\nDynamic: The first holds absolute authority; the second, while proud, is bound by these rules.\n\n${elementSection}\n\n[Writing Style: ${style.label}]\n${style.prompt}\n\n${openingInstructions}`,
    opening: '',
    names: pairing.names,
    hook: '',
  }
}
