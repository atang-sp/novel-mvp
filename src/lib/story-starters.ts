export type StoryStarter = {
  id: string
  title: string
  genre: string
  hook: string
  background: string
  opening: string
}

// Original starter examples; these are not imported from the user's ChatGPT history.
export const storyStarters: StoryStarter[] = [
  {
    id: 'project-review',
    title: '复盘会前十分钟',
    genre: '职场 · 信任',
    hook: '汇报马上开始，你却发现自己隐瞒的小问题已经藏不住了。',
    background: '现代职场故事。采用角色卡中的人物身份和关系，以一次项目复盘展开，重点写责任、坦诚与信任的变化。',
    opening: '距离项目复盘还有十分钟，主角发现汇报材料里的关键数据对不上。走廊那头，负责人的办公室门还开着。主角拿着两份不同版本的报表，迟迟没有敲门。以这次抉择作为第一章开场，先写怎样承认问题、一起处理现实后果。',
  },
  {
    id: 'first-training',
    title: '第一次走进拳馆',
    genre: '成长 · 师徒',
    hook: '你以为只是办张健身卡，教练却先问了一个答不上来的问题。',
    background: '现代城市的业余拳馆。主角是希望改变生活状态的成年上班族。使用角色卡里的教练和伙伴，写训练日常、坚持与信任。',
    opening: '加班后的主角走进即将打烊的拳馆，本想问价格就走。教练递来一副旧手套，问：“你为什么想练？”主角准备好的漂亮话突然说不出口。从这次试课开始，用动作、对话和训练后的疲惫展现人物，不急着跳到比赛。',
  },
  {
    id: 'rainy-reunion',
    title: '雨夜重逢',
    genre: '都市 · 重逢',
    hook: '多年未见的人，在最后一班车停运的夜晚出现。',
    background: '故事发生在一座沿海城市。两位成年主角曾因一场误会分开，彼此都以为对方早已放下。叙事细腻克制，通过对话和小动作呈现关系变化。',
    opening: '暴雨让末班车停运。主角站在车站檐下，手机只剩最后一点电。多年未见的旧识撑伞出现，第一句话却是：“你还住在原来的地方吗？”从这次意外碰面展开第一章，逐步露出当年误会的线索。',
  },
  {
    id: 'unexpected-partner',
    title: '临时搭档',
    genre: '职场 · 势均力敌',
    hook: '最不想合作的人，成了唯一能帮你的人。',
    background: '一家设计工作室正在争取决定存亡的项目。两位成年主角专业能力相当，却有截然不同的处事方式；关系从互相质疑，逐渐走向理解与信任。',
    opening: '正式提案前一晚，项目负责人突然退出。主角推开会议室的门，发现唯一留下来救场的人正是自己一直针锋相对的同事。对方把一杯还热着的咖啡推过来：“先别吵，天亮之前把它做完。”从这场被迫合作开始。',
  },
  {
    id: 'unopened-letter',
    title: '迟到的来信',
    genre: '悬疑 · 旧事',
    hook: '一封不该寄到的信，写着只有你知道的秘密。',
    background: '主角因整理家中旧物回到久未居住的小城。旧友、邻居与一桩被遗忘的往事逐渐交织。以人物选择推动悬念，不依赖突然出现的新设定解释谜团。',
    opening: '搬回老宅的第一天，主角在空了多年的信箱里发现一封新信。信中只有一句话：“那天晚上，你并不是最后一个离开的人。”落款却属于一个早已失联的人。先写发现信件及第一次求证，不在第一章揭开全部真相。',
  },
  {
    id: 'mountain-inn',
    title: '风雪留客',
    genre: '古风 · 同行',
    hook: '风雪封山，一件失物让陌生人不得不结伴。',
    background: '架空古代，两位成年旅人各有必须赶路的理由。一人谨慎寡言，一人善于周旋；若提供角色卡，则以角色卡中的身份和性格为准。故事重视旅途细节与人物信任的建立。',
    opening: '大雪封住山路，主角投宿在仅剩一间客房的驿站。深夜，一位同行旅客敲响房门，拿出主角本该贴身保管的信物：“有人把它落在了后院。”从信物的来历展开对话，让两人的目标产生交集。',
  },
]

export function composeStoryPremise(background: string, characterCards: string, opening: string) {
  return [
    background.trim() && `[故事背景与补充要求]\n${background}`,
    characterCards.trim() && `[角色卡原文]\n${characterCards}`,
    opening.trim() && `[第一章开场]\n${opening}`,
  ].filter(Boolean).join('\n\n')
}
