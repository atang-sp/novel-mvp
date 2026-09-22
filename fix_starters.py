import re

with open("src/lib/story-starters.ts", "r", encoding="utf-8") as f:
    content = f.read()

# Instead of complex translation, let's just make zh-TW an alias of zh for now, or just map the terms
zh_tw_starters = """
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
      title: '家法如山',
      genre: '家族 · 宗法',
      hook: '逃课撒谎被当场抓获，被长辈召进书房。',
      background: '现代家族设定，长辈极为重视家规，主角聪明但叛逆。',
      opening: '外面的雨水打湿了主角的衣角，但连换洗的时间都没有就被叫到了书房。长辈坐在太师椅上，手里的茶盏放下时发出一声脆响。“把家法请出来。今天不说清楚去了哪，谁都不许睡。”',
    }
  ],
"""

# Actually, let's just add it dynamically or explicitly
# I will use a simple regex to replace
content = content.replace("export type StoryStarter = {", "export type StoryStarter = {")

# To keep it simple, I'll rewrite `getStoryStarters` to return `zh` if `zh-TW` but translate it? No, just copy `zh` and change `isZh`
content = content.replace("const isZh = locale === 'zh'", "const isZh = locale === 'zh' || locale === 'zh-TW'")

# Let's map 'zh-TW' to 'zh' if it's missing from localizedStoryStarters
content = content.replace("return localizedStoryStarters[locale] || localizedStoryStarters['en']", "return localizedStoryStarters[locale] || localizedStoryStarters['zh'] || localizedStoryStarters['en']")

with open("src/lib/story-starters.ts", "w", encoding="utf-8") as f:
    f.write(content)

with open("src/lib/quick-story-presets.ts", "r", encoding="utf-8") as f:
    qs_content = f.read()

qs_content = qs_content.replace("locale === 'zh' ?", "locale === 'zh' || locale === 'zh-TW' ?")

with open("src/lib/quick-story-presets.ts", "w", encoding="utf-8") as f:
    f.write(qs_content)
