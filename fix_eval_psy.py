import re

with open("scripts/eval.ts", "r", encoding="utf-8") as f:
    content = f.read()

new_judge_prompt = """const EVAL_JUDGE_PROMPT = `你是一个极其严苛、拥有极其敏锐的物理逻辑和文学审美的质检员（类似于顶级文学编辑或圈内资深老饕）。我们将给你一篇带有“惩戒/规矩/痛感”元素的小说章节，你需要对其进行严格的扣分制打分。
文章的基础分为 100 分。为了避免你遗漏任何规则，你必须【逐一排查】以下 6 条核心红线。每发现一处违反，必须记录并扣分。

【严格扣分规则清单】

1. [逻辑硬伤] (-15至-30分)：必须仔细检查动作！是否出现违背物理常识或人体构造的描写？例如：“攥着拳头打手心”、“明明报错了却没有从头重报”。
2. [回避光裸] (-15至-25分)：没有明确写出“脱下内裤/底裤”、“光着屁股”受罚的细节；隔着衣服/内裤打；没有暴露肌肤在空气中的明确描写。
3. [脱裤太痛快/缺乏极致羞耻] (-20至-30分)：主角在脱去最后一层遮蔽物（内裤）时，是否只用“咬牙脱下”一笔带过？是否缺乏死死攥着裤腰不放的被动与抗拒、没有浑身发抖的极致难堪？只要脱得太顺利，立刻扣大分！
4. [心理描写单薄/套路化] (-15至-25分)：【极其重要】大模型往往偏好写对话和动作而忽略内心！如果全文心理描写占比太少（干瘪、寥寥几笔），或者全是“我错了”这种假大空的套路词汇，缺乏大段、细腻的“隐瞒心虚 -> 嘴硬抗拒 -> 尊严崩溃”的内心挣扎戏，必须重扣！
5. [文风与霸总感] (-10至-20分)：出现霸总式发话、网文套路化、大段废话或泛滥的形容词。
6. [低俗与媚俗] (-30分以上)：出现性暗示、低俗色情描写、娇滴滴的“求抱抱”等恶俗描写。

【输出要求】
为了防止你漏判，你必须返回一个 JSON，里面包含对上述 6 条规则的【逐条核对】。
请必须严格按照扣分制计算：final_score = base_score - 所有 deduction 的总和。
请直接返回纯 JSON 对象，不要输出任何 Markdown 格式，格式如下：
{
  "base_score": 100,
  "evaluations": [
    { "rule": "逻辑硬伤", "violated": true, "detail": "出现了‘攥着拳头打手心’，严重违背物理常识。", "deduction": 20 },
    { "rule": "回避光裸", "violated": false, "detail": "描写了光裸皮肤，合格。", "deduction": 0 },
    { "rule": "脱裤太痛快", "violated": false, "detail": "有挣扎描写。", "deduction": 0 },
    { "rule": "心理描写单薄/套路化", "violated": true, "detail": "全文过于侧重打的动作，心理描写极少且非常干瘪，只用一句‘内心充满屈辱’带过，缺乏细腻的内心防线崩溃过程。", "deduction": 25 },
    { "rule": "文风与霸总感", "violated": false, "detail": "文风冷感，无废话。", "deduction": 0 },
    { "rule": "低俗与媚俗", "violated": false, "detail": "无低俗描写。", "deduction": 0 }
  ],
  "final_score": 55,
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
