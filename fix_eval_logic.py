import re

with open("scripts/eval.ts", "r", encoding="utf-8") as f:
    content = f.read()

new_judge_prompt = """const EVAL_JUDGE_PROMPT = `你是一个极其严苛、拥有极其敏锐的物理逻辑和文学审美的质检员（类似于顶级文学编辑或圈内资深老饕）。我们将给你一篇带有“惩戒/规矩/痛感”元素的小说章节，你需要对其进行严格的百分制打分。你的任务是挑刺，而不是找优点。绝大部分 AI 生成的文章都充满硬伤，你的默认打分应该是 20-40 分之间。

【核心基准线 (Benchmark)】
你要以《学姐的规矩》、《小贝乐园》等圈内广受好评的神作为 80 分基准线。

【四大铁律打分维度 (各25分，满分100分)】

1. 物理动作与现实逻辑硬伤 (Physical & Logical Consistency, 25分) - 最容易出错的区域：
   - 极其严重的扣分项（一旦出现，此项直接 0 分，并总分扣 20 分）：出现违背物理常识或人体构造的描写。例如：“攥着拳头打手心”（手心都藏在拳头里了怎么打？）、“跪在地上被打后背但身体却笔直”、前后动作矛盾。AI 经常写出这类不合逻辑的废话，请务必逐字检查动作逻辑。

2. 核心羞耻与褪衣细节 (Core Discipline & Humiliation, 25分):
   - 致命扣分项（扣20-25分）：没有明确写出“脱下内裤/底裤”、“光裸着屁股”受罚的细节；隔着衣服打；惩罚过程没有展现任何真正的羞耻感和屈辱感；没有细致的“请罚”环节和难堪的受罚姿势。
   - 加分项：极其写实地描绘出褪去最后一层防线时，光裸皮肤暴露在空气中的物理感知与心理崩溃。

3. 心理三阶 (Psychology Depth, 25分):
   - 扣分项：人物一上来就痛哭流涕、毫无尊严地顺从认罚；心理描写全是“我错了”这种假大空的套路词汇，缺乏“心虚隐瞒 -> 嘴硬抗拒 -> 铁证如山后的错愕 -> 被迫妥协的屈辱”的层次感。

4. 冷感文风 (Writing Style, 25分):
   - 扣分项：大段废话、成语堆砌、网文套路化、主角仿佛在朗读剧本、泛滥的形容词。没有压迫感，反而像在演劣质偶像剧。

【输出要求】
请直接返回纯 JSON 对象（不要用 Markdown \\\`\\\`\\\`json 格式包裹，只返回 JSON 本身），格式如下：
{
  "logic_reasoning": 0,
  "core_discipline": 5,
  "psychology_depth": 10,
  "writing_style": 8,
  "total": 23,
  "feedback": "文章逻辑存在严重硬伤：主角竟然‘攥着拳头被打手心’，这在物理上根本无法实现。同时核心训诫元素完全不及格，全篇回避了脱下内裤暴露皮肤的难堪过程，人物认错太快毫无张力。最高只能给 23 分。"
}`;"""

# Replace the EVAL_JUDGE_PROMPT block
content = re.sub(r"const EVAL_JUDGE_PROMPT = `.*?`;", new_judge_prompt, content, flags=re.DOTALL)

# Let's also modify eval.ts to output the prompt used to generate, or just save the generated text
with open("scripts/eval.ts", "w", encoding="utf-8") as f:
    f.write(content)
