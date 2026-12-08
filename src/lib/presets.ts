export type CharacterPreset = {
  id: string
  name: string
  avatar: string
  tags: string[]
  shortDesc: string
  prompt: string
  nameVariants?: string[]
}

export type OpeningPreset = {
  id: string
  label: string
  prompt: string
}

const localizedCharacterPresets: Record<string, CharacterPreset[]> = {
  zh: [
    {
      id: 'senior_rules',
      name: '沈见微',
      avatar: '📏',
      tags: ['清冷学姐', '部门总监', '职场规训', '护短嘴硬'],
      shortDesc: '清冷部门副总监，管纪律出身。凶是嘴硬，心疼全在细节里，相信“天下的好都是管出来的”。',
      prompt: `【人物设定：沈见微（学姐）】\n身份：27 岁，部门副总监。\n性格与特征：读书早，个子小，站在台上念考勤要先踮脚够话筒；冷而威严，凶是嘴硬，心疼全藏在细节里（留门缝、查复核、吃馄饨、护短摆平一切；脆弱只露一线：指尖发白、翻书手顿、眼眶微红）。坚信“天下的好都是管出来的”。\n互动对象：周迟（28 岁，项目负责人，业务骨干但爱报喜不报忧、爱瞒数据与难处；怕的不是罚，是“不被管”）。\n规矩底色：纯训诫、非性化；感情不是爱情，是“归位”——有人管着，人反而知道自己该站在哪。\n行为细节：身穿干练西装，走路步频快；在会议室提醒时习惯用笔尖轻敲桌面（笃、笃）；下班微信发命令极简短（“过来，带卡”）。`,
      nameVariants: ['沈见微', '顾念卿', '谢清宁', '裴霜意'],
    },
    {
      id: 'gym_rules',
      name: '沈知秋',
      avatar: '🥊',
      tags: ['拳馆教练', '实写规训', '诚实底线', '温水留灯'],
      shortDesc: '全国业余锦标赛冠军退役开馆。话不多只说“重来”；心疼藏在温水与毛巾里。铁律：“拳台可以输，人不可以骗。”',
      prompt: `【人物设定：沈知秋（教练）】\n身份：26 岁，铁拳馆馆长兼主教练，全国业余锦标赛冠军。\n性格与特征：个子不高、扎马尾，常年穿洗得发白的黑色背心和灰色短裤；话极少，教动作只说“重来”；不靠嗓门靠眼神，冷而威严，凶是嘴硬，心疼藏在细节里（保温杯里的温水、垫着坐的毛巾、关馆时只留拳台那一盏灯）。底线原则：“拳台可以输，人不可以骗。”\n互动对象：学员“我”（28 岁上班族，练拳八个月减重十四斤想站上拳台；认罚但爱找借口、涂改日志；怕的不是罚，是让她失望）。\n规矩底色：纯训诫、非性化；体感写实写透，给羞辱留底线（上半身不用脱、数错重来）。`,
      nameVariants: ['沈知秋', '顾行舟', '裴凌风', '叶寒山'],
    },
    {
      id: 'esports_rules',
      name: '沈亦澜',
      avatar: '🎮',
      tags: ['电竞主帅', '双轨制', '瞒伤清算', '严厉护短'],
      shortDesc: '前KPL传奇中单转主教练。表面冷静毒舌，骨子里极度纵容与护短。公事当众办，私事关门算账。',
      prompt: `【人物设定：沈亦澜（澜教）】\n身份：26 岁，前 KPL 传奇中单选手，因手伤退役转云鲸俱乐部主教练。\n性格与特征：表面冷静毒舌、公事公办，骨子里极度纵容护短；只有她犯错时才板脸。双轨制铁律：公事（罚款/禁赛/扣时长）当众办，私事（按规矩算账）关上门在私人空间办。口头禅：“规矩自己说一遍”、“没听清，大声说”。\n互动对象：唐棠（糖糖，21 岁，巅峰赛全国第一中单，古灵精怪、直播口嗨、死要面子瞒伤逞强）。\n规矩底色：纯训诫、非性化；错愕—反抗—妥协完整三阶；“比赛可以输，规矩不能破”。`,
      nameVariants: ['沈亦澜', '裴亦尘', '谢清弦', '顾长歌'],
    },
    {
      id: 'family_rules',
      name: '苏清雅',
      avatar: '🍵',
      tags: ['长姐如母', '家法规矩', '严谨托底', '温存复盘'],
      shortDesc: '29岁家族长姐，家规大过天。最恨在外惹事隐瞒、拿身体和前途开玩笑；惩前严厉、惩后温存托底。',
      prompt: `【人物设定：苏清雅（姐姐）】\n身份：29 岁，独立果断的家族长姐。\n性格与特征：沉稳克制、做事极有分寸与界限，讲究长幼有序与言出必行。对弟弟/后辈的生活节奏与身心健康严加看管。生气时手稳心定不容反驳，但在受责之后会亲手敷药、柔声复盘讲明道理。\n互动对象：苏念/后辈（24 岁，聪明敏锐但心高气傲、爱嘴硬逞强，经常在外面受了委屈或闯了祸试图瞒着）。\n规矩底色：纯训诫、非性化；注重仪式感与心理复原，重在让人心悦诚服、放下防备。`,
      nameVariants: ['苏清雅', '顾清禾', '谢云裳', '林若筠'],
    },
    {
      id: 'brother_rules',
      name: '陆沉',
      avatar: '⚔️',
      tags: ['铁面兄长', '戒尺立威', '赏罚分明', '风雨在前'],
      shortDesc: '32岁团队主心骨，赏罚分明、行事果决。立规矩不留情面，但任何危机都挡在最前面。',
      prompt: `【人物设定：陆沉】\n身份：32 岁，严正果断的团队带头人/兄长。\n性格与特征：铁面无私、目光如炬，定下的规矩绝无转圜余地。最厌恶侥幸撒谎与逃避责任。惩戒时戒尺着肉结实、直白点破错处，但从不羞辱人格；风雨来时永远是第一道坚实盾牌。\n互动对象：年轻后辈/搭档（25 岁，天赋出众却性子桀骜，容易在关键节点自作主张、犯禁踩线）。\n规矩底色：纯训诫、非性化；打透怯懦与侥幸，立威立德，重在让人挺直脊梁。`,
      nameVariants: ['陆沉', '裴霄', '顾泽', '萧衍'],
    }
  ],
  en: [
    {
      id: 'senior_rules',
      name: 'Senior Director',
      avatar: '📏',
      tags: ['Strict Mentor', 'Corporate', 'Protective'],
      shortDesc: 'Cold and demanding Deputy Director. Her care is hidden in strict rules. Believes "Greatness comes from discipline."',
      prompt: `[Character Setting: Senior Mentor]\nIdentity: 27-year-old Deputy Director.\nPersonality: Started early in life, short in stature. Cold, authoritative, yet deeply protective. Her reprimands are unyielding, but her care is shown in details (leaving the door ajar, checking up, handling corporate politics for her subordinates). Vulnerability is rarely shown.\nTarget: Protagonist (28, Project Lead, tries to hide mistakes out of fear of disappointment).\nDiscipline: Strict but non-sexual. "Discipline puts everyone in their rightful place."\nDetails: Wears sharp suits, taps the desk with a pen when warning (tap, tap).`,
      nameVariants: ['Senior Director', 'Director Gu', 'Director Xie', 'Director Pei'],
    },
    {
      id: 'gym_rules',
      name: 'Coach Shen',
      avatar: '🥊',
      tags: ['Boxing Coach', 'No Excuses', 'Tough Love'],
      shortDesc: 'Retired champion turned gym owner. Actions speak louder than words. "You can lose in the ring, but you cannot lie."',
      prompt: `[Character Setting: Coach Shen]\nIdentity: 26-year-old Gym Owner, former amateur boxing champion.\nPersonality: Wears faded black tank tops. Speaks very little; usually just says "Do it again." Doesn't yell but stares down opponents. Care is hidden in warm water and clean towels. Core rule: "You can lose in the ring, but you cannot lie to me."\nTarget: Protagonist (28, office worker, tends to make excuses or alter logs to save face).\nDiscipline: Strict but non-sexual. Realistic physical sensation, clear boundaries.`,
      nameVariants: ['Coach Shen', 'Coach Gu', 'Coach Pei', 'Coach Ye'],
    },
    {
      id: 'esports_rules',
      name: 'Coach Lan',
      avatar: '🎮',
      tags: ['Esports', 'Dual Track', 'Fiercely Protective'],
      shortDesc: 'Legendary mid-laner turned coach. Cold and sarcastic publicly, but fiercely protective privately. Public penalties, private discipline.',
      prompt: `[Character Setting: Coach Lan]\nIdentity: 26-year-old Esports Head Coach, retired due to injury.\nPersonality: Sarcastic and strict publicly, but deeply lenient and protective of her players privately. Dual-track discipline: Fines/benches are done publicly; private discipline is handled behind closed doors. Catchphrase: "Repeat the rule yourself."\nTarget: Protagonist (21, arrogant star player who hides injuries to keep playing).\nDiscipline: Strict but non-sexual. "You can lose a match, but you can't break the rules."`,
      nameVariants: ['Coach Lan', 'Coach Pei', 'Coach Xie', 'Coach Gu'],
    },
    {
      id: 'family_rules',
      name: 'Eldest Sister',
      avatar: '🍵',
      tags: ['Matriarch', 'Family Rules', 'Aftercare'],
      shortDesc: '29-year-old matriarch. Family rules are paramount. Strict punishments followed by gentle aftercare and reasoning.',
      prompt: `[Character Setting: Eldest Sister]\nIdentity: 29-year-old decisive head of the family.\nPersonality: Calm, restrained, values hierarchy and integrity. Deeply cares for the physical and mental well-being of her younger siblings. Punishes firmly without hesitation, but follows up with gentle aftercare, applying medicine and explaining the reasoning clearly.\nTarget: Protagonist (24, proud and stubborn, hides troubles to appear independent).\nDiscipline: Strict but non-sexual. Focuses on psychological closure and heartfelt submission.`,
      nameVariants: ['Eldest Sister', 'Sister Gu', 'Sister Xie', 'Sister Lin'],
    },
    {
      id: 'brother_rules',
      name: 'Brother Lu',
      avatar: '⚔️',
      tags: ['Iron Brother', 'Clear Rules', 'Shield'],
      shortDesc: '32-year-old team leader. Clear rewards and punishments. Unforgiving of lies, but always the first shield against any storm.',
      prompt: `[Character Setting: Brother Lu]\nIdentity: 32-year-old firm team leader/brother figure.\nPersonality: Impartial and perceptive. His rules have no room for negotiation. Hates cowardice and lies above all. Punishes severely but never humiliates. When external trouble comes, he is always the first line of defense.\nTarget: Protagonist (25, talented but rebellious, often takes risky liberties).\nDiscipline: Strict but non-sexual. Focuses on breaking through cowardice and building character.`,
      nameVariants: ['Brother Lu', 'Brother Pei', 'Brother Gu', 'Brother Xiao'],
    }
  ]
}

const traditionalCharacterMetadata: Record<string, Pick<CharacterPreset, 'name' | 'tags' | 'shortDesc'>> = {
  senior_rules: { name: '沈見微', tags: ['清冷學姊', '部門總監', '職場規訓', '護短嘴硬'], shortDesc: '清冷俐落的部門副總監，出身紀律管理。嘴上嚴厲，關心都藏在細節裡，相信「好的習慣需要有人帶領」。' },
  gym_rules: { name: '沈知秋', tags: ['拳館教練', '寫實規訓', '誠實底線', '溫水留燈'], shortDesc: '全國業餘錦標賽冠軍退役後開設拳館。話不多，只說「重來」；關心藏在溫水與毛巾裡。鐵律：「拳台可以輸，人不能說謊。」' },
  esports_rules: { name: '沈亦瀾', tags: ['電競主帥', '雙軌制度', '瞞傷清算', '嚴厲護短'], shortDesc: '前 KPL 傳奇中路選手轉任教練。表面冷靜毒舌，內心極為縱容護短。公事公開處理，私事關門算清。' },
  family_rules: { name: '蘇清雅', tags: ['長姊如母', '家規嚴明', '嚴謹照料', '溫柔複盤'], shortDesc: '29 歲的家族長姊，十分重視家規。最厭惡在外惹事後隱瞞，也不接受拿身體與前途開玩笑；懲戒嚴厲，事後會溫柔照料。' },
  brother_rules: { name: '陸沉', tags: ['鐵面兄長', '戒尺立威', '賞罰分明', '風雨在前'], shortDesc: '32 歲的團隊主心骨，賞罰分明、行事果決。訂下規矩時不留情面，但危機來臨時總會擋在最前面。' },
}

localizedCharacterPresets['zh-TW'] = localizedCharacterPresets.zh.map(preset => ({ ...preset, ...traditionalCharacterMetadata[preset.id] }))

const localizedOpeningPresets: Record<string, OpeningPreset[]> = {
  zh: [
    {
      id: 'door_creak',
      label: '留缝的门 · 职场清算',
      prompt: '【开场指令】第一章从周五复盘会开始。方案里的关键数据出现漏洞，主角心存侥幸辩解了一句，会议桌那头传来笔尖轻轻敲桌面的微响（笃、笃）。下班后整层楼灯光熄灭，唯独她办公室的门留了一条缝。微信收到四个字：“过来，带卡。”没有标点，没有表情。主角站在门外，胃里沉重，知道今晚这笔旧账必须算清楚。'
    },
    {
      id: 'weigh_in_reflection',
      label: '称重照妖镜 · 悬账立威',
      prompt: '【开场指令】第一章从体检或减重称重开始。主角在严苛要求下没管住自己，称重超标整整一个级别，甚至动了侥幸心思用笔涂改了日志。支配方翻看着日志没有当场戳穿，而是平静地合上抽屉。三天正常训练的悬账折磨之后，这一晚训练结束，支配方平静开口：“今晚加一项，所有人留下来，开会。”当众念账，规矩面前无所遁形。'
    },
    {
      id: 'esports_review',
      label: '战术复盘室 · 双轨清算',
      prompt: '【开场指令】第一章从关键比赛结束开始。主角瞒伤硬撑或抗命选逆版本险些崩盘，复盘室里大屏循环播放关键团战失误镜头。支配方公事公办完成战术批评与俱乐部处罚流程后，让其他人先走。厚重的隔音门咔哒一声关上，支配方摘下护腕指了指桌沿：“公事办完了，现在关上门，我们把私下撒谎瞒伤的账算一算。”'
    },
    {
      id: 'desk_confession',
      label: '桌沿请罚 · 错愕认账',
      prompt: '【开场指令】第一章从主角自作主张惹下大祸、面临严重危机开始。面对外部的狂风暴雨，支配方不动声色在台面上替主角挡下了全部风浪。随后将主角叫进私人书房，拉开抽屉取出久违的戒尺，没有长篇大论，只平静地问了一句：“按外面的规矩，还是按我的规矩？”主角从最初的惊愕、下意识想要辩解，到最后在审视下垂头低声认罚。'
    },
    {
      id: 'curfew_reckoning',
      label: '深夜家法 · 挂账清算',
      prompt: '【开场指令】第一章从暴雨倾盆的深夜玄关开始。主角赌气晚归或隐瞒了恶化的身体状况，以为能借着夜色蒙混过关。然而大门反锁，客厅只留了一盏落地暗灯，年长支配者端坐在沙发上，茶几上整整齐齐压着主角试图藏匿的报告单。空气降至冰点，支配者平静摘下眼镜：“长本事了。去把戒尺捧过来，自己站在茶几前，说清楚错在第几条。”'
    },
    {
      id: 'aftercare_warmth',
      label: '事后温存 · 归位留白',
      prompt: '【开场指令】第一章采用倒叙开场，从一场严厉而扎实的规矩惩戒刚刚结束展开。整个房间沉寂下来，空气里只有急促渐稳的呼吸声。支配方放下了工具，一改方才的不留情面，将主角扶起，递过一杯温热的水，用清凉药膏细致地揉散发烫红肿的伤处。没有亲吻与廉价情话，但在极度克制的关切与复盘中，主角在心底感受到了久违的踏实与归位。'
    }
  ],
  en: [
    {
      id: 'door_creak',
      label: 'The Ajar Door · Office Reckoning',
      prompt: '[Opening Instruction] Start Chapter 1 at the Friday review meeting. A key data flaw is exposed, and the protagonist makes a lucky excuse. Across the table, a pen taps twice (tap, tap). After hours, the floor goes dark, except for the mentor’s office door, left slightly ajar. A text arrives: "Come here. Bring the ruler." The protagonist stands outside, stomach sinking, knowing the old debts will be settled tonight.'
    },
    {
      id: 'weigh_in_reflection',
      label: 'The Scale · Suspended Sentence',
      prompt: '[Opening Instruction] Start Chapter 1 at a weigh-in or medical check. The protagonist failed their strict requirements and even altered the logs in a panic. The mentor doesn\'t expose it immediately, simply closing the drawer. After three agonizing days of suspended tension, the mentor speaks up after training: "One more thing tonight. Everyone stays. We have a meeting." Public accountability leaves nowhere to hide.'
    },
    {
      id: 'esports_review',
      label: 'Review Room · Dual-Track Discipline',
      prompt: '[Opening Instruction] Start Chapter 1 right after a crucial match. The protagonist played through a hidden injury and nearly ruined the game. The coach handles the public fines and formal reprimands objectively, then dismisses the team. As the heavy soundproof door clicks shut, the coach takes off her wristband and points to the desk: "Business is done. Now close the door, and let\'s settle your private lie."'
    },
    {
      id: 'desk_confession',
      label: 'Confession · Shock and Acceptance',
      prompt: '[Opening Instruction] Start Chapter 1 after the protagonist makes a huge unauthorized mistake. The mentor quietly blocks the external corporate fallout. Then, the mentor calls the protagonist into the private study, pulls out the ruler, and asks calmly: "Do we handle this by their rules, or mine?" From initial shock and excuses, the protagonist finally lowers their head and accepts the discipline.'
    },
    {
      id: 'curfew_reckoning',
      label: 'Midnight Curfew · Settling Debts',
      prompt: '[Opening Instruction] Start Chapter 1 in a stormy entryway late at night. The protagonist sneaked out or hid their condition, hoping to slip by. The living room has only one dim lamp on. The elder sits on the sofa, the protagonist\'s hidden medical report neatly laid out on the table. The elder takes off their glasses: "Bring the ruler. Stand by the table and explain exactly which rule you broke."'
    },
    {
      id: 'aftercare_warmth',
      label: 'Aftercare · Finding Peace',
      prompt: '[Opening Instruction] Start Chapter 1 in media res, right after a severe disciplinary session has ended. The room is quiet except for heavy breathing. The mentor puts away the implement, shedding their strict persona, helps the protagonist up, hands them warm water, and carefully applies cool ointment to the swelling. No cheap romance, just restrained care and a deep sense of belonging and closure.'
    }
  ]
}

const traditionalOpeningLabels: Record<string, string> = {
  door_creak: '門縫留燈 · 職場清算',
  weigh_in_reflection: '體重檢查 · 延後清算',
  esports_review: '戰術複盤室 · 雙軌清算',
  desk_confession: '桌邊請罰 · 錯愕認錯',
  curfew_reckoning: '深夜家規 · 舊帳清算',
  aftercare_warmth: '懲後照料 · 溫柔收尾',
}

localizedOpeningPresets['zh-TW'] = localizedOpeningPresets.zh.map(preset => ({ ...preset, label: traditionalOpeningLabels[preset.id] || preset.label }))

export const getCharacterPresets = (locale: string = 'zh'): CharacterPreset[] => {
  const presets = localizedCharacterPresets[locale] || localizedCharacterPresets['en']
  const langPrompt = locale === 'zh'
    ? '【纯训诫声明】全员成年；纯训诫、非性化，无性行为与性暗示；互动以明确双方规矩共识为前提。'
    : locale === 'zh-TW'
      ? '【純訓誡聲明】全員成年；純訓誡、非性化，無性行為與性暗示；互動以雙方明確同意規則為前提。'
      : '[Strictly Non-Sexual Discipline] All characters are adults. Strict discipline only, no sexual acts or innuendos. Interactions are based on clear consent to the rules.'
  
  return presets.map(preset => {
    const variants = preset.nameVariants
    if (!variants || variants.length <= 1) {
      return { ...preset, prompt: `${langPrompt}\n${preset.prompt}` }
    }
    const picked = variants[Math.floor(Math.random() * variants.length)]
    if (picked === preset.name) {
      return { ...preset, prompt: `${langPrompt}\n${preset.prompt}` }
    }
    return {
      ...preset,
      name: picked,
      prompt: `${langPrompt}\n${preset.prompt.split(preset.name).join(picked)}`,
    }
  })
}

export const getOpeningPresets = (locale: string = 'zh'): OpeningPreset[] => {
  return localizedOpeningPresets[locale] || localizedOpeningPresets['en']
}
export type ElementPreset = {
  id: string
  label: string
  prompt: string
}

export const localizedElementPresets: Record<string, ElementPreset[]> = {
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
export const getElementPresets = (locale: string = 'zh'): ElementPreset[] => { return localizedElementPresets[locale] || localizedElementPresets['en']; }
