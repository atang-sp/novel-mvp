import { getLocalizedMessage } from './localized-message'

// Preset tags for Tag-based Wizard mode
export type TagOption = {
  id: string
  label: string
  prompt: string
}

export type TagCategory = {
  id: string
  label: string
  description?: string
  options: TagOption[]
  multiSelect?: boolean
}

// Prompt semantics remain unchanged; UI labels use the shared locale catalogs.
export const tagCategories: TagCategory[] = [
  {
    id: 'world',
    label: '世界观与权力背景',
    description: '选择故事发生的舞台',
    multiSelect: false,
    options: [
      { id: 'modern_corp', label: '现代职场', prompt: '现代都市背景。权力存在于上下级、部门主管与下属之间，有着严密的职场阶级。' },
      { id: 'modern_rich', label: '豪门世家', prompt: '现代豪门望族背景。保留着极其森严的家法、规矩和等级观念。' },
      { id: 'ancient', label: '古风宗族', prompt: '古代宗族或朝堂背景。礼教森严，家法如山，以下犯上是重罪。' },
      { id: 'cyberpunk', label: '赛博朋克', prompt: '高科技低生活的赛博朋克世界。权力绝对集中在财阀与长官手中，底层或下属命如草芥但又存在病态的依附。' },
      { id: 'military', label: '军营铁血', prompt: '军警或特殊部队背景。军法如山，绝对服从命令是唯一准则。' },
      { id: 'school', label: '校园纪律', prompt: '精英寄宿学校或军事化管理的学院背景。校规铁律、学长制与教官体系并行，违纪者将面对严厉的校纪惩戒。所有角色均为成年人。' },
      { id: 'wuxia', label: '武侠门派', prompt: '武侠江湖门派背景。师门规矩如铁，逆师欺祖乃大忌。掌门与长老掌生杀予夺之权，弟子犯戒须受门规处置。' },
      { id: 'xianxia', label: '修仙宗门', prompt: '修仙宗门背景。宗门戒律森严，修为越高责任越重。违反宗规者面临肉体惩罚与禁闭思过，严重者废除修为逐出师门。' },
      { id: 'fantasy', label: '异世界/奇幻', prompt: '架空异世界或西方奇幻背景。骑士团、魔法学院或贵族领地中存在严格的等级制度与体罚传统。' }
    ]
  },
  {
    id: 'punisher',
    label: '施罚者人设',
    description: '掌握规矩与主导权的一方（可多选）',
    multiSelect: true,
    options: [
      { id: 'cold', label: '冷酷禁欲', prompt: '施罚者极其冷酷，情绪极少外露，宛如没有感情的机器，只认规矩不认人。' },
      { id: 'gentle_control', label: '温柔掌控', prompt: '施罚者表面温柔耐心，实则掌控欲极强，喜欢用最轻柔的语气说出最残酷的惩罚。' },
      { id: 'strict_teacher', label: '痛心疾首', prompt: '施罚者带有师长属性，惩罚时带有强烈的“恨铁不成钢”的情绪，责罚极重但内心有牵挂。' },
      { id: 'volatile', label: '喜怒无常', prompt: '施罚者脾气难以捉摸，上一秒还在微笑，下一秒可能就会因为一个眼神而暴怒降罚。' },
      { id: 'soft_hard', label: '外柔内刚', prompt: '施罚者平日温和可亲、笑容满面，一旦触碰底线则判若两人，翻脸时的反差感令受罚者格外恐惧。' },
      { id: 'military_order', label: '军令如山', prompt: '施罚者带有军人或执法者背景，行事极度高效果断，命令不容置疑，惩罚如同执行军法般冷静而系统化。' }
    ]
  },
  {
    id: 'punished',
    label: '受罚者人设',
    description: '接受管教的一方（可多选）',
    multiSelect: true,
    options: [
      { id: 'stubborn', label: '骨子里的倔强', prompt: '受罚者宁折不弯，即便面对极度的痛苦和羞辱，也会死咬嘴唇尽量不肯求饶。' },
      { id: 'arrogant', label: '高傲自尊', prompt: '受罚者自尊心极强，最害怕的不是肉体疼痛，而是当众或在对方面前颜面尽失的难堪。' },
      { id: 'cowardly_but_loyal', label: '怯懦但有底线', prompt: '受罚者平时胆小怕事、习惯讨好，但为了守护某条底线敢于违抗命令，受罚时一边痛哭一边坚持。' },
      { id: 'rebellious', label: '桀骜不驯', prompt: '受罚者像一匹野马，时常主动挑衅规矩，非得被彻底打疼了、剥夺了尊严才会低头。' },
      { id: 'outwardly_obedient', label: '表面乖巧', prompt: '受罚者表面乖顺听话，暗地里小动作不断、阳奉阴违。一旦被识破伪装，之前装出的乖巧反而让惩罚更加严厉。' },
      { id: 'self_sacrifice', label: '自我牺牲型', prompt: '受罚者总是默默扛下一切，受了委屈不说、有伤不报、替人背锅。施罚者最恨这种自毁式的"懂事"，要用规矩逼其学会开口求助。' }
    ]
  },
  {
    id: 'conflict',
    label: '核心错因',
    description: '核心管教冲突与规矩来源（可多选）',
    multiSelect: true,
    options: [
      { id: 'betrayal', label: '欺瞒与背叛', prompt: '受罚者向对方撒了一个自以为天衣无缝的谎言，或隐瞒了重大事件，结果东窗事发。' },
      { id: 'disrespect', label: '态度不敬', prompt: '受罚者在语言或行为上严重顶撞了对方，挑战了上位者的绝对权威。' },
      { id: 'failure', label: '严重失职', prompt: '由于态度散漫或过度自信，受罚者导致了不可挽回的重大损失或任务失败。' },
      { id: 'protect_others', label: '为保他人犯规', prompt: '受罚者为了保护同伴或无辜者，故意违反了铁律，属于“明知故犯”。' },
      { id: 'unauthorized', label: '自作主张', prompt: '受罚者未经允许擅自做了重大决定，虽然出发点可能是好的，但严重越权、破坏了信任与规矩。' },
      { id: 'hiding_injury', label: '逞强瞒伤', prompt: '受罚者为了不让对方担心或不愿示弱，隐瞒了身体的伤痛或病情，结果在关键时刻暴露，让施罚者又心疼又愤怒。' }
    ]
  },
  {
    id: 'environment',
    label: '惩罚环境',
    description: '场景氛围（单选）',
    multiSelect: false,
    options: [
      { id: 'private_dark', label: '幽暗密室', prompt: '环境是密闭、隔音且幽暗的私室，气氛压抑死寂，只有呼吸声和刑具破空声。' },
      { id: 'solemn_hall', label: '庄严肃穆', prompt: '环境是祠堂、刑堂或宽大的书房，充满冰冷的仪式感，规矩大于一切。' },
      { id: 'semi_public', label: '半公开场合', prompt: '环境是随时可能来人的办公室或更衣室，受罚者随时处于“可能被外人看见”的极度恐慌中。' },
      { id: 'mirror_room', label: '满是镜子', prompt: '受罚者被迫面对镜子，清楚地看着自己难堪的姿态和生理反应。' },
      { id: 'outdoor', label: '户外荒野', prompt: '惩罚发生在无人的户外——荒野、林间空地或废弃的建筑外。开阔的空间让受罚者无处躲藏，自然环境的风声与冷意加剧了暴露感。' },
      { id: 'vehicle', label: '车内密闭空间', prompt: '惩罚发生在车内或其他极为狭小的密闭空间。逼仄的距离让羞耻感无限放大，连呼吸声都清晰可闻。' }
    ]
  },
  {
    id: 'shame',
    label: '羞耻感侧重',
    description: '选择强化心理张力与羞耻感的重点（可多选）',
    multiSelect: true,
    options: [
      { id: 'naked', label: '身体直白暴露', prompt: '要求极其详尽地描写脱去衣物的过程，绝不使用委婉词汇，必须直白写出光着身子受罚的屈辱，受罚者必须自己动手暴露。' },
      { id: 'verbal_shame', label: '言语摧毁', prompt: '施罚者在身体责罚的同时，用切中要害的话语剖开受罚者的掩饰与自尊，逼其正视并亲口道出真实的过错、愧疚与难堪，紧扣当下情境与心理，绝不套用流水线话术或机械报数模板。' },
      { id: 'waiting', label: '晾晒与等待', prompt: '不急于动手，而是让受罚者保持屈辱的姿势长时间等待，描写空气的触感和未知的恐慌。' },
      { id: 'forced_apology', label: '低头认错', prompt: '受罚者在极大压力下被迫剖白心虚与真实过错、向施罚者低头认错，认错与剖白必须贴合当下具体事由与人物心理，绝不套用流水线话术或机械报数模板。' },
      { id: 'group_witness', label: '多人在场围观', prompt: '惩罚时有多名旁观者（如其他下属、同门师兄弟、同事）在场围观。受罚者在众目睽睽之下被剥去体面，羞耻感达到极致。' }
    ]
  },
  {
    id: 'relationship',
    label: '关系类型',
    description: '管教双方的核心关系定位（单选）',
    multiSelect: false,
    options: [
      { id: 'rel_sibling', label: '家庭：兄长管教', prompt: '关系设定为成年兄长与成年弟弟/妹妹之间基于家庭责任与家法的严肃管教关系。' },
      { id: 'rel_parent_adult', label: '家庭：父母管教成年子女', prompt: '关系设定为父母与已成年子女之间因底线或家族责任维持的家法管教关系（所有角色均为明确成年人）。' },
      { id: 'rel_spouse', label: '家庭：夫妻/伴侣规训', prompt: '关系设定为合法夫妻或长期伴侣之间基于互相承诺与生活规约的合意管教关系。' },
      { id: 'rel_mentor', label: '师徒传承', prompt: '关系设定为师父/导师与成年徒弟之间严厉却有深层托付的师门管教关系。' },
      { id: 'rel_contract', label: '契约伴侣', prompt: '关系设定为签订了明确书面规约与奖惩条款的成年契约搭档/伴侣关系。' },
      { id: 'rel_master_servant', label: '主仆/从属契约', prompt: '关系设定为旧式世家或契约体系下主位与成年侍从之间等级分明但讲求规矩与照料的管教关系。' }
    ]
  },
  {
    id: 'implement',
    label: '常用刑具',
    description: '全书主要采用的责罚工具（可多选）',
    multiSelect: true,
    options: [
      { id: 'imp_cane', label: '藤条', prompt: '主要刑具为藤条，抽击清脆凌厉、易留棱痕，压迫感极强。' },
      { id: 'imp_ruler', label: '木尺/戒尺', prompt: '主要刑具为厚重木尺或戒尺，讲求仪式感与规矩分量，落肉沉痛。' },
      { id: 'imp_paddle', label: '木板/拍子', prompt: '主要刑具为宽面木板或皮革拍子，打击面积大、震痛与炙热感强烈。' },
      { id: 'imp_belt', label: '皮带', prompt: '主要刑具为皮带，沉闷厚重、带有生活气息与突发威慑感。' },
      { id: 'imp_hand', label: '徒手掌掴', prompt: '以徒手直接责打光屁股为主，近身贴合感与羞耻感极强。' },
      { id: 'imp_switch', label: '细枝/马鞭', prompt: '使用细韧竹枝或马鞭等细长刑具，落点刁钻火辣。' }
    ]
  },
  {
    id: 'intensity',
    label: '惩罚强度',
    description: '全书体罚与伤情基调（单选）',
    multiSelect: false,
    options: [
      { id: 'int_light', label: '克制偏轻（红热立威）', prompt: '整体惩罚强度克制偏轻，重在脱裤羞耻、立规警示与心理破防，伤情通常当日或次日消退。' },
      { id: 'int_medium', label: '中等严格（明显红肿淤青）', prompt: '整体惩罚强度中等严格，会留下跨章可见的红肿或青紫伤痕，影响后续行动与坐姿。' },
      { id: 'int_heavy', label: '重罚高压（深重伤痕与长期恢复）', prompt: '整体惩罚强度极重，往往伴随严重肿痛甚至破皮见血，需要数章护理恢复并直接牵制后续剧情。' }
    ]
  },
  {
    id: 'aftercare',
    label: '事后安抚比重',
    description: '惩后照料与温情修复篇幅（单选）',
    multiSelect: false,
    options: [
      { id: 'care_minimal', label: '冷硬收束（极少安抚）', prompt: '惩后极少温情安抚，受罚者需自行整理衣物、承担余痛或独自领悟规矩。' },
      { id: 'care_moderate', label: '克制照料（上药定规）', prompt: '惩后给予克制但实际的照料（如递药、盖毯或简短交代），点到为止但暗含关切。' },
      { id: 'care_deep', label: '厚重温存（细致安抚与修复）', prompt: '惩后留出充足篇幅描写涂药、抱持安抚、情绪释放与关系重建，形成先严后暖的张力闭环。' }
    ]
  }
]

const localizedOptionPrompts: Record<string, Record<string, string>> = {
  en: {
    modern_corp: 'Modern urban setting. Power exists between superiors and subordinates with strict corporate hierarchy.',
    modern_rich: 'Modern wealthy dynasty. Extremely strict family rules, etiquette, and rigid hierarchy are preserved.',
    ancient: 'Historical clan or imperial court setting. Confucian rites are severe, family law is ironclad, and defying authority is a grave offense.',
    cyberpunk: 'High-tech low-life cyberpunk world. Absolute power is concentrated in the hands of corporate moguls and officers.',
    military: 'Military or special forces setting. Military law is absolute; unconditional obedience is the only rule.',
    school: 'Elite boarding school or military academy setting. School rules are ironclad, with a seniority system and discipline officers. All characters are adults.',
    wuxia: 'Wuxia martial arts sect setting. Sect rules are iron; betraying the master is the greatest taboo. Elders hold absolute power over disciples.',
    xianxia: 'Xianxia cultivation sect setting. Sect laws are strict; the higher the cultivation, the heavier the responsibility. Violators face physical punishment and seclusion.',
    fantasy: 'Alternate world or Western fantasy setting. Knight orders, magic academies, or noble territories with strict hierarchies and corporal punishment traditions.',
    cold: 'The disciplinarian is extremely cold and emotionless, like a machine that only recognizes rules, not people.',
    gentle_control: 'The disciplinarian appears gentle and patient, but is intensely controlling, delivering the harshest punishments in the softest voice.',
    strict_teacher: 'The disciplinarian has a mentor quality, punishing with deep disappointment and the emotion of "iron sharpens iron."',
    volatile: 'The disciplinarian has unpredictable moods — smiling one moment, erupting in fury the next over the slightest provocation.',
    soft_hard: 'The disciplinarian is warm and approachable normally, but becomes a completely different person once a bottom line is crossed. The contrast makes the punishment terrifying.',
    military_order: 'The disciplinarian has a military or law enforcement background, executing punishment with cold, systematic efficiency. Orders are never questioned.',
    stubborn: 'The recipient is unyielding — even facing extreme pain and humiliation, they bite their lip and refuse to beg.',
    arrogant: 'The recipient has extreme pride; what they fear most is not physical pain but the unbearable loss of face.',
    cowardly_but_loyal: 'The recipient is usually timid, but will defy orders to protect a core principle, crying throughout yet refusing to give in.',
    rebellious: 'The recipient is like a wild horse, constantly provoking the rules, only bowing their head after being thoroughly broken.',
    outwardly_obedient: 'The recipient appears compliant on the surface but secretly disobeys. Once the facade is exposed, the punishment becomes even harsher.',
    self_sacrifice: 'The recipient silently endures everything — hiding injuries, swallowing grievances, taking blame for others. The disciplinarian despises this self-destructive "maturity."',
    betrayal: 'The recipient told a lie they thought was perfect, or concealed a major event, only for the truth to come crashing out.',
    disrespect: 'The recipient severely talked back or defied the authority figure, challenging their absolute power.',
    failure: 'Due to carelessness or overconfidence, the recipient caused an irreversible major loss or mission failure.',
    protect_others: 'The recipient deliberately broke an ironclad rule to protect a companion or innocent person — a knowing violation.',
    unauthorized: 'The recipient made a major decision without permission. The intentions may have been good, but it was a serious breach of trust and rules.',
    hiding_injury: 'The recipient hid pain or illness to avoid appearing weak, only for it to be exposed at a critical moment, leaving the disciplinarian both heartbroken and furious.',
    private_dark: 'A sealed, soundproofed, dim private room. The atmosphere is oppressively silent — only breathing and the sound of the implement cutting through air.',
    solemn_hall: 'An ancestral hall, punishment chamber, or large study filled with cold ritual formality. Rules above all.',
    semi_public: 'A semi-public space like an office or locker room where someone could walk in at any moment, keeping the recipient in constant panic.',
    mirror_room: 'The recipient is forced to face a mirror, watching their own humiliating posture and physical reactions clearly.',
    outdoor: 'The punishment takes place outdoors in the wilderness — an open clearing, forest edge, or abandoned structure. The open space leaves nowhere to hide.',
    vehicle: 'The punishment takes place inside a car or other extremely confined space. The claustrophobic proximity amplifies every sound and sensation.',
    naked: 'Extremely detailed description of disrobing. No euphemisms allowed. The humiliation of being bare must be written in the most direct colloquial terms.',
    verbal_shame: 'While physically punishing, the disciplinarian uses pointed, cutting words to strip away excuses and pride, forcing the recipient to confront and articulate their genuine fault and humiliation in context without formulaic checklists or mechanical counting.',
    waiting: 'No rush to begin. The recipient is made to hold a humiliating position for a long time, feeling the air on exposed skin and the terror of the unknown.',
    forced_apology: 'Under heavy pressure, the recipient is forced to confront their specific fault and genuinely apologize, grounded in the moment and psychology rather than formulaic checklists or mechanical counting.',
    group_witness: 'Multiple bystanders (other subordinates, sect brothers, colleagues) are present to watch. The recipient is stripped of dignity under all their eyes.',
    rel_sibling: 'Adult sibling dynamic grounded in family duty and household rules.',
    rel_parent_adult: 'Parent and adult child maintaining strict household discipline and family obligations (all characters are explicitly adults).',
    rel_spouse: 'Married or long-term adult partners bound by mutual agreements and household rules.',
    rel_mentor: 'Strict master-apprentice mentorship combining exacting standards with deep responsibility.',
    rel_contract: 'Consenting adult contractual partners operating under explicit written rules and consequences.',
    rel_master_servant: 'Hierarchical master-retainer household dynamic governed by strict etiquette, accountability, and care.',
    imp_cane: 'Primary implement: cane — sharp, biting strikes leaving clear welts.',
    imp_ruler: 'Primary implement: wooden ruler/paddle — formal, heavy authority and deep sting.',
    imp_paddle: 'Primary implement: wide wooden or leather paddle — broad impact and intense heat.',
    imp_belt: 'Primary implement: leather belt — heavy, immediate domestic/strict authority.',
    imp_hand: 'Primary implement: bare hand — close-quarters shame and stinging heat.',
    imp_switch: 'Primary implement: slender switch/crop — focused, fiery sting.',
    int_light: 'Light, restrained intensity: emphasizes exposure shame and deterrence; marks fade quickly.',
    int_medium: 'Medium strict intensity: leaves clear swelling/bruising carrying into subsequent chapters.',
    int_heavy: 'Heavy intensity: severe soreness/welts requiring multi-chapter recovery and affecting posture.',
    care_minimal: 'Minimal aftercare: cold, clipped closure where the subject tends to themselves.',
    care_moderate: 'Moderate aftercare: restrained practical care (salve, quiet instruction) without sentimentality.',
    care_deep: 'Deep aftercare: generous space for tending injuries, emotional release, and trust repair.',
  },
  ja: {
    modern_corp: '現代都市の背景。権力は上司と部下の間に厳密な職場階級として存在する。',
    modern_rich: '現代の名門一族の背景。極めて厳格な家法、しきたり、階級意識が保持されている。',
    ancient: '古代の宗族または朝廷の背景。礼教は厳格、家法は絶対、目上に逆らうことは重罪。',
    cyberpunk: 'ハイテク・ローライフのサイバーパンク世界。権力は財閥と上官の手に絶対的に集中している。',
    military: '軍警または特殊部隊の背景。軍法は絶対、命令への無条件服従が唯一の掟。',
    school: 'エリート寄宿学校や軍事式教育の学園背景。校則は鉄の掟、先輩制と教官制度が並行。全キャラクターは成人。',
    wuxia: '武侠門派の背景。師門の掟は鉄のごとく、師に逆らうことは最大の禁忌。掌門と長老が弟子の処分を決める。',
    xianxia: '修仙宗門の背景。宗門の戒律は厳格で、修為が高いほど責任も重い。違反者は肉体的罰と禁閉思過に処される。',
    fantasy: '異世界またはファンタジー背景。騎士団、魔法学院、貴族領地に厳格な階級制度と体罰の伝統が存在する。',
    cold: '施罰者は極めて冷酷で感情をほとんど見せず、規則のみを認める機械のような存在。',
    gentle_control: '施罰者は表面上温和で忍耐強いが、支配欲が極めて強く、最も穏やかな声で最も残酷な罰を言い渡す。',
    strict_teacher: '施罰者には師の属性があり、「鉄は熱いうちに打て」という激しい感情を込めて罰する。',
    volatile: '施罰者の気分は予測不能。一瞬前まで微笑んでいたのに、次の瞬間には些細なことで激怒して罰を下す。',
    soft_hard: '施罰者は普段温和で笑顔が絶えないが、一線を越えると別人のように変貌する。そのギャップが恐怖を倍増させる。',
    military_order: '施罰者は軍人または法執行者の背景を持ち、冷静かつ体系的に罰を執行する。命令に疑問の余地はない。',
    stubborn: '受罰者は不屈で、極度の痛みや屈辱に直面しても唇を噛みしめ、懇願を拒む。',
    arrogant: '受罰者は極めてプライドが高く、最も恐れるのは肉体的苦痛ではなく、面目を失う屈辱。',
    cowardly_but_loyal: '受罰者は普段臆病だが、ある一線を守るために命令に逆らう勇気を持ち、泣きながらも譲らない。',
    rebellious: '受罰者は野生の馬のように規則に挑み続け、徹底的に打ちのめされて初めて頭を垂れる。',
    outwardly_obedient: '受罰者は表面上従順だが、裏では密かに反抗している。仮面が剥がれると罰はさらに厳しくなる。',
    self_sacrifice: '受罰者は黙ってすべてを背負い、怪我を隠し、他人の罪をかぶる。施罰者はこの自己破壊的な「分別」を最も嫌う。',
    betrayal: '受罰者は完璧だと思った嘘をついたか、重大な出来事を隠蔽したが、ついに露見した。',
    disrespect: '受罰者が言葉や行動で上位者に激しく反抗し、絶対的な権威に挑戦した。',
    failure: '態度の緩みや過信により、受罰者は取り返しのつかない重大な損失や任務失敗を引き起こした。',
    protect_others: '受罰者は仲間や無辜の者を守るために鉄の掟を故意に破った——確信犯。',
    unauthorized: '受罰者が無断で重大な決定を下した。動機は善意かもしれないが、深刻な越権行為であり信頼と規律を損なった。',
    hiding_injury: '受罰者は弱みを見せまいと痛みや病状を隠し、決定的な瞬間に露見して施罰者を心痛と怒りで引き裂いた。',
    private_dark: '密閉された防音の薄暗い私室。雰囲気は息が詰まるほど静寂で、呼吸音と刑具が空を切る音だけが響く。',
    solemn_hall: '祠堂、刑堂、または広い書斎。冷たい儀式的な厳粛さに満ち、規則がすべてに優先する。',
    semi_public: 'オフィスや更衣室のような半公共空間。いつ誰が入ってくるかわからない緊張感が常にある。',
    mirror_room: '受罰者は鏡に向かわされ、自分の屈辱的な姿勢と生理的反応をはっきりと見せられる。',
    outdoor: '罰は人のいない屋外——荒野、林間の空き地、廃墟の外で行われる。開放的な空間は隠れ場所を与えない。',
    vehicle: '罰は車内や極めて狭い密閉空間で行われる。圧迫的な近さがあらゆる音と感覚を増幅させる。',
    naked: '衣服を脱ぐ過程を極めて詳細に描写する。婉曲表現は禁止。裸で罰を受ける屈辱を最も直接的な口語で書くこと。',
    verbal_shame: '身体的な罰と同時に、施罰者は核心を突く言葉で受罰者の言い訳と自尊心を打ち砕き、その場の具体的な状況と心理に即して本当の過ちと恥を口に出させること（テンプレート的な問答や機械的な回数カウントは避けること）。',
    waiting: '急がない。受罰者は屈辱的な姿勢を長時間保たされ、露出した肌に当たる空気と未知の恐怖を感じる。',
    forced_apology: '重い圧力の下で、受罰者はその場の具体的な状況と心理に即して本当の本心や過ちを告白し謝罪させられること。テンプレート的な問答や機械的な回数カウントは避けること。',
    group_witness: '複数の傍観者（他の部下、同門の兄弟、同僚）が見守る中で罰が行われる。衆目の下で体面を剥がれる極限の羞恥。',
    rel_sibling: '成人した兄と弟／妹の間の、家族の責任と家法に基づく厳格な指導関係。',
    rel_parent_adult: '親と成人の子の間で、家法と責任を守るために維持される規律関係（登場人物は全員明確な成人）。',
    rel_spouse: '合意と約束に基づく夫婦・パートナー間の規律関係。',
    rel_mentor: '師匠と成人の弟子の間の、厳しさと深い信頼が交錯する師弟関係。',
    rel_contract: '明確な契約条項と罰則を結んだ成人パートナー同士の合意規律関係。',
    rel_master_servant: '厳格な礼法と庇護責任に基づく主従・契約関係。',
    imp_cane: '主な道具：藤の鞭（鋭い音と明確な痕を残す）。',
    imp_ruler: '主な道具：木尺・戒尺（格式と重みのある痛み）。',
    imp_paddle: '主な道具：木板・パドル（広い面での強い衝撃と熱感）。',
    imp_belt: '主な道具：革ベルト（重く威圧感のある打撃）。',
    imp_hand: '主な道具：素手（至近距離での羞恥と熱さ）。',
    imp_switch: '主な道具：細鞭（鋭くピンポイントな痛み）。',
    int_light: '軽め・抑制的：露出の羞恥と戒めを重視し、痕は早期に引く。',
    int_medium: '中程度・厳格：次章にも残る腫れや青あざを残す。',
    int_heavy: '重罰・高圧：数章にわたる手当てと回復を要する重い負傷を伴う。',
    care_minimal: '事後ケア少なめ：冷たく引き締めた余韻で締めくくる。',
    care_moderate: '節度あるケア：薬を渡すなど現実的で抑制された気遣い。',
    care_deep: '手厚いケア：手当てと慰め・信頼修復に十分な余白を取る。',
  },
}

const localizedBuildStrings: Record<string, { declaration: string; intro: string; titleLabel: string; notesLabel: string; closing: string; opening: string; customLabel: string }> = {
  zh: {
    declaration: '【纯训诫声明】成年人合意前提，无性行为或性暗示。涉及身体暴露或惩戒时，必须使用直白写实的日常白话，过程详尽、因果扎实，拒绝生硬委婉词与套路化流水线剧情。',
    intro: '以下为本书所选标签组合确立的核心设定与题材基调：',
    titleLabel: '小说标题（参考）',
    notesLabel: '用户额外要求',
    closing: '全书连载期间均应保持以上核心设定与文风基调；具体每章情节走向以当前章作者指令与剧情发展为准。',
    opening: '请结合以上核心设定直接展开第 1 章的开场情节与对话，不要输出标签分析或多余寒暄。',
    customLabel: '自定义补充',
  },
  'zh-TW': {
    declaration: '【純訓誡聲明】成年人合意前提，無性行為或性暗示。涉及身體暴露或懲戒時，必須使用直白寫實的日常白話，過程詳盡、因果紮實，拒絕生硬委婉詞與套路化流水線劇情。',
    intro: '以下為本書所選標籤組合確立的核心設定與題材基調：',
    titleLabel: '小說標題（參考）',
    notesLabel: '使用者額外要求',
    closing: '全書連載期間均應保持以上核心設定與文風基調；具體每章情節走向以當前章作者指令與劇情發展為準。',
    opening: '請結合以上核心設定直接展開第 1 章的開場情節與對話，不要輸出標籤分析或多餘寒暄。',
    customLabel: '自訂補充',
  },
  en: {
    declaration: '[Strictly Non-Sexual Discipline] Consenting adults only, zero sexual behavior or innuendo. When depicting bodily exposure or discipline, write directly in plain vernacular with thorough physical and psychological realism — no stiff euphemisms, no formulaic plots.',
    intro: 'Core premise, relationship dynamic, and tone established from the selected tags:',
    titleLabel: 'Novel title (reference)',
    notesLabel: 'Additional user requirements',
    closing: 'Maintain this premise and tone across the series, while letting each chapter follow the author’s active chapter instructions and plot progression.',
    opening: 'Open Chapter 1 directly with concrete action and dialogue grounded in the premise above. Do not output tag analysis or preamble.',
    customLabel: 'Custom addition',
  },
  ja: {
    declaration: '【純粋なお仕置き宣言】成人同士の合意前提、性的行為や性的暗示は一切なし。露出や体罰を描く際は直截な口語で過程を詳細かつ因果明確に描き、堅苦しい婉曲表現やテンプレ展開を拒否すること。',
    intro: '選択されたタグの組み合わせに基づく作品の中核設定とトーン：',
    titleLabel: '小説タイトル（参考）',
    notesLabel: 'ユーザーの追加要求',
    closing: '連載全体を通じて上記の設定と作風を維持しつつ、各章の具体的な展開は作者の最新指示と物語の進行を優先してください。',
    opening: '上記の中核設定に基づき、第1章のオープニングの展開と会話を直接描き始めてください。タグ分析や前置きは出力しないでください。',
    customLabel: 'カスタム補足',
  },
}

export function tagStoryOpening(locale: string = 'zh'): string {
  const baseLocale = locale === 'zh-TW' ? 'zh' : locale
  const strings = localizedBuildStrings[locale] || localizedBuildStrings[baseLocale] || localizedBuildStrings['zh']
  return strings.opening
}

export function buildTagStoryPrompt(selectedIds: string[], bookTitle: string, notes: string, locale: string = 'zh', customTexts: Record<string, string> = {}): string {
  const baseLocale = locale === 'zh-TW' ? 'zh' : locale
  const strings = localizedBuildStrings[locale] || localizedBuildStrings[baseLocale] || localizedBuildStrings['zh']
  const optionPrompts = localizedOptionPrompts[locale] || localizedOptionPrompts[baseLocale]

  const t = (key: string) => getLocalizedMessage(locale, 'TagWizard', key)

  const promptParts = [strings.declaration, strings.intro]

  tagCategories.forEach(category => {
    const selectedOptions = category.options.filter(opt => selectedIds.includes(opt.id))
    const customText = customTexts[category.id]?.trim()
    if (selectedOptions.length > 0 || customText) {
      promptParts.push(`\n[${t('category_' + category.id)}]:`)
      selectedOptions.forEach(opt => {
        const localizedPrompt = optionPrompts?.[opt.id] || opt.prompt
        promptParts.push(`- ${localizedPrompt}`)
      })
      if (customText) {
        promptParts.push(`- [${strings.customLabel}] ${customText}`)
      }
    }
  })

  if (bookTitle) {
    promptParts.push(`\n${strings.titleLabel}：${bookTitle}`)
  }

  if (notes) {
    promptParts.push(`\n${strings.notesLabel}：${notes}`)
  }

  promptParts.push(`\n${strings.closing}`)

  return promptParts.join('\n')
}

export function getTagCategories(locale = 'zh'): TagCategory[] {
  const t = (key: string) => getLocalizedMessage(locale, 'TagWizard', key)
  return tagCategories.map(category => ({ ...category, label: t('category_' + category.id), description: t(category.multiSelect ? 'multi' : 'single'), options: category.options.map(option => ({ ...option, label: t('option_' + option.id) })) }))
}

// --- Quick-start simplified tags for one-sentence story creation ---

export type QuickStartTag = {
  id: string
  label: string
  group: 'atmosphere' | 'tone'
  prompt: string
}

const quickStartTags: QuickStartTag[] = [
  { id: 'qs_modern', label: '现代都市', group: 'atmosphere', prompt: '现代都市背景。' },
  { id: 'qs_ancient', label: '古风', group: 'atmosphere', prompt: '古代背景，礼教森严。' },
  { id: 'qs_wuxia', label: '武侠', group: 'atmosphere', prompt: '武侠江湖门派背景。' },
  { id: 'qs_xianxia', label: '修仙', group: 'atmosphere', prompt: '修仙宗门背景。' },
  { id: 'qs_fantasy', label: '奇幻', group: 'atmosphere', prompt: '架空异世界或西方奇幻背景。' },
  { id: 'qs_military', label: '军营', group: 'atmosphere', prompt: '军警或特殊部队背景。' },
  { id: 'qs_school', label: '校园', group: 'atmosphere', prompt: '精英学院背景。所有角色均为成年人。' },
  { id: 'qs_gentle', label: '温柔克制', group: 'tone', prompt: '整体氛围温柔克制，重视情感细节和心理描写。' },
  { id: 'qs_strict', label: '严厉', group: 'tone', prompt: '整体氛围严厉压迫，强调规矩和权威。' },
  { id: 'qs_angst_comfort', label: '先虐后甜', group: 'tone', prompt: '先经历痛苦和冲突，后有温情安抚和关系修复。' },
  { id: 'qs_slow_burn', label: '慢热铺垫', group: 'tone', prompt: '节奏缓慢细腻，注重情感积累和铺垫。' },
  { id: 'qs_intense', label: '直接激烈', group: 'tone', prompt: '直接切入核心冲突，节奏紧凑激烈。' },
]

const quickStartTagsLocalized: Record<string, Partial<Record<string, string>>> = {
  en: {
    qs_modern: 'Modern Urban', qs_ancient: 'Historical', qs_wuxia: 'Wuxia',
    qs_xianxia: 'Xianxia', qs_fantasy: 'Fantasy', qs_military: 'Military',
    qs_school: 'Academy', qs_gentle: 'Gentle', qs_strict: 'Strict',
    qs_angst_comfort: 'Angst to Comfort', qs_slow_burn: 'Slow Burn', qs_intense: 'Intense',
  },
  'zh-TW': {
    qs_modern: '現代都市', qs_ancient: '古風', qs_wuxia: '武俠',
    qs_xianxia: '修仙', qs_fantasy: '奇幻', qs_military: '軍營',
    qs_school: '校園', qs_gentle: '溫柔克制', qs_strict: '嚴厲',
    qs_angst_comfort: '先虐後甜', qs_slow_burn: '慢熱鋪墊', qs_intense: '直接激烈',
  },
  ja: {
    qs_modern: '現代都市', qs_ancient: '古風', qs_wuxia: '武侠',
    qs_xianxia: '仙侠', qs_fantasy: 'ファンタジー', qs_military: '軍営',
    qs_school: '学園', qs_gentle: '穏やか', qs_strict: '厳格',
    qs_angst_comfort: '苦→甘', qs_slow_burn: 'スローバーン', qs_intense: '激烈',
  },
}

const japaneseQuickPrompts: Record<string, string> = {
  qs_modern: '現代の都市を舞台にする。',
  qs_ancient: '礼儀や身分を重んじる昔の社会を舞台にする。',
  qs_wuxia: '武術の流派が競い合う武侠の世界を描く。',
  qs_xianxia: '仙人を目指して修行する門派を舞台にする。',
  qs_fantasy: '架空の異世界や西洋風のファンタジー世界を描く。',
  qs_military: '軍隊、警察、特殊部隊を舞台にする。',
  qs_school: '名門校を舞台にし、登場人物は全員成人とする。',
  qs_gentle: '穏やかで抑制の利いた語り口で、心の機微を丁寧に描く。',
  qs_strict: '規律と権威を重んじる厳しい雰囲気を描く。',
  qs_angst_comfort: '苦しみや対立を経て、いたわりと関係の修復へ進む。',
  qs_slow_burn: 'ゆっくりと伏線を張り、感情の変化を積み重ねる。',
  qs_intense: '対立の核心から始め、緊迫感のあるテンポで進める。',
}

export function getQuickStartTags(locale = 'zh'): QuickStartTag[] {
  const labels = quickStartTagsLocalized[locale]
  if (!labels) return quickStartTags
  return quickStartTags.map(tag => ({ ...tag, label: labels[tag.id] || tag.label, prompt: locale === 'ja' ? japaneseQuickPrompts[tag.id] : tag.prompt }))
}

export function buildQuickStartPrompt(premise: string, tagIds: string[], locale: string = 'zh'): string {
  const baseLocale = locale === 'zh-TW' ? 'zh' : locale
  const strings = localizedBuildStrings[locale] || localizedBuildStrings[baseLocale] || localizedBuildStrings['zh']
  const selectedTags = getQuickStartTags(locale).filter(t => tagIds.includes(t.id))

  const parts = [strings.declaration]
  if (selectedTags.length > 0) {
    parts.push(selectedTags.map(t => t.prompt).join(' '))
  }
  parts.push('')
  parts.push(premise)
  parts.push('')
  parts.push(strings.closing)
  return parts.join('\n')
}
