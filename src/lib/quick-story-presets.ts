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

export type ScenarioPreset = {
  id: string
  title: string
  label: string
  hook: string
  setting: string
  opening: string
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
      label: '女性主管/學姐 · 犯錯隱瞞學弟 (F/M)',
      first: '沈見微，女性，28 岁。清冷干練的部門總監，外表瘦削却極有威嚴，管纪律出身。凶是嘴硬，心疼全藏在細節里，相信“規矩是护人的铠甲”。',
      second: '周迟，男性，27 岁。工作能力強但爱報喜不報忧，遇到难處總想自己瞞著扛。看似天不怕地不怕，唯独怕學姐沉下脸叫全名。',
      names: '沈見微與周迟',
    },
    {
      id: 'M/F',
      label: '威嚴先生 · 倔強任性姑娘 (M/F)',
      first: '周砚，男性，32 岁。沉稳克制、做事極有分寸與界限的年長者。眼神深邃，手稳心定，不怒自威，定下的規矩绝無转圜余地。',
      second: '苏念，女性，24 岁。聪慧敏锐却任性冲動，习惯逞強嘴硬，不撞南墙不回头。每次做錯事被抓現行，又怕又忍不住委屈。',
      names: '周砚與苏念',
    },
    {
      id: 'M/M',
      label: '铁面师兄/長官 · 桀骜不驯师弟 (M/M)',
      first: '陆沉，男性，30 岁。铁面無私的团队主心骨，赏罰分明，行事果决狠辣。立規矩不留情面，但任何危機都會挡在最前面。',
      second: '江言，男性，25 岁。锋芒毕露的刺头新秀，好胜心極強，易冲動冒险犯禁。唯有面對陆沉的戒尺與审视時，傲骨才會低头。',
      names: '陆沉與江言',
    },
    {
      id: 'F/F',
      label: '冷厲主教練 · 隱忍倔強队長 (F/F)',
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

const localizedScenarios: Record<string, ScenarioPreset[]> = {
  zh: [
    {
      id: 'hide-mistake',
      title: '隐瞒危机的代价',
      label: '职场失误 · 剥底线清算',
      hook: '偷偷隐瞒重大危机差点酿成大祸，被第一位角色关在办公室，扒掉裤子用戒尺/皮带重重清算。',
      setting: '深夜静谧的办公室/书房，百叶窗已拉下。第二位角色侥幸心理破灭，因害怕牵连对方而选择隐瞒，却不知第一位角色已兜底摆平一切，正等着算这笔“撒谎与不信任”的私账。',
      opening: '百叶窗哗啦一声拉下，将窗外夜色彻底隔绝。第一位角色抽出抽屉里沉甸甸的红木戒尺，指了指桌沿：“自己把长裤底裤褪了，光着屁股趴上去。敢瞒我这么大的事，今晚不把你皮扒了，你不长记性。”',
    },
    {
      id: 'rebellion-clash',
      title: '叛逆刺头挨巴掌',
      label: '冲动顶撞 · 暴力镇压',
      hook: '赌气在外喝酒断联至深夜，被拽回玄关反锁大门，直接按在玄关长凳上褪裤立规矩。',
      setting: '暴雨倾盆的玄关门厅。第二位角色为了试探对方在不在乎自己，故意犯险晚归失联。第一位角色冒雨找回后，怒气与后怕交织。',
      opening: '玄关大门重重甩上，湿透的大衣被扯落。第一位角色冷着脸单手将第二位角色按趴在长凳上，长裤底裤一把扯到膝弯：“长本事了，深夜失联？今天不用戒尺，就在这儿光着屁股好好挨一顿巴掌，打到你长记性为止！”第一记清脆结实的巴掌带着破风声重重落在光裸臀肉上，痛得第二位角色一口气倒抽在胸口。',
    },
  ],
  'zh-TW': [
    {
      id: 'hide-mistake',
      title: '隱瞞危機的代价',
      label: '职場失誤 · 剥底线清算',
      hook: '偷偷隱瞞重大危機差點酿成大祸，被第一位角色關在辦公室，扒掉裤子用戒尺/皮带重重清算。',
      setting: '深夜静谧的辦公室/書房，百叶窗已拉下。第二位角色侥幸心理破灭，因害怕牵连對方而选择隱瞞，却不知第一位角色已兜底摆平一切，正等著算這笔“撒謊與不信任”的私賬。',
      opening: '百叶窗哗啦一声拉下，将窗外夜色彻底隔绝。第一位角色抽出抽屉里沉甸甸的红木戒尺，指了指桌沿：“自己把長裤底裤褪了，光著屁股趴上去。敢瞞我這麼大的事，今晚不把你皮扒了，你不長记性。”',
    },
    {
      id: 'rebellion-clash',
      title: '叛逆刺头挨巴掌',
      label: '冲動顶撞 · 暴力镇压',
      hook: '赌气在外喝酒断联至深夜，被拽回玄關反锁大門，直接按在玄關長凳上褪裤立規矩。',
      setting: '暴雨倾盆的玄關門厅。第二位角色為了试探對方在不在乎自己，故意犯险晚归失联。第一位角色冒雨找回後，怒气與後怕交织。',
      opening: '玄關大門重重甩上，湿透的大衣被扯落。第一位角色冷著脸单手将第二位角色按趴在長凳上，長裤底裤一把扯到膝弯：“長本事了，深夜失联？今天不用戒尺，就在這儿光著屁股好好挨一顿巴掌，打到你長记性為止！”第一记清脆結實的巴掌带著破风声重重落在光裸臀肉上，痛得第二位角色一口气倒抽在胸口。',
    },
  ],
  en: [
    {
      id: 'hide-mistake',
      title: 'The Cost of Hiding',
      label: 'Workplace Mistake · Strip & Punish',
      hook: 'Caught hiding a critical error, the junior is brought into the private office, pants down, for a severe reckoning.',
      setting: 'Late night quiet office, blinds drawn. The junior thought they could handle it alone, but the senior already cleaned up the mess and is now settling the debt of dishonesty.',
      opening: 'The blinds snap shut. The senior pulls out the heavy mahogany ruler from the drawer and points to the desk edge: "Drop your pants and underwear, and lean over the desk bare. If you thought you could hide something this big from me, I will make sure you never forget tonight."',
    },
    {
      id: 'rebellion-clash',
      title: 'Rebellion and Spanking',
      label: 'Impulsive Defiance · Bare Hand',
      hook: 'Stayed out late drinking out of spite. Dragged back to the entryway, pinned down, and spanked bare over the bench.',
      setting: 'Stormy entryway. The junior stayed out dangerously late to test the senior. The senior, having searched in the rain, is furious and terrified.',
      opening: 'The heavy door slams shut, wet coats thrown aside. The senior pins the junior over the hallway bench with one hand, yanking their pants down to the knees: "Testing my limits tonight? No ruler this time. You are getting a bare-handed spanking right here until you learn." The first heavy, stinging slap lands with a loud crack.',
    }
  ]
}

export function getQuickStoryPresets(locale: string = 'zh') {
  return {
    pairings: localizedPairings[locale] || localizedPairings['en'],
    styles: localizedWritingStyles[locale] || localizedWritingStyles['en'],
    scenarios: localizedScenarios[locale] || localizedScenarios['en'],
  }
}

export function buildQuickStory(pairingId: string, styleId: string, scenarioId: string, locale: string = 'zh') {
  const { pairings, styles, scenarios } = getQuickStoryPresets(locale)
  const pairing = pairings.find(item => item.id === pairingId)
  const style = styles.find(item => item.id === styleId)
  const scenario = scenarios.find(item => item.id === scenarioId)
  if (!pairing || !style || !scenario) return null

  const isZh = locale === 'zh'

  return {
    title: scenario.title,
    background: isZh 
      ? `[角色组合：${pairing.id} · ${pairing.names}]\n第一位角色：${pairing.first}\n第二位角色：${pairing.second}\n关系模式：第一位掌握规矩与主导权，第二位虽有独立骄傲但愿受约束管教。\n\n[核心设定与冲突]\n${scenario.setting}\n\n[写作风格要求：${style.label}]\n${style.prompt}`
      : `[Pairing: ${pairing.id} - ${pairing.names}]\nFirst Character: ${pairing.first}\nSecond Character: ${pairing.second}\nDynamic: The first holds absolute authority; the second, while proud, is bound by these rules.\n\n[Core Setting & Conflict]\n${scenario.setting}\n\n[Writing Style: ${style.label}]\n${style.prompt}`,
    opening: scenario.opening,
    names: pairing.names,
    hook: scenario.hook,
  }
}
