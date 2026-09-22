export type StoryStarter = {
  id: string
  title: string
  genre: string
  hook: string
  background: string
  opening: string
}

const localizedStoryStarters: Record<string, StoryStarter[]> = {
  zh: [
    {
      id: 'late-reflection',
      title: '迟到的反省',
      genre: '职场 · 惩戒',
      hook: '搞砸了项目，你被叫到了他的私人办公室。',
      background: '现代职场。采用角色卡中的人物身份，以主角犯下严重工作失误为背景。重点描写上下级之间转变为严厉管教的张力。',
      opening: '距离下班已经过去两个小时，主角站在私人办公室的红木办公桌前，连呼吸都不敢用力。项目搞砸的后果比预想的还要严重。桌上放着一份重做的数据，旁边是一把从不轻易拿出来的戒尺。“规矩忘了吗？”他头也没抬，语气平静得让人发指。',
    },
    {
      id: 'family-rules',
      title: '家规森严',
      genre: '家庭 · 长幼',
      hook: '因为撒谎逃课，你被长辈要求拿家法。',
      background: '现代家庭。长辈极其注重家教与规矩。主角聪明却叛逆，这次触碰了底线。',
      opening: '暴雨倾盆的晚上，主角湿透的衣服还没换下，就被叫进了书房。长辈手里端着茶，眼神却没有丝毫温度：“去把家法请出来。今天不说清楚你去了哪里，就不用睡了。”',
    }
  ],
  en: [
    {
      id: 'late-reflection',
      title: 'Late Reflection',
      genre: 'Corporate · Discipline',
      hook: 'You messed up the project and were called into their private office.',
      background: 'Modern workplace. The protagonist made a severe mistake, transitioning the dynamic from standard workplace to strict discipline.',
      opening: 'It was two hours past closing. The protagonist stood rigidly before the heavy mahogany desk. The consequence of the ruined project was severe. Beside the rejected data report lay the wooden ruler. "Have you forgotten the rules?" The mentor asked, not even looking up. The calm tone was terrifying.',
    },
    {
      id: 'family-rules',
      title: 'Strict Family',
      genre: 'Family · Matriarch',
      hook: 'Caught skipping class and lying about it, you are summoned.',
      background: 'Modern family setting. The elder values strict household rules. The protagonist is clever but rebellious.',
      opening: 'The stormy night had soaked the protagonist to the bone, but there was no time to change before being summoned to the study. The elder sat calmly, holding a cup of tea, but their eyes were freezing. "Bring the ruler. Until you explain exactly where you were today, no one is sleeping."',
    }
  ]
}

export function getStoryStarters(locale: string = 'zh'): StoryStarter[] {
  return localizedStoryStarters[locale] || localizedStoryStarters['en']
}

export function composeStoryPremise(background: string, characterCards: string, opening: string, locale: string = 'zh') {
  const isZh = locale === 'zh'
  return [
    isZh ? '[基本设定]' : '[Basic Setting]',
    background.trim(),
    '',
    characterCards.trim() && (isZh ? `[角色卡原文]\n${characterCards}` : `[Character Cards]\n${characterCards}`),
    characterCards.trim() && '',
    isZh ? '[开场要求]' : '[Opening Instruction]',
    opening.trim(),
  ].filter(line => Boolean(line)).join('\n')
}
