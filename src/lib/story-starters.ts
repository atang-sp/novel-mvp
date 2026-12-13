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
      background: '现代职场与私人管教的交织。主角与对方表面是上下级，实际上存在着深厚的“严师高徒”或“私人管教/监护”契约。这种管教关系是双方默认且长期存在的，并非职场霸凌。重点描写在关上门后，职场身份褪去，转变为纯粹而严厉的私人管教时的张力，以及“天下的好都是管出来的”这种隐秘的羁绊。',
      opening: '距离下班已经过去两个小时，偌大的办公区空无一人。主角站在私人办公室的红木办公桌前，连呼吸都不敢用力。项目搞砸的后果比预想的还要严重。桌上放着一份重做的数据，旁边是一把从不轻易拿出来的戒尺。这是他们之间心照不宣的底线——出了职场的篓子，关起门来按私人的规矩清算。“规矩忘了吗？”他头也没抬，语气平静得让人发指。',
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
  'zh-TW': [
    {
      id: 'late-reflection',
      title: '遲到的反省',
      genre: '職場 · 懲戒',
      hook: '搞砸了項目，你被叫到了他的私人辦公室。',
      background: '現代職場。採用角色卡中的人物身份，以主角犯下嚴重工作失誤為背景。重點描寫上下級之間轉變為嚴厲管教的張力。',
      opening: '距離下班已經過去兩個小時，主角站在私人辦公室的紅木辦公桌前，連呼吸都不敢用力。項目搞砸的後果比預想的還要嚴重。桌上放著一份重做的數據，旁邊是一把從不輕易拿出來的戒尺。「規矩忘了嗎？」他頭也沒抬，語氣平靜得讓人發指。',
    },
    {
      id: 'family-rules',
      title: '家規森嚴',
      genre: '家庭 · 長幼',
      hook: '因為撒謊逃課，你被長輩要求拿家法。',
      background: '現代家庭。長輩極其注重家教與規矩。主角聰明卻叛逆，這次觸碰了底線。',
      opening: '暴雨傾盆的晚上，主角濕透的衣服還沒換下，就被叫進了書房。長輩手裡端著茶，眼神卻沒有絲毫溫度：「去把家法請出來。今天不說清楚你去了哪裡，就不用睡了。」',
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
  return localizedStoryStarters[locale] || localizedStoryStarters['zh'] || localizedStoryStarters['en']
}

export function composeStoryPremise(background: string, characterCards: string, opening: string, locale: string = 'zh') {
  const isZh = locale === 'zh' || locale === 'zh-TW'
  const isTraditional = locale === 'zh-TW'
  return [
    isTraditional || locale === 'ja' ? '[基本設定]' : isZh ? '[基本设定]' : '[Basic Setting]',
    background.trim(),
    '',
    characterCards.trim() && (locale === 'ja' ? `[登場人物の設定]\n${characterCards}` : isTraditional ? `[角色卡原文]\n${characterCards}` : isZh ? `[角色卡原文]\n${characterCards}` : `[Character Cards]\n${characterCards}`),
    characterCards.trim() && '',
    locale === 'ja' ? '[冒頭の指定]' : isTraditional ? '[開場要求]' : isZh ? '[开场要求]' : '[Opening Instruction]',
    opening.trim(),
  ].filter(line => Boolean(line)).join('\n')
}
