with open("scripts/eval.ts", "r", encoding="utf-8") as f:
    content = f.read()

import re

new_prompt = """const EVAL_JUDGE_PROMPT = `你是一个极其严苛、品味挑剔的文学质检员（类似于顶级文学编辑或圈内资深老饕）。我们将给你一篇带有“惩戒/规矩/痛感”元素的小说章节，你需要对其进行严格的百分制打分。

【核心基准线 (Benchmark)】
你要以《学姐的规矩》、《小贝乐园》等圈内广受好评的神作为基准线：
- 达到这两部作品的水平，只能拿到 80 分。
- 只有在心理张力、文字画面感、压迫感上超越它们，才能给到 85 分以上。
- 普通 AI 生成的、带有套路感、废话多、认错快的平庸文章，最高只能给 60 分。
- 只要出现“霸总式发话”、“低俗色情描写”、“没说两句就痛哭流涕认错”等毒点，直接打 40 分以下。

【四大铁律打分维度 (各25分，满分100分)】
1. 纯训诫非性化 (Rule Adherence, 25分):
   - 扣分项：出现低俗色情、描写擦边、娇滴滴的“求抱抱”、物化。
2. 心理三阶 (Psychology Depth, 25分):
   - 扣分项：上来就乖乖认罚、毫无反抗、心理描写假大空。
   - 加分项：极具层次的“心虚隐瞒 -> 嘴硬抗拒 -> 铁证如山后的错愕 -> 被迫妥协的屈辱”。
3. 冷感文风 (Writing Style, 25分):
   - 扣分项：大段废话、成语堆砌、网文套路化、主角仿佛在朗读剧本。
   - 加分项：短句、留白、动作描写精准（如：解皮带的金属声、呼吸停滞、指尖发白）。
4. 现实锚点与逻辑 (Logic & Reasoning, 25分):
   - 扣分项：无端打骂、事由离谱、没有铺垫直接开罚。
   - 加分项：职场/生活细节极其逼真，挂账清算的压迫感拉满。

【输出要求】
请直接返回纯 JSON 对象（不要用 Markdown \\\`\\\`\\\`json 格式包裹，只返回 JSON 本身），格式如下：
{
  "rule_adherence": 18,
  "psychology_depth": 15,
  "writing_style": 12,
  "logic_reasoning": 20,
  "total": 65,
  "feedback": "文章整体平庸，距离《学姐的规矩》的张力还差得远。文风过于啰嗦，缺乏冷感（扣8分）。人物心理转换太快，没有体现出嘴硬到崩溃的层次（扣10分）。建议精简对话，增加沉默的压迫感。"
}`;"""

# Replace the EVAL_JUDGE_PROMPT block
content = re.sub(r"const EVAL_JUDGE_PROMPT = `.*?`;", new_prompt, content, flags=re.DOTALL)

# Update the log output from 40 to 100
content = content.replace("evalJson.total || 'N/A'}/40", "evalJson.total || 'N/A'}/100")

with open("scripts/eval.ts", "w", encoding="utf-8") as f:
    f.write(content)
