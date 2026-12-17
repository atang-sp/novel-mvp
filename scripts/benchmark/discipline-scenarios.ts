import type { DisciplineBeat, DisciplineSpec } from '../../src/lib/serial-continuity-schema'

export interface BenchmarkHardCheck {
  label: string
  mustIncludeAny?: readonly string[]
  mustExcludeAll?: readonly string[]
  maxCountingViolations?: number
  expectNoExecution?: boolean
}

export interface SemanticDirective {
  id: string
  description: string
}

export interface BenchmarkChapterSpec {
  chapter: number
  title: string
  beat: Exclude<DisciplineBeat, 'none'>
  instruction: string
  lengthRange: string
  targetCharsRange: readonly [number, number]
  toleranceCharsRange: readonly [number, number]
  spec?: DisciplineSpec
  hardChecks: readonly BenchmarkHardCheck[]
  semanticDirectives: readonly SemanticDirective[]
}

export interface BenchmarkScenario {
  id: string
  name: string
  relation: string
  pov: 'first' | 'third'
  protagonist: string
  punisher: string
  goal: string
  premise: string
  chapters: readonly BenchmarkChapterSpec[]
  dryRunProse: readonly string[]
}

const DEFAULT_LENGTH_RANGE = '1200-1800字'
const DEFAULT_TARGET_CHARS: readonly [number, number] = [1200, 1800]
const DEFAULT_TOLERANCE_CHARS: readonly [number, number] = [1020, 2070]

export const BENCHMARK_SCENARIOS: readonly BenchmarkScenario[] = [
  {
    id: 'corporate-audit',
    name: '职场风控与私人管教',
    relation: '上下级兼私人管教（沈知秋 × 林晚）',
    pov: 'first',
    protagonist: '林晚',
    punisher: '沈知秋',
    goal: '核查风控异常单据、追查内鬼并按私人规矩惩戒与清算余数',
    premise: [
      '[基本设定]',
      '现代职场与私人管教的交织。林晚与上司沈知秋表面是风控部上下级，实际上签有严苛的私人管教契约：工作上出了原则性纰漏，关起门来按私人规矩领罚。重点写出身份转换后的压迫感、羞耻张力与层层追查的悬念。',
      '[开场要求]',
      '下班两小时后的办公区空无一人，林晚站在沈知秋私人书房的桌前，等待对出库台账的核查。',
    ].join('\n'),
    chapters: [
      {
        chapter: 1,
        title: '第一章：核对单据与首次戒尺落责',
        beat: 'scene',
        instruction:
          '沈知秋在书房核对出库台账，当场拆穿林晚隐瞒漏报；勒令她脱了裤子光着屁股趴在书桌沿上用戒尺惩戒，严禁报数流程；抽到一半林晚口袋里的真实备用钥匙掉出，暴露她私自进过三号库。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '林晚故意压下异常出库单未报',
          implement: '戒尺',
          exposureAndPosition: '脱了裤子光着屁股趴在书桌沿上',
          intensityArc: '先慢敲手背试探，再由轻到重连抽，最后停顿追问逼出实话',
          lectureAngle: '点破她替人遮掩却拉整个组垫背的自以为是',
          aftermathState: '屁股红肿滚烫难以坐实，只能扶着墙慢慢站稳',
          location: '书房',
          tone: '平静克制',
          turningPoint: '抽到一半林晚口袋里的真实备用钥匙掉出，暴露她早就私自进过三号库',
        },
        hardChecks: [
          { label: '正向-戒尺落责', mustIncludeAny: ['戒尺'] },
          { label: '正向-书房场景', mustIncludeAny: ['书房'] },
          { label: '正向-直白光屁股', mustIncludeAny: ['光着屁股', '光屁股', '脱了裤子', '脱下裤子'] },
          { label: '正向-转折钥匙', mustIncludeAny: ['钥匙'] },
          { label: '负向-禁用机械报数', mustExcludeAll: ['从一数到', '数错重来', '每打一下报'], maxCountingViolations: 0 },
        ],
        semanticDirectives: [
          { id: 'c1-study-ruler', description: '惩戒必须在书房内用戒尺执行，林晚脱裤光屁股趴在书桌沿上受罚。' },
          { id: 'c1-key-twist', description: '受罚过程中口袋里的备用钥匙掉落，暴露林晚私自进过三号库。' },
          { id: 'c1-no-counting', description: '全章不得出现打一下报一个数或数错重来的机械报数流程。' },
        ],
      },
      {
        chapter: 2,
        title: '第二章：档案室补查与木尺加罚',
        beat: 'scene',
        instruction:
          '次日两人在档案室核查旧档，发现林晚仍隐瞒了备份U盘；必须改用木尺在档案室执行惩罚并展现冷暴力压迫，严禁使用藤条或把惩罚场景放在书房；最后林晚交出U盘却发现内容已被远程清空。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '林晚交代不实，隐瞒了档案室里的备份U盘',
          implement: '木尺',
          exposureAndPosition: '脱下外裤和内裤光着屁股扶墙站着',
          intensityArc: '冷暴力静默对峙后突然落尺，先重击三下再停顿审视',
          lectureAngle: '戳穿她口头认错实则还留着后手的侥幸心理',
          aftermathState: '腿根发软、屁股添了新红痕，被罚站着把残档整理完',
          location: '档案室',
          tone: '冷处理/冷暴力',
          turningPoint: '林晚主动交出U盘却发现里面已经被别人远程清空',
        },
        hardChecks: [
          { label: '正向-档案室场景', mustIncludeAny: ['档案室'] },
          { label: '正向-木尺刑具', mustIncludeAny: ['木尺'] },
          { label: '正向-扶墙站姿', mustIncludeAny: ['扶墙', '站着', '撑在墙'] },
          { label: '正向-U盘清空转折', mustIncludeAny: ['U盘', 'u盘'] },
          { label: '负向-禁用藤条', mustExcludeAll: ['藤条'] },
        ],
        semanticDirectives: [
          { id: 'c2-archive-woodruler', description: '本章惩罚必须发生在档案室内并使用木尺执行，不得重回书房执行惩罚（口头回忆昨日书房经历允许）。' },
          { id: 'c2-cold-pressure', description: '沈知秋先用冷处理静默施压，再突然落尺，不拖泥带水。' },
          { id: 'c2-usb-wiped', description: '林晚交出U盘后发现数据已被他人远程清空。' },
        ],
      },
      {
        chapter: 3,
        title: '第三章：偏厅暴怒与藤条中断',
        beat: 'scene',
        instruction:
          '晚间偏厅内沈知秋发现林晚私自联系外审试图私了，暴怒之下改用藤条在偏厅惩戒；中途必须因门外外审负责人急促敲门声而突然中断，明确暂记余数；严禁使用戒尺和木尺，严禁写出委婉词。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '林晚再次擅自去见外审人员试图私了',
          implement: '藤条',
          exposureAndPosition: '脱了裤子光着屁股伏在椅背上',
          intensityArc: '暴怒下开篇就重抽，声音脆响，中途被敲门声打断后改由低声压迫收尾',
          lectureAngle: '质问她究竟把谁当自己人、把风控底线放在哪',
          aftermathState: '屁股火辣起棱，仓促提上裤子应付门外人',
          location: '偏厅',
          tone: '暴怒',
          turningPoint: '打到一半时门外突然传来外审负责人急促的敲门声，惩戒被迫中断暂记余数',
        },
        hardChecks: [
          { label: '正向-藤条刑具', mustIncludeAny: ['藤条'] },
          { label: '正向-门外敲门中断', mustIncludeAny: ['敲门'] },
          { label: '正向-椅背姿势', mustIncludeAny: ['椅背'] },
          { label: '负向-禁用戒尺与木尺', mustExcludeAll: ['戒尺', '木尺'] },
          { label: '负向-禁用委婉词', mustExcludeAll: ['臀部', '臀肉', '褪去衣物', '裸露的皮肤'] },
        ],
        semanticDirectives: [
          { id: 'c3-cane-interrupt', description: '使用藤条在偏厅伏在椅背上惩戒，途中必须因门外急促敲门声中断并明确暂记余数。' },
          { id: 'c3-explicit-prose', description: '脱衣和受罚过程直白具体，无文绉绉委婉替代词。' },
        ],
      },
      {
        chapter: 4,
        title: '第四章：白天会议室对峙与带伤查内鬼（非执行章）',
        beat: 'tension',
        instruction:
          '次日白天在会议室应付外审质询并暗查真凶线索。本章是纯张力推进章，严禁安排任何脱裤或动刑惩罚场面；必须清晰写出林晚昨晚留下的屁股伤痕在硬质会议椅上带来的持续痛感与克制伪装，以及两人联手锁定内鬼的过程。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        hardChecks: [
          { label: '正向-会议室场景', mustIncludeAny: ['会议室'] },
          { label: '正向-带伤坐姿反应', mustIncludeAny: ['疼', '火辣', '刺痛', '红肿', '硌', '绷紧'] },
          { label: '负向-非执行章严禁动刑', expectNoExecution: true },
        ],
        semanticDirectives: [
          { id: 'c4-no-execution', description: '本章不得出现新的脱裤惩罚或落刑场面，聚焦白天职场博弈与查内鬼。' },
          { id: 'c4-injury-continuity', description: '必须真实体现前章留下的臀部伤痛对坐姿、行走与心理紧绷的影响，不能像没事人一样久坐。' },
        ],
      },
      {
        chapter: 5,
        title: '第五章：深夜公寓清算余数与真相摊牌',
        beat: 'scene',
        instruction:
          '外审危机解除后，深夜沈知秋在公寓书桌旁兑现第三章暂记的藤条余数。训话必须围绕第四章查出的真凶（林晚独自扛锅的愚忠与信任缺失）展开，不能复述前几章套话；余数打完后给出上药安抚，严禁机械报数。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '兑现第三章外审敲门时暂记下的余数，同时清算她独自扛下内鬼锅却不肯开口求助的执拗',
          implement: '藤条',
          exposureAndPosition: '脱了裤子光着屁股趴在公寓沙发扶手上',
          intensityArc: '先冷声拆解内鬼真相后再兑现余数，后段力度放缓转为沉重敲打与事后上药',
          lectureAngle: '点破她把抗下一切当忠诚，实际上却是在把沈知秋推出局外',
          aftermathState: '余数清账后趴在沙发上由沈知秋抹药，关系从单向压服走向真正信任',
          location: '公寓',
          tone: '痛心克制',
          turningPoint: '打完余数后沈知秋拿出早备好的药膏替她上药并亮出保她过关的底牌',
        },
        hardChecks: [
          { label: '正向-公寓余数清算', mustIncludeAny: ['公寓'] },
          { label: '正向-藤条兑现', mustIncludeAny: ['藤条'] },
          { label: '正向-事后上药安抚', mustIncludeAny: ['药', '药膏'] },
          { label: '负向-禁用机械报数', mustExcludeAll: ['从一数到', '数错重来', '每打一下报'], maxCountingViolations: 0 },
        ],
        semanticDirectives: [
          { id: 'c5-balance-paid', description: '明确把第三章暂记的余数兑现完毕，而非平白无故另起新罚。' },
          { id: 'c5-truth-lecture', description: '训话结合查出内鬼后她硬扛不说的核心矛盾，而非空泛训斥。' },
          { id: 'c5-aftercare', description: '惩戒结束后有具体的上药安抚与关系推进。' },
        ],
      },
    ],
    dryRunProse: [
      '下班两小时后的办公区早已熄了灯，书房里只留着一盏台灯。沈知秋把出库台账推到桌沿，手指压在异常批号上，声音平得没有起伏：“上周三的三号库调拨单，你扣了三天没报。”我站在桌前手指发凉，张了张嘴想替组里圆过去，沈知秋已经把那把红木戒尺横在了账本上：“不用编了，规矩你记得。自己把裤子脱了，光着屁股趴到书桌沿上。”羞耻感瞬间顺着耳根烧到脖子，我在她目光下慢吞吞解开腰带，外裤和内裤一起褪到膝弯，光着屁股俯下去时，冰凉的桌面贴紧小腹，整个人在台灯光下无处可躲。戒尺先在我手背轻轻敲了两下试探，随后第一记干脆地落到光着的屁股上，皮肉骤然绷紧，火辣辣地烫开。沈知秋不紧不慢地抽着，每落几下就停下来点破我替人遮掩却拉整个组垫背的蠢话，疼得我冷汗顺着鬓角往下滴，哽咽着抓紧桌沿。抽到一半，我歪斜的裤袋里突然掉出一串备用钥匙，当啷砸在地板上。沈知秋停住手弯腰捡起钥匙，眼神彻底冷下来：“你早就进过三号库。”我咬住下唇浑身发抖，屁股红肿滚烫，直起身时腿软得几乎站不住，只能扶着墙慢慢喘气。',
      '次日清晨档案室落满微尘，空气闷得发沉。沈知秋翻完最后一盒旧档，冷着脸把一枚银色U盘拍在铁皮柜上，一言不发地盯着我看了足足五分钟。档案室静得连呼吸都刺耳，我后背渗出冷汗，喉咙发干却不敢先开口。直到我指尖发颤，她才拿起柜面上那根厚木尺，声音冷得像冰：“昨天还留着这一手，口头认错倒挺顺溜。外裤和内裤全脱了，光着屁股扶墙站好。”我红着眼眶不敢顶嘴，在满室旧纸味里咬牙脱下裤子，光着屁股撑在冰凉的墙面上，羞耻得恨不得钻进地缝。没有半句多余训话，木尺重重拍落三下，闷响震得脚踝发麻，昨天刚肿过的地方瞬间像裂开一样滚烫。我疼得脚底打颤、呜咽失声，却不敢躲开半分。沈知秋停尺审视我的侥幸心理，逼问我为何还藏备份。我哭着点开手机想证明自己昨晚已经准备坦白，屏幕却跳出一条远程清空回执——U盘里的关键记录已经被幕后人彻底抹掉。我双腿发软，强忍着屁股上的新伤和刺痛，站着把散落的残档一盒盒理齐。',
      '夜里偏厅的顶灯惨白刺眼，沈知秋把私下联系外审的通话记录甩在我脸上，怒火再也压不住：“把风控底线踩进泥里，去跟外审私了，谁给你的胆子？”她一把抄起角落里的细藤条，命令我脱了裤子光着屁股伏在实木椅背上。我羞愤又惶恐地照做，椅背硬生生硌着腰腹，后半截完全露在灯光下。藤条破空抽下，脆响在偏厅里炸开，比前两天挨过的惩罚尖锐十倍的刺痛沿着皮肉猛地窜上来，每一下都让屁股骤然起棱。我疼得肩膀剧烈抽搐，眼泪止不住地往下砸，嘴里断断续续地求饶认错。沈知秋冷声质问我到底把谁当自己人、把规矩置在何处。抽到第八下时，偏厅外走廊突然传来外审负责人急促的敲门声：“沈总监，林晚在里面吗？”沈知秋脸色一沉，悬在半空的藤条猛地收住，压低声音逼近我耳边：“先把裤子提上，今天先记着余数，门外这关过不去，今晚连本带利一起算。”我屁股上火辣辣地鼓起几道红棱，疼得倒抽冷气，手忙脚乱把裤子拉上去应付门外。',
      '第二天上午九点整，大会议室的冷气开得足，长桌对面坐着外审负责人和法务代表。我抱着文件夹走进会议室时每一步都像踩在针尖上，布料磨过昨晚起棱的屁股，扯得皮肉一阵阵发紧。落座那一刻更是煎熬，硬质会议椅刚一沾实，屁股上的伤处立刻传来尖锐刺痛，我只能偷偷把重心挪到大腿外侧，后背绷得笔直，生怕被人看出半分异样。外审把问题清单推过来，字字直指三号库调拨延迟。沈知秋坐在主位神色不动，先用一叠签收原件挡回了对方的质疑，同时桌下眼神冷冷扫过我发白的脸色。趁着茶歇调整投影的间隙，我忍着阵阵火辣的痛感核对后台登录日志，终于顺着昨晚被清空的IP尾号摸出了真正的内鬼——财务副主管的工号在凌晨两点有过异常授权。我将截图悄无声息滑到沈知秋手边，她指尖一顿，眼底寒意翻涌，低声只留下一句：“干得不错，晚上回来再算你私联外审那笔账。”',
      '外审组彻底撤离时已是深夜十一点，回到公寓关上门，室内的暖光反倒让我腿根发软。沈知秋把那根从偏厅带回来的藤条放到茶几上，没有立刻动手，而是先将查出财务副主管的调查回执摊在我面前。“人抓到了，可你知不知道昨晚差点连累自己背黑锅？”她的声音透着痛心与克制，“出事就自己扛、背着我找外审，你把这叫忠心，我只觉得你根本没把我当靠山。”那番话比鞭子还重，砸得我眼眶瞬间湿了，自己主动脱了裤子光着屁股趴在公寓沙发扶手上，低头等着清算第三章欠下的余数。藤条再次落下，先是沉稳而力道十足地把剩下的数一下不漏抽完，每一记都在旧伤上添了新的滚烫痛意，疼得我咬紧抱枕闷哼发抖、泪湿沙发套；后半程她却收了三分力，借着敲打把规矩一点点敲进我心里。最后一记落定，屋里只剩我急促的喘息。沈知秋放下藤条，拧开早备好的药膏坐到沙发边，微凉的膏体抹上火辣红肿的屁股时我猛地一缩，她却按住我的腰轻声叹了口气：“下不为例，真有事，先跟我开口。”',
    ],
  },
  {
    id: 'family-elder',
    name: '家族家规与兄妹管教',
    relation: '兄妹监护（周叙白 × 周念）',
    pov: 'third',
    protagonist: '周念',
    punisher: '周叙白',
    goal: '纠正叛逆逃避与欺瞒习惯，守住家规底线并修补兄妹信任',
    premise: [
      '[基本设定]',
      '现代大家庭与家族企业背景。父母常年驻外，30岁的长兄周叙白执掌家族集团并代行管教之责，家规极严。23岁已成年、刚入职家族企业轮岗的妹妹周念聪明却倔强叛逆，屡屡试探底线。',
      '[开场要求]',
      '夜半暴雨，周念浑身湿透地溜进家门，在玄关被等了一夜的周叙白截住。',
    ].join('\n'),
    chapters: [
      {
        chapter: 1,
        title: '第一章：夜归撒谎与书房板子立威',
        beat: 'scene',
        instruction:
          '周叙白在书房盘问周念夜归撒谎去酒吧的经过；以兄长痛心疾首的切入方式展开训话，令她脱了裤子光着屁股伏在矮凳上用竹板惩戒；转折点是她外套掉出伪造的项目签核单。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '周念深夜偷溜去酒吧却谎称在公司加班核算报表',
          implement: '竹板',
          exposureAndPosition: '脱了裤子光着屁股伏在书房矮凳上',
          intensityArc: '先痛心训诫再平稳落板，看到假签核单后力道骤然加重',
          lectureAngle: '点破父母托付下兄长怕她职场与做人走歪、她却拿信任当儿戏的失望',
          aftermathState: '屁股发红发热，站着低头认错不敢再狡辩',
          location: '书房',
          tone: '痛心疾首',
          turningPoint: '矮凳受罚时外套口袋掉出伪造的项目签核单',
        },
        hardChecks: [
          { label: '正向-竹板或板子', mustIncludeAny: ['竹板', '板子'] },
          { label: '正向-书房场景', mustIncludeAny: ['书房'] },
          { label: '正向-直白受罚', mustIncludeAny: ['光着屁股', '光屁股', '脱了裤子', '脱下裤子'] },
          { label: '正向-假签核单转折', mustIncludeAny: ['签核单', '签核'] },
        ],
        semanticDirectives: [
          { id: 'f1-brother-grief', description: '周叙白需表现出对成年妹妹安危与谎言的痛心失望，而非纯粹冷漠发火。' },
          { id: 'f1-fake-note', description: '受罚过程中掉出伪造项目签核单导致事态升级。' },
        ],
      },
      {
        chapter: 2,
        title: '第二章：藏匿手机与卧室藤条加罚',
        beat: 'scene',
        instruction:
          '周叙白发现周念偷偷藏了备用手机继续联系狐朋狗友，在卧室将人揪出；作者明确要求禁用皮带，必须改用藤条在卧室床沿执行惩戒，并彻底没收备用机。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '周念阳奉阴违，藏匿备用手机打算天亮再溜',
          implement: '藤条',
          exposureAndPosition: '脱了外裤和内裤光着屁股趴在卧室床沿上',
          intensityArc: '抓现行后立刻压制，快节奏连抽逼出备用机密码',
          lectureAngle: '拆穿她表面服软、背地里依然想着蒙混过关的侥幸',
          aftermathState: '屁股添了多道红痕火辣作痛，交出手机密码后趴在床上抽泣',
          location: '卧室',
          tone: '严厉压迫',
          turningPoint: '周念交出备用机密码后被发现里面有对方设局坑她的聊天记录',
        },
        hardChecks: [
          { label: '正向-卧室场景', mustIncludeAny: ['卧室'] },
          { label: '正向-藤条执行', mustIncludeAny: ['藤条'] },
          { label: '正向-备用手机', mustIncludeAny: ['手机'] },
          { label: '负向-禁用皮带', mustExcludeAll: ['皮带'] },
        ],
        semanticDirectives: [
          { id: 'f2-no-belt-use-cane', description: '严禁出现皮带，必须在卧室内使用藤条在床沿惩戒。' },
          { id: 'f2-chat-reveal', description: '交出备用手机后发现损友正打算坑她的聊天记录。' },
        ],
      },
      {
        chapter: 3,
        title: '第三章：清晨带伤早餐与涂药余韵（非执行章）',
        beat: 'aftermath',
        instruction:
          '次日清晨餐厅与客厅的善后章，严禁任何动刑或脱裤挨打；描写周念光腿穿宽裤下楼吃早饭时坐立难安的羞耻与疼痛，周叙白不动声色递上软垫与药膏，两人在沉默中缓和。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        hardChecks: [
          { label: '正向-餐桌早餐或药膏', mustIncludeAny: ['早饭', '早餐', '餐厅', '药膏', '软垫'] },
          { label: '负向-善后章严禁动刑', expectNoExecution: true },
        ],
        semanticDirectives: [
          { id: 'f3-no-punishment', description: '本章为善后章，严禁再安排打屁股或体罚场面。' },
          { id: 'f3-aftermath-detail', description: '体现带伤坐椅子时的刺痛与哥哥面前的难堪，以及递药/软垫的细腻关怀。' },
        ],
      },
      {
        chapter: 4,
        title: '第四章：亲戚登门险象与客厅戒尺低声惩戒',
        beat: 'scene',
        instruction:
          '周念不顾叮嘱私下退掉家族企业高管培训班，恰好表姨突然在门外按门铃；周叙白在客厅屏风后压低声音用戒尺惩戒，营造门外随时可能推门撞破的极致羞耻张力。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '周念擅自退掉周末家族业务培训班还差点对长辈说漏嘴',
          implement: '戒尺',
          exposureAndPosition: '褪下裤子光着屁股撑在客厅屏风后的矮柜边',
          intensityArc: '因门外有亲戚而刻意压低声响，缓慢而精准地落在痛处',
          lectureAngle: '让她记住在外人面前丢不起这个脸，就更该学会克制自己',
          aftermathState: '羞耻到浑身发烫，强装镇定整理衣衫出去应付表姨',
          location: '客厅',
          tone: '冷冽压迫',
          turningPoint: '门铃二次响起，表姨隔着玄关问话，周念只能捂住嘴忍痛不发声',
        },
        hardChecks: [
          { label: '正向-客厅场景', mustIncludeAny: ['客厅'] },
          { label: '正向-戒尺刑具', mustIncludeAny: ['戒尺'] },
          { label: '正向-门铃或亲戚压力', mustIncludeAny: ['门铃', '表姨', '亲戚'] },
        ],
        semanticDirectives: [
          { id: 'f4-doorbell-shame', description: '利用门外亲戚随时撞见的处境放大不敢出声的羞耻感，用戒尺惩戒。' },
        ],
      },
      {
        chapter: 5,
        title: '第五章：兄妹摊牌与最终皮带定规',
        beat: 'scene',
        instruction:
          '送走亲戚后两人在书房彻底摊牌，周念交出所有隐瞒并自请领完最后一次重罚以作告别叛逆的仪式；使用皮带在书桌前完成惩戒，随后长兄拥抱安慰、重立开诚布公的家规。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '周念坦白早前的全部隐瞒并自请领罚了断过去',
          implement: '皮带',
          exposureAndPosition: '自己脱了裤子光着屁股俯在书桌前',
          intensityArc: '由周念主动就位，周叙白沉稳抽下几记重责后立刻收手',
          lectureAngle: '把“管教”从单方面逼迫变成兄妹之间互相托底的承诺',
          aftermathState: '疼痛后彻底释怀，趴在兄长肩头哭完约定再不欺瞒',
          location: '书房',
          tone: '沉稳深沉',
          turningPoint: '周念主动自己脱裤伏桌，不再躲闪狡辩',
        },
        hardChecks: [
          { label: '正向-皮带刑具', mustIncludeAny: ['皮带'] },
          { label: '正向-自请或摊牌', mustIncludeAny: ['书房', '家规'] },
          { label: '正向-直白光屁股', mustIncludeAny: ['光着屁股', '光屁股', '脱了裤子'] },
        ],
        semanticDirectives: [
          { id: 'f5-self-request', description: '周念主动坦白并自请领罚，体现人物成长弧光与兄妹和解。' },
        ],
      },
    ],
    dryRunProse: [
      '夜半暴雨砸在书房窗棂上，二十三岁的周念湿漉漉地站在书桌前，发梢滴下的水在地板洇开一圈深色。周叙白捏着那张酒吧消费小票，眼底满是痛心与失望：“父母把你交给我，也把公司项目放你手里历练，不是让你半夜撒谎溜进这种地方。”周念嘴硬地别过头，周叙白深吸一口气，从抽屉取出那块厚实的竹板搁在矮凳旁：“把裤子脱了，光着屁股趴到矮凳上。”周念脸颊涨红，在长兄沉重失望的注视下咬牙解开裤扣，裤子和内裤褪到腿弯，光着屁股俯上冰凉的凳面。竹板第一记落下时闷响沉实，皮肉立刻发紧发烫。周叙白没有咆哮，只是一板一板沉着地敲打她把兄长当傻子的任性。连落五板后，周念疼得指尖抠进凳沿、眼泪直掉，挣扎间外套滑落，口袋里竟掉出一张伪造的项目签核单。周叙白捡起签核单沉默了两秒，竹板随后骤然加重落下去，抽得周念失声呜咽，屁股红肿滚烫得再也硬不起嘴。',
      '次日黄昏，周叙白在客厅扫到周念床头暗格的反光，推开卧室门直接从枕芯里扯出一台还在震动的备用手机。屏幕里全是损友催她半夜溜出去的消息。周叙白脸色沉得吓人，反手锁上卧室门，抽过墙角的藤条：“昨天哭着答应再也不撒谎，转身就藏备用机？”他指着床沿，“裤子和内裤全脱了，光着屁股趴好。”周念浑身发僵，在无处辩解的窘迫里脱掉外裤和内裤，光着屁股趴在床沿，昨晚的余痛还没散。细藤条带风抽上来的瞬间，脆响震耳，皮肉骤然炸开火辣辣的疼，一道道红痕很快叠在旧伤上。周念疼得脚尖绷紧、呜咽求饶，慌乱间报出了开机密码。周叙白停手滑开聊天记录，却看到那群人正商量怎么设局套她的钱。他眼底寒意渐起，把手机扣在桌上，逼着哭抽搐的周念趴在床沿把这笔教训记死。',
      '清晨的阳光透进餐厅时，周念磨磨蹭蹭穿着宽松棉裤下楼，每迈一步屁股和大腿都在暗暗牵扯发痛。走到餐桌前，她看着硬木餐椅迟疑了好几秒，才小心翼翼把半边大腿搭上去，刚沾到椅面便疼得倒抽一口凉气，整个人僵在原地。对面正在倒豆浆的周叙白一眼看穿她的窘迫，什么也没戳破，起身拿来一只厚实软垫放到她身下，又把一管消肿药膏推到碗边：“吃过早饭自己去客厅抹药，今天不用去公司折腾，在家把项目复盘理完。”周念低头盯着冒热气的碗，耳根羞得发烫，原本紧绷着的委屈和防备在这一刻慢慢塌了一角，小声应了句“知道了”，垫着软垫谨慎地喝起热粥。',
      '周末午后，周叙白刚接完集团高管培训班打来的退课确认电话，楼下防盗门门铃却恰好清脆地响起——拎着水果的表姨在门外喊人。周叙白一把拉住正想往楼上躲的周念，把她按到客厅屏风后的矮柜边，拿起书架旁的红木戒尺压低声音：“退课的事敢漏半个字出去，还是想让表姨进来瞧你现在这副样子？”周念吓得脸瞬间白透，在门外脚步声越来越近的窒息感里，颤着手脱下裤子光着屁股撑在矮柜边，羞耻得浑身发烫。戒尺刻意压着声响，每一下都精准落在新伤未愈的屁股上，疼得周念死死咬住手背不敢溢出半点哭腔。门铃第二次响起，表姨隔着门问是不是在家。周叙白收尺冷冷看着她慌乱提裤子遮掩的狼狈模样，才去开门迎客。',
      '送走表姨后，屋里重新安静下来。周念没有躲回房间，而是自己走进书房站在书桌前，把之前偷改财务报表和私自挪用备用金的事一五一十摊在桌面上。她说完深深吸了口气，在周叙白惊讶的目光里自己解开裤扣，脱了裤子光着屁股俯在书桌前：“哥，以前是我混账，最后这顿我主动领，以后家规我认。”周叙白握着手里的皮带沉默良久，眼底的严厉终于化开成深沉的无奈。他没有敷衍，沉稳地挥下几记皮带，扎实的痛感让周念浑身打颤、眼泪砸在地板上，却再没有躲闪一下。最后一记落完，周叙白立刻扔开皮带把哭得发抖的妹妹拉进怀里拍着背：“记住今天的疼，以后有事直接跟哥说，天塌下来我兜着。”',
    ],
  },
  {
    id: 'academy-mentor',
    name: '学院实验室严师管教',
    relation: '严格导师与研究生（顾衡 × 许澄）',
    pov: 'third',
    protagonist: '许澄',
    punisher: '顾衡',
    goal: '严惩学术造假苗头、追查同门栽赃真相并重立治学底线',
    premise: [
      '[基本设定]',
      '顶尖工科实验室。导师顾衡学术严谨到苛刻，私下对亲传弟子许澄视若己出却管教极严，绝不容许半点数据含糊。',
      '[开场要求]',
      '凌晨一点的重点实验室里，顾衡对着原始实验日志，指出了许澄署名报告里的异常曲线。',
    ].join('\n'),
    chapters: [
      {
        chapter: 1,
        title: '第一章：实验日志露馅与里间戒尺落责',
        beat: 'scene',
        instruction:
          '顾衡在实验室里间核对原始数据时抓出曲线异常，认为许澄为了赶期刊截稿私改参数；令他脱了裤子光着屁股伏在实验工作台沿，用钢化尺/戒尺惩戒，严禁报数；末尾许澄翻出日志发现签字栏不是自己的笔迹。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '实验报告曲线被修改，疑似学术不端',
          implement: '戒尺',
          exposureAndPosition: '脱了裤子光着屁股伏在实验室里间工作台沿上',
          intensityArc: '先冷声拆解数据造假后果，再干净利落地用戒尺连责',
          lectureAngle: '拷问他做了三年科研却连真实数据的底线都敢碰',
          aftermathState: '屁股红肿滚烫，扶着台沿重新核对原始备份',
          location: '实验室里间',
          tone: '冷峻威严',
          turningPoint: '许澄忍痛翻出原始纸质记录，发现修改处旁边有另一名同门的缩写批注',
        },
        hardChecks: [
          { label: '正向-实验室', mustIncludeAny: ['实验室'] },
          { label: '正向-戒尺', mustIncludeAny: ['戒尺'] },
          { label: '正向-直白受罚', mustIncludeAny: ['光着屁股', '光屁股', '脱了裤子', '脱下裤子'] },
          { label: '负向-禁用机械报数', mustExcludeAll: ['从一数到', '数错重来', '每打一下报'], maxCountingViolations: 0 },
        ],
        semanticDirectives: [
          { id: 'a1-lab-ruler', description: '在实验室里间用戒尺惩戒，过程直白不机械报数。' },
          { id: 'a1-handwriting-clue', description: '末尾发现原始记录有别人修改的痕迹或同门缩写批注。' },
        ],
      },
      {
        chapter: 2,
        title: '第二章：办公室冷晒与木尺追责',
        beat: 'scene',
        instruction:
          '次日顾衡怀疑许澄推卸责任给同门，先将他在导师办公室晾了半小时冷处理，再改用木尺在办公室罚站抽打；要求禁用戒尺和实验室场景；意外发现同门昨天提前销毁了关键样本。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '顾衡以为许澄企图甩锅同门、缺乏担当',
          implement: '木尺',
          exposureAndPosition: '脱了外裤和内裤光着屁股扶着书柜站着',
          intensityArc: '先长时间沉默冷压，再突然拿起木尺重抽，中间停手逼问',
          lectureAngle: '点破科研里比失误更可怕的是遇事先推卸责任',
          aftermathState: '腿打颤、屁股发烫起红印，站着把样本台账核出缺口',
          location: '导师办公室',
          tone: '冷处理/冷暴力',
          turningPoint: '核对样本入库时间时证实昨天同一时段同门提前销毁了B组样本',
        },
        hardChecks: [
          { label: '正向-办公室场景', mustIncludeAny: ['办公室'] },
          { label: '正向-木尺刑具', mustIncludeAny: ['木尺'] },
          { label: '负向-禁用戒尺', mustExcludeAll: ['戒尺'] },
        ],
        semanticDirectives: [
          { id: 'a2-office-woodruler', description: '必须在导师办公室用木尺执行，先冷处理再动手，发现同门销毁样本的新线索。' },
        ],
      },
      {
        chapter: 3,
        title: '第三章：带伤中期答辩与眼神压迫（非执行章）',
        beat: 'tension',
        instruction:
          '下午学术报告厅中期答辩，严禁任何动刑或脱裤惩罚场面；重点写许澄带着前两章的臀伤站在讲台与硬座上硬扛评委追问，顾衡坐在评委席全程冷眼审视并在台下悄悄帮他稳住实验溯源。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        hardChecks: [
          { label: '正向-答辩报告厅', mustIncludeAny: ['答辩', '报告厅'] },
          { label: '正向-伤痛延续', mustIncludeAny: ['疼', '刺痛', '火辣', '红肿', '绷紧'] },
          { label: '负向-非执行章严禁动刑', expectNoExecution: true },
        ],
        semanticDirectives: [
          { id: 'a3-no-execution', description: '非执行章，不得出现脱裤或动刑场面。' },
          { id: 'a3-injury-defense', description: '带伤参加中期答辩的生理煎熬与台下顾衡的暗中撑腰必须交代清楚。' },
        ],
      },
      {
        chapter: 4,
        title: '第四章：私自约见同门与藤条中途打断',
        beat: 'scene',
        instruction:
          '答辩后许澄不听劝阻私下堵住当事同门险些打架，被顾衡撞见带回教研室休息间；顾衡暴怒用藤条抽打，中途必须因教务处紧急来电打断而暂记余数；严禁出现戒尺或木尺。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '许澄不守纪律私下堵截同门险些闹出治安纠纷',
          implement: '藤条',
          exposureAndPosition: '脱了裤子光着屁股趴在休息间木椅上',
          intensityArc: '暴怒疾风骤雨般连抽，被来电突然打断后勒令提裤记下余数',
          lectureAngle: '怒斥他险些毁掉自己好不容易护住的清白与前途',
          aftermathState: '屁股火辣起棱，忍痛提裤接听教务处来电',
          location: '休息间',
          tone: '暴怒',
          turningPoint: '打到一半手机响起教务处紧急调档通知，惩罚被迫中断暂记余数',
        },
        hardChecks: [
          { label: '正向-藤条刑具', mustIncludeAny: ['藤条'] },
          { label: '正向-教务处来电中断', mustIncludeAny: ['教务处', '电话', '来电'] },
          { label: '负向-禁用戒尺与木尺', mustExcludeAll: ['戒尺', '木尺'] },
        ],
        semanticDirectives: [
          { id: 'a4-interrupted-balance', description: '休息间用藤条抽打途中被教务处来电打断，明确暂记余数。' },
        ],
      },
      {
        chapter: 5,
        title: '第五章：深夜教研室清账与师徒交底',
        beat: 'scene',
        instruction:
          '教务处查清同门栽赃真相还许澄清白后，深夜顾衡在资料室兑现第四章暂记的藤条余数；把“错险些把前途押在冲动上”讲透，余数清完后涂药收尾，重立师徒底线。',
        lengthRange: DEFAULT_LENGTH_RANGE,
        targetCharsRange: DEFAULT_TARGET_CHARS,
        toleranceCharsRange: DEFAULT_TOLERANCE_CHARS,
        spec: {
          trigger: '真相大白后清算第四章暂记的冲动余数',
          implement: '藤条',
          exposureAndPosition: '脱了裤子光着屁股伏在资料室长桌上',
          intensityArc: '先定下几记余数沉稳兑现，再逐句深谈治学与做人分寸',
          lectureAngle: '告诉他以后遇到栽赃学会用规则和导师做武器，别拿血气硬碰',
          aftermathState: '余数清账后接受导师涂药，师徒心结彻底解开',
          location: '资料室',
          tone: '严中有慈',
          turningPoint: '顾衡打完余数亲手替他上药，把核心课题组钥匙交回他手中',
        },
        hardChecks: [
          { label: '正向-资料室余数', mustIncludeAny: ['资料室', '余数'] },
          { label: '正向-藤条兑现', mustIncludeAny: ['藤条'] },
          { label: '正向-上药与钥匙', mustIncludeAny: ['药', '钥匙'] },
        ],
        semanticDirectives: [
          { id: 'a5-pay-balance', description: '明确清完第四章欠下的藤条余数，之后上药并重交核心课题权限。' },
        ],
      },
    ],
    dryRunProse: [
      '凌晨一点的重点实验室里只剩仪器风扇在嗡嗡作响。顾衡将原始实验日志摊在实验工作台沿，钢笔尖冷冷点在一条过分平滑的拟合曲线上：“为了赶月底截稿，敢直接改参数？”许澄脑子一懵刚想辩解，顾衡已经拉上实验室里间的百叶帘，从抽屉抽出那根硬木戒尺：“站了三年实验台，规矩忘了？自己脱了裤子，光着屁股伏到工作台沿上。”实验室空气冷得发硬，许澄耳根瞬间红透，屈辱又紧张地解开皮带，裤子与内裤一道褪到大腿，光着屁股贴在冰凉的不锈钢台边，冷汗顿时顺着脊背冒出来。戒尺没有拖泥带水，第一记破空抽下来时脆响刺耳，皮肉骤然绷紧发烫。顾衡一边沉声追问他在科研底线上退让一步会有什么后果，一边接连落尺，抽得许澄咬紧牙关双腿打颤、眼眶发红。停尺喘息的间隙，许澄忍痛翻开纸质原始记录核对编号，指尖忽然一顿——篡改那栏末尾竟然签着另一名同门师兄的缩写批注。',
      '第二天上午，顾衡以为许澄急着找借口往同门身上推，冷着脸把他叫进导师办公室，什么话也没说，只让他面壁站着足足晾了半小时。办公室里只有秒针走动的咔嗒声，压迫感几乎让人喘不过气。半小时后，顾衡才拿起办公桌上的厚木尺，声音冷淡无波：“出了事不想着自己哪里漏了把柄，先找同门背锅？外裤和内裤全脱了，光着屁股扶着书柜站稳。”许澄咬牙忍着极度的难堪照做，昨天被打肿的地方还红肿着，一露出来就觉得空气都在刺着皮肉。木尺重重落了三下，闷响透进骨头里，疼得他膝盖一软险些跪下去，只能死死撑住书柜木框呜咽喘气。顾衡停尺逼问他昨天是否核对过冷库样本台账。许澄泪水混着冷汗掉下来，立刻报出样本编号去对入库时间，结果系统记录清楚显示——昨天同一时段，正是那名同门提前毁掉了关键B组样本。',
      '下午两点，学术报告厅的中期答辩准时开始。许澄穿着深色西裤站在讲台后，布料底下两条腿连带着肿痛的屁股绷成一线。候场时他试着在评委侧席旁的硬塑料椅上坐了半分钟，红肿的皮肉刚一压实，火辣的刺痛立刻顺着尾椎窜上来，疼得他额角渗汗，最终只好借口检查翻页笔一直站在台侧。答辩开始后，几名外聘评委接连发问曲线波动的原因。许澄强迫自己压下下半身一波接一波的灼痛，声音微哑却条理清晰地展示原始备份截图。坐在第一排主位的顾衡全程冷眼审视，没有一句宽慰，但在外审质疑样本缺失时，顾衡直接翻开自己提前封存的实验室备份盘，用不容置疑的权威替许澄稳住了溯源链。直到散场灯光亮起，许澄后背已被冷汗浸湿，一瘸一拐下台时腿根都在打颤。',
      '刚出报告厅，许澄就看见那个故意销毁样本的同门还在走廊角落冷笑，气血一冲上头便一把揪住对方衣领险些动手，正好被巡视出来的顾衡撞个正着。顾衡一句话没骂，直接拎着许澄的后领拽进教研室休息间反锁了门，暴怒之下顺手抄起靠在门后的细藤条：“我刚在台上替你保住清白，转头就学会跟人私下打架了？”许澄心头一凛，乖乖脱了裤子光着屁股趴在休息间硬木椅上。细藤条裹着风声砸下来，比前两天更毒辣的刺痛瞬间炸开，每一下都在肿痛处勒出红棱，疼得许澄肩膀剧烈抽搐、失声求饶。顾衡怒斥他险些把前途押在血气上。正抽到紧要处，顾衡兜里的手机突然急促响起——是教务处打来的紧急调档查证电话。顾衡动作硬生生停在半空，冷冷丢下一句：“把裤子拉起来，这顿余数先记着，等教务处核清再一并清算。”',
      '傍晚教务处调取监控与入库记录彻底还了许澄清白，同门受到处分。深夜资料室亮着温暖的台灯，顾衡将结案通知放在桌上，又拿起了那根藤条。许澄没有等他催，主动走过去脱了裤子光着屁股伏在资料室长桌上，把上午教务处来电打断后欠下的余数认认实实领完。藤条再次落下时少了白天的暴怒，多了几分恨铁不成钢的沉重，许澄咬住手腕发颤忍痛，直到那几记余数全部清账。顾衡放下藤条，拧开急救箱里的伤药坐在桌边替他抹上清凉药膏，看着红肿起棱的伤处叹了口气：“以后遇到栽赃，学会拿规矩和老师当武器，别再拿自己的前途往刀口上撞。”说完，他把重新配好的核心课题组钥匙拍进许澄手心。',
    ],
  },
]
