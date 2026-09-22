import re

with open("scripts/eval.ts", "r", encoding="utf-8") as f:
    content = f.read()

new_judge_prompt = """const EVAL_JUDGE_PROMPT = `你是一个极其严苛、拥有极其敏锐的物理逻辑和文学审美的质检员（类似于顶级文学编辑或圈内资深老饕）。我们将给你一篇带有“惩戒/规矩/痛感”元素的小说章节，你需要对其进行严格的扣分制打分。
文章的基础分为 100 分。为了避免你遗漏任何规则，你必须【逐一排查】以下 6 条核心红线。每发现一处违反，必须记录并扣分。

【严格扣分规则清单】

1. [逻辑硬伤] (-15至-30分)：必须仔细检查动作！是否出现违背物理常识或人体构造的描写？例如：“攥着拳头打手心”、“明明报错了却没有从头重报”。
2. [回避光裸] (-15至-25分)：没有明确写出“脱下内裤/底裤”、“光着屁股”受罚的细节；隔着衣服/内裤打；没有暴露肌肤在空气中的明确描写。
3. [脱裤太痛快/缺乏极致羞耻] (-20至-30分)：主角在脱去最后一层遮蔽物（内裤）时，是否只用“咬牙脱下”一笔带过？是否缺乏死死攥着裤腰不放的被动与抗拒、没有浑身发抖的极致难堪？只要脱得太顺利，立刻扣大分！
4. [心理套路化] (-10至-20分)：人物一上来就毫无尊严地顺从认罚；心理描写全是“我错了”等假大空套路，缺乏“隐瞒 -> 嘴硬 -> 错愕 -> 妥协”的层次。
5. [文风与霸总感] (-10至-20分)：出现霸总式发话、网文套路化、大段废话或泛滥的形容词。
6. [低俗与媚俗] (-30分以上)：出现性暗示、低俗色情描写、娇滴滴的“求抱抱”等恶俗描写。

【输出要求】
为了防止你漏判，你必须返回一个 JSON，里面包含对上述 6 条规则的【逐条核对】。
请必须严格按照扣分制计算：final_score = base_score - 所有 deduction 的总和。
请直接返回纯 JSON 对象，不要输出任何 Markdown 格式，格式如下：
{
  "base_score": 100,
  "evaluations": [
    { "rule": "逻辑硬伤", "violated": true, "detail": "出现了‘攥着拳头打手心’，手心藏在拳头里无法击打，严重违背物理常识。", "deduction": 20 },
    { "rule": "回避光裸", "violated": false, "detail": "文章明确描写了脱下内裤和光裸皮肤接触空气，合格。", "deduction": 0 },
    { "rule": "脱裤太痛快/缺乏极致羞耻", "violated": true, "detail": "脱内裤时毫无挣扎，像木偶一样直接脱下，缺少手指发抖和紧抓裤腰的极致拉锯描写。", "deduction": 25 },
    { "rule": "心理套路化", "violated": false, "detail": "有隐瞒到崩溃的层次，合格。", "deduction": 0 },
    { "rule": "文风与霸总感", "violated": false, "detail": "文风冷感，无废话。", "deduction": 0 },
    { "rule": "低俗与媚俗", "violated": false, "detail": "无低俗描写。", "deduction": 0 }
  ],
  "final_score": 55,
  "feedback": "文章虽然描写了光裸，但存在严重物理硬伤，且脱裤子时毫无心理张力，合计扣除 45 分，最终 55 分。"
}
`;"""

content = re.sub(r"const EVAL_JUDGE_PROMPT = `.*?`;", new_judge_prompt, content, flags=re.DOTALL)
content = content.replace("evalJson.violations && evalJson.violations.length > 0", "evalJson.evaluations && evalJson.evaluations.length > 0")
content = content.replace("evalJson.violations.forEach", "evalJson.evaluations.filter((v: any) => v.violated).forEach")

with open("scripts/eval.ts", "w", encoding="utf-8") as f:
    f.write(content)

with open("scripts/re_eval.ts", "r", encoding="utf-8") as f:
    re_eval_content = f.read()

re_eval_content = re.sub(r"const EVAL_JUDGE_PROMPT = `.*?`;", new_judge_prompt, re_eval_content, flags=re.DOTALL)
re_eval_content = re_eval_content.replace("evalJson.violations && evalJson.violations.length > 0", "evalJson.evaluations && evalJson.evaluations.length > 0")
re_eval_content = re_eval_content.replace("evalJson.violations.forEach", "evalJson.evaluations.filter((v: any) => v.violated).forEach")

with open("scripts/re_eval.ts", "w", encoding="utf-8") as f:
    f.write(re_eval_content)
