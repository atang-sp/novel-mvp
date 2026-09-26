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
      title: '隱瞞危機的代價',
      label: '職場失誤 · 隱瞞清算',
      hook: '偷偷隱瞞重大危機差點酿成大祸，被第一位角色關在辦公室，扒掉裤子用戒尺/皮带重重清算。',
      setting: '深夜静谧的辦公室/書房，百叶窗已拉下。第二位角色侥幸心理破灭，因害怕牵连對方而选择隱瞞，却不知第一位角色已兜底摆平一切，正等著算這笔“撒謊與不信任”的私賬。',
      opening: '百叶窗哗啦一声拉下，将窗外夜色彻底隔绝。第一位角色抽出抽屉里沉甸甸的红木戒尺，指了指桌沿：“自己把長裤底裤褪了，光著屁股趴上去。敢瞞我這麼大的事，今晚不把你皮扒了，你不長记性。”',
    },
    {
      id: 'rebellion-clash',
      title: '叛逆刺頭挨巴掌',
      label: '衝動頂撞 · 當面管教',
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

const extraScenarios: Record<string, ScenarioPreset[]> = {
  zh: [
    { id: 'missed-promise', title: '失约之后', label: '失约 · 重新建立信任', hook: '一次失约让旧矛盾浮出水面。', setting: '两位成年角色曾约定共同面对难题，其中一人却独自承担风险。此刻他们必须弄清隐瞒的原因和后果。', opening: '雨停后，桌上的两杯茶都凉了。先到的人将未发出的消息推到对方面前：“你说过会告诉我。”' },
    { id: 'locked-letter', title: '封存的信', label: '旧信 · 隐秘真相', hook: '一封旧信改变了两人对往事的理解。', setting: '两位成年角色共同整理旧居，在抽屉里发现一封从未寄出的信。信中的承诺与他们记得的故事并不相同。', opening: '信封边缘已经泛黄。她念出第一行便停住，抬头看向对面的人：“这件事，你早就知道？”' },
    { id: 'last-train', title: '末班车前', label: '车站 · 最后一次坦白', hook: '离开之前，双方终于有机会把话说清。', setting: '两位成年角色在车站相遇。末班车即将发车，他们需要决定是继续回避，还是对关系作出清楚的选择。', opening: '站台广播响起，她握着车票，却没有走向车门：“如果现在说，你会听完吗？”' },
    { id: 'shared-project', title: '共同的期限', label: '合作 · 压力测试', hook: '一个紧迫项目逼两人重新分工。', setting: '两位成年角色共同负责一项即将到期的工作。一次未经商量的决定让合作陷入僵局。', opening: '屏幕上的倒计时只剩三小时。她合上电脑：“先别改文件。我们把刚才的决定说清楚。”' },
  ],
  en: [
    { id: 'missed-promise', title: 'After the Broken Promise', label: 'Promise and Trust', hook: 'A broken promise brings an old conflict to light.', setting: 'Two adults agreed to face a problem together, but one took the risk alone. They must understand why.', opening: 'The tea had gone cold. One of them slid an unsent message across the table. "You promised you would tell me."' },
    { id: 'locked-letter', title: 'The Unsent Letter', label: 'A Hidden Truth', hook: 'An old letter changes how they remember the past.', setting: 'Two adults sort through an old home and find a letter that was never sent.', opening: 'The envelope had yellowed. She read one line, then looked up. "You knew about this?"' },
    { id: 'last-train', title: 'Before the Last Train', label: 'Station Confession', hook: 'They have one chance to speak before departure.', setting: 'Two adults meet at a station and must choose whether to keep avoiding the truth.', opening: 'The platform announcement sounded. She held her ticket but stayed. "If I speak now, will you listen?"' },
    { id: 'shared-project', title: 'The Deadline', label: 'Working Together', hook: 'A deadline forces them to divide the work again.', setting: 'Two adults share responsibility for a project. A decision made without discussion has stalled them.', opening: 'The screen showed three hours left. She closed the laptop. "Before we edit anything, we need to talk."' },
  ],
  'zh-TW': [
    { id: 'missed-promise', title: '失約之後', label: '失約 · 重建信任', hook: '一次失約讓舊有矛盾浮上檯面。', setting: '兩位成年角色曾約定共同面對難題，其中一人卻獨自承擔風險。此刻他們必須釐清隱瞞的原因與後果。', opening: '雨停後，桌上的兩杯茶都涼了。先到的人將未送出的訊息推到對方面前：「你說過會告訴我。」' },
    { id: 'locked-letter', title: '封存的信', label: '舊信 · 隱藏真相', hook: '一封舊信改變了兩人對往事的理解。', setting: '兩位成年角色一起整理舊居，在抽屜裡發現一封從未寄出的信。信中的承諾與他們記憶中的故事並不相同。', opening: '信封邊緣已泛黃。她讀完第一行便停住，抬頭看向對面的人：「這件事，你早就知道了？」' },
    { id: 'last-train', title: '末班車之前', label: '車站 · 最後一次坦白', hook: '離開之前，兩人終於有機會把話說清楚。', setting: '兩位成年角色在車站相遇。末班車即將發車，他們必須決定要繼續迴避，還是清楚面對彼此的關係。', opening: '月台廣播響起，她握著車票，卻沒有走向車門：「如果現在說，你願意聽完嗎？」' },
    { id: 'shared-project', title: '共同期限', label: '合作 · 壓力測試', hook: '緊迫的專案期限迫使兩人重新分工。', setting: '兩位成年角色共同負責一項即將到期的工作。一次未經商量的決定讓合作陷入僵局。', opening: '螢幕上的倒數只剩三小時。她闔上筆電：「先別改檔案。我們得把剛才的決定說清楚。」' },
  ],
}

export function getQuickStoryPresets(locale: string = 'zh') {
  const baseLocale = locale
  const extraLocale = locale === 'zh-TW' ? 'zh-TW' : locale === 'zh' ? 'zh' : 'en'
  return {
    pairings: localizedPairings[locale] || localizedPairings['en'],
    styles: [...(localizedWritingStyles[baseLocale] || localizedWritingStyles['en']), ...extraStyles[extraLocale]],
    scenarios: [...(localizedScenarios[locale] || localizedScenarios['en']), ...extraScenarios[extraLocale]],
  }
}

export function buildQuickStory(pairingId: string, styleId: string, scenarioId: string, locale: string = 'zh') {
  const { pairings, styles, scenarios } = getQuickStoryPresets(locale)
  const pairing = pairings.find(item => item.id === pairingId)
  const style = styles.find(item => item.id === styleId)
  const scenario = scenarios.find(item => item.id === scenarioId)
  if (!pairing || !style || !scenario) return null

  const isZh = locale.startsWith('zh')
  const isTraditional = locale === 'zh-TW'

  return {
    title: scenario.title,
    background: isZh 
      ? isTraditional
        ? `[角色組合：${pairing.id} · ${pairing.names}]\n第一位角色：${pairing.first}\n第二位角色：${pairing.second}\n關係模式：第一位掌握規矩與主導權，第二位雖有自己的驕傲，仍願意接受雙方約定的管教。\n\n[核心設定與衝突]\n${scenario.setting}\n\n[寫作風格要求：${style.label}]\n${style.prompt}`
        : `[角色组合：${pairing.id} · ${pairing.names}]\n第一位角色：${pairing.first}\n第二位角色：${pairing.second}\n关系模式：第一位掌握规矩与主导权，第二位虽有独立骄傲但愿受约束管教。\n\n[核心设定与冲突]\n${scenario.setting}\n\n[写作风格要求：${style.label}]\n${style.prompt}`
      : `[Pairing: ${pairing.id} - ${pairing.names}]\nFirst Character: ${pairing.first}\nSecond Character: ${pairing.second}\nDynamic: The first holds absolute authority; the second, while proud, is bound by these rules.\n\n[Core Setting & Conflict]\n${scenario.setting}\n\n[Writing Style: ${style.label}]\n${style.prompt}`,
    opening: scenario.opening,
    names: pairing.names,
    hook: scenario.hook,
  }
}
