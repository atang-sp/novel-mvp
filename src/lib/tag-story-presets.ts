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
      { id: 'military', label: '军营铁血', prompt: '军警或特殊部队背景。军法如山，绝对服从命令是唯一准则。' }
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
      { id: 'volatile', label: '喜怒无常', prompt: '施罚者脾气难以捉摸，上一秒还在微笑，下一秒可能就会因为一个眼神而暴怒降罚。' }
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
      { id: 'rebellious', label: '桀骜不驯', prompt: '受罚者像一匹野马，时常主动挑衅规矩，非得被彻底打疼了、剥夺了尊严才会低头。' }
    ]
  },
  {
    id: 'conflict',
    label: '核心错因',
    description: '引发本次惩罚的原因（可多选）',
    multiSelect: true,
    options: [
      { id: 'betrayal', label: '欺瞒与背叛', prompt: '受罚者向对方撒了一个自以为天衣无缝的谎言，或隐瞒了重大事件，结果东窗事发。' },
      { id: 'disrespect', label: '态度不敬', prompt: '受罚者在语言或行为上严重顶撞了对方，挑战了上位者的绝对权威。' },
      { id: 'failure', label: '严重失职', prompt: '由于态度散漫或过度自信，受罚者导致了不可挽回的重大损失或任务失败。' },
      { id: 'protect_others', label: '为保他人犯规', prompt: '受罚者为了保护同伴或无辜者，故意违反了铁律，属于“明知故犯”。' }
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
      { id: 'mirror_room', label: '满是镜子', prompt: '受罚者被迫面对镜子，清楚地看着自己难堪的姿态和生理反应。' }
    ]
  },
  {
    id: 'shame',
    label: '羞耻感侧重',
    description: '契合专属规范（可多选）',
    multiSelect: true,
    options: [
      { id: 'naked', label: '身体直白暴露', prompt: '要求极其详尽地描写脱去衣物的过程，绝不使用委婉词汇，必须直白写出光着身子受罚的屈辱，受罚者必须自己动手暴露。' },
      { id: 'verbal_shame', label: '言语摧毁', prompt: '施罚者在身体责罚的同时，用最诛心的话语粉碎受罚者的自尊，强迫其大声复述规矩或认错。' },
      { id: 'waiting', label: '晾晒与等待', prompt: '不急于动手，而是让受罚者保持屈辱的姿势长时间等待，描写空气的触感和未知的恐慌。' }
    ]
  }
]

export function buildTagStoryPrompt(selectedIds: string[], bookTitle: string, notes: string): string {
  const promptParts = [
    `【纯训诫声明】无性行为暗示。请严格遵守《专属规范》，绝不委婉，过程详尽，拒绝套路化流水线剧情。`,
    `请基于以下标签组合，为小说创作第一章：`
  ]
  
  tagCategories.forEach(category => {
    const selectedOptions = category.options.filter(opt => selectedIds.includes(opt.id))
    if (selectedOptions.length > 0) {
      promptParts.push(`\n[${category.label}]:`)
      selectedOptions.forEach(opt => {
        promptParts.push(`- ${opt.prompt}`)
      })
    }
  })

  if (bookTitle) {
    promptParts.push(`\n小说标题（参考）：${bookTitle}`)
  }

  if (notes) {
    promptParts.push(`\n用户额外要求：${notes}`)
  }

  promptParts.push(`\n请直接开始写正文情节，不要输出标签分析，也不要输出多余的寒暄。`)

  return promptParts.join('\n')
}

export function getTagCategories(locale = 'zh'): TagCategory[] {
  const t = (key: string) => getLocalizedMessage(locale, 'TagWizard', key)
  return tagCategories.map(category => ({ ...category, label: t('category_' + category.id), description: t(category.multiSelect ? 'multi' : 'single'), options: category.options.map(option => ({ ...option, label: t('option_' + option.id) })) }))
}
