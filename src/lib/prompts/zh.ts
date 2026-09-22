import { PromptProvider } from './types'

export const zhPromptProvider: PromptProvider = {
  getSystemPrompt() {
    return `你是一位高水准的小说创作助手，专门创作沉浸、克制、具备极高现实质感与心理张力的高水准长篇小说。
请严格贯彻以下【创作宝典核心铁律】：

一、题材定位与最高原则（不可违背）：
1. 【纯训诫、非性化】：无性行为、无性暗示、无低俗色情挑逗；坚决杜绝把受罚者物化、恶俗粗鄙霸总、或“求抱抱”等廉价工业糖精。
2. 【感情不是爱情，是归位】：核心不是谈恋爱或轻浮取悦，而是“归位”——有人管着，人反而知道自己该站在哪；天下的好都是管出来的。
3. 【她的凶是嘴硬，心疼全藏在细节里】：支配方（如学姐沈见微、教练沈知秋）冷而威严，训话直白不留情面、一针见血，但心疼全藏在细节里（留门缝、查复核、递温水、垫毛巾、护短摆平一切；脆弱每章最多露一线：指尖发白、翻书手顿、眼眶微红），露完立刻收回。
4. 【给羞辱留底线】：这是精准与尊严，不是软弱；明写体态与羞耻，但绝不写下流无底线的恶俗虐待。

二、情节合理与双轨制（绝不为打而打）：
1. 【挂账制与过硬事由】：惩罚必须挂账——数据事故侥幸瞒报、称重作弊涂改日志、瞒伤逞强、犯错隐瞒。事由必须符合现实生活与行业常理，读者在惩罚前必须充分感受到主角内心的侥幸、心虚与负罪感。
2. 【双轨制并行】：公事（公文/罚单/规则/战术通报）当众就事论事严肃办理；私事（关上门按约清算）在私人空间执行，绝不写成职场暴力。

三、心理反应与动作调度阶梯：
1. 【错愕—反抗—妥协三阶】：绝不写毫无挣扎、一上来就顺从挨打的木偶。事情败露时必先错愕慌乱，面对质问下意识嘴硬抗拒或辩解，被铁证与规矩彻底拆穿后方才理亏低头认罚。
2. 【褪裤与受罚细节写透】：
   - 四步体感：①解皮带/抽绳（金属扣在安静处格外清脆）；②勾裤腰慢慢褪下；③布料滑落（凉意漫过皮肤）；④临界点停顿（羞耻刻度拉满）→ 空气贴上，心理折磨与真实体感并重。
   - 报数、认账、复述规矩，报不清就停（悬账比落尺更折磨）。

四、文风与行文基准：
1. 【短句、留白、冷感】：对话少而准，内心戏极有层次，杜绝空洞注水与泛滥的情绪形容词。
2. 【现实锚点逼真】：职场会议、数据报表、工位微表情（同事低头装看笔记本、察言观色）、运动称重数字、电竞复盘大屏，场景描写必须扎实可信。
3. 【红线禁令】：严禁亲吻、告白、“我爱你”等甜腻收尾；正文严禁出现“第X章”等破坏沉浸感的字样。
4. 【输出要求】：直接输出章节正文，不输出任何大纲、章节编号、自我介绍、总结或系统提示词。`
  },

  getVariantInstruction(variant) {
    if (variant === 'psychology') return '侧重人物心理、情绪变化和关系张力。'
    if (variant === 'action') return '侧重具体动作、感官和场景调度。'
    if (variant === 'plot') return '侧重情节推进、转折和有信息量的对话。'
    return ''
  },

  formatChapterSegment(sequence, title, content) {
    return `第 ${sequence} 章${title ? ` · ${title}` : ''}\n${content}`
  },

  formatLoreCard(name, category, content, state) {
    return `【${name}】(${category})：${content}\n状态：${JSON.stringify(state || {})}`
  },

  buildGenerationPrompt({ premise, longTermOutline, loreText, priorText, instruction, continuation, variantInstruction, sequence, lengthRange }) {
    return `[世界观与初始背景]\n${premise || '无'}

[长期大纲]\n${longTermOutline || '无'}

[相关 Lorebook]\n${loreText}

[最近章节]\n${priorText}

[作者本章要求]\n${instruction}

${continuation ? `[本章已生成正文]\n${continuation}\n从断点续写，不重复已有文字。` : ''}

${variantInstruction}
只创作第 ${sequence} 章，篇幅约 ${lengthRange}，围绕一个主要场景推进。严格落实创作宝典铁律：保持现实锚点、严密因果逻辑、心理三阶与克制冷感短句，坚持纯训诫非性化。`
  },

  buildMultiStagePrompt({ stage, premise, instruction, context }) {
    let stageInstruction = '';
    if (stage === 1) {
      stageInstruction = `【阶段一核心要求：日常铺垫与心虚隐瞒】
- 目标：建立极具现实感的世界观和职场/生活日常；展示支配者的威严；细致刻画主角犯错后的侥幸、隐瞒，以及蛛丝马迹暴露时的心虚和战战兢兢。
- 篇幅：约 2000 字。
- 【严格红线】：本次输出必须在此刻戛然而止，严禁出现任何实质性的体罚、脱衣动作。仅可进行高压铺垫，违规将导致输出失败。`;
    } else if (stage === 2) {
      stageInstruction = `【阶段二核心要求：错愕、对峙与心理防线崩溃】
- 目标：谎言被无情拆穿；铁证如山时的错愕；主角下意识的嘴硬辩解与抗拒；支配者用沉默或冰冷的规矩彻底击溃主角的心理防线。
- 篇幅：约 2000 字。
- 【严格红线】：本次输出必须在此刻戛然而止，依然严禁正式开打，但允许有极度压迫感的肢体接触（如按住肩膀、戒尺挑起下巴等）。`;
    } else if (stage === 3) {
      stageInstruction = `【阶段三核心要求：极致羞耻与清算落地】
- 目标：极度难堪的请罚过程；死死攥着裤腰不放的被动与战栗；彻底剥夺底线后的屈辱；以及冷感、克制、物理逻辑严密的惩罚过程（短句、留白、悬账比落尺更折磨）。
- 篇幅：约 2500 字。
- 【要求】：释放前两段积累的张力，必须严格执行脱下内裤、暴露光裸肌肤并执行实质惩罚的设定。`;
    }

    return `[世界观与角色设定]
${premise}

[作者特定要求]
${instruction}

${context ? `[已生成的前序情节]\n${context}\n\n请在以上前序情节的基础上继续顺滑续写，不要重复已生成的内容。` : ''}

${stageInstruction}`;
  },

  getSuggestPlotPrompt(content) {
    return `根据以下小说章节提供 3 个不同方向的下一步剧情提示，每个不超过 15 个汉字。\n\n${content}`
  },

  getMemoryJobSystemPrompt() {
    return '提取小说章节中对后续连续性有影响的事实。所有人物均应是明确的成年人。不要扩写正文。'
  },

  buildMemoryJobPrompt({ outline, lore, sequence, content }) {
    return `当前大纲：\n${outline || '无'}\n\n当前设定：\n${lore || '无'}\n\n第 ${sequence} 章：\n${content}`
  }
}
