// We export types and localized dictionaries

export type NameSet = {
  first: string
  second: string
  names: string
}

export type PairingPreset = {
  id: string
  label: string
  first: string
  second: string
  names: string
  namePool: NameSet[]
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
      namePool: [
        { first: '沈见微', second: '周迟', names: '沈见微与周迟' },
        { first: '顾念卿', second: '林知远', names: '顾念卿与林知远' },
        { first: '谢清宁', second: '陈时序', names: '谢清宁与陈时序' },
        { first: '裴霜意', second: '叶长安', names: '裴霜意与叶长安' },
      ],
    },
    {
      id: 'M/F',
      label: '威严先生 · 倔强任性姑娘 (M/F)',
      first: '周砚，男性，32 岁。沉稳克制、做事极有分寸与界限的年长者。眼神深邃，手稳心定，不怒自威，定下的规矩绝无转圜余地。',
      second: '苏念，女性，24 岁。聪慧敏锐却任性冲动，习惯逞强嘴硬，不撞南墙不回头。每次做错事被抓现行，又怕又忍不住委屈。',
      names: '周砚与苏念',
      namePool: [
        { first: '周砚', second: '苏念', names: '周砚与苏念' },
        { first: '陆骋', second: '温晚吟', names: '陆骋与温晚吟' },
        { first: '傅衍之', second: '秦洛', names: '傅衍之与秦洛' },
        { first: '霍行舟', second: '宋晴', names: '霍行舟与宋晴' },
      ],
    },
    {
      id: 'M/M',
      label: '铁面师兄/长官 · 桀骜不驯师弟 (M/M)',
      first: '陆沉，男性，30 岁。铁面无私的团队主心骨，赏罚分明，行事果决狠辣。立规矩不留情面，但任何危机都会挡在最前面。',
      second: '江言，男性，25 岁。锋芒毕露的刺头新秀，好胜心极强，易冲动冒险犯禁。唯有面对陆沉的戒尺与审视时，傲骨才会低头。',
      names: '陆沉与江言',
      namePool: [
        { first: '陆沉', second: '江言', names: '陆沉与江言' },
        { first: '裴霄', second: '谢临风', names: '裴霄与谢临风' },
        { first: '顾泽', second: '韩岁安', names: '顾泽与韩岁安' },
        { first: '萧衍', second: '秦暮', names: '萧衍与秦暮' },
      ],
    },
    {
      id: 'F/F',
      label: '冷厉主教练 · 隐忍倔强队长 (F/F)',
      first: '洛青，女性，31 岁。铁血无情的主教练，战术大师。私下极其护短，关起门来拿皮带教规矩绝不手软，惩后温热毛巾伺候。',
      second: '林逾静，女性，23 岁。极富天赋的队长，责任心极重，哪怕伤病加剧也咬牙硬撑。不怕千军万马，只怕教练更衣室里那句“去脱裤子”。',
      names: '洛青与林逾静',
      namePool: [
        { first: '洛青', second: '林逾静', names: '洛青与林逾静' },
        { first: '顾冷霜', second: '宋知微', names: '顾冷霜与宋知微' },
        { first: '裴清夜', second: '温晓棠', names: '裴清夜与温晓棠' },
        { first: '谢长歌', second: '叶眠', names: '谢长歌与叶眠' },
      ],
    }
  ],
  'zh-TW': [
    {
      id: 'F/M',
      label: '女性主管／學姊 · 犯錯後隱瞞的學弟 (F/M)',
      first: '沈見微，女性，28 岁。清冷干練的部門總監，外表瘦削却極有威嚴，管纪律出身。凶是嘴硬，心疼全藏在細節里，相信“規矩是护人的铠甲”。',
      second: '周迟，男性，27 岁。工作能力強但爱報喜不報忧，遇到难處總想自己瞞著扛。看似天不怕地不怕，唯独怕學姐沉下脸叫全名。',
      names: '沈見微與周迟',
      namePool: [
        { first: '沈見微', second: '周迟', names: '沈見微與周迟' },
        { first: '顧念卿', second: '林知遠', names: '顧念卿與林知遠' },
        { first: '謝清寧', second: '陳時序', names: '謝清寧與陳時序' },
        { first: '裴霜意', second: '葉長安', names: '裴霜意與葉長安' },
      ],
    },
    {
      id: 'M/F',
      label: '威嚴先生 · 倔強任性的女孩 (M/F)',
      first: '周砚，男性，32 岁。沉稳克制、做事極有分寸與界限的年長者。眼神深邃，手稳心定，不怒自威，定下的規矩绝無转圜余地。',
      second: '苏念，女性，24 岁。聪慧敏锐却任性冲動，习惯逞強嘴硬，不撞南墙不回头。每次做錯事被抓現行，又怕又忍不住委屈。',
      names: '周砚與苏念',
      namePool: [
        { first: '周砚', second: '苏念', names: '周硯與蘇念' },
        { first: '陸騁', second: '溫晚吟', names: '陸騁與溫晚吟' },
        { first: '傅衍之', second: '秦洛', names: '傅衍之與秦洛' },
        { first: '霍行舟', second: '宋晴', names: '霍行舟與宋晴' },
      ],
    },
    {
      id: 'M/M',
      label: '鐵面師兄／長官 · 桀驁不馴的師弟 (M/M)',
      first: '陆沉，男性，30 岁。铁面無私的团队主心骨，赏罰分明，行事果决狠辣。立規矩不留情面，但任何危機都會挡在最前面。',
      second: '江言，男性，25 岁。锋芒毕露的刺头新秀，好胜心極強，易冲動冒险犯禁。唯有面對陆沉的戒尺與审视時，傲骨才會低头。',
      names: '陆沉與江言',
      namePool: [
        { first: '陆沉', second: '江言', names: '陸沉與江言' },
        { first: '裴霄', second: '謝臨風', names: '裴霄與謝臨風' },
        { first: '顧澤', second: '韓歲安', names: '顧澤與韓歲安' },
        { first: '蕭衍', second: '秦暮', names: '蕭衍與秦暮' },
      ],
    },
    {
      id: 'F/F',
      label: '冷厲主教練 · 隱忍倔強的隊長 (F/F)',
      first: '洛青，女性，31 岁。铁血無情的主教練，战术大师。私下極其护短，關起門來拿皮带教規矩绝不手軟，懲後溫热毛巾伺候。',
      second: '林逾静，女性，23 岁。極富天赋的队長，責任心極重，哪怕伤病加剧也咬牙硬撑。不怕千军万马，只怕教練更衣室里那句“去脱裤子”。',
      names: '洛青與林逾静',
      namePool: [
        { first: '洛青', second: '林逾静', names: '洛青與林逾靜' },
        { first: '顧冷霜', second: '宋知微', names: '顧冷霜與宋知微' },
        { first: '裴清夜', second: '溫曉棠', names: '裴清夜與溫曉棠' },
        { first: '謝長歌', second: '葉眠', names: '謝長歌與葉眠' },
      ],
    }
  ],
  ja: [
    {
      id: 'F/M',
      label: '女性上司/先輩 · ミスを隠す後輩 (F/M)',
      first: '沈（シェン）、女性、28歳。冷徹で有能な部門ディレクター。規律を重んじ、「ルールは人を守る鎧」だと信じている。',
      second: '遅（チー）、男性、27歳。能力は高いが悪い報告を避けたがり、ミスを隠して一人で抱え込もうとする。先輩にフルネームで呼ばれることだけを恐れている。',
      names: '沈と遅',
      namePool: [
        { first: '沈（シェン）', second: '遅（チー）', names: '沈と遅' },
        { first: '顧（グー）', second: '林（リン）', names: '顧と林' },
        { first: '謝（シェ）', second: '陳（チェン）', names: '謝と陳' },
        { first: '裴（ペイ）', second: '葉（イエ）', names: '裴と葉' },
      ],
    },
    {
      id: 'M/F',
      label: '威厳ある年上男性 · 意地っ張りな娘 (M/F)',
      first: '周（ジョウ）、男性、32歳。落ち着きがあり自制心が強く、境界線を厳守する。その視線は深く、彼が定めた規律には一切の妥協が許されない。',
      second: '念（ニェン）、女性、24歳。聡明だが衝動的。非を認めるのが嫌いだが、現行犯で捕まるとすぐに崩れ落ちる。',
      names: '周と念',
      namePool: [
        { first: '周（ジョウ）', second: '念（ニェン）', names: '周と念' },
        { first: '陸（ルー）', second: '温（ウェン）', names: '陸と温' },
        { first: '傅（フー）', second: '秦（チン）', names: '傅と秦' },
        { first: '霍（フォ）', second: '宋（ソン）', names: '霍と宋' },
      ],
    },
    {
      id: 'M/M',
      label: '鉄面の先輩/教官 · 反抗的な新人 (M/M)',
      first: '陸（ルー）、男性、30歳。公平無私なチームリーダー。賞罰は明確で、処罰は容赦ないが、外部の脅威からは真っ先にチームを守る。',
      second: '江（ジアン）、男性、25歳。才能溢れる攻撃的なルーキー。よく一線を越えるが、陸の戒尺（定規）の前では頭を垂れる。',
      names: '陸と江',
      namePool: [
        { first: '陸（ルー）', second: '江（ジアン）', names: '陸と江' },
        { first: '裴（ペイ）', second: '謝（シェ）', names: '裴と謝' },
        { first: '顧（グー）', second: '韓（ハン）', names: '顧と韓' },
        { first: '蕭（シャオ）', second: '秦（チン）', names: '蕭と秦' },
      ],
    },
    {
      id: 'F/F',
      label: '冷酷なコーチ · 忍耐強いキャプテン (F/F)',
      first: '洛（ルオ）、女性、31歳。鉄の血を持つ無情なヘッドコーチ。非常に身内思い。ロッカールームでベルトを使ってお仕置きすることに躊躇はない。',
      second: '林（リン）、女性、23歳。天賦の才を持つキャプテン。怪我を隠してプレーする。コーチの「ズボンを脱げ」という言葉以外に恐れるものはない。',
      names: '洛と林',
      namePool: [
        { first: '洛（ルオ）', second: '林（リン）', names: '洛と林' },
        { first: '顧（グー）', second: '宋（ソン）', names: '顧と宋' },
        { first: '裴（ペイ）', second: '温（ウェン）', names: '裴と温' },
        { first: '謝（シェ）', second: '葉（イエ）', names: '謝と葉' },
      ],
    }
  ],
  en: [
    {
      id: 'F/M',
      label: 'Strict Female Mentor · Stubborn Male Junior (F/M)',
      first: 'Shen, Female, 28. Cold and efficient department director. Strict disciplinarian who believes rules are armor.',
      second: 'Chi, Male, 27. Capable but hides mistakes to avoid disappointing her. Only fears it when she calls his full name.',
      names: 'Shen and Chi',
      namePool: [
        { first: 'Shen', second: 'Chi', names: 'Shen and Chi' },
        { first: 'Gu', second: 'Lin', names: 'Gu and Lin' },
        { first: 'Xie', second: 'Chen', names: 'Xie and Chen' },
        { first: 'Pei', second: 'Ye', names: 'Pei and Ye' },
      ],
    },
    {
      id: 'M/F',
      label: 'Stern Guardian · Stubborn Girl (M/F)',
      first: 'Zhou, Male, 32. Calm, restrained, and deeply authoritative. His rules have absolutely no room for negotiation.',
      second: 'Nian, Female, 24. Brilliant but impulsive. Hates admitting fault, but quickly breaks down when caught red-handed.',
      names: 'Zhou and Nian',
      namePool: [
        { first: 'Zhou', second: 'Nian', names: 'Zhou and Nian' },
        { first: 'Lu', second: 'Wen', names: 'Lu and Wen' },
        { first: 'Fu', second: 'Qin', names: 'Fu and Qin' },
        { first: 'Huo', second: 'Song', names: 'Huo and Song' },
      ],
    },
    {
      id: 'M/M',
      label: 'Iron Brother · Rebellious Rookie (M/M)',
      first: 'Lu, Male, 30. Impartial team leader. Punishes severely but is the first to shield his team from external harm.',
      second: 'Jiang, Male, 25. Talented and aggressive rookie. Frequently crosses the line but bows his head before Lu\'s ruler.',
      names: 'Lu and Jiang',
      namePool: [
        { first: 'Lu', second: 'Jiang', names: 'Lu and Jiang' },
        { first: 'Pei', second: 'Xie', names: 'Pei and Xie' },
        { first: 'Gu', second: 'Han', names: 'Gu and Han' },
        { first: 'Xiao', second: 'Qin', names: 'Xiao and Qin' },
      ],
    },
    {
      id: 'F/F',
      label: 'Cold Coach · Enduring Captain (F/F)',
      first: 'Luo, Female, 31. Iron-blooded coach. Extremely protective. Uses the belt without hesitation in the locker room.',
      second: 'Lin, Female, 23. Gifted captain. Endures injuries silently. Fears nothing except the coach saying "Drop your pants."',
      names: 'Luo and Lin',
      namePool: [
        { first: 'Luo', second: 'Lin', names: 'Luo and Lin' },
        { first: 'Gu', second: 'Song', names: 'Gu and Song' },
        { first: 'Pei', second: 'Wen', names: 'Pei and Wen' },
        { first: 'Xie', second: 'Ye', names: 'Xie and Ye' },
      ],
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
      prompt: '【纯训诫声明】无性行为暗示。\n大幅增加惩戒过程的实体描写：戒尺/皮带落肉的声响与颜色变化、臀部肌肉不受控制的紧绷与痉挛、强忍痛楚时的抽气与眼泪。工具着肉感与生理反应要写实写透，避免机械报数模板。疼痛描写淋漓尽致但不恶俗下流。',
    },
  ],
  ja: [
    {
      id: 'realistic',
      label: 'シリアス・リアル志向（推奨）',
      prompt: '【純粋なお仕置き宣言】性的暗示なし。\n現実感と職場/現実の論理の厳密さを追求します。理由のない体罰は絶対になく、確固たる事件（データの隠蔽、不正行為、重大なミスなど）が動機となります。動作描写は抑えめで冷酷に。ベルトを解き、ズボンを下ろす羞恥度や、空気に触れる心理的拷問を重視し、環境や身体的特徴（白くなる指先、汗ばむ背中）の描写に重点を置きます。',
    },
    {
      id: 'psychological',
      label: '重度の心理的緊張（心理劇）',
      prompt: '【純粋なお仕置き宣言】性的暗示なし。\n後輩の内心のパニック、驚愕、意地を張る様子、そして防壁が崩れる全過程に極度に焦点を当てます。罰を待つ間の頭上の恐怖、ズボンを下ろしお尻を露出した時の逃げ場のない羞恥心、そして先輩のすべてを見透かしたような、一言も発しない圧倒的な心理的対峙を描写します。',
    },
    {
      id: 'action',
      label: '重度の体感と実写感（痛覚全開）',
      prompt: '【純粋なお仕置き宣言】性的暗示なし。\nお仕置きのプロセスにおける身体的描写を大幅に増やします：戒尺やベルトが肉を打つ音と色の変化、お尻の筋肉の制御不能な緊張と痙攣、痛みをこらえる時の息の乱れと涙。道具が肉に当たる感覚とリアルな生理反応を徹底して描き、機械的なカウントのテンプレは避けてください。痛みの描写は生々しく、しかし下品にならないように。',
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
      prompt: '[Non-Sexual Discipline] Detailed physical descriptions of the discipline. The sound and sting of the implement, the involuntary tension of the muscles, and genuine physiological reactions while avoiding formulaic out-loud counting templates. Must be clinical, thorough, and strictly non-sexual.',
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
  ja: [
    { id: 'dialogue', label: '対話推進', prompt: '言外の意味を含む対話で対立を推進します。大人のキャラクターであることを前提とし、同意の境界を明確に守ります。' },
    { id: 'mystery', label: 'サスペンスと手がかり', prompt: '回収可能なディテールでサスペンスを作ります。誤解と証拠を先に配置し、徐々に真実を明らかにさせます。' },
    { id: 'healing', label: '優しい修復', prompt: '対立後の謝罪、ケア、関係修復に焦点を当てます。空虚な独白ではなく、具体的な行動で信頼の変化を表現します。' },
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
  ja: [
    { id: 'lie', label: '隠蔽/嘘', prompt: '主人公は罰を恐れたり、相手を心配させまいと重大なミスを隠したが、結局発覚してしまう。' },
    { id: 'rebel', label: '衝動的な反抗', prompt: '感情をコントロールできず、主人公は支配者に正面から反抗し、度を越した態度をとる。' },
    { id: 'injury', label: '怪我を隠す', prompt: '弱みを見せたくないため体調不良や怪我を隠し、決定的な場面で倒れたりミスをしてしまう。' },
    { id: 'careless', label: '重大な不注意', prompt: '態度が悪かったり自信過剰なため、犯してはならない初歩的で重大なミスを犯す。' },
    { id: 'mirror', label: '鏡の前', prompt: 'シーンに大きな鏡がある。罰を受ける者は自分の見苦しい姿と身体的反応をはっきりと見せられ、羞恥心が倍増する。' },
    { id: 'balcony', label: 'バルコニー/窓辺', prompt: 'お仕置きはバルコニーやカーテンが開いた窓辺で行われ、常に外界から見られるかもしれない緊張感が続く。' },
    { id: 'expose', label: 'お尻を出して反省', prompt: 'お仕置きは連続して行われず、途中で服を脱いだ状態のまま長時間お尻を出して反省させられ、空気の冷たさと待ち時間の苦痛を味わう。' },
    { id: 'bystander', label: '第三者の目撃', prompt: 'お仕置きの途中で第三者（他の厳しい先輩や、偶然通りかかった同僚など）が居合わせるか乱入し、罰を受ける者は穴があったら入りたいほど恥ずかしい思いをする。' },
    { id: 'public', label: '半公共の場', prompt: 'お仕置きはオフィスや更衣室など、いつ誰が入ってくるかわからない半公共の環境で行われ、必死に声を抑えなければならない。' },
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

function extractDefaultName(desc: string): string {
  return desc.match(/^([^，、,]+)/)?.[1] || ''
}

function extractBaseName(fullName: string): string {
  return fullName.replace(/[（(].+[）)]$/, '').trim()
}

function replaceAll(str: string, search: string, replacement: string): string {
  return str.split(search).join(replacement)
}

function applyNameSet(pairing: PairingPreset, picked: NameSet): { first: string; second: string; names: string } {
  const defaultFirst = extractDefaultName(pairing.first)
  const defaultSecond = extractDefaultName(pairing.second)
  const defaultFirstBase = extractBaseName(defaultFirst)
  const pickedFirstBase = extractBaseName(picked.first)

  return {
    first: replaceAll(pairing.first, defaultFirst, picked.first),
    second: replaceAll(
      replaceAll(pairing.second, defaultSecond, picked.second),
      defaultFirstBase, pickedFirstBase),
    names: picked.names,
  }
}

export function buildQuickStory(pairingId: string, styleId: string, elementIds: string[], locale: string = 'zh') {
  const { pairings, styles, elements } = getQuickStoryPresets(locale)
  const pairing = pairings.find(item => item.id === pairingId)
  const style = styles.find(item => item.id === styleId)
  const selectedElements = elements.filter(item => elementIds.includes(item.id))
  
  if (!pairing || !style) return null

  const picked = pairing.namePool[Math.floor(Math.random() * pairing.namePool.length)]
  const { first: firstDesc, second: secondDesc, names: pickedNames } = applyNameSet(pairing, picked)

  const isZh = locale.startsWith('zh')
  const isTraditional = locale === 'zh-TW'
  const isJa = locale === 'ja'

  const elementTexts = selectedElements.map(e => e.prompt).join('\n- ')
  
  const elementSection = isZh
    ? `[涉及元素]\n- ${elementTexts}`
    : (isJa ? `[関連する要素]\n- ${elementTexts}` : `[Elements Involved]\n- ${elementTexts}`)

  const title = isZh
    ? `${pickedNames} 的故事`
    : (isJa ? `${pickedNames} の物語` : `Story of ${pickedNames}`)

  const openingInstructions = isZh
    ? (isTraditional 
      ? `請直接根據上述設定與元素，生成開場情節與對話，不需拘泥於特定的開場場景，讓劇情自然展開。`
      : `请直接根据上述设定与元素，生成开场情节与对话，不需拘泥于特定的开场场景，让剧情自然展开。`)
    : (isJa
      ? `上記の設定と要素に基づいて、直接オープニングのプロットと会話を生成してください。特定のオープニングシーンにこだわる必要はなく、自然に展開させてください。`
      : `Please generate the opening plot and dialogue directly based on the above settings and elements. Do not stick to a fixed opening scene; let the story unfold naturally.`)

  let background = ''
  if (isZh) {
    background = isTraditional
      ? `[角色組合：${pairing.id} · ${pickedNames}]\n第一位角色：${firstDesc}\n第二位角色：${secondDesc}\n關係模式：第一位掌握規矩與主導權，第二位雖有自己的驕傲，仍願意接受雙方約定的管教。\n\n${elementSection}\n\n[寫作風格要求：${style.label}]\n${style.prompt}`
      : `[角色组合：${pairing.id} · ${pickedNames}]\n第一位角色：${firstDesc}\n第二位角色：${secondDesc}\n关系模式：第一位掌握规矩与主导权，第二位虽有独立骄傲但愿受约束管教。\n\n${elementSection}\n\n[写作风格要求：${style.label}]\n${style.prompt}`
  } else if (isJa) {
    background = `[キャラクターペア：${pairing.id} · ${pickedNames}]\n第1キャラクター：${firstDesc}\n第2キャラクター：${secondDesc}\n関係性：第1キャラクターが規律と主導権を握り、第2キャラクターは独自のプライドを持ちつつも合意の上の管教を受け入れる。\n\n${elementSection}\n\n[執筆スタイルの要求：${style.label}]\n${style.prompt}`
  } else {
    background = `[Pairing: ${pairing.id} - ${pickedNames}]\nFirst Character: ${firstDesc}\nSecond Character: ${secondDesc}\nDynamic: The first holds absolute authority; the second, while proud, is bound by these rules.\n\n${elementSection}\n\n[Writing Style: ${style.label}]\n${style.prompt}`
  }

  return {
    title: title,
    background: background,
    opening: openingInstructions,
    names: pickedNames,
    hook: '',
  }
}
