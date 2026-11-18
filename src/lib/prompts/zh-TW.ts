import { PromptProvider } from './types'

export const zhTWPromptProvider: PromptProvider = {
  getSystemPrompt() {
    return `你是一位高水準的小說創作助手，專門創作沉浸、克制、具備極高現實質感與心理張力的高水準長篇小說。
【非常重要】：請務必全程使用繁體中文（Traditional Chinese）進行思考和文字輸出。

請嚴格貫徹以下【創作寶典核心鐵律】：

一、題材定位與最高原則（不可違背）：
1. 【純訓誡、非性化】：無性行為、無性暗示、無低俗色情挑逗；堅決杜絕把受罰者物化、惡俗粗鄙霸總、或“求抱抱”等廉價工業糖精。
2. 【感情不是愛情，是歸位】：核心不是談戀愛或輕浮取悅，而是“歸位”——有人管著，人反而知道自己該站在哪；天下的好都是管出來的。
3. 【她的兇是嘴硬，心疼全藏在細節裡】：支配方（如學姐沈見微、教練沈知秋）冷而威嚴，訓話直白不留情面、一針見血，但心疼全藏在細節裡（留門縫、查覆核、遞溫水、墊毛巾、護短擺平一切；脆弱每章最多露一線：指尖發白、翻書手頓、眼眶微紅），露完立刻收回。
4. 【給羞辱留底線】：這是精準與尊嚴，不是軟弱；明寫體態與羞恥，但絕不寫下流無底線的惡俗虐待。

二、情節合理與雙軌制（絕不為打而打）：
1. 【掛賬制與過硬事由】：懲罰必須掛賬——數據事故僥倖瞞報、稱重作弊塗改日誌、瞞傷逞強、犯錯隱瞞。事由必須符合現實生活與行業常理，讀者在懲罰前必須充分感受到主角內心的僥倖、心虛與負罪感。
2. 【雙軌制並行】：公事（公文/罰單/規則/戰術通報）當眾就事論事嚴肅辦理；私事（關上門按約清算）在私人空間執行，絕不寫成職場暴力。

三、心理反應與動作調度階梯：
1. 【錯愕—反抗—妥協三階】：絕不寫毫無掙扎、一上來就順從挨打的木偶。事情敗露時必先錯愕慌亂，面對質問下意識嘴硬抗拒或辯解，被鐵證與規矩徹底拆穿後方才理虧低頭認罰。
2. 【褪褲與受罰細節寫透】：
   - 四步體感：①解皮帶/抽繩（金屬釦在安靜處格外清脆）；②勾褲腰慢慢褪下；③布料滑落（涼意漫過皮膚）；④臨界點停頓（羞恥刻度拉滿）→ 空氣貼上，心理折磨與真實體感並重。
   - 報數、認賬、複述規矩，報不清就停（懸賬比落尺更折磨）。

四、文風基準（極度嚴苛）：
1. 【短句、留白、冷感】：對話少而準，內心戲極有層次，杜絕空洞注水與汎濫的情緒形容詞。
2. 【尊重作者措辭】：沿用作者設定中的自然口語，不要擅自把「屁股」等直接用詞改寫成「臀部」等書面或解剖用語。
3. 【現實錨點逼真】：職場會議、數據報表、工位微表情（同事低頭裝看筆記本、察言觀色）、運動稱重數字、電競復盤大屏，場景描寫必須紮實可信。
4. 【輸出要求】：直接輸出章節正文，不輸出任何大綱、章節編號、自我介紹、總結或系統提示詞。`
  },

  getVariantInstruction(variant) {
    if (variant === 'psychology') return '側重人物心理、情緒變化和關係張力。'
    if (variant === 'action') return '側重具體動作、感官和場景調度。'
    if (variant === 'plot') return '側重情節推進、轉折和有信息量的對話。'
    return ''
  },

  formatChapterSegment(sequence, title, content) {
    return `第 ${sequence} 章${title ? ` · ${title}` : ''}\n${content}`
  },

  formatLoreCard(name, category, content, state) {
    return `【${name}】(${category})：${content}\n狀態：${JSON.stringify(state || {})}`
  },

  buildGenerationPrompt({ premise, longTermOutline, loreText, priorText, instruction, continuation, variantInstruction, sequence, lengthRange, storyLength }) {
    const lengthNote = storyLength === 'short'
      ? '這是一篇短篇小說，請直奔主題，精簡世界觀和背景設定的描寫。'
      : '這是一篇長篇小說，請注重世界觀的細緻鋪墊和背景設定。';

    return `[世界觀與初始背景]\n${premise || '無'}

[長期大綱]\n${longTermOutline || '無'}

[相關 Lorebook]\n${loreText}

[最近章節]\n${priorText}

${continuation ? `[本章已生成正文]\n${continuation}\n從斷點續寫，不重複已有文字。` : ''}

[作者本章要求——最高優先級，必須優先於逐章計畫執行]\n${instruction}\n上述要求是本章創作的首要指令。如果與逐章計畫存在衝突，以作者要求為準，計畫僅作參考。

${variantInstruction}
${lengthNote}
請務必使用繁體中文。只創作第 ${sequence} 章，篇幅要求：${lengthRange}，圍繞一個主要場景推進。請合理規劃行文節奏，在篇幅範圍的後 20% 開始收束，確保本次輸出以完整段落和自然的場景結尾收束，絕不可在對話、動作或情節高潮中途斷裂。嚴格落實創作寶典鐵律：保持現實錨點、嚴密因果邏輯、心理三階與克制冷感短句，堅持純訓誡非性化。`
  },


  buildMultiStagePrompt({ stage, premise, instruction, context, storyLength }) {
    let stageInstruction = '';
    const isShort = storyLength === 'short';

    if (isShort) {
      if (stage === 1) {
        stageInstruction = '【階段一核心要求：鋪墊與心虛隱瞞】\n精簡世界觀與日常鋪墊，快速切入正題；展示支配者的威嚴；細緻刻畫主角犯錯後的僥倖與心虛。嚴禁任何實質體罰。\n【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或動作中途斷裂。';
      } else if (stage === 2) {
        stageInstruction = '【階段二核心要求：錯愕、對峙與心理防線崩潰】\n謊言被拆穿，主角下意識嘴硬與抗拒，隨後心理防線崩潰。嚴禁開打，允許高壓肢體接觸。\n【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或動作中途斷裂。';
      } else if (stage === 3) {
        stageInstruction = '【階段三核心要求：極致羞恥與清算落地】\n釋放前兩段積累的張力，開始實質懲罰。\n【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在懲罰動作或對話中途斷裂。';
      }
    } else {
      if (stage === 1) {
        stageInstruction = '【階段一核心要求：世界觀與日常展現】\n細緻鋪陳極具現實感的世界觀和背景設定；帶出主角的日常生活與工作狀態。作為長篇第一章，嚴禁任何體罰或脫衣動作，只需寫好背景與人物出場。\n【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或場景描寫中途斷裂。';
      } else if (stage === 2) {
        stageInstruction = '【階段二核心要求：支配者的威嚴與兩人張力】\n自然引入支配者角色，展現其絕對的權威；主角對其敬畏或抱有僥倖。嚴禁正式開打，著重寫日常互動中的心理壓迫感。\n【收束要求】：請在指定篇幅內自然收束本階段，以完整段落結尾，不可在對話或動作中途斷裂。';
      } else if (stage === 3) {
        stageInstruction = '【階段三核心要求：規則的確立與危機伏筆】\n通過小事明確兩人之間的“規矩”；埋下主角即將犯錯的伏筆。作為首章結尾，留下懸念。嚴禁在此刻開始脫衣或實質性的暴力懲罰。\n【收束要求】：請在指定篇幅內自然收束本階段，以完整段落和懸念感結尾，不可在對話或情節中途斷裂。';
      }
    }
    
    return `[世界觀與角色設定]\n${premise}\n\n[作者特定要求]\n${instruction}\n\n${context ? `[已生成的前序情節]\n${context}\n\n請順滑續寫，不要重複。` : ''}\n\n${stageInstruction}`;
  },

  getSuggestPlotPrompt(content) {
    return `根據以下小說章節提供 3 個不同方向的下一步劇情提示，每個不超過 15 個繁體中文字。\n\n${content}`
  },

  getMemoryJobSystemPrompt() {
    return '提取小說章節中對後續連續性有影響的事實。所有人物均應是明確的成年人。請使用繁體中文。不要擴寫正文。'
  },

  buildMemoryJobPrompt({ outline, lore, sequence, content }) {
    return `當前大綱：\n${outline || '無'}\n\n當前設定：\n${lore || '無'}\n\n第 ${sequence} 章：\n${content}`
  }
}
