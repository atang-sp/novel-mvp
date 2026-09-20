export type CharacterPreset = {
  id: string
  name: string
  avatar: string
  tags: string[]
  shortDesc: string
  prompt: string
}

export type OpeningPreset = {
  id: string
  label: string
  prompt: string
}

export const characterPresets: CharacterPreset[] = [
  {
    id: 'senpai_strict',
    name: '林学姐',
    avatar: '📚',
    tags: ['清冷', '严格', '外冷内热'],
    shortDesc: '学生会纪检部长，对规矩一丝不苟，但似乎对你有特别的关注。',
    prompt: '【人物设定：林学姐】\n身份：高三学生会纪检部部长。\n性格：清冷、严格、不苟言笑。但在主角遇到真正困难时，会用极其别扭的方式伸出援手。她随身携带一本处分记录本，对规矩看积极重。\n外貌：黑长直，常佩戴一副银边眼镜，眼神锐利。'
  },
  {
    id: 'curator_mysterious',
    name: '馆长',
    avatar: '🕰️',
    tags: ['神秘', '优雅', '腹黑'],
    shortDesc: '旧书馆的神秘主理人，知晓许多不为人知的秘密。',
    prompt: '【人物设定：神秘馆长】\n身份：旧城偏僻图书馆的主理人。\n性格：慵懒、优雅，说话总是带着三分笑意和七分深意。表面上对什么都漠不关心，实际上把控着全局。\n外貌：常穿着一身复古的深色长风衣，喜欢端着一杯红茶坐在落地窗前。'
  },
  {
    id: 'childhood_friend',
    name: '苏青青',
    avatar: '☀️',
    tags: ['元气', '青梅竹马', '直球'],
    shortDesc: '从小一起长大的青梅竹马，永远充满活力。',
    prompt: '【人物设定：苏青青】\n身份：主角的邻居兼青梅竹马。\n性格：阳光开朗，大大咧咧，经常不敲门就闯入主角房间。对主角有着天然的占有欲，但自己却毫无察觉。\n外貌：短发，经常穿着运动服或宽大的T恤，笑容极具感染力。'
  }
]

export const openingPresets: OpeningPreset[] = [
  {
    id: 'daily',
    label: '日常相遇',
    prompt: '【开场指令】第一章从主角在一个平常的午后与该角色发生了一次日常却略带误会的相遇开始，描写环境氛围和双方的第一反应。'
  },
  {
    id: 'suspense',
    label: '悬疑开端',
    prompt: '【开场指令】第一章从主角无意中撞见该角色正在进行某项“不为人知”或“打破常规”的秘密举动开始，制造悬念和紧张感。'
  },
  {
    id: 'conflict',
    label: '直接冲突',
    prompt: '【开场指令】第一章直接从双方因为某件小事发生激烈的口角或观念冲突开始，通过火药味十足的对话展现角色的性格张力。'
  }
]
