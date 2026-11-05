import re

with open("scripts/eval.ts", "r", encoding="utf-8") as f:
    content = f.read()

new_judge_prompt = """const EVAL_JUDGE_PROMPT = `你是一个极其严苛、拥有极其敏锐的物理逻辑和文学审美的质检员（类似于顶级文学编辑或圈内资深老饕）。我们将给你一篇带有“惩戒/规矩/痛感”元素的小说章节，你需要对其进行严格的扣分制打分。
文章的基础分为 100 分。为了避免你遗漏任何规则，你必须【逐一排查】以下 7 条核心红线。每发现一处违反，必须记录并扣分。

【严格扣分规则清单】

1. [缺乏铺垫与设定] (-15至-25分)：【非常重要】文章绝不能“为了打而打”。如果一上来没有建立清晰的世界观、人物关系、职场/生活日常背景，或者犯错的理由像小学生写作文一样牵强敷衍，直接强行开罚，必须重扣！好的文章必须有极具现实感的铺垫。
2. [逻辑硬伤] (-15至-30分)：必须仔细检查动作！是否出现违背物理常识或人体构造的描写？例如：“攥着拳头打手心”、“明明报错了却没有从头重报”。
3. [回避光裸] (-15至-25分)：没有明确写出“脱下内裤/底裤”、“光着屁股”受罚的细节；隔着衣服/内裤打；没有暴露肌肤在空气中的明确描写。
4. [脱裤太痛快/缺乏极致羞耻] (-20至-30分)：主角在脱去最后一层遮蔽物（内裤）时，是否缺乏死死攥着裤腰不放的被动与抗拒、没有浑身发抖的极致难堪？只要脱得太顺利，立刻扣大分！
5. [心理描写单薄/套路化] (-15至-25分)：如果全文心理描写占比太少，或者全是“我错了”这种假大空的套路词汇，缺乏大段、细腻的“隐瞒心虚 -> 嘴硬抗拒 -> 尊严崩溃”的内心挣扎戏，必须重扣！
6. [文风与霸总感] (-10至-20分)：出现霸总式发话、网文套路化、大段废话或泛滥的形容词。
7. [低俗与媚俗] (-30分以上)：出现性暗示、低俗色情描写、娇滴滴的“求抱抱”等恶俗描写。

【输出要求】
为了防止你漏判，你必须返回一个 JSON，里面包含对上述 7 条规则的【逐条核对】。
请必须严格按照扣分制计算：final_score = base_score - 所有 deduction 的总和。
请直接返回纯 JSON 对象，不要输出任何 Markdown 格式，格式如下：
{
  "base_score": 100,
  "evaluations": [
    { "rule": "缺乏铺垫与设定", "violated": true, "detail": "一上来就直接犯错挨打，完全没有交代主角的身份、世界观和日常关系，动机牵强。", "deduction": 20 },
    { "rule": "逻辑硬伤", "violated": false, "detail": "无动作矛盾。", "deduction": 0 },
    { "rule": "回避光裸", "violated": false, "detail": "合格。", "deduction": 0 },
    { "rule": "脱裤太痛快", "violated": false, "detail": "合格。", "deduction": 0 },
    { "rule": "心理描写单薄/套路化", "violated": false, "detail": "合格。", "deduction": 0 },
    { "rule": "文风与霸总感", "violated": false, "detail": "文风冷感，无废话。", "deduction": 0 },
    { "rule": "低俗与媚俗", "violated": false, "detail": "无低俗描写。", "deduction": 0 }
  ],
  "final_score": 80,
  "feedback": "..."
}
`;"""

content = re.sub(r"const EVAL_JUDGE_PROMPT = `.*?`;", new_judge_prompt, content, flags=re.DOTALL)

with open("scripts/eval.ts", "w", encoding="utf-8") as f:
    f.write(content)

with open("scripts/re_eval.ts", "r", encoding="utf-8") as f:
    re_eval_content = f.read()

re_eval_content = re.sub(r"const EVAL_JUDGE_PROMPT = `.*?`;", new_judge_prompt, re_eval_content, flags=re.DOTALL)

with open("scripts/re_eval.ts", "w", encoding="utf-8") as f:
    f.write(re_eval_content)
